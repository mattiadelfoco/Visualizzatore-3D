// Fa la parte di cloudflared nelle prove: scrive le stesse righe e gli stessi file, senza rete.
import { mkdirSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
const a = process.argv.slice(2), casa = process.env.HOME, modo = process.env.FINTO ?? '';
const ora = '2026-12-24T09:00:00Z', scrivi = (l, t) => console.error(`${ora} ${l} ${t}`);
appendFileSync(join(casa, 'comandi.txt'), `${a.join(' ')}\n`);
const resta = () => setInterval(() => {}, 1000);
if (a.includes('login')) {
  console.error('Please open the following URL and log in with your Cloudflare account:\n\nhttps://dash.cloudflare.com/argotunnel?callback=abc\n');
  if (modo !== 'rinuncia') setTimeout(() => { mkdirSync(join(casa, '.cloudflared'), { recursive: true }); writeFileSync(join(casa, '.cloudflared', 'cert.pem'), 'x'); }, 80);
  setTimeout(() => process.exit(modo === 'rinuncia' ? 1 : 0), 120);
} else if (a.includes('create')) {
  if (!existsSync(join(casa, '.cloudflared', 'cert.pem'))) { scrivi('ERR', 'Cannot determine default origin certificate path'); process.exit(1); }
  writeFileSync(a[a.indexOf('--credentials-file') + 1], JSON.stringify({ TunnelID: '11111111-2222-3333-4444-555555555555' }));
} else if (a.includes('dns')) {
  const h = a.at(-1);
  if (modo === 'occupato') { scrivi('ERR', 'Failed to add route: code: 1003, reason: An A, AAAA, or CNAME record with that host already exists.'); process.exit(1); }
  scrivi('INF', `Added CNAME ${h}${modo === 'altro-dominio' ? '.altro.ch' : ''} which will route to this tunnel tunnelID=11111111`);
} else if (modo === 'cade') { scrivi('ERR', 'failed to dial to edge'); setTimeout(() => process.exit(1), 20); }
else {
  if (!a.includes('run')) { scrivi('INF', 'Requesting new quick Tunnel on trycloudflare.com... https://api.trycloudflare.com/tunnel'); scrivi('INF', '|  https://prova-di-parole.trycloudflare.com  |'); }
  scrivi('INF', 'Registered tunnel connection connIndex=0'); resta();
}
