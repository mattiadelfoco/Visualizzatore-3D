import type { Entity, Feature, NewEntity, PV, V } from './types.ts';
import type { Store } from './store.ts';
import { CANCEL, applyXf, it, moveAxis, type Answer, type Editor, type Req } from './editor2d.ts';
import {
  TAU, add, angle, closestOnPath, cross, curvePts, dist, dot, filletCorner, inPoly, interSeg, len, mid, mul, norm, offsetPath, pathToEntity, perp, polar, polyArea,
  segAt, segDir, segEnd, segFromBulge, segRev, segStart, segSub, sub, subPath, unit, v, type Path, type Seg,
} from './geom.ts';
import { bbox, chains, dimOffset, ellAt, ellParam, ellSpan, isClosed, isFull, isOpen, mirror, move, outline, rectPts, rotate, scale, toPath, transform, visible, type Ell, type Xf } from './entities.ts';
import { insertFeature, region } from './solid.ts';
import { recognize } from './sketch.ts';

export interface Ctx { ed: Editor; st: Store; say: (m: string, bad?: boolean) => void }
export interface Command { id: string; name: string; alias: string[]; group: 'draw' | 'edit' | 'dim' | 'solid'; tip: string; run: (c: Ctx) => Promise<void> }

const mem: Record<string, number> = { fillet: 5, chamfer: 3, offset: 5, sides: 6, text: 10, height: 10, slot: 6, rows: 2, cols: 3, dx: 20, dy: 20, count: 6 };
const line = (a: V, b: V): NewEntity => ({ t: 'line', a, b });
const isPt = (a: Answer): a is { t: 'pt'; p: V } => a.t === 'pt';

const point = async (c: Ctx, r: Omit<Req, 'kind'>): Promise<V> => { for (;;) { const a = await c.ed.ask({ kind: 'point', ...r }); if (isPt(a)) return a.p; } };
const value = async (c: Ctx, prompt: string, key: string, test: (n: number) => string | null = (n) => (n > 0 ? null : 'Il valore deve essere maggiore di zero.')): Promise<number> => {
  for (;;) {
    const a = await c.ed.ask({ kind: 'value', prompt, def: it(mem[key], 4) });
    if (a.t !== 'num') continue;
    const e = test(a.n);
    if (e) { c.say(e, true); continue; }
    return (mem[key] = a.n);
  }
};
const count = (max: number) => (n: number) => (Number.isInteger(n) && n >= 1 && n <= max ? null : `Serve un numero intero tra 1 e ${max}.`);

async function selection(c: Ctx, prompt: string, filter?: (e: Entity) => boolean): Promise<Entity[]> {
  const pre = c.st.selected().filter((e) => !filter || filter(e));
  if (pre.length) return pre;
  c.st.select([]);
  for (;;) {
    await c.ed.ask({ kind: 'select', prompt: `${prompt}, poi premi Invio`, filter, enter: true });
    const s = c.st.selected();
    if (s.length) return s;
    c.say('Non hai selezionato niente. Fai clic o tocca gli oggetti che ti servono.', true);
  }
}
const pick = async (c: Ctx, r: Omit<Req, 'kind'>) => { for (;;) { const a = await c.ed.ask({ kind: 'pick', ...r }); if (a.t === 'pick' || a.t === 'enter' || a.t === 'key') return a; } };

// ---------------------------------------------------------------- disegno

let asIs = false;
/** Tratti a mano libera, uno dopo l'altro. Se gli estremi si toccano il contorno si chiude da solo. */
async function sketch(c: Ctx) {
  const made: number[] = []; let last: V[] | null = null, n = 0;
  const put = (pts: V[], free: boolean) => {
    const g = recognize(pts, { px: 1 / c.ed.view.k, grid: c.ed.gridOn ? c.ed.gridStep : 0, a: c.ed.anchor(pts[0]), b: c.ed.anchor(pts[pts.length - 1]), free });
    if (!g) return false;
    const e = g.e; let shut = false;
    if (e.t === 'circle' || e.t === 'ellipse') e.c = c.ed.anchor(e.c, ['cen', 'end', 'mid']) ?? e.c;
    c.st.edit(() => {
      const a = c.st.add(e); made.push(a.id);
      if (!isOpen(a)) return;
      const ch = chains(c.st.doc.ents.filter((x) => isOpen(x) && x.lay === a.lay)).find((x) => x.closed && x.ids.length > 1 && x.ids.includes(a.id)), one = ch && pathToEntity(ch);
      if (ch && one) { c.st.remove(ch.ids); made.push(c.st.add({ ...one, lay: a.lay }).id); shut = true; }
    });
    c.say(shut ? 'Contorno chiuso, pronto da estrudere.' : g.name[0].toUpperCase() + g.name.slice(1) + (isClosed(c.st.get(made[made.length - 1])!) ? ', pronto da estrudere.' : '.')); return true;
  };
  for (;;) {
    const a: Answer = await c.ed.ask({ kind: 'stroke', enter: true, prompt: asIs ? 'Mano libera: il tratto resta com\'è' : 'Mano libera: disegna una forma', keys: [...(last ? [{ k: 'T', label: 'Tieni il tratto' }] : []), ...(n ? [{ k: 'A', label: 'Annulla ultimo' }] : []), asIs ? { k: 'F', label: 'Forme pulite' } : { k: 'L', label: 'Tratto libero' }] });
    if (a.t === 'enter') { const id = made.filter((i) => c.st.get(i)).pop(); if (id !== undefined) c.st.select([id]); return; }
    if (a.t === 'key') {
      if (a.k === 'A') { c.st.undo(); n--; last = null; } else if (a.k === 'T' && last) { c.st.undo(); put(last, true); last = null; } else asIs = a.k === 'L';
      continue;
    }
    if (a.t === 'stroke' && put(a.pts, asIs)) { n++; last = asIs ? null : a.pts; }
  }
}

async function drawLine(c: Ctx) {
  const pts: V[] = [await point(c, { prompt: 'Linea: primo punto' })], ids: number[] = [];
  for (;;) {
    const b = pts[pts.length - 1];
    const a = await c.ed.ask({ kind: 'point', prompt: 'Punto successivo', base: b, enter: true, preview: (p) => [line(b, p)], keys: [...(pts.length > 2 ? [{ k: 'C', label: 'Chiudi' }] : []), ...(ids.length ? [{ k: 'A', label: 'Annulla ultimo' }] : [])] });
    if (a.t === 'enter') return;
    if (a.t === 'key' && a.k === 'A') { const id = ids.pop()!; pts.pop(); c.st.edit(() => c.st.remove([id])); continue; }
    const p = a.t === 'key' ? pts[0] : isPt(a) ? a.p : null;
    if (!p || dist(p, b) < 1e-6) continue;
    c.st.edit(() => ids.push(c.st.add(line(b, p)).id));
    if (a.t === 'key') return;
    pts.push(p);
  }
}

async function polyline(c: Ctx) {
  const pts: PV[] = [await point(c, { prompt: 'Polilinea: primo punto' })];
  let arc = false;
  // in modalità arco ogni tratto parte tangente al precedente
  const bulge = (q: V) => {
    const n = pts.length, b = pts[n - 1];
    if (!arc) return 0;
    const d = n > 1 ? segDir(segFromBulge(pts[n - 2], b, pts[n - 2].b), 1) : v(1, 0), w = sub(q, b);
    if (len(w) < 1e-9) return 0;
    const a = Math.atan2(cross(d, w), dot(d, w));
    return Math.abs(Math.abs(a) - Math.PI) < 1e-3 ? 0 : Math.tan(a / 2);
  };
  const withNext = (q: V): PV[] => [...pts.slice(0, -1), { ...pts[pts.length - 1], b: bulge(q) || undefined }, q];
  const finish = (closed: boolean) => {
    if (pts.length < 2) return;
    if (closed && arc) pts[pts.length - 1] = { ...pts[pts.length - 1], b: bulge(pts[0]) || undefined };
    c.st.edit(() => c.st.select([c.st.add({ t: 'poly', pts, closed }).id]));
  };
  for (;;) {
    const b = pts[pts.length - 1];
    let a: Answer;
    try {
      a = await c.ed.ask({ kind: 'point', prompt: arc ? 'Fine dell\'arco' : 'Punto successivo', base: b, enter: true, preview: (p) => [{ t: 'poly', pts: withNext(p), closed: false }], keys: [...(pts.length > 2 || (arc && pts.length > 1) ? [{ k: 'C', label: 'Chiudi' }] : []), arc ? { k: 'L', label: 'Linea' } : { k: 'R', label: 'Arco' }, ...(pts.length > 1 ? [{ k: 'A', label: 'Annulla ultimo' }] : [])] });
    } catch (e) { if (e === CANCEL) finish(false); throw e; }
    if (a.t === 'enter') { finish(false); return; }
    if (a.t === 'key') {
      if (a.k === 'C') { finish(true); return; }
      if (a.k === 'A') { pts.pop(); pts[pts.length - 1] = { x: pts[pts.length - 1].x, y: pts[pts.length - 1].y }; } else arc = a.k === 'R';
      continue;
    }
    if (!isPt(a) || dist(a.p, b) < 1e-6) continue;
    if (pts.length > 2 && dist(a.p, pts[0]) < 1e-6) { finish(true); return; }
    const n = withNext(a.p); pts.length = 0; pts.push(...n);
  }
}

const create = (c: Ctx, e: NewEntity) => c.st.edit(() => c.st.select([c.st.add(e).id]));

async function rectangle(c: Ctx) {
  const a = await point(c, { prompt: 'Rettangolo: primo angolo' });
  for (;;) {
    const b = await point(c, { prompt: 'Angolo opposto, oppure larghezza,altezza (es. 60,40)', base: a, rel: true, preview: (p) => [{ t: 'poly', closed: true, pts: rectPts(a.x, a.y, p.x, p.y) }] });
    if (Math.abs(a.x - b.x) < 1e-6 || Math.abs(a.y - b.y) < 1e-6) { c.say('Il rettangolo deve avere larghezza e altezza.', true); continue; }
    create(c, { t: 'poly', closed: true, pts: rectPts(a.x, a.y, b.x, b.y) }); return;
  }
}

async function circle(c: Ctx) {
  const a = await point(c, { prompt: 'Cerchio: centro' });
  let dia = false;
  for (;;) {
    const r = await c.ed.ask({ kind: 'point', prompt: dia ? 'Diametro' : 'Raggio', base: a, num: true, keys: [dia ? { k: 'R', label: 'Raggio' } : { k: 'D', label: 'Diametro' }], preview: (p) => (dist(a, p) > 1e-6 ? [{ t: 'circle', c: a, r: dist(a, p) }] : []) });
    if (r.t === 'key') { dia = r.k === 'D'; continue; }
    const n = r.t === 'num' ? r.n / (dia ? 2 : 1) : isPt(r) ? dist(a, r.p) : 0;
    if (n < 1e-3) { c.say('Il raggio deve essere maggiore di zero.', true); continue; }
    create(c, { t: 'circle', c: a, r: n }); return;
  }
}

function arc3(a: V, b: V, d: V): NewEntity | null {
  const k = 2 * cross(sub(b, a), sub(d, a));
  if (Math.abs(k) < 1e-9) return null;
  const u = sub(b, a), w = sub(d, a), uu = dot(u, u), ww = dot(w, w);
  const o = v(a.x + (w.y * uu - u.y * ww) / k, a.y + (u.x * ww - w.x * uu) / k);
  const [s, e] = k > 0 ? [a, d] : [d, a];
  return { t: 'arc', c: o, r: dist(o, a), a0: norm(angle(sub(s, o))), a1: norm(angle(sub(e, o))) };
}
async function arc(c: Ctx) {
  const a = await point(c, { prompt: 'Arco: punto iniziale' }), b = await point(c, { prompt: 'Un punto sull\'arco', base: a, preview: (p) => [line(a, p)] });
  for (;;) {
    const d = await point(c, { prompt: 'Punto finale', base: b, preview: (p) => { const e = arc3(a, b, p); return e ? [e] : []; } }), e = arc3(a, b, d);
    if (e) { create(c, e); return; }
    c.say('I tre punti sono allineati: scegline uno fuori dalla retta.', true);
  }
}

async function ellipse(c: Ctx) {
  const o = await point(c, { prompt: 'Ellisse: centro' });
  const a = await c.ed.ask({ kind: 'point', prompt: 'Primo semiasse', base: o, num: true, preview: (p) => [line(o, p)] });
  const p1 = a.t === 'num' ? v(o.x + a.n, o.y) : isPt(a) ? a.p : o, rx = dist(o, p1), rot = norm(angle(sub(p1, o)));
  if (rx < 1e-3) { c.say('Il semiasse deve essere maggiore di zero.', true); return; }
  const n = perp(unit(sub(p1, o))), ry = (p: V) => Math.max(0.01, Math.abs(dot(sub(p, o), n)));
  const b = await c.ed.ask({ kind: 'point', prompt: 'Secondo semiasse', base: o, num: true, preview: (p) => [{ t: 'ellipse', c: o, rx, ry: ry(p), rot }] });
  create(c, { t: 'ellipse', c: o, rx, ry: b.t === 'num' ? Math.max(0.01, Math.abs(b.n)) : isPt(b) ? ry(b.p) : rx, rot });
}

const ngon = (o: V, r: number, n: number, a0: number): NewEntity => ({ t: 'poly', closed: true, pts: Array.from({ length: n }, (_, i) => polar(o, r, a0 + (i * TAU) / n)) });
async function polygon(c: Ctx) {
  const n = await value(c, 'Poligono: numero di lati', 'sides', (x) => (Number.isInteger(x) && x >= 3 && x <= 120 ? null : 'Serve un numero intero tra 3 e 120.'));
  const o = await point(c, { prompt: 'Centro' });
  let flat = false;
  for (;;) {
    // per la chiave di un dado conta la distanza tra i lati, non tra i vertici
    const make = (r: number, a: number) => ngon(o, flat ? r / Math.cos(Math.PI / n) : r, n, flat ? a + Math.PI / n : a);
    const a = await c.ed.ask({ kind: 'point', prompt: flat ? 'Distanza dal centro al lato' : 'Distanza dal centro al vertice', base: o, num: true, keys: [flat ? { k: 'V', label: 'Al vertice' } : { k: 'L', label: 'Al lato' }], preview: (p) => (dist(o, p) > 1e-6 ? [make(dist(o, p), angle(sub(p, o)))] : []) });
    if (a.t === 'key') { flat = a.k === 'L'; continue; }
    const r = a.t === 'num' ? a.n : isPt(a) ? dist(o, a.p) : 0;
    if (r < 1e-3) continue;
    create(c, make(r, isPt(a) ? angle(sub(a.p, o)) : Math.PI / 2)); return;
  }
}

async function slot(c: Ctx) {
  const a = await point(c, { prompt: 'Asola: centro della prima estremità' });
  let b = a;
  while (dist(a, b) < 1e-6) b = await point(c, { prompt: 'Centro della seconda estremità', base: a, preview: (p) => [line(a, p)] });
  const w = await value(c, 'Larghezza dell\'asola', 'slot'), n = mul(perp(unit(sub(b, a))), w / 2);
  create(c, { t: 'poly', closed: true, pts: [sub(a, n), { ...sub(b, n), b: 1 }, add(b, n), { ...add(a, n), b: 1 }] });
}

async function text(c: Ctx) {
  const p = await point(c, { prompt: 'Testo: punto in basso a sinistra', one: true }), h = await value(c, 'Altezza delle lettere', 'text');
  const a = await c.ed.ask({ kind: 'text', prompt: 'Scrivi il testo' });
  if (a.t === 'str') create(c, { t: 'text', p, h, rot: 0, s: a.s });
}

// ---------------------------------------------------------------- modifica

const xfPreview = (sel: Entity[], f: (p: V) => Xf | null) => (p: V) => { const m = f(p); return m && sel.length <= 200 ? sel.map((e) => transform(e, m)) : []; };
const copyWith = (c: Ctx, sel: Entity[], m: Xf) => sel.map((e) => c.st.add(transform(e, m), c.st.featsOf(e.id).map((f) => (f.axis ? { ...f, axis: moveAxis(f.axis, m) } : f))).id);
const ids = (s: Entity[]) => s.map((e) => e.id);

async function moveCmd(c: Ctx) {
  const s = await selection(c, 'Sposta: seleziona gli oggetti'), a = await point(c, { prompt: 'Punto di riferimento' });
  const b = await point(c, { prompt: 'Destinazione', base: a, preview: xfPreview(s, (p) => move(sub(p, a))) });
  c.st.edit(() => applyXf(c.st, ids(s), move(sub(b, a))));
}
async function copyCmd(c: Ctx) {
  const s = await selection(c, 'Copia: seleziona gli oggetti'), a = await point(c, { prompt: 'Punto di riferimento' });
  for (;;) {
    const b = await c.ed.ask({ kind: 'point', prompt: 'Dove mettere la copia (Invio per finire)', base: a, enter: true, preview: xfPreview(s, (p) => move(sub(p, a))) });
    if (!isPt(b)) return;
    c.st.edit(() => copyWith(c, s, move(sub(b.p, a))));
  }
}
async function rotateCmd(c: Ctx) {
  const s = await selection(c, 'Ruota: seleziona gli oggetti'), o = await point(c, { prompt: 'Centro di rotazione' });
  const a = await c.ed.ask({ kind: 'point', prompt: 'Angolo in gradi (positivo = antiorario)', base: o, num: true, preview: xfPreview(s, (p) => rotate(o, angle(sub(p, o)))) });
  const r = a.t === 'num' ? (a.n * Math.PI) / 180 : isPt(a) ? angle(sub(a.p, o)) : 0;
  c.st.edit(() => applyXf(c.st, ids(s), rotate(o, r)));
}
async function scaleCmd(c: Ctx) {
  const s = await selection(c, 'Scala: seleziona gli oggetti'), o = await point(c, { prompt: 'Punto fisso' });
  mem.scale ??= 2;
  const k = await value(c, 'Fattore di scala (2 = doppio, 0,5 = metà)', 'scale');
  c.st.edit(() => applyXf(c.st, ids(s), scale(o, k)));
}
async function mirrorCmd(c: Ctx) {
  const s = await selection(c, 'Specchio: seleziona gli oggetti'), a = await point(c, { prompt: 'Primo punto dell\'asse' });
  let b = a;
  while (dist(a, b) < 1e-6) b = await point(c, { prompt: 'Secondo punto dell\'asse', base: a, preview: xfPreview(s, (p) => (dist(a, p) > 1e-6 ? mirror(a, p) : null)) });
  const r = await c.ed.ask({ kind: 'value', prompt: 'Tenere anche l\'originale?', def: 'S', keys: [{ k: 'S', label: 'Sì' }, { k: 'N', label: 'No' }] });
  c.st.edit(() => (r.t === 'key' && r.k === 'N' ? applyXf(c.st, ids(s), mirror(a, b)) : void copyWith(c, s, mirror(a, b))));
}

/** Parallela a distanza d dal lato di `p`; per i contorni complessi ricorre al motore dei poligoni. */
export function offsetEntity(e: Entity, d: number, p: V): NewEntity[] { return offsetShape(e, d, p).map((n) => ({ ...n, lay: e.lay })); }
function offsetShape(e: Entity, d: number, p: V): NewEntity[] {
  if (e.t === 'ellipse' && !isFull(e)) {
    // la parallela a un arco di ellisse non è un'ellisse: si segue la curva punto per punto
    const [a, w] = ellSpan(e), t = ellParam(e, p), q = ellAt(e, t), sg = dist(p, e.c) > dist(q, e.c) ? 1 : -1, lo = Math.min(e.rx, e.ry), hi = Math.max(e.rx, e.ry);
    if (sg < 0 && d >= (lo * lo) / hi) return [];
    const f = (u: number) => { const o = ellAt(e, u), h = 1e-5, g = unit(sub(ellAt(e, u + h), ellAt(e, u - h))); return add(o, mul(v(g.y, -g.x), sg * d)); };
    return [{ t: 'poly', closed: false, pts: curvePts(f, a, a + w, Math.max(6, Math.ceil((w / TAU) * 96))) }];
  }
  if (e.t === 'ellipse') {
    const o = outline(e)!, sg = inPoly(p, o[0]) ? -d : d;
    return region(o).offset(sg, 'Round', 2, 128).toPolygons().map((l) => ({ t: 'poly', closed: true, pts: l.map(([x, y]) => v(x, y)) }));
  }
  const path = toPath(e);
  if (!path) return [];
  if (e.t === 'circle') { const r = dist(p, e.c) > e.r ? e.r + d : e.r - d; return r > 1e-3 ? [{ ...e, r }] : []; }
  const q = closestOnPath(path, p), t = Math.min(0.999, Math.max(0.001, q.s - q.i));
  let side: number;
  if (e.t === 'poly' && e.closed) { const o = outline(e)![0]; side = inPoly(p, o) === polyArea(o) > 0 ? 1 : -1; } else side = cross(segDir(path.segs[q.i], t), sub(p, q.p)) > 0 ? 1 : -1;
  const r = offsetPath(path, side * d);
  if (r) { const n = pathToEntity(r); return n ? [n] : []; }
  if (!path.closed) return [];
  const o = outline(e)!, c = region(o), grown = c.offset(inPoly(p, o[0]) ? -d : d, 'Miter', 4), l = grown.toPolygons();
  c.delete(); grown.delete();
  return l.map((s) => ({ t: 'poly', closed: true, pts: s.map(([x, y]) => v(x, y)) }));
}
async function offsetCmd(c: Ctx) {
  const d = await value(c, 'Offset: distanza', 'offset'), ok = (e: Entity) => !!toPath(e);
  for (;;) {
    const a = await pick(c, { prompt: 'Seleziona l\'oggetto (Invio per finire)', filter: ok, enter: true });
    if (a.t !== 'pick') return;
    const p = await point(c, { prompt: 'Da che lato?', base: a.p, free: true, preview: (q) => offsetEntity(a.e, d, q) }), n = offsetEntity(a.e, d, p);
    if (!n.length) { c.say(`Una distanza di ${it(d)} mm è troppo grande per questa forma.`, true); continue; }
    c.st.edit(() => n.forEach((e) => c.st.add(e)));
  }
}

/** Parametri in cui le altre entità tagliano il percorso. */
function cuts(st: Store, e: Entity, path: Path): number[] {
  const out: number[] = [];
  for (const o of st.shown) {
    const q = o.id !== e.id && toPath(o);
    if (q) path.segs.forEach((s, i) => q.segs.forEach((t) => interSeg(s, t).forEach((h) => out.push(i + Math.min(1, Math.max(0, h.t))))));
  }
  return out.map((x) => (Math.abs(x - Math.round(x)) < 1e-7 ? Math.round(x) : x)).sort((a, b) => a - b).filter((x, i, l) => !i || x - l[i - 1] > 1e-7);
}
/** Tratto che verrebbe tolto facendo clic in p, e quello che resta. */
export function trimAt(st: Store, e: Entity, p: V): { gone: NewEntity; keep: NewEntity[] } | null {
  const path = toPath(e);
  if (!path) return null;
  // un pezzo di ellisse resta un arco di ellisse esatto, con gli stessi semiassi
  const piece = (segs: Seg[]): NewEntity | null => {
    if (e.t !== 'ellipse') return pathToEntity({ segs, closed: false });
    return segs.length ? { t: 'ellipse', c: e.c, rx: e.rx, ry: e.ry, rot: e.rot, a0: ellParam(e, segStart(segs[0])), a1: ellParam(e, segEnd(segs[segs.length - 1])) } : null;
  };
  const n = path.segs.length, s = closestOnPath(path, p).s, all = cuts(st, e, path), E = (segs: Seg[]): NewEntity | null => { const r = piece(segs); return r && { ...r, lay: e.lay }; };
  if (path.closed) {
    const k = [...new Set(all.map((x) => (x >= n - 1e-6 ? 0 : x)))].sort((a, b) => a - b);
    if (k.length < 2) return null;
    let i = k.findIndex((x) => x > s); if (i < 0) i = 0;
    const hi = k[i], lo = k[(i + k.length - 1) % k.length], gone = E(subPath(path, lo, hi > lo ? hi : hi + n)), keep = E(subPath(path, hi, lo > hi ? lo : lo + n));
    return gone && keep ? { gone, keep: [keep] } : null;
  }
  const k = [0, ...all.filter((x) => x > 1e-6 && x < n - 1e-6), n];
  if (k.length < 3) return null;
  const i = Math.max(1, k.findIndex((x) => x > s)), lo = k[i], g = E(subPath(path, k[i - 1], lo));
  const keep = [E(subPath(path, 0, k[i - 1])), E(subPath(path, lo, n))].filter((x) => !!x);
  return g ? { gone: g, keep } : null;
}
async function trimCmd(c: Ctx) {
  for (;;) {
    const a = await pick(c, { prompt: 'Taglia: fai clic sul tratto da togliere (Invio per finire)', filter: (e) => !!toPath(e), enter: true, mark: (e, p) => { const t = trimAt(c.st, e, p); return t ? [t.gone] : []; } });
    if (a.t !== 'pick') return;
    const t = trimAt(c.st, a.e, a.p);
    if (!t) { c.say('Qui nessun altro oggetto incrocia la linea: non c\'è un tratto da tagliare.', true); continue; }
    c.st.edit(() => { const [f, ...r] = t.keep; if (f) c.st.put({ ...f, id: a.e.id } as Entity); else c.st.remove([a.e.id]); r.forEach((e) => c.st.add(e)); });
  }
}

/** Prolunga un arco di ellisse lungo la stessa ellisse fino al primo oggetto incontrato. */
function extendEllipse(st: Store, e: Entity & Ell, p: V): { plus: NewEntity; full: NewEntity } | null {
  const [a, w] = ellSpan(e), atEnd = dist(p, ellAt(e, a + w)) <= dist(p, ellAt(e, a)), whole: Entity = { ...e, a0: undefined, a1: undefined }, path = toPath(whole)!;
  let best = Infinity;
  for (const s of cuts(st, e, path)) {
    const i = Math.min(path.segs.length - 1, Math.floor(s)), t = ellParam(e, segAt(path.segs[i], s - i)), d = atEnd ? norm(t - a - w) : norm(a - t);
    if (d > 1e-5 && d < TAU - w - 1e-5) best = Math.min(best, d);
  }
  if (best === Infinity) return null;
  const end = norm(a + w);
  return atEnd ? { plus: { ...e, a0: end, a1: norm(end + best) }, full: { ...e, a1: norm(end + best) } } : { plus: { ...e, a0: norm(a - best), a1: norm(a) }, full: { ...e, a0: norm(a - best) } };
}
export function extendAt(st: Store, e: Entity, p: V): { plus: NewEntity; full: NewEntity } | null {
  const path = toPath(e);
  if (!path || path.closed) return null;
  if (e.t === 'ellipse') return extendEllipse(st, e, p);
  const c = closestOnPath(path, p), atEnd = c.s > path.segs.length / 2, segs = atEnd ? path.segs : path.segs.map(segRev).reverse(), last = segs[segs.length - 1];
  let t = Infinity;
  for (const o of st.shown) if (o.id !== e.id) for (const q of toPath(o)?.segs ?? []) for (const h of interSeg(last, q, true)) if (h.t > 1 + 1e-6) t = Math.min(t, h.t);
  if (t === Infinity || (last.k === 'A' && Math.abs(last.sw) * t >= TAU)) return null;
  const grown: Seg = last.k === 'L' ? { k: 'L', a: last.a, b: segAt(last, t) } : { ...last, sw: last.sw * t };
  const plus = pathToEntity({ segs: [segSub(grown, 1 / t, 1)], closed: false }), full = pathToEntity({ segs: [...segs.slice(0, -1), grown], closed: false });
  return plus && full ? { plus, full } : null;
}
async function extendCmd(c: Ctx) {
  for (;;) {
    const a = await pick(c, { prompt: 'Estendi: fai clic vicino all\'estremità da allungare (Invio per finire)', filter: (e) => { const p = toPath(e); return !!p && !p.closed; }, enter: true, mark: (e, p) => { const t = extendAt(c.st, e, p); return t ? [t.plus] : []; } });
    if (a.t !== 'pick') return;
    const t = extendAt(c.st, a.e, a.p);
    if (!t) { c.say('Prolungando questa estremità non si incontra nessun oggetto.', true); continue; }
    c.st.edit(() => c.st.put({ ...t.full, lay: a.e.lay, id: a.e.id } as Entity));
  }
}

type Corner = (p: V, vtx: V, q: V) => { a: V; b: V; bulge: number } | null;
/** Applica un raccordo o uno smusso a un vertice di polilinea. */
export function cornerPoly(e: Extract<Entity, { t: 'poly' }>, i: number, f: Corner): Entity | null {
  const n = e.pts.length, P = e.pts[(i + n - 1) % n], C = e.pts[i], N = e.pts[(i + 1) % n];
  if ((!e.closed && (i === 0 || i === n - 1)) || P.b || C.b) return null;
  const r = f(P, C, N);
  return r && { ...e, pts: [...e.pts.slice(0, i), r.bulge ? { ...r.a, b: r.bulge } : r.a, r.b, ...e.pts.slice(i + 1)] };
}
async function corner(c: Ctx, name: string, key: string, unitName: string, make: (d: number) => Corner) {
  let d = await value(c, `${name}: ${unitName}`, key);
  let first: { e: Entity; p: V } | null = null;
  for (;;) {
    const a = await pick(c, { prompt: first ? 'Seconda linea' : `Fai clic su uno spigolo oppure sulla prima di due linee (Invio per finire)`, enter: true, filter: (e) => e.t === 'poly' || e.t === 'line', keys: first ? [] : [{ k: 'T', label: 'Tutti gli spigoli' }, { k: 'D', label: unitName[0].toUpperCase() + unitName.slice(1) }] });
    if (a.t === 'enter') return;
    if (a.t === 'key') {
      if (a.k === 'D') { d = await value(c, unitName[0].toUpperCase() + unitName.slice(1), key); continue; }
      const q = await pick(c, { prompt: 'Seleziona la polilinea', filter: (e) => e.t === 'poly' });
      if (q.t !== 'pick' || q.e.t !== 'poly') continue;
      let e: Entity = q.e, done = 0;
      for (let i = q.e.pts.length - 1; i >= 0; i--) { const r: Entity | null = cornerPoly(e as Extract<Entity, { t: 'poly' }>, i, make(d)); if (r) { e = r; done++; } }
      if (done) c.st.edit(() => c.st.put(e)); else c.say(`${it(d)} mm è troppo per i lati di questa forma.`, true);
      continue;
    }
    if (a.t !== 'pick') continue;
    const f = make(d), tooBig = () => c.say(`${it(d)} mm è troppo per questo spigolo: i lati sono più corti.`, true);
    const near = 14 / c.ed.view.k;
    if (!first && a.e.t === 'poly') {
      const i = a.e.pts.reduce((b, p, k, l) => (dist(p, a.p) < dist(l[b], a.p) ? k : b), 0);
      const lim = Math.max(near, 0);
      if (dist(a.e.pts[i], a.p) > lim) { c.say('Fai clic più vicino allo spigolo.', true); continue; }
      const r = cornerPoly(a.e, i, f);
      if (r) c.st.edit(() => c.st.put(r)); else tooBig();
      continue;
    }
    if (a.e.t !== 'line') { c.say('Per due oggetti separati servono due linee.', true); continue; }
    if (!first) {
      // clic sul punto in comune di due linee: basta un clic solo
      const L = a.e, end = [L.a, L.b].find((q) => dist(q, a.p) < near), o = end && c.st.shown.find((x) => x.id !== L.id && x.t === 'line' && (dist(x.a, end) < 1e-3 || dist(x.b, end) < 1e-3));
      if (!o) { first = { e: L, p: a.p }; c.st.select([L.id]); continue; }
      first = { e: L, p: a.p };
      a.e = o; a.p = mid((o as any).a, (o as any).b);
    }
    const A = first.e as Extract<Entity, { t: 'line' }>, B = a.e as Extract<Entity, { t: 'line' }>, pa = first.p, pb = a.p;
    first = null; c.st.select([]);
    const x = A.id !== B.id ? interSeg({ k: 'L', a: A.a, b: A.b }, { k: 'L', a: B.a, b: B.b }, true, true)[0] : null;
    if (!x) { c.say('Le due linee sono parallele: non c\'è uno spigolo da lavorare.', true); continue; }
    // resta la parte di linea dal lato in cui si è fatto clic
    const far = (l: { a: V; b: V }, p: V) => (dot(sub(l.a, x.p), sub(p, x.p)) > dot(sub(l.b, x.p), sub(p, x.p)) ? l.a : l.b);
    const fa = far(A, pa), fb = far(B, pb), r = f(fa, x.p, fb);
    if (!r) { tooBig(); continue; }
    c.st.edit(() => {
      c.st.put({ ...A, a: fa, b: r.a }); c.st.put({ ...B, a: r.b, b: fb });
      const j = pathToEntity({ segs: [segFromBulge(r.a, r.b, r.bulge)], closed: false });
      if (j) c.st.add({ ...j, lay: A.lay });
    });
  }
}
export const filletF = (r: number): Corner => (p, x, q) => filletCorner(p, x, q, r);
export const chamferF = (d: number): Corner => (p, x, q) => (dist(p, x) + 1e-6 < d || dist(q, x) + 1e-6 < d || Math.abs(cross(unit(sub(p, x)), unit(sub(q, x)))) < 1e-4 ? null : { a: add(x, mul(unit(sub(p, x)), d)), b: add(x, mul(unit(sub(q, x)), d)), bulge: 0 });

async function arrayCmd(c: Ctx) {
  const s = await selection(c, 'Serie: seleziona gli oggetti da ripetere');
  const k = await c.ed.ask({ kind: 'value', prompt: 'Tipo di serie', def: 'R', keys: [{ k: 'R', label: 'Righe e colonne' }, { k: 'C', label: 'Circolare' }] });
  if (k.t === 'key' && k.k === 'C') {
    const o = await point(c, { prompt: 'Centro della serie', one: true }), n = await value(c, 'Numero totale di elementi', 'count', count(360));
    c.st.edit(() => { for (let i = 1; i < n; i++) copyWith(c, s, rotate(o, (i * TAU) / n)); });
    return;
  }
  const cols = await value(c, 'Colonne', 'cols', count(100)), rows = await value(c, 'Righe', 'rows', count(100)), any = (x: number) => (x !== 0 ? null : 'Il passo non può essere zero.');
  if (cols * rows * s.length > 2500) { c.say('La serie avrebbe più di 2500 oggetti: riducila.', true); return; }
  const dx = cols > 1 ? await value(c, 'Passo tra le colonne', 'dx', any) : 0, dy = rows > 1 ? await value(c, 'Passo tra le righe', 'dy', any) : 0;
  c.st.edit(() => { for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) if (i || j) copyWith(c, s, move(v(i * dx, j * dy))); });
}

/** Sostituisce i tratti aperti con le catene che formano. Restituisce gli id risultanti e gli estremi rimasti aperti. */
export function joinEnts(st: Store, sel: Entity[]): { ids: number[]; open: V[] } {
  const out: number[] = [], open: V[] = [];
  for (const ch of chains(sel)) {
    const n = pathToEntity(ch);
    if (!n) continue;
    if (!ch.closed) open.push(segStart(ch.segs[0]), segEnd(ch.segs[ch.segs.length - 1]));
    if (ch.ids.length === 1 && !ch.closed) { out.push(ch.ids[0]); continue; }
    const lay = st.get(ch.ids[0])?.lay;
    st.remove(ch.ids);
    out.push(st.add({ ...n, lay }).id);
  }
  return { ids: out, open };
}
async function joinCmd(c: Ctx) {
  const s = await selection(c, 'Unisci: seleziona linee e archi che si toccano', isOpen);
  let r = { ids: [] as number[], open: [] as V[] };
  c.st.edit(() => { r = joinEnts(c.st, s); });
  c.st.select(r.ids);
  c.ed.marks = r.open;
  c.say(r.open.length ? `Restano ${r.open.length} estremi aperti, cerchiati in rosso.` : 'Contorno chiuso: ora puoi estruderlo.', r.open.length > 0);
}
async function explodeCmd(c: Ctx) {
  const s = await selection(c, 'Esplodi: seleziona le polilinee', (e) => e.t === 'poly');
  c.st.edit(() => { for (const e of s) { const p = toPath(e)!; c.st.remove([e.id]); p.segs.forEach((g) => { const n = pathToEntity({ segs: [g], closed: false }); if (n) c.st.add({ ...n, lay: e.lay }); }); } });
}
async function eraseCmd(c: Ctx) { const s = await selection(c, 'Cancella: seleziona gli oggetti'); c.st.edit(() => c.st.remove(ids(s))); }

// ---------------------------------------------------------------- quote

const dimCmd = (kind: 'linear' | 'aligned') => async (c: Ctx) => {
  const a = await point(c, { prompt: 'Quota: primo punto' });
  let b = a;
  while (dist(a, b) < 1e-6) b = await point(c, { prompt: 'Secondo punto', base: a, preview: (p) => [line(a, p)] });
  const mk = (p: V): NewEntity => {
    if (kind === 'aligned') return { t: 'dim', a, b, off: dimOffset(a, b, p) };
    const x = [Math.min(a.x, b.x), Math.max(a.x, b.x)], y = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
    const dx = Math.max(x[0] - p.x, p.x - x[1], 0), dy = Math.max(y[0] - p.y, p.y - y[1], 0), h = Math.abs(a.y - b.y) < 1e-6 || (Math.abs(a.x - b.x) > 1e-6 && dy >= dx);
    return { t: 'dim', a, b, axis: h ? 'h' : 'v', off: dimOffset(a, b, p, h ? 'h' : 'v') };
  };
  const p = await point(c, { prompt: 'Posizione della quota', one: true, preview: (q) => [mk(q)] });
  c.st.edit(() => c.st.add(mk(p)));
};
async function radiusCmd(c: Ctx) {
  const a = await pick(c, { prompt: 'Quota raggio/diametro: seleziona un cerchio o un arco', filter: (e) => e.t === 'circle' || e.t === 'arc' || (e.t === 'poly' && e.pts.some((p) => p.b)) });
  if (a.t !== 'pick') return;
  const p = toPath(a.e)!, s = p.segs[closestOnPath(p, a.p).i];
  if (s.k !== 'A') { c.say('Quel tratto è dritto: scegli la parte curva.', true); return; }
  const q = await point(c, { prompt: 'Direzione della quota', free: true, preview: (x) => [{ t: 'rdim', c: s.c, r: s.r, ang: angle(sub(x, s.c)), dia: a.e.t === 'circle' }] });
  c.st.edit(() => c.st.add({ t: 'rdim', c: s.c, r: s.r, ang: angle(sub(q, s.c)), dia: a.e.t === 'circle' }));
}
async function measureCmd(c: Ctx) {
  const a = await point(c, { prompt: 'Misura: primo punto' }), b = await point(c, { prompt: 'Secondo punto', base: a, preview: (p) => [line(a, p)] }), d = sub(b, a);
  c.say(`Distanza ${it(len(d), 3)} mm, orizzontale ${it(Math.abs(d.x), 3)}, verticale ${it(Math.abs(d.y), 3)}, angolo ${it((norm(angle(d)) * 180) / Math.PI, 1)}°`);
}

// ---------------------------------------------------------------- solidi

export const blankFeature = (ent: number, op: Feature['op'], h: number): Feature => ({ id: 0, ent, kind: 'extrude', op, z: 0, h, through: false, top: 100, twist: 0, edge: { type: 'none', size: 1, where: 'top' } });

/** Contorni chiusi pronti da estrudere: unisce le linee e segnala gli estremi aperti. */
function closedFrom(c: Ctx, s: Entity[]): number[] | null {
  let r = { ids: [] as number[], open: [] as V[] };
  const loose = s.filter((e) => !isClosed(e));
  if (loose.length) c.st.edit(() => { r = joinEnts(c.st, loose); });
  const ok = [...s.filter(isClosed).map((e) => e.id), ...r.ids.filter((i) => { const e = c.st.get(i); return !!e && isClosed(e); })];
  if (r.open.length) { c.ed.marks = r.open; c.ed.draw(); }
  if (!ok.length) { c.say(r.open.length ? 'Il contorno non è chiuso: collega gli estremi cerchiati in rosso, poi riprova.' : 'Serve un contorno chiuso, per esempio un rettangolo o un cerchio.', true); return null; }
  return ok;
}
export function addVolumes(st: Store, entIds: number[], h: number): number[] {
  const es = entIds.map((i) => st.get(i)!).map((e) => ({ e, o: outline(e)![0], a: Math.abs(polyArea(outline(e)![0])) })).sort((x, y) => y.a - x.a), made: number[] = [];
  es.forEach(({ e, o }, i) => {
    // un contorno dentro un altro estruso insieme diventa un foro, come in un CAD
    const depth = es.slice(0, i).filter((q) => q.e.t !== 'text' && inPoly(o[0], q.o)).length, f = blankFeature(e.id, depth % 2 && e.t !== 'text' ? 'cut' : 'add', h);
    f.id = st.doc.nextId++;
    if (depth) st.doc.feats.push(f); else insertFeature(st.doc, f);
    made.push(f.id);
  });
  return made;
}
async function extrudeCmd(c: Ctx) {
  const s = await selection(c, 'Estrudi: seleziona i contorni', (e) => e.t !== 'dim' && e.t !== 'rdim'), ok = closedFrom(c, s);
  if (!ok) return;
  const h = await value(c, 'Altezza in mm', 'height');
  c.st.edit(() => { c.st.doc.feats = c.st.doc.feats.filter((f) => !ok.includes(f.ent)); addVolumes(c.st, ok, h); });
  c.st.select(ok);
}
async function holeCmd(c: Ctx) {
  const s = await selection(c, 'Foro: seleziona i contorni da scavare', (e) => e.t !== 'dim' && e.t !== 'rdim'), ok = closedFrom(c, s);
  if (!ok) return;
  if (!c.st.doc.feats.some((f) => f.op === 'add' && !ok.includes(f.ent) && c.st.shown.some((e) => e.id === f.ent))) { c.say('Prima serve un volume pieno: estrudi il pezzo, poi scava il foro.', true); return; }
  const a = await c.ed.ask({ kind: 'value', prompt: 'Profondità dall\'alto in mm', def: 'P', keys: [{ k: 'P', label: 'Passante' }] });
  const top = maxTop(c.st, ok);
  c.st.edit(() => {
    c.st.doc.feats = c.st.doc.feats.filter((f) => !ok.includes(f.ent));
    for (const i of ok) { const f = blankFeature(i, 'cut', 10); f.id = c.st.doc.nextId++; if (a.t === 'num') { f.h = Math.abs(a.n) || 1; f.z = +(top - f.h).toFixed(4); } else f.through = true; c.st.doc.feats.push(f); }
  });
  c.st.select(ok);
}
/** Quota superiore dei volumi pieni sotto i contorni indicati (o di tutto il pezzo). */
export function maxTop(st: Store, skip: number[]): number {
  const adds = st.doc.feats.filter((f) => { const e = st.get(f.ent); return f.op === 'add' && !skip.includes(f.ent) && !!e && visible(st.doc, e); }), p = st.get(skip[0]), q = p && outline(p)?.[0][0];
  const topOf = (f: Feature) => { const e = st.get(f.ent); if (f.plane && e) return bbox(e).y1; return f.z + (f.kind === 'extrude' ? f.h : e?.t === 'circle' ? e.r * (f.kind === 'sphere' ? 2 : 1) : f.h); };
  const under = q ? adds.filter((f) => { if (f.plane) return false; const e = st.get(f.ent), o = e && outline(e)?.[0]; return o && inPoly(q, o); }) : [];
  return Math.max(0, ...(under.length ? under : adds).map(topOf));
}
async function revolveCmd(c: Ctx) {
  const s = await selection(c, 'Rivoluzione: seleziona metà profilo chiuso', (e) => e.t !== 'dim' && e.t !== 'rdim'), ok = closedFrom(c, s);
  if (!ok) return;
  const a = await point(c, { prompt: 'Asse: punto in basso' });
  let b = a;
  while (dist(a, b) < 1e-6) b = await point(c, { prompt: 'Asse: punto in alto', base: a, preview: (p) => [line(a, p)] });
  c.st.edit(() => {
    c.st.doc.feats = c.st.doc.feats.filter((f) => !ok.includes(f.ent));
    for (const i of ok) c.st.doc.feats.push({ ...blankFeature(i, 'add', 10), id: c.st.doc.nextId++, kind: 'revolve', axis: [a, b] });
  });
  c.st.select(ok);
}

export const COMMANDS: Command[] = [
  { id: 'sketch', name: 'A mano', alias: ['ML', 'SK', 'SKETCH', 'MANO', 'MANOLIBERA'], group: 'draw', tip: 'Disegna a mano libera: il tratto diventa una forma precisa', run: sketch },
  { id: 'line', name: 'Linea', alias: ['L', 'LINE', 'LINEA'], group: 'draw', tip: 'Una serie di linee, punto dopo punto', run: drawLine },
  { id: 'pline', name: 'Polilinea', alias: ['PL', 'PLINE', 'PLINEA', 'POLILINEA'], group: 'draw', tip: 'Linee e archi in un unico oggetto', run: polyline },
  { id: 'rect', name: 'Rettangolo', alias: ['REC', 'RET', 'RT', 'RECTANG', 'RETTANGOLO'], group: 'draw', tip: 'Da due angoli opposti o dalle misure', run: rectangle },
  { id: 'circle', name: 'Cerchio', alias: ['C', 'CIRCLE', 'CERCHIO'], group: 'draw', tip: 'Da centro e raggio o diametro', run: circle },
  { id: 'arc', name: 'Arco', alias: ['A', 'ARC', 'ARCO'], group: 'draw', tip: 'Arco per tre punti', run: arc },
  { id: 'ellipse', name: 'Ellisse', alias: ['EL', 'ELLIPSE', 'ELLISSE'], group: 'draw', tip: 'Da centro e due semiassi', run: ellipse },
  { id: 'polygon', name: 'Poligono', alias: ['POL', 'PG', 'POLYGON', 'POLIGONO'], group: 'draw', tip: 'Poligono regolare, utile per dadi e viti', run: polygon },
  { id: 'slot', name: 'Asola', alias: ['AS', 'SLOT', 'ASOLA'], group: 'draw', tip: 'Foro allungato con estremità tonde', run: slot },
  { id: 'text', name: 'Testo', alias: ['T', 'TE', 'TEXT', 'TESTO'], group: 'draw', tip: 'Scritta che si può estrudere o incidere', run: text },
  { id: 'move', name: 'Sposta', alias: ['M', 'S', 'MOVE', 'SPOSTA'], group: 'edit', tip: 'Sposta da un punto a un altro', run: moveCmd },
  { id: 'copy', name: 'Copia', alias: ['CO', 'CP', 'COPY', 'COPIA'], group: 'edit', tip: 'Una o più copie, volumi compresi', run: copyCmd },
  { id: 'rotate', name: 'Ruota', alias: ['RO', 'ROTATE', 'RUOTA'], group: 'edit', tip: 'Ruota attorno a un punto', run: rotateCmd },
  { id: 'scale', name: 'Scala', alias: ['SC', 'SCALE', 'SCALA'], group: 'edit', tip: 'Ingrandisce o riduce', run: scaleCmd },
  { id: 'mirror', name: 'Specchio', alias: ['MI', 'SP', 'MIRROR', 'SPECCHIO'], group: 'edit', tip: 'Copia riflessa rispetto a un asse', run: mirrorCmd },
  { id: 'offset', name: 'Offset', alias: ['O', 'OFFSET'], group: 'edit', tip: 'Contorno parallelo a distanza fissa', run: offsetCmd },
  { id: 'trim', name: 'Taglia', alias: ['TR', 'TA', 'TRIM', 'TAGLIA'], group: 'edit', tip: 'Toglie il tratto tra due incroci', run: trimCmd },
  { id: 'extend', name: 'Estendi', alias: ['EX', 'ES', 'EXTEND', 'ESTENDI'], group: 'edit', tip: 'Allunga fino al prossimo oggetto', run: extendCmd },
  { id: 'fillet', name: 'Raccordo', alias: ['F', 'RA', 'FILLET', 'RACCORDO'], group: 'edit', tip: 'Arrotonda uno spigolo', run: (c) => corner(c, 'Raccordo', 'fillet', 'raggio', filletF) },
  { id: 'chamfer', name: 'Smusso', alias: ['CHA', 'CI', 'CHAMFER', 'CIMA', 'SMUSSO'], group: 'edit', tip: 'Taglia uno spigolo in diagonale', run: (c) => corner(c, 'Smusso', 'chamfer', 'distanza', chamferF) },
  { id: 'array', name: 'Serie', alias: ['AR', 'SE', 'ARRAY', 'SERIE'], group: 'edit', tip: 'Ripete in righe e colonne o in cerchio', run: arrayCmd },
  { id: 'join', name: 'Unisci', alias: ['J', 'UN', 'JOIN', 'UNISCI'], group: 'edit', tip: 'Fonde linee e archi in un contorno', run: joinCmd },
  { id: 'explode', name: 'Esplodi', alias: ['X', 'EP', 'EXPLODE', 'ESPLODI'], group: 'edit', tip: 'Divide una polilinea nei suoi tratti', run: explodeCmd },
  { id: 'erase', name: 'Cancella', alias: ['E', 'CA', 'ERASE', 'CANCELLA'], group: 'edit', tip: 'Elimina gli oggetti (tasto Canc)', run: eraseCmd },
  { id: 'dim', name: 'Quota', alias: ['DLI', 'DIM', 'QUOTA', 'DIMLINEAR'], group: 'dim', tip: 'Quota orizzontale o verticale', run: dimCmd('linear') },
  { id: 'dimal', name: 'Allineata', alias: ['DAL', 'DIMALIGNED', 'ALLINEATA'], group: 'dim', tip: 'Quota parallela ai due punti', run: dimCmd('aligned') },
  { id: 'dimrad', name: 'Raggio', alias: ['DRA', 'DDI', 'DIMRADIUS', 'RAGGIO'], group: 'dim', tip: 'Quota di raggio o diametro', run: radiusCmd },
  { id: 'dist', name: 'Misura', alias: ['DI', 'DIST', 'MISURA', 'DISTANZA'], group: 'dim', tip: 'Legge la distanza tra due punti', run: measureCmd },
  { id: 'extrude', name: 'Estrudi', alias: ['EXT', 'EST', 'EXTRUDE', 'ESTRUDI'], group: 'solid', tip: 'Dà altezza a un contorno chiuso', run: extrudeCmd },
  { id: 'hole', name: 'Foro', alias: ['FO', 'FORO', 'HOLE', 'PRESSPULL'], group: 'solid', tip: 'Scava un contorno nel pezzo', run: holeCmd },
  { id: 'revolve', name: 'Rivoluzione', alias: ['REV', 'RIV', 'REVOLVE', 'RIVOLUZIONE'], group: 'solid', tip: 'Fa girare un profilo attorno a un asse', run: revolveCmd },
];
export const findCommand = (s: string) => { const t = s.trim().toUpperCase(); return COMMANDS.find((c) => c.alias.includes(t)); };
