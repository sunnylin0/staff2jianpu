import { unzlibSync, unzipSync, zlibSync } from 'fflate';
import { compareProjectSkeletons, mergeIncomingPartsIntoProject } from './multipart';
import { parseJianpuProjectJson } from './score-import';
import { parseSvgXml, type SvgNode } from './svg-xml';
import type { JianpuProject, Part } from './types';

export const EMBEDDED_PDF_FILENAME = 'project.jianpu.json';
export const JIANPU_XML_NS = 'https://staff2jianpu.local/ns';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function bytesToBase64(bytes: Uint8Array): string {
	let binary = '';
	const chunkSize = 0x8000;
	for (let i = 0; i < bytes.length; i += chunkSize) {
		binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
	}
	return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
	const cleaned = b64.replace(/\s+/g, '');
	if (!cleaned) {
		throw new Error('Base64 內容為空');
	}
	const binary = atob(cleaned);
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		out[i] = binary.charCodeAt(i);
	}
	return out;
}

/** 依指定分部索引裁切出「所見即所得」的可逆子專案（保留對應分部、全曲骨架、相關錨定文字與樣式版面）。 */
export function sliceProjectForParts(project: JianpuProject, partIndices: number[]): JianpuProject {
	const seen = new Set<number>();
	const selectedParts: Part[] = [];
	const selectedPartIds = new Set<string>();

	for (const idx of partIndices) {
		if (!Number.isInteger(idx) || idx < 0 || idx >= project.parts.length || seen.has(idx)) {
			continue;
		}
		seen.add(idx);
		const part = project.parts[idx]!;
		selectedParts.push(structuredClone(part));
		selectedPartIds.add(part.id);
	}

	const filteredTexts = (project.texts ?? [])
		.filter((t) => t.anchor === 'page' || (t.part != null && selectedPartIds.has(t.part)))
		.map((t) => structuredClone(t));

	return {
		format: 'jianpu-project',
		version: 1,
		meta: structuredClone(project.meta),
		global: structuredClone(project.global),
		parts: selectedParts,
		texts: filteredTexts,
		styles: structuredClone(project.styles ?? {}),
		layout: structuredClone(project.layout),
	};
}

/** 將 `JianpuProject` JSON 編碼為標準 SVG `<metadata>` 區塊（zlib 壓縮 + Base64）。 */
export function encodeProjectToSvgMetadataXml(projectJson: string): string {
	const compressed = zlibSync(textEncoder.encode(projectJson));
	const b64 = bytesToBase64(compressed);
	return `<metadata><jianpu:project xmlns:jianpu="${JIANPU_XML_NS}" format="jianpu-project" encoding="deflate+base64" version="1">${b64}</jianpu:project></metadata>`;
}

/** 將壓縮後的專案中繼資料注入 SVG 根節點（支援一般 SVG 與外框化 SVG，重複注入時會覆寫舊節點）。 */
export function injectProjectMetadataIntoSvg(svgText: string, projectJson: string): string {
	const closeIdx = svgText.lastIndexOf('</svg>');
	if (closeIdx < 0) {
		throw new Error('SVG 缺少 </svg> 結尾標籤，無法寫入內嵌專案資料');
	}
	const cleanedBefore = svgText
		.slice(0, closeIdx)
		.replace(/<metadata>\s*<jianpu:project\b[^>]*>[\s\S]*?<\/jianpu:project>\s*<\/metadata>/g, '')
		.replace(/<jianpu:project\b[^>]*>[\s\S]*?<\/jianpu:project>/g, '');
	const metadataXml = encodeProjectToSvgMetadataXml(projectJson);
	return `${cleanedBefore}${metadataXml}${svgText.slice(closeIdx)}`;
}

function findEmbeddedProjectNode(node: SvgNode, inMetadata: boolean): SvgNode | null {
	const nextInMetadata = inMetadata || node.tag === 'metadata';
	const hasNamespace =
		node.attrib['jianpu'] === JIANPU_XML_NS ||
		node.attrib['xmlns:jianpu'] === JIANPU_XML_NS ||
		node.attrib['format'] === 'jianpu-project';
	if (node.tag === 'project' && nextInMetadata && hasNamespace) {
		return node;
	}
	for (const child of node.children) {
		const hit = findEmbeddedProjectNode(child, nextInMetadata);
		if (hit) return hit;
	}
	return null;
}

/** 從 SVG 檔案讀取並解碼 `<metadata>` 內的 `JianpuProject`；若未包含內嵌專案資料則回傳 `null`。 */
export function extractEmbeddedProjectFromSvg(svgText: string): JianpuProject | null {
	const root = parseSvgXml(svgText);
	const projectNode = findEmbeddedProjectNode(root, false);
	if (!projectNode) {
		return null;
	}
	const encoding = (projectNode.attrib['encoding'] ?? 'deflate+base64').trim().toLowerCase();
	let jsonText: string;
	try {
		if (encoding === 'deflate+base64') {
			const compressed = base64ToBytes(projectNode.text);
			const rawBytes = unzlibSync(compressed);
			jsonText = textDecoder.decode(rawBytes);
		} else if (encoding === 'json') {
			jsonText = projectNode.text;
		} else {
			throw new Error(`不支援的內嵌編碼格式：${encoding}`);
		}
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		throw new Error(`SVG 內嵌專案資料解碼失敗：${msg}`, { cause: err });
	}
	try {
		return parseJianpuProjectJson(jsonText);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		throw new Error(`SVG 內嵌專案資料格式無效：${msg}`, { cause: err });
	}
}

export interface EmbeddedProjectEntry {
	filename: string;
	project: JianpuProject;
}

export interface MergedEmbeddedProjectsResult {
	project: JianpuProject;
	skipped: Array<{ filename: string; reason: string }>;
}

/**
 * 合併從 `.zip` 解出的一至多個自產專案：
 * - 多頁同一分部／同一總譜會自動去重
 * - 多分部（`scope: 'all'`）在全曲骨架相容時自動合併回完整 `JianpuProject`（含小節錨定文字）
 * - 骨架不相容的項目會略過並記錄原因
 */
export function mergeEmbeddedProjects(entries: EmbeddedProjectEntry[]): MergedEmbeddedProjectsResult {
	if (entries.length === 0) {
		throw new Error('沒有可合併的內嵌專案資料');
	}
	const base = structuredClone(entries[0]!.project);
	const skipped: Array<{ filename: string; reason: string }> = [];
	const seenPartFingerprints = new Set<string>(base.parts.map((p) => `${p.id}\0${JSON.stringify(p)}`));
	const seenMeasureTextKeys = new Set<string>(
		(base.texts ?? []).filter((t) => t.anchor === 'measure').map((t) => JSON.stringify(t)),
	);

	for (let i = 1; i < entries.length; i++) {
		const entry = entries[i]!;
		const report = compareProjectSkeletons(base, entry.project);
		if (!report.matches) {
			const firstDiff = report.differences[0]?.description ?? '小節骨架不一致';
			skipped.push({ filename: entry.filename, reason: firstDiff });
			continue;
		}
		for (const srcPart of entry.project.parts) {
			const fp = `${srcPart.id}\0${JSON.stringify(srcPart)}`;
			if (seenPartFingerprints.has(fp)) {
				continue;
			}
			seenPartFingerprints.add(fp);
			const singlePartProject: JianpuProject = {
				...entry.project,
				parts: [srcPart],
			};
			const addedIndices = mergeIncomingPartsIntoProject(base, singlePartProject);
			const addedPart = addedIndices.length > 0 ? base.parts[addedIndices[0]!] : undefined;
			const targetPartId = addedPart?.id ?? srcPart.id;
			for (const t of entry.project.texts ?? []) {
				if (t.anchor !== 'measure' || t.part !== srcPart.id) continue;
				const clonedText = structuredClone(t);
				clonedText.part = targetPartId;
				const key = JSON.stringify(clonedText);
				if (!seenMeasureTextKeys.has(key)) {
					seenMeasureTextKeys.add(key);
					base.texts.push(clonedText);
				}
			}
		}
	}

	return { project: base, skipped };
}

/** 從自產 SVG 文字讀取內嵌專案資料；若無內嵌資料則拋出明確錯誤。 */
export function parseEmbeddedProjectFromSvg(svgText: string, filename = 'score.svg'): JianpuProject {
	const project = extractEmbeddedProjectFromSvg(svgText);
	if (!project) {
		throw new Error(`此 SVG 未包含本專案可編輯曲譜資料（${filename}）`);
	}
	return project;
}

export type EmbeddedPdfExtractor = (pdfBytes: Uint8Array, filename: string) => Promise<JianpuProject | null>;

/**
 * 解壓 `.zip` 匯出包並還原為完整 `JianpuProject`：
 * - 多頁 SVG 自動去重
 * - 多分部（`scope: 'all'`）依骨架相容性自動合併
 * - 未含內嵌資料或骨架不符的項目會記錄於 `skipped`；若全無可還原檔案則明確報錯
 */
export async function extractProjectsFromZipBytes(
	zipBytes: Uint8Array,
	extractPdfProject: EmbeddedPdfExtractor,
	zipFilename = 'archive.zip',
): Promise<MergedEmbeddedProjectsResult> {
	let archive: Record<string, Uint8Array>;
	try {
		archive = unzipSync(zipBytes);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		throw new Error(`ZIP 解壓失敗（${zipFilename}）：${msg}`, { cause: err });
	}

	const names = Object.keys(archive);
	const recovered: EmbeddedProjectEntry[] = [];
	const skipped: Array<{ filename: string; reason: string }> = [];

	for (const entryName of names) {
		if (entryName.endsWith('/')) continue;
		const baseName = entryName.split('/').pop() ?? entryName;
		if (entryName.startsWith('__MACOSX/') || baseName.startsWith('._')) continue;

		const lower = baseName.toLowerCase();
		const bytes = archive[entryName]!;
		if (lower.endsWith('.svg')) {
			try {
				const svgText = textDecoder.decode(bytes);
				const proj = extractEmbeddedProjectFromSvg(svgText);
				if (proj) {
					recovered.push({ filename: entryName, project: proj });
				} else {
					skipped.push({ filename: entryName, reason: 'SVG 未包含本專案曲譜資料' });
				}
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				skipped.push({ filename: entryName, reason: msg });
			}
		} else if (lower.endsWith('.pdf')) {
			try {
				const proj = await extractPdfProject(bytes, entryName);
				if (proj) {
					recovered.push({ filename: entryName, project: proj });
				} else {
					skipped.push({ filename: entryName, reason: 'PDF 未包含本專案曲譜資料' });
				}
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				skipped.push({ filename: entryName, reason: msg });
			}
		} else {
			skipped.push({ filename: entryName, reason: '非可還原的 SVG／PDF 格式' });
		}
	}

	if (recovered.length === 0) {
		const detail = skipped.length > 0 ? `（${skipped[0]!.filename}：${skipped[0]!.reason}）` : '';
		throw new Error(`ZIP 壓縮包內找不到可還原的本專案 PDF 或 SVG 資料（${zipFilename}）${detail}`);
	}

	const merged = mergeEmbeddedProjects(recovered);
	return {
		project: merged.project,
		skipped: [...skipped, ...merged.skipped],
	};
}
