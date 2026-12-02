// Pure helpers for the PLA Bundles config (discount metafield $app / function-configuration).
// Shared by the app home (extensions/pla-bundles-home), scripts/vars.mjs and the tests. No Shopify APIs here.
//
// Config: { message: 'BUNDLE', collectionIds: [...], bundles: [Bundle] }
// Bundle: { id, name, active?, label?, startsOn?, endsOn?, type: 'mix', price, quantity, collectionId }
//       | { ..., type: 'mix', price, quantity, productIds: [productGid] }        (picked products)
//       | { ..., type: 'fixed', price, product?, components: [{ variantId, quantity }], extras?: [{ variantId, quantity }] }
//       | { ..., type: 'tiered', tiers: [{ quantity, percentOff }], collectionId | productIds }   volume: buy 2 for 10% off, 3 for 15%...
// Offer of mix and fixed bundles: exactly one of price (set price), percentOff ("20" = 20% off) or amountOff ("30.00" off each bundle).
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
  return b.type === 'mix' && b.price ? `${b.quantity} x ${money(cents(b.price)).replace(/\.00$/, '')}` : b.id;
}

// 'price' | 'percent' | 'amount': which offer a mix / fixed bundle uses (the first one set, same precedence as the function).
export function offerKind(b) {
  if (b.price !== undefined && b.price !== '') return 'price';
  if (b.percentOff !== undefined && b.percentOff !== '') return 'percent';
  if (b.amountOff !== undefined && b.amountOff !== '') return 'amount';
  // None filled in yet: the app's Offer choice leaves the chosen field as '' (others undefined).
  if (b.percentOff !== undefined) return 'percent';
  if (b.amountOff !== undefined) return 'amount';
  return 'price';
}
const pctText = (v) => `${Number(v)}%`;
const pooled = (b) => b.type === 'mix' || b.type === 'tiered';

// What the function reads. collectionIds follows the Mix & Match bundles that are not paused
// (it feeds the function's input query). Scheduled ones are included: nothing re-saves the config on their start day.
export function buildConfig(base, bundles) {
  const collectionIds = [...new Set(bundles.filter((b) => pooled(b) && isActive(b) && b.collectionId).map((b) => b.collectionId))];
  // Prices are stored as "100.00" (typed "100" or "99.9" is normalized; invalid ones are left for validate()).
  const money2 = (v) => (/^\d+(\.\d{1,2})?$/.test(String(v)) ? Number(v).toFixed(2) : v);
  const tidy = bundles.map((b) => {
    const t = { ...b };
    for (const k of ['price', 'amountOff']) if (t[k] !== undefined) t[k] = money2(t[k]);
    return t;
  });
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
    if (b.type !== 'tiered') {
      const set = ['price', 'percentOff', 'amountOff'].filter((k) => b[k] !== undefined && b[k] !== '');
      if (set.length > 1) add(b, 'price', 'Use one offer only: a bundle price, a % off or a $ off.');
      const k = set[0] || 'price';
      const v = b[k];
      if (k === 'percentOff') {
        if (!/^\d+(\.\d{1,2})?$/.test(String(v)) || !(Number(v) > 0 && Number(v) <= 100)) add(b, 'price', 'The % off must be a number above 0 and up to 100, e.g. 20.');
      } else if (!(Number(v) > 0)) add(b, 'price', k === 'price' ? 'Price must be more than $0.' : 'The $ off must be more than $0.');
      else if (!/^\d+(\.\d{1,2})?$/.test(String(v))) add(b, 'price', k === 'price' ? 'Use a price like 100 or 99.99.' : 'Use an amount like 30 or 29.99.');
    }
    if (b.type === 'mix' || b.type === 'tiered') {
      if (!b.collectionId && !b.productIds?.length) add(b, 'collection', 'Choose a collection or pick products.');
    }
    if (b.type === 'tiered') {
      const tiers = b.tiers || [];
      if (!tiers.length) add(b, 'tiers', 'Add at least one tier, e.g. buy 2, 10% off.');
      else if (tiers.some((t) => !(Number.isInteger(t.quantity) && t.quantity >= 2))) add(b, 'tiers', 'Each tier needs a number of items, 2 or more.');
      else if (tiers.some((t) => !/^\d+(\.\d{1,2})?$/.test(String(t.percentOff)) || !(Number(t.percentOff) > 0 && Number(t.percentOff) <= 100))) add(b, 'tiers', 'Each tier needs a % off above 0 and up to 100, e.g. 10.');
      else if (new Set(tiers.map((t) => t.quantity)).size !== tiers.length) add(b, 'tiers', 'Two tiers have the same number of items.');
    } else if (b.type === 'mix') {
      if (!(Number.isInteger(b.quantity) && b.quantity >= 2)) add(b, 'quantity', 'Quantity must be a whole number, 2 or more.');
    } else if (b.type === 'fixed') {
      if (!b.components?.length) add(b, 'components', 'Add at least one product.');
      else if (b.components.some((c) => !(Number.isInteger(c.quantity) && c.quantity >= 1))) add(b, 'components', 'Each product needs a quantity of 1 or more.');
      if (b.extras?.some((c) => !(Number.isInteger(c.quantity) && c.quantity >= 1))) add(b, 'extras', 'Each free item needs a quantity of 1 or more.');
      // The storefront set block reads each product with Liquid's all_products, which allows 20 products per page.
      else if ((b.components?.length || 0) + (b.extras?.length || 0) > 20) add(b, 'components', 'A set can have at most 20 different products (free gifts included), or the store page cannot show it.');
    } else add(b, 'type', 'Unknown bundle type.');
  }
  if (new Set(bundles.map((b) => b.id)).size !== bundles.length) errors._ = { id: 'Two bundles share the same id.' };
  return errors;
}

// Price check against normal prices. info: { variants: {gid: {price}}, collections: {gid: {min, max}} } (cents).
// deleted: true marks a product or collection Shopify no longer has. Returns { tone: 'critical' | 'warning', text } or null.
export function priceWarning(b, info) {
  if (b.type === 'tiered' || offerKind(b) === 'percent') return null; // a % off always saves
  const kind = offerKind(b);
  const p = cents(kind === 'price' ? b.price : b.amountOff);
  if (!(p > 0)) return null;
  if (kind === 'amount') {
    // $ off: warn when it is more than the cheapest bundle costs (that bundle would be free).
    const low = b.type === 'fixed'
      ? (b.components || []).reduce((s, c) => (s == null || info.variants[c.variantId]?.price == null ? null : s + info.variants[c.variantId].price * c.quantity), 0)
      : (() => { const col = b.collectionId ? info.collections[b.collectionId] : pickedRange(b, info); return col?.min == null || !(b.quantity >= 2) ? null : col.min * b.quantity; })();
    if (low != null && p >= low) return { tone: 'warning', text: `The $ off (${money(p)}) is as much as the cheapest bundle costs (${money(low)}): that bundle would be free.` };
    return null;
  }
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
  if (b.type === 'tiered') {
    return [...(b.tiers || [])].sort((x, y) => x.quantity - y.quantity).map((t, i, all) => `Buy ${t.quantity}${i === all.length - 1 ? '+' : ''}: ${pctText(t.percentOff)} off`).join(' · ');
  }
  const kind = offerKind(b);
  const off = kind === 'percent' ? `${pctText(b.percentOff)} off` : kind === 'amount' ? `${money(cents(b.amountOff))} off` : null;
  if (b.type === 'mix') return off ? `Any ${b.quantity}, ${off}` : `Any ${b.quantity} for ${money(cents(b.price))}`;
  const n = (b.components || []).reduce((s, c) => s + (c.quantity || 1), 0);
  return off ? `${n} item${n === 1 ? '' : 's'}, ${off}` : `${n} item${n === 1 ? '' : 's'} for ${money(cents(b.price))}`;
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
      // offer / value / rule: the picker block prices % off and $ off groups too; rule is the English line for other offers.
      const kind = b.type === 'tiered' ? 'tiered' : offerKind(b);
      const base = { id: b.id, name: displayName(b), type: b.type, price: b.price || null, offer: kind,
        value: kind === 'percent' ? b.percentOff : kind === 'amount' ? b.amountOff : null, rule: rule(b), startsOn: b.startsOn || null, endsOn: b.endsOn || null };
      if (b.type === 'tiered') {
        return { ...base, tiers: b.tiers, collection: b.collectionId ? handles.collections[b.collectionId] || null : null,
          products: (b.productIds || []).map((id) => handles.products[id]).filter(Boolean) };
      }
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
