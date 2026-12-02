import { defineConfig } from '@playwright/test';

// NOTE: Next bakes rewrites at build time, so API_URL must be set when building.
// Dedicated ports (3200 web / 4200 API) so this never collides with other local dev servers.
const WEB = 3200, API = 4200, ANALYTICS = 8200;
export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${WEB}`, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  webServer: [
    { command: process.platform === 'win32' ? '"./.venv/Scripts/python.exe" -m uvicorn app.main:app --port 8200 --log-level warning' : '.venv/bin/python -m uvicorn app.main:app --port 8200 --log-level warning', cwd: '../property-analytics', url: `http://localhost:${ANALYTICS}/ready`, reuseExistingServer: false, timeout: 60_000 },
    { command: 'npm run worker', cwd: '../property-api', env: { WORKER_PORT: '4301', WORKER_POLL_MS: '300' }, url: 'http://localhost:4301/ready', reuseExistingServer: false, timeout: 60_000 },
    { command: 'npm run start', cwd: '../property-api', env: { PORT: String(API), ANALYTICS_URL: `http://localhost:${ANALYTICS}` }, url: `http://localhost:${API}/ready`, reuseExistingServer: false, timeout: 60_000 },
    { command: 'npm run build && npm run start', cwd: '.', env: { API_URL: `http://localhost:${API}` }, url: `http://localhost:${WEB}`, reuseExistingServer: false, timeout: 240_000 },
  ],
});
