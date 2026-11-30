# Changing bundles with an AI agent

For an AI agent (yours or JP's) that creates or changes bundles. Read this whole page first.

## What exists

- All bundles live in one automatic discount owned by the PLA Bundles app (the "engine"), in its metafield
  `$app:function-configuration` (JSON). The app home (**Apps > PLA Bundles**) lists each bundle as its own row.
- `config/bundles.json` is the documented copy and backup of that JSON. Format and rules: `lib/config.js`.
- The storefront blocks read a copy (`pla_bundles.storefront`, app-data metafield) that the app home rewrites on every save and
  whenever it opens and finds the copy older than the bundles.

## Rules

1. Change bundles only. Never change the discount's Eligibility (who gets it), dates, or Combinations, and never touch Fast
   Bundle, other discounts, or any theme.
2. Never type, print, store or ask for passwords, client secrets or tokens. When a script asks for the client secret, a person
   pastes it.
3. Don't open bundles to all shoppers, turn bundle pricing off, or delete a bundle unless the person asked for exactly that.
4. After any change, check one cart on the store (while in test mode, logged in as the test customer) and say what you checked.
5. Prefer Pause over Delete. Prefer a new bundle with dates over editing a live one in place when the change is a new month's offer.

## Option A (recommended): use the app home in the browser

Same screens a person uses ([USING.md](USING.md)): **Apps > PLA Bundles** > **Create bundle** / **Edit** / **⋯** menu, then **Save**.
The app validates everything before saving and refuses to overwrite a change someone else saved meanwhile.

## Option B: edit the JSON and push it (command line, from `apps/pla-bundles`)

```
node scripts/pull.mjs                  # 1. live config -> config/bundles.json (read-only; uses the Shopify CLI login)
# 2. edit config/bundles.json
node scripts/vars.mjs check            # 3. same validation as the app
npm test                               #    all tests must pass
node scripts/vars.mjs config gid://shopify/DiscountAutomaticNode/<engine id> > /tmp/v.json
scripts/run.sh scripts/config-set.graphql /tmp/v.json   # 4. a person pastes the client secret; expect "userErrors": []
```

Then open **Apps > PLA Bundles** once (it republishes the storefront copy) and commit `config/bundles.json` with a message that says
what changed. Always pull first, or you overwrite changes made in the app.

### Bundle format

```json
{ "id": "4x100-dec", "name": "4 x $100 December", "type": "mix", "price": "100.00", "quantity": 4,
  "collectionId": "gid://shopify/Collection/…", "startsOn": "2026-12-01", "endsOn": "2026-12-31", "label": "Bundle: 4 for $100" }
{ "id": "duo-picks", "name": "Duo picks", "type": "mix", "price": "90.00", "quantity": 2,
  "productIds": ["gid://shopify/Product/…", "gid://shopify/Product/…"] }
{ "id": "holiday-500", "name": "$500 Holiday Collection", "type": "fixed", "price": "500.00", "product": "500-holiday-collection",
  "components": [{ "variantId": "gid://shopify/ProductVariant/…", "quantity": 1 }] }
```

| Field | Rule |
|---|---|
| `id` | Unique, never reused. Lowercase, dashes. |
| `name` | Unique (case-insensitive). Shown in the app and as the storefront block title. |
| `type` | `mix`, `fixed` or `tiered` (volume discount). |
| `price` | Bundle price, e.g. `"100.00"`. Must be lower than the items' normal price to save anything. |
| `percentOff` / `amountOff` (mix, fixed) | Instead of `price`: `"20"` = 20% off each full group (rounded down), `"30.00"` = $30 off each group (at most its cost). One offer only. |
| `tiers` (tiered) | `[{ "quantity": 2, "percentOff": "10" }, …]`: with at least `quantity` items, all of them get that % off; the best tier reached applies. Needs `collectionId` or `productIds`. |
| `quantity` (mix) | Whole number, 2 or more. |
| `collectionId` or `productIds` (mix) | One of the two. |
| `components` (fixed) | Variants and quantities; all must be in the cart. |
| `product` (fixed, optional) | Handle of the product page that sells the set (where the storefront block shows it). |
| `active` | `false` = paused. Missing = on. |
| `startsOn` / `endsOn` | Optional `YYYY-MM-DD`, store timezone (America/Los_Angeles), both days included. |
| `label` | Optional cart line title; must contain "Bundle". Empty = `BUNDLE`. |

`collectionIds` at the top level is rebuilt from the Mix & Match bundles by `vars.mjs` and by the app; don't edit it by hand.

## Stop everything at once

App: **Apps > PLA Bundles > Turn off all bundles**. Or: Discounts > the PLA Bundles discount > Deactivate.
