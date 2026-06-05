import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { pool } from './db/pool';
import { SSEManager } from './services/SSEManager';
import { createOrdersRouter } from './routes/orders';

dotenv.config();

const app = express();
const PORT = parseInt(process.env.PORT || '3001', 10);

app.use(cors({ origin: process.env.FRONTEND_URL || 'http://localhost:5173' }));
app.use(express.json());

// Health check
app.get('/health', (_req, res) => {
  res.json({ ok: true, pid: process.pid });
});

async function main() {
  // Test DB connection
  await pool.query('SELECT 1');
  console.log('[DB] Connected');

  // Start SSE manager — sets up LISTEN on Postgres
  const sseManager = new SSEManager(pool);
  await sseManager.start();

  // Routes
  app.use('/api/orders', createOrdersRouter(sseManager));

  app.listen(PORT, () => {
    console.log(`[Server] Listening on port ${PORT} (PID: ${process.pid})`);
  });
}

main().catch((err) => {
  console.error('[Fatal]', err);
  process.exit(1);
});
