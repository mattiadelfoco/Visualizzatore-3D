// Unisce tutto in un solo file HTML che funziona con un doppio clic, anche senza internet.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const js = await build({ entryPoints: ['src/main.ts'], bundle: true, minify: true, write: false, format: 'iife', target: 'es2022', charset: 'utf8', loader: { '.wasm': 'binary' }, external: ['node:*', 'module'], define: { 'import.meta.url': '"https://localhost/"' }, legalComments: 'inline' });
const fonts = await Promise.all([400, 500, 600].map(async (w) => {
  const b = await readFile(`node_modules/@fontsource/barlow/files/barlow-latin-${w}-normal.woff2`);
  return `@font-face{font-family:Barlow;font-weight:${w};font-display:swap;src:url(data:font/woff2;base64,${b.toString('base64')}) format("woff2")}`;
}));
const css = fonts.join('\n') + '\n' + (await readFile('src/style.css', 'utf8'));
const code = js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const html = (await readFile('src/index.html', 'utf8')).replace('/*CSS*/', () => css).replace('/*JS*/', () => code);
await writeFile('Visualizzatore3D.html', html);
// la versione installata sul telefono si aggiorna quando cambia il programma
await writeFile('sw.js', (await readFile('src/sw.js', 'utf8')).replace('/*VERSIONE*/', createHash('sha256').update(html).digest('hex').slice(0, 12)));
console.log(`Visualizzatore3D.html, ${(html.length / 1e6).toFixed(2)} MB`);
