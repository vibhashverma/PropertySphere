# INC-001 — Incorrect availability

**Reported symptom:** "A unit shows as available / accepts applications although it is already let."
**Status:** fixed · **Nature:** genuine defect found by probing · **Date investigated:** 2026-12-02

## Impact
Public search correctly hid leased units, but three other entry points did not: the listing detail page, visit booking and application submission. A prospective tenant could book a visit and apply, a manager could approve and prepare a lease, and only the final *activation* refused (`lease_overlap`). Wasted effort and false promises; no double tenancy resulted (the activation check and the database exclusion constraint held).
Competing open applications also stayed open after a lease was activated.

## Reproduction (before the fix — `evidence/assessment-15-incidents/before-fix.txt`)
Unit with an **active** lease 2027-01-01…2027-12-31 and its listing still `published`:
```
[snapshot] active lease on unit: [{"status":"active","start_date":"2027-01-01","end_date":"2027-12-31"}]
[snapshot] listing still published: [{"status":"published"}]
search (city=Austin)               -> 0 results      (correct)
GET /listings/:id                  -> 200 {}         (no availability information at all)
POST visit / POST application      -> accepted       (should be refused)
[snapshot] competing applications after activation: [{"status":"submitted"},{"status":"submitted"}]
```

## Investigation
1. Compared the three flows with the search code: availability (`NOT EXISTS active lease with end_date >= available_from`) existed **only inside the search SQL** (`modules/properties.ts`).
2. Checked data: `SELECT … FROM applications a JOIN leases l ON l.unit_id=a.unit_id AND l.status='active' AND daterange(…) && daterange(…)` returned open applications overlapping an active lease — the stale pipeline.
3. Confirmed the last-line defences still worked: activation returned `409 lease_overlap`; the `leases_no_overlap_active` exclusion constraint rejected a raw insert.

## Root cause
The availability rule was implemented as a query fragment in one endpoint instead of a shared domain rule, and lease activation did not reconcile the rest of the pipeline.

## Fix
- `listingAvailable()` / `unitBusyDuring()` in `modules/leasing.ts`; listing detail now returns `available`.
- Visits: `409 unit_not_available` for a leased unit. Applications: `409 unit_not_available` when an active lease **overlaps the requested dates** (later, non-overlapping dates remain bookable).
- Activation (same transaction): overlapping open applications → `rejected` (with reason, history row and a notification job); lease drafts built on them → `terminated`.
- UI: banner on the listing page; apply/visit forms hidden when leased.

## Regression tests (`test/incidents.test.ts`, `test/capstone.test.ts`)
detail/visit/apply refuse a leased unit · later dates still allowed · activation closes out only overlapping competitors and notifies them · the explicit `lease_overlap` guard still fires on resurrected stale state.

## Prevention
One predicate for availability used everywhere; the DB exclusion constraint remains the final guard; tests cover each entry point.

## Recovery for existing data
```sql
-- open applications that overlap an active lease (not their own)
SELECT a.id, a.status, a.unit_id FROM applications a
JOIN leases l ON l.unit_id=a.unit_id AND l.status='active' AND l.application_id IS DISTINCT FROM a.id
 AND daterange(a.desired_start,a.desired_end,'[]') && daterange(l.start_date,l.end_date,'[]')
WHERE a.status IN ('submitted','under_review','approved');
```
Review the rows, then reject them through the API (so history and notifications are written). Not auto-migrated.
