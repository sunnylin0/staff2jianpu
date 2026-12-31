/**
 * 平板版專案儲存：以瀏覽器 IndexedDB 保存專案與獨立草稿槽。
 * 業務邏輯只依賴 `ProjectDb` 介面，讓測試可換成記憶體實作。
 */
import type { ProjectStore } from './project-store';
import type { ProjectListItem } from './score-import';
import type { JianpuProject } from './types';

/** 一筆已保存的專案或草稿，`savedAt` 為毫秒時間戳。 */
export interface StoredProject {
	key: string;
	project: JianpuProject;
	savedAt: number;
}

/** 底層資料表操作（對應 IndexedDB 的兩個 object store）。 */
export interface ProjectDb {
	listProjects(): Promise<StoredProject[]>;
	getProject(key: string): Promise<StoredProject | undefined>;
	putProject(record: StoredProject): Promise<void>;
	deleteProject(key: string): Promise<void>;
	getDraft(key: string): Promise<StoredProject | undefined>;
	putDraft(record: StoredProject): Promise<void>;
	deleteDraft(key: string): Promise<void>;
}

/** 平板版儲存：在 `ProjectStore` 之上提供建立、刪除與草稿槽。 */
export interface BrowserProjectStore extends ProjectStore {
	/** 讀取專案與其保存時間；專案不存在時拋出錯誤。 */
	readWithMeta(key: string): Promise<StoredProject>;
	/** 建立新專案並回傳其 key。 */
	create(project: JianpuProject): Promise<string>;
	/** 刪除專案與其草稿。 */
	remove(key: string): Promise<void>;
	/** 讀取草稿槽；沒有草稿時回傳 `undefined`。 */
	readDraft(key: string): Promise<StoredProject | undefined>;
	/** 寫入草稿槽，不影響已保存的專案。 */
	writeDraft(key: string, project: JianpuProject): Promise<void>;
	/** 清除草稿槽。 */
	clearDraft(key: string): Promise<void>;
}

export interface BrowserProjectStoreOptions {
	/** 取得目前毫秒時間戳，測試時可注入。 */
	now?: () => number;
	/** 產生新專案 key，測試時可注入。 */
	newKey?: () => string;
}

/** 專案顯示標題；無標題時為「未命名專案」。 */
function titleOf(project: JianpuProject): string {
	return project.meta.title?.trim() || '未命名專案';
}

/**
 * 草稿是否比已保存的專案更新，決定開啟時是否詢問復原。
 *
 * @param draftSavedAt 草稿寫入時間
 * @param projectSavedAt 專案保存時間
 */
export function draftIsNewer(draftSavedAt: number, projectSavedAt: number): boolean {
	return draftSavedAt > projectSavedAt;
}

/**
 * 產生專案 key。`crypto.randomUUID` 只在安全連線（HTTPS 或 localhost）存在，
 * 區網 HTTP 連線（例如平板連到電腦的 IP）沒有它，因此需要後備方案。
 */
function randomKey(): string {
	// eslint-disable-next-line no-restricted-properties -- 已先檢查存在性，這是全專案唯一允許的呼叫
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * 建立平板版專案儲存實作。
 *
 * @param db 底層資料表操作
 * @param options 可注入的時間與 key 產生器
 */
export function createBrowserProjectStore(
	db: ProjectDb,
	options: BrowserProjectStoreOptions = {},
): BrowserProjectStore {
	const now = options.now ?? (() => Date.now());
	const newKey = options.newKey ?? randomKey;

	async function readWithMeta(key: string): Promise<StoredProject> {
		const record = await db.getProject(key);
		if (!record) throw new Error(`找不到專案：${key}`);
		return record;
	}

	return {
		async list(): Promise<ProjectListItem[]> {
			const records = await db.listProjects();
			return records
				.sort((a, b) => b.savedAt - a.savedAt)
				.map((r) => ({ name: titleOf(r.project), path: r.key, title: titleOf(r.project) }));
		},
		async read(key: string): Promise<JianpuProject> {
			return (await readWithMeta(key)).project;
		},
		async write(key: string, project: JianpuProject): Promise<void> {
			await db.putProject({ key, project, savedAt: now() });
		},
		readWithMeta,
		async create(project: JianpuProject): Promise<string> {
			const key = newKey();
			await db.putProject({ key, project, savedAt: now() });
			return key;
		},
		async remove(key: string): Promise<void> {
			await db.deleteProject(key);
			await db.deleteDraft(key);
		},
		readDraft(key: string): Promise<StoredProject | undefined> {
			return db.getDraft(key);
		},
		async writeDraft(key: string, project: JianpuProject): Promise<void> {
			await db.putDraft({ key, project, savedAt: now() });
		},
		clearDraft(key: string): Promise<void> {
			return db.deleteDraft(key);
		},
	};
}

/** 記憶體版 `ProjectDb`，供測試使用；資料以結構化複製隔離，避免別名副作用。 */
export function createMemoryProjectDb(): ProjectDb {
	const projects = new Map<string, StoredProject>();
	const drafts = new Map<string, StoredProject>();
	const clone = (r: StoredProject | undefined): StoredProject | undefined =>
		r ? structuredClone(r) : undefined;
	return {
		async listProjects() {
			return [...projects.values()].map((r) => structuredClone(r));
		},
		async getProject(key) {
			return clone(projects.get(key));
		},
		async putProject(record) {
			projects.set(record.key, structuredClone(record));
		},
		async deleteProject(key) {
			projects.delete(key);
		},
		async getDraft(key) {
			return clone(drafts.get(key));
		},
		async putDraft(record) {
			drafts.set(record.key, structuredClone(record));
		},
		async deleteDraft(key) {
			drafts.delete(key);
		},
	};
}

const DB_NAME = 'staff2jianpu-projects';
const DB_VERSION = 1;
const PROJECTS = 'projects';
const DRAFTS = 'drafts';

/**
 * 建立以 IndexedDB 為底層的 `ProjectDb`。連線延後到第一次使用才開啟。
 * 只在瀏覽器執行；Node 環境呼叫會在使用時拋出錯誤。
 */
export function createIndexedDbProjectDb(): ProjectDb {
	let opening: Promise<IDBDatabase> | null = null;

	function open(): Promise<IDBDatabase> {
		opening ??= new Promise<IDBDatabase>((resolve, reject) => {
			const req = indexedDB.open(DB_NAME, DB_VERSION);
			req.onupgradeneeded = () => {
				req.result.createObjectStore(PROJECTS, { keyPath: 'key' });
				req.result.createObjectStore(DRAFTS, { keyPath: 'key' });
			};
			req.onsuccess = () => resolve(req.result);
			req.onerror = () => {
				opening = null;
				reject(req.error ?? new Error('無法開啟 IndexedDB'));
			};
		});
		return opening;
	}

	function run<T>(
		storeName: string,
		mode: IDBTransactionMode,
		op: (store: IDBObjectStore) => IDBRequest,
	): Promise<T> {
		return open().then(
			(db) =>
				new Promise<T>((resolve, reject) => {
					const tx = db.transaction(storeName, mode);
					const req = op(tx.objectStore(storeName));
					tx.oncomplete = () => resolve(req.result as T);
					tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 交易失敗'));
					tx.onabort = () => reject(tx.error ?? new Error('IndexedDB 交易已中止'));
				}),
		);
	}

	return {
		listProjects: () => run<StoredProject[]>(PROJECTS, 'readonly', (s) => s.getAll()),
		getProject: (key) => run<StoredProject | undefined>(PROJECTS, 'readonly', (s) => s.get(key)),
		putProject: (record) => run<void>(PROJECTS, 'readwrite', (s) => s.put(record)),
		deleteProject: (key) => run<void>(PROJECTS, 'readwrite', (s) => s.delete(key)),
		getDraft: (key) => run<StoredProject | undefined>(DRAFTS, 'readonly', (s) => s.get(key)),
		putDraft: (record) => run<void>(DRAFTS, 'readwrite', (s) => s.put(record)),
		deleteDraft: (key) => run<void>(DRAFTS, 'readwrite', (s) => s.delete(key)),
	};
}
