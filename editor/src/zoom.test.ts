import { describe, expect, it } from 'vitest';
import { nextZoomStep, wheelZoom } from './zoom';

describe('樂譜區縮放倍率', () => {
	it('按鈕依固定級距縮放，並停在上下限', () => {
		expect(nextZoomStep(1, 1)).toBe(1.1);
		expect(nextZoomStep(1, -1)).toBe(0.9);
		expect(nextZoomStep(1.37, 1)).toBe(1.5);
		expect(nextZoomStep(1.37, -1)).toBe(1.25);
		expect(nextZoomStep(4, 1)).toBe(4);
		expect(nextZoomStep(0.25, -1)).toBe(0.25);
	});

	it('滾輪往上放大、往下縮小，一來一回回到原倍率', () => {
		expect(wheelZoom(1, -100)).toBeCloseTo(1.105, 3);
		expect(wheelZoom(wheelZoom(1, -100), 100)).toBeCloseTo(1, 10);
		expect(wheelZoom(4, -100)).toBe(4);
		expect(wheelZoom(0.25, 100)).toBe(0.25);
	});
});
