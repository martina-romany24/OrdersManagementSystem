import { useEffect, useRef, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { SSE_URL } from '../api/ordersApi';
import { OrderPatch, OrdersPage } from '../types';

/**
 * useOrderSSE — persistent SSE connection with correct reconnect behaviour.
 *
 * Fixes applied:
 * 1. useEffect deps = [] — connection created ONCE, never recreated on re-render
 * 2. Manual reconnect carries last seen event ID via URL param so the browser's
 *    native EventSource also sends Last-Event-ID header correctly
 * 3. keepalive / connected events carry id: '' (empty) — never overwrite
 *    Last-Event-ID with 0
 * 4. applyPatch guards on version — stale / out-of-order events are ignored
 * 5. lastEventIdRef is actually READ in reconnect logic
 */
export function useOrderSSE(queryKey: readonly unknown[]) {
  const queryClient    = useQueryClient();
  const lastEventIdRef = useRef<string | null>(null);
  const esRef          = useRef<EventSource | null>(null);
  // stable ref so applyPatch never changes identity → effect deps stay []
  const queryKeyRef    = useRef(queryKey);

  const applyPatch = useCallback((patch: OrderPatch) => {
    queryClient.setQueriesData<OrdersPage>(
      { queryKey: queryKeyRef.current, exact: false },
      (old) => {
        if (!old) return old;
        return {
          ...old,
          orders: old.orders.map((o) => {
            if (o.id !== patch.orderId) return o;
            // Guard: ignore events older than what we have (out-of-order delivery)
            if (patch.version !== undefined && patch.version <= o.version) return o;
            return {
              ...o,
              ...(patch.status    !== undefined && { status:    patch.status }),
              ...(patch.claimedBy !== undefined && { claimedBy: patch.claimedBy }),
              ...(patch.version   !== undefined && { version:   patch.version }),
              ...(patch.updatedAt !== undefined && { updatedAt: patch.updatedAt }),
            };
          }),
        };
      }
    );
  }, [queryClient]); // queryClient is stable — safe dep

  useEffect(() => {
    let retryTimeout: ReturnType<typeof setTimeout>;
    let destroyed = false;

    function connect() {
      if (destroyed) return;

      // Pass last seen event ID as query param so the server can replay
      // missed events even before the browser sends Last-Event-ID header.
      // EventSource also sends Last-Event-ID natively after first connect.
      const url = lastEventIdRef.current
        ? `${SSE_URL}?lastEventId=${encodeURIComponent(lastEventIdRef.current)}`
        : SSE_URL;

      const es = new EventSource(url);
      esRef.current = es;

      es.addEventListener('connected', () => {
        console.log('[SSE] Connected');
        // Do NOT update lastEventIdRef here — 'connected' has no meaningful id
      });

      es.addEventListener('order_updated', (e: MessageEvent) => {
        // Only track real event IDs (not 0 / empty from keepalive)
        if (e.lastEventId && e.lastEventId !== '0') {
          lastEventIdRef.current = e.lastEventId;
        }
        try {
          const patch: OrderPatch = JSON.parse(e.data);
          applyPatch(patch);
        } catch (err) {
          console.error('[SSE] Parse error:', err);
        }
      });

      // keepalive: intentionally ignored — no lastEventId update
      es.addEventListener('keepalive', () => {});

      es.onerror = () => {
        if (destroyed) return;
        console.warn('[SSE] Connection lost, reconnecting in 3s...');
        es.close();
        esRef.current = null;
        retryTimeout = setTimeout(connect, 3000);
      };
    }

    connect();

    return () => {
      destroyed = true;
      clearTimeout(retryTimeout);
      esRef.current?.close();
      esRef.current = null;
    };
  }, []); // ← empty deps: one connection for the lifetime of the component
}
