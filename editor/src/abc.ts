import { resolveLayout } from './styles';
import { STEPS, STEP_SEMITONES, keyAlter } from './theory';
import type {
	CanonicalPitch,
	DurationValue,
	GlobalMeasure,
	JianpuProject,
	NoteEvent,
	Part,
	PartMeasure,
} from './types';

export interface AbcExportOptions {
	/** 是否於 ABC 檔頭加入 `%%jianpu 1` 簡譜相容提示指令 */
	jianpuDirective?: boolean;
}

export interface AbcEventMapping {
	measureNo: number;
	voiceIdx: number;
	eventIdx: number;
	startChar: number;
	endChar: number;
}

export interface AbcConversionResult {
	abc: string;
	partIdx: number;
	partName: string;
	clef: 'treble' | 'bass';
	mappings: AbcEventMapping[];
	/** 倚音事件（"m:v:e"）對應至緊隨其後的本音事件鍵值，供五線譜同步高亮使用 */
	graceAliases: Record<string, string>;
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

function abcKeyName(key: number): string {
	return ABC_KEYS[key] ?? 'C';
}

function sanitizeAbcHeaderText(text: string): string {
	return text.replace(/[\r\n]+/g, ' ').trim();
}

function sanitizeAbcQuoteText(text: string): string {
	return text.replace(/["\\\r\n]/g, ' ').trim();
}

function sanitizeAbcLyricWord(text: string): string {
	return text
		.replace(/[\r\n]+/g, ' ')
		.trim()
		.replace(/\s+/g, '~');
}

function inferClef(part: Part): 'treble' | 'bass' {
	let sum = 0;
	let count = 0;
	for (const m of part.measures) {
		for (const v of m.voices) {
			for (const ev of v.events) {
				if (ev.type === 'rest') continue;
				for (const p of ev.pitches) {
					sum += (p.octave + 1) * 12 + STEP_SEMITONES[p.step] + p.alter;
					count += 1;
				}
			}
		}
	}
	if (count === 0) return 'treble';
	return sum / count < 58 ? 'bass' : 'treble';
}

function durationToAbcSuffix(duration: DurationValue, dots: number): string {
	const [baseNum, baseDen] = DURATION_EIGHTH_FRAC[duration] ?? [1, 1];
	const safeDots = Math.max(0, Math.min(2, Math.trunc(dots)));
	const dotNum = (1 << (safeDots + 1)) - 1;
	const dotDen = 1 << safeDots;
	return ratioToAbcLength(baseNum * dotNum, baseDen * dotDen);
}

function formatAbcPitch(
	pitch: CanonicalPitch,
	measureAlters: Map<string, number>,
	keyAlters: number[],
): string {
	const letterIdx = STEPS.indexOf(pitch.step);
	const alterKey = `${pitch.step}${pitch.octave}`;
	const currentAlter = measureAlters.get(alterKey) ?? keyAlters[letterIdx] ?? 0;
	let acc = '';
	if (pitch.alter !== currentAlter) {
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
	}
	if (pitch.octave >= 5) {
		return `${acc}${pitch.step.toLowerCase()}${"'".repeat(pitch.octave - 5)}`;
	}
	return `${acc}${pitch.step}${','.repeat(Math.max(0, 4 - pitch.octave))}`;
}

function formatAbcTempo(tempo: { beat: string; bpm: number }): string {
	const rawBeat = tempo.beat.trim();
	let baseDur: DurationValue = '4';
	let dots = 0;
	if (rawBeat.endsWith('..')) dots = 2;
	else if (rawBeat.endsWith('.')) dots = 1;
	const stripped = rawBeat.replace(/\.+$/, '');
	if (stripped in DURATION_EIGHTH_FRAC) {
		baseDur = stripped as DurationValue;
	}
	const unitMap: Record<DurationValue, string> = {
		'1': '1/1',
		'2': '1/2',
		'4': '1/4',
		'8': '1/8',
		'16': '1/16',
		'32': '1/32',
		'64': '1/64',
	};
	const unit = dots > 0 ? `1/${baseDur}${'.'.repeat(dots)}` : unitMap[baseDur];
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
	if (gm.barRight === 'double') return nextRepeatStart ? '||:' : '||';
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
	['staccato', '!staccato!'],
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
		return `${decPrefix}${formatAbcPitch(ev.pitches[0]!, measureAlters, keyAlters)}${durSuffix}${tie}`;
	}
	const chordNotes = ev.pitches.map((p) => formatAbcPitch(p, measureAlters, keyAlters)).join('');
	return `${decPrefix}[${chordNotes}]${durSuffix}${tie}`;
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
	const byNo = new Map<number, PartMeasure>(part.measures.map((pm) => [pm.no, pm]));
	const slots: MeasureSlot[] = [];
	for (let i = 0; i < globalMeasures.length;) {
		const gm = globalMeasures[i]!;
		const pm = byNo.get(gm.no) ?? {
			no: gm.no,
			multiRest: null,
			voices: [{ events: [] }],
			dynamics: [],
			texts: [],
		};
		const span = pm.multiRest && pm.multiRest > 1 ? pm.multiRest : 1;
		const endGm = span > 1 ? globalMeasures[Math.min(globalMeasures.length - 1, i + span - 1)] : undefined;
		const effectiveGm: GlobalMeasure =
			endGm && endGm.barRight !== 'normal' ? { ...gm, barRight: endGm.barRight } : gm;
		slots.push({ gm: effectiveGm, pm });
		i += span;
	}
	return slots;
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

function buildAbcHeader(
	project: JianpuProject,
	part: Part,
	initKey: number,
	initTime: [number, number],
	initTempoStr: string,
	clef: 'treble' | 'bass',
	maxVoices: number,
): string {
	const titleText = part.name ? `${project.meta.title} - ${part.name}` : project.meta.title;
	const lines = buildBaseHeaderLines(titleText, '', initTime, initTempoStr, false);
	if (maxVoices > 1) {
		const voiceNums = Array.from({ length: maxVoices }, (_, idx) => String(idx + 1)).join(' ');
		lines.push(`%%score (${voiceNums})`);
	}
	lines.push(`K:${abcKeyName(initKey)} clef=${clef}`);
	return lines.join('\n');
}

function buildTupletPrefix(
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

interface MeasureEventsOutput {
	text: string;
	mappings: AbcEventMapping[];
	graceAliases: Record<string, string>;
}

function emitMeasureEvents(
	events: NoteEvent[],
	gm: GlobalMeasure,
	voiceIdx: number,
	activeKey: number,
	baseCharOffset: number,
	lyricColumns: Array<Map<number, string>>,
	versesInChunk: Set<number>,
): MeasureEventsOutput {
	if (events.length === 0) {
		const barLen = ratioToAbcLength(gm.time[0] * 8, gm.time[1]) || '1';
		return {
			text: `${voiceIdx === 0 ? 'z' : 'x'}${barLen}`,
			mappings: [],
			graceAliases: {},
		};
	}

	const keyAlters = keyAlter(activeKey);
	const measureAlters = new Map<string, number>();
	const mappings: AbcEventMapping[] = [];
	const graceAliases: Record<string, string> = {};
	let activeTupletId: string | null = null;
	let out = '';
	let pendingGraceIndices: number[] = [];
	let idx = 0;

	while (idx < events.length) {
		const ev = events[idx]!;
		if (ev.grace) {
			let graceBody = '';
			while (idx < events.length && events[idx]!.grace) {
				pendingGraceIndices.push(idx);
				for (const p of events[idx]!.pitches) {
					graceBody += formatAbcPitch(p, measureAlters, keyAlters);
				}
				idx += 1;
			}
			out += `{${graceBody}} `;
			continue;
		}

		if (pendingGraceIndices.length > 0) {
			const ownerKey = `${gm.no}:${voiceIdx}:${idx}`;
			for (const gIdx of pendingGraceIndices) {
				graceAliases[`${gm.no}:${voiceIdx}:${gIdx}`] = ownerKey;
			}
			pendingGraceIndices = [];
		}

		const tup = buildTupletPrefix(events, idx, activeTupletId);
		activeTupletId = tup.nextTupletId;
		let prefix = tup.prefix;
		if (ev.slurStart.length > 0) prefix += '('.repeat(ev.slurStart.length);
		prefix += formatChordNamePrefix(ev);
		if (ev.type === 'rest') prefix += formatRestAnnotation(ev);

		out += prefix;
		const startChar = baseCharOffset + out.length;
		out += formatEventToken(ev, measureAlters, keyAlters);
		const endChar = baseCharOffset + out.length;
		mappings.push({ measureNo: gm.no, voiceIdx, eventIdx: idx, startChar, endChar });

		if (ev.slurEnd.length > 0) out += ')'.repeat(ev.slurEnd.length);
		collectNonRestLyrics(ev, lyricColumns, versesInChunk);

		if (idx + 1 < events.length) {
			const nextIsSameTuplet =
				!events[idx + 1]!.grace && ev.tuplet && events[idx + 1]!.tuplet?.id === ev.tuplet.id;
			if (!nextIsSameTuplet) out += ' ';
		}
		idx += 1;
	}

	return { text: out, mappings, graceAliases };
}

function renderVoiceChunk(
	chunk: MeasureSlot[],
	chunkStart: number,
	allSlots: MeasureSlot[],
	voiceIdx: number,
	voicePrefix: string,
	emitTempo: boolean,
	vState: VoiceRenderState,
	cursorStart: number,
): {
	lines: string[];
	nextCursor: number;
	mappings: AbcEventMapping[];
	graceAliases: Record<string, string>;
} {
	let lineStr = voicePrefix;
	const lyricColumns: Array<Map<number, string>> = [];
	const versesInChunk = new Set<number>();
	const mappings: AbcEventMapping[] = [];
	const graceAliases: Record<string, string> = {};

	for (let sIdx = 0; sIdx < chunk.length; sIdx++) {
		const slot = chunk[sIdx]!;
		const globalIdx = chunkStart + sIdx;
		const prevSlot = sIdx > 0 ? chunk[sIdx - 1] : undefined;
		const nextSlot = globalIdx + 1 < allSlots.length ? allSlots[globalIdx + 1] : undefined;
		const { gm, pm } = slot;

		const needsLeftRepeat = gm.barLeft === 'repeatStart' && (sIdx === 0 || prevSlot?.gm.barRight === 'final');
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

		if (pm.multiRest && pm.multiRest > 1) {
			lineStr += `Z${pm.multiRest}`;
		} else {
			const emitted = emitMeasureEvents(
				pm.voices[voiceIdx]?.events ?? [],
				gm,
				voiceIdx,
				vState.activeKey,
				cursorStart + lineStr.length,
				lyricColumns,
				versesInChunk,
			);
			lineStr += emitted.text;
			mappings.push(...emitted.mappings);
			Object.assign(graceAliases, emitted.graceAliases);
		}

		const isLineEnd = sIdx + 1 === chunk.length;
		lineStr += ` ${formatBarRight(gm, nextSlot?.gm, isLineEnd)}`;
		if (!isLineEnd) lineStr += ' ';
	}

	const lines = [lineStr];
	let nextCursor = cursorStart + lineStr.length + 1;
	if (versesInChunk.size > 0 && lyricColumns.length > 0) {
		const sortedVerses = [...versesInChunk].sort((a, b) => a - b);
		for (const v of sortedVerses) {
			const wLine = `w: ${lyricColumns.map((col) => col.get(v) ?? '*').join(' ')}`;
			lines.push(wLine);
			nextCursor += wLine.length + 1;
		}
	}

	return { lines, nextCursor, mappings, graceAliases };
}

/**
 * 將專案檔中的指定分部轉換為以原譜音高（CanonicalPitch）與全曲小節骨架為基準的 ABC 記譜字串，
 * 並建立每個事件在 ABC 字串中的字元範圍對照，供五線譜互動與同步高亮使用。
 */
export function projectToAbc(project: JianpuProject, partIdx: number): AbcConversionResult {
	const part = project.parts[partIdx];
	if (!part) {
		return {
			abc: 'X:1\nM:4/4\nL:1/8\nK:C\nz8|]',
			partIdx,
			partName: '',
			clef: 'treble',
			mappings: [],
			graceAliases: {},
		};
	}

	const clef = inferClef(part);
	const firstGm = project.global.measures[0];
	const initKey = firstGm?.key ?? 0;
	const initTime: [number, number] = firstGm?.time ?? [4, 4];
	const initTempoStr = formatAbcTempo(firstGm?.tempo ?? { beat: '4', bpm: 100 });

	const slots = buildMeasureSlots(project.global.measures, part);
	let maxVoices = 1;
	for (const s of slots) {
		if (s.pm.voices.length > maxVoices) maxVoices = s.pm.voices.length;
	}

	const header = buildAbcHeader(project, part, initKey, initTime, initTempoStr, clef, maxVoices);
	const outLines: string[] = [header];
	let cursor = header.length + 1;

	const mappings: AbcEventMapping[] = [];
	const graceAliases: Record<string, string> = {};
	const barsPerLine = resolveLayout(project.layout).barsPerLine;

	const voiceStates: VoiceRenderState[] = Array.from({ length: maxVoices }, () => ({
		activeKey: initKey,
		activeTime: [initTime[0], initTime[1]],
		activeTempoStr: initTempoStr,
	}));

	for (let chunkStart = 0; chunkStart < slots.length; chunkStart += barsPerLine) {
		const chunk = slots.slice(chunkStart, chunkStart + barsPerLine);
		for (let voiceIdx = 0; voiceIdx < maxVoices; voiceIdx++) {
			const voicePrefix = maxVoices > 1 ? `[V:${voiceIdx + 1}] ` : '';
			const res = renderVoiceChunk(
				chunk,
				chunkStart,
				slots,
				voiceIdx,
				voicePrefix,
				voiceIdx === 0,
				voiceStates[voiceIdx]!,
				cursor,
			);
			outLines.push(...res.lines);
			cursor = res.nextCursor;
			mappings.push(...res.mappings);
			Object.assign(graceAliases, res.graceAliases);
		}
	}

	return {
		abc: outLines.join('\n'),
		partIdx,
		partName: part.name,
		clef,
		mappings,
		graceAliases,
	};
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
	const barsPerLine = resolveLayout(project.layout).barsPerLine;

	const partPlans = project.parts.map((part, pIdx) => {
		const clef = inferClef(part);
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
		for (let vIdx = 0; vIdx < plan.voiceIds.length; vIdx++) {
			const nameAttr = vIdx === 0 && partTitle ? ` name="${partTitle}"` : '';
			headerLines.push(`V:${plan.voiceIds[vIdx]!} clef=${plan.clef}${nameAttr}`);
		}
	}

	const gms = project.global.measures;
	const outLines = [...headerLines];
	let cursor = headerLines.join('\n').length + 1;

	for (let gmIdx = 0; gmIdx < gms.length; gmIdx += barsPerLine) {
		const startNo = gms[gmIdx]!.no;
		const endNo = gms[Math.min(gms.length - 1, gmIdx + barsPerLine - 1)]!.no;
		for (let pIdx = 0; pIdx < partPlans.length; pIdx++) {
			const plan = partPlans[pIdx]!;
			const firstIdx = plan.slots.findIndex((s) => s.gm.no >= startNo && s.gm.no <= endNo);
			if (firstIdx < 0) continue;
			const chunk = plan.slots.filter((s) => s.gm.no >= startNo && s.gm.no <= endNo);
			for (let vIdx = 0; vIdx < plan.maxVoices; vIdx++) {
				const voicePrefix = `[V:${plan.voiceIds[vIdx]!}] `;
				const res = renderVoiceChunk(
					chunk,
					firstIdx,
					plan.slots,
					vIdx,
					voicePrefix,
					pIdx === 0 && vIdx === 0,
					plan.voiceStates[vIdx]!,
					cursor,
				);
				outLines.push(...res.lines);
				cursor = res.nextCursor;
			}
		}
	}

	return outLines.join('\n');
}
