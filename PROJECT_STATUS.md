# PropertySphere â€” Status (honest)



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


| OpenAPI 3.1 + Swagger UI + Postman collection | Completed and verified (drift guard, schema contract tests, Newman 41 req / 59 assertions / 0 failed). Some list-response schemas are loose |

| Docker (3 Dockerfiles, Compose, Caddy HTTPS, health checks, private DB) | Base + Azure profile built and run on the Azure VM (2026-12-06), all services healthy. The registry-based `docker-compose.prod.yml` profile has not been run |

| CI/CD (ci, security, delivery workflows) | All three pass on GitHub (commit 803f61d, 2026-12-06): lint/tests/E2E, security scans, image build + Trivy gate + push to GHCR, Compose smoke test. First Delivery runs failed (unresolvable scanner version, then fixable image vulnerabilities; both fixed). Staging and production deploy jobs are skipped (not configured); the Azure demo is deployed separately |

| Git governance (protection script, PR/issue templates, CODEOWNERS placeholders, migration rules, Dependabot) | Repository on GitHub; Dependabot is opening pull requests; branch-protection script **not applied** |

| Incident simulations (5) with reproduction, RCA, fixes, regression tests, runbooks (docs/incidents, evidence/assessment-15-incidents) | Completed and verified locally. 15 of 18 scenarios failed pre-fix (genuine defects; INC-002(c) is an injected fault), all fixed; 76 API tests pass. Pre-existing bad data is not auto-migrated (SQL provided in each report) |
| Complete project explanation PDF (reports/project-explanation: 54 pages, TOC page numbers verified, diagrams generated from code/DB, honest status) | Completed and verified (rendered and inspected) |
| Demo video (videos/final-demo): real-stack Playwright recording, 5 min 52 s, captions only | Recorded and frame-checked. Below the 8-15 min target; no voice-over; omits Docker/CI/deployment (not run) |
| Deployment (Azure VM, HTTPS, backup + restore drill, reboot test) | Demo instance deployed and verified: [docs/deployment/azure.md](docs/deployment/azure.md). No monitoring/alerting, no off-site backups, sandbox integrations |



Run: `npm install`, `npm run db:migrate`, `npm run api:dev`; tests: `npm run api:test` (uses TEST_DATABASE_URL; wipes that DB).

