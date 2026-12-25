// Materiali fisici e disegni procedurali: niente immagini da scaricare, tutto è calcolato sul posto.
import * as THREE from "three";

// --- Rumore ripetibile ai bordi ---------------------------------------------------------------
function rumore(seme) {
  const p = new Float32Array(65536);
  let s = seme * 9301 + 49297;
  for (let i = 0; i < p.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; p[i] = s / 4294967296; }
  const h = (x, y, n) => p[((((x % n) + n) % n) * 131 + (((y % n) + n) % n) * 7919 + n * 13) & 65535];
  const v = (x, y, n) => {
    const x0 = Math.floor(x), y0 = Math.floor(y); let a = x - x0, b = y - y0;
    a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b);
    return (h(x0, y0, n) * (1 - a) + h(x0 + 1, y0, n) * a) * (1 - b) + (h(x0, y0 + 1, n) * (1 - a) + h(x0 + 1, y0 + 1, n) * a) * b;
  };
  // u, v in 0..1; f celle per lato
  return (u, w, f, ottave = 5) => { let t = 0, k = 0.5, somma = 0; for (let o = 0; o < ottave; o++) { t += k * v(u * f, w * f, f); somma += k; k *= 0.5; f *= 2; } return t / somma; };
}
const misto = (a, b, t) => a + (b - a) * t;
const colore = (a, b, t) => [misto(a[0], b[0], t), misto(a[1], b[1], t), misto(a[2], b[2], t)];
const passo = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// disegna(u, v) -> [r, g, b, rilievo 0..1, ruvidità 0..1]; lato: metri coperti dall'immagine
function tessuto(n, lato, disegna, forza = 1) {
  const nx = n, ny = n, c = new Uint8ClampedArray(nx * ny * 4), alt = new Float32Array(nx * ny), ruv = new Uint8ClampedArray(nx * ny * 4);
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const q = disegna((x + 0.5) / nx, (y + 0.5) / ny), i = (y * nx + x) * 4;
    c[i] = q[0]; c[i + 1] = q[1]; c[i + 2] = q[2]; c[i + 3] = 255; alt[y * nx + x] = q[3];
    ruv[i] = 255; ruv[i + 1] = q[4] * 255; ruv[i + 2] = 0; ruv[i + 3] = 255;
  }
  const nor = new Uint8ClampedArray(nx * ny * 4), k = forza * n / 512;
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const a = (dx, dy) => alt[((y + dy + ny) % ny) * nx + ((x + dx + nx) % nx)];
    let gx = (a(-1, 0) - a(1, 0)) * k, gy = (a(0, -1) - a(0, 1)) * k; const l = Math.hypot(gx, gy, 1), i = (y * nx + x) * 4;
    nor[i] = (gx / l * 0.5 + 0.5) * 255; nor[i + 1] = (gy / l * 0.5 + 0.5) * 255; nor[i + 2] = (1 / l * 0.5 + 0.5) * 255; nor[i + 3] = 255;
  }
  const fai = (dati, srgb) => {
    const tela = document.createElement("canvas"); tela.width = nx; tela.height = ny;
    tela.getContext("2d").putImageData(new ImageData(dati, nx, ny), 0, 0);
    const t = new THREE.CanvasTexture(tela);
    t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / lato, 1 / lato); t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return { map: fai(c, true), normalMap: fai(nor, false), roughnessMap: fai(ruv, false) };
}

function legno(chiaro, scuro, seme, ruvido = 0.5) {
  const r = rumore(seme);
  return () => tessuto(1024, 1.2, (u, v) => {
    const onda = r(u * 0.999, v, 3, 3) * 0.55, fibra = r(u, v * 0.999, 4, 2);
    const anelli = 0.5 + 0.5 * Math.sin((v * 13 + onda * 5 + fibra) * Math.PI * 2);
    const pori = r(u * 0.06 % 1, v, 256, 3), fine = r((u * 0.12) % 1, v, 128, 4);
    const t = 0.50 * passo(0.1, 0.95, anelli) * (0.4 + 0.6 * onda) + 0.40 * fine + 0.12 * fibra;
    const c = colore(chiaro, scuro, Math.min(1, t));
    const buco = pori > 0.63 ? (pori - 0.63) * 2.2 : 0;
    return [c[0] * (1 - buco * 0.5), c[1] * (1 - buco * 0.55), c[2] * (1 - buco * 0.6), 0.6 - buco * 0.5 + fine * 0.05, ruvido + buco * 0.25 + 0.08 * fine];
  }, 1.2);
}

function parquet(chiaro, scuro, seme) {
  const r = rumore(seme), n = 1536, file = 12, lung = 2; // listoni 15 x 90 cm
  return () => tessuto(n, 1.8, (u, v) => {
    const f = Math.floor(v * file), sfasa = (f * 0.37) % 1, uu = (u + sfasa) % 1, k = Math.floor(uu * lung), id = f * 7 + k * 3 + 1;
    const dv = (v * file) % 1, du = (uu * lung) % 1, tono = r((id * 0.137) % 1, (id * 0.311) % 1, 64, 1);
    const su = (u * 0.5 + id * 0.173) % 1, sv = (v + id * 0.29) % 1;
    const onda = r(su, sv, 4, 3), fine = r((su * 0.1) % 1, sv, 256, 3), an = 0.5 + 0.5 * Math.sin((sv * 38 + onda * 7) * Math.PI * 2);
    const c = colore(chiaro, scuro, Math.min(1, 0.12 + tono * 0.45 + 0.22 * an * onda + 0.28 * fine));
    const g = Math.min(passo(0, 0.022, dv) * passo(0, 0.022, 1 - dv), passo(0, 0.0035, du) * passo(0, 0.0035, 1 - du));
    const m = 0.45 + 0.55 * g;
    return [c[0] * m, c[1] * m, c[2] * m, g * 0.8 + fine * 0.06, 0.42 + 0.12 * fine + (1 - g) * 0.3];
  }, 1.1);
}

function pietra(base, vena, seme, { vene = 1, scala = 3, contrasto = 0.25, lucido = 0.18 } = {}) {
  const r = rumore(seme), s = rumore(seme + 17);
  return (u, v) => {
    const w = r(u, v, scala, 6), z = s(u, v, scala, 5), nube = r(v, u, 2, 4);
    const linea = Math.pow(1 - Math.min(1, Math.abs(w - 0.5 + (z - 0.5) * 0.7) * 14), 3) * passo(0.35, 0.65, nube) * vene;
    const fine = Math.pow(1 - Math.min(1, Math.abs(z - 0.52) * 26), 2) * 0.35 * vene;
    const c = colore(base, vena, Math.min(1, linea * 0.75 + fine + (nube - 0.5) * contrasto + 0.06));
    return [...c, 0.5, lucido + 0.05 * w];
  };
}
const lastra = (f, lato = 1.8) => () => tessuto(1024, lato, f, 0.4);

function cemento(base, seme, ampiezza = 26, ruvido = 0.6) {
  const r = rumore(seme), s = rumore(seme + 5);
  return (u, v) => {
    const a = r(u, v, 3, 7) - 0.5, b = s(u, v, 90, 3) - 0.5, t = a * ampiezza * 2 + b * ampiezza * 0.7;
    return [base[0] + t, base[1] + t, base[2] + t * 0.96, 0.5 + b * 0.25, ruvido + a * 0.18];
  };
}

// Piastrelle: larghezza e altezza in metri, fuga in metri; a correre se sfalsa > 0
function piastrelle(l, h, fuga, sotto, tinta, { sfalsa = 0, colonne = 4, righe = 4, varia = 6, bordo = 0.0015, bombata = 0, ruvidoFuga = 0.85, seme = 3 } = {}) {
  const r = rumore(seme), W = l * colonne, H = h * righe, lato = Math.max(W, H), n = 1536;
  const nc = Math.round(lato / l), nr = Math.round(lato / h);
  return () => tessuto(n, lato, (u, v) => {
    const y = v * nr, f = Math.floor(y), x = (u * nc + (f % 2) * sfalsa) % nc, k = Math.floor(x);
    const dx = Math.min(x - k, 1 - x + k) * lato / nc, dy = Math.min(y - f, 1 - y + f) * lato / nr, d = Math.min(dx, dy);
    const g = passo(fuga / 2, fuga / 2 + bordo, d), id = (f * 31 + k * 17) % 97;
    const tono = (r((id * 0.137) % 1, (id * 0.733) % 1, 64, 1) - 0.5) * 2 * varia;
    const q = sotto((u + id * 0.271) % 1, (v + id * 0.617) % 1);
    const cur = bombata ? bombata * Math.min(1, d / (Math.min(l, h) * 0.35)) : 0;
    return [misto(tinta[0], q[0] + tono, g), misto(tinta[1], q[1] + tono, g), misto(tinta[2], q[2] + tono, g), g * (0.8 + cur) + (q[3] - 0.5) * 0.1 * g, misto(ruvidoFuga, q[4], g)];
  }, 2.2);
}

function stoffa(base, seme) {
  const r = rumore(seme);
  return () => tessuto(512, 0.12, (u, v) => {
    const a = Math.sin(u * Math.PI * 2 * 40), b = Math.sin(v * Math.PI * 2 * 40), su = (Math.floor(u * 40) + Math.floor(v * 40)) % 2 ? a * a : b * b;
    const t = (r(u, v, 60, 3) - 0.5) * 42 + (su - 0.5) * 24;
    return [base[0] + t, base[1] + t, base[2] + t, su, 0.95];
  }, 1.4);
}
function spazzolato(base, ruvido, seme) {
  const r = rumore(seme);
  return () => tessuto(512, 0.4, (u, v) => { const t = r((u * 0.02) % 1, v, 200, 3) - 0.5; return [base[0] + t * 22, base[1] + t * 22, base[2] + t * 22, 0.5 + t * 0.2, ruvido + t * 0.25]; }, 0.5);
}
const piatto = (c, r = 0.5) => () => [...c, 0.5, r];

const F = (color, roughness = 0.5, altro = {}) => ({ color, roughness, ...altro });
const smalto = (c, r = 0.32) => F(c, r, { clearcoat: 0.0 });
export const MATERIALI = {
  ceramica: F(0xf4f4f1, 0.12, { clearcoat: 1, clearcoatRoughness: 0.04, specularIntensity: 1 }),
  ceramica_opaca: F(0xefeeea, 0.55), ceramica_nera: F(0x232326, 0.5), acrilico: F(0xf4f5f6, 0.16, { clearcoat: 0.8, clearcoatRoughness: 0.06 }),
  resina_bianca: F(0xeeeeea, 0.62), resina_grigia: { t: lastra(cemento([122, 120, 116], 41, 16, 0.7), 1.2), roughness: 1, forza: 0.6 },
  cromo: F(0xe4e8ec, 0.05, { metalness: 1 }), cromo_satinato: F(0xc4c8cc, 0.28, { metalness: 1 }), alluminio: F(0xb6b9bd, 0.36, { metalness: 1 }),
  acciaio: { t: spazzolato([186, 188, 190], 0.36, 5), metalness: 1, roughness: 1 }, ottone: { t: spazzolato([206, 164, 98], 0.34, 6), metalness: 1, roughness: 1 },
  nero_opaco: F(0x1c1d1f, 0.55), vetro: F(0xe6f2f1, 0.02, { vetro: 0.13 }), vetro_satinato: F(0xe9f1f1, 0.45, { vetro: 0.62 }), vetro_bordo: F(0x9dbcb2, 0.1),
  vetro_scuro: F(0x12161a, 0.04, { vetro: 0.86 }), vetro_nero: F(0x08090b, 0.05, { clearcoat: 1, clearcoatRoughness: 0.02 }), specchio: F(0xf2f6f6, 0.0, { metalness: 1, specchio: true }),
  laccato_bianco: smalto(0xf0efeb), laccato_grigio: smalto(0x7a7e80), laccato_verde: smalto(0x84937f), laccato_blu: smalto(0x26364c),
  rovere: { t: legno([206, 170, 126], [150, 110, 72], 11), roughness: 1 }, noce: { t: legno([128, 92, 64], [66, 42, 28], 12), roughness: 1 }, frassino: { t: legno([226, 206, 176], [186, 158, 122], 13), roughness: 1 },
  marmo: { t: lastra(pietra([236, 235, 232], [138, 140, 146], 21)), roughness: 1 }, quarzo: { t: lastra(cemento([230, 228, 223], 22, 5, 0.22), 0.8), roughness: 1 }, ardesia: { t: lastra(cemento([58, 59, 62], 23, 10, 0.62), 1.2), roughness: 1 },
  smalto_bianco: F(0xf3f3f1, 0.22, { clearcoat: 0.6, clearcoatRoughness: 0.1 }), lamiera_bianca: F(0xf1f2f3, 0.26, { clearcoat: 0.5, clearcoatRoughness: 0.12 }), pvc_bianco: F(0xf3f3f0, 0.38),
  plastica_bianca: F(0xeeeeec, 0.4), plastica_grigia: F(0x74777b, 0.45), gomma: F(0x161616, 0.85), carta: F(0xf4f3f0, 0.95), argilla: F(0xccc7be, 0.75),
  tessuto_grigio: { t: stoffa([138, 139, 140], 31), roughness: 1, sheen: 0.5 }, tessuto_chiaro: { t: stoffa([222, 216, 205], 32), roughness: 1, sheen: 0.5 }, tessuto_blu: { t: stoffa([66, 84, 110], 33), roughness: 1, sheen: 0.5 }, tessuto_verde: { t: stoffa([84, 100, 82], 34), roughness: 1, sheen: 0.5 },
  paralume: F(0xfaf3e4, 0.7, { emissive: 0xffe2b0, emissiveIntensity: 0.9 }), foglia: F(0x47703a, 0.5), terra: F(0x3a2b20, 0.95), intonaco: F(0xf0eee9, 0.9), taglio: F(0x4a4f57, 0.8),
  gommapiuma: F(0xe0e0e0, 0.9),
  // superfici della stanza
  pittura_bianca: F(0xf3f1ec, 0.92), pittura_calda: F(0xe9dfd0, 0.92), pittura_grigia: F(0xc9cac9, 0.92), pittura_salvia: F(0xb7c0ae, 0.92), pittura_blu: F(0x6f8296, 0.92), pittura_terracotta: F(0xc08a6e, 0.92),
  gres_grigio: { t: piastrelle(0.6, 0.6, 0.003, cemento([168, 166, 161], 51, 12, 0.48), [128, 126, 122], { colonne: 3, righe: 3 }), roughness: 1 },
  gres_chiaro: { t: piastrelle(0.6, 0.6, 0.003, cemento([214, 208, 197], 52, 9, 0.46), [176, 170, 160], { colonne: 3, righe: 3 }), roughness: 1 },
  gres_antracite: { t: piastrelle(0.6, 0.6, 0.003, cemento([84, 85, 87], 53, 10, 0.5), [58, 58, 60], { colonne: 3, righe: 3 }), roughness: 1 },
  gres_marmo: { t: piastrelle(0.6, 0.6, 0.002, pietra([238, 237, 234], [150, 152, 158], 54, { lucido: 0.1 }), [205, 204, 201], { colonne: 3, righe: 3, varia: 3 }), roughness: 1 },
  parquet_rovere: { t: parquet([208, 172, 128], [150, 112, 74], 61), roughness: 1 }, parquet_noce: { t: parquet([134, 96, 68], [72, 46, 32], 62), roughness: 1 },
  resina: { t: lastra(cemento([186, 183, 177], 63, 14, 0.34), 2.4), roughness: 1 },
  piastrelle_chiare: { t: piastrelle(0.6, 0.3, 0.002, cemento([232, 229, 222], 71, 4, 0.34), [206, 203, 196], { colonne: 2, righe: 4, varia: 3 }), roughness: 1 },
  piastrelle_metro: { t: piastrelle(0.2, 0.1, 0.002, piatto([244, 244, 240], 0.08), [196, 194, 188], { sfalsa: 0.5, colonne: 4, righe: 8, varia: 4, bordo: 0.006 }), roughness: 1 },
  piastrelle_verdi: { t: piastrelle(0.2, 0.075, 0.002, cemento([104, 128, 112], 73, 14, 0.12), [186, 188, 178], { sfalsa: 0.5, colonne: 3, righe: 8, varia: 16, bordo: 0.004 }), roughness: 1 },
  piastrelle_marmo: { t: piastrelle(0.6, 0.3, 0.0015, pietra([238, 237, 234], [146, 148, 154], 74, { lucido: 0.1 }), [210, 209, 206], { colonne: 2, righe: 4, varia: 3 }), roughness: 1 },
  piastrelle_cemento: { t: piastrelle(0.6, 0.6, 0.002, cemento([156, 154, 150], 75, 14, 0.55), [122, 120, 117], { colonne: 3, righe: 3 }), roughness: 1 },
  mosaico: { t: piastrelle(0.025, 0.025, 0.0018, cemento([176, 192, 194], 76, 8, 0.14), [224, 224, 220], { colonne: 16, righe: 16, varia: 26, bordo: 0.0008 }), roughness: 1 },
};

const pronti = new Map();
export function materiale(nome, realistico = false) {
  const chiave = nome + (realistico ? "*" : "");
  if (pronti.has(chiave)) return pronti.get(chiave);
  const { t, vetro, specchio, forza, ...p } = MATERIALI[nome] || MATERIALI.argilla;
  const m = new THREE.MeshPhysicalMaterial({ ...p, side: THREE.FrontSide });
  if (t) {
    const base = pronti.get(nome + (realistico ? "" : "*"));
    Object.assign(m, base ? { map: base.map, normalMap: base.normalMap, roughnessMap: base.roughnessMap } : t());
    m.normalScale.setScalar(forza ?? 1);
  }
  if (p.sheen) { m.sheenRoughness = 0.6; m.sheenColor.set(0xffffff); }
  if (vetro !== undefined) {
    m.metalness = 0; m.ior = 1.5;
    if (realistico) {
      if (vetro < 0.8) { m.transmission = 1; m.thickness = 0; m.thinFilm = true; m.color.lerp(new THREE.Color(1, 1, 1), 0.6); m.side = THREE.DoubleSide; }
    } else { m.transparent = true; m.opacity = vetro; m.depthWrite = vetro > 0.8; m.envMapIntensity = 1.6; m.side = THREE.DoubleSide; }
  }
  m.name = nome; m.userData = { vetro, specchio };
  pronti.set(chiave, m);
  return m;
}
