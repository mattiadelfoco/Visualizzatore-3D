import { Building2, Camera, FileText, HardHat, Image as Icona, ImagePlus, UtensilsCrossed, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { dataMedia, durata, inMinuti, ore, oreDecimali } from '../../../shared/date.ts';
import { LUOGHI_PRANZO, TIPI_LAVORO, type BollettinoRiga, type LuogoPranzo, type Pranzo, type Settimana, type TipoOra } from '../../../shared/tipi.ts';
import { ambiente } from '../ambiente.ts';
import { chiama } from '../api.ts';
import { spedisci, useCoda } from '../coda.ts';
import { preparaTutte, type Scatto } from '../foto.ts';
import { ePdf, pagineDelPdf } from '../pdf.ts';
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

// ---- foto e PDF ----

type Cartella = 'allegati' | 'foto-interventi';
const PDF = 'application/pdf';
/** Le miniature dei PDF già disegnate: rifarle a ogni passaggio di pagina si sente. */
const miniature = new Map<string, Promise<string>>();
const miniaturaPdf = (percorso: string) => {
  let m = miniature.get(percorso);
  if (!m) { m = chiama<Blob>('GET', percorso).then((b) => pagineDelPdf(b, 720, 1)).then((r) => URL.createObjectURL(r.immagini[0])); m.catch(() => miniature.delete(percorso)); miniature.set(percorso, m); }
  return m;
};
/** L'indirizzo dell'immagine; di un PDF, la prima pagina. */
export function useFoto(id: number, da: Cartella = 'allegati', mime = ''): string | null {
  const percorso = `/${da}/${id}`, pdf = mime === PDF, diretto = pdf ? null : ambiente.urlFoto(percorso);
  const [url, setUrl] = useState<string | null>(diretto);
  useEffect(() => {
    if (diretto) { setUrl(diretto); return; }
    let u = '', vivo = true;
    setUrl(null);
    if (pdf) miniaturaPdf(percorso).then((x) => { if (vivo) setUrl(x); }, () => { if (vivo) setUrl(''); });
    else chiama<Blob>('GET', percorso).then((b) => { if (vivo) setUrl(u = URL.createObjectURL(b)); }, () => {});
    return () => { vivo = false; if (u) URL.revokeObjectURL(u); };
  }, [percorso, diretto, pdf]);
  return url;
}
export function Foto({ id, da, nome, mime, inLettura }: { id: number; da?: Cartella; nome: string; mime?: string; inLettura?: boolean }) {
  return <Quadro url={useFoto(id, da, mime)} nome={nome} inLettura={inLettura} pdf={mime === PDF ? () => chiama<Blob>('GET', `/${da ?? 'allegati'}/${id}`) : undefined} />;
}
/** Una foto o un PDF che si ingrandisce con un tocco. `pdf` restituisce il documento intero. */
function Quadro({ url, nome, inLettura, pdf }: { url: string | null; nome: string; inLettura?: boolean; pdf?: () => Promise<Blob> }) {
  const [aperta, setAperta] = useState(false), [manca, setManca] = useState(false);
  useEffect(() => setManca(false), [url]);
  return (
    <>
      <button type="button" className={`foto ${inLettura ? 'lettura' : ''}`} onClick={() => setAperta(true)} aria-label={`Ingrandisci: ${nome}`}>
        {url && !manca ? <img src={url} alt={nome} onError={() => setManca(true)} /> : <span className="caricamento">{pdf ? <FileText aria-hidden /> : <Icona aria-hidden />}{manca && 'Foto non disponibile'}</span>}
        {pdf && <span className="tipo">PDF</span>}
      </button>
      {aperta && (pdf || url) && <Zoom url={url} nome={nome} pdf={pdf} chiudi={() => setAperta(false)} />}
    </>
  );
}
function Zoom({ url, nome, pdf, chiudi }: { url: string | null; nome: string; pdf?: () => Promise<Blob>; chiudi: () => void }) {
  const rif = useRef<HTMLDialogElement>(null), [grande, setGrande] = useState(false), [pagine, setPagine] = useState<string[] | null>(pdf ? null : [url!]), [errore, setErrore] = useState('');
  useEffect(() => { const d = rif.current!; d.showModal(); return () => d.close(); }, []);
  useEffect(() => {
    if (!pdf) return;
    let fatte: string[] = [], vivo = true;
    pdf().then((b) => pagineDelPdf(b, Math.min(1800, innerWidth * Math.min(devicePixelRatio, 2)))).then((x) => { fatte = x.immagini.map((i) => URL.createObjectURL(i)); if (vivo) setPagine(fatte); }, () => { if (vivo) setErrore('Il PDF non si apre.'); });
    return () => { vivo = false; fatte.forEach((u) => URL.revokeObjectURL(u)); };
  }, []);
  return (
    <dialog ref={rif} className={`zoom ${grande ? 'grande' : ''}`} onCancel={(e) => { e.preventDefault(); chiudi(); }} onClick={(e) => { if ((e.target as HTMLElement).tagName !== 'IMG') chiudi(); }}>
      <button type="button" className="icona" onClick={chiudi} aria-label="Chiudi"><X /></button>
      <div className={`pagine ${pdf ? 'pdf' : ''}`}>
        {!pagine ? <p role="status">{errore || 'Apro il PDF…'}</p> : pagine.map((u, n) => <img key={u} src={u} alt={pagine.length > 1 ? `${nome}, pagina ${n + 1}` : nome} onClick={(e) => {
          const d = rif.current!, r = e.currentTarget.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height, chi = e.currentTarget;
          setGrande(!grande);
          if (!grande) requestAnimationFrame(() => { const q = chi.getBoundingClientRect(); d.scrollBy(q.left + px * q.width - innerWidth / 2, q.top + py * q.height - innerHeight / 2); });
        }} />)}
      </div>
    </dialog>
  );
}

/** File scelti ma non ancora inviati. */
export function FileScelto({ file, nome }: { file: Blob; nome: string }) {
  const pdf = ePdf(file), diretto = useMemo(() => (pdf ? null : URL.createObjectURL(file)), [file]), [url, setUrl] = useState(diretto);
  useEffect(() => {
    if (diretto) { setUrl(diretto); return () => URL.revokeObjectURL(diretto); }
    let u = '', vivo = true;
    pagineDelPdf(file, 480, 1).then((r) => { if (vivo) setUrl(u = URL.createObjectURL(r.immagini[0])); }, () => {});
    return () => { vivo = false; if (u) URL.revokeObjectURL(u); };
  }, [file]);
  return <Quadro url={url} nome={nome} pdf={pdf ? () => Promise.resolve(file) : undefined} />;
}

/** Il riquadro che aggiunge foto a una griglia di miniature. */
export function AggiungiFoto({ testo, scelte, occupato, fotocamera }: { testo: ReactNode; scelte: (f: Scatto[]) => void; occupato?: boolean; fotocamera?: boolean }) {
  const [prepara, setPrepara] = useState(false), I = fotocamera ? Camera : ImagePlus;
  return <label className="aggiungi"><I size={22} aria-hidden />{prepara || occupato ? 'Un attimo…' : testo}<input className="solo-lettori" type="file" accept="image/*" capture={fotocamera ? 'environment' : undefined} multiple={!fotocamera} disabled={prepara || occupato} onChange={async (e) => {
    const f = [...(e.target.files ?? [])];
    e.target.value = '';
    if (!f.length) return;
    setPrepara(true);
    try { scelte(await preparaTutte(f, fotocamera)); } finally { setPrepara(false); }
  }} /></label>;
}
/** Foto scelte dentro un modulo: si vedono, si tolgono, se ne aggiungono. Sul telefono c'è anche la fotocamera. */
export function FotoNuove({ foto, cambia, nome = 'Foto', testo = 'Aggiungi foto' }: { foto: Scatto[]; cambia: (f: (x: Scatto[]) => Scatto[]) => void; nome?: string; testo?: string }) {
  const aggiungi = (n: Scatto[]) => cambia((x) => [...x, ...n].slice(0, 20)), tocco = matchMedia('(pointer: coarse)').matches;
  return (
    <div className="miniature">
      {foto.map((f, i) => <figure key={`${i}-${f.file.size}`}><FileScelto file={f.file} nome={`${nome} ${i + 1}`} /><button type="button" className="icona" aria-label={`Togli: ${nome} ${i + 1}`} onClick={() => cambia((x) => x.filter((_, j) => j !== i))}><X size={18} /></button></figure>)}
      {tocco && <AggiungiFoto fotocamera testo="Scatta" scelte={aggiungi} />}
      <AggiungiFoto testo={tocco ? 'Dalla galleria' : testo} scelte={aggiungi} />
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
      <span className="sotto"><span className="quando num">{b.data ? dataMedia(b.data) : 'Senza data'}</span>{conPersone && <span className="chi">{b.operai.map((i) => s.nome(i).replace(/ (\S)\S*$/, ' $1.')).join(', ')}</span>}<span className="stato"><Stato s={b.stato} />{b.stato === 'registrato' && gravi.length > 0 && s.ufficio && <small>{gravi[0].testo}</small>}{b.inviato_il && <small className="inviato">Inviato al cliente</small>}</span></span>
    </Link>
  );
}
/** I titoli delle colonne: si vedono solo sullo schermo grande, dove le righe diventano una tabella. */
export const TestaElenco = ({ spunte }: { spunte?: boolean }) => <div className={`testa-elenco ${spunte ? 'spunte' : ''}`} aria-hidden><span>Data</span><span>Cliente e lavoro</span><span>Chi</span><span>Stato</span><span>Ore</span></div>;

// ---- firma sullo schermo ----

/** Si firma con il dito, con la penna o col mouse. `iniziale` è una firma già fatta, da una bozza o dall'operaio che la riusa. */
export function FirmaPad({ valore, cambia, nome }: { valore: string | null; cambia: (png: string | null) => void; nome: string }) {
  const rif = useRef<HTMLCanvasElement>(null), giu = useRef(false), mio = useRef<string | null>(null), ultimo = useRef(valore);
  ultimo.current = valore;
  const x = () => rif.current!.getContext('2d')!;
  const ridisegna = () => {
    const c = rif.current!, k = Math.min(devicePixelRatio, 2), png = ultimo.current;
    if (!c.clientWidth) return;
    c.width = c.clientWidth * k; c.height = c.clientHeight * k;
    const p = x();
    p.scale(k, k); p.lineWidth = 2; p.lineCap = p.lineJoin = 'round'; p.strokeStyle = '#1c2b33';
    if (png) { const i = new Image(); i.onload = () => { if (ultimo.current !== png) return; const q = Math.min(1, c.clientWidth / (i.width / k), c.clientHeight / (i.height / k)); p.drawImage(i, 0, c.clientHeight - (i.height / k) * q, (i.width / k) * q, (i.height / k) * q); }; i.src = png; }
  };
  useEffect(() => { if (valore !== mio.current || !valore) { mio.current = valore; ridisegna(); } }, [valore]);
  // Girando il tablet il riquadro cambia misura: la firma si ridisegna, non si perde.
  useEffect(() => { let largo = rif.current!.clientWidth; const o = new ResizeObserver(() => { const n = rif.current?.clientWidth ?? 0; if (n && n !== largo && !giu.current) { largo = n; ridisegna(); } }); o.observe(rif.current!); return () => o.disconnect(); }, []);
  const punto = (e: React.PointerEvent) => { const r = rif.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
  const fine = () => { if (!giu.current) return; giu.current = false; mio.current = rif.current!.toDataURL('image/png'); cambia(mio.current); };
  return (
    <div className="spazio">
      <canvas ref={rif} aria-label={nome} onPointerDown={(e) => { giu.current = true; e.currentTarget.setPointerCapture(e.pointerId); const [a, b] = punto(e); x().beginPath(); x().moveTo(a, b); x().lineTo(a + .1, b); x().stroke(); }} onPointerMove={(e) => { if (giu.current) { x().lineTo(...punto(e)); x().stroke(); } }} onPointerUp={fine} onPointerCancel={fine} />
      {!valore && <span className="invito-firma" aria-hidden>Firma qui</span>}
    </div>
  );
}
