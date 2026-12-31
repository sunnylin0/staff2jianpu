/** 樂譜縮放的下限與上限（20%～400%）。 */
export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 4;
const ZOOM_STEPS = [0.2, 0.25, 0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2, 3, 4];

/** 畫面上的矩形，欄位與 `DOMRect` 的 left／top／width／height 相同。 */
export interface ScreenRect {
	left: number;
	top: number;
	width: number;
	height: number;
}

/** 畫面座標（CSS 像素）。 */
export interface ScreenPoint {
	x: number;
	y: number;
}

/** 把倍率限制在 MIN_ZOOM～MAX_ZOOM 之間。 */
export function clampZoom(zoom: number): number {
	return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
}

/**
 * 雙指捏合後的倍率：依兩指距離相對開始時的比例縮放，並限制在上下限內。
 *
 * @param startZoom 開始捏合時的倍率
 * @param startDist 開始捏合時兩指的距離（像素，需大於 0）
 * @param dist 目前兩指的距離（像素）
 */
export function pinchZoom(startZoom: number, startDist: number, dist: number): number {
	if (startDist <= 0) return clampZoom(startZoom);
	return clampZoom(startZoom * (dist / startDist));
}

/** 按放大／縮小鈕時的下一個倍率；`direction` 為 1 放大、-1 縮小。 */
export function nextZoomStep(zoom: number, direction: 1 | -1): number {
	const next =
		direction > 0
			? ZOOM_STEPS.find((step) => step > zoom + 0.005)
			: ZOOM_STEPS.filter((step) => step < zoom - 0.005).at(-1);
	return next ?? (direction > 0 ? MAX_ZOOM : MIN_ZOOM);
}

/** `Ctrl`＋滾輪後的倍率：滾輪一格約 10%，觸控板的小位移則平滑縮放。 */
export function wheelZoom(zoom: number, deltaY: number): number {
	const delta = Math.max(-100, Math.min(100, deltaY));
	return clampZoom(zoom * Math.exp(-delta * 0.001));
}

/**
 * 找出與畫面座標距離最近的矩形（矩形外的距離取到最近邊），作為縮放時固定不動的頁面。
 *
 * @param rects 候選矩形（通常是各頁面的畫面矩形）
 * @param point 畫面座標
 * @returns 最近矩形的索引；沒有矩形時為 `-1`，距離相同時取較前面的
 */
export function nearestRectIndex(rects: readonly ScreenRect[], point: ScreenPoint): number {
	let best = -1;
	let bestDistance = Infinity;
	rects.forEach((r, idx) => {
		const right = r.left + r.width;
		const bottom = r.top + r.height;
		const distance = Math.hypot(
			Math.max(r.left - point.x, 0, point.x - right),
			Math.max(r.top - point.y, 0, point.y - bottom),
		);
		if (distance < bestDistance) {
			best = idx;
			bestDistance = distance;
		}
	});
	return best;
}

/**
 * 縮放的錨點：指標在捲動區內時用指標位置，否則用捲動區中央。
 *
 * @param box 捲動區的畫面矩形
 * @param pointer 指標座標；未指定時用中央
 */
export function anchorPoint(box: ScreenRect, pointer?: ScreenPoint): ScreenPoint {
	if (pointer) {
		const inside =
			pointer.x >= box.left &&
			pointer.x <= box.left + box.width &&
			pointer.y >= box.top &&
			pointer.y <= box.top + box.height;
		if (inside) return { x: pointer.x, y: pointer.y };
	}
	return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/**
 * 縮放後讓錨點下的樂譜位置保持不動所需的捲動增量。
 * 錨點所在頁面寬或高為 0 時無從換算，回傳 `{ x: 0, y: 0 }`。
 *
 * @param before 縮放前錨點所在頁面的畫面矩形
 * @param after 縮放後同一頁面的畫面矩形
 * @param anchor 錨點的畫面座標
 */
export function anchorScrollDelta(before: ScreenRect, after: ScreenRect, anchor: ScreenPoint): ScreenPoint {
	if (before.width === 0 || before.height === 0) return { x: 0, y: 0 };
	return {
		x: after.left + ((anchor.x - before.left) / before.width) * after.width - anchor.x,
		y: after.top + ((anchor.y - before.top) / before.height) * after.height - anchor.y,
	};
}

/**
 * 為樂譜區加上縮放按鈕與 `Ctrl`＋滾輪縮放，只影響畫面，不改變樂譜與輸出。
 *
 * @param root 樂譜區，縮放倍率寫在其 CSS 變數 `--score-zoom`
 * @param scroller 捲動的檢視區
 * @param pageSelector 檢視區內頁面的選擇器（縮放時以最近的頁面為固定點）
 * @returns `zoomAt` 以指定畫面座標為固定點套用倍率（雙指捏合用），`getZoom` 讀取目前倍率
 */
export function setupZoom(params: {
	root: HTMLElement;
	scroller: HTMLElement;
	pageSelector: string;
	outBtn: HTMLButtonElement;
	resetBtn: HTMLButtonElement;
	inBtn: HTMLButtonElement;
}): { zoomAt: (next: number, pointer: ScreenPoint) => void; getZoom: () => number } {
	const { root, scroller, pageSelector, outBtn, resetBtn, inBtn } = params;
	let zoom = 1;

	/** 套用倍率，並讓錨點（未指定時為捲動區中央）下的樂譜位置不動。 */
	const applyZoom = (next: number, pointer?: ScreenPoint): void => {
		const anchor = anchorPoint(scroller.getBoundingClientRect(), pointer);
		const pages = [...scroller.querySelectorAll(pageSelector)];
		const beforeRects = pages.map((page) => page.getBoundingClientRect());
		const idx = nearestRectIndex(beforeRects, anchor);

		zoom = next;
		root.style.setProperty('--score-zoom', String(zoom));
		resetBtn.textContent = `${Math.round(zoom * 100)}%`;
		outBtn.disabled = zoom <= MIN_ZOOM;
		inBtn.disabled = zoom >= MAX_ZOOM;

		const page = pages[idx];
		if (idx < 0 || !page) return;
		const delta = anchorScrollDelta(beforeRects[idx]!, page.getBoundingClientRect(), anchor);
		scroller.scrollLeft += delta.x;
		scroller.scrollTop += delta.y;
	};

	outBtn.addEventListener('click', () => applyZoom(nextZoomStep(zoom, -1)));
	inBtn.addEventListener('click', () => applyZoom(nextZoomStep(zoom, 1)));
	resetBtn.addEventListener('click', () => applyZoom(1));
	root.addEventListener(
		'wheel',
		(e) => {
			if (!e.ctrlKey) return;
			e.preventDefault();
			const unit = e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 100;
			applyZoom(wheelZoom(zoom, e.deltaY * unit), { x: e.clientX, y: e.clientY });
		},
		{ passive: false },
	);
	return {
		zoomAt: (next, pointer) => applyZoom(clampZoom(next), pointer),
		getZoom: () => zoom,
	};
}
