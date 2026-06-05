import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fetchOrders, claimOrder, fulfillOrder } from '../api/ordersApi';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

function jsonResponse(body: unknown, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  });
}

describe('fetchOrders', () => {
  beforeEach(() => mockFetch.mockClear());

  it('calls correct URL with no filters', async () => {
    mockFetch.mockReturnValue(jsonResponse({ orders: [], nextCursor: null, limit: 50 }));
    await fetchOrders({ search: '' }, 50);
    const url: string = mockFetch.mock.calls[0][0];
    expect(url).toContain('/orders');
    expect(url).toContain('limit=50');
  });

  it('includes cursor param when provided', async () => {
    mockFetch.mockReturnValue(jsonResponse({ orders: [], nextCursor: null, limit: 50 }));
    await fetchOrders({ search: '' }, 50, 'abc123');
    const url: string = mockFetch.mock.calls[0][0];
    expect(url).toContain('cursor=abc123');
  });

  it('omits cursor when undefined (first page)', async () => {
    mockFetch.mockReturnValue(jsonResponse({ orders: [], nextCursor: null, limit: 50 }));
    await fetchOrders({ search: '' }, 50, undefined);
    const url: string = mockFetch.mock.calls[0][0];
    expect(url).not.toContain('cursor=');
  });

  it('includes status param when provided', async () => {
    mockFetch.mockReturnValue(jsonResponse({ orders: [], nextCursor: null, limit: 50 }));
    await fetchOrders({ status: 'pending', search: '' }, 50);
    expect(mockFetch.mock.calls[0][0]).toContain('status=pending');
  });

  it('includes search param when provided', async () => {
    mockFetch.mockReturnValue(jsonResponse({ orders: [], nextCursor: null, limit: 50 }));
    await fetchOrders({ search: 'laptop' }, 50);
    expect(mockFetch.mock.calls[0][0]).toContain('search=laptop');
  });

  it('omits empty search param', async () => {
    mockFetch.mockReturnValue(jsonResponse({ orders: [], nextCursor: null, limit: 50 }));
    await fetchOrders({ search: '' }, 50);
    expect(mockFetch.mock.calls[0][0]).not.toContain('search=');
  });

  it('returns page with nextCursor', async () => {
    mockFetch.mockReturnValue(jsonResponse({ orders: [], nextCursor: 'xyz', limit: 50 }));
    const result = await fetchOrders({ search: '' }, 50);
    expect(result.nextCursor).toBe('xyz');
  });

  it('throws on non-OK response', async () => {
    mockFetch.mockReturnValue(jsonResponse({}, 500));
    await expect(fetchOrders({ search: '' }, 50)).rejects.toThrow('fetchOrders failed: 500');
  });
});

describe('claimOrder', () => {
  beforeEach(() => mockFetch.mockClear());

  it('sends POST with correct body', async () => {
    mockFetch.mockReturnValue(jsonResponse({ order: { id: 'o1', status: 'claimed' } }));
    await claimOrder('o1', 2, 'worker-1');
    const [url, opts] = mockFetch.mock.calls[0];
    expect(url).toContain('/o1/claim');
    expect(opts.method).toBe('POST');
    const body = JSON.parse(opts.body);
    expect(body.claimedBy).toBe('worker-1');
    expect(body.version).toBe(2);
  });

  it('returns the order on success', async () => {
    mockFetch.mockReturnValue(jsonResponse({ order: { id: 'o1', status: 'claimed', claimedBy: 'worker-1' } }));
    const order = await claimOrder('o1', 0, 'worker-1');
    expect(order.status).toBe('claimed');
  });

  it('throws with error reason from body on failure', async () => {
    mockFetch.mockReturnValue(jsonResponse({ error: 'out_of_stock' }, 409));
    await expect(claimOrder('o1', 0, 'worker-1')).rejects.toThrow('out_of_stock');
  });

  it('throws with already_taken on 409', async () => {
    mockFetch.mockReturnValue(jsonResponse({ error: 'already_taken' }, 409));
    await expect(claimOrder('o1', 0, 'worker-2')).rejects.toThrow('already_taken');
  });
});

describe('fulfillOrder', () => {
  beforeEach(() => mockFetch.mockClear());

  it('sends POST to fulfill endpoint', async () => {
    mockFetch.mockReturnValue(jsonResponse({ order: { id: 'o1', status: 'fulfilled' } }));
    await fulfillOrder('o1', 'worker-1');
    const [url, opts] = mockFetch.mock.calls[0];
    expect(url).toContain('/o1/fulfill');
    expect(JSON.parse(opts.body).claimedBy).toBe('worker-1');
  });

  it('returns fulfilled order', async () => {
    mockFetch.mockReturnValue(jsonResponse({ order: { id: 'o1', status: 'fulfilled' } }));
    const order = await fulfillOrder('o1', 'worker-1');
    expect(order.status).toBe('fulfilled');
  });

  it('throws with not_claimable on 409', async () => {
    mockFetch.mockReturnValue(jsonResponse({ error: 'not_claimable' }, 409));
    await expect(fulfillOrder('o1', 'wrong')).rejects.toThrow('not_claimable');
  });
});
