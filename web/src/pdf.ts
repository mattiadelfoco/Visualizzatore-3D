// I PDF si guardano dentro il programma, anche sui telefoni che non li sanno aprire. pdf.js è pesante: si carica solo quando serve.
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { ambiente } from './ambiente.ts';

let motore: Promise<typeof import('pdfjs-dist')> | undefined;
const carica = () => (motore ??= (async () => {
  const p = (await import('pdfjs-dist/legacy/build/pdf.min.mjs')) as unknown as typeof import('pdfjs-dist');
  try {
    if (ambiente.demo) throw new Error('senza processo a parte');
    p.GlobalWorkerOptions.workerPort = new (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker')).default();
  } catch { (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs'); }
  return p;
})().catch((e) => { motore = undefined; throw e; }));

/** Apre il documento, lo passa a chi serve e poi lo chiude: su un telefono la memoria conta. */
export async function conPdf<T>(file: Blob, usa: (d: PDFDocumentProxy) => Promise<T>): Promise<T> {
  const p = await carica(), lavoro = p.getDocument({ data: new Uint8Array(await file.arrayBuffer()), ...(ambiente.demo ? {} : { wasmUrl: '/pdfjs/wasm/', standardFontDataUrl: '/pdfjs/font/' }) });
  try { return await usa(await lavoro.promise); } finally { void lavoro.destroy(); }
}

export async function disegnaPagina(pagina: PDFPageProxy, larghezza: number): Promise<HTMLCanvasElement> {
  const viewport = pagina.getViewport({ scale: larghezza / pagina.getViewport({ scale: 1 }).width }), canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
  await pagina.render({ canvas, viewport }).promise;
  return canvas;
}
const inFile = (c: HTMLCanvasElement, tipo = 'image/jpeg') => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('Pagina non disegnata.'))), tipo, 0.88));

/** Le pagine come immagini; con `quante` = 1 basta per la miniatura. */
export const pagineDelPdf = (file: Blob, larghezza: number, quante = 40) => conPdf(file, async (d) => {
  const immagini: Blob[] = [];
  for (let n = 1; n <= Math.min(d.numPages, quante); n++) { const p = await d.getPage(n); immagini.push(await inFile(await disegnaPagina(p, larghezza))); p.cleanup(); }
  return { immagini, pagine: d.numPages };
});

export const ePdf = (f: Blob & { name?: string }) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name ?? '');

/** Il foglio della ditta: controlla che sia proprio quello, e ne prende le scritte in alto a destra e il logo. */
export const leggiModello = (file: Blob) => conPdf(file, async (d) => {
  const p = await d.getPage(1), v = p.getViewport({ scale: 1 });
  if (d.numPages !== 1 || Math.abs(v.width - 595) > 4 || Math.abs(v.height - 842) > 4) throw new Error('Il bollettino deve essere un PDF di una sola pagina A4.');
  const pezzi = (await p.getTextContent()).items.flatMap((t) => ('str' in t && t.str.trim() ? [{ testo: t.str, x: t.transform[4] as number, y: v.height - (t.transform[5] as number) }] : []));
  const intero = pezzi.map((t) => t.testo).join(' ').toUpperCase().replace(/\s+/g, ' ');
  const mancano = ['CLIENTE', 'INDIRIZZO', 'DESCRIZIONE MATERIALE', 'MANODOPERA'].filter((x) => !intero.includes(x));
  if (mancano.length) throw new Error(`Questo PDF non sembra il bollettino di lavoro: non trovo “${mancano[0].toLowerCase()}”.`);
  // Le scritte in alto a destra, riga per riga.
  const righe = new Map<number, { x: number; testo: string }[]>();
  for (const t of pezzi) if (t.x > 330 && t.y < 95) { const k = [...righe.keys()].find((y) => Math.abs(y - t.y) < 4) ?? t.y; righe.set(k, [...(righe.get(k) ?? []), t]); }
  const scritte = [...righe].sort((a, b) => a[0] - b[0]).map(([, tt]) => tt.sort((a, b) => a.x - b.x).map((t) => t.testo).join('').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 6);
  const scala = 3, tutta = await disegnaPagina(p, v.width * scala);
  return { righe: scritte, logo: await ritaglia(tutta, 24 * scala, 14 * scala, 290 * scala, 84 * scala) };
});

/** Taglia via il bianco attorno al logo; senza logo restituisce null. */
async function ritaglia(c: HTMLCanvasElement, x: number, y: number, w: number, h: number): Promise<Blob | null> {
  const px = c.getContext('2d')!.getImageData(x, y, w, h).data;
  let [a, b, s, g] = [w, 0, h, 0];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = (j * w + i) * 4; if (px[k] < 238 || px[k + 1] < 238 || px[k + 2] < 238) { a = Math.min(a, i); b = Math.max(b, i); s = Math.min(s, j); g = Math.max(g, j); } }
  if (b - a < 20 || g - s < 10) return null;
  const n = document.createElement('canvas');
  n.width = b - a + 9; n.height = g - s + 9;
  n.getContext('2d')!.drawImage(c, x + a - 4, y + s - 4, n.width, n.height, 0, 0, n.width, n.height);
  return inFile(n, 'image/png');
}
