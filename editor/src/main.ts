import './style.css';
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
const togglePanelBtn = document.getElementById('toggle-panel-btn') as HTMLButtonElement;
const metaBadge = document.getElementById('meta-badge') as HTMLSpanElement;
const canvas = document.getElementById('canvas') as HTMLElement;
const stylePanel = document.getElementById('style-panel') as HTMLElement;
const statusBar = document.getElementById('status-bar') as HTMLElement;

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
  const idx = KEY_MODE_CHOICES.findIndex(
    (c) => c.choice.mode === 'fixed' && c.choice.key === (seg.key ?? 0),
  );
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
        removePartJianpuKeySegment(part, seg.from);
        syncPartControls(part);
        renderCurrentPart();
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

function renderCurrentPart(): void {
  if (!currentProject) return;
  const partIndex = Math.max(0, Number(partSelect.value) || 0);
  const pages = renderPartPagesSvg(currentProject, partIndex);

  canvas.replaceChildren();
  for (const svg of pages) {
    const wrapper = document.createElement('div');
    wrapper.className = 'page-sheet';
    wrapper.innerHTML = svg;
    canvas.appendChild(wrapper);
  }

  const part = currentProject.parts[partIndex];
  const measureCount = currentProject.global.measures.length;
  metaBadge.textContent = `${currentProject.meta.title || '未命名'}｜${currentProject.parts.length} 個分部`;
  statusBar.textContent = `已開啟：${currentPath}｜分部：${part?.name ?? '—'}｜共 ${measureCount} 小節｜${pages.length} 頁`;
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

function applyLoadedProject(
  project: JianpuProject,
  displayLabel: string,
  diskPath: string,
): void {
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

  syncPartControls(activePart());
  syncStyleControls();
  syncLayoutControls();
  syncSingleTextSelect();
  syncTemplateSelect();
  renderCurrentPart();
}

async function openProject(path: string): Promise<void> {
  const token = ++loadSeq;
  statusBar.textContent = `載入中：${path}…`;
  try {
    const resp = await fetch(`/api/project?path=${encodeURIComponent(path)}`);
    if (!resp.ok) {
      if (token === loadSeq) statusBar.textContent = `開啟失敗（HTTP ${resp.status}）：${path}`;
      return;
    }
    const project = (await resp.json()) as JianpuProject;
    if (token !== loadSeq) return;
    applyLoadedProject(project, path, path);
  } catch (err) {
    if (token !== loadSeq) return;
    const msg = err instanceof Error ? err.message : String(err);
    statusBar.textContent = `開啟失敗：${msg}`;
  }
}

async function importEncFile(file: File): Promise<void> {
  if (!file.name.toLowerCase().endsWith('.enc')) {
    statusBar.textContent = `不支援的檔案格式：${file.name}（請選擇 .enc 樂譜）`;
    return;
  }
  const token = ++loadSeq;
  statusBar.textContent = `解析 Encore 5 樂譜：${file.name}…`;
  try {
    const buf = await file.arrayBuffer();
    if (token !== loadSeq) return;
    const project = parseEncToProject(buf, file.name);
    applyLoadedProject(project, `本機 .enc（${file.name}）`, '');
  } catch (err) {
    if (token !== loadSeq) return;
    const msg = err instanceof Error ? err.message : String(err);
    statusBar.textContent = `匯入 .enc 失敗：${msg}`;
  }
}

async function refreshProjectList(): Promise<void> {
  const resp = await fetch('/api/projects');
  if (!resp.ok) {
    statusBar.textContent = `無法取得專案清單（HTTP ${resp.status}）`;
    return;
  }
  const data = (await resp.json()) as { projects: ProjectListItem[] };
  projectSelect.replaceChildren();

  if (data.projects.length === 0) {
    currentProject = null;
    syncPartControls(null);
    metaBadge.textContent = '無可用專案檔';
    statusBar.textContent = '未找到 .json 專案檔';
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
    statusBar.textContent = '目前沒有可儲存的專案檔';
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
        statusBar.textContent = `儲存失敗（${detail}）：${currentDiskPath}`;
        return;
      }
      statusBar.textContent = `已寫回專案檔：${currentDiskPath}`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      statusBar.textContent = `儲存失敗：${msg}`;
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
  statusBar.textContent = `已下載專案檔：${a.download}`;
}

projectSelect.addEventListener('change', () => {
  if (projectSelect.value) void openProject(projectSelect.value);
});

openPathBtn.addEventListener('click', () => {
  const custom = pathInput.value.trim();
  if (custom) void openProject(custom);
});

partSelect.addEventListener('change', () => {
  syncPartControls(activePart());
  syncSingleTextSelect();
  renderCurrentPart();
});

octaveBaseSelect.addEventListener('change', () => {
  const part = activePart();
  if (!part) return;
  part.octaveBase = octaveBaseSelect.value;
  renderCurrentPart();
});

octaveShiftSelect.addEventListener('change', () => {
  const part = activePart();
  if (!part) return;
  part.octaveShift = Number(octaveShiftSelect.value) || 0;
  renderCurrentPart();
});

applyKeyBtn.addEventListener('click', () => {
  const part = activePart();
  if (!part || !currentProject) return;
  const maxMeasure = Math.max(1, currentProject.global.measures.length);
  const fromMeasure = Math.min(maxMeasure, Math.max(1, Math.trunc(Number(keyFromInput.value) || 1)));
  keyFromInput.value = String(fromMeasure);

  const selected = KEY_MODE_CHOICES[Number(keyModeSelect.value) || 0]?.choice;
  if (selected?.mode === 'fixed') {
    setPartJianpuKeySegment(part, fromMeasure, 'fixed', selected.key);
  } else {
    setPartJianpuKeySegment(part, fromMeasure, 'follow');
  }
  syncPartControls(part);
  renderCurrentPart();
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
  const name = templateNameInput.value.trim() || `範本 ${new Date().toLocaleTimeString('zh-TW', { hour12: false })}`;
  const tpl = createStyleTemplate(name, currentProject.styles, currentProject.layout);
  saveStyleTemplateToStorage(getStorage(), tpl);
  syncTemplateSelect();
  templateSelect.value = tpl.name;
  templateNameInput.value = '';
  statusBar.textContent = `已儲存樣式範本：${tpl.name}`;
});

applyTemplateBtn.addEventListener('click', () => {
  if (!currentProject || !templateSelect.value) return;
  const tpl = listStyleTemplates(getStorage()).find((t) => t.name === templateSelect.value);
  if (!tpl) return;
  applyStyleTemplate(currentProject, tpl);
  syncStyleControls();
  syncLayoutControls();
  renderCurrentPart();
  statusBar.textContent = `已套用樣式範本：${tpl.name}`;
});

deleteTemplateBtn.addEventListener('click', () => {
  if (!templateSelect.value) return;
  const removed = templateSelect.value;
  deleteStyleTemplateFromStorage(getStorage(), removed);
  syncTemplateSelect();
  statusBar.textContent = `已刪除樣式範本：${removed}`;
});

function hasActiveLineBreak(pm: Part['measures'][number]): boolean {
  const mode = resolveLayout(currentProject?.layout).lineBreakMode;
  return mode === 'source' ? Boolean(pm.manualBreak ?? pm.sysBreak) : pm.manualBreak === true;
}

canvas.addEventListener('contextmenu', (e) => {
  const target = e.target as Element | null;
  const group = target?.closest('[data-measure-no]');
  const part = activePart();
  if (!group || !part) {
    contextMenu.hidden = true;
    return;
  }
  const measureNo = Number(group.getAttribute('data-measure-no'));
  const pm = part.measures.find((m) => m.no === measureNo);
  if (!pm) return;
  e.preventDefault();
  contextMeasureNo = measureNo;
  ctxMeasureTitle.textContent = `第 ${measureNo} 小節`;
  const hasManualLineBreak = hasActiveLineBreak(pm);
  const hasPageBreak = Boolean(pm.pageBreak);
  ctxSysBreakBtn.textContent = hasManualLineBreak ? '取消手動換行' : '設定手動換行';
  ctxPageBreakBtn.textContent = hasPageBreak ? '取消手動換頁' : '設定手動換頁';
  contextMenu.style.left = `${Math.max(4, Math.min(window.innerWidth - 180, e.clientX))}px`;
  contextMenu.style.top = `${Math.max(4, Math.min(window.innerHeight - 110, e.clientY))}px`;
  contextMenu.hidden = false;
});

ctxSysBreakBtn.addEventListener('click', () => {
  const part = activePart();
  if (!part || contextMeasureNo === null) return;
  const pm = part.measures.find((m) => m.no === contextMeasureNo);
  if (!pm) return;
  toggleMeasureBreak(part, contextMeasureNo, 'sysBreak', !hasActiveLineBreak(pm));
  contextMenu.hidden = true;
  renderCurrentPart();
});

ctxPageBreakBtn.addEventListener('click', () => {
  const part = activePart();
  if (!part || contextMeasureNo === null) return;
  const pm = part.measures.find((m) => m.no === contextMeasureNo);
  if (!pm) return;
  toggleMeasureBreak(part, contextMeasureNo, 'pageBreak', !pm.pageBreak);
  contextMenu.hidden = true;
  renderCurrentPart();
});

document.addEventListener('click', (e) => {
  if (!contextMenu.hidden && !contextMenu.contains(e.target as Node)) {
    contextMenu.hidden = true;
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') contextMenu.hidden = true;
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
