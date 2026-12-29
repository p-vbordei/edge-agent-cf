import type { Env } from './types';
import { DEMO_HTML } from './ui';
import {
  resolveAuth,
  loginHtml,
  isEmailAllowed,
  createOtpToken,
  verifyOtpCode,
  sendOtpEmail,
  createSessionToken,
  getSecret,
  constantTimeEqual,
} from './auth';
import { processMatrixSync } from './matrix';
import {
  normalizeWhatsAppId,
  isWhatsAppUserAllowed,
  verifyMetaSignature,
  formatForWhatsApp,
  sendWhatsAppCloudMessage,
} from './whatsapp';
import { isTargetedAtAgent, isValidNostrEvent, toIngress } from './nostr';
import { verifyWebhookSignature } from './webhook';

export { Agent } from './agent';

const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type, authorization, idempotency-key, x-idempotency-key, accept, cf-access-jwt-assertion, cf-access-authenticated-user-email, x-api-key, *',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-max-age': '86400',
};

const FORWARD_HEADERS = ['content-type', 'idempotency-key', 'x-idempotency-key', 'cf-access-authenticated-user-email', 'x-authenticated-user'];
const MAX_MESSAGE_LENGTH = 4096;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(CORS_HEADERS)) {
    if (!headers.has(name)) {
      headers.set(name, value);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function forwardHeaders(request: Request, userEmail?: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const name of FORWARD_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers[name] = value;
  }
  if (userEmail) {
    headers['x-authenticated-user'] = userEmail;
  }
  return headers;
}

async function readJson<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

const ROUTE = /^\/agent\/([^/]+)(?:\/(chat|status|rpc|ws))?\/?$/;

export default {
  async scheduled(event, env, ctx): Promise<void> {
    if (env.MATRIX_HOMESERVER_URL && env.MATRIX_ACCESS_TOKEN) {
      ctx.waitUntil(processMatrixSync(env, 25000));
    }
  },

  async fetch(request, env, ctx): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return withCors(new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': 'content-type, authorization, idempotency-key, x-idempotency-key, accept, cf-access-jwt-assertion, cf-access-authenticated-user-email, x-api-key, *',
          'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'access-control-max-age': '86400',
        },
      }));
    }

    const url = new URL(request.url);
    const auth = await resolveAuth(request, url, env);

    // 0. Static metadata
    if (url.pathname === '/robots.txt') {
      return new Response("User-agent: *\nDisallow: /agent/\nDisallow: /v1/\nDisallow: /auth/\n", {
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }
    if (url.pathname === '/favicon.ico') {
      return new Response(null, { status: 204 });
    }

    // 1. Health check
    if (url.pathname === '/health' || url.pathname === '/api/health') {
      return withCors(json({
        status: 'ok',
        service: 'agent-cf',
        version: '2.0.0',
        edge_runtime: 'cloudflare-workers-durable-objects',
        provider: env.MODEL_PROVIDER,
        matrix_enabled: Boolean(env.MATRIX_HOMESERVER_URL),
        timestamp: new Date().toISOString(),
      }));
    }

    // 2. Matrix sync
    if (url.pathname === '/matrix/sync' || url.pathname === '/matrix/webhook') {
      const timeout = url.searchParams.has('timeout') ? Number(url.searchParams.get('timeout')) : 5000;
      const result = await processMatrixSync(env, timeout);
      return withCors(json({ ok: true, ...result }));
    }

    // 2.1 Universal Gateway: Telegram Webhook
    if (url.pathname === '/webhook/telegram') {
      if (request.method !== 'POST') return withCors(json({ error: 'Method Not Allowed' }, 405));
      if (env.TELEGRAM_WEBHOOK_SECRET) {
        const presented = request.headers.get('x-telegram-bot-api-secret-token');
        if (presented !== env.TELEGRAM_WEBHOOK_SECRET) {
          return withCors(json({ error: 'Invalid webhook secret' }, 401));
        }
      }
      const body = await readJson<any>(request);
      const messageText = body?.message?.text || body?.edited_message?.text || body?.message?.caption || '';
      const chatId = body?.message?.chat?.id || body?.edited_message?.chat?.id || 'default';
      const sender = body?.message?.from?.username || body?.message?.from?.first_name || 'user';
      const isBot = body?.message?.from?.is_bot || body?.edited_message?.from?.is_bot || false;
      if (isBot || !messageText) return withCors(json({ ok: true }));

      const stub = env.AGENT.get(env.AGENT.idFromName(`telegram-${chatId}`));
      const res = await stub.fetch('https://internal/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-authenticated-user': `telegram:${sender}` },
        body: JSON.stringify({ message: `[Telegram @${sender}]: ${messageText}` }),
      });
      const chatData = (await res.json()) as any;
      let telegramDelivered = false;
      if (env.TELEGRAM_BOT_TOKEN && chatData.reply && typeof chatId === 'number') {
        try {
          const sendRes = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, text: String(chatData.reply).slice(0, 4000) }),
          });
          telegramDelivered = sendRes.ok;
        } catch {
          telegramDelivered = false;
        }
      }
      return withCors(json({ ok: true, reply: chatData.reply, telegramDelivered }));
    }

    // 2.2 Universal Gateway: Generic / Discord Webhook
    if (url.pathname === '/webhook/generic' || url.pathname === '/webhook/discord') {
      if (request.method !== 'POST') return withCors(json({ error: 'Method Not Allowed' }, 405));
      const rawBody = await request.text();
      if (env.WEBHOOK_SECRET) {
        const signature = request.headers.get('x-webhook-signature') || request.headers.get('x-hub-signature-256');
        if (!(await verifyWebhookSignature(env.WEBHOOK_SECRET, signature, rawBody))) {
          return withCors(json({ error: 'Invalid webhook signature' }, 401));
        }
      }
      let body: any = null;
      try {
        body = JSON.parse(rawBody);
      } catch {
        return withCors(json({ error: 'invalid JSON' }, 400));
      }
      if (body?.type === 1) {
        return withCors(json({ type: 1 }));
      }
      const isDiscord = url.pathname === '/webhook/discord';
      const interactionOption = Array.isArray(body?.data?.options)
        ? body.data.options.find((o: any) => o?.name === 'prompt' || o?.name === 'message')?.value
        : undefined;
      const messageText = body?.message || body?.content || body?.text || interactionOption || body?.data?.name || '';
      const sessionId = body?.sessionId || body?.channel_id || 'webhook-session';
      if (!messageText) return withCors(json({ error: 'message required' }, 400));

      const stub = env.AGENT.get(env.AGENT.idFromName(`webhook-${sessionId}`));
      const res = await stub.fetch('https://internal/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-authenticated-user': 'webhook' },
        body: JSON.stringify({ message: messageText }),
      });
      const chatData = (await res.json()) as any;
      if (isDiscord && typeof body?.id === 'string' && typeof body?.type === 'number') {
        return withCors(json({ type: 4, data: { content: String(chatData.reply ?? '').slice(0, 2000) } }));
      }
      return withCors(json({ ok: true, reply: chatData.reply, toolCalls: chatData.toolCalls }));
    }

    // 2.2b Universal Gateway: Nostr Webhook (relay bridge posts events here)
    if (url.pathname === '/webhook/nostr') {
      if (request.method !== 'POST') return withCors(json({ error: 'Method Not Allowed' }, 405));
      if (env.NOSTR_WEBHOOK_SECRET) {
        const authHeader = request.headers.get('authorization') || '';
        if (authHeader !== `Bearer ${env.NOSTR_WEBHOOK_SECRET}`) {
          return withCors(json({ error: 'Invalid webhook secret' }, 401));
        }
      }
      const body = await readJson<any>(request);
      const event = body?.event ?? body;
      if (!isValidNostrEvent(event)) return withCors(json({ error: 'invalid Nostr event' }, 400));
      if (!isTargetedAtAgent(event, env.NOSTR_AGENT_PUBKEY)) return withCors(json({ ok: true, status: 'not_targeted' }));
      const ingress = toIngress(event);
      if (!ingress.content.trim()) return withCors(json({ ok: true }));

      const stub = env.AGENT.get(env.AGENT.idFromName(`nostr-${ingress.sender.slice(0, 16)}`));
      const res = await stub.fetch('https://internal/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-authenticated-user': `nostr:${ingress.sender.slice(0, 12)}` },
        body: JSON.stringify({ message: `[Nostr ${ingress.sender.slice(0, 12)}]: ${ingress.content}` }),
      });
      const chatData = (await res.json()) as any;
      return withCors(json({ ok: true, reply: chatData.reply, replyTo: ingress.replyToId ?? ingress.id }));
    }

    // 2.3 Universal Gateway: WhatsApp Cloud API Webhook (Hermes Pattern)
    if (url.pathname === '/webhook/whatsapp') {
      if (request.method === 'GET') {
        const mode = url.searchParams.get('hub.mode');
        const token = url.searchParams.get('hub.verify_token');
        const challenge = url.searchParams.get('hub.challenge');
        const expectedToken = env.WHATSAPP_VERIFY_TOKEN || env.AUTH_TOKEN || 'change-me-whatsapp-verify-token';

        if (mode === 'subscribe' && token === expectedToken) {
          return new Response(challenge, {
            status: 200,
            headers: { 'content-type': 'text/plain; charset=utf-8' },
          });
        }
        return withCors(json({ error: 'Verification token mismatch' }, 403));
      }

      if (request.method === 'POST') {
        const rawText = await request.text();
        const signature = request.headers.get('x-hub-signature-256');

        // 1. Verify Meta Signature if app secret is configured
        const isSigValid = await verifyMetaSignature(rawText, signature, env.WHATSAPP_APP_SECRET);
        if (!isSigValid) {
          return withCors(json({ error: 'Invalid Meta webhook signature' }, 401));
        }

        let body: any = null;
        try {
          body = JSON.parse(rawText);
        } catch {
          return withCors(json({ error: 'Invalid JSON payload' }, 400));
        }

        const entry = body?.entry?.[0];
        const change = entry?.changes?.[0]?.value;
        const messageObj = change?.messages?.[0];

        if (!messageObj) {
          return withCors(json({ ok: true, status: 'no_message_in_event' }));
        }

        const rawFrom = String(messageObj.from || '');
        const from = normalizeWhatsAppId(rawFrom);
        const contactName = change?.contacts?.[0]?.profile?.name || from || 'User';

        // 2. Fetch runtime WhatsApp credentials & gating policy
        const mainStub = env.AGENT.get(env.AGENT.idFromName('agent-default-agent'));
        const cfgRes = await mainStub.fetch('https://internal/rpc', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ method: 'whatsapp_config_get', args: {} }),
        });
        const activeCfg = (await cfgRes.json()) as any;

        const phoneId = change?.metadata?.phone_number_id || activeCfg?.phoneNumberId || env.WHATSAPP_PHONE_NUMBER_ID;
        const apiToken = activeCfg?.apiToken || env.WHATSAPP_API_TOKEN;
        const dmPolicy = activeCfg?.dmPolicy || env.WHATSAPP_DM_POLICY || 'allowlist';
        const allowedUsers = activeCfg?.allowedUsers || env.WHATSAPP_ALLOWED_USERS || '';
        const replyPrefix = activeCfg?.replyPrefix || env.WHATSAPP_REPLY_PREFIX || '⚕ *Edge Agent*\n────────────\n';

        // Check if user is approved
        const approvedRes = await mainStub.fetch('https://internal/rpc', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ method: 'approved_users_list', args: {} }),
        });
        const approvedList = ((await approvedRes.json()) as any[]) || [];
        const isDynamicallyApproved = approvedList.some(u => u.platform === 'whatsapp' && normalizeWhatsAppId(u.user_id) === from);

        const allowed = isDynamicallyApproved || isWhatsAppUserAllowed(from, undefined, allowedUsers, dmPolicy);

        if (!allowed) {
          // Generate pairing request on main executive Durable Object
          const pairRes = await mainStub.fetch('https://internal/rpc', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              method: 'pairing_create',
              args: { platform: 'whatsapp', sender_id: from, sender_name: contactName },
            }),
          });
          const pairData = (await pairRes.json()) as any;
          const pairCode = pairData?.code || 'PAIR-REQ';

          const pairingMsg = `🔒 *Edge Agent // Autentificare Necesară*\n────────────────────────────\nSalut, *${contactName}*!\nPentru a putea comunica cu Edge Agent, transmite acest cod de împerechere administratorului sau introdu-l în panou:\n\n🔑 *${pairCode}*\n\nValabilitate: 60 de minute.`;

          if (phoneId && apiToken) {
            await sendWhatsAppCloudMessage(phoneId, apiToken, from, pairingMsg);
          }

          return withCors(json({ ok: true, status: 'pairing_required', pairingCode: pairCode }));
        }

        let messageText = messageObj.text?.body || '';

        if (!messageText && messageObj.interactive) {
          messageText = messageObj.interactive.button_reply?.title || messageObj.interactive.list_reply?.title || '';
        }
        if (!messageText && messageObj.image?.caption) {
          messageText = `[Image: ${messageObj.image.caption}]`;
        }

        if (!messageText) {
          return withCors(json({ ok: true, status: 'unsupported_message_type' }));
        }

        // 3. Process reasoning loop on user's dedicated Durable Object actor
        const stub = env.AGENT.get(env.AGENT.idFromName(`whatsapp-${from}`));
        const res = await stub.fetch('https://internal/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-authenticated-user': `whatsapp:+${from}` },
          body: JSON.stringify({ message: `[WhatsApp +${from} (${contactName})]: ${messageText}` }),
        });
        const chatData = (await res.json()) as any;
        const reply = chatData.reply || '';

        // 4. If WhatsApp Cloud API credentials exist, format and dispatch response
        if (phoneId && apiToken && reply) {
          const chunks = formatForWhatsApp(reply, replyPrefix);
          for (const chunk of chunks) {
            await sendWhatsAppCloudMessage(phoneId, apiToken, from, chunk);
          }
        }

        return withCors(json({ ok: true, from, reply }));
      }

      return withCors(json({ error: 'Method Not Allowed' }, 405));
    }

    // 2.4 Hermes Baileys / Self-Chat Companion Bridge Endpoints
    if (url.pathname === '/whatsapp/send') {
      if (request.method !== 'POST') return withCors(json({ error: 'Method Not Allowed' }, 405));
      if (!auth.isAuthed) return withCors(json({ error: auth.reason || 'Unauthorized' }, 401));

      const body = await readJson<{ to?: string; chatId?: string; message?: string }>(request);
      const to = normalizeWhatsAppId(body?.to || body?.chatId);
      const msg = String(body?.message || '').trim();

      if (!to || !msg) return withCors(json({ error: 'to/chatId and message required' }, 400));

      const phoneId = env.WHATSAPP_PHONE_NUMBER_ID;
      const apiToken = env.WHATSAPP_API_TOKEN;

      if (!phoneId || !apiToken) {
        return withCors(json({ ok: false, error: 'WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_API_TOKEN not configured' }, 400));
      }

      const chunks = formatForWhatsApp(msg, env.WHATSAPP_REPLY_PREFIX);
      for (const chunk of chunks) {
        await sendWhatsAppCloudMessage(phoneId, apiToken, to, chunk);
      }

      return withCors(json({ ok: true, dispatched: to, chunks: chunks.length }));
    }

    if (url.pathname === '/whatsapp/inbound') {
      if (request.method !== 'POST') return withCors(json({ error: 'Method Not Allowed' }, 405));
      if (env.WHATSAPP_BRIDGE_SECRET) {
        const presented = request.headers.get('x-bridge-secret');
        if (!presented || !constantTimeEqual(presented, env.WHATSAPP_BRIDGE_SECRET)) {
          return withCors(json({ error: 'Invalid bridge secret' }, 401));
        }
      } else if (!auth.isAuthed) {
        return withCors(json({ error: auth.reason || 'Unauthorized' }, 401));
      }
      const body = await readJson<{ from?: string; message?: string; senderName?: string }>(request);
      const from = normalizeWhatsAppId(body?.from);
      const messageText = String(body?.message || '').trim();
      const senderName = body?.senderName || from || 'User';

      if (!from || !messageText) return withCors(json({ error: 'from and message required' }, 400));

      const stub = env.AGENT.get(env.AGENT.idFromName(`whatsapp-${from}`));
      const res = await stub.fetch('https://internal/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-authenticated-user': `whatsapp:+${from}` },
        body: JSON.stringify({ message: `[WhatsApp +${from} (${senderName})]: ${messageText}` }),
      });
      const chatData = (await res.json()) as any;
      return withCors(json({ ok: true, reply: chatData.reply }));
    }

    // 2.3 OpenAI-Compatible API (/v1/chat/completions & /v1/models)
    if (url.pathname === '/v1/models' || url.pathname === '/models') {
      return withCors(json({
        object: 'list',
        data: [
          { id: 'deepseek-v4-flash-vision-exp', object: 'model', created: 1700000000, owned_by: 'agent' },
          { id: 'hermes-3-llama-3.1-8b', object: 'model', created: 1700000000, owned_by: 'nousresearch' },
          { id: 'claude-3-7-sonnet', object: 'model', created: 1700000000, owned_by: 'anthropic' },
        ],
      }));
    }

    if (url.pathname === '/v1/chat/completions' || url.pathname === '/chat/completions') {
      if (request.method !== 'POST') return withCors(json({ error: 'Method Not Allowed' }, 405));
      const body = await readJson<any>(request);
      const messages = Array.isArray(body?.messages) ? body.messages : [];
      const lastUserMsg = [...messages].reverse().find(m => m.role === 'user')?.content || '';
      if (!lastUserMsg) return withCors(json({ error: 'messages array with user message required' }, 400));

      const authHeader = request.headers.get('authorization') || '';
      const sessionId = authHeader ? 'api-user' : 'v1-default';
      const stub = env.AGENT.get(env.AGENT.idFromName(`agent-${sessionId}`));
      const res = await stub.fetch('https://internal/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-authenticated-user': 'v1-api' },
        body: JSON.stringify({ message: typeof lastUserMsg === 'string' ? lastUserMsg : JSON.stringify(lastUserMsg) }),
      });
      const chatData = (await res.json()) as any;
      const reply = chatData.reply || '';
      const isStream = Boolean(body?.stream);

      if (isStream) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            const chunkId = `chatcmpl-${Date.now()}`;
            const chunk = {
              id: chunkId,
              object: 'chat.completion.chunk',
              created: Math.floor(Date.now() / 1000),
              model: body?.model || 'deepseek-v4',
              choices: [{ index: 0, delta: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
            };
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`));
            controller.close();
          },
        });
        return withCors(new Response(stream, {
          headers: {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache',
            'connection': 'keep-alive',
          },
        }));
      }

      return withCors(json({
        id: `chatcmpl-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: body?.model || 'deepseek-v4',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: reply },
            finish_reason: 'stop',
          },
        ],
        usage: {
          prompt_tokens: 50,
          completion_tokens: Math.ceil(reply.length / 4),
          total_tokens: 50 + Math.ceil(reply.length / 4),
        },
      }));
    }

    // 3. Auth endpoints
    if (url.pathname === '/login') {
      return withCors(new Response(loginHtml(), { headers: { 'content-type': 'text/html; charset=utf-8' } }));
    }

    if (url.pathname === '/logout' || url.pathname === '/auth/logout') {
      const headers = new Headers({
        'Set-Cookie': 'agent_session=; HttpOnly; Secure; SameSite=Lax; Max-Age=0; Path=/',
        'Location': '/',
      });
      return withCors(new Response(null, { status: 302, headers }));
    }

    if (url.pathname === '/auth/send-code') {
      if (request.method !== 'POST') return withCors(json({ error: 'Method Not Allowed' }, 405));
      const body = await readJson<{ email?: string }>(request);
      const email = (body?.email || '').trim().toLowerCase();
      if (!email || !isEmailAllowed(email)) {
        return withCors(json({ error: 'Adresa de e-mail nu are permisiuni de acces.' }, 403));
      }
      const code = String(Math.floor(100000 + Math.random() * 900000));
      const secret = getSecret(env);
      const otpToken = await createOtpToken(email, code, secret);
      const sendRes = await sendOtpEmail(email, code, env.MAIL_API_URL);
      if (!sendRes.success) {
        return withCors(json({ error: `Eroare la trimiterea e-mailului: ${sendRes.error}` }, 500));
      }
      return withCors(json({ ok: true, otpToken }));
    }

    if (url.pathname === '/auth/verify-code') {
      if (request.method !== 'POST') return withCors(json({ error: 'Method Not Allowed' }, 405));
      const body = await readJson<{ email?: string; code?: string; otpToken?: string }>(request);
      const email = (body?.email || '').trim().toLowerCase();
      const code = (body?.code || '').trim();
      const otpToken = (body?.otpToken || '').trim();

      if (!email || !code || !otpToken) {
        return withCors(json({ error: 'Toate câmpurile sunt obligatorii.' }, 400));
      }

      const secret = getSecret(env);
      const isValid = await verifyOtpCode(email, code, otpToken, secret);
      if (!isValid) {
        return withCors(json({ error: 'Codul introdus este incorect sau a expirat.' }, 401));
      }

      const sessionToken = await createSessionToken(email, secret);
      const headers = new Headers({
        'content-type': 'application/json',
        'Set-Cookie': `agent_session=${sessionToken}; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000; Path=/`,
      });
      return withCors(new Response(JSON.stringify({ ok: true, email }), { status: 200, headers }));
    }

    if (url.pathname === '/auth/token-login') {
      if (request.method !== 'POST') return withCors(json({ error: 'Method Not Allowed' }, 405));
      const body = await readJson<{ email?: string; token?: string }>(request);
      const email = (body?.email || '').trim().toLowerCase();
      const token = (body?.token || '').trim();

      if (!email || !token || !isEmailAllowed(email)) {
        return withCors(json({ error: 'Adresă de e-mail sau cheie de acces invalidă.' }, 401));
      }

      const secret = getSecret(env);
      const tokenValid = (env.AUTH_TOKEN && constantTimeEqual(token, env.AUTH_TOKEN))
        || (env.PMTOOL_API_KEY && constantTimeEqual(token, env.PMTOOL_API_KEY));

      if (!tokenValid) {
        return withCors(json({ error: 'Cheie de acces incorectă.' }, 401));
      }

      const sessionToken = await createSessionToken(email, secret);
      const headers = new Headers({
        'content-type': 'application/json',
        'Set-Cookie': `agent_session=${sessionToken}; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000; Path=/`,
      });
      return withCors(new Response(JSON.stringify({ ok: true, email }), { status: 200, headers }));
    }

    // 5. Main UI & Demo
    if (url.pathname === '/' || url.pathname === '/demo') {
      if (!auth.isAuthed) {
        return withCors(new Response(loginHtml(), {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }));
      }
      let html = DEMO_HTML;
      if (auth.userEmail) {
        html = html.replace('Secured User', auth.userEmail);
        html = html.replace('<div class="user-avatar" id="userInitial">U</div>', `<div class="user-avatar" id="userInitial">${auth.userEmail[0].toUpperCase()}</div>`);
      }
      return withCors(new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }));
    }

    // 6. Agent API Routes
    const match = url.pathname.match(ROUTE);
    if (!match) return withCors(json({ error: 'Not Found' }, 404));

    if (!auth.isAuthed) {
      return withCors(json({ error: auth.reason || 'Unauthorized' }, 401));
    }

    let id: string;
    try {
      id = decodeURIComponent(match[1]);
    } catch {
      return withCors(json({ error: 'Invalid agent ID encoding' }, 400));
    }
    const action = match[2];
    const stub = env.AGENT.get(env.AGENT.idFromName(`agent-${id}`));

    try {
      if (action === 'ws') {
        if (request.method !== 'GET') return withCors(json({ error: 'Method Not Allowed' }, 405));
        return await stub.fetch(request);
      }

      if (action === 'chat') {
        if (request.method !== 'POST') return withCors(json({ error: 'Method Not Allowed' }, 405));
        const body = await readJson<{ message?: unknown }>(request);
        const message = typeof body?.message === 'string' ? body.message.trim() : '';
        if (message === '') return withCors(json({ error: 'message must be a non-empty string' }, 400));
        if (message.length > MAX_MESSAGE_LENGTH) {
          return withCors(json({ error: `message exceeds maximum length of ${MAX_MESSAGE_LENGTH} characters` }, 400));
        }
        return withCors(await stub.fetch('https://internal/chat', {
          method: 'POST',
          headers: forwardHeaders(request, auth.userEmail),
          body: JSON.stringify({ message }),
        }));
      }

      if (action === 'rpc') {
        if (request.method !== 'POST') return withCors(json({ error: 'Method Not Allowed' }, 405));
        const body = await request.text();
        return withCors(await stub.fetch('https://internal/rpc', {
          method: 'POST',
          headers: forwardHeaders(request, auth.userEmail),
          body,
        }));
      }

      if (request.method !== 'GET') return withCors(json({ error: 'Method Not Allowed' }, 405));
      return withCors(await stub.fetch('https://internal/rpc', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(auth.userEmail ? { 'x-authenticated-user': auth.userEmail } : {}),
        },
        body: JSON.stringify({ method: 'status', args: {} }),
      }));
    } catch (error) {
      return withCors(json({ error: errorMessage(error) }, 500));
    }
  },
} satisfies ExportedHandler<Env>;
