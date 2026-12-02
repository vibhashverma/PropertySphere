/** Recovery CLI for INC-002: `npm run db:dedupe-applications` (DRY=1 to only count). Keeps the earliest open application per unit+applicant. */
import pg from 'pg';
import { dedupeOpenApplications } from './maintenance.js';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
if (process.env.DRY === '1') {
  const r = await pool.query(`SELECT count(*)::int AS extra FROM (SELECT row_number() OVER (PARTITION BY unit_id, applicant_id ORDER BY created_at, id) rn
    FROM applications WHERE status IN ('submitted','under_review','approved')) x WHERE rn > 1`);
  console.log(`duplicate open applications that would be withdrawn: ${r.rows[0].extra}`);
} else {
  console.log(await dedupeOpenApplications(pool));
}
await pool.end();
