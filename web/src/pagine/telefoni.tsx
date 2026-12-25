import { Copy, Power, RotateCw, Smartphone, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { StatoCollegamento, StatoCopie } from '../../../shared/tipi.ts';
import { chiama, rinfresca, useDati, vai } from '../api.ts';
import { avvisa, Bottone, Campo, Caricamento, Etichetta, Link, Testata, useAzione, useSessione } from '../ui/base.tsx';

const alle = (iso: string) => new Date(iso).toLocaleTimeString('it-CH', { hour: '2-digit', minute: '2-digit' });
const comando = (cosa: string, corpo: object = {}) => async () => { await chiama('POST', `/telefoni/${cosa}`, corpo); rinfresca(); };
export const copiaTesto = (t: string, fatto: string) => navigator.clipboard.writeText(t).then(() => avvisa(fatto), () => avvisa('Seleziona il testo e copialo a mano.', 'errore'));

const FASI: Record<StatoCollegamento['fase'], [string, 'neutro' | 'attesa' | 'fatto' | 'avviso']> = { spento: ['spento', 'neutro'], avvio: ['si sta collegando', 'attesa'], accesso: ['aspetta il tuo sì', 'attesa'], attivo: ['collegati', 'fatto'], errore: ['non collegati', 'avviso'] };

export function PaginaTelefoni() {
  const s = useSessione(), { dati: d, errore } = useDati<StatoCollegamento & { app: boolean }>('/telefoni', 3), { attesa, esegui } = useAzione(), [indirizzo, setIndirizzo] = useState('');
  if (!d) return <main style={{ maxWidth: '54rem' }}><Testata titolo="Telefoni" /><Caricamento errore={errore} /></main>;
  const spegni = (nome: string) => <Bottone attesa={attesa} onClick={() => void esegui(comando('spegni'))}><Power size={18} aria-hidden />{nome}</Bottone>;
  return (
    <main style={{ maxWidth: '54rem' }}>
      <Testata titolo="Telefoni" sotto="Come i telefoni dei tecnici mandano i dati a questo PC, con la rete mobile o il Wi-Fi." />
      <div className="pila" style={{ gap: '1.25rem' }}>
        <div className="foglio pila">
          <div className="titolo-riga" style={{ margin: 0 }}><h2>{d.modo === 'prova' ? 'Collegamento di prova' : 'Collegamento'}</h2><Etichetta tono={FASI[d.fase][1]}>{FASI[d.fase][0]}</Etichetta></div>
          {d.fase === 'spento' && <p>Adesso i telefoni non raggiungono questo PC. Quello che i tecnici inseriscono resta sul telefono e parte quando il collegamento torna.</p>}
          {d.fase === 'avvio' && <p>{d.indirizzo && d.controllo ? 'L’indirizzo è pronto, aspetto che risponda da internet. La prima volta può volerci qualche minuto.' : 'Sto aprendo il collegamento. Di solito basta meno di un minuto.'}</p>}
          {d.fase === 'accesso' && <><p>Si è aperta una pagina di Cloudflare: entra, scegli il dominio della ditta e conferma. Qui si aggiorna da solo.</p>{d.accesso && <div><a className="bottone secondario" href={d.accesso} target="_blank" rel="noreferrer">Apri la pagina di Cloudflare</a></div>}</>}
          {d.fase === 'errore' && <p className="nota">{d.errore}{d.modo && !/Riprova|riprova|scegli/.test(d.errore ?? '') ? ' Riprovo da solo ogni pochi secondi: controlla che il PC sia collegato a internet.' : ''}</p>}
          {d.indirizzo && <>
            <div className="fila" style={{ alignItems: 'end' }}><div style={{ flex: '1 1 16rem' }}><Campo nome="Indirizzo">{(id) => <input id={id} readOnly value={d.indirizzo!} onFocus={(e) => e.target.select()} />}</Campo></div><Bottone onClick={() => void copiaTesto(d.indirizzo!, 'Indirizzo copiato')}><Copy size={18} aria-hidden />Copia</Bottone></div>
            {d.controllo && <p className="tenue">{d.controllo.ok ? `Alle ${alle(d.controllo.quando)} rispondeva da internet.` : `Alle ${alle(d.controllo.quando)} non rispondeva ancora da internet.`}</p>}
          </>}
          {d.modo === 'prova' && <p className="tenue">L’indirizzo di prova cambia ogni volta che lo accendi e si spegne quando chiudi il programma. Per il lavoro di ogni giorno usa l’indirizzo fisso.</p>}
          {d.fase !== 'spento' && <div className="fila">{s.titolare && spegni(d.fase === 'accesso' ? 'Annulla' : 'Spegni')}{d.fase === 'attivo' && <Bottone tono="primario" onClick={() => vai('/personale')}><Users size={18} aria-hidden />Manda gli inviti</Bottone>}</div>}
        </div>

        {s.titolare && d.modo !== 'fisso' || d.fase === 'errore' ? <form className="foglio pila" onSubmit={(e) => { e.preventDefault(); void esegui(comando('fisso', { indirizzo })); }}>
          <h2>Indirizzo fisso</h2>
          {d.fisso && <div className="fila"><Bottone tono="primario" attesa={attesa} onClick={() => void esegui(comando('fisso'))}><RotateCw size={18} aria-hidden />Riaccendi {d.fisso}</Bottone></div>}
          <p>{d.fisso ? 'Oppure preparane un altro.' : 'Si prepara una volta e poi si riaccende da solo con il PC. Il collegamento è gratuito; serve un dominio gestito da Cloudflare. Il modo più semplice è comprare lì un .com.'}</p>
          <div className="fila" style={{ alignItems: 'end' }}><div style={{ flex: '1 1 16rem' }}><Campo nome="Indirizzo da usare" aiuto="Con un nome davanti al dominio, così il sito della ditta resta com’è.">{(id) => <input id={id} required autoCapitalize="none" spellCheck={false} placeholder="ore.tuaditta.com" value={indirizzo} onChange={(e) => setIndirizzo(e.target.value)} />}</Campo></div></div>
          <div><Bottone tono={d.fisso ? 'secondario' : 'primario'} type="submit" attesa={attesa}>Collega questo indirizzo</Bottone></div>
        </form> : null}

        {s.titolare && !d.modo && <div className="foglio pila">
          <h2>Prova subito</h2>
          <p>Accende un indirizzo provvisorio, senza iscrizioni. Va bene per provare con un telefono, non per lavorarci ogni giorno.</p>
          <div><Bottone attesa={attesa} onClick={() => void esegui(comando('prova'))}><Smartphone size={18} aria-hidden />Accendi per prova</Bottone></div>
        </div>}
        <p className="tenue">Il PC deve essere acceso e collegato a internet. Se è spento non si perde niente: i dati aspettano sui telefoni.</p>
      </div>
    </main>
  );
}

/** Nella pagina Oggi dell'ufficio, finché i telefoni non raggiungono il PC. */
export function AvvisoTelefoni() {
  const s = useSessione(), { dati: d } = useDati<StatoCollegamento>(s.telefoni ? '/telefoni' : null, 30);
  if (!d || d.fase === 'attivo') return null;
  return <p className="nota blu" style={{ marginBottom: '1.25rem' }}>{d.fase === 'spento' ? 'I telefoni dei tecnici non sono ancora collegati a questo PC. ' : 'In questo momento i telefoni non raggiungono questo PC. '}<Link a="/telefoni">Apri Telefoni</Link></p>;
}

export function CopiaDiSicurezza() {
  const { dati: d } = useDati<StatoCopie>('/copie'), [cartella, setCartella] = useState<string | null>(null), { attesa, esegui } = useAzione();
  useEffect(() => { if (d && cartella === null) setCartella(d.cartella || d.consigliata || ''); }, [d]);
  if (!d) return null;
  const scegli = (c: string) => esegui(async () => { await chiama('PUT', '/copie', { cartella: c }); rinfresca(); }, c ? 'Copia fatta. Da ora si aggiorna da sola' : 'Seconda copia tolta');
  return (
    <div className="foglio pila"><div className="titolo-riga"><h2>Copia di sicurezza</h2><Etichetta tono={d.errore ? 'avviso' : d.cartella ? 'fatto' : 'manca'}>{d.errore ? 'non riuscita' : d.cartella ? 'attiva' : 'solo su questo PC'}</Etichetta></div>
      <p>Tutti i dati stanno su questo PC. Se si rompe, li ritrovi solo se c’è una copia altrove: scegli una chiavetta, un disco di rete o una cartella OneDrive.</p>
      {d.errore && <p className="nota">{d.errore}</p>}
      <div className="fila" style={{ alignItems: 'end' }}><div style={{ flex: '1 1 16rem' }}><Campo nome="Cartella della copia" aiuto={d.ultima ? `Ultima copia: ${new Date(d.ultima).toLocaleString('it-CH', { dateStyle: 'short', timeStyle: 'short' })}. Si aggiorna ogni ora.` : 'Il percorso completo, per esempio E:\\MexiA copia.'}>{(id) => <input id={id} spellCheck={false} value={cartella ?? ''} onChange={(e) => setCartella(e.target.value)} />}</Campo></div></div>
      <div className="fila"><Bottone disabled={!cartella?.trim()} attesa={attesa} onClick={() => void scegli(cartella!.trim())}>{d.cartella && cartella === d.cartella ? 'Copia adesso' : 'Usa questa cartella'}</Bottone>{d.cartella && <Bottone tono="testo" onClick={() => { setCartella(''); void scegli(''); }}>Non usarla più</Bottone>}</div>
      <p className="tenue">I dati di lavoro sono in {d.dati}</p>
    </div>
  );
}
