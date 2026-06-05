import { useState, useMemo, useCallback, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchOrders, claimOrder as apiClaim, fulfillOrder as apiFulfill, cancelOrder as apiCancel } from '../api/ordersApi';
import { useOrderSSE } from './useOrderSSE';
import { OrderFilters, Order } from '../types';

const PAGE_SIZE = 50;

// queryKey root — useOrderSSE listens on this prefix
const ORDERS_KEY = ['orders'] as const;

function pageKey(filters: OrderFilters, cursor: string | undefined) {
  return [...ORDERS_KEY, filters.status, filters.search, cursor ?? 'first'] as const;
}

export function useOrders(currentUser: string) {
  const queryClient = useQueryClient();

  const [filters, setFilters]         = useState<OrderFilters>({ status: '', search: '' });
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const searchDebounceRef             = useRef<ReturnType<typeof setTimeout>>();
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const currentCursor = cursorStack.length > 0
    ? cursorStack[cursorStack.length - 1]
    : undefined;

  const handleSearchChange = useCallback((value: string) => {
    clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => {
      setDebouncedSearch(value);
      setCursorStack([]);
    }, 300);
  }, []);

  const effectiveFilters = useMemo(
    () => ({ ...filters, search: debouncedSearch }),
    [filters, debouncedSearch]
  );

  const qKey = pageKey(effectiveFilters, currentCursor);

  const { data, isLoading, isError, isFetching } = useQuery({
    queryKey: qKey,
    queryFn:  () => fetchOrders(effectiveFilters, PAGE_SIZE, currentCursor),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });

  // Single SSE connection scoped to the ORDERS_KEY prefix.
  // Passes the stable root key — not the per-page key — so patches apply
  // to whichever page is currently cached.
  useOrderSSE(ORDERS_KEY);

  // ── Claim ──────────────────────────────────────────────────────────────────
  const claimMutation = useMutation({
    mutationFn: ({ orderId, version }: { orderId: string; version: number }) =>
      apiClaim(orderId, version, currentUser),

    onMutate: async ({ orderId }) => {
      await queryClient.cancelQueries({ queryKey: ORDERS_KEY });
      const snapshot = queryClient.getQueriesData({ queryKey: ORDERS_KEY });
      queryClient.setQueriesData(
        { queryKey: ORDERS_KEY, exact: false },
        (old: any) => {
          if (!old) return old;
          return {
            ...old,
            orders: old.orders.map((o: Order) =>
              o.id === orderId
                ? { ...o, status: 'claimed', claimedBy: currentUser, version: o.version + 1 }
                : o
            ),
          };
        }
      );
      return { snapshot };
    },

    onError: (_err, _vars, context) => {
      context?.snapshot?.forEach(([key, value]) => queryClient.setQueryData(key, value));
    },
  });

  // ── Fulfill ────────────────────────────────────────────────────────────────
  const fulfillMutation = useMutation({
    mutationFn: ({ orderId }: { orderId: string }) => apiFulfill(orderId, currentUser),
    onSuccess: (updatedOrder) => {
      queryClient.setQueriesData(
        { queryKey: ORDERS_KEY, exact: false },
        (old: any) => {
          if (!old) return old;
          return {
            ...old,
            orders: old.orders.map((o: Order) =>
              o.id === updatedOrder.id ? updatedOrder : o
            ),
          };
        }
      );
    },
  });

  // ── Cancel ─────────────────────────────────────────────────────────────────
  const cancelMutation = useMutation({
    mutationFn: ({ orderId }: { orderId: string }) => apiCancel(orderId, currentUser),
    onSuccess: (updatedOrder) => {
      queryClient.setQueriesData(
        { queryKey: ORDERS_KEY, exact: false },
        (old: any) => {
          if (!old) return old;
          return {
            ...old,
            orders: old.orders.map((o: Order) =>
              o.id === updatedOrder.id ? updatedOrder : o
            ),
          };
        }
      );
    },
  });

  const nextPage = useCallback(() => {
    if (data?.nextCursor) setCursorStack(s => [...s, data.nextCursor!]);
  }, [data?.nextCursor]);

  const prevPage = useCallback(() => {
    setCursorStack(s => s.slice(0, -1));
  }, []);

  return {
    orders:    data?.orders ?? [],
    hasNext:   !!data?.nextCursor,
    hasPrev:   cursorStack.length > 0,
    page:      cursorStack.length + 1,
    isLoading,
    isError,
    isFetching,
    filters,

    setStatusFilter: useCallback((status: OrderFilters['status']) => {
      setFilters(f => ({ ...f, status }));
      setCursorStack([]);
    }, []),

    handleSearchChange,
    nextPage,
    prevPage,

    claim: useCallback((orderId: string, version: number) => {
      claimMutation.mutate({ orderId, version });
    }, [claimMutation]),

    fulfill: useCallback((orderId: string) => {
      fulfillMutation.mutate({ orderId });
    }, [fulfillMutation]),

    cancel: useCallback((orderId: string) => {
      cancelMutation.mutate({ orderId });
    }, [cancelMutation]),

    claimError:   claimMutation.error?.message,
    fulfillError: fulfillMutation.error?.message,
    cancelError:  cancelMutation.error?.message,
  };
}
