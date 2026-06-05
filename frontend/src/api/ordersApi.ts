import { Order, OrderFilters, OrdersPage } from '../types';

const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3001/api';

export async function fetchOrders(
  filters: OrderFilters,
  limit: number,
  cursor?: string        // undefined = first page
): Promise<OrdersPage> {
  const params = new URLSearchParams();
  if (filters.status) params.set('status', filters.status);
  if (filters.search) params.set('search', filters.search);
  params.set('limit', String(limit));
  if (cursor)         params.set('cursor', cursor);

  const res = await fetch(`${BASE}/orders?${params}`);
  if (!res.ok) throw new Error(`fetchOrders failed: ${res.status}`);
  return res.json();
}

export async function claimOrder(
  orderId: string,
  version: number,
  claimedBy: string
): Promise<Order> {
  const res = await fetch(`${BASE}/orders/${orderId}/claim`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ claimedBy, version }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `claim failed: ${res.status}`);
  }
  return (await res.json()).order;
}

export async function fulfillOrder(
  orderId: string,
  claimedBy: string
): Promise<Order> {
  const res = await fetch(`${BASE}/orders/${orderId}/fulfill`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ claimedBy }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `fulfill failed: ${res.status}`);
  }
  return (await res.json()).order;
}

export async function cancelOrder(
  orderId: string,
  claimedBy: string
): Promise<Order> {
  const res = await fetch(`${BASE}/orders/${orderId}/cancel`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ claimedBy }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `cancel failed: ${res.status}`);
  }
  return (await res.json()).order;
}

export const SSE_URL = `${BASE}/orders/events`;
