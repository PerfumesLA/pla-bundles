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
query PlaBundlesProducts($q: String!) { products(first: 20, query: $q) { nodes { id handle title tags } } }`;

export async function loadInfo(gql, ids, handles) {
  const out = { variants: {}, collections: {}, picked: {}, products: {}, productTags: {} };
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
    for (const p of d.products.nodes) {
      out.products[p.handle] = p.title;
      out.productTags[p.handle] = p.tags;
    }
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

// ---------- Bundle product for a fixed set (write_products) ----------
// A Shopify product that is the set's page: title, price = what the set costs, a grid image of its items, tags
// "bundle" + "pla-bundle" and no inventory tracking (the theme guard hides its own Add to cart; the set block sells the items).
// Always created as a draft; a person publishes it.

const STAGE = `#graphql
mutation PlaBundlesStage($input: [StagedUploadInput!]!) {
  stagedUploadsCreate(input: $input) { stagedTargets { url resourceUrl parameters { name value } } userErrors { field message } }
}`;
const FIND_PRODUCT = `#graphql
query PlaBundlesFindProduct($q: String!) {
  products(first: 1, query: $q) { nodes { id handle title status tags variants(first: 2) { nodes { id } } media(first: 50) { nodes { id } } } }
}`;
const CREATE_PRODUCT = `#graphql
mutation PlaBundlesCreateProduct($product: ProductCreateInput!, $media: [CreateMediaInput!]) {
  productCreate(product: $product, media: $media) { product { id handle status variants(first: 1) { nodes { id } } } userErrors { field message } }
}`;
const UPDATE_PRODUCT = `#graphql
mutation PlaBundlesUpdateProduct($product: ProductUpdateInput!, $media: [CreateMediaInput!]) {
  productUpdate(product: $product, media: $media) { product { id handle status } userErrors { field message } }
}`;
const SET_VARIANT = `#graphql
mutation PlaBundlesVariant($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) { userErrors { field message } }
}`;
const DETACH_MEDIA = `#graphql
mutation PlaBundlesDetach($files: [FileUpdateInput!]!) { fileUpdate(files: $files) { userErrors { field message } } }`;

// Uploads a Blob to Shopify's staged storage; returns the resourceUrl productCreate / productUpdate take as media.
export async function uploadImage(gql, blob, filename) {
  const d = await run(gql, STAGE, { input: [{ resource: 'IMAGE', filename, mimeType: blob.type || 'image/jpeg', httpMethod: 'POST', fileSize: String(blob.size) }] });
  userErrors(d.stagedUploadsCreate.userErrors);
  const t = d.stagedUploadsCreate.stagedTargets[0];
  const form = new FormData();
  for (const p of t.parameters) form.append(p.name, p.value);
  form.append('file', blob, filename);
  const r = await fetch(t.url, { method: 'POST', body: form });
  if (!r.ok) throw new Error(`The image upload failed (${r.status}). Try again.`);
  return t.resourceUrl;
}

// set: { title, priceCents, handle?, descriptionHtml }. Returns { id, handle, status, created }.
// Only a product the app made (tag "pla-bundle") is ever updated; any other product page is left alone.
export async function saveBundleProduct(gql, set, imageUrl) {
  const media = imageUrl ? [{ originalSource: imageUrl, mediaContentType: 'IMAGE', alt: set.title }] : null;
  const price = (set.priceCents / 100).toFixed(2);
  let existing = null;
  if (set.handle) {
    const d = await run(gql, FIND_PRODUCT, { q: `handle:'${set.handle.replace(/'/g, '')}'` });
    existing = d.products.nodes.find((p) => p.handle === set.handle) || null;
    if (existing && !existing.tags.includes('pla-bundle')) {
      throw new Error(`“${existing.title}” was not made by PLA Bundles, so the app won't change it. Remove it as the bundle product page first to create a new one.`);
    }
  }
  if (!existing) {
    const d = await run(gql, CREATE_PRODUCT, {
      product: { title: set.title, status: 'DRAFT', productType: 'Bundle', tags: ['bundle', 'pla-bundle'], descriptionHtml: set.descriptionHtml },
      media,
    });
    userErrors(d.productCreate.userErrors);
    const p = d.productCreate.product;
    await setVariant(gql, p.id, p.variants.nodes[0].id, price);
    return { id: p.id, handle: p.handle, status: p.status, created: true };
  }
  const d = await run(gql, UPDATE_PRODUCT, { product: { id: existing.id, title: set.title, descriptionHtml: set.descriptionHtml }, media });
  userErrors(d.productUpdate.userErrors);
  await setVariant(gql, existing.id, existing.variants.nodes[0].id, price);
  // The new image replaces the old ones (detached from the product, kept in Files).
  if (media && existing.media.nodes.length) {
    const r = await run(gql, DETACH_MEDIA, { files: existing.media.nodes.map((m) => ({ id: m.id, referencesToRemove: [existing.id] })) });
    userErrors(r.fileUpdate.userErrors);
  }
  return { id: existing.id, handle: existing.handle, status: existing.status, created: false };
}

async function setVariant(gql, productId, variantId, price) {
  const d = await run(gql, SET_VARIANT, { productId, variants: [{ id: variantId, price, inventoryItem: { tracked: false } }] });
  userErrors(d.productVariantsBulkUpdate.userErrors);
}

// ---------- Sales per bundle (read_orders) ----------
// shortcut: at most 1,000 orders (20 pages of 50) per range; Shopify keeps 60 days of orders without read_all_orders.
const ORDERS = (aliases) => `#graphql
query PlaBundlesOrders($q: String!, $after: String) {
  orders(first: 50, after: $after, query: $q, sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id createdAt
      lineItems(first: 100) {
        nodes {
          quantity
          variant { id }
          product { id ${aliases} }
          discountedTotalSet { shopMoney { amount } }
          discountAllocations { allocatedAmountSet { shopMoney { amount } } discountApplication { ... on AutomaticDiscountApplication { title } } }
        }
      }
    }
  }
}`;

export async function loadOrders(gql, cfg, from, toExclusive) {
  const cols = [...new Set((cfg.bundles || []).map((b) => b.collectionId).filter(Boolean))];
  const aliases = cols.map((c, i) => `c${i}: inCollection(id: "${c}")`).join(' ');
  const orders = [];
  let after = null;
  let truncated = false;
  for (let page = 0; page < 20; page++) {
    const d = await run(gql, ORDERS(aliases), { q: `created_at:>='${from}' created_at:<'${toExclusive}'`, after });
    for (const o of d.orders.nodes) {
      orders.push({
        id: o.id,
        createdAt: o.createdAt,
        lines: o.lineItems.nodes.map((l) => ({
          quantity: l.quantity,
          variantId: l.variant?.id || null,
          productId: l.product?.id || null,
          collections: cols.filter((c, i) => l.product?.['c' + i]),
          paid: cents(l.discountedTotalSet.shopMoney.amount),
          allocations: l.discountAllocations.map((a) => ({ title: a.discountApplication?.title || '', cents: cents(a.allocatedAmountSet.shopMoney.amount) })),
        })),
      });
    }
    if (!d.orders.pageInfo.hasNextPage) return { orders, truncated };
    after = d.orders.pageInfo.endCursor;
    truncated = true;
  }
  return { orders, truncated };
}
