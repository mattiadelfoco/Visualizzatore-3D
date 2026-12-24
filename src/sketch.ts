import type { NewEntity, V } from './types.ts';
import { dist, norm, polyArea, v } from './geom.ts';
import { rectPts } from './entities.ts';
import { simplify } from './trace.ts';

export interface Guess { e: NewEntity; name: string }
export interface StrokeOpts {
  /** Quanti mm vale un pixel dello schermo: la mano trema in pixel, non in millimetri. */
  px: number;
  /** Passo della griglia a cui arrotondare, 0 per non arrotondare. */
  grid: number;
  /** Punti del disegno a cui il tratto è agganciato all'inizio e alla fine. */
  a?: V | null; b?: V | null;
  /** Tiene la curva com'è, togliendo solo il tremolio. */
  free?: boolean;
}

const it = (n: number) => (+n.toFixed(1)).toString().replace('.', ',');
const size = (p: V[]) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const c of p) { x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x); y0 = Math.min(y0, c.y); y1 = Math.max(y1, c.y); } return { w: x1 - x0, h: y1 - y0, d: Math.hypot(x1 - x0, y1 - y0) }; };
const total = (p: V[], loop = false) => { let s = loop ? dist(p[p.length - 1], p[0]) : 0; for (let i = 1; i < p.length; i++) s += dist(p[i - 1], p[i]); return s; };

/** Punti a distanza costante lungo il tratto. */
function resample(p: V[], n: number, loop: boolean): V[] {
  const q = loop ? [...p, p[0]] : p, step = total(q) / (loop ? n : n - 1), out = [q[0]]; let left = step, i = 1, a = q[0];
  while (out.length < n && i < q.length) { const d = dist(a, q[i]); if (d < left) { left -= d; a = q[i++]; } else { a = v(a.x + ((q[i].x - a.x) * left) / d, a.y + ((q[i].y - a.y) * left) / d); out.push(a); left = step; } }
  while (out.length < n) out.push(q[q.length - 1]);
  return out;
}
/** Media pesata con i vicini: toglie il tremolio, lascia fermi gli estremi di un tratto aperto. */
function smooth(p: V[], passes: number, loop: boolean): V[] {
  const n = p.length;
  for (let k = 0; k < passes; k++) p = p.map((c, i) => { if (!loop && (!i || i === n - 1)) return c; const a = p[(i + n - 1) % n], b = p[(i + 1) % n]; return v((a.x + 2 * c.x + b.x) / 4, (a.y + 2 * c.y + b.y) / 4); });
  return p;
}
function circleFit(p: V[]): { c: V; r: number; max: number; rms: number } | null {
  const n = p.length, m = p.reduce((s, c) => v(s.x + c.x / n, s.y + c.y / n), v(0, 0)); let xx = 0, yy = 0, xy = 0, xz = 0, yz = 0, zz = 0;
  for (const c of p) { const x = c.x - m.x, y = c.y - m.y, z = x * x + y * y; xx += x * x; yy += y * y; xy += x * y; xz += x * z; yz += y * z; zz += z; }
  const D = 2 * (xx * yy - xy * xy); if (Math.abs(D) < 1e-9 * zz * zz) return null;
  const a = (xz * yy - yz * xy) / D, b = (yz * xx - xz * xy) / D, r = Math.sqrt(zz / n + a * a + b * b), c = v(m.x + a, m.y + b), e = p.map((q) => Math.abs(dist(q, c) - r));
  return { c, r, max: Math.max(...e), rms: Math.sqrt(e.reduce((s, x) => s + x * x, 0) / n) };
}
/** Vertici del tratto semplificato, come indici nei punti. */
function corners(p: V[], tol: number, loop: boolean): number[] {
  if (!loop) { const keep = new Set([0, p.length - 1]), st = [[0, p.length - 1]]; while (st.length) { const [a, b] = st.pop()!, L = dist(p[a], p[b]) || 1e-9; let m = -1, md = tol; for (let i = a + 1; i < b; i++) { const d = Math.abs((p[b].x - p[a].x) * (p[i].y - p[a].y) - (p[b].y - p[a].y) * (p[i].x - p[a].x)) / L; if (d > md) { md = d; m = i; } } if (m > 0) { keep.add(m); st.push([a, m], [m, b]); } } return [...keep].sort((x, y) => x - y); }
  const c = p.reduce((s, q) => v(s.x + q.x / p.length, s.y + q.y / p.length), v(0, 0)), s = p.reduce((m, q, i) => (dist(q, c) > dist(p[m], c) ? i : m), 0), r = [...p.slice(s), ...p.slice(0, s)];
  return simplify(r, tol).map((q) => (r.indexOf(q) + s) % p.length).sort((x, y) => x - y);
}
/** Ricava i lati dal tratto tra due vertici: la retta che passa meglio nella parte centrale, lontano dagli spigoli tremolanti. */
function sides(p: V[], at: number[], loop: boolean): { pts: V[]; bend: number; gap: number } {
  const n = p.length, k = at.length, S = size(p).d; let sum = 0, all = 0;
  const L = Array.from({ length: loop ? k : k - 1 }, (_, i) => {
    const a = at[i], b = at[(i + 1) % k], m = (b - a + n) % n || n, cut = Math.round(m * 0.12), q = Array.from({ length: m + 1 - 2 * cut }, (_, j) => p[(a + cut + j) % n]), A = p[a], B = p[b], D = dist(A, B) || 1e-9;
    if (q.length < 4) return { o: A, d: v((B.x - A.x) / D, (B.y - A.y) / D) };
    const o = q.reduce((s, c) => v(s.x + c.x / q.length, s.y + c.y / q.length), v(0, 0)); let xx = 0, yy = 0, xy = 0;
    for (const c of q) { xx += (c.x - o.x) ** 2; yy += (c.y - o.y) ** 2; xy += (c.x - o.x) * (c.y - o.y); }
    let t = Math.atan2(2 * xy, xx - yy) / 2; if (Math.cos(t) * (B.x - A.x) + Math.sin(t) * (B.y - A.y) < 0) t += Math.PI;
    const d = v(Math.cos(t), Math.sin(t)), e = q.map((c) => d.x * (c.y - o.y) - d.y * (c.x - o.x)), r = Math.floor(q.length / 4), mean = (l: number[]) => l.reduce((s, x) => s + x, 0) / (l.length || 1);
    // freccia della curvatura: quanto il centro si scosta dalle estremità
    sum += Math.abs(mean(e.slice(r, q.length - r)) - mean([...e.slice(0, r), ...e.slice(q.length - r)])) * D; all += D;
    return { o, d };
  });
  const pts = at.map((j, i) => {
    if (!loop && (!i || i === k - 1)) return p[j];
    const a = L[(i + L.length - 1) % L.length], b = L[i], X = a.d.x * b.d.y - a.d.y * b.d.x; if (Math.abs(X) < 0.25) return p[j];
    const t = ((b.o.x - a.o.x) * b.d.y - (b.o.y - a.o.y) * b.d.x) / X, c = v(a.o.x + a.d.x * t, a.o.y + a.d.y * t); return dist(c, p[j]) < 0.16 * S ? c : p[j];
  });
  // in uno spigolo vero il tratto passa dal vertice, in un'onda ci gira largo
  const turn = loop ? pts : pts.slice(1, -1), gap = turn.reduce((s, c) => s + Math.min(...p.map((q) => dist(q, c))), 0) / (turn.length || 1);
  return { pts, bend: all ? sum / all : 0, gap };
}
/** Uno spigolo disegnato in due tempi dà un lato cortissimo: i suoi due vertici diventano uno. */
function merge(p: V[], at: number[], loop: boolean): number[] {
  const S = size(p).d, n = p.length, r = [...at];
  for (let i = 0; i < r.length && r.length > (loop ? 3 : 2); i++) {
    if (!loop && i === r.length - 1) break;
    const j = (i + 1) % r.length; if (dist(p[r[i]], p[r[j]]) > 0.1 * S) continue;
    const m = !loop && !i ? r[0] : !loop && j === r.length - 1 ? r[j] : (r[i] + (((r[j] - r[i] + n) % n) >> 1)) % n; r[i] = m; r.splice(j, 1); i = -1;
  }
  return r.sort((x, y) => x - y);
}

/** Raddrizza i lati quasi orizzontali o verticali spostando insieme i vertici che toccano. */
function square(p: V[], loop: boolean): V[] {
  const n = p.length, tie = (ax: 'x' | 'y', o: 'x' | 'y') => {
    const g = p.map((_, i) => i), root = (i: number): number => (g[i] === i ? i : root(g[i]));
    for (let i = 0; i < (loop ? n : n - 1); i++) { const j = (i + 1) % n; if (Math.abs(p[j][ax] - p[i][ax]) < 0.16 * Math.abs(p[j][o] - p[i][o])) g[root(i)] = root(j); }
    return p.map((_, i) => { const m = p.filter((__, j) => root(j) === root(i)); return m.reduce((s, c) => s + c[ax], 0) / m.length; });
  };
  const x = tie('x', 'y'), y = tie('y', 'x'); return p.map((_, i) => v(x[i], y[i]));
}

/** Interpreta un tratto a mano libera. Null se è troppo corto per essere voluto. */
export function recognize(raw: V[], o: StrokeOpts): Guess | null {
  let p = raw.filter((c, i) => !i || dist(c, raw[i - 1]) > 1e-6);
  if (p.length < 2 || total(p) < 9 * o.px) return null;
  const S = size(p).d, L = total(p), g = o.grid && S > 5 * o.grid ? o.grid : 0, R = (n: number) => (g ? +(Math.round(n / g) * g).toFixed(6) : +n.toFixed(3)), rp = (c: V) => v(R(c.x), R(c.y));
  // se il tratto torna su se stesso si taglia l'eccesso oltre il punto d'incontro
  let loop = false;
  if (L > 45 * o.px && p.length > 7) {
    const q = Math.max(1, Math.floor(p.length * 0.15)); let best = [0, p.length - 1], bd = Infinity;
    for (let i = 0; i < q; i++) for (let j = p.length - q; j < p.length; j++) { const d = dist(p[i], p[j]) + 0.02 * (dist(p[0], p[i]) + dist(p[p.length - 1], p[j])); if (d < bd) { bd = d; best = [i, j]; } }
    if (dist(p[best[0]], p[best[1]]) < Math.max(14 * o.px, 0.11 * L) && S > 16 * o.px) { loop = true; p = p.slice(best[0], best[1] + 1); }
  }
  const curve = (): Guess => {
    const n = Math.min(500, Math.max(24, Math.round(total(p, loop) / (1.5 * o.px)))), s = smooth(resample(p, n, loop), Math.min(14, 3 + Math.round(n / 14)), loop);
    if (!loop) { if (o.a) s[0] = o.a; if (o.b) s[s.length - 1] = o.b; }
    const tol = Math.max(0.02, Math.min(0.1, 0.4 * o.px)), k = loop ? simplify(s, tol) : corners(s, tol, false).map((i) => s[i]);
    return { e: { t: 'poly', closed: loop, pts: k.map((c) => v(+c.x.toFixed(3), +c.y.toFixed(3))) }, name: loop ? 'curva chiusa' : 'curva' };
  };
  if (o.free) return curve();
  const N = 96, q = smooth(resample(p, N, loop), 2, loop), tol = Math.max(0.045 * S, 3 * o.px);

  if (!loop) {
    let a = o.a ?? rp(p[0]), b = o.b ?? rp(p[p.length - 1]); const C = dist(p[0], p[p.length - 1]);
    const dev = Math.max(...q.map((c) => Math.abs((p[p.length - 1].x - p[0].x) * (c.y - p[0].y) - (p[p.length - 1].y - p[0].y) * (c.x - p[0].x)) / (C || 1)));
    if (L < 1.12 * C && dev < 0.05 * C + 2 * o.px) {
      const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
      if (!o.b) { if (dy < 0.09 * dx) b = v(b.x, a.y); else if (dx < 0.09 * dy) b = v(a.x, b.y); } else if (!o.a) { if (dy < 0.09 * dx) a = v(a.x, b.y); else if (dx < 0.09 * dy) a = v(b.x, a.y); }
      return dist(a, b) < 1e-6 ? null : { e: { t: 'line', a, b }, name: `linea di ${it(dist(a, b))} mm` };
    }
    const f = circleFit(q);
    if (f && f.max < 0.035 * S + 1.5 * o.px && f.r < 4 * S) {
      const mid = q[N >> 1], a0 = Math.atan2(a.y - f.c.y, a.x - f.c.x), a1 = Math.atan2(b.y - f.c.y, b.x - f.c.x), am = Math.atan2(mid.y - f.c.y, mid.x - f.c.x), ccw = norm(am - a0) < norm(a1 - a0), r = +((dist(a, f.c) + dist(b, f.c)) / 2).toFixed(3);
      return { e: { t: 'arc', c: v(+f.c.x.toFixed(3), +f.c.y.toFixed(3)), r, a0: norm(ccw ? a0 : a1), a1: norm(ccw ? a1 : a0) }, name: `arco di raggio ${it(r)} mm` };
    }
    const at = merge(q, corners(q, tol, false), false), sd = sides(q, at, false);
    if (at.length <= 9 && sd.bend < 0.2 * tol && sd.gap < 0.034 * S) {
      const pts = square(sd.pts, false).map(rp); if (o.a) pts[0] = o.a; if (o.b) pts[pts.length - 1] = o.b;
      const k = pts.filter((c, i) => !i || dist(c, pts[i - 1]) > 1e-6); if (k.length > 1) return { e: { t: 'poly', closed: false, pts: k }, name: `spezzata di ${k.length - 1} lati` };
    }
    return curve();
  }

  const f = circleFit(q), z = size(q), box = z.w / (z.h || 1e-9);
  if (f && f.max < 0.17 * f.r && f.rms < 0.075 * f.r && box > 0.84 && box < 1.19) {
    const c = o.a && dist(o.a, f.c) < 0.12 * f.r ? o.a : rp(f.c), r = Math.max(g ? g / 2 : 0.05, g ? Math.round((f.r * 2) / g) * (g / 2) : +f.r.toFixed(3));
    return { e: { t: 'circle', c, r }, name: `cerchio Ø ${it(r * 2)} mm` };
  }
  // ellisse: centro, assi e rotazione dai momenti dell'area racchiusa
  let A = 0, X = 0, Y = 0, xx = 0, yy = 0, xy = 0; const c0 = q[0];
  q.forEach((s, i) => { const t = q[(i + 1) % N], a = v(s.x - c0.x, s.y - c0.y), b = v(t.x - c0.x, t.y - c0.y), k = a.x * b.y - b.x * a.y; A += k / 2; X += ((a.x + b.x) * k) / 6; Y += ((a.y + b.y) * k) / 6; xx += ((a.x * a.x + a.x * b.x + b.x * b.x) * k) / 12; yy += ((a.y * a.y + a.y * b.y + b.y * b.y) * k) / 12; xy += ((a.x * b.y + 2 * a.x * a.y + 2 * b.x * b.y + b.x * a.y) * k) / 24; });
  if (Math.abs(A) > 1e-9) {
    const cx = X / A, cy = Y / A, a = xx / A - cx * cx, b = yy / A - cy * cy, h = xy / A - cx * cy, d = Math.hypot((a - b) / 2, h), rx = 2 * Math.sqrt((a + b) / 2 + d), ry = 2 * Math.sqrt(Math.max(0, (a + b) / 2 - d)); let rot = Math.atan2(2 * h, a - b) / 2;
    if (Math.abs(rot) < 0.17) rot = 0; else if (Math.abs(Math.abs(rot) - Math.PI / 2) < 0.17) rot = Math.PI / 2;
    const e = q.map((s) => { const x = s.x - c0.x - cx, y = s.y - c0.y - cy; return Math.hypot((x * Math.cos(rot) + y * Math.sin(rot)) / rx, (y * Math.cos(rot) - x * Math.sin(rot)) / ry) - 1; });
    if (ry > 0.08 * rx && Math.sqrt(e.reduce((s, x) => s + x * x, 0) / N) < 0.058) { const half = (n: number) => (g ? Math.max(g / 2, Math.round((n * 2) / g) * (g / 2)) : +n.toFixed(3)); return { e: { t: 'ellipse', c: rp(v(cx + c0.x, cy + c0.y)), rx: half(rx), ry: half(ry), rot }, name: `ellisse ${it(half(rx) * 2)} × ${it(half(ry) * 2)} mm` }; }
  }
  // rettangolo, anche ruotato: direzione prevalente dei lati, poi la posizione di ciascuno
  let sx = 0, sy = 0; q.forEach((c, i) => { const b = q[(i + 3) % N], t = Math.atan2(b.y - c.y, b.x - c.x) * 4, w = dist(c, b); sx += w * Math.cos(t); sy += w * Math.sin(t); });
  const rot = Math.atan2(sy, sx) / 4, m = q.reduce((s, c) => v(s.x + c.x / N, s.y + c.y / N), v(0, 0)), turn = (c: V, a: number) => v(m.x + (c.x - m.x) * Math.cos(a) - (c.y - m.y) * Math.sin(a), m.y + (c.x - m.x) * Math.sin(a) + (c.y - m.y) * Math.cos(a));
  const lie = q.map((c) => turn(c, -rot)), xs = lie.map((c) => c.x).sort((x, y) => x - y), ys = lie.map((c) => c.y).sort((x, y) => x - y), B = [xs[2], xs[N - 3], ys[2], ys[N - 3]], away = (c: V) => [Math.abs(c.x - B[0]), Math.abs(c.x - B[1]), Math.abs(c.y - B[2]), Math.abs(c.y - B[3])];
  for (let k = 0; k < 3; k++) { const g: number[][] = [[], [], [], []]; for (const c of lie) { const d = away(c), i = d.indexOf(Math.min(...d)); g[i].push(i < 2 ? c.x : c.y); } g.forEach((l, i) => { if (l.length > 2) B[i] = l.sort((x, y) => x - y)[l.length >> 1]; }); }
  const short = Math.min(B[1] - B[0], B[3] - B[2]), off = Math.sqrt(lie.reduce((s, c) => s + Math.min(...away(c)) ** 2, 0) / N);
  if (short > 0.03 * S && off < 0.03 * S && off < 0.13 * short && [[0, 2], [1, 2], [1, 3], [0, 3]].every(([i, j]) => lie.some((c) => dist(c, v(B[i], B[j])) < 0.17 * short + 0.03 * S))) {
    const flat = Math.abs(rot) < 0.2, [x0, x1, y0, y1] = flat ? B.map(R) : B;
    if (x1 > x0 && y1 > y0) return { e: { t: 'poly', closed: true, pts: flat ? rectPts(x0, y0, x1, y1) : rectPts(x0, y0, x1, y1).map((c) => turn(c, rot)).map((c) => v(+c.x.toFixed(3), +c.y.toFixed(3))) }, name: `rettangolo ${it(x1 - x0)} × ${it(y1 - y0)} mm` };
  }
  const at = merge(q, corners(q, tol * 1.15, true), true), sd = sides(q, at, true);
  if (at.length >= 3 && at.length <= 8 && sd.bend < 0.2 * tol && sd.gap < 0.034 * S) {
    const pts = square(sd.pts, true).map(rp), k = pts.filter((c, i) => dist(c, pts[(i + pts.length - 1) % pts.length]) > 1e-6);
    if (k.length >= 3 && Math.abs(polyArea(k)) > 1e-3 * S * S) return { e: { t: 'poly', closed: true, pts: k }, name: k.length === 3 ? 'triangolo' : `poligono di ${k.length} lati` };
  }
  return curve();
}
