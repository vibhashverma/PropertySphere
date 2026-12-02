#### `application_history`

Every application state change with actor and reason.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | bigint | no | PK; auto-increment |
| application_id | uuid | no | FK → applications |
| actor_id | uuid | yes | FK → users |
| from_status | text | yes |  |
| to_status | text | no |  |
| reason | text | yes |  |
| at | timestamp with time zone | no | default now() |

#### `applications`

Rental applications; one open application per applicant per unit; idempotency key for retries.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| unit_id | uuid | no | FK → units |
| listing_id | uuid | yes | FK → listings |
| applicant_id | uuid | no | FK → users |
| desired_start | date | no |  |
| desired_end | date | no |  |
| monthly_income | numeric | no |  |
| occupants | integer | no | default 1 |
| status | text | no | default 'submitted'::text |
| decision_reason | text | yes |  |
| reviewed_by | uuid | yes | FK → users |
| created_at | timestamp with time zone | no | default now() |
| idempotency_key | text | yes |  |

*Constraints & indexes:*

- `CHECK ((desired_end > desired_start))`
- `CHECK ((monthly_income >= (0)::numeric))`
- `CHECK ((occupants >= 1))`
- `CHECK ((status = ANY (ARRAY['submitted'::text, 'under_review'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text])))`
- `UNIQUE INDEX applications_idem_uq ON applications USING btree (applicant_id, idempotency_key) WHERE (idempotency_key IS NOT NULL)`
- `UNIQUE INDEX applications_open_uq ON applications USING btree (unit_id, applicant_id) WHERE (status = ANY (ARRAY['submitted'::text, 'under_review'::text, 'approved'::text]))`

#### `audit_logs`

Append-only record of important actions with actor and request id.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | bigint | no | PK; auto-increment |
| actor_id | uuid | yes |  |
| action | text | no |  |
| entity_type | text | yes |  |
| entity_id | text | yes |  |
| request_id | text | yes |  |
| detail | jsonb | yes |  |
| at | timestamp with time zone | no | default now() |

#### `deposits`

Security deposit record per lease.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| lease_id | uuid | no | FK → leases |
| amount | numeric | no |  |
| status | text | no | default 'pending'::text |
| updated_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((amount >= (0)::numeric))`
- `CHECK ((status = ANY (ARRAY['pending'::text, 'held'::text, 'refunded'::text])))`
- `UNIQUE (lease_id)`

#### `documents`

Document metadata (polymorphic owner: application / lease / maintenance); bytes live in storage.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| uploader_id | uuid | no | FK → users |
| entity_type | text | no |  |
| entity_id | uuid | no |  |
| filename | text | no |  |
| storage_key | text | no |  |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((entity_type = ANY (ARRAY['application'::text, 'lease'::text, 'maintenance'::text])))`

#### `idempotency_keys`

Reserved generic idempotency store (payments and applications use their own unique keys).

| Column | Type | Null | Notes |
|---|---|---|---|
| user_id | uuid | no | PK |
| key | text | no | PK |
| response | jsonb | yes |  |
| status_code | integer | yes |  |
| created_at | timestamp with time zone | no | default now() |

#### `inquiries`

Questions about a listing (anonymous or tenant).

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| listing_id | uuid | no | FK → listings |
| tenant_id | uuid | yes | FK → users |
| name | text | no |  |
| email | text | no |  |
| message | text | no |  |
| status | text | no | default 'new'::text |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((status = ANY (ARRAY['new'::text, 'contacted'::text, 'closed'::text])))`

#### `jobs`

PostgreSQL-backed job queue (retry, backoff, dead-letter).

| Column | Type | Null | Notes |
|---|---|---|---|
| id | bigint | no | PK; auto-increment |
| type | text | no |  |
| payload | jsonb | no | default '{}'::jsonb |
| status | text | no | default 'queued'::text |
| attempts | integer | no | default 0 |
| max_attempts | integer | no | default 5 |
| run_at | timestamp with time zone | no | default now() |
| locked_at | timestamp with time zone | yes |  |
| locked_by | text | yes |  |
| last_error | text | yes |  |
| dedupe_key | text | yes |  |
| created_at | timestamp with time zone | no | default now() |
| finished_at | timestamp with time zone | yes |  |

*Constraints & indexes:*

- `CHECK ((max_attempts >= 1))`
- `CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'succeeded'::text, 'dead'::text])))`
- `UNIQUE (dedupe_key)`
- `INDEX jobs_claim_idx ON jobs USING btree (run_at) WHERE (status = 'queued'::text)`
- `INDEX jobs_running_idx ON jobs USING btree (locked_at) WHERE (status = 'running'::text)`

#### `lease_history`

Every lease state change with actor and reason.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | bigint | no | PK; auto-increment |
| lease_id | uuid | no | FK → leases |
| actor_id | uuid | yes | FK → users |
| from_status | text | yes |  |
| to_status | text | no |  |
| reason | text | yes |  |
| at | timestamp with time zone | no | default now() |

#### `leases`

Lease contract; `EXCLUDE` constraint forbids overlapping ACTIVE leases on a unit.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| unit_id | uuid | no | FK → units |
| application_id | uuid | no | FK → applications |
| tenant_id | uuid | no | FK → users |
| start_date | date | no |  |
| end_date | date | no |  |
| monthly_rent | numeric | no |  |
| deposit_amount | numeric | no | default 0 |
| status | text | no | default 'draft'::text |
| signature_status | text | no | default 'not_requested'::text |
| renewed_from | uuid | yes | FK → leases |
| activated_at | timestamp with time zone | yes |  |
| created_at | timestamp with time zone | no | default now() |
| signature_attempt | integer | no | default 0 |

*Constraints & indexes:*

- `CHECK ((end_date > start_date))`
- `CHECK ((deposit_amount >= (0)::numeric))`
- `CHECK ((monthly_rent > (0)::numeric))`
- `CHECK ((signature_status = ANY (ARRAY['not_requested'::text, 'sent'::text, 'signed'::text, 'declined'::text])))`
- `CHECK ((status = ANY (ARRAY['draft'::text, 'pending_signature'::text, 'active'::text, 'expired'::text, 'terminated'::text])))`
- `UNIQUE (application_id)`
- `EXCLUDE USING gist (unit_id WITH =, daterange(start_date, end_date, '[]'::text) WITH &&) WHERE ((status = 'active'::text))`

#### `listing_history`

Status/price history of listings.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | bigint | no | PK; auto-increment |
| listing_id | uuid | no | FK → listings |
| actor_id | uuid | yes | FK → users |
| from_status | text | yes |  |
| to_status | text | no |  |
| monthly_rent | numeric | yes |  |
| at | timestamp with time zone | no | default now() |

#### `listings`

Marketing record for a unit; at most one `published` listing per unit.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| unit_id | uuid | no | FK → units |
| title | text | no |  |
| description | text | no | default ''::text |
| monthly_rent | numeric | no |  |
| deposit_amount | numeric | no | default 0 |
| available_from | date | no |  |
| status | text | no | default 'draft'::text |
| created_by | uuid | no | FK → users |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((deposit_amount >= (0)::numeric))`
- `CHECK ((monthly_rent > (0)::numeric))`
- `CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'closed'::text])))`
- `UNIQUE INDEX listings_one_published_per_unit ON listings USING btree (unit_id) WHERE (status = 'published'::text)`

#### `maintenance_history`

Maintenance status changes.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | bigint | no | PK; auto-increment |
| request_id | uuid | no | FK → maintenance_requests |
| actor_id | uuid | yes | FK → users |
| from_status | text | yes |  |
| to_status | text | no |  |
| note | text | yes |  |
| at | timestamp with time zone | no | default now() |

#### `maintenance_requests`

Tenant maintenance requests with assignment, cost and resolution.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| unit_id | uuid | no | FK → units |
| tenant_id | uuid | no | FK → users |
| category | text | no |  |
| priority | text | no | default 'normal'::text |
| description | text | no |  |
| status | text | no | default 'open'::text |
| assigned_to | uuid | yes | FK → users |
| cost | numeric | yes |  |
| resolution | text | yes |  |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((cost >= (0)::numeric))`
- `CHECK ((priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text])))`
- `CHECK ((status = ANY (ARRAY['open'::text, 'assigned'::text, 'in_progress'::text, 'resolved'::text, 'closed'::text])))`

#### `notifications`

In-app notifications created by the worker (de-duplicated).

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| user_id | uuid | no | FK → users |
| kind | text | no |  |
| title | text | no |  |
| body | text | no | default ''::text |
| dedupe_key | text | no |  |
| email_status | text | no | default 'pending'::text |
| read_at | timestamp with time zone | yes |  |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((email_status = ANY (ARRAY['pending'::text, 'sandbox_sent'::text, 'failed'::text])))`
- `UNIQUE (dedupe_key)`

#### `payments`

Payment attempts (sandbox provider); idempotency key; `applied_amount` is what was actually credited.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| lease_id | uuid | no | FK → leases |
| schedule_id | uuid | yes | FK → rent_schedules |
| kind | text | no |  |
| amount | numeric | no |  |
| status | text | no | default 'pending'::text |
| provider_ref | text | yes |  |
| idempotency_key | text | no |  |
| created_by | uuid | yes | FK → users |
| created_at | timestamp with time zone | no | default now() |
| applied_amount | numeric | no | default 0 |
| failure_reason | text | yes |  |

*Constraints & indexes:*

- `CHECK ((amount > (0)::numeric))`
- `CHECK ((applied_amount >= (0)::numeric))`
- `CHECK ((failure_reason = ANY (ARRAY['expired'::text, 'provider_failed'::text, 'amount_mismatch'::text])))`
- `CHECK ((kind = ANY (ARRAY['rent'::text, 'deposit'::text])))`
- `CHECK ((status = ANY (ARRAY['pending'::text, 'succeeded'::text, 'failed'::text])))`
- `UNIQUE (created_by, idempotency_key)`

#### `properties`

A building/site owned by one owner; optional coordinates for location search.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| owner_id | uuid | no | FK → users |
| name | text | no |  |
| property_type | text | no |  |
| address_line | text | no |  |
| city | text | no |  |
| country | text | no | default 'US'::text |
| latitude | numeric | yes |  |
| longitude | numeric | yes |  |
| status | text | no | default 'active'::text |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK (((latitude >= ('-90'::integer)::numeric) AND (latitude <= (90)::numeric)))`
- `CHECK (((longitude >= ('-180'::integer)::numeric) AND (longitude <= (180)::numeric)))`
- `CHECK ((property_type = ANY (ARRAY['apartment'::text, 'house'::text, 'condo'::text, 'studio'::text, 'commercial'::text])))`
- `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`

#### `property_brokers`

Which brokers are assigned to which property (authorization scope).

| Column | Type | Null | Notes |
|---|---|---|---|
| property_id | uuid | no | PK; FK → properties |
| broker_id | uuid | no | PK; FK → users |

#### `property_facility_managers`

Which facility managers operate which property (authorization scope).

| Column | Type | Null | Notes |
|---|---|---|---|
| property_id | uuid | no | PK; FK → properties |
| manager_id | uuid | no | PK; FK → users |

#### `refresh_tokens`

Hashed rotating refresh tokens (revoked on use; reuse revokes all sessions).

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| user_id | uuid | no | FK → users |
| token_hash | text | no |  |
| expires_at | timestamp with time zone | no |  |
| revoked_at | timestamp with time zone | yes |  |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `UNIQUE (token_hash)`

#### `rent_schedules`

Monthly installments generated at activation.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| lease_id | uuid | no | FK → leases |
| due_date | date | no |  |
| amount | numeric | no |  |
| paid_amount | numeric | no | default 0 |
| status | text | no | default 'due'::text |

*Constraints & indexes:*

- `CHECK ((amount > (0)::numeric))`
- `CHECK ((paid_amount >= (0)::numeric))`
- `CHECK ((status = ANY (ARRAY['due'::text, 'paid'::text, 'partial'::text, 'overdue'::text])))`
- `UNIQUE (lease_id, due_date)`

#### `schema_migrations`

Applied migration files.

| Column | Type | Null | Notes |
|---|---|---|---|
| name | text | no | PK |
| applied_at | timestamp with time zone | yes | default now() |

#### `units`

Rentable unit inside a property.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| property_id | uuid | no | FK → properties |
| unit_number | text | no |  |
| bedrooms | integer | no |  |
| bathrooms | numeric | no |  |
| area_sqft | integer | yes |  |
| amenities | text[] | no | default '{}'::text[] |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((area_sqft > 0))`
- `CHECK ((bathrooms >= (0)::numeric))`
- `CHECK ((bedrooms >= 0))`
- `UNIQUE (property_id, unit_number)`

#### `users`

Accounts. One role per user (owner, broker, tenant, facility_manager, admin); `active` allows immediate revocation.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| email | text | no |  |
| password_hash | text | no |  |
| full_name | text | no |  |
| role | text | no |  |
| active | boolean | no | default true |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((role = ANY (ARRAY['owner'::text, 'broker'::text, 'tenant'::text, 'facility_manager'::text, 'admin'::text])))`
- `UNIQUE INDEX users_email_uq ON users USING btree (lower(email))`

#### `visits`

Site-visit requests; identical open requests are unique.

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK; default gen_random_uuid() |
| listing_id | uuid | no | FK → listings |
| tenant_id | uuid | no | FK → users |
| scheduled_at | timestamp with time zone | no |  |
| status | text | no | default 'requested'::text |
| created_at | timestamp with time zone | no | default now() |

*Constraints & indexes:*

- `CHECK ((status = ANY (ARRAY['requested'::text, 'confirmed'::text, 'completed'::text, 'cancelled'::text])))`
- `UNIQUE INDEX visits_open_uq ON visits USING btree (listing_id, tenant_id, scheduled_at) WHERE (status = ANY (ARRAY['requested'::text, 'confirmed'::text]))`

#### `webhook_events`

Processed provider callbacks (de-duplication by provider + event id).

| Column | Type | Null | Notes |
|---|---|---|---|
| provider | text | no | PK |
| event_id | text | no | PK |
| payload | jsonb | no |  |
| received_at | timestamp with time zone | no | default now() |
