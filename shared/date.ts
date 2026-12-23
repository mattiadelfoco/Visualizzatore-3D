// Date come stringhe ISO "AAAA-MM-GG" e orari "HH:MM". Nessun oggetto Date in giro
// per il programma: così il fuso orario del telefono o del server non sposta mai un giorno.

export const GIORNI = ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'];
export const GIORNI_BREVI = ['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom'];
export const MESI = [
  'gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno',
  'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre',
];

const MS_GIORNO = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');

const ms = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const daMs = (t: number) => new Date(t).toISOString().slice(0, 10);

export function dataValida(iso: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(ms(iso)) && daMs(ms(iso)) === iso;
}

/** 0 = lunedì … 6 = domenica */
export const giornoSettimana = (iso: string) => (new Date(ms(iso)).getUTCDay() + 6) % 7;
export const aggiungiGiorni = (iso: string, n: number) => daMs(ms(iso) + n * MS_GIORNO);
export const giorniTra = (da: string, a: string) => Math.round((ms(a) - ms(da)) / MS_GIORNO);
export const lunediDi = (iso: string) => aggiungiGiorni(iso, -giornoSettimana(iso));

/** Numero della settimana ISO, quello stampato sulle agende svizzere. */
export function settimanaIso(iso: string): number {
  const giovedi = aggiungiGiorni(iso, 3 - giornoSettimana(iso));
  return 1 + Math.floor(giorniTra(`${giovedi.slice(0, 4)}-01-01`, giovedi) / 7);
}

export function aggiungiMesi(iso: string, n: number): string {
  const tot = +iso.slice(0, 4) * 12 + (+iso.slice(5, 7) - 1) + n;
  const anno = Math.floor(tot / 12);
  const mese = (tot % 12) + 1;
  const ultimo = new Date(Date.UTC(anno, mese, 0)).getUTCDate();
  return `${anno}-${pad(mese)}-${pad(Math.min(+iso.slice(8, 10), ultimo))}`;
}

export const meseDi = (iso: string) => iso.slice(0, 7);
export const spostaMese = (mese: string, n: number) => aggiungiMesi(`${mese}-01`, n).slice(0, 7);

export function giorniDelMese(mese: string): string[] {
  const n = new Date(Date.UTC(+mese.slice(0, 4), +mese.slice(5, 7), 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${mese}-${pad(i + 1)}`);
}

export function intervallo(dal: string, al: string): string[] {
  const n = giorniTra(dal, al);
  return n < 0 ? [] : Array.from({ length: n + 1 }, (_, i) => aggiungiGiorni(dal, i));
}

/** Data di oggi in Svizzera, qualunque sia il fuso del server. */
export function oggiInSvizzera(adesso = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit' }).format(adesso);
}

export const nomeMese = (mese: string) => `${MESI[+mese.slice(5, 7) - 1]} ${mese.slice(0, 4)}`;
export const dataBreve = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
export const dataLunga = (iso: string) => `${GIORNI[giornoSettimana(iso)]} ${+iso.slice(8, 10)} ${MESI[+iso.slice(5, 7) - 1]}`;
export const dataMedia = (iso: string) => `${GIORNI_BREVI[giornoSettimana(iso)]} ${+iso.slice(8, 10)} ${MESI[+iso.slice(5, 7) - 1].slice(0, 3)}`;

// ---- orari ----

export const orarioValido = (o: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(o) || o === '24:00';
export const inMinuti = (o: string) => +o.slice(0, 2) * 60 + +o.slice(3, 5);
export const daMinuti = (m: number) => `${pad(Math.floor((m % 1440) / 60))}:${pad(m % 60)}`;

/** Durata tra due orari; se la fine viene prima dell'inizio il lavoro ha passato la mezzanotte. */
export function durata(inizio: string, fine: string): number {
  const d = inMinuti(fine) - inMinuti(inizio);
  return d <= 0 ? d + 1440 : d;
}

/** 450 → "7h 30" */
export function ore(min: number): string {
  const s = min < 0 ? '−' : '';
  const m = Math.abs(Math.round(min));
  return m % 60 ? `${s}${Math.floor(m / 60)}h ${pad(m % 60)}` : `${s}${m / 60}h`;
}

/** 450 → "7.5" (per le griglie) */
export function oreDecimali(min: number): string {
  return (Math.round((min / 60) * 100) / 100).toLocaleString('it-CH', { maximumFractionDigits: 2 });
}

/** Legge le ore come le scrive una persona: "7,5" "7.5" "7:30" "7h30" "7½" → minuti. null se non si capisce. Di regola sono le ore di un giorno; per settimane e saldi si alza il massimo. */
export function leggiOre(s: string, massimo = 1440): number | null {
  const t = s.trim().toLowerCase().replace('½', ',5').replace(/\s+/g, '');
  let m = /^(\d{1,4})(?:[:h](\d{1,2}))?h?$/.exec(t);
  if (m) { const x = +m[1] * 60 + +(m[2] ?? 0); return +(m[2] ?? 0) < 60 && x <= massimo ? x : null; }
  m = /^(\d{0,4})[.,](\d{1,2})h?$/.exec(t);
  if (m) { const x = Math.round(parseFloat(`${m[1] || 0}.${m[2]}`) * 60); return x <= massimo ? x : null; }
  return null;
}
