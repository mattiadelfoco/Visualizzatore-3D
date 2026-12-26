// Il bollettino di lavoro com'è sulla carta: stesso ordine, stesse scritte, stesse righe. Lo usano chi compila e chi legge.
import { useEffect, useLayoutEffect, useRef, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { dataBreve, ore, oreDecimali } from '../../../shared/date.ts';
import { TIPI_ORA, type Bollettino, type Materiale } from '../../../shared/tipi.ts';
import { useSessione } from './base.tsx';
import { useFoto } from './pezzi.tsx';
import { ambiente } from '../ambiente.ts';

export const RIGHE = 18;
export const AVVERTENZA = 'N.B. Nelle ore di lavoro è conteggiato il tempo di viaggio dal nostro magazzino e ritorno, ed eventuali viaggi per acquisto materiale. Il cliente dichiara, quindi, di accettare il lavoro eseguito e il relativo rapporto di lavoro.';

/** "2 pz", "3,5 m" o anche solo "q.b.": sul foglio la quantità è una casella sola. */
export const leggiQuantita = (t: string): Pick<Materiale, 'quantita' | 'um'> => { const m = /^\s*(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(t); return m ? { quantita: +m[1].replace(',', '.'), um: m[2].trim().slice(0, 12) || 'pz' } : { quantita: 0, um: t.trim().slice(0, 12) || 'pz' }; };
export const scriviQuantita = (m: Pick<Materiale, 'quantita' | 'um'>) => (m.quantita ? `${String(m.quantita).replace('.', ',')}${m.um && m.um !== 'pz' ? ` ${m.um}` : ''}` : m.um !== 'pz' ? m.um : '');

export function TestaFoglio() {
  const s = useSessione(), logo = s.modello ? ambiente.urlFoto(`/modello/logo`) : null, r = s.recapiti, righe = s.modello?.righe.length ? s.modello.righe : [r.indirizzo, r.email, r.telefono].filter(Boolean);
  return (
    <header className="bc-testa">
      {logo ? <img src={logo.startsWith('blob:') ? logo : `${logo}?v=${s.modello!.versione}`} alt={s.azienda} onError={(e) => { e.currentTarget.replaceWith(Object.assign(document.createElement('span'), { className: 'nome', textContent: s.azienda })); }} /> : <span className="nome">{s.azienda}</span>}
      <div>{righe.map((x, i) => (i === 0 && s.modello ? <b key={x}>{x}</b> : <span key={x}>{x}</span>))}</div>
    </header>
  );
}
export const NomeCampo = ({ children, forte, incerto, per }: { children: ReactNode; forte?: boolean; incerto?: boolean; per?: string }) => <label className={`bc-nome ${forte ? 'forte' : ''}`} htmlFor={per}>{children}{incerto && <span className="controlla">controlla</span>}</label>;

/** Si scrive su righe, come a mano, e le righe crescono con il testo. */
export function Rigato({ valore, cambia, minimo, ...p }: { valore: string; cambia: (v: string) => void; minimo: number } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'>) {
  const rif = useRef<HTMLTextAreaElement>(null);
  const misura = () => { const t = rif.current; if (!t) return; t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px`; };
  useLayoutEffect(misura, [valore]);
  useEffect(() => { const o = new ResizeObserver(misura); o.observe(rif.current!.parentElement!); return () => o.disconnect(); }, []);
  return <textarea ref={rif} rows={minimo} className="rigato" style={{ ['--n' as string]: minimo }} value={valore} onChange={(e) => cambia(e.target.value)} {...p} />;
}

const Scritto = ({ nome, children }: { nome: string; children: ReactNode }) => <div className="bc-campo"><span className="bc-nome">{nome}</span><span className="riga">{children || ' '}</span></div>;
const Righe = ({ nome, testo, minimo }: { nome: string; testo: string; minimo: number }) => <div className="bc-campo"><span className="bc-nome forte">{nome}</span><div className="rigato" style={{ ['--n' as string]: minimo }}>{testo}</div></div>;

export function FirmaFatta({ id, nome }: { id: number; nome: string }) { const url = useFoto(id); return url ? <img src={url} alt={nome} /> : null; }

/** Il bollettino già compilato, da leggere. */
export function FoglioLetto({ b }: { b: Bollettino }) {
  const s = useSessione(), firma = b.allegati.find((a) => a.tipo === 'firma'), operaio = b.allegati.find((a) => a.tipo === 'firma_operaio'), gruppi = [...Map.groupBy(b.voci, (v) => v.utente_id)];
  // Le righe vuote in fondo servono a chi scrive a mano: qui ne bastano poche.
  const righe: (Materiale | null)[] = [...b.materiali, ...Array(Math.max(1, 5 - b.materiali.length)).fill(null)];
  return (
    <article className="bc sola-lettura" aria-label="Bollettino di lavoro"><div className="bc-foglio">
      <TestaFoglio />
      <div className="bc-titolo"><h2>BOLLETTINO DI LAVORO</h2><Scritto nome="Data">{b.data && <span className="num">{dataBreve(b.data)}</span>}</Scritto></div>
      <div className="bc-chi">
        <div><Scritto nome="Cliente">{b.cliente}</Scritto><Scritto nome="Indirizzo">{b.indirizzo && <a href={`https://map.search.ch/${encodeURIComponent(b.indirizzo)}`} target="_blank" rel="noreferrer">{b.indirizzo}</a>}</Scritto></div>
        <div><Scritto nome="Telefono">{b.telefono && <a href={`tel:${b.telefono.replace(/[^\d+]/g, '')}`}>{b.telefono}</a>}</Scritto><Scritto nome="E-mail">{b.email && <a href={`mailto:${b.email}`}>{b.email}</a>}</Scritto></div>
      </div>
      <Righe nome="Oggetto dell’intervento" testo={b.descrizione} minimo={2} />
      <div className="bc-tabella lunga"><div><span>QTÀ</span><span>DESCRIZIONE MATERIALE</span></div>{righe.map((m, i) => <div key={i}><span className="scritto num">{m && scriviQuantita(m)}</span><span className="scritto">{m?.descrizione}</span></div>)}</div>
      <Righe nome="Note" testo={b.note} minimo={1} />
      <div className="bc-mano"><header><b>MANODOPERA</b><span className="somma">ORE <output>{oreDecimali(b.minuti)}</output></span></header>
        <div className="bc-persone">{gruppi.map(([u, vv]) => <div key={u} className="bc-persona"><div className="capo"><span>{s.nome(u)}</span><span className="num">{ore(vv.reduce((t, v) => t + v.minuti, 0))}</span></div>
          <small className="num">{vv.map((v) => [v.inizio && `${v.inizio}–${v.fine}`, v.pausa_min ? `meno ${v.pausa_min} min` : '', v.tipo === 'lavoro' ? '' : `${TIPI_ORA[v.tipo].toLowerCase()}${v.inizio ? '' : ` ${ore(v.minuti)}`}`].filter(Boolean).join(' ')).filter(Boolean).join(', ')}</small></div>)}</div></div>
      <div className="bc-firme">
        <div className="bc-firma"><div className="spazio">{operaio && <FirmaFatta id={operaio.id} nome="Firma dell’operaio" />}</div><div className="sotto">Firma operaio</div></div>
        <div className="bc-firma"><div className="spazio">{firma && <FirmaFatta id={firma.id} nome="Firma del cliente" />}</div><div className="sotto">Firma cliente{b.firmatario && `: ${b.firmatario}`}</div></div>
      </div>
      <p className="bc-nb">{AVVERTENZA}</p>
    </div></article>
  );
}
