import path from 'node:path';
import type { NextConfig } from 'next';

// Browser talks only to Next; /api/v1 is proxied to the Express API (no CORS needed, API stays private).
// NOTE: Next bakes rewrites at BUILD time, so API_URL must be present when `next build` runs (Docker: build arg).
const API = process.env.API_URL ?? 'http://localhost:4000';
const config: NextConfig = {
  // Container image only (NEXT_STANDALONE=1 in docker/web.Dockerfile): minimal self-contained server. Plain `next start` otherwise.
  ...(process.env.NEXT_STANDALONE === '1' ? { output: 'standalone' as const, outputFileTracingRoot: path.resolve(__dirname, '../..') } : {}),
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${API}/api/v1/:path*` }];
  },
  poweredByHeader: false,
};
export default config;
