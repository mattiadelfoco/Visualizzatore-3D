// Il bollettino su carta: il foglio di S.I.A.B., riempito con quello che c'è nel programma.
// Se in impostazioni è caricato il PDF originale si scrive sopra quello; altrimenti il foglio si disegna qui, con le stesse misure.
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';
import { dataBreve, oreDecimali } from '../shared/date.ts';
import { MOMENTI, type Bollettino, type Impostazioni, type Momento } from '../shared/tipi.ts';
import { Errore } from './contesto.ts';

export interface Documento { mime: string; dati: Uint8Array }
export interface DatiFoglio {
  b: Bollettino; imp: Impostazioni; persona: (id: number) => string;
  modello: { pdf: Uint8Array | null; logo: Uint8Array | null; righe: string[] } | null;
  firma: Uint8Array | null; firmaOperaio: Uint8Array | null;
}
export interface FotoLavoro { momento: Momento; dati: Uint8Array; mime: string; didascalia: string }
export interface NotaLavoro { momento: Momento; testo: string; didascalia: string }

const LARGO = 595.32, ALTO = 841.92;
/** Righe della tabella del materiale su un foglio. */
export const RIGHE_FOGLIO = 18;
const c = (r: number, g: number, b: number) => rgb(r, g, b);
const PENNA = c(0.07, 0.14, 0.33), AZZURRO = c(0.11, 0.557, 0.788), BLU = c(0.078, 0.4, 0.565), GRIGIO = c(0.29, 0.392, 0.447), TENUE = c(0.498, 0.584, 0.627), RIGA = c(0.659, 0.765, 0.812), BORDO = c(0.624, 0.804, 0.886), GRIGLIA = c(0.796, 0.867, 0.898), CELESTE = c(0.918, 0.969, 0.992), PARI = c(0.969, 0.984, 0.992), CORNICE = c(0.129, 0.6, 0.82);

/** I caratteri di base dei PDF non hanno tutte le lettere: "Petrović" diventa "Petrovic" invece di perdere un pezzo. */
export const scrivibile = (s: string) => s.normalize('NFC').replace(/[−]/g, '-').replace(/\t/g, ' ').replace(/[đĐłŁıħøØ]/g, (x) => ({ đ: 'd', Đ: 'D', ł: 'l', Ł: 'L', ı: 'i', ħ: 'h' })[x] ?? x)
  .replace(/[^\n\x20-\x7e\xa0-\xff€ŠšŽžŒœŸ–—‘’“”•…]/g, (x) => x.normalize('NFD').replace(/[^\x20-\x7e]/g, ''));

export function aCapo(testo: string, f: PDFFont, corpo: number, larghezza: number): string[] {
  const righe: string[] = [];
  for (const capoverso of scrivibile(testo).split('\n')) {
    let riga = '';
    for (let parola of capoverso.split(/\s+/).filter(Boolean)) {
      const prova = riga ? `${riga} ${parola}` : parola;
      if (f.widthOfTextAtSize(prova, corpo) <= larghezza) { riga = prova; continue; }
      if (riga) righe.push(riga);
      while (f.widthOfTextAtSize(parola, corpo) > larghezza) {
        let n = parola.length - 1;
        while (n > 1 && f.widthOfTextAtSize(parola.slice(0, n), corpo) > larghezza) n--;
        righe.push(parola.slice(0, n));
        parola = parola.slice(n);
      }
      riga = parola;
    }
    righe.push(riga);
  }
  return righe.filter((r, i) => r || (i > 0 && i < righe.length - 1));
}
/** Il corpo più grande con cui il testo sta nelle righe a disposizione; se non basta mai, l'ultimo e quello che avanza. */
function adatta(testo: string, f: PDFFont, larghezza: number, quante: number, corpi: number[]) {
  for (const corpo of corpi) { const r = aCapo(testo, f, corpo, larghezza); if (r.length <= quante) return { corpo, righe: r, resto: [] as string[] }; }
  const corpo = corpi[corpi.length - 1], r = aCapo(testo, f, corpo, larghezza);
  return { corpo, righe: r.slice(0, quante), resto: r.slice(quante) };
}
/** Un elenco a capo diventa una frase: sul foglio le righe sono due. */
const inFila = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean).map((x, i, a) => (i < a.length - 1 && !/[.,;:!?]$/.test(x) ? `${x}.` : x)).join(' ');

async function apri(dati: Uint8Array): Promise<PDFDocument> {
  // Il numero di pagine si chiede subito: un file rovinato a volte si apre e cede solo dopo.
  try { const d = await PDFDocument.load(dati, { updateMetadata: false }); d.getPageCount(); return d; } catch (e) {
    throw new Errore(400, /encrypt/i.test((e as Error).message) ? 'Il PDF è protetto da una password: salvalo senza protezione e ricaricalo.' : 'Il PDF non si apre: forse è rovinato. Prova a salvarlo di nuovo.');
  }
}
export async function pagineSeparate(dati: Uint8Array): Promise<Uint8Array[]> {
  const d = await apri(dati), n = d.getPageCount();
  if (!n) throw new Errore(400, 'Il PDF è vuoto.');
  if (n <= 1) return [dati];
  const out: Uint8Array[] = [];
  for (let i = 0; i < n; i++) {
    // Senza date dentro, la stessa pagina caricata due volte è identica e si riconosce.
    const uno = await PDFDocument.create({ updateMetadata: false });
    uno.addPage((await uno.copyPages(d, [i]))[0]);
    out.push(await uno.save());
  }
  return out;
}
/** Il modello deve essere una pagina A4 dritta, altrimenti le scritte cadono fuori posto. */
export async function controllaModello(dati: Uint8Array): Promise<void> {
  const p = (await apri(dati)).getPages()[0], { width, height } = p.getSize();
  if (p.getRotation().angle % 360 || Math.abs(width - LARGO) > 3 || Math.abs(height - ALTO) > 3) throw new Errore(400, 'Il modello deve essere un foglio A4 in verticale.');
}

async function immagine(d: PDFDocument, dati: Uint8Array): Promise<PDFImage | null> {
  try { return dati[0] === 0x89 ? await d.embedPng(dati) : dati[0] === 0xff ? await d.embedJpg(dati) : null; } catch { return null; }
}
type Caratteri = { n: PDFFont; b: PDFFont; i: PDFFont };
/** Disegna con le misure prese dall'alto, come si leggono sul foglio. */
function penna(p: PDFPage) {
  return {
    testo(t: string, x: number, base: number, f: PDFFont, corpo: number, color: RGB, allinea: 'left' | 'center' | 'right' = 'left', w = 0) {
      const s = scrivibile(t).replace(/\n/g, ' '), larg = allinea === 'left' ? 0 : f.widthOfTextAtSize(s, corpo);
      p.drawText(s, { x: x + (allinea === 'right' ? w - larg : allinea === 'center' ? (w - larg) / 2 : 0), y: p.getHeight() - base, font: f, size: corpo, color });
    },
    rett(x0: number, y0: number, x1: number, y1: number, color: RGB) { p.drawRectangle({ x: x0, y: p.getHeight() - y1, width: x1 - x0, height: y1 - y0, color }); },
    figura(img: PDFImage, x: number, y: number, w: number, h: number, allinea: 'left' | 'center' = 'center') {
      const k = Math.min(w / img.width, h / img.height), iw = img.width * k, ih = img.height * k;
      p.drawImage(img, { x: x + (allinea === 'center' ? (w - iw) / 2 : 0), y: p.getHeight() - y - h + (h - ih) / 2, width: iw, height: ih });
      return { x: x + (allinea === 'center' ? (w - iw) / 2 : 0), y: y + (h - ih) / 2, w: iw, h: ih };
    },
  };
}

function disegnaVuoto(p: PDFPage, f: Caratteri, imp: Impostazioni, righe: string[], logo: PDFImage | null) {
  const d = penna(p), a = imp.azienda;
  if (logo) d.figura(logo, 31.5, 25.5, 196.5, 46.5, 'left'); else d.testo(a.nome, 31.6, 52, f.b, 21, AZZURRO);
  const testata = righe.length ? righe : [a.indirizzo, a.email, a.telefono, a.idi].filter(Boolean);
  testata.slice(0, 5).forEach((t, i) => d.testo(t, 300, 34 + i * 12.95, righe.length && !i ? f.b : f.n, 8.5, righe.length && !i ? AZZURRO : GRIGIO, 'right', 263.9));
  d.rett(31.6, 102.4, 565, 147.4, CORNICE); d.rett(32.6, 103.4, 564, 146.4, rgb(1, 1, 1));
  d.testo('BOLLETTINO DI LAVORO', 47, 130.6, f.b, 15, BLU);
  d.testo('DATA', 436.9, 120.3, f.n, 8, BLU);
  d.rett(435.5, 136.5, 550.8, 137.4, RIGA);
  for (const [t, x, y] of [['CLIENTE', 31.6, 167.4], ['TELEFONO', 347.7, 167.4], ['INDIRIZZO', 31.6, 201.5], ['E-MAIL', 347.7, 201.5]] as const) d.testo(t, x, y, f.n, 8, AZZURRO);
  for (const [x0, y, x1] of [[30.1, 184.9, 335.7], [30.1, 218.9, 335.7], [30.1, 239.4, 335.7], [346.3, 184.9, 565.3], [346.3, 218.9, 565.3], [30.1, 278, 565.3], [30.1, 298.5, 565.3], [30.1, 692.7, 565.3], [30.1, 769.8, 290.1], [305.2, 769.8, 565.3]]) d.rett(x0, y, x1, y + 0.9, RIGA);
  d.testo("OGGETTO DELL'INTERVENTO", 31.6, 260.4, f.b, 8, AZZURRO);
  d.rett(31.6, 311.4, 564.7, 656.6, BORDO);
  d.rett(32.3, 312.2, 84.1, 331.8, CELESTE); d.rett(84.9, 312.2, 564, 331.8, CELESTE);
  d.testo('QTÀ', 39.4, 325, f.b, 7.6, BLU); d.testo('DESCRIZIONE MATERIALE', 91.9, 325, f.b, 7.6, BLU);
  d.rett(32.3, 332.6, 564, 655.9, GRIGLIA);
  for (let i = 0; i < RIGHE_FOGLIO; i++) { const y = 332.6 + i * 18, col = i % 2 ? PARI : rgb(1, 1, 1); d.rett(32.3, y, 84.1, y + 17.3, col); d.rett(84.9, y, 564, y + 17.3, col); }
  d.testo('NOTE', 31.6, 675.2, f.b, 8, AZZURRO);
  d.rett(31.6, 704.1, 564.7, 732.2, BORDO); d.rett(32.3, 704.9, 564, 731.5, CELESTE);
  d.testo('MANODOPERA', 43.9, 721.1, f.b, 8, BLU); d.testo('ORE', 462.2, 721.1, f.n, 8, BLU); d.rett(483.3, 723.7, 553.8, 724.7, BLU);
  d.testo('Firma operaio', 31.6, 782.6, f.n, 9, GRIGIO); d.testo('Firma cliente', 306.7, 782.6, f.n, 9, GRIGIO);
  d.testo('N.B. Nelle ore di lavoro è conteggiato il tempo di viaggio dal nostro magazzino e ritorno, ed eventuali viaggi per acquisto materiale. Il', 31.6, 801.7, f.i, 7.6, TENUE);
  d.testo('cliente dichiara, quindi, di accettare il lavoro eseguito e il relativo rapporto di lavoro.', 31.6, 813.2, f.i, 7.6, TENUE);
}

/** "Via Besso 88, 6900 Lugano": la via sulla prima riga, il paese sulla seconda, come si fa a mano. */
export function dueRighe(indirizzo: string): [string, string] {
  const t = indirizzo.trim().replace(/\s*\n\s*/g, ', '), m = /^(.*?),\s*((?:CH-)?\d{4,5}\s.*|[^\d,]+)$/.exec(t);
  return m ? [m[1], m[2]] : [t, ''];
}
const quantita = (m: { quantita: number; um: string }) => (m.quantita ? `${m.quantita.toLocaleString('it-CH')}${m.um && m.um !== 'pz' ? ` ${m.um}` : ''}` : m.um !== 'pz' ? m.um : '');

async function aggiungiFogli(d: PDFDocument, x: DatiFoglio) {
  const f: Caratteri = { n: await d.embedFont(StandardFonts.Helvetica), b: await d.embedFont(StandardFonts.HelveticaBold), i: await d.embedFont(StandardFonts.HelveticaOblique) };
  const { b } = x, sfondo = x.modello?.pdf ? (await d.embedPdf(x.modello.pdf, [0]))[0] : null, logo = !sfondo && x.modello?.logo ? await immagine(d, x.modello.logo) : null;
  const oggetto = adatta(inFila(b.descrizione), f.n, 530, 2, [10.5, 10, 9.5, 9]), note = adatta(inFila(b.note), f.n, 530, 1, [10.5, 10, 9.5, 9]);
  // Quello che non sta nelle sue righe continua nella tabella, sotto il materiale: si fa così anche a penna.
  const tabella: { q: string; t: string }[] = b.materiali.flatMap((m) => aCapo(m.descrizione, f.n, 9.5, 462).map((t, i) => ({ q: i ? '' : quantita(m), t })));
  for (const resto of [oggetto.resto, note.resto.length ? ['Note:', ...note.resto] : []]) if (resto.length) { if (tabella.length % RIGHE_FOGLIO) tabella.push({ q: '', t: '' }); tabella.push(...aCapo(resto.join(' '), f.n, 9.5, 462).map((t) => ({ q: '', t }))); }
  const fogli = Math.max(1, Math.ceil(tabella.length / RIGHE_FOGLIO)), firma = x.firma && (await immagine(d, x.firma)), firmaOperaio = x.firmaOperaio && (await immagine(d, x.firmaOperaio));
  const [via, paese] = dueRighe(b.indirizzo);
  const persone = [...Map.groupBy(b.voci, (v) => v.utente_id)].map(([id, vv]) => ({ nome: x.persona(id), fasce: vv.filter((v) => v.inizio).map((v) => `${v.inizio}-${v.fine}`), minuti: vv.reduce((t, v) => t + v.minuti, 0) }));

  for (let n = 0; n < fogli; n++) {
    const p = d.addPage([LARGO, ALTO]), s = penna(p), ultimo = n === fogli - 1;
    if (sfondo) p.drawPage(sfondo, { x: 0, y: 0, width: LARGO, height: ALTO }); else disegnaVuoto(p, f, x.imp, x.modello?.righe ?? [], logo);
    const campo = (t: string, x0: number, base: number, w: number) => { const r = adatta(t, f.n, w, 1, [10.5, 9.5, 8.5, 7.5, 6.5]); if (r.righe[0]) s.testo(r.righe[0], x0, base, f.n, r.corpo, PENNA); };
    campo(b.data ? dataBreve(b.data) : '', 437, 133.2, 113);
    campo(b.cliente, 32, 181.4, 302); campo(b.telefono, 348, 181.4, 215);
    campo(via, 32, 215.4, 302); campo(paese, 32, 235.9, 302); campo(b.email, 348, 215.4, 215);
    oggetto.righe.forEach((t, i) => s.testo(t, 32, 274.6 + i * 20.5, f.n, oggetto.corpo, PENNA));
    tabella.slice(n * RIGHE_FOGLIO, (n + 1) * RIGHE_FOGLIO).forEach((r, i) => { const base = 344.6 + i * 18; if (r.q) s.testo(r.q, 34, base, f.n, 9.5, PENNA, 'center', 48); if (r.t) s.testo(r.t, 92, base, f.n, 9.5, PENNA); });
    if (note.righe[0]) s.testo(note.righe[0], 32, 689.2, f.n, note.corpo, PENNA);
    s.testo(`N. ${b.numero}${fogli > 1 ? `, foglio ${n + 1} di ${fogli}` : ''}`, 300, 827, f.n, 7, TENUE, 'right', 265);
    if (!ultimo) { s.testo('segue', 484.8, 721, f.i, 9, PENNA, 'center', 67.6); continue; }
    const uno = persone.length === 1 ? [persone[0].nome, persone[0].fasce.join(', ')].filter(Boolean).join('  ') : persone.map((q) => `${q.nome} ${oreDecimali(q.minuti)}`).join(', ');
    const chi = adatta(uno, f.n, 335, 2, [9, 8.5, 8, 7.5]);
    chi.righe.forEach((t, i) => s.testo(t, 113, chi.righe.length > 1 ? 716 + i * 10 : 721, f.n, chi.corpo, PENNA));
    s.testo(oreDecimali(b.minuti), 484.8, 720.6, f.b, 11, PENNA, 'center', 67.6);
    if (firmaOperaio) s.figura(firmaOperaio, 36, 734, 230, 35, 'left');
    if (firma) s.figura(firma, 311, 734, 230, 35, 'left');
    if (persone.length) s.testo(adatta(firmaOperaio ? x.persona(b.creato_da) : persone.map((q) => q.nome).join(', '), f.n, 195, 1, [8.5, 7.5, 6.5]).righe[0] ?? '', 92, 782.6, f.n, 8.5, PENNA);
    if (b.firmatario) s.testo(adatta(b.firmatario, f.n, 200, 1, [8.5, 7.5, 6.5]).righe[0] ?? '', 364, 782.6, f.n, 8.5, PENNA);
  }
}

/** Il bollettino fotografato o arrivato in PDF, com'è: le foto su fogli A4. */
async function aggiungiOriginali(d: PDFDocument, originali: Documento[]) {
  for (const o of originali) {
    if (o.mime === 'application/pdf') { const da = await apri(o.dati); for (const p of await d.copyPages(da, da.getPageIndices())) d.addPage(p); continue; }
    const img = await immagine(d, o.dati);
    if (!img) continue;
    const p = d.addPage(img.width > img.height ? [ALTO, LARGO] : [LARGO, ALTO]);
    penna(p).figura(img, 12, 12, p.getWidth() - 24, p.getHeight() - 24);
  }
}
async function aggiungiFoto(d: PDFDocument, titolo: string, foto: FotoLavoro[], note: NotaLavoro[]) {
  const f = { n: await d.embedFont(StandardFonts.Helvetica), b: await d.embedFont(StandardFonts.HelveticaBold) };
  let p!: PDFPage, s!: ReturnType<typeof penna>, y = 9999;
  const nuova = () => { p = d.addPage([LARGO, ALTO]); s = penna(p); s.testo(titolo, 31.6, 40, f.n, 8.5, GRIGIO); y = 62; };
  const spazio = (h: number) => { if (y + h > 805) nuova(); };
  for (const m of ['prima', '', 'dopo'] as const) {
    const ff = foto.filter((x) => x.momento === m), nn = note.filter((x) => x.momento === m);
    if (!ff.length && !nn.length) continue;
    spazio(ff.length ? 290 : 60);
    s.testo(m ? MOMENTI[m] : 'Altre foto e note', 31.6, y + 10, f.b, 12, BLU);
    y += 24;
    for (const x of nn) for (const [i, r] of [...aCapo(x.testo, f.n, 10, 530), x.didascalia].entries()) { spazio(16); const ultima = i === aCapo(x.testo, f.n, 10, 530).length; s.testo(r, 31.6, y + 8, f.n, ultima ? 8 : 10, ultima ? TENUE : PENNA); y += ultima ? 20 : 14; }
    for (let i = 0; i < ff.length; i += 2) {
      spazio(256);
      for (const [k, x] of ff.slice(i, i + 2).entries()) {
        const img = await immagine(d, x.dati), sx = 31.6 + k * 272;
        const q = img ? s.figura(img, sx, y, 261, 232, 'left') : { x: sx, y, h: 10 };
        s.testo(img ? x.didascalia : `${x.didascalia} (foto non stampabile)`, sx, q.y + q.h + 11, f.n, 8, TENUE);
      }
      y += 256;
    }
    y += 10;
  }
}

/** Mette insieme quello che serve: foglio compilato, originale caricato, foto e note del lavoro. */
export async function componi(p: { titolo: string; foglio?: DatiFoglio; originali?: Documento[]; foto?: FotoLavoro[]; note?: NotaLavoro[] }): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  d.setTitle(p.titolo); d.setCreator('MexiA'); d.setProducer('MexiA');
  if (p.originali?.length) await aggiungiOriginali(d, p.originali);
  if (p.foglio) await aggiungiFogli(d, p.foglio);
  if (p.foto?.length || p.note?.length) await aggiungiFoto(d, p.titolo, p.foto ?? [], p.note ?? []);
  if (!d.getPageCount()) throw new Errore(404, 'Non c’è niente da stampare per questo bollettino.');
  return d.save();
}
