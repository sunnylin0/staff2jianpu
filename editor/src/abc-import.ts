import { blankNonMusic, normalizeLyricLines, prepareAbcText } from './abc-text';
import { normalizeChordName } from './chord-name';
import { groupImportedStaves } from './grand-staff';
import { restLength } from './multi-rest';
import { buildJianpuProject, createEmptyMeasure, createNoteEvent, createPart } from './project-builder';
import { fullMeasureRests } from './skeleton-align';
import { STEPS, keyAlter, wholeFractionToDuration } from './theory';
import type {
	BarLineLeft,
	BarLineRight,
	CanonicalPitch,
	Clef,
	GlobalMeasure,
	JianpuProject,
	LyricEntry,
	NoteEvent,
	Part,
	PartMeasure,
} from './types';

type TupletInfo = NonNullable<NoteEvent['tuplet']>;

function importAbcjs() {
	return import('abcjs').then((m) => m.default);
}

interface ParsedAccidentalItem {
	acc?: string;
	note?: string;
}

interface ParsedKeySig {
	accidentals?: ParsedAccidentalItem[];
	root?: string;
	acc?: string;
	mode?: string;
}

interface ParsedMeter {
	type?: string;
	value?: Array<{ num?: string | number; den?: string | number }>;
}

interface ParsedTempo {
	bpm?: number;
	duration?: number[];
}

interface ParsedPitchItem {
	pitch?: number;
	accidental?: string;
	startSlur?: Array<{ label?: number }>;
	endSlur?: number[];
	startTie?: Record<string, unknown>;
	endTie?: boolean;
}

interface ParsedLyricItem {
	syllable?: string;
	divider?: string;
}

interface ParsedElem {
	el_type?: string;
	type?: string;
	duration?: number | number[];
	rest?: { type?: string; text?: number };
	pitches?: ParsedPitchItem[];
	gracenotes?: Array<{ pitch?: number; accidental?: string; duration?: number }>;
	lyric?: ParsedLyricItem[];
	chord?: Array<{ name?: string; position?: string }>;
	decoration?: string[];
	accidentals?: ParsedAccidentalItem[];
	root?: string;
	acc?: string;
	mode?: string;
	value?: Array<{ num?: string | number; den?: string | number }>;
	bpm?: number;
	startTriplet?: number;
	endTriplet?: boolean;
	tripletMultiplier?: number;
	startEnding?: string;
	/** 由換行處的譜表調號補上，未變更時不視為轉調。 */
	fromLineStart?: boolean;
	/** 在 ABC 原文中的起訖位置。 */
	startChar?: number;
	endChar?: number;
}

interface ParsedStaff {
	title?: string[];
	/** `%%score` 的大括號範圍。 */
	brace?: 'start' | 'continue' | 'end';
	clef?: { type?: string };
	key?: ParsedKeySig;
	meter?: ParsedMeter;
	voices?: ParsedElem[][];
}

interface ParsedTune {
	metaText?: {
		title?: string;
		composer?: string;
		tempo?: ParsedTempo;
	};
	lines?: Array<{
		staff?: ParsedStaff[];
	}>;
}

const ABC_ACCIDENTAL_TO_ALTER: Record<string, number> = {
	dblsharp: 2,
	sharp: 1,
	natural: 0,
	flat: -1,
	dblflat: -2,
};

/** 將 abcjs 的譜號名稱（如 `treble-8`、`tenor`）歸為三種譜號；打擊與無譜號回傳 `undefined`。 */
function abcClefToClef(type: string): Clef | undefined {
	if (type.startsWith('treble')) return 'treble';
	if (type.startsWith('bass')) return 'bass';
	return /^(alto|tenor)/.test(type) ? 'alto' : undefined;
}

/** 依音符在原文的結束位置，傳回其倚音依和弦分組的音名，例如 `{c[df]a}` 為 `['C', 'DF', 'A']`。 */
type GraceChordLookup = (endChar: number) => string[];

/** abcjs 會忽略倚音中的方括號，把和弦拆成先後的音，因此從原文判斷哪些音同屬一個和弦。 */
function locateGraceChords(abcText: string): GraceChordLookup {
	const groups = [...blankNonMusic(abcText).matchAll(/\{([^}\n]*)\}/g)].map((match) => ({
		position: match.index,
		chords: (match[1]!.match(/\[[^\]]*\]|[A-Ga-g]/g) ?? [])
			.map((item) => item.replace(/[^A-Ga-g]/g, '').toUpperCase())
			.filter(Boolean),
	}));
	return (endChar) => groups.filter((group) => group.position < endChar).at(-1)?.chords ?? [];
}

function keySigToFifths(ks?: ParsedKeySig): number {
	if (!ks) return 0;
	const accs = ks.accidentals ?? [];
	let sharps = 0;
	let flats = 0;
	for (const item of accs) {
		if (item.acc === 'sharp') sharps += 1;
		else if (item.acc === 'flat') flats += 1;
	}
	if (sharps > 0 && flats === 0) return Math.min(7, sharps);
	if (flats > 0 && sharps === 0) return -Math.min(7, flats);
	return 0;
}

function meterToTime(meter?: ParsedMeter): [number, number] {
	if (!meter) return [4, 4];
	if (meter.type === 'cut_time') return [2, 2];
	if (meter.type === 'common_time') return [4, 4];
	const first = meter.value?.[0];
	const num = Number(first?.num ?? 4);
	const den = Number(first?.den ?? 4);
	if (Number.isFinite(num) && num > 0 && Number.isFinite(den) && den > 0) {
		return [Math.trunc(num), Math.trunc(den)];
	}
	return [4, 4];
}

function tempoToProjectTempo(tempo?: ParsedTempo): { beat: string; bpm: number } | null {
	if (!tempo || typeof tempo.bpm !== 'number' || !Number.isFinite(tempo.bpm)) return null;
	const durFrac = tempo.duration?.[0] ?? 0.25;
	const parsed = wholeFractionToDuration(durFrac);
	const beat = `${parsed.duration}${'.'.repeat(parsed.dots)}`;
	return { beat, bpm: Math.round(tempo.bpm) };
}

function diatonicPitchToCanonical(
	diatonicOffset: number,
	explicitAccidental: string | undefined,
	measureAlters: Map<string, number>,
	keyAlters: number[],
): CanonicalPitch {
	const octaveShift = Math.floor(diatonicOffset / 7);
	const stepIdx = ((diatonicOffset % 7) + 7) % 7;
	const step = STEPS[stepIdx]!;
	const octave = 4 + octaveShift;
	const alterKey = `${step}${octave}`;

	let alter: number;
	if (explicitAccidental && explicitAccidental in ABC_ACCIDENTAL_TO_ALTER) {
		alter = ABC_ACCIDENTAL_TO_ALTER[explicitAccidental]!;
		measureAlters.set(alterKey, alter);
	} else {
		alter = measureAlters.get(alterKey) ?? keyAlters[stepIdx] ?? 0;
	}
	return { step, octave, alter };
}

/** 取出和弦名稱；`"^文字"` 這類指定位置的是註記，不是和弦。 */
function convertChordName(chords: ParsedElem['chord']): string | undefined {
	const chord = chords?.find((item) => item.position === 'default');
	return normalizeChordName((chord?.name ?? '').split('\n')[0]!) ?? undefined;
}

/** 還原歌詞文字：`~` 與 abcjs 換成的不斷行空白都是空白，`\uXXXX` 為指定的字元。 */
function decodeLyricText(syllable: string): string {
	return syllable
		.replace(/[~\u00a0]/g, ' ')
		.trim()
		.replace(/\\u([0-9a-f]{4})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)));
}

function convertLyrics(rawLyrics: ParsedLyricItem[] | undefined): LyricEntry[] {
	if (!rawLyrics || rawLyrics.length === 0) return [];
	const out: LyricEntry[] = [];
	for (let i = 0; i < rawLyrics.length; i++) {
		const item = rawLyrics[i]!;
		const rawSyl = decodeLyricText(item.syllable ?? '');
		if (!rawSyl) continue;
		// 還原前就是 `_` 才是延長線；歌詞文字中的底線寫成 `\u005f`
		if (item.syllable?.trim() === '_') {
			out.push({ verse: i + 1, text: '', syllabic: 'end', extend: true });
			continue;
		}
		const syllabic: LyricEntry['syllabic'] = item.divider === '-' ? 'begin' : 'single';
		out.push({ verse: i + 1, text: rawSyl, syllabic });
	}
	return out;
}

function refineHyphenatedLyrics(parts: Part[]): void {
	for (const part of parts) {
		for (let vIdx = 0; ; vIdx++) {
			const prevOpen = new Set<number>();
			let hasVoice = false;
			for (const pm of part.measures) {
				const voice = pm.voices[vIdx];
				if (!voice) continue;
				hasVoice = true;
				for (const ev of voice.events) {
					if (ev.type === 'rest') continue;
					for (const ly of ev.lyrics) {
						if (ly.extend) continue;
						const wasOpen = prevOpen.has(ly.verse);
						if (ly.syllabic === 'begin') {
							ly.syllabic = wasOpen ? 'middle' : 'begin';
							prevOpen.add(ly.verse);
						} else if (wasOpen) {
							ly.syllabic = 'end';
							prevOpen.delete(ly.verse);
						}
					}
				}
			}
			if (!hasVoice) break;
		}
	}
}

/** ABC 的力度裝飾（`!p!` 等），與 abc.ts 匯出的集合一致。 */
const ABC_DYNAMIC_DECORATIONS = new Set([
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

interface MeasureAccum {
	events: NoteEvent[];
	/** `Z`、`X` 休止的小節數；為 1 時 `events` 是時值待定的整小節休止。 */
	multiRest: number | null;
	key?: number;
	time?: [number, number];
	tempo?: { beat: string; bpm: number };
	barLeft: BarLineLeft;
	barRight: BarLineRight;
	volta: string | null;
	/** 力度；`at` 為該聲部的音符索引（僅第一聲部會寫入譜面）。 */
	dynamics: Array<{ at: number; text: string }>;
}

/** 將單獨占一小節的 `Z`、`X` 或全休止符換成符合該小節拍號的休止，保留倚音、和弦名稱與記號。 */
function fitWholeMeasureRest({ events, multiRest }: MeasureAccum, measure: GlobalMeasure): NoteEvent[] {
	const [only, ...others] = events.filter((ev) => !ev.grace);
	if (only?.type !== 'rest' || others.length > 0) return events;
	const isWholeRest = only.duration === '1' && only.dots === 0;
	// 全休止符在不足四拍的小節代表整小節；超過四拍的小節則是真正的四拍
	const isShorterThanWhole = measure.time[0] < measure.time[1];
	if (multiRest !== 1 && !(isWholeRest && isShorterThanWhole)) return events;
	return events.flatMap((ev) => {
		if (ev.grace) return [ev];
		return fullMeasureRests(measure).map((rest, i) =>
			i === 0 ? { ...ev, duration: rest.duration, dots: rest.dots } : rest,
		);
	});
}

function applyBarType(barType: string | undefined, target: MeasureAccum): { nextBarLeft: BarLineLeft } {
	if (barType === 'bar_thin_thick') {
		target.barRight = 'final';
		return { nextBarLeft: 'normal' };
	}
	if (barType === 'bar_thin_thin') {
		target.barRight = 'double';
		return { nextBarLeft: 'normal' };
	}
	if (barType === 'bar_right_repeat') {
		target.barRight = 'repeatEnd';
		return { nextBarLeft: 'normal' };
	}
	if (barType === 'bar_dbl_repeat') {
		target.barRight = 'repeatEnd';
		return { nextBarLeft: 'repeatStart' };
	}
	if (barType === 'bar_left_repeat') {
		return { nextBarLeft: 'repeatStart' };
	}
	return { nextBarLeft: 'normal' };
}

function parseVoiceTimeline(
	elems: ParsedElem[],
	initKey: number,
	initTime: [number, number],
	graceChordsAt: GraceChordLookup,
): MeasureAccum[] {
	const measures: MeasureAccum[] = [];
	let currentKey = initKey;
	let measureAlters = new Map<string, number>();
	let keyAlters = keyAlter(currentKey);
	let tupletSeq = 1;
	let activeTuplet: TupletInfo | null = null;
	let nextBarLeft: BarLineLeft = 'normal';
	let pendingVolta: string | null = null;

	const makeFreshMeasure = (): MeasureAccum => ({
		events: [],
		multiRest: null,
		barLeft: nextBarLeft,
		barRight: 'normal',
		volta: pendingVolta,
		dynamics: [],
	});

	let current = makeFreshMeasure();
	pendingVolta = null;
	nextBarLeft = 'normal';

	const flushMeasureIfOccupied = (barElem?: ParsedElem): void => {
		const isEmpty =
			current.events.length === 0 &&
			current.multiRest === null &&
			current.key === undefined &&
			current.time === undefined &&
			current.tempo === undefined;

		if (barElem) {
			if (isEmpty && barElem.type === 'bar_left_repeat') {
				current.barLeft = 'repeatStart';
				if (barElem.startEnding) current.volta = barElem.startEnding;
				return;
			}
			if (isEmpty && barElem.type === 'bar_invisible' && barElem.startEnding) {
				current.volta = barElem.startEnding;
				return;
			}
			const res = applyBarType(barElem.type, current);
			nextBarLeft = res.nextBarLeft;
			if (barElem.startEnding) {
				pendingVolta = barElem.startEnding;
			}
		}

		measures.push(current);
		current = makeFreshMeasure();
		pendingVolta = null;
		nextBarLeft = 'normal';
		measureAlters = new Map<string, number>();
		activeTuplet = null;
	};

	for (const el of elems) {
		if (el.el_type === 'key') {
			const nextKey = keySigToFifths(el);
			if (nextKey !== currentKey || (!el.fromLineStart && current.events.length === 0)) {
				currentKey = nextKey;
				keyAlters = keyAlter(currentKey);
				current.key = currentKey;
			}
			continue;
		}
		if (el.el_type === 'meter') {
			const nextTime = meterToTime(el);
			current.time = nextTime;
			continue;
		}
		if (el.el_type === 'tempo') {
			const tempoDur = Array.isArray(el.duration)
				? el.duration
				: typeof el.duration === 'number'
					? [el.duration]
					: undefined;
			const parsedTempo = tempoToProjectTempo({ bpm: el.bpm, duration: tempoDur });
			if (parsedTempo) current.tempo = parsedTempo;
			continue;
		}
		if (el.el_type === 'bar') {
			flushMeasureIfOccupied(el);
			continue;
		}
		if (el.el_type !== 'note') continue;

		if (el.rest?.type === 'multimeasure' || el.rest?.type === 'invisible-multimeasure') {
			current.multiRest = Math.max(1, Number(el.rest.text) || 1);
			if (current.multiRest > 1) continue;
		}

		if (el.gracenotes && el.gracenotes.length > 0) {
			const gracePitches = el.gracenotes.map((g) =>
				diatonicPitchToCanonical(g.pitch ?? 0, g.accidental, measureAlters, keyAlters),
			);
			const steps = gracePitches.map(({ step }) => step);
			const chords = graceChordsAt(el.endChar ?? 0);
			// 音名不符表示找到的不是這一組，照 abcjs 的結果逐音分開
			for (const { length } of chords.join('') === steps.join('') ? chords : steps) {
				current.events.push(
					createNoteEvent({
						type: 'note',
						pitches: gracePitches.splice(0, length),
						duration: '8',
						grace: true,
					}),
				);
			}
		}

		if (typeof el.startTriplet === 'number' && el.startTriplet > 0) {
			const actual = el.startTriplet;
			// abcjs 的倍率即「占用時間／音符數」，例如六連音 6:4 為 2/3
			const normal = Math.max(1, Math.round(actual * (el.tripletMultiplier ?? 2 / 3)));
			activeTuplet = { id: `t${tupletSeq++}`, actual, normal };
		}

		const isRest = Boolean(el.rest);
		// abcjs 依曲首拍號換算全休止符的長度，中途換拍號後會不符，因此還原成四拍
		const rawDur = el.rest?.type === 'whole' ? 1 : typeof el.duration === 'number' ? el.duration : 0.25;
		const parsedDur = wholeFractionToDuration(rawDur);
		const pitches: CanonicalPitch[] = [];
		const slurStart: string[] = [];
		const slurEnd: string[] = [];
		let tieStart = false;

		if (!isRest && el.pitches) {
			for (const p of el.pitches) {
				pitches.push(diatonicPitchToCanonical(p.pitch ?? 0, p.accidental, measureAlters, keyAlters));
				if (p.startTie) tieStart = true;
				if (p.startSlur) {
					for (const s of p.startSlur) slurStart.push(`s${s.label ?? 1}`);
				}
				if (p.endSlur) {
					for (const label of p.endSlur) slurEnd.push(`s${label}`);
				}
			}
		}

		const supportedDecs = new Set(['marcato', 'accent', 'tenuto', 'staccato', 'fermata']);
		const articulations = Array.isArray(el.decoration)
			? [...new Set(el.decoration.filter((d) => supportedDecs.has(d)))]
			: [];

		// 力度記在其後音符的索引上，與匯出時的 `at` 對應
		if (Array.isArray(el.decoration)) {
			for (const d of el.decoration) {
				if (ABC_DYNAMIC_DECORATIONS.has(d)) current.dynamics.push({ at: current.events.length, text: d });
			}
		}

		current.events.push(
			createNoteEvent({
				type: isRest || pitches.length === 0 ? 'rest' : 'note',
				pitches: isRest ? [] : pitches,
				duration: parsedDur.duration,
				dots: parsedDur.dots,
				tuplet: activeTuplet,
				tieStart,
				slurStart,
				slurEnd,
				articulations,
				lyrics: isRest ? [] : convertLyrics(el.lyric),
				chordName: convertChordName(el.chord),
			}),
		);

		if (el.endTriplet) {
			activeTuplet = null;
		}
	}

	const hasTrailingData =
		current.events.length > 0 ||
		current.multiRest !== null ||
		current.key !== undefined ||
		current.time !== undefined ||
		current.tempo !== undefined;
	if (hasTrailingData || measures.length === 0) {
		measures.push(current);
	}

	// 保證開頭小節帶著初始拍號（不被後續 [M:...] 覆寫）
	if (measures[0] && !measures[0].time) {
		measures[0].time = [initTime[0], initTime[1]];
	}
	return measures;
}

/**
 * 將一個分部的各聲部合併成小節。
 *
 * 所有聲部同時休止的範圍才成為數小節休止，並在任一聲部重新開始休止處分段；
 * 其餘逐小節填休止，以免遮住其他聲部的音符。
 */
function mergeVoices(voices: MeasureAccum[][], globalMeasures: GlobalMeasure[]): PartMeasure[] {
	const measures = globalMeasures.map(({ no }) => ({
		...createEmptyMeasure(no),
		voices: [] as PartMeasure['voices'],
	}));
	const setVoice = (idx: number, vIdx: number, events: NoteEvent[]): void => {
		const target = measures[idx]!.voices;
		while (target.length <= vIdx) target.push({ events: [] });
		target[vIdx] = { events };
	};

	// 各聲部被數小節休止蓋住的小節；值為 true 表示休止從該小節開始
	const covered = voices.map((voice, vIdx) => {
		const rests = new Map<number, boolean>();
		let idx = 0;
		for (const m of voice) {
			const span = restLength(m);
			if (span === 1) {
				setVoice(idx, vIdx, fitWholeMeasureRest(m, globalMeasures[idx]!));
				if (vIdx === 0) measures[idx]!.dynamics = m.dynamics.map(({ at, text }) => ({ at, text }));
			}
			for (let i = idx; span > 1 && i < idx + span; i++) {
				setVoice(i, vIdx, fullMeasureRests(globalMeasures[i]!));
				rests.set(i, i === idx);
			}
			idx += span;
		}
		return { rests, end: idx };
	});

	const spans: PartMeasure[][] = [];
	let open = false;
	measures.forEach((measure, idx) => {
		const active = covered.filter(({ end }) => idx < end);
		const allRest = active.length > 0 && active.every(({ rests }) => rests.has(idx));
		if (allRest && open && !active.some(({ rests }) => rests.get(idx))) spans.at(-1)!.push(measure);
		else if (allRest) spans.push([measure]);
		open = allRest;
	});
	for (const span of spans.filter(({ length }) => length > 1)) {
		span[0]!.multiRest = span.length;
		for (const measure of span) measure.voices = measure.voices.slice(0, 1);
	}
	// 沒有任何聲部寫到的小節交由骨架對齊補齊
	return measures.filter((measure) => measure.voices.length > 0);
}

/** 由 ABC 原文判斷各段音樂屬於哪個 `V:`；一個 `V:` 可能是整個分部，也可能是分部裡的一個聲部。 */
interface VoiceLocator {
	/** `V:` 的先後：依 `%%score` 或 `%%staves`，沒有時依出現的順序。 */
	order: string[];
	/** 該位置所屬的 `V:`；前面沒有任何 `V:` 時為第一個。 */
	voiceAt(position: number): string;
}

/** 讀取第一首曲子的 `V:`；註解、引號內的文字與其他欄位不算，與 abcjs 的規則一致。 */
function locateVoices(abcText: string): VoiceLocator {
	const marks: Array<{ position: number; id: string }> = [];
	let scoreIds: string[] = [];
	const firstX = abcText.search(/^X:/m);
	const nextTune = abcText.indexOf('\nX:', Math.max(0, firstX));
	let lineStart = 0;
	for (const line of abcText.slice(0, nextTune < 0 ? undefined : nextTune).split('\n')) {
		const score = /^%%(?:score|staves)\s+(.*)$/.exec(line)?.[1];
		if (score) scoreIds = score.match(/[^\s(){}[\]|*]+/g) ?? [];
		const text = blankNonMusic(line);
		const field = /^\s*V:\s*(\S+)/.exec(text)?.[1];
		if (field) marks.push({ position: lineStart, id: field });
		else if (!/^\s*[A-Za-z]:/.test(text)) {
			for (const inline of text.matchAll(/\[V:\s*([^\s\]]+)/g)) {
				marks.push({ position: lineStart + inline.index, id: inline[1]! });
			}
		}
		lineStart += line.length + 1;
	}
	const order = [...new Set([...scoreIds, ...marks.map(({ id }) => id)])];
	return {
		order,
		voiceAt: (position) => marks.filter((mark) => mark.position <= position).at(-1)?.id ?? order[0] ?? '',
	};
}

/**
 * 讀取第一首曲子 `V:` 行上的 `sname="..."`（分部子名稱），以 `V:` 的 id 為鍵；只取第一次出現的值。
 */
function readSubNames(abcText: string): Map<string, string> {
	const names = new Map<string, string>();
	const firstX = abcText.search(/^X:/m);
	const nextTune = abcText.indexOf('\nX:', Math.max(0, firstX));
	for (const line of abcText.slice(0, nextTune < 0 ? undefined : nextTune).split('\n')) {
		// 只去掉引號外的 `%` 註解，引號內的 sname 值保留
		const code = line.replace(/("[^"]*")|%.*$/g, (_, quoted: string | undefined) => quoted ?? '');
		const m = /^\s*V:\s*(\S+)(.*)$/.exec(code);
		if (!m) continue;
		const subName = /\ssname="([^"]*)"/.exec(m[2]!)?.[1];
		if (subName !== undefined && !names.has(m[1]!)) names.set(m[1]!, subName.trim());
	}
	return names;
}

/** 一行譜表在整首曲子的內容。 */
interface StaffBucket {
	name: string;
	/** 分部子名稱（`sname`）；原文沒有時為 `undefined`。 */
	subName?: string;
	/** 譜表的第一個 `V:`，用來排列分部的先後。 */
	firstVoice: string;
	clef: string;
	brace: ParsedStaff['brace'];
	initKey: number;
	initTime: [number, number];
	voices: ParsedElem[][];
	/** 歌詞行數（`w:` 行的最多組數）；沒有歌詞行時為 0。 */
	lyricRows?: number;
}

/**
 * 將 abcjs 逐行的譜表接成整首曲子的譜表。
 *
 * abcjs 會拿掉某一行沒有內容的譜表，後面的往前遞補，因此依原文的 `V:` 認譜表，不依順序。
 */
/**
 * 每個聲部的歌詞行數：連續的 `w:` 行是同一組系統的歌詞，取各段中最多的行數。
 * 空白的歌詞行（如 `w: * * *`）也會計入，使分部保存的空白行可以還原。
 */
function lyricRowsByVoice(abcText: string, voiceAt: (position: number) => string): Map<string, number> {
	const rows = new Map<string, number>();
	let run = 0;
	let runVoice = '';
	const flush = (): void => {
		if (run > 0) rows.set(runVoice, Math.max(rows.get(runVoice) ?? 0, run));
		run = 0;
	};
	let lineStart = 0;
	for (const line of abcText.split('\n')) {
		if (/^w:/.test(line)) {
			const voice = voiceAt(lineStart);
			if (run > 0 && voice !== runVoice) flush();
			runVoice = voice;
			run += 1;
		} else {
			flush();
		}
		lineStart += line.length + 1;
	}
	flush();
	return rows;
}

function collectStaves(tune: ParsedTune, abcText: string): StaffBucket[] {
	const { order, voiceAt } = locateVoices(abcText);
	const voiceOf = (elems: ParsedElem[]): string | undefined => {
		const music = elems.find((el) => el.el_type === 'note' || el.el_type === 'bar');
		return music?.startChar === undefined ? undefined : voiceAt(music.startChar);
	};
	const subNames = readSubNames(abcText);
	const staffLines = (tune.lines ?? []).map((line) =>
		(line.staff ?? []).map((staff) => ({
			staff,
			ids: (staff.voices ?? []).map(voiceOf).filter((id) => id !== undefined),
		})),
	);
	// 有宣告但整首都沒有音樂的 `V:`，依序對應沒有內容的譜表
	const played = new Set(staffLines.flat().flatMap(({ ids }) => ids));
	const silent = order.filter((id) => !played.has(id));

	const buckets: StaffBucket[] = [];
	const bucketOfVoice = new Map<string, StaffBucket>();
	for (const { staff, ids } of staffLines.flat()) {
		if (ids.length === 0) {
			const id = silent.shift();
			if (id === undefined) continue;
			ids.push(id);
		}
		let bucket = ids.map((id) => bucketOfVoice.get(id)).find(Boolean);
		// abcjs 把換行處的調號與拍號變更放在譜表上，不在聲部元素裡
		const lineStart: ParsedElem[] = [];
		if (bucket && staff.key) lineStart.push({ ...staff.key, el_type: 'key', fromLineStart: true });
		if (bucket && staff.meter) lineStart.push({ ...staff.meter, el_type: 'meter' });
		if (!bucket) {
			bucket = {
				name: (staff.title?.[0] ?? '').trim(),
				subName: subNames.get(ids[0]!),
				firstVoice: ids[0]!,
				clef: staff.clef?.type ?? 'treble',
				brace: staff.brace,
				initKey: keySigToFifths(staff.key),
				initTime: meterToTime(staff.meter),
				voices: [],
			};
			buckets.push(bucket);
		}
		for (const id of ids) bucketOfVoice.set(id, bucket);
		for (const [vIdx, elems] of (staff.voices ?? []).entries()) {
			(bucket.voices[vIdx] ??= []).push(...lineStart, ...elems);
		}
	}
	const rowsOfVoice = lyricRowsByVoice(abcText, voiceAt);
	for (const [id, bucket] of bucketOfVoice) {
		bucket.lyricRows = Math.max(bucket.lyricRows ?? 0, rowsOfVoice.get(id) ?? 0);
	}
	return buckets.sort((a, b) => order.indexOf(a.firstVoice) - order.indexOf(b.firstVoice));
}

/**
 * 將 ABC 記譜文字透過 `abcjs.parseOnly` 匯入並轉換為 `JianpuProject`。
 * 匯入前會自動略過 `%%jianpu` 等顯示指令，並還原原譜音高、多聲部／多分部結構與歌詞。
 */
export async function abcToProject(abcText: string, sourceName = 'import.abc'): Promise<JianpuProject> {
	const cleaned = normalizeLyricLines(prepareAbcText(abcText));
	const abcjs = await importAbcjs();
	const tunes = abcjs.parseOnly(cleaned) as unknown as ParsedTune[];
	const tune = tunes[0];
	if (!tune) {
		throw new Error('ABC 檔案內容無法解析（找不到有效的 X: 曲目）');
	}

	const staffBuckets = collectStaves(tune, cleaned);
	if (staffBuckets.length === 0) {
		throw new Error('ABC 檔案未包含任何音符或譜表');
	}

	const firstBucket = staffBuckets[0]!;
	const initKey = firstBucket.initKey;
	const initTime = firstBucket.initTime;
	const initTempo = tempoToProjectTempo(tune.metaText?.tempo) ?? { beat: '4', bpm: 100 };

	const graceChordsAt = locateGraceChords(cleaned);
	const partsTimelines = staffBuckets.map((bucket) => ({
		bucket,
		voices: bucket.voices.map((elems) =>
			parseVoiceTimeline(elems, bucket.initKey, bucket.initTime, graceChordsAt),
		),
	}));

	let measureCount = 1;
	for (const pt of partsTimelines) {
		for (const vMeasures of pt.voices) {
			let expanded = 0;
			for (const m of vMeasures) expanded += restLength(m);
			if (expanded > measureCount) measureCount = expanded;
		}
	}

	const globalMeasures: GlobalMeasure[] = [];
	let curKey = initKey;
	let curTime: [number, number] = [initTime[0], initTime[1]];
	const refVoices = partsTimelines[0]?.voices ?? [];
	const refPrimary = refVoices[0] ?? [];

	let mCursor = 0;
	for (const m of refPrimary) {
		const span = restLength(m);
		if (m.key !== undefined) curKey = m.key;
		if (m.time !== undefined) curTime = m.time;
		for (let offset = 0; offset < span; offset++) {
			const no = mCursor + 1 + offset;
			globalMeasures.push({
				no,
				time: [curTime[0], curTime[1]],
				key: curKey,
				tempo: no === 1 ? initTempo : offset === 0 ? (m.tempo ?? null) : null,
				barLeft: offset === 0 ? m.barLeft : 'normal',
				barRight: offset === span - 1 ? m.barRight : 'normal',
				volta: offset === 0 ? m.volta : null,
				section: null,
			});
		}
		mCursor += span;
	}
	while (globalMeasures.length < measureCount) {
		const no = globalMeasures.length + 1;
		globalMeasures.push({
			no,
			time: [curTime[0], curTime[1]],
			key: curKey,
			tempo: no === 1 ? initTempo : null,
			barLeft: 'normal',
			barRight: 'normal',
			volta: null,
			section: null,
		});
	}

	const parts: Part[] = partsTimelines.map((pt, pIdx) => {
		const measures = mergeVoices(pt.voices, globalMeasures);
		const clef = abcClefToClef(pt.bucket.clef);
		const part = createPart({
			id: `part-${pIdx + 1}`,
			name: pt.bucket.name || `Part ${pIdx + 1}`,
			octaveBase: clef === 'bass' ? 'C3' : 'C4',
			clef,
			measures,
		});
		if (pt.bucket.subName) part.subName = pt.bucket.subName;
		if (pt.bucket.lyricRows) part.lyricRowCount = pt.bucket.lyricRows;
		return part;
	});

	refineHyphenatedLyrics(parts);

	// 大括號剛好涵蓋兩行譜表時才是大譜表
	staffBuckets.forEach(({ brace }, idx) => {
		if (brace === 'start' && staffBuckets[idx + 1]?.brace === 'end') groupImportedStaves(parts, idx);
	});

	return buildJianpuProject({
		meta: {
			title: (tune.metaText?.title ?? '').trim() || sourceName.replace(/\.[^.]+$/, ''),
			composer: (tune.metaText?.composer ?? '').trim(),
			source: sourceName,
			sourceApp: 'ABC',
		},
		globalMeasures,
		parts,
	});
}
