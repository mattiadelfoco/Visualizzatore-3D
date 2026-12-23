import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist/web', emptyOutDir: true, target: ['safari16', 'chrome107', 'firefox104'] },
  server: { proxy: { '/api': 'http://localhost:3000' } },
});
