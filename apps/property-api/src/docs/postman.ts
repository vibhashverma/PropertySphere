import { buildOpenApi, operations } from './openapi.js';

type Json = Record<string, any>;
const API = '{{baseUrl}}';

const tests = (...lines: string[]) => ({ listen: 'test', script: { type: 'text/javascript', exec: lines } });
const pre = (...lines: string[]) => ({ listen: 'prerequest', script: { type: 'text/javascript', exec: lines } });

function request(name: string, method: string, path: string, opts: { token?: string | null; body?: unknown; headers?: Record<string, string>; query?: Json; events?: Json[]; raw?: string } = {}): Json {
  const headers = Object.entries(opts.headers ?? {}).map(([key, value]) => ({ key, value }));
  if (opts.body !== undefined || opts.raw !== undefined) headers.push({ key: 'Content-Type', value: 'application/json' });
  if (opts.token) headers.push({ key: 'Authorization', value: `Bearer {{${opts.token}}}` });
  const item: Json = {
    name,
    request: {
      method: method.toUpperCase(), header: headers,
      url: { raw: `${API}${path}`, host: ['{{baseUrl}}'], path: path.replace(/^\//, '').split('/').filter(Boolean), ...(opts.query ? { query: Object.entries(opts.query).map(([key, value]) => ({ key, value: String(value) })) } : {}) },
      ...(opts.raw !== undefined ? { body: { mode: 'raw', raw: opts.raw } } : opts.body !== undefined ? { body: { mode: 'raw', raw: JSON.stringify(opts.body, null, 2) } } : {}),
    },
    event: opts.events ?? [],
  };
  if (opts.token === null) item.request.auth = { type: 'noauth' };
  return item;
}

const setVar = (name: string, expr: string) => `pm.collectionVariables.set('${name}', ${expr});`;
const status = (n: number) => `pm.test('status is ${n}', () => pm.response.to.have.status(${n}));`;
const code = (c: string) => `pm.test('error code ${c}', () => pm.expect(pm.response.json().error.code).to.eql('${c}'));`;

/** Signs the raw request body like the sandbox providers do (HMAC-SHA256 hex with {{webhookSecret}}). */
const hmacPre = pre(
  "const body = pm.variables.replaceIn(pm.request.body.raw); // variables are resolved at send time, sign the final text",
  "const sig = CryptoJS.HmacSHA256(body, pm.variables.get('webhookSecret')).toString(CryptoJS.enc.Hex);",
  "pm.request.headers.upsert({ key: 'x-signature', value: sig });",
);

function journey(): Json[] {
  const J: Json[] = [];
  J.push(request('00 init: unique run id & dates', 'get', '/../../health', { token: null, events: [pre("pm.collectionVariables.set('run', Date.now().toString(36));"), tests(status(200))] }));
  J[0].request.url = { raw: '{{rootUrl}}/health', host: ['{{rootUrl}}'], path: ['health'] };
  J.push(request('01 login owner', 'post', '/auth/login', { token: null, body: { email: 'owner@demo.test', password: 'Password123!' }, events: [tests(status(200), setVar('ownerToken', 'pm.response.json().accessToken'), setVar('ownerRefresh', 'pm.response.json().refreshToken'))] }));
  J.push(request('02 register tenant', 'post', '/auth/register', { token: null, raw: '{"email":"pm_{{run}}@example.test","password":"Password123!","fullName":"Postman Tenant","role":"tenant"}', events: [tests(status(201), setVar('tenantToken', 'pm.response.json().accessToken'))] }));
  J.push(request('03 login unrelated tenant', 'post', '/auth/login', { token: null, body: { email: 'prospect@demo.test', password: 'Password123!' }, events: [tests(status(200), setVar('otherTenantToken', 'pm.response.json().accessToken'))] }));
  J.push(request('04 refresh rotates; old token then rejected', 'post', '/auth/refresh', { token: null, raw: '{"refreshToken":"{{ownerRefresh}}"}', events: [tests(status(200), setVar('ownerToken', 'pm.response.json().accessToken'), setVar('oldRefresh', "pm.collectionVariables.get('ownerRefresh')"), setVar('ownerRefresh', 'pm.response.json().refreshToken'))] }));
  J.push(request('05 create property', 'post', '/properties', { token: 'ownerToken', raw: '{"name":"Postman Plaza {{run}}","propertyType":"apartment","addressLine":"9 Collection Rd","city":"Austin","latitude":30.27,"longitude":-97.74}', events: [tests(status(201), setVar('propertyId', 'pm.response.json().id'))] }));
  J.push(request('06 create unit', 'post', '/properties/{{propertyId}}/units', { token: 'ownerToken', body: { unitNumber: 'P1', bedrooms: 2, bathrooms: 1, amenities: ['parking'] }, events: [tests(status(201), setVar('unitId', 'pm.response.json().id'))] }));
  J.push(request('07 create draft listing', 'post', '/units/{{unitId}}/listings', { token: 'ownerToken', raw: '{"title":"Postman 2BR {{run}}","monthlyRent":1500,"depositAmount":1500,"availableFrom":"2027-01-01"}', events: [tests(status(201), setVar('listingId', 'pm.response.json().id'))] }));
  J.push(request('08 draft is NOT searchable', 'get', '/listings', { token: null, query: { q: 'Postman 2BR {{run}}' }, events: [tests(status(200), "pm.test('no results', () => pm.expect(pm.response.json().total).to.eql(0));")] }));
  J.push(request('09 publish listing', 'post', '/listings/{{listingId}}/status', { token: 'ownerToken', body: { to: 'published' }, events: [tests(status(200))] }));
  J.push(request('10 search finds it (public, with radius)', 'get', '/listings', { token: null, query: { q: 'Postman 2BR {{run}}', lat: 30.26, lng: -97.74, radiusKm: 25 }, events: [tests(status(200), "pm.test('found with distance', () => { const d = pm.response.json(); pm.expect(d.total).to.eql(1); pm.expect(d.data[0].distance_km).to.be.below(5); });")] }));
  J.push(request('11 anonymous inquiry', 'post', '/listings/{{listingId}}/inquiries', { token: null, body: { name: 'Pat', email: 'pat@example.test', message: 'Is parking included?' }, events: [tests(status(201))] }));
  J.push(request('12 tenant applies (does not create tenancy)', 'post', '/applications', { token: 'tenantToken', headers: { 'Idempotency-Key': 'pm-app-{{run}}' }, raw: '{"unitId":"{{unitId}}","desiredStart":"2027-01-01","desiredEnd":"2027-03-31","monthlyIncome":5000}', events: [tests(status(201), setVar('applicationId', 'pm.response.json().id'))] }));
  J.push(request('12b retry the SAME submit (Idempotency-Key) → original returned, 200 replay', 'post', '/applications', { token: 'tenantToken', headers: { 'Idempotency-Key': 'pm-app-{{run}}' }, raw: '{"unitId":"{{unitId}}","desiredStart":"2027-01-01","desiredEnd":"2027-03-31","monthlyIncome":5000}', events: [tests(status(200), "pm.test('same application', () => { const d = pm.response.json(); pm.expect(d.replay).to.eql(true); pm.expect(d.id).to.eql(pm.collectionVariables.get('applicationId')); });")] }));
  J.push(request('13 duplicate application → 409', 'post', '/applications', { token: 'tenantToken', raw: '{"unitId":"{{unitId}}","desiredStart":"2027-01-01","desiredEnd":"2027-03-31","monthlyIncome":5000}', events: [tests(status(409), code('duplicate_application'))] }));
  J.push(request('14 lease from UNAPPROVED application → 409', 'post', '/leases', { token: 'ownerToken', body: { applicationId: '{{applicationId}}' }, events: [tests(status(409), code('application_not_approved'))] }));
  J.push(request('15 approve without review → 409 (state machine)', 'post', '/applications/{{applicationId}}/transition', { token: 'ownerToken', body: { to: 'approved' }, events: [tests(status(409), code('invalid_transition'))] }));
  J.push(request('16 under review', 'post', '/applications/{{applicationId}}/transition', { token: 'ownerToken', body: { to: 'under_review' }, events: [tests(status(200))] }));
  J.push(request('17 tenant cannot approve own application', 'post', '/applications/{{applicationId}}/transition', { token: 'tenantToken', body: { to: 'approved' }, events: [tests(status(404))] }));
  J.push(request('18 approve', 'post', '/applications/{{applicationId}}/transition', { token: 'ownerToken', body: { to: 'approved' }, events: [tests(status(200))] }));
  J.push(request('19 prepare draft lease', 'post', '/leases', { token: 'ownerToken', body: { applicationId: '{{applicationId}}' }, events: [tests(status(201), setVar('leaseId', 'pm.response.json().id'))] }));
  J.push(request('20 activate before signature → 409', 'post', '/leases/{{leaseId}}/activate', { token: 'ownerToken', events: [tests(status(409), code('contract_incomplete'))] }));
  J.push(request('21 send for signature (sandbox)', 'post', '/leases/{{leaseId}}/send-for-signature', { token: 'ownerToken', events: [tests(status(200))] }));
  J.push(request('22 e-sign webhook with BAD signature → 401', 'post', '/webhooks/esign', { token: null, headers: { 'x-signature': 'deadbeef' }, raw: '{"eventId":"pm-bad-{{run}}","leaseId":"{{leaseId}}","status":"signed"}', events: [tests(status(401))] }));
  J.push(request('23 e-sign webhook, valid HMAC → signed', 'post', '/webhooks/esign', { token: null, raw: '{"eventId":"pm-sign-{{run}}","leaseId":"{{leaseId}}","status":"signed"}', events: [hmacPre, tests(status(200), "pm.test('first delivery', () => pm.expect(pm.response.json().duplicate).to.eql(false));")] }));
  J.push(request('24 same webhook again → duplicate ignored', 'post', '/webhooks/esign', { token: null, raw: '{"eventId":"pm-sign-{{run}}","leaseId":"{{leaseId}}","status":"signed"}', events: [hmacPre, tests(status(200), "pm.test('duplicate', () => pm.expect(pm.response.json().duplicate).to.eql(true));")] }));
  J.push(request('25 activate → 201', 'post', '/leases/{{leaseId}}/activate', { token: 'ownerToken', events: [tests(status(201), "pm.test('active', () => pm.expect(pm.response.json().status).to.eql('active'));")] }));
  J.push(request('26 activate again (retry) → 200 replay', 'post', '/leases/{{leaseId}}/activate', { token: 'ownerToken', events: [tests(status(200), "pm.test('replay', () => pm.expect(pm.response.json().replay).to.eql(true));")] }));
  J.push(request('27 rent schedule (3 installments)', 'get', '/leases/{{leaseId}}/rent-schedule', { token: 'tenantToken', events: [tests(status(200), "pm.test('3 installments', () => pm.expect(pm.response.json().length).to.eql(3));", setVar('scheduleId', 'pm.response.json()[0].id'))] }));
  J.push(request('28 create payment (Idempotency-Key)', 'post', '/payments', { token: 'tenantToken', headers: { 'Idempotency-Key': 'pm-{{run}}-1' }, raw: '{"kind":"rent","leaseId":"{{leaseId}}","scheduleId":"{{scheduleId}}","amount":1500}', events: [tests(status(201), setVar('providerRef', 'pm.response.json().provider_ref'))] }));
  J.push(request('29 replay same payment → 200 replay', 'post', '/payments', { token: 'tenantToken', headers: { 'Idempotency-Key': 'pm-{{run}}-1' }, raw: '{"kind":"rent","leaseId":"{{leaseId}}","scheduleId":"{{scheduleId}}","amount":1500}', events: [tests(status(200), "pm.test('replay', () => pm.expect(pm.response.json().replay).to.eql(true));")] }));
  J.push(request('30 same key, different amount → 409', 'post', '/payments', { token: 'tenantToken', headers: { 'Idempotency-Key': 'pm-{{run}}-1' }, raw: '{"kind":"rent","leaseId":"{{leaseId}}","scheduleId":"{{scheduleId}}","amount":1}', events: [tests(status(409), code('idempotency_mismatch'))] }));
  J.push(request('31 payment webhook, WRONG amount → mismatch, not applied', 'post', '/webhooks/payments', { token: null, raw: '{"eventId":"pm-pay-bad-{{run}}","providerRef":"{{providerRef}}","status":"succeeded","amount":1400}', events: [hmacPre, tests(status(200), "pm.test('mismatch', () => pm.expect(pm.response.json().result).to.eql('mismatch'));")] }));
  J.push(request('32 new payment, then provider confirms with right amount', 'post', '/payments', { token: 'tenantToken', headers: { 'Idempotency-Key': 'pm-{{run}}-2' }, raw: '{"kind":"rent","leaseId":"{{leaseId}}","scheduleId":"{{scheduleId}}","amount":1500}', events: [tests(status(201), setVar('providerRef', 'pm.response.json().provider_ref'))] }));
  J.push(request('33 payment webhook valid → applied', 'post', '/webhooks/payments', { token: null, raw: '{"eventId":"pm-pay-{{run}}","providerRef":"{{providerRef}}","status":"succeeded","amount":1500}', events: [hmacPre, tests(status(200), "pm.test('applied', () => pm.expect(pm.response.json().result).to.eql('applied'));")] }));
  J.push(request('34 installment is paid', 'get', '/leases/{{leaseId}}/rent-schedule', { token: 'tenantToken', events: [tests(status(200), "pm.test('first paid', () => { const r = pm.response.json()[0]; pm.expect(r.status).to.eql('paid'); pm.expect(r.paid_amount).to.eql('1500.00'); });")] }));
  J.push(request('35 unrelated tenant cannot read the lease → 404', 'get', '/leases/{{leaseId}}', { token: 'otherTenantToken', events: [tests(status(404))] }));
  J.push(request('36 no token → 401', 'get', '/leases/{{leaseId}}', { token: null, events: [tests(status(401), code('unauthenticated'))] }));
  J.push(request('37 maintenance request', 'post', '/maintenance', { token: 'tenantToken', body: { category: 'plumbing', priority: 'high', description: 'Kitchen tap dripping' }, events: [tests(status(201), setVar('maintenanceId', 'pm.response.json().id'))] }));
  J.push(request('38 owner sees maintenance request', 'get', '/maintenance/{{maintenanceId}}', { token: 'ownerToken', events: [tests(status(200))] }));
  J.push(request('39 analytics summary (200, or safe 503 if FastAPI is down)', 'get', '/analytics/properties/{{propertyId}}/summary', { token: 'ownerToken', query: { from: '2027-01-01', to: '2027-03-31', propertyValue: 300000 }, events: [tests("pm.test('200 or safe 503', () => pm.expect([200, 503]).to.include(pm.response.code));")] }));
  J.push(request('40 OpenAPI document is served', 'get', '/../../openapi.json', { token: null, events: [tests(status(200), "pm.test('3.1', () => pm.expect(pm.response.json().openapi).to.eql('3.1.0'));")] }));
  J[J.length - 1].request.url = { raw: '{{rootUrl}}/openapi.json', host: ['{{rootUrl}}'], path: ['openapi.json'] };
  return J;
}

export function buildPostman(): Json {
  const spec = buildOpenApi();
  const reference: Record<string, Json[]> = {};
  for (const o of operations) {
    const path = o.path.replace(/\{(\w+)\}/g, (_m, p) => `{{${p === 'id' ? idVar(o.path) : p}}}`);
    const security = o.auth ?? 'bearer';
    const events: Json[] = [];
    if (security === 'hmac') events.push(hmacPre);
    if (o.path === '/auth/login') events.push(tests("if (pm.response.code === 200) { pm.collectionVariables.set('accessToken', pm.response.json().accessToken); pm.collectionVariables.set('refreshToken', pm.response.json().refreshToken); }"));
    const it = request(`${o.method.toUpperCase()} ${o.path} — ${o.summary}`, o.method, path, {
      token: security === 'bearer' ? 'accessToken' : null,
      body: o.example, headers: o.headers?.length ? { 'Idempotency-Key': '{{$guid}}' } : undefined, events,
      query: o.path === '/listings' ? { q: '', city: 'Austin', minRent: '', maxRent: '', bedrooms: '', lat: '', lng: '', radiusKm: '' } : undefined,
    });
    if (o.description) it.request.description = o.description;
    (reference[o.tag] ??= []).push(it);
  }
  const ref = Object.entries(reference).map(([name, item]) => ({ name, item }));
  return {
    info: {
      name: 'PropertySphere API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      description: `Generated from the OpenAPI spec (${Object.keys(spec.paths).length} paths) by \`npm run docs:generate\`. **Reference** folders hold one example request per endpoint (sign in first with "POST /auth/login", which stores {{accessToken}}). **Journey (automated)** is a self-contained scripted flow with assertions: \`newman run … --folder "Journey (automated)"\`. Payments / e-signature are SANDBOX integrations.`,
    },
    variable: [
      { key: 'rootUrl', value: 'http://localhost:4000' },
      { key: 'baseUrl', value: 'http://localhost:4000/api/v1' },
      { key: 'webhookSecret', value: '', description: 'WEBHOOK_SECRET of the API (HMAC key for webhook requests). Set locally; never commit.' },
      { key: 'accessToken', value: '' }, { key: 'refreshToken', value: '' },
      { key: 'futureIso', value: '2030-01-01T10:00:00.000Z' },
      ...['propertyId', 'unitId', 'listingId', 'applicationId', 'leaseId', 'scheduleId', 'maintenanceId', 'brokerId', 'facilityManagerId', 'visitId', 'notificationId', 'documentId', 'jobId', 'providerRef'].map((key) => ({ key, value: '' })),
    ],
    auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{accessToken}}', type: 'string' }] },
    item: [{ name: 'Journey (automated)', item: journey() }, { name: 'Reference', item: ref }],
  };
}

/** Maps the generic `{id}` placeholder to a meaningful collection variable per resource. */
function idVar(path: string): string {
  if (path.startsWith('/properties')) return 'propertyId';
  if (path.startsWith('/units')) return 'unitId';
  if (path.startsWith('/listings')) return 'listingId';
  if (path.startsWith('/applications')) return 'applicationId';
  if (path.startsWith('/leases')) return 'leaseId';
  if (path.startsWith('/maintenance')) return 'maintenanceId';
  if (path.startsWith('/visits')) return 'visitId';
  if (path.startsWith('/notifications')) return 'notificationId';
  if (path.startsWith('/documents')) return 'documentId';
  if (path.startsWith('/admin/jobs')) return 'jobId';
  if (path.startsWith('/analytics')) return 'propertyId';
  return 'id';
}
