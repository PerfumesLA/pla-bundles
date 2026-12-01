// Grid image of a fixed set's items for its bundle product (feature 1).
// The app home runs in Shopify's sandboxed worker: no canvas, no OffscreenCanvas, no FileReader. So the pixels are done
// by hand: the Shopify CDN sends each item as a PNG already sized to its cell, we decode it, paste it on white and encode one PNG.
import { unzlibSync, zlibSync } from 'fflate';

// urls: the items' image URLs (Shopify CDN, CORS-enabled). Returns a size x size PNG as Uint8Array.
export async function compositeImage(urls, size = 1200, get = fetch) {
  const list = urls.filter(Boolean);
  if (!list.length) throw new Error('None of the set’s products has an image yet.');
  const at = gridLayout(list.length, size);
  const cell = at[0].cell;
  const imgs = await Promise.all(list.map(async (u) => {
    const r = await get(`${u}${u.includes('?') ? '&' : '?'}width=${cell}&height=${cell}&format=png`);
    if (!r.ok) throw new Error('A product image could not be loaded. Try again.');
    return decodePng(new Uint8Array(await r.arrayBuffer()));
  }));
  const px = new Uint8Array(size * size * 3).fill(255);
  imgs.forEach((img, i) => {
    const { x, y } = at[i];
    const k = Math.min(1, cell / img.width, cell / img.height); // contain; the CDN already fits it, this is a guard
    const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
    const ox = x + Math.floor((cell - w) / 2), oy = y + Math.floor((cell - h) / 2);
    for (let r = 0; r < h; r++) {
      const sr = Math.min(img.height - 1, Math.floor(r / k));
      for (let c = 0; c < w; c++) {
        const s = (sr * img.width + Math.min(img.width - 1, Math.floor(c / k))) * 4, d = ((oy + r) * size + ox + c) * 3, a = img.rgba[s + 3];
        for (let ch = 0; ch < 3; ch++) px[d + ch] = (img.rgba[s + ch] * a + 255 * (255 - a) + 127) / 255; // on white
      }
    }
  });
  return encodePng(px, size, size);
}

// Where each image goes: [{x, y, cell}], square cells, last row centred.
export function gridLayout(n, size = 1200) {
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const pad = Math.round(size * 0.02);
  const cell = Math.floor((size - pad * (cols + 1)) / cols);
  const top = Math.round((size - (rows * cell + (rows - 1) * pad)) / 2);
  return Array.from({ length: n }, (_, i) => {
    const row = Math.floor(i / cols);
    const inRow = row === rows - 1 ? n - row * cols : cols;
    const left = Math.round((size - (inRow * cell + (inRow - 1) * pad)) / 2);
    return { x: left + (i % cols) * (cell + pad), y: top + row * (cell + pad), cell };
  });
}

// 8-bit, non-interlaced PNG (what the Shopify CDN sends) -> { width, height, rgba }.
export function decodePng(buf) {
  const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
  if (SIG.some((b, i) => buf[i] !== b)) throw new Error('A product image is not a PNG.');
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let width = 0, height = 0, depth = 0, type = 0, interlace = 0, palette = null, trns = null;
  const idat = [];
  for (let p = 8; p < buf.length;) {
    const len = dv.getUint32(p), name = String.fromCharCode(...buf.subarray(p + 4, p + 8)), data = buf.subarray(p + 8, p + 8 + len);
    if (name === 'IHDR') { width = dv.getUint32(p + 8); height = dv.getUint32(p + 12); depth = data[8]; type = data[9]; interlace = data[12]; }
    else if (name === 'PLTE') palette = data;
    else if (name === 'tRNS') trns = data;
    else if (name === 'IDAT') idat.push(data);
    else if (name === 'IEND') break;
    p += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (depth !== 8 || interlace || !ch || (type === 3 && !palette)) throw new Error('A product image has a format the app can’t read.');
  const z = new Uint8Array(idat.reduce((s, d) => s + d.length, 0));
  idat.reduce((o, d) => (z.set(d, o), o + d.length), 0);
  const raw = unzlibSync(z), stride = width * ch, rows = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), o = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? rows[o + i - ch] : 0, b = y ? rows[o - stride + i] : 0, c = i >= ch && y ? rows[o - stride + i - ch] : 0;
      let v = src[i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      rows[o + i] = v;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const s = i * ch, d = i * 4;
    if (type === 3) { const e = rows[s]; rgba.set(palette.subarray(e * 3, e * 3 + 3), d); rgba[d + 3] = trns && e < trns.length ? trns[e] : 255; }
    else if (type < 4 && ch === 1) { rgba.fill(rows[s], d, d + 3); rgba[d + 3] = 255; }
    else if (type === 4) { rgba.fill(rows[s], d, d + 3); rgba[d + 3] = rows[s + 1]; }
    else { rgba[d] = rows[s]; rgba[d + 1] = rows[s + 1]; rgba[d + 2] = rows[s + 2]; rgba[d + 3] = ch === 4 ? rows[s + 3] : 255; }
  }
  return { width, height, rgba };
}

// RGB pixels -> PNG bytes ("Up" filter on every row).
export function encodePng(rgb, width, height) {
  const stride = width * 3, raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 2;
    for (let i = 0; i < stride; i++) raw[y * (stride + 1) + 1 + i] = rgb[y * stride + i] - (y ? rgb[(y - 1) * stride + i] : 0);
  }
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, width); new DataView(ihdr.buffer).setUint32(4, height);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlibSync(raw, { level: 6 })), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  parts.reduce((o, p) => (out.set(p, o), o + p.length), 0);
  return out;
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function chunk(name, data) {
  const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = name.charCodeAt(i);
  out.set(data, 8);
  let c = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++) c = CRC[(c ^ out[i]) & 0xff] ^ (c >>> 8);
  dv.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0);
  return out;
}

// Bytes -> data: URL for the preview (no FileReader / btoa needed).
export function dataUrl(bytes, type = 'image/png') {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    s += A[n >> 18 & 63] + A[n >> 12 & 63] + (i + 1 < bytes.length ? A[n >> 6 & 63] : '=') + (i + 2 < bytes.length ? A[n & 63] : '=');
  }
  return `data:${type};base64,${s}`;
}
