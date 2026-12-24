import { Check, FileDown, ImagePlus, Pencil, Plus, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { dataBreve, dataLunga, meseDi, nomeMese, ore, giorniDelMese } from '../../../shared/date.ts';
import { TIPI_LAVORO, TIPI_ORA, type Bollettino, type BollettinoRiga, type Intervento, type Oggi } from '../../../shared/tipi.ts';
import { chiama, rinfresca, scarica, useDati, useRotta, vai } from '../api.ts';
import { preparaFoto, spedisci, useCoda } from '../coda.ts';
import { avvisa, Bottone, Caricamento, Conferma, SceltaMese, Stato, Testata, useAzione, useSessione, Vuoto } from '../ui/base.tsx';
import { ModuloBollettino, type DatiBollettino } from '../ui/bollettino-modulo.tsx';
import { Foto, Giornata, Tagliando, TestaElenco, testoPranzo } from '../ui/pezzi.tsx';

type Elenco = { righe: BollettinoRiga[]; totale: number };

export function Bollettini() {
  const s = useSessione(), { query } = useRotta();
  const [stato, setStato] = useState(query.get('stato') ?? ''), [utente, setUtente] = useState(query.get('utente') ?? ''), [cliente, commessa] = [query.get('cliente') ?? '', query.get('commessa') ?? ''];
  const [mese, setMese] = useState(''), [testo, setTesto] = useState(''), [q, setQ] = useState(''), [pagina, setPagina] = useState(1), [scelti, setScelti] = useState<number[]>([]);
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
      <Testata titolo="Bollettini" sotto={dati && `${dati.totale} ${dati.totale === 1 ? 'bollettino' : 'bollettini'}${cliente || commessa ? ' collegati' : ''}`}><Bottone tono={s.ufficio ? 'primario' : 'secondario'} onClick={() => vai('/bollettini/nuovo')}><Plus size={18} aria-hidden />{s.ufficio ? 'Bollettino' : 'Compila'}</Bottone></Testata>
      <div className="fila" style={{ marginBottom: '1rem' }}>
        <input className="semplice" style={{ flex: '1 1 12rem' }} type="search" placeholder="Cerca cliente, lavoro o numero" aria-label="Cerca" value={testo} onChange={(e) => setTesto(e.target.value)} />
        <select className="semplice" style={{ flex: '0 1 11rem' }} aria-label="Stato" value={stato} onChange={(e) => filtra(() => setStato(e.target.value))}><option value="">Tutti gli stati</option><option value="da_completare">Da completare</option><option value="registrato">{s.ufficio ? 'Da confermare' : 'Nel mensile'}</option><option value="approvato">Confermati</option><option value="annullato">Annullati</option></select>
        {s.ufficio && <select className="semplice" style={{ flex: '0 1 12rem' }} aria-label="Persona" value={utente} onChange={(e) => filtra(() => setUtente(e.target.value))}><option value="">Tutte le persone</option>{s.operai.map((c) => <option key={c.id} value={c.id}>{s.nome(c.id)}</option>)}</select>}
        {mese ? <><SceltaMese mese={mese} massimo={meseDi(s.oggi)} cambia={(m) => filtra(() => setMese(m))} /><Bottone tono="testo" onClick={() => filtra(() => setMese(''))}>Tutti i mesi</Bottone></> : <Bottone onClick={() => filtra(() => setMese(meseDi(s.oggi)))}>Solo un mese</Bottone>}
      </div>
      {approvabili.length > 0 && (
        <div className="fila" style={{ marginBottom: '.6rem', justifyContent: 'space-between' }}>
          <span className="tenue">{scelti.length ? `${scelti.length} selezionati` : 'Seleziona i bollettini da confermare'}</span>
          <span className="fila">{puliti.length > 0 && <Bottone tono="testo" onClick={() => setScelti(scelti.length ? [] : puliti.map((b) => b.id))}>{scelti.length ? 'Togli la selezione' : `Seleziona i ${puliti.length} senza avvisi`}</Bottone>}
            <Bottone tono={scelti.length ? 'primario' : 'secondario'} disabled={!scelti.length} attesa={attesa} onClick={() => esegui(async () => { const r = await chiama<{ approvati: number }>('POST', '/bollettini/approva', { ids: scelti }); avvisa(`${r.approvati} confermati`); setScelti([]); rinfresca(); })}><Check size={18} aria-hidden />Conferma</Bottone></span>
        </div>
      )}
      {!dati ? <Caricamento errore={errore} /> : dati.righe.length === 0 ? <Vuoto>{q || stato || mese || utente ? 'Nessun bollettino con questi filtri.' : 'Ancora nessun bollettino. Fotografane uno per iniziare.'}</Vuoto> : (
        <div className="lista"><TestaElenco spunte={approvabili.length > 0} />{dati.righe.map((b) => (s.ufficio && approvabili.length ? (
          <div key={b.id} className="con-spunta"><input type="checkbox" disabled={b.stato !== 'registrato'} aria-label={`Seleziona il bollettino ${b.numero}`} checked={scelti.includes(b.id)} onChange={(e) => setScelti(e.target.checked ? [...scelti, b.id] : scelti.filter((x) => x !== b.id))} /><Tagliando b={b} conPersone /></div>
        ) : <Tagliando key={b.id} b={b} conPersone={s.ufficio} />))}</div>
      )}
      {dati && dati.totale > 40 && <div className="fila" style={{ justifyContent: 'center', marginTop: '1rem' }}><Bottone disabled={pagina === 1} onClick={() => setPagina(pagina - 1)}>Più recenti</Bottone><span className="num">{pagina} di {Math.ceil(dati.totale / 40)}</span><Bottone disabled={pagina * 40 >= dati.totale} onClick={() => setPagina(pagina + 1)}>Più vecchi</Bottone></div>}
    </main>
  );
}

export function NuovoBollettino() {
  const s = useSessione(), { query } = useRotta(), idIntervento = query.get('intervento');
  // Il tecnico parte dagli appuntamenti che ha già sul telefono: così compila anche senza rete.
  const { dati: interventi } = useDati<Intervento[]>(idIntervento && s.ufficio ? `/interventi?dal=${query.get('data')}&al=${query.get('data')}` : null), { dati: oggi } = useDati<Oggi>(idIntervento && !s.ufficio ? '/oggi' : null), coda = useCoda();
  const elenco = interventi ?? oggi?.interventi, trovato = elenco?.find((x) => x.id === +idIntervento!), cambio = coda.find((x) => x.tipo === 'cambio' && x.intervento_id === trovato?.id);
  const i = trovato && cambio?.tipo === 'cambio' ? { ...trovato, ...cambio.dati, cliente: cambio.titolo.replace('Destinazione: ', '') } : trovato;
  if (idIntervento && !elenco) return <main className="stretta"><Caricamento /></main>;
  const chi = i?.tecnici.length ? i.tecnici : [+(query.get('utente') ?? 0) || (s.io.in_mensile ? s.io.id : s.operai[0]?.id ?? s.io.id)];
  const iniziale: DatiBollettino = {
    data: i ? (i.data > s.oggi ? s.oggi : i.data) : query.get('data') ?? s.oggi, numero_cartaceo: '', cliente_id: i?.cliente_id ?? null, cliente_testo: i?.cliente_id ? '' : i?.cliente ?? '', indirizzo: i?.indirizzo ?? '', commessa_id: i?.commessa_id ?? null, impianto_id: i?.impianto_id ?? null, intervento_id: i?.id ?? null,
    tipo_lavoro: i?.tipo_lavoro ?? 'riparazione', descrizione: i?.descrizione ?? '', note: '', pranzi: [], firmatario: '', materiali: [], voci: chi.map((utente_id) => ({ utente_id, tipo: 'lavoro' as const, inizio: null, fine: null, pausa_min: 0, minuti: 0 })),
  };
  return (
    <main className="stretta">
      <Testata titolo="Nuovo bollettino" sotto={i ? `Appuntamento: ${i.cliente || i.indirizzo}` : 'Compilato qui, senza il foglio di carta'} />
      <ModuloBollettino iniziale={iniziale} nomeCliente={i?.cliente} dataMassima={s.oggi} azione="Registra le ore" digitale salva={async (d, foto, cliente) => {
        const { data } = d as DatiBollettino;
        const r = await spedisci({ utente: s.io.id, tipo: 'bollettino', titolo: `Bollettino ${[cliente, data && `del ${dataBreve(data)}`].filter(Boolean).join(' ')}`, dati: { ...d, origine: s.ufficio ? 'manuale' : 'digitale' }, foto: await Promise.all(foto.map(preparaFoto)) });
        if (r) { avvisa('Ore registrate nel mensile'); vai(`/bollettini/${r.id}`, true); } else { avvisa('Bollettino salvo sul telefono: parte da solo appena l’ufficio risponde.'); vai('/', true); }
      }} />
    </main>
  );
}

export function DettaglioBollettino({ id }: { id: number }) {
  const correggi = useRotta().query.get('correggi') === '1';
  const s = useSessione(), { attesa, esegui } = useAzione();
  const [leggendo, setLeggendo] = useState(true), [modifica, setModifica] = useState(correggi), [annulla, setAnnulla] = useState(false);
  const { dati: b, errore } = useDati<Bollettino>(`/bollettini/${id}`, leggendo ? 2 : 30);
  useEffect(() => { setModifica(correggi); setAnnulla(false); }, [id]);
  useEffect(() => {
    if (!b) return;
    const ora = b.stato === 'in_lettura';
    if (leggendo && !ora) rinfresca();
    if (ora !== leggendo) setLeggendo(ora);
  }, [b?.stato]);
  if (!b) return <main className="stretta"><Caricamento errore={errore} /></main>;

  const foto = b.allegati.filter((a) => a.tipo !== 'firma'), firma = b.allegati.find((a) => a.tipo === 'firma'), completa = b.stato === 'da_completare' && b.modificabile;
  const fai = (metodo: string, url: string, fatto: string) => esegui(async () => { await chiama(metodo, url); rinfresca(); }, fatto);
  const prossimo = async () => { const r = await chiama<Elenco>('GET', '/bollettini?stato=da_controllare&perPagina=2'); const n = r.righe.find((x) => x.id !== b.id); if (n) vai(`/bollettini/${n.id}`, true); else { avvisa('Tutto confermato'); vai('/conferme', true); } };
  const aggiungi = async (f: FileList | null) => { if (!f?.length) return; await esegui(async () => { const d = new FormData(); for (const x of f) d.append('foto', await preparaFoto(x), 'foto.jpg'); await chiama('POST', `/bollettini/${id}/foto`, d); rinfresca(); }, 'Foto aggiunta'); };

  const colonnaFoto = (
    <div className="pila">
      {foto[0] ? <Foto id={foto[0].id} nome="Foto del bollettino" inLettura={b.stato === 'in_lettura'} /> : b.origine === 'digitale' && <p className="tenue">Compilato nell’app, senza foto.</p>}
      {foto.length > 1 && <div className="miniature">{foto.slice(1).map((a, i) => <Foto key={a.id} id={a.id} nome={`Foto ${i + 2}`} />)}</div>}
      {b.modificabile && b.stato !== 'in_lettura' && <div className="fila"><label className="bottone testo"><ImagePlus size={18} aria-hidden />Aggiungi una foto del lavoro<input type="file" accept="image/*" multiple className="solo-lettori" onChange={(e) => { void aggiungi(e.target.files); e.target.value = ''; }} /></label>
        {completa && b.origine === 'foto' && s.letturaAttiva && <Bottone tono="testo" attesa={attesa} onClick={() => { setLeggendo(true); void fai('POST', `/bollettini/${id}/rileggi`, 'Rileggo la foto'); }}><RotateCcw size={18} aria-hidden />Rileggi la foto</Bottone>}</div>}
    </div>
  );

  let corpo;
  if (b.stato === 'in_lettura') corpo = <div className="foglio pila" role="status"><h2>Sto leggendo il bollettino</h2><p>Di solito bastano pochi secondi. Puoi già fotografarne un altro: questo va avanti da solo.</p></div>;
  else if (completa || modifica) corpo = (
    <div className="pila" style={{ gap: '1.25rem' }}>
      {completa && <div className="nota"><b>{b.lettura?.errore ?? 'Mancano dei dati sicuri: controlla e registra.'}</b>{(b.lettura?.avvisi.length ?? 0) > 0 && <ul>{b.lettura!.avvisi.map((a) => <li key={a}>{a}</li>)}</ul>}</div>}
      <ModuloBollettino key={`${b.id}-${b.stato}`} iniziale={b} incerti={completa ? b.lettura?.incerti ?? [] : []} dataMassima={s.oggi} azione={completa ? 'Registra le ore' : 'Salva le correzioni'} chiudi={modifica ? () => setModifica(false) : undefined}
        salva={async (d) => { await chiama('PUT', `/bollettini/${id}`, d); setModifica(false); rinfresca(); avvisa(completa ? 'Ore registrate nel mensile' : 'Correzioni salvate'); if (correggi) vai('/conferme', true); }} />
    </div>
  );
  else corpo = <Riassunto b={b} firma={firma?.id} />;

  const gravi = b.segnalazioni.filter((x) => x.livello !== 'info'), note = b.segnalazioni.filter((x) => x.livello === 'info');
  return (
    <main className={s.ufficio ? '' : 'stretta'}>
      <Testata titolo={b.cliente || (b.stato === 'in_lettura' ? 'Bollettino in arrivo' : 'Cliente da indicare')} sotto={<span className="fila"><span className="seriale">N. {b.numero}</span>{b.numero_cartaceo && <span>foglio {b.numero_cartaceo}</span>}{b.data && <span>{dataLunga(b.data)}</span>}<Stato s={b.stato} /></span>}>
        {!completa && !modifica && b.stato !== 'in_lettura' && <>
          {b.data && b.voci.length > 0 && <Bottone attesa={attesa} onClick={() => esegui(() => scarica(`/bollettini/${id}/pdf`, `Bollettino ${b.numero.replace('/', '-')}.pdf`))}><FileDown size={18} aria-hidden />PDF</Bottone>}
          {b.modificabile && <Bottone onClick={() => setModifica(true)}><Pencil size={18} aria-hidden />Correggi</Bottone>}
          {s.ufficio && b.stato === 'registrato' && <Bottone tono="primario" attesa={attesa} onClick={() => esegui(async () => { await chiama('POST', '/bollettini/approva', { ids: [id] }); rinfresca(); await prossimo(); })}><Check size={18} aria-hidden />Conferma e vai al prossimo</Bottone>}
        </>}
      </Testata>
      {b.stato === 'registrato' && b.origine === 'foto' && !modifica && <p className="nota blu" style={{ marginBottom: '1rem' }}><b>{ore(b.minuti)}</b> {b.operai.length > 1 ? `per ${b.operai.length} persone sono` : 'sono'} nel mensile di {nomeMese(meseDi(b.data!))}.</p>}
      {gravi.length > 0 && b.stato !== 'annullato' && !modifica && !completa && <div className="nota" style={{ marginBottom: '1rem' }}><ul style={{ margin: 0 }}>{gravi.map((x) => <li key={x.testo}>{x.testo}</li>)}</ul></div>}
      {(foto.length > 0 || b.origine === 'digitale') ? <div className="due con-foto">{s.ufficio || b.stato === 'in_lettura' || completa ? <>{colonnaFoto}{corpo}</> : <>{corpo}{colonnaFoto}</>}</div> : corpo}
      {note.length > 0 && !modifica && <p className="tenue" style={{ marginTop: '1rem' }}>{note.map((x) => x.testo).join(' ')}</p>}
      <div className="fila" style={{ marginTop: '2rem' }}>
        {b.modificabile && b.stato !== 'in_lettura' && b.stato !== 'annullato' && !modifica && <Bottone tono="testo" onClick={() => setAnnulla(true)}>Annulla questo bollettino</Bottone>}
        {s.ufficio && (b.stato === 'approvato' || b.stato === 'annullato') && !b.mese_chiuso && <Bottone tono="testo" attesa={attesa} onClick={() => fai('POST', `/bollettini/${id}/riapri`, 'Riaperto')}>Riapri per correggere</Bottone>}
      </div>
      {s.ufficio && <Storia oggetto="bollettino" id={id} />}
      {annulla && <Conferma titolo="Annullare il bollettino?" testo={<p>Le sue ore escono dal mensile. La foto resta conservata tra gli annullati.</p>} azione="Annulla il bollettino" chiudi={() => setAnnulla(false)} fai={async () => { await chiama('POST', `/bollettini/${id}/annulla`); rinfresca(); avvisa('Bollettino annullato'); }} />}
    </main>
  );
}

function Riassunto({ b, firma }: { b: Bollettino; firma?: number }) {
  const s = useSessione(), gruppi = [...Map.groupBy(b.voci, (v) => v.utente_id)];
  return (
    <div className="foglio pila" style={{ gap: '1.1rem' }}>
      {gruppi.map(([u, voci]) => { const pranzo = testoPranzo(b.pranzi.find((p) => p.utente_id === u)); return (
        <div key={u} className="pila" style={{ gap: '.35rem' }}>
          <div className="titolo-riga" style={{ margin: 0 }}><b>{s.nome(u)}</b><b className="num">{ore(voci.reduce((t, v) => t + v.minuti, 0))}</b></div>
          {voci.some((v) => v.inizio) && <Giornata voci={voci} sottile />}
          <small className="num">{voci.map((v) => `${v.inizio ? `${v.inizio}–${v.fine}` : ore(v.minuti)}${v.pausa_min ? ` meno ${v.pausa_min} min` : ''}${v.tipo === 'lavoro' ? '' : ` ${TIPI_ORA[v.tipo].toLowerCase()}`}`).join(', ')}</small>{pranzo && <small>{pranzo}</small>}
        </div>
      ); })}
      <dl className="definizioni">
        <dt>Lavoro</dt><dd>{TIPI_LAVORO[b.tipo_lavoro]}{b.descrizione && `\n${b.descrizione}`}</dd>
        {b.indirizzo && <><dt>Destinazione</dt><dd><a href={`https://map.search.ch/${encodeURIComponent(b.indirizzo)}`} target="_blank" rel="noreferrer">{b.indirizzo}</a></dd></>}
        {b.materiali.length > 0 && <><dt>Materiale</dt><dd>{b.materiali.map((m) => `${String(m.quantita)} ${m.um} ${m.descrizione}`).join('\n')}</dd></>}
        {b.note && <><dt>Note</dt><dd>{b.note}</dd></>}
        <dt>Inserito da</dt><dd>{s.nome(b.creato_da)}</dd>
        {b.approvato_da && <><dt>Confermato da</dt><dd>{s.nome(b.approvato_da)}</dd></>}
        {b.firmatario && <><dt>Firma</dt><dd>{b.firmatario}</dd></>}
      </dl>
      {firma && <div style={{ maxWidth: '16rem' }}><Foto id={firma} nome="Firma del cliente" /></div>}
    </div>
  );
}

export function Storia({ oggetto, id }: { oggetto: string; id: number }) {
  const s = useSessione(), [aperta, setAperta] = useState(false);
  const { dati } = useDati<{ id: number; quando: string; utente_id: number | null; azione: string }[]>(aperta ? `/registro?oggetto=${oggetto}&id=${id}` : null);
  return (
    <details style={{ marginTop: '1rem' }} onToggle={(e) => setAperta(e.currentTarget.open)}><summary style={{ cursor: 'pointer', minHeight: 32 }}>Storia delle modifiche</summary>
      {dati && <ul>{dati.map((r) => <li key={r.id}>{new Date(r.quando).toLocaleString('it-CH', { dateStyle: 'short', timeStyle: 'short' })}, {r.utente_id ? s.nome(r.utente_id) : 'lettura automatica'}: {r.azione}</li>)}</ul>}
    </details>
  );
}
