import { Plus } from 'lucide-react';
import { useState } from 'react';
import { dataBreve, dataLunga, dataMedia, giornoSettimana, giorniTra, GIORNI_BREVI, leggiOre, lunediDi, aggiungiGiorni, ore, oreDecimali } from '../../../shared/date.ts';
import { raccogliAvvisi, LUOGHI_PRANZO, TIPI_ASSENZA, TIPI_ORA, type Assenza, type LuogoPranzo, type MensileUtente, type Riga, type Saldo, type TipoAssenza, type TipoOra, type VoceOre } from '../../../shared/tipi.ts';
import { chiama, useDati, vai } from '../api.ts';
import { spedisci } from '../coda.ts';
import { avvisa, Bottone, Caricamento, Etichetta, Finestra, useSessione } from '../ui/base.tsx';
import { Modulo, type CampoModulo } from '../ui/modulo.tsx';
import { BarraSettimana, Giornata, IconaPranzo, PranzoGiorno } from '../ui/pezzi.tsx';

// ---- ore senza bollettino ----

export function ModuloVoce({ utente, data, voce, chiudi }: { utente: number; data: string; voce?: VoceOre; chiudi: () => void }) {
  const s = useSessione();
  const campi: CampoModulo[] = [
    { k: 'data', nome: 'Data', tipo: 'data', obbligatorio: true }, { k: 'tipo', nome: 'Tipo', tipo: 'scelta', opzioni: Object.entries(TIPI_ORA) },
    { k: 'inizio', nome: 'Inizio', tipo: 'ora' }, { k: 'fine', nome: 'Fine', tipo: 'ora' }, { k: 'pausa_min', nome: 'Pausa in minuti', tipo: 'numero', se: (v) => v.inizio && v.fine },
    { k: 'totale', nome: 'Ore in totale', aiuto: 'Solo se non hai gli orari. Per esempio 1.5 oppure 1h30.', se: (v) => !v.inizio && !v.fine }, { k: 'note', nome: 'Che cosa hai fatto', tipo: 'area' },
  ];
  if (s.ufficio && !voce) campi.unshift({ k: 'utente_id', nome: 'Persona', tipo: 'scelta', opzioni: s.operai.map((c) => [c.id, s.nome(c.id)]) });
  return <Modulo titolo={voce ? 'Correggi le ore' : 'Ore senza bollettino'} campi={campi} chiudi={chiudi} fatto={voce ? 'Ore corrette' : ''}
    iniziali={{ utente_id: utente, data, tipo: voce?.tipo ?? 'magazzino', inizio: voce?.inizio ?? null, fine: voce?.fine ?? null, pausa_min: voce?.pausa_min ?? 0, totale: voce && !voce.inizio ? oreDecimali(voce.minuti) : '', note: voce?.note ?? '' }}
    elimina={voce ? () => chiama('DELETE', `/ore/${voce.id}`) : undefined}
    salva={async (v) => {
      const orari = v.inizio && v.fine, minuti = orari ? 0 : leggiOre(v.totale);
      if (!orari && !minuti) throw new Error('Scrivi inizio e fine, oppure le ore in totale.');
      const dati = { ...v, inizio: orari ? v.inizio : null, fine: orari ? v.fine : null, pausa_min: v.pausa_min || 0, minuti: minuti || 0 };
      if (voce) return chiama('PUT', `/ore/${voce.id}`, dati);
      const r = await spedisci({ utente: s.io.id, tipo: 'ore', titolo: `Ore di ${TIPI_ORA[v.tipo as TipoOra].toLowerCase()} del ${dataBreve(v.data)}`, dati });
      avvisa(r ? 'Ore registrate' : 'Ore salve sul telefono: partono appena c’è rete');
    }} />;
}

// ---- assenze ----

export const giorniVacanza = (m: number, giorno: number) => { const n = Math.round((m / giorno) * 10) / 10; return `${n} ${n === 1 ? 'giorno' : 'giorni'}`; };
export function ModuloAssenza({ utente, assenza, dal, chiudi, tipo = 'vacanze' }: { utente: number; assenza?: Assenza; dal?: string; chiudi: () => void; tipo?: TipoAssenza }) {
  const s = useSessione();
  const campi: CampoModulo[] = [
    { k: 'tipo', nome: 'Tipo', tipo: 'scelta', largo: true, opzioni: Object.entries(TIPI_ASSENZA).filter(([k]) => s.ufficio || k !== 'ingiustificata').map(([k, t]) => [k, t.nome]) },
    { k: 'dal', nome: 'Dal', tipo: 'data', obbligatorio: true }, { k: 'al', nome: 'Al', tipo: 'data', obbligatorio: true },
    { k: 'ore', nome: 'Solo alcune ore', aiuto: 'Lascia vuoto per il giorno intero.', se: (v) => v.dal === v.al },
    { k: 'riferimento', nome: 'Numero del caso o del certificato', se: (v) => /malattia|infortunio/.test(v.tipo) }, { k: 'note', nome: 'Note', tipo: 'area' },
  ];
  if (s.ufficio && !assenza) campi.unshift({ k: 'utente_id', nome: 'Persona', tipo: 'scelta', largo: true, opzioni: s.operai.map((c) => [c.id, s.nome(c.id)]) });
  const inizio = assenza?.dal ?? dal ?? s.oggi;
  return <Modulo titolo={assenza ? 'Modifica assenza' : s.ufficio ? 'Nuova assenza' : 'Chiedi un’assenza'} azione={s.ufficio ? 'Salva' : 'Invia'} fatto={s.ufficio ? 'Assenza salvata' : 'Inviata all’ufficio'} campi={campi} chiudi={chiudi}
    iniziali={{ utente_id: utente, tipo: assenza?.tipo ?? tipo, dal: inizio, al: assenza?.al ?? inizio, ore: assenza?.minuti ? oreDecimali(assenza.minuti) : '', riferimento: assenza?.riferimento ?? '', note: assenza?.note ?? '' }}
    cambiato={(v, k) => (k === 'dal' && v.dal && (!v.al || v.al < v.dal) ? { ...v, al: v.dal } : v)}
    elimina={assenza ? () => chiama('DELETE', `/assenze/${assenza.id}`) : undefined}
    salva={({ ore: o, ...v }) => {
      const minuti = v.dal === v.al && o ? leggiOre(o) : null;
      if (v.dal === v.al && o && !minuti) throw new Error('Non capisco le ore: scrivi per esempio 4 oppure 4.5.');
      return chiama(assenza ? 'PUT' : 'POST', assenza ? `/assenze/${assenza.id}` : '/assenze', { ...v, minuti });
    }} />;
}

export function CifreSaldo({ s }: { s: Saldo }) {
  return (
    <div className="cifre">
      <div className="cifra"><span>Vacanze da fare</span><b>{giorniVacanza(s.vacanze.residue, s.minutiGiorno)}</b></div>
      <div className="cifra"><span>Ore da recuperare</span><b>{ore(s.ore.residue)}</b></div>
      {s.contatoreB.residue !== 0 && <div className="cifra"><span>Straordinari da pagare</span><b>{ore(s.contatoreB.residue)}</b></div>}
    </div>
  );
}

// ---- una giornata ----

export function FinestraGiorno({ utente, riga, chiuso, chiudi }: { utente: number; riga: Riga; chiuso: boolean; chiudi: () => void }) {
  const s = useSessione(), data = riga.data;
  const { dati: voci, errore } = useDati<(VoceOre & { cliente: string })[]>(`/ore?utente=${utente}&data=${data}`);
  const [modulo, setModulo] = useState<VoceOre | 'ore' | 'assenza' | null>(null);
  const futuro = data > s.oggi, scrivibile = !chiuso && !futuro && (s.ufficio || giorniTra(data, s.oggi) <= s.giorniIndietro);
  if (modulo === 'assenza') return <ModuloAssenza utente={utente} dal={data} chiudi={chiudi} />;
  if (modulo) return <ModuloVoce utente={utente} data={data} voce={modulo === 'ore' ? undefined : modulo} chiudi={() => setModulo(null)} />;
  return (
    <Finestra titolo={<span>{dataLunga(data)}{s.ufficio && <span className="tenue">, {s.nome(utente)}</span>}</span>} chiudi={chiudi}
      piede={!chiuso && <>{(s.ufficio || futuro) && <Bottone onClick={() => setModulo('assenza')}>{s.ufficio ? 'Segna assenza' : 'Chiedi assenza'}</Bottone>}{scrivibile && <><Bottone onClick={() => setModulo('ore')}>Ore senza bollettino</Bottone><Bottone tono="primario" onClick={() => vai(`/bollettini/nuovo?data=${data}&utente=${utente}`)}><Plus size={18} aria-hidden />Bollettino</Bottone></>}</>}>
      {riga.festa && <p>{riga.festa}{!riga.festaPagata && ' (non pagata)'}</p>}
      {riga.assenze.map((a, i) => <p key={i}><Etichetta tono="fatto">{TIPI_ASSENZA[a.tipo].nome}</Etichetta> <span className="num">{ore(a.minuti)}</span></p>)}
      {riga.picchetto && <p><Etichetta tono="attesa">Picchetto</Etichetta></p>}
      {!voci ? <Caricamento errore={errore} /> : <>
        {voci.some((v) => v.inizio) && <Giornata voci={voci} />}
        {voci.length === 0 ? <p className="tenue">{futuro ? 'Giorno non ancora arrivato.' : 'Nessuna ora registrata.'}</p> : (
          <div className="lista">{voci.map((v) => (
            <button key={v.id} type="button" disabled={!v.bollettino_id && !scrivibile} onClick={() => (v.bollettino_id ? vai(`/bollettini/${v.bollettino_id}`) : setModulo(v))}>
              <span><b>{v.bollettino_id ? v.cliente : TIPI_ORA[v.tipo]}</b><small style={{ display: 'block' }}>{[v.inizio && `${v.inizio}–${v.fine}`, v.pausa_min ? `pausa ${v.pausa_min} min` : '', v.bollettino_id && v.tipo !== 'lavoro' ? TIPI_ORA[v.tipo].toLowerCase() : '', v.note].filter(Boolean).join(', ')}</small></span><b className="num">{ore(v.minuti)}</b>
            </button>
          ))}</div>
        )}
      </>}
      {!futuro && <div className="campo"><span className="nome-campo">Pranzo</span><PranzoGiorno utente={utente} data={data} dove={riga.pranzo} pagatoDa={riga.pagatoDa} disabilitato={!scrivibile} /></div>}
      {chiuso && <p className="tenue">Il mese è chiuso: le ore non si possono più cambiare.</p>}
    </Finestra>
  );
}

// ---- il mese di una persona ----

export function MeseDi({ m, chiuso }: { m: MensileUtente; chiuso: boolean }) {
  const s = useSessione(), [aperto, setAperto] = useState<Riga | null>(null), t = m.totali;
  const pranzi = (Object.keys(LUOGHI_PRANZO) as LuogoPranzo[]).filter((l) => t.pranzi[l]).map((l) => `${t.pranzi[l]} ${LUOGHI_PRANZO[l].toLowerCase()}`);
  // Chi ha pagato al ristorante, dal più frequente: serve per i rimborsi.
  const pagati = [...Map.groupBy(m.giorni.filter((g) => g.pranzo === 'ristorante'), (g) => g.pagatoDa || 'da indicare')].map(([chi, gg]) => ({ chi, n: gg.length })).sort((a, b) => b.n - a.n);
  const cifre: [string, string][] = [['Ore lavorate', ore(t.lavorati)]];
  if (t.festivita) cifre.push(['Feste pagate', ore(t.festivita)]);
  for (const [k, v] of Object.entries(t.assenze)) cifre.push([TIPI_ASSENZA[k as TipoAssenza].nome, ore(v)]);
  if (t.contatoreA) cifre.push(['Contatore A', ore(t.contatoreA)]);
  if (t.contatoreB) cifre.push([`Contatore B, +${s.supplementi.contatoreB}%`, ore(t.contatoreB)]);
  if (t.serali) cifre.push([`Ore serali, +${s.supplementi.serale}%`, ore(t.serali)]);
  if (t.notturni) cifre.push([`Ore notturne, +${s.supplementi.notturno}%`, ore(t.notturni)]);
  if (t.festivi) cifre.push([`Domenica e feste, +${s.supplementi.festivo}%`, ore(t.festivi)]);
  if (t.mancanti) cifre.push(['Ore mancanti', ore(t.mancanti)]);
  const righe: React.ReactNode[] = [];
  m.giorni.forEach((g, i) => {
    const pausa = giornoSettimana(g.data) > 4 || g.festaPagata, manca = g.scoperti > 0 && g.data < s.oggi;
    righe.push(
      <button key={g.data} type="button" className={`giorno ${pausa && !g.lavorati ? 'pausa' : ''} ${manca ? 'manca' : ''}`} onClick={() => setAperto(g)}>
        <span className="num">{GIORNI_BREVI[giornoSettimana(g.data)]} <b>{+g.data.slice(8)}</b></span>
        <span>{g.lavorati > 0 && g.inizio ? <span className="num">{g.inizio}–{g.fine}</span> : g.assenze[0] ? TIPI_ASSENZA[g.assenze[0].tipo].nome : g.festa ?? (manca ? 'Mancano le ore' : g.picchetto ? 'Picchetto' : '')}{g.lavorati > 0 && g.assenze[0] && <small> e {TIPI_ASSENZA[g.assenze[0].tipo].nome.toLowerCase()}</small>}{g.inAttesa > 0 && <> <Etichetta tono="manca">da completare</Etichetta></>}</span>
        <span className="ore"><IconaPranzo dove={g.pranzo} pagatoDa={g.pagatoDa} />{g.lavorati ? ore(g.lavorati) : g.accreditati ? <span className="tenue">{ore(g.accreditati)}</span> : ''}</span>
      </button>,
    );
    if (giornoSettimana(g.data) === 6 || i === m.giorni.length - 1) { const w = m.settimane.find((x) => x.lunedi === lunediDi(g.data)); if (w && w.previsti + w.lavorati > 0) righe.push(<div key={`s${g.data}`} className="giorno-settimana"><BarraSettimana s={w} titolo={`Settimana ${w.numero}, ${dataMedia(w.lunedi).slice(4)} – ${dataMedia(aggiungiGiorni(w.lunedi, 6)).slice(4)}`} /></div>); }
  });
  return (
    <>
      <div className="foglio pila"><div className="cifre">{cifre.map(([n, v]) => <div key={n} className="cifra"><span>{n}</span><b>{v}</b></div>)}</div>{pranzi.length > 0 && <p className="tenue">Pranzi: {pranzi.join(', ')}.{pagati.length > 0 && ` Al ristorante ha pagato: ${pagati.map((x) => `${x.chi} (${x.n})`).join(', ')}.`}</p>}</div>
      {m.segnalazioni.length > 0 && <div className="nota" style={{ marginTop: '1rem' }}><b>Da controllare</b><ul>{raccogliAvvisi(m.segnalazioni).map((x, i) => <li key={i}>{x.data ? `${dataMedia(x.data)}: ` : ''}{x.testo}</li>)}</ul></div>}
      <section className="giorni-mese" aria-label="Giorni del mese">{righe}</section>
      {aperto && <FinestraGiorno utente={m.utente.id} riga={m.giorni.find((g) => g.data === aperto.data) ?? aperto} chiuso={chiuso} chiudi={() => setAperto(null)} />}
    </>
  );
}
