// Tests for the config helpers behind the admin UI and scripts/vars.mjs.
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'fs';
import { EMPTY, parseConfig, buildConfig, validate, priceWarning, displayName, newId, status, todayIn, rule, dates, duplicate, storefront, offerKind } from '../lib/config.js';

const file = JSON.parse(readFileSync(new URL('../config/bundles.json', import.meta.url)));
const mix = (o = {}) => ({ id: 'm', type: 'mix', price: '100.00', quantity: 2, collectionId: 'gid://shopify/Collection/1', ...o });
const set = (o = {}) => ({ id: 's', type: 'fixed', price: '50.00', components: [{ variantId: 'v1', quantity: 1 }, { variantId: 'v2', quantity: 2 }], ...o });

describe('live config round trip', () => {
  test('the live bundles (November + scheduled December) load and save unchanged (same JSON the function reads)', () => {
    const cfg = parseConfig(JSON.stringify(file));
    expect(cfg.bundles.map((b) => b.id)).toEqual(['holiday-1000', 'holiday-500', '2x100', '3x100', '2x150',
      'dec26-2x100', 'dec26-3x100', 'dec26-2x150', 'dec26-holiday-1000', 'dec26-holiday-500']);
    const out = buildConfig(cfg, cfg.bundles);
    expect(out.collectionIds).toEqual(file.collectionIds);
    expect(out.bundles).toEqual(file.bundles);
    expect(out.message).toBe('BUNDLE');
    expect(validate(out.bundles)).toEqual({});
  });

  test('a config saved before names existed shows readable names', () => {
    const old = file.bundles.map(({ name, ...b }) => b);
    expect(old.map(displayName)).toEqual(['holiday-1000', 'holiday-500', '2 x $100', '3 x $100', '2 x $150',
      '2 x $100', '3 x $100', '2 x $150', 'dec26-holiday-1000', 'dec26-holiday-500']);
    expect(displayName({ type: 'mix', quantity: 2, price: '99.50' })).toBe('2 x $99.50');
  });

  test('empty or missing metafield gives an empty config; broken JSON throws (UI then refuses to save)', () => {
    expect(parseConfig(undefined)).toEqual({ message: 'BUNDLE', collectionIds: [], bundles: [] });
    expect(() => parseConfig('{oops')).toThrow();
  });
});

describe('collectionIds sync', () => {
  test('follows active mix bundles only, without duplicates', () => {
    const b = [mix({ id: 'a' }), mix({ id: 'b', quantity: 3 }), mix({ id: 'c', collectionId: 'gid://shopify/Collection/2', active: false }), set()];
    expect(buildConfig({ message: 'BUNDLE', collectionIds: ['stale'] }, b).collectionIds).toEqual(['gid://shopify/Collection/1']);
  });

  test('prices are normalized to two decimals', () => {
    expect(buildConfig({}, [mix({ price: '99.9' }), mix({ id: 'x', price: '100' })]).bundles.map((b) => b.price)).toEqual(['99.90', '100.00']);
  });

  test('keeps other top-level keys', () => {
    expect(buildConfig({ message: 'BUNDLE', extra: 1 }, []).extra).toBe(1);
  });
});

describe('validate', () => {
  test('valid bundles: no errors', () => {
    expect(validate([mix(), set()])).toEqual({});
  });

  test('price must be > 0 and look like money', () => {
    expect(validate([mix({ price: '0' })]).m.price).toBe('Price must be more than $0.');
    expect(validate([mix({ price: '' })]).m.price).toBe('Price must be more than $0.');
    expect(validate([mix({ price: '10.999' })]).m.price).toMatch(/like 100/);
  });

  test('mix needs a collection and a whole quantity of 2 or more', () => {
    const e = validate([mix({ collectionId: '', quantity: 1 })]).m;
    expect(e.collection).toBe('Choose a collection or pick products.');
    expect(e.quantity).toMatch(/2 or more/);
    expect(validate([mix({ quantity: 2.5 })]).m.quantity).toMatch(/whole number/);
    expect(validate([mix({ quantity: NaN })]).m.quantity).toMatch(/whole number/);
  });

  test('fixed set needs products, each with quantity >= 1', () => {
    expect(validate([set({ components: [] })]).s.components).toBe('Add at least one product.');
    expect(validate([set({ components: [{ variantId: 'v1', quantity: 0 }] })]).s.components).toMatch(/quantity of 1/);
  });

  test('names are unique (case-insensitive, including default names)', () => {
    const e = validate([mix({ id: 'a', name: 'Duo' }), mix({ id: 'b', name: 'duo ' })]);
    expect(e.a.name).toMatch(/already has this name/);
    expect(e.b.name).toMatch(/already has this name/);
    expect(validate([mix({ id: 'a' }), mix({ id: 'b' })]).a.name).toMatch(/already/); // both "2 x $100.00"
  });

  test('duplicate ids are caught', () => {
    expect(validate([mix({ name: 'A' }), mix({ name: 'B' })])._.id).toMatch(/same id/);
  });
});

describe('price warning against normal prices', () => {
  const info = {
    variants: { v1: { price: 2000 }, v2: { price: 1500 }, gone: { deleted: true } },
    collections: { 'gid://shopify/Collection/1': { min: 3000, max: 6000 }, 'gid://shopify/Collection/9': { deleted: true } },
  };

  test('fixed: equal or higher than normal (20 + 2 x 15 = 50) = no saving (critical)', () => {
    expect(priceWarning(set({ price: '50.00' }), info)?.tone).toBe('critical');
    expect(priceWarning(set({ price: '49.99' }), info)).toBeNull();
  });

  test('fixed: unknown prices -> no warning; deleted product -> critical', () => {
    expect(priceWarning(set({ components: [{ variantId: 'x', quantity: 1 }] }), info)).toBeNull();
    expect(priceWarning(set({ components: [{ variantId: 'gone', quantity: 1 }] }), info).text).toMatch(/deleted/);
  });

  test('mix: critical when even the most expensive N are cheaper, warning when the cheapest N are', () => {
    expect(priceWarning(mix({ price: '120.00' }), info).tone).toBe('critical'); // 2 x 60 = 120
    expect(priceWarning(mix({ price: '60.00' }), info).tone).toBe('warning'); // 2 x 30 = 60
    expect(priceWarning(mix({ price: '59.99' }), info)).toBeNull();
    expect(priceWarning(mix({ collectionId: 'gid://shopify/Collection/9' }), info).text).toMatch(/deleted/);
  });
});

test('newId: readable and never reused', () => {
  expect(newId('4 x $100', [])).toBe('4-x-100');
  expect(newId('4 x $100', [{ id: '4-x-100' }])).toBe('4-x-100-2');
  expect(newId('', [])).toBe('bundle');
});

describe('app home helpers (30-nov)', () => {
  test('cart label must contain "bundle"; dates must be valid and in order', () => {
    expect(validate([mix({ label: 'Bundle: 2 for $100' })])).toEqual({});
    expect(validate([mix({ label: '2 for $100' })]).m.label).toMatch(/Bundle/);
    expect(validate([mix({ startsOn: '12/01/2026' })]).m.startsOn).toMatch(/2026-12-31/);
    expect(validate([mix({ startsOn: '2026-12-10', endsOn: '2026-12-01' })]).m.endsOn).toMatch(/before/);
  });

  test('Mix & Match from picked products: valid without a collection; price warning uses their range', () => {
    const picked = mix({ collectionId: undefined, productIds: ['p1', 'p2'] });
    expect(validate([picked])).toEqual({});
    expect(validate([mix({ collectionId: '' })]).m.collection).toMatch(/collection or pick products/);
    const info = { variants: {}, collections: {}, picked: { p1: { min: 4000, max: 4000 }, p2: { min: 5500, max: 6000 } } };
    expect(priceWarning({ ...picked, price: '120.00' }, info).tone).toBe('critical');
    expect(priceWarning({ ...picked, price: '80.00' }, info).tone).toBe('warning');
    expect(priceWarning({ ...picked, price: '79.99' }, info)).toBeNull();
  });

  test('status from paused flag and dates', () => {
    const t = '2026-12-05';
    expect(status(mix(), t)).toBe('active');
    expect(status(mix({ active: false, startsOn: '2026-12-01' }), t)).toBe('paused');
    expect(status(mix({ startsOn: '2026-12-06' }), t)).toBe('scheduled');
    expect(status(mix({ endsOn: '2026-12-04' }), t)).toBe('ended');
    expect(status(mix({ startsOn: t, endsOn: t }), t)).toBe('active');
  });

  test('todayIn uses the store timezone, not the computer one', () => {
    const now = new Date('2026-12-01T05:00:00Z'); // 21:00 on Nov 30 in Los Angeles
    expect(todayIn('America/Los_Angeles', now)).toBe('2026-11-30');
    expect(todayIn('UTC', now)).toBe('2026-12-01');
  });

  test('scheduled mix bundles keep their collection in collectionIds (nothing re-saves on the start day)', () => {
    expect(buildConfig({}, [mix({ startsOn: '2099-01-01' })]).collectionIds).toEqual(['gid://shopify/Collection/1']);
  });

  test('rule, dates and duplicate', () => {
    expect(rule(mix())).toBe('Any 2 for $100.00');
    expect(rule(set())).toBe('3 items for $50.00');
    expect(dates(mix({ startsOn: '2026-12-01' }))).toBe('From 2026-12-01');
    const d = duplicate(mix({ name: 'Duo' }), [mix()]);
    expect(d).toMatchObject({ name: 'Duo (copy)', active: false, collectionId: 'gid://shopify/Collection/1' });
    expect(d.id).not.toBe('m');
  });

  test('storefront mirror: paused left out, handles resolved, variant ids numeric', () => {
    const cfg = { bundles: [mix({ name: 'Duo' }), mix({ id: 'off', name: 'Off', active: false }), set({ name: 'Set', product: 'the-set', components: [{ variantId: 'gid://shopify/ProductVariant/7', quantity: 2 }] })] };
    const sf = storefront(cfg, { collections: { 'gid://shopify/Collection/1': 'duo-deals' }, products: {}, variants: { 'gid://shopify/ProductVariant/7': 'perfume-a' } });
    expect(sf.bundles.map((b) => b.id)).toEqual(['m', 's']);
    expect(sf.bundles[0]).toMatchObject({ collection: 'duo-deals', quantity: 2, price: '100.00' });
    expect(sf.bundles[1].components).toEqual([{ variant: 7, quantity: 2, product: 'perfume-a' }]);
  });


  test('fixed set free gift (extras): validated, mirrored for the storefront, never part of the price', () => {
    const gift = { variantId: 'gid://shopify/ProductVariant/44261650923555', quantity: 1 };
    expect(validate([set({ extras: [gift] })])).toEqual({});
    expect(validate([set({ extras: [{ ...gift, quantity: 0 }] })]).s.extras).toMatch(/free item/);
    const sf = storefront({ bundles: [set({ extras: [gift] })] }, { collections: {}, products: {}, variants: { [gift.variantId]: 'surprise-gift' } });
    expect(sf.bundles[0].extras).toEqual([{ variant: 44261650923555, quantity: 1, product: 'surprise-gift' }]);
  });
});

describe('offers and volume tiers (feature 2 and 3)', () => {
  const V = { id: 'v', type: 'tiered', collectionId: 'gid://shopify/Collection/1', tiers: [{ quantity: 2, percentOff: '10' }, { quantity: 3, percentOff: '15' }, { quantity: 4, percentOff: '20' }] };
  test('% off and $ off are valid offers; only one offer at a time; plain-English errors', () => {
    expect(validate([mix({ price: undefined, percentOff: '20' })])).toEqual({});
    expect(validate([mix({ price: undefined, amountOff: '30' })])).toEqual({});
    expect(validate([mix({ percentOff: '20' })]).m.price).toMatch(/one offer only/);
    expect(validate([mix({ price: undefined, percentOff: '120' })]).m.price).toMatch(/up to 100/);
    expect(validate([mix({ price: undefined, amountOff: '0' })]).m.price).toMatch(/\$ off must be more than \$0/);
  });
  test('tiered needs items and valid tiers', () => {
    expect(validate([V])).toEqual({});
    expect(validate([{ ...V, tiers: [] }]).v.tiers).toMatch(/at least one tier/);
    expect(validate([{ ...V, tiers: [{ quantity: 1, percentOff: '10' }] }]).v.tiers).toMatch(/2 or more/);
    expect(validate([{ ...V, tiers: [{ quantity: 2, percentOff: '10' }, { quantity: 2, percentOff: '20' }] }]).v.tiers).toMatch(/same number/);
    expect(validate([{ ...V, collectionId: undefined }]).v.collection).toMatch(/Choose a collection/);
  });
  test('rule lines and collectionIds', () => {
    expect(rule(V)).toBe('Buy 2: 10% off · Buy 3: 15% off · Buy 4+: 20% off');
    expect(rule(mix({ price: undefined, percentOff: '20', quantity: 3 }))).toBe('Any 3, 20% off');
    // The Offer choice in the app sets the chosen field to '' before anything is typed.
    expect(offerKind({ price: undefined, percentOff: '' })).toBe('percent');
    expect(offerKind({ amountOff: '' })).toBe('amount');
    expect(offerKind({ price: '' })).toBe('price');
    expect(rule(mix({ price: undefined, amountOff: '30' }))).toBe('Any 2, $30.00 off');
    expect(buildConfig(EMPTY, [V]).collectionIds).toEqual(['gid://shopify/Collection/1']);
    expect(buildConfig(EMPTY, [mix({ price: undefined, amountOff: '30' })]).bundles[0].amountOff).toBe('30.00');
  });
  test('$ off as big as the cheapest bundle warns; % off never does', () => {
    const info = { variants: {}, collections: { 'gid://shopify/Collection/1': { min: 1000, max: 5000 } } };
    expect(priceWarning(mix({ price: undefined, amountOff: '25' }), info).text).toMatch(/would be free/);
    expect(priceWarning(mix({ price: undefined, amountOff: '5' }), info)).toBeNull();
    expect(priceWarning(mix({ price: undefined, percentOff: '50' }), info)).toBeNull();
  });
});

test('validate: a set can list at most 20 products (all_products limit on the store page)', () => {
  const comps = (n) => Array.from({ length: n }, (_, i) => ({ variantId: `gid://shopify/ProductVariant/${i + 1}`, quantity: 1 }));
  const set = (n, extras = []) => [{ id: 's', name: 'S', type: 'fixed', price: '500.00', components: comps(n), extras }];
  expect(validate(set(20)).s).toBeUndefined();
  expect(validate(set(19, comps(1))).s).toBeUndefined();
  expect(validate(set(20, comps(1))).s.components).toMatch(/at most 20/);
});
