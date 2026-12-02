import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { z } from 'zod';
import { pool, tx } from '../db/pool.js';
import { HttpError, parse, wrap } from '../lib/http.js';
import { audit, authenticate, me, requireRole, signAccess } from '../lib/auth.js';

const r = Router();
const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
const REFRESH_DAYS = 14;
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10); // constant-time-ish login for unknown emails

async function issue(user: { id: string; role: any; email: string }) {
  const refresh = crypto.randomBytes(48).toString('base64url');
  await pool.query(
    "INSERT INTO refresh_tokens(user_id,token_hash,expires_at) VALUES ($1,$2, now() + make_interval(days => $3))",
    [user.id, hash(refresh), REFRESH_DAYS]);
  return { accessToken: signAccess(user), refreshToken: refresh, user };
}

const registerSchema = z.object({
  email: z.string().email().max(200), password: z.string().min(10).max(200),
  fullName: z.string().min(1).max(120), role: z.enum(['tenant', 'owner', 'broker']).default('tenant'),
});
r.post('/register', wrap(async (req, res) => {
  const b = parse(registerSchema, req.body);
  const { rows } = await pool.query(
    'INSERT INTO users(email,password_hash,full_name,role) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id,email,role',
    [b.email, await bcrypt.hash(b.password, 10), b.fullName, b.role]);
  if (!rows[0]) throw new HttpError(409, 'duplicate', 'Email already registered');
  res.status(201).json(await issue(rows[0]));
}));

r.post('/login', wrap(async (req, res) => {
  const b = parse(z.object({ email: z.string().email(), password: z.string().min(1) }), req.body);
  const { rows } = await pool.query('SELECT id,email,role,password_hash,active FROM users WHERE lower(email)=lower($1)', [b.email]);
  const u = rows[0];
  const ok = await bcrypt.compare(b.password, u ? u.password_hash : DUMMY_HASH);
  if (!u || !ok || !u.active) throw new HttpError(401, 'invalid_credentials', 'Invalid email or password');
  res.json(await issue({ id: u.id, email: u.email, role: u.role }));
}));

// Refresh-token rotation: old token revoked on use; reuse of a revoked token revokes all of that user's sessions.
r.post('/refresh', wrap(async (req, res) => {
  const { refreshToken } = parse(z.object({ refreshToken: z.string().min(10) }), req.body);
  const out = await tx(async (c) => {
    const { rows } = await c.query('SELECT id,user_id,expires_at,revoked_at FROM refresh_tokens WHERE token_hash=$1 FOR UPDATE', [hash(refreshToken)]);
    const t = rows[0];
    if (!t) throw new HttpError(401, 'invalid_token', 'Invalid refresh token');
    if (t.revoked_at) {
      await c.query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [t.user_id]);
      return null;
    }
    if (new Date(t.expires_at) < new Date()) throw new HttpError(401, 'invalid_token', 'Refresh token expired');
    await c.query('UPDATE refresh_tokens SET revoked_at=now() WHERE id=$1', [t.id]);
    return t.user_id as string;
  });
  if (!out) throw new HttpError(401, 'token_reuse', 'Refresh token reuse detected; all sessions revoked');
  const u = (await pool.query('SELECT id,email,role,active FROM users WHERE id=$1', [out])).rows[0];
  if (!u?.active) throw new HttpError(401, 'invalid_token', 'Account disabled');
  res.json(await issue({ id: u.id, email: u.email, role: u.role }));
}));

r.post('/logout', wrap(async (req, res) => {
  const { refreshToken } = parse(z.object({ refreshToken: z.string().min(10) }), req.body);
  await pool.query('UPDATE refresh_tokens SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL', [hash(refreshToken)]);
  res.status(204).end();
}));

r.get('/me', authenticate, wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT id,email,full_name,role FROM users WHERE id=$1', [me(req).id]);
  res.json(rows[0]);
}));

// Admin user management (staff accounts: facility managers, admins, ...)
r.post('/admin/users', authenticate, requireRole('admin'), wrap(async (req, res) => {
  const b = parse(registerSchema.extend({ role: z.enum(['tenant', 'owner', 'broker', 'facility_manager', 'admin']) }), req.body);
  const { rows } = await pool.query(
    'INSERT INTO users(email,password_hash,full_name,role) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id,email,role,full_name',
    [b.email, await bcrypt.hash(b.password, 10), b.fullName, b.role]);
  if (!rows[0]) throw new HttpError(409, 'duplicate', 'Email already registered');
  await audit(pool, req, 'user.create', 'user', rows[0].id, { role: b.role });
  res.status(201).json(rows[0]);
}));
// Cut off an account NOW: disables login/refresh, revokes every refresh token, and (because authenticate checks the DB) kills live access tokens.
r.post('/admin/users/:id/deactivate', authenticate, requireRole('admin'), wrap(async (req, res) => {
  const id = parse(z.string().uuid(), req.params.id);
  if (id === me(req).id) throw new HttpError(409, 'cannot_deactivate_self', 'You cannot deactivate your own account');
  await tx(async (c) => {
    const u = await c.query('UPDATE users SET active=false WHERE id=$1 RETURNING id', [id]);
    if (!u.rowCount) throw new HttpError(404, 'not_found', 'User not found');
    await c.query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [id]);
    await audit(c, req, 'user.deactivate', 'user', id);
  });
  res.status(204).end();
}));
r.post('/admin/users/:id/reactivate', authenticate, requireRole('admin'), wrap(async (req, res) => {
  const id = parse(z.string().uuid(), req.params.id);
  const u = await pool.query('UPDATE users SET active=true WHERE id=$1 RETURNING id', [id]);
  if (!u.rowCount) throw new HttpError(404, 'not_found', 'User not found');
  await audit(pool, req, 'user.reactivate', 'user', id);
  res.status(204).end();
}));
r.get('/admin/users', authenticate, requireRole('admin'), wrap(async (_req, res) => {
  res.json((await pool.query('SELECT id,email,full_name,role,active,created_at FROM users ORDER BY created_at DESC LIMIT 200')).rows);
}));
r.get('/admin/audit', authenticate, requireRole('admin'), wrap(async (_req, res) => {
  res.json((await pool.query('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200')).rows);
}));
export default r;
