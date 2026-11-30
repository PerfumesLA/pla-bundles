// Sales per bundle for the app home (read_orders). Pure: the app home fetches the orders, this groups them.
// Orders keep no bundle id: each discounted line carries only the discount title (the bundle's cart label, else "BUNDLE").
// A line goes to the bundle whose cart label matches its title; else to the first bundle live that day that holds the item
// (fixed sets first, like checkout). Fast Bundle also titles its discount "BUNDLE": while it is on, its lines count too.
// Give bundles their own cart label to tell them apart.
import { todayIn, displayName } from './config.js';

const live = (b, day) => !(b.startsOn && day < b.startsOn) && !(b.endsOn && day > b.endsOn);
const holds = (b, l) =>
  b.type === 'fixed'
    ? [...(b.components || []), ...(b.extras || [])].some((c) => c.variantId === l.variantId)
    : b.collectionId ? l.collections.includes(b.collectionId) : (b.productIds || []).includes(l.productId);

// orders: [{ id, createdAt, lines: [{ quantity, variantId, productId, collections: [gid], paid: cents, allocations: [{ title, cents }] }] }]
// Returns { rows: [{ id, name, orders, units, revenue, savings }], other: same shape for lines no bundle explains }.
export function salesByBundle(orders, cfg, timeZone) {
  const bundles = cfg.bundles || [];
  const titles = new Set([cfg.message || 'BUNDLE', ...bundles.map((b) => b.label).filter(Boolean)]);
  const ordered = [...bundles.filter((b) => b.type === 'fixed'), ...bundles.filter((b) => b.type !== 'fixed')];
  const rows = new Map(bundles.map((b) => [b.id, { id: b.id, name: displayName(b), orders: new Set(), units: 0, revenue: 0, savings: 0 }]));
  const other = { id: '_other', name: 'Other BUNDLE discounts (e.g. Fast Bundle)', orders: new Set(), units: 0, revenue: 0, savings: 0 };
  for (const o of orders) {
    const day = todayIn(timeZone, new Date(o.createdAt));
    for (const l of o.lines) {
      const mine = l.allocations.filter((a) => titles.has(a.title));
      const off = mine.reduce((s, a) => s + a.cents, 0);
      if (!off) continue;
      const byLabel = ordered.find((b) => b.label && mine.some((a) => a.title === b.label) && live(b, day));
      const b = byLabel || ordered.find((x) => live(x, day) && holds(x, l));
      const r = b ? rows.get(b.id) : other;
      r.orders.add(o.id);
      r.units += l.quantity;
      r.revenue += l.paid;
      r.savings += off;
    }
  }
  const out = (r) => ({ ...r, orders: r.orders.size });
  return { rows: [...rows.values()].map(out), other: out(other) };
}

// Next calendar day of 'YYYY-MM-DD' (search end bound: created_at < day after the end date).
export function nextDay(d) {
  const t = new Date(d + 'T12:00:00Z');
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}
