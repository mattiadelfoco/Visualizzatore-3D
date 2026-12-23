import { Bell, CalendarDays, CalendarOff, Camera, FileDown, House, ImagePlus, LogOut, MapPin, Menu, Phone, ReceiptText, TriangleAlert, WifiOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { dataBreve, dataLunga, dataMedia, giorniTra, meseDi, nomeMese, ore } from '../../../shared/date.ts';
import { LUOGHI_PRANZO, TIPI_ASSENZA, TIPI_LAVORO, type Assenza, type Intervento, type LuogoPranzo, type Mensile, type Oggi as DatiOggi, type Riga, type Saldo } from '../../../shared/tipi.ts';
import { ambiente } from '../ambiente.ts';
import { chiama, dimentica, rinfresca, scarica, uscito, useDati, useRotta, vai } from '../api.ts';
import { preparaFoto, scarta, spedisci, svuota, useCoda } from '../coda.ts';
import { avvisa, Bottone, Campo, Caricamento, Etichetta, Finestra, Link, SceltaMese, Testata, useAzione, useSessione, Vuoto } from '../ui/base.tsx';
import { BarraSettimana, Giornata, SceltaPranzo, Tagliando } from '../ui/pezzi.tsx';
import { CifreSaldo, FinestraGiorno, MeseDi, ModuloAssenza, ModuloVoce } from './comuni.tsx';

// ---- la foto ----

/** Foto scattata o scelta: parte subito, e se non c'è rete resta sul telefono. */
export function useScatto(intervento_id: number | null = null) {
  const s = useSessione(), { attesa, esegui } = useAzione(), [molte, setMolte] = useState<File[] | null>(null);
  const manda = (gruppi: File[][]) => esegui(async () => {
    let ultimo: { id: number; giaCaricato?: boolean } | null = null, inCoda = 0;
    for (const g of gruppi) { const r = await spedisci({ utente: s.io.id, tipo: 'foto', foto: await Promise.all(g.map(preparaFoto)), intervento_id }); if (r) ultimo = r; else inCoda++; }
    if (inCoda) { avvisa(inCoda === 1 ? 'Non c’è rete: la foto è salva sul telefono e parte da sola.' : `Non c’è rete: ${inCoda} foto sono salve sul telefono e partono da sole.`); return; }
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

function Scatta({ intervento, className, children }: { intervento?: number; className: string; children: React.ReactNode }) {
  const { attesa, scelti, domanda } = useScatto(intervento ?? null);
  return <><label className={`${className} ${attesa ? 'occupata' : ''}`} style={{ position: 'relative' }}>{children}<input className={className.includes('bottone') ? 'solo-lettori' : ''} type="file" accept="image/*" capture="environment" disabled={attesa} onChange={scelti} /></label>{domanda}</>;
}
function DallaGalleria() {
  const { attesa, scelti, domanda } = useScatto();
  return <><label className="bottone testo" style={{ position: 'relative', cursor: 'pointer' }}><ImagePlus size={18} aria-hidden />{attesa ? 'Carico…' : 'Prendi dalla galleria'}<input className="solo-lettori" type="file" accept="image/*" multiple disabled={attesa} onChange={scelti} /></label>{domanda}</>;
}

/** Solo nella prova online: bollettini già pronti per chi non ne ha uno sotto mano. */
function FogliDiProva() {
  const s = useSessione(), { attesa, esegui } = useAzione();
  return (
    <section><h2>Prova con un bollettino pronto</h2>
      <div className="fogli-prova">{ambiente.demo!.fotoDiProva.map((f) => (
        <button key={f.url} type="button" disabled={attesa} onClick={() => void esegui(async () => { const r = await spedisci({ utente: s.io.id, tipo: 'foto', foto: [f.foto] }); if (r?.giaCaricato) avvisa('Questo bollettino era già stato caricato.'); if (r) vai(`/bollettini/${r.id}`); })}><img src={f.url} alt="" />{f.nome}</button>
      ))}</div>
      <p className="tenue">Per questi tre la lettura è preparata in anticipo. Se invece fotografi un tuo bollettino, lo legge Claude davvero.</p></section>
  );
}

// ---- cornice del telefono ----

export function GuscioTecnico({ children }: { children: React.ReactNode }) {
  const s = useSessione(), { percorso } = useRotta(), coda = useCoda();
  const voce = (a: string, nome: string, I: typeof House) => <Link a={a} aria-current={(a === '/' ? percorso === '/' : percorso.startsWith(a)) ? 'page' : undefined}><I size={24} aria-hidden />{nome}</Link>;
  return (
    <div className="guscio">
      <header className="testa-tecnico"><span className="marchio">{s.azienda}</span>{coda.length > 0 && <span className="etichetta giallo">{coda.length} da inviare</span>}</header>
      {children}
      <nav className="piedi" aria-label="Menu"><div>
        {voce('/', 'Oggi', House)}{voce('/bollettini', 'Bollettini', ReceiptText)}
        <Scatta className="scatto"><Camera size={30} aria-hidden /><span className="solo-lettori">Fotografa un bollettino</span></Scatta>
        {voce('/mese', 'Mese', CalendarDays)}{voce('/altro', 'Altro', Menu)}
      </div></nav>
    </div>
  );
}

// ---- oggi ----

export function Oggi() {
  const s = useSessione(), { dati: d, errore } = useDati<DatiOggi>('/oggi', 20), { esegui } = useAzione(), coda = useCoda();
  const [ore0, setOre] = useState(false), [giorno, setGiorno] = useState<string | null>(null), [locale, setLocale] = useState<Record<string, LuogoPranzo | null>>({});
  useEffect(() => setLocale({}), [d]);
  if (!d) return <main className="stretta"><Caricamento errore={errore} /></main>;
  const pranzo = (data: string, dove: LuogoPranzo | null) => { setLocale({ ...locale, [data]: dove }); void esegui(() => chiama('PUT', '/pranzo', { data, dove }), dove ? `Pranzo ${LUOGHI_PRANZO[dove].toLowerCase()} segnato` : 'Pranzo tolto').then(() => rinfresca()); };
  const oggiPranzo = d.oggi in locale ? locale[d.oggi] : d.pranzo;
  return (
    <main className="stretta">
      <div className="totale-giorno"><div><h1>{dataLunga(d.oggi).replace(/^./, (c) => c.toUpperCase())}</h1><p className="tenue">{d.assenza ? TIPI_ASSENZA[d.assenza].nome : d.picchetto ? 'Sei di picchetto' : `Ciao ${s.io.nome}`}</p></div><b>{ore(d.minuti)}</b></div>
      <div style={{ margin: '.9rem 0 1.1rem' }}><Giornata voci={d.voci} /></div>
      <Scatta className="scatta"><Camera size={34} aria-hidden />Fotografa il bollettino</Scatta>
      <div className="fila" style={{ justifyContent: 'space-between', marginTop: '.35rem' }}><DallaGalleria /><Link a="/bollettini/nuovo" className="bottone testo">Compila senza foto</Link></div>
      {ambiente.demo && <FogliDiProva />}

      {coda.length > 0 && <div className="nota" style={{ marginTop: '.75rem' }}><b className="fila"><WifiOff size={18} aria-hidden />{coda.length === 1 ? 'Un bollettino aspetta la rete' : `${coda.length} bollettini aspettano la rete`}</b>
        <p>{coda.length === 1 ? 'È salvo su questo telefono e parte da solo.' : 'Sono salvi su questo telefono e partono da soli.'}</p>
        {coda.filter((x) => x.errore).map((x) => <p key={x.uuid} style={{ marginTop: '.5rem' }}>Non accettato: {x.errore} <Bottone tono="testo" onClick={() => void scarta(x.uuid)}>Elimina dal telefono</Bottone></p>)}
        <Bottone tono="testo" onClick={() => void svuota(s.io.id)}>Prova a inviare adesso</Bottone></div>}

      {d.daCompletare.length > 0 && <section><h2>Da sistemare</h2><div className="pila">{d.daCompletare.map((b) => <Tagliando key={b.id} b={b} />)}</div></section>}

      {s.io.in_mensile && !d.assenza && <section>
        <h2>Dove hai pranzato oggi?</h2>
        <SceltaPranzo valore={oggiPranzo} cambia={(v) => pranzo(d.oggi, v)} />
        {d.pranziDaSegnare.filter((g) => !(g in locale)).map((g) => <div key={g} style={{ marginTop: '.9rem' }}><p style={{ marginBottom: '.35rem' }}>E {dataLunga(g)}?</p><SceltaPranzo compatto valore={null} cambia={(v) => pranzo(g, v)} /></div>)}
      </section>}

      {d.interventi.length > 0 && <section><h2>I tuoi interventi</h2><div className="pila">{d.interventi.map((i) => <SchedaIntervento key={i.id} i={i} oggi={d.oggi} />)}</div></section>}

      {d.mancanti.length > 0 && <section><h2>Mancano delle ore</h2><div className="lista">{d.mancanti.map((m) => <button key={m.data} type="button" onClick={() => setGiorno(m.data)}><span>{dataLunga(m.data)}</span><span className="etichetta rosa">mancano {ore(m.minuti)}</span></button>)}</div></section>}

      {d.settimana && <section><h2>La tua settimana</h2><div className="foglio"><BarraSettimana s={d.settimana} /></div></section>}

      {(d.meseDaConfermare || d.risposteAssenze.length > 0 || d.scadenze.length > 0) && <section><h2>Avvisi</h2><div className="lista">
        {d.meseDaConfermare && <Link a={`/mese?mese=${d.meseDaConfermare}`}><span><Bell size={18} aria-hidden style={{ verticalAlign: '-3px' }} /> Controlla e conferma {nomeMese(d.meseDaConfermare)}</span></Link>}
        {d.risposteAssenze.map((a) => <Link key={a.id} a="/assenze"><span>{TIPI_ASSENZA[a.tipo].nome} dal {dataBreve(a.dal)}</span><Etichetta tono={a.stato === 'approvata' ? 'verde' : 'rosa'}>{a.stato}</Etichetta></Link>)}
        {d.scadenze.map((x) => <div key={x.id}><span><TriangleAlert size={18} aria-hidden style={{ verticalAlign: '-3px' }} /> {x.tipo}{x.descrizione && `, ${x.descrizione}`}</span><span className="num">{dataBreve(x.scade_il)}</span></div>)}
      </div></section>}

      <div style={{ marginTop: '1.5rem' }}><Bottone tono="testo" onClick={() => setOre(true)}>Aggiungi ore di magazzino, viaggio o formazione</Bottone></div>
      {ore0 && <ModuloVoce utente={s.io.id} data={d.oggi} chiudi={() => setOre(false)} />}
      {giorno && <GiornoDa data={giorno} chiudi={() => setGiorno(null)} />}
    </main>
  );
}

/** Apre un giorno preciso senza passare dal mese. */
function GiornoDa({ data, chiudi }: { data: string; chiudi: () => void }) {
  const s = useSessione(), { dati } = useDati<Mensile>(`/mensile?mese=${meseDi(data)}`);
  const riga: Riga | undefined = dati?.utenti[0]?.giorni.find((g) => g.data === data);
  return riga ? <FinestraGiorno utente={s.io.id} riga={riga} chiuso={!!dati!.chiuso} chiudi={chiudi} /> : null;
}

function SchedaIntervento({ i, oggi }: { i: Intervento; oggi: string }) {
  const s = useSessione(), altri = i.tecnici.filter((t) => t !== s.io.id);
  return (
    <article className={`foglio intervento ${i.urgente ? 'urgente' : ''}`}>
      <div className="quando">{i.data !== oggi && <span>{giorniTra(oggi, i.data) === 1 ? 'Domani' : dataMedia(i.data)}</span>}<span className="num">{i.ora ?? 'In giornata'}</span>{i.urgente && <Etichetta tono="rosa">Urgente</Etichetta>}{i.stato === 'fatto' && <Etichetta tono="verde">Fatto</Etichetta>}</div>
      <div><b>{i.cliente || 'Cliente da indicare'}</b><p>{i.descrizione || TIPI_LAVORO[i.tipo_lavoro]}</p>{altri.length > 0 && <small>Con {altri.map(s.nome).join(', ')}</small>}</div>
      <div className="fila">
        {i.indirizzo && <a className="bottone secondario piccolo" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(i.indirizzo)}`} target="_blank" rel="noreferrer"><MapPin size={18} aria-hidden />{i.indirizzo.split(',')[0]}</a>}
        {i.telefono && <a className="bottone secondario piccolo" href={`tel:${i.telefono.replace(/[^\d+]/g, '')}`}><Phone size={18} aria-hidden />Chiama</a>}
      </div>
      {i.stato === 'pianificato' && i.data <= oggi && <div className="fila"><Scatta intervento={i.id} className="bottone primario"><Camera size={20} aria-hidden />Foto del bollettino</Scatta><Link a={`/bollettini/nuovo?intervento=${i.id}&data=${i.data}`} className="bottone testo">Compila</Link></div>}
      {i.bollettini.map((b) => <Link key={b} a={`/bollettini/${b}`}>Apri il bollettino</Link>)}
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
        {finito && !m.chiuso && !mio.confermato_il && mio.totali.lavorati > 0 && <div className="nota blu pila" style={{ marginBottom: '1rem' }}><p>{nomeMese(mese).replace(/^./, (c) => c.toUpperCase())} è finito. Se le ore sono giuste, confermale: l’ufficio poi chiude il mese.</p><Bottone tono="primario" attesa={attesa} onClick={() => esegui(async () => { await chiama('POST', '/mensile/conferma', { mese }); rinfresca(); }, 'Ore confermate')}>Confermo le mie ore</Bottone></div>}
        {(m.chiuso || mio.confermato_il) && <p style={{ marginBottom: '1rem' }}>{m.chiuso ? <Etichetta tono="neutro">Mese chiuso</Etichetta> : <Etichetta tono="verde">Confermato</Etichetta>}</p>}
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
          <span className="fila">{x.stato === 'richiesta' && <Bottone tono="testo" className="piccolo" attesa={attesa} onClick={() => esegui(async () => { await chiama('DELETE', `/assenze/${x.id}`); rinfresca(); }, 'Richiesta ritirata')}>Ritira</Bottone>}<Etichetta tono={x.stato === 'approvata' ? 'verde' : x.stato === 'rifiutata' ? 'rosa' : 'giallo'}>{x.stato === 'richiesta' ? 'in attesa' : x.stato}</Etichetta></span></div>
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
        {!s.demo && <button type="button" onClick={() => setPassword(true)}>Cambia password</button>}
        {!s.demo && <button type="button" onClick={() => { if (coda.length) avvisa('Prima devono partire i bollettini in attesa.', 'errore'); else void esci(); }}><span className="fila"><LogOut size={20} aria-hidden />Esci</span></button>}
      </div>
      {ambiente.coda && !matchMedia('(display-mode: standalone)').matches && <p className="tenue" style={{ marginTop: '1.25rem' }}>Per averlo come un’app: apri il menu del browser e scegli “Aggiungi alla schermata Home”.</p>}
      {password && <CambiaPassword chiudi={() => setPassword(false)} />}
    </main>
  );
}
