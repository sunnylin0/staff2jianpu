/** 演奏與裝飾記號：尺寸只在這裡定義，繪製、總高度與占寬都由此取得。 */
import { escapeXmlAttr as escapeXml } from '../selection-codec';
import { DEFAULT_NOTE_SIZE, svgColor } from '../styles';
import type { ElementStyle, NoteEvent } from '../types';

/** 各記號由中心到邊緣的寬度與占用的高度，為預設字級下的像素。 */
const MARK_SIZES = {
	staccato: { half: 1.8, height: 7 },
	tenuto: { half: 3.2, height: 5 },
	accent: { half: 3.2, height: 7.5 },
	marcato: { half: 3.5, height: 9.5 },
	fermata: { half: 5, height: 10 },
	trill: { half: 5, height: 10 },
	mordent: { half: 4, height: 8 },
	turn: { half: 3.5, height: 8 },
} as const;

type MarkName = keyof typeof MARK_SIZES;

/** 重音與保持音同時出現時，保持音緊貼在重音上方；`lineY` 為橫線與重音上緣的距離。 */
const ACCENT_TENUTO = { accentHeight: 6.5, tenutoHeight: 4, lineY: 2 };

/** 震音斜線：`base` 為第一條左端的高度，`slope` 為每條右端升高的距離。 */
const TREMOLO = { half: 3, base: 4, spacing: 2.4, slope: 2 };

/** 點選範圍左右各比記號多出的寬度。 */
const HIT_PADDING = 1;

const tremoloStrokes = (ev: NoteEvent): number => Math.min(4, Math.max(1, ev.tremolo));

/** 演奏記號相對於預設字級的倍率。 */
const markScale = (style: ElementStyle): number => Math.max(0.5, style.size / DEFAULT_NOTE_SIZE);

const hasMark = (ev: NoteEvent, name: MarkName): boolean =>
	ev.articulations.includes(name) || (ev.ornaments ?? []).includes(name);

/** 一個音符所有記號由中心到邊緣的最大寬度。 */
export function articulationHalfWidth(ev: NoteEvent, style: ElementStyle): number {
	const names = (Object.keys(MARK_SIZES) as MarkName[]).filter((name) => hasMark(ev, name));
	const halves = names.map((name) => MARK_SIZES[name].half);
	return Math.max(ev.tremolo > 0 ? TREMOLO.half : 0, ...halves) * markScale(style);
}

/** 使整組震音斜線落在符桿區段中央時的下緣。 */
export function tremoloBottom(
	stem: { top: number; bottom: number },
	ev: NoteEvent,
	style: ElementStyle,
): number {
	const toCenter = TREMOLO.base + TREMOLO.slope / 2 + ((tremoloStrokes(ev) - 1) * TREMOLO.spacing) / 2;
	return (stem.top + stem.bottom) / 2 + toCenter * markScale(style);
}

const px = (value: number): string => value.toFixed(1);

/** 以記號的中心與下緣為準，畫出各記號的圖形。 */
function createPen(centerX: number, style: ElementStyle) {
	const sc = markScale(style);
	const color = svgColor(style.color);
	const font = `font-family="${escapeXml(style.font)}"`;
	const italic = style.italic ? ' font-style="italic"' : '';
	const bold = style.bold ? ' font-weight="700"' : '';
	const strokeWidth = (width: number): number => Number((width * sc).toFixed(2));
	const x = (dx: number): string => px(centerX + dx * sc);
	const outline = (d: string, width: number, extra = ''): string =>
		`<path d="${d}" fill="none" stroke="${color}" stroke-width="${strokeWidth(width)}"${extra} />`;
	const text = (y: number, dy: number, size: number, attrs: string, content: string): string =>
		`<text x="${px(centerX)}" y="${px(y - dy * sc)}" text-anchor="middle" ${font} font-size="${px(size * sc)}"${attrs} fill="${color}">${content}</text>`;
	const heavy = bold || ' font-weight="700"';

	return {
		sc,
		/** 透明的點選範圍；`y` 為記號的下緣。 */
		hitRect: (y: number, half: number, height: number): string =>
			`<rect x="${x(-half - HIT_PADDING)}" y="${px(y - height * sc)}" width="${px((half + HIT_PADDING) * 2 * sc)}" height="${px(height * sc)}" fill="transparent" />`,
		tremolo: (y: number, strokes: number): string =>
			Array.from({ length: strokes }, (_, i) => {
				const y0 = y - (TREMOLO.base + i * TREMOLO.spacing) * sc;
				return `<line x1="${x(-TREMOLO.half)}" y1="${px(y0)}" x2="${x(TREMOLO.half)}" y2="${px(y0 - TREMOLO.slope * sc)}" stroke="${color}" stroke-width="${strokeWidth(0.9)}" />`;
			}).join(''),
		staccato: (y: number): string => {
			const { half } = MARK_SIZES.staccato;
			const top = px(y - 5.5 * sc);
			return `<polygon points="${x(-half)},${top} ${x(half)},${top} ${px(centerX)},${px(y - 1.5 * sc)}" fill="${color}" />`;
		},
		accent: (y: number): string => text(y, 1.5, 9, italic + heavy, '&gt;'),
		tenuto: (y: number, lineY = 2.5): string => {
			const { half } = MARK_SIZES.tenuto;
			const at = px(y - lineY * sc);
			return `<line x1="${x(-half)}" y1="${at}" x2="${x(half)}" y2="${at}" stroke="${color}" stroke-width="${strokeWidth(1)}" />`;
		},
		marcato: (y: number): string => {
			const { half } = MARK_SIZES.marcato;
			const [top, bottom] = [y - 8.5 * sc, y - 2 * sc];
			const d = `M ${x(-half)} ${px(bottom)} L ${px(centerX)} ${px(top)} L ${x(half)} ${px(bottom)}`;
			return outline(d, 1, ' stroke-linejoin="miter"');
		},
		fermata: (y: number): string => {
			const { half } = MARK_SIZES.fermata;
			const foot = px(y - 2.5 * sc);
			const d = `M ${x(-half)} ${foot} Q ${px(centerX)} ${px(y - 10 * sc)} ${x(half)} ${foot}`;
			const dot = `<circle cx="${px(centerX)}" cy="${px(y - 3.5 * sc)}" r="${strokeWidth(0.9)}" fill="${color}" />`;
			return outline(d, 0.9) + dot;
		},
		trill: (y: number): string => text(y, 2, 10, ` font-style="italic"${heavy}`, 'tr'),
		mordent: (y: number): string => {
			const step = MARK_SIZES.mordent.half / 2;
			const [up, down] = [-step, step].map((dy) => `l ${px(step * sc)} ${px(dy * sc)}`);
			return outline(`M ${x(-2 * step)} ${px(y - 4 * sc)} ${up} ${down} ${up} ${down}`, 0.8);
		},
		turn: (y: number): string => text(y, 2, 9.5, ` font-style="italic"${bold}`, '~'),
	};
}

/**
 * 由下往上繪製一個音符的震音、演奏記號與裝飾記號。
 *
 * @param bottomY 最下方記號的下緣
 * @param wrap 將單一記號包成可點選的群組；`attr` 為記號名稱
 * @returns 圖形，以及最上方記號的上緣
 */
export function renderArticulations(
	centerX: number,
	bottomY: number,
	ev: NoteEvent,
	style: ElementStyle,
	wrap: (inner: string, attr: string) => string = (inner) => inner,
): { svg: string; topY: number } {
	const pen = createPen(centerX, style);
	const parts: string[] = [];
	let topY = bottomY;
	/** 畫出一個記號與它的點選範圍，並往上移動 `height`。 */
	const push = (name: string, half: number, height: number, graphic: string): void => {
		parts.push(wrap(pen.hitRect(topY, half, height) + graphic, name));
		topY -= height * pen.sc;
	};
	const add = (name: MarkName): void => {
		if (!hasMark(ev, name)) return;
		const { half, height } = MARK_SIZES[name];
		push(name, half, height, pen[name](topY));
	};

	if (ev.tremolo > 0) {
		const strokes = tremoloStrokes(ev);
		push('tremolo', TREMOLO.half, TREMOLO.base + strokes * TREMOLO.spacing, pen.tremolo(topY, strokes));
	}
	add('staccato');
	if (hasMark(ev, 'accent') && hasMark(ev, 'tenuto')) {
		const { accentHeight, tenutoHeight, lineY } = ACCENT_TENUTO;
		push('accent', MARK_SIZES.accent.half, accentHeight, pen.accent(topY));
		push('tenuto', MARK_SIZES.tenuto.half, tenutoHeight, pen.tenuto(topY, lineY));
	} else {
		add('tenuto');
		add('accent');
	}
	for (const name of ['marcato', 'fermata', 'trill', 'mordent', 'turn'] as const) add(name);
	return { svg: parts.join(''), topY };
}
