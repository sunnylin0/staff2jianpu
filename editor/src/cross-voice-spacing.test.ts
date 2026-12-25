import { beforeAll, describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { renderPartPagesSvg, renderScorePagesSvg, type CrowdedLine } from './jianpu';
import { loadStaffBuilder } from './staff-loader';
import type { JianpuProject, Notation } from './types';

/** 看得出先後所需的距離（預設字級）。 */
const VISIBLE_GAP = 2.5;
const EIGHTHS = 'CDEF GABc';
const TRIPLETS = '(3CDE (3FGA (3Bcd (3efg';
const MEASURES = 8;

/** 每小節一個聲部是八分音符、另一個是三連音，全部排在同一行。 */
async function crossRhythm(sameStaff: boolean): Promise<JianpuProject> {
	const line = (id: string, notes: string): string =>
		`[V:${id}] ${Array.from({ length: MEASURES }, () => notes).join(' | ')} |]\n`;
	const project = await abcToProject(
		`X:1\nT:t\n${sameStaff ? '%%score (1 2)\n' : ''}M:4/4\nL:1/8\nK:C\nV:1\nV:2\n${line('1', EIGHTHS)}${line('2', TRIPLETS)}`,
	);
	project.layout = { ...project.layout, lineBreakMode: 'fixed', barsPerLine: MEASURES };
	return project;
}

/** 第一小節各音的中心，依起拍排序：`[起拍（以 1/12 拍為單位）, x]`。 */
function onsets(svg: string): Array<[number, number]> {
	const out: Array<[number, number]> = [];
	const rows = [
		...svg.matchAll(
			/data-select-type="pitch" data-measure-no="1" data-voice-idx="(\d)" data-event-idx="(\d+)"[^>]*>(.*?)<\/g>/g,
		),
	];
	let seen = 0;
	for (const [, , idx, inner] of rows) {
		// 八分音符 8 個、三連音 12 個，依輸出順序先後出現
		const step = seen < 8 ? 6 : 4;
		seen += 1;
		const x = /<rect[^>]* x="([-\d.]+)"[^>]* width="([\d.]+)"/.exec(inner!);
		const text = /<text x="([-\d.]+)"/.exec(inner!);
		const center = text ? Number(text[1]) : Number(x![1]) + Number(x![2]) / 2;
		out.push([Number(idx) * step, center]);
	}
	expect(seen).toBe(20);
	return out.sort((a, b) => a[0] - b[0]);
}

const gaps = (points: Array<[number, number]>): number[] =>
	points.slice(1).flatMap(([onset, x], i) => (onset > points[i]![0] ? [x - points[i]![1]] : []));

describe('寬度很窄時不同時刻的音仍前後分開', () => {
	beforeAll(loadStaffBuilder);

	it.each<[string, Notation, Notation]>([
		['簡譜', 'jianpu', 'jianpu'],
		['五線譜', 'staff', 'staff'],
		['混排', 'staff', 'jianpu'],
	])('總譜：%s', async (_, upper, lower) => {
		const project = await crossRhythm(false);
		project.parts[0]!.notation = upper;
		project.parts[1]!.notation = lower;
		const crowded: CrowdedLine[] = [];
		const svg = renderScorePagesSvg(project, { onCrowdedLines: (lines) => crowded.push(...lines) }).join('');
		// 八小節擠在一行放不下，須提示；壓縮後順序仍正確
		expect(crowded).toHaveLength(1);
		expect(Math.min(...gaps(onsets(svg)))).toBeGreaterThan(0);

		project.layout.barsPerLine = 3;
		crowded.length = 0;
		const roomy = renderScorePagesSvg(project, { onCrowdedLines: (lines) => crowded.push(...lines) }).join(
			'',
		);
		expect(crowded).toEqual([]);
		expect(Math.min(...gaps(onsets(roomy)))).toBeGreaterThanOrEqual(VISIBLE_GAP - 0.2);
	});

	it('自動換行保留這段距離', async () => {
		const project = await crossRhythm(false);
		project.layout.lineBreakMode = 'auto';
		const crowded: CrowdedLine[] = [];
		const svg = renderScorePagesSvg(project, { onCrowdedLines: (lines) => crowded.push(...lines) }).join('');
		expect(crowded).toEqual([]);
		expect(Math.min(...gaps(onsets(svg)))).toBeGreaterThanOrEqual(VISIBLE_GAP - 0.2);
	});

	it.each<Notation>(['jianpu', 'staff'])('同分部兩個聲部（%s）', async (notation) => {
		const project = await crossRhythm(true);
		expect(project.parts).toHaveLength(1);
		project.parts[0]!.notation = notation;
		const svg = renderPartPagesSvg(project, 0).join('');
		expect(Math.min(...gaps(onsets(svg)))).toBeGreaterThan(0);
	});

	it('拖窄小節時停在保留距離的寬度', async () => {
		const project = await crossRhythm(false);
		project.layout.barsPerLine = 2;
		project.layout.scoreMeasureWidths = { 1: 0.01 };
		const svg = renderScorePagesSvg(project).join('');
		expect(Math.min(...gaps(onsets(svg)))).toBeGreaterThanOrEqual(VISIBLE_GAP - 0.2);
	});
});
