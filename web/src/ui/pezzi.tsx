import { Building2, HardHat, Image as Icona, UtensilsCrossed, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { dataMedia, durata, inMinuti, ore, oreDecimali } from '../../../shared/date.ts';
import { LUOGHI_PRANZO, type BollettinoRiga, type LuogoPranzo, type Settimana, type TipoOra } from '../../../shared/tipi.ts';
import { ambiente } from '../ambiente.ts';
import { chiama } from '../api.ts';
import { Link, Stato, useSessione } from './base.tsx';

// ---- la giornata come un tubo che si riempie ----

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
        {s.accreditati > 0 && <span><i style={{ background: 'var(--viaggio)' }} />Feste e assenze {ore(s.accreditati)}</span>}
        {s.contatoreA > 0 && <span><i style={{ background: 'var(--serie-2)' }} />Contatore A {ore(s.contatoreA)}</span>}
        {s.contatoreB > 0 && <span><i style={{ background: 'var(--serie-3)' }} />Contatore B {ore(s.contatoreB)}</span>}
        {s.mancanti > 0 && <span>Mancano {ore(s.mancanti)}</span>}
      </div>}
    </div>
  );
}

// ---- pranzo ----

const ICONE_PRANZO = { cantiere: HardHat, ufficio: Building2, ristorante: UtensilsCrossed };
export function SceltaPranzo({ valore, cambia, compatto, disabilitato }: { valore: LuogoPranzo | null; cambia: (v: LuogoPranzo | null) => void; compatto?: boolean; disabilitato?: boolean }) {
  return (
    <div className={`pranzo ${compatto ? 'compatto' : ''}`} role="group" aria-label="Dove è stato fatto il pranzo">
      {(Object.keys(LUOGHI_PRANZO) as LuogoPranzo[]).map((l) => { const I = ICONE_PRANZO[l]; return <button key={l} type="button" disabled={disabilitato} aria-pressed={valore === l} onClick={() => cambia(valore === l ? null : l)}><I size={compatto ? 18 : 24} aria-hidden />{LUOGHI_PRANZO[l].replace(/^(In|Al) /, '').replace(/^./, (c) => c.toUpperCase())}</button>; })}
    </div>
  );
}
export function IconaPranzo({ dove }: { dove: LuogoPranzo | null }) {
  if (!dove) return null;
  const I = ICONE_PRANZO[dove];
  return <span title={`Pranzo ${LUOGHI_PRANZO[dove].toLowerCase()}`}><I size={17} aria-hidden style={{ display: 'block', color: 'var(--testo-2)' }} /><span className="solo-lettori">Pranzo {LUOGHI_PRANZO[dove].toLowerCase()}</span></span>;
}

// ---- foto ----

export function useFoto(id: number): string | null {
  const diretto = ambiente.urlFoto(id);
  const [url, setUrl] = useState<string | null>(diretto);
  useEffect(() => {
    if (diretto) { setUrl(diretto); return; }
    let u = '', vivo = true;
    chiama<Blob>('GET', `/allegati/${id}`).then((b) => { if (vivo) setUrl(u = URL.createObjectURL(b)); }, () => {});
    return () => { vivo = false; if (u) URL.revokeObjectURL(u); };
  }, [id, diretto]);
  return url;
}
export function Foto({ id, nome, inLettura }: { id: number; nome: string; inLettura?: boolean }) {
  const url = useFoto(id), [aperta, setAperta] = useState(false), [manca, setManca] = useState(false);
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

// ---- tagliando ----

export function Tagliando({ b, a, conPersone }: { b: BollettinoRiga; a?: string; conPersone?: boolean }) {
  const s = useSessione(), gravi = b.segnalazioni.filter((x) => x.livello !== 'info');
  return (
    <Link a={a ?? `/bollettini/${b.id}`} className={`tagliando ${b.stato}`}>
      <span className="matrice"><b>{b.minuti ? oreDecimali(b.minuti) : '–'}</b><small>{b.operai.length > 1 ? `ore in ${b.operai.length}` : 'ore'}</small><span className="seriale">{b.numero.slice(5)}</span></span>
      <span className="lavoro">
        <b>{b.cliente || (b.stato === 'in_lettura' ? 'Sto leggendo la foto…' : 'Cliente da indicare')}</b>
        <span className="descr">{b.descrizione || 'Nessuna descrizione'}</span>
        <span className="sotto"><span>{b.data ? dataMedia(b.data) : 'data da indicare'}</span>{conPersone && <span>{b.operai.map((i) => s.nome(i).replace(/ (\S)\S*$/, ' $1.')).join(', ')}</span>}<Stato s={b.stato} />{b.stato === 'registrato' && gravi.length > 0 && s.ufficio && <span className="etichetta rosa">{gravi[0].testo}</span>}</span>
      </span>
    </Link>
  );
}

// ---- firma sullo schermo ----

export function FirmaPad({ cambia }: { cambia: (png: string | null) => void }) {
  const rif = useRef<HTMLCanvasElement>(null), giu = useRef(false), [piena, setPiena] = useState(false);
  useEffect(() => {
    const c = rif.current!, k = Math.min(devicePixelRatio, 2);
    c.width = c.clientWidth * k; c.height = c.clientHeight * k;
    const x = c.getContext('2d')!;
    x.scale(k, k); x.lineWidth = 2.2; x.lineCap = x.lineJoin = 'round'; x.strokeStyle = '#1c2e7a';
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
