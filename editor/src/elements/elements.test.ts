import { describe, expect, it } from 'vitest';
import type { DurationValue, NoteEvent } from '../types';
import { BeatElement, type ElementPart } from './beat-element';
import { buildJianpuElements, type JianpuElement, type JianpuSizes } from './jianpu-builder';
import { layoutVoiceElements, measureVoiceWeight } from './spacing';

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
		expect(el.extent('chord')).toEqual({ left: 0, right: 0 });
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
		layoutVoiceElements(plain, 0, 60, SCALE);
		layoutVoiceElements(marked, 0, 60, SCALE);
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
		expect(layoutVoiceElements(marked, 0, 50, SCALE)).toEqual(layoutVoiceElements(plain, 0, 50, SCALE));
		expect(measureVoiceWeight(marked, SCALE)).toEqual(measureVoiceWeight(plain, SCALE));
	});
});
