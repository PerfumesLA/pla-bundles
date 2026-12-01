# Using PLA Bundles

For the store team. Everything happens in Shopify admin: **Apps > PLA Bundles**. No code, no other app.

## Open the app

1. Shopify admin, left menu: **Apps**, then **PLA Bundles** (or open `admin.shopify.com/store/perfumes-los-angeles/apps/pla-bundles`).
2. You see **Bundle pricing** (on/off and who gets it) and the list of bundles.

![Bundle list](screenshots/01-bundle-list.jpg)

Each row: name and type, the offer ("Any 2 for $100.00", "11 items for $500.00") with its collection or products,
status, dates, and actions.

| Status | Meaning |
|---|---|
| Active | Shoppers get it now. |
| Scheduled | Starts on its start date. |
| Ended | Its end date has passed. Edit the dates to bring it back, or delete it. |
| Paused | Turned off by hand. Turn it on again from **⋯ > Turn on**. |

## Create a Mix & Match ("any 2 for $100")

1. Click **Create bundle** (top right), then **Mix & Match**.

![Choose the bundle type](screenshots/04-create-type.jpg)

2. **Name**: what you'll see in the list, e.g. `2 x $100 December`.
3. **Shoppers pick from**:
   - **A collection**: click **Choose collection**. New products added to that collection join the deal automatically.
   - **Products I pick**: click **Pick products** and tick them.
4. **How many items make one bundle**: e.g. `2`.
5. **Bundle price**: what the shopper pays for those items together, e.g. `100`.
   Check the **Price preview**: it shows what the cheapest and the most expensive picks would cost. A red or yellow note means some
   (or all) picks would cost less than the bundle price; those carts pay normal price, never more.
6. Optional: **Start date** / **End date** (store time, both days included) and **Cart label** (e.g. `Bundle: 2 for $100`; it must
   contain the word Bundle).
7. Click **Save** (top right). The bundle is live at once (or on its start date).

![Editing a Mix & Match](screenshots/02-edit-mix.jpg)
![Price preview](screenshots/03-price-preview.jpg)

## Create a fixed set ("these 11 for $500")

1. **Create bundle** > **Fixed set**.
2. **Name**, then **Choose products** and tick the exact variants (size) in the set. Change **Qty** if the set has 2 of something.
3. **Bundle product page** (optional): the product page that sells the set, e.g. *The $500 Holiday Collection*. The storefront
   "fixed set" block shows the set on that page.
4. **Free gift** (optional): **Add a gift** and pick it (search `GiftGold` for the Surprise Gift). The storefront block adds it
   with the set when it's in stock. The set price never depends on it.
5. **Bundle price**, dates and cart label as above. The preview shows the normal price of the set and the saving.
6. **Save**.

![Fixed set with its free gift and product page](screenshots/05-fixed-set-gift.jpg)

All items of the set must be in the cart for the price to apply. If one item sells out, the set can't be bought (the storefront
block says so).

## % off or $ off instead of a bundle price

Mix & Match and fixed sets can take one of three offers (section **Price** > **Offer**):

| Offer | Example | What the shopper pays |
|---|---|---|
| Bundle price | any 2 for $100 | $100 for each full group |
| % off | any 3, 20% off | each full group of 3 at 20% off its normal price (rounded down to the cent) |
| $ off | any 3, $30 off | each full group of 3 at $30 less; never below $0 |

Only one offer per bundle. If the $ off is as much as the cheapest group costs, a yellow note says that group would be free.

## Create a volume discount ("buy 2, 10% off; 3, 15%; 4 or more, 20%")

1. **Create bundle** > **Volume discount**.
2. **Name**, then **Shoppers pick from**: a collection or products you pick (same as Mix & Match).
3. **Tiers**: each row is a number of items and a % off. It starts with 2 → 10%, 3 → 15%, 4 → 20%; change them, **Add tier** or
   remove one. The last tier counts for that many items or more.
4. When the cart has at least that many items from the list, **every one of them** gets the % off of the best tier reached.
   If an item also fits a Mix & Match, checkout keeps whichever split saves the shopper more.
5. Dates, cart label and **Save** as above. The preview shows the cheapest cart for each tier.

## Bundle product for a fixed set (with an image of all its items)

In a fixed set, under **Bundle product page**:

1. **Preview image**: draws one square image with the set's items in a grid. Nothing is saved.
2. **Create bundle product (draft)**: makes a Shopify product named like the bundle, priced at what the set costs, with that image
   and the list of items. It is tagged `bundle` and `pla-bundle` and doesn't track inventory, so the theme hides its own Add to
   cart (the "Bundle: fixed set" block sells the real items). The app links it as the set's product page; click **Save**.
3. The product stays a **draft**. Open it (**Open product**), check it, and set it to Active yourself when it looks right.
4. Changed the set? **Update bundle product** redraws the image and resets the title and price. The app only changes products it
   made; for any other product page it shows a note and does nothing.

## Sales per bundle

**Sales** (top of the app) shows, for a date range (store time, both days included): orders, units, revenue (what shoppers paid
for those items) and the savings given, per bundle. Shopify gives apps the last 60 days of orders; the page reads up to 1,000.
Fast Bundle also names its discount "BUNDLE": while it's on, its orders land in "Other BUNDLE discounts", or in a bundle that
holds the same item. A bundle with its own cart label is always counted exactly.

## Change, pause, copy, delete

- **Edit** on the row: change anything, then **Save**. **Cancel** leaves it as it was.
- **⋯ > Pause**: stops it now and keeps it for later. **⋯ > Turn on** brings it back.
- **⋯ > Duplicate**: makes a paused copy, e.g. to prepare next month's version. Edit it, set dates, turn it on.
- **⋯ > Delete**: asks first. Can't be undone; use Pause if you may need it again.

![Delete asks first](screenshots/07-delete-confirm.jpg)

Monthly change example (December 2 x $100 → 4 x $100): **Duplicate** the 2 x $100 row, edit the copy (name, `4` items, collection,
dates from Dec 1), turn it on; set an end date on the old one (Nov 30). Both are ready ahead of time and switch by themselves.

## Bundle pricing (the switch at the top)

- **On / Off**: **Turn off all bundles** stops every bundle price at once (the bundles are kept). **Turn on bundle pricing** restarts.
- **Test mode**: only test customers on the discount get bundle prices. **Open to all shoppers** makes them public; do it only after
  test carts look right.
- **View discount** opens the discount behind the app. Don't change its Eligibility, dates or Combinations there.

## How shoppers get the price

- Automatic in cart and checkout when the cart has a complete bundle, however the items were added. No code.
- Each item stays its own cart line; the saving shows as a discount on those lines (titled `BUNDLE` or your cart label).
- Bundles don't stack with other discounts (tier codes, Top 50, codes): Shopify keeps whichever gives the shopper more.
- Extra items beyond a full bundle pay normal price; the cheapest ones are the extras.

## If something looks wrong

| You see | Do this |
|---|---|
| "Someone else changed the bundles…" | Another tab or person saved first. Click **Refresh**, redo your change. |
| A field in red | Fix it; nothing was saved (example below). |
| "No saving: check the price" on a row | The bundle price is not lower than the items' normal price. Lower it or change the items. |
| A cart doesn't get the bundle price | Check the bundle is Active, the items are in its collection / list, the set is complete, and no better discount won. |
| "The app needs permission to …" | A store owner opens **Apps > PLA Bundles** and clicks **Update permissions** (needed once for the bundle product and Sales). |
| Anything else | Turn the bundle off with **⋯ > Pause** and tell Santiago. |

![A field in red blocks the save](screenshots/06-validation.jpg)

## Storefront blocks (for whoever edits the theme)

Three blocks come with the app. Nothing shows on the store until someone adds them in the theme editor
(**Online Store > Themes > Customize**, choose the template, **Add block > Apps**):

| Block | Template | What shoppers see |
|---|---|---|
| **Bundle: fixed set** | Product (the set's page, e.g. The $500 Holiday Collection) | The list of the set, normal price vs bundle price, saving, and "Add the N items". Disabled with a reason if an item is sold out. |
| **Bundle: Mix & Match** | Collection (finds the bundle built on that collection), or any page with the bundle id typed in | Products with + / −, slots that fill up, "Pick 1 more", the saving, and "Add bundle to cart". |
| **Bundle: offers** | Product | "Part of 2 x $100 · Any 2 for $100.00 · See the deal" on every product that's in a bundle. |

Block settings: heading, button color, and what happens after adding (go to the cart, or stay and let the theme open its drawer).

## AI product photo (bundle image made by Google Gemini)

A better-looking alternative to the grid image: one photo of all the set's perfumes together on pure white, studio light.
It runs on a computer with the Gemini key (`~/.config/pla/gemini.env`, line `GEMINI_API_KEY=...`), never in the app.

```
node scripts/ai-photo.mjs dec26-holiday-500            # 2 candidates with the fast model + 1 with the pro model
node scripts/ai-photo.mjs --variants 3225...,3073...   # any list of variant ids
node scripts/ai-photo.mjs dec26-holiday-500 --flash 3 --pro 0
```

It downloads each item's real image from the store, sends them to Gemini with a strict prompt (keep every label, logo, text and
color exactly, nothing added or removed, white #FFFFFF, soft shadow, square 2048 px) and saves everything in
`ai-photos/<bundle>/<time>/` (not in git): the candidates, the source images, `prompt.txt`, `meta.json` (time, tokens, cost) and
**`review.html`** (candidates next to the real photos, with the checklist). More than 14 images (the models' limit): it sends one grid
of all of them instead, so fidelity drops; check those even more closely.

**Review rule:** a person opens `review.html`, zooms in and reads every label against the real photo. Use an image only if
labels are identical, all N bottles are there (none duplicated) and nothing was invented. Any doubt = reject and run again.

**Cost** (Google's pricing page, ai.google.dev/gemini-api/docs/pricing, read 30-nov-2026, paid tier; `meta.json` has the real figure):

| Model | Per 2048 px image | Plus input |
|---|---|---|
| `gemini-3.1-flash-image` (fast) | $0.101 (1,680 tokens x $60/1M) | $0.50 per 1M input tokens |
| `gemini-3-pro-image` (pro) | $0.134 (1,120 tokens x $120/1M) | $0.0011 per input image |

So a run of 3 candidates costs about $0.35-0.40. The key's Google project needs billing on: on the free tier image models have a
limit of 0 (error 429 "free_tier ... limit: 0").

**Upload an approved image** to the set's draft bundle product (refuses any product that is not a draft):

```
node scripts/ai-photo.mjs --upload ai-photos/<bundle>/<time>/candidate-2-flash.png --product <product id>            # dry run
node scripts/ai-photo.mjs --upload ai-photos/<bundle>/<time>/candidate-2-flash.png --product <product id> --approve  # uploads
```

With `--approve` it asks for the app's client secret (like `scripts/run.sh`) and adds the image to the product
(stagedUploadsCreate + productCreateMedia). The product stays a draft.
