import { useId, useState } from 'react';
import { trovaCliente } from '../../../shared/nomi.ts';
import type { Cliente, Intervento } from '../../../shared/tipi.ts';
import { useDati } from '../api.ts';
import { spedisci } from '../coda.ts';
import { avvisa, useSessione } from './base.tsx';
import { Modulo, type CampoModulo } from './modulo.tsx';

export const viaDi = (c: Cliente | undefined) => [c?.indirizzo, c?.citta].filter(Boolean).join(', ');
export const chiamaIl = (telefono: string) => `tel:${telefono.replace(/[^\d+]/g, '')}`;
export const portamiIn = (via: string) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(via)}`;

/** Si scrive il nome e si sceglie dall'anagrafica; se non c'è, resta scritto così. */
export function SceltaCliente({ id, clienti, testo, cambia }: { id: string; clienti: Cliente[]; testo: string; cambia: (testo: string, c: Cliente | null) => void }) {
  const [aperto, setAperto] = useState(false), [su, setSu] = useState(0), lista = useId();
  const parole = testo.toLowerCase().split(/\s+/).filter(Boolean);
  const vicino = trovaCliente(testo, clienti);
  const trovati = clienti.filter((c) => c.attivo && (c.id === vicino || parole.every((p) => `${c.nome} ${c.indirizzo} ${c.citta}`.toLowerCase().includes(p)))).sort((a, b) => +(b.id === vicino) - +(a.id === vicino)).slice(0, 7);
  const prendi = (c: Cliente) => { cambia(c.nome, c); setAperto(false); };
  const mostra = aperto && trovati.length > 0 && !(trovati.length === 1 && trovati[0].nome === testo);
  return (
    <div className="combo">
      <input id={id} role="combobox" aria-expanded={mostra} aria-controls={lista} aria-activedescendant={mostra ? `${lista}-${su}` : undefined} autoComplete="off" value={testo}
        onChange={(e) => { const esatto = clienti.find((c) => c.nome.toLowerCase() === e.target.value.trim().toLowerCase()); cambia(e.target.value, esatto ?? null); setAperto(true); setSu(0); }}
        onFocus={() => setAperto(true)} onBlur={() => setAperto(false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAperto(true); setSu((su + (e.key === 'ArrowDown' ? 1 : trovati.length - 1)) % Math.max(1, trovati.length)); }
          else if (e.key === 'Enter' && mostra && trovati[su]) { e.preventDefault(); prendi(trovati[su]); } else if (e.key === 'Escape' && aperto) { e.stopPropagation(); setAperto(false); }
        }} />
      {mostra && <ul id={lista} role="listbox" aria-label="Clienti">{trovati.map((c, i) => <li key={c.id} id={`${lista}-${i}`} role="option" aria-selected={i === su} onPointerDown={(e) => { e.preventDefault(); prendi(c); }}>{c.nome}<small>{[c.indirizzo, c.citta].filter(Boolean).join(', ')}</small></li>)}</ul>}
    </div>
  );
}

/** Cliente, via, contatto e telefono: gli stessi quattro campi per l'ufficio e per il tecnico. Scelto il cliente, via e telefono si riempiono da soli. */
export const campiDestinazione = (clienti: Cliente[]): CampoModulo[] => {
  const nome = (v: Record<string, any>) => (v.cliente_id ? clienti.find((c) => c.id === v.cliente_id)?.nome ?? v.cliente ?? '' : v.cliente_testo);
  return [
    { k: 'cliente_id', nome: 'Cliente', largo: true, rendi: (id, v, metti) => <SceltaCliente id={id} clienti={clienti} testo={nome(v)} cambia={(t, c) => metti(c ? { cliente_id: c.id, cliente: c.nome, cliente_testo: '', indirizzo: viaDi(c) || v.indirizzo, telefono: c.telefono || v.telefono } : { cliente_id: null, cliente_testo: t })} /> },
    { k: 'indirizzo', nome: 'Via, numero e luogo', largo: true }, { k: 'contatto', nome: 'Chi c’è sul posto' }, { k: 'telefono', nome: 'Telefono', tipo: 'telefono' },
  ];
};

/** Il tecnico aggiunge una destinazione, oppure cambia quella che ha ricevuto. Vale subito; l'ufficio la trova da confermare. */
export function FinestraDestinazione({ i, data, chiudi }: { i?: Intervento; data: string; chiudi: () => void }) {
  const s = useSessione(), { dati: clienti = [] } = useDati<Cliente[]>('/clienti');
  const campi: CampoModulo[] = [
    ...(i ? [] : [{ k: 'data', nome: 'Giorno', tipo: 'data', obbligatorio: true }, { k: 'ora', nome: 'Ora', tipo: 'ora', aiuto: 'Vuota: in giornata.' }] as CampoModulo[]),
    ...campiDestinazione(clienti),
    ...(i ? [] : [{ k: 'descrizione', nome: 'Che cosa c’è da fare', tipo: 'area' }] as CampoModulo[]),
    { k: 'nota', nome: 'Nota per l’ufficio', largo: true, aiuto: i ? 'Per esempio perché è cambiata.' : undefined },
  ];
  return <Modulo titolo={i ? 'Cambia destinazione' : 'Aggiungi una destinazione'} campi={campi} chiudi={chiudi} fatto="" azione={i ? 'Cambia' : 'Aggiungi'}
    iniziali={{ data, ora: null, descrizione: '', nota: '', cliente_id: i?.cliente_id ?? null, cliente: i?.cliente ?? '', cliente_testo: i?.cliente_id ? '' : i?.cliente_testo ?? '', indirizzo: i?.indirizzo ?? '', contatto: i?.contatto ?? '', telefono: i?.telefono ?? '' }}
    salva={async (v) => {
      if (!v.cliente_id && !v.cliente_testo.trim() && !v.indirizzo.trim()) throw new Error('Scrivi il cliente o la via.');
      const { cliente, data: giorno, ora, descrizione, ...dove } = v as any, nome = v.cliente_id ? cliente : v.cliente_testo || v.indirizzo;
      const r = await spedisci(i ? { utente: s.io.id, tipo: 'cambio', titolo: `Destinazione: ${nome}`, chiave: `cambio-${i.id}`, intervento_id: i.id, dati: dove } : { utente: s.io.id, tipo: 'destinazione', titolo: `Destinazione: ${nome}`, dati: { ...dove, data: giorno, ora, descrizione } });
      avvisa(r ? (i ? 'Destinazione cambiata, l’ufficio lo vede' : 'Destinazione aggiunta, l’ufficio la vede') : 'Salvata sul telefono: parte appena c’è rete');
    }} />;
}
