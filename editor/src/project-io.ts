import type { JianpuProject, ProjectLayout } from './types';

export type ScoreFileKind = 'enc' | 'pdf' | 'svg' | 'zip' | 'json' | 'abc' | 'musicxml' | 'midi';

export interface ProjectListItem {
	name: string;
	path: string;
	title: string;
}

const DEFAULT_LAYOUT: ProjectLayout = {
	paper: 'A4',
	orientation: 'portrait',
	lineBreakMode: 'source',
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 依副檔名辨識瀏覽器端可開啟的樂譜／專案檔類型（`.enc`、`.pdf`、`.svg`、`.zip`、`.json`、`.abc`、`.musicxml`/`.xml`/`.mxl`、`.mid`/`.midi`）。 */
export function detectScoreFileKind(filename: string): ScoreFileKind | null {
	const lower = filename.trim().toLowerCase();
	if (lower.endsWith('.enc')) return 'enc';
	if (lower.endsWith('.pdf')) return 'pdf';
	if (lower.endsWith('.svg')) return 'svg';
	if (lower.endsWith('.zip')) return 'zip';
	if (lower.endsWith('.json')) return 'json';
	if (lower.endsWith('.abc')) return 'abc';
	if (lower.endsWith('.musicxml') || lower.endsWith('.xml') || lower.endsWith('.mxl')) return 'musicxml';
	if (lower.endsWith('.mid') || lower.endsWith('.midi')) return 'midi';
	return null;
}

/** 解析並驗證本機 `.jianpu.json` 專案檔結構，缺漏可選欄位時補齊安全預設值。 */
export function parseJianpuProjectJson(rawText: string): JianpuProject {
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawText);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		throw new Error(`JSON 解析失敗：${msg}`, { cause: err });
	}
	if (!isRecord(parsed)) {
		throw new Error('無效的專案檔：根節點必須為 JSON 物件');
	}
	if (parsed['format'] !== 'jianpu-project') {
		throw new Error('不支援的 JSON 格式：缺少 format === "jianpu-project"');
	}
	if (parsed['version'] !== 1) {
		throw new Error(`不支援的專案版本：${String(parsed['version'] ?? '未指定')}`);
	}
	const meta = parsed['meta'];
	if (!isRecord(meta)) {
		throw new Error('無效的專案檔：缺少 meta 物件');
	}
	const globalObj = parsed['global'];
	if (!isRecord(globalObj) || !Array.isArray(globalObj['measures'])) {
		throw new Error('無效的專案檔：缺少 global.measures 陣列');
	}
	const parts = parsed['parts'];
	if (!Array.isArray(parts) || parts.length === 0) {
		throw new Error('無效的專案檔：parts 必須為非空陣列');
	}
	for (let i = 0; i < parts.length; i++) {
		const part = parts[i];
		if (!isRecord(part) || !Array.isArray(part['measures'])) {
			throw new Error(`無效的專案檔：第 ${i + 1} 個分部缺少 measures 陣列`);
		}
	}

	const rawLayout = parsed['layout'];
	const normalizedLayout: ProjectLayout = isRecord(rawLayout)
		? {
				...DEFAULT_LAYOUT,
				...(rawLayout as Partial<ProjectLayout>),
			}
		: { ...DEFAULT_LAYOUT };

	return {
		...(parsed as unknown as JianpuProject),
		texts: Array.isArray(parsed['texts']) ? (parsed['texts'] as JianpuProject['texts']) : [],
		styles: isRecord(parsed['styles']) ? (parsed['styles'] as JianpuProject['styles']) : {},
		layout: normalizedLayout,
	};
}

/** 驗證 `/api/projects` 回傳格式，避免靜態伺服器回退 `index.html` 或非預期內容時誤判為有後台。 */
export function isBackendProjectsPayload(data: unknown): data is { projects: ProjectListItem[] } {
	if (!isRecord(data) || !Array.isArray(data['projects'])) return false;
	return data['projects'].every(
		(item) =>
			isRecord(item) &&
			typeof item['name'] === 'string' &&
			typeof item['path'] === 'string' &&
			typeof item['title'] === 'string',
	);
}
