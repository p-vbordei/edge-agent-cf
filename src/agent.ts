import { DurableObject } from 'cloudflare:workers';
import { Harness, MessageStore, type HarnessHooks } from './harness';
import { MemoryManager, num, str } from './memory';
import { SkillsManager } from './skills';
import { ScheduleManager } from './schedules';
import { SoulManager } from './soul';
import { getProvider, MockProvider } from './providers';
import { createTools, fetchPageAsMarkdown } from './tools';
import { SwarmCoordinator, isSwarmRole, type SwarmRole } from './swarm';
import { HitlManager } from './hitl';
import { EvolutionManager } from './evolution';
import { AuditManager } from './audit';
import { runAgentEvals, type EvalReport } from './evals';
import {
  PatchManager,
  publishPatchAsPR,
  validatePatchFiles,
  type PatchStatus,
} from './selfrewrite';
import { extractJsonBlock } from './providers';
import {
  createPairingRequest,
  listPendingPairings,
  approvePairingCode,
  listApprovedUsers,
  revokeApprovedUser,
  getEffectiveWhatsAppConfig,
  setDynamicConfig,
  validatePhoneNumberId,
  validateAccessToken,
  validateAppSecret,
} from './whatsapp';
import type { ChatResponse, Env, ToolResult } from './types';

const MAX_MESSAGE_LENGTH = 4096;
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;
const CONVERSATION_AGE_MS = 24 * 60 * 60 * 1000;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function readJson<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function systemPromptFor(env: Env, soulContent: string, directives: string): string {
  const learned = directives.trim() !== '' ? `\n- Learned Directives (self-tuning):\n${directives.trim()}` : '';
  return `${soulContent.trim()}

---
[Runtime Environment: Cloudflare Edge (${env.SERVER_NAME ?? 'agent.example.com'})]
- Inference Model: ${env.LLM_MODEL ?? 'deepseek-v4-flash-vision-exp'}
- Connected Mesh: Matrix Bridge, Edge Agent Mailbox (mail.example.com), PMTool (pm.example.com)
- Active Closed Learning Loop: Enabled (Skills Registry & Vectorize Memory)${learned}
- Specialist Swarm: spawn_subagent accepts role planner/researcher/coder/reviewer/crawler; dispatch_swarm runs up to 5 in parallel
- Human Approval: destructive or outbound-sensitive tools may be held for approval (approvals_list / approvals_resolve)
- Self-rewrite: inspect your own code with read_source, draft improvements with propose_patch, check self_review weekly; publishing a patch opens a GitHub PR where CI must pass`;
}

export class Agent extends DurableObject<Env> {
  private readonly memory: MemoryManager;
  private readonly messages: MessageStore;
  private readonly skills: SkillsManager;
  private readonly schedules: ScheduleManager;
  private readonly soul: SoulManager;
  private readonly hitl: HitlManager;
  private readonly evolution: EvolutionManager;
  private readonly audit: AuditManager;
  private readonly swarm: SwarmCoordinator;
  private readonly patches: PatchManager;
  private readonly sockets = new Set<WebSocket>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.memory = new MemoryManager(ctx.storage, env.VECTORIZE, env.AI);
    this.messages = new MessageStore(ctx.storage);
    this.skills = new SkillsManager(ctx.storage);
    this.schedules = new ScheduleManager(ctx.storage);
    this.soul = new SoulManager(ctx.storage);
    this.hitl = new HitlManager(ctx.storage);
    this.evolution = new EvolutionManager(ctx.storage);
    this.audit = new AuditManager(ctx.storage);
    this.patches = new PatchManager(ctx.storage);
    this.swarm = new SwarmCoordinator({
      runRole: (role, prompt) => this.runRolePrompt(role, prompt),
      fetchPage: (url) => fetchPageAsMarkdown(url),
    });

    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS idempotency (
        clave TEXT PRIMARY KEY,
        response TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
    );
    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS matrix_state (
        key TEXT PRIMARY KEY,
        val TEXT NOT NULL
      )`,
    );
    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS matrix_events (
        event_id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL
      )`,
    );
    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS workspace_files (
        path TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    );
    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS pairing_requests (
        code TEXT PRIMARY KEY,
        platform TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        sender_name TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )`,
    );
    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS approved_users (
        platform TEXT NOT NULL,
        user_id TEXT NOT NULL,
        display_name TEXT,
        approved_at INTEGER NOT NULL,
        PRIMARY KEY (platform, user_id)
      )`,
    );
    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS dynamic_config (
        key TEXT PRIMARY KEY,
        val TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    );
    this.scheduleNextTick();
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/chat') return this.handlePostChat(request);
    if (request.method === 'POST' && url.pathname === '/rpc') return this.handlePostRpc(request);
    if (request.method === 'GET' && url.pathname.endsWith('/ws')) return this.handleWebSocket(request);
    return json({ error: 'Not Found' }, 404);
  }

  override async alarm(): Promise<void> {
    try {
      if (this.env.AUTO_MAINTENANCE === 'true') {
        this.messages.compactConversation(Date.now() - CONVERSATION_AGE_MS);
        try {
          this.hitl.pruneResolved();
        } catch {
          // pruning is best-effort maintenance, never breaks the tick
        }
      }
      await this.processScheduledTasks();
      await this.maybeAutoSelfReview();
    } finally {
      // the next tick must be armed even when this tick fails, or the loop dies
      this.scheduleNextTick();
    }
  }

  private scheduleNextTick(): void {
    void this.ctx.storage.setAlarm(Date.now() + 60 * 1000); // 1-minute autonomous clock tick
  }

  private async processScheduledTasks(): Promise<void> {
    const now = Date.now();
    const due = await this.schedules.getDueSchedules(now);
    for (const job of due) {
      try {
        const response = await this.runChat(`[Automated Scheduled Execution: ${job.id}]\n${job.prompt}`);
        let delivery = 'web channel: reply stored in schedule history';
        const tryDeliver = async (label: string, work: () => Promise<Response>): Promise<void> => {
          try {
            const res = await work();
            if (!res.ok) delivery = `${label} delivery failed: HTTP ${res.status}`;
            else delivery = `${label} delivered`;
          } catch (err: any) {
            delivery = `${label} delivery failed: ${err?.message || String(err)}`;
          }
        };

        if (job.target_channel === 'email' && job.recipient) {
          await tryDeliver('email', () => fetch(`${this.env.MAIL_API_URL || 'https://mail.example.com'}/api/send`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              to: job.recipient,
              subject: `[Edge Agent Scheduled Automation] ${job.prompt.slice(0, 40)}`,
              body: response.reply,
            }),
          }));
        } else if (job.target_channel === 'matrix' && this.env.MATRIX_HOMESERVER_URL) {
          const roomId = job.recipient || '!default:matrix.example.com';
          await tryDeliver('matrix', () => fetch(`${this.env.MATRIX_HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/m.room.message/${Date.now()}`, {
            method: 'PUT',
            headers: {
              'content-type': 'application/json',
            },
            body: JSON.stringify({
              msgtype: 'm.text',
              body: `[Edge Agent Scheduled Automation: ${job.id}]\n${response.reply}`,
            }),
          }));
        } else if (job.target_channel === 'whatsapp' && job.recipient) {
          const phoneId = this.env.WHATSAPP_PHONE_NUMBER_ID || '';
          const token = this.env.WHATSAPP_API_TOKEN || '';
          if (phoneId && token) {
            await tryDeliver('whatsapp', () => fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
              method: 'POST',
              headers: {
                'authorization': `Bearer ${token}`,
                'content-type': 'application/json',
              },
              body: JSON.stringify({
                messaging_product: 'whatsapp',
                recipient_type: 'individual',
                to: job.recipient.replace(/[^0-9]/g, ''),
                type: 'text',
                text: { body: `[Edge Agent Automation: ${job.id}]\n${response.reply}` },
              }),
            }));
          } else {
            delivery = 'whatsapp delivery skipped: phone ID or API token missing';
          }
        }
        await this.schedules.updateScheduleRun(job.id, `${response.reply}\n\n[delivery: ${delivery}]`, now);
      } catch (err: any) {
        await this.schedules.updateScheduleRun(job.id, `Error: ${err?.message || err}`, now);
      }
    }
  }

  override async webSocketMessage(webSocket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
    await this.handleWsMessage(webSocket, text);
  }

  override webSocketClose(webSocket: WebSocket): void {
    this.sockets.delete(webSocket);
  }

  override webSocketError(webSocket: WebSocket): void {
    this.sockets.delete(webSocket);
  }

  private async handlePostChat(request: Request): Promise<Response> {
    const body = await readJson<{ message?: unknown }>(request);
    if (!body || typeof body.message !== 'string') {
      return json({ error: 'expected {"message": "..."}' }, 400);
    }
    const message = body.message.trim();
    if (message.length === 0) return json({ error: 'message cannot be empty' }, 400);
    if (message.length > MAX_MESSAGE_LENGTH) return json({ error: 'message too long' }, 400);

    const idempotencyKey = request.headers.get('idempotency-key') ?? request.headers.get('x-idempotency-key');
    if (idempotencyKey) {
      const cached = this.readIdempotent(idempotencyKey);
      if (cached !== null) return json(JSON.parse(cached) as { reply: string; toolCalls?: ToolResult[] });
    }

    try {
      const chat = await this.runChat(message);
      const payload = { reply: chat.reply, toolCalls: chat.toolCalls };
      if (idempotencyKey) this.writeIdempotent(idempotencyKey, JSON.stringify(payload));
      return json(payload);
    } catch (error) {
      return json({ error: errorMessage(error) }, 500);
    }
  }

  private handlePostRpc(request: Request): Promise<Response> {
    return this.handlePostRpcInner(request).catch(error =>
      json({ error: errorMessage(error) }, 500),
    );
  }

  private async handlePostRpcInner(request: Request): Promise<Response> {
    const body = await readJson<{ method?: unknown; args?: unknown }>(request);
    const method = typeof body?.method === 'string' ? body.method : '';
    const args = isRecord(body?.args) ? body.args : {};
    if (method === 'status') return json(await this.doStatus());
    if (method === 'reset') {
      await this.doReset();
      return json({ ok: true });
    }
    if (method === 'skills_list') {
      return json(await this.skills.listSkills());
    }
    if (method === 'skills_create') {
      const name = typeof args.name === 'string' ? args.name : '';
      const desc = typeof args.description === 'string' ? args.description : '';
      const instructions = typeof args.instructions === 'string' ? args.instructions : '';
      const schema = typeof args.parameters_schema === 'string' ? args.parameters_schema : '{}';
      return json(await this.skills.createSkill(name, desc, instructions, schema));
    }
    if (method === 'skills_delete') {
      const name = typeof args.name === 'string' ? args.name : '';
      return json({ ok: await this.skills.deleteSkill(name) });
    }
    if (method === 'schedules_list') {
      return json(await this.schedules.listSchedules());
    }
    if (method === 'schedules_create') {
      const prompt = typeof args.prompt === 'string' ? args.prompt : '';
      const interval = typeof args.interval_minutes === 'number' ? args.interval_minutes : 60;
      const channel = (typeof args.target_channel === 'string' ? args.target_channel : 'web') as 'web' | 'matrix' | 'email' | 'whatsapp';
      const recipient = typeof args.recipient === 'string' ? args.recipient : '';
      return json(await this.schedules.addSchedule(prompt, interval, channel, recipient));
    }
    if (method === 'schedules_delete') {
      const id = typeof args.id === 'string' ? args.id : '';
      return json({ ok: await this.schedules.deleteSchedule(id) });
    }
    if (method === 'schedules_toggle') {
      const id = typeof args.id === 'string' ? args.id : '';
      const enabled = Boolean(args.enabled);
      return json({ ok: await this.schedules.toggleSchedule(id, enabled) });
    }
    if (method === 'soul_get') {
      return json({ soul: this.soul.getSoul() });
    }
    if (method === 'soul_set') {
      const content = typeof args.content === 'string' ? args.content : '';
      if (content) this.soul.setSoul(content);
      return json({ ok: true, soul: this.soul.getSoul() });
    }
    if (method === 'history') {
      const msgs = await this.messages.readRecent(50);
      return json({ messages: msgs });
    }
    if (method === 'matrix_get_cursor') {
      const row = this.ctx.storage.sql.exec(`SELECT val FROM matrix_state WHERE key = 'sync_token'`).toArray();
      const since = row.length > 0 ? str(row[0].val) : undefined;
      const events = this.ctx.storage.sql.exec(`SELECT event_id FROM matrix_events ORDER BY created_at DESC LIMIT 1000`).toArray().map(r => str(r.event_id));
      return json({ since, processed: events });
    }
    if (method === 'matrix_save_cursor') {
      const since = typeof args.since === 'string' ? args.since : '';
      if (since) {
        this.ctx.storage.sql.exec(`INSERT OR REPLACE INTO matrix_state (key, val) VALUES ('sync_token', ?)`, since);
      }
      const processed = Array.isArray(args.processedEvents) ? args.processedEvents : [];
      for (const ev of processed) {
        if (typeof ev === 'string') {
          this.ctx.storage.sql.exec(`INSERT OR IGNORE INTO matrix_events (event_id, created_at) VALUES (?, ?)`, ev, Date.now());
        }
      }
      this.ctx.storage.sql.exec(`DELETE FROM matrix_events WHERE created_at < ?`, Date.now() - 7 * 86400 * 1000);
      return json({ ok: true });
    }
    if (method === 'pairing_create') {
      const platform = typeof args.platform === 'string' ? args.platform : 'whatsapp';
      const senderId = typeof args.sender_id === 'string' ? args.sender_id : '';
      const senderName = typeof args.sender_name === 'string' ? args.sender_name : 'User';
      return json(createPairingRequest(this.ctx.storage, platform, senderId, senderName));
    }
    if (method === 'pairing_list') {
      return json(listPendingPairings(this.ctx.storage));
    }
    if (method === 'pairing_approve') {
      const code = typeof args.code === 'string' ? args.code : '';
      return json(approvePairingCode(this.ctx.storage, code));
    }
    if (method === 'approved_users_list') {
      return json(listApprovedUsers(this.ctx.storage));
    }
    if (method === 'approved_users_revoke') {
      const platform = typeof args.platform === 'string' ? args.platform : 'whatsapp';
      const userId = typeof args.user_id === 'string' ? args.user_id : '';
      return json({ ok: revokeApprovedUser(this.ctx.storage, platform, userId) });
    }
    if (method === 'whatsapp_config_get') {
      return json(getEffectiveWhatsAppConfig(this.ctx.storage, this.env));
    }
    if (method === 'whatsapp_config_set') {
      if (typeof args.phone_number_id === 'string') {
        const v = validatePhoneNumberId(args.phone_number_id);
        if (!v.ok) return json({ error: v.reason }, 400);
        setDynamicConfig(this.ctx.storage, 'whatsapp_phone_number_id', args.phone_number_id.trim());
      }
      if (typeof args.access_token === 'string') {
        const v = validateAccessToken(args.access_token);
        if (!v.ok) return json({ error: v.reason }, 400);
        setDynamicConfig(this.ctx.storage, 'whatsapp_api_token', args.access_token.trim());
      }
      if (typeof args.app_secret === 'string') {
        const v = validateAppSecret(args.app_secret);
        if (!v.ok) return json({ error: v.reason }, 400);
        setDynamicConfig(this.ctx.storage, 'whatsapp_app_secret', args.app_secret.trim().toLowerCase());
      }
      if (typeof args.verify_token === 'string') {
        setDynamicConfig(this.ctx.storage, 'whatsapp_verify_token', args.verify_token.trim());
      }
      if (typeof args.allowed_users === 'string') {
        setDynamicConfig(this.ctx.storage, 'whatsapp_allowed_users', args.allowed_users.trim());
      }
      if (typeof args.dm_policy === 'string') {
        setDynamicConfig(this.ctx.storage, 'whatsapp_dm_policy', args.dm_policy.trim());
      }
      return json({ ok: true, config: getEffectiveWhatsAppConfig(this.ctx.storage, this.env) });
    }
    if (method === 'approvals_list') {
      return json(this.hitl.listPending());
    }
    if (method === 'approvals_resolve') {
      const id = typeof args.id === 'string' ? args.id : '';
      const approved = Boolean(args.approved);
      const resolved = this.hitl.resolveApproval(id, approved);
      if (!resolved) return json({ error: 'approval not found or already resolved' }, 404);
      if (!approved) return json({ ...resolved, resumed: false });
      let toolArgs: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(resolved.argsJson) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          toolArgs = parsed as Record<string, unknown>;
        }
      } catch {
        return json({ ...resolved, resumed: false, executionError: 'stored approval args are not valid JSON' });
      }
      const tool = this.buildTools().find(candidate => candidate.name === resolved.toolName);
      if (!tool) return json({ ...resolved, resumed: false, executionError: `tool "${resolved.toolName}" not found` });
      const started = Date.now();
      try {
        const result = await tool.execute(toolArgs);
        this.audit.record(resolved.toolName, toolArgs, result, 'ok', Date.now() - started);
        return json({ ...resolved, resumed: true, result });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        this.audit.record(resolved.toolName, toolArgs, detail, 'error', Date.now() - started);
        this.evolution.recordPostMortem(`Tool "${resolved.toolName}" failed after approval: ${detail}`);
        return json({ ...resolved, resumed: true, executionError: detail });
      }
    }
    if (method === 'heuristics_list') {
      const limit = typeof args.limit === 'number' ? args.limit : 20;
      return json(this.evolution.listHeuristics(limit));
    }
    if (method === 'evolution_metrics') {
      return json(this.evolution.getMetrics());
    }
    if (method === 'evolution_tune') {
      const directives = await this.evolution.runSelfTuning(async lessons =>
        this.runRolePrompt(
          'researcher',
          `You distill agent lessons into system directives. Lessons:\n${lessons.map((lesson, i) => `${i + 1}. ${lesson}`).join('\n')}\n\nReply with one compact paragraph of system directives (max 8 lines).`,
        ),
      );
      return json({ ok: true, directives });
    }
    if (method === 'evals_run') {
      return json(await this.runEvals());
    }
    if (method === 'audit_recent') {
      const limit = typeof args.limit === 'number' ? args.limit : 50;
      return json(this.audit.listRecent(limit));
    }
    if (method === 'memories_list') {
      const limit = typeof args.limit === 'number' ? args.limit : 50;
      return json(await this.memory.listMemories(limit));
    }
    if (method === 'memory_forget') {
      const id = typeof args.id === 'string' ? args.id : '';
      if (!id) return json({ error: 'id required' }, 400);
      return json({ ok: await this.memory.forgetMemory(id) });
    }
    if (method === 'swarm_dispatch') {
      const role = args.role;
      const task = typeof args.task === 'string' ? args.task : '';
      if (!isSwarmRole(role)) return json({ error: 'role must be planner, researcher, coder, reviewer or crawler' }, 400);
      if (!task.trim()) return json({ error: 'task required' }, 400);
      const context = typeof args.context === 'string' ? args.context : undefined;
      return json(await this.swarm.dispatch({ role, task, context }));
    }
    if (method === 'patches_list') {
      const status = args.status;
      const valid: PatchStatus[] = ['proposed', 'approved', 'published', 'rejected'];
      return json(this.patches.list(valid.includes(status as PatchStatus) ? (status as PatchStatus) : undefined));
    }
    if (method === 'patch_get') {
      const id = typeof args.id === 'string' ? args.id : '';
      const patch = this.patches.get(id);
      if (!patch) return json({ error: 'patch not found' }, 404);
      return json(patch);
    }
    if (method === 'patch_approve' || method === 'patch_reject') {
      const id = typeof args.id === 'string' ? args.id : '';
      const current = this.patches.get(id);
      if (!current || current.status !== 'proposed') {
        return json({ error: 'patch not found or already resolved' }, 404);
      }
      return json(this.patches.setStatus(id, method === 'patch_approve' ? 'approved' : 'rejected'));
    }
    if (method === 'patch_publish') {
      const id = typeof args.id === 'string' ? args.id : '';
      const patch = this.patches.get(id);
      if (!patch) return json({ error: 'patch not found' }, 404);
      if (patch.status !== 'approved') return json({ error: `patch is "${patch.status}", approve it first` }, 400);
      if (!this.env.GITHUB_TOKEN || !this.env.GITHUB_REPO) {
        return json({ error: 'GitHub not configured (GITHUB_TOKEN / GITHUB_REPO missing)' }, 400);
      }
      try {
        const { prUrl, branch } = await publishPatchAsPR(this.env.GITHUB_TOKEN, this.env.GITHUB_REPO, patch);
        return json({ ...(this.patches.setStatus(id, 'published') ?? patch), prUrl, branch });
      } catch (error) {
        return json({ error: errorMessage(error) }, 500);
      }
    }
    return json({ error: `unknown rpc method "${method}"` }, 400);
  }

  private handleWebSocket(request: Request): Response {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return json({ error: 'This endpoint requires a WebSocket upgrade' }, 426);
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.sockets.add(server);
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  private sendWs(server: WebSocket, payload: unknown): void {
    try {
      server.send(JSON.stringify(payload));
    } catch {
      this.sockets.delete(server);
    }
  }

  private async handleWsMessage(server: WebSocket, text: string): Promise<void> {
    let parsed: { type?: unknown; message?: unknown };
    try {
      parsed = JSON.parse(text) as { type?: unknown; message?: unknown };
    } catch {
      this.sendWs(server, { type: 'error', message: 'invalid JSON' });
      return;
    }
    if (parsed.type !== 'user' || typeof parsed.message !== 'string' || parsed.message.trim() === '') {
      this.sendWs(server, { type: 'error', message: 'expected {"type":"user","message":"..."}' });
      return;
    }
    if (parsed.message.trim().length > MAX_MESSAGE_LENGTH) {
      this.sendWs(server, { type: 'error', message: 'message too long' });
      return;
    }
    try {
      const hooks: HarnessHooks = {
        onTool: (name, args, result) => {
          this.sendWs(server, { type: 'tool', name, args, result });
        },
      };
      const chat = await this.runChat(parsed.message.trim(), hooks);
      for (const token of chat.reply.split(' ')) {
        this.sendWs(server, { type: 'token', token });
      }
      this.sendWs(server, { type: 'reply', reply: chat.reply, toolCalls: chat.toolCalls ?? [] });
    } catch (error) {
      this.sendWs(server, { type: 'error', message: errorMessage(error) });
    }
  }

  private async runRolePrompt(role: SwarmRole, prompt: string): Promise<string> {
    const result = await getProvider(this.env).run([{ role: 'user', content: prompt }], []);
    if (result.toolCall) {
      return `[${role}] Role runs are tool-free; the model requested "${result.toolCall.name}" instead of answering. No tools were executed.`;
    }
    return (result.text ?? '').trim() || '(empty role response)';
  }

  private async spawnSubagent(task: string, role?: string): Promise<string> {
    if (role && isSwarmRole(role)) {
      const result = await this.swarm.dispatch({ role, task });
      return result.success ? result.data : `Specialist ${role} failed: ${result.error ?? 'unknown error'}`;
    }
    try {
      const subagentId = this.env.AGENT.idFromName(`subagent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
      const subagent = this.env.AGENT.get(subagentId);
      const res = await subagent.fetch('https://agent/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: task }),
      });
      if (!res.ok) return `Subagent failed with status HTTP ${res.status}`;
      const data = (await res.json()) as any;
      return data.reply ?? 'Subagent completed task.';
    } catch (err: any) {
      return `Subagent error: ${err?.message || String(err)}`;
    }
  }

  private buildTools(): ReturnType<typeof createTools> {
    return createTools(
      this.memory,
      this.skills,
      this.schedules,
      this.spawnSubagent.bind(this),
      this.ctx.storage,
      this.soul,
      this.env.MAIL_API_URL || 'https://mail.example.com',
      this.env.PMTOOL_API_URL || 'https://pm.example.com',
      this.env.PMTOOL_API_KEY,
      this.env.WHATSAPP_PHONE_NUMBER_ID,
      this.env.WHATSAPP_API_TOKEN,
      this.swarm,
      this.env.CF_API_TOKEN,
      this.env.CF_ZONE_ID,
      this.env.TELEGRAM_BOT_TOKEN,
      this.evolution,
      this.patches,
      this.env.GITHUB_TOKEN,
      this.env.GITHUB_REPO,
      () => this.buildSelfReviewReport(),
    );
  }

  private async buildSelfReviewReport(): Promise<string> {
    const events = this.audit.listRecent(200);
    const errors = events.filter(event => event.status === 'error');
    const byTool = new Map<string, { calls: number; errors: number }>();
    for (const event of events) {
      const entry = byTool.get(event.toolName) ?? { calls: 0, errors: 0 };
      entry.calls += 1;
      if (event.status === 'error') entry.errors += 1;
      byTool.set(event.toolName, entry);
    }
    const worst = [...byTool.entries()]
      .filter(([, stats]) => stats.errors > 0)
      .sort((a, b) => b[1].errors - a[1].errors)
      .slice(0, 5)
      .map(([name, stats]) => `- ${name}: ${stats.errors} errors / ${stats.calls} calls`);
    const heuristics = this.evolution.listHeuristics(5).map(h => `- ${h.lesson}`);
    const skills = await this.skills.listSkills();
    const staleSkills = skills.filter(s => s.usage_count === 0).map(s => s.name);
    const lines = [
      '# Self-review report',
      `Audited tool calls: ${events.length} (${errors.length} errors).`,
      worst.length > 0 ? `Top failing tools:\n${worst.join('\n')}` : 'No failing tools.',
      heuristics.length > 0 ? `Recent lessons:\n${heuristics.join('\n')}` : 'No learned heuristics yet.',
      `Skills: ${skills.length} registered${staleSkills.length > 0 ? `; never used: ${staleSkills.slice(0, 8).join(', ')}` : ''}.`,
      `Active memories: ${await this.memory.countMemories()}.`,
      `Pending patches: ${this.patches.list('proposed').length}.`,
      'Use read_source to inspect code, then propose_patch with complete file contents.',
    ];
    return lines.join('\n');
  }

  private async maybeAutoSelfReview(): Promise<void> {
    if (this.env.AUTO_SELF_REVIEW !== 'true') return;
    if (!this.env.GITHUB_TOKEN || !this.env.GITHUB_REPO) return;
    const last = this.patches.getMeta('last_self_review');
    if (last && Date.now() - Number(last) < 7 * 86400 * 1000) return;
    if (this.patches.list('proposed').length >= 3) return;
    try {
      const report = await this.buildSelfReviewReport();
      const answer = await this.runRolePrompt(
        'researcher',
        `Weekly self-review for the Edge Agent agent. Report:\n${report}\n\n` +
        'If there is at most ONE concrete code improvement in src/*.ts, reply with ONLY a JSON object ' +
        '{"title": "...", "reason": "...", "files": [{"path": "src/....ts", "newContent": "<complete file>"}]} ' +
        'with complete file contents. Otherwise reply with {"title": ""} and nothing else.',
      );
      const parsed = extractJsonBlock(answer);
      const title = typeof parsed?.title === 'string' ? parsed.title : '';
      const reason = typeof parsed?.reason === 'string' ? parsed.reason : '';
      if (title.trim() !== '') {
        const checked = validatePatchFiles(parsed?.files);
        if (checked.ok) {
          this.patches.propose(title, reason, checked.files, 'auto');
        }
      }
      this.patches.setMeta('last_self_review', String(Date.now()));
    } catch {
      // auto-review never breaks the main loop
    }
  }

  private strictHitl(): boolean {
    return this.env.HITL_STRICT === 'true';
  }

  private baseHooks(extra?: HarnessHooks): HarnessHooks {
    return {
      onTool: (name, args, result, durationMs) => {
        const blocked = result.startsWith('[[BLOCKED: awaiting human approval');
        this.audit.record(name, args, result, blocked ? 'blocked' : 'ok', durationMs ?? 0);
        extra?.onTool?.(name, args, result, durationMs);
      },
      onBeforeTool: (name, args) => {
        const check = this.hitl.isSensitive(name, args, this.strictHitl());
        if (!check.required) return extra?.onBeforeTool?.(name, args) ?? null;
        const approval = this.hitl.requestApproval(name, args, check.reason);
        return `[[BLOCKED: awaiting human approval ${approval.id}]] ${check.reason} The operator can approve via approvals_resolve, which resumes the tool automatically. Do not retry silently; tell the user an approval is pending.`;
      },
      onToolError: (name, args, error) => {
        this.audit.record(name, args, error, 'error', 0);
        this.evolution.recordPostMortem(`Tool "${name}" failed: ${error}`);
        extra?.onToolError?.(name, args, error);
      },
    };
  }

  private runChat(message: string, hooks?: HarnessHooks): Promise<ChatResponse> {
    const harness = new Harness(
      this.messages,
      getProvider(this.env),
      this.buildTools(),
      { systemPrompt: systemPromptFor(this.env, this.soul.getSoul(), this.evolution.getDirectives()) },
    );
    return harness.processUserMessage(message, this.baseHooks(hooks));
  }

  private async runEvals(): Promise<EvalReport> {
    const started = Date.now();
    const harness = new Harness(
      this.messages,
      new MockProvider(this.env.SERVER_NAME ?? 'localhost:8787'),
      this.buildTools(),
      { systemPrompt: systemPromptFor(this.env, this.soul.getSoul(), this.evolution.getDirectives()) },
    );
    const report = await runAgentEvals(() => harness);
    this.messages.clearSince(started);
    this.memory.deleteSince(started);
    return report;
  }

  private readIdempotent(clave: string): string | null {
    const expiredBefore = Date.now() - IDEMPOTENCY_TTL_MS;
    this.ctx.storage.sql.exec(`DELETE FROM idempotency WHERE created_at < ?`, expiredBefore);
    const rows = this.ctx.storage.sql
      .exec(`SELECT response, created_at FROM idempotency WHERE clave = ?`, clave)
      .toArray();
    if (rows.length === 0) return null;
    try {
      JSON.parse(str(rows[0].response));
      return str(rows[0].response);
    } catch {
      this.ctx.storage.sql.exec(`DELETE FROM idempotency WHERE clave = ?`, clave);
      return null;
    }
  }

  private writeIdempotent(clave: string, response: string): void {
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO idempotency (clave, response, created_at) VALUES (?, ?, ?)`,
      clave, response, Date.now(),
    );
  }

  private async doStatus(): Promise<{
    agentId: string;
    provider: string;
    messageCount: number;
    memoryCount: number;
    skillCount: number;
    scheduleCount: number;
    pendingApprovals: number;
    heuristicCount: number;
    pendingPatches: number;
    lastActivity: number | null;
  }> {
    const messages = await this.messages.status();
    const skills = await this.skills.listSkills();
    const schedules = await this.schedules.listSchedules();
    return {
      agentId: this.ctx.id.toString(),
      provider: this.env.MODEL_PROVIDER,
      messageCount: messages.messageCount,
      memoryCount: await this.memory.countMemories(),
      skillCount: skills.length,
      scheduleCount: schedules.length,
      pendingApprovals: this.hitl.countPending(),
      heuristicCount: this.evolution.getMetrics().heuristicCount,
      pendingPatches: this.patches.list('proposed').length,
      lastActivity: messages.lastActivity,
    };
  }

  private async doReset(): Promise<void> {
    this.messages.clear();
    this.ctx.storage.sql.exec(`DELETE FROM idempotency`);
    await this.memory.clearAll();
  }
}
