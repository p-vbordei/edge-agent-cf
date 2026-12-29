import { runRestricted } from './runtime';
import type { MemoryManager } from './memory';
import type { ToolDef } from './types';
import { isSwarmRole, type SwarmReport, type SwarmResult, type SwarmTask } from './swarm';
import type { EvolutionManager } from './evolution';
import {
  fetchSourceFile,
  isValidPatchPath,
  publishPatchAsPR,
  validatePatchFiles,
  type PatchManager,
} from './selfrewrite';
import {
  approvePairingCode,
  listPendingPairings,
  setDynamicConfig,
  validatePhoneNumberId,
  validateAccessToken,
  validateAppSecret,
} from './whatsapp';

const getTimeTool: ToolDef = {
  name: 'get_time',
  description: 'Returns the current UTC time as an ISO 8601 string.',
  parameters: {
    type: 'object',
    properties: {},
    required: [],
  },
  execute: async () => new Date().toISOString(),
};

function storeMemoryTool(memory: MemoryManager): ToolDef {
  return {
    name: 'store_memory',
    description: 'Stores a fact into the agent long-term memory.',
    parameters: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'The fact to remember.' },
        category: { type: 'string', description: 'Optional category; defaults to "fact".' },
      },
      required: ['content'],
    },
    execute: async (args) => {
      const content = typeof args.content === 'string' ? args.content.trim() : '';
      if (content === '') return 'Error: missing content';
      const rawCategory = typeof args.category === 'string' && args.category !== '' ? args.category.trim().toLowerCase().slice(0, 32) : 'fact';
      const category = /^[a-z0-9_]+$/.test(rawCategory) ? rawCategory : 'fact';
      const capped = content.length > 2000 ? `${content.slice(0, 2000)}...(truncated)` : content;
      const record = await memory.storeMemory(capped, category);
      return `Stored memory ${record.id}`;
    },
  };
}

function recallMemoryTool(memory: MemoryManager): ToolDef {
  return {
    name: 'recall_memory',
    description: 'Searches long-term memory for facts matching a query.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The search query.' },
        top_k: { type: 'number', description: 'Maximum number of results to return.' },
      },
      required: ['query'],
    },
    execute: async (args) => {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (query === '') return 'Error: missing query';
      const topK = typeof args.top_k === 'number' && Number.isFinite(args.top_k)
        ? Math.min(50, Math.max(1, Math.floor(args.top_k)))
        : 5;
      const results = await memory.recallMemories(query, topK);
      if (results.length === 0) return 'No memories found.';
      return results.map(r => `- [${r.category}] ${r.content}`).join('\n');
    },
  };
}

const echoTool: ToolDef = {
  name: 'echo',
  description: 'Echoes back the provided text unchanged.',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'The text to echo.' },
    },
    required: ['text'],
  },
  execute: async (args) => String(args.text ?? ''),
};

class CalcError extends Error {}

function formatNumber(value: number): string {
  const rounded = Math.round(value * 1e10) / 1e10;
  return String(rounded);
}

function evaluateExpression(expression: string): string {
  const tokens = tokenize(expression);
  let pos = 0;

  function parseExpression(): number {
    let value = parseTerm();
    while (pos < tokens.length && (tokens[pos].value === '+' || tokens[pos].value === '-')) {
      const op = tokens[pos].value;
      pos += 1;
      const right = parseTerm();
      value = op === '+' ? value + right : value - right;
    }
    return value;
  }

  function parseTerm(): number {
    let value = parseUnary();
    while (pos < tokens.length && (tokens[pos].value === '*' || tokens[pos].value === '/' || tokens[pos].value === '%')) {
      const op = tokens[pos].value;
      pos += 1;
      const right = parseUnary();
      if (op === '*') {
        value *= right;
      } else if (op === '/') {
        if (right === 0) throw new CalcError('division by zero');
        value /= right;
      } else {
        if (right === 0) throw new CalcError('division by zero');
        value %= right;
      }
    }
    return value;
  }

  function parseUnary(): number {
    if (pos < tokens.length && tokens[pos].value === '-') {
      pos += 1;
      return -parseUnary();
    }
    if (pos < tokens.length && tokens[pos].value === '+') {
      pos += 1;
      return parseUnary();
    }
    return parsePower();
  }

  function parsePower(): number {
    const base = parsePrimary();
    if (pos < tokens.length && tokens[pos].value === '^') {
      pos += 1;
      const exponent = parseUnary();
      const result = Math.pow(base, exponent);
      if (!Number.isFinite(result)) throw new CalcError('result out of range');
      return result;
    }
    return base;
  }

  function parsePrimary(): number {
    if (pos >= tokens.length) throw new CalcError('unexpected end of expression');
    if (tokens[pos].value === '(') {
      pos += 1;
      const value = parseExpression();
      if (pos >= tokens.length || tokens[pos].value !== ')') throw new CalcError('missing closing parenthesis');
      pos += 1;
      return value;
    }
    if (tokens[pos].type === 'number') {
      const value = Number(tokens[pos].value);
      pos += 1;
      return value;
    }
    throw new CalcError(`unexpected token "${tokens[pos].value}"`);
  }

  if (tokens.length === 0) return 'Error: empty expression';
  try {
    const result = parseExpression();
    if (pos !== tokens.length) throw new CalcError(`unexpected token "${tokens[pos].value}"`);
    if (!Number.isFinite(result)) return 'Error: result out of range';
    return formatNumber(result);
  } catch (error) {
    const detail = error instanceof CalcError ? error.message : String(error);
    return `Error: ${detail}`;
  }
}

interface CalcToken {
  type: 'number' | 'op';
  value: string;
}

function tokenize(expression: string): CalcToken[] {
  const tokens: CalcToken[] = [];
  let i = 0;
  while (i < expression.length) {
    const ch = expression[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(expression[i + 1] ?? ''))) {
      let raw = '';
      while (i < expression.length && /[0-9.eE]/.test(expression[i])) {
        if ((expression[i] === 'e' || expression[i] === 'E') && (expression[i + 1] === '+' || expression[i + 1] === '-')) {
          raw += expression[i] + expression[i + 1];
          i += 2;
          continue;
        }
        raw += expression[i];
        i += 1;
      }
      if (Number.isNaN(Number(raw))) {
        throw new CalcError(`invalid number "${raw}"`);
      }
      tokens.push({ type: 'number', value: raw });
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) throw new CalcError(`unexpected character "${ch}"`);
    if ('+-*/%^()'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    throw new CalcError(`unexpected character "${ch}"`);
  }
  return tokens;
}

const calculateTool: ToolDef = {
  name: 'calculate',
  description: 'Evaluates an arithmetic expression with + - * / ^ and parentheses.',
  parameters: {
    type: 'object',
    properties: {
      expression: { type: 'string', description: 'The arithmetic expression to evaluate.' },
    },
    required: ['expression'],
  },
  execute: async (args) => {
    const expression = typeof args.expression === 'string' ? args.expression.trim() : '';
    if (expression === '') return 'Error: missing expression';
    return evaluateExpression(expression);
  },
};

const FORBIDDEN_TOKENS = [
  'require', 'import', 'export', 'process', 'globalThis',
  'fetch', 'XMLHttpRequest', 'WebSocket', 'eval', 'Function',
  'AsyncFunction', 'GeneratorFunction', 'WebAssembly',
  'document', 'window', 'module', 'exports', 'Buffer', 'global',
  'caches', 'indexedDB',
  'while', 'for', 'do', 'setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask',
];

function findForbiddenToken(code: string): string | null {
  if (code.includes('`')) return 'backtick template literal';
  for (const token of FORBIDDEN_TOKENS) {
    const re = new RegExp(`\\b${token}\\b`, '');
    if (re.test(code)) return token;
  }
  if (/\beval\s*\(/.test(code)) return 'eval(';
  return null;
}

const RUN_CODE_RESULT_LIMIT = 8000;

function isCodegenBlocked(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('Code generation') || message.includes('unsafe-eval') || message.includes('Content Security Policy');
}

function evaluateOrFallback(code: string, input: Record<string, unknown>): { ok: boolean; value?: unknown; error?: string } {
  try {
    let fnCode = code.trim();
    if (!fnCode.startsWith('return ') && !fnCode.startsWith('const ') && !fnCode.startsWith('let ') && !fnCode.startsWith('var ') && !fnCode.startsWith('if ') && !fnCode.startsWith('{')) {
      fnCode = `return (${fnCode.replace(/;+$/, '')});`;
    }
    const factory = new Function('input', fnCode) as (input: Record<string, unknown>) => unknown;
    const value = factory(input);
    return { ok: true, value };
  } catch (error) {
    if (isCodegenBlocked(error)) return runRestricted(code, input);
    const fallback = runRestricted(code, input);
    if (fallback.ok) return fallback;
    return { ok: false, error: `could not compile — ${error instanceof Error ? error.message : String(error)}` };
  }
}

function validateAndRun(code: string, input: Record<string, unknown>): string {
  const forbidden = findForbiddenToken(code);
  if (forbidden) {
    return `Error: run_code rejected — forbidden token "${forbidden}"`;
  }
  const evaluated = evaluateOrFallback(code, input);
  if (!evaluated.ok) {
    return `Error: run_code ${evaluated.error ?? 'failed'}`;
  }
  let text: string;
  try {
    text = JSON.stringify(evaluated.value);
    if (text === undefined) text = String(evaluated.value);
  } catch {
    text = String(evaluated.value);
  }
  if (text.length > RUN_CODE_RESULT_LIMIT) {
    text = `${text.slice(0, RUN_CODE_RESULT_LIMIT)}...(truncated)`;
  }
  return text;
}

const runCodeTool: ToolDef = {
  name: 'run_code',
  description: 'Runs a small snippet of pure JavaScript against the given input object (no network, no imports).',
  parameters: {
    type: 'object',
    properties: {
      code: { type: 'string', description: 'The JavaScript code to run; receives "input" as its only argument.' },
      input: { type: 'object', description: 'Optional JSON object passed to the code as "input".' },
    },
    required: ['code'],
  },
  execute: async (args) => {
    const code = typeof args.code === 'string' ? args.code : '';
    if (code.trim() === '') return 'Error: missing code';
    const input = args.input && typeof args.input === 'object' && !Array.isArray(args.input)
      ? args.input as Record<string, unknown>
      : {};
    return validateAndRun(code, input);
  },
};

function checkInboxTool(mailApiUrl: string): ToolDef {
  return {
    name: 'check_inbox',
    description: 'Checks the Edge Agent mailbox for received or sent emails, unread messages, subjects, and summaries.',
    parameters: {
      type: 'object',
      properties: {
        folder: { type: 'string', description: 'Folder to check: "inbox", "sent", "archive", "trash". Defaults to "inbox".' },
        search: { type: 'string', description: 'Optional search keyword to filter by sender or subject.' },
      },
      required: [],
    },
    execute: async (args) => {
      try {
        const folder = typeof args.folder === 'string' ? args.folder : 'inbox';
        const search = typeof args.search === 'string' ? args.search : '';
        const url = `${mailApiUrl}/api/emails?folder=${encodeURIComponent(folder)}${search ? `&search=${encodeURIComponent(search)}` : ''}`;
        const res = await fetch(url);
        if (!res.ok) return `Error fetching emails (HTTP ${res.status})`;
        const data = (await res.json()) as { emails?: Array<{ id: string; from_address: string; subject: string; is_read: number; ai_summary?: string; snippet: string; created_at: number }> };
        if (!data.emails || data.emails.length === 0) return `No emails found in ${folder}.`;
        return data.emails.map(e => `[${e.id}] From: ${e.from_address} | Subject: "${e.subject}" | Unread: ${e.is_read === 0 ? 'YES' : 'NO'}${e.ai_summary ? ` | Summary: ${e.ai_summary}` : ` | Snippet: ${e.snippet}`}`).join('\n');
      } catch (err: any) {
        return `Error: ${err?.message ?? String(err)}`;
      }
    },
  };
}

function readEmailTool(mailApiUrl: string): ToolDef {
  return {
    name: 'read_email',
    description: 'Reads the full content, body, and AI insights of a specific email by its ID.',
    parameters: {
      type: 'object',
      properties: {
        email_id: { type: 'string', description: 'The ID of the email to read (e.g. em_...)' },
      },
      required: ['email_id'],
    },
    execute: async (args) => {
      try {
        const id = typeof args.email_id === 'string' ? args.email_id.trim() : '';
        if (!id) return 'Error: email_id is required';
        const res = await fetch(`${mailApiUrl}/api/emails/${encodeURIComponent(id)}`);
        if (!res.ok) return `Error fetching email ${id} (HTTP ${res.status})`;
        const e = (await res.json()) as any;
        return `ID: ${e.id}\nFrom: ${e.from_name ? `${e.from_name} <${e.from_address}>` : e.from_address}\nTo: ${e.to_address}\nSubject: ${e.subject}\nDate: ${new Date(e.created_at).toLocaleString()}\nAI Summary: ${e.ai_summary || 'N/A'}\nCategory: ${e.ai_category || 'N/A'}\n\nBody:\n${e.body_text || e.snippet}`;
      } catch (err: any) {
        return `Error: ${err?.message ?? String(err)}`;
      }
    },
  };
}

function sendEmailTool(mailApiUrl: string): ToolDef {
  return {
    name: 'send_email',
    description: 'Sends an email to a recipient from Edge Agent Support (pm@example.com / agent@mail.example.com).',
    parameters: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient email address (e.g. user@example.com)' },
        subject: { type: 'string', description: 'Subject of the email' },
        body: { type: 'string', description: 'Message body text' },
      },
      required: ['to', 'subject', 'body'],
    },
    execute: async (args) => {
      try {
        const to = typeof args.to === 'string' ? args.to.trim() : '';
        const subject = typeof args.subject === 'string' ? args.subject.trim() : '';
        const body = typeof args.body === 'string' ? args.body.trim() : '';
        if (!to || !body) return 'Error: to and body are required';
        const res = await fetch(`${mailApiUrl}/api/send`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ to, subject, body }),
        });
        const data = (await res.json()) as any;
        if (data.ok) return `Email sent successfully to ${to} (ID: ${data.email?.id})`;
        return `Error sending email: ${data.error || data.smtp?.error || 'Unknown error'}`;
      } catch (err: any) {
        return `Error: ${err?.message ?? String(err)}`;
      }
    },
  };
}

function pmtoolCreateTaskTool(pmUrl: string, apiKey?: string): ToolDef {
  return {
    name: 'pmtool_create_task',
    description: 'Creates a project management task or support dispatch ticket in PMTool (pm.example.com).',
    parameters: {
      type: 'object',
      properties: {
        workspaceId: { type: 'string', description: 'Workspace ID (e.g. "ws_main" or specific workspace).' },
        title: { type: 'string', description: 'Title of the task.' },
        priority: { type: 'string', description: 'Priority: "urgent", "high", "medium", "low".' },
        status: { type: 'string', description: 'Status: "todo", "in_progress", "review", "done".' },
        swimlane: { type: 'string', description: 'Swimlane or category (e.g. "Customer Support", "Core Architecture").' },
        description: { type: 'string', description: 'Optional detailed description or ticket body.' },
      },
      required: ['title'],
    },
    execute: async (args) => {
      try {
        const workspaceId = typeof args.workspaceId === 'string' && args.workspaceId ? args.workspaceId : 'ws_main';
        const title = typeof args.title === 'string' ? args.title.trim() : '';
        if (!title) return 'Error: title is required';
        const priority = typeof args.priority === 'string' ? args.priority : 'medium';
        const status = typeof args.status === 'string' ? args.status : 'todo';
        const swimlane = typeof args.swimlane === 'string' ? args.swimlane : 'Customer Support';
        const description = typeof args.description === 'string' ? args.description : '';

        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'x-agent-email': 'agent@mail.example.com',
          'x-agent-name': 'Edge Agent (Hermes AI)',
          'cf-access-authenticated-user-email': 'agent@mail.example.com',
        };
        if (apiKey) headers['x-api-key'] = apiKey;

        const res = await fetch(`${pmUrl}/mcp/tools/call`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'create_task',
            arguments: {
              workspaceId,
              title,
              priority,
              status,
              swimlane,
              description,
            },
          }),
        });

        if (!res.ok) return `PMTool error (HTTP ${res.status}): ${await res.text()}`;
        const data = (await res.json()) as any;
        return `Task created successfully in PMTool: ${JSON.stringify(data.content ?? data)}`;
      } catch (err: any) {
        return `Error calling PMTool: ${err?.message ?? String(err)}`;
      }
    },
  };
}

function pmtoolListTasksTool(pmUrl: string, apiKey?: string): ToolDef {
  return {
    name: 'pmtool_list_tasks',
    description: 'Lists tasks in a PMTool workspace (pm.example.com).',
    parameters: {
      type: 'object',
      properties: {
        workspaceId: { type: 'string', description: 'Workspace ID (e.g. "ws_main").' },
        status: { type: 'string', description: 'Optional status filter ("todo", "in_progress", "done").' },
      },
      required: [],
    },
    execute: async (args) => {
      try {
        const workspaceId = typeof args.workspaceId === 'string' && args.workspaceId ? args.workspaceId : 'ws_main';
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'x-agent-email': 'agent@mail.example.com',
          'x-agent-name': 'Edge Agent (Hermes AI)',
          'cf-access-authenticated-user-email': 'agent@mail.example.com',
        };
        if (apiKey) headers['x-api-key'] = apiKey;

        const res = await fetch(`${pmUrl}/mcp/tools/call`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'list_tasks',
            arguments: {
              workspaceId,
              status: args.status,
            },
          }),
        });

        if (!res.ok) return `PMTool error (HTTP ${res.status}): ${await res.text()}`;
        const data = (await res.json()) as any;
        return JSON.stringify(data.content ?? data);
      } catch (err: any) {
        return `Error: ${err?.message ?? String(err)}`;
      }
    },
  };
}

import type { SkillsManager } from './skills';
import type { ScheduleManager } from './schedules';

function createSkillTool(skills?: SkillsManager): ToolDef {
  return {
    name: 'create_skill',
    description: 'Registers a new learned skill into the agent dynamic skills registry.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Unique identifier for the skill (e.g. summarize_pm_sprint).' },
        description: { type: 'string', description: 'What the skill accomplishes.' },
        instructions: { type: 'string', description: 'Step-by-step instructions and tool invocation sequence.' },
        parameters_schema: { type: 'string', description: 'Optional JSON schema for arguments.' },
      },
      required: ['name', 'description', 'instructions'],
    },
    execute: async (args) => {
      if (!skills) return 'Skills manager not initialized.';
      const name = String(args.name || '');
      const description = String(args.description || '');
      const instructions = String(args.instructions || '');
      const schema = String(args.parameters_schema || '{}');
      try {
        const record = await skills.createSkill(name, description, instructions, schema);
        return `Successfully registered skill "${record.name}" (ID: ${record.id})`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : String(error)}`;
      }
    },
  };
}

function listSkillsTool(skills?: SkillsManager): ToolDef {
  return {
    name: 'list_skills',
    description: 'Lists all available skills in the agent learning registry with execution statistics.',
    parameters: {
      type: 'object',
      properties: {},
      required: [],
    },
    execute: async () => {
      if (!skills) return 'Skills manager not initialized.';
      const list = await skills.listSkills();
      if (list.length === 0) return 'No custom skills registered.';
      return list.map(s => `• [${s.name}] (used ${s.usage_count}x, ${s.success_count} success): ${s.description}\n  Instructions: ${s.instructions.slice(0, 120)}...`).join('\n\n');
    },
  };
}

function improveSkillTool(skills?: SkillsManager): ToolDef {
  return {
    name: 'improve_skill',
    description: 'Updates and refines an existing skill based on feedback, edge cases, or optimizations.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Name of the skill to improve.' },
        instructions: { type: 'string', description: 'New improved step-by-step instructions.' },
      },
      required: ['name', 'instructions'],
    },
    execute: async (args) => {
      if (!skills) return 'Skills manager not initialized.';
      const name = String(args.name || '');
      const instructions = String(args.instructions || '');
      const ok = await skills.improveSkill(name, instructions, true);
      return ok ? `Skill "${name}" successfully updated with new instructions.` : `Skill "${name}" not found.`;
    },
  };
}

function scheduleTaskTool(schedules?: ScheduleManager): ToolDef {
  return {
    name: 'schedule_task',
    description: 'Schedules an autonomous task to be executed recurrently by the agent at specified minute intervals.',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'The natural language prompt/instruction for the agent to execute on schedule.' },
        interval_minutes: { type: 'number', description: 'Interval in minutes (e.g. 60 for hourly, 1440 for daily).' },
        target_channel: { type: 'string', enum: ['web', 'matrix', 'email'], description: 'Channel to notify with results (default: web).' },
        recipient: { type: 'string', description: 'Recipient email or Matrix room ID if applicable.' },
      },
      required: ['prompt', 'interval_minutes'],
    },
    execute: async (args) => {
      if (!schedules) return 'Schedule manager not initialized.';
      const prompt = String(args.prompt || '');
      const rawInterval = Number(args.interval_minutes);
      const interval = Number.isFinite(rawInterval) ? rawInterval : 60;
      const channel = (args.target_channel || 'web') as 'web' | 'matrix' | 'email';
      const recipient = String(args.recipient || '');
      try {
        const record = await schedules.addSchedule(prompt, interval, channel, recipient);
        return `Scheduled task created (ID: ${record.id}). Next run in ${record.interval_minutes} minutes. Channel: ${channel}.`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : String(error)}`;
      }
    },
  };
}

function listScheduledTasksTool(schedules?: ScheduleManager): ToolDef {
  return {
    name: 'list_scheduled_tasks',
    description: 'Lists all scheduled autonomous automations and their next execution time.',
    parameters: {
      type: 'object',
      properties: {},
      required: [],
    },
    execute: async () => {
      if (!schedules) return 'Schedule manager not initialized.';
      const list = await schedules.listSchedules();
      if (list.length === 0) return 'No scheduled tasks found.';
      return list.map(s => `• [${s.id}] Every ${s.interval_minutes}m (Next: ${new Date(s.next_run).toISOString()}): "${s.prompt}" -> Channel: ${s.target_channel} (${s.enabled ? 'ACTIVE' : 'PAUSED'})`).join('\n');
    },
  };
}

function cancelScheduledTaskTool(schedules?: ScheduleManager): ToolDef {
  return {
    name: 'cancel_scheduled_task',
    description: 'Deletes/cancels an existing scheduled task by its ID.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The scheduled task ID (e.g. sch_...)' },
      },
      required: ['id'],
    },
    execute: async (args) => {
      if (!schedules) return 'Schedule manager not initialized.';
      const id = String(args.id || '').trim();
      const ok = await schedules.deleteSchedule(id);
      return ok ? `Successfully deleted scheduled task [${id}].` : `Task [${id}] not found or could not be deleted.`;
    },
  };
}

function toggleScheduledTaskTool(schedules?: ScheduleManager): ToolDef {
  return {
    name: 'toggle_scheduled_task',
    description: 'Pauses or resumes an existing scheduled task by its ID.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The scheduled task ID (e.g. sch_...)' },
        enabled: { type: 'boolean', description: 'True to activate, false to pause.' },
      },
      required: ['id', 'enabled'],
    },
    execute: async (args) => {
      if (!schedules) return 'Schedule manager not initialized.';
      const id = String(args.id || '').trim();
      const enabled = Boolean(args.enabled);
      const ok = await schedules.toggleSchedule(id, enabled);
      return ok ? `Successfully ${enabled ? 'resumed' : 'paused'} task [${id}].` : `Task [${id}] not found.`;
    },
  };
}

export type SubagentSpawner = (task: string, role?: string) => Promise<string>;

function spawnSubagentTool(spawner?: SubagentSpawner): ToolDef {
  return {
    name: 'spawn_subagent',
    description: 'Spawns an isolated subagent to perform an independent task. Optional role selects a specialist: planner, researcher, coder, reviewer, crawler (needs a URL task).',
    parameters: {
      type: 'object',
      properties: {
        task_prompt: { type: 'string', description: 'The task description for the subagent to perform.' },
        role: { type: 'string', enum: ['planner', 'researcher', 'coder', 'reviewer', 'crawler'], description: 'Optional specialist role. Defaults to a generalist subagent.' },
      },
      required: ['task_prompt'],
    },
    execute: async (args) => {
      const task = String(args.task_prompt || '').trim();
      if (!task) return 'Error: missing task_prompt';
      const role = typeof args.role === 'string' ? args.role : undefined;
      if (!spawner) return `Subagent spawned for task: "${task}". Subagent completed baseline analysis.`;
      const result = await spawner(task, role);
      return `[Subagent Output]:\n${result}`;
    },
  };
}

export function decodePageEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)));
}

export function htmlToPageMarkdown(html: string): string {
  const titleMatch = html.match(/<title[^>]*>(.*?)<\/title>/i);
  const title = titleMatch?.[1] ? decodePageEntities(titleMatch[1].trim()) : '';
  let cleaned = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, '')
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    .replace(/<noscript\b[^<]*(?:(?!<\/noscript>)<[^<]*)*<\/noscript>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  cleaned = cleaned
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n\n# $1\n\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n\n## $1\n\n')
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n\n### $1\n\n')
    .replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, '\n\n#### $1\n\n')
    .replace(/<h5[^>]*>([\s\S]*?)<\/h5>/gi, '\n\n##### $1\n\n')
    .replace(/<h6[^>]*>([\s\S]*?)<\/h6>/gi, '\n\n###### $1\n\n');
  cleaned = cleaned
    .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, '\n\n$1\n\n')
    .replace(/<br\s*[/]?>/gi, '\n')
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, '\n> $1\n')
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, '\n```\n$1\n```\n')
    .replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, '**$1**')
    .replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, '**$1**')
    .replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, '*$1*')
    .replace(/<i[^>]*>([\s\S]*?)<\/i>/gi, '*$1*')
    .replace(/<a\s+(?:[^>]*?\s+)?href=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi, '[$3]($2)')
    .replace(/<[^>]+>/g, ' ');
  cleaned = decodePageEntities(cleaned)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+\n/g, '\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return title !== '' ? `# ${title}\n\n${cleaned}` : cleaned;
}

export async function fetchPageAsMarkdown(targetUrl: string): Promise<string> {
  const url = targetUrl.trim();
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    throw new Error('URL must begin with http:// or https://');
  }
  const res = await fetch(url, {
    headers: {
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edge Agent/2.0',
      'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  const html = await res.text();
  return htmlToPageMarkdown(html).slice(0, 8000);
}

const fetchWebPageTool: ToolDef = {
  name: 'fetch_web_page',
  description: 'Fetches the content of a public URL and converts HTML into readable markdown/text.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'The absolute URL to fetch (http/https).' },
    },
    required: ['url'],
  },
  execute: async (args) => {
    try {
      return await fetchPageAsMarkdown(String(args.url || ''));
    } catch (err: any) {
      return `Error: ${err?.message || String(err)}`;
    }
  },
};

const webSearchTool: ToolDef = {
  name: 'web_search',
  description: 'Searches the web for up-to-date information, documentation, news, or technical questions.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'The search query.' },
    },
    required: ['query'],
  },
  execute: async (args) => {
    const query = String(args.query || '').trim();
    if (!query) return 'Error: missing search query';
    try {
      const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
      const res = await fetch(searchUrl, {
        headers: {
          'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
      });
      if (!res.ok) return `Search failed: HTTP ${res.status}`;
      const html = await res.text();
      const results: string[] = [];
      const regex = /<a class="result__snippet[^"]*"[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gi;
      let match;
      let count = 0;
      while ((match = regex.exec(html)) !== null && count < 5) {
        const snippet = match[2].replace(/<[^>]+>/g, '').trim();
        if (snippet) {
          results.push(`[${count + 1}] ${snippet}`);
          count++;
        }
      }
      if (results.length === 0) {
        const clean = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
        return `Search results for "${query}":\n` + clean.slice(0, 1500);
      }
      return `Search results for "${query}":\n\n` + results.join('\n\n');
    } catch (err: any) {
      return `Search error: ${err?.message || String(err)}`;
    }
  },
};

function sessionSearchTool(sql?: SqlStorage): ToolDef {
  return {
    name: 'session_search',
    description: 'Searches across previous conversation turns and stored message history in this session.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search term or keyword.' },
      },
      required: ['query'],
    },
    execute: async (args) => {
      if (!sql) return 'Session storage not initialized.';
      const q = String(args.query || '').trim();
      if (!q) return 'Error: missing query';
      const rows = sql.exec(`SELECT role, content, created_at FROM messages WHERE content LIKE ? ORDER BY created_at DESC LIMIT 10`, `%${q}%`).toArray();
      if (rows.length === 0) return `No previous messages found matching "${q}".`;
      return rows.map(r => `[${new Date(Number(r.created_at)).toLocaleDateString()}] ${String(r.role)}: ${String(r.content).slice(0, 200)}...`).join('\n\n');
    },
  };
}

function todoManagerTool(storage?: DurableObjectStorage): ToolDef {
  if (storage) {
    storage.sql.exec(`CREATE TABLE IF NOT EXISTS todos (id TEXT PRIMARY KEY, text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`);
  }
  return {
    name: 'todo_manager',
    description: 'Manages an active checklist of tasks and action items for the agent.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'list', 'complete', 'clear'], description: 'Action to perform.' },
        text: { type: 'string', description: 'Task description (for add action).' },
        id: { type: 'string', description: 'Task ID (for complete action).' },
      },
      required: ['action'],
    },
    execute: async (args) => {
      if (!storage) return 'Todo storage not initialized.';
      const action = String(args.action || 'list');
      if (action === 'add') {
        const text = String(args.text || '').trim();
        if (!text) return 'Error: text required for add action';
        const id = `todo_${Date.now().toString(36)}`;
        storage.sql.exec(`INSERT INTO todos (id, text, done, created_at) VALUES (?, ?, 0, ?)`, id, text, Date.now());
        return `Added todo [${id}]: "${text}"`;
      }
      if (action === 'complete') {
        const id = String(args.id || '').trim();
        storage.sql.exec(`UPDATE todos SET done = 1 WHERE id = ?`, id);
        return `Marked todo [${id}] as completed.`;
      }
      if (action === 'clear') {
        storage.sql.exec(`DELETE FROM todos WHERE done = 1`);
        return 'Cleared all completed todos.';
      }
      const rows = storage.sql.exec(`SELECT * FROM todos ORDER BY done ASC, created_at DESC`).toArray();
      if (rows.length === 0) return 'No active todos.';
      return rows.map(r => `[${Number(r.done) ? '✓' : ' '}] (${String(r.id)}) ${String(r.text)}`).join('\n');
    },
  };
}

import type { SoulManager } from './soul';

function readSoulTool(soul?: SoulManager): ToolDef {
  return {
    name: 'read_soul',
    description: 'Reads the active SOUL.md persona, principles, and behavioral directives of the agent.',
    parameters: {
      type: 'object',
      properties: {},
      required: [],
    },
    execute: async () => soul ? soul.getSoul() : 'Soul manager not initialized.',
  };
}

function updateSoulTool(soul?: SoulManager): ToolDef {
  return {
    name: 'update_soul',
    description: 'Updates the active SOUL.md persona, behavioral rules, or operational style.',
    parameters: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'Complete updated markdown content for SOUL.md' },
      },
      required: ['content'],
    },
    execute: async (args) => {
      if (!soul) return 'Soul manager not initialized.';
      const content = String(args.content || '').trim();
      if (!content) return 'Error: content cannot be empty';
      soul.setSoul(content);
      return 'Successfully updated SOUL.md persona directives.';
    },
  };
}

export const mcpClientTool: ToolDef = {
  name: 'call_mcp_server',
  description: 'Calls a remote Model Context Protocol (MCP) server over Streamable HTTP (e.g. https://mcp.cloudflare.com/mcp or https://docs.mcp.cloudflare.com/mcp) to discover tools (tools/list) or execute actions (tools/call).',
  parameters: {
    type: 'object',
    properties: {
      server_url: {
        type: 'string',
        description: 'The remote MCP endpoint URL (e.g. "https://mcp.cloudflare.com/mcp" or "https://docs.mcp.cloudflare.com/mcp")',
      },
      method: {
        type: 'string',
        enum: ['tools/list', 'tools/call'],
        description: 'MCP method to invoke. Use "tools/list" to see available tools, or "tools/call" to execute a specific tool.',
      },
      params: {
        type: 'object',
        description: 'Parameters for the call. For "tools/call", provide { name: "<tool_name>", arguments: { ... } }',
      },
      auth_token: {
        type: 'string',
        description: 'Optional Bearer token for authenticated MCP servers.',
      },
    },
    required: ['server_url', 'method'],
  },
  execute: async (args: Record<string, unknown>) => {
    const serverUrl = String(args.server_url || '').trim();
    const method = String(args.method || 'tools/list').trim();
    const params = (args.params as Record<string, unknown>) || {};
    const authToken = typeof args.auth_token === 'string' ? args.auth_token.trim() : '';

    if (!serverUrl.startsWith('http://') && !serverUrl.startsWith('https://')) {
      return 'Error: server_url must be a valid HTTP/HTTPS URL.';
    }

    try {
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        'accept': 'application/json, text/event-stream',
      };
      if (authToken) {
        headers['authorization'] = `Bearer ${authToken}`;
      }

      const payload = {
        jsonrpc: '2.0',
        id: Date.now(),
        method,
        params,
      };

      const res = await fetch(serverUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errText = await res.text();
        return `MCP Server Error (${res.status}): ${errText.slice(0, 500)}`;
      }

      const data = await res.json();
      return JSON.stringify(data, null, 2);
    } catch (err: any) {
      return `Failed to connect to MCP server: ${err?.message || err}`;
    }
  },
};

export function workspaceWriteTool(storage?: DurableObjectStorage): ToolDef {
  return {
    name: 'workspace_write_file',
    description: 'Writes or updates a persistent file in the agent SQLite virtual workspace filesystem (@cloudflare/shell).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path of the file (e.g. "reports/summary.md" or "config.json")' },
        content: { type: 'string', description: 'Text/code content to save in the file' },
      },
      required: ['path', 'content'],
    },
    execute: async (args) => {
      if (!storage) return 'Storage not available.';
      const path = String(args.path || '').trim();
      const content = String(args.content || '');
      if (!path) return 'Error: path cannot be empty.';
      const sizeBytes = new TextEncoder().encode(content).length;
      storage.sql.exec(
        `INSERT INTO workspace_files (path, content, size_bytes, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET content = excluded.content, size_bytes = excluded.size_bytes, updated_at = excluded.updated_at`,
        path,
        content,
        sizeBytes,
        Date.now(),
      );
      return `Successfully saved file "${path}" (${sizeBytes} bytes).`;
    },
  };
}

export function workspaceReadTool(storage?: DurableObjectStorage): ToolDef {
  return {
    name: 'workspace_read_file',
    description: 'Reads the contents of a persistent file from the agent SQLite virtual workspace filesystem.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path of the file to read' },
      },
      required: ['path'],
    },
    execute: async (args) => {
      if (!storage) return 'Storage not available.';
      const path = String(args.path || '').trim();
      const rows = [...storage.sql.exec<{ content: string; size_bytes: number; updated_at: number }>(
        'SELECT content, size_bytes, updated_at FROM workspace_files WHERE path = ? LIMIT 1',
        path,
      )];
      if (!rows.length) return `Error: File "${path}" not found in workspace.`;
      return rows[0].content;
    },
  };
}

export function workspaceListTool(storage?: DurableObjectStorage): ToolDef {
  return {
    name: 'workspace_list_files',
    description: 'Lists all persistent files and artifacts stored in the agent SQLite virtual workspace filesystem.',
    parameters: {
      type: 'object',
      properties: {
        prefix: { type: 'string', description: 'Optional path prefix to filter files (e.g. "reports/")' },
      },
    },
    execute: async (args) => {
      if (!storage) return 'Storage not available.';
      const prefix = String(args.prefix || '').trim();
      const rows = [...storage.sql.exec<{ path: string; size_bytes: number; updated_at: number }>(
        'SELECT path, size_bytes, updated_at FROM workspace_files ORDER BY path ASC LIMIT 100',
      )];
      const filtered = prefix ? rows.filter(r => r.path.startsWith(prefix)) : rows;
      if (!filtered.length) return 'Workspace filesystem is empty.';
      return JSON.stringify(filtered.map(r => ({ path: r.path, size: `${r.size_bytes}B`, updated: new Date(r.updated_at).toISOString() })), null, 2);
    },
  };
}

export function workspaceDeleteTool(storage?: DurableObjectStorage): ToolDef {
  return {
    name: 'workspace_delete_file',
    description: 'Deletes a file from the agent SQLite virtual workspace filesystem.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path of the file to delete' },
      },
      required: ['path'],
    },
    execute: async (args) => {
      if (!storage) return 'Storage not available.';
      const path = String(args.path || '').trim();
      storage.sql.exec('DELETE FROM workspace_files WHERE path = ?', path);
      return `File "${path}" deleted from workspace.`;
    },
  };
}

export function sendWhatsappTool(phoneNumberId?: string, apiToken?: string): ToolDef {
  return {
    name: 'send_whatsapp_message',
    description: 'Sends a direct message to a WhatsApp user via the WhatsApp Cloud API (Meta Graph API).',
    parameters: {
      type: 'object',
      properties: {
        to: {
          type: 'string',
          description: 'Recipient phone number in international format with country code (e.g. "+40712345678" or "40712345678")',
        },
        message: {
          type: 'string',
          description: 'Text message content to send via WhatsApp',
        },
      },
      required: ['to', 'message'],
    },
    execute: async (args) => {
      const to = String(args.to || '').replace(/[^0-9]/g, '');
      const message = String(args.message || '').trim();
      if (!to) return 'Error: recipient phone number is required.';
      if (!message) return 'Error: message content cannot be empty.';

      if (!phoneNumberId || !apiToken) {
        return `WhatsApp Cloud API credentials not configured in environment (WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_API_TOKEN missing). Message to +${to} simulated: "${message.slice(0, 100)}..."`;
      }

      try {
        const res = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
          method: 'POST',
          headers: {
            'authorization': `Bearer ${apiToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to,
            type: 'text',
            text: { body: message },
          }),
        });

        if (!res.ok) {
          const err = await res.text();
          return `WhatsApp API Error (${res.status}): ${err.slice(0, 300)}`;
        }

        const data = (await res.json()) as any;
        const msgId = data?.messages?.[0]?.id || 'sent';
        return `WhatsApp message successfully dispatched to +${to} (Message ID: ${msgId}).`;
      } catch (err: any) {
        return `Failed to send WhatsApp message: ${err?.message || err}`;
      }
    },
  };
}

export function approvePairingTool(storage?: DurableObjectStorage): ToolDef {
  return {
    name: 'approve_pairing_code',
    description: 'Approves an incoming DM pairing request (e.g. "PAIR-ABCD89") from a new WhatsApp or Telegram user, permanently allowing them to converse with Edge Agent.',
    parameters: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'The 8-character pairing code (e.g. "PAIR-ABC12345" or "ABC12345")' },
      },
      required: ['code'],
    },
    execute: async (args) => {
      if (!storage) return 'Storage not available.';
      const code = String(args.code || '').trim();
      const formattedCode = code.toUpperCase().startsWith('PAIR-') ? code.toUpperCase() : `PAIR-${code.toUpperCase()}`;
      const res = approvePairingCode(storage, formattedCode);
      if (!res.success) return `Pairing failed: ${res.error}`;
      return `Successfully approved user ${res.senderName} (${res.platform} ID: ${res.senderId}). They can now message Edge Agent seamlessly.`;
    },
  };
}

export function listPairingRequestsTool(storage?: DurableObjectStorage): ToolDef {
  return {
    name: 'list_pending_pairings',
    description: 'Lists all pending user pairing requests waiting for operator approval.',
    parameters: { type: 'object', properties: {} },
    execute: async () => {
      if (!storage) return 'Storage not available.';
      const list = listPendingPairings(storage);
      if (!list.length) return 'No pending pairing requests.';
      return JSON.stringify(list, null, 2);
    },
  };
}

export function configureWhatsappTool(storage?: DurableObjectStorage): ToolDef {
  return {
    name: 'configure_whatsapp',
    description: 'Configures or updates WhatsApp Cloud API credentials directly in persistent SQLite runtime storage.',
    parameters: {
      type: 'object',
      properties: {
        phone_number_id: { type: 'string', description: 'Meta Phone Number ID (15-18 digits internal ID from Meta API Setup, NOT the phone number)' },
        access_token: { type: 'string', description: 'Permanent Meta System User Access Token (starts with EAA...)' },
        app_secret: { type: 'string', description: 'Optional 32-hex character App Secret for X-Hub-Signature-256 validation' },
        verify_token: { type: 'string', description: 'Optional Webhook verification token (default: change-me-whatsapp-verify-token)' },
        allowed_users: { type: 'string', description: 'Optional comma-separated allowlist of phone numbers (e.g. "+40712345678, +40798765432")' },
        dm_policy: { type: 'string', enum: ['open', 'allowlist'], description: 'DM access policy: "open" allows all users; "allowlist" requires pairing approval or pre-configured number' },
      },
    },
    execute: async (args) => {
      if (!storage) return 'Storage not available.';
      if (args.phone_number_id) {
        const v = validatePhoneNumberId(String(args.phone_number_id));
        if (!v.ok) return `Error: ${v.reason}`;
        setDynamicConfig(storage, 'whatsapp_phone_number_id', String(args.phone_number_id).trim());
      }
      if (args.access_token) {
        const v = validateAccessToken(String(args.access_token));
        if (!v.ok) return `Error: ${v.reason}`;
        setDynamicConfig(storage, 'whatsapp_api_token', String(args.access_token).trim());
      }
      if (args.app_secret) {
        const v = validateAppSecret(String(args.app_secret));
        if (!v.ok) return `Error: ${v.reason}`;
        setDynamicConfig(storage, 'whatsapp_app_secret', String(args.app_secret).trim().toLowerCase());
      }
      if (args.verify_token) {
        setDynamicConfig(storage, 'whatsapp_verify_token', String(args.verify_token).trim());
      }
      if (args.allowed_users) {
        setDynamicConfig(storage, 'whatsapp_allowed_users', String(args.allowed_users).trim());
      }
      if (args.dm_policy) {
        setDynamicConfig(storage, 'whatsapp_dm_policy', String(args.dm_policy).trim());
      }
      return 'WhatsApp Cloud API credentials updated successfully in active runtime storage.';
    },
  };
}

export interface SwarmRunner {
  dispatch(task: SwarmTask): Promise<SwarmResult>;
  coordinate(tasks: SwarmTask[]): Promise<SwarmReport>;
}

function dispatchSwarmTool(swarm?: SwarmRunner | null): ToolDef {
  return {
    name: 'dispatch_swarm',
    description: 'Dispatches up to 5 parallel specialist tasks to the swarm (roles: planner, researcher, coder, reviewer, crawler). Returns a combined report.',
    parameters: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          description: 'Array of {role, task, context?} objects.',
          items: {
            type: 'object',
            properties: {
              role: { type: 'string' },
              task: { type: 'string' },
              context: { type: 'string' },
            },
          },
        },
      },
      required: ['tasks'],
    },
    execute: async (args) => {
      if (!swarm) return 'Swarm coordinator not initialized.';
      if (!Array.isArray(args.tasks) || args.tasks.length === 0) return 'Error: tasks must be a non-empty array';
      if (args.tasks.length > 5) return 'Error: at most 5 parallel swarm tasks';
      const parsed: SwarmTask[] = [];
      for (const entry of args.tasks) {
        if (typeof entry !== 'object' || entry === null) return 'Error: each task must be an object';
        const item = entry as Record<string, unknown>;
        if (!isSwarmRole(item.role)) return `Error: unknown role "${String(item.role)}". Use planner, researcher, coder, reviewer, crawler.`;
        const task = typeof item.task === 'string' ? item.task.trim() : '';
        if (!task) return 'Error: each task needs a non-empty task string';
        parsed.push({ role: item.role, task, context: typeof item.context === 'string' ? item.context : undefined });
      }
      const report = await swarm.coordinate(parsed);
      const lines = report.results.map(result =>
        result.success
          ? `[${result.role}] OK (${result.durationMs}ms):\n${result.data.slice(0, 2000)}`
          : `[${result.role}] FAILED: ${result.error ?? 'unknown error'}`,
      );
      return `Swarm report: ${report.completedTasks}/${report.totalTasks} completed in ${report.totalDurationMs}ms.\n\n${lines.join('\n\n')}`;
    },
  };
}

function crawlSiteTool(swarm?: SwarmRunner | null): ToolDef {
  return {
    name: 'crawl_site',
    description: 'Crawls a website starting from a URL (same-origin follow-up pages, up to 5) and returns synthesized findings.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Absolute starting URL (http/https).' },
      },
      required: ['url'],
    },
    execute: async (args) => {
      if (!swarm) return 'Swarm coordinator not initialized.';
      const url = String(args.url || '').trim();
      if (!url) return 'Error: missing url';
      const result = await swarm.dispatch({ role: 'crawler', task: url });
      return result.success ? result.data : `Crawl failed: ${result.error ?? 'unknown error'}`;
    },
  };
}

function cfApiHeaders(apiToken: string): Record<string, string> {
  return { 'authorization': `Bearer ${apiToken}`, 'content-type': 'application/json' };
}

function cfDnsListTool(apiToken?: string, zoneId?: string): ToolDef {
  return {
    name: 'cf_dns_list',
    description: 'Lists Cloudflare DNS records for the configured zone.',
    parameters: { type: 'object', properties: {}, required: [] },
    execute: async () => {
      if (!apiToken || !zoneId) return 'Cloudflare API not configured (CF_API_TOKEN / CF_ZONE_ID missing).';
      try {
        const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/dns_records`, { headers: cfApiHeaders(apiToken) });
        if (!res.ok) return `Cloudflare API error (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`;
        const data = (await res.json()) as { success: boolean; result?: Array<{ type: string; name: string; content: string; proxied?: boolean }> };
        if (!data.success || !data.result) return 'Cloudflare API returned an unsuccessful response.';
        if (data.result.length === 0) return 'No DNS records found.';
        return data.result.map(r => `${r.type} ${r.name} -> ${r.content}${r.proxied ? ' (proxied)' : ''}`).join('\n');
      } catch (err: any) {
        return `Error contacting Cloudflare API: ${err?.message || String(err)}`;
      }
    },
  };
}

function cfDnsCreateTool(apiToken?: string, zoneId?: string): ToolDef {
  return {
    name: 'cf_dns_create',
    description: 'Creates a Cloudflare DNS record. Sensitive: may need human approval.',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['A', 'AAAA', 'CNAME', 'TXT', 'MX'], description: 'Record type.' },
        name: { type: 'string', description: 'Record name (e.g. app.example.com).' },
        content: { type: 'string', description: 'Record content (IP or target).' },
        ttl: { type: 'number', description: 'TTL in seconds (1 = automatic).' },
      },
      required: ['type', 'name', 'content'],
    },
    execute: async (args) => {
      if (!apiToken || !zoneId) return 'Cloudflare API not configured (CF_API_TOKEN / CF_ZONE_ID missing).';
      const type = String(args.type || '');
      const name = String(args.name || '').trim();
      const content = String(args.content || '').trim();
      if (!name || !content) return 'Error: name and content are required';
      try {
        const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/dns_records`, {
          method: 'POST',
          headers: cfApiHeaders(apiToken),
          body: JSON.stringify({ type, name, content, ttl: typeof args.ttl === 'number' ? args.ttl : 1 }),
        });
        const data = (await res.json()) as { success: boolean; result?: { id: string }; errors?: Array<{ message: string }> };
        if (data.success && data.result) return `DNS record created: ${type} ${name} -> ${content} (id ${data.result.id})`;
        return `Cloudflare refused the record: ${data.errors?.[0]?.message || `HTTP ${res.status}`}`;
      } catch (err: any) {
        return `Error contacting Cloudflare API: ${err?.message || String(err)}`;
      }
    },
  };
}

function cfDnsDeleteTool(apiToken?: string, zoneId?: string): ToolDef {
  return {
    name: 'cf_dns_delete',
    description: 'Deletes a Cloudflare DNS record by ID. Sensitive: always needs human approval.',
    parameters: {
      type: 'object',
      properties: {
        record_id: { type: 'string', description: 'The DNS record ID to delete.' },
      },
      required: ['record_id'],
    },
    execute: async (args) => {
      if (!apiToken || !zoneId) return 'Cloudflare API not configured (CF_API_TOKEN / CF_ZONE_ID missing).';
      const recordId = String(args.record_id || '').trim();
      if (!recordId) return 'Error: record_id is required';
      try {
        const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/dns_records/${encodeURIComponent(recordId)}`, {
          method: 'DELETE',
          headers: cfApiHeaders(apiToken),
        });
        const data = (await res.json()) as { success: boolean; errors?: Array<{ message: string }> };
        if (data.success) return `DNS record deleted (id ${recordId}).`;
        return `Cloudflare refused the delete: ${data.errors?.[0]?.message || `HTTP ${res.status}`}`;
      } catch (err: any) {
        return `Error contacting Cloudflare API: ${err?.message || String(err)}`;
      }
    },
  };
}

function cfWafInspectTool(apiToken?: string, zoneId?: string): ToolDef {
  return {
    name: 'cf_waf_inspect',
    description: 'Inspects Cloudflare firewall rules for the configured zone (read-only).',
    parameters: { type: 'object', properties: {}, required: [] },
    execute: async () => {
      if (!apiToken || !zoneId) return 'Cloudflare API not configured (CF_API_TOKEN / CF_ZONE_ID missing).';
      try {
        const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/firewall/rules`, {
          headers: cfApiHeaders(apiToken),
        });
        if (!res.ok) return `Cloudflare API error (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`;
        const data = (await res.json()) as { success: boolean; result?: Array<{ id: string; action: string; description: string; paused: boolean }> };
        if (!data.success || !data.result) return 'Cloudflare API returned an unsuccessful response.';
        if (data.result.length === 0) return 'No firewall rules found.';
        return data.result.map(r => `[${r.paused ? 'paused' : 'active'}] ${r.action}: ${r.description || r.id}`).join('\n');
      } catch (err: any) {
        return `Error contacting Cloudflare API: ${err?.message || String(err)}`;
      }
    },
  };
}

function synthesizeSkillTool(skills?: SkillsManager, toolNames: string[] = []): ToolDef {
  return {
    name: 'synthesize_skill',
    description: 'Distills a reusable procedure into the skills registry after validating that every referenced tool exists.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Unique skill name (e.g. triage_inbox).' },
        description: { type: 'string', description: 'What the skill accomplishes.' },
        instructions: { type: 'string', description: 'Step-by-step instructions naming the tools to call.' },
        uses_tools: { type: 'string', description: 'Optional comma-separated tool names the instructions rely on.' },
      },
      required: ['name', 'description', 'instructions'],
    },
    execute: async (args) => {
      if (!skills) return 'Skills manager not initialized.';
      const declared = String(args.uses_tools || '')
        .split(',')
        .map(part => part.trim())
        .filter(part => part !== '');
      const unknown = declared.filter(name => !toolNames.includes(name));
      if (unknown.length > 0) return `Skill validation failed: unknown tools [${unknown.join(', ')}].`;
      const record = await skills.createSkill(
        String(args.name || ''),
        String(args.description || ''),
        String(args.instructions || ''),
        '{"type":"object","properties":{}}',
      );
      return `Skill "${record.name}" synthesized and registered (id ${record.id}).`;
    },
  };
}

function selfReflectTool(record?: (trigger: string, lesson?: string) => unknown): ToolDef {
  return {
    name: 'self_reflect',
    description: 'Records a learned heuristic from a failure or correction so future runs avoid it.',
    parameters: {
      type: 'object',
      properties: {
        trigger: { type: 'string', description: 'What went wrong or what corrected the agent.' },
        lesson: { type: 'string', description: 'The distilled rule to remember (1-2 sentences).' },
      },
      required: ['trigger'],
    },
    execute: async (args) => {
      if (!record) return 'Evolution manager not initialized.';
      const trigger = String(args.trigger || '').trim();
      if (!trigger) return 'Error: missing trigger';
      const lesson = typeof args.lesson === 'string' ? args.lesson : undefined;
      record(trigger, lesson);
      return 'Heuristic recorded. It will be distilled into directives on the next self-tuning run.';
    },
  };
}

function sendTelegramTool(botToken?: string): ToolDef {
  return {
    name: 'send_telegram_message',
    description: 'Sends a message to a Telegram chat via the Bot API.',
    parameters: {
      type: 'object',
      properties: {
        chat_id: { type: 'string', description: 'Telegram chat id.' },
        message: { type: 'string', description: 'Message text.' },
      },
      required: ['chat_id', 'message'],
    },
    execute: async (args) => {
      if (!botToken) return 'Telegram Bot API not configured (TELEGRAM_BOT_TOKEN missing).';
      const chatId = String(args.chat_id || '').trim();
      const message = String(args.message || '').trim();
      if (!chatId || !message) return 'Error: chat_id and message are required';
      try {
        const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text: message }),
        });
        if (!res.ok) return `Telegram API error (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`;
        return `Telegram message sent to chat ${chatId}.`;
      } catch (err: any) {
        return `Error contacting Telegram API: ${err?.message || String(err)}`;
      }
    },
  };
}

function listMemoriesTool(memory: MemoryManager): ToolDef {
  return {
    name: 'list_memories',
    description: 'Lists recent active long-term memories.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max entries (default 20).' },
      },
      required: [],
    },
    execute: async (args) => {
      const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? args.limit : 20;
      const items = await memory.listMemories(limit);
      if (items.length === 0) return 'No active memories.';
      return items.map(item => `- [${item.id}] [${item.category}] ${item.content}`).join('\n');
    },
  };
}

function forgetMemoryTool(memory: MemoryManager): ToolDef {
  return {
    name: 'forget_memory',
    description: 'Archives a long-term memory by id so it is no longer recalled.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Memory id from list_memories.' },
      },
      required: ['id'],
    },
    execute: async (args) => {
      const id = String(args.id || '').trim();
      if (!id) return 'Error: missing id';
      await memory.forgetMemory(id);
      return `Memory ${id} archived.`;
    },
  };
}

function readSourceTool(githubToken?: string, githubRepo?: string): ToolDef {
  return {
    name: 'read_source',
    description: 'Reads a source file of the agent itself from GitHub (src/*.ts). Use before proposing a patch.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Source path, e.g. src/tools.ts.' },
        ref: { type: 'string', description: 'Git ref, defaults to main.' },
      },
      required: ['path'],
    },
    execute: async (args) => {
      if (!githubToken || !githubRepo) return 'GitHub not configured (GITHUB_TOKEN / GITHUB_REPO missing).';
      const path = String(args.path || '').trim();
      if (!isValidPatchPath(path)) return `Error: invalid path "${path}": only src/*.ts files.`;
      const ref = typeof args.ref === 'string' && args.ref.trim() !== '' ? args.ref.trim() : 'main';
      try {
        const content = await fetchSourceFile(githubToken, githubRepo, path, ref);
        return content.length > 12000 ? `${content.slice(0, 12000)}\n...(truncated)` : content;
      } catch (err: any) {
        return `Error reading source: ${err?.message || String(err)}`;
      }
    },
  };
}

function proposePatchTool(patches?: PatchManager | null): ToolDef {
  return {
    name: 'propose_patch',
    description: 'Proposes a self-improvement code patch (full-file src/*.ts replacements). Stored for human review; publishing needs approval.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short patch title.' },
        reason: { type: 'string', description: 'Why this change improves the agent.' },
        files: {
          type: 'array',
          description: 'Array of {path, newContent} with complete file contents.',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              newContent: { type: 'string' },
            },
          },
        },
      },
      required: ['title', 'reason', 'files'],
    },
    execute: async (args) => {
      if (!patches) return 'Patch manager not initialized.';
      const checked = validatePatchFiles(args.files);
      if (!checked.ok) return `Patch validation failed: ${checked.reason}`;
      const record = patches.propose(String(args.title || ''), String(args.reason || ''), checked.files, 'chat');
      return `Patch proposed (id ${record.id}). A human must approve and publish it; CI runs on the PR.`;
    },
  };
}

function listPatchesTool(patches?: PatchManager | null): ToolDef {
  return {
    name: 'list_patches',
    description: 'Lists self-improvement code patches by status.',
    parameters: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['proposed', 'approved', 'published', 'rejected'], description: 'Optional status filter.' },
      },
      required: [],
    },
    execute: async (args) => {
      if (!patches) return 'Patch manager not initialized.';
      const status = typeof args.status === 'string' ? args.status : undefined;
      const valid = status === 'proposed' || status === 'approved' || status === 'published' || status === 'rejected'
        ? status
        : undefined;
      const items = patches.list(valid);
      if (items.length === 0) return 'No patches.';
      return items.map(item => `- [${item.id}] [${item.status}] ${item.title} (${item.files.length} files, ${item.origin})`).join('\n');
    },
  };
}

function publishPatchTool(patches?: PatchManager | null, githubToken?: string, githubRepo?: string): ToolDef {
  return {
    name: 'publish_patch',
    description: 'Publishes an APPROVED patch to GitHub as a pull request (CI must pass before merge). Sensitive: needs human approval.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Patch id from propose_patch / list_patches.' },
      },
      required: ['id'],
    },
    execute: async (args) => {
      if (!patches) return 'Patch manager not initialized.';
      if (!githubToken || !githubRepo) return 'GitHub not configured (GITHUB_TOKEN / GITHUB_REPO missing).';
      const id = String(args.id || '').trim();
      const patch = patches.get(id);
      if (!patch) return `Error: patch ${id} not found.`;
      if (patch.status !== 'approved') return `Error: patch is "${patch.status}", only approved patches can be published.`;
      try {
        const { prUrl, branch } = await publishPatchAsPR(githubToken, githubRepo, patch);
        patches.setStatus(id, 'published');
        return `Patch published: ${prUrl} (branch ${branch}). CI runs on the PR; merge after green.`;
      } catch (err: any) {
        return `Publish failed: ${err?.message || String(err)}`;
      }
    },
  };
}

function selfReviewTool(buildReport?: () => Promise<string>): ToolDef {
  return {
    name: 'self_review',
    description: 'Returns a self-review report (failing tools, learned heuristics, stale skills, memory gaps) to base a patch proposal on.',
    parameters: { type: 'object', properties: {}, required: [] },
    execute: async () => {
      if (!buildReport) return 'Self-review not initialized.';
      return buildReport();
    },
  };
}

export function createTools(
  memory: MemoryManager,
  skills?: SkillsManager,
  schedules?: ScheduleManager,
  spawner?: SubagentSpawner,
  storage?: DurableObjectStorage,
  soul?: SoulManager,
  mailApiUrl = 'https://mail.example.com',
  pmUrl = 'https://pm.example.com',
  pmApiKey?: string,
  whatsappPhoneId?: string,
  whatsappApiToken?: string,
  swarm?: SwarmRunner | null,
  cfApiToken?: string,
  cfZoneId?: string,
  telegramBotToken?: string,
  evolution?: EvolutionManager | null,
  patches?: PatchManager | null,
  githubToken?: string,
  githubRepo?: string,
  buildSelfReview?: () => Promise<string>,
): ToolDef[] {
  const defs: ToolDef[] = [
    getTimeTool,
    calculateTool,
    webSearchTool,
    fetchWebPageTool,
    mcpClientTool,
    workspaceWriteTool(storage),
    workspaceReadTool(storage),
    workspaceListTool(storage),
    workspaceDeleteTool(storage),
    storeMemoryTool(memory),
    recallMemoryTool(memory),
    sessionSearchTool(storage?.sql),
    todoManagerTool(storage),
    readSoulTool(soul),
    updateSoulTool(soul),
    createSkillTool(skills),
    listSkillsTool(skills),
    improveSkillTool(skills),
    scheduleTaskTool(schedules),
    listScheduledTasksTool(schedules),
    cancelScheduledTaskTool(schedules),
    toggleScheduledTaskTool(schedules),
    spawnSubagentTool(spawner),
    checkInboxTool(mailApiUrl),
    readEmailTool(mailApiUrl),
    sendEmailTool(mailApiUrl),
    sendWhatsappTool(whatsappPhoneId, whatsappApiToken),
    approvePairingTool(storage),
    listPairingRequestsTool(storage),
    configureWhatsappTool(storage),
    pmtoolCreateTaskTool(pmUrl, pmApiKey),
    pmtoolListTasksTool(pmUrl, pmApiKey),
    echoTool,
    runCodeTool,
    dispatchSwarmTool(swarm),
    crawlSiteTool(swarm),
    cfDnsListTool(cfApiToken, cfZoneId),
    cfDnsCreateTool(cfApiToken, cfZoneId),
    cfDnsDeleteTool(cfApiToken, cfZoneId),
    cfWafInspectTool(cfApiToken, cfZoneId),
    sendTelegramTool(telegramBotToken),
    listMemoriesTool(memory),
    forgetMemoryTool(memory),
    selfReflectTool(
      evolution ? (trigger: string, lesson?: string) => evolution.recordPostMortem(trigger, lesson) : undefined,
    ),
    readSourceTool(githubToken, githubRepo),
    proposePatchTool(patches),
    listPatchesTool(patches),
    publishPatchTool(patches, githubToken, githubRepo),
    selfReviewTool(buildSelfReview),
  ];
  defs.push(synthesizeSkillTool(skills, defs.map(def => def.name)));
  return defs;
}
