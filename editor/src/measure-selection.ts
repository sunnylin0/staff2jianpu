/** 小節選取：由畫面座標找出小節，並以畫面上的欄（一個小節或一段數小節休止）為單位調整範圍。 */

/** 畫面上一個分部的一個小節；數小節休止為一整段。座標為頁面座標。 */
export interface MeasureBox {
	pageIdx: number;
	/** 在該頁的第幾行（總譜為第幾個系統）。 */
	lineIdx: number;
	partIdx: number;
	firstNo: number;
	lastNo: number;
	x: number;
	width: number;
	top: number;
	height: number;
	/** 小節線上緣；第一個分部在此之上的範圍用來選取所有分部。 */
	barTop: number;
}

export interface MeasureHit {
	box: MeasureBox;
	/** 點在小節上方的範圍，選取畫面上所有分部。 */
	allParts: boolean;
}

/** 連續小節的選取；`partIdxs` 依分部順序排列。 */
export interface MeasureSelection {
	partIdxs: number[];
	fromNo: number;
	toNo: number;
	/** `Shift` 點選時固定不動的一端。 */
	anchorNo: number;
	/** 最後點選的小節；換行調整以它所在的行為準。 */
	focusNo: number;
}

/** 小節上方可點範圍的最小高度。 */
const MIN_TOP_ZONE = 12;

const inSameLine = (a: MeasureBox, b: MeasureBox): boolean =>
	a.pageIdx === b.pageIdx && a.lineIdx === b.lineIdx;

/** 小節上方可點範圍的上緣。 */
export const topZoneTop = (box: MeasureBox): number => Math.min(box.top, box.barTop - MIN_TOP_ZONE);

/** 找出頁面座標所在的小節；不在任何小節內時回傳 `null`。 */
export function findMeasureAt(
	boxes: readonly MeasureBox[],
	pageIdx: number,
	x: number,
	y: number,
): MeasureHit | null {
	const column = boxes.filter((b) => b.pageIdx === pageIdx && x >= b.x && x < b.x + b.width);
	const top = column.find(
		(b) => y >= topZoneTop(b) && y < b.barTop && !column.some((o) => inSameLine(o, b) && o.top < b.top),
	);
	if (top) return { box: top, allParts: true };
	const box = column.find((b) => y >= b.top && y < b.top + b.height);
	return box ? { box, allParts: false } : null;
}

/** 畫面上由前到後的各欄；所有分部的欄相同。 */
function columnsOf(boxes: readonly MeasureBox[]): Array<{ firstNo: number; lastNo: number }> {
	const partIdx = boxes[0]?.partIdx;
	return boxes.filter((b) => b.partIdx === partIdx);
}

export function selectMeasure({ box, allParts }: MeasureHit, boxes: readonly MeasureBox[]): MeasureSelection {
	const partIdxs = allParts ? [...new Set(boxes.map((b) => b.partIdx))].sort((a, b) => a - b) : [box.partIdx];
	return {
		partIdxs,
		fromNo: box.firstNo,
		toNo: box.lastNo,
		anchorNo: box.firstNo,
		focusNo: box.firstNo,
	};
}

/** 點選的小節是否已在選取範圍內。 */
export function coversMeasure(sel: MeasureSelection, { box, allParts }: MeasureHit): boolean {
	const inParts = allParts ? sel.partIdxs.length > 1 : sel.partIdxs.includes(box.partIdx);
	return inParts && box.firstNo >= sel.fromNo && box.lastNo <= sel.toNo;
}

/** `Shift` 點選：從固定的一端延伸到點選的小節，分部不變。 */
export function extendMeasuresTo(
	sel: MeasureSelection,
	box: MeasureBox,
	boxes: readonly MeasureBox[],
): MeasureSelection {
	// 固定的一端是數小節休止時，整段都要保留
	const anchorEnd = columnsOf(boxes).find((c) => c.firstNo === sel.anchorNo)?.lastNo ?? sel.anchorNo;
	return {
		...sel,
		fromNo: Math.min(sel.anchorNo, box.firstNo),
		toNo: Math.max(anchorEnd, box.lastNo),
		focusNo: box.firstNo,
	};
}

/** 從尾端多選（`1`）或少選（`-1`）一欄；已到曲尾或只剩一欄時不變。 */
export function stepMeasuresEnd(
	sel: MeasureSelection,
	delta: 1 | -1,
	boxes: readonly MeasureBox[],
): MeasureSelection {
	const columns = columnsOf(boxes);
	const next = columns[columns.findIndex((c) => c.lastNo === sel.toNo) + delta];
	if (!next || next.lastNo < sel.fromNo) return sel;
	// 最後點選的小節被移出範圍時，改以新的尾端為準
	const focusNo = Math.min(sel.focusNo, next.firstNo);
	return { ...sel, toNo: next.lastNo, anchorNo: sel.fromNo, focusNo };
}

/** 重新排版後對齊目前的欄；選取的分部不在畫面上時回傳 `null`。 */
export function alignMeasureSelection(
	sel: MeasureSelection,
	boxes: readonly MeasureBox[],
): MeasureSelection | null {
	const visible = new Set(boxes.map((b) => b.partIdx));
	if (!sel.partIdxs.every((idx) => visible.has(idx))) return null;
	const columns = columnsOf(boxes);
	const columnAt = (no: number) =>
		columns.find((c) => no >= c.firstNo && no <= c.lastNo) ?? columns[columns.length - 1]!;
	return {
		...sel,
		fromNo: columnAt(sel.fromNo).firstNo,
		toNo: columnAt(sel.toNo).lastNo,
		anchorNo: columnAt(sel.anchorNo).firstNo,
		focusNo: columnAt(sel.focusNo).firstNo,
	};
}

/** 選取底色的矩形，每行一個，涵蓋該行所有選取的小節與分部。 */
export function measureSelectionRects(
	sel: MeasureSelection,
	boxes: readonly MeasureBox[],
): Array<{ pageIdx: number; x: number; y: number; width: number; height: number }> {
	const lines = new Map<string, MeasureBox[]>();
	for (const box of boxes) {
		if (box.firstNo < sel.fromNo || box.lastNo > sel.toNo || !sel.partIdxs.includes(box.partIdx)) continue;
		const key = `${box.pageIdx}:${box.lineIdx}`;
		lines.set(key, [...(lines.get(key) ?? []), box]);
	}
	return [...lines.values()].map((line) => {
		const x = Math.min(...line.map((b) => b.x));
		const y = Math.min(...line.map((b) => b.top));
		return {
			pageIdx: line[0]!.pageIdx,
			x,
			y,
			width: Math.max(...line.map((b) => b.x + b.width)) - x,
			height: Math.max(...line.map((b) => b.top + b.height)) - y,
		};
	});
}
