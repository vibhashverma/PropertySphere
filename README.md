# PropertySphere

Property listings, rental lifecycle & facility-management platform (Project 13). Synthetic data and **sandbox** integrations only.

## Live demo

**https://propertysphere-7b674f.koreacentral.cloudapp.azure.com**

| Demo ID | Password | Role |
|---|---|---|
| `owner@demo.test` | `OwnerDemo-1195e5aa` | Property owner |

Shared public demo account: use synthetic data only. Payments and e-signature are sandbox simulations, nothing is legally binding or charged, and the data may be reset at any time.
To try the tenant side, register a new account on the site. Details: [Azure deployment notes](docs/deployment/azure.md).

| Service | Tech | Path |
|---|---|---|
| Web UI | Next.js (App Router), TypeScript, Tailwind, TanStack Query | `apps/web` |
| Business API + worker | Node 22, Express, PostgreSQL (`pg`), zod | `apps/property-api` |
| Analytics / geospatial | Python 3.13, FastAPI, Pydantic | `apps/property-analytics` |
| Database | PostgreSQL 18 (system of record) | `database/migrations` |

Status and honest limitations: [PROJECT_STATUS.md](PROJECT_STATUS.md) · decisions: [DECISIONS.md](DECISIONS.md) · API docs: [docs/api](docs/api/README.md) · workers: [apps/property-api/WORKERS.md](apps/property-api/WORKERS.md)

## Run WITHOUT Docker (Windows / macOS / Linux)

Prerequisites: Node ≥ 22, Python ≥ 3.12, PostgreSQL ≥ 15 (needs the `btree_gist` extension — part of standard contrib).

```bash
# 1. database (psql as a superuser)
CREATE ROLE propertysphere LOGIN PASSWORD '<choose>';
CREATE DATABASE propertysphere OWNER propertysphere;
CREATE DATABASE propertysphere_test OWNER propertysphere;     -- tests WIPE this database

# 2. configuration (never commit .env)
cp .env.example .env        # fill DATABASE_URL, TEST_DATABASE_URL, JWT_SECRET, WEBHOOK_SECRET

# 3. install + schema + synthetic demo data
npm install
npm run db:migrate && npm run db:seed          # demo logins: owner@ broker@ fm@ admin@ tenant@ prospect@ demo.test / Password123!

# 4. analytics service
cd apps/property-analytics && python -m venv .venv && .venv/Scripts/python -m pip install -r requirements.txt   # (bin/ on macOS/Linux)
.venv/Scripts/python -m uvicorn app.main:app --port 8000 &
cd ../..

# 5. API, worker, web (three terminals)
npm run api:dev                                   # http://localhost:4000  (Swagger UI at /docs)
npm run worker -w apps/property-api               # background jobs
cd apps/web && API_URL=http://localhost:4000 npm run build && npm start     # http://localhost:3200
```
`API_URL` is baked into the Next build (rewrites are evaluated at build time).

### Tests
```bash
npm run lint && npm run typecheck
npm run api:test                    # Vitest + Supertest on propertysphere_test (also spawns the real FastAPI if the venv exists)
npm run web:test                    # Vitest + React Testing Library
cd apps/property-analytics && .venv/Scripts/python -m pytest && .venv/Scripts/python benchmark.py
cd apps/web && npx playwright install chromium && npx playwright test      # full-stack E2E
```

## Run WITH Docker
```bash
cp .env.docker.example .env         # set POSTGRES_PASSWORD / JWT_SECRET / WEBHOOK_SECRET (openssl rand -hex 32)
docker compose up -d --build --wait # postgres → migrate → api/worker/analytics → web
docker compose --profile seed run --rm seed
# web http://localhost:3000   api http://localhost:4000   (loopback only)  — postgres is NOT published
docker compose --profile backup run --rm backup       # ./backups/*.sql.gz
```
Production-like (registry images, HTTPS via Caddy, sandbox + Swagger OFF): see [docs/deployment/docker-and-ci.md](docs/deployment/docker-and-ci.md).

## Repository map
`apps/` services · `database/` migrations + seeds · `docker/` Dockerfiles + Caddyfile · `.github/` CI/CD, security, templates · `docs/` API, deployment, git governance · `evidence/` real test/run output per assessment · `scripts/` deploy.

## Integrations — what is real vs simulated
Payments, e-signature and email are **sandbox simulations** (signed-webhook handling, idempotency and reconciliation are real; no provider exists). Documents use a **local-disk** adapter. Maps: no tile provider (plotted markers only). Redis/BullMQ is **not used**; jobs run on a PostgreSQL-backed queue (see DECISIONS.md).
