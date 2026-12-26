import { ePdf } from './pdf.ts';

/** Una foto o un PDF pronti da spedire, con il momento dello scatto se il file lo dice. */
export interface Scatto { file: Blob; scattata: string | null }

/** Data e ora dello scatto scritte dal telefono dentro la foto JPEG (EXIF). */
export async function quandoScattata(f: Blob): Promise<string | null> {
  try {
    const v = new DataView(await f.slice(0, 256 * 1024).arrayBuffer());
    if (v.getUint16(0) !== 0xffd8) return null;
    for (let i = 2; i + 4 < v.byteLength;) {
      const segno = v.getUint16(i), lungo = v.getUint16(i + 2);
      if (segno === 0xffe1 && v.getUint32(i + 4) === 0x45786966) return dataExif(v, i + 10);
      if ((segno & 0xff00) !== 0xff00 || segno === 0xffda) return null;
      i += 2 + lungo;
    }
  } catch { /* file tagliato o non JPEG */ }
  return null;
}
function dataExif(v: DataView, t: number): string | null {
  const le = v.getUint16(t) === 0x4949, u16 = (p: number) => v.getUint16(t + p, le), u32 = (p: number) => v.getUint32(t + p, le);
  const cerca = (dir: number, tag: number) => { for (let n = u16(dir), k = 0; k < n; k++) if (u16(dir + 2 + k * 12) === tag) return dir + 2 + k * 12; return 0; };
  const testo = (voce: number) => { let s = ''; for (let k = 0, p = u32(voce + 8); k < 19; k++) s += String.fromCharCode(v.getUint8(t + p + k)); return s; };
  const primo = u32(4), sotto = cerca(primo, 0x8769), originale = sotto && cerca(u32(sotto + 8), 0x9003), voce = originale || cerca(primo, 0x0132);
  const m = voce ? /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2})/.exec(testo(voce)) : null;
  return m && +m[1] > 2000 ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}` : null;
}

const adesso = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

/** Riduce la foto a 2200 px: il bollettino resta leggibile e parte anche con poco segnale. I PDF restano come sono. `ora`: fatta in questo momento con la fotocamera. */
export async function preparaFoto(f: File | Blob, ora = false): Promise<Scatto> {
  if (ePdf(f)) return { file: f.type === 'application/pdf' ? f : new Blob([f], { type: 'application/pdf' }), scattata: null };
  const scattata = (await quandoScattata(f)) ?? (ora ? adesso() : null);
  try {
    const img = await createImageBitmap(f, { imageOrientation: 'from-image' }), k = Math.min(1, 2200 / Math.max(img.width, img.height));
    if (k === 1 && f.size < 1_500_000 && f.type === 'image/jpeg') { img.close(); return { file: f, scattata }; }
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const x = c.getContext('2d')!;
    // Una scansione PNG con lo sfondo trasparente diventerebbe nera.
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.drawImage(img, 0, 0, c.width, c.height);
    img.close();
    return { file: await new Promise<Blob>((ok) => c.toBlob((b) => ok(b ?? f), 'image/jpeg', 0.85)), scattata };
  } catch { return { file: f, scattata }; }
}
export const preparaTutte = (f: (File | Blob)[], ora = false) => Promise.all(f.map((x) => preparaFoto(x, ora)));

/** Il modulo con le foto, come se lo aspetta il server. */
export function conFoto(foto: Scatto[], altro: Record<string, string | number | null | undefined> = {}): FormData {
  const d = new FormData();
  foto.forEach((x, i) => d.append('foto', x.file, `foto-${i + 1}.${ePdf(x.file) ? 'pdf' : 'jpg'}`));
  d.append('scattate', JSON.stringify(foto.map((x) => x.scattata)));
  for (const [k, v] of Object.entries(altro)) if (v !== null && v !== undefined && v !== '') d.append(k, String(v));
  return d;
}
