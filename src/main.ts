import wasm from 'manifold-3d/manifold.wasm';
import type { Entity, Feature, Layer, PrintSettings } from './types.ts';
import { Store, parseProject } from './store.ts';
import { CANCEL, Editor, it, parseNum } from './editor2d.ts';
import { COMMANDS, addVolumes, blankFeature, findCommand, maxTop, type Command } from './commands.ts';
import { addLayer, applyRect, asRect, bbox, isClosed, toPath, typeName, visible } from './entities.ts';
import { angle, dist, norm, polar, segLen, sub } from './geom.ts';
import { buildBody, loadKernel, toSTL, type Body } from './solid.ts';
import { slice } from './slicer.ts';
import { PATH_TYPES, hms, toGcode, type GcodeResult } from './gcode.ts';
import { TYPE_INFO, View3D, type ViewName } from './view3d.ts';
import { MATERIALS, PRINTERS, QUALITY, newDoc } from './presets.ts';
import { EXAMPLES } from './examples.ts';
import { UNITS, decodeDxf, extent, joinTouching, placeDxf, readDxf, writeDxf } from './dxf.ts';
import { fileBase, hosted, saveFiles, type OutFile } from './files.ts';
import { icon } from './icons.ts';
import { $, h, type Kid } from './dom.ts';
import { Ask } from './ask.ts';
import { isShot } from './attach.ts';
import { Bench, installable } from './bench.ts';

type Mode = 'ask' | 'draw' | 'solid' | 'print';

const st = new Store(), ed = new Editor($('cv') as unknown as HTMLCanvasElement, st), v3 = new View3D();
let mode: Mode = 'draw', body: Body | null = null, ready = false, result: GcodeResult | null = null, busy: { stop: boolean; f: number; msg: string } | null = null, sliceErr = '';
let running: Command | null = null, last: Command | null = null, more = false, adv = false, layOpen = false;

// ---------------------------------------------------------------- messaggi
let toastT = 0;
function say(msg: string, bad = false) {
  const t = $('toast'); t.textContent = msg; t.className = 'on' + (bad ? ' bad' : '');
  clearTimeout(toastT); toastT = setTimeout(() => (t.className = ''), Math.max(3200, msg.length * 65)) as unknown as number;
}
st.note = (m) => say(m, true);

// ---------------------------------------------------------------- comandi
async function run(c: Command) {
  if (mode !== 'draw') setMode('draw');
  if (running) { ed.cancel(); await Promise.resolve(); await new Promise((r) => setTimeout(r)); }
  running = last = c; paintRail();
  try { await c.run({ ed, st, say }); } catch (e) { if (e !== CANCEL) { console.error(e); say('Questo comando si è interrotto per un errore. Il disegno non è stato modificato.', true); } }
  if (running === c) running = null;
  paintRail(); prompt(); ed.draw();
}
/** Le istruzioni scritte per mouse e tastiera, dette per chi usa le dita. */
const tap = (s: string) => s.replace('poi premi Invio', 'poi Fatto').replace('Invio per finire', 'Fine per terminare').replace(/fai clic sul /i, 'tocca il ').replace('Fai clic su ', 'Tocca ').replace(/fai clic/i, 'tocca').replace('es. 60,40', 'es. 60×40');
function prompt() {
  const r = ed.req, cv = $('cv');
  $('prompt').textContent = r ? (bench.touch ? tap(r.prompt) : r.prompt) + (r.def !== undefined && !/^[A-Z]$/.test(r.def) ? ` <${r.def}>` : '') + (bench.touch ? '' : ':') : 'Scegli uno strumento o scrivi un comando:';
  $('keys').replaceChildren(...(r?.keys ?? []).map((k) => h('button', { type: 'button', onclick: () => { ed.submit(k.k); focusCmd(); } }, k.label)));
  ($('cmd') as HTMLInputElement).placeholder = r ? (r.kind === 'text' ? 'testo' : r.rel ? '60,40' : r.kind === 'value' || r.num ? 'mm' : r.kind === 'point' ? 'x,y' : '') : 'es. linea, cerchio, estrudi';
  cv.className = r?.kind === 'point' ? 'point' : r ? 'pick' : '';
  bench.ask();
}
const focusCmd = () => { if (mode === 'draw' && matchMedia('(pointer:fine)').matches) $('cmd').focus({ preventScroll: true }); };
ed.onReq = prompt;
ed.onCursor = (p) => { $('xy').textContent = `${it(p.x)}, ${it(p.y)}`; };
ed.onIdleEnter = () => { if (last) run(last); };

function enter() {
  const c = $('cmd') as HTMLInputElement, t = c.value; c.value = '';
  if (ed.req) { const e = ed.submit(t); if (e) say(e, true); return; }
  if (!t.trim()) { if (last) run(last); return; }
  const u = t.trim().toUpperCase();
  if (['ZE', 'Z', 'ZOOM'].includes(u)) { ed.fit(); return; }
  if (['U', 'ANNULLA', 'UNDO'].includes(u)) { st.undo(); return; }
  if (['LA', 'LAYER', 'LIVELLO', 'LIVELLI'].includes(u)) { layOpen = true; st.select([]); setTimeout(() => document.getElementById('f-lays')?.scrollIntoView({ block: 'nearest' }), 40); return; }
  const k = findCommand(t);
  if (k) run(k); else say(`«${t.trim()}» non è un comando. Prova linea, cerchio, rettangolo, estrudi…`, true);
}
$('cmd').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || (e.key === ' ' && ed.req?.kind !== 'text')) { e.preventDefault(); e.stopPropagation(); enter(); }
});
$('enter').onclick = () => { enter(); focusCmd(); };
$('esc').onclick = () => escape();
/** Annulla dentro un comando a passi torna indietro di un passo, senza uscirne. */
function undo() { if (ed.req?.keys?.some((k) => k.k === 'A')) { ed.submit('A'); return; } if (ed.req) ed.cancel(); st.undo(); }
ed.onUndo = undo; ed.onRedo = () => { if (!ed.req || ed.req.kind === 'stroke') st.redo(); };
ed.onStroke = () => { run(COMMANDS.find((c) => c.id === 'sketch')!); };
// aspetta che passi il messaggio sulla forma appena disegnata
ed.onPen = () => { bench.paint(); setTimeout(() => say('Penna riconosciuta: ora disegna solo la penna e le dita spostano il foglio. Per disegnare anche col dito riaccendi «Dita».'), 1800); };
function escape() { ($('cmd') as HTMLInputElement).value = ''; if (ed.req) ed.cancel(); else { st.select([]); ed.marks = []; ed.draw(); } }

const inField = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && t.id !== 'cmd'));
addEventListener('keydown', (e) => {
  if (($('dlg') as HTMLDialogElement).open) return;
  const m = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (m && k === 's') { e.preventDefault(); saveDialog(); return; }
  if (m && k === 'o') { e.preventDefault(); $('file').click(); return; }
  if (inField(e.target)) return;
  if (m && k === 'z') { e.preventDefault(); if (e.shiftKey) { if (ed.req) ed.cancel(); st.redo(); } else undo(); return; }
  if (m && k === 'y') { e.preventDefault(); st.redo(); return; }
  if (mode !== 'draw') { if (e.key === 'Delete' && st.feat !== null) dropFeat(st.feat); return; }
  const cmd = $('cmd') as HTMLInputElement;
  if (m && k === 'a' && !cmd.value) { e.preventDefault(); st.select(st.doc.ents.map((x) => x.id)); return; }
  if (e.key === 'Escape') { escape(); return; }
  if (e.key === 'F3') { e.preventDefault(); toggle('snapOn'); return; }
  if (e.key === 'F8') { e.preventDefault(); toggle('ortho'); return; }
  if (e.key === 'F9') { e.preventDefault(); toggle('gridOn'); return; }
  if ((e.key === 'Delete' || (e.key === 'Backspace' && !cmd.value && e.target !== cmd)) && !ed.req) { if (st.sel.size && !cmd.value) { const s = [...st.sel]; st.edit(() => st.remove(s)); } return; }
  if (!m && !e.altKey && e.target !== cmd && !(e.target instanceof HTMLButtonElement && (e.key === ' ' || e.key === 'Enter'))) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); enter(); } else if (e.key.length === 1) cmd.focus();
  }
});
function toggle(k: 'snapOn' | 'ortho' | 'gridOn') { ed[k] = !ed[k]; status(); ed.draw(); }
function status() { for (const [id, k] of [['tsnap', 'snapOn'], ['tortho', 'ortho'], ['tgrid', 'gridOn']] as const) $(id).setAttribute('aria-pressed', String(ed[k])); }
$('tsnap').onclick = () => toggle('snapOn'); $('tortho').onclick = () => toggle('ortho'); $('tgrid').onclick = () => toggle('gridOn');
$('tfinger').onclick = () => { ed.finger = !ed.finger; bench.paint(); say(ed.finger ? 'Le dita disegnano. Per spostare il foglio usane due.' : 'Le dita spostano il foglio. Disegna solo la penna.'); };
$('step').onchange = () => { ed.gridStep = +($('step') as HTMLSelectElement).value; ed.draw(); };

const GROUPS = [['draw', 'Disegna'], ['solid', 'Volume'], ['edit', 'Modifica'], ['dim', 'Quote']] as const;
$('rail').append(...GROUPS.flatMap(([g, name]) => [h('h2', {}, name), ...COMMANDS.filter((c) => c.group === g).map((c) => {
  const b = h('button', { type: 'button', class: g, 'data-cmd': c.id, title: `${c.tip}. Comando: ${c.alias[0]}`, onclick: () => { run(c); focusCmd(); } });
  b.innerHTML = icon(c.id); b.append(c.name); return b;
})]));
function paintRail() { for (const b of $('rail').querySelectorAll('button')) b.setAttribute('aria-pressed', String(running?.id === b.dataset.cmd)); }

// ---------------------------------------------------------------- campi
interface NumOpt { unit?: string; min?: number; max?: number; step?: number; wide?: boolean; d?: number }
function num(key: string, label: string, val: number, set: (n: number) => void, o: NumOpt = {}) {
  const i = h('input', { type: 'text', inputmode: 'decimal', id: 'f-' + key, value: it(val, o.d ?? 3), autocomplete: 'off' });
  const put = (n: number) => { const c = Math.min(o.max ?? 1e6, Math.max(o.min ?? -1e6, n)); i.value = it(c, o.d ?? 3); if (c !== val) set(c); };
  i.onchange = () => { const n = parseNum(i.value); if (n === null) { i.value = it(val, o.d ?? 3); say('Serve un numero.', true); } else put(n); };
  i.onkeydown = (e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const n = parseNum(i.value); if (n !== null) put(+(n + (e.key === 'ArrowUp' ? 1 : -1) * (o.step ?? 1)).toFixed(4)); } };
  i.onfocus = () => i.select();
  return h('label', { class: 'f' + (o.wide ? ' wide' : '') }, h('span', {}, label), h('span', { class: 'u' }, i, h('i', {}, o.unit ?? 'mm')));
}
const sel = (key: string, label: string, val: string, opts: [string, string][], set: (s: string) => void, wide = true) => {
  const s = h('select', { id: 'f-' + key, onchange: () => set(s.value) }, ...opts.map(([v, n]) => h('option', { value: v, selected: v === val }, n)));
  return h('label', { class: 'f' + (wide ? ' wide' : '') }, h('span', {}, label), s);
};
const seg = (opts: [string, string][], val: string, set: (s: string) => void) => h('div', { class: 'seg wide' }, ...opts.map(([v, n]) => h('button', { type: 'button', id: 'f-seg-' + v, 'aria-pressed': String(v === val), onclick: () => v !== val && set(v) }, n)));
const chk = (key: string, label: string, val: boolean, set: (b: boolean) => void) => { const i = h('input', { type: 'checkbox', id: 'f-' + key, checked: val, onchange: () => set(i.checked) }); return h('label', { class: 'chk wide' }, i, label); };

// ---------------------------------------------------------------- pannello: proprietà e volumi
const putEnt = (e: Entity, key: string) => st.edit(() => st.put(e), key + e.id);
const deg = (a: number) => +((norm(a) * 180) / Math.PI).toFixed(4), rad = (d: number) => norm((d * Math.PI) / 180);

function entityFields(e: Entity): HTMLElement[] {
  const P = { min: 0.01 };
  switch (e.t) {
    case 'circle': return [num('dia', 'Diametro', e.r * 2, (n) => putEnt({ ...e, r: n / 2 }, 'r'), P), num('r', 'Raggio', e.r, (n) => putEnt({ ...e, r: n }, 'r'), P), num('cx', 'Centro X', e.c.x, (n) => putEnt({ ...e, c: { x: n, y: e.c.y } }, 'cx')), num('cy', 'Centro Y', e.c.y, (n) => putEnt({ ...e, c: { x: e.c.x, y: n } }, 'cy'))];
    case 'arc': return [num('r', 'Raggio', e.r, (n) => putEnt({ ...e, r: n }, 'r'), P), num('cx', 'Centro X', e.c.x, (n) => putEnt({ ...e, c: { x: n, y: e.c.y } }, 'cx')), num('cy', 'Centro Y', e.c.y, (n) => putEnt({ ...e, c: { x: e.c.x, y: n } }, 'cy')), num('a0', 'Da angolo', deg(e.a0), (n) => putEnt({ ...e, a0: rad(n) }, 'a0'), { unit: '°' }), num('a1', 'A angolo', deg(e.a1), (n) => putEnt({ ...e, a1: rad(n) }, 'a1'), { unit: '°' })];
    case 'line': {
      const L = dist(e.a, e.b), A = angle(sub(e.b, e.a));
      return [num('x0', 'Inizio X', e.a.x, (n) => putEnt({ ...e, a: { x: n, y: e.a.y } }, 'x0')), num('y0', 'Inizio Y', e.a.y, (n) => putEnt({ ...e, a: { x: e.a.x, y: n } }, 'y0')), num('x1', 'Fine X', e.b.x, (n) => putEnt({ ...e, b: { x: n, y: e.b.y } }, 'x1')), num('y1', 'Fine Y', e.b.y, (n) => putEnt({ ...e, b: { x: e.b.x, y: n } }, 'y1')),
        num('len', 'Lunghezza', L, (n) => putEnt({ ...e, b: polar(e.a, n, A) }, 'len'), P), num('ang', 'Angolo', deg(A), (n) => putEnt({ ...e, b: polar(e.a, L, rad(n)) }, 'ang'), { unit: '°' })];
    }
    case 'ellipse': return [num('rx', 'Semiasse 1', e.rx, (n) => putEnt({ ...e, rx: n }, 'rx'), P), num('ry', 'Semiasse 2', e.ry, (n) => putEnt({ ...e, ry: n }, 'ry'), P), num('cx', 'Centro X', e.c.x, (n) => putEnt({ ...e, c: { x: n, y: e.c.y } }, 'cx')), num('cy', 'Centro Y', e.c.y, (n) => putEnt({ ...e, c: { x: e.c.x, y: n } }, 'cy')), num('rot', 'Rotazione', deg(e.rot), (n) => putEnt({ ...e, rot: rad(n) }, 'rot'), { unit: '°' })];
    case 'text': {
      const i = h('input', { type: 'text', id: 'f-txt', value: e.s, maxlength: '60', onchange: () => { if (i.value.trim()) putEnt({ ...e, s: i.value }, 'txt'); else i.value = e.s; } });
      return [h('label', { class: 'f wide' }, h('span', {}, 'Testo'), i), num('th', 'Altezza lettere', e.h, (n) => putEnt({ ...e, h: n }, 'th'), { min: 0.5 }), num('rot', 'Rotazione', deg(e.rot), (n) => putEnt({ ...e, rot: rad(n) }, 'rot'), { unit: '°' }), num('px', 'Posizione X', e.p.x, (n) => putEnt({ ...e, p: { x: n, y: e.p.y } }, 'px')), num('py', 'Posizione Y', e.p.y, (n) => putEnt({ ...e, p: { x: e.p.x, y: n } }, 'py'))];
    }
    case 'poly': {
      const r = asRect(e), b = bbox(e);
      if (r) { const set = (w: number, hh: number, x = r.x0, y = r.y0) => putEnt(applyRect(e, x, y, w, hh), 'rect'), w = r.x1 - r.x0, H = r.y1 - r.y0; return [num('w', 'Larghezza', w, (n) => set(n, H), P), num('h', 'Altezza', H, (n) => set(w, n), P), num('rx0', 'Angolo X', r.x0, (n) => set(w, H, n)), num('ry0', 'Angolo Y', r.y0, (n) => set(w, H, r.x0, n))]; }
      const len = toPath(e)!.segs.reduce((s, x) => s + segLen(x), 0);
      return [h('dl', { class: 'wide' }, h('dt', {}, 'Ingombro'), h('dd', {}, `${it(b.x1 - b.x0)} × ${it(b.y1 - b.y0)} mm`), h('dt', {}, 'Lunghezza'), h('dd', {}, `${it(len)} mm`), h('dt', {}, 'Contorno'), h('dd', {}, e.closed ? 'chiuso' : 'aperto')), ...(e.closed ? [] : [h('button', { type: 'button', class: 'wide', onclick: () => st.edit(() => st.put({ ...e, closed: true })) }, 'Chiudi il contorno')])];
    }
    default: return [];
  }
}

const editFeat = (f: Feature, p: Partial<Feature>, key = '') => st.edit(() => { st.doc.feats = st.doc.feats.map((x) => (x.id === f.id ? { ...x, ...p } : x)); }, key && key + f.id);
const dropFeat = (id: number) => st.edit(() => { st.doc.feats = st.doc.feats.filter((x) => x.id !== id); });
const featName = (f: Feature) => { if (f.name) return f.name; const e = st.get(f.ent)!, n = e.t === 'text' ? `Testo «${e.s.slice(0, 14)}»` : typeName(e); return f.op === 'cut' ? `Foro, ${n.toLowerCase()}` : n; };
const featInfo = (f: Feature) => {
  const e = st.get(f.ent)!;
  if (!visible(st.doc, e)) return 'livello nascosto, escluso dal pezzo';
  if (f.kind === 'sphere' || f.kind === 'dome') return `${f.kind === 'dome' ? 'cupola' : 'sfera'} Ø ${it(e.t === 'circle' ? e.r * 2 : 0)} da quota ${it(f.z)}`;
  if (f.kind === 'revolve') return `rivoluzione da quota ${it(f.z)}`;
  const ax = f.plane === 'front' ? 'Y ' : f.plane === 'side' ? 'X ' : '', from = f.plane === 'front' ? ', di fronte' : f.plane === 'side' ? ', di lato' : '';
  return (f.op === 'cut' && f.through ? 'passante' : `da ${ax}${it(f.z)} a ${it(f.z + f.h)} mm`) + from;
};

function featEditor(f: Feature): HTMLElement {
  const e = st.get(f.ent)!, set = (p: Partial<Feature>, k = '') => editFeat(f, p, k), ext = f.kind === 'extrude', ex = f.edge;
  const kinds: [string, string][] = [['extrude', 'Estrusione'], ...(e.t === 'circle' ? [['dome', 'Cupola'], ['sphere', 'Sfera']] as [string, string][] : []), ...(f.axis ? [['revolve', 'Rivoluzione']] as [string, string][] : [])];
  const thr = f.op === 'cut' && f.through && ext;
  const opt = h('details', { open: more, class: 'wide', ontoggle: () => (more = opt.open) }, h('summary', {}, 'Altre forme'), h('div', { class: 'grid2' },
    sel('plane', 'Direzione', f.plane ?? '', [['', 'Dall\'alto'], ['front', 'Di fronte'], ['side', 'Di lato']], (s) => set({ plane: (s || undefined) as Feature['plane'] })),
    sel('edge', 'Bordo', ex.type, [['none', 'Netto'], ['chamfer', 'Smussato'], ['round', 'Arrotondato']], (s) => set({ edge: { ...ex, type: s as any } })),
    ...(ex.type !== 'none' ? [num('es', 'Misura del bordo', ex.size, (n) => set({ edge: { ...ex, size: n } }, 'es'), { min: 0.1, step: 0.5 }), sel('ew', 'Dove', ex.where, f.plane ? [['top', 'Alla fine'], ['bottom', 'All\'inizio'], ['both', 'Da entrambi i lati']] : [['top', 'Sopra'], ['bottom', 'Sotto'], ['both', 'Sopra e sotto']], (s) => set({ edge: { ...ex, where: s as any } }), false)] : []),
    num('top', f.plane ? 'Larghezza alla fine' : 'Larghezza in cima', f.top, (n) => set({ top: n }, 'top'), { unit: '%', min: 0, max: 400, step: 5 }), num('tw', 'Torsione', f.twist, (n) => set({ twist: n }, 'tw'), { unit: '°', min: -1440, max: 1440, step: 15 }),
    ex.type !== 'none' && (f.top !== 100 || f.twist) ? h('p', { class: 'muted wide' }, 'Il bordo lavorato vale solo con pareti dritte: larghezza 100% e torsione 0°.') : null));
  return h('div', { class: 'grid2' },
    seg([['add', 'Pieno'], ['cut', 'Foro']], f.op, (s) => set({ op: s as Feature['op'] })),
    kinds.length > 1 ? sel('kind', 'Forma', f.kind, kinds, (s) => set({ kind: s as Feature['kind'] })) : null,
    f.op === 'cut' && ext ? chk('thr', 'Passante: attraversa tutto il pezzo', f.through, (b) => set({ through: b })) : null,
    ext && !thr ? num('h', f.op === 'cut' ? 'Profondità' : f.plane ? 'Spessore' : 'Altezza', f.h, (n) => set({ h: n }, 'h'), { min: 0.05 }) : null,
    thr ? null : num('z', f.plane ? `Parte da ${f.plane === 'front' ? 'Y' : 'X'}` : 'Parte da quota', f.z, (n) => set({ z: n }, 'z')),
    ext ? opt : null,
    h('button', { type: 'button', class: 'wide', onclick: () => dropFeat(f.id) }, 'Togli il volume, tieni il disegno'));
}

function volumes(): HTMLElement {
  const fs = st.doc.feats, swap = (i: number, j: number) => st.edit(() => { const a = st.doc.feats; [a[i], a[j]] = [a[j], a[i]]; });
  return h('section', {}, h('h2', {}, 'Volumi'), fs.length ? h('ul', { class: 'vols' }, ...fs.map((f, i) => {
    const err = body?.errors.find((x) => x.feat === f.id);
    const mv = (k: 'up' | 'down', j: number, t: string) => h('button', { type: 'button', class: 'ico', title: t, 'aria-label': `${t}: ${featName(f)}`, disabled: j < 0 || j >= fs.length, svg: icon(k, 17), onclick: () => swap(i, j) });
    return h('li', { class: st.feat === f.id ? 'on' : '' }, h('span', { class: 'sw' + (f.op === 'cut' ? ' cut' : ''), c: st.doc.print.color }), h('button', { type: 'button', class: 'pickv', id: 'f-v' + f.id, onclick: () => pickFeat(f.id) }, featName(f), h('small', {}, featInfo(f))), mv('up', i - 1, 'Applica prima'), mv('down', i + 1, 'Applica dopo'), err ? h('span', { class: 'bad' }, err.msg) : null);
  })) : h('p', { class: 'muted' }, 'Nessun volume. Seleziona un contorno chiuso e dagli un\'altezza.'), fs.length > 1 ? h('p', { class: 'muted' }, 'I volumi si applicano dall\'alto in basso: un foro scava solo ciò che lo precede.') : null);
}
function pickFeat(id: number | null) { const f = st.doc.feats.find((x) => x.id === id); st.select(f ? [f.ent] : []); st.feat = f?.id ?? null; st.emit('sel'); }

/** Modifica annullabile di un livello; quello attivo resta sempre visibile e modificabile. */
const editLayer = (id: number, p: Partial<Layer>, key = '') => st.edit(() => { st.doc.layers = st.doc.layers.map((l) => (l.id === id ? { ...l, ...p } : l)); }, key && key + id);
function layersPanel(): HTMLElement {
  const d = st.doc, used = new Set(d.ents.map((e) => e.lay ?? 0));
  const rows = d.layers.map((l) => {
    const act = l.id === d.cur, ico = (k: string, t: string, on: boolean, dis: boolean, go: () => void) => h('button', { type: 'button', class: 'ico', id: `f-l${k}${l.id}`, title: dis ? 'Il livello attivo resta visibile e modificabile' : t, 'aria-label': `${t}: ${l.name}`, 'aria-pressed': String(on), disabled: dis, svg: icon(k === 'eye' ? (l.on ? 'eye' : 'eyeoff') : l.lock ? 'lock' : 'unlock', 18), onclick: go });
    const name = h('input', { type: 'text', id: 'f-ln' + l.id, value: l.name, maxlength: '60', 'aria-label': 'Nome del livello', autocomplete: 'off', onchange: () => {
      const n = name.value.trim();
      if (!n || d.layers.some((x) => x.id !== l.id && x.name.toLowerCase() === n.toLowerCase())) { name.value = l.name; if (n) say(`Esiste già un livello «${n}».`, true); } else if (n !== l.name) editLayer(l.id, { name: n });
    } });
    return h('li', { class: act ? 'on' : '' },
      h('input', { type: 'radio', name: 'lay', id: 'f-la' + l.id, checked: act, title: 'Livello attivo: riceve gli oggetti nuovi', 'aria-label': 'Rendi attivo ' + l.name, onchange: () => st.edit(() => { st.doc.cur = l.id; st.doc.layers = st.doc.layers.map((x) => (x.id === l.id ? { ...x, on: true, lock: false } : x)); }) }),
      h('input', { type: 'color', id: 'f-lc' + l.id, value: l.color, title: 'Colore delle linee', 'aria-label': 'Colore di ' + l.name, onchange: (e: Event) => editLayer(l.id, { color: (e.target as HTMLInputElement).value }) }), name,
      ico('eye', l.on ? 'Nascondi' : 'Mostra', l.on, act, () => editLayer(l.id, { on: !l.on })), ico('lock', l.lock ? 'Sblocca' : 'Blocca', l.lock, act, () => editLayer(l.id, { lock: !l.lock })),
      h('button', { type: 'button', class: 'ico', title: act || used.has(l.id) || !l.id ? 'Si possono eliminare solo i livelli vuoti e non attivi' : 'Elimina il livello', 'aria-label': 'Elimina il livello ' + l.name, disabled: act || used.has(l.id) || !l.id, svg: icon('del', 16), onclick: () => st.edit(() => { st.doc.layers = st.doc.layers.filter((x) => x.id !== l.id); }) }));
  });
  const cur = d.layers.find((l) => l.id === d.cur)!, COL = ['#c21a25', '#0a7a45', '#8a3fc0', '#c25a00', '#00738a', '#7a5b1e'];
  const det = h('details', { id: 'f-lays', class: 'lays', open: layOpen, ontoggle: () => (layOpen = det.open) }, h('summary', {}, 'Livelli', h('small', {}, `attivo: ${cur.name}`)), h('ul', {}, ...rows),
    h('button', { type: 'button', id: 'f-lnew', onclick: () => { let i = d.layers.length; while (d.layers.some((l) => l.name === `Livello ${i}`)) i++; st.edit(() => { st.doc.cur = addLayer(st.doc, `Livello ${i}`, COL[(i - 1) % COL.length]).id; }); setTimeout(() => ($('f-ln' + st.doc.cur) as HTMLInputElement | null)?.select(), 30); } }, 'Nuovo livello'),
    h('p', { class: 'muted' }, 'Un livello nascosto non si vede, e i suoi volumi non entrano nel pezzo da stampare.'));
  return h('section', {}, det);
}

function drawPanel(): Kid[] {
  const s = st.selected();
  if (!st.doc.ents.length) return [h('section', {}, h('h2', {}, 'Dal foglio al pezzo'), h('ol', { class: 'steps' }, h('li', {}, 'Disegna un contorno chiuso sul piatto bianco, per esempio con Rettangolo.'), h('li', {}, 'Selezionalo e dagli un\'altezza con Estrudi. Con Foro lo scavi.'), h('li', {}, 'Premi «Salva e crea il codice»: ottieni il progetto e il G-code per la stampante.'))),
    h('section', {}, h('h2', {}, 'Oppure parti da un esempio'), h('div', { class: 'exs' }, ...EXAMPLES.map((x) => h('button', { type: 'button', onclick: () => loadExample(x.id) }, x.name, h('small', {}, x.tip))), h('button', { type: 'button', onclick: () => setMode('ask') }, 'Descrivilo a parole', h('small', {}, 'Oppure manda una foto o un PDF e lo costruisce Claude')), h('button', { type: 'button', onclick: () => $('file').click() }, 'Un tuo disegno', h('small', {}, 'File DXF di AutoCAD e altri CAD, o progetto .v3d')))), layersPanel()];
  if (!s.length) return [volumes(), h('p', { class: 'muted' }, `${bench.touch ? 'Tocca' : 'Fai clic su'} un oggetto per vederne le misure e modificarle.`), layersPanel()];
  const out: Kid[] = [], one = s.length === 1 ? s[0] : null, closed = s.filter(isClosed);
  out.push(h('section', {}, h('h2', {}, one ? typeName(one) : `${s.length} oggetti selezionati`), h('div', { class: 'grid2' }, ...(one ? entityFields(one) : []), st.doc.layers.length > 1 ? layerSelect(s) : null)));
  const f = one && st.featsOf(one.id)[0];
  if (f) out.push(h('section', {}, h('h2', {}, 'Volume'), featEditor(f)));
  else if (closed.length) {
    const hh = num('newh', 'Altezza', newH, (n) => (newH = n), { min: 0.05 }), can = st.doc.feats.some((x) => x.op === 'add');
    const go = (fn: (ids: number[]) => void) => { const n = parseNum((hh.querySelector('input') as HTMLInputElement).value); if (n && n > 0) newH = n; const ids = closed.map((e) => e.id); st.edit(() => { st.doc.feats = st.doc.feats.filter((x) => !ids.includes(x.ent)); fn(ids); }); st.select(ids); };
    out.push(h('section', {}, h('h2', {}, 'Dai un volume'), h('div', { class: 'grid2' }, hh, h('span'), h('button', { type: 'button', class: 'go', id: 'f-ext', onclick: () => go((ids) => { addVolumes(st, ids, newH); }) }, 'Estrudi'),
      h('button', { type: 'button', id: 'f-hole', disabled: !can, title: can ? 'Scava questo contorno in tutto il pezzo' : 'Prima estrudi un pezzo pieno', onclick: () => go((ids) => { for (const i of ids) st.doc.feats.push({ ...blankFeature(i, 'cut', +Math.max(1, maxTop(st, [i])).toFixed(3)), id: st.doc.nextId++, through: true }); }) }, 'Foro passante'))));
  } else if (s.some((e) => e.t === 'line' || e.t === 'arc' || e.t === 'poly')) out.push(h('section', {}, h('p', { class: 'muted' }, 'Per estrudere serve un contorno chiuso. Se queste linee si toccano, uniscile.'), h('button', { type: 'button', onclick: () => run(COMMANDS.find((c) => c.id === 'join')!) }, 'Unisci in un contorno')));
  return out;
}
let newH = 10;
const layerSelect = (s: Entity[]) => {
  const ls = new Set(s.map((e) => e.lay ?? 0)), val = ls.size === 1 ? String([...ls][0]) : '';
  return sel('lay', 'Livello', val, [...(val ? [] : [['', 'Livelli diversi'] as [string, string]]), ...st.doc.layers.map((l): [string, string] => [String(l.id), l.name + (l.on ? '' : ' (nascosto)')])], (x) => { if (x) st.edit(() => { const ids = new Set(s.map((e) => e.id)); st.doc.ents = st.doc.ents.map((e) => (ids.has(e.id) ? { ...e, lay: +x } : e)); }); });
};

function summary(): HTMLElement {
  const b = body && body.volume > 0 ? body : null, s = b ? [0, 1, 2].map((i) => b.box.max[i] - b.box.min[i]) : null;
  return h('section', {}, h('h2', {}, 'Pezzo'), b && s ? h('dl', {}, h('dt', {}, 'Ingombro'), h('dd', {}, s.map((x) => it(x, 1)).join(' × ') + ' mm'), h('dt', {}, 'Volume'), h('dd', {}, it(b.volume / 1000, 2) + ' cm³'), h('dt', {}, 'Parti separate'), h('dd', {}, String(b.parts))) : h('p', { class: 'muted' }, 'Non c\'è ancora nessun volume. Torna a Disegna ed estrudi un contorno.'));
}
const swatches = () => h('div', { class: 'cols', role: 'group', 'aria-label': 'Colore del filamento' }, ...[['#f2b705', 'Giallo'], ['#e2571e', 'Arancio'], ['#c62a3a', 'Rosso'], ['#3b6fe0', 'Blu'], ['#2e9a62', 'Verde'], ['#f1f1ee', 'Bianco'], ['#9aa3af', 'Grigio'], ['#3a4049', 'Nero']].map(([c, n]) => h('button', { type: 'button', c, title: n, 'aria-label': n, 'aria-pressed': String(st.doc.print.color === c), onclick: () => { st.doc.print.color = c; st.emit('sel'); paintBody(); } })));
function solidPanel(): Kid[] {
  const f = st.doc.feats.find((x) => x.id === st.feat);
  return [summary(), volumes(), f ? h('section', {}, h('h2', {}, featName(f)), featEditor(f)) : st.doc.feats.length ? h('p', { class: 'muted' }, `${bench.touch ? 'Tocca' : 'Fai clic su'} una faccia del pezzo per modificarne il volume.`) : null,
    h('section', {}, h('h2', {}, 'Colore del filamento'), swatches()),
    body && body.volume > 0 ? h('section', {}, h('h2', {}, 'Altri programmi'), h('p', { class: 'muted' }, 'Il file STL si apre in Cura, PrusaSlicer, Bambu Studio e negli altri slicer.'), h('button', { type: 'button', onclick: saveStl }, 'Scarica STL')) : null];
}

// ---------------------------------------------------------------- pannello: stampa
const setPrint = (p: Partial<PrintSettings>) => { Object.assign(st.doc.print, p); st.emit('print'); };
function printPanel(): Kid[] {
  const p = st.doc.print, N = (k: keyof PrintSettings, label: string, o: NumOpt = {}) => num(k, label, p[k] as number, (n) => setPrint({ [k]: n, ...(/^bed|nozzle|filamentD|retract/.test(k) ? { printer: 'custom' } : {}) }), o);
  const q = Object.entries(QUALITY).find(([, x]) => x.layerH === p.layerH && x.firstLayerH === p.firstLayerH)?.[0] ?? 'custom';
  const inf = h('input', { type: 'range', min: '0', max: '100', step: '5', id: 'f-inf', value: String(p.infill), oninput: () => (out.textContent = inf.value + '%'), onchange: () => setPrint({ infill: +inf.value }) }), out = h('output', {}, p.infill + '%');
  const code = (k: 'startCode' | 'endCode', label: string) => { const t = h('textarea', { id: 'f-' + k, spellcheck: false, onchange: () => setPrint({ [k]: t.value }) }); t.value = p[k]; return h('label', { class: 'f wide' }, h('span', {}, label), t); };
  const det = h('details', { open: adv, ontoggle: () => (adv = det.open) }, h('summary', {}, 'Impostazioni avanzate'), h('div', { class: 'grid2' },
    N('bedX', 'Piatto, larghezza', { min: 20 }), N('bedY', 'Piatto, profondità', { min: 20 }), N('bedZ', 'Altezza massima', { min: 20 }), N('nozzle', 'Ugello', { min: 0.1, max: 2, step: 0.1 }),
    chk('oc', 'Origine al centro del piatto (stampanti delta)', p.originCenter, (b) => setPrint({ originCenter: b, printer: 'custom' })), chk('ce', 'Centra il pezzo sul piatto', p.center, (b) => setPrint({ center: b })),
    N('tempNozzle', 'Temperatura ugello', { unit: '°C', min: 150, max: 320, step: 5 }), N('tempBed', 'Temperatura piatto', { unit: '°C', min: 0, max: 130, step: 5 }), N('fan', 'Ventola', { unit: '%', min: 0, max: 100, step: 10 }), N('flow', 'Flusso', { unit: '%', min: 50, max: 150 }),
    N('layerH', 'Altezza strato', { min: 0.04, max: 1, step: 0.02 }), N('firstLayerH', 'Primo strato', { min: 0.08, max: 1, step: 0.02 }), N('lineW', 'Larghezza linea', { min: 0.15, max: 2, step: 0.05 }), N('filamentD', 'Filamento', { min: 1, max: 3.2 }),
    N('walls', 'Pareti', { unit: 'n.', min: 1, max: 12, d: 0 }), N('topLayers', 'Strati pieni sopra', { unit: 'n.', min: 0, max: 30, d: 0 }), N('bottomLayers', 'Strati pieni sotto', { unit: 'n.', min: 0, max: 30, d: 0 }),
    sel('pattern', 'Trama interna', p.pattern, [['grid', 'Griglia'], ['lines', 'Linee'], ['triangles', 'Triangoli']], (s) => setPrint({ pattern: s as any }), false),
    N('speedPrint', 'Velocità interna', { unit: 'mm/s', min: 5, max: 500, step: 5 }), N('speedOuter', 'Parete esterna', { unit: 'mm/s', min: 5, max: 300, step: 5 }), N('speedFirst', 'Primo strato', { unit: 'mm/s', min: 5, max: 200, step: 5 }), N('speedTravel', 'Spostamenti', { unit: 'mm/s', min: 20, max: 700, step: 10 }),
    N('retract', 'Ritrazione', { min: 0, max: 12, step: 0.1 }), N('retractSpeed', 'Vel. ritrazione', { unit: 'mm/s', min: 5, max: 120, step: 5 }), N('zhop', 'Sollevamento Z', { min: 0, max: 5, step: 0.1 }), N('minLayerTime', 'Tempo min. strato', { unit: 's', min: 0, max: 60 }),
    N('supportAngle', 'Supporti oltre', { unit: '°', min: 20, max: 80, step: 5 }), N('brimW', 'Larghezza brim', { min: 1, max: 30 }), N('priceKg', 'Prezzo filamento', { unit: '€/kg', min: 0 }), N('accel', 'Accelerazione', { unit: '', min: 50, max: 30000, step: 100 }),
    code('startCode', 'G-code di avvio'), code('endCode', 'G-code finale')));
  const res: Kid[] = [];
  if (busy) { const i = h('i'); i.style.width = busy.f * 100 + '%'; i.id = 'barf'; res.push(h('section', {}, h('h2', { id: 'bmsg' }, busy.msg), h('div', { class: 'bar' }, i), h('button', { type: 'button', onclick: () => busy && (busy.stop = true) }, 'Interrompi'))); } else {
    if (sliceErr) res.push(h('p', { class: 'err' }, sliceErr));
    if (result) {
      const r = result, tot = r.time || 1;
      res.push(h('section', {}, h('p', { class: 'time' }, hms(r.time)), ...r.warnings.map((w) => h('p', { class: 'warn' }, w)),
        h('dl', {}, h('dt', {}, 'Filamento'), h('dd', {}, `${it(r.filament / 1000, 2)} m, ${it(r.weight, 1)} g`), h('dt', {}, 'Costo indicativo'), h('dd', {}, r.cost.toFixed(2).replace('.', ',') + ' €'), h('dt', {}, 'Strati'), h('dd', {}, String(r.layers)), h('dt', {}, 'Ingombro'), h('dd', {}, r.size.map((x) => it(x, 1)).join(' × ') + ' mm'))),
        h('section', {}, h('h2', {}, 'Percorso dell\'ugello'), h('ul', { class: 'leg' }, ...PATH_TYPES.filter((t) => r.typeTime[t] > 0).map((t) => h('li', {}, h('b', { c: TYPE_INFO[t].color }), TYPE_INFO[t].name, h('span', {}, Math.max(1, Math.round((r.typeTime[t] / tot) * 100)) + '%'))))),
        h('section', {}, h('h2', {}, 'Codice per la stampante'), h('pre', { class: 'code', tabindex: '0' }, codeHead(r.text)), h('div', { class: 'row' }, h('button', { type: 'button', class: 'go', onclick: () => doSave({ gcode: true }) }, 'Scarica G-code'), h('button', { type: 'button', onclick: copyCode }, 'Copia'))));
    } else res.push(h('button', { type: 'button', class: 'go', id: 'f-gen', onclick: () => makeCode(), disabled: !ready }, 'Genera il codice'));
  }
  return [h('section', {}, h('h2', {}, 'Stampa'), h('div', { class: 'grid2' },
    sel('printer', 'Stampante', p.printer, [...Object.entries(PRINTERS).map(([k, x]): [string, string] => [k, x.name]), ['custom', 'Personalizzata']], (s) => setPrint({ printer: s, ...(PRINTERS[s]?.m ?? {}) })),
    sel('material', 'Materiale', p.material, Object.entries(MATERIALS).map(([k, x]) => [k, x.name]), (s) => setPrint({ material: s, ...MATERIALS[s].m })),
    sel('quality', 'Qualità', q, [...Object.entries(QUALITY).map(([k, x]): [string, string] => [k, x.name]), ...(q === 'custom' ? [['custom', `Personalizzata, ${it(p.layerH)} mm`] as [string, string]] : [])], (s) => QUALITY[s] && setPrint({ layerH: QUALITY[s].layerH, firstLayerH: QUALITY[s].firstLayerH })),
    h('div', { class: 'f wide' }, h('span', { class: 'row' }, h('label', { for: 'f-inf' }, 'Riempimento interno'), out), inf),
    sel('adhesion', 'Adesione al piatto', p.adhesion, [['skirt', 'Giro di prova attorno (skirt)'], ['brim', 'Bordo attaccato (brim)'], ['none', 'Nessuna']], (s) => setPrint({ adhesion: s as any })),
    chk('sup', 'Supporti sotto gli sbalzi', p.supports, (b) => setPrint({ supports: b }))), det), ...res];
}
const codeHead = (t: string) => { let i = 0; for (let n = 0; n < 400 && i >= 0; n++) i = t.indexOf('\n', i + 1); return i < 0 ? t : t.slice(0, i) + '\n; … il resto è nel file scaricato'; };
async function copyCode() { if (!result) return; try { await navigator.clipboard.writeText(result.text); say('Codice copiato.'); } catch { say('Il browser ha bloccato la copia: scarica il file.', true); } }

// ---------------------------------------------------------------- aggiornamento
let queued = false;
function refresh() {
  if (queued) return; queued = true;
  // rimandato di un giro: così Tab arriva al campo successivo prima che il pannello si ricostruisca
  setTimeout(() => {
    queued = false;
    const p = $('panel'), a = document.activeElement as HTMLInputElement | null, id = a && p.contains(a) ? a.id : '', top = p.scrollTop;
    p.replaceChildren(...(mode === 'ask' ? ask.panel() : mode === 'draw' ? drawPanel() : mode === 'solid' ? solidPanel() : printPanel()).filter((x): x is HTMLElement => !!x));
    p.scrollTop = top;
    if (id) { const n = document.getElementById(id) as HTMLInputElement | null; n?.focus({ preventScroll: true }); }
    bench.paint();
    if (mode === 'ask') { const no = !body || body.volume <= 0; ask.paint(); $('drop').hidden = ask.working || !no; $('views').hidden = !v3.ok || (no && !ask.working); }
    ($('undo') as HTMLButtonElement).disabled = !st.canUndo; ($('redo') as HTMLButtonElement).disabled = !st.canRedo;
  });
}
function paintBody() { ed.color = st.doc.print.color; ed.draw(); v3.setBody(body, st.doc.print.color); v3.highlight(st.feat); }
let bodyQ = false;
function rebuild() {
  if (!ready || bodyQ) return; bodyQ = true;
  requestAnimationFrame(() => {
    bodyQ = false;
    const had = !!body && body.volume > 0; body?.solid.delete();
    try { body = buildBody(st.doc); } catch (e) { console.error(e); body = null; say('Il volume 3D non si può calcolare con queste misure. Annulla l\'ultima modifica.', true); }
    paintBody();
    const now = !!body && body.volume > 0;
    v3.frame(now ? body!.box : null);
    if (mode === 'draw' || mode === 'ask' || had !== now) v3.fit();
    refresh();
  });
}
function dropResult() { if (busy) busy.stop = true; if (result || sliceErr) { result = null; sliceErr = ''; v3.setPreview(null); } $('layers').hidden = true; }
let bed = '';
st.on((k) => {
  if (k === 'doc') { dropResult(); rebuild(); }
  if (k === 'print') { dropResult(); const b = st.doc.print.bedX + 'x' + st.doc.print.bedY; if (b !== bed) { bed = b; v3.setBed(st.doc.print.bedX, st.doc.print.bedY); } if (ready) paintBody(); }
  if (k === 'sel') v3.highlight(st.feat);
  if (document.activeElement !== $('name')) ($('name') as HTMLInputElement).value = st.doc.name;
  refresh();
});
v3.onPick = (id) => { if (mode === 'print' || (mode === 'ask' && ask.working)) return; if (mode === 'draw') setMode('solid'); else pickFeat(id); };

function setMode(m: Mode) {
  if (mode === 'draw' && m !== 'draw' && ed.req) ed.cancel();
  mode = m; document.body.dataset.mode = m; bench.layout(); $('composer').hidden = m !== 'ask'; $('drop').hidden = true;
  for (const b of document.querySelectorAll<HTMLElement>('.modes button')) b.setAttribute('aria-current', String(b.dataset.mode === m));
  $('panel').scrollTop = 0;
  $('big3d').hidden = m === 'draw'; $('views').hidden = m === 'draw' || !v3.ok; $('nogl').hidden = m === 'draw' || v3.ok; $('cv').hidden = m !== 'draw'; $('zoom').hidden = m !== 'draw';
  v3.mount(m === 'draw' ? $('mini') : $('big3d'));
  if (m === 'print' && result) showResult(); else { v3.setPreview(null); $('layers').hidden = true; }
  refresh(); if (m === 'draw') { ed.draw(); focusCmd(); } if (m === 'ask') ask.show();
}
document.querySelectorAll<HTMLElement>('.modes button').forEach((b) => (b.onclick = () => setMode(b.dataset.mode as Mode)));
document.querySelectorAll<HTMLElement>('#views button').forEach((b) => (b.onclick = () => v3.look(b.dataset.view as ViewName)));

// ---------------------------------------------------------------- generazione del codice
async function makeCode(): Promise<boolean> {
  if (!ready || busy) return false;
  if (!body || body.volume <= 0) { sliceErr = 'Non c\'è ancora nessun volume da stampare. Torna a Disegna ed estrudi almeno un contorno.'; setMode('print'); return false; }
  const job = (busy = { stop: false, f: 0, msg: 'Preparo gli strati…' }), s = structuredClone(st.doc.print), name = st.doc.name;
  result = null; sliceErr = ''; setMode('print');
  let t = 0;
  const tick = async (f: number) => {
    if (performance.now() - t < 40) return;
    job.f = f; const b = document.getElementById('barf'); if (b) b.style.width = f * 100 + '%';
    await new Promise((r) => setTimeout(r)); t = performance.now();
    if (job.stop) throw CANCEL;
  };
  const model = body.solid.translate(0, 0, 0), box = structuredClone(body.box);
  try {
    await tick(0);
    const sl = await slice(model, box, s, tick);
    const m = document.getElementById('bmsg'); if (m) m.textContent = 'Scrivo il codice…';
    t = 0; await tick(0.95);
    result = toGcode(sl, s, name);
  } catch (e) { if (e !== CANCEL) { console.error(e); sliceErr = e instanceof Error ? e.message : 'Il codice non è stato generato.'; } } finally { model.delete(); busy = null; }
  if (result && mode === 'print') showResult();
  refresh();
  setTimeout(() => document.querySelector('.time, .err')?.scrollIntoView({ block: 'nearest' }), 30);
  return !!result;
}
function showResult() {
  if (!result || !v3.ok) return;
  v3.setPreview(result.preview);
  const s = $('layer') as HTMLInputElement; s.max = String(result.layers); s.value = s.max; $('layers').hidden = false;
  const p = st.doc.print, z = result.size, c = p.center ? [p.bedX / 2, p.bedY / 2] : body ? [(body.box.min[0] + body.box.max[0]) / 2, (body.box.min[1] + body.box.max[1]) / 2] : [0, 0];
  v3.frame({ min: [c[0] - z[0] / 2 - 6, c[1] - z[1] / 2 - 6, 0], max: [c[0] + z[0] / 2 + 6, c[1] + z[1] / 2 + 6, z[2]] }); v3.fit(); layer();
}
function layer() {
  if (!result) return;
  const n = +($('layer') as HTMLInputElement).value, p = st.doc.print;
  $('layerout').textContent = `${n} di ${result.layers}, ${it(p.firstLayerH + (n - 1) * p.layerH)} mm`;
  v3.showLayers(n - 1, ($('only') as HTMLInputElement).checked, ($('trav') as HTMLInputElement).checked);
}
$('layer').oninput = layer; $('only').onchange = layer; $('trav').onchange = layer;

// ---------------------------------------------------------------- file
async function doSave(o: { project?: boolean; gcode?: boolean; stl?: boolean; dxf?: boolean }) {
  const base = fileBase(st.doc.name), files: OutFile[] = [];
  if (o.gcode && !result && !(await makeCode())) { if (sliceErr) say(sliceErr, true); if (!o.project) return; }
  if (o.project) files.push({ name: base + '.v3d', data: st.serialize() });
  if (o.gcode && result) files.push({ name: base + '.gcode', data: result.text });
  if (o.stl && body && body.volume > 0) files.push({ name: base + '.stl', data: toSTL(body, st.doc.name) });
  if (o.dxf) files.push({ name: base + '.dxf', data: writeDxf(st.doc) });
  if (!files.length) return;
  try {
    const n = await saveFiles(base, files);
    if (!n) return;
    if (o.project) st.saved = true;
    say(`Salvato: ${n.join(', ')}.` + (o.gcode && result ? (n[0].endsWith('.zip') ? ' Estrai il file .gcode e copialo sulla scheda della stampante.' : ' Copia il file .gcode sulla scheda della stampante.') : ''));
  } catch (e) { say(e instanceof Error ? e.message : 'Il salvataggio non è riuscito.', true); }
}
const saveStl = () => doSave({ stl: true });

const dlg = $('dlg') as HTMLDialogElement, form = $('dlgf') as HTMLFormElement;
function saveDialog() {
  if (dlg.open) return;
  if (ed.req) ed.cancel();
  const has = !!body && body.volume > 0, name = h('input', { type: 'text', id: 'd-name', value: st.doc.name, maxlength: '80', autocomplete: 'off' });
  const box = (id: string, label: string, tip: string, on: boolean, off = false) => h('label', { class: 'opt' }, h('input', { type: 'checkbox', id, checked: on, disabled: off }), h('span', {}, label), h('small', {}, tip));
  form.replaceChildren(h('h2', { id: 'dlgt' }, 'Salva e crea il codice'), h('label', { class: 'f' }, h('span', {}, 'Nome del pezzo'), name),
    box('d-p', 'Progetto (.v3d)', 'Per riaprire il disegno e modificarlo', true),
    box('d-g', 'Codice per la stampante (.gcode)', has ? `Per ${PRINTERS[st.doc.print.printer]?.name ?? 'stampante personalizzata'}, ${MATERIALS[st.doc.print.material]?.name}. Si cambia nella fase Stampa.` : 'Prima estrudi almeno un contorno', has, !has),
    box('d-s', 'Modello 3D (.stl)', 'Per usare un altro slicer', false, !has),
    box('d-d', 'Disegno (.dxf)', 'Per AutoCAD, altri CAD e taglio laser, in millimetri', false, !st.doc.ents.length),
    ...(hosted ? [h('p', { class: 'muted' }, 'I file arrivano insieme in un archivio .zip.')] : []),
    h('div', { class: 'foot' }, h('button', { type: 'button', onclick: () => dlg.close() }, 'Annulla'), h('button', { type: 'submit', class: 'go' }, 'Salva')));
  form.onsubmit = (e) => {
    e.preventDefault(); const c = (i: string) => ($(i) as HTMLInputElement).checked;
    const n = name.value.trim(); if (n && n !== st.doc.name) { st.doc.name = n; ($('name') as HTMLInputElement).value = n; result = null; }
    const o = { project: c('d-p'), gcode: c('d-g'), stl: c('d-s'), dxf: c('d-d') }; dlg.close(); doSave(o);
  };
  dlg.showModal(); name.select();
}
/** Chiede conferma solo se c'è un disegno non ancora salvato su file. */
function confirmLoss(what: string, go: () => void) {
  if (st.saved || !st.doc.ents.length) { go(); return; }
  form.replaceChildren(h('h2', { id: 'dlgt' }, what), h('p', {}, `Il disegno «${st.doc.name}» non è stato salvato su file e andrà perso.`), h('div', { class: 'foot' }, h('button', { type: 'button', onclick: () => dlg.close() }, 'Torna al disegno'), h('button', { type: 'submit', class: 'go' }, 'Continua senza salvare')));
  form.onsubmit = (e) => { e.preventDefault(); dlg.close(); go(); };
  dlg.showModal();
}
function open(d: ReturnType<typeof newDoc>, m: Mode = 'draw') { if (ed.req) ed.cancel(); ed.marks = []; ask.reset(); st.load(d); setMode(m); if (m === 'draw') bench.sheet('off'); ed.fit(!d.ents.length); }
function loadExample(id: string) { const x = EXAMPLES.find((e) => e.id === id)!; confirmLoss(`Aprire «${x.name}»?`, () => { const d = x.make(); d.print = { ...d.print, ...structuredClone(st.doc.print) }; open(d); }); }

$('save').onclick = saveDialog;
$('undo').innerHTML = icon('undo'); $('redo').innerHTML = icon('redo');
$('undo').onclick = undo; $('redo').onclick = () => st.redo();
$('zin').innerHTML = icon('plus', 20); $('zout').innerHTML = icon('minus', 20); $('zfit').innerHTML = icon('fit', 20);
$('zin').onclick = () => ed.zoom(1.4); $('zout').onclick = () => ed.zoom(1 / 1.4); $('zfit').onclick = () => ed.fit();
$('name').onchange = () => { const i = $('name') as HTMLInputElement; st.doc.name = i.value.trim() || 'Pezzo senza nome'; i.value = st.doc.name; st.emit('sel'); st.emit('print'); };
$('new').onclick = () => confirmLoss('Iniziare un nuovo disegno?', () => { const d = newDoc(); d.print = structuredClone(st.doc.print); open(d, mode === 'ask' ? 'ask' : 'draw'); try { localStorage.removeItem('v3d.progetto'); } catch { /* niente da togliere */ } });
$('open').onclick = () => $('file').click(); installable(say);
/** Anteprima e scelte prima di importare un DXF. */
function importDialog(text: string, file: string) {
  const base = file.replace(/\.[^.]*$/, '').slice(0, 80) || 'Disegno', first = readDxf(text), has = st.doc.ents.length > 0;
  if (!first.ents.length) throw new Error('Nel DXF non ci sono linee, cerchi o altri oggetti da importare.');
  let unit = Object.keys(UNITS).find((k) => UNITS[k].mm === first.unit) ?? 'mm', cur = first;
  const info = h('dl', { class: 'wide' }), note = h('div', { class: 'wide' });
  const u = sel('dx-u', first.unit === null ? 'Unità del disegno (il file non la dichiara)' : 'Unità del disegno', unit, Object.entries(UNITS).map(([k, x]) => [k, x.name]), (k) => { unit = k; cur = readDxf(text, UNITS[k].mm); show(); });
  const box = (id: string, label: string, tip: string, on: boolean) => h('label', { class: 'opt' }, h('input', { type: 'checkbox', id, checked: on, onchange: () => show() }), h('span', {}, label), h('small', {}, tip)), on = (id: string) => !!($(id) as HTMLInputElement | null)?.checked;
  const show = () => {
    const b = extent(cur.ents), w = b.x1 - b.x0, H = b.y1 - b.y0, p = st.doc.print, miss = Object.entries(cur.skipped).map(([k, n]) => `${k} (${n})`);
    info.replaceChildren(h('dt', {}, 'Oggetti'), h('dd', {}, String(cur.ents.length)), h('dt', {}, 'Ingombro'), h('dd', {}, `${it(w)} × ${it(H)} mm`));
    note.replaceChildren(...[Math.min(w, H) > Math.min(p.bedX, p.bedY) || Math.max(w, H) > Math.max(p.bedX, p.bedY) ? h('p', { class: 'warn' }, `È più grande del piatto (${it(p.bedX)} × ${it(p.bedY)} mm). Se non te l'aspettavi, cambia l'unità.`) : Math.max(w, H) < 2 ? h('p', { class: 'warn' }, 'È più piccolo di 2 mm. Se non te l\'aspettavi, cambia l\'unità.') : null,
      miss.length ? h('p', { class: 'muted' }, `Non importati: ${miss.join(', ')}.`) : null, has && !on('dx-a') && !st.saved ? h('p', { class: 'warn' }, `Il disegno aperto «${st.doc.name}» non è salvato su file e andrà perso.`) : null].filter((x) => !!x));
  };
  form.replaceChildren(h('h2', { id: 'dlgt' }, `Importa «${base}»`), h('div', { class: 'grid2' }, u, info),
    box('dx-j', 'Unisci le linee che si toccano', 'Ottieni contorni unici, pronti da estrudere', true), box('dx-c', 'Centra sul piatto', 'Altrimenti restano le coordinate del file', true),
    ...(has ? [box('dx-a', 'Aggiungi al disegno aperto', 'Altrimenti apre un disegno nuovo', true)] : []), note,
    h('div', { class: 'foot' }, h('button', { type: 'button', onclick: () => dlg.close() }, 'Annulla'), h('button', { type: 'submit', class: 'go' }, 'Importa')));
  form.onsubmit = (e) => {
    e.preventDefault();
    const f = { layers: cur.layers, ents: on('dx-j') ? joinTouching(cur.ents) : cur.ents }, center = on('dx-c'), add = has && on('dx-a');
    dlg.close();
    let ids: number[] = [];
    if (add) { if (ed.req) ed.cancel(); setMode('draw'); st.edit(() => { ids = placeDxf(st.doc, f, center); }); st.select(ids); ed.fit(); } else {
      const d = newDoc(); d.name = base; d.print = structuredClone(st.doc.print); ids = placeDxf(d, f, center); open(d); st.saved = false;
    }
    const n = ids.filter((i) => isClosed(st.get(i)!)).length;
    say(n ? `Importati ${ids.length} oggetti: ${n === 1 ? 'un contorno chiuso' : `${n} contorni chiusi`} da estrudere.` : `Importati ${ids.length} oggetti. Nessun contorno è chiuso: completalo prima di estrudere.`, !n);
  };
  show(); dlg.showModal();
}
async function openFile(f: File | undefined, more: File[] = []) {
  if (!f) return;
  const pics = [f, ...more].filter(isShot);
  if (pics.length) { if (dlg.open) return; setMode('ask'); ask.attach(pics); return; }
  try { if (/\.(dxf|dwg)$/i.test(f.name)) { if (dlg.open) return; if (ed.req) ed.cancel(); importDialog(decodeDxf(new Uint8Array(await f.arrayBuffer())), f.name); return; } const d = parseProject(await f.text()); confirmLoss(`Aprire «${d.name}»?`, () => open(d)); } catch (e) { say(e instanceof Error ? e.message : 'Il file non si apre.', true); } }
$('file').onchange = () => { const i = $('file') as HTMLInputElement; openFile(i.files?.[0]); i.value = ''; };
let dragT = 0;
addEventListener('dragover', (e) => { e.preventDefault(); $('drop').classList.add('over'); clearTimeout(dragT); dragT = setTimeout(() => $('drop').classList.remove('over'), 200) as unknown as number; });
addEventListener('drop', (e) => { e.preventDefault(); const f = [...(e.dataTransfer?.files ?? [])]; openFile(f[0], f.slice(1)); });
$('pickshot').onclick = () => $('afile').click();
const exm = $('exmenu'), exb = $('ex'), menu = (on: boolean) => { (exm as HTMLElement).hidden = !on; exb.setAttribute('aria-expanded', String(on)); };
exm.append(...EXAMPLES.map((x) => h('button', { type: 'button', role: 'menuitem', onclick: () => { menu(false); loadExample(x.id); } }, x.name, h('small', {}, x.tip))));
exb.onclick = (e) => { e.stopPropagation(); menu(exm.hidden === true); };
addEventListener('click', () => menu(false)); exm.addEventListener('keydown', (e) => { if (e.key === 'Escape') { menu(false); exb.focus(); } });
if (!hosted) addEventListener('beforeunload', (e) => { if (!st.saved && st.doc.ents.length) { try { if (localStorage.getItem('v3d.progetto')) return; } catch { /* archiviazione bloccata: avvisa */ } e.preventDefault(); } });

// ---------------------------------------------------------------- descrivi
const ask: Ask = new Ask({
  st, say, hush: () => { $('toast').className = ''; }, ready: () => ready, makeCode: () => { makeCode(); }, refresh, num, featLabel: (id) => { const f = st.doc.feats.find((x) => x.id === id); return f ? featName(f) : ''; },
  preview: (b) => { if (mode !== 'ask') return; $('drop').hidden = true; const s = b ?? body; v3.setBody(s, st.doc.print.color); v3.frame(s && s.volume > 0 ? s.box : null); v3.fit(); },
});

// ---------------------------------------------------------------- avvio
const bench = new Bench({ ed, st, say, mode: () => mode, run, enter, undo, examples: () => { if (bench.phone) bench.sheet('half'); else setTimeout(() => menu(true)); } });
if (!v3.ok) $('mini').hidden = true;
status(); setMode('draw'); prompt();
if (!st.resume()) { st.emit('print'); st.saved = true; } ed.fit(!st.doc.ents.length);
document.fonts?.ready.then(() => ed.draw());
loadKernel(wasm).then(() => { ready = true; rebuild(); refresh(); }).catch((e) => { console.error(e); say('Il motore 3D non è partito: puoi disegnare, ma non creare volumi. Prova con una versione recente di Chrome, Edge, Firefox o Safari.', true); });
