const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const ZOOM_STEPS = [0.25, 0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2, 3, 4];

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
	return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * Math.exp(-delta * 0.001)));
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
 */
export function setupZoom(params: {
	root: HTMLElement;
	panes: Array<{ scroller: HTMLElement; pageSelector: string }>;
	outBtn: HTMLButtonElement;
	resetBtn: HTMLButtonElement;
	inBtn: HTMLButtonElement;
}): void {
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
}
