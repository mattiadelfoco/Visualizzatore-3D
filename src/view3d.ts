import {
  AmbientLight, BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide, EdgesGeometry, Group, HemisphereLight, LineBasicMaterial, LineSegments,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, PlaneGeometry, Raycaster, Scene, Vector2, Vector3, WebGLRenderer, type Material,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Body } from './solid.ts';
import type { PathType } from './slicer.ts';
import { PATH_TYPES, type Preview } from './gcode.ts';

export const TYPE_INFO: Record<PathType, { name: string; color: string }> = {
  outer: { name: 'Parete esterna', color: '#e2571e' }, inner: { name: 'Pareti interne', color: '#f2b705' }, solid: { name: 'Fondo e tetto', color: '#1746d1' },
  infill: { name: 'Riempimento', color: '#c2185b' }, gap: { name: 'Zone strette', color: '#6b7280' }, skirt: { name: 'Bordo di adesione', color: '#0a8f4f' }, support: { name: 'Supporti', color: '#17a2b8' },
};
export type ViewName = 'iso' | 'top' | 'front' | 'side';

export class View3D {
  renderer: WebGLRenderer | null = null;
  private scene = new Scene(); private cam = new OrthographicCamera(-100, 100, 100, -100, -4000, 4000); private ctl: OrbitControls | null = null;
  private plate = new Group(); private part = new Group(); private paths = new Group();
  private mesh: Mesh | null = null; private runs: Body['mesh']['runs'] = [];
  private host: HTMLElement | null = null; private ro: ResizeObserver; private bed = { x: 220, y: 220 }; private color = '#f2b705';
  private queued = false; private preview: Preview | null = null; private lines: LineSegments | null = null; private trav: LineSegments | null = null;
  private target = new Vector3(110, 110, 10); private span = 200;
  onPick: (feat: number | null) => void = () => {};

  constructor() {
    this.ro = new ResizeObserver(() => this.resize());
    try { this.renderer = new WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: false }); } catch { return; }
    const r = this.renderer;
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); r.setClearColor('#e9ecf0');
    this.cam.up.set(0, 0, 1);
    const key = new DirectionalLight('#ffffff', 2.1); key.position.set(-0.6, -1, 1.7);
    const fill = new DirectionalLight('#ffffff', 0.7); fill.position.set(1.2, 0.5, 0.6);
    this.scene.add(new AmbientLight('#ffffff', 0.65), new HemisphereLight('#ffffff', '#b9c0cc', 0.8), key, fill, this.plate, this.part, this.paths);
    this.ctl = new OrbitControls(this.cam, r.domElement);
    this.ctl.addEventListener('change', () => this.render());
    let d: Vector2 | null = null;
    r.domElement.addEventListener('pointerdown', (e) => { d = new Vector2(e.clientX, e.clientY); });
    r.domElement.addEventListener('pointerup', (e) => { if (d && d.distanceTo(new Vector2(e.clientX, e.clientY)) < 5 && e.button === 0) this.pick(e); d = null; });
    this.setBed(220, 220);
    this.look('iso');
  }
  get ok() { return !!this.renderer; }

  /** Sposta l'unica tela 3D nel contenitore indicato (riquadro piccolo o vista intera). */
  mount(el: HTMLElement) {
    if (!this.renderer || this.host === el) return;
    if (this.host) this.ro.unobserve(this.host);
    this.host = el; el.prepend(this.renderer.domElement); this.ro.observe(el); this.resize(); this.fit();
  }
  private resize() {
    if (!this.renderer || !this.host) return;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    const a = w / h, s = this.span / 2;
    this.cam.left = -s * Math.max(1, a); this.cam.right = s * Math.max(1, a); this.cam.top = s * Math.max(1, 1 / a); this.cam.bottom = -s * Math.max(1, 1 / a);
    this.cam.updateProjectionMatrix(); this.render();
  }
  render() { if (this.queued || !this.renderer) return; this.queued = true; requestAnimationFrame(() => { this.queued = false; this.renderer!.render(this.scene, this.cam); }); }

  setBed(x: number, y: number) {
    if (!this.renderer) return;
    this.bed = { x, y };
    this.clear(this.plate);
    const p = new Mesh(new PlaneGeometry(x, y), new MeshBasicMaterial({ color: '#ffffff', side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }));
    p.position.set(x / 2, y / 2, -0.05);
    const g: number[] = [], b: number[] = [];
    for (let i = 0; i <= x + 1e-6; i += 10) (i % 50 ? g : b).push(i, 0, 0, i, y, 0);
    for (let i = 0; i <= y + 1e-6; i += 10) (i % 50 ? g : b).push(0, i, 0, x, i, 0);
    const L = (a: number[], c: string) => { const q = new BufferGeometry(); q.setAttribute('position', new BufferAttribute(new Float32Array(a), 3)); const l = new LineSegments(q, new LineBasicMaterial({ color: c })); l.position.z = -0.03; return l; };
    this.plate.add(p, L(g, '#e6eaf0'), L(b, '#cbd3de'), L([0, 0, 0, x, 0, 0, x, 0, 0, x, y, 0, x, y, 0, 0, y, 0, 0, y, 0, 0, 0, 0], '#98a1ae'));
    this.render();
  }
  private clear(g: Group) { for (const c of [...g.children]) { g.remove(c); const m = c as Mesh; m.geometry?.dispose(); (Array.isArray(m.material) ? m.material : [m.material]).forEach((x: Material | undefined) => x?.dispose()); } }

  setBody(b: Body | null, color: string) {
    if (!this.renderer) return;
    this.color = color;
    this.clear(this.part); this.mesh = null; this.runs = [];
    if (b && b.mesh.tri.length) {
      const { pos, tri, runs } = b.mesh, flat = new Float32Array(tri.length * 3);
      for (let i = 0; i < tri.length; i++) for (let j = 0; j < 3; j++) flat[i * 3 + j] = pos[tri[i] * 3 + j];
      let g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(flat, 3));
      const edges = new EdgesGeometry(g, 24);
      if (tri.length < 900000) g = toCreasedNormals(g, 0.45); else g.computeVertexNormals();
      runs.forEach((r, i) => g.addGroup(r.from, r.to - r.from, i));
      this.runs = runs;
      this.mesh = new Mesh(g, runs.map(() => new MeshStandardMaterial({ color, roughness: 0.72, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
      this.part.add(this.mesh, new LineSegments(edges, new LineBasicMaterial({ color: '#14181f' })));
    }
    this.render();
  }
  highlight(feat: number | null) {
    if (!this.mesh) return;
    (this.mesh.material as MeshStandardMaterial[]).forEach((m, i) => { const on = feat !== null && this.runs[i].feat === feat; m.color.set(on ? '#7f9cf0' : this.color); });
    this.render();
  }
  private pick(e: PointerEvent) {
    if (!this.mesh || !this.part.visible || !this.renderer) { this.onPick(null); return; }
    const r = this.renderer.domElement.getBoundingClientRect(), c = new Raycaster();
    c.setFromCamera(new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.cam);
    const h = c.intersectObject(this.mesh)[0];
    this.onPick(h ? this.runs[h.face?.materialIndex ?? 0]?.feat ?? null : null);
  }

  // ------------------------------------------------------------ anteprima dei percorsi
  setPreview(p: Preview | null, offset = { x: 0, y: 0 }) {
    if (!this.renderer) return;
    this.clear(this.paths); this.lines = this.trav = null; this.preview = p;
    this.part.visible = !p;
    if (p) {
      const col = new Uint8Array(p.type.length * 6), src = PATH_TYPES.map((t) => new Color(TYPE_INFO[t].color));
      for (let i = 0; i < p.type.length; i++) { const c = src[p.type[i]]; for (let k = 0; k < 2; k++) { col[i * 6 + k * 3] = c.r * 255; col[i * 6 + k * 3 + 1] = c.g * 255; col[i * 6 + k * 3 + 2] = c.b * 255; } }
      const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(p.pos, 3)); g.setAttribute('color', new BufferAttribute(col, 3, true));
      this.lines = new LineSegments(g, new LineBasicMaterial({ vertexColors: true }));
      const t = new BufferGeometry(); t.setAttribute('position', new BufferAttribute(p.travel, 3));
      this.trav = new LineSegments(t, new LineBasicMaterial({ color: '#8a94a3' }));
      this.trav.visible = false;
      this.paths.add(this.lines, this.trav);
      this.paths.position.set(offset.x, offset.y, 0);
    }
    this.render();
  }
  /** Mostra gli strati da 0 a `top` compreso, oppure solo quello scelto. */
  showLayers(top: number, only: boolean, travel: boolean) {
    const p = this.preview;
    if (!p || !this.lines || !this.trav) return;
    const n = p.layerStart.length - 1, t = Math.min(n - 1, Math.max(0, top)), from = only ? t : 0;
    this.lines.geometry.setDrawRange(p.layerStart[from] * 2, (p.layerStart[t + 1] - p.layerStart[from]) * 2);
    this.trav.geometry.setDrawRange(p.travelStart[t] * 2, (p.travelStart[t + 1] - p.travelStart[t]) * 2);
    this.trav.visible = travel;
    this.render();
  }

  // ------------------------------------------------------------ inquadratura
  frame(box: { min: number[]; max: number[] } | null) {
    const b = box ?? { min: [0, 0, 0], max: [this.bed.x, this.bed.y, 0] };
    this.target.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    this.span = Math.max(12, Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2])) * (box ? 1.25 : 0.95);
  }
  fit() {
    if (!this.ctl) return;
    const dir = this.cam.position.clone().sub(this.ctl.target).normalize();
    this.ctl.target.copy(this.target); this.cam.position.copy(this.target).addScaledVector(dir, 1000); this.cam.zoom = 1;
    this.resize(); this.ctl.update();
  }
  look(v: ViewName) {
    if (!this.ctl) return;
    const d = { iso: [-0.62, -1, 0.78], top: [0, -0.0001, 1], front: [0, -1, 0], side: [1, 0, 0] }[v];
    this.ctl.target.copy(this.target); this.cam.position.copy(this.target).add(new Vector3(...(d as [number, number, number])).normalize().multiplyScalar(1000)); this.cam.zoom = 1;
    this.resize(); this.ctl.update(); this.render();
  }
}
