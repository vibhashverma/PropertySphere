# Incident simulations (Assessment 15)

Five production-style incidents were investigated end to end: **reproduce → inspect data/logs → root cause → fix → regression test → prevention/recovery**.

| ID | Incident | Nature | Severity | Report |
|---|---|---|---|---|
| INC-001 | Incorrect availability | genuine defect found | High (wasted applicant effort; stale pipeline; data integrity unaffected thanks to the DB guard) | [INC-001](INC-001-incorrect-availability.md) |
| INC-002 | Duplicate application | genuine retry/double-click defects **+ injected fault** (restored DB missing its unique index) | High (integrity) | [INC-002](INC-002-duplicate-application.md) |
| INC-003 | Rent payment mismatch | genuine defects | **Critical** (financial integrity) | [INC-003](INC-003-rent-payment-mismatch.md) |
| INC-004 | Document exposure | genuine gap (no way to cut off a live session); the document authorization itself held up | **Critical** class (privacy) | [INC-004](INC-004-document-exposure.md) |
| INC-005 | Failed lease workflow | genuine defects | High | [INC-005](INC-005-failed-lease-workflow.md) |

## How the simulation was run (and what that does and does not prove)
1. The scenarios were written as tests of the **correct** behaviour and run against the code *as committed before the fixes*. The failures are the reproduction: `evidence/assessment-15-incidents/before-fix.txt` (15 of 18 failed; each prints the observed response and the database snapshot used for diagnosis).
2. Fixes were made, then the same tests passed: `after-fix.txt`.
3. The 3 scenarios that already passed are reported as **controls that held** (not as defects).
4. The full suite (76 API tests, 8 web tests, 2 browser E2E, Newman 42 requests) was re-run after the fixes.

**Honesty notes.** No real users or traffic were involved; "logs" are the structured request logs and the `audit_logs` table produced by the test runs. Only INC-002 part (c) is an *injected* fault (a dropped index); everything else was found by probing the real code. The partial-deposit guard (INC-003) has a test written after the fix; its pre-fix behaviour was established by reading the code (`deposit → held` regardless of amount), not by a failing run. Rows created before these fixes are **not** back-filled by a migration — each report includes the SQL to find them.

## Common investigation toolkit
- Every response has `x-request-id`; the same id is in the request log line and in `audit_logs.request_id`.
- `audit_logs` records: `document.upload|download|denied`, `lease.activate|activation_rejected`, `payment.mismatch|overpayment|late_settlement|expired|reconcile_mismatch`, `user.deactivate|reactivate`, `job.retry`.
- `GET /ready` fails closed with `schema_drift` when a safety constraint is missing; `GET /api/v1/admin/jobs?status=dead` shows failed background work.
- Worker `GET :4300/metrics` for queue depth and failure counts.

## Systemic lessons
1. **A business rule must live in one place.** Availability was a SQL fragment in search; every other entry point forgot it (INC-001).
2. **Client-visible failures need an idempotent contract.** A retry should return the original outcome, not an error (INC-002, INC-003).
3. **Defence in depth works only if drift is detected.** Constraints are the last line; `/ready` now verifies they exist (INC-002).
4. **Money paths must be bounded at both ends**: validate at creation *and* clamp at settlement, and keep a ledger that can be reconciled (INC-003).
5. **Authentication must be revocable.** Stateless tokens trade revocation for speed; we re-check the account on every request (INC-004).
6. **Every workflow needs an exit from every state**, and out-of-order events must be rejected by state, not trusted (INC-005).
