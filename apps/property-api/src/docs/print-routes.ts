import { createApp } from '../app.js';
import { listRoutes } from './routes.js';
for (const r of listRoutes(createApp())) console.log(r.method, r.path);
process.exit(0);
