import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod';
import { pool, tx, type Q } from '../db/pool.js';
import { HttpError, conflict, notFound, parse, uuid, wrap } from '../lib/http.js';
import { audit, authenticate, me, propertyAccess, requireManage, requireRole, unitProperty, type AuthUser } from '../lib/auth.js';
import { enqueue } from '../jobs/queue.js';
import { managerScope, verifyHmac } from './leasing.js';

const r = Router();

/** Read access to a lease's financial data: the tenant on it, or a manager of its property. */
async function leaseReadable(db: Q, u: AuthUser, leaseId: string) {
  const l = (await db.query('SELECT * FROM leases WHERE id=$1', [leaseId])).rows[0];
  if (!l) throw notFound('Lease');
  if (u.role === 'tenant') { if (l.tenant_id !== u.id) throw notFound('Lease'); }
  else if (u.role === 'facility_manager') throw notFound('Lease');
  else await requireManage(db, u, l.unit_id);
  return l;
}

// ---------------- Rent & deposits ----------------
r.get('/leases/:id/rent-schedule', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); await leaseReadable(pool, me(req), id);
  res.json((await pool.query('SELECT * FROM rent_schedules WHERE lease_id=$1 ORDER BY due_date', [id])).rows);
}));
r.get('/leases/:id/deposit', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); await leaseReadable(pool, me(req), id);
  res.json((await pool.query('SELECT * FROM deposits WHERE lease_id=$1', [id])).rows[0] ?? null);
}));
r.get('/leases/:id/payments', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); await leaseReadable(pool, me(req), id);
  res.json((await pool.query('SELECT * FROM payments WHERE lease_id=$1 ORDER BY created_at', [id])).rows);
}));

// ---------------- Payments (SANDBOX provider; no real money) ----------------
// POST creates a pending payment (Idempotency-Key required). The sandbox provider then calls the HMAC-signed webhook.
const paySchema = z.object({ kind: z.enum(['rent', 'deposit']), leaseId: uuid, scheduleId: uuid.optional(), amount: z.number().positive().max(10_000_000) });
r.post('/payments', authenticate, requireRole('tenant'), wrap(async (req, res) => {
  const key = req.header('idempotency-key');
  if (!key || key.length > 100) throw new HttpError(400, 'idempotency_key_required', 'Idempotency-Key header is required');
  const b = parse(paySchema, req.body); const u = me(req);
  const l = await leaseReadable(pool, u, b.leaseId);
  if (l.status !== 'active') throw conflict('lease_not_active', 'Payments are only accepted on active leases');
  if (b.kind === 'rent') {
    if (!b.scheduleId) throw new HttpError(400, 'validation_error', 'scheduleId required for rent');
    const s = (await pool.query('SELECT 1 FROM rent_schedules WHERE id=$1 AND lease_id=$2', [b.scheduleId, b.leaseId])).rows[0];
    if (!s) throw notFound('Rent schedule');
  } else if (!(await pool.query('SELECT 1 FROM deposits WHERE lease_id=$1', [b.leaseId])).rows[0]) throw notFound('Deposit');
  const providerRef = 'sbx_' + crypto.randomBytes(8).toString('hex');
  const ins = await pool.query(
    `INSERT INTO payments(lease_id,schedule_id,kind,amount,provider_ref,idempotency_key,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (created_by, idempotency_key) DO NOTHING RETURNING *`, [b.leaseId, b.scheduleId ?? null, b.kind, b.amount, providerRef, key, u.id]);
  if (ins.rows[0]) return void res.status(201).json({ ...ins.rows[0], replay: false });
  const ex = (await pool.query('SELECT * FROM payments WHERE created_by=$1 AND idempotency_key=$2', [u.id, key])).rows[0];
  if (ex.lease_id !== b.leaseId || Number(ex.amount) !== b.amount || ex.kind !== b.kind)
    throw conflict('idempotency_mismatch', 'Idempotency-Key reused with a different request');
  res.status(200).json({ ...ex, replay: true });
}));

/** Sandbox payment-provider callback. Verified, de-duplicated by eventId, reconciled against the expected amount. */
r.post('/webhooks/payments', wrap(async (req, res) => {
  if (!verifyHmac((req as any).rawBody, req.headers['x-signature'] as string)) throw new HttpError(401, 'bad_signature', 'Invalid webhook signature');
  const b = parse(z.object({ eventId: z.string().min(1).max(100), providerRef: z.string().min(1), status: z.enum(['succeeded', 'failed']), amount: z.number().positive() }), req.body);
  const result = await tx(async (c) => {
    const ev = await c.query("INSERT INTO webhook_events(provider,event_id,payload) VALUES ('payments',$1,$2) ON CONFLICT DO NOTHING RETURNING 1", [b.eventId, JSON.stringify(b)]);
    if (!ev.rows[0]) return 'duplicate';
    const p = (await c.query('SELECT * FROM payments WHERE provider_ref=$1 FOR UPDATE', [b.providerRef])).rows[0];
    if (!p) throw notFound('Payment');
    if (p.status !== 'pending') return 'already_settled';
    if (b.status === 'failed') { await c.query("UPDATE payments SET status='failed' WHERE id=$1", [p.id]); return 'failed'; }
    if (Number(p.amount) !== b.amount) { // reconciliation mismatch: never apply money we cannot match
      await c.query("UPDATE payments SET status='failed' WHERE id=$1", [p.id]);
      await audit(c, null, 'payment.mismatch', 'payment', p.id, { expected: p.amount, received: b.amount });
      return 'mismatch';
    }
    await c.query("UPDATE payments SET status='succeeded' WHERE id=$1", [p.id]);
    if (p.kind === 'rent') {
      await c.query(
        `UPDATE rent_schedules SET paid_amount=paid_amount+$2,
           status=CASE WHEN paid_amount+$2 >= amount THEN 'paid' ELSE 'partial' END WHERE id=$1`, [p.schedule_id, p.amount]);
    } else await c.query("UPDATE deposits SET status='held', updated_at=now() WHERE lease_id=$1", [p.lease_id]);
    const t = (await c.query('SELECT tenant_id FROM leases WHERE id=$1', [p.lease_id])).rows[0];
    await enqueue(c, 'notify', { userId: t.tenant_id, kind: 'payment.received', title: 'Payment received', body: `We received your ${p.kind} payment of ${p.amount}.`, dedupeKey: `payment:${p.id}:received` }, { dedupeKey: `job:payment:${p.id}:received` });
    return 'applied';
  });
  res.json({ received: true, result });
}));

// ---------------- Maintenance ----------------
r.post('/maintenance', authenticate, requireRole('tenant'), wrap(async (req, res) => {
  const b = parse(z.object({ category: z.string().min(1).max(60), priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'), description: z.string().min(1).max(3000) }), req.body);
  const lease = (await pool.query("SELECT unit_id FROM leases WHERE tenant_id=$1 AND status='active' ORDER BY start_date DESC LIMIT 1", [me(req).id])).rows[0];
  if (!lease) throw new HttpError(403, 'no_active_lease', 'An active lease is required to submit maintenance requests');
  const row = await tx(async (c) => {
    const x = (await c.query('INSERT INTO maintenance_requests(unit_id,tenant_id,category,priority,description) VALUES ($1,$2,$3,$4,$5) RETURNING *', [lease.unit_id, me(req).id, b.category, b.priority, b.description])).rows[0];
    await c.query('INSERT INTO maintenance_history(request_id,actor_id,to_status) VALUES ($1,$2,$3)', [x.id, me(req).id, 'open']);
    return x;
  });
  res.status(201).json(row);
}));

r.get('/maintenance', authenticate, wrap(async (req, res) => {
  const u = me(req);
  const base = 'SELECT m.*, un.unit_number, p.name AS property_name, p.id AS property_id FROM maintenance_requests m JOIN units un ON un.id=m.unit_id JOIN properties p ON p.id=un.property_id WHERE ';
  const sql = u.role === 'tenant' ? 'SELECT m.*, un.unit_number, p.name AS property_name FROM maintenance_requests m JOIN units un ON un.id=m.unit_id JOIN properties p ON p.id=un.property_id WHERE m.tenant_id=$1 ORDER BY m.created_at DESC LIMIT 100'
    : u.role === 'facility_manager' ? `${base} EXISTS(SELECT 1 FROM property_facility_managers f WHERE f.property_id=p.id AND f.manager_id=$1) ORDER BY m.created_at DESC LIMIT 100`
    : `${base} ${managerScope(u.role)} ORDER BY m.created_at DESC LIMIT 100`;
  res.json((await pool.query(sql, [u.id])).rows);
}));

async function maintAccess(db: Q, u: AuthUser, id: string) {
  const m = (await db.query('SELECT * FROM maintenance_requests WHERE id=$1', [id])).rows[0];
  if (!m) throw notFound('Maintenance request');
  const pid = await unitProperty(db, m.unit_id);
  const acc = pid ? await propertyAccess(db, u, pid) : null;
  const isTenant = u.role === 'tenant' && m.tenant_id === u.id;
  if (!acc && !isTenant) throw notFound('Maintenance request');
  return { m, acc, isTenant, pid: pid! };
}
r.get('/maintenance/:id', authenticate, wrap(async (req, res) => {
  const { m } = await maintAccess(pool, me(req), parse(uuid, req.params.id));
  res.json({ ...m, history: (await pool.query('SELECT * FROM maintenance_history WHERE request_id=$1 ORDER BY id', [m.id])).rows });
}));

r.post('/maintenance/:id/assign', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); const { assigneeId } = parse(z.object({ assigneeId: uuid }), req.body);
  const out = await tx(async (c) => {
    const { acc, pid } = await maintAccess(c, me(req), id);
    if (!acc) throw notFound('Maintenance request');
    const m = (await c.query('SELECT * FROM maintenance_requests WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!['open', 'assigned'].includes(m.status)) throw conflict('invalid_transition', `Request is ${m.status}`);
    const ok = (await c.query('SELECT 1 FROM property_facility_managers WHERE property_id=$1 AND manager_id=$2', [pid, assigneeId])).rows[0];
    if (!ok) throw new HttpError(400, 'validation_error', 'Assignee must be a facility manager of this property');
    const up = (await c.query("UPDATE maintenance_requests SET assigned_to=$2, status='assigned' WHERE id=$1 RETURNING *", [id, assigneeId])).rows[0];
    await c.query('INSERT INTO maintenance_history(request_id,actor_id,from_status,to_status,note) VALUES ($1,$2,$3,$4,$5)', [id, me(req).id, m.status, 'assigned', `assigned to ${assigneeId}`]);
    return up;
  });
  res.json(out);
}));

const M_NEXT: Record<string, string[]> = { open: [], assigned: ['in_progress'], in_progress: ['resolved'], resolved: ['closed', 'in_progress'], closed: [] };
r.post('/maintenance/:id/status', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ to: z.enum(['in_progress', 'resolved', 'closed']), note: z.string().max(1000).optional(), resolution: z.string().max(2000).optional(), cost: z.number().min(0).optional() }), req.body);
  const u = me(req);
  const out = await tx(async (c) => {
    const { acc, isTenant } = await maintAccess(c, u, id);
    const m = (await c.query('SELECT * FROM maintenance_requests WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (isTenant && !acc) { if (b.to !== 'closed' || m.status !== 'resolved') throw new HttpError(403, 'forbidden', 'Tenants may only close resolved requests'); }
    else if (acc === 'facility' && m.assigned_to !== u.id) throw notFound('Maintenance request');
    if (!M_NEXT[m.status].includes(b.to)) throw conflict('invalid_transition', `Cannot go from ${m.status} to ${b.to}`);
    if (b.to === 'resolved' && !b.resolution) throw new HttpError(400, 'validation_error', 'resolution is required');
    const up = (await c.query('UPDATE maintenance_requests SET status=$2, resolution=COALESCE($3,resolution), cost=COALESCE($4,cost) WHERE id=$1 RETURNING *', [id, b.to, b.resolution ?? null, b.cost ?? null])).rows[0];
    await c.query('INSERT INTO maintenance_history(request_id,actor_id,from_status,to_status,note) VALUES ($1,$2,$3,$4,$5)', [id, u.id, m.status, b.to, b.note ?? null]);
    if (u.id !== m.tenant_id)
      await enqueue(c, 'notify', { userId: m.tenant_id, kind: `maintenance.${b.to}`, title: `Maintenance request ${b.to.replace('_', ' ')}`, body: m.category, dedupeKey: `maintenance:${id}:${b.to}` }, { dedupeKey: `job:maintenance:${id}:${b.to}` });
    return up;
  });
  res.json(out);
}));

// ---------------- Documents (local-disk storage adapter; swap for S3-compatible in prod) ----------------
const STORAGE = path.resolve(process.env.STORAGE_DIR ?? path.join(process.cwd(), 'storage'));
async function entityAccess(db: Q, u: AuthUser, type: string, entityId: string): Promise<boolean> {
  let unitId: string | null = null, owner: string | null = null;
  if (type === 'application') { const a = (await db.query('SELECT unit_id,applicant_id FROM applications WHERE id=$1', [entityId])).rows[0]; if (!a) return false; unitId = a.unit_id; owner = a.applicant_id; }
  else if (type === 'lease') { const a = (await db.query('SELECT unit_id,tenant_id FROM leases WHERE id=$1', [entityId])).rows[0]; if (!a) return false; unitId = a.unit_id; owner = a.tenant_id; }
  else { const a = (await db.query('SELECT unit_id,tenant_id FROM maintenance_requests WHERE id=$1', [entityId])).rows[0]; if (!a) return false; unitId = a.unit_id; owner = a.tenant_id; }
  if (u.role === 'tenant') return owner === u.id;
  const pid = await unitProperty(db, unitId!);
  const acc = pid ? await propertyAccess(db, u, pid) : null;
  if (!acc) return false;
  if (acc === 'facility') return type === 'maintenance'; // facility managers: maintenance evidence only, never applications/leases
  return true;
}
r.post('/documents', authenticate, wrap(async (req, res) => {
  const b = parse(z.object({ entityType: z.enum(['application', 'lease', 'maintenance']), entityId: uuid, filename: z.string().min(1).max(200).regex(/^[\w.\- ]+$/), contentBase64: z.string().max(7_000_000) }), req.body);
  if (!(await entityAccess(pool, me(req), b.entityType, b.entityId))) throw notFound('Entity');
  const key = crypto.randomUUID(); // never derived from user input
  fs.mkdirSync(STORAGE, { recursive: true });
  fs.writeFileSync(path.join(STORAGE, key), Buffer.from(b.contentBase64, 'base64'));
  const d = (await pool.query('INSERT INTO documents(uploader_id,entity_type,entity_id,filename,storage_key) VALUES ($1,$2,$3,$4,$5) RETURNING id,entity_type,entity_id,filename,created_at', [me(req).id, b.entityType, b.entityId, b.filename, key])).rows[0];
  await audit(pool, req, 'document.upload', 'document', d.id);
  res.status(201).json(d);
}));
r.get('/documents/:id/download', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const d = (await pool.query('SELECT * FROM documents WHERE id=$1', [id])).rows[0];
  if (!d || !(await entityAccess(pool, me(req), d.entity_type, d.entity_id))) {
    await audit(pool, req, 'document.denied', 'document', id);
    throw notFound('Document');
  }
  await audit(pool, req, 'document.download', 'document', id);
  res.setHeader('Content-Disposition', `attachment; filename="${d.filename.replace(/"/g, '')}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.type('application/octet-stream').send(fs.readFileSync(path.join(STORAGE, d.storage_key)));
}));
export default r;
