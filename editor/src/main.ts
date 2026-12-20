import './style.css';
import { renderPartPagesSvg } from './jianpu';
import type { JianpuProject } from './types';

interface ProjectListItem {
  name: string;
  path: string;
  title: string;
}

const projectSelect = document.getElementById('project-select') as HTMLSelectElement;
const pathInput = document.getElementById('path-input') as HTMLInputElement;
const openPathBtn = document.getElementById('open-path-btn') as HTMLButtonElement;
const partSelect = document.getElementById('part-select') as HTMLSelectElement;
const reloadBtn = document.getElementById('reload-btn') as HTMLButtonElement;
const metaBadge = document.getElementById('meta-badge') as HTMLSpanElement;
const canvas = document.getElementById('canvas') as HTMLElement;
const statusBar = document.getElementById('status-bar') as HTMLElement;

let currentProject: JianpuProject | null = null;
let currentPath = '';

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

async function openProject(path: string): Promise<void> {
  statusBar.textContent = `載入中：${path}…`;
  const resp = await fetch(`/api/project?path=${encodeURIComponent(path)}`);
  if (!resp.ok) {
    statusBar.textContent = `開啟失敗（HTTP ${resp.status}）：${path}`;
    return;
  }
  const project = (await resp.json()) as JianpuProject;
  currentProject = project;
  currentPath = path;
  pathInput.value = path;

  partSelect.replaceChildren();
  project.parts.forEach((p, idx) => {
    const opt = document.createElement('option');
    opt.value = String(idx);
    opt.textContent = p.name;
    partSelect.appendChild(opt);
  });
  partSelect.disabled = project.parts.length <= 1;

  renderCurrentPart();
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
    metaBadge.textContent = '無可用專案檔';
    statusBar.textContent = '未找到 .json 專案檔';
    canvas.innerHTML =
      '<div class="empty-hint">目前目錄下還沒有 <code>.jianpu.json</code> 專案檔。<br />可執行 <code>python 轉簡譜.py 樂譜.pdf --json</code> 產生後按「重新整理」。</div>';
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
  renderCurrentPart();
});

reloadBtn.addEventListener('click', () => {
  void refreshProjectList();
});

void refreshProjectList();
