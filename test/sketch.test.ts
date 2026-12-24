import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recognize } from '../src/sketch.ts';
import type { V } from '../src/types.ts';
import { polyArea } from '../src/geom.ts';

// mano che trema: rumore lento e veloce, sempre uguale a parità di seme
const rnd = (s: number) => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 - 0.5; };
function hand(pts: V[], amp: number, seed: number, step = 1): V[] {
  const r = rnd(seed), out: V[] = []; let wx = 0, wy = 0;
  for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step)); for (let j = 0; j < n; j++) { wx = wx * 0.9 + r() * amp * 0.5; wy = wy * 0.9 + r() * amp * 0.5; out.push({ x: a.x + ((b.x - a.x) * j) / n + wx, y: a.y + ((b.y - a.y) * j) / n + wy }); } }
  out.push(pts[pts.length - 1]); return out;
}
const round = (cx: number, cy: number, rx: number, ry: number, a0 = 0, a1 = 360, rot = 0) => Array.from({ length: 73 }, (_, i) => { const t = ((a0 + ((a1 - a0) * i) / 72) * Math.PI) / 180, x = rx * Math.cos(t), y = ry * Math.sin(t); return { x: cx + x * Math.cos(rot) - y * Math.sin(rot), y: cy + x * Math.sin(rot) + y * Math.cos(rot) }; });
const o = { px: 0.33, grid: 1 }, SEEDS = [1, 7, 42, 99, 1234, 5, 88, 321];
/** Percentuale di tratti riconosciuti come previsto, su mani diverse. */
const rate = (make: (s: number) => V[], good: (g: NonNullable<ReturnType<typeof recognize>>) => boolean, opt = o) => { const bad: string[] = []; for (const s of SEEDS) { const g = recognize(make(s), opt); if (!g || !good(g)) bad.push(`${s}: ${g?.name}`); } assert.deepEqual(bad, []); };

test('linea: dritta, agganciata, raddrizzata se quasi orizzontale', () => {
  rate((s) => hand([{ x: 10, y: 10 }, { x: 70, y: 12 }], 1.2, s), (g) => g.e.t === 'line' && g.e.a.y === g.e.b.y && Math.abs(g.e.b.x - g.e.a.x - 60) <= 2);
  rate((s) => hand([{ x: 10, y: 10 }, { x: 50, y: 40 }], 1.2, s), (g) => g.e.t === 'line' && g.e.b.y === 40);
  const g = recognize(hand([{ x: 10, y: 10 }, { x: 50, y: 40 }], 1, 3), { ...o, a: { x: 9.5, y: 10.25 } })!; assert.ok(g.e.t === 'line' && g.e.a.x === 9.5 && g.e.a.y === 10.25);
  assert.equal(recognize([{ x: 0, y: 0 }, { x: 1, y: 0 }], o), null);
});
test('cerchio: anche schiacciato, non chiuso o ripassato', () => {
  rate((s) => hand(round(50, 50, 20, 20), 1.6, s), (g) => g.e.t === 'circle' && Math.abs(g.e.r - 20) <= 1 && Math.hypot(g.e.c.x - 50, g.e.c.y - 50) <= 1.5);
  rate((s) => hand(round(50, 50, 20, 18.5, 20, 355), 1.2, s), (g) => g.e.t === 'circle'); rate((s) => hand(round(50, 50, 20, 20, 0, 400), 1.2, s), (g) => g.e.t === 'circle');
});
test('rettangolo, quadrato e rettangolo ruotato', () => {
  rate((s) => hand([{ x: 10, y: 10 }, { x: 70, y: 11 }, { x: 71, y: 50 }, { x: 11, y: 49 }, { x: 10, y: 11 }], 1.3, s), (g) => g.name.startsWith('rettangolo') && g.e.t === 'poly' && Math.abs(polyArea(g.e.pts) - 60 * 39) < 260 && g.e.pts.every((p) => Number.isInteger(p.x) && Number.isInteger(p.y)));
  rate((s) => hand([{ x: 40, y: 10 }, { x: 70, y: 40 }, { x: 40, y: 70 }, { x: 10, y: 40 }, { x: 39, y: 11 }], 1.2, s), (g) => g.name.startsWith('rettangolo'));
});
test('triangolo, poligono a L, spezzata aperta', () => {
  rate((s) => hand([{ x: 10, y: 10 }, { x: 60, y: 10 }, { x: 35, y: 55 }, { x: 11, y: 11 }], 1.2, s), (g) => g.name === 'triangolo');
  rate((s) => hand([{ x: 10, y: 10 }, { x: 70, y: 10 }, { x: 70, y: 30 }, { x: 35, y: 30 }, { x: 35, y: 70 }, { x: 10, y: 70 }, { x: 10, y: 11 }], 1.1, s), (g) => g.name === 'poligono di 6 lati' && g.e.t === 'poly' && g.e.pts.every((p, i, a) => { const q = a[(i + 1) % 6]; return p.x === q.x || p.y === q.y; }));
  rate((s) => hand([{ x: 10, y: 60 }, { x: 10, y: 10 }, { x: 70, y: 10 }], 1.1, s), (g) => g.e.t === 'poly' && !g.e.closed && g.e.pts.length === 3);
});
test('arco, ellisse, curva libera', () => {
  rate((s) => hand(round(50, 50, 30, 30, 20, 160), 0.9, s), (g) => g.e.t === 'arc' && Math.abs(g.e.r - 30) < 3 && g.e.a0 < g.e.a1);
  rate((s) => hand(round(50, 50, 40, 20), 1.2, s), (g) => g.e.t === 'ellipse' && Math.abs(g.e.rx - 40) <= 1.5 && Math.abs(g.e.ry - 20) <= 1.5 && g.e.rot === 0);
  rate((s) => hand(round(50, 50, 40, 20, 0, 360, 0.6), 1.2, s), (g) => g.e.t === 'ellipse' && Math.abs(g.e.rot - 0.6) < 0.12);
  // un fagiolo non è un'ellisse; chiesto «com'è» resta una curva anche un cerchio
  const bean = Array.from({ length: 80 }, (_, i) => { const t = (i / 79) * Math.PI * 2, r = 25 + 9 * Math.cos(2 * t) + 7 * Math.sin(3 * t); return { x: 60 + r * Math.cos(t), y: 60 + r * Math.sin(t) }; });
  rate((s) => hand(bean, 0.8, s), (g) => g.name === 'curva chiusa' && g.e.t === 'poly' && g.e.pts.length > 14 && g.e.pts.length < 250);
  rate((s) => hand(round(50, 50, 20, 20), 1, s), (g) => g.name === 'curva chiusa', { ...o, free: true } as any);
  rate((s) => hand([...Array(60)].map((_, i) => ({ x: i * 1.4, y: 14 * Math.sin(i / 7) })), 0.8, s), (g) => g.name === 'curva' && g.e.t === 'poly' && !g.e.closed);
});
test('da lontano e da vicino: conta la dimensione sullo schermo', () => {
  for (const k of [0.1, 10]) rate((s) => hand(round(50, 50, 20, 20), 1.6, s).map((p) => ({ x: p.x * k, y: p.y * k })), (g) => g.e.t === 'circle', { px: 0.33 * k, grid: 0 });
});
