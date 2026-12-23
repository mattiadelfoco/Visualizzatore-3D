import { Plus } from 'lucide-react';
import { useState } from 'react';
import { dataBreve, giornoSettimana, giorniDelMese, GIORNI_BREVI, leggiOre, meseDi, ore } from '../../../shared/date.ts';
import { festaPagata } from '../../../shared/festivita.ts';
import { TIPI_ASSENZA, type Assenza, type Movimento, type Saldo } from '../../../shared/tipi.ts';
import { chiama, rinfresca, useDati } from '../api.ts';
import { Bottone, Campo, Caricamento, Etichetta, Finestra, SceltaMese, Scelte, Testata, useAzione, useSessione, Vuoto } from '../ui/base.tsx';
import { Modulo } from '../ui/modulo.tsx';
import { giorniVacanza, ModuloAssenza } from './comuni.tsx';

export function PaginaAssenze() {
  const s = useSessione(), [vista, setVista] = useState<'calendario' | 'saldi' | 'elenco'>('calendario'), [mese, setMese] = useState(meseDi(s.oggi));
  const { dati: assenze, errore } = useDati<Assenza[]>(`/assenze?dal=${+mese.slice(0, 4) - 1}-12-01`, 60), { dati: saldi } = useDati<Saldo[]>('/assenze/saldi');
  const [modulo, setModulo] = useState<Assenza | 'nuova' | null>(null), [rifiuta, setRifiuta] = useState<Assenza | null>(null), [motivo, setMotivo] = useState(''), [persona, setPersona] = useState<number | null>(null), { attesa, esegui } = useAzione();
  if (!assenze) return <main><Caricamento errore={errore} /></main>;
  const decidi = (a: Assenza, approva: boolean, m = '') => esegui(async () => { await chiama('POST', `/assenze/${a.id}/decidi`, { approva, motivo: m }); rinfresca(); }, approva ? 'Approvata' : 'Rifiutata');
  const richieste = assenze.filter((a) => a.stato === 'richiesta'), giorni = giorniDelMese(mese), saldo = (u: number) => saldi?.find((x) => x.utente_id === u);
  const periodo = (a: Assenza) => (a.dal === a.al ? dataBreve(a.dal) : `${dataBreve(a.dal)} – ${dataBreve(a.al)}`) + (a.minuti ? `, ${ore(a.minuti)}` : '');
  return (
    <main>
      <Testata titolo="Assenze"><Bottone tono="primario" onClick={() => setModulo('nuova')}><Plus size={18} aria-hidden />Assenza</Bottone></Testata>
      {richieste.length > 0 && <div className="pila" style={{ marginBottom: '1.75rem' }}><h2>Da decidere</h2>{richieste.map((a) => {
        const x = saldo(a.utente_id), insieme = assenze.filter((b) => b.id !== a.id && b.stato === 'approvata' && b.dal <= a.al && b.al >= a.dal);
        return <div key={a.id} className="foglio fila" style={{ justifyContent: 'space-between' }}><div><b>{s.nome(a.utente_id)}: {TIPI_ASSENZA[a.tipo].nome.toLowerCase()}</b><p>{periodo(a)}{a.note && `. ${a.note}`}</p><small>{x && a.tipo === 'vacanze' && `Gli restano ${giorniVacanza(x.vacanze.residue, x.minutiGiorno)}, prima di queste. `}{x && a.tipo === 'compensazione' && `Ore da recuperare: ${ore(x.ore.residue)}. `}{insieme.length > 0 ? `Negli stessi giorni manca anche ${insieme.map((b) => s.nome(b.utente_id)).join(', ')}.` : 'Nessun altro assente negli stessi giorni.'}</small></div>
          <div className="fila"><Bottone onClick={() => { setMotivo(''); setRifiuta(a); }}>Rifiuta</Bottone><Bottone tono="primario" attesa={attesa} onClick={() => decidi(a, true)}>Approva</Bottone></div></div>;
      })}</div>}
      <div className="fila" style={{ marginBottom: '1rem', justifyContent: 'space-between' }}><Scelte etichetta="Vista" valore={vista} cambia={setVista} opzioni={[{ v: 'calendario', nome: 'Calendario' }, { v: 'saldi', nome: 'Saldi' }, { v: 'elenco', nome: 'Elenco' }]} />{vista === 'calendario' && <SceltaMese mese={mese} cambia={setMese} />}</div>

      {vista === 'calendario' && <><div className="scorri"><table className="mensile"><thead><tr><th className="chi">Persona</th>{giorni.map((g) => <th key={g} className={`${giornoSettimana(g) > 4 || festaPagata(g, s.orario.festePagate) ? 'pausa' : ''} ${g === s.oggi ? 'oggi' : ''}`}>{GIORNI_BREVI[giornoSettimana(g)]}<br />{+g.slice(8)}</th>)}</tr></thead>
        <tbody>{s.operai.map((c) => <tr key={c.id}><th className="chi" scope="row">{s.nome(c.id)}</th>{giorni.map((g) => { const a = assenze.find((x) => x.utente_id === c.id && x.stato !== 'rifiutata' && x.dal <= g && x.al >= g), libero = giornoSettimana(g) > 4 || festaPagata(g, s.orario.festePagate); return <td key={g} className={libero ? 'pausa' : a ? (a.stato === 'richiesta' ? 'attesa' : 'assente') : ''}>{a && !libero && <button type="button" title={TIPI_ASSENZA[a.tipo].nome} onClick={() => setModulo(a)}>{TIPI_ASSENZA[a.tipo].codice}</button>}</td>; })}</tr>)}</tbody></table></div>
        <p className="legenda">{[...new Set(assenze.filter((a) => a.dal <= giorni.at(-1)! && a.al >= giorni[0]).map((a) => a.tipo))].map((t) => <span key={t}>{TIPI_ASSENZA[t].codice}: {TIPI_ASSENZA[t].nome.toLowerCase()}</span>)}<span><i style={{ background: 'var(--giallo)' }} />da decidere</span></p></>}

      {vista === 'saldi' && (!saldi ? <Caricamento /> : <><div className="scorri"><table><thead><tr><th>Persona</th><th className="n">Vacanze spettanti</th><th className="n">Fatte</th><th className="n">Prenotate</th><th className="n">Restano</th><th className="n">Ore da recuperare (A)</th><th className="n">Straordinari da pagare (B)</th></tr></thead>
        <tbody>{saldi.map((x) => { const g = (m: number) => Math.round((m / x.minutiGiorno) * 10) / 10; return <tr key={x.utente_id} className="apre" onClick={() => setPersona(x.utente_id)}><td><button type="button" className="nudo">{s.nome(x.utente_id)}</button></td><td className="n">{g(x.vacanze.iniziali + x.vacanze.spettanti + x.vacanze.movimenti)}</td><td className="n">{g(x.vacanze.godute)}</td><td className="n">{g(x.vacanze.prenotate)}</td><td className="n"><b>{g(x.vacanze.residue)}</b></td><td className="n"><b>{ore(x.ore.residue)}</b></td><td className="n">{ore(x.contatoreB.residue)}</td></tr>; })}</tbody></table></div><p className="tenue" style={{ marginTop: '.6rem' }}>Le vacanze sono in giorni. Tocca una persona per vedere il conto o registrare ore pagate.</p></>)}

      {vista === 'elenco' && (assenze.length === 0 ? <Vuoto>Nessuna assenza registrata.</Vuoto> : <div className="scorri"><table><thead><tr><th>Persona</th><th>Tipo</th><th>Periodo</th><th>Note</th><th>Stato</th></tr></thead><tbody>{assenze.map((a) => <tr key={a.id} className="apre" onClick={() => setModulo(a)}><td><button type="button" className="nudo">{s.nome(a.utente_id)}</button></td><td>{TIPI_ASSENZA[a.tipo].nome}</td><td className="num">{periodo(a)}</td><td>{[a.riferimento, a.note].filter(Boolean).join(', ')}</td><td><Etichetta tono={a.stato === 'approvata' ? 'verde' : a.stato === 'rifiutata' ? 'rosa' : 'giallo'}>{a.stato === 'richiesta' ? 'da decidere' : a.stato}</Etichetta></td></tr>)}</tbody></table></div>)}

      {modulo && <ModuloAssenza utente={modulo === 'nuova' ? s.operai[0]?.id ?? s.io.id : modulo.utente_id} assenza={modulo === 'nuova' ? undefined : modulo} chiudi={() => setModulo(null)} />}
      {rifiuta && <Finestra titolo="Rifiuta la richiesta" chiudi={() => setRifiuta(null)} piede={<><Bottone onClick={() => setRifiuta(null)}>Torna indietro</Bottone><Bottone tono="pericolo" attesa={attesa} onClick={async () => { if (await decidi(rifiuta, false, motivo)) setRifiuta(null); }}>Rifiuta</Bottone></>}><Campo nome="Motivo" aiuto={`${s.nome(rifiuta.utente_id)} lo legge sul telefono.`}>{(id) => <textarea id={id} value={motivo} onChange={(e) => setMotivo(e.target.value)} />}</Campo></Finestra>}
      {persona && saldo(persona) && <ContoSaldo x={saldo(persona)!} chiudi={() => setPersona(null)} />}
    </main>
  );
}

function ContoSaldo({ x, chiudi }: { x: Saldo; chiudi: () => void }) {
  const s = useSessione(), { dati: mov = [] } = useDati<Movimento[]>(`/movimenti?utente=${x.utente_id}`), [nuovo, setNuovo] = useState(false), { esegui } = useAzione();
  const g = (m: number) => giorniVacanza(m, x.minutiGiorno);
  if (nuovo) return <Modulo titolo="Correggi un saldo" chiudi={() => setNuovo(false)} fatto="Saldo aggiornato" iniziali={{ conto: 'A', verso: 'togli', quanto: '', data: s.oggi, motivo: '' }}
    campi={[{ k: 'conto', nome: 'Quale saldo', tipo: 'scelta', largo: true, opzioni: [['A', 'Ore da recuperare (contatore A)'], ['B', 'Straordinari da pagare (contatore B)'], ['vacanze', 'Vacanze']] }, { k: 'verso', nome: 'Che cosa fai', tipo: 'scelta', opzioni: [['togli', 'Togli (ore pagate o corrette)'], ['aggiungi', 'Aggiungi']] }, { k: 'quanto', nome: 'Quanto', obbligatorio: true, aiuto: 'Ore, oppure giorni per le vacanze.' }, { k: 'data', nome: 'Data', tipo: 'data', obbligatorio: true }, { k: 'motivo', nome: 'Motivo', obbligatorio: true, largo: true, suggerimenti: ['Ore pagate con lo stipendio', 'Riporto dall’anno precedente', 'Correzione'] }]}
    salva={(v) => { const n = v.conto === 'vacanze' ? Math.round(parseFloat(v.quanto.replace(',', '.')) * x.minutiGiorno) : leggiOre(v.quanto, 9999 * 60); if (!n || n < 0) throw new Error('Non capisco la quantità: scrivi per esempio 7.5.'); return chiama('POST', '/movimenti', { utente_id: x.utente_id, data: v.data, conto: v.conto, minuti: v.verso === 'togli' ? -n : n, motivo: v.motivo }); }} />;
  const meno = (m: number, testo: string) => (m ? `−${testo}` : testo);
  const riga = (n: string, v: string, forte = false) => <><dt>{forte ? <b>{n}</b> : n}</dt><dd className="num" style={{ textAlign: 'right' }}>{forte ? <b>{v}</b> : v}</dd></>;
  return (
    <Finestra titolo={s.nome(x.utente_id)} chiudi={chiudi} piede={<Bottone tono="primario" onClick={() => setNuovo(true)}>Correggi o segna ore pagate</Bottone>}>
      <h3>Vacanze</h3><dl className="definizioni" style={{ gridTemplateColumns: '1fr auto' }}>{riga('Saldo iniziale', g(x.vacanze.iniziali))}{x.vacanze.spettanti !== 0 && riga('Maturate dopo', g(x.vacanze.spettanti))}{x.vacanze.movimenti !== 0 && riga('Correzioni', g(x.vacanze.movimenti))}{riga('Fatte', meno(x.vacanze.godute, g(x.vacanze.godute)))}{riga('Prenotate', meno(x.vacanze.prenotate, g(x.vacanze.prenotate)))}{riga('Restano', g(x.vacanze.residue), true)}</dl>
      <h3>Ore da recuperare (contatore A)</h3><dl className="definizioni" style={{ gridTemplateColumns: '1fr auto' }}>{riga('Saldo iniziale', ore(x.ore.iniziali))}{riga('Fatte oltre le 40 ore', ore(x.ore.contatoreA))}{x.ore.movimenti !== 0 && riga('Pagate o corrette', ore(x.ore.movimenti))}{riga('Recuperate', meno(x.ore.compensate, ore(x.ore.compensate)))}{x.ore.mancanti !== 0 && riga('Ore mancanti', `−${ore(x.ore.mancanti)}`)}{riga('Restano', ore(x.ore.residue), true)}</dl>
      <h3>Straordinari da pagare (contatore B)</h3><dl className="definizioni" style={{ gridTemplateColumns: '1fr auto' }}>{riga('Fatti oltre le 45 ore', ore(x.contatoreB.maturate))}{x.contatoreB.movimenti !== 0 && riga('Pagati o corretti', ore(x.contatoreB.movimenti))}{riga(`Restano, da pagare con +${s.supplementi.contatoreB}%`, ore(x.contatoreB.residue), true)}</dl>
      {mov.length > 0 && <><h3>Correzioni</h3><div className="lista">{mov.map((m) => <div key={m.id}><span>{m.motivo}<small style={{ display: 'block' }}>{dataBreve(m.data)}, {m.conto === 'vacanze' ? 'vacanze' : `contatore ${m.conto}`}</small></span><span className="fila"><b className="num">{m.conto === 'vacanze' ? g(m.minuti) : ore(m.minuti)}</b><Bottone tono="testo" className="piccolo" onClick={() => void esegui(async () => { await chiama('DELETE', `/movimenti/${m.id}`); rinfresca(); }, 'Tolta')}>Togli</Bottone></span></div>)}</div></>}
    </Finestra>
  );
}
