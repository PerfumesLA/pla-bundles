// November -> December 2026 switch with the real config/bundles.json, run through the built wasm.
// The function reads shop.localTime.date (store timezone America/Los_Angeles, checked 30-nov with the Admin API),
// so the switch is at local midnight: Nov 30 23:59 PT = 2026-12-01T07:59Z, Dec 1 00:00 PT = 2026-12-01T08:00Z.
import path from 'path';
import { readFileSync } from 'fs';
import { describe, test, expect, beforeAll } from 'vitest';
import { buildFunction, getFunctionInfo, runFunction } from '@shopify/shopify-function-test-helpers';
import { todayIn } from '../../../lib/config.js';
import { cartLinesDiscountsGenerateRun } from '../src/cart_lines_discounts_generate_run';

const cfg = JSON.parse(readFileSync(new URL('../../../config/bundles.json', import.meta.url)));
const NOV_2X100 = 'gid://shopify/Collection/472585535523';
const byId = Object.fromEntries(cfg.bundles.map((b) => [b.id, b]));

let n = 0;
const line = (productId, variantId, amount, collections = []) => ({
  id: 'gid://shopify/CartLine/' + ++n, quantity: 1, cost: { amountPerQuantity: { amount } },
  merchandise: { __typename: 'ProductVariant', id: variantId, product: { id: productId },
    inCollections: cfg.collectionIds.map((c) => ({ collectionId: c, isMember: collections.includes(c) })) },
});
const input = (lines, date) => ({ cart: { lines }, shop: { localTime: { date } }, discount: { discountClasses: ['PRODUCT'], metafield: { jsonValue: cfg } } });
const total = (out) => (out.operations[0]?.productDiscountsAdd.candidates || []).reduce((s, c) => s + Math.round(Number(c.value.fixedAmount.amount) * 100), 0);

// November 2 x $100: two items of the November collection (not on the December list).
const novPair = () => [line('gid://shopify/Product/9001', 'gid://shopify/ProductVariant/9001', '58.99', [NOV_2X100]),
  line('gid://shopify/Product/9002', 'gid://shopify/ProductVariant/9002', '56.99', [NOV_2X100])];
// December-only 2 x $100: Coach Dreams + Jimmy Choo (sheet SKUs 13653, 1126792; not in the November collection).
const decPair = () => [line('gid://shopify/Product/4595387367459', 'gid://shopify/ProductVariant/32254397579299', '58.99'),
  line('gid://shopify/Product/4256402669603', 'gid://shopify/ProductVariant/30733817380899', '61.99')];
// December $500 set: its 9 variants at the Shopify prices read on 30-nov (sum $584.91 per the December sheet review).
const decSet500 = () => byId['dec26-holiday-500'].components.map((c, i) => line('gid://shopify/Product/set' + i, c.variantId, i === 0 ? '584.91' : '0.01'));

describe('PT clock: which store date the function sees', () => {
  test('Nov 30 16:00 PT (00:00 UTC Dec 1) is still Nov 30', () => expect(todayIn('America/Los_Angeles', new Date('2026-12-01T00:00:00Z'))).toBe('2026-11-30'));
  test('Nov 30 23:59 PT is Nov 30', () => expect(todayIn('America/Los_Angeles', new Date('2026-12-01T07:59:00Z'))).toBe('2026-11-30'));
  test('Dec 1 00:00 PT is Dec 1', () => expect(todayIn('America/Los_Angeles', new Date('2026-12-01T08:00:00Z'))).toBe('2026-12-01'));
});

describe('config: November ends Nov 30, December starts Dec 1 (no end)', () => {
  test('dates and ids', () => {
    for (const id of ['holiday-1000', 'holiday-500', '2x100', '3x100', '2x150']) expect([byId[id].startsOn, byId[id].endsOn]).toEqual([undefined, '2026-11-30']);
    for (const id of ['dec26-2x100', 'dec26-3x100', 'dec26-2x150', 'dec26-holiday-500', 'dec26-holiday-1000']) expect([byId[id].startsOn, byId[id].endsOn]).toEqual(['2026-12-01', undefined]);
    for (const id of ['dec26-2x100', 'dec26-3x100', 'dec26-2x150']) expect([byId[id].collectionId, byId[id].productIds.length > 0]).toEqual([undefined, true]);
    for (const id of ['dec26-holiday-500', 'dec26-holiday-1000']) expect(byId[id].extras).toEqual([{ variantId: 'gid://shopify/ProductVariant/44261650923555', quantity: 1 }]);
  });
});

describe('wasm with the real config at the switch', () => {
  let info;
  beforeAll(async () => {
    const dir = path.dirname(__dirname);
    await buildFunction(dir);
    info = await getFunctionInfo(dir);
  }, 240000);
  const run = async (lines, date) => {
    const fixture = { export: 'cart_lines_discounts_generate_run', target: 'cart.lines.discounts.generate.run', input: input(lines, date) };
    const res = await runFunction(fixture, info.functionRunnerPath, info.wasmPath, info.targeting[fixture.target].inputQueryPath, info.schemaPath);
    expect(res.error).toBeNull();
    expect(res.result.output).toEqual(cartLinesDiscountsGenerateRun(fixture.input));
    return res.result.output;
  };
  const NOV30 = todayIn('America/Los_Angeles', new Date('2026-12-01T07:59:00Z'));
  const DEC1 = todayIn('America/Los_Angeles', new Date('2026-12-01T08:00:00Z'));

  test('Nov 30 23:59 PT: November 2 x $100 pair pays $100', async () => expect(total(await run(novPair(), NOV30))).toBe(11598 - 10000));
  test('Nov 30 23:59 PT: December-only pair gets no bundle price', async () => expect(total(await run(decPair(), NOV30))).toBe(0));
  test('Nov 30 23:59 PT: December $500 set gets no bundle price', async () => expect(total(await run(decSet500(), NOV30))).toBe(0));
  test('Dec 1 00:00 PT: November pair pays normal price', async () => expect(total(await run(novPair(), DEC1))).toBe(0));
  test('Dec 1 00:00 PT: December-only pair pays $100', async () => expect(total(await run(decPair(), DEC1))).toBe(12098 - 10000));
  test('Dec 1 00:00 PT: December $500 set pays $500', async () => expect(total(await run(decSet500(), DEC1))).toBe(58491 + 8 * 1 - 50000));
  // shortcut: picked products cost ~56k instructions per line (collections ~30k), so ~195 such lines hit the 11M limit;
  // the biggest real order seen has 36 lines. Upgrade: a HashSet for productIds in src/bundles.rs (needs a deploy).
  test('Dec 1: 160 lines of December picked products + both December sets stay under 11M instructions', async () => {
    const picks = ['dec26-2x100', 'dec26-3x100', 'dec26-2x150'].flatMap((id) => byId[id].productIds);
    const lines = Array.from({ length: 134 }, (_, i) => line(picks[i % picks.length], 'gid://shopify/ProductVariant/x' + i, (39.99 + (i % 40)).toFixed(2)));
    for (const id of ['dec26-holiday-500', 'dec26-holiday-1000']) for (const c of byId[id].components) lines.push(line('gid://shopify/Product/s' + n, c.variantId, '59.99'));
    const fixture = { export: 'cart_lines_discounts_generate_run', target: 'cart.lines.discounts.generate.run', input: input(lines, DEC1) };
    const res = await runFunction(fixture, info.functionRunnerPath, info.wasmPath, info.targeting[fixture.target].inputQueryPath, info.schemaPath);
    console.log(`[DEC] ${lines.length} lines: ${res.metadata?.instructionCount} instructions`);
    expect(res.error).toBeNull();
    expect(res.metadata.instructionCount).toBeLessThan(11_000_000);
    expect(res.result.output).toEqual(cartLinesDiscountsGenerateRun(fixture.input));
  }, 60000);
});
