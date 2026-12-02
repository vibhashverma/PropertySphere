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
