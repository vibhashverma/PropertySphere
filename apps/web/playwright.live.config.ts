import { defineConfig } from '@playwright/test';

// Runs the same E2E journey against an already deployed demo instance (sandbox enabled, seeded).
//   LIVE_URL=https://host DEMO_PASSWORD=... npx playwright test -c playwright.live.config.ts
// It creates synthetic records on the target. Never point it at a real production system.
const baseURL = process.env.LIVE_URL;
if (!baseURL) throw new Error('Set LIVE_URL');
export default defineConfig({
  testDir: './e2e',
  timeout: 240_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: [['list']],
  outputDir: 'test-results/live',
  use: { baseURL, screenshot: 'only-on-failure' },
});
