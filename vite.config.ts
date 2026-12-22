import { defineConfig } from 'vite';

export default defineConfig({
	root: 'editor',
	base: './',
	build: {
		outDir: '../dist',
		emptyOutDir: true,
		chunkSizeWarningLimit: 550,
	},
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8765',
    },
  },
});
