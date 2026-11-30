import { planBundles } from './bundles';

/**
 * PLA Bundles: replaces Fast Bundle's "BUNDLE" discount.
 * Config (discount metafield $app / function-configuration) = config/bundles.json.
 * Returns one candidate per cart line that ends up inside a bundle. Message = the bundle's own cart label
 * (e.g. "Bundle: 2 for $100") when every unit of that line sits in bundles with that label, else config.message ("BUNDLE").
 * The theme spots bundle lines by "bundle" in that title (pla-tier-promo-total, cart.liquid, theme.js), so labels must contain it.
 * Works the same with one discount holding every bundle (PLA today) or one discount per bundle.
 */
export function cartLinesDiscountsGenerateRun(input) {
  const config = input.discount.metafield?.jsonValue;
  if (!config || !input.discount.discountClasses.includes('PRODUCT')) return { operations: [] };

  const lines = input.cart.lines
    .filter((l) => l.merchandise.__typename === 'ProductVariant')
    .map((l) => ({
      id: l.id,
      variantId: l.merchandise.id,
      quantity: l.quantity,
      cents: Math.round(Number(l.cost.amountPerQuantity.amount) * 100),
      productId: l.merchandise.product?.id,
      collections: (l.merchandise.inCollections || []).filter((c) => c.isMember).map((c) => c.collectionId),
    }));

  const bundles = config.bundles || [];
  // Tracking which bundle took each line costs instructions; only pay for it when some bundle has its own label.
  const owners = bundles.some((b) => b.label) ? {} : null;
  const perLine = planBundles(lines, bundles, input.shop?.localTime?.date, owners);
  const fallback = config.message || 'BUNDLE';
  const labelOf = Object.fromEntries(bundles.map((b) => [b.id, b.label || fallback]));
  const candidates = Object.keys(perLine).filter((id) => perLine[id].cents > 0).map((id) => ({
    message: owners && new Set(owners[id].map((b) => labelOf[b])).size === 1 ? labelOf[owners[id][0]] : fallback,
    targets: [{ cartLine: { id, quantity: perLine[id].quantity } }],
    value: { fixedAmount: { amount: (perLine[id].cents / 100).toFixed(2), appliesToEachItem: false } },
  }));

  if (!candidates.length) return { operations: [] };
  return { operations: [{ productDiscountsAdd: { candidates, selectionStrategy: 'ALL' } }] };
}
