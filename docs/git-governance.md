# Git collaboration & governance (Assessment 10)

## Branching
- `main` is always releasable and **protected**. Work happens on short-lived branches: `feat/<area>-<summary>`, `fix/<issue#>-<summary>`, `chore/…`, `docs/…`, `db/<summary>` (migrations).
- Squash-merge PRs; the squash title follows Conventional Commits (`feat(leases): reject overlapping activation`).

## Protection rules for `main` (apply with `scripts/apply-branch-protection.sh OWNER/REPO`)
Require a PR with ≥ 1 approving review · dismiss stale approvals on new commits · require Code Owner review · require status checks **`Lint & typecheck`, `API tests…`, `Analytics service tests`, `Web tests & build`, `End-to-end…`, `Secret scan`, `Dependency audit`** to pass and the branch to be up to date · require conversation resolution · linear history · no force-push, no deletion · include administrators.
*Status: the script exists but has not been run (no GitHub remote yet).*

## Pull requests
`.github/pull_request_template.md` enforces the checklist: tests (success / invalid / authorization / failure), server-side authorization, data integrity, API docs regenerated, migration rules, no secrets, sandbox labelling. Reviewers use the same list; security-sensitive paths require Code Owner review (`CODEOWNERS`, owners to be filled in).

## Migration governance
1. Migrations are **numbered, append-only SQL** in `database/migrations/NNN_name.sql`. An applied migration is never edited — add a new one.
2. Each file runs in one transaction via the runner (`schema_migrations` records it); failures roll back completely.
3. **Expand / contract** so rolling the app back stays safe: release N adds nullable columns/tables (expand); release N+1 starts using them; a later release removes the old structure (contract). Never rename/drop in the same release that stops using it.
4. PRs touching `database/migrations/` need a DB-owner review and must state: lock impact on large tables, backfill plan, rollback/recovery plan.
5. Constraints that protect business invariants (e.g. `leases_no_overlap_active`) are never dropped without an explicit decision recorded in DECISIONS.md.
6. CI runs every migration from scratch on a clean PostgreSQL for every PR (the API test suite does this in its global setup).

## Releases
Semantic versioning, annotated tags `vMAJOR.MINOR.PATCH` created from `main` after staging is green. A tag triggers `delivery.yml`: images are tagged with the version, then production deploy waits for manual approval. Release notes list migrations and any config changes. Hotfix: branch from the tag, PR to `main`, tag a patch.

## Issues
Templates for bugs (severity: security/data-integrity = critical) and tasks (acceptance criteria incl. failure paths, linked assessment). Labels: `bug`, `enhancement`, `security`, `db`, `blocked`. Every PR links its issue (`Closes #n`).

## Dependency & secret hygiene
Dependabot (npm, pip, docker, actions) weekly; gitleaks on every PR and full history; `.env*` ignored; only placeholder `.env.example` / `.env.docker.example` committed.
