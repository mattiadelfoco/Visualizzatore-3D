import { Check, FileDown, FileUp, FolderInput, MapPin, Pencil, Plus, RotateCcw, Send, UserPlus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { dataBreve, dataLunga, meseDi, nomeMese, ore, giorniDelMese } from '../../../shared/date.ts';
import { MOMENTI, TIPI_LAVORO, type Allegato, type Bollettino, type BollettinoRiga, type Cartella, type Intervento, type Momento, type Oggi } from '../../../shared/tipi.ts';
import { chiama, rinfresca, scarica, useDati, useRotta, vai } from '../api.ts';
import { bozzaDi, pronteLeBozze, spedisci, togliBozza, useCoda } from '../coda.ts';
import type { Scatto } from '../foto.ts';
import { avvisa, Bottone, Campo, Caricamento, Conferma, Etichetta, Finestra, Link, SceltaMese, Stato, Testata, useAzione, useSessione, Vuoto, parola, quandoOra } from '../ui/base.tsx';
import { ModuloBollettino, type DatiBollettino } from '../ui/bollettino-modulo.tsx';
import { FinestraCarica } from '../ui/caricamento.tsx';
import { percorsoDi } from '../ui/cartelle.ts';
import { FoglioLetto } from '../ui/foglio.tsx';
import { AggiungiFoto, Foto, Tagliando, TestaElenco, testoPranzo } from '../ui/pezzi.tsx';
import { FinestraNome, FinestraSposta } from './archivio.tsx';

type Elenco = { righe: BollettinoRiga[]; totale: number };

export function Bollettini() {
  const s = useSessione(), { query } = useRotta();
  const [stato, setStato] = useState(query.get('stato') ?? ''), [utente, setUtente] = useState(query.get('utente') ?? ''), [cliente, commessa] = [query.get('cliente') ?? '', query.get('commessa') ?? ''];
  const [mese, setMese] = useState(''), [testo, setTesto] = useState(''), [q, setQ] = useState(''), [pagina, setPagina] = useState(1), [scelti, setScelti] = useState<number[]>([]), [carica, setCarica] = useState(false), [sposta, setSposta] = useState(false);
  const { attesa, esegui } = useAzione();
  useEffect(() => { const t = setTimeout(() => { setQ(testo); setPagina(1); }, 300); return () => clearTimeout(t); }, [testo]);
  const p = new URLSearchParams({ pagina: String(pagina), perPagina: '40' });
  if (stato) p.set('stato', stato); if (utente) p.set('utente', utente); if (cliente) p.set('cliente', cliente); if (commessa) p.set('commessa', commessa); if (q) p.set('q', q);
  if (mese) { p.set('dal', `${mese}-01`); p.set('al', giorniDelMese(mese).at(-1)!); }
  const { dati, errore } = useDati<Elenco>(`/bollettini?${p}`, 15);
  const approvabili = s.ufficio ? (dati?.righe ?? []).filter((b) => b.stato === 'registrato') : [], puliti = approvabili.filter((b) => !b.segnalazioni.some((x) => x.livello !== 'info'));
  const filtra = (f: () => void) => { f(); setPagina(1); setScelti([]); };
  return (
    <main className={s.ufficio ? '' : 'stretta'}>
      <Testata titolo="Bollettini" sotto={dati && `${dati.totale} ${dati.totale === 1 ? 'bollettino' : 'bollettini'}${cliente || commessa ? ' collegati' : ''}`}>{s.ufficio && <Bottone className="solo-stretto" onClick={() => setCarica(true)}><FileUp size={18} aria-hidden />Carica foto o PDF</Bottone>}<Bottone className={s.ufficio ? 'solo-stretto' : ''} tono={s.ufficio ? 'primario' : 'secondario'} onClick={() => vai('/bollettini/nuovo')}><Plus size={18} aria-hidden />{s.ufficio ? 'Nuovo bollettino' : 'Compila'}</Bottone></Testata>
      <div className="filtri">
        <input className="semplice" style={{ flex: '1 1 14rem' }} type="search" placeholder="Cerca cliente, lavoro o numero" aria-label="Cerca" value={testo} onChange={(e) => setTesto(e.target.value)} />
        <select className="semplice" style={{ flex: '0 1 11rem' }} aria-label="Stato" value={stato} onChange={(e) => filtra(() => setStato(e.target.value))}><option value="">Tutti gli stati</option><option value="da_completare">Da completare</option><option value="registrato">{s.ufficio ? 'Da confermare' : 'Nel mensile'}</option><option value="approvato">Confermati</option><option value="annullato">Annullati</option></select>
        {s.ufficio && <select className="semplice" style={{ flex: '0 1 12rem' }} aria-label="Persona" value={utente} onChange={(e) => filtra(() => setUtente(e.target.value))}><option value="">Tutte le persone</option>{s.operai.map((c) => <option key={c.id} value={c.id}>{s.nome(c.id)}</option>)}</select>}
        {mese ? <><SceltaMese mese={mese} massimo={meseDi(s.oggi)} cambia={(m) => filtra(() => setMese(m))} /><Bottone tono="testo" onClick={() => filtra(() => setMese(''))}>Tutti i mesi</Bottone></> : <Bottone onClick={() => filtra(() => setMese(meseDi(s.oggi)))}>Solo un mese</Bottone>}
        {puliti.length > 1 && !scelti.length && <Bottone tono="testo" onClick={() => setScelti(puliti.map((b) => b.id))}>Seleziona i {puliti.length} senza avvisi</Bottone>}
      </div>
      {!dati ? <Caricamento errore={errore} /> : dati.righe.length === 0 ? <Vuoto>{q || stato || mese || utente ? 'Nessun bollettino con questi filtri.' : 'Ancora nessun bollettino. Fotografane uno, o carica un PDF, per iniziare.'}</Vuoto> : (
        <div className="lista"><TestaElenco spunte={s.ufficio} />{dati.righe.map((b) => (s.ufficio ? (
          <div key={b.id} className="con-spunta"><input type="checkbox" disabled={b.stato !== 'registrato' && b.stato !== 'approvato'} aria-label={`Seleziona il bollettino ${b.numero}`} checked={scelti.includes(b.id)} onChange={(e) => setScelti(e.target.checked ? [...scelti, b.id] : scelti.filter((x) => x !== b.id))} /><Tagliando b={b} conPersone /></div>
        ) : <Tagliando key={b.id} b={b} />))}</div>
      )}
      {dati && dati.totale > 40 && <div className="fila" style={{ justifyContent: 'center', marginTop: '1rem' }}><Bottone disabled={pagina === 1} onClick={() => setPagina(pagina - 1)}>Più recenti</Bottone><span className="num">{pagina} di {Math.ceil(dati.totale / 40)}</span><Bottone disabled={pagina * 40 >= dati.totale} onClick={() => setPagina(pagina + 1)}>Più vecchi</Bottone></div>}
      {scelti.length > 0 && <div className="barra-scelta" role="group" aria-label="Bollettini scelti"><span>{scelti.length} {scelti.length === 1 ? 'scelto' : 'scelti'}</span>
        {approvabili.some((b) => scelti.includes(b.id)) && <Bottone tono="primario" attesa={attesa} onClick={() => esegui(async () => { const r = await chiama<{ approvati: number }>('POST', '/bollettini/approva', { ids: scelti }); avvisa(`${r.approvati} confermati`); setScelti([]); rinfresca(); })}><Check size={18} aria-hidden />Conferma</Bottone>}
        <Bottone tono="testo" onClick={() => setSposta(true)}><FolderInput size={18} aria-hidden />Archivia in</Bottone><Bottone tono="testo" onClick={() => setScelti([])} aria-label="Togli la selezione"><X size={18} aria-hidden /></Bottone></div>}
      {sposta && <FinestraSposta ids={scelti} chiudi={(fatto) => { setSposta(false); if (fatto) setScelti([]); }} />}
      {carica && <FinestraCarica chiudi={() => setCarica(false)} />}
    </main>
  );
}

export function NuovoBollettino() {
  const s = useSessione(), { query } = useRotta(), idIntervento = query.get('intervento'), idBozza = query.get('bozza'), [pronte, setPronte] = useState(false);
  // Ogni bollettino iniziato ha il suo indirizzo: se il telefono chiude l'app a metà, riaprendola si è ancora lì.
  useEffect(() => { void pronteLeBozze().then(() => setPronte(true)); }, []);
  useEffect(() => { if (!idIntervento && !idBozza) { query.set('bozza', crypto.randomUUID().slice(0, 8)); vai(`/bollettini/nuovo?${query}`, true); } }, [idIntervento, idBozza]);
  // Il tecnico parte dagli appuntamenti che ha già sul telefono: così compila anche senza rete.
  const { dati: interventi } = useDati<Intervento[]>(idIntervento && s.ufficio ? `/interventi?dal=${query.get('data')}&al=${query.get('data')}` : null), { dati: oggi } = useDati<Oggi>(idIntervento && !s.ufficio ? '/oggi' : null), coda = useCoda();
  const elenco = interventi ?? oggi?.interventi, trovato = elenco?.find((x) => x.id === +idIntervento!), cambio = coda.find((x) => x.tipo === 'cambio' && x.intervento_id === trovato?.id);
  const i = trovato && cambio?.tipo === 'cambio' ? { ...trovato, ...cambio.dati, cliente: cambio.titolo.replace('Destinazione: ', '') } : trovato;
  if (!pronte || (idIntervento && !elenco) || (!idIntervento && !idBozza)) return <main className="media"><Caricamento /></main>;
  const chiave = `${s.io.id}#/bollettini/nuovo?${idIntervento ? `intervento=${idIntervento}&data=${query.get('data')}` : `bozza=${idBozza}`}`, bozza = bozzaDi(chiave);
  const chi = i?.tecnici.length ? [...i.tecnici].sort((a, b) => +(b === s.io.id) - +(a === s.io.id)) : [+(query.get('utente') ?? 0) || (s.io.in_mensile ? s.io.id : s.operai[0]?.id ?? s.io.id)];
  const iniziale: DatiBollettino = {
    data: i ? (i.data > s.oggi ? s.oggi : i.data) : query.get('data') ?? s.oggi, numero_cartaceo: '', cliente_id: i?.cliente_id ?? null, cliente_testo: i?.cliente_id ? '' : i?.cliente ?? '', indirizzo: i?.indirizzo ?? '', telefono: i?.telefono ?? '', email: '', cartella_id: null,
    commessa_id: i?.commessa_id ?? null, impianto_id: i?.impianto_id ?? null, intervento_id: i?.id ?? null, tipo_lavoro: i?.tipo_lavoro ?? 'riparazione', descrizione: i?.descrizione ?? '', note: '', pranzi: [], firmatario: '', materiali: [], voci: chi.map((utente_id) => ({ utente_id, tipo: 'lavoro' as const, inizio: null, fine: null, pausa_min: 0, minuti: 0 })),
  };
  return (
    <main className="media">
      <Testata titolo="Nuovo bollettino" sotto={i ? `Appuntamento: ${i.cliente || i.indirizzo}` : bozza ? 'Riprendi da dove avevi lasciato' : 'Lo compili qui come sulla carta'} />
      <ModuloBollettino key={chiave} iniziale={iniziale} nomeCliente={i?.cliente} dataMassima={s.oggi} azione="Registra il bollettino" nuovo={{ chiave }} bozza={bozza} salva={async (d, { prima, dopo, email, cliente, uuid }) => {
        const { data } = d as DatiBollettino;
        const r = await spedisci({ uuid, utente: s.io.id, tipo: 'bollettino', titolo: `Bollettino ${[cliente, data && `del ${dataBreve(data)}`].filter(Boolean).join(' ')}`, dati: { ...d, origine: s.ufficio ? 'manuale' : 'digitale' }, prima, dopo, ...(email ? { email } : {}) });
        await togliBozza(chiave);
        if (r) { avvisa(email ? 'Bollettino registrato e copia inviata al cliente' : 'Bollettino registrato, le ore sono nel mensile'); vai(`/bollettini/${r.id}`, true); } else { avvisa('Bollettino salvo sul telefono: parte da solo appena l’ufficio risponde.'); vai('/', true); }
      }} />
    </main>
  );
}

export function DettaglioBollettino({ id }: { id: number }) {
  const correggi = useRotta().query.get('correggi') === '1';
  const s = useSessione(), { attesa, esegui } = useAzione();
  const [leggendo, setLeggendo] = useState(true), [modifica, setModifica] = useState(correggi), [annulla, setAnnulla] = useState(false), [email, setEmail] = useState(false);
  const { dati: b, errore } = useDati<Bollettino>(`/bollettini/${id}`, leggendo ? 2 : 30);
  useEffect(() => { setModifica(correggi); setAnnulla(false); }, [id]);
  useEffect(() => {
    if (!b) return;
    const ora = b.stato === 'in_lettura';
    if (leggendo && !ora) rinfresca();
    if (ora !== leggendo) setLeggendo(ora);
  }, [b?.stato]);
  if (!b) return <main className="media"><Caricamento errore={errore} /></main>;

  const originali = b.allegati.filter((a) => a.tipo === 'bollettino'), completa = b.stato === 'da_completare' && b.modificabile, scrive = completa || modifica, pronto = b.stato === 'registrato' || b.stato === 'approvato', firme = { operaio: b.allegati.find((a) => a.tipo === 'firma_operaio'), cliente: b.allegati.find((a) => a.tipo === 'firma') };
  const fai = (metodo: string, url: string, fatto: string) => esegui(async () => { await chiama(metodo, url); rinfresca(); }, fatto);
  const prossimo = async () => { const r = await chiama<Elenco>('GET', '/bollettini?stato=da_controllare&perPagina=2'); const n = r.righe.find((x) => x.id !== b.id); if (n) vai(`/bollettini/${n.id}`, true); else { avvisa('Tutto confermato'); vai('/conferme', true); } };

  // Le ore lette senza un nome, e la persona indicata al caricamento, entrano già nel modulo.
  // Se la data non si è letta si propone il giorno in cui è stata fatta la foto, da controllare.
  const l = b.lettura, scatto = completa && !b.data ? originali[0]?.scattata?.slice(0, 10) : undefined, base = scatto && scatto <= s.oggi ? { ...b, data: scatto } : b;
  const da: DatiBollettino = completa && !b.voci.length && (l?.minutiSenzaNome || l?.operaio) ? { ...base, voci: [{ utente_id: l.operaio ?? b.creato_da, tipo: 'lavoro', inizio: null, fine: null, pausa_min: 0, minuti: l.minutiSenzaNome ?? 0 }] } : base;
  const spenta = !l && !s.letturaAttiva;
  let corpo;
  if (b.stato === 'in_lettura') corpo = <div className="foglio pila" role="status"><h2>Sto leggendo il bollettino</h2><p>Di solito bastano pochi secondi. Puoi già caricarne un altro: questo va avanti da solo.</p></div>;
  else if (scrive) corpo = (
    <div className="pila" style={{ gap: '1.25rem' }}>
      <ModuloBollettino key={`${b.id}-${b.stato}`} iniziale={da} nomeCliente={b.cliente} incerti={completa ? [...(l?.incerti ?? []), ...(base !== b ? ['data'] : [])] : []} dataMassima={s.oggi} azione={completa ? 'Registra le ore' : 'Salva le correzioni'} chiudi={modifica && !completa ? () => setModifica(false) : undefined} firme={b.origine === 'foto' ? undefined : firme}
        salva={async (d) => { await chiama('PUT', `/bollettini/${id}`, d); setModifica(false); rinfresca(); avvisa(completa ? 'Ore registrate nel mensile' : 'Correzioni salvate'); if (correggi) vai('/conferme', true); }} />
    </div>
  );
  else corpo = <FoglioLetto b={b} />;

  const originale = originali.length > 0 && (
    <section className="pila" style={{ margin: 0, gap: '.6rem' }}><h2>{originali[0].mime === 'application/pdf' ? 'PDF caricato' : 'Foglio fotografato'}</h2>
      <Foto id={originali[0].id} mime={originali[0].mime} nome="Il bollettino caricato" inLettura={b.stato === 'in_lettura'} />
      {originali.length > 1 && <div className="miniature">{originali.slice(1).map((a, i) => <Foto key={a.id} id={a.id} mime={a.mime} nome={`Pagina ${i + 2}`} />)}</div>}
      {originali[0].scattata && <small>Fotografato il {dataBreve(originali[0].scattata.slice(0, 10))} alle {originali[0].scattata.slice(11)}</small>}
      {completa && s.letturaAttiva && <div><Bottone tono="testo" attesa={attesa} onClick={() => { setLeggendo(true); void fai('POST', `/bollettini/${id}/rileggi`, 'Rileggo il foglio'); }}><RotateCcw size={18} aria-hidden />Rileggi da capo</Bottone></div>}</section>
  );
  const gravi = b.segnalazioni.filter((x) => x.livello !== 'info'), note = b.segnalazioni.filter((x) => x.livello === 'info');
  return (
    <main className={s.ufficio ? '' : 'media'}>
      <Testata titolo={b.cliente || (b.stato === 'in_lettura' ? 'Bollettino in arrivo' : 'Cliente da indicare')} sotto={<span className="fila"><span className="seriale">N. {b.numero}</span>{b.numero_cartaceo && <span>foglio {b.numero_cartaceo}</span>}{b.data && <span>{dataLunga(b.data)}</span>}<Stato s={b.stato} /></span>}>
        {!scrive && b.stato !== 'in_lettura' && <>
          {b.modificabile && <Bottone onClick={() => setModifica(true)}><Pencil size={18} aria-hidden />Correggi</Bottone>}
          {pronto && <Bottone attesa={attesa} onClick={() => esegui(() => scarica(`/bollettini/${id}/pdf`, `${b.nome_file || `Bollettino ${b.numero.replace('/', '-')}`}.pdf`))}><FileDown size={18} aria-hidden />PDF</Bottone>}
          {pronto && (s.posta || s.ufficio) && <Bottone onClick={() => setEmail(true)}><Send size={18} aria-hidden />Invia al cliente</Bottone>}
          {s.ufficio && b.stato === 'registrato' && <Bottone tono="primario" attesa={attesa} onClick={() => esegui(async () => { await chiama('POST', '/bollettini/approva', { ids: [id] }); rinfresca(); await prossimo(); })}><Check size={18} aria-hidden />Conferma</Bottone>}
        </>}
      </Testata>
      {b.stato === 'registrato' && b.origine === 'foto' && !modifica && <p className="nota blu" style={{ marginBottom: '1.25rem' }}><b>{ore(b.minuti)}</b> {b.operai.length > 1 ? `per ${b.operai.length} persone sono` : 'sono'} nel mensile di {nomeMese(meseDi(b.data!))}.</p>}
      {gravi.length > 0 && b.stato !== 'annullato' && !scrive && <div className="nota" style={{ marginBottom: '1.25rem' }}><ul style={{ margin: 0 }}>{gravi.map((x) => <li key={x.testo}>{x.testo}</li>)}</ul></div>}
      {completa && <div className="nota" style={{ marginBottom: '1.25rem' }}><b>{l?.errore ?? (spenta ? 'La lettura automatica è spenta: compila il bollettino guardando il foglio.' : 'Mancano dei dati sicuri: controlla e registra.')}</b>{spenta && s.titolare && <Link a="/impostazioni?scheda=lettura">Accendi la lettura automatica</Link>}{l?.errore && <span style={{ display: 'block' }}>Intanto puoi compilarlo tu guardando il foglio.</span>}{(l?.avvisi.length ?? 0) > 0 && <ul>{l!.avvisi.map((a) => <li key={a}>{a}</li>)}</ul>}</div>}
      <div className="due con-foto">
        <div className="pila larga">{scrive && !matchMedia('(min-width: 62rem)').matches && originale}{corpo}{b.stato !== 'in_lettura' && <Momenti b={b} />}</div>
        <aside className="pila larga" aria-label="Informazioni sul bollettino">
          {!(scrive && !matchMedia('(min-width: 62rem)').matches) && originale}
          {!scrive && b.stato !== 'in_lettura' && <PerUfficio b={b} />}
          {(b.stato !== 'in_lettura') && <Storia oggetto="bollettino" id={id} b={b} />}
        </aside>
      </div>
      {note.length > 0 && !scrive && <p className="tenue" style={{ marginTop: '1rem' }}>{note.map((x) => x.testo).join('. ')}.</p>}
      <div className="fila" style={{ marginTop: '2rem' }}>
        {b.modificabile && b.stato !== 'in_lettura' && b.stato !== 'annullato' && !modifica && <Bottone tono="testo" onClick={() => setAnnulla(true)}>Annulla questo bollettino</Bottone>}
        {s.ufficio && (b.stato === 'approvato' || b.stato === 'annullato') && !b.mese_chiuso && <Bottone tono="testo" attesa={attesa} onClick={() => fai('POST', `/bollettini/${id}/riapri`, 'Riaperto')}>Riapri per correggere</Bottone>}
      </div>
      {annulla && <Conferma titolo="Annullare il bollettino?" testo={<p>Le sue ore escono dal mensile. Il foglio e le foto restano conservati tra gli annullati.</p>} azione="Annulla il bollettino" chiudi={() => setAnnulla(false)} fai={async () => { await chiama('POST', `/bollettini/${id}/annulla`); rinfresca(); avvisa('Bollettino annullato'); }} />}
      {email && <FinestraEmail b={b} chiudi={() => setEmail(false)} />}
    </main>
  );
}

/** Quello che serve all'ufficio e non sta sul foglio: pranzi, posizione, cartella, cliente nuovo. */
function PerUfficio({ b }: { b: Bollettino }) {
  const s = useSessione(), { attesa, esegui } = useAzione(), [sposta, setSposta] = useState(false), [nome, setNome] = useState(false), { dati: c } = useDati<{ cartelle: Cartella[] }>(s.archivio ? '/cartelle' : null);
  const percorso = percorsoDi(c?.cartelle ?? [], b.cartella_id), p = b.posizione, pranzi = b.pranzi.map((x) => [x, testoPranzo(x)] as const).filter(([, t]) => t);
  return (
    <section className="pila" style={{ margin: 0, gap: '.75rem' }}><h2>Per l’ufficio</h2>
      <dl className="definizioni">
        <dt>Lavoro</dt><dd>{TIPI_LAVORO[b.tipo_lavoro]}</dd>
        {pranzi.map(([x, t]) => <div key={x.utente_id} style={{ display: 'contents' }}><dt>Pranzo</dt><dd>{b.pranzi.length > 1 && `${s.nome(x.utente_id)}: `}{t}</dd></div>)}
        {p && <><dt>Posizione</dt><dd><a className="fila" style={{ gap: '.35rem', display: 'inline-flex' }} href={`https://map.geo.admin.ch/#/map?lang=it&swisssearch=${p.lat.toFixed(6)},${p.lon.toFixed(6)}`} target="_blank" rel="noreferrer"><MapPin size={16} aria-hidden />{p.via || `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`}</a><small style={{ display: 'block' }}>{quandoOra(p.quando)}, precisa a {p.precisione} m</small></dd></>}
        <dt>Inserito da</dt><dd>{s.nome(b.creato_da)}</dd>
        {b.approvato_da && <><dt>Confermato da</dt><dd>{s.nome(b.approvato_da)}</dd></>}
        {s.archivio && b.stato !== 'annullato' && b.stato !== 'da_completare' && <><dt>Archivio</dt><dd>{percorso.length ? <Link a={`/archivio?cartella=${b.cartella_id}`}>{percorso.map((x) => x.nome).join(' / ')}</Link> : 'Da archiviare'}<small style={{ display: 'block' }}>{b.nome_file}</small></dd></>}
      </dl>
      {s.ufficio && <div className="fila" style={{ marginLeft: '-.6rem' }}>
        {b.stato !== 'annullato' && b.stato !== 'da_completare' && <><Bottone tono="testo" onClick={() => setSposta(true)}><FolderInput size={18} aria-hidden />{percorso.length ? 'Sposta' : 'Metti in una cartella'}</Bottone><Bottone tono="testo" onClick={() => setNome(true)}>Rinomina</Bottone></>}
        {!b.cliente_id && b.cliente_testo && !b.mese_chiuso && <Bottone tono="testo" attesa={attesa} onClick={() => esegui(async () => { await chiama('POST', `/bollettini/${b.id}/cliente`); rinfresca(); }, `${b.cliente_testo} è nei clienti`)}><UserPlus size={18} aria-hidden />Aggiungi ai clienti</Bottone>}</div>}
      {sposta && <FinestraSposta ids={[b.id]} attuale={b.cartella_id} chiudi={() => setSposta(false)} />}
      {nome && <FinestraNome b={b} chiudi={() => setNome(false)} />}
    </section>
  );
}

/** Foto e note di prima e dopo il lavoro. Si aggiungono anche a bollettino già fatto, e senza rete aspettano sul telefono. */
function Momenti({ b }: { b: Bollettino }) {
  const s = useSessione(), coda = useCoda(), altre = b.allegati.filter((a) => a.tipo === 'lavoro' && !a.momento), note = b.annotazioni.filter((n) => !n.momento);
  const inAttesa = coda.filter((x) => (x.tipo === 'foto-bollettino' || x.tipo === 'nota') && x.bollettino_id === b.id).length, puo = !b.mese_chiuso && b.stato !== 'annullato';
  return (
    <div className="pila larga">
      <div className="momenti">{(['prima', 'dopo'] as const).map((m) => <Momento key={m} b={b} momento={m} foto={b.allegati.filter((a) => a.tipo === 'lavoro' && a.momento === m)} puo={puo} />)}</div>
      {(altre.length > 0 || note.length > 0) && <Momento b={b} momento="" foto={altre} puo={false} />}
      {inAttesa > 0 && <p><Etichetta tono="manca">{inAttesa === 1 ? 'Un’aggiunta aspetta' : `${inAttesa} aggiunte aspettano`} la rete</Etichetta></p>}
      {s.ufficio && b.mese_chiuso && <p className="tenue">Il mese è chiuso: foto e note non si aggiungono più.</p>}
    </div>
  );
}
function Momento({ b, momento, foto, puo }: { b: Bollettino; momento: Momento; foto: Allegato[]; puo: boolean }) {
  const s = useSessione(), { attesa, esegui } = useAzione(), [scrivi, setScrivi] = useState(false), [testo, setTesto] = useState(''), [via, setVia] = useState<number | null>(null), titolo = momento ? MOMENTI[momento] : 'Altre foto e note', note = b.annotazioni.filter((n) => n.momento === momento), mia = (u: number | null) => puo && (s.ufficio || u === s.io.id), tocco = matchMedia('(pointer: coarse)').matches;
  const aggiungi = (f: Scatto[]) => void esegui(async () => { const r = await spedisci({ utente: s.io.id, tipo: 'foto-bollettino', titolo: `Foto per ${b.cliente || `il bollettino ${b.numero}`}`, bollettino_id: b.id, momento, foto: f }); avvisa(r ? (f.length > 1 ? 'Foto aggiunte' : 'Foto aggiunta') : 'Foto salva sul telefono: parte appena c’è rete'); });
  return (
    <section className="momento" style={{ margin: 0 }}><h2>{titolo}</h2>
      {(foto.length > 0 || puo) && <div className="miniature">{foto.map((a, i) => <figure key={a.id}><Foto id={a.id} mime={a.mime} nome={`${titolo}, foto ${i + 1}`} />{mia(a.utente_id) && <button type="button" className="icona" aria-label={`Togli la foto ${i + 1}`} onClick={() => setVia(a.id)}><X size={18} /></button>}{a.scattata && <figcaption>{dataBreve(a.scattata.slice(0, 10))}, {a.scattata.slice(11)}</figcaption>}</figure>)}
        {puo && tocco && <AggiungiFoto fotocamera testo="Scatta" scelte={aggiungi} occupato={attesa} />}{puo && <AggiungiFoto testo={tocco ? 'Dalla galleria' : 'Aggiungi foto'} scelte={aggiungi} occupato={attesa} />}</div>}
      {note.map((n) => <div key={n.id} className="annotazione">{n.testo}<small>{s.nome(n.utente_id)}, {quandoOra(n.creato_il)}{mia(n.utente_id) && <button type="button" onClick={() => esegui(async () => { await chiama('DELETE', `/note/${n.id}`); rinfresca(); }, 'Nota tolta')}>Togli</button>}</small></div>)}
      {puo && (scrivi ? <form className="scrivi-nota" onSubmit={async (e) => { e.preventDefault(); if (!testo.trim()) return; if (await esegui(async () => { const r = await spedisci({ utente: s.io.id, tipo: 'nota', titolo: `Nota per ${b.cliente || `il bollettino ${b.numero}`}`, bollettino_id: b.id, momento, testo: testo.trim() }); avvisa(r ? 'Nota aggiunta' : 'Nota salva sul telefono: parte appena c’è rete'); })) { setTesto(''); setScrivi(false); } }}>
        <textarea autoFocus aria-label={`Nota, ${titolo.toLowerCase()}`} value={testo} onChange={(e) => setTesto(e.target.value)} /><div className="fila"><Bottone type="submit" tono="primario" attesa={attesa} disabled={!testo.trim()}>Aggiungi la nota</Bottone><Bottone tono="testo" onClick={() => setScrivi(false)}>Annulla</Bottone></div></form>
        : <div style={{ marginLeft: '-.6rem' }}><Bottone tono="testo" onClick={() => setScrivi(true)}><Plus size={18} aria-hidden />Scrivi una nota</Bottone></div>)}
      {via && <Conferma titolo="Togliere la foto?" testo={<p>Sparisce dal bollettino per tutti.</p>} azione="Togli la foto" chiudi={() => setVia(null)} fai={async () => { await chiama('DELETE', `/allegati/${via}`); rinfresca(); }} />}
    </section>
  );
}

/** Il PDF del bollettino, uguale al cartaceo, mandato al cliente. */
function FinestraEmail({ b, chiudi }: { b: Bollettino; chiudi: () => void }) {
  const s = useSessione(), { attesa, esegui } = useAzione(), { dati, errore } = useDati<{ a: string; oggetto: string; messaggio: string; originale: boolean; attiva: boolean }>(`/bollettini/${b.id}/email`), [m, setM] = useState<{ a: string; oggetto: string; messaggio: string; originale: boolean; foto: boolean } | null>(null);
  useEffect(() => { if (dati && !m) setM({ a: dati.a, oggetto: dati.oggetto, messaggio: dati.messaggio, originale: false, foto: false }); }, [dati]);
  const lavoro = b.allegati.filter((a) => a.tipo === 'lavoro').length;
  if (dati && !dati.attiva) return (
    <Finestra titolo="Invia al cliente" chiudi={chiudi} piede={s.titolare ? <Bottone tono="primario" onClick={() => { chiudi(); vai('/impostazioni?scheda=email'); }}>Collega la casella</Bottone> : undefined}><p>Per mandare i bollettini serve la casella email della ditta. {s.titolare ? 'La colleghi una volta sola nelle Impostazioni.' : 'La collega il titolare nelle Impostazioni.'}</p></Finestra>
  );
  return (
    <Finestra titolo="Invia al cliente" chiudi={chiudi} piede={<><Bottone onClick={chiudi}>Annulla</Bottone><Bottone tono="primario" type="submit" form="email-cliente" attesa={attesa} disabled={!m}><Send size={18} aria-hidden />Invia</Bottone></>}>
      {!m ? <Caricamento errore={errore} /> : <form id="email-cliente" className="pila" onSubmit={async (e) => { e.preventDefault(); if (await esegui(async () => { const r = await spedisci({ utente: s.io.id, tipo: 'email', titolo: `Email a ${m.a}`, bollettino_id: b.id, dati: m }); avvisa(r ? `Inviato a ${m.a}` : 'L’email parte appena c’è rete'); })) chiudi(); }}>
        <Campo nome="A" aiuto="Più indirizzi: separali con una virgola.">{(id) => <input id={id} required value={m.a} autoCapitalize="none" autoComplete="off" inputMode="email" onChange={(e) => setM({ ...m, a: e.target.value })} />}</Campo>
        <Campo nome="Oggetto">{(id) => <input id={id} required value={m.oggetto} onChange={(e) => setM({ ...m, oggetto: e.target.value })} />}</Campo>
        <Campo nome="Messaggio">{(id) => <textarea id={id} rows={7} value={m.messaggio} onChange={(e) => setM({ ...m, messaggio: e.target.value })} />}</Campo>
        <p className="tenue">In allegato va il PDF del bollettino.</p>
        {dati!.originale && <label className="spunta"><input type="checkbox" checked={m.originale} onChange={(e) => setM({ ...m, originale: e.target.checked })} /><span>Aggiungi il foglio originale</span></label>}
        {lavoro > 0 && <label className="spunta"><input type="checkbox" checked={m.foto} onChange={(e) => setM({ ...m, foto: e.target.checked })} /><span>Aggiungi le {lavoro} foto del lavoro</span></label>}
      </form>}
    </Finestra>
  );
}

/** Chi ha fatto che cosa e quando: il tecnico vede gli invii, l'ufficio tutta la storia. */
export function Storia({ oggetto, id, b }: { oggetto: string; id: number; b?: Bollettino }) {
  const s = useSessione(), { dati } = useDati<{ id: number; quando: string; utente_id: number | null; azione: string }[]>(s.ufficio ? `/registro?oggetto=${oggetto}&id=${id}` : null), [tutta, setTutta] = useState(false), invii = b?.invii ?? [];
  // Gli invii hanno la loro riga, con l'indirizzo: quella uguale del registro si salta.
  const righe = [...(dati ?? []).filter((r) => !invii.length || (r.azione !== 'inviato al cliente' && r.azione !== 'email non partita')).map((r) => ({ k: `r${r.id}`, quando: r.quando, chi: r.utente_id, testo: parola(r.azione), errore: '' })), ...invii.map((x) => ({ k: `i${x.id}`, quando: x.quando, chi: x.utente_id as number | null, testo: x.errore ? `email a ${x.destinatario} non partita` : `inviato a ${x.destinatario}`, errore: x.errore }))].sort((x, y) => y.quando.localeCompare(x.quando));
  if (!righe.length) return null;
  return (
    <section className="pila" style={{ margin: 0, gap: '.35rem' }}><h2>Storia</h2>
      <ul className="cronaca">{(tutta ? righe : righe.slice(0, 6)).map((r) => <li key={r.k}><time dateTime={r.quando}>{quandoOra(r.quando)}</time><span>{r.testo.replace(/^./, (c) => c.toUpperCase())}<small style={{ display: 'block' }}>{r.chi ? s.nome(r.chi) : 'Lettura automatica'}{r.errore && <span style={{ color: 'var(--allerta)' }}>. {r.errore}</span>}</small></span></li>)}</ul>
      {righe.length > 6 && !tutta && <div style={{ marginLeft: '-.6rem' }}><Bottone tono="testo" onClick={() => setTutta(true)}>Mostra tutto</Bottone></div>}
    </section>
  );
}
