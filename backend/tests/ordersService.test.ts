import { createMockClient, makeOrder } from './helpers';

const mockConnect = jest.fn();
jest.mock('../src/db/pool', () => ({
  pool: { query: jest.fn(), connect: mockConnect },
  withTransaction: jest.fn(),
}));

import { pool, withTransaction } from '../src/db/pool';
import {
  listOrders, claimOrder, fulfillOrder,
  cancelOrder, getMissedEvents,
} from '../src/services/ordersService';

const mockedWT    = withTransaction as jest.MockedFunction<any>;
const mockedQuery = pool.query      as jest.MockedFunction<any>;

function ok(result: any)   { expect(result.success).toBe(true);  return result.data; }
function fail(result: any) { expect(result.success).toBe(false); return result.reason; }

// ─── listOrders ───────────────────────────────────────────────────────────────
describe('listOrders', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns orders, null nextCursor when rows < limit', async () => {
    mockedQuery.mockResolvedValue({ rows: [makeOrder(), makeOrder({ id: 'o2' })] });
    const result = await listOrders({ limit: 50 });
    expect(result.orders).toHaveLength(2);
    expect(result.nextCursor).toBeNull();
  });

  it('returns nextCursor when rows = limit+1', async () => {
    const rows = Array.from({ length: 51 }, (_, i) =>
      makeOrder({ id: `o-${i}`, createdAt: new Date(1000 - i).toISOString() })
    );
    mockedQuery.mockResolvedValue({ rows });
    const result = await listOrders({ limit: 50 });
    expect(result.orders).toHaveLength(50);
    expect(result.nextCursor).not.toBeNull();
  });

  it('includes status in query values', async () => {
    mockedQuery.mockResolvedValue({ rows: [] });
    await listOrders({ status: 'pending', limit: 50 });
    expect(mockedQuery.mock.calls[0][1]).toContain('pending');
  });

  it('adds ILIKE wildcards for search', async () => {
    mockedQuery.mockResolvedValue({ rows: [] });
    await listOrders({ search: 'laptop', limit: 50 });
    expect(mockedQuery.mock.calls[0][1]).toContain('%laptop%');
  });

  it('decodes cursor and adds explicit casts to query', async () => {
    const order  = makeOrder({ createdAt: '2024-01-15T10:00:00.000Z', id: 'order-uuid-1' });
    const cursor = Buffer.from(`${order.createdAt}__${order.id}`).toString('base64url');
    mockedQuery.mockResolvedValue({ rows: [] });
    await listOrders({ limit: 50, cursor });
    const sql: string = mockedQuery.mock.calls[0][0];
    expect(sql).toContain('::timestamptz');
    expect(sql).toContain('::uuid');
    const vals = mockedQuery.mock.calls[0][1] as any[];
    expect(vals).toContain('2024-01-15T10:00:00.000Z');
    expect(vals).toContain('order-uuid-1');
  });

  it('fetches limit+1 rows', async () => {
    mockedQuery.mockResolvedValue({ rows: [] });
    await listOrders({ limit: 50 });
    const vals = mockedQuery.mock.calls[0][1] as any[];
    expect(vals[vals.length - 1]).toBe(51);
  });

  it('handles malformed cursor gracefully (treats as first page)', async () => {
    mockedQuery.mockResolvedValue({ rows: [] });
    await expect(listOrders({ limit: 50, cursor: '!!!not-valid!!!' })).resolves.toBeDefined();
  });
});

// ─── claimOrder ───────────────────────────────────────────────────────────────
describe('claimOrder', () => {
  beforeEach(() => jest.clearAllMocks());

  it('succeeds with correct data', async () => {
    const raw     = { ...makeOrder(), status: 'pending', version: 0, product_id: 'p1' };
    const claimed = makeOrder({ status: 'claimed', claimedBy: 'w1', version: 1 });
    mockedWT.mockImplementation(async (fn: any) =>
      fn(createMockClient([{ rows: [raw] }, { rows: [{ id: 'p1' }] }, { rows: [] }, { rows: [claimed] }]))
    );
    const data = ok(await claimOrder('o1', 'w1', 0));
    expect(data.status).toBe('claimed');
  });

  it('returns already_taken when order not pending', async () => {
    mockedWT.mockImplementation(async (fn: any) =>
      fn(createMockClient([{ rows: [{ ...makeOrder(), status: 'claimed', version: 1 }] }]))
    );
    expect(fail(await claimOrder('o1', 'w1', 1))).toBe('already_taken');
  });

  it('returns order_locked_or_not_found when SKIP LOCKED returns empty', async () => {
    mockedWT.mockImplementation(async (fn: any) =>
      fn(createMockClient([{ rows: [] }]))
    );
    expect(fail(await claimOrder('o1', 'w2', 0))).toBe('order_locked_or_not_found');
  });

  it('returns version_conflict on stale version', async () => {
    mockedWT.mockImplementation(async (fn: any) =>
      fn(createMockClient([{ rows: [{ ...makeOrder(), status: 'pending', version: 5 }] }]))
    );
    expect(fail(await claimOrder('o1', 'w1', 0))).toBe('version_conflict');
  });

  it('returns out_of_stock when stock UPDATE returns empty', async () => {
    mockedWT.mockImplementation(async (fn: any) =>
      fn(createMockClient([
        { rows: [{ ...makeOrder(), status: 'pending', version: 0 }] },
        { rows: [] },
      ]))
    );
    expect(fail(await claimOrder('o1', 'w1', 0))).toBe('out_of_stock');
  });

  it('propagates unexpected DB errors', async () => {
    mockedWT.mockRejectedValue(new Error('DB gone'));
    await expect(claimOrder('o1', 'w1', 0)).rejects.toThrow('DB gone');
  });
});

// ─── fulfillOrder ─────────────────────────────────────────────────────────────
describe('fulfillOrder', () => {
  beforeEach(() => jest.clearAllMocks());

  it('succeeds when claimed by same worker', async () => {
    const fulfilled = makeOrder({ status: 'fulfilled', claimedBy: 'w1', version: 2 });
    mockedWT.mockImplementation(async (fn: any) =>
      fn(createMockClient([{ rows: [{ id: 'o1' }] }, { rows: [fulfilled] }]))
    );
    expect(ok(await fulfillOrder('o1', 'w1')).status).toBe('fulfilled');
  });

  it('returns not_claimable when UPDATE returns empty', async () => {
    mockedWT.mockImplementation(async (fn: any) =>
      fn(createMockClient([{ rows: [] }]))
    );
    expect(fail(await fulfillOrder('o1', 'w2'))).toBe('not_claimable');
  });
});

// ─── cancelOrder ─────────────────────────────────────────────────────────────
describe('cancelOrder', () => {
  beforeEach(() => jest.clearAllMocks());

  it('cancels a pending order without touching stock', async () => {
    const order     = { ...makeOrder(), status: 'pending', product_id: 'p1' };
    const cancelled = makeOrder({ status: 'cancelled', version: 1 });
    mockedWT.mockImplementation(async (fn: any) =>
      fn(createMockClient([
        { rows: [order] },   // SELECT FOR UPDATE
        { rows: [] },        // UPDATE orders
        { rows: [cancelled] },
      ]))
    );
    expect(ok(await cancelOrder('o1')).status).toBe('cancelled');
  });

  it('cancels a claimed order and restores stock capped at original_stock', async () => {
    const order     = { ...makeOrder(), status: 'claimed', claimed_by: 'w1', product_id: 'p1' };
    const cancelled = makeOrder({ status: 'cancelled', version: 2 });
    const client    = createMockClient([
      { rows: [order] },
      { rows: [] }, // UPDATE products (stock restore)
      { rows: [] }, // UPDATE orders
      { rows: [cancelled] },
    ]);
    mockedWT.mockImplementation(async (fn: any) => fn(client));

    ok(await cancelOrder('o1', 'w1'));

    // Verify stock restore uses LEAST cap — never exceeds original_stock
    const queries = (client as any).queryCalls as Array<{ text: string }>;
    expect(queries.some(q => q.text.includes('LEAST(stock + 1, original_stock)'))).toBe(true);
  });

  it('returns not_found when order does not exist', async () => {
    mockedWT.mockImplementation(async (fn: any) =>
      fn(createMockClient([{ rows: [] }]))
    );
    expect(fail(await cancelOrder('o1'))).toBe('not_found');
  });

  it('returns not_cancellable for fulfilled orders', async () => {
    mockedWT.mockImplementation(async (fn: any) =>
      fn(createMockClient([{ rows: [{ ...makeOrder(), status: 'fulfilled' }] }]))
    );
    expect(fail(await cancelOrder('o1'))).toBe('not_cancellable');
  });

  it('returns not_your_order when wrong worker tries to cancel claimed order', async () => {
    mockedWT.mockImplementation(async (fn: any) =>
      fn(createMockClient([{ rows: [{ ...makeOrder(), status: 'claimed', claimed_by: 'w1' }] }]))
    );
    expect(fail(await cancelOrder('o1', 'w2'))).toBe('not_your_order');
  });
});

// ─── getMissedEvents ──────────────────────────────────────────────────────────
describe('getMissedEvents', () => {
  beforeEach(() => jest.clearAllMocks());

  it('queries with id > lastEventId and respects limit param', async () => {
    mockedQuery.mockResolvedValue({ rows: [{ id: 11 }, { id: 12 }] });
    const events = await getMissedEvents(10, 200);
    expect(events).toHaveLength(2);
    expect(mockedQuery.mock.calls[0][1]).toContain(10);
    expect(mockedQuery.mock.calls[0][1]).toContain(200);
  });

  it('returns empty array when no missed events', async () => {
    mockedQuery.mockResolvedValue({ rows: [] });
    expect(await getMissedEvents(999)).toHaveLength(0);
  });
});
