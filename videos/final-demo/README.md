# Demo video

`PropertySphere_Project_Demo.mp4` — 5 min 52 s · 1280×720 · H.264 · captions only (no voice-over).

Recorded by Playwright against the real running stack (Next.js → Express → PostgreSQL, FastAPI analytics, worker) with synthetic data. The script is `apps/web/demo/demo.spec.ts`; the run completed successfully (`1 passed`).

Re-record: `cd apps/web && npx playwright test -c playwright.demo.config.ts` (needs the dev DB migrated + seeded and `apps/property-analytics/.venv`); the WebM lands in `apps/web/demo-results/` and was converted with `ffmpeg -c:v libx264 -crf 24 -pix_fmt yuv420p -movflags +faststart`.

Known limits: shorter than the brief's 8–15 minute target; no narration; does not show Docker/CI/deployment (not run) or the broker CRM / mobile layout; lists on screen include rows from earlier E2E runs.
