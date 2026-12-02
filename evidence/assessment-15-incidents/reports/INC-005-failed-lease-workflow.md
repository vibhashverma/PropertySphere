# INC-005 — Failed lease workflow

**Reported symptom:** "A lease is stuck and nobody can tell why." / "A lease for dates in the past went active."
**Status:** fixed · **Nature:** genuine defects · **Date:** 2026-12-02

## Findings (before the fix)
| # | Finding | Evidence |
|---|---|---|
| a | **Declined signature is a dead end.** `send-for-signature` on a declined lease was a no-op; the only exit was terminating the lease. | `after decline: pending_signature / declined` · `resend -> 200 declined` |
| b | **An out-of-order "signed" event overturned a decline** (a later event id for the same lease flipped `declined → signed`). | `stale signed after declined -> 200 {"received":true,"duplicate":false}` |
| c | **A lease whose term had already ended could be activated**, producing a past rent schedule that the hourly sweep then flipped to `expired`/`overdue`. | `activate past-term lease -> 201 active` |
| d | **Failed activations left no trail.** The transaction rolled back (good) but nothing recorded *why* — only a 409 in the request log. | no `lease.activation_rejected` rows |
| e | *Latent*: a naive "re-send" would have been silently swallowed, because the sandbox provider's event id was per-lease (`sbx-sign-<lease>`), so the second attempt's signature looked like a duplicate of the first. Found while designing (a). | see fix |

## Root cause
The signature step was modelled as a one-way path (`sent → signed|declined`) with no recovery transition and no check that an event answers the **currently outstanding** request; activation validated approval and overlap but not the lease dates against today; failures were not persisted.

## Fix (migration 003: `leases.signature_attempt`)
- `send-for-signature` on a declined lease starts a **new attempt** (`signature_attempt+1`, history: "re-sent after declined signature"). Provider event ids are per attempt.
- The e-sign webhook accepts an event only while the request is `sent`; otherwise `409 invalid_state` (the event is not recorded, so the provider's retry stays consistent).
- Activation refuses `lease_period_ended` when `end_date < today`.
- Every 409 rejection of an activation is written to `audit_logs` as `lease.activation_rejected {code,message}` with the request id (the failed transaction itself leaves no rent rows and no state change).
- UI: "Re-send for signature" button when declined.

## Regression tests
declined → re-send → tenant signs attempt 2 (`duplicate:false`) → activate 201 → history shows the re-send · stale `signed` after `declined` → 409 and still `declined` · past-term lease → 409 `lease_period_ended`, 0 rent rows, status unchanged, audit row present.
After-fix excerpt: `resend -> 200 sent` · `stale signed after declined -> 409 invalid_state` · `activation rejection audit: {"code":"lease_period_ended"}`.

## Investigation runbook for a stuck lease
```sql
SELECT status, signature_status, signature_attempt FROM leases WHERE id = '<id>';
SELECT at, from_status, to_status, reason FROM lease_history WHERE lease_id='<id>' ORDER BY id;
SELECT at, detail->>'code' AS code, request_id FROM audit_logs WHERE action='lease.activation_rejected' AND entity_id='<id>';
SELECT payload FROM webhook_events WHERE provider='esign' AND payload->>'leaseId'='<id>' ORDER BY received_at;
```
Typical outcomes: `declined` → re-send; `sent` for days → check the provider/webhook; `contract_incomplete`/`application_not_approved`/`lease_overlap` → fix the cause shown in the audit row.

## Prevention
State-based acceptance of provider events (never trust arrival order), per-attempt provider ids, date sanity at the activation boundary, and a durable record of every refused activation.

**Limitation:** the e-signature provider is a sandbox simulation; real providers also send *voided/expired/viewed* events that are not modelled. No automatic reminder/escalation exists for leases stuck in `sent`.
