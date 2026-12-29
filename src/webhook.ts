const encoder = new TextEncoder();

function isHex(value: string): boolean {
  return value.length > 0 && value.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(value);
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function importHmacKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage],
  );
}

export async function computeWebhookSignature(secret: string, payload: string): Promise<string> {
  const key = await importHmacKey(secret, 'sign');
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function verifyWebhookSignature(
  secret: string | undefined,
  signatureHeader: string | null,
  rawBody: string,
): Promise<boolean> {
  if (!secret || !signatureHeader) return false;
  const clean = signatureHeader.replace(/^sha256=/i, '').trim();
  if (!isHex(clean)) return false;
  try {
    const key = await importHmacKey(secret, 'verify');
    return await crypto.subtle.verify('HMAC', key, hexToBytes(clean), encoder.encode(rawBody));
  } catch {
    return false;
  }
}
