// Grid image of a fixed set's items for its bundle product (feature 1). Runs in the app home (a web worker): OffscreenCanvas.
// urls: the items' image URLs (Shopify CDN, CORS-enabled). Returns a 1200 x 1200 JPEG Blob on white.
export async function compositeImage(urls, size = 1200) {
  if (typeof OffscreenCanvas === 'undefined') throw new Error('This browser can’t draw the bundle image. Use a recent Chrome, Edge or Safari.');
  const list = urls.filter(Boolean);
  if (!list.length) throw new Error('None of the set’s products has an image yet.');
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  const bitmaps = await Promise.all(list.map(async (u) => {
    const r = await fetch(u.includes('?') ? `${u}&width=600` : `${u}?width=600`);
    if (!r.ok) throw new Error('A product image could not be loaded. Try again.');
    return createImageBitmap(await r.blob());
  }));
  const at = gridLayout(bitmaps.length, size);
  bitmaps.forEach((img, i) => {
    const { x, y, cell } = at[i];
    const k = Math.min(cell / img.width, cell / img.height); // contain
    const w = img.width * k, h = img.height * k;
    ctx.drawImage(img, x + (cell - w) / 2, y + (cell - h) / 2, w, h);
  });
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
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
