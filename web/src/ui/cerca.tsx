import { Building, FolderKanban, Folder, ReceiptText, Search, User } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { dataBreve } from '../../../shared/date.ts';
import type { BollettinoRiga, Cartella, Cliente, Commessa } from '../../../shared/tipi.ts';
import { useDati, vai } from '../api.ts';
import { useSessione } from './base.tsx';
import { percorsoDi } from './cartelle.ts';

export interface Voce { nome: string; a?: string; fai?: () => void; icona: ReactNode }
type Trovato = Voce & { sotto?: string; gruppo: string };

/** Un campo solo per arrivare a tutto: pagine, clienti, bollettini, commesse, persone, cartelle. */
export function Trova({ pagine, chiudi }: { pagine: Voce[]; chiudi: () => void }) {
  const s = useSessione(), rif = useRef<HTMLDialogElement>(null), [testo, setTesto] = useState(''), [q, setQ] = useState(''), [su, setSu] = useState(0);
  const { dati: clienti = [] } = useDati<Cliente[]>('/clienti'), { dati: commesse = [] } = useDati<Commessa[]>('/commesse'), { dati: c } = useDati<{ cartelle: Cartella[] }>('/cartelle'), { dati: b } = useDati<{ righe: BollettinoRiga[] }>(q.length > 1 ? `/bollettini?perPagina=6&q=${encodeURIComponent(q)}` : null);
  useEffect(() => { const d = rif.current!; d.showModal(); return () => d.close(); }, []);
  useEffect(() => { const t = setTimeout(() => setQ(testo.trim()), 200); return () => clearTimeout(t); }, [testo]);
  const trovati = useMemo(() => {
    const parole = testo.toLowerCase().split(/\s+/).filter(Boolean), va = (x: string) => parole.every((p) => x.toLowerCase().includes(p));
    if (!parole.length) return pagine.map((p): Trovato => ({ ...p, gruppo: 'Vai a' }));
    return [
      ...clienti.filter((x) => va(`${x.nome} ${x.indirizzo} ${x.citta} ${x.telefono}`)).slice(0, 5).map((x): Trovato => ({ gruppo: 'Clienti', nome: x.nome, sotto: [x.indirizzo, x.citta].filter(Boolean).join(', '), a: `/clienti?id=${x.id}`, icona: <Building size={18} /> })),
      ...(b && q ? b.righe : []).map((x): Trovato => ({ gruppo: 'Bollettini', nome: x.cliente || `Bollettino ${x.numero}`, sotto: [x.data && dataBreve(x.data), x.descrizione].filter(Boolean).join(', '), a: `/bollettini/${x.id}`, icona: <ReceiptText size={18} /> })),
      ...commesse.filter((x) => va(`${x.codice} ${x.descrizione} ${x.cliente ?? ''}`)).slice(0, 4).map((x): Trovato => ({ gruppo: 'Commesse', nome: `${x.codice} ${x.descrizione}`, sotto: x.cliente, a: `/bollettini?commessa=${x.id}`, icona: <FolderKanban size={18} /> })),
      ...(c?.cartelle ?? []).filter((x) => va(x.nome)).slice(0, 4).map((x): Trovato => ({ gruppo: 'Cartelle', nome: x.nome, sotto: percorsoDi(c!.cartelle, x.genitore_id).map((y) => y.nome).join(' / '), a: `/archivio?cartella=${x.id}`, icona: <Folder size={18} /> })),
      ...s.colleghi.filter((x) => x.attivo && va(`${x.nome} ${x.cognome}`)).slice(0, 4).map((x): Trovato => ({ gruppo: 'Persone', nome: `${x.nome} ${x.cognome}`, a: `/personale?id=${x.id}`, icona: <User size={18} /> })),
      ...pagine.filter((x) => va(x.nome)).map((x): Trovato => ({ ...x, gruppo: 'Vai a' })),
    ];
  }, [testo, q, clienti, commesse, c, b]);
  useEffect(() => setSu(0), [testo]);
  const apri = (x: Trovato | undefined) => { if (!x) return; chiudi(); if (x.fai) x.fai(); else vai(x.a!); };
  return (
    <dialog ref={rif} className="trova" aria-label="Cerca" onCancel={(e) => { e.preventDefault(); chiudi(); }} onMouseDown={(e) => { if (e.target === rif.current) chiudi(); }} onKeyDown={(e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setSu((n) => { const m = Math.max(1, trovati.length), k = (n + (e.key === 'ArrowDown' ? 1 : m - 1)) % m; rif.current?.querySelectorAll('li button')[k]?.scrollIntoView({ block: 'nearest' }); return k; }); } else if (e.key === 'Enter') { e.preventDefault(); apri(trovati[su]); }
    }}>
      <label><Search size={20} aria-hidden /><input autoFocus aria-label="Cerca" placeholder="Cerca un cliente, un bollettino, una persona…" value={testo} onChange={(e) => setTesto(e.target.value)} /></label>
      <ul>{trovati.length === 0 ? <li className="capo">{q !== testo.trim() ? 'Cerco…' : 'Niente con queste parole.'}</li> : trovati.map((x, i) => [x.gruppo !== trovati[i - 1]?.gruppo && <li key={`g${x.gruppo}`} className="capo">{x.gruppo}</li>, <li key={`${x.gruppo}${x.a ?? x.nome}`}><button type="button" aria-selected={i === su} role="option" onMouseMove={() => { if (su !== i) setSu(i); }} onClick={() => apri(x)}>{x.icona}<span>{x.nome}{x.sotto && <small>{x.sotto}</small>}</span></button></li>])}</ul>
    </dialog>
  );
}
