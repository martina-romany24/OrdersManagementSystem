import React, { memo } from 'react';
import { Order } from '../types';

interface Props {
  order: Order;
  currentUser: string;
  onClaim:   (id: string, version: number) => void;
  onFulfill: (id: string) => void;
  onCancel:  (id: string) => void;
  style?: React.CSSProperties;
}

const STATUS_COLORS: Record<string, string> = {
  pending:   '#f59e0b',
  claimed:   '#3b82f6',
  fulfilled: '#10b981',
  cancelled: '#6b7280',
};

/**
 * Memoized to prevent re-renders when unrelated rows update.
 * Only re-renders when this specific order's data changes.
 */
export const OrderRow = memo(function OrderRow({
  order, currentUser, onClaim, onFulfill, onCancel, style
}: Props) {
  const canClaim   = order.status === 'pending';
  const canFulfill = order.status === 'claimed' && order.claimedBy === currentUser;
  const canCancel  = order.status === 'claimed' && order.claimedBy === currentUser;
  const isOutOfStock = order.productStock === 0;

  return (
    <div style={{
      ...style,
      display: 'flex',
      alignItems: 'center',
      gap: '12px',
      padding: '0 16px',
      borderBottom: '1px solid var(--border)',
      background: 'var(--bg)',
      boxSizing: 'border-box',
    }}>
      {/* Customer */}
      <div style={{ width: 160, minWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        <div style={{ fontWeight: 500, fontSize: 14 }}>{order.customer}</div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          {new Date(order.createdAt).toLocaleDateString('ar-EG')}
        </div>
      </div>

      {/* Product */}
      <div style={{ flex: 1, overflow: 'hidden' }}>
        <div style={{ fontSize: 14, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {order.productName}
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          {order.productSku}
          {isOutOfStock && (
            <span style={{ marginLeft: 8, color: '#ef4444', fontSize: 11 }}>• نفد المخزون</span>
          )}
          {!isOutOfStock && (
            <span style={{ marginLeft: 8, color: 'var(--text-muted)', fontSize: 11 }}>
              متبقي: {order.productStock}
            </span>
          )}
        </div>
      </div>

      {/* Status badge */}
      <div style={{ width: 90, textAlign: 'center' }}>
        <span style={{
          display: 'inline-block',
          padding: '2px 10px',
          borderRadius: 99,
          fontSize: 12,
          fontWeight: 500,
          background: STATUS_COLORS[order.status] + '22',
          color: STATUS_COLORS[order.status],
          border: `1px solid ${STATUS_COLORS[order.status]}44`,
        }}>
          {order.status === 'pending'   ? 'معلق'
           : order.status === 'claimed'   ? 'محجوز'
           : order.status === 'fulfilled' ? 'مكتمل'
           : 'ملغي'}
        </span>
      </div>

      {/* Claimed by */}
      <div style={{ width: 120, fontSize: 12, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {order.claimedBy ?? '—'}
      </div>

      {/* Actions */}
      <div style={{ width: 130, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        {canClaim && !isOutOfStock && (
          <button
            onClick={() => onClaim(order.id, order.version)}
            style={btnStyle('#3b82f6')}
          >
            خذ الطلب
          </button>
        )}
        {canClaim && isOutOfStock && (
          <span style={{ fontSize: 12, color: '#6b7280' }}>لا مخزون</span>
        )}
        {canFulfill && (
          <button
            onClick={() => onFulfill(order.id)}
            style={btnStyle('#10b981')}
          >
            اكتمل
          </button>
        )}
        {canCancel && (
          <button
            onClick={() => onCancel(order.id)}
            style={btnStyle('#ef4444')}
          >
            إلغاء
          </button>
        )}
        {order.status === 'claimed' && order.claimedBy !== currentUser && (
          <span style={{ fontSize: 12, color: '#6b7280' }}>
            عند {order.claimedBy}
          </span>
        )}
      </div>
    </div>
  );
});

function btnStyle(color: string): React.CSSProperties {
  return {
    padding:      '4px 12px',
    borderRadius: 6,
    border:       `1px solid ${color}`,
    background:   color + '15',
    color:        color,
    fontSize:     12,
    fontWeight:   500,
    cursor:       'pointer',
    whiteSpace:   'nowrap',
  };
}
