# agent-cf

Agent conversațional serverless pe Cloudflare Workers + Durable Objects (SQLite) cu memorie semantică (Vectorize) comutabilă, tools, execuție `run_code` restricționată, idempotență, auth opțional și demo WebSocket.

## Cerințe

- Node ≥ 22 (smoke-ul folosește WebSocket global)
- `npm install` în folderul proiectului

## Rulare locală (mock, offline)

```bash
npm run dev            # wrangler dev --port 8787
```

Testează manual:

```bash
curl -s -X POST localhost:8787/agent/demo/chat -H 'content-type: application/json' \
  -d '{"message":"!tools"}'
curl -s -X POST localhost:8787/agent/demo/chat -H 'content-type: application/json' \
  -d '{"message":"!add 1+2*3"}'
```

UI demo (WebSocket): deschide `http://localhost:8787/demo`.

## Teste

```bash
npm test                # rulează unit tests + e2e smoke tests
npm run test:unit       # rulează suita de teste unitare (50 checks: runtime, tools, provider, securitate)
npm run test:e2e        # node scripts/smoke.mjs — pornește wrangler dev, rulează toate check-urile e2e, îl oprește
```

Opțiuni e2e: `SMOKE_PORT` (default 8787), `SMOKE_AUTH_TOKEN` (activează și verifică flow-ul complet de auth). Fără token toate testele trebuie să iasă PASS; exit 0.

## Comutare la Workers AI real

Calea reală folosește binding‑ul `AI` + `vars.MODEL_PROVIDER = "workersai"` (model din `vars.LLM_MODEL`, default `@cf/meta/llama-3.1-8b-instruct`). Pentru local:

1. Autentifică wrangler — ori `wrangler login`, ori pune în `.dev.vars` (vezi `.dev.vars.example`):
   ```
   CLOUDFLARE_API_TOKEN=<token>
   # sau, per necesitățile wrangler 4:
   # WAI_ACCOUNT_ID=<account_id>
   # WAI_API_TOKEN=<api_token>
   ```
   `.dev.vars` e git-ignored; NU se comite token-ul.
2. Setează providerul real în `vars` (callback):
   ```bash
   npx wrangler dev --var MODEL_PROVIDER:workersai
   ```

Calea workersai nu e testată în smoke (necesită token real).

## Vectorize (memorie semantică reală)

Binding deja în `wrangler.jsonc`:
```jsonc
"vectorize": [{ "binding": "VECTORIZE", "index_name": "agent-memory-index" }]
```
Execuția necesită **remote/deploy** (local: „not supported”): indexul se creează în contul Cloudflare (dimensiuni 384 pentru `@cf/baai/bge-base-en-v1.5`), apoi `npx wrangler deploy` (sau `wrangler dev --remote`). Codul funcționează și fără binding — fallback la FTS5 + dice.

## Config vars (wrangler.jsonc / .dev.vars)

| Var | Default | Efect |
|---|---|---|
| `MODEL_PROVIDER` | `"mock"` | `"workersai"` = cale reală AI |
| `LLM_MODEL` | `@cf/meta/llama-3.1-8b-instruct` | model Workers AI |
| `SERVER_NAME` | `localhost:8787` | numele expus în răspunsurile mock |
| `AUTH_TOKEN` | `""` | nevid = Bearer auth pe `/agent/*` (POST + WS) |
| `AUTO_MAINTENANCE` | `"false"` | `"true"` = alarmă orară de compactare conversație (>24h → un mesaj `[Summary]`) |

## Structură pe scurt

- `src/index.ts` — worker entry: rute, CORS, auth, forward către DO, `/demo`, `/health`
- `src/agent.ts` — Durable Object `Agent`: chat/RPC/WS, idempotență, alarme
- `src/harness.ts` — bucla agentică + `MessageStore` (SQLite, compactare)
- `src/providers.ts` — `MockProvider` + `WorkersAIProvider` (JSON toolcall)
- `src/tools.ts` — unelte (`get_time`, `calculate`, `store_memory`, `recall_memory`, `echo`, `run_code`)
- `src/runtime.ts` — interpreterul restricționat pentru `run_code` (fallback la `new Function`)
- `src/memory.ts` — `MemoryManager`: FTS5 + Fallback local, integrare Vectorize opțională
- `src/ui.ts` — pagina demo (HTML vanilla, servită ca string)
- `scripts/smoke.mjs` — test e2e reproducibil

Detalii de design: `ARCHITECTURE.md`. Limitare de securitate: `run_code` NU este izolare completă — vezi §7 din ARCHITECTURE.md (Dynamic Workers doar pe Cloudflare real).
