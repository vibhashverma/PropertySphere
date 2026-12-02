# web (Assessment 01 — Property frontend)

Next.js (App Router) + TypeScript + Tailwind v4 + TanStack Query + zod. All screens call the real Express API; nothing is mocked.

## Run (no Docker)
```
npm install                                  # repo root
npm run db:migrate && npm run db:seed        # dev DB + synthetic demo users
npm run api:dev                              # API on :4000 (set PORT to change)
cd apps/web && API_URL=http://localhost:4000 npm run build && npm start   # web on :3200
npm test                                     # 8 component/unit tests (Vitest + RTL)
npx playwright test                          # 2 E2E tests; boots FastAPI :8200 + API :4200 + web :3200 itself (needs apps/property-analytics/.venv)
```
`API_URL` is read **at build time** (Next bakes rewrites). The browser only talks to Next; `/api/v1/*` is proxied to Express, so no CORS.

Demo logins (synthetic, password `Password123!`): owner@ broker@ fm@ admin@ tenant@ prospect@ `demo.test`.

## Screens
Public: search (keyword, type, rent, bedrooms, amenities, near-city radius, sort, pagination, location plot), listing detail (inquiry, visit booking, application).
Owner/Broker/Admin: Analytics (occupancy, arrears aging, maintenance cost, yield, labelled valuation estimate; market rent by area) � computed by FastAPI from DB rows via Express. Properties & units, listings (publish/close), inquiries, visits, applications (review/approve/reject-with-reason), leases (prepare → send for signature → activate → renew/terminate, history), maintenance (assign, resolve).
Tenant: visits, applications, My lease & rent (sandbox e-sign, deposit and rent payment), maintenance requests.
Facility manager: maintenance queue (start / resolve with cost). Admin: users, audit log.

## Decisions / trade-offs
- Sidebar visibility is UX only; every action is authorized by the API (e2e checks a cross-user lease read returns 404).
- Tokens in localStorage with automatic single refresh-and-retry on 401 (simple; XSS-exposed — mitigate with CSP in deployment; httpOnly cookies are the stronger alternative).
- Client validation (zod) is for UX; the server re-validates everything and its errors are shown safely (no stack traces).
- Accessibility: labelled inputs, `aria-invalid` + `role=alert` errors, skip link, `aria-current`, keyboard-operable confirm dialog (Esc), `aria-live` toasts.

## Known limitations (honest)
- No real map: results use a simple SVG marker plot; no map-tile provider is integrated.
- No UI yet for: document upload/download, assigning brokers/facility managers to properties (API exists), saved properties, notifications, profile page.
- Sandbox e-sign/payment buttons call dev-only `/sandbox/*` API routes (`SANDBOX_ENABLED=true`).
