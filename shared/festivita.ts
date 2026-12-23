// Feste ufficiali del Canton Ticino.
import { aggiungiGiorni, giornoSettimana } from './date.ts';

export const FESTE = {
  capodanno: 'Capodanno', epifania: 'Epifania', san_giuseppe: 'San Giuseppe', lunedi_pasqua: 'Lunedì di Pasqua', primo_maggio: 'Festa del lavoro',
  ascensione: 'Ascensione', lunedi_pentecoste: 'Lunedì di Pentecoste', corpus_domini: 'Corpus Domini', pietro_paolo: 'Santi Pietro e Paolo', primo_agosto: 'Festa nazionale',
  assunzione: 'Assunzione', ognissanti: 'Ognissanti', immacolata: 'Immacolata', natale: 'Natale', santo_stefano: 'Santo Stefano',
} as const;
export type ChiaveFesta = keyof typeof FESTE;

/**
 * Le 9 feste parificate alla domenica in Ticino: sono anche il massimo di feste
 * infrasettimanali pagate dal CCL. Le altre 6 si attivano dalle impostazioni se l'azienda le paga.
 */
export const FESTE_PARIFICATE: ChiaveFesta[] = ['capodanno', 'epifania', 'lunedi_pasqua', 'ascensione', 'primo_agosto', 'assunzione', 'ognissanti', 'natale', 'santo_stefano'];

/** Algoritmo gregoriano di Meeus/Jones/Butcher. */
export function pasqua(anno: number): string {
  const a = anno % 19, b = Math.floor(anno / 100), c = anno % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mese = Math.floor((h + l - 7 * m + 114) / 31), giorno = ((h + l - 7 * m + 114) % 31) + 1;
  return `${anno}-${String(mese).padStart(2, '0')}-${String(giorno).padStart(2, '0')}`;
}

const memo = new Map<number, Map<string, ChiaveFesta>>();

/** Tutte le feste ticinesi dell'anno: data → festa. */
export function festeDellAnno(anno: number): Map<string, ChiaveFesta> {
  let f = memo.get(anno);
  if (!f) {
    const p = pasqua(anno);
    f = new Map<string, ChiaveFesta>([
      [`${anno}-01-01`, 'capodanno'], [`${anno}-01-06`, 'epifania'], [`${anno}-03-19`, 'san_giuseppe'], [aggiungiGiorni(p, 1), 'lunedi_pasqua'], [`${anno}-05-01`, 'primo_maggio'],
      [aggiungiGiorni(p, 39), 'ascensione'], [aggiungiGiorni(p, 50), 'lunedi_pentecoste'], [aggiungiGiorni(p, 60), 'corpus_domini'], [`${anno}-06-29`, 'pietro_paolo'], [`${anno}-08-01`, 'primo_agosto'],
      [`${anno}-08-15`, 'assunzione'], [`${anno}-11-01`, 'ognissanti'], [`${anno}-12-08`, 'immacolata'], [`${anno}-12-25`, 'natale'], [`${anno}-12-26`, 'santo_stefano'],
    ]);
    memo.set(anno, f);
  }
  return f;
}

export const festa = (iso: string): ChiaveFesta | null => festeDellAnno(+iso.slice(0, 4)).get(iso) ?? null;
export const festaPagata = (iso: string, pagate: readonly ChiaveFesta[]) => { const f = festa(iso); return f !== null && pagate.includes(f); };
/** Domenica o festa pagata: chi lavora ha diritto al supplemento. */
export const festivo = (iso: string, pagate: readonly ChiaveFesta[]) => giornoSettimana(iso) === 6 || festaPagata(iso, pagate);
