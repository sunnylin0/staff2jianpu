import { setOptional } from './optional-field';
import { normalizeGrandStaves } from './grand-staff';
import { extractProjectsFromZipBytes, parseEmbeddedProjectFromSvg } from './embedded-project';
import { parseEncToProject } from './enc';
import { normalizeLineStarts } from './line-starts';
import { normalizeFactors } from './measure-widths';
import type { MidiImportResult, MidiQuantizeUnit } from './midi';
import { revealCoveredMarks } from './multi-rest';
import { runMupdfEmbeddedPdfImport, runMupdfPdfImport } from './mupdf-worker-client';
import { checkProjectValues } from './project-check';
import { DEFAULT_PROJECT_LAYOUT } from './project-builder';
import { separateSlurIds } from './slur-ids';
import type { Clef, JianpuProject, Notation, ProjectLayout } from './types';

export type ScoreFileKind = 'enc' | 'pdf' | 'svg' | 'zip' | 'json' | 'abc' | 'musicxml' | 'midi';

export interface ProjectListItem {
	name: string;
	path: string;
	title: string;
}

export interface ParsedScoreImport {
	project: JianpuProject;
	warning?: string;
}

export interface ScoreImportHost {
	onStatus?: (message: string) => void;
	promptMidiOptions?: (
		filename: string,
		preview: MidiImportResult,
	) => Promise<{ quantize: MidiQuantizeUnit; keyOverride: number } | null>;
	parsePdfBytes?: (bytes: Uint8Array, filename: string) => Promise<JianpuProject>;
	parseEmbeddedPdfBytes?: (bytes: Uint8Array, filename: string) => Promise<JianpuProject | null>;
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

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

const NOTATIONS: ReadonlySet<string> = new Set<Notation>(['jianpu', 'staff']);
const CLEFS: ReadonlySet<string> = new Set<Clef>(['treble', 'alto', 'bass']);

/** 解析並驗證 `.jianpu.json` 專案檔結構，缺漏可選欄位時補齊安全預設值。 */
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

	checkProjectValues(parsed);

	const rawLayout = parsed['layout'];
	const normalizedLayout: ProjectLayout = isRecord(rawLayout)
		? {
				...DEFAULT_PROJECT_LAYOUT,
				...(rawLayout as Partial<ProjectLayout>),
			}
		: { ...DEFAULT_PROJECT_LAYOUT };

	const { scoreMeasureWidths, scoreLineStarts } = normalizedLayout;
	setOptional(normalizedLayout, 'scoreMeasureWidths', normalizeFactors(scoreMeasureWidths));
	setOptional(normalizedLayout, 'scoreLineStarts', normalizeLineStarts(scoreLineStarts));
	setOptional(normalizedLayout, 'scoreLineEnds', normalizeLineEnds(normalizedLayout.scoreLineEnds));

	const project = parsed as unknown as JianpuProject;
	for (const part of project.parts) {
		if (part.notation !== undefined && !NOTATIONS.has(part.notation)) delete part.notation;
		if (part.clef !== undefined && !CLEFS.has(part.clef)) delete part.clef;
		setOptional(part, 'measureWidths', normalizeFactors(part.measureWidths));
		setOptional(part, 'lineStarts', normalizeLineStarts(part.lineStarts));
		setOptional(part, 'lineEnds', normalizeLineEnds(part.lineEnds));
		revealCoveredMarks(part);
		separateSlurIds(part);
	}
	normalizeGrandStaves(project);
	return {
		...project,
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

/** 自本機後台 `/api/project` 讀取並通過完整 Schema 驗證後回傳 `JianpuProject`。 */
export async function fetchBackendProject(
	path: string,
	fetchImpl: typeof fetch = fetch,
): Promise<JianpuProject> {
	const resp = await fetchImpl(`/api/project?path=${encodeURIComponent(path)}`);
	if (!resp.ok) {
		throw new Error(`開啟失敗（HTTP ${resp.status}）：${path}`);
	}
	return parseJianpuProjectJson(await resp.text());
}

/** 統一匯入 8 種支援格式（`.enc`/`.pdf`/`.svg`/`.zip`/`.json`/`.abc`/`.musicxml`/`.mid`），無 DOM 相依。 */
export async function importScoreBytes(
	filename: string,
	bytes: Uint8Array,
	host: ScoreImportHost = {},
): Promise<ParsedScoreImport | null> {
	const kind = detectScoreFileKind(filename);
	if (!kind) {
		throw new Error(
			`不支援的檔案格式：${filename}（請選擇 .enc、.pdf、.svg、.zip、.json、.musicxml、.mxl、.abc 或 .mid 檔案）`,
		);
	}

	const statusMessages: Record<ScoreFileKind, string> = {
		enc: `解析 Encore 5 樂譜：${filename}…`,
		pdf: `解析 PDF 樂譜：${filename}…`,
		svg: `讀取簡譜 SVG 專案資料：${filename}…`,
		zip: `解壓並還原簡譜 ZIP 匯出包：${filename}…`,
		json: `讀取簡譜專案檔：${filename}…`,
		abc: `解析 ABC 樂譜：${filename}…`,
		musicxml: `解析 MusicXML 樂譜：${filename}…`,
		midi: `解析 MIDI 樂譜：${filename}…`,
	};
	host.onStatus?.(statusMessages[kind]);

	switch (kind) {
		case 'enc': {
			const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
			return { project: parseEncToProject(ab as ArrayBuffer, filename) };
		}
		case 'pdf': {
			const parsePdf = host.parsePdfBytes ?? runMupdfPdfImport;
			return { project: await parsePdf(bytes, filename) };
		}
		case 'svg':
			return { project: parseEmbeddedProjectFromSvg(utf8Decoder.decode(bytes), filename) };
		case 'zip': {
			const parseEmbeddedPdf = host.parseEmbeddedPdfBytes ?? runMupdfEmbeddedPdfImport;
			const merged = await extractProjectsFromZipBytes(bytes, parseEmbeddedPdf, filename);
			const warning =
				merged.skipped.length > 0
					? `已略過 ${merged.skipped.length} 個不相容項目（${merged.skipped[0]!.filename}：${merged.skipped[0]!.reason}）`
					: undefined;
			return warning ? { project: merged.project, warning } : { project: merged.project };
		}
		case 'abc': {
			const { abcToProject } = await import('./abc-import');
			return { project: await abcToProject(utf8Decoder.decode(bytes), filename) };
		}
		case 'musicxml': {
			const { musicXmlBytesToProject } = await import('./musicxml');
			return { project: await musicXmlBytesToProject(bytes, filename) };
		}
		case 'midi': {
			const { midiBytesToProject } = await import('./midi');
			const preview = midiBytesToProject(bytes, { quantize: '16' }, filename);
			if (!host.promptMidiOptions) {
				return { project: preview.project };
			}
			const choice = await host.promptMidiOptions(filename, preview);
			if (!choice) {
				host.onStatus?.(`已取消匯入 ${filename}`);
				return null;
			}
			const finalRes =
				choice.quantize === '16' && choice.keyOverride === preview.inferredKey
					? preview
					: midiBytesToProject(
							bytes,
							{ quantize: choice.quantize, keyOverride: choice.keyOverride },
							filename,
						);
			return { project: finalRes.project };
		}
		case 'json':
			return { project: parseJianpuProjectJson(utf8Decoder.decode(bytes)) };
	}
}

/** 瀏覽器 `File` 物件之輕量匯入包裝。 */
export async function importScoreFile(
	file: File,
	host: ScoreImportHost = {},
): Promise<ParsedScoreImport | null> {
	return importScoreBytes(file.name, new Uint8Array(await file.arrayBuffer()), host);
}

/** 行尾縮短量：只保留有限且不為正的數值（只會縮短）；沒有有效項目時為 `undefined`。 */
function normalizeLineEnds(raw: unknown): Record<number, number> | undefined {
	if (!raw || typeof raw !== 'object') return undefined;
	const out: Record<number, number> = {};
	for (const [key, value] of Object.entries(raw)) {
		const no = Number(key);
		if (Number.isInteger(no) && typeof value === 'number' && Number.isFinite(value) && value < 0)
			out[no] = value;
	}
	return Object.keys(out).length > 0 ? out : undefined;
}
