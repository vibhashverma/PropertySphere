import { Router, type Request } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { pool, tx, type Q } from '../db/pool.js';
import { HttpError, conflict, notFound, page, parse, uuid, wrap } from '../lib/http.js';
import { enqueue } from '../jobs/queue.js';
import { audit, authenticate, me, propertyAccess, requireManage, requireRole } from '../lib/auth.js';

const r = Router();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Scope SQL fragment: rows visible to a manager-type user via property relations. $1 = user id. */
export function managerScope(role: string, propAlias = 'p') {
  if (role === 'admin') return 'TRUE';
  if (role === 'owner') return `${propAlias}.owner_id=$1`;
  if (role === 'broker') return `EXISTS(SELECT 1 FROM property_brokers b WHERE b.property_id=${propAlias}.id AND b.broker_id=$1)`;
  return 'FALSE';
}

/** True when no ACTIVE lease on the unit of this listing extends past the listing available date (same rule the search uses). */
export async function listingAvailable(db: Q, listingId: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT NOT EXISTS (SELECT 1 FROM leases ls WHERE ls.unit_id=l.unit_id AND ls.status='active' AND ls.end_date >= l.available_from) AS ok FROM listings l WHERE l.id=$1`, [listingId]);
  return rows[0]?.ok === true;
}
/** True when an ACTIVE lease overlaps [start,end] on the unit. */
export async function unitBusyDuring(db: Q, unitId: string, start: string, end: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM leases WHERE unit_id=$1 AND status='active' AND daterange(start_date,end_date,'[]') && daterange($2::date,$3::date,'[]') LIMIT 1`, [unitId, start, end]);
  return rows.length > 0;
}

// ---------------- Inquiries ----------------
r.post('/listings/:id/inquiries', wrap(async (req, res) => {
  const listingId = parse(uuid, req.params.id);
  const b = parse(z.object({ name: z.string().min(1).max(120), email: z.string().email(), message: z.string().min(1).max(3000) }), req.body);
  const l = (await pool.query("SELECT id FROM listings WHERE id=$1 AND status='published'", [listingId])).rows[0];
  if (!l) throw notFound('Listing');
  let tenantId: string | null = null;
  try { // optional auth: attach tenant if a valid token is present
    const h = req.headers.authorization;
    if (h?.startsWith('Bearer ')) { const jwt = (await import('jsonwebtoken')).default; tenantId = (jwt.verify(h.slice(7), process.env.JWT_SECRET!) as any).id; }
  } catch { /* anonymous */ }
  const { rows } = await pool.query('INSERT INTO inquiries(listing_id,tenant_id,name,email,message) VALUES ($1,$2,$3,$4,$5) RETURNING id,status,created_at', [listingId, tenantId, b.name, b.email, b.message]);
  res.status(201).json(rows[0]);
}));

r.get('/inquiries', authenticate, requireRole('owner', 'broker', 'admin'), wrap(async (req, res) => {
  const { page: p, pageSize } = parse(page, req.query);
  const { rows } = await pool.query(
    `SELECT i.*, count(*) OVER() total FROM inquiries i JOIN listings l ON l.id=i.listing_id JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id
     WHERE ${managerScope(me(req).role)} ORDER BY i.created_at DESC LIMIT $2 OFFSET $3`, [me(req).id, pageSize, (p - 1) * pageSize]);
  res.json({ data: rows.map(({ total, ...x }) => x), page: p, pageSize, total: Number(rows[0]?.total ?? 0) });
}));

// ---------------- Visits ----------------
r.post('/listings/:id/visits', authenticate, requireRole('tenant'), wrap(async (req, res) => {
  const listingId = parse(uuid, req.params.id);
  const { scheduledAt } = parse(z.object({ scheduledAt: z.string().datetime() }), req.body);
  if (new Date(scheduledAt) <= new Date()) throw new HttpError(400, 'validation_error', 'Visit must be in the future');
  if (!(await pool.query("SELECT 1 FROM listings WHERE id=$1 AND status='published'", [listingId])).rows[0]) throw notFound('Listing');
  if (!(await listingAvailable(pool, listingId))) throw conflict('unit_not_available', 'This unit is currently leased');
  const { rows } = await pool.query( // visits_open_uq: a double-click / retry cannot create a second identical visit
    'INSERT INTO visits(listing_id,tenant_id,scheduled_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING *', [listingId, me(req).id, scheduledAt]);
  if (!rows[0]) throw conflict('duplicate_visit', 'You already requested a visit at this time');
  res.status(201).json(rows[0]);
}));
r.get('/visits', authenticate, wrap(async (req, res) => {
  const u = me(req);
  const sql = u.role === 'tenant'
    ? 'SELECT v.*, l.title AS listing_title FROM visits v JOIN listings l ON l.id=v.listing_id WHERE v.tenant_id=$1 ORDER BY scheduled_at DESC LIMIT 100'
    : `SELECT v.*, l.title AS listing_title, us.full_name AS tenant_name FROM visits v JOIN users us ON us.id=v.tenant_id JOIN listings l ON l.id=v.listing_id JOIN units un ON un.id=l.unit_id JOIN properties p ON p.id=un.property_id WHERE ${managerScope(u.role)} ORDER BY scheduled_at DESC LIMIT 100`;
  res.json((await pool.query(sql, [u.id])).rows);
}));
const VISIT_NEXT: Record<string, string[]> = { requested: ['confirmed', 'cancelled'], confirmed: ['completed', 'cancelled'], completed: [], cancelled: [] };
r.post('/visits/:id/status', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); const { to } = parse(z.object({ to: z.enum(['confirmed', 'completed', 'cancelled']) }), req.body);
  const v = (await pool.query('SELECT v.*, l.unit_id FROM visits v JOIN listings l ON l.id=v.listing_id WHERE v.id=$1', [id])).rows[0];
  if (!v) throw notFound('Visit');
  const u = me(req);
  if (u.role === 'tenant') { if (v.tenant_id !== u.id || to !== 'cancelled') throw notFound('Visit'); }
  else await requireManage(pool, u, v.unit_id);
  if (!VISIT_NEXT[v.status].includes(to)) throw conflict('invalid_transition', `Cannot go from ${v.status} to ${to}`);
  res.json((await pool.query('UPDATE visits SET status=$2 WHERE id=$1 RETURNING *', [id, to])).rows[0]);
}));

// ---------------- Applications ----------------
r.post('/applications', authenticate, requireRole('tenant'), wrap(async (req, res) => {
  const b = parse(z.object({ unitId: uuid, desiredStart: date, desiredEnd: date, monthlyIncome: z.number().min(0), occupants: z.number().int().min(1).max(20).default(1) }), req.body);
  if (b.desiredEnd <= b.desiredStart) throw new HttpError(400, 'validation_error', 'desiredEnd must be after desiredStart');
  const key = req.header('idempotency-key') ?? null;
  if (key !== null && (key.length < 1 || key.length > 100)) throw new HttpError(400, 'validation_error', 'Idempotency-Key must be 1-100 characters');
  const uid = me(req).id;
  const sameRequest = (a: any) => a.unit_id === b.unitId && a.desired_start === b.desiredStart && a.desired_end === b.desiredEnd && Number(a.monthly_income) === b.monthlyIncome;
  const out = await tx(async (c) => {
    if (key) { // a retry of an already-accepted request returns the ORIGINAL result, even if the unit has since been leased
      const ex = (await c.query('SELECT * FROM applications WHERE applicant_id=$1 AND idempotency_key=$2', [uid, key])).rows[0];
      if (ex) { if (!sameRequest(ex)) throw conflict('idempotency_mismatch', 'Idempotency-Key reused with a different request'); return { row: ex, replay: true }; }
    }
    const l = (await c.query("SELECT id FROM listings WHERE unit_id=$1 AND status='published'", [b.unitId])).rows[0];
    if (!l) throw new HttpError(409, 'unit_not_available', 'Unit has no published listing');
    if (await unitBusyDuring(c, b.unitId, b.desiredStart, b.desiredEnd)) throw conflict('unit_not_available', 'The unit is already leased for part of the requested period');
    const ins = await c.query( // partial unique indexes (open application per applicant+unit; idempotency key) make duplicates impossible even under races
      `INSERT INTO applications(unit_id,listing_id,applicant_id,desired_start,desired_end,monthly_income,occupants,idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT DO NOTHING RETURNING *`, [b.unitId, l.id, uid, b.desiredStart, b.desiredEnd, b.monthlyIncome, b.occupants, key]);
    if (!ins.rows[0]) {
      if (key) { // lost a race with a concurrent request carrying the same key: its row is committed by now
        const ex = (await c.query('SELECT * FROM applications WHERE applicant_id=$1 AND idempotency_key=$2', [uid, key])).rows[0];
        if (ex) return { row: ex, replay: true };
      }
      throw conflict('duplicate_application', 'You already have an open application for this unit');
    }
    await c.query('INSERT INTO application_history(application_id,actor_id,to_status) VALUES ($1,$2,$3)', [ins.rows[0].id, uid, 'submitted']);
    return { row: ins.rows[0], replay: false };
  });
  const { idempotency_key: _k, ...row } = out.row;
  res.status(out.replay ? 200 : 201).json({ ...row, replay: out.replay });
}));
r.get('/applications', authenticate, wrap(async (req, res) => {
  const u = me(req);
  const sql = u.role === 'tenant'
    ? 'SELECT a.*, un.unit_number, p.name AS property_name FROM applications a JOIN units un ON un.id=a.unit_id JOIN properties p ON p.id=un.property_id WHERE a.applicant_id=$1 ORDER BY a.created_at DESC LIMIT 100'
    : `SELECT a.*, un.unit_number, p.name AS property_name, us.full_name AS applicant_name FROM applications a JOIN users us ON us.id=a.applicant_id JOIN units un ON un.id=a.unit_id JOIN properties p ON p.id=un.property_id WHERE ${managerScope(u.role)} ORDER BY a.created_at DESC LIMIT 100`;
  res.json((await pool.query(sql, [u.id])).rows);
}));
const APP_NEXT: Record<string, string[]> = { submitted: ['under_review', 'withdrawn'], under_review: ['approved', 'rejected', 'withdrawn'], approved: ['withdrawn'], rejected: [], withdrawn: [] };
r.post('/applications/:id/transition', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const { to, reason } = parse(z.object({ to: z.enum(['under_review', 'approved', 'rejected', 'withdrawn']), reason: z.string().max(1000).optional() }), req.body);
  const u = me(req);
  const out = await tx(async (c) => {
    const a = (await c.query('SELECT * FROM applications WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!a) throw notFound('Application');
    if (u.role === 'tenant') { if (a.applicant_id !== u.id || to !== 'withdrawn') throw notFound('Application'); }
    else await requireManage(c, u, a.unit_id);
    if (!APP_NEXT[a.status].includes(to)) throw conflict('invalid_transition', `Cannot go from ${a.status} to ${to}`);
    if (to === 'rejected' && !reason) throw new HttpError(400, 'validation_error', 'A reason is required to reject');
    if (to === 'withdrawn' && a.status === 'approved' && (await c.query("SELECT 1 FROM leases WHERE application_id=$1 AND status='active'", [id])).rows[0])
      throw conflict('lease_active', 'Application already has an active lease');
    const up = await c.query('UPDATE applications SET status=$2, decision_reason=COALESCE($3,decision_reason), reviewed_by=CASE WHEN $4 THEN $5::uuid ELSE reviewed_by END WHERE id=$1 RETURNING *',
      [id, to, reason ?? null, u.role !== 'tenant', u.id]);
    await c.query('INSERT INTO application_history(application_id,actor_id,from_status,to_status,reason) VALUES ($1,$2,$3,$4,$5)', [id, u.id, a.status, to, reason ?? null]);
    await audit(c, req, `application.${to}`, 'application', id, { from: a.status });
    if (u.role !== 'tenant') // transactional outbox: the notification job exists iff the decision committed
      await enqueue(c, 'notify', { userId: a.applicant_id, kind: `application.${to}`, title: `Application update: ${to.replace('_', ' ')}`, body: reason ?? '', dedupeKey: `application:${id}:${to}` }, { dedupeKey: `job:application:${id}:${to}` });
    return up.rows[0];
  });
  res.json(out);
}));

// ---------------- Leases ----------------
async function leaseWithAccess(db: Q, req: Request, id: string, mode: 'manage' | 'read') {
  const l = (await db.query('SELECT * FROM leases WHERE id=$1', [id])).rows[0];
  const u = me(req);
  if (!l) throw notFound('Lease');
  if (u.role === 'tenant') { if (mode === 'manage' || l.tenant_id !== u.id) throw notFound('Lease'); }
  else await requireManage(db, u, l.unit_id);
  return l;
}
const leaseEvent = (c: Q, id: string, actor: string | null, from: string | null, to: string, reason?: string) =>
  c.query('INSERT INTO lease_history(lease_id,actor_id,from_status,to_status,reason) VALUES ($1,$2,$3,$4,$5)', [id, actor, from, to, reason ?? null]);

// Lease is prepared ONLY from an approved application. A lease in 'draft' is NOT a tenancy.
r.post('/leases', authenticate, requireRole('owner', 'broker', 'admin'), wrap(async (req, res) => {
  const { applicationId } = parse(z.object({ applicationId: uuid }), req.body);
  const lease = await tx(async (c) => {
    const a = (await c.query('SELECT * FROM applications WHERE id=$1 FOR UPDATE', [applicationId])).rows[0];
    if (!a) throw notFound('Application');
    await requireManage(c, me(req), a.unit_id);
    if (a.status !== 'approved') throw conflict('application_not_approved', 'Application must be approved before lease preparation');
    const lst = (await c.query('SELECT monthly_rent, deposit_amount FROM listings WHERE id=$1', [a.listing_id])).rows[0];
    const ins = await c.query(
      `INSERT INTO leases(unit_id,application_id,tenant_id,start_date,end_date,monthly_rent,deposit_amount) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (application_id) DO NOTHING RETURNING *`,
      [a.unit_id, a.id, a.applicant_id, a.desired_start, a.desired_end, lst.monthly_rent, lst.deposit_amount]);
    if (!ins.rows[0]) return (await c.query('SELECT * FROM leases WHERE application_id=$1', [applicationId])).rows[0]; // idempotent retry
    await leaseEvent(c, ins.rows[0].id, me(req).id, null, 'draft');
    await audit(c, req, 'lease.create', 'lease', ins.rows[0].id);
    return ins.rows[0];
  });
  res.status(201).json(lease);
}));

r.get('/leases', authenticate, wrap(async (req, res) => {
  const u = me(req);
  const sql = u.role === 'tenant'
    ? 'SELECT l.*, un.unit_number, p.name AS property_name FROM leases l JOIN units un ON un.id=l.unit_id JOIN properties p ON p.id=un.property_id WHERE l.tenant_id=$1 ORDER BY l.created_at DESC LIMIT 100'
    : `SELECT l.*, un.unit_number, p.name AS property_name, us.full_name AS tenant_name FROM leases l JOIN users us ON us.id=l.tenant_id JOIN units un ON un.id=l.unit_id JOIN properties p ON p.id=un.property_id WHERE ${managerScope(u.role)} ORDER BY l.created_at DESC LIMIT 100`;
  res.json((await pool.query(sql, [u.id])).rows);
}));
r.get('/leases/:id', authenticate, wrap(async (req, res) => {
  const l = await leaseWithAccess(pool, req, parse(uuid, req.params.id), 'read');
  const history = (await pool.query('SELECT * FROM lease_history WHERE lease_id=$1 ORDER BY id', [l.id])).rows;
  res.json({ ...l, history });
}));

// Contract step 1: send to e-signature SANDBOX (simulated; NOT legally binding).
r.post('/leases/:id/send-for-signature', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const out = await tx(async (c) => {
    await leaseWithAccess(c, req, id, 'manage');
    const l = (await c.query('SELECT * FROM leases WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (l.status === 'pending_signature' && l.signature_status === 'declined') { // recovery: a declined signature is not a dead end
      const re = (await c.query("UPDATE leases SET signature_status='sent', signature_attempt=signature_attempt+1 WHERE id=$1 RETURNING *", [id])).rows[0];
      await leaseEvent(c, id, me(req).id, 'pending_signature', 'pending_signature', `e-signature re-sent after declined signature (attempt ${re.signature_attempt})`);
      return re;
    }
    if (l.status === 'pending_signature') return l; // idempotent
    if (l.status !== 'draft') throw conflict('invalid_transition', `Lease is ${l.status}`);
    const up = (await c.query("UPDATE leases SET status='pending_signature', signature_status='sent', signature_attempt=signature_attempt+1 WHERE id=$1 RETURNING *", [id])).rows[0];
    await leaseEvent(c, id, me(req).id, 'draft', 'pending_signature', 'sandbox e-signature requested');
    return up;
  });
  res.json(out);
}));

// Contract step 2: sandbox e-signature webhook (HMAC-verified, duplicate-safe).
export function verifyHmac(raw: Buffer | undefined, sig: string | undefined) {
  if (!raw || !sig) return false;
  const exp = crypto.createHmac('sha256', process.env.WEBHOOK_SECRET!).update(raw).digest('hex');
  const a = Buffer.from(exp), b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
r.post('/webhooks/esign', wrap(async (req, res) => {
  if (!verifyHmac((req as any).rawBody, req.headers['x-signature'] as string)) throw new HttpError(401, 'bad_signature', 'Invalid webhook signature');
  const b = parse(z.object({ eventId: z.string().min(1).max(100), leaseId: uuid, status: z.enum(['signed', 'declined']) }), req.body);
  const dup = await tx(async (c) => {
    const ev = await c.query("INSERT INTO webhook_events(provider,event_id,payload) VALUES ('esign',$1,$2) ON CONFLICT DO NOTHING RETURNING 1", [b.eventId, JSON.stringify(b)]);
    if (!ev.rows[0]) return true;
    const l = (await c.query('SELECT status, signature_status FROM leases WHERE id=$1 FOR UPDATE', [b.leaseId])).rows[0];
    if (!l || l.status !== 'pending_signature') throw conflict('invalid_state', 'Lease not awaiting signature');
    // only an OUTSTANDING request can be answered: a late/out-of-order event must not overturn a decline or re-sign a signed lease
    if (l.signature_status !== 'sent') throw conflict('invalid_state', `Signature request is already ${l.signature_status}`);
    await c.query('UPDATE leases SET signature_status=$2 WHERE id=$1', [b.leaseId, b.status]);
    await leaseEvent(c, b.leaseId, null, 'pending_signature', 'pending_signature', `sandbox signature ${b.status}`);
    return false;
  });
  res.status(200).json({ received: true, duplicate: dup });
}));

function monthlyDueDates(start: string, end: string): string[] {
  const [y, m, d] = start.split('-').map(Number); const out: string[] = [];
  for (let i = 0; ; i++) {
    const t = new Date(Date.UTC(y, m - 1 + i, 1)); const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    const due = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
    if (due > end) break; out.push(due);
  }
  return out;
}
export { monthlyDueDates };

/**
 * CAPSTONE: concurrency-safe activation.
 * Locks the unit row (serializes activations per unit), re-checks every precondition inside the txn,
 * then relies on the GiST exclusion constraint as a final backstop. Repeated calls on an already-active lease are no-ops.
 */
r.post('/leases/:id/activate', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  let out;
  try {
   out = await tx(async (c) => {
    const pre = (await c.query('SELECT unit_id FROM leases WHERE id=$1', [id])).rows[0];
    if (!pre) throw notFound('Lease');
    await requireManage(c, me(req), pre.unit_id);
    await c.query('SELECT id FROM units WHERE id=$1 FOR UPDATE', [pre.unit_id]);
    const l = (await c.query('SELECT * FROM leases WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (l.status === 'active') return { lease: l, replay: true };
    if (l.status !== 'pending_signature') throw conflict('contract_incomplete', `Lease is ${l.status}; send it for signature first`);
    if (l.signature_status !== 'signed') throw conflict('contract_incomplete', 'Contract signature step is not complete');
    const a = (await c.query('SELECT status FROM applications WHERE id=$1', [l.application_id])).rows[0];
    if (!l.renewed_from && (!a || a.status !== 'approved')) throw conflict('application_not_approved', 'Application is not approved');
    const today = (await c.query('SELECT current_date::text AS d')).rows[0].d as string;
    if (l.end_date < today) throw conflict('lease_period_ended', 'The lease term has already ended; prepare a new lease with current dates');
    const ov = (await c.query(
      `SELECT id FROM leases WHERE unit_id=$1 AND status='active' AND id<>$2 AND daterange(start_date,end_date,'[]') && daterange($3::date,$4::date,'[]') LIMIT 1`,
      [l.unit_id, id, l.start_date, l.end_date])).rows[0];
    if (ov) throw conflict('lease_overlap', 'Unit already has an overlapping active lease');
    const up = (await c.query("UPDATE leases SET status='active', activated_at=now() WHERE id=$1 RETURNING *", [id])).rows[0];
    for (const d of monthlyDueDates(l.start_date, l.end_date))
      await c.query('INSERT INTO rent_schedules(lease_id,due_date,amount) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [id, d, l.monthly_rent]);
    if (Number(l.deposit_amount) > 0) await c.query('INSERT INTO deposits(lease_id,amount) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, l.deposit_amount]);
    await leaseEvent(c, id, me(req).id, 'pending_signature', 'active');
    await audit(c, req, 'lease.activate', 'lease', id);
    // INC-001: the unit is no longer available for this period -> close out competing open applications (and any lease drafts built on them)
    const comp = (await c.query(
      `SELECT id, applicant_id, status FROM applications WHERE unit_id=$1 AND id IS DISTINCT FROM $2 AND status IN ('submitted','under_review','approved')
         AND daterange(desired_start,desired_end,'[]') && daterange($3::date,$4::date,'[]') FOR UPDATE`, [l.unit_id, l.application_id, l.start_date, l.end_date])).rows;
    for (const x of comp) {
      await c.query("UPDATE applications SET status='rejected', decision_reason='The unit was leased to another applicant for an overlapping period' WHERE id=$1", [x.id]);
      await c.query("INSERT INTO application_history(application_id,from_status,to_status,reason) VALUES ($1,$2,'rejected','unit leased to another applicant (lease ' || $3::text || ')')", [x.id, x.status, id]);
      const dl = await c.query("UPDATE leases SET status='terminated' WHERE application_id=$1 AND status IN ('draft','pending_signature') RETURNING id", [x.id]);
      for (const d of dl.rows) await leaseEvent(c, d.id, null, 'draft', 'terminated', 'unit leased to another applicant');
      await enqueue(c, 'notify', { userId: x.applicant_id, kind: 'application.rejected', title: 'Application update: rejected', body: 'The unit was leased to another applicant for an overlapping period.', dedupeKey: `application:${x.id}:rejected` }, { dedupeKey: `job:application:${x.id}:rejected` });
    }
    await enqueue(c, 'notify', { userId: l.tenant_id, kind: 'lease.activated', title: 'Your lease is now active', body: `Lease starting ${l.start_date} is active. Your rent schedule is available.`, dedupeKey: `lease:${id}:activated` }, { dedupeKey: `job:lease:${id}:activated` });
    return { lease: up, replay: false };
   });
  } catch (e) { // failed activations leave a durable, queryable trail (the transaction itself rolled back)
    if (e instanceof HttpError && e.status === 409) await audit(pool, req, 'lease.activation_rejected', 'lease', id, { code: e.code, message: e.message }).catch(() => {});
    throw e;
  }
  res.status(out.replay ? 200 : 201).json({ ...out.lease, replay: out.replay });
}));

// Renewal: creates a NEW draft lease starting the day after the current end. Must go through signature + activation again.
r.post('/leases/:id/renew', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); const { newEndDate } = parse(z.object({ newEndDate: date, monthlyRent: z.number().positive().optional() }), req.body);
  const body = req.body as { monthlyRent?: number };
  const out = await tx(async (c) => {
    const l = await leaseWithAccess(c, req, id, 'manage');
    if (l.status !== 'active') throw conflict('invalid_state', 'Only active leases can be renewed');
    const start = new Date(new Date(l.end_date + 'T00:00:00Z').getTime() + 86400000).toISOString().slice(0, 10);
    if (newEndDate <= start) throw new HttpError(400, 'validation_error', 'newEndDate must be after the renewal start');
    const ex = (await c.query('SELECT * FROM leases WHERE renewed_from=$1', [id])).rows[0];
    if (ex) return ex; // idempotent
    const ins = (await c.query(
      'INSERT INTO leases(unit_id,tenant_id,start_date,end_date,monthly_rent,deposit_amount,renewed_from) VALUES ($1,$2,$3,$4,$5,0,$6) RETURNING *',
      [l.unit_id, l.tenant_id, start, newEndDate, body.monthlyRent ?? l.monthly_rent, id])).rows[0];
    await leaseEvent(c, ins.id, me(req).id, null, 'draft', 'renewal');
    await audit(c, req, 'lease.renew', 'lease', ins.id, { from: id });
    return ins;
  });
  res.status(201).json(out);
}));

r.post('/leases/:id/terminate', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); const { reason } = parse(z.object({ reason: z.string().min(1).max(500) }), req.body);
  const out = await tx(async (c) => {
    await leaseWithAccess(c, req, id, 'manage');
    const l = (await c.query('SELECT * FROM leases WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!['active', 'draft', 'pending_signature'].includes(l.status)) throw conflict('invalid_transition', `Lease is ${l.status}`);
    const up = (await c.query("UPDATE leases SET status='terminated' WHERE id=$1 RETURNING *", [id])).rows[0];
    await leaseEvent(c, id, me(req).id, l.status, 'terminated', reason);
    await audit(c, req, 'lease.terminate', 'lease', id);
    return up;
  });
  res.json(out);
}));

/** Periodic sweep (worker/cron/admin): expire ended leases, mark overdue rent. Idempotent. */
export async function runSweep(db: Q = pool) {
  const exp = await db.query("UPDATE leases SET status='expired' WHERE status='active' AND end_date < current_date RETURNING id");
  for (const x of exp.rows) await leaseEvent(db, x.id, null, 'active', 'expired', 'end date passed');
  const od = await db.query("UPDATE rent_schedules rs SET status='overdue' FROM leases l WHERE rs.lease_id=l.id AND l.status IN ('active','expired') AND rs.status IN ('due','partial') AND rs.due_date < current_date RETURNING rs.id");
  return { expiredLeases: exp.rowCount, overdueRent: od.rowCount };
}
r.post('/admin/jobs/sweep', authenticate, requireRole('admin'), wrap(async (_req, res) => { res.json(await runSweep()); }));
export { propertyAccess };
export default r;
