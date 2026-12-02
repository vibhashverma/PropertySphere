import { defineConfig } from 'vitest/config';
import fs from 'node:fs';

// load repo-root .env for local runs (CI provides real env vars)
const envFile = new URL('../../.env', import.meta.url);
if (fs.existsSync(envFile)) for (const l of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
process.env.NODE_ENV = 'test';

export default defineConfig({
  test: { globalSetup: ['./test/globalSetup.ts'], fileParallelism: false, testTimeout: 20000, hookTimeout: 20000, env: { NODE_ENV: 'test', SANDBOX_ENABLED: 'true', DATABASE_URL: process.env.DATABASE_URL!, JWT_SECRET: process.env.JWT_SECRET!, WEBHOOK_SECRET: process.env.WEBHOOK_SECRET! } },
});
