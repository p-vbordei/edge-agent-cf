import { runRestricted } from '../src/runtime.ts';
import { MockProvider, WorkersAIProvider, OpenAICompatibleProvider, getProvider } from '../src/providers.ts';
import { createTools } from '../src/tools.ts';

let total = 0;
let passed = 0;
const failures = [];

function assert(name, condition, extra = '') {
  total += 1;
  if (condition) {
    passed += 1;
    console.log(`PASS  ${name}`);
  } else {
    failures.push({ name, extra });
    console.log(`FAIL  ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

console.log('=== [unit] Running Agent-CF Unit Tests ===\n');

// ----------------------------------------------------
// 1. Runtime / Restricted JS Execution Tests
// ----------------------------------------------------
console.log('--- 1. Runtime Tests ---');

// Arithmetic & Precedence
const r1 = runRestricted('1 + 2 * 3', {});
assert('runtime: 1 + 2 * 3 = 7', r1.ok && r1.value === 7, JSON.stringify(r1));

const r2 = runRestricted('(1 + 2) * 3', {});
assert('runtime: (1 + 2) * 3 = 9', r2.ok && r2.value === 9, JSON.stringify(r2));

const r3 = runRestricted('2 ** 4', {});
assert('runtime: 2 ** 4 = 16', r3.ok && r3.value === 16, JSON.stringify(r3));

const r4 = runRestricted('17 % 5', {});
assert('runtime: 17 % 5 = 2', r4.ok && r4.value === 2, JSON.stringify(r4));

const r5 = runRestricted('1 << 4', {});
assert('runtime: 1 << 4 = 16', r5.ok && r5.value === 16, JSON.stringify(r5));

const r6 = runRestricted('32 >> 2', {});
assert('runtime: 32 >> 2 = 8', r6.ok && r6.value === 8, JSON.stringify(r6));

const r6b = runRestricted('~0', {});
assert('runtime: bitwise NOT ~0 = -1', r6b.ok && r6b.value === -1, JSON.stringify(r6b));

// Number formats: hex & scientific
const r6c = runRestricted('0xFF + 1', {});
assert('runtime: hex literal 0xFF + 1 = 256', r6c.ok && r6c.value === 256, JSON.stringify(r6c));

const r6d = runRestricted('1e3 * 2', {});
assert('runtime: scientific notation 1e3 * 2 = 2000', r6d.ok && r6d.value === 2000, JSON.stringify(r6d));

// Comparisons & Logic
const r7 = runRestricted('10 > 5 && 3 <= 3', {});
assert('runtime: 10 > 5 && 3 <= 3 = true', r7.ok && r7.value === true, JSON.stringify(r7));

const r8 = runRestricted('true ? "yes" : "no"', {});
assert('runtime: ternary true -> "yes"', r8.ok && r8.value === 'yes', JSON.stringify(r8));

const r9 = runRestricted('false ? "yes" : "no"', {});
assert('runtime: ternary false -> "no"', r9.ok && r9.value === 'no', JSON.stringify(r9));

const r10 = runRestricted('null ?? "fallback"', {});
assert('runtime: nullish coalescing null ?? fallback', r10.ok && r10.value === 'fallback', JSON.stringify(r10));

const r11 = runRestricted('undefined ?? 42', {});
assert('runtime: undefined ?? 42', r11.ok && r11.value === 42, JSON.stringify(r11));

const r11b = runRestricted('typeof input.val === "number"', { val: 42 });
assert('runtime: typeof operator', r11b.ok && r11b.value === true, JSON.stringify(r11b));

// Literals: Array, Object, String escapes
const r12 = runRestricted('[1, 2, 3]', {});
assert('runtime: array literal [1, 2, 3]', r12.ok && Array.isArray(r12.value) && r12.value.length === 3 && r12.value[1] === 2, JSON.stringify(r12));

const r13 = runRestricted('{ a: 1, b: "ok", c: true }', {});
assert('runtime: object literal', r13.ok && r13.value?.a === 1 && r13.value?.b === 'ok' && r13.value?.c === true, JSON.stringify(r13));

const r13b = runRestricted('"line1\\nline2"', {});
assert('runtime: string escape \\n', r13b.ok && r13b.value === 'line1\nline2', JSON.stringify(r13b));

// Member access & Method calls
const r14 = runRestricted('input.user.name.toUpperCase()', { user: { name: 'alice' } });
assert('runtime: nested member + method call toUpperCase()', r14.ok && r14.value === 'ALICE', JSON.stringify(r14));

const r15 = runRestricted('input.items[1] * 10', { items: [5, 6, 7] });
assert('runtime: bracket index access input.items[1]', r15.ok && r15.value === 60, JSON.stringify(r15));

const r16 = runRestricted('input.tags.join(", ")', { tags: ['apple', 'banana'] });
assert('runtime: array join', r16.ok && r16.value === 'apple, banana', JSON.stringify(r16));

// Safe Globals
const r17 = runRestricted('Math.max(input.a, input.b, 99)', { a: 10, b: 20 });
assert('runtime: Math.max(10, 20, 99) = 99', r17.ok && r17.value === 99, JSON.stringify(r17));

const r18 = runRestricted('Math.round(4.6) + Math.floor(3.9)', {});
assert('runtime: Math.round + Math.floor = 8', r18.ok && r18.value === 8, JSON.stringify(r18));

const r19 = runRestricted('JSON.stringify({ x: input.val })', { val: 42 });
assert('runtime: JSON.stringify', r19.ok && r19.value === '{"x":42}', JSON.stringify(r19));

const r20 = runRestricted('Number("123") + String(45)', {});
assert('runtime: Number + String = "12345"', r20.ok && r20.value === '12345', JSON.stringify(r20));

// Semicolons & Return statement
const r21 = runRestricted(';; return input.n * 2; ;;', { n: 21 });
assert('runtime: semicolons and return statement', r21.ok && r21.value === 42, JSON.stringify(r21));

// Security guards
const r22 = runRestricted('(1).constructor', {});
assert('runtime: reject .constructor', !r22.ok && /not allowed/.test(r22.error ?? ''), JSON.stringify(r22));

const r23 = runRestricted('input.__proto__', { a: 1 });
assert('runtime: reject .__proto__', !r23.ok && /not allowed/.test(r23.error ?? ''), JSON.stringify(r23));

const r24 = runRestricted('input.prototype', {});
assert('runtime: reject .prototype', !r24.ok && /not allowed/.test(r24.error ?? ''), JSON.stringify(r24));

const r25 = runRestricted('foo + 1', {});
assert('runtime: reject unknown identifier foo', !r25.ok && /unknown identifier "foo"/.test(r25.error ?? ''), JSON.stringify(r25));

const r26 = runRestricted('/* block comment */ 100 // line comment', {});
assert('runtime: comments support', r26.ok && r26.value === 100, JSON.stringify(r26));


// ----------------------------------------------------
// 2. Tools & Calculate Tests
// ----------------------------------------------------
console.log('\n--- 2. Tools Tests ---');

// Mock memory manager stub for tool creation
const mockMemory = {
  storeMemory: async (content, category) => ({ id: 'mock-id-123', content, category, created_at: Date.now() }),
  recallMemories: async (query, topK) => [{ id: 'mock-id-123', content: 'test fact', category: 'fact', created_at: Date.now() }],
  countMemories: async () => 1,
  clearAll: async () => {},
};

const tools = createTools(mockMemory);
const getTool = (name) => tools.find(t => t.name === name);

const calc = getTool('calculate');
const time = getTool('get_time');
const echo = getTool('echo');
const runCode = getTool('run_code');
const storeMem = getTool('store_memory');
const recallMem = getTool('recall_memory');

// Calculate tool
const c1 = await calc.execute({ expression: '2 + 3 * 4' });
assert('calculate: 2 + 3 * 4 = 14', c1 === '14', c1);

const c2 = await calc.execute({ expression: '2 ^ 3' });
assert('calculate: 2 ^ 3 = 8', c2 === '8', c2);

const c3 = await calc.execute({ expression: '10 % 3' });
assert('calculate: 10 % 3 = 1', c3 === '1', c3);

const c4 = await calc.execute({ expression: '-5 + +10' });
assert('calculate: -5 + +10 = 5', c4 === '5', c4);

const c5 = await calc.execute({ expression: '-(2^3) % 5' });
assert('calculate: -(2^3) % 5 = -3', c5 === '-3', c5);

const c5b = await calc.execute({ expression: '1e3 * 2' });
assert('calculate: 1e3 * 2 = 2000', c5b === '2000', c5b);

const c6 = await calc.execute({ expression: '10 / 0' });
assert('calculate: division by zero error', /Error: division by zero/.test(c6), c6);

const c7 = await calc.execute({ expression: '' });
assert('calculate: empty expression error', /Error: missing expression/.test(c7), c7);

const c8 = await calc.execute({ expression: '2 + (3 * 4' });
assert('calculate: missing parenthesis error', /Error: missing closing parenthesis/.test(c8), c8);

// Time tool
const t1 = await time.execute({});
assert('get_time: returns valid ISO string', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(t1), t1);

// Echo tool
const e1 = await echo.execute({ text: 'hello world' });
assert('echo: echoes text', e1 === 'hello world', e1);

// Run code tool
const rc1 = await runCode.execute({ code: 'input.x + input.y', input: { x: 15, y: 27 } });
assert('run_code: 15 + 27 = 42', rc1 === '42', rc1);

const rc2 = await runCode.execute({ code: 'Math.max(input.a, input.b);', input: { a: 5, b: 99 } });
assert('run_code: Math.max with semicolon = 99', rc2 === '99', rc2);

const rc3 = await runCode.execute({ code: 'require("fs")' });
assert('run_code: rejects require', /Error: run_code rejected — forbidden token "require"/.test(rc3), rc3);

const rc4 = await runCode.execute({ code: 'fetch("https://example.com")' });
assert('run_code: rejects fetch', /Error: run_code rejected — forbidden token "fetch"/.test(rc4), rc4);

const rc5 = await runCode.execute({ code: '`template ${1}`' });
assert('run_code: rejects backticks', /Error: run_code rejected — forbidden token "backtick template literal"/.test(rc5), rc5);

const rc6 = await runCode.execute({ code: 'new WebAssembly.Module()' });
assert('run_code: rejects WebAssembly', /forbidden token "WebAssembly"/.test(rc6), rc6);

// Memory tools
const sm1 = await storeMem.execute({ content: 'Antigravity is amazing', category: 'note' });
assert('store_memory: stores memory', /Stored memory mock-id-123/.test(sm1), sm1);

const rm1 = await recallMem.execute({ query: 'Antigravity', top_k: 100 });
assert('recall_memory: recalls memory and clamps top_k', /test fact/.test(rm1), rm1);


// ----------------------------------------------------
// 3. Provider & Command Detection Tests
// ----------------------------------------------------
console.log('\n--- 3. Provider Tests ---');

const mockProv = new MockProvider('test-host');

const p1 = await mockProv.run([{ role: 'user', content: '!tools' }], tools);
assert('mock provider: !tools lists tools', /get_time:/.test(p1.text ?? '') && /calculate:/.test(p1.text ?? ''), p1.text);

const p2 = await mockProv.run([{ role: 'user', content: '!time' }], tools);
assert('mock provider: !time returns get_time toolCall', p2.toolCall?.name === 'get_time', JSON.stringify(p2));

const p3 = await mockProv.run([{ role: 'user', content: '!add 2*3+4' }], tools);
assert('mock provider: !add returns calculate toolCall', p3.toolCall?.name === 'calculate' && p3.toolCall?.args?.expression === '2*3+4', JSON.stringify(p3));

const p4 = await mockProv.run([{ role: 'user', content: '!remember fact about agent' }], tools);
assert('mock provider: !remember returns store_memory toolCall', p4.toolCall?.name === 'store_memory' && p4.toolCall?.args?.content === 'fact about agent', JSON.stringify(p4));

const p5 = await mockProv.run([{ role: 'user', content: '!recall agent' }], tools);
assert('mock provider: !recall returns recall_memory toolCall', p5.toolCall?.name === 'recall_memory' && p5.toolCall?.args?.query === 'agent', JSON.stringify(p5));

const p6 = await mockProv.run([{ role: 'user', content: '!echo echo test' }], tools);
assert('mock provider: !echo returns echo toolCall', p6.toolCall?.name === 'echo' && p6.toolCall?.args?.text === 'echo test', JSON.stringify(p6));

const p7 = await mockProv.run([{ role: 'user', content: '!run_code {"code":"input.a*2","input":{"a":21}}' }], tools);
assert('mock provider: !run_code json returns run_code toolCall', p7.toolCall?.name === 'run_code', JSON.stringify(p7));

const p8 = await mockProv.run([{ role: 'tool', name: 'calculate', content: '42' }], tools);
assert('mock provider: handles tool response', p8.text === 'Tool "calculate" returned: 42', p8.text);

// WorkersAI Provider Parsing Tests
const mockAiToolCall = {
  run: async () => ({ response: 'Here is the tool call: ```json\n{"tool_name": "calculate", "tool_args": {"expression": "100/4"}}\n```' }),
};
const waiToolProv = new WorkersAIProvider(mockAiToolCall, 'test-model', 'test-host');
const wp1 = await waiToolProv.run([{ role: 'user', content: 'Calculate 100/4' }], tools);
assert('workersai provider: parses JSON toolcall within markdown', wp1.toolCall?.name === 'calculate' && wp1.toolCall?.args?.expression === '100/4', JSON.stringify(wp1));

const mockAiText = {
  run: async () => ({ result: { response: 'This is a direct text answer.' } }),
};
const waiTextProv = new WorkersAIProvider(mockAiText, 'test-model', 'test-host');
const wp2 = await waiTextProv.run([{ role: 'user', content: 'Say hello' }], tools);
assert('workersai provider: handles nested result.response format', wp2.text === 'This is a direct text answer.', JSON.stringify(wp2));

// OpenAI / DeepSeek Compatible Provider Tests
const origFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  const body = JSON.parse(opts.body);
  if (body.messages.some(m => m.content === 'Calculate 100/4')) {
    return new Response(JSON.stringify({
      choices: [{
        message: {
          tool_calls: [{
            function: {
              name: 'calculate',
              arguments: JSON.stringify({ expression: '100/4' })
            }
          }]
        }
      }]
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return new Response(JSON.stringify({
    choices: [{
      message: {
        content: 'DeepSeek direct text reply.'
      }
    }]
  }), { status: 200, headers: { 'content-type': 'application/json' } });
};

const dsProv = new OpenAICompatibleProvider({
  apiKey: 'test-key',
  baseUrl: 'https://api.deepseek.com/chat/completions',
  model: 'deepseek-chat',
  serverName: 'test-host',
  providerName: 'deepseek',
});

const ds1 = await dsProv.run([{ role: 'user', content: 'Calculate 100/4' }], tools);
assert('deepseek provider: parses native tool_calls', ds1.toolCall?.name === 'calculate' && ds1.toolCall?.args?.expression === '100/4', JSON.stringify(ds1));

const ds2 = await dsProv.run([{ role: 'user', content: 'Hello' }], tools);
assert('deepseek provider: returns direct text response', ds2.text === 'DeepSeek direct text reply.', JSON.stringify(ds2));

const getDs = getProvider({ MODEL_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'test-key', SERVER_NAME: 'test-host' });
assert('getProvider: returns deepseek provider instance', getDs instanceof OpenAICompatibleProvider || (getDs instanceof FallbackProvider && getDs.primary instanceof OpenAICompatibleProvider));

globalThis.fetch = origFetch;

// ----------------------------------------------------
// 4. WhatsApp Gateway & Formatting Tests (Hermes Pattern)
// ----------------------------------------------------
console.log('\n--- 4. WhatsApp Tests ---');

import {
  normalizeWhatsAppId,
  parseAllowedUsers,
  isWhatsAppUserAllowed,
  formatForWhatsApp,
  verifyMetaSignature,
} from '../src/whatsapp.ts';

assert('whatsapp: normalize clean E.164', normalizeWhatsAppId('+40 712-345 678') === '40712345678');
assert('whatsapp: normalize JID format', normalizeWhatsAppId('40712345678:12@s.whatsapp.net') === '40712345678');
assert('whatsapp: parseAllowedUsers', parseAllowedUsers('+407111, 407222@s.whatsapp.net').has('407111') && parseAllowedUsers('+407111, 407222@s.whatsapp.net').has('407222'));

assert('whatsapp: allowlist check (allowed)', isWhatsAppUserAllowed('+407111', undefined, '+407111, +407222') === true);
assert('whatsapp: allowlist check (blocked)', isWhatsAppUserAllowed('+407999', undefined, '+407111, +407222') === false);
assert('whatsapp: open policy allows any', isWhatsAppUserAllowed('+407999', undefined, '', 'open') === true);

const waFormatted = formatForWhatsApp('Hello **World** and ~~strike~~ text.', '⚕ *Edge Agent*\n────────────\n');
assert('whatsapp: formatting converts markdown bold and strikethrough', waFormatted.length === 1 && waFormatted[0].includes('*World*') && waFormatted[0].includes('~strike~') && waFormatted[0].includes('⚕ *Edge Agent*'));

const longText = 'A'.repeat(8500);
const waChunks = formatForWhatsApp(longText, '');
assert('whatsapp: chunks long messages > 4000 chars', waChunks.length === 3 && waChunks[0].length <= 4000);

// HMAC signature verification test
const testSecret = 'agent-test-secret';
const testPayload = '{"entry":[{"changes":[{"value":{"messages":[{"text":{"body":"Ping"}}]}}]}]}';
const enc = new TextEncoder();
const hmacKey = await crypto.subtle.importKey('raw', enc.encode(testSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
const sigBuf = await crypto.subtle.sign('HMAC', hmacKey, enc.encode(testPayload));
const hexSig = Array.from(new Uint8Array(sigBuf)).map(b => b.toString(16).padStart(2, '0')).join('');

const sigPass = await verifyMetaSignature(testPayload, `sha256=${hexSig}`, testSecret);
assert('whatsapp: verifyMetaSignature valid HMAC', sigPass === true);

const sigFail = await verifyMetaSignature(testPayload, `sha256=invalidhash`, testSecret);
assert('whatsapp: verifyMetaSignature invalid HMAC rejected', sigFail === false);

// ----------------------------------------------------
// 5. Hermes-port Tests (swarm, HITL, evolution, audit, evals, memory, nostr)
// ----------------------------------------------------
console.log('\n--- 5. Hermes-port Tests ---');

import { DatabaseSync } from 'node:sqlite';
import { SwarmCoordinator } from '../src/swarm.ts';
import { HitlManager } from '../src/hitl.ts';
import { EvolutionManager } from '../src/evolution.ts';
import { AuditManager } from '../src/audit.ts';
import { MemoryManager } from '../src/memory.ts';
import { Harness, MessageStore } from '../src/harness.ts';
import { SkillsManager } from '../src/skills.ts';
import { runAgentEvals } from '../src/evals.ts';
import { isTargetedAtAgent, isValidNostrEvent, toIngress } from '../src/nostr.ts';
import { computeWebhookSignature, verifyWebhookSignature } from '../src/webhook.ts';
import { htmlToPageMarkdown } from '../src/tools.ts';
import { FallbackProvider } from '../src/providers.ts';
import { ScheduleManager } from '../src/schedules.ts';
import { SoulManager } from '../src/soul.ts';

function makeStorage() {
  const db = new DatabaseSync(':memory:');
  return {
    sql: {
      exec(sql, ...params) {
        const head = sql.trim().toUpperCase();
        if (head.startsWith('SELECT') || head.startsWith('WITH')) {
          const rows = db.prepare(sql).all(...params);
          return { toArray: () => rows, one: () => rows[0] };
        }
        if (/^(INSERT|UPDATE|DELETE|REPLACE)/.test(head)) {
          db.prepare(sql).run(...params);
          return { toArray: () => [], one: () => undefined };
        }
        db.exec(sql);
        return { toArray: () => [], one: () => undefined };
      },
    },
  };
}

// Swarm
const swarm = new SwarmCoordinator({
  runRole: async (role, prompt) => `${role} answered (${prompt.length} chars)`,
  fetchPage: async (url) => `# Title\nBody text.\n[Next](${url}/next)\nTrailer http://other.test/out`,
});

const single = await swarm.dispatch({ role: 'planner', task: 'plan the launch' });
assert('swarm: planner dispatch succeeds', single.success && single.data.includes('planner answered'), single.data);

const emptyTask = await swarm.dispatch({ role: 'reviewer', task: '   ' });
assert('swarm: empty task fails honestly', !emptyTask.success);

const badCrawl = await swarm.dispatch({ role: 'crawler', task: 'not-a-url' });
assert('swarm: crawler rejects non-URL', !badCrawl.success);

const swarmReport = await swarm.coordinate([
  { role: 'researcher', task: 'topic A' },
  { role: 'crawler', task: 'http://example.com/a' },
]);
assert(
  'swarm: parallel coordinate completes both',
  swarmReport.totalTasks === 2 && swarmReport.completedTasks === 2 && swarmReport.results.length === 2,
  JSON.stringify({ completed: swarmReport.completedTasks }),
);

// HITL
const hitl = new HitlManager(makeStorage());
assert('hitl: workspace delete always sensitive', hitl.isSensitive('workspace_delete_file', {}, false).required === true);
assert('hitl: send_email open by default', hitl.isSensitive('send_email', {}, false).required === false);
assert('hitl: send_email strict needs approval', hitl.isSensitive('send_email', {}, true).required === true);
assert('hitl: destructive run_code gated', hitl.isSensitive('run_code', { code: 'workspace.delete("x")' }, false).required === true);
assert('hitl: benign run_code passes', hitl.isSensitive('run_code', { code: '1 + 1' }, false).required === false);
const approval = hitl.requestApproval('send_email', { to: 'a@b.c' }, 'strict mode');
assert('hitl: pending approval listed', hitl.listPending().length === 1 && hitl.countPending() === 1);
const resolved = hitl.resolveApproval(approval.id, true);
assert('hitl: resolve approves', resolved !== null && resolved.status === 'approved' && hitl.countPending() === 0);
// HITL resume: approved tool re-executes from stored args (mirrors approvals_resolve in src/agent.ts)
const resumeApproval = hitl.requestApproval('echo', { text: 'resume-probe-456' }, 'resume check');
const resumeResolved = hitl.resolveApproval(resumeApproval.id, true);
const resumeArgs = JSON.parse(resumeResolved.argsJson);
const echoTool = createTools(new MemoryManager(makeStorage()), new SkillsManager(makeStorage())).find((t) => t.name === 'echo');
const resumeResult = await echoTool.execute(resumeArgs);
assert('hitl: approved tool resumes from stored args', resumeResolved.status === 'approved' && /resume-probe-456/.test(resumeResult), resumeResult);
const rejectApproval = hitl.requestApproval('echo', { text: 'never-run' }, 'reject check');
const rejectResolved = hitl.resolveApproval(rejectApproval.id, false);
assert('hitl: rejected approval never resumes', rejectResolved.status === 'rejected');

// Evolution
const evolution = new EvolutionManager(makeStorage());
assert('evolution: no directives initially', evolution.getDirectives() === '');
evolution.recordPostMortem('Tool "x" failed: boom');
assert('evolution: heuristic recorded', evolution.listHeuristics().length === 1);
const tuned = await evolution.runSelfTuning(async (lessons) => `Directives from ${lessons.length} lessons.`);
assert('evolution: tuning stores directives', tuned.includes('1 lessons') && evolution.getDirectives() === tuned);
assert('evolution: metrics count heuristics', evolution.getMetrics().heuristicCount === 1);
const emptyTune = await new EvolutionManager(makeStorage()).runSelfTuning(async () => 'X');
assert('evolution: no lessons means no tuning', emptyTune === '');

// Audit
const audit = new AuditManager(makeStorage());
audit.record('get_time', {}, '2026-01-01T00:00:00Z', 'ok', 3);
audit.record('run_code', { code: 'x' }, 'boom', 'error', 1);
const auditEvents = audit.listRecent(10);
assert('audit: records and lists in order', auditEvents.length === 2 && auditEvents[0].status === 'error');

// Memory supersession
const mem = new MemoryManager(makeStorage());
await mem.storeMemory('The sky is blue', 'fact');
await mem.storeMemory('The sky is blue', 'fact');
assert('memory: facts never superseded', (await mem.countMemories()) === 2);
await mem.storeMemory('I prefer dark mode UI everywhere', 'preference');
await mem.storeMemory('I prefer dark mode UI everywhere', 'preference');
assert('memory: duplicate preference superseded', (await mem.countMemories()) === 3);
const recalled = await mem.recallMemories('dark mode UI', 5);
assert('memory: recall returns active only', recalled.length === 1 && recalled[0].content.includes('dark mode'), JSON.stringify(recalled.length));
const listed = await mem.listMemories(10);
assert('memory: list shows active only', listed.length === 3);
await mem.forgetMemory(listed[0].id);
assert('memory: forget archives', (await mem.countMemories()) === 2);

// Agent evals (deterministic MockProvider + real Harness)
const evalMem = new MemoryManager(makeStorage());
const evalMsgs = new MessageStore(makeStorage());
const evalSkills = new SkillsManager(makeStorage());
const evalTools = createTools(evalMem, evalSkills);
const evalReport = await runAgentEvals(() => new Harness(evalMsgs, new MockProvider('eval-host'), evalTools));
assert('evals: all agent cases pass', evalReport.passedCases === evalReport.totalCases, JSON.stringify(evalReport.details));

// New tool registry entries
const toolNames = evalTools.map((t) => t.name);
for (const name of ['dispatch_swarm', 'crawl_site', 'cf_dns_list', 'cf_dns_create', 'cf_dns_delete', 'cf_waf_inspect', 'synthesize_skill', 'self_reflect', 'send_telegram_message', 'list_memories', 'forget_memory']) {
  assert(`tools: registry includes ${name}`, toolNames.includes(name));
}
const cfDelMsg = await evalTools.find((t) => t.name === 'cf_dns_delete').execute({ record_id: 'rec-1' });
assert('tools: cf_dns_delete honest without token', /not configured/.test(cfDelMsg), cfDelMsg);
const wafMsg = await evalTools.find((t) => t.name === 'cf_waf_inspect').execute({});
assert('tools: cf_waf_inspect honest without token', /not configured/.test(wafMsg), wafMsg);
assert('hitl: cf_dns_delete always sensitive', hitl.isSensitive('cf_dns_delete', { record_id: 'rec-1' }, false).required === true);
assert('hitl: cf_waf_inspect read-only passes', hitl.isSensitive('cf_waf_inspect', {}, false).required === false);
const runCodeTool = evalTools.find((t) => t.name === 'run_code');
const loopMsg = await runCodeTool.execute({ code: 'while(true){}' });
assert('tools: run_code rejects loops (anti-hang)', /forbidden token/.test(loopMsg), loopMsg);
const timerMsg = await runCodeTool.execute({ code: 'setTimeout(()=>{}, 1)' });
assert('tools: run_code rejects timers', /forbidden token/.test(timerMsg), timerMsg);
const arithMsg = await runCodeTool.execute({ code: 'input.a * 2', input: { a: 21 } });
assert('tools: run_code still runs pure snippets', arithMsg.trim() === '42', arithMsg);

// HTML converter quality (feeds the crawler link-following)
const sampleHtml = '<html><head><title>Test Page</title><script>evil()</script></head><body><!-- comment --><h1>Hi</h1><p>See <a href="https://example.com/next">next</a> &amp; &#65;</p><iframe src="https://ads.test/x"></iframe></body></html>';
const pageMd = htmlToPageMarkdown(sampleHtml);
assert('crawl: converter keeps markdown links', pageMd.includes('[next](https://example.com/next)'), pageMd.slice(0, 200));
assert('crawl: converter strips scripts, iframes, comments', !pageMd.includes('evil()') && !pageMd.includes('ads.test') && !pageMd.includes('comment'), pageMd.slice(0, 200));
assert('crawl: converter decodes entities and keeps title', pageMd.includes('& A') && pageMd.startsWith('# Test Page'), pageMd.slice(0, 200));

// Webhook HMAC (Hermes WebhookSecurity parity)
const hookSecret = 'test-secret-123';
const hookBody = '{"id":"abc","type":2}';
const hookSig = await computeWebhookSignature(hookSecret, hookBody);
assert('webhook: valid signature verifies', await verifyWebhookSignature(hookSecret, hookSig, hookBody) === true);
assert('webhook: sha256= prefix accepted', await verifyWebhookSignature(hookSecret, `sha256=${hookSig}`, hookBody) === true);
assert('webhook: tampered body rejected', await verifyWebhookSignature(hookSecret, hookSig, '{"id":"xyz","type":2}') === false);
assert('webhook: wrong secret rejected', await verifyWebhookSignature('other-secret', hookSig, hookBody) === false);
assert('webhook: missing header rejected', await verifyWebhookSignature(hookSecret, null, hookBody) === false);
assert('webhook: malformed hex rejected', await verifyWebhookSignature(hookSecret, 'not-hex!!', hookBody) === false);

// Stability caps for months of unattended running
const capMem = new MemoryManager(makeStorage());
const capSched = new ScheduleManager(makeStorage());
const capTools = createTools(capMem, new SkillsManager(makeStorage()), capSched);
const longStore = await capTools.find((t) => t.name === 'store_memory').execute({ content: 'x'.repeat(2500), category: 'Weird Cat!' });
assert('stability: store_memory accepts long content', /Stored memory/.test(longStore), longStore);
const stored = await capMem.listMemories(5);
assert('stability: stored memory bounded and category sanitized', stored[0].content.length <= 2020 && stored[0].category === 'fact', `${stored[0].content.length}/${stored[0].category}`);
const emptySched = await capTools.find((t) => t.name === 'schedule_task').execute({ prompt: '   ', interval_minutes: 60 });
assert('stability: empty schedule rejected as message', /cannot be empty/.test(emptySched), emptySched);
const nanSched = await capTools.find((t) => t.name === 'schedule_task').execute({ prompt: 'probe', interval_minutes: 'abc' });
assert('stability: NaN interval falls back to 60', /Next run in 60 minutes/.test(nanSched), nanSched);
const hugeSched = await capTools.find((t) => t.name === 'schedule_task').execute({ prompt: 'probe', interval_minutes: 1e12 });
assert('stability: huge interval clamped to 1 year', /Next run in 525600 minutes/.test(hugeSched), hugeSched);
await capSched.updateScheduleRun((await capSched.listSchedules())[0].id, 'z'.repeat(5000));
assert('stability: schedule last_result capped', (await capSched.listSchedules())[0].last_result.length <= 2020);
const badSkill = await capTools.find((t) => t.name === 'create_skill').execute({ name: '   ', description: 'd', instructions: 'i' });
assert('stability: blank skill name rejected as message', /cannot be empty/.test(badSkill), badSkill);
const badSkillDesc = await capTools.find((t) => t.name === 'create_skill').execute({ name: 'ok_name', description: '  ', instructions: 'i' });
assert('stability: blank skill description rejected as message', /cannot be empty/.test(badSkillDesc), badSkillDesc);
const soulMgr = new SoulManager(makeStorage());
soulMgr.setSoul('y'.repeat(7000));
assert('stability: soul capped at 6000', soulMgr.getSoul().length <= 6020, String(soulMgr.getSoul().length));

// Provider fallback (Hermes FALLBACK_MODEL parity)
let fallbackNotified = '';
const failingPrimary = { run: async () => { throw new Error('primary down'); } };
const fallbackOk = { run: async () => ({ text: 'fallback reply' }) };
const fbUsed = await new FallbackProvider(failingPrimary, fallbackOk, (d) => { fallbackNotified = d; }).run([], []);
assert('providers: fallback answers when primary fails', fbUsed.text === 'fallback reply' && fallbackNotified === 'primary down');
const primaryOk = { run: async () => ({ text: 'primary reply' }) };
let fallbackCalled = false;
const fbUnused = await new FallbackProvider(primaryOk, { run: async () => { fallbackCalled = true; return { text: 'x' }; } }).run([], []);
assert('providers: fallback untouched when primary works', fbUnused.text === 'primary reply' && fallbackCalled === false);
const synthTool = evalTools.find((t) => t.name === 'synthesize_skill');
const synthBad = await synthTool.execute({ name: 'x', description: 'y', instructions: 'z', uses_tools: 'no_such_tool' });
assert('tools: synthesize_skill rejects unknown tools', /unknown tools/.test(synthBad), synthBad);
const synthOk = await synthTool.execute({ name: 'probe_skill', description: 'probe', instructions: '1. Call get_time.', uses_tools: 'get_time, calculate' });
assert('tools: synthesize_skill registers validated skill', /registered/.test(synthOk), synthOk);
const cfMsg = await evalTools.find((t) => t.name === 'cf_dns_list').execute({});
assert('tools: cf_dns_list honest without token', /not configured/.test(cfMsg), cfMsg);

// Nostr helpers
const nostrEvent = { id: 'e1', pubkey: 'abc', kind: 1, content: 'hello agent', tags: [['p', 'AGENTPK']], created_at: 1700000000 };
assert('nostr: valid event accepted', isValidNostrEvent(nostrEvent) === true);
assert('nostr: invalid event rejected', isValidNostrEvent({ id: 1 }) === false);
assert('nostr: targeted when p-tag matches', isTargetedAtAgent(nostrEvent, 'AGENTPK') === true);
assert('nostr: ignored when not targeted', isTargetedAtAgent(nostrEvent, 'OTHER') === false);
assert('nostr: open when no pubkey configured', isTargetedAtAgent(nostrEvent, undefined) === true);
assert('nostr: ingress without reply', toIngress(nostrEvent).replyToId === undefined);
const nostrReply = { ...nostrEvent, tags: [['e', 'parent1'], ['p', 'AGENTPK']] };
assert('nostr: ingress maps reply-to', toIngress(nostrReply).replyToId === 'parent1');

// ----------------------------------------------------
// Summary
// ----------------------------------------------------
console.log(`\n========================================`);
console.log(`[unit] ${passed}/${total} unit tests passed`);
if (failures.length > 0) {
  console.log(`[unit] FAILED tests:`);
  for (const f of failures) console.log(`  - ${f.name} (${f.extra})`);
  process.exit(1);
} else {
  console.log(`[unit] All unit tests passed successfully!`);
}
