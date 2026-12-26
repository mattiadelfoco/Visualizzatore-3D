import { Check } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { dataLunga, ore } from '../../../shared/date.ts';
import { TIPI_LAVORO, TIPI_ORA, type DaConfermare, type Intervento, type VoceOre } from '../../../shared/tipi.ts';
import { chiama, rinfresca, useDati, vai } from '../api.ts';
import { avvisa, Bottone, Caricamento, Etichetta, Link, Stato, Testata, useAzione, useSessione, Vuoto } from '../ui/base.tsx';
import { Foto, testoPranzo } from '../ui/pezzi.tsx';

type Foglio = DaConfermare['bollettini'][number];
const pulito = (b: Foglio) => b.stato === 'registrato' && !b.segnalazioni.some((x) => x.livello !== 'info');

/** Tutto quello che hanno mandato i tecnici, giorno per giorno, con un solo pulsante per confermarlo. */
export function PaginaConferme() {
  const s = useSessione(), { dati: d, errore } = useDati<DaConfermare>('/da-confermare', 15), [persona, setPersona] = useState(0), { attesa, esegui } = useAzione();
  if (!d) return <main><Caricamento errore={errore} /></main>;
  const suoi = (ids: number[]) => !persona || ids.includes(persona);
  const bollettini = d.bollettini.filter((b) => suoi([...b.operai, b.creato_da])), voci = d.ore.filter((v) => suoi([v.utente_id])), destinazioni = d.destinazioni.filter((i) => suoi([i.modifica!.da, ...i.tecnici]));
  const giorni = [...new Set([...bollettini.map((b) => b.data ?? ''), ...voci.map((v) => v.data), ...destinazioni.map((i) => i.data)])].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : b.localeCompare(a)));
  const puliti = bollettini.filter(pulito), facili = puliti.length + voci.length, tutto = bollettini.length + voci.length + destinazioni.length;
  const conferma = (idb: number[], ido: number[], fatto: string) => esegui(async () => {
    if (idb.length) await chiama('POST', '/bollettini/approva', { ids: idb });
    if (ido.length) await chiama('POST', '/ore/conferma', { ids: ido });
    rinfresca(); avvisa(fatto);
  });
  return (
    <main>
      <Testata titolo="Da confermare" sotto="Quello che hanno mandato i tecnici. Le ore contano già nel mensile: qui le controlli e le confermi.">
        <select className="semplice" style={{ width: 'auto' }} aria-label="Persona" value={persona} onChange={(e) => setPersona(+e.target.value)}><option value={0}>Tutte le persone</option>{s.operai.map((c) => <option key={c.id} value={c.id}>{s.nome(c.id)}</option>)}</select>
        {facili > 1 && <Bottone tono="primario" attesa={attesa} onClick={() => conferma(puliti.map((b) => b.id), voci.map((v) => v.id), `${facili} confermati`)}><Check size={18} aria-hidden />Conferma i {facili} senza avvisi</Bottone>}
      </Testata>
      {tutto === 0 && <Vuoto>{persona ? 'Di questa persona non c’è niente da confermare.' : 'Tutto confermato. Appena un tecnico manda qualcosa, lo trovi qui.'}</Vuoto>}
      {giorni.map((g) => {
        const bb = bollettini.filter((b) => (b.data ?? '') === g), vv = voci.filter((v) => v.data === g), dd = destinazioni.filter((i) => i.data === g), minuti = bb.reduce((t, b) => t + b.minuti, 0) + vv.reduce((t, v) => t + v.minuti, 0);
        return (
          <div key={g}>
            <div className="giorno-conferma"><h2>{g ? dataLunga(g).replace(/^./, (c) => c.toUpperCase()) : 'Senza data'}</h2>{minuti > 0 && <span className="num tenue">{ore(minuti)}</span>}</div>
            <div className="conferme">
              {dd.map((i) => <RigaDestinazione key={`d${i.id}`} i={i} />)}
              {bb.map((b) => <RigaBollettino key={`b${b.id}`} b={b} attesa={attesa} conferma={() => conferma([b.id], [], 'Bollettino confermato')} />)}
              {vv.map((v) => <RigaOre key={`o${v.id}`} v={v} attesa={attesa} conferma={() => conferma([], [v.id], 'Ore confermate')} />)}
            </div>
          </div>
        );
      })}
    </main>
  );
}

const orari = (vv: VoceOre[]) => vv.map((v) => `${v.inizio ? `${v.inizio}–${v.fine}` : ore(v.minuti)}${v.pausa_min ? ` meno ${v.pausa_min} min` : ''}${v.tipo === 'lavoro' ? '' : ` ${TIPI_ORA[v.tipo].toLowerCase()}`}`).join(', ');
const RigaPersona = ({ nome, minuti, children }: { nome: string; minuti?: number; children: ReactNode }) => <div><span>{nome}</span>{minuti !== undefined && <span className="num">{ore(minuti)}</span>}{children}</div>;

function RigaBollettino({ b, attesa, conferma }: { b: Foglio; attesa: boolean; conferma: () => void }) {
  const s = useSessione(), avvisi = b.segnalazioni.filter((x) => x.livello !== 'info');
  return (
    <article className="conferma">
      <div className="cosa">
        <Link a={`/bollettini/${b.id}`}>{b.cliente || (b.stato === 'in_lettura' ? 'Foto in lettura' : 'Cliente da indicare')}</Link>
        {b.indirizzo && <span>{b.indirizzo}</span>}<span className="tenue">{b.descrizione || TIPI_LAVORO[b.tipo_lavoro]}</span>{b.note && <span className="tenue">Nota: {b.note}</span>}
        {avvisi.length > 0 && <span className="avvertenze">{avvisi.map((x) => <span key={x.testo}>{x.testo}</span>)}</span>}
        {b.foto.length > 0 && <div className="miniature">{b.foto.slice(0, 6).map((f, n) => <Foto key={f.id} id={f.id} mime={f.mime} nome={`Foto ${n + 1} del bollettino ${b.numero}`} />)}</div>}
      </div>
      <div className="persone">{[...Map.groupBy(b.voci, (v) => v.utente_id)].map(([u, vv]) => { const p = testoPranzo(b.pranzi.find((x) => x.utente_id === u)); return <RigaPersona key={u} nome={s.nome(u)} minuti={vv.reduce((t, v) => t + v.minuti, 0)}><small className="num">{orari(vv)}</small>{p && <small>{p}</small>}</RigaPersona>; })}</div>
      <div className="decidi">{b.stato === 'registrato' ? <><Bottone tono="testo" onClick={() => vai(`/bollettini/${b.id}?correggi=1`)}>Correggi</Bottone><Bottone attesa={attesa} onClick={conferma}>Conferma</Bottone></> : <><Stato s={b.stato} />{b.stato === 'da_completare' && <Bottone onClick={() => vai(`/bollettini/${b.id}`)}>Completa</Bottone>}</>}</div>
    </article>
  );
}

function RigaOre({ v, attesa, conferma }: { v: VoceOre; attesa: boolean; conferma: () => void }) {
  const s = useSessione();
  return (
    <article className="conferma">
      <div className="cosa"><b>{TIPI_ORA[v.tipo]}</b><span className="tenue">{v.note || 'Ore senza bollettino'}</span></div>
      <div className="persone"><RigaPersona nome={s.nome(v.utente_id)} minuti={v.minuti}><small className="num">{orari([{ ...v, tipo: 'lavoro' }])}</small></RigaPersona></div>
      <div className="decidi"><Bottone tono="testo" onClick={() => vai(`/mensile?utente=${v.utente_id}&mese=${v.data.slice(0, 7)}`)}>Correggi</Bottone><Bottone attesa={attesa} onClick={conferma}>Conferma</Bottone></div>
    </article>
  );
}

const dove = (x: { cliente: string; cliente_testo?: string; indirizzo: string; contatto: string; telefono: string }) => [x.cliente || x.cliente_testo, x.indirizzo, x.contatto, x.telefono].filter(Boolean).join(', ') || 'nessuna destinazione';
function RigaDestinazione({ i }: { i: Intervento }) {
  const s = useSessione(), { attesa, esegui } = useAzione(), m = i.modifica!;
  const fai = (azione: 'conferma' | 'ripristina', fatto: string) => esegui(async () => { await chiama('POST', `/destinazioni/${i.id}/${azione}`); rinfresca(); }, fatto);
  return (
    <article className="conferma">
      <div className="cosa"><Etichetta tono="attesa">{m.nuovo ? 'Destinazione aggiunta' : 'Destinazione cambiata'} da {s.nome(m.da)}</Etichetta>
        <span className="cambio">{m.prima && <del>{dove(m.prima)}</del>}<b>{dove(i)}</b></span>{i.descrizione && <span className="tenue">{i.descrizione}</span>}{m.nota && <span>Nota: {m.nota}</span>}
        {i.foto.length > 0 && <div className="miniature">{i.foto.slice(0, 6).map((f, n) => <Foto key={f.id} id={f.id} da="foto-interventi" nome={`Foto ${n + 1}`} />)}</div>}</div>
      <div className="persone">{i.tecnici.map((t) => <RigaPersona key={t} nome={s.nome(t)}><small className="num">{i.ora ? `Alle ${i.ora}` : 'In giornata'}</small></RigaPersona>)}</div>
      <div className="decidi"><Bottone tono="testo" attesa={attesa} onClick={() => fai('ripristina', m.prima ? 'Rimessa la destinazione di prima' : 'Appuntamento tolto')}>{m.prima ? 'Rimetti com’era' : 'Togli'}</Bottone><Bottone attesa={attesa} onClick={() => fai('conferma', 'Destinazione confermata')}>Conferma</Bottone></div>
    </article>
  );
}
