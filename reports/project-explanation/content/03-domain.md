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
