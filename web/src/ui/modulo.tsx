import { Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { rinfresca } from '../api.ts';
import { Bottone, Campo, Finestra, useAzione } from './base.tsx';

type Valori = Record<string, any>;
export interface CampoModulo {
  k: string; nome: string; tipo?: 'testo' | 'area' | 'data' | 'numero' | 'ora' | 'si' | 'scelta' | 'telefono' | 'email' | 'persone';
  /** per `scelta` e `persone`; con chiave numerica o null il valore resta un numero */
  /** un comando fatto su misura, che può cambiare anche altri campi */
  rendi?: (id: string, v: Valori, metti: (x: Valori) => void) => ReactNode;
  opzioni?: [string | number | null, string][]; suggerimenti?: string[]; aiuto?: string; largo?: boolean; obbligatorio?: boolean; passo?: number; se?: (v: Valori) => boolean;
}

/** Finestra con i campi di una scheda: la usano clienti, impianti, commesse, personale, mezzi, piano… */
export function Modulo({ titolo, campi, iniziali, salva, elimina, chiudi, azione = 'Salva', fatto = 'Salvato', larga, cambiato, children }: {
  titolo: string; campi: CampoModulo[]; iniziali: Valori; salva: (v: Valori) => Promise<unknown>; elimina?: () => Promise<unknown>; chiudi: () => void; azione?: string; fatto?: string; larga?: boolean; cambiato?: (v: Valori, k: string) => Valori; children?: ReactNode;
}) {
  const [v, setV] = useState<Valori>(iniziali), [sicuro, setSicuro] = useState(false), { attesa, esegui } = useAzione();
  const metti = (k: string, x: unknown) => setV((p) => { const n = { ...p, [k]: x }; return cambiato ? cambiato(n, k) : n; });
  const invia = async (e: React.FormEvent) => { e.preventDefault(); if (await esegui(() => salva(v), fatto)) { rinfresca(); chiudi(); } };
  const id = `modulo-${titolo.replace(/\W/g, '')}`;
  return (
    <Finestra titolo={titolo} chiudi={chiudi} larga={larga} piede={<>
      {elimina && <Bottone tono={sicuro ? 'pericolo' : 'testo'} className="sinistra" attesa={attesa && sicuro} onClick={async () => { if (!sicuro) { setSicuro(true); return; } if (await esegui(elimina, 'Eliminato')) { rinfresca(); chiudi(); } }}><Trash2 size={18} aria-hidden />{sicuro ? 'Elimina davvero' : 'Elimina'}</Bottone>}
      <Bottone onClick={chiudi}>Annulla</Bottone><Bottone tono="primario" type="submit" form={id} attesa={attesa && !sicuro}>{azione}</Bottone>
    </>}>
      <form id={id} className="griglia-campi" onSubmit={invia}>{campi.filter((c) => !c.se || c.se(v)).map((c) => (c.rendi
        ? <Campo key={c.k} nome={c.nome} aiuto={c.aiuto} largo={c.largo}>{(x) => c.rendi!(x, v, (n) => setV((p) => ({ ...p, ...n })))}</Campo>
        : <CampoDi key={c.k} c={c} valore={v[c.k]} metti={(x) => metti(c.k, x)} />))}</form>
      {children}
    </Finestra>
  );
}

export function CampoDi({ c, valore, metti }: { c: CampoModulo; valore: any; metti: (v: any) => void }) {
  const t = c.tipo ?? 'testo';
  if (t === 'si') return <label className="spunta largo"><input type="checkbox" checked={!!valore} onChange={(e) => metti(e.target.checked)} /><span>{c.nome}{c.aiuto && <small style={{ display: 'block' }}>{c.aiuto}</small>}</span></label>;
  if (t === 'persone') return (
    <fieldset className="campo largo" style={{ border: 0, padding: 0, margin: 0 }}><legend className="nome-campo" style={{ padding: 0 }}>{c.nome}</legend><div className="fila">
      {c.opzioni!.map(([id, nome]) => <label key={id} className="spunta" style={{ marginRight: '.75rem' }}><input type="checkbox" checked={valore.includes(id)} onChange={(e) => metti(e.target.checked ? [...valore, id] : valore.filter((x: unknown) => x !== id))} />{nome}</label>)}
    </div></fieldset>
  );
  return (
    <Campo nome={c.nome} aiuto={c.aiuto} largo={c.largo || t === 'area'}>{(id) => {
      if (t === 'area') return <textarea id={id} value={valore ?? ''} onChange={(e) => metti(e.target.value)} />;
      if (t === 'scelta') return <select id={id} required={c.obbligatorio} value={valore ?? ''} onChange={(e) => { const o = c.opzioni!.find(([k]) => String(k ?? '') === e.target.value); metti(o ? o[0] : null); }}>{c.obbligatorio && valore == null && <option value="" disabled>Scegli</option>}{c.opzioni!.map(([k, n]) => <option key={String(k)} value={k ?? ''}>{n}</option>)}</select>;
      const tipo = { testo: 'text', data: 'date', numero: 'number', ora: 'time', telefono: 'tel', email: 'email' }[t];
      return <>
        <input id={id} type={tipo} required={c.obbligatorio} step={t === 'numero' ? (c.passo ?? 'any') : undefined} inputMode={t === 'numero' ? 'decimal' : undefined} list={c.suggerimenti ? `${id}-l` : undefined} value={valore ?? ''}
          onChange={(e) => metti(t === 'numero' ? (e.target.value === '' ? null : +e.target.value) : ['data', 'ora'].includes(t) ? e.target.value || null : e.target.value)} />
        {c.suggerimenti && <datalist id={`${id}-l`}>{c.suggerimenti.map((x) => <option key={x} value={x} />)}</datalist>}
      </>;
    }}</Campo>
  );
}
