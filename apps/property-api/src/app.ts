import express from 'express';
import helmet from 'helmet';
import { pool } from './db/pool.js';
import { missingInvariants } from './db/maintenance.js';
import { errorHandler, log, requestId } from './lib/http.js';
import auth from './modules/auth.js';
import properties from './modules/properties.js';
import leasing from './modules/leasing.js';
import operations from './modules/operations.js';
import sandbox from './modules/sandbox.js';
import analytics from './modules/analytics.js';
import jobs from './modules/jobs.js';
import swaggerUi from 'swagger-ui-express';
import { buildOpenApi } from './docs/openapi.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.DOCS_ENABLED !== 'false') {
    // Docs are mounted before helmet: Swagger UI needs inline scripts that the default CSP blocks. Disable with DOCS_ENABLED=false.
    const spec = buildOpenApi();
    app.get('/openapi.json', (_req, res) => res.json(spec));
    app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'PropertySphere API' }));
  }
  app.use(helmet());
  app.use(requestId);
  // keep raw body for webhook HMAC verification
  app.use(express.json({ limit: '10mb', verify: (req, _res, buf) => { (req as any).rawBody = buf; } }));
  app.use((req, res, next) => {
    const t = Date.now();
    res.on('finish', () => log('info', 'request', { requestId: (req as any).id, method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - t }));
    next();
  });

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/ready', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      const missing = await missingInvariants(pool); // restored backup / manual change dropped a safety constraint?
      if (missing.length) { log('error', 'schema drift: required constraint missing', { missing }); return void res.status(503).json({ status: 'schema_drift', missing }); }
      res.json({ status: 'ready' });
    } catch { res.status(503).json({ status: 'db_unavailable' }); }
  });

  const v1 = express.Router();
  v1.use('/auth', auth);
  v1.use(properties);
  v1.use(leasing);
  v1.use(operations);
  v1.use(sandbox);
  v1.use(analytics);
  v1.use(jobs);
  app.use('/api/v1', v1);
  app.use((_req, res) => res.status(404).json({ error: { code: 'not_found', message: 'Route not found' } }));
  app.use(errorHandler);
  return app;
}
