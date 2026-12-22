export interface SvgNode {
	tag: string;
	attrib: Record<string, string>;
	text: string;
	tail: string;
	children: SvgNode[];
}

export interface ColorPaint {
	rgb: [number, number, number];
	alpha: number;
}

/** 2D 仿射變換矩陣 [a, b, c, d, e, f]，對應 SVG CTM。 */
export type Affine2D = [number, number, number, number, number, number];

export const IDENTITY_AFFINE: Affine2D = [1, 0, 0, 1, 0, 0];

const MAX_SVG_BYTES = 20 * 1024 * 1024;

const NAMED_COLORS: Record<string, [number, number, number]> = {
	black: [0, 0, 0],
	white: [1, 1, 1],
	red: [1, 0, 0],
	green: [0, 0.5, 0],
	blue: [0, 0, 1],
	gray: [0.5, 0.5, 0.5],
	grey: [0.5, 0.5, 0.5],
};

const STYLE_KEYS = new Set([
	'fill',
	'stroke',
	'stroke-width',
	'stroke-linecap',
	'stroke-linejoin',
	'fill-rule',
	'fill-opacity',
	'stroke-opacity',
	'opacity',
	'font-family',
	'font-size',
	'font-weight',
	'font-style',
	'text-anchor',
]);

const ENTITY_MAP: Record<string, string> = {
	lt: '<',
	gt: '>',
	amp: '&',
	quot: '"',
	apos: "'",
};

export function decodeXmlEntities(raw: string): string {
	if (!raw.includes('&')) return raw;
	return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, body: string) => {
		if (body.startsWith('#x')) {
			const cp = Number.parseInt(body.slice(2), 16);
			return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
		}
		if (body.startsWith('#')) {
			const cp = Number.parseInt(body.slice(1), 10);
			return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
		}
		return ENTITY_MAP[body] ?? full;
	});
}

function localTagName(rawTag: string): string {
	const idx = rawTag.lastIndexOf(':');
	return idx >= 0 ? rawTag.slice(idx + 1) : rawTag;
}

/**
 * 解析純 SVG XML 字串為 ElementTree 模型（保留 text / children / tail），
 * 不依賴 DOMParser，可直接在 Web Worker 與 Node Vitest 執行。
 *
 * 注意：標籤與屬性名稱皆會透過 `localTagName()` 去除命名空間前綴（例如 `jianpu:project` 轉為 `project`，`xmlns:jianpu` 轉為 `jianpu`）。
 */
export function parseSvgXml(svgText: string): SvgNode {
	if (typeof svgText !== 'string' || !svgText.trim()) {
		throw new Error('SVG 內容不可為空');
	}
	if (new TextEncoder().encode(svgText).length > MAX_SVG_BYTES) {
		throw new Error('單頁 SVG 大小超出限制');
	}
	const head = svgText.slice(0, 4096).toLowerCase();
	if (head.includes('<!doctype') || head.includes('<!entity')) {
		throw new Error('禁止包含 DOCTYPE 或 ENTITY 宣告的 SVG');
	}

	const len = svgText.length;
	let pos = 0;
	const stack: SvgNode[] = [];
	let root: SvgNode | null = null;
	let lastClosed: SvgNode | null = null;

	const appendText = (chunk: string): void => {
		if (!chunk || stack.length === 0) return;
		const decoded = decodeXmlEntities(chunk);
		if (lastClosed) {
			lastClosed.tail += decoded;
		} else {
			stack[stack.length - 1]!.text += decoded;
		}
	};

	while (pos < len) {
		const lt = svgText.indexOf('<', pos);
		if (lt < 0) {
			if (stack.length > 0) appendText(svgText.slice(pos));
			break;
		}
		if (lt > pos) {
			const txt = svgText.slice(pos, lt);
			if (stack.length > 0) {
				appendText(txt);
			} else if (txt.trim()) {
				throw new Error('SVG XML 格式無效：根元素外部不可包含文字');
			}
		}

		if (svgText.startsWith('<!--', lt)) {
			const end = svgText.indexOf('-->', lt + 4);
			if (end < 0) throw new Error('SVG XML 格式無效：註解未閉合');
			pos = end + 3;
			continue;
		}
		if (svgText.startsWith('<?', lt)) {
			const end = svgText.indexOf('?>', lt + 2);
			if (end < 0) throw new Error('SVG XML 格式無效：處理指示未閉合');
			pos = end + 2;
			continue;
		}
		if (svgText.startsWith('<![CDATA[', lt)) {
			const end = svgText.indexOf(']]>', lt + 9);
			if (end < 0) throw new Error('SVG XML 格式無效：CDATA 未閉合');
			appendText(svgText.slice(lt + 9, end));
			pos = end + 3;
			continue;
		}
		if (svgText.startsWith('</', lt)) {
			const gt = svgText.indexOf('>', lt + 2);
			if (gt < 0) throw new Error('SVG XML 格式無效：結束標籤未閉合');
			const closeName = localTagName(svgText.slice(lt + 2, gt).trim());
			const top = stack.pop();
			if (!top || top.tag !== closeName) {
				throw new Error(`SVG XML 格式無效：標籤 </${closeName}> 未成對`);
			}
			lastClosed = top;
			pos = gt + 1;
			continue;
		}

		// 起始或自閉合標籤
		let cur = lt + 1;
		while (cur < len && !/[\s/>]/.test(svgText[cur]!)) cur += 1;
		const tag = localTagName(svgText.slice(lt + 1, cur));
		if (!tag) throw new Error('SVG XML 格式無效：空標籤名稱');

		const attrib: Record<string, string> = {};
		let selfClosing = false;
		while (cur < len) {
			while (cur < len && /\s/.test(svgText[cur]!)) cur += 1;
			if (cur >= len) throw new Error(`SVG XML 格式無效：標籤 <${tag}> 未閉合`);
			if (svgText[cur] === '/' && svgText[cur + 1] === '>') {
				selfClosing = true;
				cur += 2;
				break;
			}
			if (svgText[cur] === '>') {
				cur += 1;
				break;
			}
			const nameStart = cur;
			while (cur < len && !/[\s=/>]/.test(svgText[cur]!)) cur += 1;
			const rawAttr = svgText.slice(nameStart, cur);
			if (!rawAttr) throw new Error(`SVG XML 格式無效：標籤 <${tag}> 屬性錯誤`);
			while (cur < len && /\s/.test(svgText[cur]!)) cur += 1;
			let attrVal = '';
			if (svgText[cur] === '=') {
				cur += 1;
				while (cur < len && /\s/.test(svgText[cur]!)) cur += 1;
				const quote = svgText[cur];
				if (quote !== '"' && quote !== "'") {
					throw new Error(`SVG XML 格式無效：屬性 ${rawAttr} 缺少引號`);
				}
				cur += 1;
				const valStart = cur;
				const valEnd = svgText.indexOf(quote, valStart);
				if (valEnd < 0) throw new Error(`SVG XML 格式無效：屬性 ${rawAttr} 引號未閉合`);
				attrVal = decodeXmlEntities(svgText.slice(valStart, valEnd));
				cur = valEnd + 1;
			}
			attrib[localTagName(rawAttr)] = attrVal;
		}

		const node: SvgNode = { tag, attrib, text: '', tail: '', children: [] };
		if (stack.length === 0) {
			if (root) throw new Error('SVG XML 格式無效：僅允許單一根元素');
			root = node;
		} else {
			stack[stack.length - 1]!.children.push(node);
		}

		if (selfClosing) {
			lastClosed = node;
		} else {
			stack.push(node);
			lastClosed = null;
		}
		pos = cur;
	}

	if (stack.length > 0 || !root) {
		throw new Error('SVG XML 格式無效：標籤未完整閉合');
	}
	if (root.tag !== 'svg') {
		throw new Error('根節點必須為 <svg>');
	}
	return root;
}

export function parseSvgNumber(raw: string | undefined, fallback = 0): number {
	if (!raw) return fallback;
	const cleaned = raw.trim().replace(/(px|pt)$/i, '');
	const val = Number(cleaned);
	return Number.isFinite(val) ? val : fallback;
}

export function parseSvgDimensions(root: SvgNode): [number, number] {
	const vb = root.attrib['viewBox'];
	if (vb) {
		const nums = vb
			.trim()
			.split(/[\s,]+/)
			.filter(Boolean)
			.map((p) => parseSvgNumber(p, Number.NaN));
		if (
			nums.length === 4 &&
			Number.isFinite(nums[2]) &&
			Number.isFinite(nums[3]) &&
			nums[2]! > 0 &&
			nums[3]! > 0
		) {
			return [nums[2]!, nums[3]!];
		}
	}
	const w = parseSvgNumber(root.attrib['width'], 595);
	const h = parseSvgNumber(root.attrib['height'], 842);
	return [w > 0 ? w : 595, h > 0 ? h : 842];
}

export function parseSvgColor(raw: string | undefined): ColorPaint | null {
	if (!raw) return null;
	const val = raw.trim().toLowerCase();
	if (val === 'none' || val === 'transparent') return null;
	const named = NAMED_COLORS[val];
	if (named) return { rgb: named, alpha: 1 };
	if (val.startsWith('#')) {
		const hex = val.slice(1);
		if (/^[0-9a-f]{3,4}$/.test(hex)) {
			const r = Number.parseInt(hex[0]! + hex[0]!, 16) / 255;
			const g = Number.parseInt(hex[1]! + hex[1]!, 16) / 255;
			const b = Number.parseInt(hex[2]! + hex[2]!, 16) / 255;
			const a = hex.length === 4 ? Number.parseInt(hex[3]! + hex[3]!, 16) / 255 : 1;
			return a > 0 ? { rgb: [r, g, b], alpha: a } : null;
		}
		if (/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(hex)) {
			const r = Number.parseInt(hex.slice(0, 2), 16) / 255;
			const g = Number.parseInt(hex.slice(2, 4), 16) / 255;
			const b = Number.parseInt(hex.slice(4, 6), 16) / 255;
			const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
			return a > 0 ? { rgb: [r, g, b], alpha: a } : null;
		}
	}
	const rgbMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(val);
	if (rgbMatch) {
		const alpha = rgbMatch[4] !== undefined ? Math.max(0, Math.min(1, Number(rgbMatch[4]))) : 1;
		if (!Number.isFinite(alpha) || alpha <= 0) return null;
		return {
			rgb: [Number(rgbMatch[1]) / 255, Number(rgbMatch[2]) / 255, Number(rgbMatch[3]) / 255],
			alpha,
		};
	}
	return null;
}

export function concatAffine(a: Affine2D, b: Affine2D): Affine2D {
	return [
		a[0] * b[0] + a[2] * b[1],
		a[1] * b[0] + a[3] * b[1],
		a[0] * b[2] + a[2] * b[3],
		a[1] * b[2] + a[3] * b[3],
		a[0] * b[4] + a[2] * b[5] + a[4],
		a[1] * b[4] + a[3] * b[5] + a[5],
	];
}

export function applyAffine(m: Affine2D, x: number, y: number): [number, number] {
	return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

export function affineAvgScale(m: Affine2D): number {
	const sx = Math.hypot(m[0], m[1]);
	const sy = Math.hypot(m[2], m[3]);
	return (sx + sy) / 2;
}

export function parseSvgTransform(raw: string | undefined, parent: Affine2D): Affine2D {
	if (!raw) return parent;
	let cur = parent;
	const re = /(translate|scale|rotate|matrix)\s*\(([^)]*)\)/g;
	for (const match of raw.matchAll(re)) {
		const kind = match[1];
		const nums = (match[2] ?? '')
			.trim()
			.split(/[\s,]+/)
			.filter(Boolean)
			.map((p) => parseSvgNumber(p, 0));
		if (kind === 'translate' && nums.length >= 1) {
			cur = concatAffine(cur, [1, 0, 0, 1, nums[0]!, nums[1] ?? 0]);
		} else if (kind === 'scale' && nums.length >= 1) {
			const sx = nums[0]!;
			const sy = nums[1] ?? sx;
			cur = concatAffine(cur, [sx, 0, 0, sy, 0, 0]);
		} else if (kind === 'rotate' && nums.length >= 1) {
			const rad = (nums[0]! * Math.PI) / 180;
			const cos = Math.cos(rad);
			const sin = Math.sin(rad);
			if (nums.length >= 3) {
				const cx = nums[1]!;
				const cy = nums[2]!;
				cur = concatAffine(cur, [1, 0, 0, 1, cx, cy]);
				cur = concatAffine(cur, [cos, sin, -sin, cos, 0, 0]);
				cur = concatAffine(cur, [1, 0, 0, 1, -cx, -cy]);
			} else {
				cur = concatAffine(cur, [cos, sin, -sin, cos, 0, 0]);
			}
		} else if (kind === 'matrix' && nums.length === 6) {
			cur = concatAffine(cur, [nums[0]!, nums[1]!, nums[2]!, nums[3]!, nums[4]!, nums[5]!]);
		}
	}
	return cur;
}

export function inheritSvgStyle(elem: SvgNode, parent: Record<string, string>): Record<string, string> {
	const attrib = elem.attrib;
	const inlineCss = attrib['style'] ?? '';
	let hasOverride = Boolean(inlineCss);
	if (!hasOverride) {
		for (const key of STYLE_KEYS) {
			if (key in attrib) {
				hasOverride = true;
				break;
			}
		}
	}
	if (!hasOverride) return parent;
	const merged = { ...parent };
	for (const key of STYLE_KEYS) {
		if (key in attrib) merged[key] = attrib[key]!;
	}
	if (inlineCss) {
		for (const decl of inlineCss.split(';')) {
			const colon = decl.indexOf(':');
			if (colon < 0) continue;
			const prop = decl.slice(0, colon).trim().toLowerCase();
			if (STYLE_KEYS.has(prop)) {
				merged[prop] = decl.slice(colon + 1).trim();
			}
		}
	}
	return merged;
}

/** 依 SVG 橢圓弧參數化公式轉換為連續折線端點。 */
export function svgArcToSegments(
	x0: number,
	y0: number,
	rxIn: number,
	ryIn: number,
	phiDeg: number,
	largeArc: boolean,
	sweep: boolean,
	x1: number,
	y1: number,
): Array<[number, number]> {
	if ((x0 === x1 && y0 === y1) || rxIn === 0 || ryIn === 0) {
		return [[x1, y1]];
	}
	let rx = Math.abs(rxIn);
	let ry = Math.abs(ryIn);
	const phi = ((phiDeg % 360) * Math.PI) / 180;
	const cosP = Math.cos(phi);
	const sinP = Math.sin(phi);
	const dx2 = (x0 - x1) / 2;
	const dy2 = (y0 - y1) / 2;
	const x1p = cosP * dx2 + sinP * dy2;
	const y1p = -sinP * dx2 + cosP * dy2;
	const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
	if (lam > 1) {
		const s = Math.sqrt(lam);
		rx *= s;
		ry *= s;
	}
	const sign = largeArc === sweep ? -1 : 1;
	const num = Math.max(0, rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p);
	const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
	const coef = den > 1e-12 ? sign * Math.sqrt(num / den) : 0;
	const cxp = (coef * (rx * y1p)) / ry;
	const cyp = (coef * -(ry * x1p)) / rx;
	const cx = cosP * cxp - sinP * cyp + (x0 + x1) / 2;
	const cy = sinP * cxp + cosP * cyp + (y0 + y1) / 2;

	const vecAngle = (ux: number, uy: number, vx: number, vy: number): number => {
		const dot = ux * vx + uy * vy;
		const mag = Math.hypot(ux, uy) * Math.hypot(vx, vy);
		const ang = mag > 0 ? Math.acos(Math.max(-1, Math.min(1, dot / mag))) : 0;
		return ux * vy - uy * vx < 0 ? -ang : ang;
	};

	const t1 = vecAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
	let dt = vecAngle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
	if (!sweep && dt > 0) dt -= 2 * Math.PI;
	else if (sweep && dt < 0) dt += 2 * Math.PI;

	const steps = Math.max(4, Math.ceil(Math.abs(dt) / (Math.PI / 12)));
	const pts: Array<[number, number]> = [];
	for (let k = 1; k <= steps; k++) {
		const ang = t1 + dt * (k / steps);
		const ex = rx * Math.cos(ang);
		const ey = ry * Math.sin(ang);
		pts.push([cosP * ex - sinP * ey + cx, sinP * ex + cosP * ey + cy]);
	}
	return pts;
}
