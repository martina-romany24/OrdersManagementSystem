import request from 'supertest';
import express from 'express';
import cors from 'cors';
import { createOrdersRouter } from '../src/routes/orders';
import { SSEManager } from '../src/services/SSEManager';
import { makeOrder } from './helpers';

jest.mock('../src/services/ordersService', () => ({
  listOrders:      jest.fn(),
  getOrder:        jest.fn(),
  claimOrder:      jest.fn(),
  fulfillOrder:    jest.fn(),
  getMissedEvents: jest.fn(),
}));

import * as svc from '../src/services/ordersService';
const mockList    = svc.listOrders   as jest.MockedFunction<any>;
const mockClaim   = svc.claimOrder   as jest.MockedFunction<any>;
const mockFulfill = svc.fulfillOrder as jest.MockedFunction<any>;

function buildApp() {
  const app = express();
  app.use(cors());
  app.use(express.json());
  const mockSSE = {
    addClient: jest.fn(),
    broadcast: jest.fn(),
    start:     jest.fn(),
    clientCount: 0,
  } as unknown as SSEManager;
  app.use('/api/orders', createOrdersRouter(mockSSE));
  return app;
}

const app = buildApp();

// ─── GET /api/orders ──────────────────────────────────────────────────────────
describe('GET /api/orders', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns 200 with cursor-based page', async () => {
    mockList.mockResolvedValue({ orders: [makeOrder()], nextCursor: null, limit: 50 });
    const res = await request(app).get('/api/orders');
    expect(res.status).toBe(200);
    expect(res.body.nextCursor).toBeNull();
    expect(res.body.orders[0].customer).toBe('Ahmed Hassan');
  });

  it('returns nextCursor when more pages exist', async () => {
    mockList.mockResolvedValue({ orders: [makeOrder()], nextCursor: 'abc123', limit: 50 });
    const res = await request(app).get('/api/orders');
    expect(res.body.nextCursor).toBe('abc123');
  });

  it('passes cursor param to service', async () => {
    mockList.mockResolvedValue({ orders: [], nextCursor: null, limit: 50 });
    await request(app).get('/api/orders?cursor=abc123');
    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ cursor: 'abc123' }));
  });

  it('passes status filter to service', async () => {
    mockList.mockResolvedValue({ orders: [], nextCursor: null, limit: 50 });
    await request(app).get('/api/orders?status=pending');
    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending' }));
  });

  it('passes search to service', async () => {
    mockList.mockResolvedValue({ orders: [], nextCursor: null, limit: 50 });
    await request(app).get('/api/orders?search=laptop');
    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ search: 'laptop' }));
  });

  it('returns 400 for invalid status', async () => {
    const res = await request(app).get('/api/orders?status=bad_value');
    expect(res.status).toBe(400);
  });

  it('returns 400 for non-numeric limit', async () => {
    const res = await request(app).get('/api/orders?limit=abc');
    expect(res.status).toBe(400);
  });

  it('returns 500 on service error', async () => {
    mockList.mockRejectedValue(new Error('DB exploded'));
    const res = await request(app).get('/api/orders');
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('internal_error');
  });
});

// ─── POST /api/orders/:id/claim ───────────────────────────────────────────────
describe('POST /api/orders/:id/claim', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns 200 with order on success', async () => {
    const claimed = makeOrder({ status: 'claimed', claimedBy: 'worker-1', version: 1 });
    mockClaim.mockResolvedValue({ success: true, data: claimed });
    const res = await request(app)
      .post('/api/orders/order-uuid-1/claim')
      .send({ claimedBy: 'worker-1', version: 0 });
    expect(res.status).toBe(200);
    expect(res.body.order.status).toBe('claimed');
  });

  it('returns 409 for already_taken', async () => {
    mockClaim.mockResolvedValue({ success: false, reason: 'already_taken' });
    const res = await request(app)
      .post('/api/orders/order-uuid-1/claim')
      .send({ claimedBy: 'worker-2', version: 0 });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('already_taken');
  });

  it('returns 409 for out_of_stock', async () => {
    mockClaim.mockResolvedValue({ success: false, reason: 'out_of_stock' });
    const res = await request(app)
      .post('/api/orders/order-uuid-1/claim')
      .send({ claimedBy: 'worker-1', version: 0 });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('out_of_stock');
  });

  it('returns 409 for version_conflict', async () => {
    mockClaim.mockResolvedValue({ success: false, reason: 'version_conflict' });
    const res = await request(app)
      .post('/api/orders/order-uuid-1/claim')
      .send({ claimedBy: 'worker-1', version: 0 });
    expect(res.status).toBe(409);
  });

  it('returns 409 for order_locked_or_not_found', async () => {
    mockClaim.mockResolvedValue({ success: false, reason: 'order_locked_or_not_found' });
    const res = await request(app)
      .post('/api/orders/order-uuid-1/claim')
      .send({ claimedBy: 'worker-1', version: 0 });
    expect(res.status).toBe(409);
  });

  it('returns 400 when claimedBy missing', async () => {
    const res = await request(app).post('/api/orders/o1/claim').send({ version: 0 });
    expect(res.status).toBe(400);
  });

  it('returns 400 when version missing', async () => {
    const res = await request(app).post('/api/orders/o1/claim').send({ claimedBy: 'w' });
    expect(res.status).toBe(400);
  });

  it('returns 400 when claimedBy is empty string', async () => {
    const res = await request(app).post('/api/orders/o1/claim').send({ claimedBy: '', version: 0 });
    expect(res.status).toBe(400);
  });

  it('returns 500 on unexpected error', async () => {
    mockClaim.mockRejectedValue(new Error('timeout'));
    const res = await request(app).post('/api/orders/o1/claim').send({ claimedBy: 'w', version: 0 });
    expect(res.status).toBe(500);
  });
});

// ─── POST /api/orders/:id/fulfill ─────────────────────────────────────────────
describe('POST /api/orders/:id/fulfill', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns 200 on success', async () => {
    const fulfilled = makeOrder({ status: 'fulfilled', claimedBy: 'worker-1', version: 2 });
    mockFulfill.mockResolvedValue({ success: true, data: fulfilled });
    const res = await request(app).post('/api/orders/o1/fulfill').send({ claimedBy: 'worker-1' });
    expect(res.status).toBe(200);
    expect(res.body.order.status).toBe('fulfilled');
  });

  it('returns 409 for not_claimable', async () => {
    mockFulfill.mockResolvedValue({ success: false, reason: 'not_claimable' });
    const res = await request(app).post('/api/orders/o1/fulfill').send({ claimedBy: 'wrong' });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('not_claimable');
  });

  it('returns 400 when claimedBy missing', async () => {
    const res = await request(app).post('/api/orders/o1/fulfill').send({});
    expect(res.status).toBe(400);
  });

  it('returns 500 on unexpected error', async () => {
    mockFulfill.mockRejectedValue(new Error('DB error'));
    const res = await request(app).post('/api/orders/o1/fulfill').send({ claimedBy: 'w' });
    expect(res.status).toBe(500);
  });
});
