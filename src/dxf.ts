import type { Doc, Entity, Layer, NewEntity, PV, V } from './types.ts';
import { TAU, angle, curvePts, cross, dist, dot, flatten, len, mid, mul, norm, pathToEntity, perp, polyPath, chain, emptyBox, joinBox, sub, unit, v, type Box } from './geom.ts';
import { addLayer, bbox, dimGeom, dimOffset, ellAt, ellSpan, isFull, isOpen, mirror, move, polyOf, rdimEnd, toPath, transform, type Ell } from './entities.ts';
import { textWidth } from './text.ts';
import { okEnt } from './store.ts';

// ---------------------------------------------------------------- lettura

export interface DxfLayer { name: string; color: string; on: boolean; lock: boolean }
export interface DxfFile {
  layers: DxfLayer[];
  /** `lay` è la posizione nell'elenco dei livelli. */
  ents: (NewEntity & { lay: number })[];
  /** Millimetri per unità dichiarati dal file, null se non lo dice. */
  unit: number | null;
  /** Oggetti che non hanno un equivalente nel disegno, contati per tipo. */
  skipped: Record<string, number>;
  /** Oggetti sovrapposti a un altro identico. */
  doubles: number;
}
export const UNITS: Record<string, { name: string; mm: number }> = { mm: { name: 'Millimetri', mm: 1 }, cm: { name: 'Centimetri', mm: 10 }, m: { name: 'Metri', mm: 1000 }, in: { name: 'Pollici', mm: 25.4 }, ft: { name: 'Piedi', mm: 304.8 } };
const INSUNITS: Record<number, number> = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000, 8: 25.4e-6, 9: 0.0254, 10: 914.4, 13: 0.001, 14: 100 };
const MAX = 20000;

type Tag = [number, string];
/** Gruppo di coppie codice/valore che inizia con un codice 0. */
class Rec {
  type: string; tags: Tag[];
  constructor(type: string, tags: Tag[]) { this.type = type; this.tags = tags; }
  s(c: number, d = '') { const t = this.tags.find((x) => x[0] === c); return t ? t[1] : d; }
  n(c: number, d = 0) { const t = this.tags.find((x) => x[0] === c); if (!t) return d; const n = parseFloat(t[1]); return Number.isFinite(n) ? n : d; }
  has(c: number) { return this.tags.some((x) => x[0] === c); }
  all(c: number) { return this.tags.filter((x) => x[0] === c).map((x) => parseFloat(x[1]) || 0); }
  p(c: number): V { return v(this.n(c), this.n(c + 10)); }
}

/** Decodifica i byte: UTF-8 per i DXF dal 2007 in poi, Windows-1252 per i precedenti. */
export function decodeDxf(b: Uint8Array): string {
  if (new TextDecoder('latin1').decode(b.subarray(0, 18)) === 'AutoCAD Binary DXF') throw new Error('Questo DXF è binario. Riesportalo come DXF ASCII e riprova.');
  if (/^AC10\d\d/.test(new TextDecoder('latin1').decode(b.subarray(0, 6)))) throw new Error('Questo è un file DWG, un formato chiuso. In AutoCAD usa Salva con nome e scegli DXF.');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}

function records(text: string): Rec[] {
  const l = text.split(/\r\n|\n|\r/), out: Rec[] = [];
  let cur: Rec | null = null;
  for (let i = 0; i + 1 < l.length; i += 2) {
    const c = parseInt(l[i], 10);
    if (!Number.isFinite(c)) { if (!l[i].trim() && !cur) { i--; continue; } throw new Error('Il file DXF è danneggiato o non è in formato ASCII.'); }
    if (c === 999) continue;
    if (c === 0) { cur = new Rec(l[i + 1].trim().toUpperCase(), []); out.push(cur); } else cur?.tags.push([c, l[i + 1]]);
  }
  return out;
}

/** Colore della tavolozza AutoCAD, scurito quando non si leggerebbe sul foglio bianco. */
function aci(n: number): string {
  const base = [, [255, 0, 0], [255, 255, 0], [0, 255, 0], [0, 255, 255], [0, 0, 255], [255, 0, 255], [20, 24, 31], [128, 128, 128], [160, 160, 160]] as (number[] | undefined)[];
  let c = base[n];
  if (!c && n >= 10 && n < 250) {
    const h = Math.floor((n - 10) / 10) * 15, val = [1, 0.65, 0.5, 0.3, 0.15][Math.floor((n % 10) / 2)], s = n % 2 ? 0.5 : 1;
    const f = (k: number) => { const q = (k + h / 60) % 6; return 255 * val * (1 - s * Math.max(0, Math.min(q, 4 - q, 1))); };
    c = [f(5), f(3), f(1)];
  }
  return ink(c ?? (n >= 250 && n < 256 ? Array(3).fill(51 + (n - 250) * 25) : [20, 24, 31]));
}
function ink(c: number[]): string {
  const lum = (0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]) / 255, k = lum > 0.92 && Math.max(...c) - Math.min(...c) < 20 ? 0 : lum > 0.45 ? 0.45 / lum : 1;
  return k ? '#' + c.map((x) => Math.round(x * k).toString(16).padStart(2, '0')).join('') : '#14181f';
}

// matrice affine [a b c d e f]: x' = a·x + c·y + e, y' = b·x + d·y + f
type Mat = [number, number, number, number, number, number];
const mulM = (m: Mat, n: Mat): Mat => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const ap = (m: Mat, p: V): V => v(m[0] * p.x + m[2] * p.y + m[4], m[1] * p.x + m[3] * p.y + m[5]);

/** Applica una matrice qualsiasi: le scale non uniformi trasformano i cerchi in ellissi e gli archi di polilinea in tratti. */
export function affine(e: NewEntity, m: Mat): NewEntity | null {
  const [a, b, c, d] = m, det = a * d - b * c, k = Math.hypot(a, b);
  if (Math.abs(det) < 1e-12) return null;
  if (Math.abs(a * c + b * d) < 1e-9 * k * k && Math.abs(Math.hypot(c, d) - k) < 1e-9 * k) return transform(e, { flip: det < 0, k, rot: Math.atan2(b, a), tx: m[4], ty: m[5] });
  const f = (p: V) => ap(m, p);
  switch (e.t) {
    case 'line': return { ...e, a: f(e.a), b: f(e.b) };
    case 'poly': return e.pts.some((p) => p.b) ? { ...e, pts: flatten(polyPath(e.pts, e.closed), 0.01 / k).map(f) } : { ...e, pts: e.pts.map(f) };
    case 'circle': case 'arc': case 'ellipse': {
      const q: Ell = e.t === 'ellipse' ? e : { t: 'ellipse', c: e.c, rx: e.r, ry: e.r, rot: 0, ...(e.t === 'arc' ? { a0: e.a0, a1: e.a1 } : {}) }, o = f(q.c);
      const u = sub(f(ellAt(q, 0)), o), w = sub(f(ellAt(q, Math.PI / 2)), o);
      // assi principali della conica descritta da due semidiametri coniugati
      const t = 0.5 * Math.atan2(2 * dot(u, w), dot(u, u) - dot(w, w)), at = (x: number) => v(u.x * Math.cos(x) + w.x * Math.sin(x), u.y * Math.cos(x) + w.y * Math.sin(x)), X = at(t), Y = at(t + Math.PI / 2), r: Ell = { t: 'ellipse', c: o, rx: len(X), ry: len(Y), rot: norm(angle(X)) };
      if (isFull(q)) return r;
      const flip = cross(X, Y) < 0, [s, sw] = ellSpan(q);
      return flip ? { ...r, a0: norm(t - s - sw), a1: norm(t - s) } : { ...r, a0: norm(s - t), a1: norm(s + sw - t) };
    }
    case 'text': { const n = Math.sqrt(Math.abs(det)), dir = unit(v(a * Math.cos(e.rot) + c * Math.sin(e.rot), b * Math.cos(e.rot) + d * Math.sin(e.rot))); return { ...e, p: f(e.p), h: e.h * n, rot: norm(angle(dir)), mir: det < 0 ? !e.mir : e.mir }; }
    default: return null;
  }
}

/** Curva NURBS spezzata in tratti con errore di corda inferiore a `tol`. */
export function spline(deg: number, knots: number[], ctrl: V[], weights: number[], tol: number): V[] {
  const n = ctrl.length;
  if (deg < 1 || n < deg + 1 || knots.length < n + deg + 1) return ctrl;
  const at = (t: number): V => {
    let k = deg; while (k < n - 1 && t >= knots[k + 1]) k++;
    const p = Array.from({ length: deg + 1 }, (_, j) => { const i = j + k - deg, w = weights[i] || 1; return [ctrl[i].x * w, ctrl[i].y * w, w]; });
    for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) { const i = j + k - deg, den = knots[i + deg - r + 1] - knots[i], a = den ? (t - knots[i]) / den : 0; p[j] = p[j].map((x, q) => (1 - a) * p[j - 1][q] + a * x); }
    return v(p[deg][0] / p[deg][2], p[deg][1] / p[deg][2]);
  };
  const out: V[] = [at(knots[deg])];
  const add = (t0: number, p0: V, t1: number, p1: V, lev: number) => {
    const tm = (t0 + t1) / 2, m = at(tm), c = sub(p1, p0), l = len(c), off = (q: V) => (l < 1e-12 ? dist(q, p0) : Math.abs(cross(c, sub(q, p0))) / l), q1 = at((3 * t0 + t1) / 4), q3 = at((t0 + 3 * t1) / 4);
    if (lev < 10 && (lev < 1 || Math.max(off(m), off(q1), off(q3)) > tol)) { add(t0, p0, tm, m, lev + 1); add(tm, m, t1, p1, lev + 1); } else out.push(p1);
  };
  for (let i = deg; i < n; i++) if (knots[i + 1] > knots[i]) add(knots[i], out[out.length - 1], knots[i + 1], at(knots[i + 1] - (i === n - 1 ? 1e-12 * (knots[n] - knots[deg]) : 0)), 0);
  return out;
}

/** Spline cubica naturale per punti dati, con parametro di corda: come fanno i CAD quando mancano i vertici di controllo. */
function through(raw: V[], closed: boolean): PV[] {
  const p = raw.filter((q, i) => !i || dist(q, raw[i - 1]) > 1e-9);
  if (closed && dist(p[0], p[p.length - 1]) > 1e-9) p.push(p[0]);
  const n = p.length, h = p.slice(1).map((q, i) => dist(q, p[i])), M = p.map(() => v(0, 0)), c: number[] = [0], d: V[] = [v(0, 0)];
  if (n < 3) return p;
  // derivate seconde nei punti: sistema tridiagonale
  for (let i = 1; i < n - 1; i++) {
    const den = 2 * (h[i - 1] + h[i]) - h[i - 1] * c[i - 1], r = mul(sub(mul(sub(p[i + 1], p[i]), 1 / h[i]), mul(sub(p[i], p[i - 1]), 1 / h[i - 1])), 6);
    c[i] = h[i] / den; d[i] = mul(sub(r, mul(d[i - 1], h[i - 1])), 1 / den);
  }
  for (let i = n - 2; i > 0; i--) M[i] = sub(d[i], mul(M[i + 1], c[i]));
  const out: PV[] = [];
  for (let i = 0; i < n - 1; i++) {
    const k = (h[i] * h[i]) / 6, f = (a: number, b: number, x: number, y: number, t: number) => (1 - t) * a + t * b + k * (((1 - t) ** 3 - (1 - t)) * x + (t ** 3 - t) * y);
    out.push(...curvePts((t) => v(f(p[i].x, p[i + 1].x, M[i].x, M[i + 1].x, t), f(p[i].y, p[i + 1].y, M[i].y, M[i + 1].y, t)), 0, 1, 12, true));
  }
  return [...out, p[n - 1]];
}

const plain = (s: string) => s.replace(/\\U\+([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/%%c/gi, 'Ø').replace(/%%d/gi, '°').replace(/%%p/gi, '±').replace(/%%[uok]/gi, '');
/** Toglie i codici di formattazione di un testo multilinea. */
const mtext = (s: string) => plain(s).replace(/\\\\/g, '\u0001').replace(/\\S([^;]*);/g, (_, f) => f.replace(/[\^#]/g, '/')).replace(/\\[ACcFfHQTWp][^;\\]*;/g, '').replace(/\\~/g, ' ').replace(/\\[LlOoKk]/g, '').replace(/[{}]/g, '').split(/\\P|\\X|\^J|\n/).map((l) => l.replace(/\u0001/g, '\\').replace(/\t|\^I/g, ' ').trim());

const SKIP: Record<string, string> = { HATCH: 'tratteggi', POINT: 'punti', '3DSOLID': 'solidi 3D', BODY: 'solidi 3D', REGION: 'solidi 3D', SURFACE: 'solidi 3D', MESH: 'solidi 3D', '3DFACE': 'facce 3D', DIMENSION: 'quote', LEADER: 'direttrici', MULTILEADER: 'direttrici', IMAGE: 'immagini', SOLID: 'riempimenti', TRACE: 'riempimenti', XLINE: 'rette infinite', RAY: 'rette infinite', WIPEOUT: 'coperture', ACAD_TABLE: 'tabelle' };
const IGNORE = new Set(['VIEWPORT', 'ATTDEF', 'SEQEND', 'VERTEX', 'ACAD_PROXY_ENTITY', 'LIGHT', 'SUN']);

/** Legge un DXF ASCII. `scale` sono i millimetri per unità; se manca vale quello dichiarato dal file, o 1. */
export function readDxf(text: string, scale?: number): DxfFile {
  const recs = records(text);
  if (!recs.some((r) => r.type === 'SECTION')) throw new Error('Il file non è un disegno DXF.');
  const layers: DxfLayer[] = [], index = new Map<string, number>(), skipped: Record<string, number> = {}, ents: DxfFile['ents'] = [], seen = new Set<string>();
  const blocks = new Map<string, { base: V; recs: Rec[] }>();
  let unitMm: number | null = null, doubles = 0, body: Rec[] = [];
  const layer = (name: string, l?: DxfLayer) => {
    const k = name.toLowerCase(), i = index.get(k);
    if (i !== undefined) return i;
    index.set(k, layers.length); layers.push(l ?? { name, color: '#14181f', on: true, lock: false });
    return layers.length - 1;
  };

  // sezioni
  for (let i = 0; i < recs.length; i++) {
    if (recs[i].type !== 'SECTION') continue;
    const name = recs[i].s(2).trim().toUpperCase(), from = i + 1;
    if (name === 'HEADER') { const t = recs[i].tags, k = t.findIndex((x) => x[0] === 9 && x[1].trim() === '$INSUNITS'); if (k >= 0 && t[k + 1]) unitMm = INSUNITS[parseInt(t[k + 1][1], 10)] ?? null; }
    while (i < recs.length && recs[i].type !== 'ENDSEC') i++;
    const part = recs.slice(from, i);
    if (name === 'TABLES') {
      for (const r of part) if (r.type === 'LAYER' && r.has(2)) {
        const c = r.n(62, 7), rgb = r.n(420, -1), n = plain(r.s(2).trim());
        layer(n, { name: n, color: rgb >= 0 ? ink([(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255]) : aci(Math.abs(c)), on: c >= 0 && !(r.n(70) & 1), lock: !!(r.n(70) & 4) });
      }
    } else if (name === 'BLOCKS') {
      for (let j = 0; j < part.length; j++) if (part[j].type === 'BLOCK') { const b = part[j], s = j + 1; while (j < part.length && part[j].type !== 'ENDBLK') j++; blocks.set(b.s(2).trim().toLowerCase(), { base: b.p(10), recs: part.slice(s, j) }); }
    } else if (name === 'ENTITIES') body = body.concat(part);
  }

  const k = scale ?? unitMm ?? 1, skip = (t: string) => { const n = SKIP[t] ?? 'altri oggetti'; skipped[n] = (skipped[n] ?? 0) + 1; };
  const put = (e: NewEntity | null, m: Mat, lay: number, ocs = false) => {
    if (!e) return;
    // direzione di estrusione negativa: le coordinate sono viste dal retro
    const q = affine(ocs ? transform(e, mirror(v(0, 0), v(0, 1))) : e, m);
    if (!q || !okEnt({ ...q, id: 1 })) return;
    const b = bbox(q);
    if (q.t !== 'dim' && q.t !== 'rdim' && b.x1 - b.x0 + b.y1 - b.y0 < 1e-6) return;
    const key = q.t + lay + JSON.stringify(q.t === 'line' && (q.a.x > q.b.x || (q.a.x === q.b.x && q.a.y > q.b.y)) ? { ...q, a: q.b, b: q.a } : q, (_, x) => (typeof x === 'number' ? Math.round(x * 1e4) : x));
    if (seen.has(key)) { doubles++; return; }
    seen.add(key);
    if (ents.length >= MAX) throw new Error(`Il disegno ha più di ${MAX.toLocaleString('it-IT')} oggetti. Esporta solo la parte che ti serve.`);
    ents.push({ ...q, lay });
  };
  const poly = (raw: PV[], closed: boolean): NewEntity | null => {
    const pts = raw.filter((p, i) => !i || dist(p, raw[i - 1]) > 1e-9 || (raw[i - 1].b = p.b, false));
    if (pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < 1e-6) { pts.pop(); closed = true; }
    return pts.length < 2 ? null : pathToEntity(polyPath(pts, closed));
  };
  const bulged = (x: number, y: number, b: number): PV => (Math.abs(b) > 1e-9 ? { x, y, b } : { x, y });

  const walk = (rs: Rec[], m: Mat, parent: number | null, depth: number) => {
    for (let i = 0; i < rs.length; i++) {
      const r = rs[i], T = r.type;
      const name = plain(r.s(8, '0').trim()) || '0', own = layer(name), lay = parent !== null && name === '0' ? parent : own, ocs = r.n(230, 1) < 0, P = (e: NewEntity | null, o = ocs) => put(e, m, lay, o);
      if (r.n(67) === 1 || r.n(60) === 1) { if (T === 'POLYLINE' || T === 'INSERT') while (i + 1 < rs.length && /^(VERTEX|ATTRIB|SEQEND)$/.test(rs[i + 1].type)) i++; continue; } // spazio carta o invisibile
      switch (T) {
        case 'LINE': P({ t: 'line', a: r.p(10), b: r.p(11) }, false); break;
        case 'CIRCLE': P({ t: 'circle', c: r.p(10), r: r.n(40) }); break;
        case 'ARC': P({ t: 'arc', c: r.p(10), r: r.n(40), a0: norm((r.n(50) * Math.PI) / 180), a1: norm((r.n(51, 360) * Math.PI) / 180) }); break;
        case 'ELLIPSE': {
          const X = r.p(11), k2 = r.n(40, 1), rx = len(X), t0 = r.n(41), t1 = r.n(42, TAU), full = Math.abs(t1 - t0) > TAU - 1e-6 || Math.abs(t1 - t0) < 1e-9;
          P({ t: 'ellipse', c: r.p(10), rx, ry: rx * Math.abs(k2), rot: norm(angle(X)), ...(full ? {} : ocs ? { a0: norm(-t1), a1: norm(-t0) } : { a0: norm(t0), a1: norm(t1) }) }, false);
          break;
        }
        case 'LWPOLYLINE': {
          const pts: PV[] = [];
          for (const [c, s] of r.tags) { const n = parseFloat(s) || 0; if (c === 10) pts.push(v(n, 0)); else if (pts.length && c === 20) pts[pts.length - 1].y = n; else if (pts.length && c === 42 && Math.abs(n) > 1e-9) pts[pts.length - 1].b = n; }
          P(poly(pts, !!(r.n(70) & 1))); break;
        }
        case 'POLYLINE': {
          const pts: PV[] = [], f = r.n(70);
          while (i + 1 < rs.length && rs[i + 1].type === 'VERTEX') { const q = rs[++i]; if (!(q.n(70) & 16)) pts.push(bulged(q.n(10), q.n(20), q.n(42))); }
          if (rs[i + 1]?.type === 'SEQEND') i++;
          if (f & 80) skip('MESH'); else P(poly(pts, !!(f & 1)), ocs && !(f & 8));
          break;
        }
        case 'SPLINE': {
          const xs = r.all(10), ys = r.all(20), fx = r.all(11), fy = r.all(21), ctrl = xs.map((x, j) => v(x, ys[j] ?? 0));
          const pts = ctrl.length ? spline(r.n(71, 3), r.all(40), ctrl, r.all(41), 0.01 / Math.max(1e-9, Math.hypot(m[0], m[1]))) : through(fx.map((x, j) => v(x, fy[j] ?? 0)), !!(r.n(70) & 1));
          P(poly(pts, !!(r.n(70) & 1) && !ctrl.length), false); break;
        }
        case 'TEXT': case 'ATTRIB': {
          if (T === 'ATTRIB' && r.n(70) & 1) break;
          const s = plain(r.s(1)).trim(), h = r.n(40, 1), rot = (r.n(50) * Math.PI) / 180, hj = r.n(72), vj = r.n(T === 'TEXT' ? 73 : 74), w = textWidth(s, h);
          const at = (hj || vj) && r.has(11) && hj !== 3 && hj !== 5 ? r.p(11) : r.p(10), dx = hj === 1 || hj === 4 ? -w / 2 : hj === 2 ? -w : 0, dy = vj === 3 ? -h : vj === 2 || hj === 4 ? -h / 2 : 0;
          if (s) P({ t: 'text', p: v(at.x + dx * Math.cos(rot) - dy * Math.sin(rot), at.y + dx * Math.sin(rot) + dy * Math.cos(rot)), h, rot: norm(rot), s: s.slice(0, 60) });
          break;
        }
        case 'MTEXT': {
          const lines = mtext(r.tags.filter((t) => t[0] === 3).map((t) => t[1]).join('') + r.s(1)), h = r.n(40, 1), rot = r.has(11) ? angle(r.p(11)) : (r.n(50) * Math.PI) / 180, at = r.p(10), a = r.n(71, 1) - 1, step = (h * 5 * r.n(44, 1)) / 3, tall = h + step * (lines.length - 1);
          const y0 = [-h, tall / 2 - h, tall - h][Math.floor(a / 3)] ?? -h;
          lines.forEach((s, j) => { const w = textWidth(s, h), dx = [0, -w / 2, -w][a % 3] ?? 0, dy = y0 - j * step; if (s) P({ t: 'text', p: v(at.x + dx * Math.cos(rot) - dy * Math.sin(rot), at.y + dx * Math.sin(rot) + dy * Math.cos(rot)), h, rot: norm(rot), s: s.slice(0, 60) }); });
          break;
        }
        case 'DIMENSION': {
          const kind = r.n(70) & 7, a = r.p(13), b = r.p(14), q = r.p(10), o = r.p(15), turn = norm((r.n(50) * Math.PI) / 180) % Math.PI, near = (x: number) => Math.min(Math.abs(turn - x), Math.PI - Math.abs(turn - x)) < 1e-4, axis = kind ? undefined : near(0) ? 'h' as const : near(Math.PI / 2) ? 'v' as const : undefined;
          if (kind < 2 && dist(a, b) > 1e-9 && (kind || axis || Math.abs(cross(unit(sub(b, a)), v(Math.cos(turn), Math.sin(turn)))) < 1e-4)) P({ t: 'dim', a, b, off: dimOffset(a, b, q, axis), ...(axis ? { axis } : {}) }, false);
          else if (kind === 3 || kind === 4) { const c = kind === 3 ? mid(q, o) : q; P({ t: 'rdim', c, r: dist(c, o), ang: norm(angle(sub(o, c))), dia: kind === 3 }, false); } else skip(T);
          break;
        }
        case 'INSERT': {
          const b = blocks.get(r.s(2).trim().toLowerCase()), rot = (r.n(50) * Math.PI) / 180, sx = r.n(41, 1) || 1, sy = r.n(42, 1) || 1, cols = Math.min(500, Math.max(1, r.n(70, 1))), rows = Math.min(500, Math.max(1, r.n(71, 1))), at = r.p(10), c = Math.cos(rot), s = Math.sin(rot);
          if (!b || depth > 12) { if (!b) skip(T); break; }
          for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) {
            let q = mulM([c, s, -s, c, at.x, at.y], mulM([sx, 0, 0, sy, x * r.n(44), y * r.n(45)], [1, 0, 0, 1, -b.base.x, -b.base.y]));
            if (ocs) q = mulM([-1, 0, 0, 1, 0, 0], q);
            walk(b.recs, mulM(m, q), lay, depth + 1);
          }
          break;
        }
        default: if (!IGNORE.has(T)) skip(T);
      }
    }
  };
  walk(body, [k, 0, 0, k, 0, 0], null, 0);
  return { layers, ents, unit: unitMm, skipped, doubles };
}

/** Unisce, livello per livello, i tratti che si toccano. */
export function joinTouching(ents: DxfFile['ents'], tol = 0.05): DxfFile['ents'] {
  const out: DxfFile['ents'] = [], open = new Map<number, number[]>();
  ents.forEach((e, i) => { if (!isOpen(e)) out.push(e); else { const l = open.get(e.lay); if (l) l.push(i); else open.set(e.lay, [i]); } });
  for (const [lay, l] of open) for (const c of chain(l.map((i) => ({ id: i, segs: toPath(ents[i])!.segs })).filter((x) => x.segs.length), tol)) {
    const n = c.ids.length > 1 || c.closed ? pathToEntity(c) : ents[c.ids[0]];
    if (n) out.push({ ...n, lay });
  }
  return out;
}

export const extent = (es: NewEntity[]): Box => es.map(bbox).reduce(joinBox, emptyBox());
/** Inserisce nel progetto gli oggetti letti, creando i livelli che mancano. Restituisce gli id nuovi. */
export function placeDxf(doc: Doc, f: Pick<DxfFile, 'layers' | 'ents'>, center: boolean): number[] {
  const b = extent(f.ents), m = center && b.x0 <= b.x1 ? move(v(doc.print.bedX / 2 - (b.x0 + b.x1) / 2, doc.print.bedY / 2 - (b.y0 + b.y1) / 2)) : null, ids = new Map<number, number>();
  return f.ents.map((e) => {
    let lay = ids.get(e.lay);
    if (lay === undefined) { const l = f.layers[e.lay]; lay = l.name === '0' ? 0 : addLayer(doc, l.name, l.color, l.on, l.lock).id; ids.set(e.lay, lay); }
    const n = { ...(m ? transform(e, m) : e), lay, id: doc.nextId++ } as Entity;
    doc.ents.push(n);
    return n.id;
  });
}

// ---------------------------------------------------------------- scrittura

const ascii = (s: string) => [...s].map((c) => (c === '\n' ? ' ' : c.charCodeAt(0) < 127 ? c : '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'))).join('');
/** Numero di colore AutoCAD più vicino. */
function nearest(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  if (Math.max(...c) < 60) return 7;
  let best = 7, bd = Infinity;
  for (let i = 1; i < 250; i++) { const q = aci(i), d = [1, 3, 5].reduce((t, k, j) => t + (parseInt(q.slice(k, k + 2), 16) - c[j]) ** 2, 0); if (d < bd) { bd = d; best = i; } }
  return best;
}

/** DXF R12 ASCII in millimetri: la versione che leggono tutti i CAD e i programmi di taglio. */
export function writeDxf(doc: Pick<Doc, 'ents' | 'layers'>): string {
  const o: (string | number)[] = [], w = (...t: (string | number)[]) => { for (let i = 0; i < t.length; i += 2) o.push(t[i], typeof t[i + 1] === 'number' && (t[i] as number) >= 10 && (t[i] as number) < 60 ? String(+(t[i + 1] as number).toFixed(6)) : t[i + 1]); };
  const names = new Map<number, string>(), used = new Set(['0', 'quote']);
  const label = (l: Layer) => {
    const s = l.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w$-]+/g, '_').slice(0, 27) || 'Livello';
    let n = s; for (let i = 2; used.has(n.toLowerCase()); i++) n = `${s}_${i}`;
    used.add(n.toLowerCase()); names.set(l.id, n); return n;
  };
  const rows = doc.layers.map((l): [string, number, number] => [label(l), l.on ? nearest(l.color) : -nearest(l.color), l.lock ? 4 : 0]);
  const ext = doc.ents.map(bbox), lim = [Math.min(0, ...ext.map((b) => b.x0)), Math.min(0, ...ext.map((b) => b.y0)), Math.max(1, ...ext.map((b) => b.x1)), Math.max(1, ...ext.map((b) => b.y1))];
  w(999, 'Visualizzatore 3D, misure in millimetri', 0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$EXTMIN', 10, lim[0], 20, lim[1], 30, 0, 9, '$EXTMAX', 10, lim[2], 20, lim[3], 30, 0, 0, 'ENDSEC');
  w(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LTYPE', 70, 1, 0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, 0, 0, 'ENDTAB');
  w(0, 'TABLE', 2, 'LAYER', 70, rows.length + 2);
  for (const [n, c, f] of [['0', 7, 0], ...rows, ['QUOTE', 8, 0]] as [string, number, number][]) w(0, 'LAYER', 2, n, 70, f, 62, c, 6, 'CONTINUOUS');
  w(0, 'ENDTAB', 0, 'TABLE', 2, 'STYLE', 70, 1, 0, 'STYLE', 2, 'STANDARD', 70, 0, 40, 0, 41, 1, 50, 0, 71, 0, 42, 2.5, 3, 'txt', 4, '', 0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  const line = (l: string, a: V, b: V) => w(0, 'LINE', 8, l, 10, a.x, 20, a.y, 30, 0, 11, b.x, 21, b.y, 31, 0);
  const text = (l: string, p: V, h: number, rot: number, s: string, up = false, mid = false) => w(0, 'TEXT', 8, l, 10, p.x, 20, p.y, 30, 0, 40, h, 1, ascii(s), 50, (rot * 180) / Math.PI, ...(up ? [71, 4] : []), ...(mid ? [72, 1, 11, p.x, 21, p.y, 31, 0] : []));
  const it = (n: number) => String(+n.toFixed(2)).replace('.', ',');
  for (const e of doc.ents) {
    const l = names.get(e.lay ?? 0) ?? '0';
    switch (e.t) {
      case 'line': line(l, e.a, e.b); break;
      case 'circle': w(0, 'CIRCLE', 8, l, 10, e.c.x, 20, e.c.y, 30, 0, 40, e.r); break;
      case 'arc': w(0, 'ARC', 8, l, 10, e.c.x, 20, e.c.y, 30, 0, 40, e.r, 50, (e.a0 * 180) / Math.PI, 51, (e.a1 * 180) / Math.PI); break;
      case 'poly': case 'ellipse': {
        const p = polyOf(e);
        w(0, 'POLYLINE', 8, l, 66, 1, 10, 0, 20, 0, 30, 0, 70, p.closed ? 1 : 0);
        for (const q of p.pts) w(0, 'VERTEX', 8, l, 10, q.x, 20, q.y, 30, 0, ...(q.b ? [42, q.b] : []));
        w(0, 'SEQEND', 8, l); break;
      }
      case 'text': text(l, e.p, e.h, e.rot, e.s, e.mir); break;
      case 'dim': {
        const g = dimGeom(e), a = angle(sub(g.q, g.p)), turn = a > Math.PI / 2 + 1e-6 || a <= -Math.PI / 2 + 1e-6 ? a + Math.PI : a, n = mul(perp(v(Math.cos(turn), Math.sin(turn))), 0.8);
        line('QUOTE', e.a, g.p); line('QUOTE', e.b, g.q); line('QUOTE', g.p, g.q); text('QUOTE', v(g.m.x + n.x, g.m.y + n.y), 2.5, norm(turn), it(g.val), false, true); break;
      }
      case 'rdim': { const q = rdimEnd(e), c = e.dia ? v(2 * e.c.x - q.x, 2 * e.c.y - q.y) : e.c; line('QUOTE', c, q); text('QUOTE', v(q.x + 1, q.y + 1), 2.5, 0, (e.dia ? '%%c' : 'R') + it(e.dia ? e.r * 2 : e.r)); break; }
    }
  }
  w(0, 'ENDSEC', 0, 'EOF');
  return o.join('\r\n') + '\r\n';
}
