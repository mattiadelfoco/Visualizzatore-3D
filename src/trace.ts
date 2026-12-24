import type { V } from './types.ts';
import { polyArea } from './geom.ts';

/** Immagine a 8 bit RGBA, come ImageData. */
export interface Pixels { width: number; height: number; data: Uint8ClampedArray | Uint8Array }
export interface TraceOpts {
  /** Riquadro da usare, in percentuale dell'immagine: [sinistra, alto, destra, basso]. */
  crop?: [number, number, number, number];
  /** Scurezza 0-100 oltre la quale il punto è pieno. Se manca, si separa il soggetto dallo sfondo. */
  dark?: number;
  invert?: boolean;
  /** Tiene solo i bordi esterni, senza buchi. */
  fill?: boolean;
  /** Misure e centro riferiti a tutta l'immagine invece che alla sagoma: così più ricalchi combaciano. */
  frame?: boolean;
}

/** Sfondo stimato dal bordo dell'immagine: un piano inclinato per canale, così un'ombra graduale non conta. */
function background(p: Pixels): (x: number, y: number) => [number, number, number] {
  const { width: w, height: h, data: d } = p, pts: number[][] = [], m = Math.max(1, Math.round(Math.min(w, h) * 0.02)), step = Math.max(1, Math.floor((w + h) / 400));
  for (let k = 0; k < m; k += Math.max(1, m >> 1)) {
    for (let x = 0; x < w; x += step) for (const y of [k, h - 1 - k]) { const i = (y * w + x) * 4; pts.push([x / w, y / h, d[i], d[i + 1], d[i + 2]]); }
    for (let y = 0; y < h; y += step) for (const x of [k, w - 1 - k]) { const i = (y * w + x) * 4; pts.push([x / w, y / h, d[i], d[i + 1], d[i + 2]]); }
  }
  const med = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1];
  let use = pts;
  let fit: number[][] = [2, 3, 4].map((c) => [med(pts.map((q) => q[c])), 0, 0]);
  const at = (f: number[], x: number, y: number) => f[0] + f[1] * (x - 0.5) + f[2] * (y - 0.5);
  for (let it = 0; it < 3; it++) {
    // scarta i punti del bordo coperti dal soggetto
    const lim = it ? 28 : 60, near = pts.filter((q) => Math.hypot(...[0, 1, 2].map((c) => q[c + 2] - at(fit[c], q[0], q[1]))) < lim);
    if (near.length < 12) break;
    use = near;
    let xx = 0, yy = 0, xy = 0, sx = 0, sy = 0;
    for (const q of use) { const x = q[0] - 0.5, y = q[1] - 0.5; xx += x * x; yy += y * y; xy += x * y; sx += x; sy += y; }
    const n = use.length; xx -= (sx * sx) / n; yy -= (sy * sy) / n; xy -= (sx * sy) / n;
    const det = xx * yy - xy * xy;
    fit = [2, 3, 4].map((c) => {
      let s = 0, a = 0, b = 0; for (const q of use) { s += q[c]; a += q[c] * (q[0] - 0.5); b += q[c] * (q[1] - 0.5); }
      a -= (s * sx) / n; b -= (s * sy) / n;
      if (Math.abs(det) < 1e-6) return [s / n, 0, 0];
      const kx = (a * yy - b * xy) / det, ky = (b * xx - a * xy) / det; return [(s - kx * sx - ky * sy) / n, kx, ky];
    });
  }
  return (x, y) => [at(fit[0], x / w, y / h), at(fit[1], x / w, y / h), at(fit[2], x / w, y / h)];
}

/** Soglia che separa meglio due gruppi di valori (metodo di Otsu). */
export function otsu(f: Float32Array): number {
  const hist = new Float64Array(256);
  for (const x of f) hist[Math.min(255, Math.max(0, Math.round(x)))]++;
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wb = 0, sb = 0, best = -1, lo = 0, hi = 0;
  for (let i = 0; i < 255; i++) {
    wb += hist[i]; if (!wb) continue; const wf = f.length - wb; if (!wf) break;
    sb += i * hist[i]; const v = wb * wf * (sb / wb - (sum - sb) / wf) ** 2;
    if (v > best * (1 + 1e-9)) { best = v; lo = hi = i; } else if (v >= best * (1 - 1e-9)) hi = i;
  }
  return (lo + hi) / 2 + 0.5;
}

function blur(f: Float32Array, w: number, h: number): Float32Array {
  const o = new Float32Array(f.length), K = [1, 2, 1];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) s += K[i + 1] * K[j + 1] * f[Math.min(h - 1, Math.max(0, y + j)) * w + Math.min(w - 1, Math.max(0, x + i))];
    o[y * w + x] = s / 16;
  }
  return o;
}

/** Curve di livello chiuse del campo `f`: il pieno resta a sinistra. Coordinate in pixel, y verso il basso. */
export function contours(f: Float32Array, w: number, h: number, level: number): V[][] {
  const W = w + 2, H = h + 2, g = new Float32Array(W * H).fill(Math.min(0, level - 1));
  for (let y = 0; y < h; y++) g.set(f.subarray(y * w, (y + 1) * w), (y + 1) * W + 1);
  // ogni lato di cella attraversato ha un numero: orizzontali 2i, verticali 2i+1
  const next = new Map<number, number>(), at = (x: number, y: number) => g[y * W + x] > level;
  for (let y = 0; y + 1 < H; y++) for (let x = 0; x + 1 < W; x++) {
    const a = at(x, y), b = at(x + 1, y), c = at(x + 1, y + 1), d = at(x, y + 1), k = +a | (+b << 1) | (+c << 2) | (+d << 3);
    if (!k || k === 15) continue;
    const T = 2 * (y * W + x), B = 2 * ((y + 1) * W + x), L = T + 1, R = 2 * (y * W + x + 1) + 1, go = (p: number, q: number) => next.set(p, q);
    const mid = () => (g[y * W + x] + g[y * W + x + 1] + g[(y + 1) * W + x] + g[(y + 1) * W + x + 1]) / 4 > level;
    switch (k) {
      case 1: go(L, T); break; case 2: go(T, R); break; case 4: go(R, B); break; case 8: go(B, L); break;
      case 3: go(L, R); break; case 6: go(T, B); break; case 12: go(R, L); break; case 9: go(B, T); break;
      case 14: go(T, L); break; case 13: go(R, T); break; case 11: go(B, R); break; case 7: go(L, B); break;
      case 5: if (mid()) { go(L, B); go(R, T); } else { go(L, T); go(R, B); } break;
      case 10: if (mid()) { go(T, L); go(B, R); } else { go(T, R); go(B, L); } break;
    }
  }
  const pt = (e: number): V => {
    const i = e >> 1, x = i % W, y = (i - x) / W, p = g[i], q = e & 1 ? g[i + W] : g[i + 1], t = Math.min(1, Math.max(0, (level - p) / (q - p || 1)));
    return e & 1 ? { x: x - 0.5, y: y + t - 0.5 } : { x: x + t - 0.5, y: y - 0.5 };
  };
  const out: V[][] = [];
  for (const s of [...next.keys()]) {
    if (!next.has(s)) continue;
    const l: V[] = []; let e: number | undefined = s;
    while (e !== undefined && next.has(e)) { l.push(pt(e)); const n: number = next.get(e)!; next.delete(e); e = n; }
    if (l.length > 3) out.push(l);
  }
  return out;
}

/** Riduce i punti di un contorno chiuso restando entro `tol`. */
export function simplify(l: V[], tol: number): V[] {
  const n = l.length; if (n < 5) return l;
  let far = 0, fd = 0; l.forEach((p, i) => { const d = Math.hypot(p.x - l[0].x, p.y - l[0].y); if (d > fd) { fd = d; far = i; } });
  const keep = new Uint8Array(n); keep[0] = keep[far] = 1;
  const st: [number, number][] = [[0, far], [far, n]];
  while (st.length) {
    const [a, b] = st.pop()!, A = l[a], B = l[b % n], dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy); let m = -1, md = tol;
    for (let i = a + 1; i < b; i++) { const p = l[i], d = L < 1e-9 ? Math.hypot(p.x - A.x, p.y - A.y) : Math.abs(dx * (p.y - A.y) - dy * (p.x - A.x)) / L; if (d > md) { md = d; m = i; } }
    if (m >= 0) { keep[m] = 1; st.push([a, m], [m, b]); }
  }
  return l.filter((_, i) => keep[i]);
}

/** Contorni del soggetto, centrati nell'origine e con y verso l'alto: esterni antiorari, buchi orari. Larghezza o altezza in mm. */
export function trace(p: Pixels, size: { w?: number; h?: number }, o: TraceOpts = {}): V[][] {
  let q = p;
  if (o.crop) {
    const [a, b, c, d] = o.crop, x0 = Math.max(0, Math.round((a / 100) * p.width)), y0 = Math.max(0, Math.round((b / 100) * p.height)), x1 = Math.min(p.width, Math.round((c / 100) * p.width)), y1 = Math.min(p.height, Math.round((d / 100) * p.height));
    if (x1 - x0 < 8 || y1 - y0 < 8) throw new Error('il riquadro «crop» è troppo piccolo');
    const data = new Uint8ClampedArray((x1 - x0) * (y1 - y0) * 4);
    for (let y = y0; y < y1; y++) data.set(p.data.subarray((y * p.width + x0) * 4, (y * p.width + x1) * 4), (y - y0) * (x1 - x0) * 4);
    q = { width: x1 - x0, height: y1 - y0, data };
  }
  const { width: w, height: h, data: d } = q, n = w * h;
  let f = new Float32Array(n), level: number, clear = 0;
  for (let i = 0; i < n; i++) if (d[i * 4 + 3] < 128) clear++;
  if (o.dark !== undefined) {
    for (let i = 0; i < n; i++) { const a = d[i * 4 + 3] / 255; f[i] = 255 - (255 * (1 - a) + a * (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2])); }
    level = Math.min(99, Math.max(1, o.dark)) * 2.55;
  } else if (clear > n * 0.01) { for (let i = 0; i < n; i++) f[i] = d[i * 4 + 3]; level = 127.5; } else {
    const bg = background(q);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { const b = bg(x, y); f[i] = Math.min(255, Math.hypot(d[i * 4] - b[0], d[i * 4 + 1] - b[1], d[i * 4 + 2] - b[2]) * 0.6); }
    level = Math.max(8, otsu(f));
  }
  if (o.invert) { f = f.map((x) => 255 - x); level = 255 - level; }
  let loops = contours(blur(f, w, h), w, h, level).map((l) => ({ l, a: -polyArea(l) }));
  if (o.fill) loops = loops.filter((x) => x.a > 0);
  const big = Math.max(0, ...loops.map((x) => x.a));
  loops = loops.filter((x) => Math.abs(x.a) > Math.max(12, big * 2e-4));
  if (!loops.some((x) => x.a > 0)) throw new Error('nell\'immagine non si distingue una sagoma dallo sfondo');
  let x0 = o.frame ? 0 : Infinity, x1 = o.frame ? w : -Infinity, y0 = o.frame ? 0 : Infinity, y1 = o.frame ? h : -Infinity;
  if (!o.frame) for (const { l } of loops) for (const c of l) { x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x); y0 = Math.min(y0, c.y); y1 = Math.max(y1, c.y); }
  const k = size.w ? size.w / (x1 - x0) : size.h ? size.h / (y1 - y0) : 60 / Math.max(x1 - x0, y1 - y0), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const mm = loops.map(({ l, a }) => ({ a: Math.abs(a) * k * k, l: simplify(l, Math.max(0.35, 0.03 / k)).map((c) => ({ x: +((c.x - cx) * k).toFixed(3), y: +((cy - c.y) * k).toFixed(3) })) }));
  // sotto mezzo millimetro quadrato l'ugello non riesce a disegnare niente
  return mm.filter((x) => x.a > 0.4 && x.l.length > 2).sort((a, b) => b.a - a.a).slice(0, 150).map((x) => x.l);
}
