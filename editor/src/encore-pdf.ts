import {
	DEFAULT_ENCORE_STYLES,
	buildJianpuProject,
	createEmptyMeasure,
	createNoteEvent,
	createPart,
	slugPartId,
} from './project-builder';
import { groupImportedStaves } from './grand-staff';
import { keyAlter } from './theory';
import type {
	Clef,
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
	PitchStep,
} from './types';

/** 無法以 Encore PDF 規則解析的樂譜檔案時拋出的錯誤。 */
export class UnsupportedScoreError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'UnsupportedScoreError';
	}
}

export interface PdfCharExtract {
	c: string;
	x: number;
	y: number;
	font: string;
	size: number;
	bbox: [number, number, number, number];
	lineId: number;
}

export interface PdfDrawingExtract {
	type: 'f' | 's';
	kind: string;
	rect: [number, number, number, number];
	width: number;
	points: Array<[number, number]>;
}

export interface PdfPageExtract {
	width: number;
	height: number;
	hasImages: boolean;
	chars: PdfCharExtract[];
	drawings: PdfDrawingExtract[];
}

export interface PdfDocumentExtract {
	creator: string;
	pages: PdfPageExtract[];
}

interface Frac {
	num: number;
	den: number;
}

function gcd(a: number, b: number): number {
	let x = Math.abs(a);
	let y = Math.abs(b);
	while (y !== 0) {
		const t = x % y;
		x = y;
		y = t;
	}
	return x || 1;
}

function frac(num: number, den = 1): Frac {
	if (den === 0) return { num: 0, den: 1 };
	const sign = den < 0 ? -1 : 1;
	const g = gcd(num, den);
	return { num: (sign * num) / g, den: Math.abs(den) / g };
}

function mulFrac(a: Frac, b: Frac): Frac {
	return frac(a.num * b.num, a.den * b.den);
}

function fracKey(f: Frac): string {
	return `${f.num}/${f.den}`;
}

const HEAD_DOWN = 0x153;
const HEAD_UP = 0x2c6;
const HEAD_HALF = 0x2d9;
const HEAD_WHOLE = 0x77;

const RESTS = new Map<number, Frac | null>([
	[0x2030, frac(1, 2)],
	[0x152, frac(1)],
	[0xd3, frac(2)],
	[0x2211, null],
	[0x2248, frac(1, 4)],
	[0xae, frac(1, 8)],
]);

const FLAG_WEIGHTS: Record<number, number> = {
	0x4a: 1,
	0x6a: 1,
	0x4b: 2,
	0x6b: 2,
	0x4c: 3,
};

const TRILL_CODES = new Set([0x178, 0xd9, 0x60]);

const TREMOLO_SLOTS: Record<number, number> = {
	0xe6: 3,
	0x85: 1,
	0xd6: 1,
	0x86: 2,
	0xdc: 2,
	0x87: 3,
	0xe1: 3,
	0x88: 4,
	0xe0: 4,
};

const GRACE_SIZE_LIMIT = 16.5;

const DYN: Record<number, string> = {
	0x66: 'f',
	0x46: 'mf',
	0x50: 'mp',
	0x70: 'p',
	0x220f: 'ppp',
	0x3c0: 'pp',
	0x192: 'ff',
};

const MUSIC = 'Anastasia';
const REF_SIZE = 19.98;
const LETTERS: PitchStep[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const MAC_ROMAN_DECODER = new TextDecoder('macintosh');

const DUR_STR: Record<string, [DurationValue, number]> = {
	'4/1': ['1', 0],
	'6/1': ['1', 1],
	'2/1': ['2', 0],
	'3/1': ['2', 1],
	'1/1': ['4', 0],
	'3/2': ['4', 1],
	'1/2': ['8', 0],
	'3/4': ['8', 1],
	'1/4': ['16', 0],
	'3/8': ['16', 1],
	'1/8': ['32', 0],
	'3/16': ['32', 1],
	'1/16': ['64', 0],
	'3/32': ['64', 1],
};

const BAR_RIGHT_MAP: Record<string, BarLineRight> = {
	repeat_end: 'repeatEnd',
	double: 'double',
	thickthin: 'double',
	thinthick: 'double',
	bar: 'normal',
	end: 'normal',
};

const TEMPO_RE = /♩\s*=\s*(\d+)/;
const SECTION_RE = /^(?:[（(][一二三四五六七八九十百]+[）)]|[一二三四五六七八九十]+[\s\u3000]+)/;
const VOLTA_TXT_RE = /^\d+\.$/;

const NON_LYRIC_WORDS = new Set([
	'legato',
	'rit',
	'rit.',
	'rall',
	'rall.',
	'a tempo',
	'cresc',
	'cresc.',
	'dim',
	'dim.',
	'poco',
	'molto',
	'espressivo',
	'cantabile',
	'漸慢',
	'漸強',
	'漸弱',
]);

export interface GlyphItem {
	c: number;
	ch: string;
	x: number;
	y: number;
	font: string;
	size: number;
	bbox: [number, number, number, number];
	step?: number;
	local?: GlyphItem | null;
}

interface BeamItem {
	x0: number;
	x1: number;
	yl: number;
	yr: number;
	h: number;
	w: number;
	th: number;
}

interface StrokeItem {
	kind: string;
	rawRect: [number, number, number, number];
	rect: [number, number, number, number];
	width: number;
}

interface StaffInfo {
	B: number;
	clefOff: number;
	/** 讀到的譜號；找不到譜號字元時省略。 */
	clef?: Clef | undefined;
	x0: number;
}

interface RawNoteEvent {
	uid: number;
	kind: 'note' | 'rest';
	x: number;
	sx?: number;
	steps?: number[];
	dur: Frac;
	dotted: boolean;
	whole?: boolean;
	trem?: number;
	acc?: Record<number, number>;
	arts: string[];
	ornaments: string[];
	grace?: boolean;
	beams?: number;
	up?: boolean;
	ylo: number;
	yhi: number;
	tuplet?: boolean;
	tupletId?: string;
	arcs?: Array<['start' | 'start_open', number | null]>;
	arcId?: number;
	lyrics?: LyricEntry[];
}

interface RawMark {
	kind: 'text' | 'dyn' | 'fermata';
	x: number;
	text: string;
}

interface RawMeasure {
	page: number;
	sys: number;
	part: string;
	role: number;
	clef?: Clef | undefined;
	x0: number;
	x1: number;
	key: number;
	ts: [number, number];
	left: string;
	right: string;
	multirest?: number;
	volta?: string;
	/** 與前一小節在同一條跳房括弧下。 */
	voltaContinued?: boolean;
	no?: number;
	events: RawNoteEvent[];
	marks: RawMark[];
}

interface RawScoreMeta {
	title: string;
	composer: string;
	instrument: string;
	parts: string[];
	/** 組成大譜表的上行譜表索引（對應 `parts`）。 */
	grandStaves: number[];
}

interface TextLineInfo {
	text: string;
	maxSize: number;
	bbox: [number, number, number, number];
}

function round1(val: number): number {
	return Math.round(val * 10) / 10;
}

function isDigitChar(ch: string): boolean {
	return ch.length === 1 && ch >= '0' && ch <= '9';
}

function isAllDigits(txt: string): boolean {
	return /^\d+$/.test(txt);
}

/** 將 Microsoft 列印成 PDF 產生的 U+F0xx 私用區編碼統一轉回 Anastasia MacRoman 字元碼。 */
export function normalizeMusicCode(cp: number): number {
	if (cp >= 0xf000 && cp <= 0xf0ff) {
		const decoded = MAC_ROMAN_DECODER.decode(new Uint8Array([cp - 0xf000]));
		return decoded.codePointAt(0) ?? cp;
	}
	return cp;
}

function musicFontNames(page: PdfPageExtract): Set<string> {
	const spanFlags = new Map<string, boolean>();
	const fontsWithLines = new Set<string>();
	for (const ch of page.chars) {
		const key = `${ch.lineId}|${ch.font}`;
		if (ch.size > 12 && (ch.c === '=' || ch.c === '\uf03d')) {
			spanFlags.set(key, true);
			fontsWithLines.add(ch.font);
		}
	}
	return fontsWithLines;
}

function extractGlyphs(page: PdfPageExtract, musicFonts: Set<string>): GlyphItem[] {
	const out: GlyphItem[] = [];
	for (const ch of page.chars) {
		if (ch.c === ' ') continue;
		const isMusic = musicFonts.has(ch.font);
		const rawCp = ch.c.codePointAt(0) ?? 0;
		const c = isMusic ? normalizeMusicCode(rawCp) : rawCp;
		out.push({
			c,
			ch: String.fromCodePoint(c),
			x: ch.x,
			y: ch.y,
			font: isMusic ? MUSIC : ch.font,
			size: ch.size,
			bbox: [...ch.bbox],
		});
	}
	return out;
}

function isStaffSymbol(g: GlyphItem): boolean {
	if (g.font !== MUSIC) return false;
	if (g.size > 15) return true;
	return g.size > 11.5 && g.c !== 0xdf && g.c !== 0xcd && g.c !== 0x71;
}

function pageScale(G: GlyphItem[]): number {
	const counts = new Map<number, number>();
	for (const g of G) {
		if (g.font === MUSIC && g.c === 0x3d) {
			const sz = round1(g.size);
			counts.set(sz, (counts.get(sz) ?? 0) + 1);
		}
	}
	let bestSize = 0;
	let bestCount = 0;
	for (const [sz, count] of counts.entries()) {
		if (count > bestCount) {
			bestCount = count;
			bestSize = sz;
		}
	}
	return bestCount > 0 ? bestSize / REF_SIZE : 1.0;
}

function scaleGlyphs(G: GlyphItem[], k: number): void {
	for (const g of G) {
		g.x /= k;
		g.y /= k;
		g.size /= k;
		g.bbox = [g.bbox[0] / k, g.bbox[1] / k, g.bbox[2] / k, g.bbox[3] / k];
	}
}

function extractStrokes(page: PdfPageExtract, k: number): StrokeItem[] {
	const res: StrokeItem[] = [];
	for (const d of page.drawings) {
		if (d.type !== 's') continue;
		const r = d.rect;
		res.push({
			kind: d.kind,
			rawRect: [...r],
			rect: [r[0] / k, r[1] / k, r[2] / k, r[3] / k],
			width: d.width / k,
		});
	}
	return res;
}

function extractPolyBeams(
	page: PdfPageExtract,
	exclude: Array<[number, number, number, number]>,
	k: number,
): BeamItem[] {
	const res: BeamItem[] = [];
	for (const d of page.drawings) {
		if (d.type !== 'f') continue;
		const r = d.rect;
		if (
			exclude.some(
				(e) => Math.abs(r[0] - e[0]) < 0.6 && Math.abs(r[2] - e[2]) < 0.6 && Math.abs(r[1] - e[1]) < 3,
			)
		) {
			continue;
		}
		const pts = d.points;
		if (pts.length === 0) continue;
		const x0 = r[0];
		const x1 = r[2];
		const ly = pts.filter((pt) => Math.abs(pt[0] - x0) < 0.6).map((pt) => pt[1]);
		const ry = pts.filter((pt) => Math.abs(pt[0] - x1) < 0.6).map((pt) => pt[1]);
		if (ly.length === 0 || ry.length === 0) continue;
		const yl = ly.reduce((a, b) => a + b, 0) / ly.length;
		const yr = ry.reduce((a, b) => a + b, 0) / ry.length;
		const th = Math.max(Math.max(...ly) - Math.min(...ly), Math.max(...ry) - Math.min(...ry));
		res.push({
			x0: x0 / k,
			x1: x1 / k,
			yl: yl / k,
			yr: yr / k,
			h: (r[3] - r[1]) / k,
			w: (x1 - x0) / k,
			th: th / k,
		});
	}
	return res;
}

function unionBbox(boxes: ReadonlyArray<PdfCharExtract['bbox']>): PdfCharExtract['bbox'] {
	const edge = (i: number): number[] => boxes.map((b) => b[i]!);
	return [Math.min(...edge(0)), Math.min(...edge(1)), Math.max(...edge(2)), Math.max(...edge(3))];
}

/** 逐列取出音樂字型以外的文字；mupdf 會把旁邊的音樂符號併進同一列，因此範圍只算文字本身。 */
function collectNonMusicLines(page: PdfPageExtract, musicFonts: Set<string>): TextLineInfo[] {
	const groups = new Map<number, PdfCharExtract[]>();
	const beatNotes = new Map<number, PdfCharExtract>();
	for (const ch of page.chars) {
		if (musicFonts.has(ch.font)) {
			if (ch.c === 'q') beatNotes.set(ch.lineId, ch);
			continue;
		}
		const bucket = groups.get(ch.lineId);
		if (bucket) bucket.push(ch);
		else groups.set(ch.lineId, [ch]);
	}
	const out: TextLineInfo[] = [];
	for (const chars of groups.values()) {
		const raw = chars.map((c) => c.c).join('');
		const text = raw.normalize('NFKC').trim();
		if (!text) continue;
		// 速度前的音符（「♩ = 132」的 q）是標示的一部分
		const beatNote = text.includes('=') ? beatNotes.get(chars[0]!.lineId) : undefined;
		let maxSize = 0;
		for (const c of chars) {
			if (c.size > maxSize) maxSize = c.size;
		}
		out.push({
			text,
			maxSize,
			bbox: unionBbox((beatNote ? [...chars, beatNote] : chars).map((c) => c.bbox)),
		});
	}
	return out;
}

function readPdfMeta(doc: PdfDocumentExtract): RawScoreMeta {
	const meta: RawScoreMeta = { title: '', composer: '', instrument: '', parts: [], grandStaves: [] };
	const page0 = doc.pages[0];
	if (!page0) return meta;
	const music = musicFontNames(page0);
	const lines = collectNonMusicLines(page0, music);
	const top = lines.filter((l) => l.bbox[1] < 110 && !isAllDigits(l.text) && !l.text.includes('='));
	if (top.length > 0) {
		let bestTitle = top[0]!;
		for (const l of top) {
			if (l.maxSize > bestTitle.maxSize) bestTitle = l;
		}
		meta.title = bestTitle.text;
		for (const l of top) {
			if (
				l.text !== meta.title &&
				(l.text.includes('曲') || l.text.includes('編') || l.text.includes('詞'))
			) {
				meta.composer = l.text;
			}
		}
		if (!meta.composer) {
			const right = top.filter(
				(l) => l.text !== meta.title && !l.text.startsWith(meta.title) && l.bbox[0] > page0.width * 0.6,
			);
			if (right.length > 0) {
				let bestComp = right[0]!;
				for (const l of right) {
					if (l.bbox[1] > bestComp.bbox[1]) bestComp = l;
				}
				meta.composer = bestComp.text;
			}
		}
	}
	return meta;
}

export function findStaves(A: GlyphItem[]): StaffInfo[] {
	const ys = new Map<number, number>();
	for (const g of A) {
		if (g.c === 0x3d) {
			const y = round1(g.y);
			ys.set(y, (ys.get(y) ?? 0) + 1);
		}
	}
	const sortedYs = [...ys.entries()].sort((a, b) => a[0] - b[0]);
	const staves: StaffInfo[] = [];
	const clefOffsets: Record<number, number> = { 0x26: 0, 0x3f: -12, 0x42: -6 };
	const clefNames: Record<number, Clef> = { 0x26: 'treble', 0x3f: 'bass', 0x42: 'alto' };
	for (const [y, n] of sortedYs) {
		if (n < 3 || (staves.length > 0 && y - staves[staves.length - 1]!.B < 5)) continue;
		const clefs = A.filter((g) => (g.c === 0x26 || g.c === 0x3f || g.c === 0x42) && Math.abs(g.y - y) < 1.5);
		let clef = 0x26;
		if (clefs.length > 0) {
			let leftClef = clefs[0]!;
			for (const c of clefs) {
				if (c.x < leftClef.x) leftClef = c;
			}
			clef = leftClef.c;
		}
		const eqXs = A.filter((g) => g.c === 0x3d && Math.abs(g.y - y) < 1.5).map((g) => g.x);
		const x0 = Math.min(...eqXs);
		staves.push({
			B: y,
			clefOff: clefOffsets[clef] ?? 0,
			clef: clefs.length > 0 ? clefNames[clef] : undefined,
			x0,
		});
	}
	return staves;
}

function groupSystems(A: GlyphItem[], staves: StaffInfo[]): StaffInfo[][] {
	const groups: StaffInfo[][] = [];
	for (const st of staves) {
		const segs = A.filter((g) => g.c === 0x6c && Math.abs(g.x - st.x0) < 1.5)
			.map((g) => g.y)
			.sort((a, b) => a - b);
		const prevGroup = groups[groups.length - 1];
		const prev = prevGroup?.[prevGroup.length - 1];
		if (prev && Math.abs(prev.x0 - st.x0) < 1.5 && segs.length > 0) {
			const covered = segs.filter((y) => prev.B - 1 <= y && y <= st.B + 1);
			const ys = [prev.B, ...covered, st.B];
			let continuous = covered.length > 0;
			for (let i = 0; i + 1 < ys.length; i++) {
				if (ys[i + 1]! - ys[i]! > 21) {
					continuous = false;
					break;
				}
			}
			if (continuous) {
				prevGroup!.push(st);
				continue;
			}
		}
		groups.push([st]);
	}
	return groups;
}

/** 第一個系統各行譜表的分部名稱，以及大括號連起來、屬於同一樂器的兩行譜表。 */
export function staffNames(
	T: GlyphItem[],
	firstSystem: StaffInfo[],
): { names: string[]; grandStaves: number[] } {
	const grandStaves: number[] = [];
	const names: Array<string | null> = firstSystem.map(() => null);
	const leftX = Math.min(...firstSystem.map((st) => st.x0));
	const spans = new Map<number, GlyphItem[]>();
	const topY = firstSystem[0]!.B - 30;
	const bottomY = firstSystem[firstSystem.length - 1]!.B + 10;

	for (const t of T) {
		if (t.font !== MUSIC && t.bbox[2] < leftX + 2 && !isDigitChar(t.ch) && t.ch.trim()) {
			const ry = Math.round(t.y);
			const bucket = spans.get(ry);
			if (bucket) bucket.push(t);
			else spans.set(ry, [t]);
		}
	}

	for (const [y, ts] of spans.entries()) {
		const sorted = [...ts].sort((a, b) => a.x - b.x);
		const txt = sorted
			.map((t) => t.ch)
			.join('')
			.normalize('NFKC')
			.trim();
		const cy = y - sorted[0]!.size * 0.4;
		if (!txt || cy < topY || cy > bottomY) continue;
		let bestIdx = 0;
		let bestDist = Infinity;
		for (let i = 0; i < firstSystem.length; i++) {
			const d = Math.abs(cy - (firstSystem[i]!.B - 10));
			if (d < bestDist) {
				bestDist = d;
				bestIdx = i;
			}
		}
		names[bestIdx] = txt;
	}

	const braces = T.filter((g) => g.font === MUSIC && (g.c === 0xdf || g.c === 0xcd)).sort(
		(a, b) => a.y - b.y,
	);
	for (const top of braces) {
		if (top.c !== 0xdf) continue;
		const bot = braces.find((g) => g.c === 0xcd && g.y > top.y);
		if (!bot) continue;
		const idx: number[] = [];
		for (let i = 0; i < firstSystem.length; i++) {
			const st = firstSystem[i]!;
			if (st.B - 20 <= bot.y + 25 && st.B >= top.y - 5) idx.push(i);
		}
		// 兩行各有不同名稱時是兩個樂器，不成組
		const ownNames = new Set(idx.flatMap((i) => names[i] ?? []));
		if (idx.length === 2 && ownNames.size <= 1) grandStaves.push(idx[0]!);
		let sharedName: string | null = null;
		for (const i of idx) {
			if (names[i]) {
				sharedName = names[i]!;
				break;
			}
		}
		for (const i of idx) {
			names[i] = names[i] || sharedName;
		}
	}

	const resolved = names.map((n, i) => n || `分部${i + 1}`);
	const counts = new Map<string, number>();
	for (const n of resolved) counts.set(n, (counts.get(n) ?? 0) + 1);
	if ([...counts.values()].some((c) => c > 1)) {
		const seen = new Map<string, number>();
		for (let i = 0; i < resolved.length; i++) {
			const n = resolved[i]!;
			const total = counts.get(n) ?? 1;
			if (total > 1) {
				const seq = (seen.get(n) ?? 0) + 1;
				seen.set(n, seq);
				const suffix = seq === 1 ? '上' : seq === total ? '下' : String(seq);
				resolved[i] = `${n}（${suffix}）`;
			}
		}
	}
	return { names: resolved, grandStaves };
}

interface HeadGroup {
	hx: number;
	sx: number;
	up: boolean;
	heads: GlyphItem[];
	type: number;
	grace: boolean;
	nbeam?: number;
	nflag?: number;
	dotted?: boolean;
	dur?: Frac;
	trem?: number;
	acc?: Record<number, number>;
	arts?: string[];
}

function mergeDisplacedSeconds(groups: HeadGroup[], stemXs: number[]): HeadGroup[] {
	const hasStem = (gr: HeadGroup): boolean => stemXs.some((x) => Math.abs(x - gr.hx) < 0.6);
	const secondApart = (a: HeadGroup, b: HeadGroup): boolean =>
		a.heads.some((h1) => b.heads.some((h2) => Math.abs((h1.step ?? 0) - (h2.step ?? 0)) === 1));

	const absorbed = new Set<HeadGroup>();
	for (const gr of groups) {
		if (gr.grace || (gr.type !== HEAD_WHOLE && hasStem(gr))) continue;
		for (const other of groups) {
			if (
				other === gr ||
				other.grace ||
				absorbed.has(other) ||
				Math.abs(other.hx - gr.hx) > 9 ||
				!secondApart(gr, other)
			) {
				continue;
			}
			const ok =
				gr.type === HEAD_WHOLE
					? other.type === HEAD_WHOLE && other.hx < gr.hx
					: other.type !== HEAD_WHOLE && hasStem(other);
			if (ok) {
				other.heads.push(...gr.heads);
				absorbed.add(gr);
				break;
			}
		}
	}
	return groups.filter((g) => !absorbed.has(g));
}

function isStaccatoDot(dot: GlyphItem, heads: GlyphItem[]): boolean {
	return heads.some((h) => 1 < dot.x - h.x && dot.x - h.x < 3.5 && Math.abs(dot.y - h.y) > 3.5);
}

function parseStaff(
	st: StaffInfo,
	staves: StaffInfo[],
	A: GlyphItem[],
	T: GlyphItem[],
	S: StrokeItem[],
	beams: BeamItem[],
	pi: number,
	role: number,
	partName: string,
	keyBy: Map<number, number>,
	tsBy: Map<number, [number, number]>,
	measures: RawMeasure[],
	nextUid: () => number,
): void {
	const B = st.B;
	let key = keyBy.get(role) ?? 0;
	let timesig: [number, number] = tsBy.get(role) ?? [4, 4];

	const above = staves.filter((s) => s.B < B).map((s) => s.B);
	const below = staves.filter((s) => s.B > B).map((s) => s.B);
	const lo = above.length > 0 ? Math.max(-48.0, (Math.max(...above) - B - 20) / 2) : -48.0;
	const hi = below.length > 0 ? Math.min(30.0, (Math.min(...below) - B - 20) / 2) : 30.0;
	const ins = (y: number, l = lo, h = hi): boolean => B + l < y && y < B + h;

	const SG = A.filter((g) => ins(g.y));
	const bracketX = SG.filter((g) => g.c === 0xac).map((g) => g.x);
	const rawBars: Array<[number, string]> = [];
	for (const g of SG) {
		if (g.x < st.x0 + 3) continue;
		if (g.c === 0x6c) rawBars.push([g.x, 'bar']);
		else if (g.c === 0x201c && !bracketX.some((bx) => Math.abs(g.x - bx) < 1.5)) {
			rawBars.push([g.x, 'thickthin']);
		} else if (g.c === 0x201d) {
			rawBars.push([g.x, 'thinthick']);
		}
	}
	const dots7b = SG.filter((g) => g.c === 0x7b).map((g) => g.x);
	rawBars.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));

	const dedup: Array<[number, string]> = [];
	for (const [x, kind] of rawBars) {
		const prev = dedup[dedup.length - 1];
		if (prev && Math.abs(x - prev[0]) < 0.6 && kind === prev[1]) continue;
		dedup.push([x, kind]);
	}

	const mergedBars: Array<[number, string]> = [];
	for (const [x, k] of dedup) {
		const prev = mergedBars[mergedBars.length - 1];
		if (prev && x - prev[0] < 5) {
			mergedBars[mergedBars.length - 1] = [
				x,
				k === 'bar' && prev[1] === 'bar' ? 'double' : k === 'bar' ? prev[1] : k,
			];
		} else {
			mergedBars.push([x, k]);
		}
	}

	const startX = 40;
	const edges: Array<[number, string]> = [[startX, 'start'], ...mergedBars];
	const eqXs = SG.filter((g) => g.c === 0x3d).map((g) => g.x);
	const sysRight = (eqXs.length > 0 ? Math.max(...eqXs) : startX) + 15;

	const heads = SG.filter(
		(g) => g.c === HEAD_DOWN || g.c === HEAD_UP || g.c === HEAD_HALF || g.c === HEAD_WHOLE,
	);
	for (const h of heads) {
		h.step = Math.round((B - h.y) / 2.5) + st.clefOff;
	}
	const accs = SG.filter((g) => g.c === 0x23 || g.c === 0x62 || g.c === 0x6e);
	for (const a of accs) {
		a.local = null;
		for (const h of heads) {
			if (1 < h.x - a.x && h.x - a.x < 16 && Math.abs(h.y - a.y) < 1.4) {
				a.local = h;
				break;
			}
		}
	}

	for (let i = 0; i < edges.length; i++) {
		const [x0, kind0] = edges[i]!;
		const x1 = i + 1 < edges.length ? edges[i + 1]![0] : sysRight;
		const inside = (g: GlyphItem): boolean => x0 + 0.5 < g.x && g.x < x1 - 0.5;

		const mg = SG.filter(inside);
		const mh = heads.filter(inside);

		const ks = accs.filter((a) => inside(a) && !a.local);
		if (ks.length > 0) {
			const ns = ks.filter((a) => a.c === 0x23).length;
			const nf = ks.filter((a) => a.c === 0x62).length;
			const newKey = ns > 0 ? ns : nf > 0 ? -nf : 0;
			const restXs = mg.filter((g) => RESTS.has(g.c)).map((g) => g.x);
			const firstNoteX = Math.min(...mh.map((h) => h.x), ...restXs, 1e9);
			if (Math.min(...ks.map((a) => a.x)) < firstNoteX) {
				key = newKey;
			}
		}

		const topDigit = mg.filter((g) => g.c >= 0x30 && g.c <= 0x39 && Math.abs(g.y - (B - 15)) < 1.5);
		const botDigit = mg.filter((g) => g.c >= 0x30 && g.c <= 0x39 && Math.abs(g.y - (B - 5)) < 1.5);
		if (topDigit.length > 0 && botDigit.length > 0) {
			timesig = [topDigit[0]!.c - 0x30, botDigit[0]!.c - 0x30];
		}

		const rests = mg.filter((g) => RESTS.has(g.c));
		const multi = T.filter(
			(t) =>
				t.font !== MUSIC &&
				isDigitChar(t.ch) &&
				t.size > 15 &&
				x0 < t.x &&
				t.x < x1 &&
				B - 60 < t.y &&
				t.y < B + 10,
		);
		if (mh.length === 0 && rests.length === 0 && multi.length === 0) continue;

		const m: RawMeasure = {
			page: pi + 1,
			sys: B,
			part: partName,
			role,
			clef: st.clef,
			x0,
			x1,
			key,
			ts: [timesig[0], timesig[1]],
			left: kind0,
			right: i + 1 < edges.length ? edges[i + 1]![1] : 'end',
			events: [],
			marks: [],
		};
		if (kind0 === 'thickthin' && dots7b.some((d) => Math.abs(d - x0) < 12)) {
			m.left = 'repeat_start';
		}
		if (m.right === 'thinthick' && dots7b.some((d) => Math.abs(d - x1) < 12)) {
			m.right = 'repeat_end';
		}
		if (multi.length > 0) {
			const y0 = multi[0]!.y;
			const digits = multi
				.filter((t) => Math.abs(t.y - y0) < 1 && isDigitChar(t.ch))
				.sort((a, b) => a.x - b.x);
			m.multirest = Number.parseInt(digits.map((t) => t.ch).join(''), 10);
			measures.push(m);
			continue;
		}

		let groups: HeadGroup[] = [];
		for (const h of [...mh].sort((a, b) => a.x - b.x)) {
			const isGrace = h.size < GRACE_SIZE_LIMIT;
			const isUp = h.c === HEAD_UP;
			const sx = h.x + (isUp ? 5.6 : 0);
			const existing = groups.find(
				(gr) => Math.abs(gr.hx - h.x) < 0.8 && gr.up === isUp && gr.grace === isGrace,
			);
			if (existing) existing.heads.push(h);
			else {
				groups.push({ hx: h.x, sx, up: isUp, heads: [h], type: h.c, grace: isGrace });
			}
		}
		groups.sort((a, b) => a.hx - b.hx);
		groups = mergeDisplacedSeconds(
			groups,
			mg.filter((g) => g.c === 0xab || g.c === 0xbb).map((g) => g.x),
		);

		for (const gr of groups) {
			let dur: Frac;
			if (gr.type === HEAD_WHOLE) {
				dur = frac(4);
			} else if (gr.type === HEAD_HALF) {
				dur = frac(2);
			} else {
				const flags = mg.filter((g) => g.c in FLAG_WEIGHTS && Math.abs(g.x - gr.hx) < 0.8);
				let nb = 0;
				const ys = gr.heads.map((h) => h.y);
				const stemChar = gr.up ? 0xab : 0xbb;
				const seg = mg.filter((g) => g.c === stemChar && Math.abs(g.x - gr.hx) < 0.6).map((g) => g.y);
				const tip = seg.length > 0 ? (gr.up ? Math.min(...seg) - 5 : Math.max(...seg) + 5) : null;
				for (const b of beams) {
					if (b.x0 - 0.6 <= gr.sx && gr.sx <= b.x1 + 0.6 && b.th < 5 && b.w > 2) {
						const yb = b.yl + (b.yr - b.yl) * ((gr.sx - b.x0) / Math.max(b.w, 1e-6));
						let ok: boolean;
						if (tip !== null) {
							ok = gr.up ? tip - 2 <= yb && yb <= tip + 16 : tip - 16 <= yb && yb <= tip + 2;
						} else {
							const dist = gr.up ? Math.min(...ys) - yb : yb - Math.max(...ys);
							ok = B - 60 < yb && yb < B + 40 && 7 < dist && dist < 45;
						}
						if (ok) nb += 1;
					}
				}
				const nflag = flags.length === 1 ? (FLAG_WEIGHTS[flags[0]!.c] ?? 1) : flags.length;
				const n = Math.max(nb, nflag);
				dur = frac(1, 2 ** n);
				gr.nbeam = nb;
				gr.nflag = nflag;
			}

			const dots = mg.filter(
				(g) =>
					g.c === 0x2e &&
					5.5 < g.x - gr.hx &&
					g.x - gr.hx < 11 &&
					gr.heads.some((h) => Math.abs(g.y - h.y) < 2.6) &&
					!isStaccatoDot(g, mh),
			);
			if (dots.length > 0) dur = mulFrac(dur, frac(3, 2));
			gr.dotted = dots.length > 0;
			gr.dur = dur;

			let tremSlashes = 0;
			for (const g of mg) {
				const slotVal = TREMOLO_SLOTS[g.c];
				if (slotVal !== undefined && Math.abs(g.x - gr.hx - (gr.up ? 3 : 0)) < 7) {
					if (slotVal > tremSlashes) tremSlashes = slotVal;
				}
			}
			gr.trem = tremSlashes;

			const accMap: Record<number, number> = {};
			for (const a of accs) {
				if (a.local && gr.heads.includes(a.local)) {
					const val = a.c === 0x23 ? 1 : a.c === 0x62 ? -1 : 0;
					accMap[a.local.step ?? 0] = val;
				}
			}
			gr.acc = accMap;

			const arts: string[] = [];
			for (const g of mg) {
				if (Math.abs(g.x - gr.hx) < 4) {
					if (g.c === 0x3e) arts.push('accent');
					if (g.c === 0x2d) arts.push('tenuto');
					if (g.c === 0x55) arts.push('fermata');
					if (
						g.c === 0x2e &&
						1 < g.x - gr.hx &&
						g.x - gr.hx < 3.5 &&
						gr.heads.every((h) => Math.abs(g.y - h.y) > 3.5)
					) {
						arts.push('staccato');
					}
				}
			}
			gr.arts = arts;

			const yext = [
				...gr.heads.map((h) => h.y),
				...mg.filter((g) => (g.c === 0xab || g.c === 0xbb) && Math.abs(g.x - gr.hx) < 0.6).map((g) => g.y),
			];
			m.events.push({
				uid: nextUid(),
				kind: 'note',
				x: gr.hx,
				sx: gr.sx,
				steps: gr.heads.map((h) => h.step ?? 0).sort((a, b) => a - b),
				dur: gr.dur,
				dotted: gr.dotted,
				trem: gr.trem,
				acc: gr.acc,
				arts,
				ornaments: [],
				grace: gr.grace,
				beams: gr.nbeam ?? 0,
				up: gr.up,
				ylo: Math.min(...yext) - 5,
				yhi: Math.max(...yext) + 5,
			});
		}

		for (const r of rests) {
			let d = RESTS.get(r.c) ?? null;
			const dots = mg.filter(
				(g) => g.c === 0x2e && 3 < g.x - r.x && g.x - r.x < 14 && Math.abs(g.y - r.y) < 6,
			);
			let whole = false;
			if (d === null) {
				d = frac(m.ts[0] * 4, m.ts[1]);
				whole = true;
			} else if (dots.length > 0) {
				d = mulFrac(d, frac(3, 2));
			}
			m.events.push({
				uid: nextUid(),
				kind: 'rest',
				x: r.x,
				dur: d,
				whole,
				dotted: dots.length > 0,
				arts: [],
				ornaments: [],
				ylo: r.y - 10,
				yhi: r.y + 5,
			});
		}

		m.events.sort((a, b) => a.x - b.x);
		const noteEvs = m.events.filter((e) => e.kind === 'note');
		const mainNotes = noteEvs.filter((e) => !e.grace);
		const trillTargets = mainNotes.length > 0 ? mainNotes : noteEvs;
		for (const g of mg) {
			if (TRILL_CODES.has(g.c) && trillTargets.length > 0) {
				let tgt = trillTargets[0]!;
				let bestD = Math.abs(tgt.x - g.x);
				for (const e of trillTargets) {
					const d = Math.abs(e.x - g.x);
					if (d < bestD) {
						bestD = d;
						tgt = e;
					}
				}
				if (bestD < 16 && !tgt.ornaments.includes('trill')) {
					tgt.ornaments.push('trill');
				}
			}
		}

		for (const g of mg) {
			if (g.c === 0x55) {
				m.marks.push({ kind: 'fermata', x: g.x, text: '' });
			}
		}
		measures.push(m);
	}

	const ccs = S.filter((s) => s.kind === 'cc' && ins(s.rect[1], Math.max(lo, -50), hi)).sort(
		(a, b) => a.rect[0] - b.rect[0],
	);
	const sysMs = measures.filter((m) => m.page === pi + 1 && m.sys === B);

	for (const g of A) {
		const dynText = DYN[g.c];
		if (!dynText || !(B - 2 < g.y && g.y < B + Math.min(38.0, hi + 8))) continue;
		const gx = (g.bbox[0] + g.bbox[2]) / 2;
		let bestDist = Infinity;
		let bestMeas: RawMeasure | null = null;
		for (const m of sysMs) {
			for (const e of m.events) {
				const d = Math.abs(e.x + 3 - gx);
				if (d < bestDist) {
					bestDist = d;
					bestMeas = m;
				}
			}
		}
		if (bestMeas && bestDist < 30) {
			bestMeas.marks.push({ kind: 'dyn', x: g.x, text: dynText });
		}
	}

	const notes = sysMs.flatMap((m) => m.events.filter((e) => e.kind === 'note'));
	if (notes.length > 0) {
		const maxNoteX = Math.max(...notes.map((e) => e.x));
		let j = 0;
		while (j + 1 < ccs.length) {
			const a = ccs[j]!;
			const b = ccs[j + 1]!;
			if (Math.abs(a.rect[2] - b.rect[0]) < 0.5) {
				const xa = a.rect[0];
				const xb = b.rect[2];
				let na = notes[0]!;
				let nb = notes[0]!;
				let da = Math.abs(na.x - xa);
				let db = Math.abs(nb.x - xb);
				for (const e of notes) {
					const d1 = Math.abs(e.x - xa);
					if (d1 < da) {
						da = d1;
						na = e;
					}
					const d2 = Math.abs(e.x - xb);
					if (d2 < db) {
						db = d2;
						nb = e;
					}
				}
				if (na !== nb) {
					(na.arcs ??= []).push(['start', nb.uid]);
					nb.arcId = nb.uid;
				} else if (xb > maxNoteX + 3) {
					(na.arcs ??= []).push(['start_open', null]);
				}
				j += 2;
			} else {
				j += 1;
			}
		}
	}

	for (const s of S) {
		if (
			role === 0 &&
			s.width > 0.3 &&
			(s.kind === 'll' || s.kind === 'lll') &&
			B - 50 < s.rect[1] &&
			s.rect[1] < B - 15
		) {
			const r = s.rect;
			const lab = T.filter(
				(t) =>
					t.font !== MUSIC && isDigitChar(t.ch) && Math.abs(t.y - r[3]) < 4 && r[0] - 2 < t.x && t.x < r[2],
			);
			sysMs
				.filter((m) => r[0] - 15 < m.x0 && m.x0 < r[2] - 10)
				.forEach((m, i) => {
					m.volta = lab.length > 0 ? lab[0]!.ch : '?';
					m.voltaContinued = i > 0;
				});
		}
	}

	keyBy.set(role, key);
	tsBy.set(role, timesig);
}

function assignTuplets(pageMeasures: RawMeasure[], threes: GlyphItem[]): void {
	if (pageMeasures.length === 0) return;
	const sysBs = [...new Set(pageMeasures.map((m) => m.sys))];
	for (const t of [...threes].sort((a, b) => a.x - b.x)) {
		const tx = (t.bbox[0] + t.bbox[2]) / 2;
		const perStaff: Array<{ mixedDur: boolean; vdist: number; best: RawNoteEvent[] }> = [];

		for (const sysB of sysBs) {
			const cands: RawNoteEvent[][] = [];
			for (const m of pageMeasures) {
				if (m.sys !== sysB || !(m.x0 - 2 < tx && tx < m.x1 + 2)) continue;
				const evs = m.events;
				for (let k = 0; k <= evs.length - 3; k++) {
					const w = evs.slice(k, k + 3);
					if (!w.some((e) => e.tuplet)) cands.push(w);
				}
			}
			if (cands.length === 0) continue;

			let best = cands[0]!;
			let bestScore: [number, number] = [Infinity, Infinity];
			for (const w of cands) {
				const mixed = new Set(w.map((e) => fracKey(e.dur))).size > 1 ? 1 : 0;
				const hdist = Math.abs((w[0]!.x + w[2]!.x) / 2 + 3 - tx);
				if (mixed < bestScore[0] || (mixed === bestScore[0] && hdist < bestScore[1])) {
					bestScore = [mixed, hdist];
					best = w;
				}
			}
			if (bestScore[1] > 40) continue;

			const lo = Math.min(...best.map((e) => e.ylo));
			const hi = Math.max(...best.map((e) => e.yhi));
			const vdist = lo <= t.y && t.y <= hi ? 0 : Math.min(Math.abs(t.y - lo), Math.abs(t.y - hi));
			perStaff.push({ mixedDur: bestScore[0] > 0, vdist, best });
		}

		if (perStaff.length === 0) continue;
		perStaff.sort((a, b) => Number(a.mixedDur) - Number(b.mixedDur) || a.vdist - b.vdist);
		const chosen = perStaff[0]!.best;
		const tupletCount = pageMeasures.reduce((acc, m) => acc + m.events.filter((e) => e.tuplet).length, 0);
		const tid = `p${pageMeasures[0]!.page}t${Math.floor(tupletCount / 3) + 1}`;
		for (const e of chosen) {
			e.tuplet = true;
			e.tupletId = tid;
			e.dur = mulFrac(e.dur, frac(2, 3));
		}
	}
}

function copyVoltas(measures: RawMeasure[], pi: number, sg: StaffInfo[]): void {
	if (sg.length < 2) return;
	const top = measures.filter((m) => m.page === pi + 1 && m.sys === sg[0]!.B);
	for (const st of sg.slice(1)) {
		for (const m of measures) {
			if (m.page === pi + 1 && m.sys === st.B) {
				const src = top.find((t) => Math.abs(t.x0 - m.x0) < 2);
				if (src?.volta) {
					m.volta = src.volta;
					m.voltaContinued = src.voltaContinued ?? false;
				}
			}
		}
	}
}

function isIgnoredScoreText(txt: string, meta: RawScoreMeta): boolean {
	return (
		txt === meta.title ||
		txt === meta.composer ||
		(Boolean(meta.title) && txt.startsWith(meta.title)) ||
		meta.parts.some((n) => txt === n || n.startsWith(txt))
	);
}

function attachTexts(
	page: PdfPageExtract,
	k: number,
	sysGroups: StaffInfo[][],
	measures: RawMeasure[],
	pi: number,
	meta: RawScoreMeta,
): void {
	const music = musicFontNames(page);
	for (const line of collectNonMusicLines(page, music)) {
		const bb: [number, number, number, number] = [
			line.bbox[0] / k,
			line.bbox[1] / k,
			line.bbox[2] / k,
			line.bbox[3] / k,
		];
		const rawTxt = line.text;
		if (!rawTxt || isAllDigits(rawTxt)) continue;
		const ttxt = rawTxt.includes('=')
			? '♩' + rawTxt.replaceAll(' ', '').replaceAll('q', '')
			: rawTxt.normalize('NFKC');
		if (isIgnoredScoreText(ttxt, meta)) continue;

		const tops = sysGroups.filter((sg) => sg[0]!.B - 60 < bb[3] && bb[3] < sg[0]!.B - 8);
		if (tops.length === 0) continue;
		let sg = tops[0]!;
		for (const g of tops) {
			if (g[0]!.B < sg[0]!.B) sg = g;
		}
		const cx = bb[0] + 3;
		for (const st of sg) {
			const cands = measures.filter((m) => m.page === pi + 1 && m.sys === st.B);
			if (cands.length === 0) continue;
			let tgt = cands.filter((m) => m.x0 - 3 <= cx && cx < m.x1);
			if (tgt.length === 0 && cx < cands[0]!.x0) tgt = [cands[0]!];
			if (tgt.length > 0) tgt[0]!.marks.push({ kind: 'text', x: cx, text: ttxt });
		}
	}
}

function attachLyrics(
	T: GlyphItem[],
	sysGroups: StaffInfo[][],
	measures: RawMeasure[],
	pi: number,
	meta: RawScoreMeta,
): void {
	const chars = T.filter(
		(g) =>
			g.size <= 11 &&
			Boolean(g.ch.trim()) &&
			g.c < 0xe000 &&
			!isDigitChar(g.ch) &&
			g.ch !== '=' &&
			g.ch !== '.' &&
			g.ch !== ':',
	).sort((a, b) => round1(a.y) - round1(b.y) || a.x - b.x);

	const lineRows: GlyphItem[][] = [];
	for (const g of chars) {
		const lastRow = lineRows[lineRows.length - 1];
		if (lastRow && Math.abs(lastRow[0]!.y - g.y) < 1.5) lastRow.push(g);
		else lineRows.push([g]);
	}

	const syllables: GlyphItem[][] = [];
	for (const row of lineRows) {
		row.sort((a, b) => a.x - b.x);
		let cur: GlyphItem[] = [];
		for (const g of row) {
			const prev = cur[cur.length - 1];
			if (prev && g.bbox[0] - prev.bbox[2] < Math.max(prev.size * 0.45, 3.5)) {
				cur.push(g);
			} else {
				if (cur.length > 0) syllables.push(cur);
				cur = [g];
			}
		}
		if (cur.length > 0) syllables.push(cur);
	}

	const words: Array<{ text: string; cx: number; y: number; x0: number }> = [];
	for (const grp of syllables) {
		const txt = grp
			.map((g) => g.ch)
			.join('')
			.normalize('NFKC')
			.trim();
		if (
			!txt ||
			isIgnoredScoreText(txt, meta) ||
			NON_LYRIC_WORDS.has(txt.toLowerCase()) ||
			txt.includes('=')
		) {
			continue;
		}
		const x0 = grp[0]!.bbox[0];
		const x1 = grp[grp.length - 1]!.bbox[2];
		words.push({ text: txt, cx: (x0 + x1) / 2, y: grp[0]!.y, x0 });
	}

	for (let si = 0; si < sysGroups.length; si++) {
		const sg = sysGroups[si]!;
		for (let ri = 0; ri < sg.length; ri++) {
			const st = sg[ri]!;
			const nextTop =
				ri + 1 < sg.length
					? sg[ri + 1]!.B - 20
					: si + 1 < sysGroups.length
						? sysGroups[si + 1]![0]!.B - 25
						: st.B + 42;
			const staffMs = measures.filter((m) => m.page === pi + 1 && m.sys === st.B);
			const noteCands = staffMs.flatMap((m) => m.events.filter((e) => e.kind === 'note'));
			if (staffMs.length === 0 || noteCands.length === 0) continue;

			const minX = staffMs[0]!.x0;
			const matched: Array<{ w: (typeof words)[number]; ev: RawNoteEvent }> = [];
			for (const w of words) {
				if (!(st.B + 3 < w.y && w.y < nextTop && w.x0 > minX)) continue;
				let nearest = noteCands[0]!;
				let bestDist = Math.abs(nearest.x + 3 - w.cx);
				for (const e of noteCands) {
					const d = Math.abs(e.x + 3 - w.cx);
					if (d < bestDist) {
						bestDist = d;
						nearest = e;
					}
				}
				if (bestDist <= 12) matched.push({ w, ev: nearest });
			}
			if (matched.length === 0) continue;

			const ys = matched.map((m) => m.w.y).sort((a, b) => a - b);
			const layers: number[] = [];
			for (const yv of ys) {
				if (layers.length === 0 || Math.abs(yv - layers[layers.length - 1]!) >= 4.0) {
					layers.push(yv);
				}
			}
			const prevSylByVerse = new Map<number, LyricEntry['syllabic']>();
			matched.sort((a, b) => a.w.y - b.w.y || a.w.cx - b.w.cx);
			for (const { w, ev } of matched) {
				let bestLayer = 0;
				let bestLayerDist = Infinity;
				for (let li = 0; li < layers.length; li++) {
					const d = Math.abs(layers[li]! - w.y);
					if (d < bestLayerDist) {
						bestLayerDist = d;
						bestLayer = li;
					}
				}
				const verse = bestLayer + 1;
				const raw = w.text;
				if (raw === '_') {
					(ev.lyrics ??= []).push({ verse, text: '', syllabic: 'single', extend: true });
					continue;
				}
				const prev = prevSylByVerse.get(verse) ?? 'single';
				let txt: string;
				let syl: LyricEntry['syllabic'];
				if (raw.endsWith('-')) {
					txt = raw.slice(0, -1);
					syl = prev === 'begin' || prev === 'middle' ? 'middle' : 'begin';
				} else {
					txt = raw;
					syl = prev === 'begin' || prev === 'middle' ? 'end' : 'single';
				}
				prevSylByVerse.set(verse, syl);
				(ev.lyrics ??= []).push({ verse, text: txt, syllabic: syl });
			}
		}
	}
}

function finishParts(measures: RawMeasure[]): void {
	const partNames = [...new Set(measures.map((m) => m.part))];
	for (const part of partNames) {
		const ms = measures.filter((m) => m.part === part);
		let last: string | null = null;
		ms.forEach((m, i) => {
			if (!m.volta) {
				last = null;
				return;
			}
			const previous = ms[i - 1];
			// 括弧跨行時，下一行的括弧沒有編號，而且前一小節沒有右反覆
			const wraps =
				m.volta === '?' &&
				last !== null &&
				previous !== undefined &&
				(previous.page !== m.page || previous.sys !== m.sys) &&
				previous.right !== 'repeat_end';
			if (m.voltaContinued || wraps) {
				delete m.volta;
				return;
			}
			if (m.volta === '?') {
				m.volta = last && isAllDigits(last) ? String(Number.parseInt(last, 10) + 1) : '1';
			}
			last = m.volta;
		});
		let no = 1;
		for (const m of ms) {
			m.no = no;
			no += m.multirest ?? 1;
		}
	}
}

function splitParts(measures: RawMeasure[]): Array<[string, RawMeasure[]]> {
	const names = [...new Set(measures.map((m) => m.part))];
	return names.map((name) => [name, measures.filter((m) => m.part === name)]);
}

function durationFields(ev: RawNoteEvent): [DurationValue, number] {
	let dur = ev.dur;
	if (ev.tuplet) dur = mulFrac(dur, frac(3, 2));
	const direct = DUR_STR[fracKey(dur)];
	if (direct) return direct;
	const base = ev.dotted ? mulFrac(dur, frac(2, 3)) : dur;
	const hit = DUR_STR[fracKey(base)];
	if (hit) return [hit[0], ev.dotted ? 1 : 0];
	return ['4', 0];
}

function parseTempoMark(marks: RawMark[]): { beat: string; bpm: number } | null {
	for (const mk of marks) {
		if (mk.kind === 'text') {
			const match = TEMPO_RE.exec(mk.text);
			if (match?.[1]) return { beat: 'quarter', bpm: Number.parseInt(match[1], 10) };
		}
	}
	return null;
}

function parseSectionMark(marks: RawMark[]): string | null {
	for (const mk of marks) {
		if (mk.kind === 'text') {
			const txt = mk.text.trim();
			if (SECTION_RE.test(txt)) return txt;
		}
	}
	return null;
}

function nearestEventIndex(events: RawNoteEvent[], x: number): number {
	if (events.length === 0) return 0;
	let bestIdx = 0;
	let bestDist = Math.abs(events[0]!.x - x);
	for (let i = 1; i < events.length; i++) {
		const d = Math.abs(events[i]!.x - x);
		if (d < bestDist) {
			bestDist = d;
			bestIdx = i;
		}
	}
	return bestIdx;
}

function assignPartSlurs(pmList: RawMeasure[]): {
	starts: Map<number, string[]>;
	ends: Map<number, string[]>;
} {
	const orderedNotes = pmList.flatMap((m) => m.events.filter((e) => e.kind === 'note'));
	const byArcId = new Map<number, RawNoteEvent>();
	for (const ev of orderedNotes) {
		if (ev.arcId !== undefined) byArcId.set(ev.arcId, ev);
	}
	const starts = new Map<number, string[]>();
	const ends = new Map<number, string[]>();
	let counter = 0;

	for (let idx = 0; idx < orderedNotes.length; idx++) {
		const ev = orderedNotes[idx]!;
		for (const [kind, targetId] of ev.arcs ?? []) {
			let targetEv: RawNoteEvent | undefined;
			if (kind === 'start' && targetId !== null) targetEv = byArcId.get(targetId);
			else if (kind === 'start_open' && idx + 1 < orderedNotes.length) targetEv = orderedNotes[idx + 1];
			if (!targetEv) continue;
			counter += 1;
			const sid = `s${counter}`;
			const sList = starts.get(ev.uid);
			if (sList) sList.push(sid);
			else starts.set(ev.uid, [sid]);
			const eList = ends.get(targetEv.uid);
			if (eList) eList.push(sid);
			else ends.set(targetEv.uid, [sid]);
		}
	}
	return { starts, ends };
}

function convertMeasureEvents(
	m: RawMeasure,
	slurStarts: Map<number, string[]>,
	slurEnds: Map<number, string[]>,
): NoteEvent[] {
	const kalt = keyAlter(m.key);
	const accState = new Map<number, number>();
	const out: NoteEvent[] = [];

	for (const e of m.events) {
		const [duration, dots] = durationFields(e);
		const tuplet = e.tuplet ? { actual: 3, normal: 2, id: e.tupletId ?? '' } : null;
		const articulations = [...e.arts];
		if (e.kind === 'rest') {
			out.push(createNoteEvent({ type: 'rest', duration, dots, tuplet, articulations }));
			continue;
		}
		const pitches: CanonicalPitch[] = [];
		const evAcc = e.acc ?? {};
		for (const st of e.steps ?? []) {
			const d = 30 + st;
			if (st in evAcc) accState.set(d, evAcc[st]!);
			const letterIdx = ((d % 7) + 7) % 7;
			const alter = accState.get(d) ?? kalt[letterIdx] ?? 0;
			pitches.push({
				step: LETTERS[letterIdx]!,
				octave: Math.floor(d / 7),
				alter,
			});
		}
		out.push(
			createNoteEvent({
				type: pitches.length > 1 ? 'chord' : 'note',
				duration,
				dots,
				pitches,
				tuplet,
				articulations,
				ornaments: [...e.ornaments],
				tremolo: e.trem ?? 0,
				lyrics: (e.lyrics ?? []).map((ly) => ({ ...ly })),
				slurStart: slurStarts.get(e.uid) ?? [],
				slurEnd: slurEnds.get(e.uid) ?? [],
				grace: Boolean(e.grace),
			}),
		);
	}
	return out;
}

function blankRestMeasure(no: number, ts: [number, number]): PartMeasure {
	const beatDur = frac(ts[0] * 4, ts[1]);
	const [duration, dots] = DUR_STR[fracKey(beatDur)] ?? ['1', 0];
	return createEmptyMeasure(no, { rest: { duration, dots }, sysBreak: false });
}

function measuresToProject(measures: RawMeasure[], meta: RawScoreMeta, sourceName: string): JianpuProject {
	const partsRaw = splitParts(measures);
	let totalMeasures = 0;
	for (const [, pm] of partsRaw) {
		const last = pm[pm.length - 1];
		if (last) {
			totalMeasures = Math.max(totalMeasures, (last.no ?? 1) + (last.multirest ?? 1) - 1);
		}
	}

	const skelByNo = new Map<number, RawMeasure>();
	const endBarByNo = new Map<number, string>();
	for (const [, pm] of partsRaw) {
		for (const m of pm) {
			const no = m.no ?? 1;
			const span = m.multirest ?? 1;
			const cur = skelByNo.get(no);
			if (!cur || (cur.multirest !== undefined && m.multirest === undefined)) {
				skelByNo.set(no, m);
			}
			const endNo = no + span - 1;
			if (!endBarByNo.has(endNo) || span === 1) {
				endBarByNo.set(endNo, m.right);
			}
		}
	}

	const globalMeasures: GlobalMeasure[] = [];
	let curTime: [number, number] = [4, 4];
	let curKey = 0;
	for (let no = 1; no <= totalMeasures; no++) {
		const src = skelByNo.get(no);
		let tempo: { beat: string; bpm: number } | null = null;
		let section: string | null = null;
		let barLeft: BarLineLeft = 'normal';
		let volta: string | null = null;
		if (src) {
			curTime = [src.ts[0], src.ts[1]];
			curKey = src.key;
			tempo = parseTempoMark(src.marks);
			section = parseSectionMark(src.marks);
			barLeft = src.left === 'repeat_start' ? 'repeatStart' : 'normal';
			volta = src.volta ?? null;
		}
		const rawRight = endBarByNo.get(no) ?? 'bar';
		const barRight: BarLineRight =
			rawRight === 'thinthick' && no === totalMeasures ? 'final' : (BAR_RIGHT_MAP[rawRight] ?? 'normal');
		globalMeasures.push({
			no,
			time: [curTime[0], curTime[1]],
			key: curKey,
			tempo,
			barLeft,
			barRight,
			volta,
			section,
		});
	}

	const usedPartIds = new Set<string>();
	const partsOut: Part[] = partsRaw.map(([name, pm], idx) => {
		const { starts, ends } = assignPartSlurs(pm);
		const partMeasures: PartMeasure[] = [];
		let prevSysKey = '';
		for (const m of pm) {
			const no = m.no ?? 1;
			const mRest = m.multirest ?? null;
			const curSysKey = `${m.page}:${m.sys}`;
			const sysBreak = prevSysKey !== '' && curSysKey !== prevSysKey;
			prevSysKey = curSysKey;

			const dynamics = m.marks
				.filter((mk) => mk.kind === 'dyn')
				.map((mk) => ({ at: nearestEventIndex(m.events, mk.x), text: mk.text }));

			const texts: PartMeasure['texts'] = [];
			for (const mk of m.marks) {
				if (mk.kind !== 'text') continue;
				const txt = mk.text.trim();
				if (!txt || TEMPO_RE.test(txt) || SECTION_RE.test(txt) || VOLTA_TXT_RE.test(txt)) {
					continue;
				}
				texts.push({
					at: nearestEventIndex(m.events, mk.x),
					text: txt,
					class: 'expression',
				});
			}

			const events =
				mRest === null ? convertMeasureEvents(m, starts, ends) : blankRestMeasure(no, m.ts).voices[0]!.events;

			partMeasures.push({
				no,
				multiRest: mRest,
				voices: [{ events }],
				dynamics,
				texts,
				sysBreak,
			});
			if (mRest !== null && mRest > 1) {
				for (let extraNo = no + 1; extraNo < no + mRest; extraNo++) {
					partMeasures.push(blankRestMeasure(extraNo, m.ts));
				}
			}
		}

		return createPart({
			id: slugPartId(name, idx, usedPartIds),
			name,
			clef: pm.find((m) => m.clef)?.clef,
			measures: partMeasures,
		});
	});
	for (const upper of meta.grandStaves) {
		groupImportedStaves(
			partsOut,
			partsRaw.findIndex(([name]) => name === meta.parts[upper]),
		);
	}

	return buildJianpuProject({
		meta: {
			title: meta.title || '',
			composer: meta.composer || '',
			source: sourceName,
			sourceApp: 'Encore',
		},
		globalMeasures,
		parts: partsOut,
		styles: DEFAULT_ENCORE_STYLES,
	});
}

/** 將由 PDF 擷取的純資料結構解析並轉換為 `jianpu-project` v1 專案檔。 */
export function parseEncorePdfExtractToProject(
	doc: PdfDocumentExtract,
	sourceName = 'score.pdf',
): JianpuProject {
	if (!doc.pages || doc.pages.length === 0) {
		throw new UnsupportedScoreError('PDF 沒有任何頁面。');
	}
	const meta = readPdfMeta(doc);

	let hasAnastasia = false;
	for (const page of doc.pages) {
		const music = musicFontNames(page);
		const gs = extractGlyphs(page, music).slice(0, 400);
		if (gs.some((g) => g.font === MUSIC)) {
			hasAnastasia = true;
			break;
		}
	}
	if (!hasAnastasia) {
		const page0 = doc.pages[0]!;
		const hasAnyNonSpace = page0.chars.some((ch) => Boolean(ch.c.trim()));
		if (!hasAnyNonSpace && page0.hasImages) {
			throw new UnsupportedScoreError('這是掃描／圖片檔，沒有可讀取的音符資料。');
		}
		if (doc.creator.includes('Finale')) {
			throw new UnsupportedScoreError('這是 Finale 輸出的 PDF（目前只支援 Encore）。');
		}
		throw new UnsupportedScoreError('不是 Encore 輸出的五線譜 PDF（可能是其他打譜軟體，或本身已是簡譜）。');
	}

	const measures: RawMeasure[] = [];
	const keyBy = new Map<number, number>();
	const tsBy = new Map<number, [number, number]>();
	let roles: string[] = [];
	let uidSeq = 1;
	const nextUid = (): number => uidSeq++;

	for (let pi = 0; pi < doc.pages.length; pi++) {
		const page = doc.pages[pi]!;
		const music = musicFontNames(page);
		const G = extractGlyphs(page, music);
		const k = pageScale(G);
		scaleGlyphs(G, k);
		const A = G.filter(isStaffSymbol);
		const T = G.filter((g) => !isStaffSymbol(g));
		const S = extractStrokes(page, k);
		const beams = extractPolyBeams(
			page,
			S.filter((s) => s.kind === 'cc').map((s) => s.rawRect),
			k,
		);
		const staves = findStaves(A);
		if (staves.length === 0) continue;

		const sysGroups = groupSystems(A, staves);
		if (pi === 0) {
			const first = staffNames(T, sysGroups[0]!);
			roles = first.names;
			meta.parts = roles;
			meta.grandStaves = first.grandStaves;
		}
		for (const sg of sysGroups) {
			if (sg.length !== roles.length) {
				throw new UnsupportedScoreError(
					`第 ${pi + 1} 頁有系統的譜表數（${sg.length} 行）和第一個系統（${roles.length} 行）不同；目前不支援隱藏空白譜表的排版。`,
				);
			}
		}

		for (const sg of sysGroups) {
			for (let role = 0; role < sg.length; role++) {
				parseStaff(sg[role]!, staves, A, T, S, beams, pi, role, roles[role]!, keyBy, tsBy, measures, nextUid);
			}
			copyVoltas(measures, pi, sg);
		}
		assignTuplets(
			measures.filter((m) => m.page === pi + 1),
			A.filter((g) => g.c === 0xa3),
		);
		attachTexts(page, k, sysGroups, measures, pi, meta);
		attachLyrics(T, sysGroups, measures, pi, meta);
	}

	finishParts(measures);
	meta.instrument = roles.length === 1 ? (roles[0] ?? '') : [...new Set(roles)].join('、');
	return measuresToProject(measures, meta, sourceName);
}
