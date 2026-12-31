/**
 * 觸控手勢狀態機：追蹤觸控指標、雙指捏合、單指按壓（拖曳與長按）與放開後的 click 防護。
 * 與 DOM 無關：指標資訊、計時器與時鐘都由外部傳入，方便以假事件測試。
 * DOM 綁定見 `touch-gesture-adapter.ts`；滑鼠與觸控筆只會直接通過，不進入觸控狀態。
 */
import {
	createLongPress,
	LONG_PRESS_CLICK_GUARD_MS,
	LONG_PRESS_MS,
	LONG_PRESS_TOLERANCE_PX,
} from './long-press';
import { pinchZoom } from './zoom';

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

/** 指標事件中手勢判斷需要的欄位。 */
export interface TouchPointerInfo {
	pointerId: number;
	pointerType: string;
	isPrimary: boolean;
	x: number;
	y: number;
}

export interface TouchGestureOptions {
	/** 設定計時器；`ms` 為長按門檻。 */
	setTimer: (fn: () => void, ms: number) => number;
	clearTimer: (id: number) => void;
	/** 目前時間（毫秒），用於 click 防護。 */
	now: () => number;
}

export interface TouchGesture {
	/** 指標按下：追蹤觸控指標；第二指按下即開始捏合，第三指以上忽略。 */
	down(p: TouchPointerInfo & { zoom: number }): { proceed: boolean; pinchStarted: boolean };
	/**
	 * 按在可選元素上（已通過命中檢查）後呼叫：單指觸控時啟動長按，已選取的元素鎖定捲動，
	 * 並回傳是否允許拖曳。
	 */
	press(p: {
		pointerType: string;
		isPrimary: boolean;
		x: number;
		y: number;
		selected: boolean;
		onLongPress: () => void;
	}): { allowDrag: boolean };
	/** 拖曳實際開始後呼叫；觸控時鎖定捲動。 */
	dragStarted(pointerType: string): void;
	/** 指標移動：捏合中回傳新倍率與兩指中點；否則推進長按判斷。 */
	move(p: TouchPointerInfo): { pinch: { zoom: number; x: number; y: number } | null };
	/** 指標放開：捏合或長按結束時設定 click 防護。 */
	up(p: TouchPointerInfo): void;
	/** 指標取消：只釋放狀態，不設定 click 防護。 */
	cancel(p: TouchPointerInfo): void;
	/** touchmove 是否需要阻止瀏覽器捲動（拖曳中或雙指時）。 */
	preventScroll(): boolean;
	/** 譜面應套用的 `touch-action`。 */
	touchAction(): '' | 'none';
	/** 是否仍在放開後的 click 防護時間內（應忽略補送的 click）。 */
	isClickSuppressed(): boolean;
}

/**
 * 建立觸控手勢狀態機。
 *
 * @param opts 注入的計時器與時鐘
 */
export function createTouchGesture(opts: TouchGestureOptions): TouchGesture {
	const longPress = createLongPress({
		tolerancePx: LONG_PRESS_TOLERANCE_PX,
		setTimer: (fn) => opts.setTimer(fn, LONG_PRESS_MS),
		clearTimer: opts.clearTimer,
	});
	/** 目前按在畫面上的觸控指標位置。 */
	const pointers = new Map<number, { x: number; y: number }>();
	/** 雙指捏合開始時的兩指距離與倍率；沒有捏合時為 null。 */
	let pinch: { dist: number; zoom: number } | null = null;
	/** 按壓期間阻止瀏覽器捲動（已選取的元素或拖曳中）。 */
	let dragging = false;
	/** 譜面的 touch-action 是否設為 none（與 `dragging` 的生命週期略有不同：放開任一指標即解除）。 */
	let locked = false;
	/** 本次按壓是否已觸發長按；放開時據此設定 click 防護。 */
	let longPressFired = false;
	/** 在此時間點之前的 click 都是手勢結束後補送的，應忽略。 */
	let clickGuardUntil = 0;

	function geometry(): { dist: number; x: number; y: number } {
		const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
		return { dist: Math.hypot(b.x - a.x, b.y - a.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
	}

	function lock(): void {
		dragging = true;
		locked = true;
	}

	/** 移除指標；捏合結束（剩下不到兩指）時設定 click 防護。 */
	function releasePointer(id: number): void {
		if (!pointers.delete(id)) return;
		if (pinch && pointers.size < 2) {
			pinch = null;
			clickGuardUntil = opts.now() + LONG_PRESS_CLICK_GUARD_MS;
		}
		if (pointers.size === 0) dragging = false;
	}

	return {
		down(p) {
			if (p.pointerType !== 'touch') return { proceed: true, pinchStarted: false };
			pointers.set(p.pointerId, { x: p.x, y: p.y });
			if (pointers.size === 2) {
				longPress.cancel();
				dragging = false;
				pinch = { dist: geometry().dist, zoom: p.zoom };
				return { proceed: false, pinchStarted: true };
			}
			return { proceed: pointers.size === 1, pinchStarted: false };
		},
		press(p) {
			if (p.pointerType === 'touch' && p.isPrimary) {
				longPressFired = false;
				longPress.start(p.x, p.y, () => {
					longPressFired = true;
					p.onLongPress();
				});
			}
			if (p.pointerType === 'touch' && p.selected) lock();
			return { allowDrag: shouldStartDrag(p.pointerType, p.selected) };
		},
		dragStarted(pointerType) {
			if (pointerType === 'touch') lock();
		},
		move(p) {
			if (pointers.has(p.pointerId)) {
				pointers.set(p.pointerId, { x: p.x, y: p.y });
				if (pinch && pointers.size === 2) {
					const g = geometry();
					return { pinch: { zoom: pinchZoom(pinch.zoom, pinch.dist, g.dist), x: g.x, y: g.y } };
				}
			}
			// 只追蹤第一根手指；第二指的移動不影響長按
			if (p.isPrimary) longPress.move(p.x, p.y);
			return { pinch: null };
		},
		up(p) {
			releasePointer(p.pointerId);
			if (p.isPrimary) {
				longPress.cancel();
				// 長按放開後瀏覽器會補送 click，在防護時間內忽略
				if (longPressFired) clickGuardUntil = opts.now() + LONG_PRESS_CLICK_GUARD_MS;
				longPressFired = false;
			}
			locked = false;
		},
		cancel(p) {
			releasePointer(p.pointerId);
			if (p.isPrimary) longPress.cancel();
			locked = false;
		},
		preventScroll: () => dragging || pointers.size >= 2,
		touchAction: () => (locked ? 'none' : ''),
		isClickSuppressed: () => opts.now() < clickGuardUntil,
	};
}
