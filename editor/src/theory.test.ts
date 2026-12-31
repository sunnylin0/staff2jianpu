import { describe, expect, it } from 'vitest';
import { effectiveJianpuKeyAt, resolveJianpuKey } from './theory';
import type { GlobalMeasure, Part } from './types';

/** 測試用分部：只填有效調查詢會讀取的 `jianpuKey` 段落。 */
function makePart(segments: Array<{ from: number; mode: 'follow' | 'fixed'; key?: number }>): Part {
	return { id: 'p', name: 'p', jianpuKey: segments.map((s) => ({ ...s })) } as unknown as Part;
}

/** 測試用全曲小節：只填小節號與調號。 */
function makeGlobal(entries: Array<{ no: number; key: number }>): GlobalMeasure[] {
	return entries.map((e) => ({ no: e.no, key: e.key }) as unknown as GlobalMeasure);
}

describe('有效簡譜調 effectiveJianpuKeyAt', () => {
	it('沒有段落或段落為跟隨時，回傳該小節的全曲調號', () => {
		const globals = makeGlobal([
			{ no: 1, key: 2 },
			{ no: 2, key: -1 },
		]);
		expect(effectiveJianpuKeyAt(makePart([]), globals, 1)).toBe(2);
		expect(effectiveJianpuKeyAt(makePart([{ from: 1, mode: 'follow' }]), globals, 2)).toBe(-1);
	});

	it('固定段落回傳段落自身的 1=，不受全曲調號影響', () => {
		const globals = makeGlobal([
			{ no: 1, key: 2 },
			{ no: 2, key: 2 },
		]);
		const part = makePart([
			{ from: 1, mode: 'follow' },
			{ from: 2, mode: 'fixed', key: 5 },
		]);
		expect(effectiveJianpuKeyAt(part, globals, 1)).toBe(2);
		expect(effectiveJianpuKeyAt(part, globals, 2)).toBe(5);
	});

	it('小節不在全曲列表時視為全曲調號 0，與 resolveJianpuKey 的結果一致', () => {
		const part = makePart([{ from: 1, mode: 'follow' }]);
		expect(effectiveJianpuKeyAt(part, [], 9)).toBe(0);
		expect(effectiveJianpuKeyAt(part, [], 9)).toBe(resolveJianpuKey(part, 9, 0));
	});
});
