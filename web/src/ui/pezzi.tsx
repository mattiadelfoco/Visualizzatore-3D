import { Building2, HardHat, Image as Icona, ImagePlus, UtensilsCrossed, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { dataMedia, durata, inMinuti, ore, oreDecimali } from '../../../shared/date.ts';
import { LUOGHI_PRANZO, TIPI_LAVORO, type BollettinoRiga, type LuogoPranzo, type Pranzo, type Settimana, type TipoOra } from '../../../shared/tipi.ts';
import { ambiente } from '../ambiente.ts';
import { chiama } from '../api.ts';
import { spedisci, useCoda } from '../coda.ts';
import { avvisa, Campo, Link, Stato, useSessione } from './base.tsx';

// ---- la giornata su una riga ----

type Fascia = { inizio: string | null; fine: string | null; tipo: TipoOra; minuti: number; cliente?: string };
export function Giornata({ voci, sottile, tacche = true }: { voci: Fascia[]; sottile?: boolean; tacche?: boolean }) {
  const f = voci.filter((v) => v.inizio && v.fine).map((v) => { const a = inMinuti(v.inizio!); return { ...v, a, b: a + durata(v.inizio!, v.fine!) }; }).sort((x, y) => x.a - y.a);
  const da = Math.min(360, ...f.map((x) => Math.floor(x.a / 120) * 120)), al = Math.max(1200, ...f.map((x) => Math.ceil(x.b / 120) * 120));
  const passo = al - da > 960 ? 240 : 120, x = (m: number) => `${((m - da) / (al - da)) * 100}%`;
  const testo = f.map((v) => `${v.inizio}–${v.fine}${v.cliente ? ` ${v.cliente}` : ''}`).join(', ');
  return (
    <div className={`giornata ${sottile ? 'sottile' : ''}`}>
      <div className="tubo" role="img" aria-label={testo || 'Nessun orario'}>
        {f.map((v, i) => <i key={i} className={v.tipo === 'viaggio' ? 'viaggio' : v.tipo === 'lavoro' ? '' : 'interno'} style={{ left: x(v.a), width: `calc(${x(v.b - v.a + da)})` }} title={`${v.inizio}–${v.fine} ${v.cliente ?? ''}`} />)}
      </div>
      {tacche && <div className="tacche" aria-hidden>{Array.from({ length: Math.floor((al - da) / passo) + 1 }, (_, i) => da + i * passo).map((m) => <span key={m} style={{ left: x(m) }}>{(m / 60) % 24}</span>)}</div>}
    </div>
  );
}

/** La settimana del CCL: 40 ore, poi il contatore A, poi il B. */
export function BarraSettimana({ s, titolo }: { s: Settimana; titolo?: string }) {
  const { orario } = useSessione();
  const scala = Math.max(orario.massimoSettimana, s.lavorati + s.accreditati, s.previsti);
  const straordinari = s.contatoreA + s.contatoreB, normali = s.lavorati + s.accreditati - straordinari, lavorate = Math.max(0, Math.min(s.lavorati, normali)), w = (m: number) => ({ width: `${(m / scala) * 100}%` });
  return (
    <div className="settimana">
      <div className="conto"><b>{titolo ?? `Settimana ${s.numero}`}</b><span className="num">{ore(s.lavorati + s.accreditati)} su {ore(s.previsti)}</span></div>
      <div className="misura" aria-hidden><i style={w(lavorate)} /><i className="acc" style={w(normali - lavorate)} /><i className="a" style={w(s.contatoreA)} /><i className="b" style={w(s.contatoreB)} /></div>
      {(s.accreditati > 0 || straordinari > 0 || s.mancanti > 0) && <div className="legenda">
        {s.accreditati > 0 && <span><i className="acc" />Feste e assenze {ore(s.accreditati)}</span>}
        {s.contatoreA > 0 && <span><i className="a" />Contatore A {ore(s.contatoreA)}</span>}
        {s.contatoreB > 0 && <span><i className="b" />Contatore B {ore(s.contatoreB)}</span>}
        {s.mancanti > 0 && <span>Mancano {ore(s.mancanti)}</span>}
      </div>}
    </div>
  );
}

// ---- pranzo ----

const ICONE_PRANZO = { cantiere: HardHat, ufficio: Building2, ristorante: UtensilsCrossed };
export const testoPranzo = (p: Pick<Pranzo, 'dove' | 'pagato_da'> | null | undefined) => (p?.dove ? `Pranzo ${LUOGHI_PRANZO[p.dove].toLowerCase()}${p.pagato_da ? `, pagato da ${p.pagato_da}` : ''}` : '');

/** Dove si è pranzato e, se al ristorante, chi ha pagato. */
export function SceltaPranzo({ valore, cambia, pagatoDa, cambiaPagatoDa, finito, disabilitato }: { valore: LuogoPranzo | null; cambia: (v: LuogoPranzo | null) => void; pagatoDa: string; cambiaPagatoDa: (v: string) => void; finito?: () => void; disabilitato?: boolean }) {
  const s = useSessione();
  return (
    <div>
      <div className="pranzo" role="group" aria-label="Dove è stato fatto il pranzo">
        {(Object.keys(LUOGHI_PRANZO) as LuogoPranzo[]).map((l) => { const I = ICONE_PRANZO[l]; return <button key={l} type="button" disabled={disabilitato} aria-pressed={valore === l} onClick={() => cambia(valore === l ? null : l)}><I size={18} aria-hidden />{LUOGHI_PRANZO[l].replace(/^(In|Al) /, '').replace(/^./, (c) => c.toUpperCase())}</button>; })}
      </div>
      {valore === 'ristorante' && <Campo nome="Pagato da">{(id) => <>
        <input id={id} list={`${id}-l`} maxLength={120} autoComplete="off" placeholder="Per esempio Ditta" disabled={disabilitato} value={pagatoDa} onChange={(e) => cambiaPagatoDa(e.target.value)} onBlur={finito} />
        <datalist id={`${id}-l`}>{['Ditta', 'Cliente', `${s.io.nome} ${s.io.cognome}`].map((x) => <option key={x} value={x} />)}</datalist>
      </>}</Campo>}
    </div>
  );
}

/** Il pranzo di una giornata, che si salva da solo: subito quando si sceglie dove, e poco dopo aver scritto chi ha pagato. */
export function PranzoGiorno({ utente, data, dove, pagatoDa, disabilitato }: { utente: number; data: string; dove: LuogoPranzo | null; pagatoDa: string; disabilitato?: boolean }) {
  const s = useSessione(), chiave = `pranzo-${utente}-${data}`, inAttesa = useCoda().find((x) => x.chiave === chiave);
  // Quello che aspetta la rete è più nuovo di quello che sa il server.
  const noto = inAttesa?.tipo === 'pranzo' ? inAttesa.dati : { dove, pagato_da: pagatoDa };
  const [v, setV] = useState({ dove: noto.dove, pagato_da: noto.pagato_da }), salvato = useRef(v), ultimo = useRef(v), attesa = useRef(0), scrive = useRef(false);
  ultimo.current = v;
  useEffect(() => { if (attesa.current || scrive.current) return; const n = { dove: noto.dove, pagato_da: noto.pagato_da }; salvato.current = n; setV(n); }, [noto.dove, noto.pagato_da]);
  const manda = async () => {
    clearTimeout(attesa.current); attesa.current = 0;
    const n = { ...ultimo.current, pagato_da: ultimo.current.dove === 'ristorante' ? ultimo.current.pagato_da.trim() : '' }, prima = salvato.current;
    if (n.dove === prima.dove && n.pagato_da === prima.pagato_da) return;
    salvato.current = n;
    try {
      const r = await spedisci({ utente: s.io.id, tipo: 'pranzo', titolo: `Pranzo di ${dataMedia(data)}`, chiave, dati: { utente_id: utente, data, ...n } });
      avvisa(`${testoPranzo(n) || 'Pranzo tolto'}${r ? '' : '. Parte appena c’è rete'}`);
    } catch (e) { salvato.current = prima; setV(prima); avvisa((e as Error).message, 'errore'); }
  };
  const mandaOra = useRef(manda);
  mandaOra.current = manda;
  useEffect(() => () => { if (attesa.current) void mandaOra.current(); }, []);
  return <SceltaPranzo valore={v.dove} pagatoDa={v.pagato_da} disabilitato={disabilitato} finito={() => { scrive.current = false; void manda(); }}
    cambia={(d) => { ultimo.current = { ...v, dove: d }; setV(ultimo.current); void manda(); }}
    cambiaPagatoDa={(p) => { scrive.current = true; setV({ ...v, pagato_da: p }); clearTimeout(attesa.current); attesa.current = window.setTimeout(() => void mandaOra.current(), 1500); }} />;
}
export function IconaPranzo({ dove, pagatoDa }: { dove: LuogoPranzo | null; pagatoDa?: string }) {
  if (!dove) return null;
  const I = ICONE_PRANZO[dove], testo = testoPranzo({ dove, pagato_da: pagatoDa ?? '' });
  return <span title={testo}><I size={17} aria-hidden style={{ display: 'block', color: 'var(--testo-2)' }} /><span className="solo-lettori">{testo}</span></span>;
}

// ---- foto ----

type Cartella = 'allegati' | 'foto-interventi';
export function useFoto(id: number, da: Cartella = 'allegati'): string | null {
  const percorso = `/${da}/${id}`, diretto = ambiente.urlFoto(percorso);
  const [url, setUrl] = useState<string | null>(diretto);
  useEffect(() => {
    if (diretto) { setUrl(diretto); return; }
    let u = '', vivo = true;
    chiama<Blob>('GET', percorso).then((b) => { if (vivo) setUrl(u = URL.createObjectURL(b)); }, () => {});
    return () => { vivo = false; if (u) URL.revokeObjectURL(u); };
  }, [percorso, diretto]);
  return url;
}
export function Foto({ id, da, nome, inLettura }: { id: number; da?: Cartella; nome: string; inLettura?: boolean }) {
  return <Quadro url={useFoto(id, da)} nome={nome} inLettura={inLettura} />;
}
function Quadro({ url, nome, inLettura }: { url: string | null; nome: string; inLettura?: boolean }) {
  const [aperta, setAperta] = useState(false), [manca, setManca] = useState(false);
  return (
    <>
      <button type="button" className={`foto ${inLettura ? 'lettura' : ''}`} onClick={() => setAperta(true)} aria-label={`Ingrandisci: ${nome}`}>
        {url && !manca ? <img src={url} alt={nome} onError={() => setManca(true)} /> : <span className="caricamento"><Icona aria-hidden />{manca && 'Foto non disponibile'}</span>}
      </button>
      {aperta && url && <Zoom url={url} nome={nome} chiudi={() => setAperta(false)} />}
    </>
  );
}
function Zoom({ url, nome, chiudi }: { url: string; nome: string; chiudi: () => void }) {
  const rif = useRef<HTMLDialogElement>(null), [grande, setGrande] = useState(false);
  useEffect(() => { const d = rif.current!; d.showModal(); return () => d.close(); }, []);
  return (
    <dialog ref={rif} className={`zoom ${grande ? 'grande' : ''}`} onCancel={(e) => { e.preventDefault(); chiudi(); }}>
      <button type="button" className="icona" onClick={chiudi} aria-label="Chiudi la foto"><X /></button>
      <img src={url} alt={nome} onClick={(e) => {
        const d = rif.current!, r = e.currentTarget.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
        setGrande(!grande);
        if (!grande) requestAnimationFrame(() => d.scrollTo(px * d.scrollWidth - innerWidth / 2, py * d.scrollHeight - innerHeight / 2));
      }} />
    </dialog>
  );
}

/** Foto scelte ma non ancora inviate, dentro un modulo: si vedono, si tolgono, se ne aggiungono. */
export function FotoNuove({ foto, cambia, testo = 'Aggiungi foto' }: { foto: File[]; cambia: (f: File[]) => void; testo?: string }) {
  const url = useMemo(() => foto.map((f) => URL.createObjectURL(f)), [foto]);
  useEffect(() => () => url.forEach((u) => URL.revokeObjectURL(u)), [url]);
  return (
    <div className="pila">
      {foto.length > 0 && <div className="miniature">{url.map((u, i) => <figure key={u}><Quadro url={u} nome={`Foto ${i + 1}`} /><button type="button" className="icona" aria-label={`Togli la foto ${i + 1}`} onClick={() => cambia(foto.filter((_, j) => j !== i))}><X size={18} /></button></figure>)}</div>}
      <div><label className="bottone secondario"><ImagePlus size={18} aria-hidden />{testo}<input className="solo-lettori" type="file" accept="image/*" multiple onChange={(e) => { const n = [...(e.target.files ?? [])]; e.target.value = ''; if (n.length) cambia([...foto, ...n].slice(0, 12)); }} /></label></div>
    </div>
  );
}

// ---- riga di un bollettino ----

export function Tagliando({ b, conPersone }: { b: BollettinoRiga; conPersone?: boolean }) {
  const s = useSessione(), gravi = b.segnalazioni.filter((x) => x.livello !== 'info');
  return (
    <Link a={`/bollettini/${b.id}`} className={`tagliando ${b.stato}`}>
      <span className="lavoro"><b>{b.cliente || (b.stato === 'in_lettura' ? 'Sto leggendo la foto…' : 'Cliente da indicare')}</b><small>{b.descrizione || (b.stato === 'in_lettura' ? '' : TIPI_LAVORO[b.tipo_lavoro])}</small></span>
      <span className="ore">{b.minuti ? oreDecimali(b.minuti) : ''}</span>
      <span className="sotto"><span className="quando num">{b.data ? dataMedia(b.data) : 'Senza data'}</span>{conPersone && <span className="chi">{b.operai.map((i) => s.nome(i).replace(/ (\S)\S*$/, ' $1.')).join(', ')}</span>}<span className="stato"><Stato s={b.stato} />{b.stato === 'registrato' && gravi.length > 0 && s.ufficio && <small>{gravi[0].testo}</small>}</span></span>
    </Link>
  );
}
/** I titoli delle colonne: si vedono solo sullo schermo grande, dove le righe diventano una tabella. */
export const TestaElenco = ({ spunte }: { spunte?: boolean }) => <div className={`testa-elenco ${spunte ? 'spunte' : ''}`} aria-hidden><span>Data</span><span>Cliente e lavoro</span><span>Chi</span><span>Stato</span><span>Ore</span></div>;

// ---- firma sullo schermo ----

export function FirmaPad({ cambia }: { cambia: (png: string | null) => void }) {
  const rif = useRef<HTMLCanvasElement>(null), giu = useRef(false), [piena, setPiena] = useState(false);
  useEffect(() => {
    const c = rif.current!, k = Math.min(devicePixelRatio, 2);
    c.width = c.clientWidth * k; c.height = c.clientHeight * k;
    const x = c.getContext('2d')!;
    x.scale(k, k); x.lineWidth = 2; x.lineCap = x.lineJoin = 'round'; x.strokeStyle = '#1f2a2e';
  }, []);
  const punto = (e: React.PointerEvent) => { const r = rif.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
  const x = () => rif.current!.getContext('2d')!;
  const fine = () => { if (!giu.current) return; giu.current = false; setPiena(true); cambia(rif.current!.toDataURL('image/png')); };
  return (
    <div>
      <canvas ref={rif} className="firma" aria-label="Spazio per la firma del cliente" onPointerDown={(e) => { giu.current = true; e.currentTarget.setPointerCapture(e.pointerId); x().beginPath(); x().moveTo(...punto(e)); }} onPointerMove={(e) => { if (giu.current) { x().lineTo(...punto(e)); x().stroke(); } }} onPointerUp={fine} onPointerCancel={fine} />
      {piena && <button type="button" className="bottone testo" onClick={() => { const c = rif.current!; x().clearRect(0, 0, c.width, c.height); setPiena(false); cambia(null); }}>Cancella la firma</button>}
    </div>
  );
}
