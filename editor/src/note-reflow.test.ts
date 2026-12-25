import { describe, expect, it } from 'vitest';
import { projectToFullAbc } from './abc';
import { validatePartBeats } from './editor';
import { copyMeasures, pasteMeasuresCommand } from './measure-clipboard';
import { projectToMusicXml } from './musicxml';
import { reflowClip } from './note-reflow';
import { buildJianpuProject, createNoteEvent, createPart, createRestEvent } from './project-builder';
import { eventQuarterBeats } from './theory';
import type { DurationValue, JianpuProject, NoteEvent, PartMeasure, PitchStep } from './types';
import { createWorkspace } from './workspace';

type Time = [number, number];

/** `C4.` 為附點四分音符 C，`r2` 為二分休止；空白隔開。 */
function parse(text: string): NoteEvent[] {
	return text
		.split(' ')
		.filter(Boolean)
		.map((token) => {
			const [, name, duration, dots] = /^([A-Gr])(\d+)(\.*)$/.exec(token)!;
			if (name === 'r') return createRestEvent(duration as DurationValue, dots!.length);
			return createNoteEvent({
				type: 'note',
				pitches: [{ step: name as PitchStep, octave: 4, alter: 0 }],
				duration: duration as DurationValue,
				dots: dots!.length,
			});
		});
}

/** 顯示為 `C4.~`，`~` 表示連結到下一個音。 */
const show = (events: readonly NoteEvent[]): string =>
	events
		.map(
			(ev) =>
				`${ev.type === 'rest' ? 'r' : ev.pitches[0]!.step}${ev.duration}${'.'.repeat(ev.dots)}${ev.tieStart ? '~' : ''}`,
		)
		.join(' ');

/** `times` 為各小節拍號；`parts` 為每個分部、每小節、每個聲部的音符。 */
function makeProject(times: Time[], parts: string[][][]): JianpuProject {
	return buildJianpuProject({
		meta: { title: '以音符貼上', composer: '', source: '', sourceApp: '' },
		globalMeasures: times.map((time, i) => ({
			no: i + 1,
			time,
			key: 0,
			tempo: null,
			barLeft: 'normal',
			barRight: i === times.length - 1 ? 'final' : 'normal',
			volta: null,
			section: null,
		})),
		parts: parts.map((measures, p) =>
			createPart({
				id: `p${p}`,
				name: `分部${p}`,
				measures: times.map((_, i): PartMeasure => ({
					no: i + 1,
					multiRest: null,
					voices: (measures[i] ?? ['']).map((text) => ({ events: parse(text) })),
					dynamics: [],
					texts: [],
				})),
			}),
		),
	});
}

const repeat = (time: Time, count: number): Time[] => Array.from({ length: count }, () => [...time]);
const measureText = (project: JianpuProject, no: number, partIdx = 0): string =>
	project.parts[partIdx]!.measures[no - 1]!.voices.map((v) => show(v.events)).join(' | ');
const beatErrors = (project: JianpuProject, fromNo: number): string[] =>
	project.parts.flatMap((part, i) =>
		validatePartBeats(project.global.measures, part)
			.filter(({ measureNo }) => measureNo >= fromNo)
			.map(({ measureNo, diffBeats }) => `${i}:${measureNo}:${diffBeats}`),
	);

/** 複製第 1 到 `count` 小節，以音符貼到第 `toNo` 小節。 */
function paste(project: JianpuProject, count: number, toNo: number): JianpuProject {
	const partIdxs = project.parts.map((_, i) => i);
	const clip = copyMeasures(project, { partIdxs, fromNo: 1, toNo: count });
	const targets = project.global.measures.filter(({ no }) => no >= toNo);
	expect(pasteMeasuresCommand(project, reflowClip(clip, targets), partIdxs, toNo)).toBe(true);
	return project;
}

describe('以音符貼上', () => {
	it('拍號相同且拍數完整時，結果與以小節貼上相同', () => {
		const source = makeProject(repeat([4, 4], 4), [[['C2 D2', 'E1'], ['r4 F2.'], [''], ['']]]);
		const clip = copyMeasures(source, { partIdxs: [0], fromNo: 1, toNo: 2 });
		expect(reflowClip(clip, source.global.measures.slice(2))).toBe(clip);
	});

	it('跨過小節線的音拆開並加連結線，休止拆成兩個，最後補休止', () => {
		const times: Time[] = [...repeat([4, 4], 2), ...repeat([3, 4], 3)];
		const project = paste(makeProject(times, [[['C2 D2'], ['r1'], ['G2.'], ['G2.'], ['G2.']]]), 2, 3);
		expect([3, 4, 5].map((no) => measureText(project, no))).toEqual(['C2 D4~', 'D4 r2', 'r2 r4']);
		expect(beatErrors(project, 3)).toEqual([]);
	});

	it('從弱拍開始的長音先補到拍上，附點與多小節的長音也能拆', () => {
		const times: Time[] = [...repeat([4, 4], 2), ...repeat([3, 4], 3)];
		const project = paste(makeProject(times, [[['C8 D2.. '], ['E1']]]), 2, 3);
		expect([3, 4, 5].map((no) => measureText(project, no))).toEqual(['C8 D8~ D2~', 'D4 E2~', 'E2 r4']);
	});

	it('歌詞與記號留在第一個音，連結線與圓滑線接在最後一段', () => {
		const times: Time[] = [...repeat([4, 4], 2), ...repeat([3, 4], 3)];
		const project = makeProject(times, [[['C2 D2'], ['D2 E2']]]);
		const [first, second] = project.parts[0]!.measures;
		const [c, d] = first!.voices[0]!.events;
		Object.assign(c!, { slurStart: ['s'] });
		Object.assign(d!, {
			type: 'chord',
			pitches: [...d!.pitches, { step: 'F', octave: 4, alter: 0 }],
			tieStart: true,
			slurEnd: ['s'],
			lyrics: [{ verse: 1, text: '星', syllabic: 'single' }],
			articulations: ['accent'],
			techniques: ['1'],
			chordName: 'G7',
			tremolo: 2,
		});
		first!.dynamics.push({ at: 1, text: 'f' });
		second!.texts.push({ at: 1, text: 'rit.' });
		paste(project, 2, 3);
		expect([3, 4, 5].map((no) => measureText(project, no))).toEqual(['C2 D4~', 'D4~ D2', 'E2 r4']);
		const [m3, m4, m5] = project.parts[0]!.measures.slice(2);
		const head = m3!.voices[0]!.events[1]!;
		const tail = m4!.voices[0]!.events[0]!;
		expect(head).toMatchObject({ articulations: ['accent'], chordName: 'G7', tremolo: 2, slurEnd: [] });
		expect(head.lyrics).toHaveLength(1);
		expect(tail).toMatchObject({ lyrics: [], articulations: [], techniques: [], tremolo: 0 });
		expect(tail.chordName).toBeUndefined();
		expect(tail.pitches).toHaveLength(2);
		expect(tail.slurEnd).toEqual(m3!.voices[0]!.events[0]!.slurStart);
		expect(m3!.dynamics).toEqual([{ at: 1, text: 'f' }]);
		expect(m5!.texts).toEqual([{ at: 0, text: 'rit.' }]);
	});

	it('連音跨過小節線時整組留在前一小節，後面的音仍在原本的拍點', () => {
		const times: Time[] = [...repeat([4, 4], 2), ...repeat([3, 4], 3)];
		const project = makeProject(times, [[['C2 D4 E4 F4'], ['G2 A2']]]);
		for (const ev of project.parts[0]!.measures[0]!.voices[0]!.events.slice(1)) {
			ev.tuplet = { actual: 3, normal: 2, id: 't' };
		}
		paste(project, 2, 3);
		expect([3, 4, 5].map((no) => measureText(project, no))).toEqual(['C2 D4 E4 F4', 'G2', 'A2 r4']);
		expect(beatErrors(project, 3)).toEqual(['0:3:1', '0:4:-1']);
	});

	it('多聲部各自分配並保持對齊，只剩補上休止的聲部不保留', () => {
		const times: Time[] = [...repeat([4, 4], 2), ...repeat([3, 4], 3)];
		const project = paste(makeProject(times, [[['C2 D2', 'E4 F2.'], ['G1']]]), 2, 3);
		expect([3, 4, 5].map((no) => measureText(project, no))).toEqual([
			'C2 D4~ | E4 F2~',
			'D4 G2~ | F4 r2',
			'G2 r4',
		]);
		expect(beatErrors(project, 3)).toEqual([]);
	});

	it('倚音跟著原本的音', () => {
		const times: Time[] = [[4, 4], ...repeat([3, 4], 2)];
		const project = makeProject(times, [[['C2 D4 E8 F4']]]);
		project.parts[0]!.measures[0]!.voices[0]!.events[2]!.grace = true;
		paste(project, 1, 2);
		expect([2, 3].map((no) => measureText(project, no))).toEqual(['C2 D4', 'E8 F4 r2']);
	});

	it('來源的數小節休止重新分配後仍合併，其他分部的長度一致', () => {
		const times: Time[] = [...repeat([4, 4], 3), ...repeat([3, 4], 4)];
		const project = makeProject(times, [
			[[''], [''], ['']],
			[['C1'], ['D1'], ['E1']],
		]);
		project.parts[0]!.measures[0]!.multiRest = 3;
		paste(project, 3, 4);
		expect(project.parts[0]!.measures[3]!.multiRest).toBe(4);
		expect([4, 5, 6, 7].map((no) => measureText(project, no, 1))).toEqual([
			'C2.~',
			'C4 D2~',
			'D2 E4~',
			'E2.',
		]);
		expect(beatErrors(project, 4)).toEqual([]);
	});

	it('總拍數與來源一致，拍號在中途改變也正確', () => {
		const times: Time[] = [...repeat([4, 4], 3), [3, 4], [6, 8], [2, 4], [5, 4]];
		const source = 'C4. D8 E16 F8. G4';
		const project = paste(makeProject(times, [[[source], ['A1'], [source]]]), 3, 4);
		expect(beatErrors(project, 4)).toEqual([]);
		const notes = project.parts[0]!.measures.slice(3).flatMap((m) => m.voices[0]!.events);
		const beats = notes
			.filter((ev) => ev.type === 'note')
			.reduce((sum, ev) => sum + eventQuarterBeats(ev), 0);
		expect(beats).toBe(12);
	});

	it('Ctrl+Shift+V 會補足曲尾小節，復原一次即還原；右鍵選單也能執行', () => {
		const times: Time[] = [...repeat([4, 4], 3), [3, 4]];
		const project = makeProject(times, [[['C1'], ['D1'], ['E1'], ['F2.']]]);
		const ws = createWorkspace();
		ws.loadProject(structuredClone(project));
		const current = () => ws.getSnapshot().project!;
		const before = structuredClone(current());
		const hit = (no: number) => ({
			box: ws.getSnapshot().measureBoxes.find((b) => b.firstNo === no)!,
			allParts: false,
		});
		ws.click(null, { measure: hit(1) });
		ws.click(null, { shift: true, measure: hit(3) });
		ws.pressKey({ key: 'c', ctrlKey: true });
		ws.click(null, { measure: hit(4) });
		const pasteKey = { key: 'V', ctrlKey: true, shiftKey: true };
		expect(ws.pressKey(pasteKey)).toEqual({ handled: true, mutated: true });
		expect([4, 5, 6, 7].map((no) => measureText(current(), no))).toEqual(['C2.~', 'C4 D2~', 'D2 E4~', 'E2.']);
		expect(current().global.measures.map((m) => m.barRight)).toEqual([...Array(6).fill('normal'), 'final']);
		expect(ws.getSnapshot().measureSelection).toMatchObject({ fromNo: 4, toNo: 7 });
		expect(ws.getSnapshot().statusMessage).toContain('曲尾已補 3 小節');
		const pasted = structuredClone(current());
		ws.undo();
		expect(current()).toEqual(before);
		ws.openContextMenu({ partIdx: 0, measureNo: 4, hit: null, measure: hit(4) });
		expect(ws.executeContextAction({ type: 'measureContent', op: 'pasteNotes' })).toBe(true);
		expect(current()).toEqual(pasted);
	});
});

describe('相鄰小節的連音', () => {
	const triplet = (id: string, count = 3): string => Array.from({ length: count }, () => `C8${id}`).join(' ');
	/** 將 `C8x` 這類記號的音設成編號 `x` 的三連音。 */
	const withTuplets = (times: Time[], voices: string[]): JianpuProject => {
		const project = makeProject(times, [voices.map((text) => [text.replace(/(\d)[xy]/g, '$1')])]);
		voices.forEach((text, i) =>
			text.split(' ').forEach((token, k) => {
				const id = /[xy]$/.exec(token)?.[0];
				if (id) project.parts[0]!.measures[i]!.voices[0]!.events[k]!.tuplet = { actual: 3, normal: 2, id };
			}),
		);
		return project;
	};
	/** 指定小節起連續同一組連音的音符數。 */
	const groups = (project: JianpuProject, fromNo: number): number[] => {
		const ids = project.parts[0]!.measures.slice(fromNo - 1).flatMap((m) =>
			m.voices[0]!.events.map((ev) => ev.tuplet?.id),
		);
		return [...new Set(ids.filter(Boolean))].map((id) => ids.filter((other) => other === id).length);
	};

	it('各小節的編號重複時（MusicXML 匯入），貼上與匯出都維持原本的組數', () => {
		const project = withTuplets(
			[
				[1, 4],
				[1, 4],
				[2, 4],
			],
			[triplet('x'), triplet('x')],
		);
		paste(project, 2, 3);
		expect(groups(project, 3)).toEqual([3, 3]);
		expect(projectToFullAbc(project)).toMatch(/\(3CCC \(3CCC/);
		expect(projectToMusicXml(project).match(/<tuplet [^>]*type="start"/g)).toHaveLength(4);
	});

	it('跨過小節線的一組連音，貼上後仍是一組', () => {
		// 第一小節的最後兩個音與第二小節的第一個音是同一組
		const project = withTuplets(
			[
				[1, 4],
				[1, 4],
				[2, 4],
			],
			[`r16 ${triplet('x', 2)}`, `${triplet('x', 1)} C16`],
		);
		paste(project, 2, 3);
		expect(groups(project, 3)).toEqual([3]);
	});

	it('六連音在小節線兩邊各一半時，複製後仍是一組', () => {
		const project = withTuplets(
			[
				[1, 4],
				[1, 4],
				[2, 4],
			],
			[triplet('x'), triplet('x')],
		);
		for (const { voices } of project.parts[0]!.measures.slice(0, 2)) {
			for (const ev of voices[0]!.events) {
				ev.duration = '16';
				ev.tuplet = { actual: 6, normal: 4, id: 'x' };
			}
		}
		const [first, second] = copyMeasures(project, {
			partIdxs: [0],
			fromNo: 1,
			toNo: 2,
		}).parts[0]!;
		const idsOf = (m: typeof first): Array<string | undefined> =>
			m!.voices[0]!.events.map((ev) => ev.tuplet?.id);
		expect(new Set([...idsOf(first), ...idsOf(second)]).size).toBe(1);
	});
});
