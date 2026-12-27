import type { Workspace } from './workspace';
import { describe, expect, it } from 'vitest';
import { mergeIncomingPartsIntoProject } from './multipart';
import type { PlaybackCursorSlice, PlaybackTimeline, PlayerState } from './playback';
import type { JianpuProject } from './types';
import { createWorkspace } from './workspace';

function makeWorkspaceTestProject(): JianpuProject {
	return {
		format: 'jianpu-project',
		version: 1,
		meta: { title: '工作區測試', composer: '測試', source: 'ws.enc', sourceApp: 'Encore' },
		global: {
			measures: [
				{
					no: 1,
					time: [4, 4],
					key: 0,
					tempo: { beat: 'quarter', bpm: 120 },
					barLeft: 'normal',
					barRight: 'normal',
					volta: null,
					section: null,
				},
				{
					no: 2,
					time: [4, 4],
					key: 0,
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
				name: '主旋律',
				octaveBase: 'C4',
				octaveShift: 0,
				jianpuKey: [{ from: 1, mode: 'follow' }],
				measures: [
					{
						no: 1,
						multiRest: null,
						voices: [
							{
								events: [
									{
										type: 'note',
										pitches: [{ step: 'C', octave: 4, alter: 0 }],
										duration: '4',
										dots: 0,
										tuplet: null,
										tieStart: false,
										slurStart: [],
										slurEnd: [],
										articulations: [],
										ornaments: [],
										tremolo: 0,
										techniques: [],
										lyrics: [{ verse: 1, text: '舊', syllabic: 'single' }],
										grace: false,
									},
									{
										type: 'note',
										pitches: [{ step: 'D', octave: 4, alter: 0 }],
										duration: '4',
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
									},
									{
										type: 'note',
										pitches: [{ step: 'E', octave: 4, alter: 0 }],
										duration: '2',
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
									},
								],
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
								events: [
									{
										type: 'note',
										pitches: [{ step: 'G', octave: 4, alter: 0 }],
										duration: '1',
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
									},
								],
							},
						],
						dynamics: [],
						texts: [],
					},
				],
			},
		],
		texts: [],
		styles: {},
		layout: {
			paper: 'A4',
			orientation: 'portrait',
			lineBreakMode: 'source',
			measureNoPosition: 'lineStart',
		},
	};
}

describe('Workspace deepened module', () => {
	it('runs selection, shift-range, keyboard shortcuts, and undo/redo without any DOM host', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject(), { pathLabel: 'test.json' });
		expect(ws.getSnapshot().pagesSvg.length).toBe(1);

		const firstPitch = {
			kind: 'pitch' as const,
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 0,
			pitchIdx: 0,
		};
		ws.click(firstPitch);
		expect(ws.getSnapshot().playStartMeasureNo).toBe(1);

		// Shift+Click 跨顆選取 0..1，再按 S 加圓滑線
		ws.click({ ...firstPitch, eventIdx: 1 }, { shift: true });
		expect(ws.getSnapshot().selection).toMatchObject({ kind: 'pitch', range: [0, 1], anchorIdx: 0 });
		const slurKey = ws.pressKey({ key: 's', code: 'KeyS' });
		expect(slurKey).toEqual({ handled: true, mutated: true });
		expect(ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events[0]!.slurStart.length).toBe(1);
		expect(ws.getSnapshot().canUndo).toBe(true);

		expect(ws.undo()).toBe(true);
		expect(ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events[0]!.slurStart).toEqual([]);
		expect(ws.redo()).toBe(true);
		expect(ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events[0]!.slurStart.length).toBe(1);
	});

	it('每行固定小節數放不下時提供提示資料，換行後清除', () => {
		const project = makeWorkspaceTestProject();
		const template = project.parts[0]!.measures[0]!.voices[0]!.events[0]!;
		const events = Array.from({ length: 60 }, () => ({
			...structuredClone(template),
			duration: '16' as const,
		}));
		for (const m of project.parts[0]!.measures) m.voices = [{ events: structuredClone(events) }];
		project.layout = { ...project.layout, lineBreakMode: 'fixed', barsPerLine: 2 };
		const ws = createWorkspace();
		ws.loadProject(project);
		expect(ws.getSnapshot().crowdedLines).toEqual([{ firstMeasureNo: 1, lastMeasureNo: 2 }]);
		ws.setViewMode('score');
		expect(ws.getSnapshot().crowdedLines).toHaveLength(1);
		ws.mutate((proj) => {
			for (const m of proj.parts[0]!.measures) m.voices[0]!.events.length = 4;
			return true;
		});
		expect(ws.getSnapshot().crowdedLines).toEqual([]);
	});

	it('handles inline lyric stepping across notes and verses', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		const lyricSel = { kind: 'lyric' as const, partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 0, verse: 1 };
		const opened = ws.doubleClick(lyricSel);
		expect(opened).toMatchObject({ kind: 'lyric', verse: 1, value: '舊' });

		// 輸入 '春-' 並跳下一音符，再輸入 '花' 切換下一段歌詞，最後寫入 '詞' 關閉
		const next1 = ws.commitInlineEdit('春-', 'stepNext');
		expect(next1).toMatchObject({ kind: 'lyric', verse: 1, sel: { eventIdx: 1 } });

		const next2 = ws.commitInlineEdit('花', 'nextVerse');
		expect(next2).toMatchObject({ kind: 'lyric', verse: 2, sel: { eventIdx: 1 } });

		const closed = ws.commitInlineEdit('副', 'close');
		expect(closed).toBeNull();

		const evs = ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events;
		expect(evs[0]!.lyrics[0]).toMatchObject({ text: '春', syllabic: 'begin' });
		expect(evs[1]!.lyrics.map((l) => `${l.verse}:${l.text}`)).toEqual(['1:花', '2:副']);
	});

	it('handles pointer drag thresholds, Alt base-offset mode, and commitDrag', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());

		// 位移 <= 4px 不觸發預覽也不提交
		expect(
			ws.beginDrag({
				target: { kind: 'measureNo', mode: 'anchor', partIdx: 0, measureNo: 1 },
				startClientX: 100,
				startClientY: 100,
				scaleX: 1,
				scaleY: 1,
			}),
		).toBe(true);
		expect(ws.moveDrag(102, 102)).toBeNull();
		expect(ws.endDrag(102, 102)).toBe(false);

		// 位移 > 4px 觸發預覽並於放開時寫入小節號基準向量
		ws.beginDrag({
			target: { kind: 'measureNo', mode: 'base', partIdx: 0, measureNo: 1 },
			startClientX: 10,
			startClientY: 20,
			scaleX: 0.5,
			scaleY: 0.5,
		});
		const preview = ws.moveDrag(30, 40);
		expect(preview).toEqual({ selector: '.selectable[data-select-type="measureNo"]', dxSvg: 10, dySvg: 10 });
		expect(ws.endDrag(30, 40)).toBe(true);
		expect(ws.getSnapshot().project!.layout.measureNoOffset?.lineStart).toEqual({ dx: 10, dy: 10 });

		// 放開後緊接的 click 會被吞掉，不會清空選取
		ws.click(null);
		expect(ws.getSnapshot().selection).toEqual({ kind: 'measureNo', partIdx: 0, measureNo: 1 });

		// commitDrag 測試單顆歌詞位移
		expect(
			ws.commitDrag(
				{ kind: 'lyric', mode: 'anchor', partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 0, verse: 1 },
				{ dx: 6, dy: -4 },
			),
		).toBe(true);
		expect(ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics[0]!.offset).toEqual({
			dx: 6,
			dy: -4,
		});
	});

	it('從右鍵選單設定、修改與刪除和弦名稱，並支援復原', () => {
		const prompts: Array<string | null> = ['Am7', null, 'D/F♯'];
		const initials: string[] = [];
		const ws = createWorkspace({
			promptText: (_title, initial) => {
				initials.push(initial);
				return prompts.shift() ?? null;
			},
		});
		ws.loadProject(makeWorkspaceTestProject());
		const target = { partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 0 };
		const chordName = (): string | undefined =>
			ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events[0]!.chordName;
		const open = (kind: 'pitch' | 'chordName') =>
			ws.openContextMenu({
				partIdx: 0,
				measureNo: 1,
				hit: kind === 'pitch' ? { kind, pitchIdx: 0, ...target } : { kind, ...target },
			})!;

		expect(open('pitch').availability.chordName).toBe(true);
		expect(ws.executeContextAction({ type: 'editChordName' })).toBe(true);
		expect(chordName()).toBe('Am7');
		expect(ws.getSnapshot().pagesSvg.join('')).toContain('>Am7<');

		// 取消輸入時不變更
		open('chordName');
		expect(ws.executeContextAction({ type: 'editChordName' })).toBe(false);
		expect(chordName()).toBe('Am7');
		open('chordName');
		expect(ws.executeContextAction({ type: 'editChordName' })).toBe(true);
		expect(chordName()).toBe('D/F#');
		expect(initials).toEqual(['', 'Am7', 'Am7']);

		open('chordName');
		expect(ws.executeContextAction({ type: 'deleteSelection' })).toBe(true);
		expect(chordName()).toBeUndefined();
		ws.undo();
		expect(chordName()).toBe('D/F#');
	});

	it('雙擊和弦名稱直接修改，保留空白與位置，留空清除', () => {
		const ws = createWorkspace();
		const project = makeWorkspaceTestProject();
		const source = project.parts[0]!.measures[0]!.voices[0]!.events[0]!;
		source.chordName = 'Am';
		source.chordNameOffset = { dx: 3, dy: -2 };
		ws.loadProject(project);
		const target = { kind: 'chordName', partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 0 } as const;
		const event = () => ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events[0]!;

		expect(ws.doubleClick(target)).toMatchObject({ kind: 'text', value: 'Am' });
		ws.commitInlineEdit('Am7      D/F♯');
		expect(event()).toMatchObject({ chordName: 'Am7      D/F#', chordNameOffset: { dx: 3, dy: -2 } });
		expect(ws.getSnapshot().inlineEdit).toBeNull();

		expect(ws.doubleClick(target)).toMatchObject({ value: 'Am7      D/F#' });
		ws.commitInlineEdit('');
		expect(event().chordName).toBeUndefined();
		ws.undo();
		expect(event().chordName).toBe('Am7      D/F#');
	});

	it('以滑鼠拖動、方向鍵微調與重設和弦名稱位置，並支援復原', () => {
		const ws = createWorkspace();
		const project = makeWorkspaceTestProject();
		project.parts[0]!.measures[0]!.voices[0]!.events[0]!.chordName = 'Am';
		ws.loadProject(project);
		const target = { kind: 'chordName', partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 0 } as const;
		const offset = () =>
			ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events[0]!.chordNameOffset;

		expect(
			ws.beginDrag({
				target: { kind: 'mark', sel: target },
				startClientX: 100,
				startClientY: 100,
				scaleX: 0.5,
				scaleY: 0.5,
			}),
		).toBe(true);
		expect(ws.moveDrag(120, 90)).toMatchObject({ dxSvg: 10, dySvg: -5 });
		expect(ws.endDrag(120, 90)).toBe(true);
		expect(offset()).toEqual({ dx: 10, dy: -5 });
		// 再次拖動從目前位置累加
		expect(ws.commitDrag({ kind: 'mark', sel: target }, { dx: 2, dy: 1 })).toBe(true);
		expect(offset()).toEqual({ dx: 12, dy: -4 });
		expect(ws.pressKey('ArrowLeft')).toEqual({ handled: true, mutated: true });
		expect(offset()).toEqual({ dx: 11, dy: -4 });

		const menu = ws.openContextMenu({ partIdx: 0, measureNo: 1, hit: target })!;
		expect(menu.availability.resetMark).toBe(true);
		expect(ws.executeContextAction({ type: 'resetMark' })).toBe(true);
		expect(offset()).toBeUndefined();
		ws.undo();
		expect(offset()).toEqual({ dx: 11, dy: -4 });
	});

	it('拖動、微調與重設力度位置，不影響音符與其他力度', () => {
		const ws = createWorkspace();
		const project = makeWorkspaceTestProject();
		project.parts[0]!.measures[0]!.dynamics = [
			{ at: 0, text: 'fp' },
			{ at: 1, text: 'ff' },
		];
		ws.loadProject(project);
		const sel = { kind: 'text', partIdx: 0, measureNo: 1, source: 'dynamics', index: 0 } as const;
		const dynamics = () => ws.getSnapshot().project!.parts[0]!.measures[0]!.dynamics;
		const split = (): { dynamic: string; rest: string } => {
			const svg = ws.getSnapshot().pagesSvg.join('').replaceAll(' is-selected', '');
			const dynamic = /<g [^>]*data-text-source="dynamics" data-index="0".*?<\/g>/.exec(svg)![0];
			return { dynamic, rest: svg.replace(dynamic, '') };
		};
		const before = split();

		expect(
			ws.beginDrag({ target: { kind: 'mark', sel }, startClientX: 0, startClientY: 0, scaleX: 1, scaleY: 1 }),
		).toBe(true);
		expect(ws.moveDrag(9, 6)!.selector).toContain('data-text-source="dynamics"');
		expect(ws.endDrag(9, 6)).toBe(true);
		expect(dynamics()).toEqual([
			{ at: 0, text: 'fp', offset: { dx: 9, dy: 6 } },
			{ at: 1, text: 'ff' },
		]);
		const after = split();
		expect(after.dynamic).not.toBe(before.dynamic);
		expect(after.rest).toBe(before.rest);

		expect(ws.pressKey('ArrowUp')).toEqual({ handled: true, mutated: true });
		expect(dynamics()[0]!.offset).toEqual({ dx: 9, dy: 5 });
		expect(ws.openContextMenu({ partIdx: 0, measureNo: 1, hit: sel })!.availability.resetMark).toBe(true);
		expect(ws.executeContextAction({ type: 'resetMark' })).toBe(true);
		expect(split()).toEqual(before);
		ws.undo();
		expect(dynamics()[0]!.offset).toEqual({ dx: 9, dy: 5 });
	});

	it('總譜中拖動記號時，預覽只移動該分部的記號', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		const project = structuredClone(ws.getSnapshot().project!);
		project.parts[0]!.measures[0]!.dynamics = [{ at: 0, text: 'p' }];
		ws.loadProject(project);
		ws.setViewMode('score');
		const sel = { kind: 'text', partIdx: 0, measureNo: 1, source: 'dynamics', index: 0 } as const;
		ws.beginDrag({ target: { kind: 'mark', sel }, startClientX: 0, startClientY: 0, scaleX: 1, scaleY: 1 });
		expect(ws.moveDrag(9, 6)!.selector).toMatch(/^\.score-part-row\[data-part-idx="0"\] /);
	});

	it('computes context menu availability and executes prompt-driven skeleton/text actions cleanly', () => {
		const prompts: Array<string | null> = ['3/4', '標註文字'];
		const ws = createWorkspace({
			promptText: () => prompts.shift() ?? null,
		});
		ws.loadProject(makeWorkspaceTestProject());

		const menu = ws.openContextMenu({
			partIdx: 0,
			measureNo: 1,
			hit: { kind: 'pitch', partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 0, pitchIdx: 0 },
		});
		expect(menu).not.toBeNull();
		expect(menu!.availability.pitch).toBe(true);
		expect(menu!.availability.measure).toBe(true);
		expect(menu!.availability.lyric).toBe(true);

		expect(ws.executeContextAction({ type: 'skeleton', field: 'time' })).toBe(true);
		expect(ws.getSnapshot().project!.global.measures[0]!.time).toEqual([3, 4]);

		// 插入文字模式透過 promptText 寫入小節錨定文字
		expect(ws.toggleInsertTextMode()).toBe(true);
		const clickRes = ws.click(null, {
			place: {
				partIdx: 0,
				measureNo: 1,
				pageNo: 1,
				svgX: 110,
				svgY: 130,
				pageW: 595,
				pageH: 842,
				at0X: 100,
				baselineY: 140,
			},
		});
		expect(clickRes.insertedText).toBe(true);
		expect(ws.getSnapshot().project!.texts[0]).toMatchObject({
			anchor: 'measure',
			part: 'p1',
			measure: 1,
			dx: 10,
			dy: -10,
			text: '標註文字',
		});
	});

	it('synchronizes playback cursors and stops playback on edit', () => {
		let curState: PlayerState = 'stopped';
		let cursorCb: ((slices: PlaybackCursorSlice[]) => void) | null = null;
		let stateCb: ((s: PlayerState) => void) | null = null;
		let stoppedCount = 0;

		const ws = createWorkspace({
			playback: {
				getState: () => curState,
				play(_tl: PlaybackTimeline, onCursor, onStateChange) {
					curState = 'playing';
					cursorCb = onCursor;
					stateCb = onStateChange;
				},
				pause() {
					curState = 'paused';
					stateCb?.('paused');
				},
				resume() {
					curState = 'playing';
					stateCb?.('playing');
				},
				stop() {
					stoppedCount += 1;
					curState = 'stopped';
				},
			},
		});

		ws.loadProject(makeWorkspaceTestProject());
		expect(ws.togglePlayback({ scope: 'part', startMeasureNo: 1 })).toBe('playing');
		cursorCb!([{ partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 0, startSec: 0, endSec: 0.5 }]);
		expect(ws.getSnapshot().playingJianpuSelectors).toEqual([
			'.selectable[data-select-type="pitch"][data-measure-no="1"][data-voice-idx="0"][data-event-idx="0"]',
		]);

		// 任何改譜動作必先停止播放
		const prevStopped = stoppedCount;
		ws.click({ kind: 'pitch', partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 0, pitchIdx: 0 });
		ws.pressKey('a');
		expect(stoppedCount).toBeGreaterThan(prevStopped);
		expect(ws.getSnapshot().playbackState).toBe('stopped');

		// 快捷鍵 M/F 與右鍵動作切換強音保持 marcato 及延長記號 fermata（含復原）
		expect(ws.pressKey('m').mutated).toBe(true);
		expect(ws.pressKey('f').mutated).toBe(true);
		expect(ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events[0]!.articulations).toEqual(
			expect.arrayContaining(['marcato', 'fermata']),
		);
		expect(ws.executeContextAction({ type: 'art', attr: 'marcato' })).toBe(true);
		expect(ws.executeContextAction({ type: 'art', attr: 'fermata' })).toBe(true);
		expect(
			ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events[0]!.articulations,
		).not.toContain('marcato');
		expect(
			ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events[0]!.articulations,
		).not.toContain('fermata');
		expect(ws.undo()).toBe(true);
		expect(ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events[0]!.articulations).toContain(
			'fermata',
		);
	});

	it('合併匯入分部時於分譜／總譜畫面同步呈現小節錨定文字，且支援 undo／redo 還原', () => {
		const ws = createWorkspace();
		const base = makeWorkspaceTestProject();
		ws.loadProject(base);

		const incoming = makeWorkspaceTestProject();
		incoming.parts[0]!.name = '第二分部';
		incoming.texts.push(
			{
				anchor: 'measure',
				part: 'p1',
				measure: 2,
				at: 0,
				dx: 0,
				dy: -16,
				text: '高音換氣',
				class: 'inserted',
				size: null,
			},
			{
				anchor: 'page',
				page: 1,
				x: 0.5,
				y: 0.9,
				text: '額外頁尾',
				class: 'inserted',
				size: null,
			},
		);

		expect(ws.mutate((proj) => mergeIncomingPartsIntoProject(proj, incoming).length > 0)).toBe(true);
		const afterMerge = ws.getSnapshot().project!;
		expect(afterMerge.parts).toHaveLength(2);
		const mergedPartId = afterMerge.parts[1]!.id;
		expect(mergedPartId).not.toBe('p1');
		expect(afterMerge.texts).toEqual([
			expect.objectContaining({ anchor: 'measure', part: mergedPartId, text: '高音換氣' }),
		]);

		// 分譜與總譜畫面同步呈現該附註文字，原分部不混入
		ws.setActivePart(1);
		expect(ws.getSnapshot().pagesSvg[0]!).toContain('高音換氣');
		ws.setActivePart(0);
		expect(ws.getSnapshot().pagesSvg[0]!).not.toContain('高音換氣');
		ws.setViewMode('score');
		expect(ws.getSnapshot().pagesSvg[0]!).toContain('高音換氣');

		// 復原與重做皆完整同步分部、文字與畫面
		expect(ws.undo()).toBe(true);
		expect(ws.getSnapshot().project!.parts).toHaveLength(1);
		expect(ws.getSnapshot().project!.texts).toEqual([]);
		expect(ws.getSnapshot().pagesSvg[0]!).not.toContain('高音換氣');

		expect(ws.redo()).toBe(true);
		expect(ws.getSnapshot().project!.parts).toHaveLength(2);
		expect(ws.getSnapshot().project!.texts).toEqual([
			expect.objectContaining({ anchor: 'measure', part: mergedPartId, text: '高音換氣' }),
		]);
		expect(ws.getSnapshot().pagesSvg[0]!).toContain('高音換氣');
	});
});

describe('總譜組譜表行距的拖動', () => {
	const rowStartBarline = { kind: 'barline' as const, partIdx: 0, measureNo: 1, side: 'left' as const };

	it('總譜中每組第一個小節的左側線上下拖動，改寫組譜表行距', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		ws.setViewMode('score');
		expect(
			ws.beginDrag({ target: rowStartBarline, startClientX: 100, startClientY: 100, scaleX: 1, scaleY: 1 }),
		).toBe(true);
		expect(ws.moveDrag(100, 130)).not.toBeNull();
		expect(ws.endDrag(100, 130)).toBe(true);
		expect(ws.getSnapshot().project!.layout.scoreRowGaps).toEqual({ 1: 30 });
	});

	it('分譜中列首小節線上下拖動，改寫該分部的分譜行距，不改動總譜行距', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		ws.setViewMode('part');
		expect(
			ws.beginDrag({ target: rowStartBarline, startClientX: 100, startClientY: 100, scaleX: 1, scaleY: 1 }),
		).toBe(true);
		ws.moveDrag(100, 130);
		ws.endDrag(100, 130);
		expect(ws.getSnapshot().project!.parts[0]!.partRowGaps).toEqual({ 1: 30 });
		expect(ws.getSnapshot().project!.layout.scoreRowGaps).toBeUndefined();
	});

	it('分譜大譜表：第二行列首小節線拖動，只改該分部的組內行距', () => {
		const project = makeWorkspaceTestProject();
		project.parts.push({ ...structuredClone(project.parts[0]!), id: 'p2', name: '二' });
		project.parts[0]!.grandStaffId = 'g';
		project.parts[1]!.grandStaffId = 'g';
		const ws = createWorkspace();
		ws.loadProject(project);
		ws.setViewMode('part');
		const second = { kind: 'barline' as const, partIdx: 1, measureNo: 1, side: 'left' as const };
		expect(ws.beginDrag({ target: second, startClientX: 100, startClientY: 100, scaleX: 1, scaleY: 1 })).toBe(
			true,
		);
		ws.moveDrag(100, 130);
		ws.endDrag(100, 130);
		expect(ws.getSnapshot().project!.parts[1]!.partInnerRowGaps).toEqual({ 1: 30 });
		expect(ws.getSnapshot().project!.parts[0]!.partInnerRowGaps).toBeUndefined();
		expect(ws.getSnapshot().project!.layout.scoreInnerRowGaps).toBeUndefined();
	});

	it('總譜中第二個分部的列首小節線拖動，改寫組內行距', () => {
		const project = makeWorkspaceTestProject();
		project.parts.push({ ...structuredClone(project.parts[0]!), id: 'p2', name: '二' });
		const ws = createWorkspace();
		ws.loadProject(project);
		ws.setViewMode('score');
		const second = { kind: 'barline' as const, partIdx: 1, measureNo: 1, side: 'left' as const };
		expect(ws.beginDrag({ target: second, startClientX: 100, startClientY: 100, scaleX: 1, scaleY: 1 })).toBe(
			true,
		);
		ws.moveDrag(100, 130);
		ws.endDrag(100, 130);
		expect(ws.getSnapshot().project!.layout.scoreInnerRowGaps).toEqual({ '1:1': 30 });
		expect(ws.getSnapshot().project!.layout.scoreRowGaps).toBeUndefined();
	});
});

describe('插入模式（票 01）', () => {
	it('按 Insert 切換插入模式，狀態列顯示目前狀態，且不改動樂譜', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		const before = JSON.stringify(ws.getSnapshot().project);
		expect(ws.getSnapshot().insertMode).toBe(false);

		expect(ws.pressKey('Insert')).toEqual({ handled: true, mutated: false });
		expect(ws.getSnapshot().insertMode).toBe(true);
		expect(ws.getSnapshot().statusMessage).toContain('插入模式');

		ws.pressKey('Insert');
		expect(ws.getSnapshot().insertMode).toBe(false);
		expect(JSON.stringify(ws.getSnapshot().project)).toBe(before);
	});
});

describe('插入模式的 0–7（票 02–06）', () => {
	const eventsOf = (ws: Workspace, no = 1) =>
		ws.getSnapshot().project!.parts[0]!.measures[no - 1]!.voices[0]!.events;
	const noteSel = (eventIdx: number, measureNo = 1) => ({
		kind: 'pitch' as const,
		partIdx: 0,
		measureNo,
		voiceIdx: 0,
		eventIdx,
		pitchIdx: 0,
	});

	it('票 02：插入模式選音符按 5，在其後插入音高 5 的音，時值沿用被選音符', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		ws.click(noteSel(0));
		const ref = eventsOf(ws)[0]!;
		const count = eventsOf(ws).length;
		ws.pressKey('Insert');
		expect(ws.pressKey('5').mutated).toBe(true);
		expect(eventsOf(ws).length).toBe(count + 1);
		expect(eventsOf(ws)[0]).toEqual(ref);
		expect(eventsOf(ws)[1]!.type).toBe('note');
		expect(eventsOf(ws)[1]!.pitches[0]!.step).toBe('G');
		expect(eventsOf(ws)[1]!.duration).toBe(ref.duration);
	});

	it('票 02：插入模式選音符按 0，插入休止', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		ws.click(noteSel(0));
		ws.pressKey('Insert');
		ws.pressKey('0');
		expect(eventsOf(ws)[1]!.type).toBe('rest');
	});

	it('票 05：插入後選取移到新音，連續按數字可以往後輸入', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		ws.click(noteSel(0));
		ws.pressKey('Insert');
		ws.pressKey('1');
		expect(ws.getSnapshot().selection).toMatchObject({ kind: 'pitch', eventIdx: 1 });
		ws.pressKey('2');
		expect(eventsOf(ws)[2]!.type).toBe('note');
	});

	it('票 03：插入模式選小節按 4，插在該小節的末尾，時值為四分音符', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		ws.setMeasureSelection({ partIdxs: [0], fromNo: 2, toNo: 2, anchorNo: 2, focusNo: 2 });
		const count = eventsOf(ws, 2).length;
		ws.pressKey('Insert');
		expect(ws.pressKey('4').mutated).toBe(true);
		expect(eventsOf(ws, 2).length).toBe(count + 1);
		expect(eventsOf(ws, 2)[count]!.duration).toBe('4');
	});

	it('票 04：插入模式未選取按 3 不動作，狀態列提示先點選', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		ws.pressKey('Insert');
		const before = JSON.stringify(ws.getSnapshot().project);
		expect(ws.pressKey('3').mutated).toBe(false);
		expect(JSON.stringify(ws.getSnapshot().project)).toBe(before);
		expect(ws.getSnapshot().statusMessage).toContain('請先點選');
	});

	it('票 06：非插入模式選音符按 3 改音高，0 為休止，不新增音符', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		ws.click(noteSel(0));
		const count = eventsOf(ws).length;
		ws.pressKey('3');
		expect(eventsOf(ws).length).toBe(count);
		expect(eventsOf(ws)[0]!.pitches[0]!.step).toBe('E');
		ws.pressKey('0');
		expect(eventsOf(ws)[0]!.type).toBe('rest');
	});

	it('票 06：非插入模式選小節按數字不動作', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		ws.setMeasureSelection({ partIdxs: [0], fromNo: 2, toNo: 2, anchorNo: 2, focusNo: 2 });
		const before = JSON.stringify(ws.getSnapshot().project);
		expect(ws.pressKey('5').mutated).toBe(false);
		expect(JSON.stringify(ws.getSnapshot().project)).toBe(before);
	});
});

describe('插入模式：空小節', () => {
	it('空小節選取時按 3 插入音高 3 的音，而不是休止', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		ws.mutate((proj) => {
			proj.parts[0]!.measures[0]!.voices[0]!.events.length = 0;
			return true;
		});
		ws.click({ kind: 'pitch', partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 0, pitchIdx: 0 });
		ws.pressKey('Insert');
		expect(ws.pressKey('3').mutated).toBe(true);
		const events = ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events;
		expect(events).toHaveLength(1);
		expect(events[0]!.type).toBe('note');
		expect(events[0]!.pitches[0]!.step).toBe('E');
	});
});

describe('後方插入多個小節與 Enter 手動換行', () => {
	it('後方插入 3 個小節時，全曲增加 3 小節，且插在指定小節之後', async () => {
		const { insertMeasuresAfterCommand } = await import('./skeleton-edit');
		const project = makeWorkspaceTestProject();
		const before = project.global.measures.length;
		expect(insertMeasuresAfterCommand(project, 1, 3)).toBe(true);
		expect(project.global.measures.length).toBe(before + 3);
		expect(project.global.measures.map((m) => m.no)).toEqual(
			Array.from({ length: before + 3 }, (_, i) => i + 1),
		);
	});

	it('選取小節時按 Enter 設定或取消手動換行', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		ws.setMeasureSelection({ partIdxs: [0], fromNo: 2, toNo: 2, anchorNo: 2, focusNo: 2 });
		expect(ws.pressKey('Enter').mutated).toBe(true);
		expect(ws.getSnapshot().project!.parts[0]!.measures[1]!.manualBreak).toBe(true);
	});
});

describe('歌詞分隔（票 01、02）', () => {
	/** 第一聲部依序的第一段歌詞；沒有歌詞的音符為空字串。 */
	const lyricTexts = (ws: Workspace): string[] =>
		ws
			.getSnapshot()
			.project!.parts[0]!.measures.flatMap((m) => m.voices[0]!.events)
			.map((ev) => ev.lyrics.find((ly) => ly.verse === 1)?.text ?? '');
	const firstSel = {
		kind: 'pitch' as const,
		partIdx: 0,
		measureNo: 1,
		voiceIdx: 0,
		eventIdx: 0,
		pitchIdx: 0,
	};
	const singableCount = (ws: Workspace): number =>
		ws.getSnapshot().project!.parts[0]!.measures.flatMap((m) => m.voices[0]!.events).length;

	it('票 01：Enter 把 / 分開的每段依序填入後面的音符，/ 不存入歌詞', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		ws.click(firstSel);
		ws.openInlineEdit(firstSel);
		ws.commitInlineEdit('甲/乙/丙', 'close');
		expect(lyricTexts(ws).slice(0, 3)).toEqual(['甲', '乙', '丙']);
		expect(lyricTexts(ws).join('')).not.toContain('/');
	});

	it('票 01：音符不夠時填到最後一個，剩下的留在輸入框並提示', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		const count = singableCount(ws);
		const segments = Array.from({ length: count + 2 }, (_, i) => `字${i + 1}`);
		ws.click(firstSel);
		ws.openInlineEdit(firstSel);
		ws.commitInlineEdit(segments.join('/'), 'close');
		expect(ws.getSnapshot().statusMessage).toContain('歌詞尚未填完');
		expect(ws.getSnapshot().inlineEdit?.value).toBe(`字${count + 1}/字${count + 2}`);
	});

	it('票 02：Tab 或 Space 只存第一段，其餘留在下一個音符的輸入框', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		ws.click(firstSel);
		ws.openInlineEdit(firstSel);
		ws.commitInlineEdit('甲/乙/丙', 'stepNext');
		expect(lyricTexts(ws)[0]).toBe('甲');
		expect(lyricTexts(ws)[1]).toBe('');
		expect(ws.getSnapshot().inlineEdit?.value).toBe('乙/丙');
		ws.commitInlineEdit('乙/丙', 'close');
		expect(lyricTexts(ws).slice(0, 3)).toEqual(['甲', '乙', '丙']);
	});
});

describe('歌詞分隔與 Shift+Enter', () => {
	it('含 / 時 Shift+Enter 仍會切到下一段歌詞', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		const sel = { kind: 'pitch' as const, partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 0, pitchIdx: 0 };
		ws.click(sel);
		ws.openInlineEdit(sel);
		ws.commitInlineEdit('甲/乙', 'nextVerse');
		expect(ws.getSnapshot().inlineEdit).toMatchObject({ kind: 'lyric', verse: 2 });
	});
});

describe('歌詞鍵入 / 在第一個字（空段）', () => {
	const firstSel = {
		kind: 'pitch' as const,
		partIdx: 0,
		measureNo: 1,
		voiceIdx: 0,
		eventIdx: 0,
		pitchIdx: 0,
	};
	const firstLyric = (ws: Workspace): string | undefined =>
		ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics.find((ly) => ly.verse === 1)
			?.text;

	it('游標在第一個字前按 /：目前音符沒有歌詞，其餘文字帶到下一個音符', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		ws.click(firstSel);
		ws.openInlineEdit(firstSel);
		ws.commitInlineEdit('/裡來迎春花兒開', 'stepNext');
		expect(firstLyric(ws)).toBeUndefined();
		expect(ws.getSnapshot().inlineEdit).toMatchObject({ kind: 'lyric', value: '裡來迎春花兒開' });
	});

	it('移到已有歌詞的音符時，仍會跳過去並帶入其餘文字', () => {
		const ws = createWorkspace();
		ws.loadProject(makeWorkspaceTestProject());
		ws.mutate((proj) => {
			const second = proj.parts[0]!.measures[0]!.voices[0]!.events[1]!;
			second.lyrics = [{ verse: 1, text: '舊', syllabic: 'single' }];
			return true;
		});
		ws.click(firstSel);
		ws.openInlineEdit(firstSel);
		ws.commitInlineEdit('甲/乙', 'stepNext');
		expect(ws.getSnapshot().inlineEdit).toMatchObject({ kind: 'lyric', value: '乙' });
		expect(ws.getSnapshot().selection).toMatchObject({ eventIdx: 1 });
	});
});
