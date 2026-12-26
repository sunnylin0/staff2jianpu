import { describe, expect, it } from 'vitest';
import { blankNonMusic, normalizeLyricLines, prepareAbcText } from './abc-text';

describe('blankNonMusic', () => {
	it('以空白取代註解與引號內的文字，長度與位置不變', () => {
		const text = 'C D "Am" E % note\nF';
		const out = blankNonMusic(text);
		expect(out).toHaveLength(text.length);
		expect(out).toBe(`C D ${' '.repeat(4)} E ${' '.repeat(6)}\nF`);
	});

	it('跳脫的百分號不是註解', () => {
		expect(blankNonMusic('C \\% D')).toBe('C \\% D');
	});
});

describe('prepareAbcText', () => {
	it('移除簡譜外掛的指令，並統一換行符號', () => {
		expect(prepareAbcText('X:1\r\n%%jianpu 1\r\nK:C\r\nC D')).toBe('X:1\nK:C\nC D');
	});
});

describe('normalizeLyricLines', () => {
	it('把 * 與延長線 _ 換成空白音節 ~', () => {
		expect(normalizeLyricLines('CDEF\nw: 一*二_')).toBe('CDEF\nw: 一 ~ 二 ~ ');
	});

	it('後面還有下一段歌詞時，補足到本段音樂的音符數', () => {
		const out = normalizeLyricLines('CDEF\nw: 一 二\nw: 甲');
		expect(out.split('\n')[1]).toBe('w: 一 二 ~ ~ ~ ~');
	});

	it('註解行會被移除，不會隔開相鄰的歌詞行', () => {
		expect(normalizeLyricLines('CDEF\nw: 一\n% 註解\nw: 甲').split('\n')).not.toContain('% 註解');
	});
});
