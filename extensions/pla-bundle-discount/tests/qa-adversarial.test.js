// Independent QA (30-nov-2026). Adversarial cases. Failing tests here are real defects, left failing on purpose.
import path from 'path';
import { readFileSync } from 'fs';
import { describe, test, expect, beforeAll } from 'vitest';
import { buildFunction, getFunctionInfo, runFunction } from '@shopify/shopify-function-test-helpers';
import { planBundles } from '../src/bundles';
import { cartLinesDiscountsGenerateRun } from '../src/cart_lines_discounts_generate_run';

const C = 'gid://shopify/Collection/473860866083';
const line = (id, cents, quantity = 1, collections = [C]) => ({ id, variantId: 'v-' + id, productId: 'p-' + id, quantity, cents, collections });
const mix = (price, quantity) => [{ id: 'm', type: 'mix', price, quantity, collectionId: C }];

describe('per-line amounts must stay within [0, line price]', () => {
  // A $0 item tagged into a deal collection (e.g. a free gift with the collection tag) is the last unit of the group
  // and receives the rounding residue: -1 cent. A negative fixedAmount makes Shopify reject the whole function output [NV].
  test('$0 unit in a mix group never gets a negative discount', () => {
    const r = planBundles([line('a', 15175, 3), line('gift', 0)], mix('185.77', 4));
    for (const x of Object.values(r)) expect(x.cents).toBeGreaterThanOrEqual(0);
  });
  test('$0 unit never gets a positive discount (more than its price)', () => {
    const r = planBundles([line('a', 3333, 3), line('gift', 0)], mix('50.00', 4));
    expect(r.gift?.cents || 0).toBe(0);
  });
  test('random carts: 0 <= cut <= price on every line', () => {
    let seed = 7;
    const rnd = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
    for (let t = 0; t < 5000; t++) {
      const lines = Array.from({ length: 2 + rnd(4) }, (_, i) => line('l' + i, [0, 1, 99, 3999, 8199][rnd(5)], 1 + rnd(3)));
      const r = planBundles(lines, mix((rnd(20000) / 100 + 0.01).toFixed(2), 2 + rnd(3)));
      for (const l of lines) {
        const x = r[l.id];
        if (x) expect(x.cents >= 0 && x.cents <= l.cents * x.quantity).toBe(true);
      }
    }
  });
});

describe('config the admin should reject (defence in depth in the function)', () => {
  test('mix quantity 0 does not hang', () => {
    const r = planBundles([line('a', 9000)], mix('100.00', 0));
    expect(r).toEqual({});
  });
  test('negative price never discounts more than the items cost', () => {
    const r = planBundles([line('a', 9000), line('b', 9000)], mix('-50.00', 2));
    const total = Object.values(r).reduce((s, x) => s + x.cents, 0);
    expect(total).toBeLessThanOrEqual(18000);
  });
});

describe('instruction budget (11M) on big real-shaped carts', () => {
  let info;
  beforeAll(async () => {
    const dir = path.dirname(__dirname);
    await buildFunction(dir);
    info = await getFunctionInfo(dir);
  }, 240000);

  const cfg = {
    message: 'BUNDLE',
    collectionIds: ['gid://shopify/Collection/472585535523', 'gid://shopify/Collection/472585568291', C],
    bundles: [
      { id: '2x100', type: 'mix', price: '100.00', quantity: 2, collectionId: 'gid://shopify/Collection/472585535523' },
      { id: '3x100', type: 'mix', price: '100.00', quantity: 3, collectionId: 'gid://shopify/Collection/472585568291' },
      { id: '2x150', type: 'mix', price: '150.00', quantity: 2, collectionId: C },
    ],
  };
  // every: each line in all 3 deal collections (forces the 6-order search); default: line i in collection i % 3.
  const cart = (nLines, qty, every = false) => ({
    cart: {
      lines: Array.from({ length: nLines }, (_, i) => ({
        id: 'gid://shopify/CartLine/' + i, quantity: qty,
        cost: { amountPerQuantity: { amount: (39.99 + (i % 7)).toFixed(2) } },
        merchandise: { __typename: 'ProductVariant', id: 'gid://shopify/ProductVariant/' + (1000 + i), product: { id: 'gid://shopify/Product/' + (1000 + i) },
          inCollections: cfg.collectionIds.map((c, k) => ({ collectionId: c, isMember: every || k === i % 3 })) },
      })),
    },
    shop: { localTime: { date: '2026-12-01' } },
    discount: { discountClasses: ['PRODUCT'], metafield: { jsonValue: cfg } },
  });
  // Wholesale-style orders are real at PLA: #6613 had 82 units (12 in 3 x $100), #6536 46 units, #6622 43 units.
  // Fix (30-nov): the function is Rust now. 200 lines is Shopify's line count where the 11M limit stops scaling;
  // real-shaped 200-line carts must stay < 8M (27%+ margin). The 'every' cart (each line in all 3 deals, 6-order search)
  // is the pathological worst case and only has to pass the 11M limit. ~60% of the cost is Shopify's own input reader.
  for (const [n, q, every] of [[40, 1], [60, 1], [40, 3], [1, 100], [80, 1], [30, 5], [20, 10], [200, 1], [200, 5], [200, 3, true], [1, 1000]]) {
    test(`${n} bundle lines x qty ${q}${every ? ' (every line in all 3 deals)' : ''} stays under 11M instructions`, async () => {
      const fixture = { export: 'cart_lines_discounts_generate_run', target: 'cart.lines.discounts.generate.run', input: cart(n, q, every) };
      const t = info.targeting[fixture.target];
      const res = await runFunction(fixture, info.functionRunnerPath, info.wasmPath, t.inputQueryPath, info.schemaPath);
      console.log(`[QA] ${n} lines x ${q}${every ? ' every' : ''}: ${res.metadata?.instructionCount} instructions`, res.error || '');
      expect(res.error).toBeNull();
      expect(res.metadata.instructionCount).toBeLessThan(n >= 200 && !every ? 8_000_000 : 11_000_000);
      // sanity: same result as the pure JS
      expect(res.result.output).toEqual(cartLinesDiscountsGenerateRun(fixture.input));
    }, 60000);
  }

  test('200 lines, every line in a % off Mix & Match, a $ off Mix & Match and a 3-tier volume bundle (6-order search) stays under 11M', async () => {
    const input = cart(200, 3, true);
    input.discount.metafield.jsonValue = { ...cfg, bundles: [
      { id: 'p', type: 'mix', percentOff: '20', quantity: 3, collectionId: cfg.collectionIds[0] },
      { id: 'a', type: 'mix', amountOff: '30.00', quantity: 2, collectionId: cfg.collectionIds[1] },
      { id: 'v', type: 'tiered', collectionId: C, tiers: [{ quantity: 2, percentOff: '10' }, { quantity: 3, percentOff: '15' }, { quantity: 4, percentOff: '20' }] },
    ] };
    const fixture = { export: 'cart_lines_discounts_generate_run', target: 'cart.lines.discounts.generate.run', input };
    const t = info.targeting[fixture.target];
    const res = await runFunction(fixture, info.functionRunnerPath, info.wasmPath, t.inputQueryPath, info.schemaPath);
    console.log(`[QA] offers + volume, 200 lines x 3 every: ${res.metadata?.instructionCount} instructions`, res.error || '');
    expect(res.error).toBeNull();
    expect(res.metadata.instructionCount).toBeLessThan(11_000_000);
    expect(res.result.output).toEqual(cartLinesDiscountsGenerateRun(input));
  }, 60000);

  test('live config (both Holiday sets + 3 Mix & Match): 2 full sets + 160 deal lines x 2 stays under 8M', async () => {
    const live = JSON.parse(readFileSync(new URL('../../../config/bundles.json', import.meta.url)));
    const sets = live.bundles.filter((b) => b.type === 'fixed').flatMap((b) => b.components);
    const input = cart(160, 2);
    input.discount.metafield.jsonValue = live;
    input.shop.localTime.date = '2026-11-30'; // last day of the November bundles (the December ones pick products, not these collections)
    sets.forEach((c, i) => input.cart.lines.push({
      id: 'gid://shopify/CartLine/set' + i, quantity: 2, cost: { amountPerQuantity: { amount: '59.99' } },
      merchandise: { __typename: 'ProductVariant', id: c.variantId, product: { id: 'gid://shopify/Product/set' + i },
        inCollections: live.collectionIds.map((col) => ({ collectionId: col, isMember: false })) },
    }));
    const fixture = { export: 'cart_lines_discounts_generate_run', target: 'cart.lines.discounts.generate.run', input };
    const t = info.targeting[fixture.target];
    const res = await runFunction(fixture, info.functionRunnerPath, info.wasmPath, t.inputQueryPath, info.schemaPath);
    console.log(`[QA] live config, ${input.cart.lines.length} lines: ${res.metadata?.instructionCount} instructions`);
    expect(res.error).toBeNull();
    expect(res.metadata.instructionCount).toBeLessThan(8_000_000);
    expect(res.result.output).toEqual(cartLinesDiscountsGenerateRun(input));
    expect(res.result.output.operations[0].productDiscountsAdd.candidates.length).toBeGreaterThan(60); // 2 sets (29 lines) + 3 x $100 and 2 x $150 lines; 2 x $100 pairs of $40-46 save nothing
  }, 60000);
});
