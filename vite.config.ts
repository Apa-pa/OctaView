import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Webアプリ版（PWA対応）向け Vite 設定
export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    host: true,
    port: 5174
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
