// La posizione si chiede solo quando si fa un bollettino: serve a trovare da sola la via.
import type { Posizione } from '../../shared/tipi.ts';

export type EsitoPosizione = Posizione | 'negata' | 'assente';
let ultima: Posizione | null = null, inCorso: Promise<EsitoPosizione> | null = null;

/** Dove si trova il telefono adesso. Una posizione di meno di due minuti fa va ancora bene. */
export function prendiPosizione(): Promise<EsitoPosizione> {
  if (ultima && Date.now() - Date.parse(ultima.quando) < 120_000) return Promise.resolve(ultima);
  if (!navigator.geolocation) return Promise.resolve('assente');
  return (inCorso ??= new Promise<EsitoPosizione>((ok) => {
    const chiedi = (preciso: boolean, attesa: number) => navigator.geolocation.getCurrentPosition(
      (p) => { ultima = { lat: p.coords.latitude, lon: p.coords.longitude, precisione: Math.round(p.coords.accuracy), quando: new Date().toISOString() }; ok(ultima); },
      // Al chiuso il GPS può non arrivare: si ripiega sulla posizione della rete.
      (e) => { if (e.code === 1) ok('negata'); else if (preciso) chiedi(false, 6000); else ok('assente'); },
      { enableHighAccuracy: preciso, timeout: attesa, maximumAge: 60_000 });
    chiedi(true, 12_000);
  }).finally(() => { inCorso = null; }));
}

/** Per non far aspettare chi ha appena scattato: quello che si sa entro pochi secondi, altrimenti niente. */
export async function posizioneSubito(secondi = 4): Promise<Posizione | null> {
  const p = await Promise.race([prendiPosizione(), new Promise<null>((ok) => setTimeout(ok, secondi * 1000, null))]);
  return p && typeof p === 'object' ? p : null;
}
