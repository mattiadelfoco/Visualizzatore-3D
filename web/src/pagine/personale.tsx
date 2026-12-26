import { ArrowLeft, Copy, KeyRound, Pencil, Plus, QrCode, Smartphone, Unplug } from 'lucide-react';
import { useState } from 'react';
import { dataBreve, leggiOre, ore, oreDecimali } from '../../../shared/date.ts';
import { vacanzeCcl } from '../../../shared/ore.ts';
import { nomeCompleto, PERMESSI, type Accesso, type StatoCollegamento, type Utente } from '../../../shared/tipi.ts';
import { chiama, rinfresca, useDati, useRotta, vai } from '../api.ts';
import { avvisa, Bottone, Campo, Caricamento, Conferma, Etichetta, Finestra, Link, Pallino, Testata, useAzione, useSessione, Vuoto } from '../ui/base.tsx';
import { CodiceQr } from '../ui/codice-qr.tsx';
import { Modulo, type CampoModulo } from '../ui/modulo.tsx';
import { copiaTesto } from './telefoni.tsx';

const RUOLI = { tecnico: 'Tecnico', ufficio: 'Amministrazione', titolare: 'Titolare' };
type Persona = Utente & { ultimo_accesso: string | null; dispositivi: number; invito_scade: string | null };
const momento = (t: string) => new Date(t).toLocaleString('it-CH', { dateStyle: 'short', timeStyle: 'short' });

/** A che punto è una persona con l'app: è la prima cosa che l'ufficio vuole sapere. */
function StatoAccesso({ u }: { u: Persona }) {
  if (!u.attivo) return <Etichetta tono="neutro">Non attivo</Etichetta>;
  if (u.dispositivi) return <Etichetta tono="fatto">{u.ultimo_accesso ? `Attivo, visto ${momento(u.ultimo_accesso)}` : 'Attivo'}</Etichetta>;
  if (u.invito_scade) return <Etichetta tono="attesa">Invito mandato, vale fino al {dataBreve(u.invito_scade.slice(0, 10))}</Etichetta>;
  return <Etichetta tono="manca">{u.ha_password ? 'Password pronta, non ancora entrato' : 'Da invitare'}</Etichetta>;
}

export function PaginaPersonale() {
  const s = useSessione(), { query } = useRotta(), id = +(query.get('id') ?? 0), { dati, errore } = useDati<Persona[]>('/utenti', 30), [modulo, setModulo] = useState<Partial<Utente> | null>(query.get('nuovo') ? {} : null), [invita, setInvita] = useState<Pick<Utente, 'id' | 'nome' | 'telefono'> | null>(null);
  const uno = dati?.find((u) => u.id === id);
  if (id && !uno) return <main><Caricamento errore={errore} /></main>;
  return (
    <main>
      {uno ? <Scheda u={uno} modifica={() => setModulo(uno)} invita={() => setInvita(uno)} /> : <>
        <Testata titolo="Personale" sotto="Ogni tecnico ha il suo accesso: quello che manda porta il suo nome"><Bottone tono="primario" onClick={() => setModulo({})}><Plus size={18} aria-hidden />Aggiungi una persona</Bottone></Testata>
        {!dati ? <Caricamento errore={errore} /> : <div className="scorri"><table><thead><tr><th>Nome</th><th>Ruolo</th><th>Telefono</th><th>Accesso all’app</th><th /></tr></thead><tbody>{dati.map((u) => (
          <tr key={u.id} className="apre" onClick={() => vai(`/personale?id=${u.id}`)} style={u.attivo ? undefined : { opacity: .6 }}><td><span className="persona"><Pallino u={u} /><button type="button" className="nudo">{nomeCompleto(u)}</button></span></td><td>{RUOLI[u.ruolo]}{u.qualifica && <small style={{ display: 'block' }}>{u.qualifica}</small>}</td><td className="num">{u.telefono}</td><td><StatoAccesso u={u} /></td>
            <td className="n" onClick={(e) => e.stopPropagation()}>{u.attivo && !s.demo && !u.dispositivi && u.id !== s.io.id && <Bottone className="piccolo" onClick={() => setInvita(u)}><QrCode size={18} aria-hidden />Dai l’app</Bottone>}</td></tr>
        ))}</tbody></table></div>}
      </>}
      {modulo && <ModuloPersona modulo={modulo} chiudi={() => setModulo(null)} creata={(u) => { if (!s.demo) setInvita(u); }} />}
      {invita && <FinestraInvito u={invita} chiudi={() => { setInvita(null); rinfresca(); }} />}
    </main>
  );
}

/** La persona: come entra, da quali telefoni, che cosa ha fatto, e i suoi dati. */
function Scheda({ u, modifica, invita }: { u: Persona; modifica: () => void; invita: () => void }) {
  const s = useSessione(), mio = u.id === s.io.id, gestisce = !s.demo && (s.titolare || u.ruolo !== 'titolare'), { dati: accessi } = useDati<Accesso[]>(gestisce ? `/utenti/${u.id}/accessi` : null, 60);
  const [password, setPassword] = useState(false), [stacca, setStacca] = useState<Accesso | null>(null), settimana = (u.orario ?? s.orario.standard).reduce((a, b) => a + b, 0);
  return (
    <>
      <Testata titolo={<span className="persona"><Pallino u={u} />{u.nome} {u.cognome}</span>} sotto={<span className="fila"><Link a="/personale" className="fila"><ArrowLeft size={16} aria-hidden />Tutto il personale</Link><span>{RUOLI[u.ruolo]}{u.qualifica && `, ${u.qualifica}`}</span></span>}>
        <Bottone onClick={() => vai(`/bollettini?utente=${u.id}`)}>I suoi bollettini</Bottone><Bottone onClick={() => vai(`/mensile?utente=${u.id}`)}>Le sue ore</Bottone><Bottone tono="primario" onClick={modifica}><Pencil size={18} aria-hidden />Modifica i dati</Bottone>
      </Testata>
      <div className="due">
        <div className="pila larga">
          <section className="pila" style={{ margin: 0 }}><h2>Accesso all’app</h2>
            <dl className="definizioni"><dt>Nome utente</dt><dd>{u.username}</dd><dt>Password</dt><dd>{u.ha_password ? 'Impostata' : 'Non ancora scelta'}</dd><dt>Stato</dt><dd><StatoAccesso u={u} /></dd></dl>
            {gestisce && u.attivo && <div className="fila">{!mio && <Bottone tono={u.dispositivi ? 'secondario' : 'primario'} onClick={invita}><QrCode size={18} aria-hidden />{u.dispositivi ? 'Aggiungi un telefono o tablet' : 'Dai l’app'}</Bottone>}<Bottone onClick={() => setPassword(true)}><KeyRound size={18} aria-hidden />{u.ha_password ? 'Cambia la password' : 'Imposta la password'}</Bottone></div>}
          </section>
          {gestisce && <section className="pila" style={{ margin: 0, gap: '.5rem' }}><h2>Telefoni e computer collegati</h2>
            {!accessi ? <Caricamento /> : accessi.length === 0 ? <p className="tenue">Nessuno. Con “Dai l’app” gli mandi il link o gli fai inquadrare un codice.</p> : <div className="lista">{accessi.map((a) => <div key={a.id}><span className="fila"><Smartphone size={20} aria-hidden /><span>{a.dispositivo}{a.questo && ' (questo)'}<small style={{ display: 'block' }}>Ultimo uso {momento(a.ultimo ?? a.creata)}, collegato dal {dataBreve(a.creata.slice(0, 10))}</small></span></span>{!a.questo && <Bottone tono="testo" onClick={() => setStacca(a)}><Unplug size={18} aria-hidden />Scollega</Bottone>}</div>)}</div>}
          </section>}
          <section className="pila" style={{ margin: 0 }}><h2>Dati</h2>
            <dl className="definizioni">
              {u.telefono && <><dt>Telefono</dt><dd><a href={`tel:${u.telefono.replace(/[^\d+]/g, '')}`}>{u.telefono}</a></dd></>}{u.email && <><dt>Email</dt><dd><a href={`mailto:${u.email}`}>{u.email}</a></dd></>}
              <dt>Permesso</dt><dd>{PERMESSI[u.permesso]}</dd>{u.avs && <><dt>Numero AVS</dt><dd className="num">{u.avs}</dd></>}{u.data_nascita && <><dt>Nascita</dt><dd className="num">{dataBreve(u.data_nascita)}</dd></>}{u.data_assunzione && <><dt>Assunto il</dt><dd className="num">{dataBreve(u.data_assunzione)}</dd></>}{u.data_cessazione && <><dt>Fine del rapporto</dt><dd className="num">{dataBreve(u.data_cessazione)}</dd></>}
              {u.in_mensile && <><dt>Orario</dt><dd>{ore(settimana)} a settimana</dd><dt>Vacanze</dt><dd>{u.vacanze_giorni} giorni all’anno</dd></>}{u.alias && <><dt>Sui bollettini</dt><dd>{u.alias}</dd></>}
            </dl></section>
        </div>
        <Attivita u={u} />
      </div>
      {password && <FinestraPassword u={u} chiudi={() => setPassword(false)} />}
      {stacca && <Conferma titolo="Scollegare il dispositivo?" testo={<p>{stacca.dispositivo} non entra più finché non si rimettono nome utente e password. Se il telefono è perso, cambia anche la password.</p>} azione="Scollega" chiudi={() => setStacca(null)} fai={async () => { await chiama('DELETE', `/utenti/${u.id}/accessi/${stacca.id}`); rinfresca(); avvisa('Dispositivo scollegato'); }} />}
    </>
  );
}

interface VoceRegistro { id: number; quando: string; azione: string; oggetto: string; oggetto_id: number | null }
const OGGETTI: Record<string, string> = { bollettino: 'Bollettino', utente: 'Persona', intervento: 'Appuntamento', cartella: 'Cartella', mese: 'Mese', assenza: 'Assenza', cliente: 'Cliente', impostazioni: 'Impostazioni', programma: 'Programma', archivio: 'Archivio' };
function Attivita({ u }: { u: Utente }) {
  const [prima, setPrima] = useState<number[]>([]), { dati, errore } = useDati<VoceRegistro[]>(`/registro?utente=${u.id}${prima.length ? `&prima=${prima.at(-1)}` : ''}`), dove = (r: VoceRegistro) => (!r.oggetto_id ? null : r.oggetto === 'bollettino' ? `/bollettini/${r.oggetto_id}` : r.oggetto === 'cartella' ? `/archivio?cartella=${r.oggetto_id}` : null);
  return (
    <section className="pila" style={{ margin: 0, gap: '.5rem' }}><h2>Che cosa ha fatto</h2>
      {!dati ? <Caricamento errore={errore} /> : dati.length === 0 ? <Vuoto>Ancora niente.</Vuoto> : <ul className="cronaca">{dati.slice(0, 40).map((r) => { const l = dove(r), nome = OGGETTI[r.oggetto] ?? r.oggetto.replace(/^./, (c) => c.toUpperCase()); return <li key={r.id}><time dateTime={r.quando}>{momento(r.quando)}</time><span>{l ? <Link a={l}>{nome}</Link> : nome}: {r.azione}</span></li>; })}</ul>}
      {dati && <div className="fila">{prima.length > 0 && <Bottone tono="testo" onClick={() => setPrima(prima.slice(0, -1))}>Più recenti</Bottone>}{dati.length > 40 && <Bottone tono="testo" onClick={() => setPrima([...prima, dati[39].id])}>Più vecchi</Bottone>}</div>}
    </section>
  );
}

const inventa = () => { const n = crypto.getRandomValues(new Uint32Array(3)), parole = ['Acqua', 'Lago', 'Monte', 'Fiume', 'Valle', 'Ponte', 'Bosco', 'Sasso', 'Vento', 'Piazza', 'Torre', 'Pioggia', 'Neve', 'Grotto', 'Riva', 'Castagno']; return `${parole[n[0] % 16]}${parole[n[1] % 16]}${1000 + (n[2] % 9000)}`; };
function FinestraPassword({ u, chiudi }: { u: Utente; chiudi: () => void }) {
  const [p, setP] = useState(inventa), { attesa, esegui } = useAzione();
  return (
    <Finestra titolo={`Password di ${u.nome}`} chiudi={chiudi} piede={<><Bottone onClick={chiudi}>Annulla</Bottone><Bottone tono="primario" type="submit" form="password-persona" attesa={attesa}>Imposta la password</Bottone></>}>
      <form id="password-persona" className="pila" onSubmit={async (e) => { e.preventDefault(); if (await esegui(async () => { await chiama('POST', `/utenti/${u.id}/password`, { password: p }); rinfresca(); }, 'Password impostata')) chiudi(); }}>
        <p>Entra con il nome utente <b>{u.username}</b> e questa password.Poi può cambiarla dall’app.</p>
        <Campo nome="Password" aiuto="Almeno 8 caratteri. Scrivila adesso: dopo non si può più leggere.">{(id) => <input id={id} required minLength={8} maxLength={200} autoComplete="off" autoCapitalize="none" spellCheck={false} value={p} onChange={(e) => setP(e.target.value)} />}</Campo>
        <div className="fila"><Bottone onClick={() => void copiaTesto(`Nome utente: ${u.username}\nPassword: ${p}`, 'Copiata')}><Copy size={18} aria-hidden />Copia nome e password</Bottone></div>
        {u.ha_password && <p className="tenue">Chi era entrato con la password vecchia deve rientrare.</p>}
      </form>
    </Finestra>
  );
}

/** L'app a un tecnico: un codice da inquadrare, o un link da mandare. */
function FinestraInvito({ u, chiudi }: { u: Pick<Utente, 'id' | 'nome' | 'telefono'>; chiudi: () => void }) {
  const s = useSessione(), { dati: c } = useDati<StatoCollegamento>(s.telefoni ? '/telefoni' : null), [invito, setInvito] = useState<{ url: string | null; giorni: number } | null>(null), { attesa, esegui } = useAzione(), spento = s.telefoni && c && !c.indirizzo;
  const crea = () => void esegui(async () => { const r = await chiama<{ token: string; giorni: number; indirizzo?: string | null }>('POST', `/utenti/${u.id}/invito`), base = r.indirizzo === undefined ? location.origin : r.indirizzo; setInvito({ url: base && `${base}/invito/${r.token}`, giorni: r.giorni }); });
  return (
    <Finestra titolo={`Dai l’app a ${u.nome}`} chiudi={chiudi} larga={!!invito?.url} piede={!invito && !spento ? <><Bottone onClick={chiudi}>Più tardi</Bottone><Bottone tono="primario" attesa={attesa} onClick={crea}>Prepara l’invito</Bottone></> : <Bottone onClick={chiudi}>Chiudi</Bottone>}>
      {spento || (invito && !invito.url) ? <div className="pila"><p>I telefoni non sono ancora collegati a questo PC, quindi l’invito non funzionerebbe. Accendi prima il collegamento, poi torna qui.</p><div><Bottone tono="primario" onClick={() => vai('/telefoni')}>Apri Telefoni</Bottone></div></div>
        : !invito ? <p>Preparo un link personale: {u.nome} lo apre sul telefono o tablet Android, installa l’app, sceglie la sua password ed è dentro.</p>
        : <div className="invito"><CodiceQr testo={invito.url!} nome="Codice da inquadrare con il telefono" />
          <div className="pila">
            <ol style={{ margin: 0, paddingLeft: '1.2rem' }}><li>Inquadra il codice con la fotocamera, oppure apri il link.</li><li>Scarica l’app e installala.</li><li>Torna sulla pagina, tocca “Apri l’app” e scegli la password.</li></ol>
            <input className="semplice" readOnly aria-label="Link di invito" value={invito.url!} onFocus={(e) => e.target.select()} />
            <div className="fila"><Bottone tono="primario" onClick={() => void copiaTesto(invito.url!, 'Link copiato')}><Copy size={18} aria-hidden />Copia il link</Bottone>
              {u.telefono && <a className="bottone secondario" target="_blank" rel="noreferrer" href={`https://wa.me/${numeroInternazionale(u.telefono)}?text=${encodeURIComponent(`Ciao ${u.nome}, da qui entri nel programma dei bollettini: ${invito.url}`)}`}>Manda su WhatsApp</a>}</div>
            <p className="tenue">Il link vale {invito.giorni} giorni e una volta sola. Non mandarlo ad altri: chi lo apre entra come {u.nome}.</p>
          </div></div>}
    </Finestra>
  );
}
/** 079 123 45 67 → 41791234567 */
const numeroInternazionale = (t: string) => t.replace(/[^\d+]/g, '').replace(/^00/, '+').replace(/^0/, '+41').replace('+', '');

function ModuloPersona({ modulo, chiudi, creata }: { modulo: Partial<Utente>; chiudi: () => void; creata: (u: Pick<Utente, 'id' | 'nome' | 'telefono'>) => void }) {
  // Per cominciare bastano nome e telefono: il resto si completa quando serve.
  const [tutto, setTutto] = useState(!!modulo.id), SUBITO = ['nome', 'cognome', 'username', 'ruolo', 'telefono', 'email'];
  const s = useSessione(), anno = +s.oggi.slice(0, 4), settimana = (o: number[] | null | undefined) => (o ?? s.orario.standard).reduce((a, b) => a + b, 0);
  return (
    <Modulo larga titolo={modulo.id ? nomeCompleto(modulo as Utente) : 'Nuova persona'} azione={modulo.id ? 'Salva' : 'Crea'} fatto={modulo.id ? 'Salvato' : 'Persona creata'} chiudi={chiudi}
        iniziali={{ nome: '', cognome: '', username: '', ruolo: 'tecnico', attivo: true, in_mensile: true, telefono: '', email: '', matricola: '', qualifica: '', data_nascita: null, avs: '', permesso: '', data_assunzione: null, data_cessazione: null, alias: '', colore: '#17596b', vacanze_giorni: 25, vacanze_iniziali: 25, ore_iniziali: 0, saldo_dal: s.oggi, costo_orario: null, ...modulo, settimana: oreDecimali(settimana(modulo.orario)) }}
        cambiato={(v, k) => {
          if (k === 'data_nascita' && v.data_nascita) return { ...v, vacanze_giorni: vacanzeCcl(v.data_nascita, anno) };
          if ((k === 'nome' || k === 'cognome') && !modulo.id && v.nome && v.cognome) return { ...v, username: (v.nome[0] + v.cognome).normalize('NFD').replace(/[^a-zA-Z]/g, '').toLowerCase() };
          return v;
        }}
        campi={([
          { k: 'nome', nome: 'Nome', obbligatorio: true }, { k: 'cognome', nome: 'Cognome', obbligatorio: true }, { k: 'username', nome: 'Nome utente', obbligatorio: true, aiuto: 'Ognuno ha il suo: serve per entrare, con la propria password.' }, { k: 'ruolo', nome: 'Ruolo', tipo: 'scelta', opzioni: Object.entries(RUOLI).filter(([k]) => s.titolare || k !== 'titolare') },
          { k: 'telefono', nome: 'Telefono', tipo: 'telefono' }, { k: 'email', nome: 'Email', tipo: 'email' }, { k: 'qualifica', nome: 'Qualifica', suggerimenti: ['Installatore idraulico AFC', 'Installatore di riscaldamenti AFC', 'Montatore di servizio', 'Capo montatore', 'Aiuto montatore CFP', 'Apprendista', 'Impiegato'] }, { k: 'matricola', nome: 'Numero di matricola' },
          { k: 'data_nascita', nome: 'Data di nascita', tipo: 'data', aiuto: 'Da qui si propongono i giorni di vacanza del CCL.' }, { k: 'avs', nome: 'Numero AVS', aiuto: '756.xxxx.xxxx.xx' }, { k: 'permesso', nome: 'Permesso', tipo: 'scelta', opzioni: Object.entries(PERMESSI) }, { k: 'data_assunzione', nome: 'Assunto il', tipo: 'data' }, { k: 'data_cessazione', nome: 'Fine del rapporto', tipo: 'data', se: () => !!modulo.id },
          { k: 'alias', nome: 'Come viene scritto sui bollettini', largo: true, aiuto: 'Soprannomi o sigle separati da virgola, per esempio “Gigi, L.B.”.' }, { k: 'in_mensile', nome: 'Compare nel mensile', tipo: 'si' },
          { k: 'settimana', nome: 'Ore a settimana', aiuto: 'Tempo pieno 40. Per un part-time si ripartono da lunedì a venerdì.', se: (v) => v.in_mensile }, { k: 'vacanze_giorni', nome: 'Giorni di vacanza all’anno', tipo: 'numero', se: (v) => v.in_mensile },
          { k: 'saldo_dal', nome: 'Il programma conta dal', tipo: 'data', obbligatorio: true, aiuto: 'Prima di questa data valgono i saldi qui sotto.', se: (v) => v.in_mensile }, { k: 'vacanze_iniziali', nome: 'Vacanze ancora da fare a quella data', tipo: 'numero', aiuto: 'In giorni, compresi quelli dell’anno in corso.', se: (v) => v.in_mensile }, { k: 'ore_iniziali', nome: 'Ore da recuperare a quella data', tipo: 'numero', se: (v) => v.in_mensile },
          { k: 'costo_orario', nome: 'Costo orario, CHF', tipo: 'numero', aiuto: 'Lo vede solo il titolare.', se: () => s.titolare }, { k: 'attivo', nome: 'Persona attiva', tipo: 'si', aiuto: 'Se lo togli non può più entrare; le sue ore restano.', se: () => !!modulo.id },
        ] as CampoModulo[]).filter((c) => tutto || SUBITO.includes(c.k))}
        salva={async ({ settimana: w, ...v }) => {
          const tot = leggiOre(String(w), 7 * 1440), prima = settimana(modulo.orario);
          if (tot === null) throw new Error('Non capisco le ore a settimana.');
          const orario = tot === prima ? modulo.orario ?? null : tot === settimana(null) ? null : [0, 1, 2, 3, 4, 5, 6].map((i) => (i < 5 ? Math.floor(tot / 5) + (i < tot % 5 ? 1 : 0) : 0));
          const r = await chiama<{ id: number }>(modulo.id ? 'PUT' : 'POST', `/utenti${modulo.id ? `/${modulo.id}` : ''}`, { ...v, orario });
          if (!modulo.id) creata({ id: r.id, nome: v.nome, telefono: v.telefono });
        }}>
      {!tutto && <div style={{ marginLeft: '-.6rem' }}><Bottone tono="testo" onClick={() => setTutto(true)}><Plus size={18} aria-hidden />Altri dati: vacanze, orario, AVS, permesso</Bottone></div>}
    </Modulo>
  );
}
