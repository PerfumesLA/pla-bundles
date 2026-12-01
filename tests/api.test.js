// App home data layer with a fake shopify.query: what gets written, and how a conflicting save is refused.
import { describe, test, expect } from 'vitest';
import { loadHome, saveBundles, loadOrders } from '../extensions/pla-bundles-home/src/api.js';

const APP = 'gid://shopify/App/1';
const engine = (id, status, app = APP, value = '{"message":"BUNDLE","collectionIds":[],"bundles":[]}') => ({
  id, metafield: { value, compareDigest: 'd-' + id, updatedAt: 'x' },
  discount: { __typename: 'DiscountAutomaticApp', title: 'PLA Bundles', status, asyncUsageCount: 0, context: { __typename: 'DiscountBuyerSelectionAll' }, appDiscountType: { app: { id: app } } },
});
const homeData = (nodes) => ({ data: { shop: { ianaTimezone: 'America/Los_Angeles' }, currentAppInstallation: { id: 'gid://shopify/AppInstallation/9', app: { id: APP } }, discountNodes: { nodes } } });

describe('loadHome', () => {
  test('picks the active discount of this app; ignores other apps (Fast Bundle)', async () => {
    const h = await loadHome(async () => homeData([engine('gid://shopify/DiscountAutomaticNode/5', 'ACTIVE', 'gid://shopify/App/2'), engine('gid://shopify/DiscountAutomaticNode/3', 'EXPIRED'), engine('gid://shopify/DiscountAutomaticNode/2', 'ACTIVE')]));
    expect(h.engine.id).toBe('gid://shopify/DiscountAutomaticNode/2');
    expect(h.engines).toHaveLength(2);
    expect(h.cfg.bundles).toEqual([]);
  });

  test('broken JSON: loads with an error and no config (nothing can be saved)', async () => {
    const h = await loadHome(async () => homeData([engine('gid://shopify/DiscountAutomaticNode/2', 'ACTIVE', APP, '{oops')]));
    expect(h.cfg).toBeNull();
    expect(h.loadError).toMatch(/could not be read/);
  });
});

describe('saveBundles', () => {
  const home = { engine: { id: 'gid://shopify/DiscountAutomaticNode/2', metafield: { compareDigest: 'abc' } }, installationId: 'gid://shopify/AppInstallation/9', cfg: { message: 'BUNDLE', collectionIds: [], bundles: [] } };
  const b = { id: 'duo', name: 'Duo', type: 'mix', price: '100', quantity: 2, collectionId: 'gid://shopify/Collection/1' };

  test('writes the discount metafield with compareDigest, then the storefront copy with handles', async () => {
    const calls = [];
    const gql = async (q, { variables }) => {
      calls.push(variables);
      if (q.includes('nodes(ids')) return { data: { nodes: [{ __typename: 'Collection', id: 'gid://shopify/Collection/1', handle: 'duo-deals' }] } };
      return { data: { metafieldsSet: { metafields: [{ key: 'k', compareDigest: 'new', updatedAt: 'now' }], userErrors: [] } } };
    };
    const r = await saveBundles(gql, home, [b]);
    expect(calls[0].metafields[0]).toMatchObject({ ownerId: home.engine.id, namespace: '$app', key: 'function-configuration', compareDigest: 'abc' });
    expect(JSON.parse(calls[0].metafields[0].value)).toMatchObject({ collectionIds: ['gid://shopify/Collection/1'], bundles: [{ price: '100.00' }] });
    const sf = calls[2].metafields[0];
    expect(sf).toMatchObject({ ownerId: home.installationId, namespace: 'pla_bundles', key: 'storefront' });
    expect(JSON.parse(sf.value).bundles[0]).toMatchObject({ id: 'duo', collection: 'duo-deals' });
    expect(r.metafield.compareDigest).toBe('new');
    expect(r.storefrontError).toBeNull();
  });

  test('someone saved in between: plain-English refusal, storefront untouched', async () => {
    let n = 0;
    const gql = async () => (n++, { data: { metafieldsSet: { metafields: [], userErrors: [{ code: 'STALE_OBJECT', message: 'stale' }] } } });
    await expect(saveBundles(gql, home, [b])).rejects.toThrow(/Someone else changed the bundles/);
    expect(n).toBe(1);
  });
});

import { gridLayout } from '../extensions/pla-bundles-home/src/image.js';
describe('bundle product image grid', () => {
  test('9 items: 3 x 3 inside the 1200 px square, no overlap', () => {
    const g = gridLayout(9);
    expect(g).toHaveLength(9);
    for (const c of g) expect(c.x >= 0 && c.y >= 0 && c.x + c.cell <= 1200 && c.y + c.cell <= 1200).toBe(true);
    expect(g[1].x - g[0].x).toBeGreaterThanOrEqual(g[0].cell);
  });
  test('17 items: 5 columns, the last row (2 items) is centred', () => {
    const g = gridLayout(17);
    const last = g.slice(15);
    const mid = (last[0].x + last[1].x + last[1].cell) / 2;
    expect(Math.abs(mid - 600)).toBeLessThanOrEqual(1);
  });
});

describe('loadOrders', () => {
  test('paid = original line total minus every discount on the line (Shopify leaves function discounts out of discountedTotal)', async () => {
    const money = (amount) => ({ shopMoney: { amount } });
    const order = { id: 'o1', createdAt: '2026-12-01T12:51:08Z', lineItems: { nodes: [{ quantity: 3, variant: { id: 'V' }, product: { id: 'P' }, originalTotalSet: money('119.97'),
      discountAllocations: [{ allocatedAmountSet: money('19.97'), discountApplication: { title: 'BUNDLE' } }] }] } };
    const r = await loadOrders(async () => ({ data: { orders: { pageInfo: { hasNextPage: false }, nodes: [order] } } }), { bundles: [] }, '2026-12-01', '2026-12-02');
    expect(r.orders[0].lines[0].paid).toBe(10000);
    expect(r.orders[0].lines[0].allocations).toEqual([{ title: 'BUNDLE', cents: 1997 }]);
  });
});

test('loadOrders: several pages are not "truncated"; only a 21st page would be', async () => {
  const page = (next) => ({ data: { orders: { pageInfo: { hasNextPage: next, endCursor: 'c' }, nodes: [] } } });
  let n = 0;
  expect((await loadOrders(async () => page(++n < 3), { bundles: [] }, 'a', 'b')).truncated).toBe(false);
  expect((await loadOrders(async () => page(true), { bundles: [] }, 'a', 'b')).truncated).toBe(true);
});
