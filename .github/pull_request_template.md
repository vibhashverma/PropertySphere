## What and why
<!-- Link the issue: Closes #123. Describe the behaviour change, not the diff. -->

## How it was verified
- [ ] Unit / API tests added or updated (success path, invalid input, authorization or boundary case, one failure path)
- [ ] `npm run lint`, `npm run typecheck`, `npm run api:test`, `npm run web:test` pass locally
- [ ] Manually exercised (screenshots / request IDs / logs below)

## Risk checklist
- [ ] **Authorization** enforced on the server for every new/changed endpoint (ownership / lease relationship checked; other users get 404)
- [ ] **Data integrity**: transactions, constraints, idempotency/retry behaviour considered (concurrency noted below)
- [ ] **API contract**: routes documented — ran `npm run docs:generate` and committed `docs/api/*`
- [ ] **Migration** (if any): new numbered file only (never edited an applied one), backwards-compatible with the previous release (expand/contract), rollback/recovery noted
- [ ] No secrets, real personal data or production endpoints added; `.env.example` updated for new config
- [ ] Mocked / sandbox behaviour is labelled as such in code and docs

## Notes for reviewers
<!-- Trade-offs, alternatives rejected, known limitations, follow-ups -->
