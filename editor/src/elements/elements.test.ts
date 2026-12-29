import { describe, expect, it } from 'vitest';
import type { DurationValue, NoteEvent } from '../types';
import { BeatElement, type ElementPart } from './beat-element';
import { buildJianpuElements, type JianpuElement, type JianpuSizes } from './jianpu-builder';
import { MARKS, stackAbove, textMarkParts, type MarkBox } from './marks';
import { distributeWidths, layoutBeats, measureVoiceWeight, mergedBeatsWidth, naturalWidth } from './spacing';

const SIZES: JianpuSizes = { note: 12.5, chord: 12.5, accidental: 10.5, lyric: 9.5 };
const SCALE = { noteScale: 1, lyricSize: 9.5 };
const NATURAL = [0, 0, 0, 0, 0, 0, 0];

function ev(duration: DurationValue, extra: Partial<NoteEvent> = {}): NoteEvent {
	return {
		type: 'note',
		pitches: [{ step: 'C', octave: 4, alter: 0 }],
		duration,
		dots: 0,
		tuplet: null,
		tieStart: false,
		slurStart: [],
		slurEnd: [],
		articulations: [],
		tremolo: 0,
		techniques: [],
		lyrics: [],
		grace: false,
		...extra,
	};
}

const build = (events: NoteEvent[], sizes = SIZES): JianpuElement[] =>
	buildJianpuElements(events, 0, { octaveBase: 'C4', octaveShift: 0 }, NATURAL, sizes);

const part = (init: Partial<ElementPart>): ElementPart => ({
	kind: 'mark',
	dx: -4,
	width: 8,
	widthMode: 'both',
	layer: 'note',
	...init,
});

describe('BeatElement 占寬', () => {
	it('依占寬方式與圖層分開計算', () => {
		const el = new BeatElement(0, 15, [
			part({}),
			part({ dx: -10, width: 5, widthMode: 'left' }),
			part({ dx: 5, width: 3, widthMode: 'right' }),
			part({ dx: -30, width: 60, widthMode: 'none' }),
			part({ dx: -20, width: 40, layer: 'lyric' }),
		]);
		expect(el.extent('note')).toEqual({ left: 10, right: 8 });
		expect(el.extent('lyric')).toEqual({ left: 20, right: 20 });
		expect(el.extent('above')).toEqual({ left: 0, right: 0 });
	});
});

describe('簡譜元素', () => {
	it('延長線與長休止每拍各有起拍，倚音不占拍', () => {
		const elements = build([
			ev('8', { grace: true }),
			ev('2', { dots: 1 }),
			ev('2', { type: 'rest', pitches: [] }),
		]);
		expect(elements.map((el) => [el.kind, el.onset])).toEqual([
			['grace', 0],
			['note', 0],
			['dash', 192],
			['dash', 384],
			['rest0', 576],
			['rest0', 768],
		]);
	});

	it('放大音符時，升降記號與附點的占寬一起放大', () => {
		const sharp = ev('4', { dots: 1, pitches: [{ step: 'C', octave: 4, alter: 1 }] });
		const [small] = build([sharp]);
		const [large] = build([sharp], { note: 25, chord: 25, accidental: 21, lyric: 9.5 });
		expect(large!.extent('note').left).toBeCloseTo(small!.extent('note').left * 2);
		expect(large!.extent('note').right).toBeCloseTo(small!.extent('note').right * 2);
	});
});

describe('間距計算只依占寬資料', () => {
	it('未知種類的左側記號不需改計算流程，就能推開音符並增加斷行權重', () => {
		const makeVoice = (extra: ElementPart[]) =>
			[0, 48, 96].map((onset, i) => new BeatElement(onset, 9.8, i === 1 ? [part({}), ...extra] : [part({})]));
		const plain = makeVoice([]);
		const marked = makeVoice([part({ kind: 'arpeggio', dx: -18, width: 6, widthMode: 'left' })]);
		layoutBeats([plain], 0, 60, SCALE);
		layoutBeats([marked], 0, 60, SCALE);
		expect(plain[1]!.x - plain[0]!.x).toBeLessThan(23);
		// 前者右寬 4 + 間隙 1 + 左寬 18
		expect(marked[1]!.x - marked[0]!.x).toBeGreaterThanOrEqual(22.9);
		expect(measureVoiceWeight(marked, SCALE).total).toBeGreaterThan(measureVoiceWeight(plain, SCALE).total);
	});

	it('不占寬度的記號不影響間距', () => {
		const makeVoice = (extra: ElementPart[]) =>
			[0, 192].map((onset) => new BeatElement(onset, 15, [part({}), ...extra]));
		const plain = makeVoice([]);
		const marked = makeVoice([
			part({ kind: 'trill', dx: -40, width: 80, widthMode: 'none', layer: 'above' }),
		]);
		layoutBeats([plain], 0, 50, SCALE);
		layoutBeats([marked], 0, 50, SCALE);
		expect(marked.map((el) => el.x)).toEqual(plain.map((el) => el.x));
		expect(measureVoiceWeight(marked, SCALE)).toEqual(measureVoiceWeight(plain, SCALE));
	});
});

describe('拍點對齊', () => {
	const xAt = (voice: JianpuElement[], onset: number): number =>
		voice.find((el) => !el.isLeading && Math.abs(el.onset - onset) < 0.01)!.x;
	const quintuplet = { tuplet: { actual: 5, normal: 4, id: 'q' } };
	const triplet = { tuplet: { actual: 3, normal: 2, id: 't' } };

	it('單聲部沒有碰撞時，依時值權重等比分配', () => {
		const voice = build([ev('4', { dots: 1 }), ev('8'), ev('2')]);
		layoutBeats([voice], 10, 200, SCALE);
		// 權重 19、11.5、15、14；附點右側固定多留 2.8
		const unit = (200 - 2.8) / 59.5;
		const expected = [9.5 * unit, 24.75 * unit + 2.8, 38 * unit + 2.8, 52.5 * unit + 2.8];
		voice.forEach((el, i) => expect(el.x).toBeCloseTo(10 + expected[i]!, 6));
	});

	it('不同節奏的聲部在同一起拍有相同的 x，且依時間遞增', () => {
		const voices = [
			build([ev('4'), ev('2'), ev('4')]),
			build([...Array.from({ length: 5 }, () => ev('16', quintuplet)), ev('4'), ev('8'), ev('8'), ev('4')]),
			build([ev('8', triplet), ev('8', triplet), ev('8', triplet), ev('2', { dots: 1 })]),
		];
		layoutBeats(voices, 0, 240, SCALE);
		for (const onset of [0, 192, 384, 576]) {
			const xs = voices.map((voice) => xAt(voice, onset));
			expect(Math.max(...xs) - Math.min(...xs)).toBe(0);
		}
		const sorted = voices.flat().sort((a, b) => a.onset - b.onset);
		sorted.slice(1).forEach((el, i) => {
			const prev = sorted[i]!;
			if (el.onset - prev.onset > 0.01) expect(el.x).toBeGreaterThan(prev.x);
		});
		expect(Math.max(...sorted.map((el) => el.x))).toBeLessThan(240);
	});

	it('前倚音排在主音之前，不影響其他聲部對齊主音', () => {
		const upper = build([ev('4'), ev('16', { grace: true }), ev('4')]);
		const lower = build([ev('4'), ev('4')]);
		layoutBeats([upper, lower], 0, 80, SCALE);
		expect(upper[2]!.x).toBe(lower[1]!.x);
		expect(upper[1]!.x).toBeGreaterThan(upper[0]!.x);
		expect(upper[1]!.x).toBeLessThan(upper[2]!.x);
	});

	it('延長線之後接前倚音時，不誤判為跨聲部而多留距離', () => {
		// 雙附點全音符只畫部分延長線，最後一條延長線與下一個主音相隔超過一拍
		const voice = build([ev('1', { dots: 2 }), ev('16', { grace: true }), ev('4')]);
		const unit = layoutBeats([voice], 0, 400, SCALE);
		const [dash, grace, main] = voice.slice(-3) as [JianpuElement, JianpuElement, JianpuElement];
		expect(main.onset - dash.onset).toBeGreaterThan(192);
		expect(main.x - dash.x).toBeCloseTo(
			((dash.weight + main.weight) / 2) * unit + naturalWidth(grace, unit),
			6,
		);
	});

	it('歌詞跨過中間的拍點時仍保持最小距離', () => {
		const word = (text: string) => ({ lyrics: [{ verse: 1, text, syllabic: 'single' as const }] });
		const voice = build([ev('8', word('很長的歌詞')), ev('8'), ev('8', word('下一段歌詞')), ev('2')]);
		layoutBeats([voice, build([ev('4'), ev('4'), ev('4')])], 0, 130, SCALE);
		const needed = voice[0]!.extent('lyric').right + voice[2]!.extent('lyric').left;
		expect(voice[2]!.x - voice[0]!.x).toBeGreaterThanOrEqual(needed);
	});

	it('放不下時等比例壓縮，不超出小節', () => {
		const voices = [
			build(Array.from({ length: 16 }, () => ev('16'))),
			build([ev('4'), ev('4'), ev('4'), ev('4')]),
		];
		layoutBeats(voices, 5, 60, SCALE);
		expect(voices.flat().every((el) => el.x >= 5 && el.x <= 65)).toBe(true);
		expect(voices[1]![2]!.x).toBe(voices[0]![8]!.x);
	});
});

it('連音內的延長線不超過下一個音的起拍', () => {
	const elements = build([ev('2', { tuplet: { actual: 3, normal: 2, id: 'h' } }), ev('4')]);
	expect(elements.map((el) => el.onset)).toEqual([0, 128, 256]);
});

describe('最小寬', () => {
	it('最緊時相鄰數字仍不重疊，附點音符也計入數字本身', () => {
		const voice = build([ev('8'), ev('4', { dots: 1 }), ev('8'), ev('8')]);
		layoutBeats([voice], 0, mergedBeatsWidth([voice], 0, SCALE), SCALE);
		// 數字筆畫寬約為字級的 0.55 倍
		voice.slice(1).forEach((el, i) => expect(el.x - voice[i]!.x).toBeGreaterThan(12.5 * 0.55));
	});

	it('較大的和弦字級只影響和弦', () => {
		const sizes = { ...SIZES, chord: 26 };
		const width = (extra: Partial<NoteEvent>): number =>
			mergedBeatsWidth([build([ev('4', extra), ev('4', extra)], sizes)], 0, SCALE);
		const pitches = (['C', 'E'] as const).map((step) => ({ step, octave: 4, alter: 0 }));
		expect(width({})).toBe(mergedBeatsWidth([build([ev('4'), ev('4')])], 0, SCALE));
		expect(width({ type: 'chord', pitches })).toBeGreaterThan(26 * 0.55);
	});

	it('分配寬度時先滿足最小寬，其餘依權重分配', () => {
		const columns = [
			{ weight: 10, minWidth: 5 },
			{ weight: 10, minWidth: 60 },
			{ weight: 20, minWidth: 5 },
		];
		const widths = distributeWidths(columns, 200).widths;
		[140 / 3, 60, 280 / 3].forEach((width, i) => expect(widths[i]).toBeCloseTo(width, 6));
		expect(distributeWidths(columns, 400).widths).toEqual([100, 100, 200]);
		const squeezed = distributeWidths(columns, 35).widths;
		expect(squeezed).toEqual([2.5, 30, 2.5]);
	});
});

describe('連音權重', () => {
	const weightOf = (duration: DurationValue, actual?: number, normal?: number, dots = 0): number =>
		build([ev(duration, { dots, tuplet: actual && normal ? { actual, normal, id: 'w' } : null })]).reduce(
			(sum, el) => sum + el.weight,
			0,
		);

	it('依實際時值介於相鄰的一般時值之間', () => {
		// [記譜時值, 實際音數, 正常音數, 較短的一般時值, 較長的一般時值]
		const cases = [
			['4', 3, 2, '8', '4'],
			['8', 3, 2, '16', '8'],
			['16', 3, 2, '32', '16'],
			['16', 5, 4, '32', '16'],
			['16', 6, 4, '32', '16'],
			['16', 7, 4, '32', '16'],
			['8', 2, 3, '8', '4'],
		] as const;
		for (const [duration, actual, normal, shorter, longer] of cases) {
			const weight = weightOf(duration, actual, normal);
			expect(weight).toBeGreaterThan(weightOf(shorter));
			expect(weight).toBeLessThan(weightOf(longer));
		}
	});

	it('實際時值越短越窄，與一般時值相等時權重相同', () => {
		expect(weightOf('16', 7, 4)).toBeLessThan(weightOf('16', 6, 4));
		expect(weightOf('16', 6, 4)).toBeLessThan(weightOf('16', 5, 4));
		expect(weightOf('8', 4, 2)).toBeCloseTo(weightOf('16'), 10);
		expect(weightOf('4', 2, 1)).toBeCloseTo(weightOf('8'), 10);
	});

	it('延長線與長休止也隨連音縮放，極短音不小於三十二分', () => {
		expect(weightOf('2', 3, 2)).toBeLessThan(weightOf('2'));
		expect(weightOf('2', 3, 2)).toBeGreaterThan(weightOf('4'));
		const rest = build([ev('2', { type: 'rest', pitches: [], tuplet: { actual: 3, normal: 2, id: 'r' } })]);
		expect(rest.every((el) => el.weight < 15)).toBe(true);
		expect(weightOf('64', 3, 2)).toBe(weightOf('64'));
	});

	it('排版後三連音八分的間距小於一般八分', () => {
		const triplet = { tuplet: { actual: 3, normal: 2, id: 't' } };
		const voice = build([ev('8', triplet), ev('8', triplet), ev('8', triplet), ev('8'), ev('8'), ev('8')]);
		layoutBeats([voice], 0, 200, SCALE);
		expect(voice[1]!.x - voice[0]!.x).toBeLessThan(voice[5]!.x - voice[4]!.x);
	});
});

describe('記號登記表', () => {
	it('歌詞左右都占寬，和弦名稱與指法不占寬度', () => {
		expect(MARKS.lyric.widthMode).toBe('both');
		expect(MARKS.chordName.widthMode).toBe('none');
		expect(MARKS.technique.widthMode).toBe('none');
		const el = new BeatElement(0, 15, textMarkParts('technique', ['輪指'], 8.5));
		expect(el.parts[0]!.width).toBe(17);
		expect(el.extent('above')).toEqual({ left: 0, right: 0 });
		expect(textMarkParts('lyric', [], 9.5)).toEqual([]);
	});

	it('同一層的文字保持距離，不同高度的記號不互相推開', () => {
		const wide = '很長的文字';
		const beats = (first: ElementPart[], second: ElementPart[]): number => {
			const voice = [new BeatElement(0, 15, first), new BeatElement(192, 15, second)];
			layoutBeats([voice], 0, 120, SCALE);
			return voice[1]!.x - voice[0]!.x;
		};
		const lyric = textMarkParts('lyric', [wide + wide], 9.5);
		const chordName = textMarkParts('chordName', [wide + wide], 9.5);
		const accidental = part({ dx: -10, width: 5, widthMode: 'left' });
		const plain = beats([], []);
		expect(beats(lyric, lyric)).toBeGreaterThan(plain);
		expect(beats(chordName, chordName)).toBe(plain);

		const voice = [
			new BeatElement(0, 15, [part({}), ...lyric]),
			new BeatElement(192, 15, [part({}), accidental]),
		];
		// 歌詞再寬，也不影響到下一個音升降記號所需的距離
		layoutBeats([voice], 0, mergedBeatsWidth([voice], 0, SCALE), SCALE);
		expect(voice[1]!.x - voice[0]!.x).toBeCloseTo(4 + 1 + 10, 5);
	});

	it('重疊時往上錯開到第一個空位，不重疊時留在原處', () => {
		const occupied: MarkBox[] = [];
		const place = (left: number): number =>
			stackAbove(occupied, { left, right: left + 17, bottom: 0, height: 10 });
		expect([place(0), place(10), place(20), place(100)]).toEqual([0, -10, 0, 0]);
	});
});

describe('拍點寬度搜尋有上限', () => {
	it('寬度為 Infinity 時不會無限迴圈，回傳自然寬度且座標為有限值', () => {
		const voice = [0, 48, 96].map((onset) => new BeatElement(onset, 9.8, [part({})]));
		expect(layoutBeats([voice], 0, Infinity, SCALE)).toBe(0);
		for (const el of voice) expect(Number.isFinite(el.x)).toBe(true);
	});

	it('所有權重為 0 時無法拉伸，回傳自然寬度且不會無限迴圈', () => {
		const voice = [0, 48, 96].map((onset) => new BeatElement(onset, 0, [part({})]));
		expect(layoutBeats([voice], 0, 300, SCALE)).toBe(0);
		for (const el of voice) expect(Number.isFinite(el.x)).toBe(true);
	});
});
