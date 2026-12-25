import { describe, expect, it } from 'vitest';
import { setPartNotationCommand } from './editor';
import { exportBundleWithMupdf } from './export-mupdf';
import { renderPartPagesSvg } from './jianpu';
import { buildJianpuProject, createNoteEvent, createPart, createRestEvent } from './project-builder';
import { buildExportPayload } from './score-export';
import { parseJianpuProjectJson } from './score-import';
import { getStaffBuilder, loadStaffBuilder } from './staff-loader';
import type { DurationValue, GlobalMeasure, JianpuProject, NoteEvent, PartMeasure } from './types';
import { createWorkspace } from './workspace';

type Step = NoteEvent['pitches'][number]['step'];

const note = (step: Step, octave: number, duration: DurationValue = '4', extra: Partial<NoteEvent> = {}) =>
	createNoteEvent({ type: 'note', pitches: [{ step, octave, alter: 0 }], duration, ...extra });

const globalMeasure = (no: number, extra: Partial<GlobalMeasure> = {}): GlobalMeasure => ({
	no,
	time: [4, 4],
	key: 0,
	tempo: null,
	barLeft: 'normal',
	barRight: 'normal',
	volta: null,
	section: null,
	...extra,
});

const measure = (no: number, voices: NoteEvent[][], extra: Partial<PartMeasure> = {}): PartMeasure => ({
	no,
	multiRest: null,
	voices: voices.map((events) => ({ events })),
	dynamics: [],
	texts: [],
	...extra,
});

function project(globalMeasures: GlobalMeasure[], measures: PartMeasure[]): JianpuProject {
	return buildJianpuProject({
		meta: { title: '五線譜測試', composer: '', source: '', sourceApp: '' },
		globalMeasures,
		parts: [createPart({ name: '二胡', measures })],
	});
}

const quarters = (octave: number): NoteEvent[] =>
	(['C', 'D', 'E', 'F'] as const).map((step) => note(step, octave));

async function renderStaff(proj: JianpuProject): Promise<string> {
	await loadStaffBuilder();
	setPartNotationCommand(proj, 0, { notation: 'staff' });
	return renderPartPagesSvg(proj, 0).join('');
}

/** 依繪製順序取出第一行音符頭的起點，並換算成頁面座標。 */
function noteheadXs(svg: string): number[] {
	const [, left, scale] =
		/class="staff-line" transform="translate\(([\d.]+) [\d.-]+\) scale\(([\d.]+)\)"/.exec(svg)!;
	return [...svg.matchAll(/<path\b[^>]*>/g)]
		.map((m) => m[0])
		.filter((tag) => tag.includes('class="abcjs-notehead'))
		.map((tag) => Number(left) + Number(/ d="M\s*(-?[\d.]+)/.exec(tag)![1]) * Number(scale));
}

describe('五線譜分譜', () => {
	it('純簡譜不需要載入五線譜模組；未載入就繪製五線譜會報錯', () => {
		const proj = project([globalMeasure(1)], [measure(1, [quarters(4)])]);
		renderPartPagesSvg(proj, 0);
		expect(getStaffBuilder()).toBeNull();
		setPartNotationCommand(proj, 0, { notation: 'staff' });
		expect(() => renderPartPagesSvg(proj, 0)).toThrow(/尚未載入/);
	});

	it('同一起拍的音符跨聲部上下對齊，含三連音與長音', async () => {
		const triplet = { actual: 3, normal: 2, id: 't1' };
		const upper = [
			...(['G', 'A', 'B'] as const).map((step) => note(step, 4, '8', { tuplet: triplet })),
			note('C', 5),
			note('D', 5),
			note('E', 5),
		];
		const lower = quarters(3);
		const svg = await renderStaff(project([globalMeasure(1)], [measure(1, [upper, lower])]));
		const xs = noteheadXs(svg);
		expect(xs).toHaveLength(10);
		const top = xs.slice(0, 6);
		const bottom = xs.slice(6);
		[0, 3, 4, 5].forEach((idx, beat) => expect(Math.abs(top[idx]! - bottom[beat]!)).toBeLessThanOrEqual(0.1));
		expect(svg).toContain('>3</tspan>');
		expect(svg).not.toMatch(/NaN|undefined|Infinity/);
	});

	it('依分組規則連符槓，小節線、反覆記號與數小節休止都有繪製', async () => {
		const eighths = Array.from({ length: 8 }, () => note('G', 4, '8'));
		eighths[1]!.beam = 'break';
		const svg = await renderStaff(
			project(
				[
					globalMeasure(1, { barLeft: 'repeatStart' }),
					globalMeasure(2, { barRight: 'repeatEnd' }),
					...[3, 4].map((no) => globalMeasure(no)),
				],
				[measure(1, [eighths]), measure(2, [[createRestEvent('1')]]), measure(3, [[]], { multiRest: 2 })],
			),
		);
		expect(svg.match(/abcjs-beam-elem/g)).toHaveLength(3);
		expect(svg.match(/<circle/g)).toHaveLength(4);
		expect(svg).toContain('>2</text>');
		expect(svg.match(/class="measure-group" data-measure-no/g)).toHaveLength(3);
	});

	it('行中轉調與換拍號有足夠空間，不與音符重疊', async () => {
		const svg = await renderStaff(
			project(
				[globalMeasure(1), globalMeasure(2, { key: 4, time: [3, 4] })],
				[measure(1, [quarters(4)]), measure(2, [quarters(4).slice(0, 3)])],
			),
		);
		const second = /data-measure-no="2"><rect x="([\d.]+)"[^>]*data-at0-x="([\d.]+)"/.exec(svg)!;
		expect(Number(second[2]) - Number(second[1])).toBeGreaterThan(45);
	});

	it('可由 MuPDF 輸出 PDF、PNG 與 SVG', async () => {
		const proj = project([globalMeasure(1)], [measure(1, [quarters(4)])]);
		await renderStaff(proj);
		for (const format of ['pdf', 'png', 'svg'] as const) {
			const payload = buildExportPayload(proj, 0, {
				format,
				dpi: 150,
				svgOutline: false,
				scope: 'current',
				includeStaff: false,
			});
			expect(payload.items[0]!.svgs.join('')).toBe(renderPartPagesSvg(proj, 0).join(''));
			expect(exportBundleWithMupdf(payload).data.length).toBeGreaterThan(500);
		}
	});
});

describe('記譜方式與譜號設定', () => {
	it('自動只判斷一次並保存，之後改音符不跳換', () => {
		const proj = project([globalMeasure(1)], [measure(1, [quarters(2)])]);
		const part = proj.parts[0]!;
		expect(setPartNotationCommand(proj, 0, { notation: 'staff' })).toBe(true);
		expect(part).toMatchObject({ notation: 'staff', clef: 'bass' });
		part.measures[0]!.voices[0]!.events = quarters(6);
		setPartNotationCommand(proj, 0, { notation: 'jianpu' });
		setPartNotationCommand(proj, 0, { notation: 'staff' });
		expect(part.clef).toBe('bass');
		setPartNotationCommand(proj, 0, { clef: 'auto' });
		expect(part.clef).toBe('treble');
		expect(setPartNotationCommand(proj, 0, { clef: 'treble' })).toBe(false);
	});

	it('存檔重開後保留設定；舊檔沒有欄位也能開啟，無效值會移除', () => {
		const proj = project([globalMeasure(1)], [measure(1, [quarters(4)])]);
		expect(parseJianpuProjectJson(JSON.stringify(proj)).parts[0]).not.toHaveProperty('notation');
		setPartNotationCommand(proj, 0, { notation: 'staff', clef: 'alto' });
		const reopened = parseJianpuProjectJson(JSON.stringify(proj));
		expect(reopened.version).toBe(1);
		expect(reopened.parts[0]).toMatchObject({ notation: 'staff', clef: 'alto' });
		const invalid = JSON.stringify(proj).replace('"staff"', '"tab"').replace('"alto"', '"tenor"');
		const cleaned = parseJianpuProjectJson(invalid).parts[0]!;
		expect(cleaned.notation).toBeUndefined();
		expect(cleaned.clef).toBeUndefined();
	});

	it('復原與重做還原記譜方式與譜號，畫面同步更新', async () => {
		await loadStaffBuilder();
		const workspace = createWorkspace({});
		workspace.loadProject(project([globalMeasure(1)], [measure(1, [quarters(4)])]));
		const jianpuSvg = workspace.getSnapshot().pagesSvg.join('');
		workspace.mutate((proj) => setPartNotationCommand(proj, 0, { notation: 'staff', clef: 'alto' }));
		const staffSvg = workspace.getSnapshot().pagesSvg.join('');
		expect(staffSvg).toContain('class="staff-line"');
		workspace.undo();
		expect(workspace.getSnapshot().project!.parts[0]!.notation).toBeUndefined();
		expect(workspace.getSnapshot().pagesSvg.join('')).toBe(jianpuSvg);
		workspace.redo();
		expect(workspace.getSnapshot().project!.parts[0]).toMatchObject({ notation: 'staff', clef: 'alto' });
		expect(workspace.getSnapshot().pagesSvg.join('')).toBe(staffSvg);
	});
});
