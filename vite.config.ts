import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** Ciò che pdf.js carica solo per certi PDF: le scansioni compresse (JBIG2, JPEG 2000) e i caratteri non inclusi nel file. */
const filePdfjs = (): Plugin => ({
  name: 'file-pdfjs', apply: 'build',
  generateBundle() {
    for (const [da, a] of [['wasm', 'wasm'], ['standard_fonts', 'font']]) for (const f of readdirSync(`node_modules/pdfjs-dist/${da}`)) if (!/^LICENSE|\.md$/.test(f)) this.emitFile({ type: 'asset', fileName: `pdfjs/${a}/${f}`, source: readFileSync(`node_modules/pdfjs-dist/${da}/${f}`) });
  },
});

export default defineConfig({
  root: 'web',
  plugins: [react(), filePdfjs()],
  build: { outDir: '../dist/web', emptyOutDir: true, target: ['safari16', 'chrome107', 'firefox104'], chunkSizeWarningLimit: 1500 },
  worker: { format: 'es' },
  server: { proxy: { '/api': 'http://localhost:3000' } },
});
