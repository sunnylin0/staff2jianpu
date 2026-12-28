import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { renderPartPagesSvg } from './jianpu';
import { moveMarkCommand } from './editor';
import { setKeyLabelCommand, transposePartSegmentCommand } from './key-commands';
import type { CanonicalPitch, JianpuProject } from './types';

/** 原譜：D E F# G（1=D 記寫）。 */
const ABC = 'X:1\nT:t\nM:4/4\nL:1/4\nK:D\nV:1 name="甲"\nD E ^F G|]\n';

function firstMeasurePitches(project: JianpuProject): CanonicalPitch[] {
	return project.parts[0]!.measures[0]!.voices[0]!.events.map((e) => e.pitches[0]!);
}

/** 第 1 小節起為 1=G、第 2 小節起跟隨原譜的專案，用來測試 1= 標籤。 */
async function projectWithKeySegment(): Promise<JianpuProject> {
	const project = await abcToProject('X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|G A B c|]\n');
	project.layout.barsPerLine = 3;
	project.layout.lineBreakMode = 'fixed';
	project.parts[0]!.jianpuKey = [
		{ from: 1, mode: 'fixed', key: 1 },
		{ from: 2, mode: 'follow' },
	];
	return project;
}

describe('升降音連續命令（票 04）', () => {
	it('先升半音再降全音，音高與只降半音一次相同（累積）', async () => {
		const stepped = await abcToProject(ABC);
		expect(transposePartSegmentCommand(stepped, 0, 1, 1)).toBe(true);
		expect(transposePartSegmentCommand(stepped, 0, 1, -2)).toBe(true);

		const once = await abcToProject(ABC);
		expect(transposePartSegmentCommand(once, 0, 1, -1)).toBe(true);

		expect(firstMeasurePitches(stepped)).toEqual(firstMeasurePitches(once));
	});

	it('升降命令不改變 1=', async () => {
		const project = await projectWithKeySegment();
		const before = JSON.stringify(project.parts[0]!.jianpuKey);
		expect(transposePartSegmentCommand(project, 0, 1, 2)).toBe(true);
		expect(JSON.stringify(project.parts[0]!.jianpuKey)).toBe(before);
	});
});

describe('改 1= 後簡譜讀法（票 02）', () => {
	it('改 1=G 後，原譜 D E F# G 的簡譜數字為 5 6 7 1', async () => {
		const project = await abcToProject('X:1\nT:t\nM:4/4\nL:1/4\nK:D\nV:1 name="甲"\nD E ^F G|]\n');
		expect(setKeyLabelCommand(project, 0, 1, 1)).toBe(true);
		const svg = renderPartPagesSvg(project, 0).join('');
		const digits = [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)]
			.map((m) => m[1])
			.filter((t) => /^[1-7]$/.test(t!));
		expect(digits.slice(0, 4)).toEqual(['5', '6', '7', '1']);
	});
});

describe('1= 標籤回到預設位置（票 05）', () => {
	it('以零位移呼叫 moveMarkCommand 會移除偏移，標籤回到預設位置', async () => {
		const plain = await projectWithKeySegment();
		const moved = await projectWithKeySegment();
		const sel = { kind: 'key' as const, partIdx: 0, measureNo: 1 };

		expect(moveMarkCommand(moved, sel, { dx: 20, dy: -10 })).toBe(true);
		expect(moved.parts[0]!.jianpuKey[0]!.offset).toEqual({ dx: 20, dy: -10 });

		expect(moveMarkCommand(moved, sel, { dx: 0, dy: 0 })).toBe(true);
		expect(moved.parts[0]!.jianpuKey[0]!.offset).toBeUndefined();

		const a = renderPartPagesSvg(plain, 0).join('');
		const b = renderPartPagesSvg(moved, 0).join('');
		expect(b).toBe(a);
	});
});
