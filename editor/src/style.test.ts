/// <reference types="vite/client" />
/** 樣式表的觸控縮放規則：防止整頁被瀏覽器雙指縮放（`manipulation` 反而會允許）。 */
import { describe, expect, it } from 'vitest';
import css from './style.css?raw';

describe('style.css 觸控縮放', () => {
	it('body 的 touch-action 只允許平移，不得允許瀏覽器雙指縮放', () => {
		const body = css.match(/^body\s*\{[\s\S]*?^\}/m)?.[0];
		expect(body).toBeDefined();
		expect(body).not.toMatch(/touch-action:\s*manipulation/);
		expect(body).toMatch(/touch-action:\s*pan-x pan-y/);
	});
});
