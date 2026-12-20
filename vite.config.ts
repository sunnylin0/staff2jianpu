import { defineConfig } from 'vite';

export default defineConfig({
  root: 'editor',
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8765',
    },
  },
});
