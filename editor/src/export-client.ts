import type { ExportRequestPayload } from './export';
import type { ExportWorkerRequest, ExportWorkerResponse } from './export-worker';

export interface BrowserExportResult {
	blob: Blob;
	filename: string;
}

interface PendingJob {
	resolve: (res: BrowserExportResult) => void;
	reject: (err: Error) => void;
}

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

function getExportWorkerRuntime(): WorkerRuntime {
	if (workerRuntime) return workerRuntime;
	const worker = new Worker(new URL('./export-worker.ts', import.meta.url), { type: 'module' });

	let resolveReady!: () => void;
	let rejectReady!: (err: Error) => void;
	const readyPromise = new Promise<void>((resolve, reject) => {
		resolveReady = resolve;
		rejectReady = reject;
	});

	worker.onmessage = (ev: MessageEvent<ExportWorkerResponse>) => {
		const msg = ev.data;
		if (msg.type === 'ready') {
			resolveReady();
			return;
		}
		const job = pendingJobs.get(msg.id);
		if (!job) return;
		pendingJobs.delete(msg.id);
		if (msg.ok) {
			job.resolve({
				blob: new Blob([msg.buffer], { type: msg.mime }),
				filename: msg.filename,
			});
		} else {
			job.reject(new Error(msg.error));
		}
	};
	worker.onerror = (ev: ErrorEvent) => {
		const message = ev.message || '瀏覽器輸出背景工作發生錯誤';
		workerRuntime = null;
		worker.terminate();
		rejectReady(new Error(message));
		rejectAllPending(message);
	};
	worker.onmessageerror = () => {
		const message = '輸出背景工作訊息序列化失敗';
		workerRuntime = null;
		worker.terminate();
		rejectReady(new Error(message));
		rejectAllPending(message);
	};

	workerRuntime = { worker, readyPromise };
	return workerRuntime;
}

/** 透過 Web Worker 內的 MuPDF WASM 將簡譜頁面轉為可下載之 PDF／PNG／JPG／SVG 檔案。 */
export async function runBrowserExport(payload: ExportRequestPayload): Promise<BrowserExportResult> {
	const runtime = getExportWorkerRuntime();
	await runtime.readyPromise;
	const id = nextJobId++;
	const fontBaseUrl = new URL('./fonts/', window.location.href).href;
	return new Promise<BrowserExportResult>((resolve, reject) => {
		pendingJobs.set(id, { resolve, reject });
		const req: ExportWorkerRequest = { id, payload, fontBaseUrl };
		runtime.worker.postMessage(req);
	});
}
