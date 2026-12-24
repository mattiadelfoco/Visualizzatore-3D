import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBody, loadKernel } from '../src/solid.ts';
import { compile, describe, report, withHoles } from '../src/recipe.ts';
import { AS_JSON, EXAMPLE_BOX, EXAMPLE_BRACKET, RULES, TOOL_SCHEMA, TOOL_TIP, WITH_TOOL, readReply, request } from '../src/prompt.ts';
import { newDoc } from '../src/presets.ts';
import { parseProject } from '../src/store.ts';
import { trace, type Pixels } from '../src/trace.ts';
import { polyArea } from '../src/geom.ts';
import { bbox } from '../src/entities.ts';
import { slice } from '../src/slicer.ts';
import { toGcode } from '../src/gcode.ts';
import { EXAMPLES } from '../src/examples.ts';
import { simulate } from './helpers.ts';

before(() => loadKernel());
const near = (a: number, b: number, t = 0.01) => assert.ok(Math.abs(a - b) <= t, `${a} invece di ${b}`);
const go = (parts: any[], more: any = {}, imgs: Pixels[] = []) => compile({ name: 'Prova', parts, ...more }, newDoc(), imgs);
/** Disegna un'immagine da una funzione colore. */
const paint = (w: number, h: number, f: (x: number, y: number) => [number, number, number, number?]): Pixels => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x + 0.5, y + 0.5); data.set([c[0], c[1], c[2], c[3] ?? 255], (y * w + x) * 4); } return { width: w, height: h, data }; };
const ring = (x: number, y: number) => { const r = Math.hypot(x - 200, y - 150); return r < 100 && r > 50; };

test('la scatola di esempio ha pareti, fondo e foro nel lato giusto', () => {
  const b = compile(JSON.parse(EXAMPLE_BOX), newDoc());
  assert.deepEqual(b.issues, []); assert.deepEqual(b.size, [80, 50, 30]); assert.equal(b.body.parts, 1);
  const area = (w: number, h: number, r: number) => w * h - (4 - Math.PI) * r * r;
  near(b.body.volume, area(80, 50, 4) * 30 - area(76, 46, 2) * 28 - Math.PI * 9 * 2, 12);
  // il foro è a destra: tagliando a x = 39 dal bordo compare un buco a quota 14
  const d = b.doc.feats[2]; assert.equal(d.plane, 'side'); near(d.z, 110 + 30);
  near(b.body.box.max[0], 40); const c = buildBody(b.doc); near(c.box.min[0], 70); near(c.box.max[1], 135); near(c.box.min[2], 0); near(c.volume, b.body.volume, 0.01);
});
test('la staffa di esempio ha i fori in entrambe le ali e il rinforzo attaccato', () => {
  const b = compile(JSON.parse(EXAMPLE_BRACKET), newDoc());
  assert.deepEqual(b.issues, []); assert.deepEqual(b.size, [60, 40, 40]); assert.equal(b.body.parts, 1);
  // i fori dell'ala attraversano davvero la parete: il genere della superficie è 4 (due fori sotto, due nell'ala)
  assert.equal(b.body.solid.genus(), 4);
});
test('le viste di fronte e di lato mettono il volume al posto giusto', () => {
  const f = go([{ view: 'front', shape: { type: 'rect', x: 10, y: 5, w: 20, h: 10 }, from: 3, size: 7 }]).body.box, s = go([{ view: 'side', shape: { type: 'rect', x: 10, y: 5, w: 20, h: 10 }, from: 3, size: 7 }]).body.box;
  [[f.min, [0, 3, 0]], [f.max, [20, 10, 10]], [s.min, [3, 0, 0]], [s.max, [10, 20, 10]]].forEach(([a, b]) => a.forEach((x, i) => near(x, b[i], 1e-4)));
  // il testo di fronte si legge dal davanti: la L ha il piede a destra e in basso
  const l = go([{ view: 'front', shape: { type: 'text', text: 'L', h: 20 }, size: 2 }]).body, sl = l.solid.translate(0, 0, 10).slice(1); near(sl.bounds().min[0], l.box.min[0], 0.01); near(sl.bounds().max[0], l.box.max[0], 0.01);
  for (const x of [f, s]) assert.ok(x);
});
test('forme: poligono, percorso raccordato, curva morbida, ripetizioni, rivoluzione', () => {
  near(go([{ shape: { type: 'polygon', n: 6, flats: 10 }, size: 1 }]).size[1], 10); near(go([{ shape: { type: 'polygon', n: 6, d: 10 }, size: 1 }]).size[0], 10);
  near(go([{ shape: { type: 'path', points: [[0, 0, 5], [40, 0, 5], [40, 20, 5], [0, 20, 5]] }, size: 1 }]).body.volume, 800 - (4 - Math.PI) * 25, 0.2);
  near(go([{ shape: { type: 'rect', w: 40, h: 10, r: 5 }, size: 1 }]).body.volume, 300 + Math.PI * 25, 0.2);
  near(go([{ shape: { type: 'path', smooth: true, points: Array.from({ length: 16 }, (_, i) => [20 * Math.cos(i * Math.PI / 8), 20 * Math.sin(i * Math.PI / 8)]) }, size: 1 }]).body.volume, Math.PI * 400, 3);
  const g = go([{ shape: { type: 'rect', w: 60, h: 40 }, size: 4 }, { op: 'cut', shape: { type: 'circle', d: 4 }, through: true, repeat: { type: 'grid', nx: 3, ny: 2, dx: 20, dy: 20 } }]); assert.equal(g.body.solid.genus(), 6);
  const c = go([{ shape: { type: 'circle', d: 60 }, size: 4 }, { op: 'cut', shape: { type: 'circle', x: 20, d: 4 }, through: true, repeat: { type: 'circle', n: 8 } }]); assert.equal(c.body.solid.genus(), 8); assert.deepEqual(c.issues, []);
  const r = go([{ shape: { type: 'revolve', profile: [[0, 0], [10, 0], [10, 20], [0, 20]] }, from: 5 }]); near(r.body.volume, Math.PI * 2000, 12); near(r.size[2], 20); near(r.doc.feats[0].z, 0);
  const o = go([{ shape: { type: 'rect', w: 20, h: 20, grow: 2 }, size: 1 }]); near(o.size[0], 24); near(o.body.volume, 400 + 160 + Math.PI * 4, 0.3);
  near(go([{ shape: { type: 'circle', d: 20 }, size: 10, taper: 0 }]).body.volume, (Math.PI * 100 * 10) / 3, 5);
  assert.ok(go([{ shape: { type: 'text', text: 'Molto lungo', h: 30, w: 50 }, size: 2 }]).size[0] <= 50);
});
test('i difetti vengono segnalati, non nascosti', () => {
  const base = { shape: { type: 'rect', w: 30, h: 30 }, size: 5 };
  assert.match(go([base, { op: 'cut', shape: { type: 'circle', x: 50, d: 4 }, through: true }]).issues.join(), /parte 2: non cambia niente/);
  assert.match(go([base, { name: 'Tetto', shape: { type: 'rect', w: 5, h: 5 }, from: 20, size: 2 }]).issues.join(), /sospeso in aria/);
  assert.match(go([{ shape: { type: 'rect', w: 400, h: 30 }, size: 5 }]).issues.join(), /non sta nella stampante/);
  assert.match(go([base, { shape: { type: 'rect', w: 5 }, size: 1 }]).issues.join(), /manca «h»/);
  assert.match(go([base, { shape: { type: 'boh' }, size: 1 }]).issues.join(), /sconosciuta/);
  assert.match(go([base, { op: 'cut', shape: { type: 'rect', w: 99, h: 99 }, through: true }]).issues.join(), /vuoto/);
  assert.match(go([base, { shape: { type: 'rect', w: 30, h: 10 }, from: 15, size: 2 }, { shape: { type: 'rect', w: 2, h: 10, x: -14 }, from: 4, size: 12 }]).notes.join(), /senza appoggio.*2\d\d mm²/);
  assert.throws(() => go([{ shape: { type: 'rect', w: 'x', h: 2 }, size: 1 }]), /Nessuna parte/); assert.throws(() => compile({ parts: [] }, newDoc()), /nessuna parte/); assert.throws(() => compile(null, newDoc()));
  assert.throws(() => go([{ shape: { type: 'circle', d: 2 }, size: 1, repeat: { type: 'grid', nx: 100, ny: 100, dx: 1, dy: 1 } }]), /troppi volumi/);
  assert.ok(JSON.stringify(report(go([base]))).length < 2000);
});
test('modifica di un pezzo aperto: tiene, cambia, sposta ed elimina le parti', () => {
  const a = compile(JSON.parse(EXAMPLE_BRACKET), newDoc()), d = parseProject(JSON.stringify({ app: 'visualizzatore-3d', ...a.doc })), id = d.feats.map((f) => f.ent), txt = describe(d);
  assert.equal(txt.split('\n').length, 7); assert.match(txt, /"view":"side"/); assert.match(txt, /"name":"Rinforzo"/);
  const b = compile({ parts: [...id.slice(0, 2).map((ref) => ({ ref })), { ref: id[3], move: [0, 4] }, { op: 'cut', shape: { type: 'circle', x: 110, y: 104, d: 8 }, through: true }] }, d);
  assert.deepEqual(b.issues, []); assert.equal(b.doc.feats.length, 4); assert.equal(b.doc.ents[0].id, id[0]); assert.equal(b.doc.name, 'Staffa a L');
  const e = b.doc.ents.find((x) => x.id === id[3])!, o = d.ents.find((x) => x.id === id[3])!; assert.ok(e.t === 'circle' && o.t === 'circle'); near(e.c.y, o.c.y + 4);
  assert.equal(new Set([...b.doc.ents, ...b.doc.feats].map((x) => x.id)).size, 8);
  assert.match(compile({ parts: [{ ref: id[0] }, { ref: 999 }] }, d).issues.join(), /999 non esiste/);
  // cambiando la forma di una parte, la quota resta quella di prima
  const sh = compile({ parts: [{ ref: '*' }, { ref: id[2], shape: { type: 'rect', x: 120, y: 15, w: 6, h: 12 } }] }, d); near(sh.doc.feats[2].z, d.feats[2].z); assert.equal(sh.doc.feats[2].plane, 'side');
  // con "*" si scrive solo ciò che cambia, e l'ordine non si altera
  const k = compile({ parts: [{ ref: '*' }, { ref: id[0], size: 6 }, { ref: id[2], delete: true }, { name: 'Perno', shape: { type: 'circle', x: 110, y: 95, d: 8 }, size: 12 }] }, d);
  assert.deepEqual(k.issues, []); assert.deepEqual(k.doc.feats.map((f) => f.name), ['Base', 'Ala', ...d.feats.slice(3).map((f) => f.name), 'Perno']); near(k.doc.feats[0].h, 6);
  assert.equal(compile({ parts: JSON.stringify([{ ref: '*' }]) }, d).doc.feats.length, 7);
  // tutti gli esempi del programma si possono rileggere e tenere identici
  for (const x of EXAMPLES) { const q = x.make(), v0 = buildBody(q).volume, k = compile({ parts: [{ ref: '*' }] }, q); near(k.body.volume, v0, v0 * 1e-6 + 1e-3); assert.deepEqual(k.issues, [], x.name); assert.ok(describe(q).length > 50); }
});
test('ricalco: misure, buchi, ombre, trasparenza, riquadro e rilievo', () => {
  const flat = paint(400, 300, (x, y) => (ring(x, y) ? [20, 30, 90] : [250, 250, 250])), l = trace(flat, { w: 80 });
  assert.equal(l.length, 2); near(polyArea(l[0]), Math.PI * 1600, 15); near(polyArea(l[1]), -Math.PI * 400, 10); assert.ok(l[0].length < 200);
  // sfondo con ombra graduale e grana
  const shade = paint(400, 300, (x, y) => { const s = 235 - x * 0.18 - y * 0.12 + ((x * 7 + y * 13) % 9); return ring(x, y) ? [60, 40, 50] : [s, s, s - 8]; }), m = trace(shade, { w: 80 }); assert.equal(m.length, 2); near(polyArea(m[0]), Math.PI * 1600, 60);
  assert.equal(trace(paint(400, 300, (x, y) => [255, 255, 255, ring(x, y) ? 255 : 0]), { w: 80 }).length, 2);
  assert.equal(trace(flat, { w: 80 }, { fill: true }).length, 1); assert.equal(trace(flat, { h: 40 }, { crop: [25, 0, 50, 100] }).length > 0, true);
  assert.throws(() => trace(paint(100, 100, () => [200, 200, 200]), { w: 20 }), /non si distingue/);
  const b = go([{ shape: { type: 'rect', w: 90, h: 90 }, size: 2 }, { shape: { type: 'trace', image: 1, w: 80 }, from: 1.8, size: 1.2 }, { op: 'cut', shape: { type: 'trace', image: 1, w: 20 }, through: true }], {}, [flat]);
  assert.deepEqual(b.issues, []); near(b.body.volume, 8100 * 2 + Math.PI * 1200 - Math.PI * 100 * 2, 25);
  // cerchi concentrici: bersaglio con anello, vuoto e centro pieno
  const tgt = paint(400, 300, (x, y) => { const r = Math.hypot(x - 200, y - 150); return r < 100 && Math.floor(r / 20) % 2 === 0 ? [0, 0, 0] : [255, 255, 255]; }), t1 = go([{ shape: { type: 'trace', image: 1, w: 100 }, size: 2 }], {}, [tgt]);
  assert.equal(t1.doc.feats.length, 3); assert.equal(t1.body.parts, 3); near(t1.body.volume, Math.PI * (100 + 900 - 400 + 2500 - 1600) * 2, 40);
  const eng = go([{ shape: { type: 'rect', w: 110, h: 110 }, size: 3 }, { op: 'cut', shape: { type: 'trace', image: 1, w: 100 }, from: 2, size: 2 }], {}, [tgt]); near(eng.body.volume, 110 * 110 * 3 - Math.PI * 1500, 25); assert.deepEqual(eng.issues, []);
  near(go([{ shape: { type: 'rect', w: 40, h: 40 }, size: 2 }, { op: 'cut', shape: { type: 'rect', w: 20, h: 20, grow: -2 }, through: true }]).body.volume, (1600 - 256) * 2, 0.1);
  assert.match(go([{ shape: { type: 'rect', w: 9, h: 9 }, size: 2 }, { shape: { type: 'trace', image: 3, w: 20 }, size: 1 }], {}, [flat]).issues.join(), /immagine 3 non c'è/);
  // foto in rilievo a gradini: ogni soglia più scura sta sopra e dentro la precedente
  const ph = paint(200, 200, (x, y) => { const g = Math.min(255, Math.hypot(x - 100, y - 100) * 2.4); return [g, g, g]; }), r = go([{ shape: { type: 'rect', w: 84, h: 84 }, size: 1 }, ...[25, 40, 55, 70].map((dark, i) => ({ shape: { type: 'trace', image: 1, w: 80, dark, frame: true }, from: 0.8, size: 0.8 + i * 0.6 }))], {}, [ph]);
  assert.deepEqual(r.issues, []); assert.equal(r.body.parts, 1); near(r.size[2], 3.4);
  // con lo stesso riquadro i gradini si restringono e restano centrati uno sull'altro
  const bs = r.doc.ents.slice(1).map((e) => bbox(e)); bs.forEach((b, i) => { near((b.x0 + b.x1) / 2, 110, 0.3); if (i) assert.ok(b.x1 - b.x0 < bs[i - 1].x1 - bs[i - 1].x0 - 2); });
});
test('dalla descrizione al codice per la stampante', async () => {
  const b = compile({ ...JSON.parse(EXAMPLE_BRACKET), print: { supports: true, brim: true, infill: 35, material: 'petg', altro: 1 } }, newDoc());
  assert.deepEqual(b.print, { supports: true, adhesion: 'brim', infill: 35, material: 'petg', tempNozzle: 235, tempBed: 80, fan: 50, density: 1.27, priceKg: 24, minLayerTime: 10 });
  const s = { ...b.doc.print, ...b.print }, body = buildBody(b.doc), g = toGcode(await slice(body.solid, body.box, s, async () => {}), s, 'x'), sim = simulate(g.text);
  assert.equal(sim.bad, 0); assert.match(g.text, /M109 S235/); near(sim.box.maxY - sim.box.minY, 40, 0.6); assert.ok(sim.vols.SKIRT > 100);
});
test('buchi uniti al contorno: molti, vicini e allineati', () => {
  const sq = (x: number, y: number, a: number) => [{ x, y }, { x: x + a, y }, { x: x + a, y: y + a }, { x, y: y + a }];
  const h = Array.from({ length: 25 }, (_, i) => sq(2 + (i % 5) * 8, 2 + Math.floor(i / 5) * 8, 4)), o = withHoles(sq(0, 0, 40), h); near(polyArea(o), 1600 - 25 * 16, 1e-9);
  const d = newDoc(); d.ents.push({ id: 1, t: 'poly', closed: true, pts: o }); d.feats.push({ id: 2, ent: 1, kind: 'extrude', op: 'add', z: 0, h: 2, through: false, top: 100, twist: 0, edge: { type: 'none', size: 1, where: 'top' } });
  const b = buildBody(d); near(b.volume, 2400, 1e-3); assert.equal(b.solid.genus(), 25); assert.equal(b.parts, 1);
});
test('istruzioni e risposta', () => {
  assert.ok(RULES.length + WITH_TOOL.length < 14000 && RULES.length + AS_JSON.length < 14000); assert.ok(TOOL_TIP.length < 1000 && JSON.stringify(TOOL_SCHEMA).length < 4000);
  assert.deepEqual(readReply('Ecco:\n```json\n{"parts":[1]}\n```'), { parts: [1] }); assert.deepEqual(readReply('Ecco {"parts":[2]} fatto'), { parts: [2] }); assert.throws(() => readReply('non so'));
  const q = request('', [{ name: 'a.pdf, pagina 1', mm: [297, 210], text: '10,20: Ø5' }], ['ingrandimento'], [220, 220, 250], ''); assert.match(q, /Costruisci il pezzo/); assert.match(q, /297 × 210/); assert.match(q, /Immagine 2: ingrandimento/); assert.match(q, /Ø5/);
});
