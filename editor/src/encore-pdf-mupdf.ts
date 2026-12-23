import mupdf, { type Document as MupdfDocument, type Matrix, type Path as MupdfPath, type Quad } from 'mupdf';
import { EMBEDDED_PDF_FILENAME } from './embedded-project';
import {
	UnsupportedScoreError,
	parseEncorePdfExtractToProject,
	type PdfCharExtract,
	type PdfDocumentExtract,
	type PdfDrawingExtract,
	type PdfPageExtract,
} from './encore-pdf';
import { parseJianpuProjectJson } from './score-import';
import type { JianpuProject } from './types';

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function applyCtm(ctm: Matrix, x: number, y: number): [number, number] {
	return [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
}

function quadToBbox(q: Quad): [number, number, number, number] {
	const xs = [q[0], q[2], q[4], q[6]];
	const ys = [q[1], q[3], q[5], q[7]];
	return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function extractPathGeometry(
	path: MupdfPath,
	ctm: Matrix,
): { kind: string; rect: [number, number, number, number]; points: Array<[number, number]> } {
	let kind = '';
	let closed = false;
	const linePoints: Array<[number, number]> = [];
	const allPoints: Array<[number, number]> = [];

	path.walk({
		moveTo(x, y) {
			const pt = applyCtm(ctm, x, y);
			linePoints.push(pt);
			allPoints.push(pt);
		},
		lineTo(x, y) {
			kind += 'l';
			const pt = applyCtm(ctm, x, y);
			linePoints.push(pt);
			allPoints.push(pt);
		},
		curveTo(x1, y1, x2, y2, x3, y3) {
			kind += 'c';
			allPoints.push(applyCtm(ctm, x1, y1), applyCtm(ctm, x2, y2), applyCtm(ctm, x3, y3));
		},
		closePath() {
			closed = true;
		},
	});

	if (closed && kind === 'lll') {
		kind = 're';
	}
	if (allPoints.length === 0) {
		return { kind, rect: [0, 0, 0, 0], points: [] };
	}
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const [x, y] of allPoints) {
		if (x < minX) minX = x;
		if (y < minY) minY = y;
		if (x > maxX) maxX = x;
		if (y > maxY) maxY = y;
	}
	return { kind, rect: [minX, minY, maxX, maxY], points: linePoints };
}

/** 使用 MuPDF WASM 從 Encore PDF 二進位擷取每頁字元、線條與填色多邊形資料。 */
export function extractPdfDocumentWithMupdf(pdfBytes: Uint8Array): PdfDocumentExtract {
	let doc: MupdfDocument;
	try {
		doc = mupdf.Document.openDocument(pdfBytes, 'application/pdf');
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		throw new UnsupportedScoreError(`無法開啟 PDF 檔案：${msg}`);
	}

	try {
		const creator = doc.getMetaData(mupdf.Document.META_INFO_CREATOR) ?? '';
		const pageCount = doc.countPages();
		const pages: PdfPageExtract[] = [];

		for (let i = 0; i < pageCount; i++) {
			const page = doc.loadPage(i);
			try {
				const bounds = page.getBounds();
				const width = bounds[2] - bounds[0];
				const height = bounds[3] - bounds[1];

				const chars: PdfCharExtract[] = [];
				let hasImages = false;
				let nextLineId = 1;
				let curLineId = 0;
				let curLineBbox: [number, number, number, number] = [0, 0, 0, 0];

				const stext = page.toStructuredText('');
				try {
					stext.walk({
						onImageBlock() {
							hasImages = true;
						},
						beginLine(bbox) {
							curLineId = nextLineId++;
							curLineBbox = [bbox[0], bbox[1], bbox[2], bbox[3]];
						},
						onChar(c, origin, font, size, quad) {
							chars.push({
								c,
								x: origin[0],
								y: origin[1],
								font: font.getName(),
								size,
								bbox: quadToBbox(quad),
								lineBbox: curLineBbox,
								lineId: curLineId,
							});
						},
					});
				} finally {
					stext.destroy();
				}

				const drawings: PdfDrawingExtract[] = [];
				const dev = new mupdf.Device({
					fillPath(path, _evenOdd, ctm) {
						const geom = extractPathGeometry(path, ctm);
						if (geom.points.length === 0) return;
						drawings.push({
							type: 'f',
							kind: geom.kind,
							rect: geom.rect,
							width: 0,
							points: geom.points,
						});
					},
					strokePath(path, stroke, ctm) {
						const geom = extractPathGeometry(path, ctm);
						const ctmScale = (Math.hypot(ctm[0], ctm[1]) + Math.hypot(ctm[2], ctm[3])) / 2;
						drawings.push({
							type: 's',
							kind: geom.kind,
							rect: geom.rect,
							width: stroke.getLineWidth() * ctmScale,
							points: geom.points,
						});
					},
				});
				try {
					page.run(dev, mupdf.Matrix.identity);
					dev.close();
				} finally {
					dev.destroy();
				}

				pages.push({ width, height, hasImages, chars, drawings });
			} finally {
				page.destroy();
			}
		}

		return { creator, pages };
	} finally {
		doc.destroy();
	}
}

function extractEmbeddedProjectFromPdfDoc(doc: MupdfDocument): JianpuProject | null {
	const pdfDoc = doc.asPDF();
	if (!pdfDoc) return null;
	const embeddedFiles = pdfDoc.getEmbeddedFiles();
	const targetKey = Object.keys(embeddedFiles).find((key) => {
		const normalized = key.trim().toLowerCase();
		return normalized === EMBEDDED_PDF_FILENAME || normalized.endsWith(`/${EMBEDDED_PDF_FILENAME}`);
	});
	if (!targetKey) return null;

	const filespec = embeddedFiles[targetKey];
	if (!filespec) return null;
	const buf = pdfDoc.getEmbeddedFileContents(filespec);
	if (!buf) {
		throw new UnsupportedScoreError('PDF 內嵌專案附件無法讀取');
	}
	try {
		const jsonText = utf8Decoder.decode(buf.asUint8Array());
		return parseJianpuProjectJson(jsonText);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		throw new UnsupportedScoreError(`PDF 內嵌專案資料損毀或無效：${msg}`);
	} finally {
		buf.destroy();
	}
}

/** 檢查並讀取本專案自產 PDF 內的 `project.jianpu.json` 附件；若未包含則回傳 `null`。 */
export function extractEmbeddedProjectFromPdfBytesWithMupdf(pdfBytes: Uint8Array): JianpuProject | null {
	let doc: MupdfDocument;
	try {
		doc = mupdf.Document.openDocument(pdfBytes, 'application/pdf');
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		throw new UnsupportedScoreError(`無法開啟 PDF 檔案：${msg}`);
	}
	try {
		return extractEmbeddedProjectFromPdfDoc(doc);
	} finally {
		doc.destroy();
	}
}

/** 透過 MuPDF WASM 在瀏覽器／Worker 解析 PDF：優先讀取本專案內嵌資料，否則回退 Encore PDF 解析。 */
export function parseEncorePdfBytesWithMupdf(pdfBytes: Uint8Array, sourceName = 'score.pdf'): JianpuProject {
	const embedded = extractEmbeddedProjectFromPdfBytesWithMupdf(pdfBytes);
	if (embedded) {
		return embedded;
	}
	const extract = extractPdfDocumentWithMupdf(pdfBytes);
	return parseEncorePdfExtractToProject(extract, sourceName);
}
