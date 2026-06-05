import { SSEManager } from '../src/services/SSEManager';
import { Pool } from 'pg';

function makeResponse() {
  const chunks: string[] = [];
  const handlers: Record<string, () => void> = {};
  return {
    writeHead: jest.fn(),
    write:     jest.fn((chunk: string) => { chunks.push(chunk); return true; }),
    on:        jest.fn((event: string, fn: () => void) => { handlers[event] = fn; }),
    chunks,
    handlers,
  };
}

function mockPool() {
  const mockClient = {
    query:   jest.fn().mockResolvedValue({}),
    release: jest.fn(),
    on:      jest.fn(),
  };
  return {
    pool:   { connect: jest.fn().mockResolvedValue(mockClient) } as unknown as Pool,
    client: mockClient,
  };
}

describe('SSEManager', () => {
  it('sets correct SSE headers on addClient', async () => {
    const { pool } = mockPool();
    const mgr = new SSEManager(pool);
    await mgr.start();

    const res = makeResponse();
    mgr.addClient(res as any, 'c1', null);

    expect(res.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
    }));
  });

  it('sends connected event WITHOUT an id line', async () => {
    const { pool } = mockPool();
    const mgr = new SSEManager(pool);
    await mgr.start();

    const res = makeResponse();
    mgr.addClient(res as any, 'c1', null);

    const written = res.chunks.join('');
    expect(written).toContain('event: connected');
    // Must NOT have id: line in connected event — would clobber Last-Event-ID
    const lines = written.split('\n');
    const connectedIdx = lines.findIndex(l => l === 'event: connected');
    const prevLine = lines[connectedIdx - 1] ?? '';
    expect(prevLine).not.toMatch(/^id:/);
  });

  it('increments and decrements client count', async () => {
    const { pool } = mockPool();
    const mgr = new SSEManager(pool);
    await mgr.start();

    expect(mgr.clientCount).toBe(0);
    const res = makeResponse();
    mgr.addClient(res as any, 'c1', null);
    expect(mgr.clientCount).toBe(1);

    res.handlers['close']?.();
    expect(mgr.clientCount).toBe(0);
  });

  it('broadcasts event with real id to all clients', async () => {
    const { pool } = mockPool();
    const mgr = new SSEManager(pool);
    await mgr.start();

    const r1 = makeResponse(); r1.on.mockImplementation(jest.fn());
    const r2 = makeResponse(); r2.on.mockImplementation(jest.fn());
    mgr.addClient(r1 as any, 'c1', null);
    mgr.addClient(r2 as any, 'c2', null);
    r1.write.mockClear(); r2.write.mockClear();

    mgr.broadcast({ id: '42', type: 'order_updated', payload: { orderId: 'o1' } as any });

    expect(r1.write).toHaveBeenCalledWith(expect.stringContaining('id: 42'));
    expect(r2.write).toHaveBeenCalledWith(expect.stringContaining('id: 42'));
  });

  it('keepalive uses SSE comment format (no id, no event name)', async () => {
    const { pool } = mockPool();
    const mgr = new SSEManager(pool);

    // Intercept setInterval to fire it manually
    const intervals: Array<() => void> = [];
    jest.spyOn(global, 'setInterval').mockImplementation((fn: any) => {
      intervals.push(fn);
      return 0 as any;
    });

    await mgr.start();

    const res = makeResponse();
    res.on.mockImplementation(jest.fn());
    mgr.addClient(res as any, 'c1', null);
    res.write.mockClear();

    // Fire keepalive
    intervals[0]?.();

    const written = res.write.mock.calls.map((c: any[]) => c[0]).join('');
    expect(written).toContain(': keepalive');
    expect(written).not.toMatch(/^id:/m);
    expect(written).not.toMatch(/^event:/m);

    jest.restoreAllMocks();
  });

  it('parses NOTIFY and broadcasts with correct event id', async () => {
    const { pool, client } = mockPool();
    const mgr = new SSEManager(pool);
    await mgr.start();

    const res = makeResponse();
    res.on.mockImplementation(jest.fn());
    mgr.addClient(res as any, 'c1', null);
    res.write.mockClear();

    const notifyPayload = JSON.stringify({
      eventId: 99,
      payload: {
        orderId: 'o-abc', status: 'claimed', claimedBy: 'w1',
        version: 1, productId: 'p1', updatedAt: new Date().toISOString(),
      },
    });

    const notificationHandler = client.on.mock.calls
      .find(([e]: [string]) => e === 'notification')?.[1] as ((m: any) => void) | undefined;

    expect(notificationHandler).toBeDefined();
    notificationHandler!({ channel: 'order_changes', payload: notifyPayload });

    const written = res.write.mock.calls.map((c: any[]) => c[0]).join('');
    expect(written).toContain('id: 99');
    expect(written).toContain('order_updated');
    expect(written).toContain('o-abc');
  });

  it('ignores notifications on other channels', async () => {
    const { pool, client } = mockPool();
    const mgr = new SSEManager(pool);
    await mgr.start();

    const res = makeResponse();
    res.on.mockImplementation(jest.fn());
    mgr.addClient(res as any, 'c1', null);
    res.write.mockClear();

    const notificationHandler = client.on.mock.calls
      .find(([e]: [string]) => e === 'notification')?.[1] as ((m: any) => void) | undefined;

    notificationHandler!({ channel: 'other_channel', payload: '{}' });
    expect(res.write).not.toHaveBeenCalled();
  });
});
