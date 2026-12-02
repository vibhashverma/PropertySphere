import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import crypto from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { API, api, app, auth, makeUser, readyLease, resetDb, seedListing, sign } from './helpers.js';
import { buildOpenApi } from '../src/docs/openapi.js';
import { listRoutes } from '../src/docs/routes.js';

const spec = buildOpenApi();

describe('OpenAPI ↔ implementation drift guard', () => {
  const implemented = new Set(listRoutes(app).map((r) => `${r.method} ${r.path.replace(/^\/api\/v1/, '')}`));
  const documented = new Set<string>();
  for (const [p, item] of Object.entries<any>(spec.paths)) for (const m of Object.keys(item)) documented.add(`${m.toUpperCase()} ${p}`);

  it('every registered route is documented', () => {
    expect([...implemented].filter((r) => !documented.has(r)).sort()).toEqual([]);
  });
  it('every documented operation exists', () => {
    expect([...documented].filter((r) => !implemented.has(r)).sort()).toEqual([]);
  });
  it('path parameters are declared for every {param}', () => {
    for (const [p, item] of Object.entries<any>(spec.paths)) for (const [m, op] of Object.entries<any>(item)) {
      const want = [...p.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort();
      const have = (op.parameters ?? []).filter((x: any) => x.in === 'path').map((x: any) => x.name).sort();
      expect({ route: `${m} ${p}`, have }).toEqual({ route: `${m} ${p}`, have: want });
    }
  });
  it('operationIds are unique and every non-public operation declares 401', () => {
    const ids = Object.values<any>(spec.paths).flatMap((i) => Object.values<any>(i)).map((o) => o.operationId).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    for (const [p, item] of Object.entries<any>(spec.paths)) for (const [m, op] of Object.entries<any>(item))
      if (op.security?.some((s: any) => s.bearerAuth)) expect(op.responses[401], `${m} ${p}`).toBeTruthy();
  });
  it('committed docs/api files are up to date (run `npm run docs:generate`)', async () => {
    const fs = await import('node:fs'); const path = await import('node:path');
    const { buildPostman } = await import('../src/docs/postman.js');
    const dir = path.resolve(__dirname, '../../../docs/api');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'openapi.json'), 'utf8'))).toEqual(JSON.parse(JSON.stringify(spec)));
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'PropertySphere.postman_collection.json'), 'utf8'))).toEqual(JSON.parse(JSON.stringify(buildPostman())));
  });
  it('serves the spec and Swagger UI', async () => {
    const j = await api().get('/openapi.json');
    expect(j.status).toBe(200); expect(j.body.openapi).toBe('3.1.0');
    expect((await api().get('/docs/')).status).toBe(200);
  });
});

// ---- contract: real responses must validate against the documented schemas ----
const ajv = new Ajv2020({ strict: false, allErrors: true }); addFormats(ajv);
ajv.addSchema({ $id: 'spec', components: spec.components });
const check = (schemaName: string, data: unknown) => {
  const v = ajv.compile({ $ref: `spec#/components/schemas/${schemaName}` });
  const ok = v(data);
  expect(ok, JSON.stringify(v.errors)).toBe(true);
};
const checkInline = (name: string, method: string, path: string, status: number, data: unknown) => {
  const schema = spec.paths[path][method].responses[status].content['application/json'].schema;
  // resolve component refs through the registered 'spec' schema
  const resolved = JSON.parse(JSON.stringify(schema).replace(/#\/components\//g, 'spec#/components/'));
  const vv = ajv.compile(resolved);
  expect(vv(data), `${name}: ${JSON.stringify(vv.errors)}`).toBe(true);
};

describe('OpenAPI contract: documented schemas match real responses', () => {
  beforeEach(resetDb);
  it('core flow responses validate', async () => {
    const o = await makeUser('owner'), t = await makeUser('tenant'), fm = await makeUser('facility_manager');
    const reg = await api().post(`${API}/auth/register`).send({ email: 'c@contract.test', password: 'Password123!', fullName: 'C' });
    check('AuthResult', reg.body);

    const s = await seedListing(o);
    check('Property', (await api().get(`${API}/properties/${s.propertyId}`).set(auth(o))).body);
    check('PropertyPage', (await api().get(`${API}/properties`).set(auth(o))).body);
    for (const u of (await api().get(`${API}/properties/${s.propertyId}/units`).set(auth(o))).body) check('Unit', u);
    const search = await api().get(`${API}/listings?lat=30.26&lng=-97.74&radiusKm=50`);
    check('ListingPage', search.body); expect(search.body.data.length).toBeGreaterThan(0);
    for (const l of (await api().get(`${API}/manage/listings`).set(auth(o))).body) check('Listing', l);
    check('Inquiry', (await api().post(`${API}/listings/${s.listingId}/inquiries`).send({ name: 'P', email: 'p@x.test', message: 'hi' })).body);
    check('Visit', (await api().post(`${API}/listings/${s.listingId}/visits`).set(auth(t)).send({ scheduledAt: new Date(Date.now() + 864e5).toISOString() })).body);

    const { leaseId, applicationId } = await readyLease(o, t, s.unitId, '2027-01-01', '2027-03-31');
    for (const a of (await api().get(`${API}/applications`).set(auth(t))).body) check('Application', a);
    const act = await api().post(`${API}/leases/${leaseId}/activate`).set(auth(o));
    expect(act.status).toBe(201); check('Lease', act.body);
    const lease = (await api().get(`${API}/leases/${leaseId}`).set(auth(t))).body;
    checkInline('lease detail', 'get', '/leases/{id}', 200, lease);
    for (const r of (await api().get(`${API}/leases/${leaseId}/rent-schedule`).set(auth(t))).body) check('RentInstallment', r);
    check('Deposit', (await api().get(`${API}/leases/${leaseId}/deposit`).set(auth(t))).body);

    const sched = (await api().get(`${API}/leases/${leaseId}/rent-schedule`).set(auth(t))).body;
    const pay = await api().post(`${API}/payments`).set(auth(t)).set('Idempotency-Key', 'oas-1').send({ kind: 'rent', leaseId, scheduleId: sched[0].id, amount: 1500 });
    expect(pay.status).toBe(201); check('Payment', pay.body);
    const ev = { eventId: crypto.randomUUID(), providerRef: pay.body.provider_ref, status: 'succeeded', amount: 1500 };
    const wh = await api().post(`${API}/webhooks/payments`).set('content-type', 'application/json').set('x-signature', sign(ev)).send(JSON.stringify(ev));
    checkInline('payments webhook', 'post', '/webhooks/payments', 200, wh.body);
    for (const p of (await api().get(`${API}/leases/${leaseId}/payments`).set(auth(t))).body) check('Payment', p);

    await api().post(`${API}/properties/${s.propertyId}/facility-managers`).set(auth(o)).send({ userId: fm.id });
    const m = await api().post(`${API}/maintenance`).set(auth(t)).send({ category: 'plumbing', description: 'leak' });
    expect(m.status).toBe(201); check('MaintenanceRequest', m.body);
    check('MaintenanceRequest', (await api().post(`${API}/maintenance/${m.body.id}/assign`).set(auth(o)).send({ assigneeId: fm.id })).body);
    void applicationId;
  });

  it('error envelope and documented status codes hold', async () => {
    const t = await makeUser('tenant');
    for (const r of [
      await api().get(`${API}/properties`),                                           // 401
      await api().get(`${API}/properties/not-a-uuid`).set(auth(t)),                   // 400
      await api().post(`${API}/properties`).set(auth(t)).send({}),                    // 403
      await api().get(`${API}/listings/${crypto.randomUUID()}`),                      // 404
    ]) { check('Error', r.body); expect(r.body.error.requestId).toBeTruthy(); }
    // documented codes include the observed ones
    expect(Object.keys(spec.paths['/properties'].get.responses)).toContain('401');
    expect(Object.keys(spec.paths['/properties'].post.responses)).toContain('403');
    expect(Object.keys(spec.paths['/listings/{id}'].get.responses)).toContain('404');
  });
});
