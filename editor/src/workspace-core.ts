/** 編輯器各操作模組共用的狀態、基本操作與檢視判斷。狀態由 `createWorkspace` 建立。 */
import { partViewIndices } from './grand-staff';
import type { BeatValidationIssue, EditorSelection } from './editor';
import type { LyricPlacement } from './lyric-align';
import type { MeasureWidthScope } from './measure-layout-scope';
import type { CrowdedLine } from './jianpu';
import type { MeasureBox, MeasureSelection } from './measure-selection';
import type { MeasureLine } from './measure-widths';
import type { PlayerState } from './playback';
import type { DurationValue, JianpuProject, LyricPlacementOverride, NoteEvent, PartMeasure } from './types';
import type { DragPreview } from './workspace-drag';
import type { ContextMenuModel } from './workspace-menu-items';

export type ViewMode = 'part' | 'score';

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

/** 指向單一音符事件的選取。 */
export type EventSelection = Extract<EditorSelection, { voiceIdx: number; eventIdx: number }>;

export type InlineEditState =
	| {
			kind: 'lyric';
			sel: EventSelection;
			verse: number;
			label: string;
			value: string;
			/** 目前生效的對齊與占寬，供輸入框按鈕顯示。 */
			placement: LyricPlacement;
			/** 尚無歌詞項目時先記在輸入框的對齊設定，文字存入時一併套用。 */
			pendingPlacement?: LyricPlacementOverride;
	  }
	| { kind: 'text'; sel: EditorSelection; label: string; value: string };

export interface WorkspaceState {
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
	/** 目前檢視每一行各小節的寬度。 */
	measureLines: MeasureLine[];
	pagesSvg: string[];
	beatIssues: BeatIssueEntry[];
	/** 目前檢視中音符放不下的行。 */
	crowdedLines: CrowdedLine[];
	insertTextMode: boolean;
	/** 插入模式：選取音符或小節後按 0–7 插入新音（見 `Insert` 鍵）。 */
	insertMode: boolean;
	/** 插入模式下新音的時值；沿用上一次輸入的時值。 */
	insertDuration: DurationValue;
	dragPreview: DragPreview | null;
	inlineEdit: InlineEditState | null;
	contextMenu: ContextMenuModel | null;
	playbackState: PlayerState;
	playStartMeasureNo: number;
	playingJianpuSelectors: string[];
	autoScrollKey: string;
	statusMessage: string;
}

export interface MutateOptions {
	clearSelection?: boolean;
	statusMessage?: string;
	recordHistory?: boolean;
}

/** 各操作模組改變狀態的唯一途徑；修改樂譜一律經過 `mutate`，才會記錄復原與重畫。 */
export interface WorkspaceCore {
	readonly state: WorkspaceState;
	emit(kinds: WorkspaceChangeKind[]): void;
	mutate(mutator: (project: JianpuProject) => boolean, options?: MutateOptions): boolean;
	/** 樂譜沒有改變，但選取改變而需要重畫頁面。 */
	redraw(): void;
	showStatus(message: string): void;
	/** 改選單一元素並取消小節選取，不通知畫面。 */
	selectElement(sel: EditorSelection | null): void;
	setSelection(sel: EditorSelection | null): void;
	setMeasureSelection(sel: MeasureSelection): void;
	/** 點選大譜表的另一行時，工具列的分部設定改為該分部。 */
	followSelectedPart(): void;
	syncPlayStartFromSelection(sel: EditorSelection | null): void;
	openInlineEdit(target: EditorSelection, verse?: number): InlineEditState | null;
	cancelInlineEdit(): void;
}

/** 目前檢視使用的小節寬度範圍。 */
export const widthScope = ({ viewMode, activePartIdx }: WorkspaceState): MeasureWidthScope =>
	viewMode === 'score' ? 'score' : { partIdx: activePartIdx };

export const isGrandStaffView = ({ viewMode, project, activePartIdx }: WorkspaceState): boolean =>
	viewMode === 'part' && project !== null && partViewIndices(project, activePartIdx).length > 1;

/** 總譜與大譜表各分部的小節號與索引相同，須限定在該分部的列內。 */
export const rowPrefix = (state: WorkspaceState, partIdx: number): string =>
	state.viewMode === 'score' || isGrandStaffView(state) ? `.score-part-row[data-part-idx="${partIdx}"] ` : '';

/** 選取所在的分部小節；小節已不存在時為 `undefined`。 */
export const findPartMeasure = (
	proj: JianpuProject,
	{ partIdx, measureNo }: { partIdx: number; measureNo: number },
): PartMeasure | undefined => proj.parts[partIdx]?.measures.find(({ no }) => no === measureNo);

function firstVoiceEvent(proj: JianpuProject, sel: EventSelection): NoteEvent | null {
	if (sel.voiceIdx !== 0) return null;
	const pm = findPartMeasure(proj, sel);
	const ev = pm?.voices[0]?.events[sel.eventIdx];
	return ev && !ev.grace ? ev : null;
}

/** 可輸入歌詞的選取：第一聲部的音符、休止符或既有的歌詞。 */
export function isSingableLyricSelection(
	proj: JianpuProject | null,
	sel: EditorSelection | null,
): sel is EventSelection {
	if (!proj || !sel || (sel.kind !== 'pitch' && sel.kind !== 'lyric')) return false;
	return firstVoiceEvent(proj, sel) !== null;
}

/** 可標示和弦名稱的選取：第一聲部的音符、休止符，或既有的和弦名稱。 */
export function chordNameTarget(
	proj: JianpuProject | null,
	sel: EditorSelection | null,
): { sel: EventSelection; ev: NoteEvent } | null {
	if (!proj || !sel || (sel.kind !== 'pitch' && sel.kind !== 'lyric' && sel.kind !== 'chordName'))
		return null;
	const ev = firstVoiceEvent(proj, sel);
	return ev && { sel, ev };
}

export const isDynamicSelection = (sel: EditorSelection | null): boolean =>
	sel?.kind === 'text' && sel.source === 'dynamics';
