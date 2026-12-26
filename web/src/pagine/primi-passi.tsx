import { Check } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { Cartella, StatoArchivio, StatoCollegamento, StatoCopie, Utente } from '../../../shared/tipi.ts';
import { useDati, vai } from '../api.ts';
import { Bottone, useSessione } from '../ui/base.tsx';

/** Quello che serve per partire, in ordine. Sparisce da solo quando è tutto fatto, o quando lo si chiude. */
export function PrimiPassi({ altrimenti }: { altrimenti?: ReactNode }) {
  const s = useSessione(), serve = s.titolare && !s.demo, [via, setVia] = useState(() => { try { return localStorage.getItem('primi-passi') === 'no'; } catch { return false; } });
  const { dati: utenti } = useDati<Utente[]>(serve && !via ? '/utenti' : null, 60), { dati: telefoni } = useDati<StatoCollegamento>(serve && !via && s.telefoni ? '/telefoni' : null, 30), { dati: copie } = useDati<StatoCopie>(serve && !via && s.telefoni ? '/copie' : null), { dati: arc } = useDati<{ cartelle: Cartella[] }>(serve && !via ? '/cartelle' : null), { dati: cartella } = useDati<StatoArchivio>(serve && !via && s.telefoni ? '/archivio/cartella' : null);
  if (!serve || via) return altrimenti;
  if (!utenti || !arc || (s.telefoni && (!telefoni || !copie || !cartella))) return null;
  const tecnici = utenti.filter((u) => u.attivo && u.ruolo === 'tecnico');
  const passi: { fatto: boolean; nome: string; aiuto: string; azione: string; a: string }[] = [
    { fatto: s.modello !== null, nome: 'Carica il vostro bollettino', aiuto: 'Il PDF vuoto della ditta: modulo e PDF escono uguali alla carta.', azione: 'Carica il foglio', a: '/impostazioni?scheda=azienda' },
    { fatto: tecnici.length > 0, nome: 'Aggiungi i tecnici', aiuto: 'Ognuno ha il suo nome utente e la sua password.', azione: 'Aggiungi', a: '/personale?nuovo=1' },
    ...(s.telefoni ? [{ fatto: !!telefoni!.indirizzo || !!telefoni!.fisso, nome: 'Collega i telefoni', aiuto: 'Così i tecnici mandano i bollettini da dove sono, con dati mobili o Wi-Fi.', azione: 'Collega', a: '/telefoni' }] : []),
    { fatto: tecnici.some((u) => u.dispositivi || u.ha_password), nome: 'Dai l’app ai tecnici', aiuto: 'Un codice da inquadrare o un link da mandare, per telefono e tablet.', azione: 'Dai l’app', a: '/personale' },
    { fatto: s.letturaAttiva, nome: 'Accendi la lettura automatica', aiuto: 'Foto e PDF dei bollettini si compilano da soli. Senza, le ore si scrivono a mano.', azione: 'Accendi', a: '/impostazioni?scheda=lettura' },
    { fatto: s.posta, nome: 'Collega l’email della ditta', aiuto: 'Per mandare il bollettino al cliente appena è firmato.', azione: 'Collega', a: '/impostazioni?scheda=email' },
    { fatto: arc.cartelle.length > 0, nome: 'Crea le cartelle dell’archivio', aiuto: 'Una per commessa o lavoro: i bollettini si trascinano dentro.', azione: 'Crea', a: '/archivio' },
    ...(s.telefoni ? [{ fatto: !!copie!.cartella, nome: 'Scegli dove fare la copia di sicurezza', aiuto: 'Una chiavetta, un disco di rete o OneDrive: se il PC si rompe non perdi niente.', azione: 'Scegli', a: '/impostazioni?scheda=archivio' }] : []),
  ];
  const fatti = passi.filter((p) => p.fatto).length;
  if (fatti === passi.length) return altrimenti;
  const prossimo = passi.findIndex((p) => !p.fatto);
  return (
    <section className="primi" aria-label="Primi passi" style={{ marginTop: 0 }}>
      <div className="titolo-riga" style={{ margin: 0 }}><div><h2>Per partire</h2><p className="tenue">{fatti} di {passi.length} fatti</p></div><Bottone tono="testo" onClick={() => { setVia(true); try { localStorage.setItem('primi-passi', 'no'); } catch { /* navigazione privata */ } }}>Nascondi</Bottone></div>
      <div className="progresso" role="img" aria-label={`${fatti} passi su ${passi.length}`}><i style={{ width: `${(fatti / passi.length) * 100}%` }} /></div>
      <ol>{passi.map((p, i) => <li key={p.nome} className={p.fatto ? 'fatto' : ''}><span className="segno">{p.fatto && <Check size={16} aria-label="Fatto" />}</span><span>{p.nome}{!p.fatto && <small>{p.aiuto}</small>}</span>{!p.fatto && <Bottone tono={i === prossimo ? 'primario' : 'testo'} onClick={() => vai(p.a)}>{p.azione}</Bottone>}</li>)}</ol>
    </section>
  );
}
