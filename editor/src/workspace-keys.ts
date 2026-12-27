/** 快捷鍵：把按鍵換成操作；修改音符的動作與右鍵選單共用。 */
import {
	insertDegreeAfterNoteCommand,
	insertDegreeAtMeasureEndCommand,
	moveNoteSelection,
	nudgeLyricCommand,
	nudgeMarkCommand,
	nudgeMeasureNumberCommand,
	shiftStepCommand,
	type EditorSelection,
} from './editor';
import { stepMeasuresEnd, type MeasureSelection } from './measure-selection';
import { isStaffPart } from './staff-loader';
import type { JianpuProject } from './types';
import {
	findPartMeasure,
	isDynamicSelection,
	isSingableLyricSelection,
	type WorkspaceCore,
} from './workspace-core';
import type { MeasureActions, MeasureContentOp } from './workspace-measures';
import type { MenuControl } from './workspace-menu';
import type { NoteAction } from './workspace-menu-items';

export interface KeyInput {
	key: string;
	code?: string;
	shiftKey?: boolean;
	altKey?: boolean;
	ctrlKey?: boolean;
	metaKey?: boolean;
}

export interface KeyResult {
	handled: boolean;
	mutated: boolean;
}

/** 補齊預設值的按鍵；`ctrl` 包含 macOS 的 Command 鍵。 */
interface Key {
	key: string;
	lower: string;
	code: string;
	shift: boolean;
	alt: boolean;
	ctrl: boolean;
}

const IGNORED: KeyResult = { handled: false, mutated: false };
const handled = (mutated = false): KeyResult => ({ handled: true, mutated });

const ARROWS: Record<string, { dx: number; dy: number }> = {
	ArrowLeft: { dx: -1, dy: 0 },
	ArrowRight: { dx: 1, dy: 0 },
	ArrowUp: { dx: 0, dy: -1 },
	ArrowDown: { dx: 0, dy: 1 },
};

/** 不需搭配其他按鍵的字母；有實體鍵位時以鍵位為準，輸入法開啟時也能使用。 */
const LETTER_ACTIONS: Record<string, NoteAction> = {
	n: { type: 'acc', mode: 'natural' },
	t: { type: 'tie' },
	s: { type: 'slur' },
	a: { type: 'art', attr: 'accent' },
	m: { type: 'art', attr: 'marcato' },
	f: { type: 'art', attr: 'fermata' },
	r: { type: 'art', attr: 'tremolo' },
};

/** 修改所選音符的按鍵；不是這類按鍵時為 `null`。 */
function noteAction({ key, lower, code, shift, alt }: Key, sel: EditorSelection): NoteAction | null {
	if (key === '#' && !alt) return { type: 'acc', mode: 'sharp' };
	if ((shift && /^Digit[124567]$/.test(code)) || (alt && /^Digit[1-7]$/.test(code))) {
		return { type: 'chord', degree: Number(code.slice(5)) };
	}
	if (alt) return null;
	if (!shift && /^[0-7]$/.test(key)) {
		const isTriplet = key === '3' && sel.kind === 'pitch' && sel.range?.length === 3;
		return isTriplet ? { type: 'tuplet' } : { type: 'pitch', degree: Number(key) };
	}
	// 輸入法開啟時 `key` 為 `Process`，改看實體鍵位
	const isPlus = key === '+' || key === '=' || code === 'NumpadAdd';
	if (isPlus || (key === 'Process' && code === 'Equal')) return { type: 'dur', dir: 1 };
	const isMinus = key === '-' || code === 'NumpadSubtract' || (key === 'Process' && code === 'Minus');
	if (isMinus && !shift) return { type: 'dur', dir: -1 };
	if (key === '_') return { type: 'art', attr: 'tenuto' };
	if (key === '>' || (shift && code === 'Period')) return { type: 'art', attr: 'staccato' };
	if (key === '.') return { type: 'dot' };
	if (shift && code === 'KeyB') return { type: 'beam' };
	if (!shift && (code === 'KeyB' || lower === 'b')) return { type: 'acc', mode: 'flat' };
	const letter = code ? /^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase() : lower;
	return (letter && LETTER_ACTIONS[letter]) || null;
}

function measureContentOp({ key, lower, shift, alt, ctrl }: Key): MeasureContentOp | null {
	if (alt) return null;
	if (key === 'Delete' || key === 'Backspace') return ctrl ? null : 'clear';
	if (!ctrl) return null;
	if (shift) return lower === 'v' ? 'pasteNotes' : null;
	return ({ c: 'copy', x: 'cut', v: 'paste' } as const)[lower] ?? null;
}

export interface KeyActions {
	undo(): boolean;
	redo(): boolean;
	togglePlayback(): void;
	toggleInsertMode(): boolean;
	/** 依序關閉選單、文字編輯、插入文字模式與小節選取。 */
	escape(): void;
}

export function createKeyHandler(
	core: WorkspaceCore,
	measures: MeasureActions,
	menu: MenuControl,
	actions: KeyActions,
): (input: string | KeyInput) => KeyResult {
	const { state, mutate } = core;

	/** 插入模式的 0–7：選音符時插在其後，選小節時插在小節末尾；插入後選取移到新音。 */
	function insertDegreeKey(
		degree: number,
		selection: EditorSelection | null,
		measureSel: MeasureSelection | null,
	): KeyResult {
		const target: { at: Extract<EditorSelection, { kind: 'pitch' }> | null } = { at: null };
		const changed = core.mutate((proj) => {
			if (selection?.kind === 'pitch') {
				const idx = insertDegreeAfterNoteCommand(proj, selection, degree);
				if (idx === null) return false;
				target.at = { ...selection, eventIdx: idx, pitchIdx: 0 };
				return true;
			}
			if (!measureSel) return false;
			const partIdx = measureSel.partIdxs[0] ?? state.activePartIdx;
			const measureNo = measureSel.focusNo;
			const idx = insertDegreeAtMeasureEndCommand(proj, partIdx, measureNo, degree, state.insertDuration);
			if (idx === null) return false;
			target.at = { kind: 'pitch', partIdx, measureNo, voiceIdx: 0, eventIdx: idx, pitchIdx: 0 };
			return true;
		});
		const at = target.at;
		if (!changed || !at) return handled();
		// 記住新音的時值，下一次插入沿用
		const ev =
			state.project &&
			findPartMeasure(state.project, { partIdx: at.partIdx, measureNo: at.measureNo })?.voices[0]?.events[
				at.eventIdx
			];
		if (ev) state.insertDuration = ev.duration;
		core.setSelection(at);
		return handled(true);
	}

	function pressOnMeasures(input: Key, sel: MeasureSelection): KeyResult {
		const op = measureContentOp(input);
		if (op) return handled(measures.runContentOp(op, sel));
		// Enter：設定或取消選取小節的手動換行
		if (input.key === 'Enter' && !input.alt && !input.shift && !input.ctrl) {
			return handled(measures.toggleLineBreak(sel.partIdxs[0] ?? state.activePartIdx, sel.focusNo));
		}
		const dir = input.key === 'ArrowRight' ? 1 : input.key === 'ArrowLeft' ? -1 : null;
		if (dir === null || input.alt || input.shift === input.ctrl) return IGNORED;
		if (input.ctrl) return handled(measures.moveLine(sel.focusNo, dir));
		core.setMeasureSelection(stepMeasuresEnd(sel, dir, state.measureBoxes));
		return handled();
	}

	/** 以方向鍵微調小節號、歌詞與記號的位置；回傳是否改變。 */
	function nudge(
		proj: JianpuProject,
		sel: EditorSelection,
		{ dx, dy }: { dx: number; dy: number },
		all: boolean,
	): boolean {
		if (sel.kind === 'measureNo')
			return nudgeMeasureNumberCommand(proj, sel, dx, dy, all ? 'base' : 'anchor');
		if (sel.kind === 'lyric') return nudgeLyricCommand(proj, sel, dx, dy, all ? 'verse' : 'anchor');
		return nudgeMarkCommand(proj, sel, dx, dy);
	}

	function pressArrow(project: JianpuProject, { key, shift, alt }: Key, sel: EditorSelection): KeyResult {
		const { dx, dy } = ARROWS[key]!;
		if (
			sel.kind === 'measureNo' ||
			sel.kind === 'lyric' ||
			sel.kind === 'chordName' ||
			isDynamicSelection(sel)
		) {
			const step = shift ? 5 : 1;
			return handled(mutate((proj) => nudge(proj, sel, { dx: dx * step, dy: dy * step }, alt)));
		}
		if (alt) return IGNORED;
		if (dx !== 0) {
			const next = moveNoteSelection(project, sel, dx < 0 ? -1 : 1, shift, state.viewMode === 'score');
			if (next) {
				state.selection = next;
				core.syncPlayStartFromSelection(next);
				core.redraw();
			}
			return handled();
		}
		const dir = dy < 0 ? 1 : -1;
		// 五線譜一次移動一個音級，加 Shift 為八度；簡譜一律為八度
		if (!shift && isStaffPart(project, sel.partIdx)) {
			return handled(mutate((proj) => shiftStepCommand(proj, sel, dir)));
		}
		return handled(menu.runNoteAction({ type: 'oct', dir }));
	}

	return (rawInput) => {
		const raw: KeyInput = typeof rawInput === 'string' ? { key: rawInput } : rawInput;
		const input: Key = {
			key: raw.key,
			lower: raw.key.toLowerCase(),
			code: raw.code ?? '',
			shift: Boolean(raw.shiftKey),
			alt: Boolean(raw.altKey),
			ctrl: Boolean(raw.ctrlKey || raw.metaKey),
		};
		const { key, lower, code, shift, alt, ctrl } = input;

		if (key === 'Escape') {
			actions.escape();
			return handled();
		}
		const { project, selection, measureSelection } = state;
		if (!project) return IGNORED;
		if (code === 'Space' && !alt && !ctrl) {
			actions.togglePlayback();
			return handled();
		}
		if (ctrl && lower === 'z') return handled(shift ? actions.redo() : actions.undo());
		if (ctrl && lower === 'y') return handled(actions.redo());
		// 插入模式的開關與選取無關，因此在選取檢查之前處理
		if (key === 'Insert' && !alt) {
			actions.toggleInsertMode();
			return handled();
		}
		// 插入模式：0–7 插入新音；未選取時只提示
		if (state.insertMode && !ctrl && !alt && !shift && /^[0-7]$/.test(key)) {
			if (selection?.kind !== 'pitch' && !measureSelection) {
				core.showStatus('請先點選音符或小節，再按 0–7 插入');
				return handled();
			}
			return insertDegreeKey(Number(key), selection, measureSelection);
		}
		if (measureSelection) return pressOnMeasures(input, measureSelection);
		if (!selection || ctrl) return IGNORED;

		if (key === 'Delete' || key === 'Backspace') return handled(menu.deleteSelection());
		if (key in ARROWS) return pressArrow(project, input, selection);
		const action = noteAction(input, selection);
		if (action) return handled(menu.runNoteAction(action));
		const isLyricKey = !shift && !alt && (code === 'KeyL' || lower === 'l');
		if (isLyricKey && isSingableLyricSelection(project, selection)) {
			core.openInlineEdit(selection, selection.kind === 'lyric' ? selection.verse : 1);
			return handled();
		}
		return IGNORED;
	};
}
