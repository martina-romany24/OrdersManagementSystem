import { pool } from './pool';
import dotenv from 'dotenv';
dotenv.config();

const PRODUCTS = [
  { name: 'Laptop Pro 15"',      sku: 'LAP-001', stock: 5  },
  { name: 'Wireless Mouse',      sku: 'MOU-002', stock: 50 },
  { name: 'USB-C Hub',           sku: 'HUB-003', stock: 3  },
  { name: 'Mechanical Keyboard', sku: 'KEY-004', stock: 20 },
  { name: 'Monitor 27"',         sku: 'MON-005', stock: 0  },
];

const CUSTOMERS = [
  'Ahmed Hassan', 'Sara Khaled', 'Mohamed Ali', 'Nour Ibrahim',
  'Youssef Omar', 'Layla Mahmoud', 'Kareem Farouk', 'Dina Samir',
];

async function seed() {
  console.log('[seed] Seeding...');

  // Check if already seeded — idempotent via product SKU upsert
  const { rows: existing } = await pool.query(
    `SELECT COUNT(*) AS c FROM orders`
  );
  if (parseInt(existing[0].c, 10) > 0) {
    console.log('[seed] Already seeded, skipping orders insert.');
    await pool.end();
    return;
  }

  // Upsert products (safe to re-run)
  const productIds: string[] = [];
  for (const p of PRODUCTS) {
    const { rows } = await pool.query(
      `INSERT INTO products (name, sku, stock, original_stock)
       VALUES ($1, $2, $3, $3)
       ON CONFLICT (sku) DO UPDATE SET stock = EXCLUDED.stock, original_stock = EXCLUDED.original_stock
       RETURNING id`,
      [p.name, p.sku, p.stock]
    );
    productIds.push(rows[0].id);
  }

  // Insert exactly 200 orders — guarded by the count check above
  const statuses = ['pending', 'pending', 'pending', 'claimed', 'fulfilled'];
  for (let i = 0; i < 200; i++) {
    const productId = productIds[i % productIds.length];
    const customer  = CUSTOMERS[i % CUSTOMERS.length];
    const status    = statuses[i % statuses.length];
    await pool.query(
      `INSERT INTO orders (product_id, customer, status, claimed_by)
       VALUES ($1, $2, $3, $4)`,
      [productId, customer, status, status === 'claimed' ? 'admin' : null]
    );
  }

  console.log('[seed] Done — inserted products and 200 orders.');
  await pool.end();
}

seed().catch(console.error);
