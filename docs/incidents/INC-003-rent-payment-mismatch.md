# INC-003 — Rent payment mismatch

**Reported symptom:** "Tenant paid but rent still shows unpaid" / "installment shows more paid than due" / "ledger and provider disagree".
**Status:** fixed · **Nature:** genuine defects · **Severity:** Critical (money) · **Date:** 2026-12-02

## Findings (before the fix)
| # | Finding | Evidence |
|---|---|---|
| a | A tenant could create a payment far above the installment. | `pay 99999 on a 1500 installment -> 201 ACCEPTED` |
| b | Two payments for the same installment both credited in full. | `installment after two settlements: paid_amount "3000.00", amount "1500.00"` |
| c | A provider "succeeded" callback arriving after the reconciler had **expired** the payment was dropped (`already_settled`): money received, rent still unpaid, no alert. | inferred from the old status handling (the pre-fix run stopped earlier, on a missing column); behaviour verified after the fix as `applied_late` |
| d | A partial deposit payment marked the deposit **held** (status set regardless of amount). | code read; test added with the fix (not reproduced pre-fix) |

## Investigation
- Ledger vs payments: `SELECT rs.id, rs.paid_amount, COALESCE(sum(p.amount),0) FROM rent_schedules rs LEFT JOIN payments p ON p.schedule_id=rs.id AND p.status='succeeded' GROUP BY rs.id HAVING rs.paid_amount <> sum(p.amount)` — the reconcile job's query — would have flagged (b) but only after the fact, and could not distinguish "credited" from "received".
- `audit_logs` (`payment.mismatch`) covered wrong-amount callbacks only.

## Root cause
No invariant "credited ≤ owed" at either end: creation did not look at the outstanding balance or in-flight payments, and settlement added the full amount unconditionally. The `failed` status conflated *expired*, *provider-failed* and *amount-mismatch*, so a legitimate late settlement was indistinguishable from a dead payment.

## Fix (migration 003: `payments.applied_amount`, `payments.failure_reason`)
- **Creation** (row-locked, serialized per installment/deposit): `already_paid`, `exceeds_outstanding` (counts payments still pending), `deposit_amount_mismatch` (deposit must be paid in full). Idempotent replay is decided *after* the lock.
- **Settlement** (locks the target again): credits `min(amount, still owed)`, stores it as `applied_amount`, and audits any excess as `payment.overpayment {owed, received, excess}` for a human refund.
- **Late settlement**: payments expired by the reconciler carry `failure_reason='expired'`; a matching `succeeded` callback is applied, audited (`payment.late_settlement`) and answers `applied_late`. A wrong-amount late callback is audited, not applied.
- **Reconciliation** now compares `paid_amount` with `sum(applied_amount)`, so excess/legacy rows cannot hide.

## Regression tests (6)
over-payment / paid / in-flight rejected · partial deposit rejected · late callback applied once and audited · two legacy overlapping pending payments settle to `paid_amount 1500.00` with one `payment.overpayment` audit row (`excess 1500.00`) and `payments.reconcile → mismatches: 0`.
After-fix excerpt: `pay 99999 … -> 409 exceeds_outstanding` · `late webhook -> applied_late` · `paid_amount = 1500.00 (installment amount 1500.00)`.

## Prevention
Two-sided bound (validate + clamp), a ledger column that records what was *actually* credited, hourly reconciliation that flags (never silently fixes) differences, and distinct failure reasons.

## Recovery for existing data
Legacy rows are backfilled (`applied_amount = amount` for succeeded) which preserves their historical over-credit; find them with:
```sql
SELECT id, amount, paid_amount FROM rent_schedules WHERE paid_amount > amount;
```
Refunds/credits are a business decision and are deliberately **not** automated.

**Limitation:** the payment provider is a sandbox simulation; real-provider behaviours (partial captures, chargebacks, currency) are not modelled.
