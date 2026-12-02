import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { HttpError, forbidden } from './http.js';
import { pool, type Q } from '../db/pool.js';

export type Role = 'owner' | 'broker' | 'tenant' | 'facility_manager' | 'admin';
export interface AuthUser { id: string; role: Role; email: string }

const secret = () => process.env.JWT_SECRET!;
export const signAccess = (u: AuthUser) => jwt.sign(u, secret(), { expiresIn: '15m' });

/**
 * Verifies the JWT, then loads the account from the database on every request: a deactivated account or a changed role takes
 * effect IMMEDIATELY instead of after the 15-minute token lifetime (one primary-key lookup per request; accepted trade-off).
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return next(new HttpError(401, 'unauthenticated', 'Authentication required'));
  let id: string;
  try { id = (jwt.verify(h.slice(7), secret()) as AuthUser).id; } catch { return next(new HttpError(401, 'unauthenticated', 'Invalid or expired token')); }
  try {
    const { rows } = await pool.query('SELECT id, email, role, active FROM users WHERE id=$1', [id]);
    const u = rows[0];
    if (!u) return next(new HttpError(401, 'unauthenticated', 'Invalid or expired token'));
    if (!u.active) return next(new HttpError(401, 'account_disabled', 'This account has been disabled'));
    (req as any).user = { id: u.id, role: u.role, email: u.email } satisfies AuthUser;
    next();
  } catch (e) { next(e); }
}
export const me = (req: Request) => (req as any).user as AuthUser;
export const requireRole = (...roles: Role[]) => (req: Request, _res: Response, next: NextFunction) =>
  roles.includes(me(req).role) ? next() : next(forbidden('Role not permitted'));

/** Resource-level: can this user manage (owner/broker/admin) or operate (facility manager) the property? */
export async function propertyAccess(db: Q, u: AuthUser, propertyId: string): Promise<'owner' | 'broker' | 'facility' | 'admin' | null> {
  if (u.role === 'admin') return 'admin';
  const { rows } = await db.query(
    `SELECT p.owner_id,
       EXISTS(SELECT 1 FROM property_brokers b WHERE b.property_id=p.id AND b.broker_id=$2) AS is_broker,
       EXISTS(SELECT 1 FROM property_facility_managers f WHERE f.property_id=p.id AND f.manager_id=$2) AS is_fm
     FROM properties p WHERE p.id=$1`, [propertyId, u.id]);
  const r = rows[0];
  if (!r) return null;
  if (u.role === 'owner' && r.owner_id === u.id) return 'owner';
  if (u.role === 'broker' && r.is_broker) return 'broker';
  if (u.role === 'facility_manager' && r.is_fm) return 'facility';
  return null;
}
export async function unitProperty(db: Q, unitId: string): Promise<string | null> {
  const { rows } = await db.query('SELECT property_id FROM units WHERE id=$1', [unitId]);
  return rows[0]?.property_id ?? null;
}
/** Management access (owner/broker/admin) through a unit. Returns property id or throws 404 (no existence leak). */
export async function requireManage(db: Q, u: AuthUser, unitId: string) {
  const pid = await unitProperty(db, unitId);
  const a = pid ? await propertyAccess(db, u, pid) : null;
  if (!pid || !a || a === 'facility') throw new HttpError(404, 'not_found', 'Resource not found');
  return pid;
}
export async function audit(db: Q, req: Request | null, action: string, entityType: string, entityId: string, detail: unknown = {}) {
  await db.query('INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,request_id,detail) VALUES ($1,$2,$3,$4,$5,$6)',
    [req ? (req as any).user?.id ?? null : null, action, entityType, entityId, req ? (req as any).id : null, JSON.stringify(detail)]);
}
export { pool };
