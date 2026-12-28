import { projectWithLyricVisibility } from './lyric-rows';

import { partInnerRowGapAt, partRowGapAt, scoreInnerRowGapAt, scoreRowGapAt } from './score-row-gap';

import { partViewIndices, partViewName } from './grand-staff';
import { measureColumns } from './multi-rest';

import { estimateTextWidth } from './elements/text-metrics';

import { isStaffPart } from './staff-loader';
import { keySignatureLabel } from './theory';
import type { JianpuProject, Part } from './types';
import { BRACE, createPageRenderShell, renderSystemPagesSvg } from './jianpu-system';
import {
	buildExpandedScoreSlots,
	createMeasureSlot,
	createStaffContext,
	jianpuSizes,
	spacingStyles,
} from './jianpu-layout';
import type { ExpandedPart, SlotTrackerState } from './jianpu-layout';
import type { RenderOptions } from './jianpu-primitives';

function formatFooterOctaveText(part: Part): string {
	const base = `不加點的 1 = ${part.octaveBase}`;
	const shift =
		part.octaveShift !== 0
			? ` · 移八度顯示 ${part.octaveShift > 0 ? `+${part.octaveShift}` : part.octaveShift}`
			: '';
	const fixedSegs = part.jianpuKey
		.filter((s) => s.mode === 'fixed')
		.map((s) => `m.${s.from} 起固定 1=${keySignatureLabel(s.key ?? 0)}`);
	return fixedSegs.length > 0 ? `${base}${shift} · ${fixedSegs.join('、')}` : `${base}${shift}`;
}

/** 總譜左側標籤欄所需的最大文字寬度；名稱與子名稱都計入，留空者不計。 */
function maxPartLabelWidth(parts: readonly Part[], labelSize: number): number {
	return parts.reduce(
		(mx, part) =>
			Math.max(
				mx,
				estimateTextWidth(part.name.trim(), labelSize),
				estimateTextWidth((part.subName ?? '').trim(), labelSize),
			),
		0,
	);
}

/**
 * 渲染多分部上下並排對齊之總譜 SVG 頁面，各分部依記譜方式繪製簡譜或五線譜（含五線譜時須先載入繪圖模組）：
 * 依全曲小節骨架同步各行小節寬度與折行、自動展開各分部數小節休止為逐小節休止，
 * 套用紙張尺寸與個別分部歌詞顯示開關，並於每個元素標記 `data-part-idx` 供直接編輯。
 *
 * @param project 簡譜專案資料
 * @param options 總譜選取高亮與各分部拍數警示設定
 * @returns 每頁對應的完整 SVG 字串陣列
 */
export function renderScorePagesSvg(sourceProject: JianpuProject, options?: RenderOptions): string[] {
	const project = projectWithLyricVisibility(sourceProject);
	const activeParts = project.parts
		.map((part, partIndex) => ({ part, partIndex }))
		.filter(({ part }) => part.showInScore !== false);
	if (activeParts.length === 0 || project.global.measures.length === 0) return [];

	const shell = createPageRenderShell(project);
	const { st, marginLeft } = shell;

	// 字級直接使用樣式設定（分部名稱），不再上限 10
	const labelSize = st.partName.size;
	const maxLabelW = maxPartLabelWidth(
		activeParts.map(({ part }) => part),
		labelSize,
	);
	// 所有分部名稱都留空時不保留左側欄寬
	const partLabelColumnW = maxLabelW > 0 ? Math.min(72, Math.max(36, Math.ceil(maxLabelW + 10))) : 0;
	const hasBrace = activeParts.some(
		({ part }, i) => part.grandStaffId && part.grandStaffId === activeParts[i + 1]?.part.grandStaffId,
	);
	const braceColumnW = hasBrace ? BRACE.width + BRACE.gap : 0;
	const expandedByPart: ExpandedPart[] = activeParts.map(({ part, partIndex }) => {
		const staff = isStaffPart(project, partIndex) ? createStaffContext(part, st) : null;
		return {
			part,
			partIndex,
			suppressLyrics: part.showLyricsInScore === false,
			staff,
			slots: buildExpandedScoreSlots(
				project.global.measures,
				part,
				jianpuSizes(spacingStyles(st, [staff])),
				staff,
			),
		};
	});
	return renderSystemPagesSvg(
		project,
		shell,
		{
			rows: expandedByPart,
			isSinglePart: false,
			staffStartX: marginLeft + partLabelColumnW + braceColumnW,
			labelSize,
			// 第二組起沒有名稱，若也沒有子名稱，整組左移到標籤欄的位置
			laterSystemShift: activeParts.some(({ part }) => (part.subName ?? '').trim()) ? 0 : partLabelColumnW,
			widthFactors: project.layout.scoreMeasureWidths,
			widthEnds: project.layout.scoreLineEnds ?? {},
			lineStarts: project.layout.scoreLineStarts,
			scoreView: true,
			rowGapAt: (measureNo) => scoreRowGapAt(project.layout.scoreRowGaps, measureNo),
			innerGapAt: (partIdx, measureNo) =>
				scoreInnerRowGapAt(project.layout.scoreInnerRowGaps, measureNo, partIdx),
			partLabel: '總譜',
			defaultFooter: expandedByPart.some((entry) => entry.staff !== null) ? '總譜' : '簡譜總譜',
		},
		options,
	);
}

/**
 * 渲染分譜的分頁 SVG 字串陣列，依記譜方式繪製簡譜或五線譜。
 *
 * 大譜表的兩個分部共用拍點、換行與小節寬度，並以大括號相連；一般分譜是只有一個分部的系統。
 *
 * @param project 簡譜專案資料
 * @param partIndex 目標分部索引（預設 `0`）
 * @param options 選取高亮、拍數不符警示與排版回報
 * @returns 每頁對應的完整 SVG 字串陣列
 */
export function renderPartPagesSvg(
	sourceProject: JianpuProject,
	partIndex = 0,
	options?: RenderOptions,
): string[] {
	const project = projectWithLyricVisibility(sourceProject);
	if (!project.parts[partIndex]) return [];
	const partIndices = partViewIndices(project, partIndex);
	const shell = createPageRenderShell(project);
	const { st, marginLeft } = shell;
	const parts = partIndices.map((idx) => project.parts[idx]!);
	const shared = measureColumns(project.global.measures, parts);
	const rows: ExpandedPart[] = parts.map((part, rowIdx) => {
		const partIndex = partIndices[rowIdx]!;
		const staff = isStaffPart(project, partIndex) ? createStaffContext(part, st) : null;
		const sizes = jianpuSizes(spacingStyles(st, [staff]));
		const tracker: SlotTrackerState = { prevKey: null, prevTs: null, prevStaff: null };
		return {
			part,
			partIndex,
			suppressLyrics: false,
			staff,
			slots: shared.map(({ globalMeasure, measures }) =>
				createMeasureSlot(globalMeasure, measures[rowIdx]!, part, tracker, sizes, false, staff),
			),
		};
	});
	const isJianpu = rows.every((entry) => entry.staff === null);
	const name = partViewName(parts);
	return renderSystemPagesSvg(
		project,
		shell,
		{
			rows,
			isSinglePart: parts.length === 1,
			staffStartX: marginLeft + 18,
			scoreView: false,
			rowGapAt: (measureNo) => partRowGapAt(parts[0], measureNo),
			innerGapAt: (partIdx, measureNo) => partInnerRowGapAt(project.parts[partIdx], measureNo),
			labelSize: null,
			widthFactors: parts[0]!.measureWidths,
			widthEnds: parts[0]!.lineEnds ?? {},
			lineStarts: parts[0]!.lineStarts,
			partLabel: isJianpu ? `${name}簡譜` : name,
			defaultFooter: isJianpu ? formatFooterOctaveText(parts[0]!) : '',
		},
		options,
	);
}

export type { CrowdedLine } from './jianpu-layout';
export { DEFAULT_PAGE_TEXT_X, DEFAULT_PAGE_TEXT_Y, measureBeats } from './jianpu-layout';
export type { RenderOptions } from './jianpu-primitives';
