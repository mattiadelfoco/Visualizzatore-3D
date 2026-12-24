import type { Doc, Entity, Feature, Layer, NewEntity } from './types.ts';
import { isClosed, usable, visible } from './entities.ts';
import { baseLayer, defaultPrint, newDoc } from './presets.ts';

const KEY = 'v3d.progetto';
type Kind = 'doc' | 'sel' | 'print';

export class Store {
  doc: Doc = newDoc();
  sel = new Set<number>();
  /** Volume evidenziato nel pannello e nella vista 3D. */
  feat: number | null = null;
  saved = true;
  note: (msg: string) => void = () => {};
  private undoS: string[] = [];
  private redoS: string[] = [];
  private subs: ((k: Kind) => void)[] = [];
  private timer = 0;

  on(f: (k: Kind) => void) { this.subs.push(f); }
  emit(k: Kind) {
    if (k !== 'sel') { this.saved = false; clearTimeout(this.timer); this.timer = setTimeout(() => this.autosave(), 400) as unknown as number; }
    for (const f of this.subs) f(k);
  }
  get(id: number) { return this.doc.ents.find((e) => e.id === id); }
  selected(): Entity[] { return this.doc.ents.filter((e) => this.sel.has(e.id)); }
  /** Oggetti sui livelli accesi. */
  get shown(): Entity[] { return this.doc.layers.every((l) => l.on) ? this.doc.ents : this.doc.ents.filter((e) => visible(this.doc, e)); }
  featsOf(id: number) { return this.doc.feats.filter((f) => f.ent === id); }

  private snap() { const { ents, feats, nextId, layers, cur } = this.doc; return JSON.stringify({ ents, feats, nextId, layers, cur }); }
  private restore(s: string) {
    Object.assign(this.doc, JSON.parse(s));
    this.keep();
    this.emit('doc');
  }
  /** Lascia selezionato solo quello che esiste e si può toccare. */
  private keep() {
    this.sel = new Set([...this.sel].filter((id) => { const e = this.get(id); return e && usable(this.doc, e); }));
    if (!this.doc.feats.some((f) => f.id === this.feat)) this.feat = null;
  }
  get canUndo() { return this.undoS.length > 0; }
  get canRedo() { return this.redoS.length > 0; }
  undo() { const s = this.undoS.pop(); if (s) { this.redoS.push(this.snap()); this.restore(s); } }
  redo() { const s = this.redoS.pop(); if (s) { this.undoS.push(this.snap()); this.restore(s); } }

  /** Esegue una modifica annullabile. `merge` accorpa modifiche ravvicinate dello stesso campo. */
  private lastMerge = ''; private lastTime = 0;
  edit(fn: () => void, merge = '') {
    const now = Date.now();
    if (!merge || merge !== this.lastMerge || now - this.lastTime > 1200) { this.undoS.push(this.snap()); if (this.undoS.length > 200) this.undoS.shift(); }
    this.lastMerge = merge; this.lastTime = now;
    this.redoS = [];
    fn();
    this.prune();
    this.emit('doc');
  }

  private prune() {
    const before = this.doc.feats.length;
    let opened = false;
    this.doc.feats = this.doc.feats.filter((f) => { const e = this.get(f.ent); if (e && !isClosed(e)) opened = true; return e && isClosed(e); });
    if (opened && before !== this.doc.feats.length) this.note('Il contorno non è più chiuso: il suo volume è stato tolto.');
    this.keep();
  }

  // da usare dentro edit()
  add(e: NewEntity, feats: Feature[] = []): Entity {
    const n = { lay: this.doc.cur, ...e, id: this.doc.nextId++ } as Entity;
    this.doc.ents.push(n);
    for (const f of feats) this.doc.feats.push({ ...structuredClone(f), id: this.doc.nextId++, ent: n.id });
    return n;
  }
  put(e: Entity) { this.doc.ents = this.doc.ents.map((x) => (x.id === e.id ? e : x)); }
  remove(ids: Iterable<number>) { const s = new Set(ids); this.doc.ents = this.doc.ents.filter((e) => !s.has(e.id)); }

  select(all: Iterable<number>, mode: 'set' | 'toggle' | 'add' = 'set') {
    const ids = [...all].filter((i) => { const e = this.get(i); return e && usable(this.doc, e); });
    if (mode === 'set') this.sel = new Set(ids);
    else for (const i of ids) if (mode === 'toggle' && this.sel.has(i)) this.sel.delete(i); else this.sel.add(i);
    const f = this.doc.feats.filter((x) => this.sel.has(x.ent));
    this.feat = f.length === 1 ? f[0].id : null;
    this.emit('sel');
  }

  load(d: Doc) {
    for (const e of d.ents) e.lay ??= 0;
    this.doc = d; this.sel.clear(); this.feat = null; this.undoS = []; this.redoS = [];
    this.emit('doc'); this.emit('print');
    this.saved = true;
  }
  serialize() { return JSON.stringify({ app: 'visualizzatore-3d', version: 1, ...this.doc }, null, 1); }
  private autosave() { try { localStorage.setItem(KEY, this.serialize()); } catch { /* spazio pieno o archiviazione bloccata: resta il salvataggio su file */ } }
  resume(): boolean {
    try { const s = localStorage.getItem(KEY); if (!s) return false; const d = parseProject(s); if (!d.ents.length) return false; this.load(d); return true; } catch { return false; }
  }
}

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const pt = (p: any) => p && num(p.x) && num(p.y);
export const okEnt = (e: any): e is Entity => num(e?.id) && (
  (e.t === 'line' && pt(e.a) && pt(e.b)) || (e.t === 'poly' && Array.isArray(e.pts) && e.pts.length > 1 && e.pts.every(pt)) ||
  (e.t === 'circle' && pt(e.c) && e.r > 0) || (e.t === 'arc' && pt(e.c) && e.r > 0 && num(e.a0) && num(e.a1)) ||
  (e.t === 'ellipse' && pt(e.c) && e.rx > 0 && e.ry > 0 && num(e.rot) && (e.a0 === undefined || (num(e.a0) && num(e.a1)))) || (e.t === 'text' && pt(e.p) && e.h > 0 && num(e.rot) && typeof e.s === 'string') ||
  (e.t === 'dim' && pt(e.a) && pt(e.b) && num(e.off)) || (e.t === 'rdim' && pt(e.c) && e.r > 0 && num(e.ang)));

/** Legge un file di progetto scartando quello che non riconosce. */
export function parseProject(text: string): Doc {
  let j: any;
  try { j = JSON.parse(text); } catch { throw new Error('Il file non è un progetto valido.'); }
  if (j?.app !== 'visualizzatore-3d' || !Array.isArray(j.ents) || !Array.isArray(j.feats)) throw new Error('Il file non è un progetto di Visualizzatore 3D.');
  const ents: Entity[] = j.ents.filter(okEnt), ids = new Set(ents.map((e) => e.id));
  const feats = j.feats.filter((f: any) => num(f?.id) && ids.has(f.ent) && num(f.z) && num(f.h) && ['extrude', 'sphere', 'dome', 'revolve'].includes(f.kind) && ['add', 'cut'].includes(f.op))
    .map((f: any): Feature => ({ ...f, plane: f.plane === 'front' || f.plane === 'side' ? f.plane : undefined, name: typeof f.name === 'string' ? f.name.slice(0, 40) : undefined, through: !!f.through, top: num(f.top) ? f.top : 100, twist: num(f.twist) ? f.twist : 0, edge: f.edge && num(f.edge.size) ? f.edge : { type: 'none', size: 1, where: 'top' } }));
  const layers: Layer[] = (Array.isArray(j.layers) ? j.layers : []).filter((l: any, i: number, a: any[]) => Number.isInteger(l?.id) && l.id >= 0 && typeof l.name === 'string' && a.findIndex((x) => x?.id === l.id) === i)
    .map((l: any): Layer => ({ id: l.id, name: l.name.slice(0, 60), color: /^#[0-9a-f]{6}$/i.test(l.color) ? l.color : '#14181f', on: l.on !== false, lock: l.lock === true }));
  if (!layers.some((l) => l.id === 0)) layers.unshift(baseLayer());
  for (const e of ents) if (!layers.some((l) => l.id === e.lay)) e.lay = 0;
  const cur = layers.some((l) => l.id === j.cur && l.on && !l.lock) ? j.cur : (layers.find((l) => l.on && !l.lock) ?? Object.assign(layers[0], { on: true, lock: false })).id;
  const base = defaultPrint() as any, print: any = { ...base };
  for (const k of Object.keys(base)) if (typeof j.print?.[k] === typeof base[k] && (typeof base[k] !== 'number' || num(j.print[k]))) print[k] = j.print[k];
  const max = Math.max(0, ...ents.map((e) => e.id), ...feats.map((f: Feature) => f.id));
  return { name: typeof j.name === 'string' ? j.name.slice(0, 80) : 'Pezzo', nextId: max + 1, ents, feats, layers, cur, print };
}
