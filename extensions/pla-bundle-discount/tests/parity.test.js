// The deployed function is Rust (src/main.rs, src/bundles.rs); src/*.js is the reference the admin preview uses.
// Random carts and configs (incl. $0 items, bad prices/quantities, overlaps, labels, dates, sets) must give the same output.
import path from 'path';
import { describe, test, expect, beforeAll } from 'vitest';
import { buildFunction, getFunctionInfo, runFunction } from '@shopify/shopify-function-test-helpers';
import { cartLinesDiscountsGenerateRun } from '../src/cart_lines_discounts_generate_run';

const COLS = ['gid://shopify/Collection/1', 'gid://shopify/Collection/2', 'gid://shopify/Collection/3'];
const V = (n) => 'gid://shopify/ProductVariant/' + n;
const P = (n) => 'gid://shopify/Product/' + n;

let seed = 42;
const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
const pick = (xs) => xs[rnd(xs.length)];

// offers: also % off, $ off and tiered (volume) bundles, with bad values mixed in.
function randomCase(offers = false) {
  const nVariants = 2 + rnd(10);
  const bundles = [];
  for (let i = 0, n = 1 + rnd(4); i < n; i++) {
    const b = { id: 'm' + i, type: 'mix', price: pick(['100.00', '150.00', '45.50', '0.99', '0', '-50.00', 'abc', 120]), quantity: pick([2, 2, 3, 4, 1, 0, '2', 2.5]) };
    if (rnd(4)) b.collectionId = pick(COLS);
    else b.productIds = Array.from({ length: 1 + rnd(4) }, () => P(rnd(nVariants)));
    if (!rnd(5)) b.label = pick(['Bundle: A', 'Bundle: B']);
    if (!rnd(8)) b.active = false;
    if (!rnd(8)) b.startsOn = '2026-12-02';
    if (!rnd(8)) b.endsOn = '2026-11-30';
    if (offers) offer(b);
    bundles.push(b);
  }
  for (let i = 0, n = offers ? rnd(3) : 0; i < n; i++) {
    const tiers = Array.from({ length: 1 + rnd(3) }, () => ({ quantity: pick([2, 3, 4, 1, 0, '3']), percentOff: pick(['10', '15', '20', '12.5', '100', '0', '150', 'x', 5]) }));
    const b = { id: 't' + i, type: 'tiered', tiers: rnd(8) ? tiers : [] };
    if (rnd(3)) b.collectionId = pick(COLS);
    else b.productIds = Array.from({ length: 1 + rnd(4) }, () => P(rnd(nVariants)));
    if (!rnd(6)) b.label = 'Bundle: volume';
    bundles.push(b);
  }
  for (let i = 0, n = rnd(3); i < n; i++) {
    const components = Array.from({ length: 1 + rnd(3) }, () => ({ variantId: V(rnd(nVariants)), quantity: pick([1, 1, 2, undefined, 0]) }));
    const f = { id: 'f' + i, type: 'fixed', price: pick(['60.00', '150.00', '500.00', '10.00', '0.00']), components, ...(rnd(4) ? {} : { label: 'Bundle: set' }) };
    if (offers) offer(f);
    bundles.push(f);
  }
  const lines = Array.from({ length: 1 + rnd(12) }, (_, i) => {
    const v = rnd(nVariants);
    return {
      id: 'gid://shopify/CartLine/' + i,
      quantity: 1 + rnd(4),
      cost: { amountPerQuantity: { amount: pick(['0.00', '0.01', '0.99', '39.99', '42.99', '58.99', '81.99', '93.99', '119.99']) } },
      merchandise: { __typename: 'ProductVariant', id: V(v), product: { id: P(v) },
        inCollections: COLS.map((c) => ({ collectionId: c, isMember: !rnd(2) })) },
    };
  });
  return {
    cart: { lines },
    shop: { localTime: { date: '2026-12-01' } },
    discount: { discountClasses: ['PRODUCT'], metafield: { jsonValue: { message: pick(['BUNDLE', '', undefined]), collectionIds: COLS, bundles } } },
  };
}

// Replace the set price by % off or $ off half the time (sometimes both or neither, to check the precedence).
function offer(b) {
  const k = rnd(6);
  if (k === 0 || k === 1) { delete b.price; b.percentOff = pick(['20', '10', '33.33', '100', '0', '120', 'x', 15]); }
  if (k === 2 || k === 3) { delete b.price; b.amountOff = pick(['30.00', '5', '0.01', '999.00', '0', '-5', 25]); }
  if (k === 4) { b.percentOff = '50'; b.amountOff = '10.00'; }
}

describe('Rust function = JS reference', () => {
  let info;
  beforeAll(async () => {
    const dir = path.dirname(__dirname);
    await buildFunction(dir);
    info = await getFunctionInfo(dir);
  }, 240000);

  test('300 random carts give the same output, every amount within (0, line price x qty]', async () => {
    const t = info.targeting['cart.lines.discounts.generate.run'];
    let discounted = 0;
    for (let k = 0; k < 300; k++) {
      const input = JSON.parse(JSON.stringify(randomCase())); // drops undefined like the real input
      const res = await runFunction({ export: 'cart_lines_discounts_generate_run', target: 'cart.lines.discounts.generate.run', input },
        info.functionRunnerPath, info.wasmPath, t.inputQueryPath, info.schemaPath);
      expect(res.error, JSON.stringify(input)).toBeNull();
      const want = cartLinesDiscountsGenerateRun(input);
      expect(res.result.output, JSON.stringify(input)).toEqual(want);
      for (const c of want.operations[0]?.productDiscountsAdd.candidates || []) {
        const line = input.cart.lines.find((l) => l.id === c.targets[0].cartLine.id);
        const amount = Math.round(Number(c.value.fixedAmount.amount) * 100);
        expect(amount).toBeGreaterThan(0);
        expect(amount).toBeLessThanOrEqual(Math.round(Number(line.cost.amountPerQuantity.amount) * 100) * c.targets[0].cartLine.quantity);
        discounted++;
      }
    }
    expect(discounted).toBeGreaterThan(100); // the random cases really exercise bundles
  }, 300000);

  test('300 random carts with % off, $ off and tiered bundles give the same output, amounts within (0, line price x qty]', async () => {
    const t = info.targeting['cart.lines.discounts.generate.run'];
    let discounted = 0;
    const kinds = new Set();
    for (let k = 0; k < 300; k++) {
      const input = JSON.parse(JSON.stringify(randomCase(true)));
      const res = await runFunction({ export: 'cart_lines_discounts_generate_run', target: 'cart.lines.discounts.generate.run', input },
        info.functionRunnerPath, info.wasmPath, t.inputQueryPath, info.schemaPath);
      expect(res.error, JSON.stringify(input)).toBeNull();
      const want = cartLinesDiscountsGenerateRun(input);
      expect(res.result.output, JSON.stringify(input)).toEqual(want);
      for (const c of want.operations[0]?.productDiscountsAdd.candidates || []) {
        const line = input.cart.lines.find((l) => l.id === c.targets[0].cartLine.id);
        const amount = Math.round(Number(c.value.fixedAmount.amount) * 100);
        expect(amount).toBeGreaterThan(0);
        expect(amount).toBeLessThanOrEqual(Math.round(Number(line.cost.amountPerQuantity.amount) * 100) * c.targets[0].cartLine.quantity);
        discounted++;
      }
      for (const b of input.discount.metafield.jsonValue.bundles) kinds.add(b.type === 'tiered' ? 'tiered' : b.price ? 'price' : b.percentOff ? 'percent' : b.amountOff ? 'amount' : '-');
    }
    expect(discounted).toBeGreaterThan(100);
    expect([...kinds].sort()).toEqual(expect.arrayContaining(['amount', 'percent', 'price', 'tiered']));
  }, 300000);
});
