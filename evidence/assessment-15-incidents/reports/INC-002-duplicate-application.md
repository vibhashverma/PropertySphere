# INC-002 — Duplicate application

**Reported symptom:** "Applicants appear twice for the same unit" / "I retried after a timeout and got an error — did it go through?"
**Status:** fixed · **Nature:** genuine defects (retry semantics, duplicate visits) **plus an injected fault** (database restored without its unique index) · **Date:** 2026-12-02

## What was already protected
A partial unique index `applications_open_uq (unit_id, applicant_id) WHERE status IN (submitted, under_review, approved)` makes duplicate open applications impossible; five concurrent submits already produced exactly one row.

## Findings
| # | Finding | Evidence (before) |
|---|---|---|
| a | **Retry after timeout is ambiguous.** The second identical request returned `409 duplicate_application`, so a client cannot tell whether its first attempt succeeded. | `first 201 retry 409 duplicate_application` |
| b | **Double-clicked visit request created 3 visits.** No uniqueness on visits. | `[snapshot] visits:` 3 rows, same listing/tenant/time |
| c | **Nothing notices a missing safety index.** If a restore/migration drops `applications_open_uq`, duplicates are created silently and `/ready` stays green. | *(injected)* `statuses with index missing: [201,201,201]`, `/ready -> 200` |

## Investigation (part c, the injected fault)
`DROP INDEX applications_open_uq;` simulates restoring a backup taken before the index existed. Three concurrent submits → 3 `submitted` rows for one applicant/unit. Re-creating the index fails with `23505` until the duplicates are resolved — which is the operational trap: the fix cannot be "just recreate the index".

## Root cause
(a,b) no idempotent contract and no uniqueness for visits. (c) the application relies on database constraints for integrity but never verifies they exist.

## Fix
- `Idempotency-Key` on `POST /applications` (`applications_idem_uq`): same key + same body → **200 with the original** (`replay:true`), same key + different body → `409 idempotency_mismatch`; concurrent twins converge on one row. The replay is decided before availability checks, so a retry still succeeds after the unit was let.
- `visits_open_uq` + `409 duplicate_visit`.
- `/ready` verifies the required indexes (`REQUIRED_INDEXES`) and returns `503 {"status":"schema_drift","missing":[…]}`; the deploy script's readiness gate then stops the rollout.
- Recovery tool `dedupeOpenApplications` / `npm run db:dedupe-applications` (`DRY=1` to count): keeps the **earliest** open application per unit+applicant, withdraws the rest with an `application_history` row each, never deletes.
- UI sends one idempotency key per form fill.

## Regression tests
retry returns original; same key/different body → 409; 5 concurrent same-key submits → 1 row, 1 id; 3 concurrent visits → 1 row; drift scenario: duplicates → `/ready` 503 → index creation fails → dedupe (`withdrawn: 2`, history written) → index restored → `/ready` 200.
After-fix excerpt: `[observed] /ready -> 503 {"status":"schema_drift","missing":["applications_open_uq"]}` · `dedupe result: {"withdrawn":2}`.

## Prevention
Drift detection on every readiness probe; migrations are numbered/append-only (docs/git-governance.md); CI recreates the schema from scratch each run.

## Recovery runbook
1. `GET /ready` shows `missing`. 2. `DRY=1 npm run db:dedupe-applications` to size the problem. 3. Run without `DRY`. 4. Re-create the index (statement is in migration 001). 5. Confirm `/ready` is 200. 6. Review withdrawn applicants and notify if needed.

**Trade-off:** `/ready` failing closed removes the instance from rotation. That is intentional (integrity over availability) but means a dropped index causes an outage until fixed.
