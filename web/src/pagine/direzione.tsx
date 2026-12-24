import { useState } from 'react';
import { aggiungiMesi, dataBreve, GIORNI, giorniDelMese, inMinuti, leggiOre, meseDi, ore, oreDecimali } from '../../../shared/date.ts';
import { FESTE, FESTE_PARIFICATE, type ChiaveFesta } from '../../../shared/festivita.ts';
import { LUOGHI_PRANZO, MODELLI_AI, TIPI_LAVORO, type Impostazioni, type LuogoPranzo, type Report } from '../../../shared/tipi.ts';
import { chiama, rinfresca, useDati, vai } from '../api.ts';
import { Bottone, Campo, Caricamento, Etichetta, franchi, SceltaMese, Scelte, Testata, useAzione, useSessione, Vuoto } from '../ui/base.tsx';
import { CopiaDiSicurezza } from './telefoni.tsx';

// ---- report ----

const Barre = ({ righe, vuoto }: { righe: { k: string; nome: string; valore: number; testo: string; oltre?: boolean }[]; vuoto: string }) => {
  const max = Math.max(1, ...righe.map((r) => r.valore));
  return righe.length === 0 ? <Vuoto>{vuoto}</Vuoto> : <dl className="barre foglio">{righe.map((r) => <div key={r.k} title={`${r.nome}: ${r.testo}`}><dt>{r.nome}</dt><dd><i className={r.oltre ? 'oltre' : ''} style={{ width: `calc((100% - 9rem) * ${r.valore / max})` }} /><span className="num">{r.testo}</span></dd></div>)}</dl>;
};

export function PaginaReport() {
  const s = useSessione(), [periodo, setPeriodo] = useState<'mese' | 'anno'>('mese'), [mese, setMese] = useState(meseDi(s.oggi));
  const dal = periodo === 'mese' ? `${mese}-01` : `${mese.slice(0, 4)}-01-01`, al = periodo === 'mese' ? giorniDelMese(mese).at(-1)! : `${mese.slice(0, 4)}-12-31`;
  const { dati: r, errore } = useDati<Report>(`/report?dal=${dal}&al=${al}`), soldi = s.titolare;
  return (
    <main>
      <Testata titolo="Report" sotto={`Dal ${dataBreve(dal)} al ${dataBreve(al)}`}><Scelte etichetta="Periodo" valore={periodo} cambia={setPeriodo} opzioni={[{ v: 'mese', nome: 'Mese' }, { v: 'anno', nome: 'Anno' }]} />{periodo === 'mese' ? <SceltaMese mese={mese} cambia={setMese} massimo={meseDi(s.oggi)} /> : <div className="fila"><Bottone onClick={() => setMese(aggiungiMesi(`${mese}-01`, -12).slice(0, 7))}>{+mese.slice(0, 4) - 1}</Bottone><b className="num">{mese.slice(0, 4)}</b><Bottone disabled={mese.slice(0, 4) >= s.oggi.slice(0, 4)} onClick={() => setMese(aggiungiMesi(`${mese}-01`, 12).slice(0, 7))}>{+mese.slice(0, 4) + 1}</Bottone></div>}</Testata>
      {!r ? <Caricamento errore={errore} /> : r.minuti === 0 ? <Vuoto>Nessuna ora registrata in questo periodo.</Vuoto> : <>
        <div className="cifre"><div className="cifra"><span>Ore registrate</span><b>{ore(r.minuti)}</b></div><div className="cifra"><span>Bollettini</span><b>{r.bollettini}</b></div>{soldi && <div className="cifra"><span>Costo del lavoro</span><b>{franchi(r.perPersona.reduce((t, x) => t + (x.costo ?? 0), 0))}</b></div>}</div>
        <div className="due">
          <section><h2>Ore per persona</h2><Barre vuoto="Nessuna ora." righe={r.perPersona.map((x) => ({ k: String(x.id), nome: s.nome(x.id), valore: x.minuti, testo: ore(x.minuti) }))} /></section>
          <section><h2>Ore per tipo di lavoro</h2><Barre vuoto="Nessuna ora." righe={r.perTipo.map((x) => ({ k: x.tipo, nome: x.tipo === 'interno' ? 'Senza bollettino' : TIPI_LAVORO[x.tipo], valore: x.minuti, testo: ore(x.minuti) }))} /></section>
        </div>
        {r.perCommessa.length > 0 && <section><h2>Commesse</h2><Barre vuoto="" righe={r.perCommessa.map((x) => ({ k: String(x.id), nome: `${x.codice} ${x.descrizione}`, valore: x.minuti, testo: `${ore(x.minuti)}${soldi && x.costo ? `, ${franchi(x.costo)}` : ''}` }))} /></section>}
        <section><h2>Clienti</h2>{r.perCliente.length === 0 ? <Vuoto>Nessun bollettino nel periodo.</Vuoto> : <div className="scorri"><table><thead><tr><th>Cliente</th><th className="n">Bollettini</th><th className="n">Ore</th>{soldi && <><th className="n">Costo del lavoro</th><th className="n">Materiale</th><th className="n">Manodopera a tariffa</th></>}</tr></thead><tbody>{r.perCliente.map((x) => <tr key={x.id ?? x.nome} className={x.id ? 'apre' : ''} onClick={() => x.id && vai(`/clienti?id=${x.id}`)}><td>{x.nome}</td><td className="n">{x.bollettini}</td><td className="n">{oreDecimali(x.minuti)}</td>{soldi && <><td className="n">{franchi(x.costo ?? 0)}</td><td className="n">{x.materiali ? franchi(x.materiali) : ''}</td><td className="n">{x.ricavo ? franchi(x.ricavo) : ''}</td></>}</tr>)}</tbody></table></div>}
          {soldi && <p className="tenue" style={{ marginTop: '.6rem' }}>Il costo usa il costo orario di ogni persona, la manodopera a tariffa quella del cliente. Dove mancano, la casella resta vuota o a zero.</p>}</section>
      </>}
    </main>
  );
}

// ---- impostazioni ----

type DatiImpostazioni = Impostazioni & { chiaveAi: { attiva: boolean; origine: 'ambiente' | 'impostazioni' | null } };
export function PaginaImpostazioni() {
  const { dati, errore } = useDati<DatiImpostazioni>('/impostazioni');
  return <main style={{ maxWidth: '54rem' }}><Testata titolo="Impostazioni" />{dati ? <ModuloImpostazioni d={dati} /> : <Caricamento errore={errore} />}</main>;
}

function ModuloImpostazioni({ d }: { d: DatiImpostazioni }) {
  const s = useSessione(), [v, setV] = useState<Impostazioni>(d), [giorni, setGiorni] = useState(d.orario.standard.map((m) => (m ? oreDecimali(m) : ''))), [chiave, setChiave] = useState(''), { attesa, esegui } = useAzione(), ai = useAzione();
  const metti = <K extends keyof Impostazioni>(k: K, x: Partial<Impostazioni[K]>) => setV({ ...v, [k]: { ...v[k], ...x } });
  const numero = (nome: string, valore: number, cambia: (n: number) => void, p: { aiuto?: string; max?: number; passo?: number } = {}) => <Campo nome={nome} aiuto={p.aiuto}>{(id) => <input id={id} type="number" min={0} max={p.max} step={p.passo ?? 1} inputMode="decimal" required value={Number.isNaN(valore) ? '' : valore} onChange={(e) => cambia(e.target.valueAsNumber)} />}</Campo>;
  const testo = (nome: string, k: keyof Impostazioni['azienda'], largo = false) => <Campo nome={nome} largo={largo}>{(id) => <input id={id} value={v.azienda[k]} onChange={(e) => metti('azienda', { [k]: e.target.value })} />}</Campo>;
  const salva = (e: React.FormEvent) => { e.preventDefault(); void esegui(async () => {
    const standard = giorni.map((g) => (g.trim() ? leggiOre(g) : 0));
    if (standard.some((m) => m === null)) throw new Error('Non capisco le ore di un giorno: scrivi per esempio 8 oppure 8.5.');
    const { chiaveAi: _, ...resto } = v as DatiImpostazioni;
    await chiama('PUT', '/impostazioni', { ...resto, orario: { ...v.orario, standard } }); rinfresca();
  }, 'Impostazioni salvate'); };
  const salvaChiave = (k: string) => ai.esegui(async () => { await chiama('PUT', '/impostazioni/chiave-ai', { chiave: k }); setChiave(''); rinfresca(); }, k ? 'Chiave verificata: la lettura è attiva' : 'Lettura automatica spenta');
  const tot = giorni.reduce((t, g) => t + (g.trim() ? leggiOre(g) ?? 0 : 0), 0);
  return (
    <form className="pila" style={{ gap: '1.75rem' }} onSubmit={salva}>
      <div className="foglio pila"><div className="titolo-riga"><h2>Lettura automatica dei bollettini</h2><Etichetta tono={d.chiaveAi.attiva ? 'fatto' : 'manca'}>{d.chiaveAi.attiva ? 'attiva' : 'spenta'}</Etichetta></div>
        {s.demo ? <p>In questa prova la lettura è già attiva.</p> : <>
          <p>Le foto le legge Claude, il servizio di intelligenza artificiale di Anthropic. Serve una chiave, che si crea su platform.claude.com: ogni bollettino costa qualche centesimo.</p>
          {d.chiaveAi.origine === 'ambiente' ? <p className="tenue">La chiave è impostata sul server.</p> : <div className="fila" style={{ alignItems: 'end' }}><div style={{ flex: '1 1 16rem' }}><Campo nome={d.chiaveAi.attiva ? 'Cambia la chiave' : 'Chiave'}>{(id) => <input id={id} type="password" autoComplete="off" placeholder="sk-ant-…" value={chiave} onChange={(e) => setChiave(e.target.value)} />}</Campo></div><Bottone tono="primario" disabled={!chiave.trim()} attesa={ai.attesa} onClick={() => salvaChiave(chiave.trim())}>Verifica e attiva</Bottone>{d.chiaveAi.attiva && <Bottone onClick={() => salvaChiave('')}>Spegni</Bottone>}</div>}
          <div className="griglia-campi"><Campo nome="Modello">{(id) => <select id={id} value={v.ai.modello} onChange={(e) => metti('ai', { modello: e.target.value })}>{Object.entries(MODELLI_AI).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>}</Campo></div>
          <p className="tenue">Le foto contengono nomi e indirizzi dei clienti e vengono elaborate all’estero: indicalo nella tua informativa sulla protezione dei dati (nLPD).</p></>}
        <label className="spunta"><input type="checkbox" checked={v.bollettini.registrazioneAutomatica} onChange={(e) => metti('bollettini', { registrazioneAutomatica: e.target.checked })} /><span>Metti subito le ore nel mensile quando la lettura è sicura<small style={{ display: 'block' }}>Se data, ore o nomi sono dubbi, prima chiede conferma a chi ha fatto la foto.</small></span></label>
        <div className="griglia-campi">{numero('Giorni entro cui un tecnico può caricare o correggere', v.bollettini.giorniIndietro, (n) => metti('bollettini', { giorniIndietro: n }), { max: 366 })}</div>
      </div>

      {s.telefoni && <CopiaDiSicurezza />}

      <div className="foglio pila"><h2>Azienda</h2><div className="griglia-campi">{testo('Nome', 'nome', true)}{testo('Indirizzo', 'indirizzo', true)}{testo('Numero IDI', 'idi')}{testo('Telefono', 'telefono')}{testo('Email', 'email')}</div></div>

      <div className="foglio pila"><h2>Orario di lavoro</h2><p className="tenue">Settimana normale di {ore(tot)}. Il CCL della tecnica della costruzione prevede 40 ore.</p>
        <div className="griglia-campi" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(5.25rem, 1fr))' }}>{GIORNI.map((g, i) => <Campo key={g} nome={g.replace(/^./, (c) => c.toUpperCase())}>{(id) => <input id={id} inputMode="decimal" value={giorni[i]} onChange={(e) => setGiorni(giorni.map((x, j) => (j === i ? e.target.value : x)))} />}</Campo>)}</div>
        <label className="spunta"><input type="checkbox" checked={v.orario.pausaAuto.attiva} onChange={(e) => metti('orario', { pausaAuto: { ...v.orario.pausaAuto, attiva: e.target.checked } })} /><span>Togli la pausa di mezzogiorno se il bollettino dice solo “8–17”</span></label>
        {v.orario.pausaAuto.attiva && <div className="griglia-campi">
          {(['dalle', 'alle'] as const).map((k) => <Campo key={k} nome={k === 'dalle' ? 'Pausa dalle' : 'Pausa alle'}>{(id) => <input id={id} type="time" required value={v.orario.pausaAuto[k]} onChange={(e) => { const p = { ...v.orario.pausaAuto, [k]: e.target.value }; metti('orario', { pausaAuto: { ...p, minuti: p.dalle && p.alle ? Math.max(0, inMinuti(p.alle) - inMinuti(p.dalle)) : p.minuti } }); }} />}</Campo>)}
          {numero('Minuti tolti', v.orario.pausaAuto.minuti, (n) => metti('orario', { pausaAuto: { ...v.orario.pausaAuto, minuti: n } }), { max: 180 })}</div>}
        <div className="griglia-campi"><Campo nome="Arrotonda il totale del giorno">{(id) => <select id={id} value={v.orario.arrotondamento} onChange={(e) => metti('orario', { arrotondamento: +e.target.value as 0 })}><option value={0}>Non arrotondare</option><option value={5}>Ai 5 minuti</option><option value={15}>Al quarto d’ora</option><option value={30}>Alla mezz’ora</option></select>}</Campo>
          {numero('Contatore A, ore oltre la settimana normale', v.orario.contatoreA / 60, (n) => metti('orario', { contatoreA: Math.round(n * 60) }), { passo: .5, aiuto: 'CCL: 5 ore, dalla 41a alla 45a.' })}{numero('Massimo legale a settimana', v.orario.massimoSettimana / 60, (n) => metti('orario', { massimoSettimana: Math.round(n * 60) }), { passo: .5, aiuto: 'Legge sul lavoro: 50 ore per l’artigianato.' })}</div></div>

      <div className="foglio pila"><h2>Supplementi in percento</h2><div className="griglia-campi">{numero('Oltre la 45a ora', v.supplementi.contatoreB, (n) => metti('supplementi', { contatoreB: n }), { max: 300 })}{numero('Sera, 20–23', v.supplementi.serale, (n) => metti('supplementi', { serale: n }), { max: 300, aiuto: 'Solo dopo 8 ore nella giornata.' })}{numero('Notte, 23–6', v.supplementi.notturno, (n) => metti('supplementi', { notturno: n }), { max: 300 })}{numero('Domenica e feste', v.supplementi.festivo, (n) => metti('supplementi', { festivo: n }), { max: 300 })}</div><p className="tenue">I valori proposti sono quelli del CCL 2025–2028. Falli confermare alla tua fiduciaria.</p></div>

      <div className="foglio pila"><h2>Feste pagate in Ticino</h2><p className="tenue">Le prime nove sono parificate alla domenica e pagate. Spunta le altre solo se da voi non si lavora e il giorno è pagato.</p><div className="griglia-campi" style={{ gap: '0 1rem' }}>{(Object.keys(FESTE) as ChiaveFesta[]).sort((a, b) => +FESTE_PARIFICATE.includes(b) - +FESTE_PARIFICATE.includes(a)).map((k) => <label key={k} className="spunta"><input type="checkbox" checked={v.orario.festePagate.includes(k)} onChange={(e) => metti('orario', { festePagate: e.target.checked ? [...v.orario.festePagate, k] : v.orario.festePagate.filter((x) => x !== k) })} />{FESTE[k]}</label>)}</div></div>

      <div className="foglio pila"><h2>Rimborso dei pranzi</h2><p className="tenue">CHF per ogni pranzo, secondo dove è stato fatto. Con 0 si contano i pranzi senza calcolare un rimborso. Al ristorante non si rimborsa chi non ha pagato: se in “Pagato da” c’è la ditta, il cliente o un collega, quel pranzo vale 0.</p><div className="griglia-campi">{(Object.keys(LUOGHI_PRANZO) as LuogoPranzo[]).map((l) => <div key={l}>{numero(LUOGHI_PRANZO[l], v.pranzi[l], (n) => metti('pranzi', { [l]: n }), { max: 200, passo: .05 })}</div>)}</div></div>
      <div className="fila" style={{ position: 'sticky', bottom: 0, background: 'var(--fondo)', padding: '.75rem 0', justifyContent: 'flex-end' }}><Bottone tono="primario" type="submit" attesa={attesa}>Salva le impostazioni</Bottone></div>
    </form>
  );
}

// ---- registro ----

// Nel registro restano le parole di quando è stato scritto; a schermo si usano quelle dei menu.
const PAROLE: Record<string, string> = { intervento: 'appuntamento', utente: 'persona', approvato: 'confermato', 'approvazione tolta': 'conferma tolta' };
const parola = (x: string) => PAROLE[x] ?? x;
interface Voce { id: number; quando: string; utente_id: number | null; azione: string; oggetto: string; oggetto_id: number | null; dettagli: unknown }
export function PaginaRegistro() {
  const s = useSessione(), [prima, setPrima] = useState<number | null>(null), { dati, errore } = useDati<Voce[]>(`/registro${prima ? `?prima=${prima}` : ''}`);
  return (
    <main>
      <Testata titolo="Registro" sotto="Chi ha cambiato che cosa. Non si può modificare." />
      {!dati ? <Caricamento errore={errore} /> : dati.length === 0 ? <Vuoto>Ancora niente.</Vuoto> : <div className="scorri"><table><thead><tr><th>Quando</th><th>Chi</th><th>Che cosa</th></tr></thead><tbody>{dati.map((r) => <tr key={r.id}><td className="num" style={{ whiteSpace: 'nowrap' }}>{new Date(r.quando).toLocaleString('it-CH', { dateStyle: 'short', timeStyle: 'short' })}</td><td>{r.utente_id ? s.nome(r.utente_id) : 'Lettura automatica'}</td><td>{r.oggetto === 'bollettino' && r.oggetto_id ? <a href={`/bollettini/${r.oggetto_id}`} onClick={(e) => { e.preventDefault(); vai(`/bollettini/${r.oggetto_id}`); }}>{r.oggetto} {r.oggetto_id}</a> : parola(r.oggetto)} {parola(r.azione)}{r.dettagli != null && <details><summary>Dettagli</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: '.875rem', margin: 0 }}>{JSON.stringify(r.dettagli, null, 1)}</pre></details>}</td></tr>)}</tbody></table></div>}
      <div className="fila" style={{ marginTop: '1rem' }}>{prima && <Bottone onClick={() => setPrima(null)}>Più recenti</Bottone>}{dati?.length === 100 && <Bottone onClick={() => setPrima(dati.at(-1)!.id)}>Più vecchi</Bottone>}</div>
    </main>
  );
}
