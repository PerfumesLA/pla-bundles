// Builds the GraphQL variables for scripts/*.graphql from config/bundles.json (backup + documented copy of the live config).
// Usage (from apps/pla-bundles):
//   node scripts/vars.mjs create  <pilotCustomerGid|all> [startsAt ISO] > /tmp/v.json -> discount-create.graphql
//   node scripts/vars.mjs open    <discountGid>    > /tmp/v.json   -> discount-open.graphql (pilot -> every shopper)
//   node scripts/vars.mjs config  <discountGid>    > /tmp/v.json   -> config-set.graphql
//   node scripts/vars.mjs product                  > /tmp/v.json   -> product-components-set.graphql (theme list of the fixed sets)
//   node scripts/vars.mjs check                                    -> only validates config/bundles.json
// Then: scripts/run.sh scripts/<file>.graphql /tmp/v.json   (live store: `shopify app execute` refuses mutations there)
import { readFileSync } from 'fs';
import { validate, buildConfig } from '../lib/config.js';

const cfg = JSON.parse(readFileSync(new URL('../config/bundles.json', import.meta.url)));
const [mode, arg] = process.argv.slice(2);
// Bundle products, read on 2026-11-29 (Admin API).
const PRODUCT_IDS = {
  '500-holiday-collection': 'gid://shopify/Product/7263657656355',
  '1000-holiday-collection': 'gid://shopify/Product/7263657492515',
};

// Same checks and collectionIds sync as the admin UI (lib/config.js).
const fail = (m) => { console.error('config/bundles.json: ' + m); process.exit(1); };
const errors = validate(cfg.bundles);
for (const [id, e] of Object.entries(errors)) fail(`${id}: ${Object.values(e).join(' ')}`);
const fixed = cfg.bundles.filter((b) => b.type === 'fixed');

// What the function reads: no comments or the collection handle label (every byte of the metafield costs instructions at checkout).
const slim = JSON.stringify(buildConfig(cfg, cfg.bundles), (k, v) => (k.startsWith('_') || k === 'collection' ? undefined : v));
const metafield = { namespace: '$app', key: 'function-configuration', type: 'json', value: slim };

let vars;
if (mode === 'create') {
  // Pilot first: only the given customer (Santiago's test account, logged in) gets the discount.
  if (!arg || (arg !== 'all' && !arg.startsWith('gid://shopify/Customer/'))) fail('pass a pilot customer gid (gid://shopify/Customer/...) or "all"');
  vars = {
    discount: {
      title: 'PLA Bundles (BUNDLE)',
      functionHandle: 'pla-bundle-discount',
      startsAt: process.argv[4] || new Date().toISOString(),
      context: arg === 'all' ? { all: 'ALL' } : { customers: { add: [arg] } },
      discountClasses: ['PRODUCT'],
      // Same as Fast Bundle today: combines with nothing. Shopify then keeps the better of
      // (bundle) vs (Top 50 / tier codes / other codes) for the cart.
      combinesWith: { productDiscounts: false, orderDiscounts: false, shippingDiscounts: false },
      metafields: [metafield],
    },
  };
} else if (mode === 'open') {
  if (!arg?.startsWith('gid://shopify/DiscountAutomaticNode/')) fail('pass the discount gid (gid://shopify/DiscountAutomaticNode/...)');
  vars = { id: arg, discount: { context: { all: 'ALL' } } };
} else if (mode === 'config') {
  if (!arg?.startsWith('gid://shopify/DiscountAutomaticNode/')) fail('pass the discount gid (gid://shopify/DiscountAutomaticNode/...)');
  vars = { metafields: [{ ...metafield, ownerId: arg }] };
} else if (mode === 'product') {
  // Product metafield pla.bundle_components (list.variant_reference) feeds theme/snippets/pla-fixed-bundle.liquid.
  vars = {
    metafields: fixed.map((b) => ({
      ownerId: PRODUCT_IDS[b.product] || fail(`${b.id}: unknown product handle ${b.product}`),
      namespace: 'pla',
      key: 'bundle_components',
      type: 'list.variant_reference',
      value: JSON.stringify(b.components.flatMap((c) => Array(c.quantity || 1).fill(c.variantId))),
    })),
  };
} else if (mode === 'check') {
  console.error('config/bundles.json: OK (' + cfg.bundles.length + ' bundles)');
  process.exit(0);
} else {
  fail('mode must be create | open | config | product | check');
}
console.log(JSON.stringify(vars, null, 2));
