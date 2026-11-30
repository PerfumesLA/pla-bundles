// Unit tests for the bundle math. Expected values are worked out by hand in the comments.
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'fs';
import { planBundles, isLive } from '../src/bundles';

const C2 = 'gid://shopify/Collection/472585535523'; // 2 x $100
const C3 = 'gid://shopify/Collection/472585568291'; // 3 x $100
const C150 = 'gid://shopify/Collection/473860866083'; // 2 x $150
const MIX = [
  { id: '2x100', type: 'mix', price: '100.00', quantity: 2, collectionId: C2 },
  { id: '3x100', type: 'mix', price: '100.00', quantity: 3, collectionId: C3 },
  { id: '2x150', type: 'mix', price: '150.00', quantity: 2, collectionId: C150 },
];
const line = (id, dollars, collections = [], quantity = 1, variantId = 'v-' + id) => ({
  id, variantId, quantity, cents: Math.round(dollars * 100), collections,
});
// total saving in cents and units per line, independent of the per-line split
const total = (r) => Object.values(r).reduce((s, x) => s + x.cents, 0);
const qty = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.quantity]));

describe('mix & match', () => {
  test('2 for $100: 59.99 + 58.99 = 118.98 -> saving 18.98', () => {
    const r = planBundles([line('a', 59.99, [C2]), line('b', 58.99, [C2])], MIX);
    expect(total(r)).toBe(1898);
    // a: round(1898 * 5999 / 11898) = round(956.98) = 957; b: 1898 - 957 = 941
    expect(r).toEqual({ a: { quantity: 1, cents: 957 }, b: { quantity: 1, cents: 941 } });
  });

  test('3 for $100: 3 x 39.99 -> 19.97 split 6.66 / 6.66 / 6.65', () => {
    const r = planBundles([line('a', 39.99, [C3]), line('b', 39.99, [C3]), line('c', 39.99, [C3])], MIX);
    expect(r).toEqual({ a: { quantity: 1, cents: 666 }, b: { quantity: 1, cents: 666 }, c: { quantity: 1, cents: 665 } });
  });

  test('2 for $150: 93.99 + 88.99 = 182.98 -> 32.98', () => {
    const r = planBundles([line('a', 93.99, [C150]), line('b', 88.99, [C150])], MIX);
    expect(total(r)).toBe(3298);
  });

  test('incomplete set: 1 item of 2 for $100 gets nothing', () => {
    expect(planBundles([line('a', 59.99, [C2])], MIX)).toEqual({});
  });

  test('leftover is the cheapest unit and is charged in full', () => {
    // 59.99, 58.99, 50.99 in 2 x $100 -> pair 59.99 + 58.99 (18.98), 50.99 left alone
    const r = planBundles([line('cheap', 50.99, [C2]), line('a', 59.99, [C2]), line('b', 58.99, [C2])], MIX);
    expect(qty(r)).toEqual({ a: 1, b: 1 });
    expect(total(r)).toBe(1898);
  });

  test('quantity > 1 on one line: 3 x 42.99 in 3 for $100 -> 28.97 on that line', () => {
    const r = planBundles([line('a', 42.99, [C3], 3)], MIX);
    expect(r).toEqual({ a: { quantity: 3, cents: 2897 } });
  });

  test('quantity 5 on one line in 2 for $100: 2 pairs, 1 unit left', () => {
    // pair = 2 x 54.99 = 109.98 -> 9.98, twice = 19.96 on 4 units
    const r = planBundles([line('a', 54.99, [C2], 5)], MIX);
    expect(r).toEqual({ a: { quantity: 4, cents: 1996 } });
  });

  test('items not in any bundle collection are never touched', () => {
    const r = planBundles([line('x', 20, []), line('top50', 81.99, ['gid://shopify/Collection/464245620771']), line('a', 59.99, [C2]), line('b', 58.99, [C2])], MIX);
    expect(Object.keys(r).sort()).toEqual(['a', 'b']);
  });

  test('a group that would cost more than its items is skipped (no negative discount)', () => {
    // 2 x 45 = 90 < 100: 2 for $100 would raise the price
    expect(planBundles([line('a', 45, [C2]), line('b', 45, [C2])], MIX)).toEqual({});
  });

  test('mixed cart: three deals at once, each charged its own price', () => {
    const r = planBundles([
      line('a', 59.99, [C2]), line('b', 58.99, [C2]), // 18.98
      line('c', 42.99, [C3], 3), // 28.97
      line('d', 93.99, [C150]), line('e', 88.99, [C150]), // 32.98
      line('f', 8.99, []),
    ], MIX);
    expect(total(r)).toBe(1898 + 2897 + 3298);
    expect(r.f).toBeUndefined();
  });

  test('product in two deal collections: the order with the biggest saving wins', () => {
    // 'both' (49.99) is in 2x100 and 3x100. 3x100 needs it: 49.99 + 41.99 + 41.99 = 133.97 -> 33.97.
    // 2x100 would pair it with 'p' (55.99): 105.98 -> 5.98, leaving 3x100 incomplete.
    const r = planBundles([line('p', 55.99, [C2]), line('both', 49.99, [C2, C3]), line('q', 41.99, [C3]), line('s', 41.99, [C3])], MIX);
    expect(total(r)).toBe(3397);
    expect(r.p).toBeUndefined();
  });

  test('every group charges exactly its price (no lost cents)', () => {
    const prices = [41.99, 42.99, 39.99, 44.49, 37.77, 40.01, 43.33, 38.88, 42.42];
    const lines = prices.map((p, i) => line('l' + i, p, [C3]));
    const r = planBundles(lines, MIX);
    const paid = lines.reduce((s, l) => s + l.cents, 0) - total(r);
    expect(paid).toBe(3 * 10000); // 9 units = 3 sets of $100
  });
});

describe('rounding (largest remainder, 30-nov QA fix)', () => {
  test('random carts with $0 and 1-cent items: each bundle charges exactly its price, cuts stay in [0, price]', () => {
    let seed = 11;
    const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let t = 0; t < 3000; t++) {
      const q = 2 + rnd(3);
      const price = 1 + rnd(30000);
      const lines = Array.from({ length: 1 + rnd(6) }, (_, i) => line('l' + i, [0, 0.01, 0.99, 39.99, 81.99, 119.99][rnd(6)], [C2], 1 + rnd(3)));
      const r = planBundles(lines, [{ id: 'x', type: 'mix', price: (price / 100).toFixed(2), quantity: q, collectionId: C2 }]);
      const units = Object.entries(r).reduce((n, [, v]) => n + v.quantity, 0);
      const full = Object.entries(r).reduce((s, [id, v]) => s + lines.find((l) => l.id === id).cents * v.quantity, 0);
      expect(units % q).toBe(0);
      expect(full - total(r)).toBe((units / q) * price); // every group pays exactly its price
      for (const l of lines) if (r[l.id]) expect(r[l.id].cents >= 0 && r[l.id].cents <= l.cents * r[l.id].quantity).toBe(true);
      for (const l of lines) if (l.cents === 0) expect(r[l.id]).toBeUndefined(); // $0 items never fill a slot
    }
  });
});

describe('fixed bundles', () => {
  const FIXED = [{ id: 'f', type: 'fixed', price: '100.00', components: [{ variantId: 'v1', quantity: 1 }, { variantId: 'v2', quantity: 2 }] }];

  test('complete set gets the set price', () => {
    // 60 + 2 x 30 = 120 -> 20 off
    const r = planBundles([line('a', 60, [], 1, 'v1'), line('b', 30, [], 2, 'v2')], FIXED);
    expect(r).toEqual({ a: { quantity: 1, cents: 1000 }, b: { quantity: 2, cents: 1000 } });
  });

  test('missing component: no discount at all', () => {
    expect(planBundles([line('a', 60, [], 1, 'v1'), line('b', 30, [], 1, 'v2')], FIXED)).toEqual({});
  });

  test('two complete sets', () => {
    const r = planBundles([line('a', 60, [], 2, 'v1'), line('b', 30, [], 5, 'v2')], FIXED);
    expect(qty(r)).toEqual({ a: 2, b: 4 });
    expect(total(r)).toBe(4000);
  });

  test('fixed bundle goes first; its components are not reused by a mix deal', () => {
    const r = planBundles(
      [line('a', 60, [C2], 1, 'v1'), line('b', 30, [], 2, 'v2'), line('c', 55, [C2])],
      [...FIXED, ...MIX],
    );
    // 'a' is inside the fixed set; 'c' alone cannot make 2 for $100
    expect(qty(r)).toEqual({ a: 1, b: 2 });
  });
});

describe('paused bundles (active: false)', () => {
  test('a paused mix bundle gives nothing; the others still apply', () => {
    const paused = MIX.map((b) => (b.id === '2x100' ? { ...b, active: false } : b));
    const cart = [line('a', 59.99, [C2]), line('b', 58.99, [C2]), line('c', 93.99, [C150]), line('d', 88.99, [C150])];
    expect(qty(planBundles(cart, paused))).toEqual({ c: 1, d: 1 });
    expect(total(planBundles(cart, paused))).toBe(3298);
  });

  test('a paused fixed set gives nothing; active: true and a missing flag both count as on', () => {
    const set = { id: 's', type: 'fixed', price: '50.00', components: [{ variantId: 'v1', quantity: 1 }, { variantId: 'v2', quantity: 1 }] };
    const cart = [line('x', 30, [], 1, 'v1'), line('y', 40, [], 1, 'v2')];
    expect(planBundles(cart, [{ ...set, active: false }])).toEqual({});
    expect(total(planBundles(cart, [{ ...set, active: true }]))).toBe(2000);
    expect(total(planBundles(cart, [set]))).toBe(2000);
  });
});

describe('dates (startsOn / endsOn, store timezone, inclusive)', () => {
  const b = { id: 'd', type: 'mix', price: '100.00', quantity: 2, collectionId: C2, startsOn: '2026-12-01', endsOn: '2026-12-31' };
  const cart = [line('a', 59.99, [C2]), line('b', 58.99, [C2])];

  test('before the start day, on both edge days, after the end day', () => {
    expect(planBundles(cart, [b], '2026-11-30')).toEqual({});
    expect(total(planBundles(cart, [b], '2026-12-01'))).toBe(1898);
    expect(total(planBundles(cart, [b], '2026-12-31'))).toBe(1898);
    expect(planBundles(cart, [b], '2027-01-01')).toEqual({});
  });

  test('no dates = always on; no today (old input) = dates ignored; paused beats dates', () => {
    expect(isLive({ id: 'x' }, '2026-11-30')).toBe(true);
    expect(isLive(b, undefined)).toBe(true);
    expect(isLive({ ...b, active: false }, '2026-12-05')).toBe(false);
  });
});

describe('Mix & Match from picked products (productIds)', () => {
  const pick = { id: 'p', type: 'mix', price: '90.00', quantity: 2, productIds: ['P1', 'P2', 'P3'] };
  const pl = (id, dollars, productId, collections = []) => ({ ...line(id, dollars, collections), productId });

  test('any 2 of the picked products for $90; the cheapest third is left at full price', () => {
    const r = planBundles([pl('a', 49.99, 'P1'), pl('b', 52.99, 'P2'), pl('c', 45, 'P3'), pl('x', 99, 'P9')], [pick]);
    expect(qty(r)).toEqual({ a: 1, b: 1 });
    expect(total(r)).toBe(1298);
  });

  test('owners tells which bundle took each line (used for the cart label)', () => {
    const owners = {};
    planBundles([pl('a', 49.99, 'P1'), pl('b', 52.99, 'P2'), line('c', 59.99, [C2]), line('d', 58.99, [C2])], [pick, MIX[0]], '2026-11-30', owners);
    expect(owners).toEqual({ a: ['p'], b: ['p'], c: ['2x100'], d: ['2x100'] });
  });
});

describe('live config (config/bundles.json)', () => {
  const cfg = JSON.parse(readFileSync(new URL('../../../config/bundles.json', import.meta.url)));

  test('every mix collection is in collectionIds (the input query needs it)', () => {
    for (const b of cfg.bundles.filter((x) => x.type === 'mix' && x.collectionId)) expect(cfg.collectionIds).toContain(b.collectionId);
  });

  test('$500 and $1,000 sets charge exactly their price with today\'s component prices', () => {
    // prices read from Shopify on 2026-11-29; compare-at of the bundle products: 629.90 and 1,154.83
    const prices = {
      30737263984675: 57.99, 30744566104099: 39.99, 30746998439971: 81.99, 30747007746083: 40.99, 30757922242595: 58.99,
      32254511775779: 54.99, 32980520501283: 81.99, 40125729832995: 57.99, 40706253914147: 25.0, 40821660057635: 75.99,
      41897436413987: 53.99, 30737899749411: 52.99, 30737904238627: 41.99, 30737908891683: 119.99, 30743242211363: 119.99,
      30754992422947: 78.99, 39495704412195: 109.99, 39843653746723: 36.99, 40171074551843: 24.99, 40610137309219: 54.99,
      40799446401059: 58.99,
    };
    for (const id of ['holiday-500', 'holiday-1000']) {
      const b = cfg.bundles.find((x) => x.id === id);
      const lines = b.components.map((c, i) => line('l' + i, prices[c.variantId.split('/').pop()], [], 1, c.variantId));
      const sum = lines.reduce((s, l) => s + l.cents, 0);
      const r = planBundles(lines, [b]);
      expect(sum - total(r)).toBe(Math.round(Number(b.price) * 100));
    }
  });
});
