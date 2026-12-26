/** ABC 原文的文字前處理：不依賴 abcjs 的解析結果，可單獨測試。 */
import { separateVoiceField } from './abc';

/** 移除只給簡譜外掛的指令，並避開 abcjs 解析會出錯的寫法。 */
export function prepareAbcText(abcText: string): string {
	return abcText
		.replace(/\r\n?/g, '\n')
		.replace(/^\s*%%jianpu\b[^\n]*(?:\n|$)/gim, '')
		.trim()
		.split('\n')
		.map(separateVoiceField)
		.join('\n');
}

/**
 * 整理歌詞行，讓 abcjs 把每段歌詞對到正確的音與段號。
 *
 * - `*` 與延長線 `_` 換成空白音節 `~`：三者都占一個音符，但 abcjs 遇到前兩者時連休止符
 *   也算一格，會使後面的歌詞往前移。延長線目前不匯入，因此換掉不會遺失內容。
 * - 後面還有下一段時補足空白音節：abcjs 依各音已有幾個音節決定段號，前一段比音符短時，
 *   後面的音會少算一段。
 */
export function normalizeLyricLines(abcText: string): string {
	// 註解行會隔開相鄰的歌詞行，歌詞行尾的註解會吃掉補上的音節，因此先移除
	const lines = abcText
		.split('\n')
		.filter((line) => !/^%(?!%)/.test(line))
		.map((line) => (line.startsWith('w:') ? line.replace(/(?<!\\)%.*$/, '') : line));
	/** 這幾段歌詞所屬音樂的音符數上限。 */
	let noteLimit = 0;
	return lines
		.map((line, i) => {
			if (!line.startsWith('w:')) {
				const letters = line.match(/[A-Ga-g]/g)?.length ?? 0;
				noteLimit = lines[i - 1]?.startsWith('w:') ? letters : noteLimit + letters;
				return line;
			}
			const lyric = line.replace(/(?<!\\)[*_]/g, ' ~ ');
			const continues = lyric.trimEnd().endsWith('\\');
			return lines[i + 1]?.startsWith('w:') && !continues ? lyric + ' ~'.repeat(noteLimit) : lyric;
		})
		.join('\n');
}

/** 以空白取代註解與引號內的文字，保持其他文字的位置不變。 */
export function blankNonMusic(abcText: string): string {
	const blank = (text: string): string => ' '.repeat(text.length);
	return abcText.replace(/(?<!\\)%.*$/gm, blank).replace(/"[^"\n]*"/g, blank);
}
