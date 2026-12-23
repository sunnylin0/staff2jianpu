import { zipSync } from 'fflate';
import mupdf, {
	type Device,
	type Font as MupdfFont,
	type PDFDocument,
	type Path as MupdfPath,
	type StrokeState,
} from 'mupdf';
import { EMBEDDED_PDF_FILENAME, injectProjectMetadataIntoSvg } from './embedded-project';
import type { ExportFormat, ExportRequestItem, ExportRequestPayload } from './score-export';
import {
	IDENTITY_AFFINE,
	affineAvgScale,
	applyAffine,
	inheritSvgStyle,
	parseSvgColor,
	parseSvgDimensions,
	parseSvgNumber,
	parseSvgTransform,
	parseSvgXml,
	svgArcToSegments,
	type Affine2D,
	type ColorPaint,
	type SvgNode,
} from './svg-xml';

export interface FontAssets {
	kai?: Uint8Array;
	sans?: Uint8Array;
}

export interface ExportBundleBytes {
	data: Uint8Array;
	mime: string;
	filename: string;
}

interface FontSlot {
	key: string;
	font: MupdfFont;
}

interface TextSegment {
	text: string;
	x: number | null;
	y: number | null;
	style: Record<string, string>;
}

interface TextRun {
	text: string;
	slot: FontSlot | null;
	width: number;
}

const PATH_TOKEN_RE = /[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g;
const KAPPA = 0.5522847498307936;
const textEncoder = new TextEncoder();

function isLetterCommand(tok: string): boolean {
	return /^[a-zA-Z]$/.test(tok);
}

/** 管理內建字型與懶載入開源中文字型的字元級分流與寬度快取。 */
class MupdfFontResolver {
	private readonly slots = new Map<string, FontSlot>();
	private readonly chainCache = new Map<string, FontSlot[]>();
	private readonly glyphCache = new Map<string, FontSlot | null>();
	private readonly widthCache = new Map<string, number>();

	constructor(fonts?: FontAssets) {
		this.registerBuiltin('helv', 'Helvetica');
		this.registerBuiltin('helv_b', 'Helvetica-Bold');
		this.registerBuiltin('helv_i', 'Helvetica-Oblique');
		this.registerBuiltin('helv_bi', 'Helvetica-BoldOblique');
		this.registerBuiltin('times', 'Times-Roman');
		this.registerBuiltin('times_b', 'Times-Bold');
		this.registerBuiltin('times_i', 'Times-Italic');
		this.registerBuiltin('times_bi', 'Times-BoldItalic');
		this.registerBuiltin('zh', 'zh-Hant');

		if (fonts?.kai && fonts.kai.byteLength > 0) {
			this.registerBytes('kai', 'Iansui', fonts.kai);
		}
		if (fonts?.sans && fonts.sans.byteLength > 0) {
			this.registerBytes('sans_tc', 'NotoSansTC', fonts.sans);
		}
	}

	private registerBuiltin(key: string, name: string): void {
		try {
			this.slots.set(key, { key, font: new mupdf.Font(name) });
		} catch {
			// 若個別內建字型不存在則跳過
		}
	}

	private registerBytes(key: string, name: string, bytes: Uint8Array): void {
		try {
			this.slots.set(key, { key, font: new mupdf.Font(name, bytes) });
		} catch {
			// 若外部字型載入失敗則自動退回內建 zh-Hant
		}
	}

	destroy(): void {
		for (const slot of this.slots.values()) {
			slot.font.destroy();
		}
		this.slots.clear();
		this.chainCache.clear();
		this.glyphCache.clear();
		this.widthCache.clear();
	}

	private chainFor(fontFamily: string, bold: boolean, italic: boolean): FontSlot[] {
		const cacheKey = `${fontFamily}|${bold ? 1 : 0}|${italic ? 1 : 0}`;
		const cached = this.chainCache.get(cacheKey);
		if (cached) return cached;

		const fam = fontFamily.toLowerCase();
		const keys: string[] = [];
		const timesKey = bold && italic ? 'times_bi' : bold ? 'times_b' : italic ? 'times_i' : 'times';
		const helvKey = bold && italic ? 'helv_bi' : bold ? 'helv_b' : italic ? 'helv_i' : 'helv';

		if (fam.includes('dfkai') || fam.includes('kaiti') || fam.includes('標楷') || fam.includes('楷')) {
			keys.push('kai', 'sans_tc', 'zh', timesKey);
		} else if (
			fam.includes('jhenghei') ||
			fam.includes('noto sans') ||
			fam.includes('正黑') ||
			fam.includes('黑體')
		) {
			keys.push('sans_tc', 'zh', 'kai', helvKey);
		} else if (fam.includes('times') || fam.trim().endsWith('serif')) {
			keys.push(timesKey, 'kai', 'sans_tc', 'zh');
		} else {
			keys.push(helvKey, 'sans_tc', 'zh', 'kai');
		}

		const seen = new Set<string>();
		const out: FontSlot[] = [];
		for (const k of keys) {
			if (seen.has(k)) continue;
			const slot = this.slots.get(k);
			if (slot) {
				seen.add(k);
				out.push(slot);
			}
		}
		this.chainCache.set(cacheKey, out);
		return out;
	}

	splitRuns(
		text: string,
		fontFamily: string,
		bold: boolean,
		italic: boolean,
	): Array<{ text: string; slot: FontSlot | null }> {
		if (!text) return [];
		const chain = this.chainFor(fontFamily, bold, italic);
		const fallbackSlot = chain[chain.length - 1] ?? null;
		const runs: Array<{ text: string; slot: FontSlot | null }> = [];
		let curSlot: FontSlot | null = null;
		let curIsVector = false;
		let buf = '';

		for (const ch of text) {
			const cp = ch.codePointAt(0) ?? 0;
			let chosen: FontSlot | null = null;
			let isVector = false;

			if (cp === 0x3000 || /\s/.test(ch)) {
				chosen = curSlot ?? chain[0] ?? null;
			} else {
				const gKey = `${fontFamily}|${bold ? 1 : 0}|${italic ? 1 : 0}|${cp}`;
				if (this.glyphCache.has(gKey)) {
					const cachedSlot = this.glyphCache.get(gKey) ?? null;
					if (cachedSlot === null) isVector = true;
					else chosen = cachedSlot;
				} else {
					for (const slot of chain) {
						if (slot.font.encodeCharacter(cp) !== 0) {
							chosen = slot;
							break;
						}
					}
					if (chosen === null) {
						if (cp === 0x266e) {
							isVector = true;
						} else {
							chosen = fallbackSlot;
						}
					}
					this.glyphCache.set(gKey, isVector ? null : chosen);
				}
			}

			const sameBucket =
				(isVector && curIsVector) ||
				(!isVector && !curIsVector && curSlot !== null && chosen !== null && chosen.key === curSlot.key);

			if (!sameBucket) {
				if (buf) {
					runs.push({ text: buf, slot: curIsVector ? null : curSlot });
				}
				curSlot = chosen;
				curIsVector = isVector;
				buf = ch;
			} else {
				buf += ch;
			}
		}

		if (buf) {
			runs.push({ text: buf, slot: curIsVector ? null : curSlot });
		}
		return runs;
	}

	measureWidth(slot: FontSlot | null, text: string, fontSize: number): number {
		if (!slot) return text.length * fontSize * 0.44;
		if (text.length <= 8) {
			const key = `${slot.key}|${text}|${fontSize}`;
			const cached = this.widthCache.get(key);
			if (cached !== undefined) return cached;
			const w = this.calcAdvanceWidth(slot.font, text, fontSize);
			if (this.widthCache.size < 4096) this.widthCache.set(key, w);
			return w;
		}
		return this.calcAdvanceWidth(slot.font, text, fontSize);
	}

	private calcAdvanceWidth(font: MupdfFont, text: string, fontSize: number): number {
		let total = 0;
		for (const ch of text) {
			const cp = ch.codePointAt(0) ?? 0;
			const gid = font.encodeCharacter(cp);
			total += font.advanceGlyph(gid) * fontSize;
		}
		return total;
	}
}

function buildStrokeState(style: Record<string, string>, strokeW: number): StrokeState {
	const capRaw = (style['stroke-linecap'] ?? '').trim().toLowerCase();
	const joinRaw = (style['stroke-linejoin'] ?? '').trim().toLowerCase();
	const lineCap = capRaw === 'round' ? 'Round' : capRaw === 'square' ? 'Square' : 'Butt';
	const lineJoin = joinRaw === 'round' ? 'Round' : joinRaw === 'bevel' ? 'Bevel' : 'Miter';
	return new mupdf.StrokeState({
		lineCap,
		lineJoin,
		lineWidth: strokeW,
		miterLimit: 10,
	});
}

function commitPath(
	dev: Device,
	path: MupdfPath,
	fill: ColorPaint | null,
	stroke: ColorPaint | null,
	style: Record<string, string>,
	strokeW: number,
	evenOdd: boolean,
): void {
	if (fill) {
		dev.fillPath(path, evenOdd, mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, fill.rgb, fill.alpha);
	}
	if (stroke) {
		const ss = buildStrokeState(style, strokeW);
		try {
			dev.strokePath(path, ss, mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, stroke.rgb, stroke.alpha);
		} finally {
			ss.destroy();
		}
	}
}

function drawQuadBezier(
	path: MupdfPath,
	xf: Affine2D,
	cx: number,
	cy: number,
	qx: number,
	qy: number,
	nx: number,
	ny: number,
): void {
	const c1x = cx + (2 / 3) * (qx - cx);
	const c1y = cy + (2 / 3) * (qy - cy);
	const c2x = nx + (2 / 3) * (qx - nx);
	const c2y = ny + (2 / 3) * (qy - ny);
	const [p1x, p1y] = applyAffine(xf, c1x, c1y);
	const [p2x, p2y] = applyAffine(xf, c2x, c2y);
	const [p3x, p3y] = applyAffine(xf, nx, ny);
	path.curveTo(p1x, p1y, p2x, p2y, p3x, p3y);
}

function drawSvgPathNode(
	dev: Device,
	dAttr: string,
	xf: Affine2D,
	fill: ColorPaint | null,
	stroke: ColorPaint | null,
	style: Record<string, string>,
	strokeW: number,
	evenOdd: boolean,
): void {
	if (!dAttr || (!fill && !stroke)) return;
	const tokens = dAttr.match(PATH_TOKEN_RE);
	if (!tokens || tokens.length === 0) return;

	const path = new mupdf.Path();
	let idx = 0;
	let cmd = '';
	let cx = 0;
	let cy = 0;
	let startX = 0;
	let startY = 0;
	let lastCtrlX: number | null = null;
	let lastCtrlY: number | null = null;
	let hasSubpath = false;

	const nextNum = (): number => {
		const v = Number(tokens[idx]);
		idx += 1;
		return Number.isFinite(v) ? v : 0;
	};

	const hasNum = (): boolean => idx < tokens.length && !isLetterCommand(tokens[idx]!);

	try {
		while (idx < tokens.length) {
			const tok = tokens[idx]!;
			if (isLetterCommand(tok)) {
				cmd = tok;
				idx += 1;
			} else if (!cmd) {
				break;
			}

			if (cmd === 'M' || cmd === 'm') {
				let first = true;
				while (hasNum()) {
					let nx = nextNum();
					let ny = nextNum();
					if (cmd === 'm') {
						nx += cx;
						ny += cy;
					}
					const [px, py] = applyAffine(xf, nx, ny);
					if (first) {
						path.moveTo(px, py);
						startX = nx;
						startY = ny;
						first = false;
						hasSubpath = true;
					} else {
						path.lineTo(px, py);
					}
					cx = nx;
					cy = ny;
				}
				lastCtrlX = null;
				lastCtrlY = null;
			} else if (cmd === 'L' || cmd === 'l') {
				while (hasNum()) {
					let nx = nextNum();
					let ny = nextNum();
					if (cmd === 'l') {
						nx += cx;
						ny += cy;
					}
					const [px, py] = applyAffine(xf, nx, ny);
					path.lineTo(px, py);
					cx = nx;
					cy = ny;
				}
				lastCtrlX = null;
				lastCtrlY = null;
			} else if (cmd === 'H' || cmd === 'h') {
				while (hasNum()) {
					const nx = nextNum() + (cmd === 'h' ? cx : 0);
					const [px, py] = applyAffine(xf, nx, cy);
					path.lineTo(px, py);
					cx = nx;
				}
				lastCtrlX = null;
				lastCtrlY = null;
			} else if (cmd === 'V' || cmd === 'v') {
				while (hasNum()) {
					const ny = nextNum() + (cmd === 'v' ? cy : 0);
					const [px, py] = applyAffine(xf, cx, ny);
					path.lineTo(px, py);
					cy = ny;
				}
				lastCtrlX = null;
				lastCtrlY = null;
			} else if (cmd === 'C' || cmd === 'c') {
				while (hasNum()) {
					let x1 = nextNum();
					let y1 = nextNum();
					let x2 = nextNum();
					let y2 = nextNum();
					let nx = nextNum();
					let ny = nextNum();
					if (cmd === 'c') {
						x1 += cx;
						y1 += cy;
						x2 += cx;
						y2 += cy;
						nx += cx;
						ny += cy;
					}
					const [p1x, p1y] = applyAffine(xf, x1, y1);
					const [p2x, p2y] = applyAffine(xf, x2, y2);
					const [p3x, p3y] = applyAffine(xf, nx, ny);
					path.curveTo(p1x, p1y, p2x, p2y, p3x, p3y);
					lastCtrlX = x2;
					lastCtrlY = y2;
					cx = nx;
					cy = ny;
				}
			} else if (cmd === 'S' || cmd === 's') {
				while (hasNum()) {
					let x2 = nextNum();
					let y2 = nextNum();
					let nx = nextNum();
					let ny = nextNum();
					if (cmd === 's') {
						x2 += cx;
						y2 += cy;
						nx += cx;
						ny += cy;
					}
					const x1 = lastCtrlX !== null ? 2 * cx - lastCtrlX : cx;
					const y1 = lastCtrlY !== null ? 2 * cy - lastCtrlY : cy;
					const [p1x, p1y] = applyAffine(xf, x1, y1);
					const [p2x, p2y] = applyAffine(xf, x2, y2);
					const [p3x, p3y] = applyAffine(xf, nx, ny);
					path.curveTo(p1x, p1y, p2x, p2y, p3x, p3y);
					lastCtrlX = x2;
					lastCtrlY = y2;
					cx = nx;
					cy = ny;
				}
			} else if (cmd === 'Q' || cmd === 'q') {
				while (hasNum()) {
					let qx = nextNum();
					let qy = nextNum();
					let nx = nextNum();
					let ny = nextNum();
					if (cmd === 'q') {
						qx += cx;
						qy += cy;
						nx += cx;
						ny += cy;
					}
					drawQuadBezier(path, xf, cx, cy, qx, qy, nx, ny);
					lastCtrlX = qx;
					lastCtrlY = qy;
					cx = nx;
					cy = ny;
				}
			} else if (cmd === 'T' || cmd === 't') {
				while (hasNum()) {
					let nx = nextNum();
					let ny = nextNum();
					if (cmd === 't') {
						nx += cx;
						ny += cy;
					}
					const qx: number = lastCtrlX !== null ? 2 * cx - lastCtrlX : cx;
					const qy: number = lastCtrlY !== null ? 2 * cy - lastCtrlY : cy;
					drawQuadBezier(path, xf, cx, cy, qx, qy, nx, ny);
					lastCtrlX = qx;
					lastCtrlY = qy;
					cx = nx;
					cy = ny;
				}
			} else if (cmd === 'A' || cmd === 'a') {
				while (hasNum()) {
					const rx = nextNum();
					const ry = nextNum();
					const rot = nextNum();
					const la = nextNum();
					const sw = nextNum();
					let nx = nextNum();
					let ny = nextNum();
					if (cmd === 'a') {
						nx += cx;
						ny += cy;
					}
					for (const [ax, ay] of svgArcToSegments(cx, cy, rx, ry, rot, Boolean(la), Boolean(sw), nx, ny)) {
						const [px, py] = applyAffine(xf, ax, ay);
						path.lineTo(px, py);
					}
					cx = nx;
					cy = ny;
				}
				lastCtrlX = null;
				lastCtrlY = null;
			} else if (cmd === 'Z' || cmd === 'z') {
				if (hasSubpath) {
					path.closePath();
					cx = startX;
					cy = startY;
				}
				lastCtrlX = null;
				lastCtrlY = null;
			} else {
				break;
			}
		}

		if (hasSubpath) {
			commitPath(dev, path, fill, stroke, style, strokeW, evenOdd);
		}
	} finally {
		path.destroy();
	}
}

function drawEllipsePath(
	dev: Device,
	cx: number,
	cy: number,
	rx: number,
	ry: number,
	xf: Affine2D,
	fill: ColorPaint | null,
	stroke: ColorPaint | null,
	style: Record<string, string>,
	strokeW: number,
): void {
	if (rx <= 0 || ry <= 0) return;
	const ox = rx * KAPPA;
	const oy = ry * KAPPA;
	const path = new mupdf.Path();
	try {
		const move = (x: number, y: number): void => {
			const [px, py] = applyAffine(xf, x, y);
			path.moveTo(px, py);
		};
		const curve = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void => {
			const [p1x, p1y] = applyAffine(xf, x1, y1);
			const [p2x, p2y] = applyAffine(xf, x2, y2);
			const [p3x, p3y] = applyAffine(xf, x3, y3);
			path.curveTo(p1x, p1y, p2x, p2y, p3x, p3y);
		};
		move(cx + rx, cy);
		curve(cx + rx, cy + oy, cx + ox, cy + ry, cx, cy + ry);
		curve(cx - ox, cy + ry, cx - rx, cy + oy, cx - rx, cy);
		curve(cx - rx, cy - oy, cx - ox, cy - ry, cx, cy - ry);
		curve(cx + ox, cy - ry, cx + rx, cy - oy, cx + rx, cy);
		path.closePath();
		commitPath(dev, path, fill, stroke, style, strokeW, false);
	} finally {
		path.destroy();
	}
}

/** 當字型皆缺 ♮ (U+266E) 時以向量線條補繪還原記號，回傳佔用寬度。 */
function drawNaturalFallback(dev: Device, x: number, y: number, fs: number, paint: ColorPaint): number {
	const w = fs * 0.44;
	const h = fs * 0.78;
	const lx = x + w * 0.28;
	const rx = x + w * 0.72;
	const top = y - h * 0.95;
	const midTop = y - h * 0.56;
	const midBot = y - h * 0.28;
	const bot = y + h * 0.1;
	const strokeW = Math.max(0.45, fs * 0.08);
	const path = new mupdf.Path();
	const ss = new mupdf.StrokeState({
		lineCap: 'Butt',
		lineJoin: 'Miter',
		lineWidth: strokeW,
		miterLimit: 10,
	});
	try {
		path.moveTo(lx, top);
		path.lineTo(lx, midBot);
		path.moveTo(rx, midTop);
		path.lineTo(rx, bot);
		path.moveTo(lx, midTop);
		path.lineTo(rx, midTop - fs * 0.06);
		path.moveTo(lx, midBot + fs * 0.06);
		path.lineTo(rx, midBot);
		dev.strokePath(path, ss, mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, paint.rgb, paint.alpha);
	} finally {
		ss.destroy();
		path.destroy();
	}
	return w;
}

function drawTextNode(
	dev: Device,
	elem: SvgNode,
	style: Record<string, string>,
	xf: Affine2D,
	resolver: MupdfFontResolver,
): void {
	const baseX = parseSvgNumber(elem.attrib['x'], 0);
	const baseY = parseSvgNumber(elem.attrib['y'], 0);
	const anchor = (style['text-anchor'] ?? 'start').trim().toLowerCase();
	const scaleAvg = affineAvgScale(xf);

	const segments: TextSegment[] = [];
	if (elem.text) segments.push({ text: elem.text, x: null, y: null, style });
	for (const child of elem.children) {
		if (child.tag === 'tspan') {
			const cStyle = inheritSvgStyle(child, style);
			const cx = 'x' in child.attrib ? parseSvgNumber(child.attrib['x'], baseX) : null;
			const cy = 'y' in child.attrib ? parseSvgNumber(child.attrib['y'], baseY) : null;
			if (child.text) segments.push({ text: child.text, x: cx, y: cy, style: cStyle });
		}
		if (child.tail) segments.push({ text: child.tail, x: null, y: null, style });
	}
	if (segments.length === 0) return;

	const hasPositionedTspan = segments.some((s) => s.x !== null);
	const prepared: Array<{ seg: TextSegment; runs: TextRun[] }> = [];
	let totalW = 0;

	for (const seg of segments) {
		const fs = parseSvgNumber(seg.style['font-size'], 12) * scaleAvg;
		const fw = (seg.style['font-weight'] ?? '').trim().toLowerCase();
		const isBold = fw === 'bold' || fw === '700' || fw === '800' || fw === '900';
		const isItalic = (seg.style['font-style'] ?? '').trim().toLowerCase() === 'italic';
		const rawRuns = resolver.splitRuns(seg.text, seg.style['font-family'] ?? 'Arial', isBold, isItalic);
		const runs: TextRun[] = rawRuns.map((r) => {
			const w = resolver.measureWidth(r.slot, r.text, fs);
			if (!hasPositionedTspan) totalW += w;
			return { text: r.text, slot: r.slot, width: w };
		});
		prepared.push({ seg, runs });
	}

	let [curX, curY] = applyAffine(xf, baseX, baseY);
	if (!hasPositionedTspan) {
		if (anchor === 'middle') curX -= totalW / 2;
		else if (anchor === 'end') curX -= totalW;
	}

	for (const { seg, runs } of prepared) {
		if (seg.x !== null || seg.y !== null) {
			const [px, py] = applyAffine(xf, seg.x ?? baseX, seg.y ?? baseY);
			const segW = runs.reduce((acc, r) => acc + r.width, 0);
			const segAnchor = (seg.style['text-anchor'] ?? anchor).trim().toLowerCase();
			curX = px - (segAnchor === 'middle' ? segW / 2 : segAnchor === 'end' ? segW : 0);
			curY = py;
		}

		const paint = applyAlphaStyle(parseSvgColor(seg.style['fill'] ?? '#111111'), seg.style, 'fill-opacity');
		if (!paint) {
			curX += runs.reduce((acc, r) => acc + r.width, 0);
			continue;
		}

		const fs = parseSvgNumber(seg.style['font-size'], 12) * scaleAvg;
		for (const run of runs) {
			if (!run.slot) {
				for (const _ of run.text) {
					void _;
					curX += drawNaturalFallback(dev, curX, curY, fs, paint);
				}
			} else {
				const txt = new mupdf.Text();
				try {
					txt.showString(run.slot.font, [fs, 0, 0, -fs, curX, curY], run.text);
					dev.fillText(txt, mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, paint.rgb, paint.alpha);
				} finally {
					txt.destroy();
				}
				curX += run.width;
			}
		}
	}
}

function applyAlphaStyle(
	paint: ColorPaint | null,
	style: Record<string, string>,
	specificKey: 'fill-opacity' | 'stroke-opacity',
): ColorPaint | null {
	if (!paint) return null;
	const groupOp = parseSvgNumber(style['opacity'], 1);
	const specOp = parseSvgNumber(style[specificKey], 1);
	const alpha = Math.max(0, Math.min(1, paint.alpha * groupOp * specOp));
	return alpha > 0 ? { rgb: paint.rgb, alpha } : null;
}

function renderSvgNode(
	dev: Device,
	elem: SvgNode,
	parentStyle: Record<string, string>,
	parentXf: Affine2D,
	resolver: MupdfFontResolver,
): void {
	const style = inheritSvgStyle(elem, parentStyle);
	const xf = parseSvgTransform(elem.attrib['transform'], parentXf);

	if (elem.tag === 'svg' || elem.tag === 'g') {
		for (const child of elem.children) {
			renderSvgNode(dev, child, style, xf, resolver);
		}
		return;
	}

	const fill = applyAlphaStyle(parseSvgColor(style['fill']), style, 'fill-opacity');
	const stroke = applyAlphaStyle(parseSvgColor(style['stroke']), style, 'stroke-opacity');
	const scaleAvg = affineAvgScale(xf);
	const strokeW = Math.max(0.1, parseSvgNumber(style['stroke-width'], 1) * scaleAvg);

	if (elem.tag === 'line') {
		if (!stroke) return;
		const [x1, y1] = applyAffine(
			xf,
			parseSvgNumber(elem.attrib['x1'], 0),
			parseSvgNumber(elem.attrib['y1'], 0),
		);
		const [x2, y2] = applyAffine(
			xf,
			parseSvgNumber(elem.attrib['x2'], 0),
			parseSvgNumber(elem.attrib['y2'], 0),
		);
		const path = new mupdf.Path();
		try {
			path.moveTo(x1, y1);
			path.lineTo(x2, y2);
			commitPath(dev, path, null, stroke, style, strokeW, false);
		} finally {
			path.destroy();
		}
	} else if (elem.tag === 'rect') {
		if (!fill && !stroke) return;
		const x = parseSvgNumber(elem.attrib['x'], 0);
		const y = parseSvgNumber(elem.attrib['y'], 0);
		const w = parseSvgNumber(elem.attrib['width'], 0);
		const h = parseSvgNumber(elem.attrib['height'], 0);
		if (w <= 0 || h <= 0) return;
		const path = new mupdf.Path();
		try {
			const [p1x, p1y] = applyAffine(xf, x, y);
			const [p2x, p2y] = applyAffine(xf, x + w, y);
			const [p3x, p3y] = applyAffine(xf, x + w, y + h);
			const [p4x, p4y] = applyAffine(xf, x, y + h);
			path.moveTo(p1x, p1y);
			path.lineTo(p2x, p2y);
			path.lineTo(p3x, p3y);
			path.lineTo(p4x, p4y);
			path.closePath();
			commitPath(dev, path, fill, stroke, style, strokeW, false);
		} finally {
			path.destroy();
		}
	} else if (elem.tag === 'circle') {
		if (!fill && !stroke) return;
		const cx = parseSvgNumber(elem.attrib['cx'], 0);
		const cy = parseSvgNumber(elem.attrib['cy'], 0);
		const r = parseSvgNumber(elem.attrib['r'], 0);
		drawEllipsePath(dev, cx, cy, r, r, xf, fill, stroke, style, strokeW);
	} else if (elem.tag === 'ellipse') {
		if (!fill && !stroke) return;
		const cx = parseSvgNumber(elem.attrib['cx'], 0);
		const cy = parseSvgNumber(elem.attrib['cy'], 0);
		const rx = parseSvgNumber(elem.attrib['rx'], 0);
		const ry = parseSvgNumber(elem.attrib['ry'], 0);
		drawEllipsePath(dev, cx, cy, rx, ry, xf, fill, stroke, style, strokeW);
	} else if (elem.tag === 'polyline' || elem.tag === 'polygon') {
		if ((elem.tag === 'polyline' && !stroke) || (!fill && !stroke)) return;
		const rawPts = (elem.attrib['points'] ?? '')
			.trim()
			.split(/[\s,]+/)
			.filter(Boolean)
			.map((p) => parseSvgNumber(p, 0));
		if (rawPts.length < 4) return;
		const path = new mupdf.Path();
		try {
			const [sx, sy] = applyAffine(xf, rawPts[0]!, rawPts[1]!);
			path.moveTo(sx, sy);
			for (let i = 2; i + 1 < rawPts.length; i += 2) {
				const [px, py] = applyAffine(xf, rawPts[i]!, rawPts[i + 1]!);
				path.lineTo(px, py);
			}
			if (elem.tag === 'polygon') path.closePath();
			commitPath(dev, path, elem.tag === 'polygon' ? fill : null, stroke, style, strokeW, false);
		} finally {
			path.destroy();
		}
	} else if (elem.tag === 'path') {
		const evenOdd = (style['fill-rule'] ?? '').trim().toLowerCase() === 'evenodd';
		drawSvgPathNode(dev, elem.attrib['d'] ?? '', xf, fill, stroke, style, strokeW, evenOdd);
	} else if (elem.tag === 'text') {
		drawTextNode(dev, elem, style, xf, resolver);
	}
}

function buildSubsetPdfDocument(svgs: string[], resolver: MupdfFontResolver): PDFDocument {
	if (svgs.length === 0) {
		throw new Error('至少需要一頁 SVG 才能輸出');
	}
	const parsedPages = svgs.map((svgText) => {
		const root = parseSvgXml(svgText);
		return { root, dimensions: parseSvgDimensions(root) };
	});
	const buf = new mupdf.Buffer();
	const dw = new mupdf.DocumentWriter(buf, 'pdf', '');
	let rawBytes: Uint8Array;
	try {
		const baseStyle: Record<string, string> = {
			fill: '#111111',
			stroke: 'none',
			'font-family': 'Arial, sans-serif',
			'font-size': '12',
		};
		for (const { root, dimensions } of parsedPages) {
			const [width, height] = dimensions;
			const dev = dw.beginPage([0, 0, width, height]);
			renderSvgNode(dev, root, baseStyle, IDENTITY_AFFINE, resolver);
			dw.endPage();
		}
		dw.close();
		// 立即複製 WASM 緩衝區，避免後續 WASM 配置造成底層 ArrayBuffer 失效
		rawBytes = new Uint8Array(buf.asUint8Array());
	} finally {
		dw.destroy();
		buf.destroy();
	}

	const doc = mupdf.Document.openDocument(rawBytes, 'application/pdf').asPDF();
	if (!doc) {
		throw new Error('無法建立 PDF 文件進行字型子集化');
	}
	doc.subsetFonts();
	return doc;
}

function safeFilename(name: string, fallback = 'score'): string {
	const cleaned = name
		// eslint-disable-next-line no-control-regex
		.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_')
		.replace(/^[ .]+|[ .]+$/g, '');
	return cleaned || fallback;
}

function mergeItemSvgs(item: ExportRequestItem): string[] {
	if (!item.staffSvgs || item.staffSvgs.length === 0) {
		return [...item.svgs];
	}
	const merged: string[] = [];
	for (let i = 0; i < item.svgs.length; i++) {
		merged.push(item.svgs[i]!);
		const staff = item.staffSvgs[i];
		if (staff) merged.push(staff);
	}
	for (let i = item.svgs.length; i < item.staffSvgs.length; i++) {
		const extra = item.staffSvgs[i];
		if (extra) merged.push(extra);
	}
	return merged;
}

function renderItemFiles(
	item: ExportRequestItem,
	fmt: ExportFormat,
	dpi: number,
	svgOutline: boolean,
	resolver: MupdfFontResolver,
): Array<{ filename: string; data: Uint8Array }> {
	const svgs = mergeItemSvgs(item);
	const base = safeFilename(item.name);

	if (fmt === 'svg' && !svgOutline) {
		for (const svgText of svgs) parseSvgXml(svgText);
		const maybeAttach = (svgText: string): string =>
			item.projectJson ? injectProjectMetadataIntoSvg(svgText, item.projectJson) : svgText;
		if (svgs.length === 1) {
			return [{ filename: `${base}.svg`, data: textEncoder.encode(maybeAttach(svgs[0]!)) }];
		}
		return svgs.map((svgText, idx) => ({
			filename: `${base}_p${String(idx + 1).padStart(2, '0')}.svg`,
			data: textEncoder.encode(maybeAttach(svgText)),
		}));
	}

	const doc = buildSubsetPdfDocument(svgs, resolver);
	try {
		if (fmt === 'pdf') {
			if (item.projectJson) {
				const now = new Date();
				const fs = doc.addEmbeddedFile(
					EMBEDDED_PDF_FILENAME,
					'application/json',
					textEncoder.encode(item.projectJson),
					now,
					now,
					false,
				);
				doc.insertEmbeddedFile(EMBEDDED_PDF_FILENAME, fs);
			}
			const outBuf = doc.saveToBuffer('compress,garbage=4');
			try {
				return [{ filename: `${base}.pdf`, data: new Uint8Array(outBuf.asUint8Array()) }];
			} finally {
				outBuf.destroy();
			}
		}

		const total = doc.countPages();
		const out: Array<{ filename: string; data: Uint8Array }> = [];
		const scale = dpi / 72;
		for (let i = 0; i < total; i++) {
			const page = doc.loadPage(i);
			const suffix = total === 1 ? '' : `_p${String(i + 1).padStart(2, '0')}`;
			try {
				if (fmt === 'svg') {
					const svgBuf = new mupdf.Buffer();
					const svgDw = new mupdf.DocumentWriter(svgBuf, 'svg', 'text=path');
					try {
						const sDev = svgDw.beginPage(page.getBounds());
						page.run(sDev, mupdf.Matrix.identity);
						svgDw.endPage();
						svgDw.close();
						const rawSvg = svgBuf.asString();
						const finalSvg = item.projectJson
							? injectProjectMetadataIntoSvg(rawSvg, item.projectJson)
							: rawSvg;
						out.push({
							filename: `${base}${suffix}.svg`,
							data: textEncoder.encode(finalSvg),
						});
					} finally {
						svgDw.destroy();
						svgBuf.destroy();
					}
				} else {
					const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false);
					try {
						const raw = fmt === 'jpg' ? pix.asJPEG(92) : pix.asPNG();
						out.push({
							filename: `${base}${suffix}.${fmt}`,
							data: new Uint8Array(raw),
						});
					} finally {
						pix.destroy();
					}
				}
			} finally {
				page.destroy();
			}
		}
		return out;
	} finally {
		doc.destroy();
	}
}

/** 透過 MuPDF WASM 將簡譜 SVG 頁面轉換為子集字型 PDF、點陣圖或外框 SVG（多檔自動打包為 .zip）。 */
export function exportBundleWithMupdf(payload: ExportRequestPayload, fonts?: FontAssets): ExportBundleBytes {
	if (!payload.items || payload.items.length === 0) {
		throw new Error('沒有可輸出的分部頁面');
	}
	const fmt = payload.format;
	if (fmt !== 'pdf' && fmt !== 'png' && fmt !== 'jpg' && fmt !== 'svg') {
		throw new Error(`不支援的輸出格式：${String(fmt)}`);
	}
	if (payload.dpi !== 150 && payload.dpi !== 300 && payload.dpi !== 600) {
		throw new Error('點陣圖解析度僅支援 150、300 或 600 dpi');
	}

	const resolver = new MupdfFontResolver(fonts);
	try {
		const allFiles: Array<{ filename: string; data: Uint8Array }> = [];
		const usedNames = new Set<string>();
		for (const item of payload.items) {
			for (const entry of renderItemFiles(item, fmt, payload.dpi, payload.svgOutline, resolver)) {
				let candidate = entry.filename;
				let seq = 2;
				while (usedNames.has(candidate)) {
					const dot = entry.filename.lastIndexOf('.');
					const stem = dot >= 0 ? entry.filename.slice(0, dot) : entry.filename;
					const ext = dot >= 0 ? entry.filename.slice(dot) : '';
					candidate = `${stem}_${seq}${ext}`;
					seq += 1;
				}
				usedNames.add(candidate);
				allFiles.push({ filename: candidate, data: entry.data });
			}
		}

		if (allFiles.length === 1) {
			const only = allFiles[0]!;
			const mimeMap: Record<ExportFormat, string> = {
				pdf: 'application/pdf',
				png: 'image/png',
				jpg: 'image/jpeg',
				svg: 'image/svg+xml',
			};
			return {
				data: only.data,
				mime: mimeMap[fmt],
				filename: only.filename,
			};
		}

		const entries: Record<string, Uint8Array> = {};
		for (const f of allFiles) {
			entries[f.filename] = f.data;
		}
		return {
			data: zipSync(entries),
			mime: 'application/zip',
			filename: `${safeFilename(payload.archiveName, 'jianpu_export')}.zip`,
		};
	} finally {
		resolver.destroy();
	}
}
