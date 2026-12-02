import { defineConfig } from '@playwright/test';

// Records the demo video: the same real stack as the E2E run (FastAPI 8200, API 4200, worker, web 3200), captured at 1280x720.
// Run:  npx playwright test -c playwright.demo.config.ts     (needs apps/property-analytics/.venv and a migrated + seeded dev DB)
const WEB = 3200, API = 4200, ANALYTICS = 8200;
export default defineConfig({
  testDir: './demo',
  outputDir: './demo-results',
  timeout: 25 * 60_000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB}`,
    viewport: { width: 1280, height: 720 },
    video: { mode: 'on', size: { width: 1280, height: 720 } },
    launchOptions: { slowMo: 140 },
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    screenshot: 'only-on-failure',
  },
  webServer: [
    { command: process.platform === 'win32' ? '"./.venv/Scripts/python.exe" -m uvicorn app.main:app --port 8200 --log-level warning' : '.venv/bin/python -m uvicorn app.main:app --port 8200 --log-level warning', cwd: '../property-analytics', url: `http://localhost:${ANALYTICS}/ready`, reuseExistingServer: false, timeout: 60_000 },
    { command: 'npm run worker', cwd: '../property-api', env: { WORKER_PORT: '4301', WORKER_POLL_MS: '300' }, url: 'http://localhost:4301/ready', reuseExistingServer: false, timeout: 60_000 },
    { command: 'npm run start', cwd: '../property-api', env: { PORT: String(API), ANALYTICS_URL: `http://localhost:${ANALYTICS}` }, url: `http://localhost:${API}/ready`, reuseExistingServer: false, timeout: 60_000 },
    { command: 'npm run build && npm run start', cwd: '.', env: { API_URL: `http://localhost:${API}` }, url: `http://localhost:${WEB}`, reuseExistingServer: false, timeout: 240_000 },
  ],
});
