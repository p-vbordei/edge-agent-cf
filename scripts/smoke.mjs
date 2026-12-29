import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = Number(process.env.SMOKE_PORT) || 8787;
const BASE = `http://localhost:${PORT}`;
const token = process.env.SMOKE_AUTH_TOKEN || '';
const results = [];

function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

async function apiWithHeaders(method, path, headers, body) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-JSON body (e.g. WebSocket upgrade rejection)
  }
  return { status: response.status, json, text };
}

async function api(method, path, { body, headers = {} } = {}) {
  return apiWithHeaders(method, path, { 'content-type': 'application/json', ...authHeaders(), ...headers }, body);
}

function authHeaders() {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function runChat(agentId, message, headers = {}) {
  return api('POST', `/agent/${agentId}/chat`, {
    body: { message },
    headers: { ...authHeaders(), ...headers },
  });
}

function wsUrl(agentId) {
  return `ws://localhost:${PORT}/agent/${agentId}/ws${token ? `?access_token=${encodeURIComponent(token)}` : ''}`;
}

function until(fn, timeoutMs, intervalMs = 500) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const tick = async () => {
      const value = await fn();
      if (value) return resolve(value);
      if (Date.now() >= deadline) return resolve(null);
      await sleep(intervalMs);
      void tick();
    };
    void tick();
  });
}

function wsRoundTrip(agentId, message, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const socket = new WebSocket(wsUrl(agentId));
    const events = [];
    const timer = setTimeout(() => {
      try { socket.close(); } catch { /* noop */ }
      resolve({ ok: false, events, error: 'timeout waiting for reply' });
    }, timeoutMs);
    socket.addEventListener('open', () => {
      events.push({ type: 'open' });
      socket.send(JSON.stringify({ type: 'user', message }));
    });
    socket.addEventListener('message', (event) => {
      let data;
      try {
        data = JSON.parse(String(event.data));
      } catch {
        events.push({ type: 'raw', data: String(event.data) });
        return;
      }
      events.push(data);
      if (data.type === 'reply') {
        clearTimeout(timer);
        socket.close();
        resolve({ ok: true, events });
      }
    });
    socket.addEventListener('error', () => {
      events.push({ type: 'error' });
    });
    socket.addEventListener('close', () => {
      clearTimeout(timer);
      const last = events[events.length - 1];
      if (!last || last.type !== 'reply') {
        resolve({ ok: false, events, error: 'socket closed before reply' });
      }
    });
  });
}

function wsRejected(agentId, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const socket = new WebSocket(`ws://localhost:${PORT}/agent/${agentId}/ws`);
    let opened = false;
    let errored = false;
    const timer = setTimeout(() => {
      try { socket.close(); } catch { /* noop */ }
      resolve({ ok: false, opened, errored, error: 'timeout' });
    }, timeoutMs);
    socket.addEventListener('open', () => {
      opened = true;
      clearTimeout(timer);
      socket.close();
      resolve({ ok: true, opened, errored });
    });
    socket.addEventListener('error', () => {
      errored = true;
      clearTimeout(timer);
    });
    socket.addEventListener('close', () => {
      clearTimeout(timer);
      resolve({ ok: true, opened, errored });
    });
  });
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
  const deadline = Date.now() + 8000;
  while (child.exitCode === null && Date.now() < deadline) {
    await sleep(100);
  }
  if (child.exitCode === null) {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

async function main() {
  console.log(`[smoke] spawning wrangler dev on :${PORT}${token ? ' (AUTH enabled)' : ''}`);
  const args = ['wrangler', 'dev', '--port', String(PORT), '--var', 'MODEL_PROVIDER:mock'];
  if (token) args.push('--var', `AUTH_TOKEN:${token}`);
  const child = spawn('npx', args, {
    cwd: process.cwd(),
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
  });
  let childLog = '';
  child.stdout.on('data', (chunk) => {
    childLog += chunk;
    process.stdout.write(`[wrangler] ${chunk}`);
  });
  child.stderr.on('data', (chunk) => {
    childLog += chunk;
    process.stderr.write(`[wrangler] ${chunk}`);
  });

  try {
    const health = await until(async () => {
      try {
        const response = await fetch(`${BASE}/health`);
        return response.ok ? { status: response.status } : null;
      } catch {
        return null;
      }
    }, 90000);
    check('wranger dev readiness (/health)', !!health, health ? `status ${health.status}` : childLog.slice(-400) || 'no child log');

    const agentA = `smoke-${Date.now().toString(36)}`;
    const agentB = `${agentA}-idem`;
    const agentC = `${agentA}-ws`;

    // health
    const healthRes = await api('GET', '/health');
    check('health', healthRes.status === 200 && healthRes.json?.status === 'ok', JSON.stringify(healthRes.json));

    // !tools
    const tools = await runChat(agentA, '!tools');
    check('chat !tools', tools.status === 200 && /get_time:/.test(tools.json?.reply ?? '') && /run_code:/.test(tools.json?.reply ?? ''), (tools.json?.reply ?? tools.text).slice(0, 120));

    // !add 1+2*3 = 7
    const add = await runChat(agentA, '!add 1+2*3');
    check('chat !add 1+2*3 = 7', add.status === 200 && /\b7\b/.test(add.json?.reply ?? ''), add.json?.reply ?? add.text);

    // !add modulo and power
    const addMod = await runChat(agentA, '!add -(2^3)%5');
    check('chat !add -(2^3)%5 = -3', addMod.status === 200 && /-3/.test(addMod.json?.reply ?? ''), addMod.json?.reply ?? addMod.text);

    // !remember -> !recall
    const memToken = `calibtok${Date.now().toString(36)}`;
    const remember = await runChat(agentA, `!remember ${memToken} is a calibration token`);
    check('chat !remember', remember.status === 200 && /Stored memory/.test(remember.json?.reply ?? ''), remember.json?.reply ?? remember.text);
    const recall = await runChat(agentA, `!recall ${memToken}`);
    check('chat !recall finds memory', recall.status === 200 && (recall.json?.reply ?? '').includes(memToken), (recall.json?.reply ?? recall.text).slice(0, 120));

    // run_code with safe globals, object literal, return and semicolons
    const codeArgs = JSON.stringify({ code: ';; return Math.max(input.a, input.b) * 2; ;;', input: { a: 10, b: 21 } });
    const runCode = await runChat(agentA, `!run_code ${codeArgs}`);
    check('chat run_code Math.max*2 -> 42', runCode.status === 200 && /42/.test(runCode.json?.reply ?? ''), runCode.json?.reply ?? runCode.text);

    // status
    const statusRes = await api('GET', `/agent/${agentA}/status`);
    check('status', statusRes.status === 200 && statusRes.json?.messageCount > 0, JSON.stringify(statusRes.json));

    // validation: empty message -> 400
    const emptyMsg = await runChat(agentA, '   ');
    check('chat validation: empty message -> 400', emptyMsg.status === 400 && emptyMsg.json?.error, JSON.stringify(emptyMsg.json));

    // validation: oversized message -> 400
    const bigMsg = await runChat(agentA, 'a'.repeat(4097));
    check('chat validation: oversized message -> 400', bigMsg.status === 400 && emptyMsg.json?.error, JSON.stringify(bigMsg.json));

    // idempotency: same key -> identical stored response, no re-process
    const idemKey = `idem-${Date.now().toString(36)}`;
    const idemFirst = await runChat(agentB, '!add 2+2', { 'Idempotency-Key': idemKey });
    const idemSecond = await runChat(agentB, '!add 2+2', { 'x-idempotency-key': idemKey });
    const same = idemFirst.status === 200 && idemSecond.status === 200
      && JSON.stringify({ reply: idemFirst.json?.reply, toolCalls: idemFirst.json?.toolCalls })
      === JSON.stringify({ reply: idemSecond.json?.reply, toolCalls: idemSecond.json?.toolCalls });
    check('idempotency (same key -> same response)', same, `${idemFirst.json?.reply ?? idemFirst.text} | ${idemSecond.json?.reply ?? idemSecond.text}`);

    // rpc reset
    const reset = await api('POST', `/agent/${agentA}/rpc`, { body: { method: 'reset', args: {} } });
    const statusAfter = await api('GET', `/agent/${agentA}/status`);
    check('rpc reset', reset.status === 200 && reset.json?.ok === true && statusAfter.json?.messageCount === 0, JSON.stringify(statusAfter.json));

    // rpc unknown method -> 400
    const rpcBad = await api('POST', `/agent/${agentA}/rpc`, { body: { method: 'unknownMethod', args: {} } });
    check('rpc unknown method -> 400', rpcBad.status === 400 && /unknown rpc method/.test(rpcBad.json?.error ?? ''), JSON.stringify(rpcBad.json));

    // demo UI page
    const demoRes = await fetch(`${BASE}/demo`);
    const demoText = await demoRes.text();
    check('demo page (GET /demo)', demoRes.status === 200 && demoText.includes('Edge Agent Assistant'), `status ${demoRes.status}`);

    // CORS preflight
    const corsRes = await fetch(`${BASE}/agent/${agentA}/chat`, { method: 'OPTIONS' });
    check('CORS preflight (OPTIONS -> 204)', corsRes.status === 204 && corsRes.headers.get('access-control-allow-origin') === '*', `status ${corsRes.status}`);

    // !echo
    const echoRes = await runChat(agentA, '!echo testing echo tool');
    check('chat !echo', echoRes.status === 200 && /testing echo tool/.test(echoRes.json?.reply ?? ''), echoRes.json?.reply ?? echoRes.text);

    // 404 on unknown route
    const notFound = await api('GET', '/nope');
    check('404 unknown route', notFound.status === 404 && notFound.json?.error, JSON.stringify(notFound.json));

    // 400 on malformed URI encoding
    const badUri = await fetch(`${BASE}/agent/%ZZ/status`);
    const badUriJson = await badUri.json().catch(() => null);
    check('400 malformed agent URI encoding', badUri.status === 400 && /encoding/i.test(badUriJson?.error ?? ''), JSON.stringify(badUriJson));

    // ws round-trip
    const ws = await wsRoundTrip(agentC, '!tools');
    const wsReply = ws.events.find((event) => event.type === 'reply');
    check('ws round-trip (!tools)', ws.ok && /get_time:/.test(wsReply?.reply ?? ''), ws.error ?? (wsReply?.reply ?? '').slice(0, 120));

    // auth (only when a token is provided)
    if (token) {
      const agentD = `${agentA}-auth`;
      const unauthorized = await apiWithHeaders('POST', `/agent/${agentD}/chat`, { 'content-type': 'application/json' }, { message: '!tools' });
      check('auth: POST without bearer -> 401', unauthorized.status === 401 && unauthorized.json?.error, JSON.stringify(unauthorized.json));
      const unauthStatus = await apiWithHeaders('GET', `/agent/${agentD}/status`, {}, undefined);
      check('auth: GET status without bearer -> 401', unauthStatus.status === 401 && unauthStatus.json?.error, JSON.stringify(unauthStatus.json));
      const authorized = await runChat(agentD, '!tools', { Authorization: `Bearer ${token}` });
      check('auth: POST with bearer -> 200', authorized.status === 200, authorized.json?.reply ?? authorized.text);
      const wsDenied = await wsRejected(agentD);
      check('auth: WS without token rejected', wsDenied.ok && !wsDenied.opened && wsDenied.errored, JSON.stringify(wsDenied));
    } else {
      console.log(`SKIP  auth (set SMOKE_AUTH_TOKEN to exercise)`);
    }
  } catch (error) {
    check('smoke suite', false, errorMessage(error));
  } finally {
    await stopChild(child);
  }

  const failed = results.filter((result) => !result.ok);
  console.log('');
  console.log(`[smoke] ${results.length - failed.length}/${results.length} passed`);
  if (failed.length > 0) {
    console.log('[smoke] FAILED checks:');
    for (const fail of failed) console.log(`  - ${fail.name}${fail.detail ? ` (${fail.detail})` : ''}`);
    process.exitCode = 1;
  } else {
    process.exitCode = 0;
  }
}

main().catch((error) => {
  console.error('[smoke] fatal:', errorMessage(error));
  process.exitCode = 1;
});
