# PLA Bundles

Perfumes Los Angeles' own bundle app for Shopify. It replaces the Fast Bundle app: same bundles, same checkout result,
**no revenue cap and no monthly fee**, and no server to run.

- **Mix & Match**: any N items from a collection, or from products you pick, for one price ("any 2 for $100").
- **Fixed set**: specific products for one price ("the 11 fragrances of the $500 Holiday Collection").
- **% off or $ off** instead of a set price ("any 3, 20% off", "any 3, $30 off").
- **Volume discount**: buy 2 for 10% off, 3 for 15%, 4+ for 20%, on a collection or picked products.
- **Bundle product**: a draft product for a fixed set, priced at the set price, with a grid image of its items.
- **Sales per bundle**: orders, units, revenue and savings for a date range.
- Start and end dates, pause, duplicate, delete, a price preview that uses the checkout math, and an optional cart label per bundle.
- Storefront blocks for any Online Store 2.0 theme: a Mix & Match picker and a fixed-set "add all" block.

Store team guide: [docs/USING.md](docs/USING.md). AI agents: [docs/AGENT.md](docs/AGENT.md).

## How it works

```
Apps > PLA Bundles (app home)  ──writes──▶  bundle discount's metafield  ──read by──▶  discount function (checkout)
        │                                    ($app:function-configuration)
        └──writes──▶ app-data metafield pla_bundles.storefront ──read by──▶ theme blocks (storefront)
```

| Part | Folder | What it does |
|---|---|---|
| App home | `extensions/pla-bundles-home` | The app in Shopify admin (Apps > PLA Bundles). Shopify hosts it (App Home UI extension), it calls the Admin API directly. |
| Discount function | `extensions/pla-bundle-discount` | Runs at cart and checkout. Finds complete bundles in the cart and discounts those lines so each bundle costs its price. |
| Discount page card | `extensions/pla-bundles-ui` | Small card on the discount's page that points to the app home. |
| Storefront blocks | `extensions/pla-bundles-theme` | Theme app extension: "Bundle: Mix & Match", "Bundle: fixed set" and "Bundle: offers". Nothing is added to a theme until someone adds the block in the theme editor. |
| Shared rules | `lib/config.js` | Validation, status, dates, storefront copy. Used by the app home, scripts and tests. |
| Scripts | `scripts/` | Command-line path for agents (validate, build variables, push with the app's own token). |
| Backup | `config/bundles.json` | Documented copy of the live bundle list. |

### Pricing rules (`extensions/pla-bundle-discount/src/bundles.js`)

- Fixed sets first (most expensive first); all items of the set must be in the cart; several complete sets = several bundles.
- Mix & Match: groups of N from the eligible items, most expensive first, so leftovers (charged in full) are the cheapest.
  A group only counts if its items cost more than the bundle price.
- An item belongs to one bundle at most. When an item is eligible for two bundles, the split with the biggest saving wins.
- Each group's saving is spread over its items by price in whole cents (largest remainder), so every bundle charges exactly its
  price and no item gets a negative discount or more than its own price. $0 items never fill a Mix & Match slot.
- Paused bundles and bundles outside their dates (store timezone, both days included) are skipped.
- The discount combines with no other discount, like Fast Bundle: Shopify keeps whichever discount gives the shopper more.
- Discount title on the cart line: the bundle's cart label when set (must contain "Bundle"), else `BUNDLE`.

### Why one discount for all bundles

Every bundle lives in one automatic discount (the "engine"), and the app home shows each bundle as its own row.
One discount per bundle was tried on paper and rejected: Shopify combines discounts by class, so separate bundle discounts would
have to "combine with product discounts" to work in the same cart, which would also let them combine with the store's tier and
Top 50 discounts (all set to combine with product discounts) and, by default, only one product discount applies per cart line.
That changes prices and can split a bundle. Fast Bundle uses one discount for all bundles for the same reason.
The function still accepts a config with a single bundle, so a per-bundle setup stays possible.

## Install, test, deploy

Needs Node 20+ and the Shopify CLI, logged in to the store's Partner organization.

```
npm install
npm test                       # unit tests + function wasm runs against fixtures (expected values from a Python oracle)
shopify app deploy --allow-updates
```

Run the tests before every deploy. A deploy releases a new app version to the store at once (admin UI, function and blocks).
The app is a custom-distribution app (needed for the Shopify-hosted app home). Scopes: `write_discounts`, `write_products`
(bundle product), `read_orders` (sales per bundle).

## Storefront blocks

Theme editor > choose a template > Add block > Apps:

- **Bundle: fixed set** (product template): shows the set whose "Bundle product page" is the product being viewed, with an
  "Add the N items" button. Disabled with a reason when an item is sold out. Long sets collapse to "View all N items". Hides the
  theme's own Add to cart on that page (the set page's product is only a placeholder; setting can turn this off).
- **Bundle: Mix & Match** (any template): on a collection page it finds the bundle built on that collection; elsewhere type the
  bundle id. Shoppers pick items with + / −, see progress and saving, and add everything in one click. The collection must be
  published to the Online Store sales channel (Liquid can't read other collections); otherwise the block hides itself.
- **Bundle: offers** (product template): on every product that is part of a bundle, names the bundle and links to the deal
  (set: its product page; Mix & Match: the "Mix & Match page" setting, else the collection).

App blocks need a JSON template and a section that accepts `@app` blocks. Older themes with `templates/product.liquid` need that
template turned into `product.json` first.

Fixed sets can carry a free gift (`extras`, e.g. a $0 Surprise Gift) that the set block adds with the set; the price never
depends on it.

Both inherit the theme's fonts and colors (button color is a setting) and are translated (English, Spanish).

## Source of truth

The working copy lives in Perfumes Los Angeles' private repository (with private notes and evidence that are not published).
This public repository is published from it with `scripts/publish.sh`, which copies an allowlist of files and refuses to
publish if it finds a secret or personal data. Change code in the private copy, then publish.

## Limits

- The discount function is Rust (`src/main.rs`, `src/bundles.rs`); `src/bundles.js` is the same math in JS for the app's price
  preview and as the test reference (`tests/parity.test.js` runs both on 300 random carts). Instructions (limit 11M): 80 lines 2.4M,
  200 lines 5.9M (x5 quantity 6.3M), 200 lines each in all 3 deals 9.2M (worst case). About 60% is Shopify's own input reading.
  Building needs Rust: `rustup target add wasm32-unknown-unknown` and `~/.cargo/bin` on PATH (also for `npm test`).
- Mix & Match picker shows up to 50 products of a collection. Picked products: Liquid's `all_products` reads 20 handles per page
  (shared by every block on the page), so the rest load in the browser from `/products/<handle>.js` (`pla-bundles.js`, `hydrate`).
  A fixed set can list at most 20 products, free gifts included (the app refuses more).
- `pla-bundles.js` must stay under 10 KB (theme check `AssetSizeAppBlockJavaScript`): keep comments here, not in the file.
- Analytics: when the theme loads PostHog, adding a bundle sends `pla_bundle_added` (`bundle_id`, `bundle_type`, `units`, `lines`).
- Sales per bundle read at most 1,000 orders per range and only the last 60 days (no `read_all_orders`). While Fast Bundle is on, its
  orders are also titled BUNDLE, so they are matched to a bundle by its items; give each bundle its own cart label to keep them apart.
  `read_orders` is why Shopify lists customer data (orders are protected customer data); the app never queries customer fields.
- The bundle product image is built in the app without a canvas (Shopify's sandbox has none): the CDN sends each item as a PNG sized
  to its cell and the app encodes one 1200 x 1200 PNG (`src/image.js`, fflate).
