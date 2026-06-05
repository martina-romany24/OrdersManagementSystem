/**
 * Tests for the OrderRow component
 *
 * Covers: rendering, claim button visibility, fulfill button visibility,
 * out-of-stock handling, and click callbacks.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { OrderRow } from '../components/OrderRow';
import { Order } from '../types';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id:           'order-1',
    productId:    'prod-1',
    productName:  'Laptop Pro',
    productSku:   'LAP-001',
    productStock: 5,
    customer:     'Ahmed Hassan',
    status:       'pending',
    claimedBy:    null,
    version:      0,
    createdAt:    new Date().toISOString(),
    updatedAt:    new Date().toISOString(),
    ...overrides,
  };
}

describe('OrderRow', () => {
  it('renders customer and product name', () => {
    render(
      <OrderRow
        order={makeOrder()}
        currentUser="worker-1"
        onClaim={vi.fn()}
        onFulfill={vi.fn()}
      />
    );
    expect(screen.getByText('Ahmed Hassan')).toBeInTheDocument();
    expect(screen.getByText('Laptop Pro')).toBeInTheDocument();
    expect(screen.getByText('LAP-001')).toBeInTheDocument();
  });

  it('shows "خذ الطلب" button for pending order with stock', () => {
    render(
      <OrderRow
        order={makeOrder({ status: 'pending', productStock: 5 })}
        currentUser="worker-1"
        onClaim={vi.fn()}
        onFulfill={vi.fn()}
      />
    );
    expect(screen.getByText('خذ الطلب')).toBeInTheDocument();
  });

  it('hides claim button and shows "لا مخزون" when out of stock', () => {
    render(
      <OrderRow
        order={makeOrder({ status: 'pending', productStock: 0 })}
        currentUser="worker-1"
        onClaim={vi.fn()}
        onFulfill={vi.fn()}
      />
    );
    expect(screen.queryByText('خذ الطلب')).not.toBeInTheDocument();
    expect(screen.getByText('لا مخزون')).toBeInTheDocument();
  });

  it('calls onClaim with correct id and version when claim clicked', () => {
    const onClaim = vi.fn();
    render(
      <OrderRow
        order={makeOrder({ id: 'order-42', version: 3 })}
        currentUser="worker-1"
        onClaim={onClaim}
        onFulfill={vi.fn()}
      />
    );
    fireEvent.click(screen.getByText('خذ الطلب'));
    expect(onClaim).toHaveBeenCalledWith('order-42', 3);
  });

  it('shows "اكتمل" button only when order is claimed by current user', () => {
    render(
      <OrderRow
        order={makeOrder({ status: 'claimed', claimedBy: 'worker-1' })}
        currentUser="worker-1"
        onClaim={vi.fn()}
        onFulfill={vi.fn()}
      />
    );
    expect(screen.getByText('اكتمل')).toBeInTheDocument();
  });

  it('does NOT show "اكتمل" button when claimed by different worker', () => {
    render(
      <OrderRow
        order={makeOrder({ status: 'claimed', claimedBy: 'worker-2' })}
        currentUser="worker-1"
        onClaim={vi.fn()}
        onFulfill={vi.fn()}
      />
    );
    expect(screen.queryByText('اكتمل')).not.toBeInTheDocument();
    expect(screen.getByText('عند worker-2')).toBeInTheDocument();
  });

  it('calls onFulfill with correct id when اكتمل clicked', () => {
    const onFulfill = vi.fn();
    render(
      <OrderRow
        order={makeOrder({ id: 'order-99', status: 'claimed', claimedBy: 'worker-1' })}
        currentUser="worker-1"
        onClaim={vi.fn()}
        onFulfill={onFulfill}
      />
    );
    fireEvent.click(screen.getByText('اكتمل'));
    expect(onFulfill).toHaveBeenCalledWith('order-99');
  });

  it('shows "مكتمل" status badge for fulfilled order', () => {
    render(
      <OrderRow
        order={makeOrder({ status: 'fulfilled', claimedBy: 'worker-1' })}
        currentUser="worker-1"
        onClaim={vi.fn()}
        onFulfill={vi.fn()}
      />
    );
    expect(screen.getByText('مكتمل')).toBeInTheDocument();
    expect(screen.queryByText('اكتمل')).not.toBeInTheDocument();
  });

  it('displays remaining stock count when in stock', () => {
    render(
      <OrderRow
        order={makeOrder({ productStock: 12 })}
        currentUser="worker-1"
        onClaim={vi.fn()}
        onFulfill={vi.fn()}
      />
    );
    expect(screen.getByText(/متبقي: 12/)).toBeInTheDocument();
  });

  it('shows "نفد المخزون" label when stock is zero', () => {
    render(
      <OrderRow
        order={makeOrder({ productStock: 0 })}
        currentUser="worker-1"
        onClaim={vi.fn()}
        onFulfill={vi.fn()}
      />
    );
    expect(screen.getByText(/نفد المخزون/)).toBeInTheDocument();
  });
});
