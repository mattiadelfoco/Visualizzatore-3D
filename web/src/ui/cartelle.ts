import type { Cartella } from '../../../shared/tipi.ts';

/** Le cartelle in ordine, ognuna sotto la sua: [cartella, profondità]. */
export function inOrdine(cartelle: Cartella[], sotto: number | null = null, livello = 0): [Cartella, number][] {
  return cartelle.filter((c) => c.genitore_id === sotto).sort((a, b) => a.nome.localeCompare(b.nome, 'it', { numeric: true })).flatMap((c): [Cartella, number][] => [[c, livello], ...inOrdine(cartelle, c.id, livello + 1)]);
}
/** Il percorso intero, per le liste a tendina: "Cantiere Agno / Bagno". */
export const percorsoDi = (cartelle: Cartella[], id: number | null): Cartella[] => { const c = cartelle.find((x) => x.id === id); return c ? [...percorsoDi(cartelle, c.genitore_id), c] : []; };
export const opzioniCartelle = (cartelle: Cartella[]) => inOrdine(cartelle).map(([c]): [number, string] => [c.id, percorsoDi(cartelle, c.id).map((x) => x.nome).join(' / ')]);
