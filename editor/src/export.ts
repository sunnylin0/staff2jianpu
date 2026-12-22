import { sliceProjectForParts } from './embedded-project';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import type { JianpuProject } from './types';

export type ExportFormat = 'pdf' | 'png' | 'jpg' | 'svg';
export type ExportDpi = 150 | 300 | 600;
export type ExportScope = 'current' | 'all' | 'score';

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

/** 依輸出選項為目前分部、全部分部或合併總譜產生無選取外框、無拍數紅底之乾淨印刷 SVG 頁面。 */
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

	const indices =
		options.scope === 'all'
			? project.parts.map((_, idx) => idx)
			: project.parts[currentPartIdx]
				? [currentPartIdx]
				: [];

	const items: ExportRequestItem[] = indices.map((idx) => {
		const part = project.parts[idx]!;
		const svgs = renderPartPagesSvg(project, idx);
		const staffSvgs = options.includeStaff && staffSvgsProvider ? staffSvgsProvider(idx) : undefined;
		const projectJson = shouldEmbed ? JSON.stringify(sliceProjectForParts(project, [idx])) : undefined;
		return {
			name: part.name || `part_${idx + 1}`,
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

/** 從 HTTP Content-Disposition 標頭解析 UTF-8 檔名，若缺漏則使用備援檔名。 */
export function parseDownloadFilename(disposition: string | null, fallback: string): string {
	if (!disposition) return fallback;
	const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
	if (utf8Match?.[1]) {
		try {
			return decodeURIComponent(utf8Match[1].trim());
		} catch {
			// 若解碼失敗則續試 ASCII filename
		}
	}
	const asciiMatch = /filename="([^"]+)"/i.exec(disposition);
	return asciiMatch?.[1]?.trim() || fallback;
}
