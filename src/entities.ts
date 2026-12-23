import type { Doc, Entity, Layer, NewEntity, PV, V } from './types.ts';
import {
  TAU, add, angle, chain, closestOnPath, curvePts, dist, dot, emptyBox, flatten, growBox, inPoly, interSeg, len, mid, mul, norm, perp, polar,
  polyArea, polyPath, segAt, segEnd, segStart, sub, unit, v, type Box, type Path, type Seg,
} from './geom.ts';
import { textOutlines, textWidth } from './text.ts';

type Any = Entity | NewEntity;

export const TYPE_NAME: Record<Entity['t'], string> = {
  line: 'Linea', poly: 'Polilinea', circle: 'Cerchio', arc: 'Arco', ellipse: 'Ellisse', text: 'Testo', dim: 'Quota', rdim: 'Quota radiale',
};

const ellipsePts = (c: V, rx: number, ry: number, rot: number, n: number): V[] => {
  const cs = Math.cos(rot), sn = Math.sin(rot);
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * TAU, x = rx * Math.cos(a), y = ry * Math.sin(a);
    return v(c.x + x * cs - y * sn, c.y + x * sn + y * cs);
  });
};

export type Ell = Extract<Any, { t: 'ellipse' }>;
export const ellAt = (e: Ell, a: number): V => { const x = e.rx * Math.cos(a), y = e.ry * Math.sin(a), c = Math.cos(e.rot), s = Math.sin(e.rot); return v(e.c.x + x * c - y * s, e.c.y + x * s + y * c); };
/** Angolo parametrico del punto dell'ellisse nella direzione di p. */
export const ellParam = (e: Ell, p: V) => { const d = sub(p, e.c), c = Math.cos(e.rot), s = Math.sin(e.rot), a = norm(Math.atan2((-d.x * s + d.y * c) / e.ry, (d.x * c + d.y * s) / e.rx)); return a > TAU - 1e-9 ? 0 : a; };
/** Inizio e ampiezza in angolo parametrico: 2π per l'ellisse intera. */
export const ellSpan = (e: Ell): [number, number] => { if (e.a0 === undefined || e.a1 === undefined) return [0, TAU]; const w = norm(e.a1 - e.a0); return [e.a0, w < 1e-9 ? TAU : w]; };
export const isFull = (e: Ell) => e.a0 === undefined || e.a1 === undefined;

// ---------------------------------------------------------------- livelli
type Lays = Pick<Doc, 'layers'>;
export const layerOf = (d: Lays, e: { lay?: number }): Layer => d.layers.find((l) => l.id === (e.lay ?? 0)) ?? d.layers[0];
export const visible = (d: Lays, e: { lay?: number }) => layerOf(d, e).on;
/** Si può selezionare e modificare: livello acceso e non bloccato. */
export const usable = (d: Lays, e: { lay?: number }) => { const l = layerOf(d, e); return l.on && !l.lock; };

/** Aggiunge un livello, oppure restituisce quello che ha già questo nome. */
export function addLayer(d: Lays, name: string, color = '#14181f', on = true, lock = false): Layer {
  const n = name.trim().slice(0, 60) || 'Livello', old = d.layers.find((l) => l.name.toLowerCase() === n.toLowerCase());
  if (old) return old;
  const l: Layer = { id: Math.max(...d.layers.map((x) => x.id)) + 1, name: n, color, on, lock };
  d.layers.push(l);
  return l;
}
export const typeName = (e: Entity) => (asRect(e) ? 'Rettangolo' : e.t === 'ellipse' && !isFull(e) ? 'Arco di ellisse' : TYPE_NAME[e.t]);

/** Vertici con bulge di una polilinea o di un'ellisse, che diventa una catena di archi. */
export function polyOf(e: Extract<Any, { t: 'poly' | 'ellipse' }>): { pts: PV[]; closed: boolean } {
  if (e.t === 'poly') return e;
  const [a, w] = ellSpan(e), closed = isFull(e);
  return { pts: curvePts((t) => ellAt(e, t), a, a + w, Math.max(4, Math.ceil((w / TAU) * 96 - 1e-9)), closed), closed };
}
/** Percorso esatto dell'entità (le ellissi sono approssimate con archi). Null per testi e quote. */
export function toPath(e: Any): Path | null {
  switch (e.t) {
    case 'line': return { segs: [{ k: 'L', a: e.a, b: e.b }], closed: false };
    case 'arc': { const sw = norm(e.a1 - e.a0); return { segs: [{ k: 'A', c: e.c, r: e.r, a0: e.a0, sw: sw < 1e-9 ? TAU : sw }], closed: false }; }
    case 'circle': return { segs: [{ k: 'A', c: e.c, r: e.r, a0: 0, sw: TAU }], closed: true };
    case 'poly': case 'ellipse': { const p = polyOf(e); return polyPath(p.pts, p.closed); }
    default: return null;
  }
}

const textLocal = (e: Extract<Any, { t: 'text' }>) => {
  const cs = Math.cos(e.rot), sn = Math.sin(e.rot), m = e.mir ? -1 : 1;
  return (p: V) => v(e.p.x + p.x * cs - p.y * m * sn, e.p.y + p.x * sn + p.y * m * cs);
};
export const textLoops = (e: Extract<Any, { t: 'text' }>): V[][] => { const f = textLocal(e); return textOutlines(e.s, e.h).map((l) => l.map(f)); };
const textQuad = (e: Extract<Any, { t: 'text' }>): V[] => {
  const w = textWidth(e.s, e.h) || e.h, f = textLocal(e);
  return [v(0, 0), v(w, 0), v(w, e.h), v(0, e.h)].map(f);
};

const circleN = (r: number) => Math.min(256, Math.max(32, 4 * Math.ceil(TAU / (2 * Math.acos(1 - Math.min(0.5, 0.01 / Math.max(r, 0.02)))) / 4)));

/** Contorni chiusi pronti per diventare un solido, oppure null se l'entità è aperta. */
export function outline(e: Any): V[][] | null {
  switch (e.t) {
    case 'circle': return [ellipsePts(e.c, e.r, e.r, 0, circleN(e.r))];
    case 'ellipse': return isFull(e) ? [ellipsePts(e.c, e.rx, e.ry, e.rot, circleN(Math.max(e.rx, e.ry)))] : null;
    case 'poly': return e.closed && e.pts.length > 1 ? [flatten(polyPath(e.pts, true), 0.01)] : null;
    case 'text': { const l = textLoops(e); return l.length ? l : null; }
    default: return null;
  }
}
export const isClosed = (e: Any) => e.t === 'circle' || (e.t === 'ellipse' && isFull(e)) || (e.t === 'text' && e.s.trim() !== '') || (e.t === 'poly' && e.closed && Math.abs(polyArea(flatten(polyPath(e.pts, true), 0.05))) > 1e-4);

export function dimGeom(e: Extract<Any, { t: 'dim' }>) {
  let p: V, q: V, val: number;
  if (e.axis === 'h') { p = v(e.a.x, e.a.y + e.off); q = v(e.b.x, e.a.y + e.off); val = Math.abs(e.b.x - e.a.x); }
  else if (e.axis === 'v') { p = v(e.a.x + e.off, e.a.y); q = v(e.a.x + e.off, e.b.y); val = Math.abs(e.b.y - e.a.y); }
  else { const n = mul(perp(unit(sub(e.b, e.a))), e.off); p = add(e.a, n); q = add(e.b, n); val = dist(e.a, e.b); }
  return { p, q, val, m: mid(p, q) };
}
export const rdimEnd = (e: Extract<Any, { t: 'rdim' }>) => polar(e.c, e.r, e.ang);

export function bbox(e: Any): Box {
  const b = emptyBox();
  const p = toPath(e);
  if (p) {
    for (const s of p.segs) {
      growBox(b, segStart(s)); growBox(b, segEnd(s));
      if (s.k === 'A') for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2, d = s.sw > 0 ? norm(a - s.a0) : norm(s.a0 - a);
        if (d <= Math.abs(s.sw)) growBox(b, polar(s.c, s.r, a));
      }
    }
  } else if (e.t === 'text') textQuad(e).forEach((q) => growBox(b, q));
  else if (e.t === 'dim') { const g = dimGeom(e); [e.a, e.b, g.p, g.q].forEach((q) => growBox(b, q)); }
  else if (e.t === 'rdim') { growBox(b, e.c); growBox(b, rdimEnd(e)); }
  return b;
}

/** Distanza dal punto alla geometria visibile dell'entità. */
export function hitDist(e: Entity, p: V): number {
  const path = toPath(e);
  if (path) return closestOnPath(path, p).d;
  const line = (a: V, b: V) => closestOnPath({ segs: [{ k: 'L', a, b }], closed: false }, p).d;
  if (e.t === 'text') { const q = textQuad(e); return inPoly(p, q) ? 0 : Math.min(...q.map((a, i) => line(a, q[(i + 1) % 4]))); }
  if (e.t === 'dim') { const g = dimGeom(e); return Math.min(line(g.p, g.q), line(e.a, g.p), line(e.b, g.q)); }
  if (e.t === 'rdim') return line(e.dia ? polar(e.c, e.r, e.ang + Math.PI) : e.c, rdimEnd(e));
  return Infinity;
}

// ---------------------------------------------------------------- trasformazioni

/** Similitudine: (specchio su X) → scala → rotazione → traslazione. */
export interface Xf { flip: boolean; k: number; rot: number; tx: number; ty: number }
export const move = (d: V): Xf => ({ flip: false, k: 1, rot: 0, tx: d.x, ty: d.y });
const about = (c: V, m: Omit<Xf, 'tx' | 'ty'>): Xf => { const q = xfp({ ...m, tx: 0, ty: 0 }, c); return { ...m, tx: c.x - q.x, ty: c.y - q.y }; };
export const rotate = (c: V, a: number): Xf => about(c, { flip: false, k: 1, rot: a });
export const scale = (c: V, k: number): Xf => about(c, { flip: false, k, rot: 0 });
export const mirror = (a: V, b: V): Xf => about(a, { flip: true, k: 1, rot: 2 * angle(sub(b, a)) });

export function xfp(m: Xf, p: V): V {
  const x = p.x * m.k, y = (m.flip ? -p.y : p.y) * m.k, c = Math.cos(m.rot), s = Math.sin(m.rot);
  return { x: x * c - y * s + m.tx, y: x * s + y * c + m.ty };
}

export function transform<T extends Any>(e: T, m: Xf): T {
  const f = (p: V) => xfp(m, p), ang = (a: number) => (m.flip ? -a : a) + m.rot;
  const r = ((): Any => {
    switch (e.t) {
      case 'line': return { ...e, a: f(e.a), b: f(e.b) };
      case 'poly': return { ...e, pts: e.pts.map((p): PV => (p.b ? { ...f(p), b: m.flip ? -p.b : p.b } : f(p))) };
      case 'circle': return { ...e, c: f(e.c), r: e.r * m.k };
      case 'arc': return { ...e, c: f(e.c), r: e.r * m.k, a0: norm(ang(m.flip ? e.a1 : e.a0)), a1: norm(ang(m.flip ? e.a0 : e.a1)) };
      case 'ellipse': return { ...e, c: f(e.c), rx: e.rx * m.k, ry: e.ry * m.k, rot: norm(ang(e.rot)), ...(isFull(e) ? {} : m.flip ? { a0: norm(-e.a1!), a1: norm(-e.a0!) } : {}) };
      case 'text': return { ...e, p: f(e.p), h: e.h * m.k, rot: norm(ang(e.rot)), mir: m.flip ? !e.mir : e.mir };
      case 'dim': {
        if (e.axis && (m.flip || Math.abs(Math.sin(m.rot)) > 1e-9)) {
          // una quota orizzontale/verticale ruotata diventa allineata ai due punti proiettati
          const g = dimGeom(e), a = e.axis === 'h' ? v(e.a.x, e.a.y) : e.a, b = e.axis === 'h' ? v(e.b.x, e.a.y) : v(e.a.x, e.b.y);
          const n = perp(unit(sub(f(b), f(a))));
          return { ...e, axis: undefined, a: f(a), b: f(b), off: dot(sub(f(g.p), f(a)), n) };
        }
        return { ...e, a: f(e.a), b: f(e.b), off: e.off * m.k * (m.flip ? -1 : 1) };
      }
      case 'rdim': return { ...e, c: f(e.c), r: e.r * m.k, ang: norm(ang(e.ang)) };
    }
  })();
  return r as T;
}

// ---------------------------------------------------------------- snap e grip

export type SnapKind = 'end' | 'mid' | 'cen' | 'quad' | 'int' | 'perp' | 'near' | 'grid';
export interface Snap { p: V; k: SnapKind }

export function snapPoints(e: Entity): Snap[] {
  const out: Snap[] = [];
  const segs = (ss: Seg[]) => ss.forEach((s) => {
    out.push({ p: segStart(s), k: 'end' }, { p: segEnd(s), k: 'end' }, { p: segAt(s, 0.5), k: 'mid' });
    if (s.k === 'A') out.push({ p: s.c, k: 'cen' });
  });
  switch (e.t) {
    case 'line': case 'arc': case 'poly': {
      segs(toPath(e)!.segs);
      if (e.t === 'poly' && e.closed) { const b = bbox(e); out.push({ p: v((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2), k: 'cen' }); }
      break;
    }
    case 'circle': out.push({ p: e.c, k: 'cen' }); for (let i = 0; i < 4; i++) out.push({ p: polar(e.c, e.r, (i * Math.PI) / 2), k: 'quad' }); break;
    case 'ellipse': {
      const [a, w] = ellSpan(e), full = isFull(e);
      out.push({ p: e.c, k: 'cen' });
      for (let i = 0; i < 4; i++) if (full || norm((i * Math.PI) / 2 - a) <= w) out.push({ p: ellAt(e, (i * Math.PI) / 2), k: 'quad' });
      if (!full) out.push({ p: ellAt(e, a), k: 'end' }, { p: ellAt(e, a + w), k: 'end' });
      break;
    }
    case 'text': out.push({ p: e.p, k: 'end' }); break;
    case 'dim': out.push({ p: e.a, k: 'end' }, { p: e.b, k: 'end' }); break;
  }
  return out;
}

export function intersections(a: Entity, b: Entity): V[] {
  const pa = toPath(a), pb = toPath(b), out: V[] = [];
  if (pa && pb) for (const s of pa.segs) for (const t of pb.segs) for (const h of interSeg(s, t)) out.push(h.p);
  return out;
}

export function grips(e: Entity): V[] {
  switch (e.t) {
    case 'line': return [e.a, e.b, mid(e.a, e.b)];
    case 'poly': return e.pts.map((p) => v(p.x, p.y));
    case 'circle': return [e.c, ...[0, 1, 2, 3].map((i) => polar(e.c, e.r, (i * Math.PI) / 2))];
    case 'arc': return [e.c, polar(e.c, e.r, e.a0), polar(e.c, e.r, e.a1), polar(e.c, e.r, e.a0 + norm(e.a1 - e.a0) / 2)];
    case 'ellipse': return [e.c, ellAt(e, 0), ellAt(e, Math.PI / 2), ...(isFull(e) ? [] : [ellAt(e, e.a0!), ellAt(e, e.a1!)])];
    case 'text': return [e.p];
    case 'dim': return [e.a, e.b, dimGeom(e).m];
    case 'rdim': return [rdimEnd(e)];
  }
}

export function moveGrip(e: Entity, i: number, p: V): Entity {
  switch (e.t) {
    case 'line': return i === 0 ? { ...e, a: p } : i === 1 ? { ...e, b: p } : transform(e, move(sub(p, mid(e.a, e.b))));
    case 'poly': return { ...e, pts: e.pts.map((q, j) => (j === i ? { ...q, x: p.x, y: p.y } : q)) };
    case 'circle': return i === 0 ? { ...e, c: p } : { ...e, r: Math.max(0.01, dist(e.c, p)) };
    case 'arc': return i === 0 ? { ...e, c: p } : i === 3 ? { ...e, r: Math.max(0.01, dist(e.c, p)) } : i === 1 ? { ...e, a0: norm(angle(sub(p, e.c))) } : { ...e, a1: norm(angle(sub(p, e.c))) };
    case 'ellipse': return i === 0 ? { ...e, c: p } : i === 3 ? { ...e, a0: ellParam(e, p) } : i === 4 ? { ...e, a1: ellParam(e, p) } : i === 1 ? { ...e, rx: Math.max(0.01, dist(e.c, p)), rot: norm(angle(sub(p, e.c))) } : { ...e, ry: Math.max(0.01, dist(e.c, p)) };
    case 'text': return { ...e, p };
    case 'dim': return i === 0 ? { ...e, a: p } : i === 1 ? { ...e, b: p } : { ...e, off: dimOffset(e.a, e.b, p, e.axis) };
    case 'rdim': return { ...e, ang: norm(angle(sub(p, e.c))) };
  }
}
export const dimOffset = (a: V, b: V, p: V, axis?: 'h' | 'v') => axis === 'h' ? p.y - a.y : axis === 'v' ? p.x - a.x : dot(sub(p, a), perp(unit(sub(b, a))));

/** Se la polilinea è un rettangolo dritto restituisce il suo ingombro. */
export function asRect(e: Entity): Box | null {
  if (e.t !== 'poly' || !e.closed || e.pts.length !== 4 || e.pts.some((p) => p.b)) return null;
  const [a, b, c, d] = e.pts;
  const ok = (p: V, q: V, r: V) => { const u = sub(q, p), w = sub(r, q); return Math.abs(dot(u, w)) < 1e-6 * len(u) * len(w) + 1e-9; };
  if (!ok(a, b, c) || !ok(b, c, d) || !ok(c, d, a)) return null;
  if (Math.abs(a.x - b.x) > 1e-6 && Math.abs(a.y - b.y) > 1e-6) return null;
  return bbox(e);
}

export function rectPts(x0: number, y0: number, x1: number, y1: number): PV[] {
  const [a, b] = x0 < x1 ? [x0, x1] : [x1, x0], [c, d] = y0 < y1 ? [y0, y1] : [y1, y0];
  return [v(a, c), v(b, c), v(b, d), v(a, d)];
}

/** Tratto aperto che si può unire ad altri. */
export const isOpen = (e: Any) => e.t === 'line' || e.t === 'arc' || (e.t === 'poly' && !e.closed) || (e.t === 'ellipse' && !isFull(e));
/** Catene dalle entità aperte selezionate, per i comandi Unisci ed Estrudi. */
export const chains = (es: Entity[], tol?: number) =>
  chain(es.flatMap((e) => { const p = isOpen(e) ? toPath(e) : null; return p && p.segs.length ? [{ id: e.id, segs: p.segs }] : []; }), tol);

export const area = (e: Entity) => (outline(e) ?? []).reduce((s, l) => s + polyArea(l), 0);
/** Cambia posizione e misure di un rettangolo dritto. */
export const applyRect = (e: Extract<Entity, { t: 'poly' }>, x: number, y: number, w: number, h: number): Entity => ({ ...e, pts: rectPts(x, y, x + w, y + h) });
