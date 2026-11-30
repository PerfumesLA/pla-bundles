/**
 * Pure bundle math (no Shopify types), unit-tested in tests/bundles.test.js.
 *
 * lines:   [{ id, variantId, productId?, quantity, cents, collections: [collectionGid] }]
 * bundles: [{ id, type: 'fixed', price, components: [{ variantId, quantity }] }
 *           | { id, type: 'mix', price, quantity, collectionId }        any N from a collection
 *           | { id, type: 'mix', price, quantity, productIds: [gid] }   any N from picked products
 *           | { id, type: 'tiered', tiers: [{ quantity, percentOff }], collectionId | productIds }]  volume discount
 *          fixed and mix take one offer: price (set price), percentOff ("20" = 20% off the group) or amountOff ("30.00" off the group).
 * today:   'YYYY-MM-DD' in the store's timezone (shop.localTime.date); bundles outside startsOn..endsOn are skipped.
 * owners:  optional object, filled with { [lineId]: [bundle ids] } (which bundles took units of that line).
 * returns: { [lineId]: { quantity, cents } }  units of that line inside bundles and the discount on them.
 *
 * Rules (match Fast Bundle's SET price):
 * - bundles with active: false are paused and skipped (missing = active); so are bundles before startsOn or after endsOn (inclusive dates).
 * - fixed bundles first, biggest price first (their components also sit in mix collections);
 *   as many copies as the cart holds complete sets.
 * - mix: groups of `quantity` units from the collection, most expensive units first, so the
 *   leftovers (charged in full) are the cheapest ones. A group only counts if it costs more than the price.
 * - a unit is used by one bundle at most; the mix bundles are tried in every order and the order
 *   with the biggest total saving wins (3 mix bundles = 6 orders).
 * - each group's saving is split over its units by price, in whole cents: every unit gets the floor of its share, then the cents
 *   left go one each to the units with the biggest remainder (ties: first unit), same as Fast Bundle: 19.97 = 6.66 + 6.66 + 6.65.
 *   So every group charges exactly its price and a unit's cut is never negative nor above its price ($0 units get 0).
 * - tiered (volume): every eligible unit left after fixed sets forms one group; the tier with the biggest saving among those
 *   whose quantity the cart reaches applies to all of them (best for the shopper). It joins the Mix & Match order search.
 * - $0 units never fill a Mix & Match slot; bundles with a price <= 0, a bad quantity or no components are skipped (the admin
 *   rejects them; this is defence in depth).
 *
 * src/main.rs is the same algorithm in Rust (the deployed function); tests/parity.test.js checks both give the same output.
 */
const posInt = (n) => Number.isInteger(n) && n >= 1;
const pct = (v) => (cents(v) > 0 && cents(v) <= 10000 ? cents(v) : 0); // basis points: "12.5" -> 1250
const hasOffer = (b) => cents(b.price) > 0 || pct(b.percentOff) > 0 || cents(b.amountOff) > 0;
const valid = (b) =>
  b.type === 'tiered'
    ? Array.isArray(b.tiers) && b.tiers.length > 0 && b.tiers.every((t) => posInt(t.quantity) && pct(t.percentOff) > 0)
    : hasOffer(b) &&
      (b.type === 'mix' ? posInt(b.quantity) : b.type === 'fixed' && Array.isArray(b.components) && b.components.length > 0 && b.components.every((c) => posInt(c.quantity ?? 1)));
// What a group of `total` cents saves: set price, % off (rounded down to the cent) or $ off (at most the group's total).
export function offerSaving(b, total) {
  if (cents(b.price) > 0) return total - cents(b.price);
  if (pct(b.percentOff) > 0) return Math.floor((total * pct(b.percentOff)) / 10000);
  return Math.min(cents(b.amountOff), total);
}

export function isLive(b, today) {
  if (b.active === false) return false;
  if (!today) return true;
  return !(b.startsOn && today < b.startsOn) && !(b.endsOn && today > b.endsOn);
}

const inMix = (b, line) => (b.collectionId ? line.collections.includes(b.collectionId) : !!b.productIds && b.productIds.includes(line.productId));

export function planBundles(lines, allBundles, today, owners) {
  const bundles = allBundles.filter((b) => valid(b) && isLive(b, today));
  // % off / $ off sets have no price: they sort as 0 (after the priced ones, config order), like the Rust Option order.
  const fixed = bundles.filter((b) => b.type === 'fixed').sort((a, b) => (cents(b.price) || 0) - (cents(a.price) || 0));
  const mix = bundles.filter((b) => b.type === 'mix' || b.type === 'tiered'); // pooled bundles: Mix & Match and volume

  // Units only for lines some bundle can use (the function has an instruction cap; a cart with
  // 20 x $0.99 minis must not cost anything).
  const byVariant = {};
  for (const b of fixed) for (const c of b.components) byVariant[c.variantId] = [];
  const picked = new Set(mix.flatMap((b) => (b.collectionId ? [] : b.productIds || [])));
  const units = [];
  for (const l of lines) {
    const inFixed = byVariant[l.variantId];
    if (!inFixed && (l.cents <= 0 || (!l.collections.length && !picked.has(l.productId)))) continue;
    for (let i = 0; i < l.quantity; i++) {
      const u = { line: l, cents: l.cents, used: false };
      units.push(u);
      if (inFixed) inFixed.push(u);
    }
  }

  const result = {};
  // saving <= group total, so floor(saving * c / total) < c and the +1 cents always fit under each unit's price.
  const add = (group, saving, id) => {
    const total = group.reduce((s, u) => s + u.cents, 0);
    const cuts = group.map((u) => Math.floor((saving * u.cents) / total));
    const rest = group.map((u) => (saving * u.cents) % total);
    let left = saving - cuts.reduce((s, c) => s + c, 0);
    const byRest = group.map((u, k) => k).sort((a, b) => rest[b] - rest[a] || a - b);
    for (let i = 0; left > 0; i++, left--) cuts[byRest[i]] += 1;
    group.forEach((u, k) => {
      const cut = cuts[k];
      const r = (result[u.line.id] = result[u.line.id] || { quantity: 0, cents: 0 });
      r.quantity += 1;
      r.cents += cut;
      if (owners) {
        const o = (owners[u.line.id] = owners[u.line.id] || []);
        if (!o.includes(id)) o.push(id);
      }
    });
  };

  for (const b of fixed) {
    const need = {};
    for (const c of b.components) need[c.variantId] = (need[c.variantId] || 0) + (c.quantity || 1);
    const vids = Object.keys(need);
    const free = vids.map((v) => byVariant[v].filter((u) => !u.used));
    const copies = Math.min(...free.map((f, i) => Math.floor(f.length / need[vids[i]])));
    for (let j = 0; j < copies; j++) {
      const group = [];
      free.forEach((f, i) => group.push(...f.slice(j * need[vids[i]], (j + 1) * need[vids[i]])));
      const saving = offerSaving(b, group.reduce((s, u) => s + u.cents, 0));
      if (saving <= 0) break;
      group.forEach((u) => (u.used = true));
      add(group, saving, b.id);
    }
  }

  // Candidates per mix bundle, most expensive first; sorted once, reused by every order.
  const pool = mix.map((b) => units.filter((u) => !u.used && u.cents > 0 && inMix(b, u.line)).sort((x, y) => y.cents - x.cents));
  // The order only matters when a unit sits in two pools; otherwise one pass (QuickJS is slow: 6 orders cost ~3M instructions).
  const seen = new Set();
  const overlap = pool.some((p) => p.some((u) => seen.has(u) || !seen.add(u)));
  const ids = mix.map((b, i) => i);
  let best = { saving: 0, groups: [] };
  // shortcut: more than 6 overlapping Mix & Match bundles try only the config order (7! orders would cost too much).
  for (const order of overlap && mix.length <= 6 ? permutations(ids) : [ids]) {
    const taken = new Set();
    const groups = [];
    let saving = 0;
    for (const i of order) {
      const b = mix[i];
      const free = pool[i].filter((u) => !taken.has(u));
      if (b.type === 'tiered') {
        const total = free.reduce((t, u) => t + u.cents, 0);
        let s = 0;
        for (const t of b.tiers) if (free.length >= t.quantity) s = Math.max(s, Math.floor((total * pct(t.percentOff)) / 10000));
        if (s > 0) {
          free.forEach((u) => taken.add(u));
          groups.push({ group: free, s, id: b.id });
          saving += s;
        }
        continue;
      }
      for (let k = 0; k + b.quantity <= free.length; k += b.quantity) {
        const group = free.slice(k, k + b.quantity);
        const s = offerSaving(b, group.reduce((t, u) => t + u.cents, 0));
        if (s <= 0) break; // sorted: later groups are cheaper still
        group.forEach((u) => taken.add(u));
        groups.push({ group, s, id: b.id });
        saving += s;
      }
    }
    if (saving > best.saving) best = { saving, groups };
  }
  best.groups.forEach(({ group, s, id }) => add(group, s, id));

  return result;
}

function cents(price) {
  return Math.round(Number(price) * 100);
}

function permutations(list) {
  if (list.length <= 1) return [list];
  return list.flatMap((x, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((p) => [x, ...p]));
}
