import { sliceProjectForParts } from './embedded-project';
import { partViewIndices, partViewName } from './grand-staff';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { runMupdfExport, type BrowserExportResult } from './mupdf-worker-client';
import { loadStaffBuilder, partViewHasStaff, scoreHasStaff } from './staff-loader';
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
	includeStaff: boolean;
	embedProject?: boolean;
}

export interface ExportRequestItem {
	name: string;
	svgs: string[];
	staffSvgs?: string[];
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

/** 依輸出選項為目前分部、全部分部或合併總譜產生無選取外框、無拍數紅底之乾淨印刷 SVG 頁面；含五線譜分部時須先載入繪圖模組。 */
export function buildExportPayload(
	project: JianpuProject,
	currentPartIdx: number,
	options: ExportOptions,
	staffSvgsProvider?: (partIdx: number) => string[],
): ExportRequestPayload {
	const archiveName = project.meta.title?.trim() || 'jianpu_export';
	const shouldEmbed =
		options.embedProject !== false && (options.format === 'pdf' || options.format === 'svg');
	if (options.scope === 'score') {
		const svgs = renderScorePagesSvg(project);
		const scorePartIndices = project.parts
			.map((part, idx) => (part.showInScore !== false ? idx : -1))
			.filter((idx) => idx >= 0);
		const projectJson =
			shouldEmbed && svgs.length > 0
				? JSON.stringify(sliceProjectForParts(project, scorePartIndices))
				: undefined;
		const items: ExportRequestItem[] =
			svgs.length > 0
				? [
						{
							name: `${archiveName}_總譜`,
							svgs,
							...(options.includeStaff && staffSvgsProvider
								? { staffSvgs: staffSvgsProvider(currentPartIdx) }
								: {}),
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

	// 大譜表的兩個分部輸出成同一份分譜
	const views =
		options.scope === 'all'
			? project.parts
					.map((_, idx) => partViewIndices(project, idx))
					.filter((indices, idx) => indices[0] === idx)
			: project.parts[currentPartIdx]
				? [partViewIndices(project, currentPartIdx)]
				: [];

	const items: ExportRequestItem[] = views.map((indices) => {
		const idx = indices[0]!;
		const svgs = renderPartPagesSvg(project, idx);
		const staffSvgs =
			options.includeStaff && staffSvgsProvider ? indices.flatMap((i) => staffSvgsProvider(i)) : undefined;
		const projectJson = shouldEmbed ? JSON.stringify(sliceProjectForParts(project, indices)) : undefined;
		return {
			name: partViewName(indices.map((i) => project.parts[i]!)) || `part_${idx + 1}`,
			svgs,
			...(staffSvgs && staffSvgs.length > 0 ? { staffSvgs } : {}),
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

/** 建立乾淨印刷 SVG 並透過共用 MuPDF WASM Worker 輸出 PDF／PNG／JPG／SVG（或 `.zip`）。 */
export async function exportGraphicBundle(
	project: JianpuProject,
	currentPartIdx: number,
	options: ExportOptions,
	staffSvgsProvider?: (partIdx: number) => string[],
): Promise<BrowserExportResult> {
	const partIndices = options.scope === 'all' ? project.parts.map((_, idx) => idx) : [currentPartIdx];
	const needsStaff =
		options.scope === 'score'
			? scoreHasStaff(project)
			: partIndices.some((idx) => partViewHasStaff(project, idx));
	if (needsStaff) await loadStaffBuilder();
	const payload = buildExportPayload(project, currentPartIdx, options, staffSvgsProvider);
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
			blob: new Blob([abcText], { type: 'text/plain;charset=utf-8' }),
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
