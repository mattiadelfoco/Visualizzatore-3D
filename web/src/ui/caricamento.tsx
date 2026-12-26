import { FileUp, Images, X } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import type { Cartella, Posizione } from '../../../shared/tipi.ts';
import { useDati, vai } from '../api.ts';
import { spedisci, type Esito } from '../coda.ts';
import { preparaTutte, type Scatto } from '../foto.ts';
import { conPdf, ePdf } from '../pdf.ts';
import { posizioneSubito, prendiPosizione } from '../posizione.ts';
import { avvisa, Bottone, Campo, Finestra, useAzione, useSessione } from './base.tsx';
import { opzioniCartelle } from './cartelle.ts';
import { FileScelto } from './pezzi.tsx';

export const ACCETTATI = 'image/*,application/pdf,.pdf';
const quantePagine = (f: Blob) => (ePdf(f) ? conPdf(f, async (d) => d.numPages).catch(() => 1) : Promise.resolve(1));
const adatto = (f: File) => ePdf(f) || f.type.startsWith('image/');
const troppo = (f: File) => ePdf(f) && f.size > 20 * 1024 * 1024;
/** Tiene solo foto e PDF, e dice che cosa ha lasciato fuori. */
export function soloAdatti(f: File[]): File[] {
  const buoni = f.filter((x) => adatto(x) && !troppo(x)), grande = f.find(troppo), altro = f.find((x) => !adatto(x));
  if (grande) avvisa(`“${grande.name}” supera i 20 MB: dividilo o scansionalo con meno qualità.`, 'errore'); else if (altro) avvisa(`“${altro.name}” non è una foto né un PDF.`, 'errore');
  return buoni;
}

interface Extra { intervento_id?: number | null; operaio?: number | null; cartella_id?: number | null; posizione?: Posizione | null }
/** Manda i bollettini scelti. Con `separati` ogni file, e ogni pagina dei PDF, è un bollettino; altrimenti è uno solo. */
export function useCarica() {
  const s = useSessione(), { attesa, esegui } = useAzione();
  const manda = (foto: Scatto[], separati: boolean, extra: Extra = {}) => esegui(async () => {
    const gruppi = separati ? foto.map((x) => [x]) : [foto], arrivati = new Set<number>();
    let inCoda = 0, gia = 0;
    for (const g of gruppi) {
      const r: Esito | null = await spedisci({ utente: s.io.id, tipo: 'foto', titolo: ePdf(g[0].file) ? 'PDF di un bollettino' : 'Foto di un bollettino', foto: g, dividi: separati && ePdf(g[0].file), ...extra });
      if (!r) { inCoda++; continue; }
      if (r.giaCaricato) gia++;
      for (const x of r.ids ?? [r.id!]) arrivati.add(x);
    }
    if (inCoda) { avvisa(inCoda === 1 ? 'Salvato sul telefono: parte da solo appena l’ufficio risponde.' : `${inCoda} bollettini salvi sul telefono: partono da soli appena l’ufficio risponde.`); return; }
    if (gia) avvisa(gia === 1 && arrivati.size === 1 ? 'Questo bollettino era già stato caricato.' : `${gia} erano già stati caricati.`);
    if (arrivati.size === 1) vai(`/bollettini/${[...arrivati][0]}`); else { avvisa(`${arrivati.size} bollettini caricati: li sto leggendo.`); vai(s.ufficio ? '/conferme' : '/bollettini'); }
  });
  return { attesa, manda };
}

/** Il tecnico: la foto appena fatta parte subito; se i file o le pagine sono più di uno si chiede come contarli. */
export function useScatto(intervento_id: number | null = null) {
  const s = useSessione(), { attesa, manda } = useCarica(), [prepara, setPrepara] = useState(false), [molti, setMolti] = useState<{ foto: Scatto[]; pagine: number; posizione: Posizione | null } | null>(null);
  const scegli = async (e: ChangeEvent<HTMLInputElement>, fotocamera: boolean) => {
    const f = soloAdatti([...(e.target.files ?? [])]);
    e.target.value = '';
    if (!f.length) return;
    setPrepara(true);
    try {
      // Solo la foto fatta adesso dice dove si è: una presa dalla galleria può essere di ieri.
      const [foto, posizione] = await Promise.all([preparaTutte(f, fotocamera), fotocamera && s.posizione ? posizioneSubito() : null]), pagine = (await Promise.all(foto.map((x) => quantePagine(x.file)))).reduce((a, b) => a + b, 0);
      if (pagine > 1) setMolti({ foto, pagine, posizione }); else await manda(foto, false, { intervento_id, posizione });
    } finally { setPrepara(false); }
  };
  const rispondi = (separati: boolean) => { const m = molti!; setMolti(null); void manda(m.foto, separati, { intervento_id, posizione: m.posizione }); };
  const domanda = molti && (
    <Finestra titolo={molti.foto.length > 1 ? `Hai scelto ${molti.foto.length} file` : `Questo PDF ha ${molti.pagine} pagine`} chiudi={() => setMolti(null)}><p>Sono bollettini diversi o è uno solo?</p>
      <Bottone tono="primario" onClick={() => rispondi(true)}>{molti.pagine} bollettini diversi</Bottone><Bottone onClick={() => rispondi(false)}>Un solo bollettino</Bottone></Finestra>
  );
  return { attesa: attesa || prepara, scegli, domanda, cercaPosizione: () => { if (s.posizione) void prendiPosizione(); } };
}

/** Un comando che apre la fotocamera sul bollettino. */
export function Scatta({ intervento, className, children }: { intervento?: number; className: string; children: ReactNode }) {
  const { attesa, scegli, domanda, cercaPosizione } = useScatto(intervento ?? null);
  return <><label className={`${className} ${attesa ? 'occupata' : ''}`}>{children}<input className={className.startsWith('scatta') ? '' : 'solo-lettori'} type="file" accept="image/*" capture="environment" disabled={attesa} onClick={cercaPosizione} onChange={(e) => void scegli(e, true)} /></label>{domanda}</>;
}
export function DaiFile() {
  const { attesa, scegli, domanda } = useScatto();
  return <><label className="bottone testo"><Images size={18} aria-hidden />{attesa ? 'Carico…' : 'Carica foto o PDF dal telefono'}<input className="solo-lettori" type="file" accept={ACCETTATI} multiple disabled={attesa} onChange={(e) => void scegli(e, false)} /></label>{domanda}</>;
}

/** L'ufficio: si trascinano o si scelgono i file, si dice di chi sono le ore e dove archiviarli. */
export function FinestraCarica({ iniziali = [], cartella = null, chiudi }: { iniziali?: File[]; cartella?: number | null; chiudi: () => void }) {
  const s = useSessione(), { attesa, manda } = useCarica(), { dati: c } = useDati<{ cartelle: Cartella[] }>('/cartelle');
  const [file, setFile] = useState<{ nome: string; scatto: Scatto; pagine: number }[]>([]), [prepara, setPrepara] = useState(false), [operaio, setOperaio] = useState(0), [dove, setDove] = useState(cartella ?? 0), [uno, setUno] = useState(false), [sopra, setSopra] = useState(false);
  const aggiungi = async (f: File[]) => {
    const buoni = soloAdatti(f);
    if (!buoni.length) return;
    setPrepara(true);
    try { const foto = await preparaTutte(buoni), pagine = await Promise.all(foto.map((x) => quantePagine(x.file))); setFile((p) => [...p, ...foto.map((scatto, i) => ({ nome: buoni[i].name, scatto, pagine: pagine[i] }))]); } finally { setPrepara(false); }
  };
  const primi = useRef(iniziali);
  useEffect(() => { const f = primi.current; primi.current = []; if (f.length) void aggiungi(f); }, []);
  const pagine = file.reduce((t, x) => t + x.pagine, 0), quanti = uno ? 1 : pagine;
  return (
    <Finestra larga titolo="Carica bollettini" chiudi={chiudi} piede={<><Bottone onClick={chiudi}>Annulla</Bottone><Bottone tono="primario" disabled={!file.length || prepara} attesa={attesa} onClick={async () => { if (await manda(file.map((x) => x.scatto), !uno && pagine > 1, { operaio: operaio || null, cartella_id: dove || null })) chiudi(); }}>{quanti > 1 ? `Carica ${quanti} bollettini` : 'Carica il bollettino'}</Bottone></>}>
      <label className={`lascia ${sopra ? 'sopra' : ''}`} style={file.length ? { minHeight: '6rem' } : undefined} onDragOver={(e) => { e.preventDefault(); setSopra(true); }} onDragLeave={() => setSopra(false)} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setSopra(false); void aggiungi([...e.dataTransfer.files]); }}>
        <FileUp size={28} aria-hidden /><b>{prepara ? 'Preparo i file…' : 'Trascina qui foto o PDF'}</b><span className="tenue">oppure clicca per sceglierli</span>
        <input type="file" accept={ACCETTATI} multiple aria-label="Scegli foto o PDF" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void aggiungi(f); }} />
      </label>
      {file.length > 0 && <div className="miniature">{file.map((x, i) => <figure key={`${x.nome}-${i}`}><FileScelto file={x.scatto.file} nome={x.nome} /><button type="button" className="icona" aria-label={`Togli ${x.nome}`} onClick={() => setFile((p) => p.filter((_, j) => j !== i))}><X size={18} /></button><figcaption title={x.nome}>{x.pagine > 1 ? `${x.pagine} pagine, ` : ''}{x.nome}</figcaption></figure>)}</div>}
      {pagine > 1 && <div className="scelte" role="group" aria-label="Quanti bollettini sono"><button type="button" aria-pressed={!uno} onClick={() => setUno(false)}>{pagine} bollettini, uno per pagina</button><button type="button" aria-pressed={uno} onClick={() => setUno(true)}>Un solo bollettino</button></div>}
      <div className="griglia-campi">
        <Campo nome="Di chi sono le ore" aiuto={s.letturaAttiva ? 'Vale se sul foglio non c’è scritto un nome.' : undefined}>{(id) => <select id={id} value={operaio} onChange={(e) => setOperaio(+e.target.value)}><option value={0}>{s.letturaAttiva ? 'Come scritto sul foglio' : 'Lo indico dopo'}</option>{s.operai.map((x) => <option key={x.id} value={x.id}>{s.nome(x.id)}</option>)}</select>}</Campo>
        {!!c?.cartelle.length && <Campo nome="Cartella dell’archivio">{(id) => <select id={id} value={dove} onChange={(e) => setDove(+e.target.value)}><option value={0}>Da archiviare</option>{opzioniCartelle(c.cartelle).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>}</Campo>}
      </div>
      <p className="tenue">{s.letturaAttiva ? 'MexiA legge ogni foglio e compila il bollettino da sola. Se qualcosa non è chiaro, te lo chiede.' : 'La lettura automatica è spenta: dopo il caricamento scrivi i dati guardando il foglio. Si accende nelle Impostazioni.'}</p>
    </Finestra>
  );
}

/** Dovunque si trascini un file sulla finestra, si apre il caricamento. */
export function LasciaOvunque({ arrivati }: { arrivati: (f: File[]) => void }) {
  const [sopra, setSopra] = useState(false);
  useEffect(() => {
    let dentro = 0;
    const conFile = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files') && !document.querySelector('dialog[open]');
    const entra = (e: DragEvent) => { if (conFile(e)) { dentro++; setSopra(true); } }, esce = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files') && --dentro <= 0) { dentro = 0; setSopra(false); } };
    // Senza questo, un file lasciato fuori posto si aprirebbe al posto del programma.
    const passa = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    const lascia = (e: DragEvent) => { dentro = 0; setSopra(false); if (!e.dataTransfer?.files.length) return; e.preventDefault(); if (conFile(e)) arrivati([...e.dataTransfer.files]); };
    addEventListener('dragenter', entra); addEventListener('dragleave', esce); addEventListener('dragover', passa); addEventListener('drop', lascia);
    return () => { removeEventListener('dragenter', entra); removeEventListener('dragleave', esce); removeEventListener('dragover', passa); removeEventListener('drop', lascia); };
  }, []);
  return sopra ? <div className="lascia-ovunque"><div><FileUp size={40} aria-hidden />Lascia qui i bollettini, foto o PDF</div></div> : null;
}
