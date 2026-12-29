import type { Env } from './types';

export interface MatrixSyncResponse {
  next_batch: string;
  rooms?: {
    join?: Record<string, {
      timeline?: {
        events?: MatrixEvent[];
      };
    }>;
    invite?: Record<string, unknown>;
  };
}

export interface MatrixEvent {
  event_id: string;
  type: string;
  sender: string;
  origin_server_ts: number;
  content: {
    msgtype?: string;
    body?: string;
    [key: string]: unknown;
  };
}

export class MatrixClient {
  private readonly homeserver: string;
  private readonly accessToken: string;
  private readonly userId: string;

  constructor(homeserver: string, accessToken: string, userId: string) {
    this.homeserver = homeserver.replace(/\/+$/, '');
    this.accessToken = accessToken;
    this.userId = userId;
  }

  async sync(since?: string, timeoutMs = 15000): Promise<MatrixSyncResponse | null> {
    const url = new URL(`${this.homeserver}/_matrix/client/v3/sync`);
    url.searchParams.set('timeout', String(timeoutMs));
    if (since) url.searchParams.set('since', since);

    try {
      const res = await fetch(url.toString(), {
        headers: {
          authorization: `Bearer ${this.accessToken}`,
        },
      });
      if (!res.ok) return null;
      return (await res.json()) as MatrixSyncResponse;
    } catch {
      return null;
    }
  }

  async joinRoom(roomIdOrAlias: string): Promise<string | null> {
    const path = `/_matrix/client/v3/join/${encodeURIComponent(roomIdOrAlias)}`;
    try {
      const res = await fetch(`${this.homeserver}${path}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({}),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { room_id?: string };
      return data.room_id ?? null;
    } catch {
      return null;
    }
  }

  async sendMessage(roomId: string, body: string): Promise<boolean> {
    const txnId = `txn_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const path = `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/m.room.message/${txnId}`;
    try {
      const res = await fetch(`${this.homeserver}${path}`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${this.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          msgtype: 'm.text',
          body,
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async setTyping(roomId: string, typing: boolean, timeoutMs = 10000): Promise<void> {
    const path = `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/typing/${encodeURIComponent(this.userId)}`;
    try {
      await fetch(`${this.homeserver}${path}`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${this.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          typing,
          timeout: timeoutMs,
        }),
      });
    } catch {
      // ignore typing error
    }
  }
}

export async function processMatrixSync(env: Env, timeoutMs = 5000): Promise<{ processed: number; newBatch?: string }> {
  const homeserver = env.MATRIX_HOMESERVER_URL;
  const accessToken = env.MATRIX_ACCESS_TOKEN;
  const botUserId = env.MATRIX_USER_ID ?? '@hermes:matrix.example.workers.dev';
  const requireMention = env.MATRIX_REQUIRE_MENTION === 'true';

  if (!homeserver || !accessToken) {
    return { processed: 0 };
  }

  const client = new MatrixClient(homeserver, accessToken, botUserId);

  // We use a dedicated singleton Durable Object for managing the sync cursor and deduping events
  const bridgeId = env.AGENT.idFromName('matrix-bridge-sync-state');
  const bridgeStub = env.AGENT.get(bridgeId);

  // Retrieve current sync token from state
  const stateRes = await bridgeStub.fetch('https://internal/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'matrix_get_cursor', args: {} }),
  });
  const stateData = (await stateRes.json().catch(() => ({}))) as { since?: string; processed?: string[] };
  const since = stateData.since;
  const alreadyProcessed = new Set(stateData.processed ?? []);

  const syncResult = await client.sync(since, timeoutMs);
  if (!syncResult) return { processed: 0 };

  const nextBatch = syncResult.next_batch;
  let processedCount = 0;
  const newProcessedEvents: string[] = [];

  // Handle invites: auto-join
  if (syncResult.rooms?.invite) {
    for (const roomId of Object.keys(syncResult.rooms.invite)) {
      await client.joinRoom(roomId);
    }
  }

  // Handle joined room messages
  if (syncResult.rooms?.join) {
    for (const [roomId, roomData] of Object.entries(syncResult.rooms.join)) {
      const events = roomData.timeline?.events ?? [];

      // If this is the initial sync, record events as already processed to avoid replaying history
      if (!since) {
        for (const event of events) {
          newProcessedEvents.push(event.event_id);
        }
        continue;
      }

      for (const event of events) {
        if (event.type !== 'm.room.message') continue;
        if (event.content.msgtype !== 'm.text') continue;
        if (alreadyProcessed.has(event.event_id)) continue;

        const sender = (event.sender ?? '').toLowerCase();
        if (
          sender === botUserId.toLowerCase() ||
          sender.startsWith('@hermes:') ||
          sender.startsWith('@agent:') ||
          sender.startsWith('@bot:')
        ) {
          newProcessedEvents.push(event.event_id);
          continue;
        }

        if (event.origin_server_ts && Date.now() - event.origin_server_ts > 5 * 60 * 1000) {
          newProcessedEvents.push(event.event_id);
          continue;
        }

        const body = (typeof event.content.body === 'string' ? event.content.body : '').trim();
        if (!body) continue;

        const botPrefix = botUserId.split(':')[0].replace('@', '').toLowerCase();
        const lowerBody = body.toLowerCase();
        const isMentioned = lowerBody.includes('hermes') ||
          lowerBody.includes('@hermes') ||
          lowerBody.includes('agent') ||
          lowerBody.includes('@agent') ||
          lowerBody.includes(botPrefix) ||
          lowerBody.includes(botUserId.toLowerCase());
        const isCommand = body.startsWith('!');

        if (requireMention && !isMentioned && !isCommand) {
          newProcessedEvents.push(event.event_id);
          continue;
        }

        // Clean mention from prompt text
        let cleanPrompt = body
          .replace(/@(agent|hermes)(:[a-zA-Z0-9.-]+)?/gi, '')
          .replace(new RegExp(`${botUserId}`, 'gi'), '')
          .trim();
        if (!cleanPrompt) cleanPrompt = body;

        // Show typing indicator in Matrix
        await client.setTyping(roomId, true);

        // Dispatch to Room Agent DO
        const roomAgentId = env.AGENT.idFromName(`matrix-room-${roomId}`);
        const roomAgent = env.AGENT.get(roomAgentId);

        const chatRes = await roomAgent.fetch('https://internal/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ message: cleanPrompt }),
        });

        const chatData = (await chatRes.json().catch(() => ({}))) as { reply?: string; error?: string };
        const replyText = chatData.reply ?? chatData.error;

        // Turn off typing
        await client.setTyping(roomId, false);

        // Send response only if valid and not an internal DO reset message
        if (replyText && !replyText.includes('Durable Object reset')) {
          await client.sendMessage(roomId, replyText);
        }

        newProcessedEvents.push(event.event_id);
        processedCount += 1;
      }
    }
  }

  // Save new sync cursor and processed events in bridge state
  await bridgeStub.fetch('https://internal/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      method: 'matrix_save_cursor',
      args: { since: nextBatch, processedEvents: newProcessedEvents },
    }),
  });

  return { processed: processedCount, newBatch: nextBatch };
}
