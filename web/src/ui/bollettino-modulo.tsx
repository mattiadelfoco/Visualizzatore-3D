import { Plus, Trash2, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { durata, leggiOre, ore, oreDecimali } from '../../../shared/date.ts';
import { TIPI_LAVORO, TIPI_ORA, type Bollettino, type Cliente, type Commessa, type Impianto, type LuogoPranzo, type Materiale, type Oggi, type TipoLavoro, type TipoOra, type VoceInput } from '../../../shared/tipi.ts';
import { useDati } from '../api.ts';
import { avvisa, Bottone, Campo, useAzione, useSessione } from './base.tsx';
import { SceltaCliente, viaDi } from './destinazione.tsx';
import { useCoda } from '../coda.ts';
import { FirmaPad, FotoNuove, SceltaPranzo, testoPranzo } from './pezzi.tsx';

interface RigaOre { tipo: TipoOra; inizio: string; fine: string; pausa: string; totale: string; soloTotale: boolean }
interface PersonaOre { utente_id: number; pranzo: LuogoPranzo | null; pagatoDa: string; righe: RigaOre[] }
export type DatiBollettino = Pick<Bollettino, 'data' | 'numero_cartaceo' | 'cliente_id' | 'cliente_testo' | 'indirizzo' | 'commessa_id' | 'impianto_id' | 'intervento_id' | 'tipo_lavoro' | 'descrizione' | 'note' | 'pranzi' | 'firmatario' | 'materiali'> & { voci: VoceInput[] };

const riga = (v?: VoceInput): RigaOre => ({ tipo: v?.tipo ?? 'lavoro', inizio: v?.inizio ?? '', fine: v?.fine ?? '', pausa: v?.pausa_min ? String(v.pausa_min) : '', totale: v && !v.inizio && v.minuti ? oreDecimali(v.minuti) : '', soloTotale: !!v && !v.inizio && v.minuti > 0 });
const minutiRiga = (r: RigaOre): number | null => (r.soloTotale ? leggiOre(r.totale) : r.inizio && r.fine ? durata(r.inizio, r.fine) - (+r.pausa || 0) : null);

/** Il bollettino da compilare o correggere: lo usano tecnico e ufficio. `incerti` sono i campi letti male dalla foto. */
export function ModuloBollettino({ iniziale, nomeCliente = '', incerti = [], salva, azione, chiudi, digitale, dataMassima }: {
  iniziale: DatiBollettino; /** il nome che va con cliente_id, se l'anagrafica non è ancora arrivata */ nomeCliente?: string; incerti?: string[]; salva: (d: object, foto: File[], cliente: string) => Promise<unknown>; azione: string; chiudi?: () => void;
  /** compilato da zero sul telefono: si aggiungono le foto del lavoro e la firma del cliente */
  digitale?: boolean; dataMassima: string;
}) {
  const s = useSessione(), { attesa, esegui } = useAzione();
  const { dati: clienti = [] } = useDati<Cliente[]>('/clienti'), { dati: commesse = [] } = useDati<Commessa[]>('/commesse');
  const [d, setD] = useState({ ...iniziale, data: iniziale.data ?? '' });
  const [cliente, setCliente] = useState<string | null>(null);
  const [materiali, setMateriali] = useState<Materiale[]>(iniziale.materiali);
  const [firma, setFirma] = useState<string | null>(null), [foto, setFoto] = useState<File[]>([]);
  const [persone, setPersone] = useState<PersonaOre[]>(() => {
    const g = Map.groupBy(iniziale.voci, (v) => v.utente_id);
    const p = [...g].map(([utente_id, vv]) => ({ utente_id, pranzo: iniziale.pranzi.find((x) => x.utente_id === utente_id)?.dove ?? null, pagatoDa: iniziale.pranzi.find((x) => x.utente_id === utente_id)?.pagato_da ?? '', righe: vv.map(riga) }));
    return p.length ? p : [{ utente_id: s.io.id, pranzo: null, pagatoDa: '', righe: [riga()] }];
  });
  // Il pranzo di oggi si può segnare anche fuori dal bollettino: qui si dice che c'è già.
  const { dati: oggi } = useDati<Oggi>(digitale && !s.ufficio ? '/oggi' : null), pranzoInCoda = useCoda().find((x) => x.chiave === `pranzo-${s.io.id}-${d.data}`);
  const giaSegnato = testoPranzo(pranzoInCoda?.tipo === 'pranzo' ? pranzoInCoda.dati : oggi && d.data === oggi.oggi ? { dove: oggi.pranzo, pagato_da: oggi.pagatoDa } : undefined);
  const { dati: impianti = [] } = useDati<Impianto[]>(d.cliente_id ? `/impianti?cliente=${d.cliente_id}` : null);
  const metti = (x: Partial<typeof d>) => setD((p) => ({ ...p, ...x }));
  const cambiaPersona = (i: number, x: Partial<PersonaOre>) => setPersone((p) => p.map((y, j) => (j === i ? { ...y, ...x } : y)));
  const cambiaRiga = (i: number, k: number, x: Partial<RigaOre>) => cambiaPersona(i, { righe: persone[i].righe.map((y, j) => (j === k ? { ...y, ...x } : y)) });
  const dubbio = (c: string) => incerti.includes(c);
  const testoCliente = cliente ?? (d.cliente_id ? clienti.find((c) => c.id === d.cliente_id)?.nome ?? nomeCliente : d.cliente_testo);
  const liberi = s.colleghi.filter((c) => c.attivo && c.in_mensile && !persone.some((p) => p.utente_id === c.id));

  const invia = async (e: React.FormEvent) => {
    e.preventDefault();
    const voci: VoceInput[] = [];
    for (const p of persone) for (const r of p.righe) {
      const m = minutiRiga(r);
      if (m === null || m <= 0) { avvisa(`Controlla le ore di ${s.nome(p.utente_id)}: ${r.soloTotale ? 'scrivi il totale, per esempio 7.5' : 'servono inizio e fine'}.`, 'errore'); return; }
      voci.push(r.soloTotale ? { utente_id: p.utente_id, tipo: r.tipo, inizio: null, fine: null, pausa_min: 0, minuti: m } : { utente_id: p.utente_id, tipo: r.tipo, inizio: r.inizio, fine: r.fine, pausa_min: +r.pausa || 0, minuti: m });
    }
    await esegui(() => salva({
      ...d, cliente_id: d.cliente_id, cliente_testo: d.cliente_id ? '' : testoCliente, voci, pranzi: persone.map((p) => ({ utente_id: p.utente_id, dove: p.pranzo, pagato_da: p.pranzo === 'ristorante' ? p.pagatoDa : '' })),
      materiali: materiali.filter((m) => m.descrizione.trim()).map((m) => ({ ...m, quantita: m.quantita || 1 })), ...(firma ? { firma } : {}),
    }, foto, testoCliente));
  };

  return (
    <form className="pila" style={{ gap: '1.25rem' }} onSubmit={invia}>
      <div className="griglia-campi">
        <Campo nome="Data" incerto={dubbio('data')}>{(id) => <input id={id} type="date" required max={dataMassima} value={d.data} onChange={(e) => metti({ data: e.target.value })} />}</Campo>
        {!digitale && <Campo nome="Numero sul foglio">{(id) => <input id={id} value={d.numero_cartaceo} onChange={(e) => metti({ numero_cartaceo: e.target.value })} />}</Campo>}
        <Campo nome="Cliente" largo incerto={dubbio('cliente')} aiuto={testoCliente && !d.cliente_id ? 'Non è in anagrafica: resta scritto così.' : undefined}>{(id) => (
          <SceltaCliente id={id} clienti={clienti} testo={testoCliente} cambia={(t, c) => { setCliente(t); metti(c ? { cliente_id: c.id, indirizzo: !d.indirizzo || d.indirizzo === viaDi(clienti.find((x) => x.id === d.cliente_id)) ? viaDi(c) : d.indirizzo } : { cliente_id: null, cliente_testo: t, impianto_id: null }); }} />
        )}</Campo>
        <Campo nome="Destinazione: via, numero e luogo" largo>{(id) => <input id={id} value={d.indirizzo} onChange={(e) => metti({ indirizzo: e.target.value })} />}</Campo>
      </div>

      <fieldset style={{ border: 0, padding: 0, margin: 0 }} className="pila">
        <legend style={{ padding: 0, marginBottom: '.5rem' }}><h2>Ore{(dubbio('ore') || dubbio('operai')) && <span className="controlla">controlla</span>}</h2></legend>
        {persone.map((p, i) => (
          <div className="persona-ore" key={i}>
            <div className="titolo-riga" style={{ margin: 0 }}>
              <select className="semplice" aria-label="Persona" value={p.utente_id} onChange={(e) => cambiaPersona(i, { utente_id: +e.target.value })}>{s.colleghi.filter((c) => c.id === p.utente_id || liberi.includes(c)).map((c) => <option key={c.id} value={c.id}>{s.nome(c.id)}</option>)}</select>
              <b className="num" style={{ whiteSpace: 'nowrap' }}>{ore(p.righe.reduce((t, r) => t + (minutiRiga(r) ?? 0), 0))}</b>
              {persone.length > 1 && <button type="button" className="icona" aria-label={`Togli ${s.nome(p.utente_id)}`} onClick={() => setPersone(persone.filter((_, j) => j !== i))}><Trash2 size={20} /></button>}
            </div>
            {p.righe.map((r, k) => (
              <div className={`riga-ore ${dubbio('ore') ? 'incerto' : ''}`} key={k}>
                {r.soloTotale ? <Campo nome="Ore">{(id) => <input id={id} inputMode="decimal" placeholder="7.5" value={r.totale} onChange={(e) => cambiaRiga(i, k, { totale: e.target.value })} />}</Campo> : <>
                  <Campo nome="Inizio">{(id) => <input id={id} type="time" value={r.inizio} onChange={(e) => cambiaRiga(i, k, { inizio: e.target.value })} />}</Campo>
                  <Campo nome="Fine">{(id) => <input id={id} type="time" value={r.fine} onChange={(e) => cambiaRiga(i, k, { fine: e.target.value })} />}</Campo>
                  <Campo nome="Pausa, min">{(id) => <input id={id} type="number" min={0} max={600} step={5} inputMode="numeric" value={r.pausa} onChange={(e) => cambiaRiga(i, k, { pausa: e.target.value })} />}</Campo>
                </>}
                <Campo nome="Tipo">{(id) => <select id={id} value={r.tipo} onChange={(e) => cambiaRiga(i, k, { tipo: e.target.value as TipoOra })}>{Object.entries(TIPI_ORA).map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>}</Campo>
                <span className="fatto"><button type="button" className="bottone testo piccolo" onClick={() => cambiaRiga(i, k, { soloTotale: !r.soloTotale })}>{r.soloTotale ? 'Metti gli orari' : 'Solo il totale'}</button>{p.righe.length > 1 && <button type="button" className="icona" aria-label="Togli questa riga" onClick={() => cambiaPersona(i, { righe: p.righe.filter((_, j) => j !== k) })}><Trash2 size={18} /></button>}</span>
              </div>
            ))}
            <div><Bottone tono="testo" onClick={() => cambiaPersona(i, { righe: [...p.righe, { ...riga(), inizio: '' }] })}><Plus size={18} aria-hidden />Altra fascia oraria</Bottone></div>
            <div className="campo"><span className="nome-campo">Pranzo di quel giorno</span><SceltaPranzo valore={p.pranzo} cambia={(pranzo) => cambiaPersona(i, { pranzo })} pagatoDa={p.pagatoDa} cambiaPagatoDa={(pagatoDa) => cambiaPersona(i, { pagatoDa })} />{!p.pranzo && giaSegnato && p.utente_id === s.io.id && <small>Già segnato: {giaSegnato.replace(/^P/, 'p')}.</small>}</div>
          </div>
        ))}
        {liberi.length > 0 && <div><Bottone onClick={() => setPersone([...persone, { utente_id: liberi[0].id, pranzo: persone[0]?.pranzo ?? null, pagatoDa: persone[0]?.pagatoDa ?? '', righe: persone[0]?.righe.map((r) => ({ ...r })) ?? [riga()] }])}><UserPlus size={18} aria-hidden />Aggiungi collega con le stesse ore</Bottone></div>}
      </fieldset>

      <div className="griglia-campi">
        <Campo nome="Tipo di lavoro">{(id) => <select id={id} value={d.tipo_lavoro} onChange={(e) => metti({ tipo_lavoro: e.target.value as TipoLavoro })}>{Object.entries(TIPI_LAVORO).map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>}</Campo>
        {commesse.length > 0 && <Campo nome="Commessa">{(id) => <select id={id} value={d.commessa_id ?? ''} onChange={(e) => metti({ commessa_id: +e.target.value || null })}><option value="">Nessuna</option>{commesse.filter((c) => c.stato === 'aperta' || c.id === d.commessa_id).map((c) => <option key={c.id} value={c.id}>{c.codice} {c.descrizione}</option>)}</select>}</Campo>}
        {impianti.length > 0 && <Campo nome="Impianto" aiuto="Con “Manutenzione” aggiorna la prossima scadenza.">{(id) => <select id={id} value={d.impianto_id ?? ''} onChange={(e) => metti({ impianto_id: +e.target.value || null })}><option value="">Nessuno</option>{impianti.map((c) => <option key={c.id} value={c.id}>{[c.tipo, c.marca, c.ubicazione].filter(Boolean).join(', ')}</option>)}</select>}</Campo>}
        <Campo nome="Lavoro eseguito" largo incerto={dubbio('descrizione')}>{(id) => <textarea id={id} value={d.descrizione} onChange={(e) => metti({ descrizione: e.target.value })} />}</Campo>
      </div>

      <div className="pila">
        <h2>Materiale{dubbio('materiali') && <span className="controlla">controlla</span>}</h2>
        {materiali.map((m, i) => { const cambia = (x: Partial<Materiale>) => setMateriali(materiali.map((y, j) => (j === i ? { ...y, ...x } : y))); return (
          <div className="riga-materiale" key={i}>
            <input className="semplice" aria-label="Descrizione del materiale" value={m.descrizione} onChange={(e) => cambia({ descrizione: e.target.value })} />
            <input className="semplice" aria-label="Quantità" type="number" min={0} step="any" inputMode="decimal" value={m.quantita || ''} onChange={(e) => cambia({ quantita: +e.target.value })} />
            <input className="semplice" aria-label="Unità" maxLength={12} value={m.um} onChange={(e) => cambia({ um: e.target.value })} />
            <button type="button" className="icona" aria-label="Togli il materiale" onClick={() => setMateriali(materiali.filter((_, j) => j !== i))}><Trash2 size={18} /></button>
          </div>
        ); })}
        <div><Bottone tono="testo" onClick={() => setMateriali([...materiali, { descrizione: '', quantita: 1, um: 'pz', prezzo: null }])}><Plus size={18} aria-hidden />Aggiungi materiale</Bottone></div>
      </div>

      <Campo nome="Note" largo>{(id) => <textarea id={id} value={d.note} onChange={(e) => metti({ note: e.target.value })} />}</Campo>
      {digitale && <div className="pila"><h2>Foto del lavoro</h2><FotoNuove foto={foto} cambia={setFoto} /></div>}
      {digitale && <div className="pila"><h2>Firma del cliente</h2><Campo nome="Nome di chi firma">{(id) => <input id={id} value={d.firmatario} onChange={(e) => metti({ firmatario: e.target.value })} />}</Campo><div className="campo"><span className="nome-campo">Firma qui sotto con il dito</span><FirmaPad cambia={setFirma} /></div></div>}

      <div className="registra">{chiudi && <Bottone onClick={chiudi}>Annulla</Bottone>}<Bottone tono="primario" type="submit" attesa={attesa}>{azione}</Bottone></div>
    </form>
  );
}
