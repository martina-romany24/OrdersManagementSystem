import { pool } from './pool';
import dotenv from 'dotenv';
dotenv.config();

const SQL = `
CREATE TABLE IF NOT EXISTS products (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name           TEXT NOT NULL,
  sku            TEXT UNIQUE NOT NULL,
  stock          INTEGER NOT NULL DEFAULT 0,
  original_stock INTEGER NOT NULL DEFAULT 0,  -- immutable cap: stock never exceeds this
  created_at     TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT stock_non_negative   CHECK (stock >= 0),
  CONSTRAINT stock_within_cap     CHECK (stock <= original_stock)
);

CREATE TABLE IF NOT EXISTS orders (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  UUID NOT NULL REFERENCES products(id),
  customer    TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'claimed', 'fulfilled', 'cancelled')),
  claimed_by  TEXT,
  version     INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_status     ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_product_id ON orders(product_id);
CREATE INDEX IF NOT EXISTS idx_orders_cursor     ON orders(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_orders_pending    ON orders(created_at DESC, id DESC) WHERE status = 'pending';

-- Events log — BIGSERIAL guarantees monotonically increasing IDs.
-- Note: NOTIFY is fire-and-forget; the insert into order_events is the
-- durable record. Sequence gaps are possible under load but IDs never
-- decrease, so > comparison for replay is always correct.
CREATE TABLE IF NOT EXISTS order_events (
  id         BIGSERIAL PRIMARY KEY,
  event_type TEXT NOT NULL,
  payload    JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_events_id ON order_events(id);

CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS orders_updated_at ON orders;
CREATE TRIGGER orders_updated_at
  BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE OR REPLACE FUNCTION notify_order_change()
RETURNS TRIGGER AS $$
DECLARE
  event_id BIGINT;
  payload  JSONB;
BEGIN
  payload = jsonb_build_object(
    'orderId',   NEW.id,
    'status',    NEW.status,
    'claimedBy', NEW.claimed_by,
    'version',   NEW.version,
    'productId', NEW.product_id,
    'updatedAt', NEW.updated_at
  );

  -- Insert first — this is the durable event record
  INSERT INTO order_events (event_type, payload)
  VALUES ('order_updated', payload)
  RETURNING id INTO event_id;

  -- NOTIFY is best-effort; replay from order_events covers any gaps
  PERFORM pg_notify('order_changes',
    json_build_object('eventId', event_id, 'payload', payload)::text
  );

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS orders_notify ON orders;
CREATE TRIGGER orders_notify
  AFTER INSERT OR UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION notify_order_change();
`;

async function migrate() {
  console.log('[migrate] Running migrations...');
  try {
    await pool.query(SQL);
    console.log('[migrate] Done.');
  } catch (err) {
    console.error('[migrate] Failed:', err);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

migrate();
