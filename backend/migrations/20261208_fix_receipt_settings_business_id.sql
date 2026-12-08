-- receipt_settings.business_id was created as INTEGER, but business ids are UUIDs, so no
-- business could ever save or read its receipt layout. An integer row can never belong to a
-- business, so any such rows are dropped and the column becomes a UUID.
CREATE TABLE IF NOT EXISTS receipt_settings (
  id SERIAL PRIMARY KEY,
  business_id UUID NOT NULL UNIQUE,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'receipt_settings' AND column_name = 'business_id' AND data_type <> 'uuid'
  ) THEN
    DELETE FROM receipt_settings;
    ALTER TABLE receipt_settings ALTER COLUMN business_id TYPE UUID USING NULL::uuid;
  END IF;
END $$;
