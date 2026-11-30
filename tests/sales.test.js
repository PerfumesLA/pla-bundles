// Sales per bundle (feature 4): grouping of order lines by bundle.
import { describe, test, expect } from 'vitest';
import { salesByBundle, nextDay } from '../lib/sales.js';

const cfg = {
  message: 'BUNDLE',
  bundles: [
    { id: '2x100', type: 'mix', price: '100.00', quantity: 2, collectionId: 'C1', endsOn: '2026-11-30' },
    { id: 'dec', type: 'mix', price: '100.00', quantity: 2, productIds: ['P1'], startsOn: '2026-12-01', label: 'Bundle: December' },
    { id: 'set', type: 'fixed', price: '500.00', components: [{ variantId: 'V9', quantity: 1 }] },
  ],
};
const line = (o) => ({ quantity: 1, variantId: 'V1', productId: 'P1', collections: ['C1'], paid: 5000, allocations: [{ title: 'BUNDLE', cents: 900 }], ...o });

describe('sales per bundle', () => {
  test('by date window, by label, sets first, other BUNDLE lines kept apart, other discounts ignored', () => {
    const orders = [
      // Nov 30 21:00 PT = Dec 1 05:00 UTC: still November in store time.
      { id: 'o1', createdAt: '2026-12-01T05:00:00Z', lines: [line({}), line({ quantity: 2 })] },
      { id: 'o2', createdAt: '2026-12-02T18:00:00Z', lines: [line({ allocations: [{ title: 'Bundle: December', cents: 700 }] })] },
      { id: 'o3', createdAt: '2026-12-02T18:00:00Z', lines: [line({ variantId: 'V9', collections: [] }), line({ productId: 'PX', collections: [] })] },
      { id: 'o4', createdAt: '2026-12-02T18:00:00Z', lines: [line({ allocations: [{ title: 'Top 50 – Gold Price', cents: 800 }] })] },
    ];
    const r = salesByBundle(orders, cfg, 'America/Los_Angeles');
    const by = Object.fromEntries(r.rows.map((x) => [x.id, x]));
    expect(by['2x100']).toMatchObject({ orders: 1, units: 3, revenue: 10000, savings: 1800 });
    expect(by.dec).toMatchObject({ orders: 1, units: 1, revenue: 5000, savings: 700 });
    expect(by.set).toMatchObject({ orders: 1, units: 1, savings: 900 });
    expect(r.other).toMatchObject({ orders: 1, units: 1, savings: 900 });
  });
  test('nextDay crosses months', () => expect(nextDay('2026-11-30')).toBe('2026-12-01'));
});
