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
