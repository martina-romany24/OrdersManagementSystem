import { PoolClient } from 'pg';
import { pool, withTransaction } from '../db/pool';
import { Order, OrderListParams, OrdersPage, ServiceResult } from '../types';

const ORDER_SELECT = `
  SELECT
    o.id,
    o.product_id       AS "productId",
    p.name             AS "productName",
    p.sku              AS "productSku",
    p.stock            AS "productStock",
    o.customer,
    o.status,
    o.claimed_by       AS "claimedBy",
    o.version,
    o.created_at       AS "createdAt",
    o.updated_at       AS "updatedAt"
  FROM orders o
  JOIN products p ON p.id = o.product_id
`;

function encodeCursor(order: Order): string {
  // Always ISO-8601 so Postgres TIMESTAMPTZ cast never fails
  const iso = new Date(order.createdAt).toISOString();
  return Buffer.from(`${iso}__${order.id}`).toString('base64url');
}

function decodeCursor(cursor: string): { createdAt: string; id: string } | null {
  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    const sep = decoded.lastIndexOf('__');
    if (sep === -1) return null;
    return { createdAt: decoded.slice(0, sep), id: decoded.slice(sep + 2) };
  } catch {
    return null;
  }
}

export async function listOrders(params: OrderListParams): Promise<OrdersPage> {
  const conditions: string[] = [];
  const values: unknown[] = [];
  let i = 1;

  if (params.status) {
    conditions.push(`o.status = $${i++}`);
    values.push(params.status);
  }

  if (params.search) {
    conditions.push(`(o.customer ILIKE $${i} OR p.name ILIKE $${i} OR p.sku ILIKE $${i})`);
    values.push(`%${params.search}%`);
    i++;
  }

  if (params.cursor) {
    const pos = decodeCursor(params.cursor);
    if (pos) {
      conditions.push(`(o.created_at, o.id) < ($${i}::timestamptz, $${i + 1}::uuid)`);
      values.push(pos.createdAt, pos.id);
      i += 2;
    }
  }

  const where      = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const fetchLimit = params.limit + 1;

  const { rows } = await pool.query(
    `${ORDER_SELECT} ${where} ORDER BY o.created_at DESC, o.id DESC LIMIT $${i}`,
    [...values, fetchLimit]
  );

  const hasMore = rows.length === fetchLimit;
  const orders  = hasMore ? rows.slice(0, params.limit) : rows;

  return {
    orders:     orders as Order[],
    nextCursor: hasMore ? encodeCursor(orders[orders.length - 1] as Order) : null,
    limit:      params.limit,
  };
}

export async function claimOrder(
  orderId: string,
  claimedBy: string,
  clientVersion: number
): Promise<ServiceResult<Order>> {
  return withTransaction(async (client: PoolClient) => {
    const { rows: orderRows } = await client.query(
      `SELECT o.*, p.stock AS product_stock
       FROM orders o
       JOIN products p ON p.id = o.product_id
       WHERE o.id = $1
       FOR UPDATE SKIP LOCKED`,
      [orderId]
    );

    if (orderRows.length === 0)
      return { success: false, reason: 'order_locked_or_not_found' } as const;

    const order = orderRows[0];

    if (order.status !== 'pending')
      return { success: false, reason: 'already_taken' } as const;

    if (order.version !== clientVersion)
      return { success: false, reason: 'version_conflict' } as const;

    // Decrement stock atomically — stock never goes negative due to WHERE stock > 0
    // Stock is decremented at CLAIM time (not fulfill) so concurrent claims on the
    // same product fail fast even before fulfillment
    const { rows: productRows } = await client.query(
      `UPDATE products SET stock = stock - 1 WHERE id = $1 AND stock > 0 RETURNING id`,
      [order.product_id]
    );

    if (productRows.length === 0)
      return { success: false, reason: 'out_of_stock' } as const;

    await client.query(
      `UPDATE orders SET status = 'claimed', claimed_by = $1, version = version + 1 WHERE id = $2`,
      [claimedBy, orderId]
    );

    const { rows: full } = await client.query(`${ORDER_SELECT} WHERE o.id = $1`, [orderId]);
    return { success: true, data: full[0] as Order } as const;
  });
}

export async function fulfillOrder(
  orderId: string,
  claimedBy: string
): Promise<ServiceResult<Order>> {
  return withTransaction(async (client: PoolClient) => {
    const { rows } = await client.query(
      `UPDATE orders SET status = 'fulfilled', version = version + 1
       WHERE id = $1 AND status = 'claimed' AND claimed_by = $2
       RETURNING id`,
      [orderId, claimedBy]
    );

    if (rows.length === 0)
      return { success: false, reason: 'not_claimable' } as const;

    const { rows: full } = await client.query(`${ORDER_SELECT} WHERE o.id = $1`, [orderId]);
    return { success: true, data: full[0] as Order } as const;
  });
}

/**
 * cancelOrder — cancels a pending or claimed order.
 * If the order was claimed, restores the stock so other orders can be fulfilled.
 */
export async function cancelOrder(
  orderId: string,
  claimedBy?: string
): Promise<ServiceResult<Order>> {
  return withTransaction(async (client: PoolClient) => {
    const { rows: orderRows } = await client.query(
      `SELECT * FROM orders WHERE id = $1 FOR UPDATE`,
      [orderId]
    );

    if (orderRows.length === 0)
      return { success: false, reason: 'not_found' } as const;

    const order = orderRows[0];

    if (order.status === 'fulfilled' || order.status === 'cancelled')
      return { success: false, reason: 'not_cancellable' } as const;

    // Only the worker who claimed it can cancel a claimed order
    if (order.status === 'claimed' && claimedBy && order.claimed_by !== claimedBy)
      return { success: false, reason: 'not_your_order' } as const;

    // Restore stock only if order was claimed (stock was already decremented).
    // Use LEAST(stock + 1, original_stock) so a double-cancel bug can never
    // inflate stock above what was originally set — prevents going "above" the cap
    // the same way CHECK prevents going below zero.
    if (order.status === 'claimed') {
      await client.query(
        `UPDATE products
         SET stock = LEAST(stock + 1, original_stock)
         WHERE id = $1`,
        [order.product_id]
      );
    }

    await client.query(
      `UPDATE orders SET status = 'cancelled', version = version + 1 WHERE id = $1`,
      [orderId]
    );

    const { rows: full } = await client.query(`${ORDER_SELECT} WHERE o.id = $1`, [orderId]);
    return { success: true, data: full[0] as Order } as const;
  });
}

/**
 * getMissedEvents — paginated replay with configurable limit.
 * Callers pass a `limit` and loop until chunk < limit (no more events).
 */
export async function getMissedEvents(lastEventId: number, limit = 200) {
  const { rows } = await pool.query(
    `SELECT id, event_type, payload, created_at
     FROM order_events
     WHERE id > $1
     ORDER BY id ASC
     LIMIT $2`,
    [lastEventId, limit]
  );
  return rows;
}
