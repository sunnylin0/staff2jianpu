/** 和弦名稱（如 `Am7`、`F#m`、`G/B`）的正規化、顯示與 MusicXML 對應。 */

/** 統一升降記號與空白寫法並去除頭尾空白；中間的空白用來隔開多個和弦，須原樣保留。空白內容回傳 `null`。 */
export function normalizeChordName(raw: string): string | null {
	const text = raw
		.replaceAll('♯', '#')
		.replaceAll('♭', 'b')
		.replaceAll('\u3000', '  ')
		.replace(/\s/g, ' ')
		.trim();
	return text || null;
}

/** 顯示用文字：`#` 與音名後的 `b` 改為升降記號。 */
export function formatChordName(name: string): string {
	return name
		.replaceAll('#', '♯')
		.replace(/(^|[/\s])([A-G])b/g, '$1$2♭')
		.replace(/b(?=\d)/g, '♭');
}

/** 將以兩個以上空白隔開的和弦名稱拆開，每段保留後面的空白，相接即為原文。 */
export function splitChordNames(text: string): string[] {
	return text.match(/\S(?:.*?\S)??(?: {2,}|$)/g) ?? [];
}

/** 來源沒有記錄空白時，同一音符上多個和弦名稱之間的間隔。 */
const DEFAULT_CHORD_GAP = ' '.repeat(8);

/** 將同一音符上的多個和弦名稱接成一段文字，已帶有間隔的段落照原樣相接。 */
export function joinChordNames(names: readonly string[]): string {
	return names.reduce((acc, name) => (!acc || acc.endsWith('  ') ? acc : acc + DEFAULT_CHORD_GAP) + name, '');
}

export interface ChordNameParts {
	root: string;
	rootAlter: number;
	/** 根音之後、轉位低音之前的文字，如 `m7`。 */
	suffix: string;
	bass?: { step: string; alter: number };
}

const ACCIDENTAL_ALTER: Record<string, number> = { '#': 1, b: -1 };

/** 拆出根音、性質與低音；不是以音名開頭（如 `N.C.`）時回傳 `null`。 */
export function parseChordName(name: string): ChordNameParts | null {
	const match = /^([A-G])([#b]?)(.*?)(?:\/([A-G])([#b]?))?$/.exec(name);
	if (!match) return null;
	return {
		root: match[1]!,
		rootAlter: ACCIDENTAL_ALTER[match[2]!] ?? 0,
		suffix: match[3]!,
		...(match[4] ? { bass: { step: match[4], alter: ACCIDENTAL_ALTER[match[5]!] ?? 0 } } : {}),
	};
}

/** MusicXML `<kind>` 與和弦性質的對應；同一種性質以先列出者為準。 */
const MUSICXML_KINDS: ReadonlyArray<readonly [kind: string, suffix: string]> = [
	['major', ''],
	['minor', 'm'],
	['dominant', '7'],
	['major-seventh', 'maj7'],
	['minor-seventh', 'm7'],
	['diminished', 'dim'],
	['augmented', 'aug'],
	['diminished-seventh', 'dim7'],
	['half-diminished', 'm7b5'],
	['augmented-seventh', 'aug7'],
	['major-minor', 'm(maj7)'],
	['major-sixth', '6'],
	['minor-sixth', 'm6'],
	['dominant-ninth', '9'],
	['major-ninth', 'maj9'],
	['minor-ninth', 'm9'],
	['dominant-11th', '11'],
	['dominant-13th', '13'],
	['suspended-second', 'sus2'],
	['suspended-fourth', 'sus4'],
	['power', '5'],
];

export function musicXmlKindToSuffix(kind: string): string {
	return MUSICXML_KINDS.find(([value]) => value === kind)?.[1] ?? '';
}

export function suffixToMusicXmlKind(suffix: string): string {
	return MUSICXML_KINDS.find(([, value]) => value === suffix)?.[0] ?? 'other';
}
