import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { decodeDxf, joinTouching, placeDxf, readDxf, writeDxf } from '../src/dxf.ts';
import { addLayer, bbox, ellAt, isClosed, toPath, transform, rotate, mirror } from '../src/entities.ts';
import { closestOnPath, flatten, polar, segLen, v } from '../src/geom.ts';
import { chamferF, cornerPoly, extendAt, joinEnts, offsetEntity, trimAt } from '../src/commands.ts';
import { Store, parseProject } from '../src/store.ts';
import { newDoc } from '../src/presets.ts';
import { buildBody, loadKernel } from '../src/solid.ts';
import type { Entity } from '../src/types.ts';
import { circle, make, rect } from './helpers.ts';

before(() => loadKernel());
const near = (a: number, b: number, tol = 1e-6, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} atteso ${b}, ottenuto ${a}`);
const dxf = (ents: string, o: { head?: string; tables?: string; blocks?: string } = {}) => {
  const sec = (n: string, s = '') => `0 SECTION 2 ${n} ${s} 0 ENDSEC `, t = (sec('HEADER', o.head) + sec('TABLES', o.tables) + sec('BLOCKS', o.blocks) + sec('ENTITIES', ents) + '0 EOF').trim().split(/\s+/);
  return t.join('\n').replaceAll('~', ' ');
};
const LINE = (a: number, b: number, c: number, d: number, l = '0') => `0 LINE 8 ${l} 10 ${a} 20 ${b} 11 ${c} 21 ${d} `;

test('DXF: linee sciolte diventano un contorno chiuso, i doppioni spariscono', () => {
  const f = readDxf(dxf(LINE(0, 0, 10, 0) + LINE(10, 5, 10, 0) + LINE(0, 5, 0, 0) + LINE(0, 5, 10, 5) + LINE(10, 0, 0, 0)));
  assert.equal(f.ents.length, 4); assert.equal(f.doubles, 1);
  const j = joinTouching(f.ents);
  assert.equal(j.length, 1); assert.ok(isClosed(j[0])); assert.equal(j[0].t === 'poly' && j[0].pts.length, 4);
});
test('DXF: unità dichiarata, imposta e assente', () => {
  const c = '0 CIRCLE 8 0 10 1 20 2 40 1';
  const r = (s: string, k?: number) => { const e = readDxf(s, k).ents[0]; return e.t === 'circle' ? e.r : 0; };
  near(r(dxf(c, { head: '9 $INSUNITS 70 1' })), 25.4); near(r(dxf(c, { head: '9 $INSUNITS 70 5' })), 10); near(r(dxf(c)), 1); near(r(dxf(c), 1000), 1000);
  assert.equal(readDxf(dxf(c)).unit, null);
});
test('DXF: livelli con colore, spento, bloccato; gli oggetti di un blocco sul livello 0 ereditano', () => {
  const f = readDxf(dxf('0 INSERT 8 Fori 2 B 10 10 20 0 41 2 42 2 50 90 ' + '0 INSERT 8 Fori 2 B 10 40 20 0 41 3 42 1', {
    tables: '0 LAYER 2 Fori 70 4 62 1 0 LAYER 2 Assi 70 0 62 -3', blocks: '0 BLOCK 2 B 10 1 20 0 0 CIRCLE 8 0 10 2 20 0 40 1 ' + LINE(0, 0, 1, 0, 'Assi') + '0 ENDBLK',
  }));
  assert.deepEqual(f.layers.slice(0, 2), [{ name: 'Fori', color: '#ff0000', on: true, lock: true }, { name: 'Assi', color: f.layers[1].color, on: false, lock: false }]);
  const [c, l, e] = f.ents;
  assert.ok(c.t === 'circle' && c.lay === 0); near(c.c.x, 10); near(c.c.y, 2); near(c.r, 2); assert.equal(l.lay, 1);
  assert.ok(e.t === 'ellipse'); near(e.c.x, 43); near(Math.max(e.rx, e.ry), 3); near(Math.min(e.rx, e.ry), 1);
});
test('DXF: polilinee con archi, vista dal retro, ellissi parziali, spline', () => {
  const f = readDxf(dxf('0 LWPOLYLINE 8 0 90 2 70 1 10 0 20 0 42 1 10 10 20 0 42 1 ' + '0 ARC 8 0 10 -50 20 0 40 5 50 0 51 90 230 -1 ' + '0 ELLIPSE 8 0 10 0 20 100 11 20 21 0 40 0.5 41 0 42 3.141592653589793 '
    + '0 SPLINE 8 0 70 8 71 2 72 6 73 3 40 0 40 0 40 0 40 1 40 1 40 1 41 1 41 0.70710678118 41 1 10 10 20 200 10 10 20 210 10 0 20 210'));
  const [p, a, e, s] = f.ents;
  assert.ok(isClosed(p)); near(toPath(p)!.segs.reduce((t, x) => t + segLen(x), 0), 10 * Math.PI, 1e-6);
  const b = bbox(a); near(b.x0, 45); near(b.x1, 50); near(b.y1, 5);
  assert.ok(e.t === 'ellipse' && e.a0 === 0); near(e.a1!, Math.PI); near(bbox(e).y0, 100, 1e-3); near(bbox(e).y1, 110, 1e-3);
  // la spline razionale di grado 2 è un quarto di cerchio esatto, raggio 10 e centro (0,200)
  for (const q of flatten(toPath(s)!)) near(Math.hypot(q.x, q.y - 200), 10, 0.011);
});
test('DXF: testi, accenti, file non validi', () => {
  const t = readDxf(dxf('0 TEXT 8 0 10 5 20 5 40 4 1 Citt\\U+00E0~%%c8 0 MTEXT 8 0 10 0 20 0 40 3 71 1 1 {\\fArial|b0;Riga}\\PDue')).ents;
  assert.deepEqual(t.map((e) => e.t === 'text' && e.s), ['Città Ø8', 'Riga', 'Due']);
  assert.throws(() => readDxf('ciao\nmondo\n'), /DXF/); assert.throws(() => decodeDxf(new TextEncoder().encode('AC1032xxxx')), /DWG/); assert.throws(() => decodeDxf(new TextEncoder().encode('AutoCAD Binary DXF\r\n')), /binario/);
  assert.equal(decodeDxf(new Uint8Array([0xe8])), 'è');
});
test('DXF: scritto e riletto è lo stesso disegno', () => {
  const d = make([[rect(10, 10, 40, 20)], [circle(30, 20, 5)], [{ t: 'arc', c: v(80, 20), r: 10, a0: 0.3, a1: 2 }], [{ t: 'ellipse', c: v(120, 20), rx: 20, ry: 8, rot: 0.4 }], [{ t: 'text', p: v(10, 60), h: 8, rot: 0.2, s: 'Perché' }], [{ t: 'line', a: v(0, 0), b: v(5, 5) }]]);
  const l = addLayer(d, 'Fori M3', '#c21a25', false); d.ents[1].lay = l.id;
  const f = readDxf(writeDxf(d));
  assert.equal(f.ents.length, d.ents.length); assert.equal(f.layers[f.ents[1].lay].name, 'Fori_M3'); assert.equal(f.layers[f.ents[1].lay].on, false);
  f.ents.forEach((e, i) => { const a = bbox(e), b = bbox(d.ents[i]); for (const k of ['x0', 'y0', 'x1', 'y1'] as const) near(a[k], b[k], 2e-3, `${e.t} ${k}`); });
  const n = newDoc(), ids = placeDxf(n, f, true); assert.equal(ids.length, 6); assert.equal(n.layers.length, 2);
  const box = n.ents.map(bbox); near((Math.min(...box.map((b) => b.x0)) + Math.max(...box.map((b) => b.x1))) / 2, 110, 1e-6);
});

const store = (items: Parameters<typeof make>[0]) => { const s = new Store(); clearTimeout(0); s.doc = make(items); return s; };
test('ellisse: taglio, estensione, unione, offset e trasformazioni', () => {
  const E = { t: 'ellipse', c: v(0, 0), rx: 20, ry: 10, rot: 0 } as const, s = store([[E], [{ t: 'line', a: v(-30, 0), b: v(30, 0) }]]);
  const t = trimAt(s, s.doc.ents[0], v(0, -10))!, k = t.keep[0];
  assert.ok(k.t === 'ellipse' && !isClosed(k)); near(k.a0!, 0, 1e-6); near(k.a1!, Math.PI, 1e-6);
  // metà ellisse e la sua corda formano un contorno chiuso di area πab/2
  const h = store([[k], [{ t: 'line', a: v(-20, 0), b: v(20, 0) }]]), j = joinEnts(h, h.doc.ents); assert.equal(j.open.length, 0);
  h.doc.feats = [{ id: 90, ent: j.ids[0], kind: 'extrude', op: 'add', z: 0, h: 10, through: false, top: 100, twist: 0, edge: { type: 'none', size: 0, where: 'both' } }];
  const b = buildBody(h.doc); near(b.volume, 1000 * Math.PI, 5); b.solid.delete();
  // estendere l'arco tagliato fino a una linea verticale
  const x = store([[k], [{ t: 'line', a: v(-10, -20), b: v(-10, 0) }]]), g = extendAt(x, x.doc.ents[0], v(-20, 0.1))!;
  assert.ok(g.full.t === 'ellipse'); const end = ellAt(g.full, g.full.a1!); near(end.x, -10, 1e-3); assert.ok(end.y < 0); near(g.full.a0!, 0, 1e-6);
  for (const m of [rotate(v(3, 4), 1), mirror(v(0, 0), v(1, 3))]) { const q = transform(k, m) as typeof k, P = toPath(q)!; for (const p of flatten(toPath(k)!)) { const w = transform({ t: 'circle', c: p, r: 1 } as const, m).c; near(closestOnPath(P, w).d, 0, 2e-3); } }
  const o = offsetEntity({ ...k, id: 1 } as Entity, 2, v(0, 30))[0]; for (const p of flatten(toPath(o)!)) near(closestOnPath(toPath(k)!, p).d, 2, 5e-3);
});
test('livelli: nuovi oggetti, nascosti, bloccati, progetto salvato', () => {
  const s = store([[rect(0, 0, 20, 20), { h: 10 }], [rect(30, 0, 10, 10), { h: 10 }]]);
  const a = addLayer(s.doc, 'A'); assert.equal(addLayer(s.doc, 'a').id, a.id);
  s.doc.ents[1].lay = a.id; s.doc.cur = a.id;
  s.edit(() => s.add(circle(5, 5, 2))); assert.equal(s.doc.ents[2].lay, a.id);
  s.select([2 + 1, s.doc.ents[2].id]); a.on = false; s.edit(() => {}); assert.equal(s.sel.has(s.doc.ents[2].id), false); assert.equal(s.shown.length, 1);
  const b = buildBody(s.doc); near(b.volume, 4000, 1e-3); b.solid.delete();
  assert.equal(trimAt(s, { ...s.doc.ents[0] }, v(10, 0)), null);
  a.on = true; a.lock = true; s.select(s.doc.ents.map((e) => e.id)); assert.equal(s.sel.size, 1);
  const p = parseProject(s.serialize()); assert.deepEqual(p.layers, s.doc.layers); assert.equal(p.cur, 0);
  s.undo(); assert.equal(s.doc.layers.length, 2);
  const old = JSON.parse(s.serialize()); delete old.layers; delete old.cur; assert.equal(parseProject(JSON.stringify(old)).layers.length, 1);
  // le modifiche conservano il livello
  const c = cornerPoly({ ...(s.doc.ents[1] as Extract<Entity, { t: 'poly' }>), lay: a.id }, 0, chamferF(2)); assert.equal(c!.lay, a.id);
  assert.equal(offsetEntity({ ...s.doc.ents[0], lay: a.id }, 1, polar(v(0, 0), 99, 0))[0].lay, a.id);
});
