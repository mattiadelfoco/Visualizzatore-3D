// Riconoscimento dei nomi scritti a mano: "M. Rossi", "Rossi Mario", "ROSI M." → Mario Rossi.

export const normalizza = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function distanza(a: string, b: string): number {
  if (a === b) return 0;
  let prec = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const riga = [i];
    for (let j = 1; j <= b.length; j++) riga[j] = Math.min(prec[j] + 1, riga[j - 1] + 1, prec[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prec = riga;
  }
  return prec[b.length];
}

function simili(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  // Nomi corti: un errore solo cambia persona ("Rosi"/"Rossi" sì, "Ugo"/"Ivo" no).
  const max = Math.max(a.length, b.length);
  const d = distanza(a, b);
  return max >= 4 && d <= (max >= 8 ? 2 : 1) ? 1 - d / max : 0;
}

/** Il pranzo si rimborsa a chi l'ha pagato: se al ristorante ha pagato la ditta, il cliente o un collega, a questa persona non spetta. */
export function pranzoSuo(dove: string, pagatoDa: string | undefined, u: { nome: string; cognome: string }): boolean {
  const chi = normalizza(pagatoDa ?? '').split(/\s+/).filter(Boolean), suoi = `io me ${normalizza(u.nome)} ${normalizza(u.cognome)}`.split(/\s+/);
  return dove !== 'ristorante' || !chi.length || chi.some((p) => suoi.includes(p));
}

export interface Persona { id: number; nome: string; cognome: string; alias?: string }

function punteggio(scritto: string[], p: Persona): number {
  const nome = normalizza(p.nome).split(' '), cognome = normalizza(p.cognome).replace(/ /g, '');
  // Il cognome composto ("De Luca") può essere scritto attaccato o staccato.
  let c = 0, usati: number[] = [];
  for (let i = 0; i < scritto.length; i++) for (let j = i; j < Math.min(scritto.length, i + 3); j++) {
    const s = simili(scritto.slice(i, j + 1).join(''), cognome);
    if (s > c) { c = s; usati = Array.from({ length: j - i + 1 }, (_, k) => i + k); }
  }
  const resto = scritto.filter((_, i) => !usati.includes(i) || c === 0);
  let n = 0;
  for (const t of resto) n = Math.max(n, t.length === 1 ? (nome[0][0] === t ? 0.6 : -0.6) : Math.max(...nome.map((x) => simili(t, x))));
  if (c && resto.length && n <= 0) return c * 0.3; // stesso cognome ma nome diverso: un'altra persona
  return c ? c + Math.max(0, n) * 0.5 : n > 0.6 ? n * 0.6 : 0;
}

/** Restituisce l'id solo se c'è un candidato chiaro; nel dubbio null (due "Rossi" → null). */
export function trovaPersona(scritto: string, persone: Persona[]): number | null {
  const s = normalizza(scritto);
  if (!s) return null;
  const perAlias = persone.filter((p) => (p.alias ?? '').split(',').some((a) => normalizza(a) === s && s));
  if (perAlias.length === 1) return perAlias[0].id;
  const voti = persone.map((p) => ({ id: p.id, v: punteggio(s.split(' '), p) })).sort((a, b) => b.v - a.v);
  if (!voti[0] || voti[0].v < 0.55) return null;
  return voti[1] && voti[0].v - voti[1].v < 0.1 ? null : voti[0].id;
}

const RUMORE = new Set(['sig', 'sigra', 'sigg', 'dott', 'dottssa', 'geom', 'ing', 'arch', 'avv', 'signor', 'signora', 'ra', 'spa', 'srl', 'snc', 'sas', 'srls', 'sa', 'sagl', 'ag', 'gmbh', 'ditta', 'spett', 'egr', 'gent', 'le', 'fam', 'famiglia', 'cond', 'condominio', 'residenza', 'stabile']);

/** Cliente già in anagrafica, tollerando "Sig.", "S.r.l.", parole invertite e un errore di lettura. */
export function trovaCliente(scritto: string, clienti: { id: number; nome: string }[]): number | null {
  const parole = (s: string) => normalizza(s.replace(/\./g, '')).split(' ').filter((p) => p && !RUMORE.has(p));
  const a = parole(scritto);
  if (!a.length) return null;
  let migliori: { id: number; v: number }[] = [];
  for (const c of clienti) {
    const b = parole(c.nome);
    if (!b.length) continue;
    const trovate = a.reduce((s, x) => s + Math.max(0, ...b.map((y) => simili(x, y))), 0);
    migliori.push({ id: c.id, v: (2 * trovate) / (a.length + b.length) });
  }
  migliori = migliori.sort((x, y) => y.v - x.v);
  if (!migliori[0] || migliori[0].v < 0.78) return null;
  return migliori[1] && migliori[0].v - migliori[1].v < 0.05 ? null : migliori[0].id;
}
