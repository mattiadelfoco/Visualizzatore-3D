import { Plus } from 'lucide-react';
import { useState } from 'react';
import { dataBreve, ore } from '../../../shared/date.ts';
import type { Cliente, Commessa, Impianto, Mezzo, Scadenza } from '../../../shared/tipi.ts';
import { chiama, rinfresca, useDati, useRotta, vai } from '../api.ts';
import { Bottone, Caricamento, Etichetta, Link, Testata, useAzione, useSessione, Vuoto } from '../ui/base.tsx';
import { Modulo } from '../ui/modulo.tsx';
import { Scade } from './ufficio.tsx';

const salvaIn = (percorso: string, id?: number) => (v: Record<string, any>) => chiama(id ? 'PUT' : 'POST', `/${percorso}${id ? `/${id}` : ''}`, v);
const eliminaDa = (percorso: string, id?: number) => (id ? () => chiama('DELETE', `/${percorso}/${id}`) : undefined);

// ---- clienti e impianti ----

const TIPI_CLIENTE = { privato: 'Privato', azienda: 'Azienda', condominio: 'Condominio o PPP', ente: 'Ente pubblico' };
const IMPIANTI = ['Caldaia a gas', 'Caldaia a gasolio', 'Pompa di calore', 'Boiler', 'Addolcitore', 'Impianto solare', 'Impianto sanitario', 'Ventilazione'];

export function PaginaClienti() {
  const { query } = useRotta(), id = +(query.get('id') ?? 0), { dati: clienti, errore } = useDati<Cliente[]>('/clienti'), [q, setQ] = useState(''), [modulo, setModulo] = useState<Partial<Cliente> | null>(null);
  const uno = clienti?.find((c) => c.id === id), parole = q.toLowerCase().split(/\s+/).filter(Boolean);
  const visti = (clienti ?? []).filter((c) => parole.every((p) => `${c.nome} ${c.indirizzo} ${c.citta}`.toLowerCase().includes(p)));
  return (
    <main>
      {uno ? <SchedaCliente c={uno} modifica={() => setModulo(uno)} /> : <>
        <Testata titolo="Clienti" sotto={clienti && `${clienti.length} in anagrafica`}><Bottone tono="primario" onClick={() => setModulo({})}><Plus size={18} aria-hidden />Cliente</Bottone></Testata>
        <input className="semplice" style={{ maxWidth: '24rem', marginBottom: '1rem' }} type="search" placeholder="Cerca nome o indirizzo" aria-label="Cerca" value={q} onChange={(e) => setQ(e.target.value)} />
        {!clienti ? <Caricamento errore={errore} /> : visti.length === 0 ? <Vuoto>{q ? 'Nessun cliente trovato.' : 'Aggiungi i clienti: la lettura dei bollettini li riconosce anche se il nome è scritto male.'}</Vuoto> : <div className="scorri"><table><thead><tr><th>Nome</th><th>Tipo</th><th>Indirizzo</th><th>Telefono</th></tr></thead><tbody>{visti.map((c) => <tr key={c.id} className="apre" onClick={() => vai(`/clienti?id=${c.id}`)}><td><button type="button" className="nudo">{c.nome}</button>{!c.attivo && <> <Etichetta tono="neutro">non attivo</Etichetta></>}</td><td>{TIPI_CLIENTE[c.tipo]}</td><td>{[c.indirizzo, c.citta].filter(Boolean).join(', ')}</td><td className="num">{c.telefono}</td></tr>)}</tbody></table></div>}
      </>}
      {modulo && <Modulo larga titolo={modulo.id ? 'Modifica cliente' : 'Nuovo cliente'} chiudi={() => setModulo(null)} iniziali={{ nome: '', tipo: 'privato', indirizzo: '', citta: '', telefono: '', email: '', note: '', tariffa: null, attivo: true, ...modulo }}
        campi={[{ k: 'nome', nome: 'Nome', obbligatorio: true, largo: true }, { k: 'tipo', nome: 'Tipo', tipo: 'scelta', opzioni: Object.entries(TIPI_CLIENTE) }, { k: 'telefono', nome: 'Telefono', tipo: 'telefono' }, { k: 'indirizzo', nome: 'Via e numero' }, { k: 'citta', nome: 'NPA e località' }, { k: 'email', nome: 'Email', tipo: 'email' }, { k: 'tariffa', nome: 'Tariffa oraria, CHF', tipo: 'numero', aiuto: 'Serve al report per stimare i ricavi.' }, { k: 'note', nome: 'Note', tipo: 'area' }, { k: 'attivo', nome: 'Cliente attivo', tipo: 'si' }]}
        salva={salvaIn('clienti', modulo.id)} elimina={modulo.id ? async () => { await eliminaDa('clienti', modulo.id)!(); vai('/clienti', true); } : undefined} />}
    </main>
  );
}

function SchedaCliente({ c, modifica }: { c: Cliente; modifica: () => void }) {
  const s = useSessione(), { dati: impianti = [] } = useDati<Impianto[]>(`/impianti?cliente=${c.id}`), [modulo, setModulo] = useState<Partial<Impianto> | null>(null);
  return (
    <>
      <Testata titolo={c.nome} sotto={<Link a="/clienti">Tutti i clienti</Link>}><Bottone onClick={modifica}>Modifica</Bottone><Bottone onClick={() => vai(`/bollettini?cliente=${c.id}`)}>Vedi i bollettini</Bottone></Testata>
      <dl className="definizioni foglio"><dt>Indirizzo</dt><dd>{[c.indirizzo, c.citta].filter(Boolean).join(', ') || 'non indicato'}</dd>{c.telefono && <><dt>Telefono</dt><dd><a href={`tel:${c.telefono.replace(/[^\d+]/g, '')}`}>{c.telefono}</a></dd></>}{c.email && <><dt>Email</dt><dd><a href={`mailto:${c.email}`}>{c.email}</a></dd></>}{c.note && <><dt>Note</dt><dd>{c.note}</dd></>}</dl>
      <section><div className="titolo-riga"><h2>Impianti</h2><Bottone onClick={() => setModulo({})}><Plus size={18} aria-hidden />Impianto</Bottone></div>
        {impianti.length === 0 ? <Vuoto>Nessun impianto. Aggiungilo per ricevere l’avviso quando la manutenzione è in scadenza.</Vuoto> : <div className="scorri"><table><thead><tr><th>Impianto</th><th>Marca e modello</th><th>Dove</th><th>Ultima</th><th>Prossima</th></tr></thead><tbody>{impianti.map((i) => <tr key={i.id} className="apre" onClick={() => setModulo(i)}><td><button type="button" className="nudo">{i.tipo}</button></td><td>{[i.marca, i.modello].filter(Boolean).join(' ')}</td><td>{i.ubicazione}</td><td className="num">{i.ultima_manutenzione && dataBreve(i.ultima_manutenzione)}</td><td>{i.prossima_manutenzione && <Scade data={i.prossima_manutenzione} oggi={s.oggi} />}</td></tr>)}</tbody></table></div>}</section>
      {modulo && <Modulo larga titolo={modulo.id ? 'Modifica impianto' : 'Nuovo impianto'} chiudi={() => setModulo(null)} iniziali={{ cliente_id: c.id, tipo: '', marca: '', modello: '', matricola: '', ubicazione: '', installato_il: null, periodicita_mesi: 12, ultima_manutenzione: null, prossima_manutenzione: null, note: '', ...modulo }}
        campi={[{ k: 'tipo', nome: 'Tipo di impianto', obbligatorio: true, suggerimenti: IMPIANTI }, { k: 'ubicazione', nome: 'Dove si trova' }, { k: 'marca', nome: 'Marca' }, { k: 'modello', nome: 'Modello' }, { k: 'matricola', nome: 'Numero di serie' }, { k: 'installato_il', nome: 'Installato il', tipo: 'data' }, { k: 'periodicita_mesi', nome: 'Manutenzione ogni, mesi', tipo: 'numero', passo: 1 }, { k: 'ultima_manutenzione', nome: 'Ultima manutenzione', tipo: 'data' }, { k: 'prossima_manutenzione', nome: 'Prossima manutenzione', tipo: 'data', aiuto: 'Vuota: si calcola da sola.' }, { k: 'note', nome: 'Note', tipo: 'area' }]}
        salva={salvaIn('impianti', modulo.id)} elimina={eliminaDa('impianti', modulo.id)} />}
    </>
  );
}

// ---- commesse ----

export function PaginaCommesse() {
  const { dati, errore } = useDati<Commessa[]>('/commesse'), { dati: clienti = [] } = useDati<Cliente[]>('/clienti'), [modulo, setModulo] = useState<Partial<Commessa> | null>(null);
  return (
    <main>
      <Testata titolo="Commesse" sotto="Cantieri e lavori lunghi: le ore dei bollettini si sommano da sole"><Bottone tono="primario" onClick={() => setModulo({})}><Plus size={18} aria-hidden />Commessa</Bottone></Testata>
      {!dati ? <Caricamento errore={errore} /> : dati.length === 0 ? <Vuoto>Nessuna commessa.</Vuoto> : <div className="scorri"><table><thead><tr><th>Codice</th><th>Descrizione</th><th>Cliente</th><th className="n">Ore fatte</th><th className="n">Preventivate</th><th style={{ width: '22%' }}>Avanzamento</th><th /></tr></thead><tbody>{dati.map((c) => { const k = c.ore_preventivate ? (c.minuti ?? 0) / 60 / c.ore_preventivate : 0; return (
        <tr key={c.id} className="apre" onClick={() => setModulo(c)}><td style={{ whiteSpace: 'nowrap' }}><button type="button" className="nudo">{c.codice}</button></td><td>{c.descrizione} {c.stato === 'chiusa' && <Etichetta tono="neutro">chiusa</Etichetta>}</td><td>{c.cliente}</td><td className="n">{ore(c.minuti ?? 0)}</td><td className="n">{c.ore_preventivate ? `${c.ore_preventivate}h` : ''}</td>
          <td>{k > 0 && <div className="settimana"><div className="misura" role="img" aria-label={`${Math.round(k * 100)} per cento`}><i style={{ width: `${Math.min(100, k * 100)}%` }} className={k > 1 ? 'b' : ''} /></div><small>{Math.round(k * 100)}%{k > 1 && ', oltre il preventivo'}</small></div>}</td><td><Link a={`/bollettini?commessa=${c.id}`}>Bollettini</Link></td></tr>
      ); })}</tbody></table></div>}
      {modulo && <Modulo titolo={modulo.id ? 'Modifica commessa' : 'Nuova commessa'} chiudi={() => setModulo(null)} iniziali={{ codice: '', descrizione: '', cliente_id: null, indirizzo: '', stato: 'aperta', ore_preventivate: null, ...modulo }}
        campi={[{ k: 'codice', nome: 'Codice', obbligatorio: true }, { k: 'stato', nome: 'Stato', tipo: 'scelta', opzioni: [['aperta', 'Aperta'], ['chiusa', 'Chiusa']] }, { k: 'descrizione', nome: 'Descrizione', obbligatorio: true, largo: true }, { k: 'cliente_id', nome: 'Cliente', tipo: 'scelta', largo: true, opzioni: [[null, 'Nessuno'], ...clienti.map((c): [number, string] => [c.id, c.nome])] }, { k: 'indirizzo', nome: 'Indirizzo del cantiere', largo: true }, { k: 'ore_preventivate', nome: 'Ore preventivate', tipo: 'numero' }]}
        salva={salvaIn('commesse', modulo.id)} elimina={eliminaDa('commesse', modulo.id)} />}
    </main>
  );
}

// ---- mezzi e scadenze ----

const TIPI_SCADENZA = ['Collaudo del veicolo', 'Servizio del veicolo', 'Cambio gomme', 'Permesso di soggiorno', 'Corso sicurezza', 'Corso primi soccorsi', 'Autorizzazione gas', 'Licenza refrigeranti', 'Visita medica'];
export function PaginaMezzi() {
  const s = useSessione(), { dati: mezzi, errore } = useDati<Mezzo[]>('/mezzi'), { dati: scadenze = [] } = useDati<Scadenza[]>('/scadenze'), [mezzo, setMezzo] = useState<Partial<Mezzo> | null>(null), [scad, setScad] = useState<Partial<Scadenza> | null>(null);
  const persone = s.colleghi.filter((c) => c.attivo).map((c): [number, string] => [c.id, s.nome(c.id)]), targa = (id: number | null) => mezzi?.find((m) => m.id === id)?.targa, vive = scadenze.filter((x) => !x.fatta), { esegui } = useAzione();
  return (
    <main>
      <Testata titolo="Mezzi e scadenze"><Bottone onClick={() => setMezzo({})}><Plus size={18} aria-hidden />Mezzo</Bottone><Bottone tono="primario" onClick={() => setScad({})}><Plus size={18} aria-hidden />Scadenza</Bottone></Testata>
      {!mezzi ? <Caricamento errore={errore} /> : <div className="due">
        <div><h2 style={{ marginBottom: '.6rem' }}>Scadenze</h2>{vive.length === 0 ? <Vuoto>Nessuna scadenza. Aggiungi collaudi, permessi e corsi: l’avviso arriva 45 giorni prima.</Vuoto> : <div className="lista">{vive.map((x) => <div key={x.id}><button type="button" className="nudo" onClick={() => setScad(x)}>{x.tipo}<small style={{ display: 'block', fontWeight: 400 }}>{[x.utente_id && s.nome(x.utente_id), targa(x.mezzo_id), x.descrizione].filter(Boolean).join(', ')}</small></button><span className="fila"><Scade data={x.scade_il} oggi={s.oggi} /><Bottone className="piccolo" onClick={() => void esegui(async () => { await chiama('PUT', `/scadenze/${x.id}`, { ...x, fatta: true }); rinfresca(); }, 'Segnata come fatta')}>Fatta</Bottone></span></div>)}</div>}</div>
        <div><h2 style={{ marginBottom: '.6rem' }}>Mezzi</h2>{mezzi.length === 0 ? <Vuoto>Nessun mezzo.</Vuoto> : <div className="lista">{mezzi.map((m) => <button key={m.id} type="button" onClick={() => setMezzo(m)}><span><b className="num">{m.targa}</b><small style={{ display: 'block' }}>{m.modello}{!m.attivo && ', fuori uso'}</small></span><span>{m.utente_id ? s.nome(m.utente_id) : 'libero'}</span></button>)}</div>}</div>
      </div>}
      {mezzo && <Modulo titolo={mezzo.id ? 'Modifica mezzo' : 'Nuovo mezzo'} chiudi={() => setMezzo(null)} iniziali={{ targa: '', modello: '', utente_id: null, note: '', attivo: true, ...mezzo }} salva={salvaIn('mezzi', mezzo.id)} elimina={eliminaDa('mezzi', mezzo.id)}
        campi={[{ k: 'targa', nome: 'Targa', obbligatorio: true }, { k: 'modello', nome: 'Modello' }, { k: 'utente_id', nome: 'Lo usa', tipo: 'scelta', largo: true, opzioni: [[null, 'Nessuno'], ...persone] }, { k: 'note', nome: 'Note', tipo: 'area' }, { k: 'attivo', nome: 'In uso', tipo: 'si' }]} />}
      {scad && <Modulo titolo={scad.id ? 'Modifica scadenza' : 'Nuova scadenza'} chiudi={() => setScad(null)} iniziali={{ tipo: '', descrizione: '', scade_il: s.oggi, utente_id: null, mezzo_id: null, fatta: false, note: '', ...scad }} salva={salvaIn('scadenze', scad.id)} elimina={eliminaDa('scadenze', scad.id)}
        campi={[{ k: 'tipo', nome: 'Che cosa scade', obbligatorio: true, suggerimenti: TIPI_SCADENZA }, { k: 'scade_il', nome: 'Scade il', tipo: 'data', obbligatorio: true }, { k: 'utente_id', nome: 'Persona', tipo: 'scelta', opzioni: [[null, 'Nessuna'], ...persone] }, { k: 'mezzo_id', nome: 'Mezzo', tipo: 'scelta', opzioni: [[null, 'Nessuno'], ...(mezzi ?? []).map((m): [number, string] => [m.id, m.targa])] }, { k: 'descrizione', nome: 'Descrizione', largo: true }, { k: 'note', nome: 'Note', tipo: 'area' }]} />}
    </main>
  );
}
