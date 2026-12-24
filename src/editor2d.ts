import type { Entity, NewEntity, V } from './types.ts';
import type { Store } from './store.ts';
import { add, angle, boxHas, dist, dot, emptyBox, flatten, inPoly, joinBox, len, mul, polar, sub, unit, v, type Box, type Path } from './geom.ts';
import { bbox, dimGeom, grips, hitDist, intersections, isClosed, move, moveGrip, outline, rdimEnd, layerOf, snapPoints, textLoops, toPath, transform, usable, type Snap, type SnapKind } from './entities.ts';

export const CANCEL = Symbol('annulla');
export interface Key { k: string; label: string }
export type Answer =
  | { t: 'pt'; p: V } | { t: 'num'; n: number } | { t: 'key'; k: string } | { t: 'enter' } | { t: 'str'; s: string } | { t: 'pick'; e: Entity; p: V } | { t: 'stroke'; pts: V[] };

export interface Req {
  kind: 'point' | 'value' | 'text' | 'pick' | 'select' | 'stroke';
  prompt: string;
  keys?: Key[];
  def?: string;
  /** Punto precedente: serve a orto, coordinate relative, distanza diretta. */
  base?: V;
  /** Un numero da solo vale come misura (raggio, distanza…), non come distanza lungo il cursore. */
  num?: boolean;
  /** "x,y" senza @ è relativo al punto precedente (larghezza e altezza di un rettangolo). */
  rel?: boolean;
  /** Invio accettato senza un valore. */
  enter?: boolean;
  /** Il punto serve solo a indicare un lato: niente snap. */
  free?: boolean;
  /** Punto isolato: trascinando col dito o con la penna lo si aggiusta, non si disegna fino al punto successivo. */
  one?: boolean;
  preview?: (p: V) => (NewEntity | Entity)[];
  filter?: (e: Entity) => boolean;
  mark?: (e: Entity, p: V) => NewEntity[];
}

const INK = '#14181f', BLUE = '#1746d1', RED = '#d3222a', SNAPC = '#0a8f4f';
/** Raggio della lente, in pixel. */
const LENS = 52;
const SNAP_NAME: Record<SnapKind, string> = { end: 'Estremo', mid: 'Punto medio', cen: 'Centro', quad: 'Quadrante', int: 'Intersezione', perp: 'Perpendicolare', near: 'Vicino', grid: '' };
export const it = (n: number, d = 2) => (Math.round(n * 10 ** d) / 10 ** d).toLocaleString('it-IT', { maximumFractionDigits: d, useGrouping: false });

/** Legge un numero con punto o virgola decimale. */
export const parseNum = (s: string) => { const t = s.trim().replace(',', '.'); return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? +t : null; };

export function parsePoint(s: string, base: V | undefined, cursor: V, rel = false): V | null {
  let t = s.replace(/\s+/g, '').replace(/^(@?[^x×]+)[x×]([^x×]+)$/i, '$1;$2');
  const at = t.startsWith('@');
  if (at) t = t.slice(1);
  const from = at || rel ? base ?? v(0, 0) : v(0, 0);
  const pol = t.split('<');
  if (pol.length === 2) { const r = parseNum(pol[0]), a = parseNum(pol[1]); return r === null || a === null ? null : polar(base ?? v(0, 0), r, (a * Math.PI) / 180); }
  const xy = t.includes(';') ? t.split(';') : t.split(',');
  if (xy.length === 2) { const x = parseNum(xy[0]), y = parseNum(xy[1]); return x === null || y === null ? null : v(from.x + x, from.y + y); }
  const n = parseNum(t);
  if (n !== null && base) { const d = sub(cursor, base); return len(d) < 1e-9 ? v(base.x + n, base.y) : add(base, mul(unit(d), n)); }
  return null;
}

export class Editor {
  cv: HTMLCanvasElement; g: CanvasRenderingContext2D; st: Store;
  view = { x: 110, y: 110, k: 3 };
  snapOn = true; ortho = false; gridOn = true; gridStep = 1;
  req: Req | null = null;
  color = '#f2b705';
  /** Estremi aperti da segnalare dopo un'estrusione fallita. */
  marks: V[] = [];
  onReq: () => void = () => {};
  onCursor: (p: V) => void = () => {};
  onIdleEnter: () => void = () => {};
  /** Le dita disegnano. Diventa falso alla prima penna: da lì in poi spostano solo il foglio. */
  finger = true;
  onPen: () => void = () => {};
  onUndo: () => void = () => {};
  onRedo: () => void = () => {};
  /** Un tratto di penna cominciato senza scegliere uno strumento: lo prende il prossimo comando a mano libera. */
  onStroke: () => void = () => {};
  private pending: V[] | null = null;
  private kind: 'mouse' | 'pen' | 'touch' = 'mouse';
  private penOn = false; private penSeen = false; private penT = -1e9;
  private palms = new Set<number>(); private tap = { n: 0, t: 0, moved: false }; private view0 = { x: 0, y: 0, k: 1 };
  private stroke: V[] | null = null; private gone = new Set<number>(); private ghost: { pts: V[]; t: number } | null = null;
  private hold = 0; private was = { w: 0, h: 0 };
  private res: ((a: Answer) => void) | null = null; private rej: ((e: unknown) => void) | null = null;
  private cur: V = v(0, 0); private raw: V = v(0, 0); private snap: Snap | null = null;
  private hover: Entity | null = null; private inside = false;
  private down: { p: V; s: V; id: number; mode: 'pan' | 'box' | 'grip' | 'move' | 'req' | 'tap' | 'stroke' | 'erase'; grip?: { e: Entity; i: number }; moved: boolean; aim?: boolean; from?: V; view: { x: number; y: number }; add: boolean } | null = null;
  private live: Entity[] | null = null;
  private touches = new Map<number, V>(); private pinch: { d: number; k: number; w: V } | null = null;
  private dirty = false;

  constructor(cv: HTMLCanvasElement, st: Store) {
    this.cv = cv; this.g = cv.getContext('2d')!; this.st = st;
    new ResizeObserver(() => this.resized()).observe(cv);
    st.on(() => { this.hover = null; this.draw(); });
    cv.addEventListener('pointerdown', (e) => this.pd(e));
    cv.addEventListener('pointermove', (e) => this.pm(e));
    cv.addEventListener('pointerup', (e) => this.pu(e));
    cv.addEventListener('pointercancel', (e) => { if (this.palms.delete(e.pointerId)) return; if (e.pointerType === 'pen') { this.penOn = false; this.penT = performance.now(); } this.touches.delete(e.pointerId); if (!this.touches.size) this.pinch = null; this.drop(); });
    cv.addEventListener('pointerleave', () => { this.inside = false; this.hover = null; this.draw(); });
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('wheel', (e) => { e.preventDefault(); this.zoomAt(this.pos(e), Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : e.deltaMode ? 0.05 : 0.0015))); }, { passive: false });
    cv.addEventListener('dblclick', (e) => { if (e.button === 1) this.fit(); });
  }

  // ------------------------------------------------------------ coordinate
  get size() { const r = this.cv.getBoundingClientRect(); return { w: r.width || 1, h: r.height || 1 }; }
  w2s(p: V): V { const { w, h } = this.size; return v(w / 2 + (p.x - this.view.x) * this.view.k, h / 2 - (p.y - this.view.y) * this.view.k); }
  s2w(p: V): V { const { w, h } = this.size; return v(this.view.x + (p.x - w / 2) / this.view.k, this.view.y - (p.y - h / 2) / this.view.k); }
  private pos(e: MouseEvent): V { const r = this.cv.getBoundingClientRect(); return v(e.clientX - r.left, e.clientY - r.top); }
  /** Quando cambia lo spazio attorno (tastierino, pannelli) il disegno resta fermo sotto le dita: si allunga o si accorcia solo il bordo. */
  private resized() {
    const r = this.cv.getBoundingClientRect(), o = this.was; if (!r.width || !r.height) return;
    if (o.w) { this.view.x += (r.width - o.w) / 2 / this.view.k; this.view.y -= (r.height - o.h) / 2 / this.view.k; }
    this.was = { w: r.width, h: r.height }; this.draw();
  }
  /** Quanto allargare le tolleranze: il dito copre più del cursore, la penna poco di più. */
  private get fat() { return this.kind === 'touch' ? 1.9 : this.kind === 'pen' ? 1.35 : 1; }
  zoomAt(s: V, f: number) {
    const w = this.s2w(s), { w: W, h: H } = this.size;
    this.view.k = Math.min(400, Math.max(0.3, this.view.k * f));
    this.view.x = w.x - (s.x - W / 2) / this.view.k; this.view.y = w.y + (s.y - H / 2) / this.view.k;
    this.draw();
  }
  zoom(f: number) { const { w, h } = this.size; this.zoomAt(v(w / 2, h / 2), f); }
  /** Inquadra il disegno, oppure il piatto se è vuoto o se `bed` è vero. */
  fit(bed = false) {
    const pr = this.st.doc.print;
    let b: Box = this.st.shown.map(bbox).reduce(joinBox, emptyBox());
    if (bed || b.x0 > b.x1) b = { x0: 0, y0: 0, x1: pr.bedX, y1: pr.bedY };
    const { w, h } = this.size, m = 1.18;
    this.view = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, k: Math.min(60, w / Math.max(5, (b.x1 - b.x0) * m), h / Math.max(5, (b.y1 - b.y0) * m)) };
    this.draw();
  }

  // ------------------------------------------------------------ richieste dei comandi
  ask(r: Req): Promise<Answer> {
    this.req = r; this.hover = null;
    this.track();
    this.onReq(); this.draw();
    if (r.kind === 'stroke' && this.pending) { const pts = this.pending; this.pending = null; this.req = null; return Promise.resolve({ t: 'stroke', pts }); }
    return new Promise((res, rej) => { this.res = res; this.rej = rej; });
  }
  private done(a: Answer) { const f = this.res; this.req = null; this.res = this.rej = null; f?.(a); }
  cancel() { const f = this.rej; this.req = null; this.res = this.rej = null; this.drop(); f?.(CANCEL); this.onReq(); this.draw(); }

  /** Testo digitato nella riga di comando mentre un comando attende. Restituisce un errore o null. */
  submit(text: string): string | null {
    const r = this.req;
    if (!r) return null;
    const t = text.trim();
    if (r.kind === 'text') { const s = text || r.def || ''; if (!s.trim()) return 'Scrivi almeno un carattere.'; this.done({ t: 'str', s }); return null; }
    if (!t) {
      if (r.def !== undefined) return this.submit(r.def);
      if (r.enter || r.kind === 'select') { this.done({ t: 'enter' }); return null; }
      return null;
    }
    const key = r.keys?.find((k) => k.k.toLowerCase() === t.toLowerCase() || k.label.toLowerCase() === t.toLowerCase());
    if (key) { this.done({ t: 'key', k: key.k }); return null; }
    if (r.kind === 'value' || (r.kind === 'point' && r.num)) { const n = parseNum(t); if (n !== null) { this.done({ t: 'num', n }); return null; } }
    if (r.kind === 'point') { const p = parsePoint(t, r.base, this.cur, r.rel); if (p) { this.done({ t: 'pt', p }); return null; } return 'Coordinata non valida. Esempi: 20,10 oppure @20,10 oppure 20<45'; }
    if (r.kind === 'stroke') return 'Disegna un tratto sul foglio.';
    if (r.kind === 'value') return 'Serve un numero.';
    return 'Indica un oggetto nel disegno.';
  }

  // ------------------------------------------------------------ snap e selezione
  private near(p: V, px: number) { const m = px / this.view.k; return this.st.shown.filter((e) => boxHas(bbox(e), p, m)); }

  private track(skip?: number) {
    const p = this.raw, r = this.req, base = r?.base, m = (11 * this.fat) / this.view.k, old = this.snap;
    this.snap = null;
    if (r && (r.free || r.kind === 'pick' || r.kind === 'select' || r.kind === 'stroke')) { this.cur = p; return; }
    if (this.snapOn) {
      const ents = this.near(p, 12 * this.fat).filter((e) => e.id !== skip), c: Snap[] = ents.flatMap(snapPoints);
      const close = ents.filter((e) => hitDist(e, p) < m).slice(0, 8);
      for (let i = 0; i < close.length; i++) for (let j = i + 1; j < close.length; j++) for (const q of intersections(close[i], close[j])) c.push({ p: q, k: 'int' });
      if (base) for (const e of close) for (const s of toPath(e)?.segs ?? []) {
        if (s.k !== 'L') continue;
        const d = unit(sub(s.b, s.a)), t = dot(sub(base, s.a), d);
        if (t > 0 && t < dist(s.a, s.b)) c.push({ p: add(s.a, mul(d, t)), k: 'perp' });
      }
      let bd = m;
      for (const s of c) { const d = dist(s.p, p) + (s.k === 'mid' || s.k === 'perp' ? 0.15 * m : 0); if (d < bd) { bd = d; this.snap = s; } }
      if (this.snap) { this.cur = this.snap.p; if (this.kind === 'touch' && this.down && (!old || dist(old.p, this.snap.p) > 1e-9)) this.buzz(6); return; }
    }
    let q = p;
    const st = this.gridStep, R = (n: number) => Math.round(n / st) * st;
    if (base && this.ortho) { q = Math.abs(p.x - base.x) > Math.abs(p.y - base.y) ? v(p.x, base.y) : v(base.x, p.y); if (this.gridOn) q = q.y === base.y ? v(R(q.x), q.y) : v(q.x, R(q.y)); } else if (this.gridOn) q = v(R(p.x), R(p.y));
    this.cur = v(+q.x.toFixed(6), +q.y.toFixed(6));
  }

  private buzz(ms: number) { try { navigator.vibrate?.(ms); } catch { /* il browser non vibra */ } }
  /** Estremo o centro già disegnato vicino a un punto, per attaccarci un tratto a mano libera. */
  anchor(p: V, kinds: SnapKind[] = ['end']): V | null {
    if (!this.snapOn) return null;
    let bd = (13 * this.fat) / this.view.k, best: V | null = null;
    for (const s of this.near(p, 13 * this.fat).flatMap(snapPoints)) { const d = dist(s.p, p); if (kinds.includes(s.k) && d < bd) { bd = d; best = s.p; } }
    return best;
  }

  /** Oggetto sotto il cursore: prima le linee vicine, poi il contorno chiuso più piccolo che contiene il punto. */
  hit(p: V, filter?: (e: Entity) => boolean, inner = true): Entity | null {
    const m = (8 * this.fat) / this.view.k, ok = (e: Entity) => usable(this.st.doc, e) && (!filter || filter(e));
    let best: Entity | null = null, bd = m;
    for (const e of this.near(p, 8 * this.fat + 1)) { if (!ok(e)) continue; const d = hitDist(e, p); if (d < bd || (d === bd && best)) { bd = d; best = e; } }
    if (best || !inner) return best;
    let ba = Infinity;
    for (const e of this.near(p, 0)) {
      if (!ok(e) || !isClosed(e)) continue;
      const o = outline(e)!, b = bbox(e), a = (b.x1 - b.x0) * (b.y1 - b.y0);
      if (a < ba && inPoly(p, o[0])) { ba = a; best = e; }
    }
    return best;
  }

  private boxPick(a: V, b: V): number[] {
    const r: Box = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) }, crossing = b.x < a.x;
    const f = this.req?.filter;
    return this.st.doc.ents.filter((e) => {
      if (!usable(this.st.doc, e) || (f && !f(e))) return false;
      const q = bbox(e), within = q.x0 >= r.x0 && q.x1 <= r.x1 && q.y0 >= r.y0 && q.y1 <= r.y1;
      if (within || !crossing) return within;
      if (q.x0 > r.x1 || q.x1 < r.x0 || q.y0 > r.y1 || q.y1 < r.y0) return false;
      const path = toPath(e);
      if (!path) return true;
      if (flatten(path, 0.2).some((p) => boxHas(r, p))) return true;
      const frame: Entity = { id: 0, t: 'poly', closed: true, pts: [v(r.x0, r.y0), v(r.x1, r.y0), v(r.x1, r.y1), v(r.x0, r.y1)] };
      return intersections(e, frame).length > 0;
    }).map((e) => e.id);
  }

  // ------------------------------------------------------------ puntatore
  /** Lascia cadere il gesto in corso senza effetti. */
  private drop() { clearTimeout(this.hold); this.down = null; this.live = null; this.stroke = null; this.gone.clear(); this.draw(); }

  private pd(e: PointerEvent) {
    const s = this.pos(e), p = this.s2w(s), kind = e.pointerType === 'touch' ? 'touch' : e.pointerType === 'pen' ? 'pen' : 'mouse', touch = kind === 'touch', now = performance.now();
    // il palmo appoggiato mentre si scrive non deve disegnare né spostare il foglio
    if (touch && (this.penOn || now - this.penT < 350 || (this.penSeen && Math.max(e.width, e.height) > 75))) { this.palms.add(e.pointerId); return; }
    try { this.cv.setPointerCapture(e.pointerId); } catch { /* puntatore già rilasciato */ }
    this.kind = kind; this.inside = true;
    if (kind === 'pen') {
      if (this.touches.size) { this.view = { ...this.view0 }; for (const i of this.touches.keys()) this.palms.add(i); this.touches.clear(); this.pinch = null; this.drop(); }
      this.penOn = true; if (!this.penSeen) { this.penSeen = true; this.finger = false; this.onPen(); }
    }
    if (touch) {
      if (!this.touches.size) { this.view0 = { ...this.view }; this.tap = { n: 0, t: now, moved: false }; }
      this.touches.set(e.pointerId, s); this.tap.n = Math.max(this.tap.n, this.touches.size);
      if (this.touches.size > 1) { this.drop(); if (this.touches.size === 2) { const [a, b] = [...this.touches.values()]; this.pinch = { d: Math.max(1, dist(a, b)), k: this.view.k, w: this.s2w(v((a.x + b.x) / 2, (a.y + b.y) / 2)) }; } return; }
    }
    this.raw = kind === 'pen' ? this.s2w(s) : p;
    const r = this.req, D = (mode: NonNullable<Editor['down']>['mode'], grip?: { e: Entity; i: number }) => (this.down = { p, s, id: e.pointerId, mode, grip, moved: false, view: { ...this.view }, add: e.shiftKey || e.ctrlKey || e.metaKey } as NonNullable<Editor['down']>);
    // l'altra estremità della penna cancella
    if (kind === 'pen' && (e.button === 5 || e.buttons & 32) && (!r || r.kind === 'stroke')) { D('erase'); this.rub(); return; }
    if (e.button === 1 || e.button === 2) { D('pan'); return; }
    this.marks = [];
    const wait = (go: () => void) => { clearTimeout(this.hold); this.hold = setTimeout(() => { if (this.down?.id === e.pointerId && !this.down.moved) { go(); this.buzz(12); this.draw(); } }, 380) as unknown as number; };
    if (touch && !this.finger) { D('pan'); return; }
    if (r?.kind === 'stroke') { D('stroke'); this.stroke = [p]; return; }
    if (r && r.kind !== 'select') {
      if (r.kind === 'pick') {
        if (kind !== 'mouse') { this.hover = this.hit(p, r.filter); D(touch ? 'pan' : 'tap'); this.draw(); return; }
        const h = this.hit(p, r.filter); D('tap'); if (h) this.done({ t: 'pick', e: h, p }); return;
      }
      if (r.kind !== 'point') { D('pan'); return; }
      this.track();
      D('req').from = this.cur;
      // con dito e penna il punto si conferma quando si alzano, così si vede dove finisce
      if (kind === 'mouse') this.done({ t: 'pt', p: this.cur }); else if (touch) wait(() => { this.down!.aim = true; });
      this.draw();
      return;
    }
    if (!r) {
      const m = (touch ? 17 : 7 * this.fat) / this.view.k;
      for (const x of this.st.selected()) { const i = grips(x).findIndex((q) => dist(q, p) < m); if (i >= 0) { D('grip', { e: x, i }); return; } }
      const h = this.hit(p);
      if (h && this.st.sel.has(h.id) && !(e.shiftKey || e.ctrlKey)) { D('move', { e: h, i: 0 }); return; }
      if (kind === 'pen') { D('stroke'); this.stroke = [p]; wait(() => { this.stroke = null; this.down!.mode = 'box'; }); return; }
    }
    D(touch ? 'pan' : 'box');
    if (touch) wait(() => { this.down!.mode = 'box'; });
  }

  private pm(e: PointerEvent) {
    const s = this.pos(e), touch = e.pointerType === 'touch';
    if (touch) {
      if (!this.touches.has(e.pointerId)) return;
      this.touches.set(e.pointerId, s);
      if (this.pinch) {
        if (this.touches.size === 2) {
          const [a, b] = [...this.touches.values()], c = v((a.x + b.x) / 2, (a.y + b.y) / 2), { w, h } = this.size, z = this.w2s(this.pinch.w);
          if (!this.tap.moved && dist(z, c) < 9 && Math.abs(dist(a, b) - this.pinch.d) < 14) return;
          this.tap.moved = true;
          this.view.k = Math.min(400, Math.max(0.3, (this.pinch.k * dist(a, b)) / this.pinch.d));
          this.view.x = this.pinch.w.x - (c.x - w / 2) / this.view.k; this.view.y = this.pinch.w.y + (c.y - h / 2) / this.view.k;
          this.draw();
        }
        return;
      }
    } else if (this.touches.size) return;
    this.kind = touch ? 'touch' : e.pointerType === 'pen' ? 'pen' : 'mouse';
    this.raw = this.s2w(s); this.inside = true;
    const d = this.down;
    if (d && d.id !== e.pointerId) return;
    if (d && !d.moved && dist(s, d.s) > (touch ? 9 : 5)) { d.moved = true; if (!d.aim) clearTimeout(this.hold); }
    if (d?.mode === 'stroke' && this.stroke) {
      const all = e.getCoalescedEvents?.() ?? [];
      for (const x of all.length ? all : [e]) { const q = this.s2w(this.pos(x)); if (dist(q, this.stroke[this.stroke.length - 1]) * this.view.k > 0.7) this.stroke.push(q); }
      this.draw(); return;
    }
    if (d?.mode === 'erase') { this.rub(); return; }
    if (d?.moved) {
      if (d.mode === 'pan') { this.view.x = d.view.x - (s.x - d.s.x) / this.view.k; this.view.y = d.view.y + (s.y - d.s.y) / this.view.k; this.draw(); return; }
      if (d.mode === 'grip') { this.track(d.grip!.e.id); this.live = [moveGrip(d.grip!.e, d.grip!.i, this.cur)]; }
      if (d.mode === 'move') this.live = this.st.selected().map((x) => transform(x, move(this.dragDelta(d.p))));
      // trascinare dal primo punto disegna subito: vale come dare il primo e poi il secondo
      if (d.mode === 'req' && this.kind !== 'mouse' && d.from && !d.aim && this.req?.kind === 'point' && !this.req.base && !this.req.free && !this.req.one && dist(s, d.s) > 14) { const q = d.from; d.from = undefined; this.done({ t: 'pt', p: q }); }
    }
    if (d?.mode !== 'grip') this.track();
    if (!d) this.hover = !this.req ? this.hit(this.raw) : this.req.kind === 'pick' || this.req.kind === 'select' ? this.hit(this.raw, this.req.filter) : null;
    this.onCursor(this.cur);
    this.draw();
  }
  /** Gomma: segna quello che tocca, si toglie tutto insieme quando si alza la penna. */
  private rub() { const h = this.hit(this.raw, undefined, false); if (h) this.gone.add(h.id); this.draw(); }
  private dragDelta(from: V): V {
    const st = this.gridOn ? this.gridStep : 0.001, d = sub(this.raw, from);
    return v(+(Math.round(d.x / st) * st).toFixed(6), +(Math.round(d.y / st) * st).toFixed(6));
  }

  private pu(e: PointerEvent) {
    if (this.palms.delete(e.pointerId)) return;
    const s = this.pos(e), d = this.down, touch = e.pointerType === 'touch', pen = e.pointerType === 'pen';
    if (pen) { this.penOn = false; this.penT = performance.now(); }
    if (touch) {
      if (!this.touches.delete(e.pointerId)) return;
      if (this.pinch) {
        if (this.touches.size) return;
        this.pinch = null;
        // tocco con due dita: annulla; con tre: ripete
        if (!this.tap.moved && performance.now() - this.tap.t < 350) { this.buzz(8); if (this.tap.n === 2) this.onUndo(); else if (this.tap.n === 3) this.onRedo(); }
        return;
      }
    }
    if (d && d.id !== e.pointerId) return;
    this.raw = this.s2w(s); clearTimeout(this.hold);
    this.down = null;
    if (!d) return;
    if (d.mode === 'stroke') {
      const pts = this.stroke ?? []; this.stroke = null;
      if (d.moved && pts.length > 1) { this.ghost = { pts, t: performance.now() }; if (this.req?.kind === 'stroke') this.done({ t: 'stroke', pts }); else if (!this.req) { this.pending = pts; this.onStroke(); } } else if (!this.req) this.click(d.p, d.add);
      this.draw(); return;
    }
    if (d.mode === 'erase') { const ids = [...this.gone]; this.gone.clear(); if (ids.length) this.st.edit(() => this.st.remove(ids)); this.draw(); return; }
    if (this.req?.kind === 'pick' && !d.moved && (d.mode === 'pan' || d.mode === 'tap') && (pen || (touch && this.finger))) { const h = this.hit(d.p, this.req.filter); this.hover = null; if (h) this.done({ t: 'pick', e: h, p: d.p }); this.draw(); return; }
    if (d.mode === 'pan' && !d.moved) {
      if (e.button === 2) { if (this.req) this.submit(''); else this.onIdleEnter(); return; }
      if (e.button === 1) return;
      this.click(d.p, d.add); return;
    }
    if (d.mode === 'req') {
      if (touch || pen) { this.track(); if (this.req?.kind === 'point') this.done({ t: 'pt', p: this.cur }); }
      // trascinare vale come due clic: comodo per rettangoli e cerchi
      else if (d.moved && dist(s, d.s) > 12 && this.req?.kind === 'point') { this.track(); this.done({ t: 'pt', p: this.cur }); }
    }
    if (d.mode === 'grip' && d.moved && this.live) { const n = this.live[0]; this.live = null; this.st.edit(() => this.st.put(n)); }
    if (d.mode === 'move') {
      if (d.moved && this.live) { const m = move(this.dragDelta(d.p)), ids = [...this.st.sel]; this.live = null; this.st.edit(() => applyXf(this.st, ids, m)); } else this.click(d.p, d.add);
    }
    if (d.mode === 'box') {
      if (d.moved) this.st.select(this.boxPick(d.p, this.raw), this.req || d.add ? 'add' : 'set'); else this.click(d.p, d.add);
    }
    this.draw();
  }
  private click(p: V, addTo: boolean) {
    const h = this.hit(p, this.req?.filter);
    if (this.req?.kind === 'select') { if (h) this.st.select([h.id], 'toggle'); } else if (!this.req) { if (h) this.st.select([h.id], addTo ? 'toggle' : 'set'); else if (!addTo) this.st.select([]); }
    this.draw();
  }

  // ------------------------------------------------------------ disegno
  draw() { if (!this.dirty) { this.dirty = true; requestAnimationFrame(() => { this.dirty = false; this.paint(); }); } }

  private trace(p: Path) {
    const g = this.g, k = this.view.k;
    p.segs.forEach((s, i) => {
      if (s.k === 'L') { const a = this.w2s(s.a), b = this.w2s(s.b); if (!i) g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); } else { const c = this.w2s(s.c); g.arc(c.x, c.y, s.r * k, -s.a0, -(s.a0 + s.sw), s.sw > 0); }
    });
    if (p.closed) g.closePath();
  }
  private loops(ls: V[][]) { for (const l of ls) { l.forEach((p, i) => { const q = this.w2s(p); if (i) this.g.lineTo(q.x, q.y); else this.g.moveTo(q.x, q.y); }); this.g.closePath(); } }

  private entity(e: Entity | NewEntity, color: string, width: number, dash: number[] = []) {
    const g = this.g;
    g.strokeStyle = g.fillStyle = color; g.lineWidth = width; g.setLineDash(dash);
    g.beginPath();
    if (e.t === 'text') { this.loops(textLoops(e)); g.stroke(); return; }
    if (e.t === 'dim' || e.t === 'rdim') { this.dim(e, color); return; }
    this.trace(toPath(e)!);
    g.stroke(); g.setLineDash([]);
    if (e.t === 'circle' || e.t === 'ellipse') {
      // crocetta del centro, come nel disegno tecnico
      const c = this.w2s(e.c), r = Math.min(6, (e.t === 'circle' ? e.r : Math.min(e.rx, e.ry)) * this.view.k * 0.4);
      g.lineWidth = 1; g.beginPath(); g.moveTo(c.x - r, c.y); g.lineTo(c.x + r, c.y); g.moveTo(c.x, c.y - r); g.lineTo(c.x, c.y + r); g.stroke();
    }
  }

  private dim(e: Extract<Entity | NewEntity, { t: 'dim' | 'rdim' }>, color: string) {
    const g = this.g;
    g.lineWidth = 1; g.setLineDash([]); g.font = '500 13px Barlow, sans-serif';
    const arrow = (p: V, a: number) => { g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x + 9 * Math.cos(a - 0.17), p.y + 9 * Math.sin(a - 0.17)); g.lineTo(p.x + 9 * Math.cos(a + 0.17), p.y + 9 * Math.sin(a + 0.17)); g.fill(); };
    const label = (s: string, m: V, a: number) => {
      if (a > Math.PI / 2 + 1e-6) a -= Math.PI; else if (a <= -Math.PI / 2 + 1e-6) a += Math.PI;
      g.save(); g.translate(m.x, m.y); g.rotate(a); g.textAlign = 'center'; g.textBaseline = 'middle';
      const w = g.measureText(s).width; g.fillStyle = 'rgba(255,255,255,.92)'; g.fillRect(-w / 2 - 3, -9, w + 6, 17); g.fillStyle = color; g.fillText(s, 0, 0); g.restore();
    };
    if (e.t === 'dim') {
      const { p, q, val, m } = dimGeom(e), P = this.w2s(p), Q = this.w2s(q), A = this.w2s(e.a), B = this.w2s(e.b), a = angle(sub(Q, P));
      g.beginPath();
      for (const [s, t] of [[A, P], [B, Q]]) { const d = dist(s, t); if (d < 6) continue; const u = unit(sub(t, s)); g.moveTo(s.x + u.x * 4, s.y + u.y * 4); g.lineTo(t.x + u.x * 5, t.y + u.y * 5); }
      g.moveTo(P.x, P.y); g.lineTo(Q.x, Q.y); g.stroke();
      if (dist(P, Q) > 26) { arrow(P, a); arrow(Q, a + Math.PI); }
      label(it(val), this.w2s(m), a);
    } else {
      const q = this.w2s(rdimEnd(e)), c = this.w2s(e.dia ? polar(e.c, e.r, e.ang + Math.PI) : e.c), a = angle(sub(c, q));
      g.beginPath(); g.moveTo(c.x, c.y); g.lineTo(q.x, q.y); g.stroke();
      arrow(q, a); if (e.dia) arrow(c, a + Math.PI);
      label((e.dia ? 'Ø ' : 'R ') + it(e.dia ? e.r * 2 : e.r), v(c.x + (q.x - c.x) * (e.dia ? 0.3 : 0.55), c.y + (q.y - c.y) * (e.dia ? 0.3 : 0.55)), a);
    }
  }

  private paint() {
    const { w, h } = this.size, dpr = window.devicePixelRatio || 1, g = this.g, cv = this.cv;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.lineJoin = g.lineCap = 'round';
    const pr = this.st.doc.print, a = this.w2s(v(0, pr.bedY)), b = this.w2s(v(pr.bedX, 0));
    g.fillStyle = '#e9ecf0'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff'; g.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
    this.grid(a, b);
    g.strokeStyle = '#98a1ae'; g.lineWidth = 1; g.setLineDash([]); g.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    // assi
    const o = this.w2s(v(0, 0));
    g.lineWidth = 1.5; g.strokeStyle = RED; g.beginPath(); g.moveTo(o.x, o.y); g.lineTo(o.x + 34, o.y); g.stroke();
    g.strokeStyle = SNAPC; g.beginPath(); g.moveTo(o.x, o.y); g.lineTo(o.x, o.y - 34); g.stroke();
    g.font = '500 13px Barlow, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'top'; g.fillStyle = '#5b6472';
    if (b.x - a.x > 330) g.fillText(`Piatto ${pr.bedX} × ${pr.bedY} mm`, a.x + 2, b.y + 7);

    const doc = this.st.doc, live = new Map(this.live?.map((e) => [e.id, e])), ents = this.st.shown.map((e) => live.get(e.id) ?? e), byId = new Map(ents.map((e) => [e.id, e]));
    // i volumi pieni prendono il colore del filamento, i fori tornano bianchi con il tratteggio delle sezioni
    for (const f of doc.feats) {
      const e = byId.get(f.ent), ol = e && outline(e);
      if (!ol) continue;
      g.beginPath(); this.loops(ol);
      // le viste di fronte e di lato non coprono la pianta: solo una velatura
      if (f.plane) { g.globalAlpha = 0.14; g.fillStyle = f.op === 'add' ? this.color : '#5b6472'; g.fill('evenodd'); g.globalAlpha = 1; continue; }
      if (f.op === 'add') { g.fillStyle = '#fff'; g.fill('evenodd'); g.globalAlpha = 0.38; g.fillStyle = this.color; g.fill('evenodd'); g.globalAlpha = 1; } else { g.fillStyle = '#fff'; g.fill('evenodd'); this.hatchFill(e!); }
    }
    for (const e of ents) {
      if (this.gone.has(e.id)) { g.globalAlpha = 0.22; this.entity(e, RED, 1.6); g.globalAlpha = 1; continue; }
      const s = this.st.sel.has(e.id), hov = this.hover?.id === e.id;
      if (hov) { g.globalAlpha = 0.25; this.entity(e, BLUE, 7); g.globalAlpha = 1; }
      const l = layerOf(doc, e);
      if (l.lock) g.globalAlpha = 0.5;
      this.entity(e, s ? BLUE : (e.t === 'dim' || e.t === 'rdim') && l.color === INK ? '#5b6472' : l.color, s ? 2.25 : 1.6);
      g.globalAlpha = 1;
    }
    for (const f of doc.feats) if (f.kind === 'revolve' && f.axis && byId.has(f.ent)) this.entity({ t: 'line', a: f.axis[0], b: f.axis[1] }, RED, 1, [14, 4, 3, 4]);
    if (!this.req) for (const e of this.st.sel.size <= 30 ? ents.filter((x) => this.st.sel.has(x.id)) : []) for (const q of grips(e)) { const s = this.w2s(q); g.fillStyle = '#fff'; g.strokeStyle = BLUE; g.lineWidth = 1.75; g.setLineDash([]); const z = this.kind === 'touch' ? 6 : 4; g.fillRect(s.x - z, s.y - z, 2 * z, 2 * z); g.strokeRect(s.x - z, s.y - z, 2 * z, 2 * z); }

    const r = this.req;
    if (r?.mark && this.hover) for (const e of r.mark(this.hover, this.raw)) this.entity(e, RED, 4);
    if (this.inside || this.touches.size) {
      if (r?.kind === 'point') {
        for (const e of r.preview?.(this.cur) ?? []) this.entity(e, BLUE, 1.6);
        if (r.base && !r.free) { const p = this.w2s(r.base), q = this.w2s(this.cur); g.strokeStyle = '#7a8494'; g.lineWidth = 1; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.stroke(); g.setLineDash([]); }
      }
      if (this.snap && (r?.kind === 'point' || this.down?.mode === 'grip')) this.glyph(this.snap);
      this.cursor();
    }
    if (this.stroke && this.stroke.length > 1) this.ink(this.stroke, 1);
    if (this.ghost) { const f = (performance.now() - this.ghost.t) / 300; if (f < 1 && !matchMedia('(prefers-reduced-motion:reduce)').matches) { this.ink(this.ghost.pts, 0.55 * (1 - f)); this.draw(); } else this.ghost = null; }
    const d = this.down;
    if (d?.mode === 'box' && d.moved) {
      const p = d.s, q = this.w2s(this.raw), cross = q.x < p.x;
      g.fillStyle = cross ? 'rgba(10,143,79,.12)' : 'rgba(23,70,209,.10)'; g.strokeStyle = cross ? SNAPC : BLUE; g.lineWidth = 1; g.setLineDash(cross ? [5, 4] : []);
      g.fillRect(p.x, p.y, q.x - p.x, q.y - p.y); g.strokeRect(p.x, p.y, q.x - p.x, q.y - p.y); g.setLineDash([]);
    }
    for (const p of this.marks) { const s = this.w2s(p); g.strokeStyle = RED; g.lineWidth = 2.5; g.setLineDash([]); g.beginPath(); g.arc(s.x, s.y, 11, 0, 7); g.stroke(); }
  }

  private ink(pts: V[], alpha: number) {
    const g = this.g; g.globalAlpha = alpha; g.strokeStyle = BLUE; g.lineWidth = 2.5; g.setLineDash([]); g.beginPath();
    pts.forEach((p, i) => { const q = this.w2s(p); if (i) g.lineTo(q.x, q.y); else g.moveTo(q.x, q.y); }); g.stroke(); g.globalAlpha = 1;
  }

  private grid(a: V, b: V) {
    const g = this.g, k = this.view.k, { w, h } = this.size, pr = this.st.doc.print;
    // passo minimo leggibile, sempre multiplo del passo scelto
    let st = this.gridStep;
    for (const m of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]) { st = this.gridStep * m; if (st * k >= 9) break; }
    const c = [this.s2w(v(0, h)), this.s2w(v(w, 0))], big = st * 5;
    const X0 = Math.max(0, c[0].x), X1 = Math.min(pr.bedX, c[1].x), Y0 = Math.max(0, c[0].y), Y1 = Math.min(pr.bedY, c[1].y);
    for (const [step, col] of [[st, '#edf0f4'], [big, '#d3dae3']] as const) {
      g.strokeStyle = col; g.lineWidth = 1; g.beginPath();
      for (let i = Math.ceil(X0 / step - 1e-9); i * step <= X1 + 1e-9; i++) { const x = Math.round(this.w2s(v(i * step, 0)).x) + 0.5; g.moveTo(x, Math.max(0, a.y)); g.lineTo(x, Math.min(h, b.y)); }
      for (let i = Math.ceil(Y0 / step - 1e-9); i * step <= Y1 + 1e-9; i++) { const y = Math.round(this.w2s(v(0, i * step)).y) + 0.5; g.moveTo(Math.max(0, a.x), y); g.lineTo(Math.min(w, b.x), y); }
      g.stroke();
    }
  }

  private hatchFill(e: Entity) {
    const g = this.g, b = bbox(e), p = this.w2s(v(b.x0, b.y1)), q = this.w2s(v(b.x1, b.y0)), H = q.y - p.y;
    g.save(); g.clip('evenodd'); g.strokeStyle = '#b4bcc8'; g.lineWidth = 1; g.setLineDash([]); g.beginPath();
    const { w } = this.size;
    for (let x = Math.floor((Math.max(p.x, -H) - H) / 8) * 8; x < Math.min(q.x, w + H); x += 8) { g.moveTo(x, q.y); g.lineTo(x + H, p.y); }
    g.stroke(); g.restore();
  }

  private glyph(s: Snap) {
    const g = this.g, p = this.w2s(s.p), r = 7;
    g.strokeStyle = SNAPC; g.lineWidth = 2.25; g.setLineDash([]); g.beginPath();
    if (s.k === 'end') g.rect(p.x - r, p.y - r, 2 * r, 2 * r);
    else if (s.k === 'mid') { g.moveTo(p.x, p.y - r); g.lineTo(p.x + r, p.y + r * 0.8); g.lineTo(p.x - r, p.y + r * 0.8); g.closePath(); } else if (s.k === 'cen') g.arc(p.x, p.y, r, 0, 7);
    else if (s.k === 'quad') { g.moveTo(p.x, p.y - r); g.lineTo(p.x + r, p.y); g.lineTo(p.x, p.y + r); g.lineTo(p.x - r, p.y); g.closePath(); } else if (s.k === 'int') { g.moveTo(p.x - r, p.y - r); g.lineTo(p.x + r, p.y + r); g.moveTo(p.x + r, p.y - r); g.lineTo(p.x - r, p.y + r); } else { g.moveTo(p.x - r, p.y - r); g.lineTo(p.x - r, p.y + r); g.lineTo(p.x + r, p.y + r); g.moveTo(p.x - r, p.y); g.lineTo(p.x, p.y); g.lineTo(p.x, p.y + r); }
    g.stroke();
  }

  /** Lente sopra il dito, che altrimenti copre proprio il punto che si sta scegliendo. */
  private lens(c: V): V | null {
    const d = this.down; if (this.kind !== 'touch' || !d || !(d.moved || d.aim)) return null;
    const g = this.g, S = this.size, f = this.w2s(this.raw), q = this.cv.width / S.w, r = LENS / 2; let x = Math.min(S.w - LENS - 8, Math.max(LENS + 8, f.x)), y = f.y - LENS - 72;
    if (y < LENS + 8) { y = LENS + 8; if (f.y < 2 * LENS + 60) x = f.x > S.w / 2 ? f.x - LENS - 60 : f.x + LENS + 60; }
    g.save(); g.beginPath(); g.arc(x, y, LENS, 0, 7); g.fillStyle = '#fff'; g.fill(); g.clip(); g.drawImage(this.cv, (c.x - r) * q, (c.y - r) * q, 2 * r * q, 2 * r * q, x - LENS, y - LENS, 2 * LENS, 2 * LENS); g.restore();
    g.strokeStyle = INK; g.lineWidth = 1.5; g.setLineDash([]); g.beginPath(); g.arc(x, y, LENS, 0, 7); g.stroke();
    return v(x, y);
  }

  private cursor() {
    const g = this.g, r = this.req;
    if (!r || r.kind !== 'point') return;
    const c = this.w2s(this.cur);
    g.strokeStyle = INK; g.lineWidth = 1; g.setLineDash([]); g.beginPath();
    g.moveTo(c.x - 18, c.y); g.lineTo(c.x + 18, c.y); g.moveTo(c.x, c.y - 18); g.lineTo(c.x, c.y + 18); g.stroke();
    const lines: string[] = [];
    if (r.base && !r.free) { const d = sub(this.cur, r.base); lines.push(r.rel ? `${it(Math.abs(d.x))} × ${it(Math.abs(d.y))}` : r.num ? it(len(d)) : `${it(len(d))} < ${it(((angle(d) * 180) / Math.PI + 360) % 360, 1)}°`); } else if (!r.free) lines.push(`${it(this.cur.x)}, ${it(this.cur.y)}`);
    if (this.snap && SNAP_NAME[this.snap.k]) lines.push(SNAP_NAME[this.snap.k]);
    const lens = this.lens(c);
    if (!lines.length) return;
    g.font = '500 14px Barlow, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'top';
    const w = Math.max(...lines.map((l) => g.measureText(l).width)) + 14, H = lines.length * 18 + 8, S = this.size;
    const x = lens ? Math.min(S.w - w - 6, Math.max(6, lens.x - w / 2)) : c.x + 20 + w > S.w ? c.x - 20 - w : c.x + 20, y = lens ? lens.y + LENS - 14 : c.y + 18 + H > S.h ? c.y - 18 - H : c.y + 18;
    g.fillStyle = INK; g.fillRect(x, y, w, H); g.fillStyle = '#fff';
    lines.forEach((l, i) => g.fillText(l, x + 7, y + 5 + i * 18));
  }
}

/** Trasforma le entità e gli assi di rivoluzione collegati (da chiamare dentro edit). */
export function applyXf(st: Store, ids: number[], m: ReturnType<typeof move>) {
  const s = new Set(ids);
  st.doc.ents = st.doc.ents.map((e) => (s.has(e.id) ? transform(e, m) : e));
  for (const f of st.doc.feats) if (s.has(f.ent) && f.axis) f.axis = moveAxis(f.axis, m);
}
export const moveAxis = (a: [V, V], m: ReturnType<typeof move>): [V, V] => { const l = transform({ t: 'line', a: a[0], b: a[1] } as const, m); return [l.a, l.b]; };
