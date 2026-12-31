/**
 * 編輯器核心：保存樂譜、選取與檢視等狀態，並負責復原、選取與文字編輯。
 * 拖動、小節操作、右鍵選單、快捷鍵與播放各在 `workspace-*.ts`，都經由 `WorkspaceCore` 改變狀態。
 */
import { findGlobalMeasure } from './measure-lookup';
import { formatLyricDisplayText } from './elements/text-metrics';
import {
	EditorHistory,
	insertAnchoredTextCommand,
	fillLyricSegmentsCommand,
	nextLyricNoteCursor,
	setEventLyricCommand,
	splitLyricSegments,
	setTextContentCommand,
	validatePartBeats,
	type EditorSelection,
} from './editor';
import { partViewIndices } from './grand-staff';
import { textSlotStyleKey } from './text-slots';
import { renderPartPagesSvg, renderScorePagesSvg, type CrowdedLine } from './jianpu';
import {
	alignMeasureSelection,
	extendMeasuresTo,
	selectMeasure,
	type MeasureBox,
	type MeasureHit,
	type MeasureSelection,
} from './measure-selection';
import type { MeasureLine } from './measure-widths';
import type { PlayerState } from './playback';
import { getStaffBuilder, loadStaffBuilder, partViewHasStaff, scoreHasStaff } from './staff-loader';
import { setLyricPlacementCommand } from './editor';
import { partLyricRowCount } from './lyric-rows';
import { autoLyricPlacement, effectiveLyricPlacement, type LyricPlacement } from './lyric-align';
import type { JianpuProject, LyricPlacementOverride, NoteEvent } from './types';
import { displayPartName } from './part-name';
import {
	findPartMeasure,
	chordNameTarget,
	isGrandStaffView,
	isSingableLyricSelection,
	type EventSelection,
	type InlineEditState,
	type MutateOptions,
	type ViewMode,
	type WorkspaceChangeKind,
	type WorkspaceCore,
	type WorkspaceState,
} from './workspace-core';
import {
	createDragControl,
	type BarlineSelection,
	type DragPreview,
	type DragStartInput,
	type DragTargetSpec,
} from './workspace-drag';
import { createKeyHandler, type KeyInput, type KeyResult } from './workspace-keys';
import { createMeasureActions } from './workspace-measures';
import { createMenuControl, type MenuTarget } from './workspace-menu';
import type { ContextMenuAction, ContextMenuModel } from './workspace-menu-items';
import { createPlaybackControl, type PlaybackHost } from './workspace-playback';

export type { BarlineSelection, DragTargetSpec, MarkSelection } from './workspace-drag';

export type InlineStepMode = 'close' | 'stepNext' | 'stepPrev' | 'nextVerse' | 'verseUp' | 'verseDown';

export interface InsertTextPlacement {
	partIdx: number;
	measureNo: number | null;
	pageNo: number;
	svgX: number;
	svgY: number;
	pageW: number;
	pageH: number;
	at0X?: number | null;
	baselineY?: number | null;
	text?: string;
	/** 插入文字格的格號（1～5）；沒有時為一般的插入文字。 */
	slot?: number;
}

export interface WorkspaceSnapshot extends WorkspaceState {
	canUndo: boolean;
	canRedo: boolean;
}

export interface WorkspaceHost {
	promptText?: (title: string, initialValue: string) => string | null;
	playback?: PlaybackHost;
}

export interface Workspace {
	loadProject(
		project: JianpuProject,
		options?: { pathLabel?: string; diskPath?: string; keepHistory?: boolean },
	): void;
	/** 設定目前專案的儲存識別碼；不影響譜面內容與歷史紀錄。 */
	setDiskPath(path: string): void;
	setViewMode(mode: ViewMode): void;
	setActivePart(partIdx: number): void;
	mutate(mutator: (project: JianpuProject) => boolean, options?: MutateOptions): boolean;
	undo(): boolean;
	redo(): boolean;
	setSelection(sel: EditorSelection | null): void;
	setMeasureSelection(sel: MeasureSelection): void;
	toggleInsertTextMode(enabled?: boolean): boolean;
	toggleInsertMode(enabled?: boolean): boolean;
	click(
		hit: EditorSelection | null,
		options?: { shift?: boolean; place?: InsertTextPlacement; measure?: MeasureHit | null },
	): { selection: EditorSelection | null; insertedText: boolean };
	doubleClick(hit: EditorSelection | null): InlineEditState | null;
	/** 小節線是否可拖動；行首與行尾的不行。 */
	canDragBarline(sel: BarlineSelection): boolean;
	beginDrag(input: DragStartInput): boolean;
	moveDrag(clientX: number, clientY: number): DragPreview | null;
	endDrag(clientX: number, clientY: number): boolean;
	cancelDrag(): void;
	commitDrag(target: DragTargetSpec, deltaSvg: { dx: number; dy: number }): boolean;
	openInlineEdit(target: EditorSelection, verse?: number): InlineEditState | null;
	/** 設定目前歌詞的手動對齊或占寬；`auto` 清除覆蓋。 */
	setInlineLyricPlacement(patch: LyricPlacementOverride | 'auto'): boolean;
	commitInlineEdit(value: string, step?: InlineStepMode): InlineEditState | null;
	cancelInlineEdit(): void;
	openContextMenu(target: MenuTarget): ContextMenuModel | null;
	executeContextAction(action: ContextMenuAction): boolean;
	closeContextMenu(): void;
	pressKey(input: string | KeyInput): KeyResult;
	togglePlayback(options?: { scope?: 'part' | 'all'; startMeasureNo?: number }): PlayerState;
	stopPlayback(): void;
	getSelectedEvent(): NoteEvent | null;
	getSnapshot(): WorkspaceSnapshot;
	subscribe(
		listener: (snapshot: WorkspaceSnapshot, changed: ReadonlySet<WorkspaceChangeKind>) => void,
	): () => void;
}

function getCurrentLyricDisplayInput(proj: JianpuProject, sel: EventSelection, verse: number): string {
	const pm = findPartMeasure(proj, sel);
	const ev = pm?.voices[sel.voiceIdx]?.events[sel.eventIdx];
	const ly = ev?.lyrics.find((l) => l.verse === verse);
	return ly ? formatLyricDisplayText(ly) : '';
}

/** 取得指定事件、段數歌詞目前生效的對齊與占寬。 */
/** 指定音符與組號是否已有歌詞項目。 */
function hasLyricEntry(proj: JianpuProject, sel: EventSelection, verse: number): boolean {
	const pm = findPartMeasure(proj, sel);
	const ev = pm?.voices[sel.voiceIdx]?.events[sel.eventIdx];
	return Boolean(ev?.lyrics.some((l) => l.verse === verse));
}

/** 尚未存入的對齊設定合併到自動規則（空歌詞）之上，即輸入框按鈕應顯示的生效值。 */
function placementWithPending(pending?: LyricPlacementOverride): LyricPlacement {
	return pending ? { ...autoLyricPlacement(''), ...pending } : autoLyricPlacement('');
}

/** 歌詞寫入後套用輸入框中尚未存入的對齊設定；回傳是否有變更。 */
function applyPendingPlacement(
	proj: JianpuProject,
	sel: EventSelection,
	verse: number,
	pending?: LyricPlacementOverride,
): boolean {
	return pending ? setLyricPlacementCommand(proj, sel, verse, pending) : false;
}

function lyricPlacementAt(proj: JianpuProject, sel: EventSelection, verse: number): LyricPlacement {
	const pm = findPartMeasure(proj, sel);
	const ev = pm?.voices[sel.voiceIdx]?.events[sel.eventIdx];
	const ly = ev?.lyrics.find((l) => l.verse === verse);
	return ly ? effectiveLyricPlacement(ly, formatLyricDisplayText(ly)) : autoLyricPlacement('');
}

function getMetaOrTextLabelAndValue(
	proj: JianpuProject,
	sel: EditorSelection,
): { label: string; value: string } | null {
	if (sel.kind === 'meta') {
		const gm = findGlobalMeasure(proj, sel.measureNo ?? 1);
		const part = proj.parts[sel.partIdx];
		switch (sel.field) {
			case 'title':
				return { label: '修改曲名', value: proj.meta.title };
			case 'subtitle':
				return { label: '修改副標題', value: proj.meta.subtitle ?? '' };
			case 'composer':
				return { label: '修改編曲者', value: proj.meta.composer };
			case 'partName':
				return { label: '修改分部名稱', value: part?.name ?? '' };
			case 'footerNote':
				return { label: '修改頁尾說明（留空恢復自動）', value: proj.meta.footerNote ?? '' };
			case 'section':
				return { label: `第 ${sel.measureNo ?? 1} 小節段落標題`, value: gm?.section ?? '' };
			case 'tempo':
				return { label: '修改速度 (BPM，留空清除)', value: gm?.tempo ? String(gm.tempo.bpm) : '' };
		}
	}
	if (sel.kind === 'text') {
		if (sel.source === 'inserted') {
			const it = proj.texts?.[sel.index];
			return it ? { label: '修改插入文字', value: it.text } : null;
		}
		const pm = findPartMeasure(proj, sel);
		const arr = sel.source === 'dynamics' ? pm?.dynamics : pm?.texts;
		const it = arr?.[sel.index];
		return it ? { label: sel.source === 'dynamics' ? '修改力度' : '修改表情文字', value: it.text } : null;
	}
	if (sel.kind === 'chordName') {
		const name = chordNameTarget(proj, sel)?.ev.chordName;
		return name ? { label: '修改和弦名稱（留空清除）', value: name } : null;
	}
	return null;
}

/** 按住 Shift 點選同一聲部的音符時，擴大為連續範圍；點同一個音則切換選取整個和弦。 */
function extendSelection(current: EditorSelection | null, hit: EditorSelection): EditorSelection {
	if (
		current?.kind !== 'pitch' ||
		hit.kind !== 'pitch' ||
		current.partIdx !== hit.partIdx ||
		current.measureNo !== hit.measureNo ||
		current.voiceIdx !== hit.voiceIdx
	) {
		return hit;
	}
	if (current.eventIdx === hit.eventIdx) {
		return { ...hit, wholeEvent: !current.wholeEvent, range: undefined };
	}
	const anchorIdx = current.anchorIdx ?? current.eventIdx;
	const start = Math.min(anchorIdx, hit.eventIdx);
	const length = Math.abs(anchorIdx - hit.eventIdx) + 1;
	const range = Array.from({ length }, (_, i) => start + i);
	return { ...hit, wholeEvent: false, range, anchorIdx };
}

/** 建立編輯器的工作區；畫面透過 `subscribe` 取得狀態改變。 */
export function createWorkspace(host: WorkspaceHost = {}): Workspace {
	const history = new EditorHistory();
	const listeners = new Set<
		(snapshot: WorkspaceSnapshot, changed: ReadonlySet<WorkspaceChangeKind>) => void
	>();
	const state: WorkspaceState = {
		project: null,
		pathLabel: '',
		diskPath: '',
		viewMode: 'part',
		activePartIdx: 0,
		selection: null,
		measureSelection: null,
		measureBoxes: [],
		measureLines: [],
		pagesSvg: [],
		beatIssues: [],
		crowdedLines: [],
		insertTextMode: false,
		insertMode: false,
		insertDuration: '4',
		dragPreview: null,
		inlineEdit: null,
		contextMenu: null,
		playbackState: host.playback?.getState() ?? 'stopped',
		playStartMeasureNo: 1,
		playingJianpuSelectors: [],
		autoScrollKey: '',
		statusMessage: '準備就緒',
	};
	const core: WorkspaceCore = {
		state,
		emit,
		mutate,
		redraw,
		showStatus,
		selectElement,
		setSelection,
		setMeasureSelection,
		followSelectedPart,
		syncPlayStartFromSelection,
		openInlineEdit,
		cancelInlineEdit,
	};
	const playback = createPlaybackControl(core, host.playback);
	const measures = createMeasureActions(core);
	const drag = createDragControl(core);
	const menu = createMenuControl(core, measures, host.promptText);
	const pressKey = createKeyHandler(core, measures, menu, {
		undo: () => undo(),
		redo: () => redo(),
		togglePlayback: () => playback.toggle(),
		toggleInsertMode: () => toggleInsertMode(),
		escape: () => {
			menu.close();
			cancelInlineEdit();
			if (state.insertTextMode) toggleInsertTextMode(false);
			if (state.measureSelection) setSelection(null);
		},
	});

	const getSnapshot = (): WorkspaceSnapshot => ({
		...state,
		canUndo: history.canUndo,
		canRedo: history.canRedo,
	});

	function emit(kinds: WorkspaceChangeKind[]): void {
		if (kinds.length === 0) return;
		const changed = new Set<WorkspaceChangeKind>(kinds);
		const snap = getSnapshot();
		for (const listener of listeners) {
			listener(snap, changed);
		}
	}

	/** 改選單一元素，同時取消小節選取。 */
	function selectElement(sel: EditorSelection | null): void {
		state.selection = sel;
		state.measureSelection = null;
	}

	function showStatus(message: string): void {
		state.statusMessage = message;
		emit(['status']);
	}

	/** 點選大譜表的另一行時，工具列的分部設定改為該分部。 */
	function followSelectedPart(): void {
		const { selection, activePartIdx } = state;
		if (!selection || selection.kind === 'meta' || !isGrandStaffView(state)) return;
		if (selection.partIdx === activePartIdx || !('measureNo' in selection) || selection.measureNo <= 0)
			return;
		if (!partViewIndices(state.project!, activePartIdx).includes(selection.partIdx)) return;
		state.activePartIdx = selection.partIdx;
		emit(['activePart']);
	}

	function syncPlayStartFromSelection(sel: EditorSelection | null): void {
		if (
			state.playbackState === 'stopped' &&
			sel &&
			'measureNo' in sel &&
			typeof sel.measureNo === 'number' &&
			sel.measureNo > 0
		) {
			state.playStartMeasureNo = sel.measureNo;
		}
	}

	function setSelection(sel: EditorSelection | null): void {
		selectElement(sel);
		syncPlayStartFromSelection(sel);
		emit(['selection']);
		followSelectedPart();
	}

	function setMeasureSelection(sel: MeasureSelection): void {
		state.selection = null;
		state.measureSelection = sel;
		if (state.playbackState === 'stopped') state.playStartMeasureNo = sel.fromNo;
		state.statusMessage = `已選取${measures.describe(sel)}（Shift＋點選或 Shift＋←→ 調整範圍，Ctrl＋←→ 調整換行，Esc 取消）`;
		emit(['selection', 'status']);
		const [partIdx] = sel.partIdxs;
		if (sel.partIdxs.length === 1 && partIdx !== state.activePartIdx && isGrandStaffView(state)) {
			state.activePartIdx = partIdx!;
			emit(['activePart', 'status']);
		}
	}

	/** 重新檢查拍數並重畫目前檢視；五線譜模組尚未載入時先留空，載入後再畫。 */
	function recomputePagesAndIssues(): void {
		state.crowdedLines = [];
		state.measureLines = [];
		state.measureBoxes = [];
		state.pagesSvg = [];
		state.beatIssues = [];
		const { project, viewMode } = state;
		if (!project) return;
		state.activePartIdx = Math.max(0, Math.min(project.parts.length - 1, state.activePartIdx));
		const { activePartIdx } = state;
		const isScore = viewMode === 'score';
		const visible = isScore
			? project.parts.flatMap((part, idx) => (part.showInScore === false ? [] : [idx]))
			: partViewIndices(project, activePartIdx);
		const invalidMeasuresByPart = new Map<number, Set<number>>();
		for (const partIdx of visible) {
			const part = project.parts[partIdx];
			const issues = part ? validatePartBeats(project.global.measures, part) : [];
			invalidMeasuresByPart.set(partIdx, new Set(issues.map((b) => b.measureNo)));
			for (const issue of issues)
				state.beatIssues.push({
					partIdx,
					partName: part ? displayPartName(part, partIdx) : '',
					issue,
				});
		}
		const hasStaff = isScore ? scoreHasStaff(project) : partViewHasStaff(project, activePartIdx);
		if (hasStaff && !getStaffBuilder()) {
			void loadStaffBuilderAndRedraw();
			return;
		}
		const options = {
			selected: state.selection,
			invalidMeasuresByPart,
			onCrowdedLines: (lines: CrowdedLine[]): void => {
				state.crowdedLines = lines;
			},
			onMeasureLines: (lines: MeasureLine[]): void => {
				state.measureLines = lines;
			},
			onMeasureBox: (box: MeasureBox): void => {
				state.measureBoxes.push(box);
			},
		};
		state.pagesSvg = isScore
			? renderScorePagesSvg(project, options)
			: renderPartPagesSvg(project, activePartIdx, options);
		if (state.measureSelection) {
			state.measureSelection = alignMeasureSelection(state.measureSelection, state.measureBoxes);
		}
	}

	/** 首次顯示五線譜時載入繪圖模組，完成後重畫目前畫面。 */
	async function loadStaffBuilderAndRedraw(): Promise<void> {
		try {
			await loadStaffBuilder();
		} catch (err) {
			showStatus(`五線譜載入失敗：${err instanceof Error ? err.message : String(err)}`);
			return;
		}
		if (state.pagesSvg.length > 0) return;
		redraw();
	}

	function refreshAfterMutation(extraKinds: WorkspaceChangeKind[] = []): void {
		recomputePagesAndIssues();
		playback.clampStart();
		emit(['project', 'pages', 'selection', ...extraKinds]);
	}

	/** 選取或檢視改變時重畫頁面。 */
	function redraw(): void {
		recomputePagesAndIssues();
		emit(['pages', 'selection']);
	}

	function mutate(mutator: (proj: JianpuProject) => boolean, options?: MutateOptions): boolean {
		if (!state.project) return false;
		playback.stop();
		const snapshot = options?.recordHistory === false ? null : structuredClone(state.project);
		const changed = mutator(state.project);
		if (!changed) return false;
		if (snapshot) history.record(snapshot);
		if (options?.clearSelection) selectElement(null);
		if (options?.statusMessage !== undefined) state.statusMessage = options.statusMessage;
		refreshAfterMutation(options?.statusMessage !== undefined ? ['status'] : []);
		return true;
	}

	/** 換成復原或重做後的樂譜，並取消所有選取。 */
	function restore(step: (project: JianpuProject) => JianpuProject | null, message: string): boolean {
		if (!state.project) return false;
		playback.stop();
		const restored = step(state.project);
		if (!restored) return false;
		state.inlineEdit = null;
		state.contextMenu = null;
		state.project = restored;
		selectElement(null);
		state.statusMessage = message;
		refreshAfterMutation(['inlineEdit', 'contextMenu', 'status']);
		return true;
	}

	const undo = (): boolean => restore((project) => history.undo(project), '已復原上一步修改');
	const redo = (): boolean => restore((project) => history.redo(project), '已重做修改');

	function loadProject(
		nextProject: JianpuProject,
		options?: { pathLabel?: string; diskPath?: string; keepHistory?: boolean },
	): void {
		playback.stop();
		state.inlineEdit = null;
		state.contextMenu = null;
		drag.reset();
		state.insertTextMode = false;
		// 清空舊訊息，讓狀態列顯示新專案的摘要
		state.statusMessage = '';
		state.project = nextProject;
		state.pathLabel = options?.pathLabel ?? state.pathLabel;
		state.diskPath = options?.diskPath ?? '';
		state.activePartIdx = 0;
		selectElement(null);
		state.playStartMeasureNo = nextProject.global.measures[0]?.no ?? 1;
		if (!options?.keepHistory) history.clear();
		refreshAfterMutation(['inlineEdit', 'contextMenu', 'dragPreview', 'status']);
	}

	/** 設定目前專案的儲存識別碼（如儲存後新建的專案）；空字串表示尚未儲存。 */
	function setDiskPath(path: string): void {
		state.diskPath = path;
	}

	function setViewMode(mode: ViewMode): void {
		if (state.viewMode === mode) return;
		playback.stop();
		state.viewMode = mode;
		// 「所有分部」的範圍隨檢視而不同
		if (state.measureSelection && state.measureSelection.partIdxs.length > 1) state.measureSelection = null;
		redraw();
	}

	function setActivePart(partIdx: number): void {
		if (!state.project || state.project.parts.length === 0) return;
		const clamped = Math.max(0, Math.min(state.project.parts.length - 1, Math.trunc(partIdx)));
		if (clamped === state.activePartIdx) return;
		state.activePartIdx = clamped;
		recomputePagesAndIssues();
		emit(['pages', 'selection', 'activePart']);
	}

	/** 切換插入模式；只改狀態與狀態列，不動樂譜。 */
	function toggleInsertMode(enabled?: boolean): boolean {
		state.insertMode = enabled ?? !state.insertMode;
		state.statusMessage = state.insertMode
			? '插入模式：開啟（點選音符或小節後按 0–7 插入）'
			: '插入模式：關閉';
		emit(['status']);
		return state.insertMode;
	}

	function toggleInsertTextMode(enabled?: boolean): boolean {
		state.inlineEdit = null;
		state.insertTextMode = enabled ?? !state.insertTextMode;
		state.statusMessage = state.insertTextMode
			? '請點擊譜面（小節內為隨小節移動文字，頁緣為頁面固定文字）'
			: '已退出插入文字模式';
		emit(['inlineEdit', 'status']);
		return state.insertTextMode;
	}

	/** 結束插入文字模式，並在點選的位置插入文字；回傳是否已插入。 */
	function insertTextAt(project: JianpuProject, place: InsertTextPlacement | undefined): boolean {
		state.insertTextMode = false;
		const rawText =
			place?.text !== undefined
				? place.text
				: (host.promptText?.('輸入要插入的文字（留空取消）：', '') ?? null);
		if (!rawText?.trim()) {
			state.statusMessage = '已退出插入文字模式';
			emit(['status']);
			return false;
		}
		const part = place && project.parts[place.partIdx];
		const className = place?.slot !== undefined ? textSlotStyleKey(place.slot) : undefined;
		return mutate((proj) => {
			if (place && place.measureNo !== null && part) {
				const at0X = place.at0X;
				const baseY = place.baselineY;
				const dx =
					at0X !== null && at0X !== undefined && Number.isFinite(at0X) ? Math.round(place.svgX - at0X) : 0;
				const dy =
					baseY !== null && baseY !== undefined && Number.isFinite(baseY)
						? Math.round(place.svgY - baseY)
						: -16;
				return insertAnchoredTextCommand(proj, rawText, {
					anchor: 'measure',
					part: part.id,
					measure: place.measureNo,
					at: 0,
					dx,
					dy,
					className,
				});
			}
			const pageW = place?.pageW || 595;
			const pageH = place?.pageH || 842;
			return insertAnchoredTextCommand(proj, rawText, {
				anchor: 'page',
				page: Math.max(1, place?.pageNo ?? 1),
				x: (place?.svgX ?? pageW * 0.5) / pageW,
				y: (place?.svgY ?? pageH * 0.5) / pageH,
				className,
			});
		});
	}

	function click(
		hit: EditorSelection | null,
		options?: { shift?: boolean; place?: InsertTextPlacement; measure?: MeasureHit | null },
	): { selection: EditorSelection | null; insertedText: boolean } {
		if (drag.consumeClick()) return { selection: state.selection, insertedText: false };
		const hadInline = state.inlineEdit !== null;
		state.inlineEdit = null;
		if (hadInline) emit(['inlineEdit']);
		if (!state.project) return { selection: null, insertedText: false };

		if (state.insertTextMode) {
			const insertedText = insertTextAt(state.project, options?.place);
			return { selection: state.selection, insertedText };
		}

		// 已選取小節時，按住 Shift 點到音符也視為點選該小節
		if (options?.measure && (!hit || (options.shift && state.measureSelection))) {
			const { measure } = options;
			setMeasureSelection(
				options.shift && state.measureSelection
					? extendMeasuresTo(state.measureSelection, measure.box, state.measureBoxes)
					: selectMeasure(measure, state.measureBoxes),
			);
			return { selection: null, insertedText: false };
		}

		if (!hit) {
			if (state.selection !== null || state.measureSelection !== null) {
				setSelection(null);
			}
			return { selection: null, insertedText: false };
		}

		setSelection(options?.shift ? extendSelection(state.selection, hit) : hit);
		return { selection: state.selection, insertedText: false };
	}

	/** 設定輸入框目前歌詞的對齊／占寬；尚無歌詞項目時先記在輸入框，文字存入時一併套用。 */
	function setInlineLyricPlacement(patch: LyricPlacementOverride | 'auto'): boolean {
		const edit = state.inlineEdit;
		if (!state.project || !edit || edit.kind !== 'lyric') return false;
		if (!hasLyricEntry(state.project, edit.sel, edit.verse)) {
			const pendingPlacement = patch === 'auto' ? undefined : { ...edit.pendingPlacement, ...patch };
			state.inlineEdit = { ...edit, pendingPlacement, placement: placementWithPending(pendingPlacement) };
			emit(['inlineEdit']);
			return true;
		}
		const changed = mutate((proj) => setLyricPlacementCommand(proj, edit.sel, edit.verse, patch));
		if (changed) {
			state.inlineEdit = {
				...edit,
				pendingPlacement: undefined,
				placement: lyricPlacementAt(state.project, edit.sel, edit.verse),
			};
			emit(['inlineEdit']);
		}
		return changed;
	}

	/** 開啟輸入框；歌詞選取時以傳入的組號為準，未傳入則用選取的組號。 */
	function openInlineEdit(target: EditorSelection, verse?: number): InlineEditState | null {
		if (!state.project) return null;
		if (
			target.kind === 'lyric' ||
			(target.kind === 'pitch' && isSingableLyricSelection(state.project, target))
		) {
			if (!isSingableLyricSelection(state.project, target)) return null;
			const v = verse ?? (target.kind === 'lyric' ? target.verse : 1);
			state.inlineEdit = {
				kind: 'lyric',
				sel: target.kind === 'lyric' ? { ...target, verse: v } : target,
				verse: v,
				label: `第 ${v} 段歌詞`,
				value: getCurrentLyricDisplayInput(state.project, target, v),
				placement: lyricPlacementAt(state.project, target, v),
			};
			emit(['inlineEdit']);
			return state.inlineEdit;
		}
		if (target.kind === 'meta' || target.kind === 'text' || target.kind === 'chordName') {
			const info = getMetaOrTextLabelAndValue(state.project, target);
			if (!info) return null;
			state.inlineEdit = {
				kind: 'text',
				sel: target,
				label: info.label,
				value: info.value,
			};
			emit(['inlineEdit']);
			return state.inlineEdit;
		}
		return null;
	}

	function doubleClick(hit: EditorSelection | null): InlineEditState | null {
		if (!state.project || !hit) return null;
		setSelection(hit);
		if (hit.kind === 'lyric') return openInlineEdit(hit, hit.verse);
		if (hit.kind === 'meta' || hit.kind === 'text' || hit.kind === 'chordName') return openInlineEdit(hit);
		return null;
	}

	/** 歌詞含 `/` 時的提交：Space、Tab、方向鍵只存第一段；Enter 依序批次填入（見 `fillLyricSegmentsCommand`）。 */
	function commitLyricSegments(
		active: Extract<InlineEditState, { kind: 'lyric' }>,
		value: string,
		step: InlineStepMode,
	): InlineEditState | null {
		const project = state.project!;
		const { sel, verse } = active;
		const segments = splitLyricSegments(value);
		if (step === 'stepNext' || step === 'stepPrev') {
			const next = nextLyricNoteCursor(project, sel, step === 'stepPrev' ? -1 : 1);
			if (next) {
				// 第一段存入目前音符；第一段為空時清除這個音符的歌詞。其餘原樣帶到下一個音符
				const [head = '', ...rest] = value.split('/');
				mutate((proj) => {
					const a = setEventLyricCommand(proj, sel, verse, head.trim());
					return applyPendingPlacement(proj, sel, verse, active.pendingPlacement) || a;
				});
				state.selection = next;
				emit(['selection']);
				const editor = openInlineEdit(next, verse);
				if (editor) editor.value = rest.join('/');
				emit(['inlineEdit']);
				return state.inlineEdit;
			}
		}
		const filled: { result: ReturnType<typeof fillLyricSegmentsCommand> | null } = { result: null };
		mutate((proj) => {
			filled.result = fillLyricSegmentsCommand(proj, sel, verse, segments);
			applyPendingPlacement(proj, sel, verse, active.pendingPlacement);
			return true;
		});
		const result = filled.result;
		if (!result) return null;
		state.selection = result.last;
		emit(['selection']);
		if (result.left.length > 0) {
			state.statusMessage = '歌詞尚未填完';
			const editor = openInlineEdit(result.last, verse);
			if (editor) editor.value = result.left.join('/');
			emit(['status', 'inlineEdit']);
			return state.inlineEdit;
		}
		state.inlineEdit = null;
		emit(['inlineEdit']);
		return null;
	}

	function commitInlineEdit(value: string, step: InlineStepMode = 'close'): InlineEditState | null {
		if (!state.project || !state.inlineEdit) return null;
		const active = state.inlineEdit;
		if (active.kind === 'text') {
			mutate((proj) => setTextContentCommand(proj, active.sel, value));
			state.inlineEdit = null;
			emit(['inlineEdit']);
			return null;
		}
		// ↑/↓：同一音符的上一組／下一組；含 `/` 時第一段存入，其餘帶到新一組的輸入框
		if (step === 'verseUp' || step === 'verseDown') {
			const { sel, verse } = active;
			const [head = '', ...rest] = value.split('/');
			mutate((proj) => {
				const a = setEventLyricCommand(proj, sel, verse, head);
				return applyPendingPlacement(proj, sel, verse, active.pendingPlacement) || a;
			});
			const rows = Math.max(1, partLyricRowCount(state.project.parts[sel.partIdx]!));
			const wanted = verse + (step === 'verseDown' ? 1 : -1);
			const target = Math.min(Math.max(wanted, 1), rows);
			if (target !== wanted) {
				state.statusMessage =
					target < 1 ? '已是第一組歌詞行' : '已是最後一組歌詞行，可用分部管理列的「+」增加';
				emit(['status']);
			}
			if (state.selection?.kind === 'lyric') {
				state.selection = { ...state.selection, verse: target };
				emit(['selection']);
			}
			const editor = openInlineEdit(sel, target);
			if (editor && rest.length > 0) editor.value = rest.join('/');
			return editor;
		}
		if (value.includes('/')) {
			const split = commitLyricSegments(active, value, step);
			// Shift+Enter：批次填完後仍切到下一段（有剩餘時留在原段）
			if (step === 'nextVerse' && !split) {
				if (state.selection?.kind === 'lyric') {
					state.selection = { ...state.selection, verse: active.verse + 1 };
					emit(['selection']);
				}
				return openInlineEdit(active.sel, active.verse + 1);
			}
			return split;
		}
		const { sel, verse } = active;
		mutate((proj) => {
			const a = setEventLyricCommand(proj, sel, verse, value);
			return applyPendingPlacement(proj, sel, verse, active.pendingPlacement) || a;
		});
		if (step === 'nextVerse') {
			if (state.selection?.kind === 'lyric') {
				state.selection = { ...state.selection, verse: verse + 1 };
				emit(['selection']);
			}
			return openInlineEdit(sel, verse + 1);
		}
		if (step === 'stepNext' || step === 'stepPrev') {
			const next = nextLyricNoteCursor(state.project, sel, step === 'stepPrev' ? -1 : 1);
			if (next) {
				state.selection = next;
				emit(['selection']);
				return openInlineEdit(next, verse);
			}
		}
		state.inlineEdit = null;
		emit(['inlineEdit']);
		return null;
	}

	function cancelInlineEdit(): void {
		if (!state.inlineEdit) return;
		state.inlineEdit = null;
		emit(['inlineEdit']);
	}

	function getSelectedEvent(): NoteEvent | null {
		const sel = state.selection;
		if (!state.project || sel?.kind !== 'pitch') return null;
		const pm = findPartMeasure(state.project, sel);
		return pm?.voices[sel.voiceIdx]?.events[sel.eventIdx] ?? null;
	}

	return {
		loadProject,
		setDiskPath,
		setViewMode,
		setActivePart,
		mutate,
		undo,
		redo,
		setSelection,
		setMeasureSelection,
		toggleInsertTextMode,
		toggleInsertMode,
		click,
		doubleClick,
		canDragBarline: drag.canDragBarline,
		beginDrag: drag.begin,
		moveDrag: drag.move,
		endDrag: drag.end,
		cancelDrag: drag.cancel,
		commitDrag: drag.commit,
		openInlineEdit,
		setInlineLyricPlacement,
		commitInlineEdit,
		cancelInlineEdit,
		openContextMenu: menu.open,
		executeContextAction: menu.execute,
		closeContextMenu: menu.close,
		pressKey,
		togglePlayback: playback.toggle,
		stopPlayback: playback.stop,
		getSelectedEvent,
		getSnapshot,
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
}
