import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { Store, parseProject } from '../src/store.ts';
import { addVolumes, chamferF, cornerPoly, extendAt, filletF, joinEnts, offsetEntity, trimAt } from '../src/commands.ts';
import { buildBody, loadKernel } from '../src/solid.ts';
import { parsePoint } from '../src/editor2d.ts';
import { area, bbox, isClosed, mirror, rotate, transform } from '../src/entities.ts';
import type { Entity, NewEntity } from '../src/types.ts';
import { circle, rect } from './helpers.ts';

before(() => loadKernel());
const near = (a: number, b: number, tol = 1e-6, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} ${a} ≈ ${b}`);
const store = (...e: NewEntity[]) => { const s = new Store(); s.edit(() => e.forEach((x) => s.add(x))); return s; };
const line = (x0: number, y0: number, x1: number, y1: number): NewEntity => ({ t: 'line', a: { x: x0, y: y0 }, b: { x: x1, y: y1 } });
type Poly = Extract<Entity, { t: 'poly' }>;

test('coordinate: assolute, relative, polari, distanza diretta, virgola decimale', () => {
  const b = { x: 10, y: 10 }, c = { x: 10, y: 50 };
  assert.deepEqual(parsePoint('20,30', b, c), { x: 20, y: 30 });
  assert.deepEqual(parsePoint('@5,-2', b, c), { x: 15, y: 8 });
  assert.deepEqual(parsePoint('12,5;3', b, c), { x: 12.5, y: 3 });
  assert.deepEqual(parsePoint('7', b, c), { x: 10, y: 17 });
  assert.deepEqual(parsePoint('40,20', b, c, true), { x: 50, y: 30 });
  const p = parsePoint('@10<90', b, c)!; near(p.x, 10); near(p.y, 20);
  assert.equal(parsePoint('ciao', b, c), null);
});

test('taglia: linea, cerchio, rettangolo', () => {
  const s = store(line(0, 0, 10, 0), line(3, -5, 3, 5), line(7, -5, 7, 5));
  const [l] = s.doc.ents, t = trimAt(s, l, { x: 5, y: 0 })!;
  assert.equal(t.keep.length, 2);
  near(bbox(t.keep[0]).x1, 3); near(bbox(t.keep[1]).x0, 7);
  assert.equal(trimAt(s, l, { x: 1, y: 0 })!.keep.length, 1);
  const c = store(circle(0, 0, 5), line(-10, 0, 10, 0)), r = trimAt(c, c.doc.ents[0], { x: 0, y: -5 })!;
  assert.equal(r.keep[0].t, 'arc'); near(bbox(r.keep[0]).y0, 0, 1e-6); near(bbox(r.keep[0]).y1, 5);
  const v = store(circle(0, 0, 5), line(0, -10, 0, 10)), rv = trimAt(v, v.doc.ents[0], { x: 5, y: 0 })!;
  near(bbox(rv.keep[0]).x1, 0); near(bbox(rv.keep[0]).x0, -5);
  const q = store(rect(0, 0, 10, 10), line(5, -5, 5, 5)), k = trimAt(q, q.doc.ents[0], { x: 1, y: 0 });
  assert.equal(k, null, 'un solo incrocio non basta');
  const q2 = store(rect(0, 0, 10, 10), line(5, -5, 5, 15)), k2 = trimAt(q2, q2.doc.ents[0], { x: 0, y: 5 })!;
  near(bbox(k2.keep[0]).x0, 5); near(bbox(k2.keep[0]).x1, 10);
});

test('estendi', () => {
  const s = store(line(0, 0, 5, 0), line(9, -5, 9, 5), circle(-20, 0, 10));
  near(bbox(extendAt(s, s.doc.ents[0], { x: 5, y: 0 })!.full).x1, 9);
  near(bbox(extendAt(s, s.doc.ents[0], { x: 0, y: 0 })!.full).x0, -10);
});

test('offset: rettangolo, asola, forma a L, troppo grande', () => {
  const r = { ...rect(0, 0, 20, 10), id: 1 } as Entity;
  near(area(offsetEntity(r, 2, { x: -5, y: 5 })[0] as Entity), 24 * 14);
  near(area(offsetEntity(r, 2, { x: 10, y: 5 })[0] as Entity), 16 * 6);
  assert.equal(offsetEntity(r, 6, { x: 10, y: 5 }).length, 0);
  const slot: Entity = { id: 2, t: 'poly', closed: true, pts: [{ x: 0, y: 0 }, { x: 20, y: 0, b: 1 }, { x: 20, y: 10 }, { x: 0, y: 10, b: 1 }] };
  near(area(offsetEntity(slot, 2, { x: 10, y: 5 })[0] as Entity), 20 * 6 + Math.PI * 9, 0.15);
  const o = offsetEntity(slot, 2, { x: 10, y: 20 })[0] as Poly; assert.ok(o.pts.some((p) => p.b), 'gli archi restano archi');
  // manubrio: l'offset interno si divide in due pezzi
  const L: Entity = { id: 3, t: 'poly', closed: true, pts: [[0, 0], [10, 0], [10, 4], [20, 4], [20, 0], [30, 0], [30, 10], [20, 10], [20, 6], [10, 6], [10, 10], [0, 10]].map(([x, y]) => ({ x, y })) };
  assert.equal(offsetEntity(L, 1.5, { x: 5, y: 5 }).length, 2);
});

test('raccordo e smusso', () => {
  const r = { ...rect(0, 0, 20, 10), id: 1 } as Poly;
  let e: Entity = r;
  for (let i = 3; i >= 0; i--) e = cornerPoly(e as Poly, i, filletF(2))!;
  near(area(e), 200 - (4 - Math.PI) * 4, 0.1);
  near(area(cornerPoly(r, 0, chamferF(3))!), 200 - 4.5);
  assert.equal(cornerPoly(r, 0, filletF(50)), null);
});

test('unisci: linee disordinate e invertite diventano un contorno', () => {
  const s = store(line(0, 0, 10, 0), line(10, 10, 0, 10), line(10, 10, 10, 0), line(0, 0, 0, 10));
  let r = { ids: [] as number[], open: [] as any[] };
  s.edit(() => { r = joinEnts(s, s.doc.ents); });
  assert.equal(r.open.length, 0); assert.equal(s.doc.ents.length, 1);
  assert.ok(isClosed(s.doc.ents[0])); near(Math.abs(area(s.doc.ents[0])), 100);
  const o = store(line(0, 0, 10, 0), line(10, 0, 10, 10));
  o.edit(() => { r = joinEnts(o, o.doc.ents); });
  assert.equal(r.open.length, 2);
});

test('estrudi insieme: i contorni interni diventano fori, quelli dentro i fori tornano pieni', () => {
  const s = store(circle(0, 0, 4), rect(-20, -20, 40, 40), circle(0, 0, 10));
  s.edit(() => { addVolumes(s, s.doc.ents.map((e) => e.id), 5); });
  const b = buildBody(s.doc);
  assert.deepEqual(b.errors, []);
  near(b.volume, 5 * (1600 - Math.PI * 100 + Math.PI * 16), 8); assert.equal(b.parts, 2);
});

test('specchio e rotazione conservano la forma', () => {
  const s: Entity = { id: 2, t: 'poly', closed: true, pts: [{ x: 0, y: 0 }, { x: 20, y: 0, b: 0.5 }, { x: 20, y: 10 }, { x: 0, y: 10 }] };
  const m = transform(s, mirror({ x: 0, y: 0 }, { x: 1, y: 1 })), bb = bbox(m);
  near(Math.abs(area(m)), Math.abs(area(s)), 1e-6); near(bb.x1, 10); near(bb.y1, bbox(s).x1);
  near(bbox(transform({ id: 1, t: 'arc', c: { x: 0, y: 0 }, r: 5, a0: 0, a1: Math.PI / 2 }, rotate({ x: 0, y: 0 }, Math.PI / 2))).x0, -5);
});

test('annulla, ripeti, volume perso se il contorno si apre', () => {
  const s = store(rect(0, 0, 10, 10));
  s.edit(() => { addVolumes(s, [s.doc.ents[0].id], 5); });
  assert.equal(s.doc.feats.length, 1);
  let said = ''; s.note = (m) => (said = m);
  s.edit(() => s.put({ ...(s.doc.ents[0] as Poly), closed: false }));
  assert.equal(s.doc.feats.length, 0); assert.match(said, /non è più chiuso/);
  s.undo(); assert.equal(s.doc.feats.length, 1); s.redo(); assert.equal(s.doc.feats.length, 0);
});

test('progetto: salva e riapri, file non validi', () => {
  const s = store(rect(0, 0, 10, 10), circle(5, 5, 2)); s.doc.name = 'Prova'; s.doc.print.infill = 35;
  const d = parseProject(s.serialize());
  assert.equal(d.name, 'Prova'); assert.equal(d.print.infill, 35); assert.deepEqual(d.ents, s.doc.ents);
  assert.throws(() => parseProject('xx'), /non è un progetto/);
  assert.throws(() => parseProject('{"a":1}'), /non è un progetto/);
  assert.equal(parseProject(JSON.stringify({ app: 'visualizzatore-3d', ents: [{ id: 1, t: 'circle', c: { x: 0, y: 0 }, r: 'x' }], feats: [] })).ents.length, 0);
});
