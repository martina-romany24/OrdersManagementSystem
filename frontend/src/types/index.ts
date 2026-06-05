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

export interface OrdersPage {
  orders:     Order[];
  nextCursor: string | null; // null = no more pages
  limit:      number;
}

export interface OrderFilters {
  status?: OrderStatus | '';
  search: string;
}

export interface OrderPatch {
  orderId:   string;
  status?:   OrderStatus;
  claimedBy?: string | null;
  version?:  number;
  productId?: string;
  updatedAt?: string;
}
