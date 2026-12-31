/**
 * 專案儲存介面與共用工具：電腦版由 `server.py` 實作（見 `project-store-server.ts`），
 * 平板版由瀏覽器 IndexedDB 實作（見 `project-store-browser.ts`）。
 */
import { buildJianpuProject, createEmptyMeasure, createPart } from './project-builder';
import type { ProjectListItem } from './score-import';
import type { GlobalMeasure, JianpuProject } from './types';

/** 備份提醒的間隔：超過此時間未匯出即提醒。 */
export const BACKUP_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

/** 新建空白專案的預設小節數（4/4 全休止）。 */
const BLANK_PROJECT_MEASURES = 8;

/** 專案儲存介面：列出、讀取與寫入專案，key 的意義由實作決定（電腦版為相對路徑，平板版為識別碼）。 */
export interface ProjectStore {
	/** 列出可開啟的專案；無法使用時拋出錯誤。 */
	list(): Promise<ProjectListItem[]>;
	/** 讀取指定 key 的專案。 */
	read(key: string): Promise<JianpuProject>;
	/** 寫入指定 key 的專案（覆寫）。 */
	write(key: string, project: JianpuProject): Promise<void>;
}

/** 建立標準空白專案：單一分部、全曲 8 小節 4/4、各小節為全休止。 */
export function createBlankProject(title: string): JianpuProject {
	const trimmed = title.trim() || '未命名專案';
	const globalMeasures: GlobalMeasure[] = Array.from({ length: BLANK_PROJECT_MEASURES }, (_, i) => ({
		no: i + 1,
		time: [4, 4],
		key: 0,
		tempo: null,
		barLeft: 'normal',
		barRight: 'normal',
		volta: null,
		section: null,
	}));
	const measures = Array.from({ length: BLANK_PROJECT_MEASURES }, (_, i) =>
		createEmptyMeasure(i + 1, { rest: { duration: '1' } }),
	);
	return buildJianpuProject({
		meta: { title: trimmed, composer: '', source: '', sourceApp: 'staff2jianpu-editor' },
		globalMeasures,
		parts: [createPart({ name: '主旋律', measures })],
	});
}

/** 專案的 `.jianpu.json` 匯出內容（縮排 2，UTF-8）。 */
export function serializeProjectJson(project: JianpuProject): string {
	return JSON.stringify(project, null, 2);
}

/** 匯出檔名：以專案標題命名，無標題時為 `score.jianpu.json`。 */
export function projectJsonFilename(project: JianpuProject): string {
	return `${project.meta.title?.trim() || 'score'}.jianpu.json`;
}

/**
 * 依上次匯出時間與持久化狀態產生備份提醒文字；不需提醒時回傳 `null`。
 *
 * @param input.lastExportAt 上次匯出的毫秒時間戳，從未匯出為 `null`
 * @param input.now 目前毫秒時間戳
 * @param input.hasProjects 是否有任何專案（無專案不提醒）
 * @param input.persisted 瀏覽器是否已授予持久化儲存
 */
export function backupReminderMessage(input: {
	lastExportAt: number | null;
	now: number;
	hasProjects: boolean;
	persisted: boolean;
}): string | null {
	if (!input.hasProjects) return null;
	const overdue = input.lastExportAt === null || input.now - input.lastExportAt >= BACKUP_INTERVAL_MS;
	if (!overdue && input.persisted) return null;
	const reason =
		input.lastExportAt === null
			? '尚未匯出過備份'
			: overdue
				? '距離上次匯出已超過 7 天'
				: '瀏覽器未授予持久化儲存';
	return `${reason}，建議按「匯出 .json」備份專案。`;
}

/**
 * 持久化請求的結果訊息，顯示於狀態列，讓使用者知道是否需要自行備份。
 *
 * @param persisted 瀏覽器是否已授予持久化儲存
 */
export function persistenceResultMessage(persisted: boolean): string {
	return persisted
		? '已取得持久化儲存，資料較不易被瀏覽器清除。'
		: '瀏覽器未授予持久化儲存，請定期按「匯出 .json」備份。';
}

/**
 * 請求瀏覽器持久化儲存，降低 IndexedDB 資料被清除的風險。
 * 不支援或拋出錯誤時回傳 `false`，App 照常運作。
 */
export async function requestPersistence(manager?: { persist?: () => Promise<boolean> }): Promise<boolean> {
	if (!manager?.persist) return false;
	try {
		return await manager.persist();
	} catch {
		return false;
	}
}
