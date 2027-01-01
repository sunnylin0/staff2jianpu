/// <reference types="vitest/config" />
import { createLogger, defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json' with { type: 'json' };

// 版本號唯一來源為 package.json 的 version，index.html 的 %APP_VERSION% 於建置時代入
const appVersion = pkg.version;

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
	plugins: [
		// 將 index.html 的 %APP_VERSION% 換成 package.json 的版本號
		{
			name: 'app-version-html',
			transformIndexHtml: (html: string) => html.replaceAll('%APP_VERSION%', appVersion),
		},
		// PWA：manifest、圖示與離線預快取（含 MuPDF WASM 與 Iansui 字型）。更新採提示模式，由使用者決定何時重新整理
		VitePWA({
			registerType: 'prompt',
			injectRegister: null,
			manifest: {
				name: '簡譜編輯器',
				short_name: '簡譜',
				description: '五線譜與簡譜互轉的平板與電腦編輯器',
				lang: 'zh-Hant',
				id: './',
				start_url: './',
				scope: './',
				display: 'standalone',
				orientation: 'any',
				theme_color: '#1f4e79',
				background_color: '#ffffff',
				icons: [
					{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
					{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
					{ src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
					{ src: 'icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
				],
			},
			workbox: {
				// 預快取整個靜態站：HTML、JS、CSS、WASM、字型與圖示。字型約 9 MB、WASM 較大，需放寬單檔上限
				// 樣本檔（.json、.abc）也納入，確保離線時範例可直接開啟
				globPatterns: ['**/*.{js,css,html,wasm,ttf,png,svg,webmanifest,json,abc}'],
				maximumFileSizeToCacheInBytes: 30 * 1024 * 1024,
				navigateFallback: 'index.html',
				cleanupOutdatedCaches: true,
			},
		}),
	],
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
    // 讓區網裝置（例如平板）可以連到開發伺服器
    host: true,
    proxy: {
      '/api': 'http://127.0.0.1:8765',
    },
  },
  test: {
    // 讓測試能以 ?raw 讀到 style.css 的實際內容（vitest 預設會把 CSS 清成空字串）
    css: { include: [/style\.css(\?.*)?$/] },
  },
});
