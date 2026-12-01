import { createApp } from './app.js';
import { pool } from './db/pool.js';
import { log } from './lib/http.js';

const port = Number(process.env.PORT ?? 4000);
const server = createApp().listen(port, () => log('info', 'property-api listening', { port }));

// Graceful shutdown: stop accepting, drain in-flight requests, close DB pool.
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    log('info', 'shutting down', { sig });
    server.close(async () => { await pool.end(); process.exit(0); });
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
