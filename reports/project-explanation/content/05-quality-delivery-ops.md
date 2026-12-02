## 10. Testing

### 10.1 Test inventory (all executed on the development machine)
| Suite | Tool | Count | Notes |
|---|---|---|---|
| API | Vitest + Supertest on PostgreSQL | **76** tests in 6 files | capstone 12 · security/authorization 16 · jobs/workers 13 · analytics integration 8 (includes a **real FastAPI process**) · OpenAPI contract/drift 8 · incident regressions 19 |
| Analytics | pytest + HTTPX | **20** | known-value correctness, validation (422), antimeridian/pole, prefilter vs brute force |
| Web components | Vitest + React Testing Library | **8** | API client errors/refresh, validation, search states, confirmation dialog |
| End-to-end | Playwright (Chromium) | **2** | public search + route protection; full lifecycle: owner publishes → tenant registers/applies → duplicate refused → approve → sign (sandbox) → activate → pay deposit and rent → maintenance → worker notifications → analytics → cross-user 404 |
| API journey | Postman collection run by Newman | **42 requests, 61 assertions** | against a live API and FastAPI; 0 failed |
| Static | ESLint, `tsc`, ruff, `npm audit`, `pip-audit` | – | clean; one real advisory (zod) was found and fixed |

Evidence: `evidence/assessment-12-testing/`, `evidence/assessment-13-api-docs/newman-run.txt`, `evidence/assessment-01-frontend/e2e-run.txt`.

### 10.2 What each category proves
| Category | Examples |
|---|---|
| Unit / calculation | monthly due-date clamping; yield, arrears, occupancy known values; haversine reference distances |
| API / success + invalid input | validation errors with safe envelope; pagination; filters |
| Authorization / boundary | owner vs owner, broker outside assignment, tenant vs tenant, facility-manager scope, documents |
| Failure paths | analytics outage (503), retry exhaustion, hung upstream timeout, provider outage → dead job → admin retry, rolled-back change leaves no job |
| Integration | real FastAPI process; webhooks with valid/invalid HMAC |
| E2E | the whole rental journey in a real browser |
| Security | injection probe, token rotation/reuse, log hygiene (no tokens or document bytes), immediate revocation |
| Regression | incident tests INC-001…005 |
| Contract | route/spec drift (both directions), response schemas validated with Ajv, generated files up to date |

### 10.3 Concurrency testing
| Scenario | Result |
|---|---|
| Two competing leases activated simultaneously | exactly one `201`, one `409`; one active lease row |
| Four concurrent activations of the same lease | one `201`, others `200 replay`; 6 installments, not 24 |
| Three concurrent identical applications | one row |
| Five concurrent same-key applications | one row, one id |
| Concurrent identical payment requests (same key) | one payment, one replay |
| Five concurrent duplicate webhook deliveries | money applied exactly once |
| Three concurrent identical visit requests | one visit |
| Five workers draining 30 jobs | each claimed exactly once |
Raw output: `evidence/capstone/capstone-concurrency-tests.txt`.
**Limit:** the tests run on one machine with a connection pool of up to 20; no multi-node or long-duration soak test was performed.

### 10.4 Performance benchmarks
Measured on the development machine, not a production server: geospatial prefilter 205 ms → 20 ms (100 k points, ≈ 10×, identical results); occupancy over 500 units / 50,000 leases in 38 ms. There is **no load test** of the API and no measured claim about throughput.

---

## 11. Delivery: Docker, local setup, Git and CI/CD

### 11.1 Docker (written, validated statically, never run)
![Figure 11.1 — Compose topology](diagrams/topology.svg)

Three multi-stage images (API/worker/migrate/seed share one; web as a Next standalone server; analytics), non-root, read-only filesystems, `cap_drop: ALL`, health checks on every service, ordered start-up (`postgres → migrate → api/worker → web`), PostgreSQL on an `internal` network with **no published port**, persistent volumes, secrets via untracked env files with `${VAR:?}` guards, a dev override (sandbox + Swagger on, loopback ports), a production-like overlay (registry images, sandbox/Swagger off, Caddy HTTPS) and one-off `seed` and `backup` profiles.
**Verification status:** hadolint and the compose-spec schema pass. Docker is not installed on this machine, so no image was built and no container started. What the images execute — the compiled API (`node dist/server.js`), worker, migration runner and the Next standalone server — was run directly and answered correctly. Redis is deliberately absent.

### 11.2 Running without Docker (Windows local setup — verified)
Prerequisites: Node ≥ 22, Python ≥ 3.12, PostgreSQL ≥ 15 (`btree_gist`).
1. Create role and databases `propertysphere`, `propertysphere_test` (tests wipe the latter).
2. `cp .env.example .env` and fill `DATABASE_URL`, `TEST_DATABASE_URL`, `JWT_SECRET`, `WEBHOOK_SECRET`.
3. `npm install` → `npm run db:migrate` → `npm run db:seed`.
4. FastAPI: create a venv, `pip install -r requirements.txt`, `uvicorn app.main:app --port 8000`.
5. `npm run api:dev`, `npm run worker -w apps/property-api`, then `API_URL=http://localhost:4000 npm run build && npm start` in `apps/web`.
6. Tests: `npm run lint && npm run typecheck && npm run api:test && npm run web:test`; `pytest`; `npx playwright test`.
Demo logins (synthetic, password `Password123!`): `owner@`, `broker@`, `fm@`, `admin@`, `tenant@`, `prospect@` `demo.test`. This is the path used for every verification in this document.

### 11.3 Git collaboration
Governance is documented in `docs/git-governance.md`: branch naming, squash-merge with Conventional Commits, protection rules for `main` (reviews, required checks, linear history, no force-push), PR template (tests, server-side authorization, data integrity, docs regeneration, migration rules, no secrets, sandbox labelling), issue templates with severity, CODEOWNERS (placeholders), Dependabot, migration governance (append-only, expand/contract), semantic-version tags.
**Status:** the repository has 10 local commits (including the one that adds this document) and **no GitHub remote**, so branch protection (`scripts/apply-branch-protection.sh`), CODEOWNERS, reviews, release tags and issue tracking are **not applied**.

### 11.4 CI/CD
`ci.yml` (lint + typecheck, API tests on a PostgreSQL service with real FastAPI, analytics tests + benchmark artifact, web tests and build, Playwright E2E), `security.yml` (gitleaks, `npm audit`, `pip-audit`, CodeQL, weekly), `delivery.yml` (build each image → Trivy scan **before** push → push to GHCR → compose smoke test incl. the Postman journey → deploy to staging on `main`, to production on a `v*.*.*` tag behind manual approval; health-gated rollback in `scripts/deploy.sh`).
**Status:** validated with actionlint, the GitHub workflow schemas and shellcheck; every command they run was executed locally and passes. **They have never run on GitHub**, and staging/production deployment has never executed.

### 11.5 API documentation
OpenAPI 3.1 (`docs/api/openapi.json`, `/openapi.json`, Swagger UI at `/docs`) and a Postman collection with a **Journey (automated)** folder and a **Reference** folder. Guards: routes ↔ spec drift test in both directions (verified by deleting an entry), real responses validated against the schemas, generated files must be current, and the Postman journey replays the documented examples. Gaps: a few list-response schemas are loose; webhook `result` values are prose.

---

## 12. Operations: deployment, monitoring, backup and restore

### 12.1 Deployment — **not done**
No portal or service has been deployed. There is no live URL, DNS, HTTPS certificate, hosted private database, secure object storage, environment separation in a real environment, or domain/HTTPS evidence. The configuration for it exists (Caddy, production overlay, deploy script, CI jobs) and is described in `docs/deployment/docker-and-ci.md`, but none of it is proven. Assessment 14 is therefore **not completed**.

### 12.2 Monitoring
What exists: structured JSON logs with request ids; `/health` and `/ready` on API (with database and schema-invariant checks), worker and analytics; worker `/metrics` (processed/succeeded/retried/dead counters and queue depth); the audit log; the admin job screen; `/analytics/health`. What does not: metrics export (Prometheus), dashboards, alerting, uptime checks, log shipping, error tracking.

### 12.3 Backup and restore
A `backup` Compose profile produces a gzipped `pg_dump`, and a restore procedure is documented. **Neither has been executed**, so there is no backup/restore validation evidence, which the brief requires.

---

## 13. Incident simulations and root-cause analyses

Five production-style incidents were investigated end to end. The scenarios were written as tests of the **correct** behaviour and run against the code before any fix: **15 of 18 failed** (`evidence/assessment-15-incidents/before-fix.txt`); after the fixes all 19 pass (`after-fix.txt`). The three that already passed are reported as controls that held. Only INC-002(c) is an *injected* fault; everything else was found by probing the real code. No real users or traffic were involved.

| ID | Incident | Root cause | Fix (summary) | Regression tests |
|---|---|---|---|---|
| INC-001 | **Incorrect availability** — a leased unit still accepted visits and applications; competing applications stayed open | availability rule lived only inside the search SQL; activation did not reconcile the pipeline | shared availability predicates; `available` on detail; visits/applications refuse overlapping dates; activation auto-rejects overlapping applications and notifies | 3 |
| INC-002 | **Duplicate application** — retry after timeout got an ambiguous 409; double-click created 3 visits; *(injected)* a DB restored without the unique index silently allowed duplicates and `/ready` stayed green | no idempotent contract; no visit uniqueness; constraints never verified | `Idempotency-Key` on applications; `visits_open_uq`; `/ready` fails with `schema_drift`; dedupe tool (keeps earliest, audited, never deletes) | 4 |
| INC-003 | **Rent payment mismatch** (critical) — 99,999 accepted on a 1,500 installment; two payments credited 3,000; late provider confirmation dropped; partial deposit marked held | no "credited ≤ owed" invariant at creation or settlement; one `failed` status conflated expiry, provider failure and mismatch | row-locked creation checks; credit clamped with overpayment audit; `failure_reason` + late-settlement path; `applied_amount` ledger | 4 |
| INC-004 | **Document exposure** — document authorization held, but a live session could not be cut off | stateless JWT with role trusted from the token; no deactivate action | per-request account check (role from DB); admin deactivate/reactivate with refresh-token revocation | 5 |
| INC-005 | **Failed lease workflow** — declined signature was a dead end; a late "signed" overturned a decline; a lease whose term had ended could be activated; failures left no trail | one-way signature model; no date sanity at activation; failures not persisted | re-send creates a new attempt; events accepted only for the outstanding request; `lease_period_ended`; `lease.activation_rejected` audit | 3 |

Each report (`docs/incidents/INC-00x-*.md`) contains the reproduction output, database snapshots, investigation queries, root cause, fix, regression tests, prevention and a recovery runbook. Examples of observed output: `pay 99999 on a 1500 installment -> 201 ACCEPTED` (before) vs `409 exceeds_outstanding` (after); `activate past-term lease -> 201 active` vs `409 lease_period_ended`; `/ready -> 503 {"status":"schema_drift","missing":["applications_open_uq"]}`.

**Systemic lessons:** keep each business rule in one place; make client retries idempotent; detect constraint drift; bound money at both ends and reconcile; make authentication revocable; give every workflow state an exit and reject out-of-order events by state.
