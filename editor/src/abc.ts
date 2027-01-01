import { storedLyricRows } from './lyric-rows';
import { resolveLayout } from './styles';
import { isMultiRest, measureColumns, restLength } from './multi-rest';
import { STEPS, keyAlter, parseTempoBeat, resolveClef } from './theory';
import type {
	CanonicalPitch,
	DurationValue,
	GlobalMeasure,
	JianpuProject,
	NoteEvent,
	Part,
	PartMeasure,
	ProjectLayout,
} from './types';

export interface AbcExportOptions {
	/** 是否於 ABC 檔頭加入 `%%jianpu 1` 簡譜相容提示指令 */
	jianpuDirective?: boolean;
}

const ABC_KEYS: Record<number, string> = {
	[-7]: 'Cb',
	[-6]: 'Gb',
	[-5]: 'Db',
	[-4]: 'Ab',
	[-3]: 'Eb',
	[-2]: 'Bb',
	[-1]: 'F',
	0: 'C',
	1: 'G',
	2: 'D',
	3: 'A',
	4: 'E',
	5: 'B',
	6: 'F#',
	7: 'C#',
};

const DURATION_EIGHTH_FRAC: Record<DurationValue, [number, number]> = {
	'1': [8, 1],
	'2': [4, 1],
	'4': [2, 1],
	'8': [1, 1],
	'16': [1, 2],
	'32': [1, 4],
	'64': [1, 8],
};

function gcd(a: number, b: number): number {
	let x = Math.abs(a);
	let y = Math.abs(b);
	while (y !== 0) {
		const t = y;
		y = x % y;
		x = t;
	}
	return x || 1;
}

function ratioToAbcLength(rawNum: number, rawDen: number): string {
	const div = gcd(rawNum, rawDen);
	const num = rawNum / div;
	const den = rawDen / div;
	if (num === 1 && den === 1) return '';
	if (den === 1) return String(num);
	if (num === 1) return `/${den}`;
	return `${num}/${den}`;
}

export function abcKeyName(key: number): string {
	return ABC_KEYS[key] ?? 'C';
}

function sanitizeAbcHeaderText(text: string): string {
	return text.replace(/[\r\n]+/g, ' ').trim();
}

function sanitizeAbcQuoteText(text: string): string {
	return text.replace(/["\\\r\n]/g, ' ').trim();
}

/**
 * 把歌詞文字寫成 ABC 的一個音節。
 *
 * 在歌詞行有特殊意義的字元改用 ABC 標準的 `\uXXXX` 寫法，才不會被當成分隔或略過。
 */
function sanitizeAbcLyricWord(text: string): string {
	return text
		.replace(/[\\*_~|%&-]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`)
		.replace(/[\r\n]+/g, ' ')
		.trim()
		.replace(/\s+/g, '~');
}

export function durationToAbcSuffix(duration: DurationValue, dots: number): string {
	const [baseNum, baseDen] = DURATION_EIGHTH_FRAC[duration] ?? [1, 1];
	const safeDots = Math.max(0, Math.min(2, Math.trunc(dots)));
	const dotNum = (1 << (safeDots + 1)) - 1;
	const dotDen = 1 << safeDots;
	return ratioToAbcLength(baseNum * dotNum, baseDen * dotDen);
}

/**
 * 輸出一個音的 ABC 寫法，必要時加上升降或還原記號。
 *
 * 臨時記號只適用同八度，畫五線譜與本編輯器的匯入都依此規則。ABC 標準則預設適用所有八度，
 * 因此匯出檔案時以 `acrossOctaves` 指定兩種讀法都要正確，只要有一種會讀錯就寫出記號。
 *
 * @param measureAlters 小節內目前的升降：`C4` 記同八度，`C` 記所有八度
 */
export function formatAbcPitch(
	pitch: CanonicalPitch,
	measureAlters: Map<string, number>,
	keyAlters: number[],
	acrossOctaves = false,
): string {
	const letterIdx = STEPS.indexOf(pitch.step);
	const alterKey = `${pitch.step}${pitch.octave}`;
	const keyAlterOfStep = keyAlters[letterIdx] ?? 0;
	const sameOctaveAlter = measureAlters.get(alterKey) ?? keyAlterOfStep;
	const anyOctaveAlter = measureAlters.get(pitch.step) ?? keyAlterOfStep;
	let acc = '';
	if (pitch.alter !== sameOctaveAlter || (acrossOctaves && pitch.alter !== anyOctaveAlter)) {
		acc =
			pitch.alter === 2
				? '^^'
				: pitch.alter === 1
					? '^'
					: pitch.alter === 0
						? '='
						: pitch.alter === -1
							? '_'
							: '__';
		measureAlters.set(alterKey, pitch.alter);
		measureAlters.set(pitch.step, pitch.alter);
	}
	if (pitch.octave >= 5) {
		return `${acc}${pitch.step.toLowerCase()}${"'".repeat(pitch.octave - 5)}`;
	}
	return `${acc}${pitch.step}${','.repeat(Math.max(0, 4 - pitch.octave))}`;
}

function formatAbcTempo(tempo: { beat: string; bpm: number }): string {
	const { base, dots } = parseTempoBeat(tempo.beat);
	// 附點以分數表示，例如附點四分音符為 3/8
	const unit = `${2 ** (dots + 1) - 1}/${Number(base) * 2 ** dots}`;
	const safeBpm = Number.isFinite(tempo.bpm) && tempo.bpm > 0 ? tempo.bpm : 100;
	return `${unit}=${Math.max(20, Math.min(360, Math.round(safeBpm)))}`;
}

function formatVoltaPrefix(volta: string | null): string {
	if (!volta) return '';
	const cleaned = volta.replace(/[^0-9,-]/g, '').replace(/[,-]+$/, '');
	return cleaned ? `[${cleaned}` : '';
}

function formatBarRight(gm: GlobalMeasure, nextGm?: GlobalMeasure, isLineEnd = false): string {
	const nextRepeatStart = !isLineEnd && nextGm?.barLeft === 'repeatStart';
	if (gm.barRight === 'repeatEnd' && nextRepeatStart) return ':||:';
	if (gm.barRight === 'repeatEnd') return ':|';
	if (gm.barRight === 'double') return '||';
	if (gm.barRight === 'final') return '|]';
	return nextRepeatStart ? '|:' : '|';
}

/** 和弦名稱寫在音符之前；開頭的位置符號會被 ABC 當成註記，須去除。 */
function formatChordNamePrefix(ev: NoteEvent): string {
	const name = sanitizeAbcQuoteText(ev.chordName ?? '').replace(/^[\^_<>@\s]+/, '');
	return name ? `"${name}"` : '';
}

function formatRestAnnotation(ev: NoteEvent): string {
	if (ev.lyrics.length === 0) return '';
	const sorted = [...ev.lyrics].sort((a, b) => a.verse - b.verse);
	const lines: string[] = [];
	for (const ly of sorted) {
		const word = ly.extend ? '—' : sanitizeAbcQuoteText(ly.text);
		if (word) lines.push(word);
	}
	if (lines.length === 0) return '';
	return `"_${lines.join('\\n')}"`;
}

const ABC_ARTICULATION_DECORATIONS: ReadonlyArray<[string, string]> = [
	['marcato', '!marcato!'],
	['accent', '!accent!'],
	['tenuto', '!tenuto!'],
	['staccato', '.'],
	['fermata', '!fermata!'],
];

function formatEventToken(ev: NoteEvent, measureAlters: Map<string, number>, keyAlters: number[]): string {
	const decPrefix = ABC_ARTICULATION_DECORATIONS.filter(([k]) => ev.articulations.includes(k))
		.map(([, tok]) => tok)
		.join('');
	const durSuffix = durationToAbcSuffix(ev.duration, ev.dots);
	if (ev.type === 'rest' || ev.pitches.length === 0) {
		return `${decPrefix}z${durSuffix}`;
	}
	const tie = ev.tieStart ? '-' : '';
	if (ev.pitches.length === 1) {
		return `${decPrefix}${formatAbcPitch(ev.pitches[0]!, measureAlters, keyAlters, true)}${durSuffix}${tie}`;
	}
	const chordNotes = ev.pitches.map((p) => formatAbcPitch(p, measureAlters, keyAlters, true)).join('');
	return `${decPrefix}[${chordNotes}]${durSuffix}${tie}`;
}

/**
 * 一行音樂開頭就換調時，把行內的 `[V:聲部]` 改成單獨一行的 `V:聲部`；兩種都是標準寫法。
 *
 * 同一行譜表的第二個以後聲部若寫在行內，abcjs 會因聲部還沒有內容而解析失敗。
 */
export function separateVoiceField(line: string): string {
	return line.replace(/^\s*\[V:([^\]]+)\]\s*(?=(?:\[[A-JL-Z]:[^\]]*\]\s*)*\[K:)/, 'V:$1\n');
}

interface MeasureSlot {
	gm: GlobalMeasure;
	pm: PartMeasure;
}

interface VoiceRenderState {
	activeKey: number;
	activeTime: [number, number];
	activeTempoStr: string | null;
}

function buildMeasureSlots(globalMeasures: GlobalMeasure[], part: Part): MeasureSlot[] {
	return measureColumns(globalMeasures, [part], false).map(({ globalMeasure, measures }) => ({
		gm: globalMeasure,
		pm: measures[0]!,
	}));
}

function buildBaseHeaderLines(
	title: string,
	composer: string,
	initTime: [number, number],
	initTempoStr: string,
	jianpuDirective = false,
): string[] {
	const lines = ['X:1', `T:${sanitizeAbcHeaderText(title) || 'Untitled'}`];
	if (composer) {
		lines.push(`C:${sanitizeAbcHeaderText(composer)}`);
	}
	if (jianpuDirective) {
		lines.push('%%jianpu 1');
	}
	lines.push(`M:${initTime[0]}/${initTime[1]}`, 'L:1/8', `Q:${initTempoStr}`);
	return lines;
}

export function buildTupletPrefix(
	events: NoteEvent[],
	idx: number,
	activeTupletId: string | null,
): { prefix: string; nextTupletId: string | null } {
	const ev = events[idx]!;
	if (!ev.tuplet) return { prefix: '', nextTupletId: null };
	if (ev.tuplet.id === activeTupletId) return { prefix: '', nextTupletId: activeTupletId };

	let groupCount = 0;
	for (let k = idx; k < events.length; k++) {
		if (events[k]!.grace) continue;
		if (events[k]!.tuplet?.id === ev.tuplet.id) groupCount += 1;
		else break;
	}
	const prefix =
		ev.tuplet.actual === 3 && ev.tuplet.normal === 2 && groupCount === 3
			? '(3'
			: `(${ev.tuplet.actual}:${ev.tuplet.normal}:${groupCount}`;
	return { prefix, nextTupletId: ev.tuplet.id };
}

function collectNonRestLyrics(
	ev: NoteEvent,
	lyricColumns: Array<Map<number, string>>,
	versesInChunk: Set<number>,
): void {
	if (ev.type === 'rest') return;
	const colMap = new Map<number, string>();
	for (const ly of ev.lyrics) {
		versesInChunk.add(ly.verse);
		if (ly.extend) {
			colMap.set(ly.verse, '_');
			continue;
		}
		const cleaned = sanitizeAbcLyricWord(ly.text);
		if (!cleaned) continue;
		const suffix = ly.syllabic === 'begin' || ly.syllabic === 'middle' ? '-' : '';
		colMap.set(ly.verse, `${cleaned}${suffix}`);
	}
	lyricColumns.push(colMap);
}

/** ABC 可輸出的力度標記（對應 ABC 的 `!p!` 等裝飾語法）；與 MusicXML 的力度集合一致。 */
const ABC_DYNAMICS = new Set([
	'pppp',
	'ppp',
	'pp',
	'p',
	'mp',
	'mf',
	'f',
	'ff',
	'fff',
	'ffff',
	'fp',
	'sf',
	'sfz',
	'sffz',
]);

/**
 * 取出 `[from, to)` 範圍內要寫出的力度；`from` 為 0 時，沒有對應音符者（如數小節休止）一併寫在小節開頭。
 *
 * @param dynamics 小節的力度（`at` 為第一聲部音符索引）
 * @param eventCount 第一聲部音符數
 */
function dynamicMarks(
	dynamics: PartMeasure['dynamics'],
	from: number,
	to: number,
	eventCount: number,
): string {
	return dynamics
		.filter(({ at, text }) => {
			if (!ABC_DYNAMICS.has(text.trim())) return false;
			return (at >= from && at < to) || (from === 0 && at >= eventCount);
		})
		.map(({ text }) => `!${text.trim()}!`)
		.join('');
}

function emitMeasureEvents(
	events: NoteEvent[],
	gm: GlobalMeasure,
	voiceIdx: number,
	activeKey: number,
	lyricColumns: Array<Map<number, string>>,
	versesInChunk: Set<number>,
	dynamics: PartMeasure['dynamics'],
): string {
	if (events.length === 0) {
		const barLen = ratioToAbcLength(gm.time[0] * 8, gm.time[1]) || '1';
		return `${dynamicMarks(dynamics, 0, 0, 0)}${voiceIdx === 0 ? 'z' : 'x'}${barLen}`;
	}

	const keyAlters = keyAlter(activeKey);
	const measureAlters = new Map<string, number>();
	let activeTupletId: string | null = null;
	let out = '';
	let idx = 0;

	while (idx < events.length) {
		const ev = events[idx]!;
		if (ev.grace) {
			const graceStart = idx;
			let graceBody = '';
			while (idx < events.length && events[idx]!.grace) {
				const { pitches } = events[idx]!;
				const notes = pitches.map((p) => formatAbcPitch(p, measureAlters, keyAlters, true)).join('');
				graceBody += pitches.length > 1 ? `[${notes}]` : notes;
				idx += 1;
			}
			out += `${dynamicMarks(dynamics, graceStart, idx, events.length)}{${graceBody}} `;
			continue;
		}

		const tup = buildTupletPrefix(events, idx, activeTupletId);
		activeTupletId = tup.nextTupletId;
		let prefix = tup.prefix;
		if (ev.slurStart.length > 0) prefix += '('.repeat(ev.slurStart.length);
		prefix += formatChordNamePrefix(ev);
		if (ev.type === 'rest') prefix += formatRestAnnotation(ev);

		out += dynamicMarks(dynamics, idx, idx + 1, events.length);
		out += prefix;
		out += formatEventToken(ev, measureAlters, keyAlters);

		if (ev.slurEnd.length > 0) out += ')'.repeat(ev.slurEnd.length);
		collectNonRestLyrics(ev, lyricColumns, versesInChunk);

		if (idx + 1 < events.length) {
			const nextIsSameTuplet =
				!events[idx + 1]!.grace && ev.tuplet && events[idx + 1]!.tuplet?.id === ev.tuplet.id;
			if (!nextIsSameTuplet) out += ' ';
		}
		idx += 1;
	}

	return out;
}

function renderVoiceChunk(
	chunk: MeasureSlot[],
	chunkStart: number,
	allSlots: MeasureSlot[],
	voiceIdx: number,
	voicePrefix: string,
	emitTempo: boolean,
	vState: VoiceRenderState,
	minLyricRows = 0,
): string[] {
	let lineStr = voicePrefix;
	const lyricColumns: Array<Map<number, string>> = [];
	const versesInChunk = new Set<number>();

	for (let sIdx = 0; sIdx < chunk.length; sIdx++) {
		const slot = chunk[sIdx]!;
		const globalIdx = chunkStart + sIdx;
		const prevSlot = sIdx > 0 ? chunk[sIdx - 1] : undefined;
		const nextSlot = globalIdx + 1 < allSlots.length ? allSlots[globalIdx + 1] : undefined;
		const { gm, pm } = slot;

		// 雙小節線、終止線不能和左反覆合寫，否則匯回後只剩左反覆
		const standsAlone = prevSlot?.gm.barRight === 'final' || prevSlot?.gm.barRight === 'double';
		const needsLeftRepeat = gm.barLeft === 'repeatStart' && (sIdx === 0 || standsAlone);
		if (needsLeftRepeat) lineStr += '|:';

		const voltaPrefix = formatVoltaPrefix(gm.volta);
		if (voltaPrefix) lineStr += voltaPrefix;

		if (gm.time[0] !== vState.activeTime[0] || gm.time[1] !== vState.activeTime[1]) {
			lineStr += `[M:${gm.time[0]}/${gm.time[1]}]`;
			vState.activeTime = [gm.time[0], gm.time[1]];
		}
		if (gm.key !== vState.activeKey) {
			lineStr += `[K:${abcKeyName(gm.key)}]`;
			vState.activeKey = gm.key;
		}
		if (gm.tempo && emitTempo) {
			const tStr = formatAbcTempo(gm.tempo);
			if (tStr !== vState.activeTempoStr) {
				lineStr += `[Q:${tStr}]`;
				vState.activeTempoStr = tStr;
			}
		}

		if (lineStr.length > voicePrefix.length && !lineStr.endsWith(' ')) {
			lineStr += ' ';
		}

		// 力度只由第一聲部輸出，與 MusicXML 一致
		const measureDynamics = voiceIdx === 0 ? pm.dynamics : [];
		if (isMultiRest(pm)) {
			lineStr += `${dynamicMarks(measureDynamics, 0, 0, 0)}Z${restLength(pm)}`;
		} else {
			lineStr += emitMeasureEvents(
				pm.voices[voiceIdx]?.events ?? [],
				gm,
				voiceIdx,
				vState.activeKey,
				lyricColumns,
				versesInChunk,
				measureDynamics,
			);
		}

		const isLineEnd = sIdx + 1 === chunk.length;
		lineStr += ` ${formatBarRight(gm, nextSlot?.gm, isLineEnd)}`;
		if (!isLineEnd) lineStr += ' ';
	}

	const lines = [voiceIdx > 0 ? separateVoiceField(lineStr) : lineStr];
	if ((versesInChunk.size > 0 || minLyricRows > 0) && lyricColumns.length > 0) {
		// ABC 依 `w:` 的順序決定段號，因此缺少的前幾段也要輸出一行 `*`；分部保存的空白歌詞行也保留
		const lastVerse = Math.max(minLyricRows, ...versesInChunk);
		for (let v = 1; v <= lastVerse; v++) {
			const wLine = `w: ${lyricColumns.map((col) => col.get(v) ?? '*').join(' ')}`;
			lines.push(wLine);
		}
	}

	return lines;
}

/**
 * 決定 ABC 每一行從哪個全曲小節開始（回傳小節索引，第一個必為 0）。規則與簡譜排版相同：
 *
 * - 換頁一定換行；指定行首（總譜的 `scoreLineStarts`）時只依行首換行，不看換行模式與每行小節數。
 * - 否則手動換行一定換行；來源模式另在來源的系統換行處換行。
 * - 每行最多 `barsPerLine` 小節：固定模式的規定；其餘模式的排版依寬度，ABC 沒有寬度資料，以此估計。
 */
function abcLineStarts(
	gms: readonly GlobalMeasure[],
	parts: readonly Part[],
	layout: ProjectLayout | undefined,
): number[] {
	const resolved = resolveLayout(layout);
	const lineStarts = layout?.scoreLineStarts;
	const flagsAt = (idx: number): { page: boolean; manual: boolean; source: boolean } => {
		const pms = parts.flatMap((part) => (part.measures[idx] ? [part.measures[idx]] : []));
		return {
			page: pms.some((pm) => pm.pageBreak === true),
			manual: pms.some((pm) => pm.manualBreak === true),
			source: pms.some((pm) => pm.sysBreak === true && pm.manualBreak !== false),
		};
	};
	const starts = [0];
	let lineLength = 1;
	for (let i = 1; i < gms.length; i++) {
		const { page, manual, source } = flagsAt(i);
		const breaks =
			lineStarts !== undefined
				? page || lineStarts.includes(gms[i]!.no)
				: page ||
					manual ||
					(resolved.lineBreakMode === 'source' && source) ||
					lineLength >= resolved.barsPerLine;
		if (breaks) {
			starts.push(i);
			lineLength = 1;
		} else {
			lineLength += 1;
		}
	}
	return starts;
}

/**
 * 將整個多部專案檔匯出為標準 ABC 記譜文字（使用 `V:` 區分分部與聲部，並以原譜音高輸出）。
 * 若 `options.jianpuDirective` 為真，將於檔頭加入 `%%jianpu 1` 指令以相容外掛檢視器。
 */
export function projectToFullAbc(project: JianpuProject, options?: AbcExportOptions): string {
	if (project.parts.length === 0) {
		const header = ['X:1', `T:${sanitizeAbcHeaderText(project.meta.title) || 'Untitled'}`];
		if (options?.jianpuDirective) header.push('%%jianpu 1');
		header.push('M:4/4', 'L:1/8', 'K:C', 'z8 |]');
		return header.join('\n');
	}

	const firstGm = project.global.measures[0];
	const initKey = firstGm?.key ?? 0;
	const initTime: [number, number] = firstGm?.time ?? [4, 4];
	const initTempoStr = formatAbcTempo(firstGm?.tempo ?? { beat: '4', bpm: 100 });

	const partPlans = project.parts.map((part, pIdx) => {
		const clef = resolveClef(part);
		const slots = buildMeasureSlots(project.global.measures, part);
		let maxVoices = 1;
		for (const s of slots) {
			if (s.pm.voices.length > maxVoices) maxVoices = s.pm.voices.length;
		}
		const voiceIds = Array.from({ length: maxVoices }, (_, vIdx) =>
			maxVoices === 1 ? `P${pIdx + 1}` : `P${pIdx + 1}v${vIdx + 1}`,
		);
		const voiceStates: VoiceRenderState[] = Array.from({ length: maxVoices }, () => ({
			activeKey: initKey,
			activeTime: [initTime[0], initTime[1]],
			activeTempoStr: initTempoStr,
		}));
		return { part, clef, slots, maxVoices, voiceIds, voiceStates };
	});

	const headerLines = buildBaseHeaderLines(
		project.meta.title,
		project.meta.composer,
		initTime,
		initTempoStr,
		options?.jianpuDirective ?? false,
	);

	const scoreGroups = partPlans.map((plan) =>
		plan.voiceIds.length === 1 ? plan.voiceIds[0]! : `(${plan.voiceIds.join(' ')})`,
	);
	headerLines.push(`%%score ${scoreGroups.join(' ')}`);
	headerLines.push(`K:${abcKeyName(initKey)}`);
	for (const plan of partPlans) {
		const partTitle = sanitizeAbcQuoteText(plan.part.name);
		// 子名稱（sname）與名稱同樣只寫在分部的第一個聲部
		const partSubTitle = sanitizeAbcQuoteText(plan.part.subName ?? '');
		for (let vIdx = 0; vIdx < plan.voiceIds.length; vIdx++) {
			const nameAttr = vIdx === 0 && partTitle ? ` name="${partTitle}"` : '';
			const subNameAttr = vIdx === 0 && partSubTitle ? ` sname="${partSubTitle}"` : '';
			headerLines.push(`V:${plan.voiceIds[vIdx]!} clef=${plan.clef}${nameAttr}${subNameAttr}`);
		}
	}

	const gms = project.global.measures;
	const outLines = [...headerLines];

	const starts = abcLineStarts(gms, project.parts, project.layout);
	for (let k = 0; k < starts.length; k++) {
		const gmIdx = starts[k]!;
		const startNo = gms[gmIdx]!.no;
		const endNo = gms[(starts[k + 1] ?? gms.length) - 1]!.no;
		for (let pIdx = 0; pIdx < partPlans.length; pIdx++) {
			const plan = partPlans[pIdx]!;
			const firstIdx = plan.slots.findIndex((s) => s.gm.no >= startNo && s.gm.no <= endNo);
			if (firstIdx < 0) continue;
			const chunk = plan.slots.filter((s) => s.gm.no >= startNo && s.gm.no <= endNo);
			for (let vIdx = 0; vIdx < plan.maxVoices; vIdx++) {
				const voicePrefix = `[V:${plan.voiceIds[vIdx]!}] `;
				const lines = renderVoiceChunk(
					chunk,
					firstIdx,
					plan.slots,
					vIdx,
					voicePrefix,
					pIdx === 0 && vIdx === 0,
					plan.voiceStates[vIdx]!,
					vIdx === 0 ? storedLyricRows(project.parts[pIdx]!) : 0,
				);
				outLines.push(...lines);
			}
		}
	}

	return outLines.join('\n');
}
