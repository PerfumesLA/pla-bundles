// Apps > PLA Bundles. The whole app for the store team: a list of bundles, create / edit / pause / duplicate / delete,
// price preview with the same math as checkout, and the bundle discount's on/off and audience.
// Data: the PLA Bundles discount's metafield ($app / function-configuration), the same JSON as config/bundles.json.
import '@shopify/ui-extensions/preact';
import { render } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import { validate, priceWarning, displayName, newId, isActive, cents, money, status, todayIn, rule, dates, duplicate, offerKind } from '../../../lib/config.js';
import { salesByBundle, nextDay } from '../../../lib/sales.js';
import { planBundles } from '../../pla-bundle-discount/src/bundles.js';
import { loadHome, saveBundles, setEngine, loadInfo, wanted, publishStorefront, uploadImage, saveBundleProduct, loadOrders } from './api.js';
import { compositeImage, dataUrl } from './image.js';

export default async () => {
  render(<App />, document.body);
};

const gql = (query, options) => shopify.query(query, options);
const TYPE = { mix: 'Mix & Match', fixed: 'Fixed set', tiered: 'Volume discount' };
// Shopify answers "Access denied" until a store admin approves a new app permission (Apps > PLA Bundles > Update permissions).
const permissionText = (e, what) => (/access denied|required access/i.test(errorText(e))
  ? `The app needs permission to ${what}. A store owner opens Apps > PLA Bundles and clicks “Update permissions”, then tries again.`
  : errorText(e));
const STATUS = {
  active: { tone: 'success', text: 'Active' },
  paused: { tone: 'neutral', text: 'Paused' },
  scheduled: { tone: 'info', text: 'Scheduled' },
  ended: { tone: 'warning', text: 'Ended' },
};
const errorText = (e) => (e && e.message) || String(e);

function App() {
  const [home, setHome] = useState(null);
  const [failed, setFailed] = useState(null);
  const [view, setView] = useState({ name: 'list' }); // list | pick-type | edit {bundle, isNew}
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState({ variants: {}, collections: {}, picked: {}, products: {}, productTags: {} });
  const [draft, setDraft] = useState(null); // the bundle being edited, so newly picked items get names and prices too

  async function refresh() {
    shopify.loading(true);
    try {
      const h = await loadHome(gql);
      setHome(h);
      setFailed(null);
      if (h.storefrontStale) publishStorefront(gql, h.installationId, h.cfg).catch(() => {});
    } catch (e) {
      setFailed(errorText(e));
    } finally {
      shopify.loading(false);
    }
  }
  useEffect(() => {
    refresh();
  }, []);

  // Fetch names and prices for anything on screen we don't know yet.
  const onScreen = [...(home?.cfg?.bundles || []), ...(view.name === 'edit' && draft ? [draft] : [])];
  const need = wanted(onScreen);
  const missing = need.ids.filter((id) => !info.variants[id] && !info.collections[id] && !info.picked[id]);
  const missingHandles = need.handles.filter((h) => !info.productTags[h]); // tags decide if the app may update the product
  const key = missing.join() + '|' + missingHandles.join();
  useEffect(() => {
    if (key === '|') return;
    loadInfo(gql, missing, missingHandles)
      .then((got) => setInfo((s) => ({
        variants: { ...s.variants, ...got.variants },
        collections: { ...s.collections, ...got.collections },
        picked: { ...s.picked, ...got.picked },
        products: { ...s.products, ...got.products, ...Object.fromEntries(missingHandles.filter((h) => !got.products[h]).map((h) => [h, h])) },
        productTags: { ...s.productTags, ...Object.fromEntries(missingHandles.map((h) => [h, []])), ...got.productTags },
      })))
      .catch(() => {});
  }, [key]);

  if (failed) {
    return (
      <s-page heading="Bundles">
        <s-banner tone="critical" heading="Can't load PLA Bundles">
          {failed}
          <s-button slot="secondary-actions" onClick={refresh}>Try again</s-button>
        </s-banner>
      </s-page>
    );
  }
  if (!home) return <s-page heading="Bundles"><s-spinner accessibilityLabel="Loading bundles" /></s-page>;

  const today = todayIn(home.timezone);
  const bundles = home.cfg?.bundles || [];
  const canSave = !!home.engine && !home.loadError;

  // One write path for every change: the full list goes to the discount metafield.
  async function commit(next, done) {
    if (!canSave) return;
    const errors = validate(next);
    if (Object.keys(errors).length) {
      shopify.toast.show('Not saved: ' + Object.values(errors).flatMap((e) => Object.values(e)).join(' '), { isError: true });
      return false;
    }
    setBusy(true);
    shopify.loading(true);
    try {
      const r = await saveBundles(gql, home, next);
      setHome({ ...home, cfg: r.cfg, engine: { ...home.engine, metafield: r.metafield } });
      shopify.toast.show(done);
      if (r.storefrontError) shopify.toast.show('Saved, but the storefront blocks were not updated: ' + r.storefrontError, { isError: true });
      return true;
    } catch (e) {
      shopify.toast.show(errorText(e), { isError: true });
      return false;
    } finally {
      setBusy(false);
      shopify.loading(false);
    }
  }

  const replace = (b) => bundles.map((x) => (x.id === b.id ? b : x));

  if (view.name === 'sales') {
    return <Sales home={home} today={today} onBack={() => setView({ name: 'list' })} />;
  }

  if (view.name === 'pick-type') {
    const start = (type) => {
      const blank = type === 'mix'
        ? { id: '', name: '', type, price: '', quantity: 2, collectionId: '' }
        : type === 'tiered'
          ? { id: '', name: '', type, collectionId: '', tiers: [{ quantity: 2, percentOff: '10' }, { quantity: 3, percentOff: '15' }, { quantity: 4, percentOff: '20' }] }
          : { id: '', name: '', type, price: '', components: [] };
      setView({ name: 'edit', bundle: blank, isNew: true });
    };
    return (
      <s-page heading="Create bundle" inlineSize="small">
        <s-button slot="breadcrumb-actions" onClick={() => setView({ name: 'list' })}>Bundles</s-button>
        <s-section heading="What kind of bundle?">
          <s-stack gap="base">
            <TypeChoice
              title="Mix & Match"
              text="Shoppers pick any N items from a collection or from products you choose, for one price. Example: any 2 for $100."
              onClick={() => start('mix')}
            />
            <TypeChoice
              title="Fixed set"
              text="A set of specific products for one price. Example: the 11 fragrances of the $500 Holiday Collection."
              onClick={() => start('fixed')}
            />
            <TypeChoice
              title="Volume discount"
              text="The more they buy from a collection or your products, the bigger the % off. Example: buy 2 for 10% off, 3 for 15%, 4 or more for 20%."
              onClick={() => start('tiered')}
            />
          </s-stack>
        </s-section>
      </s-page>
    );
  }

  if (view.name === 'edit') {
    return (
      <Editor
        initial={view.bundle}
        isNew={view.isNew}
        others={bundles.filter((x) => x.id !== view.bundle.id)}
        info={info}
        today={today}
        timezone={home.timezone}
        busy={busy}
        canSave={canSave}
        onDraft={setDraft}
        onCancel={() => setView({ name: 'list' })}
        onSave={async (b) => {
          const final = view.isNew ? { ...b, id: newId(b.name, bundles) } : b;
          const ok = await commit(view.isNew ? [...bundles, final] : replace(final), view.isNew ? `Bundle “${displayName(final)}” created` : 'Bundle saved');
          if (ok) setView({ name: 'list' });
        }}
      />
    );
  }

  return (
    <s-page heading="Bundles">
      <s-button slot="primary-action" variant="primary" onClick={() => setView({ name: 'pick-type' })} disabled={!canSave}>Create bundle</s-button>
      <s-button slot="secondary-actions" onClick={() => setView({ name: 'sales' })}>Sales</s-button>
      <s-button slot="secondary-actions" onClick={refresh}>Refresh</s-button>

      <s-stack gap="base">
        {home.loadError && <s-banner tone="critical" heading="Can't read the bundles">{home.loadError}</s-banner>}
        <EngineBanner home={home} busy={busy} setBusy={setBusy} refresh={refresh} />

        <s-section padding="none" accessibilityLabel="Bundles">
          {bundles.length === 0 ? (
            <s-box padding="large">
              <s-stack gap="small" alignItems="center">
                <s-heading>No bundles yet</s-heading>
                <s-paragraph color="subdued">Create a Mix &amp; Match (any N for one price or % off), a fixed set or a volume discount.</s-paragraph>
                <s-button variant="primary" onClick={() => setView({ name: 'pick-type' })} disabled={!canSave}>Create bundle</s-button>
              </s-stack>
            </s-box>
          ) : (
            <s-table>
              <s-table-header-row>
                <s-table-header listSlot="primary">Bundle</s-table-header>
                <s-table-header>Offer</s-table-header>
                <s-table-header listSlot="secondary">Status</s-table-header>
                <s-table-header>Dates</s-table-header>
                <s-table-header>Actions</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {bundles.map((b) => (
                  <Row
                    key={b.id}
                    b={b}
                    info={info}
                    today={today}
                    busy={busy || !canSave}
                    onEdit={() => setView({ name: 'edit', bundle: b, isNew: false })}
                    onToggle={() => commit(replace({ ...b, active: !isActive(b) }), isActive(b) ? `“${displayName(b)}” paused` : `“${displayName(b)}” turned on`)}
                    onDuplicate={() => commit([...bundles, duplicate(b, bundles)], `Copy of “${displayName(b)}” created (paused)`)}
                    onDelete={() => commit(bundles.filter((x) => x.id !== b.id), `“${displayName(b)}” deleted`)}
                  />
                ))}
              </s-table-body>
            </s-table>
          )}
        </s-section>

        <s-section heading="How bundles work">
          <s-unordered-list>
            <s-list-item>Shoppers get the bundle price automatically at checkout when the cart has the items. No code needed.</s-list-item>
            <s-list-item>Each item stays its own line in the cart; the saving shows as a discount on those lines.</s-list-item>
            <s-list-item>Bundles don't stack with other discounts: Shopify keeps whichever gives the shopper more.</s-list-item>
            <s-list-item>Dates use store time ({home.timezone}); the start and end days are included.</s-list-item>
          </s-unordered-list>
        </s-section>
      </s-stack>
    </s-page>
  );
}

function TypeChoice({ title, text, onClick }) {
  return (
    <s-clickable onClick={onClick} border="base" borderRadius="base" padding="base" accessibilityLabel={`Create ${title}`}>
      <s-stack gap="small-200">
        <s-text type="strong">{title}</s-text>
        <s-text color="subdued">{text}</s-text>
      </s-stack>
    </s-clickable>
  );
}

function source(b, info) {
  if (b.type === 'fixed') {
    const n = (b.components || []).length;
    return `${n} product${n === 1 ? '' : 's'}`;
  }
  if (b.collectionId) {
    const c = info.collections[b.collectionId];
    return c ? `${c.title} (${c.count} products)` : 'Collection';
  }
  return `${(b.productIds || []).length} picked products`;
}

function Row({ b, info, today, busy, onEdit, onToggle, onDuplicate, onDelete }) {
  const st = STATUS[status(b, today)];
  const warning = priceWarning(b, info);
  const menu = `menu-${b.id}`;
  const confirm = `delete-${b.id}`;
  return (
    <s-table-row>
      <s-table-cell>
        <s-stack gap="none">
          <s-link onClick={onEdit}>{displayName(b)}</s-link>
          <s-text color="subdued">{TYPE[b.type] || b.type}</s-text>
        </s-stack>
      </s-table-cell>
      <s-table-cell>
        <s-stack gap="none">
          <s-text>{rule(b)}</s-text>
          <s-text color="subdued">{source(b, info)}</s-text>
          {warning && <s-text tone={warning.tone}>{warning.tone === 'critical' ? 'No saving: check the price' : 'Some picks get no saving'}</s-text>}
        </s-stack>
      </s-table-cell>
      <s-table-cell><s-badge tone={st.tone}>{st.text}</s-badge></s-table-cell>
      <s-table-cell>{dates(b)}</s-table-cell>
      <s-table-cell>
        <s-stack direction="inline" gap="small-200">
          <s-button variant="secondary" onClick={onEdit} disabled={busy}>Edit</s-button>
          <s-button variant="tertiary" icon="menu-horizontal" accessibilityLabel={`More actions for ${displayName(b)}`} commandFor={menu} disabled={busy} />
          <s-menu id={menu} accessibilityLabel="Bundle actions">
            <s-button onClick={onToggle}>{isActive(b) ? 'Pause' : 'Turn on'}</s-button>
            <s-button onClick={onDuplicate}>Duplicate</s-button>
            <s-button tone="critical" commandFor={confirm} command="--show">Delete</s-button>
          </s-menu>
          <s-modal id={confirm} heading={`Delete “${displayName(b)}”?`}>
            <s-paragraph>Shoppers stop getting this bundle price right away. This can't be undone. To stop it for a while, use Pause instead.</s-paragraph>
            <s-button slot="primary-action" variant="primary" tone="critical" commandFor={confirm} command="--hide" onClick={onDelete}>Delete bundle</s-button>
            <s-button slot="secondary-actions" commandFor={confirm} command="--hide">Keep</s-button>
          </s-modal>
        </s-stack>
      </s-table-cell>
    </s-table-row>
  );
}

function EngineBanner({ home, busy, setBusy, refresh }) {
  const e = home.engine;
  if (!e) {
    return (
      <s-banner tone="critical" heading="The bundle discount is missing">
        Bundles need the app's automatic discount to work at checkout, and none was found. Ask Santiago (docs/AGENT.md, "Create the discount").
      </s-banner>
    );
  }
  // Customer names would need read_customers; the type of audience is enough here.
  const pilot = e.context?.__typename === 'DiscountCustomers';
  const segments = e.context?.__typename === 'DiscountCustomerSegments';
  const on = e.status === 'ACTIVE';
  const discountUrl = `shopify:admin/discounts/${e.id.split('/').pop()}`;

  async function act(action, done) {
    setBusy(true);
    try {
      await setEngine(gql, e.id, action);
      shopify.toast.show(done);
      await refresh();
    } catch (err) {
      shopify.toast.show(errorText(err), { isError: true });
    } finally {
      setBusy(false);
    }
  }

  const who = pilot
    ? 'Test mode: only the test customer(s) on the discount get bundle prices.'
    : segments
      ? 'Only some customer segments get bundle prices (see the discount).'
      : 'Every shopper gets bundle prices.';

  return (
    <s-section>
      <s-stack gap="small">
        <s-stack direction="inline" gap="small" alignItems="center">
          <s-heading>Bundle pricing</s-heading>
          <s-badge tone={on ? 'success' : 'critical'}>{on ? 'On' : e.status === 'SCHEDULED' ? 'Scheduled' : 'Off'}</s-badge>
        </s-stack>
        <s-paragraph>
          {on ? who : 'Off: no shopper gets any bundle price.'} Orders with a bundle so far: {e.asyncUsageCount}.
        </s-paragraph>
        <s-stack direction="inline" gap="small">
          {on ? (
            <s-button tone="critical" commandFor="engine-off" command="--show" disabled={busy}>Turn off all bundles</s-button>
          ) : (
            <s-button onClick={() => act('on', 'Bundle pricing is on')} disabled={busy}>Turn on bundle pricing</s-button>
          )}
          {(pilot || segments) && (
            <s-button commandFor="engine-open" command="--show" disabled={busy}>Open to all shoppers</s-button>
          )}
          <s-link href={discountUrl}>View discount</s-link>
        </s-stack>
        {home.engines.length > 1 && (
          <s-text color="subdued">Note: this app has {home.engines.length} discounts; this page manages “{e.title}”.</s-text>
        )}
      </s-stack>
      <s-modal id="engine-off" heading="Turn off all bundles?">
        <s-paragraph>No shopper will get any bundle price until you turn it back on. Your bundles are kept.</s-paragraph>
        <s-button slot="primary-action" variant="primary" tone="critical" commandFor="engine-off" command="--hide" onClick={() => act('off', 'All bundles are off')}>Turn off</s-button>
        <s-button slot="secondary-actions" commandFor="engine-off" command="--hide">Cancel</s-button>
      </s-modal>
      <s-modal id="engine-open" heading="Open bundles to all shoppers?">
        <s-paragraph>Every shopper will get bundle prices from now on, not only the test account. Do this only after the test carts look right.</s-paragraph>
        <s-button slot="primary-action" variant="primary" commandFor="engine-open" command="--hide" onClick={() => act('open', 'Bundles are open to all shoppers')}>Open to all</s-button>
        <s-button slot="secondary-actions" commandFor="engine-open" command="--hide">Cancel</s-button>
      </s-modal>
    </s-section>
  );
}

function Editor({ initial, isNew, others, info, today, timezone, busy, canSave, onDraft, onCancel, onSave }) {
  // Bundles saved before names existed get their readable default name (e.g. "2 x $100.00") to start from.
  const [b, setB] = useState(() => ({ ...structuredClone(initial), name: initial.name || (isNew ? '' : displayName(initial)), active: initial.active !== false }));
  const [tried, setTried] = useState(false);
  const set = (patch) => setB((x) => ({ ...x, ...patch }));
  useEffect(() => onDraft(b), [b]);

  const draft = isNew ? { ...b, id: '__new__' } : b;
  const allErrors = validate([...others, draft]);
  const errors = { ...(allErrors[draft.id] || {}) };
  if (!b.name?.trim()) errors.name = 'Give the bundle a name.';
  const shown = tried ? errors : {};
  const warning = priceWarning(b, info);

  async function save() {
    setTried(true);
    if (Object.keys(errors).length) return shopify.toast.show('Fix the fields marked in red.', { isError: true });
    const { _picking, ...rest } = b;
    const clean = { ...rest, name: b.name.trim() };
    for (const k of ['label', 'startsOn', 'endsOn', 'product', 'price', 'percentOff', 'amountOff']) if (clean[k] === '' || clean[k] == null) delete clean[k];
    if (!clean.extras?.length) delete clean.extras;
    if (clean.active) delete clean.active; // missing = on, like older configs
    if (clean.type === 'tiered') for (const k of ['price', 'percentOff', 'amountOff', 'quantity']) delete clean[k];
    if (clean.type !== 'fixed') {
      if (clean.collectionId) delete clean.productIds;
      else delete clean.collectionId;
    }
    await onSave(clean);
  }

  async function pickCollection() {
    const sel = await shopify.resourcePicker({ type: 'collection', multiple: false, selectionIds: b.collectionId ? [{ id: b.collectionId }] : [] });
    if (sel?.length) set({ collectionId: sel[0].id, productIds: undefined });
  }
  async function pickMixProducts() {
    const sel = await shopify.resourcePicker({ type: 'product', multiple: true, filter: { variants: false }, selectionIds: (b.productIds || []).map((id) => ({ id })) });
    if (sel) set({ productIds: sel.map((p) => p.id), collectionId: '' });
  }
  // Product picker (searchable by name), then the variants ticked under each product. The plain variant picker can't search by name.
  async function pickVariants(current) {
    const byProduct = {};
    for (const c of current) {
      const pid = info.variants[c.variantId]?.productId;
      if (pid) (byProduct[pid] = byProduct[pid] || []).push({ id: c.variantId });
    }
    const sel = await shopify.resourcePicker({ type: 'product', multiple: true, selectionIds: Object.entries(byProduct).map(([id, variants]) => ({ id, variants })) });
    if (!sel) return null;
    const qty = Object.fromEntries(current.map((c) => [c.variantId, c.quantity]));
    return sel.flatMap((p) => (p.variants?.length ? p.variants : []).map((v) => ({ variantId: v.id, quantity: qty[v.id] || 1 })));
  }
  async function pickSetProducts() {
    const list = await pickVariants(b.components || []);
    if (list) set({ components: list });
  }
  async function pickExtras() {
    const list = await pickVariants(b.extras || []);
    if (list) set({ extras: list.length ? list : undefined });
  }
  async function pickSoldAs() {
    const sel = await shopify.resourcePicker({ type: 'product', multiple: false, filter: { variants: false } });
    if (sel?.length) {
      info.products[sel[0].handle] = sel[0].title;
      set({ product: sel[0].handle });
    }
  }
  const setComponent = (variantId, quantity) => set({ components: b.components.map((c) => (c.variantId === variantId ? { ...c, quantity } : c)) });
  const usePicked = b.type !== 'fixed' && !b.collectionId && (b.productIds?.length || b._picking);

  return (
    <s-page heading={isNew ? `New ${TYPE[b.type]}` : displayName(initial)}>
      <s-button slot="breadcrumb-actions" onClick={onCancel}>Bundles</s-button>
      <s-button slot="primary-action" variant="primary" onClick={save} loading={busy} disabled={!canSave}>Save</s-button>
      <s-button slot="secondary-actions" onClick={onCancel}>Cancel</s-button>

      <s-section heading="Bundle">
        <s-stack gap="base">
          <s-text-field label="Name" details="Shown in this list and as the title of the storefront block, e.g. 2 x $100" value={b.name} error={shown.name} onInput={(e) => set({ name: e.currentTarget.value })} />
          <s-switch label={b.active ? "On" : "Paused"} details="Turn off to pause the bundle without deleting it" checked={b.active} onChange={(e) => set({ active: e.currentTarget.checked })} />
        </s-stack>
      </s-section>

      {b.type !== 'fixed' ? (
        <s-section heading="Items">
          <s-stack gap="base">
            <s-choice-list
              label="Shoppers pick from"
              values={[usePicked ? 'products' : 'collection']}
              onChange={(e) => {
                const v = e.currentTarget.values[0];
                set(v === 'collection' ? { productIds: undefined, _picking: false } : { collectionId: '', _picking: true });
              }}
            >
              <s-choice value="collection">A collection (new products in it join automatically)</s-choice>
              <s-choice value="products">Products I pick</s-choice>
            </s-choice-list>
            {usePicked ? (
              <s-stack gap="small-200">
                {(b.productIds || []).map((id) => (
                  <s-stack key={id} direction="inline" gap="small" alignItems="center">
                    <s-thumbnail src={info.picked[id]?.image || ''} alt="" size="small-200" />
                    <s-text>{info.picked[id]?.title || 'Loading…'}</s-text>
                    {info.picked[id]?.min != null && <s-text color="subdued">{money(info.picked[id].min)}</s-text>}
                  </s-stack>
                ))}
                <s-stack direction="inline"><s-button onClick={pickMixProducts}>{b.productIds?.length ? 'Add or remove products' : 'Pick products'}</s-button></s-stack>
              </s-stack>
            ) : (
              <s-stack direction="inline" gap="small" alignItems="center">
                <s-text>{b.collectionId ? info.collections[b.collectionId]?.title || 'Loading…' : 'No collection chosen'}</s-text>
                <s-button onClick={pickCollection}>{b.collectionId ? 'Change collection' : 'Choose collection'}</s-button>
              </s-stack>
            )}
            {shown.collection && <s-text tone="critical">{shown.collection}</s-text>}
            {b.type === 'mix' && <s-number-field
              label="How many items make one bundle"
              value={Number.isFinite(b.quantity) ? String(b.quantity) : ''}
              min={2}
              step={1}
              error={shown.quantity}
              onInput={(e) => set({ quantity: e.currentTarget.value === '' ? NaN : Number(e.currentTarget.value) })}
            />}
          </s-stack>
        </s-section>
      ) : (
        <s-section heading="Products in the set">
          <s-stack gap="small">
            {(b.components || []).map((c) => {
              const v = info.variants[c.variantId];
              return (
                <s-grid key={c.variantId} gridTemplateColumns="auto 1fr 96px auto" gap="small" alignItems="center">
                  <s-thumbnail src={v?.image || ''} alt="" size="small-200" />
                  <s-stack gap="none">
                    <s-text>{v?.name || 'Loading…'}</s-text>
                    {v?.price != null && <s-text color="subdued">{money(v.price)} each</s-text>}
                  </s-stack>
                  <s-number-field label="Qty" labelAccessibilityVisibility="exclusive" value={String(c.quantity)} min={1} step={1} onInput={(e) => setComponent(c.variantId, Number(e.currentTarget.value))} />
                  <s-button variant="tertiary" icon="delete" accessibilityLabel={`Remove ${v?.name || 'product'}`} onClick={() => set({ components: b.components.filter((x) => x.variantId !== c.variantId) })} />
                </s-grid>
              );
            })}
            {shown.components && <s-text tone="critical">{shown.components}</s-text>}
            <s-stack direction="inline"><s-button onClick={pickSetProducts}>{b.components?.length ? 'Add or remove products' : 'Choose products'}</s-button></s-stack>
            <s-divider />
            <s-stack gap="small-200">
              <s-text type="strong">Free gift (optional)</s-text>
              {(b.extras || []).map((c) => (
                <s-stack key={c.variantId} direction="inline" gap="small" alignItems="center">
                  <s-thumbnail src={info.variants[c.variantId]?.image || ''} alt="" size="small-200" />
                  <s-text>{info.variants[c.variantId]?.name || 'Loading…'}</s-text>
                </s-stack>
              ))}
              <s-stack direction="inline" gap="small">
                <s-button variant="tertiary" onClick={pickExtras}>{b.extras?.length ? 'Change gift' : 'Add a gift'}</s-button>
                {b.extras?.length > 0 && <s-button variant="tertiary" onClick={() => set({ extras: undefined })}>Remove gift</s-button>}
              </s-stack>
              <s-text color="subdued">Added to the cart with the set by the storefront block (e.g. the Surprise Gift). Not needed for the set price.</s-text>
            </s-stack>
            <s-divider />
            <s-stack direction="inline" gap="small" alignItems="center">
              <s-text>Bundle product page: {b.product ? info.products[b.product] || b.product : 'none'}</s-text>
              <s-button variant="tertiary" onClick={pickSoldAs}>{b.product ? 'Change' : 'Choose'}</s-button>
              {b.product && <s-button variant="tertiary" onClick={() => set({ product: undefined })}>Remove</s-button>}
            </s-stack>
            <s-text color="subdued">Optional. The product page that shows this set (e.g. The $500 Holiday Collection); the storefront block appears there.</s-text>
            <BundleProduct b={b} info={info} set={set} />
          </s-stack>
        </s-section>
      )}

      <s-section heading={b.type === 'tiered' ? 'Tiers' : 'Price'}>
        <s-stack gap="base">
          {b.type === 'tiered' ? <Tiers b={b} set={set} error={shown.tiers} /> : <Offer b={b} set={set} error={shown.price} />}
          {warning && <s-banner tone={warning.tone === 'critical' ? 'critical' : 'warning'}>{warning.text}</s-banner>}
          <Preview b={b} info={info} />
        </s-stack>
      </s-section>

      <s-section heading="Schedule">
        <s-grid gridTemplateColumns="1fr 1fr" gap="base">
          <s-date-field label="Start date" details="Empty = starts now" value={b.startsOn || ''} error={shown.startsOn} onChange={(e) => set({ startsOn: e.currentTarget.value })} />
          <s-date-field label="End date" details="Empty = no end" value={b.endsOn || ''} error={shown.endsOn} onChange={(e) => set({ endsOn: e.currentTarget.value })} />
        </s-grid>
        <s-text color="subdued">Store time ({timezone}). Both days are included. Today is {today}.</s-text>
      </s-section>

      <s-section heading="Cart label">
        <s-text-field
          label="What shoppers see on the discount"
          details='Optional, e.g. "Bundle: 2 for $100". Must contain the word Bundle. Empty = BUNDLE.'
          value={b.label || ''}
          error={shown.label}
          onInput={(e) => set({ label: e.currentTarget.value })}
        />
      </s-section>
    </s-page>
  );
}

// Example carts priced with the same function code that runs at checkout.
function Preview({ b, info }) {
  if (Object.keys(validate([{ ...b, id: 'preview', name: 'preview' }]).preview || {}).some((k) => ['price', 'tiers', 'quantity'].includes(k))) return null;
  const examples = [];
  if (b.type === 'fixed') {
    if (!b.components?.length || b.components.some((c) => info.variants[c.variantId]?.price == null)) return null;
    const lines = b.components.map((c, i) => ({ id: 'l' + i, variantId: c.variantId, quantity: c.quantity, cents: info.variants[c.variantId].price, collections: [] }));
    examples.push({ title: 'The whole set', lines, names: b.components.map((c) => `${c.quantity > 1 ? c.quantity + ' × ' : ''}${info.variants[c.variantId].name}`) });
  } else {
    const items = b.collectionId ? info.collections[b.collectionId]?.items : (b.productIds || []).map((id) => info.picked[id] && { id, ...info.picked[id] }).filter(Boolean);
    if (!items?.length) return null;
    const pool = [...items].sort((x, y) => x.min - y.min);
    const pick = (list, n) => Array.from({ length: n }, (_, i) => list[i % list.length]);
    const make = (list, price) => list.map((it, i) => ({ id: 'l' + i, variantId: 'v' + i, productId: it.id, quantity: 1, cents: it[price], collections: b.collectionId ? [b.collectionId] : [] }));
    if (b.type === 'tiered') {
      for (const t of [...b.tiers].sort((x, y) => x.quantity - y.quantity)) {
        const cheap = pick(pool, t.quantity);
        examples.push({ title: `Buy ${t.quantity} (cheapest)`, lines: make(cheap, 'min'), names: cheap.map((i) => i.title) });
      }
    } else {
      const n = b.quantity;
      if (!(n >= 2)) return null;
      const cheap = pick(pool, n);
      const dear = pick([...pool].reverse(), n);
      examples.push({ title: `The ${n} cheapest`, lines: make(cheap, 'min'), names: cheap.map((i) => i.title) });
      examples.push({ title: `The ${n} most expensive`, lines: make(dear, 'max'), names: dear.map((i) => i.title) });
    }
  }
  const live = { ...b, id: 'preview', active: true, startsOn: undefined, endsOn: undefined };
  return (
    <s-box padding="base" background="subdued" borderRadius="base">
      <s-stack gap="small">
        <s-text type="strong">Price preview</s-text>
        {examples.map((ex) => {
          const normal = ex.lines.reduce((s, l) => s + l.cents * l.quantity, 0);
          const r = planBundles(ex.lines, [live]);
          const off = Object.values(r).reduce((s, x) => s + x.cents, 0);
          return (
            <s-stack key={ex.title} gap="none">
              <s-text>
                {ex.title}: normally {money(normal)} → {off > 0 ? `pays ${money(normal - off)}, saves ${money(off)} (${Math.round((off / normal) * 100)}%)` : 'no saving, pays normal price'}
              </s-text>
              <s-text color="subdued">{ex.names.join(' + ')}</s-text>
            </s-stack>
          );
        })}
      </s-stack>
    </s-box>
  );
}

// Offer of a Mix & Match or fixed set: one of set price, % off or $ off (the other two are cleared).
function Offer({ b, set, error }) {
  const kind = offerKind(b);
  const field = { price: 'price', percent: 'percentOff', amount: 'amountOff' };
  const choose = (k) => set({ price: undefined, percentOff: undefined, amountOff: undefined, [field[k]]: '' });
  return (
    <s-stack gap="base">
      <s-choice-list label="Offer" values={[kind]} onChange={(e) => choose(e.currentTarget.values[0])}>
        <s-choice value="price">Bundle price (e.g. any 2 for $100)</s-choice>
        <s-choice value="percent">% off (e.g. any 3, 20% off)</s-choice>
        <s-choice value="amount">$ off (e.g. any 3, $30 off)</s-choice>
      </s-choice-list>
      {kind === 'price' && <s-money-field label="Bundle price" details="What the shopper pays for the whole bundle" value={b.price ?? ''} min={0.01} error={error} onInput={(e) => set({ price: e.currentTarget.value })} />}
      {kind === 'percent' && <s-number-field label="% off" details="Off the normal price of each full bundle, e.g. 20" suffix="%" value={b.percentOff ?? ''} min={1} max={100} step={0.5} error={error} onInput={(e) => set({ percentOff: e.currentTarget.value })} />}
      {kind === 'amount' && <s-money-field label="$ off" details="Taken off each full bundle, e.g. 30. Never more than the items cost." value={b.amountOff ?? ''} min={0.01} error={error} onInput={(e) => set({ amountOff: e.currentTarget.value })} />}
    </s-stack>
  );
}

// Volume tiers: buy N or more, X% off every item. Best tier for the shopper applies.
function Tiers({ b, set, error }) {
  const tiers = b.tiers || [];
  const put = (i, patch) => set({ tiers: tiers.map((t, k) => (k === i ? { ...t, ...patch } : t)) });
  return (
    <s-stack gap="small">
      <s-text color="subdued">When the cart has at least this many items from the list, every one of them gets the % off. The highest tier reached applies.</s-text>
      {tiers.map((t, i) => (
        <s-grid key={i} gridTemplateColumns="1fr 1fr auto" gap="small" alignItems="end">
          <s-number-field label={`Tier ${i + 1}: items`} value={Number.isFinite(t.quantity) ? String(t.quantity) : ''} min={2} step={1}
            onInput={(e) => put(i, { quantity: e.currentTarget.value === '' ? NaN : Number(e.currentTarget.value) })} />
          <s-number-field label="% off" suffix="%" value={t.percentOff ?? ''} min={1} max={100} step={0.5} onInput={(e) => put(i, { percentOff: e.currentTarget.value })} />
          <s-button variant="tertiary" icon="delete" accessibilityLabel={`Remove tier ${i + 1}`} onClick={() => set({ tiers: tiers.filter((_, k) => k !== i) })} />
        </s-grid>
      ))}
      {error && <s-text tone="critical">{error}</s-text>}
      <s-stack direction="inline">
        <s-button onClick={() => set({ tiers: [...tiers, { quantity: (tiers.at(-1)?.quantity || 1) + 1, percentOff: '' }] })}>Add tier</s-button>
      </s-stack>
    </s-stack>
  );
}

// Feature 1: a draft Shopify product for the set, with a grid image of its items, price = what the set costs.
function BundleProduct({ b, info, set }) {
  const [state, setState] = useState({ busy: false, image: '', done: null });
  const vs = (b.components || []).map((c) => info.variants[c.variantId]);
  const ready = vs.length > 0 && vs.every((v) => v && v.price != null);
  const normal = ready ? b.components.reduce((s, c, i) => s + vs[i].price * c.quantity, 0) : 0;
  const off = ready ? Object.values(planBundles(b.components.map((c, i) => ({ id: 'l' + i, variantId: c.variantId, quantity: c.quantity, cents: vs[i].price, collections: [] })),
    [{ ...b, id: 'p', active: true, startsOn: undefined, endsOn: undefined }])).reduce((s, x) => s + x.cents, 0) : 0;
  const priceCents = normal - off;
  const madeHere = !b.product || state.done?.handle === b.product || (info.productTags?.[b.product] || []).includes('pla-bundle');

  async function draw() {
    const png = await compositeImage(vs.map((v) => v.image));
    return { blob: new Blob([png], { type: 'image/png' }), url: dataUrl(png) };
  }
  async function preview() {
    setState((x) => ({ ...x, busy: true }));
    try {
      const { url } = await draw();
      setState((x) => ({ ...x, busy: false, image: url }));
    } catch (e) {
      setState((x) => ({ ...x, busy: false }));
      shopify.toast.show(errorText(e), { isError: true });
    }
  }
  async function make() {
    if (!b.name?.trim()) return shopify.toast.show('Give the bundle a name first: it becomes the product title.', { isError: true });
    if (!(off > 0)) return shopify.toast.show('Set a price or discount that saves something first: it becomes the product price.', { isError: true });
    setState((x) => ({ ...x, busy: true }));
    try {
      const { blob, url } = await draw();
      const resource = await uploadImage(gql, blob, `${b.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`);
      const items = b.components.map((c, i) => `<li>${c.quantity > 1 ? c.quantity + ' × ' : ''}${vs[i].name.replace(/</g, '&lt;')}</li>`).join('');
      const r = await saveBundleProduct(gql, { title: b.name.trim(), priceCents, handle: b.product, descriptionHtml: `<ul>${items}</ul>` }, resource);
      set({ product: r.handle });
      info.products[r.handle] = b.name.trim();
      info.productTags[r.handle] = ['bundle', 'pla-bundle'];
      setState({ busy: false, image: url, done: r });
      shopify.toast.show(r.created ? 'Draft product created. Save the bundle to link it.' : 'Bundle product updated');
    } catch (e) {
      setState((x) => ({ ...x, busy: false }));
      shopify.toast.show(permissionText(e, 'create products'), { isError: true });
    }
  }
  return (
    <s-box padding="base" background="subdued" borderRadius="base">
      <s-stack gap="small">
        <s-text type="strong">Bundle product</s-text>
        <s-text color="subdued">Makes a product for this set: its name, price {ready ? money(priceCents) : ''} and one image with all {vs.length} items. It's created as a draft; publish it yourself when it looks right. Its own Add to cart stays hidden; the set block sells the items.</s-text>
        {!madeHere && <s-text tone="caution">This set's product page wasn't made by the app, so it won't be changed. Remove it above to create a new one.</s-text>}
        <s-stack direction="inline" gap="small">
          <s-button onClick={preview} disabled={!ready || state.busy}>Preview image</s-button>
          <s-button variant="primary" onClick={make} loading={state.busy} disabled={!ready || !madeHere}>{b.product && madeHere ? 'Update bundle product' : 'Create bundle product (draft)'}</s-button>
          {state.done && <s-link href={`shopify:admin/products/${state.done.id.split('/').pop()}`}>Open product</s-link>}
        </s-stack>
        {state.image && <s-image src={state.image} alt={`Grid of the ${vs.length} items`} inlineSize="auto" aspectRatio="1/1" objectFit="contain" />}
      </s-stack>
    </s-box>
  );
}

// Feature 4: orders, units, revenue and savings per bundle over a date range (read_orders).
function Sales({ home, today, onBack }) {
  const [from, setFrom] = useState(today.slice(0, 8) + '01');
  const [to, setTo] = useState(today);
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function load() {
    if (!from || !to || to < from) return setErr('Choose a start date on or before the end date.');
    setBusy(true);
    setErr('');
    try {
      const { orders, truncated } = await loadOrders(gql, home.cfg, from, nextDay(to));
      setRes({ ...salesByBundle(orders, home.cfg, home.timezone), truncated, count: orders.length });
    } catch (e) {
      setErr(permissionText(e, 'read orders'));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { load(); }, []);
  const rows = res ? [...res.rows, ...(res.other.orders ? [res.other] : [])] : [];
  return (
    <s-page heading="Sales per bundle">
      <s-button slot="breadcrumb-actions" onClick={onBack}>Bundles</s-button>
      <s-section>
        <s-stack gap="base">
          <s-grid gridTemplateColumns="1fr 1fr auto" gap="base" alignItems="end">
            <s-date-field label="From" value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
            <s-date-field label="To" value={to} onChange={(e) => setTo(e.currentTarget.value)} />
            <s-button variant="primary" onClick={load} loading={busy}>Show</s-button>
          </s-grid>
          <s-text color="subdued">Store time ({home.timezone}), both days included. Shopify keeps the last 60 days of orders for apps.</s-text>
          {err && <s-banner tone="critical">{err}</s-banner>}
        </s-stack>
      </s-section>
      {res && (
        <s-section padding="none" accessibilityLabel="Sales per bundle">
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Bundle</s-table-header>
              <s-table-header format="numeric">Orders</s-table-header>
              <s-table-header format="numeric">Units</s-table-header>
              <s-table-header format="numeric">Revenue</s-table-header>
              <s-table-header format="numeric">Savings given</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {rows.map((r) => (
                <s-table-row key={r.id}>
                  <s-table-cell>{r.name}</s-table-cell>
                  <s-table-cell>{r.orders}</s-table-cell>
                  <s-table-cell>{r.units}</s-table-cell>
                  <s-table-cell>{money(r.revenue)}</s-table-cell>
                  <s-table-cell>{money(r.savings)}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
          <s-box padding="base">
            <s-text color="subdued">
              {res.count} orders read{res.truncated ? ' (first 1,000 only: choose a shorter range)' : ''}. Revenue is what shoppers paid for the bundle items.
              Fast Bundle also names its discount BUNDLE; while it's on, give each bundle its own cart label to keep them apart.
            </s-text>
          </s-box>
        </s-section>
      )}
    </s-page>
  );
}
