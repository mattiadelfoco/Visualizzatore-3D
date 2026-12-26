import { ArchiveRestore, ChevronRight, FileUp, Folder, FolderInput, FolderOpen, FolderPlus, Inbox, Pencil, X } from 'lucide-react';
import { useEffect, useState, type DragEvent } from 'react';
import { dataBreve, ore } from '../../../shared/date.ts';
import type { BollettinoRiga, Cartella, Commessa } from '../../../shared/tipi.ts';
import { chiama, rinfresca, useDati, useRotta, vai } from '../api.ts';
import { avvisa, Bottone, Campo, Caricamento, Finestra, Link, Stato, Testata, useAzione, useSessione, Vuoto } from '../ui/base.tsx';
import { FinestraCarica } from '../ui/caricamento.tsx';
import { inOrdine, opzioniCartelle, percorsoDi } from '../ui/cartelle.ts';
import { Modulo } from '../ui/modulo.tsx';
import { Foto } from '../ui/pezzi.tsx';

type Elenco = { righe: BollettinoRiga[]; totale: number };
type Cartelle = { cartelle: Cartella[]; daArchiviare: number };
const TRASCINA = 'application/x-mexia-bollettini';

/** Lo spazio comune: le cartelle le crea l'ufficio, i bollettini ci si trascinano dentro. I tecnici, se l'ufficio vuole, le guardano. */
export function PaginaArchivio() {
  const s = useSessione(), { query } = useRotta(), { dati: c, errore } = useDati<Cartelle>('/cartelle', 30), daArchiviare = query.get('cartella') === '0', scelta = +(query.get('cartella') ?? 0) || null;
  const [q, setQ] = useState(''), [cerca, setCerca] = useState(''), [pagina, setPagina] = useState(1), [scelti, setScelti] = useState<number[]>([]), [sopra, setSopra] = useState<number | null>(null);
  const [modulo, setModulo] = useState<Partial<Cartella> | null>(null), [sposta, setSposta] = useState(false), [carica, setCarica] = useState(false), [nome, setNome] = useState<BollettinoRiga | null>(null), { esegui } = useAzione();
  const cartelle = c?.cartelle ?? [], corrente = cartelle.find((x) => x.id === scelta), sotto = cartelle.filter((x) => x.genitore_id === scelta), radice = !corrente && !daArchiviare;
  useEffect(() => { const t = setTimeout(() => { setCerca(q.trim()); setPagina(1); }, 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => { setScelti([]); setPagina(1); }, [scelta, daArchiviare]);
  // La prima pagina mostra gli ultimi arrivati, pronti da trascinare; da lì la ricerca guarda in tutto l'archivio.
  const ultimi = radice && !cerca, url = ultimi && !c?.cartelle.length ? null : `/bollettini?perPagina=${ultimi ? 20 : 60}&pagina=${pagina}${radice ? '' : `&cartella=${scelta ?? 0}`}${cerca ? `&q=${encodeURIComponent(cerca)}` : ''}`, { dati, errore: male } = useDati<Elenco>(url, 20);
  const righe = (dati?.righe ?? []).filter((b) => b.stato !== 'annullato' && (!radice || b.stato !== 'in_lettura'));
  const metti = (ids: number[], id: number | null) => esegui(async () => { const r = await chiama<{ spostati: number }>('POST', '/archivio/sposta', { ids, cartella_id: id }); avvisa(r.spostati === 1 ? 'Spostato' : `${r.spostati} spostati`); setScelti([]); rinfresca(); });
  const riceve = (id: number | null, chiave: number) => (s.ufficio ? {
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes(TRASCINA)) { e.preventDefault(); setSopra(chiave); } }, onDragLeave: () => setSopra(null),
    onDrop: (e: DragEvent) => { const d = e.dataTransfer.getData(TRASCINA); setSopra(null); if (d) { e.preventDefault(); void metti(JSON.parse(d), id); } },
  } : {});
  const via = (x: string) => vai(`/archivio${x}`);
  if (!c) return <main className={s.ufficio ? '' : 'media'}><Caricamento errore={errore} /></main>;
  return (
    <main className={s.ufficio ? '' : 'media'}>
      <Testata titolo={corrente?.nome ?? (daArchiviare ? 'Da archiviare' : 'Archivio')} sotto={corrente ? <span className="briciole"><Link a="/archivio">Archivio</Link>{percorsoDi(cartelle, corrente.genitore_id).map((x) => <span key={x.id} className="briciole"><ChevronRight size={16} aria-hidden /><Link a={`/archivio?cartella=${x.id}`}>{x.nome}</Link></span>)}</span> : daArchiviare ? 'Bollettini che aspettano la loro cartella' : 'Tutti i bollettini, nelle cartelle delle commesse e dei lavori'}>
        {s.ufficio && <>{corrente && <Bottone tono="testo" onClick={() => setModulo(corrente)}><Pencil size={18} aria-hidden />Modifica</Bottone>}<Bottone onClick={() => setCarica(true)}><FileUp size={18} aria-hidden />Carica qui</Bottone><Bottone tono="primario" onClick={() => setModulo({ genitore_id: scelta })}><FolderPlus size={18} aria-hidden />{corrente ? 'Nuova sottocartella' : 'Nuova cartella'}</Bottone></>}
      </Testata>
      <div className="con-schede piena">
        <nav className="schede cartelle" aria-label="Cartelle">
          {s.ufficio && <div className={`riga-cartella ${sopra === 0 ? 'sopra' : ''}`} {...riceve(null, 0)}><Link a="/archivio?cartella=0" aria-current={daArchiviare ? 'page' : undefined}><Inbox size={18} aria-hidden /><span>Da archiviare</span>{c.daArchiviare > 0 && <span className="quanti">{c.daArchiviare}</span>}</Link></div>}
          {inOrdine(cartelle).map(([x, livello]) => <div key={x.id} className={`riga-cartella ${sopra === x.id ? 'sopra' : ''}`} style={{ paddingLeft: `${livello * 1.1}rem` }} {...riceve(x.id, x.id)}>
            <Link a={`/archivio?cartella=${x.id}`} aria-current={x.id === scelta ? 'page' : undefined}>{x.id === scelta ? <FolderOpen size={18} aria-hidden /> : <Folder size={18} aria-hidden />}<span title={x.nome}>{x.nome}</span>{x.bollettini > 0 && <span className="quanti">{x.bollettini}</span>}</Link>
            {s.ufficio && <button type="button" className="icona" aria-label={`Modifica la cartella ${x.nome}`} onClick={() => setModulo(x)}><Pencil size={16} /></button>}</div>)}
        </nav>
        <div>
          <div className="filtri"><input className="semplice" style={{ flex: '1 1 14rem', maxWidth: '26rem' }} type="search" placeholder={radice ? 'Cerca in tutto l’archivio' : 'Cerca in questa cartella'} aria-label="Cerca" value={q} onChange={(e) => setQ(e.target.value)} />
            {s.ufficio && righe.length > 1 && <Bottone tono="testo" onClick={() => setScelti(scelti.length === righe.length ? [] : righe.map((b) => b.id))}>{scelti.length === righe.length ? 'Togli la selezione' : 'Seleziona tutti'}</Bottone>}</div>
          {radice && !cerca && (cartelle.length === 0 ? (
            <Vuoto azione={s.ufficio && <Bottone tono="primario" onClick={() => setModulo({})}><FolderPlus size={18} aria-hidden />Crea la prima cartella</Bottone>}>{s.ufficio ? 'Crea una cartella per ogni commessa o lavoro, poi trascinaci dentro i bollettini. Se la colleghi a una commessa, i suoi bollettini ci vanno da soli.' : 'L’ufficio non ha ancora creato cartelle.'}</Vuoto>
          ) : <p className="tenue">{s.ufficio && c.daArchiviare > 0 ? <>{c.daArchiviare === 1 ? 'Un bollettino aspetta' : `${c.daArchiviare} bollettini aspettano`} una cartella. <Link a="/archivio?cartella=0">Sistemali adesso</Link></> : 'Scegli una cartella, oppure cerca un cliente o un lavoro.'}</p>)}
          {ultimi && righe.length > 0 && <h2 style={{ margin: '1.5rem 0 .5rem' }}>Arrivati da poco</h2>}
          {!radice && !cerca && sotto.length > 0 && corrente && <div className="fila" style={{ marginBottom: '1rem' }}>{sotto.map((x) => <Bottone key={x.id} onClick={() => via(`?cartella=${x.id}`)}><Folder size={18} aria-hidden />{x.nome}</Bottone>)}</div>}
          {url && (!dati ? <Caricamento errore={male} /> : righe.length === 0 ? !ultimi && <Vuoto>{cerca ? 'Nessun bollettino trovato.' : daArchiviare ? 'Tutto archiviato.' : 'Questa cartella è vuota. Trascina qui i bollettini da “Da archiviare”, oppure caricane di nuovi.'}</Vuoto> : (
            <div className="documenti">{righe.map((b) => { const presi = scelti.includes(b.id) ? scelti : [b.id]; return (
              <div key={b.id} className={`documento ${scelti.includes(b.id) ? 'scelto' : ''}`} draggable={s.ufficio} onDragStart={(e) => { e.dataTransfer.setData(TRASCINA, JSON.stringify(presi)); e.dataTransfer.effectAllowed = 'move'; }}>
                {s.ufficio && <input type="checkbox" className="casella" aria-label={`Scegli ${b.nome_file || b.cliente}`} checked={scelti.includes(b.id)} onChange={(e) => setScelti(e.target.checked ? [...scelti, b.id] : scelti.filter((x) => x !== b.id))} />}
                {b.foto_id ? <Foto id={b.foto_id} mime={b.foto_mime ?? ''} nome={`Bollettino di ${b.cliente}`} /> : <span className="senza-foto" aria-hidden />}
                <span className="nome"><Link a={`/bollettini/${b.id}`}>{b.nome_file || b.cliente || `Bollettino ${b.numero}`}</Link><small>{[b.cliente, b.data && dataBreve(b.data), b.minuti > 0 && ore(b.minuti), b.descrizione].filter(Boolean).join(', ')}</small></span>
                <span className="fila">{b.stato !== 'approvato' && <Stato s={b.stato} />}{s.ufficio && <button type="button" className="icona" aria-label={`Rinomina ${b.nome_file}`} onClick={() => setNome(b)}><Pencil size={18} /></button>}</span>
              </div>
            ); })}</div>
          ))}
          {dati && !ultimi && dati.totale > 60 && <div className="fila" style={{ justifyContent: 'center', marginTop: '1rem' }}><Bottone disabled={pagina === 1} onClick={() => setPagina(pagina - 1)}>Più recenti</Bottone><span className="num">{pagina} di {Math.ceil(dati.totale / 60)}</span><Bottone disabled={pagina * 60 >= dati.totale} onClick={() => setPagina(pagina + 1)}>Più vecchi</Bottone></div>}
          {scelti.length > 0 && <div className="barra-scelta" role="group" aria-label="Bollettini scelti"><span>{scelti.length} {scelti.length === 1 ? 'scelto' : 'scelti'}</span><Bottone tono="primario" onClick={() => setSposta(true)}><FolderInput size={18} aria-hidden />Sposta in</Bottone>{!daArchiviare && !radice && <Bottone tono="testo" onClick={() => void metti(scelti, null)}><ArchiveRestore size={18} aria-hidden />Togli dalla cartella</Bottone>}<Bottone tono="testo" aria-label="Togli la selezione" onClick={() => setScelti([])}><X size={18} aria-hidden /></Bottone></div>}
        </div>
      </div>
      {modulo && <FinestraCartella c={modulo} cartelle={cartelle} chiudi={() => setModulo(null)} />}
      {sposta && <FinestraSposta ids={scelti} attuale={scelta} chiudi={(fatto) => { setSposta(false); if (fatto) setScelti([]); }} />}
      {carica && <FinestraCarica cartella={scelta} chiudi={() => setCarica(false)} />}
      {nome && <FinestraNome b={nome} chiudi={() => setNome(null)} />}
    </main>
  );
}

function FinestraCartella({ c, cartelle, chiudi }: { c: Partial<Cartella>; cartelle: Cartella[]; chiudi: () => void }) {
  const { dati: commesse = [] } = useDati<Commessa[]>('/commesse'), prese = new Set(cartelle.filter((x) => x.id !== c.id).map((x) => x.commessa_id)), libere = commesse.filter((x) => (x.stato === 'aperta' && !prese.has(x.id)) || x.id === c.commessa_id);
  return <Modulo titolo={c.id ? 'Modifica cartella' : 'Nuova cartella'} azione={c.id ? 'Salva' : 'Crea'} fatto={c.id ? 'Salvata' : 'Cartella creata'} chiudi={chiudi} iniziali={{ nome: c.nome ?? '', genitore_id: c.genitore_id ?? null, commessa_id: c.commessa_id ?? null }}
    cambiato={(v, k) => { const x = k === 'commessa_id' && commesse.find((y) => y.id === v.commessa_id); return x && !v.nome ? { ...v, nome: `${x.codice} ${x.descrizione}`.slice(0, 80) } : v; }}
    campi={[
      ...(libere.length ? [{ k: 'commessa_id', nome: 'Commessa', tipo: 'scelta' as const, largo: true, aiuto: 'I bollettini di questa commessa ci vanno da soli.', opzioni: [[null, 'Nessuna, è un lavoro singolo'], ...libere.map((x): [number, string] => [x.id, `${x.codice} ${x.descrizione}`])] as [number | null, string][] }] : []),
      { k: 'nome', nome: 'Nome della cartella', obbligatorio: true, largo: true },
      { k: 'genitore_id', nome: 'Dentro a', tipo: 'scelta', largo: true, opzioni: [[null, 'Archivio'], ...opzioniCartelle(cartelle).filter(([id]) => !c.id || !percorsoDi(cartelle, id).some((x) => x.id === c.id))] },
    ]}
    salva={async (v) => { const r = await chiama<{ id: number }>(c.id ? 'PUT' : 'POST', `/cartelle${c.id ? `/${c.id}` : ''}`, v); if (!c.id) vai(`/archivio?cartella=${r.id}`); }}
    elimina={c.id ? async () => { await chiama('DELETE', `/cartelle/${c.id}`); vai('/archivio', true); } : undefined}>
    {!!c.id && !!c.bollettini && <p className="tenue">Se la elimini, {c.bollettini === 1 ? 'il bollettino che contiene torna' : `i ${c.bollettini} bollettini che contiene tornano`} in “Da archiviare”.</p>}
  </Modulo>;
}

export function FinestraSposta({ ids, attuale = null, chiudi }: { ids: number[]; attuale?: number | null; chiudi: (fatto: boolean) => void }) {
  const { dati: c } = useDati<Cartelle>('/cartelle'), { dati: commesse = [] } = useDati<Commessa[]>('/commesse'), [dove, setDove] = useState(''), [nuova, setNuova] = useState(''), { attesa, esegui } = useAzione(), opzioni = opzioniCartelle(c?.cartelle ?? []).filter(([id]) => id !== attuale), crea = dove === 'nuova' || (!!c && opzioni.length === 0);
  return (
    <Finestra titolo={ids.length === 1 ? 'Metti nella cartella' : `Metti ${ids.length} bollettini nella cartella`} chiudi={() => chiudi(false)} piede={<><Bottone onClick={() => chiudi(false)}>Annulla</Bottone><Bottone tono="primario" type="submit" form="sposta" attesa={attesa}>{crea ? 'Crea e sposta' : 'Sposta'}</Bottone></>}>
      <form id="sposta" className="pila" onSubmit={async (e) => { e.preventDefault(); if (await esegui(async () => {
        const id = crea ? (await chiama<{ id: number }>('POST', '/cartelle', { nome: nuova, genitore_id: null, commessa_id: null })).id : +dove, r = await chiama<{ spostati: number }>('POST', '/archivio/sposta', { ids, cartella_id: id });
        avvisa(r.spostati === 1 ? 'Messo nella cartella' : `${r.spostati} messi nella cartella`); rinfresca();
      })) chiudi(true); }}>
        {opzioni.length > 0 && <Campo nome="Cartella">{(id) => <select id={id} required value={dove} onChange={(e) => setDove(e.target.value)}><option value="" disabled>Scegli</option>{opzioni.map(([k, n]) => <option key={k} value={k}>{n}</option>)}<option value="nuova">Una cartella nuova…</option></select>}</Campo>}
        {crea && <Campo nome="Nome della cartella nuova">{(id) => <input id={id} required maxLength={80} autoFocus value={nuova} list="nomi-commesse" onChange={(e) => setNuova(e.target.value)} />}</Campo>}
        <datalist id="nomi-commesse">{commesse.filter((x) => x.stato === 'aperta').map((x) => <option key={x.id} value={`${x.codice} ${x.descrizione}`} />)}</datalist>
      </form>
    </Finestra>
  );
}

export function FinestraNome({ b, chiudi }: { b: BollettinoRiga; chiudi: () => void }) {
  const [nome, setNome] = useState(b.nome_file), { attesa, esegui } = useAzione(), salva = async (n: string) => { if (await esegui(async () => { await chiama('PUT', `/bollettini/${b.id}/nome`, { nome: n }); rinfresca(); }, n ? 'Rinominato' : 'Rimesso il nome automatico')) chiudi(); };
  return (
    <Finestra titolo="Rinomina nell’archivio" chiudi={chiudi} piede={<><Bottone tono="testo" className="sinistra" disabled={attesa} onClick={() => void salva('')}>Nome automatico</Bottone><Bottone onClick={chiudi}>Annulla</Bottone><Bottone tono="primario" type="submit" form="nome-file" attesa={attesa}>Rinomina</Bottone></>}>
      <form id="nome-file" onSubmit={(e) => { e.preventDefault(); if (nome.trim()) void salva(nome.trim()); }}><Campo nome="Nome" aiuto="Quello automatico è il giorno in cui è stata fatta la foto, con il cliente.">{(id) => <input id={id} required maxLength={120} autoFocus value={nome} onChange={(e) => setNome(e.target.value)} />}</Campo></form>
    </Finestra>
  );
}
