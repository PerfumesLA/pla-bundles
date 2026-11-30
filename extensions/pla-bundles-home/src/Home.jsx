// Apps > PLA Bundles. The whole app for the store team: a list of bundles, create / edit / pause / duplicate / delete,
// price preview with the same math as checkout, and the bundle discount's on/off and audience.
// Data: the PLA Bundles discount's metafield ($app / function-configuration), the same JSON as config/bundles.json.
import '@shopify/ui-extensions/preact';
import { render } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import { validate, priceWarning, displayName, newId, isActive, cents, money, status, todayIn, rule, dates, duplicate } from '../../../lib/config.js';
import { planBundles } from '../../pla-bundle-discount/src/bundles.js';
import { loadHome, saveBundles, setEngine, loadInfo, wanted, publishStorefront } from './api.js';

export default async () => {
  render(<App />, document.body);
};

const gql = (query, options) => shopify.query(query, options);
const TYPE = { mix: 'Mix & Match', fixed: 'Fixed set' };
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
  const [info, setInfo] = useState({ variants: {}, collections: {}, picked: {}, products: {} });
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
  const missingHandles = need.handles.filter((h) => !info.products[h]);
  const key = missing.join() + '|' + missingHandles.join();
  useEffect(() => {
    if (key === '|') return;
    loadInfo(gql, missing, missingHandles)
      .then((got) => setInfo((s) => ({
        variants: { ...s.variants, ...got.variants },
        collections: { ...s.collections, ...got.collections },
        picked: { ...s.picked, ...got.picked },
        products: { ...s.products, ...got.products, ...Object.fromEntries(missingHandles.filter((h) => !got.products[h]).map((h) => [h, h])) },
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

  if (view.name === 'pick-type') {
    const start = (type) => {
      const blank = type === 'mix'
        ? { id: '', name: '', type, price: '', quantity: 2, collectionId: '' }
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
      <s-button slot="secondary-actions" onClick={refresh}>Refresh</s-button>

      <s-stack gap="base">
        {home.loadError && <s-banner tone="critical" heading="Can't read the bundles">{home.loadError}</s-banner>}
        <EngineBanner home={home} busy={busy} setBusy={setBusy} refresh={refresh} />

        <s-section padding="none" accessibilityLabel="Bundles">
          {bundles.length === 0 ? (
            <s-box padding="large">
              <s-stack gap="small" alignItems="center">
                <s-heading>No bundles yet</s-heading>
                <s-paragraph color="subdued">Create a Mix &amp; Match (any N for one price) or a fixed set.</s-paragraph>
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
  if (b.type !== 'mix') {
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
    for (const k of ['label', 'startsOn', 'endsOn', 'product']) if (!clean[k]) delete clean[k];
    if (!clean.extras?.length) delete clean.extras;
    if (clean.active) delete clean.active; // missing = on, like older configs
    if (clean.type === 'mix') {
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
  const usePicked = b.type === 'mix' && !b.collectionId && (b.productIds?.length || b._picking);

  return (
    <s-page heading={isNew ? `New ${TYPE[b.type]}` : displayName(initial)}>
      <s-button slot="breadcrumb-actions" onClick={onCancel}>Bundles</s-button>
      <s-button slot="primary-action" variant="primary" onClick={save} loading={busy} disabled={!canSave}>Save</s-button>
      <s-button slot="secondary-actions" onClick={onCancel}>Cancel</s-button>

      <s-section heading="Bundle">
        <s-stack gap="base">
          <s-text-field label="Name" details="Shown in this list and as the title of the storefront block, e.g. 2 x $100" value={b.name} error={shown.name} onInput={(e) => set({ name: e.currentTarget.value })} />
          <s-switch label="On" details="Turn off to pause the bundle without deleting it" checked={b.active} onChange={(e) => set({ active: e.currentTarget.checked })} />
        </s-stack>
      </s-section>

      {b.type === 'mix' ? (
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
            <s-number-field
              label="How many items make one bundle"
              value={Number.isFinite(b.quantity) ? String(b.quantity) : ''}
              min={2}
              step={1}
              error={shown.quantity}
              onInput={(e) => set({ quantity: e.currentTarget.value === '' ? NaN : Number(e.currentTarget.value) })}
            />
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
          </s-stack>
        </s-section>
      )}

      <s-section heading="Price">
        <s-stack gap="base">
          <s-money-field label="Bundle price" details="What the shopper pays for the whole bundle" value={b.price} min={0.01} error={shown.price} onInput={(e) => set({ price: e.currentTarget.value })} />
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
  const p = cents(b.price);
  if (!(p > 0)) return null;
  const examples = [];
  if (b.type === 'fixed') {
    if (!b.components?.length || b.components.some((c) => info.variants[c.variantId]?.price == null)) return null;
    const lines = b.components.map((c, i) => ({ id: 'l' + i, variantId: c.variantId, quantity: c.quantity, cents: info.variants[c.variantId].price, collections: [] }));
    examples.push({ title: 'The whole set', lines, names: b.components.map((c) => `${c.quantity > 1 ? c.quantity + ' × ' : ''}${info.variants[c.variantId].name}`) });
  } else {
    const items = b.collectionId ? info.collections[b.collectionId]?.items : (b.productIds || []).map((id) => info.picked[id] && { id, ...info.picked[id] }).filter(Boolean);
    const n = b.quantity;
    if (!items?.length || !(n >= 2)) return null;
    const pool = [...items].sort((x, y) => x.min - y.min);
    const pick = (list) => Array.from({ length: n }, (_, i) => list[i % list.length]);
    const make = (list, price) => list.map((it, i) => ({ id: 'l' + i, variantId: 'v' + i, productId: it.id, quantity: 1, cents: it[price], collections: b.collectionId ? [b.collectionId] : [] }));
    const cheap = pick(pool);
    const dear = pick([...pool].reverse());
    examples.push({ title: `The ${n} cheapest`, lines: make(cheap, 'min'), names: cheap.map((i) => i.title) });
    examples.push({ title: `The ${n} most expensive`, lines: make(dear, 'max'), names: dear.map((i) => i.title) });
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
