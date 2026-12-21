import {
  DEFAULT_NOTE_SIZE,
  resolveLayout,
  resolveStyles,
  sanitizeColor,
  type ResolvedLayout,
  type ResolvedStyles,
} from './styles';
import {
  keyAlter,
  keySignatureLabel,
  pitchToJianpu,
  resolveJianpuKey,
} from './theory';
import type {
  BarLineLeft,
  BarLineRight,
  DurationValue,
  ElementStyle,
  GlobalMeasure,
  JianpuProject,
  NoteEvent,
  Part,
  PartMeasure,
} from './types';

function svgColor(color: string): string {
  const safe = sanitizeColor(color);
  return escapeXml(safe.toLowerCase() === '#111111' ? '#111' : safe);
}

function styleAttrs(style: ElementStyle, overrideSize?: number | null): string {
  const size =
    typeof overrideSize === 'number' && Number.isFinite(overrideSize) && overrideSize > 0
      ? Math.max(4, Math.min(72, overrideSize))
      : style.size;
  const weightAttr = style.bold ? ' font-weight="700"' : '';
  const italicAttr = style.italic ? ' font-style="italic"' : '';
  return `font-family="${escapeXml(style.font)}" font-size="${size}"${italicAttr}${weightAttr} fill="${svgColor(style.color)}"`;
}

function stylesLineAdvance(sz: number): number {
  return Math.max(10, sz + 3);
}

export {
  getSortedJianpuKeySegments,
  keyAlter,
  keySignatureLabel,
  pitchToJianpu,
  removePartJianpuKeySegment,
  resolveJianpuKey,
  setPartJianpuKeySegment,
} from './theory';
export type { JianpuDigit } from './theory';

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;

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

export function measureBeats(events: NoteEvent[]): number {
  return events.reduce((acc, ev) => acc + eventDurationTicks(ev), 0) / 192;
}

function eventDurationTicks(ev: NoteEvent): number {
  if (ev.grace) return 0;
  let ticks = DURATION_TICKS[ev.duration] ?? 192;
  if (ev.dots > 0) ticks = Math.round(ticks * 1.5);
  if (ev.tuplet) ticks = Math.round((ticks * ev.tuplet.normal) / ev.tuplet.actual);
  return ticks;
}

interface Token {
  kind: 'note' | 'dash' | 'rest0' | 'multi' | 'grace';
  weight: number;
  event?: NoteEvent;
  eventIndex?: number;
  multiRest?: number;
}

function buildTokensForEvents(events: NoteEvent[]): Token[] {
  const tokens: Token[] = [];
  events.forEach((ev, eventIndex) => {
    if (ev.grace) {
      tokens.push({ kind: 'grace', weight: 7.5, event: ev, eventIndex });
      return;
    }
    if (ev.type === 'rest' && (ev.duration === '1' || ev.duration === '2')) {
      const baseBeats = ev.duration === '1' ? 4 : 2;
      const zeroCount = ev.dots > 0 ? Math.round(baseBeats * 1.5) : baseBeats;
      for (let i = 0; i < zeroCount; i += 1) {
        tokens.push({ kind: 'rest0', weight: 15, event: ev, eventIndex });
      }
      return;
    }
    const underlineLevels = UNDERLINE_MAP[ev.duration];
    const baseWeight =
      underlineLevels === 0 ? (ev.dots > 0 ? 19 : 15) : underlineLevels === 1 ? 11.5 : underlineLevels === 2 ? 9.8 : 8.6;
    tokens.push({
      kind: 'note',
      weight: baseWeight + (underlineLevels > 0 && ev.dots > 0 ? 3.5 : 0),
      event: ev,
      eventIndex,
    });
    const dashes = dashCount(ev.duration, ev.dots);
    for (let i = 0; i < dashes; i += 1) {
      tokens.push({ kind: 'dash', weight: 14, event: ev, eventIndex });
    }
  });
  return tokens.length > 0 ? tokens : [{ kind: 'rest0', weight: 16 }];
}

interface MeasureSlot {
  globalMeasure: GlobalMeasure;
  partMeasure: PartMeasure;
  voiceTokens: Token[][];
  weight: number;
  inlineKeyLabel: string | null;
  inlineTimeChange: boolean;
  midLineRepeatStart: boolean;
}

interface LineLayout {
  slots: MeasureSlot[];
  maxChord: number;
  maxVoices: number;
  topSpace: number;
  bottomSpace: number;
  lineHeight: number;
}

interface PlacedNoteMeta {
  centerX: number;
  underlineLevels: number;
  beatIndex: number;
  isTuplet: boolean;
  tupletKey: string | null;
}

interface SlurAnchor {
  pageIdx: number;
  lineIdx: number;
  x: number;
  y: number;
}

function sameUnderlineGroup(a: PlacedNoteMeta, b: PlacedNoteMeta): boolean {
  if (a.isTuplet || b.isTuplet) {
    return a.tupletKey !== null && a.tupletKey === b.tupletKey;
  }
  return a.beatIndex === b.beatIndex;
}

function buildVisibleSlots(globalMeasures: GlobalMeasure[], part: Part): MeasureSlot[] {
  const byNo = new Map<number, PartMeasure>();
  for (const m of part.measures) byNo.set(m.no, m);

  const slots: MeasureSlot[] = [];
  let prevKey: number | null = null;
  let prevTs: string | null = null;
  for (let i = 0; i < globalMeasures.length; ) {
    const globalMeasure = globalMeasures[i]!;
    const partMeasure = byNo.get(globalMeasure.no) ?? {
      no: globalMeasure.no,
      multiRest: null,
      voices: [{ events: [] }],
      dynamics: [],
      texts: [],
    };
    const effectiveKey = resolveJianpuKey(part, globalMeasure.no, globalMeasure.key);
    const tsLabel = `${globalMeasure.time[0]}/${globalMeasure.time[1]}`;
    const inlineKeyLabel = prevKey !== null && effectiveKey !== prevKey ? `‖ 1 = ${keySignatureLabel(effectiveKey)}` : null;
    const inlineTimeChange = prevTs !== null && tsLabel !== prevTs;
    prevKey = effectiveKey;
    prevTs = tsLabel;

    const voiceTokens =
      partMeasure.multiRest && partMeasure.multiRest > 1
        ? [[{ kind: 'multi' as const, weight: 64, multiRest: partMeasure.multiRest }]]
        : (partMeasure.voices.length > 0 ? partMeasure.voices : [{ events: [] }]).map((v) =>
            buildTokensForEvents(v.events),
          );
    const tokenTotalWeight = Math.max(
      ...voiceTokens.map((vt) => vt.reduce((acc, token) => acc + token.weight, 0)),
    );
    const extraWeight = (inlineKeyLabel ? 36 : 0) + (inlineTimeChange ? 12 : 0) + (globalMeasure.barLeft === 'repeatStart' ? 8 : 0);
    const weight = 8 + extraWeight + tokenTotalWeight;
    slots.push({
      globalMeasure,
      partMeasure,
      voiceTokens,
      weight,
      inlineKeyLabel,
      inlineTimeChange,
      midLineRepeatStart: false,
    });
    i += partMeasure.multiRest && partMeasure.multiRest > 1 ? partMeasure.multiRest : 1;
  }
  return slots;
}

function buildLines(
  slots: MeasureSlot[],
  usableWidth: number,
  styles: ResolvedStyles,
  layout: ResolvedLayout,
): LineLayout[] {
  const fontSize = styles.note.size;
  const noteScale = fontSize / DEFAULT_NOTE_SIZE;
  const lyricSize = styles.lyric.size;
  const rawLines: MeasureSlot[][] = [];
  let cur: MeasureSlot[] = [];
  let curWeight = 0;
  const maxLineWeight = usableWidth * 1.15;

  for (const slot of slots) {
    const scaledWeight = slot.weight * noteScale;
    let shouldBreak = false;
    if (cur.length > 0) {
      if (slot.partMeasure.pageBreak) {
        shouldBreak = true;
      } else if (layout.lineBreakMode === 'fixed') {
        shouldBreak =
          cur.length >= layout.barsPerLine || slot.partMeasure.manualBreak === true;
      } else if (layout.lineBreakMode === 'auto') {
        shouldBreak =
          slot.partMeasure.manualBreak === true || curWeight + scaledWeight > maxLineWeight;
      } else {
        const manual = slot.partMeasure.manualBreak;
        const sourceBreak = manual === true || (manual !== false && slot.partMeasure.sysBreak === true);
        shouldBreak = sourceBreak || curWeight + scaledWeight > maxLineWeight;
      }
    }
    if (shouldBreak) {
      rawLines.push(cur);
      cur = [];
      curWeight = 0;
    }
    slot.midLineRepeatStart = cur.length > 0 && slot.globalMeasure.barLeft === 'repeatStart';
    cur.push(slot);
    curWeight += scaledWeight;
  }
  if (cur.length > 0) rawLines.push(cur);

  const chordSize = styles.chord.size;
  const voiceGap = Math.max(fontSize * 2.55, chordSize * 2.2);

  return rawLines.map((lineSlots) => {
    const allEvents = lineSlots.flatMap((s) => s.partMeasure.voices.flatMap((v) => v.events));
    const maxChord = Math.max(1, ...allEvents.map((e) => Math.max(1, e.pitches.length)));
    const maxVoices = Math.max(1, ...lineSlots.map((s) => s.voiceTokens.length));
    const hasSectionOrVolta = lineSlots.some((s) => s.globalMeasure.section || s.globalMeasure.volta);
    const hasTuplet = allEvents.some((e) => Boolean(e.tuplet));
    const hasOrnamentOrGrace = allEvents.some(
      (e) =>
        e.grace ||
        e.tremolo > 0 ||
        Boolean(e.ornaments?.length) ||
        e.articulations.some((a) => a === 'trill' || a === 'mordent' || a === 'turn'),
    );
    const maxDynamicsSize = lineSlots.reduce(
      (acc, s) =>
        s.partMeasure.dynamics.reduce(
          (m, d) => Math.max(m, d.size ?? styles.dynamics.size),
          s.partMeasure.dynamics.length > 0 ? Math.max(acc, styles.dynamics.size) : acc,
        ),
      0,
    );
    const maxExprSize = lineSlots.reduce(
      (acc, s) =>
        s.partMeasure.texts.reduce(
          (m, t) => Math.max(m, t.size ?? styles.expression.size),
          s.partMeasure.texts.length > 0 ? Math.max(acc, styles.expression.size) : acc,
        ),
      0,
    );
    const maxVerses = Math.max(0, ...allEvents.flatMap((e) => e.lyrics.map((ly) => ly.verse)));

    const topSpace =
      20 * noteScale +
      (maxChord - 1) * (chordSize * 1.08 + 4) +
      (hasSectionOrVolta ? Math.max(16, styles.section.size + 6) : 4) +
      (hasOrnamentOrGrace ? 10 : 0);
    const bottomSpace =
      22 +
      (maxVoices - 1) * voiceGap +
      (hasTuplet ? 12 : 0) +
      (maxDynamicsSize > 0 ? maxDynamicsSize + 3.5 : 0) +
      (maxExprSize > 0 ? maxExprSize + 4 : 0) +
      maxVerses * (lyricSize + layout.lyricSpacing);
    const lineHeight = Math.max(topSpace + fontSize + 8, topSpace + fontSize + bottomSpace + layout.lineGap);
    return { slots: lineSlots, maxChord, maxVoices, topSpace, bottomSpace, lineHeight };
  });
}

function renderLeftBarline(x: number, top: number, bottom: number, kind: BarLineLeft): string {
  if (kind === 'repeatStart') {
    const mid = (top + bottom) / 2;
    return (
      `<line x1="${(x - 1.5).toFixed(1)}" y1="${top}" x2="${(x - 1.5).toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="2.2" />` +
      `<line x1="${(x + 2).toFixed(1)}" y1="${top}" x2="${(x + 2).toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="0.7" />` +
      `<circle cx="${(x + 5.5).toFixed(1)}" cy="${(mid - 3).toFixed(1)}" r="1.1" fill="#111" />` +
      `<circle cx="${(x + 5.5).toFixed(1)}" cy="${(mid + 3).toFixed(1)}" r="1.1" fill="#111" />`
    );
  }
  return `<line x1="${x.toFixed(1)}" y1="${top}" x2="${x.toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="0.7" />`;
}

function renderRightBarline(x: number, top: number, bottom: number, kind: BarLineRight): string {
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

function renderArticulationsAndTremolo(
  centerX: number,
  startTopY: number,
  ev: NoteEvent,
  artStyle: ElementStyle,
): { svg: string; topY: number } {
  const parts: string[] = [];
  let topY = startTopY;
  const sc = Math.max(0.5, artStyle.size / DEFAULT_NOTE_SIZE);
  const stroke = svgColor(artStyle.color);
  const artFont = escapeXml(artStyle.font);
  const artItalic = artStyle.italic ? ' font-style="italic"' : '';
  const artBold = artStyle.bold ? ' font-weight="700"' : '';

  const strokeWidth09 = Number((0.9 * sc).toFixed(2));
  const strokeWidth10 = Number((1.0 * sc).toFixed(2));
  const strokeWidth08 = Number((0.8 * sc).toFixed(2));

  if (ev.tremolo > 0) {
    const strokesCount = Math.min(4, Math.max(1, ev.tremolo));
    for (let j = 0; j < strokesCount; j += 1) {
      const y0 = topY - (4 + j * 2.4) * sc;
      parts.push(
        `<line x1="${(centerX - 3 * sc).toFixed(1)}" y1="${y0.toFixed(1)}" x2="${(centerX + 3 * sc).toFixed(1)}" y2="${(y0 - 2 * sc).toFixed(1)}" stroke="${stroke}" stroke-width="${strokeWidth09}" />`,
      );
    }
    topY -= (4 + strokesCount * 2.4) * sc;
  }

  const arts = ev.articulations;
  const orns = ev.ornaments ?? [];
  if (arts.includes('staccato')) {
    const p1 = `${(centerX - 1.8 * sc).toFixed(1)},${(topY - 5.5 * sc).toFixed(1)}`;
    const p2 = `${(centerX + 1.8 * sc).toFixed(1)},${(topY - 5.5 * sc).toFixed(1)}`;
    const p3 = `${centerX.toFixed(1)},${(topY - 1.5 * sc).toFixed(1)}`;
    parts.push(`<polygon points="${p1} ${p2} ${p3}" fill="${stroke}" />`);
    topY -= 7 * sc;
  }

  const hasAccent = arts.includes('accent');
  const hasTenuto = arts.includes('tenuto');
  if (hasAccent && hasTenuto) {
    parts.push(
      `<text x="${centerX.toFixed(1)}" y="${(topY - 1.5 * sc).toFixed(1)}" text-anchor="middle" font-family="${artFont}" font-size="${(9 * sc).toFixed(1)}"${artItalic}${artBold || ' font-weight="700"'} fill="${stroke}">&gt;</text>`,
    );
    parts.push(
      `<line x1="${(centerX - 3.2 * sc).toFixed(1)}" y1="${(topY - 8.5 * sc).toFixed(1)}" x2="${(centerX + 3.2 * sc).toFixed(1)}" y2="${(topY - 8.5 * sc).toFixed(1)}" stroke="${stroke}" stroke-width="${strokeWidth10}" />`,
    );
    topY -= 10.5 * sc;
  } else if (hasTenuto) {
    parts.push(
      `<line x1="${(centerX - 3.2 * sc).toFixed(1)}" y1="${(topY - 2.5 * sc).toFixed(1)}" x2="${(centerX + 3.2 * sc).toFixed(1)}" y2="${(topY - 2.5 * sc).toFixed(1)}" stroke="${stroke}" stroke-width="${strokeWidth10}" />`,
    );
    topY -= 5 * sc;
  } else if (hasAccent) {
    parts.push(
      `<text x="${centerX.toFixed(1)}" y="${(topY - 1.5 * sc).toFixed(1)}" text-anchor="middle" font-family="${artFont}" font-size="${(9 * sc).toFixed(1)}"${artItalic}${artBold || ' font-weight="700"'} fill="${stroke}">&gt;</text>`,
    );
    topY -= 7.5 * sc;
  }

  if (arts.includes('fermata')) {
    parts.push(
      `<path d="M ${(centerX - 5 * sc).toFixed(1)} ${(topY - 2.5 * sc).toFixed(1)} Q ${centerX.toFixed(1)} ${(topY - 10 * sc).toFixed(1)} ${(centerX + 5 * sc).toFixed(1)} ${(topY - 2.5 * sc).toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth09}" />`,
    );
    parts.push(
      `<circle cx="${centerX.toFixed(1)}" cy="${(topY - 3.5 * sc).toFixed(1)}" r="${strokeWidth09}" fill="${stroke}" />`,
    );
    topY -= 10 * sc;
  }

  if (orns.includes('trill') || arts.includes('trill')) {
    parts.push(
      `<text x="${centerX.toFixed(1)}" y="${(topY - 2 * sc).toFixed(1)}" text-anchor="middle" font-family="${artFont}" font-size="${(10 * sc).toFixed(1)}" font-style="italic"${artBold || ' font-weight="700"'} fill="${stroke}">tr</text>`,
    );
    topY -= 10 * sc;
  }
  if (orns.includes('mordent') || arts.includes('mordent')) {
    parts.push(
      `<path d="M ${(centerX - 4 * sc).toFixed(1)} ${(topY - 4 * sc).toFixed(1)} l ${(2 * sc).toFixed(1)} ${(-2 * sc).toFixed(1)} l ${(2 * sc).toFixed(1)} ${(2 * sc).toFixed(1)} l ${(2 * sc).toFixed(1)} ${(-2 * sc).toFixed(1)} l ${(2 * sc).toFixed(1)} ${(2 * sc).toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth08}" />`,
    );
    topY -= 8 * sc;
  }
  if (orns.includes('turn') || arts.includes('turn')) {
    parts.push(
      `<text x="${centerX.toFixed(1)}" y="${(topY - 2 * sc).toFixed(1)}" text-anchor="middle" font-family="${artFont}" font-size="${(9.5 * sc).toFixed(1)}" font-style="italic"${artBold} fill="${stroke}">~</text>`,
    );
    topY -= 8 * sc;
  }

  return { svg: parts.join(''), topY };
}

function renderGraceTokenSvg(
  centerX: number,
  baselineY: number,
  fontSize: number,
  ev: NoteEvent,
  effectiveKey: number,
  part: Part,
  targetMainX: number,
): string {
  const graceSize = Number((fontSize * 0.68).toFixed(1));
  const graceY = baselineY - fontSize * 0.48;
  const parts: string[] = [];
  if (ev.type === 'rest' || ev.pitches.length === 0) {
    parts.push(
      `<text x="${centerX.toFixed(1)}" y="${graceY.toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${graceSize}" font-weight="700" fill="#111">0</text>`,
    );
  } else {
    const pitch = ev.pitches[0]!;
    const digit = pitchToJianpu(pitch, effectiveKey, part.octaveBase, part.octaveShift);
    parts.push(
      `<text x="${centerX.toFixed(1)}" y="${graceY.toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${graceSize}" font-weight="700" fill="#111">${digit.degree}</text>`,
    );
    if (digit.accidental) {
      parts.push(
        `<text x="${(centerX - graceSize * 0.42).toFixed(1)}" y="${(graceY - graceSize * 0.42).toFixed(1)}" text-anchor="end" font-family="Arial, sans-serif" font-size="6.5" font-weight="700" fill="#111">${digit.accidental}</text>`,
      );
    }
    const highDots = Math.max(0, digit.octave);
    for (let d = 0; d < highDots; d += 1) {
      parts.push(
        `<circle cx="${centerX.toFixed(1)}" cy="${(graceY - graceSize * 0.85 - d * 2.2).toFixed(1)}" r="0.8" fill="#111" />`,
      );
    }
    const lowDots = Math.max(0, -digit.octave);
    for (let d = 0; d < lowDots; d += 1) {
      parts.push(
        `<circle cx="${centerX.toFixed(1)}" cy="${(graceY + 4.5 + d * 2.2).toFixed(1)}" r="0.8" fill="#111" />`,
      );
    }
  }
  const halfW = graceSize * 0.42;
  for (let lv = 0; lv < 2; lv += 1) {
    const ly = graceY + 1.8 + lv * 2.0;
    parts.push(
      `<line x1="${(centerX - halfW).toFixed(1)}" y1="${ly.toFixed(1)}" x2="${(centerX + halfW).toFixed(1)}" y2="${(ly - 1.2).toFixed(1)}" stroke="#111" stroke-width="0.7" />`,
    );
  }
  const startX = centerX + 1.5;
  const endX = Math.max(startX + 4, targetMainX - 1.5);
  const midX = (startX + endX) / 2;
  parts.push(
    `<path d="M ${startX.toFixed(1)} ${(graceY - graceSize * 0.9).toFixed(1)} Q ${midX.toFixed(1)} ${(graceY - graceSize * 1.35).toFixed(1)} ${endX.toFixed(1)} ${(baselineY - fontSize * 0.85).toFixed(1)}" fill="none" stroke="#111" stroke-width="0.65" />`,
  );
  return parts.join('');
}

function renderBezierSlur(x0: number, y0: number, x1: number, y1: number): string {
  const ay = Math.min(y0, y1) - 2;
  const mx = (x0 + x1) / 2;
  const cy = ay - Math.min(12, Math.max(6, (x1 - x0) * 0.14));
  return `<path d="M ${x0.toFixed(1)} ${ay.toFixed(1)} Q ${mx.toFixed(1)} ${cy.toFixed(1)} ${x1.toFixed(1)} ${ay.toFixed(1)}" fill="none" stroke="#111" stroke-width="0.8" />`;
}

function formatFooterOctaveText(part: Part): string {
  const base = `不加點的 1 = ${part.octaveBase}`;
  const shift =
    part.octaveShift !== 0
      ? ` · 移八度顯示 ${part.octaveShift > 0 ? `+${part.octaveShift}` : part.octaveShift}`
      : '';
  const fixedSegs = part.jianpuKey
    .filter((s) => s.mode === 'fixed')
    .map((s) => `m.${s.from} 起固定 1=${keySignatureLabel(s.key ?? 0)}`);
  return fixedSegs.length > 0 ? `${base}${shift} · ${fixedSegs.join('、')}` : `${base}${shift}`;
}

export function renderPartPagesSvg(project: JianpuProject, partIndex = 0): string[] {
  const part = project.parts[partIndex];
  if (!part) return [];

  const st = resolveStyles(project.styles);
  const lyCfg = resolveLayout(project.layout);
  const pageWidth = 595;
  const pageHeight = 842;
  const marginLeft = lyCfg.margins.left;
  const marginRight = lyCfg.margins.right;
  const marginTop = lyCfg.margins.top;
  const marginBottom = lyCfg.margins.bottom;
  const fontSize = st.note.size;
  const noteScale = fontSize / DEFAULT_NOTE_SIZE;
  const chordSize = st.chord.size;
  const lyricSize = st.lyric.size;
  const noteColor = svgColor(st.note.color);
  const staffStartX = marginLeft + 18;
  const staffEndX = pageWidth - marginRight;
  const usableWidth = Math.max(80, staffEndX - staffStartX);

  const slots = buildVisibleSlots(project.global.measures, part);
  const allLines = buildLines(slots, usableWidth, st, lyCfg);

  const pageTopBodyY = (pgNo: number): number => {
    if (!lyCfg.showHeader) return marginTop + 12;
    return pgNo === 1 ? marginTop + 64 : marginTop + 48;
  };

  const pagesLines: LineLayout[][] = [];
  let curPage: LineLayout[] = [];
  let cursorY = pageTopBodyY(1);
  for (const line of allLines) {
    const firstSlotHasPageBreak = line.slots[0]?.partMeasure.pageBreak === true;
    const footerReserve = lyCfg.showFooter ? Math.max(24, marginBottom) : Math.max(12, marginBottom - 16);
    if (
      curPage.length > 0 &&
      (firstSlotHasPageBreak || cursorY + line.lineHeight > pageHeight - footerReserve)
    ) {
      pagesLines.push(curPage);
      curPage = [];
      cursorY = pageTopBodyY(pagesLines.length + 1);
    }
    curPage.push(line);
    cursorY += line.lineHeight;
  }
  if (curPage.length > 0 || pagesLines.length === 0) pagesLines.push(curPage);

  const totalPages = pagesLines.length;
  const pageElements: string[][] = pagesLines.map(() => []);
  const slurEndpoints = new Map<string, { start?: SlurAnchor; end?: SlurAnchor }>();
  let pendingTieId: string | null = null;
  let autoTieSeq = 0;

  pagesLines.forEach((lines, pageIdx) => {
    const els = pageElements[pageIdx]!;
    const pageNo = pageIdx + 1;
    const titleText = formatSpacedTitle(project.meta.title);
    const partLabel = `${part.name}簡譜`;

    if (lyCfg.showHeader) {
      if (pageNo === 1) {
        const hdrY = marginTop + 14;
        els.push(
          `<text x="${marginLeft}" y="${hdrY}" ${styleAttrs(st.partName)}>${escapeXml(partLabel)}</text>`,
        );
        els.push(
          `<text x="${pageWidth / 2}" y="${hdrY}" text-anchor="middle" ${styleAttrs(st.title)}>${escapeXml(titleText)}</text>`,
        );
        if (project.meta.composer) {
          els.push(
            `<text x="${pageWidth - marginRight}" y="${hdrY}" text-anchor="end" ${styleAttrs(st.composer)}>${escapeXml(project.meta.composer)}</text>`,
          );
        }
        els.push(
          `<line x1="${marginLeft}" y1="${hdrY + 10}" x2="${pageWidth - marginRight}" y2="${hdrY + 10}" stroke="#666" stroke-width="0.7" />`,
        );
      } else {
        const hdrY = marginTop + 6;
        const compactTitleBold = st.title.bold ? ' font-weight="700"' : '';
        const compactTitleItalic = st.title.italic ? ' font-style="italic"' : '';
        const compactPartBold = st.partName.bold ? ' font-weight="700"' : '';
        const compactPartItalic = st.partName.italic ? ' font-style="italic"' : '';
        els.push(
          `<text x="${marginLeft}" y="${hdrY}" font-family="${escapeXml(st.title.font)}" font-size="12"${compactTitleItalic}${compactTitleBold} fill="${svgColor(st.title.color)}">${escapeXml(titleText)}  <tspan font-family="${escapeXml(st.partName.font)}" font-size="9.5"${compactPartItalic}${compactPartBold} fill="${svgColor(st.partName.color)}">${escapeXml(partLabel)}</tspan></text>`,
        );
        els.push(
          `<line x1="${marginLeft}" y1="${hdrY + 8}" x2="${pageWidth - marginRight}" y2="${hdrY + 8}" stroke="#666" stroke-width="0.7" />`,
        );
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
        const curKey = resolveJianpuKey(part, firstSlot.globalMeasure.no, firstSlot.globalMeasure.key);
        const curTs = `${firstSlot.globalMeasure.time[0]}/${firstSlot.globalMeasure.time[1]}`;
        const bpmText = firstSlot.globalMeasure.tempo ? `　♩ = ${firstSlot.globalMeasure.tempo.bpm}` : '';
        const infoY = pageNo === 1 ? marginTop + 42 : marginTop + 30;
        els.push(
          `<text x="${marginLeft}" y="${infoY}" ${styleAttrs(st.info)}>1 = ${escapeXml(keySignatureLabel(curKey))}　${escapeXml(curTs)}${escapeXml(bpmText)}</text>`,
        );
        els.push(
          `<text x="${pageWidth - marginRight}" y="${infoY}" text-anchor="end" font-family="Arial, sans-serif" font-size="8.5" fill="#666">mm. ${firstSlot.globalMeasure.no} – ${lastEndNo}</text>`,
        );
      }
    }

    let lineY = pageTopBodyY(pageNo);
    const voiceGap = Math.max(fontSize * 2.55, chordSize * 2.2);
    const dotRadius = Number((1 * noteScale).toFixed(2));
    const augRadius = Number((1.1 * noteScale).toFixed(2));
    const underlineWidth = Number((0.9 * noteScale).toFixed(2));
    const dashLen = Number((3.5 * noteScale).toFixed(1));
    const dashStroke = Number((1.2 * noteScale).toFixed(2));
    lines.forEach((line, lineIdx) => {
      const baselineY = lineY + line.topSpace;
      const barTop = baselineY - fontSize - 2;
      const barBottom = baselineY + (line.maxVoices - 1) * voiceGap + 8 * noteScale;
      const totalWeight = line.slots.reduce((acc, slot) => acc + slot.weight, 0);
      const unit = usableWidth / Math.max(totalWeight, 1);

      if (line.slots[0]) {
        els.push(
          `<text x="${marginLeft}" y="${baselineY.toFixed(1)}" ${styleAttrs(st.measureNo)}>${line.slots[0].globalMeasure.no}</text>`,
        );
      }
      const firstBarLeft = line.slots[0]?.globalMeasure.barLeft ?? 'normal';
      els.push(renderLeftBarline(staffStartX - 4, barTop, barBottom, firstBarLeft));

      let cursorX = staffStartX;
      for (const slot of line.slots) {
        const measureNo = slot.globalMeasure.no;
        const measureX0 = cursorX;
        const measureWidth = slot.weight * unit;
        const effectiveKey = resolveJianpuKey(part, measureNo, slot.globalMeasure.key);
        const hitTop = Math.min(barTop, lineY);
        const hitHeight = Math.max(barBottom - hitTop, line.lineHeight);
        els.push(`<g class="measure-group" data-measure-no="${measureNo}">`);
        els.push(
          `<rect x="${measureX0.toFixed(1)}" y="${hitTop.toFixed(1)}" width="${measureWidth.toFixed(1)}" height="${hitHeight.toFixed(1)}" fill="transparent" />`,
        );

        if (slot.globalMeasure.section) {
          const sectionY = Math.min(
            baselineY - fontSize - 20 * noteScale,
            lineY + st.section.size + 2,
          );
          els.push(
            `<text x="${(measureX0 + 2).toFixed(1)}" y="${sectionY.toFixed(1)}" ${styleAttrs(st.section)}>${escapeXml(slot.globalMeasure.section)}</text>`,
          );
        }
        if (slot.globalMeasure.volta) {
          const vy = baselineY - fontSize - 14;
          els.push(
            `<path d="M ${(measureX0 + 1).toFixed(1)} ${(vy + 6).toFixed(1)} V ${vy.toFixed(1)} H ${(measureX0 + measureWidth - 3).toFixed(1)}" fill="none" stroke="#111" stroke-width="0.7" />`,
          );
          els.push(
            `<text x="${(measureX0 + 4).toFixed(1)}" y="${(vy + 8).toFixed(1)}" font-family="Arial, sans-serif" font-size="8" font-weight="700" fill="#111">${escapeXml(slot.globalMeasure.volta)}.</text>`,
          );
        }

        let tokenOffset = 4 * unit;
        if (slot.midLineRepeatStart) {
          els.push(renderLeftBarline(measureX0 + 1, barTop, barBottom, 'repeatStart'));
          tokenOffset += 8 * unit;
        }
        if (slot.inlineKeyLabel) {
          const kx = measureX0 + tokenOffset;
          els.push(
            `<text x="${kx.toFixed(1)}" y="${(baselineY - 1).toFixed(1)}" font-family="Arial, sans-serif" font-size="9.5" font-weight="700" fill="#111">${escapeXml(slot.inlineKeyLabel)}</text>`,
          );
          tokenOffset += 34 * unit;
        }
        if (slot.inlineTimeChange) {
          const tsX = measureX0 + tokenOffset;
          els.push(
            `<text x="${(tsX + 3.5).toFixed(1)}" y="${(baselineY - 5).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="7.5" font-weight="700" fill="#111">${slot.globalMeasure.time[0]}</text>`,
          );
          els.push(
            `<line x1="${tsX.toFixed(1)}" y1="${(baselineY - 3.5).toFixed(1)}" x2="${(tsX + 7).toFixed(1)}" y2="${(baselineY - 3.5).toFixed(1)}" stroke="#111" stroke-width="0.6" />`,
          );
          els.push(
            `<text x="${(tsX + 3.5).toFixed(1)}" y="${(baselineY + 4).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="7.5" font-weight="700" fill="#111">${slot.globalMeasure.time[1]}</text>`,
          );
          tokenOffset += 11 * unit;
        }

        const keyScaleAlter = keyAlter(effectiveKey);
        const [tsBeats, tsBeatType] = slot.globalMeasure.time;
        const ticksPerBeat = tsBeatType === 8 && tsBeats % 3 === 0 ? 288 : 192;
        const halfDigit = fontSize * 0.32;
        const availVoiceWidth = Math.max(12, measureWidth - tokenOffset - 4 * unit);
        const eventCenterXByIdx = new Map<number, number>();
        let maxSlotBottomY = baselineY + 8 * noteScale;

        slot.voiceTokens.forEach((voiceToks, voiceIdx) => {
          const rowBaselineY = baselineY + voiceIdx * voiceGap;
          const voiceWeight = voiceToks.reduce((acc, t) => acc + t.weight, 0);
          const voiceUnit =
            slot.voiceTokens.length > 1 ? availVoiceWidth / Math.max(voiceWeight, 1) : unit;
          let tokenX = measureX0 + tokenOffset;
          const prevAccByPitch = new Map<string, number>();
          let onsetTicks = 0;
          let tupletOrdinal = 0;
          const placedNotes: PlacedNoteMeta[] = [];
          let voiceBottomY = rowBaselineY + 8 * noteScale;

          const tokenCenters: number[] = [];
          let simX = tokenX;
          for (const tk of voiceToks) {
            const w = tk.weight * voiceUnit;
            tokenCenters.push(simX + w / 2);
            simX += w;
          }

          voiceToks.forEach((token, tkIdx) => {
            const tokenWidth = token.weight * voiceUnit;
            const centerX = tokenCenters[tkIdx]!;
            if (token.kind === 'multi') {
              const barLeftX = tokenX + 4;
              const barRightX = tokenX + tokenWidth - 4;
              els.push(
                `<rect x="${barLeftX.toFixed(1)}" y="${(rowBaselineY - 6).toFixed(1)}" width="${Math.max(4, barRightX - barLeftX).toFixed(1)}" height="4" fill="${noteColor}" />`,
              );
              els.push(
                `<line x1="${barLeftX.toFixed(1)}" y1="${(rowBaselineY - 9).toFixed(1)}" x2="${barLeftX.toFixed(1)}" y2="${(rowBaselineY + 1).toFixed(1)}" stroke="${noteColor}" stroke-width="0.9" />`,
              );
              els.push(
                `<line x1="${barRightX.toFixed(1)}" y1="${(rowBaselineY - 9).toFixed(1)}" x2="${barRightX.toFixed(1)}" y2="${(rowBaselineY + 1).toFixed(1)}" stroke="${noteColor}" stroke-width="0.9" />`,
              );
              els.push(
                `<text x="${centerX.toFixed(1)}" y="${(rowBaselineY - 10).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="10" font-weight="700" fill="${noteColor}">${token.multiRest}</text>`,
              );
            } else if (token.kind === 'grace' && token.event) {
              if (token.eventIndex !== undefined && (voiceIdx === 0 || !eventCenterXByIdx.has(token.eventIndex))) {
                eventCenterXByIdx.set(token.eventIndex, centerX);
              }
              let nextMainX = centerX + Math.max(8, tokenWidth);
              for (let j = tkIdx + 1; j < voiceToks.length; j += 1) {
                if (voiceToks[j]?.kind === 'note') {
                  nextMainX = tokenCenters[j]!;
                  break;
                }
              }
              els.push(
                renderGraceTokenSvg(centerX, rowBaselineY, fontSize, token.event, effectiveKey, part, nextMainX),
              );
            } else if (token.kind === 'rest0') {
              els.push(
                `<text x="${centerX.toFixed(1)}" y="${rowBaselineY.toFixed(1)}" text-anchor="middle" ${styleAttrs(st.note)}>0</text>`,
              );
            } else if (token.kind === 'dash') {
              const dashY = rowBaselineY - fontSize * 0.35;
              els.push(
                `<line x1="${(centerX - dashLen).toFixed(1)}" y1="${dashY.toFixed(1)}" x2="${(centerX + dashLen).toFixed(1)}" y2="${dashY.toFixed(1)}" stroke="${noteColor}" stroke-width="${dashStroke}" />`,
              );
            } else if (token.event) {
              const ev = token.event;
              const evIdx = token.eventIndex ?? 0;
              if (voiceIdx === 0 || !eventCenterXByIdx.has(evIdx)) eventCenterXByIdx.set(evIdx, centerX);
              const underlineLevels = UNDERLINE_MAP[ev.duration];
              const beatIndex = Math.floor(onsetTicks / ticksPerBeat);
              let tupletKey: string | null = null;
              if (ev.tuplet) {
                tupletKey = ev.tuplet.id || `auto-${Math.floor(tupletOrdinal / ev.tuplet.actual)}`;
                tupletOrdinal += 1;
              }
              onsetTicks += eventDurationTicks(ev);

              let topY = rowBaselineY - fontSize * 0.9;
              let bottomLowDots = 0;

              if (ev.type === 'rest') {
                els.push(
                  `<text x="${centerX.toFixed(1)}" y="${rowBaselineY.toFixed(1)}" text-anchor="middle" ${styleAttrs(st.note)}>0</text>`,
                );
              } else {
                let curNoteY = rowBaselineY;
                let prevHighDots = 0;

                ev.pitches.forEach((pitch, idx) => {
                  const toneStyle = idx === 0 ? st.note : st.chord;
                  const toneSize = toneStyle.size;
                  const toneColor = svgColor(toneStyle.color);
                  const digit = pitchToJianpu(pitch, effectiveKey, part.octaveBase, part.octaveShift);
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
                    const extraGap = prevHighDots > 0 ? prevHighDots * 3.0 * noteScale + 1.5 : 0;
                    curNoteY -= toneSize * 1.08 + extraGap;
                  }

                  els.push(
                    `<text x="${centerX.toFixed(1)}" y="${curNoteY.toFixed(1)}" text-anchor="middle" ${styleAttrs(toneStyle)}>${digit.degree}</text>`,
                  );
                  if (accidentalText) {
                    els.push(
                      `<text x="${(centerX - toneSize * 0.45).toFixed(1)}" y="${(curNoteY - toneSize * 0.45).toFixed(1)}" text-anchor="end" font-family="Arial, sans-serif" font-size="${Number((8 * (toneSize / 12.5)).toFixed(1))}" font-weight="700" fill="${toneColor}">${accidentalText}</text>`,
                    );
                  }
                  const highDots = Math.max(0, digit.octave);
                  for (let d = 0; d < highDots; d += 1) {
                    els.push(
                      `<circle cx="${centerX.toFixed(1)}" cy="${(curNoteY - toneSize * 0.88 - d * 2.8 * noteScale).toFixed(1)}" r="${dotRadius}" fill="${toneColor}" />`,
                    );
                  }
                  topY = curNoteY - toneSize * 0.88 - highDots * 2.8 * noteScale;
                  prevHighDots = highDots;
                  if (digit.octave < 0 && idx === 0) bottomLowDots = -digit.octave;
                });

                for (let d = 0; d < bottomLowDots; d += 1) {
                  const dotY = rowBaselineY + 2.5 * noteScale + underlineLevels * 2.6 * noteScale + d * 2.8 * noteScale;
                  els.push(`<circle cx="${centerX.toFixed(1)}" cy="${dotY.toFixed(1)}" r="${dotRadius}" fill="${noteColor}" />`);
                  voiceBottomY = Math.max(voiceBottomY, dotY + 2 * noteScale);
                }
              }

              if (ev.dots > 0 && ev.duration !== '1' && ev.duration !== '2') {
                els.push(
                  `<circle cx="${(centerX + fontSize * 0.45).toFixed(1)}" cy="${(rowBaselineY - fontSize * 0.32).toFixed(1)}" r="${augRadius}" fill="${noteColor}" />`,
                );
              }

              const artRes = renderArticulationsAndTremolo(centerX, topY, ev, st.articulation);
              if (artRes.svg) els.push(artRes.svg);
              topY = artRes.topY;

              if (pendingTieId !== null && ev.type !== 'rest') {
                const entry = slurEndpoints.get(pendingTieId) ?? {};
                entry.end = { pageIdx, lineIdx, x: centerX, y: topY };
                slurEndpoints.set(pendingTieId, entry);
                pendingTieId = null;
              }
              if (ev.tieStart && ev.type !== 'rest' && ev.slurStart.length === 0) {
                autoTieSeq += 1;
                const tieId = `__tie_${autoTieSeq}`;
                slurEndpoints.set(tieId, { start: { pageIdx, lineIdx, x: centerX, y: topY } });
                pendingTieId = tieId;
              }

              for (const sid of ev.slurStart) {
                const entry = slurEndpoints.get(sid) ?? {};
                entry.start = { pageIdx, lineIdx, x: centerX, y: topY };
                slurEndpoints.set(sid, entry);
              }
              for (const sid of ev.slurEnd) {
                const entry = slurEndpoints.get(sid) ?? {};
                entry.end = { pageIdx, lineIdx, x: centerX, y: topY };
                slurEndpoints.set(sid, entry);
              }

              placedNotes.push({
                centerX,
                underlineLevels,
                beatIndex,
                isTuplet: Boolean(ev.tuplet),
                tupletKey,
              });
            }
            tokenX += tokenWidth;
          });

          // 依拍／三連音群組分層相連減時線
          const maxUnderlineLevels = Math.max(0, ...placedNotes.map((p) => p.underlineLevels));
          for (let lv = 0; lv < maxUnderlineLevels; lv += 1) {
            const uy = rowBaselineY + 2.5 * noteScale + lv * 2.6 * noteScale;
            voiceBottomY = Math.max(voiceBottomY, uy + 2 * noteScale);
            let idx = 0;
            while (idx < placedNotes.length) {
              const start = placedNotes[idx]!;
              if (start.underlineLevels <= lv) {
                idx += 1;
                continue;
              }
              let endIdx = idx;
              while (endIdx + 1 < placedNotes.length) {
                const curItem = placedNotes[endIdx]!;
                const nextItem = placedNotes[endIdx + 1]!;
                if (nextItem.underlineLevels <= lv || !sameUnderlineGroup(curItem, nextItem)) {
                  break;
                }
                endIdx += 1;
              }
              const end = placedNotes[endIdx]!;
              els.push(
                `<line x1="${(start.centerX - halfDigit).toFixed(1)}" y1="${uy.toFixed(1)}" x2="${(end.centerX + halfDigit).toFixed(1)}" y2="${uy.toFixed(1)}" stroke="${noteColor}" stroke-width="${underlineWidth}" />`,
              );
              idx = endIdx + 1;
            }
          }

          // 三連音下方括弧與斜體 3
          let tupletIdx = 0;
          while (tupletIdx < placedNotes.length) {
            const first = placedNotes[tupletIdx]!;
            if (!first.isTuplet || !first.tupletKey) {
              tupletIdx += 1;
              continue;
            }
            let endIdx = tupletIdx;
            while (endIdx + 1 < placedNotes.length && placedNotes[endIdx + 1]!.tupletKey === first.tupletKey) {
              endIdx += 1;
            }
            const last = placedNotes[endIdx]!;
            const tx0 = first.centerX - halfDigit;
            const tx1 = last.centerX + halfDigit;
            const ty = voiceBottomY + 4;
            const midX = (tx0 + tx1) / 2;
            els.push(
              `<path d="M ${tx0.toFixed(1)} ${(ty - 3).toFixed(1)} V ${ty.toFixed(1)} H ${(midX - 5).toFixed(1)} M ${(midX + 5).toFixed(1)} ${ty.toFixed(1)} H ${tx1.toFixed(1)} V ${(ty - 3).toFixed(1)}" fill="none" stroke="${noteColor}" stroke-width="0.7" />`,
            );
            els.push(
              `<text x="${midX.toFixed(1)}" y="${(ty + 2.5).toFixed(1)}" text-anchor="middle" font-family="'Times New Roman', serif" font-size="8.5" font-style="italic" font-weight="700" fill="${noteColor}">3</text>`,
            );
            voiceBottomY = ty + 5;
            tupletIdx = endIdx + 1;
          }

          maxSlotBottomY = Math.max(maxSlotBottomY, voiceBottomY);
        });

        // 力度與表情文字依序分行，確保不與第一段歌詞重疊，支援單一字級覆寫
        let bottomTextY = maxSlotBottomY + 10;
        if (slot.partMeasure.dynamics.length > 0) {
          let rowDynMax = st.dynamics.size;
          for (const dyn of slot.partMeasure.dynamics) {
            const dx = eventCenterXByIdx.get(dyn.at) ?? measureX0 + 8;
            if (typeof dyn.size === 'number' && Number.isFinite(dyn.size) && dyn.size > rowDynMax) {
              rowDynMax = dyn.size;
            }
            els.push(
              `<text x="${dx.toFixed(1)}" y="${bottomTextY.toFixed(1)}" text-anchor="middle" ${styleAttrs(st.dynamics, dyn.size)}>${escapeXml(dyn.text)}</text>`,
            );
          }
          bottomTextY += stylesLineAdvance(rowDynMax);
        }
        if (slot.partMeasure.texts.length > 0) {
          let rowTextMax = st.expression.size;
          for (const txt of slot.partMeasure.texts) {
            const tx = eventCenterXByIdx.get(txt.at) ?? measureX0 + 8;
            if (typeof txt.size === 'number' && Number.isFinite(txt.size) && txt.size > rowTextMax) {
              rowTextMax = txt.size;
            }
            els.push(
              `<text x="${tx.toFixed(1)}" y="${bottomTextY.toFixed(1)}" ${styleAttrs(st.expression, txt.size)}>${escapeXml(txt.text)}</text>`,
            );
          }
          bottomTextY += stylesLineAdvance(rowTextMax);
        }

        // 小節錨定之插入文字
        for (const it of project.texts ?? []) {
          if (it.anchor !== 'measure' || it.measure !== measureNo) continue;
          if (it.part && it.part !== part.id) continue;
          const ix = eventCenterXByIdx.get(it.at ?? 0) ?? measureX0 + 8;
          const iy = baselineY + (it.dy ?? -16);
          els.push(
            `<text x="${ix.toFixed(1)}" y="${iy.toFixed(1)}" ${styleAttrs(st.inserted, it.size)}>${escapeXml(it.text)}</text>`,
          );
        }

        // 多段歌詞（置於音符／減時線／低音點／力度／表情之下，依 verse 分行對齊音符）
        const lyricEvents = slot.partMeasure.voices[0]?.events ?? [];
        lyricEvents.forEach((ev, evIdx) => {
          if (ev.lyrics.length === 0) return;
          const lx = eventCenterXByIdx.get(evIdx);
          if (lx === undefined) return;
          for (const ly of ev.lyrics) {
            const lyY = bottomTextY + (ly.verse - 1) * (lyricSize + lyCfg.lyricSpacing);
            const displayText = ly.extend
              ? '_'
              : ly.syllabic === 'begin' || ly.syllabic === 'middle'
                ? `${ly.text}-`
                : ly.text;
            els.push(
              `<text x="${lx.toFixed(1)}" y="${lyY.toFixed(1)}" text-anchor="middle" ${styleAttrs(st.lyric)}>${escapeXml(displayText)}</text>`,
            );
          }
        });

        els.push(renderRightBarline(measureX0 + measureWidth, barTop, barBottom, slot.globalMeasure.barRight));
        els.push('</g>');
        cursorX += measureWidth;
      }

      lineY += line.lineHeight;
    });

    // 頁面錨定插入文字
    for (const it of project.texts ?? []) {
      if (it.anchor !== 'page' || (it.page ?? 1) !== pageNo) continue;
      const px = (it.x ?? 0.1) * pageWidth;
      const py = (it.y ?? 0.92) * pageHeight;
      els.push(`<text x="${px.toFixed(1)}" y="${py.toFixed(1)}" ${styleAttrs(st.inserted, it.size)}>${escapeXml(it.text)}</text>`);
    }

    if (lyCfg.showFooter) {
      const footerY = pageHeight - Math.max(10, Math.min(marginBottom - 6, 24));
      els.push(
        `<text x="${marginLeft}" y="${footerY}" ${styleAttrs(st.footer)}>${escapeXml(formatFooterOctaveText(part))}</text>`,
      );
      els.push(
        `<text x="${pageWidth - marginRight}" y="${footerY}" text-anchor="end" ${styleAttrs(st.footer)}>${pageNo} / ${totalPages}</text>`,
      );
    }
  });

  for (const { start, end } of slurEndpoints.values()) {
    if (!start && !end) continue;
    if (start && end && start.pageIdx === end.pageIdx && start.lineIdx === end.lineIdx) {
      pageElements[start.pageIdx]!.push(renderBezierSlur(start.x, start.y, end.x, end.y));
      continue;
    }
    if (start) {
      pageElements[start.pageIdx]!.push(renderBezierSlur(start.x, start.y, staffEndX + 2, start.y));
    }
    if (end) {
      pageElements[end.pageIdx]!.push(renderBezierSlur(staffStartX - 4, end.y, end.x, end.y));
    }
  }

  return pageElements.map(
    (els) =>
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pageWidth} ${pageHeight}" width="${pageWidth}" height="${pageHeight}" style="background:#fff">${els.join('')}</svg>`,
  );
}
