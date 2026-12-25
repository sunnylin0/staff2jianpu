import { formatLyricDisplayText } from './elements/text-metrics';
import {
	EditorHistory,
	addChordToneCommand,
	deleteSelectionCommand,
	insertAnchoredTextCommand,
	insertNoteAfterCommand,
	moveAnchoredTextCommand,
	moveBarlineCommand,
	moveLyricAnchorCommand,
	moveMarkCommand,
	moveLyricVerseOffsetCommand,
	moveMeasureNumberAnchorCommand,
	moveMeasureNumberBaseOffsetCommand,
	moveNoteSelection,
	nextLyricNoteCursor,
	nudgeMarkCommand,
	nudgeLyricCommand,
	nudgeMeasureNumberCommand,
	hasAdjustedLines,
	hasAdjustedWidth,
	setLineStartsCommand,
	resetMeasureWidthCommand,
	type MeasureWidthScope,
	resetAllLyricOffsetsCommand,
	resetAllMeasureNumberOffsetsCommand,
	resetLyricOffsetCommand,
	resetMeasureNumberOffsetCommand,
	setAccidentalCommand,
	setAnchoredTextSizeCommand,
	setBeamCommand,
	readMarkOffset,
	setDynamicCommand,
	setEventChordNameCommand,
	setEventLyricCommand,
	setMeasureSkeletonCommand,
	setPitchDegreeCommand,
	setTextContentCommand,
	shiftOctaveCommand,
	shiftStepCommand,
	stepDurationCommand,
	toggleArticulationCommand,
	toggleDotCommand,
	toggleSlurCommand,
	toggleTieCommand,
	toggleTupletCommand,
	validatePartBeats,
	type ArticulationAttr,
	type BeatValidationIssue,
	type EditorSelection,
} from './editor';
import { deleteMeasureCommand, insertMeasureCommand } from './skeleton-edit';
import {
	DEFAULT_PAGE_TEXT_X,
	DEFAULT_PAGE_TEXT_Y,
	renderPartPagesSvg,
	renderScorePagesSvg,
	type CrowdedLine,
} from './jianpu';
import { partViewIndices, partViewColumns } from './grand-staff';
import { restLength } from './multi-rest';
import { moveLineStarts, toggleLineStart } from './line-starts';
import { reflowClip } from './note-reflow';
import {
	clearMeasuresCommand,
	copyMeasures,
	missingMeasures,
	pasteMeasuresCommand,
	type MeasureClip,
} from './measure-clipboard';
import {
	alignMeasureSelection,
	coversMeasure,
	extendMeasuresTo,
	selectMeasure,
	stepMeasuresEnd,
	type MeasureBox,
	type MeasureHit,
	type MeasureSelection,
} from './measure-selection';
import { clampBarlineShift, findInnerBarline, type InnerBarline, type MeasureLine } from './measure-widths';
import {
	buildPlaybackTimeline,
	type PlaybackCursorSlice,
	type PlaybackTimeline,
	type PlayerState,
} from './playback';
import { selectionToDomSelectors } from './selection-codec';
import {
	getStaffBuilder,
	isStaffPart,
	loadStaffBuilder,
	partViewHasStaff,
	scoreHasStaff,
} from './staff-loader';
import { clampFinite, resolveLayout, toggleMeasureBreak } from './styles';
import type { BarLineLeft, BarLineRight, JianpuProject, NoteEvent, Offset2D, Part } from './types';

export type ViewMode = 'part' | 'score';
export type InlineStepMode = 'close' | 'stepNext' | 'stepPrev' | 'nextVerse';

export type WorkspaceChangeKind =
	| 'project'
	| 'pages'
	| 'selection'
	| 'dragPreview'
	| 'inlineEdit'
	| 'contextMenu'
	| 'playback'
	/** 目前分部改變；點選大譜表的另一行時畫面不需重畫。 */
	| 'activePart'
	| 'status';

export interface BeatIssueEntry {
	partIdx: number;
	partName: string;
	issue: BeatValidationIssue;
}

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
}

/** 可直接拖動的記號：和弦名稱與力度。 */
export type MarkSelection = Extract<EditorSelection, { kind: 'chordName' | 'text' }>;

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
	| { kind: 'text'; index: number; pageW: number; pageH: number };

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

export type InlineEditState =
	| {
			kind: 'lyric';
			sel: Extract<EditorSelection, { voiceIdx: number; eventIdx: number }>;
			verse: number;
			label: string;
			value: string;
	  }
	| {
			kind: 'text';
			sel: EditorSelection;
			label: string;
			value: string;
	  };

export interface ContextMenuModel {
	partIdx: number;
	measureNo: number | null;
	title: string;
	sysBreakLabel: '設定手動換行' | '取消手動換行';
	pageBreakLabel: '設定手動換頁' | '取消手動換頁';
	wholeEventLabel: '選取整顆音符／和弦事件' | '取消選取整顆和弦事件';
	availability: {
		pitch: boolean;
		measure: boolean;
		lyric: boolean;
		chordName: boolean;
		dynamic: boolean;
		textSize: boolean;
		delete: boolean;
		resetMeasureNo: boolean;
		resetAllMeasureNo: boolean;
		resetWidth: boolean;
		resetAllWidths: boolean;
		resetLines: boolean;
		copyMeasures: boolean;
		pasteMeasures: boolean;
		resetLyric: boolean;
		resetMark: boolean;
		resetAllLyric: boolean;
	};
}

export type MeasureContentOp = 'copy' | 'cut' | 'paste' | 'pasteNotes' | 'clear';

export type ContextMenuAction =
	| { type: 'toggleSysBreak' }
	| { type: 'togglePageBreak' }
	/** 還原自動換行：清除目前檢視的逐行小節數。 */
	| { type: 'resetLines' }
	/** 複製、剪下、以小節貼上或清空選取的小節。 */
	| { type: 'measureContent'; op: MeasureContentOp }
	| { type: 'openLyric' }
	| { type: 'editChordName'; value?: string }
	| { type: 'resetMark' }
	| { type: 'dynamic'; text: string }
	| { type: 'editTextSize'; size?: number | null }
	| { type: 'toggleWholeEvent' }
	| { type: 'deleteSelection' }
	| { type: 'barline'; side: 'left'; kind: BarLineLeft }
	| { type: 'barline'; side: 'right'; kind: BarLineRight }
	| { type: 'skeleton'; field: 'time' | 'key' | 'tempo' | 'volta' | 'section'; value?: string }
	| { type: 'measureOp'; op: 'insertAfter' | 'delete' }
	| { type: 'measureNoOp'; op: 'resetOne' | 'resetAll' }
	| { type: 'widthOp'; op: 'resetOne' | 'resetAll' }
	| { type: 'lyricOp'; op: 'resetOne' | 'resetAll' }
	| { type: 'pitch'; degree: number }
	| { type: 'chord'; degree: number }
	| { type: 'oct'; dir: 1 | -1 }
	| { type: 'dur'; dir: 1 | -1 }
	| { type: 'dot' }
	| { type: 'acc'; mode: 'sharp' | 'flat' | 'natural' }
	| { type: 'beam'; mode: 'auto' | 'break' | 'join' }
	| { type: 'tie' }
	| { type: 'slur' }
	| { type: 'tuplet' }
	| { type: 'art'; attr: ArticulationAttr }
	| { type: 'insertNote' };

export interface KeyInput {
	key: string;
	code?: string;
	shiftKey?: boolean;
	altKey?: boolean;
	ctrlKey?: boolean;
	metaKey?: boolean;
}

export interface WorkspaceSnapshot {
	project: JianpuProject | null;
	pathLabel: string;
	diskPath: string;
	viewMode: ViewMode;
	activePartIdx: number;
	selection: EditorSelection | null;
	/** 選取的小節；與 `selection` 不會同時存在。 */
	measureSelection: MeasureSelection | null;
	/** 目前檢視中每個小節在頁面上的位置。 */
	measureBoxes: MeasureBox[];
	canUndo: boolean;
	canRedo: boolean;
	pagesSvg: string[];
	beatIssues: BeatIssueEntry[];
	/** 目前檢視中音符放不下的行。 */
	crowdedLines: CrowdedLine[];
	insertTextMode: boolean;
	dragPreview: DragPreview | null;
	inlineEdit: InlineEditState | null;
	contextMenu: ContextMenuModel | null;
	playbackState: PlayerState;
	playStartMeasureNo: number;
	playingJianpuSelectors: string[];
	autoScrollKey: string;
	statusMessage: string;
}

export interface WorkspaceHost {
	promptText?: (title: string, initialValue: string) => string | null;
	playback?: {
		getState(): PlayerState;
		play(
			timeline: PlaybackTimeline,
			onCursor: (active: PlaybackCursorSlice[]) => void,
			onStateChange: (state: PlayerState) => void,
		): void;
		pause(): void;
		resume(): void;
		stop(): void;
	};
}

export interface Workspace {
	loadProject(
		project: JianpuProject,
		options?: { pathLabel?: string; diskPath?: string; keepHistory?: boolean },
	): void;
	setViewMode(mode: ViewMode): void;
	setActivePart(partIdx: number): void;
	mutate(
		mutator: (project: JianpuProject) => boolean,
		options?: { clearSelection?: boolean; statusMessage?: string; recordHistory?: boolean },
	): boolean;
	undo(): boolean;
	redo(): boolean;
	setSelection(sel: EditorSelection | null): void;
	toggleInsertTextMode(enabled?: boolean): boolean;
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
	commitInlineEdit(value: string, step?: InlineStepMode): InlineEditState | null;
	cancelInlineEdit(): void;
	openContextMenu(target: {
		partIdx: number;
		measureNo: number | null;
		hit?: EditorSelection | null;
		measure?: MeasureHit | null;
	}): ContextMenuModel | null;
	executeContextAction(action: ContextMenuAction): boolean;
	closeContextMenu(): void;
	pressKey(input: string | KeyInput): { handled: boolean; mutated: boolean };
	togglePlayback(options?: { scope?: 'part' | 'all'; startMeasureNo?: number }): PlayerState;
	stopPlayback(): void;
	getSelectedEvent(): NoteEvent | null;
	getSnapshot(): WorkspaceSnapshot;
	subscribe(
		listener: (snapshot: WorkspaceSnapshot, changed: ReadonlySet<WorkspaceChangeKind>) => void,
	): () => void;
}

const VALID_TIME_DENOMS = new Set([1, 2, 4, 8, 16, 32, 64]);

type InternalDragState = DragStartInput & {
	origDx: number;
	origDy: number;
	origX: number;
	origY: number;
	anchorType: 'measure' | 'page';
	previewSelector: string;
	/** 拖動小節線時，開始拖動當下的左右兩個小節。 */
	barline?: InnerBarline;
	moved: boolean;
};

function isSingableLyricSelection(
	proj: JianpuProject | null,
	sel: EditorSelection | null,
): sel is Extract<EditorSelection, { voiceIdx: number; eventIdx: number }> {
	if (!proj || !sel || (sel.kind !== 'pitch' && sel.kind !== 'lyric') || sel.voiceIdx !== 0) return false;
	const pm = proj.parts[sel.partIdx]?.measures.find((m) => m.no === sel.measureNo);
	const ev = pm?.voices[0]?.events[sel.eventIdx];
	return Boolean(ev && !ev.grace);
}

/** 可標示和弦名稱的選取：第一聲部的音符、休止符，或既有的和弦名稱。 */
function chordNameTarget(
	proj: JianpuProject | null,
	sel: EditorSelection | null,
): { sel: Extract<EditorSelection, { voiceIdx: number; eventIdx: number }>; ev: NoteEvent } | null {
	if (!proj || !sel || (sel.kind !== 'pitch' && sel.kind !== 'lyric' && sel.kind !== 'chordName'))
		return null;
	if (sel.voiceIdx !== 0) return null;
	const pm = proj.parts[sel.partIdx]?.measures.find((m) => m.no === sel.measureNo);
	const ev = pm?.voices[0]?.events[sel.eventIdx];
	return ev && !ev.grace ? { sel, ev } : null;
}

const isDynamicSelection = (sel: EditorSelection | null): boolean =>
	sel?.kind === 'text' && sel.source === 'dynamics';

const isMoved = (offset: Offset2D | null): boolean => offset !== null && (offset.dx !== 0 || offset.dy !== 0);

function clampSelectionAfterDelete(proj: JianpuProject, sel: EditorSelection): EditorSelection | null {
	if (sel.kind === 'measureNo') {
		const pm = proj.parts[sel.partIdx]?.measures.find((m) => m.no === sel.measureNo);
		return pm ? sel : null;
	}
	if (sel.kind !== 'pitch') return null;
	const part = proj.parts[sel.partIdx];
	const pm = part?.measures.find((m) => m.no === sel.measureNo);
	const events = pm?.voices[sel.voiceIdx]?.events;
	if (!events) return null;
	const minIdx = sel.range && sel.range.length > 0 ? Math.min(...sel.range) : sel.eventIdx;
	const nextIdx = events.length === 0 ? 0 : Math.min(minIdx, events.length - 1);
	return {
		kind: 'pitch',
		partIdx: sel.partIdx,
		measureNo: sel.measureNo,
		voiceIdx: sel.voiceIdx,
		eventIdx: nextIdx,
		pitchIdx: 0,
	};
}

function hasActiveLineBreak(
	layout: JianpuProject['layout'] | undefined,
	pm: Part['measures'][number],
): boolean {
	const mode = resolveLayout(layout).lineBreakMode;
	return mode === 'source' ? Boolean(pm.manualBreak ?? pm.sysBreak) : pm.manualBreak === true;
}

function getCurrentLyricDisplayInput(
	proj: JianpuProject,
	sel: Extract<EditorSelection, { voiceIdx: number; eventIdx: number }>,
	verse: number,
): string {
	const pm = proj.parts[sel.partIdx]?.measures.find((m) => m.no === sel.measureNo);
	const ev = pm?.voices[sel.voiceIdx]?.events[sel.eventIdx];
	const ly = ev?.lyrics.find((l) => l.verse === verse);
	return ly ? formatLyricDisplayText(ly) : '';
}

function getMetaOrTextLabelAndValue(
	proj: JianpuProject,
	sel: EditorSelection,
): { label: string; value: string } | null {
	if (sel.kind === 'meta') {
		const gm = proj.global.measures.find((m) => m.no === (sel.measureNo ?? 1));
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
		const pm = proj.parts[sel.partIdx]?.measures.find((m) => m.no === sel.measureNo);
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

/**
 * 建立簡譜編輯器深層工作區核心：收斂專案狀態、選取、指標拖曳、行內歌詞編輯、右鍵選單、快捷鍵與播放／五線譜同步。
 */
export function createWorkspace(host: WorkspaceHost = {}): Workspace {
	const history = new EditorHistory();
	const listeners = new Set<
		(snapshot: WorkspaceSnapshot, changed: ReadonlySet<WorkspaceChangeKind>) => void
	>();

	let project: JianpuProject | null = null;
	let pathLabel = '';
	let diskPath = '';
	let viewMode: ViewMode = 'part';
	let activePartIdx = 0;
	let selection: EditorSelection | null = null;
	let measureSelection: MeasureSelection | null = null;
	let measureBoxes: MeasureBox[] = [];
	/** 複製的小節；改開其他專案後仍可貼上。 */
	let measureClip: MeasureClip | null = null;
	/** 右鍵選單的複製、貼上等項目作用的小節。 */
	let contextMeasures: MeasureSelection | null = null;
	const onMeasureBox = (box: MeasureBox): void => {
		measureBoxes.push(box);
	};
	let pagesSvg: string[] = [];
	let beatIssues: BeatIssueEntry[] = [];
	let crowdedLines: CrowdedLine[] = [];
	const onCrowdedLines = (lines: CrowdedLine[]): void => {
		crowdedLines = lines;
	};
	/** 目前檢視每一行各小節的寬度。 */
	let measureLines: MeasureLine[] = [];
	const onMeasureLines = (lines: MeasureLine[]): void => {
		measureLines = lines;
	};
	let insertTextMode = false;
	let dragState: InternalDragState | null = null;
	let dragPreview: DragPreview | null = null;
	let suppressNextClick = false;
	let inlineEdit: InlineEditState | null = null;
	let contextMenu: ContextMenuModel | null = null;
	let contextPartIdx = 0;
	let contextMeasureNo: number | null = null;
	let playbackState: PlayerState = host.playback?.getState() ?? 'stopped';
	let playStartMeasureNo = 1;
	let playingJianpuSelectors: string[] = [];
	let autoScrollKey = '';
	let statusMessage = '準備就緒';

	function getSnapshot(): WorkspaceSnapshot {
		return {
			project,
			pathLabel,
			diskPath,
			viewMode,
			activePartIdx,
			selection,
			measureSelection,
			measureBoxes,
			canUndo: history.canUndo,
			canRedo: history.canRedo,
			pagesSvg,
			beatIssues,
			crowdedLines,
			insertTextMode,
			dragPreview,
			inlineEdit,
			contextMenu,
			playbackState,
			playStartMeasureNo,
			playingJianpuSelectors,
			autoScrollKey,
			statusMessage,
		};
	}

	function getSelectedEvent(): NoteEvent | null {
		const sel = selection;
		if (!project || sel?.kind !== 'pitch') return null;
		const pm = project.parts[sel.partIdx]?.measures.find((m) => m.no === sel.measureNo);
		return pm?.voices[sel.voiceIdx]?.events[sel.eventIdx] ?? null;
	}

	function emit(kinds: WorkspaceChangeKind[]): void {
		if (kinds.length === 0) return;
		const changed = new Set<WorkspaceChangeKind>(kinds);
		const snap = getSnapshot();
		for (const listener of listeners) {
			listener(snap, changed);
		}
	}

	function syncPlayStartFromSelection(sel: EditorSelection | null): void {
		if (
			playbackState === 'stopped' &&
			sel &&
			'measureNo' in sel &&
			typeof sel.measureNo === 'number' &&
			sel.measureNo > 0
		) {
			playStartMeasureNo = sel.measureNo;
		}
	}

	function recomputePagesAndIssues(): void {
		crowdedLines = [];
		measureLines = [];
		measureBoxes = [];
		if (!project) {
			pagesSvg = [];
			beatIssues = [];
			return;
		}
		activePartIdx = Math.max(0, Math.min(Math.max(0, project.parts.length - 1), activePartIdx));
		const nextIssues: BeatIssueEntry[] = [];
		if (viewMode === 'score') {
			const invalidByPart = new Map<number, Set<number>>();
			project.parts.forEach((p, idx) => {
				if (p.showInScore === false) return;
				const partIssues = validatePartBeats(project!.global.measures, p);
				invalidByPart.set(idx, new Set(partIssues.map((b) => b.measureNo)));
				for (const issue of partIssues) {
					nextIssues.push({ partIdx: idx, partName: p.name, issue });
				}
			});
			if (scoreHasStaff(project) && !getStaffBuilder()) {
				beatIssues = nextIssues;
				pagesSvg = [];
				void loadStaffBuilderAndRedraw();
				return;
			}
			pagesSvg = renderScorePagesSvg(project, {
				selected: selection,
				invalidMeasuresByPart: invalidByPart,
				onCrowdedLines,
				onMeasureLines,
				onMeasureBox,
			});
		} else {
			const invalidByPart = new Map<number, Set<number>>();
			for (const idx of partViewIndices(project, activePartIdx)) {
				const part = project.parts[idx];
				const partIssues = part ? validatePartBeats(project.global.measures, part) : [];
				invalidByPart.set(idx, new Set(partIssues.map((b) => b.measureNo)));
				for (const issue of partIssues) nextIssues.push({ partIdx: idx, partName: part?.name ?? '', issue });
			}
			beatIssues = nextIssues;
			if (partViewHasStaff(project, activePartIdx) && !getStaffBuilder()) {
				pagesSvg = [];
				void loadStaffBuilderAndRedraw();
				return;
			}
			pagesSvg = renderPartPagesSvg(project, activePartIdx, {
				selected: selection,
				invalidMeasures: invalidByPart.get(activePartIdx),
				invalidMeasuresByPart: invalidByPart,
				onCrowdedLines,
				onMeasureLines,
				onMeasureBox,
			});
		}
		beatIssues = nextIssues;
		if (measureSelection) measureSelection = alignMeasureSelection(measureSelection, measureBoxes);
	}

	/** 首次顯示五線譜時載入繪圖模組，完成後重畫目前畫面。 */
	async function loadStaffBuilderAndRedraw(): Promise<void> {
		try {
			await loadStaffBuilder();
		} catch (err) {
			statusMessage = `五線譜載入失敗：${err instanceof Error ? err.message : String(err)}`;
			emit(['status']);
			return;
		}
		if (pagesSvg.length > 0) return;
		recomputePagesAndIssues();
		emit(['pages', 'selection']);
	}

	function stopPlayback(): void {
		host.playback?.stop();
		const wasActive =
			playbackState !== 'stopped' || playingJianpuSelectors.length > 0 || autoScrollKey !== '';
		playbackState = 'stopped';
		playingJianpuSelectors = [];
		autoScrollKey = '';
		if (wasActive) emit(['playback']);
	}

	function refreshAfterMutation(extraKinds: WorkspaceChangeKind[] = []): void {
		recomputePagesAndIssues();
		const firstNo = project?.global.measures[0]?.no ?? 1;
		const lastNo = project?.global.measures[project.global.measures.length - 1]?.no ?? firstNo;
		playStartMeasureNo = Math.trunc(
			clampFinite(playStartMeasureNo, firstNo, Math.max(firstNo, lastNo), firstNo),
		);
		emit(['project', 'pages', 'selection', ...extraKinds]);
	}

	function loadProject(
		nextProject: JianpuProject,
		options?: { pathLabel?: string; diskPath?: string; keepHistory?: boolean },
	): void {
		stopPlayback();
		inlineEdit = null;
		contextMenu = null;
		dragState = null;
		dragPreview = null;
		insertTextMode = false;
		// 清空舊訊息，讓狀態列顯示新專案的摘要
		statusMessage = '';
		project = nextProject;
		pathLabel = options?.pathLabel ?? pathLabel;
		diskPath = options?.diskPath ?? '';
		activePartIdx = 0;
		selection = null;
		measureSelection = null;
		playStartMeasureNo = nextProject.global.measures[0]?.no ?? 1;
		if (!options?.keepHistory) history.clear();
		refreshAfterMutation(['inlineEdit', 'contextMenu', 'dragPreview', 'status']);
	}

	function setViewMode(mode: ViewMode): void {
		if (viewMode === mode) return;
		stopPlayback();
		viewMode = mode;
		// 「所有分部」的範圍隨檢視而不同
		if (measureSelection && measureSelection.partIdxs.length > 1) measureSelection = null;
		recomputePagesAndIssues();
		emit(['pages', 'selection']);
	}

	function setActivePart(partIdx: number): void {
		if (!project || project.parts.length === 0) return;
		const clamped = Math.max(0, Math.min(project.parts.length - 1, Math.trunc(partIdx)));
		if (clamped === activePartIdx) return;
		activePartIdx = clamped;
		recomputePagesAndIssues();
		emit(['pages', 'selection', 'activePart']);
	}

	function mutate(
		mutator: (proj: JianpuProject) => boolean,
		options?: { clearSelection?: boolean; statusMessage?: string; recordHistory?: boolean },
	): boolean {
		if (!project) return false;
		stopPlayback();
		const snapshot = options?.recordHistory === false ? null : structuredClone(project);
		const changed = mutator(project);
		if (!changed) return false;
		if (snapshot) history.record(snapshot);
		if (options?.clearSelection) {
			selection = null;
			measureSelection = null;
		}
		if (options?.statusMessage !== undefined) statusMessage = options.statusMessage;
		refreshAfterMutation(options?.statusMessage !== undefined ? ['status'] : []);
		return true;
	}

	function undo(): boolean {
		if (!project) return false;
		stopPlayback();
		const nextState = history.undo(project);
		if (!nextState) return false;
		inlineEdit = null;
		contextMenu = null;
		project = nextState;
		selection = null;
		measureSelection = null;
		statusMessage = '已復原上一步修改';
		refreshAfterMutation(['inlineEdit', 'contextMenu', 'status']);
		return true;
	}

	function redo(): boolean {
		if (!project) return false;
		stopPlayback();
		const nextState = history.redo(project);
		if (!nextState) return false;
		inlineEdit = null;
		contextMenu = null;
		project = nextState;
		selection = null;
		measureSelection = null;
		statusMessage = '已重做修改';
		refreshAfterMutation(['inlineEdit', 'contextMenu', 'status']);
		return true;
	}

	/** 點選大譜表的另一行時，工具列的分部設定改為該分部。 */
	function followSelectedPart(): void {
		if (!selection || selection.kind === 'meta' || !isGrandStaffView()) return;
		if (selection.partIdx === activePartIdx || !('measureNo' in selection) || selection.measureNo <= 0)
			return;
		if (!partViewIndices(project!, activePartIdx).includes(selection.partIdx)) return;
		activePartIdx = selection.partIdx;
		emit(['activePart']);
	}

	/** 改選單一元素，同時取消小節選取。 */
	function selectElement(sel: EditorSelection | null): void {
		selection = sel;
		measureSelection = null;
	}

	/** 小節選取的名稱，例如「二胡的第 3～7 小節」。 */
	function describeMeasures({ partIdxs, fromNo, toNo }: MeasureSelection): string {
		const range = fromNo === toNo ? `${fromNo}` : `${fromNo}～${toNo}`;
		const parts = partIdxs.length > 1 ? '所有分部' : (project?.parts[partIdxs[0]!]?.name ?? '此分部');
		return `${parts}的第 ${range} 小節`;
	}

	function showStatus(message: string): void {
		statusMessage = message;
		emit(['status']);
	}

	/** 修改小節內容，並改選受影響的小節。 */
	function mutateMeasures(
		sel: MeasureSelection,
		message: string,
		mutator: (proj: JianpuProject) => boolean,
	): boolean {
		return mutate(
			(proj) => {
				if (!mutator(proj)) return false;
				selectElement(null);
				measureSelection = sel;
				return true;
			},
			{ statusMessage: message },
		);
	}

	/** 貼上複製的小節；`byNote` 為真時依目標拍號重新分配音符。 */
	function pasteMeasures(sel: MeasureSelection, byNote: boolean): boolean {
		if (!project) return false;
		if (!measureClip) {
			showStatus('尚未複製任何小節');
			return false;
		}
		const copied = measureClip.parts.length;
		let { partIdxs } = sel;
		if (copied === 1 && partIdxs.length > 1) {
			partIdxs = [partIdxs.includes(activePartIdx) ? activePartIdx : partIdxs[0]!];
		}
		if (copied > 1 && partIdxs.length === 1) {
			showStatus('複製的是所有分部，請先選取所有分部的小節');
			return false;
		}
		if (copied !== partIdxs.length) {
			showStatus(`複製了 ${copied} 個分部，但選取了 ${partIdxs.length} 個分部，數量相同才能貼上`);
			return false;
		}
		const targets = project.global.measures.filter(({ no }) => no >= sel.fromNo);
		const clip = byNote ? reflowClip(measureClip, targets) : measureClip;
		const target = {
			...sel,
			partIdxs,
			toNo: sel.fromNo + clip.parts[0]!.length - 1,
			anchorNo: sel.fromNo,
			focusNo: sel.fromNo,
		};
		const added = missingMeasures(project, clip, sel.fromNo);
		const extended = added > 0 ? `；曲尾已補 ${added} 小節` : '';
		return mutateMeasures(
			target,
			`已${byNote ? '以音符' : ''}貼到${describeMeasures(target)}${extended}`,
			(proj) => pasteMeasuresCommand(proj, clip, partIdxs, sel.fromNo),
		);
	}

	/** 對選取的小節執行複製、剪下、貼上或清空；回傳是否修改了樂譜。 */
	function runMeasureContentOp(op: MeasureContentOp, sel: MeasureSelection): boolean {
		if (!project) return false;
		if (op === 'paste' || op === 'pasteNotes') return pasteMeasures(sel, op === 'pasteNotes');
		const target = describeMeasures(sel);
		if (op !== 'clear') measureClip = copyMeasures(project, sel);
		if (op === 'copy') {
			showStatus(`已複製${target}（選取目標小節後按 Ctrl＋V 以小節貼上，Ctrl＋Shift＋V 以音符貼上）`);
			return false;
		}
		const verb = op === 'cut' ? '剪下' : '清空';
		const changed = mutateMeasures(sel, `已${verb}${target}`, (proj) => clearMeasuresCommand(proj, sel));
		if (!changed) showStatus(op === 'cut' ? `已複製${target}，原本就沒有內容` : `${target}原本就沒有內容`);
		return changed;
	}

	function setMeasureSelection(sel: MeasureSelection): void {
		selection = null;
		measureSelection = sel;
		if (playbackState === 'stopped') playStartMeasureNo = sel.fromNo;
		statusMessage = `已選取${describeMeasures(sel)}（Shift＋點選或 Shift＋←→ 調整範圍，Ctrl＋←→ 調整換行，Esc 取消）`;
		emit(['selection', 'status']);
		const [partIdx] = sel.partIdxs;
		if (sel.partIdxs.length === 1 && partIdx !== activePartIdx && isGrandStaffView()) {
			activePartIdx = partIdx!;
			emit(['activePart', 'status']);
		}
	}

	function setSelection(sel: EditorSelection | null): void {
		selectElement(sel);
		syncPlayStartFromSelection(sel);
		emit(['selection']);
		followSelectedPart();
	}

	function toggleInsertTextMode(enabled?: boolean): boolean {
		inlineEdit = null;
		insertTextMode = enabled ?? !insertTextMode;
		statusMessage = insertTextMode
			? '請點擊譜面（小節內為隨小節移動文字，頁緣為頁面固定文字）'
			: '已退出插入文字模式';
		emit(['inlineEdit', 'status']);
		return insertTextMode;
	}

	function click(
		hit: EditorSelection | null,
		options?: { shift?: boolean; place?: InsertTextPlacement; measure?: MeasureHit | null },
	): { selection: EditorSelection | null; insertedText: boolean } {
		if (suppressNextClick) {
			suppressNextClick = false;
			return { selection, insertedText: false };
		}
		const hadInline = inlineEdit !== null;
		inlineEdit = null;
		if (hadInline) emit(['inlineEdit']);
		if (!project) return { selection: null, insertedText: false };

		if (insertTextMode) {
			insertTextMode = false;
			const rawText =
				options?.place?.text !== undefined
					? options.place.text
					: (host.promptText?.('輸入要插入的文字（留空取消）：', '') ?? null);
			if (!rawText?.trim()) {
				statusMessage = '已退出插入文字模式';
				emit(['status']);
				return { selection, insertedText: false };
			}
			const place = options?.place;
			const part = place ? project.parts[place.partIdx] : project.parts[activePartIdx];
			const ok = mutate((proj) => {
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
					});
				}
				const pageW = place?.pageW || 595;
				const pageH = place?.pageH || 842;
				return insertAnchoredTextCommand(proj, rawText, {
					anchor: 'page',
					page: Math.max(1, place?.pageNo ?? 1),
					x: (place?.svgX ?? pageW * 0.5) / pageW,
					y: (place?.svgY ?? pageH * 0.5) / pageH,
				});
			});
			return { selection, insertedText: ok };
		}

		// 已選取小節時，按住 Shift 點到音符也視為點選該小節
		if (options?.measure && (!hit || (options.shift && measureSelection))) {
			const { measure } = options;
			setMeasureSelection(
				options.shift && measureSelection
					? extendMeasuresTo(measureSelection, measure.box, measureBoxes)
					: selectMeasure(measure, measureBoxes),
			);
			return { selection: null, insertedText: false };
		}

		if (!hit) {
			if (selection !== null || measureSelection !== null) {
				setSelection(null);
			}
			return { selection: null, insertedText: false };
		}

		if (
			options?.shift &&
			selection?.kind === 'pitch' &&
			hit.kind === 'pitch' &&
			selection.partIdx === hit.partIdx &&
			selection.measureNo === hit.measureNo &&
			selection.voiceIdx === hit.voiceIdx
		) {
			if (selection.eventIdx === hit.eventIdx) {
				setSelection({ ...hit, wholeEvent: !selection.wholeEvent, range: undefined });
			} else {
				const anchor = selection.anchorIdx ?? selection.eventIdx;
				const start = Math.min(anchor, hit.eventIdx);
				const end = Math.max(anchor, hit.eventIdx);
				const range: number[] = [];
				for (let i = start; i <= end; i += 1) range.push(i);
				setSelection({ ...hit, wholeEvent: false, range, anchorIdx: anchor });
			}
		} else {
			setSelection(hit);
		}
		return { selection, insertedText: false };
	}

	function openInlineEdit(target: EditorSelection, verse = 1): InlineEditState | null {
		if (!project) return null;
		if (target.kind === 'lyric' || (target.kind === 'pitch' && isSingableLyricSelection(project, target))) {
			if (!isSingableLyricSelection(project, target)) return null;
			const v = target.kind === 'lyric' ? target.verse : verse;
			inlineEdit = {
				kind: 'lyric',
				sel: target,
				verse: v,
				label: `第 ${v} 段歌詞`,
				value: getCurrentLyricDisplayInput(project, target, v),
			};
			emit(['inlineEdit']);
			return inlineEdit;
		}
		if (target.kind === 'meta' || target.kind === 'text' || target.kind === 'chordName') {
			const info = getMetaOrTextLabelAndValue(project, target);
			if (!info) return null;
			inlineEdit = {
				kind: 'text',
				sel: target,
				label: info.label,
				value: info.value,
			};
			emit(['inlineEdit']);
			return inlineEdit;
		}
		return null;
	}

	function doubleClick(hit: EditorSelection | null): InlineEditState | null {
		if (!project || !hit) return null;
		setSelection(hit);
		if (hit.kind === 'lyric') return openInlineEdit(hit, hit.verse);
		if (hit.kind === 'meta' || hit.kind === 'text' || hit.kind === 'chordName') return openInlineEdit(hit);
		return null;
	}

	function commitInlineEdit(value: string, step: InlineStepMode = 'close'): InlineEditState | null {
		if (!project || !inlineEdit) return null;
		const active = inlineEdit;
		if (active.kind === 'text') {
			mutate((proj) => setTextContentCommand(proj, active.sel, value));
			inlineEdit = null;
			emit(['inlineEdit']);
			return null;
		}
		const { sel, verse } = active;
		mutate((proj) => setEventLyricCommand(proj, sel, verse, value));
		if (step === 'nextVerse') {
			if (selection?.kind === 'lyric') {
				selection = { ...selection, verse: verse + 1 };
				emit(['selection']);
			}
			return openInlineEdit(sel, verse + 1);
		}
		if (step === 'stepNext' || step === 'stepPrev') {
			const next = nextLyricNoteCursor(project, sel, step === 'stepPrev' ? -1 : 1);
			if (next) {
				selection = next;
				emit(['selection']);
				return openInlineEdit(next, verse);
			}
		}
		inlineEdit = null;
		emit(['inlineEdit']);
		return null;
	}

	function cancelInlineEdit(): void {
		if (!inlineEdit) return;
		inlineEdit = null;
		emit(['inlineEdit']);
	}

	/** 總譜中各分部的小節號與索引相同，須限定在該分部的列內。 */
	/** 目前檢視使用的小節寬度範圍。 */
	const widthScope = (): MeasureWidthScope => (viewMode === 'score' ? 'score' : { partIdx: activePartIdx });

	const isGrandStaffView = (): boolean =>
		viewMode === 'part' && project !== null && partViewIndices(project, activePartIdx).length > 1;

	const rowPrefix = (partIdx: number): string =>
		viewMode === 'score' || isGrandStaffView() ? `.score-part-row[data-part-idx="${partIdx}"] ` : '';

	function computeDragPreviewSelector(target: Exclude<DragTargetSpec, BarlineSelection>): string {
		if (target.kind === 'measureNo') {
			if (target.mode === 'base') return '.selectable[data-select-type="measureNo"]';
			return selectionToDomSelectors({
				kind: 'measureNo',
				partIdx: target.partIdx,
				measureNo: target.measureNo,
			})[0]!;
		}
		if (target.kind === 'lyric') {
			if (target.mode === 'verse')
				return `.selectable[data-select-type="lyric"][data-verse="${target.verse}"]`;
			const [selector] = selectionToDomSelectors({
				kind: 'lyric',
				partIdx: target.partIdx,
				measureNo: target.measureNo,
				voiceIdx: target.voiceIdx,
				eventIdx: target.eventIdx,
				verse: target.verse,
			});
			return rowPrefix(target.partIdx) + selector!;
		}
		if (target.kind === 'mark')
			return rowPrefix(target.sel.partIdx) + selectionToDomSelectors(target.sel)[0]!;
		return `.selectable[data-select-type="text"][data-text-source="inserted"][data-index="${target.index}"]`;
	}

	/** 總譜各分部的同一條小節線，以及緊接在後的反覆記號，要一起移動。 */
	function barlinePreviewSelector({ line, left }: InnerBarline, partIdx: number): string {
		const sides = [
			{ measureNo: line[left]!.no, side: 'right' as const },
			{ measureNo: line[left + 1]!.no, side: 'left' as const },
		];
		const selectors = sides.map((bar) => selectionToDomSelectors({ kind: 'barline', partIdx, ...bar })[0]!);
		// 大譜表兩行之間的小節線一起移動
		if (project?.parts.some((part) => part.grandStaffId)) {
			selectors.push(`.grand-staff-bar[data-bar-no="${line[left]!.no}"]`);
		}
		return selectors.join(', ');
	}

	function canDragBarline(sel: BarlineSelection): boolean {
		return findInnerBarline(measureLines, sel) !== null;
	}

	function beginDrag(input: DragStartInput): boolean {
		if (!project || insertTextMode) return false;
		const ly = resolveLayout(project.layout);
		const target = input.target;
		if (target.kind === 'barline') {
			const barline = findInnerBarline(measureLines, target);
			if (!barline) return false;
			dragState = {
				...input,
				origDx: 0,
				origDy: 0,
				origX: 0,
				origY: 0,
				anchorType: 'measure',
				previewSelector: barlinePreviewSelector(barline, target.partIdx),
				barline,
				moved: false,
			};
			return true;
		}
		if (target.kind === 'measureNo') {
			const part = project.parts[target.partIdx];
			if (!part || ly.measureNoPosition === 'none') return false;
			const baseOffset = ly.measureNoOffset[ly.measureNoPosition === 'lineEnd' ? 'lineEnd' : 'lineStart'];
			const pmOffset = part.measures.find((m) => m.no === target.measureNo)?.measureNoOffset;
			dragState = {
				...input,
				origDx: target.mode === 'base' ? baseOffset.dx : (pmOffset?.dx ?? 0),
				origDy: target.mode === 'base' ? baseOffset.dy : (pmOffset?.dy ?? 0),
				origX: 0,
				origY: 0,
				anchorType: 'measure',
				previewSelector: computeDragPreviewSelector(target),
				moved: false,
			};
			return true;
		}
		if (target.kind === 'lyric') {
			const part = project.parts[target.partIdx];
			const pm = part?.measures.find((m) => m.no === target.measureNo);
			const ev = pm?.voices[target.voiceIdx]?.events[target.eventIdx];
			if (!ev) return false;
			const verseBaseOffset = ly.lyricOffsets[String(target.verse)] ?? { dx: 0, dy: 0 };
			const anchorOffset = ev.lyrics.find((l) => l.verse === target.verse)?.offset;
			dragState = {
				...input,
				origDx: target.mode === 'verse' ? verseBaseOffset.dx : (anchorOffset?.dx ?? 0),
				origDy: target.mode === 'verse' ? verseBaseOffset.dy : (anchorOffset?.dy ?? 0),
				origX: 0,
				origY: 0,
				anchorType: 'measure',
				previewSelector: computeDragPreviewSelector(target),
				moved: false,
			};
			return true;
		}
		if (target.kind === 'mark') {
			const offset = readMarkOffset(project, target.sel);
			if (!offset) return false;
			dragState = {
				...input,
				origDx: offset.dx,
				origDy: offset.dy,
				origX: 0,
				origY: 0,
				anchorType: 'measure',
				previewSelector: computeDragPreviewSelector(target),
				moved: false,
			};
			return true;
		}
		const item = project.texts?.[target.index];
		if (!item) return false;
		dragState = {
			...input,
			origDx: item.dx ?? 0,
			origDy: item.dy ?? -16,
			origX: item.x ?? DEFAULT_PAGE_TEXT_X,
			origY: item.y ?? DEFAULT_PAGE_TEXT_Y,
			anchorType: item.anchor,
			previewSelector: computeDragPreviewSelector(target),
			moved: false,
		};
		return true;
	}

	function moveDrag(clientX: number, clientY: number): DragPreview | null {
		if (!dragState) return null;
		const dxPx = clientX - dragState.startClientX;
		const dyPx = clientY - dragState.startClientY;
		const { barline } = dragState;
		// 小節線只能左右移動，上下晃動仍視為點選
		if (!dragState.moved && (barline ? Math.abs(dxPx) : Math.hypot(dxPx, dyPx)) > 4) {
			dragState.moved = true;
		}
		if (!dragState.moved) return null;
		dragPreview = {
			selector: dragState.previewSelector,
			dxSvg: barline ? clampBarlineShift(barline, dxPx * dragState.scaleX) : dxPx * dragState.scaleX,
			dySvg: barline ? 0 : dyPx * dragState.scaleY,
		};
		emit(['dragPreview']);
		return dragPreview;
	}

	function cancelDrag(): void {
		if (!dragState && !dragPreview) return;
		dragState = null;
		dragPreview = null;
		emit(['dragPreview']);
	}

	function applyDragDelta(st: InternalDragState, svgDx: number, svgDy: number): boolean {
		const target = st.target;
		if (target.kind === 'barline') {
			selectElement(target);
			const changed = mutate((proj) => moveBarlineCommand(proj, widthScope(), st.barline!, svgDx));
			if (!changed) emit(['selection']);
			return changed;
		}
		if (target.kind === 'measureNo') {
			selectElement({ kind: 'measureNo', partIdx: target.partIdx, measureNo: target.measureNo });
			const changed = mutate((proj) =>
				target.mode === 'base'
					? moveMeasureNumberBaseOffsetCommand(proj, { dx: st.origDx + svgDx, dy: st.origDy + svgDy })
					: moveMeasureNumberAnchorCommand(proj, target.partIdx, target.measureNo, {
							dx: st.origDx + svgDx,
							dy: st.origDy + svgDy,
						}),
			);
			if (!changed) emit(['selection']);
			return changed;
		}
		if (target.kind === 'lyric') {
			const nextSel: EditorSelection = {
				kind: 'lyric',
				partIdx: target.partIdx,
				measureNo: target.measureNo,
				voiceIdx: target.voiceIdx,
				eventIdx: target.eventIdx,
				verse: target.verse,
			};
			selectElement(nextSel);
			const changed = mutate((proj) =>
				target.mode === 'verse'
					? moveLyricVerseOffsetCommand(proj, target.verse, { dx: st.origDx + svgDx, dy: st.origDy + svgDy })
					: moveLyricAnchorCommand(proj, nextSel, { dx: st.origDx + svgDx, dy: st.origDy + svgDy }),
			);
			if (!changed) emit(['selection']);
			return changed;
		}
		if (target.kind === 'mark') {
			selectElement(target.sel);
			const changed = mutate((proj) =>
				moveMarkCommand(proj, target.sel, { dx: st.origDx + svgDx, dy: st.origDy + svgDy }),
			);
			if (!changed) emit(['selection']);
			return changed;
		}
		return mutate((proj) =>
			st.anchorType === 'measure'
				? moveAnchoredTextCommand(proj, target.index, { dx: st.origDx + svgDx, dy: st.origDy + svgDy })
				: moveAnchoredTextCommand(proj, target.index, {
						x: st.origX + svgDx / target.pageW,
						y: st.origY + svgDy / target.pageH,
					}),
		);
	}

	function endDrag(clientX: number, clientY: number): boolean {
		if (!dragState) return false;
		const st = dragState;
		dragState = null;
		dragPreview = null;
		emit(['dragPreview']);
		if (!st.moved) return false;
		suppressNextClick = true;
		setTimeout(() => {
			suppressNextClick = false;
		}, 0);
		const svgDx = (clientX - st.startClientX) * st.scaleX;
		const svgDy = (clientY - st.startClientY) * st.scaleY;
		return applyDragDelta(st, svgDx, svgDy);
	}

	function commitDrag(target: DragTargetSpec, deltaSvg: { dx: number; dy: number }): boolean {
		if (!beginDrag({ target, startClientX: 0, startClientY: 0, scaleX: 1, scaleY: 1 })) {
			return false;
		}
		const st = dragState!;
		dragState = null;
		dragPreview = null;
		return applyDragDelta(st, deltaSvg.dx, deltaSvg.dy);
	}

	function openContextMenu(target: {
		partIdx: number;
		measureNo: number | null;
		hit?: EditorSelection | null;
		measure?: MeasureHit | null;
	}): ContextMenuModel | null {
		cancelInlineEdit();
		if (!project) {
			closeContextMenu();
			return null;
		}
		const part = project.parts[target.partIdx];
		if (!part) {
			closeContextMenu();
			return null;
		}
		contextPartIdx = target.partIdx;
		const pm =
			target.measureNo !== null && target.measureNo > 0
				? part.measures.find((m) => m.no === target.measureNo)
				: undefined;
		const parsedSel = target.hit ?? null;
		const isPageInsertedText =
			parsedSel?.kind === 'text' && parsedSel.source === 'inserted' && parsedSel.measureNo === 0;
		if (!pm && !isPageInsertedText) {
			closeContextMenu();
			return null;
		}
		const measure = target.measure ?? null;
		// 在選取範圍內按右鍵時保留範圍，點到音符也一樣
		const keepsMeasures =
			measure !== null && measureSelection !== null && coversMeasure(measureSelection, measure);
		if (keepsMeasures) {
			// 選取不變
		} else if (parsedSel) {
			const sameMulti =
				parsedSel.kind === 'pitch' &&
				selection?.kind === 'pitch' &&
				selection.measureNo === parsedSel.measureNo &&
				selection.range?.includes(parsedSel.eventIdx);
			if (!sameMulti) {
				selectElement(parsedSel);
				followSelectedPart();
				syncPlayStartFromSelection(parsedSel);
			}
		} else if (!(pm && selection && 'measureNo' in selection && selection.measureNo === pm.no)) {
			if (measure) setMeasureSelection(selectMeasure(measure, measureBoxes));
			else selectElement(null);
		}
		contextMeasures = keepsMeasures
			? measureSelection
			: measure
				? selectMeasure(measure, measureBoxes)
				: null;

		contextMeasureNo = pm ? pm.no : null;
		const ly = resolveLayout(project.layout);
		const hasMeasure = Boolean(pm);
		const isPitch = selection?.kind === 'pitch';
		contextMenu = {
			partIdx: contextPartIdx,
			measureNo: contextMeasureNo,
			title: pm ? `第 ${pm.no} 小節` : '頁面錨定文字',
			sysBreakLabel: pm && hasLineBreakAt(project, pm.no) ? '取消手動換行' : '設定手動換行',
			pageBreakLabel: pm && pm.pageBreak ? '取消手動換頁' : '設定手動換頁',
			wholeEventLabel:
				selection?.kind === 'pitch' && selection.wholeEvent
					? '取消選取整顆和弦事件'
					: '選取整顆音符／和弦事件',
			availability: {
				pitch: isPitch,
				measure: hasMeasure,
				lyric: isSingableLyricSelection(project, selection),
				chordName: chordNameTarget(project, selection) !== null,
				dynamic: chordNameTarget(project, selection) !== null || isDynamicSelection(selection),
				textSize: selection?.kind === 'text' && selection.source === 'inserted',
				delete: selection !== null,
				resetMeasureNo: hasMeasure && ly.measureNoPosition !== 'none',
				resetAllMeasureNo: ly.measureNoPosition !== 'none',
				resetWidth: pm !== undefined && hasAdjustedWidth(project, widthScope(), pm.no),
				resetAllWidths: hasAdjustedWidth(project, widthScope()),
				resetLines: hasAdjustedLines(project, widthScope()),
				copyMeasures: contextMeasures !== null,
				pasteMeasures: contextMeasures !== null && measureClip !== null,
				resetLyric: selection?.kind === 'lyric',
				resetMark: Boolean(selection && isMoved(readMarkOffset(project, selection))),
				resetAllLyric: true,
			},
		};
		emit(['selection', 'contextMenu']);
		return contextMenu;
	}

	/** 目前檢視中共用換行的分部：總譜為所有顯示的分部，分譜為該分部或整組大譜表。 */
	function lineBreakParts(proj: JianpuProject): Part[] {
		if (viewMode === 'score') return proj.parts.filter((p) => p.showInScore !== false);
		return partViewIndices(proj, activePartIdx).map((idx) => proj.parts[idx]!);
	}

	/** 目前檢視每一行各欄的小節號。 */
	const lineMeasureNos = (): number[][] => measureLines.map((line) => line.map(({ no }) => no));

	/** 指定小節是否有可取消的換行；調整過每行小節數時，以目前的行首為準。 */
	function hasLineBreakAt(proj: JianpuProject, measureNo: number): boolean {
		if (!hasAdjustedLines(proj, widthScope())) return partsBreakingAt(proj, measureNo).length > 0;
		return measureLines.slice(1).some((line) => line[0]?.no === measureNo);
	}

	/** 在調整過每行小節數的檢視設定或取消換行，只影響目前的總譜或分譜。 */
	function toggleAdjustedBreak(measureNo: number): boolean {
		if (!project) return false;
		const startsPage = lineBreakParts(project).some((p) =>
			p.measures.some((m) => m.no === measureNo && m.pageBreak),
		);
		const starts = startsPage ? null : toggleLineStart(lineMeasureNos(), measureNo);
		if (starts) return mutate((proj) => setLineStartsCommand(proj, widthScope(), starts));
		showStatus(startsPage ? '這一小節已因手動換頁而另起一行' : '第一小節本來就是行首');
		return false;
	}

	/** 把選取小節所在行的第一小節移到前一行（`-1`），或最後一小節移到後一行（`1`）。 */
	function moveSelectedLine(measureNo: number, dir: 1 | -1): boolean {
		if (!project) return false;
		const parts = lineBreakParts(project);
		const starts = moveLineStarts(lineMeasureNos(), measureNo, dir, (no) =>
			parts.some((p) => p.measures.some((m) => m.no === no && m.pageBreak)),
		);
		if (starts) return mutate((proj) => setLineStartsCommand(proj, widthScope(), starts));
		statusMessage = dir === -1 ? '這一行前面沒有可以移入的行' : '這一行只有一小節，而且後面沒有可以移入的行';
		emit(['status']);
		return false;
	}

	/** 目前檢視中，在指定小節有換行的分部。 */
	function partsBreakingAt(proj: JianpuProject, measureNo: number): Part[] {
		return lineBreakParts(proj).filter((p) =>
			p.measures.some((m) => m.no === measureNo && hasActiveLineBreak(proj.layout, m)),
		);
	}

	function closeContextMenu(): void {
		if (!contextMenu) return;
		contextMenu = null;
		emit(['contextMenu']);
	}

	/** 小節所在欄的最後一小節；分譜中合併的數小節休止，右側小節線屬於最後一小節。 */
	function columnEndNo(proj: JianpuProject, partIdx: number, measureNo: number): number {
		if (viewMode === 'score') return measureNo;
		const column = partViewColumns(proj, partIdx).find((c) => c.globalMeasure.no === measureNo);
		return measureNo + restLength(column?.measures[0]) - 1;
	}

	function executeDeleteSelection(): boolean {
		if (!selection || !project) return false;
		const sel = selection;
		const target =
			sel.kind === 'barline' && sel.side === 'right'
				? { ...sel, measureNo: columnEndNo(project, sel.partIdx, sel.measureNo) }
				: sel;
		const did = mutate((proj) => deleteSelectionCommand(proj, target));
		if (!did) return false;
		selection = clampSelectionAfterDelete(project, sel);
		recomputePagesAndIssues();
		emit(['pages', 'selection']);
		return true;
	}

	function applySkeletonAction(
		field: 'time' | 'key' | 'tempo' | 'volta' | 'section',
		providedValue?: string,
	): boolean {
		if (!project || contextMeasureNo === null) return false;
		const mNo = contextMeasureNo;
		const gm = project.global.measures.find((m) => m.no === mNo);
		if (!gm) return false;
		const ask = (title: string, defVal: string): string | null =>
			providedValue !== undefined ? providedValue : (host.promptText?.(title, defVal) ?? null);

		if (field === 'time') {
			const raw = ask(
				'設定拍號（例如 4/4、3/4、6/8），延續到下一個拍號變更：',
				`${gm.time[0]}/${gm.time[1]}`,
			);
			if (!raw) return false;
			const m = raw.trim().match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
			if (!m) return false;
			const num = Number(m[1]);
			const den = Number(m[2]);
			if (num < 1 || num > 32 || !VALID_TIME_DENOMS.has(den)) return false;
			return mutate((proj) => setMeasureSkeletonCommand(proj, mNo, { time: [num, den] }));
		}
		if (field === 'key') {
			const raw = ask(
				'設定原譜調號升降記號數（-7..7，例如 C=0、G=1、F=-1），延續到下一個調號變更：',
				String(gm.key),
			);
			if (raw === null || raw.trim() === '') return false;
			const k = Math.trunc(Number(raw));
			if (!Number.isFinite(k) || k < -7 || k > 7) return false;
			return mutate((proj) => setMeasureSkeletonCommand(proj, mNo, { key: k }));
		}
		if (field === 'tempo') {
			const raw = ask('設定速度 BPM（留空清除）：', gm.tempo ? String(gm.tempo.bpm) : '');
			if (raw === null) return false;
			const trimmed = raw.trim();
			const bpm = trimmed ? Math.trunc(Number(trimmed)) : null;
			if (bpm !== null && (!Number.isFinite(bpm) || bpm < 20 || bpm > 360)) return false;
			return mutate((proj) =>
				setMeasureSkeletonCommand(proj, mNo, { tempo: bpm ? { beat: '4', bpm } : null }),
			);
		}
		if (field === 'volta') {
			const raw = ask('設定反覆跳房（例如 1 或 2，留空清除）：', gm.volta ?? '');
			if (raw === null) return false;
			return mutate((proj) => setMeasureSkeletonCommand(proj, mNo, { volta: raw.trim() || null }));
		}
		const raw = ask('設定段落標題（留空清除）：', gm.section ?? '');
		if (raw === null) return false;
		return mutate((proj) => setMeasureSkeletonCommand(proj, mNo, { section: raw.trim() || null }));
	}

	function executeContextAction(action: ContextMenuAction): boolean {
		if (!project) return false;
		const finish = (ok: boolean): boolean => {
			closeContextMenu();
			return ok;
		};

		switch (action.type) {
			case 'toggleSysBreak':
			case 'togglePageBreak': {
				if (contextMeasureNo === null) return finish(false);
				const kind = action.type === 'toggleSysBreak' ? 'sysBreak' : 'pageBreak';
				const pIdx = contextPartIdx;
				const mNo = contextMeasureNo;
				if (kind === 'sysBreak' && hasAdjustedLines(project, widthScope())) {
					return finish(toggleAdjustedBreak(mNo));
				}
				return finish(
					mutate((proj) => {
						const p = proj.parts[pIdx];
						const m = p?.measures.find((x) => x.no === mNo);
						if (!p || !m) return false;
						if (kind === 'pageBreak') return toggleMeasureBreak(p, mNo, kind, !m.pageBreak);
						// 各分部共用換行，取消時要一起取消才會生效
						const breaking = partsBreakingAt(proj, mNo);
						if (breaking.length === 0) return toggleMeasureBreak(p, mNo, kind, true);
						for (const part of breaking) toggleMeasureBreak(part, mNo, kind, false);
						return true;
					}),
				);
			}
			case 'resetLines':
				return finish(mutate((proj) => setLineStartsCommand(proj, widthScope(), undefined)));
			case 'measureContent':
				return finish(contextMeasures !== null && runMeasureContentOp(action.op, contextMeasures));
			case 'openLyric': {
				if (!isSingableLyricSelection(project, selection)) return finish(false);
				openInlineEdit(selection, selection.kind === 'lyric' ? selection.verse : 1);
				return finish(true);
			}
			case 'editChordName': {
				const target = chordNameTarget(project, selection);
				if (!target) return finish(false);
				const raw =
					action.value ??
					host.promptText?.(
						'設定和弦名稱（例如 Am7、F#m、G/B；長音中途換和弦可用多個空白隔開；留空清除）：',
						target.ev.chordName ?? '',
					);
				if (raw === null || raw === undefined) return finish(false);
				return finish(mutate((proj) => setEventChordNameCommand(proj, target.sel, raw)));
			}
			case 'dynamic': {
				const sel = selection;
				if (!sel) return finish(false);
				return finish(mutate((proj) => setDynamicCommand(proj, sel, action.text)));
			}
			case 'resetMark': {
				const sel = selection;
				if (!sel) return finish(false);
				return finish(mutate((proj) => moveMarkCommand(proj, sel, { dx: 0, dy: 0 })));
			}
			case 'editTextSize': {
				if (selection?.kind !== 'text' || selection.source !== 'inserted') return finish(false);
				const idx = selection.index;
				const curSize = project.texts?.[idx]?.size;
				let sz: number | null | undefined = action.size;
				if (sz === undefined) {
					const raw = host.promptText?.(
						'設定此插入文字字級（pt，留空恢復類別預設）：',
						curSize ? String(curSize) : '',
					);
					if (raw === null || raw === undefined) return finish(false);
					const trimmed = raw.trim();
					sz = trimmed ? Number(trimmed) : null;
				}
				if (sz !== null && !Number.isFinite(sz)) return finish(false);
				return finish(mutate((proj) => setAnchoredTextSizeCommand(proj, idx, sz ?? null)));
			}
			case 'toggleWholeEvent': {
				if (selection?.kind !== 'pitch') return finish(false);
				selection = { ...selection, wholeEvent: !selection.wholeEvent, range: undefined };
				recomputePagesAndIssues();
				emit(['pages', 'selection']);
				return finish(true);
			}
			case 'deleteSelection':
				return finish(executeDeleteSelection());
			case 'barline': {
				if (contextMeasureNo === null) return finish(false);
				const mNo = contextMeasureNo;
				return finish(
					mutate((proj) =>
						action.side === 'left'
							? setMeasureSkeletonCommand(proj, mNo, { barLeft: action.kind })
							: setMeasureSkeletonCommand(proj, columnEndNo(proj, contextPartIdx, mNo), {
									barRight: action.kind,
								}),
					),
				);
			}
			case 'skeleton':
				return finish(applySkeletonAction(action.field, action.value));
			case 'measureOp': {
				if (contextMeasureNo === null) return finish(false);
				const mNo = contextMeasureNo;
				return finish(
					mutate(
						(proj) =>
							action.op === 'insertAfter' ? insertMeasureCommand(proj, mNo) : deleteMeasureCommand(proj, mNo),
						{ clearSelection: true },
					),
				);
			}
			case 'measureNoOp': {
				const pIdx = contextPartIdx;
				if (action.op === 'resetOne') {
					if (contextMeasureNo === null) return finish(false);
					const mNo = contextMeasureNo;
					return finish(mutate((proj) => resetMeasureNumberOffsetCommand(proj, pIdx, mNo)));
				}
				return finish(mutate((proj) => resetAllMeasureNumberOffsetsCommand(proj, pIdx)));
			}
			case 'widthOp': {
				if (action.op === 'resetAll') {
					return finish(mutate((proj) => resetMeasureWidthCommand(proj, widthScope())));
				}
				if (contextMeasureNo === null) return finish(false);
				const mNo = contextMeasureNo;
				return finish(mutate((proj) => resetMeasureWidthCommand(proj, widthScope(), mNo)));
			}
			case 'lyricOp': {
				const pIdx = contextPartIdx;
				if (action.op === 'resetOne') {
					if (selection?.kind !== 'lyric') return finish(false);
					const sel = selection;
					return finish(mutate((proj) => resetLyricOffsetCommand(proj, sel)));
				}
				return finish(mutate((proj) => resetAllLyricOffsetsCommand(proj, pIdx)));
			}
			default: {
				const sel = selection;
				if (!sel) return finish(false);
				let did = false;
				if (action.type === 'pitch') did = mutate((proj) => setPitchDegreeCommand(proj, sel, action.degree));
				else if (action.type === 'chord')
					did = mutate((proj) => addChordToneCommand(proj, sel, action.degree));
				else if (action.type === 'oct') did = mutate((proj) => shiftOctaveCommand(proj, sel, action.dir));
				else if (action.type === 'dur') did = mutate((proj) => stepDurationCommand(proj, sel, action.dir));
				else if (action.type === 'dot') did = mutate((proj) => toggleDotCommand(proj, sel));
				else if (action.type === 'acc') did = mutate((proj) => setAccidentalCommand(proj, sel, action.mode));
				else if (action.type === 'beam') did = mutate((proj) => setBeamCommand(proj, sel, action.mode));
				else if (action.type === 'tie') did = mutate((proj) => toggleTieCommand(proj, sel));
				else if (action.type === 'slur') did = mutate((proj) => toggleSlurCommand(proj, sel));
				else if (action.type === 'tuplet') did = mutate((proj) => toggleTupletCommand(proj, sel));
				else if (action.type === 'art')
					did = mutate((proj) => toggleArticulationCommand(proj, sel, action.attr));
				else if (action.type === 'insertNote') did = mutate((proj) => insertNoteAfterCommand(proj, sel));
				return finish(did);
			}
		}
	}

	function pressKey(rawInput: string | KeyInput): { handled: boolean; mutated: boolean } {
		const input: KeyInput = typeof rawInput === 'string' ? { key: rawInput } : rawInput;
		const key = input.key;
		const code = input.code ?? '';
		const shiftKey = Boolean(input.shiftKey);
		const altKey = Boolean(input.altKey);
		const ctrlOrMeta = Boolean(input.ctrlKey || input.metaKey);

		if (key === 'Escape') {
			closeContextMenu();
			cancelInlineEdit();
			if (insertTextMode) toggleInsertTextMode(false);
			if (measureSelection) setSelection(null);
			return { handled: true, mutated: false };
		}
		if (!project) return { handled: false, mutated: false };

		if (code === 'Space' && !altKey && !ctrlOrMeta) {
			togglePlayback();
			return { handled: true, mutated: false };
		}
		if (ctrlOrMeta && key.toLowerCase() === 'z') {
			return { handled: true, mutated: shiftKey ? redo() : undo() };
		}
		if (ctrlOrMeta && key.toLowerCase() === 'y') {
			return { handled: true, mutated: redo() };
		}
		if (measureSelection) {
			const contentOp =
				key === 'Delete' || key === 'Backspace'
					? ctrlOrMeta
						? undefined
						: 'clear'
					: ctrlOrMeta && !shiftKey
						? ({ c: 'copy', x: 'cut', v: 'paste' } as const)[key.toLowerCase()]
						: ctrlOrMeta && key.toLowerCase() === 'v'
							? 'pasteNotes'
							: undefined;
			if (contentOp && !altKey) {
				return { handled: true, mutated: runMeasureContentOp(contentOp, measureSelection) };
			}
			const isArrow = key === 'ArrowLeft' || key === 'ArrowRight';
			if (!isArrow || altKey || shiftKey === ctrlOrMeta) return { handled: false, mutated: false };
			const dir = key === 'ArrowRight' ? 1 : -1;
			if (ctrlOrMeta) return { handled: true, mutated: moveSelectedLine(measureSelection.focusNo, dir) };
			setMeasureSelection(stepMeasuresEnd(measureSelection, dir, measureBoxes));
			return { handled: true, mutated: false };
		}
		if (!selection || ctrlOrMeta) return { handled: false, mutated: false };

		const sel = selection;
		if (key === 'Delete' || key === 'Backspace') {
			return { handled: true, mutated: executeDeleteSelection() };
		}
		if (
			sel.kind === 'measureNo' &&
			(key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown')
		) {
			const step = shiftKey ? 5 : 1;
			const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
			const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
			return {
				handled: true,
				mutated: mutate((proj) => nudgeMeasureNumberCommand(proj, sel, dx, dy, altKey ? 'base' : 'anchor')),
			};
		}
		const isMark = sel.kind === 'chordName' || isDynamicSelection(sel);
		if (
			(sel.kind === 'lyric' || isMark) &&
			(key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown')
		) {
			const step = shiftKey ? 5 : 1;
			const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
			const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
			return {
				handled: true,
				mutated: mutate((proj) =>
					isMark
						? nudgeMarkCommand(proj, sel, dx, dy)
						: nudgeLyricCommand(proj, sel, dx, dy, altKey ? 'verse' : 'anchor'),
				),
			};
		}
		if (key === 'Insert' && !altKey) {
			return { handled: true, mutated: mutate((proj) => insertNoteAfterCommand(proj, sel)) };
		}
		if ((key === 'ArrowLeft' || key === 'ArrowRight') && !altKey) {
			const next = moveNoteSelection(
				project,
				sel,
				key === 'ArrowLeft' ? -1 : 1,
				shiftKey,
				viewMode === 'score',
			);
			if (next) {
				selection = next;
				syncPlayStartFromSelection(next);
				recomputePagesAndIssues();
				emit(['pages', 'selection']);
			}
			return { handled: true, mutated: false };
		}
		if ((key === 'ArrowUp' || key === 'ArrowDown') && !altKey) {
			const delta = key === 'ArrowUp' ? 1 : -1;
			// 五線譜一次移動一個音級，加 Shift 為八度；簡譜一律為八度
			const command = !shiftKey && isStaffPart(project, sel.partIdx) ? shiftStepCommand : shiftOctaveCommand;
			return { handled: true, mutated: mutate((proj) => command(proj, sel, delta)) };
		}
		if (key === '#' && !altKey) {
			return { handled: true, mutated: mutate((proj) => setAccidentalCommand(proj, sel, 'sharp')) };
		}
		if ((shiftKey && /^Digit[124567]$/.test(code)) || (altKey && /^Digit[1-7]$/.test(code))) {
			return {
				handled: true,
				mutated: mutate((proj) => addChordToneCommand(proj, sel, Number(code.slice(5)))),
			};
		}
		if (altKey) return { handled: false, mutated: false };

		if (!shiftKey && /^[0-7]$/.test(key)) {
			const mutated =
				key === '3' && sel.kind === 'pitch' && sel.range?.length === 3
					? mutate((proj) => toggleTupletCommand(proj, sel))
					: mutate((proj) => setPitchDegreeCommand(proj, sel, Number(key)));
			return { handled: true, mutated };
		}
		if (key === '+' || key === '=' || code === 'NumpadAdd' || (key === 'Process' && code === 'Equal')) {
			return { handled: true, mutated: mutate((proj) => stepDurationCommand(proj, sel, 1)) };
		}
		if ((key === '-' || code === 'NumpadSubtract' || (key === 'Process' && code === 'Minus')) && !shiftKey) {
			return { handled: true, mutated: mutate((proj) => stepDurationCommand(proj, sel, -1)) };
		}
		if (key === '_') {
			return { handled: true, mutated: mutate((proj) => toggleArticulationCommand(proj, sel, 'tenuto')) };
		}
		if (key === '>' || (shiftKey && code === 'Period')) {
			return { handled: true, mutated: mutate((proj) => toggleArticulationCommand(proj, sel, 'staccato')) };
		}
		if (key === '.') {
			return { handled: true, mutated: mutate((proj) => toggleDotCommand(proj, sel)) };
		}
		if (shiftKey && code === 'KeyB') {
			return { handled: true, mutated: mutate((proj) => setBeamCommand(proj, sel)) };
		}
		if (!shiftKey && (code === 'KeyB' || key.toLowerCase() === 'b')) {
			return { handled: true, mutated: mutate((proj) => setAccidentalCommand(proj, sel, 'flat')) };
		}
		if (
			!shiftKey &&
			(code === 'KeyL' || key.toLowerCase() === 'l') &&
			isSingableLyricSelection(project, sel)
		) {
			openInlineEdit(sel, sel.kind === 'lyric' ? sel.verse : 1);
			return { handled: true, mutated: false };
		}

		const lower = key.toLowerCase();
		if (code === 'KeyN' || (!code && lower === 'n')) {
			return { handled: true, mutated: mutate((proj) => setAccidentalCommand(proj, sel, 'natural')) };
		}
		if (code === 'KeyT' || (!code && lower === 't')) {
			return { handled: true, mutated: mutate((proj) => toggleTieCommand(proj, sel)) };
		}
		if (code === 'KeyS' || (!code && lower === 's')) {
			return { handled: true, mutated: mutate((proj) => toggleSlurCommand(proj, sel)) };
		}
		if (code === 'KeyA' || (!code && lower === 'a')) {
			return { handled: true, mutated: mutate((proj) => toggleArticulationCommand(proj, sel, 'accent')) };
		}
		if (code === 'KeyM' || (!code && lower === 'm')) {
			return { handled: true, mutated: mutate((proj) => toggleArticulationCommand(proj, sel, 'marcato')) };
		}
		if (code === 'KeyF' || (!code && lower === 'f')) {
			return { handled: true, mutated: mutate((proj) => toggleArticulationCommand(proj, sel, 'fermata')) };
		}
		if (code === 'KeyR' || (!code && lower === 'r')) {
			return { handled: true, mutated: mutate((proj) => toggleArticulationCommand(proj, sel, 'tremolo')) };
		}
		return { handled: false, mutated: false };
	}

	function applyPlaybackCursors(activeCursors: PlaybackCursorSlice[]): void {
		if (activeCursors.length === 0) {
			if (playingJianpuSelectors.length > 0) {
				playingJianpuSelectors = [];
				emit(['playback']);
			}
			return;
		}
		const visibleParts =
			viewMode === 'part' && project ? new Set(partViewIndices(project, activePartIdx)) : null;
		const nextJianpu: string[] = [];
		let nextScrollKey = '';

		for (const cur of activeCursors) {
			if (visibleParts && !visibleParts.has(cur.partIdx)) continue;
			const prefix = rowPrefix(cur.partIdx);
			nextJianpu.push(
				`${prefix}.selectable[data-select-type="pitch"][data-measure-no="${cur.measureNo}"][data-voice-idx="${cur.voiceIdx}"][data-event-idx="${cur.eventIdx}"]`,
			);
			if (!nextScrollKey) nextScrollKey = `${cur.measureNo}:${cur.voiceIdx}:${cur.eventIdx}`;
		}

		playingJianpuSelectors = nextJianpu;
		if (nextScrollKey) autoScrollKey = nextScrollKey;
		emit(['playback']);
	}

	function togglePlayback(options?: { scope?: 'part' | 'all'; startMeasureNo?: number }): PlayerState {
		if (!project || !host.playback) return playbackState;
		const state = host.playback.getState();
		if (state === 'playing') {
			host.playback.pause();
			playbackState = 'paused';
			emit(['playback']);
			return playbackState;
		}
		if (state === 'paused') {
			host.playback.resume();
			playbackState = 'playing';
			emit(['playback']);
			return playbackState;
		}

		const firstNo = project.global.measures[0]?.no ?? 1;
		const lastNo = project.global.measures[project.global.measures.length - 1]?.no ?? firstNo;
		const startNo = Math.trunc(
			clampFinite(options?.startMeasureNo ?? playStartMeasureNo, firstNo, Math.max(firstNo, lastNo), firstNo),
		);
		playStartMeasureNo = startNo;
		const timeline = buildPlaybackTimeline(project, {
			partIdx: options?.scope === 'all' ? null : partViewIndices(project, activePartIdx),
			startMeasureNo: startNo,
		});
		if (timeline.totalDurationSec <= 0) {
			statusMessage = '無可播放的小節內容';
			emit(['status']);
			return playbackState;
		}
		playbackState = 'playing';
		emit(['playback']);
		host.playback.play(
			timeline,
			(active) => applyPlaybackCursors(active),
			(nextState) => {
				playbackState = nextState;
				if (nextState === 'stopped') {
					playingJianpuSelectors = [];
					autoScrollKey = '';
				}
				emit(['playback']);
			},
		);
		return playbackState;
	}

	return {
		loadProject,
		setViewMode,
		setActivePart,
		mutate,
		undo,
		redo,
		setSelection,
		toggleInsertTextMode,
		click,
		doubleClick,
		canDragBarline,
		beginDrag,
		moveDrag,
		endDrag,
		cancelDrag,
		commitDrag,
		openInlineEdit,
		commitInlineEdit,
		cancelInlineEdit,
		openContextMenu,
		executeContextAction,
		closeContextMenu,
		pressKey,
		togglePlayback,
		stopPlayback,
		getSelectedEvent,
		getSnapshot,
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
}
