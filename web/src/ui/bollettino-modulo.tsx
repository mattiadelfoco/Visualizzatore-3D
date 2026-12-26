import { LocateFixed, Plus, Trash2, UserPlus, Users } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { durata, leggiOre, ore, oreDecimali } from '../../../shared/date.ts';
import { TIPI_LAVORO, TIPI_ORA, type Allegato, type Bollettino, type Cartella, type Cliente, type Commessa, type Impianto, type LuogoPranzo, type LuogoTrovato, type Oggi, type Posizione, type TipoLavoro, type TipoOra, type VoceInput } from '../../../shared/tipi.ts';
import { chiama, useDati } from '../api.ts';
import { nuovoUuid, salvaBozza, useCoda, type Bozza } from '../coda.ts';
import type { Scatto } from '../foto.ts';
import { prendiPosizione } from '../posizione.ts';
import { avvisa, Bottone, Campo, useAzione, useSessione } from './base.tsx';
import { SceltaCliente, viaDi } from './destinazione.tsx';
import { AVVERTENZA, FirmaFatta, leggiQuantita, NomeCampo, RIGHE, Rigato, scriviQuantita, TestaFoglio } from './foglio.tsx';
import { FirmaPad, FotoNuove, SceltaPranzo, testoPranzo } from './pezzi.tsx';
import { opzioniCartelle } from './cartelle.ts';

interface RigaOre { tipo: TipoOra; inizio: string; fine: string; pausa: string; totale: string; soloTotale: boolean }
interface PersonaOre { utente_id: number; pranzo: LuogoPranzo | null; pagatoDa: string; righe: RigaOre[] }
interface RigaMateriale { q: string; t: string; prezzo: number | null }
export type DatiBollettino = Pick<Bollettino, 'data' | 'numero_cartaceo' | 'cliente_id' | 'cliente_testo' | 'indirizzo' | 'telefono' | 'email' | 'commessa_id' | 'impianto_id' | 'intervento_id' | 'cartella_id' | 'tipo_lavoro' | 'descrizione' | 'note' | 'pranzi' | 'firmatario' | 'materiali'> & { voci: VoceInput[] };
/** Quello che parte insieme al bollettino. */
/** `uuid` accompagna il bollettino dalla bozza all'ufficio: mandato due volte resta uno solo. */
export interface Insieme { uuid?: string; prima: Scatto[]; dopo: Scatto[]; email: string; cliente: string }

/** Tutto quello che si scrive sul foglio. È anche ciò che resta nella bozza. */
interface Stato extends Omit<DatiBollettino, 'data' | 'pranzi' | 'voci' | 'materiali' | 'cliente_testo'> {
  uuid?: string; data: string; cliente: string; persone: PersonaOre[]; righe: RigaMateriale[]; firma: string | null; firma_operaio: string | null; posizione: Posizione | null; /** la via messa da sola, finché nessuno la cambia */ viaAutomatica: string; nota_prima: string; nota_dopo: string; copia: boolean;
}

const ricorda = (k: string, v?: string | null) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* navigazione privata */ } return null; };
const riga = (v: VoceInput | undefined, soloTotale: boolean): RigaOre => ({ tipo: v?.tipo ?? 'lavoro', inizio: v?.inizio ?? '', fine: v?.fine ?? '', pausa: v?.pausa_min ? String(v.pausa_min) : '', totale: v && !v.inizio && v.minuti ? oreDecimali(v.minuti) : '', soloTotale: v?.inizio ? false : v?.minuti ? true : soloTotale });
const minutiRiga = (r: RigaOre): number | null => (r.soloTotale ? leggiOre(r.totale) : r.inizio && r.fine ? durata(r.inizio, r.fine) - (+r.pausa || 0) : null);
const somma = (p: PersonaOre[]) => p.reduce((t, x) => t + x.righe.reduce((u, r) => u + (minutiRiga(r) ?? 0), 0), 0);

/** Il bollettino da compilare o correggere, uguale al foglio di carta. Lo usano tecnico e ufficio. `incerti` sono i campi letti male dalla foto. */
export function ModuloBollettino({ iniziale, nomeCliente = '', incerti = [], salva, azione, chiudi, nuovo, bozza, firme, dataMassima }: {
  iniziale: DatiBollettino; /** il nome che va con cliente_id, se l'anagrafica non è ancora arrivata */ nomeCliente?: string; incerti?: string[]; salva: (d: object, insieme: Insieme) => Promise<unknown>; azione: string; chiudi?: () => void;
  /** compilato da zero: si aggiungono foto e note di prima e dopo, posizione e copia al cliente; la chiave è quella della bozza */
  nuovo?: { chiave: string }; bozza?: Bozza; /** le firme già sul bollettino; assente se la firma è sulla carta fotografata */ firme?: { operaio?: Allegato; cliente?: Allegato };
  dataMassima: string;
}) {
  const s = useSessione(), { attesa, esegui } = useAzione(), id = useId(), sulPosto = !s.ufficio || matchMedia('(pointer: coarse)').matches;
  const { dati: clienti = [] } = useDati<Cliente[]>('/clienti'), { dati: commesse = [] } = useDati<Commessa[]>('/commesse'), { dati: cartelle } = useDati<{ cartelle: Cartella[] }>(s.ufficio ? '/cartelle' : null);
  const soloTotale = ricorda('ore-orari') !== '1';
  const [d, setD] = useState<Stato>(() => {
    if (bozza) return bozza.stato as Stato;
    const { voci, pranzi, materiali, cliente_testo, ...resto } = iniziale, gruppi = [...Map.groupBy(voci, (v) => v.utente_id)], pranzo = (u: number) => pranzi.find((x) => x.utente_id === u);
    return {
      ...resto, uuid: nuovoUuid(), data: iniziale.data ?? '', cliente: iniziale.cliente_id ? nomeCliente : cliente_testo, righe: materiali.map((m) => ({ q: scriviQuantita(m), t: m.descrizione, prezzo: m.prezzo })),
      persone: gruppi.length ? gruppi.map(([u, vv]) => ({ utente_id: u, pranzo: pranzo(u)?.dove ?? null, pagatoDa: pranzo(u)?.pagato_da ?? '', righe: vv.map((v) => riga(v, soloTotale)) })) : [{ utente_id: s.io.id, pranzo: null, pagatoDa: '', righe: [riga(undefined, soloTotale)] }],
      firma: null, firma_operaio: null, posizione: null, viaAutomatica: '', nota_prima: '', nota_dopo: '', copia: true,
    };
  });
  const [prima, setPrima] = useState<Scatto[]>(bozza?.prima ?? []), [dopo, setDopo] = useState<Scatto[]>(bozza?.dopo ?? []);
  const metti = (x: Partial<Stato> | ((p: Stato) => Partial<Stato>)) => setD((p) => ({ ...p, ...(typeof x === 'function' ? x(p) : x) }));
  const cambiaPersona = (i: number, x: Partial<PersonaOre>) => metti((p) => ({ persone: p.persone.map((y, j) => (j === i ? { ...y, ...x } : y)) }));
  const cambiaOre = (i: number, k: number, x: Partial<RigaOre>) => metti((p) => ({ persone: p.persone.map((y, j) => (j === i ? { ...y, righe: y.righe.map((z, q) => (q === k ? { ...z, ...x } : z)) } : y)) }));
  const modo = (i: number, k: number, solo: boolean) => { ricorda('ore-orari', solo ? null : '1'); cambiaOre(i, k, { soloTotale: solo }); };
  const dubbio = (c: string) => incerti.includes(c);

  // Il pranzo di oggi si può segnare anche fuori dal bollettino: qui si dice che c'è già.
  const { dati: oggi } = useDati<Oggi>(nuovo && !s.ufficio ? '/oggi' : null), pranzoInCoda = useCoda().find((x) => x.chiave === `pranzo-${s.io.id}-${d.data}`);
  const giaSegnato = testoPranzo(pranzoInCoda?.tipo === 'pranzo' ? pranzoInCoda.dati : oggi && d.data === oggi.oggi ? { dove: oggi.pranzo, pagato_da: oggi.pagatoDa } : undefined);
  const { dati: impianti = [] } = useDati<Impianto[]>(d.cliente_id ? `/impianti?cliente=${d.cliente_id}` : null);
  useEffect(() => { if (d.cliente_id && !d.cliente) { const c = clienti.find((x) => x.id === d.cliente_id); if (c) metti({ cliente: c.nome }); } }, [clienti.length]);

  // L'appuntamento può cambiare mentre il foglio è già aperto (una destinazione appena corretta): si aggiornano solo i campi che nessuno ha toccato.
  const dati = JSON.stringify({ cliente_id: iniziale.cliente_id, cliente: iniziale.cliente_id ? nomeCliente : iniziale.cliente_testo, indirizzo: iniziale.indirizzo, telefono: iniziale.telefono, descrizione: iniziale.descrizione, tipo_lavoro: iniziale.tipo_lavoro, commessa_id: iniziale.commessa_id, impianto_id: iniziale.impianto_id }), arrivati = useRef(dati);
  useEffect(() => {
    if (!nuovo || arrivati.current === dati) return;
    const era = JSON.parse(arrivati.current) as Partial<Stato>, ora = JSON.parse(dati) as Partial<Stato>;
    arrivati.current = dati;
    setD((v) => ({ ...v, ...Object.fromEntries((Object.keys(ora) as (keyof Stato)[]).filter((k) => ora[k] !== era[k] && (v[k] === era[k] || (k === 'indirizzo' && v.indirizzo === v.viaAutomatica))).map((k) => [k, ora[k]])) }));
  }, [dati]);

  // ---- bozza: si salva da sola appena si scrive qualcosa ----
  const [salvata, setSalvata] = useState(bozza?.quando ?? ''), primo = useRef(true), mandato = useRef(false), ultimo = useRef({ d, prima, dopo }), toccato = useRef(!!bozza);
  ultimo.current = { d, prima, dopo };
  const metterDaParte = () => {
    if (!nuovo || mandato.current || !toccato.current) return;
    const u = ultimo.current, quando = new Date().toISOString();
    void salvaBozza({ chiave: nuovo.chiave, utente: s.io.id, quando, titolo: u.d.cliente || u.d.indirizzo || 'Cliente da indicare', intervento: iniziale.intervento_id, stato: u.d, prima: u.prima, dopo: u.dopo });
    setSalvata(quando);
  };
  useEffect(() => { if (primo.current) { primo.current = false; return; } const t = setTimeout(metterDaParte, 500); return () => clearTimeout(t); }, [d, prima, dopo]);
  useEffect(() => { const via = () => { if (document.hidden) metterDaParte(); }; document.addEventListener('visibilitychange', via); return () => { document.removeEventListener('visibilitychange', via); metterDaParte(); }; }, []);

  // ---- posizione: trova la via e i clienti vicini ----
  const [luogo, setLuogo] = useState<LuogoTrovato | 'cerco' | 'negata' | null>(null);
  const cercaVia = async () => {
    setLuogo('cerco');
    const p = await prendiPosizione();
    if (typeof p === 'string') { setLuogo(p === 'negata' ? 'negata' : null); return; }
    metti({ posizione: p });
    const l = await chiama<LuogoTrovato>('GET', `/luogo?lat=${p.lat}&lon=${p.lon}`).catch(() => null);
    setLuogo(l);
    if (l?.luogo) metti((x) => (!x.indirizzo && !x.cliente_id ? { indirizzo: l.luogo!.indirizzo, viaAutomatica: l.luogo!.indirizzo } : {}));
  };
  useEffect(() => { if (nuovo && s.posizione && sulPosto && !d.posizione) void cercaVia(); }, []);
  const prendiCliente = (t: string, c: Cliente | null) => { toccato.current = true; metti((p) => {
    if (!c) return { cliente: t, cliente_id: null, impianto_id: null };
    // I dati del cliente entrano dove non ha scritto nessuno, o dove c'erano quelli del cliente scelto prima.
    const vecchio = clienti.find((x) => x.id === p.cliente_id), prendi = (attuale: string, prima: string | undefined, suo: string) => (!attuale || attuale === prima ? suo || attuale : attuale);
    return { cliente: c.nome, cliente_id: c.id, indirizzo: prendi(p.indirizzo === p.viaAutomatica ? '' : p.indirizzo, viaDi(vecchio), viaDi(c)) || p.indirizzo, telefono: prendi(p.telefono, vecchio?.telefono, c.telefono), email: prendi(p.email, vecchio?.email, c.email), impianto_id: null };
  }); };

  const liberi = s.colleghi.filter((c) => c.attivo && c.in_mensile && !d.persone.some((p) => p.utente_id === c.id));
  // Una persona sola con le ore in totale: si scrivono nella casella ORE, come sulla carta.
  const semplice = d.persone.length === 1 && d.persone[0].righe.length === 1 && d.persone[0].righe[0].soloTotale && d.persone[0].righe[0].tipo === 'lavoro';
  const righe = [...d.righe, ...Array.from({ length: Math.max(1, RIGHE - d.righe.length) }, (): RigaMateriale => ({ q: '', t: '', prezzo: null }))], usate = d.righe.findLastIndex((r) => r.q || r.t) + 1;
  const cambiaRiga = (i: number, x: Partial<RigaMateriale>) => metti({ righe: righe.map((r, j) => (j === i ? { ...r, ...x } : r)).slice(0, Math.max(usate, i + 1)) });
  /** Invio passa alla riga dopo, invece di mandare il bollettino. */
  const aCapo = (e: KeyboardEvent<HTMLInputElement>) => { if (e.key !== 'Enter') return; e.preventDefault(); const tutti = [...e.currentTarget.closest('.bc-tabella')!.querySelectorAll('input')].filter((x) => x.offsetParent), n = tutti.indexOf(e.currentTarget); tutti[n + (n % 2 ? 1 : 1)]?.focus(); };

  const invia = async (e: React.FormEvent) => {
    e.preventDefault();
    const voci: VoceInput[] = [];
    for (const p of d.persone) for (const r of p.righe) {
      const m = minutiRiga(r);
      if (m === null || m <= 0) { avvisa(`Controlla le ore di ${s.nome(p.utente_id)}: ${r.soloTotale ? 'scrivi il totale, per esempio 7.5' : 'servono inizio e fine'}.`, 'errore'); document.querySelector<HTMLElement>('.bc-mano input')?.focus(); return; }
      voci.push(r.soloTotale ? { utente_id: p.utente_id, tipo: r.tipo, inizio: null, fine: null, pausa_min: 0, minuti: m } : { utente_id: p.utente_id, tipo: r.tipo, inizio: r.inizio, fine: r.fine, pausa_min: +r.pausa || 0, minuti: m });
    }
    const { uuid, cliente, persone, righe: rr, firma, firma_operaio, posizione, viaAutomatica: _, nota_prima, nota_dopo, copia, ...resto } = d;
    // Da qui la bozza non si riscrive più: un salvataggio in ritardo la farebbe ricomparire dopo l'invio.
    metterDaParte();
    mandato.current = true;
    const fatto = await esegui(() => salva({
      ...resto, cliente_testo: d.cliente_id ? '' : cliente, voci, pranzi: persone.map((p) => ({ utente_id: p.utente_id, dove: p.pranzo, pagato_da: p.pranzo === 'ristorante' ? p.pagatoDa : '' })),
      materiali: rr.filter((m) => m.t.trim()).map((m) => ({ descrizione: m.t.trim(), ...leggiQuantita(m.q), prezzo: m.prezzo })), ...(firma ? { firma } : {}), ...(firma_operaio ? { firma_operaio } : {}), ...(nuovo ? { posizione, nota_prima, nota_dopo } : {}),
    }, { uuid, prima, dopo, email: nuovo && copia && s.posta ? d.email.trim() : '', cliente }));
    if (!fatto) { mandato.current = false; metterDaParte(); }
  };

  const mia = ricorda(`firma-${s.io.id}`), tocca = (x: Partial<Stato>) => { toccato.current = true; metti(x); };
  const momento = (quale: 'prima' | 'dopo') => { const [foto, cambia, nota] = quale === 'prima' ? [prima, setPrima, 'nota_prima' as const] : [dopo, setDopo, 'nota_dopo' as const]; return (
    <section className="momento" style={{ margin: 0 }}><h2>{quale === 'prima' ? 'Prima del lavoro' : 'Dopo il lavoro'}</h2>
      <FotoNuove foto={foto} cambia={(f) => { toccato.current = true; cambia(f); }} nome={quale === 'prima' ? 'Foto prima' : 'Foto dopo'} />
      <Campo nome="Nota">{(x) => <textarea id={x} style={{ minHeight: '3.25rem' }} placeholder={quale === 'prima' ? 'Per esempio che cosa hai trovato' : 'Per esempio che cosa resta da fare'} value={d[nota]} onChange={(e) => tocca({ [nota]: e.target.value })} />}</Campo></section>
  ); };

  return (
    <form className="pila larga" onSubmit={invia} onChangeCapture={() => { toccato.current = true; }}>
      {nuovo && momento('prima')}

      <div className="bc"><div className="bc-foglio">
        <TestaFoglio />
        <div className="bc-titolo"><h2>BOLLETTINO DI LAVORO</h2><div className={`bc-campo ${dubbio('data') ? 'incerto' : ''}`}><NomeCampo per={`${id}data`} incerto={dubbio('data')}>Data</NomeCampo><input id={`${id}data`} className="riga" type="date" required max={dataMassima} value={d.data} onChange={(e) => metti({ data: e.target.value })} /></div></div>
        <div className="bc-chi">
          <div>
            <div className={`bc-campo ${dubbio('cliente') ? 'incerto' : ''}`}><NomeCampo per={`${id}cliente`} incerto={dubbio('cliente')}>Cliente</NomeCampo><SceltaCliente id={`${id}cliente`} clienti={clienti} testo={d.cliente} cambia={prendiCliente} />
              {luogo && typeof luogo === 'object' && !d.cliente_id && luogo.clienti.length > 0 && <div className="accanto" role="group" aria-label="Clienti vicini">{luogo.clienti.slice(0, 3).map((v) => { const c = clienti.find((x) => x.id === v.id); return c && <button key={v.id} type="button" onClick={() => prendiCliente(c.nome, c)}><Users size={16} aria-hidden />{v.nome}</button>; })}</div>}</div>
            <div className="bc-campo"><NomeCampo per={`${id}via`}>Indirizzo</NomeCampo><Rigato id={`${id}via`} minimo={2} valore={d.indirizzo} cambia={(v) => metti({ indirizzo: v.replace(/\n/g, ' ') })} />
              {luogo === 'cerco' ? <small role="status">Cerco la via dove sei…</small> : luogo === 'negata' ? <small>La posizione è spenta: scrivi la via, oppure permettila nelle impostazioni del telefono.</small> : luogo?.luogo && luogo.luogo.indirizzo !== d.indirizzo ? <div className="accanto"><button type="button" onClick={() => metti({ indirizzo: luogo.luogo!.indirizzo })}><LocateFixed size={16} aria-hidden />{luogo.luogo.indirizzo}</button></div> : d.viaAutomatica && d.indirizzo === d.viaAutomatica ? <small>Presa da dove ti trovi: controlla il numero civico.</small> : null}
              {nuovo && s.posizione && sulPosto && !luogo && <div className="accanto"><button type="button" onClick={() => void cercaVia()}><LocateFixed size={16} aria-hidden />Metti la via dove sono</button></div>}</div>
          </div>
          <div>
            <div className="bc-campo"><NomeCampo per={`${id}tel`}>Telefono</NomeCampo><input id={`${id}tel`} className="riga" type="tel" autoComplete="off" value={d.telefono} onChange={(e) => metti({ telefono: e.target.value })} /></div>
            <div className="bc-campo"><NomeCampo per={`${id}mail`}>E-mail</NomeCampo><input id={`${id}mail`} className="riga" type="email" autoComplete="off" autoCapitalize="none" value={d.email} onChange={(e) => metti({ email: e.target.value })} /></div>
          </div>
        </div>
        <div className={`bc-campo ${dubbio('descrizione') ? 'incerto' : ''}`}><NomeCampo forte per={`${id}oggetto`} incerto={dubbio('descrizione')}>Oggetto dell’intervento</NomeCampo><Rigato id={`${id}oggetto`} minimo={2} valore={d.descrizione} cambia={(v) => metti({ descrizione: v })} /></div>
        <div className={`bc-tabella ${dubbio('materiali') ? 'incerto' : ''}`} role="group" aria-label="Materiale">
          <div><span>QTÀ</span><span>DESCRIZIONE MATERIALE{dubbio('materiali') && <span className="controlla">controlla</span>}</span></div>
          {righe.map((r, i) => <div key={i} className={i >= Math.max(4, usate + 1) ? 'avanzo' : ''}><input aria-label={`Quantità, riga ${i + 1}`} autoComplete="off" enterKeyHint="next" value={r.q} onKeyDown={aCapo} onChange={(e) => cambiaRiga(i, { q: e.target.value })} /><input aria-label={`Descrizione del materiale, riga ${i + 1}`} maxLength={300} enterKeyHint="next" value={r.t} onKeyDown={aCapo} onChange={(e) => cambiaRiga(i, { t: e.target.value })} /></div>)}
        </div>
        <div className="bc-campo"><NomeCampo forte per={`${id}note`}>Note</NomeCampo><Rigato id={`${id}note`} minimo={1} valore={d.note} cambia={(v) => metti({ note: v })} /></div>

        <fieldset className={`bc-mano ${dubbio('ore') || dubbio('operai') ? 'incerto' : ''}`} style={{ padding: 0, margin: 0, minWidth: 0 }}>
          <legend className="solo-lettori">Manodopera</legend>
          <header><b>MANODOPERA{(dubbio('ore') || dubbio('operai')) && <span className="controlla">controlla</span>}</b><span className="somma"><label htmlFor={`${id}ore`}>ORE</label>{semplice
            ? <input id={`${id}ore`} className="riga num" style={{ width: '7rem', textAlign: 'right', fontSize: '1.125rem' }} inputMode="decimal" autoComplete="off" placeholder="7.5" value={d.persone[0].righe[0].totale} onChange={(e) => cambiaOre(0, 0, { totale: e.target.value })} />
            : <output id={`${id}ore`}>{somma(d.persone) ? oreDecimali(somma(d.persone)) : ''}</output>}</span></header>
          <div className="bc-persone">
            {d.persone.map((p, i) => (
              <div className="bc-persona" key={i}>
                <div className="capo">
                  <select aria-label="Persona" value={p.utente_id} onChange={(e) => cambiaPersona(i, { utente_id: +e.target.value })}>{s.colleghi.filter((c) => c.id === p.utente_id || liberi.includes(c)).map((c) => <option key={c.id} value={c.id}>{s.nome(c.id)}</option>)}</select>
                  {semplice && <button type="button" className="bottone testo" style={{ marginLeft: 'auto' }} onClick={() => modo(0, 0, false)}>Metti gli orari</button>}
                  {d.persone.length > 1 && <button type="button" className="icona" aria-label={`Togli ${s.nome(p.utente_id)}`} onClick={() => metti({ persone: d.persone.filter((_, j) => j !== i) })}><Trash2 size={18} /></button>}
                </div>
                {!semplice && p.righe.map((r, k) => { const m = minutiRiga(r), c = `${id}${i}-${k}`; return (
                  <div className="bc-ore" key={k}>
                    {r.soloTotale ? <div className="bc-campo"><label className="bc-nome" htmlFor={`${c}t`}>Ore</label><input id={`${c}t`} className="riga" inputMode="decimal" placeholder="7.5" autoComplete="off" value={r.totale} onChange={(e) => cambiaOre(i, k, { totale: e.target.value })} /></div> : <>
                      <div className="bc-campo"><label className="bc-nome" htmlFor={`${c}i`}>Inizio</label><input id={`${c}i`} className="riga" type="time" value={r.inizio} onChange={(e) => cambiaOre(i, k, { inizio: e.target.value })} /></div>
                      <div className="bc-campo"><label className="bc-nome" htmlFor={`${c}f`}>Fine</label><input id={`${c}f`} className="riga" type="time" value={r.fine} onChange={(e) => cambiaOre(i, k, { fine: e.target.value })} /></div>
                      <div className="bc-campo"><label className="bc-nome" htmlFor={`${c}p`}>Pausa, min</label><input id={`${c}p`} className="riga" type="number" min={0} max={600} step={5} inputMode="numeric" value={r.pausa} onChange={(e) => cambiaOre(i, k, { pausa: e.target.value })} /></div></>}
                    <div className="bc-campo"><label className="bc-nome" htmlFor={`${c}k`}>Tipo</label><select id={`${c}k`} className="riga" value={r.tipo} onChange={(e) => cambiaOre(i, k, { tipo: e.target.value as TipoOra })}>{Object.entries(TIPI_ORA).map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></div>
                    <span className="tot">{!!m && m > 0 && ore(m)}{p.righe.length > 1 && <button type="button" className="icona" aria-label="Togli questa riga" onClick={() => cambiaPersona(i, { righe: p.righe.filter((_, j) => j !== k) })}><Trash2 size={18} /></button>}</span>
                    <button type="button" className="bottone testo modo" onClick={() => modo(i, k, !r.soloTotale)}>{r.soloTotale ? 'Metti gli orari' : 'Solo il totale'}</button>
                  </div>
                ); })}
                {!semplice && <button type="button" className="bottone testo" onClick={() => cambiaPersona(i, { righe: [...p.righe, riga(undefined, p.righe.at(-1)?.soloTotale ?? soloTotale)] })}><Plus size={18} aria-hidden />Altra fascia oraria</button>}
              </div>
            ))}
            {liberi.length > 0 && <div className="bc-persona"><button type="button" className="bottone testo" style={{ paddingInline: 0 }} onClick={() => metti({ persone: [...d.persone, { ...d.persone[0], utente_id: liberi[0].id, righe: d.persone[0].righe.map((r) => ({ ...r })) }] })}><UserPlus size={18} aria-hidden />Aggiungi un collega</button></div>}
          </div>
        </fieldset>

        {(nuovo || firme) && <div className="bc-firme">
          <div className="bc-firma">{firme?.operaio && d.firma_operaio === null ? <div className="spazio"><FirmaFatta id={firme.operaio.id} nome="Firma dell’operaio" /></div> : <FirmaPad nome="Spazio per la firma dell’operaio" valore={d.firma_operaio || null} cambia={(x) => { tocca({ firma_operaio: x }); if (x && !s.ufficio) ricorda(`firma-${s.io.id}`, x); }} />}
            <div className="sotto"><span>Firma operaio</span>{firme?.operaio && d.firma_operaio === null ? <button type="button" className="bottone testo piccolo" onClick={() => tocca({ firma_operaio: '' })}>Rifai</button> : d.firma_operaio ? <button type="button" className="bottone testo piccolo" onClick={() => tocca({ firma_operaio: firme?.operaio ? null : null })}>Cancella</button> : mia && !s.ufficio && <button type="button" className="bottone testo piccolo" onClick={() => tocca({ firma_operaio: mia })}>Usa la mia firma</button>}</div></div>
          <div className="bc-firma">{firme?.cliente && d.firma === null ? <div className="spazio"><FirmaFatta id={firme.cliente.id} nome="Firma del cliente" /></div> : <FirmaPad nome="Spazio per la firma del cliente" valore={d.firma || null} cambia={(x) => tocca({ firma: x })} />}
            <div className="sotto"><label className="fila" style={{ flex: 1, flexWrap: 'nowrap' }}><span style={{ whiteSpace: 'nowrap' }}>Firma cliente</span><input aria-label="Nome di chi firma" placeholder="nome di chi firma" autoComplete="off" value={d.firmatario} onChange={(e) => metti({ firmatario: e.target.value })} /></label>{firme?.cliente && d.firma === null ? <button type="button" className="bottone testo piccolo" onClick={() => tocca({ firma: '' })}>Rifai</button> : d.firma && <button type="button" className="bottone testo piccolo" onClick={() => tocca({ firma: null })}>Cancella</button>}</div></div>
        </div>}
        <p className="bc-nb">{AVVERTENZA}</p>
      </div></div>

      {nuovo && momento('dopo')}

      <section className="pila" style={{ margin: 0, gap: '1.1rem' }}>
        <div><h2>Per l’ufficio</h2><p className="tenue">Non compare sul foglio del cliente.</p></div>
        {d.persone.map((p, i) => <div key={i} className="campo"><span className="nome-campo">{d.persone.length > 1 || s.ufficio ? `Pranzo di ${s.nome(p.utente_id)}` : 'Dove hai pranzato quel giorno'}</span><SceltaPranzo valore={p.pranzo} cambia={(pranzo) => { toccato.current = true; cambiaPersona(i, { pranzo }); }} pagatoDa={p.pagatoDa} cambiaPagatoDa={(pagatoDa) => cambiaPersona(i, { pagatoDa })} />{!p.pranzo && giaSegnato && p.utente_id === s.io.id && <small>Già segnato: {giaSegnato.replace(/^P/, 'p')}.</small>}</div>)}
        <div className="griglia-campi">
          <Campo nome="Tipo di lavoro">{(x) => <select id={x} value={d.tipo_lavoro} onChange={(e) => metti({ tipo_lavoro: e.target.value as TipoLavoro })}>{Object.entries(TIPI_LAVORO).map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>}</Campo>
          {commesse.length > 0 && <Campo nome="Commessa">{(x) => <select id={x} value={d.commessa_id ?? ''} onChange={(e) => metti({ commessa_id: +e.target.value || null })}><option value="">Nessuna</option>{commesse.filter((c) => c.stato === 'aperta' || c.id === d.commessa_id).map((c) => <option key={c.id} value={c.id}>{c.codice} {c.descrizione}</option>)}</select>}</Campo>}
          {impianti.length > 0 && <Campo nome="Impianto" aiuto="Con “Manutenzione” aggiorna la prossima scadenza.">{(x) => <select id={x} value={d.impianto_id ?? ''} onChange={(e) => metti({ impianto_id: +e.target.value || null })}><option value="">Nessuno</option>{impianti.map((c) => <option key={c.id} value={c.id}>{[c.tipo, c.marca, c.ubicazione].filter(Boolean).join(', ')}</option>)}</select>}</Campo>}
          {!!cartelle?.cartelle.length && <Campo nome="Cartella dell’archivio">{(x) => <select id={x} value={d.cartella_id ?? ''} onChange={(e) => metti({ cartella_id: +e.target.value || null })}><option value="">Da archiviare</option>{opzioniCartelle(cartelle.cartelle).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>}</Campo>}
          {(!nuovo || s.ufficio) && <Campo nome="Numero sul foglio di carta">{(x) => <input id={x} value={d.numero_cartaceo} onChange={(e) => metti({ numero_cartaceo: e.target.value })} />}</Campo>}
        </div>
        {nuovo && d.posizione && <p className="tenue">Con il bollettino si registra dove sei adesso{luogo && typeof luogo === 'object' && luogo.luogo ? `: ${luogo.luogo.indirizzo}` : ''}. <button type="button" className="nudo" style={{ color: 'var(--accento)' }} onClick={() => metti({ posizione: null })}>Non registrarla</button></p>}
        {nuovo && s.posta && (d.email.trim() ? <label className="spunta"><input type="checkbox" checked={d.copia} onChange={(e) => metti({ copia: e.target.checked })} /><span>Manda subito una copia al cliente<small>Il PDF del bollettino a {d.email.trim()}</small></span></label> : <p className="tenue">Se scrivi l’e-mail del cliente sul foglio, puoi mandargli subito una copia.</p>)}
      </section>

      <div className="registra ferma">{nuovo && salvata && <span className="salvata">Bozza salvata alle {new Date(salvata).toLocaleTimeString('it-CH', { hour: '2-digit', minute: '2-digit' })}</span>}{chiudi && <Bottone onClick={chiudi}>Annulla</Bottone>}<Bottone tono="primario" type="submit" attesa={attesa}>{azione}</Bottone></div>
    </form>
  );
}
