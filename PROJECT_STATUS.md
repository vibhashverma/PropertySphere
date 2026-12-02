# PropertySphere — Status (honest)

| Area | Status |
|---|---|
| PostgreSQL schema + migrations (01_init) incl. GiST exclusion constraint for overlapping active leases | Completed and verified (applied; 27 API tests) |
| Auth (JWT access + rotating refresh, reuse detection, RBAC, resource-level checks) | Completed and verified |
| Properties / units / listings / search (filters, pagination, Haversine radius) | Completed and verified |
| Inquiries, visits, applications (duplicate-proof), leases, activation, renewal, expiry/overdue sweep | Completed and verified |
| Rent schedule, payments (idempotent), deposits, webhook HMAC + dedupe + reconciliation | Completed and verified (provider is a SANDBOX simulation, no real provider) |
| Maintenance workflow + facility-manager scoping | Completed and verified |
| Documents (authorized download, audit) | Implemented; storage = local disk adapter (NOT object storage) |
| FastAPI analytics + geospatial service | Completed and verified (20 pytest tests, benchmark, live smoke run). Now called from Express (/analytics/properties/:id/summary, /geo/area-stats) with timeout, bounded retry and safe 503; 8 tests incl. real-process integration. Not yet containerized |
| Next.js frontend | Implemented and verified for: search, listing detail, auth, owner/broker/tenant/FM/admin screens (8 component tests + 2 Playwright E2E passing incl. full lease lifecycle). Analytics screen done (owner/broker/admin). Gaps: documents UI, real map, broker/FM assignment UI, notifications, profile |
| Workers (Postgres-backed queue: notify, sweep, rent reminders, reconciliation; retries/backoff/dead-letter/admin retry; health+metrics) | Completed and verified (13 tests, live process run, E2E). Redis/BullMQ not used (not installed). Graceful-shutdown code present but unverified on Windows |
| Docker / Compose | Not started (Docker not installed on this machine, cannot be verified here) |
| OpenAPI 3.1 + Swagger UI + Postman collection | Completed and verified (drift guard, schema contract tests, Newman 41 req / 59 assertions / 0 failed). Some list-response schemas are loose |
| CI/CD, Git governance docs | Not started |
| Deployment, demo video, explanation PDF, incident reports | Not started |

Run: `npm install`, `npm run db:migrate`, `npm run api:dev`; tests: `npm run api:test` (uses TEST_DATABASE_URL; wipes that DB).
