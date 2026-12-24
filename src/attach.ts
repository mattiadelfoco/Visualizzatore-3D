import type { Pixels } from './trace.ts';

/** Una foto o una pagina di PDF allegata alla richiesta. */
export interface Shot { id: number; name: string; canvas: HTMLCanvasElement; mm?: [number, number]; text?: string; pdf: boolean }
export const isShot = (f: File) => /^image\//.test(f.type) || f.type === 'application/pdf' || /\.(pdf|jpe?g|png|webp|gif|bmp|svg|heic|heif|avif)$/i.test(f.name);
let nextId = 1;
const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const base = (n: string) => n.replace(/\.[^.]*$/, '').slice(0, 60) || 'Immagine';

async function picture(f: File): Promise<Shot> {
  const u = URL.createObjectURL(f), im = new Image();
  try {
    im.src = u;
    try { await im.decode(); } catch { throw new Error(/hei[cf]$/i.test(f.name) ? 'Il browser non apre le foto HEIC. Salvala come JPG e riprova.' : `«${f.name}» non è un'immagine che il browser sa aprire. Prova con JPG o PNG.`); }
    const w = im.naturalWidth || 1000, h = im.naturalHeight || 1000, k = Math.min(/svg/.test(f.type) ? 4 : 1, 2000 / Math.max(w, h)), c = canvas(w * k, h * k), g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, c.width, c.height);
    return { id: nextId++, name: f.name, canvas: c, pdf: false };
  } finally { URL.revokeObjectURL(u); }
}

async function pages(f: File, room: number): Promise<{ shots: Shot[]; total: number }> {
  const { openPdf } = await import('./pdf.ts'), d = await openPdf(new Uint8Array(await f.arrayBuffer())), shots: Shot[] = [];
  try {
    for (let i = 1; i <= Math.min(d.pages, room); i++) { const p = await d.page(i, 2400, canvas); shots.push({ id: nextId++, name: d.pages > 1 ? `${f.name}, pagina ${i}` : f.name, pdf: true, ...p }); }
    return { shots, total: d.pages };
  } finally { d.close(); }
}

/** Legge i file scelti finché c'è posto. Restituisce anche gli avvisi da mostrare. */
export async function readShots(files: File[], room: number): Promise<{ shots: Shot[]; notes: string[] }> {
  const shots: Shot[] = [], notes: string[] = [];
  for (const f of files) {
    const left = room - shots.length;
    if (left <= 0) { notes.push(`Il massimo è ${room} immagini alla volta: «${f.name}» non è stato aggiunto.`); break; }
    try {
      if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) { const r = await pages(f, left); shots.push(...r.shots); if (r.total > r.shots.length) notes.push(`«${f.name}» ha ${r.total} pagine: ho preso le prime ${r.shots.length}.`); } else shots.push(await picture(f));
    } catch (e) { notes.push(e instanceof Error ? e.message : `«${f.name}» non si apre.`); }
  }
  return { shots, notes };
}
export const titleOf = (s: Shot) => base(s.name.replace(/, pagina \d+$/, ''));

/** Punti dell'immagine per il ricalco, ridotti a una misura gestibile. */
export function pixels(s: Shot): Pixels {
  const k = Math.min(1, 1200 / Math.max(s.canvas.width, s.canvas.height)), c = canvas(s.canvas.width * k, s.canvas.height * k), g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high'; g.drawImage(s.canvas, 0, 0, c.width, c.height);
  return g.getImageData(0, 0, c.width, c.height);
}
/** Copia su fondo bianco, intera o di una zona (frazioni), pronta da spedire. */
export async function toBlob(s: Shot, z: [number, number, number, number] = [0, 0, 1, 1]): Promise<Blob> {
  const { width: W, height: H } = s.canvas, c = canvas(W * (z[2] - z[0]), H * (z[3] - z[1])), g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(s.canvas, W * z[0], H * z[1], c.width, c.height, 0, 0, c.width, c.height);
  const b = await new Promise<Blob | null>((r) => c.toBlob(r, s.pdf ? 'image/png' : 'image/jpeg', 0.92));
  if (!b) throw new Error('L\'immagine non si può preparare per l\'invio.');
  return b;
}
export const QUARTERS: { name: string; z: [number, number, number, number] }[] = [
  { name: 'in alto a sinistra', z: [0, 0, 0.55, 0.55] }, { name: 'in alto a destra', z: [0.45, 0, 1, 0.55] }, { name: 'in basso a sinistra', z: [0, 0.45, 0.55, 1] }, { name: 'in basso a destra', z: [0.45, 0.45, 1, 1] },
];
