import './style.css';
import {
	EditorHistory,
	addChordToneCommand,
	deleteSelectionCommand,
	insertNoteAfterCommand,
	moveNoteSelection,
	setAccidentalCommand,
	setBeamCommand,
	setPitchDegreeCommand,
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
import { parseEncToProject } from './enc';
import {
	getSortedJianpuKeySegments,
	keySignatureLabel,
	removePartJianpuKeySegment,
	renderPartPagesSvg,
	setPartJianpuKeySegment,
} from './jianpu';
import {
	STYLE_CATEGORIES,
	applyStyleTemplate,
	clampFinite,
	createStyleTemplate,
	deleteStyleTemplateFromStorage,
	listStyleTemplates,
	resolveLayout,
	resolveStyles,
	saveStyleTemplateToStorage,
	setCategoryStyle,
	toggleMeasureBreak,
} from './styles';
import { KEY_TONICS } from './theory';
import type { ElementStyle, JianpuKeySegment, JianpuProject, Part, StyleCategoryKey } from './types';

interface ProjectListItem {
	name: string;
	path: string;
	title: string;
}

type KeyModeChoice = { mode: 'follow' } | { mode: 'fixed'; key: number };

const KEY_MODE_CHOICES: Array<{ label: string; choice: KeyModeChoice }> = [
	{ label: '跟隨原譜（首調）', choice: { mode: 'follow' } },
	...[0, 1, 2, 3, 4, 5, -1, -2, -3, -4, -5].map((k) => ({
		label: `固定 1 = ${KEY_TONICS[k]?.label ?? 'C'}`,
		choice: { mode: 'fixed' as const, key: k },
	})),
];

const projectSelect = document.getElementById('project-select') as HTMLSelectElement;
const pathInput = document.getElementById('path-input') as HTMLInputElement;
const openPathBtn = document.getElementById('open-path-btn') as HTMLButtonElement;
const partSelect = document.getElementById('part-select') as HTMLSelectElement;
const reloadBtn = document.getElementById('reload-btn') as HTMLButtonElement;
const importEncBtn = document.getElementById('import-enc-btn') as HTMLButtonElement;
const encFileInput = document.getElementById('enc-file-input') as HTMLInputElement;
const saveProjectBtn = document.getElementById('save-project-btn') as HTMLButtonElement;
const undoBtn = document.getElementById('undo-btn') as HTMLButtonElement;
const redoBtn = document.getElementById('redo-btn') as HTMLButtonElement;
const togglePanelBtn = document.getElementById('toggle-panel-btn') as HTMLButtonElement;
const metaBadge = document.getElementById('meta-badge') as HTMLSpanElement;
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
const barsPerLineRow = document.getElementById('bars-per-line-row') as HTMLElement;
const barsPerLineNum = document.getElementById('bars-per-line-num') as HTMLInputElement;
const marginTopNum = document.getElementById('margin-top-num') as HTMLInputElement;
const marginBottomNum = document.getElementById('margin-bottom-num') as HTMLInputElement;
const marginLeftNum = document.getElementById('margin-left-num') as HTMLInputElement;
const marginRightNum = document.getElementById('margin-right-num') as HTMLInputElement;
const lineGapNum = document.getElementById('line-gap-num') as HTMLInputElement;
const lyricSpacingNum = document.getElementById('lyric-spacing-num') as HTMLInputElement;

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
const ctxDeleteBtn = document.getElementById('ctx-delete-btn') as HTMLButtonElement;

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
let contextMeasureNo: number | null = null;
let currentSelection: EditorSelection | null = null;
const history = new EditorHistory();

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

function activePart(): Part | null {
	if (!currentProject) return null;
	const idx = Math.max(0, Number(partSelect.value) || 0);
	return currentProject.parts[idx] ?? null;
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

/** 解析 SVG 互動元素的 data-* 屬性，還原對應之 EditorSelection 目標。 */
function selectionFromElement(el: Element, partIdx: number): EditorSelection | null {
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

function renderCurrentPart(): void {
	if (!currentProject) return;
	const partIndex = Math.max(0, Number(partSelect.value) || 0);
	const part = currentProject.parts[partIndex];
	const beatIssues = part ? validatePartBeats(currentProject.global.measures, part) : [];
	const invalidMeasures = new Set(beatIssues.map((b) => b.measureNo));
	const pages = renderPartPagesSvg(currentProject, partIndex, {
		selected: currentSelection,
		invalidMeasures,
	});

	canvas.replaceChildren();
	for (const svg of pages) {
		const wrapper = document.createElement('div');
		wrapper.className = 'page-sheet';
		wrapper.innerHTML = svg;
		canvas.appendChild(wrapper);
	}

	beatIssuesEl.replaceChildren();
	for (const issue of beatIssues) {
		const chip = document.createElement('button');
		chip.type = 'button';
		chip.className = 'beat-chip';
		chip.textContent = `⚠ 第 ${issue.measureNo} 小節（${issue.label}）`;
		chip.title = `應為 ${issue.expectedBeats} 拍，目前 ${issue.actualBeats} 拍 — 點擊跳轉`;
		chip.addEventListener('click', () => {
			currentSelection = {
				kind: 'pitch',
				partIdx: partIndex,
				measureNo: issue.measureNo,
				voiceIdx: 0,
				eventIdx: 0,
				pitchIdx: 0,
			};
			renderCurrentPart();
			const group = canvas.querySelector(`[data-measure-no="${issue.measureNo}"]`);
			group?.scrollIntoView({ behavior: 'smooth', block: 'center' });
		});
		beatIssuesEl.appendChild(chip);
	}

	syncUndoRedoButtons();
	const measureCount = currentProject.global.measures.length;
	const selMeasureLabel =
		currentSelection && 'measureNo' in currentSelection && currentSelection.measureNo > 0
			? `｜第 ${currentSelection.measureNo} 小節`
			: '';
	metaBadge.textContent = `${currentProject.meta.title || '未命名'}｜${currentProject.parts.length} 個分部`;
	statusInfo.textContent = `已開啟：${currentPath}｜分部：${part?.name ?? '—'}${selMeasureLabel}｜共 ${measureCount} 小節｜${pages.length} 頁`;
}

function refreshAllControls(): void {
	syncPartControls(activePart());
	syncStyleControls();
	syncLayoutControls();
	syncSingleTextSelect();
	renderCurrentPart();
}

/** 執行支援復原／重做的專案資料變更，僅在確實改動資料時寫入歷史快照。 */
function runProjectEdit(mutator: (proj: JianpuProject) => boolean): boolean {
	if (!currentProject) return false;
	const snapshot = structuredClone(currentProject);
	const changed = mutator(currentProject);
	if (!changed) return false;
	history.record(snapshot);
	refreshAllControls();
	return true;
}

function applyHistoryStep(dir: 'undo' | 'redo'): void {
	if (!currentProject) return;
	const nextState = dir === 'undo' ? history.undo(currentProject) : history.redo(currentProject);
	if (!nextState) return;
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
	const firstSize = singleTextRefs[0]?.getSize();
	singleTextSizeInput.value = firstSize != null ? String(firstSize) : '';
}

function syncLayoutControls(): void {
	if (!currentProject) return;
	const ly = resolveLayout(currentProject.layout);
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
	currentProject = project;
	currentPath = displayLabel;
	currentDiskPath = diskPath;
	pathInput.value = diskPath;

	partSelect.replaceChildren();
	project.parts.forEach((p, idx) => {
		const opt = document.createElement('option');
		opt.value = String(idx);
		opt.textContent = p.name;
		partSelect.appendChild(opt);
	});
	partSelect.disabled = project.parts.length <= 1;
	contextMenu.hidden = true;
	currentSelection = null;
	history.clear();
	syncUndoRedoButtons();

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

async function importEncFile(file: File): Promise<void> {
	if (!file.name.toLowerCase().endsWith('.enc')) {
		statusInfo.textContent = `不支援的檔案格式：${file.name}（請選擇 .enc 樂譜）`;
		return;
	}
	const token = ++loadSeq;
	statusInfo.textContent = `解析 Encore 5 樂譜：${file.name}…`;
	try {
		const buf = await file.arrayBuffer();
		if (token !== loadSeq) return;
		const project = parseEncToProject(buf, file.name);
		applyLoadedProject(project, `本機 .enc（${file.name}）`, '');
	} catch (err) {
		if (token !== loadSeq) return;
		const msg = err instanceof Error ? err.message : String(err);
		statusInfo.textContent = `匯入 .enc 失敗：${msg}`;
	}
}

async function refreshProjectList(): Promise<void> {
	const resp = await fetch('/api/projects');
	if (!resp.ok) {
		statusInfo.textContent = `無法取得專案清單（HTTP ${resp.status}）`;
		return;
	}
	const data = (await resp.json()) as { projects: ProjectListItem[] };
	projectSelect.replaceChildren();

	if (data.projects.length === 0) {
		currentProject = null;
		syncPartControls(null);
		metaBadge.textContent = '無可用專案檔';
		statusInfo.textContent = '未找到 .json 專案檔';
		beatIssuesEl.replaceChildren();
		canvas.innerHTML =
			'<div class="empty-hint">目前目錄下還沒有 <code>.jianpu.json</code> 專案檔。<br />可執行 <code>python 轉簡譜.py 樂譜.pdf --json</code> 產生後按「重新整理」，或直接點擊上方「匯入 .enc」／拖放 <code>.enc</code> 檔案至此視窗。</div>';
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
	});
	barsPerLineRow.hidden = currentProject.layout.lineBreakMode !== 'fixed';
	renderCurrentPart();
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
				let detail = `HTTP ${resp.status}`;
				try {
					const errJson = (await resp.json()) as { error?: string };
					if (errJson.error) detail = `${detail} - ${errJson.error}`;
				} catch {
					// 忽略非 JSON 錯誤回應
				}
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

	const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = `${currentProject.meta.title || 'score'}.jianpu.json`;
	a.click();
	URL.revokeObjectURL(url);
	statusInfo.textContent = `已下載專案檔：${a.download}`;
}

projectSelect.addEventListener('change', () => {
	if (projectSelect.value) void openProject(projectSelect.value);
});

openPathBtn.addEventListener('click', () => {
	const custom = pathInput.value.trim();
	if (custom) void openProject(custom);
});

partSelect.addEventListener('change', () => {
	currentSelection = null;
	syncPartControls(activePart());
	syncSingleTextSelect();
	renderCurrentPart();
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
	ref.setSize(clamped);
	renderCurrentPart();
});

clearSingleSizeBtn.addEventListener('click', () => {
	const ref = singleTextRefs[Number(singleTextSelect.value)];
	if (!ref) return;
	ref.setSize(null);
	singleTextSizeInput.value = '';
	renderCurrentPart();
});

[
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
].forEach((el) => {
	el.addEventListener('change', commitLayoutChange);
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

canvas.addEventListener('click', (e) => {
	if (!currentProject) return;
	const partIdx = Math.max(0, Number(partSelect.value) || 0);
	const target = e.target as Element | null;
	const selectableEl = target?.closest('.selectable');
	if (!selectableEl) {
		if (currentSelection !== null) {
			currentSelection = null;
			renderCurrentPart();
		}
		return;
	}
	const nextSel = selectionFromElement(selectableEl, partIdx);
	if (!nextSel) return;

	if (
		e.shiftKey &&
		currentSelection?.kind === 'pitch' &&
		nextSel.kind === 'pitch' &&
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
	renderCurrentPart();
});

function syncContextMenuAvailability(): void {
	const isPitch = currentSelection?.kind === 'pitch';
	contextMenu.querySelectorAll<HTMLElement>('[data-ctx-role="pitch"]').forEach((el) => {
		if (el instanceof HTMLButtonElement) {
			el.disabled = !isPitch;
		} else {
			el.querySelectorAll('button').forEach((btn) => {
				btn.disabled = !isPitch;
			});
		}
	});
	ctxWholeEventBtn.textContent =
		currentSelection?.kind === 'pitch' && currentSelection.wholeEvent
			? '取消選取整顆和弦事件'
			: '選取整顆音符／和弦事件';
	ctxDeleteBtn.disabled = currentSelection === null;
}

canvas.addEventListener('contextmenu', (e) => {
	const target = e.target as Element | null;
	const group = target?.closest('[data-measure-no]');
	const part = activePart();
	if (!group || !part || !currentProject) {
		contextMenu.hidden = true;
		return;
	}
	const measureNo = Number(group.getAttribute('data-measure-no'));
	const pm = part.measures.find((m) => m.no === measureNo);
	if (!pm) return;

	const partIdx = Math.max(0, Number(partSelect.value) || 0);
	const selectableEl = target?.closest('.selectable');
	if (selectableEl) {
		const parsed = selectionFromElement(selectableEl, partIdx);
		if (parsed) {
			const sameMulti =
				parsed.kind === 'pitch' &&
				currentSelection?.kind === 'pitch' &&
				currentSelection.measureNo === parsed.measureNo &&
				currentSelection.range?.includes(parsed.eventIdx);
			if (!sameMulti) currentSelection = parsed;
			renderCurrentPart();
		}
	} else if (
		currentSelection &&
		'measureNo' in currentSelection &&
		currentSelection.measureNo !== measureNo
	) {
		currentSelection = null;
		renderCurrentPart();
	}

	e.preventDefault();
	contextMeasureNo = measureNo;
	ctxMeasureTitle.textContent = `第 ${measureNo} 小節`;
	const hasManualLineBreak = hasActiveLineBreak(pm);
	const hasPageBreak = Boolean(pm.pageBreak);
	ctxSysBreakBtn.textContent = hasManualLineBreak ? '取消手動換行' : '設定手動換行';
	ctxPageBreakBtn.textContent = hasPageBreak ? '取消手動換頁' : '設定手動換頁';
	syncContextMenuAvailability();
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

function handleContextAction(action: string, arg: string | null): void {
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
			runProjectEdit((proj) => {
				const p = proj.parts[Math.max(0, Number(partSelect.value) || 0)];
				const m = p?.measures.find((x) => x.no === contextMeasureNo);
				if (!p || !m) return false;
				const enabled = kind === 'sysBreak' ? !hasActiveLineBreak(m) : !m.pageBreak;
				return toggleMeasureBreak(p, contextMeasureNo!, kind, enabled);
			});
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
	if (e.key === '+' || e.key === '=') {
		e.preventDefault();
		runProjectEdit((proj) => stepDurationCommand(proj, sel, 1));
		return;
	}
	if (e.key === '-' && !e.shiftKey) {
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
	if (file) void importEncFile(file);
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
	if (file) void importEncFile(file);
});

void refreshProjectList();
