export type OrderStatus = 'pending' | 'claimed' | 'fulfilled' | 'cancelled';

export interface Order {
  id: string;
  productId: string;
  productName: string;
  productSku: string;
  productStock: number;
  customer: string;
  status: OrderStatus;
  claimedBy: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  stock: number;
}

/**
 * Cursor-based pagination params.
 * cursor = "<createdAt_ISO>__<id>" of the last item seen.
 * No offset, no COUNT(*) — O(1) regardless of dataset size.
 */
export interface OrderListParams {
  status?: OrderStatus;
  search?: string;
  limit:   number;
  cursor?: string; // undefined = first page
}

/**
 * Cursor-based page response.
 * nextCursor is null when there are no more pages.
 * No total count — avoids full table scan.
 */
export interface OrdersPage {
  orders:     Order[];
  nextCursor: string | null;
  limit:      number;
}

export interface SSEEvent {
  id: string;
  type: 'order_updated' | 'connected' | 'keepalive';
  payload: Partial<Order> & { orderId?: string };
}

export interface PgNotifyPayload {
  eventId: number;
  payload: {
    orderId:   string;
    status:    OrderStatus;
    claimedBy: string | null;
    version:   number;
    productId: string;
    updatedAt: string;
  };
}

export type ServiceResult<T> =
  | { success: true;  data: T }
  | { success: false; reason: string };
