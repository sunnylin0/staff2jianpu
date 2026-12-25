import { normalizeChordName } from './chord-name';
import { groupImportedStaves } from './grand-staff';
import { buildJianpuProject, createEmptyMeasure, createNoteEvent, createPart } from './project-builder';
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

function stripJianpuDirectives(abcText: string): string {
	return abcText
		.replace(/\r\n?/g, '\n')
		.replace(/^\s*%%jianpu\b[^\n]*(?:\n|$)/gim, '')
		.trim();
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

function convertLyrics(rawLyrics: ParsedLyricItem[] | undefined): LyricEntry[] {
	if (!rawLyrics || rawLyrics.length === 0) return [];
	const out: LyricEntry[] = [];
	for (let i = 0; i < rawLyrics.length; i++) {
		const item = rawLyrics[i]!;
		const rawSyl = (item.syllable ?? '').replace(/~/g, ' ').trim();
		if (!rawSyl) continue;
		if (rawSyl === '_') {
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

interface MeasureAccum {
	events: NoteEvent[];
	multiRest: number | null;
	key?: number;
	time?: [number, number];
	tempo?: { beat: string; bpm: number };
	barLeft: BarLineLeft;
	barRight: BarLineRight;
	volta: string | null;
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

		if (el.rest?.type === 'multimeasure') {
			const count = typeof el.rest.text === 'number' && el.rest.text > 1 ? el.rest.text : 1;
			current.multiRest = count;
			continue;
		}

		if (el.gracenotes && el.gracenotes.length > 0) {
			for (const g of el.gracenotes) {
				const pitch = diatonicPitchToCanonical(g.pitch ?? 0, g.accidental, measureAlters, keyAlters);
				current.events.push(
					createNoteEvent({
						type: 'note',
						pitches: [pitch],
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
		const rawDur = typeof el.duration === 'number' ? el.duration : 0.25;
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
 * 將 ABC 記譜文字透過 `abcjs.parseOnly` 匯入並轉換為 `JianpuProject`。
 * 匯入前會自動略過 `%%jianpu` 等顯示指令，並還原原譜音高、多聲部／多分部結構與歌詞。
 */
export async function abcToProject(abcText: string, sourceName = 'import.abc'): Promise<JianpuProject> {
	const cleaned = stripJianpuDirectives(abcText);
	const abcjs = await importAbcjs();
	const tunes = abcjs.parseOnly(cleaned) as unknown as ParsedTune[];
	const tune = tunes[0];
	if (!tune) {
		throw new Error('ABC 檔案內容無法解析（找不到有效的 X: 曲目）');
	}

	const staffBuckets: Array<{
		name: string;
		clef: string;
		brace: ParsedStaff['brace'];
		initKey: number;
		initTime: [number, number];
		voices: ParsedElem[][];
	}> = [];

	for (const line of tune.lines ?? []) {
		const staves = line.staff ?? [];
		for (let sIdx = 0; sIdx < staves.length; sIdx++) {
			const st = staves[sIdx]!;
			let bucket = staffBuckets[sIdx];
			// abcjs 把換行處的調號與拍號變更放在譜表上，不在聲部元素裡
			const lineStart: ParsedElem[] = [];
			if (bucket && st.key) lineStart.push({ ...st.key, el_type: 'key', fromLineStart: true });
			if (bucket && st.meter) lineStart.push({ ...st.meter, el_type: 'meter' });
			if (!bucket) {
				bucket = {
					name: (st.title?.[0] ?? '').trim() || `Part ${sIdx + 1}`,
					clef: st.clef?.type ?? 'treble',
					brace: st.brace,
					initKey: keySigToFifths(st.key),
					initTime: meterToTime(st.meter),
					voices: [],
				};
				staffBuckets[sIdx] = bucket;
			}
			const stVoices = st.voices ?? [];
			for (let vIdx = 0; vIdx < stVoices.length; vIdx++) {
				if (!bucket.voices[vIdx]) bucket.voices[vIdx] = [];
				bucket.voices[vIdx]!.push(...lineStart, ...stVoices[vIdx]!);
			}
		}
	}

	if (staffBuckets.length === 0) {
		throw new Error('ABC 檔案未包含任何音符或譜表');
	}

	const firstBucket = staffBuckets[0]!;
	const initKey = firstBucket.initKey;
	const initTime = firstBucket.initTime;
	const initTempo = tempoToProjectTempo(tune.metaText?.tempo) ?? { beat: '4', bpm: 100 };

	const partsTimelines = staffBuckets.map((bucket) => ({
		bucket,
		voices: bucket.voices.map((elems) => parseVoiceTimeline(elems, bucket.initKey, bucket.initTime)),
	}));

	let measureCount = 1;
	for (const pt of partsTimelines) {
		for (const vMeasures of pt.voices) {
			let expanded = 0;
			for (const m of vMeasures) expanded += m.multiRest && m.multiRest > 1 ? m.multiRest : 1;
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
		const span = m.multiRest && m.multiRest > 1 ? m.multiRest : 1;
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
		const measureByNo = new Map<number, PartMeasure>();
		for (let vIdx = 0; vIdx < pt.voices.length; vIdx++) {
			const vMeasures = pt.voices[vIdx]!;
			let no = 1;
			for (const m of vMeasures) {
				const span = m.multiRest && m.multiRest > 1 ? m.multiRest : 1;
				let pm = measureByNo.get(no);
				if (!pm) {
					pm = {
						no,
						multiRest: span > 1 ? span : null,
						voices: [],
						dynamics: [],
						texts: [],
					};
					measureByNo.set(no, pm);
				}
				while (pm.voices.length <= vIdx) {
					pm.voices.push({ events: [] });
				}
				pm.voices[vIdx] = { events: m.events };
				no += span;
			}
		}

		const measures: PartMeasure[] = [];
		for (let i = 0; i < globalMeasures.length;) {
			const gm = globalMeasures[i]!;
			const pm = measureByNo.get(gm.no) ?? createEmptyMeasure(gm.no);
			measures.push(pm);
			i += pm.multiRest && pm.multiRest > 1 ? pm.multiRest : 1;
		}

		const clef = abcClefToClef(pt.bucket.clef);
		return createPart({
			id: `part-${pIdx + 1}`,
			name: pt.bucket.name,
			octaveBase: clef === 'bass' ? 'C3' : 'C4',
			clef,
			measures,
		});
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
