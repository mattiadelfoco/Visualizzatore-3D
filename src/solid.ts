import Module from 'manifold-3d';
import type { CrossSection, Manifold, Mat4 } from 'manifold-3d';
import type { Doc, Edge, Entity, Feature, Plane, V } from './types.ts';
import { bbox, outline, visible } from './entities.ts';
import { cross, dot, inPoly, sub, unit } from './geom.ts';

type Wasm = Awaited<ReturnType<typeof Module>>;
let W: Wasm;

export async function loadKernel(wasmBinary?: Uint8Array): Promise<void> {
  if (W) return;
  W = await (Module as any)(wasmBinary ? { wasmBinary } : undefined);
  W.setup();
}
export const kernel = () => W;

export type Loop = [number, number][];
export const region = (loops: Loop[] | V[][]): CrossSection =>
  W.CrossSection.evenOdd(loops.map((l) => l.map((p) => (Array.isArray(p) ? p : [p.x, p.y]) as [number, number])));

export interface Body {
  /** Triangoli già separati per volume, così la vista 3D può evidenziarli. */
  mesh: { pos: Float32Array; tri: Uint32Array; runs: { feat: number; from: number; to: number }[] };
  solid: Manifold;
  box: { min: number[]; max: number[] };
  volume: number;
  parts: number;
  errors: { feat: number; msg: string }[];
}

/** Trasla liberando subito la memoria WASM dell'originale. */
const mv = (m: Manifold, x: number, y: number, z: number) => { const r = m.translate(x, y, z); m.delete(); return r; };

/** Sposta i vertici lungo la bisettrice; null se la forma collassa e serve un vero offset. */
function insetLoops(loops: Loop[], d: number): Loop[] | null {
  const out: Loop[] = [];
  for (const l of loops) {
    const n = l.length, r: Loop = [];
    for (let i = 0; i < n; i++) {
      const p = l[(i + n - 1) % n], c = l[i], q = l[(i + 1) % n];
      const a = Math.hypot(c[0] - p[0], c[1] - p[1]), e = Math.hypot(q[0] - c[0], q[1] - c[1]);
      const n1 = [-(c[1] - p[1]) / a, (c[0] - p[0]) / a], n2 = [-(q[1] - c[1]) / e, (q[0] - c[0]) / e], k = 1 + n1[0] * n2[0] + n1[1] * n2[1];
      if (!(k > 0.15)) return null;
      r.push([c[0] + ((n1[0] + n2[0]) * d) / k, c[1] + ((n1[1] + n2[1]) * d) / k]);
    }
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; if ((r[j][0] - r[i][0]) * (l[j][0] - l[i][0]) + (r[j][1] - r[i][1]) * (l[j][1] - l[i][1]) <= 0) return null; }
    out.push(r);
  }
  return out;
}

/** Solido con pareti che seguono anelli di quota e rientro crescenti: smussi e raccordi lisci. */
function loft(cs: CrossSection, rings: { z: number; inset: number }[]): Manifold | null {
  const base = cs.toPolygons() as Loop[], worst = rings.reduce((m, r) => (Math.abs(r.inset) > Math.abs(m) ? r.inset : m), 0);
  const at = rings.map((r) => insetLoops(base, r.inset));
  if (at.some((l) => !l)) return null;
  // se l'offset vero ha un'area diversa, i contorni si sono incrociati
  const exact = cs.offset(-worst, 'Miter', 10), got = region(insetLoops(base, worst)!), bad = Math.abs(exact.area() - got.area()) > 1e-3 * cs.area() + 1e-3;
  exact.delete(); got.delete();
  if (bad) return null;
  const pos: number[] = [], tri: number[] = [], N = base.reduce((t, l) => t + l.length, 0);
  at.forEach((loops, i) => loops!.forEach((l) => l.forEach((p) => pos.push(p[0], p[1], rings[i].z))));
  for (let i = 0; i + 1 < rings.length; i++) {
    let o = 0;
    for (const l of base) { for (let k = 0; k < l.length; k++) { const a = i * N + o + k, b = i * N + o + ((k + 1) % l.length); tri.push(a, b, b + N, a, b + N, a + N); } o += l.length; }
  }
  const last = (rings.length - 1) * N;
  for (const t of W.triangulate(at[0]!)) tri.push(t[2], t[1], t[0]);
  for (const t of W.triangulate(at[rings.length - 1]!)) tri.push(last + t[0], last + t[1], last + t[2]);
  try {
    const m = new W.Manifold(new W.Mesh({ numProp: 3, vertProperties: new Float32Array(pos), triVerts: new Uint32Array(tri) }));
    if (m.status() === 'NoError' && m.volume() > 0) return m;
    m.delete();
  } catch { /* forma non valida: si usa il metodo a gradini */ }
  return null;
}

function withEdges(cs: CrossSection, z: number, h: number, edge: Edge, op: Feature['op']): Manifold {
  const both = edge.where === 'both', top = edge.where !== 'bottom', bot = edge.where !== 'top';
  const size = Math.min(edge.size, both ? h / 2 : h), n = Math.min(40, Math.max(4, Math.ceil(size / 0.1)));
  const sg = op === 'add' ? 1 : -1, steps = edge.type === 'chamfer' ? 1 : 10;
  // profilo del bordo: distanza dalla faccia → rientro
  const prof = Array.from({ length: steps + 1 }, (_, i) => { const a = (i / steps) * (Math.PI / 2); return edge.type === 'chamfer' ? { t: i * size, d: (1 - i) * size } : { t: size * (1 - Math.cos(a)), d: size * (1 - Math.sin(a)) }; });
  const rings = [...(bot ? prof.map((q) => ({ z: z + q.t, inset: sg * q.d })) : [{ z, inset: 0 }]), ...(top ? prof.map((q) => ({ z: z + h - q.t, inset: sg * q.d })).reverse() : [{ z: z + h, inset: 0 }])].filter((r, i, l) => !i || r.z - l[i - 1].z > 1e-5);
  const smooth = loft(cs, rings);
  if (smooth) return smooth;
  const slabs: Manifold[] = [];
  // solette annidate: ogni gradino è più largo e più corto del precedente
  for (let k = 0; k <= n; k++) {
    const t = (k / n) * size, tm = Math.min(size, ((k + 0.5) / n) * size), u = size - tm;
    const inset = k === n ? 0 : edge.type === 'chamfer' ? u : size - Math.sqrt(size * size - u * u);
    const z0 = z + (bot ? t : 0), z1 = z + h - (top ? t : 0);
    if (z1 - z0 < 1e-4) continue;
    const c = inset > 1e-6 ? cs.offset(op === 'add' ? -inset : inset, 'Miter', 2) : cs;
    if (!c.isEmpty()) { slabs.push(mv(c.extrude(z1 - z0), 0, 0, z0)); }
    if (c !== cs) c.delete();
  }
  const u = W.Manifold.union(slabs);
  slabs.forEach((s) => s.delete());
  return u;
}

/** Asse lungo cui si estrude ciascuna vista. */
export const axisOf = (f: Pick<Feature, 'plane'>) => (f.plane === 'front' ? 1 : f.plane === 'side' ? 0 : 2);
/** Matrici per colonne: portano (orizzontale, verticale, spessore) della vista negli assi del pezzo. */
const TURN: Record<Plane, Mat4> = { front: [1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1], side: [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1] };
function buildFeature(f: Feature, e: Entity, box: { min: number[]; max: number[] } | null): Manifold {
  const a = axisOf(f), m = shapeOf(f, e, box ? [box.min[a], box.max[a]] : [0, 0]);
  if (!f.plane) return m;
  const r = m.transform(TURN[f.plane]); m.delete(); return r;
}
function shapeOf(f: Feature, e: Entity, zr: [number, number]): Manifold {
  const loops = outline(e);
  if (!loops) throw new Error('Il contorno non è chiuso.');
  if (f.kind === 'sphere' || f.kind === 'dome') {
    if (e.t !== 'circle') throw new Error('Sfera e cupola si creano solo da un cerchio.');
    let s = W.Manifold.sphere(e.r, Math.min(160, Math.max(32, Math.ceil(e.r * 4) * 4)));
    if (f.kind === 'dome') { const full = s; s = full.trimByPlane([0, 0, 1], 0); full.delete(); }
    return mv(s, e.c.x, e.c.y, f.kind === 'dome' ? f.z : f.z + e.r);
  }
  if (f.kind === 'revolve') {
    if (!f.axis) throw new Error('Manca l\'asse di rivoluzione.');
    const [p0, p1] = f.axis, d = unit(sub(p1, p0));
    const prof = loops.map((l) => l.map((p) => { const w = sub(p, p0); return { x: -cross(d, w), y: dot(w, d) }; }));
    const all = prof.flat(), side = all.reduce((s, p) => s + p.x, 0) < 0 ? -1 : 1;
    const zmin = Math.min(...all.map((p) => p.y)), rmax = Math.max(...all.map((p) => p.x * side));
    if (rmax < 1e-6) throw new Error('Il profilo non ha larghezza rispetto all\'asse.');
    const cs = region(prof.map((l) => l.map((p) => ({ x: p.x * side, y: p.y - zmin }))));
    const m = cs.revolve(Math.min(180, Math.max(48, Math.ceil(rmax * 4) * 4)));
    cs.delete();
    return mv(m, p0.x, p0.y, f.z);
  }
  const cs = region(loops);
  if (cs.isEmpty()) throw new Error('Il contorno ha area nulla.');
  const plain = f.edge.type === 'none' || f.edge.size <= 0 || f.top !== 100 || f.twist !== 0;
  const thr = f.op === 'cut' && f.through;
  const z = thr ? zr[0] - (plain ? 1 : 0) : f.z, h = thr ? zr[1] - zr[0] + (plain ? 2 : 0) : f.h;
  if (!(h > 0)) throw new Error('L\'altezza deve essere maggiore di zero.');
  let m: Manifold;
  if (!plain) m = withEdges(cs, z, h, f.edge, f.op);
  else if (f.top === 100 && !f.twist) m = mv(cs.extrude(h), 0, 0, z);
  else {
    // scala e torsione avvengono attorno al centro del contorno
    const b = bbox(e), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, s = Math.max(0, f.top) / 100;
    // con la torsione i lati lunghi vanno suddivisi, altrimenti le facce ritorte si gonfiano
    const polys = (cs.toPolygons() as Loop[]).map((l) => l.flatMap((p, i) => {
      const q = l[(i + 1) % l.length], n = f.twist ? Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 1.5)) : 1;
      return Array.from({ length: n }, (_, k): [number, number] => [p[0] + ((q[0] - p[0]) * k) / n - cx, p[1] + ((q[1] - p[1]) * k) / n - cy]);
    }));
    m = mv(W.Manifold.extrude(polys, h, Math.ceil(Math.abs(f.twist) / 3), f.twist, [s, s]), cx, cy, z);
  }
  cs.delete();
  return m;
}

/** Costruisce il pezzo applicando i volumi nell'ordine dell'elenco. */
export function buildBody(doc: Pick<Doc, 'ents' | 'feats' | 'layers'>): Body {
  const errors: Body['errors'] = [], owner = new Map<number, number>();
  let body: Manifold | null = null, batch: Manifold[] = [], op: Feature['op'] = 'add';
  // volumi consecutivi dello stesso tipo si combinano in un'unica operazione: molto più rapido con tanti fori
  const flush = () => {
    if (!batch.length) return;
    const all: Manifold[] = body ? [body, ...batch] : batch;
    body = op === 'add' ? W.Manifold.union(all) : W.Manifold.difference(all);
    all.forEach((m) => m.delete());
    batch = [];
  };
  let zr: { min: number[]; max: number[] } | null = null;
  for (const f of doc.feats) {
    const e = doc.ents.find((x) => x.id === f.ent);
    if (!e || !visible(doc, e)) continue;
    if (f.op !== op) {
      flush(); op = f.op;
      const b = body as Manifold | null, bb = b && !b.isEmpty() ? b.boundingBox() : null;
      zr = bb ? { min: [...bb.min], max: [...bb.max] } : null;
    }
    try {
      if (f.op === 'cut' && !zr) { errors.push({ feat: f.id, msg: 'Questo foro viene prima di qualsiasi volume pieno: spostalo più in basso nell\'elenco.' }); continue; }
      const raw = buildFeature(f, e, zr);
      if (raw.isEmpty()) { raw.delete(); throw new Error('Il volume risulta vuoto.'); }
      const m = raw.asOriginal();
      raw.delete();
      owner.set(m.originalID(), f.id);
      batch.push(m);
    } catch (err) { errors.push({ feat: f.id, msg: err instanceof Error ? err.message : String(err) }); }
  }
  flush();
  const solid: Manifold = body ?? new W.Manifold(new W.Mesh({ numProp: 3, vertProperties: new Float32Array(), triVerts: new Uint32Array() }));
  const mesh = solid.getMesh();
  const runs: Body['mesh']['runs'] = [];
  for (let i = 0; i < mesh.runOriginalID.length; i++) runs.push({ feat: owner.get(mesh.runOriginalID[i]) ?? 0, from: mesh.runIndex[i], to: mesh.runIndex[i + 1] });
  let pos = mesh.vertProperties;
  if (mesh.numProp !== 3) {
    pos = new Float32Array(mesh.numVert * 3);
    for (let i = 0; i < mesh.numVert; i++) for (let j = 0; j < 3; j++) pos[i * 3 + j] = mesh.vertProperties[i * mesh.numProp + j];
  }
  const empty = solid.isEmpty(), dec = empty ? [] : solid.decompose(), parts = dec.length;
  dec.forEach((d) => d.delete());
  const bb = empty ? { min: [0, 0, 0], max: [0, 0, 0] } : solid.boundingBox();
  return { mesh: { pos: pos.slice(), tri: mesh.triVerts.slice(), runs }, solid, box: { min: [...bb.min], max: [...bb.max] }, volume: empty ? 0 : solid.volume(), parts, errors };
}

/** Un contorno pieno disegnato attorno a fori già esistenti va applicato prima dei fori, altrimenti li chiuderebbe. */
export function insertFeature(doc: Pick<Doc, 'ents' | 'feats'>, f: Feature): void {
  const e = doc.ents.find((x) => x.id === f.ent), out = e && outline(e)?.[0];
  let at = doc.feats.length;
  if (f.op === 'add' && out) {
    const i = doc.feats.findIndex((g) => {
      if (g.op !== 'cut' || g.plane !== f.plane) return false;
      const h = doc.ents.find((x) => x.id === g.ent), o = h && outline(h)?.[0];
      return !!o && o.every((p) => inPoly(p, out));
    });
    if (i >= 0) at = i;
  }
  doc.feats.splice(at, 0, f);
}

/** STL binario in millimetri. */
export function toSTL(b: Body, name: string): Uint8Array<ArrayBuffer> {
  const { pos, tri } = b.mesh, n = tri.length / 3, buf = new ArrayBuffer(84 + n * 50), d = new DataView(buf);
  const head = new TextEncoder().encode(name.slice(0, 60));
  new Uint8Array(buf).set(head, 0);
  d.setUint32(80, n, true);
  for (let i = 0; i < n; i++) {
    const p = [0, 1, 2].map((k) => [0, 1, 2].map((j) => pos[tri[i * 3 + k] * 3 + j] - (j === 2 ? b.box.min[2] : 0)));
    const u = p[1].map((x, j) => x - p[0][j]), w = p[2].map((x, j) => x - p[0][j]);
    const nn = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...nn) || 1;
    let o = 84 + i * 50;
    for (const q of [nn.map((x) => x / l), ...p]) for (const x of q) { d.setFloat32(o, x, true); o += 4; }
  }
  return new Uint8Array(buf);
}
