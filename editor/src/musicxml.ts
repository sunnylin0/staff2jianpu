import { unzipSync } from 'fflate';
import { wholeFractionToDuration } from './theory';
import type {
	BarLineLeft,
	BarLineRight,
	CanonicalPitch,
	DurationValue,
	GlobalMeasure,
	JianpuProject,
	LyricEntry,
	NoteEvent,
	Part,
	PartMeasure,
} from './types';

type TupletInfo = NonNullable<NoteEvent['tuplet']>;
type DynamicEntry = PartMeasure['dynamics'][number];
type TextEntry = PartMeasure['texts'][number];

const EXPORT_DIVISIONS = 960;

interface XmlNode {
	tag: string;
	attrs: Record<string, string>;
	children: XmlNode[];
	text: string;
}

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

const DURATION_WHOLE_FRAC: Record<DurationValue, number> = {
	'1': 1,
	'2': 0.5,
	'4': 0.25,
	'8': 0.125,
	'16': 0.0625,
	'32': 0.03125,
	'64': 0.015625,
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

function escapeXml(value: string): string {
	return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function decodeXmlEntities(raw: string): string {
	if (!raw.includes('&')) return raw;
	return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (_full, body: string) => {
		if (body === 'amp') return '&';
		if (body === 'lt') return '<';
		if (body === 'gt') return '>';
		if (body === 'quot') return '"';
		if (body === 'apos') return "'";
		if (body.startsWith('#x')) {
			const cp = Number.parseInt(body.slice(2), 16);
			if (
				Number.isFinite(cp) &&
				cp >= 0x20 &&
				cp <= 0x10ffff &&
				(cp < 0xd800 || cp > 0xdfff) &&
				cp < 0xfffe
			) {
				return String.fromCodePoint(cp);
			}
			return '';
		}
		if (body.startsWith('#')) {
			const cp = Number.parseInt(body.slice(1), 10);
			if (
				Number.isFinite(cp) &&
				cp >= 0x20 &&
				cp <= 0x10ffff &&
				(cp < 0xd800 || cp > 0xdfff) &&
				cp < 0xfffe
			) {
				return String.fromCodePoint(cp);
			}
			return '';
		}
		return '';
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

function decodeXmlBytes(bytes: Uint8Array): string {
	if (bytes.length >= 2) {
		if (bytes[0] === 0xff && bytes[1] === 0xfe) {
			return new TextDecoder('utf-16le').decode(bytes.subarray(2));
		}
		if (bytes[0] === 0xfe && bytes[1] === 0xff) {
			return new TextDecoder('utf-16be').decode(bytes.subarray(2));
		}
	}
	if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
		return new TextDecoder('utf-8').decode(bytes.subarray(3));
	}

	// 無 BOM 時以空位元組樣態偵測 UTF-16LE / UTF-16BE（實測 Encore UTF-16 匯出常不帶 BOM）
	const sampleLen = Math.min(bytes.length, 128);
	if (sampleLen >= 8) {
		let evenNulls = 0;
		let oddNulls = 0;
		let pairs = 0;
		for (let i = 0; i + 1 < sampleLen; i += 2) {
			pairs += 1;
			if (bytes[i] === 0) evenNulls += 1;
			if (bytes[i + 1] === 0) oddNulls += 1;
		}
		if (pairs > 0 && oddNulls / pairs > 0.3 && evenNulls / pairs < 0.1) {
			return new TextDecoder('utf-16le').decode(bytes);
		}
		if (pairs > 0 && evenNulls / pairs > 0.3 && oddNulls / pairs < 0.1) {
			return new TextDecoder('utf-16be').decode(bytes);
		}
	}

	return new TextDecoder('utf-8').decode(bytes);
}

function parseAttributes(attrText: string): Record<string, string> {
	const attrs: Record<string, string> = {};
	const len = attrText.length;
	let i = 0;
	while (i < len) {
		while (i < len && attrText.charCodeAt(i) <= 32) i += 1;
		if (i >= len) break;
		const nameStart = i;
		while (i < len) {
			const c = attrText.charCodeAt(i);
			if (c <= 32 || c === 61 /* = */) break;
			i += 1;
		}
		const name = attrText.slice(nameStart, i);
		while (i < len && attrText.charCodeAt(i) <= 32) i += 1;
		if (i < len && attrText.charCodeAt(i) === 61) {
			i += 1;
			while (i < len && attrText.charCodeAt(i) <= 32) i += 1;
			const quote = attrText[i];
			if (quote === '"' || quote === "'") {
				i += 1;
				const valStart = i;
				const closeIdx = attrText.indexOf(quote, i);
				if (closeIdx >= 0) {
					attrs[name] = decodeXmlEntities(attrText.slice(valStart, closeIdx));
					i = closeIdx + 1;
				} else {
					attrs[name] = decodeXmlEntities(attrText.slice(valStart));
					break;
				}
			} else {
				const valStart = i;
				while (i < len && attrText.charCodeAt(i) > 32) i += 1;
				attrs[name] = decodeXmlEntities(attrText.slice(valStart, i));
			}
		} else if (name) {
			attrs[name] = '';
		}
	}
	return attrs;
}

function parseXmlTree(rawXml: string): XmlNode | null {
	const stack: XmlNode[] = [];
	let root: XmlNode | null = null;
	const len = rawXml.length;
	let pos = 0;

	while (pos < len) {
		const lt = rawXml.indexOf('<', pos);
		if (lt < 0) break;
		if (lt > pos && stack.length > 0) {
			const textChunk = rawXml.slice(pos, lt);
			if (textChunk.trim()) {
				stack[stack.length - 1]!.text += decodeXmlEntities(textChunk);
			}
		}

		if (rawXml.startsWith('<!--', lt)) {
			const endComment = rawXml.indexOf('-->', lt + 4);
			pos = endComment >= 0 ? endComment + 3 : len;
			continue;
		}
		if (rawXml.startsWith('<![CDATA[', lt)) {
			const endCdata = rawXml.indexOf(']]>', lt + 9);
			if (endCdata >= 0 && stack.length > 0) {
				stack[stack.length - 1]!.text += rawXml.slice(lt + 9, endCdata);
			}
			pos = endCdata >= 0 ? endCdata + 3 : len;
			continue;
		}
		if (rawXml.startsWith('<?', lt)) {
			const endPi = rawXml.indexOf('?>', lt + 2);
			pos = endPi >= 0 ? endPi + 2 : len;
			continue;
		}
		if (rawXml.startsWith('<!', lt)) {
			// DOCTYPE（可能包含內部 [...] 子集）或一般 <!...>
			const bracketStart = rawXml.indexOf('[', lt + 2);
			const firstGt = rawXml.indexOf('>', lt + 2);
			if (bracketStart >= 0 && (firstGt < 0 || bracketStart < firstGt)) {
				const bracketEnd = rawXml.indexOf(']>', bracketStart);
				pos = bracketEnd >= 0 ? bracketEnd + 2 : firstGt >= 0 ? firstGt + 1 : len;
			} else {
				pos = firstGt >= 0 ? firstGt + 1 : len;
			}
			continue;
		}

		// 找到標籤結尾 '>'，避開引號內的 '>'
		let scan = lt + 1;
		let quoteChar = '';
		while (scan < len) {
			const ch = rawXml[scan]!;
			if (quoteChar) {
				if (ch === quoteChar) quoteChar = '';
			} else if (ch === '"' || ch === "'") {
				quoteChar = ch;
			} else if (ch === '>') {
				break;
			}
			scan += 1;
		}
		if (scan >= len) break;

		const inner = rawXml.slice(lt + 1, scan).trim();
		pos = scan + 1;
		if (!inner) continue;

		if (inner.startsWith('/')) {
			const closeTag = inner.slice(1).trim();
			while (stack.length > 0) {
				const popped = stack.pop()!;
				if (popped.tag === closeTag) break;
			}
			continue;
		}

		const selfClosing = inner.endsWith('/');
		const cleanInner = selfClosing ? inner.slice(0, -1).trim() : inner;
		let ws = 0;
		while (ws < cleanInner.length && cleanInner.charCodeAt(ws) > 32) ws += 1;
		const tag = cleanInner.slice(0, ws);
		if (!tag) continue;
		const attrPart = cleanInner.slice(ws);
		const node: XmlNode = {
			tag,
			attrs: attrPart ? parseAttributes(attrPart) : {},
			children: [],
			text: '',
		};

		if (stack.length > 0) {
			stack[stack.length - 1]!.children.push(node);
		} else if (!root) {
			root = node;
		}

		if (!selfClosing) {
			stack.push(node);
		}
	}

	return root;
}

function findChild(node: XmlNode, tag: string): XmlNode | undefined {
	return node.children.find((c) => c.tag === tag);
}

function findChildren(node: XmlNode, tag: string): XmlNode[] {
	return node.children.filter((c) => c.tag === tag);
}

function childText(node: XmlNode, tag: string): string {
	return (findChild(node, tag)?.text ?? '').trim();
}

function extractXmlBytesFromInput(bytes: Uint8Array): Uint8Array {
	if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
		const archive = unzipSync(bytes);
		const containerEntry =
			archive['META-INF/container.xml'] ??
			Object.entries(archive).find(([name]) => name.toLowerCase() === 'meta-inf/container.xml')?.[1];
		if (containerEntry) {
			const containerTree = parseXmlTree(decodeXmlBytes(containerEntry));
			const rootfiles = containerTree ? findChild(containerTree, 'rootfiles') : undefined;
			const firstRoot = rootfiles ? findChild(rootfiles, 'rootfile') : undefined;
			const fullPath = firstRoot?.attrs['full-path'];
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

function parseLyrics(noteNode: XmlNode): LyricEntry[] {
	const lyricNodes = findChildren(noteNode, 'lyric');
	const out: LyricEntry[] = [];
	for (let i = 0; i < lyricNodes.length; i++) {
		const ln = lyricNodes[i]!;
		const numAttr = Number.parseInt(ln.attrs['number'] ?? String(i + 1), 10);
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
	/** `(staffNum)` -> ordered `(voiceId -> events)` */
	eventsByStaff: Map<number, Map<string, NoteEvent[]>>;
	dynamicsByStaff: Map<number, DynamicEntry[]>;
	textsByStaff: Map<number, TextEntry[]>;
}

interface PartState {
	divisions: number;
	staves: number;
	clefs: Map<number, string>;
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
	if (soundNode?.attrs['tempo']) {
		const bpm = Number.parseFloat(soundNode.attrs['tempo']);
		if (Number.isFinite(bpm) && bpm > 0) {
			return { beat: '4', bpm: Math.round(bpm) };
		}
	}
	return null;
}

function parseMeasureNode(measureNode: XmlNode, fallbackNo: number, state: PartState): ParsedMeasureRecord {
	const parsedNo = Number.parseInt(measureNode.attrs['number'] ?? '', 10);
	const no = Number.isFinite(parsedNo) && parsedNo > 0 ? parsedNo : fallbackNo;

	const record: ParsedMeasureRecord = {
		no,
		barLeft: 'normal',
		barRight: 'normal',
		volta: null,
		multiRest: null,
		eventsByStaff: new Map(),
		dynamicsByStaff: new Map(),
		textsByStaff: new Map(),
	};

	interface BucketItem {
		tick: number;
		order: number;
		event: NoteEvent;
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
	let orderSeq = 0;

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
				const cNum = Number.parseInt(clefNode.attrs['number'] ?? '1', 10) || 1;
				const sign = childText(clefNode, 'sign');
				if (sign) state.clefs.set(cNum, sign);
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
			}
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
							class: child.attrs['placement'] === 'below' ? 'below' : 'above',
						});
						record.textsByStaff.set(staffNum, arr);
					}
				}
			}
			continue;
		}

		if (child.tag === 'barline') {
			const loc = child.attrs['location'] ?? 'right';
			const barStyle = childText(child, 'bar-style');
			const repeatNode = findChild(child, 'repeat');
			const endingNode = findChild(child, 'ending');
			if (endingNode?.attrs['type'] === 'start') {
				const num = (endingNode.attrs['number'] ?? '').trim();
				if (num) record.volta = num;
			}
			if (repeatNode?.attrs['direction'] === 'forward' || loc === 'left') {
				if (repeatNode?.attrs['direction'] === 'forward') record.barLeft = 'repeatStart';
			}
			if (repeatNode?.attrs['direction'] === 'backward') {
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
			if (list.length > 0) {
				list[list.length - 1]!.event.pitches.push(pitch);
			}
			continue;
		}

		const noteStartTick = cursorTicks;
		const { duration, dots, ticks } = parseNoteDuration(child, state.divisions);
		if (!isGrace && ticks > 0) {
			cursorTicks += ticks;
		}

		let tieStart = false;
		for (const tNode of findChildren(child, 'tie')) {
			if (tNode.attrs['type'] === 'start') tieStart = true;
		}

		const slurStart: string[] = [];
		const slurEnd: string[] = [];
		let tremolo = 0;
		let tupletTag: 'start' | 'stop' | null = null;

		const notations = findChild(child, 'notations');
		if (notations) {
			for (const td of findChildren(notations, 'tied')) {
				if (td.attrs['type'] === 'start') tieStart = true;
			}
			for (const sl of findChildren(notations, 'slur')) {
				const num = `s${sl.attrs['number'] ?? '1'}`;
				if (sl.attrs['type'] === 'start') slurStart.push(num);
				else if (sl.attrs['type'] === 'stop') slurEnd.push(num);
			}
			for (const tp of findChildren(notations, 'tuplet')) {
				if (tp.attrs['type'] === 'start') tupletTag = 'start';
				else if (tp.attrs['type'] === 'stop') tupletTag = 'stop';
			}
			const ornaments = findChild(notations, 'ornaments');
			if (ornaments) {
				const trem = findChild(ornaments, 'tremolo');
				if (trem) {
					const val = Number.parseInt(trem.text.trim(), 10);
					if (val === 1 || val === 2 || val === 3) tremolo = val;
				}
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

		const ev: NoteEvent = {
			type: isRest || !pitch ? 'rest' : 'note',
			pitches: isRest || !pitch ? [] : [pitch],
			duration,
			dots,
			tuplet,
			grace: isGrace,
			tieStart,
			slurStart,
			slurEnd,
			articulations: [],
			tremolo,
			techniques: [],
			lyrics: isRest ? [] : parseLyrics(child),
		};

		voiceBucket.items.push({ tick: noteStartTick, order: orderSeq++, event: ev });
	}

	for (const [staffNum, buckets] of staffVoiceBuckets.entries()) {
		const voiceMap = new Map<string, NoteEvent[]>();
		for (const [voiceId, bucket] of buckets.entries()) {
			bucket.items.sort((a, b) => a.tick - b.tick || a.order - b.order);
			voiceMap.set(
				voiceId,
				bucket.items.map((it) => it.event),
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
	const root = parseXmlTree(xmlText);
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
			if (!composer || cr.attrs['type'] === 'composer') {
				composer = sanitizeText(cr.text);
			}
		}
	}

	const partNames = new Map<string, string>();
	const partListNode = findChild(root, 'part-list');
	if (partListNode) {
		for (const sp of findChildren(partListNode, 'score-part')) {
			const id = sp.attrs['id'] ?? '';
			if (!id) continue;
			partNames.set(id, sanitizeText(childText(sp, 'part-name')) || id);
		}
	}

	const rawPartNodes = findChildren(root, 'part');
	if (rawPartNodes.length === 0) {
		throw new Error('MusicXML 檔案未包含任何 <part>');
	}

	const parsedParts = rawPartNodes.map((partNode, pIdx) => {
		const id = partNode.attrs['id'] || `P${pIdx + 1}`;
		const baseName = partNames.get(id) ?? id;
		const state: PartState = { divisions: 1, staves: 1, clefs: new Map() };
		const mNodes = findChildren(partNode, 'measure');
		const measures = mNodes.map((mNode, mIdx) => parseMeasureNode(mNode, mIdx + 1, state));
		return { id, baseName, state, measures };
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
			for (let mIdx = 0; mIdx < totalMeasures;) {
				const gm = globalMeasures[mIdx]!;
				const m = pp.measures[mIdx];
				const span = m?.multiRest && m.multiRest > 1 ? m.multiRest : 1;
				const vMap = m?.eventsByStaff.get(staffNum);
				const voices = orderedVoiceIds.map((vid) => ({
					events: vMap?.get(vid) ?? [],
				}));
				// 若所有 voice 皆無事件，精簡為單一空 voice
				const nonEmpty = voices.some((v) => v.events.length > 0);
				partMeasures.push({
					no: gm.no,
					multiRest: span > 1 ? span : null,
					voices: nonEmpty ? voices : [voices[0]!],
					dynamics: m?.dynamicsByStaff.get(staffNum) ?? [],
					texts: m?.textsByStaff.get(staffNum) ?? [],
				});
				mIdx += span;
			}

			parts.push({
				id: staffCount > 1 ? `${pp.id}-s${staffNum}` : pp.id,
				name: staffLabel,
				octaveBase,
				octaveShift: 0,
				jianpuKey: [{ from: 1, mode: 'follow' }],
				measures: partMeasures,
			});
		}
	}

	return {
		format: 'jianpu-project',
		version: 1,
		meta: {
			title: rawTitle,
			composer,
			source: sourceName,
			sourceApp: 'MusicXML',
		},
		global: { measures: globalMeasures },
		parts,
		texts: [],
		styles: {},
		layout: {
			paper: 'A4',
			orientation: 'portrait',
			lineBreakMode: 'source',
		},
	};
}

function noteEventDurationTicks(ev: NoteEvent): number {
	if (ev.grace) return 0;
	const base = Math.round((DURATION_WHOLE_FRAC[ev.duration] ?? 0.25) * EXPORT_DIVISIONS * 4);
	const dotMult = ev.dots === 2 ? 1.75 : ev.dots === 1 ? 1.5 : 1;
	let ticks = Math.round(base * dotMult);
	if (ev.tuplet && ev.tuplet.actual > 0 && ev.tuplet.normal > 0) {
		ticks = Math.max(1, Math.round((ticks * ev.tuplet.normal) / ev.tuplet.actual));
	}
	return ticks;
}

function formatTempoBeatTags(tempo: { beat: string; bpm: number }): string[] {
	const raw = tempo.beat.trim();
	let dots = 0;
	if (raw.endsWith('..')) dots = 2;
	else if (raw.endsWith('.')) dots = 1;
	const stripped = raw.replace(/\.+$/, '');
	const unit = DURATION_TO_BEAT_UNIT[stripped] ?? 'quarter';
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

function emitPitchNotesXml(
	ev: NoteEvent,
	voiceNum: number,
	ticks: number,
	tieStopActive: boolean,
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
		if (!isChordNote && tieStopActive && ev.type !== 'rest') lines.push('  <tie type="stop"/>');
		if (!isChordNote && ev.tieStart) lines.push('  <tie type="start"/>');
		lines.push(`  <voice>${voiceNum}</voice>`);
		lines.push(`  <type>${xmlType}</type>`);
		for (let d = 0; d < ev.dots; d++) lines.push('  <dot/>');

		if (ev.tuplet) {
			lines.push('  <time-modification>');
			lines.push(`    <actual-notes>${ev.tuplet.actual}</actual-notes>`);
			lines.push(`    <normal-notes>${ev.tuplet.normal}</normal-notes>`);
			lines.push('  </time-modification>');
		}

		const hasNotations =
			!isChordNote &&
			(ev.tieStart ||
				(tieStopActive && ev.type !== 'rest') ||
				ev.slurStart.length > 0 ||
				ev.slurEnd.length > 0 ||
				ev.tremolo > 0 ||
				tupletBoundary !== null);
		if (hasNotations) {
			lines.push('  <notations>');
			if (tieStopActive && ev.type !== 'rest') lines.push('    <tied type="stop"/>');
			if (ev.tieStart) lines.push('    <tied type="start"/>');
			for (let sIdx = 0; sIdx < ev.slurEnd.length; sIdx++) {
				lines.push(`    <slur type="stop" number="${sIdx + 1}"/>`);
			}
			for (let sIdx = 0; sIdx < ev.slurStart.length; sIdx++) {
				lines.push(`    <slur type="start" number="${sIdx + 1}"/>`);
			}
			if (tupletBoundary) {
				lines.push(`    <tuplet type="${tupletBoundary}"/>`);
			}
			if (ev.tremolo > 0) {
				lines.push('    <ornaments>');
				lines.push(`      <tremolo type="single">${ev.tremolo}</tremolo>`);
				lines.push('    </ornaments>');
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
					lines.push(`    <text>${escapeXml(ly.text)}</text>`);
				}
				lines.push('  </lyric>');
			}
		}

		lines.push('</note>');
	}

	return lines;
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
		`    <work-title>${escapeXml(project.meta.title || 'Untitled')}</work-title>`,
		'  </work>',
	];

	if (project.meta.composer) {
		lines.push(
			'  <identification>',
			`    <creator type="composer">${escapeXml(project.meta.composer)}</creator>`,
			'    <encoding><software>staff2jianpu</software></encoding>',
			'  </identification>',
		);
	}

	lines.push('  <part-list>');
	project.parts.forEach((part, idx) => {
		const id = `P${idx + 1}`;
		lines.push(`    <score-part id="${id}">`);
		lines.push(`      <part-name>${escapeXml(part.name || `Part ${idx + 1}`)}</part-name>`);
		lines.push('    </score-part>');
	});
	lines.push('  </part-list>');

	const gms = project.global.measures;
	project.parts.forEach((part, pIdx) => {
		const id = `P${pIdx + 1}`;
		const pmByNo = new Map<number, PartMeasure>(part.measures.map((pm) => [pm.no, pm]));
		const isBass = part.octaveBase === 'C3' || part.octaveBase === 'C2';
		lines.push(`  <part id="${id}">`);

		let prevKey: number | null = null;
		let prevTime: [number, number] | null = null;
		let multiRestRemaining = 0;

		for (let mIdx = 0; mIdx < gms.length; mIdx++) {
			const gm = gms[mIdx]!;
			const pm = pmByNo.get(gm.no);
			lines.push(`    <measure number="${gm.no}">`);

			const keyChanged = prevKey === null || gm.key !== prevKey;
			const timeChanged = prevTime === null || gm.time[0] !== prevTime[0] || gm.time[1] !== prevTime[1];
			const startMultiRest = pm?.multiRest && pm.multiRest > 1 ? pm.multiRest : 0;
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
					lines.push(
						isBass
							? '        <clef><sign>F</sign><line>4</line></clef>'
							: '        <clef><sign>G</sign><line>2</line></clef>',
					);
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
				if (gm.barLeft === 'repeatStart') lines.push('        <repeat direction="forward"/>');
				if (gm.volta) lines.push(`        <ending type="start" number="${escapeXml(gm.volta)}"/>`);
				lines.push('      </barline>');
			}

			if (gm.tempo && pIdx === 0) {
				for (const tLine of formatTempoBeatTags(gm.tempo)) {
					lines.push(`      ${tLine}`);
				}
			}

			if (pm) {
				for (const dyn of pm.dynamics) {
					const dynTag = dyn.text.trim();
					if (KNOWN_DYNAMICS.has(dynTag)) {
						lines.push(
							'      <direction placement="below">',
							`        <direction-type><dynamics><${dynTag}/></dynamics></direction-type>`,
							'      </direction>',
						);
					}
				}
			}

			const voices = pm?.voices ?? [];
			if (multiRestRemaining > 0) {
				const barTicks = Math.round(((gm.time[0] * 4) / gm.time[1]) * EXPORT_DIVISIONS);
				lines.push(
					'      <note>',
					'        <rest measure="yes"/>',
					`        <duration>${barTicks}</duration>`,
					'        <voice>1</voice>',
					'      </note>',
				);
				multiRestRemaining -= 1;
			} else if (voices.length === 0 || voices.every((v) => v.events.length === 0)) {
				const barTicks = Math.round(((gm.time[0] * 4) / gm.time[1]) * EXPORT_DIVISIONS);
				lines.push(
					'      <note>',
					'        <rest measure="yes"/>',
					`        <duration>${barTicks}</duration>`,
					'        <voice>1</voice>',
					'      </note>',
				);
			} else {
				for (let vIdx = 0; vIdx < voices.length; vIdx++) {
					const events = voices[vIdx]!.events;
					if (events.length === 0) continue;
					let voiceTicks = 0;
					const tupletState: { activeId: string | null } = { activeId: null };
					let prevTieStart = false;
					for (let eIdx = 0; eIdx < events.length; eIdx++) {
						const ev = events[eIdx]!;
						const ticks = noteEventDurationTicks(ev);
						voiceTicks += ticks;
						for (const nLine of emitPitchNotesXml(
							ev,
							vIdx + 1,
							ticks,
							prevTieStart,
							tupletState,
							events[eIdx + 1],
						)) {
							lines.push(`      ${nLine}`);
						}
						prevTieStart = ev.type !== 'rest' && ev.tieStart;
					}
					if (vIdx + 1 < voices.length && voices[vIdx + 1]!.events.length > 0 && voiceTicks > 0) {
						lines.push(`      <backup><duration>${voiceTicks}</duration></backup>`);
					}
				}
			}

			if (gm.barRight !== 'normal') {
				lines.push('      <barline location="right">');
				if (gm.barRight === 'final') {
					lines.push('        <bar-style>light-heavy</bar-style>');
				} else if (gm.barRight === 'double') {
					lines.push('        <bar-style>light-light</bar-style>');
				} else if (gm.barRight === 'repeatEnd') {
					lines.push('        <bar-style>light-heavy</bar-style>');
					lines.push('        <repeat direction="backward"/>');
				}
				lines.push('      </barline>');
			}

			lines.push('    </measure>');
		}

		lines.push('  </part>');
	});

	lines.push('</score-partwise>');
	return lines.join('\n');
}
