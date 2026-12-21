import { measureBeats } from './jianpu';
import {
	jianpuToCanonicalPitch,
	pitchToJianpu,
	removePartJianpuKeySegment,
	resolveJianpuKey,
} from './theory';
import type { DurationValue, GlobalMeasure, JianpuProject, NoteEvent, Part, PartMeasure } from './types';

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
	| { kind: 'slur'; partIdx: number; slurId: string }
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
	for (const gm of globalMeasures) {
		const pm = byNo.get(gm.no);
		if (!pm || (pm.multiRest && pm.multiRest > 1)) continue;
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

/** 改寫選取音符（或單一和弦單音）簡譜級數 1–7，或傳入 0 轉為休止符；空小節可填入新音符。 */
export function setPitchDegreeCommand(project: JianpuProject, sel: EditorSelection, degree: number): boolean {
	if (sel.kind !== 'pitch') return false;
	const vCtx = getTargetVoice(project, sel);
	if (!vCtx) return false;
	if (vCtx.events.length === 0 && sel.eventIdx === 0 && degree >= 1 && degree <= 7) {
		const key = resolveJianpuKey(vCtx.part, vCtx.gm.no, vCtx.gm.key);
		const nextPitch = jianpuToCanonicalPitch(degree, 0, key, 0, vCtx.part.octaveBase, vCtx.part.octaveShift);
		vCtx.events.push({
			type: 'note',
			pitches: [nextPitch],
			duration: '4',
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
		});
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

/** 加減所選單音或整顆和弦／多選音符的高低八度（+1 升八度、-1 降八度）。 */
export function shiftOctaveCommand(
	project: JianpuProject,
	sel: EditorSelection,
	deltaOctave: 1 | -1,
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
			if (!p) continue;
			const nextOct = Math.max(1, Math.min(8, p.octave + deltaOctave));
			if (nextOct !== p.octave) {
				p.octave = nextOct;
				changed = true;
			}
		}
	}
	return changed;
}

/** 增減選取音符（或範圍內所有音符）時值（dir=+1 加長、-1 縮短）。 */
export function stepDurationCommand(project: JianpuProject, sel: EditorSelection, dir: 1 | -1): boolean {
	if (sel.kind !== 'pitch') return false;
	const ctx = getTargetEvent(project, sel);
	if (!ctx) return false;
	const indices = sel.range && sel.range.length > 0 ? sel.range : [sel.eventIdx];
	let changed = false;
	for (const i of indices) {
		const ev = ctx.events[i];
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

/** 切換選取音符的附點（0 ↔ 1）。 */
export function toggleDotCommand(project: JianpuProject, sel: EditorSelection): boolean {
	if (sel.kind !== 'pitch') return false;
	const ctx = getTargetEvent(project, sel);
	if (!ctx) return false;
	ctx.ev.dots = ctx.ev.dots > 0 ? 0 : 1;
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

/** 切換音符上的演奏記號（重音、斷奏、保持音或輪指震音）。 */
export function toggleArticulationCommand(
	project: JianpuProject,
	sel: EditorSelection,
	attr: 'accent' | 'staccato' | 'tenuto' | 'tremolo',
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
			ctx.events.splice(i, 1);
		}
		cleanupOrphanedSlursAndTuplets(ctx.part, ctx.events, removedSlurs, removedTuplets);
		return true;
	}

	if (sel.pitchIdx >= 0 && sel.pitchIdx < ctx.ev.pitches.length) {
		ctx.ev.pitches.splice(sel.pitchIdx, 1);
		ctx.ev.type = ctx.ev.pitches.length > 1 ? 'chord' : 'note';
		return true;
	}
	ctx.events.splice(sel.eventIdx, 1);
	return true;
}
