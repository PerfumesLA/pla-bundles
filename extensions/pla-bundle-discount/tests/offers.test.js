// % off, $ off and tiered (volume) bundles. Expected values worked out by hand in the comments.
import { describe, test, expect } from 'vitest';
import { planBundles, offerSaving } from '../src/bundles';

const C = 'gid://shopify/Collection/1';
const D = 'gid://shopify/Collection/2';
const line = (id, dollars, collections = [C], quantity = 1) => ({ id, variantId: 'v-' + id, productId: 'p-' + id, quantity, cents: Math.round(dollars * 100), collections });
const total = (r) => Object.values(r).reduce((s, x) => s + x.cents, 0);
const VOLUME = { id: 'vol', type: 'tiered', collectionId: C, tiers: [{ quantity: 2, percentOff: '10' }, { quantity: 3, percentOff: '15' }, { quantity: 4, percentOff: '20' }] };

describe('offer math', () => {
  test('set price, % off (rounded down), $ off (capped at the group total)', () => {
    expect(offerSaving({ price: '100.00' }, 12000)).toBe(2000);
    expect(offerSaving({ percentOff: '20' }, 12000)).toBe(2400);
    expect(offerSaving({ percentOff: '12.5' }, 9999)).toBe(1249); // 1249.875 -> 1249
    expect(offerSaving({ amountOff: '30.00' }, 12000)).toBe(3000);
    expect(offerSaving({ amountOff: '999' }, 2000)).toBe(2000);
  });
});

describe('Mix & Match with % off / $ off', () => {
  test('any 3, 20% off: 50 + 40 + 30 = 120 -> saves 24.00; the 4th (cheapest, 20) pays full', () => {
    const r = planBundles([line('a', 50), line('b', 40), line('c', 30), line('d', 20)], [{ id: 'm', type: 'mix', quantity: 3, percentOff: '20', collectionId: C }]);
    expect(total(r)).toBe(2400);
    expect(r.d).toBeUndefined();
  });
  test('any 2, $30 off: two groups of 2 -> saves 60.00', () => {
    const r = planBundles([line('a', 50, [C], 4)], [{ id: 'm', type: 'mix', quantity: 2, amountOff: '30', collectionId: C }]);
    expect(total(r)).toBe(6000);
  });
  test('$ off bigger than the items: the group is free, never negative', () => {
    const r = planBundles([line('a', 10), line('b', 10)], [{ id: 'm', type: 'mix', quantity: 2, amountOff: '999', collectionId: C }]);
    expect(r).toEqual({ a: { quantity: 1, cents: 1000 }, b: { quantity: 1, cents: 1000 } });
  });
  test('fixed set 10% off: 60 + 40 = 100 -> saves 10.00', () => {
    const r = planBundles([line('a', 60, []), line('b', 40, [])], [{ id: 's', type: 'fixed', percentOff: '10', components: [{ variantId: 'v-a', quantity: 1 }, { variantId: 'v-b', quantity: 1 }] }]);
    expect(total(r)).toBe(1000);
  });
});

describe('tiered (volume)', () => {
  test('1 item: no tier reached', () => expect(planBundles([line('a', 100)], [VOLUME])).toEqual({}));
  test('2 items: 10% of 150 = 15.00', () => expect(total(planBundles([line('a', 100), line('b', 50)], [VOLUME]))).toBe(1500));
  test('3 items: 15% of 200 = 30.00 on all 3', () => {
    const r = planBundles([line('a', 100), line('b', 50), line('c', 50)], [VOLUME]);
    expect(total(r)).toBe(3000);
    expect(Object.keys(r).sort()).toEqual(['a', 'b', 'c']);
  });
  test('6 items (4+): 20% of 300 = 60.00', () => expect(total(planBundles([line('a', 50, [C], 6)], [VOLUME]))).toBe(6000));
  test('tiers in any order, best for the shopper wins (a 25% tier at 2 beats 20% at 4)', () => {
    const b = { ...VOLUME, tiers: [{ quantity: 4, percentOff: '20' }, { quantity: 2, percentOff: '25' }] };
    expect(total(planBundles([line('a', 50, [C], 4)], [b]))).toBe(5000);
  });
  test('overlap with a Mix & Match: the split with the biggest total saving wins', () => {
    // 2 items of 60 in both C and D. "any 2 for $100" saves 20.00; 10% volume saves 12.00 -> Mix & Match takes them.
    const lines = [line('a', 60, [C, D]), line('b', 60, [C, D])];
    const r = planBundles(lines, [VOLUME, { id: 'm', type: 'mix', price: '100', quantity: 2, collectionId: D }]);
    expect(total(r)).toBe(2000);
  });
  test('picked products work like a collection', () => {
    const b = { id: 'v', type: 'tiered', productIds: ['p-a', 'p-b'], tiers: [{ quantity: 2, percentOff: '10' }] };
    expect(total(planBundles([line('a', 100, []), line('b', 100, []), line('c', 100, [])], [b]))).toBe(2000);
  });
  test('bad tiers skip the bundle', () => {
    for (const tiers of [[], [{ quantity: 0, percentOff: '10' }], [{ quantity: 2, percentOff: '150' }], [{ quantity: 2 }]]) {
      expect(planBundles([line('a', 50, [C], 4)], [{ ...VOLUME, tiers }])).toEqual({});
    }
  });
});
