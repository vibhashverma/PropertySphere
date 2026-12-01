CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text NOT NULL,
  full_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner','broker','tenant','facility_manager','admin')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));

CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE properties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL,
  property_type text NOT NULL CHECK (property_type IN ('apartment','house','condo','studio','commercial')),
  address_line text NOT NULL,
  city text NOT NULL,
  country text NOT NULL DEFAULT 'US',
  latitude numeric(9,6) CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(9,6) CHECK (longitude BETWEEN -180 AND 180),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX properties_owner_idx ON properties(owner_id);
CREATE INDEX properties_city_idx ON properties(lower(city));

CREATE TABLE property_brokers (
  property_id uuid REFERENCES properties(id) ON DELETE CASCADE,
  broker_id uuid REFERENCES users(id),
  PRIMARY KEY (property_id, broker_id)
);
CREATE TABLE property_facility_managers (
  property_id uuid REFERENCES properties(id) ON DELETE CASCADE,
  manager_id uuid REFERENCES users(id),
  PRIMARY KEY (property_id, manager_id)
);

CREATE TABLE units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  unit_number text NOT NULL,
  bedrooms int NOT NULL CHECK (bedrooms >= 0),
  bathrooms numeric(3,1) NOT NULL CHECK (bathrooms >= 0),
  area_sqft int CHECK (area_sqft > 0),
  amenities text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, unit_number)
);

CREATE TABLE listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  monthly_rent numeric(12,2) NOT NULL CHECK (monthly_rent > 0),
  deposit_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0),
  available_from date NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','closed')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX listings_one_published_per_unit ON listings(unit_id) WHERE status = 'published';
CREATE INDEX listings_search_idx ON listings(status, monthly_rent);

CREATE TABLE listing_history (
  id bigserial PRIMARY KEY,
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users(id),
  from_status text, to_status text NOT NULL, monthly_rent numeric(12,2),
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE inquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  tenant_id uuid REFERENCES users(id),
  name text NOT NULL, email text NOT NULL, message text NOT NULL,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','closed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES users(id),
  scheduled_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','confirmed','completed','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES units(id),
  listing_id uuid REFERENCES listings(id),
  applicant_id uuid NOT NULL REFERENCES users(id),
  desired_start date NOT NULL,
  desired_end date NOT NULL,
  monthly_income numeric(12,2) NOT NULL CHECK (monthly_income >= 0),
  occupants int NOT NULL DEFAULT 1 CHECK (occupants >= 1),
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','under_review','approved','rejected','withdrawn')),
  decision_reason text,
  reviewed_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (desired_end > desired_start)
);
-- duplicate prevention: one open application per applicant per unit
CREATE UNIQUE INDEX applications_open_uq ON applications(unit_id, applicant_id)
  WHERE status IN ('submitted','under_review','approved');

CREATE TABLE application_history (
  id bigserial PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users(id),
  from_status text, to_status text NOT NULL, reason text,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE leases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES units(id),
  application_id uuid UNIQUE REFERENCES applications(id),
  tenant_id uuid NOT NULL REFERENCES users(id),
  start_date date NOT NULL,
  end_date date NOT NULL,
  monthly_rent numeric(12,2) NOT NULL CHECK (monthly_rent > 0),
  deposit_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_signature','active','expired','terminated')),
  signature_status text NOT NULL DEFAULT 'not_requested' CHECK (signature_status IN ('not_requested','sent','signed','declined')),
  renewed_from uuid REFERENCES leases(id),
  activated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date > start_date),
  -- DATA-INTEGRITY BACKSTOP: a unit can never have two overlapping active leases
  CONSTRAINT leases_no_overlap_active EXCLUDE USING gist (
    unit_id WITH =, daterange(start_date, end_date, '[]') WITH &&
  ) WHERE (status = 'active')
);
CREATE INDEX leases_tenant_idx ON leases(tenant_id);

CREATE TABLE lease_history (
  id bigserial PRIMARY KEY,
  lease_id uuid NOT NULL REFERENCES leases(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users(id),
  from_status text, to_status text NOT NULL, reason text,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE rent_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL REFERENCES leases(id) ON DELETE CASCADE,
  due_date date NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  paid_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  status text NOT NULL DEFAULT 'due' CHECK (status IN ('due','paid','partial','overdue')),
  UNIQUE (lease_id, due_date)
);
CREATE INDEX rent_due_idx ON rent_schedules(status, due_date);

CREATE TABLE deposits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL UNIQUE REFERENCES leases(id) ON DELETE CASCADE,
  amount numeric(12,2) NOT NULL CHECK (amount >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','held','refunded')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL REFERENCES leases(id),
  schedule_id uuid REFERENCES rent_schedules(id),
  kind text NOT NULL CHECK (kind IN ('rent','deposit')),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed')),
  provider_ref text,
  idempotency_key text NOT NULL,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (created_by, idempotency_key)
);

CREATE TABLE webhook_events (
  provider text NOT NULL, event_id text NOT NULL,
  payload jsonb NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);

CREATE TABLE maintenance_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES units(id),
  tenant_id uuid NOT NULL REFERENCES users(id),
  category text NOT NULL, priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  description text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','assigned','in_progress','resolved','closed')),
  assigned_to uuid REFERENCES users(id),
  cost numeric(12,2) CHECK (cost >= 0),
  resolution text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE maintenance_history (
  id bigserial PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES maintenance_requests(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users(id),
  from_status text, to_status text NOT NULL, note text,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uploader_id uuid NOT NULL REFERENCES users(id),
  entity_type text NOT NULL CHECK (entity_type IN ('application','lease','maintenance')),
  entity_id uuid NOT NULL,
  filename text NOT NULL, storage_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX documents_entity_idx ON documents(entity_type, entity_id);

CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY,
  actor_id uuid, action text NOT NULL, entity_type text, entity_id text,
  request_id text, detail jsonb, at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE idempotency_keys (
  user_id uuid NOT NULL, key text NOT NULL, response jsonb, status_code int,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, key)
);
