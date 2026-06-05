import React, { useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useOrders } from '../hooks/useOrders';
import { OrderRow } from './OrderRow';
import { OrderStatus } from '../types';

const ROW_HEIGHT  = 64;
const VISIBLE_ROWS = 12;

const STATUSES: Array<{ value: OrderStatus | ''; label: string }> = [
  { value: '',          label: 'الكل'   },
  { value: 'pending',   label: 'معلق'   },
  { value: 'claimed',   label: 'محجوز'  },
  { value: 'fulfilled', label: 'مكتمل'  },
  { value: 'cancelled', label: 'ملغي'   },
];

export function OrdersPage({ currentUser = 'موظف-١' }: { currentUser?: string }) {
  const {
    orders, hasNext, hasPrev, page,
    isLoading, isError, isFetching,
    filters, setStatusFilter, handleSearchChange,
    nextPage, prevPage,
    claim, fulfill, cancel,
    claimError, fulfillError, cancelError,
  } = useOrders(currentUser);

  const containerRef = useRef<HTMLDivElement>(null);
  const [searchInput, setSearchInput] = useState('');

  const virtualizer = useVirtualizer({
    count:            orders.length,
    getScrollElement: () => containerRef.current,
    estimateSize:     () => ROW_HEIGHT,
    overscan:         5,
  });

  const handleSearch = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchInput(e.target.value);
    handleSearchChange(e.target.value);
  };

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', direction: 'rtl', padding: 24, minHeight: '100vh', background: 'var(--bg-page)' }}>

      {/* Header */}
      <div style={{ marginBottom: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600 }}>الطلبات</h1>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--text-muted)' }}>
            {isFetching && !isLoading && <span>جاري التحديث...</span>}
            <span style={{ background: '#10b98120', color: '#10b981', padding: '2px 10px', borderRadius: 99, fontSize: 12 }}>
              🟢 مباشر
            </span>
            <span>مرحبًا، {currentUser}</span>
          </div>
        </div>

        {(claimError || fulfillError || cancelError) && (
          <div style={{ marginTop: 12, padding: '8px 16px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, color: '#ef4444', fontSize: 13 }}>
            {claimError === 'already_taken'    && '⚠️ تم أخذ هذا الطلب بالفعل'}
            {claimError === 'out_of_stock'     && '⚠️ المنتج نفد من المخزون'}
            {claimError === 'version_conflict' && '⚠️ تغيرت حالة الطلب، يرجى إعادة المحاولة'}
            {claimError && !['already_taken','out_of_stock','version_conflict'].includes(claimError) && `خطأ: ${claimError}`}
            {fulfillError && `خطأ في الإكمال: ${fulfillError}`}
            {cancelError && `خطأ في الإلغاء: ${cancelError}`}
          </div>
        )}
      </div>

      {/* Filters */}
      <div style={{ display: 'flex', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
        <input
          type="text"
          placeholder="بحث باسم العميل أو المنتج..."
          value={searchInput}
          onChange={handleSearch}
          style={{
            flex: 1, minWidth: 200, padding: '8px 14px',
            border: '1px solid var(--border)', borderRadius: 8,
            fontSize: 14, background: 'var(--bg)', color: 'var(--text)', outline: 'none',
          }}
        />
        <div style={{ display: 'flex', gap: 4, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 8, padding: 3 }}>
          {STATUSES.map(({ value, label }) => (
            <button
              key={value}
              onClick={() => setStatusFilter(value as OrderStatus | '')}
              style={{
                padding: '5px 14px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: 13,
                background: filters.status === value ? '#3b82f6' : 'transparent',
                color:      filters.status === value ? '#fff'    : 'var(--text-muted)',
                fontWeight: filters.status === value ? 600       : 400,
                transition: 'all 0.15s',
              }}
            >{label}</button>
          ))}
        </div>
      </div>

      {/* Table header */}
      <div style={{
        display: 'flex', gap: 12, padding: '8px 16px',
        borderBottom: '2px solid var(--border)',
        fontSize: 12, fontWeight: 600, color: 'var(--text-muted)',
        background: 'var(--bg-page)',
      }}>
        <div style={{ width: 160 }}>العميل</div>
        <div style={{ flex: 1 }}>المنتج</div>
        <div style={{ width: 90, textAlign: 'center' }}>الحالة</div>
        <div style={{ width: 120 }}>محجوز لدى</div>
        <div style={{ width: 130, textAlign: 'left' }}>إجراء</div>
      </div>

      {/* Virtual list */}
      <div
        ref={containerRef}
        style={{
          height: ROW_HEIGHT * VISIBLE_ROWS,
          overflowY: 'auto',
          border: '1px solid var(--border)',
          borderTop: 'none',
          borderRadius: '0 0 8px 8px',
          background: 'var(--bg)',
          position: 'relative',
        }}
      >
        {isLoading ? (
          <Centered>جاري التحميل...</Centered>
        ) : isError ? (
          <Centered color="#ef4444">حدث خطأ في تحميل البيانات</Centered>
        ) : orders.length === 0 ? (
          <Centered>لا توجد طلبات مطابقة</Centered>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((vItem) => {
              const order = orders[vItem.index];
              if (!order) return null;
              return (
                <OrderRow
                  key={order.id}
                  order={order}
                  currentUser={currentUser}
                  onClaim={claim}
                  onFulfill={fulfill}
                  onCancel={cancel}
                  style={{
                    position: 'absolute',
                    top: vItem.start, left: 0, right: 0,
                    height: ROW_HEIGHT,
                  }}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Pagination */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, fontSize: 13, color: 'var(--text-muted)' }}>
        <span>صفحة {page}</span>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button onClick={prevPage} disabled={!hasPrev} style={paginBtnStyle(!hasPrev)}>← السابق</button>
          <button onClick={nextPage} disabled={!hasNext} style={paginBtnStyle(!hasNext)}>التالي →</button>
        </div>
      </div>
    </div>
  );
}

function Centered({ children, color }: { children: React.ReactNode; color?: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: color ?? 'var(--text-muted)' }}>
      {children}
    </div>
  );
}

function paginBtnStyle(disabled: boolean): React.CSSProperties {
  return {
    padding: '6px 14px', borderRadius: 6,
    border: '1px solid var(--border)',
    background: disabled ? 'transparent' : 'var(--bg)',
    color: disabled ? 'var(--text-muted)' : 'var(--text)',
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.4 : 1,
    fontSize: 13,
  };
}