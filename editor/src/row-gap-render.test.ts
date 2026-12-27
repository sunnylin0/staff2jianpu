import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { buildExportPayload } from './score-export';
import type { JianpuProject } from './types';

/** 三小節、每小節一行（barsPerLine = 1），兩個分部，便於比較各行的 y 座標。 */
const ABC = 'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|G A B c|c B A G|]\n';

async function twoPartProject(grand = false): Promise<JianpuProject> {
	const project = await abcToProject(ABC);
	const second = structuredClone(project.parts[0]!);
	second.id = 'second';
	second.name = '乙';
	project.parts.push(second);
	if (grand) {
		project.parts[0]!.grandStaffId = 'g';
		project.parts[1]!.grandStaffId = 'g';
	}
	project.layout.barsPerLine = 1;
	project.layout.lineBreakMode = 'fixed';
	return project;
}

/** 取得 marker 之後第一個 y 座標（同一行內各元素的座標都會跟著行距一起移動）。 */
function yAfter(svg: string[], ...markers: string[]): number {
	const joined = svg.join('');
	let from = 0;
	for (const marker of markers) {
		const idx = joined.indexOf(marker, from);
		if (idx < 0) throw new Error(`找不到 ${marker}`);
		from = idx + marker.length;
	}
	const match = joined.slice(from).match(/ y="(-?[\d.]+)"/);
	return Number(match![1]);
}

describe('行距實際影響版面', () => {
	it('分譜：分部的組行距只移動該行以下（該分部）的版面', async () => {
		const project = await twoPartProject();
		const before = renderPartPagesSvg(project, 0);
		project.parts[0]!.partRowGaps = { 2: 12 };
		const after = renderPartPagesSvg(project, 0);
		expect(yAfter(after, 'data-first-measure="2"') - yAfter(before, 'data-first-measure="2"')).toBeCloseTo(
			12,
		);
		expect(yAfter(after, 'data-first-measure="1"')).toBeCloseTo(yAfter(before, 'data-first-measure="1"'));
	});

	it('分譜：另一個分部的行距不影響目前分部', async () => {
		const project = await twoPartProject();
		const before = renderPartPagesSvg(project, 0);
		project.parts[1]!.partRowGaps = { 2: 12 };
		const after = renderPartPagesSvg(project, 0);
		expect(yAfter(after, 'data-first-measure="2"')).toBeCloseTo(yAfter(before, 'data-first-measure="2"'));
	});

	it('總譜：組行距移動該組', async () => {
		const project = await twoPartProject();
		const before = renderScorePagesSvg(project);
		project.layout.scoreRowGaps = { 2: 12 };
		const after = renderScorePagesSvg(project);
		expect(yAfter(after, 'data-first-measure="2"') - yAfter(before, 'data-first-measure="2"')).toBeCloseTo(
			12,
		);
	});

	it('總譜：組內行距只移動組內第二行，第一行不動', async () => {
		const project = await twoPartProject();
		const before = renderScorePagesSvg(project);
		project.layout.scoreInnerRowGaps = { '2:1': 8 };
		const after = renderScorePagesSvg(project);
		expect(yAfter(after, 'data-first-measure="2"', 'data-part-idx="1"')).toBeGreaterThan(
			yAfter(before, 'data-first-measure="2"', 'data-part-idx="1"'),
		);
		expect(yAfter(after, 'data-first-measure="2"', 'data-part-idx="0"')).toBeCloseTo(
			yAfter(before, 'data-first-measure="2"', 'data-part-idx="0"'),
		);
	});

	it('分譜大譜表：組內行距只移動第二行', async () => {
		const project = await twoPartProject(true);
		const before = renderPartPagesSvg(project, 0);
		project.parts[1]!.partInnerRowGaps = { 2: 8 };
		const after = renderPartPagesSvg(project, 0);
		expect(
			yAfter(after, 'data-first-measure="2"', 'data-part-idx="1"') -
				yAfter(before, 'data-first-measure="2"', 'data-part-idx="1"'),
		).toBeCloseTo(8);
		expect(yAfter(after, 'data-first-measure="2"', 'data-part-idx="0"')).toBeCloseTo(
			yAfter(before, 'data-first-measure="2"', 'data-part-idx="0"'),
		);
	});
});

describe('行距驗證補充（票 01～03 未打勾項目）', () => {
	it('分譜行距：換行模式切換後仍保留，回到原模式時版面與原先相同', async () => {
		const project = await twoPartProject();
		project.parts[0]!.partRowGaps = { 2: 12 };
		const gapped = yAfter(renderPartPagesSvg(project, 0), 'data-first-measure="2"');
		project.layout.lineBreakMode = 'source';
		renderPartPagesSvg(project, 0);
		project.layout.lineBreakMode = 'fixed';
		expect(project.parts[0]!.partRowGaps).toEqual({ 2: 12 });
		expect(yAfter(renderPartPagesSvg(project, 0), 'data-first-measure="2"')).toBeCloseTo(gapped);
	});

	it('總譜大譜表：組內行距只移動第二行，與一般兩分部相同規則', async () => {
		const project = await twoPartProject(true);
		const before = renderScorePagesSvg(project);
		project.layout.scoreInnerRowGaps = { '2:1': 8 };
		const after = renderScorePagesSvg(project);
		expect(
			yAfter(after, 'data-first-measure="2"', 'data-part-idx="1"') -
				yAfter(before, 'data-first-measure="2"', 'data-part-idx="1"'),
		).toBeCloseTo(8);
		expect(yAfter(after, 'data-first-measure="2"', 'data-part-idx="0"')).toBeCloseTo(
			yAfter(before, 'data-first-measure="2"', 'data-part-idx="0"'),
		);
	});

	it('分譜匯出的 SVG 與螢幕使用的版面完全相同（含分譜行距）', async () => {
		const project = await twoPartProject();
		project.parts[0]!.partRowGaps = { 2: 12 };
		const screen = renderPartPagesSvg(project, 0);
		const payload = buildExportPayload(project, 0, {
			format: 'svg',
			dpi: 150,
			svgOutline: false,
			scope: 'current',
			embedProject: false,
		});
		expect(payload.items[0]!.svgs).toEqual(screen);
	});
});

describe('組內行距驗證補充', () => {
	it('總譜與分譜的組內行距換行模式切換後仍保留，且與分譜匯出一致', async () => {
		const project = await twoPartProject(true);
		project.layout.scoreInnerRowGaps = { '2:1': 8 };
		project.parts[1]!.partInnerRowGaps = { 2: 8 };
		const scoreGapped = renderScorePagesSvg(project);
		const partGapped = renderPartPagesSvg(project, 0);
		project.layout.lineBreakMode = 'source';
		renderScorePagesSvg(project);
		project.layout.lineBreakMode = 'fixed';
		expect(project.layout.scoreInnerRowGaps).toEqual({ '2:1': 8 });
		expect(project.parts[1]!.partInnerRowGaps).toEqual({ 2: 8 });
		expect(renderScorePagesSvg(project)).toEqual(scoreGapped);
		expect(renderPartPagesSvg(project, 0)).toEqual(partGapped);
		const payload = buildExportPayload(project, 0, {
			format: 'svg',
			dpi: 150,
			svgOutline: false,
			scope: 'current',
			embedProject: false,
		});
		expect(payload.items[0]!.svgs).toEqual(partGapped);
	});
});
