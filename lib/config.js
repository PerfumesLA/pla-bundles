// Pure helpers for the PLA Bundles config (discount metafield $app / function-configuration).
// Shared by the app home (extensions/pla-bundles-home), scripts/vars.mjs and the tests. No Shopify APIs here.
//
// Config: { message: 'BUNDLE', collectionIds: [...], bundles: [Bundle] }
// Bundle: { id, name, active?, label?, startsOn?, endsOn?, type: 'mix', price, quantity, collectionId }
//       | { ..., type: 'mix', price, quantity, productIds: [productGid] }        (picked products)
//       | { ..., type: 'fixed', price, product?, components: [{ variantId, quantity }], extras?: [{ variantId, quantity }] }
// active: false = paused (the function skips it). Missing = on, so older configs keep working.
// label: what shoppers see on the cart line (must contain "bundle"; empty = config.message, "BUNDLE").
// startsOn / endsOn: 'YYYY-MM-DD' in the store's timezone, both days included. Empty = no limit.
// extras (fixed sets): free items the storefront block adds with the set, e.g. the $0 Surprise Gift. Not needed for the price.

export const EMPTY = { message: 'BUNDLE', collectionIds: [], bundles: [] };

export function parseConfig(value) {
  if (!value) return { ...EMPTY, bundles: [] };
  const cfg = typeof value === 'string' ? JSON.parse(value) : value;
  return { ...cfg, bundles: Array.isArray(cfg.bundles) ? cfg.bundles : [] };
}

export const isActive = (b) => b.active !== false;
export const cents = (price) => Math.round(Number(price) * 100);
export const money = (c) => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function displayName(b) {
  if (b.name && b.name.trim()) return b.name.trim();
  // "2 x $100", not "2 x $100.00": the editor pre-fills this as the saved name.
  return b.type === 'mix' ? `${b.quantity} x ${money(cents(b.price)).replace(/\.00$/, '')}` : b.id;
}

// What the function reads. collectionIds follows the Mix & Match bundles that are not paused
// (it feeds the function's input query). Scheduled ones are included: nothing re-saves the config on their start day.
export function buildConfig(base, bundles) {
  const collectionIds = [...new Set(bundles.filter((b) => b.type === 'mix' && isActive(b) && b.collectionId).map((b) => b.collectionId))];
  // Prices are stored as "100.00" (typed "100" or "99.9" is normalized; invalid ones are left for validate()).
  const tidy = bundles.map((b) => (/^\d+(\.\d{1,2})?$/.test(String(b.price)) ? { ...b, price: Number(b.price).toFixed(2) } : b));
  return { ...base, message: base.message || 'BUNDLE', collectionIds, bundles: tidy };
}

// Stable id for a new bundle, from its name; never reused.
export function newId(name, bundles) {
  const base = (name || 'bundle').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'bundle';
  const ids = new Set(bundles.map((b) => b.id));
  let id = base;
  for (let n = 2; ids.has(id); n++) id = `${base}-${n}`;
  return id;
}

// Plain-English errors per bundle id. Empty object = OK to save.
export function validate(bundles) {
  const errors = {};
  const add = (b, field, msg) => ((errors[b.id] = errors[b.id] || {})[field] = msg);
  const names = {};
  for (const b of bundles) {
    const key = displayName(b).toLowerCase();
    names[key] = (names[key] || 0) + 1;
  }
  for (const b of bundles) {
    if (names[displayName(b).toLowerCase()] > 1) add(b, 'name', 'Another bundle already has this name.');
    if (b.label && !/bundle/i.test(b.label)) add(b, 'label', 'The cart label must contain the word "Bundle" (the theme uses it to spot bundle items).');
    if (b.label && b.label.length > 60) add(b, 'label', 'Keep the cart label under 60 characters.');
    for (const k of ['startsOn', 'endsOn']) if (b[k] && !/^\d{4}-\d{2}-\d{2}$/.test(b[k])) add(b, k, 'Use a date like 2026-12-31.');
    if (b.startsOn && b.endsOn && b.endsOn < b.startsOn) add(b, 'endsOn', 'The end date is before the start date.');
    if (!(Number(b.price) > 0)) add(b, 'price', 'Price must be more than $0.');
    else if (!/^\d+(\.\d{1,2})?$/.test(String(b.price))) add(b, 'price', 'Use a price like 100 or 99.99.');
    if (b.type === 'mix') {
      if (!b.collectionId && !b.productIds?.length) add(b, 'collection', 'Choose a collection or pick products.');
      if (!(Number.isInteger(b.quantity) && b.quantity >= 2)) add(b, 'quantity', 'Quantity must be a whole number, 2 or more.');
    } else if (b.type === 'fixed') {
      if (!b.components?.length) add(b, 'components', 'Add at least one product.');
      else if (b.components.some((c) => !(Number.isInteger(c.quantity) && c.quantity >= 1))) add(b, 'components', 'Each product needs a quantity of 1 or more.');
      if (b.extras?.some((c) => !(Number.isInteger(c.quantity) && c.quantity >= 1))) add(b, 'extras', 'Each free item needs a quantity of 1 or more.');
    } else add(b, 'type', 'Unknown bundle type.');
  }
  if (new Set(bundles.map((b) => b.id)).size !== bundles.length) errors._ = { id: 'Two bundles share the same id.' };
  return errors;
}

// Price check against normal prices. info: { variants: {gid: {price}}, collections: {gid: {min, max}} } (cents).
// deleted: true marks a product or collection Shopify no longer has. Returns { tone: 'critical' | 'warning', text } or null.
export function priceWarning(b, info) {
  const p = cents(b.price);
  if (!(p > 0)) return null;
  if (b.type === 'fixed') {
    if (!b.components?.length) return null;
    let normal = 0;
    for (const c of b.components) {
      const v = info.variants[c.variantId];
      if (v?.deleted) return { tone: 'critical', text: 'A product in this set was deleted, so the set can never be complete. Edit the set and remove it.' };
      if (!v) return null;
      normal += v.price * c.quantity;
    }
    if (p >= normal) return { tone: 'critical', text: `No saving: these products cost ${money(normal)} at normal price, and the bundle price is ${money(p)}. Shoppers will pay normal price.` };
    return null;
  }
  const col = b.collectionId ? info.collections[b.collectionId] : pickedRange(b, info);
  if (col?.deleted) return { tone: 'critical', text: b.collectionId ? 'This collection was deleted. Edit the bundle and choose another one.' : 'A picked product was deleted. Edit the bundle and remove it.' };
  if (!col || col.max == null || !(b.quantity >= 2)) return null;
  if (p >= col.max * b.quantity) return { tone: 'critical', text: `No saving: ${b.quantity} of the most expensive items cost ${money(col.max * b.quantity)}, and the bundle price is ${money(p)}. Shoppers will pay normal price.` };
  if (p >= col.min * b.quantity) return { tone: 'warning', text: `Some picks get no saving: ${b.quantity} of the cheapest items cost ${money(col.min * b.quantity)}, less than ${money(p)}. Those carts pay normal price.` };
  return null;
}

// Min / max normal price of the picked products (info.picked: {gid: {min, max} | {deleted}}), in the shape of a collection entry.
function pickedRange(b, info) {
  const ps = (b.productIds || []).map((id) => info.picked?.[id]);
  if (ps.some((p) => p?.deleted)) return { deleted: true };
  if (!ps.length || ps.some((p) => !p)) return null;
  return { min: Math.min(...ps.map((p) => p.min)), max: Math.max(...ps.map((p) => p.max)) };
}

// 'active' | 'paused' | 'scheduled' | 'ended'. today = 'YYYY-MM-DD' in the store's timezone.
export function status(b, today) {
  if (!isActive(b)) return 'paused';
  if (b.startsOn && today < b.startsOn) return 'scheduled';
  if (b.endsOn && today > b.endsOn) return 'ended';
  return 'active';
}

// Today's date in a timezone, as 'YYYY-MM-DD' (en-CA formats dates that way).
export function todayIn(timeZone, now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// One line a person reads: "Any 2 for $100.00" / "11 items for $500.00".
export function rule(b) {
  const p = money(cents(b.price));
  if (b.type === 'mix') return `Any ${b.quantity} for ${p}`;
  const n = (b.components || []).reduce((s, c) => s + (c.quantity || 1), 0);
  return `${n} item${n === 1 ? '' : 's'} for ${p}`;
}

export function dates(b) {
  if (!b.startsOn && !b.endsOn) return 'No end date';
  if (!b.endsOn) return `From ${b.startsOn}`;
  if (!b.startsOn) return `Until ${b.endsOn}`;
  return `${b.startsOn} to ${b.endsOn}`;
}

// Copy of a bundle for "Duplicate": new id and name, paused so it never goes live by accident.
export function duplicate(b, bundles) {
  const name = `${displayName(b)} (copy)`;
  return { ...structuredClone(b), id: newId(name, bundles), name, active: false };
}

// What the theme app extension reads (app-data metafield pla_bundles.storefront; Liquid can't read discount metafields).
// handles: { collections: {gid: handle}, products: {gid: handle}, variants: {gid: productHandle} }. Paused bundles are left out.
export function storefront(cfg, handles) {
  const num = (gid) => Number(String(gid).split('/').pop());
  return {
    bundles: cfg.bundles.filter(isActive).map((b) => {
      const base = { id: b.id, name: displayName(b), type: b.type, price: b.price, startsOn: b.startsOn || null, endsOn: b.endsOn || null };
      if (b.type === 'mix') {
        return { ...base, quantity: b.quantity, collection: b.collectionId ? handles.collections[b.collectionId] || null : null,
          products: (b.productIds || []).map((id) => handles.products[id]).filter(Boolean) };
      }
      return { ...base, product: b.product || null,
        components: b.components.map((c) => ({ variant: num(c.variantId), quantity: c.quantity || 1, product: handles.variants[c.variantId] || null })),
        extras: (b.extras || []).map((c) => ({ variant: num(c.variantId), quantity: c.quantity || 1, product: handles.variants[c.variantId] || null })) };
    }),
  };
}
