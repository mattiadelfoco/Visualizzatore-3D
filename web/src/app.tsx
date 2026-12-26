import { Building, CalendarOff, CarFront, ChartColumn, ChevronDown, CircleCheck, FileClock, FileUp, FolderKanban, FolderOpen, House, KeyRound, LogOut, Menu, NotebookText, Plus, ReceiptText, Search, Settings, Smartphone, Table2, Users, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ambiente } from './ambiente.ts';
import { chiama, dimentica, rinfresca, uscito, useDati, useRotta, vai } from './api.ts';
import { svuota, useCoda } from './coda.ts';
import { PaginaClienti, PaginaCommesse, PaginaMezzi } from './pagine/anagrafiche.tsx';
import { PaginaArchivio } from './pagine/archivio.tsx';
import { PaginaAssenze } from './pagine/assenze.tsx';
import { Bollettini, DettaglioBollettino, NuovoBollettino } from './pagine/bollettini.tsx';
import { PaginaConferme } from './pagine/conferme.tsx';
import { PaginaRegistro, PaginaReport } from './pagine/direzione.tsx';
import { PaginaImpostazioni } from './pagine/impostazioni.tsx';
import { Configura, Entra, Invito } from './pagine/ingresso.tsx';
import { PaginaPersonale } from './pagine/personale.tsx';
import { PaginaTelefoni } from './pagine/telefoni.tsx';
import { Altro, CambiaPassword, esci, GuscioTecnico, Mese, MieAssenze, MieiAppuntamenti, Oggi } from './pagine/tecnico.tsx';
import { PaginaAppuntamenti, PaginaCruscotto, PaginaMensile } from './pagine/ufficio.tsx';
import { Avvisi, Bottone, Caricamento, ContestoSessione, Link, Pallino, useSessione, Vuoto, type Sessione } from './ui/base.tsx';
import { FinestraCarica, LasciaOvunque } from './ui/caricamento.tsx';
import { Trova } from './ui/cerca.tsx';
import type { Cruscotto } from '../../shared/tipi.ts';

type Entrata = { tipo: 'attesa' } | { tipo: 'errore'; testo: string } | { tipo: 'configura'; azienda: string } | { tipo: 'entra'; azienda: string } | { tipo: 'dentro' };

export function App() {
  const { parti } = useRotta(), [e, setE] = useState<Entrata>({ tipo: 'attesa' }), dentroOra = useRef(false);
  dentroOra.current = e.tipo === 'dentro';
  const controlla = async () => {
    try { await chiama('GET', '/io'); setE({ tipo: 'dentro' }); rinfresca(); } catch (x) {
      if ((x as { stato?: number }).stato !== 401) { setE({ tipo: 'errore', testo: (x as Error).message }); return; }
      const s = await chiama<{ daConfigurare: boolean; azienda: string }>('GET', '/stato').catch(() => ({ daConfigurare: false, azienda: '' }));
      setE(s.daConfigurare ? { tipo: 'configura', azienda: s.azienda } : { tipo: 'entra', azienda: s.azienda });
    }
  };
  useEffect(() => {
    void controlla();
    // Conta solo se si era dentro: il controllo stesso riceve un 401 quando non si è ancora entrati.
    const fine = () => { if (!dentroOra.current) return; dentroOra.current = false; dimentica(); setE({ tipo: 'attesa' }); void controlla(); };
    uscito.add(fine);
    return () => { uscito.delete(fine); };
  }, []);
  let dentro: ReactNode;
  if (parti[0] === 'invito' && parti[1]) dentro = <Invito token={parti[1]} fatto={() => void controlla()} />;
  else if (e.tipo === 'attesa') dentro = <Caricamento />;
  else if (e.tipo === 'errore') dentro = <main className="stretta"><Vuoto azione={<Bottone tono="primario" onClick={() => { setE({ tipo: 'attesa' }); void controlla(); }}>Riprova</Bottone>}>{e.testo}</Vuoto></main>;
  else if (e.tipo === 'configura') dentro = <Configura azienda={e.azienda} fatto={() => void controlla()} />;
  else if (e.tipo === 'entra') dentro = <Entra azienda={e.azienda} entrato={() => void controlla()} />;
  else dentro = <Dentro />;
  return <>{dentro}<Avvisi /></>;
}

function Dentro() {
  const { dati: s } = useDati<Sessione>('/io', 300), id = s?.io.id;
  // La coda parte all'apertura, quando torna la rete e comunque ogni mezzo minuto.
  useEffect(() => {
    if (!id) return;
    const prova = () => void svuota(id);
    prova();
    const t = setInterval(prova, 30_000);
    addEventListener('online', prova);
    return () => { clearInterval(t); removeEventListener('online', prova); };
  }, [id]);
  if (!s) return <Caricamento />;
  return <ContestoSessione.Provider value={s}>{ambiente.demo && <RigaDemo />}{s.io.ruolo === 'tecnico' ? <Tecnico key={s.io.id} /> : <Ufficio key={s.io.id} />}</ContestoSessione.Provider>;
}

function RigaDemo() {
  const d = ambiente.demo!;
  return <div className="riga-demo"><span>Prova con dati inventati</span><label className="fila">Guarda come <select value={d.attuale()} onChange={(e) => { d.cambia(+e.target.value); dimentica(); vai('/', true); }}>{d.utenti.map((u) => <option key={u.id} value={u.id}>{u.nome} ({u.ruolo})</option>)}</select></label></div>;
}

const nonTrovata = <main className="stretta"><Vuoto azione={<Bottone onClick={() => vai('/', true)}>Torna all’inizio</Bottone>}>Questa pagina non c’è.</Vuoto></main>;
function bollettini(parti: string[]) {
  if (!parti[1]) return <Bollettini />;
  if (parti[1] === 'nuovo') return <NuovoBollettino />;
  return /^\d+$/.test(parti[1]) ? <DettaglioBollettino key={parti[1]} id={+parti[1]} /> : nonTrovata;
}

function Tecnico() {
  const s = useSessione(), { parti } = useRotta();
  const pagina = parti[0] === undefined ? <Oggi /> : parti[0] === 'bollettini' ? bollettini(parti) : parti[0] === 'appuntamenti' ? <MieiAppuntamenti /> : parti[0] === 'mese' ? <Mese /> : parti[0] === 'assenze' ? <MieAssenze /> : parti[0] === 'altro' ? <Altro /> : parti[0] === 'archivio' && s.archivio ? <PaginaArchivio /> : nonTrovata;
  return <GuscioTecnico>{pagina}</GuscioTecnico>;
}

function Ufficio() {
  const s = useSessione(), { percorso, parti } = useRotta(), [aperto, setAperto] = useState(false), [password, setPassword] = useState(false), [cerca, setCerca] = useState(false), [carica, setCarica] = useState<File[] | null>(null), [profilo, setProfilo] = useState(false), coda = useCoda(), menu = useRef<HTMLDivElement>(null);
  const { dati: c } = useDati<Cruscotto>('/cruscotto', 30);
  useEffect(() => { setAperto(false); setProfilo(false); }, [percorso]);
  useEffect(() => { if (parti[0] === undefined && location.hash) document.querySelector(location.hash)?.scrollIntoView(); }, [percorso]);
  useEffect(() => { const t = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!document.querySelector('dialog[open]')) setCerca(true); } }; addEventListener('keydown', t); return () => removeEventListener('keydown', t); }, []);
  useEffect(() => { if (!profilo) return; const via = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menu.current?.contains(e.target as Node)) setProfilo(false); }; addEventListener('pointerdown', via); addEventListener('keydown', via); return () => { removeEventListener('pointerdown', via); removeEventListener('keydown', via); }; }, [profilo]);
  const gruppi: [string, string, typeof House, number?][][] = [
    [['/', 'Oggi', House], ['/conferme', 'Da confermare', CircleCheck, c && c.daCompletare + c.daApprovare + c.destinazioni + c.oreDaConfermare], ['/appuntamenti', 'Appuntamenti', NotebookText]],
    [['/bollettini', 'Bollettini', ReceiptText], ['/archivio', 'Archivio', FolderOpen], ['/mensile', 'Mensile', Table2], ['/assenze', 'Assenze', CalendarOff, c?.richiesteAssenza], ['/report', 'Report', ChartColumn]],
    [['/clienti', 'Clienti', Building], ['/commesse', 'Commesse', FolderKanban], ['/personale', 'Personale', Users], ['/mezzi', 'Mezzi e scadenze', CarFront]],
    [...(s.telefoni ? [['/telefoni', 'Telefoni', Smartphone] as [string, string, typeof House]] : []), ['/registro', 'Registro', FileClock], ...(s.titolare ? [['/impostazioni', 'Impostazioni', Settings] as [string, string, typeof House]] : [])],
  ];
  const pagine: Record<string, ReactNode> = {
    '': <PaginaCruscotto />, bollettini: bollettini(parti), mensile: <PaginaMensile />, appuntamenti: <PaginaAppuntamenti />, conferme: <PaginaConferme />, archivio: <PaginaArchivio />, assenze: <PaginaAssenze />, clienti: <PaginaClienti />, commesse: <PaginaCommesse />, personale: <PaginaPersonale />, mezzi: <PaginaMezzi />, report: <PaginaReport />,
    ...(s.titolare ? { impostazioni: <PaginaImpostazioni /> } : {}), registro: <PaginaRegistro />, ...(s.telefoni ? { telefoni: <PaginaTelefoni /> } : {}),
  };
  const mio = <>{!s.demo && <><button type="button" onClick={() => { setProfilo(false); setPassword(true); }}><KeyRound size={18} aria-hidden />Cambia password</button><button type="button" onClick={() => void esci()}><LogOut size={18} aria-hidden />Esci{coda.length > 0 && ` (${coda.length} da inviare)`}</button></>}</>;
  return (
    <div className="guscio ufficio">
      <header className="testa-mobile"><span className="marchio">MexiA<small>{s.azienda}</small></span><span className="fila" style={{ gap: 0 }}><button type="button" className="icona" aria-label="Cerca" onClick={() => setCerca(true)}><Search /></button><button type="button" className="icona" aria-label="Apri il menu" aria-expanded={aperto} onClick={() => setAperto(true)}><Menu /></button></span></header>
      <nav className={`barra ${aperto ? 'aperta' : ''}`} aria-label="Menu">
        <span className="marchio"><span>MexiA<small>{s.azienda}</small></span><button type="button" className="icona" aria-label="Chiudi il menu" onClick={() => setAperto(false)}><X /></button></span>
        {gruppi.map((g, i) => [i > 0 && <span key={`g${i}`} className="gruppo" />, ...g.map(([a, nome, I, conto]) => <Link key={a} a={a} aria-current={(a === '/' ? percorso === '/' : parti[0] === a.slice(1)) ? 'page' : undefined}><I size={20} aria-hidden />{nome}{!!conto && <span className="conto">{conto}</span>}</Link>)])}
        {aperto && !s.demo && <span className="fine">{mio}</span>}
      </nav>
      <div>
        <div className="cima">
          <button type="button" className="cerca-tutto" onClick={() => setCerca(true)}><Search size={18} aria-hidden />Cerca<kbd>Ctrl K</kbd></button>
          <div className="destra"><Bottone onClick={() => setCarica([])}><FileUp size={18} aria-hidden />Carica foto o PDF</Bottone><Bottone tono="primario" onClick={() => vai('/bollettini/nuovo')}><Plus size={18} aria-hidden />Nuovo bollettino</Bottone>
            <div className="menu" ref={menu}><button type="button" className="profilo" aria-haspopup="menu" aria-expanded={profilo} onClick={() => setProfilo(!profilo)}><Pallino u={s.io} /><span className="solo-lettori">Il mio profilo</span><ChevronDown size={16} aria-hidden /></button>
              {profilo && <div className="tendina"><div className="capo">{s.io.nome} {s.io.cognome}<small>{s.titolare ? 'Titolare' : 'Amministrazione'}</small></div><hr /><Link a={`/personale?id=${s.io.id}`}><Users size={18} aria-hidden />La mia scheda</Link>{mio}</div>}</div></div>
        </div>
        {pagine[parti[0] ?? ''] ?? nonTrovata}
      </div>
      {password && <CambiaPassword chiudi={() => setPassword(false)} />}
      {carica && <FinestraCarica iniziali={carica} chiudi={() => setCarica(null)} />}
      {cerca && <Trova chiudi={() => setCerca(false)} pagine={[{ nome: 'Nuovo bollettino', a: '/bollettini/nuovo', icona: <Plus size={18} /> }, { nome: 'Carica foto o PDF', fai: () => setCarica([]), icona: <FileUp size={18} /> }, ...gruppi.flat().map(([a, nome, I]) => ({ nome, a, icona: <I size={18} /> }))]} />}
      <LasciaOvunque arrivati={setCarica} />
    </div>
  );
}
