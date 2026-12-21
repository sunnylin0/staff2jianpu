import type {
  BarLineRight,
  CanonicalPitch,
  DurationValue,
  GlobalMeasure,
  JianpuProject,
  NoteEvent,
  Part,
  PartMeasure,
} from './types';

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]; // B E A D G C F

const KEY_TONICS: Record<number, { letter: number; label: string }> = {
  0: { letter: 0, label: 'C' },
  1: { letter: 4, label: 'G' },
  2: { letter: 1, label: 'D' },
  3: { letter: 5, label: 'A' },
  4: { letter: 2, label: 'E' },
  5: { letter: 6, label: 'B' },
  6: { letter: 3, label: '♯F' },
  7: { letter: 0, label: '♯C' },
  [-1]: { letter: 3, label: 'F' },
  [-2]: { letter: 6, label: '♭B' },
  [-3]: { letter: 2, label: '♭E' },
  [-4]: { letter: 5, label: '♭A' },
  [-5]: { letter: 1, label: '♭D' },
  [-6]: { letter: 4, label: '♭G' },
  [-7]: { letter: 0, label: '♭C' },
};

const UNDERLINE_MAP: Record<DurationValue, number> = {
  '1': 0,
  '2': 0,
  '4': 0,
  '8': 1,
  '16': 2,
  '32': 3,
  '64': 4,
};

const DURATION_TICKS: Record<DurationValue, number> = {
  '1': 768,
  '2': 384,
  '4': 192,
  '8': 96,
  '16': 48,
  '32': 24,
  '64': 12,
};

function eventDurationTicks(ev: NoteEvent): number {
  let ticks = DURATION_TICKS[ev.duration] ?? 192;
  if (ev.dots > 0) ticks = Math.round(ticks * 1.5);
  if (ev.tuplet) ticks = Math.round((ticks * ev.tuplet.normal) / ev.tuplet.actual);
  return ticks;
}

interface PlacedUnderlineItem {
  centerX: number;
  underlineLevels: number;
  beatIndex: number;
  isTuplet: boolean;
  tupletKey: string | null;
}

function sameUnderlineGroup(a: PlacedUnderlineItem, b: PlacedUnderlineItem): boolean {
  if (a.isTuplet || b.isTuplet) {
    return a.tupletKey !== null && a.tupletKey === b.tupletKey;
  }
  return a.beatIndex === b.beatIndex;
}

export interface JianpuDigit {
  degree: number;
  octave: number;
  accidental: string;
}

export function keySignatureLabel(key: number): string {
  return KEY_TONICS[key]?.label ?? 'C';
}

export function keyAlter(key: number): number[] {
  const alt = [0, 0, 0, 0, 0, 0, 0];
  if (key > 0) {
    for (const idx of SHARP_ORDER.slice(0, key)) alt[idx] = 1;
  } else if (key < 0) {
    for (const idx of FLAT_ORDER.slice(0, -key)) alt[idx] = -1;
  }
  return alt;
}

function parseOctaveBase(octaveBase: string): number {
  const match = /(\d+)$/.exec(octaveBase);
  return match ? Number(match[1]) : 4;
}

export function pitchToJianpu(
  pitch: CanonicalPitch,
  key: number,
  octaveBase = 'C4',
  octaveShift = 0,
): JianpuDigit {
  const letterIdx = LETTERS.indexOf(pitch.step);
  const tonic = KEY_TONICS[key] ?? { letter: 0, label: 'C' };
  const baseOctave = parseOctaveBase(octaveBase);
  const tonicStep = baseOctave * 7 + tonic.letter;
  const pitchStep = pitch.octave * 7 + letterIdx;

  const degree = (((letterIdx - tonic.letter) % 7) + 7) % 7 + 1;
  const octave = Math.floor((pitchStep - tonicStep) / 7) + octaveShift;

  const keyScaleAlter = keyAlter(key);
  const diff = pitch.alter - (keyScaleAlter[letterIdx] ?? 0);
  const accidental = diff === 1 ? '♯' : diff === -1 ? '♭' : diff >= 2 ? '𝄪' : diff <= -2 ? '𝄫' : '';

  return { degree, octave, accidental };
}

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatSpacedTitle(title: string): string {
  const trimmed = title.trim();
  if (trimmed.length === 2) return `${trimmed[0]}\u3000${trimmed[1]}`;
  return trimmed || '（未命名）';
}

function dashCount(duration: DurationValue, dots: number): number {
  if (duration === '1') return dots > 0 ? 5 : 3;
  if (duration === '2') return dots > 0 ? 2 : 1;
  return 0;
}

interface Token {
  kind: 'note' | 'dash' | 'rest0' | 'multi';
  weight: number;
  event?: NoteEvent;
  multiRest?: number;
}

function buildMeasureTokens(partMeasure: PartMeasure): Token[] {
  if (partMeasure.multiRest && partMeasure.multiRest > 1) {
    return [{ kind: 'multi', weight: 64, multiRest: partMeasure.multiRest }];
  }
  const events = partMeasure.voices[0]?.events ?? [];
  const tokens: Token[] = [];
  for (const ev of events) {
    if (ev.type === 'rest' && (ev.duration === '1' || ev.duration === '2')) {
      const baseBeats = ev.duration === '1' ? 4 : 2;
      const zeroCount = ev.dots > 0 ? Math.round(baseBeats * 1.5) : baseBeats;
      for (let i = 0; i < zeroCount; i += 1) {
        tokens.push({ kind: 'rest0', weight: 15, event: ev });
      }
      continue;
    }
    const underlineLevels = UNDERLINE_MAP[ev.duration];
    const baseWeight =
      underlineLevels === 0 ? (ev.dots > 0 ? 19 : 15) : underlineLevels === 1 ? 11.5 : underlineLevels === 2 ? 9.8 : 8.6;
    tokens.push({ kind: 'note', weight: baseWeight + (underlineLevels > 0 && ev.dots > 0 ? 3.5 : 0), event: ev });
    const dashes = dashCount(ev.duration, ev.dots);
    for (let i = 0; i < dashes; i += 1) {
      tokens.push({ kind: 'dash', weight: 14, event: ev });
    }
  }
  return tokens.length > 0 ? tokens : [{ kind: 'rest0', weight: 16 }];
}

interface MeasureSlot {
  globalMeasure: GlobalMeasure;
  partMeasure: PartMeasure;
  tokens: Token[];
  weight: number;
}

interface LineLayout {
  slots: MeasureSlot[];
  maxChord: number;
  lineHeight: number;
}

function buildVisibleSlots(globalMeasures: GlobalMeasure[], part: Part): MeasureSlot[] {
  const byNo = new Map<number, PartMeasure>();
  for (const m of part.measures) byNo.set(m.no, m);

  const slots: MeasureSlot[] = [];
  for (let i = 0; i < globalMeasures.length; ) {
    const globalMeasure = globalMeasures[i]!;
    const partMeasure = byNo.get(globalMeasure.no) ?? {
      no: globalMeasure.no,
      multiRest: null,
      voices: [{ events: [] }],
      dynamics: [],
      texts: [],
    };
    const tokens = buildMeasureTokens(partMeasure);
    const weight = tokens.reduce((acc, token) => acc + token.weight, 8);
    slots.push({ globalMeasure, partMeasure, tokens, weight });
    i += partMeasure.multiRest && partMeasure.multiRest > 1 ? partMeasure.multiRest : 1;
  }
  return slots;
}

function buildLines(slots: MeasureSlot[], usableWidth: number, fontSize: number): LineLayout[] {
  const rawLines: MeasureSlot[][] = [];
  let cur: MeasureSlot[] = [];
  let curWeight = 0;
  const maxLineWeight = usableWidth * 1.15;

  for (const slot of slots) {
    const shouldBreak =
      cur.length > 0 && (slot.partMeasure.sysBreak === true || curWeight + slot.weight > maxLineWeight);
    if (shouldBreak) {
      rawLines.push(cur);
      cur = [];
      curWeight = 0;
    }
    cur.push(slot);
    curWeight += slot.weight;
  }
  if (cur.length > 0) rawLines.push(cur);

  return rawLines.map((lineSlots) => {
    const maxChord = Math.max(
      1,
      ...lineSlots.flatMap((s) => (s.partMeasure.voices[0]?.events ?? []).map((e) => Math.max(1, e.pitches.length))),
    );
    const lineHeight = 56 + (maxChord - 1) * (fontSize * 1.08 + 4);
    return { slots: lineSlots, maxChord, lineHeight };
  });
}

function renderBarline(x: number, top: number, bottom: number, kind: BarLineRight): string {
  if (kind === 'final') {
    return (
      `<line x1="${(x - 3.5).toFixed(1)}" y1="${top}" x2="${(x - 3.5).toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="0.7" />` +
      `<line x1="${x.toFixed(1)}" y1="${top}" x2="${x.toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="2.2" />`
    );
  }
  if (kind === 'double') {
    return (
      `<line x1="${(x - 3).toFixed(1)}" y1="${top}" x2="${(x - 3).toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="0.7" />` +
      `<line x1="${x.toFixed(1)}" y1="${top}" x2="${x.toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="0.7" />`
    );
  }
  if (kind === 'repeatEnd') {
    const mid = (top + bottom) / 2;
    return (
      `<circle cx="${(x - 7).toFixed(1)}" cy="${(mid - 3).toFixed(1)}" r="1.1" fill="#111" />` +
      `<circle cx="${(x - 7).toFixed(1)}" cy="${(mid + 3).toFixed(1)}" r="1.1" fill="#111" />` +
      `<line x1="${(x - 3.5).toFixed(1)}" y1="${top}" x2="${(x - 3.5).toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="0.7" />` +
      `<line x1="${x.toFixed(1)}" y1="${top}" x2="${x.toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="2.2" />`
    );
  }
  return `<line x1="${x.toFixed(1)}" y1="${top}" x2="${x.toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="0.7" />`;
}

function renderZeroSvg(centerX: number, baselineY: number, fontSize: number): string {
  return `<text x="${centerX.toFixed(1)}" y="${baselineY.toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#111">0</text>`;
}

export function renderPartPagesSvg(project: JianpuProject, partIndex = 0): string[] {
  const part = project.parts[partIndex];
  if (!part) return [];

  const pageWidth = 595;
  const pageHeight = 842;
  const marginLeft = 42;
  const marginRight = 42;
  const fontSize = project.styles.noteSize ?? 12.5;
  const staffStartX = marginLeft + 18;
  const usableWidth = pageWidth - marginRight - staffStartX;

  const slots = buildVisibleSlots(project.global.measures, part);
  const allLines = buildLines(slots, usableWidth, fontSize);

  const pagesLines: LineLayout[][] = [];
  let curPage: LineLayout[] = [];
  let cursorY = 112;
  for (const line of allLines) {
    if (curPage.length > 0 && cursorY + line.lineHeight > pageHeight - 46) {
      pagesLines.push(curPage);
      curPage = [];
      cursorY = 92;
    }
    curPage.push(line);
    cursorY += line.lineHeight;
  }
  if (curPage.length > 0 || pagesLines.length === 0) pagesLines.push(curPage);

  const totalPages = pagesLines.length;
  let runningKey: number | null = null;
  let runningTime: string | null = null;

  return pagesLines.map((lines, pageIdx) => {
    const els: string[] = [];
    const pageNo = pageIdx + 1;
    const titleText = formatSpacedTitle(project.meta.title);
    const partLabel = `${part.name}簡譜`;

    if (pageNo === 1) {
      els.push(
        `<text x="${marginLeft}" y="58" font-family="'Microsoft JhengHei', 'Noto Sans TC', sans-serif" font-size="11" font-weight="700" fill="#111">${escapeXml(partLabel)}</text>`,
      );
      els.push(
        `<text x="${pageWidth / 2}" y="58" text-anchor="middle" font-family="'DFKai-SB', 'KaiTi', serif" font-size="22" font-weight="700" fill="#111">${escapeXml(titleText)}</text>`,
      );
      if (project.meta.composer) {
        els.push(
          `<text x="${pageWidth - marginRight}" y="58" text-anchor="end" font-family="'Microsoft JhengHei', 'Noto Sans TC', sans-serif" font-size="10" fill="#111">${escapeXml(project.meta.composer)}</text>`,
        );
      }
      els.push(`<line x1="${marginLeft}" y1="68" x2="${pageWidth - marginRight}" y2="68" stroke="#666" stroke-width="0.7" />`);
    } else {
      els.push(
        `<text x="${marginLeft}" y="50" font-family="'DFKai-SB', 'KaiTi', serif" font-size="12" fill="#222">${escapeXml(titleText)}  <tspan font-family="'Microsoft JhengHei', sans-serif" font-size="9.5" fill="#555">${escapeXml(partLabel)}</tspan></text>`,
      );
      els.push(`<line x1="${marginLeft}" y1="58" x2="${pageWidth - marginRight}" y2="58" stroke="#666" stroke-width="0.7" />`);
    }

    const firstSlot = lines[0]?.slots[0];
    const lastLine = lines[lines.length - 1];
    const lastSlot = lastLine?.slots[lastLine.slots.length - 1];
    if (firstSlot && lastSlot) {
      const restSpan =
        lastSlot.partMeasure.multiRest && lastSlot.partMeasure.multiRest > 1
          ? lastSlot.partMeasure.multiRest - 1
          : 0;
      const lastEndNo = lastSlot.globalMeasure.no + restSpan;
      const curKey = firstSlot.globalMeasure.key;
      const curTs = `${firstSlot.globalMeasure.time[0]}/${firstSlot.globalMeasure.time[1]}`;
      const bpmText = firstSlot.globalMeasure.tempo ? `　♩ = ${firstSlot.globalMeasure.tempo.bpm}` : '';
      const infoY = pageNo === 1 ? 88 : 76;
      els.push(
        `<text x="${marginLeft}" y="${infoY}" font-family="'Microsoft JhengHei', Arial, sans-serif" font-size="10" font-weight="700" fill="#111">1 = ${escapeXml(keySignatureLabel(curKey))}　${escapeXml(curTs)}${escapeXml(bpmText)}</text>`,
      );
      els.push(
        `<text x="${pageWidth - marginRight}" y="${infoY}" text-anchor="end" font-family="Arial, sans-serif" font-size="8.5" fill="#666">mm. ${firstSlot.globalMeasure.no} – ${lastEndNo}</text>`,
      );
    }

    let lineY = pageNo === 1 ? 114 : 98;
    for (const line of lines) {
      const baselineY = lineY + 18 + (line.maxChord - 1) * (fontSize * 1.08 + 4);
      const totalWeight = line.slots.reduce((acc, slot) => acc + slot.weight, 0);
      const unit = usableWidth / Math.max(totalWeight, 1);

      if (line.slots[0]) {
        els.push(
          `<text x="${marginLeft}" y="${baselineY.toFixed(1)}" font-family="Arial, sans-serif" font-size="7.5" fill="#666">${line.slots[0].globalMeasure.no}</text>`,
        );
      }
      els.push(
        `<line x1="${(staffStartX - 4).toFixed(1)}" y1="${(baselineY - fontSize - 2).toFixed(1)}" x2="${(staffStartX - 4).toFixed(1)}" y2="${(baselineY + 8).toFixed(1)}" stroke="#111" stroke-width="0.7" />`,
      );

      let cursorX = staffStartX;
      for (const slot of line.slots) {
        const measureX0 = cursorX;
        const measureWidth = slot.weight * unit;
        const tsLabel = `${slot.globalMeasure.time[0]}/${slot.globalMeasure.time[1]}`;
        if (runningKey !== null && slot.globalMeasure.key !== runningKey) {
          els.push(
            `<text x="${(measureX0 + 2).toFixed(1)}" y="${(baselineY - fontSize - 6).toFixed(1)}" font-family="Arial, sans-serif" font-size="8.5" font-weight="700" fill="#111">1=${escapeXml(keySignatureLabel(slot.globalMeasure.key))}</text>`,
          );
        }
        runningKey = slot.globalMeasure.key;
        if (runningTime !== null && tsLabel !== runningTime) {
          els.push(
            `<text x="${(measureX0 + 2).toFixed(1)}" y="${(baselineY - 4).toFixed(1)}" font-family="Arial, sans-serif" font-size="7" font-weight="700" fill="#333">${escapeXml(tsLabel)}</text>`,
          );
        }
        runningTime = tsLabel;

        let tokenX = measureX0 + 4 * unit;
        const prevAccByPitch = new Map<string, number>();
        const keyScaleAlter = keyAlter(slot.globalMeasure.key);
        const [tsBeats, tsBeatType] = slot.globalMeasure.time;
        const ticksPerBeat = tsBeatType === 8 && tsBeats % 3 === 0 ? 288 : 192;
        let onsetTicks = 0;
        let tupletOrdinal = 0;
        const placedForUnderlines: PlacedUnderlineItem[] = [];

        for (const token of slot.tokens) {
          const tokenWidth = token.weight * unit;
          const centerX = tokenX + tokenWidth / 2;
          if (token.kind === 'multi') {
            const barLeftX = tokenX + 4;
            const barRightX = tokenX + tokenWidth - 4;
            els.push(
              `<rect x="${barLeftX.toFixed(1)}" y="${(baselineY - 6).toFixed(1)}" width="${Math.max(4, barRightX - barLeftX).toFixed(1)}" height="4" fill="#111" />`,
            );
            els.push(
              `<line x1="${barLeftX.toFixed(1)}" y1="${(baselineY - 9).toFixed(1)}" x2="${barLeftX.toFixed(1)}" y2="${(baselineY + 1).toFixed(1)}" stroke="#111" stroke-width="0.9" />`,
            );
            els.push(
              `<line x1="${barRightX.toFixed(1)}" y1="${(baselineY - 9).toFixed(1)}" x2="${barRightX.toFixed(1)}" y2="${(baselineY + 1).toFixed(1)}" stroke="#111" stroke-width="0.9" />`,
            );
            els.push(
              `<text x="${centerX.toFixed(1)}" y="${(baselineY - 10).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="10" font-weight="700" fill="#111">${token.multiRest}</text>`,
            );
          } else if (token.kind === 'rest0') {
            els.push(renderZeroSvg(centerX, baselineY, fontSize));
          } else if (token.kind === 'dash') {
            const dashY = baselineY - fontSize * 0.35;
            els.push(
              `<line x1="${(centerX - 3.5).toFixed(1)}" y1="${dashY.toFixed(1)}" x2="${(centerX + 3.5).toFixed(1)}" y2="${dashY.toFixed(1)}" stroke="#111" stroke-width="1.2" />`,
            );
          } else if (token.event) {
            const ev = token.event;
            const underlineLevels = UNDERLINE_MAP[ev.duration];
            const beatIndex = Math.floor(onsetTicks / ticksPerBeat);
            let tupletKey: string | null = null;
            if (ev.tuplet) {
              tupletKey = ev.tuplet.id || `auto-${Math.floor(tupletOrdinal / ev.tuplet.actual)}`;
              tupletOrdinal += 1;
            }
            placedForUnderlines.push({
              centerX,
              underlineLevels,
              beatIndex,
              isTuplet: Boolean(ev.tuplet),
              tupletKey,
            });
            onsetTicks += eventDurationTicks(ev);

            if (ev.type === 'rest') {
              els.push(renderZeroSvg(centerX, baselineY, fontSize));
            } else {
              let bottomLowDots = 0;
              let curNoteY = baselineY;
              let prevHighDots = 0;

              ev.pitches.forEach((pitch, idx) => {
                const digit = pitchToJianpu(pitch, slot.globalMeasure.key, part.octaveBase, part.octaveShift);
                const letterIdx = LETTERS.indexOf(pitch.step);
                const pitchKey = `${pitch.step}${pitch.octave}`;
                const prevAlter = prevAccByPitch.get(pitchKey);
                let accidentalText = digit.accidental;
                if (
                  accidentalText === '' &&
                  prevAlter !== undefined &&
                  prevAlter !== pitch.alter &&
                  pitch.alter === (keyScaleAlter[letterIdx] ?? 0)
                ) {
                  accidentalText = '♮';
                }
                prevAccByPitch.set(pitchKey, pitch.alter);

                if (idx > 0) {
                  const extraGap = prevHighDots > 0 ? prevHighDots * 3.0 + 1.5 : 0;
                  curNoteY -= fontSize * 1.08 + extraGap;
                }

                els.push(
                  `<text x="${centerX.toFixed(1)}" y="${curNoteY.toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#111">${digit.degree}</text>`,
                );
                if (accidentalText) {
                  els.push(
                    `<text x="${(centerX - fontSize * 0.45).toFixed(1)}" y="${(curNoteY - fontSize * 0.45).toFixed(1)}" text-anchor="end" font-family="Arial, sans-serif" font-size="8" font-weight="700" fill="#111">${accidentalText}</text>`,
                  );
                }
                const highDots = Math.max(0, digit.octave);
                for (let d = 0; d < highDots; d += 1) {
                  els.push(
                    `<circle cx="${centerX.toFixed(1)}" cy="${(curNoteY - fontSize * 0.88 - d * 2.8).toFixed(1)}" r="1" fill="#111" />`,
                  );
                }
                prevHighDots = highDots;
                if (digit.octave < 0 && idx === 0) bottomLowDots = -digit.octave;
              });
              for (let d = 0; d < bottomLowDots; d += 1) {
                const dotY = baselineY + 2.5 + underlineLevels * 2.6 + d * 2.8;
                els.push(`<circle cx="${centerX.toFixed(1)}" cy="${dotY.toFixed(1)}" r="1" fill="#111" />`);
              }
            }
            if (ev.dots > 0 && ev.duration !== '1' && ev.duration !== '2') {
              els.push(
                `<circle cx="${(centerX + fontSize * 0.45).toFixed(1)}" cy="${(baselineY - fontSize * 0.32).toFixed(1)}" r="1.1" fill="#111" />`,
              );
            }
          }
          tokenX += tokenWidth;
        }

        // 依拍／三連音群組分層相連減時線
        const halfDigit = fontSize * 0.32;
        const maxUnderlineLevels = Math.max(0, ...placedForUnderlines.map((p) => p.underlineLevels));
        for (let lv = 0; lv < maxUnderlineLevels; lv += 1) {
          const uy = baselineY + 2.5 + lv * 2.6;
          let idx = 0;
          while (idx < placedForUnderlines.length) {
            const start = placedForUnderlines[idx]!;
            if (start.underlineLevels <= lv) {
              idx += 1;
              continue;
            }
            let endIdx = idx;
            while (endIdx + 1 < placedForUnderlines.length) {
              const curItem = placedForUnderlines[endIdx]!;
              const nextItem = placedForUnderlines[endIdx + 1]!;
              if (nextItem.underlineLevels <= lv || !sameUnderlineGroup(curItem, nextItem)) {
                break;
              }
              endIdx += 1;
            }
            const end = placedForUnderlines[endIdx]!;
            els.push(
              `<line x1="${(start.centerX - halfDigit).toFixed(1)}" y1="${uy.toFixed(1)}" x2="${(end.centerX + halfDigit).toFixed(1)}" y2="${uy.toFixed(1)}" stroke="#111" stroke-width="0.9" />`,
            );
            idx = endIdx + 1;
          }
        }

        els.push(renderBarline(measureX0 + measureWidth, baselineY - fontSize - 2, baselineY + 8, slot.globalMeasure.barRight));
        cursorX += measureWidth;
      }

      lineY += line.lineHeight;
    }

    els.push(
      `<text x="${marginLeft}" y="${pageHeight - 24}" font-family="'Microsoft JhengHei', Arial, sans-serif" font-size="8" fill="#666">不加點的 1 = ${escapeXml(part.octaveBase)}</text>`,
    );
    els.push(
      `<text x="${pageWidth - marginRight}" y="${pageHeight - 24}" text-anchor="end" font-family="Arial, sans-serif" font-size="8" fill="#666">${pageNo} / ${totalPages}</text>`,
    );

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pageWidth} ${pageHeight}" width="${pageWidth}" height="${pageHeight}" style="background:#fff">${els.join('')}</svg>`;
  });
}
