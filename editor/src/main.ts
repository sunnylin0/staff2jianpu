import './style.css';
import {
	clearLineStartsOnModeChange,
	setAnchoredTextSizeCommand,
	setPartNotationCommand,
	type EditorSelection,
	hasAdjustedLines,
} from './editor';
import type { MidiImportResult, MidiQuantizeUnit } from './midi';
import {
	getSortedJianpuKeySegments,
	keySignatureLabel,
	removePartJianpuKeySegment,
	setPartJianpuKeySegment,
} from './theory';
import {
	createBlankPart,
	deletePart,
	mergeIncomingPartsIntoProject,
	mergeLengthNote,
	reorderPart,
	type SkeletonDiffReport,
} from './multipart';
import {
	canGroupWithNext,
	groupGrandStaffCommand,
	partViewIndices,
	partViewName,
	ungroupGrandStaffCommand,
} from './grand-staff';
import { ScorePlayer } from './playback';
import { displayPartName } from './part-name';
import { setTextSlotCommand, TEXT_SLOT_COUNT, textSlotsOf } from './text-slots';
import { SAMPLE_SCORES, fetchSampleScore } from './samples';
import {
	exportExchangeScore,
	exportGraphicBundle,
	type ExchangeFormat,
	type ExportDpi,
	type ExportFormat,
	type ExportScope,
} from './score-export';
import {
	importScoreFile,
	type ParsedScoreImport,
	type ProjectListItem,
	type ScoreImportHost,
} from './score-import';
import { createServerProjectStore } from './project-store-server';
import {
	backupReminderMessage,
	createBlankProject,
	projectJsonFilename,
	requestPersistence,
	serializeProjectJson,
	type ProjectStore,
} from './project-store';
import {
	createBrowserProjectStore,
	createIndexedDbProjectDb,
	draftIsNewer,
	type BrowserProjectStore,
} from './project-store-browser';
import { findMeasureAt, measureSelectionRects, topZoneTop, type MeasureHit } from './measure-selection';
import {
	decodeSelectionFromElement,
	parseFiniteIntAttr,
	resolvePartIndex,
	selectionToDomSelectors,
	syncSelectionHighlight,
} from './selection-codec';
import {
	isSizeOnlyCategory,
	STYLE_CATEGORIES,
	applyStyleTemplate,
	clampFinite,
	createStyleTemplate,
	deleteStyleTemplateFromStorage,
	listStyleTemplates,
	normalizeMeasureNoEnclosure,
	normalizeMeasureNoPosition,
	parseFiniteNumber,
	replaceLayout,
	resolveLayout,
	resolveStyles,
	saveStyleTemplateToStorage,
	setCategoryStyle,
} from './styles';
import { KEY_MODE_CHOICES, KEY_PICKER_CHOICES } from './key-menu';
import { setKeyLabelCommand } from './key-commands';
import { resolveJianpuKey } from './theory';
import type { Clef, ElementStyle, JianpuKeySegment, JianpuProject, Part, StyleCategoryKey } from './types';
import { createWorkspace, type InlineStepMode, type WorkspaceSnapshot } from './workspace';
import type { ContextMenuEntry, ContextMenuItem, CountInput } from './workspace-menu-items';
import { newPartMergedStatus, planNewPartImport } from './project-session';
import { widthScope } from './workspace-core';
import {
	addLyricRowCommand,
	isLyricRowVisible,
	partLyricRowCount,
	removeLyricRowCommand,
	setLyricRowVisibleCommand,
} from './lyric-rows';
import { pinchZoom, setupZoom } from './zoom';
import { isSameSelection, nearestWithin, shouldStartDrag, TOUCH_HIT_RADIUS_PX } from './touch-input';
import {
	createLongPress,
	LONG_PRESS_CLICK_GUARD_MS,
	LONG_PRESS_MS,
	LONG_PRESS_TOLERANCE_PX,
} from './long-press';
import { sideMenuTargetFor } from './side-menu';
import { setupServiceWorker } from './pwa-register';

const backendProjectControls = document.getElementById('backend-project-controls') as HTMLElement;
const projectSelect = document.getElementById('project-select') as HTMLSelectElement;
const pathInput = document.getElementById('path-input') as HTMLInputElement;
const openPathBtn = document.getElementById('open-path-btn') as HTMLButtonElement;
const viewModeSelect = document.getElementById('view-mode-select') as HTMLSelectElement;
const partSelect = document.getElementById('part-select') as HTMLSelectElement;
const managePartsBtn = document.getElementById('manage-parts-btn') as HTMLButtonElement;
const reloadBtn = document.getElementById('reload-btn') as HTMLButtonElement;
const newProjectBtn = document.getElementById('new-project-btn') as HTMLButtonElement;
const renameProjectBtn = document.getElementById('rename-project-btn') as HTMLButtonElement;
const deleteProjectBtn = document.getElementById('delete-project-btn') as HTMLButtonElement;
const exportJsonBtn = document.getElementById('export-json-btn') as HTMLButtonElement;
const importEncBtn = document.getElementById('import-enc-btn') as HTMLButtonElement;
const sampleSelect = document.getElementById('sample-select') as HTMLSelectElement;
const encFileInput = document.getElementById('enc-file-input') as HTMLInputElement;
const saveProjectBtn = document.getElementById('save-project-btn') as HTMLButtonElement;
const undoBtn = document.getElementById('undo-btn') as HTMLButtonElement;
const redoBtn = document.getElementById('redo-btn') as HTMLButtonElement;
const insertTextBtn = document.getElementById('insert-text-btn') as HTMLButtonElement;
const insertModeBtn = document.getElementById('insert-mode-btn') as HTMLButtonElement;
const insertSlotSelect = document.getElementById('insert-slot-select') as HTMLSelectElement;
const insertSlotName = document.getElementById('insert-slot-name') as HTMLInputElement;
const insertSlotText = document.getElementById('insert-slot-text') as HTMLInputElement;
const artMarcatoBtn = document.getElementById('art-marcato-btn') as HTMLButtonElement;
const artFermataBtn = document.getElementById('art-fermata-btn') as HTMLButtonElement;
const playPauseBtn = document.getElementById('play-pause-btn') as HTMLButtonElement;
const stopPlayBtn = document.getElementById('stop-play-btn') as HTMLButtonElement;
const playScopeSelect = document.getElementById('play-scope-select') as HTMLSelectElement;
const playStartMeasureInput = document.getElementById('play-start-measure') as HTMLInputElement;
const togglePanelBtn = document.getElementById('toggle-panel-btn') as HTMLButtonElement;
const toolbarEl = document.querySelector<HTMLElement>('header.toolbar') as HTMLElement;
const toggleToolbarBtn = document.getElementById('toggle-toolbar-btn') as HTMLButtonElement;
const metaBadge = document.getElementById('meta-badge') as HTMLSpanElement;
const editorMain = document.getElementById('editor-main') as HTMLElement;
const canvas = document.getElementById('canvas') as HTMLElement;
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
const skeletonDiffLength = document.getElementById('skeleton-diff-length') as HTMLParagraphElement;
const skeletonDiffCancelBtn = document.getElementById('skeleton-diff-cancel-btn') as HTMLButtonElement;

const templateNameInput = document.getElementById('template-name-input') as HTMLInputElement;
const saveTemplateBtn = document.getElementById('save-template-btn') as HTMLButtonElement;
const templateSelect = document.getElementById('template-select') as HTMLSelectElement;
const applyTemplateBtn = document.getElementById('apply-template-btn') as HTMLButtonElement;
const deleteTemplateBtn = document.getElementById('delete-template-btn') as HTMLButtonElement;

const contextMenu = document.getElementById('measure-context-menu') as HTMLElement;
const ctxMeasureTitle = document.getElementById('ctx-measure-title') as HTMLElement;
const ctxEntries = document.getElementById('ctx-entries') as HTMLElement;
const sideMenuBtn = document.getElementById('side-menu-btn') as HTMLButtonElement;
const sideMenu = document.getElementById('side-menu') as HTMLElement;
const sideMenuCloseBtn = document.getElementById('side-menu-close-btn') as HTMLButtonElement;
const sideMenuTitle = document.getElementById('side-menu-title') as HTMLElement;
const sideMenuEntries = document.getElementById('side-menu-entries') as HTMLElement;
const inlineEditBox = document.getElementById('inline-edit-box') as HTMLElement;
const inlineEditLabel = document.getElementById('inline-edit-label') as HTMLElement;
const inlineEditInput = document.getElementById('inline-edit-input') as HTMLInputElement;
const inlineEditAlign = document.getElementById('inline-edit-align') as HTMLElement;

const partSettingsEl = document.getElementById('part-settings') as HTMLElement;
const notationSelect = document.getElementById('notation-select') as HTMLSelectElement;
const clefControl = document.getElementById('clef-control') as HTMLElement;
const clefSelect = document.getElementById('clef-select') as HTMLSelectElement;
const octaveBaseSelect = document.getElementById('octave-base-select') as HTMLSelectElement;
const octaveShiftSelect = document.getElementById('octave-shift-select') as HTMLSelectElement;
const keyFromInput = document.getElementById('key-from-input') as HTMLInputElement;
const keyModeSelect = document.getElementById('key-mode-select') as HTMLSelectElement;
const applyKeyBtn = document.getElementById('apply-key-btn') as HTMLButtonElement;
const keySegmentsEl = document.getElementById('key-segments') as HTMLElement;

let loadSeq = 0;
let contextClientX = 0;
let contextClientY = 0;
/** 右側功能選單是否展開；展開時右鍵選單仍可用，但預設改由側欄顯示。 */
let sideMenuOpen = false;
/** 側欄目前的選單是依哪個選取建立的，選取改變時需重建。 */
let sideMenuKey = '';
/** 使用者以右鍵開啟的浮動選單；側欄展開時只有右鍵才顯示浮動選單。 */
let floatingMenuRequested = false;
/** 最近一次指標按下的裝置類型，用來判斷點選是否來自觸控。 */
let lastPointerType = 'mouse';

/** 觸控版面：依指標裝置（coarse＝手指）自動放大點選區與按鈕，不需手動切換。 */
const coarsePointerQuery =
	typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)') : null;
function syncTouchLayout(): void {
	document.documentElement.classList.toggle('touch-input', coarsePointerQuery?.matches === true);
}
syncTouchLayout();
coarsePointerQuery?.addEventListener('change', syncTouchLayout);

// PWA：註冊 Service Worker（離線快取），新版本以橫幅提示
setupServiceWorker(
	document.getElementById('update-banner') as HTMLElement,
	document.getElementById('update-apply-btn') as HTMLButtonElement,
	document.getElementById('update-dismiss-btn') as HTMLButtonElement,
);

const scorePlayer = new ScorePlayer();
let activeDragEls: Element[] = [];
let activePlayingJianpuEls: Element[] = [];
let lastAutoScrollKey = '';

const workspace = createWorkspace({
	promptText: (title, initialValue) => window.prompt(title, initialValue),
	playback: scorePlayer,
});

function snap(): WorkspaceSnapshot {
	return workspace.getSnapshot();
}

function getCurrentProject(): JianpuProject | null {
	return snap().project;
}

interface SingleTextRef {
	label: string;
	getSize: () => number | null | undefined;
	setSize: (project: JianpuProject, size: number | null) => boolean;
}
let singleTextRefs: SingleTextRef[] = [];

function syncSingleTextSizeInput(ref: SingleTextRef | undefined): void {
	const sz = ref?.getSize();
	singleTextSizeInput.value = sz != null ? String(sz) : '';
}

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

function activePartIndex(): number {
	return snap().activePartIdx;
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

const SVG_NS = 'http://www.w3.org/2000/svg';

/** 游標所在的小節；不在小節內時回傳 `null`。 */
function measureHitAt(e: MouseEvent): MeasureHit | null {
	const sheet = (e.target as Element | null)?.closest('.page-sheet');
	const svgEl = sheet?.querySelector('svg');
	if (!sheet || !svgEl) return null;
	const pageIdx = Array.from(canvas.querySelectorAll('.page-sheet')).indexOf(sheet);
	const { rect, scaleX, scaleY } = getSvgMetrics(svgEl);
	return findMeasureAt(
		snap().measureBoxes,
		pageIdx,
		(e.clientX - rect.left) * scaleX,
		(e.clientY - rect.top) * scaleY,
	);
}

/** 在頁面疊上矩形；只存在於畫面，輸出圖檔時不會包含。 */
function addPageOverlay(
	pageIdx: number,
	className: string,
	box: { x: number; y: number; width: number; height: number },
): void {
	const svgEl = canvas.querySelectorAll('.page-sheet')[pageIdx]?.querySelector('svg');
	if (!svgEl) return;
	const rectEl = document.createElementNS(SVG_NS, 'rect');
	rectEl.setAttribute('class', className);
	for (const key of ['x', 'y', 'width', 'height'] as const) rectEl.setAttribute(key, box[key].toFixed(1));
	svgEl.appendChild(rectEl);
}

function syncMeasureSelectionOverlay(st: WorkspaceSnapshot): void {
	canvas.querySelectorAll('.measure-selection').forEach((el) => el.remove());
	if (!st.measureSelection) return;
	for (const rect of measureSelectionRects(st.measureSelection, st.measureBoxes)) {
		addPageOverlay(rect.pageIdx, 'measure-selection', rect);
	}
}

let measureHintKey = '';
/** 游標在小節上方的範圍時，標示點選後會選取所有分部。 */
function syncMeasureHint(hit: MeasureHit | null): void {
	const multiPart = hit?.allParts && snap().measureBoxes.some((b) => b.partIdx !== hit.box.partIdx);
	const box = multiPart ? hit.box : null;
	const key = box ? `${box.pageIdx}:${box.lineIdx}:${box.firstNo}` : '';
	if (key === measureHintKey) return;
	measureHintKey = key;
	canvas.querySelectorAll('.measure-hint').forEach((el) => el.remove());
	canvas.title = box ? `點選：選取所有分部的第 ${box.firstNo} 小節` : '';
	if (!box) return;
	const y = topZoneTop(box);
	addPageOverlay(box.pageIdx, 'measure-hint', { x: box.x, y, width: box.width, height: box.barTop - y });
}

function activePart(): Part | null {
	const proj = getCurrentProject();
	if (!proj) return null;
	return proj.parts[activePartIndex()] ?? null;
}

function syncPartControls(part: Part | null): void {
	if (!part) {
		partSettingsEl.hidden = true;
		return;
	}
	partSettingsEl.hidden = false;
	notationSelect.value = part.notation ?? 'jianpu';
	clefControl.hidden = part.notation !== 'staff';
	clefSelect.value = part.clef ?? 'treble';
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
				const pIdx = activePartIndex();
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
	const st = snap();
	undoBtn.disabled = !st.canUndo;
	redoBtn.disabled = !st.canRedo;
	syncArticulationToolbarButtons(st);
}

function syncArticulationToolbarButtons(st: WorkspaceSnapshot): void {
	const pitchSel = st.selection?.kind === 'pitch' ? st.selection : null;
	artMarcatoBtn.disabled = !pitchSel;
	artFermataBtn.disabled = !pitchSel;
	const ev = pitchSel ? workspace.getSelectedEvent() : null;
	artMarcatoBtn.classList.toggle('is-active', Boolean(ev?.articulations.includes('marcato')));
	artFermataBtn.classList.toggle('is-active', Boolean(ev?.articulations.includes('fermata')));
}

function selectActivePartAndRefresh(nextPartIdx: number): void {
	workspace.setActivePart(nextPartIdx);
}

function updateStatusBarSummary(st = snap()): void {
	if (!st.project) return;
	const measureCount = st.project.global.measures.length;
	const pages = st.pagesSvg.length;
	const selMeasureLabel =
		st.selection &&
		'measureNo' in st.selection &&
		typeof st.selection.measureNo === 'number' &&
		st.selection.measureNo > 0
			? `｜第 ${st.selection.measureNo} 小節`
			: '';
	metaBadge.textContent = `${st.project.meta.title || '未命名'}｜${st.project.parts.length} 個分部`;
	const viewParts = partViewIndices(st.project, st.activePartIdx).map((idx) => st.project!.parts[idx]!);
	const viewLabel = st.viewMode === 'score' ? '總譜檢視' : `分部：${partViewName(viewParts) || '—'}`;
	statusInfo.textContent = `已開啟：${st.pathLabel}｜${viewLabel}${selMeasureLabel}｜共 ${measureCount} 小節｜${pages} 頁`;
}

/** 有音符放不下的行時，在狀態列顯示一個提示；點擊跳到第一處。 */
function renderCrowdedChip(st: WorkspaceSnapshot): void {
	const first = st.crowdedLines[0];
	if (!first) return;
	const rangeLabel = ({ firstMeasureNo, lastMeasureNo }: typeof first): string =>
		firstMeasureNo === lastMeasureNo ? `${firstMeasureNo}` : `${firstMeasureNo}–${lastMeasureNo}`;
	const isAdjusted = st.project !== null && hasAdjustedLines(st.project, widthScope(st));
	const isFixed = resolveLayout(st.project?.layout).lineBreakMode === 'fixed';
	const advice = isAdjusted
		? '以 Ctrl＋←→ 移動小節、在小節上按右鍵選「還原自動換行」、縮小字級或加大紙張'
		: isFixed
			? '減少每行小節數、縮小字級或加大紙張'
			: '縮小字級或加大紙張';
	const shown = st.crowdedLines.slice(0, 12).map(rangeLabel).join('、');
	const chip = document.createElement('button');
	chip.type = 'button';
	chip.className = 'beat-chip crowded-chip';
	chip.textContent = `⚠ ${st.crowdedLines.length} 行放不下，音符可能重疊`;
	chip.title = `第 ${shown}${st.crowdedLines.length > 12 ? '…' : ''} 小節太擠，可${advice} — 點擊跳到第一處`;
	chip.addEventListener('click', () => {
		canvas
			.querySelector(`.measure-group[data-measure-no="${first.firstMeasureNo}"]`)
			?.scrollIntoView({ behavior: 'smooth', block: 'center' });
	});
	beatIssuesEl.appendChild(chip);
}

function renderCanvasPages(st: WorkspaceSnapshot): void {
	if (!st.project) return;
	const hasRows = st.viewMode === 'score' || partViewIndices(st.project, st.activePartIdx).length > 1;
	canvas.replaceChildren();
	for (const svg of st.pagesSvg) {
		const wrapper = document.createElement('div');
		wrapper.className = 'page-sheet';
		wrapper.innerHTML = svg;
		canvas.appendChild(wrapper);
	}

	beatIssuesEl.replaceChildren();
	renderCrowdedChip(st);
	for (const { partIdx: chipPartIdx, partName, issue } of st.beatIssues.slice(0, 24)) {
		const chip = document.createElement('button');
		chip.type = 'button';
		chip.className = 'beat-chip';
		chip.textContent = hasRows
			? `⚠ ${partName} m.${issue.measureNo}（${issue.label}）`
			: `⚠ 第 ${issue.measureNo} 小節（${issue.label}）`;
		chip.title = `應為 ${issue.expectedBeats} 拍，目前 ${issue.actualBeats} 拍 — 點擊跳轉`;
		chip.addEventListener('click', () => {
			workspace.setSelection({
				kind: 'pitch',
				partIdx: chipPartIdx,
				measureNo: issue.measureNo,
				voiceIdx: 0,
				eventIdx: 0,
				pitchIdx: 0,
			});
			const group = hasRows
				? canvas.querySelector(
						`.score-part-row[data-part-idx="${chipPartIdx}"] [data-measure-no="${issue.measureNo}"]`,
					)
				: canvas.querySelector(`[data-measure-no="${issue.measureNo}"]`);
			group?.scrollIntoView({ behavior: 'smooth', block: 'center' });
		});
		beatIssuesEl.appendChild(chip);
	}
}

/** 建立分部清單的記譜方式選單；大譜表的兩個分部會一起切換。 */
function createNotationSelect(part: Part, partIdx: number): HTMLSelectElement {
	const select = document.createElement('select');
	select.className = 'part-notation-select';
	select.title = part.grandStaffId ? '大譜表兩行的記譜方式' : '此分部的記譜方式';
	select.setAttribute('aria-label', `${displayPartName(part, partIdx)}的記譜方式`);
	select.add(new Option('簡譜', 'jianpu'));
	select.add(new Option('五線譜', 'staff'));
	select.value = part.notation ?? 'jianpu';
	select.addEventListener('change', () => {
		const notation = select.value === 'staff' ? 'staff' : 'jianpu';
		runProjectEdit((proj) => setPartNotationCommand(proj, partIdx, { notation }));
	});
	return select;
}

/** 建立「與下一個分部組成大譜表」按鈕。 */
function createGroupButton(partIdx: number): HTMLButtonElement {
	const btn = document.createElement('button');
	btn.type = 'button';
	btn.className = 'part-row-btn part-group-btn';
	btn.textContent = '＋大譜表';
	btn.title = '與下一個分部組成大譜表';
	btn.disabled = !canGroupWithNext(getCurrentProject()!, partIdx);
	btn.addEventListener('click', () => {
		runProjectEdit((proj) => groupGrandStaffCommand(proj, partIdx));
	});
	return btn;
}

/** 建立分部清單中一組大譜表的外框，含整組的記譜方式選單與解散按鈕；兩個分部的列由呼叫端放入。 */
function createGrandStaffBox(part: Part, partIdx: number): HTMLElement {
	const box = document.createElement('div');
	box.className = 'part-grand-staff';
	const header = document.createElement('div');
	header.className = 'part-grand-staff-header';
	const ungroupBtn = document.createElement('button');
	ungroupBtn.type = 'button';
	ungroupBtn.className = 'part-row-btn part-ungroup-btn';
	ungroupBtn.textContent = '解散';
	ungroupBtn.title = '解散大譜表，兩個分部都保留';
	ungroupBtn.addEventListener('click', () => {
		runProjectEdit((proj) => ungroupGrandStaffCommand(proj, partIdx));
	});
	header.append('大譜表', createNotationSelect(part, partIdx), ungroupBtn);
	box.appendChild(header);
	return box;
}

/** 插入文字格的下拉選單，以及所選格的格名與預設文字。 */
function syncTextSlotUi(): void {
	const project = getCurrentProject();
	const slots = project ? textSlotsOf(project) : [];
	const previous = insertSlotSelect.value;
	insertSlotSelect.replaceChildren();
	slots.forEach((slot, i) => {
		const opt = document.createElement('option');
		opt.value = String(i + 1);
		opt.textContent = `${i + 1}. ${slot.name}`;
		insertSlotSelect.appendChild(opt);
	});
	const kept = Number(previous);
	if (Number.isInteger(kept) && kept >= 1 && kept <= TEXT_SLOT_COUNT) insertSlotSelect.value = previous;
	const picked = slots[Number(insertSlotSelect.value) - 1];
	insertSlotName.value = picked?.name ?? '';
	insertSlotText.value = picked?.text ?? '';
	insertSlotSelect.disabled = !project;
	insertSlotName.disabled = !project;
	insertSlotText.disabled = !project;
}

function syncPartManagerUi(): void {
	const currentProject = getCurrentProject();
	if (!currentProject) {
		partSelect.replaceChildren();
		partManagerList.replaceChildren();
		return;
	}
	const clampedPartIdx = activePartIndex();
	partSelect.replaceChildren();
	currentProject.parts.forEach((p, idx) => {
		const opt = document.createElement('option');
		opt.value = String(idx);
		const shownName = displayPartName(p, idx);
		opt.textContent = p.grandStaffId ? `${shownName}（大譜表）` : shownName;
		partSelect.appendChild(opt);
	});
	partSelect.value = String(clampedPartIdx);
	partSelect.disabled = currentProject.parts.length <= 1;

	const movePartOrder = (fromIdx: number, toIdx: number): void => {
		const movedId = getCurrentProject()?.parts[fromIdx]?.id;
		if (runProjectEdit((proj) => reorderPart(proj, fromIdx, toIdx))) {
			// 大譜表整組移動，落點可能與 toIdx 不同
			const movedIdx = getCurrentProject()?.parts.findIndex((p) => p.id === movedId) ?? toIdx;
			selectActivePartAndRefresh(movedIdx);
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
			// 允許留空；留空時譜面左側不印字，下拉選單改顯示「分部 N」
			const nextName = nameInput.value.trim();
			runProjectEdit((proj) => {
				const target = proj.parts[idx];
				if (!target || target.name === nextName) return false;
				target.name = nextName;
				return true;
			});
		});
		row.appendChild(nameInput);

		// 子名稱：總譜第二組譜表以後印在左側，可留空
		const subNameInput = document.createElement('input');
		subNameInput.type = 'text';
		subNameInput.className = 'part-sub-name-input';
		subNameInput.value = part.subName ?? '';
		subNameInput.placeholder = '子名稱';
		subNameInput.title = '分部子名稱（總譜第二組譜表以後印在左側，可留空）';
		subNameInput.addEventListener('change', () => {
			const nextSubName = subNameInput.value.trim();
			runProjectEdit((proj) => {
				const target = proj.parts[idx];
				if (!target || (target.subName ?? '') === nextSubName) return false;
				target.subName = nextSubName;
				return true;
			});
		});
		row.appendChild(subNameInput);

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

		// 每組歌詞各一個勾選框（詞1、詞2…），勾選時在總譜與分部檢視顯示該組
		for (let v = 1; v <= partLyricRowCount(part); v++) {
			const lyricLabel = document.createElement('label');
			lyricLabel.className = 'part-row-chk';
			lyricLabel.title = `是否在總譜與分部檢視顯示第 ${v} 組歌詞`;
			const lyricChk = document.createElement('input');
			lyricChk.type = 'checkbox';
			lyricChk.checked = isLyricRowVisible(part, v);
			lyricChk.addEventListener('change', () => {
				runProjectEdit((proj) => setLyricRowVisibleCommand(proj, idx, v, lyricChk.checked));
			});
			lyricLabel.append(lyricChk, `詞${v}`);
			row.appendChild(lyricLabel);
		}

		// 歌詞行數：+ 增加一組空行；− 只刪除最後一組且該組沒有歌詞的行
		const rowsLabel = document.createElement('span');
		rowsLabel.className = 'part-row-chk';
		rowsLabel.textContent = `歌詞行 ${partLyricRowCount(part)}`;
		const addRowBtn = document.createElement('button');
		addRowBtn.type = 'button';
		addRowBtn.className = 'part-row-btn';
		addRowBtn.textContent = '+';
		addRowBtn.title = '增加一組歌詞行';
		addRowBtn.addEventListener('click', () => {
			runProjectEdit((proj) => addLyricRowCommand(proj, idx));
		});
		const removeRowBtn = document.createElement('button');
		removeRowBtn.type = 'button';
		removeRowBtn.className = 'part-row-btn';
		removeRowBtn.textContent = '−';
		removeRowBtn.title = '刪除最後一組歌詞行（該組有歌詞時無法刪除）';
		removeRowBtn.addEventListener('click', () => {
			if (partLyricRowCount(currentProject!.parts[idx]!) === 0) {
				statusInfo.textContent = '沒有可刪除的歌詞行';
			} else if (!runProjectEdit((proj) => removeLyricRowCommand(proj, idx))) {
				statusInfo.textContent = '最後一組歌詞行仍有歌詞，無法刪除';
			}
		});
		row.append(rowsLabel, addRowBtn, removeRowBtn);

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
		delBtn.disabled = getCurrentProject()!.parts.length <= 1;
		delBtn.title = '刪除此分部';
		delBtn.addEventListener('click', () => {
			if (workspace.mutate((proj) => deletePart(proj, idx), { clearSelection: true })) {
				selectActivePartAndRefresh(idx);
			}
		});
		row.appendChild(delBtn);

		const viewIndices = partViewIndices(currentProject!, idx);
		if (viewIndices.length === 1) {
			row.append(createNotationSelect(part, idx), createGroupButton(idx));
			partManagerList.appendChild(row);
			return;
		}
		if (viewIndices[0] === idx) partManagerList.appendChild(createGrandStaffBox(part, idx));
		partManagerList.lastElementChild!.appendChild(row);
	});
}

function runProjectEdit(mutator: (proj: JianpuProject) => boolean): boolean {
	return workspace.mutate(mutator);
}

function applyHistoryStep(dir: 'undo' | 'redo'): void {
	if (dir === 'undo') workspace.undo();
	else workspace.redo();
}

function getStorage(): Storage | null {
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

function syncStyleControls(): void {
	const currentProject = getCurrentProject();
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
	const sizeOnly = isSizeOnlyCategory(key);
	for (const el of [styleFontSelect, styleColorInput, styleBoldChk, styleItalicChk]) el.disabled = sizeOnly;
}

function syncSingleTextSelect(): void {
	const prevIndex = singleTextSelect.selectedIndex;
	singleTextRefs = [];
	singleTextSelect.replaceChildren();
	const currentProject = getCurrentProject();
	const partIdx = activePartIndex();
	const part = activePart();
	if (currentProject && part) {
		part.measures.forEach((pm, mIdx) => {
			pm.texts.forEach((tx, idx) => {
				singleTextRefs.push({
					label: `m.${pm.no} 表情#${idx + 1}「${tx.text}」`,
					getSize: () => tx.size,
					setSize: (proj, sz) => {
						const target = proj.parts[partIdx]?.measures[mIdx]?.texts[idx];
						if (!target) return false;
						target.size = sz === null ? null : clampFinite(sz, 4, 72, 12);
						return true;
					},
				});
			});
			pm.dynamics.forEach((dy, idx) => {
				singleTextRefs.push({
					label: `m.${pm.no} 力度#${idx + 1}「${dy.text}」`,
					getSize: () => dy.size,
					setSize: (proj, sz) => {
						const target = proj.parts[partIdx]?.measures[mIdx]?.dynamics[idx];
						if (!target) return false;
						target.size = sz === null ? null : clampFinite(sz, 4, 72, 12);
						return true;
					},
				});
			});
		});
		(currentProject.texts ?? []).forEach((it, idx) => {
			if (it.part && it.part !== part.id) return;
			singleTextRefs.push({
				label: `插入文字#${idx + 1}「${it.text}」`,
				getSize: () => it.size,
				setSize: (proj, sz) => setAnchoredTextSizeCommand(proj, idx, sz),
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
	const currentProject = getCurrentProject();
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

/** 目前專案所在的儲存：電腦版為 `server.py`，平板版（無後台）為瀏覽器 IndexedDB。 */
let storeKind: 'server' | 'browser' = 'server';
const serverStore: ProjectStore = createServerProjectStore();
const browserStore: BrowserProjectStore = createBrowserProjectStore(createIndexedDbProjectDb());
/** 瀏覽器是否已授予持久化儲存（啟動時請求一次）。 */
let storagePersisted = false;
let persistRequested = false;
/** 最近一次寫入（專案或草稿）的專案 JSON，用來判斷草稿是否需要更新。 */
let lastWrittenJson = '';
const LAST_EXPORT_KEY = 'staff2jianpu.lastExportAt';
const DRAFT_INTERVAL_MS = 60_000;

function applyLoadedProject(project: JianpuProject, displayLabel: string, diskPath: string): void {
	pathInput.value = diskPath;
	playStartMeasureInput.max = String(Math.max(1, project.global.measures.length));
	workspace.loadProject(project, { pathLabel: displayLabel, diskPath });
	if (storeKind === 'browser') lastWrittenJson = JSON.stringify(project);
	syncTemplateSelect();
}

/** 依儲存種類顯示或隱藏專案控制項：伺服器版有路徑與重新整理，平板版有新增、重新命名與刪除。 */
function applyStoreControls(): void {
	const browser = storeKind === 'browser';
	pathInput.hidden = browser;
	openPathBtn.hidden = browser;
	reloadBtn.hidden = browser;
	newProjectBtn.hidden = !browser;
	renameProjectBtn.hidden = !browser;
	deleteProjectBtn.hidden = !browser;
}

/** 重建專案下拉選單並選取指定 key。 */
function fillProjectSelect(projects: ProjectListItem[], selected: string): void {
	projectSelect.replaceChildren();
	for (const item of projects) {
		const opt = document.createElement('option');
		opt.value = item.path;
		opt.textContent = storeKind === 'browser' ? item.title : `${item.title} (${item.path})`;
		projectSelect.appendChild(opt);
	}
	projectSelect.value = selected;
}

async function fillProjectSelectFrom(selected: string): Promise<void> {
	fillProjectSelect(await browserStore.list(), selected);
}

/** 平板版狀態列附加備份提醒（如需要）。 */
function withBackupReminder(message: string): string {
	const raw = getStorage()?.getItem(LAST_EXPORT_KEY);
	const reminder = backupReminderMessage({
		lastExportAt: raw ? Number(raw) : null,
		now: Date.now(),
		hasProjects: true,
		persisted: storagePersisted,
	});
	return reminder ? `${message} ${reminder}` : message;
}

async function openProject(path: string): Promise<void> {
	const token = ++loadSeq;
	statusInfo.textContent = `載入中：${path}…`;
	try {
		if (storeKind === 'browser') {
			await openBrowserProject(path, token);
			return;
		}
		const project = await serverStore.read(path);
		if (token !== loadSeq) return;
		applyLoadedProject(project, path, path);
	} catch (err) {
		if (token !== loadSeq) return;
		const msg = err instanceof Error ? err.message : String(err);
		statusInfo.textContent = msg.startsWith('開啟失敗') ? msg : `開啟失敗：${msg}`;
	}
}

/**
 * 開啟平板版專案；若草稿比已保存內容新，詢問是否復原。
 * 選擇不復原時草稿被捨棄；復原後草稿槽被清除，下一輪自動草稿會把復原的內容再寫回。
 */
async function openBrowserProject(key: string, token: number): Promise<void> {
	const saved = await browserStore.readWithMeta(key);
	const draft = await browserStore.readDraft(key);
	if (token !== loadSeq) return;
	const hasNewerDraft = draft !== undefined && draftIsNewer(draft.savedAt, saved.savedAt);
	const title = saved.project.meta.title?.trim() || '未命名專案';
	if (draft && hasNewerDraft) {
		const restore = window.confirm(
			'這個專案有較新的草稿，要復原草稿嗎？\n（按「取消」會捨棄草稿，改開已儲存的內容）',
		);
		if (token !== loadSeq) return;
		if (restore) {
			applyLoadedProject(draft.project, key, key);
			await browserStore.clearDraft(key);
			lastWrittenJson = '';
			statusInfo.textContent = withBackupReminder(`已復原草稿：${title}。請按「儲存專案」寫入專案。`);
			return;
		}
		await browserStore.clearDraft(key);
	}
	applyLoadedProject(saved.project, key, key);
	statusInfo.textContent = withBackupReminder(`已開啟：${title}`);
}

/** 每 60 秒把有變動的平板專案寫入草稿槽；不覆蓋已保存的專案。 */
async function autosaveDraft(): Promise<void> {
	if (storeKind !== 'browser') return;
	const st = snap();
	if (!st.project || !st.diskPath) return;
	const json = JSON.stringify(st.project);
	if (json === lastWrittenJson) return;
	try {
		await browserStore.writeDraft(st.diskPath, st.project);
		lastWrittenJson = json;
	} catch {
		// 草稿寫入失敗不打斷編輯，下一輪再試
	}
}

window.setInterval(() => {
	void autosaveDraft();
}, DRAFT_INTERVAL_MS);

/**
 * 統一管理確認型 `<dialog>` 的顯示、送出取值、取消／Esc 關閉與事件監聽器清理。
 *
 * @param dialog 目標 `<dialog>` 元素
 * @param form 對話框內表單元素
 * @param cancelBtn 取消按鈕
 * @param onConfirm 送出時擷取回傳值的回呼函式
 * @returns 確認回傳值，取消時回傳 `null`
 */
function runModalDialog<T>(
	dialog: HTMLDialogElement,
	form: HTMLFormElement,
	cancelBtn: HTMLButtonElement,
	onConfirm: () => T,
): Promise<T | null> {
	return new Promise((resolve) => {
		let settled = false;
		const cleanup = (): void => {
			form.removeEventListener('submit', onSubmit);
			cancelBtn.removeEventListener('click', onCancel);
			dialog.removeEventListener('cancel', onCancel);
		};
		const onSubmit = (e: SubmitEvent): void => {
			e.preventDefault();
			if (settled) return;
			settled = true;
			cleanup();
			dialog.close();
			resolve(onConfirm());
		};
		const onCancel = (): void => {
			if (settled) return;
			settled = true;
			cleanup();
			if (dialog.open) dialog.close();
			resolve(null);
		};
		form.addEventListener('submit', onSubmit);
		cancelBtn.addEventListener('click', onCancel);
		dialog.addEventListener('cancel', onCancel);
		dialog.showModal();
	});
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

	return runModalDialog(midiImportDialog, midiImportForm, midiCancelBtn, () => {
		const q = midiQuantizeSelect.value;
		const quantize: MidiQuantizeUnit = q === '8' || q === '8t' ? q : '16';
		const keyOverride = Number.parseInt(midiKeySelect.value, 10);
		return {
			quantize,
			keyOverride: Number.isFinite(keyOverride) ? keyOverride : preview.inferredKey,
		};
	});
}

const scoreImportHost: ScoreImportHost = {
	onStatus: (message) => {
		statusInfo.textContent = message;
	},
	promptMidiOptions: promptMidiImportDialog,
};

async function parseScoreFileToProject(file: File): Promise<ParsedScoreImport | null> {
	try {
		return await importScoreFile(file, scoreImportHost);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		statusInfo.textContent = msg;
		throw err;
	}
}

async function promptSkeletonDiffDialog(filename: string, report: SkeletonDiffReport): Promise<boolean> {
	skeletonDiffSummary.textContent = `待匯入分部「${filename}」與目前全曲小節骨架（${report.baseMeasureCount} 小節）共有 ${report.differences.length} 項結構差異：`;
	const lengthNote = mergeLengthNote(report);
	skeletonDiffLength.textContent = lengthNote ?? '';
	skeletonDiffLength.hidden = lengthNote === null;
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

	const confirmed = await runModalDialog(
		skeletonDiffDialog,
		skeletonDiffForm,
		skeletonDiffCancelBtn,
		() => true,
	);
	return confirmed === true;
}

async function importLocalScoreFile(file: File, label = `本機匯入（${file.name}）`): Promise<void> {
	const token = ++loadSeq;
	try {
		const parsed = await parseScoreFileToProject(file);
		if (!parsed || token !== loadSeq) return;
		applyLoadedProject(parsed.project, label, '');
		if (parsed.warning) {
			statusInfo.textContent = `${statusInfo.textContent}（${parsed.warning}）`;
		}
	} catch (err) {
		if (token !== loadSeq) return;
		const msg = err instanceof Error ? err.message : String(err);
		statusInfo.textContent = `匯入 ${file.name} 失敗：${msg}`;
	}
}

async function openSampleScore(sample: (typeof SAMPLE_SCORES)[number]): Promise<void> {
	const token = ++loadSeq;
	try {
		const file = await fetchSampleScore(sample.file);
		if (token !== loadSeq) return;
		await importLocalScoreFile(file, `範例（${sample.label}）`);
	} catch (err) {
		if (token !== loadSeq) return;
		const msg = err instanceof Error ? err.message : String(err);
		statusInfo.textContent = `開啟範例「${sample.label}」失敗：${msg}`;
	}
}

async function importFileAsNewPart(file: File): Promise<void> {
	const targetProj = getCurrentProject();
	if (!targetProj) {
		await importLocalScoreFile(file);
		return;
	}
	try {
		const parsed = await parseScoreFileToProject(file);
		if (!parsed || getCurrentProject() !== targetProj) return;
		const incoming = parsed.project;
		const { report, needsConfirm } = planNewPartImport(targetProj, incoming);
		if (needsConfirm) {
			const confirmed = await promptSkeletonDiffDialog(file.name, report);
			if (!confirmed || getCurrentProject() !== targetProj) {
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
			statusInfo.textContent = newPartMergedStatus({
				fileName: file.name,
				matches: report.matches,
				added: added.length,
				warning: parsed.warning,
			});
		}
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		statusInfo.textContent = `匯入新分部失敗（${file.name}）：${msg}`;
	}
}

function applyStaticModeState(): void {
	backendProjectControls.hidden = true;
	if (!getCurrentProject()) {
		workspace.stopPlayback();
		syncPartControls(null);
		metaBadge.textContent = '純靜態模式';
		statusInfo.textContent =
			'純靜態模式：請開啟或拖放 .enc / .pdf / .svg / .zip / .musicxml / .abc / .mid / .json 檔案';
		beatIssuesEl.replaceChildren();
		canvas.innerHTML =
			'<div class="empty-hint">目前為純前端靜態模式（無後台伺服器）。<br />請點擊上方「開啟樂譜／專案」或將 <code>.enc</code>、<code>.pdf</code>、<code>.svg</code>、<code>.zip</code>、<code>.musicxml</code>、<code>.mxl</code>、<code>.abc</code>、<code>.mid</code>、<code>.jianpu.json</code> 檔案拖放至此視窗；編輯後按「儲存專案」可下載 <code>.jianpu.json</code>。</div>';
	}
}

/**
 * 重新讀取專案清單並開啟目標專案。先試電腦版後台；無後台時改用平板版瀏覽器儲存。
 *
 * @param preferredKey 優先開啟的專案 key（如剛新增的專案）；未指定時沿用目前專案
 */
async function refreshProjectList(preferredKey?: string): Promise<void> {
	let projects: ProjectListItem[];
	try {
		projects = await serverStore.list();
		storeKind = 'server';
	} catch {
		try {
			projects = await browserStore.list();
			storeKind = 'browser';
		} catch {
			applyStaticModeState();
			return;
		}
	}

	backendProjectControls.hidden = false;
	applyStoreControls();
	if (storeKind === 'browser' && !persistRequested) {
		persistRequested = true;
		void requestPersistence(navigator.storage).then((ok) => {
			storagePersisted = ok;
		});
	}

	if (projects.length === 0) {
		projectSelect.replaceChildren();
		if (storeKind === 'browser') {
			statusInfo.textContent = withBackupReminder('尚無專案：請按「新增專案」或開啟樂譜。');
			if (!getCurrentProject()) {
				workspace.stopPlayback();
				syncPartControls(null);
				metaBadge.textContent = '平板模式';
				beatIssuesEl.replaceChildren();
				canvas.innerHTML =
					'<div class="empty-hint">尚無專案。<br />請按上方「新增專案」，或點擊「開啟樂譜／專案」匯入 <code>.json</code>、<code>.enc</code> 等檔案。</div>';
			}
			return;
		}
		workspace.stopPlayback();
		syncPartControls(null);
		metaBadge.textContent = '無可用專案檔';
		statusInfo.textContent = '未找到 .json 專案檔';
		beatIssuesEl.replaceChildren();
		canvas.innerHTML =
			'<div class="empty-hint">目前目錄下還沒有 <code>.jianpu.json</code> 專案檔。<br />可執行 <code>python 轉簡譜.py 樂譜.pdf --json</code> 產生後按「重新整理」，或直接點擊上方「開啟 .enc / .pdf / .json」／拖放 <code>.enc</code>、<code>.pdf</code>、<code>.json</code> 檔案至此視窗。</div>';
		return;
	}

	const wanted = preferredKey ?? snap().diskPath;
	const target = projects.some((p) => p.path === wanted) ? wanted : projects[0]!.path;
	fillProjectSelect(projects, target);
	await openProject(target);
}

function parseFiniteInput(el: HTMLInputElement, fallback: number): number {
	return parseFiniteNumber(el.value) ?? fallback;
}

function commitLayoutChange(): void {
	if (!getCurrentProject()) return;
	workspace.mutate(
		(proj) => {
			const prev = resolveLayout(proj.layout);
			const mode = lineBreakModeSelect.value;
			const st = snap();
			const scope = st.viewMode === 'score' ? 'score' : { partIdx: st.activePartIdx };
			const next = resolveLayout({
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
			clearLineStartsOnModeChange(proj, scope, prev.lineBreakMode, next.lineBreakMode);
			replaceLayout(proj, next);
			const clearSel = next.measureNoPosition === 'none' && snap().selection?.kind === 'measureNo';
			if (clearSel) workspace.setSelection(null);
			return true;
		},
		{ recordHistory: false },
	);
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

async function saveCurrentProject(): Promise<void> {
	const st = snap();
	const currentProject = st.project;
	if (!currentProject) {
		statusInfo.textContent = '目前沒有可儲存的專案檔';
		return;
	}
	if (storeKind === 'browser') {
		await saveBrowserProject(currentProject, st.diskPath);
		return;
	}
	const payload = serializeProjectJson(currentProject);
	if (st.diskPath) {
		try {
			await serverStore.write(st.diskPath, currentProject);
			statusInfo.textContent = `已寫回專案檔：${st.diskPath}`;
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			statusInfo.textContent = msg.startsWith('儲存失敗') ? msg : `儲存失敗：${msg}`;
		}
		return;
	}

	const fname = projectJsonFilename(currentProject);
	triggerBlobDownload(new Blob([payload], { type: 'application/json;charset=utf-8' }), fname);
	statusInfo.textContent = `已下載專案檔：${fname}`;
}

/** 平板版儲存：已有識別碼則覆寫；尚未儲存過的專案則新建一筆。 */
async function saveBrowserProject(project: JianpuProject, key: string): Promise<void> {
	try {
		let savedKey = key;
		if (key) {
			await browserStore.write(key, project);
		} else {
			savedKey = await browserStore.create(project);
			workspace.setDiskPath(savedKey);
		}
		lastWrittenJson = JSON.stringify(project);
		await fillProjectSelectFrom(savedKey);
		statusInfo.textContent = withBackupReminder(`已儲存專案：${project.meta.title?.trim() || '未命名專案'}`);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		statusInfo.textContent = msg.startsWith('儲存失敗') ? msg : `儲存失敗：${msg}`;
	}
}

/** 平板版：新增空白專案並開啟。 */
async function createBrowserProjectFromPrompt(): Promise<void> {
	const title = window.prompt('新專案名稱', '未命名專案');
	if (title === null) return;
	try {
		const key = await browserStore.create(createBlankProject(title));
		await refreshProjectList(key);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		statusInfo.textContent = `新增專案失敗：${msg}`;
	}
}

/** 平板版：重新命名目前專案（同步更新譜面中的標題與已儲存內容）。 */
async function renameBrowserProject(): Promise<void> {
	const st = snap();
	const key = st.diskPath;
	if (!key || !st.project) {
		statusInfo.textContent = '請先開啟要重新命名的專案';
		return;
	}
	const next = window.prompt('新的專案名稱', st.project.meta.title)?.trim();
	if (!next) return;
	workspace.mutate(
		(proj) => {
			proj.meta.title = next;
			return true;
		},
		{ recordHistory: false },
	);
	const project = getCurrentProject();
	if (!project) return;
	try {
		await browserStore.write(key, project);
		lastWrittenJson = JSON.stringify(project);
		await fillProjectSelectFrom(key);
		statusInfo.textContent = withBackupReminder(`已重新命名為：${next}`);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		statusInfo.textContent = `重新命名失敗：${msg}`;
	}
}

/** 平板版：刪除下拉選單中選取的專案；若刪的是目前專案，改開下一個。 */
async function deleteBrowserProject(): Promise<void> {
	const key = projectSelect.value;
	if (!key) return;
	const label = projectSelect.selectedOptions[0]?.textContent ?? key;
	if (!window.confirm(`確定要刪除「${label}」？刪除後無法復原。`)) return;
	try {
		await browserStore.remove(key);
		if (snap().diskPath === key) workspace.setDiskPath('');
		await refreshProjectList(snap().diskPath || undefined);
		statusInfo.textContent = `已刪除：${label}`;
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		statusInfo.textContent = `刪除失敗：${msg}`;
	}
}

function syncExportOptionVisibility(): void {
	const fmt = exportFormatSelect.value as ExportFormat;
	exportDpiRow.hidden = fmt !== 'png' && fmt !== 'jpg';
	exportSvgOutlineRow.hidden = fmt !== 'svg';
	exportEmbedProjectRow.hidden = fmt !== 'pdf' && fmt !== 'svg';
}

async function exportCurrentScore(): Promise<void> {
	const currentProject = getCurrentProject();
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

	exportDownloadBtn.disabled = true;
	exportDownloadBtn.textContent = '產出中…';
	exportStatusEl.textContent = `正在產出 ${fmt.toUpperCase()}…`;
	statusInfo.textContent = `正在產出 ${fmt.toUpperCase()}…`;
	try {
		const { blob, filename } = await exportGraphicBundle(currentProject, activePartIndex(), {
			format: fmt,
			dpi,
			svgOutline,
			scope,
			embedProject,
		});
		triggerBlobDownload(blob, filename);
		exportStatusEl.textContent = `已下載：${filename}`;
		statusInfo.textContent = `已輸出下載：${filename}`;
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		const errMsg = msg === '目前沒有可輸出的分部頁面' ? msg : `輸出失敗：${msg}`;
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
	workspace.cancelInlineEdit();
	workspace.setSelection(null);
	workspace.setViewMode(viewModeSelect.value === 'score' ? 'score' : 'part');
});

partSelect.addEventListener('change', () => {
	workspace.cancelInlineEdit();
	workspace.setSelection(null);
	workspace.setActivePart(Number(partSelect.value) || 0);
});

managePartsBtn.addEventListener('click', () => {
	stylePanel.hidden = false;
	setPageOpen('parts', true);
	partsManagerSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

addBlankPartBtn.addEventListener('click', () => {
	const currentProject = getCurrentProject();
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

notationSelect.addEventListener('change', () => {
	const pIdx = activePartIndex();
	const notation = notationSelect.value === 'staff' ? 'staff' : 'jianpu';
	workspace.setSelection(null);
	runProjectEdit((proj) => setPartNotationCommand(proj, pIdx, { notation }));
});

clefSelect.addEventListener('change', () => {
	const pIdx = activePartIndex();
	const clef = clefSelect.value as Clef | 'auto';
	runProjectEdit((proj) => setPartNotationCommand(proj, pIdx, { clef }));
	// 選「自動」後顯示實際判斷的譜號
	syncPartControls(activePart());
});

octaveBaseSelect.addEventListener('change', () => {
	const pIdx = activePartIndex();
	const nextBase = octaveBaseSelect.value;
	runProjectEdit((proj) => {
		const part = proj.parts[pIdx];
		if (!part || part.octaveBase === nextBase) return false;
		part.octaveBase = nextBase;
		return true;
	});
});

octaveShiftSelect.addEventListener('change', () => {
	const pIdx = activePartIndex();
	const nextShift = Number(octaveShiftSelect.value) || 0;
	runProjectEdit((proj) => {
		const part = proj.parts[pIdx];
		if (!part || part.octaveShift === nextShift) return false;
		part.octaveShift = nextShift;
		return true;
	});
});

applyKeyBtn.addEventListener('click', () => {
	const currentProject = getCurrentProject();
	if (!currentProject) return;
	const pIdx = activePartIndex();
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

const keyPicker = document.getElementById('key-picker') as HTMLElement;
let keyPickerTarget: { partIdx: number; measureNo: number } | null = null;
KEY_PICKER_CHOICES.forEach((c) => {
	const btn = document.createElement('button');
	btn.type = 'button';
	btn.className = 'ctx-mini';
	btn.textContent = c.label;
	btn.dataset['key'] = String(c.key);
	keyPicker.appendChild(btn);
});

function hideKeyPicker(): void {
	keyPicker.hidden = true;
	keyPickerTarget = null;
}

keyPicker.addEventListener('click', (e) => {
	const key = Number((e.target as Element | null)?.closest('button')?.dataset['key']);
	const target = keyPickerTarget;
	hideKeyPicker();
	if (!target || !Number.isInteger(key)) return;
	runProjectEdit((proj) => setKeyLabelCommand(proj, target.partIdx, target.measureNo, key));
});

// 點選 1= 標籤打開調性清單；拖動（移動超過少量距離）時不打開
let keyPressX = 0;
let keyPressY = 0;
canvas.addEventListener('pointerdown', (e) => {
	keyPressX = e.clientX;
	keyPressY = e.clientY;
});
canvas.addEventListener('click', (e) => {
	const el = (e.target as Element | null)?.closest('.selectable[data-select-type="key"]');
	if (!el || Math.hypot(e.clientX - keyPressX, e.clientY - keyPressY) > 4) return;
	const hit = decodeSelectionFromElement(el, activePartIndex());
	if (hit?.kind !== 'key') return;
	keyPickerTarget = { partIdx: hit.partIdx, measureNo: hit.measureNo };
	// 標示目前生效的調（該段的 1=）
	const project = getCurrentProject();
	const part = project?.parts[hit.partIdx];
	const globalKey = project?.global.measures.find((gm) => gm.no === hit.measureNo)?.key ?? 0;
	const current = part ? resolveJianpuKey(part, hit.measureNo, globalKey) : null;
	keyPicker.querySelectorAll('button').forEach((btn) => {
		btn.classList.toggle('is-selected', Number(btn.dataset['key']) === current);
	});
	keyPicker.style.left = `${e.clientX}px`;
	keyPicker.style.top = `${e.clientY}px`;
	keyPicker.hidden = false;
});
document.addEventListener('pointerdown', (e) => {
	if (!keyPicker.hidden && !keyPicker.contains(e.target as Node)) hideKeyPicker();
});

reloadBtn.addEventListener('click', () => {
	void refreshProjectList();
});

for (const { label, file } of SAMPLE_SCORES) {
	sampleSelect.add(new Option(label, file));
}

sampleSelect.addEventListener('change', () => {
	const sample = SAMPLE_SCORES.find(({ file }) => file === sampleSelect.value);
	// 選單恢復顯示「範例」並交還焦點，才能重選同一份並使用鍵盤快速鍵
	sampleSelect.value = '';
	sampleSelect.blur();
	if (sample) void openSampleScore(sample);
});

importEncBtn.addEventListener('click', () => {
	encFileInput.value = '';
	encFileInput.click();
});

saveProjectBtn.addEventListener('click', () => {
	void saveCurrentProject();
});

exportJsonBtn.addEventListener('click', () => {
	const project = getCurrentProject();
	if (!project) {
		statusInfo.textContent = '目前沒有可匯出的專案';
		return;
	}
	const fname = projectJsonFilename(project);
	triggerBlobDownload(
		new Blob([serializeProjectJson(project)], { type: 'application/json;charset=utf-8' }),
		fname,
	);
	getStorage()?.setItem(LAST_EXPORT_KEY, String(Date.now()));
	statusInfo.textContent = `已匯出專案檔：${fname}`;
});

newProjectBtn.addEventListener('click', () => {
	void createBrowserProjectFromPrompt();
});

renameProjectBtn.addEventListener('click', () => {
	void renameBrowserProject();
});

deleteProjectBtn.addEventListener('click', () => {
	void deleteBrowserProject();
});

togglePanelBtn.addEventListener('click', () => {
	stylePanel.hidden = !stylePanel.hidden;
});

const TOOLBAR_COLLAPSED_KEY = 'staff2jianpu.toolbarCollapsed';

/** 收起或展開頂部工具列，並記住選擇（小螢幕可收起以留出譜面空間）。 */
function setToolbarCollapsed(collapsed: boolean): void {
	toolbarEl.classList.toggle('is-collapsed', collapsed);
	toggleToolbarBtn.textContent = collapsed ? '展開工具列' : '收起工具列';
	toggleToolbarBtn.setAttribute('aria-expanded', String(!collapsed));
	getStorage()?.setItem(TOOLBAR_COLLAPSED_KEY, collapsed ? '1' : '0');
}

toggleToolbarBtn.addEventListener('click', () => {
	setToolbarCollapsed(!toolbarEl.classList.contains('is-collapsed'));
});

setToolbarCollapsed(getStorage()?.getItem(TOOLBAR_COLLAPSED_KEY) === '1');

const panelPages = stylePanel.querySelector<HTMLElement>('.panel-pages');

/** 展開或收合樣式面板的指定頁面，並同步左側頁籤與右側容器顯示狀態。 */
const setPageOpen = (name: string, open: boolean): void => {
	const page = stylePanel.querySelector<HTMLElement>(`[data-page="${name}"]`);
	const tab = stylePanel.querySelector<HTMLButtonElement>(`[data-page-tab="${name}"]`);
	if (!page || !tab) return;
	page.hidden = !open;
	tab.classList.toggle('is-active', open);
	tab.setAttribute('aria-pressed', String(open));
	const hasOpenPage = Array.from(stylePanel.querySelectorAll<HTMLElement>('[data-page]')).some(
		(p) => !p.hidden,
	);
	if (panelPages) panelPages.hidden = !hasOpenPage;
	stylePanel.classList.toggle('is-rail-only', !hasOpenPage);
};

stylePanel.querySelectorAll<HTMLButtonElement>('[data-page-tab]').forEach((tab) => {
	tab.addEventListener('click', () => {
		const name = tab.dataset['pageTab'] ?? '';
		const page = stylePanel.querySelector<HTMLElement>(`[data-page="${name}"]`);
		setPageOpen(name, Boolean(page?.hidden));
	});
});

document.getElementById('panel-collapse-btn')?.addEventListener('click', () => {
	stylePanel.querySelectorAll<HTMLElement>('[data-page]').forEach((page) => {
		const name = page.dataset['page'] ?? '';
		if (name) setPageOpen(name, false);
	});
});

styleCategorySelect.addEventListener('change', () => {
	syncStyleControls();
});

const applySelectedStyle = (patch: Partial<ElementStyle>): void => {
	if (!getCurrentProject()) return;
	const key = (styleCategorySelect.value || 'note') as StyleCategoryKey;
	workspace.mutate(
		(proj) => {
			setCategoryStyle(proj, key, patch);
			return true;
		},
		{ recordHistory: false },
	);
};

styleSizeRange.addEventListener('input', () => {
	const parsed = parseFiniteNumber(styleSizeRange.value);
	if (parsed !== null) applySelectedStyle({ size: parsed });
});
styleSizeNum.addEventListener('change', () => {
	const parsed = parseFiniteNumber(styleSizeNum.value);
	if (parsed === null) {
		syncStyleControls();
		return;
	}
	applySelectedStyle({ size: parsed });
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
	syncSingleTextSizeInput(singleTextRefs[Number(singleTextSelect.value)]);
});

applySingleSizeBtn.addEventListener('click', () => {
	const refIdx = Number(singleTextSelect.value);
	const ref = singleTextRefs[refIdx];
	const rawVal = parseFiniteNumber(singleTextSizeInput.value);
	if (!ref || rawVal === null) {
		if (ref) syncSingleTextSizeInput(ref);
		return;
	}
	runProjectEdit((proj) => ref.setSize(proj, rawVal));
	syncSingleTextSizeInput(singleTextRefs[refIdx]);
});

clearSingleSizeBtn.addEventListener('click', () => {
	const ref = singleTextRefs[Number(singleTextSelect.value)];
	if (!ref) return;
	runProjectEdit((proj) => ref.setSize(proj, null));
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

async function exportExchangeFormat(fmt: ExchangeFormat): Promise<void> {
	const currentProject = getCurrentProject();
	if (!currentProject) {
		statusInfo.textContent = '目前沒有可匯出的樂譜專案';
		return;
	}
	try {
		const { blob, filename, formatLabel } = await exportExchangeScore(currentProject, fmt, {
			abcJianpuDirective: exportAbcJianpuChk.checked,
		});
		triggerBlobDownload(blob, filename);
		statusInfo.textContent = `已匯出 ${formatLabel}：${filename}`;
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
	const currentProject = getCurrentProject();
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
	if (!getCurrentProject() || !templateSelect.value) return;
	const tpl = listStyleTemplates(getStorage()).find((t) => t.name === templateSelect.value);
	if (!tpl) return;
	workspace.mutate(
		(proj) => {
			applyStyleTemplate(proj, tpl);
			return true;
		},
		{ recordHistory: false, statusMessage: `已套用樣式範本：${tpl.name}` },
	);
});

deleteTemplateBtn.addEventListener('click', () => {
	if (!templateSelect.value) return;
	const removed = templateSelect.value;
	deleteStyleTemplateFromStorage(getStorage(), removed);
	syncTemplateSelect();
	statusInfo.textContent = `已刪除樣式範本：${removed}`;
});

function positionInlineBox(rect: DOMRect | null): void {
	const left = rect ? Math.max(8, Math.min(window.innerWidth - 250, rect.left)) : 120;
	const top = rect ? Math.max(48, Math.min(window.innerHeight - 44, rect.bottom + 4)) : 120;
	inlineEditBox.style.left = `${left}px`;
	inlineEditBox.style.top = `${top}px`;
	inlineEditBox.hidden = false;
	inlineEditInput.focus();
	inlineEditInput.select();
}

function syncInlineEditDom(st: WorkspaceSnapshot): void {
	const edit = st.inlineEdit;
	if (!edit) {
		inlineEditBox.hidden = true;
		return;
	}
	inlineEditLabel.textContent = edit.label;
	inlineEditInput.value = edit.value;
	inlineEditAlign.hidden = edit.kind !== 'lyric';
	if (edit.kind === 'lyric') {
		for (const btn of inlineEditAlign.querySelectorAll<HTMLButtonElement>('button[data-lyric-placement]')) {
			const spec = btn.dataset.lyricPlacement ?? '';
			const active =
				spec === 'auto'
					? false
					: spec.startsWith('align:')
						? edit.placement.align === spec.slice('align:'.length)
						: edit.placement.takesWidth === (spec === 'takesWidth:true');
			btn.classList.toggle('is-active', active);
		}
	}
	const targetSel: EditorSelection =
		edit.kind === 'lyric' ? { ...edit.sel, kind: 'pitch', pitchIdx: 0 } : edit.sel;
	const selector = selectionToDomSelectors(targetSel)[0];
	const anchorEl = selector
		? (Array.from(canvas.querySelectorAll(selector)).find(
				(el) => resolvePartIndex(el, st.activePartIdx) === edit.sel.partIdx,
			) ?? null)
		: null;
	positionInlineBox(anchorEl?.getBoundingClientRect() ?? null);
	// 歌詞不選取文字，游標放在第一個字
	if (edit.kind === 'lyric') inlineEditInput.setSelectionRange(0, 0);
}

/** 沒有選取時側欄顯示的停用按鈕：與選單項目的動作相同，只是固定停用（票 11）。 */
const IDLE_SIDE_MENU_ITEMS: ContextMenuItem[] = [
	{
		id: 'deleteSelection',
		label: '刪除選取元素 (Delete)',
		enabled: false,
		action: { type: 'deleteSelection' },
	},
	{ id: 'openLyric', label: '編輯歌詞 (L)', enabled: false, action: { type: 'openLyric' } },
];

function createContextMenuButton({ id, label, title, enabled }: ContextMenuItem): HTMLButtonElement {
	const btn = document.createElement('button');
	btn.type = 'button';
	btn.dataset['ctxItem'] = id;
	btn.textContent = label;
	btn.disabled = !enabled;
	if (title) btn.title = title;
	return btn;
}

/** 項目旁的數字輸入框；送出時讀取其值（見 `contextMenu` 的點擊處理）。 */
function createCountInput(id: string, { defaultValue, min, max }: CountInput): HTMLInputElement {
	const input = document.createElement('input');
	input.type = 'number';
	input.className = 'ctx-count';
	input.dataset['ctxCount'] = id;
	input.value = String(defaultValue);
	input.min = String(min);
	input.max = String(max);
	input.title = '數量';
	return input;
}

function createContextMenuEntry(entry: ContextMenuEntry): HTMLElement {
	if (entry.kind === 'separator') {
		const line = document.createElement('hr');
		line.className = 'ctx-sep';
		return line;
	}
	if (entry.kind === 'item') return createContextMenuButton(entry.item);
	const row = document.createElement('div');
	row.className = 'ctx-row';
	if (entry.title) row.title = entry.title;
	if (entry.label) {
		const label = document.createElement('span');
		label.className = 'ctx-row-label';
		label.textContent = entry.label;
		row.append(label);
	}
	for (const item of entry.items) {
		const btn = createContextMenuButton(item);
		btn.className = 'ctx-mini';
		row.append(btn);
		if (item.countInput) row.append(createCountInput(item.id, item.countInput));
	}
	return row;
}

function syncContextMenuDom(st: WorkspaceSnapshot): void {
	const menu = st.contextMenu;
	if (!menu) {
		contextMenu.hidden = true;
		floatingMenuRequested = false;
		return;
	}
	// 側欄展開時，選單內容改由側欄顯示；只有右鍵開啟的才顯示浮動選單
	if (sideMenuOpen && !floatingMenuRequested) {
		contextMenu.hidden = true;
		return;
	}
	ctxMeasureTitle.textContent = menu.title;
	ctxEntries.replaceChildren(...menu.entries.map(createContextMenuEntry));

	contextMenu.hidden = false;
	const menuW = contextMenu.offsetWidth || 256;
	const menuH = contextMenu.offsetHeight || 420;
	contextMenu.style.left = `${Math.max(4, Math.min(window.innerWidth - menuW - 8, contextClientX))}px`;
	contextMenu.style.top = `${Math.max(4, Math.min(window.innerHeight - menuH - 8, contextClientY))}px`;
}

function updatePlaybackButtons(state: WorkspaceSnapshot['playbackState']): void {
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

function syncPlaybackDom(st: WorkspaceSnapshot): void {
	updatePlaybackButtons(st.playbackState);
	for (const el of activePlayingJianpuEls) el.classList.remove('is-playing');
	activePlayingJianpuEls = [];

	for (const selector of st.playingJianpuSelectors) {
		canvas.querySelectorAll(selector).forEach((el) => {
			el.classList.add('is-playing');
			activePlayingJianpuEls.push(el);
		});
	}
	if (!st.autoScrollKey) {
		lastAutoScrollKey = '';
	} else if (st.autoScrollKey !== lastAutoScrollKey) {
		lastAutoScrollKey = st.autoScrollKey;
		activePlayingJianpuEls[0]?.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
	}
}

workspace.subscribe((st, changed) => {
	if (changed.has('project')) {
		viewModeSelect.value = st.viewMode;
		syncPartManagerUi();
		syncTextSlotUi();
		syncPartControls(activePart());
		syncStyleControls();
		syncLayoutControls();
		syncSingleTextSelect();
		syncUndoRedoButtons();
	}
	if (changed.has('pages') && st.project) {
		viewModeSelect.value = st.viewMode;
		partSelect.value = String(st.activePartIdx);
		renderCanvasPages(st);
		syncUndoRedoButtons();
	}
	if (changed.has('pages')) measureHintKey = '';
	if ((changed.has('pages') || changed.has('selection')) && st.project) syncMeasureSelectionOverlay(st);
	if (changed.has('selection') && st.project) {
		if (!changed.has('pages')) {
			syncSelectionHighlight(canvas, st.selection, st.activePartIdx);
		}
		if (st.playbackState === 'stopped') {
			playStartMeasureInput.value = String(st.playStartMeasureNo);
		}
		syncArticulationToolbarButtons(st);
		updateStatusBarSummary(st);
	}
	if (changed.has('activePart') && st.project) {
		syncPartManagerUi();
		syncTextSlotUi();
		syncPartControls(activePart());
		updateStatusBarSummary(st);
	}
	if (changed.has('dragPreview')) {
		for (const el of activeDragEls) el.removeAttribute('transform');
		activeDragEls = [];
		if (st.dragPreview) {
			const tx = `translate(${st.dragPreview.dxSvg.toFixed(1)}, ${st.dragPreview.dySvg.toFixed(1)})`;
			activeDragEls = Array.from(canvas.querySelectorAll(st.dragPreview.selector));
			for (const el of activeDragEls) el.setAttribute('transform', tx);
		}
	}
	if (changed.has('inlineEdit')) {
		syncInlineEditDom(st);
	}
	if (changed.has('contextMenu')) {
		syncContextMenuDom(st);
	}
	if (sideMenuOpen && (changed.has('contextMenu') || changed.has('selection') || changed.has('project'))) {
		syncSideMenu(st);
	}
	if (changed.has('playback')) {
		syncPlaybackDom(st);
	}
	if (changed.has('status')) {
		insertTextBtn.classList.toggle('is-active', st.insertTextMode);
		insertModeBtn.classList.toggle('is-active', st.insertMode);
		if (st.statusMessage) statusInfo.textContent = st.statusMessage;
	}
});

insertSlotSelect.addEventListener('change', () => syncTextSlotUi());
insertSlotName.addEventListener('change', () => {
	const slot = Number(insertSlotSelect.value);
	runProjectEdit((proj) => setTextSlotCommand(proj, slot, { name: insertSlotName.value }));
});
insertSlotText.addEventListener('change', () => {
	const slot = Number(insertSlotSelect.value);
	runProjectEdit((proj) => setTextSlotCommand(proj, slot, { text: insertSlotText.value.trim() }));
});

insertModeBtn.addEventListener('click', () => {
	workspace.toggleInsertMode();
});

insertTextBtn.addEventListener('click', () => {
	workspace.toggleInsertTextMode();
});

artMarcatoBtn.addEventListener('click', () => {
	workspace.executeContextAction({ type: 'art', attr: 'marcato' });
});

artFermataBtn.addEventListener('click', () => {
	workspace.executeContextAction({ type: 'art', attr: 'fermata' });
});

// 對齊按鈕：阻止按下時搶走輸入框焦點，避免結束編輯
inlineEditAlign.addEventListener('mousedown', (e) => e.preventDefault());
inlineEditAlign.addEventListener('click', (e) => {
	const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-lyric-placement]');
	if (!btn) return;
	const spec = btn.dataset.lyricPlacement ?? '';
	if (spec === 'auto') workspace.setInlineLyricPlacement('auto');
	else if (spec.startsWith('align:')) {
		workspace.setInlineLyricPlacement({ align: spec.slice('align:'.length) as 'left' | 'center' | 'right' });
	} else workspace.setInlineLyricPlacement({ takesWidth: spec === 'takesWidth:true' });
});

inlineEditInput.addEventListener('keydown', (e) => {
	const { inlineEdit } = snap();
	if (!inlineEdit || e.isComposing) return;
	if (e.key === 'Escape') {
		e.preventDefault();
		workspace.cancelInlineEdit();
		return;
	}
	if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && inlineEdit.kind === 'lyric') {
		e.preventDefault();
		workspace.commitInlineEdit(inlineEditInput.value, e.key === 'ArrowDown' ? 'verseDown' : 'verseUp');
		return;
	}
	if (e.key === 'Enter' && e.shiftKey) {
		e.preventDefault();
		workspace.commitInlineEdit(inlineEditInput.value, 'nextVerse');
		return;
	}
	if (e.key === 'Enter') {
		e.preventDefault();
		workspace.commitInlineEdit(inlineEditInput.value, 'close');
		return;
	}
	// 歌詞中鍵入 /：游標前的文字存入目前音符並跳到下一個音符，游標後的文字帶到下一個音符
	if (inlineEdit.kind === 'lyric' && e.key === '/') {
		e.preventDefault();
		const cursor = inlineEditInput.selectionStart ?? inlineEditInput.value.length;
		const head = inlineEditInput.value.slice(0, cursor);
		const tail = inlineEditInput.value.slice(cursor);
		workspace.commitInlineEdit(`${head}/${tail}`, 'stepNext');
		return;
	}
	// 空白與方向鍵跳到前後音符只適用於歌詞，其他文字照常輸入
	if (inlineEdit.kind !== 'lyric' && e.key !== 'Tab') return;
	const caretAtStart = inlineEditInput.selectionStart === 0 && inlineEditInput.selectionEnd === 0;
	const caretAtEnd =
		inlineEditInput.selectionStart === inlineEditInput.value.length &&
		inlineEditInput.selectionEnd === inlineEditInput.value.length;
	const step: InlineStepMode | null =
		e.key === ' ' || e.key === 'Tab' || (e.key === 'ArrowRight' && caretAtEnd)
			? e.key === 'Tab' && e.shiftKey
				? 'stepPrev'
				: 'stepNext'
			: (e.key === 'Tab' && e.shiftKey) || (e.key === 'ArrowLeft' && caretAtStart)
				? 'stepPrev'
				: null;
	if (step) {
		e.preventDefault();
		workspace.commitInlineEdit(inlineEditInput.value, step);
	}
});

// Shift＋點選用來延伸選取，不讓瀏覽器把譜上的文字反白
canvas.addEventListener('mousedown', (e) => {
	if (!e.shiftKey) return;
	e.preventDefault();
	// 取消預設行為後輸入框不會自動失焦，快速鍵會沒有作用
	if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
});

/** 目前按在畫面上的觸控指標位置，用於判斷單指拖曳或雙指捏合。 */
const touchPointers = new Map<number, { x: number; y: number }>();
/** 雙指捏合開始時的兩指距離與倍率；沒有捏合時為 null。 */
let pinchStart: { dist: number; zoom: number } | null = null;
/** 單指拖曳進行中（觸控）；拖曳期間阻止瀏覽器捲動。 */
let touchDragging = false;

function touchGeometry(): { dist: number; x: number; y: number } {
	const [a, b] = [...touchPointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
	return { dist: Math.hypot(b.x - a.x, b.y - a.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** 第二根手指按下：取消進行中的拖曳與長按，開始雙指捏合。 */
function startPinch(): void {
	workspace.cancelDrag();
	longPress.cancel();
	touchDragging = false;
	pinchStart = { dist: touchGeometry().dist, zoom: zoomControl.getZoom() };
}

/** 觸控指標離開：捏合結束時忽略接著補送的 click，避免誤選。 */
function releaseTouchPointer(id: number): void {
	if (!touchPointers.delete(id)) return;
	if (pinchStart && touchPointers.size < 2) {
		pinchStart = null;
		longPressClickGuardUntil = performance.now() + LONG_PRESS_CLICK_GUARD_MS;
	}
	if (touchPointers.size === 0) touchDragging = false;
}

canvas.addEventListener('pointerdown', (e) => {
	lastPointerType = e.pointerType;
	if (e.pointerType === 'touch') {
		touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (touchPointers.size === 2) {
			startPinch();
			return;
		}
		if (touchPointers.size > 2) return;
	}
	const st = snap();
	if (e.button !== 0 || !st.project || st.insertTextMode) return;
	const target = e.target as Element | null;
	const selectableEl = target?.closest('.selectable');
	if (!selectableEl) return;
	const hit = decodeSelectionFromElement(selectableEl, st.activePartIdx);
	const svgEl = selectableEl instanceof SVGElement ? selectableEl.ownerSVGElement : null;
	if (!hit || !svgEl) return;
	// 觸控長按開啟選單；移動超過容忍值即取消，讓位給拖曳與捲動
	// 只有第一根手指觸發長按，避免第二指按下重設計時
	if (e.pointerType === 'touch' && e.isPrimary) {
		longPressFired = false;
		longPress.start(e.clientX, e.clientY, () => openLongPressMenu(e));
	}
	// 觸控只有在元素已選取時才拖曳，否則讓瀏覽器捲動譜面（先點選、再拖曳）
	const isSelected = st.measureSelection === null && isSameSelection(hit, st.selection);
	// 觸控已選取的元素（含不可拖曳的音符）一律阻止捲動，避免手指滑動時譜面跟著動
	if (e.pointerType === 'touch' && isSelected) {
		touchDragging = true;
		canvas.style.touchAction = 'none';
	}
	if (!shouldStartDrag(e.pointerType, isSelected)) return;
	// 觸控拖曳時禁止瀏覽器接管為捲動，放開後在 pointerup 還原
	if (e.pointerType === 'touch') canvas.style.touchAction = 'none';
	const metrics = getSvgMetrics(svgEl);

	if (hit.kind === 'barline') {
		const started = workspace.beginDrag({
			target: hit,
			startClientX: e.clientX,
			startClientY: e.clientY,
			scaleX: metrics.scaleX,
			scaleY: metrics.scaleY,
		});
		if (started) {
			e.preventDefault();
			touchDragging = e.pointerType === 'touch';
		}
	} else if (hit.kind === 'measureNo') {
		const started = workspace.beginDrag({
			target: {
				kind: 'measureNo',
				mode: e.altKey ? 'base' : 'anchor',
				partIdx: hit.partIdx,
				measureNo: hit.measureNo,
			},
			startClientX: e.clientX,
			startClientY: e.clientY,
			scaleX: metrics.scaleX,
			scaleY: metrics.scaleY,
		});
		if (started) {
			e.preventDefault();
			touchDragging = e.pointerType === 'touch';
		}
	} else if (hit.kind === 'lyric') {
		const started = workspace.beginDrag({
			target: {
				kind: 'lyric',
				mode: e.altKey ? 'verse' : 'anchor',
				partIdx: hit.partIdx,
				measureNo: hit.measureNo,
				voiceIdx: hit.voiceIdx,
				eventIdx: hit.eventIdx,
				verse: hit.verse,
			},
			startClientX: e.clientX,
			startClientY: e.clientY,
			scaleX: metrics.scaleX,
			scaleY: metrics.scaleY,
		});
		if (started) {
			e.preventDefault();
			touchDragging = e.pointerType === 'touch';
		}
	} else if (
		hit.kind === 'chordName' ||
		(hit.kind === 'key' && hit.measureNo > 1) ||
		(hit.kind === 'text' && hit.source === 'dynamics')
	) {
		const started = workspace.beginDrag({
			target: { kind: 'mark', sel: hit },
			startClientX: e.clientX,
			startClientY: e.clientY,
			scaleX: metrics.scaleX,
			scaleY: metrics.scaleY,
		});
		if (started) {
			e.preventDefault();
			touchDragging = e.pointerType === 'touch';
		}
	} else if (hit.kind === 'text' && hit.source === 'inserted') {
		const started = workspace.beginDrag({
			target: { kind: 'text', index: hit.index, pageW: metrics.pageW, pageH: metrics.pageH },
			startClientX: e.clientX,
			startClientY: e.clientY,
			scaleX: metrics.scaleX,
			scaleY: metrics.scaleY,
		});
		if (started) {
			e.preventDefault();
			touchDragging = e.pointerType === 'touch';
		}
	}
});

// 只有行中的小節線能拖動，移到上面時才顯示左右箭頭
canvas.addEventListener('pointerover', (e) => {
	const el = (e.target as Element | null)?.closest('.selectable[data-select-type="barline"]');
	if (!el) return;
	const hit = decodeSelectionFromElement(el, activePartIndex());
	el.classList.toggle('is-draggable-x', hit?.kind === 'barline' && workspace.canDragBarline(hit));
});

canvas.addEventListener('pointermove', (e) => {
	const onElement = (e.target as Element | null)?.closest('.selectable');
	syncMeasureHint(onElement || e.buttons !== 0 || snap().insertTextMode ? null : measureHitAt(e));
});
canvas.addEventListener('pointerleave', () => syncMeasureHint(null));

window.addEventListener('pointermove', (e) => {
	if (e.pointerType === 'touch' && touchPointers.has(e.pointerId)) {
		touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		// 雙指捏合：依兩指距離縮放，並以兩指中點為固定點
		if (pinchStart && touchPointers.size === 2) {
			const g = touchGeometry();
			zoomControl.zoomAt(pinchZoom(pinchStart.zoom, pinchStart.dist, g.dist), g);
			return;
		}
	}
	// 只追蹤第一根手指；第二指的移動不影響長按
	if (e.isPrimary) longPress.move(e.clientX, e.clientY);
	workspace.moveDrag(e.clientX, e.clientY);
});

window.addEventListener('pointercancel', (e) => {
	releaseTouchPointer(e.pointerId);
	if (e.isPrimary) longPress.cancel();
	workspace.cancelDrag();
	canvas.style.touchAction = '';
});

window.addEventListener('pointerup', (e) => {
	releaseTouchPointer(e.pointerId);
	if (e.isPrimary) {
		longPress.cancel();
		// 長按放開後瀏覽器會補送 click，在防護時間內忽略
		if (longPressFired) longPressClickGuardUntil = performance.now() + LONG_PRESS_CLICK_GUARD_MS;
		longPressFired = false;
	}
	workspace.endDrag(e.clientX, e.clientY);
	canvas.style.touchAction = '';
});

// 拖曳元素或雙指捏合時阻止瀏覽器捲動與頁面縮放；touchmove 必須非 passive 才能取消
canvas.addEventListener(
	'touchmove',
	(e) => {
		if (touchDragging || touchPointers.size >= 2) e.preventDefault();
	},
	{ passive: false },
);
// Safari 的頁面縮放手勢也阻止（整頁範圍），捏合只在樂譜區由指標事件縮放
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('gesturechange', (e) => e.preventDefault());

canvas.addEventListener('dblclick', (e) => {
	const selectableEl = (e.target as Element | null)?.closest('.selectable');
	const hit = decodeSelectionFromElement(selectableEl ?? null, activePartIndex());
	workspace.doubleClick(hit);
});

canvas.addEventListener('click', (e) => {
	if (isLongPressClickSuppressed()) return;
	const st = snap();
	if (!st.project) return;
	const target = e.target as Element | null;
	if (st.insertTextMode) {
		const partIdx = resolvePartIndex(target, st.activePartIdx);
		const sheet = target?.closest('.page-sheet');
		const svgEl = sheet?.querySelector('svg');
		const metrics = svgEl ? getSvgMetrics(svgEl) : null;
		const pageW = metrics?.pageW ?? 595;
		const pageH = metrics?.pageH ?? 842;
		const svgX = metrics ? (e.clientX - metrics.rect.left) * metrics.scaleX : pageW * 0.5;
		const svgY = metrics ? (e.clientY - metrics.rect.top) * metrics.scaleY : pageH * 0.5;
		// 五線譜的音符疊在小節之外，改由小節號找回同一列的小節
		const measureNoAttr = target?.closest('[data-measure-no]')?.getAttribute('data-measure-no');
		const measureGroup =
			target?.closest('.measure-group[data-measure-no]') ??
			(measureNoAttr
				? target
						?.closest('.score-part-row, svg')
						?.querySelector(`.measure-group[data-measure-no="${measureNoAttr}"]`)
				: null);
		const mNo = measureGroup ? parseFiniteIntAttr(measureGroup, 'data-measure-no') : null;
		const hitRect = measureGroup?.querySelector('rect');
		const at0X = hitRect ? Number(hitRect.getAttribute('data-at0-x')) : Number.NaN;
		const baselineY = hitRect ? Number(hitRect.getAttribute('data-baseline-y')) : Number.NaN;
		const pickedSlot = Number(insertSlotSelect.value);
		const slotNo = Number.isInteger(pickedSlot) && pickedSlot >= 1 ? pickedSlot : 1;
		const slotText = textSlotsOf(st.project)[slotNo - 1]?.text.trim() ?? '';
		const pageIndex = sheet ? Array.from(canvas.querySelectorAll('.page-sheet')).indexOf(sheet) : 0;
		workspace.click(null, {
			place: {
				partIdx,
				measureNo: mNo,
				pageNo: Math.max(1, pageIndex + 1),
				svgX,
				svgY,
				pageW,
				pageH,
				at0X: Number.isFinite(at0X) ? at0X : null,
				baselineY: Number.isFinite(baselineY) ? baselineY : null,
				// 使用所選格的格號；預設文字留空時，插入時再輸入
				slot: slotNo,
				text: slotText || undefined,
			},
		});
		return;
	}
	let selectableEl = target?.closest('.selectable') ?? null;
	// 觸控點選：手指不夠精準，點到音符附近（半徑內）也視為點選最近的元素
	if (!selectableEl && lastPointerType === 'touch') selectableEl = nearestSelectableEl(e.clientX, e.clientY);
	const hit = decodeSelectionFromElement(selectableEl, st.activePartIdx);
	workspace.click(hit, { shift: e.shiftKey, measure: measureHitAt(e) });
});

/** 找出觸控點附近（`TOUCH_HIT_RADIUS_PX` 內）最近的可選元素；找不到時回傳 `null`。 */
function nearestSelectableEl(clientX: number, clientY: number): Element | null {
	const els = Array.from(canvas.querySelectorAll('.selectable'));
	const centers = els.map((el) => {
		const r = el.getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
	});
	const idx = nearestWithin(centers, clientX, clientY, TOUCH_HIT_RADIUS_PX);
	return idx >= 0 ? (els[idx] ?? null) : null;
}

/**
 * 在譜面上以右鍵的方式開啟選單（右鍵與觸控長按共用）。
 *
 * @returns 是否成功開啟；沒有專案或沒有可用的目標時為 `false`
 */
function openCanvasMenu(e: MouseEvent): boolean {
	const st = snap();
	if (!st.project) {
		workspace.closeContextMenu();
		return false;
	}
	const target = e.target as Element | null;
	const partIdx = resolvePartIndex(target, st.activePartIdx);
	const selectableEl = target?.closest('.selectable');
	const hit = decodeSelectionFromElement(selectableEl ?? null, partIdx);
	const group = target?.closest('[data-measure-no]');
	const measure = measureHitAt(e);
	const measureNo = group ? parseFiniteIntAttr(group, 'data-measure-no') : (measure?.box.firstNo ?? null);
	contextClientX = e.clientX;
	contextClientY = e.clientY;
	// 右鍵一律以浮動選單顯示（即使側欄展開）
	floatingMenuRequested = true;
	return Boolean(
		workspace.openContextMenu({
			partIdx: group || !measure ? partIdx : measure.box.partIdx,
			measureNo,
			hit,
			measure,
		}),
	);
}

canvas.addEventListener('contextmenu', (e) => {
	if (openCanvasMenu(e)) e.preventDefault();
});

/** 觸控長按（票 12）：與右鍵相同的選單；移動超過容忍值即取消，讓位給拖曳與捲動。 */
const longPress = createLongPress({
	tolerancePx: LONG_PRESS_TOLERANCE_PX,
	setTimer: (fn) => window.setTimeout(fn, LONG_PRESS_MS),
	clearTimer: (id) => window.clearTimeout(id),
});

/** 本次按壓是否已觸發長按；放開時據此設定 click 防護。 */
let longPressFired = false;
/** 在此時間點之前的 click 都是長按放開後補送的，忽略之。 */
let longPressClickGuardUntil = 0;

function isLongPressClickSuppressed(): boolean {
	return performance.now() < longPressClickGuardUntil;
}

/**
 * 長按時間到：取消按住期間可能已開始的拖曳預覽（容忍值內尚未改動內容），再開啟與右鍵相同的選單。
 *
 * @param e 按下時的指標事件，用來判斷目標與座標
 */
function openLongPressMenu(e: PointerEvent): void {
	longPressFired = true;
	workspace.cancelDrag();
	openCanvasMenu(e);
}

/** 右鍵選單與右側功能選單共用的點擊處理：執行按下的動作，數量輸入框的值夾在允許範圍內。 */
function handleContextMenuClick(e: MouseEvent, root: HTMLElement): void {
	const id = (e.target as Element | null)?.closest('button')?.dataset['ctxItem'];
	const items = snap().contextMenu?.entries.flatMap((entry) => {
		if (entry.kind === 'separator') return [];
		return entry.kind === 'item' ? [entry.item] : entry.items;
	});
	const item = items?.find((it) => it.id === id);
	if (!item?.enabled) return;
	if (!item.countInput) {
		workspace.executeContextAction(item.action);
		return;
	}
	// 數量輸入框的值夾在允許範圍內；不合法時使用預設值
	const { defaultValue, min, max } = item.countInput;
	const input = root.querySelector<HTMLInputElement>(`input[data-ctx-count="${id}"]`);
	const count = Math.trunc(clampFinite(Number(input?.value), min, max, defaultValue));
	if (item.action.type === 'measureOp') workspace.executeContextAction({ ...item.action, count });
}

contextMenu.addEventListener('click', (e) => handleContextMenuClick(e, contextMenu));
sideMenuEntries.addEventListener('click', (e) => handleContextMenuClick(e, sideMenuEntries));

/** 展開或收起右側功能選單；收起時一併關閉由它開啟的選單。 */
function setSideMenuOpen(open: boolean): void {
	sideMenuOpen = open;
	sideMenu.hidden = !open;
	sideMenuBtn.setAttribute('aria-expanded', String(open));
	sideMenuBtn.classList.toggle('is-active', open);
	if (open) {
		syncSideMenu(snap());
		return;
	}
	sideMenuKey = '';
	workspace.closeContextMenu();
}

sideMenuBtn.addEventListener('click', () => setSideMenuOpen(!sideMenuOpen));
sideMenuCloseBtn.addEventListener('click', () => setSideMenuOpen(false));

/**
 * 依目前選取同步右側功能選單：選取改變時重建選單，沒有選取時提示。
 * 選單內容與右鍵選單相同，執行的動作也相同。
 */
function syncSideMenu(st: WorkspaceSnapshot): void {
	if (!sideMenuOpen) return;
	const target = sideMenuTargetFor(st.selection);
	if (!target) {
		if (st.contextMenu) workspace.closeContextMenu();
		sideMenuKey = '';
		sideMenuTitle.textContent = '請先選取音符或元素';
		// 沒有選取時仍顯示「刪除」「編輯歌詞」，但停用（票 11）
		sideMenuEntries.replaceChildren(...IDLE_SIDE_MENU_ITEMS.map(createContextMenuButton));
		return;
	}
	const key = JSON.stringify(st.selection);
	if (st.contextMenu === null || key !== sideMenuKey) {
		sideMenuKey = key;
		// 開啟選單會再次觸發同步，此時選單已建立，之後不會重複
		workspace.openContextMenu(target);
		return;
	}
	sideMenuTitle.textContent = st.contextMenu.title;
	sideMenuEntries.replaceChildren(...st.contextMenu.entries.map(createContextMenuEntry));
}

document.addEventListener('click', (e) => {
	if (isLongPressClickSuppressed()) return;
	if (!contextMenu.hidden && !contextMenu.contains(e.target as Node)) {
		workspace.closeContextMenu();
	}
});

document.addEventListener('keydown', (e) => {
	const activeEl = document.activeElement;
	if (
		e.key !== 'Escape' &&
		activeEl &&
		(activeEl.tagName === 'INPUT' || activeEl.tagName === 'SELECT' || activeEl.tagName === 'TEXTAREA')
	) {
		return;
	}
	const res = workspace.pressKey({
		key: e.key,
		code: e.code,
		shiftKey: e.shiftKey,
		altKey: e.altKey,
		ctrlKey: e.ctrlKey,
		metaKey: e.metaKey,
	});
	if (res.handled) e.preventDefault();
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

const zoomControl = setupZoom({
	root: editorMain,
	panes: [{ scroller: canvas, pageSelector: '.page-sheet' }],
	outBtn: document.getElementById('zoom-out-btn') as HTMLButtonElement,
	resetBtn: document.getElementById('zoom-reset-btn') as HTMLButtonElement,
	inBtn: document.getElementById('zoom-in-btn') as HTMLButtonElement,
});

playPauseBtn.addEventListener('click', () => {
	workspace.togglePlayback({
		scope: playScopeSelect.value === 'all' ? 'all' : 'part',
		startMeasureNo: Number(playStartMeasureInput.value),
	});
});

stopPlayBtn.addEventListener('click', () => {
	workspace.stopPlayback();
});

void refreshProjectList();
