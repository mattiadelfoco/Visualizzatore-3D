// Dal punto del telefono alla via: si chiede al registro federale degli edifici (geo.admin.ch), che è gratuito e senza chiave.
import type { Luogo } from '../shared/tipi.ts';

/** Da gradi (GPS) a metri svizzeri (LV95), formule approssimate di swisstopo: errore sotto il metro. */
export function inLV95(lat: number, lon: number): { e: number; n: number } {
  const f = (lat * 3600 - 169028.66) / 10000, l = (lon * 3600 - 26782.5) / 10000;
  return {
    e: 2600072.37 + 211455.93 * l - 10938.51 * l * f - 0.36 * l * f * f - 44.54 * l ** 3,
    n: 1200147.07 + 308807.95 * f + 3745.25 * l * l + 76.63 * f * f - 194.56 * l * l * f + 119.79 * f ** 3,
  };
}
const inSvizzera = (lat: number, lon: number) => lat > 45.7 && lat < 47.9 && lon > 5.8 && lon < 10.6;

type Edificio = { attributes?: Record<string, unknown>; properties?: Record<string, unknown> };
const uno = (v: unknown) => String((Array.isArray(v) ? v[0] : v) ?? '').trim();
/** L'edificio più vicino fra quelli trovati, con la via scritta come sulle buste. */
export function piuVicino(risultati: Edificio[], e: number, n: number): Luogo | null {
  let migliore: Luogo | null = null;
  for (const r of risultati) {
    const a = r.attributes ?? r.properties ?? {};
    const via = uno(a.strname_deinr) || [uno(a.strname), uno(a.deinr)].filter(Boolean).join(' '), paese = [uno(a.dplz4) || uno(a.plz_plz6).slice(0, 4), uno(a.dplzname) || uno(a.ggdename)].filter(Boolean).join(' ');
    const x = Number(a.dkode ?? a.gkode), y = Number(a.dkodn ?? a.gkodn);
    if (!via || !x || !y) continue;
    const metri = Math.round(Math.hypot(x - e, y - n));
    if (!migliore || metri < migliore.metri) migliore = { indirizzo: [via, paese].filter(Boolean).join(', '), metri };
  }
  return migliore;
}

export function luoghiSvizzeri(chiama: typeof fetch = fetch, base = 'https://api3.geo.admin.ch') {
  const memoria = new Map<string, Luogo | null>();
  return {
    async via(lat: number, lon: number): Promise<Luogo | null> {
      if (!inSvizzera(lat, lon)) return null;
      const chiave = `${lat.toFixed(5)},${lon.toFixed(5)}`;
      if (memoria.has(chiave)) return memoria.get(chiave)!;
      const { e, n } = inLV95(lat, lon);
      let trovato: Luogo | null = null;
      // Prima gli edifici attorno, poi, se si è in aperta campagna, un po' più in là.
      for (const r of [50, 200]) {
        const q = new URLSearchParams({ geometry: [e - r, n - r, e + r, n + r].map((x) => x.toFixed(1)).join(','), geometryType: 'esriGeometryEnvelope', layers: 'all:ch.bfs.gebaeude_wohnungs_register', tolerance: '0', mapExtent: '0,0,100,100', imageDisplay: '100,100,100', sr: '2056', returnGeometry: 'false', lang: 'it', limit: '200' });
        const risposta = await chiama(`${base}/rest/services/ech/MapServer/identify?${q}`, { signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' } });
        if (!risposta.ok) throw new Error(`geo.admin.ch ha risposto ${risposta.status}`);
        trovato = piuVicino(((await risposta.json()) as { results?: Edificio[] }).results ?? [], e, n);
        if (trovato) break;
      }
      if (memoria.size > 500) memoria.clear();
      memoria.set(chiave, trovato);
      return trovato;
    },
  };
}
