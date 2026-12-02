import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';

export const app = createApp();
export const api = () => request(app);
const API = '/api/v1';
let n = 0;

export async function resetDb() {
  await pool.query(`TRUNCATE users, jobs, webhook_events, audit_logs, idempotency_keys RESTART IDENTITY CASCADE`);
}
export interface Actor { id: string; token: string; email: string }
export async function makeUser(role: 'tenant' | 'owner' | 'broker' | 'facility_manager' | 'admin'): Promise<Actor> {
  const email = `${role}${++n}_${crypto.randomBytes(3).toString('hex')}@test.example`;
  if (role === 'tenant' || role === 'owner' || role === 'broker') {
    const r = await api().post(`${API}/auth/register`).send({ email, password: 'Password123!', fullName: `${role} ${n}`, role });
    return { id: r.body.user.id, token: r.body.accessToken, email };
  }
  const { rows } = await pool.query("INSERT INTO users(email,password_hash,full_name,role) VALUES ($1,'x',$2,$3) RETURNING id", [email, role, role]);
  const jwt = (await import('jsonwebtoken')).default;
  return { id: rows[0].id, email, token: jwt.sign({ id: rows[0].id, role, email }, process.env.JWT_SECRET!, { expiresIn: '15m' }) };
}
export const auth = (a: Actor) => ({ Authorization: `Bearer ${a.token}` });
export const sign = (body: object) => crypto.createHmac('sha256', process.env.WEBHOOK_SECRET!).update(JSON.stringify(body)).digest('hex');

/** Owner + property + unit + published listing. */
export async function seedListing(owner: Actor, opts: { rent?: number; deposit?: number; lat?: number; lng?: number; city?: string } = {}) {
  const prop = await api().post(`${API}/properties`).set(auth(owner)).send({ name: 'Maple Court', propertyType: 'apartment', addressLine: '1 Main St', city: opts.city ?? 'Austin', latitude: opts.lat ?? 30.2672, longitude: opts.lng ?? -97.7431 });
  const unit = await api().post(`${API}/properties/${prop.body.id}/units`).set(auth(owner)).send({ unitNumber: `U${++n}`, bedrooms: 2, bathrooms: 1, amenities: ['parking'] });
  const listing = await api().post(`${API}/units/${unit.body.id}/listings`).set(auth(owner)).send({ title: 'Sunny 2BR', monthlyRent: opts.rent ?? 1500, depositAmount: opts.deposit ?? 1500, availableFrom: '2027-01-01' });
  await api().post(`${API}/listings/${listing.body.id}/status`).set(auth(owner)).send({ to: 'published' });
  return { propertyId: prop.body.id as string, unitId: unit.body.id as string, listingId: listing.body.id as string };
}
/** Application approved + lease drafted + signed (ready to activate). */
export async function readyLease(owner: Actor, tenant: Actor, unitId: string, start = '2027-01-01', end = '2027-06-30') {
  const app_ = await api().post(`${API}/applications`).set(auth(tenant)).send({ unitId, desiredStart: start, desiredEnd: end, monthlyIncome: 5000 });
  const id = app_.body.id;
  for (const to of ['under_review', 'approved']) await api().post(`${API}/applications/${id}/transition`).set(auth(owner)).send({ to });
  const lease = await api().post(`${API}/leases`).set(auth(owner)).send({ applicationId: id });
  await api().post(`${API}/leases/${lease.body.id}/send-for-signature`).set(auth(owner));
  const ev = { eventId: crypto.randomUUID(), leaseId: lease.body.id, status: 'signed' };
  await api().post(`${API}/webhooks/esign`).set('x-signature', sign(ev)).set('content-type', 'application/json').send(JSON.stringify(ev));
  return { applicationId: id as string, leaseId: lease.body.id as string };
}
export { API };
