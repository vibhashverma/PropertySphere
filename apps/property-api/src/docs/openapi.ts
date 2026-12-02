/**
 * OpenAPI 3.1 description of the PropertySphere Express API.
 * Kept honest by test/openapi.test.ts: (1) every registered route is documented and vice-versa,
 * (2) real responses are validated against these schemas, (3) request examples are replayed against the API.
 */
type Json = Record<string, any>;

const S = (type: string | string[], extra: Json = {}) => ({ type, ...extra });
const str = (extra: Json = {}) => S('string', extra);
const uuid = (extra: Json = {}) => S('string', { format: 'uuid', ...extra });
const date = (extra: Json = {}) => S('string', { pattern: '^\\d{4}-\\d{2}-\\d{2}$', example: '2027-01-01', ...extra });
const ts = () => S('string', { format: 'date-time' });
const money = (example = '1500.00') => S('string', { pattern: '^-?\\d+(\\.\\d{1,2})?$', description: 'Exact decimal string (never a float)', example });
const num = (extra: Json = {}) => S('number', extra);
const int = (extra: Json = {}) => S('integer', extra);
const ref = (n: string) => ({ $ref: `#/components/schemas/${n}` });
const obj = (properties: Json, required: string[] = [], extra: Json = {}) => ({ type: 'object', properties, required, ...extra });
const arr = (items: Json) => ({ type: 'array', items });
const enumOf = (...v: string[]) => ({ type: 'string', enum: v });
const nullable = (s: Json) => ({ ...s, type: [s.type, 'null'] });

const paginated = (item: string) => obj({ data: arr(ref(item)), page: int(), pageSize: int(), total: int() }, ['data', 'page', 'pageSize', 'total']);

export const schemas: Json = {
  Error: obj({ error: obj({ code: str({ example: 'validation_error' }), message: str(), details: arr(obj({ path: str(), message: str() })), requestId: str() }, ['code', 'message']) }, ['error']),
  User: obj({ id: uuid(), email: str({ format: 'email' }), role: enumOf('owner', 'broker', 'tenant', 'facility_manager', 'admin') }, ['id', 'email', 'role']),
  AuthResult: obj({ accessToken: str(), refreshToken: str(), user: ref('User') }, ['accessToken', 'refreshToken', 'user']),
  Property: obj({ id: uuid(), owner_id: uuid(), name: str(), property_type: enumOf('apartment', 'house', 'condo', 'studio', 'commercial'), address_line: str(), city: str(), latitude: nullable(S('string')), longitude: nullable(S('string')), status: enumOf('active', 'inactive') }, ['id', 'owner_id', 'name', 'property_type', 'address_line', 'city', 'status']),
  Unit: obj({ id: uuid(), property_id: uuid(), unit_number: str(), bedrooms: int(), bathrooms: str(), area_sqft: nullable(S('integer')), amenities: arr(str()) }, ['id', 'property_id', 'unit_number', 'bedrooms']),
  Listing: obj({ id: uuid(), unit_id: uuid(), title: str(), description: str(), monthly_rent: money(), deposit_amount: money(), available_from: date(), status: enumOf('draft', 'published', 'closed') }, ['id', 'unit_id', 'title', 'monthly_rent', 'status']),
  ListingSummary: obj({ id: uuid(), title: str(), monthly_rent: money(), deposit_amount: money(), available_from: date(), unit_id: uuid(), unit_number: str(), bedrooms: int(), bathrooms: str(), amenities: arr(str()), property_name: str(), property_type: str(), city: str(), address_line: str(), latitude: nullable(S('string')), longitude: nullable(S('string')), distance_km: nullable(S('number')) }, ['id', 'title', 'monthly_rent', 'unit_id', 'city']),
  Inquiry: obj({ id: uuid(), status: enumOf('new', 'contacted', 'closed'), created_at: ts() }, ['id', 'status']),
  Visit: obj({ id: uuid(), listing_id: uuid(), tenant_id: uuid(), scheduled_at: ts(), status: enumOf('requested', 'confirmed', 'completed', 'cancelled') }, ['id', 'listing_id', 'scheduled_at', 'status']),
  Application: obj({ replay: S('boolean', { description: 'true when an Idempotency-Key retry returned the original' }), id: uuid(), unit_id: uuid(), applicant_id: uuid(), desired_start: date(), desired_end: date(), monthly_income: money('5000.00'), occupants: int(), status: enumOf('submitted', 'under_review', 'approved', 'rejected', 'withdrawn'), decision_reason: nullable(S('string')) }, ['id', 'unit_id', 'applicant_id', 'status']),
  Lease: obj({ id: uuid(), unit_id: uuid(), application_id: nullable(S('string')), tenant_id: uuid(), start_date: date(), end_date: date(), monthly_rent: money(), deposit_amount: money(), status: enumOf('draft', 'pending_signature', 'active', 'expired', 'terminated'), signature_status: enumOf('not_requested', 'sent', 'signed', 'declined'), renewed_from: nullable(S('string')) }, ['id', 'unit_id', 'tenant_id', 'start_date', 'end_date', 'status', 'signature_status']),
  RentInstallment: obj({ id: uuid(), lease_id: uuid(), due_date: date(), amount: money(), paid_amount: money('0.00'), status: enumOf('due', 'paid', 'partial', 'overdue') }, ['id', 'due_date', 'amount', 'paid_amount', 'status']),
  Deposit: obj({ id: uuid(), lease_id: uuid(), amount: money(), status: enumOf('pending', 'held', 'refunded') }, ['id', 'amount', 'status']),
  Payment: obj({ applied_amount: money('0.00'), id: uuid(), lease_id: uuid(), schedule_id: nullable(S('string')), kind: enumOf('rent', 'deposit'), amount: money(), status: enumOf('pending', 'succeeded', 'failed'), provider_ref: str({ description: 'SANDBOX provider reference' }), replay: S('boolean', { description: 'true when an Idempotency-Key replay returned the original payment' }) }, ['id', 'kind', 'amount', 'status', 'provider_ref']),
  MaintenanceRequest: obj({ id: uuid(), unit_id: uuid(), tenant_id: uuid(), category: str(), priority: enumOf('low', 'normal', 'high', 'urgent'), description: str(), status: enumOf('open', 'assigned', 'in_progress', 'resolved', 'closed'), assigned_to: nullable(S('string')), cost: nullable(S('string')), resolution: nullable(S('string')) }, ['id', 'unit_id', 'category', 'priority', 'status']),
  Notification: obj({ id: uuid(), kind: str(), title: str(), body: str(), read_at: nullable(S('string')), created_at: ts() }, ['id', 'kind', 'title']),
  Job: obj({ id: S(['string', 'integer']), type: str(), status: enumOf('queued', 'running', 'succeeded', 'dead'), attempts: int(), max_attempts: int(), last_error: nullable(S('string')) }, ['id', 'type', 'status']),
  PropertyPage: paginated('Property'),
  ListingPage: paginated('ListingSummary'),
};

const P = (name: string, extra: Json = {}) => ({ name, in: 'path', required: true, schema: uuid(), ...extra });
const Q = (name: string, schema: Json, description = '') => ({ name, in: 'query', required: false, schema, description });
const pageParams = [Q('page', int({ minimum: 1, default: 1 })), Q('pageSize', int({ minimum: 1, maximum: 100, default: 20 }))];

const errorResponses: Json = {
  400: { description: 'Validation error (`validation_error`) or malformed id', content: { 'application/json': { schema: ref('Error') } } },
  401: { description: 'Missing/invalid/expired access token', content: { 'application/json': { schema: ref('Error') } } },
  403: { description: 'Authenticated but role not permitted', content: { 'application/json': { schema: ref('Error') } } },
  404: { description: 'Not found — also returned when the caller has no access to an existing resource (no existence leak)', content: { 'application/json': { schema: ref('Error') } } },
  409: { description: 'Conflict / illegal state transition / business rule (e.g. `lease_overlap`, `application_not_approved`, `contract_incomplete`, `duplicate_application`)', content: { 'application/json': { schema: ref('Error') } } },
};

interface Op {
  method: 'get' | 'post'; path: string; tag: string; summary: string; description?: string;
  auth?: 'public' | 'bearer' | 'hmac'; roles?: string; params?: Json[]; body?: Json; example?: Json; headers?: Json[];
  ok?: number; response?: Json; errors?: number[]; contentType?: string;
}

const OPS: Op[] = [
  // ---- Auth
  { method: 'post', path: '/auth/register', tag: 'Auth', summary: 'Register a tenant, owner or broker', auth: 'public', ok: 201, response: ref('AuthResult'), errors: [400, 409],
    body: obj({ email: str({ format: 'email' }), password: str({ minLength: 10 }), fullName: str({ minLength: 1 }), role: enumOf('tenant', 'owner', 'broker') }, ['email', 'password', 'fullName']), example: { email: 'new.tenant@example.test', password: 'Password123!', fullName: 'New Tenant', role: 'tenant' } },
  { method: 'post', path: '/auth/login', tag: 'Auth', summary: 'Sign in', auth: 'public', response: ref('AuthResult'), errors: [400, 401],
    body: obj({ email: str({ format: 'email' }), password: str() }, ['email', 'password']), example: { email: 'owner@demo.test', password: 'Password123!' } },
  { method: 'post', path: '/auth/refresh', tag: 'Auth', summary: 'Rotate refresh token', description: 'Old refresh token is revoked. Re-presenting a revoked token revokes all sessions (`token_reuse`).', auth: 'public', response: ref('AuthResult'), errors: [400, 401],
    body: obj({ refreshToken: str() }, ['refreshToken']), example: { refreshToken: '{{refreshToken}}' } },
  { method: 'post', path: '/auth/logout', tag: 'Auth', summary: 'Revoke a refresh token', auth: 'public', ok: 204, errors: [400], body: obj({ refreshToken: str() }, ['refreshToken']), example: { refreshToken: '{{refreshToken}}' } },
  { method: 'get', path: '/auth/me', tag: 'Auth', summary: 'Current user', response: obj({ id: uuid(), email: str(), full_name: str(), role: str() }, ['id', 'role']), errors: [401] },
  { method: 'post', path: '/auth/admin/users', tag: 'Admin', summary: 'Create any-role user', roles: 'admin', ok: 201, errors: [400, 401, 403, 409],
    body: obj({ email: str({ format: 'email' }), password: str({ minLength: 10 }), fullName: str(), role: enumOf('tenant', 'owner', 'broker', 'facility_manager', 'admin') }, ['email', 'password', 'fullName', 'role']), example: { email: 'fm2@example.test', password: 'Password123!', fullName: 'Fay Facility', role: 'facility_manager' } },
  { method: 'get', path: '/auth/admin/users', tag: 'Admin', summary: 'List users', roles: 'admin', errors: [401, 403], response: arr(obj({ id: uuid(), email: str(), role: str() })) },
  { method: 'post', path: '/auth/admin/users/{id}/deactivate', tag: 'Admin', summary: 'Disable an account immediately', roles: 'admin',
    description: 'Blocks login and refresh, revokes all refresh tokens, and — because every request re-checks the account in the database — invalidates live access tokens at once. An admin cannot deactivate themselves (409 `cannot_deactivate_self`).', ok: 204, params: [P('id')], errors: [400, 401, 403, 404, 409] },
  { method: 'post', path: '/auth/admin/users/{id}/reactivate', tag: 'Admin', summary: 'Re-enable an account', roles: 'admin', ok: 204, params: [P('id')], errors: [400, 401, 403, 404] },
  { method: 'get', path: '/auth/admin/audit', tag: 'Admin', summary: 'Recent audit log entries', roles: 'admin', errors: [401, 403], response: arr(obj({ id: S(['string', 'integer']), action: str() })) },

  // ---- Properties & units
  { method: 'post', path: '/properties', tag: 'Properties', summary: 'Create a property', roles: 'owner (admin must pass ownerId)', ok: 201, response: ref('Property'), errors: [400, 401, 403],
    body: obj({ name: str(), propertyType: enumOf('apartment', 'house', 'condo', 'studio', 'commercial'), addressLine: str(), city: str(), latitude: num({ minimum: -90, maximum: 90 }), longitude: num({ minimum: -180, maximum: 180 }), ownerId: uuid() }, ['name', 'propertyType', 'addressLine', 'city']),
    example: { name: 'Postman Plaza', propertyType: 'apartment', addressLine: '9 Collection Rd', city: 'Austin', latitude: 30.27, longitude: -97.74 } },
  { method: 'get', path: '/properties', tag: 'Properties', summary: 'List properties visible to the caller', description: 'Scoped: owner → owned, broker/facility manager → assigned, admin → all, tenant → none.', params: pageParams, response: ref('PropertyPage'), errors: [400, 401] },
  { method: 'get', path: '/properties/{id}', tag: 'Properties', summary: 'Get a property', params: [P('id')], response: ref('Property'), errors: [400, 401, 404] },
  { method: 'post', path: '/properties/{id}/brokers', tag: 'Properties', summary: 'Assign a broker', roles: 'owner, admin', ok: 204, params: [P('id')], errors: [400, 401, 404], body: obj({ userId: uuid() }, ['userId']), example: { userId: '{{brokerId}}' } },
  { method: 'get', path: '/properties/{id}/facility-managers', tag: 'Properties', summary: 'List facility managers of a property', params: [P('id')], errors: [401, 404], response: arr(obj({ id: uuid(), full_name: str() })) },
  { method: 'post', path: '/properties/{id}/facility-managers', tag: 'Properties', summary: 'Assign a facility manager', roles: 'owner, admin', ok: 204, params: [P('id')], errors: [400, 401, 404], body: obj({ userId: uuid() }, ['userId']), example: { userId: '{{facilityManagerId}}' } },
  { method: 'get', path: '/properties/{id}/units', tag: 'Units', summary: 'List units of a property', params: [P('id')], response: arr(ref('Unit')), errors: [401, 404] },
  { method: 'post', path: '/properties/{id}/units', tag: 'Units', summary: 'Create a unit', roles: 'owner, assigned broker, admin', ok: 201, params: [P('id')], response: ref('Unit'), errors: [400, 401, 404, 409],
    body: obj({ unitNumber: str(), bedrooms: int({ minimum: 0 }), bathrooms: num({ minimum: 0 }), areaSqft: int({ minimum: 1 }), amenities: arr(str()) }, ['unitNumber', 'bedrooms', 'bathrooms']), example: { unitNumber: 'P1', bedrooms: 2, bathrooms: 1, amenities: ['parking'] } },

  // ---- Listings & search
  { method: 'post', path: '/units/{id}/listings', tag: 'Listings', summary: 'Create a draft listing', roles: 'owner, assigned broker, admin', ok: 201, params: [P('id')], response: ref('Listing'), errors: [400, 401, 404],
    body: obj({ title: str(), description: str(), monthlyRent: num({ exclusiveMinimum: 0 }), depositAmount: num({ minimum: 0 }), availableFrom: date() }, ['title', 'monthlyRent', 'availableFrom']), example: { title: 'Postman 2BR', description: 'Bright unit', monthlyRent: 1500, depositAmount: 1500, availableFrom: '2027-01-01' } },
  { method: 'post', path: '/listings/{id}/status', tag: 'Listings', summary: 'Publish or close a listing', description: 'draft→published|closed, published→closed. Only one published listing per unit.', params: [P('id')], response: ref('Listing'), errors: [400, 401, 404, 409],
    body: obj({ to: enumOf('published', 'closed') }, ['to']), example: { to: 'published' } },
  { method: 'get', path: '/manage/listings', tag: 'Listings', summary: 'All listings (any status) for properties the caller manages', errors: [401], response: arr(ref('Listing')) },
  { method: 'get', path: '/listings/{id}/history', tag: 'Listings', summary: 'Listing status/price history', roles: 'owner, assigned broker, admin', params: [P('id')], errors: [401, 404], response: arr(obj({ id: S(['string', 'integer']), to_status: str() })) },
  { method: 'get', path: '/listings', tag: 'Search', summary: 'Search published listings', auth: 'public',
    description: 'Only published listings whose unit is not under an active lease at the listing\'s available date. Radius search uses a haversine approximation (~0.5% error) — see docs.',
    params: [...pageParams, Q('q', str(), 'keyword in title, property name or address'), Q('city', str()), Q('type', enumOf('apartment', 'house', 'condo', 'studio', 'commercial')), Q('minRent', num()), Q('maxRent', num()), Q('bedrooms', int(), 'minimum'), Q('bathrooms', num(), 'minimum'), Q('amenities', str(), 'comma separated, all required'), Q('lat', num({ minimum: -90, maximum: 90 })), Q('lng', num({ minimum: -180, maximum: 180 })), Q('radiusKm', num({ maximum: 500 }), 'requires lat & lng'), Q('sort', enumOf('rent_asc', 'rent_desc', 'newest', 'distance'))],
    response: ref('ListingPage'), errors: [400] },
  { method: 'get', path: '/listings/{id}', tag: 'Search', summary: 'Published listing detail', auth: 'public', params: [P('id')], response: obj({ id: uuid(), title: str(), monthly_rent: money(), unit_id: uuid(), property_name: str(), available: S('boolean', { description: 'false while an active lease extends past the listing available date; visits and applications are then refused' }) }, ['id', 'title', 'monthly_rent', 'available']), errors: [400, 404] },
  { method: 'get', path: '/geo/area-stats', tag: 'Search', summary: 'Rent statistics by grid cell (computed by the FastAPI service)', auth: 'public', params: [Q('cellDegrees', num({ maximum: 10, default: 0.05 }))], errors: [400, 502, 503], response: obj({ method: str(), cells: arr(obj({ count: int(), avg_rent: nullable(S('string')) })) }, ['cells']) },

  // ---- Inquiries & visits
  { method: 'post', path: '/listings/{id}/inquiries', tag: 'Inquiries', summary: 'Send an inquiry (anonymous allowed; attaches the tenant if a valid token is sent)', auth: 'public', ok: 201, params: [P('id')], response: ref('Inquiry'), errors: [400, 404],
    body: obj({ name: str(), email: str({ format: 'email' }), message: str() }, ['name', 'email', 'message']), example: { name: 'Pat Prospect', email: 'pat@example.test', message: 'Is parking included?' } },
  { method: 'get', path: '/inquiries', tag: 'Inquiries', summary: 'Inquiries on managed properties', roles: 'owner, broker, admin', params: pageParams, errors: [401, 403], response: obj({ data: arr(ref('Inquiry')), page: int(), pageSize: int(), total: int() }, ['data', 'total']) },
  { method: 'post', path: '/listings/{id}/visits', tag: 'Visits', summary: 'Request a site visit', description: 'Refused with `unit_not_available` while the unit is leased and `duplicate_visit` for an identical open request.', roles: 'tenant', ok: 201, params: [P('id')], response: ref('Visit'), errors: [400, 401, 403, 404],
    body: obj({ scheduledAt: ts() }, ['scheduledAt']), example: { scheduledAt: '{{futureIso}}' } },
  { method: 'get', path: '/visits', tag: 'Visits', summary: 'My visits (tenant) or visits on managed properties', response: arr(ref('Visit')), errors: [401] },
  { method: 'post', path: '/visits/{id}/status', tag: 'Visits', summary: 'Confirm / complete / cancel a visit', description: 'Tenants may only cancel their own.', params: [P('id')], response: ref('Visit'), errors: [400, 401, 404, 409],
    body: obj({ to: enumOf('confirmed', 'completed', 'cancelled') }, ['to']), example: { to: 'confirmed' } },

  // ---- Applications
  { method: 'post', path: '/applications', tag: 'Applications', summary: 'Submit a rental application', description: 'Does NOT reserve the unit or create a tenancy. One open application per applicant per unit (`duplicate_application`). Refused with `unit_not_available` when an active lease overlaps the requested period. Send an optional `Idempotency-Key`: a retry with the same key and body returns the ORIGINAL application (200, `replay:true`); same key with a different body → 409 `idempotency_mismatch`.', roles: 'tenant', ok: 201,
    headers: [{ name: 'Idempotency-Key', in: 'header', required: false, schema: str({ minLength: 1, maxLength: 100 }) }], response: ref('Application'), errors: [400, 401, 403, 409],
    body: obj({ unitId: uuid(), desiredStart: date(), desiredEnd: date(), monthlyIncome: num({ minimum: 0 }), occupants: int({ minimum: 1 }) }, ['unitId', 'desiredStart', 'desiredEnd', 'monthlyIncome']), example: { unitId: '{{unitId}}', desiredStart: '2027-01-01', desiredEnd: '2027-06-30', monthlyIncome: 5000 } },
  { method: 'get', path: '/applications', tag: 'Applications', summary: 'My applications (tenant) or applications on managed properties', response: arr(ref('Application')), errors: [401] },
  { method: 'post', path: '/applications/{id}/transition', tag: 'Applications', summary: 'Review workflow transition', description: 'submitted→under_review→approved|rejected (reason required to reject); applicant may withdraw. Each transition is recorded in history and notifies the applicant.', params: [P('id')], response: ref('Application'), errors: [400, 401, 404, 409],
    body: obj({ to: enumOf('under_review', 'approved', 'rejected', 'withdrawn'), reason: str() }, ['to']), example: { to: 'under_review' } },

  // ---- Leases
  { method: 'post', path: '/leases', tag: 'Leases', summary: 'Prepare a draft lease from an APPROVED application', description: 'Idempotent per application. A draft is not a tenancy.', roles: 'owner, assigned broker, admin', ok: 201, response: ref('Lease'), errors: [400, 401, 403, 404, 409],
    body: obj({ applicationId: uuid() }, ['applicationId']), example: { applicationId: '{{applicationId}}' } },
  { method: 'get', path: '/leases', tag: 'Leases', summary: 'My leases (tenant) or leases on managed properties', response: arr(ref('Lease')), errors: [401] },
  { method: 'get', path: '/leases/{id}', tag: 'Leases', summary: 'Lease with status history', params: [P('id')], response: { allOf: [ref('Lease'), obj({ history: arr(obj({ from_status: nullable(S('string')), to_status: str() })) }, ['history'])] }, errors: [401, 404] },
  { method: 'post', path: '/leases/{id}/send-for-signature', tag: 'Leases', summary: 'Request e-signature (SANDBOX — simulated, not legally binding)', description: 'Also the recovery path after a declined signature: re-sending starts a new attempt.', roles: 'managers', params: [P('id')], response: ref('Lease'), errors: [401, 404, 409] },
  { method: 'post', path: '/leases/{id}/activate', tag: 'Leases', summary: 'Activate a lease (capstone rule)', roles: 'managers',
    description: 'Atomic and idempotent. Requires: approved application (new leases), signed contract, and NO overlapping active lease on the unit (row lock + DB exclusion constraint). 201 on first activation, 200 with `replay:true` on retry. Creates rent schedule and deposit record. Also refused with `lease_period_ended` when the term has already passed, and closes out competing open applications for the overlapping period. Every 409 rejection is written to the audit log (`lease.activation_rejected`).', params: [P('id')], response: ref('Lease'), ok: 201, errors: [401, 404, 409] },
  { method: 'post', path: '/leases/{id}/renew', tag: 'Leases', summary: 'Create a renewal draft starting the day after the lease ends', description: 'Idempotent. The renewal must be signed and activated like any lease.', roles: 'managers', ok: 201, params: [P('id')], response: ref('Lease'), errors: [400, 401, 404, 409],
    body: obj({ newEndDate: date(), monthlyRent: num({ exclusiveMinimum: 0 }) }, ['newEndDate']), example: { newEndDate: '2027-12-31' } },
  { method: 'post', path: '/leases/{id}/terminate', tag: 'Leases', summary: 'Terminate a lease', roles: 'managers', params: [P('id')], response: ref('Lease'), errors: [400, 401, 404, 409], body: obj({ reason: str() }, ['reason']), example: { reason: 'Mutual agreement' } },

  // ---- Rent, deposits, payments
  { method: 'get', path: '/leases/{id}/rent-schedule', tag: 'Rent', summary: 'Rent installments', params: [P('id')], response: arr(ref('RentInstallment')), errors: [401, 404] },
  { method: 'get', path: '/leases/{id}/deposit', tag: 'Rent', summary: 'Deposit record (null when none)', params: [P('id')], response: nullable(ref('Deposit')) as Json, errors: [401, 404] },
  { method: 'get', path: '/leases/{id}/payments', tag: 'Payments', summary: 'Payments on a lease', params: [P('id')], response: arr(ref('Payment')), errors: [401, 404] },
  { method: 'post', path: '/payments', tag: 'Payments', summary: 'Create a payment (SANDBOX provider)', description: 'Requires `Idempotency-Key`. Same key + same body → original payment (200, `replay:true`); same key + different body → 409. Refused when the installment/deposit is already paid (`already_paid`), when the amount exceeds what is still payable after payments in progress (`exceeds_outstanding`), or when a deposit is not paid in full (`deposit_amount_mismatch`). Money is applied only when the signed provider webhook arrives.', roles: 'tenant', ok: 201,
    headers: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: str({ maxLength: 100 }) }], response: ref('Payment'), errors: [400, 401, 403, 404, 409],
    body: obj({ kind: enumOf('rent', 'deposit'), leaseId: uuid(), scheduleId: uuid(), amount: num({ exclusiveMinimum: 0 }) }, ['kind', 'leaseId', 'amount']), example: { kind: 'rent', leaseId: '{{leaseId}}', scheduleId: '{{scheduleId}}', amount: 1500 } },

  // ---- Maintenance
  { method: 'post', path: '/maintenance', tag: 'Maintenance', summary: 'Submit a maintenance request (needs an active lease)', roles: 'tenant', ok: 201, response: ref('MaintenanceRequest'), errors: [400, 401, 403],
    body: obj({ category: str(), priority: enumOf('low', 'normal', 'high', 'urgent'), description: str() }, ['category', 'description']), example: { category: 'plumbing', priority: 'high', description: 'Kitchen tap dripping' } },
  { method: 'get', path: '/maintenance', tag: 'Maintenance', summary: 'Requests visible to the caller', response: arr(ref('MaintenanceRequest')), errors: [401] },
  { method: 'get', path: '/maintenance/{id}', tag: 'Maintenance', summary: 'Request with status history', params: [P('id')], response: ref('MaintenanceRequest'), errors: [401, 404] },
  { method: 'post', path: '/maintenance/{id}/assign', tag: 'Maintenance', summary: 'Assign to a facility manager of the property', roles: 'owner, broker, admin', params: [P('id')], response: ref('MaintenanceRequest'), errors: [400, 401, 404, 409], body: obj({ assigneeId: uuid() }, ['assigneeId']), example: { assigneeId: '{{facilityManagerId}}' } },
  { method: 'post', path: '/maintenance/{id}/status', tag: 'Maintenance', summary: 'Advance work: in_progress → resolved (resolution required) → closed', params: [P('id')], response: ref('MaintenanceRequest'), errors: [400, 401, 403, 404, 409],
    body: obj({ to: enumOf('in_progress', 'resolved', 'closed'), note: str(), resolution: str(), cost: num({ minimum: 0 }) }, ['to']), example: { to: 'in_progress' } },

  // ---- Documents
  { method: 'post', path: '/documents', tag: 'Documents', summary: 'Upload a document (local-disk storage adapter)', description: 'Only parties to the entity (applicant/tenant, managers; facility managers for maintenance only). Storage key is server-generated.', ok: 201, errors: [400, 401, 404],
    body: obj({ entityType: enumOf('application', 'lease', 'maintenance'), entityId: uuid(), filename: str({ pattern: '^[\\w.\\- ]+$' }), contentBase64: str() }, ['entityType', 'entityId', 'filename', 'contentBase64']), example: { entityType: 'application', entityId: '{{applicationId}}', filename: 'proof.txt', contentBase64: 'c3ludGhldGljIGRvYw==' }, response: obj({ id: uuid(), filename: str() }, ['id']) },
  { method: 'get', path: '/documents/{id}/download', tag: 'Documents', summary: 'Download a document', params: [P('id')], errors: [401, 404], contentType: 'application/octet-stream', response: { type: 'string', format: 'binary' } },

  // ---- Analytics
  { method: 'get', path: '/analytics/properties/{id}/summary', tag: 'Analytics', summary: 'Occupancy, arrears, maintenance cost, yield and valuation ESTIMATE', roles: 'owner, assigned broker, admin',
    description: 'Reads authoritative rows from PostgreSQL and delegates the calculation to the FastAPI service (timeout 3 s, 2 retries on 5xx/network, then `503 analytics_unavailable`). Valuation is an estimate from stated assumptions, not an appraisal.',
    params: [P('id'), Q('from', date()), Q('to', date()), Q('propertyValue', num(), 'enables rental yield'), Q('annualOperatingCosts', num(), 'default: maintenance in period'), Q('vacancyRatePct', num({ minimum: 0, maximum: 100, default: 5 })), Q('capRatePct', num({ exclusiveMinimum: 0, maximum: 30, default: 6 }))],
    errors: [400, 401, 404, 409, 502, 503], response: obj({ propertyId: uuid(), occupancy: obj({ occupancy_rate_pct: str() }), arrears: obj({ total_arrears: str() }), maintenance: obj({ total_cost: str() }), rentalYield: nullable(S('object')), valuation: nullable(S('object')) }, ['occupancy', 'arrears', 'maintenance']) },
  { method: 'get', path: '/analytics/health', tag: 'Analytics', summary: 'Is the analytics service reachable?', response: obj({ analytics: enumOf('up', 'degraded', 'down') }, ['analytics']), errors: [401] },

  // ---- Notifications & jobs
  { method: 'get', path: '/notifications', tag: 'Notifications', summary: 'My latest notifications', response: obj({ data: arr(ref('Notification')), unread: int() }, ['data', 'unread']), errors: [401] },
  { method: 'post', path: '/notifications/{id}/read', tag: 'Notifications', summary: 'Mark a notification read', ok: 204, params: [P('id')], errors: [400, 401, 404] },
  { method: 'get', path: '/admin/jobs', tag: 'Admin', summary: 'Queue counts and recent jobs', roles: 'admin', params: [Q('status', enumOf('queued', 'running', 'succeeded', 'dead'))], response: obj({ counts: S('object'), jobs: arr(ref('Job')) }, ['counts', 'jobs']), errors: [400, 401, 403] },
  { method: 'post', path: '/admin/jobs/{id}/retry', tag: 'Admin', summary: 'Requeue a dead job (controlled recovery)', roles: 'admin', params: [{ name: 'id', in: 'path', required: true, schema: int() }], response: obj({ requeued: int() }, ['requeued']), errors: [400, 401, 403, 409] },
  { method: 'post', path: '/admin/jobs/sweep', tag: 'Admin', summary: 'Run the lease-expiry / overdue sweep now', roles: 'admin', response: obj({ expiredLeases: int(), overdueRent: int() }), errors: [401, 403] },

  // ---- Webhooks (provider → API) and sandbox helpers
  { method: 'post', path: '/webhooks/esign', tag: 'Webhooks', summary: 'E-signature provider callback (SANDBOX)', auth: 'hmac', description: 'Header `x-signature` = hex HMAC-SHA256 of the raw body with WEBHOOK_SECRET. Duplicate `eventId` → `{duplicate:true}`.', errors: [400, 401, 409],
    body: obj({ eventId: str(), leaseId: uuid(), status: enumOf('signed', 'declined') }, ['eventId', 'leaseId', 'status']), response: obj({ received: S('boolean'), duplicate: S('boolean') }, ['received']) },
  { method: 'post', path: '/webhooks/payments', tag: 'Webhooks', summary: 'Payment provider callback (SANDBOX)', auth: 'hmac', description: 'Signed like the e-sign webhook. Result is one of `applied`, `applied_late` (provider settled a payment the reconciler had already expired — applied and audited), `duplicate`, `already_settled`, `failed`, `mismatch` (amount differs from the expected payment → not applied, audited). Credit is capped at what is still owed; any excess is audited as `payment.overpayment`.', errors: [400, 401, 404],
    body: obj({ eventId: str(), providerRef: str(), status: enumOf('succeeded', 'failed'), amount: num({ exclusiveMinimum: 0 }) }, ['eventId', 'providerRef', 'status', 'amount']), response: obj({ received: S('boolean'), result: str() }, ['received', 'result']) },
  { method: 'post', path: '/sandbox/esign/{leaseId}/sign', tag: 'Sandbox', summary: 'DEV ONLY: tenant "signs" via the sandbox provider', description: 'Enabled only when SANDBOX_ENABLED=true; 404 otherwise.', roles: 'tenant on the lease', params: [P('leaseId')], errors: [401, 404, 409], response: obj({ received: S('boolean') }) },
  { method: 'post', path: '/sandbox/payments/{ref}/settle', tag: 'Sandbox', summary: 'DEV ONLY: settle a sandbox payment through the signed webhook path', roles: 'payer tenant', params: [{ name: 'ref', in: 'path', required: true, schema: str() }], errors: [401, 404], response: obj({ received: S('boolean'), result: str() }) },
];

const OPS_PATH_PREFIX = '/api/v1';
const SECURITY: Record<string, Json[]> = { public: [], bearer: [{ bearerAuth: [] }], hmac: [{ webhookSignature: [] }] };

export function buildOpenApi(): Json {
  const paths: Json = {};
  for (const o of OPS) {
    const auth = o.auth ?? 'bearer';
    const okCode = o.ok ?? 200;
    const responses: Json = {};
    responses[okCode] = o.response ? { description: 'Success', content: { [o.contentType ?? 'application/json']: { schema: o.response } } } : { description: okCode === 204 ? 'No content' : 'Success' };
    for (const e of o.errors ?? []) responses[e] = errorResponses[e] ?? { description: e === 502 ? 'Analytics service rejected the request' : 'Analytics service unavailable (safe error, no internals)', content: { 'application/json': { schema: ref('Error') } } };
    if (auth === 'bearer' && !responses[401]) responses[401] = errorResponses[401];
    const op: Json = {
      tags: [o.tag], summary: o.summary, operationId: `${o.method}_${o.path.replace(/[{}]/g, '').replace(/\W+/g, '_').replace(/^_|_$/g, '')}`,
      security: SECURITY[auth], responses,
    };
    const desc = [o.description, o.roles ? `**Roles:** ${o.roles}` : '', auth === 'public' ? '**Public** (no token).' : ''].filter(Boolean).join('\n\n');
    if (desc) op.description = desc;
    const parameters = [...(o.params ?? []), ...(o.headers ?? [])];
    if (parameters.length) op.parameters = parameters;
    if (o.body) op.requestBody = { required: true, content: { 'application/json': { schema: o.body, ...(o.example ? { example: o.example } : {}) } } };
    (paths[o.path] ??= {})[o.method] = op;
  }
  paths['/health'] = { get: { tags: ['Ops'], summary: 'Liveness', security: [], servers: [{ url: '/' }], responses: { 200: { description: 'ok', content: { 'application/json': { schema: obj({ status: str() }) } } } } } };
  paths['/openapi.json'] = { get: { tags: ['Ops'], summary: 'This OpenAPI document (also rendered at /docs)', security: [], servers: [{ url: '/' }], responses: { 200: { description: 'OpenAPI 3.1 JSON' } } } };
  paths['/ready'] = { get: { tags: ['Ops'], summary: 'Readiness (checks the database)', security: [], servers: [{ url: '/' }], responses: { 200: { description: 'ready' }, 503: { description: 'database unavailable' } } } };
  return {
    openapi: '3.1.0',
    info: {
      title: 'PropertySphere API', version: '1.0.0',
      description: 'Express business API (system of record). All money in responses is an exact decimal **string**. Errors use `{error:{code,message,details?,requestId}}`; every response carries `x-request-id`.\n\n**Integrations are SANDBOX/simulated** (payments, e-signature, email); nothing is legally binding and no real money moves. Documents use a local-disk adapter. Pagination: `page`/`pageSize` (max 100) where listed; other lists are capped (≤100–200 rows).',
    },
    servers: [{ url: `http://localhost:4000${OPS_PATH_PREFIX}`, description: 'Local' }],
    tags: [...new Set(OPS.map((o) => o.tag))].concat('Ops').map((name) => ({ name })),
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Access token (15 min) from /auth/login or /auth/register.' },
        webhookSignature: { type: 'apiKey', in: 'header', name: 'x-signature', description: 'Hex HMAC-SHA256 of the raw request body using WEBHOOK_SECRET.' },
      },
      schemas,
    },
    paths,
  };
}

export const operations = OPS;
