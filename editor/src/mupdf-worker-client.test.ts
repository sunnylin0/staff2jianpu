import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExportRequestPayload } from './score-export';

function makeDummyPayload(): ExportRequestPayload {
	return {
		format: 'pdf',
		dpi: 300,
		svgOutline: false,
		archiveName: '測試',
		items: [{ name: '主旋律', svgs: ['<svg width="100" height="100"></svg>'] }],
	};
}

describe('mupdf-worker-client handshake', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.resetModules();
	});

	it('waits for worker ready signal before sending export and PDF import requests', async () => {
		const postedBeforeReady: unknown[] = [];
		const postedAfterReady: unknown[] = [];
		let isReady = false;

		class FakeWorker {
			onmessage: ((ev: MessageEvent) => void) | null = null;
			onerror: ((ev: ErrorEvent) => void) | null = null;
			onmessageerror: (() => void) | null = null;

			constructor() {
				setTimeout(() => {
					isReady = true;
					this.onmessage?.({ data: { type: 'ready' } } as MessageEvent);
				}, 25);
			}

			postMessage(msg: { id: number; kind?: string }): void {
				if (!isReady) {
					postedBeforeReady.push(msg);
					return;
				}
				postedAfterReady.push(msg);
				if (msg.kind === 'parsePdf') {
					setTimeout(() => {
						this.onmessage?.({
							data: {
								type: 'pdfResult',
								id: msg.id,
								ok: true,
								project: null,
							},
						} as MessageEvent);
					}, 5);
					return;
				}
				const buf = new Uint8Array([37, 80, 68, 70]).buffer;
				setTimeout(() => {
					this.onmessage?.({
						data: {
							type: 'result',
							id: msg.id,
							ok: true,
							filename: '主旋律.pdf',
							mime: 'application/pdf',
							buffer: buf,
						},
					} as MessageEvent);
				}, 5);
			}

			terminate(): void {}
		}

		vi.stubGlobal('Worker', FakeWorker);
		vi.stubGlobal('window', { location: { href: 'http://127.0.0.1:4173/' } });

		const { runMupdfExport, runMupdfEmbeddedPdfImport } = await import('./mupdf-worker-client');
		const res = await runMupdfExport(makeDummyPayload());
		const pdfRes = await runMupdfEmbeddedPdfImport(new Uint8Array([1, 2, 3]), 'empty.pdf');

		expect(postedBeforeReady).toHaveLength(0);
		expect(postedAfterReady).toHaveLength(2);
		expect(res.filename).toBe('主旋律.pdf');
		expect(res.blob.type).toBe('application/pdf');
		expect(pdfRes).toBeNull();
	});

	it('於 GitHub Pages 子路徑與無尾斜線網址下皆正確解析相對字型目錄', async () => {
		vi.stubGlobal(
			'Worker',
			class {
				onmessage: ((ev: MessageEvent) => void) | null = null;
				onerror: ((ev: ErrorEvent) => void) | null = null;
				onmessageerror: (() => void) | null = null;
				private lastBaseUrl = '';

				constructor() {
					setTimeout(() => this.onmessage?.({ data: { type: 'ready' } } as MessageEvent), 5);
				}

				postMessage(msg: { id: number; fontBaseUrl?: string }): void {
					this.lastBaseUrl = msg.fontBaseUrl ?? '';
					setTimeout(() => {
						this.onmessage?.({
							data: {
								type: 'result',
								id: msg.id,
								ok: true,
								filename: `${this.lastBaseUrl}test.pdf`,
								mime: 'application/pdf',
								buffer: new Uint8Array([37, 80, 68, 70]).buffer,
							},
						} as MessageEvent);
					}, 5);
				}

				terminate(): void {}
			},
		);
		vi.stubGlobal('window', { location: { href: 'https://example.github.io/staff2jianpu' } });

		const mod = await import('./mupdf-worker-client');
		const { resolveStaticFontBaseUrl, runMupdfExport } = mod;
		expect(resolveStaticFontBaseUrl('https://example.github.io/staff2jianpu/')).toBe(
			'https://example.github.io/staff2jianpu/fonts/',
		);
		expect(resolveStaticFontBaseUrl('https://example.github.io/staff2jianpu')).toBe(
			'https://example.github.io/staff2jianpu/fonts/',
		);
		expect(resolveStaticFontBaseUrl('https://example.github.io/staff2jianpu/index.html?x=1#y')).toBe(
			'https://example.github.io/staff2jianpu/fonts/',
		);
		expect(resolveStaticFontBaseUrl('http://127.0.0.1:8765/')).toBe('http://127.0.0.1:8765/fonts/');

		const res = await runMupdfExport(makeDummyPayload());
		expect(res.filename).toBe('https://example.github.io/staff2jianpu/fonts/test.pdf');
	});
});
