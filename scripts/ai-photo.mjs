#!/usr/bin/env node
// AI product photo for a bundle: all its items together on white, studio light, made by Google Gemini from the real product images.
// Runs on a person's computer, never in the app (the app is static and would expose the key). A human approves every photo.
//
//   node scripts/ai-photo.mjs <bundle-id>                 candidates for a bundle in config/bundles.json
//   node scripts/ai-photo.mjs --variants <id,id,...>      candidates for a list of variant ids (numbers or gids)
//        [--flash 2] [--pro 1]                            how many candidates per model (default 2 fast + 1 pro)
//   node scripts/ai-photo.mjs --review <run folder>       redraws review.html with notes.json (pre-check notes per candidate)
//   node scripts/ai-photo.mjs --upload <file> --product <id> [--approve]
//                                                         adds an APPROVED image to a DRAFT bundle product; dry run without --approve
//
// Key: GEMINI_API_KEY in ~/.config/pla/gemini.env (read at runtime, never printed or saved). Output: ai-photos/<bundle>/<time>/ (gitignored).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, dirname, basename, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gridLayout } from '../extensions/pla-bundles-home/src/image.js';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHOP = 'perfumes-los-angeles.myshopify.com';
const MAX_INPUTS = 14; // Gemini 3 image models take at most 14 reference images; above that we send one grid.
// Prices: ai.google.dev/gemini-api/docs/pricing (read 2026-11-30), Standard tier, per 1M tokens.
const MODELS = {
  flash: { id: 'gemini-3.1-flash-image', in: 0.5, outImage: 60, outText: 3 },
  pro: { id: 'gemini-3-pro-image', in: 2, outImage: 120, outText: 12 },
};

export const PROMPT = (n, list) => `You are a product photographer retouching for an e-commerce store. The ${n > 1 ? 'attached images show' : 'attached image shows'} the real products of one gift set${list.grid ? ' (one reference sheet with every product in a grid)' : ''}:
${list.items}

Make ONE photo of the whole set: every product above, together, as a professional e-commerce group shot.
Hard rules, no exceptions:
- Keep every bottle, box, cap, label, logo, text and color EXACTLY as in the reference images: same shapes, same proportions, same lettering, same colors. Do not redraw, translate, restyle or "improve" any label or text.
- Exactly ${list.count} products: no product missing, none duplicated, nothing added. No props, flowers, ribbons, gift boxes, extra bottles, people, text, watermark or logo of your own.
- If a product image shows a bottle with its box, keep both; if it shows only a bottle, show only the bottle.
- Pure white background #FFFFFF, seamless, edge to edge. Soft, natural contact shadow under each product. Even, soft studio lighting, no colored light, no reflections that hide a label.
- Arrange them as a tidy group (front row smaller, back row taller, slight overlap allowed only if no label is covered), all labels facing the camera and readable, the whole set inside the frame with a small white margin.
- Square image.`;

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const has = (name) => args.includes(name);

if (has('--upload')) await upload(opt('--upload'), opt('--product'), has('--approve'));
else if (has('--self-test')) selfTest();
else if (has('--review')) rerender(opt('--review'));
else await generate();

// ---------- generate ----------
async function generate() {
  const key = loadKey();
  let bundleId, gids;
  if (has('--variants')) {
    gids = opt('--variants').split(',').map((s) => s.trim()).filter(Boolean)
      .map((s) => (s.startsWith('gid://') ? s : `gid://shopify/ProductVariant/${s}`));
    bundleId = opt('--name', 'variants');
  } else {
    bundleId = args.find((a) => !a.startsWith('--'));
    if (!bundleId) usage();
    const cfg = JSON.parse(readFileSync(join(APP, 'config/bundles.json'), 'utf8'));
    const b = cfg.bundles.find((x) => x.id === bundleId);
    if (!b) die(`No bundle "${bundleId}" in config/bundles.json. Ids: ${cfg.bundles.map((x) => x.id).join(', ')}`);
    // Fixed set: its components (the free gift in `extras` is not in the photo). Mix: every product it picks from.
    gids = b.type === 'fixed'
      ? b.components.flatMap((c) => Array(c.quantity || 1).fill(c.variantId))
      : (b.productIds || []);
    if (!gids.length) die(`Bundle "${bundleId}" has no components or picked products (a collection-based mix needs --variants).`);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = join(APP, 'ai-photos', bundleId, stamp);
  mkdirSync(join(dir, 'source'), { recursive: true });
  const t0 = Date.now();

  // 1. Real product images (the original file on Shopify's CDN is the largest available).
  const items = await productImages(gids);
  const sources = [];
  for (const [i, it] of items.entries()) {
    const buf = await get(it.url);
    const file = `source/${String(i + 1).padStart(2, '0')}${extname(new URL(it.url).pathname) || '.jpg'}`;
    writeFileSync(join(dir, file), buf);
    sources.push({ ...it, file, mime: mimeOf(file), b64: buf.toString('base64') });
  }
  const count = gids.length;
  const listText = items.map((it, i) => `${i + 1}. ${it.title}${it.quantity > 1 ? ` (x${it.quantity}, show ${it.quantity})` : ''}`).join('\n');

  // Fallback: more images than the model takes → one grid image (same layout as the app's bundle image).
  let parts, grid = false;
  if (sources.length > MAX_INPUTS) {
    grid = true;
    const gridFile = buildGrid(dir, sources.map((s) => s.file));
    parts = [{ inlineData: { mimeType: 'image/jpeg', data: readFileSync(join(dir, gridFile)).toString('base64') } }];
  } else {
    parts = sources.map((s) => ({ inlineData: { mimeType: s.mime, data: s.b64 } }));
  }
  const prompt = PROMPT(sources.length, { items: listText, count, grid });
  parts.push({ text: prompt });
  writeFileSync(join(dir, 'prompt.txt'), prompt);

  // 2-3. Candidates, fast model first.
  const plan = [...Array(+opt('--flash', 2)).fill('flash'), ...Array(+opt('--pro', 1)).fill('pro')];
  const candidates = [];
  for (const [i, m] of plan.entries()) {
    const started = Date.now();
    process.stdout.write(`candidate ${i + 1}/${plan.length} (${MODELS[m].id})… `);
    try {
      const r = await gemini(key, MODELS[m].id, parts);
      const file = `candidate-${i + 1}-${m}.${r.mime.split('/')[1] === 'jpeg' ? 'jpg' : r.mime.split('/')[1]}`;
      writeFileSync(join(dir, file), Buffer.from(r.data, 'base64'));
      const cost = costOf(MODELS[m], r.usage);
      candidates.push({ file, model: MODELS[m].id, seconds: Math.round((Date.now() - started) / 1000), cost, usage: r.usage, note: r.text });
      console.log(`${file} ${candidates.at(-1).seconds}s ~$${cost.toFixed(3)}`);
    } catch (e) {
      candidates.push({ model: MODELS[m].id, error: e.message });
      console.log(`failed: ${e.message}`);
    }
  }

  const meta = {
    bundle: bundleId, created: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), grid,
    totalCost: +candidates.reduce((s, c) => s + (c.cost || 0), 0).toFixed(3),
    sources: sources.map(({ b64, ...s }) => s), candidates,
  };
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  writeFileSync(join(dir, 'review.html'), reviewHtml(meta));
  console.log(`\n${candidates.filter((c) => c.file).length} candidates, ${meta.seconds}s, ~$${meta.totalCost}\nReview: ${join(dir, 'review.html')}`);
}

function loadKey() {
  const f = join(homedir(), '.config/pla/gemini.env');
  if (!existsSync(f)) die(`Missing ${f} (one line: GEMINI_API_KEY=...)`);
  const m = readFileSync(f, 'utf8').match(/^\s*(?:export\s+)?GEMINI_API_KEY\s*=\s*["']?([^"'\s]+)/m);
  if (!m) die(`No GEMINI_API_KEY in ${f}`);
  return m[1];
}

// Storefront API without a token (public product data only): variant or product gid → title + original image URL.
async function productImages(gids) {
  const uniq = [...new Set(gids)];
  const query = `query($ids:[ID!]!){ nodes(ids:$ids){
    ... on ProductVariant { id image{url width} product{ title featuredImage{url width} } }
    ... on Product { id title featuredImage{url width} } } }`;
  const r = await fetch(`https://${SHOP}/api/2026-07/graphql.json`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables: { ids: uniq } }),
  });
  const j = await r.json();
  if (!r.ok || j.errors) die(`Storefront lookup failed: ${JSON.stringify(j.errors || r.status)}`);
  return uniq.map((id, i) => {
    const n = j.data.nodes[i];
    if (!n) die(`${id} not found on the online store (unpublished or deleted).`);
    const title = n.product?.title || n.title;
    const url = (n.image || n.product?.featuredImage || n.featuredImage)?.url;
    if (!url) die(`${title} has no image.`);
    return { id, title, quantity: gids.filter((g) => g === id).length, url: url.split('?')[0] };
  });
}

// shortcut: grid drawn with Python's Pillow (on the Mac already) because the app has no Node image library; swap for sharp if it is ever installed.
function buildGrid(dir, files) {
  const size = 2048;
  const at = gridLayout(files.length, size);
  const py = `import json,sys
from PIL import Image
d=json.loads(sys.argv[1]); c=Image.new('RGB',(d['size'],d['size']),'white')
for f,a in zip(d['files'],d['at']):
  im=Image.open(f).convert('RGBA'); im.thumbnail((a['cell'],a['cell']), Image.LANCZOS)
  c.paste(im,(a['x']+(a['cell']-im.width)//2,a['y']+(a['cell']-im.height)//2),im)
c.save(d['out'],quality=92)`;
  const out = 'source/grid.jpg';
  const r = spawnSync('python3', ['-c', py, JSON.stringify({ size, at, files: files.map((f) => join(dir, f)), out: join(dir, out) })], { encoding: 'utf8', cwd: APP }); // not -I: Pillow is often a user install; cwd is the app, never the download folder
  if (r.status !== 0) die(`Grid failed (needs python3 with Pillow): ${r.stderr}`);
  return out;
}

async function gemini(key, model, parts) {
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '1:1', imageSize: '2K' } },
  };
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if ((r.status === 429 || r.status >= 500) && attempt < 3) { await new Promise((ok) => setTimeout(ok, 5000 * attempt)); continue; }
    if (!r.ok) throw new Error(`${r.status} ${j.error?.message || ''}`.trim());
    const out = j.candidates?.[0]?.content?.parts || [];
    const img = out.find((p) => p.inlineData && !p.thought);
    if (!img) throw new Error(`no image (finishReason ${j.candidates?.[0]?.finishReason || j.promptFeedback?.blockReason || '?'})`);
    return { data: img.inlineData.data, mime: img.inlineData.mimeType, usage: j.usageMetadata, text: out.filter((p) => p.text && !p.thought).map((p) => p.text).join(' ') };
  }
}

// Estimate from the response's token counts: input + image output + text/thinking output.
export function costOf(m, u = {}) {
  const imageOut = (u.candidatesTokensDetails || []).filter((d) => d.modality === 'IMAGE').reduce((s, d) => s + d.tokenCount, 0);
  const textOut = (u.candidatesTokenCount || 0) - imageOut + (u.thoughtsTokenCount || 0);
  return ((u.promptTokenCount || 0) * m.in + imageOut * m.outImage + textOut * m.outText) / 1e6;
}

function reviewHtml(meta) {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const n = meta.sources.reduce((s, x) => s + x.quantity, 0);
  const checks = [`Labels, logos and text identical to the source?`, `All ${n} bottles present, none duplicated?`, `Nothing invented (props, extra bottles, text)?`, `Pure white background, soft shadow, sharp?`];
  const notes = meta.notes || {};
  const cand = meta.candidates.map((c, i) => c.file ? `
    <figure class="cand"><a href="${esc(c.file)}" target="_blank"><img src="${esc(c.file)}" alt="Candidate ${i + 1}"></a>
      <figcaption><b>Candidate ${i + 1}</b> · ${esc(c.model)} · ${c.seconds}s · ~$${c.cost.toFixed(3)}
      ${notes[c.file] ? `<p class="note"><b>Pre-check (Claude, not an approval):</b> ${esc(notes[c.file])}</p>` : ''}
      ${checks.map((q) => `<label><input type="checkbox"> ${esc(q)}</label>`).join('')}
      <label><input type="checkbox"> <b>Approved</b> (only if every box above is ticked)</label></figcaption></figure>`
    : `<figure class="cand"><figcaption><b>Candidate ${i + 1}</b> · ${esc(c.model)} · failed: ${esc(c.error)}</figcaption></figure>`).join('');
  const src = meta.sources.map((s) => `<figure><img src="${esc(s.file)}" alt=""><figcaption>${esc(s.title)}${s.quantity > 1 ? ` ×${s.quantity}` : ''}</figcaption></figure>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AI photo review · ${esc(meta.bundle)}</title><style>
body{font:15px/1.45 system-ui,sans-serif;margin:24px;color:#111;background:#f4f4f2}h1{font-size:22px;margin:0 0 4px}
.rule{background:#fff3cd;border:1px solid #e0c36a;padding:10px 14px;border-radius:8px;max-width:900px}
.cands{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:16px;margin:16px 0}
.cand{margin:0;background:#fff;border-radius:10px;padding:10px}.cand img{width:100%;display:block;border:1px solid #ddd}
.cand label{display:block;margin:4px 0}.note{background:#eef4ff;padding:6px 8px;border-radius:6px}
.src{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:10px}.src figure{margin:0;background:#fff;padding:6px;border-radius:8px;font-size:12px}
.src img{width:100%;display:block}</style></head><body>
<h1>${esc(meta.bundle)}: AI product photo candidates</h1>
<p>${meta.candidates.filter((c) => c.file).length} candidates · ${n} items · ${meta.grid ? 'sent as one grid image (over 14 images)' : 'sent as separate images'} · ${meta.seconds}s · ~$${meta.totalCost} · ${esc(meta.created)}</p>
<p class="rule"><b>Review rule:</b> an image is used only if a person compares it with the real photos below and every box is ticked.
Zoom in (click the image) and read each label letter by letter. Any doubt = reject. Upload: <code>node scripts/ai-photo.mjs --upload &lt;file&gt; --product &lt;draft product id&gt; --approve</code></p>
<div class="cands">${cand}</div><h2>Real product images (source)</h2><div class="src">${src}</div></body></html>`;
}

// Re-draws review.html after a pre-check: notes.json = {"candidate-1-flash.png": "what is wrong or right"}.
function rerender(dir) {
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
  if (existsSync(join(dir, 'notes.json'))) meta.notes = JSON.parse(readFileSync(join(dir, 'notes.json'), 'utf8'));
  writeFileSync(join(dir, 'review.html'), reviewHtml(meta));
  console.log(join(dir, 'review.html'));
}

// ---------- upload (approved image → draft bundle product) ----------
async function upload(file, product, approve) {
  if (!file || !product) usage();
  if (!existsSync(file)) die(`No file ${file}`);
  const productId = product.startsWith('gid://') ? product : `gid://shopify/Product/${product}`;
  const size = readFileSync(file).length;
  console.log(`Image: ${file} (${Math.round(size / 1024)} KB)\nProduct: ${productId} (must be a DRAFT)\nSteps: check status=DRAFT → stagedUploadsCreate → upload file → productCreateMedia.`);
  if (!approve) {
    console.log('\nDry run: nothing uploaded. Add --approve after a person approved the image in review.html.');
    return;
  }
  const token = await appToken();
  const gql = async (query, variables) => {
    const r = await fetch(`https://${SHOP}/admin/api/2026-07/graphql.json`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token }, body: JSON.stringify({ query, variables }),
    });
    const j = await r.json();
    if (j.errors) die(JSON.stringify(j.errors));
    return j.data;
  };
  const { product: p } = await gql('query($id:ID!){ product(id:$id){ title status } }', { id: productId });
  if (!p) die('Product not found.');
  if (p.status !== 'DRAFT') die(`"${p.title}" is ${p.status}, not DRAFT. Upload only to a draft bundle product.`);
  const mime = mimeOf(file);
  const s = await gql(`mutation($i:[StagedUploadInput!]!){ stagedUploadsCreate(input:$i){ stagedTargets{ url resourceUrl parameters{ name value } } userErrors{ message } } }`,
    { i: [{ resource: 'IMAGE', filename: basename(file), mimeType: mime, httpMethod: 'POST', fileSize: String(size) }] });
  const t = s.stagedUploadsCreate.stagedTargets?.[0];
  if (!t) die(JSON.stringify(s.stagedUploadsCreate.userErrors));
  const form = new FormData();
  for (const { name, value } of t.parameters) form.append(name, value);
  form.append('file', new Blob([readFileSync(file)], { type: mime }), basename(file));
  const up = await fetch(t.url, { method: 'POST', body: form });
  if (!up.ok) die(`Upload failed: ${up.status}`);
  const m = await gql(`mutation($id:ID!,$media:[CreateMediaInput!]!){ productCreateMedia(productId:$id, media:$media){ media{ id status } mediaUserErrors{ message } } }`,
    { id: productId, media: [{ originalSource: t.resourceUrl, mediaContentType: 'IMAGE', alt: `${p.title}: all items of the set` }] });
  console.log(JSON.stringify(m.productCreateMedia, null, 2));
}

// Same as scripts/run.sh: the app's own token by client credentials; the secret is typed, never saved or printed.
async function appToken() {
  const clientId = readFileSync(join(APP, 'shopify.app.toml'), 'utf8').match(/^client_id = "(.*)"/m)?.[1];
  const r = spawnSync('bash', ['-c', 'read -r -s -p "Client secret de PLA Bundles (Dev Dashboard > Credentials): " S </dev/tty; echo >&2; printf %s "$S"'], { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
  const res = await fetch(`https://${SHOP}/admin/oauth/access_token`, {
    method: 'POST', body: new URLSearchParams({ client_id: clientId, client_secret: r.stdout, grant_type: 'client_credentials' }),
  });
  const j = await res.json();
  if (!j.access_token) die('Could not get the app token (wrong secret?).');
  return j.access_token;
}

// ---------- helpers ----------
async function get(url) {
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(url);
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    if (attempt >= 3) die(`Download failed ${r.status}: ${url}`);
    await new Promise((ok) => setTimeout(ok, 2000 * attempt));
  }
}
function mimeOf(f) { return { '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' }[extname(f).toLowerCase()] || 'image/jpeg'; }
function die(msg) { console.error(msg); process.exit(1); }
function usage() { die('Usage: node scripts/ai-photo.mjs <bundle-id> | --variants <id,...> [--flash 2] [--pro 1]\n       node scripts/ai-photo.mjs --upload <file> --product <id> [--approve]'); }

function selfTest() {
  const assert = (ok, m) => { if (!ok) die(`self-test failed: ${m}`); };
  const c = costOf(MODELS.pro, { promptTokenCount: 1000, candidatesTokenCount: 1120, thoughtsTokenCount: 100, candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }] });
  assert(Math.abs(c - (1000 * 2 + 1120 * 120 + 100 * 12) / 1e6) < 1e-9, 'cost');
  assert(PROMPT(2, { items: '1. A\n2. B', count: 2 }).includes('Exactly 2 products'), 'prompt count');
  assert(!reviewHtml({ bundle: '<x>', created: '', seconds: 1, totalCost: 0, sources: [], candidates: [] }).includes('<x>'), 'escape');
  console.log('self-test ok');
}
