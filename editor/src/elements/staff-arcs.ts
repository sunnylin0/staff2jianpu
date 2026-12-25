/** 五線譜的連結線與圓滑線：配對兩端的音符，並決定每一行弧線的位置。 */
import { eventQuarterBeats } from '../theory';
import type { CanonicalPitch, NoteEvent, PartMeasure } from '../types';
import type { MarkBox } from './marks';
import type { StaffMarkInput } from './staff-marks';

/** 弧線端點的音符；倚音的端點改記在所依附的主音。 */
export interface ArcPoint {
	measureNo: number;
	voiceIndex: number;
	eventIndex: number;
}

export interface StaffArc {
	/** 圓滑線的 ID；連結線為 `null`。 */
	slurId: string | null;
	start: ArcPoint | null;
	end: ArcPoint | null;
	/** 選取用的起點；倚音保留原本的事件。 */
	anchor: ArcPoint;
	/** 連結線兩端相同音高的音符頭，由低到高的索引；空陣列時改畫在音符外側。 */
	headPairs: Array<[number, number]>;
}

export type ArcSide = 'above' | 'below';

/** 一段弧線；`rise` 為控制點與兩端連線的距離，往上為負。 */
export interface ArcCurve {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
	rise: number;
}

/** 同一行、同一條線的弧線，高度以第一線為 0；和弦的連結線有好幾段。 */
export interface PlacedStaffArc {
	arc: StaffArc;
	curves: ArcCurve[];
}

const STEP_ORDER = 'CDEFGAB';
const STEP_SEMITONES = [0, 2, 4, 5, 7, 9, 11];
const staffPosition = (p: CanonicalPitch): number => p.octave * 7 + STEP_ORDER.indexOf(p.step);
const semitone = (p: CanonicalPitch): number =>
	p.octave * 12 + STEP_SEMITONES[STEP_ORDER.indexOf(p.step)]! + p.alter;

/** 找出兩個和弦中音高相同的音符頭；拼法不同但同音高的也算。 */
function matchHeads(from: NoteEvent, to: NoteEvent): Array<[number, number]> {
	const sorted = (ev: NoteEvent): CanonicalPitch[] =>
		[...ev.pitches].sort((a, b) => staffPosition(a) - staffPosition(b));
	const targets = sorted(to);
	return sorted(from).flatMap((pitch, i): Array<[number, number]> => {
		const same = targets.findIndex(
			(p) => staffPosition(p) === staffPosition(pitch) && p.alter === pitch.alter,
		);
		const j = same >= 0 ? same : targets.findIndex((p) => semitone(p) === semitone(pitch));
		return j >= 0 ? [[i, j]] : [];
	});
}

interface TimedPoint {
	point: ArcPoint;
	anchor: ArcPoint;
	/** 先後順序：小節在前，再比小節內的起拍。 */
	order: [number, number];
}

const isBefore = (a: TimedPoint, b: TimedPoint): boolean =>
	a.order[0] < b.order[0] || (a.order[0] === b.order[0] && a.order[1] < b.order[1]);

/** 倚音沒有自己的拍點，端點移到後面的主音；小節最後的倚音移到前面的主音。 */
function mainEventIndex(events: readonly NoteEvent[], index: number): number {
	const next = events.findIndex((ev, i) => i >= index && !ev.grace);
	return next >= 0 ? next : events.map((ev) => !ev.grace).lastIndexOf(true);
}

/** 每個聲部的連結線接到同一或下一小節的下一個音。 */
function collectTies(measures: readonly PartMeasure[]): StaffArc[] {
	const arcs: StaffArc[] = [];
	const pending = new Map<number, { arc: StaffArc; event: NoteEvent; measureIndex: number }>();
	measures.forEach((measure, measureIndex) => {
		measure.voices.forEach(({ events }, voiceIndex) => {
			events.forEach((event, eventIndex) => {
				if (event.grace || event.type === 'rest') return;
				const point = { measureNo: measure.no, voiceIndex, eventIndex };
				const open = pending.get(voiceIndex);
				if (open && measureIndex - open.measureIndex <= 1) {
					open.arc.end = point;
					open.arc.headPairs = matchHeads(open.event, event);
				}
				pending.delete(voiceIndex);
				if (!event.tieStart) return;
				const arc: StaffArc = {
					slurId: null,
					start: point,
					end: null,
					anchor: point,
					headPairs: event.pitches.map((_, i) => [i, i]),
				};
				arcs.push(arc);
				pending.set(voiceIndex, { arc, event, measureIndex });
			});
		});
	});
	return arcs;
}

/** 依 ID 配對圓滑線；同一 ID 重複使用時，每個起點接到之後最近的終點。 */
function collectSlurs(measures: readonly PartMeasure[]): StaffArc[] {
	const byId = new Map<string, { starts: TimedPoint[]; ends: TimedPoint[] }>();
	measures.forEach((measure, measureIndex) => {
		measure.voices.forEach(({ events }, voiceIndex) => {
			let onset = 0;
			events.forEach((event, eventIndex) => {
				const main = mainEventIndex(events, eventIndex);
				if (main >= 0) {
					const base = { measureNo: measure.no, voiceIndex };
					const timed: TimedPoint = {
						point: { ...base, eventIndex: main },
						anchor: { ...base, eventIndex },
						order: [measureIndex, onset],
					};
					const entryOf = (id: string): { starts: TimedPoint[]; ends: TimedPoint[] } => {
						const entry = byId.get(id) ?? { starts: [], ends: [] };
						byId.set(id, entry);
						return entry;
					};
					for (const id of event.slurStart) entryOf(id).starts.push(timed);
					for (const id of event.slurEnd) entryOf(id).ends.push(timed);
				}
				if (!event.grace) onset += eventQuarterBeats(event);
			});
		});
	});
	const byTime = (a: TimedPoint, b: TimedPoint): number => (isBefore(a, b) ? -1 : isBefore(b, a) ? 1 : 0);
	return [...byId].flatMap(([slurId, { starts, ends }]) => {
		starts.sort(byTime);
		ends.sort(byTime);
		const paired = starts.map((start, i): StaffArc | null => {
			const next = starts[i + 1];
			const index = ends.findIndex((end) => isBefore(start, end) && !(next && isBefore(next, end)));
			const end = index >= 0 ? ends.splice(index, 1)[0]! : null;
			// 只連到自己主音的倚音，已由倚音的小弧線表示
			const graceEnd = ends.findIndex((e) => !isBefore(e, start) && !isBefore(start, e));
			if (!end && graceEnd >= 0) {
				ends.splice(graceEnd, 1);
				return null;
			}
			return { slurId, start: start.point, end: end?.point ?? null, anchor: start.anchor, headPairs: [] };
		});
		const orphans = ends.map((end): StaffArc => ({
			slurId,
			start: null,
			end: end.point,
			anchor: end.anchor,
			headPairs: [],
		}));
		return [...paired.filter((arc) => arc !== null), ...orphans];
	});
}

/** 列出一個分部所有的連結線與圓滑線。 */
export function collectStaffArcs(measures: readonly PartMeasure[]): StaffArc[] {
	return [...collectTies(measures), ...collectSlurs(measures)];
}

/** 弧線各部分的尺寸，單位為譜線間距。 */
const ARC = {
	gap: 0.45,
	/** 連音數字的上緣高於音符範圍的估計值，圓滑線要再多讓開。 */
	tupletGap: 0.6,
	tieGap: 0.15,
	tieLift: 0.4,
	minRise: 1.1,
	maxTieRise: 2,
	maxSlurRise: 3,
	/** 為了讓開中間的音符，最多可彎到這個高度，不夠時整條往外移。 */
	maxClearRise: 6,
	/** 換行後接續的線段，以及缺少另一端的線至少這麼長。 */
	minOpenLength: 2.5,
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** 曲線在比例 `t` 的高度；控制點在三等分處，因此水平位置與 `t` 成正比。 */
const curveY = ({ y0, y1, rise }: ArcCurve, t: number): number => y0 + (y1 - y0) * t + 3 * rise * t * (1 - t);

const CURVE_SAMPLES = 10;

/** 將曲線切成小段的外框，供其他弧線與記號避開。 */
function curveBoxes(curve: ArcCurve): MarkBox[] {
	return Array.from({ length: CURVE_SAMPLES }, (_, i) => {
		const [t0, t1] = [i / CURVE_SAMPLES, (i + 1) / CURVE_SAMPLES];
		const ys = [curveY(curve, t0), curveY(curve, t1)];
		const xAt = (t: number): number => curve.x0 + (curve.x1 - curve.x0) * t;
		return { left: xAt(t0), right: xAt(t1), top: Math.min(...ys), bottom: Math.max(...ys) };
	});
}

/** 加高往上彎的弧線，使它越過中間的音符與較短的弧線。 */
function clearObstacles(curve: ArcCurve, obstacles: readonly MarkBox[], space: number): ArcCurve {
	const width = curve.x1 - curve.x0;
	const points = obstacles
		.filter((box) => box.right > curve.x0 && box.left < curve.x1)
		.flatMap((box) =>
			[box.left, (box.left + box.right) / 2, box.right].map((x) => ({
				t: clamp((x - curve.x0) / width, 0, 1),
				limit: box.top - ARC.gap * space,
			})),
		);
	const chordY = (t: number): number => curve.y0 + (curve.y1 - curve.y0) * t;
	const needed = points
		.filter(({ t }) => t > 0.1 && t < 0.9)
		.map(({ t, limit }) => (chordY(t) - limit) / (3 * t * (1 - t)));
	const base = -curve.rise;
	const rise = -Math.max(base, Math.min(Math.max(0, ...needed), width * 0.6, ARC.maxClearRise * space));
	const lift = Math.max(0, ...points.map(({ t, limit }) => curveY({ ...curve, rise }, t) - limit));
	return { ...curve, y0: curve.y0 - lift, y1: curve.y1 - lift, rise };
}

const flipBox = (box: MarkBox): MarkBox => ({ ...box, top: -box.bottom, bottom: -box.top });
const flipCurve = (c: ArcCurve): ArcCurve => ({ ...c, y0: -c.y0, y1: -c.y1, rise: -c.rise });

/** 符桿朝上時為真；沒有符桿的音符依音高判斷原本會朝哪一邊。 */
function pointsUp({ box }: StaffMarkInput, staffHeight: number): boolean {
	const ys = box.heads.map((head) => head.y);
	const middle = ys.reduce((sum, y) => sum + y, 0) / ys.length;
	return box.stem ? box.stem.top < Math.min(...ys) : middle > -staffHeight / 2;
}

export interface ArcLineOptions {
	/** 這一行的第一個與最後一個小節。 */
	firstNo: number;
	lastNo: number;
	/** 小節內容的左緣與右緣，換行的弧線由此接續。 */
	left: number;
	right: number;
	staffHeight: number;
	/** 該小節是否有兩個以上的聲部；有的話第一聲部往上彎，其餘往下。 */
	isPolyphonic: (measureNo: number) => boolean;
	/** 各弧線在前一行決定的方向；換行後沿用，並記錄這一行新決定的方向。 */
	sides: Map<StaffArc, ArcSide>;
}

/**
 * 決定一行中所有弧線的位置，兩端對齊共用拍點。
 *
 * @param notes 整行的音符與休止符
 * @returns 弧線，以及上下兩側被占用的範圍（高度以第一線為 0）
 */
export function placeStaffArcs(
	arcs: readonly StaffArc[],
	notes: readonly StaffMarkInput[],
	{ firstNo, lastNo, left, right, staffHeight, isPolyphonic, sides }: ArcLineOptions,
): { placed: PlacedStaffArc[]; occupied: Record<ArcSide, MarkBox[]> } {
	const space = staffHeight / 4;
	const occupied: Record<ArcSide, MarkBox[]> = { above: [], below: [] };
	const keyOf = ({ measureNo, voiceIndex, eventIndex }: ArcPoint): string =>
		`${measureNo}:${voiceIndex}:${eventIndex}`;
	const noteOf = new Map(notes.map((note) => [keyOf(note), note]));
	const openLength = ARC.minOpenLength * space;

	/** 這一行要畫的範圍；`from`、`to` 為 `null` 表示接到行首或行尾。 */
	const segments = arcs.flatMap((arc) => {
		const { start, end } = arc;
		const startsHere = start !== null && start.measureNo >= firstNo && start.measureNo <= lastNo;
		const endsHere = end !== null && end.measureNo >= firstNo && end.measureNo <= lastNo;
		const passes = start !== null && end !== null && start.measureNo < firstNo && end.measureNo > lastNo;
		if (!startsHere && !endsHere && !passes) return [];
		const from = startsHere ? noteOf.get(keyOf(start)) : null;
		const to = endsHere ? noteOf.get(keyOf(end)) : null;
		if (from === undefined || to === undefined) return [];
		// 缺少另一端時只畫一小段
		const x0 =
			from?.centerX ??
			(start ? Math.min(left, to ? to.centerX - openLength : left) : to!.centerX - openLength);
		const x1 = to?.centerX ?? (end ? Math.max(right - ARC.gap * space, x0 + space) : x0 + openLength);
		return [{ arc, from, to, x0, x1 }];
	});

	const sideOf = ({ arc, from, x0, x1 }: (typeof segments)[number]): ArcSide => {
		const known = sides.get(arc);
		if (known) return known;
		const voice = (arc.start ?? arc.end!).voiceIndex;
		const isTie = arc.slurId === null && arc.headPairs.length > 0;
		const covered =
			isTie && from
				? [from]
				: notes.filter((n) => n.voiceIndex === voice && n.centerX >= x0 - 0.01 && n.centerX <= x1 + 0.01);
		const pitched = covered.filter((n) => n.box.heads.length > 0 && n.event.type !== 'rest');
		const side: ArcSide = covered.some((n) => isPolyphonic(n.measureNo))
			? voice === 0
				? 'above'
				: 'below'
			: pitched.length > 0 && pitched.every((n) => pointsUp(n, staffHeight))
				? 'below'
				: 'above';
		sides.set(arc, side);
		return side;
	};
	const add = (curve: ArcCurve): ArcCurve => {
		const side = curve.rise < 0 ? 'above' : 'below';
		occupied[side].push(...curveBoxes(curve));
		return curve;
	};

	const placeTie = (segment: (typeof segments)[number]): ArcCurve[] => {
		const { arc, from, to } = segment;
		const side = sideOf(segment);
		const count = arc.headPairs.length;
		return arc.headPairs.flatMap(([i, j], order): ArcCurve[] => {
			const head = from?.box.heads[i];
			const target = to?.box.heads[j];
			if (!head && !target) return [];
			// 單一聲部的和弦，上半往上彎、下半往下彎
			const measureNo = (from ?? to)!.measureNo;
			const middle = (count - 1) / 2;
			const own = order === middle || isPolyphonic(measureNo) ? side : order > middle ? 'above' : 'below';
			const sign = own === 'above' ? -1 : 1;
			const tieGap = ARC.tieGap * space;
			let x0 = head
				? (from!.event.dots > 0 ? Math.max(head.right, from!.box.right) : head.right) + tieGap
				: null;
			let x1 = target ? target.left - tieGap : null;
			let lift = ARC.tieLift * space;
			if (x0 !== null && x1 !== null && x1 - x0 < 1.5 * space) {
				// 距離太短時改從音符頭正上方或正下方連過去
				x0 = (head!.left + head!.right) / 2;
				x1 = (target!.left + target!.right) / 2;
				lift = 0.8 * space;
			}
			x0 ??= arc.start ? Math.min(left, x1! - openLength) : x1! - openLength;
			x1 ??= arc.end ? Math.max(right - tieGap, x0 + space) : x0 + openLength;
			const y0 = (head ?? target)!.y + sign * lift;
			const y1 = (target ?? head)!.y + sign * lift;
			const rise = sign * clamp((x1 - x0) * 0.16, ARC.minRise * space, ARC.maxTieRise * space);
			return [add({ x0, y0, x1, y1, rise })];
		});
	};

	const placeSlur = (segment: (typeof segments)[number]): ArcCurve[] => {
		const { arc, from, to, x0, x1 } = segment;
		if (x1 - x0 < 0.01) return [];
		const side = sideOf(segment);
		// 往下彎的弧線以上下翻轉的座標計算
		const boxOf = (note: StaffMarkInput): MarkBox => (side === 'above' ? note.box : flipBox(note.box));
		const voices = [arc.start?.voiceIndex, arc.end?.voiceIndex];
		const between = notes
			.filter((n) => n !== from && n !== to && voices.includes(n.voiceIndex))
			.filter((n) => n.centerX > x0 && n.centerX < x1)
			.map((n) => {
				const box = boxOf(n);
				return n.event.tuplet ? { ...box, top: box.top - ARC.tupletGap * space } : box;
			});
		const edge = (note: StaffMarkInput | null): number | null =>
			note ? boxOf(note).top - ARC.gap * space : null;
		const outer =
			Math.min(...between.map((box) => box.top), side === 'above' ? -staffHeight : 0) - ARC.gap * space;
		const y0 = edge(from) ?? edge(to) ?? outer;
		const y1 = edge(to) ?? y0;
		const rise = -clamp((x1 - x0) * 0.16, ARC.minRise * space, ARC.maxSlurRise * space);
		const arcsOnSide = side === 'above' ? occupied.above : occupied.below.map(flipBox);
		const curve = clearObstacles({ x0, y0, x1, y1, rise }, [...between, ...arcsOnSide], space);
		return [add(side === 'above' ? curve : flipCurve(curve))];
	};

	// 連結線貼著音符頭先畫；圓滑線由短到長，外層才會包住內層
	const isTie = ({ arc }: (typeof segments)[number]): boolean =>
		arc.slurId === null && arc.headPairs.length > 0;
	const slurs = segments.filter((s) => !isTie(s)).sort((a, b) => a.x1 - a.x0 - (b.x1 - b.x0));
	const placed = [
		...segments.filter(isTie).map((s) => ({ arc: s.arc, curves: placeTie(s) })),
		...slurs.map((s) => ({ arc: s.arc, curves: placeSlur(s) })),
	];
	return { placed: placed.filter(({ curves }) => curves.length > 0), occupied };
}

/** 弧線中央的粗細，單位為譜線間距。 */
const ARC_THICKNESS = 0.22;

/** 繪製中間粗、兩端細的弧線，並加上寬版透明點擊熱區。 */
export function renderArcCurve({ x0, y0, x1, y1, rise }: ArcCurve, offsetY: number, space: number): string {
	const n = (value: number): string => value.toFixed(1);
	const [xa, xb] = [x0 + (x1 - x0) / 3, x1 - (x1 - x0) / 3];
	const [ya, yb] = [offsetY + y0 + (y1 - y0) / 3, offsetY + y1 - (y1 - y0) / 3];
	const outer = `M ${n(x0)} ${n(offsetY + y0)} C ${n(xa)} ${n(ya + rise)} ${n(xb)} ${n(yb + rise)} ${n(x1)} ${n(offsetY + y1)}`;
	const inner = rise - Math.sign(rise) * ((ARC_THICKNESS * space * 4) / 3);
	const back = `C ${n(xb)} ${n(yb + inner)} ${n(xa)} ${n(ya + inner)} ${n(x0)} ${n(offsetY + y0)} Z`;
	return (
		`<path d="${outer}" fill="none" stroke="transparent" stroke-width="9" />` +
		`<path d="${outer} ${back}" fill="#111" stroke="#111" stroke-width="0.4" stroke-linejoin="round" />`
	);
}
