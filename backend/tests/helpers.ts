import { PoolClient } from 'pg';
import { Order, OrderStatus } from '../src/types';

export function createMockClient(queryResponses: Array<{ rows: any[]; rowCount?: number }> = []) {
  let callIndex = 0;
  const queryCalls: Array<{ text: string; values: any[] }> = [];

  const client = {
    query: jest.fn(async (text: string, values?: any[]) => {
      queryCalls.push({ text: String(text), values: values ?? [] });
      const response = queryResponses[callIndex++];
      if (!response) return { rows: [], rowCount: 0 };
      return { rows: response.rows, rowCount: response.rowCount ?? response.rows.length };
    }),
    release: jest.fn(),
  } as unknown as PoolClient;

  (client as any).queryCalls = queryCalls;
  return client;
}

export function makeOrder(overrides: Partial<Record<string, any>> = {}): Order {
  return {
    id:           'order-uuid-1',
    productId:    'product-uuid-1',
    productName:  'Laptop Pro',
    productSku:   'LAP-001',
    productStock: 5,
    customer:     'Ahmed Hassan',
    status:       'pending' as OrderStatus,
    claimedBy:    null,
    version:      0,
    createdAt:    new Date().toISOString(),
    updatedAt:    new Date().toISOString(),
    // extra raw DB column used inside transactions
    ...(overrides as any),
  } as Order;
}
