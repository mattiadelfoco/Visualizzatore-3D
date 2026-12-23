import { FileDown, FileSpreadsheet, Lock, LockOpen, Plus } from 'lucide-react';
import { useState } from 'react';
import { aggiungiGiorni, dataBreve, dataLunga, dataMedia, giornoSettimana, GIORNI_BREVI, lunediDi, meseDi, nomeMese, ore, oreDecimali, settimanaIso } from '../../../shared/date.ts';
import { FESTE, festa, festaPagata } from '../../../shared/festivita.ts';
import { LUOGHI_PRANZO, TIPI_ASSENZA, TIPI_LAVORO, type Assenza, type Cliente, type Commessa, type Cruscotto, type Intervento, type LuogoPranzo, type Mensile as DatiMensile, type Picchetto, type Riga, type Totali } from '../../../shared/tipi.ts';
import { chiama, rinfresca, scarica, useDati, useRotta, vai } from '../api.ts';
import { Bottone, Caricamento, Conferma, Etichetta, Link, Pallino, SceltaMese, Testata, useAzione, useSessione, Vuoto } from '../ui/base.tsx';
import { Modulo, type CampoModulo } from '../ui/modulo.tsx';
import { Giornata } from '../ui/pezzi.tsx';
import { FinestraGiorno, MeseDi } from './comuni.tsx';

// ---- oggi in azienda ----

export function PaginaCruscotto() {
  const s = useSessione(), { dati: d, errore } = useDati<Cruscotto>('/cruscotto', 20);
  if (!d) return <main><Caricamento errore={errore} /></main>;
  const compito = (n: number, uno: string, molti: string, a: string, tono = '') => n > 0 && <Link a={a} className={`compito ${tono}`}><b>{n}</b><span>{n === 1 ? uno : molti}</span></Link>;
  const nulla = !d.daCompletare && !d.daApprovare && !d.richiesteAssenza && !d.mancanti.length;
  const mancanti = [...Map.groupBy(d.mancanti, (m) => m.utente_id)], oltre = d.settimane.filter((w) => w.contatoreB > 0);
  return (
    <main>
      <Testata titolo={dataLunga(d.oggi).replace(/^./, (c) => c.toUpperCase())} sotto={s.azienda}><Bottone tono="primario" onClick={() => vai('/bollettini/nuovo')}><Plus size={18} aria-hidden />Bollettino</Bottone></Testata>
      {!s.letturaAttiva && <p className="nota" style={{ marginBottom: '1rem' }}>La lettura automatica delle foto è spenta: i bollettini arrivano, ma le ore vanno scritte a mano. {s.titolare ? <Link a="/impostazioni">Attivala nelle impostazioni</Link> : 'La può attivare il titolare nelle impostazioni.'}</p>}
      <div className="compiti">
        {compito(d.daCompletare, 'bollettino da completare', 'bollettini da completare', '/bollettini?stato=da_completare', 'giallo')}
        {compito(d.daApprovare, 'bollettino da approvare', 'bollettini da approvare', '/bollettini?stato=registrato')}
        {compito(d.richiesteAssenza, 'assenza da decidere', 'assenze da decidere', '/assenze')}
        {compito(d.mancanti.length, 'giornata senza ore', 'giornate senza ore', '#mancanti', 'rosa')}
        {nulla && <p className="tenue">Niente in sospeso: bollettini approvati e giornate complete.</p>}
      </div>
      <h2 style={{ marginBottom: '.6rem' }}>Chi sta lavorando</h2>
      {d.persone.length === 0 ? <Vuoto azione={<Bottone tono="primario" onClick={() => vai('/personale')}>Aggiungi il personale</Bottone>}>Non c’è ancora nessuno nel mensile.</Vuoto> : (
        <div className="lavagna">{d.persone.map((p) => (
          <div key={p.utente.id}>
            <Link a={`/mensile?utente=${p.utente.id}`} className="persona"><Pallino u={p.utente} />{s.nome(p.utente.id)}</Link>
            <Giornata voci={p.voci} sottile tacche={false} />
            <span className="stato">{p.assenza ? <Etichetta tono="verde">{TIPI_ASSENZA[p.assenza].nome}</Etichetta> : <>{p.picchetto && <Etichetta tono="blu">Picchetto</Etichetta>} <b className="num">{p.minuti ? ore(p.minuti) : p.inAttesa ? 'da completare' : p.previsti ? 'niente ancora' : 'libero'}</b></>}</span>
          </div>
        ))}</div>
      )}
      <div className="due">
        <section id="mancanti"><h2>Giornate senza ore</h2>{mancanti.length === 0 ? <Vuoto>Nelle ultime due settimane ci sono tutte.</Vuoto> : <div className="lista">{mancanti.map(([u, gg]) => <Link key={u} a={`/mensile?utente=${u}`}><b>{s.nome(u)}</b><span style={{ textAlign: 'right' }}>{gg.map((g) => dataMedia(g.data)).join(', ')}</span></Link>)}</div>}</section>
        <section><h2>In scadenza</h2>{d.manutenzioni.length + d.scadenze.length + oltre.length === 0 ? <Vuoto>Niente nei prossimi giorni.</Vuoto> : <div className="lista">
          {oltre.map((w) => <Link key={`w${w.utente_id}`} a={`/mensile?utente=${w.utente_id}`}><span>{s.nome(w.utente_id)} ha superato le 45 ore questa settimana</span><b className="num">{ore(w.lavorati)}</b></Link>)}
          {d.manutenzioni.slice(0, 8).map((i) => <Link key={`i${i.id}`} a={`/clienti?id=${i.cliente_id}`}><span>Manutenzione {i.tipo.toLowerCase()}<small style={{ display: 'block' }}>{i.cliente}</small></span><Scade data={i.prossima_manutenzione!} oggi={d.oggi} /></Link>)}
          {d.scadenze.slice(0, 8).map((x) => <Link key={`s${x.id}`} a="/mezzi"><span>{x.tipo}<small style={{ display: 'block' }}>{[x.utente_id && s.nome(x.utente_id), x.targa, x.descrizione].filter(Boolean).join(', ')}</small></span><Scade data={x.scade_il} oggi={d.oggi} /></Link>)}
        </div>}</section>
      </div>
    </main>
  );
}
export const Scade = ({ data, oggi }: { data: string; oggi: string }) => <span className={`etichetta ${data < oggi ? 'rosa' : 'neutro'} num`}>{data < oggi ? 'scaduta il ' : ''}{dataBreve(data)}</span>;

// ---- mensile ----

const casella = (g: Riga, oggi: string): { testo: string; classe: string; titolo: string } => {
  const passato = g.data < oggi, assenza = g.assenze[0];
  if (g.inAttesa) return { testo: g.lavorati ? oreDecimali(g.lavorati) : '?', classe: 'attesa', titolo: 'bollettino da completare' };
  if (g.lavorati) return { testo: oreDecimali(g.lavorati), classe: g.scoperti >= 60 && passato ? 'manca' : '', titolo: assenza ? `e ${TIPI_ASSENZA[assenza.tipo].nome.toLowerCase()}` : 'ore lavorate' };
  if (assenza) return { testo: TIPI_ASSENZA[assenza.tipo].codice, classe: 'assente', titolo: TIPI_ASSENZA[assenza.tipo].nome };
  if (g.festivita) return { testo: 'FP', classe: 'pausa', titolo: g.festa! };
  if (g.scoperti && passato) return { testo: '0', classe: 'manca', titolo: 'mancano le ore' };
  return { testo: '', classe: g.previsti ? '' : 'pausa', titolo: g.festa ?? '' };
};

export function PaginaMensile() {
  const s = useSessione(), { query } = useRotta(), utente = +(query.get('utente') ?? 0) || null;
  const [mese, setMese] = useState(query.get('mese') ?? meseDi(s.oggi)), [aperto, setAperto] = useState<{ utente: number; data: string } | null>(null), [chiude, setChiude] = useState(false), { attesa, esegui } = useAzione();
  const { dati: m, errore } = useDati<DatiMensile>(`/mensile?mese=${mese}${utente ? `&utente=${utente}` : ''}`, 60);
  const cambia = (x: string) => { setMese(x); };
  const q = `mese=${mese}${utente ? `&utente=${utente}` : ''}`, uno = utente ? m?.utenti[0] : undefined;
  const riga = aperto && m?.utenti.find((u) => u.utente.id === aperto.utente)?.giorni.find((g) => g.data === aperto.data);
  const attesaBoll = m?.utenti.reduce((t, u) => t + u.giorni.reduce((a, g) => a + g.inAttesa, 0), 0) ?? 0;
  const giorni = m?.utenti[0]?.giorni ?? [], avvisi = m?.utenti.flatMap((u) => u.segnalazioni.map((x) => ({ ...x, u: u.utente.id }))) ?? [];
  return (
    <main style={{ maxWidth: 'none' }}>
      <Testata titolo={utente ? s.nome(utente) : 'Mensile'} sotto={utente ? <Link a="/mensile">Torna a tutte le persone</Link> : 'Tocca una casella per vedere o correggere la giornata'}>
        <SceltaMese mese={mese} cambia={cambia} />
        <Bottone attesa={attesa} onClick={() => esegui(() => scarica(`/mensile/excel?${q}`, `Ore ${mese}.xlsx`))}><FileSpreadsheet size={18} aria-hidden />Excel</Bottone>
        <Bottone attesa={attesa} onClick={() => esegui(() => scarica(`/mensile/pdf?${q}`, `Ore ${mese}.pdf`))}><FileDown size={18} aria-hidden />PDF</Bottone>
        {m && !utente && (m.chiuso ? s.titolare && <Bottone attesa={attesa} onClick={() => esegui(async () => { await chiama('POST', '/mensile/riapri', { mese }); rinfresca(); }, 'Mese riaperto')}><LockOpen size={18} aria-hidden />Riapri</Bottone> : mese < meseDi(s.oggi) && <Bottone tono="primario" onClick={() => setChiude(true)}><Lock size={18} aria-hidden />Chiudi il mese</Bottone>)}
      </Testata>
      {m?.chiuso && <p className="nota blu" style={{ marginBottom: '1rem' }}>Mese chiuso da {m.chiuso.da} il {dataBreve(m.chiuso.il.slice(0, 10))}. I numeri non cambiano più.</p>}
      {!m ? <Caricamento errore={errore} /> : utente ? (uno ? <div style={{ maxWidth: '46rem' }}><MeseDi m={uno} chiuso={!!m.chiuso} /></div> : <Vuoto>Nessun dato per questo mese.</Vuoto>) : m.utenti.length === 0 ? <Vuoto>Nessuna persona nel mensile.</Vuoto> : <>
        <div className="scorri"><table className="mensile">
          <thead><tr><th className="chi">Persona</th>{giorni.map((g) => <th key={g.data} className={`${giornoSettimana(g.data) > 4 || g.festaPagata ? 'pausa' : ''} ${g.data === s.oggi ? 'oggi' : ''}`} title={g.festa ?? undefined}>{GIORNI_BREVI[giornoSettimana(g.data)]}<br />{+g.data.slice(8)}</th>)}<th className="tot">Ore</th></tr></thead>
          <tbody>{m.utenti.map((u) => (
            <tr key={u.utente.id}>
              <th className="chi" scope="row"><Link a={`/mensile?utente=${u.utente.id}`}>{s.nome(u.utente.id)}</Link>{u.confermato_il && <small style={{ display: 'block', color: 'var(--verde)' }}>confermato</small>}</th>
              {u.giorni.map((g) => { const c = casella(g, s.oggi); return <td key={g.data} className={`${c.classe} ${g.data === s.oggi ? 'oggi' : ''}`}><button type="button" title={c.titolo} aria-label={`${s.nome(u.utente.id)}, ${dataLunga(g.data)}: ${c.testo || 'vuoto'} ${c.titolo}`} onClick={() => setAperto({ utente: u.utente.id, data: g.data })}>{c.testo}</button></td>; })}
              <td className="tot">{oreDecimali(u.totali.lavorati)}</td>
            </tr>
          ))}</tbody>
        </table></div>
        <p className="legenda"><span><i style={{ background: 'var(--rosa)' }} />mancano ore</span><span><i style={{ background: 'var(--giallo)' }} />bollettino da completare</span><span><i style={{ background: 'light-dark(#dcecea, #21403f)' }} />assenza</span><span>FP: festa pagata</span></p>
        <TotaliMese m={m} />
        {avvisi.length > 0 && <section style={{ maxWidth: '60rem' }}><h2>Da controllare prima di chiudere</h2><div className="lista">{avvisi.slice(0, 60).map((a, i) => <button key={i} type="button" onClick={() => (a.data ? setAperto({ utente: a.u, data: a.data }) : vai(`/mensile?utente=${a.u}`))}><span>{a.testo}</span><span className="tenue" style={{ textAlign: 'right' }}>{s.nome(a.u)}{a.data && `, ${dataMedia(a.data)}`}</span></button>)}</div></section>}
      </>}
      {aperto && riga && <FinestraGiorno utente={aperto.utente} riga={riga} chiuso={!!m!.chiuso} chiudi={() => setAperto(null)} />}
      {chiude && <Conferma titolo={`Chiudere ${nomeMese(mese)}?`} azione="Chiudi il mese" chiudi={() => setChiude(false)} fai={async () => { await chiama('POST', '/mensile/chiudi', { mese }); rinfresca(); }}
        testo={<div className="pila"><p>Le ore vengono fissate e nessuno può più cambiarle. Solo il titolare può riaprire il mese.</p>{attesaBoll > 0 && <p className="nota rosa">{attesaBoll === 1 ? 'C’è ancora un bollettino' : `Ci sono ancora ${attesaBoll} bollettini`} da completare.</p>}{m!.utenti.some((u) => u.totali.mancanti > 0) && <p className="nota">Ad alcune persone mancano ore: {m!.utenti.filter((u) => u.totali.mancanti > 0).map((u) => `${s.nome(u.utente.id)} (${ore(u.totali.mancanti)})`).join(', ')}.</p>}</div>} />}
    </main>
  );
}

function TotaliMese({ m }: { m: DatiMensile }) {
  const s = useSessione(), n = (x: number) => (x ? oreDecimali(x) : '');
  const colonne: [string, (t: Totali) => string | number][] = [
    ['Giorni', (t) => t.giorniLavorati], ['Ore lavorate', (t) => n(t.lavorati)], ['Feste e assenze pagate', (t) => n(t.accreditati)], ['Contatore A', (t) => n(t.contatoreA)], [`Contatore B, +${s.supplementi.contatoreB}%`, (t) => n(t.contatoreB)],
    [`Sera, +${s.supplementi.serale}%`, (t) => n(t.serali)], [`Notte, +${s.supplementi.notturno}%`, (t) => n(t.notturni)], [`Festive, +${s.supplementi.festivo}%`, (t) => n(t.festivi)], ['Ore mancanti', (t) => n(t.mancanti)],
    ...(Object.keys(LUOGHI_PRANZO) as LuogoPranzo[]).map((l): [string, (t: Totali) => number | string] => [`Pranzi ${LUOGHI_PRANZO[l].toLowerCase()}`, (t) => t.pranzi[l] || '']), ['Giorni di picchetto', (t) => t.giorniPicchetto || ''],
  ];
  return (
    <section><h2>Totali del mese</h2><div className="scorri"><table className="totali"><thead><tr><th>Persona</th>{colonne.map(([c]) => <th key={c} className="n">{c}</th>)}</tr></thead>
      <tbody>{m.utenti.map((u) => <tr key={u.utente.id}><th scope="row">{s.nome(u.utente.id)}</th>{colonne.map(([c, f]) => <td key={c} className="n">{f(u.totali)}</td>)}</tr>)}</tbody></table></div>
      <p className="tenue" style={{ marginTop: '.6rem' }}>Contatore A: dalla 41a alla 45a ora della settimana, da recuperare. Contatore B: oltre la 45a, da pagare con il supplemento. Una settimana conta nel mese in cui finisce.</p></section>
  );
}

// ---- piano della settimana ----

export function PaginaPiano() {
  const s = useSessione(), [lun, setLun] = useState(lunediDi(s.oggi)), dom = aggiungiGiorni(lun, 6), giorni = Array.from({ length: 7 }, (_, i) => aggiungiGiorni(lun, i));
  const { dati: interventi, errore } = useDati<Intervento[]>(`/interventi?dal=${lun}&al=${dom}`, 30), { dati: assenze = [] } = useDati<Assenza[]>(`/assenze?dal=${lun}&al=${dom}`), { dati: picchetti = [] } = useDati<Picchetto[]>(`/picchetto?dal=${lun}&al=${dom}`);
  const { dati: clienti = [] } = useDati<Cliente[]>('/clienti'), { dati: commesse = [] } = useDati<Commessa[]>('/commesse');
  const [modulo, setModulo] = useState<Partial<Intervento> | null>(null), [picchetto, setPicchetto] = useState<Partial<Picchetto> | null>(null), [sopra, setSopra] = useState(''), { esegui } = useAzione();
  const sposta = (id: number, data: string, a: number | null, da: number | null) => {
    const i = interventi?.find((x) => x.id === id);
    if (!i) return;
    const tecnici = a === da ? i.tecnici : [...new Set([...i.tecnici.filter((t) => t !== da), ...(a ? [a] : [])])];
    void esegui(async () => { await chiama('PUT', `/interventi/${id}`, { ...i, cliente_testo: i.cliente_testo ?? '', data, tecnici }); rinfresca(); }, 'Spostato');
  };
  const cella = (u: number | null, data: string) => {
    const k = `${u}-${data}`, qui = (interventi ?? []).filter((i) => i.data === data && (u ? i.tecnici.includes(u) : i.tecnici.length === 0)), ass = u && assenze.find((a) => a.utente_id === u && a.stato !== 'rifiutata' && a.dal <= data && a.al >= data), pic = u && picchetti.find((p) => p.utente_id === u && p.dal <= data && p.al >= data);
    return (
      <td key={k} className={`${data === s.oggi ? 'oggi' : giornoSettimana(data) > 4 || festaPagata(data, s.orario.festePagate) ? 'pausa' : ''} ${sopra === k ? 'sopra' : ''}`} onDragOver={(e) => { e.preventDefault(); if (sopra !== k) setSopra(k); }} onDragLeave={() => setSopra('')} onDrop={(e) => { e.preventDefault(); setSopra(''); const [id, da] = e.dataTransfer.getData('text/plain').split(':'); sposta(+id, data, u, +da || null); }}>
        {ass && <span className={`etichetta ${ass.stato === 'richiesta' ? 'giallo' : 'verde'}`} style={{ marginBottom: '.3rem' }}>{TIPI_ASSENZA[ass.tipo].nome.replace(/ \(.*/, '')}{ass.stato === 'richiesta' && '?'}</span>}
        {pic && <button type="button" className="etichetta blu" style={{ marginBottom: '.3rem' }} onClick={() => setPicchetto(pic)}>Picchetto</button>}
        {qui.map((i) => <button key={i.id} type="button" draggable className={`scheda ${i.urgente ? 'urgente' : ''} ${i.stato}`} onDragStart={(e) => e.dataTransfer.setData('text/plain', `${i.id}:${u ?? ''}`)} onClick={() => setModulo(i)}><span className="num">{i.ora ?? 'In giornata'}</span><b>{i.cliente || 'Senza cliente'}</b>{i.descrizione || TIPI_LAVORO[i.tipo_lavoro]}</button>)}
        <button type="button" className="piu" aria-label={`Nuovo intervento ${dataLunga(data)}${u ? ` per ${s.nome(u)}` : ''}`} onClick={() => setModulo({ data, tecnici: u ? [u] : [] })}><Plus size={16} aria-hidden /></button>
      </td>
    );
  };
  return (
    <main style={{ maxWidth: 'none' }}>
      <Testata titolo="Piano" sotto={`Settimana ${settimanaIso(lun)}, dal ${dataBreve(lun)} al ${dataBreve(dom)}`}>
        <Bottone onClick={() => setLun(aggiungiGiorni(lun, -7))}>Prima</Bottone><Bottone disabled={lun === lunediDi(s.oggi)} onClick={() => setLun(lunediDi(s.oggi))}>Questa settimana</Bottone><Bottone onClick={() => setLun(aggiungiGiorni(lun, 7))}>Dopo</Bottone>
        <Bottone onClick={() => setPicchetto({ dal: lun, al: dom })}>Picchetto</Bottone><Bottone tono="primario" onClick={() => setModulo({ data: s.oggi >= lun && s.oggi <= dom ? s.oggi : lun, tecnici: [] })}><Plus size={18} aria-hidden />Intervento</Bottone>
      </Testata>
      {!interventi ? <Caricamento errore={errore} /> : <div className="scorri"><table className="piano">
        <thead><tr><th>Persona</th>{giorni.map((g) => { const f = festa(g); return <th key={g}>{dataMedia(g)}{f && <small style={{ display: 'block' }}>{FESTE[f]}</small>}</th>; })}</tr></thead>
        <tbody><tr><th scope="row">Da assegnare</th>{giorni.map((g) => cella(null, g))}</tr>{s.operai.map((c) => <tr key={c.id}><th scope="row"><span className="persona"><Pallino u={c} />{c.cognome}</span></th>{giorni.map((g) => cella(c.id, g))}</tr>)}</tbody>
      </table></div>}
      <p className="tenue" style={{ marginTop: '.6rem' }}>Trascina un intervento per cambiargli giorno o persona. Chi lo riceve lo trova sul telefono.</p>
      {modulo && <ModuloIntervento i={modulo} clienti={clienti} commesse={commesse} chiudi={() => setModulo(null)} />}
      {picchetto && <Modulo titolo={picchetto.id ? 'Modifica picchetto' : 'Nuovo picchetto'} chiudi={() => setPicchetto(null)} iniziali={{ utente_id: s.operai[0]?.id ?? null, note: '', ...picchetto }} elimina={picchetto.id ? () => chiama('DELETE', `/picchetto/${picchetto.id}`) : undefined} salva={(v) => chiama(picchetto.id ? 'PUT' : 'POST', `/picchetto${picchetto.id ? `/${picchetto.id}` : ''}`, v)}
        campi={[{ k: 'utente_id', nome: 'Persona', tipo: 'scelta', largo: true, opzioni: s.operai.map((c) => [c.id, s.nome(c.id)]) }, { k: 'dal', nome: 'Dal', tipo: 'data', obbligatorio: true }, { k: 'al', nome: 'Al', tipo: 'data', obbligatorio: true }, { k: 'note', nome: 'Note', largo: true }]} />}
    </main>
  );
}

function ModuloIntervento({ i, clienti, commesse, chiudi }: { i: Partial<Intervento>; clienti: Cliente[]; commesse: Commessa[]; chiudi: () => void }) {
  const s = useSessione();
  const campi: CampoModulo[] = [
    { k: 'cliente_id', nome: 'Cliente', tipo: 'scelta', largo: true, opzioni: [[null, 'Non in anagrafica'], ...clienti.filter((c) => c.attivo || c.id === i.cliente_id).map((c): [number, string] => [c.id, c.nome])] },
    { k: 'cliente_testo', nome: 'Nome del cliente', largo: true, se: (v) => !v.cliente_id }, { k: 'data', nome: 'Data', tipo: 'data', obbligatorio: true }, { k: 'ora', nome: 'Ora', tipo: 'ora', aiuto: 'Vuota: in giornata.' },
    { k: 'tecnici', nome: 'Chi va', tipo: 'persone', opzioni: s.operai.map((c) => [c.id, s.nome(c.id)]) }, { k: 'descrizione', nome: 'Che cosa c’è da fare', tipo: 'area' },
    { k: 'tipo_lavoro', nome: 'Tipo', tipo: 'scelta', opzioni: Object.entries(TIPI_LAVORO) }, { k: 'commessa_id', nome: 'Commessa', tipo: 'scelta', opzioni: [[null, 'Nessuna'], ...commesse.filter((c) => c.stato === 'aperta' || c.id === i.commessa_id).map((c): [number, string] => [c.id, `${c.codice} ${c.descrizione}`])] },
    { k: 'indirizzo', nome: 'Indirizzo', aiuto: 'Vuoto: quello del cliente.' }, { k: 'telefono', nome: 'Telefono sul posto', tipo: 'telefono' }, { k: 'stato', nome: 'Stato', tipo: 'scelta', opzioni: [['pianificato', 'Da fare'], ['fatto', 'Fatto'], ['annullato', 'Annullato']], se: () => !!i.id }, { k: 'urgente', nome: 'Urgente', tipo: 'si' },
  ];
  return <Modulo larga titolo={i.id ? 'Intervento' : 'Nuovo intervento'} campi={campi} chiudi={chiudi} iniziali={{ cliente_id: null, cliente_testo: '', ora: null, tecnici: [], descrizione: '', tipo_lavoro: 'riparazione', commessa_id: null, indirizzo: '', telefono: '', stato: 'pianificato', urgente: false, durata_min: 60, impianto_id: null, ...i }}
    elimina={i.id ? () => chiama('DELETE', `/interventi/${i.id}`) : undefined} salva={(v) => { if (!v.cliente_id && !v.cliente_testo.trim()) throw new Error('Scegli o scrivi il cliente.'); return chiama(i.id ? 'PUT' : 'POST', `/interventi${i.id ? `/${i.id}` : ''}`, v); }} />;
}
