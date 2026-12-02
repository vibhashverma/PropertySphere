# INC-004 — Document exposure

**Reported symptom (scenario):** "Someone who should no longer have access downloaded tenant documents."
**Status:** fixed · **Nature:** the document *authorization* held up under probing; a genuine **revocation gap** was found · **Severity:** Critical class (privacy) · **Date:** 2026-12-02

## What was probed and held
| Probe | Result (before the fix) |
|---|---|
| Stranger tenant / unrelated owner / facility manager downloads an application document | 404 for all three, each denial audited as `document.denied` |
| Upload to someone else's application; path-traversal filename | rejected |
| Every upload/download/denial attributable (actor + request id) | yes — see the "who touched the document" snapshot |
| Tokens, passwords, document bytes or base64 in structured logs (production log mode) | **none** |

## Finding (genuine)
1. **A live session could not be cut off.** There was no way to disable an account (`POST /auth/admin/users/:id/deactivate → 404`). Even a direct database change would not help: access tokens live 15 minutes and `authenticate` trusted the role *inside the token*. A departed broker, or a demoted user, kept full access to everything their token allowed (including documents) for up to 15 minutes, and a demoted owner kept owner powers for the same window.

## Root cause
Stateless JWT authentication with no server-side check of account state, plus no administrative revocation action.

## Fix
- `authenticate` loads the account from the database on every request (one primary-key lookup): disabled accounts get `401 account_disabled` immediately; the **role is taken from the database**, not the token, so demotions apply instantly.
- `POST /auth/admin/users/:id/deactivate` (admin only; cannot deactivate yourself): sets `active=false`, revokes all refresh tokens, audits. `…/reactivate` restores access.
- UI: Disable / Re-enable in the admin Users screen (with confirmation).

## Regression tests
deactivated user's **unexpired token** → 401 on documents and every other route; login and refresh refused; refresh tokens revoked; reactivation restores access · non-admin cannot deactivate; self-deactivation → 409 · a demoted owner immediately gets 403/404 · blast-radius query returns `upload, download, download, denied` with actors and request ids · log-hygiene test (no token/secret/content in logs).
After-fix excerpt: `deactivate -> 204` · `download with the old token after deactivation -> 401 account_disabled`.

## Investigation runbook (blast radius)
```sql
-- who downloaded document <id> or anything for a given user, and from which request
SELECT at, actor_id, action, entity_id, request_id FROM audit_logs
WHERE action IN ('document.download','document.denied') AND at > now() - interval '24 hours'
  AND (actor_id = '<user id>' OR entity_id = '<document id>') ORDER BY at;
```
Then: deactivate the account, review `document.denied` bursts (enumeration attempts), rotate `JWT_SECRET` only if a token *leak* (not a departure) is suspected.

## Prevention / trade-offs
- Per-request DB lookup costs one indexed query; acceptable at this scale (a short-TTL cache would reintroduce a revocation window).
- Documents are served only through the authorized API (no public storage URL), always as `attachment` + `nosniff`.

**Limitations:** documents live on a local-disk adapter, not object storage with signed URLs; there is no malware scanning or content-type validation of uploads; no automated anomaly alerting on `document.denied`.
