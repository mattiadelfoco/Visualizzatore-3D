import type { CrossSection, Manifold } from 'manifold-3d';
import type { PrintSettings, V } from './types.ts';

export type PathType = 'outer' | 'inner' | 'solid' | 'infill' | 'gap' | 'skirt' | 'support';
/** Tratto continuo di estrusione. `pts` è x,y,x,y…; `w` è la larghezza (unica o una per segmento). */
export interface TPath { type: PathType; pts: number[]; closed: boolean; w: number | number[] }
/** Segmenti x0,y0,x1,y1… di un contorno e rettangolo che lo racchiude. */
export interface Outline { x0: number; y0: number; x1: number; y1: number; e: Float64Array }
export interface Layer {
  z: number; h: number;
  /** Bordi del piatto e supporti, stampati prima del pezzo. */
  pre: TPath[];
  islands: TPath[][];
  /** Contorni con il loro ingombro: servono a decidere quando ritrarre il filamento. */
  edges: Outline[];
}
export interface Sliced { layers: Layer[]; warnings: string[]; shift: V; size: [number, number, number] }

type Poly = [number, number][];
const polysOf = (c: CrossSection) => c.toPolygons() as Poly[];
const free = (...c: (CrossSection | null | undefined)[]) => c.forEach((x) => x?.delete());

// ---------------------------------------------------------------- pareti

/** Una parete può allargarsi fino a 1,3 volte la linea nominale per riempire uno spazio che non ne contiene un'altra. */
const STRETCH = 1.3;

/**
 * Dove due passate affiancate sono troppo vicine o lasciano una fessura, dà a ciascuna metà dello spazio
 * disponibile e la sposta perché il suo bordo coincida con quello del pezzo.
 */
function loopsWithWidth(polys: Poly[], type: PathType, inset: number, w: number, fit: boolean): TPath[] {
  if (!fit) return polys.map((p) => ({ type, pts: p.flat(), closed: true, w: 2 * inset }));
  const maxGap = inset * 2 >= w - 1e-9 ? (2 * STRETCH - 1) * w : w * 0.45, cell = w * 1.7;
  const segs: number[][] = [], grid = new Map<string, number[]>(), first: number[] = [];
  for (const p of polys) {
    first.push(segs.length);
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / 0.8));
      if (L < 1e-9) continue;
      for (let k = 0; k < n; k++) {
        const s = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n, (b[0] - a[0]) / L, (b[1] - a[1]) / L];
        const id = segs.push(s) - 1, seen = new Set<string>();
        for (let t = 0; t <= 4; t++) {
          const key = Math.floor((s[0] + ((s[2] - s[0]) * t) / 4) / cell) + ',' + Math.floor((s[1] + ((s[3] - s[1]) * t) / 4) / cell);
          if (!seen.has(key)) { seen.add(key); (grid.get(key) ?? grid.set(key, []).get(key)!).push(id); }
        }
      }
    }
  }
  first.push(segs.length);
  const width = segs.map((s, id) => {
    const mx = (s[0] + s[2]) / 2, my = (s[1] + s[3]) / 2, cx = Math.floor(mx / cell), cy = Math.floor(my / cell);
    let d = Infinity;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of grid.get(cx + i + ',' + (cy + j)) ?? []) {
      if (o === id) continue;
      const q = segs[o];
      if (s[4] * q[4] + s[5] * q[5] > -0.5) continue;
      const L = Math.hypot(q[2] - q[0], q[3] - q[1]), t = Math.min(L, Math.max(0, (mx - q[0]) * q[4] + (my - q[1]) * q[5]));
      const ex = q[0] + q[4] * t - mx, ey = q[1] + q[5] * t - my;
      // il materiale sta a sinistra del verso di percorrenza: ignora le passate oltre una fessura esterna
      if (ex * -s[5] + ey * s[4] < -1e-6) continue;
      d = Math.min(d, Math.hypot(ex, ey));
    }
    return d < maxGap ? (d + 2 * inset) / 2 : 2 * inset;
  });
  const out: TPath[] = [];
  for (let l = 0; l < polys.length; l++) {
    const pts: number[] = [], ws: number[] = [];
    for (let i = first[l]; i < first[l + 1]; i++) {
      const s = segs[i], p = segs[i - 1];
      // riunisce i pezzi allineati con larghezza uguale
      if (i > first[l] && Math.abs(width[i] - ws[ws.length - 1]) < 0.01 && s[4] * p[4] + s[5] * p[5] > 0.999999) continue;
      pts.push(s[0], s[1]); ws.push(width[i]);
    }
    const n = ws.length;
    if (n < 3) continue;
    const put: number[] = [];
    for (let i = 0; i < n; i++) {
      const h = (i + n - 1) % n, j = (i + 1) % n, X = (k: number) => pts[k * 2], Y = (k: number) => pts[k * 2 + 1];
      const a = Math.hypot(X(i) - X(h), Y(i) - Y(h)) || 1, b = Math.hypot(X(j) - X(i), Y(j) - Y(i)) || 1;
      // normali verso l'esterno dei due lati e spostamento richiesto da ciascuno
      const ax = (Y(i) - Y(h)) / a, ay = -(X(i) - X(h)) / a, bx = (Y(j) - Y(i)) / b, by = -(X(j) - X(i)) / b, ea = inset - ws[h] / 2, eb = inset - ws[i] / 2, det = ax * by - ay * bx;
      if (Math.abs(det) > 0.3) { put.push(X(i) + (ea * by - eb * ay) / det, Y(i) + (eb * ax - ea * bx) / det); continue; }
      const k = Math.max(0.8, 1 + ax * bx + ay * by), e = (ea + eb) / 2;
      put.push(X(i) + ((ax + bx) * e) / k, Y(i) + ((ay + by) * e) / k);
    }
    out.push({ type, pts: put, closed: true, w: ws });
  }
  return out;
}

/** Porta l'inizio dell'anello sul retro del pezzo, così la cucitura resta allineata e nascosta. */
function seam(p: TPath): TPath {
  const n = p.pts.length / 2;
  let b = 0;
  for (let i = 1; i < n; i++) if (p.pts[i * 2 + 1] > p.pts[b * 2 + 1] + 1e-4 || (Math.abs(p.pts[i * 2 + 1] - p.pts[b * 2 + 1]) <= 1e-4 && p.pts[i * 2] > p.pts[b * 2])) b = i;
  if (!b) return p;
  return { ...p, pts: [...p.pts.slice(b * 2), ...p.pts.slice(0, b * 2)], w: Array.isArray(p.w) ? [...p.w.slice(b), ...p.w.slice(0, b)] : p.w };
}

const perim = (p: Poly) => p.reduce((s, a, i) => s + Math.hypot(a[0] - p[(i + 1) % p.length][0], a[1] - p[(i + 1) % p.length][1]), 0);

/** Zone più strette di una linea: due mezze passate con portata ridotta che insieme riempiono lo spazio. */
function thinLoops(thin: CrossSection, type: PathType, w: number): TPath[] {
  if (thin.isEmpty()) return [];
  const c = thin.offset(-0.3 * w, 'Miter', 2);
  const polys = (c.toPolygons() as Poly[]).filter((p) => perim(p) > 1.5);
  c.delete();
  return polys.length ? loopsWithWidth(polys, type, 0.3 * w, w, true) : [];
}

function shells(island: CrossSection, w: number, n: number): { paths: TPath[]; inner: CrossSection } {
  const rings: TPath[][] = [], gaps: TPath[] = [];
  let W = island, aW = W.area();
  for (let k = 0; k < n && !W.isEmpty(); k++) {
    const next = island.offset(-(k + 1) * w, 'Miter', 2), c = W.offset(-w / 2, 'Miter', 2), polys = polysOf(c), aN = next.area();
    // l'area persa in un offset vale distanza × perimetro medio: se il conto non torna c'è una zona stretta da trattare a parte
    const far = W.offset(-STRETCH * w, 'Miter', 2), sum = (c: CrossSection) => polysOf(c).reduce((t, p) => t + perim(p), 0);
    const odd = Math.abs(aW - far.area() - (STRETCH * w * (sum(W) + sum(far))) / 2) > 0.01 + 1e-4 * aW;
    let narrow = false;
    const thin: TPath[] = [];
    if (odd) {
      const back = c.offset(w / 2, 'Miter', 4), t = W.subtract(back), o = far.offset(STRETCH * w, 'Miter', 4), m = W.subtract(o);
      narrow = m.area() > 0.01;
      thin.push(...thinLoops(t, k ? 'gap' : 'outer', w));
      free(back, t, o, m);
    }
    const ring = loopsWithWidth(polys, k ? 'inner' : 'outer', w / 2, w, narrow);
    if (k) gaps.push(...thin); else ring.push(...thin);
    rings.push(ring.map(seam));
    free(c, far);
    if (W !== island) W.delete();
    W = next; aW = aN;
  }
  const s = W.offset(-0.36 * w, 'Miter', 2), open = s.offset(0.36 * w, 'Miter', 4);
  let inner = W;
  if (aW - open.area() > 0.02) {
    const rest = W.subtract(open);
    gaps.push(...thinLoops(rest, 'gap', w));
    inner = W.intersect(open);
    free(rest, W);
  }
  free(s, open);
  // dall'interno verso l'esterno: la parete visibile appoggia su quelle già stampate
  return { paths: [...rings.reverse().flat(), ...gaps], inner };
}

// ---------------------------------------------------------------- riempimenti

/** Linee parallele dentro la regione, ordinate a serpentina; `link` unisce le estremità vicine in un unico tratto. */
export function hatch(polys: Poly[], deg: number, step: number, type: PathType, w: number, link: boolean): TPath[] {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), rows = new Map<number, number[]>();
  for (const p of polys) for (let i = 0; i < p.length; i++) {
    const [ax, ay] = p[i], [bx, by] = p[(i + 1) % p.length];
    let x0 = ax * c + ay * s, y0 = ay * c - ax * s, x1 = bx * c + by * s, y1 = by * c - bx * s;
    if (y0 === y1) continue;
    if (y0 > y1) { [x0, x1] = [x1, x0]; [y0, y1] = [y1, y0]; }
    for (let k = Math.ceil(y0 / step - 0.5); (k + 0.5) * step < y1; k++) {
      const x = x0 + ((x1 - x0) * ((k + 0.5) * step - y0)) / (y1 - y0);
      (rows.get(k) ?? rows.set(k, []).get(k)!).push(x);
    }
  }
  const keys = [...rows.keys()].sort((x, y) => x - y);
  const lines = new Map<number, { x0: number; x1: number }[]>();
  let left = 0;
  for (const k of keys) {
    const xs = rows.get(k)!.sort((x, y) => x - y), l: { x0: number; x1: number }[] = [];
    for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > 0.05) l.push({ x0: xs[i], x1: xs[i + 1] });
    lines.set(k, l); left += l.length;
  }
  const out: TPath[] = [], P = (x: number, k: number) => { const y = (k + 0.5) * step; return [x * c - y * s, x * s + y * c]; };
  let ki = 0, cur: { x: number; k: number } | null = null, path: number[] = [];
  const flush = () => { if (path.length >= 4) out.push({ type, pts: path, closed: false, w }); path = []; };
  while (left > 0) {
    let best: { k: number; i: number; rev: boolean; d: number } | null = null;
    if (cur) for (const k of [cur.k + 1, cur.k - 1]) (lines.get(k) ?? []).forEach((l, i) => {
      const d0 = Math.abs(l.x0 - cur!.x), d1 = Math.abs(l.x1 - cur!.x), d = Math.min(d0, d1);
      if (d < step * 3 && (!best || d < best.d)) best = { k, i, rev: d1 < d0, d };
    });
    const near = best as { k: number; i: number; rev: boolean; d: number } | null;
    if (!near) {
      while (!lines.get(keys[ki])!.length) ki++;
      best = { k: keys[ki], i: 0, rev: false, d: Infinity };
    }
    const b = best!, [l] = lines.get(b.k)!.splice(b.i, 1);
    const [xs, xe] = b.rev ? [l.x1, l.x0] : [l.x0, l.x1];
    if (!link || !near || b.d > step * 1.8) flush();
    path.push(...P(xs, b.k), ...P(xe, b.k));
    if (!link) flush();
    cur = { x: xe, k: b.k };
    left--;
  }
  flush();
  return out;
}

function sparse(polys: Poly[], s: PrintSettings, layer: number): TPath[] {
  const d = s.infill / 100, w = s.lineW;
  if (d <= 0) return [];
  const dirs = s.pattern === 'grid' ? [45, 135] : s.pattern === 'triangles' ? [0, 60, 120] : [layer % 2 ? 135 : 45];
  return dirs.flatMap((a) => hatch(polys, a, (w * dirs.length) / d, 'infill', w, false));
}

// ---------------------------------------------------------------- strati

export async function slice(solid: Manifold, box: { min: number[]; max: number[] }, s: PrintSettings, tick: (f: number) => Promise<void>): Promise<Sliced> {
  const size: [number, number, number] = [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]];
  const f1 = (n: number) => n.toFixed(1).replace('.', ',');
  if (solid.isEmpty() || size[2] <= 0) throw new Error('Non c\'è ancora nessun volume da stampare. Estrudi almeno un contorno.');
  if (size[2] > s.bedZ + 1e-3) throw new Error(`Il pezzo è alto ${f1(size[2])} mm ma la stampante arriva a ${s.bedZ} mm.`);
  if (size[0] > s.bedX + 1e-3 || size[1] > s.bedY + 1e-3) throw new Error(`Il pezzo misura ${f1(size[0])} × ${f1(size[1])} mm e non entra nel piatto da ${s.bedX} × ${s.bedY} mm.`);
  const shift = s.center ? { x: s.bedX / 2 - (box.min[0] + box.max[0]) / 2, y: s.bedY / 2 - (box.min[1] + box.max[1]) / 2 } : { x: 0, y: 0 };
  if (box.min[0] + shift.x < -1e-3 || box.min[1] + shift.y < -1e-3 || box.max[0] + shift.x > s.bedX + 1e-3 || box.max[1] + shift.y > s.bedY + 1e-3)
    throw new Error('Una parte del pezzo è fuori dal piatto. Spostalo oppure attiva «Centra sul piatto».');

  const warnings: string[] = [], w = s.lineW, H = size[2];
  const model = solid.translate(shift.x, shift.y, -box.min[2]);
  const h0 = Math.min(s.firstLayerH, H), n = 1 + Math.max(0, Math.round((H - h0) / s.layerH));
  const zTop = (i: number) => h0 + i * s.layerH;

  // sezioni: quelle identiche condividono un unico id, così i pezzi estrusi si calcolano una volta sola
  const ids: number[] = [], secs: CrossSection[] = [], byKey = new Map<string, number>(), edges: Outline[][] = [];
  let lost = 0;
  for (let i = 0; i < n; i++) {
    const zm = i ? Math.min(zTop(i) - s.layerH / 2, H - 1e-4) : h0 / 2;
    const raw = model.slice(zm), c = raw.simplify(0.01);
    raw.delete();
    const polys = polysOf(c), key = polys.map((p) => p.map((q) => q[0].toFixed(3) + ',' + q[1].toFixed(3)).join(' ')).sort().join('|');
    let id = byKey.get(key);
    if (id === undefined) {
      id = secs.push(c) - 1; byKey.set(key, id);
      edges.push(polys.map((p) => {
        const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
        return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), e: new Float64Array(p.flatMap((a, k) => [...a, ...p[(k + 1) % p.length]])) };
      }));
      const o = c.offset(-0.3 * w, 'Miter', 2), g = o.offset(0.3 * w, 'Miter', 4);
      if (c.area() - g.area() > 0.05) {
        const miss = c.subtract(g), m2 = miss.offset(-0.02);
        if (m2.area() > 0.05) lost = Math.max(lost, miss.area());
        free(miss, m2);
      }
      free(o, g);
    } else c.delete();
    ids.push(id);
    if (i % 25 === 0) await tick((0.25 * i) / n);
  }
  if (lost > 0) warnings.push(`Alcuni dettagli sono più sottili di ${f1(0.6 * w)} mm e non verranno stampati: l'ugello non riesce a depositarli.`);
  if (secs[ids[0]].isEmpty()) warnings.push('Il primo strato è vuoto: controlla che il pezzo appoggi sul piatto.');

  // sbalzi e parti sospese
  const support: (CrossSection | null)[] = Array(n).fill(null);
  const reach = s.layerH * Math.tan((Math.min(80, s.supportAngle) * Math.PI) / 180);
  let over = 0, overZ = Infinity, floatZ = Infinity;
  const hang: (CrossSection | null)[] = Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    if (ids[i] === ids[i - 1]) continue;
    const below = secs[ids[i - 1]].offset(reach, 'Round', 2, 32), o0 = secs[ids[i]].subtract(below);
    below.delete();
    if (o0.area() < 0.5) { o0.delete(); continue; }
    const o1 = o0.offset(-0.2), o = o1.offset(0.2);
    if (o.area() > 0.5) {
      over += o.area(); overZ = Math.min(overZ, zTop(i - 1));
      for (const isl of secs[ids[i]].decompose()) { const t = isl.intersect(secs[ids[i - 1]]); if (t.isEmpty()) floatZ = Math.min(floatZ, zTop(i - 1)); free(t, isl); }
      hang[i] = o;
    } else o.delete();
    free(o0, o1);
  }
  if (s.supports) {
    let acc: CrossSection | null = null;
    // dall'alto verso il basso; uno strato vuoto sotto lo sbalzo permette di staccare il supporto
    for (let i = n - 3; i >= 0; i--) {
      const add = hang[i + 2];
      if (add) { const g = add.offset(0.8, 'Round', 2, 16), u: CrossSection = acc ? acc.add(g) : g; if (acc) free(acc, g); acc = u; }
      if (!acc) continue;
      const keep = secs[ids[i]].offset(0.7, 'Round', 2, 24), cut: CrossSection = acc.subtract(keep);
      free(keep, acc);
      acc = cut;
      const o = cut.offset(-0.4), back = o.offset(0.4);
      free(o);
      support[i] = back;
      if (i % 25 === 0) await tick(0.3);
    }
    free(acc);
    if (hang[1]) warnings.push('Lo sbalzo a ridosso del piatto è troppo basso per un supporto: potrebbe risultare imperfetto.');
  } else if (floatZ < Infinity) warnings.push(`A ${f1(floatZ)} mm di altezza una parte comincia nel vuoto. Attiva i supporti oppure appoggiala al resto del pezzo.`);
  else if (over > 0) warnings.push(`Da ${f1(overZ)} mm di altezza ci sono sbalzi (${Math.round(over)} mm²) senza nulla sotto. Se non sono ponti corti, attiva i supporti.`);
  free(...hang);

  // pareti e riempimenti
  const shellCache = new Map<number, { paths: TPath[]; inner: CrossSection }[]>(), fillCache = new Map<string, TPath[][]>();
  const layers: Layer[] = [], T = s.topLayers, B = s.bottomLayers, ov = 0.5 * w * 0.65;
  // intersezione delle sezioni vicine a blocchi (van Herk): poche operazioni per strato anche con molti strati pieni
  const L = B + T + 1, pre: CrossSection[] = [], suf: CrossSection[] = [], owned = new Set<CrossSection>();
  const meet = (a: CrossSection, i: number, j: number) => { if (ids[i] === ids[j]) return a; const c = a.intersect(secs[ids[i]]); owned.add(c); return c; };
  const block = (b: number) => {
    const lo = b * L, hi = Math.min(n, lo + L) - 1;
    if (pre[lo]) return;
    pre[lo] = secs[ids[lo]]; for (let i = lo + 1; i <= hi; i++) pre[i] = meet(pre[i - 1], i, i - 1);
    suf[hi] = secs[ids[hi]]; for (let i = hi - 1; i >= lo; i--) suf[i] = meet(suf[i + 1], i, i + 1);
  };
  const covered = (a: number, b: number): CrossSection => {
    block(Math.floor(a / L)); block(Math.floor(b / L));
    return suf[a].intersect(pre[b]);
  };
  const idAt = (i: number) => (i < 0 || i >= n ? -1 : ids[i]);
  for (let i = 0; i < n; i++) {
    const win: number[] = [];
    for (let k = -B; k <= T; k++) win.push(idAt(i + k));
    const key = win.join(',') + (i % 2 ? 'a' : 'b');
    let islands = fillCache.get(key);
    if (!islands) {
      let sh = shellCache.get(ids[i]);
      if (!sh) {
        const dec = secs[ids[i]].decompose();
        sh = dec.map((d) => shells(d, w, s.walls));
        free(...dec);
        shellCache.set(ids[i], sh);
      }
      const all = win.includes(-1) || s.infill >= 100;
      const cov = all || win.every((x) => x === ids[i]) ? null : covered(i - B, i + T);
      islands = sh.map(({ paths, inner }) => {
        const out = [...paths];
        if (inner.isEmpty()) return out;
        const put = (r: CrossSection, solidFill: boolean) => {
          const c = r.offset(-ov, 'Miter', 2), p = polysOf(c);
          out.push(...(solidFill ? hatch(p, i % 2 ? 135 : 45, w, 'solid', w, true) : sparse(p, s, i)));
          c.delete();
        };
        if (all) put(inner, true);
        else if (!cov) put(inner, false);
        else {
          const open = inner.subtract(cov), o1 = open.offset(-0.1), grown = o1.offset(0.1 + 2 * w, 'Miter', 2);
          let full = grown.intersect(inner), rest = inner.subtract(full);
          if (rest.area() < 6) { free(full, rest); full = inner.offset(0); rest = inner.subtract(full); }
          if (!full.isEmpty()) put(full, true);
          if (!rest.isEmpty()) put(rest, false);
          free(open, o1, grown, full, rest);
        }
        return out;
      });
      free(cov);
      fillCache.set(key, islands);
    }
    const under: TPath[] = [];
    const sup = support[i];
    if (sup && !sup.isEmpty()) {
      const c = sup.offset(-w / 2);
      for (const p of polysOf(c)) if (perim(p) > 3) under.push({ type: 'support', pts: p.flat(), closed: true, w });
      const up = support[i + 2], top = up ? sup.subtract(up) : sup.offset(0), t1 = top.offset(-0.3), t2 = t1.offset(0.3), dense = t2.intersect(c), loose = c.subtract(dense);
      under.push(...hatch(polysOf(loose), i % 2 ? 0 : 90, 3, 'support', w, false), ...hatch(polysOf(dense), 0, 1.2, 'support', w, true));
      free(c, top, t1, t2, dense, loose);
    }
    if (i === 0 && s.adhesion !== 'none') {
      const foot = sup ? secs[ids[0]].add(sup) : secs[ids[0]].offset(0), rings: TPath[] = [];
      const brim = s.adhesion === 'brim', count = brim ? Math.max(1, Math.round(s.brimW / w)) : 2;
      for (let k = count - 1; k >= 0; k--) {
        const c = foot.offset((brim ? 0 : 5) + (k + 0.5) * w, 'Round', 2, 64);
        for (const p of polysOf(c)) {
          // solo anelli esterni: un bordo dentro i fori sarebbe difficile da togliere
          let a = 0; p.forEach((q, j) => { const r = p[(j + 1) % p.length]; a += q[0] * r[1] - r[0] * q[1]; });
          if (a > 0) rings.push({ type: 'skirt', pts: p.flat(), closed: true, w });
        }
        c.delete();
      }
      foot.delete();
      const outB = rings.some((r) => r.pts.some((q, j) => q < 0 || q > (j % 2 ? s.bedY : s.bedX)));
      if (outB) warnings.push('Il pezzo occupa quasi tutto il piatto: il bordo di adesione non ci sta ed è stato tolto.');
      else under.unshift(...rings);
    }
    layers.push({ z: zTop(i), h: i ? s.layerH : h0, pre: under, islands, edges: edges[ids[i]] });
    if (i % 10 === 0) await tick(0.3 + (0.6 * i) / n);
  }
  shellCache.forEach((l) => l.forEach((x) => x.inner.delete()));
  free(...owned, ...secs, ...support);
  model.delete();
  return { layers, warnings, shift, size };
}

