// Admin GraphQL calls of the app home. `gql(query, variables)` is shopify.query in the admin, a stub in tests.
// Every write goes to the PLA Bundles discount's own metafield ($app / function-configuration) or to the
// app's installation metafield pla_bundles.storefront (what the theme app extension reads). Nothing else.
import { parseConfig, buildConfig, storefront, cents } from '../../../lib/config.js';

export const KEY = 'function-configuration';

const HOME = `#graphql
query PlaBundlesHome {
  shop { ianaTimezone }
  currentAppInstallation { id app { id } metafield(namespace: "pla_bundles", key: "storefront") { updatedAt } }
  discountNodes(first: 50, query: "type:app") {
    nodes {
      id
      metafield(namespace: "$app", key: "function-configuration") { value compareDigest updatedAt }
      discount {
        __typename
        ... on DiscountAutomaticApp {
          title status startsAt endsAt asyncUsageCount
          combinesWith { productDiscounts orderDiscounts shippingDiscounts }
          context { __typename }
          appDiscountType { app { id } }
        }
      }
    }
  }
}`;

async function run(gql, query, variables) {
  const r = await gql(query, { variables });
  if (r?.errors?.length) throw new Error(r.errors.map((e) => e.message).join(' '));
  if (!r?.data) throw new Error('No answer from Shopify. Check your connection and try again.');
  return r.data;
}

function userErrors(list) {
  if (list?.length) throw new Error(list.map((e) => e.message).join(' '));
}

// The app's own automatic discounts. The active one is the "engine" that holds every bundle.
export async function loadHome(gql) {
  const d = await run(gql, HOME);
  const appId = d.currentAppInstallation.app.id;
  const engines = d.discountNodes.nodes
    .filter((n) => n.discount.__typename === 'DiscountAutomaticApp' && n.discount.appDiscountType?.app?.id === appId)
    .map((n) => ({ id: n.id, ...n.discount, metafield: n.metafield }));
  // Prefer the active one, then the newest id.
  engines.sort((a, b) => (a.status === 'ACTIVE') - (b.status === 'ACTIVE') || Number(a.id.split('/').pop()) - Number(b.id.split('/').pop())).reverse();
  const engine = engines[0] || null;
  let cfg = null;
  let loadError = null;
  if (engine) {
    try {
      cfg = parseConfig(engine.metafield?.value);
    } catch (e) {
      loadError = `The saved bundles could not be read (${e.message}). Nothing will be saved; ask Santiago.`;
    }
  }
  // The storefront copy is older than the bundles (changed by a script or agent, or never published): republish it.
  const sfAt = d.currentAppInstallation.metafield?.updatedAt;
  const storefrontStale = !!cfg && !!engine.metafield && (!sfAt || sfAt < engine.metafield.updatedAt);
  return { timezone: d.shop.ianaTimezone, installationId: d.currentAppInstallation.id, engines, engine, cfg, loadError, storefrontStale };
}

const SAVE = `#graphql
mutation PlaBundlesSave($metafields: [MetafieldsSetInput!]!) {
  metafieldsSet(metafields: $metafields) {
    metafields { key compareDigest updatedAt }
    userErrors { field message code }
  }
}`;

const HANDLES = `#graphql
query PlaBundlesHandles($ids: [ID!]!) {
  nodes(ids: $ids) {
    __typename
    ... on Collection { id handle }
    ... on Product { id handle }
    ... on ProductVariant { id product { handle } }
  }
}`;

// Saves the whole bundle list. compareDigest makes Shopify refuse the write if someone else saved in between.
// Then refreshes the storefront copy for the theme blocks (a failure there does not undo the save).
export async function saveBundles(gql, home, bundles) {
  const cfg = buildConfig(home.cfg, bundles);
  const value = JSON.stringify(cfg);
  const d = await run(gql, SAVE, {
    metafields: [{ ownerId: home.engine.id, namespace: '$app', key: KEY, type: 'json', value, compareDigest: home.engine.metafield?.compareDigest ?? null }],
  });
  const errs = d.metafieldsSet.userErrors;
  if (errs?.some((e) => e.code === 'STALE_OBJECT')) {
    throw new Error('Someone else changed the bundles while you were editing (another tab or person). Click Refresh, then make your change again.');
  }
  userErrors(errs);
  const saved = d.metafieldsSet.metafields[0];
  let storefrontError = null;
  try {
    await publishStorefront(gql, home.installationId, cfg);
  } catch (e) {
    storefrontError = e.message;
  }
  return { cfg, metafield: { value, compareDigest: saved.compareDigest, updatedAt: saved.updatedAt }, storefrontError };
}

export async function publishStorefront(gql, installationId, cfg) {
  const ids = new Set();
  for (const b of cfg.bundles) {
    if (b.collectionId) ids.add(b.collectionId);
    for (const p of b.productIds || []) ids.add(p);
    for (const c of [...(b.components || []), ...(b.extras || [])]) ids.add(c.variantId);
  }
  const handles = { collections: {}, products: {}, variants: {} };
  const list = [...ids];
  for (let i = 0; i < list.length; i += 250) {
    const d = await run(gql, HANDLES, { ids: list.slice(i, i + 250) });
    for (const n of d.nodes) {
      if (!n) continue;
      if (n.__typename === 'Collection') handles.collections[n.id] = n.handle;
      else if (n.__typename === 'Product') handles.products[n.id] = n.handle;
      else if (n.__typename === 'ProductVariant') handles.variants[n.id] = n.product.handle;
    }
  }
  const d = await run(gql, SAVE, {
    metafields: [{ ownerId: installationId, namespace: 'pla_bundles', key: 'storefront', type: 'json', value: JSON.stringify(storefront(cfg, handles)) }],
  });
  userErrors(d.metafieldsSet.userErrors);
}

const ACTIVATE = `#graphql
mutation PlaBundlesOn($id: ID!) { discountAutomaticActivate(id: $id) { userErrors { message } } }`;
const DEACTIVATE = `#graphql
mutation PlaBundlesOff($id: ID!) { discountAutomaticDeactivate(id: $id) { userErrors { message } } }`;
const OPEN = `#graphql
mutation PlaBundlesOpen($id: ID!) {
  discountAutomaticAppUpdate(id: $id, automaticAppDiscount: { context: { all: ALL } }) { userErrors { message } }
}`;

export async function setEngine(gql, id, action) {
  const q = { on: [ACTIVATE, 'discountAutomaticActivate'], off: [DEACTIVATE, 'discountAutomaticDeactivate'], open: [OPEN, 'discountAutomaticAppUpdate'] }[action];
  const d = await run(gql, q[0], { id });
  userErrors(d[q[1]].userErrors);
}

// Names, images, handles and normal prices for what's on screen (read_products).
// shortcut: first 100 products per collection / 50 picked products per bundle; PLA's deal collections hold ~10-15.
const INFO = `#graphql
query PlaBundlesInfo($ids: [ID!]!) {
  nodes(ids: $ids) {
    __typename
    ... on Collection {
      id title handle
      productsCount { count }
      products(first: 100) { nodes { id title priceRangeV2 { minVariantPrice { amount } maxVariantPrice { amount } } } }
    }
    ... on Product {
      id title handle
      priceRangeV2 { minVariantPrice { amount } maxVariantPrice { amount } }
      featuredMedia { preview { image { url } } }
    }
    ... on ProductVariant {
      id displayName price
      product { id handle featuredMedia { preview { image { url } } } }
      media(first: 1) { nodes { preview { image { url } } } }
    }
  }
}`;

const PRODUCTS_BY_HANDLE = `#graphql
query PlaBundlesProducts($q: String!) { products(first: 20, query: $q) { nodes { id handle title } } }`;

export async function loadInfo(gql, ids, handles) {
  const out = { variants: {}, collections: {}, picked: {}, products: {} };
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const d = await run(gql, INFO, { ids: chunk });
    d.nodes.forEach((n, k) => {
      const id = chunk[k];
      if (!n) {
        // Shopify no longer knows this id (deleted).
        if (id.includes('/Collection/')) out.collections[id] = { title: 'Deleted collection', items: [], deleted: true };
        else if (id.includes('/Product/')) out.picked[id] = { title: 'Deleted product', deleted: true };
        else out.variants[id] = { name: 'Deleted product', price: null, image: '', deleted: true };
      } else if (n.__typename === 'Collection') {
        const items = n.products.nodes.map((p) => ({ id: p.id, title: p.title, min: cents(p.priceRangeV2.minVariantPrice.amount), max: cents(p.priceRangeV2.maxVariantPrice.amount) }));
        out.collections[id] = {
          title: n.title, handle: n.handle, count: n.productsCount?.count ?? items.length, items,
          min: items.length ? Math.min(...items.map((x) => x.min)) : null,
          max: items.length ? Math.max(...items.map((x) => x.max)) : null,
        };
      } else if (n.__typename === 'Product') {
        out.picked[id] = { title: n.title, handle: n.handle, min: cents(n.priceRangeV2.minVariantPrice.amount), max: cents(n.priceRangeV2.maxVariantPrice.amount), image: n.featuredMedia?.preview?.image?.url || '' };
      } else if (n.__typename === 'ProductVariant') {
        out.variants[id] = {
          name: n.displayName.replace(/ - Default Title$/, ''), price: cents(n.price), handle: n.product.handle, productId: n.product.id,
          image: n.media?.nodes?.[0]?.preview?.image?.url || n.product?.featuredMedia?.preview?.image?.url || '',
        };
      }
    });
  }
  if (handles.length) {
    const d = await run(gql, PRODUCTS_BY_HANDLE, { q: handles.map((h) => `handle:'${h.replace(/'/g, '')}'`).join(' OR ') });
    for (const p of d.products.nodes) out.products[p.handle] = p.title;
  }
  return out;
}

// Every id / handle a list of bundles needs on screen.
export function wanted(bundles) {
  const ids = new Set();
  const handles = new Set();
  for (const b of bundles) {
    if (b.collectionId) ids.add(b.collectionId);
    for (const p of b.productIds || []) ids.add(p);
    for (const c of [...(b.components || []), ...(b.extras || [])]) ids.add(c.variantId);
    if (b.product) handles.add(b.product);
  }
  return { ids: [...ids], handles: [...handles] };
}
