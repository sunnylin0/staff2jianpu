/** 逐行小節數：在行與行之間移動小節，並以每行第一小節的小節號保存。 */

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

/** 驗證專案檔中的行首小節號：移除無效與重複的值，並由小到大排列。 */
export function normalizeLineStarts(raw: unknown): LineStarts | undefined {
	if (!Array.isArray(raw)) return undefined;
	const valid = raw.filter((no): no is number => Number.isInteger(no) && no > 0);
	return valid.length > 0 ? [...new Set(valid)].sort((a, b) => a - b) : undefined;
}
