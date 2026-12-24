/** Come l'app parla col mondo. La demo nel browser sostituisce queste funzioni con le sue. */
export interface Ambiente {
  chiama(url: string, init: RequestInit): Promise<Response>;
  /** indirizzo diretto di una foto (`/allegati/3`), oppure null se va scaricata con `chiama` */
  urlFoto(percorso: string): string | null;
  salva(dati: Blob, nome: string): Promise<void>;
  /** pagine nella barra degli indirizzi (app vera) o solo in memoria (demo) */
  cronologia: boolean;
  /** foto da inviare tenute sul telefono finché non c'è rete */
  coda: boolean;
  demo?: { utenti: { id: number; nome: string; ruolo: string }[]; attuale(): number; cambia(id: number): void; fotoDiProva: { nome: string; foto: Blob; url: string }[] };
}

declare global { interface Window { IdroOreAndroid?: { salva(nome: string, tipo: string, base64: string): void } } }
const inBase64 = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok((r.result as string).split(',')[1] ?? ''); r.onerror = () => no(r.error); r.readAsDataURL(b); });

export const ambiente: Ambiente = {
  chiama: (url, init) => fetch(`/api${url}`, { credentials: 'same-origin', ...init }),
  urlFoto: (percorso) => `/api${percorso}`,
  async salva(dati, nome) {
    // L'app Android non sa scaricare da sola: apre il file con il programma del telefono adatto.
    if (window.IdroOreAndroid) { window.IdroOreAndroid.salva(nome, dati.type, await inBase64(dati)); return; }
    const file = new File([dati], nome, { type: dati.type });
    // Sul telefono si apre "Condividi" (WhatsApp, mail, File); sul computer si scarica.
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: nome }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
    }
    const url = URL.createObjectURL(dati), a = document.createElement('a');
    a.href = url; a.download = nome; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },
  cronologia: true,
  coda: true,
};
