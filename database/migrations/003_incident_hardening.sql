-- Incident hardening (INC-001..005). Expand-only: every change is backwards compatible with the previous release.

-- INC-002: idempotent application submission (retry after timeout returns the original) + duplicate visit prevention
ALTER TABLE applications ADD COLUMN idempotency_key text;
CREATE UNIQUE INDEX applications_idem_uq ON applications (applicant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX visits_open_uq ON visits (listing_id, tenant_id, scheduled_at) WHERE status IN ('requested','confirmed');

-- INC-003: record what was actually credited, and why a payment failed
ALTER TABLE payments ADD COLUMN applied_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (applied_amount >= 0);
ALTER TABLE payments ADD COLUMN failure_reason text CHECK (failure_reason IN ('expired','provider_failed','amount_mismatch'));
UPDATE payments SET applied_amount = amount WHERE status = 'succeeded';     -- backfill: legacy settlements credited in full
UPDATE payments SET failure_reason = 'provider_failed' WHERE status = 'failed' AND failure_reason IS NULL;

-- INC-005: each e-signature request is a distinct attempt (provider event ids are per attempt)
ALTER TABLE leases ADD COLUMN signature_attempt int NOT NULL DEFAULT 0;
UPDATE leases SET signature_attempt = 1 WHERE signature_status <> 'not_requested';
