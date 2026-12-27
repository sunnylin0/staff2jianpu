import type { JianpuProject, Part } from './types';

/** 分部第一聲部所有音符歌詞用到的最大節號；沒有歌詞時為 0。 */
const usedLyricRows = (part: Part): number =>
	Math.max(
		0,
		...part.measures.flatMap((m) =>
			(m.voices[0]?.events ?? []).flatMap((ev) => ev.lyrics.map((ly) => ly.verse)),
		),
	);

/** 單一分部最多保留的歌詞行數，避免來路不明的專案檔撐出過高的版面。 */
const MAX_LYRIC_ROWS = 32;

/** 分部保存的歌詞行數；缺值、非數字或超出範圍時修正為合理的整數。 */
export function storedLyricRows(part: Part): number {
	const n = part.lyricRowCount;
	return typeof n === 'number' && Number.isFinite(n)
		? Math.min(Math.max(Math.floor(n), 0), MAX_LYRIC_ROWS)
		: 0;
}

/** 分部實際的歌詞行數：保存的行數與已用的最大節號取較大者。 */
export function partLyricRowCount(part: Part): number {
	return Math.max(storedLyricRows(part), usedLyricRows(part));
}

/** 指定的歌詞行（節號，從 1 起）是否有任何歌詞。 */
function lyricRowHasContent(part: Part, row: number): boolean {
	return part.measures.some((m) =>
		(m.voices[0]?.events ?? []).some((ev) => ev.lyrics.some((ly) => ly.verse === row)),
	);
}

/** 指定分部第 verse 組歌詞是否顯示於總譜與分部檢視。 */
export function isLyricRowVisible(part: Part, verse: number): boolean {
	return part.showLyricsInScore !== false && !(part.hiddenLyricRows ?? []).includes(verse);
}

/**
 * 設定指定分部第 verse 組歌詞的顯示。舊的整體關閉（showLyricsInScore 為 false）會先展開成每組的隱藏設定。
 * 組號超出範圍或狀態沒有改變時回傳 false。
 */
export function setLyricRowVisibleCommand(
	project: JianpuProject,
	partIdx: number,
	verse: number,
	visible: boolean,
): boolean {
	const part = project.parts[partIdx];
	if (!part || !Number.isInteger(verse) || verse < 1) return false;
	const rows = partLyricRowCount(part);
	if (verse > rows) return false;
	const legacyOff = part.showLyricsInScore === false;
	if (legacyOff) {
		part.showLyricsInScore = true;
		part.hiddenLyricRows = Array.from({ length: rows }, (_, i) => i + 1);
	}
	const hidden = new Set(part.hiddenLyricRows ?? []);
	const changed = legacyOff || hidden.has(verse) === visible;
	if (visible) hidden.delete(verse);
	else hidden.add(verse);
	part.hiddenLyricRows = [...hidden].sort((a, b) => a - b);
	return changed;
}

/**
 * 渲染用的專案：依各分部的歌詞顯示設定移除隱藏組的歌詞，並把歌詞行數收到最後一組可見的歌詞。
 * 沒有任何隱藏設定時原樣回傳，不複製。
 */
export function projectWithLyricVisibility(project: JianpuProject): JianpuProject {
	const anyHidden = project.parts.some(
		(p) => p.showLyricsInScore === false || (p.hiddenLyricRows?.length ?? 0) > 0,
	);
	if (!anyHidden) return project;
	const copy = structuredClone(project);
	for (const part of copy.parts) {
		let lastVisible = 0;
		for (let v = 1; v <= partLyricRowCount(part); v++) {
			if (isLyricRowVisible(part, v)) lastVisible = v;
		}
		for (const m of part.measures) {
			for (const voice of m.voices) {
				for (const ev of voice.events) {
					ev.lyrics = ev.lyrics.filter((ly) => isLyricRowVisible(part, ly.verse));
				}
			}
		}
		part.lyricRowCount = lastVisible;
	}
	return copy;
}

/** 在指定分部後面增加一組空的歌詞行。 */
export function addLyricRowCommand(project: JianpuProject, partIdx: number): boolean {
	const part = project.parts[partIdx];
	if (!part) return false;
	part.lyricRowCount = partLyricRowCount(part) + 1;
	return true;
}

/**
 * 刪除指定分部的最後一組歌詞行。
 * 該組仍有歌詞時拒絕刪除，回傳 false，避免遺失資料。
 */
export function removeLyricRowCommand(project: JianpuProject, partIdx: number): boolean {
	const part = project.parts[partIdx];
	if (!part) return false;
	const rows = partLyricRowCount(part);
	if (rows === 0 || lyricRowHasContent(part, rows)) return false;
	part.lyricRowCount = rows - 1;
	return true;
}
