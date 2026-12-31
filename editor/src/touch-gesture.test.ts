import { describe, expect, it, vi } from 'vitest';
import {
	isSameSelection,
	nearestWithin,
	shouldStartDrag,
	TOUCH_HIT_RADIUS_PX,
	createTouchGesture,
} from './touch-gesture';
import { LONG_PRESS_CLICK_GUARD_MS } from './long-press';

describe('nearestWithin', () => {
	const points = [
		{ x: 100, y: 100 },
		{ x: 130, y: 100 },
		{ x: 300, y: 300 },
	];

	it('回傳半徑內最近點的索引', () => {
		expect(nearestWithin(points, 125, 102, TOUCH_HIT_RADIUS_PX)).toBe(1);
	});

	it('半徑外沒有點時回傳 -1', () => {
		expect(nearestWithin(points, 200, 200, TOUCH_HIT_RADIUS_PX)).toBe(-1);
	});

	it('空清單回傳 -1', () => {
		expect(nearestWithin([], 0, 0, TOUCH_HIT_RADIUS_PX)).toBe(-1);
	});

	it('半徑內的點都可選時，取距離最近的一個', () => {
		expect(nearestWithin(points, 110, 100, 40)).toBe(0);
	});

	it('觸控點選區比滑鼠更寬', () => {
		// 距離 15px 的點：滑鼠半徑（精確命中）內不會被選到，觸控半徑內會被選到
		expect(nearestWithin([{ x: 15, y: 0 }], 0, 0, 4)).toBe(-1);
		expect(nearestWithin([{ x: 15, y: 0 }], 0, 0, TOUCH_HIT_RADIUS_PX)).toBe(0);
	});
});

describe('shouldStartDrag', () => {
	it('滑鼠拖曳維持原本行為，不受選取狀態影響', () => {
		expect(shouldStartDrag('mouse', false)).toBe(true);
		expect(shouldStartDrag('mouse', true)).toBe(true);
	});

	it('觸控只有在元素已選取時才開始拖曳，未選取時交給捲動', () => {
		expect(shouldStartDrag('touch', false)).toBe(false);
		expect(shouldStartDrag('touch', true)).toBe(true);
	});

	it('筆（pen）與滑鼠相同，不需先選取', () => {
		expect(shouldStartDrag('pen', false)).toBe(true);
	});
});

describe('isSameSelection', () => {
	const pitch = { kind: 'pitch', partIdx: 0, measureNo: 3, voiceIdx: 0, eventIdx: 1, pitchIdx: 0 };

	it('同一個選取（內容相同）視為相同', () => {
		expect(isSameSelection(pitch, { ...pitch })).toBe(true);
	});

	it('不同音符或不同分部視為不同', () => {
		expect(isSameSelection(pitch, { ...pitch, eventIdx: 2 })).toBe(false);
		expect(isSameSelection(pitch, { ...pitch, partIdx: 1 })).toBe(false);
	});

	it('null 與 null 相同，null 與選取不同', () => {
		expect(isSameSelection(null, null)).toBe(true);
		expect(isSameSelection(null, pitch)).toBe(false);
		expect(isSameSelection(undefined, null)).toBe(true);
	});
});

/** 假計時器與假時鐘：計時器不會自動觸發，由測試呼叫 `fire` 模擬時間到。 */
function makeGesture() {
	let clock = 10_000;
	let seq = 0;
	const timers = new Map<number, () => void>();
	const gesture = createTouchGesture({
		setTimer: (fn) => {
			const id = ++seq;
			timers.set(id, fn);
			return id;
		},
		clearTimer: (id) => timers.delete(id),
		now: () => clock,
	});
	return {
		gesture,
		timers,
		advance: (ms: number) => (clock += ms),
	};
}

const touch = (pointerId: number, x: number, y: number, isPrimary = pointerId === 1) => ({
	pointerId,
	pointerType: 'touch',
	isPrimary,
	x,
	y,
});

describe('createTouchGesture（假指標事件）', () => {
	it('雙指放開後不選取：捏合結束時設定 click 防護，時間過後解除', () => {
		const { gesture, advance } = makeGesture();
		gesture.down({ ...touch(1, 0, 0), zoom: 1 });
		const second = gesture.down({ ...touch(2, 100, 0, false), zoom: 1 });
		expect(second).toEqual({ proceed: false, pinchStarted: true });
		gesture.up(touch(2, 100, 0, false));
		expect(gesture.isClickSuppressed()).toBe(true);
		advance(LONG_PRESS_CLICK_GUARD_MS + 1);
		expect(gesture.isClickSuppressed()).toBe(false);
	});

	it('長按放開後忽略補送的 click', () => {
		const { gesture, timers, advance } = makeGesture();
		const onLongPress = vi.fn();
		gesture.down({ ...touch(1, 0, 0), zoom: 1 });
		gesture.press({ pointerType: 'touch', isPrimary: true, x: 0, y: 0, selected: false, onLongPress });
		for (const fire of [...timers.values()]) fire();
		expect(onLongPress).toHaveBeenCalledTimes(1);
		gesture.up(touch(1, 0, 0));
		expect(gesture.isClickSuppressed()).toBe(true);
		advance(LONG_PRESS_CLICK_GUARD_MS + 1);
		expect(gesture.isClickSuppressed()).toBe(false);
	});

	it('長按後取消（超過容忍值移動）不會觸發選單，也不設 click 防護', () => {
		const { gesture, timers } = makeGesture();
		const onLongPress = vi.fn();
		gesture.down({ ...touch(1, 0, 0), zoom: 1 });
		gesture.press({ pointerType: 'touch', isPrimary: true, x: 0, y: 0, selected: false, onLongPress });
		gesture.move(touch(1, 50, 0));
		expect(timers.size).toBe(0);
		gesture.up(touch(1, 50, 0));
		expect(onLongPress).not.toHaveBeenCalled();
		expect(gesture.isClickSuppressed()).toBe(false);
	});

	it('cancel 只釋放狀態，不設定 click 防護', () => {
		const { gesture, timers } = makeGesture();
		gesture.down({ ...touch(1, 0, 0), zoom: 1 });
		gesture.press({
			pointerType: 'touch',
			isPrimary: true,
			x: 0,
			y: 0,
			selected: false,
			onLongPress: () => {},
		});
		for (const fire of [...timers.values()]) fire();
		gesture.cancel(touch(1, 0, 0));
		expect(gesture.isClickSuppressed()).toBe(false);
	});

	it('雙指捏合：移動時回傳依距離比例算出的倍率與中點', () => {
		const { gesture } = makeGesture();
		gesture.down({ ...touch(1, 0, 0), zoom: 1 });
		gesture.down({ ...touch(2, 100, 0, false), zoom: 1 });
		const r = gesture.move(touch(2, 200, 0, false));
		expect(r.pinch).not.toBeNull();
		expect(r.pinch?.zoom).toBeCloseTo(2);
		expect(r.pinch?.x).toBeCloseTo(100);
		expect(r.pinch?.y).toBeCloseTo(0);
	});

	it('第三指以上忽略，不進入捏合', () => {
		const { gesture } = makeGesture();
		gesture.down({ ...touch(1, 0, 0), zoom: 1 });
		gesture.down({ ...touch(2, 100, 0, false), zoom: 1 });
		const third = gesture.down({ ...touch(3, 50, 50, false), zoom: 1 });
		expect(third).toEqual({ proceed: false, pinchStarted: false });
	});

	it('已選取的觸控元素按下後不鎖定捲動，拖曳開始後才鎖定，放開後解除', () => {
		const { gesture } = makeGesture();
		gesture.down({ ...touch(1, 0, 0), zoom: 1 });
		const { allowDrag } = gesture.press({
			pointerType: 'touch',
			isPrimary: true,
			x: 0,
			y: 0,
			selected: true,
			onLongPress: () => {},
		});
		expect(allowDrag).toBe(true);
		expect(gesture.preventScroll()).toBe(false);
		gesture.dragStarted('touch');
		expect(gesture.preventScroll()).toBe(true);
		expect(gesture.touchAction()).toBe('none');
		gesture.up(touch(1, 0, 0));
		expect(gesture.preventScroll()).toBe(false);
		expect(gesture.touchAction()).toBe('');
	});

	it('未選取的觸控元素不允許拖曳，也不鎖定捲動（交給瀏覽器捲動）', () => {
		const { gesture } = makeGesture();
		gesture.down({ ...touch(1, 0, 0), zoom: 1 });
		const { allowDrag } = gesture.press({
			pointerType: 'touch',
			isPrimary: true,
			x: 0,
			y: 0,
			selected: false,
			onLongPress: () => {},
		});
		expect(allowDrag).toBe(false);
		expect(gesture.preventScroll()).toBe(false);
		expect(gesture.touchAction()).toBe('');
	});

	it('滑鼠不受觸控狀態影響：允許拖曳、不鎖定捲動', () => {
		const { gesture } = makeGesture();
		const mouse = { pointerId: 9, pointerType: 'mouse', isPrimary: true, x: 0, y: 0 };
		expect(gesture.down({ ...mouse, zoom: 1 })).toEqual({ proceed: true, pinchStarted: false });
		const { allowDrag } = gesture.press({ ...mouse, selected: false, onLongPress: () => {} });
		expect(allowDrag).toBe(true);
		gesture.dragStarted('mouse');
		expect(gesture.preventScroll()).toBe(false);
		expect(gesture.touchAction()).toBe('');
	});
});

describe('選取後的觸控滑動（票 02，依票 01 選項 A）', () => {
	it('選取音符後按下但未開始拖曳：不鎖定捲動，滑動會捲動譜面', () => {
		const { gesture } = makeGesture();
		gesture.down({ ...touch(1, 0, 0), zoom: 1 });
		gesture.press({
			pointerType: 'touch',
			isPrimary: true,
			x: 0,
			y: 0,
			selected: true,
			onLongPress: vi.fn(),
		});
		expect(gesture.preventScroll()).toBe(false);
		expect(gesture.touchAction()).toBe('');
	});

	it('拖曳實際開始（例如歌詞）後才鎖定捲動', () => {
		const { gesture } = makeGesture();
		gesture.down({ ...touch(1, 0, 0), zoom: 1 });
		gesture.press({
			pointerType: 'touch',
			isPrimary: true,
			x: 0,
			y: 0,
			selected: true,
			onLongPress: vi.fn(),
		});
		gesture.dragStarted('touch');
		expect(gesture.preventScroll()).toBe(true);
		expect(gesture.touchAction()).toBe('none');
	});
});
