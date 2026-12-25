/** 逐行小節數：在行與行之間移動小節，並以每行第一小節的小節號保存。 */

import { partViewIndices } from './grand-staff';
import { measureColumns, restLength } from './multi-rest';
import type { JianpuProject, Part } from './types';

/** 由前到後每一行第一小節的小節號；沒有調整過時為 `undefined`。 */
export type LineStarts = number[];

/** 目前的一行，由各欄的小節號組成；數小節休止為一欄，以第一個小節的小節號表示。 */
type Line = readonly number[];

/**
 * 移動一行的首尾小節後，各行的欄數；規則見規格 0004 第 6 節。
 *
 * @param counts 同一段（換頁之間）各行的欄數
 * @param dir `-1` 把第一欄移到前一行，`1` 把最後一欄移到後一行
 * @returns 無法移動時回傳 `null`
 */
export function moveBetweenLines(counts: readonly number[], index: number, dir: 1 | -1): number[] | null {
	const next = [...counts];
	const last = counts.length - 1;
	if (dir === -1) {
		if (index === 0) return null;
		next[index - 1]! += 1;
		// 唯一的小節移走後該行消失，後面各行不變
		next[counts[index] === 1 ? index : last]! -= 1;
	} else if (index === last) {
		if (counts[last] === 1) return null;
		next[last]! -= 1;
		next.push(1);
	} else {
		next[index]! -= 1;
		// 最後一行補到前一行原本的數量，滿了才另起新行
		if (counts[last]! < counts[last - 1]!) next[last]! += 1;
		else next.push(1);
	}
	return next.filter((count) => count > 0);
}

/**
 * 移動指定小節所在行的首尾小節，回傳移動後各行的起始小節號；無法移動時回傳 `null`。
 *
 * @param startsPage 指定小節前是否有手動換頁；移動不會跨過換頁
 */
export function moveLineStarts(
	lines: readonly Line[],
	measureNo: number,
	dir: 1 | -1,
	startsPage: (measureNo: number) => boolean,
): LineStarts | null {
	const index = lines.findIndex((line) => line.includes(measureNo));
	if (index < 0) return null;
	let from = index;
	while (from > 0 && !startsPage(lines[from]![0]!)) from -= 1;
	let to = index + 1;
	while (to < lines.length && !startsPage(lines[to]![0]!)) to += 1;

	const segment = lines.slice(from, to);
	const counts = moveBetweenLines(
		segment.map((line) => line.length),
		index - from,
		dir,
	);
	if (!counts) return null;
	const columns = segment.flat();
	let cursor = 0;
	const moved = counts.map((count) => {
		const start = columns[cursor]!;
		cursor += count;
		return start;
	});
	const firstNo = (line: Line): number => line[0]!;
	return [...lines.slice(0, from).map(firstNo), ...moved, ...lines.slice(to).map(firstNo)];
}

/** 切換指定小節是否為行首，其他行不變；已在曲首時回傳 `null`。 */
export function toggleLineStart(lines: readonly Line[], measureNo: number): LineStarts | null {
	const starts = lines.map((line) => line[0]!);
	if (starts[0] === measureNo || !lines.some((line) => line.includes(measureNo))) return null;
	return starts.includes(measureNo)
		? starts.filter((no) => no !== measureNo)
		: [...starts, measureNo].sort((a, b) => a - b);
}

/**
 * 增刪小節後更新行首的小節號；`mapNo` 回傳 `null` 表示該小節已刪除。
 *
 * 行首小節刪除後由同一行的下一小節遞補，整行都刪除時該行消失。
 */
export function renumberLineStarts(
	starts: LineStarts | undefined,
	mapNo: (no: number) => number | null,
	measureCount: number,
): LineStarts | undefined {
	if (!starts) return undefined;
	const moved = starts.map((no) => mapNo(no) ?? no).filter((no) => no <= measureCount);
	// 第一行永遠從曲首開始，在曲首插入小節時也一樣
	return [...new Set([1, ...moved.slice(starts[0] === 1 ? 1 : 0)])];
}

/** 在曲尾補小節後逐一排入：最後一行先補到前一行的數量，滿了才另起新行。 */
function appendToLines(
	starts: LineStarts,
	columns: readonly number[],
	lastNo: number,
	startsPage: (measureNo: number) => boolean,
): LineStarts {
	const counts: number[] = [];
	const next = [...starts];
	for (const no of columns) {
		const [last, previous] = [counts.at(-1), counts.at(-2)];
		const isAdded = no > lastNo;
		const breaks = isAdded
			? last === undefined || previous === undefined || last >= previous
			: starts.includes(no) || startsPage(no);
		if (breaks || last === undefined) {
			counts.push(1);
			if (isAdded) next.push(no);
		} else counts[counts.length - 1] = last + 1;
	}
	return next;
}

/** 分譜中各欄的第一個小節號；合併顯示的數小節休止為一欄。 */
function partColumns(project: JianpuProject, parts: readonly Part[]): number[] {
	const { measures } = project.global;
	if (parts.length > 1) return measureColumns(measures, parts).map(({ globalMeasure }) => globalMeasure.no);
	const spans = new Map(parts[0]!.measures.map((m) => [m.no, restLength(m)]));
	const columns: number[] = [];
	for (let i = 0; i < measures.length;) {
		const { no } = measures[i]!;
		columns.push(no);
		i += spans.get(no) ?? 1;
	}
	return columns;
}

/** 曲尾補小節後，將新的小節排入總譜與各分譜已調整過的行；`lastNo` 為原本的最後一小節。 */
export function extendLineStarts(project: JianpuProject, lastNo: number): void {
	const startsPageIn =
		(parts: readonly Part[]) =>
		(no: number): boolean =>
			parts.some((part) => part.measures.some((m) => m.no === no && m.pageBreak));
	const { layout } = project;
	if (layout.scoreLineStarts) {
		const visible = project.parts.filter((part) => part.showInScore !== false);
		const columns = project.global.measures.map((m) => m.no);
		layout.scoreLineStarts = appendToLines(layout.scoreLineStarts, columns, lastNo, startsPageIn(visible));
	}
	project.parts.forEach((part, idx) => {
		if (!part.lineStarts) return;
		const parts = partViewIndices(project, idx).map((i) => project.parts[i]!);
		const columns = partColumns(project, parts);
		part.lineStarts = appendToLines(part.lineStarts, columns, lastNo, startsPageIn(parts));
	});
}

/** 驗證專案檔中的行首小節號：移除無效與重複的值，並由小到大排列。 */
export function normalizeLineStarts(raw: unknown): LineStarts | undefined {
	if (!Array.isArray(raw)) return undefined;
	const valid = raw.filter((no): no is number => Number.isInteger(no) && no > 0);
	return valid.length > 0 ? [...new Set(valid)].sort((a, b) => a - b) : undefined;
}
