import type { FontAssets } from './export-mupdf';
import type { ExportRequestPayload } from './score-export';
import type { JianpuProject } from './types';

export type MupdfWorkerRequest =
	| {
			kind?: 'export';
			id: number;
			payload: ExportRequestPayload;
			fontBaseUrl: string;
	  }
	| {
			kind: 'parsePdf';
			id: number;
			buffer: ArrayBuffer;
			filename: string;
			embeddedOnly?: boolean;
	  };

export type MupdfWorkerResponse =
	| { type: 'ready' }
	| {
			type: 'result';
			id: number;
			ok: true;
			filename: string;
			mime: string;
			buffer: ArrayBuffer;
	  }
	| {
			type: 'pdfResult';
			id: number;
			ok: true;
			project: JianpuProject | null;
	  }
	| {
			type: 'result' | 'pdfResult';
			id: number;
			ok: false;
			error: string;
	  };

interface WorkerScopeLike {
	onmessage: ((ev: MessageEvent<MupdfWorkerRequest>) => void) | null;
	postMessage(message: MupdfWorkerResponse, transfer?: Transferable[]): void;
}

const workerScope = globalThis as unknown as WorkerScopeLike;

function importMupdfExporter() {
	return import('./export-mupdf');
}

function importEncorePdfParser() {
	return import('./encore-pdf-mupdf');
}

let mupdfExportModulePromise: ReturnType<typeof importMupdfExporter> | null = null;
let pdfParserModulePromise: ReturnType<typeof importEncorePdfParser> | null = null;
let kaiBytesCache: Uint8Array | null | undefined;
let kaiFetchPromise: Promise<Uint8Array | undefined> | null = null;

function loadMupdfExporter(): ReturnType<typeof importMupdfExporter> {
	if (!mupdfExportModulePromise) {
		mupdfExportModulePromise = importMupdfExporter().catch((err) => {
			mupdfExportModulePromise = null;
			throw err;
		});
	}
	return mupdfExportModulePromise;
}

function loadPdfParser(): ReturnType<typeof importEncorePdfParser> {
	if (!pdfParserModulePromise) {
		pdfParserModulePromise = importEncorePdfParser().catch((err) => {
			pdfParserModulePromise = null;
			throw err;
		});
	}
	return pdfParserModulePromise;
}

async function fetchOptionalKaiFont(fontBaseUrl: string): Promise<Uint8Array | undefined> {
	if (kaiBytesCache !== undefined) {
		return kaiBytesCache ?? undefined;
	}
	if (!kaiFetchPromise) {
		const url = new URL('Iansui-Regular.ttf', fontBaseUrl).href;
		kaiFetchPromise = fetch(url)
			.then(async (resp) => {
				if (!resp.ok) {
					kaiBytesCache = null;
					return undefined;
				}
				const bytes = new Uint8Array(await resp.arrayBuffer());
				kaiBytesCache = bytes;
				return bytes;
			})
			.catch(() => {
				kaiFetchPromise = null;
				return undefined;
			});
	}
	return kaiFetchPromise;
}

// 必須於模組頂層同步註冊 onmessage，避免動態載入 WASM 時錯過主執行緒傳入的訊息
workerScope.onmessage = (ev: MessageEvent<MupdfWorkerRequest>) => {
	const msg = ev.data;
	if (msg.kind === 'parsePdf') {
		void (async () => {
			try {
				const parser = await loadPdfParser();
				const bytes = new Uint8Array(msg.buffer);
				const project = msg.embeddedOnly
					? parser.extractEmbeddedProjectFromPdfBytesWithMupdf(bytes)
					: parser.parseEncorePdfBytesWithMupdf(bytes, msg.filename);
				workerScope.postMessage({ type: 'pdfResult', id: msg.id, ok: true, project });
			} catch (err) {
				const errMsg = err instanceof Error ? err.message : String(err);
				workerScope.postMessage({ type: 'pdfResult', id: msg.id, ok: false, error: errMsg });
			}
		})();
		return;
	}

	const { id, payload, fontBaseUrl } = msg;
	void (async () => {
		try {
			const needsFonts = !(payload.format === 'svg' && !payload.svgOutline);
			const [exporter, kai] = await Promise.all([
				loadMupdfExporter(),
				needsFonts ? fetchOptionalKaiFont(fontBaseUrl) : Promise.resolve(undefined),
			]);
			const fonts: FontAssets | undefined = kai ? { kai } : undefined;
			const result = exporter.exportBundleWithMupdf(payload, fonts);
			const copy = new Uint8Array(result.data.byteLength);
			copy.set(result.data);
			workerScope.postMessage(
				{
					type: 'result',
					id,
					ok: true,
					filename: result.filename,
					mime: result.mime,
					buffer: copy.buffer,
				},
				[copy.buffer],
			);
		} catch (err) {
			const errMsg = err instanceof Error ? err.message : String(err);
			workerScope.postMessage({ type: 'result', id, ok: false, error: errMsg });
		}
	})();
};

workerScope.postMessage({ type: 'ready' });
