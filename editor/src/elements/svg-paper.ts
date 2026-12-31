import { escapeXmlText } from '../xml';
import { estimateTextWidth } from './text-metrics';

type SvgAttrs = Record<string, string | number | undefined>;

/** 不依賴 DOM 的 SVG 節點，只提供 abcjs 繪圖程式會呼叫的 DOM 方法。 */
class PaperNode {
	readonly children: PaperNode[] = [];
	textContent = '';
	private readonly attrs = new Map<string, string>();

	constructor(private readonly tag: string) {}

	setAttribute(name: string, value: string | number): void {
		this.attrs.set(name, String(value));
	}

	getAttribute(name: string): string | null {
		return this.attrs.get(name) ?? null;
	}

	/** 輸出為 SVG 字串；屬性值與文字一律跳脫。 */
	toSvg(): string {
		const attrs = [...this.attrs].map(([k, v]) => ` ${k}="${escapeXmlText(v)}"`).join('');
		const inner = escapeXmlText(this.textContent) + this.children.map((c) => c.toSvg()).join('');
		return `<${this.tag}${attrs}>${inner}</${this.tag}>`;
	}
}

/**
 * 取代 abcjs 的 `write/svg.js`：將圖形收集成字串，讓五線譜與簡譜一樣可在 Worker 或 Node 中產生。
 */
export class SvgPaper {
	private readonly root = new PaperNode('g');
	private readonly openGroups: PaperNode[] = [];

	openGroup(options: { klass?: string; prepend?: boolean; [attr: string]: unknown } = {}): PaperNode {
		const el = new PaperNode('g');
		if (options.klass) el.setAttribute('class', options.klass);
		for (const key of ['fill', 'stroke', 'data-name']) {
			if (options[key]) el.setAttribute(key, String(options[key]));
		}
		this.insert(el, Boolean(options.prepend));
		this.openGroups.push(el);
		return el;
	}

	/** 關閉目前群組；沒有內容時移除並回傳 `null`，與 abcjs 相同。 */
	closeGroup(): PaperNode | null {
		const el = this.openGroups.pop();
		if (!el) return null;
		if (el.children.length > 0) return el;
		const siblings = this.current().children;
		siblings.splice(siblings.indexOf(el), 1);
		return null;
	}

	path(attrs: SvgAttrs): PaperNode {
		return this.addPath(attrs, false);
	}

	pathToBack(attrs: SvgAttrs): PaperNode {
		return this.addPath(attrs, true);
	}

	text(text: string, attrs: SvgAttrs): PaperNode {
		const el = new PaperNode('text');
		el.setAttribute('stroke', 'none');
		this.setAttributeOnElement(el, attrs);
		String(text)
			.split('\n')
			.forEach((line, i) => {
				const span = new PaperNode('tspan');
				span.setAttribute('x', attrs.x ?? 0);
				if (i > 0) span.setAttribute('dy', '1.2em');
				span.textContent = line;
				el.children.push(span);
			});
		this.insert(el, false);
		return el;
	}

	/** 沒有 DOM 可量測，改用與簡譜相同的字寬估算。 */
	getTextSize(text: string | number, attrs: SvgAttrs): { width: number; height: number } {
		const content = String(text ?? '');
		if (content.trim() === '') return { width: 0, height: 0 };
		const size = Number(attrs['font-size']);
		const lines = content.split('\n');
		return {
			width: Math.max(...lines.map((line) => estimateTextWidth(line, size))),
			height: lines.length * size * 1.2,
		};
	}

	setAttributeOnElement(el: PaperNode, attrs: SvgAttrs): void {
		for (const [key, value] of Object.entries(attrs)) {
			if (value !== undefined) el.setAttribute(key, value);
		}
	}

	toSvg(): string {
		return this.root.toSvg();
	}

	private addPath(attrs: SvgAttrs, toBack: boolean): PaperNode {
		const el = new PaperNode('path');
		const { path, klass, ...rest } = attrs;
		if (klass) el.setAttribute('class', klass);
		this.setAttributeOnElement(el, rest);
		if (path !== undefined) el.setAttribute('d', path);
		this.insert(el, toBack);
		return el;
	}

	private current(): PaperNode {
		return this.openGroups[this.openGroups.length - 1] ?? this.root;
	}

	/** 只有最外層元素能移到最底層，群組內一律依序加入，與 abcjs 相同。 */
	private insert(el: PaperNode, toBack: boolean): void {
		if (toBack && this.openGroups.length === 0) this.root.children.unshift(el);
		else this.current().children.push(el);
	}
}
