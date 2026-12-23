import type { PrintSettings } from './types.ts';
import type { Outline, PathType, Sliced, TPath } from './slicer.ts';

export const PATH_TYPES: PathType[] = ['outer', 'inner', 'solid', 'infill', 'gap', 'skirt', 'support'];
// nomi in stile Cura: li riconoscono i visualizzatori di G-code più diffusi
const LABEL: Record<PathType, string> = { outer: 'WALL-OUTER', inner: 'WALL-INNER', solid: 'SKIN', infill: 'FILL', gap: 'WALL-INNER', skirt: 'SKIRT', support: 'SUPPORT' };

export interface Preview {
  /** Estrusioni: x0,y0,z,x1,y1,z per segmento, in coordinate del piatto (origine in basso a sinistra). */
  pos: Float32Array; type: Uint8Array; layerStart: number[];
  travel: Float32Array; travelStart: number[];
}
export interface GcodeResult {
  text: string; preview: Preview;
  time: number; filament: number; weight: number; cost: number;
  layers: number; typeTime: Record<PathType | 'travel', number>;
  size: [number, number, number]; warnings: string[];
}

const num = (n: number, d: number) => { const k = 10 ** d, r = Math.round(n * k) / k; return Object.is(r, -0) ? '0' : String(r); };
export const hms = (s: number) => { const m = Math.round(s / 60), h = Math.floor(m / 60); return h ? `${h} h ${m % 60} min` : m ? `${m} min` : `${Math.round(s)} s`; };

export function fillTemplate(code: string, s: PrintSettings): string {
  const o = s.originCenter ? { x: s.bedX / 2, y: s.bedY / 2 } : { x: 0, y: 0 };
  const y2 = Math.min(s.bedY - 20, 180), k = (0.45 * 0.28) / (Math.PI * (s.filamentD / 2) ** 2);
  const vars: Record<string, string> = {
    nozzle: num(s.tempNozzle, 0), bed: num(s.tempBed, 0),
    px1: num(2 - o.x, 2), px2: num(2.4 - o.x, 2), py1: num(20 - o.y, 2), py2: num(y2 - o.y, 2),
    e1: num((y2 - 20) * k, 2), e2: num(2 * (y2 - 20) * k, 2),
    parkx: num(-o.x, 2), parky: num(s.bedY - 20 - o.y, 2),
  };
  return code.replace(/\{(\w+)\}/g, (m, key) => vars[key] ?? m);
}

/** Pianificatore semplificato (accelerazione costante, rallentamento in curva) per stimare la durata. */
class Clock {
  private l: number[] = []; private v: number[] = []; private x: number[] = []; private y: number[] = []; private t: number[] = [];
  private accel: number;
  extra = 0;
  constructor(accel: number) { this.accel = Math.max(50, accel); }
  move(l: number, v: number, ux: number, uy: number, tag: number) { this.l.push(l); this.v.push(v); this.x.push(ux); this.y.push(uy); this.t.push(tag); }
  run(tags: number): { total: number; by: number[] } {
    const n = this.l.length, a = this.accel, J = 8, e = new Float64Array(n + 1), by = Array(tags).fill(0);
    for (let i = 1; i < n; i++) {
      const j = Math.hypot(this.x[i] * this.v[i] - this.x[i - 1] * this.v[i - 1], this.y[i] * this.v[i] - this.y[i - 1] * this.v[i - 1]);
      e[i] = Math.min(this.v[i], this.v[i - 1]) * (j > J ? J / j : 1);
    }
    for (let i = n - 1; i >= 0; i--) e[i] = Math.min(e[i], Math.sqrt(e[i + 1] ** 2 + 2 * a * this.l[i]));
    let total = this.extra;
    for (let i = 0; i < n; i++) {
      e[i + 1] = Math.min(e[i + 1], Math.sqrt(e[i] ** 2 + 2 * a * this.l[i]));
      const v0 = e[i], v1 = e[i + 1], top = Math.min(this.v[i], Math.sqrt((2 * a * this.l[i] + v0 * v0 + v1 * v1) / 2));
      const d = (2 * top * top - v0 * v0 - v1 * v1) / (2 * a), t = (2 * top - v0 - v1) / a + Math.max(0, this.l[i] - d) / top;
      total += t; by[this.t[i]] += t;
    }
    return { total, by };
  }
}

const crosses = (outlines: Outline[], ax: number, ay: number, bx: number, by: number): boolean => {
  const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), y0 = Math.min(ay, by), y1 = Math.max(ay, by), dx = bx - ax, dy = by - ay;
  for (const o of outlines) {
    if (o.x0 > x1 || o.x1 < x0 || o.y0 > y1 || o.y1 < y0) continue;
    const E = o.e;
    for (let i = 0; i < E.length; i += 4) {
      const cx = E[i], cy = E[i + 1], ex = E[i + 2], ey = E[i + 3];
      if ((cx < x0 && ex < x0) || (cx > x1 && ex > x1) || (cy < y0 && ey < y0) || (cy > y1 && ey > y1)) continue;
      const s1 = dx * (cy - ay) - dy * (cx - ax), s2 = dx * (ey - ay) - dy * (ex - ax);
      if (s1 > 0 === s2 > 0) continue;
      const t1 = (ex - cx) * (ay - cy) - (ey - cy) * (ax - cx), t2 = (ex - cx) * (by - cy) - (ey - cy) * (bx - cx);
      if (t1 > 0 !== t2 > 0) return true;
    }
  }
  return false;
};

export function toGcode(sl: Sliced, s: PrintSettings, name: string): GcodeResult {
  const out: string[] = [], area = Math.PI * (s.filamentD / 2) ** 2, flow = s.flow / 100;
  const ox = s.originCenter ? -s.bedX / 2 : 0, oy = s.originCenter ? -s.bedY / 2 : 0;
  const pos: number[] = [], type: number[] = [], layerStart: number[] = [], travel: number[] = [], travelStart: number[] = [];
  const TRAVEL = PATH_TYPES.length, clock = new Clock(s.accel);
  let x = 0, y = 0, z = 0, F = 0, E = 0, back = false, placed = false;

  const speedOf = (t: PathType, first: boolean) => first ? s.speedFirst
    : t === 'outer' ? s.speedOuter : t === 'gap' ? s.speedOuter : t === 'solid' ? s.speedPrint * 0.85 : t === 'support' ? s.speedPrint * 0.9 : s.speedPrint;
  const fcode = (v: number) => { const f = Math.round(v * 60); if (f === F) return ''; F = f; return ` F${f}`; };
  const lenOf = (p: TPath) => { let l = 0; const n = p.pts.length / 2; for (let i = 0; i < (p.closed ? n : n - 1); i++) { const j = ((i + 1) % n) * 2; l += Math.hypot(p.pts[j] - p.pts[i * 2], p.pts[j + 1] - p.pts[i * 2 + 1]); } return l; };
  const retract = () => { if (back || s.retract <= 0) return; out.push(`G1${fcode(s.retractSpeed)} E-${num(s.retract, 3)}`); back = true; clock.extra += s.retract / s.retractSpeed; };
  const restore = () => { if (!back) return; out.push(`G1${fcode(s.retractSpeed)} E${num(s.retract, 3)}`); back = false; clock.extra += s.retract / s.retractSpeed; };

  sl.layers.forEach((L, li) => {
    const first = li === 0, all = [...L.pre, ...L.islands.flat()];
    layerStart.push(type.length); travelStart.push(travel.length / 6);
    out.push(`;LAYER:${li}`);
    // strati piccoli: rallenta per dare tempo alla plastica di raffreddarsi
    const quick = all.reduce((t, p) => t + lenOf(p) / speedOf(p.type, first), 0), slow = first || quick >= s.minLayerTime ? 1 : quick / s.minLayerTime;
    if (li === 0) out.push('M107');
    if (li === 1 && s.fan > 0) out.push(`M106 S${Math.round((s.fan / 100) * 255)}`);
    let label = '';
    const zNew = L.z;
    let zDone = false;

    const go = (px: number, py: number) => {
      const d = Math.hypot(px - x, py - y);
      if (zDone && d < 1e-3) return;
      const jump = !placed || (d > 1.5 && (!zDone || crosses(L.edges, x, y, px, py)));
      if (jump && placed) retract();
      const hop = jump && placed && s.zhop > 0 ? s.zhop : 0;
      const zMove = (h: number) => out.push(`G0${fcode(10)} Z${num(zNew + h, 3)}`);
      if (placed && (!zDone || hop)) zMove(hop);
      out.push(`G0${fcode(s.speedTravel)} X${num(px + ox, 3)} Y${num(py + oy, 3)}`);
      // al primo spostamento scende solo una volta arrivato, per non strisciare sul piatto
      if (!placed || hop) zMove(0);
      if (placed && d > 1e-6) { travel.push(x, y, zNew, px, py, zNew); clock.move(d, s.speedTravel, (px - x) / d, (py - y) / d, TRAVEL); }
      restore();
      x = px; y = py; z = zNew; zDone = true; placed = true;
    };
    const run = (p: TPath) => {
      const n = p.pts.length / 2, ti = PATH_TYPES.indexOf(p.type), v = Math.max(8, speedOf(p.type, first) * slow);
      go(p.pts[0], p.pts[1]);
      if (label !== LABEL[p.type]) { label = LABEL[p.type]; out.push(`;TYPE:${label}`); }
      for (let i = 0; i < (p.closed ? n : n - 1); i++) {
        const j = ((i + 1) % n) * 2, nx = p.pts[j], ny = p.pts[j + 1], d = Math.hypot(nx - x, ny - y);
        if (d < 1e-3) continue;
        const w = Array.isArray(p.w) ? p.w[i] : p.w, e = (d * w * L.h * flow) / area;
        out.push(`G1${fcode(v)} X${num(nx + ox, 3)} Y${num(ny + oy, 3)} E${num(e, 5)}`);
        E += e;
        pos.push(x, y, z, nx, ny, z); type.push(ti);
        clock.move(d, v, (nx - x) / d, (ny - y) / d, ti);
        x = nx; y = ny;
      }
    };
    L.pre.forEach(run);
    const left = L.islands.filter((i) => i.length);
    while (left.length) {
      let b = 0, bd = Infinity;
      left.forEach((l, i) => { const d = Math.hypot(l[0].pts[0] - x, l[0].pts[1] - y); if (d < bd) { bd = d; b = i; } });
      left.splice(b, 1)[0].forEach(run);
    }
  });
  layerStart.push(type.length); travelStart.push(travel.length / 6);

  const { total, by } = clock.run(TRAVEL + 1), weight = (E * area * s.density) / 1000, cost = (weight / 1000) * s.priceKg;
  const typeTime = Object.fromEntries([...PATH_TYPES, 'travel'].map((t, i) => [t, by[i]])) as GcodeResult['typeTime'];
  const clean = name.replace(/[^\x20-\x7e\u00c0-\u00ff]/g, '');
  const text = [
    ';FLAVOR:Marlin',
    `;TIME:${Math.round(total)}`,
    `;Filament used: ${num(E / 1000, 4)}m`,
    `;Layer height: ${s.layerH}`,
    `;Generato da Visualizzatore 3D - ${clean}`,
    `;Dimensioni: ${sl.size.map((q) => num(q, 2)).join(' x ')} mm`,
    `;Durata stimata: ${hms(total)}, filamento ${num(weight, 1)} g (${s.material.toUpperCase()})`,
    `;Ugello ${s.nozzle} mm a ${s.tempNozzle} C, piatto a ${s.tempBed} C, riempimento ${s.infill}%`,
    ';--- avvio ---', fillTemplate(s.startCode, s),
    ';--- pezzo ---', 'G21', 'G90', 'M83 ; estrusore relativo', 'G92 E0',
    `;LAYER_COUNT:${sl.layers.length}`,
    ...out,
    ';--- fine ---', fillTemplate(s.endCode, s), ';End of Gcode', '',
  ].join('\n');
  return {
    text, time: total, filament: E, weight, cost, layers: sl.layers.length, typeTime, size: sl.size, warnings: sl.warnings,
    preview: { pos: new Float32Array(pos), type: new Uint8Array(type), layerStart, travel: new Float32Array(travel), travelStart },
  };
}
