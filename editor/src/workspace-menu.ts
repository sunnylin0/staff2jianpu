/** 右鍵選單：開啟時判斷各項目能否使用，並執行選到的動作；項目宣告在 `workspace-menu-items.ts`。 */
import { findGlobalMeasure, findMeasureIn } from './measure-lookup';
import {
	addChordToneCommand,
	deleteSelectionCommand,
	hasAdjustedLines,
	hasAdjustedWidth,
	insertNoteAfterCommand,
	moveMarkCommand,
	readMarkOffset,
	resetAllLyricOffsetsCommand,
	resetAllMeasureNumberOffsetsCommand,
	resetLyricOffsetCommand,
	resetMeasureNumberOffsetCommand,
	resetMeasureWidthCommand,
	setAccidentalCommand,
	setAnchoredTextSizeCommand,
	setBeamCommand,
	setDynamicCommand,
	setEventChordNameCommand,
	setLineStartsCommand,
	setMeasureSkeletonCommand,
	setPitchDegreeCommand,
	shiftOctaveCommand,
	stepDurationCommand,
	toggleArticulationCommand,
	toggleDotCommand,
	toggleSlurCommand,
	toggleTieCommand,
	toggleTupletCommand,
	type EditorSelection,
} from './editor';
import { partViewColumns } from './grand-staff';
import { coversMeasure, selectMeasure, type MeasureHit, type MeasureSelection } from './measure-selection';
import { restLength } from './multi-rest';
import { transposePartSegmentCommand } from './key-commands';
import { deleteMeasureCommand, insertMeasuresAfterCommand } from './skeleton-edit';
import { resolveLayout } from './styles';
import type { GlobalMeasure, JianpuProject, Offset2D } from './types';
import {
	findPartMeasure,
	chordNameTarget,
	isDynamicSelection,
	isSingableLyricSelection,
	widthScope,
	type WorkspaceCore,
} from './workspace-core';
import type { MeasureActions } from './workspace-measures';
import {
	buildEntries,
	type ContextMenuAction,
	type ContextMenuModel,
	type MenuAvailability,
	type MenuLabels,
	type NoteAction,
	type SkeletonField,
} from './workspace-menu-items';

function noteCommand(proj: JianpuProject, sel: EditorSelection, action: NoteAction): boolean {
	switch (action.type) {
		case 'pitch':
			return setPitchDegreeCommand(proj, sel, action.degree);
		case 'chord':
			return addChordToneCommand(proj, sel, action.degree);
		case 'oct':
			return shiftOctaveCommand(proj, sel, action.dir);
		case 'dur':
			return stepDurationCommand(proj, sel, action.dir);
		case 'dot':
			return toggleDotCommand(proj, sel);
		case 'acc':
			return setAccidentalCommand(proj, sel, action.mode);
		case 'beam':
			return setBeamCommand(proj, sel, action.mode);
		case 'tie':
			return toggleTieCommand(proj, sel);
		case 'slur':
			return toggleSlurCommand(proj, sel);
		case 'tuplet':
			return toggleTupletCommand(proj, sel);
		case 'art':
			return toggleArticulationCommand(proj, sel, action.attr);
		case 'insertNote':
			return insertNoteAfterCommand(proj, sel);
	}
}

const VALID_TIME_DENOMS = new Set([1, 2, 4, 8, 16, 32, 64]);

type SkeletonPatch = Parameters<typeof setMeasureSkeletonCommand>[2];

/** 各項小節設定的輸入提示、目前的值，以及將輸入換成修改內容；輸入無效時為 `null`。 */
const SKELETON_FIELDS: Record<
	SkeletonField,
	{
		prompt: string;
		current: (gm: GlobalMeasure) => string;
		parse: (raw: string) => SkeletonPatch | null;
	}
> = {
	time: {
		prompt: '設定拍號（例如 4/4、3/4、6/8），延續到下一個拍號變更：',
		current: ({ time }) => `${time[0]}/${time[1]}`,
		parse: (raw) => {
			const m = /^(\d{1,2})\s*\/\s*(\d{1,2})$/.exec(raw);
			if (!m) return null;
			const [num, den] = [Number(m[1]), Number(m[2])];
			return num >= 1 && num <= 32 && VALID_TIME_DENOMS.has(den) ? { time: [num, den] } : null;
		},
	},
	key: {
		prompt: '設定原譜調號升降記號數（-7..7，例如 C=0、G=1、F=-1），延續到下一個調號變更：',
		current: ({ key }) => String(key),
		parse: (raw) => {
			const key = raw ? Math.trunc(Number(raw)) : NaN;
			return key >= -7 && key <= 7 ? { key } : null;
		},
	},
	tempo: {
		prompt: '設定速度 BPM（留空清除）：',
		current: ({ tempo }) => (tempo ? String(tempo.bpm) : ''),
		parse: (raw) => {
			if (!raw) return { tempo: null };
			const bpm = Math.trunc(Number(raw));
			return bpm >= 20 && bpm <= 360 ? { tempo: { beat: '4', bpm } } : null;
		},
	},
	volta: {
		prompt: '設定反覆跳房（例如 1 或 2，留空清除）：',
		current: ({ volta }) => volta ?? '',
		parse: (raw) => ({ volta: raw || null }),
	},
	section: {
		prompt: '設定段落標題（留空清除）：',
		current: ({ section }) => section ?? '',
		parse: (raw) => ({ section: raw || null }),
	},
};

const isMoved = (offset: Offset2D | null): boolean => offset !== null && (offset.dx !== 0 || offset.dy !== 0);

/** 刪除後改選同一位置的音符，方便連續刪除。 */
function clampSelectionAfterDelete(proj: JianpuProject, sel: EditorSelection): EditorSelection | null {
	if (sel.kind === 'measureNo') {
		const pm = findPartMeasure(proj, sel);
		return pm ? sel : null;
	}
	if (sel.kind !== 'pitch') return null;
	const pm = findPartMeasure(proj, sel);
	const events = pm?.voices[sel.voiceIdx]?.events;
	if (!events) return null;
	const minIdx = sel.range && sel.range.length > 0 ? Math.min(...sel.range) : sel.eventIdx;
	const { partIdx, measureNo, voiceIdx } = sel;
	const eventIdx = events.length === 0 ? 0 : Math.min(minIdx, events.length - 1);
	return { kind: 'pitch', partIdx, measureNo, voiceIdx, eventIdx, pitchIdx: 0 };
}

export interface MenuTarget {
	partIdx: number;
	measureNo: number | null;
	hit?: EditorSelection | null;
	measure?: MeasureHit | null;
}

export interface MenuControl {
	open(target: MenuTarget): ContextMenuModel | null;
	close(): void;
	/** 執行選單動作並關閉選單；回傳是否修改了樂譜或選取。 */
	execute(action: ContextMenuAction): boolean;
	/** 修改所選的音符。 */
	runNoteAction(action: NoteAction): boolean;
	deleteSelection(): boolean;
}

export function createMenuControl(
	core: WorkspaceCore,
	measures: MeasureActions,
	promptText: ((title: string, initialValue: string) => string | null) | undefined,
): MenuControl {
	const { state, emit, mutate } = core;
	let menuPartIdx = 0;
	let menuMeasureNo: number | null = null;
	/** 複製、貼上等項目作用的小節。 */
	let menuMeasures: MeasureSelection | null = null;

	const ask = (title: string, initialValue: string): string | null =>
		promptText?.(title, initialValue) ?? null;

	function close(): void {
		if (!state.contextMenu) return;
		state.contextMenu = null;
		emit(['contextMenu']);
	}

	/** 依按右鍵的位置更新選取，並決定小節內容操作的範圍。 */
	function selectTarget(hit: EditorSelection | null, measure: MeasureHit | null, measureNo?: number): void {
		const { selection, measureSelection, measureBoxes } = state;
		// 在選取範圍內按右鍵時保留範圍，點到音符也一樣
		if (measure && measureSelection && coversMeasure(measureSelection, measure)) {
			menuMeasures = measureSelection;
			return;
		}
		if (hit) {
			const isInRange =
				hit.kind === 'pitch' &&
				selection?.kind === 'pitch' &&
				selection.measureNo === hit.measureNo &&
				selection.range?.includes(hit.eventIdx);
			if (!isInRange) {
				core.selectElement(hit);
				core.followSelectedPart();
				core.syncPlayStartFromSelection(hit);
			}
		} else if (
			measureNo === undefined ||
			!selection ||
			!('measureNo' in selection) ||
			selection.measureNo !== measureNo
		) {
			if (measure) core.setMeasureSelection(selectMeasure(measure, measureBoxes));
			else core.selectElement(null);
		}
		menuMeasures = measure ? selectMeasure(measure, state.measureBoxes) : null;
	}

	function readAvailability(project: JianpuProject, measureNo: number | null): MenuAvailability {
		const { selection } = state;
		const scope = widthScope(state);
		const hasMeasure = measureNo !== null;
		const showsMeasureNo = resolveLayout(project.layout).measureNoPosition !== 'none';
		const canNameChord = chordNameTarget(project, selection) !== null;
		return {
			pitch: selection?.kind === 'pitch',
			measure: hasMeasure,
			lyric: isSingableLyricSelection(project, selection),
			chordName: canNameChord,
			dynamic: canNameChord || isDynamicSelection(selection),
			textSize: selection?.kind === 'text' && selection.source === 'inserted',
			delete: selection !== null,
			resetMeasureNo: hasMeasure && showsMeasureNo,
			resetAllMeasureNo: showsMeasureNo,
			resetWidth: hasMeasure && hasAdjustedWidth(project, scope, measureNo),
			resetAllWidths: hasAdjustedWidth(project, scope),
			resetLines: hasAdjustedLines(project, scope),
			copyMeasures: menuMeasures !== null,
			pasteMeasures: menuMeasures !== null && measures.hasClip(),
			resetLyric: selection?.kind === 'lyric',
			resetMark: selection !== null && isMoved(readMarkOffset(project, selection)),
			keyLabel: selection?.kind === 'key',
			resetAllLyric: true,
		};
	}

	function open({ partIdx, measureNo, hit = null, measure = null }: MenuTarget): ContextMenuModel | null {
		core.cancelInlineEdit();
		const { project } = state;
		const part = project?.parts[partIdx];
		const pm = measureNo !== null && measureNo > 0 && findMeasureIn(part?.measures ?? [], measureNo);
		const isPageText = hit?.kind === 'text' && hit.source === 'inserted' && hit.measureNo === 0;
		if (!project || !part || (!pm && !isPageText)) {
			close();
			return null;
		}
		menuPartIdx = partIdx;
		menuMeasureNo = pm ? pm.no : null;
		selectTarget(hit, measure, pm ? pm.no : undefined);

		const { selection } = state;
		const availability = readAvailability(project, menuMeasureNo);
		const labels: MenuLabels = {
			sysBreakLabel: pm && measures.hasLineBreakAt(pm.no) ? '取消手動換行' : '設定手動換行',
			pageBreakLabel: pm && pm.pageBreak ? '取消手動換頁' : '設定手動換頁',
			wholeEventLabel:
				selection?.kind === 'pitch' && selection.wholeEvent
					? '取消選取整顆和弦事件'
					: '選取整顆音符／和弦事件',
		};
		state.contextMenu = {
			partIdx,
			measureNo: menuMeasureNo,
			title: pm ? `第 ${pm.no} 小節` : '頁面錨定文字',
			availability,
			entries: buildEntries(availability, labels),
			...labels,
		};
		emit(['selection', 'contextMenu']);
		return state.contextMenu;
	}

	/** 小節所在欄的最後一小節；分譜中合併的數小節休止，右側小節線屬於最後一小節。 */
	function columnEndNo(proj: JianpuProject, partIdx: number, measureNo: number): number {
		if (state.viewMode === 'score') return measureNo;
		const column = partViewColumns(proj, partIdx).find((c) => c.globalMeasure.no === measureNo);
		return measureNo + restLength(column?.measures[0]) - 1;
	}

	function deleteSelection(): boolean {
		const { selection: sel, project } = state;
		if (!sel || !project) return false;
		const target =
			sel.kind === 'barline' && sel.side === 'right'
				? { ...sel, measureNo: columnEndNo(project, sel.partIdx, sel.measureNo) }
				: sel;
		if (!mutate((proj) => deleteSelectionCommand(proj, target))) return false;
		state.selection = clampSelectionAfterDelete(project, sel);
		core.redraw();
		return true;
	}

	function runNoteAction(action: NoteAction): boolean {
		const { selection } = state;
		return selection !== null && mutate((proj) => noteCommand(proj, selection, action));
	}

	function editSkeleton(measureNo: number, field: SkeletonField, value?: string): boolean {
		const gm = state.project ? findGlobalMeasure(state.project, measureNo) : undefined;
		if (!gm) return false;
		const { prompt, current, parse } = SKELETON_FIELDS[field];
		const raw = value ?? ask(prompt, current(gm));
		const patch = raw === null ? null : parse(raw.trim());
		return patch !== null && mutate((proj) => setMeasureSkeletonCommand(proj, measureNo, patch));
	}

	function editChordName(value?: string): boolean {
		const target = chordNameTarget(state.project, state.selection);
		if (!target) return false;
		const raw =
			value ??
			ask(
				'設定和弦名稱（例如 Am7、F#m、G/B；長音中途換和弦可用多個空白隔開；留空清除）：',
				target.ev.chordName ?? '',
			);
		return raw !== null && mutate((proj) => setEventChordNameCommand(proj, target.sel, raw));
	}

	function editTextSize(value?: number | null): boolean {
		const { project, selection } = state;
		if (selection?.kind !== 'text' || selection.source !== 'inserted') return false;
		const { index } = selection;
		let size = value;
		if (size === undefined) {
			const current = project?.texts?.[index]?.size;
			const raw = ask('設定此插入文字字級（pt，留空恢復類別預設）：', current ? String(current) : '');
			if (raw === null) return false;
			size = raw.trim() ? Number(raw) : null;
		}
		if (size !== null && !Number.isFinite(size)) return false;
		return mutate((proj) => setAnchoredTextSizeCommand(proj, index, size));
	}

	function toggleWholeEvent(): boolean {
		const { selection } = state;
		if (selection?.kind !== 'pitch') return false;
		state.selection = { ...selection, wholeEvent: !selection.wholeEvent, range: undefined };
		core.redraw();
		return true;
	}

	/** 在按右鍵的小節執行；頁面文字的選單沒有對應的小節。 */
	const onMeasure = (command: (measureNo: number) => boolean): boolean =>
		menuMeasureNo !== null && command(menuMeasureNo);

	function setBarline(measureNo: number, action: Extract<ContextMenuAction, { type: 'barline' }>): boolean {
		return mutate((proj) =>
			action.side === 'left'
				? setMeasureSkeletonCommand(proj, measureNo, { barLeft: action.kind })
				: setMeasureSkeletonCommand(proj, columnEndNo(proj, menuPartIdx, measureNo), {
						barRight: action.kind,
					}),
		);
	}

	function run(action: ContextMenuAction): boolean {
		const { project, selection } = state;
		switch (action.type) {
			case 'toggleSysBreak':
				return onMeasure((no) => measures.toggleLineBreak(menuPartIdx, no));
			case 'togglePageBreak':
				return onMeasure((no) => measures.togglePageBreak(menuPartIdx, no));
			case 'barline':
				return onMeasure((no) => setBarline(no, action));
			case 'skeleton':
				return onMeasure((no) => editSkeleton(no, action.field, action.value));
			case 'measureOp': {
				if (action.op === 'insertAfter') {
					const count = action.count ?? 1;
					return onMeasure((no) =>
						mutate((proj) => insertMeasuresAfterCommand(proj, no, count), { clearSelection: true }),
					);
				}
				return onMeasure((no) => mutate((proj) => deleteMeasureCommand(proj, no), { clearSelection: true }));
			}
			case 'measureNoOp':
				if (action.op === 'resetAll') {
					return mutate((proj) => resetAllMeasureNumberOffsetsCommand(proj, menuPartIdx));
				}
				return onMeasure((no) => mutate((proj) => resetMeasureNumberOffsetCommand(proj, menuPartIdx, no)));
			case 'widthOp':
				if (action.op === 'resetAll') {
					return mutate((proj) => resetMeasureWidthCommand(proj, widthScope(state)));
				}
				return onMeasure((no) => mutate((proj) => resetMeasureWidthCommand(proj, widthScope(state), no)));
			case 'resetLines':
				return mutate((proj) => setLineStartsCommand(proj, widthScope(state), undefined));
			case 'measureContent':
				return menuMeasures !== null && measures.runContentOp(action.op, menuMeasures);
			case 'openLyric':
				if (!isSingableLyricSelection(project, selection)) return false;
				core.openInlineEdit(selection, selection.kind === 'lyric' ? selection.verse : 1);
				return true;
			case 'editChordName':
				return editChordName(action.value);
			case 'dynamic':
				return selection !== null && mutate((proj) => setDynamicCommand(proj, selection, action.text));
			case 'keyTranspose':
				return (
					selection?.kind === 'key' &&
					mutate((proj) =>
						transposePartSegmentCommand(proj, selection.partIdx, selection.measureNo, action.semitones),
					)
				);
			case 'resetMark':
				return selection !== null && mutate((proj) => moveMarkCommand(proj, selection, { dx: 0, dy: 0 }));
			case 'editTextSize':
				return editTextSize(action.size);
			case 'toggleWholeEvent':
				return toggleWholeEvent();
			case 'deleteSelection':
				return deleteSelection();
			case 'lyricOp':
				if (action.op === 'resetAll') {
					return mutate((proj) => resetAllLyricOffsetsCommand(proj, menuPartIdx));
				}
				return selection?.kind === 'lyric' && mutate((proj) => resetLyricOffsetCommand(proj, selection));
			default:
				return runNoteAction(action);
		}
	}

	function execute(action: ContextMenuAction): boolean {
		if (!state.project) return false;
		const did = run(action);
		close();
		return did;
	}

	return { open, close, execute, runNoteAction, deleteSelection };
}
