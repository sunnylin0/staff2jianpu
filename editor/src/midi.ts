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

type TupletInfo = NonNullable<NoteEvent['tuplet']>;

export type MidiQuantizeUnit = '8' | '16' | '8t';

export interface MidiImportResult {
	project: JianpuProject;
	inferredKey: number;
	hasExplicitKey: boolean;
}

export interface MidiImportOptions {
	quantize?: MidiQuantizeUnit;
	keyOverride?: number;
}

const EXPORT_PPQ = 480;

const DURATION_QUARTER_MULT: Record<DurationValue, number> = {
	'1': 4,
	'2': 2,
	'4': 1,
	'8': 0.5,
	'16': 0.25,
	'32': 0.125,
	'64': 0.0625,
};

// Krumhansl-Schmuckler 大調音級權重（C, C#, D, ..., B）
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];

// 五度圈 fifths (-7..+7) 對應大調主音音級 (0..11)
const FIFTHS_TO_TONIC_PC: Record<number, number> = {
	[-7]: 11, // Cb
	[-6]: 6, // Gb
	[-5]: 1, // Db
	[-4]: 8, // Ab
	[-3]: 3, // Eb
	[-2]: 10, // Bb
	[-1]: 5, // F
	0: 0, // C
	1: 7, // G
	2: 2, // D
	3: 9, // A
	4: 4, // E
	5: 11, // B
	6: 6, // F#
	7: 1, // C#
};

const SHARP_SPELLINGS: ReadonlyArray<{ step: CanonicalPitch['step']; alter: number }> = [
	{ step: 'C', alter: 0 },
	{ step: 'C', alter: 1 },
	{ step: 'D', alter: 0 },
	{ step: 'D', alter: 1 },
	{ step: 'E', alter: 0 },
	{ step: 'F', alter: 0 },
	{ step: 'F', alter: 1 },
	{ step: 'G', alter: 0 },
	{ step: 'G', alter: 1 },
	{ step: 'A', alter: 0 },
	{ step: 'A', alter: 1 },
	{ step: 'B', alter: 0 },
];

const FLAT_SPELLINGS: ReadonlyArray<{ step: CanonicalPitch['step']; alter: number }> = [
	{ step: 'C', alter: 0 },
	{ step: 'D', alter: -1 },
	{ step: 'D', alter: 0 },
	{ step: 'E', alter: -1 },
	{ step: 'E', alter: 0 },
	{ step: 'F', alter: 0 },
	{ step: 'G', alter: -1 },
	{ step: 'G', alter: 0 },
	{ step: 'A', alter: -1 },
	{ step: 'A', alter: 0 },
	{ step: 'B', alter: -1 },
	{ step: 'B', alter: 0 },
];

const STANDARD_DURATIONS_BY_SIXTEENTHS: ReadonlyArray<{
	sixteenths: number;
	duration: DurationValue;
	dots: 0 | 1 | 2;
}> = [
	{ sixteenths: 28, duration: '1', dots: 2 },
	{ sixteenths: 24, duration: '1', dots: 1 },
	{ sixteenths: 16, duration: '1', dots: 0 },
	{ sixteenths: 14, duration: '2', dots: 2 },
	{ sixteenths: 12, duration: '2', dots: 1 },
	{ sixteenths: 8, duration: '2', dots: 0 },
	{ sixteenths: 7, duration: '4', dots: 2 },
	{ sixteenths: 6, duration: '4', dots: 1 },
	{ sixteenths: 4, duration: '4', dots: 0 },
	{ sixteenths: 3, duration: '8', dots: 1 },
	{ sixteenths: 2, duration: '8', dots: 0 },
	{ sixteenths: 1, duration: '16', dots: 0 },
];

function canonicalToMidiPitch(p: CanonicalPitch): number {
	const raw = (p.octave + 1) * 12 + STEP_SEMITONES[p.step] + p.alter;
	return Math.max(0, Math.min(127, raw));
}

function midiPitchToCanonical(midi: number, keyFifths: number): CanonicalPitch {
	const pc = ((midi % 12) + 12) % 12;
	const baseOctave = Math.floor(midi / 12) - 1;
	const alters = keyAlter(keyFifths);

	for (let i = 0; i < STEPS.length; i++) {
		const step = STEPS[i]!;
		const alter = alters[i] ?? 0;
		const diatonicPc = (((STEP_SEMITONES[step] + alter) % 12) + 12) % 12;
		if (diatonicPc === pc) {
			let octave = baseOctave;
			const naturalPlusAlter = STEP_SEMITONES[step] + alter;
			if (naturalPlusAlter < 0) octave += 1;
			else if (naturalPlusAlter >= 12) octave -= 1;
			return { step, octave, alter };
		}
	}

	const table = keyFifths >= 0 ? SHARP_SPELLINGS : FLAT_SPELLINGS;
	const chosen = table[pc]!;
	return { step: chosen.step, octave: baseOctave, alter: chosen.alter };
}

function writeVlq(value: number): number[] {
	let v = Math.max(0, Math.trunc(value));
	const bytes = [v & 0x7f];
	v >>= 7;
	while (v > 0) {
		bytes.push((v & 0x7f) | 0x80);
		v >>= 7;
	}
	bytes.reverse();
	return bytes;
}

function writeUint16BE(v: number): [number, number] {
	return [(v >> 8) & 0xff, v & 0xff];
}

function writeUint32BE(v: number): [number, number, number, number] {
	return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
}

function beatFactorForQuarter(beat: string): number {
	const raw = beat.trim();
	const dotMult = raw.endsWith('..') ? 1.75 : raw.endsWith('.') ? 1.5 : 1;
	const base = raw.replace(/\.+$/, '') as DurationValue;
	const qMult = DURATION_QUARTER_MULT[base] ?? 1;
	return qMult * dotMult;
}

function eventDurationTicks(ev: NoteEvent, ppq: number): number {
	if (ev.grace) return 0;
	const base = (DURATION_QUARTER_MULT[ev.duration] ?? 1) * ppq;
	const dotMult = ev.dots === 2 ? 1.75 : ev.dots === 1 ? 1.5 : 1;
	let ticks = base * dotMult;
	if (ev.tuplet && ev.tuplet.actual > 0 && ev.tuplet.normal > 0) {
		ticks = (ticks * ev.tuplet.normal) / ev.tuplet.actual;
	}
	return Math.max(1, Math.round(ticks));
}

function buildTrackChunk(events: Array<{ tick: number; data: number[] }>): Uint8Array {
	events.sort((a, b) => a.tick - b.tick);
	const body: number[] = [];
	let prevTick = 0;
	for (const ev of events) {
		const delta = Math.max(0, ev.tick - prevTick);
		prevTick = Math.max(prevTick, ev.tick);
		body.push(...writeVlq(delta), ...ev.data);
	}
	body.push(0x00, 0xff, 0x2f, 0x00);

	const out = new Uint8Array(8 + body.length);
	out.set([0x4d, 0x54, 0x72, 0x6b, ...writeUint32BE(body.length)], 0);
	out.set(body, 8);
	return out;
}

/**
 * 將 `JianpuProject` 匯出為標準 MIDI 檔案位元組（SMF Format 1）。
 * 包含速度、拍號、調號與各分部原譜音高軌道，不受簡譜固定調或 `octaveShift` 影響。
 */
export function projectToMidiBytes(project: JianpuProject): Uint8Array {
	const encoder = new TextEncoder();
	const gms = project.global.measures;
	const barOffsets: number[] = [];

	const metaEvents: Array<{ tick: number; data: number[] }> = [];
	const titleBytes = Array.from(encoder.encode(project.meta.title || 'Untitled'));
	metaEvents.push({ tick: 0, data: [0xff, 0x03, ...writeVlq(titleBytes.length), ...titleBytes] });

	let tickCursor = 0;
	let prevKey: number | null = null;
	let prevTime: [number, number] | null = null;
	let prevTempoMicros: number | null = null;

	for (let i = 0; i < gms.length; i++) {
		const gm = gms[i]!;
		barOffsets.push(tickCursor);

		if (prevTime === null || gm.time[0] !== prevTime[0] || gm.time[1] !== prevTime[1]) {
			const denPow = Math.max(0, Math.round(Math.log2(gm.time[1] || 4)));
			metaEvents.push({ tick: tickCursor, data: [0xff, 0x58, 0x04, gm.time[0], denPow, 24, 8] });
			prevTime = [gm.time[0], gm.time[1]];
		}
		if (prevKey === null || gm.key !== prevKey) {
			const sf = Math.max(-7, Math.min(7, Math.trunc(gm.key))) & 0xff;
			metaEvents.push({ tick: tickCursor, data: [0xff, 0x59, 0x02, sf, 0x00] });
			prevKey = gm.key;
		}
		if (gm.tempo) {
			const qBpm = Math.max(20, Math.min(360, gm.tempo.bpm * beatFactorForQuarter(gm.tempo.beat)));
			const micros = Math.round(60_000_000 / qBpm);
			if (micros !== prevTempoMicros) {
				metaEvents.push({
					tick: tickCursor,
					data: [0xff, 0x51, 0x03, (micros >> 16) & 0xff, (micros >> 8) & 0xff, micros & 0xff],
				});
				prevTempoMicros = micros;
			}
		}

		const barTicks = Math.round(((gm.time[0] * 4) / (gm.time[1] || 4)) * EXPORT_PPQ);
		tickCursor += barTicks;
	}

	const tracks: Uint8Array[] = [buildTrackChunk(metaEvents)];
	project.parts.forEach((part, pIdx) => {
		const ch = pIdx % 16;
		const pmByNo = new Map<number, PartMeasure>(part.measures.map((pm) => [pm.no, pm]));
		const trackEvents: Array<{ tick: number; data: number[] }> = [];
		const nameBytes = Array.from(encoder.encode(part.name || `Part ${pIdx + 1}`));
		trackEvents.push({ tick: 0, data: [0xff, 0x03, ...writeVlq(nameBytes.length), ...nameBytes] });

		for (let mIdx = 0; mIdx < gms.length; mIdx++) {
			const gm = gms[mIdx]!;
			const pm = pmByNo.get(gm.no);
			if (!pm) continue;
			const barStart = barOffsets[mIdx] ?? 0;
			for (const voice of pm.voices) {
				let vTick = barStart;
				for (const ev of voice.events) {
					const dur = eventDurationTicks(ev, EXPORT_PPQ);
					if (ev.type === 'note' && !ev.grace && ev.pitches.length > 0) {
						for (const p of ev.pitches) {
							const midi = canonicalToMidiPitch(p);
							trackEvents.push({ tick: vTick, data: [0x90 | ch, midi, 80] });
							trackEvents.push({ tick: vTick + dur, data: [0x80 | ch, midi, 0] });
						}
					}
					vTick += dur;
				}
			}
		}
		tracks.push(buildTrackChunk(trackEvents));
	});

	const totalTrackBytes = tracks.reduce((sum, t) => sum + t.length, 0);
	const out = new Uint8Array(14 + totalTrackBytes);
	out.set(
		[
			0x4d,
			0x54,
			0x68,
			0x64,
			0x00,
			0x00,
			0x00,
			0x06,
			...writeUint16BE(1),
			...writeUint16BE(tracks.length),
			...writeUint16BE(EXPORT_PPQ),
		],
		0,
	);
	let offset = 14;
	for (const t of tracks) {
		out.set(t, offset);
		offset += t.length;
	}
	return out;
}

interface RawMidiNote {
	pitch: number;
	startTick: number;
	endTick: number;
}

interface ParsedMidiTrack {
	name: string;
	notes: RawMidiNote[];
}

interface ParsedMidiFile {
	ppq: number;
	tempos: Array<{ tick: number; bpm: number }>;
	timeSigs: Array<{ tick: number; num: number; den: number }>;
	keySigs: Array<{ tick: number; fifths: number }>;
	tracks: ParsedMidiTrack[];
}

function readUint16BE(bytes: Uint8Array, off: number): number {
	return ((bytes[off] ?? 0) << 8) | (bytes[off + 1] ?? 0);
}

function readUint32BE(bytes: Uint8Array, off: number): number {
	return (
		(((bytes[off] ?? 0) << 24) |
			((bytes[off + 1] ?? 0) << 16) |
			((bytes[off + 2] ?? 0) << 8) |
			(bytes[off + 3] ?? 0)) >>>
		0
	);
}

function readVlq(bytes: Uint8Array, start: number, end: number): { value: number; next: number } {
	let value = 0;
	let pos = start;
	while (pos < end) {
		const b = bytes[pos++]!;
		value = (value << 7) | (b & 0x7f);
		if ((b & 0x80) === 0) break;
	}
	return { value, next: pos };
}

function parseSmf(bytes: Uint8Array): ParsedMidiFile {
	if (bytes.length < 14 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'MThd') {
		throw new Error('無效的 MIDI 檔案標頭（缺少 MThd）');
	}
	const headerLen = readUint32BE(bytes, 4);
	const trackCount = readUint16BE(bytes, 10);
	const rawDiv = readUint16BE(bytes, 12);
	if ((rawDiv & 0x8000) !== 0 || rawDiv === 0) {
		throw new Error('目前不支援 SMPTE 時間格式的 MIDI 檔案');
	}
	const ppq = rawDiv;
	const decoder = new TextDecoder('utf-8');

	const tempos: Array<{ tick: number; bpm: number }> = [];
	const timeSigs: Array<{ tick: number; num: number; den: number }> = [];
	const keySigs: Array<{ tick: number; fifths: number }> = [];
	const tracks: ParsedMidiTrack[] = [];

	let pos = 8 + headerLen;
	for (let t = 0; t < trackCount && pos + 8 <= bytes.length; t++) {
		const chunkId = String.fromCharCode(...bytes.subarray(pos, pos + 4));
		const chunkLen = readUint32BE(bytes, pos + 4);
		const chunkStart = pos + 8;
		const chunkEnd = Math.min(bytes.length, chunkStart + chunkLen);
		pos = chunkEnd;
		if (chunkId !== 'MTrk') continue;

		let cur = chunkStart;
		let tick = 0;
		let runningStatus = 0;
		let trackName = '';
		// 以 channel * 128 + pitch 作為數值索引鍵，記錄尚在發聲中的音符起始 tick
		const activeNotes = new Map<number, number>();
		const notes: RawMidiNote[] = [];

		while (cur < chunkEnd) {
			const deltaRes = readVlq(bytes, cur, chunkEnd);
			tick += deltaRes.value;
			cur = deltaRes.next;
			if (cur >= chunkEnd) break;

			let status = bytes[cur]!;
			if (status < 0x80) {
				if (runningStatus === 0) break;
				status = runningStatus;
			} else {
				cur += 1;
				if (status < 0xf0) {
					runningStatus = status;
				} else {
					runningStatus = 0;
				}
			}

			if (status === 0xff) {
				if (cur >= chunkEnd) break;
				const metaType = bytes[cur++]!;
				const lenRes = readVlq(bytes, cur, chunkEnd);
				cur = lenRes.next;
				const dataEnd = Math.min(chunkEnd, cur + lenRes.value);
				const data = bytes.subarray(cur, dataEnd);
				cur = dataEnd;

				if (metaType === 0x2f) break;
				if (metaType === 0x03 && !trackName) {
					trackName = decoder.decode(data).replace(/\0/g, '').trim();
				} else if (metaType === 0x51 && data.length >= 3) {
					const micros = ((data[0]! << 16) | (data[1]! << 8) | data[2]!) >>> 0;
					if (micros > 0) {
						tempos.push({ tick, bpm: Math.round(60_000_000 / micros) });
					}
				} else if (metaType === 0x58 && data.length >= 2) {
					const num = data[0]!;
					const den = 1 << data[1]!;
					if (num > 0 && den > 0) {
						timeSigs.push({ tick, num, den });
					}
				} else if (metaType === 0x59 && data.length >= 2) {
					const rawSf = data[0]!;
					const sf = rawSf > 127 ? rawSf - 256 : rawSf;
					keySigs.push({ tick, fifths: Math.max(-7, Math.min(7, sf)) });
				}
				continue;
			}

			if (status === 0xf0 || status === 0xf7) {
				const lenRes = readVlq(bytes, cur, chunkEnd);
				cur = Math.min(chunkEnd, lenRes.next + lenRes.value);
				continue;
			}

			const eventType = status & 0xf0;
			const channel = status & 0x0f;
			const dataLen = eventType === 0xc0 || eventType === 0xd0 ? 1 : 2;
			if (cur + dataLen > chunkEnd) break;
			const noteOrController = bytes[cur]!;
			const velocityOrValue = dataLen === 2 ? bytes[cur + 1]! : 0;
			cur += dataLen;

			if (eventType === 0x90 && velocityOrValue > 0) {
				const activeKey = channel * 128 + noteOrController;
				if (!activeNotes.has(activeKey)) activeNotes.set(activeKey, tick);
			} else if (eventType === 0x80 || (eventType === 0x90 && velocityOrValue === 0)) {
				const activeKey = channel * 128 + noteOrController;
				const startTick = activeNotes.get(activeKey);
				if (startTick !== undefined) {
					activeNotes.delete(activeKey);
					notes.push({
						pitch: noteOrController,
						startTick,
						endTick: Math.max(startTick + 1, tick),
					});
				}
			}
		}

		for (const [activeKey, startTick] of activeNotes.entries()) {
			const pitch = activeKey % 128;
			notes.push({ pitch, startTick, endTick: Math.max(startTick + 1, tick) });
		}

		if (notes.length > 0) {
			notes.sort((a, b) => a.startTick - b.startTick || a.pitch - b.pitch);
			tracks.push({ name: trackName, notes });
		}
	}

	tempos.sort((a, b) => a.tick - b.tick);
	timeSigs.sort((a, b) => a.tick - b.tick);
	keySigs.sort((a, b) => a.tick - b.tick);

	return { ppq, tempos, timeSigs, keySigs, tracks };
}

function inferKeySignatureFromNotes(tracks: ParsedMidiTrack[]): number {
	const pcWeights = new Array<number>(12).fill(0);
	let totalWeight = 0;
	for (const track of tracks) {
		for (const n of track.notes) {
			const w = Math.max(1, n.endTick - n.startTick);
			pcWeights[((n.pitch % 12) + 12) % 12]! += w;
			totalWeight += w;
		}
	}
	if (totalWeight === 0) return 0;

	let bestKey = 0;
	let bestScore = -Infinity;
	for (let fifths = -7; fifths <= 7; fifths++) {
		const tonic = FIFTHS_TO_TONIC_PC[fifths] ?? 0;
		let score = 0;
		for (let pc = 0; pc < 12; pc++) {
			const deg = (((pc - tonic) % 12) + 12) % 12;
			score += pcWeights[pc]! * MAJOR_PROFILE[deg]!;
		}
		// 異名同音或極接近分數時，優先選擇升降記號較少的調號
		const adjusted = score - Math.abs(fifths) * totalWeight * 0.002;
		if (adjusted > bestScore) {
			bestScore = adjusted;
			bestKey = fifths;
		}
	}
	return bestKey;
}

function emitSixteenthsAsEvents(
	sixteenthCount: number,
	isRest: boolean,
	pitches: CanonicalPitch[],
	tieOutEnd: boolean,
): NoteEvent[] {
	if (sixteenthCount <= 0) return [];
	const parts: Array<{ duration: DurationValue; dots: 0 | 1 | 2 }> = [];
	let rem = sixteenthCount;
	while (rem > 0) {
		const found = STANDARD_DURATIONS_BY_SIXTEENTHS.find((item) => item.sixteenths <= rem);
		if (!found) break;
		parts.push({ duration: found.duration, dots: found.dots });
		rem -= found.sixteenths;
	}
	return parts.map((p, idx) => ({
		type: isRest ? 'rest' : 'note',
		pitches: isRest ? [] : pitches.map((pt) => ({ ...pt })),
		duration: p.duration,
		dots: p.dots,
		tuplet: null,
		grace: false,
		tieStart: !isRest && (idx < parts.length - 1 || tieOutEnd),
		slurStart: [],
		slurEnd: [],
		articulations: [],
		tremolo: 0,
		techniques: [],
		lyrics: [],
	}));
}

function quantizeStepSize(unit: MidiQuantizeUnit): number {
	return unit === '16' ? 1 : 2; // 以 16 分音符為基準單位（'8' => 2 個 16 分、'16' => 1 個 16 分）
}

function buildQuantizedMeasureEvents(
	measureNotes: RawMidiNote[],
	barStartTick: number,
	barEndTick: number,
	ppq: number,
	unit: MidiQuantizeUnit,
	measureKey: number,
	tupletIdGen: () => string,
): NoteEvent[] {
	const barTicks = Math.max(1, barEndTick - barStartTick);
	const beatCount = Math.max(1, Math.round(barTicks / ppq));

	// 若使用 '8t' 量化，檢查每一拍是否適合三連音網格（先各自保留每拍結果，避免先頭普通拍被略過）
	if (unit === '8t') {
		const perBeatEvents: NoteEvent[][] = [];
		let hasAnyTriplet = false;
		for (let b = 0; b < beatCount; b++) {
			const bStart = barStartTick + b * ppq;
			const bEnd = Math.min(barEndTick, bStart + ppq);
			const inBeat = measureNotes.filter(
				(n) => n.startTick >= bStart - ppq / 8 && n.startTick < bEnd - ppq / 12,
			);
			const tripStep = ppq / 3;
			const isTripletBeat =
				inBeat.length >= 2 &&
				inBeat.some((n) => {
					const rel = (n.startTick - bStart) / ppq;
					return Math.abs(rel - 1 / 3) < 0.08 || Math.abs(rel - 2 / 3) < 0.08;
				});

			if (isTripletBeat) {
				hasAnyTriplet = true;
				const tupId = tupletIdGen();
				const tuplet: TupletInfo = { id: tupId, actual: 3, normal: 2 };
				const buckets: [RawMidiNote[], RawMidiNote[], RawMidiNote[]] = [[], [], []];
				for (const n of inBeat) {
					const slot = Math.max(0, Math.min(2, Math.round((n.startTick - bStart) / tripStep)));
					buckets[slot]!.push(n);
				}
				const tripletNotes: NoteEvent[] = [];
				for (let s = 0; s < 3; s++) {
					const group = buckets[s]!;
					if (group.length === 0) {
						tripletNotes.push({
							type: 'rest',
							pitches: [],
							duration: '8',
							dots: 0,
							tuplet,
							grace: false,
							tieStart: false,
							slurStart: [],
							slurEnd: [],
							articulations: [],
							tremolo: 0,
							techniques: [],
							lyrics: [],
						});
					} else {
						const pitches = [...new Set(group.map((g) => g.pitch))]
							.sort((a, b) => a - b)
							.map((m) => midiPitchToCanonical(m, measureKey));
						tripletNotes.push({
							type: 'note',
							pitches,
							duration: '8',
							dots: 0,
							tuplet,
							grace: false,
							tieStart: false,
							slurStart: [],
							slurEnd: [],
							articulations: [],
							tremolo: 0,
							techniques: [],
							lyrics: [],
						});
					}
				}
				perBeatEvents.push(tripletNotes);
			} else {
				const subNotes = measureNotes.filter((n) => n.endTick > bStart && n.startTick < bEnd);
				perBeatEvents.push(quantizeLinearSpan(subNotes, bStart, bEnd, ppq, '16', measureKey));
			}
		}
		if (hasAnyTriplet) {
			return perBeatEvents.flat();
		}
	}

	return quantizeLinearSpan(measureNotes, barStartTick, barEndTick, ppq, unit, measureKey);
}

function quantizeLinearSpan(
	spanNotes: RawMidiNote[],
	spanStartTick: number,
	spanEndTick: number,
	ppq: number,
	unit: MidiQuantizeUnit,
	measureKey: number,
): NoteEvent[] {
	const sixteenthTick = ppq / 4;
	const totalSixteenths = Math.max(1, Math.round((spanEndTick - spanStartTick) / sixteenthTick));
	const step = quantizeStepSize(unit);
	const snap = (pos: number): number => Math.round(pos / step) * step;

	const sliced: Array<{
		startSixteenth: number;
		endSixteenth: number;
		pitch: number;
		tieOut: boolean;
	}> = [];

	for (const n of spanNotes) {
		const rawStart = Math.max(spanStartTick, n.startTick);
		const rawEnd = Math.min(spanEndTick, n.endTick);
		if (rawEnd <= rawStart) continue;
		const startSixteenth = Math.max(
			0,
			Math.min(totalSixteenths - step, snap((rawStart - spanStartTick) / sixteenthTick)),
		);
		const endSixteenth = Math.max(
			startSixteenth + step,
			Math.min(totalSixteenths, snap((rawEnd - spanStartTick) / sixteenthTick)),
		);
		sliced.push({
			startSixteenth,
			endSixteenth,
			pitch: n.pitch,
			tieOut: n.endTick > spanEndTick + sixteenthTick * 0.4,
		});
	}

	if (sliced.length === 0) {
		return emitSixteenthsAsEvents(totalSixteenths, true, [], false);
	}

	const groupsByStart = new Map<number, typeof sliced>();
	for (const item of sliced) {
		const arr = groupsByStart.get(item.startSixteenth) ?? [];
		arr.push(item);
		groupsByStart.set(item.startSixteenth, arr);
	}

	const starts = [...groupsByStart.keys()].sort((a, b) => a - b);
	const out: NoteEvent[] = [];
	let cursorSixteenth = 0;

	for (let i = 0; i < starts.length; i++) {
		const st = starts[i]!;
		if (st > cursorSixteenth) {
			out.push(...emitSixteenthsAsEvents(st - cursorSixteenth, true, [], false));
			cursorSixteenth = st;
		}
		const group = groupsByStart.get(st)!;
		const nextStart = starts[i + 1] ?? totalSixteenths;
		const rawEndSixteenth = Math.max(...group.map((g) => g.endSixteenth));
		const endSixteenth = Math.max(cursorSixteenth + step, Math.min(nextStart, rawEndSixteenth));
		const durSixteenths = endSixteenth - cursorSixteenth;

		const uniqueMidi = [...new Set(group.map((g) => g.pitch))].sort((a, b) => a - b);
		const pitches = uniqueMidi.map((m) => midiPitchToCanonical(m, measureKey));
		const tieOut = group.some((g) => g.tieOut);

		out.push(...emitSixteenthsAsEvents(durSixteenths, false, pitches, tieOut));
		cursorSixteenth = endSixteenth;
	}

	if (cursorSixteenth < totalSixteenths) {
		out.push(...emitSixteenthsAsEvents(totalSixteenths - cursorSixteenth, true, [], false));
	}
	return out;
}

/**
 * 將標準 MIDI（`.mid`／`.midi`）位元組匯入為 `JianpuProject`。
 * 支援量化單位選擇（`8`／`16`／`8t`），當缺少 `0xFF 0x59` 調號事件時會自動推算調號並回傳 `hasExplicitKey: false`，
 * 若提供 `keyOverride` 則套用指定調號重新拼寫音高與小節調性。
 */
export function midiBytesToProject(
	bytes: Uint8Array,
	options: MidiImportOptions = {},
	sourceName = 'import.mid',
): MidiImportResult {
	const parsed = parseSmf(bytes);
	if (parsed.tracks.length === 0) {
		throw new Error('MIDI 檔案未包含任何有效音符軌道');
	}

	const hasExplicitKey = parsed.keySigs.length > 0;
	const inferredKey = hasExplicitKey ? parsed.keySigs[0]!.fifths : inferKeySignatureFromNotes(parsed.tracks);
	const appliedInitKey =
		options.keyOverride !== undefined
			? Math.max(-7, Math.min(7, Math.trunc(options.keyOverride)))
			: inferredKey;

	const quantize: MidiQuantizeUnit = options.quantize ?? '16';
	let maxEndTick = 0;
	for (const track of parsed.tracks) {
		for (const n of track.notes) {
			if (n.endTick > maxEndTick) maxEndTick = n.endTick;
		}
	}
	if (maxEndTick === 0) maxEndTick = parsed.ppq * 4;

	const globalMeasures: GlobalMeasure[] = [];
	const barBounds: Array<{ start: number; end: number }> = [];
	let tickCursor = 0;
	let timeIdx = 0;
	let keyIdx = 0;
	let tempoIdx = 0;
	let activeTime: [number, number] = [4, 4];
	let activeKey = appliedInitKey;

	if (parsed.timeSigs[0] && parsed.timeSigs[0].tick === 0) {
		activeTime = [parsed.timeSigs[0].num, parsed.timeSigs[0].den];
		timeIdx = 1;
	}

	let mNo = 1;
	while (tickCursor < maxEndTick || mNo === 1) {
		while (
			timeIdx < parsed.timeSigs.length &&
			parsed.timeSigs[timeIdx]!.tick <= tickCursor + parsed.ppq / 4
		) {
			const ts = parsed.timeSigs[timeIdx++]!;
			activeTime = [ts.num, ts.den];
		}
		if (options.keyOverride === undefined) {
			while (keyIdx < parsed.keySigs.length && parsed.keySigs[keyIdx]!.tick <= tickCursor + parsed.ppq / 4) {
				activeKey = parsed.keySigs[keyIdx++]!.fifths;
			}
		}

		const barTicks = Math.max(1, Math.round(((activeTime[0] * 4) / activeTime[1]) * parsed.ppq));
		const barEnd = tickCursor + barTicks;

		let measureTempo: { beat: string; bpm: number } | null = null;
		while (tempoIdx < parsed.tempos.length && parsed.tempos[tempoIdx]!.tick < barEnd) {
			measureTempo = { beat: '4', bpm: parsed.tempos[tempoIdx++]!.bpm };
		}
		if (mNo === 1 && !measureTempo) {
			measureTempo = { beat: '4', bpm: parsed.tempos[0]?.bpm ?? 100 };
		}

		globalMeasures.push({
			no: mNo,
			time: [activeTime[0], activeTime[1]],
			key: activeKey,
			tempo: measureTempo,
			barLeft: 'normal',
			barRight: 'normal',
			volta: null,
			section: null,
		});
		barBounds.push({ start: tickCursor, end: barEnd });
		tickCursor = barEnd;
		mNo += 1;
	}

	if (globalMeasures.length > 0) {
		globalMeasures[globalMeasures.length - 1]!.barRight = 'final';
	}

	let tupletSeq = 1;
	const nextTupletId = (): string => `t${tupletSeq++}`;

	const parts: Part[] = parsed.tracks.map((track, tIdx) => {
		let pitchSum = 0;
		for (const n of track.notes) pitchSum += n.pitch;
		const avgPitch = track.notes.length > 0 ? pitchSum / track.notes.length : 60;
		const octaveBase = avgPitch < 58 ? 'C3' : 'C4';

		const measures: PartMeasure[] = barBounds.map((bound, mIdx) => {
			const gm = globalMeasures[mIdx]!;
			const mNotes = track.notes.filter((n) => n.endTick > bound.start && n.startTick < bound.end);
			const events = buildQuantizedMeasureEvents(
				mNotes,
				bound.start,
				bound.end,
				parsed.ppq,
				quantize,
				gm.key,
				nextTupletId,
			);
			return {
				no: gm.no,
				multiRest: null,
				voices: [{ events }],
				dynamics: [],
				texts: [],
			};
		});

		return {
			id: `part-${tIdx + 1}`,
			name: track.name || `Part ${tIdx + 1}`,
			octaveBase,
			octaveShift: 0,
			jianpuKey: [{ from: 1, mode: 'follow' }],
			measures,
		};
	});

	return {
		inferredKey,
		hasExplicitKey,
		project: {
			format: 'jianpu-project',
			version: 1,
			meta: {
				title: sourceName.replace(/\.[^.]+$/, ''),
				composer: '',
				source: sourceName,
				sourceApp: 'MIDI',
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
		},
	};
}
