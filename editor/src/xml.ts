export interface XmlNode {
	tag: string;
	attrib: Record<string, string>;
	text: string;
	tail: string;
	children: XmlNode[];
}

export interface XmlParseOptions {
	/** 嚴格模式會驗證標籤成對、未閉合引號／註解與單一根元素；寬鬆模式可容錯真實打譜軟體匯出。 */
	strict?: boolean;
	/** 是否允許開頭 `<!DOCTYPE`／`<!ENTITY` 宣告（SVG 輸出停用，MusicXML 啟用）。 */
	allowDoctype?: boolean;
	/** 是否以 `localTagName()` 剝除命名空間前綴（如 `jianpu:project` → `project`）。 */
	stripPrefix?: boolean;
	/** 是否記錄子標籤之後的相鄰文字至 `tail`（供 SVG `<text><tspan>` 混合內容使用）。 */
	trackTail?: boolean;
	/** 指定根元素名稱，不符時依 strict 或回傳邏輯處理。 */
	requiredRootTag?: string;
	/** 輸入位元組上限（超過時擲出錯誤）。 */
	maxBytes?: number;
	/** 嚴格模式錯誤訊息前綴。 */
	errorPrefix?: string;
	/** 實體解碼策略：保留未知實體或過濾控制／代理字元並清空未知實體。 */
	entityPolicy?: 'preserveUnknown' | 'strictText';
}

const NAMED_ENTITIES: Record<string, string> = {
	lt: '<',
	gt: '>',
	amp: '&',
	quot: '"',
	apos: "'",
};

/** 跳脫 XML 文字或雙引號屬性中的特殊字元。 */
export function escapeXmlText(value: string): string {
	return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function isValidEntityCodePoint(cp: number, strictText: boolean): boolean {
	if (!Number.isFinite(cp)) return false;
	if (strictText) {
		return cp >= 0x20 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) && cp < 0xfffe;
	}
	return cp > 0 && cp <= 0x10ffff;
}

/** 解碼 XML 字元實體與十六進位／十進位數字參考。 */
export function decodeXmlEntities(
	raw: string,
	entityPolicy: 'preserveUnknown' | 'strictText' = 'preserveUnknown',
): string {
	if (!raw.includes('&')) return raw;
	const strictText = entityPolicy === 'strictText';
	return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, body: string) => {
		if (body.startsWith('#x')) {
			const cp = Number.parseInt(body.slice(2), 16);
			if (isValidEntityCodePoint(cp, strictText)) return String.fromCodePoint(cp);
			return strictText ? '' : full;
		}
		if (body.startsWith('#')) {
			const cp = Number.parseInt(body.slice(1), 10);
			if (isValidEntityCodePoint(cp, strictText)) return String.fromCodePoint(cp);
			return strictText ? '' : full;
		}
		return NAMED_ENTITIES[body] ?? (strictText ? '' : full);
	});
}

/** 偵測 BOM 與空位元組樣態（支援無 BOM 的 UTF-16LE/BE）並將 XML 位元組解碼為字串。 */
export function decodeXmlBytes(bytes: Uint8Array): string {
	if (bytes.length >= 2) {
		if (bytes[0] === 0xff && bytes[1] === 0xfe) {
			return new TextDecoder('utf-16le').decode(bytes.subarray(2));
		}
		if (bytes[0] === 0xfe && bytes[1] === 0xff) {
			return new TextDecoder('utf-16be').decode(bytes.subarray(2));
		}
	}
	if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
		return new TextDecoder('utf-8').decode(bytes.subarray(3));
	}

	const sampleLen = Math.min(bytes.length, 128);
	if (sampleLen >= 8) {
		let evenNulls = 0;
		let oddNulls = 0;
		let pairs = 0;
		for (let i = 0; i + 1 < sampleLen; i += 2) {
			pairs += 1;
			if (bytes[i] === 0) evenNulls += 1;
			if (bytes[i + 1] === 0) oddNulls += 1;
		}
		if (pairs > 0 && oddNulls / pairs > 0.3 && evenNulls / pairs < 0.1) {
			return new TextDecoder('utf-16le').decode(bytes);
		}
		if (pairs > 0 && evenNulls / pairs > 0.3 && oddNulls / pairs < 0.1) {
			return new TextDecoder('utf-16be').decode(bytes);
		}
	}

	return new TextDecoder('utf-8').decode(bytes);
}

function localTagName(rawTag: string): string {
	const idx = rawTag.lastIndexOf(':');
	return idx >= 0 ? rawTag.slice(idx + 1) : rawTag;
}

function parseLenientAttributes(
	attrText: string,
	stripPrefix: boolean,
	entityPolicy: 'preserveUnknown' | 'strictText',
): Record<string, string> {
	const attrib: Record<string, string> = {};
	const len = attrText.length;
	let i = 0;
	while (i < len) {
		while (i < len && attrText.charCodeAt(i) <= 32) i += 1;
		if (i >= len) break;
		const nameStart = i;
		while (i < len) {
			const c = attrText.charCodeAt(i);
			if (c <= 32 || c === 61 /* = */) break;
			i += 1;
		}
		const rawName = attrText.slice(nameStart, i);
		const name = stripPrefix ? localTagName(rawName) : rawName;
		while (i < len && attrText.charCodeAt(i) <= 32) i += 1;
		if (i < len && attrText.charCodeAt(i) === 61) {
			i += 1;
			while (i < len && attrText.charCodeAt(i) <= 32) i += 1;
			const quote = attrText[i];
			if (quote === '"' || quote === "'") {
				i += 1;
				const valStart = i;
				const closeIdx = attrText.indexOf(quote, i);
				if (closeIdx >= 0) {
					attrib[name] = decodeXmlEntities(attrText.slice(valStart, closeIdx), entityPolicy);
					i = closeIdx + 1;
				} else {
					attrib[name] = decodeXmlEntities(attrText.slice(valStart), entityPolicy);
					break;
				}
			} else {
				const valStart = i;
				while (i < len && attrText.charCodeAt(i) > 32) i += 1;
				attrib[name] = decodeXmlEntities(attrText.slice(valStart, i), entityPolicy);
			}
		} else if (name) {
			attrib[name] = '';
		}
	}
	return attrib;
}

/**
 * 純 TypeScript 無 DOM XML 解析器：同時支援嚴格安全驗證（SVG）與容錯樹重建（MusicXML）。
 */
export function parseXml(xmlText: string, options: XmlParseOptions = {}): XmlNode | null {
	const strict = options.strict ?? false;
	const allowDoctype = options.allowDoctype ?? true;
	const stripPrefix = options.stripPrefix ?? false;
	const trackTail = options.trackTail ?? false;
	const entityPolicy = options.entityPolicy ?? 'preserveUnknown';
	const errPrefix = options.errorPrefix ?? 'XML 格式無效';

	if (typeof xmlText !== 'string' || !xmlText.trim()) {
		if (strict) throw new Error('XML 內容不可為空');
		return null;
	}
	if (options.maxBytes !== undefined && new TextEncoder().encode(xmlText).length > options.maxBytes) {
		throw new Error(`${errPrefix}：內容大小超出限制`);
	}
	if (!allowDoctype) {
		const head = xmlText.slice(0, 4096).toLowerCase();
		if (head.includes('<!doctype') || head.includes('<!entity')) {
			throw new Error('禁止包含 DOCTYPE 或 ENTITY 宣告');
		}
	}

	const normName = (name: string): string => (stripPrefix ? localTagName(name) : name);
	const len = xmlText.length;
	let pos = 0;
	const stack: XmlNode[] = [];
	let root: XmlNode | null = null;
	let lastClosed: XmlNode | null = null;

	const appendText = (chunk: string, requireNonBlank: boolean): void => {
		if (!chunk || stack.length === 0) return;
		if (requireNonBlank && !chunk.trim()) return;
		const decoded = decodeXmlEntities(chunk, entityPolicy);
		if (trackTail && lastClosed) {
			lastClosed.tail += decoded;
		} else {
			stack[stack.length - 1]!.text += decoded;
		}
	};

	while (pos < len) {
		const lt = xmlText.indexOf('<', pos);
		if (lt < 0) {
			if (stack.length > 0) appendText(xmlText.slice(pos), !strict);
			break;
		}
		if (lt > pos) {
			const txt = xmlText.slice(pos, lt);
			if (stack.length > 0) {
				appendText(txt, !strict);
			} else if (strict && txt.trim()) {
				throw new Error(`${errPrefix}：根元素外部不可包含文字`);
			}
		}

		if (xmlText.startsWith('<!--', lt)) {
			const end = xmlText.indexOf('-->', lt + 4);
			if (end < 0) {
				if (strict) throw new Error(`${errPrefix}：註解未閉合`);
				break;
			}
			pos = end + 3;
			continue;
		}
		if (xmlText.startsWith('<?', lt)) {
			const end = xmlText.indexOf('?>', lt + 2);
			if (end < 0) {
				if (strict) throw new Error(`${errPrefix}：處理指示未閉合`);
				break;
			}
			pos = end + 2;
			continue;
		}
		if (xmlText.startsWith('<![CDATA[', lt)) {
			const end = xmlText.indexOf(']]>', lt + 9);
			if (end < 0) {
				if (strict) throw new Error(`${errPrefix}：CDATA 未閉合`);
				break;
			}
			if (stack.length > 0) {
				const rawCdata = xmlText.slice(lt + 9, end);
				if (trackTail && lastClosed) {
					lastClosed.tail += decodeXmlEntities(rawCdata, entityPolicy);
				} else {
					stack[stack.length - 1]!.text += strict ? decodeXmlEntities(rawCdata, entityPolicy) : rawCdata;
				}
			}
			pos = end + 3;
			continue;
		}
		if (xmlText.startsWith('<!', lt)) {
			const bracketStart = xmlText.indexOf('[', lt + 2);
			const firstGt = xmlText.indexOf('>', lt + 2);
			if (bracketStart >= 0 && (firstGt < 0 || bracketStart < firstGt)) {
				const bracketEnd = xmlText.indexOf(']>', bracketStart);
				pos = bracketEnd >= 0 ? bracketEnd + 2 : firstGt >= 0 ? firstGt + 1 : len;
			} else {
				pos = firstGt >= 0 ? firstGt + 1 : len;
			}
			continue;
		}

		if (xmlText.startsWith('</', lt)) {
			const gt = xmlText.indexOf('>', lt + 2);
			if (gt < 0) {
				if (strict) throw new Error(`${errPrefix}：結束標籤未閉合`);
				break;
			}
			const closeName = normName(xmlText.slice(lt + 2, gt).trim());
			if (strict) {
				const top = stack.pop();
				if (!top || top.tag !== closeName) {
					throw new Error(`${errPrefix}：標籤 </${closeName}> 未成對`);
				}
				lastClosed = top;
			} else {
				while (stack.length > 0) {
					const popped = stack.pop()!;
					lastClosed = popped;
					if (popped.tag === closeName) break;
				}
			}
			pos = gt + 1;
			continue;
		}

		if (strict) {
			let cur = lt + 1;
			while (cur < len && !/[\s/>]/.test(xmlText[cur]!)) cur += 1;
			const tag = normName(xmlText.slice(lt + 1, cur));
			if (!tag) throw new Error(`${errPrefix}：空標籤名稱`);

			const attrib: Record<string, string> = {};
			let selfClosing = false;
			while (cur < len) {
				while (cur < len && /\s/.test(xmlText[cur]!)) cur += 1;
				if (cur >= len) throw new Error(`${errPrefix}：標籤 <${tag}> 未閉合`);
				if (xmlText[cur] === '/' && xmlText[cur + 1] === '>') {
					selfClosing = true;
					cur += 2;
					break;
				}
				if (xmlText[cur] === '>') {
					cur += 1;
					break;
				}
				const nameStart = cur;
				while (cur < len && !/[\s=/>]/.test(xmlText[cur]!)) cur += 1;
				const rawAttr = xmlText.slice(nameStart, cur);
				if (!rawAttr) throw new Error(`${errPrefix}：標籤 <${tag}> 屬性錯誤`);
				while (cur < len && /\s/.test(xmlText[cur]!)) cur += 1;
				let attrVal = '';
				if (xmlText[cur] === '=') {
					cur += 1;
					while (cur < len && /\s/.test(xmlText[cur]!)) cur += 1;
					const quote = xmlText[cur];
					if (quote !== '"' && quote !== "'") {
						throw new Error(`${errPrefix}：屬性 ${rawAttr} 缺少引號`);
					}
					cur += 1;
					const valStart = cur;
					const valEnd = xmlText.indexOf(quote, valStart);
					if (valEnd < 0) throw new Error(`${errPrefix}：屬性 ${rawAttr} 引號未閉合`);
					attrVal = decodeXmlEntities(xmlText.slice(valStart, valEnd), entityPolicy);
					cur = valEnd + 1;
				}
				attrib[normName(rawAttr)] = attrVal;
			}

			const node: XmlNode = { tag, attrib, text: '', tail: '', children: [] };
			if (stack.length === 0) {
				if (root) throw new Error(`${errPrefix}：僅允許單一根元素`);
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
			continue;
		}

		// 寬鬆標籤掃描：避開引號內 '>'，容錯缺引號或自閉合形式
		let scan = lt + 1;
		let quoteChar = '';
		while (scan < len) {
			const ch = xmlText[scan]!;
			if (quoteChar) {
				if (ch === quoteChar) quoteChar = '';
			} else if (ch === '"' || ch === "'") {
				quoteChar = ch;
			} else if (ch === '>') {
				break;
			}
			scan += 1;
		}
		if (scan >= len) break;

		const inner = xmlText.slice(lt + 1, scan).trim();
		pos = scan + 1;
		if (!inner) continue;

		const selfClosing = inner.endsWith('/');
		const cleanInner = selfClosing ? inner.slice(0, -1).trim() : inner;
		let ws = 0;
		while (ws < cleanInner.length && cleanInner.charCodeAt(ws) > 32) ws += 1;
		const tag = normName(cleanInner.slice(0, ws));
		if (!tag) continue;
		const attrPart = cleanInner.slice(ws);

		const node: XmlNode = {
			tag,
			attrib: attrPart ? parseLenientAttributes(attrPart, stripPrefix, entityPolicy) : {},
			text: '',
			tail: '',
			children: [],
		};
		if (stack.length > 0) {
			stack[stack.length - 1]!.children.push(node);
		} else if (!root) {
			root = node;
		}
		if (!selfClosing) {
			stack.push(node);
		}
	}

	if (strict) {
		if (stack.length > 0 || !root) {
			throw new Error(`${errPrefix}：標籤未完整閉合`);
		}
		if (options.requiredRootTag && root.tag !== options.requiredRootTag) {
			throw new Error(`根節點必須為 <${options.requiredRootTag}>`);
		}
	}
	return root;
}

export function findChild(node: XmlNode, tag: string): XmlNode | undefined {
	return node.children.find((c) => c.tag === tag);
}

export function findChildren(node: XmlNode, tag: string): XmlNode[] {
	return node.children.filter((c) => c.tag === tag);
}

export function childText(node: XmlNode, tag: string): string {
	return (findChild(node, tag)?.text ?? '').trim();
}
