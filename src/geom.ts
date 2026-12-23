import type { NewEntity, PV, V } from './types.ts';

export const TAU = Math.PI * 2;
export const EPS = 1e-9;

export const v = (x: number, y: number): V => ({ x, y });
export const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: V, k: number): V => ({ x: a.x * k, y: a.y * k });
export const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
export const cross = (a: V, b: V) => a.x * b.y - a.y * b.x;
export const len = (a: V) => Math.hypot(a.x, a.y);
export const dist = (a: V, b: V) => Math.hypot(a.x - b.x, a.y - b.y);
export const mid = (a: V, b: V): V => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const unit = (a: V): V => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; };
export const perp = (a: V): V => ({ x: -a.y, y: a.x });
export const angle = (a: V) => Math.atan2(a.y, a.x);
export const polar = (c: V, r: number, a: number): V => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
export const lerp = (a: V, b: V, t: number): V => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
/** Riporta un angolo in [0, 2π). */
export const norm = (a: number) => { const r = a % TAU; return r < 0 ? r + TAU : r; };
export const same = (a: V, b: V, tol = 1e-6) => dist(a, b) <= tol;

// ---------------------------------------------------------------- segmenti

export interface LineSeg { k: 'L'; a: V; b: V }
/** Arco: parte dall'angolo a0 e percorre `sw` radianti (positivo = antiorario). */
export interface ArcSeg { k: 'A'; c: V; r: number; a0: number; sw: number }
export type Seg = LineSeg | ArcSeg;
export interface Path { segs: Seg[]; closed: boolean }

export const segStart = (s: Seg) => (s.k === 'L' ? s.a : polar(s.c, s.r, s.a0));
export const segEnd = (s: Seg) => (s.k === 'L' ? s.b : polar(s.c, s.r, s.a0 + s.sw));
export const segAt = (s: Seg, t: number) => (s.k === 'L' ? lerp(s.a, s.b, t) : polar(s.c, s.r, s.a0 + s.sw * t));
export const segLen = (s: Seg) => (s.k === 'L' ? dist(s.a, s.b) : Math.abs(s.sw) * s.r);
export const segRev = (s: Seg): Seg => (s.k === 'L' ? { k: 'L', a: s.b, b: s.a } : { ...s, a0: s.a0 + s.sw, sw: -s.sw });
export const segSub = (s: Seg, t0: number, t1: number): Seg =>
  s.k === 'L' ? { k: 'L', a: segAt(s, t0), b: segAt(s, t1) } : { ...s, a0: s.a0 + s.sw * t0, sw: s.sw * (t1 - t0) };
/** Direzione (versore) di percorrenza nel punto t. */
export const segDir = (s: Seg, t: number): V => {
  if (s.k === 'L') return unit(sub(s.b, s.a));
  const a = s.a0 + s.sw * t;
  return s.sw > 0 ? { x: -Math.sin(a), y: Math.cos(a) } : { x: Math.sin(a), y: -Math.cos(a) };
};

export function segFromBulge(p: V, q: V, b?: number): Seg {
  if (!b || Math.abs(b) < 1e-9 || dist(p, q) < EPS) return { k: 'L', a: v(p.x, p.y), b: v(q.x, q.y) };
  const sw = 4 * Math.atan(b);
  const d = dist(p, q);
  const r = d / (2 * Math.abs(Math.sin(sw / 2)));
  // il centro sta sulla normale al punto medio della corda
  const m = mid(p, q);
  const c = add(m, mul(perp(unit(sub(q, p))), d / (2 * Math.tan(sw / 2))));
  return { k: 'A', c, r, a0: angle(sub(p, c)), sw };
}
export const bulgeOf = (s: Seg) => (s.k === 'L' ? 0 : Math.tan(s.sw / 4));

/** Parametro t di un angolo lungo l'arco; può uscire da [0,1] se il punto è fuori dall'arco. */
function arcParam(s: ArcSeg, a: number): number {
  const d = s.sw > 0 ? norm(a - s.a0) : norm(s.a0 - a);
  const sw = Math.abs(s.sw);
  if (d <= sw + 1e-9) return d / sw;
  // fuori: sceglie il lato più vicino, così "poco prima dell'inizio" diventa un t negativo
  return d - sw < TAU - d ? d / sw : (d - TAU) / sw;
}

export function closestOnSeg(s: Seg, p: V): { t: number; p: V; d: number } {
  let t: number;
  if (s.k === 'L') {
    const ab = sub(s.b, s.a), l2 = dot(ab, ab);
    t = l2 < EPS ? 0 : dot(sub(p, s.a), ab) / l2;
    t = Math.min(1, Math.max(0, t));
  } else {
    t = same(p, s.c) ? 0 : arcParam(s, angle(sub(p, s.c)));
    if (t < 0 || t > 1) t = dist(p, segStart(s)) < dist(p, segEnd(s)) ? 0 : 1;
  }
  const q = segAt(s, t);
  return { t, p: q, d: dist(p, q) };
}

export interface Hit { p: V; t: number; u: number }

/** Intersezioni tra due segmenti; con extA/extB i segmenti sono prolungati all'infinito (o al cerchio intero). */
export function interSeg(A: Seg, B: Seg, extA = false, extB = false): Hit[] {
  const out: Hit[] = [];
  const tol = 1e-7;
  const push = (p: V, t: number, u: number) => {
    const ta = tol / Math.max(segLen(A), tol), tb = tol / Math.max(segLen(B), tol);
    if (!extA && (t < -ta || t > 1 + ta)) return;
    if (!extB && (u < -tb || u > 1 + tb)) return;
    out.push({ p, t, u });
  };
  const par = (s: Seg, p: V) => s.k === 'A' ? arcParam(s, angle(sub(p, s.c))) : dot(sub(p, s.a), sub(s.b, s.a)) / dot(sub(s.b, s.a), sub(s.b, s.a));
  if (A.k === 'L' && B.k === 'L') {
    const r = sub(A.b, A.a), s = sub(B.b, B.a), den = cross(r, s);
    if (Math.abs(den) < 1e-12 * (len(r) * len(s) + 1e-30) || den === 0) return out;
    const w = sub(B.a, A.a), t = cross(w, s) / den, u = cross(w, r) / den;
    push(lerp(A.a, A.b, t), t, u);
  } else if (A.k === 'L' || B.k === 'L') {
    const L = (A.k === 'L' ? A : B) as LineSeg, C = (A.k === 'L' ? B : A) as ArcSeg;
    const d = unit(sub(L.b, L.a)), f = sub(C.c, L.a), h = dot(f, d);
    const foot = add(L.a, mul(d, h)), e = dist(foot, C.c);
    if (e > C.r + 1e-7) return out;
    const k = Math.sqrt(Math.max(0, C.r * C.r - e * e));
    for (const s of k < 1e-6 ? [0] : [-k, k]) {
      const p = add(foot, mul(d, s));
      push(p, par(A, p), par(B, p));
    }
  } else {
    const d = dist(A.c, B.c);
    if (d < 1e-9 || d > A.r + B.r + 1e-7 || d < Math.abs(A.r - B.r) - 1e-7) return out;
    const x = (d * d + A.r * A.r - B.r * B.r) / (2 * d);
    const k = Math.sqrt(Math.max(0, A.r * A.r - x * x));
    const u = unit(sub(B.c, A.c)), m = add(A.c, mul(u, x));
    for (const s of k < 1e-6 ? [0] : [-k, k]) {
      const p = add(m, mul(perp(u), s));
      push(p, par(A, p), par(B, p));
    }
  }
  return out;
}

// ---------------------------------------------------------------- percorsi

export function polyPath(pts: PV[], closed: boolean): Path {
  const segs: Seg[] = [];
  const n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    if (dist(p, q) > 1e-9) segs.push(segFromBulge(p, q, p.b));
  }
  return { segs, closed };
}

/** Curva qualsiasi approssimata con archi: ognuno passa per due punti della curva e per quello a metà. */
export function curvePts(f: (t: number) => V, t0: number, t1: number, n: number, closed = false): PV[] {
  const out: PV[] = [];
  for (let i = 0; i < n; i++) {
    const s = (t1 - t0) / n, p = f(t0 + i * s), m = f(t0 + (i + 0.5) * s), q = f(t0 + (i + 1) * s), a = sub(m, p), b = sub(q, m), w = Math.atan2(cross(a, b), dot(a, b));
    out.push(Math.abs(w) > 1e-7 ? { ...p, b: Math.tan(w / 2) } : p);
  }
  if (!closed) out.push(f(t1));
  return out;
}

/** Trasforma una catena di segmenti in un'entità: linea, arco, cerchio o polilinea. */
export function pathToEntity(path: Path): NewEntity | null {
  const segs = path.segs.filter((s) => segLen(s) > 1e-6);
  if (!segs.length) return null;
  if (segs.length === 1) {
    const s = segs[0];
    if (s.k === 'L') return { t: 'line', a: s.a, b: s.b };
    if (Math.abs(s.sw) >= TAU - 1e-9) return { t: 'circle', c: s.c, r: s.r };
    return s.sw > 0
      ? { t: 'arc', c: s.c, r: s.r, a0: norm(s.a0), a1: norm(s.a0 + s.sw) }
      : { t: 'arc', c: s.c, r: s.r, a0: norm(s.a0 + s.sw), a1: norm(s.a0) };
  }
  const pts: PV[] = [];
  const put = (s: Seg) => {
    // un bulge oltre i 180° è impreciso: spezza l'arco
    if (s.k === 'A' && Math.abs(s.sw) > Math.PI + 1e-6) { put(segSub(s, 0, 0.5)); put(segSub(s, 0.5, 1)); return; }
    const p = segStart(s), b = bulgeOf(s);
    pts.push(b ? { x: p.x, y: p.y, b } : { x: p.x, y: p.y });
  };
  segs.forEach(put);
  if (!path.closed) { const e = segEnd(segs[segs.length - 1]); pts.push({ x: e.x, y: e.y }); }
  return { t: 'poly', pts, closed: path.closed };
}

export const pathRev = (p: Path): Path => ({ closed: p.closed, segs: p.segs.map(segRev).reverse() });

/** Parte di percorso tra i parametri globali s0 e s1 (indice segmento + frazione). Se chiuso, s1 può superare n. */
export function subPath(p: Path, s0: number, s1: number): Seg[] {
  const n = p.segs.length, out: Seg[] = [];
  for (let i = Math.floor(s0 + 1e-9); i < s1 - 1e-9; i++) {
    const t0 = Math.max(0, s0 - i), t1 = Math.min(1, s1 - i);
    if (t1 - t0 > 1e-9) out.push(segSub(p.segs[((i % n) + n) % n], t0, t1));
  }
  // un cerchio tagliato a cavallo del punto iniziale torna in un solo arco
  if (out.length === 2 && n === 1 && out[0].k === 'A' && out[1].k === 'A') return [{ ...out[0], sw: out[0].sw + out[1].sw }];
  return out;
}

export function closestOnPath(p: Path, q: V): { s: number; p: V; d: number; i: number } {
  let best = { s: 0, p: q, d: Infinity, i: 0 };
  p.segs.forEach((sg, i) => { const c = closestOnSeg(sg, q); if (c.d < best.d) best = { s: i + c.t, p: c.p, d: c.d, i }; });
  return best;
}

/** Punti lungo il percorso con errore di corda massimo `tol` mm. */
export function flatten(p: Path, tol = 0.02): V[] {
  const out: V[] = [];
  for (const s of p.segs) {
    out.push(segStart(s));
    if (s.k === 'A') {
      const step = 2 * Math.acos(Math.max(0.5, 1 - tol / Math.max(s.r, tol)));
      const n = Math.max(2, Math.ceil(Math.abs(s.sw) / Math.min(step, Math.PI / 24)));
      for (let i = 1; i < n; i++) out.push(segAt(s, i / n));
    }
  }
  if (!p.closed && p.segs.length) out.push(segEnd(p.segs[p.segs.length - 1]));
  return out;
}

export function polyArea(pts: V[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  return a / 2;
}

export function inPoly(p: V, pts: V[]): boolean {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

// ---------------------------------------------------------------- operazioni CAD

export interface Chain { segs: Seg[]; closed: boolean; ids: number[] }

/** Unisce tratti aperti che si toccano agli estremi in catene (chiuse quando possibile). */
export function chain(items: { id: number; segs: Seg[] }[], tol = 0.02): Chain[] {
  const ends = items.map((i) => [segStart(i.segs[0]), segEnd(i.segs[i.segs.length - 1])]), used = items.map(() => false), out: Chain[] = [];
  // estremi in una griglia di celle larghe quanto la tolleranza, per trovare subito i vicini
  const cells = new Map<string, number[]>(), cell = (n: number) => Math.floor(n / tol);
  ends.forEach((e, i) => e.forEach((p, k) => { const c = cell(p.x) + ',' + cell(p.y), l = cells.get(c); if (l) l.push(i * 2 + k); else cells.set(c, [i * 2 + k]); }));
  const next = (p: V) => {
    let best = -1, bd = tol;
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (const j of cells.get(cell(p.x) + x + ',' + (cell(p.y) + y)) ?? []) {
      const d = used[j >> 1] ? Infinity : dist(p, ends[j >> 1][j & 1]);
      if (d < bd || (d === bd && (best < 0 || j < best))) { bd = d; best = j; }
    }
    return best;
  };
  items.forEach((it, i) => {
    if (used[i]) return;
    used[i] = true;
    const ids = [it.id], after: Seg[][] = [it.segs], before: Seg[][] = [];
    let [s, e] = ends[i];
    const closed = () => dist(s, e) <= tol;
    for (const back of [false, true]) while (!closed()) {
      const j = next(back ? s : e);
      if (j < 0) break;
      const o = items[j >> 1], far = ends[j >> 1][1 - (j & 1)], flip = back ? (j & 1) === 0 : (j & 1) === 1, segs = flip ? o.segs.map(segRev).reverse() : o.segs;
      used[j >> 1] = true; ids.push(o.id);
      if (back) { before.push(segs); s = far; } else { after.push(segs); e = far; }
    }
    const segs = [...before.reverse(), ...after].flat();
    out.push({ segs, closed: segs.length > 1 && closed(), ids });
  });
  return out;
}

/** Raccordo di raggio r nel vertice v tra i lati v→p e v→q: punti di tangenza e bulge dell'arco da p' a q'. */
export function filletCorner(p: V, vtx: V, q: V, r: number): { a: V; b: V; bulge: number; t: number } | null {
  const u = unit(sub(p, vtx)), w = unit(sub(q, vtx));
  const cs = Math.max(-1, Math.min(1, dot(u, w))), th = Math.acos(cs);
  if (th < 1e-4 || Math.PI - th < 1e-4) return null;
  const t = r / Math.tan(th / 2);
  if (t > dist(p, vtx) + 1e-6 || t > dist(q, vtx) + 1e-6) return null;
  const sweep = Math.PI - th;
  return { a: add(vtx, mul(u, t)), b: add(vtx, mul(w, t)), bulge: Math.tan(sweep / 4) * (cross(sub(vtx, p), sub(q, vtx)) > 0 ? 1 : -1), t };
}

/** Parallela esatta (linee e archi). `d` positivo = a sinistra del verso di percorrenza. Null se degenera. */
export function offsetPath(p: Path, d: number): Path | null {
  const off: Seg[] = [];
  for (const s of p.segs) {
    if (s.k === 'L') {
      const n = mul(perp(unit(sub(s.b, s.a))), d);
      off.push({ k: 'L', a: add(s.a, n), b: add(s.b, n) });
    } else {
      const r = s.sw > 0 ? s.r - d : s.r + d;
      if (r <= 1e-6) return null;
      off.push({ ...s, r });
    }
  }
  const n = off.length;
  if (n === 1) return { segs: off, closed: p.closed };
  const joints: (V | null)[] = [];
  for (let i = 0; i < (p.closed ? n : n - 1); i++) {
    const A = off[i], B = off[(i + 1) % n];
    const e = segEnd(A), s = segStart(B);
    if (dist(e, s) < 1e-6) { joints.push(e); continue; }
    const hits = interSeg(A, B, true, true).sort((x, y) => dist(x.p, e) + dist(x.p, s) - dist(y.p, e) - dist(y.p, s));
    if (!hits.length) return null;
    joints.push(hits[0].p);
  }
  const segs = off.map((s, i): Seg => {
    const a = i > 0 ? joints[i - 1]! : p.closed ? joints[n - 1]! : segStart(s);
    const b = i < joints.length ? joints[i]! : segEnd(s);
    if (s.k === 'L') return { k: 'L', a, b };
    const a0 = angle(sub(a, s.c)), a1 = angle(sub(b, s.c));
    let sw = s.sw > 0 ? norm(a1 - a0) : -norm(a0 - a1);
    if (Math.abs(sw) > TAU - 1e-6 && Math.abs(s.sw) < Math.PI) sw = 0;
    return { ...s, a0, sw };
  });
  // un lato che ha invertito il verso significa che la distanza è troppo grande per la forma
  for (let i = 0; i < n; i++) {
    const o = off[i], s = segs[i];
    if (o.k === 'L' && s.k === 'L' && dot(sub(o.b, o.a), sub(s.b, s.a)) <= 0) return null;
    if (o.k === 'A' && s.k === 'A' && Math.abs(s.sw) > Math.abs(o.sw) + Math.PI) return null;
  }
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (p.closed && i === 0 && j === n - 1) continue;
    if (interSeg(segs[i], segs[j]).length) return null;
  }
  return { segs, closed: p.closed };
}

export interface Box { x0: number; y0: number; x1: number; y1: number }
export const emptyBox = (): Box => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
export const growBox = (b: Box, p: V) => { b.x0 = Math.min(b.x0, p.x); b.y0 = Math.min(b.y0, p.y); b.x1 = Math.max(b.x1, p.x); b.y1 = Math.max(b.y1, p.y); return b; };
export const joinBox = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
export const boxHas = (b: Box, p: V, m = 0) => p.x >= b.x0 - m && p.x <= b.x1 + m && p.y >= b.y0 - m && p.y <= b.y1 + m;
