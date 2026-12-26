import { createLogger, defineConfig } from 'vite';

// 未啟動 server.py 時，/api 代理的 ECONNREFUSED 不必每次請求都印出；前端會自動切換為純靜態模式
const logger = createLogger();
const logError = logger.error;
logger.error = (msg, options) => {
  if (/http proxy error: \/api\//.test(msg) && /ECONNREFUSED/.test(msg)) return;
  logError(msg, options);
};

export default defineConfig({
	root: 'editor',
	base: './',
	customLogger: logger,
	worker: {
		format: 'es',
	},
	optimizeDeps: {
		exclude: ['mupdf'],
	},
	build: {
		target: 'es2022',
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
