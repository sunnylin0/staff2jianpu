/**
 * 電腦版專案儲存：包裝 `server.py` 的 `/api/projects` 與 `/api/project`。
 */
import type { ProjectStore } from './project-store';
import { fetchBackendProject, isBackendProjectsPayload, type ProjectListItem } from './score-import';
import type { JianpuProject } from './types';

/** 讀取 HTTP 錯誤回應的 `error` 欄位，無法解析時只回傳狀態碼。 */
export async function readHttpErrorDetail(resp: Response): Promise<string> {
	let detail = `HTTP ${resp.status}`;
	try {
		const errJson = (await resp.json()) as { error?: string };
		if (errJson.error) detail = `${detail} - ${errJson.error}`;
	} catch {
		// 忽略非 JSON 錯誤回應
	}
	return detail;
}

/**
 * 建立電腦版儲存實作；key 為磁碟上相對於伺服器根目錄的 `.json` 路徑。
 *
 * @param fetchImpl 可注入的 fetch，便於測試
 */
export function createServerProjectStore(fetchImpl: typeof fetch = fetch): ProjectStore {
	return {
		async list(): Promise<ProjectListItem[]> {
			const resp = await fetchImpl('/api/projects');
			if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
			const data: unknown = await resp.json();
			if (!isBackendProjectsPayload(data)) throw new Error('非本機後台的回應');
			return data.projects;
		},
		read(key: string): Promise<JianpuProject> {
			return fetchBackendProject(key, fetchImpl);
		},
		async write(key: string, project: JianpuProject): Promise<void> {
			const resp = await fetchImpl(`/api/project?path=${encodeURIComponent(key)}`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(project, null, 2),
			});
			if (!resp.ok) {
				throw new Error(`儲存失敗（${await readHttpErrorDetail(resp)}）：${key}`);
			}
		},
	};
}
