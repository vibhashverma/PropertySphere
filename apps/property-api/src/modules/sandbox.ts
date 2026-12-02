/**
 * SANDBOX ONLY (SANDBOX_ENABLED=true). Lets the UI play the role of the e-signature / payment providers.
 * It signs a webhook body with the real HMAC secret and feeds it through the real webhook handlers,
 * so verification, de-duplication and reconciliation are exercised. Signatures are simulated and NOT legally binding.
 */
import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { HttpError, notFound, parse, uuid, wrap } from '../lib/http.js';
import { authenticate, me, requireRole } from '../lib/auth.js';
import leasing from './leasing.js';
import operations from './operations.js';

const r = Router();
r.use((_req, _res, next) => (process.env.SANDBOX_ENABLED === 'true' ? next() : next(new HttpError(404, 'not_found', 'Route not found'))));

function forward(router: any, path: string, body: object, req: any, res: any, next: any) {
  const raw = Buffer.from(JSON.stringify(body));
  req.rawBody = raw; req.body = body; req.url = path; req.originalUrl = path; req.method = 'POST';
  req.headers['x-signature'] = crypto.createHmac('sha256', process.env.WEBHOOK_SECRET!).update(raw).digest('hex');
  router.handle(req, res, next);
}

r.post('/sandbox/esign/:leaseId/sign', authenticate, requireRole('tenant'), wrap(async (req, res) => {
  const leaseId = parse(uuid, req.params.leaseId);
  const l = (await pool.query('SELECT tenant_id, signature_attempt FROM leases WHERE id=$1', [leaseId])).rows[0];
  if (!l || l.tenant_id !== me(req).id) throw notFound('Lease'); // only the tenant on the lease can "sign"
  await new Promise<void>((ok, bad) => forward(leasing, '/webhooks/esign', { eventId: `sbx-sign-${leaseId}-${l.signature_attempt}`, leaseId, status: 'signed' }, req, res, (e: any) => (e ? bad(e) : ok())));
}));

r.post('/sandbox/payments/:ref/settle', authenticate, requireRole('tenant'), wrap(async (req, res) => {
  const ref = z.string().min(1).max(60).parse(req.params.ref);
  const p = (await pool.query('SELECT p.amount, l.tenant_id FROM payments p JOIN leases l ON l.id=p.lease_id WHERE p.provider_ref=$1', [ref])).rows[0];
  if (!p || p.tenant_id !== me(req).id) throw notFound('Payment');
  await new Promise<void>((ok, bad) => forward(operations, '/webhooks/payments', { eventId: `sbx-pay-${ref}`, providerRef: ref, status: 'succeeded', amount: Number(p.amount) }, req, res, (e: any) => (e ? bad(e) : ok())));
}));
export default r;
