import font from '../assets/font.json' with { type: 'json' };
import type { V } from './types.ts';

const glyphs = font.glyphs as unknown as Record<string, [number, string]>;
// altezza delle maiuscole nel font: il parametro "altezza testo" si riferisce a quella, come in un CAD
const CAP = 992;

/** Contorni (con curve già spezzate) di una riga di testo, origine in basso a sinistra, altezza maiuscole = h. */
export function textOutlines(s: string, h: number): V[][] {
  const k = h / CAP, out: V[][] = [];
  let ox = 0;
  for (const ch of s) {
    const g = glyphs[ch] ?? glyphs['?'];
    const o = g[1].split(' ');
    let cur: V[] = [];
    const P = (i: number): V => ({ x: (ox + +o[i]) * k, y: +o[i + 1] * k });
    for (let i = 0; i < o.length;) {
      const c = o[i++];
      if (c === 'm') { if (cur.length > 2) out.push(cur); cur = [P(i)]; i += 2; }
      else if (c === 'l') { cur.push(P(i)); i += 2; }
      else if (c === 'q') {
        const e = P(i), q = P(i + 2), a = cur[cur.length - 1]; i += 4;
        for (let n = 1; n <= 6; n++) {
          const t = n / 6, u = 1 - t;
          cur.push({ x: u * u * a.x + 2 * u * t * q.x + t * t * e.x, y: u * u * a.y + 2 * u * t * q.y + t * t * e.y });
        }
      }
    }
    if (cur.length > 2) out.push(cur);
    ox += g[0];
  }
  return out;
}

export const textWidth = (s: string, h: number) => [...s].reduce((w, c) => w + (glyphs[c] ?? glyphs['?'])[0], 0) * h / CAP;
