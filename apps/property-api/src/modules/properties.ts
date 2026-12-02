import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { HttpError, notFound, page, parse, uuid, wrap } from '../lib/http.js';
import { audit, authenticate, me, propertyAccess, requireManage, requireRole } from '../lib/auth.js';

const r = Router();

const propSchema = z.object({
  name: z.string().min(1).max(160), propertyType: z.enum(['apartment', 'house', 'condo', 'studio', 'commercial']),
  addressLine: z.string().min(1).max(250), city: z.string().min(1).max(100),
  latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(),
  ownerId: uuid.optional(),
});
r.post('/properties', authenticate, requireRole('owner', 'admin'), wrap(async (req, res) => {
  const b = parse(propSchema, req.body); const u = me(req);
  const ownerId = u.role === 'admin' ? b.ownerId : u.id;
  if (!ownerId) throw new HttpError(400, 'validation_error', 'ownerId required for admin');
  const { rows } = await pool.query(
    'INSERT INTO properties(owner_id,name,property_type,address_line,city,latitude,longitude) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
    [ownerId, b.name, b.propertyType, b.addressLine, b.city, b.latitude ?? null, b.longitude ?? null]);
  await audit(pool, req, 'property.create', 'property', rows[0].id);
  res.status(201).json(rows[0]);
}));

r.get('/properties', authenticate, wrap(async (req, res) => {
  const { page: p, pageSize } = parse(page, req.query); const u = me(req);
  const scope = u.role === 'admin' ? 'TRUE'
    : u.role === 'owner' ? 'p.owner_id=$1'
    : u.role === 'broker' ? 'EXISTS(SELECT 1 FROM property_brokers b WHERE b.property_id=p.id AND b.broker_id=$1)'
    : u.role === 'facility_manager' ? 'EXISTS(SELECT 1 FROM property_facility_managers f WHERE f.property_id=p.id AND f.manager_id=$1)'
    : 'FALSE';
  const params: unknown[] = scope.includes('$1') ? [u.id] : [];
  const n = params.length;
  const { rows } = await pool.query(
    `SELECT p.*, count(*) OVER() AS total FROM properties p WHERE ${scope} ORDER BY p.created_at DESC LIMIT $${n + 1} OFFSET $${n + 2}`,
    [...params, pageSize, (p - 1) * pageSize]);
  res.json({ data: rows.map(({ total, ...x }) => x), page: p, pageSize, total: Number(rows[0]?.total ?? 0) });
}));

r.get('/properties/:id', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  if (!(await propertyAccess(pool, me(req), id))) throw notFound('Property');
  res.json((await pool.query('SELECT * FROM properties WHERE id=$1', [id])).rows[0]);
}));

async function assign(req: any, res: any, table: string, col: string, role: string) {
  const id = parse(uuid, req.params.id);
  const { userId } = parse(z.object({ userId: uuid }), req.body);
  const a = await propertyAccess(pool, me(req), id);
  if (a !== 'owner' && a !== 'admin') throw notFound('Property');
  const t = (await pool.query('SELECT role FROM users WHERE id=$1', [userId])).rows[0];
  if (!t || t.role !== role) throw new HttpError(400, 'validation_error', `User must have role ${role}`);
  await pool.query(`INSERT INTO ${table}(property_id,${col}) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [id, userId]);
  await audit(pool, req, `property.assign_${role}`, 'property', id, { userId });
  res.status(204).end();
}
r.post('/properties/:id/brokers', authenticate, wrap((q, s) => assign(q, s, 'property_brokers', 'broker_id', 'broker')));
r.post('/properties/:id/facility-managers', authenticate, wrap((q, s) => assign(q, s, 'property_facility_managers', 'manager_id', 'facility_manager')));

r.get('/properties/:id/facility-managers', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); const a = await propertyAccess(pool, me(req), id);
  if (!a || a === 'broker') throw notFound('Property');
  res.json((await pool.query('SELECT u.id,u.full_name FROM property_facility_managers f JOIN users u ON u.id=f.manager_id WHERE f.property_id=$1', [id])).rows);
}));

const unitSchema = z.object({
  unitNumber: z.string().min(1).max(40), bedrooms: z.number().int().min(0).max(20), bathrooms: z.number().min(0).max(20),
  areaSqft: z.number().int().positive().optional(), amenities: z.array(z.string().max(40)).max(30).default([]),
});
r.post('/properties/:id/units', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); const b = parse(unitSchema, req.body);
  const a = await propertyAccess(pool, me(req), id);
  if (!a || a === 'facility') throw notFound('Property');
  const { rows } = await pool.query(
    'INSERT INTO units(property_id,unit_number,bedrooms,bathrooms,area_sqft,amenities) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
    [id, b.unitNumber, b.bedrooms, b.bathrooms, b.areaSqft ?? null, b.amenities]);
  await audit(pool, req, 'unit.create', 'unit', rows[0].id);
  res.status(201).json(rows[0]);
}));
r.get('/properties/:id/units', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  if (!(await propertyAccess(pool, me(req), id))) throw notFound('Property');
  res.json((await pool.query('SELECT * FROM units WHERE property_id=$1 ORDER BY unit_number', [id])).rows);
}));

// ---- Listings ----
const listingSchema = z.object({
  title: z.string().min(1).max(200), description: z.string().max(5000).default(''),
  monthlyRent: z.number().positive().max(10_000_000), depositAmount: z.number().min(0).default(0),
  availableFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
r.post('/units/:id/listings', authenticate, wrap(async (req, res) => {
  const unitId = parse(uuid, req.params.id); const b = parse(listingSchema, req.body);
  await requireManage(pool, me(req), unitId);
  const { rows } = await pool.query(
    'INSERT INTO listings(unit_id,title,description,monthly_rent,deposit_amount,available_from,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
    [unitId, b.title, b.description, b.monthlyRent, b.depositAmount, b.availableFrom, me(req).id]);
  await pool.query('INSERT INTO listing_history(listing_id,actor_id,to_status,monthly_rent) VALUES ($1,$2,$3,$4)', [rows[0].id, me(req).id, 'draft', b.monthlyRent]);
  res.status(201).json(rows[0]);
}));

const LISTING_TRANSITIONS: Record<string, string[]> = { draft: ['published', 'closed'], published: ['closed'], closed: [] };
r.post('/listings/:id/status', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); const { to } = parse(z.object({ to: z.enum(['published', 'closed']) }), req.body);
  const l = (await pool.query('SELECT * FROM listings WHERE id=$1', [id])).rows[0];
  if (!l) throw notFound('Listing');
  await requireManage(pool, me(req), l.unit_id);
  if (!LISTING_TRANSITIONS[l.status].includes(to)) throw new HttpError(409, 'invalid_transition', `Cannot go from ${l.status} to ${to}`);
  const { rows } = await pool.query('UPDATE listings SET status=$2 WHERE id=$1 RETURNING *', [id, to]); // partial unique index guards double-publish
  await pool.query('INSERT INTO listing_history(listing_id,actor_id,from_status,to_status,monthly_rent) VALUES ($1,$2,$3,$4,$5)', [id, me(req).id, l.status, to, l.monthly_rent]);
  res.json(rows[0]);
}));

// ---- Public search: published listings whose unit is not under an active lease at the listing's available date ----
const searchSchema = page.extend({
  q: z.string().max(100).optional(), city: z.string().max(100).optional(),
  type: z.enum(['apartment', 'house', 'condo', 'studio', 'commercial']).optional(),
  minRent: z.coerce.number().min(0).optional(), maxRent: z.coerce.number().min(0).optional(),
  bedrooms: z.coerce.number().int().min(0).optional(), bathrooms: z.coerce.number().min(0).optional(),
  amenities: z.string().max(200).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(), lng: z.coerce.number().min(-180).max(180).optional(),
  radiusKm: z.coerce.number().positive().max(500).optional(),
  sort: z.enum(['rent_asc', 'rent_desc', 'newest', 'distance']).default('newest'),
});
// Haversine: spherical-earth approximation (~0.5% error vs ellipsoid). Documented in docs/architecture.
const haversine = (lat: number, lng: number) =>
  `(6371 * 2 * asin(sqrt(power(sin(radians((p.latitude::float8 - ${lat})/2)),2) + cos(radians(${lat}))*cos(radians(p.latitude::float8))*power(sin(radians((p.longitude::float8 - ${lng})/2)),2))))`;

r.get('/listings', wrap(async (req, res) => {
  const f = parse(searchSchema, req.query);
  const w: string[] = [
    `l.status='published'`,
    `NOT EXISTS (SELECT 1 FROM leases ls WHERE ls.unit_id=u.id AND ls.status='active' AND ls.end_date >= l.available_from)`,
  ];
  const v: unknown[] = [];
  const add = (cond: string, val: unknown) => { v.push(val); w.push(cond.replaceAll('?', `$${v.length}`)); };
  if (f.city) add('lower(p.city)=lower(?)', f.city);
  if (f.q) add(`(l.title ILIKE '%'||?||'%' OR p.name ILIKE '%'||?||'%' OR p.address_line ILIKE '%'||?||'%')`, f.q);
  if (f.type) add('p.property_type=?', f.type);
  if (f.minRent !== undefined) add('l.monthly_rent>=?', f.minRent);
  if (f.maxRent !== undefined) add('l.monthly_rent<=?', f.maxRent);
  if (f.bedrooms !== undefined) add('u.bedrooms>=?', f.bedrooms);
  if (f.bathrooms !== undefined) add('u.bathrooms>=?', f.bathrooms);
  if (f.amenities) add('u.amenities @> ?::text[]', f.amenities.split(',').map((s) => s.trim()).filter(Boolean));
  let distSel = 'NULL::float8';
  if (f.lat !== undefined && f.lng !== undefined) {
    const hav = haversine(f.lat, f.lng); // lat/lng are zod-validated numbers, safe to inline
    distSel = hav; w.push('p.latitude IS NOT NULL AND p.longitude IS NOT NULL');
    if (f.radiusKm) { v.push(f.radiusKm); w.push(`${hav} <= $${v.length}`); }
  } else if (f.radiusKm || f.sort === 'distance') {
    throw new HttpError(400, 'validation_error', 'lat and lng are required for radius/distance search');
  }
  const order = { rent_asc: 'l.monthly_rent ASC', rent_desc: 'l.monthly_rent DESC', newest: 'l.created_at DESC', distance: 'distance_km ASC' }[f.sort];
  v.push(f.pageSize, (f.page - 1) * f.pageSize);
  const { rows } = await pool.query(
    `SELECT l.id, l.title, l.monthly_rent, l.deposit_amount, l.available_from, u.id AS unit_id, u.unit_number, u.bedrooms, u.bathrooms, u.amenities,
            p.name AS property_name, p.property_type, p.city, p.address_line, p.latitude, p.longitude, ${distSel} AS distance_km, count(*) OVER() AS total
     FROM listings l JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id
     WHERE ${w.join(' AND ')} ORDER BY ${order}, l.id LIMIT $${v.length - 1} OFFSET $${v.length}`, v);
  res.json({ data: rows.map(({ total, ...x }) => x), page: f.page, pageSize: f.pageSize, total: Number(rows[0]?.total ?? 0) });
}));

r.get('/listings/:id', wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const { rows } = await pool.query(
    `SELECT l.id,l.title,l.description,l.monthly_rent,l.deposit_amount,l.available_from,l.status,u.id AS unit_id,u.unit_number,u.bedrooms,u.bathrooms,u.area_sqft,u.amenities,
            p.name AS property_name,p.property_type,p.city,p.address_line,p.latitude,p.longitude,
            NOT EXISTS (SELECT 1 FROM leases ls WHERE ls.unit_id=u.id AND ls.status='active' AND ls.end_date >= l.available_from) AS available
     FROM listings l JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id WHERE l.id=$1 AND l.status='published'`, [id]);
  if (!rows[0]) throw notFound('Listing');
  res.json(rows[0]);
}));
// Management view: all listings (any status) for properties the caller manages.
r.get('/manage/listings', authenticate, wrap(async (req, res) => {
  const u = me(req);
  const scope = u.role === 'admin' ? 'TRUE' : u.role === 'owner' ? 'p.owner_id=$1'
    : u.role === 'broker' ? 'EXISTS(SELECT 1 FROM property_brokers b WHERE b.property_id=p.id AND b.broker_id=$1)' : 'FALSE';
  const { rows } = await pool.query(
    `SELECT l.*, un.unit_number, p.name AS property_name FROM listings l JOIN units un ON un.id=l.unit_id JOIN properties p ON p.id=un.property_id
     WHERE ${scope} ORDER BY l.created_at DESC LIMIT 200`, scope.includes('$1') ? [u.id] : []);
  res.json(rows);
}));
r.get('/listings/:id/history', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const l = (await pool.query('SELECT unit_id FROM listings WHERE id=$1', [id])).rows[0];
  if (!l) throw notFound('Listing');
  await requireManage(pool, me(req), l.unit_id);
  res.json((await pool.query('SELECT * FROM listing_history WHERE listing_id=$1 ORDER BY id', [id])).rows);
}));
export default r;
