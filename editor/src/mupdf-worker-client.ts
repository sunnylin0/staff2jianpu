import type { MupdfWorkerRequest, MupdfWorkerResponse } from './mupdf-worker';
import type { ExportRequestPayload } from './score-export';
import type { JianpuProject } from './types';

export interface BrowserExportResult {
	blob: Blob;
	filename: string;
}

type PendingJob =
	| {
			kind: 'export';
			resolve: (res: BrowserExportResult) => void;
			reject: (err: Error) => void;
	  }
	| {
			kind: 'parsePdf';
			resolve: (project: JianpuProject | null) => void;
			reject: (err: Error) => void;
	  };

interface WorkerRuntime {
	worker: Worker;
	readyPromise: Promise<void>;
}

let workerRuntime: WorkerRuntime | null = null;
let nextJobId = 1;
const pendingJobs = new Map<number, PendingJob>();

function rejectAllPending(reason: string): void {
	for (const job of pendingJobs.values()) {
		job.reject(new Error(reason));
	}
	pendingJobs.clear();
}

function getMupdfWorkerRuntime(): WorkerRuntime {
	if (workerRuntime) return workerRuntime;
	const worker = new Worker(new URL('./mupdf-worker.ts', import.meta.url), { type: 'module' });

	let resolveReady!: () => void;
	let rejectReady!: (err: Error) => void;
	const readyPromise = new Promise<void>((resolve, reject) => {
		resolveReady = resolve;
		rejectReady = reject;
	});

	worker.onmessage = (ev: MessageEvent<MupdfWorkerResponse>) => {
		const msg = ev.data;
		if (msg.type === 'ready') {
			resolveReady();
			return;
		}
		const job = pendingJobs.get(msg.id);
		if (!job) return;
		pendingJobs.delete(msg.id);
		if (!msg.ok) {
			job.reject(new Error(msg.error));
			return;
		}
		if (msg.type === 'result' && job.kind === 'export') {
			job.resolve({
				blob: new Blob([msg.buffer], { type: msg.mime }),
				filename: msg.filename,
			});
		} else if (msg.type === 'pdfResult' && job.kind === 'parsePdf') {
			job.resolve(msg.project);
		} else {
			job.reject(new Error('背景工作回傳類型不相符'));
		}
	};
	worker.onerror = (ev: ErrorEvent) => {
		const message = ev.message || '瀏覽器背景工作發生錯誤';
		workerRuntime = null;
		worker.terminate();
		rejectReady(new Error(message));
		rejectAllPending(message);
	};
	worker.onmessageerror = () => {
		const message = '背景工作訊息序列化失敗';
		workerRuntime = null;
		worker.terminate();
		rejectReady(new Error(message));
		rejectAllPending(message);
	};

	workerRuntime = { worker, readyPromise };
	return workerRuntime;
}

/**
 * 依頁面網址推算隨附開源字型目錄（`./fonts/`）之絕對 URL，確保在 GitHub Pages 子路徑或無尾斜線網址下皆能正確載入。
 *
 * @param locationHref 目前視窗完整網址
 * @returns 字型目錄基準 URL
 */
export function resolveStaticFontBaseUrl(locationHref: string): string {
	const url = new URL(locationHref);
	if (!url.pathname.endsWith('/') && !/\/[^/]+\.[^/]+$/.test(url.pathname)) {
		url.pathname = `${url.pathname}/`;
	}
	return new URL('./fonts/', url.href).href;
}

/** 透過共用的 MuPDF WASM Worker 將簡譜頁面轉為可下載之 PDF／PNG／JPG／SVG 檔案。 */
export async function runMupdfExport(payload: ExportRequestPayload): Promise<BrowserExportResult> {
	const runtime = getMupdfWorkerRuntime();
	await runtime.readyPromise;
	const id = nextJobId++;
	const fontBaseUrl = resolveStaticFontBaseUrl(window.location.href);
	return new Promise<BrowserExportResult>((resolve, reject) => {
		pendingJobs.set(id, { kind: 'export', resolve, reject });
		const req: MupdfWorkerRequest = { kind: 'export', id, payload, fontBaseUrl };
		runtime.worker.postMessage(req);
	});
}

async function runPdfWorkerParse(
	pdfBytes: Uint8Array,
	filename: string,
	embeddedOnly: boolean,
): Promise<JianpuProject | null> {
	const runtime = getMupdfWorkerRuntime();
	await runtime.readyPromise;
	const id = nextJobId++;
	const copy = new Uint8Array(pdfBytes.byteLength);
	copy.set(pdfBytes);
	return new Promise<JianpuProject | null>((resolve, reject) => {
		pendingJobs.set(id, { kind: 'parsePdf', resolve, reject });
		const req: MupdfWorkerRequest = {
			kind: 'parsePdf',
			id,
			buffer: copy.buffer,
			filename,
			embeddedOnly,
		};
		runtime.worker.postMessage(req, [copy.buffer]);
	});
}

/** 透過共用的 MuPDF WASM Worker 解析 PDF（優先讀取內嵌專案資料，否則回退 Encore PDF 解析）。 */
export async function runMupdfPdfImport(pdfBytes: Uint8Array, filename: string): Promise<JianpuProject> {
	const project = await runPdfWorkerParse(pdfBytes, filename, false);
	if (!project) {
		throw new Error(`無法從 PDF 解析專案資料（${filename}）`);
	}
	return project;
}

/** 僅讀取 PDF 內的本專案內嵌附件（供 `.zip` 還原管線使用，未含附件時回傳 `null`）。 */
export function runMupdfEmbeddedPdfImport(
	pdfBytes: Uint8Array,
	filename: string,
): Promise<JianpuProject | null> {
	return runPdfWorkerParse(pdfBytes, filename, true);
}
