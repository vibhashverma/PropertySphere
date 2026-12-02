import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { HttpError, notFound, parse, uuid, wrap } from '../lib/http.js';
import { authenticate, me, propertyAccess } from '../lib/auth.js';
import { callAnalytics } from '../lib/analyticsClient.js';

/**
 * Ownership: PostgreSQL (via this API) is the system of record. We read the authoritative rows here (after
 * authorization), send them to the stateless FastAPI service, and return its computed result. Nothing is stored in FastAPI.
 */
const r = Router();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.coerce.number().min(0).max(1e10);

const q = z.object({
  from: date.optional(),
  to: date.optional(),
  propertyValue: money.optional(),
  annualOperatingCosts: money.optional(),
  vacancyRatePct: z.coerce.number().min(0).max(100).default(5),
  capRatePct: z.coerce.number().gt(0).max(30).default(6),
});
const today = () => new Date().toISOString().slice(0, 10);
const yearAgo = () => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  return d.toISOString().slice(0, 10);
};

r.get('/analytics/properties/:id/summary', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const f = parse(q, req.query);
  const from = f.from ?? yearAgo();
  const to = f.to ?? today();
  if (to < from) throw new HttpError(400, 'validation_error', 'to must not be before from');
  const acc = await propertyAccess(pool, me(req), id);
  if (!acc || acc === 'facility') throw notFound('Property'); // facility managers get no financial analytics
  const rid = (req as any).id as string;

  const [units, leases, sched, maint, rent] = await Promise.all([
    pool.query('SELECT id FROM units WHERE property_id=$1', [id]),
    pool.query(
      `SELECT l.unit_id, l.start_date, l.end_date FROM leases l JOIN units u ON u.id=l.unit_id
       WHERE u.property_id=$1 AND l.status IN ('active','expired') AND l.start_date <= $3 AND l.end_date >= $2`, [id, from, to]),
    pool.query(
      `SELECT rs.due_date, rs.amount, rs.paid_amount FROM rent_schedules rs JOIN leases l ON l.id=rs.lease_id JOIN units u ON u.id=l.unit_id
       WHERE u.property_id=$1 AND l.status IN ('active','expired') AND rs.status IN ('due','partial','overdue') AND rs.due_date <= $2`, [id, to]),
    pool.query(
      `SELECT m.unit_id, m.category, m.cost FROM maintenance_requests m JOIN units u ON u.id=m.unit_id
       WHERE u.property_id=$1 AND m.cost IS NOT NULL AND m.created_at::date BETWEEN $2 AND $3`, [id, from, to]),
    pool.query(
      `SELECT COALESCE(sum(l.monthly_rent),0) AS monthly FROM leases l JOIN units u ON u.id=l.unit_id
       WHERE u.property_id=$1 AND l.status='active' AND l.start_date <= $2 AND l.end_date >= $2`, [id, to]),
  ]);
  if (!units.rows.length) throw new HttpError(409, 'no_units', 'Add units to this property to see analytics');

  const occ = callAnalytics('/v1/analytics/occupancy', {
    unit_ids: units.rows.map((u) => u.id), period_start: from, period_end: to,
    leases: leases.rows.map((l) => ({ unit_id: l.unit_id, start_date: l.start_date, end_date: l.end_date })),
  }, rid);
  const arrears = callAnalytics('/v1/analytics/arrears', {
    as_of: to, installments: sched.rows.map((s) => ({ due_date: s.due_date, amount: s.amount, paid_amount: s.paid_amount })),
  }, rid);
  const mcost = callAnalytics('/v1/analytics/maintenance-cost', { requests: maint.rows.map((m) => ({ unit_id: m.unit_id, category: m.category, cost: m.cost })) }, rid);

  const maintTotal = maint.rows.reduce((s, m) => s + Number(m.cost), 0);
  const monthlyRent = rent.rows[0].monthly as string;
  // Assumption: when not supplied, annual operating costs = maintenance cost recorded in the period (not annualised).
  const annualCosts = f.annualOperatingCosts ?? Math.round(maintTotal * 100) / 100;
  const hasRent = Number(monthlyRent) > 0;
  const yld = f.propertyValue && f.propertyValue > 0
    ? callAnalytics('/v1/analytics/rental-yield', { monthly_rent: monthlyRent, property_value: f.propertyValue, annual_operating_costs: annualCosts, vacancy_rate_pct: f.vacancyRatePct }, rid)
    : Promise.resolve(null);
  const val = hasRent
    ? callAnalytics('/v1/analytics/valuation-estimate', { monthly_rent: monthlyRent, annual_operating_costs: annualCosts, vacancy_rate_pct: f.vacancyRatePct, cap_rate_pct: f.capRatePct }, rid)
    : Promise.resolve(null);

  const [occupancy, arrearsR, maintenance, rentalYield, valuation] = await Promise.all([occ, arrears, mcost, yld, val]);
  res.json({
    propertyId: id, period: { from, to },
    inputs: { activeMonthlyRent: monthlyRent, annualOperatingCosts: annualCosts, propertyValue: f.propertyValue ?? null, vacancyRatePct: f.vacancyRatePct, capRatePct: f.capRatePct },
    occupancy, arrears: arrearsR, maintenance, rentalYield, valuation,
    notes: ['Rental yield requires propertyValue.', 'Valuation is an estimate from stated assumptions, not an appraisal.'],
  });
}));

// Area rent statistics over published, currently-available listings (public marketing data only).
r.get('/geo/area-stats', wrap(async (req, res) => {
  const { cellDegrees } = parse(z.object({ cellDegrees: z.coerce.number().gt(0).max(10).default(0.05) }), req.query);
  const { rows } = await pool.query(
    `SELECT l.id, p.latitude::float8 AS lat, p.longitude::float8 AS lng, l.monthly_rent, u.bedrooms, p.property_type
     FROM listings l JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id
     WHERE l.status='published' AND p.latitude IS NOT NULL AND p.longitude IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM leases ls WHERE ls.unit_id=u.id AND ls.status='active' AND ls.end_date >= l.available_from) LIMIT 5000`);
  if (!rows.length) return void res.json({ method: 'n/a', cells: [] });
  res.json(await callAnalytics('/v1/geo/area-stats', {
    cell_degrees: cellDegrees,
    points: rows.map((x) => ({ id: x.id, lat: x.lat, lng: x.lng, monthly_rent: x.monthly_rent, bedrooms: x.bedrooms, property_type: x.property_type })),
  }, (req as any).id));
}));

r.get('/analytics/health', authenticate, wrap(async (_req, res) => {
  try {
    const h = await fetch(`${process.env.ANALYTICS_URL ?? 'http://localhost:8000'}/ready`, { signal: AbortSignal.timeout(2000) });
    res.json({ analytics: h.ok ? 'up' : 'degraded' });
  } catch {
    res.json({ analytics: 'down' });
  }
}));
export default r;
