// Su Android il browser offre l'installazione una volta sola, all'apertura: la si tiene da parte per il pulsante "Installa l'app".
import { useSyncExternalStore } from 'react';
import { ambiente } from './ambiente.ts';
import { chiama } from './api.ts';

interface Invito extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
let invito: Invito | null = null, installata = false;
const ascolta = new Set<() => void>();
const avvisa = () => ascolta.forEach((f) => f());

/** Mette da parte sul telefono quello che serve per lavorare senza rete, già dal primo accesso. */
export function preparaSenzaRete() {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  const scarica = () => {
    for (const r of performance.getEntriesByType('resource')) if (r.name.startsWith(`${location.origin}/assets/`)) void fetch(r.name).catch(() => {});
    for (const u of ['/stato', '/io', '/oggi', '/clienti', '/commesse']) void chiama('GET', u).catch(() => {});
  };
  if (sw.controller) scarica(); else sw.addEventListener('controllerchange', scarica, { once: true });
}

export function ascoltaInstallazione() {
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); invito = e as Invito; avvisa(); });
  addEventListener('appinstalled', () => { invito = null; installata = true; avvisa(); });
}
export async function installa() {
  if (!invito) return;
  await invito.prompt();
  if ((await invito.userChoice).outcome === 'accepted') { invito = null; avvisa(); }
}

/** `pulsante`: il browser la installa con un tocco. `android` e `iphone`: va fatto dal menu. `null`: è già un'app, oppure siamo al computer. */
export type Installazione = 'pulsante' | 'android' | 'iphone' | null;
function stato(): Installazione {
  if (!ambiente.coda || installata || matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone) return null;
  if (invito) return 'pulsante';
  if (/android/i.test(navigator.userAgent)) return 'android';
  return /iphone|ipad/i.test(navigator.userAgent) ? 'iphone' : null;
}
export const useInstallazione = () => useSyncExternalStore((f) => { ascolta.add(f); return () => { ascolta.delete(f); }; }, stato);
