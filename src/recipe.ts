import type { Doc, Edge, Entity, Feature, NewEntity, PV, Plane, PrintSettings, V } from './types.ts';
import { TAU, polar, polyArea, inPoly, v } from './geom.ts';
import { addLayer, asRect, bbox, isClosed, isFull, move, outline, rectPts, rotate, scale, transform, visible, xfp, type Xf } from './entities.ts';
import { cornerPoly, filletF } from './commands.ts';
import { axisOf, buildBody, region, type Body, type Loop } from './solid.ts';
import { textWidth } from './text.ts';
import { simplify, trace, type Pixels } from './trace.ts';
import { MATERIALS } from './presets.ts';

/** Risultato di una descrizione: disegno e volumi pronti, il solido già calcolato e quello che non va. */
export interface Built {
  doc: Doc;
  body: Body;
  /** Impostazioni di stampa chieste insieme al pezzo. */
  print: Partial<PrintSettings>;
  issues: string[];
  notes: string[];
  size: number[];
  /** Vero se modifica il pezzo aperto, falso se ne costruisce uno nuovo. */
  edits: boolean;
}

const MAXF = 400, LIM = 2000;
const r3 = (n: number) => +n.toFixed(3);
const rad = (d: number) => (d * Math.PI) / 180;

function num(o: any, k: string, d?: number, min = -LIM, max = LIM): number {
  const x = o?.[k], n = typeof x === 'string' && x.trim() ? Number(x.replace(',', '.')) : x;
  if (n === undefined || n === null) { if (d === undefined) throw new Error(`manca «${k}»`); return d; }
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new Error(`«${k}» deve essere un numero`);
  if (n < min || n > max) throw new Error(`«${k}» vale ${r3(n)}, deve stare tra ${min} e ${max}`);
  return n;
}
const pos = (o: any, k: string, d?: number) => num(o, k, d, 0.01, LIM);

const poly = (pts: PV[]): NewEntity => ({ t: 'poly', closed: true, pts });
/** Rettangolo centrato nell'origine con angoli raccordati ad arco. */
function rrect(w: number, h: number, r: number): NewEntity {
  const a = w / 2, b = h / 2, m = Math.min(a, b);
  if (r <= 0.001) return poly(rectPts(-a, -b, a, b));
  r = Math.min(r, m); const q = Math.tan(Math.PI / 8);
  const p: PV[] = [{ x: -a + r, y: -b }, { x: a - r, y: -b, b: q }, { x: a, y: -b + r }, { x: a, y: b - r, b: q }, { x: a - r, y: b }, { x: -a + r, y: b, b: q }, { x: -a, y: b - r }, { x: -a, y: -b + r, b: q }];
  // con il raggio massimo alcuni lati dritti spariscono
  return poly(p.filter((c, i) => { const n = p[(i + 1) % 8]; return c.b !== undefined || Math.hypot(c.x - n.x, c.y - n.y) > 1e-6; }));
}

function points(s: any, k: string): { x: number; y: number; r: number }[] {
  const l = s[k];
  if (!Array.isArray(l) || l.length < 3) throw new Error(`«${k}» deve avere almeno 3 punti`);
  if (l.length > 2000) throw new Error(`«${k}» ha troppi punti`);
  const out = l.map((p: any, i: number) => { const a = Array.isArray(p) ? p : [p?.x, p?.y, p?.r]; if (![a[0], a[1]].every((n) => typeof n === 'number' && Math.abs(n) <= LIM)) throw new Error(`il punto ${i + 1} di «${k}» non è valido`); return { x: a[0], y: a[1], r: typeof a[2] === 'number' && a[2] > 0 ? a[2] : 0 }; });
  const n = out.length;
  if (n > 3 && Math.hypot(out[0].x - out[n - 1].x, out[0].y - out[n - 1].y) < 1e-6) out.pop();
  return out.filter((p, i) => !i || Math.hypot(p.x - out[i - 1].x, p.y - out[i - 1].y) > 1e-6);
}
function outlinePath(s: any, k: string, notes: string[]): NewEntity {
  const ps = points(s, k);
  if (s.smooth) {
    // curva morbida chiusa che passa per tutti i punti
    const n = ps.length, out: V[] = [];
    for (let i = 0; i < n; i++) {
      const [a, b, c, d] = [ps[(i + n - 1) % n], ps[i], ps[(i + 1) % n], ps[(i + 2) % n]], T = (p: V, q: V) => Math.sqrt(Math.hypot(p.x - q.x, p.y - q.y)) || 1e-3, t1 = T(a, b), t2 = t1 + T(b, c), t3 = t2 + T(c, d);
      for (let j = 0; j < 12; j++) {
        const t = t1 + ((t2 - t1) * j) / 12, mix = (p: V, q: V, u: number, w: number): V => ({ x: (p.x * (w - t) + q.x * (t - u)) / (w - u), y: (p.y * (w - t) + q.y * (t - u)) / (w - u) });
        const A1 = mix(a, b, 0, t1), A2 = mix(b, c, t1, t2), A3 = mix(c, d, t2, t3); out.push(mix(mix(A1, A2, 0, t2), mix(A2, A3, t1, t3), t1, t2));
      }
    }
    return poly(simplify(out, 0.015).map((p) => v(r3(p.x), r3(p.y))));
  }
  let e = poly(ps.map((p) => v(p.x, p.y)));
  for (let i = ps.length - 1; i >= 0; i--) if (ps[i].r) {
    const n = cornerPoly({ ...e, id: 0 } as Extract<Entity, { t: 'poly' }>, i, filletF(ps[i].r));
    if (n) { const { id: _, ...q } = n; e = q as NewEntity; } else notes.push(`il raggio ${ps[i].r} nel punto ${i + 1} non ci sta: lasciato lo spigolo vivo`);
  }
  return e;
}

interface Piece { e: NewEntity; axis?: [V, V]; z?: number }
/** Unisce i buchi al contorno esterno con un taglio di larghezza nulla: resta un'unica polilinea chiusa. */
export function withHoles(outer: V[], holes: V[][]): V[] {
  let o = polyArea(outer) < 0 ? [...outer].reverse() : outer;
  const left = holes.map((l) => { const c = polyArea(l) > 0 ? [...l].reverse() : l, i = c.reduce((m, p, j) => (p.x < c[m].x ? j : m), 0); return [...c.slice(i), ...c.slice(0, i)]; }).sort((p, q) => p[0].x - q[0].x);
  for (const l of left) {
    // dal punto più a sinistra del buco si va dritti a sinistra fino al primo bordo
    const p = l[0]; let at = -1, bx = -Infinity;
    for (let i = 0; i < o.length; i++) { const a = o[i], b = o[(i + 1) % o.length]; if (a.y > p.y === b.y > p.y) continue; const x = a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y); if (x <= p.x && x > bx) { bx = x; at = i; } }
    if (at < 0) continue;
    const j = v(bx, p.y); o = [...o.slice(0, at + 1), j, ...l, l[0], j, ...o.slice(at + 1)];
  }
  return o;
}
/** Contorni annidati: ogni esterno con i suoi buchi; le isole dentro i buchi sono figure a parte. */
function fromLoops(loops: V[][], solid = false): Piece[] {
  const l = loops.map((p) => ({ p, a: Math.abs(polyArea(p)) })).sort((x, y) => y.a - x.a), up = l.map((x, i) => l.slice(0, i).map((o, j) => (inPoly(x.p[0], o.p) ? j : -1)).filter((j) => j >= 0));
  return l.flatMap((x, i) => (up[i].length % 2 || (solid && up[i].length) ? [] : [{ e: poly(solid ? x.p : withHoles(x.p, l.filter((_, k) => up[k].length === up[i].length + 1 && up[k].includes(i)).map((q) => q.p))) }]));
}

function shape(s: any, imgs: Pixels[], notes: string[], kind: { k: Feature['kind'] }, solid: boolean): Piece[] {
  if (!s || typeof s !== 'object') throw new Error('manca «shape»');
  const x = num(s, 'x', 0), y = num(s, 'y', 0), a = rad(num(s, 'angle', 0, -3600, 3600)), put = (e: NewEntity): NewEntity => transform(a ? transform(e, rotate(v(0, 0), a)) : e, move(v(x, y)));
  let out: Piece[];
  switch (s.type) {
    case 'rect': out = [{ e: put(rrect(pos(s, 'w'), pos(s, 'h'), num(s, 'r', 0, 0))) }]; break;
    case 'circle': out = [{ e: { t: 'circle', c: v(x, y), r: pos(s, 'd') / 2 } }]; break;
    case 'ellipse': out = [{ e: put({ t: 'ellipse', c: v(0, 0), rx: pos(s, 'w') / 2, ry: pos(s, 'h') / 2, rot: 0 }) }]; break;
    case 'polygon': {
      const n = Math.round(num(s, 'n', undefined, 3, 200)), r = s.flats !== undefined ? pos(s, 'flats') / 2 / Math.cos(Math.PI / n) : pos(s, 'd') / 2;
      out = [{ e: put(poly(Array.from({ length: n }, (_, i) => polar(v(0, 0), r, (i * TAU) / n)))) }]; break;
    }
    case 'path': out = [{ e: outlinePath(s, 'points', notes) }]; break;
    case 'text': {
      const t = String(s.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 60); if (!t) throw new Error('manca «text»');
      let h = pos(s, 'h'); const w = textWidth(t, h), max = num(s, 'w', 0, 0);
      if (max && w > max) h = r3((h * max) / w);
      notes.push(`la scritta «${t}» è larga ${r3(textWidth(t, h))} mm con lettere alte ${h} mm`);
      out = [{ e: put({ t: 'text', p: v(-textWidth(t, h) / 2, -h / 2), h, rot: 0, s: t }) }]; break;
    }
    case 'trace': {
      const n = Math.round(num(s, 'image', 1, 1, 99)), im = imgs[n - 1]; if (!im) throw new Error(`l'immagine ${n} non c'è`);
      const crop = Array.isArray(s.crop) && s.crop.length === 4 && s.crop.every((q: any) => typeof q === 'number') ? s.crop : undefined;
      const loops = trace(im, { w: s.w === undefined ? undefined : pos(s, 'w'), h: s.h === undefined ? undefined : pos(s, 'h') }, { crop, dark: s.dark === undefined ? undefined : num(s, 'dark', 50, 0, 100), invert: !!s.invert, fill: !!s.fill, frame: !!s.frame });
      if (!loops.length) throw new Error('la sagoma ricalcata è troppo piccola: aumenta «w»');
      const b = loops.flat().reduce((m, p) => [Math.min(m[0], p.x), Math.min(m[1], p.y), Math.max(m[2], p.x), Math.max(m[3], p.y)], [Infinity, Infinity, -Infinity, -Infinity]);
      notes.push(`la sagoma dell'immagine ${n} misura ${r3(b[2] - b[0])} × ${r3(b[3] - b[1])} mm, ${loops.length} contorni`);
      out = fromLoops(loops, solid).map((q) => ({ ...q, e: put(q.e) })); break;
    }
    case 'sphere': case 'dome': kind.k = s.type; out = [{ e: { t: 'circle', c: v(x, y), r: pos(s, 'd') / 2 } }]; break;
    case 'revolve': {
      kind.k = 'revolve';
      const e = outlinePath({ ...s, points: s.profile }, 'points', notes) as Extract<NewEntity, { t: 'poly' }>, b = bbox(e);
      if (b.x0 < -1e-6) throw new Error('nel profilo il raggio non può essere negativo');
      const p0 = v(x, y); out = [{ e: transform(e, move(p0)), axis: [p0, v(x, y + Math.max(1, b.y1))], z: b.y0 }]; break;
    }
    default: throw new Error(`forma «${String(s.type).slice(0, 20)}» sconosciuta`);
  }
  const g = num(s, 'grow', 0, -100, 100);
  if (g) {
    if (kind.k !== 'extrude') throw new Error('«grow» vale solo per le forme piane');
    const cs = region(out.flatMap((q) => outline(q.e) ?? [])), o = cs.offset(g, 'Round', 2, 64), l = o.toPolygons() as Loop[];
    cs.delete(); o.delete();
    if (!l.length) throw new Error('con questo «grow» la forma sparisce');
    out = fromLoops(l.map((q) => simplify(q.map((p) => v(r3(p[0]), r3(p[1]))), 0.01)), solid);
  }
  return out;
}

function repeats(r: any): (Xf | null)[] {
  if (!r || typeof r !== 'object') return [null];
  if (r.type === 'circle') {
    const n = Math.round(num(r, 'n', undefined, 1, 200)), c = v(num(r, 'x', 0), num(r, 'y', 0)), st = num(r, 'step', 360 / n, -360, 360);
    return Array.from({ length: n }, (_, i) => rotate(c, rad(i * st)));
  }
  const nx = Math.round(num(r, 'nx', 1, 1, 100)), ny = Math.round(num(r, 'ny', 1, 1, 100)), dx = num(r, 'dx', 0), dy = num(r, 'dy', 0);
  return Array.from({ length: nx * ny }, (_, i) => move(v(((i % nx) - (nx - 1) / 2) * dx, (Math.floor(i / nx) - (ny - 1) / 2) * dy)));
}

const VIEW: Record<Plane, [string, string]> = { front: ['Vista di fronte', '#8a3fc0'], side: ['Vista di lato', '#00738a'] };
const planeOf = (p: any, d?: Plane): Plane | undefined => { if (p.view === undefined) return d; if (p.view === 'front' || p.view === 'side') return p.view; if (p.view === 'top') return undefined; throw new Error('«view» deve essere top, front o side'); };
function edgeOf(e: any, d: Edge): Edge {
  if (e === undefined) return d;
  if (!e || e.type === 'none') return { type: 'none', size: 1, where: 'top' };
  if (e.type !== 'chamfer' && e.type !== 'round') throw new Error('«edge.type» deve essere chamfer o round');
  return { type: e.type, size: num(e, 'size', 1, 0.05, 100), where: e.where === 'bottom' || e.where === 'both' ? e.where : 'top' };
}

/** Con «ref»: "*" si elencano solo le parti che cambiano: le altre restano al loro posto. */
function expand(parts: any[], base: Doc): any[] {
  if (!parts.some((p) => p?.ref === '*')) return parts.filter((p) => !p?.delete);
  const ids = [...new Set(base.feats.map((f) => f.ent))], named = new Map(parts.filter((p) => p?.ref !== undefined && p.ref !== '*').map((p) => [Number(p.ref), p])); let once = false;
  return parts.flatMap((p) => {
    if (p?.ref === '*') { if (once) return []; once = true; return ids.map((ref) => named.get(ref) ?? { ref }); }
    return p?.ref !== undefined && ids.includes(Number(p.ref)) ? [] : [p];
  }).filter((p) => !p?.delete);
}
/** Qualche volta un campo strutturato arriva scritto come testo JSON. */
const loose = (x: any) => { if (typeof x === 'string' && /^\s*[[{]/.test(x)) try { return JSON.parse(x); } catch { /* resta testo */ } return x; };

/** Trasforma la descrizione in un nuovo progetto. `base` è quello aperto: le parti con «ref» riprendono i suoi oggetti. */
export function compile(r: any, base: Doc, imgs: Pixels[] = []): Built {
  if (r && typeof r === 'object') r = { ...r, parts: loose(r.parts), print: loose(r.print) };
  if (Array.isArray(r?.parts)) r.parts = expand(r.parts.map((p: any) => { const q = loose(p); return q && typeof q === 'object' ? { ...q, shape: loose(q.shape), edge: loose(q.edge), repeat: loose(q.repeat) } : q; }), base);
  if (!r || typeof r !== 'object' || !Array.isArray(r.parts) || !r.parts.length) throw new Error('La descrizione non contiene nessuna parte.');
  if (r.parts.length > MAXF) throw new Error('La descrizione ha troppe parti.');
  const refs = r.parts.some((p: any) => p?.ref !== undefined), issues: string[] = [], notes: string[] = [];
  const doc: Doc = { ...structuredClone({ ...base, ents: [], feats: [] }), name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 80) : base.name };
  // i disegni senza volume restano solo quando si modifica il pezzo aperto
  if (refs) doc.ents = structuredClone(base.ents.filter((e) => !base.feats.some((f) => f.ent === e.id) && !r.parts.some((p: any) => p?.ref === e.id)));
  else { doc.layers = doc.layers.filter((l) => l.id === 0); doc.layers[0].on = true; doc.layers[0].lock = false; doc.cur = 0; doc.nextId = 1; }
  const label: string[] = [], owner = new Map<number, number>();

  r.parts.forEach((p: any, i: number) => {
    const was = p?.ref === undefined ? undefined : base.feats.find((f) => f.ent === Number(p.ref))?.name;
    const name = typeof p?.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 40) : was ?? '';
    label[i] = `parte ${i + 1}${name ? ` «${name}»` : ''}`;
    const my: string[] = [];
    try {
      if (!p || typeof p !== 'object') throw new Error('non è un oggetto');
      const old = p.ref === undefined ? null : base.ents.find((e) => e.id === Number(p.ref));
      if (p.ref !== undefined && !old) throw new Error(`il riferimento ${JSON.stringify(p.ref)} non esiste nel pezzo aperto`);
      const of = old ? base.feats.find((f) => f.ent === old.id) : undefined, kind = { k: of?.kind ?? ('extrude' as Feature['kind']) };
      if (p.op !== undefined && p.op !== 'add' && p.op !== 'cut') throw new Error('«op» deve essere add o cut');
      let ps: Piece[];
      // in un taglio passante l'isola dentro un buco cadrebbe: si taglia tutto l'interno
      if (p.shape || !old) { kind.k = 'extrude'; ps = shape(p.shape, imgs, my, kind, (p.op ?? of?.op) === 'cut' && !!p.through); } else {
        if (!isClosed(old)) throw new Error('il contorno a cui si riferisce non è chiuso');
        ps = [{ e: old, axis: of?.axis }];
      }
      const t: Xf[] = [];
      if (p.scale !== undefined) { const b = bbox(ps[0].e); t.push(scale(v((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2), pos(p, 'scale'))); }
      if (Array.isArray(p.move)) t.push(move(v(num(p.move, '0', 0), num(p.move, '1', 0))));
      for (const m of t) ps = ps.map((q) => ({ ...q, e: transform(q.e, m), axis: q.axis && [xfp(m, q.axis[0]), xfp(m, q.axis[1])] }));
      const op: Feature['op'] = p.op ?? of?.op ?? 'add', plane = planeOf(p, of?.plane), flat = kind.k === 'extrude', through = op === 'cut' && flat && (p.through !== undefined ? !!p.through : p.size === undefined && !!of?.through);
      const f = {
        kind: kind.k, op, plane, through, z: p.from === undefined && of ? of.z : num(p, 'from', 0) + (p.shape ? (ps[0].z ?? 0) : 0),
        h: flat && !through ? pos(p, 'size', of?.h) : (of?.h ?? 10),
        top: num(p, 'taper', of?.top ?? 100, 0, 400), twist: num(p, 'twist', of?.twist ?? 0, -3600, 3600), edge: edgeOf(p.edge, of?.edge ?? { type: 'none', size: 1, where: 'top' }), name: name || of?.name,
      };
      const lay = old && !p.shape ? (old.lay ?? 0) : kind.k === 'revolve' ? addLayer(doc, 'Profili', '#c25a00').id : plane ? addLayer(doc, ...VIEW[plane]).id : old ? (old.lay ?? 0) : 0;
      const reps = repeats(p.repeat);
      if (doc.feats.length + reps.length * ps.length > MAXF) throw new Error(`troppi volumi: il massimo è ${MAXF}`);
      for (const q of ps) for (const m of reps) {
        const same = old && !p.shape && !m && !doc.ents.some((x) => x.id === old.id), e = { ...(m ? transform(q.e, m) : q.e), lay, id: same ? old.id : doc.nextId++ } as Entity;
        doc.ents.push(e);
        const g: Feature = { ...structuredClone(f), id: doc.nextId++, ent: e.id, ...(q.axis ? { axis: m ? [xfp(m, q.axis[0]), xfp(m, q.axis[1])] : q.axis } : {}) };
        doc.feats.push(g); owner.set(g.id, i);
      }
      notes.push(...my.map((n) => `${label[i]}: ${n}`));
    } catch (e) { issues.push(`${label[i]}: ${e instanceof Error ? e.message : String(e)}`); }
  });
  if (!doc.feats.length) throw new Error('Nessuna parte è valida. ' + issues.join('; '));

  const body = buildBody(doc), size = body.box.max.map((m, i) => r3(m - body.box.min[i]));
  for (const e of body.errors) { const i = owner.get(e.feat); issues.push(`${i === undefined ? 'volume' : label[i]}: ${e.msg}`); }
  // un volume che non lascia nemmeno una faccia non ha avuto effetto
  const seen = new Set<number>(); for (const q of body.mesh.runs) if (q.to > q.from) { const i = owner.get(q.feat); if (i !== undefined) seen.add(i); }
  const failed = new Set(body.errors.map((e) => owner.get(e.feat)));
  const off = new Set(doc.feats.filter((f) => !visible(doc, doc.ents.find((e) => e.id === f.ent)!)).map((f) => owner.get(f.id)));
  new Set(owner.values()).forEach((i) => { if (!off.has(i) && !seen.has(i) && !failed.has(i)) issues.push(`${label[i]}: non cambia niente nel pezzo, è fuori dal materiale o già coperta da altre parti`); });
  if (body.volume <= 0) issues.push('il risultato è vuoto: i tagli hanno tolto tutto il materiale');
  else {
    if (body.parts > 1) {
      const d = body.solid.decompose(), box = d.map((m) => { const b = m.boundingBox(); m.delete(); return b; });
      const up = box.filter((b) => b.min[2] > body.box.min[2] + 0.05), txt = (b: typeof box[0]) => `x ${r3(b.min[0])}…${r3(b.max[0])}, y ${r3(b.min[1])}…${r3(b.max[1])}, z ${r3(b.min[2])}…${r3(b.max[2])}`;
      notes.push(`il pezzo è formato da ${body.parts} corpi separati: ${[...up, ...box.filter((b) => !up.includes(b))].slice(0, 6).map(txt).join(' | ')}`);
      if (up.length) issues.push(up.length === 1 ? 'un corpo è sospeso in aria: non tocca né il piatto né il resto' : `${up.length} corpi sono sospesi in aria: non toccano né il piatto né il resto`);
    }
    const p = doc.print; if (Math.min(size[0], size[1]) > Math.min(p.bedX, p.bedY) || Math.max(size[0], size[1]) > Math.max(p.bedX, p.bedY) || size[2] > p.bedZ) issues.push(`misura ${size.join(' × ')} mm e non sta nella stampante (${p.bedX} × ${p.bedY} × ${p.bedZ} mm)`);
    const o = overhang(body); if (o > 25) notes.push(`superfici rivolte in basso senza appoggio (oltre 50° di sbalzo): ${Math.round(o)} mm²`);
  }
  if (!refs || body.box.min[2] < -1e-3 || body.box.min[2] > 1e-3 || body.box.min[0] < 0 || body.box.min[1] < 0 || body.box.max[0] > doc.print.bedX || body.box.max[1] > doc.print.bedY) recenter(doc, body);
  return { doc, body, print: printOf(r.print), issues, notes, size, edits: refs };
}

/** Area delle facce rivolte in basso che non poggiano sul piatto. */
function overhang(b: Body): number {
  const { pos: p, tri } = b.mesh, z0 = b.box.min[2] + 0.3; let s = 0;
  for (let i = 0; i < tri.length; i += 3) {
    const [a, c, d] = [tri[i] * 3, tri[i + 1] * 3, tri[i + 2] * 3], u = [0, 1, 2].map((k) => p[c + k] - p[a + k]), w = [0, 1, 2].map((k) => p[d + k] - p[a + k]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n);
    if (l > 0 && n[2] / l < -0.77 && Math.max(p[a + 2], p[c + 2], p[d + 2]) > z0) s += l / 2;
  }
  return s;
}

/** Porta il pezzo al centro del piatto e con la base a quota zero, muovendo insieme tutte le viste. */
function recenter(doc: Doc, b: Body) {
  if (b.volume <= 0) return;
  const d = [doc.print.bedX / 2 - (b.box.min[0] + b.box.max[0]) / 2, doc.print.bedY / 2 - (b.box.min[1] + b.box.max[1]) / 2, -b.box.min[2]].map(r3);
  if (d.every((x) => Math.abs(x) < 1e-6)) return;
  const at = new Map(doc.feats.map((f) => [f.ent, f]));
  doc.ents = doc.ents.map((e) => { const p = at.get(e.id)?.plane; return transform(e, move(p === 'front' ? v(d[0], d[2]) : p === 'side' ? v(d[1], d[2]) : v(d[0], d[1]))); });
  for (const f of doc.feats) { f.z = r3(f.z + d[axisOf(f)]); if (f.axis) { const m = move(f.plane === 'front' ? v(d[0], d[2]) : f.plane === 'side' ? v(d[1], d[2]) : v(d[0], d[1])); f.axis = [xfp(m, f.axis[0]), xfp(m, f.axis[1])]; } }
}

function printOf(p: any): Partial<PrintSettings> {
  const o: Partial<PrintSettings> = {};
  if (!p || typeof p !== 'object') return o;
  if (typeof p.supports === 'boolean') o.supports = p.supports;
  if (p.brim === true) o.adhesion = 'brim';
  if (typeof p.infill === 'number' && p.infill >= 0 && p.infill <= 100) o.infill = Math.round(p.infill);
  if (typeof p.material === 'string' && Object.hasOwn(MATERIALS, p.material)) Object.assign(o, { material: p.material }, MATERIALS[p.material].m);
  return o;
}

/** Il pezzo aperto, scritto nello stesso linguaggio delle descrizioni: serve per chiedere modifiche. */
export function describe(doc: Doc): string {
  const sh = (e: Entity): any => {
    const b = bbox(e), c = { x: r3((b.x0 + b.x1) / 2), y: r3((b.y0 + b.y1) / 2) }, box = [b.x0, b.y0, b.x1, b.y1].map(r3);
    if (asRect(e)) return { type: 'rect', ...c, w: r3(b.x1 - b.x0), h: r3(b.y1 - b.y0) };
    if (e.t === 'circle') return { type: 'circle', x: r3(e.c.x), y: r3(e.c.y), d: r3(e.r * 2) };
    if (e.t === 'ellipse' && isFull(e)) return { type: 'ellipse', x: r3(e.c.x), y: r3(e.c.y), w: r3(e.rx * 2), h: r3(e.ry * 2), angle: r3((e.rot * 180) / Math.PI) };
    if (e.t === 'text') return { type: 'text', ...c, text: e.s, h: r3(e.h), angle: r3((e.rot * 180) / Math.PI) };
    if (e.t === 'poly' && e.pts.length <= 16) return { type: 'path', ...(e.pts.some((p) => p.b) ? { archi: true } : {}), points: e.pts.map((p) => [r3(p.x), r3(p.y)]) };
    return { type: 'path', punti: e.t === 'poly' ? e.pts.length : undefined, ingombro: box };
  };
  const rows = doc.feats.slice(0, MAXF).map((f) => {
    const e = doc.ents.find((x) => x.id === f.ent)!, s = sh(e);
    return JSON.stringify({
      ref: e.id, name: f.name, ...(visible(doc, e) ? {} : { nascosta: true }), op: f.op, view: f.plane ?? 'top', from: r3(f.z), ...(f.kind === 'extrude' ? (f.op === 'cut' && f.through ? { through: true } : { size: r3(f.h) }) : {}),
      ...(f.top !== 100 ? { taper: f.top } : {}), ...(f.twist ? { twist: f.twist } : {}), ...(f.edge.type !== 'none' ? { edge: f.edge } : {}), shape: f.kind === 'sphere' || f.kind === 'dome' ? { ...s, type: f.kind } : f.kind === 'revolve' ? { type: 'revolve', profilo_sul_foglio: s, asse: f.axis?.map((p) => [r3(p.x), r3(p.y)]) } : s,
    });
  });
  const free = doc.ents.filter((e) => isClosed(e) && !doc.feats.some((f) => f.ent === e.id)).slice(0, 40).map((e) => JSON.stringify({ ref: e.id, senza_volume: true, shape: sh(e) }));
  return [...rows, ...free].join('\n');
}

/** Riassunto del risultato da rimandare a Claude dopo ogni prova. */
export const report = (b: Built) => ({ misure_mm: b.size, volume_cm3: r3(b.body.volume / 1000), corpi: b.body.parts, problemi: b.issues, note: b.notes.slice(0, 30) });
