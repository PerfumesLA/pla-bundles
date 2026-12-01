import { test, expect } from 'vitest';
import { compositeImage, decodePng, encodePng, dataUrl } from '../extensions/pla-bundles-home/src/image.js';

const solid = (w, h, [r, g, b]) => encodePng(new Uint8Array(w * h * 3).map((_, i) => [r, g, b][i % 3]), w, h);
test('PNG encode -> decode round trip, every filter path through Up rows', () => {
  const w = 7, h = 5, rgb = new Uint8Array(w * h * 3).map((_, i) => (i * 37) & 255);
  const d = decodePng(encodePng(rgb, w, h));
  expect([d.width, d.height]).toEqual([w, h]);
  for (let i = 0; i < w * h; i++) expect([...d.rgba.subarray(i * 4, i * 4 + 4)]).toEqual([...rgb.subarray(i * 3, i * 3 + 3), 255]);
});

test('grid: two items side by side on white, sized by the CDN cell', async () => {
  const urls = ['https://cdn/a.jpg?v=1', 'https://cdn/b.jpg'];
  const asked = [];
  const get = async (u) => { asked.push(u); const red = u.includes('/a.'); const n = Number(new URL(u).searchParams.get('width')); return { ok: true, arrayBuffer: async () => solid(n, Math.round(n / 2), red ? [255, 0, 0] : [0, 0, 255]).buffer }; };
  const out = decodePng(await compositeImage(urls, 100, get));
  expect(asked[0]).toMatch(/\?v=1&width=\d+&height=\d+&format=png$/);
  expect(asked[1]).toMatch(/b\.jpg\?width=/);
  const at = (x, y) => [...out.rgba.subarray((y * 100 + x) * 4, (y * 100 + x) * 4 + 3)];
  expect(at(0, 0)).toEqual([255, 255, 255]);
  expect(at(25, 50)).toEqual([255, 0, 0]);
  expect(at(75, 50)).toEqual([0, 0, 255]);
  expect(at(25, 10)).toEqual([255, 255, 255]); // letterbox above a wide image
});

test('a failed image load stops with a clear message', async () => {
  await expect(compositeImage(['https://cdn/x.jpg'], 100, async () => ({ ok: false }))).rejects.toThrow(/could not be loaded/);
  await expect(compositeImage([null], 100)).rejects.toThrow(/has an image/);
});

test('dataUrl is standard base64', () => {
  expect(dataUrl(new Uint8Array([77, 97, 110, 77, 97]), 'text/plain')).toBe(`data:text/plain;base64,${Buffer.from('ManMa').toString('base64')}`);
});
