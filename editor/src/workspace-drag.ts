/** 拖動小節線、小節號、歌詞、記號與插入的文字：預覽位移，放開後才寫入樂譜。 */
import { findMeasureIn } from './measure-lookup';
import {
	moveAnchoredTextCommand,
	moveBarlineCommand,
	moveLyricAnchorCommand,
	moveLyricVerseOffsetCommand,
	moveMarkCommand,
	moveMeasureNumberAnchorCommand,
	moveMeasureNumberBaseOffsetCommand,
	readMarkOffset,
	type EditorSelection,
} from './editor';
import { DEFAULT_PAGE_TEXT_X, DEFAULT_PAGE_TEXT_Y } from './jianpu';
import { clampBarlineShift, findInnerBarline, type InnerBarline } from './measure-widths';
import { selectionToDomSelectors } from './selection-codec';
import { partViewIndices } from './grand-staff';
import {
	partInnerRowGapAt,
	partRowGapAt,
	scoreInnerRowGapAt,
	scoreRowGapAt,
	setPartInnerRowGapCommand,
	setPartRowGapCommand,
	setScoreInnerRowGapCommand,
	setScoreRowGapCommand,
} from './score-row-gap';
import { resolveLayout } from './styles';
import type { JianpuProject, Offset2D } from './types';
import { findPartMeasure, rowPrefix, widthScope, type WorkspaceCore } from './workspace-core';

/** 可直接拖動的記號：和弦名稱與力度。 */
export type MarkSelection = Extract<EditorSelection, { kind: 'chordName' | 'text' | 'key' }>;

/** 可拖動調整小節寬度的小節線。 */
export type BarlineSelection = Extract<EditorSelection, { kind: 'barline' }>;

export type DragTargetSpec =
	| BarlineSelection
	| { kind: 'measureNo'; mode: 'anchor' | 'base'; partIdx: number; measureNo: number }
	| {
			kind: 'lyric';
			mode: 'anchor' | 'verse';
			partIdx: number;
			measureNo: number;
			voiceIdx: number;
			eventIdx: number;
			verse: number;
	  }
	| { kind: 'mark'; sel: MarkSelection }
	| { kind: 'text'; index: number; pageW: number; pageH: number }
	/** 行距：組行距（scope 為 group，與上一組之間）或組內行距（scope 為 inner，與上一分部行之間），以該行第一個小節為鍵。 */
	| { kind: 'rowGap'; partIdx: number; measureNo: number; scope: 'group' | 'inner' };

type RowGapTarget = Extract<DragTargetSpec, { kind: 'rowGap' }>;

export interface DragStartInput {
	target: DragTargetSpec;
	startClientX: number;
	startClientY: number;
	scaleX: number;
	scaleY: number;
}

export interface DragPreview {
	selector: string;
	dxSvg: number;
	dySvg: number;
}

/** 開始拖動時的位置，放開後加上位移。 */
interface DragOrigin {
	offset: Offset2D;
	/** 頁面固定文字的位置，為頁寬與頁高的比例；其他目標為 `null`。 */
	page: { x: number; y: number } | null;
	/** 拖動小節線時，開始拖動當下的左右兩個小節。 */
	barline?: InnerBarline;
}

type DragState = DragStartInput & DragOrigin & { previewSelector: string; moved: boolean };

export interface DragControl {
	/** 小節線是否可拖動；行首與行尾的不行。 */
	canDragBarline(sel: BarlineSelection): boolean;
	begin(input: DragStartInput): boolean;
	move(clientX: number, clientY: number): DragPreview | null;
	end(clientX: number, clientY: number): boolean;
	cancel(): void;
	commit(target: DragTargetSpec, deltaSvg: { dx: number; dy: number }): boolean;
	/** 放開後瀏覽器會再送出一次點選；回傳是否應忽略這次點選。 */
	consumeClick(): boolean;
	/** 放棄拖動，不通知畫面。 */
	reset(): void;
}

const NO_OFFSET: Offset2D = { dx: 0, dy: 0 };

export function createDragControl(core: WorkspaceCore): DragControl {
	const { state, emit, mutate } = core;
	let drag: DragState | null = null;
	let suppressNextClick = false;

	/** 總譜各分部的同一條小節線，以及緊接在後的反覆記號，要一起移動。 */
	function barlineSelector({ line, left, end }: InnerBarline, partIdx: number): string {
		// 行尾小節線只有右側一條
		const sides = [
			{ measureNo: line[left]!.no, side: 'right' as const },
			...(end ? [] : [{ measureNo: line[left + 1]!.no, side: 'left' as const }]),
		];
		const selectors = sides.map((bar) => selectionToDomSelectors({ kind: 'barline', partIdx, ...bar })[0]!);
		// 大譜表兩行之間的小節線一起移動
		if (state.project?.parts.some((part) => part.grandStaffId)) {
			selectors.push(`.grand-staff-bar[data-bar-no="${line[left]!.no}"]`);
		}
		return selectors.join(', ');
	}

	function previewSelector(target: DragTargetSpec, barline?: InnerBarline): string {
		switch (target.kind) {
			case 'barline':
				return barlineSelector(barline!, target.partIdx);
			case 'rowGap':
				return target.scope === 'group'
					? `.score-system[data-first-measure="${target.measureNo}"]`
					: `.score-system[data-first-measure="${target.measureNo}"] .score-part-row[data-part-idx="${target.partIdx}"]`;
			case 'measureNo': {
				if (target.mode === 'base') return '.selectable[data-select-type="measureNo"]';
				const { partIdx, measureNo } = target;
				return selectionToDomSelectors({ kind: 'measureNo', partIdx, measureNo })[0]!;
			}
			case 'lyric': {
				if (target.mode === 'verse')
					return `.selectable[data-select-type="lyric"][data-verse="${target.verse}"]`;
				return rowPrefix(state, target.partIdx) + selectionToDomSelectors(lyricSelection(target))[0]!;
			}
			case 'mark':
				return rowPrefix(state, target.sel.partIdx) + selectionToDomSelectors(target.sel)[0]!;
			case 'text':
				return `.selectable[data-select-type="text"][data-text-source="inserted"][data-index="${target.index}"]`;
		}
	}

	/** 讀取拖動目標目前的位置；目標不存在或不能拖動時為 `null`。 */
	function readOrigin(project: JianpuProject, target: DragTargetSpec): DragOrigin | null {
		const ly = resolveLayout(project.layout);
		const at = (offset: Offset2D | undefined): DragOrigin => ({ offset: offset ?? NO_OFFSET, page: null });
		switch (target.kind) {
			case 'barline': {
				const barline = findInnerBarline(state.measureLines, target);
				return barline && { ...at(undefined), barline };
			}
			case 'rowGap':
				return at({ dx: 0, dy: rowGapValue(project, target) });
			case 'measureNo': {
				const part = project.parts[target.partIdx];
				if (!part || ly.measureNoPosition === 'none') return null;
				return at(
					target.mode === 'base'
						? ly.measureNoOffset[ly.measureNoPosition === 'lineEnd' ? 'lineEnd' : 'lineStart']
						: findMeasureIn(part.measures, target.measureNo)?.measureNoOffset,
				);
			}
			case 'lyric': {
				const pm = findPartMeasure(project, target);
				const ev = pm?.voices[target.voiceIdx]?.events[target.eventIdx];
				if (!ev) return null;
				return at(
					target.mode === 'verse'
						? ly.lyricOffsets[String(target.verse)]
						: ev.lyrics.find((l) => l.verse === target.verse)?.offset,
				);
			}
			case 'mark': {
				const offset = readMarkOffset(project, target.sel);
				return offset && at(offset);
			}
			case 'text': {
				const item = project.texts?.[target.index];
				if (!item) return null;
				return {
					offset: { dx: item.dx ?? 0, dy: item.dy ?? -16 },
					page:
						item.anchor === 'page'
							? { x: item.x ?? DEFAULT_PAGE_TEXT_X, y: item.y ?? DEFAULT_PAGE_TEXT_Y }
							: null,
				};
			}
		}
	}

	function begin(rawInput: DragStartInput): boolean {
		const { project, insertTextMode } = state;
		if (!project || insertTextMode) return false;
		// 總譜每組第一個小節的左側小節線，改為上下拖動組譜表行距
		const input: DragStartInput = { ...rawInput, target: rowGapTargetOf(rawInput.target) ?? rawInput.target };
		const origin = readOrigin(project, input.target);
		if (!origin) return false;
		drag = {
			...input,
			...origin,
			previewSelector: previewSelector(input.target, origin.barline),
			moved: false,
		};
		return true;
	}

	/** 總譜中每組第一個小節的左側小節線，對應組譜表行距；其他情況為 `null`。 */
	function rowGapTargetOf(target: DragTargetSpec): DragTargetSpec | null {
		const { project } = state;
		if (target.kind !== 'barline' || target.side !== 'left' || !project) return null;
		const startsRow = state.measureLines.some((line) => line[0]?.no === target.measureNo);
		if (!startsRow) return null;
		// 總譜的每個可見分部為一行；分譜為目前分部所在的行（大譜表為兩行）
		const rows =
			state.viewMode === 'score'
				? project.parts.flatMap((part, idx) => (part.showInScore !== false ? [idx] : []))
				: partViewIndices(project, state.activePartIdx);
		if (!rows.includes(target.partIdx)) return null;
		// 第一行調整整組與上一組的距離；之後的行調整組內與上一行的距離
		const scope = target.partIdx === rows[0] ? 'group' : 'inner';
		return { kind: 'rowGap', partIdx: target.partIdx, measureNo: target.measureNo, scope };
	}

	/** 行距目標目前的數值（依檢視模式讀取各自保存的位置）。 */
	function rowGapValue(project: JianpuProject, target: RowGapTarget): number {
		const { measureNo, partIdx, scope } = target;
		if (state.viewMode === 'score') {
			return scope === 'group'
				? scoreRowGapAt(project.layout.scoreRowGaps, measureNo)
				: scoreInnerRowGapAt(project.layout.scoreInnerRowGaps, measureNo, partIdx);
		}
		const part = project.parts[partIdx];
		return scope === 'group' ? partRowGapAt(part, measureNo) : partInnerRowGapAt(part, measureNo);
	}

	/** 寫入行距目標的數值；回傳是否有變動。 */
	function writeRowGapCommand(proj: JianpuProject, target: RowGapTarget, gap: number): boolean {
		const { measureNo, partIdx, scope } = target;
		if (state.viewMode === 'score') {
			return scope === 'group'
				? setScoreRowGapCommand(proj, measureNo, gap)
				: setScoreInnerRowGapCommand(proj, measureNo, partIdx, gap);
		}
		return scope === 'group'
			? setPartRowGapCommand(proj, partIdx, measureNo, gap)
			: setPartInnerRowGapCommand(proj, partIdx, measureNo, gap);
	}

	function move(clientX: number, clientY: number): DragPreview | null {
		if (!drag) return null;
		const dxPx = clientX - drag.startClientX;
		const dyPx = clientY - drag.startClientY;
		const { barline } = drag;
		const rowGap = drag.target.kind === 'rowGap';
		// 小節線只能左右移動，組譜表行距只能上下移動；其他的晃動仍視為點選
		const travel = barline ? Math.abs(dxPx) : rowGap ? Math.abs(dyPx) : Math.hypot(dxPx, dyPx);
		if (!drag.moved && travel > 4) drag.moved = true;
		if (!drag.moved) return null;
		state.dragPreview = {
			selector: drag.previewSelector,
			dxSvg: barline ? clampBarlineShift(barline, dxPx * drag.scaleX) : rowGap ? 0 : dxPx * drag.scaleX,
			dySvg: barline ? 0 : dyPx * drag.scaleY,
		};
		emit(['dragPreview']);
		return state.dragPreview;
	}

	function reset(): void {
		drag = null;
		state.dragPreview = null;
	}

	function cancel(): void {
		if (!drag && !state.dragPreview) return;
		reset();
		emit(['dragPreview']);
	}

	/** 拖動的元素會成為選取；插入的文字維持原本的選取。 */
	function selectionOf(target: Exclude<DragTargetSpec, { kind: 'text' }>): EditorSelection {
		if (target.kind === 'barline') return target;
		if (target.kind === 'rowGap') {
			return { kind: 'barline', partIdx: target.partIdx, measureNo: target.measureNo, side: 'left' };
		}
		if (target.kind === 'mark') return target.sel;
		if (target.kind === 'lyric') return lyricSelection(target);
		return { kind: 'measureNo', partIdx: target.partIdx, measureNo: target.measureNo };
	}

	function writePosition(proj: JianpuProject, from: DragState, svgDx: number, svgDy: number): boolean {
		const { target, page } = from;
		const offset = { dx: from.offset.dx + svgDx, dy: from.offset.dy + svgDy };
		switch (target.kind) {
			case 'barline':
				return moveBarlineCommand(proj, widthScope(state), from.barline!, svgDx);
			case 'rowGap':
				return writeRowGapCommand(proj, target, from.offset.dy + svgDy);
			case 'measureNo':
				return target.mode === 'base'
					? moveMeasureNumberBaseOffsetCommand(proj, offset)
					: moveMeasureNumberAnchorCommand(proj, target.partIdx, target.measureNo, offset);
			case 'lyric':
				return target.mode === 'verse'
					? moveLyricVerseOffsetCommand(proj, target.verse, offset)
					: moveLyricAnchorCommand(proj, lyricSelection(target), offset);
			case 'mark':
				return moveMarkCommand(proj, target.sel, offset);
			case 'text': {
				const position = page && {
					x: page.x + svgDx / target.pageW,
					y: page.y + svgDy / target.pageH,
				};
				return moveAnchoredTextCommand(proj, target.index, position ?? offset);
			}
		}
	}

	function apply(from: DragState, svgDx: number, svgDy: number): boolean {
		const { target } = from;
		if (target.kind !== 'text') core.selectElement(selectionOf(target));
		const changed = mutate((proj) => writePosition(proj, from, svgDx, svgDy));
		if (!changed && target.kind !== 'text') emit(['selection']);
		return changed;
	}

	function end(clientX: number, clientY: number): boolean {
		if (!drag) return false;
		const from = drag;
		reset();
		emit(['dragPreview']);
		if (!from.moved) return false;
		suppressNextClick = true;
		setTimeout(() => {
			suppressNextClick = false;
		}, 0);
		return apply(
			from,
			(clientX - from.startClientX) * from.scaleX,
			(clientY - from.startClientY) * from.scaleY,
		);
	}

	function commit(target: DragTargetSpec, { dx, dy }: { dx: number; dy: number }): boolean {
		if (!begin({ target, startClientX: 0, startClientY: 0, scaleX: 1, scaleY: 1 })) return false;
		const from = drag!;
		reset();
		return apply(from, dx, dy);
	}

	return {
		canDragBarline: (sel) => findInnerBarline(state.measureLines, sel) !== null,
		begin,
		move,
		end,
		cancel,
		commit,
		consumeClick: () => {
			const suppressed = suppressNextClick;
			suppressNextClick = false;
			return suppressed;
		},
		reset,
	};
}

function lyricSelection(
	target: Extract<DragTargetSpec, { kind: 'lyric' }>,
): Extract<EditorSelection, { kind: 'lyric' }> {
	const { partIdx, measureNo, voiceIdx, eventIdx, verse } = target;
	return { kind: 'lyric', partIdx, measureNo, voiceIdx, eventIdx, verse };
}
