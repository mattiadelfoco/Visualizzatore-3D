// Riduzione della grana del tracciamento dei raggi, guidata dalla geometria: la luce si media solo fra punti
// della stessa superficie, mentre i disegni dei materiali (fughe, venature) restano nitidi perché tolti prima e rimessi dopo.
import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

const VERTICE = /* glsl */ `out vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const guida = new THREE.ShaderMaterial({
  glslVersion: THREE.GLSL3, side: THREE.DoubleSide,
  vertexShader: /* glsl */ `out vec3 vN; out vec3 vP; void main() { vN = normalMatrix * normal; vec4 p = modelViewMatrix * vec4(position, 1.0); vP = p.xyz; gl_Position = projectionMatrix * p; }`,
  fragmentShader: /* glsl */ `in vec3 vN; in vec3 vP; layout(location = 0) out vec4 normale; layout(location = 1) out vec4 posto;
    void main() { vec3 n = normalize(vN); normale = vec4(gl_FrontFacing ? n : -n, 1.0); posto = vec4(vP, 1.0); }`,
});
const passo = new THREE.ShaderMaterial({
  glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
  uniforms: { luce: { value: null }, normali: { value: null }, posti: { value: null }, tinte: { value: null }, salto: { value: 1 }, tolleranza: { value: 1 }, primo: { value: false } },
  vertexShader: VERTICE,
  fragmentShader: /* glsl */ `
    precision highp float; in vec2 vUv; out vec4 esce;
    uniform sampler2D luce, normali, posti, tinte; uniform int salto; uniform float tolleranza; uniform bool primo;
    vec3 leggi(ivec2 p, vec4 t) { vec4 c = texelFetch(luce, p, 0); if (primo) c.rgb = min(c.rgb * c.a, vec3(40.0)) / max(t.rgb, vec3(0.03)); return c.rgb; }
    float chiaro(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
    void main() {
      ivec2 p = ivec2(gl_FragCoord.xy), fine = textureSize(luce, 0) - 1; vec4 n = texelFetch(normali, p, 0), t = texelFetch(tinte, p, 0); vec3 c = leggi(p, t);
      if (n.a < 0.5) { esce = vec4(c, 1.0); return; }
      vec3 q = texelFetch(posti, p, 0).xyz; float lc = chiaro(c), peso = 0.0; vec3 somma = vec3(0.0);
      // Media locale: un puntino isolato troppo chiaro non deve decidere da solo che cosa gli somiglia.
      float ml = 0.0, mm = 0.0, k = 0.0;
      for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) { ivec2 a = clamp(p + ivec2(i, j) * salto, ivec2(0), fine); vec4 na = texelFetch(normali, a, 0); if (na.a > 0.5 && dot(na.xyz, n.xyz) > 0.9) { float l = chiaro(leggi(a, texelFetch(tinte, a, 0))); ml += l; mm += l * l; k += 1.0; } }
      ml /= max(k, 1.0); float dev = sqrt(max(mm / max(k, 1.0) - ml * ml, 0.0)), centro = mix(lc, ml, 0.7);
      float limite = t.a * tolleranza * (dev + 0.04 * ml) + 1e-4;  // t.a: 1 superfici opache, 0 specchi, vetri e metalli
      for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) {
        ivec2 a = p + ivec2(i, j) * salto; if (any(lessThan(a, ivec2(0))) || any(greaterThan(a, fine))) continue;
        vec4 na = texelFetch(normali, a, 0); if (na.a < 0.5) continue; vec4 ta = texelFetch(tinte, a, 0); vec3 ca = leggi(a, ta);
        float w = (i == 0 ? 0.375 : abs(i) == 1 ? 0.25 : 0.0625) * (j == 0 ? 0.375 : abs(j) == 1 ? 0.25 : 0.0625);
        w *= pow(max(dot(na.xyz, n.xyz), 0.0), 48.0) * exp(-abs(dot(n.xyz, texelFetch(posti, a, 0).xyz - q)) / 0.006) * exp(-abs(chiaro(ca) - centro) / limite) * (abs(ta.a - t.a) < 0.1 ? 1.0 : 0.0);
        somma += ca * w; peso += w;
      }
      esce = vec4(peso > 1e-5 ? somma / peso : c, 1.0);
    }`,
});
const finale = new THREE.ShaderMaterial({
  glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
  uniforms: { grezza: { value: null }, luce: { value: null }, tinte: { value: null }, quota: { value: 1 } },
  vertexShader: VERTICE,
  fragmentShader: /* glsl */ `
    in vec2 vUv; layout(location = 0) out highp vec4 pc_fragColor;
    #define gl_FragColor pc_fragColor
    uniform sampler2D grezza, luce, tinte; uniform float quota;
    void main() { vec4 g = texture(grezza, vUv); g.rgb *= g.a; vec3 l = texture(luce, vUv).rgb * max(texture(tinte, vUv).rgb, vec3(0.03)); gl_FragColor = vec4(mix(g.rgb, l, quota), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});

export class Pulizia {
  constructor() { this.quadro = new FullScreenQuad(passo); }
  prepara(renderer, scena, camera, w, h) { // geometria e colori propri, senza grana: una volta per inquadratura
    this.libera(); const mezzo = { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    this.geometria = new THREE.WebGLRenderTarget(w, h, { ...mezzo, count: 2 }); this.tinte = new THREE.WebGLRenderTarget(w, h, mezzo);
    this.a = new THREE.WebGLRenderTarget(w, h, { ...mezzo, depthBuffer: false }); this.b = this.a.clone();
    const prima = { fondo: scena.background, tono: renderer.toneMapping, chiaro: renderer.getClearColor(new THREE.Color()), alfa: renderer.getClearAlpha(), pulisce: renderer.autoClear, ombre: renderer.shadowMap.autoUpdate };
    scena.background = null; renderer.toneMapping = THREE.NoToneMapping; renderer.setClearColor(0xffffff, 0); renderer.autoClear = true; renderer.shadowMap.autoUpdate = false;
    scena.overrideMaterial = guida; renderer.setRenderTarget(this.geometria); renderer.render(scena, camera); scena.overrideMaterial = null;
    const veri = new Map(), semplici = new Map();
    scena.traverse((o) => {
      if (!o.isMesh || Array.isArray(o.material)) return; const m = o.material; veri.set(o, m);
      if (!semplici.has(m)) { const speculare = (m.metalness || 0) > 0.5 || (m.transmission || 0) > 0.05 || (m.transparent && m.opacity < 0.9); semplici.set(m, new THREE.MeshBasicMaterial({ map: speculare ? null : m.map || null, color: speculare ? 0xffffff : m.color || 0xffffff, side: m.side, transparent: true, opacity: speculare ? 0.02 : Math.min(1, 0.3 + 1.6 * (m.roughness ?? 1)), blending: THREE.NoBlending, toneMapped: false, depthWrite: true })); }
      o.material = semplici.get(m);
    });
    renderer.setRenderTarget(this.tinte); renderer.render(scena, camera); veri.forEach((m, o) => (o.material = m)); semplici.forEach((m) => m.dispose());
    renderer.setRenderTarget(null); renderer.setClearColor(prima.chiaro, prima.alfa); renderer.autoClear = prima.pulisce; renderer.toneMapping = prima.tono; renderer.shadowMap.autoUpdate = prima.ombre; scena.background = prima.fondo;
  }
  mostra(renderer, texture, campioni, esposizione) {
    const u = passo.uniforms, tono = renderer.toneMapping, giri = campioni < 30 ? 5 : campioni < 150 ? 4 : 3; let da = null, a = this.a;
    [u.normali.value, u.posti.value] = this.geometria.textures; u.tinte.value = this.tinte.texture; renderer.toneMapping = THREE.NoToneMapping; this.quadro.material = passo;
    for (let i = 0; i < giri; i++) { u.primo.value = i === 0; u.luce.value = i === 0 ? texture : da.texture; u.salto.value = 1 << i; u.tolleranza.value = Math.max(0.8, 4 / Math.sqrt(1 + campioni / 60)); renderer.setRenderTarget(a); this.quadro.render(renderer); da = a; a = a === this.a ? this.b : this.a; }
    const f = finale.uniforms; f.grezza.value = texture; f.luce.value = da.texture; f.tinte.value = this.tinte.texture; f.quota.value = Math.max(0, Math.min(1, 1.15 - campioni / 1400));
    renderer.setRenderTarget(null); renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = esposizione; this.quadro.material = finale; this.quadro.render(renderer); renderer.toneMapping = tono;
  }
  libera() { for (const k of ["geometria", "tinte", "a", "b"]) { this[k]?.dispose(); this[k] = null; } }
}
