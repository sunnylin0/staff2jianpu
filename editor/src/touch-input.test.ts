import { describe, expect, it } from 'vitest';
import { isSameSelection, nearestWithin, shouldStartDrag, TOUCH_HIT_RADIUS_PX } from './touch-input';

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
