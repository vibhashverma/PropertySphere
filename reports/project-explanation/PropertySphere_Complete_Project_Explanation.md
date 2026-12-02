## 1. Executive summary

**PropertySphere** is a property listings, rental-lifecycle and facility-management platform built for the Project 13 assessment. Property owners, brokers, prospective and active tenants, facility managers and administrators work in one system: listings and search, inquiries and site visits, rental applications and approval, lease preparation / e-signature / activation, rent schedules, payments and deposits, maintenance and work orders, documents, notifications and analytics.

### What exists today
The system is a working, tested, multi-service application:

| Layer | What it is | Verified by |
|---|---|---|
| Web UI | Next.js (App Router) + TypeScript + Tailwind + TanStack Query; owner, broker, tenant, facility-manager and admin screens on the real API | 8 component tests, 2 Playwright E2E tests (full lease lifecycle in a real browser) |
| Business API | Node 22 + Express; 65 documented operations; JWT auth with refresh rotation; server-side authorization on every sensitive route | 76 API tests on PostgreSQL |
| Analytics service | Python + FastAPI + Pydantic; occupancy, rental yield, arrears, maintenance cost, valuation *estimate*, geospatial search | 20 pytest tests, benchmark |
| Database | PostgreSQL, 3 migrations, 26 tables (incl. migration ledger), GiST exclusion constraint that makes overlapping active leases impossible | schema tests, concurrency tests |
| Workers | PostgreSQL-backed job queue; notifications, lease expiry sweep, rent reminders, payment reconciliation; retry / backoff / dead-letter / admin recovery | 13 tests + live process run |
| Docs | OpenAPI 3.1 + Swagger UI + Postman collection guarded by drift tests | Newman: 42 requests, 61 assertions, 0 failed |

### What does **not** exist (stated up front)
- **No deployment.** Nothing has been deployed to a server; there is no live URL, HTTPS certificate, production monitoring, or backup/restore evidence.
- **Docker and GitHub Actions were written but never run.** Docker is not installed on the development machine and the repository has no GitHub remote. They were validated statically (hadolint, compose-spec schema, actionlint, shellcheck) and everything they would execute was run locally.
- **The demo video is short and caption-only**: a 5 min 52 s recording of the real running stack with on-screen captions and no voice-over (the brief's target is 8–15 minutes). It shows no Docker or CI run, because none happened.
- **Integrations are sandbox simulations**: payments, e-signature and email are simulated (webhook verification, idempotency and reconciliation are real; no provider exists). Documents use a local-disk adapter. There is no map-tile provider.
- **Redis is not used**; jobs run on PostgreSQL.

### The most important engineering result
The capstone rule — *a unit can never have overlapping active leases, and an application is never a tenancy until approval and contract steps are complete* — is enforced three times: in the activation transaction (row locks and explicit checks), by a PostgreSQL exclusion constraint that holds even if application code is bypassed, and by detection of constraint drift on every readiness probe. Concurrency tests prove that two simultaneous activations produce exactly one winner and that retried or duplicated requests create no duplicate leases.

---

## 2. Problem statement and business objectives

### 2.1 Problem statement
Renting a property involves many parties and many handoffs. Without a single system of record, owners lose track of who applied, which unit is actually available, what rent is overdue and which repair is assigned to whom; tenants cannot see their lease, rent or request status; and the cost of mistakes is high: a double-let unit, a payment credited twice, a document seen by the wrong person.

### 2.2 Business objectives
1. **Fill units faster** — searchable listings with accurate availability, inquiries and visit scheduling.
2. **Decide with confidence** — a reviewable application workflow with an audit trail.
3. **Never double-let a unit** — enforce the lease-overlap invariant at the database.
4. **Collect rent reliably** — schedules, payment tracking, arrears, reminders, reconciliation.
5. **Run the building** — maintenance requests, assignment, work resolution, cost tracking.
6. **Protect people's data** — least-privilege access, ownership/lease relationship checks, audited documents.
7. **Understand performance** — occupancy, yield, arrears, maintenance cost and clearly-labelled valuation estimates.

### 2.3 Real-estate domain overview
| Concept | Meaning in this system |
|---|---|
| Property | A building or site with one owner and an address (optionally coordinates) |
| Unit | A rentable space in a property (apartment, suite) |
| Listing | The marketing record for a unit: rent, deposit, availability date; `draft → published → closed` |
| Inquiry / visit | A prospect's question / requested site visit |
| Application | A request to rent a unit for a period; **not** a reservation |
| Lease | The contract: `draft → pending_signature → active → expired/terminated` |
| Rent schedule | Monthly installments generated when a lease is activated |
| Deposit | Security deposit held for a lease |
| Maintenance request / work order | A tenant-reported problem assigned to a facility manager and tracked to resolution |

Two domain rules shape the whole design: **availability is derived from active leases**, and **tenancy exists only after approval + signed contract + activation**.

---

## 3. Users and requirements

### 3.1 User roles
| Role | Can do (enforced server-side) |
|---|---|
| Property owner | Create/manage owned properties and units, listings, review applications, prepare/activate/renew/terminate leases, see rent/deposits/maintenance and analytics for owned properties, assign brokers and facility managers |
| Broker | The same management actions, limited to **assigned** properties |
| Prospective tenant | Search, inquire, book visits, apply, upload application documents, track status |
| Active tenant | See own lease, rent schedule, deposit, payments; pay (sandbox); submit/track maintenance; download authorized documents |
| Facility manager | See maintenance for **assigned** properties, start/resolve work, record cost; never sees applications, leases or financial analytics |
| Administrator | Create staff accounts, deactivate/reactivate users, audit log, background-job recovery |

In the data model "prospective" and "active" tenant are one `tenant` role; the distinction is derived from whether the user has an active lease.

### 3.2 Functional requirements (traceable to the brief)
Authentication & user management · properties · units · ownership & assignment · listings & history · search with filters, sorting, pagination and radius search · property detail · inquiries · site visits · applications · review / approval / rejection · lease preparation, e-signature (sandbox), activation, renewal, termination · rent schedules, overdue tracking and arrears · deposits · payments with idempotency and reconciliation · maintenance requests, assignment, work resolution, cost · documents with authorized access · analytics · geospatial search · notifications · audit history · admin screens.

### 3.3 Non-functional requirements and how they are met
| Requirement | Implementation |
|---|---|
| Security | Server-side authorization on every sensitive endpoint; ownership/lease relationship checks; account state re-checked per request; HMAC-verified webhooks; secrets only in untracked env files; helmet; safe error envelope |
| Reliability | Timeouts + bounded retry for the analytics call; idempotent payments/applications/webhooks/jobs; transactional outbox; crash recovery for jobs |
| Performance | Pagination; partial/GiST indexes; bounding-box prefilter for geo search (10× faster than brute force on 100 k points) |
| Accessibility & usability | Labelled controls, visible validation (`aria-invalid`, `role=alert`), skip link, keyboard-operable dialogs, loading / empty / error states |
| Maintainability | Modular code, typed contracts, ESLint/ruff, numbered append-only migrations, documented configuration |
| Observability | JSON logs with request ids, `/health` `/ready` on API/worker/analytics, worker `/metrics`, audit log |
| Data integrity | Constraints, transactions, explicit state machines, history tables, reconciliation |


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


## 6. The rental domain in detail

### 6.1 Property management, ownership and units
Owners create properties (`POST /properties`) and units (`POST /properties/{id}/units`). **Ownership is relational**: `properties.owner_id`, plus assignment tables `property_brokers` and `property_facility_managers`. Every property-scoped route resolves the caller's relationship through one function, `propertyAccess()` (`src/lib/auth.ts`), which returns `owner | broker | facility | admin | null`. A `null` becomes **404**, not 403, so existence is not leaked. Owners assign brokers and facility managers (`POST /properties/{id}/brokers`, `…/facility-managers`); users cannot self-assign.
*Not implemented:* ownership transfer, multiple owners per property, vendor records, a separate work-order table (see 6.12).

### 6.2 Listings
A listing belongs to a unit and moves `draft → published → closed` (`POST /listings/{id}/status`); every change writes `listing_history` including the rent at the time. A partial unique index allows only one published listing per unit. Managers see all statuses (`GET /manage/listings`); the public sees only published listings.

### 6.3 Property search, filters and location search
`GET /listings` is public and returns only listings that are `published` **and** whose unit has no active lease extending past the listing's available date. Filters: keyword, city, type, min/max rent, minimum bedrooms/bathrooms, amenities (all required), sort (newest, rent, distance), pagination (≤ 100 per page) and **radius search** around a latitude/longitude. Radius search uses the haversine formula in SQL — a spherical-Earth approximation (≈ 0.3–0.5 % error), documented rather than claimed as exact. Inputs are validated by zod and passed as bound parameters (an SQL-injection probe is part of the test suite).

### 6.4 Inquiries and site visits
Anyone can send an inquiry about a published listing (`POST /listings/{id}/inquiries`); a valid token attaches the tenant. Managers list inquiries on their properties. Tenants request visits (`POST /listings/{id}/visits`, future time only); managers confirm/complete/cancel, tenants may cancel their own (`visits` state machine). Identical open requests are unique (a double-click creates one visit), and a leased unit refuses new visits.
*Limitations:* inquiries have no reply thread or status-update endpoint; there is no visit assignment to a specific agent.

### 6.5 Rental applications, review, approval and rejection
![Figure 6.1 — Application state machine](diagrams/fsm_application.svg)

`POST /applications` records a request to rent a unit for a period. It **does not reserve the unit**. Rules: published listing required; the requested period must not overlap an active lease (`unit_not_available`); one open application per applicant and unit (`duplicate_application`); optional `Idempotency-Key` makes retries return the original. Managers move applications `submitted → under_review → approved | rejected`; rejection requires a reason; every transition is stored with actor and time and queues a notification. Tenants can withdraw. When a lease is activated, overlapping open applications are rejected automatically (INC-001).

### 6.6 Lease lifecycle
![Figure 6.2 — Lease state machine](diagrams/fsm_lease.svg)
![Figure 6.3 — E-signature request (sandbox)](diagrams/fsm_signature.svg)

1. **Prepare** (`POST /leases`): only from an *approved* application; idempotent per application; copies rent/deposit from the listing. A draft is not a tenancy.
2. **Send for signature**: sandbox e-signature (`signature_status: sent`). Re-sending after a decline starts a new attempt.
3. **Sign**: a signed webhook (HMAC-verified, de-duplicated by event id) marks the contract signed. Signatures here are simulated and **not legally binding**.
4. **Activate**: see 6.8. Creates the rent schedule and the deposit record.
5. **Renew** (`POST /leases/{id}/renew`): creates a new draft starting the day after the current end; it must be signed and activated like any lease; idempotent.
6. **Expire / terminate**: an hourly sweep expires ended leases; managers can terminate with a reason. Every change writes `lease_history`.

### 6.7 Lease activation (the transaction)
`POST /leases/{id}/activate` (`src/modules/leasing.ts`, handler at line 257) runs in one transaction:

1. authorize the caller against the unit's property;
2. `SELECT … FOR UPDATE` on the **unit** row (serializes activations per unit) then on the lease;
3. if already `active` → return the existing lease (`200`, `replay:true`) — safe retry;
4. require `pending_signature` + `signature_status = signed` (`contract_incomplete`);
5. require the application to be `approved` (`application_not_approved`) — renewals are exempt;
6. refuse leases whose term already ended (`lease_period_ended`);
7. check for an overlapping active lease (`lease_overlap`);
8. set `active`, generate monthly installments (clamping month-end days), create the deposit record;
9. reject competing open applications for the overlapping period and queue notifications (outbox);
10. commit. If anything fails the transaction rolls back and the rejection is audited as `lease.activation_rejected`.

### 6.8 Overlapping-lease prevention (capstone)
Three independent layers:

| Layer | What it does |
|---|---|
| Explicit check inside the locked transaction | returns the precise business error `lease_overlap` |
| `leases_no_overlap_active` exclusion constraint | rejects overlapping active ranges even if the code path is bypassed (tested with a raw SQL insert) |
| `/ready` invariant check | fails closed if the constraint is ever missing (restore/migration drift) |

Ranges are **inclusive** (`'[]'`), so a lease ending 30 June blocks one starting 30 June but not 1 July. Tests (`test/capstone.test.ts`, evidence `evidence/capstone/`) cover: simultaneous activations of competing leases (exactly one 201), retried activation (one lease, one schedule), boundary dates, adjacent leases, renewal boundaries, expiry sweep, unapproved application, incomplete contract, failed activation leaving no rows, and the DB constraint alone.

### 6.9 Rent schedules, overdue tracking and arrears
Activation inserts one installment per month between start and end (`UNIQUE (lease_id, due_date)`; the due day clamps to month end, e.g. 31 Jan → 28 Feb). The hourly `lease.sweep` job marks unpaid installments past their due date as `overdue` and expires ended leases (idempotent). The daily `rent.reminders` job notifies tenants about installments due within three days (one reminder per installment). Arrears and aging buckets are computed by the analytics service from the stored installments.

### 6.10 Payments, deposits and reconciliation
Payments use a **sandbox provider**: `POST /payments` (requires `Idempotency-Key`) creates a pending payment; the provider's signed webhook `POST /webhooks/payments` settles it.

- *Creation* (row-locked): refuses already-paid installments, amounts above what is still payable (counting payments in progress), and partial deposits. Replays return the original.
- *Settlement*: HMAC verified; event id de-duplicated; wrong amount → `mismatch` (not applied, audited); credit is clamped to what is owed, any excess audited as `payment.overpayment`; a late success for a payment the reconciler expired is applied and audited (`applied_late`).
- *Reconciliation job*: expires stale pending payments and **flags** (never auto-edits) installments whose `paid_amount` differs from the sum of `applied_amount`.
Deposits are paid in full once and move `pending → held`; refunds are not implemented.

![Figure 6.4 — Payment state machine](diagrams/fsm_payment.svg)

### 6.11 Documents
`POST /documents` (base64, ≤ ~5 MB) stores bytes under a server-generated key via a **local-disk adapter** and a metadata row; `GET /documents/{id}/download` serves `attachment` + `nosniff`. Access rule per entity: applications — the applicant and the property's managers; leases — the tenant and managers; maintenance — the tenant, managers and the property's facility managers (never applications or leases). Denied and permitted downloads are audited with actor and request id. *Not implemented:* object storage with signed URLs, virus scanning, content-type validation, a documents UI.

### 6.12 Maintenance management, facility management and work orders
![Figure 6.5 — Maintenance state machine](diagrams/fsm_maintenance.svg)

Tenants with an **active lease** submit requests (category, priority, description); the unit is derived from the lease, not supplied by the client. Property managers assign a request to a facility manager **of that property**; the assigned facility manager (or a manager) starts work and resolves it with resolution notes and cost; the tenant may close a resolved request. History rows record every step; the tenant is notified. A "work order" is this assigned request with its status, resolution and cost — there is no separate work-order table or vendor management.

---

## 7. Location, maps and analytics

### 7.1 Maps integration
**Not integrated.** There is no map-tile provider. The UI shows a simple SVG plot of result coordinates ("relative location plot, not a tile map") and the listing page shows coordinates. Choosing and integrating a provider (and its API key handling) is future work.

### 7.2 Geospatial search (FastAPI + SQL)
- SQL search in Express (radius + filters) powers the public UI.
- The FastAPI service offers `POST /v1/geo/nearby` (radius, rent/bedroom/type filters, sorted), `/v1/geo/distance` and `/v1/geo/area-stats` (grid cells with count, centroid, average/min/max rent). Express calls `area-stats` for the "market rent by area" table.
- **Approach:** haversine on a spherical Earth (R = 6371.0088 km, ≈ 0.3–0.5 % error) with a bounding-box prefilter that handles poles and the antimeridian; a test proves the prefilter never drops a true match against a brute-force scan. PostGIS was not used; this is a documented approximation.
- **Benchmark** (measured, `evidence/assessment-06-geospatial/benchmark.txt`): 100,000 points, 300 km radius — brute force 205 ms vs 20 ms with prefilter (≈ 10×), identical result sets.

### 7.3 Analytics and valuation assumptions
`GET /analytics/properties/{id}/summary` authorizes the caller, reads rows from PostgreSQL and delegates the arithmetic to FastAPI (3 s timeout, 2 retries on network/5xx — safe because calls are pure; 4xx is never retried; outage → generic 503). All money is `Decimal` and travels as strings.

| Indicator | Definition / assumption |
|---|---|
| Occupancy | occupied unit-days ÷ available unit-days over the period; leases are clipped to the period; overlapping leases on one unit are merged so no day counts twice |
| Rental yield | gross = annual rent ÷ property value; net = (annual rent − operating costs) ÷ value; annual rent = monthly rent × 12 × (1 − vacancy) |
| Arrears | unpaid part of installments due before the "as of" date, bucketed 1–30 / 31–60 / 61–90 / 90+ days |
| Maintenance cost | totals by category and unit over the period (costed requests only) |
| Valuation | **estimate only** — income approach: NOI ÷ cap rate (defaults: 5 % vacancy, 6 % cap rate); every response carries a disclaimer; it is not a professional appraisal |

If annual operating costs are not supplied they default to the maintenance recorded in the period (not annualised). Rental yield requires a property value from the user. Correctness is tested with known values (e.g. 1,500/month on 300,000 with 5 % vacancy → gross yield 5.70 %); 20 pytest tests cover occupancy overlap merging, arrears aging, antimeridian/pole handling and 422 validation errors.

![Figure 7.1 — Property analytics screen (real data through Express → FastAPI)](../../evidence/assessment-01-frontend/screenshots/property-analytics.png)


## 8. Security and authorization

### 8.1 Authentication
- Passwords hashed with bcrypt; login runs a dummy comparison for unknown emails (no user-enumeration timing signal); public registration can only create tenant / owner / broker accounts.
- **JWT access token (15 min)** + **opaque refresh token (14 days)**. Refresh tokens are stored hashed, **rotated on every use**, and reuse of a revoked token revokes all of that user's sessions (`token_reuse`). Logout revokes the presented token.
- **Immediate revocation:** `authenticate` verifies the JWT and then loads the account from the database on every request. A deactivated account gets `401 account_disabled` at once and a changed role takes effect at once (INC-004). Cost: one primary-key lookup per request.

### 8.2 Role-based access control and permission matrix
Roles are a fixed column on `users` (there is no roles/permissions table; the matrix is code). Enforcement happens in two steps: `requireRole(...)` for coarse role, then a **resource-level relationship check**.

| Resource / action | Owner | Broker | Tenant | Facility mgr | Admin |
|---|---|---|---|---|---|
| Create property | own | – | – | – | any (with ownerId) |
| View/manage property, units, listings | owned | assigned | – | view assigned (no manage) | all |
| Applications on a property | owned | assigned | own only | **never** | all |
| Leases, rent, payments, deposits | owned | assigned | own only | **never** | all |
| Maintenance requests | owned | assigned | own only | assigned property | all |
| Documents | by entity rule (6.11) | by entity rule | own entities | maintenance only | all |
| Analytics | owned | assigned | – | **never** | all |
| Users / audit / jobs | – | – | – | – | yes |

### 8.3 Ownership and lease-relationship checks
Every sensitive route resolves the relationship from the database, never from the request: property access through `propertyAccess`, unit-level management through `requireManage(db, user, unitId)`, tenant data through `lease.tenant_id = user.id`. **No access → 404** (the same response as "does not exist").

### 8.4 Tenant permissions
A tenant can read only their own applications, leases, rent schedule, deposit, payments, maintenance and the documents attached to those; can submit maintenance only with an active lease; can pay only on their own active lease; can withdraw but not approve their own application; and cannot manage leases. Tested: tenant A cannot read tenant B's lease, rent schedule, payments or deposit, or withdraw B's application.

### 8.5 Secure document access
Documents are never reachable by URL; they pass through the authorized route, are served as `attachment` with `nosniff`, have server-generated storage keys (no path traversal) and every download and denial is audited. Tests cover stranger, unrelated owner, facility manager (denied for application documents) and the owner/tenant (allowed). INC-004 records what was probed.

### 8.6 Webhook and input security
Webhooks require `x-signature` = HMAC-SHA256 of the **raw body** with `WEBHOOK_SECRET` (constant-time comparison); events are de-duplicated; amounts are reconciled. All input is validated server-side (zod / Pydantic); errors use one safe envelope with a request id and never include stack traces; helmet sets standard headers; SQL is parameterised.

### 8.7 Audit history
`audit_logs` records who did what with the request id: `property.create`, `unit.create`, `application.*`, `lease.create|activate|activation_rejected|renew|terminate`, `document.upload|download|denied`, `payment.mismatch|overpayment|late_settlement|expired|reconcile_mismatch`, `user.create|deactivate|reactivate`, `job.retry`. State-machine tables add per-entity history. Admins can read the log in the UI.

### 8.8 Security summary and honest gaps
Verified by tests: cross-user and cross-role access (owner vs owner, broker outside assignment, tenant vs tenant, facility manager scope, documents), token rotation/reuse, webhook signature, idempotency, injection probe, safe errors, log hygiene.
**Gaps:** no rate limiting or login lockout; tokens are kept in `localStorage` in the browser (XSS-exposed; httpOnly cookies are stronger); no CSRF concern today because auth is a bearer header; no MFA; no virus scanning of uploads; CSP is only helmet's default; Swagger UI is served without helmet (disable with `DOCS_ENABLED=false`); no penetration test was performed; HTTPS exists only as configuration (Caddy), not as a verified deployment.

---

## 9. Services in depth

### 9.1 Express API
Modules in `apps/property-api/src/modules`: `auth`, `properties` (properties, units, listings, search), `leasing` (inquiries, visits, applications, leases, webhooks), `operations` (rent, payments, maintenance, documents), `analytics`, `jobs` (notifications, admin queue), `sandbox` (dev-only provider stand-ins, `SANDBOX_ENABLED`). Conventions: `/api/v1` prefix, consistent error envelope `{error:{code,message,details?,requestId}}`, pagination (`page`, `pageSize ≤ 100`), request ids, structured JSON logs, health/readiness, graceful shutdown on SIGTERM/SIGINT. **65 operations** over 58 paths are described by an OpenAPI 3.1 document served at `/openapi.json` and rendered at `/docs`.

### 9.2 FastAPI services
`apps/property-analytics` is stateless and bounded: five analytics endpoints, three geospatial endpoints, `/health`, `/ready`. Pydantic bounds every input (coordinates, positive radius ≤ 500 km, money ≥ 0 with two decimals, ≤ 50,000 items, ordered dates); validation errors are a uniform 422; unexpected errors are a generic 500 with details only in logs; money is returned as exact strings.

### 9.3 Frontend
Next.js App Router, one client-side data layer (`lib/api.ts`: typed fetch wrapper, error envelope → `ApiError`, single refresh-and-retry on 401). Screens: public search and listing detail; sign-in/registration; dashboard shell with role-based navigation (a UX convenience — the API enforces access); properties & units, listings, inquiries, visits, applications, leases (with history), my lease & rent (sandbox signing and payments), maintenance, analytics, notifications, users, audit log, background jobs. Forms validate with zod and show errors visibly; mutations use confirmation dialogs for destructive actions; toasts report outcomes; every list has loading, empty and error states; apply uses an idempotency key.

### 9.4 PostgreSQL
Accessed through `pg` with parameterised SQL; DATE and NUMERIC parsed as strings; a `tx()` helper wraps `BEGIN/COMMIT/ROLLBACK`; locks and constraints as in Chapter 5.

### 9.5 Redis
**Not used.** Redis is part of the brief's stack but was not installed, and the queue design below does not need it. If adopted later it would hold caching and a BullMQ queue; the queue module is small enough to swap (DECISIONS.md).

### 9.6 Workers
![Figure 9.1 — Job lifecycle](diagrams/fsm_job.svg)

A separate process (`npm run worker`) claims jobs with `FOR UPDATE SKIP LOCKED`, runs handlers, retries with exponential backoff, and marks jobs `dead` after `max_attempts` (kept with `last_error`). Jobs: `notify` (in-app + sandbox email), `lease.sweep` (hourly), `rent.reminders` (daily), `payments.reconcile` (hourly). Properties that make it safe: idempotent enqueue (`dedupe_key`), **transactional outbox** (the job exists iff the business change committed), stale-lock recovery after a visibility timeout, idempotent handlers, an admin page to inspect and retry dead jobs, and `/health`, `/ready`, `/metrics` on the worker. Graceful-shutdown code exists but could not be demonstrated on Windows.

### 9.7 Integrations
| Integration | Status | What is real |
|---|---|---|
| Payments | **Sandbox / simulated** | idempotent creation, HMAC webhook verification, duplicate-event handling, amount reconciliation, late settlement, overpayment handling |
| E-signature | **Sandbox / simulated** (not legally binding) | request/attempt model, HMAC webhooks, ordering guard, re-send recovery |
| Email / SMS | **Sandbox** (email recorded, never sent; SMS not implemented) | queue, retry/backoff, dedupe, failure simulation (`@fail.test`) |
| Object storage | **Local-disk adapter** | authorization, audit; not an S3-compatible store |
| Maps | **Not integrated** | coordinates + SVG plot only |
| Analytics service | **Real internal service** | timeout, bounded retry, safe 503 |

### 9.8 Real versus mocked — summary
Real: all business logic, authorization, database constraints, queue, analytics service. Simulated or absent: every external provider (payments, e-signature, email), real object storage, map tiles. Nothing in the system should be described as a production integration.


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


## 14. Assessment status, capstone and evidence

### 14.1 All 15 assessments — honest completion status
Status vocabulary: **Completed and verified** · **Implemented, with gaps** · **Mocked / sandbox** · **Written, not run** · **Documented, not applied** · **Not completed**.

| # | Assessment | Status | Evidence | Main gaps |
|---|---|---|---|---|
| 01 | Property frontend | **Completed and verified**, with gaps | 8 component tests, 2 E2E, screenshots | no documents UI, no real map, no broker/FM assignment UI, no profile, no saved properties; responsive layout and an accessibility audit were not run |
| 02 | Property backend APIs | **Completed and verified** | 76 API tests, Newman 42/61 | inquiries have no status-update or reply endpoint |
| 03 | Relational database | **Completed and verified** | 3 migrations, ER diagram, data dictionary, concurrency tests | indexes chosen by access pattern, not measured with `EXPLAIN`; no backup/restore validation |
| 04 | Authorization | **Completed and verified** | security tests, INC-004 | fixed role column (no permissions table), no rate limiting / MFA |
| 05 | Python analytics | **Completed and verified** | 20 pytest, benchmark, sample I/O | valuation is a simple income approach (estimate only) |
| 06 | FastAPI geospatial search | **Completed and verified** (documented approximation) | tests, benchmark | haversine, not PostGIS; no map |
| 07 | Rental lifecycle engine | **Completed and verified** | state machines, capstone tests, worker tests | no escalation for leases stuck awaiting signature; refunds not implemented |
| 08 | Property integrations | **Mocked / sandbox** | webhook, idempotency, retry tests | payments, e-signature, email are simulated; local-disk storage; no map provider; SMS not implemented |
| 09 | Docker property stack | **Written, not run** (Windows no-Docker setup **verified**) | hadolint, compose schema, runs of built artifacts | Docker not installed; Redis intentionally absent |
| 10 | Git collaboration | **Documented, not applied** | governance doc, templates, script | no remote, so no protection, reviews, tags or issue tracking |
| 11 | Property CI/CD | **Written, not run** | actionlint, schemas, local execution of every step | never executed on GitHub; no CI run evidence |
| 12 | Workflow testing | **Completed and verified** | overlapping leases, ownership, duplicate applications, rent calc, renewal, deposit, maintenance, concurrency, E2E | no load/soak tests |
| 13 | API documentation | **Completed and verified** | drift/contract tests, Newman | a few loose schemas |
| 14 | Deployment | **Not completed** | – | no deployment, HTTPS, backups, monitoring in a real environment |
| 15 | Incident simulation | **Completed and verified** | 5 reports, before/after output | scenarios simulated locally; pre-existing bad data not auto-migrated |

### 14.2 Capstone verification
> *A unit cannot have overlapping active leases. A reservation or application must not be treated as confirmed tenancy until required approval and contract steps are complete.*

| Required check | Result |
|---|---|
| No unit can have overlapping active leases | **verified** — transaction check + exclusion constraint + raw-SQL bypass test |
| Application alone never confirms tenancy | **verified** — lease cannot even be prepared from an unapproved application; tenants cannot file maintenance without an active lease |
| Lease cannot activate before approval | **verified** (`application_not_approved`) |
| Lease cannot activate before contract steps | **verified** (`contract_incomplete`, unsigned and merely "sent") |
| Duplicate requests do not create duplicate leases | **verified** — four concurrent activations → one 201, one schedule |
| Two simultaneous applications / activations | **verified** — one application row; exactly one winner |
| Retry after timeout, duplicate request | **verified** — `200 replay:true` |
| Lease renewal boundaries, expiry | **verified** — renewal starts the day after; sweep expires ended leases |
| Process restart | **verified at the data level** — all state is in PostgreSQL and jobs recover from stale locks; a real process kill was not exercised |
| Failed operations leave data valid | **verified** — failed activation leaves no schedule rows and an unchanged lease |
Evidence: `evidence/capstone/capstone-concurrency-tests.txt`.

### 14.3 Screenshots (captured by the Playwright E2E run against the real stack)
![Property search](../../evidence/assessment-01-frontend/screenshots/property-search.png)
![Listing detail with inquiry, visit and application forms](../../evidence/assessment-01-frontend/screenshots/listing-detail.png)
![Owner dashboard](../../evidence/assessment-01-frontend/screenshots/owner-dashboard.png)
![Application approved by the owner](../../evidence/assessment-01-frontend/screenshots/application-approved.png)
![Lease activated](../../evidence/assessment-01-frontend/screenshots/lease-activated.png)
![Tenant rent schedule and deposit (sandbox payments)](../../evidence/assessment-01-frontend/screenshots/rent-schedule.png)
![Maintenance request](../../evidence/assessment-01-frontend/screenshots/maintenance-request.png)
![Notifications delivered by the worker](../../evidence/assessment-01-frontend/screenshots/notifications.png)

No screenshot exists for the broker CRM, the facility-manager dashboard, the admin screens or a mobile layout; those screens exist but were not captured.

### 14.4 Demo video — recorded (captions only, shorter than the target)
`videos/final-demo/PropertySphere_Project_Demo.mp4` — **5 min 52 s**, 1280×720, H.264, 4.9 MB. It is a Playwright recording of the real stack (Next.js → Express → PostgreSQL, FastAPI, worker) following a script (`apps/web/demo/demo.spec.ts`, run with `playwright.demo.config.ts`); the run completed successfully (1 passed). Every step carries an on-screen caption and a visible cursor; **there is no voice-over**. The brief's target of 8–15 minutes was not reached.

What it shows, in order: title and scope slides · architecture and browser-to-database data-flow diagrams · public search with filters and a location radius · owner creates a property, unit and listing and publishes it · a tenant registers (visible validation), sends an inquiry, applies, and a duplicate application is refused · a competing applicant applies for overlapping dates · owner reviews and approves, prepares the lease, sends it for sandbox signature, and Activate is disabled until the contract is signed · tenant signs (sandbox) · **capstone activation** and the automatic rejection of the competing application, with the competitor's notification delivered by the worker and the unit disappearing from search · tenant pays the deposit and rent (sandbox) and files a maintenance request · owner assigns it, the facility manager resolves it with a cost · analytics (occupancy, arrears, valuation estimate) · admin audit log, background jobs and users · Swagger UI, API readiness, worker metrics, the FastAPI schema · slides with the recorded test counts, the incident before/after results and the honest delivery status.

Not shown: Docker, CI/CD runs, deployment, backups (none of these were run), the broker CRM, a mobile layout, and the document upload/download screens (not built). The slide figures are read from the evidence files at recording time. The lists on screen contain extra rows from earlier E2E runs on the development database.

### 14.5 Submission package checklist
| Item | State |
|---|---|
| Repository with commit history | local only (10 commits), **no GitHub URL** |
| Live application / API URL | **none** |
| README with prerequisites, env, migrations, seed, run, test, deployment | yes (deployment commands untested) |
| Architecture, ER and data-flow diagrams | yes (this document) |
| OpenAPI and Postman | yes |
| Automated tests and execution report | yes |
| Dockerfiles and Compose | yes, never run |
| Workflow files and CI/CD run evidence | files yes, **run evidence no** |
| Deployment notes, HTTPS, backup/restore evidence | notes yes, **evidence no** |
| Demo recording and known limitations | recorded (5 min 52 s, captions only, no voice-over; below the 8–15 min target); limitations yes |

### 14.6 Self-assessment against the rubric
The rubric (functional 30 · architecture 25 · code quality 15 · testing and error handling 15 · documentation and demonstration 15, per assessment) is scored by the evaluator; **no numeric score is claimed here**. Strongest evidence: functional correctness and testing of the lifecycle, authorization, data integrity and incidents. Weakest: Assessments 09–11 and 14 (nothing run or deployed) and the missing demonstration. No known critical security or data-integrity defect is open; the incident work shows that such defects did exist earlier and were fixed.

---

## 15. Challenges, limitations and future work

### 15.1 Challenges and solutions
| Challenge | Solution |
|---|---|
| Overlapping leases under concurrency | row lock on the unit + explicit checks + GiST exclusion constraint, each tested |
| Retries and duplicate provider events | idempotency keys, unique constraints, event de-duplication, replay responses |
| Reliable background work without Redis | PostgreSQL queue with `SKIP LOCKED`, outbox, backoff, dead-letter, recovery |
| Keeping docs honest | drift test between live routes and OpenAPI; generated artifacts must be current |
| Numbers shown in the UI must be exact | decimals as strings end to end; FastAPI returns strings |
| Docker unavailable | static validation and direct execution of the built artifacts; stated plainly |
| Other projects on the same machine used ports 3000/4000 | dedicated ports (web 3200, API 4200, analytics 8200) |
| Hand-signing webhooks in Postman | pre-request script hashing the *resolved* body with the environment secret (the first attempt signed the unresolved template) |
| Next bakes rewrites at build time | `API_URL` passed at build (Docker build arg) and documented |
| Dependency advisory found by audit | upgraded zod to v4 and re-ran all tests |
| No database superuser password on the dev machine | local auth was switched to `trust` for seconds to create a role and databases, then restored exactly |

### 15.2 Known limitations
- Not deployed; Docker and CI/CD never run; demo video is shorter than the 8–15 min target and has no voice-over; no backup/restore evidence; no GitHub remote.
- All external integrations are simulated; local-disk documents; no map tiles; no SMS; no real e-signature legality.
- Fixed roles, no rate limiting, MFA, malware scanning or CSP tuning; tokens in `localStorage`.
- Inquiry threads, visit agents, refunds, ownership transfer, vendors/work-order table, saved properties and profile screens are not implemented.
- Pre-incident data is not auto-corrected (SQL provided).
- No load or soak testing; indexes were not measured with `EXPLAIN`; geospatial accuracy is approximate.
- Graceful shutdown was not demonstrated; mobile/accessibility audits were not performed.

### 15.3 Future improvements
1. Run the Docker stack and CI on GitHub; deploy to a VM with HTTPS and monitoring; run a real backup/restore drill.
2. Replace sandbox adapters behind the existing adapter boundary (payments, e-signature, object storage with signed URLs, email/SMS).
3. Add a map provider and PostGIS if accuracy matters.
4. Add rate limiting, MFA, httpOnly cookies, upload validation and scanning.
5. Introduce BullMQ/Redis if latency or fan-out requires it.
6. Observability: metrics export, dashboards, alerting, error tracking.
7. Missing product features: documents UI, assignment UI, inquiry threads, refunds, vendor management.


## 16. Interview and live-review preparation

### 16.1 The 30-second explanation
"PropertySphere is a property-rental platform: owners and brokers list units, tenants search, apply and sign, and the system runs the lease — rent schedule, payments, maintenance and analytics. A Next.js UI talks to an Express API that owns all business rules on PostgreSQL; a FastAPI service does analytics and geospatial maths; a worker handles notifications and rent jobs. The key guarantee is that a unit can never have two overlapping active leases — enforced in a locked transaction and by a database exclusion constraint — and an application never becomes a tenancy without approval and a signed contract. Payment, e-signature and email are sandboxes."

### 16.2 The 2-minute explanation
Start with the users (owner, broker, tenant, facility manager, admin) and the journey: **search → inquiry/visit → application → review → lease → sign → activate → rent → maintenance**. The browser only talks to Next.js, which proxies to Express; Express authenticates (JWT, then a database check so deactivation is immediate), authorizes by *relationship* (owner, assigned broker, own lease), validates input, and runs state changes in transactions. Each workflow is an explicit state machine with history. The hardest part is the capstone: activation locks the unit row, re-checks approval, signature, dates and overlap, and a GiST exclusion constraint is the last line of defence; retried requests are idempotent. Money is decimal strings, payments are idempotent and reconciled, webhooks are HMAC-verified and de-duplicated. A PostgreSQL-backed queue with an outbox drives notifications, sweeps and reminders. I tested with 76 API tests (including concurrency), 20 Python tests, UI and Playwright E2E tests, and found and fixed five incident classes. I am clear about what is not done: deployment, running Docker/CI, the demo video, and real integrations.

### 16.3 The 5-minute architecture explanation
1. **Boundaries** (Fig 4.1): UI → Express (only writer) → PostgreSQL; FastAPI stateless; worker shares the DB.
2. **One request** (Fig 4.2): request id → rewrite → `authenticate` → `requireManage` → `BEGIN` → locks → checks → writes → outbox job → `COMMIT` → response; worker later delivers the notification.
3. **Data integrity**: constraints carry invariants (exclusion, partial unique indexes, checks); history tables; money as numeric.
4. **Concurrency**: unit-row lock, installment-row lock, `SKIP LOCKED`, idempotency keys, webhook event table.
5. **Authorization**: role middleware + `propertyAccess`; 404 instead of 403; documents by entity rule; audit.
6. **Failure handling**: analytics timeout/retry/503; queue retry/backoff/dead-letter/admin retry; `/ready` drift detection; reconciliation flags rather than silently fixing.
7. **Quality**: test pyramid and drift guards; incidents as regression tests.
8. **Trade-offs**: SQL over ORM, Postgres queue over Redis, haversine over PostGIS, sandboxes over providers; and the gaps (deployment, Docker/CI unrun, no video).

### 16.4 Technical interview questions and answers
1. **How do you guarantee no overlapping active leases?** In `activate`: lock the unit row, re-check inside the transaction, and rely on the `EXCLUDE USING gist` constraint on `(unit_id, daterange(start,end,'[]'))` for active leases. The constraint holds even if code is bypassed; a test inserts directly with SQL to prove it, and `/ready` checks it exists.
2. **Why both a lock and a constraint?** The lock gives a precise business error and serializes work; the constraint is the safety net for bugs, other writers and restores.
3. **What if two requests activate the same lease?** The second waits on the lock, sees `active`, and returns `200 replay:true`; one schedule exists.
4. **Why does an application not reserve a unit?** Business rule: tenancy needs approval, a signed contract and activation. Lease creation requires `approved`; activation requires `signed`; tests prove each gate.
5. **How is idempotency done for payments?** Required `Idempotency-Key`, unique `(created_by, key)`, replay returns the original, same key with a different body is 409; the installment row is locked so concurrent requests cannot over-commit.
6. **How do you stop a double credit from a duplicate webhook?** `webhook_events` primary key `(provider, event_id)` is inserted first; only the first delivery applies money; credit is also clamped to what is owed.
7. **What happens when the amount in a webhook is wrong?** Result `mismatch`: the payment is marked failed (`amount_mismatch`), nothing is applied, an audit row is written.
8. **How are late provider callbacks handled?** The reconciler marks stale pending payments `failed/expired`; a matching late success is applied and audited as `payment.late_settlement`.
9. **Why 404 instead of 403?** To avoid leaking that a resource exists; the same code is returned for missing and forbidden.
10. **How is authorization structured?** `requireRole` for coarse role, then `propertyAccess`/`requireManage` for the relationship (owner, assigned broker, assigned facility manager) and `tenant_id = user.id` for tenant data; never trusting the UI.
11. **Why check the database on every request if you use JWT?** To make revocation and role changes immediate; the cost is one primary-key lookup. A cache would reintroduce a window.
12. **How do refresh tokens work?** Hashed, rotated on use; reuse of a revoked token revokes all sessions.
13. **Why raw SQL instead of an ORM?** The correctness-critical parts are locks, `ON CONFLICT`, range types and constraints; raw SQL keeps them explicit and reviewable. Trade-off: more boilerplate, no migration generator.
14. **Why a PostgreSQL queue?** Redis was unavailable; it gives transactional enqueue (outbox), `SKIP LOCKED` concurrency and easy inspection. Trade-off: polling and lower throughput than Redis.
15. **What is the transactional outbox here?** The `notify` job row is inserted in the same transaction as the business change, so a job exists iff the change committed.
16. **How do jobs survive a worker crash?** `attempts` increments at claim time; a visibility timeout returns stuck jobs to the queue or kills them if attempts are exhausted.
17. **How do you keep Express and FastAPI from duplicating data?** FastAPI is stateless: Express sends the rows after authorizing and gets numbers back.
18. **What happens if FastAPI is down?** 3 s timeout, two retries with backoff (safe because calls are pure), then a generic 503 with no internals; 4xx is never retried.
19. **How accurate is the geospatial search?** Haversine on a sphere, ≈ 0.3–0.5 % error; documented as an approximation; PostGIS would be the upgrade.
20. **How do you know the OpenAPI document is correct?** A test enumerates live Express routes and compares both ways with the spec, validates real responses against its schemas, requires the committed files to be current, and Newman replays the examples.
21. **What did the incident work teach you?** Rules must live in one place; retries need idempotent contracts; drift must be detected; money needs bounds at creation and settlement; authentication must be revocable; every workflow state needs an exit.
22. **What is not done?** Deployment and its evidence, running Docker and CI on GitHub, a longer narrated demo video, real integrations, a map provider, and several product features (documents UI, refunds, inquiry threads).
23. **How would you scale this?** Add read replicas and caching, move the queue to Redis if needed, split the worker, add an API gateway/rate limiting, and measure with load tests first — none of that has been measured yet.
24. **How would you add a new role or rule safely?** Add the case to the relationship function, add tests for the boundary (other user → 404), regenerate the OpenAPI, and if it touches data add an append-only migration.

### 16.5 Important code walkthrough
| Topic | Where | What to point at |
|---|---|---|
| Activation transaction | `apps/property-api/src/modules/leasing.ts` (`POST /leases/:id/activate`, ≈ line 257) | locks, check order, competitor rejection, audit on failure |
| Overlap constraint | `database/migrations/001_init.sql` (`leases_no_overlap_active`, ≈ line 146) | `EXCLUDE USING gist … WHERE status='active'` |
| Authorization | `src/lib/auth.ts` (`authenticate`, `propertyAccess`, `requireManage`) | DB-backed auth, relationship checks, 404 on no access |
| Payments | `src/modules/operations.ts` (`POST /payments` ≈ line 41, webhook ≈ line 83) | locking, idempotent replay, clamping, late settlement |
| Queue | `src/jobs/queue.ts`, `worker.ts`, `handlers.ts` | `SKIP LOCKED`, backoff, recovery, reconcile |
| Analytics client | `src/lib/analyticsClient.ts` | timeout, retry rules, safe error |
| Drift guard | `src/db/maintenance.ts` | `REQUIRED_INDEXES`, dedupe tool |
| Docs drift test | `test/openapi.test.ts`, `src/docs/routes.ts` | introspection of Express routes |
| Calculations | `apps/property-analytics/app/calc.py` | occupancy merge, arrears aging, haversine, prefilter |
| UI data layer | `apps/web/src/lib/api.ts` | error envelope, refresh-and-retry |

### 16.6 Sample live-change tasks (and how to do them)
| Request | Approach |
|---|---|
| Require a minimum lease length of 3 months | validate in `POST /applications` and `/leases`; add a 400 test; update OpenAPI text and regenerate docs |
| Change the reminder window from 3 to 7 days | `days` default in `rent.reminders` (`handlers.ts`); adjust the reminder test |
| Add a "late fee" field to installments | new migration (append-only), include in the schedule response schema and OpenAPI, test |
| Let brokers (not only owners) assign facility managers | change the `assign` role check, add authorization tests both ways |
| Make the apply form reject income below rent × 2 | server rule in `/applications` first, then a UI message; test the 400 |
| Add `status` filter to `GET /maintenance` | zod query param, SQL condition, OpenAPI param, test |
| Explain/debug "lease won't activate" | check `lease_history`, `audit_logs` action `lease.activation_rejected` with its `code` |

---

## 17. Conclusion
PropertySphere implements the heart of a rental platform with unusual attention to correctness: explicit state machines, database-enforced invariants, idempotent and reconciled money paths, relationship-based authorization, a recoverable job queue, drift-guarded API documentation, and a set of incident investigations that found and fixed real defects. It has been verified with 76 API tests, 20 analytics tests, UI and browser tests and a scripted API journey. Its limits are equally clear and are stated throughout: nothing is deployed, Docker and CI/CD have not been run, the demo video is short and has no voice-over, and every external integration is a sandbox. Closing those gaps — running the pipelines, deploying with HTTPS and a backup drill, recording a longer narrated demonstration, and replacing simulations behind the existing adapter boundaries — is the path from a verified application to a delivered one.


---

## Appendix A. Data dictionary (generated from the live schema)

#### `application_history`

Every application state change with actor and reason.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | bigint | no | PK; auto-increment |
| application_id | uuid | no | FK → applications |
| actor_id | uuid | yes | FK → users |
| from_status | text | yes |  |
| to_status | text | no |  |
| reason | text | yes |  |
| at | timestamp with time zone | no | default now() |

#### `applications`

Rental applications; one open application per applicant per unit; idempotency key for retries.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| unit_id | uuid | no | FK → units |
| listing_id | uuid | yes | FK → listings |
| applicant_id | uuid | no | FK → users |
| desired_start | date | no |  |
| desired_end | date | no |  |
| monthly_income | numeric | no |  |
| occupants | integer | no | default 1 |
| status | text | no | default 'submitted'::text |
| decision_reason | text | yes |  |
| reviewed_by | uuid | yes | FK → users |
| created_at | timestamp with time zone | no | default now() |
| idempotency_key | text | yes |  |

*Constraints & indexes:*

- `CHECK ((desired_end > desired_start))`
- `CHECK ((monthly_income >= (0)::numeric))`
- `CHECK ((occupants >= 1))`
- `CHECK ((status = ANY (ARRAY['submitted'::text, 'under_review'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text])))`
- `UNIQUE INDEX applications_idem_uq ON applications USING btree (applicant_id, idempotency_key) WHERE (idempotency_key IS NOT NULL)`
- `UNIQUE INDEX applications_open_uq ON applications USING btree (unit_id, applicant_id) WHERE (status = ANY (ARRAY['submitted'::text, 'under_review'::text, 'approved'::text]))`

#### `audit_logs`

Append-only record of important actions with actor and request id.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | bigint | no | PK; auto-increment |
| actor_id | uuid | yes |  |
| action | text | no |  |
| entity_type | text | yes |  |
| entity_id | text | yes |  |
| request_id | text | yes |  |
| detail | jsonb | yes |  |
| at | timestamp with time zone | no | default now() |

#### `deposits`

Security deposit record per lease.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| lease_id | uuid | no | FK → leases |
| amount | numeric | no |  |
| status | text | no | default 'pending'::text |
| updated_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((amount >= (0)::numeric))`
- `CHECK ((status = ANY (ARRAY['pending'::text, 'held'::text, 'refunded'::text])))`
- `UNIQUE (lease_id)`

#### `documents`

Document metadata (polymorphic owner: application / lease / maintenance); bytes live in storage.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| uploader_id | uuid | no | FK → users |
| entity_type | text | no |  |
| entity_id | uuid | no |  |
| filename | text | no |  |
| storage_key | text | no |  |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((entity_type = ANY (ARRAY['application'::text, 'lease'::text, 'maintenance'::text])))`

#### `idempotency_keys`

Reserved generic idempotency store (payments and applications use their own unique keys).

| Column | Type | Null | Notes |
|---|---|---|---|
| user_id | uuid | no | PK |
| key | text | no | PK |
| response | jsonb | yes |  |
| status_code | integer | yes |  |
| created_at | timestamp with time zone | no | default now() |

#### `inquiries`

Questions about a listing (anonymous or tenant).

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| listing_id | uuid | no | FK → listings |
| tenant_id | uuid | yes | FK → users |
| name | text | no |  |
| email | text | no |  |
| message | text | no |  |
| status | text | no | default 'new'::text |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((status = ANY (ARRAY['new'::text, 'contacted'::text, 'closed'::text])))`

#### `jobs`

PostgreSQL-backed job queue (retry, backoff, dead-letter).

| Column | Type | Null | Notes |
|---|---|---|---|
| id | bigint | no | PK; auto-increment |
| type | text | no |  |
| payload | jsonb | no | default '{}'::jsonb |
| status | text | no | default 'queued'::text |
| attempts | integer | no | default 0 |
| max_attempts | integer | no | default 5 |
| run_at | timestamp with time zone | no | default now() |
| locked_at | timestamp with time zone | yes |  |
| locked_by | text | yes |  |
| last_error | text | yes |  |
| dedupe_key | text | yes |  |
| created_at | timestamp with time zone | no | default now() |
| finished_at | timestamp with time zone | yes |  |

*Constraints & indexes:*

- `CHECK ((max_attempts >= 1))`
- `CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'succeeded'::text, 'dead'::text])))`
- `UNIQUE (dedupe_key)`
- `INDEX jobs_claim_idx ON jobs USING btree (run_at) WHERE (status = 'queued'::text)`
- `INDEX jobs_running_idx ON jobs USING btree (locked_at) WHERE (status = 'running'::text)`

#### `lease_history`

Every lease state change with actor and reason.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | bigint | no | PK; auto-increment |
| lease_id | uuid | no | FK → leases |
| actor_id | uuid | yes | FK → users |
| from_status | text | yes |  |
| to_status | text | no |  |
| reason | text | yes |  |
| at | timestamp with time zone | no | default now() |

#### `leases`

Lease contract; `EXCLUDE` constraint forbids overlapping ACTIVE leases on a unit.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| unit_id | uuid | no | FK → units |
| application_id | uuid | no | FK → applications |
| tenant_id | uuid | no | FK → users |
| start_date | date | no |  |
| end_date | date | no |  |
| monthly_rent | numeric | no |  |
| deposit_amount | numeric | no | default 0 |
| status | text | no | default 'draft'::text |
| signature_status | text | no | default 'not_requested'::text |
| renewed_from | uuid | yes | FK → leases |
| activated_at | timestamp with time zone | yes |  |
| created_at | timestamp with time zone | no | default now() |
| signature_attempt | integer | no | default 0 |

*Constraints & indexes:*

- `CHECK ((end_date > start_date))`
- `CHECK ((deposit_amount >= (0)::numeric))`
- `CHECK ((monthly_rent > (0)::numeric))`
- `CHECK ((signature_status = ANY (ARRAY['not_requested'::text, 'sent'::text, 'signed'::text, 'declined'::text])))`
- `CHECK ((status = ANY (ARRAY['draft'::text, 'pending_signature'::text, 'active'::text, 'expired'::text, 'terminated'::text])))`
- `UNIQUE (application_id)`
- `EXCLUDE USING gist (unit_id WITH =, daterange(start_date, end_date, '[]'::text) WITH &&) WHERE ((status = 'active'::text))`

#### `listing_history`

Status/price history of listings.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | bigint | no | PK; auto-increment |
| listing_id | uuid | no | FK → listings |
| actor_id | uuid | yes | FK → users |
| from_status | text | yes |  |
| to_status | text | no |  |
| monthly_rent | numeric | yes |  |
| at | timestamp with time zone | no | default now() |

#### `listings`

Marketing record for a unit; at most one `published` listing per unit.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| unit_id | uuid | no | FK → units |
| title | text | no |  |
| description | text | no | default ''::text |
| monthly_rent | numeric | no |  |
| deposit_amount | numeric | no | default 0 |
| available_from | date | no |  |
| status | text | no | default 'draft'::text |
| created_by | uuid | no | FK → users |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((deposit_amount >= (0)::numeric))`
- `CHECK ((monthly_rent > (0)::numeric))`
- `CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'closed'::text])))`
- `UNIQUE INDEX listings_one_published_per_unit ON listings USING btree (unit_id) WHERE (status = 'published'::text)`

#### `maintenance_history`

Maintenance status changes.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | bigint | no | PK; auto-increment |
| request_id | uuid | no | FK → maintenance_requests |
| actor_id | uuid | yes | FK → users |
| from_status | text | yes |  |
| to_status | text | no |  |
| note | text | yes |  |
| at | timestamp with time zone | no | default now() |

#### `maintenance_requests`

Tenant maintenance requests with assignment, cost and resolution.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| unit_id | uuid | no | FK → units |
| tenant_id | uuid | no | FK → users |
| category | text | no |  |
| priority | text | no | default 'normal'::text |
| description | text | no |  |
| status | text | no | default 'open'::text |
| assigned_to | uuid | yes | FK → users |
| cost | numeric | yes |  |
| resolution | text | yes |  |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((cost >= (0)::numeric))`
- `CHECK ((priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text])))`
- `CHECK ((status = ANY (ARRAY['open'::text, 'assigned'::text, 'in_progress'::text, 'resolved'::text, 'closed'::text])))`

#### `notifications`

In-app notifications created by the worker (de-duplicated).

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| user_id | uuid | no | FK → users |
| kind | text | no |  |
| title | text | no |  |
| body | text | no | default ''::text |
| dedupe_key | text | no |  |
| email_status | text | no | default 'pending'::text |
| read_at | timestamp with time zone | yes |  |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((email_status = ANY (ARRAY['pending'::text, 'sandbox_sent'::text, 'failed'::text])))`
- `UNIQUE (dedupe_key)`

#### `payments`

Payment attempts (sandbox provider); idempotency key; `applied_amount` is what was actually credited.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| lease_id | uuid | no | FK → leases |
| schedule_id | uuid | yes | FK → rent_schedules |
| kind | text | no |  |
| amount | numeric | no |  |
| status | text | no | default 'pending'::text |
| provider_ref | text | yes |  |
| idempotency_key | text | no |  |
| created_by | uuid | yes | FK → users |
| created_at | timestamp with time zone | no | default now() |
| applied_amount | numeric | no | default 0 |
| failure_reason | text | yes |  |

*Constraints & indexes:*

- `CHECK ((amount > (0)::numeric))`
- `CHECK ((applied_amount >= (0)::numeric))`
- `CHECK ((failure_reason = ANY (ARRAY['expired'::text, 'provider_failed'::text, 'amount_mismatch'::text])))`
- `CHECK ((kind = ANY (ARRAY['rent'::text, 'deposit'::text])))`
- `CHECK ((status = ANY (ARRAY['pending'::text, 'succeeded'::text, 'failed'::text])))`
- `UNIQUE (created_by, idempotency_key)`

#### `properties`

A building/site owned by one owner; optional coordinates for location search.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| owner_id | uuid | no | FK → users |
| name | text | no |  |
| property_type | text | no |  |
| address_line | text | no |  |
| city | text | no |  |
| country | text | no | default 'US'::text |
| latitude | numeric | yes |  |
| longitude | numeric | yes |  |
| status | text | no | default 'active'::text |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK (((latitude >= ('-90'::integer)::numeric) AND (latitude <= (90)::numeric)))`
- `CHECK (((longitude >= ('-180'::integer)::numeric) AND (longitude <= (180)::numeric)))`
- `CHECK ((property_type = ANY (ARRAY['apartment'::text, 'house'::text, 'condo'::text, 'studio'::text, 'commercial'::text])))`
- `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`

#### `property_brokers`

Which brokers are assigned to which property (authorization scope).

| Column | Type | Null | Notes |
|---|---|---|---|
| property_id | uuid | no | PK; FK → properties |
| broker_id | uuid | no | PK; FK → users |

#### `property_facility_managers`

Which facility managers operate which property (authorization scope).

| Column | Type | Null | Notes |
|---|---|---|---|
| property_id | uuid | no | PK; FK → properties |
| manager_id | uuid | no | PK; FK → users |

#### `refresh_tokens`

Hashed rotating refresh tokens (revoked on use; reuse revokes all sessions).

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| user_id | uuid | no | FK → users |
| token_hash | text | no |  |
| expires_at | timestamp with time zone | no |  |
| revoked_at | timestamp with time zone | yes |  |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `UNIQUE (token_hash)`

#### `rent_schedules`

Monthly installments generated at activation.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| lease_id | uuid | no | FK → leases |
| due_date | date | no |  |
| amount | numeric | no |  |
| paid_amount | numeric | no | default 0 |
| status | text | no | default 'due'::text |

*Constraints & indexes:*

- `CHECK ((amount > (0)::numeric))`
- `CHECK ((paid_amount >= (0)::numeric))`
- `CHECK ((status = ANY (ARRAY['due'::text, 'paid'::text, 'partial'::text, 'overdue'::text])))`
- `UNIQUE (lease_id, due_date)`

#### `schema_migrations`

Applied migration files.

| Column | Type | Null | Notes |
|---|---|---|---|
| name | text | no | PK |
| applied_at | timestamp with time zone | yes | default now() |

#### `units`

Rentable unit inside a property.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| property_id | uuid | no | FK → properties |
| unit_number | text | no |  |
| bedrooms | integer | no |  |
| bathrooms | numeric | no |  |
| area_sqft | integer | yes |  |
| amenities | text[] | no | default '{}'::text[] |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((area_sqft > 0))`
- `CHECK ((bathrooms >= (0)::numeric))`
- `CHECK ((bedrooms >= 0))`
- `UNIQUE (property_id, unit_number)`

#### `users`

Accounts. One role per user (owner, broker, tenant, facility_manager, admin); `active` allows immediate revocation.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| email | text | no |  |
| password_hash | text | no |  |
| full_name | text | no |  |
| role | text | no |  |
| active | boolean | no | default true |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((role = ANY (ARRAY['owner'::text, 'broker'::text, 'tenant'::text, 'facility_manager'::text, 'admin'::text])))`
- `UNIQUE INDEX users_email_uq ON users USING btree (lower(email))`

#### `visits`

Site-visit requests; identical open requests are unique.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| listing_id | uuid | no | FK → listings |
| tenant_id | uuid | no | FK → users |
| scheduled_at | timestamp with time zone | no |  |
| status | text | no | default 'requested'::text |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((status = ANY (ARRAY['requested'::text, 'confirmed'::text, 'completed'::text, 'cancelled'::text])))`
- `UNIQUE INDEX visits_open_uq ON visits USING btree (listing_id, tenant_id, scheduled_at) WHERE (status = ANY (ARRAY['requested'::text, 'confirmed'::text]))`

#### `webhook_events`

Processed provider callbacks (de-duplication by provider + event id).

| Column | Type | Null | Notes |
|---|---|---|---|
| provider | text | no | PK |
| event_id | text | no | PK |
| payload | jsonb | no |  |
| received_at | timestamp with time zone | no | default now() |


---

## Appendix B. API operations (generated from docs/api/openapi.json)

| Method | Path | Summary | Access |
|---|---|---|---|
| POST | `/auth/register` | Register a tenant, owner or broker | public |
| POST | `/auth/login` | Sign in | public |
| POST | `/auth/refresh` | Rotate refresh token | public |
| POST | `/auth/logout` | Revoke a refresh token | public |
| GET | `/auth/me` | Current user | bearer JWT |
| POST | `/auth/admin/users` | Create any-role user | bearer JWT |
| GET | `/auth/admin/users` | List users | bearer JWT |
| POST | `/auth/admin/users/{id}/deactivate` | Disable an account immediately | bearer JWT |
| POST | `/auth/admin/users/{id}/reactivate` | Re-enable an account | bearer JWT |
| GET | `/auth/admin/audit` | Recent audit log entries | bearer JWT |
| POST | `/properties` | Create a property | bearer JWT |
| GET | `/properties` | List properties visible to the caller | bearer JWT |
| GET | `/properties/{id}` | Get a property | bearer JWT |
| POST | `/properties/{id}/brokers` | Assign a broker | bearer JWT |
| GET | `/properties/{id}/facility-managers` | List facility managers of a property | bearer JWT |
| POST | `/properties/{id}/facility-managers` | Assign a facility manager | bearer JWT |
| GET | `/properties/{id}/units` | List units of a property | bearer JWT |
| POST | `/properties/{id}/units` | Create a unit | bearer JWT |
| POST | `/units/{id}/listings` | Create a draft listing | bearer JWT |
| POST | `/listings/{id}/status` | Publish or close a listing | bearer JWT |
| GET | `/manage/listings` | All listings (any status) for properties the caller manages | bearer JWT |
| GET | `/listings/{id}/history` | Listing status/price history | bearer JWT |
| GET | `/listings` | Search published listings | public |
| GET | `/listings/{id}` | Published listing detail | public |
| GET | `/geo/area-stats` | Rent statistics by grid cell (computed by the FastAPI service) | public |
| POST | `/listings/{id}/inquiries` | Send an inquiry (anonymous allowed; attaches the tenant if a valid token is sent) | public |
| GET | `/inquiries` | Inquiries on managed properties | bearer JWT |
| POST | `/listings/{id}/visits` | Request a site visit | bearer JWT |
| GET | `/visits` | My visits (tenant) or visits on managed properties | bearer JWT |
| POST | `/visits/{id}/status` | Confirm / complete / cancel a visit | bearer JWT |
| POST | `/applications` | Submit a rental application | bearer JWT |
| GET | `/applications` | My applications (tenant) or applications on managed properties | bearer JWT |
| POST | `/applications/{id}/transition` | Review workflow transition | bearer JWT |
| POST | `/leases` | Prepare a draft lease from an APPROVED application | bearer JWT |
| GET | `/leases` | My leases (tenant) or leases on managed properties | bearer JWT |
| GET | `/leases/{id}` | Lease with status history | bearer JWT |
| POST | `/leases/{id}/send-for-signature` | Request e-signature (SANDBOX — simulated, not legally binding) | bearer JWT |
| POST | `/leases/{id}/activate` | Activate a lease (capstone rule) | bearer JWT |
| POST | `/leases/{id}/renew` | Create a renewal draft starting the day after the lease ends | bearer JWT |
| POST | `/leases/{id}/terminate` | Terminate a lease | bearer JWT |
| GET | `/leases/{id}/rent-schedule` | Rent installments | bearer JWT |
| GET | `/leases/{id}/deposit` | Deposit record (null when none) | bearer JWT |
| GET | `/leases/{id}/payments` | Payments on a lease | bearer JWT |
| POST | `/payments` | Create a payment (SANDBOX provider) | bearer JWT |
| POST | `/maintenance` | Submit a maintenance request (needs an active lease) | bearer JWT |
| GET | `/maintenance` | Requests visible to the caller | bearer JWT |
| GET | `/maintenance/{id}` | Request with status history | bearer JWT |
| POST | `/maintenance/{id}/assign` | Assign to a facility manager of the property | bearer JWT |
| POST | `/maintenance/{id}/status` | Advance work: in_progress → resolved (resolution required) → closed | bearer JWT |
| POST | `/documents` | Upload a document (local-disk storage adapter) | bearer JWT |
| GET | `/documents/{id}/download` | Download a document | bearer JWT |
| GET | `/analytics/properties/{id}/summary` | Occupancy, arrears, maintenance cost, yield and valuation ESTIMATE | bearer JWT |
| GET | `/analytics/health` | Is the analytics service reachable? | bearer JWT |
| GET | `/notifications` | My latest notifications | bearer JWT |
| POST | `/notifications/{id}/read` | Mark a notification read | bearer JWT |
| GET | `/admin/jobs` | Queue counts and recent jobs | bearer JWT |
| POST | `/admin/jobs/{id}/retry` | Requeue a dead job (controlled recovery) | bearer JWT |
| POST | `/admin/jobs/sweep` | Run the lease-expiry / overdue sweep now | bearer JWT |
| POST | `/webhooks/esign` | E-signature provider callback (SANDBOX) | webhook HMAC |
| POST | `/webhooks/payments` | Payment provider callback (SANDBOX) | webhook HMAC |
| POST | `/sandbox/esign/{leaseId}/sign` | DEV ONLY: tenant "signs" via the sandbox provider | bearer JWT |
| POST | `/sandbox/payments/{ref}/settle` | DEV ONLY: settle a sandbox payment through the signed webhook path | bearer JWT |
| GET | `/health` | Liveness | public |
| GET | `/openapi.json` | This OpenAPI document (also rendered at /docs) | public |
| GET | `/ready` | Readiness (checks the database) | public |

---

## Appendix C. Evidence index

Files under `evidence/` produced by real runs (screenshots, test output, logs). Nothing here is fabricated or hand-edited.

| File | Size |
|---|---|
| `evidence/assessment-01-frontend/component-tests.txt` | 52 B |
| `evidence/assessment-01-frontend/e2e-run.txt` | 260 B |
| `evidence/assessment-01-frontend/screenshots/application-approved.png` | 110,418 B |
| `evidence/assessment-01-frontend/screenshots/lease-activated.png` | 158,960 B |
| `evidence/assessment-01-frontend/screenshots/listing-detail.png` | 47,413 B |
| `evidence/assessment-01-frontend/screenshots/maintenance-request.png` | 40,068 B |
| `evidence/assessment-01-frontend/screenshots/notifications.png` | 54,237 B |
| `evidence/assessment-01-frontend/screenshots/owner-dashboard.png` | 26,840 B |
| `evidence/assessment-01-frontend/screenshots/property-analytics.png` | 95,953 B |
| `evidence/assessment-01-frontend/screenshots/property-search.png` | 93,245 B |
| `evidence/assessment-01-frontend/screenshots/rent-schedule.png` | 61,918 B |
| `evidence/assessment-05-analytics/pytest-run.txt` | 101 B |
| `evidence/assessment-05-analytics/sample-rental-yield.json` | 242 B |
| `evidence/assessment-06-geospatial/benchmark.txt` | 224 B |
| `evidence/assessment-06-geospatial/pytest-run.txt` | 101 B |
| `evidence/assessment-06-geospatial/sample-distance-london-paris.json` | 70 B |
| `evidence/assessment-07-rental-lifecycle/worker-live-run.log` | 763 B |
| `evidence/assessment-09-docker/built-artifacts-run.txt` | 609 B |
| `evidence/assessment-09-docker/static-validation.txt` | 469 B |
| `evidence/assessment-11-cicd/static-validation.txt` | 469 B |
| `evidence/assessment-12-testing/api-test-run.txt` | 4,177 B |
| `evidence/assessment-12-testing/api-test-summary.txt` | 54 B |
| `evidence/assessment-13-api-docs/newman-run.txt` | 10,042 B |
| `evidence/assessment-15-incidents/after-fix.txt` | 10,467 B |
| `evidence/assessment-15-incidents/before-fix.txt` | 20,601 B |
| `evidence/assessment-15-incidents/README.md` | 915 B |
| `evidence/capstone/capstone-concurrency-tests.txt` | 2,066 B |

---

## Appendix D. Coverage map of the requested sections

| # | Requested section | Where |
|---|---|---|
| 1 | Cover | Cover page |
| 2 | Table of contents | Contents |
| 3 | Executive summary | 1 |
| 4–6 | Problem statement · business objectives · real-estate domain | 2.1 · 2.2 · 2.3 |
| 7–9 | User roles · functional · non-functional requirements | 3.1 · 3.2 · 3.3 |
| 10–14 | Architecture · diagram · service boundaries · technology and reasons · project structure | 4 · 4.1 · 4.2 · 4.4 · 4.5 |
| 15–17 | Database design · ER diagram · data dictionary | 5 · 5.1 · 5.6 and Appendix A |
| 18–20 | Property management · ownership · units | 6.1 |
| 21 | Listings | 6.2 |
| 22–24 | Property search · filters · location search | 6.3, 7.2 |
| 25–26 | Inquiries · site visits | 6.4 |
| 27–29 | Rental applications · review · approval/rejection | 6.5 |
| 30–33 | Lease lifecycle · activation · renewals · overlapping-lease prevention | 6.6 · 6.7 · 6.6 · 6.8 |
| 34–38 | Rent schedules · payments · arrears · deposits · reconciliation | 6.9 · 6.10 · 6.9, 7.3 · 6.10 · 6.10 |
| 39–41 | Maintenance · facility management · work orders | 6.12 |
| 42 | Documents | 6.11 |
| 43–44 | Maps integration · geospatial search | 7.1 · 7.2 |
| 45–49 | Analytics · occupancy · rental yield · maintenance cost · valuation assumptions | 7.3 |
| 50–54 | Authorization · ownership checks · tenant permissions · secure document access · audit history | 8.2 · 8.3 · 8.4 · 8.5 · 8.7 |
| 55–62 | Express · FastAPI · frontend · PostgreSQL · Redis · workers · integrations · real vs mocked | 9.1 – 9.8 |
| 63 | Security | 8 (summary 8.8) |
| 64–66 | Testing · concurrency testing · performance benchmarks | 10.1–10.2 · 10.3 · 10.4 |
| 67–71 | Docker · Windows local setup · Git · CI/CD · API documentation | 11.1 – 11.5 |
| 72–74 | Deployment · monitoring · backup and restore | 12.1 · 12.2 · 12.3 |
| 75–76 | Incident simulations · root-cause analyses | 13 |
| 77–80 | Assessments status · capstone verification · screenshots · demo video | 14.1 · 14.2 · 14.3 · 14.4 |
| 81–83 | Challenges · known limitations · future improvements | 15.1 · 15.2 · 15.3 |
| 84–88 | Interview preparation · 30-second · 2-minute · 5-minute · Q&A | 16 · 16.1 · 16.2 · 16.3 · 16.4 |
| 89 | Conclusion | 17 |
