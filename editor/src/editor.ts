import { normalizeChordName } from './chord-name';
import { measureBeats } from './jianpu';
import { partViewIndices } from './grand-staff';
import {
	clampBarlineShift,
	mergeFactors,
	renumberFactors,
	resetFactors,
	shiftedFactors,
	type InnerBarline,
	type MeasureWidthFactors,
} from './measure-widths';
import { renumberLineStarts, type LineStarts } from './line-starts';
import { splitRestsAround } from './measure-clipboard';
import { fillRestSpans } from './skeleton-align';
import { createNoteEvent, createRestEvent } from './project-builder';
import { clampFinite, resolveLayout } from './styles';
import {
	STEPS,
	jianpuToCanonicalPitch,
	keyAlter,
	pitchToJianpu,
	removePartJianpuKeySegment,
	resolveJianpuKey,
	inferClef,
	resolveClef,
} from './theory';
import type {
	Clef,
	Notation,
	BarLineLeft,
	BarLineRight,
	CanonicalPitch,
	DurationValue,
	GlobalMeasure,
	JianpuKeySegment,
	JianpuProject,
	LyricEntry,
	MetaField,
	NoteEvent,
	Offset2D,
	Part,
	PartMeasure,
} from './types';

export type EditorSelection =
	| {
			kind: 'pitch';
			partIdx: number;
			measureNo: number;
			voiceIdx: number;
			eventIdx: number;
			pitchIdx: number;
			range?: number[];
			wholeEvent?: boolean;
			anchorIdx?: number;
	  }
	| { kind: 'key'; partIdx: number; measureNo: number }
	| {
			kind: 'technique';
			partIdx: number;
			measureNo: number;
			voiceIdx: number;
			eventIdx: number;
			index: number;
	  }
	| {
			kind: 'articulation';
			partIdx: number;
			measureNo: number;
			voiceIdx: number;
			eventIdx: number;
			attr: string;
	  }
	| { kind: 'tie'; partIdx: number; measureNo: number; voiceIdx: number; eventIdx: number }
	| { kind: 'chordName'; partIdx: number; measureNo: number; voiceIdx: number; eventIdx: number }
	| { kind: 'slur'; partIdx: number; slurId: string }
	| {
			kind: 'lyric';
			partIdx: number;
			measureNo: number;
			voiceIdx: number;
			eventIdx: number;
			verse: number;
	  }
	| { kind: 'barline'; partIdx: number; measureNo: number; side: 'left' | 'right' }
	| { kind: 'measureNo'; partIdx: number; measureNo: number }
	| { kind: 'meta'; partIdx: number; field: MetaField; measureNo?: number }
	| {
			kind: 'text';
			partIdx: number;
			measureNo: number;
			source: 'dynamics' | 'measureText' | 'inserted';
			index: number;
	  };

export interface BeatValidationIssue {
	measureNo: number;
	expectedBeats: number;
	actualBeats: number;
	diffBeats: number;
	label: string;
}

const DURATION_ORDER: DurationValue[] = ['64', '32', '16', '8', '4', '2', '1'];

/** 管理多步復原（Ctrl+Z）與重做（Ctrl+Y）專案快照堆疊。 */
export class EditorHistory {
	private undoStack: JianpuProject[] = [];
	private redoStack: JianpuProject[] = [];
	private readonly maxDepth: number;

	constructor(maxDepth = 100) {
		this.maxDepth = maxDepth;
	}

	/** 於套用修改前壓入目前狀態快照，並清空重做佇列。 */
	record(snapshot: JianpuProject): void {
		this.undoStack.push(structuredClone(snapshot));
		if (this.undoStack.length > this.maxDepth) this.undoStack.shift();
		this.redoStack = [];
	}

	get canUndo(): boolean {
		return this.undoStack.length > 0;
	}

	get canRedo(): boolean {
		return this.redoStack.length > 0;
	}

	/** 復原至上一個快照並將目前狀態存入重做堆疊。 */
	undo(current: JianpuProject): JianpuProject | null {
		const prev = this.undoStack.pop();
		if (!prev) return null;
		this.redoStack.push(structuredClone(current));
		return prev;
	}

	/** 重做下一個已復原之快照。 */
	redo(current: JianpuProject): JianpuProject | null {
		const next = this.redoStack.pop();
		if (!next) return null;
		this.undoStack.push(structuredClone(current));
		return next;
	}

	clear(): void {
		this.undoStack = [];
		this.redoStack = [];
	}
}

function getMeasureContext(
	project: JianpuProject,
	partIdx: number,
	measureNo: number,
): { part: Part; gm: GlobalMeasure; pm: PartMeasure } | null {
	const part = project.parts[partIdx];
	const gm = project.global.measures.find((m) => m.no === measureNo);
	const pm = part?.measures.find((m) => m.no === measureNo);
	if (!part || !gm || !pm) return null;
	return { part, gm, pm };
}

function getTargetVoice(
	project: JianpuProject,
	sel: Extract<EditorSelection, { voiceIdx: number; eventIdx: number }>,
): { part: Part; gm: GlobalMeasure; pm: PartMeasure; events: NoteEvent[] } | null {
	const ctx = getMeasureContext(project, sel.partIdx, sel.measureNo);
	const voice = ctx?.pm.voices[sel.voiceIdx];
	if (!ctx || !voice) return null;
	return { ...ctx, events: voice.events };
}

function getTargetEvent(
	project: JianpuProject,
	sel: Extract<EditorSelection, { voiceIdx: number; eventIdx: number }>,
): { part: Part; gm: GlobalMeasure; pm: PartMeasure; events: NoteEvent[]; ev: NoteEvent } | null {
	const vCtx = getTargetVoice(project, sel);
	const ev = vCtx?.events[sel.eventIdx];
	if (!vCtx || !ev) return null;
	return { ...vCtx, ev };
}

function nextSlurId(part: Part, measureNo: number, eventIdx: number): string {
	const used = new Set<string>();
	for (const pm of part.measures) {
		for (const v of pm.voices) {
			for (const ev of v.events) {
				ev.slurStart.forEach((id) => used.add(id));
				ev.slurEnd.forEach((id) => used.add(id));
			}
		}
	}
	let seq = 1;
	while (used.has(`slur-${measureNo}-${eventIdx}-${seq}`)) seq += 1;
	return `slur-${measureNo}-${eventIdx}-${seq}`;
}

function cleanupOrphanedSlursAndTuplets(
	part: Part,
	events: NoteEvent[],
	removedSlurIds: Set<string>,
	removedTupletIds: Set<string>,
): void {
	if (removedSlurIds.size > 0) {
		for (const pm of part.measures) {
			for (const v of pm.voices) {
				for (const ev of v.events) {
					if (ev.slurStart.length > 0) {
						ev.slurStart = ev.slurStart.filter((id) => !removedSlurIds.has(id));
					}
					if (ev.slurEnd.length > 0) {
						ev.slurEnd = ev.slurEnd.filter((id) => !removedSlurIds.has(id));
					}
				}
			}
		}
	}
	for (const tid of removedTupletIds) {
		const survivors = events.filter((ev) => ev.tuplet?.id === tid);
		if (survivors.length < 2) {
			survivors.forEach((ev) => {
				ev.tuplet = null;
			});
		}
	}
}

/** 格式化拍數差異文字（例如「多 ½ 拍」、「少 1 拍」）。 */
export function formatBeatDiffLabel(diffBeats: number): string {
	const prefix = diffBeats > 0 ? '多' : '少';
	const abs = Math.abs(diffBeats);
	const whole = Math.floor(abs + 1e-4);
	const frac = abs - whole;
	const fracStr =
		Math.abs(frac - 0.5) < 0.04
			? '½'
			: Math.abs(frac - 0.25) < 0.04
				? '¼'
				: Math.abs(frac - 0.75) < 0.04
					? '¾'
					: '';
	if (fracStr) {
		return `${prefix} ${whole > 0 ? `${whole}${fracStr}` : fracStr} 拍`;
	}
	const numStr = Math.abs(abs - whole) < 0.02 ? String(whole) : Number(abs.toFixed(2)).toString();
	return `${prefix} ${numStr} 拍`;
}

/** 驗證分部內各非休止小節的實際拍長是否符合拍號（以四分音符為 1 拍）。 */
export function validatePartBeats(globalMeasures: GlobalMeasure[], part: Part): BeatValidationIssue[] {
	const byNo = new Map<number, PartMeasure>();
	for (const pm of part.measures) byNo.set(pm.no, pm);

	const issues: BeatValidationIssue[] = [];
	let restUntilNo = 0;
	for (const gm of globalMeasures) {
		const pm = byNo.get(gm.no);
		if (pm?.multiRest && pm.multiRest > 1) restUntilNo = gm.no + pm.multiRest;
		if (!pm || (pm.multiRest && pm.multiRest > 1)) continue;
		// 數小節休止中間的小節已合併顯示，沒有音符是正常的
		if (gm.no < restUntilNo && pm.voices.every((v) => v.events.length === 0)) continue;
		const expectedBeats = (gm.time[0] * 4) / gm.time[1];
		const voices = pm.voices.length > 0 ? pm.voices : [{ events: [] }];
		let worstDiff = 0;
		let worstActual = expectedBeats;
		for (const voice of voices) {
			const actual = measureBeats(voice.events);
			const diff = actual - expectedBeats;
			if (Math.abs(diff) > Math.abs(worstDiff)) {
				worstDiff = diff;
				worstActual = actual;
			}
		}
		if (Math.abs(worstDiff) > 0.02) {
			issues.push({
				measureNo: gm.no,
				expectedBeats,
				actualBeats: Number(worstActual.toFixed(3)),
				diffBeats: Number(worstDiff.toFixed(3)),
				label: formatBeatDiffLabel(worstDiff),
			});
		}
	}
	return issues;
}

/** 以方向鍵在目前小節內移動選取音符；shiftExtend 為 true 時建立同小節多選範圍。 */
export function moveNoteSelection(
	project: JianpuProject,
	sel: EditorSelection,
	dir: -1 | 1,
	shiftExtend = false,
): EditorSelection | null {
	if (sel.kind !== 'pitch') return null;
	const part = project.parts[sel.partIdx];
	if (!part) return null;

	if (shiftExtend) {
		const pm = part.measures.find((m) => m.no === sel.measureNo);
		const events = pm?.voices[sel.voiceIdx]?.events;
		if (!events || events.length === 0) return sel;
		const curRange = sel.range && sel.range.length > 0 ? [...sel.range] : [sel.eventIdx];
		const anchor =
			sel.anchorIdx ??
			(sel.eventIdx === curRange[0] && curRange.length > 1 ? curRange[curRange.length - 1]! : curRange[0]!);
		const tail = sel.eventIdx;
		const nextIdx = Math.max(0, Math.min(events.length - 1, tail + dir));
		const start = Math.min(anchor, nextIdx);
		const end = Math.max(anchor, nextIdx);
		const range: number[] = [];
		for (let i = start; i <= end; i += 1) range.push(i);
		return { ...sel, eventIdx: nextIdx, pitchIdx: 0, wholeEvent: false, range, anchorIdx: anchor };
	}

	const mIdx = part.measures.findIndex((m) => m.no === sel.measureNo);
	if (mIdx < 0) return null;
	const curEvents = part.measures[mIdx]!.voices[sel.voiceIdx]?.events ?? [];
	const targetIdx = sel.eventIdx + dir;
	if (targetIdx >= 0 && targetIdx < curEvents.length) {
		return {
			kind: 'pitch',
			partIdx: sel.partIdx,
			measureNo: sel.measureNo,
			voiceIdx: sel.voiceIdx,
			eventIdx: targetIdx,
			pitchIdx: 0,
		};
	}

	for (let step = mIdx + dir; step >= 0 && step < part.measures.length; step += dir) {
		const nextPm = part.measures[step]!;
		if (nextPm.multiRest && nextPm.multiRest > 1) continue;
		const vIdx = nextPm.voices[sel.voiceIdx] ? sel.voiceIdx : 0;
		const targetVoice = nextPm.voices[vIdx];
		if (!targetVoice) continue;
		const evs = targetVoice.events;
		return {
			kind: 'pitch',
			partIdx: sel.partIdx,
			measureNo: nextPm.no,
			voiceIdx: vIdx,
			eventIdx: evs.length === 0 ? 0 : dir > 0 ? 0 : evs.length - 1,
			pitchIdx: 0,
		};
	}
	return sel;
}

/** 在數小節休止的範圍內填入音符時，把該小節移出，前後各自保留剩下的休止。 */
function splitCoveringRest(part: Part, measureNo: number): void {
	const target = part.measures.findIndex((m) => m.no === measureNo);
	if (target >= 0) splitRestsAround(part, target, target);
}

/** 改寫選取音符（或單一和弦單音）簡譜級數 1–7，或傳入 0 轉為休止符；空小節可填入新音符。 */
export function setPitchDegreeCommand(project: JianpuProject, sel: EditorSelection, degree: number): boolean {
	if (sel.kind !== 'pitch') return false;
	const vCtx = getTargetVoice(project, sel);
	if (!vCtx) return false;
	if (vCtx.events.length === 0 && sel.eventIdx === 0 && degree >= 1 && degree <= 7) {
		const key = resolveJianpuKey(vCtx.part, vCtx.gm.no, vCtx.gm.key);
		const nextPitch = jianpuToCanonicalPitch(degree, 0, key, 0, vCtx.part.octaveBase, vCtx.part.octaveShift);
		vCtx.events.push(createNoteEvent({ type: 'note', pitches: [nextPitch], duration: '4' }));
		splitCoveringRest(vCtx.part, vCtx.gm.no);
		return true;
	}
	const ev = vCtx.events[sel.eventIdx];
	if (!ev) return false;
	if (degree === 0) {
		if (ev.type === 'rest' && ev.pitches.length === 0) return false;
		const removedSlurs = new Set([...ev.slurStart, ...ev.slurEnd]);
		const removedTuplets = new Set<string>(ev.tuplet?.id ? [ev.tuplet.id] : []);
		ev.type = 'rest';
		ev.pitches = [];
		ev.tieStart = false;
		ev.slurStart = [];
		ev.slurEnd = [];
		ev.tuplet = null;
		cleanupOrphanedSlursAndTuplets(vCtx.part, vCtx.events, removedSlurs, removedTuplets);
		return true;
	}
	if (degree < 1 || degree > 7) return false;
	const key = resolveJianpuKey(vCtx.part, vCtx.gm.no, vCtx.gm.key);
	const curPitch = ev.pitches[sel.pitchIdx] ?? ev.pitches[0];
	const curDigit = curPitch
		? pitchToJianpu(curPitch, key, vCtx.part.octaveBase, vCtx.part.octaveShift)
		: { degree: 1, octave: 0, accidental: '' };
	const accOff = curDigit.accidental === '♯' ? 1 : curDigit.accidental === '♭' ? -1 : 0;
	const nextPitch = jianpuToCanonicalPitch(
		degree,
		curDigit.octave,
		key,
		accOff,
		vCtx.part.octaveBase,
		vCtx.part.octaveShift,
	);
	if (ev.type === 'rest' || ev.pitches.length === 0) {
		ev.type = 'note';
		ev.pitches = [nextPitch];
		splitCoveringRest(vCtx.part, vCtx.gm.no);
		return true;
	}
	const idx = Math.max(0, Math.min(ev.pitches.length - 1, sel.pitchIdx));
	const existing = ev.pitches[idx];
	if (
		existing &&
		existing.step === nextPitch.step &&
		existing.octave === nextPitch.octave &&
		existing.alter === nextPitch.alter
	) {
		return false;
	}
	ev.pitches[idx] = nextPitch;
	ev.type = ev.pitches.length > 1 ? 'chord' : 'note';
	return true;
}

/** 逐一修改所選單音，或整顆和弦、多選音符的每個音；`change` 回傳是否有變更。 */
function changeSelectedPitches(
	project: JianpuProject,
	sel: EditorSelection,
	change: (pitch: CanonicalPitch, gm: GlobalMeasure) => boolean,
): boolean {
	if (sel.kind !== 'pitch') return false;
	const ctx = getTargetEvent(project, sel);
	if (!ctx) return false;
	const evIndices = sel.range && sel.range.length > 1 ? sel.range : [sel.eventIdx];
	let changed = false;
	for (const eIdx of evIndices) {
		const ev = ctx.events[eIdx];
		if (!ev || ev.type === 'rest' || ev.pitches.length === 0) continue;
		const targets =
			sel.wholeEvent || (sel.range && sel.range.length > 1)
				? ev.pitches
				: [ev.pitches[sel.pitchIdx] ?? ev.pitches[0]!];
		for (const p of targets) {
			if (p && change(p, ctx.gm)) changed = true;
		}
	}
	return changed;
}

/** 加減所選單音或整顆和弦／多選音符的高低八度（+1 升八度、-1 降八度）。 */
export function shiftOctaveCommand(
	project: JianpuProject,
	sel: EditorSelection,
	deltaOctave: 1 | -1,
): boolean {
	return changeSelectedPitches(project, sel, (p) => {
		const nextOct = Math.max(1, Math.min(8, p.octave + deltaOctave));
		if (nextOct === p.octave) return false;
		p.octave = nextOct;
		return true;
	});
}

/** 將所選的音上移或下移一個音級，升降依該小節的原譜調號；超出可用音域時不動。 */
export function shiftStepCommand(project: JianpuProject, sel: EditorSelection, delta: 1 | -1): boolean {
	return changeSelectedPitches(project, sel, (p, gm) => {
		const diatonic = p.octave * 7 + STEPS.indexOf(p.step) + delta;
		const octave = Math.floor(diatonic / 7);
		if (octave < 1 || octave > 8) return false;
		const letter = diatonic - octave * 7;
		p.step = STEPS[letter]!;
		p.octave = octave;
		p.alter = keyAlter(gm.key)[letter]!;
		return true;
	});
}

/** 增減選取音符（或範圍內所有音符）時值（dir=+1 加長、-1 縮短）；空小節佔位 0 會自動具象化為休止符。 */
export function stepDurationCommand(project: JianpuProject, sel: EditorSelection, dir: 1 | -1): boolean {
	if (sel.kind !== 'pitch') return false;
	const vCtx = getTargetVoice(project, sel);
	if (!vCtx) return false;
	if (vCtx.events.length === 0 && sel.eventIdx === 0) {
		const baseIdx = DURATION_ORDER.indexOf('4');
		const nextIdx = Math.max(0, Math.min(DURATION_ORDER.length - 1, baseIdx + dir));
		vCtx.events.push(createRestEvent(DURATION_ORDER[nextIdx]!));
		return true;
	}
	const indices = sel.range && sel.range.length > 0 ? sel.range : [sel.eventIdx];
	let changed = false;
	for (const i of indices) {
		const ev = vCtx.events[i];
		if (!ev) continue;
		const idx = DURATION_ORDER.indexOf(ev.duration);
		if (idx < 0) continue;
		const nextIdx = Math.max(0, Math.min(DURATION_ORDER.length - 1, idx + dir));
		if (nextIdx !== idx) {
			ev.duration = DURATION_ORDER[nextIdx]!;
			changed = true;
		}
	}
	return changed;
}

/** 切換選取音符的附點（0 ↔ 1）；空小節佔位 0 會自動具象化為附點四分休止符。 */
export function toggleDotCommand(project: JianpuProject, sel: EditorSelection): boolean {
	if (sel.kind !== 'pitch') return false;
	const vCtx = getTargetVoice(project, sel);
	if (!vCtx) return false;
	if (vCtx.events.length === 0 && sel.eventIdx === 0) {
		vCtx.events.push(createRestEvent('4', 1));
		return true;
	}
	const ev = vCtx.events[sel.eventIdx];
	if (!ev) return false;
	ev.dots = ev.dots > 0 ? 0 : 1;
	return true;
}

/** 為選取單音或整顆音符設定臨時升降或還原（以目前調號為基準計算 alter）。 */
export function setAccidentalCommand(
	project: JianpuProject,
	sel: EditorSelection,
	mode: 'sharp' | 'flat' | 'natural',
): boolean {
	if (sel.kind !== 'pitch') return false;
	const ctx = getTargetEvent(project, sel);
	if (!ctx || ctx.ev.type === 'rest' || ctx.ev.pitches.length === 0) return false;
	const key = resolveJianpuKey(ctx.part, ctx.gm.no, ctx.gm.key);
	const accOff = mode === 'sharp' ? 1 : mode === 'flat' ? -1 : 0;
	const pitchIndices = sel.wholeEvent
		? ctx.ev.pitches.map((_, i) => i)
		: [Math.max(0, Math.min(ctx.ev.pitches.length - 1, sel.pitchIdx))];
	let changed = false;
	for (const idx of pitchIndices) {
		const p = ctx.ev.pitches[idx];
		if (!p) continue;
		const curDigit = pitchToJianpu(p, key, ctx.part.octaveBase, ctx.part.octaveShift);
		const nextPitch = jianpuToCanonicalPitch(
			curDigit.degree,
			curDigit.octave,
			key,
			accOff,
			ctx.part.octaveBase,
			ctx.part.octaveShift,
		);
		if (p.step !== nextPitch.step || p.octave !== nextPitch.octave || p.alter !== nextPitch.alter) {
			ctx.ev.pitches[idx] = nextPitch;
			changed = true;
		}
	}
	return changed;
}

/** 在選取音符上疊加一個和弦單音（Shift+1..7 / Alt+1..7）。 */
export function addChordToneCommand(project: JianpuProject, sel: EditorSelection, degree: number): boolean {
	if (sel.kind !== 'pitch' || degree < 1 || degree > 7) return false;
	const ctx = getTargetEvent(project, sel);
	if (!ctx) return false;
	const key = resolveJianpuKey(ctx.part, ctx.gm.no, ctx.gm.key);
	const basePitch = ctx.ev.pitches[0];
	const baseOct = basePitch
		? pitchToJianpu(basePitch, key, ctx.part.octaveBase, ctx.part.octaveShift).octave
		: 0;
	const added = jianpuToCanonicalPitch(degree, baseOct, key, 0, ctx.part.octaveBase, ctx.part.octaveShift);
	ctx.ev.pitches.push(added);
	ctx.ev.type = ctx.ev.pitches.length > 1 ? 'chord' : 'note';
	return true;
}

/** 第一聲部增刪音符後，調整力度與表情文字所屬的音符索引。 */
function shiftMeasureMarks(pm: PartMeasure, map: (at: number) => number): void {
	for (const mark of [...pm.dynamics, ...pm.texts]) mark.at = map(mark.at);
}

/** 刪除指定音符；原本屬於它的力度與表情文字改屬後一個音，沒有後一個音時改屬前一個音。 */
function removeEventAt(ctx: { pm: PartMeasure; events: NoteEvent[] }, voiceIdx: number, idx: number): void {
	ctx.events.splice(idx, 1);
	if (voiceIdx !== 0) return;
	const last = Math.max(0, ctx.events.length - 1);
	shiftMeasureMarks(ctx.pm, (at) => Math.min(at > idx ? at - 1 : at, last));
}

/** 在目前位置後方插入一顆四分音符（預設同前一音高或休止）；空小節時填入第 1 顆音符。 */
export function insertNoteAfterCommand(project: JianpuProject, sel: EditorSelection): boolean {
	if (sel.kind !== 'pitch') return false;
	const vCtx = getTargetVoice(project, sel);
	if (!vCtx) return false;
	const refEv = vCtx.events[sel.eventIdx];
	const cloned: NoteEvent = {
		type: !refEv || refEv.type === 'rest' ? 'rest' : 'note',
		pitches: refEv && refEv.pitches.length > 0 ? [{ ...refEv.pitches[0]! }] : [],
		duration: refEv ? refEv.duration : '4',
		dots: 0,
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
	const insertAt = refEv ? sel.eventIdx + 1 : 0;
	vCtx.events.splice(insertAt, 0, cloned);
	if (sel.voiceIdx === 0) shiftMeasureMarks(vCtx.pm, (at) => (at >= insertAt ? at + 1 : at));
	return true;
}

/** 切換連結線 tieStart。 */
export function toggleTieCommand(project: JianpuProject, sel: EditorSelection): boolean {
	if (sel.kind !== 'pitch') return false;
	const ctx = getTargetEvent(project, sel);
	if (!ctx || ctx.ev.type === 'rest') return false;
	ctx.ev.tieStart = !ctx.ev.tieStart;
	return true;
}

/** 於選取範圍（或目前音與次一音）切換圓滑線。 */
export function toggleSlurCommand(project: JianpuProject, sel: EditorSelection): boolean {
	if (sel.kind !== 'pitch') return false;
	const ctx = getTargetEvent(project, sel);
	if (!ctx) return false;
	const range =
		sel.range && sel.range.length >= 2
			? [...sel.range].sort((a, b) => a - b)
			: [sel.eventIdx, sel.eventIdx + 1];
	const firstEv = ctx.events[range[0]!];
	const lastEv = ctx.events[range[range.length - 1]!];
	if (!firstEv || !lastEv || firstEv === lastEv) return false;

	const existingId = firstEv.slurStart.find((id) => lastEv.slurEnd.includes(id));
	if (existingId) {
		firstEv.slurStart = firstEv.slurStart.filter((id) => id !== existingId);
		lastEv.slurEnd = lastEv.slurEnd.filter((id) => id !== existingId);
		return true;
	}
	const slurId = nextSlurId(ctx.part, ctx.pm.no, range[0]!);
	firstEv.slurStart.push(slurId);
	lastEv.slurEnd.push(slurId);
	return true;
}

/** 於選取的 3 個音符建立或取消三連音（tuplet actual=3, normal=2）。 */
export function toggleTupletCommand(project: JianpuProject, sel: EditorSelection): boolean {
	if (sel.kind !== 'pitch') return false;
	const ctx = getTargetEvent(project, sel);
	if (!ctx) return false;
	const indices =
		sel.range && sel.range.length === 3 ? sel.range : [sel.eventIdx, sel.eventIdx + 1, sel.eventIdx + 2];
	const group = indices.map((i) => ctx.events[i]).filter((e): e is NoteEvent => Boolean(e));
	if (group.length !== 3) return false;
	const allSet = group.every((e) => Boolean(e.tuplet));
	if (allSet) {
		group.forEach((e) => {
			e.tuplet = null;
		});
	} else {
		const id = `tup-${ctx.pm.no}-${indices[0]}`;
		group.forEach((e) => {
			e.tuplet = { actual: 3, normal: 2, id };
		});
	}
	return true;
}

/** 設定或循環切換手動減時線分組狀態（'auto' ↔ 'break' ↔ 'join'）。 */
export function setBeamCommand(
	project: JianpuProject,
	sel: EditorSelection,
	explicitMode?: 'auto' | 'break' | 'join',
): boolean {
	if (sel.kind !== 'pitch') return false;
	const ctx = getTargetEvent(project, sel);
	if (!ctx) return false;
	const targets =
		sel.range && sel.range.length >= 2 ? [...sel.range].sort((a, b) => a - b).slice(1) : [sel.eventIdx];
	const anchorEv = ctx.events[targets[0]!] ?? ctx.ev;
	const cur = anchorEv.beam ?? 'auto';
	const nextMode: 'auto' | 'break' | 'join' =
		explicitMode ?? (cur === 'auto' ? 'break' : cur === 'break' ? 'join' : 'auto');
	let changed = false;
	for (const i of targets) {
		const ev = ctx.events[i];
		if (!ev) continue;
		if (nextMode === 'auto') {
			if (ev.beam !== undefined && ev.beam !== 'auto') {
				delete ev.beam;
				changed = true;
			}
		} else if (ev.beam !== nextMode) {
			ev.beam = nextMode;
			changed = true;
		}
	}
	return changed;
}

export type ArticulationAttr = 'accent' | 'marcato' | 'staccato' | 'tenuto' | 'fermata' | 'tremolo';

/** 切換音符上的演奏記號（重音、強音保持、斷奏、保持音、延長記號或輪指震音）。 */
export function toggleArticulationCommand(
	project: JianpuProject,
	sel: EditorSelection,
	attr: ArticulationAttr,
): boolean {
	if (sel.kind !== 'pitch') return false;
	const ctx = getTargetEvent(project, sel);
	if (!ctx) return false;
	if (attr === 'tremolo') {
		ctx.ev.tremolo = ctx.ev.tremolo > 0 ? 0 : 3;
		return true;
	}
	const exists = ctx.ev.articulations.includes(attr);
	ctx.ev.articulations = exists
		? ctx.ev.articulations.filter((a) => a !== attr)
		: [...ctx.ev.articulations, attr];
	return true;
}

/** 依目前選取目標種類執行獨立刪除，不影響所在音符或鄰近元素。 */
export function deleteSelectionCommand(project: JianpuProject, sel: EditorSelection): boolean {
	if (sel.kind === 'measureNo') {
		if (resolveLayout(project.layout).measureNoPosition === 'none') return false;
		return resetMeasureNumberOffsetCommand(project, sel.partIdx, sel.measureNo);
	}

	if (sel.kind === 'barline') {
		return setMeasureSkeletonCommand(
			project,
			sel.measureNo,
			sel.side === 'left' ? { barLeft: 'normal' } : { barRight: 'normal' },
		);
	}

	if (sel.kind === 'meta') {
		if (sel.field === 'section' || sel.field === 'tempo') {
			const gm = project.global.measures.find((m) => m.no === (sel.measureNo ?? 1));
			if (!gm) return false;
			if (sel.field === 'section') {
				if (!gm.section) return false;
				gm.section = null;
				return true;
			}
			if (!gm.tempo) return false;
			gm.tempo = null;
			return true;
		}
		if (sel.field === 'subtitle') {
			if (!project.meta.subtitle) return false;
			delete project.meta.subtitle;
			return true;
		}
		if (sel.field === 'composer') {
			if (!project.meta.composer) return false;
			project.meta.composer = '';
			return true;
		}
		if (sel.field === 'footerNote') {
			if (!project.meta.footerNote) return false;
			delete project.meta.footerNote;
			return true;
		}
		return false;
	}

	if (sel.kind === 'key') {
		const part = project.parts[sel.partIdx];
		if (!part || sel.measureNo <= 1) return false;
		const before = part.jianpuKey.length;
		removePartJianpuKeySegment(part, sel.measureNo);
		return part.jianpuKey.length < before;
	}

	if (sel.kind === 'slur') {
		const part = project.parts[sel.partIdx];
		if (!part) return false;
		let changed = false;
		for (const pm of part.measures) {
			for (const v of pm.voices) {
				for (const ev of v.events) {
					const b1 = ev.slurStart.length;
					const b2 = ev.slurEnd.length;
					ev.slurStart = ev.slurStart.filter((id) => id !== sel.slurId);
					ev.slurEnd = ev.slurEnd.filter((id) => id !== sel.slurId);
					if (ev.slurStart.length !== b1 || ev.slurEnd.length !== b2) changed = true;
				}
			}
		}
		return changed;
	}

	if (sel.kind === 'text') {
		if (sel.source === 'inserted') {
			if (sel.index < 0 || sel.index >= project.texts.length) return false;
			project.texts.splice(sel.index, 1);
			return true;
		}
		const ctx = getMeasureContext(project, sel.partIdx, sel.measureNo);
		if (!ctx) return false;
		const arr = sel.source === 'dynamics' ? ctx.pm.dynamics : ctx.pm.texts;
		if (sel.index < 0 || sel.index >= arr.length) return false;
		arr.splice(sel.index, 1);
		return true;
	}

	const ctx = getTargetEvent(project, sel);
	if (!ctx) return false;

	if (sel.kind === 'technique') {
		if (sel.index < 0 || sel.index >= ctx.ev.techniques.length) return false;
		ctx.ev.techniques.splice(sel.index, 1);
		return true;
	}
	if (sel.kind === 'tie') {
		if (!ctx.ev.tieStart) return false;
		ctx.ev.tieStart = false;
		return true;
	}
	if (sel.kind === 'articulation') {
		if (sel.attr === 'tremolo') {
			if (ctx.ev.tremolo <= 0) return false;
			ctx.ev.tremolo = 0;
			return true;
		}
		let removed = false;
		if (ctx.ev.articulations.includes(sel.attr)) {
			ctx.ev.articulations = ctx.ev.articulations.filter((a) => a !== sel.attr);
			removed = true;
		}
		if (ctx.ev.ornaments?.includes(sel.attr)) {
			ctx.ev.ornaments = ctx.ev.ornaments.filter((o) => o !== sel.attr);
			removed = true;
		}
		return removed;
	}

	if (sel.kind === 'chordName') {
		if (!ctx.ev.chordName) return false;
		delete ctx.ev.chordName;
		delete ctx.ev.chordNameOffset;
		return true;
	}

	if (sel.kind === 'lyric') {
		const before = ctx.ev.lyrics.length;
		ctx.ev.lyrics = ctx.ev.lyrics.filter((ly) => ly.verse !== sel.verse);
		return ctx.ev.lyrics.length < before;
	}

	// sel.kind === 'pitch'
	const removeIndices: number[] =
		sel.range && sel.range.length > 1
			? [...new Set(sel.range)].filter((i) => i >= 0 && i < ctx.events.length).sort((a, b) => b - a)
			: sel.wholeEvent || ctx.ev.pitches.length <= 1
				? [sel.eventIdx]
				: [];

	if (removeIndices.length > 0) {
		const removedSlurs = new Set<string>();
		const removedTuplets = new Set<string>();
		for (const i of removeIndices) {
			const ev = ctx.events[i];
			if (!ev) continue;
			ev.slurStart.forEach((id) => removedSlurs.add(id));
			ev.slurEnd.forEach((id) => removedSlurs.add(id));
			if (ev.tuplet?.id) removedTuplets.add(ev.tuplet.id);
			removeEventAt(ctx, sel.voiceIdx, i);
		}
		cleanupOrphanedSlursAndTuplets(ctx.part, ctx.events, removedSlurs, removedTuplets);
		return true;
	}

	if (sel.pitchIdx >= 0 && sel.pitchIdx < ctx.ev.pitches.length) {
		ctx.ev.pitches.splice(sel.pitchIdx, 1);
		ctx.ev.type = ctx.ev.pitches.length > 1 ? 'chord' : 'note';
		return true;
	}
	removeEventAt(ctx, sel.voiceIdx, sel.eventIdx);
	return true;
}

function isSingableEvent(ev: NoteEvent): boolean {
	return !ev.grace;
}

/** 依方向搜尋同分部下一個（或上一個）可填入歌詞之音符或休止符事件，自動跨小節並僅略過倚音。 */
export function nextLyricNoteCursor(
	project: JianpuProject,
	sel: Extract<EditorSelection, { voiceIdx: number; eventIdx: number }>,
	dir: 1 | -1,
): Extract<EditorSelection, { kind: 'pitch' }> | null {
	const part = project.parts[sel.partIdx];
	if (!part) return null;
	const mIdx = part.measures.findIndex((m) => m.no === sel.measureNo);
	if (mIdx < 0) return null;

	const curEvents = part.measures[mIdx]!.voices[sel.voiceIdx]?.events ?? [];
	for (let i = sel.eventIdx + dir; i >= 0 && i < curEvents.length; i += dir) {
		if (isSingableEvent(curEvents[i]!)) {
			return {
				kind: 'pitch',
				partIdx: sel.partIdx,
				measureNo: sel.measureNo,
				voiceIdx: sel.voiceIdx,
				eventIdx: i,
				pitchIdx: 0,
			};
		}
	}

	for (let step = mIdx + dir; step >= 0 && step < part.measures.length; step += dir) {
		const pm = part.measures[step]!;
		if (pm.multiRest && pm.multiRest > 1) continue;
		const vIdx = pm.voices[sel.voiceIdx] ? sel.voiceIdx : 0;
		const evs = pm.voices[vIdx]?.events ?? [];
		const start = dir > 0 ? 0 : evs.length - 1;
		for (let i = start; i >= 0 && i < evs.length; i += dir) {
			if (isSingableEvent(evs[i]!)) {
				return {
					kind: 'pitch',
					partIdx: sel.partIdx,
					measureNo: pm.no,
					voiceIdx: vIdx,
					eventIdx: i,
					pitchIdx: 0,
				};
			}
		}
	}
	return null;
}

/** 設定或清空指定音符某段（verse）歌詞，自動依 `-` 判定 begin/middle/end 及 `_` 延音。 */
export function setEventLyricCommand(
	project: JianpuProject,
	sel: Extract<EditorSelection, { voiceIdx: number; eventIdx: number }>,
	verse: number,
	rawInput: string,
): boolean {
	if (verse < 1 || sel.voiceIdx !== 0) return false;
	const ctx = getTargetEvent(project, sel);
	if (!ctx || !isSingableEvent(ctx.ev)) return false;

	const trimmed = rawInput.trim();
	const prevLen = ctx.ev.lyrics.length;
	const existing = ctx.ev.lyrics.find((ly) => ly.verse === verse);

	if (trimmed === '') {
		ctx.ev.lyrics = ctx.ev.lyrics.filter((ly) => ly.verse !== verse);
		return ctx.ev.lyrics.length !== prevLen;
	}

	const prevCursor = nextLyricNoteCursor(project, sel, -1);
	const prevEv = prevCursor ? getTargetEvent(project, prevCursor)?.ev : undefined;
	const prevLy = prevEv?.lyrics.find((ly) => ly.verse === verse);
	const prevContinues = Boolean(prevLy && (prevLy.syllabic === 'begin' || prevLy.syllabic === 'middle'));

	let entry: LyricEntry;
	if (trimmed === '_') {
		entry = { verse, text: '', syllabic: 'single', extend: true };
	} else if (trimmed.endsWith('-') && trimmed.length > 1) {
		entry = {
			verse,
			text: trimmed.slice(0, -1),
			syllabic: prevContinues ? 'middle' : 'begin',
			extend: false,
		};
	} else {
		entry = {
			verse,
			text: trimmed,
			syllabic: prevContinues ? 'end' : 'single',
			extend: false,
		};
	}

	if (
		existing &&
		existing.text === entry.text &&
		existing.syllabic === entry.syllabic &&
		Boolean(existing.extend) === Boolean(entry.extend)
	) {
		return false;
	}
	if (existing?.offset) {
		entry.offset = { ...existing.offset };
	}

	ctx.ev.lyrics = [...ctx.ev.lyrics.filter((ly) => ly.verse !== verse), entry].sort(
		(a, b) => a.verse - b.verse,
	);
	return true;
}

/** 設定或清空音符起拍處的和弦名稱；只放在第一聲部，休止符也可以標示。 */
export function setEventChordNameCommand(
	project: JianpuProject,
	sel: Extract<EditorSelection, { voiceIdx: number; eventIdx: number }>,
	rawInput: string,
): boolean {
	const ev = sel.voiceIdx === 0 ? getTargetEvent(project, sel)?.ev : undefined;
	if (!ev || ev.grace) return false;
	const name = normalizeChordName(rawInput);
	if (name === (ev.chordName ?? null)) return false;
	if (name) ev.chordName = name;
	else {
		delete ev.chordName;
		delete ev.chordNameOffset;
	}
	return true;
}

/**
 * 在第一聲部的音符或休止符下方新增力度；已有力度時更換文字並保留位置，文字相同則移除。
 * 選取的是既有力度時只更換文字。
 */
export function setDynamicCommand(project: JianpuProject, sel: EditorSelection, text: string): boolean {
	if (sel.kind === 'text' && sel.source === 'dynamics') return setTextContentCommand(project, sel, text);
	if (!('eventIdx' in sel) || sel.voiceIdx !== 0) return false;
	const ctx = getTargetEvent(project, sel);
	if (!ctx || ctx.ev.grace) return false;
	const { dynamics } = ctx.pm;
	const idx = dynamics.findIndex((d) => d.at === sel.eventIdx);
	if (idx < 0) dynamics.push({ at: sel.eventIdx, text });
	else if (dynamics[idx]!.text === text) dynamics.splice(idx, 1);
	else dynamics[idx]!.text = text;
	return true;
}

/** 可拖動的記號：和弦名稱與力度；回傳目前的偏移與寫入方式，其他選取回傳 `null`。 */
function getMarkOffset(
	project: JianpuProject,
	sel: EditorSelection,
): { offset: Offset2D | undefined; write: (next: Offset2D | null) => void } | null {
	if (sel.kind === 'chordName') {
		const ev = getTargetEvent(project, sel)?.ev;
		if (!ev?.chordName) return null;
		return {
			offset: ev.chordNameOffset,
			write: (next) => {
				if (next) ev.chordNameOffset = next;
				else delete ev.chordNameOffset;
			},
		};
	}
	if (sel.kind !== 'text' || sel.source !== 'dynamics') return null;
	const dynamic = getMeasureContext(project, sel.partIdx, sel.measureNo)?.pm.dynamics[sel.index];
	if (!dynamic) return null;
	return {
		offset: dynamic.offset,
		write: (next) => {
			if (next) dynamic.offset = next;
			else delete dynamic.offset;
		},
	};
}

/** 和弦名稱或力度目前的偏移；選取的不是這兩種記號時回傳 `null`。 */
export function readMarkOffset(project: JianpuProject, sel: EditorSelection): Offset2D | null {
	const mark = getMarkOffset(project, sel);
	return mark && (mark.offset ?? { dx: 0, dy: 0 });
}

/** 調整和弦名稱或力度相對預設位置的偏移（數值皆為 0 時清除欄位）。 */
export function moveMarkCommand(project: JianpuProject, sel: EditorSelection, pos: Offset2D): boolean {
	const mark = getMarkOffset(project, sel);
	if (!mark) return false;
	const next = normalizeOffset2D(pos);
	if (next?.dx === mark.offset?.dx && next?.dy === mark.offset?.dy) return false;
	mark.write(next);
	return true;
}

/** 依相對步距微調和弦名稱或力度的位置。 */
export function nudgeMarkCommand(
	project: JianpuProject,
	sel: EditorSelection,
	dx: number,
	dy: number,
): boolean {
	const cur = readMarkOffset(project, sel);
	return cur !== null && moveMarkCommand(project, sel, { dx: cur.dx + dx, dy: cur.dy + dy });
}

/** 小節寬度與逐行小節數的範圍：總譜共用一組，每份分譜各有一組。 */
export type MeasureWidthScope = { partIdx: number } | 'score';

function setPartWidths(part: Part, factors: MeasureWidthFactors | undefined): void {
	if (factors) part.measureWidths = factors;
	else delete part.measureWidths;
}

function setScoreWidths({ layout }: JianpuProject, factors: MeasureWidthFactors | undefined): void {
	if (factors) layout.scoreMeasureWidths = factors;
	else delete layout.scoreMeasureWidths;
}

/** 取得範圍內的倍率與寫回方式；大譜表共用第一個分部的倍率。 */
function widthTarget(
	project: JianpuProject,
	scope: MeasureWidthScope,
): {
	factors: MeasureWidthFactors | undefined;
	write: (factors: MeasureWidthFactors | undefined) => void;
} | null {
	if (scope === 'score') {
		return {
			factors: project.layout.scoreMeasureWidths,
			write: (factors) => setScoreWidths(project, factors),
		};
	}
	const part = project.parts[partViewIndices(project, scope.partIdx)[0]!];
	return part ? { factors: part.measureWidths, write: (factors) => setPartWidths(part, factors) } : null;
}

/** 指定小節（未指定時為任一小節）的寬度是否調整過。 */
export function hasAdjustedWidth(
	project: JianpuProject,
	scope: MeasureWidthScope,
	measureNo?: number,
): boolean {
	const factors = widthTarget(project, scope)?.factors;
	if (!factors) return false;
	return measureNo === undefined ? Object.keys(factors).length > 0 : factors[measureNo] !== undefined;
}

/** 還原指定小節的寬度，未指定時還原範圍內的所有小節。 */
export function resetMeasureWidthCommand(
	project: JianpuProject,
	scope: MeasureWidthScope,
	measureNo?: number,
): boolean {
	if (!hasAdjustedWidth(project, scope, measureNo)) return false;
	const target = widthTarget(project, scope)!;
	target.write(resetFactors(target.factors, measureNo));
	return true;
}

/** 移動行中的小節線；分譜寫入該分部，總譜寫入版面設定。 */
export function moveBarlineCommand(
	project: JianpuProject,
	scope: MeasureWidthScope,
	barline: InnerBarline,
	dx: number,
): boolean {
	const shift = clampBarlineShift(barline, dx);
	if (Math.abs(shift) < 0.01) return false;
	const factors = shiftedFactors(barline, shift);
	const target = widthTarget(project, scope);
	if (!target) return false;
	target.write(mergeFactors(target.factors, factors));
	return true;
}

/** 取得範圍內保存逐行小節數的欄位；大譜表共用第一個分部的設定。 */
function lineStartsTarget(
	project: JianpuProject,
	scope: MeasureWidthScope,
): { starts: LineStarts | undefined; write: (starts: LineStarts | undefined) => void } | null {
	if (scope === 'score') {
		const { layout } = project;
		return {
			starts: layout.scoreLineStarts,
			write: (starts) => {
				if (starts) layout.scoreLineStarts = starts;
				else delete layout.scoreLineStarts;
			},
		};
	}
	const part = project.parts[partViewIndices(project, scope.partIdx)[0]!];
	if (!part) return null;
	return {
		starts: part.lineStarts,
		write: (starts) => {
			if (starts) part.lineStarts = starts;
			else delete part.lineStarts;
		},
	};
}

/** 範圍內是否調整過每行小節數。 */
export function hasAdjustedLines(project: JianpuProject, scope: MeasureWidthScope): boolean {
	return lineStartsTarget(project, scope)?.starts !== undefined;
}

/** 固定範圍內每一行的起始小節；`undefined` 還原為依斷行模式換行。 */
export function setLineStartsCommand(
	project: JianpuProject,
	scope: MeasureWidthScope,
	starts: LineStarts | undefined,
): boolean {
	const target = lineStartsTarget(project, scope);
	if (!target || (!starts && !target.starts)) return false;
	target.write(starts);
	return true;
}

export interface MeasureSkeletonPatch {
	time?: [number, number];
	key?: number;
	tempo?: { beat: string; bpm: number } | null;
	barLeft?: BarLineLeft;
	barRight?: BarLineRight;
	volta?: string | null;
	section?: string | null;
}

/** 更新全曲小節骨架屬性（拍號、原譜調號、速度、左右小節線、跳房與段落標題）。 */
export function setMeasureSkeletonCommand(
	project: JianpuProject,
	measureNo: number,
	patch: MeasureSkeletonPatch,
): boolean {
	const gm = project.global.measures.find((m) => m.no === measureNo);
	if (!gm) return false;
	let changed = false;
	if (patch.time && (gm.time[0] !== patch.time[0] || gm.time[1] !== patch.time[1])) {
		gm.time = [patch.time[0], patch.time[1]];
		changed = true;
	}
	if (patch.key !== undefined && gm.key !== patch.key) {
		gm.key = patch.key;
		changed = true;
	}
	if (patch.tempo !== undefined) {
		const same =
			gm.tempo === patch.tempo ||
			(gm.tempo !== null &&
				patch.tempo !== null &&
				gm.tempo.beat === patch.tempo.beat &&
				gm.tempo.bpm === patch.tempo.bpm);
		if (!same) {
			gm.tempo = patch.tempo ? { ...patch.tempo } : null;
			changed = true;
		}
	}
	if (patch.barLeft !== undefined && gm.barLeft !== patch.barLeft) {
		gm.barLeft = patch.barLeft;
		changed = true;
	}
	if (patch.barRight !== undefined && gm.barRight !== patch.barRight) {
		gm.barRight = patch.barRight;
		changed = true;
	}
	if (patch.volta !== undefined && gm.volta !== patch.volta) {
		gm.volta = patch.volta;
		changed = true;
	}
	if (patch.section !== undefined && gm.section !== patch.section) {
		gm.section = patch.section;
		changed = true;
	}
	return changed;
}

/** 增刪小節後重新編號全曲小節號，並依映射函式順移各分部調號分段與小節錨定文字。 */
function renumberMeasuresAndShiftRefs(
	project: JianpuProject,
	shiftFrom: (fromNo: number) => number | null,
	fallbackM1Seg?: JianpuKeySegment,
): void {
	project.global.measures.forEach((gm, idx) => {
		gm.no = idx + 1;
	});
	for (const part of project.parts) {
		part.measures.forEach((pm, idx) => {
			pm.no = idx + 1;
		});
		const nextSegs: JianpuKeySegment[] = [];
		for (const seg of part.jianpuKey) {
			const mapped = shiftFrom(seg.from);
			if (mapped !== null) nextSegs.push({ ...seg, from: mapped });
		}
		if (!nextSegs.some((s) => s.from === 1)) {
			nextSegs.unshift(fallbackM1Seg ? { ...fallbackM1Seg, from: 1 } : { from: 1, mode: 'follow' });
		}
		nextSegs.sort((a, b) => a.from - b.from);
		part.jianpuKey = nextSegs;
	}
	setScoreWidths(project, renumberFactors(project.layout.scoreMeasureWidths, shiftFrom));
	for (const part of project.parts) setPartWidths(part, renumberFactors(part.measureWidths, shiftFrom));
	const { layout, global } = project;
	const moveStarts = (starts: LineStarts | undefined): LineStarts | undefined =>
		renumberLineStarts(starts, shiftFrom, global.measures.length);
	if (layout.scoreLineStarts) layout.scoreLineStarts = moveStarts(layout.scoreLineStarts);
	for (const part of project.parts) if (part.lineStarts) part.lineStarts = moveStarts(part.lineStarts);

	const nextTexts: JianpuProject['texts'] = [];
	for (const t of project.texts ?? []) {
		if (t.anchor !== 'measure') {
			nextTexts.push(t);
			continue;
		}
		const mapped = shiftFrom(t.measure ?? 1);
		if (mapped !== null) nextTexts.push({ ...t, measure: mapped });
	}
	project.texts = nextTexts;
}

/** 在指定小節後方插入新小節，同步擴充 global.measures 與全部分部並順移分段／錨定小節號。 */
export function insertMeasureCommand(project: JianpuProject, afterMeasureNo: number): boolean {
	const afterIdx =
		afterMeasureNo <= 0 ? -1 : project.global.measures.findIndex((m) => m.no === afterMeasureNo);
	if (afterMeasureNo > 0 && afterIdx < 0) return false;
	const insertIdx = afterIdx + 1;
	const refGm = project.global.measures[Math.max(0, afterIdx)] ?? project.global.measures[0];
	const newGm: GlobalMeasure = {
		no: insertIdx + 1,
		time: refGm ? [refGm.time[0], refGm.time[1]] : [4, 4],
		key: refGm ? refGm.key : 0,
		tempo: null,
		barLeft: 'normal',
		barRight: 'normal',
		volta: null,
		section: null,
	};
	project.global.measures.splice(insertIdx, 0, newGm);
	for (const part of project.parts) {
		for (let k = 0; k < Math.min(insertIdx, part.measures.length); k += 1) {
			const mr = part.measures[k]!.multiRest;
			if (mr && mr > 1 && k + mr > insertIdx) {
				part.measures[k]!.multiRest = mr + 1;
				break;
			}
		}
		part.measures.splice(insertIdx, 0, {
			no: insertIdx + 1,
			multiRest: null,
			voices: [{ events: [] }],
			dynamics: [],
			texts: [],
		});
	}
	renumberMeasuresAndShiftRefs(project, (no) => (no > afterMeasureNo ? no + 1 : no));
	for (const part of project.parts) fillRestSpans(part, project.global.measures);
	return true;
}

/** 刪除指定小節並同步移除所有分部對應小節與跨小節孤立圓滑線，確保全曲對齊與 multiRest 跨度一致。 */
export function deleteMeasureCommand(project: JianpuProject, measureNo: number): boolean {
	if (project.global.measures.length <= 1) return false;
	const mIdx = project.global.measures.findIndex((m) => m.no === measureNo);
	if (mIdx < 0) return false;
	project.global.measures.splice(mIdx, 1);

	let fallbackM1: JianpuKeySegment | undefined;
	if (measureNo === 1 && project.parts[0]) {
		const m1Seg = project.parts[0].jianpuKey.find((s) => s.from === 1);
		if (m1Seg) fallbackM1 = { ...m1Seg };
	}

	for (const part of project.parts) {
		const pIdx = part.measures.findIndex((pm) => pm.no === measureNo);
		const rmIdx = pIdx >= 0 ? pIdx : mIdx < part.measures.length ? mIdx : -1;
		if (rmIdx < 0) continue;

		const removedPm = part.measures[rmIdx]!;
		const removedSlurs = new Set<string>();
		for (const v of removedPm.voices) {
			for (const ev of v.events) {
				ev.slurStart.forEach((id) => removedSlurs.add(id));
				ev.slurEnd.forEach((id) => removedSlurs.add(id));
			}
		}

		// 若為連續休止起點或區間內刪除，調整或順移 multiRest
		if (removedPm.multiRest && removedPm.multiRest > 1 && rmIdx + 1 < part.measures.length) {
			const nextSpan = removedPm.multiRest - 1;
			part.measures[rmIdx + 1]!.multiRest = nextSpan > 1 ? nextSpan : null;
			// 剩下的休止仍是同一欄，寬度跟著移到下一小節
			const factor = part.measureWidths?.[measureNo];
			if (factor !== undefined) part.measureWidths = { ...part.measureWidths, [measureNo + 1]: factor };
		} else {
			for (let k = 0; k < rmIdx; k += 1) {
				const mr = part.measures[k]!.multiRest;
				if (mr && mr > 1 && k + mr > rmIdx) {
					const nextSpan = mr - 1;
					part.measures[k]!.multiRest = nextSpan > 1 ? nextSpan : null;
					break;
				}
			}
		}

		if (measureNo === 1) {
			const m1Seg = part.jianpuKey.find((s) => s.from === 1);
			const m2Seg = part.jianpuKey.find((s) => s.from === 2);
			if (m1Seg && !m2Seg) {
				part.jianpuKey.push({ ...m1Seg, from: 2 });
			}
		}

		part.measures.splice(rmIdx, 1);
		if (removedSlurs.size > 0) {
			cleanupOrphanedSlursAndTuplets(part, [], removedSlurs, new Set());
		}
	}
	renumberMeasuresAndShiftRefs(
		project,
		(no) => (no === measureNo ? null : no > measureNo ? no - 1 : no),
		fallbackM1,
	);
	return true;
}

/** 原地修改雙擊項目文字（曲名、副標、編曲、分部名、頁尾、段落、速度、力度、和弦名稱或表情／插入文字）。 */
export function setTextContentCommand(
	project: JianpuProject,
	sel: EditorSelection,
	newValue: string,
): boolean {
	if (sel.kind === 'chordName') return setEventChordNameCommand(project, sel, newValue);
	const trimmed = newValue.trim();
	if (sel.kind === 'meta') {
		if (sel.field === 'title') {
			if (!trimmed || project.meta.title === trimmed) return false;
			project.meta.title = trimmed;
			return true;
		}
		if (sel.field === 'subtitle') {
			if ((project.meta.subtitle ?? '') === trimmed) return false;
			if (trimmed) project.meta.subtitle = trimmed;
			else delete project.meta.subtitle;
			return true;
		}
		if (sel.field === 'composer') {
			if (project.meta.composer === trimmed) return false;
			project.meta.composer = trimmed;
			return true;
		}
		if (sel.field === 'partName') {
			const part = project.parts[sel.partIdx];
			if (!part || !trimmed || part.name === trimmed) return false;
			part.name = trimmed;
			return true;
		}
		if (sel.field === 'footerNote') {
			if ((project.meta.footerNote ?? '') === trimmed) return false;
			if (trimmed) project.meta.footerNote = trimmed;
			else delete project.meta.footerNote;
			return true;
		}
		const gm = project.global.measures.find((m) => m.no === (sel.measureNo ?? 1));
		if (!gm) return false;
		if (sel.field === 'section') {
			const nextVal = trimmed || null;
			if (gm.section === nextVal) return false;
			gm.section = nextVal;
			return true;
		}
		if (sel.field === 'tempo') {
			if (!trimmed) {
				if (!gm.tempo) return false;
				gm.tempo = null;
				return true;
			}
			const m = trimmed.match(/(\d+)/);
			if (!m) return false;
			const bpm = Math.max(20, Math.min(360, Number(m[1])));
			if (gm.tempo?.bpm === bpm) return false;
			gm.tempo = { beat: gm.tempo?.beat ?? '4', bpm };
			return true;
		}
		return false;
	}

	if (sel.kind === 'text') {
		if (!trimmed) return false;
		if (sel.source === 'inserted') {
			const item = project.texts[sel.index];
			if (!item || item.text === trimmed) return false;
			item.text = trimmed;
			return true;
		}
		const ctx = getMeasureContext(project, sel.partIdx, sel.measureNo);
		if (!ctx) return false;
		const arr = sel.source === 'dynamics' ? ctx.pm.dynamics : ctx.pm.texts;
		const item = arr[sel.index];
		if (!item || item.text === trimmed) return false;
		item.text = trimmed;
		return true;
	}

	return false;
}

export interface AnchoredTextOptions {
	anchor: 'measure' | 'page';
	part?: string;
	measure?: number;
	at?: number;
	dx?: number;
	dy?: number;
	page?: number;
	x?: number;
	y?: number;
	size?: number | null;
}

/** 新增一筆小節錨定或頁面錨定插入文字。 */
export function insertAnchoredTextCommand(
	project: JianpuProject,
	text: string,
	options: AnchoredTextOptions,
): boolean {
	const trimmed = text.trim();
	if (!trimmed) return false;
	if (!project.texts) project.texts = [];
	if (options.anchor === 'measure') {
		project.texts.push({
			anchor: 'measure',
			part: options.part,
			measure: Math.max(1, options.measure ?? 1),
			at: Math.max(0, options.at ?? 0),
			dx: options.dx ?? 0,
			dy: options.dy ?? -16,
			text: trimmed,
			class: 'inserted',
			size: options.size ?? null,
		});
		return true;
	}
	project.texts.push({
		anchor: 'page',
		page: Math.max(1, options.page ?? 1),
		x: Math.max(0.02, Math.min(0.98, options.x ?? 0.5)),
		y: Math.max(0.02, Math.min(0.98, options.y ?? 0.9)),
		text: trimmed,
		class: 'inserted',
		size: options.size ?? null,
	});
	return true;
}

/** 拖曳或調整指定索引之錨定文字位置（dx/dy 或頁面比例 x/y）。 */
export function moveAnchoredTextCommand(
	project: JianpuProject,
	index: number,
	pos: { dx?: number; dy?: number; x?: number; y?: number },
): boolean {
	const item = project.texts?.[index];
	if (!item) return false;
	let changed = false;
	if (item.anchor === 'measure') {
		if (pos.dx !== undefined && Number.isFinite(pos.dx) && item.dx !== pos.dx) {
			item.dx = Number(pos.dx.toFixed(1));
			changed = true;
		}
		if (pos.dy !== undefined && Number.isFinite(pos.dy) && item.dy !== pos.dy) {
			item.dy = Number(pos.dy.toFixed(1));
			changed = true;
		}
		return changed;
	}
	if (pos.x !== undefined && Number.isFinite(pos.x)) {
		const nx = Math.max(0.02, Math.min(0.98, Number(pos.x.toFixed(4))));
		if (item.x !== nx) {
			item.x = nx;
			changed = true;
		}
	}
	if (pos.y !== undefined && Number.isFinite(pos.y)) {
		const ny = Math.max(0.02, Math.min(0.98, Number(pos.y.toFixed(4))));
		if (item.y !== ny) {
			item.y = ny;
			changed = true;
		}
	}
	return changed;
}

/** 將偏移向量夾限並四捨五入至小數一位；全為 0 時回傳 null。 */
function normalizeOffset2D(pos: Offset2D): Offset2D | null {
	const dx = Number(clampFinite(pos.dx, -400, 400, 0).toFixed(1));
	const dy = Number(clampFinite(pos.dy, -400, 400, 0).toFixed(1));
	return dx === 0 && dy === 0 ? null : { dx, dy };
}

/** 調整指定分部與小節的小節號錨點偏移（數值皆為 0 時清除欄位）。 */
export function moveMeasureNumberAnchorCommand(
	project: JianpuProject,
	partIdx: number,
	measureNo: number,
	pos: Offset2D,
): boolean {
	const ctx = getMeasureContext(project, partIdx, measureNo);
	if (!ctx) return false;
	const next = normalizeOffset2D(pos);
	const prev = ctx.pm.measureNoOffset;
	if (!next) {
		if (!prev) return false;
		delete ctx.pm.measureNoOffset;
		return true;
	}
	if (prev && prev.dx === next.dx && prev.dy === next.dy) return false;
	ctx.pm.measureNoOffset = next;
	return true;
}

/** 調整目前小節號顯示模式（行首或行尾）的全曲小節號基準向量，不更動個別小節錨點。 */
export function moveMeasureNumberBaseOffsetCommand(project: JianpuProject, pos: Offset2D): boolean {
	const ly = resolveLayout(project.layout);
	if (ly.measureNoPosition === 'none') return false;
	const modeKey = ly.measureNoPosition;
	const next = normalizeOffset2D(pos);
	const prev = project.layout.measureNoOffset?.[modeKey];
	if (!next) {
		if (!prev) return false;
		if (project.layout.measureNoOffset) {
			delete project.layout.measureNoOffset[modeKey];
			if (!project.layout.measureNoOffset.lineStart && !project.layout.measureNoOffset.lineEnd) {
				delete project.layout.measureNoOffset;
			}
		}
		return true;
	}
	if (prev && prev.dx === next.dx && prev.dy === next.dy) return false;
	project.layout.measureNoOffset = {
		...project.layout.measureNoOffset,
		[modeKey]: next,
	};
	return true;
}

/** 依相對步距微調單一小節號錨點或目前模式的小節號基準向量。 */
export function nudgeMeasureNumberCommand(
	project: JianpuProject,
	sel: EditorSelection,
	dx: number,
	dy: number,
	mode: 'anchor' | 'base',
): boolean {
	if (sel.kind !== 'measureNo') return false;
	const ly = resolveLayout(project.layout);
	if (ly.measureNoPosition === 'none') return false;
	if (mode === 'base') {
		const cur = ly.measureNoOffset[ly.measureNoPosition];
		return moveMeasureNumberBaseOffsetCommand(project, {
			dx: cur.dx + dx,
			dy: cur.dy + dy,
		});
	}
	const ctx = getMeasureContext(project, sel.partIdx, sel.measureNo);
	if (!ctx) return false;
	const cur = ctx.pm.measureNoOffset ?? { dx: 0, dy: 0 };
	return moveMeasureNumberAnchorCommand(project, sel.partIdx, sel.measureNo, {
		dx: cur.dx + dx,
		dy: cur.dy + dy,
	});
}

/** 清除指定分部與小節的小節號錨點偏移，恢復至基準位置。 */
export function resetMeasureNumberOffsetCommand(
	project: JianpuProject,
	partIdx: number,
	measureNo: number,
): boolean {
	return moveMeasureNumberAnchorCommand(project, partIdx, measureNo, { dx: 0, dy: 0 });
}

/** 將目前顯示模式的小節號基準向量與指定分部所有小節號錨點偏移歸零。 */
export function resetAllMeasureNumberOffsetsCommand(project: JianpuProject, partIdx: number): boolean {
	const part = project.parts[partIdx];
	if (!part) return false;
	let changed = moveMeasureNumberBaseOffsetCommand(project, { dx: 0, dy: 0 });
	for (const pm of part.measures) {
		if (pm.measureNoOffset) {
			delete pm.measureNoOffset;
			changed = true;
		}
	}
	return changed;
}

/** 調整單顆歌詞事件的錨點偏移（數值皆為 0 時清除欄位）。 */
export function moveLyricAnchorCommand(project: JianpuProject, sel: EditorSelection, pos: Offset2D): boolean {
	if (sel.kind !== 'lyric') return false;
	const ctx = getTargetEvent(project, sel);
	const ly = ctx?.ev.lyrics.find((item) => item.verse === sel.verse);
	if (!ly) return false;
	const next = normalizeOffset2D(pos);
	const prev = ly.offset;
	if (!next) {
		if (!prev) return false;
		delete ly.offset;
		return true;
	}
	if (prev && prev.dx === next.dx && prev.dy === next.dy) return false;
	ly.offset = next;
	return true;
}

/** 調整指定段數（verse）的全曲整行歌詞基礎偏移向量，不更動單顆事件錨點。 */
export function moveLyricVerseOffsetCommand(project: JianpuProject, verse: number, pos: Offset2D): boolean {
	if (!Number.isInteger(verse) || verse < 1) return false;
	const key = String(verse);
	const next = normalizeOffset2D(pos);
	const prev = project.layout.lyricOffsets?.[key];
	if (!next) {
		if (!prev) return false;
		if (project.layout.lyricOffsets) {
			delete project.layout.lyricOffsets[key];
			if (Object.keys(project.layout.lyricOffsets).length === 0) {
				delete project.layout.lyricOffsets;
			}
		}
		return true;
	}
	if (prev && prev.dx === next.dx && prev.dy === next.dy) return false;
	project.layout.lyricOffsets = {
		...project.layout.lyricOffsets,
		[key]: next,
	};
	return true;
}

/** 依相對步距微調單顆歌詞錨點或整段（verse）歌詞基礎向量。 */
export function nudgeLyricCommand(
	project: JianpuProject,
	sel: EditorSelection,
	dx: number,
	dy: number,
	mode: 'anchor' | 'verse',
): boolean {
	if (sel.kind !== 'lyric') return false;
	if (mode === 'verse') {
		const cur = resolveLayout(project.layout).lyricOffsets[String(sel.verse)] ?? { dx: 0, dy: 0 };
		return moveLyricVerseOffsetCommand(project, sel.verse, { dx: cur.dx + dx, dy: cur.dy + dy });
	}
	const ctx = getTargetEvent(project, sel);
	const ly = ctx?.ev.lyrics.find((item) => item.verse === sel.verse);
	if (!ly) return false;
	const cur = ly.offset ?? { dx: 0, dy: 0 };
	return moveLyricAnchorCommand(project, sel, { dx: cur.dx + dx, dy: cur.dy + dy });
}

/** 清除單顆歌詞事件的錨點偏移（保留歌詞文字）。 */
export function resetLyricOffsetCommand(project: JianpuProject, sel: EditorSelection): boolean {
	return moveLyricAnchorCommand(project, sel, { dx: 0, dy: 0 });
}

/** 將全曲整段歌詞基礎向量與指定分部所有單顆歌詞錨點偏移歸零。 */
export function resetAllLyricOffsetsCommand(project: JianpuProject, partIdx: number): boolean {
	const part = project.parts[partIdx];
	if (!part) return false;
	let changed = false;
	if (project.layout.lyricOffsets) {
		if (Object.keys(project.layout.lyricOffsets).length > 0) changed = true;
		delete project.layout.lyricOffsets;
	}
	for (const pm of part.measures) {
		for (const v of pm.voices) {
			for (const ev of v.events) {
				for (const ly of ev.lyrics) {
					if (ly.offset) {
						delete ly.offset;
						changed = true;
					}
				}
			}
		}
	}
	return changed;
}

/** 單獨覆寫或清除指定錨定插入文字之字級（pt）。 */
export function setAnchoredTextSizeCommand(
	project: JianpuProject,
	index: number,
	size: number | null,
): boolean {
	const item = project.texts?.[index];
	if (!item) return false;
	if (size !== null && !Number.isFinite(size)) return false;
	const normalized = size === null ? null : clampFinite(Number(size.toFixed(1)), 6, 48, 12);
	if ((item.size ?? null) === normalized) return false;
	item.size = normalized;
	return true;
}

/**
 * 設定分部的記譜方式與譜號，不改動音高。首次切換成五線譜而沒有譜號時，依音高判斷一次並保存。
 *
 * @param change `clef` 為 `auto` 時重新依目前音高判斷
 */
export function setPartNotationCommand(
	project: JianpuProject,
	partIdx: number,
	change: { notation?: Notation; clef?: Clef | 'auto' },
): boolean {
	const part = project.parts[partIdx];
	if (!part) return false;
	const notation = change.notation ?? part.notation ?? 'jianpu';
	let changed = false;
	// 大譜表的兩個分部一起切換記譜方式，譜號各自保存
	for (const idx of partViewIndices(project, partIdx)) {
		if (idx !== partIdx) changed = setNotation(project.parts[idx]!, notation) || changed;
	}
	const clef = change.clef === 'auto' ? inferClef(part) : (change.clef ?? part.clef);
	if (clef && clef !== part.clef) {
		part.clef = clef;
		changed = true;
	}
	return setNotation(part, notation) || changed;
}

/** 設定單一分部的記譜方式；改為五線譜時一併決定譜號。 */
function setNotation(part: Part, notation: Notation): boolean {
	const clef = notation === 'staff' ? (part.clef ?? resolveClef(part)) : part.clef;
	if (notation === (part.notation ?? 'jianpu') && clef === part.clef) return false;
	part.notation = notation;
	if (clef) part.clef = clef;
	return true;
}
