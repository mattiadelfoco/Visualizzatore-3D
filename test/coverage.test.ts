import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { buildBody, loadKernel } from '../src/solid.ts';
import { slice } from '../src/slicer.ts';
import { inPoly } from '../src/geom.ts';
import type { Doc } from '../src/types.ts';
import { circle, make, rect } from './helpers.ts';

before(() => loadKernel());

/** Ridisegna ogni linea estrusa con la sua larghezza e la confronta con la sezione del pezzo: % scoperta e % fuori. */
async function cover(d: Doc, li = 10) {
  const b = buildBody(d), s = await slice(b.solid, b.box, d.print, async () => {}), L = s.layers[li], P = 0.05;
  const loops = L.edges.map((o) => { const r = []; for (let i = 0; i < o.e.length; i += 4) r.push({ x: o.e[i], y: o.e[i + 1] }); return r; });
  const x0 = Math.min(...L.edges.map((o) => o.x0)) - 1, y0 = Math.min(...L.edges.map((o) => o.y0)) - 1;
  const W = Math.ceil((Math.max(...L.edges.map((o) => o.x1)) + 1 - x0) / P), H = Math.ceil((Math.max(...L.edges.map((o) => o.y1)) + 1 - y0) / P), hit = new Uint8Array(W * H);
  for (const p of L.islands.flat()) for (let k = p.pts.length / 2, i = 0; i < (p.closed ? k : k - 1); i++) {
    const j = (i + 1) % k, ax = p.pts[i * 2], ay = p.pts[i * 2 + 1], bx = p.pts[j * 2], by = p.pts[j * 2 + 1], w = (Array.isArray(p.w) ? p.w[i] : p.w) / 2, l = Math.hypot(bx - ax, by - ay);
    for (let y = Math.floor((Math.min(ay, by) - w - y0) / P); y <= (Math.max(ay, by) + w - y0) / P; y++) for (let x = Math.floor((Math.min(ax, bx) - w - x0) / P); x <= (Math.max(ax, bx) + w - x0) / P; x++) {
      const px = x0 + (x + 0.5) * P, py = y0 + (y + 0.5) * P, t = l ? Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / l / l)) : 0;
      if (Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay)) <= w) hit[y * W + x] = 1;
    }
  }
  let inside = 0, miss = 0, out = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const q = { x: x0 + (x + 0.5) * P, y: y0 + (y + 0.5) * P }, i = loops.filter((l) => inPoly(q, l)).length % 2;
    inside += i; if (i && !hit[y * W + x]) miss++; if (!i && hit[y * W + x]) out++;
  }
  return { miss: (100 * miss) / inside, out: (100 * out) / inside };
}
const check = async (name: string, d: Doc, miss: number, out: number) => { const c = await cover(d); assert.ok(c.miss < miss && c.out < out, `${name}: scoperto ${c.miss.toFixed(2)}%, fuori ${c.out.toFixed(2)}%`); };

test('la sezione è coperta fino al bordo, senza sbavare fuori', async () => {
  await check('piastra forata', make([[rect(0, 0, 30, 20), { h: 5 }], [circle(10, 10, 4), { op: 'cut', through: true }]], { infill: 100 }), 1.5, 0.2);
  await check('testo da 8 mm', make([[{ t: 'text', p: { x: 0, y: 0 }, h: 8, rot: 0, s: 'Città' }, { h: 5 }]], { infill: 100 }), 4, 1);
  await check('testo da 5 mm', make([[{ t: 'text', p: { x: 0, y: 0 }, h: 5, rot: 0, s: 'Aeg8' }, { h: 5 }]], { infill: 100 }), 4, 2);
});
test('pareti sottili coperte a ogni spessore', async () => {
  for (const w of [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.5, 1.8, 2.2, 3]) await check(`parete ${w}`, make([[rect(0, 0, 20, w), { h: 5 }]], { infill: 100 }), 4, 1.5);
});
test('due pezzi separati da una fessura non si allargano uno verso l\'altro', async () => {
  await check('fessura', make([[rect(0, 0, 20, 10), { h: 5 }], [rect(3, 4.9, 14, 0.2), { op: 'cut', through: true }]], { infill: 100 }), 3, 1);
});
