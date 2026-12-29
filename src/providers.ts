import type { AiBinding, AiMessage, AgentMessage, Env, ToolDef } from './types';

export interface ToolCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export interface LlmResult {
  text?: string;
  toolCall?: ToolCall;
}

export interface LlmProvider {
  run(messages: AgentMessage[], tools: ToolDef[]): Promise<LlmResult>;
}

const DEFAULT_MODEL = '@cf/meta/llama-3.1-8b-instruct';

function lastUserMessage(messages: AgentMessage[]): AgentMessage | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') return messages[i];
  }
  return null;
}

export class MockProvider implements LlmProvider {
  private readonly serverName: string;

  constructor(serverName: string) {
    this.serverName = serverName;
  }

  async run(messages: AgentMessage[], tools: ToolDef[]): Promise<LlmResult> {
    const last = messages[messages.length - 1];
    if (last?.role === 'tool') {
      return { text: `Tool "${last.name ?? 'tool'}" returned: ${last.content}` };
    }
    const userMessage = lastUserMessage(messages);
    if (userMessage) {
      const command = this.detectCommand(userMessage.content, tools);
      if (command) return command;
    }
    return {
      text: `Hello from Edge Agent (mock provider) on ${this.serverName}. Send "!tools" to list the available tools.`,
    };
  }

  private detectCommand(content: string, tools: ToolDef[]): LlmResult | null {
    const line = content.trim();
    if (line === '!time') return { toolCall: { name: 'get_time', args: {} } };

    const add = line.match(/^!add\s+(.+)$/s);
    if (add) return { toolCall: { name: 'calculate', args: { expression: add[1].trim() } } };

    const remember = line.match(/^!remember\s+(.+)$/s);
    if (remember) {
      return { toolCall: { name: 'store_memory', args: { content: remember[1].trim(), category: 'fact' } } };
    }

    const recall = line.match(/^!recall\s+(.+)$/s);
    if (recall) {
      return { toolCall: { name: 'recall_memory', args: { query: recall[1].trim(), top_k: 5 } } };
    }

    const runCode = line.match(/^!run_code\s+(.+)$/s);
    if (runCode) {
      const rest = runCode[1].trim();
      try {
        const args = JSON.parse(rest) as Record<string, unknown>;
        if (typeof args.code === 'string') return { toolCall: { name: 'run_code', args } };
        return { text: 'Error: !run_code expects {"code": "...", "input": {...}}' };
      } catch {
        return { toolCall: { name: 'run_code', args: { code: rest, input: {} } } };
      }
    }

    const echo = line.match(/^!echo\s+(.+)$/s);
    if (echo) {
      return { toolCall: { name: 'echo', args: { text: echo[1].trim() } } };
    }

    if (line === '!tools') {
      return { text: tools.map(tool => `${tool.name}: ${tool.description}`).join('\n') };
    }

    return null;
  }
}

export class WorkersAIProvider implements LlmProvider {
  private readonly ai: AiBinding;
  private readonly model: string;
  private readonly serverName: string;

  constructor(ai: AiBinding, model: string, serverName: string) {
    this.ai = ai;
    this.model = model;
    this.serverName = serverName;
  }

  async run(messages: AgentMessage[], tools: ToolDef[]): Promise<LlmResult> {
    const prompt =
      `You are Edge Agent, a helpful assistant running on ${this.serverName}.\n` +
      'When a task requires one of the listed tools, reply with ONLY a JSON object ' +
      'of the form {"tool_name": "<name>", "tool_args": { ... }} and nothing else.\n' +
      'Available tools:\n' +
      tools.map(tool => `- ${tool.name}: ${tool.description}`).join('\n');
    const modelMessages: AiMessage[] = [
      { role: 'system', content: prompt },
      ...messages.map(message => this.toModelMessage(message)),
    ];
    const result = await this.ai.run(this.model, {
      messages: modelMessages,
      max_tokens: 1024,
      stream: false,
    });
    let raw = '';
    if (typeof result.response === 'string') {
      raw = result.response;
    } else if (typeof (result as Record<string, unknown>).text === 'string') {
      raw = (result as Record<string, unknown>).text as string;
    } else if (typeof result === 'string') {
      raw = result;
    } else if (result && typeof (result as Record<string, unknown>).result === 'object') {
      const inner = (result as Record<string, unknown>).result as Record<string, unknown> | null;
      if (typeof inner?.response === 'string') raw = inner.response;
    }
    raw = raw.trim();
    const toolCall = this.tryParseToolCall(raw, tools);
    if (toolCall) return { toolCall };
    return { text: raw };
  }

  private toModelMessage(message: AgentMessage): AiMessage {
    if (message.role === 'tool') {
      return { role: 'user', content: `Tool "${message.name ?? 'tool'}" returned: ${message.content}` };
    }
    if (message.tool_calls && message.tool_calls.length > 0) {
      const calls = message.tool_calls.map(call => `${call.name}(${JSON.stringify(call.args)})`).join(', ');
      return { role: 'assistant', content: `[tool call] ${calls}` };
    }
    if (message.content === '') return { role: message.role, content: '(no text)' };
    return { role: message.role, content: message.content };
  }

  private tryParseToolCall(raw: string, tools: ToolDef[]): ToolCall | null {
    return tryParseToolCallJson(raw, tools);
  }
}

export interface OpenAICompatibleOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  serverName: string;
  providerName: string;
}

export class OpenAICompatibleProvider implements LlmProvider {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly serverName: string;
  private readonly providerName: string;

  constructor(options: OpenAICompatibleOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = options.baseUrl;
    this.model = options.model;
    this.serverName = options.serverName;
    this.providerName = options.providerName;
  }

  async run(messages: AgentMessage[], tools: ToolDef[]): Promise<LlmResult> {
    if (!this.apiKey) {
      return { text: `Error: missing API key for provider "${this.providerName}". Please configure ${this.providerName.toUpperCase()}_API_KEY.` };
    }

    const systemPrompt = `You are Edge Agent, a helpful conversational assistant running on ${this.serverName}.`;
    const openAiMessages: Array<Record<string, unknown>> = [
      { role: 'system', content: systemPrompt },
    ];

    for (const msg of messages) {
      if (msg.role === 'tool') {
        openAiMessages.push({
          role: 'tool',
          tool_call_id: msg.tool_call_id ?? `call_${msg.name ?? 'tool'}`,
          content: msg.content,
        });
      } else if (msg.role === 'assistant' && msg.tool_calls && msg.tool_calls.length > 0) {
        openAiMessages.push({
          role: 'assistant',
          content: msg.content || null,
          tool_calls: msg.tool_calls.map((call, idx) => ({
            id: call.id ?? msg.tool_call_id ?? `call_${idx}_${call.name}`,
            type: 'function',
            function: {
              name: call.name,
              arguments: JSON.stringify(call.args),
            },
          })),
        });
      } else {
        openAiMessages.push({
          role: msg.role,
          content: msg.content,
        });
      }
    }

    const openAiTools = tools.map(tool => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));

    try {
      const response = await fetch(this.baseUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages: openAiMessages,
          tools: openAiTools.length > 0 ? openAiTools : undefined,
          tool_choice: openAiTools.length > 0 ? 'auto' : undefined,
          stream: false,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        return { text: `Error from ${this.providerName} API (${response.status}): ${errorText}` };
      }

      const data = (await response.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{
              id?: string;
              function?: {
                name?: string;
                arguments?: string;
              };
            }>;
          };
        }>;
      };

      const choice = data.choices?.[0]?.message;
      if (!choice) return { text: 'Error: empty response from LLM' };

      if (choice.tool_calls && choice.tool_calls.length > 0) {
        const firstCall = choice.tool_calls[0];
        const name = firstCall.function?.name;
        const rawArgs = firstCall.function?.arguments ?? '{}';
        if (name && tools.some(t => t.name === name)) {
          try {
            const args = JSON.parse(rawArgs) as Record<string, unknown>;
            return { toolCall: { id: firstCall.id, name, args } };
          } catch {
            // fall through to text
          }
        }
      }

      const raw = (choice.content ?? '').trim();
      const fallbackTool = tryParseToolCallJson(raw, tools);
      if (fallbackTool) return { toolCall: fallbackTool };

      return { text: raw };
    } catch (error) {
      return { text: `Error contacting ${this.providerName} API: ${error instanceof Error ? error.message : String(error)}` };
    }
  }
}

export function extractJsonBlock(text: string): Record<string, unknown> | null {
  const json = extractJsonObject(text);
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as unknown;
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function tryParseToolCallJson(raw: string, tools: ToolDef[]): ToolCall | null {
  const json = extractJsonObject(raw);
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const name = parsed.tool_name;
    const args = parsed.tool_args;
    if (typeof name !== 'string') return null;
    if (typeof args !== 'object' || args === null || Array.isArray(args)) return null;
    if (!tools.some(tool => tool.name === name)) return null;
    return { name, args: args as Record<string, unknown> };
  } catch {
    return null;
  }
}

function extractJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return depth === 0 ? text.slice(start) : null;
}

export class FallbackProvider implements LlmProvider {
  readonly primary: LlmProvider;
  private readonly fallback: LlmProvider;
  private readonly onFallback?: (detail: string) => void;

  constructor(primary: LlmProvider, fallback: LlmProvider, onFallback?: (detail: string) => void) {
    this.primary = primary;
    this.fallback = fallback;
    this.onFallback = onFallback;
  }

  async run(messages: AgentMessage[], tools: ToolDef[]): Promise<LlmResult> {
    try {
      return await this.primary.run(messages, tools);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      try {
        this.onFallback?.(detail);
      } catch {
        // reporting a fallback must never break the chat loop
      }
      return this.fallback.run(messages, tools);
    }
  }
}

export function getProvider(env: Env): LlmProvider {
  const fallbackModel = env.LLM_FALLBACK_MODEL ?? DEFAULT_MODEL;
  const withFallback = (primary: LlmProvider): LlmProvider =>
    new FallbackProvider(primary, new WorkersAIProvider(env.AI, fallbackModel, env.SERVER_NAME ?? 'localhost:8787'));
  if (env.MODEL_PROVIDER === 'deepseek') {
    const apiKey = env.DEEPSEEK_API_KEY ?? '';
    const model = env.LLM_MODEL && !env.LLM_MODEL.startsWith('@cf/') ? env.LLM_MODEL : 'deepseek-v4-flash-vision-exp';
    return withFallback(new OpenAICompatibleProvider({
      apiKey,
      baseUrl: 'https://api.deepseek.com/chat/completions',
      model,
      serverName: env.SERVER_NAME ?? 'localhost:8787',
      providerName: 'deepseek',
    }));
  }
  if (env.MODEL_PROVIDER === 'openai') {
    const apiKey = env.OPENAI_API_KEY ?? '';
    const model = env.LLM_MODEL && !env.LLM_MODEL.startsWith('@cf/') ? env.LLM_MODEL : 'gpt-4o-mini';
    return withFallback(new OpenAICompatibleProvider({
      apiKey,
      baseUrl: env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1/chat/completions',
      model,
      serverName: env.SERVER_NAME ?? 'localhost:8787',
      providerName: 'openai',
    }));
  }
  if (env.MODEL_PROVIDER === 'workersai') {
    return new WorkersAIProvider(env.AI, env.LLM_MODEL ?? DEFAULT_MODEL, env.SERVER_NAME ?? 'localhost:8787');
  }
  return new MockProvider(env.SERVER_NAME ?? 'localhost:8787');
}
