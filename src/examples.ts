import type { Doc, Entity, Feature, NewEntity, V } from './types.ts';
import { newDoc } from './presets.ts';
import { rectPts } from './entities.ts';
import { TAU, polar, v } from './geom.ts';
import { cornerPoly, filletF } from './commands.ts';

type F = Partial<Feature>;
const build = (name: string, items: [NewEntity, F?][]): Doc => {
  const d = newDoc(); d.name = name;
  const id = () => d.nextId++;
  for (const [e, f] of items) { const n = { ...e, id: id() } as Entity; d.ents.push(n); if (f) d.feats.push({ id: id(), ent: n.id, kind: 'extrude', op: 'add', z: 0, h: 10, through: false, top: 100, twist: 0, edge: { type: 'none', size: 1, where: 'top' }, ...f }); }
  return d;
};
const rounded = (x: number, y: number, w: number, h: number, r: number): NewEntity => { let e: Entity = { id: 0, t: 'poly', closed: true, pts: rectPts(x, y, x + w, y + h) }; for (let i = 3; i >= 0; i--) e = cornerPoly(e as Extract<Entity, { t: 'poly' }>, i, filletF(r)) ?? e; return e; };
const circle = (x: number, y: number, r: number): NewEntity => ({ t: 'circle', c: v(x, y), r });
const poly = (pts: V[]): NewEntity => ({ t: 'poly', closed: true, pts });
const ngon = (c: V, r: number, n: number) => poly(Array.from({ length: n }, (_, i) => polar(c, r, (i * TAU) / n)));

export const EXAMPLES: { id: string; name: string; tip: string; make: () => Doc }[] = [
  {
    id: 'staffa', name: 'Staffa con fori', tip: 'Piastra raccordata, fori svasati, rinforzo', make: () => {
      const cut: F = { op: 'cut', through: true, edge: { type: 'chamfer', size: 1.6, where: 'top' } };
      return build('Staffa con fori', [
        [rounded(70, 80, 80, 50, 8), { h: 5 }],
        [rounded(70, 122, 80, 8, 3.9), { h: 28 }],
        [circle(110, 101, 12), { h: 14, edge: { type: 'chamfer', size: 1, where: 'top' } }],
        [circle(82, 92, 2.6), cut], [circle(138, 92, 2.6), cut],
        [circle(110, 101, 7), { op: 'cut', through: true }],
        [{ t: 'dim', a: v(70, 80), b: v(150, 80), axis: 'h', off: -12 }], [{ t: 'dim', a: v(70, 80), b: v(70, 130), axis: 'v', off: -12 }],
        [{ t: 'dim', a: v(82, 92), b: v(138, 92), axis: 'h', off: -31 }], [{ t: 'rdim', c: v(110, 101), r: 12, ang: 0.6, dia: true }],
      ]);
    },
  },
  {
    id: 'targhetta', name: 'Portachiavi con scritta', tip: 'Testo in rilievo su una base arrotondata', make: () => build('Portachiavi', [
      [rounded(75, 98, 72, 24, 11.9), { h: 3, edge: { type: 'round', size: 0.8, where: 'top' } }],
      [circle(85, 110, 3), { op: 'cut', through: true }],
      [{ t: 'text', p: v(94, 105), h: 10, rot: 0, s: 'Italia' }, { h: 4.2 }],
    ]),
  },
  {
    id: 'vaso', name: 'Vaso ritorto', tip: 'Esagono con torsione, pareti sottili', make: () => {
      const c = v(110, 110), t: F = { h: 90, twist: 60, top: 125 };
      return build('Vaso ritorto', [[ngon(c, 32, 6), t], [ngon(c, 30, 6), { ...t, op: 'cut' }], [ngon(c, 31, 6), { h: 1.8, twist: 1.2, top: 100.5 }]]);
    },
  },
  {
    id: 'pomello', name: 'Pomello', tip: 'Profilo fatto girare attorno a un asse', make: () => build('Pomello', [
      [{ t: 'poly', closed: true, pts: [v(110, 80), v(121, 80), v(121, 83), { ...v(117, 88), b: 0 }, v(117, 96), { ...v(126, 105), b: 0.35 }, { ...v(119, 116), b: 0.12 }, v(110, 118)] }, { kind: 'revolve', axis: [v(110, 75), v(110, 125)] }],
      [ngon(v(110, 75), 4.1, 6), { op: 'cut', z: 0, h: 9 }],
    ]),
  },
];
