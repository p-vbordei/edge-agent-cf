export interface NostrEvent {
  id: string;
  pubkey: string;
  kind: number;
  content: string;
  tags: string[][];
  created_at: number;
}

export interface NostrIngress {
  id: string;
  sender: string;
  content: string;
  replyToId?: string;
  timestamp: number;
}

export function isTargetedAtAgent(event: NostrEvent, agentPubkey?: string): boolean {
  if (!agentPubkey) return true;
  return event.tags.some(tag => tag[0] === 'p' && tag[1] === agentPubkey);
}

export function toIngress(event: NostrEvent): NostrIngress {
  const replyTo = event.tags.find(tag => tag[0] === 'e')?.[1];
  return {
    id: event.id,
    sender: event.pubkey,
    content: event.content,
    replyToId: replyTo,
    timestamp: event.created_at * 1000,
  };
}

export function isValidNostrEvent(value: unknown): value is NostrEvent {
  if (typeof value !== 'object' || value === null) return false;
  const event = value as Record<string, unknown>;
  return typeof event.id === 'string'
    && typeof event.pubkey === 'string'
    && typeof event.kind === 'number'
    && typeof event.content === 'string'
    && Array.isArray(event.tags)
    && typeof event.created_at === 'number';
}
