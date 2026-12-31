/** 匯出計畫：決定輸出哪些分部視圖、是否需要載入五線譜模組，以及格式能否內嵌專案。只做規劃，不渲染。 */
import { partViewIndices } from './grand-staff';
import { partViewHasStaff, scoreHasStaff } from './staff-loader';
import type { JianpuProject } from './types';
import type { ExportFormat, ExportOptions } from './score-export';

/** 格式是否能內嵌專案資料（目前只有 PDF 與 SVG）。 */
export function canEmbedFormat(format: ExportFormat): boolean {
	return format === 'pdf' || format === 'svg';
}

/** 規劃結果：`score` 為合併總譜，`parts` 為各分部視圖（大譜表的兩個分部合為一個視圖）。 */
export type ExportPlan =
	| { kind: 'score'; partIndices: number[]; needsStaff: boolean; canEmbed: (format: ExportFormat) => boolean }
	| { kind: 'parts'; views: number[][]; needsStaff: boolean; canEmbed: (format: ExportFormat) => boolean };

/**
 * 依匯出範圍規劃輸出內容。
 * - `score`：取 `showInScore !== false` 的分部合併成一份總譜。
 * - `all`：每個大譜表視圖一份，依其首個分部索引去重。
 * - `current`：目前分部的視圖；索引無效時沒有視圖。
 *
 * @param project 目前專案
 * @param currentPartIdx 目前選取的分部索引
 * @param options 匯出選項（只讀取 `scope`）
 */
export function planExport(
	project: JianpuProject,
	currentPartIdx: number,
	options: Pick<ExportOptions, 'scope'>,
): ExportPlan {
	const canEmbed = (format: ExportFormat): boolean => canEmbedFormat(format);
	if (options.scope === 'score') {
		const partIndices = project.parts.flatMap((part, idx) => (part.showInScore !== false ? [idx] : []));
		return { kind: 'score', partIndices, needsStaff: scoreHasStaff(project), canEmbed };
	}

	const partIndices = options.scope === 'all' ? project.parts.map((_, idx) => idx) : [currentPartIdx];
	const needsStaff = partIndices.some((idx) => partViewHasStaff(project, idx));
	// 大譜表的兩個分部輸出成同一份分譜，只取首個分部索引去重
	const views =
		options.scope === 'all'
			? project.parts
					.map((_, idx) => partViewIndices(project, idx))
					.filter((indices, idx) => indices[0] === idx)
			: project.parts[currentPartIdx]
				? [partViewIndices(project, currentPartIdx)]
				: [];
	return { kind: 'parts', views, needsStaff, canEmbed };
}
