import type { Q } from './pool.js';

/** Invariants the application relies on. If a restore/migration drift removes one, /ready reports `schema_drift`. */
export const REQUIRED_INDEXES = [
  'applications_open_uq',            // one open application per applicant per unit
  'applications_idem_uq',            // idempotent application submit
  'leases_no_overlap_active',        // no overlapping active leases (GiST exclusion constraint)
  'listings_one_published_per_unit',
  'visits_open_uq',
  'leases_application_id_key',       // one lease per application
] as const;

export async function missingInvariants(db: Q): Promise<string[]> {
  const { rows } = await db.query('SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND indexname = ANY($1)', [REQUIRED_INDEXES as unknown as string[]]);
  const have = new Set(rows.map((r) => r.indexname));
  return REQUIRED_INDEXES.filter((n) => !have.has(n));
}

/**
 * Recovery tool for the "duplicate open applications" incident. Keeps the EARLIEST open application per (unit, applicant)
 * and withdraws the rest, writing an application_history row for each so the cleanup is auditable. Never deletes.
 */
export async function dedupeOpenApplications(db: Q): Promise<{ withdrawn: number }> {
  const { rows } = await db.query(
    `WITH ranked AS (
       SELECT id, status, row_number() OVER (PARTITION BY unit_id, applicant_id ORDER BY created_at, id) AS rn
       FROM applications WHERE status IN ('submitted','under_review','approved'))
     UPDATE applications a SET status='withdrawn', decision_reason='duplicate cleanup: kept earliest open application'
     FROM ranked r WHERE a.id = r.id AND r.rn > 1 RETURNING a.id, r.status AS previous_status`);
  for (const r of rows)
    await db.query("INSERT INTO application_history(application_id,from_status,to_status,reason) VALUES ($1,$2,'withdrawn','duplicate cleanup: kept earliest open application')", [r.id, r.previous_status]);
  return { withdrawn: rows.length };
}
