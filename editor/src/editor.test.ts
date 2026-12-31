import { describe, expect, it } from 'vitest';
import {
	EditorHistory,
	addChordToneCommand,
	deleteSelectionCommand,
	insertAnchoredTextCommand,
	insertNoteAfterCommand,
	moveAnchoredTextCommand,
	moveLyricAnchorCommand,
	moveLyricVerseOffsetCommand,
	moveMeasureNumberAnchorCommand,
	moveMeasureNumberBaseOffsetCommand,
	moveNoteSelection,
	nextLyricNoteCursor,
	nudgeLyricCommand,
	nudgeMeasureNumberCommand,
	resetAllLyricOffsetsCommand,
	resetAllMeasureNumberOffsetsCommand,
	resetLyricOffsetCommand,
	resetMeasureNumberOffsetCommand,
	setAccidentalCommand,
	setAnchoredTextSizeCommand,
	setBeamCommand,
	setEventLyricCommand,
	setMeasureSkeletonCommand,
	setPitchDegreeCommand,
	setTextContentCommand,
	shiftOctaveCommand,
	stepDurationCommand,
	toggleArticulationCommand,
	toggleDotCommand,
	toggleSlurCommand,
	toggleTieCommand,
	toggleTupletCommand,
	validatePartBeats,
	type EditorSelection,
} from './editor';
import { deleteMeasureCommand, insertMeasureCommand } from './skeleton-edit';
import { renderPartPagesSvg } from './jianpu';
import { jianpuToCanonicalPitch, pitchToJianpu } from './theory';
import type { JianpuProject, NoteEvent, PartMeasure } from './types';

function mkNote(
	step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B' = 'C',
	duration: NoteEvent['duration'] = '4',
	extra?: Partial<NoteEvent>,
): NoteEvent {
	return {
		type: 'note',
		pitches: [{ step, octave: 4, alter: 0 }],
		duration,
		dots: 0,
		tuplet: null,
		tieStart: false,
		slurStart: [],
		slurEnd: [],
		articulations: [],
		ornaments: [],
		tremolo: 0,
		techniques: [],
		lyrics: [],
		grace: false,
		...extra,
	};
}

function makeEditProject(): JianpuProject {
	return {
		format: 'jianpu-project',
		version: 1,
		meta: { title: '編輯測試', composer: '', source: 't.enc', sourceApp: 'Encore' },
		global: {
			measures: [
				{
					no: 1,
					time: [4, 4],
					key: 1,
					tempo: null,
					barLeft: 'normal',
					barRight: 'normal',
					volta: null,
					section: null,
				},
				{
					no: 2,
					time: [4, 4],
					key: 1,
					tempo: null,
					barLeft: 'normal',
					barRight: 'final',
					volta: null,
					section: null,
				},
			],
		},
		parts: [
			{
				id: 'p1',
				name: '主奏',
				octaveBase: 'C4',
				octaveShift: 0,
				jianpuKey: [
					{ from: 1, mode: 'follow' },
					{ from: 2, mode: 'fixed', key: 0 },
				],
				measures: [
					{
						no: 1,
						multiRest: null,
						voices: [
							{
								events: [
									mkNote('G', '8', {
										pitches: [
											{ step: 'G', octave: 4, alter: 0 },
											{ step: 'B', octave: 4, alter: 0 },
										],
										techniques: ['輪指', '挑'],
										articulations: ['accent', 'staccato'],
										ornaments: ['trill'],
										tremolo: 2,
										tieStart: true,
										slurStart: ['s1'],
									}),
									mkNote('A', '8', { slurEnd: ['s1'] }),
									mkNote('B', '8'),
									mkNote('C', '8'),
									mkNote('D', '4'),
									mkNote('E', '4'),
								],
							},
						],
						dynamics: [{ at: 0, text: 'f' }],
						texts: [{ at: 1, text: '漸慢', class: 'expression' }],
					} satisfies PartMeasure,
					{
						no: 2,
						multiRest: null,
						voices: [
							{
								events: [mkNote('C', '2'), mkNote('D', '4')], // 少 1 拍
							},
						],
						dynamics: [],
						texts: [],
					} satisfies PartMeasure,
				],
			},
		],
		texts: [
			{
				anchor: 'measure',
				part: 'p1',
				measure: 1,
				at: 0,
				dy: -16,
				text: '滑音',
				class: 'inserted',
				size: null,
			},
		],
		styles: {},
		layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
	};
}

describe('Ticket 04 — 簡譜反算原譜音高 (Seam 1)', () => {
	it('依調性、八度基準與移八度正確反算並與 pitchToJianpu 互為反函數', () => {
		// 1 = C, octaveBase = C4, shift = 0 -> 1 與 #4 與 low-dot 7
		expect(jianpuToCanonicalPitch(1, 0, 0)).toEqual({ step: 'C', octave: 4, alter: 0 });
		expect(jianpuToCanonicalPitch(4, 0, 0, 1)).toEqual({ step: 'F', octave: 4, alter: 1 });
		expect(jianpuToCanonicalPitch(7, -1, 0)).toEqual({ step: 'B', octave: 3, alter: 0 });

		// 1 = G (key = 1): 1 為 G4，7 (low -1) 為 F#4，b7 (alterOffset -1) 為 F4 (alter=0)
		const p1G = jianpuToCanonicalPitch(1, 0, 1);
		expect(p1G).toEqual({ step: 'G', octave: 4, alter: 0 });
		const p7G = jianpuToCanonicalPitch(7, -1, 1);
		expect(p7G).toEqual({ step: 'F', octave: 4, alter: 1 });
		expect(pitchToJianpu(p7G, 1, 'C4', 0)).toEqual({ degree: 7, octave: -1, accidental: '' });
		const pFlat7G = jianpuToCanonicalPitch(7, -1, 1, -1);
		expect(pFlat7G).toEqual({ step: 'F', octave: 4, alter: 0 });
		expect(pitchToJianpu(pFlat7G, 1, 'C4', 0)).toEqual({ degree: 7, octave: -1, accidental: '♭' });

		// 1 = bE (key = -3), octaveBase = C5, octaveShift = +1 -> 簡譜不加點 1 的原譜應為 Eb4
		const pEbShift = jianpuToCanonicalPitch(1, 0, -3, 0, 'C5', 1);
		expect(pEbShift).toEqual({ step: 'E', octave: 4, alter: -1 });
		expect(pitchToJianpu(pEbShift, -3, 'C5', 1)).toEqual({ degree: 1, octave: 0, accidental: '' });
	});
});

describe('Ticket 04 — 單音／元素編輯、減時線控制、拍長驗證與 Undo/Redo (Seam 2)', () => {
	it('單獨選取和弦主音或高音進行改音、移八度、升降、加減和弦與單音刪除，不誤傷同音群其餘單音', () => {
		const proj = makeEditProject();
		const primarySel: EditorSelection = {
			kind: 'pitch',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 0,
			pitchIdx: 0,
		};
		// 1=G 下將主音從 1(G4) 改為 5(D5)，上聲部和弦音 B4 必須保留不變
		expect(setPitchDegreeCommand(proj, primarySel, 5)).toBe(true);
		const ev0 = proj.parts[0]!.measures[0]!.voices[0]!.events[0]!;
		expect(ev0.pitches[0]).toEqual({ step: 'D', octave: 5, alter: 0 });
		expect(ev0.pitches[1]).toEqual({ step: 'B', octave: 4, alter: 0 });

		// Shift+↑ 將上聲部 B4 單獨升一個八度，主音 D5 不動
		const upperSel: EditorSelection = { ...primarySel, pitchIdx: 1 };
		expect(shiftOctaveCommand(proj, upperSel, 1)).toBe(true);
		expect(ev0.pitches[0]!.octave).toBe(5);
		expect(ev0.pitches[1]!.octave).toBe(5);

		// 對單音設臨時升記號、再刪除該單音（剩主音時事件退回單音 type='note'）
		expect(setAccidentalCommand(proj, upperSel, 'sharp')).toBe(true);
		expect(ev0.pitches[1]!.alter).toBe(1);
		expect(deleteSelectionCommand(proj, upperSel)).toBe(true);
		expect(ev0.pitches).toHaveLength(1);
		expect(ev0.type).toBe('note');

		// Alt+3 加入和弦音 3（1=G 中 3 為 B4）並設為休止 '0' 後恢復
		expect(addChordToneCommand(proj, primarySel, 3)).toBe(true);
		expect(ev0.pitches).toHaveLength(2);
		expect(ev0.type).toBe('chord');
		expect(setPitchDegreeCommand(proj, primarySel, 0)).toBe(true);
		expect(ev0.type).toBe('rest');
		expect(ev0.pitches).toEqual([]);
	});

	it('可單獨選取並刪除調號段、指法、裝飾／演奏記號、連結線、圓滑線與文字，不影響所在音符', () => {
		const proj = makeEditProject();
		const ev0 = proj.parts[0]!.measures[0]!.voices[0]!.events[0]!;

		expect(deleteSelectionCommand(proj, { kind: 'key', partIdx: 0, measureNo: 2 })).toBe(true);
		expect(proj.parts[0]!.jianpuKey).toEqual([{ from: 1, mode: 'follow' }]);

		expect(
			deleteSelectionCommand(proj, {
				kind: 'technique',
				partIdx: 0,
				measureNo: 1,
				voiceIdx: 0,
				eventIdx: 0,
				index: 0,
			}),
		).toBe(true);
		expect(ev0.techniques).toEqual(['挑']);

		expect(
			deleteSelectionCommand(proj, {
				kind: 'articulation',
				partIdx: 0,
				measureNo: 1,
				voiceIdx: 0,
				eventIdx: 0,
				attr: 'accent',
			}),
		).toBe(true);
		expect(ev0.articulations).toEqual(['staccato']);
		expect(
			deleteSelectionCommand(proj, {
				kind: 'articulation',
				partIdx: 0,
				measureNo: 1,
				voiceIdx: 0,
				eventIdx: 0,
				attr: 'trill',
			}),
		).toBe(true);
		expect(ev0.ornaments).toEqual([]);
		expect(
			deleteSelectionCommand(proj, {
				kind: 'articulation',
				partIdx: 0,
				measureNo: 1,
				voiceIdx: 0,
				eventIdx: 0,
				attr: 'tremolo',
			}),
		).toBe(true);
		expect(ev0.tremolo).toBe(0);

		expect(
			deleteSelectionCommand(proj, { kind: 'tie', partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 0 }),
		).toBe(true);
		expect(ev0.tieStart).toBe(false);

		expect(deleteSelectionCommand(proj, { kind: 'slur', partIdx: 0, slurId: 's1' })).toBe(true);
		expect(ev0.slurStart).toEqual([]);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[1]!.slurEnd).toEqual([]);

		expect(
			deleteSelectionCommand(proj, { kind: 'text', partIdx: 0, measureNo: 1, source: 'dynamics', index: 0 }),
		).toBe(true);
		expect(
			deleteSelectionCommand(proj, {
				kind: 'text',
				partIdx: 0,
				measureNo: 1,
				source: 'measureText',
				index: 0,
			}),
		).toBe(true);
		expect(
			deleteSelectionCommand(proj, { kind: 'text', partIdx: 0, measureNo: 1, source: 'inserted', index: 0 }),
		).toBe(true);
		expect(proj.parts[0]!.measures[0]!.dynamics).toEqual([]);
		expect(proj.parts[0]!.measures[0]!.texts).toEqual([]);
		expect(proj.texts).toEqual([]);
		// 主音事件本身依然健在
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.pitches).toHaveLength(2);
	});

	it('支援時值／附點／插入／圓滑線／三連音／減時線 beam 切換、方向鍵多選與多步 Undo/Redo 與拍數檢查', () => {
		const proj = makeEditProject();
		const history = new EditorHistory();

		// 拍數檢查：第 1 小節 4 拍正常，第 2 小節 3 拍「少 1 拍」
		const initialIssues = validatePartBeats(proj.global.measures, proj.parts[0]!);
		expect(initialIssues).toEqual([
			{ measureNo: 2, expectedBeats: 4, actualBeats: 3, diffBeats: -1, label: '少 1 拍' },
		]);

		// 第 1 小節第 5 個音（四分音符）加附點 -> 立刻算出「多 ½ 拍」
		const s4: EditorSelection = {
			kind: 'pitch',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 4,
			pitchIdx: 0,
		};
		history.record(proj);
		expect(toggleDotCommand(proj, s4)).toBe(true);
		const dotIssues = validatePartBeats(proj.global.measures, proj.parts[0]!);
		expect(dotIssues[0]).toMatchObject({ measureNo: 1, label: '多 ½ 拍' });

		// 復原後應回到 4 拍正常狀態，再重做又回到「多 ½ 拍」
		const undone = history.undo(proj);
		expect(undone).not.toBeNull();
		expect(validatePartBeats(proj.global.measures, undone!.parts[0]!).map((x) => x.measureNo)).toEqual([2]);
		const redone = history.redo(undone!);
		expect(redone).not.toBeNull();
		expect(validatePartBeats(proj.global.measures, redone!.parts[0]!).map((x) => x.measureNo)).toEqual([
			1, 2,
		]);

		const s0: EditorSelection = {
			kind: 'pitch',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 0,
			pitchIdx: 0,
		};

		// Shift+→ 選取 3 個音符 -> 加減時線手動斷開／結合、三連音與圓滑線、演奏記號與 Insert
		let navSel: EditorSelection = {
			kind: 'pitch',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 1,
			pitchIdx: 0,
		};
		navSel = moveNoteSelection(proj, navSel, 1, true)!;
		navSel = moveNoteSelection(proj, navSel, 1, true)!;
		expect(navSel.kind).toBe('pitch');
		if (navSel.kind === 'pitch') {
			expect(navSel.range).toEqual([1, 2, 3]);
		}
		expect(setBeamCommand(proj, navSel)).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[2]!.beam).toBe('break');
		expect(setBeamCommand(proj, navSel, 'join')).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[2]!.beam).toBe('join');

		expect(toggleTupletCommand(proj, navSel)).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[1]!.tuplet?.actual).toBe(3);

		expect(toggleSlurCommand(proj, navSel)).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[1]!.slurStart).toHaveLength(1);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[3]!.slurEnd).toHaveLength(1);

		expect(stepDurationCommand(proj, s0, 1)).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.duration).toBe('4');
		expect(toggleArticulationCommand(proj, s0, 'tenuto')).toBe(true);
		expect(toggleArticulationCommand(proj, s0, 'tremolo')).toBe(true);
		expect(toggleArticulationCommand(proj, s0, 'marcato')).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.articulations).toContain('marcato');
		expect(
			deleteSelectionCommand(proj, {
				kind: 'articulation',
				partIdx: 0,
				measureNo: 1,
				voiceIdx: 0,
				eventIdx: 0,
				attr: 'marcato',
			}),
		).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.articulations).not.toContain('marcato');
		const restEv = proj.parts[0]!.measures[0]!.voices[0]!.events[5]!;
		restEv.type = 'rest';
		restEv.pitches = [];
		const restSel: EditorSelection = {
			kind: 'pitch',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 5,
			pitchIdx: 0,
		};
		expect(toggleArticulationCommand(proj, restSel, 'fermata')).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[5]!.articulations).toContain('fermata');
		expect(toggleArticulationCommand(proj, restSel, 'fermata')).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[5]!.articulations).not.toContain('fermata');
		expect(toggleTieCommand(proj, s0)).toBe(true);
		const prevLen = proj.parts[0]!.measures[0]!.voices[0]!.events.length;
		expect(insertNoteAfterCommand(proj, s0)).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events.length).toBe(prevLen + 1);
	});
});

describe('Ticket 04 — SVG 互動外框、beam 減時線與拍數異常標紅 (Seam 3)', () => {
	it('為音符單音、指法、裝飾／演奏記號、連結線、圓滑線、調號與文字加上可選外框屬性，並反映選取與異常小節標紅', () => {
		const proj = makeEditProject();
		const selected: EditorSelection = {
			kind: 'pitch',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 0,
			pitchIdx: 1,
		};
		const invalidMeasuresByPart = new Map([[0, new Set([2])]]);
		const svg = renderPartPagesSvg(proj, 0, { selected, invalidMeasuresByPart })[0]!;

		expect(svg).toContain('data-select-type="pitch"');
		expect(svg).toContain('data-pitch-idx="1"');
		expect(svg).toContain('class="selectable is-selected"');
		expect(svg).toContain('data-select-type="technique"');
		expect(svg).toContain('>輪指</text>');
		expect(svg).toContain('data-select-type="articulation"');
		expect(svg).toContain('data-attr="trill"');
		expect(svg).toContain('data-attr="tremolo"');
		expect(svg).toContain('data-select-type="tie"');
		expect(svg).toContain('data-select-type="slur"');
		expect(svg).toContain('data-slur-id="s1"');
		expect(svg).toContain('data-select-type="key"');
		expect(svg).toContain('data-select-type="text"');
		expect(svg).toContain('data-text-source="inserted"');
		expect(svg).toContain('class="measure-group measure-invalid" data-measure-no="2"');
	});

	it('依據 event.beam 手動斷開與結合減時線並重繪 SVG 線段', () => {
		const proj = makeEditProject();
		// 第 1 小節前四個八分音符：events[0..1] 第 1 拍、events[2..3] 第 2 拍
		// 1) break：第 1 拍第 2 音設 beam='break' -> 拆成兩條短橫線 + 第 2 拍 1 條 = 3 條
		const events = proj.parts[0]!.measures[0]!.voices[0]!.events;
		events[1]!.beam = 'break';
		const breakSvg = renderPartPagesSvg(proj, 0)[0]!;
		const underlineCountOf = (s: string): number =>
			[
				...s.matchAll(
					/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="\2" stroke="#111" stroke-width="0\.9" \/>/g,
				),
			].length;
		expect(underlineCountOf(breakSvg)).toBe(3);

		// 2) join：第 1 拍連第 2 拍（將 events[2].beam 設為 'join'，取消 events[1].beam）-> 四個音合成 1 條
		delete events[1]!.beam;
		events[2]!.beam = 'join';
		const joinSvg = renderPartPagesSvg(proj, 0)[0]!;
		expect(underlineCountOf(joinSvg)).toBe(1);
		// 3) restore auto：恢復自動分組
		const s2: EditorSelection = {
			kind: 'pitch',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 2,
			pitchIdx: 0,
		};
		expect(setBeamCommand(proj, s2, 'auto')).toBe(true);
		const autoSvg = renderPartPagesSvg(proj, 0)[0]!;
		expect(underlineCountOf(autoSvg)).toBe(2);
	});

	it('支援和弦 wholeEvent 選取、Shift+← 錨點不漂移、刪除清理孤立 slur/tuplet、多步 Undo/Redo 與休止／頁面文字可選', () => {
		const proj = makeEditProject();
		proj.texts = [{ text: '頁尾備註', anchor: 'page', page: 1, x: 0.2, y: 0.9 }];
		proj.parts[0]!.measures[1]!.voices[0]!.events.push(mkNote('C', '1', { type: 'rest', pitches: [] }));

		// wholeEvent：選取整顆和弦並統一移八度／整體刪除
		const wholeSel: EditorSelection = {
			kind: 'pitch',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 0,
			pitchIdx: 0,
			wholeEvent: true,
		};
		expect(shiftOctaveCommand(proj, wholeSel, 1)).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.pitches.every((p) => p.octave === 5)).toBe(true);

		// 多步 Undo/Redo + 新動作清空 Redo 佇列
		const history = new EditorHistory(2);
		history.record(proj);
		expect(toggleDotCommand(proj, wholeSel)).toBe(true);
		history.record(proj);
		expect(toggleArticulationCommand(proj, wholeSel, 'tenuto')).toBe(true);
		history.record(proj);
		expect(toggleTieCommand(proj, wholeSel)).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.tieStart).toBe(false);
		// maxDepth = 2 時應能連退兩步但第 3 步為 null
		const u1 = history.undo(proj)!;
		expect(u1.parts[0]!.measures[0]!.voices[0]!.events[0]!.tieStart).toBe(true);
		const u2 = history.undo(u1)!;
		expect(u2.parts[0]!.measures[0]!.voices[0]!.events[0]!.articulations).not.toContain('tenuto');
		expect(history.undo(u2)).toBeNull();
		// 新動作 record 應清空 redoStack
		history.record(u2);
		expect(history.canRedo).toBe(false);

		// 刪除附屬元素（指法／圓滑線）後 Undo 完整回復
		const techSel: EditorSelection = {
			kind: 'technique',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 0,
			index: 0,
		};
		history.record(u2);
		expect(deleteSelectionCommand(u2, techSel)).toBe(true);
		expect(u2.parts[0]!.measures[0]!.voices[0]!.events[0]!.techniques).toEqual(['挑']);
		const restored = history.undo(u2)!;
		expect(restored.parts[0]!.measures[0]!.voices[0]!.events[0]!.techniques).toEqual(['輪指', '挑']);

		// Shift+← 連續向左擴展選取時錨點不漂移，且 Shift+→ 可縮回
		let rangeSel: EditorSelection = {
			kind: 'pitch',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 3,
			pitchIdx: 0,
		};
		rangeSel = moveNoteSelection(proj, rangeSel, -1, true)!;
		rangeSel = moveNoteSelection(proj, rangeSel, -1, true)!;
		if (rangeSel.kind === 'pitch') {
			expect(rangeSel.range).toEqual([1, 2, 3]);
		}
		rangeSel = moveNoteSelection(proj, rangeSel, 1, true)!;
		if (rangeSel.kind === 'pitch') {
			expect(rangeSel.range).toEqual([2, 3]);
		}

		const svg = renderPartPagesSvg(proj, 0, { selected: wholeSel })[0]!;
		expect(svg).toContain('data-select-type="text" data-measure-no="0" data-text-source="inserted"');
		expect(svg).toContain(
			'data-select-type="pitch" data-measure-no="2" data-voice-idx="0" data-event-idx="2"',
		);
		expect(svg).toContain('stroke="transparent" stroke-width="9"');

		// 刪除帶 slurEnd 的音符時應同步清除對方音符上孤立的 slurStart
		const delEndSel: EditorSelection = {
			kind: 'pitch',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 1,
			pitchIdx: 0,
			wholeEvent: true,
		};
		expect(deleteSelectionCommand(proj, delEndSel)).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.slurStart).toEqual([]);
	});
});

describe('Ticket 05 — 歌詞行內編輯與跨小節音符遊標 (Seam 1)', () => {
	it('支援歌詞輸入、- 拆音節（begin/middle/end）、_ 延音佔位、多段 Verse 與休止符填詞（僅略過倚音）', () => {
		const proj = makeEditProject();
		const m1Events = proj.parts[0]!.measures[0]!.voices[0]!.events;
		// 將第 3 音改為倚音（僅略過倚音）、第 6 音改為休止符，驗證游標停在休止符且可填詞
		m1Events[2] = mkNote('B', '8', { grace: true });
		m1Events[5] = mkNote('C', '8', { type: 'rest', pitches: [] });

		const c0: EditorSelection = {
			kind: 'pitch',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 0,
			pitchIdx: 0,
		};
		expect(setEventLyricCommand(proj, c0, 1, 'hap-')).toBe(true);
		expect(m1Events[0]!.lyrics).toEqual([{ verse: 1, text: 'hap', syllabic: 'begin', extend: false }]);

		const c1 = nextLyricNoteCursor(proj, c0, 1)!;
		expect(c1).toMatchObject({ measureNo: 1, eventIdx: 1 });
		expect(setEventLyricCommand(proj, c1, 1, 'pi-')).toBe(true);
		expect(m1Events[1]!.lyrics).toEqual([{ verse: 1, text: 'pi', syllabic: 'middle', extend: false }]);
		// 僅略過 index 2 的倚音，直接跳到 index 3
		const c3 = nextLyricNoteCursor(proj, c1, 1)!;
		expect(c3).toMatchObject({ measureNo: 1, eventIdx: 3 });

		expect(setEventLyricCommand(proj, c3, 1, 'ness')).toBe(true);
		expect(m1Events[3]!.lyrics).toEqual([{ verse: 1, text: 'ness', syllabic: 'end', extend: false }]);

		// 下一顆音符（index 4）輸入延音 _ 與第 2 段 Verse
		const c4 = nextLyricNoteCursor(proj, c3, 1)!;
		expect(c4).toMatchObject({ measureNo: 1, eventIdx: 4 });
		expect(setEventLyricCommand(proj, c4, 1, '_')).toBe(true);
		expect(setEventLyricCommand(proj, c4, 2, '愛')).toBe(true);
		expect(m1Events[4]!.lyrics).toEqual([
			{ verse: 1, text: '', syllabic: 'single', extend: true },
			{ verse: 2, text: '愛', syllabic: 'single', extend: false },
		]);

		// index 5 為休止符：游標應停下並允許輸入歌詞，再跨小節跳至第 2 小節
		const cRest = nextLyricNoteCursor(proj, c4, 1)!;
		expect(cRest).toMatchObject({ measureNo: 1, eventIdx: 5 });
		expect(setEventLyricCommand(proj, cRest, 1, '休')).toBe(true);
		expect(m1Events[5]!.lyrics).toEqual([{ verse: 1, text: '休', syllabic: 'single', extend: false }]);

		const cNextM2 = nextLyricNoteCursor(proj, cRest, 1)!;
		expect(cNextM2).toMatchObject({ measureNo: 2, eventIdx: 0 });
		expect(nextLyricNoteCursor(proj, cNextM2, -1)).toMatchObject({ measureNo: 1, eventIdx: 5 });

		// 清空歌詞並驗證 Undo 復原
		const history = new EditorHistory();
		history.record(proj);
		expect(setEventLyricCommand(proj, c0, 1, '')).toBe(true);
		expect(m1Events[0]!.lyrics).toEqual([]);
		const restored = history.undo(proj)!;
		expect(restored.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics).toHaveLength(1);
	});

	it('支援歌詞兩層偏移模型（單顆事件錨點與 Alt 整段移動）、重設與改字保留偏移', () => {
		const proj = makeEditProject();
		const lySel1: EditorSelection = {
			kind: 'lyric',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 0,
			verse: 1,
		};
		const lySel2: EditorSelection = {
			kind: 'lyric',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 1,
			verse: 2,
		};
		expect(setEventLyricCommand(proj, lySel1, 1, '天')).toBe(true);
		expect(setEventLyricCommand(proj, lySel2, 2, '地')).toBe(true);

		const history = new EditorHistory();
		history.record(proj);
		expect(moveLyricAnchorCommand(proj, lySel1, { dx: 6, dy: -3 })).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics[0]!.offset).toEqual({ dx: 6, dy: -3 });

		// 重新編輯文字內容後應保留先前的座標微調
		expect(setEventLyricCommand(proj, lySel1, 1, '星')).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics[0]!.offset).toEqual({ dx: 6, dy: -3 });

		// Alt 整段偏移僅影響對應 verse（不影響 verse 2），且保留單顆錨點差異
		expect(moveLyricVerseOffsetCommand(proj, 1, { dx: -4, dy: 5 })).toBe(true);
		expect(proj.layout.lyricOffsets).toEqual({ '1': { dx: -4, dy: 5 } });
		expect(nudgeLyricCommand(proj, lySel2, 2, -3, 'verse')).toBe(true);
		expect(proj.layout.lyricOffsets).toEqual({
			'1': { dx: -4, dy: 5 },
			'2': { dx: 2, dy: -3 },
		});

		expect(nudgeLyricCommand(proj, lySel1, -1, 5, 'anchor')).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics[0]!.offset).toEqual({ dx: 5, dy: 2 });

		// 重設單顆與整段歸零（不刪除歌詞文字）
		expect(resetLyricOffsetCommand(proj, lySel1)).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics[0]!.offset).toBeUndefined();
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics[0]!.text).toBe('星');

		expect(moveLyricAnchorCommand(proj, lySel1, { dx: 3, dy: 3 })).toBe(true);
		expect(resetAllLyricOffsetsCommand(proj, 0)).toBe(true);
		expect(proj.layout.lyricOffsets).toBeUndefined();
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics[0]!.offset).toBeUndefined();

		const undone = history.undo(proj)!;
		expect(undone.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics[0]!.offset).toBeUndefined();
	});
});

describe('Ticket 05 — 小節線選刪與全曲小節骨架跨分部同步 (Seam 2)', () => {
	it('可單獨選取刪除左右小節線、修改拍號調號速度跳房與段落標題，且增刪小節時所有分部與分段調號同步重編並支援 Undo/Redo', () => {
		const proj = makeEditProject();
		// 加入第二分部驗證跨分部同步
		proj.parts.push({
			id: 'p2',
			name: '二胡',
			octaveBase: 'D4',
			octaveShift: 0,
			jianpuKey: [{ from: 1, mode: 'follow' }],
			measures: [
				{ no: 1, multiRest: null, voices: [{ events: [mkNote('D', '1')] }], dynamics: [], texts: [] },
				{ no: 2, multiRest: null, voices: [{ events: [mkNote('E', '1')] }], dynamics: [], texts: [] },
			],
		});

		// 修改第 1 小節骨架（含左反覆、右雙線、速度、段落與跳房）
		expect(
			setMeasureSkeletonCommand(proj, 1, {
				time: [3, 4],
				key: 2,
				tempo: { beat: '4', bpm: 108 },
				barLeft: 'repeatStart',
				barRight: 'double',
				volta: '1',
				section: '引子',
			}),
		).toBe(true);
		expect(proj.global.measures[0]).toMatchObject({
			time: [3, 4],
			key: 2,
			tempo: { beat: '4', bpm: 108 },
			barLeft: 'repeatStart',
			barRight: 'double',
			volta: '1',
			section: '引子',
		});

		// 單獨刪除右小節線（恢復 normal）、段落標題、歌詞條目
		proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics = [{ verse: 1, text: '春', syllabic: 'single' }];
		expect(deleteSelectionCommand(proj, { kind: 'barline', partIdx: 0, measureNo: 1, side: 'right' })).toBe(
			true,
		);
		expect(proj.global.measures[0]!.barRight).toBe('normal');
		expect(deleteSelectionCommand(proj, { kind: 'meta', partIdx: 0, field: 'section', measureNo: 1 })).toBe(
			true,
		);
		expect(proj.global.measures[0]!.section).toBeNull();
		expect(
			deleteSelectionCommand(proj, {
				kind: 'lyric',
				partIdx: 0,
				measureNo: 1,
				voiceIdx: 0,
				eventIdx: 0,
				verse: 1,
			}),
		).toBe(true);
		expect(proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics).toEqual([]);

		// 在第 1 小節後方插入新小節：所有分部應皆變成 3 小節，且原第 2 小節的 fixed key 應順移至 from: 3
		const history = new EditorHistory();
		history.record(proj);
		expect(insertMeasureCommand(proj, 1)).toBe(true);
		expect(proj.global.measures.map((m) => m.no)).toEqual([1, 2, 3]);
		expect(proj.parts[0]!.measures.map((m) => m.no)).toEqual([1, 2, 3]);
		expect(proj.parts[1]!.measures.map((m) => m.no)).toEqual([1, 2, 3]);
		expect(proj.parts[0]!.jianpuKey).toEqual([
			{ from: 1, mode: 'follow' },
			{ from: 3, mode: 'fixed', key: 0 },
		]);

		// 記錄 3 小節狀態，再刪除第 2 小節：應同步移除並回復 2 小節、from 回到 2
		history.record(proj);
		expect(deleteMeasureCommand(proj, 2)).toBe(true);
		expect(proj.global.measures.map((m) => m.no)).toEqual([1, 2]);
		expect(proj.parts[1]!.measures.map((m) => m.no)).toEqual([1, 2]);
		expect(proj.parts[0]!.jianpuKey).toEqual([
			{ from: 1, mode: 'follow' },
			{ from: 2, mode: 'fixed', key: 0 },
		]);

		// 多步 Undo/Redo：先退回插入後的 3 小節狀態，再退回最初 2 小節，再 Redo 回 3 小節
		const backTo3 = history.undo(proj)!;
		expect(backTo3.global.measures).toHaveLength(3);
		const backTo2 = history.undo(backTo3)!;
		expect(backTo2.global.measures).toHaveLength(2);
		const redoTo3 = history.redo(backTo2)!;
		expect(redoTo3.global.measures).toHaveLength(3);

		// 邊界：刪除第 1 小節保留 m.1 固定調號、清除跨小節孤立 slur、以及同步調整 multiRest 跨度
		const edgeProj = makeEditProject();
		edgeProj.parts[0]!.jianpuKey = [{ from: 1, mode: 'fixed', key: 2 }];
		edgeProj.parts[0]!.measures[0]!.voices[0]!.events[0]!.slurStart = ['cross-slur'];
		edgeProj.parts[0]!.measures[1]!.voices[0]!.events[0]!.slurEnd = ['cross-slur'];
		edgeProj.parts.push({
			id: 'p-rest',
			name: '休止部',
			octaveBase: 'C4',
			octaveShift: 0,
			jianpuKey: [{ from: 1, mode: 'follow' }],
			measures: [
				{ no: 1, multiRest: 2, voices: [{ events: [] }], dynamics: [], texts: [] },
				{ no: 2, multiRest: null, voices: [{ events: [] }], dynamics: [], texts: [] },
			],
		});
		expect(insertMeasureCommand(edgeProj, 1)).toBe(true);
		expect(edgeProj.parts[1]!.measures[0]!.multiRest).toBe(3);
		expect(deleteMeasureCommand(edgeProj, 1)).toBe(true);
		expect(edgeProj.parts[0]!.jianpuKey[0]).toEqual({ from: 1, mode: 'fixed', key: 2 });
		expect(edgeProj.parts[0]!.measures[1]!.voices[0]!.events[0]!.slurEnd).toEqual([]);
		expect(edgeProj.parts[1]!.measures[0]!.multiRest).toBe(2);
	});
});

describe('Ticket 05 — 錨定文字管理、原地改字與全元素 SVG 外框 (Seam 3)', () => {
	it('支援小節／頁面錨定文字新增拖曳與單獨字級覆寫、雙擊項目改字與小節重排跟隨，並為 barline/lyric/meta 輸出選取外框', () => {
		const proj = makeEditProject();
		proj.meta.subtitle = '測試副標';
		proj.meta.composer = '王編曲';
		proj.global.measures[0]!.section = '主歌';
		proj.global.measures[0]!.tempo = { beat: '4', bpm: 120 };
		proj.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics = [{ verse: 1, text: '花', syllabic: 'single' }];

		// 原地改字（meta 各欄位 + 表情 + 力度 + 插入文字）與 Undo/Redo 測試
		const history = new EditorHistory();
		history.record(proj);
		expect(setTextContentCommand(proj, { kind: 'meta', partIdx: 0, field: 'title' }, '新曲名')).toBe(true);
		expect(setTextContentCommand(proj, { kind: 'meta', partIdx: 0, field: 'subtitle' }, '新副標')).toBe(true);
		expect(setTextContentCommand(proj, { kind: 'meta', partIdx: 0, field: 'composer' }, '新編曲')).toBe(true);
		expect(setTextContentCommand(proj, { kind: 'meta', partIdx: 0, field: 'partName' }, '笛子')).toBe(true);
		expect(setTextContentCommand(proj, { kind: 'meta', partIdx: 0, field: 'footerNote' }, '自訂頁尾')).toBe(
			true,
		);
		expect(
			setTextContentCommand(proj, { kind: 'meta', partIdx: 0, field: 'tempo', measureNo: 1 }, '96'),
		).toBe(true);
		expect(
			setTextContentCommand(
				proj,
				{ kind: 'text', partIdx: 0, measureNo: 1, source: 'dynamics', index: 0 },
				'pp',
			),
		).toBe(true);
		expect(
			setTextContentCommand(
				proj,
				{ kind: 'text', partIdx: 0, measureNo: 1, source: 'measureText', index: 0 },
				'漸強',
			),
		).toBe(true);
		expect(proj.meta.title).toBe('新曲名');
		expect(proj.meta.subtitle).toBe('新副標');
		expect(proj.meta.composer).toBe('新編曲');
		expect(proj.parts[0]!.name).toBe('笛子');
		expect(proj.meta.footerNote).toBe('自訂頁尾');
		expect(proj.global.measures[0]!.tempo?.bpm).toBe(96);
		expect(proj.parts[0]!.measures[0]!.dynamics[0]!.text).toBe('pp');
		expect(proj.parts[0]!.measures[0]!.texts[0]!.text).toBe('漸強');

		// 驗證改字與移動文字可 Undo/Redo 回復
		const undoneMeta = history.undo(proj)!;
		expect(undoneMeta.meta.title).toBe('編輯測試');
		const redoneMeta = history.redo(undoneMeta)!;
		expect(redoneMeta.meta.title).toBe('新曲名');

		// 插入小節錨定文字並拖曳移動 dx/dy、單獨覆寫字級；插入第 1 小節後方時應順移至 m.3，重排換寬度後仍跟隨移動
		history.record(proj);
		expect(
			insertAnchoredTextCommand(proj, '排練 A', {
				anchor: 'measure',
				part: 'p1',
				measure: 2,
				at: 0,
				dx: 4,
				dy: -18,
			}),
		).toBe(true);
		const mTextIdx = proj.texts.length - 1;
		expect(moveAnchoredTextCommand(proj, mTextIdx, { dx: 12, dy: -22 })).toBe(true);
		expect(setAnchoredTextSizeCommand(proj, mTextIdx, 14)).toBe(true);
		expect(proj.texts[mTextIdx]!.size).toBe(14);
		expect(setAnchoredTextSizeCommand(proj, mTextIdx, Number.NaN)).toBe(false);
		expect(setAnchoredTextSizeCommand(proj, mTextIdx, Number.POSITIVE_INFINITY)).toBe(false);
		expect(setAnchoredTextSizeCommand(proj, mTextIdx, Number.NEGATIVE_INFINITY)).toBe(false);
		expect(proj.texts[mTextIdx]!.size).toBe(14);
		expect(setAnchoredTextSizeCommand(proj, mTextIdx, 0)).toBe(true);
		expect(proj.texts[mTextIdx]!.size).toBe(6);
		expect(setAnchoredTextSizeCommand(proj, mTextIdx, 13.44)).toBe(true);
		expect(proj.texts[mTextIdx]!.size).toBe(13.4);
		expect(setAnchoredTextSizeCommand(proj, mTextIdx, 100)).toBe(true);
		expect(proj.texts[mTextIdx]!.size).toBe(48);
		expect(setAnchoredTextSizeCommand(proj, mTextIdx, 14)).toBe(true);
		expect(insertMeasureCommand(proj, 1)).toBe(true);
		expect(proj.texts[mTextIdx]!.measure).toBe(3);
		expect(deleteMeasureCommand(proj, 2)).toBe(true);
		expect(proj.texts[mTextIdx]!.measure).toBe(2);

		expect(insertAnchoredTextCommand(proj, '頁頂記號', { anchor: 'page', page: 1, x: 0.25, y: 0.15 })).toBe(
			true,
		);
		const pTextIdx = proj.texts.length - 1;
		expect(moveAnchoredTextCommand(proj, pTextIdx, { x: 0.6, y: 0.85 })).toBe(true);

		const svgWide = renderPartPagesSvg(proj, 0, {
			selected: { kind: 'barline', partIdx: 0, measureNo: 1, side: 'right' },
		})[0]!;
		expect(svgWide).toContain('data-at0-x=');
		expect(svgWide).toContain('data-baseline-y=');
		expect(svgWide).toContain('data-select-type="barline" data-measure-no="1" data-barline-side="right"');
		expect(svgWide).toContain('class="selectable is-selected" data-select-type="barline"');
		expect(svgWide).toContain('data-select-type="lyric" data-measure-no="1" data-voice-idx="0"');
		expect(svgWide).toContain('data-select-type="meta" data-meta-field="title"');
		expect(svgWide).toContain('data-select-type="meta" data-meta-field="partName"');
		expect(svgWide).toContain('data-select-type="meta" data-meta-field="footerNote"');
		expect(svgWide).toContain('data-select-type="meta" data-meta-field="section"');
		expect(svgWide).toContain('data-select-type="meta" data-meta-field="tempo"');
		expect(svgWide).toContain('自訂頁尾');
		expect(svgWide).toContain('>排練 A</text>');

		// 變更每行 1 小節重排：頁 2 應攜帶第 2 小節錨定文字，而頁 1 頁面文字仍留在第 1 頁
		proj.layout = { paper: 'A4', orientation: 'portrait', lineBreakMode: 'fixed', barsPerLine: 1 };
		const pages = renderPartPagesSvg(proj, 0);
		expect(pages[0]).toContain('頁頂記號');
		const mTextPage = pages.find((p) => p.includes('排練 A'));
		expect(mTextPage).toContain('data-measure-no="2"');

		// 驗證刪除 meta 可選欄位
		expect(deleteSelectionCommand(proj, { kind: 'meta', partIdx: 0, field: 'footerNote' })).toBe(true);
		expect(proj.meta.footerNote).toBeUndefined();
		expect(deleteSelectionCommand(proj, { kind: 'meta', partIdx: 0, field: 'subtitle' })).toBe(true);
		expect(proj.meta.subtitle).toBeUndefined();
	});

	it('tracks measure number anchor offsets across reflow/insert/delete and separates lineStart/lineEnd base vectors', () => {
		const proj = makeEditProject();
		expect(insertMeasureCommand(proj, 2)).toBe(true);
		expect(insertMeasureCommand(proj, 3)).toBe(true);
		proj.parts[0]!.measures[1]!.sysBreak = true; // m.2 為第 2 行行首
		proj.parts[0]!.measures[2]!.sysBreak = true; // m.3 為第 3 行行首
		const history = new EditorHistory();

		// 單獨移動 m.2 小節號錨點
		history.record(proj);
		expect(moveMeasureNumberAnchorCommand(proj, 0, 2, { dx: 7.5, dy: -4 })).toBe(true);
		expect(proj.parts[0]!.measures[1]!.measureNoOffset).toEqual({ dx: 7.5, dy: -4 });

		// Alt 移動全部基準向量（lineStart），不覆蓋個別微調差距，且不影響 lineEnd
		history.record(proj);
		expect(moveMeasureNumberBaseOffsetCommand(proj, { dx: 10, dy: -2 })).toBe(true);
		expect(proj.layout.measureNoOffset).toEqual({ lineStart: { dx: 10, dy: -2 } });
		expect(proj.parts[0]!.measures[1]!.measureNoOffset).toEqual({ dx: 7.5, dy: -4 });

		// 切到 lineEnd 調整基準向量，lineStart 基準向量獨立保留
		proj.layout.measureNoPosition = 'lineEnd';
		expect(moveMeasureNumberBaseOffsetCommand(proj, { dx: -8, dy: -5 })).toBe(true);
		expect(proj.layout.measureNoOffset).toEqual({
			lineStart: { dx: 10, dy: -2 },
			lineEnd: { dx: -8, dy: -5 },
		});

		// 在第 1 小節後插入小節：原本 m.2 順移成 m.3，錨點偏移跟著走
		proj.layout.measureNoPosition = 'lineStart';
		expect(insertMeasureCommand(proj, 1)).toBe(true);
		expect(proj.parts[0]!.measures.find((m) => m.no === 3)?.measureNoOffset).toEqual({ dx: 7.5, dy: -4 });
		// 刪回第 2 小節：還原回 m.2
		expect(deleteMeasureCommand(proj, 2)).toBe(true);
		expect(proj.parts[0]!.measures.find((m) => m.no === 2)?.measureNoOffset).toEqual({ dx: 7.5, dy: -4 });

		// 重新斷行讓 m.2 暫時進入行中不顯示：資料上仍保留，切回行首時再現
		proj.layout.lineBreakMode = 'fixed';
		proj.layout.barsPerLine = 4;
		const midSvg = renderPartPagesSvg(proj, 0)[0]!;
		expect(midSvg).not.toContain('data-select-type="measureNo" data-measure-no="2"');
		expect(proj.parts[0]!.measures.find((m) => m.no === 2)?.measureNoOffset).toEqual({ dx: 7.5, dy: -4 });

		proj.layout.lineBreakMode = 'source';
		const backSvg = renderPartPagesSvg(proj, 0)[0]!;
		// base 56 + lineStart base 10 + anchor 7.5 = 73.5
		expect(backSvg).toMatch(/data-select-type="measureNo" data-measure-no="2"[^>]*>.*?<text x="73\.5" /);

		// Undo 基準向量移動：回到只剩個別 m.2 偏移
		const undone = history.undo(proj)!;
		expect(undone.layout.measureNoOffset).toBeUndefined();
		expect(undone.parts[0]!.measures.find((m) => m.no === 2)?.measureNoOffset).toEqual({ dx: 7.5, dy: -4 });
		const redone = history.redo(undone)!;
		expect(redone.layout.measureNoOffset).toEqual({
			lineStart: { dx: 10, dy: -2 },
			lineEnd: { dx: -8, dy: -5 },
		});
	});

	it('nudges measure numbers by arrow keys / Alt+arrows and resets single or all positions safely', () => {
		const proj = makeEditProject();
		proj.parts.push({
			id: 'p2',
			name: '伴奏',
			octaveBase: 'C4',
			octaveShift: 0,
			jianpuKey: [{ from: 1, mode: 'follow' }],
			measures: proj.parts[0]!.measures.map((m) => ({
				...m,
				measureNoOffset: { dx: 9, dy: 9 },
			})),
		});
		const history = new EditorHistory();
		const sel: EditorSelection = { kind: 'measureNo', partIdx: 0, measureNo: 2 };

		// 方向鍵微調單小節錨點（1pt 與 5pt）
		history.record(proj);
		expect(nudgeMeasureNumberCommand(proj, sel, 1, -5, 'anchor')).toBe(true);
		expect(proj.parts[0]!.measures[1]!.measureNoOffset).toEqual({ dx: 1, dy: -5 });

		// Alt + 方向鍵調整基準向量（lineStart），同時 lineEnd 獨立存在
		proj.layout.measureNoOffset = { lineStart: { dx: 2, dy: 0 }, lineEnd: { dx: 15, dy: 4 } };
		expect(nudgeMeasureNumberCommand(proj, sel, -5, 1, 'base')).toBe(true);
		expect(proj.layout.measureNoOffset).toEqual({
			lineStart: { dx: -3, dy: 1 },
			lineEnd: { dx: 15, dy: 4 },
		});

		// Delete 清除單一錨點（不刪除小節號），若無偏移則回傳 false 不產生多餘變更
		expect(deleteSelectionCommand(proj, sel)).toBe(true);
		expect(proj.parts[0]!.measures[1]!.measureNoOffset).toBeUndefined();
		expect(deleteSelectionCommand(proj, sel)).toBe(false);

		// 重設單一與全部（僅歸零目前模式基準向量與目前分部所有錨點，不影響另一模式與另一分部）
		expect(
			nudgeMeasureNumberCommand(proj, { kind: 'measureNo', partIdx: 0, measureNo: 1 }, 3, 4, 'anchor'),
		).toBe(true);
		expect(resetMeasureNumberOffsetCommand(proj, 0, 1)).toBe(true);
		expect(proj.parts[0]!.measures[0]!.measureNoOffset).toBeUndefined();

		expect(nudgeMeasureNumberCommand(proj, sel, 6, 6, 'anchor')).toBe(true);
		history.record(proj);
		expect(resetAllMeasureNumberOffsetsCommand(proj, 0)).toBe(true);
		expect(proj.parts[0]!.measures.some((m) => Boolean(m.measureNoOffset))).toBe(false);
		expect(proj.layout.measureNoOffset?.lineStart).toBeUndefined();
		expect(proj.layout.measureNoOffset?.lineEnd).toEqual({ dx: 15, dy: 4 });
		expect(proj.parts[1]!.measures[0]!.measureNoOffset).toEqual({ dx: 9, dy: 9 });
		expect(resetAllMeasureNumberOffsetsCommand(proj, 0)).toBe(false);

		const undoneReset = history.undo(proj)!;
		expect(undoneReset.parts[0]!.measures[1]!.measureNoOffset).toEqual({ dx: 6, dy: 6 });
		expect(undoneReset.layout.measureNoOffset?.lineStart).toEqual({ dx: -3, dy: 1 });

		// 隱藏模式下不允許靜默修改或清除小節號錨點
		proj.layout.measureNoPosition = 'none';
		expect(
			nudgeMeasureNumberCommand(proj, { kind: 'measureNo', partIdx: 0, measureNo: 1 }, 1, 1, 'anchor'),
		).toBe(false);
		expect(deleteSelectionCommand(proj, { kind: 'measureNo', partIdx: 0, measureNo: 1 })).toBe(false);
	});
});

describe('空小節佔位 0 時值與附點編輯', () => {
	it('選取空小節佔位 0 增減時值或切換附點時，會自動具象化為實體休止符', () => {
		const proj = makeEditProject();
		expect(insertMeasureCommand(proj, 1)).toBe(true);
		const emptySel: EditorSelection = {
			kind: 'pitch',
			partIdx: 0,
			measureNo: 2,
			voiceIdx: 0,
			eventIdx: 0,
			pitchIdx: 0,
		};
		expect(proj.parts[0]!.measures[1]!.voices[0]!.events).toHaveLength(0);

		expect(stepDurationCommand(proj, emptySel, -1)).toBe(true);
		expect(proj.parts[0]!.measures[1]!.voices[0]!.events).toHaveLength(1);
		expect(proj.parts[0]!.measures[1]!.voices[0]!.events[0]).toMatchObject({
			type: 'rest',
			duration: '8',
			dots: 0,
		});

		// 清空後測試加長時值 (+1 -> '2') 與附點
		proj.parts[0]!.measures[1]!.voices[0]!.events = [];
		expect(stepDurationCommand(proj, emptySel, 1)).toBe(true);
		expect(proj.parts[0]!.measures[1]!.voices[0]!.events[0]).toMatchObject({
			type: 'rest',
			duration: '2',
			dots: 0,
		});

		proj.parts[0]!.measures[1]!.voices[0]!.events = [];
		expect(toggleDotCommand(proj, emptySel)).toBe(true);
		expect(proj.parts[0]!.measures[1]!.voices[0]!.events[0]).toMatchObject({
			type: 'rest',
			duration: '4',
			dots: 1,
		});
	});
});

describe('偏移向量的共用寫入規則', () => {
	it('夾限到 ±400 並四捨五入到小數一位', () => {
		const proj = makeEditProject();
		expect(moveMeasureNumberAnchorCommand(proj, 0, 1, { dx: 500.04, dy: -999 })).toBe(true);
		expect(proj.parts[0]!.measures[0]!.measureNoOffset).toEqual({ dx: 400, dy: -400 });
	});

	it('與舊值相同（經四捨五入後）時不變', () => {
		const proj = makeEditProject();
		expect(moveMeasureNumberAnchorCommand(proj, 0, 1, { dx: 1.2, dy: 3 })).toBe(true);
		expect(moveMeasureNumberAnchorCommand(proj, 0, 1, { dx: 1.23, dy: 3.04 })).toBe(false);
	});

	it('全為 0 時清除欄位；本來就沒有欄位時回傳 false', () => {
		const proj = makeEditProject();
		expect(moveMeasureNumberAnchorCommand(proj, 0, 1, { dx: 0, dy: 0 })).toBe(false);
		expect(moveMeasureNumberAnchorCommand(proj, 0, 1, { dx: 2, dy: 2 })).toBe(true);
		expect(moveMeasureNumberAnchorCommand(proj, 0, 1, { dx: 0, dy: 0 })).toBe(true);
		expect(proj.parts[0]!.measures[0]!.measureNoOffset).toBeUndefined();
	});

	it('清除最後一段歌詞偏移時，整個 lyricOffsets 欄位一併移除', () => {
		const proj = makeEditProject();
		expect(moveLyricVerseOffsetCommand(proj, 1, { dx: 2, dy: 2 })).toBe(true);
		expect(moveLyricVerseOffsetCommand(proj, 1, { dx: 0, dy: 0 })).toBe(true);
		expect(proj.layout.lyricOffsets).toBeUndefined();
	});
});
