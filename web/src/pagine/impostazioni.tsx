import { FileUp } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { GIORNI, inMinuti, leggiOre, ore, oreDecimali } from '../../../shared/date.ts';
import { FESTE, FESTE_PARIFICATE, type ChiaveFesta } from '../../../shared/festivita.ts';
import { LUOGHI_PRANZO, MODELLI_AI, type Impostazioni, type LuogoPranzo, type StatoArchivio } from '../../../shared/tipi.ts';
import { chiama, rinfresca, useDati, useRotta, vai } from '../api.ts';
import { ePdf, leggiModello } from '../pdf.ts';
import { avvisa, Bottone, Campo, Caricamento, Etichetta, Testata, useAzione, useSessione } from '../ui/base.tsx';
import { TestaFoglio } from '../ui/foglio.tsx';
import { CopiaDiSicurezza } from './telefoni.tsx';

type DatiImpostazioni = Impostazioni & { chiaveAi: { attiva: boolean; origine: 'ambiente' | 'impostazioni' | null } };
const SCHEDE = { azienda: 'Azienda e foglio', lettura: 'Lettura automatica', email: 'Email ai clienti', bollettini: 'Bollettini e posizione', archivio: 'Archivio e copie', orario: 'Orario di lavoro', supplementi: 'Supplementi e feste', pranzi: 'Rimborso dei pranzi' } as const;
type Scheda = keyof typeof SCHEDE;

export function PaginaImpostazioni() {
  const { dati, errore } = useDati<DatiImpostazioni>('/impostazioni');
  return <main><Testata titolo="Impostazioni" />{dati ? <Moduli d={dati} /> : <Caricamento errore={errore} />}</main>;
}

function Moduli({ d }: { d: DatiImpostazioni }) {
  const s = useSessione(), { query } = useRotta(), scheda = (query.get('scheda') ?? 'azienda') in SCHEDE ? ((query.get('scheda') ?? 'azienda') as Scheda) : 'azienda';
  const [v, setV] = useState<Impostazioni>(d), [giorni, setGiorni] = useState(d.orario.standard.map((m) => (m ? oreDecimali(m) : ''))), [toccato, setToccato] = useState(false), { attesa, esegui } = useAzione();
  // Quello che si salva a parte (chiave, casella, foglio) rinnova i dati: qui si aggiorna ciò che non è in corso di modifica.
  useEffect(() => { if (!toccato) { setV(d); setGiorni(d.orario.standard.map((m) => (m ? oreDecimali(m) : ''))); } }, [d]);
  const metti = <K extends keyof Impostazioni>(k: K, x: Partial<Impostazioni[K]>) => { setToccato(true); setV((p) => ({ ...p, [k]: { ...p[k], ...x } })); };
  const numero = (nome: string, valore: number, cambia: (n: number) => void, p: { aiuto?: string; max?: number; passo?: number } = {}) => <Campo nome={nome} aiuto={p.aiuto}>{(id) => <input id={id} type="number" min={0} max={p.max} step={p.passo ?? 1} inputMode="decimal" required value={Number.isNaN(valore) ? '' : valore} onChange={(e) => cambia(e.target.valueAsNumber)} />}</Campo>;
  const testo = (nome: string, k: keyof Impostazioni['azienda'], largo = false) => <Campo nome={nome} largo={largo}>{(id) => <input id={id} value={v.azienda[k]} onChange={(e) => metti('azienda', { [k]: e.target.value })} />}</Campo>;
  const spunta = (acceso: boolean, cambia: (x: boolean) => void, nome: string, aiuto: string) => <label className="spunta"><input type="checkbox" checked={acceso} onChange={(e) => cambia(e.target.checked)} /><span>{nome}<small>{aiuto}</small></span></label>;
  const salva = (e: React.FormEvent) => { e.preventDefault(); void esegui(async () => {
    const standard = giorni.map((g) => (g.trim() ? leggiOre(g) : 0));
    if (standard.some((m) => m === null)) throw new Error('Non capisco le ore di un giorno: scrivi per esempio 8 oppure 8.5.');
    const { chiaveAi: _, posta: { oggetto, messaggio, tecnici }, ...resto } = v as DatiImpostazioni;
    await chiama('PUT', '/impostazioni', { ...resto, posta: { oggetto, messaggio, tecnici }, orario: { ...v.orario, standard } }); setToccato(false); rinfresca();
  }, 'Impostazioni salvate'); };
  const tot = giorni.reduce((t, g) => t + (g.trim() ? leggiOre(g) ?? 0 : 0), 0);
  const pagine: Record<Scheda, ReactNode> = {
    azienda: <>
      <Blocco titolo="Azienda"><div className="griglia-campi">{testo('Nome', 'nome', true)}{testo('Indirizzo', 'indirizzo', true)}{testo('Telefono', 'telefono')}{testo('Email', 'email')}{testo('Numero IDI', 'idi')}</div></Blocco>
      <FoglioDitta /></>,
    lettura: <LetturaAutomatica d={d}>
      {!s.demo && <div className="griglia-campi"><Campo nome="Modello">{(id) => <select id={id} value={v.ai.modello} onChange={(e) => metti('ai', { modello: e.target.value })}>{Object.entries(MODELLI_AI).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>}</Campo></div>}
      {spunta(v.bollettini.registrazioneAutomatica, (x) => metti('bollettini', { registrazioneAutomatica: x }), 'Metti subito le ore nel mensile quando la lettura è sicura', 'Se data, ore o nomi sono dubbi, prima chiede conferma a chi ha caricato il foglio.')}</LetturaAutomatica>,
    email: <><Casella posta={d.posta} />
      <Blocco titolo="Messaggio" sotto="È la base di ogni invio: prima di spedire si può sempre cambiare."><Campo nome="Oggetto">{(id) => <input id={id} value={v.posta.oggetto} onChange={(e) => metti('posta', { oggetto: e.target.value })} />}</Campo><Campo nome="Testo" aiuto="{numero}, {data}, {cliente} e {azienda} si riempiono da soli.">{(id) => <textarea id={id} rows={8} value={v.posta.messaggio} onChange={(e) => metti('posta', { messaggio: e.target.value })} />}</Campo>
        {spunta(v.posta.tecnici, (x) => metti('posta', { tecnici: x }), 'Anche i tecnici possono mandare il bollettino', 'Dal telefono, appena il cliente ha firmato.')}</Blocco></>,
    bollettini: <>
      <Blocco titolo="Posizione">{spunta(v.bollettini.posizione, (x) => metti('bollettini', { posizione: x }), 'Trova la via da dove si trova il tecnico', 'Il telefono dice dove si è solo nel momento in cui si fa un bollettino, mai prima o dopo.')}
        <p className="tenue">Il punto resta sul bollettino e lo vede l’ufficio. Per trovare la via, le coordinate senza altri dati vanno al servizio di swisstopo, l’Ufficio federale di topografia. Informa per iscritto i collaboratori che la posizione viene registrata e perché: lo chiede la legge sulla protezione dei dati (nLPD).</p></Blocco>
      <Blocco titolo="Correzioni"><div className="griglia-campi">{numero('Giorni entro cui un tecnico può caricare o correggere', v.bollettini.giorniIndietro, (n) => metti('bollettini', { giorniIndietro: n }), { max: 366 })}</div></Blocco></>,
    archivio: <>
      <Blocco titolo="Archivio comune">{spunta(v.bollettini.archivioTecnici, (x) => metti('bollettini', { archivioTecnici: x }), 'I tecnici possono aprire l’archivio', 'Vedono i bollettini messi nelle cartelle, anche quelli dei colleghi, senza poterli cambiare.')}</Blocco>
      {s.telefoni && <><CartellaPc /><CopiaDiSicurezza /></>}</>,
    orario: <Blocco titolo="Orario di lavoro" sotto={`Settimana normale di ${ore(tot)}. Il CCL della tecnica della costruzione prevede 40 ore.`}>
        <div className="griglia-campi" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(5.25rem, 1fr))' }}>{GIORNI.map((g, i) => <Campo key={g} nome={g.replace(/^./, (c) => c.toUpperCase())}>{(id) => <input id={id} inputMode="decimal" value={giorni[i]} onChange={(e) => { setToccato(true); setGiorni(giorni.map((x, j) => (j === i ? e.target.value : x))); }} />}</Campo>)}</div>
        <label className="spunta"><input type="checkbox" checked={v.orario.pausaAuto.attiva} onChange={(e) => metti('orario', { pausaAuto: { ...v.orario.pausaAuto, attiva: e.target.checked } })} /><span>Togli la pausa di mezzogiorno se il bollettino dice solo “8–17”</span></label>
        {v.orario.pausaAuto.attiva && <div className="griglia-campi">
          {(['dalle', 'alle'] as const).map((k) => <Campo key={k} nome={k === 'dalle' ? 'Pausa dalle' : 'Pausa alle'}>{(id) => <input id={id} type="time" required value={v.orario.pausaAuto[k]} onChange={(e) => { const p = { ...v.orario.pausaAuto, [k]: e.target.value }; metti('orario', { pausaAuto: { ...p, minuti: p.dalle && p.alle ? Math.max(0, inMinuti(p.alle) - inMinuti(p.dalle)) : p.minuti } }); }} />}</Campo>)}
          {numero('Minuti tolti', v.orario.pausaAuto.minuti, (n) => metti('orario', { pausaAuto: { ...v.orario.pausaAuto, minuti: n } }), { max: 180 })}</div>}
        <div className="griglia-campi"><Campo nome="Arrotonda il totale del giorno">{(id) => <select id={id} value={v.orario.arrotondamento} onChange={(e) => metti('orario', { arrotondamento: +e.target.value as 0 })}><option value={0}>Non arrotondare</option><option value={5}>Ai 5 minuti</option><option value={15}>Al quarto d’ora</option><option value={30}>Alla mezz’ora</option></select>}</Campo>
          {numero('Contatore A, ore oltre la settimana normale', v.orario.contatoreA / 60, (n) => metti('orario', { contatoreA: Math.round(n * 60) }), { passo: .5, aiuto: 'CCL: 5 ore, dalla 41a alla 45a.' })}{numero('Massimo legale a settimana', v.orario.massimoSettimana / 60, (n) => metti('orario', { massimoSettimana: Math.round(n * 60) }), { passo: .5, aiuto: 'Legge sul lavoro: 50 ore per l’artigianato.' })}</div></Blocco>,
    supplementi: <><Blocco titolo="Supplementi in percento"><div className="griglia-campi">{numero('Oltre la 45a ora', v.supplementi.contatoreB, (n) => metti('supplementi', { contatoreB: n }), { max: 300 })}{numero('Sera, 20–23', v.supplementi.serale, (n) => metti('supplementi', { serale: n }), { max: 300, aiuto: 'Solo dopo 8 ore nella giornata.' })}{numero('Notte, 23–6', v.supplementi.notturno, (n) => metti('supplementi', { notturno: n }), { max: 300 })}{numero('Domenica e feste', v.supplementi.festivo, (n) => metti('supplementi', { festivo: n }), { max: 300 })}</div><p className="tenue">I valori proposti sono quelli del CCL 2025–2028. Falli confermare alla tua fiduciaria.</p></Blocco><Blocco titolo="Feste pagate in Ticino"><p className="tenue">Le prime nove sono parificate alla domenica e pagate. Spunta le altre solo se da voi non si lavora e il giorno è pagato.</p><div className="griglia-campi" style={{ gap: '0 1rem' }}>{(Object.keys(FESTE) as ChiaveFesta[]).sort((a, b) => +FESTE_PARIFICATE.includes(b) - +FESTE_PARIFICATE.includes(a)).map((k) => <label key={k} className="spunta"><input type="checkbox" checked={v.orario.festePagate.includes(k)} onChange={(e) => metti('orario', { festePagate: e.target.checked ? [...v.orario.festePagate, k] : v.orario.festePagate.filter((x) => x !== k) })} />{FESTE[k]}</label>)}</div></Blocco></>,
    pranzi: <Blocco titolo="Rimborso dei pranzi"><p className="tenue">CHF per ogni pranzo, secondo dove è stato fatto. Con 0 si contano i pranzi senza calcolare un rimborso. Al ristorante non si rimborsa chi non ha pagato: se in “Pagato da” c’è la ditta, il cliente o un collega, quel pranzo vale 0.</p><div className="griglia-campi">{(Object.keys(LUOGHI_PRANZO) as LuogoPranzo[]).map((l) => <div key={l}>{numero(LUOGHI_PRANZO[l], v.pranzi[l], (n) => metti('pranzi', { [l]: n }), { max: 200, passo: .05 })}</div>)}</div></Blocco>,
  };
  return (
    <div className="con-schede">
      <nav className="schede" aria-label="Impostazioni">{(Object.keys(SCHEDE) as Scheda[]).map((k) => <button key={k} type="button" aria-current={k === scheda ? 'page' : undefined} onClick={() => vai(`/impostazioni?scheda=${k}`, true)}>{SCHEDE[k]}</button>)}</nav>
      <form onSubmit={salva}>{pagine[scheda]}
        {toccato && <div className="registra ferma"><Bottone onClick={() => { setToccato(false); setV(d); setGiorni(d.orario.standard.map((m) => (m ? oreDecimali(m) : ''))); }}>Lascia com’era</Bottone><Bottone tono="primario" type="submit" attesa={attesa}>Salva le impostazioni</Bottone></div>}</form>
    </div>
  );
}

export function Blocco({ titolo, sotto, stato, children }: { titolo: string; sotto?: ReactNode; stato?: ReactNode; children: ReactNode }) {
  return <section className="blocco"><div className="titolo-riga"><h2>{titolo}</h2>{stato}</div>{sotto && <p className="tenue">{sotto}</p>}{children}</section>;
}

/** Il foglio di carta della ditta, caricato una volta: da lì vengono logo e intestazione, e il PDF esce uguale. */
function FoglioDitta() {
  const s = useSessione(), { attesa, esegui } = useAzione();
  const carica = (f: File | undefined) => f && esegui(async () => {
    if (!ePdf(f)) throw new Error('Serve il PDF del bollettino vuoto, non una foto.');
    const { righe, logo } = await leggiModello(f), d = new FormData();
    d.append('foglio', f, 'foglio.pdf'); if (logo) d.append('logo', logo, 'logo.png'); d.append('righe', JSON.stringify(righe));
    await chiama('PUT', '/impostazioni/modello', d); rinfresca();
  }, 'Foglio caricato: da ora i bollettini escono così');
  return (
    <Blocco titolo="Bollettino di carta" stato={<Etichetta tono={s.modello ? 'fatto' : 'manca'}>{s.modello ? 'caricato' : 'da caricare'}</Etichetta>} sotto="Carica una volta il PDF del bollettino vuoto: il modulo da compilare e il PDF per il cliente prendono il vostro logo e la vostra intestazione.">
      {s.modello && <div className="bc"><div className="bc-foglio" style={{ paddingBottom: '1.25rem' }}><TestaFoglio /></div></div>}
      <div className="fila"><label className={`bottone ${s.modello ? 'secondario' : 'primario'}`}><FileUp size={18} aria-hidden />{attesa ? 'Leggo il foglio…' : s.modello ? 'Carica un foglio nuovo' : 'Carica il PDF del bollettino'}<input className="solo-lettori" type="file" accept="application/pdf,.pdf" disabled={attesa} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void carica(f); }} /></label>
        {s.modello && <Bottone tono="testo" attesa={attesa} onClick={() => void esegui(async () => { await chiama('DELETE', '/impostazioni/modello'); rinfresca(); }, 'Foglio tolto')}>Togli</Bottone>}</div>
    </Blocco>
  );
}

function LetturaAutomatica({ d, children }: { d: DatiImpostazioni; children: ReactNode }) {
  const s = useSessione(), [chiave, setChiave] = useState(''), { attesa, esegui } = useAzione(), attiva = d.chiaveAi.attiva;
  const salva = (k: string) => esegui(async () => { await chiama('PUT', '/impostazioni/chiave-ai', { chiave: k }); setChiave(''); rinfresca(); }, k ? 'Chiave verificata: la lettura è attiva' : 'Lettura automatica spenta');
  return (
    <Blocco titolo="Lettura automatica dei bollettini" stato={<Etichetta tono={attiva ? 'fatto' : 'manca'}>{attiva ? 'attiva' : 'spenta'}</Etichetta>} sotto="Foto e PDF dei bollettini di carta vengono letti e il bollettino si compila da solo: cliente, via, lavoro, materiale e ore.">
      {s.demo ? <p>In questa prova la lettura è già attiva.</p> : <>
        <p>Li legge Claude, il servizio di intelligenza artificiale di Anthropic. Serve una chiave, che si crea su <a href="https://platform.claude.com" target="_blank" rel="noreferrer">platform.claude.com</a> e si paga a consumo: qualche centesimo a bollettino.</p>
        {d.chiaveAi.origine === 'ambiente' ? <p className="tenue">La chiave è impostata sul server.</p> : <div className="fila" style={{ alignItems: 'end' }}><div style={{ flex: '1 1 16rem' }}><Campo nome={attiva ? 'Cambia la chiave' : 'Chiave'}>{(id) => <input id={id} type="password" autoComplete="off" placeholder="sk-ant-…" value={chiave} onChange={(e) => setChiave(e.target.value)} />}</Campo></div><Bottone tono="primario" disabled={!chiave.trim()} attesa={attesa} onClick={() => salva(chiave.trim())}>Verifica e attiva</Bottone>{attiva && <Bottone onClick={() => salva('')}>Spegni</Bottone>}</div>}</>}
      {children}
      {!s.demo && <p className="tenue">I fogli contengono nomi e indirizzi dei clienti e vengono elaborati all’estero: indicalo nella vostra informativa sulla protezione dei dati (nLPD).</p>}
    </Blocco>
  );
}

const CASELLE: Record<string, { nome: string; server: string; porta: number; nota?: string }> = {
  infomaniak: { nome: 'Infomaniak', server: 'mail.infomaniak.com', porta: 465, nota: 'Con la verifica in due passaggi serve una password per applicazioni, che si crea nel Manager di Infomaniak.' },
  hostpoint: { nome: 'Hostpoint', server: 'asmtp.mail.hostpoint.ch', porta: 465 },
  bluewin: { nome: 'Bluewin (Swisscom)', server: 'smtpauths.bluewin.ch', porta: 465 },
  gmail: { nome: 'Gmail o Google Workspace', server: 'smtp.gmail.com', porta: 465, nota: 'La password normale non va: attiva la verifica in due passaggi e crea una password per le app nel tuo account Google.' },
  microsoft: { nome: 'Outlook o Microsoft 365', server: 'smtp.office365.com', porta: 587, nota: 'Microsoft sta chiudendo l’invio con la sola password da altri programmi: può non funzionare. In quel caso usa un’altra casella della ditta.' },
  altro: { nome: 'Un altro', server: '', porta: 465, nota: 'Il server di posta in uscita (SMTP) te lo dice chi gestisce le email della ditta.' },
};
function Casella({ posta }: { posta: Impostazioni['posta'] }) {
  const s = useSessione(), [chi, setChi] = useState(() => Object.keys(CASELLE).find((k) => CASELLE[k].server && CASELLE[k].server === posta.server) ?? (posta.server ? 'altro' : 'infomaniak')), [v, setV] = useState({ server: posta.server || CASELLE.infomaniak.server, porta: posta.porta, utente: posta.utente, mittente: posta.mittente, password: '' }), [apri, setApri] = useState(!posta.server), { attesa, esegui } = useAzione(), c = CASELLE[chi], rif = useRef<HTMLDivElement>(null);
  const salva = (x: typeof v, fatto: string) => esegui(async () => { await chiama('PUT', '/impostazioni/posta', x); setV({ ...x, password: '' }); setApri(!x.server); rinfresca(); }, fatto);
  const collega = () => { const primo = [...rif.current!.querySelectorAll('input')].find((i) => !i.checkValidity()); if (primo) { primo.reportValidity(); return; } if (!v.password && (v.server !== posta.server || v.utente !== posta.utente)) { avvisa('Scrivi la password della casella.', 'errore'); return; } void salva(v, 'Casella collegata'); };
  return (
    <Blocco titolo="Casella della ditta" stato={<Etichetta tono={posta.server ? 'fatto' : 'manca'}>{posta.server ? 'collegata' : 'da collegare'}</Etichetta>} sotto="I bollettini partono dal vostro indirizzo, con il PDF allegato.">
      {s.demo ? <p>In questa prova le email non partono davvero.</p> : !apri ? <><p>Si spedisce da <b>{posta.mittente || posta.utente}</b>.</p><div className="fila"><Bottone onClick={() => setApri(true)}>Cambia casella</Bottone><Bottone tono="testo" attesa={attesa} onClick={() => void salva({ server: '', porta: 465, utente: '', mittente: '', password: '' }, 'Casella scollegata')}>Scollega</Bottone></div></> : <div className="pila" ref={rif} onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); collega(); } }}>
        <div className="griglia-campi">
          <Campo nome="Dove avete le email" aiuto={c.nota} largo>{(id) => <select id={id} value={chi} onChange={(e) => { const k = e.target.value; setChi(k); setV({ ...v, server: CASELLE[k].server, porta: CASELLE[k].porta }); }}>{Object.entries(CASELLE).map(([k, x]) => <option key={k} value={k}>{x.nome}</option>)}</select>}</Campo>
          {chi === 'altro' && <><Campo nome="Server di uscita (SMTP)">{(id) => <input id={id} required autoCapitalize="none" spellCheck={false} placeholder="mail.esempio.ch" value={v.server} onChange={(e) => setV({ ...v, server: e.target.value.trim() })} />}</Campo><Campo nome="Porta">{(id) => <input id={id} required type="number" min={1} max={65535} value={v.porta || ''} onChange={(e) => setV({ ...v, porta: +e.target.value })} />}</Campo></>}
          <Campo nome="Indirizzo della casella">{(id) => <input id={id} required type="email" autoComplete="off" autoCapitalize="none" value={v.utente} onChange={(e) => setV({ ...v, utente: e.target.value })} />}</Campo>
          <Campo nome="Password">{(id) => <input id={id} type="password" autoComplete="new-password" placeholder={posta.server ? 'Lascia vuoto per non cambiarla' : ''} value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} />}</Campo>
        </div>
        <div className="fila"><Bottone tono="primario" attesa={attesa} onClick={collega}>Prova e collega</Bottone>{posta.server && <Bottone onClick={() => setApri(false)}>Annulla</Bottone>}</div>
        <p className="tenue">La password resta su questo PC e serve solo a spedire.</p></div>}
    </Blocco>
  );
}

/** I bollettini anche come cartelle vere di Windows, da aprire con Esplora file o condividere in rete. */
function CartellaPc() {
  const { dati: d } = useDati<StatoArchivio>('/archivio/cartella', 20), [cartella, setCartella] = useState<string | null>(null), { attesa, esegui } = useAzione();
  useEffect(() => { if (d && cartella === null) setCartella(d.cartella || d.consigliata || ''); }, [d]);
  if (!d) return null;
  const scegli = (c: string) => esegui(async () => { await chiama('PUT', '/archivio/cartella', { cartella: c }); rinfresca(); }, c ? 'Fatto: i PDF arrivano nella cartella' : 'Cartella tolta. I file già scritti restano dove sono');
  return (
    <Blocco titolo="Cartella sul PC" stato={<Etichetta tono={d.errore ? 'avviso' : d.cartella ? 'fatto' : 'neutro'}>{d.errore ? 'non riuscita' : d.cartella ? 'attiva' : 'spenta'}</Etichetta>} sotto="MexiA tiene aggiornata una cartella di Windows con le stesse cartelle dell’archivio e un PDF per ogni bollettino, con il giorno nel nome. Può essere anche un disco di rete.">
      {d.errore && <p className="nota">{d.errore}</p>}
      <Campo nome="Cartella" aiuto={d.ultima ? `${d.documenti} documenti, aggiornata il ${new Date(d.ultima).toLocaleString('it-CH', { dateStyle: 'short', timeStyle: 'short' })}` : 'Il percorso completo, per esempio D:\\Bollettini.'}>{(id) => <input id={id} spellCheck={false} value={cartella ?? ''} onChange={(e) => setCartella(e.target.value)} />}</Campo>
      <div className="fila"><Bottone disabled={!cartella?.trim()} attesa={attesa} onClick={() => void scegli(cartella!.trim())}>{d.cartella && cartella === d.cartella ? 'Aggiorna adesso' : 'Usa questa cartella'}</Bottone>{d.cartella && <Bottone tono="testo" onClick={() => { setCartella(''); void scegli(''); }}>Non usarla più</Bottone>}</div>
      <p className="tenue">Per spostare o rinominare un bollettino fallo nell’Archivio di MexiA: qui i file si aggiornano da soli.</p>
    </Blocco>
  );
}
