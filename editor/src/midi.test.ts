import { describe, expect, it } from 'vitest';
import { midiBytesToProject, projectToMidiBytes } from './midi';
import type { GlobalMeasure, JianpuProject, NoteEvent, PartMeasure } from './types';

interface NodeFsSubset {
	existsSync(path: string | URL): boolean;
	readFileSync(path: string | URL): Uint8Array;
}

async function getNodeFs(): Promise<NodeFsSubset> {
	// @ts-expect-error Vitest 在 Node 環境讀取 musicnote/ 測試譜，專案未依賴 @types/node
	return (await import('node:fs')) as NodeFsSubset;
}

function evNote(
	step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B',
	octave: number,
	alter: number,
	duration: NoteEvent['duration'],
	extra: Partial<NoteEvent> = {},
): NoteEvent {
	return {
		type: 'note',
		pitches: [{ step, octave, alter }],
		duration,
		dots: 0,
		tuplet: null,
		grace: false,
		tieStart: false,
		slurStart: [],
		slurEnd: [],
		articulations: [],
		tremolo: 0,
		techniques: [],
		lyrics: [],
		...extra,
	};
}

function makeMidiTestProject(): JianpuProject {
	const gms: GlobalMeasure[] = [
		{
			no: 1,
			time: [4, 4],
			key: 2,
			tempo: { beat: '4', bpm: 108 },
			barLeft: 'normal',
			barRight: 'normal',
			volta: null,
			section: null,
		},
		{
			no: 2,
			time: [3, 4],
			key: 2,
			tempo: null,
			barLeft: 'normal',
			barRight: 'final',
			volta: null,
			section: null,
		},
	];
	const p1Measures: PartMeasure[] = [
		{
			no: 1,
			multiRest: null,
			voices: [
				{
					events: [evNote('D', 4, 0, '4'), evNote('E', 4, 0, '4'), evNote('F', 4, 1, '2')],
				},
			],
			dynamics: [],
			texts: [],
		},
		{
			no: 2,
			multiRest: null,
			voices: [
				{
					events: [evNote('A', 4, 0, '4'), evNote('F', 4, 1, '4'), evNote('D', 4, 0, '4')],
				},
			],
			dynamics: [],
			texts: [],
		},
	];
	return {
		format: 'jianpu-project',
		version: 1,
		meta: { title: 'MIDI測試', composer: '', source: 'midi.test', sourceApp: 'test' },
		global: { measures: gms },
		parts: [
			{
				id: 'lead',
				name: '主奏',
				octaveBase: 'C4',
				octaveShift: 1, // 不應影響匯出的 MIDI 原譜音高
				jianpuKey: [{ from: 1, mode: 'fixed', key: 0 }],
				measures: p1Measures,
			},
		],
		texts: [],
		styles: {},
		layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
	};
}

describe('Ticket 08 — MIDI 雙向匯出與匯入 (Seam 3)', () => {
	it('projectToMidiBytes 匯出含調號、拍號與速度的 SMF，且能透過 midiBytesToProject 原譜音高 Round-trip', () => {
		const proj = makeMidiTestProject();
		const midiBytes = projectToMidiBytes(proj);
		expect(String.fromCharCode(...midiBytes.subarray(0, 4))).toBe('MThd');

		const res = midiBytesToProject(midiBytes, { quantize: '16' }, 'roundtrip.mid');
		expect(res.hasExplicitKey).toBe(true);
		expect(res.inferredKey).toBe(2);
		expect(res.project.global.measures).toHaveLength(2);
		expect(res.project.global.measures[0]!.key).toBe(2);
		expect(res.project.global.measures[0]!.time).toEqual([4, 4]);
		expect(res.project.global.measures[0]!.tempo?.bpm).toBe(108);
		expect(res.project.global.measures[1]!.time).toEqual([3, 4]);
		expect(res.project.parts[0]!.name).toBe('主奏');
		expect(res.project.parts[0]!.measures[0]!.voices[0]!.events.map((e) => e.pitches[0])).toEqual([
			{ step: 'D', octave: 4, alter: 0 },
			{ step: 'E', octave: 4, alter: 0 },
			{ step: 'F', octave: 4, alter: 1 },
		]);
	});

	it('支援 8 / 16 / 8t（三連音）量化網格選擇，且不遺漏先頭非三連音拍', () => {
		const proj = makeMidiTestProject();
		proj.global.measures = [proj.global.measures[0]!];
		proj.parts[0]!.measures = [
			{
				no: 1,
				multiRest: null,
				voices: [
					{
						events: [
							evNote('A', 4, 0, '4'),
							evNote('C', 4, 0, '8', { tuplet: { id: 't1', actual: 3, normal: 2 } }),
							evNote('D', 4, 0, '8', { tuplet: { id: 't1', actual: 3, normal: 2 } }),
							evNote('E', 4, 0, '8', { tuplet: { id: 't1', actual: 3, normal: 2 } }),
							evNote('G', 4, 0, '2'),
						],
					},
				],
				dynamics: [],
				texts: [],
			},
		];
		const bytes = projectToMidiBytes(proj);
		const res = midiBytesToProject(bytes, { quantize: '8t' }, 'triplet.mid');
		const m1Events = res.project.parts[0]!.measures[0]!.voices[0]!.events;
		expect(m1Events[0]!.pitches[0]?.step).toBe('A');
		expect(m1Events[0]!.duration).toBe('4');
		expect(m1Events.slice(1, 4).every((e) => e.tuplet?.actual === 3 && e.tuplet?.normal === 2)).toBe(true);
		expect(m1Events.slice(1, 4).map((e) => e.pitches[0]?.step)).toEqual(['C', 'D', 'E']);
	});

	it('解析真實《小星星.mid》：偵測無調號 meta event、推測調號、支援 keyOverride，並為空軌道名稱補預設名', async () => {
		const fs = await getNodeFs();
		const midUrl = new URL('../../musicnote/小星星/小星星.mid', import.meta.url);
		if (!fs.existsSync(midUrl)) return;
		const bytes = new Uint8Array(fs.readFileSync(midUrl));

		const inferred = midiBytesToProject(bytes, { quantize: '16' }, '小星星.mid');
		expect(inferred.hasExplicitKey).toBe(false);
		expect(inferred.inferredKey).toBeGreaterThanOrEqual(-7);
		expect(inferred.inferredKey).toBeLessThanOrEqual(7);
		expect(inferred.project.global.measures[0]!.tempo?.bpm).toBe(200);
		expect(inferred.project.parts).toHaveLength(2);
		expect(inferred.project.parts.every((p) => p.name.trim().length > 0)).toBe(true);
		// 第 13 小節起切為 2/4 拍
		expect(inferred.project.global.measures[0]!.time).toEqual([4, 4]);
		expect(inferred.project.global.measures.some((m) => m.time[0] === 2 && m.time[1] === 4)).toBe(true);

		const overridden = midiBytesToProject(bytes, { quantize: '16', keyOverride: 0 }, '小星星.mid');
		expect(overridden.project.global.measures[0]!.key).toBe(0);
	});
});

describe('MIDI 匯出的和弦與連結線', () => {
	/** 依序列出發音與放開事件，格式為 `刻度 音高 +/-`。 */
	function noteEvents(bytes: Uint8Array): string[] {
		const out: string[] = [];
		// 略過檔頭與速度軌，取第一個分部的音軌
		let at = 14;
		const length = (i: number): number =>
			(bytes[i + 4]! << 24) | (bytes[i + 5]! << 16) | (bytes[i + 6]! << 8) | bytes[i + 7]!;
		at += 8 + length(at);
		const end = at + 8 + length(at);
		at += 8;
		let tick = 0;
		const vlq = (): number => {
			let value = 0;
			let byte: number;
			do {
				byte = bytes[at]!;
				at += 1;
				value = (value << 7) | (byte & 0x7f);
			} while (byte & 0x80);
			return value;
		};
		while (at < end) {
			tick += vlq();
			const status = bytes[at]!;
			at += 1;
			if (status === 0xff) {
				at += 1;
				const size = vlq();
				at += size;
				continue;
			}
			out.push(
				`${tick / ((bytes[12]! << 8) | bytes[13]!)} ${bytes[at]!} ${(status & 0xf0) === 0x90 ? '+' : '-'}`,
			);
			at += 2;
		}
		return out;
	}
	function exportEvents(first: NoteEvent[], second: NoteEvent[] = []): string[] {
		const project = makeMidiTestProject();
		const measures = [first, second].map((events, i): PartMeasure => ({
			no: i + 1,
			multiRest: null,
			voices: [{ events }],
			dynamics: [],
			texts: [],
		}));
		project.parts = [{ ...project.parts[0]!, measures }];
		return noteEvents(projectToMidiBytes(project));
	}
	const chord = (duration: NoteEvent['duration'], extra: Partial<NoteEvent> = {}): NoteEvent =>
		evNote('C', 4, 0, duration, {
			type: 'chord',
			pitches: [
				{ step: 'C', octave: 4, alter: 0 },
				{ step: 'E', octave: 4, alter: 0 },
			],
			...extra,
		});

	it('和弦的每個音都匯出', () => {
		expect(exportEvents([chord('2')])).toEqual(['0 60 +', '0 64 +', '2 60 -', '2 64 -']);
	});

	it('連結線跨小節、連續多個音都合成一個長音', () => {
		const tied = { tieStart: true };
		expect(
			exportEvents([evNote('C', 4, 0, '2', tied), evNote('C', 4, 0, '2', tied)], [evNote('C', 4, 0, '4')]),
		).toEqual(['0 60 +', '5 60 -']);
	});

	it('和弦中只有相同音高的音延續，其他音重新發音', () => {
		expect(exportEvents([chord('2', { tieStart: true }), evNote('E', 4, 0, '2')])).toEqual([
			'0 60 +',
			'0 64 +',
			'2 60 -',
			'4 64 -',
		]);
	});

	it('沒有連結線的重複音，先放開再發音', () => {
		expect(exportEvents([evNote('C', 4, 0, '2'), evNote('C', 4, 0, '2')])).toEqual([
			'0 60 +',
			'2 60 -',
			'2 60 +',
			'4 60 -',
		]);
	});
});
