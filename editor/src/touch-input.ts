/**
 * 觸控輸入的純判斷函式：最近點選、拖曳門檻與選取比對。與 DOM 無關，方便測試。
 */

/** 觸控點選的容許半徑（CSS 像素）；比滑鼠精確點擊更寬，方便手指點中音符。 */
export const TOUCH_HIT_RADIUS_PX = 22;

/**
 * 在半徑內找出距離 `(x, y)` 最近的點。
 *
 * @param points 候選點（通常是各 `.selectable` 元素的中心）
 * @param x 點擊的 X 座標
 * @param y 點擊的 Y 座標
 * @param radius 容許半徑
 * @returns 最近點的索引；半徑內沒有點時為 `-1`
 */
export function nearestWithin(
	points: readonly { x: number; y: number }[],
	x: number,
	y: number,
	radius: number,
): number {
	let best = -1;
	let bestDist = radius;
	points.forEach((p, idx) => {
		const dist = Math.hypot(p.x - x, p.y - y);
		if (dist <= bestDist) {
			bestDist = dist;
			best = idx;
		}
	});
	return best;
}

/**
 * 按下指標時是否開始拖曳。觸控只在元素已選取時才拖曳，未選取時交給捲動；
 * 滑鼠與筆維持原本行為。
 *
 * @param pointerType `PointerEvent.pointerType`
 * @param isSelected 按下的元素是否已是目前選取的元素
 */
export function shouldStartDrag(pointerType: string, isSelected: boolean): boolean {
	return pointerType !== 'touch' || isSelected;
}

/**
 * 兩個選取是否相同（以內容比對）。選取物件由點選解碼產生，比對內容即可。
 */
export function isSameSelection(a: unknown, b: unknown): boolean {
	return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}
