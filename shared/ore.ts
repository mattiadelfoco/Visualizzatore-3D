// Motore di calcolo del mensile, secondo il CCL della tecnica della costruzione e la Legge sul lavoro (LL).
// Funzioni pure: stesse voci → stesse ore, sempre.
import { aggiungiGiorni, daMinuti, dataBreve, durata, giornoSettimana, inMinuti, lunediDi, ore, settimanaIso } from './date.ts';
import { FESTE, festa, festivo } from './festivita.ts';
import { TIPI_ASSENZA, type Assenza, type Impostazioni, type LuogoPranzo, type Riga, type Settimana, type TipoAssenza, type Totali, type VoceOre } from './tipi.ts';

type VoceCalcolo = Pick<VoceOre, 'tipo' | 'inizio' | 'fine' | 'pausa_min' | 'minuti' | 'bollettino_id'>;
type AssenzaCalcolo = Pick<Assenza, 'tipo' | 'dal' | 'al' | 'minuti'>;

export interface DatiGiorno {
  data: string;
  oggi: string;
  voci: VoceCalcolo[];
  assenze: AssenzaCalcolo[];
  /** orario personale, altrimenti vale quello aziendale */
  orario: number[] | null;
  picchetto?: boolean;
  pranzo?: LuogoPranzo | null; pagatoDa?: string;
  /** bollettini di quel giorno non ancora confermati */
  inAttesa?: number;
  /** false se il rapporto di lavoro non copre quel giorno */
  inForza?: boolean;
}

type Tratto = [number, number];

// Fasce dei supplementi nel CCL: serale 20–23, notturno 23–6, domeniche e feste 0–24.
const SERALE: Tratto[] = [[20 * 60, 23 * 60]];
const NOTTURNO: Tratto[] = [[0, 6 * 60], [23 * 60, 30 * 60], [47 * 60, 48 * 60]];
/** Sotto l'ora di differenza una giornata corta è normale flessibilità: la settimana la pareggia. */
const TOLLERANZA_GIORNO = 60;

/** Unisce gli intervalli che si toccano o si sovrappongono. */
export function unisci(tratti: Tratto[]): Tratto[] {
  const out: Tratto[] = [];
  for (const [a, b] of [...tratti].sort((x, y) => x[0] - y[0])) {
    const u = out[out.length - 1];
    if (u && a <= u[1]) u[1] = Math.max(u[1], b);
    else out.push([a, b]);
  }
  return out;
}
const somma = (t: Tratto[]) => t.reduce((s, [a, b]) => s + b - a, 0);
/** I tratti senza le parti che cadono nelle finestre. */
const togli = (t: Tratto[], f: Tratto[]) => f.reduce<Tratto[]>((q, [c, d]) => q.flatMap(([a, b]): Tratto[] => (d <= a || c >= b ? [[a, b]] : ([[a, c], [d, b]] as Tratto[]).filter(([x, y]) => y > x))), t);
const comune = (t: Tratto[], f: Tratto[]) => t.reduce((s, [a, b]) => s + f.reduce((q, [c, d]) => q + Math.max(0, Math.min(b, d) - Math.max(a, c)), 0), 0);

export function minutiVoce(v: { inizio: string | null; fine: string | null; pausa_min: number; minuti: number }): number {
  return v.inizio && v.fine ? Math.max(0, durata(v.inizio, v.fine) - v.pausa_min) : v.minuti;
}

export function calcolaGiorno(g: DatiGiorno, imp: Impostazioni): Riga {
  const o = imp.orario;
  const f = festa(g.data);
  const pagata = f !== null && o.festePagate.includes(f);
  const previsti = (g.inForza ?? true) ? (g.orario ?? o.standard)[giornoSettimana(g.data)] ?? 0 : 0;

  const tratti: Tratto[] = [];
  let lordi = 0, minuti = 0, viaggio = 0, senzaOrario = 0, pause = 0;
  for (const v of g.voci) {
    const m = minutiVoce(v);
    minuti += m;
    if (v.tipo === 'viaggio') viaggio += m;
    if (v.inizio && v.fine) {
      const a = inMinuti(v.inizio), d = durata(v.inizio, v.fine);
      tratti.push([a, a + d]);
      lordi += d;
      pause += v.pausa_min;
    } else senzaOrario += m;
  }
  const uniti = unisci(tratti);
  // Una persona non può essere in due posti: i minuti doppi si contano una volta sola.
  const sovrapposti = lordi - somma(uniti);
  let lavorati = Math.max(0, minuti - sovrapposti);
  if (o.arrotondamento) lavorati = Math.round(lavorati / o.arrotondamento) * o.arrotondamento;

  const finestre: Tratto[] = [];
  if (festivo(g.data, o.festePagate)) finestre.push([0, 1440]);
  if (festivo(aggiungiGiorni(g.data, 1), o.festePagate)) finestre.push([1440, 2880]);
  const festivi = Math.min(lavorati, comune(uniti, finestre) + (festivo(g.data, o.festePagate) ? senzaOrario : 0));
  // I supplementi non si sommano: una notte di domenica conta solo come domenica.
  const feriali = togli(uniti, finestre);
  const notturni = Math.min(lavorati, comune(feriali, NOTTURNO));
  // Il CCL dà il supplemento serale a chi di giorno ha già fatto le sue 8 ore.
  const serali = lavorati > 480 ? comune(feriali, SERALE) : 0;

  // La festa pagata vale come una giornata normale anche per chi quel giorno lavora.
  const festivita = pagata ? previsti : 0;
  const assenze: Riga['assenze'] = [];
  let scoperti = pagata ? 0 : Math.max(0, previsti - lavorati);
  for (const a of g.assenze) {
    if (g.data < a.dal || g.data > a.al) continue;
    const m = Math.min(a.minuti ?? scoperti, scoperti);
    if (m > 0) { assenze.push({ tipo: a.tipo, minuti: m }); scoperti -= m; }
  }

  return {
    data: g.data, festa: f && FESTE[f], festaPagata: pagata, previsti, lavorati, accreditati: festivita + assenze.reduce((s, a) => s + (TIPI_ASSENZA[a.tipo].pagata ? a.minuti : 0), 0), assenze, festivita,
    festivi, notturni, serali, viaggio, scoperti: g.data < g.oggi ? scoperti : 0, sovrapposti,
    inizio: uniti.length ? daMinuti(uniti[0][0]) : null, fine: uniti.length ? daMinuti(Math.max(...uniti.map((t) => t[1]))) : null,
    pause: uniti.length ? pause + Math.max(...uniti.map((t) => t[1])) - uniti[0][0] - somma(uniti) : 0,
    picchetto: !!g.picchetto, pranzo: g.pranzo ?? null, pagatoDa: g.pranzo === 'ristorante' ? g.pagatoDa ?? '' : '', bollettini: [...new Set(g.voci.map((v) => v.bollettino_id).filter((x): x is number => x !== null))], inAttesa: g.inAttesa ?? 0,
  };
}

/** I sette giorni di una settimana → contatori A e B. */
export function calcolaSettimana(giorni: Riga[], oggi: string, imp: Impostazioni): Settimana {
  const t = (k: 'previsti' | 'lavorati' | 'accreditati') => giorni.reduce((s, g) => s + g[k], 0);
  const lunedi = lunediDi(giorni[0].data), previsti = t('previsti'), lavorati = t('lavorati'), accreditati = t('accreditati');
  // Chi lavora a tempo parziale entra nel contatore A oltre la sua settimana, nel B solo oltre la 45a ora.
  const piena = imp.orario.standard.reduce((s, x) => s + x, 0);
  // Un congedo non pagato accorcia la settimana dovuta: non fa né debito né credito.
  const nonPagati = giorni.reduce((s, g) => s + g.assenze.reduce((q, a) => q + (TIPI_ASSENZA[a.tipo].pagata ? 0 : a.minuti), 0), 0);
  const dovuti = previsti - nonPagati, totale = lavorati + accreditati, sogliaB = Math.max(dovuti, piena) + imp.orario.contatoreA;
  const conclusa = aggiungiGiorni(lunedi, 6) < oggi;
  return {
    lunedi, numero: settimanaIso(lunedi), previsti, lavorati, accreditati, conclusa,
    contatoreA: Math.max(0, Math.min(totale, sogliaB) - dovuti), contatoreB: Math.max(0, totale - sogliaB),
    oltreMassimo: Math.max(0, lavorati - imp.orario.massimoSettimana), mancanti: conclusa ? Math.max(0, dovuti - totale) : 0,
  };
}

/** Divide una serie di giorni in settimane complete (le parziali in testa e in coda si tengono come sono). */
export function settimaneDi(giorni: Riga[], oggi: string, imp: Impostazioni): Settimana[] {
  return [...Map.groupBy(giorni, (g) => lunediDi(g.data)).values()].map((g) => calcolaSettimana(g, oggi, imp));
}

export function totalizza(giorni: Riga[], settimane: Settimana[]): Totali {
  const t: Totali = {
    previsti: 0, lavorati: 0, accreditati: 0, festivi: 0, notturni: 0, serali: 0, viaggio: 0, festivita: 0,
    contatoreA: 0, contatoreB: 0, oltreMassimo: 0, mancanti: 0, assenze: {}, giorniLavorati: 0, giorniPicchetto: 0, pranzi: { cantiere: 0, ufficio: 0, ristorante: 0 },
  };
  for (const g of giorni) {
    for (const k of ['previsti', 'lavorati', 'accreditati', 'festivi', 'notturni', 'serali', 'viaggio', 'festivita'] as const) t[k] += g[k];
    for (const a of g.assenze) t.assenze[a.tipo as TipoAssenza] = (t.assenze[a.tipo] ?? 0) + a.minuti;
    if (g.lavorati > 0) t.giorniLavorati++;
    if (g.picchetto) t.giorniPicchetto++;
    if (g.pranzo) t.pranzi[g.pranzo]++;
  }
  for (const s of settimane) for (const k of ['contatoreA', 'contatoreB', 'oltreMassimo', 'mancanti'] as const) t[k] += s[k];
  return t;
}

export const giornataIncompleta = (g: Riga) => g.scoperti > 0 && (g.scoperti >= TOLLERANZA_GIORNO || g.lavorati === 0);

/** Ha lavorato a cavallo di mezzogiorno: da qualche parte ha pranzato. */
export const pranzoAtteso = (g: Riga) => g.lavorati >= 360 || (g.inizio !== null && g.fine !== null && g.lavorati > 0 && g.inizio < '12:00' && (g.fine > '13:00' || g.fine < g.inizio));

/** Pause minime dell'art. 15 LL: 15 minuti oltre 5½ ore, 30 oltre 7, 60 oltre 9. */
export const pausaMinima = (lavorati: number) => (lavorati > 540 ? 60 : lavorati > 420 ? 30 : lavorati > 330 ? 15 : 0);

/** Controlli sul mese di una persona, con i limiti della Legge sul lavoro. */
export function controlliMese(giorni: Riga[], settimane: Settimana[], vociPerGiorno: Map<string, VoceCalcolo[]>): { data: string; testo: string }[] {
  const out: { data: string; testo: string }[] = [];
  for (const g of giorni) {
    const di = (testo: string) => out.push({ data: g.data, testo });
    const voci = vociPerGiorno.get(g.data) ?? [];
    if (g.inAttesa) di(g.inAttesa === 1 ? 'Un bollettino da completare' : `${g.inAttesa} bollettini da completare`);
    if (giornataIncompleta(g)) di(g.lavorati || g.assenze.length ? `Mancano ${ore(g.scoperti)}` : 'Nessuna ora e nessuna assenza');
    if (g.sovrapposti > 0) di(`Orari sovrapposti per ${ore(g.sovrapposti)}: contati una volta sola`);
    if (g.lavorati > 0 && voci.some((v) => !v.inizio)) di('Ore senza inizio e fine: la legge chiede di registrarli (art. 73 OLL 1)');
    else if (g.lavorati > 0) {
      if (g.pause < pausaMinima(g.lavorati)) di(`Pause per ${g.pause} minuti: con ${ore(g.lavorati)} di lavoro ne servono almeno ${pausaMinima(g.lavorati)} (art. 15 LL)`);
      if (g.lavorati + g.pause > 14 * 60) di(`Giornata lunga ${ore(g.lavorati + g.pause)} pause comprese: il massimo è 14 (art. 10 LL)`);
    }
    const fine = Math.max(...voci.filter((v) => v.inizio && v.fine).map((v) => inMinuti(v.inizio!) + durata(v.inizio!, v.fine!)));
    const inizio = Math.min(...(vociPerGiorno.get(aggiungiGiorni(g.data, 1)) ?? []).filter((v) => v.inizio).map((v) => inMinuti(v.inizio!)));
    if (Number.isFinite(fine) && Number.isFinite(inizio) && 1440 + inizio - fine < 11 * 60) out.push({ data: aggiungiGiorni(g.data, 1), testo: `Solo ${ore(Math.max(0, 1440 + inizio - fine))} di riposo dal turno prima: il minimo è 11, ridotto a 8 una volta a settimana (art. 15a LL)` });
  }
  for (const s of settimane) if (s.oltreMassimo) out.push({ data: s.lunedi, testo: `Settimana ${s.numero} (dal ${dataBreve(s.lunedi).slice(0, 5)}): ${ore(s.lavorati)}, oltre il massimo legale (art. 9 LL)` });
  return out.sort((a, b) => a.data.localeCompare(b.data));
}

/** Pausa di mezzogiorno da togliere a un orario continuato ("8–17") quando il bollettino non dice il totale. */
export function pausaImplicita(inizio: string, fine: string, imp: Pick<Impostazioni, 'orario'>): number {
  const p = imp.orario.pausaAuto;
  if (!p.attiva) return 0;
  const a = inMinuti(inizio), b = a + durata(inizio, fine);
  return a < inMinuti(p.dalle) && b > inMinuti(p.alle) ? p.minuti : 0;
}

/** Giorni di vacanza del CCL secondo l'età; la fascia cambia dall'anno in cui cade il compleanno. */
export function vacanzeCcl(nascita: string | null, anno: number): number {
  if (!nascita) return 25;
  const eta = anno - +nascita.slice(0, 4);
  return eta <= 20 ? 27 : eta < 50 ? 25 : eta < 55 ? 27 : eta < 61 ? 28 : 30;
}

/** Numero AVS: 13 cifre, inizia con 756, ultima cifra di controllo come nei codici a barre. */
export function avsValido(n: string): boolean {
  const c = n.replace(/\D/g, '');
  if (!/^756\d{10}$/.test(c)) return false;
  const s = [...c.slice(0, 12)].reduce((t, x, i) => t + +x * (i % 2 ? 3 : 1), 0);
  return (10 - (s % 10)) % 10 === +c[12];
}
export const formattaAvs = (n: string) => n.replace(/\D/g, '').replace(/^(\d{3})(\d{4})(\d{4})(\d{2})$/, '$1.$2.$3.$4');
