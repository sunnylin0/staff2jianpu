import './style.css';
import { parseEncToProject } from './enc';
import {
  getSortedJianpuKeySegments,
  keySignatureLabel,
  removePartJianpuKeySegment,
  renderPartPagesSvg,
  setPartJianpuKeySegment,
} from './jianpu';
import { KEY_TONICS } from './theory';
import type { JianpuKeySegment, JianpuProject, Part } from './types';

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
const metaBadge = document.getElementById('meta-badge') as HTMLSpanElement;
const canvas = document.getElementById('canvas') as HTMLElement;
const statusBar = document.getElementById('status-bar') as HTMLElement;

const partSettingsEl = document.getElementById('part-settings') as HTMLElement;
const octaveBaseSelect = document.getElementById('octave-base-select') as HTMLSelectElement;
const octaveShiftSelect = document.getElementById('octave-shift-select') as HTMLSelectElement;
const keyFromInput = document.getElementById('key-from-input') as HTMLInputElement;
const keyModeSelect = document.getElementById('key-mode-select') as HTMLSelectElement;
const applyKeyBtn = document.getElementById('apply-key-btn') as HTMLButtonElement;
const keySegmentsEl = document.getElementById('key-segments') as HTMLElement;

let currentProject: JianpuProject | null = null;
let currentPath = '';
let loadSeq = 0;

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

function applyLoadedProject(
  project: JianpuProject,
  displayLabel: string,
  diskPath: string,
): void {
  currentProject = project;
  currentPath = displayLabel;
  pathInput.value = diskPath;

  partSelect.replaceChildren();
  project.parts.forEach((p, idx) => {
    const opt = document.createElement('option');
    opt.value = String(idx);
    opt.textContent = p.name;
    partSelect.appendChild(opt);
  });
  partSelect.disabled = project.parts.length <= 1;

  syncPartControls(activePart());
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

  const target = data.projects.some((p) => p.path === currentPath)
    ? currentPath
    : data.projects[0]!.path;
  projectSelect.value = target;
  await openProject(target);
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
