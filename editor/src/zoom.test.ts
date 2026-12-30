import { describe, expect, it } from 'vitest';
import { clampZoom, nextZoomStep, pinchZoom, wheelZoom } from './zoom';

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
