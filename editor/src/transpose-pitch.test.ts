import { describe, expect, it } from 'vitest';
import { transposePitch } from './theory';
import type { CanonicalPitch } from './types';

const p = (step: CanonicalPitch['step'], alter = 0, octave = 4): CanonicalPitch => ({ step, octave, alter });

/** 依 `1=D` 的調號：F# C#；`1=G`：F#；`1=F`：Bb。 */
const KEY_D = 2;
const KEY_G = 1;

describe('升降音的拼寫（票 03，S1）', () => {
	it('D 調中 G 升半音得 #G（G 不在音階內，用 #）', () => {
		expect(transposePitch(p('G'), 1, KEY_D)).toEqual(p('G', 1));
	});

	it('D 調中音階內的音升半音，音階外的音用 #（D E F# G → #D #E G #G）', () => {
		const pitches = [p('D'), p('E'), p('F', 1), p('G')];
		expect(pitches.map((x) => transposePitch(x, 1, KEY_D))).toEqual([
			p('D', 1),
			p('E', 1),
			p('G'),
			p('G', 1),
		]);
	});

	it('G 調升半音：D E F# G → #D #E G #G（與你的例子一致）', () => {
		const pitches = [p('D'), p('E'), p('F', 1), p('G')];
		expect(pitches.map((x) => transposePitch(x, 1, KEY_G))).toEqual([
			p('D', 1),
			p('E', 1),
			p('G'),
			p('G', 1),
		]);
	});

	it('D 調中原始 D E F# G 降全音 → C D E F（與你確認的例子一致）', () => {
		const pitches = [p('D'), p('E'), p('F', 1), p('G')];
		expect(pitches.map((x) => transposePitch(x, -2, KEY_D))).toEqual([p('C'), p('D'), p('E'), p('F')]);
	});

	it('降半音時音階外的音用 b 拼寫（D 調中 E 降半音為 Eb）', () => {
		expect(transposePitch(p('E'), -1, KEY_D)).toEqual(p('E', -1));
	});

	it('E# 降半音為 E，E 在 D 調音階內，用調號拼寫', () => {
		expect(transposePitch(p('E', 1), -1, KEY_D)).toEqual(p('E'));
	});

	it('音階內的音若結果仍在音階內，使用調號拼寫（C# 升半音為 D，D 在 D 調內）', () => {
		expect(transposePitch(p('C', 1), 1, KEY_D)).toEqual(p('D'));
	});

	it('八度正確跟著音高移動（B4 升半音為 C5）', () => {
		expect(transposePitch(p('B', 0, 4), 1, 0)).toEqual(p('C', 0, 5));
	});
});
