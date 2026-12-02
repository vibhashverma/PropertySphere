## 4. Architecture

### 4.1 Architecture diagram
![Figure 4.1 — System architecture](diagrams/architecture.svg)

The browser only talks to the Next.js server. Next.js proxies `/api/v1/*` to the Express API, so there is no CORS surface and the API never has to be public. Express is the **only** service that writes business data. The FastAPI service is a stateless calculator; the worker is a second process that shares the API's code and database layer.

### 4.2 Service boundaries and data ownership
| Data / responsibility | Owner | Notes |
|---|---|---|
| All business entities (users, properties, units, listings, applications, leases, rent, payments, maintenance, documents metadata) | **Express API → PostgreSQL** | single system of record |
| Authorization, state machines, transactions, idempotency | Express API | never delegated to the UI or to FastAPI |
| Computed analytics, distances, area statistics | FastAPI | receives rows from Express, returns results, stores nothing |
| Background execution (notifications, sweeps, reminders, reconciliation) | Worker | reads/writes through the same tables, claims jobs with `FOR UPDATE SKIP LOCKED` |
| Document bytes | Storage adapter (local disk) | access only via authorized API routes |
| Payments / e-signature / email | **Simulated** adapters + signed webhooks | real verification logic, no real provider |

Authoritative business data is **not duplicated** across services: FastAPI receives a snapshot per call and discards it.

### 4.3 Request lifecycle (browser → database → browser)
![Figure 4.2 — Lease activation, end to end](diagrams/dataflow.svg)

Every request gets an `x-request-id` (echoed in the response, logged, and stored in `audit_logs`). `authenticate` verifies the JWT **and** loads the account from the database; `requireManage` / `propertyAccess` check the ownership or assignment relationship; state-changing operations run in a transaction.

### 4.4 Technology stack and reasons
| Choice | Why |
|---|---|
| Next.js App Router + TypeScript + Tailwind | required by the brief; typed UI; server proxy removes CORS |
| TanStack Query + zod | cache/refetch/mutations with loading and error states; schema validation for forms (the server re-validates everything) |
| Express + `pg` (hand-written SQL) + zod | the domain depends on row locks, `ON CONFLICT`, range types and an exclusion constraint — raw SQL keeps those explicit and reviewable. An ORM would hide exactly the parts that matter most |
| PostgreSQL 18 | transactions, `btree_gist` exclusion constraints, partial unique indexes, `SKIP LOCKED` |
| FastAPI + Pydantic | strict typed validation, automatic OpenAPI, easy decimal handling |
| PostgreSQL-backed queue instead of Redis/BullMQ | Redis was not available on the dev machine; the queue gets transactional enqueue (outbox) for free. Trade-off documented in DECISIONS.md |
| Vitest, Supertest, pytest, Playwright, Newman | unit/API/E2E/contract coverage |
| Docker, Compose, Caddy, GitHub Actions | containerisation, HTTPS reverse proxy, CI/CD (written, not yet run) |

### 4.5 Project structure
```
propertysphere/
├─ apps/
│  ├─ web/                  Next.js UI (+ Vitest tests, Playwright E2E)
│  ├─ property-api/         Express API, worker, migrations runner, seed, OpenAPI generator, tests
│  │   └─ src/{modules,lib,jobs,db,docs}
│  └─ property-analytics/   FastAPI service (+ pytest, benchmark)
├─ database/migrations/     001_init · 002_jobs_notifications · 003_incident_hardening
├─ docker/                  3 Dockerfiles + Caddyfile      docker-compose*.yml
├─ .github/                 workflows (ci, security, delivery), templates, CODEOWNERS, Dependabot
├─ docs/                    api/ · deployment/ · incidents/ · git-governance.md
├─ evidence/                real test output, screenshots, run logs per assessment
├─ reports/                 this document and its build pipeline
└─ DECISIONS.md · PROJECT_STATUS.md · README.md
```
Deviation from the planned layout: the worker lives inside `apps/property-api` (shared domain code), and `packages/` and `simulator/` were not created. Reasons are in DECISIONS.md.

---

## 5. Database design

### 5.1 Entity-relationship diagram
![Figure 5.1 — ER diagram (generated from the live schema)](diagrams/er.svg)

### 5.2 Design principles
- **Constraints carry the invariants.** The application is allowed to be wrong; the database is not.
- **Explicit history.** `application_history`, `lease_history`, `listing_history`, `maintenance_history` store actor, previous and new state, reason and time.
- **Money is `numeric(12,2)`** and travels as an exact string everywhere (API, UI, analytics).
- **Dates are `date`**, returned as `YYYY-MM-DD` strings (no timezone drift).

### 5.3 Constraints that matter most
| Invariant | Mechanism |
|---|---|
| No overlapping **active** leases on a unit | `EXCLUDE USING gist (unit_id WITH =, daterange(start_date,end_date,'[]') WITH &&) WHERE (status='active')` |
| One lease per application | `UNIQUE (application_id)` |
| One open application per applicant per unit | partial unique index `applications_open_uq` |
| Idempotent application submission | partial unique `(applicant_id, idempotency_key)` |
| One published listing per unit | partial unique `listings_one_published_per_unit` |
| No duplicate open visit requests | partial unique `visits_open_uq` |
| One payment per idempotency key per user | `UNIQUE (created_by, idempotency_key)` |
| One rent installment per lease and due date | `UNIQUE (lease_id, due_date)` |
| Webhook de-duplication | primary key `(provider, event_id)` |
| Idempotent job enqueue / notification delivery | `UNIQUE dedupe_key` |
| Valid dates, amounts, statuses | `CHECK` constraints on every enumerated column and range |

`GET /ready` verifies that the safety indexes above still exist and returns `503 schema_drift` otherwise (see INC-002).

### 5.4 Migration plan and governance
| Migration | Content |
|---|---|
| `001_init.sql` | users, tokens, properties, units, listings, inquiries, visits, applications, leases (+exclusion constraint), rent, deposits, payments, webhooks, maintenance, documents, audit |
| `002_jobs_notifications.sql` | job queue, notifications |
| `003_incident_hardening.sql` | application idempotency key, open-visit uniqueness, `payments.applied_amount` / `failure_reason`, `leases.signature_attempt` |

Rules (docs/git-governance.md): numbered and append-only, each file in one transaction, expand/contract so a rollback of the application stays safe, DB-owner review for migration PRs, constraints protecting invariants never dropped without a recorded decision. Seed data (`npm run db:seed`) creates six synthetic demo accounts and sample properties.

### 5.5 Concurrency-control decisions
| Situation | Decision |
|---|---|
| Two activations for one unit | `SELECT … FOR UPDATE` on the unit row serializes them; the loser re-checks overlap; the exclusion constraint is the backstop |
| Concurrent payments for one installment | the installment row is locked while the outstanding balance is computed |
| Duplicate webhook deliveries | insert into `webhook_events` first; only the first delivery proceeds |
| Several workers | `FOR UPDATE SKIP LOCKED` claim; no job is processed twice |
| Retried requests | idempotency keys (payments, applications) and natural keys (lease per application, schedule per due date) |

### 5.6 Data dictionary
The full data dictionary (all tables, columns, types, keys and constraints) is generated from the live schema and printed in **Appendix A**.
