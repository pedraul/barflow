ALTER TABLE refunds
  ADD COLUMN IF NOT EXISTS recipient_phone TEXT,
  ADD COLUMN IF NOT EXISTS payout_method VARCHAR(32),
  ADD COLUMN IF NOT EXISTS payout_reference VARCHAR(128),
  ADD COLUMN IF NOT EXISTS provider_txn_id VARCHAR(128),
  ADD COLUMN IF NOT EXISTS provider_status VARCHAR(64),
  ADD COLUMN IF NOT EXISTS provider_payload JSONB,
  ADD COLUMN IF NOT EXISTS payout_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

ALTER TABLE refunds
  DROP CONSTRAINT IF EXISTS refunds_status_check,
  ADD CONSTRAINT refunds_status_check
    CHECK (status IN ('pending', 'processing', 'approved', 'rejected', 'failed'));

CREATE INDEX IF NOT EXISTS refunds_processing_payouts_idx
  ON refunds (business_id, branch_id, payout_requested_at)
  WHERE status = 'processing';
