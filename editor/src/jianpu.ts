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
  GlobalMeasure,
  JianpuProject,
  NoteEvent,
  Part,
  PartMeasure,
} from './types';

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
    slot.midLineRepeatStart = cur.length > 0 && slot.globalMeasure.barLeft === 'repeatStart';
    cur.push(slot);
    curWeight += slot.weight;
  }
  if (cur.length > 0) rawLines.push(cur);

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
    const hasDynamics = lineSlots.some((s) => s.partMeasure.dynamics.length > 0);
    const hasTexts = lineSlots.some((s) => s.partMeasure.texts.length > 0);
    const maxVerses = Math.max(0, ...allEvents.flatMap((e) => e.lyrics.map((ly) => ly.verse)));

    const voiceGap = fontSize * 2.55;
    const topSpace =
      20 +
      (maxChord - 1) * (fontSize * 1.08 + 4) +
      (hasSectionOrVolta ? 16 : 4) +
      (hasOrnamentOrGrace ? 10 : 0);
    const bottomSpace =
      22 +
      (maxVoices - 1) * voiceGap +
      (hasTuplet ? 12 : 0) +
      (hasDynamics ? 13 : 0) +
      (hasTexts ? 13 : 0) +
      maxVerses * 13;
    const lineHeight = topSpace + fontSize + bottomSpace;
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

function renderZeroSvg(centerX: number, baselineY: number, fontSize: number): string {
  return `<text x="${centerX.toFixed(1)}" y="${baselineY.toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#111">0</text>`;
}

function renderArticulationsAndTremolo(
  centerX: number,
  startTopY: number,
  ev: NoteEvent,
): { svg: string; topY: number } {
  const parts: string[] = [];
  let topY = startTopY;

  if (ev.tremolo > 0) {
    const strokesCount = Math.min(4, Math.max(1, ev.tremolo));
    for (let j = 0; j < strokesCount; j += 1) {
      const y0 = topY - 4 - j * 2.4;
      parts.push(
        `<line x1="${(centerX - 3).toFixed(1)}" y1="${y0.toFixed(1)}" x2="${(centerX + 3).toFixed(1)}" y2="${(y0 - 2).toFixed(1)}" stroke="#111" stroke-width="0.9" />`,
      );
    }
    topY -= 4 + strokesCount * 2.4;
  }

  const arts = ev.articulations;
  const orns = ev.ornaments ?? [];
  if (arts.includes('staccato')) {
    const p1 = `${(centerX - 1.8).toFixed(1)},${(topY - 5.5).toFixed(1)}`;
    const p2 = `${(centerX + 1.8).toFixed(1)},${(topY - 5.5).toFixed(1)}`;
    const p3 = `${centerX.toFixed(1)},${(topY - 1.5).toFixed(1)}`;
    parts.push(`<polygon points="${p1} ${p2} ${p3}" fill="#111" />`);
    topY -= 7;
  }

  const hasAccent = arts.includes('accent');
  const hasTenuto = arts.includes('tenuto');
  if (hasAccent && hasTenuto) {
    // 強音保持（> 加短橫緊貼疊在一起）
    parts.push(
      `<text x="${centerX.toFixed(1)}" y="${(topY - 1.5).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="9" font-weight="700" fill="#111">&gt;</text>`,
    );
    parts.push(
      `<line x1="${(centerX - 3.2).toFixed(1)}" y1="${(topY - 8.5).toFixed(1)}" x2="${(centerX + 3.2).toFixed(1)}" y2="${(topY - 8.5).toFixed(1)}" stroke="#111" stroke-width="1.0" />`,
    );
    topY -= 10.5;
  } else if (hasTenuto) {
    parts.push(
      `<line x1="${(centerX - 3.2).toFixed(1)}" y1="${(topY - 2.5).toFixed(1)}" x2="${(centerX + 3.2).toFixed(1)}" y2="${(topY - 2.5).toFixed(1)}" stroke="#111" stroke-width="1.0" />`,
    );
    topY -= 5;
  } else if (hasAccent) {
    parts.push(
      `<text x="${centerX.toFixed(1)}" y="${(topY - 1.5).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="9" font-weight="700" fill="#111">&gt;</text>`,
    );
    topY -= 7.5;
  }

  if (arts.includes('fermata')) {
    parts.push(
      `<path d="M ${(centerX - 5).toFixed(1)} ${(topY - 2.5).toFixed(1)} Q ${centerX.toFixed(1)} ${(topY - 10).toFixed(1)} ${(centerX + 5).toFixed(1)} ${(topY - 2.5).toFixed(1)}" fill="none" stroke="#111" stroke-width="0.9" />`,
    );
    parts.push(`<circle cx="${centerX.toFixed(1)}" cy="${(topY - 3.5).toFixed(1)}" r="0.9" fill="#111" />`);
    topY -= 10;
  }

  if (orns.includes('trill') || arts.includes('trill')) {
    parts.push(
      `<text x="${centerX.toFixed(1)}" y="${(topY - 2).toFixed(1)}" text-anchor="middle" font-family="'Times New Roman', serif" font-size="10" font-style="italic" font-weight="700" fill="#111">tr</text>`,
    );
    topY -= 10;
  }
  if (orns.includes('mordent') || arts.includes('mordent')) {
    parts.push(
      `<path d="M ${(centerX - 4).toFixed(1)} ${(topY - 4).toFixed(1)} l 2 -2 l 2 2 l 2 -2 l 2 2" fill="none" stroke="#111" stroke-width="0.8" />`,
    );
    topY -= 8;
  }
  if (orns.includes('turn') || arts.includes('turn')) {
    parts.push(
      `<text x="${centerX.toFixed(1)}" y="${(topY - 2).toFixed(1)}" text-anchor="middle" font-family="'Times New Roman', serif" font-size="9.5" font-style="italic" fill="#111">~</text>`,
    );
    topY -= 8;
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

  const pageWidth = 595;
  const pageHeight = 842;
  const marginLeft = 42;
  const marginRight = 42;
  const fontSize = project.styles.noteSize ?? 12.5;
  const lyricSize = project.styles.lyricSize ?? 9.5;
  const staffStartX = marginLeft + 18;
  const staffEndX = pageWidth - marginRight;
  const usableWidth = staffEndX - staffStartX;

  const slots = buildVisibleSlots(project.global.measures, part);
  const allLines = buildLines(slots, usableWidth, fontSize);

  const pagesLines: LineLayout[][] = [];
  let curPage: LineLayout[] = [];
  let cursorY = 108;
  for (const line of allLines) {
    if (curPage.length > 0 && cursorY + line.lineHeight > pageHeight - 44) {
      pagesLines.push(curPage);
      curPage = [];
      cursorY = 88;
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
      const curKey = resolveJianpuKey(part, firstSlot.globalMeasure.no, firstSlot.globalMeasure.key);
      const curTs = `${firstSlot.globalMeasure.time[0]}/${firstSlot.globalMeasure.time[1]}`;
      const bpmText = firstSlot.globalMeasure.tempo ? `　♩ = ${firstSlot.globalMeasure.tempo.bpm}` : '';
      const infoY = pageNo === 1 ? 86 : 74;
      els.push(
        `<text x="${marginLeft}" y="${infoY}" font-family="'Microsoft JhengHei', Arial, sans-serif" font-size="10" font-weight="700" fill="#111">1 = ${escapeXml(keySignatureLabel(curKey))}　${escapeXml(curTs)}${escapeXml(bpmText)}</text>`,
      );
      els.push(
        `<text x="${pageWidth - marginRight}" y="${infoY}" text-anchor="end" font-family="Arial, sans-serif" font-size="8.5" fill="#666">mm. ${firstSlot.globalMeasure.no} – ${lastEndNo}</text>`,
      );
    }

    let lineY = pageNo === 1 ? 108 : 92;
    const voiceGap = fontSize * 2.55;
    lines.forEach((line, lineIdx) => {
      const baselineY = lineY + line.topSpace;
      const barTop = baselineY - fontSize - 2;
      const barBottom = baselineY + (line.maxVoices - 1) * voiceGap + 8;
      const totalWeight = line.slots.reduce((acc, slot) => acc + slot.weight, 0);
      const unit = usableWidth / Math.max(totalWeight, 1);

      if (line.slots[0]) {
        els.push(
          `<text x="${marginLeft}" y="${baselineY.toFixed(1)}" font-family="Arial, sans-serif" font-size="7.5" fill="#666">${line.slots[0].globalMeasure.no}</text>`,
        );
      }
      const firstBarLeft = line.slots[0]?.globalMeasure.barLeft ?? 'normal';
      els.push(renderLeftBarline(staffStartX - 4, barTop, barBottom, firstBarLeft));

      let cursorX = staffStartX;
      for (const slot of line.slots) {
        const measureX0 = cursorX;
        const measureWidth = slot.weight * unit;
        const effectiveKey = resolveJianpuKey(part, slot.globalMeasure.no, slot.globalMeasure.key);

        if (slot.globalMeasure.section) {
          els.push(
            `<text x="${(measureX0 + 2).toFixed(1)}" y="${(baselineY - fontSize - 20).toFixed(1)}" font-family="'Microsoft JhengHei', 'Noto Sans TC', sans-serif" font-size="10" font-weight="700" fill="#8b2500">${escapeXml(slot.globalMeasure.section)}</text>`,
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
            `<text x="${kx.toFixed(1)}" y="${(baselineY - 1).toFixed(1)}" font-family="'Microsoft JhengHei', Arial, sans-serif" font-size="9.5" font-weight="700" fill="#111">${escapeXml(slot.inlineKeyLabel)}</text>`,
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
        let maxSlotBottomY = baselineY + 8;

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
          let voiceBottomY = rowBaselineY + 8;

          // 先預計算各 token 水平座標，使倚音弧線可精確連向右側相鄰主音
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
                `<rect x="${barLeftX.toFixed(1)}" y="${(rowBaselineY - 6).toFixed(1)}" width="${Math.max(4, barRightX - barLeftX).toFixed(1)}" height="4" fill="#111" />`,
              );
              els.push(
                `<line x1="${barLeftX.toFixed(1)}" y1="${(rowBaselineY - 9).toFixed(1)}" x2="${barLeftX.toFixed(1)}" y2="${(rowBaselineY + 1).toFixed(1)}" stroke="#111" stroke-width="0.9" />`,
              );
              els.push(
                `<line x1="${barRightX.toFixed(1)}" y1="${(rowBaselineY - 9).toFixed(1)}" x2="${barRightX.toFixed(1)}" y2="${(rowBaselineY + 1).toFixed(1)}" stroke="#111" stroke-width="0.9" />`,
              );
              els.push(
                `<text x="${centerX.toFixed(1)}" y="${(rowBaselineY - 10).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="10" font-weight="700" fill="#111">${token.multiRest}</text>`,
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
              els.push(renderZeroSvg(centerX, rowBaselineY, fontSize));
            } else if (token.kind === 'dash') {
              const dashY = rowBaselineY - fontSize * 0.35;
              els.push(
                `<line x1="${(centerX - 3.5).toFixed(1)}" y1="${dashY.toFixed(1)}" x2="${(centerX + 3.5).toFixed(1)}" y2="${dashY.toFixed(1)}" stroke="#111" stroke-width="1.2" />`,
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
                els.push(renderZeroSvg(centerX, rowBaselineY, fontSize));
              } else {
                let curNoteY = rowBaselineY;
                let prevHighDots = 0;

                ev.pitches.forEach((pitch, idx) => {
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
                  topY = curNoteY - fontSize * 0.88 - highDots * 2.8;
                  prevHighDots = highDots;
                  if (digit.octave < 0 && idx === 0) bottomLowDots = -digit.octave;
                });

                for (let d = 0; d < bottomLowDots; d += 1) {
                  const dotY = rowBaselineY + 2.5 + underlineLevels * 2.6 + d * 2.8;
                  els.push(`<circle cx="${centerX.toFixed(1)}" cy="${dotY.toFixed(1)}" r="1" fill="#111" />`);
                  voiceBottomY = Math.max(voiceBottomY, dotY + 2);
                }
              }

              if (ev.dots > 0 && ev.duration !== '1' && ev.duration !== '2') {
                els.push(
                  `<circle cx="${(centerX + fontSize * 0.45).toFixed(1)}" cy="${(rowBaselineY - fontSize * 0.32).toFixed(1)}" r="1.1" fill="#111" />`,
                );
              }

              const artRes = renderArticulationsAndTremolo(centerX, topY, ev);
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
            const uy = rowBaselineY + 2.5 + lv * 2.6;
            voiceBottomY = Math.max(voiceBottomY, uy + 2);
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
                `<line x1="${(start.centerX - halfDigit).toFixed(1)}" y1="${uy.toFixed(1)}" x2="${(end.centerX + halfDigit).toFixed(1)}" y2="${uy.toFixed(1)}" stroke="#111" stroke-width="0.9" />`,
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
              `<path d="M ${tx0.toFixed(1)} ${(ty - 3).toFixed(1)} V ${ty.toFixed(1)} H ${(midX - 5).toFixed(1)} M ${(midX + 5).toFixed(1)} ${ty.toFixed(1)} H ${tx1.toFixed(1)} V ${(ty - 3).toFixed(1)}" fill="none" stroke="#111" stroke-width="0.7" />`,
            );
            els.push(
              `<text x="${midX.toFixed(1)}" y="${(ty + 2.5).toFixed(1)}" text-anchor="middle" font-family="'Times New Roman', serif" font-size="8.5" font-style="italic" font-weight="700" fill="#111">3</text>`,
            );
            voiceBottomY = ty + 5;
            tupletIdx = endIdx + 1;
          }

          maxSlotBottomY = Math.max(maxSlotBottomY, voiceBottomY);
        });

        // 力度與表情文字依序分行，確保不與第一段歌詞重疊
        let bottomTextY = maxSlotBottomY + 10;
        if (slot.partMeasure.dynamics.length > 0) {
          for (const dyn of slot.partMeasure.dynamics) {
            const dx = eventCenterXByIdx.get(dyn.at) ?? measureX0 + 8;
            els.push(
              `<text x="${dx.toFixed(1)}" y="${bottomTextY.toFixed(1)}" text-anchor="middle" font-family="'Times New Roman', serif" font-size="9.5" font-style="italic" font-weight="700" fill="#111">${escapeXml(dyn.text)}</text>`,
            );
          }
          bottomTextY += 12;
        }
        if (slot.partMeasure.texts.length > 0) {
          for (const txt of slot.partMeasure.texts) {
            const tx = eventCenterXByIdx.get(txt.at) ?? measureX0 + 8;
            els.push(
              `<text x="${tx.toFixed(1)}" y="${bottomTextY.toFixed(1)}" font-family="'Microsoft JhengHei', 'Noto Sans TC', sans-serif" font-size="9" font-weight="700" fill="#111">${escapeXml(txt.text)}</text>`,
            );
          }
          bottomTextY += 12;
        }

        // 多段歌詞（置於音符／減時線／低音點／力度／表情之下，依 verse 分行對齊音符）
        const lyricEvents = slot.partMeasure.voices[0]?.events ?? [];
        lyricEvents.forEach((ev, evIdx) => {
          if (ev.lyrics.length === 0) return;
          const lx = eventCenterXByIdx.get(evIdx);
          if (lx === undefined) return;
          for (const ly of ev.lyrics) {
            const lyY = bottomTextY + (ly.verse - 1) * (lyricSize + 3.5);
            const displayText = ly.extend
              ? '_'
              : ly.syllabic === 'begin' || ly.syllabic === 'middle'
                ? `${ly.text}-`
                : ly.text;
            els.push(
              `<text x="${lx.toFixed(1)}" y="${lyY.toFixed(1)}" text-anchor="middle" font-family="'Microsoft JhengHei', 'Noto Sans TC', sans-serif" font-size="${lyricSize}" fill="#111">${escapeXml(displayText)}</text>`,
            );
          }
        });

        els.push(renderRightBarline(measureX0 + measureWidth, barTop, barBottom, slot.globalMeasure.barRight));
        cursorX += measureWidth;
      }

      lineY += line.lineHeight;
    });

    els.push(
      `<text x="${marginLeft}" y="${pageHeight - 24}" font-family="'Microsoft JhengHei', Arial, sans-serif" font-size="8" fill="#666">${escapeXml(formatFooterOctaveText(part))}</text>`,
    );
    els.push(
      `<text x="${pageWidth - marginRight}" y="${pageHeight - 24}" text-anchor="end" font-family="Arial, sans-serif" font-size="8" fill="#666">${pageNo} / ${totalPages}</text>`,
    );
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
