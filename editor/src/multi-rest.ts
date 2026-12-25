/** 數小節休止：存檔中的休止蓋住哪些小節，以及分譜要顯示成哪些欄。 */
import { createEmptyMeasure } from './project-builder';
import type { GlobalMeasure, NoteEvent, Part, PartMeasure } from './types';

type RestHead = Pick<PartMeasure, 'multiRest'>;

/** 小節為數小節休止的開頭時，回傳涵蓋的小節數；否則為 1。 */
export const restLength = (measure: RestHead | null | undefined): number =>
	Math.max(1, measure?.multiRest ?? 1);

/** 小節是否為數小節休止的開頭。 */
export const isMultiRest = (measure: RestHead | null | undefined): boolean => restLength(measure) > 1;

/** 數小節休止涵蓋的範圍，以小節的索引表示；`end` 不包含在內。 */
export interface RestSpan {
	start: number;
	end: number;
}

/** 由前到後每一段數小節休止。 */
export function restSpans(measures: readonly RestHead[]): RestSpan[] {
	return measures.flatMap((measure, start) =>
		isMultiRest(measure) ? [{ start, end: start + restLength(measure) }] : [],
	);
}

const isPlainRest = (event: NoteEvent): boolean =>
	event.type === 'rest' && !event.chordName && event.lyrics.length === 0 && event.articulations.length === 0;

/** 小節沒有任何需要顯示的內容。 */
const isSilent = (measure: PartMeasure): boolean =>
	measure.voices.every((voice) => voice.events.every(isPlainRest)) &&
	measure.dynamics.length === 0 &&
	measure.texts.length === 0;

interface RestCoverage {
	measure: PartMeasure;
	/** 位於數小節休止的範圍內。 */
	covered: boolean;
	starts: boolean;
	ends: boolean;
}

function restCoverage(globalMeasures: readonly GlobalMeasure[], part: Part): RestCoverage[] {
	const byNo = new Map(part.measures.map((m) => [m.no, m]));
	let remaining = 0;
	return globalMeasures.map(({ no }) => {
		const measure = byNo.get(no) ?? createEmptyMeasure(no);
		const starts = isMultiRest(measure);
		if (starts) remaining = restLength(measure);
		const covered = remaining > 0;
		if (covered) remaining -= 1;
		return { measure, covered, starts, ends: covered && remaining === 0 };
	});
}

/** 分譜的一欄：一個小節，或所有分部共同的數小節休止。 */
export interface MeasureColumn {
	globalMeasure: GlobalMeasure;
	/** 各分部的小節，順序與傳入的分部相同。 */
	measures: PartMeasure[];
}

/**
 * 對齊兩個分部的小節。只有兩行都休止時才保留數小節休止，其餘逐小節展開。
 *
 * 休止長度不同時，在任一行開始或結束休止的地方分段；手動換行與換頁處也分段。
 */
export function measureColumns(
	globalMeasures: readonly GlobalMeasure[],
	parts: readonly Part[],
): MeasureColumn[] {
	const rows = parts.map((part) => restCoverage(globalMeasures, part));
	const at = (i: number): RestCoverage[] => rows.map((row) => row[i]!);
	const canMerge = (i: number): boolean =>
		at(i).some((c) => c.covered) && at(i).every((c) => c.covered || isSilent(c.measure));
	const breaksBefore = (i: number): boolean =>
		at(i).some((c) => c.starts || c.measure.manualBreak === true || c.measure.pageBreak === true) ||
		at(i - 1).some((c) => c.ends);

	const out: MeasureColumn[] = [];
	for (let i = 0; i < globalMeasures.length;) {
		let end = i + 1;
		if (canMerge(i)) while (end < globalMeasures.length && canMerge(end) && !breaksBefore(end)) end += 1;
		const span = end - i;
		out.push({
			globalMeasure: globalMeasures[i]!,
			measures: at(i).map(({ measure, covered }) => {
				if (span > 1) return { ...measure, multiRest: span };
				return covered ? { ...measure, multiRest: null, voices: [{ events: [] }] } : measure;
			}),
		});
		i = end;
	}
	return out;
}
