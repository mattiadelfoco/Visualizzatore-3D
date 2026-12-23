import type { Doc, Entity, Feature, NewEntity } from '../src/types.ts';
import { newDoc } from '../src/presets.ts';
import { rectPts } from '../src/entities.ts';

export const NO_EDGE = { type: 'none', size: 0, where: 'both' } as const;
export function make(items: [NewEntity, Partial<Feature>?][], print: Partial<Doc['print']> = {}): Doc {
  const d = newDoc();
  Object.assign(d.print, print);
  for (const [e, f] of items) {
    const id = d.nextId++;
    d.ents.push({ ...e, id } as Entity);
    if (f) d.feats.push({ id: d.nextId++, ent: id, kind: 'extrude', op: 'add', z: 0, h: 10, through: false, top: 100, twist: 0, edge: { ...NO_EDGE }, ...f });
  }
  return d;
}
export const rect = (x: number, y: number, w: number, h: number): NewEntity => ({ t: 'poly', closed: true, pts: rectPts(x, y, x + w, y + h) });
export const circle = (x: number, y: number, r: number): NewEntity => ({ t: 'circle', c: { x, y }, r });

/** Interprete minimo di G-code: segue la testina e somma la plastica estrusa, come farebbe la stampante. */
export function simulate(text: string, filamentD = 1.75) {
  const body = text.slice(text.indexOf(';--- pezzo ---'), text.indexOf(';--- fine ---'));
  let x = 0, y = 0, z = 0, f = 0, e = 0, type = '', layer = -1, minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, vol = 0, bad = 0, tank = 0;
  const vols: Record<string, number> = {}, perLayer: number[] = [], zs: number[] = [];
  const A = Math.PI * (filamentD / 2) ** 2;
  for (const line of body.split('\n')) {
    if (line.startsWith(';LAYER:')) { layer = +line.slice(7); perLayer.push(0); continue; }
    if (line.startsWith(';TYPE:')) { type = line.slice(6); continue; }
    const c = line.split(';')[0].trim();
    if (!c || !/^G[01] /.test(c)) continue;
    const w = Object.fromEntries(c.split(' ').slice(1).map((t) => [t[0], +t.slice(1)]));
    if (Object.values(w).some((v) => !Number.isFinite(v))) bad++;
    const nx = w.X ?? x, ny = w.Y ?? y;
    if (w.F) f = w.F;
    if (w.Z !== undefined) z = w.Z;
    if (w.E !== undefined) {
      if (w.X === undefined && w.Y === undefined) tank += w.E;
      else {
        if (Math.abs(tank) > 1e-6) bad++; // estrude mentre il filamento è ritratto
        if (w.E <= 0 || !f) bad++;
        e += w.E; vol += w.E * A; vols[type] = (vols[type] ?? 0) + w.E * A; perLayer[layer] += w.E * A;
        if (type !== 'SKIRT') { minX = Math.min(minX, x, nx); maxX = Math.max(maxX, x, nx); minY = Math.min(minY, y, ny); maxY = Math.max(maxY, y, ny); }
        zs[layer] = z;
      }
    }
    x = nx; y = ny;
  }
  return { e, vol, vols, perLayer, zs, bad, box: { minX, maxX, minY, maxY }, partVol: vol - (vols.SKIRT ?? 0) };
}
