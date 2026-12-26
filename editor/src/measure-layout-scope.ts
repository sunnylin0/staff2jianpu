/** 小節寬度與逐行小節數的存放位置：總譜存在版面設定，每份分譜存在該分部；大譜表共用第一個分部。 */
import { partViewIndices } from './grand-staff';
import { renumberLineStarts, type LineStarts } from './line-starts';
import { renumberFactors, type MeasureWidthFactors } from './measure-widths';
import { setOptional } from './optional-field';
import type { JianpuProject, Part, ProjectLayout } from './types';

/** 小節寬度與逐行小節數的範圍：總譜共用一組，每份分譜各有一組。 */
export type MeasureWidthScope = { partIdx: number } | 'score';

/** 一組存放位置的寬度與行首；寫入時若值為 `undefined`，欄位會移除。 */
export interface LayoutStore {
	readonly widths: MeasureWidthFactors | undefined;
	readonly lineStarts: LineStarts | undefined;
	setWidths(factors: MeasureWidthFactors | undefined): void;
	setLineStarts(starts: LineStarts | undefined): void;
}

const scoreStore = (layout: ProjectLayout): LayoutStore => ({
	widths: layout.scoreMeasureWidths,
	lineStarts: layout.scoreLineStarts,
	setWidths: (factors) => setOptional(layout, 'scoreMeasureWidths', factors),
	setLineStarts: (starts) => setOptional(layout, 'scoreLineStarts', starts),
});

const partStore = (part: Part): LayoutStore => ({
	widths: part.measureWidths,
	lineStarts: part.lineStarts,
	setWidths: (factors) => setOptional(part, 'measureWidths', factors),
	setLineStarts: (starts) => setOptional(part, 'lineStarts', starts),
});

/** 範圍內的存放位置；分部不存在時為 `null`。 */
export function layoutStore(project: JianpuProject, scope: MeasureWidthScope): LayoutStore | null {
	if (scope === 'score') return scoreStore(project.layout);
	const part = project.parts[partViewIndices(project, scope.partIdx)[0]!];
	return part ? partStore(part) : null;
}

/** 增刪小節後，總譜與所有分部的寬度與行首都依映射函式重編號。 */
export function renumberLayoutData(
	project: JianpuProject,
	mapNo: (no: number) => number | null,
	measureCount: number,
): void {
	const stores = [scoreStore(project.layout), ...project.parts.map(partStore)];
	for (const store of stores) {
		store.setWidths(renumberFactors(store.widths, mapNo));
		store.setLineStarts(renumberLineStarts(store.lineStarts, mapNo, measureCount));
	}
}
