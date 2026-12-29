import type { Env } from './types';

export const ALLOWED_INDIVIDUAL_EMAILS = new Set([
  'admin@example.com',
]);

export const ALLOWED_DOMAINS = ['example.com'];

export interface AuthResult {
  isAuthed: boolean;
  userEmail?: string;
  authType: 'cloudflare-access' | 'session-cookie' | 'bearer-token' | 'api-key' | 'none';
  reason?: string;
}

/**
 * Constant-time string equality check to prevent timing attacks.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

/**
 * Robust, UTF-8 safe base64url decoder.
 */
export function decodeBase64Url(str: string): string {
  if (typeof str !== 'string' || str.length > 65536) {
    throw new Error('Invalid base64 payload size');
  }
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4 !== 0) {
    base64 += '=';
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Validates whether an email is permitted to access the agent.
 */
export function isEmailAllowed(email: string | null | undefined): boolean {
  if (!email || typeof email !== 'string') return false;
  const cleanEmail = email.trim().toLowerCase();
  
  if (ALLOWED_INDIVIDUAL_EMAILS.has(cleanEmail)) {
    return true;
  }

  for (const domain of ALLOWED_DOMAINS) {
    if (cleanEmail.endsWith(`@${domain}`)) {
      return true;
    }
  }

  return false;
}

export function getSecret(env: Env): string {
  return env.AUTH_TOKEN || env.DEEPSEEK_API_KEY || 'change-me-auth-secret';
}

/**
 * Creates an HMAC-SHA256 signature for data string.
 */
async function hmacSign(data: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return Array.from(new Uint8Array(sig))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Creates a signed 30-day session token.
 */
export async function createSessionToken(email: string, secret: string): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + 30 * 24 * 3600; // 30 days
  const cleanEmail = email.trim().toLowerCase();
  const data = `${cleanEmail}:${exp}`;
  const sig = await hmacSign(data, secret);
  return `${btoa(cleanEmail)}.${exp}.${sig}`;
}

/**
 * Verifies a session token.
 */
export async function verifySessionToken(token: string, secret: string): Promise<{ valid: boolean; email?: string }> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return { valid: false };
    const email = atob(parts[0]).trim().toLowerCase();
    const exp = parseInt(parts[1], 10);
    const sig = parts[2];
    if (isNaN(exp) || exp < Math.floor(Date.now() / 1000)) {
      return { valid: false };
    }
    const data = `${email}:${exp}`;
    const expectedSig = await hmacSign(data, secret);
    if (!constantTimeEqual(sig, expectedSig)) {
      return { valid: false };
    }
    return { valid: true, email };
  } catch {
    return { valid: false };
  }
}

/**
 * Creates a signed 10-minute OTP verification token.
 */
export async function createOtpToken(email: string, code: string, secret: string): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + 600; // 10 minutes
  const cleanEmail = email.trim().toLowerCase();
  const data = `${cleanEmail}:${code}:${exp}`;
  const sig = await hmacSign(data, secret);
  return `${btoa(cleanEmail)}.${exp}.${sig}`;
}

/**
 * Verifies an OTP code and OTP token.
 */
export async function verifyOtpCode(email: string, code: string, otpToken: string, secret: string): Promise<boolean> {
  try {
    const parts = otpToken.split('.');
    if (parts.length !== 3) return false;
    const tokenEmail = atob(parts[0]).trim().toLowerCase();
    const cleanEmail = email.trim().toLowerCase();
    if (tokenEmail !== cleanEmail) return false;
    const exp = parseInt(parts[1], 10);
    const sig = parts[2];
    if (isNaN(exp) || exp < Math.floor(Date.now() / 1000)) {
      return false;
    }
    const data = `${cleanEmail}:${code.trim()}:${exp}`;
    const expectedSig = await hmacSign(data, secret);
    return constantTimeEqual(sig, expectedSig);
  } catch {
    return false;
  }
}

/**
 * Sends OTP email via Mail API or direct SMTP.
 */
export async function sendOtpEmail(email: string, code: string, mailApiUrl = 'https://mail.example.workers.dev'): Promise<{ success: boolean; error?: string }> {
  const targetEndpoints = Array.from(new Set([
    'https://mail.example.workers.dev/api/send',
    `${(mailApiUrl || 'https://mail.example.com').replace(/\/$/, '')}/api/send`,
    'https://mail.example.com/api/send',
  ]));

  let lastError = 'Nu s-a putut trimite e-mailul';
  for (const endpoint of targetEndpoints) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          to: email,
          subject: `Codul tău de verificare Edge Agent: ${code}`,
          body: `Salut,\n\nCodul tău de verificare pentru conectarea la https://agent.example.com este:\n\n${code}\n\nAcest cod este valabil timp de 10 minute.\n\nEchipa Edge Agent`,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as any;
        if (data.ok) return { success: true };
        lastError = data.error || data.smtp?.error || lastError;
      } else {
        lastError = `HTTP ${res.status}`;
      }
    } catch (err: any) {
      lastError = err?.message || String(err);
    }
  }
  return { success: false, error: lastError };
}

export interface AccessJwtPayload {
  email?: string;
  sub?: string;
  name?: string;
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
}

export function parseAccessJwt(token: string): AccessJwtPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payloadJson = decodeBase64Url(parts[1]);
    const payload = JSON.parse(payloadJson) as AccessJwtPayload;
    if (!payload || typeof payload !== 'object') return null;

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.exp && typeof payload.exp === 'number' && payload.exp + 60 < nowSec) {
      return null;
    }
    if (payload.nbf && typeof payload.nbf === 'number' && payload.nbf - 60 > nowSec) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}

/**
 * Resolves request identity and checks authorization across all channels:
 * 1. Bearer token / API Key
 * 2. Session cookie (agent_session)
 * 3. Cloudflare Access (CF_Authorization cookie or headers)
 */
export async function resolveAuth(request: Request, url: URL, env: Env): Promise<AuthResult> {
  const secret = getSecret(env);

  // 1. Programmatic token check (AUTH_TOKEN / PMTOOL_API_KEY)
  const authHeader = request.headers.get('Authorization') || '';
  const apiKeyHeader = request.headers.get('x-api-key') || '';
  const queryToken = url.searchParams.get('access_token') || '';

  let bearerToken = '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    bearerToken = authHeader.substring(7).trim();
  }

  const tokenToTest = bearerToken || apiKeyHeader || queryToken;

  if (env.AUTH_TOKEN && tokenToTest && constantTimeEqual(tokenToTest, env.AUTH_TOKEN)) {
    return {
      isAuthed: true,
      userEmail: 'service-token@agent.example.com',
      authType: 'bearer-token',
    };
  }

  if (env.PMTOOL_API_KEY && tokenToTest && constantTimeEqual(tokenToTest, env.PMTOOL_API_KEY)) {
    return {
      isAuthed: true,
      userEmail: 'pmtool-api@example.com',
      authType: 'api-key',
    };
  }

  // 1.1 Verify dynamic signed bearer session token
  if (bearerToken) {
    const session = await verifySessionToken(bearerToken, secret);
    if (session.valid && session.email && isEmailAllowed(session.email)) {
      return {
        isAuthed: true,
        userEmail: session.email,
        authType: 'bearer-token',
      };
    }
  }

  // 2. Session cookie check (agent_session)
  const cookieHeader = request.headers.get('cookie') || '';
  let sessionCookieVal = '';
  let cfCookieVal = '';

  if (cookieHeader) {
    const cookies = cookieHeader.split(';').map(c => c.trim());
    for (const c of cookies) {
      if (c.startsWith('agent_session=')) {
        sessionCookieVal = c.substring('agent_session='.length);
      } else if (c.startsWith('CF_Authorization=')) {
        cfCookieVal = c.substring('CF_Authorization='.length);
      }
    }
  }

  if (sessionCookieVal) {
    const session = await verifySessionToken(sessionCookieVal, secret);
    if (session.valid && session.email && isEmailAllowed(session.email)) {
      return {
        isAuthed: true,
        userEmail: session.email,
        authType: 'session-cookie',
      };
    }
  }

  // 3. Cloudflare Access Zero Trust verification
  const cfEmailHeader = request.headers.get('cf-access-authenticated-user-email');
  const customEmailHeader = request.headers.get('x-user-email') || request.headers.get('x-authenticated-user');
  const cfJwtHeader = request.headers.get('cf-access-jwt-assertion');
  const jwtToken = cfJwtHeader || cfCookieVal;
  let emailFromJwt: string | undefined;

  if (jwtToken) {
    const jwtPayload = parseAccessJwt(jwtToken);
    if (jwtPayload?.email) {
      emailFromJwt = jwtPayload.email.trim().toLowerCase();
    }
  }

  const candidateEmail = (emailFromJwt || cfEmailHeader || customEmailHeader || '').trim().toLowerCase();

  if (candidateEmail && isEmailAllowed(candidateEmail)) {
    return {
      isAuthed: true,
      userEmail: candidateEmail,
      authType: 'cloudflare-access',
    };
  }

  if (candidateEmail) {
    return {
      isAuthed: false,
      userEmail: candidateEmail,
      authType: 'none',
      reason: 'Contul tău nu are permisiuni de acces pentru această instanță.',
    };
  }

  return {
    isAuthed: false,
    authType: 'none',
    reason: 'Autentificarea este necesară.',
  };
}

/**
 * Interactive Web Login Screen
 */
export function loginHtml(initialEmail = ''): string {
  return `<!doctype html>
<html lang="ro">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Autentificare // Edge Agent</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #07090e;
      --card: #0f131c;
      --border: #1f2738;
      --border-focus: #3b82f6;
      --text: #f3f4f6;
      --muted: #94a3b8;
      --dim: #64748b;
      --primary: #3b82f6;
      --primary-hover: #2563eb;
      --primary-glow: rgba(59, 130, 246, 0.25);
      --secondary: #8b5cf6;
      --success: #10b981;
      --danger: #ef4444;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
      background: var(--bg);
      color: var(--text);
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: 24px;
      position: relative;
      overflow: hidden;
    }
    .bg-glow {
      position: absolute;
      width: 500px;
      height: 500px;
      background: radial-gradient(circle, rgba(59,130,246,0.12) 0%, rgba(139,92,246,0.05) 50%, transparent 70%);
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      pointer-events: none;
      z-index: 0;
    }
    .login-card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 40px;
      max-width: 440px;
      width: 100%;
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(255, 255, 255, 0.05);
      position: relative;
      z-index: 1;
      backdrop-filter: blur(16px);
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 14px;
      margin-bottom: 28px;
    }
    .brand-icon {
      width: 44px;
      height: 44px;
      background: linear-gradient(135deg, var(--primary), var(--secondary));
      border-radius: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 800;
      font-size: 20px;
      color: #fff;
      box-shadow: 0 0 20px var(--primary-glow);
    }
    .brand-text h1 {
      font-size: 18px;
      font-weight: 700;
      letter-spacing: -0.4px;
    }
    .brand-text p {
      font-size: 12px;
      color: var(--dim);
      font-family: 'JetBrains Mono', monospace;
    }
    .tabs {
      display: flex;
      background: #090c12;
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 4px;
      margin-bottom: 24px;
      gap: 4px;
    }
    .tab {
      flex: 1;
      padding: 8px;
      font-size: 13px;
      font-weight: 600;
      color: var(--muted);
      background: transparent;
      border: none;
      border-radius: 6px;
      cursor: pointer;
      transition: all 0.15s ease;
      text-align: center;
    }
    .tab.active {
      background: #182030;
      color: #fff;
      box-shadow: 0 2px 4px rgba(0,0,0,0.3);
    }
    .form-group {
      margin-bottom: 18px;
    }
    label {
      display: block;
      font-size: 12px;
      font-weight: 600;
      color: var(--muted);
      margin-bottom: 8px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    input {
      width: 100%;
      background: #090c12;
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px 14px;
      font-size: 14px;
      color: #fff;
      outline: none;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
      font-family: inherit;
    }
    input:focus {
      border-color: var(--border-focus);
      box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.2);
    }
    input.code-input {
      font-family: 'JetBrains Mono', monospace;
      font-size: 20px;
      letter-spacing: 6px;
      text-align: center;
    }
    .btn {
      width: 100%;
      background: var(--primary);
      color: #fff;
      border: none;
      border-radius: 10px;
      padding: 13px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s ease, transform 0.05s ease;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      box-shadow: 0 4px 12px var(--primary-glow);
    }
    .btn:hover { background: var(--primary-hover); }
    .btn:active { transform: scale(0.99); }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .alert {
      padding: 10px 14px;
      border-radius: 8px;
      font-size: 13px;
      margin-bottom: 18px;
      display: none;
    }
    .alert.danger {
      background: rgba(239, 68, 68, 0.15);
      border: 1px solid rgba(239, 68, 68, 0.3);
      color: #fca5a5;
      display: block;
    }
    .alert.success {
      background: rgba(16, 185, 129, 0.15);
      border: 1px solid rgba(16, 185, 129, 0.3);
      color: #6ee7b7;
      display: block;
    }
    .footer-note {
      text-align: center;
      font-size: 12px;
      color: var(--dim);
      margin-top: 24px;
      border-top: 1px solid var(--border);
      padding-top: 18px;
    }
    .spinner {
      width: 16px;
      height: 16px;
      border: 2px solid rgba(255,255,255,0.3);
      border-top-color: #fff;
      border-radius: 50%;
      animation: spin 0.6s linear infinite;
      display: inline-block;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
  </style>
</head>
<body>
  <div class="bg-glow"></div>
  <div class="login-card">
    <div class="brand">
      <div class="brand-icon">S</div>
      <div class="brand-text">
        <h1>Edge Agent Autonomous Agent</h1>
        <p>Edge Agent Secure Gateway</p>
      </div>
    </div>

    <div class="tabs">
      <button class="tab active" id="tab-otp" onclick="switchTab('otp')">Cod pe Email</button>
      <button class="tab" id="tab-token" onclick="switchTab('token')">Cheie de Acces</button>
    </div>

    <div id="alert-box" class="alert"></div>

    <!-- OTP Form -->
    <div id="otp-view">
      <div id="step-email">
        <div class="form-group">
          <label for="otp-email">Adresă de e-mail</label>
          <input type="email" id="otp-email" placeholder="user@example.com sau email autorizat" value="${initialEmail}">
        </div>
        <button class="btn" id="btn-send-otp" onclick="handleSendOtp()">
          <span>Trimite Cod de Autentificare</span>
        </button>
      </div>

      <div id="step-code" style="display: none;">
        <div class="form-group">
          <label for="otp-code">Cod de verificare (6 cifre)</label>
          <input type="text" id="otp-code" class="code-input" maxlength="6" placeholder="000000" autofocus>
        </div>
        <button class="btn" id="btn-verify-otp" onclick="handleVerifyOtp()">
          <span>Confirmă și Conectează-te</span>
        </button>
        <div style="text-align: center; margin-top: 14px;">
          <a href="#" onclick="backToEmail(); return false;" style="color: var(--muted); font-size: 12px; text-decoration: none;">← Schimbă adresa de e-mail</a>
        </div>
      </div>
    </div>

    <!-- Token Form -->
    <div id="token-view" style="display: none;">
      <div class="form-group">
        <label for="token-email">Adresă de e-mail</label>
        <input type="email" id="token-email" placeholder="admin@example.com" value="${initialEmail}">
      </div>
      <div class="form-group">
        <label for="token-input">Cheie de Acces (Auth Token)</label>
        <input type="password" id="token-input" placeholder="••••••••••••••••">
      </div>
      <button class="btn" id="btn-token-login" onclick="handleTokenLogin()">
        <span>Conectare Directă</span>
      </button>
    </div>

    <div class="footer-note">
      Acces rezervat utilizatorilor alocați din organizație.
    </div>
  </div>

  <script>
    let currentOtpToken = '';

    function switchTab(tab) {
      document.getElementById('tab-otp').className = 'tab' + (tab === 'otp' ? ' active' : '');
      document.getElementById('tab-token').className = 'tab' + (tab === 'token' ? ' active' : '');
      document.getElementById('otp-view').style.display = tab === 'otp' ? 'block' : 'none';
      document.getElementById('token-view').style.display = tab === 'token' ? 'block' : 'none';
      hideAlert();
    }

    function showAlert(msg, type = 'danger') {
      const box = document.getElementById('alert-box');
      box.textContent = msg;
      box.className = 'alert ' + type;
    }

    function hideAlert() {
      const box = document.getElementById('alert-box');
      box.className = 'alert';
      box.textContent = '';
    }

    function backToEmail() {
      document.getElementById('step-email').style.display = 'block';
      document.getElementById('step-code').style.display = 'none';
      hideAlert();
    }

    async function handleSendOtp() {
      const email = document.getElementById('otp-email').value.trim();
      if (!email) return showAlert('Introdu adresa de e-mail.');
      const btn = document.getElementById('btn-send-otp');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> Se trimite codul...';
      hideAlert();

      try {
        const res = await fetch('/auth/send-code', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email })
        });
        const data = await res.json();
        if (!res.ok) {
          showAlert(data.error || 'Eroare la trimiterea codului.');
          btn.disabled = false;
          btn.innerHTML = '<span>Trimite Cod de Autentificare</span>';
          return;
        }

        currentOtpToken = data.otpToken;
        document.getElementById('step-email').style.display = 'none';
        document.getElementById('step-code').style.display = 'block';
        document.getElementById('otp-code').focus();
        showAlert('Codul de verificare a fost trimis pe ' + email + '.', 'success');
      } catch (err) {
        showAlert('Eroare de rețea. Reîncearcă.');
      } finally {
        btn.disabled = false;
        btn.innerHTML = '<span>Trimite Cod de Autentificare</span>';
      }
    }

    async function handleVerifyOtp() {
      const email = document.getElementById('otp-email').value.trim();
      const code = document.getElementById('otp-code').value.trim();
      if (!code || code.length < 6) return showAlert('Introdu codul de 6 cifre primit pe email.');

      const btn = document.getElementById('btn-verify-otp');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> Se verifică...';
      hideAlert();

      try {
        const res = await fetch('/auth/verify-code', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, code, otpToken: currentOtpToken })
        });
        const data = await res.json();
        if (!res.ok) {
          showAlert(data.error || 'Codul introdus este incorect sau a expirat.');
          btn.disabled = false;
          btn.innerHTML = '<span>Confirmă și Conectează-te</span>';
          return;
        }

        showAlert('Autentificare reușită! Se încarcă...', 'success');
        setTimeout(() => { window.location.href = '/'; }, 600);
      } catch (err) {
        showAlert('Eroare de conexiune.');
        btn.disabled = false;
        btn.innerHTML = '<span>Confirmă și Conectează-te</span>';
      }
    }

    async function handleTokenLogin() {
      const email = document.getElementById('token-email').value.trim();
      const token = document.getElementById('token-input').value.trim();
      if (!email) return showAlert('Introdu adresa de e-mail.');
      if (!token) return showAlert('Introdu cheia de acces.');

      const btn = document.getElementById('btn-token-login');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> Se verifică...';
      hideAlert();

      try {
        const res = await fetch('/auth/token-login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, token })
        });
        const data = await res.json();
        if (!res.ok) {
          showAlert(data.error || 'Cheie de acces invalidă sau utilizator neautorizat.');
          btn.disabled = false;
          btn.innerHTML = '<span>Conectare Directă</span>';
          return;
        }

        showAlert('Conectat cu succes!', 'success');
        setTimeout(() => { window.location.href = '/'; }, 600);
      } catch (err) {
        showAlert('Eroare de conexiune.');
        btn.disabled = false;
        btn.innerHTML = '<span>Conectare Directă</span>';
      }
    }
  </script>
</body>
</html>`;
}
