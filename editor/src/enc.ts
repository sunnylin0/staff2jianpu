import { keyAlter } from './theory';
import type {
  BarLineLeft,
  BarLineRight,
  CanonicalPitch,
  DurationValue,
  GlobalMeasure,
  JianpuProject,
  NoteEvent,
  Part,
  PartMeasure,
  PitchStep,
} from './types';

const FILE_HEADER_SIZE = 0xc2;
const TK00_SIZE = 0x86e;
const MEAS_DISK_HEADER_SIZE = 0x36;
const LINE_STAFF_OFFSET = 0x1a;
const LINE_STAFF_STRIDE = 0x1e;
const TITL_BLOCK_STRIDE = 0x420;
const TITL_TEXT_OFFSET = 0x20;
const MIN_ENCORE5_VERSION = 0x420;
const TPQN_EXPECTED = 0xf0;

const SUPPORTED_MAGICS = new Set(['SCOW', 'SCO5', 'ROCS']);
const LETTERS: ReadonlyArray<PitchStep> = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const STEP_BY_PC: ReadonlyArray<PitchStep | null> = [
  'C',
  null,
  'D',
  null,
  'E',
  'F',
  null,
  'G',
  null,
  'A',
  null,
  'B',
];
const DIATONIC_PC: Record<PitchStep, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const DUR_BY_INDEX: ReadonlyArray<DurationValue> = ['1', '1', '2', '4', '8', '16', '32', '64', '64'];
const SLUR_SUBTYPES = new Set([0x21, 0x23, 0x29, 0x2b, 0x30]);

const DYNAMICS_BY_SUBTYPE: Record<number, string> = {
  0x80: 'ppp',
  0x81: 'pp',
  0x82: 'p',
  0x83: 'mp',
  0x84: 'mf',
  0x85: 'f',
  0x86: 'ff',
  0x87: 'fff',
  0x88: 'sfz',
  0x89: 'sf',
  0x8a: 'fp',
};

interface RawTrack {
  name: string;
}

interface RawLineStaffEntry {
  hidden: boolean;
  track: number;
  staff: number;
}

interface RawLine {
  page: number;
  startMeasure: number;
  measureCount: number;
  staves: RawLineStaffEntry[];
}

interface RawEvent {
  tick: number;
  etype: number;
  voice: number;
  track: number;
  staff: number;
  raw: Uint8Array;
}

interface RawMeasure {
  tempoBpm: number;
  beats: number;
  beatType: number;
  barLeftByte: number;
  barRightByte: number;
  voltaByte: number;
  events: RawEvent[];
}

interface IndexedNote {
  measureIdx: number;
  voiceKey: number;
  tick: number;
  xPos: number;
  event: NoteEvent;
}

interface PendingSlur {
  track: number;
  staff: number;
  startMeas: number;
  endMeas: number;
  xStart: number;
  xEnd: number;
}

interface PendingMark {
  track: number;
  staff: number;
  measureIdx: number;
  tick: number;
  xPos: number;
  text: string;
}

function readAscii(bytes: Uint8Array, offset: number, len: number): string {
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return out;
}

function decodeUtf16NullTerminated(
  bytes: Uint8Array,
  offset: number,
  maxBytes: number,
  littleEndian: boolean,
): string {
  const end = Math.min(bytes.length, offset + maxBytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let out = '';
  for (let p = offset; p + 1 < end; p += 2) {
    const code = view.getUint16(p, littleEndian);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out.replace(/[\r\n]+$/g, '').trim();
}

function encKeyByteToFifths(keyByte: number): number {
  if (keyByte === 0) return 0;
  if (keyByte >= 1 && keyByte <= 7) return -keyByte;
  if (keyByte >= 8 && keyByte <= 14) return keyByte - 7;
  return 0;
}

function decodeBarLeft(code: number): BarLineLeft {
  return code === 2 || code === 6 ? 'repeatStart' : 'normal';
}

function decodeBarRight(code: number): BarLineRight {
  if (code === 5) return 'final';
  if (code === 3 || code === 4 || code === 6) return 'repeatEnd';
  if (code === 1 || code === 2) return 'double';
  return 'normal';
}

function decodeVolta(voltaByte: number): string | null {
  const low = voltaByte & 0x0f;
  if (low > 0 && low <= 8) return `${low}`;
  return null;
}

function fullMeasureRestSpec(beats: number, beatType: number): { duration: DurationValue; dots: number } {
  if (beatType === 4) {
    if (beats === 2) return { duration: '2', dots: 0 };
    if (beats === 3) return { duration: '2', dots: 1 };
    if (beats === 1) return { duration: '4', dots: 0 };
  } else if (beatType === 8) {
    if (beats === 3) return { duration: '4', dots: 1 };
    if (beats === 6) return { duration: '2', dots: 1 };
  } else if (beatType === 2 && beats === 2) {
    return { duration: '1', dots: 0 };
  }
  return { duration: '1', dots: 0 };
}

function pitchMidiSemitone(p: CanonicalPitch): number {
  return (p.octave + 1) * 12 + DIATONIC_PC[p.step] + p.alter;
}

function derivePitch(
  midi: number,
  accCode: number,
  fifths: number,
  keyAlters: number[],
  measAccidentals: Map<string, number>,
): CanonicalPitch {
  if (accCode === 1 || accCode === 2 || accCode === 3 || accCode === 4 || accCode === 5) {
    const alterByCode: Record<number, number> = { 1: 1, 2: -1, 3: 0, 4: 2, 5: -2 };
    const alter = alterByCode[accCode] ?? 0;
    const baseMidi = midi - alter;
    const pc = ((baseMidi % 12) + 12) % 12;
    const step = STEP_BY_PC[pc] ?? 'C';
    const octave = Math.floor(baseMidi / 12) - 1;
    measAccidentals.set(`${step}${octave}`, alter);
    return { step, octave, alter };
  }

  for (let i = 0; i < LETTERS.length; i += 1) {
    const step = LETTERS[i]!;
    const basePc = DIATONIC_PC[step];
    const baseOct = Math.floor(midi / 12) - 1;
    for (const octCandidate of [baseOct, baseOct - 1, baseOct + 1]) {
      const memAlter = measAccidentals.get(`${step}${octCandidate}`);
      const effAlter = memAlter ?? keyAlters[i] ?? 0;
      if ((octCandidate + 1) * 12 + basePc + effAlter === midi) {
        return { step, octave: octCandidate, alter: effAlter };
      }
    }
  }

  const pc = ((midi % 12) + 12) % 12;
  const direct = STEP_BY_PC[pc];
  if (direct) {
    return { step: direct, octave: Math.floor(midi / 12) - 1, alter: 0 };
  }
  if (fifths < 0) {
    const step = STEP_BY_PC[(pc + 1) % 12] ?? 'C';
    return { step, octave: Math.floor((midi + 1) / 12) - 1, alter: -1 };
  }
  const step = STEP_BY_PC[(pc + 11) % 12] ?? 'C';
  return { step, octave: Math.floor((midi - 1) / 12) - 1, alter: 1 };
}

function applyOrnamentIndex(event: NoteEvent, symIdx: number): void {
  event.ornaments ??= [];
  if (symIdx === 3 || symIdx === 15) {
    event.tremolo = Math.max(event.tremolo, 3);
  } else if (symIdx === 13) {
    event.tremolo = Math.max(event.tremolo, 1);
  } else if (symIdx === 14) {
    event.tremolo = Math.max(event.tremolo, 2);
  } else if (symIdx === 16 || symIdx === 17) {
    event.tremolo = Math.max(event.tremolo, 4);
  } else if (symIdx >= 4 && symIdx <= 8) {
    if (!event.ornaments.includes('trill')) event.ornaments.push('trill');
  } else if (symIdx === 9) {
    if (!event.ornaments.includes('turn')) event.ornaments.push('turn');
  } else if (symIdx === 10 || symIdx === 11) {
    if (!event.ornaments.includes('mordent')) event.ornaments.push('mordent');
  } else if (symIdx === 18 || symIdx === 34 || symIdx === 35) {
    if (!event.articulations.includes('accent')) event.articulations.push('accent');
  } else if (symIdx === 19 || symIdx === 38 || symIdx === 39) {
    if (!event.articulations.includes('marcato')) event.articulations.push('marcato');
  } else if (symIdx === 28) {
    if (!event.articulations.includes('tenuto')) event.articulations.push('tenuto');
  } else if (symIdx === 29 || symIdx === 36 || symIdx === 37) {
    if (!event.articulations.includes('staccato')) event.articulations.push('staccato');
  } else if (symIdx === 32 || symIdx === 33) {
    if (!event.articulations.includes('fermata')) event.articulations.push('fermata');
  }
}

function makeRestNote(duration: DurationValue = '1', dots = 0): NoteEvent {
  return {
    type: 'rest',
    pitches: [],
    duration,
    dots,
    tuplet: null,
    tieStart: false,
    slurStart: [],
    slurEnd: [],
    articulations: [],
    ornaments: [],
    tremolo: 0,
    techniques: [],
    lyrics: [],
    grace: false,
  };
}

function parseTitlChunk(payload: Uint8Array, littleEndian: boolean): { title: string; composer: string } {
  const title =
    payload.length > TITL_TEXT_OFFSET
      ? decodeUtf16NullTerminated(payload, TITL_TEXT_OFFSET, 0x200, littleEndian)
      : '';
  const composerBlock = 6 * TITL_BLOCK_STRIDE;
  const composer =
    payload.length > composerBlock + TITL_TEXT_OFFSET
      ? decodeUtf16NullTerminated(payload, composerBlock + TITL_TEXT_OFFSET, 0x200, littleEndian)
      : '';
  return { title, composer };
}

function parseTextChunk(payload: Uint8Array, littleEndian: boolean): string[] {
  if (payload.length < 8) return [];
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const count = dv.getUint16(2, littleEndian);
  const entries: string[] = [];
  let p = 8;
  for (let i = 0; i < count && p + 16 <= payload.length; i += 1) {
    const bodySize = dv.getUint16(p, littleEndian);
    const totalEntrySize = 2 + bodySize;
    if (bodySize < 14 || p + totalEntrySize > payload.length) break;
    entries.push(decodeUtf16NullTerminated(payload, p + 16, bodySize - 14, littleEndian));
    p += totalEntrySize;
  }
  return entries;
}

function makePartKey(track: number, staff: number): string {
  return `${track}:${staff}`;
}

function allocateUniquePartId(name: string, staffIdx: number, multiStaff: boolean, used: Set<string>): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  let base = slug || 'part';
  if (multiStaff) base = `${base}-${staffIdx + 1}`;
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

function nearestIndexByTarget<T extends { tick: number; xPos?: number }>(
  items: T[],
  target: number,
  byField: 'tick' | 'xPos',
): number {
  let bestIdx = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item) continue;
    const val = byField === 'xPos' ? (item.xPos ?? 0) : item.tick;
    const d = Math.abs(val - target);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function resolveAnchorEventIndex(notes: IndexedNote[], mark: { tick: number; xPos: number }): number {
  if (notes.length === 0) return 0;
  if (mark.xPos !== 0) {
    return nearestIndexByTarget(notes, mark.xPos, 'xPos');
  }
  return nearestIndexByTarget(notes, mark.tick, 'tick');
}

function isPureRestMeasure(pm: PartMeasure): boolean {
  if (pm.dynamics.length > 0 || pm.texts.length > 0) return false;
  if (pm.voices.length !== 1) return false;
  const evs = pm.voices[0]?.events ?? [];
  if (evs.length !== 1) return false;
  const ev = evs[0];
  return Boolean(
    ev &&
      ev.type === 'rest' &&
      ev.articulations.length === 0 &&
      (ev.ornaments?.length ?? 0) === 0 &&
      ev.tremolo === 0 &&
      ev.lyrics.length === 0,
  );
}

function collapseMultiRests(measures: PartMeasure[], globals: GlobalMeasure[]): void {
  let i = 0;
  while (i < measures.length) {
    const cur = measures[i];
    if (!cur || !isPureRestMeasure(cur)) {
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < measures.length) {
      const m = measures[j];
      const gm = globals[j];
      const prevGm = globals[j - 1];
      if (
        !m ||
        !gm ||
        !prevGm ||
        !isPureRestMeasure(m) ||
        gm.key !== prevGm.key ||
        gm.time[0] !== prevGm.time[0] ||
        gm.time[1] !== prevGm.time[1] ||
        gm.tempo !== null ||
        gm.section !== null ||
        gm.volta !== null ||
        gm.barLeft !== 'normal' ||
        prevGm.barRight !== 'normal' ||
        gm.barRight !== 'normal'
      ) {
        break;
      }
      j += 1;
    }
    const run = j - i;
    if (run >= 2) {
      cur.multiRest = run;
      for (let k = i + 1; k < j; k += 1) {
        const follower = measures[k];
        if (follower) follower.multiRest = null;
      }
    }
    i = j;
  }
}

export function parseEncToProject(input: ArrayBuffer | Uint8Array, sourceName = 'score.enc'): JianpuProject {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < FILE_HEADER_SIZE) {
    throw new Error(`無效的 Encore 檔案：檔案過小（僅 ${bytes.length} 位元組）`);
  }

  const magic = readAscii(bytes, 0, 4);
  if (!SUPPORTED_MAGICS.has(magic)) {
    throw new Error(`無法識別的 Encore 檔案標頭「${magic}」（僅支援 Encore 5 SCOW/SCO5/ROCS 格式）`);
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tpqnLe = dv.getUint16(0x2c, true);
  const littleEndian = magic !== 'ROCS' && tpqnLe === TPQN_EXPECTED;
  const version = dv.getUint16(0x28, littleEndian);
  if (version < MIN_ENCORE5_VERSION) {
    throw new Error(
      `僅支援 Encore 5 (.enc) 格式（偵測到舊版代碼 0x${version.toString(16)}，需 >= 0x420）`,
    );
  }

  const ntracks = bytes[0x32] ?? 0;
  const nstaves = bytes[0x33] ?? 0;
  const tracks: RawTrack[] = [];
  let pos = FILE_HEADER_SIZE;

  for (let t = 0; t < ntracks; t += 1) {
    if (pos + TK00_SIZE > bytes.length) {
      throw new Error(`Encore 檔案於音軌 ${t + 1} 處截斷`);
    }
    const tag = readAscii(bytes, pos, 4);
    if (tag !== 'TK00') {
      throw new Error(`音軌區塊標頭異常：預期 TK00，實際為 ${tag}`);
    }
    const name = decodeUtf16NullTerminated(bytes, pos + 8, 64, littleEndian) || `Part ${t + 1}`;
    tracks.push({ name });
    pos += TK00_SIZE;
  }

  const lines: RawLine[] = [];
  const rawMeasures: RawMeasure[] = [];
  let title = '';
  let composer = '';
  let textTable: string[] = [];

  while (pos + 8 <= bytes.length) {
    const tag = readAscii(bytes, pos, 4);
    const sz = dv.getUint32(pos + 4, littleEndian);

    if (tag === 'MEAS') {
      const evOffset = pos + 8 + MEAS_DISK_HEADER_SIZE;
      if (evOffset + sz > bytes.length) {
        throw new Error(`Encore 小節 ${rawMeasures.length + 1} 資料超出檔案結尾`);
      }
      const hdrOff = pos + 8;
      const evEnd = evOffset + sz;
      const events: RawEvent[] = [];
      let ep = evOffset;
      while (ep + 4 <= evEnd) {
        const tick = dv.getInt16(ep, littleEndian);
        if (tick < 0) break;
        const vt = bytes[ep + 2] ?? 0;
        const elen = bytes[ep + 3] ?? 0;
        if (elen < 4 || ep + elen > evEnd) break;
        const raw = bytes.subarray(ep, ep + elen);
        const hidden = ((raw[7] ?? 0) & 0x40) !== 0;
        if (!hidden) {
          const tsByte = raw[4] ?? 0;
          events.push({
            tick,
            etype: vt & 0xf8,
            voice: vt & 7,
            track: tsByte & 0x3f,
            staff: (tsByte >> 6) & 0x03,
            raw,
          });
        }
        ep += elen;
      }

      rawMeasures.push({
        tempoBpm: dv.getUint16(hdrOff, littleEndian),
        beats: bytes[hdrOff + 8] || 4,
        beatType: bytes[hdrOff + 9] || 4,
        barLeftByte: bytes[hdrOff + 0x0c] ?? 0,
        barRightByte: bytes[hdrOff + 0x0d] ?? 0,
        voltaByte: bytes[hdrOff + 0x0f] ?? 0,
        events,
      });
      pos = evEnd;
      continue;
    }

    const payloadEnd = Math.min(bytes.length, pos + 8 + sz);
    const payload = bytes.subarray(pos + 8, payloadEnd);
    if (tag === 'LINE' && payload.length >= LINE_STAFF_OFFSET) {
      const page = dv.getUint16(pos + 8, littleEndian);
      const startMeasure = dv.getUint16(pos + 8 + 0x0a, littleEndian);
      const measureCount = dv.getUint16(pos + 8 + 0x0c, littleEndian);
      const staves: RawLineStaffEntry[] = [];
      for (let s = 0; s < nstaves; s += 1) {
        const sOff = LINE_STAFF_OFFSET + s * LINE_STAFF_STRIDE;
        if (sOff + 10 > payload.length) break;
        const tsByte = payload[sOff + 8] ?? 0;
        const flags6 = payload[sOff + 6] ?? 1;
        const flag7 = payload[sOff + 7] ?? 0;
        staves.push({
          hidden: (flags6 & 1) === 0 || flag7 === 2,
          track: tsByte & 0x3f,
          staff: (tsByte >> 6) & 0x03,
        });
      }
      lines.push({ page, startMeasure, measureCount, staves });
    } else if (tag === 'TITL') {
      const parsedTitle = parseTitlChunk(payload, littleEndian);
      if (parsedTitle.title) title = parsedTitle.title;
      if (parsedTitle.composer) composer = parsedTitle.composer;
    } else if (tag === 'TEXT') {
      textTable = parseTextChunk(payload, littleEndian);
    }

    pos += 8 + sz;
  }

  if (rawMeasures.length === 0) {
    throw new Error('Encore 檔案中找不到任何小節資料');
  }

  const orderedPartKeys: string[] = [];
  const staffKeysByTrack = new Map<number, Set<number>>();
  const registerPartKey = (track: number, staff: number): void => {
    const key = makePartKey(track, staff);
    if (!orderedPartKeys.includes(key)) orderedPartKeys.push(key);
    const set = staffKeysByTrack.get(track) ?? new Set<number>();
    set.add(staff);
    staffKeysByTrack.set(track, set);
  };

  for (const ln of lines) {
    for (const st of ln.staves) registerPartKey(st.track, st.staff);
  }
  for (const rm of rawMeasures) {
    for (const ev of rm.events) {
      if (ev.etype === 0x80 || ev.etype === 0x90) {
        registerPartKey(ev.track, ev.staff);
      }
    }
  }
  if (orderedPartKeys.length === 0) {
    for (let t = 0; t < tracks.length; t += 1) registerPartKey(t, 0);
  }
  if (orderedPartKeys.length === 0) {
    throw new Error('Encore 檔案中找不到任何音軌或分部資料');
  }

  const measureToLine = new Map<number, RawLine>();
  for (const ln of lines) {
    const endMeasure = Math.min(rawMeasures.length, ln.startMeasure + ln.measureCount);
    for (let m = ln.startMeasure; m < endMeasure; m += 1) {
      if (!measureToLine.has(m)) measureToLine.set(m, ln);
    }
  }

  const globalMeasures: GlobalMeasure[] = [];
  const partDataMap = new Map<string, PartMeasure[]>();
  const indexedNotesByPart = new Map<string, IndexedNote[][]>();
  const pendingSlurs: PendingSlur[] = [];
  const pendingTrills: Array<{ track: number; staff: number; measureIdx: number; tick: number; xPos: number }> = [];
  const pendingLyrics: PendingMark[] = [];
  const pendingDynamics: PendingMark[] = [];
  const pendingTexts: PendingMark[] = [];

  for (const pk of orderedPartKeys) {
    partDataMap.set(pk, []);
    indexedNotesByPart.set(pk, []);
  }

  let activeKey = 0;
  let activeKeyAlters = keyAlter(0);
  let lastTempoBpm = 0;
  let tupletSeq = 0;

  for (let mi = 0; mi < rawMeasures.length; mi += 1) {
    const rm = rawMeasures[mi]!;
    let explicitTempoBpm: number | null = null;
    for (const ev of rm.events) {
      if (ev.etype === 0x20 && ev.raw.length > 5) {
        activeKey = encKeyByteToFifths(ev.raw[5]!);
        activeKeyAlters = keyAlter(activeKey);
      } else if (ev.etype === 0x50 && ev.raw.length >= 0x20 && ev.raw[5] === 0x32) {
        const evDv = new DataView(ev.raw.buffer, ev.raw.byteOffset, ev.raw.byteLength);
        const bpm = evDv.getUint16(0x1e, littleEndian);
        if (bpm > 0 && bpm !== lastTempoBpm) {
          explicitTempoBpm = bpm;
          lastTempoBpm = bpm;
        }
      }
    }
    if (mi === 0 && explicitTempoBpm === null && rm.tempoBpm > 0) {
      explicitTempoBpm = rm.tempoBpm;
      lastTempoBpm = rm.tempoBpm;
    }

    globalMeasures.push({
      no: mi + 1,
      time: [rm.beats, rm.beatType],
      key: activeKey,
      tempo: explicitTempoBpm !== null ? { beat: 'quarter', bpm: explicitTempoBpm } : null,
      barLeft: decodeBarLeft(rm.barLeftByte),
      barRight: decodeBarRight(rm.barRightByte),
      volta: decodeVolta(rm.voltaByte),
      section: null,
    });

    const line = measureToLine.get(mi);
    const sysBreak = line ? mi > 0 && mi === line.startMeasure : false;
    const defaultRest = fullMeasureRestSpec(rm.beats, rm.beatType);

    for (const pk of orderedPartKeys) {
      const [trkStr, stfStr] = pk.split(':');
      const track = Number(trkStr);
      const staff = Number(stfStr);
      const lineStaff = line?.staves.find((s) => s.track === track && s.staff === staff);
      const isHidden = lineStaff?.hidden ?? false;

      const partMeasEvents = isHidden
        ? []
        : rm.events.filter((ev) => ev.track === track && ev.staff === staff);

      for (const ev of partMeasEvents) {
        if (ev.etype === 0x60 && ev.raw.length > 0x14) {
          const text = decodeUtf16NullTerminated(ev.raw, 0x14, ev.raw.length - 0x14, littleEndian);
          if (text) {
            const evDv = new DataView(ev.raw.buffer, ev.raw.byteOffset, ev.raw.byteLength);
            const xPos = evDv.getInt16(10, littleEndian);
            pendingLyrics.push({ track, staff, measureIdx: mi, tick: ev.tick, xPos, text });
          }
        } else if (ev.etype === 0x50 && ev.raw.length >= 6) {
          const sub = ev.raw[5] ?? 0;
          const evDv = new DataView(ev.raw.buffer, ev.raw.byteOffset, ev.raw.byteLength);
          const xPos = ev.raw.length >= 12 ? evDv.getInt16(10, littleEndian) : 0;
          if (sub === 0x35) {
            pendingTrills.push({ track, staff, measureIdx: mi, tick: ev.tick, xPos });
          } else if (sub in DYNAMICS_BY_SUBTYPE) {
            pendingDynamics.push({
              track,
              staff,
              measureIdx: mi,
              tick: ev.tick,
              xPos,
              text: DYNAMICS_BY_SUBTYPE[sub]!,
            });
          } else if (sub === 0x1e && ev.raw.length >= 0x22) {
            const txtIdx = evDv.getUint16(0x20, littleEndian);
            const text = textTable[txtIdx]?.trim();
            if (text) {
              pendingTexts.push({ track, staff, measureIdx: mi, tick: ev.tick, xPos, text });
            }
          } else if (SLUR_SUBTYPES.has(sub) && ev.raw.length >= 22) {
            const xStart = evDv.getInt16(10, littleEndian);
            const measSpan = evDv.getInt16(18, littleEndian);
            const xEnd = evDv.getInt16(20, littleEndian);
            pendingSlurs.push({
              track,
              staff,
              startMeas: mi,
              endMeas: Math.max(mi, Math.min(rawMeasures.length - 1, mi + measSpan)),
              xStart,
              xEnd,
            });
          }
        }
      }

      const measAccidentalMem = new Map<string, number>();
      const voiceBuckets = new Map<number, IndexedNote[]>();
      const activeTupletGroup = new Map<number, { sig: string; id: string; count: number; actual: number }>();

      const nextTupletFor = (voice: number, tupletByte: number): { actual: number; normal: number; id: string } | null => {
        if (tupletByte === 0) {
          activeTupletGroup.delete(voice);
          return null;
        }
        const actual = (tupletByte >> 4) & 0x0f;
        const normal = tupletByte & 0x0f;
        if (actual <= 1 || normal <= 0) {
          activeTupletGroup.delete(voice);
          return null;
        }
        const sig = `${actual}:${normal}`;
        let group = activeTupletGroup.get(voice);
        if (!group || group.sig !== sig || group.count >= group.actual) {
          group = { sig, id: `t${tupletSeq++}`, count: 0, actual };
          activeTupletGroup.set(voice, group);
        }
        group.count += 1;
        return { actual, normal, id: group.id };
      };

      const rawNoteRests = partMeasEvents
        .filter((ev) => ev.etype === 0x80 || ev.etype === 0x90)
        .sort((a, b) => a.tick - b.tick);

      for (const ev of rawNoteRests) {
        const raw = ev.raw;
        const evDv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        const durIdx = (raw[5] ?? 3) & 0x0f;
        const duration = DUR_BY_INDEX[durIdx] ?? '4';
        const flags6 = raw[6] ?? 0;
        const grace = (flags6 & 0x20) !== 0;
        const tieStart = (flags6 & 0x01) !== 0;
        const xPos = raw.length >= 12 ? evDv.getInt16(10, littleEndian) : 0;
        const tupletByte = raw.length > 0x0d ? (raw[0x0d] ?? 0) : 0;
        const dots = raw.length > 0x0e ? ((raw[0x0e] ?? 0) & 3) : 0;
        const bucket = voiceBuckets.get(ev.voice) ?? [];

        if (ev.etype === 0x80) {
          const restEv = makeRestNote(duration, dots);
          restEv.tuplet = nextTupletFor(ev.voice, tupletByte);
          bucket.push({ measureIdx: mi, voiceKey: ev.voice, tick: ev.tick, xPos, event: restEv });
          voiceBuckets.set(ev.voice, bucket);
          continue;
        }

        const midi = raw.length > 0x0f ? (raw[0x0f] ?? 60) : 60;
        const accCode = raw.length > 0x15 ? ((raw[0x15] ?? 0) & 7) : 0;
        const pitch = derivePitch(midi, accCode, activeKey, activeKeyAlters, measAccidentalMem);

        const existingChordTarget = !grace
          ? bucket.find((item) => item.tick === ev.tick && item.event.type !== 'rest' && !item.event.grace)
          : undefined;
        if (existingChordTarget) {
          existingChordTarget.event.pitches.push(pitch);
          existingChordTarget.event.pitches.sort((a, b) => pitchMidiSemitone(a) - pitchMidiSemitone(b));
          existingChordTarget.event.type = 'chord';
          if (tieStart) existingChordTarget.event.tieStart = true;
          if (raw.length > 0x18 && ((raw[0x0e] ?? 0) & 0x80) !== 0) {
            applyOrnamentIndex(existingChordTarget.event, (raw[0x18] ?? 0) & 0x7f);
          }
          if (raw.length > 0x1a && ((raw[0x0e] ?? 0) & 0x40) !== 0) {
            applyOrnamentIndex(existingChordTarget.event, (raw[0x1a] ?? 0) & 0x7f);
          }
          voiceBuckets.set(ev.voice, bucket);
          continue;
        }

        const noteEv: NoteEvent = {
          type: 'note',
          pitches: [pitch],
          duration,
          dots,
          tuplet: nextTupletFor(ev.voice, tupletByte),
          tieStart,
          slurStart: [],
          slurEnd: [],
          articulations: [],
          ornaments: [],
          tremolo: 0,
          techniques: [],
          lyrics: [],
          grace,
        };
        if (raw.length > 0x18 && ((raw[0x0e] ?? 0) & 0x80) !== 0) {
          applyOrnamentIndex(noteEv, (raw[0x18] ?? 0) & 0x7f);
        }
        if (raw.length > 0x1a && ((raw[0x0e] ?? 0) & 0x40) !== 0) {
          applyOrnamentIndex(noteEv, (raw[0x1a] ?? 0) & 0x7f);
        }

        bucket.push({ measureIdx: mi, voiceKey: ev.voice, tick: ev.tick, xPos, event: noteEv });
        voiceBuckets.set(ev.voice, bucket);
      }

      const sortedVoiceIds = [...voiceBuckets.keys()].sort((a, b) => a - b);
      const voicesOut: Array<{ events: NoteEvent[] }> = [];
      const measNoteRefs: IndexedNote[] = [];

      if (sortedVoiceIds.length === 0) {
        voicesOut.push({ events: [makeRestNote(defaultRest.duration, defaultRest.dots)] });
      } else {
        for (const vid of sortedVoiceIds) {
          const items = voiceBuckets.get(vid)!;
          voicesOut.push({ events: items.map((x) => x.event) });
          measNoteRefs.push(...items);
        }
      }

      indexedNotesByPart.get(pk)!.push(measNoteRefs);
      partDataMap.get(pk)!.push({
        no: mi + 1,
        multiRest: null,
        voices: voicesOut,
        dynamics: [],
        texts: [],
        sysBreak,
      });
    }
  }

  for (const lyr of pendingLyrics) {
    const pk = makePartKey(lyr.track, lyr.staff);
    const notesInMeas = (indexedNotesByPart.get(pk)?.[lyr.measureIdx] ?? []).filter(
      (n) => n.event.type !== 'rest',
    );
    const target = notesInMeas[resolveAnchorEventIndex(notesInMeas, lyr)];
    if (!target) continue;
    const isHyphenStart = lyr.text.length > 1 && lyr.text.endsWith('-');
    target.event.lyrics.push({
      verse: target.event.lyrics.length + 1,
      text: lyr.text,
      syllabic: isHyphenStart ? 'begin' : 'single',
    });
  }

  for (const tr of pendingTrills) {
    const pk = makePartKey(tr.track, tr.staff);
    const notesInMeas = (indexedNotesByPart.get(pk)?.[tr.measureIdx] ?? []).filter(
      (n) => n.event.type !== 'rest',
    );
    const target = notesInMeas[resolveAnchorEventIndex(notesInMeas, tr)];
    if (target) {
      target.event.ornaments ??= [];
      if (!target.event.ornaments.includes('trill')) {
        target.event.ornaments.push('trill');
      }
    }
  }

  for (const dyn of pendingDynamics) {
    const pk = makePartKey(dyn.track, dyn.staff);
    const pm = partDataMap.get(pk)?.[dyn.measureIdx];
    const notesInMeas = indexedNotesByPart.get(pk)?.[dyn.measureIdx] ?? [];
    if (!pm) continue;
    const at = resolveAnchorEventIndex(notesInMeas, dyn);
    pm.dynamics.push({ at, text: dyn.text });
  }

  for (const tx of pendingTexts) {
    const pk = makePartKey(tx.track, tx.staff);
    const pm = partDataMap.get(pk)?.[tx.measureIdx];
    const notesInMeas = indexedNotesByPart.get(pk)?.[tx.measureIdx] ?? [];
    if (!pm) continue;
    const at = resolveAnchorEventIndex(notesInMeas, tx);
    pm.texts.push({ at, text: tx.text, class: 'expression' });
  }

  let slurSeq = 0;
  for (const sl of pendingSlurs) {
    const pk = makePartKey(sl.track, sl.staff);
    const byMeas = indexedNotesByPart.get(pk);
    if (!byMeas) continue;
    const startNotes = (byMeas[sl.startMeas] ?? []).filter((n) => n.event.type !== 'rest');
    const endNotes = (byMeas[sl.endMeas] ?? []).filter((n) => n.event.type !== 'rest');
    if (startNotes.length === 0 || endNotes.length === 0) continue;
    const sIdx = nearestIndexByTarget(startNotes, sl.xStart, 'xPos');
    let eIdx = nearestIndexByTarget(endNotes, sl.xEnd, 'xPos');
    if (sl.startMeas === sl.endMeas && eIdx <= sIdx) {
      if (startNotes.length > sIdx + 1) {
        eIdx = sIdx + 1;
      } else {
        continue;
      }
    }
    const startEv = startNotes[sIdx]?.event;
    const endEv = endNotes[eIdx]?.event;
    if (!startEv || !endEv || startEv === endEv) continue;
    const slurId = `s${slurSeq++}`;
    startEv.slurStart.push(slurId);
    endEv.slurEnd.push(slurId);
  }

  const usedPartIds = new Set<string>();
  const partsOut: Part[] = orderedPartKeys.map((pk) => {
    const [trkStr, stfStr] = pk.split(':');
    const track = Number(trkStr);
    const staff = Number(stfStr);
    const baseName = tracks[track]?.name ?? `Part ${track + 1}`;
    const staffSet = staffKeysByTrack.get(track);
    const multiStaff = Boolean(staffSet && staffSet.size > 1);
    let name = baseName;
    if (multiStaff) {
      if (staffSet!.size === 2 && staff === 0) name = `${baseName}（上）`;
      else if (staffSet!.size === 2 && staff === 1) name = `${baseName}（下）`;
      else name = `${baseName}（${staff + 1}）`;
    }
    const measures = partDataMap.get(pk) ?? [];
    collapseMultiRests(measures, globalMeasures);
    return {
      id: allocateUniquePartId(baseName, staff, multiStaff, usedPartIds),
      name,
      octaveBase: 'C4',
      octaveShift: 0,
      jianpuKey: [{ from: 1, mode: 'follow' }],
      measures,
    };
  });

  return {
    format: 'jianpu-project',
    version: 1,
    meta: {
      title,
      composer,
      source: sourceName,
      sourceApp: 'Encore 5',
    },
    global: { measures: globalMeasures },
    parts: partsOut,
    texts: [],
    styles: {
      noteSize: 12.5,
      measureNoSize: 7.5,
      titleSize: 22.0,
      partNameSize: 11.0,
      composerSize: 10.0,
      infoSize: 10.0,
      lyricSize: 9.5,
      footerSize: 8.0,
    },
    layout: {
      paper: 'A4',
      orientation: 'portrait',
      lineBreakMode: 'source',
    },
  };
}
