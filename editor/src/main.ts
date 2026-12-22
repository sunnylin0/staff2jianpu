import './style.css';
import type { AbcConversionResult } from './abc';
import {
	EditorHistory,
	addChordToneCommand,
	deleteMeasureCommand,
	deleteSelectionCommand,
	insertAnchoredTextCommand,
	insertMeasureCommand,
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
import { extractProjectsFromZipBytes, parseEmbeddedProjectFromSvg } from './embedded-project';
import { parseEncToProject } from './enc';
import { buildExportPayload, type ExportDpi, type ExportFormat, type ExportScope } from './export';
import { runBrowserEmbeddedPdfImport, runBrowserExport, runBrowserPdfImport } from './export-client';
import {
	DEFAULT_PAGE_TEXT_X,
	DEFAULT_PAGE_TEXT_Y,
	formatLyricDisplayText,
	getSortedJianpuKeySegments,
	keySignatureLabel,
	removePartJianpuKeySegment,
	renderPartPagesSvg,
	renderScorePagesSvg,
	setPartJianpuKeySegment,
} from './jianpu';
import type { MidiImportResult, MidiQuantizeUnit } from './midi';
import {
	compareProjectSkeletons,
	createBlankPart,
	deletePart,
	mergeIncomingPartsIntoProject,
	reorderPart,
	type SkeletonDiffReport,
} from './multipart';
import { buildPlaybackTimeline, ScorePlayer, type PlaybackCursorSlice, type PlayerState } from './playback';
import { detectScoreFileKind, isBackendProjectsPayload, parseJianpuProjectJson } from './project-io';
import {
	STYLE_CATEGORIES,
	applyStyleTemplate,
	clampFinite,
	createStyleTemplate,
	deleteStyleTemplateFromStorage,
	listStyleTemplates,
	normalizeMeasureNoEnclosure,
	normalizeMeasureNoPosition,
	resolveLayout,
	resolveStyles,
	saveStyleTemplateToStorage,
	setCategoryStyle,
	toggleMeasureBreak,
} from './styles';
import { KEY_TONICS } from './theory';
import type {
	BarLineLeft,
	BarLineRight,
	ElementStyle,
	JianpuKeySegment,
	JianpuProject,
	MetaField,
	Part,
	StyleCategoryKey,
} from './types';

type KeyModeChoice = { mode: 'follow' } | { mode: 'fixed'; key: number };

const KEY_MODE_CHOICES: Array<{ label: string; choice: KeyModeChoice }> = [
	{ label: '跟隨原譜（首調）', choice: { mode: 'follow' } },
	...[0, 1, 2, 3, 4, 5, -1, -2, -3, -4, -5].map((k) => ({
		label: `固定 1 = ${KEY_TONICS[k]?.label ?? 'C'}`,
		choice: { mode: 'fixed' as const, key: k },
	})),
];

const backendProjectControls = document.getElementById('backend-project-controls') as HTMLElement;
const projectSelect = document.getElementById('project-select') as HTMLSelectElement;
const pathInput = document.getElementById('path-input') as HTMLInputElement;
const openPathBtn = document.getElementById('open-path-btn') as HTMLButtonElement;
const viewModeSelect = document.getElementById('view-mode-select') as HTMLSelectElement;
const partSelect = document.getElementById('part-select') as HTMLSelectElement;
const managePartsBtn = document.getElementById('manage-parts-btn') as HTMLButtonElement;
const reloadBtn = document.getElementById('reload-btn') as HTMLButtonElement;
const importEncBtn = document.getElementById('import-enc-btn') as HTMLButtonElement;
const encFileInput = document.getElementById('enc-file-input') as HTMLInputElement;
const saveProjectBtn = document.getElementById('save-project-btn') as HTMLButtonElement;
const undoBtn = document.getElementById('undo-btn') as HTMLButtonElement;
const redoBtn = document.getElementById('redo-btn') as HTMLButtonElement;
const insertTextBtn = document.getElementById('insert-text-btn') as HTMLButtonElement;
const toggleStaffBtn = document.getElementById('toggle-staff-btn') as HTMLButtonElement;
const staffLayoutSelect = document.getElementById('staff-layout-select') as HTMLSelectElement;
const playPauseBtn = document.getElementById('play-pause-btn') as HTMLButtonElement;
const stopPlayBtn = document.getElementById('stop-play-btn') as HTMLButtonElement;
const playScopeSelect = document.getElementById('play-scope-select') as HTMLSelectElement;
const playStartMeasureInput = document.getElementById('play-start-measure') as HTMLInputElement;
const togglePanelBtn = document.getElementById('toggle-panel-btn') as HTMLButtonElement;
const metaBadge = document.getElementById('meta-badge') as HTMLSpanElement;
const editorMain = document.getElementById('editor-main') as HTMLElement;
const canvas = document.getElementById('canvas') as HTMLElement;
const staffViewEl = document.getElementById('staff-view') as HTMLElement;
const staffViewMeta = document.getElementById('staff-view-meta') as HTMLElement;
const staffSvgHost = document.getElementById('staff-svg-host') as HTMLElement;
const stylePanel = document.getElementById('style-panel') as HTMLElement;
const statusInfo = document.getElementById('status-info') as HTMLElement;
const beatIssuesEl = document.getElementById('beat-issues') as HTMLElement;

const styleCategorySelect = document.getElementById('style-category-select') as HTMLSelectElement;
const styleSizeRange = document.getElementById('style-size-range') as HTMLInputElement;
const styleSizeNum = document.getElementById('style-size-num') as HTMLInputElement;
const styleFontSelect = document.getElementById('style-font-select') as HTMLSelectElement;
const styleColorInput = document.getElementById('style-color-input') as HTMLInputElement;
const styleBoldChk = document.getElementById('style-bold-chk') as HTMLInputElement;
const styleItalicChk = document.getElementById('style-italic-chk') as HTMLInputElement;
const singleTextSelect = document.getElementById('single-text-select') as HTMLSelectElement;
const singleTextSizeInput = document.getElementById('single-text-size') as HTMLInputElement;
const applySingleSizeBtn = document.getElementById('apply-single-size-btn') as HTMLButtonElement;
const clearSingleSizeBtn = document.getElementById('clear-single-size-btn') as HTMLButtonElement;

const showHeaderChk = document.getElementById('show-header-chk') as HTMLInputElement;
const showFooterChk = document.getElementById('show-footer-chk') as HTMLInputElement;
const lineBreakModeSelect = document.getElementById('linebreak-mode-select') as HTMLSelectElement;
const paperSizeSelect = document.getElementById('paper-size-select') as HTMLSelectElement;
const paperOrientationSelect = document.getElementById('paper-orientation-select') as HTMLSelectElement;
const barsPerLineRow = document.getElementById('bars-per-line-row') as HTMLElement;
const barsPerLineNum = document.getElementById('bars-per-line-num') as HTMLInputElement;
const marginTopNum = document.getElementById('margin-top-num') as HTMLInputElement;
const marginBottomNum = document.getElementById('margin-bottom-num') as HTMLInputElement;
const marginLeftNum = document.getElementById('margin-left-num') as HTMLInputElement;
const marginRightNum = document.getElementById('margin-right-num') as HTMLInputElement;
const lineGapNum = document.getElementById('line-gap-num') as HTMLInputElement;
const lyricSpacingNum = document.getElementById('lyric-spacing-num') as HTMLInputElement;
const measureNoPositionSelect = document.getElementById('measure-no-position-select') as HTMLSelectElement;
const measureNoEnclosureSelect = document.getElementById('measure-no-enclosure-select') as HTMLSelectElement;

const exportFormatSelect = document.getElementById('export-format-select') as HTMLSelectElement;
const exportDpiRow = document.getElementById('export-dpi-row') as HTMLElement;
const exportDpiSelect = document.getElementById('export-dpi-select') as HTMLSelectElement;
const exportSvgOutlineRow = document.getElementById('export-svg-outline-row') as HTMLElement;
const exportSvgOutlineChk = document.getElementById('export-svg-outline-chk') as HTMLInputElement;
const exportEmbedProjectRow = document.getElementById('export-embed-project-row') as HTMLElement;
const exportEmbedProjectChk = document.getElementById('export-embed-project-chk') as HTMLInputElement;
const exportScopeSelect = document.getElementById('export-scope-select') as HTMLSelectElement;
const exportIncludeStaffChk = document.getElementById('export-include-staff-chk') as HTMLInputElement;
const exportDownloadBtn = document.getElementById('export-download-btn') as HTMLButtonElement;
const exportStatusEl = document.getElementById('export-status') as HTMLSpanElement;
const exportAbcJianpuChk = document.getElementById('export-abc-jianpu-chk') as HTMLInputElement;
const exportMusicXmlBtn = document.getElementById('export-musicxml-btn') as HTMLButtonElement;
const exportAbcBtn = document.getElementById('export-abc-btn') as HTMLButtonElement;
const exportMidiBtn = document.getElementById('export-midi-btn') as HTMLButtonElement;
const midiImportDialog = document.getElementById('midi-import-dialog') as HTMLDialogElement;
const midiImportForm = document.getElementById('midi-import-form') as HTMLFormElement;
const midiImportTitle = document.getElementById('midi-import-title') as HTMLElement;
const midiKeyHint = document.getElementById('midi-key-hint') as HTMLElement;
const midiQuantizeSelect = document.getElementById('midi-quantize-select') as HTMLSelectElement;
const midiKeySelect = document.getElementById('midi-key-select') as HTMLSelectElement;
const midiCancelBtn = document.getElementById('midi-cancel-btn') as HTMLButtonElement;
const partsManagerSection = document.getElementById('parts-manager-section') as HTMLElement;
const addBlankPartBtn = document.getElementById('add-blank-part-btn') as HTMLButtonElement;
const importPartBtn = document.getElementById('import-part-btn') as HTMLButtonElement;
const importPartFileInput = document.getElementById('import-part-file-input') as HTMLInputElement;
const partManagerList = document.getElementById('part-manager-list') as HTMLElement;
const skeletonDiffDialog = document.getElementById('skeleton-diff-dialog') as HTMLDialogElement;
const skeletonDiffForm = document.getElementById('skeleton-diff-form') as HTMLFormElement;
const skeletonDiffSummary = document.getElementById('skeleton-diff-summary') as HTMLElement;
const skeletonDiffList = document.getElementById('skeleton-diff-list') as HTMLUListElement;
const skeletonDiffCancelBtn = document.getElementById('skeleton-diff-cancel-btn') as HTMLButtonElement;

const templateNameInput = document.getElementById('template-name-input') as HTMLInputElement;
const saveTemplateBtn = document.getElementById('save-template-btn') as HTMLButtonElement;
const templateSelect = document.getElementById('template-select') as HTMLSelectElement;
const applyTemplateBtn = document.getElementById('apply-template-btn') as HTMLButtonElement;
const deleteTemplateBtn = document.getElementById('delete-template-btn') as HTMLButtonElement;

const contextMenu = document.getElementById('measure-context-menu') as HTMLElement;
const ctxMeasureTitle = document.getElementById('ctx-measure-title') as HTMLElement;
const ctxSysBreakBtn = document.getElementById('ctx-sysbreak-btn') as HTMLButtonElement;
const ctxPageBreakBtn = document.getElementById('ctx-pagebreak-btn') as HTMLButtonElement;
const ctxWholeEventBtn = document.getElementById('ctx-whole-event-btn') as HTMLButtonElement;
const ctxLyricBtn = document.getElementById('ctx-lyric-btn') as HTMLButtonElement;
const ctxTextSizeBtn = document.getElementById('ctx-textsize-btn') as HTMLButtonElement;
const ctxDeleteBtn = document.getElementById('ctx-delete-btn') as HTMLButtonElement;
const ctxResetMeasureNoBtn = document.getElementById('ctx-reset-measure-no-btn') as HTMLButtonElement;
const ctxResetAllMeasureNoBtn = document.getElementById('ctx-reset-all-measure-no-btn') as HTMLButtonElement;
const ctxResetLyricBtn = document.getElementById('ctx-reset-lyric-btn') as HTMLButtonElement;
const ctxResetAllLyricBtn = document.getElementById('ctx-reset-all-lyric-btn') as HTMLButtonElement;
const inlineEditBox = document.getElementById('inline-edit-box') as HTMLElement;
const inlineEditLabel = document.getElementById('inline-edit-label') as HTMLElement;
const inlineEditInput = document.getElementById('inline-edit-input') as HTMLInputElement;

const partSettingsEl = document.getElementById('part-settings') as HTMLElement;
const octaveBaseSelect = document.getElementById('octave-base-select') as HTMLSelectElement;
const octaveShiftSelect = document.getElementById('octave-shift-select') as HTMLSelectElement;
const keyFromInput = document.getElementById('key-from-input') as HTMLInputElement;
const keyModeSelect = document.getElementById('key-mode-select') as HTMLSelectElement;
const applyKeyBtn = document.getElementById('apply-key-btn') as HTMLButtonElement;
const keySegmentsEl = document.getElementById('key-segments') as HTMLElement;

let currentProject: JianpuProject | null = null;
let currentPath = '';
let currentDiskPath = '';
let loadSeq = 0;
let staffRenderSeq = 0;
let contextMeasureNo: number | null = null;
let contextPartIdx = 0;
let currentSelection: EditorSelection | null = null;
let insertTextMode = false;
let suppressNextCanvasClick = false;
let staffVisible = false;
let staffElemsByKey = new Map<string, SVGElement[]>();
let staffGraceAliases: Record<string, string> = {};
const scorePlayer = new ScorePlayer();
let activePlayingJianpuEls: Element[] = [];
let activePlayingStaffEls: SVGElement[] = [];
let lastAutoScrollKey = '';
const history = new EditorHistory();

interface LyricInlineState {
	kind: 'lyric';
	sel: Extract<EditorSelection, { voiceIdx: number; eventIdx: number }>;
	verse: number;
}

interface TextInlineState {
	kind: 'text';
	sel: EditorSelection;
}

let inlineEditState: LyricInlineState | TextInlineState | null = null;

interface DragBase {
	els: SVGGElement[];
	startClientX: number;
	startClientY: number;
	scaleX: number;
	scaleY: number;
	origDx: number;
	origDy: number;
	moved: boolean;
}

type DragState =
	| (DragBase & {
			kind: 'text';
			index: number;
			pageW: number;
			pageH: number;
			anchor: 'measure' | 'page';
			origX: number;
			origY: number;
	  })
	| (DragBase & {
			kind: 'measureNo';
			mode: 'anchor' | 'base';
			partIdx: number;
			measureNo: number;
	  })
	| (DragBase & {
			kind: 'lyric';
			mode: 'anchor' | 'verse';
			partIdx: number;
			measureNo: number;
			voiceIdx: number;
			eventIdx: number;
			verse: number;
	  });

let dragState: DragState | null = null;

interface SingleTextRef {
	label: string;
	getSize: () => number | null | undefined;
	setSize: (size: number | null) => void;
}
let singleTextRefs: SingleTextRef[] = [];

STYLE_CATEGORIES.forEach((cat) => {
	const opt = document.createElement('option');
	opt.value = cat.key;
	opt.textContent = cat.label;
	styleCategorySelect.appendChild(opt);
});

KEY_MODE_CHOICES.forEach((item, idx) => {
	const opt = document.createElement('option');
	opt.value = String(idx);
	opt.textContent = item.label;
	keyModeSelect.appendChild(opt);
});

function findChoiceIndex(seg: JianpuKeySegment): number {
	if (seg.mode === 'follow') return 0;
	const idx = KEY_MODE_CHOICES.findIndex((c) => c.choice.mode === 'fixed' && c.choice.key === (seg.key ?? 0));
	return idx >= 0 ? idx : 0;
}

const META_FIELDS = new Set<MetaField>([
	'title',
	'subtitle',
	'composer',
	'partName',
	'footerNote',
	'section',
	'tempo',
]);
const VALID_BAR_LEFT = new Set<BarLineLeft>(['normal', 'repeatStart']);
const VALID_BAR_RIGHT = new Set<BarLineRight>(['normal', 'double', 'repeatEnd', 'final']);
const VALID_TIME_DENOMS = new Set([1, 2, 4, 8, 16, 32, 64]);

function activePartIndex(): number {
	return Math.max(0, Number(partSelect.value) || 0);
}

function getSvgMetrics(svgEl: SVGSVGElement): {
	rect: DOMRect;
	pageW: number;
	pageH: number;
	scaleX: number;
	scaleY: number;
} {
	const rect = svgEl.getBoundingClientRect();
	const vb = svgEl.viewBox.baseVal;
	const pageW = vb.width || 595;
	const pageH = vb.height || 842;
	return {
		rect,
		pageW,
		pageH,
		scaleX: pageW / Math.max(1, rect.width),
		scaleY: pageH / Math.max(1, rect.height),
	};
}

function isSingableLyricSelection(
	proj: JianpuProject | null,
	sel: EditorSelection | null,
): sel is Extract<EditorSelection, { voiceIdx: number; eventIdx: number }> {
	if (!proj || !sel || (sel.kind !== 'pitch' && sel.kind !== 'lyric') || sel.voiceIdx !== 0) return false;
	const pm = proj.parts[sel.partIdx]?.measures.find((m) => m.no === sel.measureNo);
	const ev = pm?.voices[0]?.events[sel.eventIdx];
	return Boolean(ev && !ev.grace);
}

function activePart(): Part | null {
	if (!currentProject) return null;
	return currentProject.parts[activePartIndex()] ?? null;
}

function syncPartControls(part: Part | null): void {
	if (!part) {
		partSettingsEl.hidden = true;
		return;
	}
	partSettingsEl.hidden = false;
	octaveBaseSelect.value = part.octaveBase || 'C4';
	octaveShiftSelect.value = String(part.octaveShift ?? 0);

	keySegmentsEl.replaceChildren();
	for (const seg of getSortedJianpuKeySegments(part)) {
		const label =
			seg.mode === 'follow'
				? `m.${seg.from}: 首調`
				: `m.${seg.from}: 固定 1=${keySignatureLabel(seg.key ?? 0)}`;
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'seg-chip';
		btn.textContent = seg.from === 1 ? label : `${label} ✕`;
		if (seg.from > 1) {
			btn.title = '點擊移除此分段設定';
			btn.addEventListener('click', () => {
				const pIdx = Math.max(0, Number(partSelect.value) || 0);
				runProjectEdit((proj) => {
					const targetPart = proj.parts[pIdx];
					if (!targetPart) return false;
					const before = targetPart.jianpuKey.length;
					removePartJianpuKeySegment(targetPart, seg.from);
					return targetPart.jianpuKey.length < before;
				});
			});
		} else {
			btn.title = '點擊填入起始第 1 小節設定';
			btn.addEventListener('click', () => {
				keyFromInput.value = '1';
				keyModeSelect.value = String(findChoiceIndex(seg));
			});
		}
		keySegmentsEl.appendChild(btn);
	}
}

function syncUndoRedoButtons(): void {
	undoBtn.disabled = !history.canUndo;
	redoBtn.disabled = !history.canRedo;
}

function parseFiniteInt(el: Element, attr: string): number | null {
	const raw = el.getAttribute(attr);
	if (raw === null || raw === '') return null;
	const n = Number(raw);
	return Number.isFinite(n) ? Math.trunc(n) : null;
}

/** 解析元素所屬之分部索引（優先讀取最近祖先 `[data-part-idx]`，否則退回 `fallbackPartIdx`）。 */
function resolveTargetPartIndex(el: Element | null, fallbackPartIdx = activePartIndex()): number {
	const rawPartEl = el ? (el.hasAttribute('data-part-idx') ? el : el.closest('[data-part-idx]')) : null;
	const explicitPart = rawPartEl ? parseFiniteInt(rawPartEl, 'data-part-idx') : null;
	return explicitPart !== null ? explicitPart : fallbackPartIdx;
}

/** 切換作用中分部索引並同步更新分部設定、文字列表與畫布。 */
function selectActivePartAndRefresh(nextPartIdx: number): void {
	if (!currentProject || currentProject.parts.length === 0) return;
	const clamped = Math.max(0, Math.min(currentProject.parts.length - 1, nextPartIdx));
	partSelect.value = String(clamped);
	refreshAllControls();
}

/** 解析 SVG 互動元素的 data-* 屬性，還原對應之 EditorSelection 目標（總譜檢視時自動讀取祖先 data-part-idx）。 */
function selectionFromElement(el: Element, fallbackPartIdx: number): EditorSelection | null {
	const partIdx = resolveTargetPartIndex(el, fallbackPartIdx);
	const type = el.getAttribute('data-select-type');
	const measureNo = parseFiniteInt(el, 'data-measure-no');
	if (type === 'pitch') {
		const voiceIdx = parseFiniteInt(el, 'data-voice-idx');
		const eventIdx = parseFiniteInt(el, 'data-event-idx');
		const pitchIdx = parseFiniteInt(el, 'data-pitch-idx');
		if (measureNo === null || voiceIdx === null || eventIdx === null || pitchIdx === null) return null;
		return { kind: 'pitch', partIdx, measureNo, voiceIdx, eventIdx, pitchIdx };
	}
	if (type === 'key') {
		return measureNo !== null ? { kind: 'key', partIdx, measureNo } : null;
	}
	if (type === 'technique') {
		const voiceIdx = parseFiniteInt(el, 'data-voice-idx');
		const eventIdx = parseFiniteInt(el, 'data-event-idx');
		const index = parseFiniteInt(el, 'data-index');
		if (measureNo === null || voiceIdx === null || eventIdx === null || index === null) return null;
		return { kind: 'technique', partIdx, measureNo, voiceIdx, eventIdx, index };
	}
	if (type === 'articulation') {
		const voiceIdx = parseFiniteInt(el, 'data-voice-idx');
		const eventIdx = parseFiniteInt(el, 'data-event-idx');
		const attr = el.getAttribute('data-attr') ?? '';
		if (measureNo === null || voiceIdx === null || eventIdx === null || !attr) return null;
		return { kind: 'articulation', partIdx, measureNo, voiceIdx, eventIdx, attr };
	}
	if (type === 'tie') {
		const voiceIdx = parseFiniteInt(el, 'data-voice-idx');
		const eventIdx = parseFiniteInt(el, 'data-event-idx');
		if (measureNo === null || voiceIdx === null || eventIdx === null) return null;
		return { kind: 'tie', partIdx, measureNo, voiceIdx, eventIdx };
	}
	if (type === 'slur') {
		const slurId = el.getAttribute('data-slur-id') ?? '';
		return slurId ? { kind: 'slur', partIdx, slurId } : null;
	}
	if (type === 'barline') {
		const side = el.getAttribute('data-barline-side');
		if (measureNo === null || (side !== 'left' && side !== 'right')) return null;
		return { kind: 'barline', partIdx, measureNo, side };
	}
	if (type === 'measureNo') {
		if (measureNo === null) return null;
		return { kind: 'measureNo', partIdx, measureNo };
	}
	if (type === 'lyric') {
		const voiceIdx = parseFiniteInt(el, 'data-voice-idx');
		const eventIdx = parseFiniteInt(el, 'data-event-idx');
		const verse = parseFiniteInt(el, 'data-verse');
		if (measureNo === null || voiceIdx === null || eventIdx === null || verse === null) return null;
		return { kind: 'lyric', partIdx, measureNo, voiceIdx, eventIdx, verse };
	}
	if (type === 'meta') {
		const field = el.getAttribute('data-meta-field') as MetaField | null;
		if (!field || !META_FIELDS.has(field)) return null;
		return { kind: 'meta', partIdx, field, measureNo: measureNo ?? undefined };
	}
	if (type === 'text') {
		const src = el.getAttribute('data-text-source');
		const index = parseFiniteInt(el, 'data-index');
		if (measureNo === null || index === null) return null;
		if (src !== 'dynamics' && src !== 'measureText' && src !== 'inserted') return null;
		return { kind: 'text', partIdx, measureNo, source: src, index };
	}
	return null;
}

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

function updateStatusBarSummary(pageCount?: number): void {
	if (!currentProject) return;
	const part = activePart();
	const measureCount = currentProject.global.measures.length;
	const pages = pageCount ?? canvas.querySelectorAll('.page-sheet').length;
	const selMeasureLabel =
		currentSelection &&
		'measureNo' in currentSelection &&
		typeof currentSelection.measureNo === 'number' &&
		currentSelection.measureNo > 0
			? `｜第 ${currentSelection.measureNo} 小節`
			: '';
	metaBadge.textContent = `${currentProject.meta.title || '未命名'}｜${currentProject.parts.length} 個分部`;
	const viewLabel = viewModeSelect.value === 'score' ? '總譜檢視' : `分部：${part?.name ?? '—'}`;
	statusInfo.textContent = `已開啟：${currentPath}｜${viewLabel}${selMeasureLabel}｜共 ${measureCount} 小節｜${pages} 頁`;
}

/** 依 currentSelection 就地切換 SVG 元素之 .is-selected 類別，避免重建 DOM 中斷雙擊與焦點。 */
function updateSelectionHighlightOnly(): void {
	canvas.querySelectorAll('.selectable.is-selected').forEach((el) => el.classList.remove('is-selected'));
	const sel = currentSelection;
	if (sel && currentProject) {
		const esc = (v: string): string => v.replaceAll('"', '\\"');
		const matchesSelPart = (el: Element): boolean => resolveTargetPartIndex(el) === sel.partIdx;
		let selector = '';
		if (sel.kind === 'pitch') {
			const indices = sel.range && sel.range.length > 1 ? sel.range : [sel.eventIdx];
			for (const idx of indices) {
				const q =
					sel.wholeEvent || (sel.range && sel.range.length > 1)
						? `[data-select-type="pitch"][data-measure-no="${sel.measureNo}"][data-voice-idx="${sel.voiceIdx}"][data-event-idx="${idx}"]`
						: `[data-select-type="pitch"][data-measure-no="${sel.measureNo}"][data-voice-idx="${sel.voiceIdx}"][data-event-idx="${idx}"][data-pitch-idx="${sel.pitchIdx}"]`;
				canvas.querySelectorAll(q).forEach((el) => {
					if (matchesSelPart(el)) el.classList.add('is-selected');
				});
			}
		} else if (sel.kind === 'key') {
			selector = `[data-select-type="key"][data-measure-no="${sel.measureNo}"]`;
		} else if (sel.kind === 'technique') {
			selector = `[data-select-type="technique"][data-measure-no="${sel.measureNo}"][data-voice-idx="${sel.voiceIdx}"][data-event-idx="${sel.eventIdx}"][data-index="${sel.index}"]`;
		} else if (sel.kind === 'articulation') {
			selector = `[data-select-type="articulation"][data-measure-no="${sel.measureNo}"][data-voice-idx="${sel.voiceIdx}"][data-event-idx="${sel.eventIdx}"][data-attr="${esc(sel.attr)}"]`;
		} else if (sel.kind === 'tie') {
			selector = `[data-select-type="tie"][data-measure-no="${sel.measureNo}"][data-voice-idx="${sel.voiceIdx}"][data-event-idx="${sel.eventIdx}"]`;
		} else if (sel.kind === 'slur') {
			selector = `[data-select-type="slur"][data-slur-id="${esc(sel.slurId)}"]`;
		} else if (sel.kind === 'barline') {
			selector = `[data-select-type="barline"][data-measure-no="${sel.measureNo}"][data-barline-side="${sel.side}"]`;
		} else if (sel.kind === 'measureNo') {
			selector = `[data-select-type="measureNo"][data-measure-no="${sel.measureNo}"]`;
		} else if (sel.kind === 'lyric') {
			selector = `[data-select-type="lyric"][data-measure-no="${sel.measureNo}"][data-voice-idx="${sel.voiceIdx}"][data-event-idx="${sel.eventIdx}"][data-verse="${sel.verse}"]`;
		} else if (sel.kind === 'meta') {
			const m = sel.measureNo !== undefined ? `[data-measure-no="${sel.measureNo}"]` : '';
			selector = `[data-select-type="meta"][data-meta-field="${sel.field}"]${m}`;
		} else if (sel.kind === 'text') {
			selector = `[data-select-type="text"][data-measure-no="${sel.measureNo}"][data-text-source="${sel.source}"][data-index="${sel.index}"]`;
		}
		if (selector) {
			canvas.querySelectorAll(selector).forEach((el) => {
				if (matchesSelPart(el)) el.classList.add('is-selected');
			});
		}
		if (
			scorePlayer.getState() === 'stopped' &&
			'measureNo' in sel &&
			typeof sel.measureNo === 'number' &&
			sel.measureNo > 0
		) {
			playStartMeasureInput.value = String(sel.measureNo);
		}
	}
	updateStatusBarSummary();
}

function renderCurrentPart(): void {
	if (!currentProject) return;
	const isScoreMode = viewModeSelect.value === 'score';
	const partIndex = activePartIndex();
	const part = currentProject.parts[partIndex];

	let pages: string[];
	const beatChipEntries: Array<{
		partIdx: number;
		partName: string;
		issue: ReturnType<typeof validatePartBeats>[number];
	}> = [];
	if (isScoreMode) {
		const invalidByPart = new Map<number, Set<number>>();
		currentProject.parts.forEach((p, idx) => {
			if (p.showInScore === false) return;
			const issues = validatePartBeats(currentProject!.global.measures, p);
			invalidByPart.set(idx, new Set(issues.map((b) => b.measureNo)));
			for (const issue of issues) {
				beatChipEntries.push({ partIdx: idx, partName: p.name, issue });
			}
		});
		pages = renderScorePagesSvg(currentProject, {
			selected: currentSelection,
			invalidMeasuresByPart: invalidByPart,
		});
	} else {
		const beatIssues = part ? validatePartBeats(currentProject.global.measures, part) : [];
		const invalidMeasures = new Set(beatIssues.map((b) => b.measureNo));
		for (const issue of beatIssues) {
			beatChipEntries.push({ partIdx: partIndex, partName: part?.name ?? '', issue });
		}
		pages = renderPartPagesSvg(currentProject, partIndex, {
			selected: currentSelection,
			invalidMeasures,
		});
	}

	canvas.replaceChildren();
	for (const svg of pages) {
		const wrapper = document.createElement('div');
		wrapper.className = 'page-sheet';
		wrapper.innerHTML = svg;
		canvas.appendChild(wrapper);
	}

	beatIssuesEl.replaceChildren();
	for (const { partIdx: chipPartIdx, partName, issue } of beatChipEntries.slice(0, 24)) {
		const chip = document.createElement('button');
		chip.type = 'button';
		chip.className = 'beat-chip';
		chip.textContent = isScoreMode
			? `⚠ ${partName} m.${issue.measureNo}（${issue.label}）`
			: `⚠ 第 ${issue.measureNo} 小節（${issue.label}）`;
		chip.title = `應為 ${issue.expectedBeats} 拍，目前 ${issue.actualBeats} 拍 — 點擊跳轉`;
		chip.addEventListener('click', () => {
			currentSelection = {
				kind: 'pitch',
				partIdx: chipPartIdx,
				measureNo: issue.measureNo,
				voiceIdx: 0,
				eventIdx: 0,
				pitchIdx: 0,
			};
			renderCurrentPart();
			const group = isScoreMode
				? canvas.querySelector(
						`.score-part-row[data-part-idx="${chipPartIdx}"] [data-measure-no="${issue.measureNo}"]`,
					)
				: canvas.querySelector(`[data-measure-no="${issue.measureNo}"]`);
			group?.scrollIntoView({ behavior: 'smooth', block: 'center' });
		});
		beatIssuesEl.appendChild(chip);
	}

	syncUndoRedoButtons();
	updateStatusBarSummary(pages.length);
	void syncStaffView();
}

function syncPartManagerUi(): void {
	if (!currentProject) {
		partSelect.replaceChildren();
		partManagerList.replaceChildren();
		return;
	}
	const clampedPartIdx = Math.max(
		0,
		Math.min(currentProject.parts.length - 1, Number(partSelect.value) || 0),
	);
	partSelect.replaceChildren();
	currentProject.parts.forEach((p, idx) => {
		const opt = document.createElement('option');
		opt.value = String(idx);
		opt.textContent = p.name;
		partSelect.appendChild(opt);
	});
	partSelect.value = String(clampedPartIdx);
	partSelect.disabled = currentProject.parts.length <= 1;

	const movePartOrder = (fromIdx: number, toIdx: number): void => {
		if (runProjectEdit((proj) => reorderPart(proj, fromIdx, toIdx))) {
			selectActivePartAndRefresh(toIdx);
		}
	};

	partManagerList.replaceChildren();
	let dragFromIdx = -1;
	currentProject.parts.forEach((part, idx) => {
		const row = document.createElement('div');
		row.className = `part-row-item${idx === clampedPartIdx ? ' is-active' : ''}`;
		row.draggable = currentProject!.parts.length > 1;
		row.addEventListener('dragstart', () => {
			dragFromIdx = idx;
		});
		row.addEventListener('dragover', (e) => {
			if (dragFromIdx >= 0 && dragFromIdx !== idx) e.preventDefault();
		});
		row.addEventListener('drop', (e) => {
			e.preventDefault();
			if (dragFromIdx < 0 || dragFromIdx === idx) return;
			const from = dragFromIdx;
			dragFromIdx = -1;
			movePartOrder(from, idx);
		});

		const handle = document.createElement('span');
		handle.className = 'part-drag-handle';
		handle.textContent = '☰';
		handle.title = '拖曳調整分部順序';
		row.appendChild(handle);

		const nameInput = document.createElement('input');
		nameInput.type = 'text';
		nameInput.className = 'part-name-input';
		nameInput.value = part.name;
		nameInput.title = '修改分部名稱（Enter 或失焦套用）';
		nameInput.addEventListener('change', () => {
			const nextName = nameInput.value.trim();
			if (!nextName) {
				nameInput.value = part.name;
				return;
			}
			runProjectEdit((proj) => {
				const target = proj.parts[idx];
				if (!target || target.name === nextName) return false;
				target.name = nextName;
				return true;
			});
		});
		row.appendChild(nameInput);

		const showLabel = document.createElement('label');
		showLabel.className = 'part-row-chk';
		showLabel.title = '是否顯示於總譜檢視與合併輸出';
		const showChk = document.createElement('input');
		showChk.type = 'checkbox';
		showChk.checked = part.showInScore !== false;
		showChk.addEventListener('change', () => {
			runProjectEdit((proj) => {
				const target = proj.parts[idx];
				if (!target) return false;
				target.showInScore = showChk.checked;
				return true;
			});
		});
		showLabel.append(showChk, '總譜');
		row.appendChild(showLabel);

		const lyricLabel = document.createElement('label');
		lyricLabel.className = 'part-row-chk';
		lyricLabel.title = '是否在總譜檢視顯示該分部歌詞';
		const lyricChk = document.createElement('input');
		lyricChk.type = 'checkbox';
		lyricChk.checked = part.showLyricsInScore !== false;
		lyricChk.addEventListener('change', () => {
			runProjectEdit((proj) => {
				const target = proj.parts[idx];
				if (!target) return false;
				target.showLyricsInScore = lyricChk.checked;
				return true;
			});
		});
		lyricLabel.append(lyricChk, '詞');
		row.appendChild(lyricLabel);

		const upBtn = document.createElement('button');
		upBtn.type = 'button';
		upBtn.className = 'part-row-btn';
		upBtn.textContent = '▲';
		upBtn.disabled = idx === 0;
		upBtn.title = '上移分部';
		upBtn.addEventListener('click', () => {
			movePartOrder(idx, idx - 1);
		});
		row.appendChild(upBtn);

		const downBtn = document.createElement('button');
		downBtn.type = 'button';
		downBtn.className = 'part-row-btn';
		downBtn.textContent = '▼';
		downBtn.disabled = idx >= currentProject!.parts.length - 1;
		downBtn.title = '下移分部';
		downBtn.addEventListener('click', () => {
			movePartOrder(idx, idx + 1);
		});
		row.appendChild(downBtn);

		const delBtn = document.createElement('button');
		delBtn.type = 'button';
		delBtn.className = 'part-row-btn';
		delBtn.textContent = '✕';
		delBtn.disabled = currentProject!.parts.length <= 1;
		delBtn.title = '刪除此分部';
		delBtn.addEventListener('click', () => {
			if (runProjectEdit((proj) => deletePart(proj, idx))) {
				currentSelection = null;
				selectActivePartAndRefresh(idx);
			}
		});
		row.appendChild(delBtn);

		partManagerList.appendChild(row);
	});
}

function refreshAllControls(): void {
	if (currentProject) {
		syncPartManagerUi();
	}
	syncPartControls(activePart());
	syncStyleControls();
	syncLayoutControls();
	syncSingleTextSelect();
	renderCurrentPart();
}

/** 執行支援復原／重做的專案資料變更，僅在確實改動資料時寫入歷史快照。 */
function runProjectEdit(mutator: (proj: JianpuProject) => boolean): boolean {
	if (!currentProject) return false;
	stopPlayback();
	const snapshot = structuredClone(currentProject);
	const changed = mutator(currentProject);
	if (!changed) return false;
	history.record(snapshot);
	refreshAllControls();
	return true;
}

function applyHistoryStep(dir: 'undo' | 'redo'): void {
	if (!currentProject) return;
	stopPlayback();
	const nextState = dir === 'undo' ? history.undo(currentProject) : history.redo(currentProject);
	if (!nextState) return;
	closeInlineEditor();
	currentProject = nextState;
	currentSelection = null;
	contextMenu.hidden = true;
	refreshAllControls();
	statusInfo.textContent = dir === 'undo' ? '已復原上一步修改' : '已重做修改';
}

function getStorage(): Storage | null {
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

function syncStyleControls(): void {
	if (!currentProject) return;
	const key = (styleCategorySelect.value || 'note') as StyleCategoryKey;
	const st = resolveStyles(currentProject.styles)[key];
	styleSizeRange.value = String(st.size);
	styleSizeNum.value = String(st.size);
	if ([...styleFontSelect.options].some((o) => o.value === st.font)) {
		styleFontSelect.value = st.font;
	} else {
		const opt = document.createElement('option');
		opt.value = st.font;
		opt.textContent = st.font;
		styleFontSelect.appendChild(opt);
		styleFontSelect.value = st.font;
	}
	styleColorInput.value = /^#[0-9a-fA-F]{6}$/.test(st.color) ? st.color : '#111111';
	styleBoldChk.checked = st.bold;
	styleItalicChk.checked = st.italic;
}

function syncSingleTextSelect(): void {
	const prevIndex = singleTextSelect.selectedIndex;
	singleTextRefs = [];
	singleTextSelect.replaceChildren();
	const part = activePart();
	if (currentProject && part) {
		part.measures.forEach((pm) => {
			pm.texts.forEach((tx, idx) => {
				singleTextRefs.push({
					label: `m.${pm.no} 表情#${idx + 1}「${tx.text}」`,
					getSize: () => tx.size,
					setSize: (sz) => {
						tx.size = sz;
					},
				});
			});
			pm.dynamics.forEach((dy, idx) => {
				singleTextRefs.push({
					label: `m.${pm.no} 力度#${idx + 1}「${dy.text}」`,
					getSize: () => dy.size,
					setSize: (sz) => {
						dy.size = sz;
					},
				});
			});
		});
		(currentProject.texts ?? []).forEach((it, idx) => {
			if (it.part && it.part !== part.id) return;
			singleTextRefs.push({
				label: `插入文字#${idx + 1}「${it.text}」`,
				getSize: () => it.size,
				setSize: (sz) => {
					it.size = sz;
				},
			});
		});
	}

	if (singleTextRefs.length === 0) {
		const opt = document.createElement('option');
		opt.value = '';
		opt.textContent = '（無可覆寫文字）';
		singleTextSelect.appendChild(opt);
		singleTextSizeInput.value = '';
		return;
	}
	singleTextRefs.forEach((item, idx) => {
		const opt = document.createElement('option');
		opt.value = String(idx);
		opt.textContent = item.label;
		singleTextSelect.appendChild(opt);
	});
	const targetIdx = prevIndex >= 0 && prevIndex < singleTextRefs.length ? prevIndex : 0;
	singleTextSelect.selectedIndex = targetIdx;
	const targetSize = singleTextRefs[targetIdx]?.getSize();
	singleTextSizeInput.value = targetSize != null ? String(targetSize) : '';
}

function syncLayoutControls(): void {
	if (!currentProject) return;
	const ly = resolveLayout(currentProject.layout);
	paperSizeSelect.value = ly.paper;
	paperOrientationSelect.value = ly.orientation;
	showHeaderChk.checked = ly.showHeader;
	showFooterChk.checked = ly.showFooter;
	lineBreakModeSelect.value = ly.lineBreakMode;
	barsPerLineRow.hidden = ly.lineBreakMode !== 'fixed';
	barsPerLineNum.value = String(ly.barsPerLine);
	marginTopNum.value = String(ly.margins.top);
	marginBottomNum.value = String(ly.margins.bottom);
	marginLeftNum.value = String(ly.margins.left);
	marginRightNum.value = String(ly.margins.right);
	lineGapNum.value = String(ly.lineGap);
	lyricSpacingNum.value = String(ly.lyricSpacing);
	measureNoPositionSelect.value = ly.measureNoPosition;
	measureNoEnclosureSelect.value = ly.measureNoEnclosure;
	measureNoEnclosureSelect.disabled = ly.measureNoPosition === 'none';
}

function syncTemplateSelect(): void {
	const tpls = listStyleTemplates(getStorage());
	templateSelect.replaceChildren();
	if (tpls.length === 0) {
		const opt = document.createElement('option');
		opt.value = '';
		opt.textContent = '（尚未儲存範本）';
		templateSelect.appendChild(opt);
		return;
	}
	for (const tpl of tpls) {
		const opt = document.createElement('option');
		opt.value = tpl.name;
		opt.textContent = tpl.name;
		templateSelect.appendChild(opt);
	}
}

function applyLoadedProject(project: JianpuProject, displayLabel: string, diskPath: string): void {
	stopPlayback();
	closeInlineEditor();
	playStartMeasureInput.value = '1';
	playStartMeasureInput.max = String(Math.max(1, project.global.measures.length));
	currentProject = project;
	currentPath = displayLabel;
	currentDiskPath = diskPath;
	pathInput.value = diskPath;

	partSelect.value = '0';
	contextMenu.hidden = true;
	currentSelection = null;
	history.clear();
	syncUndoRedoButtons();

	syncPartManagerUi();
	syncPartControls(activePart());
	syncStyleControls();
	syncLayoutControls();
	syncSingleTextSelect();
	syncTemplateSelect();
	renderCurrentPart();
}

async function openProject(path: string): Promise<void> {
	const token = ++loadSeq;
	statusInfo.textContent = `載入中：${path}…`;
	try {
		const resp = await fetch(`/api/project?path=${encodeURIComponent(path)}`);
		if (!resp.ok) {
			if (token === loadSeq) statusInfo.textContent = `開啟失敗（HTTP ${resp.status}）：${path}`;
			return;
		}
		const project = (await resp.json()) as JianpuProject;
		if (token !== loadSeq) return;
		applyLoadedProject(project, path, path);
	} catch (err) {
		if (token !== loadSeq) return;
		const msg = err instanceof Error ? err.message : String(err);
		statusInfo.textContent = `開啟失敗：${msg}`;
	}
}

function promptMidiImportDialog(
	filename: string,
	preview: MidiImportResult,
): Promise<{ quantize: MidiQuantizeUnit; keyOverride: number } | null> {
	midiImportTitle.textContent = `匯入 MIDI：${filename}`;
	const keyLabel = keySignatureLabel(preview.inferredKey);
	midiKeyHint.textContent = preview.hasExplicitKey
		? `偵測到內嵌調號「${keyLabel}」，可調整量化單位與調號：`
		: `此 MIDI 檔缺少調號事件（Key Signature），系統依音高分布推測為「${keyLabel}」，請確認或調整後套用：`;

	midiKeySelect.replaceChildren();
	for (let k = -7; k <= 7; k++) {
		const opt = document.createElement('option');
		opt.value = String(k);
		opt.textContent = keySignatureLabel(k);
		midiKeySelect.appendChild(opt);
	}
	midiKeySelect.value = String(preview.inferredKey);
	midiQuantizeSelect.value = '16';

	return new Promise((resolve) => {
		let settled = false;
		const cleanup = (): void => {
			midiImportForm.removeEventListener('submit', onSubmit);
			midiCancelBtn.removeEventListener('click', onCancel);
			midiImportDialog.removeEventListener('cancel', onCancel);
		};
		const onSubmit = (e: SubmitEvent): void => {
			e.preventDefault();
			if (settled) return;
			settled = true;
			cleanup();
			midiImportDialog.close();
			const q = midiQuantizeSelect.value;
			const quantize: MidiQuantizeUnit = q === '8' || q === '8t' ? q : '16';
			const keyOverride = Number.parseInt(midiKeySelect.value, 10);
			resolve({
				quantize,
				keyOverride: Number.isFinite(keyOverride) ? keyOverride : preview.inferredKey,
			});
		};
		const onCancel = (): void => {
			if (settled) return;
			settled = true;
			cleanup();
			if (midiImportDialog.open) midiImportDialog.close();
			resolve(null);
		};
		midiImportForm.addEventListener('submit', onSubmit);
		midiCancelBtn.addEventListener('click', onCancel);
		midiImportDialog.addEventListener('cancel', onCancel);
		midiImportDialog.showModal();
	});
}

interface ParsedScoreFileResult {
	project: JianpuProject;
	warning?: string;
}

async function parseScoreFileToProject(file: File): Promise<ParsedScoreFileResult | null> {
	const kind = detectScoreFileKind(file.name);
	if (!kind) {
		statusInfo.textContent = `不支援的檔案格式：${file.name}（請選擇 .enc、.pdf、.svg、.zip、.json、.musicxml、.mxl、.abc 或 .mid 檔案）`;
		return null;
	}
	const statusMessages: Record<typeof kind, string> = {
		enc: `解析 Encore 5 樂譜：${file.name}…`,
		pdf: `解析 PDF 樂譜：${file.name}…`,
		svg: `讀取簡譜 SVG 專案資料：${file.name}…`,
		zip: `解壓並還原簡譜 ZIP 匯出包：${file.name}…`,
		json: `讀取簡譜專案檔：${file.name}…`,
		abc: `解析 ABC 樂譜：${file.name}…`,
		musicxml: `解析 MusicXML 樂譜：${file.name}…`,
		midi: `解析 MIDI 樂譜：${file.name}…`,
	};
	statusInfo.textContent = statusMessages[kind];

	if (kind === 'enc') {
		return { project: parseEncToProject(await file.arrayBuffer(), file.name) };
	}
	if (kind === 'pdf') {
		return { project: await runBrowserPdfImport(new Uint8Array(await file.arrayBuffer()), file.name) };
	}
	if (kind === 'svg') {
		return { project: parseEmbeddedProjectFromSvg(await file.text(), file.name) };
	}
	if (kind === 'zip') {
		const merged = await extractProjectsFromZipBytes(
			new Uint8Array(await file.arrayBuffer()),
			runBrowserEmbeddedPdfImport,
			file.name,
		);
		const warning =
			merged.skipped.length > 0
				? `已略過 ${merged.skipped.length} 個不相容項目（${merged.skipped[0]!.filename}：${merged.skipped[0]!.reason}）`
				: undefined;
		return warning ? { project: merged.project, warning } : { project: merged.project };
	}
	if (kind === 'abc') {
		const { abcToProject } = await import('./abc-import');
		return { project: await abcToProject(await file.text(), file.name) };
	}
	if (kind === 'musicxml') {
		const { musicXmlBytesToProject } = await import('./musicxml');
		return { project: await musicXmlBytesToProject(new Uint8Array(await file.arrayBuffer()), file.name) };
	}
	if (kind === 'midi') {
		const bytes = new Uint8Array(await file.arrayBuffer());
		const { midiBytesToProject } = await import('./midi');
		const preview = midiBytesToProject(bytes, { quantize: '16' }, file.name);
		const choice = await promptMidiImportDialog(file.name, preview);
		if (!choice) {
			statusInfo.textContent = `已取消匯入 ${file.name}`;
			return null;
		}
		const finalRes =
			choice.quantize === '16' && choice.keyOverride === preview.inferredKey
				? preview
				: midiBytesToProject(
						bytes,
						{ quantize: choice.quantize, keyOverride: choice.keyOverride },
						file.name,
					);
		return { project: finalRes.project };
	}
	return { project: parseJianpuProjectJson(await file.text()) };
}

function promptSkeletonDiffDialog(filename: string, report: SkeletonDiffReport): Promise<boolean> {
	skeletonDiffSummary.textContent = `待匯入分部「${filename}」與目前全曲小節骨架（${report.baseMeasureCount} 小節）共有 ${report.differences.length} 項結構差異：`;
	skeletonDiffList.replaceChildren();
	for (const diff of report.differences.slice(0, 60)) {
		const li = document.createElement('li');
		li.textContent = diff.description;
		skeletonDiffList.appendChild(li);
	}
	if (report.differences.length > 60) {
		const li = document.createElement('li');
		li.textContent = `…另有 ${report.differences.length - 60} 項差異`;
		skeletonDiffList.appendChild(li);
	}

	return new Promise((resolve) => {
		let settled = false;
		const cleanup = (): void => {
			skeletonDiffForm.removeEventListener('submit', onSubmit);
			skeletonDiffCancelBtn.removeEventListener('click', onCancel);
			skeletonDiffDialog.removeEventListener('cancel', onCancel);
		};
		const onSubmit = (e: SubmitEvent): void => {
			e.preventDefault();
			if (settled) return;
			settled = true;
			cleanup();
			skeletonDiffDialog.close();
			resolve(true);
		};
		const onCancel = (): void => {
			if (settled) return;
			settled = true;
			cleanup();
			if (skeletonDiffDialog.open) skeletonDiffDialog.close();
			resolve(false);
		};
		skeletonDiffForm.addEventListener('submit', onSubmit);
		skeletonDiffCancelBtn.addEventListener('click', onCancel);
		skeletonDiffDialog.addEventListener('cancel', onCancel);
		skeletonDiffDialog.showModal();
	});
}

async function importLocalScoreFile(file: File): Promise<void> {
	const token = ++loadSeq;
	try {
		const parsed = await parseScoreFileToProject(file);
		if (!parsed || token !== loadSeq) return;
		applyLoadedProject(parsed.project, `本機匯入（${file.name}）`, '');
		if (parsed.warning) {
			statusInfo.textContent = `${statusInfo.textContent}（${parsed.warning}）`;
		}
	} catch (err) {
		if (token !== loadSeq) return;
		const msg = err instanceof Error ? err.message : String(err);
		statusInfo.textContent = `匯入 ${file.name} 失敗：${msg}`;
	}
}

async function importFileAsNewPart(file: File): Promise<void> {
	if (!currentProject) {
		await importLocalScoreFile(file);
		return;
	}
	const targetProj = currentProject;
	try {
		const parsed = await parseScoreFileToProject(file);
		if (!parsed || currentProject !== targetProj) return;
		const incoming = parsed.project;
		const report = compareProjectSkeletons(currentProject, incoming);
		if (!report.matches) {
			const confirmed = await promptSkeletonDiffDialog(file.name, report);
			if (!confirmed || currentProject !== targetProj) {
				statusInfo.textContent = `已取消合併分部：${file.name}`;
				return;
			}
		}
		let added: number[] = [];
		const ok = runProjectEdit((proj) => {
			added = mergeIncomingPartsIntoProject(proj, incoming);
			return added.length > 0;
		});
		if (ok && added.length > 0) {
			selectActivePartAndRefresh(added[0]!);
			const baseStatus = report.matches
				? `已合併 ${added.length} 個對齊分部：${file.name}`
				: `已帶警示合併 ${added.length} 個分部（${file.name}），可使用右鍵「插入小節／刪除此小節」手動對齊`;
			statusInfo.textContent = parsed.warning ? `${baseStatus}（${parsed.warning}）` : baseStatus;
		}
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		statusInfo.textContent = `匯入新分部失敗（${file.name}）：${msg}`;
	}
}

function applyStaticModeState(): void {
	backendProjectControls.hidden = true;
	if (!currentProject) {
		stopPlayback();
		syncPartControls(null);
		void syncStaffView();
		metaBadge.textContent = '純靜態模式';
		statusInfo.textContent =
			'純靜態模式：請開啟或拖放 .enc / .pdf / .svg / .zip / .musicxml / .abc / .mid / .json 檔案';
		beatIssuesEl.replaceChildren();
		canvas.innerHTML =
			'<div class="empty-hint">目前為純前端靜態模式（無後台伺服器）。<br />請點擊上方「開啟樂譜／專案」或將 <code>.enc</code>、<code>.pdf</code>、<code>.svg</code>、<code>.zip</code>、<code>.musicxml</code>、<code>.mxl</code>、<code>.abc</code>、<code>.mid</code>、<code>.jianpu.json</code> 檔案拖放至此視窗；編輯後按「儲存專案」可下載 <code>.jianpu.json</code>。</div>';
	}
}

async function refreshProjectList(): Promise<void> {
	let data: unknown;
	try {
		const resp = await fetch('/api/projects');
		if (!resp.ok) {
			applyStaticModeState();
			return;
		}
		data = await resp.json();
	} catch {
		applyStaticModeState();
		return;
	}
	if (!isBackendProjectsPayload(data)) {
		applyStaticModeState();
		return;
	}

	backendProjectControls.hidden = false;
	projectSelect.replaceChildren();

	if (data.projects.length === 0) {
		stopPlayback();
		currentProject = null;
		syncPartControls(null);
		void syncStaffView();
		metaBadge.textContent = '無可用專案檔';
		statusInfo.textContent = '未找到 .json 專案檔';
		beatIssuesEl.replaceChildren();
		canvas.innerHTML =
			'<div class="empty-hint">目前目錄下還沒有 <code>.jianpu.json</code> 專案檔。<br />可執行 <code>python 轉簡譜.py 樂譜.pdf --json</code> 產生後按「重新整理」，或直接點擊上方「開啟 .enc / .pdf / .json」／拖放 <code>.enc</code>、<code>.pdf</code>、<code>.json</code> 檔案至此視窗。</div>';
		return;
	}

	for (const item of data.projects) {
		const opt = document.createElement('option');
		opt.value = item.path;
		opt.textContent = `${item.title} (${item.path})`;
		projectSelect.appendChild(opt);
	}

	const target = data.projects.some((p) => p.path === currentDiskPath)
		? currentDiskPath
		: data.projects[0]!.path;
	projectSelect.value = target;
	await openProject(target);
}

function parseFiniteInput(el: HTMLInputElement, fallback: number): number {
	const raw = el.value.trim();
	if (!raw) return fallback;
	const val = Number(raw);
	return Number.isFinite(val) ? val : fallback;
}

function commitLayoutChange(): void {
	if (!currentProject) return;
	const prev = resolveLayout(currentProject.layout);
	const mode = lineBreakModeSelect.value;
	currentProject.layout = resolveLayout({
		...prev,
		paper: paperSizeSelect.value === 'A3' ? 'A3' : 'A4',
		orientation: paperOrientationSelect.value === 'landscape' ? 'landscape' : 'portrait',
		showHeader: showHeaderChk.checked,
		showFooter: showFooterChk.checked,
		lineBreakMode: mode === 'fixed' || mode === 'auto' ? mode : 'source',
		barsPerLine: parseFiniteInput(barsPerLineNum, prev.barsPerLine),
		margins: {
			top: parseFiniteInput(marginTopNum, prev.margins.top),
			bottom: parseFiniteInput(marginBottomNum, prev.margins.bottom),
			left: parseFiniteInput(marginLeftNum, prev.margins.left),
			right: parseFiniteInput(marginRightNum, prev.margins.right),
		},
		lineGap: parseFiniteInput(lineGapNum, prev.lineGap),
		lyricSpacing: parseFiniteInput(lyricSpacingNum, prev.lyricSpacing),
		measureNoPosition: normalizeMeasureNoPosition(measureNoPositionSelect.value),
		measureNoEnclosure: normalizeMeasureNoEnclosure(measureNoEnclosureSelect.value),
	});
	barsPerLineRow.hidden = currentProject.layout.lineBreakMode !== 'fixed';
	measureNoEnclosureSelect.disabled = currentProject.layout.measureNoPosition === 'none';
	if (currentProject.layout.measureNoPosition === 'none' && currentSelection?.kind === 'measureNo') {
		currentSelection = null;
	}
	renderCurrentPart();
}

function triggerBlobDownload(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	a.style.display = 'none';
	document.body.appendChild(a);
	a.click();
	a.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function readHttpErrorDetail(resp: Response): Promise<string> {
	let detail = `HTTP ${resp.status}`;
	try {
		const errJson = (await resp.json()) as { error?: string };
		if (errJson.error) detail = `${detail} - ${errJson.error}`;
	} catch {
		// 忽略非 JSON 錯誤回應
	}
	return detail;
}

async function saveCurrentProject(): Promise<void> {
	if (!currentProject) {
		statusInfo.textContent = '目前沒有可儲存的專案檔';
		return;
	}
	const payload = JSON.stringify(currentProject, null, 2);
	if (currentDiskPath) {
		try {
			const resp = await fetch(`/api/project?path=${encodeURIComponent(currentDiskPath)}`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: payload,
			});
			if (!resp.ok) {
				const detail = await readHttpErrorDetail(resp);
				statusInfo.textContent = `儲存失敗（${detail}）：${currentDiskPath}`;
				return;
			}
			statusInfo.textContent = `已寫回專案檔：${currentDiskPath}`;
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			statusInfo.textContent = `儲存失敗：${msg}`;
		}
		return;
	}

	const fname = `${currentProject.meta.title?.trim() || 'score'}.jianpu.json`;
	triggerBlobDownload(new Blob([payload], { type: 'application/json;charset=utf-8' }), fname);
	statusInfo.textContent = `已下載專案檔：${fname}`;
}

function syncExportOptionVisibility(): void {
	const fmt = exportFormatSelect.value as ExportFormat;
	exportDpiRow.hidden = fmt !== 'png' && fmt !== 'jpg';
	exportSvgOutlineRow.hidden = fmt !== 'svg';
	exportEmbedProjectRow.hidden = fmt !== 'pdf' && fmt !== 'svg';
}

async function exportCurrentScore(): Promise<void> {
	if (!currentProject) {
		statusInfo.textContent = '目前沒有可輸出的樂譜專案';
		return;
	}
	const fmt = exportFormatSelect.value as ExportFormat;
	const rawDpi = Number(exportDpiSelect.value);
	const dpi: ExportDpi = rawDpi === 150 || rawDpi === 600 ? rawDpi : 300;
	const svgOutline = exportSvgOutlineChk.checked;
	const embedProject = exportEmbedProjectChk.checked;
	const rawScope = exportScopeSelect.value;
	const scope: ExportScope = rawScope === 'all' || rawScope === 'score' ? rawScope : 'current';
	const payload = buildExportPayload(currentProject, activePartIndex(), {
		format: fmt,
		dpi,
		svgOutline,
		scope,
		includeStaff: exportIncludeStaffChk.checked && !exportIncludeStaffChk.disabled,
		embedProject,
	});
	if (payload.items.length === 0) {
		statusInfo.textContent = '目前沒有可輸出的分部頁面';
		return;
	}

	exportDownloadBtn.disabled = true;
	exportDownloadBtn.textContent = '產出中…';
	exportStatusEl.textContent = `正在產出 ${fmt.toUpperCase()}…`;
	statusInfo.textContent = `正在產出 ${fmt.toUpperCase()}…`;
	try {
		const { blob, filename } = await runBrowserExport(payload);
		triggerBlobDownload(blob, filename);
		exportStatusEl.textContent = `已下載：${filename}`;
		statusInfo.textContent = `已輸出下載：${filename}`;
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		const errMsg = `輸出失敗：${msg}`;
		exportStatusEl.textContent = errMsg;
		statusInfo.textContent = errMsg;
	} finally {
		exportDownloadBtn.disabled = false;
		exportDownloadBtn.textContent = '輸出下載';
	}
}

projectSelect.addEventListener('change', () => {
	if (projectSelect.value) void openProject(projectSelect.value);
});

openPathBtn.addEventListener('click', () => {
	const custom = pathInput.value.trim();
	if (custom) void openProject(custom);
});

viewModeSelect.addEventListener('change', () => {
	stopPlayback();
	closeInlineEditor();
	currentSelection = null;
	renderCurrentPart();
});

partSelect.addEventListener('change', () => {
	stopPlayback();
	closeInlineEditor();
	currentSelection = null;
	syncPartManagerUi();
	syncPartControls(activePart());
	syncSingleTextSelect();
	renderCurrentPart();
});

managePartsBtn.addEventListener('click', () => {
	stylePanel.hidden = false;
	partsManagerSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

addBlankPartBtn.addEventListener('click', () => {
	if (!currentProject) return;
	const addedIdx = currentProject.parts.length;
	const ok = runProjectEdit((proj) => {
		proj.parts.push(createBlankPart(proj));
		return true;
	});
	if (ok) {
		selectActivePartAndRefresh(addedIdx);
	}
});

importPartBtn.addEventListener('click', () => {
	importPartFileInput.value = '';
	importPartFileInput.click();
});

importPartFileInput.addEventListener('change', () => {
	const file = importPartFileInput.files?.[0];
	if (file) void importFileAsNewPart(file);
});

undoBtn.addEventListener('click', () => applyHistoryStep('undo'));
redoBtn.addEventListener('click', () => applyHistoryStep('redo'));

octaveBaseSelect.addEventListener('change', () => {
	const pIdx = Math.max(0, Number(partSelect.value) || 0);
	const nextBase = octaveBaseSelect.value;
	runProjectEdit((proj) => {
		const part = proj.parts[pIdx];
		if (!part || part.octaveBase === nextBase) return false;
		part.octaveBase = nextBase;
		return true;
	});
});

octaveShiftSelect.addEventListener('change', () => {
	const pIdx = Math.max(0, Number(partSelect.value) || 0);
	const nextShift = Number(octaveShiftSelect.value) || 0;
	runProjectEdit((proj) => {
		const part = proj.parts[pIdx];
		if (!part || part.octaveShift === nextShift) return false;
		part.octaveShift = nextShift;
		return true;
	});
});

applyKeyBtn.addEventListener('click', () => {
	if (!currentProject) return;
	const pIdx = Math.max(0, Number(partSelect.value) || 0);
	const maxMeasure = Math.max(1, currentProject.global.measures.length);
	const fromMeasure = Math.min(maxMeasure, Math.max(1, Math.trunc(Number(keyFromInput.value) || 1)));
	keyFromInput.value = String(fromMeasure);
	const selected = KEY_MODE_CHOICES[Number(keyModeSelect.value) || 0]?.choice;
	runProjectEdit((proj) => {
		const part = proj.parts[pIdx];
		if (!part) return false;
		if (selected?.mode === 'fixed') {
			setPartJianpuKeySegment(part, fromMeasure, 'fixed', selected.key);
		} else {
			setPartJianpuKeySegment(part, fromMeasure, 'follow');
		}
		return true;
	});
});

reloadBtn.addEventListener('click', () => {
	void refreshProjectList();
});

importEncBtn.addEventListener('click', () => {
	encFileInput.value = '';
	encFileInput.click();
});

saveProjectBtn.addEventListener('click', () => {
	void saveCurrentProject();
});

togglePanelBtn.addEventListener('click', () => {
	stylePanel.hidden = !stylePanel.hidden;
});

styleCategorySelect.addEventListener('change', () => {
	syncStyleControls();
});

const applySelectedStyle = (patch: Partial<ElementStyle>): void => {
	if (!currentProject) return;
	const key = (styleCategorySelect.value || 'note') as StyleCategoryKey;
	setCategoryStyle(currentProject, key, patch);
	syncStyleControls();
	renderCurrentPart();
};

styleSizeRange.addEventListener('input', () => {
	applySelectedStyle({ size: Number(styleSizeRange.value) });
});
styleSizeNum.addEventListener('change', () => {
	applySelectedStyle({ size: Number(styleSizeNum.value) });
});
styleFontSelect.addEventListener('change', () => {
	applySelectedStyle({ font: styleFontSelect.value });
});
styleColorInput.addEventListener('input', () => {
	applySelectedStyle({ color: styleColorInput.value });
});
styleBoldChk.addEventListener('change', () => {
	applySelectedStyle({ bold: styleBoldChk.checked });
});
styleItalicChk.addEventListener('change', () => {
	applySelectedStyle({ italic: styleItalicChk.checked });
});

singleTextSelect.addEventListener('change', () => {
	const ref = singleTextRefs[Number(singleTextSelect.value)];
	const sz = ref?.getSize();
	singleTextSizeInput.value = sz != null ? String(sz) : '';
});

applySingleSizeBtn.addEventListener('click', () => {
	const ref = singleTextRefs[Number(singleTextSelect.value)];
	const rawVal = Number(singleTextSizeInput.value);
	if (!ref || !Number.isFinite(rawVal)) return;
	const clamped = clampFinite(rawVal, 4, 72, 12);
	singleTextSizeInput.value = String(clamped);
	runProjectEdit(() => {
		ref.setSize(clamped);
		return true;
	});
});

clearSingleSizeBtn.addEventListener('click', () => {
	const ref = singleTextRefs[Number(singleTextSelect.value)];
	if (!ref) return;
	runProjectEdit(() => {
		ref.setSize(null);
		return true;
	});
	singleTextSizeInput.value = '';
});

[
	paperSizeSelect,
	paperOrientationSelect,
	showHeaderChk,
	showFooterChk,
	lineBreakModeSelect,
	barsPerLineNum,
	marginTopNum,
	marginBottomNum,
	marginLeftNum,
	marginRightNum,
	lineGapNum,
	lyricSpacingNum,
	measureNoPositionSelect,
	measureNoEnclosureSelect,
].forEach((el) => {
	el.addEventListener('change', commitLayoutChange);
});

exportFormatSelect.addEventListener('change', syncExportOptionVisibility);
exportDownloadBtn.addEventListener('click', () => {
	void exportCurrentScore();
});
syncExportOptionVisibility();

async function exportExchangeFormat(fmt: 'musicxml' | 'abc' | 'mid'): Promise<void> {
	if (!currentProject) {
		statusInfo.textContent = '目前沒有可匯出的樂譜專案';
		return;
	}
	const baseName = currentProject.meta.title?.trim() || 'score';
	try {
		if (fmt === 'musicxml') {
			const { projectToMusicXml } = await import('./musicxml');
			const xml = projectToMusicXml(currentProject);
			const fname = `${baseName}.musicxml`;
			triggerBlobDownload(
				new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml;charset=utf-8' }),
				fname,
			);
			statusInfo.textContent = `已匯出 MusicXML：${fname}`;
			return;
		}
		if (fmt === 'abc') {
			const { projectToFullAbc } = await import('./abc');
			const abcText = projectToFullAbc(currentProject, { jianpuDirective: exportAbcJianpuChk.checked });
			const fname = `${baseName}.abc`;
			triggerBlobDownload(new Blob([abcText], { type: 'text/plain;charset=utf-8' }), fname);
			statusInfo.textContent = `已匯出 ABC：${fname}`;
			return;
		}
		const { projectToMidiBytes } = await import('./midi');
		const bytes = projectToMidiBytes(currentProject);
		const fname = `${baseName}.mid`;
		triggerBlobDownload(new Blob([new Uint8Array(bytes)], { type: 'audio/midi' }), fname);
		statusInfo.textContent = `已匯出 MIDI：${fname}`;
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		statusInfo.textContent = `匯出失敗：${msg}`;
	}
}

exportMusicXmlBtn.addEventListener('click', () => {
	void exportExchangeFormat('musicxml');
});
exportAbcBtn.addEventListener('click', () => {
	void exportExchangeFormat('abc');
});
exportMidiBtn.addEventListener('click', () => {
	void exportExchangeFormat('mid');
});

saveTemplateBtn.addEventListener('click', () => {
	if (!currentProject) return;
	const name =
		templateNameInput.value.trim() || `範本 ${new Date().toLocaleTimeString('zh-TW', { hour12: false })}`;
	const tpl = createStyleTemplate(name, currentProject.styles, currentProject.layout);
	saveStyleTemplateToStorage(getStorage(), tpl);
	syncTemplateSelect();
	templateSelect.value = tpl.name;
	templateNameInput.value = '';
	statusInfo.textContent = `已儲存樣式範本：${tpl.name}`;
});

applyTemplateBtn.addEventListener('click', () => {
	if (!currentProject || !templateSelect.value) return;
	const tpl = listStyleTemplates(getStorage()).find((t) => t.name === templateSelect.value);
	if (!tpl) return;
	applyStyleTemplate(currentProject, tpl);
	syncStyleControls();
	syncLayoutControls();
	renderCurrentPart();
	statusInfo.textContent = `已套用樣式範本：${tpl.name}`;
});

deleteTemplateBtn.addEventListener('click', () => {
	if (!templateSelect.value) return;
	const removed = templateSelect.value;
	deleteStyleTemplateFromStorage(getStorage(), removed);
	syncTemplateSelect();
	statusInfo.textContent = `已刪除樣式範本：${removed}`;
});

function hasActiveLineBreak(pm: Part['measures'][number]): boolean {
	const mode = resolveLayout(currentProject?.layout).lineBreakMode;
	return mode === 'source' ? Boolean(pm.manualBreak ?? pm.sysBreak) : pm.manualBreak === true;
}

function closeInlineEditor(): void {
	inlineEditState = null;
	inlineEditBox.hidden = true;
}

function positionInlineBox(rect: DOMRect | null): void {
	const left = rect ? Math.max(8, Math.min(window.innerWidth - 250, rect.left)) : 120;
	const top = rect ? Math.max(48, Math.min(window.innerHeight - 44, rect.bottom + 4)) : 120;
	inlineEditBox.style.left = `${left}px`;
	inlineEditBox.style.top = `${top}px`;
	inlineEditBox.hidden = false;
	inlineEditInput.focus();
	inlineEditInput.select();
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

/** 開啟音符下方行內歌詞輸入框，自動定位於對應音符下方。 */
function openLyricEditor(
	sel: Extract<EditorSelection, { voiceIdx: number; eventIdx: number }>,
	verse = 1,
): void {
	if (!isSingableLyricSelection(currentProject, sel)) return;
	inlineEditState = { kind: 'lyric', sel, verse };
	inlineEditLabel.textContent = `第 ${verse} 段歌詞`;
	inlineEditInput.value = getCurrentLyricDisplayInput(currentProject!, sel, verse);
	const selector = `[data-select-type="pitch"][data-measure-no="${sel.measureNo}"][data-voice-idx="${sel.voiceIdx}"][data-event-idx="${sel.eventIdx}"]`;
	const anchorEl =
		Array.from(canvas.querySelectorAll(selector)).find((el) => resolveTargetPartIndex(el) === sel.partIdx) ??
		null;
	positionInlineBox(anchorEl?.getBoundingClientRect() ?? null);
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
	return null;
}

/** 開啟雙擊文字原地編輯浮動輸入框（曲名、編曲、分部名、段落、速度、力度、表情與插入文字）。 */
function openTextEditor(sel: EditorSelection, anchorEl: Element | null): void {
	if (!currentProject) return;
	const info = getMetaOrTextLabelAndValue(currentProject, sel);
	if (!info) return;
	inlineEditState = { kind: 'text', sel };
	inlineEditLabel.textContent = info.label;
	inlineEditInput.value = info.value;
	positionInlineBox(anchorEl?.getBoundingClientRect() ?? null);
}

insertTextBtn.addEventListener('click', () => {
	closeInlineEditor();
	insertTextMode = !insertTextMode;
	insertTextBtn.classList.toggle('is-active', insertTextMode);
	statusInfo.textContent = insertTextMode
		? '請點擊譜面（小節內為隨小節移動文字，頁緣為頁面固定文字）'
		: '已退出插入文字模式';
});

inlineEditInput.addEventListener('keydown', (e) => {
	if (!inlineEditState || !currentProject || e.isComposing) return;
	if (e.key === 'Escape') {
		e.preventDefault();
		closeInlineEditor();
		return;
	}
	if (inlineEditState.kind === 'text') {
		if (e.key === 'Enter') {
			e.preventDefault();
			const { sel } = inlineEditState;
			const val = inlineEditInput.value;
			runProjectEdit((proj) => setTextContentCommand(proj, sel, val));
			closeInlineEditor();
		}
		return;
	}

	const { sel, verse } = inlineEditState;
	const commitLyric = (): void => {
		const raw = inlineEditInput.value;
		runProjectEdit((proj) => setEventLyricCommand(proj, sel, verse, raw));
	};

	if (e.key === 'Enter' && e.shiftKey) {
		e.preventDefault();
		commitLyric();
		if (currentSelection?.kind === 'lyric') {
			currentSelection = { ...currentSelection, verse: verse + 1 };
			updateSelectionHighlightOnly();
		}
		openLyricEditor(sel, verse + 1);
		return;
	}
	if (e.key === 'Enter') {
		e.preventDefault();
		commitLyric();
		closeInlineEditor();
		return;
	}

	const caretAtStart = inlineEditInput.selectionStart === 0 && inlineEditInput.selectionEnd === 0;
	const caretAtEnd =
		inlineEditInput.selectionStart === inlineEditInput.value.length &&
		inlineEditInput.selectionEnd === inlineEditInput.value.length;
	const isForwardStep = e.key === ' ' || e.key === 'Tab' || (e.key === 'ArrowRight' && caretAtEnd);
	const isBackStep = (e.key === 'Tab' && e.shiftKey) || (e.key === 'ArrowLeft' && caretAtStart);
	if (isForwardStep || isBackStep) {
		e.preventDefault();
		commitLyric();
		const next = nextLyricNoteCursor(currentProject, sel, isBackStep ? -1 : 1);
		if (next) {
			currentSelection = next;
			updateSelectionHighlightOnly();
			openLyricEditor(next, verse);
		} else {
			closeInlineEditor();
		}
	}
});

canvas.addEventListener('pointerdown', (e) => {
	if (e.button !== 0 || !currentProject || insertTextMode) return;
	const target = e.target as Element | null;
	const measureNoGroup = target?.closest('.selectable[data-select-type="measureNo"]');
	if (measureNoGroup instanceof SVGGElement) {
		const measureNo = parseFiniteInt(measureNoGroup, 'data-measure-no');
		const svgEl = measureNoGroup.ownerSVGElement;
		const partIdx = resolveTargetPartIndex(measureNoGroup);
		const part = currentProject.parts[partIdx];
		if (measureNo === null || !svgEl || !part) return;
		const ly = resolveLayout(currentProject.layout);
		if (ly.measureNoPosition === 'none') return;
		e.preventDefault();
		const metrics = getSvgMetrics(svgEl);
		const isBaseMode = e.altKey;
		const baseOffset = ly.measureNoOffset[ly.measureNoPosition === 'lineEnd' ? 'lineEnd' : 'lineStart'];
		const pmOffset = part.measures.find((m) => m.no === measureNo)?.measureNoOffset;
		dragState = {
			kind: 'measureNo',
			mode: isBaseMode ? 'base' : 'anchor',
			partIdx,
			measureNo,
			els: isBaseMode
				? Array.from(canvas.querySelectorAll<SVGGElement>('.selectable[data-select-type="measureNo"]'))
				: [measureNoGroup],
			startClientX: e.clientX,
			startClientY: e.clientY,
			scaleX: metrics.scaleX,
			scaleY: metrics.scaleY,
			origDx: isBaseMode ? baseOffset.dx : (pmOffset?.dx ?? 0),
			origDy: isBaseMode ? baseOffset.dy : (pmOffset?.dy ?? 0),
			moved: false,
		};
		return;
	}

	const lyricGroup = target?.closest('.selectable[data-select-type="lyric"]');
	if (lyricGroup instanceof SVGGElement) {
		const measureNo = parseFiniteInt(lyricGroup, 'data-measure-no');
		const voiceIdx = parseFiniteInt(lyricGroup, 'data-voice-idx');
		const eventIdx = parseFiniteInt(lyricGroup, 'data-event-idx');
		const verse = parseFiniteInt(lyricGroup, 'data-verse');
		const svgEl = lyricGroup.ownerSVGElement;
		const partIdx = resolveTargetPartIndex(lyricGroup);
		const part = currentProject.parts[partIdx];
		if (measureNo === null || voiceIdx === null || eventIdx === null || verse === null || !svgEl || !part) {
			return;
		}
		e.preventDefault();
		const metrics = getSvgMetrics(svgEl);
		const isVerseMode = e.altKey;
		const ly = resolveLayout(currentProject.layout);
		const verseBaseOffset = ly.lyricOffsets[String(verse)] ?? { dx: 0, dy: 0 };
		const pm = part.measures.find((m) => m.no === measureNo);
		const ev = pm?.voices[voiceIdx]?.events[eventIdx];
		const anchorOffset = ev?.lyrics.find((l) => l.verse === verse)?.offset;
		dragState = {
			kind: 'lyric',
			mode: isVerseMode ? 'verse' : 'anchor',
			partIdx,
			measureNo,
			voiceIdx,
			eventIdx,
			verse,
			els: isVerseMode
				? Array.from(
						canvas.querySelectorAll<SVGGElement>(
							`.selectable[data-select-type="lyric"][data-verse="${verse}"]`,
						),
					)
				: [lyricGroup],
			startClientX: e.clientX,
			startClientY: e.clientY,
			scaleX: metrics.scaleX,
			scaleY: metrics.scaleY,
			origDx: isVerseMode ? verseBaseOffset.dx : (anchorOffset?.dx ?? 0),
			origDy: isVerseMode ? verseBaseOffset.dy : (anchorOffset?.dy ?? 0),
			moved: false,
		};
		return;
	}

	const textGroup = target?.closest('.selectable[data-select-type="text"][data-text-source="inserted"]');
	if (!(textGroup instanceof SVGGElement)) return;
	const index = parseFiniteInt(textGroup, 'data-index');
	const svgEl = textGroup.ownerSVGElement;
	if (index === null || !svgEl) return;
	const item = currentProject.texts?.[index];
	if (!item) return;
	e.preventDefault();
	const metrics = getSvgMetrics(svgEl);
	dragState = {
		kind: 'text',
		index,
		els: [textGroup],
		startClientX: e.clientX,
		startClientY: e.clientY,
		scaleX: metrics.scaleX,
		scaleY: metrics.scaleY,
		pageW: metrics.pageW,
		pageH: metrics.pageH,
		anchor: item.anchor,
		origDx: item.dx ?? 0,
		origDy: item.dy ?? -16,
		origX: item.x ?? DEFAULT_PAGE_TEXT_X,
		origY: item.y ?? DEFAULT_PAGE_TEXT_Y,
		moved: false,
	};
});

window.addEventListener('pointermove', (e) => {
	if (!dragState) return;
	const dxPx = e.clientX - dragState.startClientX;
	const dyPx = e.clientY - dragState.startClientY;
	if (!dragState.moved && Math.hypot(dxPx, dyPx) > 4) {
		dragState.moved = true;
	}
	if (dragState.moved) {
		const svgDx = dxPx * dragState.scaleX;
		const svgDy = dyPx * dragState.scaleY;
		const tx = `translate(${svgDx.toFixed(1)}, ${svgDy.toFixed(1)})`;
		dragState.els.forEach((el) => el.setAttribute('transform', tx));
	}
});

window.addEventListener('pointercancel', () => {
	if (!dragState) return;
	dragState.els.forEach((el) => el.removeAttribute('transform'));
	dragState = null;
});

window.addEventListener('pointerup', (e) => {
	if (!dragState) return;
	const st = dragState;
	dragState = null;
	if (!st.moved) return;
	suppressNextCanvasClick = true;
	window.setTimeout(() => {
		suppressNextCanvasClick = false;
	}, 0);
	const svgDx = (e.clientX - st.startClientX) * st.scaleX;
	const svgDy = (e.clientY - st.startClientY) * st.scaleY;
	if (st.kind === 'measureNo') {
		currentSelection = { kind: 'measureNo', partIdx: st.partIdx, measureNo: st.measureNo };
		const changed = runProjectEdit((proj) => {
			if (st.mode === 'base') {
				return moveMeasureNumberBaseOffsetCommand(proj, {
					dx: st.origDx + svgDx,
					dy: st.origDy + svgDy,
				});
			}
			return moveMeasureNumberAnchorCommand(proj, st.partIdx, st.measureNo, {
				dx: st.origDx + svgDx,
				dy: st.origDy + svgDy,
			});
		});
		if (!changed) {
			st.els.forEach((el) => el.removeAttribute('transform'));
			updateSelectionHighlightOnly();
		}
		return;
	}
	if (st.kind === 'lyric') {
		const nextSel: EditorSelection = {
			kind: 'lyric',
			partIdx: st.partIdx,
			measureNo: st.measureNo,
			voiceIdx: st.voiceIdx,
			eventIdx: st.eventIdx,
			verse: st.verse,
		};
		currentSelection = nextSel;
		const changed = runProjectEdit((proj) => {
			if (st.mode === 'verse') {
				return moveLyricVerseOffsetCommand(proj, st.verse, {
					dx: st.origDx + svgDx,
					dy: st.origDy + svgDy,
				});
			}
			return moveLyricAnchorCommand(proj, nextSel, {
				dx: st.origDx + svgDx,
				dy: st.origDy + svgDy,
			});
		});
		if (!changed) {
			st.els.forEach((el) => el.removeAttribute('transform'));
			updateSelectionHighlightOnly();
		}
		return;
	}
	const changed = runProjectEdit((proj) => {
		if (st.anchor === 'measure') {
			return moveAnchoredTextCommand(proj, st.index, {
				dx: st.origDx + svgDx,
				dy: st.origDy + svgDy,
			});
		}
		return moveAnchoredTextCommand(proj, st.index, {
			x: st.origX + svgDx / st.pageW,
			y: st.origY + svgDy / st.pageH,
		});
	});
	if (!changed) st.els.forEach((el) => el.removeAttribute('transform'));
});

canvas.addEventListener('dblclick', (e) => {
	if (!currentProject) return;
	const partIdx = activePartIndex();
	const selectableEl = (e.target as Element | null)?.closest('.selectable');
	if (!selectableEl) return;
	const sel = selectionFromElement(selectableEl, partIdx);
	if (!sel) return;
	currentSelection = sel;
	updateSelectionHighlightOnly();
	if (sel.kind === 'lyric') {
		openLyricEditor(sel, sel.verse);
	} else if (sel.kind === 'meta' || sel.kind === 'text') {
		openTextEditor(sel, selectableEl);
	}
});

canvas.addEventListener('click', (e) => {
	if (suppressNextCanvasClick) {
		suppressNextCanvasClick = false;
		return;
	}
	closeInlineEditor();
	if (!currentProject) return;
	const partIdx = activePartIndex();
	const target = e.target as Element | null;

	if (insertTextMode) {
		const txt = window.prompt('輸入要插入的文字（留空取消）：');
		insertTextMode = false;
		insertTextBtn.classList.remove('is-active');
		if (!txt?.trim()) return;
		const resolvedPartIdx = resolveTargetPartIndex(target, partIdx);
		const part = currentProject.parts[resolvedPartIdx];
		const sheet = target?.closest('.page-sheet');
		const svgEl = sheet?.querySelector('svg');
		const metrics = svgEl ? getSvgMetrics(svgEl) : null;
		const pageW = metrics?.pageW ?? 595;
		const pageH = metrics?.pageH ?? 842;
		const svgX = metrics ? (e.clientX - metrics.rect.left) * metrics.scaleX : pageW * 0.5;
		const svgY = metrics ? (e.clientY - metrics.rect.top) * metrics.scaleY : pageH * 0.5;
		const measureGroup = target?.closest('.measure-group[data-measure-no]');
		const mNo = measureGroup ? parseFiniteInt(measureGroup, 'data-measure-no') : null;
		const pageIndex = sheet ? Array.from(canvas.querySelectorAll('.page-sheet')).indexOf(sheet) : 0;
		runProjectEdit((proj) => {
			if (mNo !== null && part) {
				const hitRect = measureGroup?.querySelector('rect');
				const at0X = Number(hitRect?.getAttribute('data-at0-x'));
				const baseY = Number(hitRect?.getAttribute('data-baseline-y'));
				const dx = Number.isFinite(at0X) ? Math.round(svgX - at0X) : 0;
				const dy = Number.isFinite(baseY) ? Math.round(svgY - baseY) : -16;
				return insertAnchoredTextCommand(proj, txt, {
					anchor: 'measure',
					part: part.id,
					measure: mNo,
					at: 0,
					dx,
					dy,
				});
			}
			return insertAnchoredTextCommand(proj, txt, {
				anchor: 'page',
				page: Math.max(1, pageIndex + 1),
				x: svgX / pageW,
				y: svgY / pageH,
			});
		});
		return;
	}

	const selectableEl = target?.closest('.selectable');
	if (!selectableEl) {
		if (currentSelection !== null) {
			currentSelection = null;
			updateSelectionHighlightOnly();
		}
		return;
	}
	const nextSel = selectionFromElement(selectableEl, partIdx);
	if (!nextSel) return;

	if (
		e.shiftKey &&
		currentSelection?.kind === 'pitch' &&
		nextSel.kind === 'pitch' &&
		currentSelection.partIdx === nextSel.partIdx &&
		currentSelection.measureNo === nextSel.measureNo &&
		currentSelection.voiceIdx === nextSel.voiceIdx
	) {
		if (currentSelection.eventIdx === nextSel.eventIdx) {
			currentSelection = { ...nextSel, wholeEvent: !currentSelection.wholeEvent, range: undefined };
		} else {
			const anchor = currentSelection.anchorIdx ?? currentSelection.eventIdx;
			const start = Math.min(anchor, nextSel.eventIdx);
			const end = Math.max(anchor, nextSel.eventIdx);
			const range: number[] = [];
			for (let i = start; i <= end; i += 1) range.push(i);
			currentSelection = { ...nextSel, wholeEvent: false, range, anchorIdx: anchor };
		}
	} else {
		currentSelection = nextSel;
	}
	updateSelectionHighlightOnly();
});

function syncContextMenuAvailability(hasMeasure: boolean): void {
	const sel = currentSelection;
	const isPitch = sel?.kind === 'pitch';
	contextMenu.querySelectorAll<HTMLElement>('[data-ctx-role="pitch"]').forEach((el) => {
		if (el instanceof HTMLButtonElement) {
			el.disabled = !isPitch;
		} else {
			el.querySelectorAll('button').forEach((btn) => {
				btn.disabled = !isPitch;
			});
		}
	});
	contextMenu
		.querySelectorAll<HTMLButtonElement>(
			'[data-ctx-action="barline"], [data-ctx-action="skel"], [data-ctx-action="measureOp"]',
		)
		.forEach((btn) => {
			btn.disabled = !hasMeasure;
		});
	ctxSysBreakBtn.disabled = !hasMeasure;
	ctxPageBreakBtn.disabled = !hasMeasure;
	ctxWholeEventBtn.textContent =
		sel?.kind === 'pitch' && sel.wholeEvent ? '取消選取整顆和弦事件' : '選取整顆音符／和弦事件';
	ctxLyricBtn.disabled = !isSingableLyricSelection(currentProject, sel);
	ctxTextSizeBtn.disabled = !(sel?.kind === 'text' && sel.source === 'inserted');
	ctxDeleteBtn.disabled = sel === null;
	const ly = resolveLayout(currentProject?.layout);
	ctxResetMeasureNoBtn.disabled = !hasMeasure || ly.measureNoPosition === 'none';
	ctxResetAllMeasureNoBtn.disabled = !currentProject || ly.measureNoPosition === 'none';
	ctxResetLyricBtn.disabled = sel?.kind !== 'lyric';
	ctxResetAllLyricBtn.disabled = !currentProject;
}

canvas.addEventListener('contextmenu', (e) => {
	closeInlineEditor();
	const target = e.target as Element | null;
	if (!currentProject) {
		contextMenu.hidden = true;
		return;
	}
	const partIdx = resolveTargetPartIndex(target);
	const part = currentProject.parts[partIdx];
	if (!part) {
		contextMenu.hidden = true;
		return;
	}
	contextPartIdx = partIdx;
	const selectableEl = target?.closest('.selectable');
	const parsedSel = selectableEl ? selectionFromElement(selectableEl, partIdx) : null;
	const group = target?.closest('[data-measure-no]');
	const rawMeasureNo = group ? parseFiniteInt(group, 'data-measure-no') : null;
	const pm = rawMeasureNo && rawMeasureNo > 0 ? part.measures.find((m) => m.no === rawMeasureNo) : undefined;
	const isPageInsertedText =
		parsedSel?.kind === 'text' && parsedSel.source === 'inserted' && parsedSel.measureNo === 0;

	if (!pm && !isPageInsertedText) {
		contextMenu.hidden = true;
		return;
	}

	if (parsedSel) {
		const sameMulti =
			parsedSel.kind === 'pitch' &&
			currentSelection?.kind === 'pitch' &&
			currentSelection.measureNo === parsedSel.measureNo &&
			currentSelection.range?.includes(parsedSel.eventIdx);
		if (!sameMulti) currentSelection = parsedSel;
		updateSelectionHighlightOnly();
	} else if (
		pm &&
		currentSelection &&
		'measureNo' in currentSelection &&
		currentSelection.measureNo !== pm.no
	) {
		currentSelection = null;
		updateSelectionHighlightOnly();
	}

	e.preventDefault();
	if (pm) {
		contextMeasureNo = pm.no;
		ctxMeasureTitle.textContent = `第 ${pm.no} 小節`;
		const hasManualLineBreak = hasActiveLineBreak(pm);
		const hasPageBreak = Boolean(pm.pageBreak);
		ctxSysBreakBtn.textContent = hasManualLineBreak ? '取消手動換行' : '設定手動換行';
		ctxPageBreakBtn.textContent = hasPageBreak ? '取消手動換頁' : '設定手動換頁';
	} else {
		contextMeasureNo = null;
		ctxMeasureTitle.textContent = '頁面錨定文字';
		ctxSysBreakBtn.textContent = '設定手動換行';
		ctxPageBreakBtn.textContent = '設定手動換頁';
	}
	syncContextMenuAvailability(Boolean(pm));
	contextMenu.hidden = false;
	const menuW = contextMenu.offsetWidth || 256;
	const menuH = contextMenu.offsetHeight || 420;
	contextMenu.style.left = `${Math.max(4, Math.min(window.innerWidth - menuW - 8, e.clientX))}px`;
	contextMenu.style.top = `${Math.max(4, Math.min(window.innerHeight - menuH - 8, e.clientY))}px`;
});

function executeDeleteSelection(): void {
	if (!currentSelection || !currentProject) return;
	const sel = currentSelection;
	const did = runProjectEdit((proj) => deleteSelectionCommand(proj, sel));
	if (!did) return;
	currentSelection = clampSelectionAfterDelete(currentProject, sel);
	renderCurrentPart();
}

/** 透過 prompt 互動修改目前小節的拍號、原譜調號、速度、跳房或段落標題。 */
function handleSkeletonPromptAction(field: string): void {
	if (!currentProject || contextMeasureNo === null) return;
	const mNo = contextMeasureNo;
	const gm = currentProject.global.measures.find((m) => m.no === mNo);
	if (!gm) return;
	if (field === 'time') {
		const raw = window.prompt('設定拍號（例如 4/4、3/4、6/8）：', `${gm.time[0]}/${gm.time[1]}`);
		if (!raw) return;
		const m = raw.trim().match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
		if (!m) return;
		const num = Number(m[1]);
		const den = Number(m[2]);
		if (num < 1 || num > 32 || !VALID_TIME_DENOMS.has(den)) return;
		runProjectEdit((proj) => setMeasureSkeletonCommand(proj, mNo, { time: [num, den] }));
	} else if (field === 'key') {
		const raw = window.prompt('設定原譜調號升降記號數（-7..7，例如 C=0、G=1、F=-1）：', String(gm.key));
		if (raw === null || raw.trim() === '') return;
		const k = Math.trunc(Number(raw));
		if (!Number.isFinite(k) || k < -7 || k > 7) return;
		runProjectEdit((proj) => setMeasureSkeletonCommand(proj, mNo, { key: k }));
	} else if (field === 'tempo') {
		const raw = window.prompt('設定速度 BPM（留空清除）：', gm.tempo ? String(gm.tempo.bpm) : '');
		if (raw === null) return;
		const trimmed = raw.trim();
		const bpm = trimmed ? Math.trunc(Number(trimmed)) : null;
		if (bpm !== null && (!Number.isFinite(bpm) || bpm < 20 || bpm > 360)) return;
		runProjectEdit((proj) =>
			setMeasureSkeletonCommand(proj, mNo, { tempo: bpm ? { beat: '4', bpm } : null }),
		);
	} else if (field === 'volta') {
		const raw = window.prompt('設定反覆跳房（例如 1 或 2，留空清除）：', gm.volta ?? '');
		if (raw === null) return;
		runProjectEdit((proj) => setMeasureSkeletonCommand(proj, mNo, { volta: raw.trim() || null }));
	} else if (field === 'section') {
		const raw = window.prompt('設定段落標題（留空清除）：', gm.section ?? '');
		if (raw === null) return;
		runProjectEdit((proj) => setMeasureSkeletonCommand(proj, mNo, { section: raw.trim() || null }));
	}
}

/** 依選單動作派發小節線、骨架、小節增刪及音符／文字編輯指令。 */
function handleContextAction(action: string, arg: string | null): void {
	if (action === 'barline' && contextMeasureNo !== null && arg) {
		const [side, kind] = arg.split(':');
		const mNo = contextMeasureNo;
		if (side === 'left' && VALID_BAR_LEFT.has(kind as BarLineLeft)) {
			runProjectEdit((proj) => setMeasureSkeletonCommand(proj, mNo, { barLeft: kind as BarLineLeft }));
		} else if (side === 'right' && VALID_BAR_RIGHT.has(kind as BarLineRight)) {
			runProjectEdit((proj) => setMeasureSkeletonCommand(proj, mNo, { barRight: kind as BarLineRight }));
		}
		return;
	}
	if (action === 'skel' && arg) {
		handleSkeletonPromptAction(arg);
		return;
	}
	if (action === 'measureOp' && contextMeasureNo !== null) {
		const mNo = contextMeasureNo;
		const did = runProjectEdit((proj) =>
			arg === 'insertAfter' ? insertMeasureCommand(proj, mNo) : deleteMeasureCommand(proj, mNo),
		);
		if (did) {
			currentSelection = null;
			renderCurrentPart();
		}
		return;
	}
	if (action === 'measureNoOp') {
		const partIdx = contextPartIdx;
		if (arg === 'resetOne' && contextMeasureNo !== null) {
			const mNo = contextMeasureNo;
			runProjectEdit((proj) => resetMeasureNumberOffsetCommand(proj, partIdx, mNo));
		} else if (arg === 'resetAll') {
			runProjectEdit((proj) => resetAllMeasureNumberOffsetsCommand(proj, partIdx));
		}
		return;
	}
	if (action === 'lyricOp') {
		const partIdx = contextPartIdx;
		if (arg === 'resetOne' && currentSelection?.kind === 'lyric') {
			const sel = currentSelection;
			runProjectEdit((proj) => resetLyricOffsetCommand(proj, sel));
		} else if (arg === 'resetAll') {
			runProjectEdit((proj) => resetAllLyricOffsetsCommand(proj, partIdx));
		}
		return;
	}
	const sel = currentSelection;
	if (!sel) return;
	const actions: Record<string, (proj: JianpuProject) => boolean> = {
		pitch: (proj) => setPitchDegreeCommand(proj, sel, Number(arg)),
		chord: (proj) => addChordToneCommand(proj, sel, Number(arg)),
		oct: (proj) => shiftOctaveCommand(proj, sel, Number(arg) > 0 ? 1 : -1),
		dur: (proj) => stepDurationCommand(proj, sel, Number(arg) > 0 ? 1 : -1),
		dot: (proj) => toggleDotCommand(proj, sel),
		acc: (proj) => setAccidentalCommand(proj, sel, (arg ?? 'natural') as 'sharp' | 'flat' | 'natural'),
		beam: (proj) => setBeamCommand(proj, sel, (arg ?? 'auto') as 'auto' | 'break' | 'join'),
		tie: (proj) => toggleTieCommand(proj, sel),
		slur: (proj) => toggleSlurCommand(proj, sel),
		tuplet: (proj) => toggleTupletCommand(proj, sel),
		art: (proj) =>
			toggleArticulationCommand(proj, sel, (arg ?? 'accent') as 'accent' | 'staccato' | 'tenuto' | 'tremolo'),
		insert: (proj) => insertNoteAfterCommand(proj, sel),
	};
	const fn = actions[action];
	if (fn) runProjectEdit(fn);
}

contextMenu.addEventListener('click', (e) => {
	const btn = (e.target as Element | null)?.closest('button');
	if (!btn || btn.disabled) return;

	if (btn === ctxSysBreakBtn || btn === ctxPageBreakBtn) {
		if (contextMeasureNo !== null) {
			const kind = btn === ctxSysBreakBtn ? 'sysBreak' : 'pageBreak';
			const pIdx = contextPartIdx;
			runProjectEdit((proj) => {
				const p = proj.parts[pIdx];
				const m = p?.measures.find((x) => x.no === contextMeasureNo);
				if (!p || !m) return false;
				const enabled = kind === 'sysBreak' ? !hasActiveLineBreak(m) : !m.pageBreak;
				return toggleMeasureBreak(p, contextMeasureNo!, kind, enabled);
			});
		}
		contextMenu.hidden = true;
		return;
	}
	if (btn === ctxLyricBtn) {
		if (isSingableLyricSelection(currentProject, currentSelection)) {
			openLyricEditor(currentSelection, currentSelection.kind === 'lyric' ? currentSelection.verse : 1);
		}
		contextMenu.hidden = true;
		return;
	}
	if (btn === ctxTextSizeBtn && currentSelection?.kind === 'text' && currentSelection.source === 'inserted') {
		const idx = currentSelection.index;
		const curSize = currentProject?.texts?.[idx]?.size;
		const raw = window.prompt('設定此插入文字字級（pt，留空恢復類別預設）：', curSize ? String(curSize) : '');
		if (raw !== null) {
			const trimmed = raw.trim();
			const sz = trimmed ? Number(trimmed) : null;
			if (sz === null || Number.isFinite(sz)) {
				runProjectEdit((proj) => setAnchoredTextSizeCommand(proj, idx, sz));
			}
		}
		contextMenu.hidden = true;
		return;
	}
	if (btn === ctxWholeEventBtn) {
		if (currentSelection?.kind === 'pitch') {
			currentSelection = {
				...currentSelection,
				wholeEvent: !currentSelection.wholeEvent,
				range: undefined,
			};
			renderCurrentPart();
		}
		contextMenu.hidden = true;
		return;
	}
	if (btn === ctxDeleteBtn) {
		executeDeleteSelection();
		contextMenu.hidden = true;
		return;
	}
	const action = btn.getAttribute('data-ctx-action');
	if (action) {
		handleContextAction(action, btn.getAttribute('data-ctx-arg'));
		contextMenu.hidden = true;
	}
});

document.addEventListener('click', (e) => {
	if (!contextMenu.hidden && !contextMenu.contains(e.target as Node)) {
		contextMenu.hidden = true;
	}
});

function handleEditorKeydown(e: KeyboardEvent, sel: EditorSelection): void {
	if (e.ctrlKey || e.metaKey) return;

	if (e.key === 'Delete' || e.key === 'Backspace') {
		e.preventDefault();
		executeDeleteSelection();
		return;
	}
	if (
		sel.kind === 'measureNo' &&
		(e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown')
	) {
		e.preventDefault();
		const step = e.shiftKey ? 5 : 1;
		const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
		const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
		runProjectEdit((proj) => nudgeMeasureNumberCommand(proj, sel, dx, dy, e.altKey ? 'base' : 'anchor'));
		return;
	}
	if (
		sel.kind === 'lyric' &&
		(e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown')
	) {
		e.preventDefault();
		const step = e.shiftKey ? 5 : 1;
		const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
		const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
		runProjectEdit((proj) => nudgeLyricCommand(proj, sel, dx, dy, e.altKey ? 'verse' : 'anchor'));
		return;
	}
	if (e.key === 'Insert' && !e.altKey) {
		e.preventDefault();
		runProjectEdit((proj) => insertNoteAfterCommand(proj, sel));
		return;
	}
	if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey) {
		e.preventDefault();
		const next = moveNoteSelection(currentProject!, sel, e.key === 'ArrowLeft' ? -1 : 1, e.shiftKey);
		if (next) {
			currentSelection = next;
			renderCurrentPart();
		}
		return;
	}
	if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.altKey) {
		e.preventDefault();
		runProjectEdit((proj) => shiftOctaveCommand(proj, sel, e.key === 'ArrowUp' ? 1 : -1));
		return;
	}
	if (e.key === '#' && !e.altKey) {
		e.preventDefault();
		runProjectEdit((proj) => setAccidentalCommand(proj, sel, 'sharp'));
		return;
	}
	if ((e.shiftKey && /^Digit[124567]$/.test(e.code)) || (e.altKey && /^Digit[1-7]$/.test(e.code))) {
		e.preventDefault();
		runProjectEdit((proj) => addChordToneCommand(proj, sel, Number(e.code.slice(5))));
		return;
	}
	if (e.altKey) return;

	if (!e.shiftKey && /^[0-7]$/.test(e.key)) {
		e.preventDefault();
		if (e.key === '3' && sel.kind === 'pitch' && sel.range?.length === 3) {
			runProjectEdit((proj) => toggleTupletCommand(proj, sel));
		} else {
			runProjectEdit((proj) => setPitchDegreeCommand(proj, sel, Number(e.key)));
		}
		return;
	}
	if (
		e.key === '+' ||
		e.key === '=' ||
		e.code === 'NumpadAdd' ||
		(e.key === 'Process' && e.code === 'Equal')
	) {
		e.preventDefault();
		runProjectEdit((proj) => stepDurationCommand(proj, sel, 1));
		return;
	}
	if (
		(e.key === '-' || e.code === 'NumpadSubtract' || (e.key === 'Process' && e.code === 'Minus')) &&
		!e.shiftKey
	) {
		e.preventDefault();
		runProjectEdit((proj) => stepDurationCommand(proj, sel, -1));
		return;
	}
	if (e.key === '_') {
		e.preventDefault();
		runProjectEdit((proj) => toggleArticulationCommand(proj, sel, 'tenuto'));
		return;
	}
	if (e.key === '>' || (e.shiftKey && e.code === 'Period')) {
		e.preventDefault();
		runProjectEdit((proj) => toggleArticulationCommand(proj, sel, 'staccato'));
		return;
	}
	if (e.key === '.') {
		e.preventDefault();
		runProjectEdit((proj) => toggleDotCommand(proj, sel));
		return;
	}
	if (e.shiftKey && e.code === 'KeyB') {
		e.preventDefault();
		runProjectEdit((proj) => setBeamCommand(proj, sel));
		return;
	}
	if (!e.shiftKey && e.code === 'KeyB') {
		e.preventDefault();
		runProjectEdit((proj) => setAccidentalCommand(proj, sel, 'flat'));
		return;
	}
	if (!e.shiftKey && e.code === 'KeyL' && isSingableLyricSelection(currentProject, sel)) {
		e.preventDefault();
		openLyricEditor(sel, sel.kind === 'lyric' ? sel.verse : 1);
		return;
	}

	const keyMap: Record<string, (proj: JianpuProject) => boolean> = {
		KeyN: (proj) => setAccidentalCommand(proj, sel, 'natural'),
		KeyT: (proj) => toggleTieCommand(proj, sel),
		KeyS: (proj) => toggleSlurCommand(proj, sel),
		KeyA: (proj) => toggleArticulationCommand(proj, sel, 'accent'),
		KeyR: (proj) => toggleArticulationCommand(proj, sel, 'tremolo'),
	};
	const handler = keyMap[e.code];
	if (handler) {
		e.preventDefault();
		runProjectEdit(handler);
	}
}

document.addEventListener('keydown', (e) => {
	if (e.key === 'Escape') {
		contextMenu.hidden = true;
		closeInlineEditor();
		if (insertTextMode) {
			insertTextMode = false;
			insertTextBtn.classList.remove('is-active');
		}
		return;
	}
	const activeEl = document.activeElement;
	if (
		activeEl &&
		(activeEl.tagName === 'INPUT' || activeEl.tagName === 'SELECT' || activeEl.tagName === 'TEXTAREA')
	) {
		return;
	}
	if (!currentProject) return;

	if (e.code === 'Space' && !e.altKey && !e.ctrlKey && !e.metaKey) {
		e.preventDefault();
		togglePlayPause();
		return;
	}

	if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
		e.preventDefault();
		applyHistoryStep(e.shiftKey ? 'redo' : 'undo');
		return;
	}
	if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
		e.preventDefault();
		applyHistoryStep('redo');
		return;
	}

	if (!currentSelection) return;
	handleEditorKeydown(e, currentSelection);
});

encFileInput.addEventListener('change', () => {
	const file = encFileInput.files?.[0];
	if (file) void importLocalScoreFile(file);
});

let dragDepth = 0;
function isFileDrag(e: DragEvent): boolean {
	return Boolean(e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files'));
}

document.body.addEventListener('dragenter', (e) => {
	if (!isFileDrag(e)) return;
	e.preventDefault();
	dragDepth += 1;
	canvas.classList.add('drag-over');
});

document.body.addEventListener('dragover', (e) => {
	if (!isFileDrag(e)) return;
	e.preventDefault();
	if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
});

document.body.addEventListener('dragleave', (e) => {
	if (!isFileDrag(e)) return;
	dragDepth = Math.max(0, dragDepth - 1);
	if (dragDepth === 0) canvas.classList.remove('drag-over');
});

document.body.addEventListener('drop', (e) => {
	if (!isFileDrag(e)) return;
	e.preventDefault();
	dragDepth = 0;
	canvas.classList.remove('drag-over');
	const file = e.dataTransfer?.files?.[0];
	if (file) void importLocalScoreFile(file);
});

function clearPlayingHighlights(resetScroll = true): void {
	for (const el of activePlayingJianpuEls) el.classList.remove('is-playing');
	for (const el of activePlayingStaffEls) el.classList.remove('is-playing');
	activePlayingJianpuEls = [];
	activePlayingStaffEls = [];
	if (resetScroll) lastAutoScrollKey = '';
}

function applyPlaybackHighlights(activeCursors: PlaybackCursorSlice[]): void {
	clearPlayingHighlights(false);
	if (activeCursors.length === 0) return;

	const isScoreMode = viewModeSelect.value === 'score';
	const currentPartIdx = activePartIndex();

	let scrollKey = '';

	for (const cur of activeCursors) {
		if (!isScoreMode && cur.partIdx !== currentPartIdx) continue;
		const rootSelector = isScoreMode ? `.score-part-row[data-part-idx="${cur.partIdx}"] ` : '';
		const q = `${rootSelector}.selectable[data-select-type="pitch"][data-measure-no="${cur.measureNo}"][data-voice-idx="${cur.voiceIdx}"][data-event-idx="${cur.eventIdx}"]`;
		canvas.querySelectorAll(q).forEach((el) => {
			el.classList.add('is-playing');
			activePlayingJianpuEls.push(el);
		});
		if (!scrollKey) {
			scrollKey = `${cur.measureNo}:${cur.voiceIdx}:${cur.eventIdx}`;
		}

		if (cur.partIdx === currentPartIdx) {
			const rawKey = `${cur.measureNo}:${cur.voiceIdx}:${cur.eventIdx}`;
			const resolvedKey = staffGraceAliases[rawKey] ?? rawKey;
			const staffNodes = staffElemsByKey.get(resolvedKey);
			if (staffNodes) {
				for (const node of staffNodes) {
					node.classList.add('is-playing');
					activePlayingStaffEls.push(node);
				}
			}
		}
	}

	if (scrollKey && scrollKey !== lastAutoScrollKey) {
		lastAutoScrollKey = scrollKey;
		activePlayingJianpuEls[0]?.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
		activePlayingStaffEls[0]?.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
	}
}

function importAbcjsModule() {
	return import('abcjs').then((mod) => mod.default);
}

let abcjsPromise: ReturnType<typeof importAbcjsModule> | null = null;

function loadAbcjs(): ReturnType<typeof importAbcjsModule> {
	if (!abcjsPromise) {
		abcjsPromise = importAbcjsModule().catch((err) => {
			abcjsPromise = null;
			throw err;
		});
	}
	return abcjsPromise;
}

async function syncStaffView(): Promise<void> {
	const token = ++staffRenderSeq;
	staffElemsByKey = new Map();
	staffGraceAliases = {};
	activePlayingStaffEls = [];
	if (!staffVisible || !currentProject) {
		staffViewEl.hidden = true;
		staffSvgHost.replaceChildren();
		return;
	}
	staffViewEl.hidden = false;
	const partIdx = activePartIndex();
	const part = currentProject.parts[partIdx];
	if (!part) return;

	const initKey = currentProject.global.measures[0]?.key ?? 0;
	staffViewMeta.textContent = abcjsPromise
		? `${part.name}｜原譜調號：${keySignatureLabel(initKey)}`
		: `${part.name}｜原譜調號：${keySignatureLabel(initKey)}（載入五線譜引擎中…）`;

	let abcRes: AbcConversionResult;
	let abcjs: Awaited<ReturnType<typeof importAbcjsModule>>;
	try {
		const [{ projectToAbc }, loadedAbcjs] = await Promise.all([import('./abc'), loadAbcjs()]);
		if (token !== staffRenderSeq || !staffVisible || !currentProject) return;
		if (activePartIndex() !== partIdx) return;
		abcRes = projectToAbc(currentProject, partIdx);
		abcjs = loadedAbcjs;
	} catch (err) {
		if (token !== staffRenderSeq || !staffVisible) return;
		const msg = err instanceof Error ? err.message : String(err);
		staffViewMeta.textContent = `五線譜引擎載入失敗：${msg}`;
		staffSvgHost.replaceChildren();
		return;
	}

	const metaPrefix = `${part.name}｜原譜調號：${keySignatureLabel(initKey)}｜${abcRes.clef === 'bass' ? '低音譜號' : '高音譜號'}`;
	staffGraceAliases = abcRes.graceAliases;
	staffViewMeta.textContent = metaPrefix;

	const tunes = abcjs.renderAbc(staffSvgHost, abcRes.abc, {
		add_classes: true,
		responsive: 'resize',
		staffwidth: 680,
		paddingtop: 10,
		paddingbottom: 12,
	});
	const tune = tunes[0];
	if (!tune) return;

	const sortedMappings = [...abcRes.mappings].sort((a, b) => a.startChar - b.startChar);
	const selectables = tune.getSelectableArray();
	let mapCursor = 0;
	for (const selItem of selectables) {
		const startChar = selItem.absEl?.abcelem?.startChar;
		const endChar = selItem.absEl?.abcelem?.endChar;
		if (startChar === undefined) continue;
		const selEnd = endChar !== undefined && endChar > startChar ? endChar : startChar + 1;
		while (mapCursor < sortedMappings.length && sortedMappings[mapCursor]!.endChar <= startChar) {
			mapCursor += 1;
		}
		let matched = sortedMappings[mapCursor];
		if (!matched || matched.startChar >= selEnd) {
			// 多聲部時 abcjs 可跨聲部交錯列舉 selectable，退回全陣列區間重疊比對
			matched = sortedMappings.find((m) => startChar < m.endChar && selEnd > m.startChar);
		}
		if (!matched) continue;
		const key = `${matched.measureNo}:${matched.voiceIdx}:${matched.eventIdx}`;
		let bucket = staffElemsByKey.get(key);
		if (!bucket) {
			bucket = [];
			staffElemsByKey.set(key, bucket);
		}
		if (selItem.svgEl) bucket.push(selItem.svgEl);
		for (const node of selItem.absEl.elemset ?? []) {
			if (node instanceof SVGElement && !bucket.includes(node)) bucket.push(node);
		}
	}
}

function updatePlaybackButtons(state: PlayerState): void {
	if (state === 'playing') {
		playPauseBtn.textContent = '⏸ 暫停';
		playPauseBtn.classList.add('is-active');
		stopPlayBtn.disabled = false;
	} else if (state === 'paused') {
		playPauseBtn.textContent = '▶ 繼續';
		playPauseBtn.classList.remove('is-active');
		stopPlayBtn.disabled = false;
	} else {
		playPauseBtn.textContent = '▶ 播放';
		playPauseBtn.classList.remove('is-active');
		stopPlayBtn.disabled = true;
	}
}

function stopPlayback(): void {
	scorePlayer.stop();
	clearPlayingHighlights();
	updatePlaybackButtons('stopped');
}

function togglePlayPause(): void {
	if (!currentProject) return;
	const state = scorePlayer.getState();
	if (state === 'playing') {
		scorePlayer.pause();
		return;
	}
	if (state === 'paused') {
		scorePlayer.resume();
		return;
	}

	const firstNo = currentProject.global.measures[0]?.no ?? 1;
	const lastNo = currentProject.global.measures[currentProject.global.measures.length - 1]?.no ?? firstNo;
	const startMeasureNo = Math.trunc(
		clampFinite(Number(playStartMeasureInput.value), firstNo, Math.max(firstNo, lastNo), firstNo),
	);
	playStartMeasureInput.value = String(startMeasureNo);

	const scope = playScopeSelect.value === 'all' ? null : activePartIndex();
	const timeline = buildPlaybackTimeline(currentProject, {
		partIdx: scope,
		startMeasureNo,
	});
	if (timeline.totalDurationSec <= 0) {
		statusInfo.textContent = '無可播放的小節內容';
		return;
	}
	scorePlayer.play(
		timeline,
		(active) => applyPlaybackHighlights(active),
		(nextState) => {
			updatePlaybackButtons(nextState);
			if (nextState === 'stopped') clearPlayingHighlights();
		},
	);
}

toggleStaffBtn.addEventListener('click', () => {
	staffVisible = !staffVisible;
	toggleStaffBtn.classList.toggle('is-active', staffVisible);
	staffLayoutSelect.hidden = !staffVisible;
	void syncStaffView();
});

staffLayoutSelect.addEventListener('change', () => {
	editorMain.classList.toggle('layout-side', staffLayoutSelect.value === 'side');
	if (staffVisible) void syncStaffView();
});

playPauseBtn.addEventListener('click', () => {
	togglePlayPause();
});

stopPlayBtn.addEventListener('click', () => {
	stopPlayback();
});

void refreshProjectList();
