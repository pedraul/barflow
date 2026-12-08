-- Who worked on each order, at which stage, and for how long.
--   stage 'taken'      a waiter took the order (instant)
--   stage 'assigned'   a QR order was handed to the waiter of its table (instant)
--   stage 'preparing'  kitchen or bar staff prepared it (started_at -> ended_at)
--   stage 'serving'    a waiter picked it up and delivered it (ready time -> delivered)
--   stage 'payment'    the payment was received / confirmed (paid -> confirmed)
CREATE TABLE IF NOT EXISTS order_work_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  station TEXT NOT NULL,
  stage TEXT NOT NULL,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  user_name TEXT,
  user_role TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);

-- A station works on an order once at a time.
CREATE UNIQUE INDEX IF NOT EXISTS order_work_log_one_open_per_station
  ON order_work_log (order_id, station, stage) WHERE ended_at IS NULL;

CREATE INDEX IF NOT EXISTS order_work_log_order_idx
  ON order_work_log (order_id);

CREATE INDEX IF NOT EXISTS order_work_log_business_started_idx
  ON order_work_log (business_id, started_at DESC);

CREATE INDEX IF NOT EXISTS order_work_log_user_started_idx
  ON order_work_log (user_id, started_at DESC);

-- The waiter who looks after each table. QR orders placed at the table go to this waiter.
ALTER TABLE dining_tables ADD COLUMN IF NOT EXISTS waiter_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE dining_tables ADD COLUMN IF NOT EXISTS waiter_assigned_at TIMESTAMPTZ;
ALTER TABLE dining_tables ADD COLUMN IF NOT EXISTS waiter_assigned_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE dining_tables ADD COLUMN IF NOT EXISTS waiter_assigned_via TEXT;

CREATE INDEX IF NOT EXISTS dining_tables_waiter_idx ON dining_tables (waiter_id);

-- A QR customer sees their payment as confirmed only once the table's waiter scanned the table.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_confirmed_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL;

-- Orders paid before this change count as confirmed.
UPDATE orders
SET payment_confirmed_at = COALESCE(completed_at, created_at)
WHERE status = 'Paid' AND payment_confirmed_at IS NULL;
