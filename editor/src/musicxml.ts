import {
	joinChordNames,
	musicXmlKindToSuffix,
	normalizeChordName,
	parseChordName,
	splitChordNames,
	suffixToMusicXmlKind,
} from './chord-name';
import { unzipSync } from 'fflate';
import { groupImportedStaves } from './grand-staff';
import { isMultiRest, measureColumns, restLength } from './multi-rest';
import { buildJianpuProject, createNoteEvent, createPart, createRestEvent } from './project-builder';
import { pairSlurs } from './slur-ids';
import {
	measureQuarterBeats,
	BEAT_EPSILON,
	eventDurationTicks,
	eventQuarterBeats,
	notateBeats,
	parseTempoBeat,
	pitchToMidi,
	resolveClef,
	wholeFractionToDuration,
} from './theory';
import {
	childText,
	decodeXmlBytes,
	escapeXmlText,
	findChild,
	findChildren,
	parseXml,
	type XmlNode,
} from './xml';
import type {
	BarLineLeft,
	BarLineRight,
	CanonicalPitch,
	Clef,
	DurationValue,
	GlobalMeasure,
	JianpuProject,
	LyricEntry,
	NoteEvent,
	Part,
	PartMeasure,
} from './types';
import { voltaPasses, voltaSpans } from './volta';

type TupletInfo = NonNullable<NoteEvent['tuplet']>;
type DynamicEntry = PartMeasure['dynamics'][number];
type TextEntry = PartMeasure['texts'][number];

const EXPORT_DIVISIONS = 960;

/** MusicXML 譜號記號與專案譜號的對照；其他記號（打擊、TAB）不保存。 */
const SIGN_TO_CLEF: Partial<Record<string, Clef>> = { G: 'treble', C: 'alto', F: 'bass' };
const CLEF_XML: Record<Clef, string> = {
	treble: '<sign>G</sign><line>2</line>',
	alto: '<sign>C</sign><line>3</line>',
	bass: '<sign>F</sign><line>4</line>',
};

const MUSICXML_TYPE_TO_DURATION: Record<string, DurationValue> = {
	whole: '1',
	half: '2',
	quarter: '4',
	eighth: '8',
	'16th': '16',
	'32nd': '32',
	'64th': '64',
	breve: '1',
};

const DURATION_TO_MUSICXML_TYPE: Record<DurationValue, string> = {
	'1': 'whole',
	'2': 'half',
	'4': 'quarter',
	'8': 'eighth',
	'16': '16th',
	'32': '32nd',
	'64': '64th',
};

const METRONOME_BEAT_UNIT_MAP: Record<string, string> = {
	whole: '1',
	half: '2',
	quarter: '4',
	eighth: '8',
	'16th': '16',
	'32nd': '32',
	'64th': '64',
};

const DURATION_TO_BEAT_UNIT: Record<string, string> = {
	'1': 'whole',
	'2': 'half',
	'4': 'quarter',
	'8': 'eighth',
	'16': '16th',
	'32': '32nd',
	'64': '64th',
};

const KNOWN_DYNAMICS = new Set([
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
	'rfz',
]);

function parseMusicXmlTree(rawXml: string): XmlNode | null {
	return parseXml(rawXml, {
		strict: false,
		allowDoctype: true,
		stripPrefix: false,
		trackTail: false,
		entityPolicy: 'strictText',
	});
}

function sanitizeText(raw: string): string {
	let out = '';
	for (let i = 0; i < raw.length; i++) {
		const code = raw.charCodeAt(i);
		if (code >= 0x20 && code !== 0x7f && code !== 0xfffe && code !== 0xffff && code !== 0xfffd) {
			out += raw[i]!;
		}
	}
	return out.trim();
}

function extractXmlBytesFromInput(bytes: Uint8Array): Uint8Array {
	if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
		const archive = unzipSync(bytes);
		const containerEntry =
			archive['META-INF/container.xml'] ??
			Object.entries(archive).find(([name]) => name.toLowerCase() === 'meta-inf/container.xml')?.[1];
		if (containerEntry) {
			const containerTree = parseMusicXmlTree(decodeXmlBytes(containerEntry));
			const rootfiles = containerTree ? findChild(containerTree, 'rootfiles') : undefined;
			const firstRoot = rootfiles ? findChild(rootfiles, 'rootfile') : undefined;
			const fullPath = firstRoot?.attrib['full-path'];
			if (fullPath && archive[fullPath]) {
				return archive[fullPath]!;
			}
		}
		const fallback = Object.entries(archive).find(
			([name]) =>
				!name.toLowerCase().startsWith('meta-inf/') &&
				(name.toLowerCase().endsWith('.musicxml') || name.toLowerCase().endsWith('.xml')),
		);
		if (!fallback) {
			throw new Error('.mxl 壓縮檔內找不到 MusicXML 主檔');
		}
		return fallback[1];
	}
	return bytes;
}

function parseNoteDuration(
	noteNode: XmlNode,
	divisions: number,
): { duration: DurationValue; dots: 0 | 1 | 2; ticks: number } {
	const rawTicks = Number.parseFloat(childText(noteNode, 'duration'));
	const ticks = Number.isFinite(rawTicks) && rawTicks > 0 ? rawTicks : 0;
	const typeName = childText(noteNode, 'type');
	const dots = Math.min(2, findChildren(noteNode, 'dot').length) as 0 | 1 | 2;

	if (typeName && typeName in MUSICXML_TYPE_TO_DURATION) {
		return { duration: MUSICXML_TYPE_TO_DURATION[typeName]!, dots, ticks };
	}

	const div = divisions > 0 ? divisions : 1;
	const wholeFrac = ticks > 0 ? ticks / (div * 4) : 0.25;
	const estimated = wholeFractionToDuration(wholeFrac);
	return { duration: estimated.duration, dots: estimated.dots, ticks };
}

/** 找出指定拍位（四分音符為 1）最接近的非倚音事件索引；距離相同時取前面的。 */
function eventIndexAtBeat(events: readonly NoteEvent[], beat: number): number {
	let onset = 0;
	let best = 0;
	let bestDistance = Infinity;
	events.forEach((ev, i) => {
		if (ev.grace) return;
		const distance = Math.abs(onset / EXPORT_DIVISIONS - beat);
		if (distance < bestDistance - 1e-3) {
			best = i;
			bestDistance = distance;
		}
		onset += noteEventDurationTicks(ev);
	});
	return best;
}

/** 將 `<harmony>` 還原成和弦名稱；`<kind text>` 為來源實際顯示的文字，優先採用；其結尾的空白是到下一個和弦的間隔。 */
function parseHarmony(node: XmlNode): string | null {
	const accidental = (alter: string): string => ({ '1': '#', '-1': 'b' })[alter] ?? '';
	const root = findChild(node, 'root');
	const kind = findChild(node, 'kind');
	const kindText = kind?.attrib['text'] ?? musicXmlKindToSuffix(childText(node, 'kind'));
	const suffix = kindText.trimEnd();
	const gap = kindText.slice(suffix.length);
	const rootStep = root && findChild(root, 'root-step');
	if (!root || !rootStep) return null;
	if (rootStep.attrib['text'] === '') return suffix ? suffix + gap : null;
	const bass = findChild(node, 'bass');
	const bassText = bass ? `/${childText(bass, 'bass-step')}${accidental(childText(bass, 'bass-alter'))}` : '';
	const name = normalizeChordName(
		`${childText(root, 'root-step')}${accidental(childText(root, 'root-alter'))}${suffix}${bassText}`,
	);
	return name && name + gap;
}

function parseLyrics(noteNode: XmlNode): LyricEntry[] {
	const lyricNodes = findChildren(noteNode, 'lyric');
	const out: LyricEntry[] = [];
	for (let i = 0; i < lyricNodes.length; i++) {
		const ln = lyricNodes[i]!;
		const numAttr = Number.parseInt(ln.attrib['number'] ?? String(i + 1), 10);
		const verse = Number.isFinite(numAttr) && numAttr > 0 ? numAttr : i + 1;
		const extendNode = findChild(ln, 'extend');
		const textVal = sanitizeText(childText(ln, 'text'));
		if (extendNode && !textVal) {
			out.push({ verse, text: '', syllabic: 'end', extend: true });
			continue;
		}
		if (!textVal) continue;
		const sylRaw = childText(ln, 'syllabic');
		const syllabic: LyricEntry['syllabic'] =
			sylRaw === 'begin' || sylRaw === 'middle' || sylRaw === 'end' ? sylRaw : 'single';
		out.push({ verse, text: textVal, syllabic });
	}
	out.sort((a, b) => a.verse - b.verse);
	return out;
}

interface ParsedMeasureRecord {
	no: number;
	key?: number;
	time?: [number, number];
	tempo?: { beat: string; bpm: number };
	barLeft: BarLineLeft;
	barRight: BarLineRight;
	volta: string | null;
	multiRest: number | null;
	/** 音符與休止實際寫到第幾拍（四分音符為 1）。 */
	beats: number;
	/** `(staffNum)` -> ordered `(voiceId -> events)` */
	eventsByStaff: Map<number, Map<string, NoteEvent[]>>;
	dynamicsByStaff: Map<number, DynamicEntry[]>;
	textsByStaff: Map<number, TextEntry[]>;
}

interface PartState {
	divisions: number;
	staves: number;
	clefs: Map<number, string>;
	/** 各譜表最先出現的譜號；樂曲中途換譜號不影響它。 */
	firstClefs: Map<number, string>;
}

function parseDirectionTempo(dirNode: XmlNode): { beat: string; bpm: number } | null {
	const dirTypes = findChildren(dirNode, 'direction-type');
	for (const dt of dirTypes) {
		const metro = findChild(dt, 'metronome');
		if (!metro) continue;
		const unit = childText(metro, 'beat-unit');
		const bpm = Number.parseFloat(childText(metro, 'per-minute'));
		if (!Number.isFinite(bpm) || bpm <= 0) continue;
		const base = METRONOME_BEAT_UNIT_MAP[unit] ?? '4';
		const dots = findChildren(metro, 'beat-unit-dot').length;
		return { beat: `${base}${'.'.repeat(Math.min(2, dots))}`, bpm: Math.round(bpm) };
	}
	const soundNode = findChild(dirNode, 'sound');
	if (soundNode?.attrib['tempo']) {
		const bpm = Number.parseFloat(soundNode.attrib['tempo']);
		if (Number.isFinite(bpm) && bpm > 0) {
			return { beat: '4', bpm: Math.round(bpm) };
		}
	}
	return null;
}

/** `<note>` 是否為連結線的起點；`<tie>` 與 `<tied>` 只有其中一種也算。 */
function hasTieStart(noteNode: XmlNode): boolean {
	const notations = findChild(noteNode, 'notations');
	const ties = [...findChildren(noteNode, 'tie'), ...(notations ? findChildren(notations, 'tied') : [])];
	return ties.some((node) => node.attrib['type'] === 'start');
}

/** 以休止填滿一段空拍；一般時值寫不出來時，沿用相鄰的連音，沒有時用三連音。 */
function restsForGap(start: number, end: number, neighbor: TupletInfo | null, newId: string): NoteEvent[] {
	const plain = notateBeats(end - start, start);
	const written = plain?.reduce((sum, piece) => sum + piece.beats, 0) ?? 0;
	// 連音的空拍不能以長度相近的一般休止代替
	if (plain && Math.abs(written - (end - start)) < 1e-3)
		return plain.map(({ duration, dots }) => createRestEvent(duration, dots));
	const tuplet = neighbor ?? { id: newId, actual: 3, normal: 2 };
	const pieces = notateBeats(((end - start) * tuplet.actual) / tuplet.normal, start) ?? [];
	return pieces.map(({ duration, dots }) => ({ ...createRestEvent(duration, dots), tuplet }));
}

/** 將聲部在小節內空出的拍子補成休止，讓後面的音留在原本的拍點；`beats` 為小節實際的拍數。 */
function fillVoiceGaps(
	items: ReadonlyArray<{ start: number; end: number; event: NoteEvent }>,
	beats: number,
): NoteEvent[] {
	const out: NoteEvent[] = [];
	let reached = 0;
	const fillTo = (beat: number, next?: NoteEvent): void => {
		if (beat - reached > BEAT_EPSILON) {
			const neighbor = out.at(-1)?.tuplet ?? next?.tuplet ?? null;
			out.push(...restsForGap(reached, beat, neighbor, `gap${out.length}`));
		}
		reached = Math.max(reached, beat);
	};
	for (const { start, end, event } of items) {
		fillTo(start, event);
		out.push(event);
		reached = Math.max(reached, end);
	}
	fillTo(beats);
	return out;
}

function parseMeasureNode(measureNode: XmlNode, fallbackNo: number, state: PartState): ParsedMeasureRecord {
	const parsedNo = Number.parseInt(measureNode.attrib['number'] ?? '', 10);
	const no = Number.isFinite(parsedNo) && parsedNo > 0 ? parsedNo : fallbackNo;

	const record: ParsedMeasureRecord = {
		no,
		barLeft: 'normal',
		barRight: 'normal',
		volta: null,
		multiRest: null,
		beats: 0,
		eventsByStaff: new Map(),
		dynamicsByStaff: new Map(),
		textsByStaff: new Map(),
	};

	interface BucketItem {
		tick: number;
		order: number;
		event: NoteEvent;
		/** 來源標示的長度；倚音為 0。 */
		ticks: number;
	}
	interface VoiceBucket {
		items: BucketItem[];
		tupletSeq: number;
		activeTuplet: TupletInfo | null;
	}
	const staffVoiceBuckets = new Map<number, Map<string, VoiceBucket>>();
	const getOrCreateVoiceBucket = (staffNum: number, voiceId: string): VoiceBucket => {
		let voiceMap = staffVoiceBuckets.get(staffNum);
		if (!voiceMap) {
			voiceMap = new Map();
			staffVoiceBuckets.set(staffNum, voiceMap);
		}
		let bucket = voiceMap.get(voiceId);
		if (!bucket) {
			bucket = { items: [], tupletSeq: 0, activeTuplet: null };
			voiceMap.set(voiceId, bucket);
		}
		return bucket;
	};

	let cursorTicks = 0;
	/** 小節內最晚寫到的位置，包含以 `<forward>` 空出的拍子。 */
	let endTick = 0;
	let orderSeq = 0;
	/** 各譜表等待下一個音符的和弦名稱。 */
	const pendingChordNames = new Map<number, string[]>();

	for (const child of measureNode.children) {
		if (child.tag === 'attributes') {
			const divStr = childText(child, 'divisions');
			if (divStr) {
				const d = Number.parseFloat(divStr);
				if (Number.isFinite(d) && d > 0) state.divisions = d;
			}
			const stavesStr = childText(child, 'staves');
			if (stavesStr) {
				const s = Number.parseInt(stavesStr, 10);
				if (Number.isFinite(s) && s > state.staves) state.staves = s;
			}
			for (const clefNode of findChildren(child, 'clef')) {
				const cNum = Number.parseInt(clefNode.attrib['number'] ?? '1', 10) || 1;
				const sign = childText(clefNode, 'sign');
				if (!sign) continue;
				state.clefs.set(cNum, sign);
				if (!state.firstClefs.has(cNum)) state.firstClefs.set(cNum, sign);
			}
			const keyNode = findChild(child, 'key');
			if (keyNode) {
				const fifths = Number.parseInt(childText(keyNode, 'fifths'), 10);
				if (Number.isFinite(fifths)) record.key = fifths;
			}
			const timeNode = findChild(child, 'time');
			if (timeNode) {
				const beats = Number.parseInt(childText(timeNode, 'beats'), 10);
				const beatType = Number.parseInt(childText(timeNode, 'beat-type'), 10);
				if (Number.isFinite(beats) && beats > 0 && Number.isFinite(beatType) && beatType > 0) {
					record.time = [beats, beatType];
				}
			}
			const mStyle = findChild(child, 'measure-style');
			if (mStyle) {
				const multStr = childText(mStyle, 'multiple-rest');
				const mult = Number.parseInt(multStr, 10);
				if (Number.isFinite(mult) && mult > 1) record.multiRest = mult;
			}
			continue;
		}

		if (child.tag === 'backup') {
			const dur = Number.parseFloat(childText(child, 'duration'));
			if (Number.isFinite(dur) && dur > 0) {
				cursorTicks = Math.max(0, cursorTicks - dur);
			}
			continue;
		}

		if (child.tag === 'forward') {
			const dur = Number.parseFloat(childText(child, 'duration'));
			if (Number.isFinite(dur) && dur > 0) {
				cursorTicks += dur;
				endTick = Math.max(endTick, cursorTicks);
			}
			continue;
		}

		if (child.tag === 'harmony') {
			const staffNum = Number.parseInt(childText(child, 'staff') || '1', 10) || 1;
			const name = parseHarmony(child);
			if (name) pendingChordNames.set(staffNum, [...(pendingChordNames.get(staffNum) ?? []), name]);
			continue;
		}

		if (child.tag === 'direction') {
			const tempo = parseDirectionTempo(child);
			if (tempo) record.tempo = tempo;

			const staffNum = Number.parseInt(childText(child, 'staff') || '1', 10) || 1;
			const at = state.divisions > 0 ? Math.round((cursorTicks / state.divisions) * 1000) / 1000 : 0;
			for (const dt of findChildren(child, 'direction-type')) {
				const dynNode = findChild(dt, 'dynamics');
				if (dynNode) {
					for (const sym of dynNode.children) {
						if (KNOWN_DYNAMICS.has(sym.tag)) {
							const arr = record.dynamicsByStaff.get(staffNum) ?? [];
							arr.push({ at, text: sym.tag });
							record.dynamicsByStaff.set(staffNum, arr);
						}
					}
				}
				const wordsNode = findChild(dt, 'words');
				if (wordsNode) {
					const wText = sanitizeText(wordsNode.text);
					if (wText) {
						const arr = record.textsByStaff.get(staffNum) ?? [];
						arr.push({
							at,
							text: wText,
							class: child.attrib['placement'] === 'below' ? 'below' : 'above',
						});
						record.textsByStaff.set(staffNum, arr);
					}
				}
			}
			continue;
		}

		if (child.tag === 'barline') {
			const loc = child.attrib['location'] ?? 'right';
			const barStyle = childText(child, 'bar-style');
			const repeatNode = findChild(child, 'repeat');
			const endingNode = findChild(child, 'ending');
			if (endingNode?.attrib['type'] === 'start') {
				const volta = (endingNode.attrib['number'] ?? '').trim() || endingNode.text.trim();
				if (volta) record.volta = volta;
			}
			if (repeatNode?.attrib['direction'] === 'forward' || loc === 'left') {
				if (repeatNode?.attrib['direction'] === 'forward') record.barLeft = 'repeatStart';
			}
			if (repeatNode?.attrib['direction'] === 'backward') {
				record.barRight = 'repeatEnd';
			} else if (loc !== 'left') {
				if (barStyle === 'light-heavy') record.barRight = 'final';
				else if (barStyle === 'light-light') record.barRight = 'double';
			}
			continue;
		}

		if (child.tag !== 'note') continue;

		const staffNum = Number.parseInt(childText(child, 'staff') || '1', 10) || 1;
		if (staffNum > state.staves) state.staves = staffNum;
		const voiceId = childText(child, 'voice') || '1';
		const voiceBucket = getOrCreateVoiceBucket(staffNum, voiceId);
		const isGrace = Boolean(findChild(child, 'grace'));
		const isChord = Boolean(findChild(child, 'chord'));
		const isRest = Boolean(findChild(child, 'rest'));

		const pitchNode = findChild(child, 'pitch');
		let pitch: CanonicalPitch | null = null;
		if (pitchNode) {
			const stepRaw = childText(pitchNode, 'step').toUpperCase();
			const octaveRaw = Number.parseInt(childText(pitchNode, 'octave') || '4', 10);
			const alterRaw = Number.parseFloat(childText(pitchNode, 'alter') || '0');
			if (
				stepRaw === 'C' ||
				stepRaw === 'D' ||
				stepRaw === 'E' ||
				stepRaw === 'F' ||
				stepRaw === 'G' ||
				stepRaw === 'A' ||
				stepRaw === 'B'
			) {
				pitch = {
					step: stepRaw,
					octave: Number.isFinite(octaveRaw) ? octaveRaw : 4,
					alter: Number.isFinite(alterRaw) ? Math.round(alterRaw) : 0,
				};
			}
		}

		if (isChord && pitch) {
			const list = voiceBucket.items;
			const chordEvent = list[list.length - 1]?.event;
			if (chordEvent) {
				chordEvent.pitches.push(pitch);
				if (hasTieStart(child)) chordEvent.tieStart = true;
			}
			continue;
		}

		const noteStartTick = cursorTicks;
		const { duration, dots, ticks } = parseNoteDuration(child, state.divisions);
		if (!isGrace && ticks > 0) {
			cursorTicks += ticks;
			endTick = Math.max(endTick, cursorTicks);
		}

		const slurStart: string[] = [];
		const slurEnd: string[] = [];
		const articulations: string[] = [];
		let tremolo = 0;
		let tupletTag: 'start' | 'stop' | null = null;

		const notations = findChild(child, 'notations');
		if (notations) {
			for (const sl of findChildren(notations, 'slur')) {
				const num = `s${sl.attrib['number'] ?? '1'}`;
				if (sl.attrib['type'] === 'start') slurStart.push(num);
				else if (sl.attrib['type'] === 'stop') slurEnd.push(num);
			}
			for (const tp of findChildren(notations, 'tuplet')) {
				if (tp.attrib['type'] === 'start') tupletTag = 'start';
				else if (tp.attrib['type'] === 'stop') tupletTag = 'stop';
			}
			const artsNode = findChild(notations, 'articulations');
			if (artsNode) {
				for (const artChild of artsNode.children) {
					const mapped =
						artChild.tag === 'strong-accent'
							? 'marcato'
							: artChild.tag === 'accent' || artChild.tag === 'staccato' || artChild.tag === 'tenuto'
								? artChild.tag
								: null;
					if (mapped && !articulations.includes(mapped)) articulations.push(mapped);
				}
			}
			const ornaments = findChild(notations, 'ornaments');
			if (ornaments) {
				const trem = findChild(ornaments, 'tremolo');
				if (trem) {
					const val = Number.parseInt(trem.text.trim(), 10);
					if (val === 1 || val === 2 || val === 3) tremolo = val;
				}
			}
			if (findChild(notations, 'fermata') && !articulations.includes('fermata')) {
				articulations.push('fermata');
			}
		}

		let tuplet: TupletInfo | null = null;
		const timeMod = findChild(child, 'time-modification');
		if (timeMod) {
			const actual = Number.parseInt(childText(timeMod, 'actual-notes'), 10);
			const normal = Number.parseInt(childText(timeMod, 'normal-notes'), 10);
			if (Number.isFinite(actual) && actual > 0 && Number.isFinite(normal) && normal > 0) {
				let currentTup = voiceBucket.activeTuplet;
				if (
					!currentTup ||
					tupletTag === 'start' ||
					currentTup.actual !== actual ||
					currentTup.normal !== normal
				) {
					voiceBucket.tupletSeq += 1;
					currentTup = { id: `t${voiceBucket.tupletSeq}`, actual, normal };
					voiceBucket.activeTuplet = currentTup;
				}
				tuplet = currentTup;
				if (tupletTag === 'stop') {
					voiceBucket.activeTuplet = null;
				}
			}
		} else {
			voiceBucket.activeTuplet = null;
		}

		const ev = createNoteEvent({
			type: isRest || !pitch ? 'rest' : 'note',
			pitches: isRest || !pitch ? [] : [pitch],
			duration,
			dots,
			tuplet,
			grace: isGrace,
			tieStart: hasTieStart(child),
			slurStart,
			slurEnd,
			articulations,
			tremolo,
			lyrics: isRest ? [] : parseLyrics(child),
		});
		const chordNames = pendingChordNames.get(staffNum);
		if (chordNames && !isGrace) {
			ev.chordName = joinChordNames(chordNames).trimEnd();
			pendingChordNames.delete(staffNum);
		}

		voiceBucket.items.push({ tick: noteStartTick, order: orderSeq++, event: ev, ticks: isGrace ? 0 : ticks });
	}

	record.beats = endTick / state.divisions;
	for (const [staffNum, buckets] of staffVoiceBuckets.entries()) {
		const voiceMap = new Map<string, NoteEvent[]>();
		for (const [voiceId, bucket] of buckets.entries()) {
			bucket.items.sort((a, b) => a.tick - b.tick || a.order - b.order);
			voiceMap.set(
				voiceId,
				fillVoiceGaps(
					bucket.items.map(({ tick, ticks, event }) => ({
						start: tick / state.divisions,
						end: (tick + ticks) / state.divisions,
						event,
					})),
					record.beats,
				),
			);
		}
		record.eventsByStaff.set(staffNum, voiceMap);
	}

	return record;
}

/**
 * 將 MusicXML（`.musicxml`／`.xml`，支援 UTF-8 與 UTF-16LE/BE）或 `.mxl` 壓縮檔位元組轉換為 `JianpuProject`。
 * 會遍歷每個 `<measure>` 內的所有 `<attributes>`、依 `<backup>`/`<forward>` 與多 `<staff>` 拆為獨立分部，
 * 並容錯忽略亂碼字型屬性與 DTD。
 */
export function musicXmlBytesToProject(bytes: Uint8Array, sourceName = 'import.musicxml'): JianpuProject {
	const xmlBytes = extractXmlBytesFromInput(bytes);
	const xmlText = decodeXmlBytes(xmlBytes);
	const root = parseMusicXmlTree(xmlText);
	if (!root || root.tag !== 'score-partwise') {
		throw new Error('找不到有效的 MusicXML <score-partwise> 根節點');
	}

	const workNode = findChild(root, 'work');
	const rawWorkTitle = workNode ? sanitizeText(childText(workNode, 'work-title')) : '';
	const rawMoveTitle = sanitizeText(childText(root, 'movement-title'));
	const rawTitle = rawWorkTitle || rawMoveTitle || sourceName.replace(/\.[^.]+$/, '');

	let composer = '';
	const identNode = findChild(root, 'identification');
	if (identNode) {
		for (const cr of findChildren(identNode, 'creator')) {
			if (!composer || cr.attrib['type'] === 'composer') {
				composer = sanitizeText(cr.text);
			}
		}
	}

	const partNames = new Map<string, string>();
	// 分部子名稱：`part-abbreviation`，留空時不設定
	const partAbbreviations = new Map<string, string>();
	const partListNode = findChild(root, 'part-list');
	if (partListNode) {
		for (const sp of findChildren(partListNode, 'score-part')) {
			const id = sp.attrib['id'] ?? '';
			if (!id) continue;
			partNames.set(id, sanitizeText(childText(sp, 'part-name')) || id);
			const abbreviation = sanitizeText(childText(sp, 'part-abbreviation')).trim();
			if (abbreviation) partAbbreviations.set(id, abbreviation);
		}
	}

	const rawPartNodes = findChildren(root, 'part');
	if (rawPartNodes.length === 0) {
		throw new Error('MusicXML 檔案未包含任何 <part>');
	}

	const parsedParts = rawPartNodes.map((partNode, pIdx) => {
		const id = partNode.attrib['id'] || `P${pIdx + 1}`;
		const baseName = partNames.get(id) ?? id;
		const subName = partAbbreviations.get(id);
		const state: PartState = { divisions: 1, staves: 1, clefs: new Map(), firstClefs: new Map() };
		const mNodes = findChildren(partNode, 'measure');
		const measures = mNodes.map((mNode, mIdx) => parseMeasureNode(mNode, mIdx + 1, state));
		return { id, baseName, subName, state, measures };
	});

	// 依據第一個擁有最完整資訊的分部推算全曲骨架（GlobalMeasure）
	const refMeasures = parsedParts.reduce(
		(best, cur) => (cur.measures.length > best.length ? cur.measures : best),
		parsedParts[0]!.measures,
	);
	const globalByIndex = new Map<number, GlobalMeasure>();
	let activeKey = 0;
	let activeTime: [number, number] = [4, 4];
	const totalMeasures = Math.max(1, refMeasures.length);

	for (let idx = 0; idx < totalMeasures; idx++) {
		let mergedKey: number | undefined;
		let mergedTime: [number, number] | undefined;
		let mergedTempo: { beat: string; bpm: number } | undefined;
		let barLeft: BarLineLeft = 'normal';
		let barRight: BarLineRight = 'normal';
		let volta: string | null = null;
		let no = refMeasures[idx]?.no ?? idx + 1;

		for (const pp of parsedParts) {
			const m = pp.measures[idx];
			if (!m) continue;
			no = m.no;
			if (mergedKey === undefined && m.key !== undefined) mergedKey = m.key;
			if (mergedTime === undefined && m.time !== undefined) mergedTime = m.time;
			if (mergedTempo === undefined && m.tempo !== undefined) mergedTempo = m.tempo;
			if (m.barLeft !== 'normal') barLeft = m.barLeft;
			if (m.barRight !== 'normal') barRight = m.barRight;
			if (!volta && m.volta) volta = m.volta;
		}

		if (mergedKey !== undefined) activeKey = mergedKey;
		if (mergedTime !== undefined) activeTime = mergedTime;

		globalByIndex.set(idx, {
			no,
			time: [activeTime[0], activeTime[1]],
			key: activeKey,
			tempo: idx === 0 ? (mergedTempo ?? { beat: '4', bpm: 100 }) : (mergedTempo ?? null),
			barLeft,
			barRight,
			volta,
			section: null,
		});
	}

	const globalMeasures = Array.from({ length: totalMeasures }, (_, idx) => globalByIndex.get(idx)!);

	// 展開多 <staff> 成為獨立分部（例如鋼琴左手/右手），保留多 <voice> 作為分部內多聲部
	const parts: Part[] = [];
	for (const pp of parsedParts) {
		const staffCount = Math.max(1, pp.state.staves);
		for (let staffNum = 1; staffNum <= staffCount; staffNum++) {
			const clefSign = pp.state.clefs.get(staffNum);
			const octaveBase = clefSign === 'F' ? 'C3' : 'C4';
			const staffLabel = staffCount > 1 ? `${pp.baseName} (Staff ${staffNum})` : pp.baseName;

			// 蒐集此 staff 使用過的所有 voice ID 並排序，確保聲部索引穩定
			const voiceIdSet = new Set<string>();
			for (const m of pp.measures) {
				const vMap = m.eventsByStaff.get(staffNum);
				if (vMap) {
					for (const vid of vMap.keys()) voiceIdSet.add(vid);
				}
			}
			const orderedVoiceIds = [...voiceIdSet].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
			if (orderedVoiceIds.length === 0) orderedVoiceIds.push('1');

			const partMeasures: PartMeasure[] = [];
			for (let mIdx = 0; mIdx < totalMeasures; mIdx += 1) {
				const gm = globalMeasures[mIdx]!;
				const m = pp.measures[mIdx];
				const span = restLength(m);
				const vMap = m?.eventsByStaff.get(staffNum);
				const voices = orderedVoiceIds.map((vid) => ({
					events: vMap?.get(vid) ?? [],
				}));
				// 若所有 voice 皆無事件，精簡為單一空 voice
				const nonEmpty = voices.some((v) => v.events.length > 0);
				// 音符都寫在另一行譜表，或整小節以 `<forward>` 空出時，補滿休止
				if (!nonEmpty && m) voices[0]!.events = fillVoiceGaps([], m.beats);
				const firstVoice = (nonEmpty ? voices : [voices[0]!])[0]!.events;
				const anchorToEvent = <T extends { at: number }>(mark: T): T => ({
					...mark,
					at: eventIndexAtBeat(firstVoice, mark.at),
				});
				partMeasures.push({
					no: gm.no,
					multiRest: span > 1 ? span : null,
					voices: nonEmpty ? voices : [voices[0]!],
					dynamics: (m?.dynamicsByStaff.get(staffNum) ?? []).map(anchorToEvent),
					texts: (m?.textsByStaff.get(staffNum) ?? []).map(anchorToEvent),
				});
			}

			const part = createPart({
				id: staffCount > 1 ? `${pp.id}-s${staffNum}` : pp.id,
				name: staffLabel,
				octaveBase,
				clef: SIGN_TO_CLEF[pp.state.firstClefs.get(staffNum) ?? ''],
				measures: partMeasures,
			});
			// 多譜表的分部拆成數個分部時，每個都沿用同一個子名稱
			if (pp.subName) part.subName = pp.subName;
			parts.push(part);
		}
		// 吉他的六線譜等非一般譜號不是大譜表
		const plainClefs = [1, 2].every((staffNum) => {
			const sign = pp.state.firstClefs.get(staffNum);
			return !sign || SIGN_TO_CLEF[sign] !== undefined;
		});
		if (staffCount === 2 && plainClefs) groupImportedStaves(parts, parts.length - 2);
	}

	return buildJianpuProject({
		meta: {
			title: rawTitle,
			composer,
			source: sourceName,
			sourceApp: 'MusicXML',
		},
		globalMeasures,
		parts,
	});
}

function noteEventDurationTicks(ev: NoteEvent): number {
	return eventDurationTicks(ev, EXPORT_DIVISIONS, { minNonZeroTicks: 1 });
}

function formatTempoBeatTags(tempo: { beat: string; bpm: number }): string[] {
	const { base, dots } = parseTempoBeat(tempo.beat);
	const unit = DURATION_TO_BEAT_UNIT[base] ?? 'quarter';
	const safeBpm = Number.isFinite(tempo.bpm) && tempo.bpm > 0 ? Math.round(tempo.bpm) : 100;
	const lines = [
		'<direction placement="above">',
		'  <direction-type>',
		'    <metronome>',
		`      <beat-unit>${unit}</beat-unit>`,
	];
	for (let i = 0; i < dots; i++) lines.push('      <beat-unit-dot/>');
	lines.push(
		`      <per-minute>${safeBpm}</per-minute>`,
		'    </metronome>',
		'  </direction-type>',
		`  <sound tempo="${safeBpm}"/>`,
		'</direction>',
	);
	return lines;
}

/** @param offset 與音符起拍的時間差（divisions），用於長音中途換和弦。 */
function emitHarmonyXml(segment: string, offset: number): string[] {
	const chordName = segment.trimEnd();
	// 間隔的空白附在 `<kind text>` 結尾，重新匯入時才能還原
	const gap = segment.slice(chordName.length);
	const offsetLines = offset > 0 ? [`  <offset>${offset}</offset>`] : [];
	const parsed = parseChordName(chordName);
	if (!parsed) {
		// 不是以音名開頭（如 N.C.）時，隱藏必填的根音，只保留文字
		return [
			'<harmony>',
			'  <root><root-step text="">C</root-step></root>',
			`  <kind text="${escapeXmlText(chordName)}${gap}">${chordName === 'N.C.' ? 'none' : 'other'}</kind>`,
			...offsetLines,
			'</harmony>',
		];
	}
	const { root, rootAlter, suffix, bass } = parsed;
	const alterTag = (tag: string, alter: number): string => (alter ? `<${tag}>${alter}</${tag}>` : '');
	const lines = [
		'<harmony>',
		`  <root><root-step>${root}</root-step>${alterTag('root-alter', rootAlter)}</root>`,
		`  <kind text="${escapeXmlText(suffix)}${gap}">${suffixToMusicXmlKind(suffix)}</kind>`,
	];
	if (bass) {
		lines.push(`  <bass><bass-step>${bass.step}</bass-step>${alterTag('bass-alter', bass.alter)}</bass>`);
	}
	lines.push(...offsetLines, '</harmony>');
	return lines;
}

/** 一個事件中，連結線在哪些音（`pitches` 的索引）結束與開始。 */
interface TieMarks {
	stops: Set<number>;
	starts: Set<number>;
}

/**
 * 配對一個聲部的連結線，只有前後音高相同的音才標記。
 *
 * @param events 依序列出整個聲部的事件；`null` 為整小節休止，連結線到此中斷
 */
function pairTies(events: ReadonlyArray<NoteEvent | null>): Map<NoteEvent, TieMarks> {
	const marks = new Map<NoteEvent, TieMarks>();
	const marksOf = (ev: NoteEvent): TieMarks => {
		const entry = marks.get(ev) ?? { stops: new Set(), starts: new Set() };
		marks.set(ev, entry);
		return entry;
	};
	events.forEach((from, i) => {
		if (!from?.tieStart) return;
		// 主音的連結線越過倚音，接到下一個主音
		let next = i + 1;
		while (!from.grace && events[next]?.grace) next += 1;
		const to = events[next];
		if (!to) return;
		from.pitches.forEach((pitch, fromIdx) => {
			// 已配對的音不重複使用，和弦內有兩個同音高的音時開始與結束才會成對
			const toIdx = to.pitches.findIndex(
				(target, i) => pitchToMidi(target) === pitchToMidi(pitch) && !marks.get(to)?.stops.has(i),
			);
			if (toIdx < 0) return;
			marksOf(from).starts.add(fromIdx);
			marksOf(to).stops.add(toIdx);
		});
	});
	return marks;
}

/** 跳房標記；`number` 只能是以逗號分隔的正整數，沒有數字時留空並在開始處寫出原文。 */
function endingXml(type: 'start' | 'stop' | 'discontinue', volta: string): string {
	const number = voltaPasses(volta).join(',');
	const attributes = `type="${type}" number="${number}"`;
	return number || type !== 'start'
		? `<ending ${attributes}/>`
		: `<ending ${attributes}>${escapeXmlText(volta)}</ending>`;
}

/** MusicXML 允許的圓滑線編號。 */
const SLUR_NUMBERS = [1, 2, 3, 4, 5, 6];

/** 一個事件上結束與開始的圓滑線編號。 */
interface SlurMarks {
	stops: number[];
	starts: number[];
}

/**
 * 替分部的圓滑線編號：同時進行的各條編號不同，結束後可重複使用。
 *
 * 其他軟體可能依檔案順序或依時間配對，因此兩種順序只要有一種重疊就用不同編號。
 * 只有一端的圓滑線無法配對，不編號也不輸出；同時超過六條時，多的也不輸出。
 */
function numberSlurs(
	measures: ReadonlyArray<Pick<PartMeasure, 'voices'> & { startBeat: number }>,
): Map<NoteEvent, SlurMarks> {
	const positions = new Map<NoteEvent, { order: number; beat: number; voice: number }>();
	for (const { voices, startBeat } of measures) {
		voices.forEach(({ events }, voice) => {
			let beat = startBeat;
			for (const ev of events) {
				positions.set(ev, { order: positions.size, beat, voice });
				if (!ev.grace) beat += eventQuarterBeats(ev);
			}
		});
	}

	const marks = new Map<NoteEvent, SlurMarks>();
	const marksOf = (ev: NoteEvent): SlurMarks => {
		const entry = marks.get(ev) ?? { stops: [], starts: [] };
		marks.set(ev, entry);
		return entry;
	};
	const slurs = pairSlurs(measures).map(({ start, end }) => {
		const [from, to] = [positions.get(start)!, positions.get(end)!];
		return {
			start,
			end,
			// 下方聲部開始、上方聲部結束的線，結尾在檔案中較早出現
			order: [Math.min(from.order, to.order), Math.max(from.order, to.order)] as const,
			beat: [from.beat, to.beat] as const,
			voices: [from.voice, to.voice],
		};
	});
	slurs.sort((a, b) => a.order[0] - b.order[0] || b.order[1] - a.order[1]);

	type Slur = (typeof slurs)[number];
	const overlaps = (a: Slur, b: Slur): boolean => {
		if (a.order[0] < b.order[1] && b.order[0] < a.order[1]) return true;
		// 不同聲部在同一拍一結束一開始時，先讀到哪一個不一定，也視為重疊
		const sameVoice = new Set([...a.voices, ...b.voices]).size === 1;
		return sameVoice
			? a.beat[0] < b.beat[1] && b.beat[0] < a.beat[1]
			: a.beat[0] <= b.beat[1] && b.beat[0] <= a.beat[1];
	};
	const numbered: Array<{ slur: Slur; number: number }> = [];
	for (const slur of slurs) {
		const taken = numbered.filter(({ slur: other }) => overlaps(slur, other)).map(({ number }) => number);
		const number = SLUR_NUMBERS.find((n) => !taken.includes(n));
		if (number === undefined) continue;
		numbered.push({ slur, number });
		marksOf(slur.start).starts.push(number);
		marksOf(slur.end).stops.push(number);
	}
	return marks;
}

function emitPitchNotesXml(
	ev: NoteEvent,
	voiceNum: number,
	ticks: number,
	ties: TieMarks | undefined,
	slurs: SlurMarks | undefined,
	tupletState: { activeId: string | null },
	nextEv?: NoteEvent,
): string[] {
	const xmlType = DURATION_TO_MUSICXML_TYPE[ev.duration] ?? 'quarter';
	const lines: string[] = [];

	let tupletBoundary: 'start' | 'stop' | null = null;
	if (ev.tuplet) {
		if (tupletState.activeId !== ev.tuplet.id) {
			tupletState.activeId = ev.tuplet.id;
			tupletBoundary = 'start';
		} else if (!nextEv?.tuplet || nextEv.tuplet.id !== ev.tuplet.id) {
			tupletBoundary = 'stop';
			tupletState.activeId = null;
		}
	} else {
		tupletState.activeId = null;
	}

	const count = ev.type === 'rest' || ev.pitches.length === 0 ? 1 : ev.pitches.length;
	for (let pIdx = 0; pIdx < count; pIdx++) {
		const isChordNote = pIdx > 0;
		const tieTypes = [ties?.stops.has(pIdx) && 'stop', ties?.starts.has(pIdx) && 'start'].filter(Boolean);
		const pitch = ev.type === 'rest' ? undefined : ev.pitches[pIdx];
		lines.push('<note>');
		if (ev.grace) lines.push('  <grace/>');
		if (isChordNote) lines.push('  <chord/>');

		if (pitch) {
			lines.push('  <pitch>');
			lines.push(`    <step>${pitch.step}</step>`);
			if (pitch.alter !== 0) lines.push(`    <alter>${pitch.alter}</alter>`);
			lines.push(`    <octave>${pitch.octave}</octave>`);
			lines.push('  </pitch>');
		} else {
			lines.push('  <rest/>');
		}

		if (!ev.grace) lines.push(`  <duration>${Math.max(1, ticks)}</duration>`);
		for (const type of tieTypes) lines.push(`  <tie type="${type}"/>`);
		lines.push(`  <voice>${voiceNum}</voice>`);
		lines.push(`  <type>${xmlType}</type>`);
		for (let d = 0; d < ev.dots; d++) lines.push('  <dot/>');

		if (ev.tuplet) {
			lines.push('  <time-modification>');
			lines.push(`    <actual-notes>${ev.tuplet.actual}</actual-notes>`);
			lines.push(`    <normal-notes>${ev.tuplet.normal}</normal-notes>`);
			lines.push('  </time-modification>');
		}

		const artTags = ev.articulations
			.filter((a) => a === 'marcato' || a === 'accent' || a === 'staccato' || a === 'tenuto')
			.map((a) => (a === 'marcato' ? '<strong-accent type="up"/>' : `<${a}/>`));
		const hasFermata = ev.articulations.includes('fermata');
		const hasNotations =
			slurs !== undefined || artTags.length > 0 || hasFermata || ev.tremolo > 0 || tupletBoundary !== null;
		const tiedTags = tieTypes.map((type) => `    <tied type="${type}"/>`);
		if (isChordNote && tiedTags.length > 0) {
			// 和弦的其他音只標記連結線，其餘記號寫在第一個音
			lines.push('  <notations>', ...tiedTags, '  </notations>');
		} else if (!isChordNote && (hasNotations || tiedTags.length > 0)) {
			lines.push('  <notations>', ...tiedTags);
			for (const number of slurs?.stops ?? []) lines.push(`    <slur type="stop" number="${number}"/>`);
			for (const number of slurs?.starts ?? []) lines.push(`    <slur type="start" number="${number}"/>`);
			if (tupletBoundary) {
				lines.push(`    <tuplet type="${tupletBoundary}"/>`);
			}
			if (artTags.length > 0) {
				lines.push('    <articulations>');
				for (const tag of artTags) lines.push(`      ${tag}`);
				lines.push('    </articulations>');
			}
			if (ev.tremolo > 0) {
				lines.push('    <ornaments>');
				lines.push(`      <tremolo type="single">${ev.tremolo}</tremolo>`);
				lines.push('    </ornaments>');
			}
			if (hasFermata) {
				lines.push('    <fermata type="upright"/>');
			}
			lines.push('  </notations>');
		}

		if (!isChordNote && ev.type !== 'rest') {
			for (const ly of ev.lyrics) {
				lines.push(`  <lyric number="${ly.verse}">`);
				if (ly.extend) {
					lines.push('    <extend/>');
				} else {
					lines.push(`    <syllabic>${ly.syllabic}</syllabic>`);
					lines.push(`    <text>${escapeXmlText(ly.text)}</text>`);
				}
				lines.push('  </lyric>');
			}
		}

		lines.push('</note>');
	}

	return lines;
}

/** 輸出符合條件的力度；MusicXML 沒有定義的力度文字會略過。 */
function emitDynamicsXml(pm: PartMeasure, isIncluded: (at: number) => boolean): string[] {
	return pm.dynamics.flatMap(({ at, text }) => {
		const tag = text.trim();
		if (!isIncluded(at) || !KNOWN_DYNAMICS.has(tag)) return [];
		return [
			'      <direction placement="below">',
			`        <direction-type><dynamics><${tag}/></dynamics></direction-type>`,
			'      </direction>',
		];
	});
}

/**
 * 將 `JianpuProject` 匯出為標準 MusicXML 3.1 字串。
 * 每個 `Part` 對應一個 `<part>`，保留原譜音高（不受簡譜固定調或 `octaveShift` 影響）、三斜線震音與多段歌詞。
 */
export function projectToMusicXml(project: JianpuProject): string {
	const lines: string[] = [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<score-partwise version="3.1">',
		'  <work>',
		`    <work-title>${escapeXmlText(project.meta.title || 'Untitled')}</work-title>`,
		'  </work>',
	];

	if (project.meta.composer) {
		lines.push(
			'  <identification>',
			`    <creator type="composer">${escapeXmlText(project.meta.composer)}</creator>`,
			'    <encoding><software>staff2jianpu</software></encoding>',
			'  </identification>',
		);
	}

	lines.push('  <part-list>');
	project.parts.forEach((part, idx) => {
		const id = `P${idx + 1}`;
		lines.push(`    <score-part id="${id}">`);
		lines.push(`      <part-name>${escapeXmlText(part.name || `Part ${idx + 1}`)}</part-name>`);
		const subName = part.subName?.trim();
		if (subName) lines.push(`      <part-abbreviation>${escapeXmlText(subName)}</part-abbreviation>`);
		lines.push('    </score-part>');
	});
	lines.push('  </part-list>');

	const gms = project.global.measures;
	/** 各分部匯出成數小節休止的開頭小節號與長度。 */
	const partRestStarts = project.parts.map(
		(part) =>
			new Map(
				measureColumns(gms, [part], false)
					.filter(({ measures }) => isMultiRest(measures[0]))
					.map(({ globalMeasure, measures }) => [globalMeasure.no, restLength(measures[0])]),
			),
	);
	/** 從指定小節往後，找出第一個沒有任何分部在休止中間的結束位置；皆為索引。 */
	const restEnd = (index: number): number => {
		const ends = partRestStarts.flatMap((starts) =>
			[...starts].map(([no, length]) => ({ start: no - gms[0]!.no, end: no - gms[0]!.no + length - 1 })),
		);
		const crossing = ends.find(({ start, end }) => start <= index && index < end);
		return crossing ? restEnd(crossing.end) : index;
	};
	const voltaEnds = new Map(
		voltaSpans(gms).map((span) => {
			// 不封口的跳房從數小節休止開始時，延伸到休止結束，標記才不會落在休止中間
			return [span.closed ? span.end : restEnd(span.start), span];
		}),
	);
	project.parts.forEach((part, pIdx) => {
		const id = `P${pIdx + 1}`;
		const pmByNo = new Map<number, PartMeasure>(part.measures.map((pm) => [pm.no, pm]));
		lines.push(`  <part id="${id}">`);

		let prevKey: number | null = null;
		let prevTime: [number, number] | null = null;
		let multiRestRemaining = 0;
		const restStarts = partRestStarts[pIdx]!;
		const restNos = new Set(
			[...restStarts].flatMap(([no, span]) => Array.from({ length: span }, (_, i) => no + i)),
		);
		const voiceCount = Math.max(0, ...part.measures.map((pm) => pm.voices.length));
		let nextBeat = 0;
		const writtenMeasures = gms.map(({ no, time }) => {
			const startBeat = nextBeat;
			nextBeat += measureQuarterBeats({ time });
			return { startBeat, voices: restNos.has(no) ? [] : (pmByNo.get(no)?.voices ?? []) };
		});
		const voiceTies = Array.from({ length: voiceCount }, (_, vIdx) =>
			pairTies(
				writtenMeasures.flatMap(({ voices }) => {
					const events = voices[vIdx]?.events ?? [];
					return events.length > 0 ? events : [null];
				}),
			),
		);
		const slurMarks = numberSlurs(writtenMeasures);

		for (let mIdx = 0; mIdx < gms.length; mIdx++) {
			const gm = gms[mIdx]!;
			const pm = pmByNo.get(gm.no);
			lines.push(`    <measure number="${gm.no}">`);

			const keyChanged = prevKey === null || gm.key !== prevKey;
			const timeChanged = prevTime === null || gm.time[0] !== prevTime[0] || gm.time[1] !== prevTime[1];
			const startMultiRest = restStarts.get(gm.no) ?? 0;
			if (startMultiRest > 0) multiRestRemaining = startMultiRest;

			if (mIdx === 0 || keyChanged || timeChanged || startMultiRest > 0) {
				lines.push('      <attributes>');
				if (mIdx === 0) lines.push(`        <divisions>${EXPORT_DIVISIONS}</divisions>`);
				if (keyChanged) {
					lines.push(`        <key><fifths>${gm.key}</fifths></key>`);
					prevKey = gm.key;
				}
				if (timeChanged) {
					lines.push(`        <time><beats>${gm.time[0]}</beats><beat-type>${gm.time[1]}</beat-type></time>`);
					prevTime = [gm.time[0], gm.time[1]];
				}
				if (mIdx === 0) {
					lines.push(`        <clef>${CLEF_XML[resolveClef(part)]}</clef>`);
				}
				if (startMultiRest > 0) {
					lines.push(
						`        <measure-style><multiple-rest>${startMultiRest}</multiple-rest></measure-style>`,
					);
				}
				lines.push('      </attributes>');
			}

			if (gm.barLeft === 'repeatStart' || gm.volta) {
				lines.push('      <barline location="left">');
				// 規範的順序是先跳房、再反覆
				if (gm.volta) lines.push(`        ${endingXml('start', gm.volta)}`);
				if (gm.barLeft === 'repeatStart') lines.push('        <repeat direction="forward"/>');
				lines.push('      </barline>');
			}

			if (gm.tempo && pIdx === 0) {
				for (const tLine of formatTempoBeatTags(gm.tempo)) {
					lines.push(`      ${tLine}`);
				}
			}

			if (pm) {
				// 沒有對應音符的力度（如數小節休止）寫在小節開頭，其餘寫在所屬音符之前
				const eventCount = multiRestRemaining > 0 ? 0 : (pm.voices[0]?.events.length ?? 0);
				lines.push(...emitDynamicsXml(pm, (at) => at >= eventCount));
			}

			const voices = pm?.voices ?? [];
			if (multiRestRemaining > 0 || voices.every((v) => v.events.length === 0)) {
				const barTicks = Math.round(measureQuarterBeats(gm) * EXPORT_DIVISIONS);
				lines.push(
					'      <note>',
					'        <rest measure="yes"/>',
					`        <duration>${barTicks}</duration>`,
					'        <voice>1</voice>',
					'      </note>',
				);
				if (multiRestRemaining > 0) multiRestRemaining -= 1;
			} else {
				for (let vIdx = 0; vIdx < voices.length; vIdx++) {
					const events = voices[vIdx]!.events;
					if (events.length === 0) continue;
					let voiceTicks = 0;
					const tupletState: { activeId: string | null } = { activeId: null };
					for (let eIdx = 0; eIdx < events.length; eIdx++) {
						const ev = events[eIdx]!;
						const ticks = noteEventDurationTicks(ev);
						voiceTicks += ticks;
						if (pm && vIdx === 0) lines.push(...emitDynamicsXml(pm, (at) => at === eIdx));
						if (ev.chordName && !ev.grace) {
							const segments = splitChordNames(ev.chordName);
							segments.forEach((segment, i) => {
								// 空白只代表畫面位置，時間以音符長度平均分配
								const offset = Math.round((ticks * i) / segments.length);
								for (const hLine of emitHarmonyXml(segment, offset)) lines.push(`      ${hLine}`);
							});
						}
						for (const nLine of emitPitchNotesXml(
							ev,
							vIdx + 1,
							ticks,
							voiceTies[vIdx]!.get(ev),
							slurMarks.get(ev),
							tupletState,
							events[eIdx + 1],
						)) {
							lines.push(`      ${nLine}`);
						}
					}
					if (vIdx + 1 < voices.length && voices[vIdx + 1]!.events.length > 0 && voiceTicks > 0) {
						lines.push(`      <backup><duration>${voiceTicks}</duration></backup>`);
					}
				}
			}

			const voltaEnd = voltaEnds.get(mIdx);
			if (gm.barRight !== 'normal' || voltaEnd) {
				lines.push('      <barline location="right">');
				if (gm.barRight !== 'normal') {
					const barStyle = gm.barRight === 'double' ? 'light-light' : 'light-heavy';
					lines.push(`        <bar-style>${barStyle}</bar-style>`);
				}
				if (voltaEnd) {
					const type = voltaEnd.closed ? 'stop' : 'discontinue';
					lines.push(`        ${endingXml(type, voltaEnd.volta)}`);
				}
				if (gm.barRight === 'repeatEnd') lines.push('        <repeat direction="backward"/>');
				lines.push('      </barline>');
			}

			lines.push('    </measure>');
		}

		lines.push('  </part>');
	});

	lines.push('</score-partwise>');
	return lines.join('\n');
}
