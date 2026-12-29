import type { Agent } from './agent';

export type Role = 'system' | 'user' | 'assistant' | 'tool';

export interface ToolCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export interface AgentMessage {
  role: Role;
  content: string;
  tool_call_id?: string;
  name?: string;
  tool_calls?: ToolCall[];
}

export interface ToolResult {
  tool_call_id: string;
  name: string;
  content: string;
}

export interface JsonSchemaObject {
  type: string;
  description?: string;
  properties?: Record<string, JsonSchemaObject>;
  required?: string[];
  enum?: string[];
  items?: JsonSchemaObject;
}

export interface ToolDef {
  name: string;
  description: string;
  parameters: JsonSchemaObject;
  execute: (args: Record<string, unknown>) => Promise<string>;
}

export interface ChatResponse {
  reply: string;
  toolCalls?: ToolResult[];
}

export interface AiMessage {
  role: string;
  content: string;
}

export interface AiBinding {
  run(model: string, inputs: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export interface Env {
  AI: AiBinding;
  AGENT: DurableObjectNamespace<Agent>;
  VECTORIZE?: VectorizeIndex;
  MODEL_PROVIDER: string;
  SERVER_NAME: string;
  LLM_MODEL?: string;
  AUTH_TOKEN?: string;
  AUTO_MAINTENANCE?: string;
  DEEPSEEK_API_KEY?: string;
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  MATRIX_HOMESERVER_URL?: string;
  MATRIX_USER_ID?: string;
  MATRIX_ACCESS_TOKEN?: string;
  MATRIX_REQUIRE_MENTION?: string;
  MATRIX_ENABLED?: string;
  MAIL_API_URL?: string;
  PMTOOL_API_URL?: string;
  PMTOOL_API_KEY?: string;
  WHATSAPP_API_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_VERIFY_TOKEN?: string;
  WHATSAPP_APP_SECRET?: string;
  WHATSAPP_BRIDGE_SECRET?: string;
  WEBHOOK_SECRET?: string;
  LLM_FALLBACK_MODEL?: string;
  WHATSAPP_ALLOWED_USERS?: string;
  WHATSAPP_DM_POLICY?: string;
  WHATSAPP_REPLY_PREFIX?: string;
  CF_ACCESS_AUD?: string;
  CF_ACCESS_TEAM?: string;
  CF_API_TOKEN?: string;
  CF_ZONE_ID?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  NOSTR_WEBHOOK_SECRET?: string;
  NOSTR_AGENT_PUBKEY?: string;
  HITL_STRICT?: string;
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string;
  AUTO_SELF_REVIEW?: string;
}
