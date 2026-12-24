import { useState, type ReactNode } from 'react';
import { chiama, useDati, vai } from '../api.ts';
import { Bottone, Campo, Caricamento, useAzione } from '../ui/base.tsx';

function Foglio({ titolo, sotto, azione, invia, children }: { titolo: string; sotto?: ReactNode; azione: string; invia: () => Promise<unknown>; children: ReactNode }) {
  const { attesa, esegui } = useAzione();
  return (
    <div className="ingresso"><form onSubmit={(e) => { e.preventDefault(); void esegui(invia); }}>
      <div><h1>{titolo}</h1>{sotto && <p className="tenue" style={{ marginTop: '.3rem' }}>{sotto}</p>}</div>
      {children}
      <Bottone tono="primario" type="submit" attesa={attesa} className="pieno">{azione}</Bottone>
    </form></div>
  );
}

export function Entra({ azienda, entrato }: { azienda: string; entrato: () => void }) {
  const [username, setUsername] = useState(''), [password, setPassword] = useState('');
  return (
    <Foglio titolo={azienda || 'IdroOre'} sotto="Bollettini e ore" azione="Entra" invia={async () => { await chiama('POST', '/entra', { username, password }); entrato(); }}>
      <Campo nome="Nome utente">{(id) => <input id={id} autoComplete="username" autoCapitalize="none" required value={username} onChange={(e) => setUsername(e.target.value)} />}</Campo>
      <Campo nome="Password">{(id) => <input id={id} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />}</Campo>
      <small>Password dimenticata? L’ufficio può mandarti un nuovo invito dalla pagina Personale.</small>
    </Foglio>
  );
}

export function Configura({ fatto, serveCodice }: { fatto: () => void; serveCodice: boolean }) {
  // Il link dato dall'installazione porta già il codice: /#codice=…
  const [d, setD] = useState({ codice: /^#codice=([\w-]+)$/.exec(location.hash)?.[1] ?? '', azienda: '', nome: '', cognome: '', username: '', password: '' });
  const campo = (k: keyof typeof d, nome: string, p: object = {}, aiuto?: string) => <Campo nome={nome} aiuto={aiuto}>{(id) => <input id={id} required value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} {...p} />}</Campo>;
  return (
    <Foglio titolo="Primo avvio" sotto="Crea l’accesso del titolare. Le altre persone le aggiungi dopo, da Personale." azione="Crea e inizia" invia={async () => { await chiama('POST', '/configura', d); if (location.hash) history.replaceState(null, '', '/'); fatto(); }}>
      {serveCodice && campo('codice', 'Codice di avvio', { autoComplete: 'off', autoCapitalize: 'none' }, 'È scritto alla fine dell’installazione, sul server.')}
      {campo('azienda', 'Nome dell’azienda', { autoComplete: 'organization' })}{campo('nome', 'Nome', { autoComplete: 'given-name' })}{campo('cognome', 'Cognome', { autoComplete: 'family-name' })}
      {campo('username', 'Nome utente', { autoComplete: 'username', autoCapitalize: 'none' })}{campo('password', 'Password', { type: 'password', autoComplete: 'new-password', minLength: 8 }, 'Almeno 8 caratteri.')}
    </Foglio>
  );
}

export function Invito({ token, fatto }: { token: string; fatto: () => void }) {
  const { dati, errore } = useDati<{ nome: string; username: string; azienda: string }>(`/invito/${token}`), [password, setPassword] = useState('');
  if (!dati) return <div className="ingresso"><div className="foglio"><Caricamento errore={errore} />{errore && <Bottone className="pieno" onClick={() => { vai('/', true); fatto(); }}>Vai all’accesso</Bottone>}</div></div>;
  return (
    <Foglio titolo={`Ciao ${dati.nome}`} sotto={`Scegli una password per i bollettini di ${dati.azienda}.`} azione="Salva ed entra" invia={async () => { await chiama('POST', `/invito/${token}`, { password }); vai('/', true); fatto(); }}>
      <Campo nome="Nome utente">{(id) => <input id={id} readOnly autoComplete="username" value={dati.username} />}</Campo>
      <Campo nome="Password" aiuto="Almeno 8 caratteri.">{(id) => <input id={id} type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />}</Campo>
    </Foglio>
  );
}
