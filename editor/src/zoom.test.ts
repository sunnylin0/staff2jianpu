import { describe, expect, it } from 'vitest';
import {
	anchorPoint,
	anchorScrollDelta,
	clampZoom,
	nearestRectIndex,
	nextZoomStep,
	pinchZoom,
	wheelZoom,
} from './zoom';

describe('樂譜區縮放倍率', () => {
	it('按鈕依固定級距縮放，並停在上下限', () => {
		expect(nextZoomStep(1, 1)).toBe(1.1);
		expect(nextZoomStep(1, -1)).toBe(0.9);
		expect(nextZoomStep(1.37, 1)).toBe(1.5);
		expect(nextZoomStep(1.37, -1)).toBe(1.25);
		expect(nextZoomStep(4, 1)).toBe(4);
		expect(nextZoomStep(0.25, -1)).toBe(0.2);
		expect(nextZoomStep(0.2, -1)).toBe(0.2);
	});

	it('滾輪往上放大、往下縮小，一來一回回到原倍率', () => {
		expect(wheelZoom(1, -100)).toBeCloseTo(1.105, 3);
		expect(wheelZoom(wheelZoom(1, -100), 100)).toBeCloseTo(1, 10);
		expect(wheelZoom(4, -100)).toBe(4);
		expect(wheelZoom(0.2, 100)).toBe(0.2);
	});

	it('雙指捏合依距離比例縮放，並限制在 20%～400%', () => {
		expect(pinchZoom(1, 100, 200)).toBe(2);
		expect(pinchZoom(1, 200, 100)).toBe(0.5);
		expect(pinchZoom(1, 100, 1000)).toBe(4);
		expect(pinchZoom(1, 100, 1)).toBe(0.2);
		expect(pinchZoom(1, 0, 50)).toBe(1);
		expect(clampZoom(0.05)).toBe(0.2);
		expect(clampZoom(9)).toBe(4);
	});
});

describe('縮放錨點的純函式', () => {
	const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height });

	it('nearestRectIndex 取距離最近的矩形；矩形外以最近邊計算距離', () => {
		const rects = [rect(0, 0, 100, 100), rect(200, 0, 100, 100)];
		expect(nearestRectIndex(rects, { x: 50, y: 50 })).toBe(0);
		expect(nearestRectIndex(rects, { x: 250, y: 50 })).toBe(1);
		expect(nearestRectIndex(rects, { x: 150, y: 50 })).toBe(0);
		expect(nearestRectIndex([], { x: 0, y: 0 })).toBe(-1);
	});

	it('anchorPoint：指標在捲動區內用指標位置，在外面或未指定時用中央', () => {
		const box = rect(0, 0, 400, 300);
		expect(anchorPoint(box, { x: 100, y: 50 })).toEqual({ x: 100, y: 50 });
		expect(anchorPoint(box, { x: 500, y: 50 })).toEqual({ x: 200, y: 150 });
		expect(anchorPoint(box)).toEqual({ x: 200, y: 150 });
	});

	it('anchorScrollDelta：縮放後錨點下的樂譜位置保持不動', () => {
		// 頁面在錨點 (50, 50) 下方，倍率放大一倍：頁面寬高變兩倍、左上角移到 (-50, -50)
		const before = rect(0, 0, 100, 100);
		const after = rect(-50, -50, 200, 200);
		expect(anchorScrollDelta(before, after, { x: 50, y: 50 })).toEqual({ x: 0, y: 0 });
		// 錨點在頁面左上角 (0, 0)：放大後左上角仍在原處，不需捲動
		expect(anchorScrollDelta(before, rect(0, 0, 200, 200), { x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
		// 錨點在 (100, 100)：放大後錨點的樂譜位置移到 (200, 200)，需要捲動 100
		expect(anchorScrollDelta(before, rect(0, 0, 200, 200), { x: 100, y: 100 })).toEqual({ x: 100, y: 100 });
	});

	it('anchorScrollDelta：頁面寬或高為 0 時不修正', () => {
		expect(anchorScrollDelta(rect(0, 0, 0, 100), rect(0, 0, 200, 200), { x: 10, y: 10 })).toEqual({
			x: 0,
			y: 0,
		});
	});
});
