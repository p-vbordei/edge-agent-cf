# agent-cf — Agent Conversațional Serverless pe Cloudflare

Status: v2 (local dev, mock provider + cale reală comutabilă) · Platformă: Cloudflare Workers + Durable Objects (SQLite) · Data: 2026-08-25

## 1. Scop

Un agent AI conversațional testabil integral local pe `wrangler dev`, construit pe pattern-urile documentate în knowledge‑base-ul Cloudflare (familiile `agents/`):

- **Actor model**: fiecare agent este un Durable Object numit global unic (`agent-<id>`), single‑threaded, cu SQLite colocat (fără race, fără latență de rețea la stare).
- **Harness agentic**: buclă mesaj → (plan) → tools → răspuns, cu gardă de context și compactare.
- **Memorie multi‑tier**: episodică în SQLite (FTS5), semantică prin interfață comutabilă (Vectorize real / fallback local).
- **Unelte** (tools) în JSON Schema, executate deterministic, inclusiv `run_code` (snippets pure, fără rețea).
- **Model comutabil**: `MockProvider` (implicit, offline, determinist) sau `WorkersAIProvider` (real, prin binding‑ul `AI`).
- **Durable execution**: idempotență pe POST chat (cheie din header) + alarmă orară de întreținere (compactare conversație).

> Mapare la ecosistemul oficial: acest proiect implementează singur un subset al `agents`. Tranziția la pachetele oficiale (clasele `Agent`/`Think`, `routeAgentRequest`, `@callable`) este o *seam*: `LlmProvider`/`Harness` sunt interfețele de înlocuit.

## 2. Stiva și componente

| Component | Tehnologie | Rol |
|---|---|---|
| Runtime | Cloudflare Workers (module worker, TS) | Ingress HTTP + WebSocket + RPC + `/demo` |
| Actor | Durable Object `Agent` (SQLite) | Bucla agentică, conversație persistentă, tools, alarme |
| Memorie episodică | SQLite DO (tabel `messages` + FTS5 `memories_fts`) | Istoric per‑agent, căutare lexicală |
| Memorie semantică | Interfață `SemanticStore` (Vectorize + Workers AI, opționale; fallback local) | Recheamă cross‑sesiune |
| Model | `LlmProvider` (mock / `env.AI`) | Generare răspuns + apel tools |
| Idempotență | SQLite DO (tabel `idempotency`) | Răspunsuri dedicate la retry (TTL 10 min) |
| Config | `wrangler.jsonc` + `vars` / secrets | `MODEL_PROVIDER`, `LLM_MODEL`, `AUTH_TOKEN`, `AUTO_MAINTENANCE`, `SERVER_NAME` |

## 3. Model de date (SQLite-ul Durable Object‑ului, per agent)

- `messages(id TEXT PK, role TEXT, content TEXT, tool_calls TEXT NULL, created_at INTEGER)` — istoricul conversației.
- `memories(id TEXT PK, content TEXT, category TEXT, created_at INTEGER)` + view virtual `memories_fts(content, category, id, created_at)` — memorie pe termen lung.
- `idempotency(clave TEXT PK, response TEXT, created_at INTEGER)` — cache de răspuns pe cheia `Idempotency-Key` (TTL fix 10 min, curățat la acces).

Separat, un index Vectorize global (opțional, produs): `agent-memory-index` (binding `VECTORIZE`, execuția reală presupune deploy sau `--remote`).

## 4. API‑ul expus

Base path `/agent/:id` (worker stateless rutează către DO‑ul numit):

- `POST /agent/:id/chat : {message, sessionId?}` + header opțional `Idempotency-Key` → `{reply, toolCalls?}`. Cu cheie: răspunsul idempotent (la fel pentru retry-uri; TTL 10 min). Mesaj gol sau >4096 chars → 400 `{error}`.
- `GET /agent/:id/ws` — WebSocket duplex: `{type:"user", message}` → `{type:"token"|"tool"|"reply", ...}`.
- `POST /agent/:id/rpc : {method, args}` — `status()`, `reset()`; metodă necunoscută → 400 `{error}`.
- `GET /agent/:id/status` — stare simplă (msg count, memorie, ultima activitate).
- `GET /demo` — pagină HTML vanilla (fără build) pentru chat via WebSocket, servită din `src/ui.ts`.
- `GET /health` — health-check deschis (nu cere auth). Rutele inexistente → 404; excepții neprinse → 500 `{error}`.
- CORS enabled.

### Autentificare opțională

Dacă `vars.AUTH_TOKEN` este nevid, toate rutele `POST /agent/*` și upgrade‑ul WebSocket cer header `Authorization: Bearer <AUTH_TOKEN>` (401 `{error}` altfel); WebSocket acceptă și `?access_token=<token>`. `/health` și `/demo` rămân deschise.

## 5. Bucla agentică (Harness)

1. Persistă mesajul user în SQLite.
2. (Garda de context) dacă `tokensEstimati > maxInputTokens × headroom` → compactare non‑distructivă într‑un mesaj `system`.
3. `LlmProvider.run`: întoarce text sau un apel de tool (`{name, args, tool_call_id}`).
4. Dacă tool call: execută tool‑ul, persistă rezultatul, returnează la provider (max `maxSteps`).
5. Persistă răspunsul final.

MockProvider este determinist: `!time`, `!add <expr>`, `!remember <text>`, `!recall <query>`, `!run_code <json|code>`, `!tools`.

## 6. Moduri provider

### Mock (default)
`vars.MODEL_PROVIDER = "mock"` — reproduce comenzile de mai sus, offline, zero cont Cloudflare. Folosit de `scripts/smoke.mjs`.

### Workers AI (real)
`vars.MODEL_PROVIDER = "workersai"`. `WorkersAIProvider`:
- prompt de sistem care cere, când e nevoie de unelte, un răspuns JSON de exact forma `{"tool_name": "<name>", "tool_args": {...}}` și nimic altceva;
- apelează `env.AI.run(model, {messages})`;
- parsare robustă: `extractJsonObject` scoate primul obiect JSON echilibrat din text; dacă nu se potrivește cu un tool cunoscut → fallback la text simplu.
- model din `vars.LLM_MODEL` (default `@cf/meta/llama-3.1-8b-instruct`).

Cum activezi real (local):
- `wrangler login` (recomandat) sau token: pune `CLOUDFLARE_API_TOKEN` (sau `WAI_ACCOUNT_ID`/`WAI_API_TOKEN`, după necesitățile wrangler 4) în `.dev.vars` — vezi `.dev.vars.example`.
- schimbi `vars.MODEL_PROVIDER` în `workersai`, e.g. `npx wrangler dev --var MODEL_PROVIDER:workersai`.
- Magia: în `wrangler dev` (local) bindingurile `AI`/`VECTORIZE` proxyează spre contul cloud; pe `wrangler deploy` merg direct.

### Vectorize (semantic store real)
Binding `VECTORIZE` (`agent-memory-index`) e declarat în `wrangler.jsonc`, dar executabil **doar remote/deployat** (`wrangler dev` local îl marchează „not supported”). Codul este defensiv:

- `if (env.VECTORIZE && env.AI)`: `storeMemory` face embed (`env.AI.run("@cf/baai/bge-base-en-v1.5", {text:[content]})`) și `insert({id, values, metadata})`; `recallMemories` face embed de query → `vectorize.query(embedding, {topK, returnMetadata:"all"})` → fetch content din SQLite după `id` (fallback la `metadata` din Vectorize dacă rândul nu mai există).
- fără `VECTORIZE`/`AI` sau la orice eroare de execuție → fallbackul local neschimbat: FTS5 + dice coefficient.
- API public `MemoryManager` (folosit de `agent.ts`/`tools.ts`) neschimbat.

## 7. `run_code` — execuție code‑mode restricționată

Tool nou care rulează snippeturi pure în JS:

1. **Validare la lexare**: respinge (cu mesaj `Error: run_code rejected …`) orice cod care conține ca tokeni banuiți: `require`, `import`, `export`, `process`, `globalThis`, `fetch`, `XMLHttpRequest`, `WebSocket`, `eval`, `Function`, `document`, `window`, `module`, `exports`, `Buffer`, `global`, plus backticks (template literals).
2. **Execuție**: întâi `new Function("input", code)`; runtime‑ul Workers (workerd) blochează generarea de cod din string-uri (CSP) — în acest caz fallback la un **interpreter restricționat** propriu (`src/runtime.ts`, subset de expresii: aritmetice, comparații, logice, ternar, acces proprietăți/index, apeluri de metode pe primitive, `**`), care primește doar `input`. Fără identificatori auorși decât `input`, fără obiecte globale (`Math`, `String`, …).
3. **Rezultat**: JSON-stringified, capat la ~8k chars.
4. Zero rețea, zero importuri, fără `eval`/`constructor`/`prototype`/`__proto__`.

JSON Schema: `{code: string, input?: object}`. Broască: smoke‑ul o expune ca orice tool.

**Limitare**: aceasta NU este izolare completă. Compatibilitatea/complexitatea snippeturilor = subsetul interpretorului; izolarea totală (graniță de proces, fără acces la bound resources) există doar pe Cloudflare real prin **Dynamic Workers API** (a se vedea `agent-execution.md` din knowledge‑base) — și în acel mod tot codul din acest worker e în siguranță până la saturația scripturilor. Local (`wrangler dev`) nu există Dynamic Workers, deci `run_code` rămâne singurul mod „execuție cod”, restricționat ca mai sus.

## 8. Durable execution + idempotență

- `POST /agent/:id/chat` citește header‑ul `Idempotency-Key` (per agent): există răspuns în tabelul `idempotency` → întoarce răspunsul stocat fără re‑procesare; altfel procesează, salvează `{reply, toolCalls}` și întoarce. Expirate (>10 min) sunt șterse la acces.
- Alarmă de întreținere: dacă `vars.AUTO_MAINTENANCE === "true"`, DO‑ul își setează o alarmă la fiecare oră (`setAlarm`); în `alarm()` compactează conversația: mesajele mai vechi de 24h sunt înlocuite de UN mesaj `system` `[Summary]\n<primul rând din fiecare mesaj vechi>` (deterministic, fără LLM), apoi reprogramează următoarea oră. Interfața cu promptul de sistem (identitatea agentului) e injectată la runtime, deci sumarul de întreținere nu înlocuiește promptul de bază.
- Concurrența DO e serializată per instanță, dar două cereri simultane cu aceeași cheie pot procesa ambele înainte ca prima să salveze — idempotența e robustă pentru retry‑uri seriale (cazul rețelei), nu pentru fan‑out paralel.

## 9. Crăpături de hardening

- Lungime maximă mesaj: 4096 chars → 400 `{error}` (mesaj gol → 400).
- Toate rutele întorc JSON `{error}` cu statusul corect (necunoscut → 404, rută greșită → 405, metodă RPC necunoscută → 400, excepții → 500).
- DO creat la cerere (agent „inexistent” funcționează); resuscitarea e transparentă.
- `AUTH_TOKEN` descris în §4.

## 10. Testare locală

```
npm install
npx wrangler dev --port 8787
npm run test:e2e          # smoke: trebuie toate PASS
```

Smoke (`scripts/smoke.mjs`, Node ≥ 22 cu WebSocket global): pornește `wrangler dev`, așteaptă `/health` (max 90s), testează health, `!tools`, `!add 1+2*3 = 7`, `!remember`→`!recall`, `run_code` (`input.n*2` cu `{n:21}` → 42), `status`, `rpc reset`, idempotență (două cereri cu aceeași `Idempotency-Key` → răspuns identic), round‑trip WebSocket, 404, și — dacă `SMOKE_AUTH_TOKEN` e setat — auth (401 fără bearer, 200 cu bearer, WS fără token respins). Port: `SMOKE_PORT` (default 8787). Oprește procesul la final, chiar și pe eroare; exit code 0 = toate PASS.

Verificări obligatorii înainte de raport: `npx tsc --noEmit`, `npx wrangler deploy --dry-run`, `node scripts/smoke.mjs`.

## 11. Limitări (v2)

- Workers AI/Vectorize necesită cont + credentiale (proxied de `wrangler dev` pe bindings remote); mock‑ul e implicit. Calea workersai nu e testată în CI/local (n‑avem token).
- Vectorize nu se poate exercita local („not supported”); indexul e partajat global între agenți (fără namespaces per agent) — recall‑ul vectorizat filtrat de prezența rândului în SQLite‑ul agentului.
- Streaming emulativ (răspuns întreg), nu token‑cu‑token.
- `run_code` = subset de expresii (interpreter propriu), NU izolare de proces; Dynamic Workers doar pe Cloudflare real.
- Idempotența: TTL fix 10 min; acoperă retry‑uri seriale, nu fan‑out paralel.

## 12. Roadmap

Realizat în v2: Workers AI real (flag + prompt de toolcall JSON), Vectorize (binding + fallback), `run_code` restricționat, durable + idempotență + alarm de întreținere, auth opțional, UI `/demo`, smoke e2e reproducibil.

Următor:
1. Migrare la pachetele oficiale `agents`/`@cloudflare/think` (păstrând interfețele).
2. Streaming cu tokeni reali (`@cloudflare/ai-chat` sau AI SDK `streamText`).
3. Izolare completă sandbox prin Dynamic Workers (doar remote/deploy).
4. Namespaces Vectorize per agent + indexare asincronă.
5. Integrare MCP server (Cloudflare MCP).
