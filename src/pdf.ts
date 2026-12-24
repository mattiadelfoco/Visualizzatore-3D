import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
// il lettore gira nella pagina stessa: così basta un solo file e non servono altri indirizzi
import * as worker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
(globalThis as any).pdfjsWorker = worker;

const MM = 25.4 / 72;
export interface PdfPage { canvas: HTMLCanvasElement; mm: [number, number]; text: string }
/** Apre un PDF; `page` disegna una pagina e ne legge i testi con la posizione in mm da sinistra e dal basso. */
export async function openPdf(data: Uint8Array) {
  let doc;
  try { doc = await getDocument({ data, isEvalSupported: false, useSystemFonts: true, verbosity: 0 }).promise; } catch (e: any) {
    throw new Error(e?.name === 'PasswordException' ? 'Il PDF è protetto da password: salvane una copia senza protezione.' : 'Il PDF è rovinato o non si apre.');
  }
  return {
    pages: doc.numPages,
    close: () => { doc.destroy(); },
    async page(n: number, side: number, make: (w: number, h: number) => HTMLCanvasElement): Promise<PdfPage> {
      const p = await doc.getPage(n), one = p.getViewport({ scale: 1 }), vp = p.getViewport({ scale: side / Math.max(one.width, one.height) }), canvas = make(vp.width, vp.height);
      await p.render({ canvasContext: canvas.getContext('2d')!, viewport: vp, background: '#fff' }).promise;
      const rows: string[] = []; let size = 0;
      for (const i of (await p.getTextContent()).items) {
        if (!('str' in i) || !i.str.trim()) continue;
        const [x, y] = one.convertToViewportPoint(i.transform[4], i.transform[5]), s = `${Math.round(x * MM)},${Math.round((one.height - y) * MM)}: ${i.str.trim()}`;
        if ((size += s.length + 1) > 6000) { rows.push('(altri testi omessi)'); break; }
        rows.push(s);
      }
      p.cleanup();
      return { canvas, mm: [one.width * MM, one.height * MM], text: rows.join('\n') };
    },
  };
}
