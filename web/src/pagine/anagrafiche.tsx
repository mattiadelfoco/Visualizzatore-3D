import { Copy, Plus } from 'lucide-react';
import { useState } from 'react';
import { dataBreve, leggiOre, ore, oreDecimali } from '../../../shared/date.ts';
import { vacanzeCcl } from '../../../shared/ore.ts';
import { nomeCompleto, PERMESSI, type Cliente, type Commessa, type Impianto, type Mezzo, type Scadenza, type Utente } from '../../../shared/tipi.ts';
import { chiama, rinfresca, useDati, useRotta, vai } from '../api.ts';
import { Bottone, Caricamento, Etichetta, Finestra, Link, Pallino, Testata, useAzione, useSessione, Vuoto } from '../ui/base.tsx';
import { CodiceQr } from '../ui/codice-qr.tsx';
import { copiaTesto } from './telefoni.tsx';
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

// ---- personale ----

const RUOLI = { tecnico: 'Tecnico', ufficio: 'Amministrazione', titolare: 'Titolare' };

export function PaginaPersonale() {
  const s = useSessione(), { dati, errore } = useDati<Utente[]>('/utenti'), [modulo, setModulo] = useState<Partial<Utente> | null>(null), [invito, setInvito] = useState<{ u: Utente; url: string | null; giorni: number } | null>(null), { attesa, esegui } = useAzione();
  const invita = (u: Utente) => esegui(async () => { const r = await chiama<{ token: string; giorni: number; indirizzo?: string | null }>('POST', `/utenti/${u.id}/invito`), base = r.indirizzo === undefined ? location.origin : r.indirizzo; setInvito({ u, url: base && `${base}/invito/${r.token}`, giorni: r.giorni }); });
  const settimana = (o: number[] | null | undefined) => (o ?? s.orario.standard).reduce((a, b) => a + b, 0);
  const anno = +s.oggi.slice(0, 4);
  return (
    <main>
      <Testata titolo="Personale" sotto={dati && `${dati.filter((u) => u.attivo).length} persone attive`}><Bottone tono="primario" onClick={() => setModulo({})}><Plus size={18} aria-hidden />Persona</Bottone></Testata>
      {!dati ? <Caricamento errore={errore} /> : <div className="scorri"><table><thead><tr><th>Nome</th><th>Ruolo</th><th>Qualifica</th><th>Permesso</th><th>AVS</th><th className="n">Ore a settimana</th><th className="n">Vacanze</th><th>Accesso</th></tr></thead><tbody>{dati.map((u) => (
        <tr key={u.id} className="apre" onClick={() => setModulo(u)} style={u.attivo ? undefined : { opacity: .6 }}><td><span className="persona"><Pallino u={u} /><button type="button" className="nudo">{nomeCompleto(u)}</button></span></td><td>{RUOLI[u.ruolo]}{!u.attivo && ', non attivo'}</td><td>{u.qualifica}</td><td>{u.permesso || 'CH'}</td><td className="num">{u.avs}</td><td className="n">{u.in_mensile ? oreDecimali(settimana(u.orario)) : ''}</td><td className="n">{u.in_mensile ? `${u.vacanze_giorni} giorni` : ''}</td>
          <td onClick={(e) => e.stopPropagation()}>{u.attivo && !s.demo && <Bottone className="piccolo" tono="testo" attesa={attesa} onClick={() => invita(u)}>{u.ha_password ? 'Nuovo invito' : 'Manda l’invito'}</Bottone>}</td></tr>
      ))}</tbody></table></div>}
      {modulo && <Modulo larga titolo={modulo.id ? nomeCompleto(modulo as Utente) : 'Nuova persona'} chiudi={() => setModulo(null)}
        iniziali={{ nome: '', cognome: '', username: '', ruolo: 'tecnico', attivo: true, in_mensile: true, telefono: '', email: '', matricola: '', qualifica: '', data_nascita: null, avs: '', permesso: '', data_assunzione: null, data_cessazione: null, alias: '', colore: '#17596b', vacanze_giorni: 25, vacanze_iniziali: 25, ore_iniziali: 0, saldo_dal: s.oggi, costo_orario: null, ...modulo, settimana: oreDecimali(settimana(modulo.orario)) }}
        cambiato={(v, k) => {
          if (k === 'data_nascita' && v.data_nascita) return { ...v, vacanze_giorni: vacanzeCcl(v.data_nascita, anno) };
          if ((k === 'nome' || k === 'cognome') && !modulo.id && v.nome && v.cognome) return { ...v, username: (v.nome[0] + v.cognome).normalize('NFD').replace(/[^a-zA-Z]/g, '').toLowerCase() };
          return v;
        }}
        campi={[
          { k: 'nome', nome: 'Nome', obbligatorio: true }, { k: 'cognome', nome: 'Cognome', obbligatorio: true }, { k: 'username', nome: 'Nome utente', obbligatorio: true, aiuto: 'Ognuno ha il suo: serve per entrare, con la propria password.' }, { k: 'ruolo', nome: 'Ruolo', tipo: 'scelta', opzioni: Object.entries(RUOLI).filter(([k]) => s.titolare || k !== 'titolare') },
          { k: 'telefono', nome: 'Telefono', tipo: 'telefono' }, { k: 'email', nome: 'Email', tipo: 'email' }, { k: 'qualifica', nome: 'Qualifica', suggerimenti: ['Installatore idraulico AFC', 'Installatore di riscaldamenti AFC', 'Montatore di servizio', 'Capo montatore', 'Aiuto montatore CFP', 'Apprendista', 'Impiegato'] }, { k: 'matricola', nome: 'Numero di matricola' },
          { k: 'data_nascita', nome: 'Data di nascita', tipo: 'data', aiuto: 'Da qui si propongono i giorni di vacanza del CCL.' }, { k: 'avs', nome: 'Numero AVS', aiuto: '756.xxxx.xxxx.xx' }, { k: 'permesso', nome: 'Permesso', tipo: 'scelta', opzioni: Object.entries(PERMESSI) }, { k: 'data_assunzione', nome: 'Assunto il', tipo: 'data' }, { k: 'data_cessazione', nome: 'Fine del rapporto', tipo: 'data', se: () => !!modulo.id },
          { k: 'alias', nome: 'Come viene scritto sui bollettini', largo: true, aiuto: 'Soprannomi o sigle separati da virgola, per esempio “Gigi, L.B.”.' }, { k: 'in_mensile', nome: 'Compare nel mensile', tipo: 'si' },
          { k: 'settimana', nome: 'Ore a settimana', aiuto: 'Tempo pieno 40. Per un part-time si ripartono da lunedì a venerdì.', se: (v) => v.in_mensile }, { k: 'vacanze_giorni', nome: 'Giorni di vacanza all’anno', tipo: 'numero', se: (v) => v.in_mensile },
          { k: 'saldo_dal', nome: 'Il programma conta dal', tipo: 'data', obbligatorio: true, aiuto: 'Prima di questa data valgono i saldi qui sotto.', se: (v) => v.in_mensile }, { k: 'vacanze_iniziali', nome: 'Vacanze ancora da fare a quella data', tipo: 'numero', aiuto: 'In giorni, compresi quelli dell’anno in corso.', se: (v) => v.in_mensile }, { k: 'ore_iniziali', nome: 'Ore da recuperare a quella data', tipo: 'numero', se: (v) => v.in_mensile },
          { k: 'costo_orario', nome: 'Costo orario, CHF', tipo: 'numero', aiuto: 'Lo vede solo il titolare.', se: () => s.titolare }, { k: 'attivo', nome: 'Persona attiva', tipo: 'si', aiuto: 'Se lo togli non può più entrare; le sue ore restano.', se: () => !!modulo.id },
        ]}
        salva={({ settimana: w, ...v }) => {
          const tot = leggiOre(String(w), 7 * 1440), prima = settimana(modulo.orario);
          if (tot === null) throw new Error('Non capisco le ore a settimana.');
          const orario = tot === prima ? modulo.orario ?? null : tot === settimana(null) ? null : [0, 1, 2, 3, 4, 5, 6].map((i) => (i < 5 ? Math.floor(tot / 5) + (i < tot % 5 ? 1 : 0) : 0));
          return salvaIn('utenti', modulo.id)({ ...v, orario });
        }} />}
      {invito && <Finestra titolo={`Invito per ${invito.u.nome}`} chiudi={() => setInvito(null)}>{invito.url ? <div className="invito">
        <CodiceQr testo={invito.url} nome="Codice da inquadrare con il telefono" />
        <div className="pila">
          <p>Se è qui con te, fagli inquadrare il codice con la fotocamera del telefono. Altrimenti mandagli il link: vale {invito.giorni} giorni e una volta sola.</p>
          <input className="semplice" readOnly aria-label="Link di invito" value={invito.url} onFocus={(e) => e.target.select()} />
          <div className="fila"><Bottone tono="primario" onClick={() => void copiaTesto(invito.url!, 'Link copiato')}><Copy size={18} aria-hidden />Copia il link</Bottone>
            {invito.u.telefono && <a className="bottone secondario" target="_blank" rel="noreferrer" href={`https://wa.me/${numeroInternazionale(invito.u.telefono)}?text=${encodeURIComponent(`Ciao ${invito.u.nome}, da qui entri nel programma dei bollettini: ${invito.url}`)}`}>Manda su WhatsApp</a>}</div>
        </div></div> : <div className="pila"><p>I telefoni non sono ancora collegati a questo PC, quindi il link non funzionerebbe. Accendi prima il collegamento.</p><div><Bottone tono="primario" onClick={() => vai('/telefoni')}>Apri Telefoni</Bottone></div></div>}
      </Finestra>}
    </main>
  );
}
/** 079 123 45 67 → 41791234567 */
const numeroInternazionale = (t: string) => t.replace(/[^\d+]/g, '').replace(/^00/, '+').replace(/^0/, '+41').replace('+', '');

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
