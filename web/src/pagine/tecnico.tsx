import { CalendarDays, CalendarOff, Camera, CircleUserRound, ClipboardPen, CloudUpload, Download, FileDown, House, ImagePlus, KeyRound, LogOut, MapPin, MapPinPen, MapPinPlus, NotebookText, Phone, ReceiptText, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { dataBreve, dataLunga, giorniTra, meseDi, nomeMese, ore } from '../../../shared/date.ts';
import { TIPI_ASSENZA, TIPI_LAVORO, type Assenza, type Intervento, type Mensile, type Oggi as DatiOggi, type Riga, type Saldo } from '../../../shared/tipi.ts';
import { ambiente } from '../ambiente.ts';
import { chiama, dimentica, rinfresca, scarica, uscito, useDati, useRotta, vai } from '../api.ts';
import { preparaFoto, scarta, spedisci, svuota, useCoda, type InAttesa } from '../coda.ts';
import { installa, preparaSenzaRete, useInstallazione } from '../installa.ts';
import { avvisa, Bottone, Campo, Caricamento, Conferma, Etichetta, Finestra, Link, SceltaMese, Testata, useAzione, useSessione, Vuoto } from '../ui/base.tsx';
import { chiamaIl, FinestraDestinazione, portamiIn } from '../ui/destinazione.tsx';
import { BarraSettimana, Foto, Giornata, PranzoGiorno, Tagliando } from '../ui/pezzi.tsx';
import { CifreSaldo, FinestraGiorno, MeseDi, ModuloAssenza, ModuloVoce } from './comuni.tsx';

const maiuscola = (t: string) => t.replace(/^./, (c) => c.toUpperCase());

// ---- la foto ----

/** Foto scattata o scelta: parte subito, e se non c'è rete resta sul telefono. */
export function useScatto(intervento_id: number | null = null) {
  const s = useSessione(), { attesa, esegui } = useAzione(), [molte, setMolte] = useState<File[] | null>(null);
  const manda = (gruppi: File[][]) => esegui(async () => {
    let ultimo: { id?: number; giaCaricato?: boolean } | null = null, inCoda = 0;
    for (const g of gruppi) { const r = await spedisci({ utente: s.io.id, tipo: 'foto', titolo: 'Foto di un bollettino', foto: await Promise.all(g.map(preparaFoto)), intervento_id }); if (r) ultimo = r; else inCoda++; }
    if (inCoda) { avvisa(inCoda === 1 ? 'Foto salva sul telefono: parte da sola appena l’ufficio risponde.' : `${inCoda} foto salve sul telefono: partono da sole appena l’ufficio risponde.`); return; }
    if (ultimo?.giaCaricato) avvisa('Questo bollettino era già stato caricato.');
    if (gruppi.length > 1) { avvisa(`${gruppi.length} bollettini caricati`); vai('/bollettini'); } else if (ultimo) vai(`/bollettini/${ultimo.id}`);
  });
  const scelti = (e: React.ChangeEvent<HTMLInputElement>) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length > 1) setMolte(f); else if (f.length) void manda([f]); };
  const domanda = molte && (
    <Finestra titolo={`Hai scelto ${molte.length} foto`} chiudi={() => setMolte(null)}><p>Sono bollettini diversi o lo stesso?</p>
      <Bottone tono="primario" onClick={() => { setMolte(null); void manda(molte.map((f) => [f])); }}>{molte.length} bollettini diversi</Bottone><Bottone onClick={() => { setMolte(null); void manda([molte]); }}>Un solo bollettino con più foto</Bottone></Finestra>
  );
  return { attesa, scelti, domanda };
}

/** Un comando che apre la fotocamera sul bollettino. */
function Scatta({ intervento, className, children }: { intervento?: number; className: string; children: ReactNode }) {
  const { attesa, scelti, domanda } = useScatto(intervento ?? null);
  return <><label className={`${className} ${attesa ? 'occupata' : ''}`}>{children}<input className={className.startsWith('scatta') ? '' : 'solo-lettori'} type="file" accept="image/*" capture="environment" disabled={attesa} onChange={scelti} /></label>{domanda}</>;
}
function DallaGalleria() {
  const { attesa, scelti, domanda } = useScatto();
  return <><label className="bottone testo"><ImagePlus size={18} aria-hidden />{attesa ? 'Carico…' : 'Prendi il bollettino dalla galleria'}<input className="solo-lettori" type="file" accept="image/*" multiple disabled={attesa} onChange={scelti} /></label>{domanda}</>;
}

/** Solo nella prova online: bollettini già pronti per chi non ne ha uno sotto mano. */
function FogliDiProva() {
  const s = useSessione(), { attesa, esegui } = useAzione();
  return (
    <section><h2>Prova con un bollettino pronto</h2>
      <div className="fogli-prova">{ambiente.demo!.fotoDiProva.map((f) => (
        <button key={f.url} type="button" disabled={attesa} onClick={() => void esegui(async () => { const r = await spedisci({ utente: s.io.id, tipo: 'foto', titolo: f.nome, foto: [f.foto] }); if (r?.giaCaricato) avvisa('Questo bollettino era già stato caricato.'); if (r) vai(`/bollettini/${r.id}`); })}><img src={f.url} alt="" />{f.nome}</button>
      ))}</div>
      <p className="tenue">Per questi tre la lettura è preparata in anticipo. Se invece fotografi un tuo bollettino, lo legge Claude davvero.</p></section>
  );
}

// ---- cornice del telefono ----

export function GuscioTecnico({ children }: { children: ReactNode }) {
  const s = useSessione(), { percorso } = useRotta(), coda = useCoda();
  useEffect(preparaSenzaRete, []);
  const voce = (a: string, nome: string, I: typeof House) => <Link a={a} aria-current={(a === '/' ? percorso === '/' : percorso.startsWith(a)) ? 'page' : undefined}><I size={22} aria-hidden />{nome}</Link>;
  return (
    <div className="guscio telefono">
      <header className="testa-tecnico"><span className="marchio">MexiA<small>{s.azienda}</small></span><span className="fila">{coda.length > 0 && <Etichetta tono="manca">{coda.length} da inviare</Etichetta>}<Link a="/altro" aria-label="Il mio profilo" aria-current={percorso === '/altro' ? 'page' : undefined}><CircleUserRound size={24} aria-hidden /></Link></span></header>
      {children}
      <nav className="piedi" aria-label="Menu"><div>
        {voce('/', 'Oggi', House)}{voce('/appuntamenti', 'Agenda', NotebookText)}
        <Scatta className="piu-grande"><Camera size={24} aria-hidden /><span className="solo-lettori">Fotografa un bollettino</span></Scatta>
        {voce('/bollettini', 'Bollettini', ReceiptText)}{voce('/mese', 'Mese', CalendarDays)}
      </div></nav>
    </div>
  );
}

/** Quello che il telefono non ha ancora potuto mandare all'ufficio. */
function DaInviare() {
  const s = useSessione(), coda = useCoda();
  if (!coda.length) return null;
  return (
    <section><div className="titolo-riga"><h2>Da inviare</h2><Bottone tono="testo" onClick={() => void svuota(s.io.id)}><CloudUpload size={18} aria-hidden />Invia adesso</Bottone></div>
      <div className="lista">{coda.map((x) => <div key={x.uuid}><span>{x.titolo}{x.errore && <small style={{ display: 'block', color: 'var(--allerta)' }}>Non accettato: {x.errore}</small>}</span>{x.errore && <Bottone tono="testo" onClick={() => void scarta(x.uuid)}>Elimina</Bottone>}</div>)}</div>
      <p className="tenue" style={{ marginTop: '.5rem' }}>Al sicuro su questo telefono. Parte tutto da solo appena c’è segnale e il PC dell’ufficio è acceso.</p></section>
  );
}

/** Invito a mettere l'app sulla schermata del telefono. */
export function CartaInstalla({ sempre }: { sempre?: boolean }) {
  const modo = useInstallazione(), [chiusa, setChiusa] = useState(() => { try { return localStorage.getItem('installa') === 'no'; } catch { return false; } });
  if (!modo || (chiusa && !sempre)) return null;
  return (
    <div className="foglio pila" style={{ marginTop: '1.5rem' }}>
      <div className="titolo-riga" style={{ margin: 0 }}><h2>Metti l’app sul telefono</h2>{!sempre && <button type="button" className="icona" aria-label="Non ora" onClick={() => { setChiusa(true); try { localStorage.setItem('installa', 'no'); } catch { /* navigazione privata */ } }}><X size={20} /></button>}</div>
      {modo === 'pulsante' ? <><p>Si apre dalla schermata principale come le altre app e funziona anche senza rete.</p><div><Bottone tono="primario" onClick={() => void installa()}><Download size={18} aria-hidden />Installa l’app</Bottone></div></>
        : modo === 'android' ? <p>In Chrome apri il menu con i tre puntini e scegli “Aggiungi a schermata Home”, poi “Installa”.</p> : <p>In Safari tocca “Condividi” e scegli “Aggiungi alla schermata Home”.</p>}
    </div>
  );
}

// ---- oggi ----

export function Oggi() {
  const s = useSessione(), { dati: d, errore } = useDati<DatiOggi>('/oggi', 20), appuntamenti = conCoda(d?.interventi ?? [], useCoda());
  const [ore0, setOre] = useState(false), [giorno, setGiorno] = useState<string | null>(null), [nuova, setNuova] = useState(false);
  if (!d) return <main className="stretta"><Caricamento errore={errore} /></main>;
  const qui = appuntamenti.filter((i) => i.data <= d.oggi), poi = appuntamenti.length - qui.length;
  return (
    <main className="stretta">
      <div className="totale-giorno"><div><h1>{maiuscola(dataLunga(d.oggi))}</h1><p className="tenue">{d.assenza ? TIPI_ASSENZA[d.assenza].nome : d.picchetto ? 'Sei di picchetto' : `Ciao ${s.io.nome}`}</p></div><b>{ore(d.minuti)}</b></div>
      <div style={{ margin: '1rem 0 0' }}><Giornata voci={d.voci} /></div>
      <div className="azioni-giorno">
        <Scatta className="scatta piena"><Camera size={26} aria-hidden />Fotografa il bollettino</Scatta>
        <Link a="/bollettini/nuovo" className="scatta"><ClipboardPen size={26} aria-hidden />Compila il bollettino</Link>
      </div>
      <div style={{ marginTop: '.35rem' }}><DallaGalleria /></div>
      {ambiente.demo && <FogliDiProva />}
      <DaInviare />

      {d.daCompletare.length > 0 && <section><h2>Da sistemare</h2><div className="lista">{d.daCompletare.map((b) => <Tagliando key={b.id} b={b} />)}</div></section>}

      <section><div className="titolo-riga"><h2>Appuntamenti</h2><Bottone tono="testo" onClick={() => setNuova(true)}><MapPinPlus size={18} aria-hidden />Aggiungi</Bottone></div>
        {qui.length === 0 ? <Vuoto>Nessun appuntamento per oggi.</Vuoto> : <div className="lista">{qui.map((i) => <SchedaAppuntamento key={i.id} i={i} oggi={d.oggi} />)}</div>}
        {poi > 0 && <div style={{ marginTop: '.35rem' }}><Link a="/appuntamenti" className="bottone testo">{poi === 1 ? 'Un altro nei prossimi giorni' : `Altri ${poi} nei prossimi giorni`}</Link></div>}</section>

      {s.io.in_mensile && !d.assenza && <section>
        <h2>Dove hai pranzato oggi?</h2>
        <PranzoGiorno utente={s.io.id} data={d.oggi} dove={d.pranzo} pagatoDa={d.pagatoDa} />
        {d.pranziDaSegnare.map((g) => <div key={g} style={{ marginTop: '1rem' }}><p className="tenue" style={{ marginBottom: '.35rem' }}>{maiuscola(dataLunga(g))}</p><PranzoGiorno utente={s.io.id} data={g} dove={null} pagatoDa="" /></div>)}
      </section>}

      {d.mancanti.length > 0 && <section><h2>Mancano delle ore</h2><div className="lista">{d.mancanti.map((m) => <button key={m.data} type="button" onClick={() => setGiorno(m.data)}><span>{maiuscola(dataLunga(m.data))}</span><Etichetta tono="avviso">mancano {ore(m.minuti)}</Etichetta></button>)}</div></section>}

      {d.settimana && <section><h2>La tua settimana</h2><div className="foglio"><BarraSettimana s={d.settimana} /></div></section>}

      {(d.meseDaConfermare || d.risposteAssenze.length > 0 || d.scadenze.length > 0) && <section><h2>Avvisi</h2><div className="lista">
        {d.meseDaConfermare && <Link a={`/mese?mese=${d.meseDaConfermare}`}><span>Controlla e conferma {nomeMese(d.meseDaConfermare)}</span></Link>}
        {d.risposteAssenze.map((a) => <Link key={a.id} a="/assenze"><span>{TIPI_ASSENZA[a.tipo].nome} dal {dataBreve(a.dal)}</span><Etichetta tono={a.stato === 'approvata' ? 'fatto' : 'avviso'}>{a.stato}</Etichetta></Link>)}
        {d.scadenze.map((x) => <div key={x.id}><span className="fila"><TriangleAlert size={18} aria-hidden />{x.tipo}{x.descrizione && `, ${x.descrizione}`}</span><span className="num">{dataBreve(x.scade_il)}</span></div>)}
      </div></section>}

      <div style={{ marginTop: '1.5rem' }}><Bottone tono="testo" onClick={() => setOre(true)}>Aggiungi ore di magazzino, viaggio o formazione</Bottone></div>
      <CartaInstalla />
      {ore0 && <ModuloVoce utente={s.io.id} data={d.oggi} chiudi={() => setOre(false)} />}
      {giorno && <GiornoDa data={giorno} chiudi={() => setGiorno(null)} />}
      {nuova && <FinestraDestinazione data={d.oggi} chiudi={() => setNuova(false)} />}
    </main>
  );
}

/** Apre un giorno preciso senza passare dal mese. */
function GiornoDa({ data, chiudi }: { data: string; chiudi: () => void }) {
  const s = useSessione(), { dati } = useDati<Mensile>(`/mensile?mese=${meseDi(data)}`);
  const riga: Riga | undefined = dati?.utenti[0]?.giorni.find((g) => g.data === data);
  return riga ? <FinestraGiorno utente={s.io.id} riga={riga} chiuso={!!dati!.chiuso} chiudi={chiudi} /> : null;
}

// ---- appuntamenti ----

type Appuntamento = Intervento & { inAttesa?: boolean };
/** Le destinazioni cambiate o aggiunte senza rete si vedono subito, prima ancora che le sappia l'ufficio. */
function conCoda(elenco: Intervento[], coda: InAttesa[]): Appuntamento[] {
  const cambi = new Map(coda.flatMap((x) => (x.tipo === 'cambio' ? [[x.intervento_id, x] as const] : [])));
  const nome = (x: InAttesa) => x.titolo.replace('Destinazione: ', '');
  const nuovi = coda.flatMap((x, n): Appuntamento[] => (x.tipo !== 'destinazione' ? [] : [{ ...x.dati, id: -1 - n, cliente: nome(x), durata_min: 60, impianto_id: null, commessa_id: null, tipo_lavoro: 'riparazione', urgente: false, stato: 'pianificato', tecnici: [], bollettini: [], foto: [], creato_da: null, modifica: null, inAttesa: true }]));
  return [...elenco.map((i) => { const c = cambi.get(i.id); return c ? { ...i, ...c.dati, cliente: nome(c), inAttesa: true } : i; }), ...nuovi].sort((a, b) => a.data.localeCompare(b.data) || (a.ora ?? '99').localeCompare(b.ora ?? '99'));
}

export function MieiAppuntamenti() {
  const { dati: d, errore } = useDati<DatiOggi>('/oggi', 30), tutti = conCoda(d?.interventi ?? [], useCoda()), [nuova, setNuova] = useState(false);
  if (!d) return <main className="stretta"><Caricamento errore={errore} /></main>;
  const quando = (g: string) => { const n = giorniTra(d.oggi, g); return n === 0 ? 'Oggi' : n === 1 ? 'Domani' : maiuscola(dataLunga(g)); };
  return (
    <main className="stretta">
      <Testata titolo="Agenda" sotto="I tuoi appuntamenti delle prossime due settimane"><Bottone tono="primario" onClick={() => setNuova(true)}><MapPinPlus size={18} aria-hidden />Aggiungi destinazione</Bottone></Testata>
      {tutti.length === 0 && <Vuoto>Nessun appuntamento in agenda. Se vai da un cliente non previsto, aggiungi tu la destinazione.</Vuoto>}
      {[...Map.groupBy(tutti, (i) => i.data)].map(([g, ii]) => <section key={g}><h2>{quando(g)}</h2><div className="lista">{ii.map((i) => <SchedaAppuntamento key={i.id} i={i} oggi={d.oggi} senzaData />)}</div></section>)}
      {nuova && <FinestraDestinazione data={d.oggi} chiudi={() => setNuova(false)} />}
    </main>
  );
}

function SchedaAppuntamento({ i, oggi, senzaData }: { i: Appuntamento; oggi: string; senzaData?: boolean }) {
  const s = useSessione(), altri = i.tecnici.filter((t) => t !== s.io.id), { attesa, esegui } = useAzione(), [cambia, setCambia] = useState(false), [togli, setTogli] = useState<number | null>(null);
  const inviata = i.id > 0;
  const manda = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = [...(e.target.files ?? [])];
    e.target.value = '';
    if (f.length) await esegui(async () => { const r = await spedisci({ utente: s.io.id, tipo: 'foto-appuntamento', titolo: `Foto per ${i.cliente || i.indirizzo}`, intervento_id: i.id, foto: await Promise.all(f.map(preparaFoto)) }); avvisa(r ? 'Foto inviata all’ufficio' : 'Foto salva sul telefono: parte appena c’è rete'); });
  };
  return (
    <article className="intervento">
      <div className="quando">{!senzaData && i.data !== oggi && <span>{maiuscola(dataLunga(i.data))}</span>}<span className="num">{i.ora ?? 'In giornata'}</span>{i.urgente && <Etichetta tono="avviso">Urgente</Etichetta>}{i.stato === 'fatto' && <Etichetta tono="fatto">Fatto</Etichetta>}
        {i.inAttesa ? <Etichetta tono="manca">Aspetta la rete</Etichetta> : i.modifica && <Etichetta tono="attesa">{i.modifica.nuovo ? 'Aggiunta da te' : 'Destinazione cambiata'}</Etichetta>}</div>
      <div className="dove"><b>{i.cliente || i.indirizzo || 'Cliente da indicare'}</b>{i.cliente && i.indirizzo && <span>{i.indirizzo}</span>}{(i.contatto || i.telefono) && <span className="tenue">{[i.contatto, i.telefono].filter(Boolean).join(', ')}</span>}
        <span style={{ marginTop: '.35rem' }}>{i.descrizione || TIPI_LAVORO[i.tipo_lavoro]}</span>{altri.length > 0 && <small>Con {altri.map(s.nome).join(', ')}</small>}</div>
      {i.foto.length > 0 && <div className="miniature">{i.foto.map((f, n) => <figure key={f.id}><Foto id={f.id} da="foto-interventi" nome={`Foto ${n + 1} di ${i.cliente}`} />{f.utente_id === s.io.id && <button type="button" className="icona" aria-label={`Togli la foto ${n + 1}`} onClick={() => setTogli(f.id)}><X size={18} /></button>}</figure>)}</div>}
      <div className="strumenti">
        <a href={i.indirizzo ? portamiIn(i.indirizzo) : undefined} aria-disabled={!i.indirizzo} target="_blank" rel="noreferrer"><MapPin size={20} aria-hidden />Portami</a>
        <a href={i.telefono ? chiamaIl(i.telefono) : undefined} aria-disabled={!i.telefono}><Phone size={20} aria-hidden />Chiama</a>
        <label aria-disabled={!inviata || attesa}><ImagePlus size={20} aria-hidden />{attesa ? 'Carico…' : 'Foto'}<input className="solo-lettori" type="file" accept="image/*" multiple disabled={!inviata || attesa} onChange={manda} /></label>
        <button type="button" disabled={!inviata} aria-disabled={!inviata} onClick={() => setCambia(true)}><MapPinPen size={20} aria-hidden />Cambia</button>
      </div>
      {inviata && i.stato === 'pianificato' && i.data <= oggi && <div className="fila"><Scatta intervento={i.id} className="bottone primario"><Camera size={18} aria-hidden />Fotografa il bollettino</Scatta><Link a={`/bollettini/nuovo?intervento=${i.id}&data=${i.data}`} className="bottone secondario">Compila</Link></div>}
      {i.bollettini.map((b) => <Link key={b} a={`/bollettini/${b}`}>Apri il bollettino</Link>)}
      {cambia && <FinestraDestinazione i={i} data={i.data} chiudi={() => setCambia(false)} />}
      {togli && <Conferma titolo="Togliere la foto?" testo={<p>Sparisce anche per l’ufficio.</p>} azione="Togli la foto" chiudi={() => setTogli(null)} fai={async () => { await chiama('DELETE', `/foto-interventi/${togli}`); rinfresca(); }} />}
    </article>
  );
}

// ---- mese ----

export function Mese() {
  const s = useSessione(), { query } = useRotta(), [mese, setMese] = useState(query.get('mese') ?? meseDi(s.oggi)), { attesa, esegui } = useAzione();
  const { dati: m, errore } = useDati<Mensile>(`/mensile?mese=${mese}&utente=${s.io.id}`), mio = m?.utenti[0];
  const finito = mese < meseDi(s.oggi);
  return (
    <main className="stretta">
      <Testata titolo="Le mie ore"><SceltaMese mese={mese} cambia={setMese} massimo={meseDi(s.oggi)} /></Testata>
      {!m ? <Caricamento errore={errore} /> : !mio ? <Vuoto>Per questo mese non ci sono ore a tuo nome.</Vuoto> : <>
        {finito && !m.chiuso && !mio.confermato_il && mio.totali.lavorati > 0 && <div className="nota blu pila" style={{ marginBottom: '1rem' }}><p>{maiuscola(nomeMese(mese))} è finito. Se le ore sono giuste, confermale: l’ufficio poi chiude il mese.</p><Bottone tono="primario" attesa={attesa} onClick={() => esegui(async () => { await chiama('POST', '/mensile/conferma', { mese }); rinfresca(); }, 'Ore confermate')}>Confermo le mie ore</Bottone></div>}
        {(m.chiuso || mio.confermato_il) && <p style={{ marginBottom: '1rem' }}>{m.chiuso ? <Etichetta tono="neutro">Mese chiuso</Etichetta> : <Etichetta tono="fatto">Confermato</Etichetta>}</p>}
        <MeseDi m={mio} chiuso={!!m.chiuso} />
        <div style={{ marginTop: '1rem' }}><Bottone attesa={attesa} onClick={() => esegui(() => scarica(`/mensile/pdf?mese=${mese}`, `Ore ${mese}.pdf`))}><FileDown size={18} aria-hidden />Scarica il PDF</Bottone></div>
      </>}
    </main>
  );
}

// ---- assenze ----

export function MieAssenze() {
  const s = useSessione(), [nuova, setNuova] = useState(false), { attesa, esegui } = useAzione();
  const { dati: a, errore } = useDati<Assenza[]>('/assenze?mie=1'), { dati: saldi } = useDati<Saldo[]>('/assenze/saldi?mie=1');
  return (
    <main className="stretta">
      <Testata titolo="Vacanze e assenze"><Bottone tono="primario" onClick={() => setNuova(true)}>Chiedi un’assenza</Bottone></Testata>
      {saldi?.[0] && <div className="foglio"><CifreSaldo s={saldi[0]} />{saldi[0].vacanze.prenotate > 0 && <p className="tenue" style={{ marginTop: '.6rem' }}>Le vacanze già approvate sono tolte dal conto.</p>}</div>}
      <section>{!a ? <Caricamento errore={errore} /> : a.length === 0 ? <Vuoto>Nessuna assenza quest’anno.</Vuoto> : <div className="lista">{a.map((x) => (
        <div key={x.id}><span><b>{TIPI_ASSENZA[x.tipo].nome}</b><small style={{ display: 'block' }}>{x.dal === x.al ? dataLunga(x.dal) : `${dataBreve(x.dal)} – ${dataBreve(x.al)}`}{x.minuti ? `, ${ore(x.minuti)}` : ''}{x.motivo_rifiuto && `. ${x.motivo_rifiuto}`}</small></span>
          <span className="fila">{x.stato === 'richiesta' && <Bottone tono="testo" className="piccolo" attesa={attesa} onClick={() => esegui(async () => { await chiama('DELETE', `/assenze/${x.id}`); rinfresca(); }, 'Richiesta ritirata')}>Ritira</Bottone>}<Etichetta tono={x.stato === 'approvata' ? 'fatto' : x.stato === 'rifiutata' ? 'avviso' : 'attesa'}>{x.stato === 'richiesta' ? 'in attesa' : x.stato}</Etichetta></span></div>
      ))}</div>}</section>
      {nuova && <ModuloAssenza utente={s.io.id} chiudi={() => setNuova(false)} />}
    </main>
  );
}

// ---- altro ----

export async function esci() {
  await chiama('POST', '/esci').catch(() => {});
  navigator.serviceWorker?.controller?.postMessage('esci');
  dimentica(); vai('/', true); uscito.forEach((f) => f());
}
export function CambiaPassword({ chiudi }: { chiudi: () => void }) {
  const [attuale, setAttuale] = useState(''), [nuova, setNuova] = useState(''), { attesa, esegui } = useAzione(), rif = useRef<HTMLFormElement>(null);
  return (
    <Finestra titolo="Cambia password" chiudi={chiudi} piede={<><Bottone onClick={chiudi}>Annulla</Bottone><Bottone tono="primario" attesa={attesa} onClick={() => rif.current?.requestSubmit()}>Cambia password</Bottone></>}>
      <form ref={rif} className="pila" onSubmit={async (e) => { e.preventDefault(); if (await esegui(() => chiama('POST', '/password', { attuale, nuova }), 'Password cambiata')) chiudi(); }}>
        <Campo nome="Password attuale">{(id) => <input id={id} type="password" required autoComplete="current-password" value={attuale} onChange={(e) => setAttuale(e.target.value)} />}</Campo>
        <Campo nome="Password nuova" aiuto="Almeno 8 caratteri.">{(id) => <input id={id} type="password" required minLength={8} autoComplete="new-password" value={nuova} onChange={(e) => setNuova(e.target.value)} />}</Campo>
      </form>
    </Finestra>
  );
}
export function Altro() {
  const s = useSessione(), [password, setPassword] = useState(false), coda = useCoda();
  return (
    <main className="stretta">
      <Testata titolo={`${s.io.nome} ${s.io.cognome}`} sotto={s.demo ? undefined : `Nome utente ${s.io.username}`} />
      <div className="lista">
        <Link a="/assenze"><span className="fila"><CalendarOff size={20} aria-hidden />Vacanze e assenze</span></Link>
        {!s.demo && <button type="button" onClick={() => setPassword(true)}><span className="fila"><KeyRound size={20} aria-hidden />Cambia password</span></button>}
        {!s.demo && <button type="button" onClick={() => { if (coda.length) avvisa('Prima deve partire quello che aspetta la rete.', 'errore'); else void esci(); }}><span className="fila"><LogOut size={20} aria-hidden />Esci</span></button>}
      </div>
      {ambiente.coda && coda.length === 0 && <p className="tenue" style={{ marginTop: '1rem' }}>Tutto quello che hai inserito è già arrivato all’ufficio.</p>}
      <DaInviare />
      <CartaInstalla sempre />
      {password && <CambiaPassword chiudi={() => setPassword(false)} />}
    </main>
  );
}
