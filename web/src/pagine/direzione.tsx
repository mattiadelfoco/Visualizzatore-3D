import { useState } from 'react';
import { aggiungiMesi, dataBreve, giorniDelMese, meseDi, ore, oreDecimali } from '../../../shared/date.ts';
import { TIPI_LAVORO, type Report } from '../../../shared/tipi.ts';
import { useDati, vai } from '../api.ts';
import { Bottone, Caricamento, franchi, SceltaMese, Scelte, Testata, useSessione, Vuoto } from '../ui/base.tsx';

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
