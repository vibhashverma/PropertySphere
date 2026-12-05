# Docker, CI/CD and deployment (Assessments 09 · 10 · 11 · 14 prep)

## Update 2026-12-06
Since this page was written, the images were built and run on an Azure VM ([azure.md](azure.md)) and the workflows ran on GitHub (current results in [PROJECT_STATUS.md](../../PROJECT_STATUS.md)). The table below records the earlier static verification.

## What was verified before the first real run
Docker is **not installed on the development machine**, so no image has been built and no container has run. What *was* verified:

| Item | How | Result |
|---|---|---|
| Dockerfiles | `hadolint` | clean |
| Compose files (base, override, prod) | `check-jsonschema` against the compose-spec schema | valid |
| GitHub workflows | `actionlint` (+ shellcheck on `run:` blocks) and GitHub workflow JSON schema | clean |
| `scripts/deploy.sh` | `shellcheck`, `bash -n` | clean |
| What the images run | API compiled with `tsc` and started as `node dist/server.js`, `dist/jobs/worker.js`, `dist/db/migrate.js` against PostgreSQL; Next **standalone** server started and served `/login` + static assets | works |
| Lint / types / tests / audit | `eslint`, `tsc`, `ruff`, Vitest, pytest, `npm audit`, `pip-audit` (also what CI runs) | pass |

**Not verified:** `docker build`, `docker compose up`, container health checks, the CI workflows actually running on GitHub, image scanning, SSH deployment, HTTPS issuance. The first real run is `delivery.yml → compose-smoke`, which builds the stack, seeds it, curls every layer and runs the Postman journey against the containers.

## Images (`docker/*.Dockerfile`, build context = repo root)
| Image | Notes |
|---|---|
| `api` | multi-stage; prod-only `node_modules`; compiled JS; non-root (uid 1000); same image runs `server`, `worker`, `migrate`, `seed` |
| `web` | Next standalone output; `API_URL` build arg (baked into rewrites) |
| `analytics` | python slim, non-root, runtime deps only |

## Compose design
- **Private database**: PostgreSQL is only on the `internal` `backend` network and publishes no port. Analytics and the worker are also internal-only.
- **Health checks** on every service; `depends_on: condition: service_healthy / service_completed_successfully` orders postgres → migrate → api/worker → web.
- **Hardening**: read-only root filesystems (+ `/tmp` tmpfs), `cap_drop: ALL`, `no-new-privileges`; only `/data/storage` (documents) and `pgdata` are writable volumes.
- **Graceful shutdown**: `stop_grace_period` 20 s (API) / 30 s (worker). Windows-Node cannot demonstrate SIGTERM handling, Linux containers can.
- **Config without secrets in git**: required variables use `${VAR:?}`; `.env`, `.env.prod` are gitignored; `.env.docker.example` has placeholders. Environments: *local* (`docker-compose.override.yml`: sandbox + Swagger on, ports on loopback), *CI/staging-like* (generated ephemeral env), *production-like* (`docker-compose.prod.yml`: registry images, sandbox/Swagger off, Caddy HTTPS, only 80/443 published).
- **Redis is intentionally absent** (jobs run on PostgreSQL — see DECISIONS.md). The brief lists Redis; this is a documented deviation, not an omission by accident.

## Pipelines (`.github/workflows`)
| Workflow | Trigger | Jobs |
|---|---|---|
| `ci.yml` | PR, push to main | lint+typecheck (ESLint, tsc, ruff) · API tests on PostgreSQL service incl. real FastAPI integration and "generated API docs are up to date" · analytics pytest + benchmark artifact · web tests + build · Playwright E2E of the whole stack |
| `security.yml` | PR, main, weekly | gitleaks · `npm audit` (prod, high+) · `pip-audit` · CodeQL (JS/TS, Python) |
| `delivery.yml` | main, `v*.*.*` tags | build each image → **Trivy scan before push** → push to GHCR → compose smoke test → deploy **staging** (main) / **production** (tags, behind manual approval) |

Real finding from running the same audits locally: `npm audit` flagged a high-severity `zod` DoS advisory in the API's zod 3.x; upgraded to zod 4 and re-ran all 57 API tests (pass) before wiring the gate.

### One-time GitHub setup (cannot be done from code)
1. Repo → Settings → Environments: create `staging`; create `production` with **Required reviewers**.
2. Variables: `STAGING_HOST`, `STAGING_DOMAIN`, `STAGING_KNOWN_HOSTS`, `PRODUCTION_*` equivalents, `DEPLOY_USER`. Secrets: `STAGING_SSH_KEY`, `PRODUCTION_SSH_KEY`. Deploy jobs are skipped while the `*_HOST` variable is unset.
3. Server: Docker + Compose ≥ 2.24, `/opt/propertysphere/.env.prod` (from `.env.docker.example`), `docker login ghcr.io` with a read-only token.
4. Branch protection: `scripts/apply-branch-protection.sh` (see git-governance.md).

## Deploy / rollback
`scripts/deploy.sh` copies compose files, pulls the tagged images, `up -d --wait`, checks HTTPS + API + worker readiness, records `.last_good_tag`, and on failure redeploys the previous tag. **Migrations are forward-only**, so a rollback only works when releases follow expand/contract (next section).

## Backups & restore
`docker compose --profile backup run --rm backup` → gzip `pg_dump`. Restore: `gunzip -c backups/<file>.sql.gz | docker compose exec -T postgres psql -U $POSTGRES_USER -d $POSTGRES_DB` into an **empty** database. A restore test has not been run yet (needs Docker or a second Postgres) and is required evidence for Assessment 14.
