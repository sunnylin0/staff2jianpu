import { describe, expect, it } from 'vitest';
import { eventQuarterBeats } from './theory';
import { musicXmlBytesToProject } from './musicxml';
import type { NoteEvent } from './types';

const note = (pitch: string, beats: number, staff: number, extra = '', voice = 1): string =>
	`<note><pitch><step>${pitch[0]}</step><octave>${pitch[1]}</octave></pitch><duration>${beats * 12}</duration><voice>${voice}</voice>${extra}<staff>${staff}</staff></note>`;
const move = (tag: 'forward' | 'backup', beats: number): string =>
	`<${tag}><duration>${beats * 12}</duration></${tag}>`;

/** 匯入一小節 4/4 的樂譜，傳回各分部各聲部的 `[音名或 0, 起拍, 拍數]`。 */
function onsets(body: string, staves = 2): Array<Array<Array<[string, number, number]>>> {
	const xml = `<score-partwise><part-list><score-part id="P1"><part-name>鋼琴</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>12</divisions><time><beats>4</beats><beat-type>4</beat-type></time><staves>${staves}</staves></attributes>${body}</measure></part></score-partwise>`;
	const project = musicXmlBytesToProject(new TextEncoder().encode(xml));
	const nameOf = (ev: NoteEvent): string =>
		ev.type === 'rest' ? '0' : ev.pitches.map((p) => `${p.step}${p.octave}`).join('+');
	return project.parts.map((part) =>
		part.measures[0]!.voices.map(({ events }) => {
			let at = 0;
			return events.map((ev) => {
				const beats = eventQuarterBeats(ev);
				const row: [string, number, number] = [
					nameOf(ev),
					Math.round(at * 100) / 100,
					Math.round(beats * 100) / 100,
				];
				at += beats;
				return row;
			});
		}),
	);
}

describe('MusicXML 空出的拍子', () => {
	it('以 <forward> 跳過的拍子補成休止，後面的音留在原本的拍點', () => {
		const body = note('C5', 4, 1) + move('backup', 4) + move('forward', 2) + note('C3', 2, 2, '', 2);
		expect(onsets(body)).toEqual([
			[[['C5', 0, 4]]],
			[
				[
					['0', 0, 2],
					['C3', 2, 2],
				],
			],
		]);
	});

	it('聲部換到另一行譜表時，兩行都補上空拍', () => {
		const body = note('C5', 1, 1) + note('C3', 2, 2) + note('D5', 1, 1);
		expect(onsets(body)).toEqual([
			[
				[
					['C5', 0, 1],
					['0', 1, 2],
					['D5', 3, 1],
				],
			],
			[
				[
					['0', 0, 1],
					['C3', 1, 2],
					['0', 3, 1],
				],
			],
		]);
	});

	it('整小節都換到另一行時，空下的譜表補滿休止', () => {
		expect(onsets(note('C3', 4, 2))).toEqual([[[['0', 0, 4]]], [[['C3', 0, 4]]]]);
	});

	it('倚音留在主音前面，和弦不重複計算', () => {
		const grace = '<note><grace/><pitch><step>B</step><octave>4</octave></pitch><staff>1</staff></note>';
		const chord = note('E5', 2, 1).replace('<note>', '<note><chord/>');
		expect(onsets(move('forward', 2) + grace + note('C5', 2, 1) + chord, 1)).toEqual([
			[
				[
					['0', 0, 2],
					['B4', 2, 0],
					['C5+E5', 2, 2],
				],
			],
		]);
	});

	it('連音中間空出的拍子仍屬於同一組連音', () => {
		const triplet =
			'<type>eighth</type><time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>';
		const body = note('C5', 1 / 3, 1, triplet) + move('forward', 1 / 3) + note('E5', 1 / 3, 1, triplet);
		expect(onsets(body + note('F5', 3, 1), 1)).toEqual([
			[
				[
					['C5', 0, 0.33],
					['0', 0.33, 0.33],
					['E5', 0.67, 0.33],
					['F5', 1, 3],
				],
			],
		]);
	});

	it('小節結尾以 <forward> 空出的拍子也補成休止', () => {
		const half = (pitch: string, staff: number): string => note(pitch, 2, staff) + move('forward', 2);
		expect(onsets(half('C5', 1) + move('backup', 4) + half('C3', 2))).toEqual(
			['C5', 'C3'].map((pitch) => [
				[
					[pitch, 0, 2],
					['0', 2, 2],
				],
			]),
		);
		expect(onsets(move('forward', 4), 1)).toEqual([[[['0', 0, 4]]]]);
	});

	it('不足拍的弱起小節不補休止', () => {
		expect(onsets(note('G4', 1, 1), 1)).toEqual([[[['G4', 0, 1]]]]);
	});
});
