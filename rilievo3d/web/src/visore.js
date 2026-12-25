// Visualizzazione della stanza: immediata mentre ci si muove, fotorealistica (raggi di luce simulati) su richiesta.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { RectAreaLightUniformsLib } from "three/examples/jsm/lights/RectAreaLightUniformsLib.js";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { EffectComposer, RenderPass, EffectPass, SMAAEffect, ToneMappingEffect, ToneMappingMode } from "postprocessing";
import { N8AOPostPass } from "n8ao";
import { WebGLPathTracer, PhysicalSpotLight, DenoiseMaterial } from "three-gpu-pathtracer";
import { materiale } from "./materiali.js";

const mm = (v) => Math.round(v * 1000);

export class Visore {
  constructor(contenitore, { alScegliere = () => {}, alMisurare = () => {} } = {}) {
    this.dove = contenitore; this.alScegliere = alScegliere; this.alMisurare = alMisurare;
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance", preserveDrawingBuffer: true }));
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.NoToneMapping; r.toneMappingExposure = 1;
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    contenitore.appendChild(r.domElement);
    this.etichette = document.createElement("div"); this.etichette.className = "etichette"; contenitore.appendChild(this.etichette);
    RectAreaLightUniformsLib.init();
    this.scena = new THREE.Scene(); this.scena.background = new THREE.Color(0xe9ebee);
    this.mondo = new THREE.Group(); this.mondo.rotation.x = -Math.PI / 2; this.scena.add(this.mondo);
    this.luci = new THREE.Group(); this.mondo.add(this.luci);
    this.segni = new THREE.Group(); this.mondo.add(this.segni);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.03, 60);
    this.orbita = new OrbitControls(this.camera, r.domElement); this.orbita.enableDamping = true; this.orbita.dampingFactor = 0.08; this.orbita.maxPolarAngle = Math.PI * 0.495;
    this.vista = "esterno"; this.gira = { a: 0, b: 0 }; this.tasti = new Set();
    this.compositore = new EffectComposer(r, { frameBufferType: THREE.HalfFloatType });
    this.compositore.addPass(new RenderPass(this.scena, this.camera));
    this.ombre = new N8AOPostPass(this.scena, this.camera, 100, 100);
    Object.assign(this.ombre.configuration, { aoRadius: 0.45, distanceFalloff: 0.6, intensity: 2.6, gammaCorrection: false, halfRes: devicePixelRatio > 1.5 });
    this.ombre.setQualityMode("High");
    this.compositore.addPass(this.ombre);
    this.tono = new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL });
    this.compositore.addPass(new EffectPass(this.camera, new SMAAEffect(), this.tono));
    this.scelto = null; this.metro = null; this.punti = null; this.serve = true;
    this._eventi();
    new ResizeObserver(() => this.misura()).observe(contenitore); this.misura();
    r.setAnimationLoop((t) => this.disegna(t));
  }

  misura() {
    const w = Math.max(this.dove.clientWidth, 2), h = Math.max(this.dove.clientHeight, 2);
    this.renderer.setSize(w, h); this.compositore.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.serve = true;
    if (this.foto) this.ferma();
  }

  // --- Contenuto ------------------------------------------------------------------------------
  carica(info, binario) {
    this.ferma(); const prima = this.info; this.info = info;
    for (const c of this.corpi || []) { this.mondo.remove(c); c.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); if (o.isReflector) o.dispose?.(); } }); }
    this.corpi = []; this.riflessi = [];
    for (const d of info.corpi) {
      const g = new THREE.Group(); g.position.set(d.x, d.y, 0); g.rotation.z = (d.rotazione * Math.PI) / 180; g.userData = d;
      for (const q of d.reticoli) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(binario, q.v, q.vertici * 3).slice(), 3));
        geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(binario, q.n, q.vertici * 3).slice(), 3));
        geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(binario, q.uv, q.vertici * 2).slice(), 2));
        geo.setIndex(new THREE.BufferAttribute(new Uint32Array(binario, q.f, q.triangoli * 3).slice(), 1));
        const m = new THREE.Mesh(geo, materiale(q.materiale)); m.userData = { materiale: q.materiale, parte: q.parte };
        const v = m.material.userData.vetro; m.castShadow = d.tipo === "elemento" && !(v < 0.8); m.receiveShadow = !(v < 0.8);
        g.add(m);
        if (m.material.userData.specchio) this._specchio(g, m);
      }
      this.mondo.add(g); this.corpi.push(g);
    }
    this._illumina();
    if (!prima) this.guarda("esterno"); else { this.evidenzia(this.scelto?.codice); }
    this.serve = true;
  }

  _specchio(g, m) { // la faccia piana verso la stanza diventa uno specchio vero
    const p = m.geometry.attributes.position, f = m.geometry.index.array; let y = -1e9;
    for (let i = 0; i < p.count; i++) y = Math.max(y, p.getY(i));
    const pos = [];
    for (let i = 0; i < f.length; i += 3) if ([0, 1, 2].every((k) => Math.abs(p.getY(f[i + k]) - y) < 1e-4)) for (let k = 0; k < 3; k++) pos.push(-p.getX(f[i + k]), p.getZ(f[i + k]), 0);
    if (!pos.length) return;
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.computeVertexNormals();
    const w = new Reflector(geo, { textureWidth: 1024, textureHeight: 1024, clipBias: 0, multisample: 4, color: 0xb9bdbd });
    w.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0))); // il piano XY dello specchio diventa la faccia verso la stanza
    w.position.y = y + 0.0015; w.userData.riflesso = true; g.add(w); this.riflessi.push(w);
  }

  _illumina() {
    this.luci.clear(); this.fari = [];
    const { contorno, altezza: h, finestre, pareti } = this.info;
    const xs = contorno.map((p) => p[0]), ys = contorno.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const dentro = (x, y) => { let c = false; for (let i = 0, j = contorno.length - 1; i < contorno.length; j = i++) { const [a, b] = contorno[i], [d, e] = contorno[j]; if (b > y !== e > y && x < ((d - a) * (y - b)) / (e - b) + a) c = !c; } return c; };
    const nx = Math.max(1, Math.round((x1 - x0) / 1.6)), ny = Math.max(1, Math.round((y1 - y0) / 1.6)), area = Math.max(2, (x1 - x0) * (y1 - y0));
    const posti = []; for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { const x = x0 + ((i + 0.5) * (x1 - x0)) / nx, y = y0 + ((j + 0.5) * (y1 - y0)) / ny; if (dentro(x, y)) posti.push([x, y]); }
    if (!posti.length) posti.push(this.info.stazione.slice(0, 2));
    const forza = (area * 7.2) / posti.length;
    posti.forEach(([x, y], i) => {
      const s = new PhysicalSpotLight(0xfff9f2, forza, 0, 1.12, 0.9, 2); s.radius = 0.045; s.position.set(x, y, h - 0.012); s.target.position.set(x, y, 0);
      s.castShadow = i < 6; s.shadow.mapSize.set(1024, 1024); s.shadow.bias = -0.0004; s.shadow.normalBias = 0.012; s.shadow.radius = 5; s.shadow.camera.near = 0.05; s.shadow.camera.far = h + 1;
      this.luci.add(s, s.target); this.fari.push(s);
      const d = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.004, 32).rotateX(Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: 0xffffff, emissive: 0xfffbf5, emissiveIntensity: 4, roughness: 0.6 })); d.position.set(x, y, h - 0.003); d.userData.faretto = true; this.luci.add(d);
    });
    this.riempi = new THREE.RectAreaLight(0xfffdfa, 2.6, (x1 - x0) * 0.55, (y1 - y0) * 0.55); this.riempi.position.set((x0 + x1) / 2, (y0 + y1) / 2, h - 0.03); this.luci.add(this.riempi);
    for (const f of finestre) {
      const w = pareti.find((p) => p.codice === f.parete), a = new THREE.Vector2(...w.a), d = new THREE.Vector2(...w.b).sub(a).normalize(), n = new THREE.Vector2(-d.y, d.x), c = a.clone().addScaledVector(d, (f.u0 + f.u1) / 2).addScaledVector(n, 0.02);
      const l = new THREE.RectAreaLight(0xd9e8ff, 7, (f.u1 - f.u0) * 0.9, (f.z1 - f.z0) * 0.9); l.position.set(c.x, c.y, (f.z0 + f.z1) / 2);
      l.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(d.x, d.y, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(-n.x, -n.y, 0))); this.luci.add(l);
    }
    this._sonda(x0, x1, y0, y1, h);
  }

  _sonda(x0, x1, y0, y1, h) { // luce rimbalzata: la stanza illuminata si guarda da sola, due volte
    const r = this.renderer, t = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const cubo = new THREE.CubeCamera(0.05, 40, t), [sx, sy] = this.info.stazione; cubo.position.set(sx, Math.min(1.45, h * 0.6), -sy); this.scena.add(cubo);
    const pmrem = new THREE.PMREMGenerator(r), via = [...this.riflessi, this.segni, ...(this.punti ? [this.punti] : [])]; via.forEach((o) => (o.visible = false)); this.corpi.forEach((c) => (c.visible = true));
    this.scena.environment = null; const cielo = this.scena.background; this.scena.background = new THREE.Color(0x9fb4c8);
    const base = new THREE.HemisphereLight(0xffffff, 0xb8b0a6, 0.9); this.scena.add(base);
    let vecchio = this.ambiente;
    for (let giro = 0; giro < 3; giro++) { cubo.update(r, this.scena); const e = pmrem.fromCubemap(t.texture); vecchio?.dispose(); vecchio = e; this.scena.environment = e.texture; this.scena.environmentIntensity = 1; base.intensity = 0; }
    this.esposizione = this._esponi(t);
    this.ambiente = vecchio; this.scena.remove(base, cubo); t.dispose(); pmrem.dispose(); this.scena.background = cielo.set(0xe9ebee).multiplyScalar(0.93 / this.esposizione); for (const x of [materiale("taglio"), materiale("taglio", true)]) { x.color.set(0); x.emissive.set(0x46525d); x.emissiveIntensity = 0.93 / this.esposizione; x.specularIntensity = 0; } via.forEach((o) => (o.visible = true));
  }

  _esponi(t) { // come l'occhio: la luminosità media della stanza decide l'esposizione
    const n = t.width, q = new Uint16Array(n * n * 4), h = THREE.DataUtils.fromHalfFloat, v = [];
    for (let f = 0; f < 6; f++) { this.renderer.readRenderTargetPixels(t, 0, 0, n, n, q, f); for (let i = 0; i < q.length; i += 4 * 37) v.push(0.2126 * h(q[i]) + 0.7152 * h(q[i + 1]) + 0.0722 * h(q[i + 2])); }
    v.sort((a, b) => a - b); const alto = v[Math.floor(v.length * 0.8)], media = v.reduce((a, b) => a + b, 0) / v.length;
    return Math.min(6, Math.max(0.02, 0.62 / Math.max(0.7 * alto + 0.3 * Math.min(media, alto), 1e-3)));
  }

  // --- Punto di vista ---------------------------------------------------------------------------
  guarda(vista) {
    this.ferma(); this.vista = vista; const { contorno, altezza: h, stazione } = this.info;
    const xs = contorno.map((p) => p[0]), ys = contorno.map((p) => p[1]), c = new THREE.Vector3((Math.min(...xs) + Math.max(...xs)) / 2, 0, -(Math.min(...ys) + Math.max(...ys)) / 2), g = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), h);
    this.orbita.enabled = vista !== "interno";
    if (vista === "interno") {
      this.camera.fov = 68; this.camera.position.set(stazione[0], Math.min(1.55, h - 0.3), -stazione[1]);
      let meglio = 0, lontano = 0; for (let a = 0; a < 360; a += 10) { const t = this._libero(this.camera.position, a); if (t > lontano) { lontano = t; meglio = a; } }
      const d = new THREE.Vector3(-Math.sin((meglio * Math.PI) / 180), 0, -Math.cos((meglio * Math.PI) / 180)); // si arretra per vedere di più
      this.camera.position.addScaledVector(d, -Math.max(0, this._libero(this.camera.position, meglio + 180) - 0.35)); this.gira = { a: (meglio * Math.PI) / 180, b: -0.16 }; this._testa();
    } else {
      this.camera.fov = 32; const k = 0.5 * g / Math.tan((16 * Math.PI) / 180);
      this.orbita.target.copy(c).setY(vista === "alto" ? 0 : h * 0.32); this.camera.up.set(0, 1, 0);
      this.camera.position.copy(this.orbita.target).add(vista === "alto" ? new THREE.Vector3(0, k * 1.35, 0.001) : new THREE.Vector3(-0.62, 0.95, 0.85).normalize().multiplyScalar(k * 1.75));
      this.orbita.update();
    }
    this.camera.updateProjectionMatrix(); this.serve = true;
  }
  _libero(p, gradi) { const a = (gradi * Math.PI) / 180, r = new THREE.Raycaster(p, new THREE.Vector3(-Math.sin(a), 0, -Math.cos(a)), 0.02, 30); const k = r.intersectObjects(this.corpi, true).find((x) => !x.object.userData.riflesso); return k ? k.distance : 0; }
  _testa() { this.camera.rotation.set(this.gira.b, this.gira.a, 0, "YXZ"); this.serve = true; }

  _eventi() {
    const el = this.renderer.domElement; let giu = null;
    el.addEventListener("pointerdown", (e) => { giu = { x: e.clientX, y: e.clientY, mosso: false }; el.setPointerCapture?.(e.pointerId); if (this.foto) this.ferma(); });
    el.addEventListener("pointermove", (e) => {
      if (!giu) return; const dx = e.movementX, dy = e.movementY; if (Math.hypot(e.clientX - giu.x, e.clientY - giu.y) > 4) giu.mosso = true;
      if (this.vista === "interno" && giu.mosso) { this.gira.a += dx * 0.0032; this.gira.b = Math.max(-1.45, Math.min(1.45, this.gira.b + dy * 0.0032)); this._testa(); }
    });
    el.addEventListener("pointerup", (e) => { if (giu && !giu.mosso) this._clic(e); giu = null; });
    el.addEventListener("wheel", (e) => { if (this.foto) this.ferma(); if (this.vista === "interno") { e.preventDefault(); this._cammina(-Math.sign(e.deltaY) * 0.12, 0); } }, { passive: false });
    addEventListener("keydown", (e) => { if (!/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) this.tasti.add(e.key.toLowerCase()); });
    addEventListener("keyup", (e) => this.tasti.delete(e.key.toLowerCase()));
    this.orbita.addEventListener("change", () => (this.serve = true));
  }
  _cammina(avanti, lato) {
    const a = this.gira.a, d = new THREE.Vector3(-Math.sin(a) * avanti + Math.cos(a) * lato, 0, -Math.cos(a) * avanti - Math.sin(a) * lato), l = d.length(); if (l < 1e-6) return;
    const r = new THREE.Raycaster(this.camera.position, d.clone().normalize(), 0, l + 0.2), k = r.intersectObjects(this.corpi, true).find((x) => !x.object.userData.riflesso); if (!k) this.camera.position.add(d); this.serve = true; if (this.foto) this.ferma();
  }

  _colpo(e) {
    const q = this.renderer.domElement.getBoundingClientRect(), r = new THREE.Raycaster(); r.setFromCamera(new THREE.Vector2(((e.clientX - q.left) / q.width) * 2 - 1, 1 - ((e.clientY - q.top) / q.height) * 2), this.camera);
    return r.intersectObjects(this.corpi.filter((c) => c.visible), true).find((x) => !x.object.userData.riflesso);
  }
  _clic(e) {
    const k = this._colpo(e);
    if (this.metro) { if (k) this._punto(this.mondo.worldToLocal(k.point.clone())); return; }
    let g = k?.object; while (g && g.parent !== this.mondo) g = g.parent;
    this.alScegliere(g?.userData.tipo === "elemento" ? g.userData.codice : null);
  }

  // --- Segni: elemento scelto, metro, punti dello scanner -------------------------------------------
  evidenzia(codice) {
    this.scelto = this.info?.corpi.find((c) => c.codice === codice && c.tipo === "elemento") || null; this._segni();
  }
  misuraDistanza(acceso) { this.metro = acceso ? [] : null; this._segni(); }
  _punto(p) { if (this.metro.length === 2) this.metro = []; this.metro.push(p); this._segni(); if (this.metro.length === 2) this.alMisurare(mm(this.metro[0].distanceTo(this.metro[1]))); }
  _segni() {
    this.segni.traverse((o) => o.geometry?.dispose()); this.segni.clear(); this.etichette.replaceChildren(); this.scritte = [];
    const linea = (punti, colore) => { const l = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(punti), new THREE.LineBasicMaterial({ color: colore, depthTest: false, transparent: true })); l.renderOrder = 9; this.segni.add(l); };
    const scritta = (p, testo, classe) => { const e = document.createElement("span"); e.textContent = testo; e.className = classe; this.etichette.appendChild(e); this.scritte.push([p, e]); };
    const s = this.scelto;
    if (s) {
      const a = (s.rotazione * Math.PI) / 180, P = (x, y, z) => new THREE.Vector3(s.x + Math.cos(a) * x - Math.sin(a) * y, s.y + Math.sin(a) * x + Math.cos(a) * y, z), l = s.l / 2, v = [];
      for (const z of [s.z0, s.z1]) v.push(P(-l, 0, z), P(l, 0, z), P(l, 0, z), P(l, s.p, z), P(l, s.p, z), P(-l, s.p, z), P(-l, s.p, z), P(-l, 0, z)); for (const [x, y] of [[-l, 0], [l, 0], [l, s.p], [-l, s.p]]) v.push(P(x, y, s.z0), P(x, y, s.z1));
      linea(v, 0xe8590c); scritta(P(0, s.p, s.z1), `L ${mm(s.l)}`, "quota"); scritta(P(l, s.p / 2, s.z1), `P ${mm(s.p)}`, "quota"); scritta(P(-l, s.p, (s.z0 + s.z1) / 2), `H ${mm(s.z1 - s.z0)}`, "quota"); if (s.z0 > 0.03) { linea([P(-l, s.p, 0), P(-l, s.p, s.z0)], 0xe8590c); scritta(P(-l, s.p, s.z0 / 2), `da terra ${mm(s.z0)}`, "quota"); }
    }
    if (this.metro) {
      for (const p of this.metro) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.012, 16, 12), new THREE.MeshBasicMaterial({ color: 0x1971c2, depthTest: false, transparent: true })); m.position.copy(p); m.renderOrder = 9; this.segni.add(m); }
      if (this.metro.length === 2) { linea(this.metro, 0x1971c2); scritta(this.metro[0].clone().lerp(this.metro[1], 0.5), `${mm(this.metro[0].distanceTo(this.metro[1]))} mm`, "metro"); }
    }
    this.serve = true;
  }
  _posaScritte() {
    const w = this.dove.clientWidth, h = this.dove.clientHeight, q = new THREE.Vector3();
    const messe = [];
    for (const [p, e] of this.scritte || []) {
      q.copy(p); this.mondo.localToWorld(q).project(this.camera); const visibile = q.z < 1 && !this.foto; e.style.display = visibile ? "" : "none"; if (!visibile) continue;
      const x = ((q.x + 1) / 2) * w, largo = e.offsetWidth / 2 + 2; let y = ((1 - q.y) / 2) * h;
      for (let giro = 0; giro < 6; giro++) { const urta = messe.find((m) => Math.abs(m[0] - x) < m[2] + largo && Math.abs(m[1] - y) < 22); if (!urta) break; y = urta[1] + 23; }  // mai una scritta sopra l'altra
      messe.push([x, y, largo]); e.style.transform = `translate(-50%,-50%) translate(${x}px,${y}px)`;
    }
  }
  mostraPunti(posizioni, scarti) { // scarti in millimetri fra punto misurato e modello
    if (this.punti) { this.mondo.remove(this.punti); this.punti.geometry.dispose(); this.punti = null; }
    this.serve = true; if (!posizioni) return;
    const c = new Float32Array(posizioni.length), a = new THREE.Color(), scala = [[0, 0x2b8a3e], [8, 0x94d82d], [16, 0xffd43b], [30, 0xf03e3e]].map(([s, x]) => [s, new THREE.Color(x)]);
    for (let i = 0; i < scarti.length; i++) { const s = Math.min(29.9, scarti[i]), k = scala.findIndex((q) => q[0] > s); a.copy(scala[k - 1][1]).lerp(scala[k][1], (s - scala[k - 1][0]) / (scala[k][0] - scala[k - 1][0])); c.set([a.r, a.g, a.b], i * 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(posizioni, 3)); g.setAttribute("color", new THREE.BufferAttribute(c, 3));
    this.punti = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.007, vertexColors: true, toneMapped: false })); this.mondo.add(this.punti);
  }

  // --- Disegno ------------------------------------------------------------------------------------
  _nascondi() { // guardando da fuori spariscono i muri davanti, con porte e specchi
    if (!this.info) return; const p = this.mondo.worldToLocal(this.camera.position.clone()), via = new Set();
    for (const w of this.info.pareti) { const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], l = Math.hypot(dx, dy); if (((p.x - w.a[0]) * -dy + (p.y - w.a[1]) * dx) / l < 0) via.add(w.codice); }
    for (const c of this.corpi) { const d = c.userData; c.visible = d.tipo === "guscio" ? !via.has(d.codice) && !(d.codice === "soffitto" && p.z > this.info.altezza) : !(via.has(d.parete) && (d.serramento || d.p < 0.16)); }
    for (const l of this.luci.children) if (l.userData.faretto) l.visible = p.z < this.info.altezza;
  }
  disegna(t) {
    const dt = Math.min(0.05, (t - (this.ultimo || t)) / 1000); this.ultimo = t; if (!this.info || !this.dove.clientWidth) return;
    if (this.vista === "interno" && this.tasti.size) { const k = (a, ...b) => (b.some((x) => this.tasti.has(x)) ? a : 0); this._cammina((k(1, "w", "arrowup") - k(1, "s", "arrowdown")) * dt * 1.5, (k(1, "d", "arrowright") - k(1, "a", "arrowleft")) * dt * 1.5); }
    if (this.foto) return this._fotogramma();
    if (this.orbita.enabled) this.orbita.update();
    if (!this.serve) return; this.serve = false;
    this._nascondi(); this.renderer.toneMappingExposure = this.esposizione; this.compositore.render(dt); this._posaScritte();
  }

  // --- Fotorealismo: si seguono i raggi di luce uno per uno --------------------------------------------
  fotorealistico({ campioni = 400, avanza = () => {}, scala = 1 } = {}) {
    this.ferma(); this._nascondi(); const r = this.renderer;
    if (!this.tracciatore) { const p = (this.tracciatore = new WebGLPathTracer(r)); p.tiles.set(2, 2); p.renderDelay = 0; p.fadeDuration = 0; p.minSamples = 1; p.dynamicLowRes = false; p.textureSize.set(1024, 1024); p.rasterizeScene = false; p.filterGlossyFactor = 0.5; p.bounces = 8; p.transmissiveBounces = 8; p.multipleImportanceSampling = true; p.renderToCanvas = false; }
    this.tracciatore.renderScale = scala;
    this.riflessi.forEach((o) => (o.visible = false)); this.segni.visible = false; if (this.punti) this.punti.visible = false;
    for (const c of this.corpi) for (const m of c.children) if (m.userData.materiale) m.material = materiale(m.userData.materiale, true);
    const amb = this.scena.environment, dentro = this.vista === "interno"; this.scena.environment = null; const fondo = this.scena.background;
    const cielo = new THREE.DataTexture(new Float32Array([...Array(8)].flatMap(() => (dentro ? [0.55, 0.68, 0.85, 1] : [0.62, 0.63, 0.65, 1]))), 4, 2, THREE.RGBAFormat, THREE.FloatType); cielo.mapping = THREE.EquirectangularReflectionMapping; cielo.minFilter = cielo.magFilter = THREE.LinearFilter; cielo.needsUpdate = true;
    this.scena.environment = cielo; this.scena.environmentIntensity = dentro ? 1.4 : 0.9; this.riempi.intensity = 3.4;
    this.foto = { campioni, avanza, amb, fondo, cielo, fatti: -1 };
    this.tracciatore.setScene(this.scena, this.camera); this._posaScritte();
  }
  _fotogramma() {
    const p = this.tracciatore, f = this.foto; if (p.samples < f.campioni) p.renderSample();
    const n = Math.floor(p.samples); if (n !== f.fatti && n > 0) { f.fatti = n; this._mostra(n); f.avanza(n, f.campioni); }
  }
  _mostra(n) {
    const r = this.renderer; if (!this.quadro) this.quadro = new FullScreenQuad(new DenoiseMaterial());
    const m = this.quadro.material, resta = Math.max(0, 1 - n / 900); m.map = this.tracciatore.target.texture; m.sigma = 1 + 4 * resta; m.threshold = 0.02 + 0.10 * resta * resta; m.kSigma = 1;
    m.toneMapped = true; r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = this.esposizione; r.autoClear = false; r.setRenderTarget(null); r.clear(); this.quadro.render(r); r.autoClear = true; r.toneMapping = THREE.NoToneMapping;
  }
  ferma() {
    const f = this.foto; if (!f) return; this.foto = null; this.scena.environment = f.amb; this.scena.environmentIntensity = 1; this.scena.background = f.fondo; f.cielo.dispose(); this.riempi.intensity = 2.6;
    this.riflessi.forEach((o) => (o.visible = true)); this.segni.visible = true; if (this.punti) this.punti.visible = true;
    for (const c of this.corpi) for (const m of c.children) if (m.userData.materiale) m.material = materiale(m.userData.materiale);
    this.serve = true; f.avanza(-1, 0);
  }
  immagine() { if (!this.foto) { this._nascondi(); this.renderer.toneMappingExposure = this.esposizione; this.compositore.render(0); } return new Promise((ok) => this.renderer.domElement.toBlob(ok, "image/png")); }
}
