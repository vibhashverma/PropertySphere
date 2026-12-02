import { defineConfig } from '@playwright/test';

// NOTE: Next bakes rewrites at build time, so API_URL must be set when building.
// Dedicated ports (3200 web / 4200 API) so this never collides with other local dev servers.
const WEB = 3200, API = 4200;
export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${WEB}`, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  webServer: [
    { command: 'npm run start', cwd: '../property-api', env: { PORT: String(API) }, url: `http://localhost:${API}/ready`, reuseExistingServer: false, timeout: 60_000 },
    { command: 'npm run build && npm run start', cwd: '.', env: { API_URL: `http://localhost:${API}` }, url: `http://localhost:${WEB}`, reuseExistingServer: false, timeout: 240_000 },
  ],
});
