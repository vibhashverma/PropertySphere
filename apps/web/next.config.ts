import type { NextConfig } from 'next';

// Browser talks only to Next; /api/v1 is proxied to the Express API (no CORS needed, API stays private).
const API = process.env.API_URL ?? 'http://localhost:4000';
const config: NextConfig = {
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${API}/api/v1/:path*` }];
  },
  poweredByHeader: false,
};
export default config;
