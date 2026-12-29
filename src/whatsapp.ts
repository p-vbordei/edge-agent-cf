import type { Env } from './types';
import { constantTimeEqual } from './auth';

// Unambiguous 32-character alphabet (no 0/O, 1/I to prevent human confusion)
const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAIRING_CODE_LENGTH = 8;
const PAIRING_TTL_MS = 3600 * 1000; // 1 hour

/**
 * Normalizes WhatsApp phone numbers and JIDs to a clean digits-only identifier.
 * Matches Hermes normalizeWhatsAppIdentifier pattern.
 */
export function normalizeWhatsAppId(id: string | null | undefined): string {
  if (!id) return '';
  return String(id)
    .trim()
    .replace(/:.*@/, '@')
    .replace(/@.*/, '')
    .replace(/[^0-9]/g, '');
}

/**
 * Parses comma-separated list of allowed phone numbers.
 */
export function parseAllowedUsers(rawList?: string): Set<string> {
  if (!rawList) return new Set();
  return new Set(
    rawList
      .split(',')
      .map(u => normalizeWhatsAppId(u))
      .filter(Boolean),
  );
}

/**
 * Validates Phone Number ID shape (Meta internal 15-18 digit ID, NOT a phone number).
 */
export function validatePhoneNumberId(value: string): { ok: boolean; reason?: string } {
  const s = value.trim();
  if (!s) return { ok: false, reason: 'Phone Number ID este obligatoriu' };
  if (!/^\d+$/.test(s)) return { ok: false, reason: 'Phone Number ID trebuie să conțină doar cifre' };
  if (s.length >= 10 && s.length <= 12) {
    return {
      ok: false,
      reason: `Valoarea introdusă (${s}) seamănă cu un număr de telefon. Meta Phone Number ID este un ID intern de 15-18 cifre (ex: 7794189252778687) din Meta API Setup.`,
    };
  }
  if (s.length < 13 || s.length > 20) {
    return { ok: false, reason: 'Phone Number ID trebuie să aibă între 13 și 20 de cifre' };
  }
  return { ok: true };
}

/**
 * Validates Meta Access Token shape (starts with EAA and length > 50).
 */
export function validateAccessToken(value: string): { ok: boolean; reason?: string } {
  const s = value.trim();
  if (!s) return { ok: false, reason: 'Access Token este obligatoriu' };
  if (!s.startsWith('EAA')) {
    if (s.startsWith('sk-')) return { ok: false, reason: 'Aceasta este o cheie OpenAI (sk-...), nu un Meta WhatsApp Token (EAA...)' };
    return { ok: false, reason: 'Meta Access Token trebuie să înceapă cu "EAA"' };
  }
  if (s.length < 40) return { ok: false, reason: 'Access Token pare prea scurt' };
  return { ok: true };
}

/**
 * Validates Meta App Secret shape (32 hex characters).
 */
export function validateAppSecret(value: string): { ok: boolean; reason?: string } {
  const s = value.trim().toLowerCase();
  if (!s) return { ok: true }; // App Secret is optional
  if (!/^[0-9a-f]{32}$/.test(s)) {
    return { ok: false, reason: 'App Secret trebuie să conțină exact 32 caractere hexazecimale (0-9, a-f)' };
  }
  return { ok: true };
}

/**
 * Generates an 8-character cryptographically secure pairing code.
 */
export function generatePairingCode(): string {
  const bytes = new Uint8Array(PAIRING_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < PAIRING_CODE_LENGTH; i++) {
    code += PAIRING_ALPHABET[bytes[i] % PAIRING_ALPHABET.length];
  }
  return `PAIR-${code}`;
}

/**
 * Creates or retrieves an active pairing code for an unknown user.
 */
export function createPairingRequest(
  storage: DurableObjectStorage,
  platform: string,
  senderId: string,
  senderName = 'User',
): { code: string; expiresAt: number; isNew: boolean } {
  const cleanId = normalizeWhatsAppId(senderId);
  const now = Date.now();

  // Check if an unexpired pairing code already exists for this sender
  const existing = [...storage.sql.exec<{ code: string; expires_at: number }>(
    `SELECT code, expires_at FROM pairing_requests WHERE platform = ? AND sender_id = ? AND expires_at > ? LIMIT 1`,
    platform, cleanId, now,
  )];

  if (existing.length > 0) {
    return { code: existing[0].code, expiresAt: existing[0].expires_at, isNew: false };
  }

  const code = generatePairingCode();
  const expiresAt = now + PAIRING_TTL_MS;

  storage.sql.exec(
    `INSERT INTO pairing_requests (code, platform, sender_id, sender_name, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    code, platform, cleanId, senderName, now, expiresAt,
  );

  return { code, expiresAt, isNew: true };
}

/**
 * Approves a pairing code and adds user to the persistent approved_users table.
 */
export function approvePairingCode(
  storage: DurableObjectStorage,
  rawCode: string,
): { success: boolean; platform?: string; senderId?: string; senderName?: string; error?: string } {
  const code = rawCode.trim().toUpperCase();
  const now = Date.now();

  const rows = [...storage.sql.exec<{
    code: string;
    platform: string;
    sender_id: string;
    sender_name: string;
    expires_at: number;
  }>(
    `SELECT code, platform, sender_id, sender_name, expires_at FROM pairing_requests WHERE code = ? LIMIT 1`,
    code,
  )];

  if (rows.length === 0) {
    return { success: false, error: `Codul de împerechere "${code}" nu a fost găsit sau este invalid.` };
  }

  const req = rows[0];
  if (req.expires_at < now) {
    storage.sql.exec(`DELETE FROM pairing_requests WHERE code = ?`, code);
    return { success: false, error: `Codul de împerechere "${code}" a expirat. Te rugăm să trimiți un nou mesaj.` };
  }

  // Insert into approved_users
  storage.sql.exec(
    `INSERT INTO approved_users (platform, user_id, display_name, approved_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(platform, user_id) DO UPDATE SET display_name = excluded.display_name, approved_at = excluded.approved_at`,
    req.platform, req.sender_id, req.sender_name || 'Approved User', now,
  );

  // Clean up used request
  storage.sql.exec(`DELETE FROM pairing_requests WHERE code = ?`, code);

  return {
    success: true,
    platform: req.platform,
    senderId: req.sender_id,
    senderName: req.sender_name,
  };
}

/**
 * Lists all pending pairing requests.
 */
export function listPendingPairings(storage: DurableObjectStorage): Array<{
  code: string;
  platform: string;
  sender_id: string;
  sender_name: string;
  expires_in_minutes: number;
  created_at: string;
}> {
  const now = Date.now();
  storage.sql.exec(`DELETE FROM pairing_requests WHERE expires_at <= ?`, now);

  const rows = [...storage.sql.exec<{
    code: string;
    platform: string;
    sender_id: string;
    sender_name: string;
    created_at: number;
    expires_at: number;
  }>(`SELECT * FROM pairing_requests WHERE expires_at > ? ORDER BY created_at DESC LIMIT 50`, now)];

  return rows.map(r => ({
    code: r.code,
    platform: r.platform,
    sender_id: r.sender_id,
    sender_name: r.sender_name,
    expires_in_minutes: Math.max(1, Math.round((r.expires_at - now) / 60000)),
    created_at: new Date(r.created_at).toISOString(),
  }));
}

/**
 * Lists all approved users across messaging platforms.
 */
export function listApprovedUsers(storage: DurableObjectStorage): Array<{
  platform: string;
  user_id: string;
  display_name: string;
  approved_at: string;
}> {
  const rows = [...storage.sql.exec<{
    platform: string;
    user_id: string;
    display_name: string;
    approved_at: number;
  }>(`SELECT * FROM approved_users ORDER BY approved_at DESC LIMIT 100`)];

  return rows.map(r => ({
    platform: r.platform,
    user_id: r.user_id,
    display_name: r.display_name,
    approved_at: new Date(r.approved_at).toISOString(),
  }));
}

/**
 * Revokes access for a previously approved user.
 */
export function revokeApprovedUser(storage: DurableObjectStorage, platform: string, userId: string): boolean {
  const cleanId = normalizeWhatsAppId(userId);
  storage.sql.exec(`DELETE FROM approved_users WHERE platform = ? AND user_id = ?`, platform, cleanId);
  return true;
}

/**
 * Checks if a sender is authorized (combining static allowlist and dynamic approved_users).
 */
export function isWhatsAppUserAllowed(
  senderId: string,
  storage?: DurableObjectStorage,
  allowedUsersRaw?: string,
  dmPolicy = 'allowlist',
): boolean {
  const cleanId = normalizeWhatsAppId(senderId);
  if (!cleanId) return false;

  // 1. Check static environment allowlist
  const allowedSet = parseAllowedUsers(allowedUsersRaw);
  if (allowedSet.has(cleanId)) return true;

  // 2. Check dynamic SQLite approved_users table
  if (storage && storage.sql) {
    const rows = [...storage.sql.exec<{ user_id: string }>(
      `SELECT user_id FROM approved_users WHERE platform = 'whatsapp' AND user_id = ? LIMIT 1`,
      cleanId,
    )];
    if (rows.length > 0) return true;
  }

  // 3. Check DM policy
  if (dmPolicy.toLowerCase() === 'open') return true;

  return false;
}

/**
 * Saves dynamic runtime configuration to SQLite.
 */
export function setDynamicConfig(storage: DurableObjectStorage, key: string, val: string): void {
  storage.sql.exec(
    `INSERT INTO dynamic_config (key, val, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET val = excluded.val, updated_at = excluded.updated_at`,
    key, val, Date.now(),
  );
}

/**
 * Retrieves effective WhatsApp credentials merging SQLite overrides and env variables.
 */
export function getEffectiveWhatsAppConfig(
  storage?: DurableObjectStorage,
  env?: Env,
): {
  phoneNumberId: string;
  apiToken: string;
  appSecret: string;
  verifyToken: string;
  allowedUsers: string;
  dmPolicy: string;
  replyPrefix: string;
} {
  const cfg: Record<string, string> = {};
  if (storage) {
    const rows = [...storage.sql.exec<{ key: string; val: string }>(`SELECT key, val FROM dynamic_config`)];
    for (const r of rows) {
      cfg[r.key] = r.val;
    }
  }

  return {
    phoneNumberId: cfg['whatsapp_phone_number_id'] || env?.WHATSAPP_PHONE_NUMBER_ID || '',
    apiToken: cfg['whatsapp_api_token'] || env?.WHATSAPP_API_TOKEN || '',
    appSecret: cfg['whatsapp_app_secret'] || env?.WHATSAPP_APP_SECRET || '',
    verifyToken: cfg['whatsapp_verify_token'] || env?.WHATSAPP_VERIFY_TOKEN || 'change-me-whatsapp-verify-token',
    allowedUsers: cfg['whatsapp_allowed_users'] || env?.WHATSAPP_ALLOWED_USERS || '',
    dmPolicy: cfg['whatsapp_dm_policy'] || env?.WHATSAPP_DM_POLICY || 'allowlist',
    replyPrefix: cfg['whatsapp_reply_prefix'] || env?.WHATSAPP_REPLY_PREFIX || '⚕ *Edge Agent*\n────────────\n',
  };
}

/**
 * Constant-time HMAC-SHA256 signature verification for Meta X-Hub-Signature-256.
 */
export async function verifyMetaSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret?: string,
): Promise<boolean> {
  if (!appSecret) return true; // If no app secret configured, pass (soft verification)
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;

  const expectedHash = signatureHeader.substring(7).trim();

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(appSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody));
  const calculatedHex = Array.from(new Uint8Array(sig))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');

  return constantTimeEqual(calculatedHex, expectedHash);
}

/**
 * Cleans formatting artifacts and converts standard Markdown to WhatsApp-native syntax.
 */
export function formatForWhatsApp(
  markdown: string,
  replyPrefix = '⚕ *Edge Agent*\n────────────\n',
): string[] {
  if (!markdown) return [];

  // 1. Remove zero-width formatting characters and normalize strange spaces
  let text = markdown
    .replace(/[\u200b\u2060\u2063\ufeff]/g, '')
    .replace(/[\u00a0\u1680\u180e\u2000-\u200a\u202f\u205f\u3000]/g, ' ')
    .trim();

  // 2. Convert markdown bold **word** to WhatsApp bold *word*
  text = text.replace(/\*\*(.*?)\*\*/g, '*$1*');

  // 3. Convert markdown strikethrough ~~word~~ to WhatsApp ~word~
  text = text.replace(/~~(.*?)~~/g, '~$1~');

  // 4. Prefix with persona header if specified
  const fullText = replyPrefix ? `${replyPrefix}${text}` : text;

  // 5. Chunk message if exceeds WhatsApp mobile UX limit (4096 chars)
  const MAX_CHUNK = 4000;
  if (fullText.length <= MAX_CHUNK) {
    return [fullText];
  }

  const chunks: string[] = [];
  let remaining = fullText;
  while (remaining.length > 0) {
    if (remaining.length <= MAX_CHUNK) {
      chunks.push(remaining);
      break;
    }
    let breakIdx = remaining.lastIndexOf('\n', MAX_CHUNK);
    if (breakIdx === -1 || breakIdx < MAX_CHUNK / 2) {
      breakIdx = remaining.lastIndexOf(' ', MAX_CHUNK);
    }
    if (breakIdx === -1) {
      breakIdx = MAX_CHUNK;
    }
    chunks.push(remaining.substring(0, breakIdx).trim());
    remaining = remaining.substring(breakIdx).trim();
  }

  return chunks;
}

/**
 * Dispatches an outbound message to WhatsApp Cloud API.
 */
export async function sendWhatsAppCloudMessage(
  phoneId: string,
  accessToken: string,
  to: string,
  text: string,
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const cleanTo = normalizeWhatsAppId(to);
  if (!cleanTo) return { success: false, error: 'invalid recipient phone number' };

  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
      method: 'POST',
      headers: {
        'authorization': `Bearer ${accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: cleanTo,
        type: 'text',
        text: { body: text, preview_url: true },
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      return { success: false, error: `WhatsApp API Error ${res.status}: ${err}` };
    }

    const data = (await res.json()) as any;
    return { success: true, messageId: data?.messages?.[0]?.id };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
}
