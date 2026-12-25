/** 速度標示：拍子單位的音符、等號與每分鐘拍數。 */
import { DURATION_QUARTER_BEATS } from '../theory';
import type { GlobalMeasure } from '../types';
import { estimateTextWidth } from './text-metrics';

type Tempo = NonNullable<GlobalMeasure['tempo']>;

/** 字型普遍都有的音符字元；其他拍子單位以圖形繪製。 */
const NOTE_CHARS: Record<string, string> = { '4': '♩', '8': '♪' };

/** 圖形音符的寬度，相對於字級。 */
const GLYPH_WIDTH = 0.62;

/** 拆出拍子單位的時值與附點；無法辨識時當作四分音符。 */
function parseBeat(beat: string): { base: string; dots: string } {
	const [, name = '', dots = ''] = /^([^.]*)(\.{0,2})/.exec(beat.trim())!;
	return { base: name in DURATION_QUARTER_BEATS ? name : '4', dots };
}

/** 以圖形繪製一個音符，基線與文字相同。 */
function noteGlyph(base: string, x: number, y: number, size: number, color: string): string {
	const at = (dx: number, dy: number): string =>
		`${(x + dx * size).toFixed(2)} ${(y + dy * size).toFixed(2)}`;
	const hollow = base === '1' || base === '2';
	const paint = `fill="${hollow ? 'none' : color}" stroke="${color}" stroke-width="${(size * 0.07).toFixed(2)}"`;
	const head = `<path d="M ${at(0.04, -0.08)} C ${at(0.04, -0.3)} ${at(0.4, -0.38)} ${at(0.4, -0.18)} C ${at(0.4, 0.04)} ${at(0.04, 0.12)} ${at(0.04, -0.08)} Z" ${paint} />`;
	if (base === '1') return head;
	const flags = Math.max(0, Math.log2(Number(base)) - 2);
	const lines = [`M ${at(0.4, -0.18)} L ${at(0.4, -0.92)}`];
	for (let i = 0; i < flags; i += 1) {
		const top = -0.92 + i * 0.16;
		lines.push(`M ${at(0.4, top)} L ${at(0.6, top + 0.2)}`);
	}
	return `${head}<path d="${lines.join(' ')}" fill="none" stroke="${color}" stroke-width="${(size * 0.07).toFixed(2)}" />`;
}

/** 拆成音符字元與其餘文字；沒有對應字元時 `char` 為空字串。 */
function tempoParts(tempo: Tempo): { base: string; char: string; rest: string } {
	const { base, dots } = parseBeat(tempo.beat);
	return { base, char: NOTE_CHARS[base] ?? '', rest: `${dots} = ${tempo.bpm}` };
}

/** 估計速度標示的寬度。 */
export function tempoMarkWidth(tempo: Tempo, size: number): number {
	const { char, rest } = tempoParts(tempo);
	return estimateTextWidth(char + rest, size) + (char ? 0 : GLYPH_WIDTH * size);
}

/**
 * 繪製速度標示。
 *
 * @param textAttrs 文字的字型、字級與顏色屬性
 * @param size 字級，用來決定圖形音符的大小
 * @param color 圖形音符的顏色
 */
export function renderTempoMark(
	tempo: Tempo,
	x: number,
	y: number,
	{ textAttrs, size, color }: { textAttrs: string; size: number; color: string },
): string {
	const { base, char, rest } = tempoParts(tempo);
	const text = (left: number, content: string): string =>
		`<text x="${left.toFixed(1)}" y="${Number(y.toFixed(1))}" ${textAttrs}>${content}</text>`;
	if (char) return text(x, char + rest);
	return `<g class="tempo-note" data-beat="${base}">${noteGlyph(base, x, y, size, color)}</g>${text(x + GLYPH_WIDTH * size, rest)}`;
}
