import { CalendarOff, CarFront, ChartColumn, CircleCheck, FileClock, FolderKanban, House, KeyRound, LogOut, Menu, NotebookText, ReceiptText, Settings, Smartphone, Table2, Users, Building, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ambiente } from './ambiente.ts';
import { chiama, dimentica, rinfresca, uscito, useDati, useRotta, vai } from './api.ts';
import { svuota, useCoda } from './coda.ts';
import { PaginaClienti, PaginaCommesse, PaginaMezzi, PaginaPersonale } from './pagine/anagrafiche.tsx';
import { PaginaAssenze } from './pagine/assenze.tsx';
import { Bollettini, DettaglioBollettino, NuovoBollettino } from './pagine/bollettini.tsx';
import { PaginaConferme } from './pagine/conferme.tsx';
import { PaginaImpostazioni, PaginaRegistro, PaginaReport } from './pagine/direzione.tsx';
import { Configura, Entra, Invito } from './pagine/ingresso.tsx';
import { PaginaTelefoni } from './pagine/telefoni.tsx';
import { Altro, CambiaPassword, esci, GuscioTecnico, Mese, MieAssenze, MieiAppuntamenti, Oggi } from './pagine/tecnico.tsx';
import { PaginaAppuntamenti, PaginaCruscotto, PaginaMensile } from './pagine/ufficio.tsx';
import { Avvisi, Bottone, Caricamento, ContestoSessione, Link, useSessione, Vuoto, type Sessione } from './ui/base.tsx';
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
  const { parti } = useRotta();
  const pagina = parti[0] === undefined ? <Oggi /> : parti[0] === 'bollettini' ? bollettini(parti) : parti[0] === 'appuntamenti' ? <MieiAppuntamenti /> : parti[0] === 'mese' ? <Mese /> : parti[0] === 'assenze' ? <MieAssenze /> : parti[0] === 'altro' ? <Altro /> : nonTrovata;
  return <GuscioTecnico>{pagina}</GuscioTecnico>;
}

function Ufficio() {
  const s = useSessione(), { percorso, parti } = useRotta(), [aperto, setAperto] = useState(false), [password, setPassword] = useState(false), coda = useCoda();
  const { dati: c } = useDati<Cruscotto>('/cruscotto', 30);
  useEffect(() => setAperto(false), [percorso]);
  useEffect(() => { if (parti[0] === undefined && location.hash) document.querySelector(location.hash)?.scrollIntoView(); }, [percorso]);
  const voce = (a: string, nome: string, I: typeof House, conto = 0) => <Link a={a} aria-current={(a === '/' ? percorso === '/' : parti[0] === a.slice(1)) ? 'page' : undefined}><I size={20} aria-hidden />{nome}{conto > 0 && <span className="conto">{conto}</span>}</Link>;
  const pagine: Record<string, ReactNode> = {
    '': <PaginaCruscotto />, bollettini: bollettini(parti), mensile: <PaginaMensile />, appuntamenti: <PaginaAppuntamenti />, conferme: <PaginaConferme />, assenze: <PaginaAssenze />, clienti: <PaginaClienti />, commesse: <PaginaCommesse />, personale: <PaginaPersonale />, mezzi: <PaginaMezzi />, report: <PaginaReport />,
    ...(s.titolare ? { impostazioni: <PaginaImpostazioni /> } : {}), registro: <PaginaRegistro />, ...(s.telefoni ? { telefoni: <PaginaTelefoni /> } : {}),
  };
  return (
    <div className="guscio ufficio">
      <header className="testa-mobile"><span className="marchio">MexiA<small>{s.azienda}</small></span><button type="button" className="icona" aria-label="Apri il menu" aria-expanded={aperto} onClick={() => setAperto(true)}><Menu /></button></header>
      <nav className={`barra ${aperto ? 'aperta' : ''}`} aria-label="Menu">
        <span className="marchio"><span>MexiA<small>{s.azienda}</small><small>{s.io.nome} {s.io.cognome}</small></span><button type="button" className="icona" aria-label="Chiudi il menu" onClick={() => setAperto(false)}><X /></button></span>
        {voce('/', 'Oggi', House)}{voce('/conferme', 'Da confermare', CircleCheck, c && c.daCompletare + c.daApprovare + c.destinazioni + c.oreDaConfermare)}{voce('/appuntamenti', 'Appuntamenti', NotebookText)}
        <span className="gruppo" />{voce('/mensile', 'Mensile', Table2)}{voce('/bollettini', 'Bollettini', ReceiptText)}{voce('/assenze', 'Assenze', CalendarOff, c?.richiesteAssenza)}{voce('/report', 'Report', ChartColumn)}
        <span className="gruppo" />{voce('/clienti', 'Clienti', Building)}{voce('/commesse', 'Commesse', FolderKanban)}{voce('/personale', 'Personale', Users)}{voce('/mezzi', 'Mezzi e scadenze', CarFront)}
        <span className="gruppo" />{s.telefoni && voce('/telefoni', 'Telefoni', Smartphone)}{voce('/registro', 'Registro', FileClock)}{s.titolare && voce('/impostazioni', 'Impostazioni', Settings)}
        {!s.demo && <span className="fine"><a href="#password" onClick={(e) => { e.preventDefault(); setPassword(true); }}><KeyRound size={20} aria-hidden />Cambia password</a><a href="#esci" onClick={(e) => { e.preventDefault(); void esci(); }}><LogOut size={20} aria-hidden />Esci{coda.length > 0 && ` (${coda.length} da inviare)`}</a></span>}
      </nav>
      <div>{pagine[parti[0] ?? ''] ?? nonTrovata}</div>
      {password && <CambiaPassword chiudi={() => setPassword(false)} />}
    </div>
  );
}
