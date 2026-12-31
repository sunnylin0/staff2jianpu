import { describe, expect, it, vi } from 'vitest';
import {
	BACKUP_INTERVAL_MS,
	backupReminderMessage,
	createBlankProject,
	projectJsonFilename,
	requestPersistence,
	persistenceResultMessage,
	serializeProjectJson,
} from './project-store';
import { parseJianpuProjectJson } from './score-import';

describe('createBlankProject', () => {
	it('產生可通過完整 Schema 驗證的空白專案', () => {
		const project = createBlankProject('新曲');
		const parsed = parseJianpuProjectJson(serializeProjectJson(project));
		expect(parsed.meta.title).toBe('新曲');
		expect(parsed.global.measures).toHaveLength(8);
		expect(parsed.parts).toHaveLength(1);
		expect(parsed.parts[0]!.measures).toHaveLength(8);
	});

	it('空白標題時使用預設名稱', () => {
		expect(createBlankProject('  ').meta.title).toBe('未命名專案');
	});
});

describe('匯出 .json 與匯入互通', () => {
	it('匯出內容再匯入後專案內容一致（往返不失真）', () => {
		const project = createBlankProject('往返測試');
		const reimported = parseJianpuProjectJson(serializeProjectJson(project));
		expect(serializeProjectJson(reimported)).toBe(serializeProjectJson(project));
	});

	it('格式錯誤的內容匯入時拋出錯誤，不會回傳部分資料', () => {
		expect(() => parseJianpuProjectJson('{"format":"other"}')).toThrow();
		expect(() => parseJianpuProjectJson('not json')).toThrow();
	});

	it('匯出檔名以專案標題命名', () => {
		expect(projectJsonFilename(createBlankProject('小星星'))).toBe('小星星.jianpu.json');
	});
});

describe('backupReminderMessage', () => {
	const day = 24 * 60 * 60 * 1000;
	const now = 100 * day;

	it('沒有專案時不提醒', () => {
		expect(
			backupReminderMessage({ lastExportAt: null, now, hasProjects: false, persisted: false }),
		).toBeNull();
	});

	it('從未匯出過時提醒', () => {
		expect(backupReminderMessage({ lastExportAt: null, now, hasProjects: true, persisted: true })).toContain(
			'尚未匯出過備份',
		);
	});

	it('超過間隔未匯出時提醒', () => {
		const msg = backupReminderMessage({
			lastExportAt: now - BACKUP_INTERVAL_MS,
			now,
			hasProjects: true,
			persisted: true,
		});
		expect(msg).toContain('超過 7 天');
	});

	it('間隔內且已持久化時不提醒', () => {
		expect(
			backupReminderMessage({ lastExportAt: now - day, now, hasProjects: true, persisted: true }),
		).toBeNull();
	});

	it('間隔內但未持久化時仍提醒', () => {
		expect(
			backupReminderMessage({ lastExportAt: now - day, now, hasProjects: true, persisted: false }),
		).toContain('未授予持久化儲存');
	});
});

describe('requestPersistence', () => {
	it('瀏覽器授予時回傳 true', async () => {
		const persist = vi.fn(async () => true);
		await expect(requestPersistence({ persist })).resolves.toBe(true);
		expect(persist).toHaveBeenCalledOnce();
	});

	it('不支援或拒絕時回傳 false，且不拋出錯誤', async () => {
		await expect(requestPersistence(undefined)).resolves.toBe(false);
		await expect(requestPersistence({})).resolves.toBe(false);
		await expect(
			requestPersistence({
				persist: async () => {
					throw new Error('denied');
				},
			}),
		).resolves.toBe(false);
	});
});

describe('persistenceResultMessage', () => {
	it('已授予持久化時說明資料不易被清除', () => {
		expect(persistenceResultMessage(true)).toBe('已取得持久化儲存，資料較不易被瀏覽器清除。');
	});

	it('未授予持久化時提醒定期匯出備份', () => {
		expect(persistenceResultMessage(false)).toBe('瀏覽器未授予持久化儲存，請定期按「匯出 .json」備份。');
	});
});
