/** 數小節休止：存檔中的休止蓋住哪些小節，以及分譜要顯示成哪些欄。 */
import { createEmptyMeasure } from './project-builder';
import { resolveJianpuKey } from './theory';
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
export const isSilent = (measure: PartMeasure): boolean =>
	measure.voices.every((voice) => voice.events.every(isPlainRest)) &&
	measure.dynamics.length === 0 &&
	measure.texts.length === 0;

/** 覆蓋 `from` 到 `to`（含）之前，把重疊的數小節休止拆開，前後剩下的各自合併。 */
export function splitRestsAround(part: Part, from: number, to: number): void {
	const setSpan = (at: number, count: number): void => {
		const measure = part.measures[at];
		if (measure && count > 0) measure.multiRest = count > 1 ? count : null;
	};
	for (const { start, end } of restSpans(part.measures)) {
		if (end <= from || start > to) continue;
		setSpan(start, from - start);
		setSpan(to + 1, end - to - 1);
		for (let i = Math.max(start, from); i <= to && i < end; i += 1) setSpan(i, 1);
	}
}

/** 把有記號或音符的小節移出數小節休止，內容才不會被遮住；只有休止時維持合併。 */
export function revealCoveredMarks(part: Part): void {
	for (const { start, end } of restSpans(part.measures)) {
		for (let i = start; i < end && i < part.measures.length; i += 1) {
			if (!isSilent(part.measures[i]!)) splitRestsAround(part, i, i);
		}
	}
}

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

/** 兩小節之間有演奏者必須看到的標記，數小節休止不能跨過。 */
const hasMarkBetween = (previous: GlobalMeasure, next: GlobalMeasure): boolean =>
	previous.barRight !== 'normal' ||
	next.barLeft !== 'normal' ||
	next.key !== previous.key ||
	next.time[0] !== previous.time[0] ||
	next.time[1] !== previous.time[1] ||
	next.tempo !== null ||
	next.section !== null ||
	next.volta !== null;

/** 分譜的一欄：一個小節，或所有分部共同的數小節休止。 */
export interface MeasureColumn {
	/** 該欄的第一小節；右側小節線取自該欄的最後一小節。 */
	globalMeasure: GlobalMeasure;
	/** 各分部的小節，順序與傳入的分部相同。 */
	measures: PartMeasure[];
}

/**
 * 將一起顯示的分部排成欄。所有分部都休止時才保留數小節休止，其餘逐小節展開。
 *
 * 休止長度不同時，在任一行開始或結束休止的地方分段；全曲標記改變處也分段，只影響顯示，不改存檔。
 *
 * @param forDisplay 手動換行、換頁與簡譜調性改變處也分段；匯出時不需要
 */
export function measureColumns(
	globalMeasures: readonly GlobalMeasure[],
	parts: readonly Part[],
	forDisplay = true,
): MeasureColumn[] {
	const rows = parts.map((part) => restCoverage(globalMeasures, part));
	const at = (i: number): RestCoverage[] => rows.map((row) => row[i]!);
	const canMerge = (i: number): boolean =>
		at(i).some((c) => c.covered) && at(i).every((c) => c.covered || isSilent(c.measure));
	const jianpuKeyAt = (part: Part, { no, key }: GlobalMeasure): number => resolveJianpuKey(part, no, key);
	const breaksDisplay = (previous: GlobalMeasure, next: GlobalMeasure, i: number): boolean =>
		at(i).some((c) => c.measure.manualBreak === true || c.measure.pageBreak === true) ||
		parts.some((part) => jianpuKeyAt(part, previous) !== jianpuKeyAt(part, next));
	const breaksBefore = (i: number): boolean => {
		const [previous, next] = [globalMeasures[i - 1]!, globalMeasures[i]!];
		return (
			at(i).some((c) => c.starts) ||
			at(i - 1).some((c) => c.ends) ||
			hasMarkBetween(previous, next) ||
			(forDisplay && breaksDisplay(previous, next, i))
		);
	};

	const out: MeasureColumn[] = [];
	for (let i = 0; i < globalMeasures.length;) {
		let end = i + 1;
		if (canMerge(i)) while (end < globalMeasures.length && canMerge(end) && !breaksBefore(end)) end += 1;
		const span = end - i;
		out.push({
			globalMeasure:
				span > 1
					? { ...globalMeasures[i]!, barRight: globalMeasures[end - 1]!.barRight }
					: globalMeasures[i]!,
			measures: at(i).map(({ measure, covered }) => {
				if (span > 1) return { ...measure, multiRest: span };
				return covered ? { ...measure, multiRest: null, voices: [{ events: [] }] } : measure;
			}),
		});
		i = end;
	}
	return out;
}
