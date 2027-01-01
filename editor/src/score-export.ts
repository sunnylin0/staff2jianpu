import { sliceProjectForParts } from './embedded-project';
import { partViewName } from './grand-staff';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { runMupdfExport, type BrowserExportResult } from './mupdf-worker-client';
import { planExport, type ExportPlan } from './export-plan';
import { loadStaffBuilder } from './staff-loader';
import type { JianpuProject } from './types';

export type ExportFormat = 'pdf' | 'png' | 'jpg' | 'svg';
export type ExportDpi = 150 | 300 | 600;
export type ExportScope = 'current' | 'all' | 'score';
export type ExchangeFormat = 'musicxml' | 'abc' | 'mid';

export interface ExportOptions {
	format: ExportFormat;
	dpi: ExportDpi;
	svgOutline: boolean;
	scope: ExportScope;
	embedProject?: boolean;
}

export interface ExportRequestItem {
	name: string;
	svgs: string[];
	projectJson?: string;
}

export interface ExportRequestPayload {
	format: ExportFormat;
	dpi: ExportDpi;
	svgOutline: boolean;
	archiveName: string;
	items: ExportRequestItem[];
}

export interface ExchangeExportResult {
	blob: Blob;
	filename: string;
	formatLabel: string;
}

/** 依匯出計畫產生列印 SVG 的請求內容；計畫本身只規劃，渲染與內嵌在此完成。 */
function payloadFromPlan(
	project: JianpuProject,
	plan: ExportPlan,
	options: ExportOptions,
): ExportRequestPayload {
	const archiveName = project.meta.title?.trim() || 'jianpu_export';
	const shouldEmbed = options.embedProject !== false && plan.canEmbed(options.format);
	if (plan.kind === 'score') {
		const svgs = renderScorePagesSvg(project);
		const projectJson =
			shouldEmbed && svgs.length > 0
				? JSON.stringify(sliceProjectForParts(project, plan.partIndices))
				: undefined;
		const items: ExportRequestItem[] =
			svgs.length > 0
				? [
						{
							name: `${archiveName}_總譜`,
							svgs,
							...(projectJson ? { projectJson } : {}),
						},
					]
				: [];
		return {
			format: options.format,
			dpi: options.dpi,
			svgOutline: options.svgOutline,
			archiveName,
			items,
		};
	}

	const items: ExportRequestItem[] = plan.views.map((indices) => {
		const idx = indices[0]!;
		const svgs = renderPartPagesSvg(project, idx);
		const projectJson = shouldEmbed ? JSON.stringify(sliceProjectForParts(project, indices)) : undefined;
		return {
			name: partViewName(indices.map((i) => project.parts[i]!)) || `part_${idx + 1}`,
			svgs,
			...(projectJson ? { projectJson } : {}),
		};
	});

	return {
		format: options.format,
		dpi: options.dpi,
		svgOutline: options.svgOutline,
		archiveName,
		items,
	};
}

/** 依輸出選項為目前分部、全部分部或合併總譜產生無選取外框、無拍數紅底之乾淨印刷 SVG 頁面；含五線譜分部時須先載入繪圖模組。 */
export function buildExportPayload(
	project: JianpuProject,
	currentPartIdx: number,
	options: ExportOptions,
): ExportRequestPayload {
	return payloadFromPlan(project, planExport(project, currentPartIdx, options), options);
}

/** 建立乾淨印刷 SVG 並透過共用 MuPDF WASM Worker 輸出 PDF／PNG／JPG／SVG（或 `.zip`）。 */
export async function exportGraphicBundle(
	project: JianpuProject,
	currentPartIdx: number,
	options: ExportOptions,
): Promise<BrowserExportResult> {
	const plan = planExport(project, currentPartIdx, options);
	if (plan.needsStaff) await loadStaffBuilder();
	const payload = payloadFromPlan(project, plan, options);
	if (payload.items.length === 0) {
		throw new Error('目前沒有可輸出的分部頁面');
	}
	return runMupdfExport(payload);
}

/** 動態載入對應交換格式模組（不將 abcjs 拉入主程式），將 `JianpuProject` 轉為 MusicXML、ABC 或 MIDI 位元組。 */
export async function exportExchangeScore(
	project: JianpuProject,
	fmt: ExchangeFormat,
	options?: { abcJianpuDirective?: boolean },
): Promise<ExchangeExportResult> {
	const baseName = project.meta.title?.trim() || 'score';
	if (fmt === 'musicxml') {
		const { projectToMusicXml } = await import('./musicxml');
		const xml = projectToMusicXml(project);
		return {
			blob: new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml;charset=utf-8' }),
			filename: `${baseName}.musicxml`,
			formatLabel: 'MusicXML',
		};
	}
	if (fmt === 'abc') {
		const { projectToFullAbc } = await import('./abc');
		const abcText = projectToFullAbc(project, { jianpuDirective: Boolean(options?.abcJianpuDirective) });
		return {
			// 不用 text/plain：Android Chrome 會依此類型為未知副檔名的檔案補上 .txt
			blob: new Blob([abcText], { type: 'text/vnd.abc;charset=utf-8' }),
			filename: `${baseName}.abc`,
			formatLabel: 'ABC',
		};
	}
	const { projectToMidiBytes } = await import('./midi');
	const bytes = projectToMidiBytes(project);
	return {
		blob: new Blob([new Uint8Array(bytes)], { type: 'audio/midi' }),
		filename: `${baseName}.mid`,
		formatLabel: 'MIDI',
	};
}
