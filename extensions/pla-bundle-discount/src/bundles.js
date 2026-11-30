/**
 * Pure bundle math (no Shopify types), unit-tested in tests/bundles.test.js.
 *
 * lines:   [{ id, variantId, productId?, quantity, cents, collections: [collectionGid] }]
 * bundles: [{ id, type: 'fixed', price, components: [{ variantId, quantity }] }
 *           | { id, type: 'mix', price, quantity, collectionId }        any N from a collection
 *           | { id, type: 'mix', price, quantity, productIds: [gid] }]  any N from picked products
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
 * - each group's saving is split over its units by price; rounded to the cent (same as Fast Bundle: 19.97 = 6.66 + 6.66 + 6.65), the last unit takes the rest,
 *   so every group charges exactly its price.
 */
export function isLive(b, today) {
  if (b.active === false) return false;
  if (!today) return true;
  return !(b.startsOn && today < b.startsOn) && !(b.endsOn && today > b.endsOn);
}

const inMix = (b, line) => (b.collectionId ? line.collections.includes(b.collectionId) : !!b.productIds && b.productIds.includes(line.productId));

export function planBundles(lines, allBundles, today, owners) {
  const bundles = allBundles.filter((b) => isLive(b, today));
  const fixed = bundles.filter((b) => b.type === 'fixed').sort((a, b) => cents(b.price) - cents(a.price));
  const mix = bundles.filter((b) => b.type === 'mix');

  // Units only for lines some bundle can use (the function has an instruction cap; a cart with
  // 20 x $0.99 minis must not cost anything).
  const byVariant = {};
  for (const b of fixed) for (const c of b.components) byVariant[c.variantId] = [];
  const picked = new Set(mix.flatMap((b) => (b.collectionId ? [] : b.productIds || [])));
  const units = [];
  for (const l of lines) {
    const inFixed = byVariant[l.variantId];
    if (!inFixed && !l.collections.length && !picked.has(l.productId)) continue;
    for (let i = 0; i < l.quantity; i++) {
      const u = { line: l, cents: l.cents, used: false };
      units.push(u);
      if (inFixed) inFixed.push(u);
    }
  }

  const result = {};
  const add = (group, saving, id) => {
    const total = group.reduce((s, u) => s + u.cents, 0);
    let given = 0;
    group.forEach((u, k) => {
      const cut = k === group.length - 1 ? saving - given : Math.round((saving * u.cents) / total);
      given += cut;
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
      const saving = group.reduce((s, u) => s + u.cents, 0) - cents(b.price);
      if (saving <= 0) break;
      group.forEach((u) => (u.used = true));
      add(group, saving, b.id);
    }
  }

  // Candidates per mix bundle, most expensive first; sorted once, reused by every order.
  const pool = mix.map((b) => units.filter((u) => !u.used && inMix(b, u.line)).sort((x, y) => y.cents - x.cents));
  // The order only matters when a unit sits in two pools; otherwise one pass (QuickJS is slow: 6 orders cost ~3M instructions).
  const seen = new Set();
  const overlap = pool.some((p) => p.some((u) => seen.has(u) || !seen.add(u)));
  const ids = mix.map((b, i) => i);
  let best = { saving: 0, groups: [] };
  for (const order of overlap ? permutations(ids) : [ids]) {
    const taken = new Set();
    const groups = [];
    let saving = 0;
    for (const i of order) {
      const b = mix[i];
      const free = pool[i].filter((u) => !taken.has(u));
      for (let k = 0; k + b.quantity <= free.length; k += b.quantity) {
        const group = free.slice(k, k + b.quantity);
        const s = group.reduce((t, u) => t + u.cents, 0) - cents(b.price);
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
