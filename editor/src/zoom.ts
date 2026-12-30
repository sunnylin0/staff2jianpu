/** 樂譜縮放的下限與上限（20%～400%）。 */
export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 4;
const ZOOM_STEPS = [0.2, 0.25, 0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2, 3, 4];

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

/** 找出最接近指定畫面座標的頁面，作為縮放時固定不動的基準。 */
function nearestPage(pages: Element[], x: number, y: number): Element | null {
	let best: Element | null = null;
	let bestDistance = Infinity;
	for (const page of pages) {
		const r = page.getBoundingClientRect();
		const distance = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
		if (distance < bestDistance) {
			best = page;
			bestDistance = distance;
		}
	}
	return best;
}

/**
 * 為樂譜區加上縮放按鈕與 `Ctrl`＋滾輪縮放，只影響畫面，不改變樂譜與輸出。
 *
 * @param root 樂譜區，縮放倍率寫在其 CSS 變數 `--score-zoom`
 * @param panes 各自捲動的檢視區與其中頁面的選擇器
 * @returns `zoomAt` 以指定畫面座標為固定點套用倍率（雙指捏合用），`getZoom` 讀取目前倍率
 */
export function setupZoom(params: {
	root: HTMLElement;
	panes: Array<{ scroller: HTMLElement; pageSelector: string }>;
	outBtn: HTMLButtonElement;
	resetBtn: HTMLButtonElement;
	inBtn: HTMLButtonElement;
}): { zoomAt: (next: number, pointer: { x: number; y: number }) => void; getZoom: () => number } {
	const { root, panes, outBtn, resetBtn, inBtn } = params;
	let zoom = 1;

	/** 套用倍率，並讓指定座標（未指定時為各區中央）下的樂譜位置不動。 */
	const applyZoom = (next: number, pointer?: { x: number; y: number }): void => {
		const anchors = panes.map(({ scroller, pageSelector }) => {
			const box = scroller.getBoundingClientRect();
			const inside =
				pointer &&
				pointer.x >= box.left &&
				pointer.x <= box.right &&
				pointer.y >= box.top &&
				pointer.y <= box.bottom;
			const x = inside ? pointer.x : box.left + box.width / 2;
			const y = inside ? pointer.y : box.top + box.height / 2;
			const page = nearestPage([...scroller.querySelectorAll(pageSelector)], x, y);
			const rect = page?.getBoundingClientRect();
			return { scroller, page, rect, x, y };
		});

		zoom = next;
		root.style.setProperty('--score-zoom', String(zoom));
		resetBtn.textContent = `${Math.round(zoom * 100)}%`;
		outBtn.disabled = zoom <= MIN_ZOOM;
		inBtn.disabled = zoom >= MAX_ZOOM;

		for (const { scroller, page, rect, x, y } of anchors) {
			if (!page || !rect || rect.width === 0 || rect.height === 0) continue;
			const now = page.getBoundingClientRect();
			scroller.scrollLeft += now.left + ((x - rect.left) / rect.width) * now.width - x;
			scroller.scrollTop += now.top + ((y - rect.top) / rect.height) * now.height - y;
		}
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
