import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { buildBody, insertFeature, loadKernel, toSTL } from '../src/solid.ts';
import { slice } from '../src/slicer.ts';
import { toGcode } from '../src/gcode.ts';
import type { Doc } from '../src/types.ts';
import { circle, make, rect, simulate } from './helpers.ts';

before(() => loadKernel());
const near = (a: number, b: number, rel: number, msg = '') => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${msg} ${a} ≈ ${b} (±${rel * 100}%)`);
async function print(d: Doc) {
  const b = buildBody(d);
  assert.deepEqual(b.errors, []);
  const sl = await slice(b.solid, b.box, d.print, async () => {});
  const g = toGcode(sl, d.print, d.name);
  return { b, sl, g, sim: simulate(g.text, d.print.filamentD) };
}

test('cubo pieno: la plastica estrusa corrisponde al volume', async () => {
  const { b, sim, g } = await print(make([[rect(0, 0, 20, 20), { h: 20 }]], { infill: 100 }));
  near(b.volume, 8000, 1e-6);
  assert.equal(sim.bad, 0);
  near(sim.partVol, 8000, 0.03, 'volume estruso');
  near(sim.box.maxX - sim.box.minX, 20 - 0.45, 1e-3, 'ingombro X');
  near((sim.box.maxX + sim.box.minX) / 2, 110, 1e-3, 'centrato sul piatto');
  near(sim.zs.at(-1)!, 20, 0.01, 'quota ultimo strato');
  assert.ok(g.time > 600 && g.time < 7200, `tempo ${g.time}`);
});

test('riempimento 20%: usa meno materiale ma fondo e tetto restano pieni', async () => {
  const { sim } = await print(make([[rect(0, 0, 40, 40), { h: 20 }]]));
  const full = 1600 * 0.2;
  near(sim.perLayer[2], full, 0.04, 'strato di fondo');
  near(sim.perLayer.at(-1)!, full, 0.04, 'ultimo strato');
  const wall = (1600 - (40 - 2.7) ** 2) * 0.2, mid = sim.perLayer[50];
  near(mid, wall + (full - wall) * 0.2, 0.06, 'strato intermedio');
});

test('piastra con foro passante', async () => {
  const d = make([[rect(0, 0, 40, 30), { h: 5 }], [circle(20, 15, 5), { op: 'cut', through: true }]], { infill: 100 });
  const { b, sim } = await print(d);
  near(b.volume, 5 * (1200 - Math.PI * 25), 1e-3);
  assert.equal(sim.bad, 0);
  near(sim.partVol, b.volume, 0.03);
});

test('pareti sottili: spessori da 0,3 a 2 mm riempiti senza eccessi', async () => {
  for (const t of [0.3, 0.4, 0.5, 0.6, 0.8, 1, 1.2, 1.5, 2]) {
    const { b, sim } = await print(make([[rect(0, 0, 40, t), { h: 5 }]], { adhesion: 'none' }));
    near(sim.partVol, b.volume, t < 0.5 ? 0.14 : 0.13, `spessore ${t}`);
  }
});

test('troppo sottile: avvisa', async () => {
  const { sl } = await print(make([[rect(0, 0, 40, 0.2), { h: 5 }], [rect(0, 10, 10, 10), { h: 5 }]]));
  assert.ok(sl.warnings.some((w) => w.includes('sottili')));
});

test('foro disegnato prima della piastra', () => {
  const d = make([[circle(20, 15, 5), { op: 'cut', through: true }], [rect(0, 0, 40, 30)]]);
  insertFeature(d, { ...d.feats[0], id: 99, ent: d.ents[1].id, op: 'add', through: false, h: 5 });
  assert.equal(d.feats[0].id, 99);
  near(buildBody(d).volume, 5 * (1200 - Math.PI * 25), 1e-3);
});

test('forme: cono, cupola, sfera, torsione, smusso, rivoluzione', () => {
  const V = (e: Parameters<typeof make>[0]) => { const b = buildBody(make(e)); assert.deepEqual(b.errors, []); return b; };
  near(V([[circle(0, 0, 10), { h: 30, top: 0 }]]).volume, Math.PI * 1000, 5e-3, 'cono');
  near(V([[circle(5, 5, 10), { kind: 'dome' }]]).volume, (2 / 3) * Math.PI * 1000, 1e-2, 'cupola');
  const s = V([[circle(0, 0, 10), { kind: 'sphere', z: 3 }]]);
  near(s.volume, (4 / 3) * Math.PI * 1000, 1e-2, 'sfera'); near(s.box.min[2], 3, 1e-6);
  near(V([[rect(10, 10, 20, 20), { h: 20, twist: 90 }]]).volume, 8000, 5e-3, 'torsione');
  near(V([[rect(0, 0, 20, 20), { h: 10, edge: { type: 'chamfer', size: 1, where: 'top' } }]]).volume, 4000 - (20 * 4 * 0.5 - 4 / 3), 2e-3, 'smusso');
  near(V([[rect(0, 0, 20, 20), { h: 10, edge: { type: 'chamfer', size: 1, where: 'both' } }]]).volume, 4000 - 2 * (40 - 4 / 3), 1e-4, 'smusso doppio');
  near(V([[circle(0, 0, 10), { h: 20, edge: { type: 'round', size: 10, where: 'both' } }]]).volume, (4 / 3) * Math.PI * 1000, 0.02, 'cilindro arrotondato fino a sfera');
  // svasatura: cilindro r=2 più tronco di cono da 2 a 3,5 mm negli ultimi 1,5 mm
  near(4 * 400 - V([[rect(0, 0, 20, 20), { h: 4 }], [circle(10, 10, 2), { op: 'cut', through: true, edge: { type: 'chamfer', size: 1.5, where: 'top' } }]]).volume, Math.PI * 4 * 2.5 + (Math.PI * 1.5 * (4 + 7 + 12.25)) / 3, 5e-3, 'svasatura');
  // smusso più grande di quanto i rami sottili sopportano: si usa il metodo a gradini senza errori
  assert.ok(V([[{ t: 'poly', closed: true, pts: [[0, 0], [30, 0], [30, 3], [16, 3], [16, 30], [0, 30]].map(([x, y]) => ({ x, y })) }, { h: 10, edge: { type: 'chamfer', size: 2, where: 'top' } }]]).volume > 3000);
  // rettangolo 5×20 a distanza 10 dall'asse: anello con raggi 10 e 15
  const r = V([[rect(10, 0, 5, 20), { kind: 'revolve', axis: [{ x: 0, y: 0 }, { x: 0, y: 50 }] }]]);
  near(r.volume, Math.PI * (225 - 100) * 20, 3e-3, 'rivoluzione'); near(r.box.max[2], 20, 1e-6);
  const l = V([[rect(-15, 0, 5, 20), { kind: 'revolve', z: 2, axis: [{ x: 0, y: 0 }, { x: 0, y: 50 }] }]]);
  near(l.volume, Math.PI * 125 * 20, 3e-3, 'rivoluzione a sinistra'); near(l.box.min[2], 2, 1e-6);
});

test('sbalzi: avviso senza supporti, colonna con i supporti', async () => {
  const T = () => make([[rect(0, 0, 10, 10), { h: 20 }], [rect(-15, 0, 40, 10), { h: 3, z: 20 }]]);
  const a = await print(T());
  assert.ok(a.sl.warnings.some((w) => w.includes('sbalzi')));
  const d = T(); d.print.supports = true;
  const b = await print(d);
  assert.ok(b.sim.vols.SUPPORT > 200, 'supporti presenti');
  assert.equal(b.sim.bad, 0);
  const f = make([[rect(0, 0, 10, 10), { h: 5 }], [rect(30, 0, 10, 10), { h: 5, z: 10 }]]);
  assert.ok((await print(f)).sl.warnings.some((w) => w.includes('nel vuoto')));
});

test('sfera: piramide di strati diversi, volume pieno coerente', async () => {
  const { b, sim } = await print(make([[circle(0, 0, 12), { kind: 'dome' }]], { infill: 100 }));
  assert.equal(sim.bad, 0);
  near(sim.partVol, b.volume, 0.05);
});

test('testo in rilievo', async () => {
  const { b, sim, sl } = await print(make([[rect(0, 0, 70, 20), { h: 2 }], [{ t: 'text', p: { x: 5, y: 6 }, h: 8, rot: 0, s: 'Città 8' }, { z: 2, h: 1.2 }]], { infill: 100 }));
  assert.ok(b.volume > 2800);
  assert.equal(sim.bad, 0);
  near(sim.partVol, b.volume, 0.05);
  assert.deepEqual(sl.warnings, []);
});

test('fuori misura: errore chiaro', async () => {
  await assert.rejects(print(make([[rect(0, 0, 300, 20), { h: 5 }]])), /non entra nel piatto/);
  await assert.rejects(print(make([[rect(0, 0, 20, 20), { h: 500 }]])), /alto 500/);
  await assert.rejects(print(make([[rect(-10, 0, 20, 20), { h: 5 }]], { center: false })), /fuori dal piatto/);
});

test('origine al centro (stampanti delta)', async () => {
  const { sim, g } = await print(make([[rect(0, 0, 20, 20), { h: 2 }]], { originCenter: true }));
  assert.ok(Math.abs(sim.box.minX + sim.box.maxX) < 0.01);
  assert.ok(!/\{\w+\}/.test(g.text), 'segnaposto sostituiti');
});

test('STL chiuso e con volume corretto', () => {
  const b = buildBody(make([[rect(0, 0, 20, 20), { h: 10, z: 5 }], [circle(10, 10, 4), { op: 'cut', through: true }]]));
  const s = toSTL(b, 'prova'), d = new DataView(s.buffer), n = d.getUint32(80, true);
  assert.equal(s.length, 84 + 50 * n);
  let vol = 0, minZ = Infinity; const edges = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const p = [0, 1, 2].map((k) => [0, 1, 2].map((j) => d.getFloat32(84 + i * 50 + 12 + k * 12 + j * 4, true)));
    p.forEach((q) => (minZ = Math.min(minZ, q[2])));
    vol += (p[0][0] * (p[1][1] * p[2][2] - p[1][2] * p[2][1]) - p[0][1] * (p[1][0] * p[2][2] - p[1][2] * p[2][0]) + p[0][2] * (p[1][0] * p[2][1] - p[1][1] * p[2][0])) / 6;
    for (let k = 0; k < 3; k++) { const a = p[k].join(), c = p[(k + 1) % 3].join(); edges.set(a + '|' + c, (edges.get(a + '|' + c) ?? 0) + 1); }
  }
  near(vol, b.volume, 1e-4); assert.equal(minZ, 0);
  for (const k of edges.keys()) { const [a, c] = k.split('|'); assert.ok(edges.has(c + '|' + a), 'spigolo aperto'); }
});
