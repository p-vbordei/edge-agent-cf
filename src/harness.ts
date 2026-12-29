import { num, str } from './memory';
import type { LlmProvider } from './providers';
import type { AgentMessage, ChatResponse, Role, ToolDef, ToolResult } from './types';

export interface HarnessHooks {
  onTool?: (name: string, args: Record<string, unknown>, result: string, durationMs: number) => void;
  onBeforeTool?: (name: string, args: Record<string, unknown>) => string | null;
  onToolError?: (name: string, args: Record<string, unknown>, error: string) => void;
}

export interface SqlStore {
  sql: SqlStorage;
}

export interface HarnessOptions {
  maxSteps?: number;
  maxInputTokens?: number;
  headroom?: number;
  systemPrompt?: string;
  keepRecent?: number;
}

interface MessageMeta {
  tool_call_id?: string;
  name?: string;
  args?: Record<string, unknown>;
}

const DEFAULT_OPTIONS: Required<HarnessOptions> = {
  maxSteps: 5,
  maxInputTokens: 6000,
  headroom: 0.85,
  systemPrompt: '',
  keepRecent: 6,
};

const SUMMARY_SOURCE_LIMIT = 12;
const SUMMARY_LENGTH_LIMIT = 2000;
const MESSAGE_SNIPPET_LIMIT = 120;
const COMPACT_SUMMARY_LIMIT = 2000;

function truncate(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}...`;
}

function parseMeta(text: string): MessageMeta {
  try {
    const parsed = JSON.parse(text) as MessageMeta;
    const meta: MessageMeta = {};
    if (typeof parsed.tool_call_id === 'string') meta.tool_call_id = parsed.tool_call_id;
    if (typeof parsed.name === 'string') meta.name = parsed.name;
    if (parsed.args && typeof parsed.args === 'object' && !Array.isArray(parsed.args)) {
      meta.args = parsed.args;
    }
    return meta;
  } catch {
    return {};
  }
}

export class MessageStore {
  private readonly sql: SqlStorage;

  constructor(storage: SqlStore) {
    this.sql = storage.sql;
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        tool_calls TEXT,
        created_at INTEGER NOT NULL
      )`,
    );
  }

  insertMessage(role: Role, content: string, meta?: MessageMeta): void {
    const createdAt = Date.now();
    const toolCalls = meta && (meta.args || meta.name || meta.tool_call_id)
      ? JSON.stringify({ tool_call_id: meta.tool_call_id ?? null, name: meta.name ?? null, args: meta.args ?? null })
      : null;
    this.sql.exec(
      `INSERT INTO messages (id, role, content, tool_calls, created_at) VALUES (?, ?, ?, ?, ?)`,
      crypto.randomUUID(), role, content, toolCalls, createdAt,
    );
  }

  listMessages(): AgentMessage[] {
    return this.sql
      .exec(`SELECT role, content, tool_calls FROM messages ORDER BY created_at ASC, rowid ASC`)
      .toArray()
      .map(row => this.rowToMessage(row));
  }

  readRecent(limit = 50): AgentMessage[] {
    return this.sql
      .exec(`SELECT role, content, tool_calls FROM messages ORDER BY created_at DESC, rowid DESC LIMIT ?`, limit)
      .toArray()
      .reverse()
      .map(row => this.rowToMessage(row));
  }

  async status(): Promise<{ messageCount: number; lastActivity: number | null }> {
    const countRow = this.sql.exec(`SELECT COUNT(*) AS n FROM messages`).one();
    const lastRows = this.sql
      .exec(`SELECT created_at FROM messages ORDER BY created_at DESC LIMIT 1`)
      .toArray();
    return {
      messageCount: num(countRow.n),
      lastActivity: lastRows.length > 0 ? num(lastRows[0].created_at) : null,
    };
  }

  clear(): void {
    this.sql.exec(`DELETE FROM messages`);
  }

  clearSince(timestamp: number): void {
    this.sql.exec(`DELETE FROM messages WHERE created_at >= ?`, timestamp);
  }

  compactConversation(cutoff: number): string | null {
    const rows = this.sql
      .exec(
        `SELECT id, role, content, created_at FROM messages
         WHERE created_at < ? ORDER BY created_at ASC, rowid ASC`,
        cutoff,
      )
      .toArray();
    if (rows.length === 0) return null;

    const lines: string[] = [];
    const ids: string[] = [];
    let oldest = Number.POSITIVE_INFINITY;
    for (const row of rows) {
      const role = str(row.role);
      const firstLine = str(row.content).split('\n')[0].trim();
      if (firstLine !== '') lines.push(`${role}: ${firstLine}`);
      oldest = Math.min(oldest, num(row.created_at));
      ids.push(str(row.id));
    }
    const summary = truncate(`[Summary]\n${lines.join('\n')}`, COMPACT_SUMMARY_LIMIT);
    this.sql.exec(`DELETE FROM messages WHERE created_at < ?`, cutoff);
    this.sql.exec(
      `INSERT INTO messages (id, role, content, tool_calls, created_at) VALUES (?, 'system', ?, NULL, ?)`,
      crypto.randomUUID(), summary, Math.round(oldest),
    );
    return summary;
  }

  private rowToMessage(row: Record<string, SqlStorageValue>): AgentMessage {
    const message: AgentMessage = { role: str(row.role) as Role, content: str(row.content) };
    if (typeof row.tool_calls === 'string' && row.tool_calls.length > 0) {
      const meta = parseMeta(row.tool_calls);
      if (meta.tool_call_id) message.tool_call_id = meta.tool_call_id;
      if (meta.name) message.name = meta.name;
      if (meta.args) message.tool_calls = [{ id: meta.tool_call_id, name: meta.name ?? 'tool', args: meta.args }];
    }
    return message;
  }
}

export class Harness {
  private readonly stores: MessageStore;
  private readonly options: Required<HarnessOptions>;
  private readonly tools: ToolDef[];
  private readonly provider: LlmProvider;

  constructor(store: MessageStore, provider: LlmProvider, tools: ToolDef[], options: HarnessOptions = {}) {
    this.stores = store;
    this.provider = provider;
    this.tools = tools;
    this.options = { ...DEFAULT_OPTIONS, ...options };
  }

  async processUserMessage(message: string, hooks?: HarnessHooks): Promise<ChatResponse> {
    this.stores.insertMessage('user', message);

    let working = this.applyContextGuard(this.stores.listMessages());
    working = this.withSystemPrompt(working);

    const toolCalls: ToolResult[] = [];
    let reply = '';

    for (let step = 0; ; step += 1) {
      const result = await this.provider.run(working, this.tools);
      if (!result.toolCall) {
        reply = (result.text ?? '').trim();
        break;
      }
      if (step >= this.options.maxSteps) {
        reply = `Step limit reached while the model wanted to call tool "${result.toolCall.name}".`;
        break;
      }

      const call = result.toolCall;
      const tool = this.tools.find(candidate => candidate.name === call.name);
      const toolCallId = call.id ?? crypto.randomUUID();
      let content: string;
      const started = Date.now();
      const blocked = hooks?.onBeforeTool?.(call.name, call.args) ?? null;
      if (blocked !== null) {
        content = blocked;
      } else {
        try {
          content = tool ? await tool.execute(call.args) : `Error: unknown tool "${call.name}"`;
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          content = `Tool "${call.name}" failed: ${detail}`;
          hooks?.onToolError?.(call.name, call.args, detail);
        }
      }
      hooks?.onTool?.(call.name, call.args, content, Date.now() - started);

      this.stores.insertMessage('assistant', '', { tool_call_id: toolCallId, name: call.name, args: call.args });
      this.stores.insertMessage('tool', content, { tool_call_id: toolCallId, name: call.name });
      toolCalls.push({ tool_call_id: toolCallId, name: call.name, content });

      working.push({ role: 'assistant', content: '', tool_calls: [{ id: toolCallId, name: call.name, args: call.args }], tool_call_id: toolCallId });
      working.push({ role: 'tool', content, name: call.name, tool_call_id: toolCallId });
    }

    if (reply === '') reply = '(no response from provider)';
    this.stores.insertMessage('assistant', reply);
    return { reply, toolCalls: toolCalls.length > 0 ? toolCalls : undefined };
  }

  private withSystemPrompt(messages: AgentMessage[]): AgentMessage[] {
    if (this.options.systemPrompt === '') return messages;
    const index = messages.findIndex(message => message.role === 'system');
    if (index === -1) return [{ role: 'system', content: this.options.systemPrompt }, ...messages];
    if (messages[index].content.startsWith(this.options.systemPrompt)) return messages;
    return [{ role: 'system', content: this.options.systemPrompt }, ...messages];
  }

  private estimateTokens(messages: AgentMessage[]): number {
    return messages.reduce((sum, message) => {
      let len = message.content.length;
      if (message.tool_calls) {
        for (const call of message.tool_calls) {
          len += call.name.length + JSON.stringify(call.args).length;
        }
      }
      return sum + Math.ceil(len / 4);
    }, 0);
  }

  private applyContextGuard(messages: AgentMessage[]): AgentMessage[] {
    const budget = this.options.maxInputTokens * this.options.headroom;
    if (this.estimateTokens(messages) <= budget) return messages;

    const systemIndex = messages.findIndex(message => message.role === 'system');
    const systemContent = systemIndex >= 0 ? messages[systemIndex].content : '';
    const rest = systemIndex >= 0
      ? [...messages.slice(0, systemIndex), ...messages.slice(systemIndex + 1)]
      : [...messages];
    if (rest.length <= this.options.keepRecent) return messages;

    const tail = rest.slice(rest.length - this.options.keepRecent);
    const source = rest.slice(0, rest.length - this.options.keepRecent).slice(-SUMMARY_SOURCE_LIMIT);
    const summary = source
      .map(message => {
        let content = message.content;
        if (!content && message.tool_calls && message.tool_calls.length > 0) {
          content = `[call ${message.tool_calls.map(c => `${c.name}(${JSON.stringify(c.args)})`).join(', ')}]`;
        }
        return `${message.role}${message.name ? ` <${message.name}>` : ''}: ${truncate(content, MESSAGE_SNIPPET_LIMIT)}`;
      })
      .join('\n');
    const combined = truncate(
      `${systemContent}${systemContent !== '' ? '\n\n' : ''}[compacted earlier turns]\n${summary}`,
      SUMMARY_LENGTH_LIMIT,
    );
    return [{ role: 'system', content: combined }, ...tail];
  }
}
