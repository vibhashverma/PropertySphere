import pg from 'pg';
// Return DATE as 'YYYY-MM-DD' strings and NUMERIC as strings (no float money).
pg.types.setTypeParser(1082, (v) => v);
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 20 });
export type Q = Pick<pg.PoolClient, 'query'>;

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
