# Assessment 15 — incident simulation evidence

| File | What it is |
|---|---|
| `before-fix.txt` | Vitest run of `apps/property-api/test/incidents.test.ts` against the code **before** the fixes: 15 of 18 failed — each prints the observed response and DB snapshot (the reproduction) |
| `after-fix.txt` | Same tests after the fixes (19 tests; the 19th, partial-deposit, was added with the fix) — all pass |
| `../../docs/incidents/` | Incident reports INC-001…005 (reproduce, inspect, root cause, fix, regression test, prevention, recovery runbook) and the index with honesty notes |

Reading the "[observed]" and "[snapshot]" lines side by side (before vs after) shows each defect and its fix.
Logs/data inspected are the test runs' structured request logs and `audit_logs`/domain tables — no production data exists.
The pre-fix run did **not** include the partial-deposit test; see the INC-003 report.
