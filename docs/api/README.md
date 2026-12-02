# API documentation (Assessment 13)

| File | What |
|---|---|
| `openapi.json` | OpenAPI 3.1 — 63 operations over 56 paths (generated; do not hand-edit) |
| `PropertySphere.postman_collection.json` | Postman v2.1: **Journey (automated)** (41 scripted requests, 59 assertions) + **Reference** (one example per endpoint) |

Live: `GET /openapi.json`, Swagger UI at `/docs` (set `DOCS_ENABLED=false` in production if you do not want it public).

## Regenerate
`npm run docs:generate -w apps/property-api` (source of truth: `apps/property-api/src/docs/openapi.ts`).

## Why this matches the implementation (guards, all in `test/openapi.test.ts`)
1. **Route drift**: routes are enumerated from the live Express app and compared both ways with the spec; adding/removing an endpoint without documenting it fails the test (verified by deliberately deleting one entry).
2. **Schema contract**: real responses from ~25 endpoints are validated against the documented JSON Schemas (Ajv, 2020-12); error envelopes too.
3. **Freshness**: the committed JSON files must equal what the generator produces.
4. **Examples really work**: the Postman journey replays the documented examples against a live API.

## Run the Postman journey
```
npm run db:migrate && npm run db:seed
npm run api:dev        # (optional) start FastAPI for step 39:  cd apps/property-analytics && .venv\Scripts\python -m uvicorn app.main:app --port 8000
npx newman run docs/api/PropertySphere.postman_collection.json --folder "Journey (automated)" \
  --env-var rootUrl=http://localhost:4000 --env-var baseUrl=http://localhost:4000/api/v1 --env-var webhookSecret=<WEBHOOK_SECRET from your .env>
```
Webhook requests are HMAC-signed by a pre-request script. `webhookSecret` is intentionally blank in the collection. Step 39 accepts 200 or a safe 503 so the journey also passes when FastAPI is down.
Last recorded run: `evidence/assessment-13-api-docs/newman-run.txt` (41 requests, 59 assertions, 0 failed).

## Conventions
Errors `{error:{code,message,details?,requestId}}` + `x-request-id` header; money = decimal strings; pagination `page`/`pageSize` (≤100); state-machine violations → 409; no-access → 404 (no existence leak); mutations that can be retried are idempotent (`Idempotency-Key` on payments, natural keys elsewhere).
Integrations (payments, e-signature, email) are **sandbox simulations**; `/sandbox/*` exists only when `SANDBOX_ENABLED=true`.

## Known gaps in the docs
Response schemas for a few list endpoints (users, audit, history) are intentionally loose; webhook `result` values are described in prose, not as an enum.
