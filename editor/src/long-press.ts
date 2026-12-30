/**
 * 觸控長按的純狀態機：按住不動到時間門檻即觸發，移動超過容忍值或放開即取消。
 * 計時器以參數注入，與 DOM 無關，方便測試。
 */

/** 長按門檻（毫秒）；實機測試後可調整（票 12）。 */
export const LONG_PRESS_MS = 500;

/** 長按放開後，忽略瀏覽器補送 click 的時間窗（毫秒），避免關掉剛開的選單。 */
export const LONG_PRESS_CLICK_GUARD_MS = 600;

/** 允許的移動距離（CSS 像素）；超過即視為拖曳或捲動，不再長按。 */
export const LONG_PRESS_TOLERANCE_PX = 10;

export interface LongPressOptions {
	tolerancePx: number;
	setTimer: (fn: () => void) => number;
	clearTimer: (id: number) => void;
}

export interface LongPress {
	/** 開始計時；若已有進行中的計時，會先取消它。 */
	start(x: number, y: number, onFire: () => void): void;
	/** 指標移動；超過容忍值即取消。 */
	move(x: number, y: number): void;
	/** 放開或取消指標時呼叫。 */
	cancel(): void;
}

/**
 * 建立長按判斷器。
 *
 * @param options 容忍值與注入的計時器
 */
export function createLongPress(options: LongPressOptions): LongPress {
	const { tolerancePx, setTimer, clearTimer } = options;
	let timerId: number | null = null;
	let originX = 0;
	let originY = 0;

	function cancel(): void {
		if (timerId !== null) clearTimer(timerId);
		timerId = null;
	}

	return {
		start(x, y, onFire) {
			cancel();
			originX = x;
			originY = y;
			timerId = setTimer(() => {
				timerId = null;
				onFire();
			});
		},
		move(x, y) {
			if (timerId === null) return;
			if (Math.hypot(x - originX, y - originY) > tolerancePx) cancel();
		},
		cancel,
	};
}
