/** 小節寬度與逐行小節數的存放位置：總譜存在版面設定，每份分譜存在該分部；大譜表共用第一個分部。 */
import { partViewIndices } from './grand-staff';
import { renumberLineStarts, type LineStarts } from './line-starts';
import { renumberFactors, type MeasureWidthFactors } from './measure-widths';
import { setOptional } from './optional-field';
import type { JianpuProject, Part, ProjectLayout } from './types';

/** 以小節號為鍵的數值表（組譜表行距、行尾縮短量）：依映射重編，映射為 null 的項目移除。 */
function renumberByNo(
	table: Record<number, number> | undefined,
	mapNo: (no: number) => number | null,
): Record<number, number> | undefined {
	if (!table) return undefined;
	const out: Record<number, number> = {};
	for (const [key, value] of Object.entries(table)) {
		const no = mapNo(Number(key));
		if (no !== null) out[no] = value;
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

/** 總譜組內行距的鍵為「小節號:分部編號」；依映射重編小節號，映射為 null 的項目移除。 */
function renumberInnerKeys(
	table: Record<string, number> | undefined,
	mapNo: (no: number) => number | null,
): Record<string, number> | undefined {
	if (!table) return undefined;
	const out: Record<string, number> = {};
	for (const [key, value] of Object.entries(table)) {
		const [noText, partText] = key.split(':');
		const no = mapNo(Number(noText));
		if (no !== null) out[`${no}:${partText}`] = value;
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

/** 小節寬度與逐行小節數的範圍：總譜共用一組，每份分譜各有一組。 */
export type MeasureWidthScope = { partIdx: number } | 'score';

/** 一組存放位置的寬度、行首與行尾縮短量；寫入時若值為 `undefined`，欄位會移除。 */
export interface LayoutStore {
	readonly widths: MeasureWidthFactors | undefined;
	readonly lineStarts: LineStarts | undefined;
	readonly ends: MeasureWidthFactors | undefined;
	setWidths(factors: MeasureWidthFactors | undefined): void;
	setLineStarts(starts: LineStarts | undefined): void;
	setEnds(ends: MeasureWidthFactors | undefined): void;
}

const scoreStore = (layout: ProjectLayout): LayoutStore => ({
	widths: layout.scoreMeasureWidths,
	lineStarts: layout.scoreLineStarts,
	ends: layout.scoreLineEnds,
	setWidths: (factors) => setOptional(layout, 'scoreMeasureWidths', factors),
	setLineStarts: (starts) => setOptional(layout, 'scoreLineStarts', starts),
	setEnds: (ends) => setOptional(layout, 'scoreLineEnds', ends),
});

const partStore = (part: Part): LayoutStore => ({
	widths: part.measureWidths,
	lineStarts: part.lineStarts,
	ends: part.lineEnds,
	setWidths: (factors) => setOptional(part, 'measureWidths', factors),
	setLineStarts: (starts) => setOptional(part, 'lineStarts', starts),
	setEnds: (ends) => setOptional(part, 'lineEnds', ends),
});

/** 範圍內的存放位置；分部不存在時為 `null`。 */
export function layoutStore(project: JianpuProject, scope: MeasureWidthScope): LayoutStore | null {
	if (scope === 'score') return scoreStore(project.layout);
	const part = project.parts[partViewIndices(project, scope.partIdx)[0]!];
	return part ? partStore(part) : null;
}

/** 增刪小節後，總譜與所有分部的寬度、行首與行尾縮短量都依映射函式重編號。 */
export function renumberLayoutData(
	project: JianpuProject,
	mapNo: (no: number) => number | null,
	measureCount: number,
): void {
	setOptional(project.layout, 'scoreRowGaps', renumberByNo(project.layout.scoreRowGaps, mapNo));
	setOptional(
		project.layout,
		'scoreInnerRowGaps',
		renumberInnerKeys(project.layout.scoreInnerRowGaps, mapNo),
	);
	for (const part of project.parts) {
		setOptional(part, 'partRowGaps', renumberByNo(part.partRowGaps, mapNo));
		setOptional(part, 'partInnerRowGaps', renumberByNo(part.partInnerRowGaps, mapNo));
	}
	const stores = [scoreStore(project.layout), ...project.parts.map(partStore)];
	for (const store of stores) {
		store.setWidths(renumberFactors(store.widths, mapNo));
		store.setLineStarts(renumberLineStarts(store.lineStarts, mapNo, measureCount));
		store.setEnds(renumberByNo(store.ends, mapNo));
	}
}
