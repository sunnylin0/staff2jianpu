import { describe, expect, it } from 'vitest';
import { validatePartBeats } from './editor';
import { SAMPLE_SCORES } from './samples';
import { importScoreBytes } from './score-import';
import type { JianpuProject } from './types';

async function loadSample(file: string): Promise<JianpuProject> {
	// @ts-expect-error Vitest 在 Node 環境執行並解析 node:fs，前端專案本身未依賴 @types/node
	const fs = (await import('node:fs')) as { readFileSync(path: URL): Uint8Array };
	const bytes = fs.readFileSync(new URL(`../public/samples/${file}`, import.meta.url));
	const parsed = await importScoreBytes(file, new Uint8Array(bytes));
	return parsed!.project;
}

const beatIssues = (project: JianpuProject) =>
	project.parts.flatMap((part) => validatePartBeats(project.global.measures, part));

describe('內建範例', () => {
	it('每一份都能匯入', async () => {
		for (const { label, file } of SAMPLE_SCORES) {
			const project = await loadSample(file);
			expect(project.meta.title.startsWith(label), file).toBe(true);
			expect(project.parts.length, file).toBeGreaterThan(0);
		}
	});

	it('測試範例拍數正確，並涵蓋連音、和弦名稱、轉調與多分部', async () => {
		const marks = await loadSample('test-1.abc');
		expect(beatIssues(marks)).toEqual([]);
		const events = marks.parts[0]!.measures.flatMap((m) => m.voices[0]!.events);
		const tuplets = new Set(
			events.filter((e) => e.tuplet).map((e) => `${e.tuplet!.actual}:${e.tuplet!.normal}`),
		);
		expect(tuplets).toEqual(new Set(['3:2', '5:4', '6:4']));
		expect(events.some((e) => e.chordName)).toBe(true);

		const ensemble = await loadSample('test-2.abc');
		expect(beatIssues(ensemble)).toEqual([]);
		expect(ensemble.parts.map((p) => p.name)).toEqual(['笛子', '二胡', '琵琶', '大提琴']);
		expect(new Set(ensemble.global.measures.map((m) => m.key))).toEqual(new Set([0, 1]));
		// 轉調前是 C 調，各分部的 F 都不應升高
		for (const part of ensemble.parts) {
			const fs = part.measures
				.slice(0, 8)
				.flatMap((m) => m.voices.flatMap((v) => v.events.flatMap((e) => e.pitches)))
				.filter((p) => p.step === 'F');
			expect(
				fs.every((p) => p.alter === 0),
				part.name,
			).toBe(true);
		}
	});

	it('數小節休止、和弦與連結線的範例保留原內容', async () => {
		const rests = await loadSample('test-3.abc');
		expect(rests.global.measures).toHaveLength(6);
		expect(rests.parts.map((p) => p.name)).toEqual(['笛子', '二胡']);
		expect(rests.parts[0]!.measures.find((m) => m.multiRest)).toMatchObject({ no: 2, multiRest: 3 });

		const chords = await loadSample('test-4.abc');
		expect(chords.global.measures).toHaveLength(4);
		expect(beatIssues(chords)).toEqual([]);
		const events = chords.parts[0]!.measures.flatMap((m) => m.voices[0]!.events);
		expect(events.map((e) => e.pitches.length)).toEqual([3, 1, 1, 1, 3, 3, 3, 3]);
		expect(events.map((e) => e.tieStart)).toEqual([false, false, true, false, false, true, false, false]);
	});
});

describe('ABC 換行處的變更', () => {
	it('行首的調號與拍號變更會套用到該小節與音高', async () => {
		const abc = 'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nF4 | F4 |\nK:G\nM:3/4\nF3 | F3 |\nF3 |]';
		const { project } = (await importScoreBytes('t.abc', new TextEncoder().encode(abc)))!;
		expect(project.global.measures.map((m) => [m.key, m.time[0]])).toEqual([
			[0, 4],
			[0, 4],
			[1, 3],
			[1, 3],
			[1, 3],
		]);
		const alters = project.parts[0]!.measures.map((m) => m.voices[0]!.events[0]!.pitches[0]!.alter);
		expect(alters).toEqual([0, 0, 1, 1, 1]);
	});
});
