import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { renderPartPagesSvg } from './jianpu';
import { createWorkspace } from './workspace';
import type { JianpuProject } from './types';

const ABC = 'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|G A B c|c B A G|]\n';

/** 第 2 小節起為 1=G 的段落，標籤可被點選與拖動。 */
async function projectWithKeySegment(): Promise<JianpuProject> {
	const project = await abcToProject(ABC);
	project.layout.barsPerLine = 3;
	project.layout.lineBreakMode = 'fixed';
	project.parts[0]!.jianpuKey = [
		{ from: 1, mode: 'follow' },
		{ from: 2, mode: 'fixed', key: 1 },
	];
	return project;
}

/** 讀出 `1 = G` 標籤的 x、y 座標（SVG 中的 text 元素）。 */
function keyLabelXY(svg: string[]): { x: number; y: number } {
	const match = svg.join('').match(/<text x="(-?[\d.]+)" y="(-?[\d.]+)"[^>]*>1 = G<\/text>/);
	if (!match) throw new Error('找不到調性標籤');
	return { x: Number(match[1]), y: Number(match[2]) };
}

describe('1= 標籤拖動（票 05，S4）', () => {
	it('拖動 1= 標籤只改變位置偏移，調性與音高不變', async () => {
		const project = await projectWithKeySegment();
		const pitchesBefore = JSON.stringify(project.parts[0]!.measures.map((m) => m.voices));
		const ws = createWorkspace();
		ws.loadProject(project);
		const target = { kind: 'mark' as const, sel: { kind: 'key' as const, partIdx: 0, measureNo: 2 } };
		expect(ws.beginDrag({ target, startClientX: 100, startClientY: 100, scaleX: 1, scaleY: 1 })).toBe(true);
		ws.moveDrag(120, 90);
		ws.endDrag(120, 90);
		const after = ws.getSnapshot().project!;
		const seg = after.parts[0]!.jianpuKey.find((s) => s.from === 2)!;
		expect(seg.offset).toEqual({ dx: 20, dy: -10 });
		expect(seg.mode).toBe('fixed');
		expect(seg.key).toBe(1);
		expect(JSON.stringify(after.parts[0]!.measures.map((m) => m.voices))).toBe(pitchesBefore);
	});

	it('有偏移的 1= 標籤在版面上移動，位置相對預設位置', async () => {
		const plain = await projectWithKeySegment();
		const moved = await projectWithKeySegment();
		moved.parts[0]!.jianpuKey[1]!.offset = { dx: 20, dy: -10 };
		const a = keyLabelXY(renderPartPagesSvg(plain, 0));
		const b = keyLabelXY(renderPartPagesSvg(moved, 0));
		expect(b.x - a.x).toBeCloseTo(20);
		expect(b.y - a.y).toBeCloseTo(-10);
	});
});

describe('頁首的 1= 可點選（第一段）', () => {
	it('頁首的 1=C 是第一小節的調性選取，可打開調性清單', async () => {
		const project = await abcToProject(ABC);
		project.layout.barsPerLine = 3;
		project.layout.lineBreakMode = 'fixed';
		project.parts[0]!.jianpuKey = [{ from: 1, mode: 'follow' }];
		const svg = renderPartPagesSvg(project, 0).join('');
		expect(svg).toMatch(
			/class="selectable[^"]*" data-part-idx="0" data-select-type="key" data-measure-no="1"[^>]*><rect[^>]*\/><text[^>]*>1 = C/,
		);
	});
});
