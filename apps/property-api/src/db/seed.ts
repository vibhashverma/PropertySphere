/** Synthetic demo data only. All accounts share one password (DEMO_PASSWORD, default for local development only). Idempotent for users; skips if properties exist. */
import bcrypt from 'bcryptjs';
import pg from 'pg';

export const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'Password123!';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const hash = bcrypt.hashSync(DEMO_PASSWORD, 10);

async function user(email: string, name: string, role: string) {
  const { rows } = await pool.query(
    `INSERT INTO users(email,password_hash,full_name,role) VALUES ($1,$2,$3,$4)
     ON CONFLICT (lower(email)) DO UPDATE SET full_name=EXCLUDED.full_name RETURNING id`, [email, hash, name, role]);
  return rows[0].id as string;
}
const owner = await user('owner@demo.test', 'Olivia Owner', 'owner');
const broker = await user('broker@demo.test', 'Ben Broker', 'broker');
const fm = await user('fm@demo.test', 'Fiona Facility', 'facility_manager');
await user('admin@demo.test', 'Adam Admin', 'admin');
await user('tenant@demo.test', 'Tara Tenant', 'tenant');
await user('prospect@demo.test', 'Priya Prospect', 'tenant');

if ((await pool.query('SELECT 1 FROM properties LIMIT 1')).rowCount === 0) {
  const props = [
    ['Maple Court', 'apartment', '100 Congress Ave', 'Austin', 30.2672, -97.7431],
    ['Lakeview Lofts', 'condo', '22 Lake Dr', 'Austin', 30.3, -97.76],
    ['Harbor House', 'house', '5 Pier Rd', 'Seattle', 47.6062, -122.3321],
  ] as const;
  const rents = [1200, 1650, 2100, 2800, 950, 3400];
  let k = 0;
  for (const [name, type, addr, city, lat, lng] of props) {
    const p = (await pool.query('INSERT INTO properties(owner_id,name,property_type,address_line,city,latitude,longitude) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [owner, name, type, addr, city, lat, lng])).rows[0].id;
    await pool.query('INSERT INTO property_brokers VALUES ($1,$2)', [p, broker]);
    await pool.query('INSERT INTO property_facility_managers VALUES ($1,$2)', [p, fm]);
    for (let i = 1; i <= 2; i++) {
      const rent = rents[k++ % rents.length];
      const u = (await pool.query('INSERT INTO units(property_id,unit_number,bedrooms,bathrooms,area_sqft,amenities) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [p, `${i}0${i}`, i, i === 1 ? 1 : 2, 500 + i * 250, i === 1 ? ['parking'] : ['parking', 'gym', 'pets']])).rows[0].id;
      const l = (await pool.query("INSERT INTO listings(unit_id,title,description,monthly_rent,deposit_amount,available_from,status,created_by) VALUES ($1,$2,$3,$4,$4,'2027-01-01','published',$5) RETURNING id", [u, `${i}BR at ${name}`, 'Bright, well-kept unit close to transit and shops. (Synthetic demo listing)', rent, broker])).rows[0].id;
      await pool.query("INSERT INTO listing_history(listing_id,actor_id,to_status,monthly_rent) VALUES ($1,$2,'published',$3)", [l, broker, rent]);
    }
  }
}
console.log('seeded. demo logins: owner@ broker@ fm@ admin@ tenant@ prospect@ demo.test', process.env.DEMO_PASSWORD ? '(password from DEMO_PASSWORD)' : '/ ' + DEMO_PASSWORD);
await pool.end();
