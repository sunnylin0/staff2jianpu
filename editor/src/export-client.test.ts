import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExportRequestPayload } from './export';

function makeDummyPayload(): ExportRequestPayload {
	return {
		format: 'pdf',
		dpi: 300,
		svgOutline: false,
		archiveName: '測試',
		items: [{ name: '主旋律', svgs: ['<svg width="100" height="100"></svg>'] }],
	};
}

describe('runBrowserExport worker handshake', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.resetModules();
	});

	it('waits for worker ready signal before sending export request so async module init never drops messages', async () => {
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

			postMessage(msg: { id: number }): void {
				if (!isReady) {
					postedBeforeReady.push(msg);
					return;
				}
				postedAfterReady.push(msg);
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

		const { runBrowserExport } = await import('./export-client');
		const res = await runBrowserExport(makeDummyPayload());

		expect(postedBeforeReady).toHaveLength(0);
		expect(postedAfterReady).toHaveLength(1);
		expect(res.filename).toBe('主旋律.pdf');
		expect(res.blob.type).toBe('application/pdf');
	});
});
