import type {
	CanonicalPitch,
	DurationValue,
	GlobalMeasure,
	JianpuProject,
	NoteEvent,
	PartMeasure,
} from './types';

export interface PlaybackOptions {
	/** 指定單一分部索引；為 null 或 undefined 時合奏全曲所有分部 */
	partIdx?: number | null;
	/** 起播小節號（預設從第 1 小節） */
	startMeasureNo?: number;
}

export interface PlaybackSoundNote {
	midi: number;
	startSec: number;
	durationSec: number;
	partIdx: number;
	velocity: number;
}

export interface PlaybackCursorSlice {
	startSec: number;
	endSec: number;
	partIdx: number;
	measureNo: number;
	voiceIdx: number;
	eventIdx: number;
}

export interface PlaybackTimeline {
	sounds: PlaybackSoundNote[];
	cursors: PlaybackCursorSlice[];
	totalDurationSec: number;
	measurePassOrder: number[];
}

export type PlayerState = 'stopped' | 'playing' | 'paused';

const STEP_SEMITONES: Record<CanonicalPitch['step'], number> = {
	C: 0,
	D: 2,
	E: 4,
	F: 5,
	G: 7,
	A: 9,
	B: 11,
};

const DURATION_QUARTERS: Record<DurationValue, number> = {
	'1': 4,
	'2': 2,
	'4': 1,
	'8': 0.5,
	'16': 0.25,
	'32': 0.125,
	'64': 0.0625,
};

function pitchToMidi(pitch: CanonicalPitch): number {
	return (pitch.octave + 1) * 12 + STEP_SEMITONES[pitch.step] + pitch.alter;
}

function midiToFrequency(midi: number): number {
	return 440 * Math.pow(2, (midi - 69) / 12);
}

function parseTempoBeatQuarters(beat: string): number {
	const raw = beat.trim();
	let dots = 0;
	if (raw.endsWith('..')) dots = 2;
	else if (raw.endsWith('.')) dots = 1;
	const base = raw.replace(/\.+$/, '') as DurationValue;
	const baseQ = DURATION_QUARTERS[base] ?? 1;
	const dotMult = dots === 1 ? 1.5 : dots === 2 ? 1.75 : 1;
	return baseQ * dotMult;
}

function resolveQuarterBpm(tempo: { beat: string; bpm: number }): number {
	const safeBpm = Number.isFinite(tempo.bpm) && tempo.bpm > 0 ? Math.max(20, Math.min(360, tempo.bpm)) : 100;
	return safeBpm * parseTempoBeatQuarters(tempo.beat);
}

function eventDurationSec(ev: NoteEvent, quarterSec: number): number {
	const baseQ = DURATION_QUARTERS[ev.duration] ?? 1;
	const dotMult = ev.dots === 1 ? 1.5 : ev.dots === 2 ? 1.75 : 1;
	const tupletMult = ev.tuplet && ev.tuplet.actual > 0 ? ev.tuplet.normal / ev.tuplet.actual : 1;
	return baseQ * dotMult * tupletMult * quarterSec;
}

function parseVoltaPasses(volta: string | null): Set<number> | null {
	if (!volta) return null;
	const nums = new Set<number>();
	const rangeMatch = /(\d+)\s*-\s*(\d+)/.exec(volta);
	if (rangeMatch) {
		const start = Number(rangeMatch[1]);
		const end = Number(rangeMatch[2]);
		if (Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start < 16) {
			for (let n = start; n <= end; n++) nums.add(n);
			return nums;
		}
	}
	const matches = volta.match(/\d+/g);
	if (!matches || matches.length === 0) return null;
	for (const m of matches) {
		const val = Number(m);
		if (Number.isFinite(val) && val > 0) nums.add(val);
	}
	return nums.size > 0 ? nums : null;
}

interface MeasurePass {
	gm: GlobalMeasure;
	startSec: number;
	durationSec: number;
	quarterSec: number;
}

function maxVoltaForRepeatEnd(globalMeasures: GlobalMeasure[], anchorIdx: number, endIdx: number): number {
	let maxPass = 2;
	for (let k = anchorIdx; k < globalMeasures.length; k++) {
		const passes = parseVoltaPasses(globalMeasures[k]!.volta);
		if (passes) {
			for (const p of passes) {
				if (p > maxPass) maxPass = p;
			}
		}
		if (
			k > endIdx &&
			(!passes || globalMeasures[k]!.barLeft === 'repeatStart' || globalMeasures[k]!.barRight === 'repeatEnd')
		) {
			break;
		}
	}
	return Math.min(8, maxPass);
}

function expandMeasurePasses(globalMeasures: GlobalMeasure[], startMeasureNo?: number): MeasurePass[] {
	if (globalMeasures.length === 0) return [];
	const allPasses: MeasurePass[] = [];
	const repeatTriggers = new Map<number, number>();
	const passCountByAnchor = new Map<number, number>();

	let repeatAnchorIdx = 0;
	let currentQuarterBpm = resolveQuarterBpm(globalMeasures[0]?.tempo ?? { beat: '4', bpm: 100 });
	let currentTimeSec = 0;
	let idx = 0;
	let safetySteps = 0;
	const maxSteps = globalMeasures.length * 8 + 32;

	while (idx < globalMeasures.length && safetySteps < maxSteps) {
		safetySteps += 1;
		const gm = globalMeasures[idx]!;
		if (gm.barLeft === 'repeatStart') {
			repeatAnchorIdx = idx;
		}
		if (gm.tempo) {
			currentQuarterBpm = resolveQuarterBpm(gm.tempo);
		}
		const quarterSec = 60 / currentQuarterBpm;

		const currentPass = passCountByAnchor.get(repeatAnchorIdx) ?? 1;
		const allowedVoltas = parseVoltaPasses(gm.volta);
		if (allowedVoltas && !allowedVoltas.has(currentPass)) {
			idx += 1;
			continue;
		}

		const measureQuarters = (gm.time[0] * 4) / gm.time[1];
		const durationSec = measureQuarters * quarterSec;
		allPasses.push({
			gm,
			startSec: currentTimeSec,
			durationSec,
			quarterSec,
		});
		currentTimeSec += durationSec;

		if (gm.barRight === 'repeatEnd') {
			const usedRepeats = repeatTriggers.get(idx) ?? 0;
			const maxPass = maxVoltaForRepeatEnd(globalMeasures, repeatAnchorIdx, idx);
			if (usedRepeats < maxPass - 1) {
				repeatTriggers.set(idx, usedRepeats + 1);
				passCountByAnchor.set(repeatAnchorIdx, currentPass + 1);
				idx = repeatAnchorIdx;
				continue;
			}
			repeatAnchorIdx = idx + 1;
		}
		idx += 1;
	}

	if (startMeasureNo === undefined || startMeasureNo <= (globalMeasures[0]?.no ?? 1)) {
		return allPasses;
	}
	const trimIdx = allPasses.findIndex((p) => p.gm.no >= startMeasureNo);
	if (trimIdx < 0) return [];
	const offsetSec = allPasses[trimIdx]!.startSec;
	return allPasses.slice(trimIdx).map((p) => ({
		...p,
		startSec: p.startSec - offsetSec,
	}));
}

interface ScheduledPartEvent {
	eventIdx: number;
	ev: NoteEvent;
	startSec: number;
	durationSec: number;
}

function scheduleVoiceEventsInMeasure(
	events: NoteEvent[],
	measureStartSec: number,
	quarterSec: number,
): ScheduledPartEvent[] {
	const result: ScheduledPartEvent[] = [];
	let cursorSec = measureStartSec;
	let i = 0;

	while (i < events.length) {
		if (events[i]!.grace) {
			const graceItems: Array<{ eventIdx: number; ev: NoteEvent }> = [];
			while (i < events.length && events[i]!.grace) {
				graceItems.push({ eventIdx: i, ev: events[i]! });
				i += 1;
			}
			const nextMain = i < events.length ? { eventIdx: i, ev: events[i]! } : null;
			if (nextMain) {
				const rawMainDur = eventDurationSec(nextMain.ev, quarterSec);
				const stealTotal = Math.min(rawMainDur * 0.4, graceItems.length * Math.min(0.08, quarterSec * 0.16));
				const eachGraceDur = graceItems.length > 0 ? stealTotal / graceItems.length : 0;
				for (const g of graceItems) {
					result.push({
						eventIdx: g.eventIdx,
						ev: g.ev,
						startSec: cursorSec,
						durationSec: eachGraceDur,
					});
					cursorSec += eachGraceDur;
				}
				const remainMainDur = Math.max(0.01, rawMainDur - stealTotal);
				result.push({
					eventIdx: nextMain.eventIdx,
					ev: nextMain.ev,
					startSec: cursorSec,
					durationSec: remainMainDur,
				});
				cursorSec += remainMainDur;
				i += 1;
			} else {
				const eachDur = Math.min(0.06, quarterSec * 0.12);
				for (const g of graceItems) {
					result.push({
						eventIdx: g.eventIdx,
						ev: g.ev,
						startSec: cursorSec,
						durationSec: eachDur,
					});
					cursorSec += eachDur;
				}
			}
			continue;
		}

		const ev = events[i]!;
		const dur = eventDurationSec(ev, quarterSec);
		result.push({
			eventIdx: i,
			ev,
			startSec: cursorSec,
			durationSec: dur,
		});
		cursorSec += dur;
		i += 1;
	}

	return result;
}

function clearVoicePendingTies(pendingTies: Map<string, PlaybackSoundNote>, tiePrefix: string): void {
	for (const key of [...pendingTies.keys()]) {
		if (key.startsWith(tiePrefix)) pendingTies.delete(key);
	}
}

function clearHigherVoicePendingTies(
	pendingTies: Map<string, PlaybackSoundNote>,
	partIdx: number,
	activeVoiceCount: number,
): void {
	const partPrefix = `${partIdx}:`;
	for (const key of [...pendingTies.keys()]) {
		if (!key.startsWith(partPrefix)) continue;
		const rest = key.slice(partPrefix.length);
		const vIdx = Number(rest.slice(0, rest.indexOf(':')));
		if (Number.isFinite(vIdx) && vIdx >= activeVoiceCount) {
			pendingTies.delete(key);
		}
	}
}

/**
 * 依據專案檔的 `CanonicalPitch` 與 `global.measures` 建立純資料播放時間軸，
 * 完全忽略各分部簡譜固定調與移八度顯示，並支援跨小節連結線合併、反覆／跳房展開與休止符游標高亮。
 */
export function buildPlaybackTimeline(
	project: JianpuProject,
	options: PlaybackOptions = {},
): PlaybackTimeline {
	const passes = expandMeasurePasses(project.global.measures, options.startMeasureNo);
	if (passes.length === 0) {
		return { sounds: [], cursors: [], totalDurationSec: 0, measurePassOrder: [] };
	}

	const partIndices =
		options.partIdx !== null && options.partIdx !== undefined
			? [options.partIdx].filter((idx) => idx >= 0 && idx < project.parts.length)
			: project.parts.map((_, idx) => idx);

	const sounds: PlaybackSoundNote[] = [];
	const cursors: PlaybackCursorSlice[] = [];
	const totalDurationSec = passes[passes.length - 1]!.startSec + passes[passes.length - 1]!.durationSec;

	for (const partIdx of partIndices) {
		const part = project.parts[partIdx]!;
		const byNo = new Map<number, PartMeasure>(part.measures.map((m) => [m.no, m]));
		const pendingTies = new Map<string, PlaybackSoundNote>();

		for (const pass of passes) {
			const pm = byNo.get(pass.gm.no);
			if (!pm || (pm.multiRest && pm.multiRest > 1) || pm.voices.length === 0) {
				pendingTies.clear();
				continue;
			}
			clearHigherVoicePendingTies(pendingTies, partIdx, pm.voices.length);

			for (let voiceIdx = 0; voiceIdx < pm.voices.length; voiceIdx++) {
				const events = pm.voices[voiceIdx]!.events;
				const scheduled = scheduleVoiceEventsInMeasure(events, pass.startSec, pass.quarterSec);
				const tiePrefix = `${partIdx}:${voiceIdx}:`;

				for (const item of scheduled) {
					const { ev, startSec, durationSec, eventIdx } = item;
					cursors.push({
						startSec,
						endSec: startSec + durationSec,
						partIdx,
						measureNo: pass.gm.no,
						voiceIdx,
						eventIdx,
					});

					if (ev.type === 'rest' || ev.pitches.length === 0) {
						if (!ev.grace) clearVoicePendingTies(pendingTies, tiePrefix);
						continue;
					}

					const velocity = ev.grace ? 0.5 : voiceIdx === 0 ? 0.78 : 0.58;
					const currentMidis = new Set<number>();

					for (const pitch of ev.pitches) {
						const midi = pitchToMidi(pitch);
						currentMidis.add(midi);
						const tieKey = `${tiePrefix}${midi}`;
						const existingTied = !ev.grace ? pendingTies.get(tieKey) : undefined;
						if (existingTied) {
							existingTied.durationSec += durationSec;
							if (!ev.tieStart) {
								pendingTies.delete(tieKey);
							}
						} else {
							const noteObj: PlaybackSoundNote = {
								midi,
								startSec,
								durationSec,
								partIdx,
								velocity,
							};
							sounds.push(noteObj);
							if (!ev.grace && ev.tieStart) {
								pendingTies.set(tieKey, noteObj);
							}
						}
					}

					if (!ev.grace) {
						for (const key of [...pendingTies.keys()]) {
							if (key.startsWith(tiePrefix)) {
								const tiedMidi = Number(key.slice(tiePrefix.length));
								if (!currentMidis.has(tiedMidi)) {
									pendingTies.delete(key);
								}
							}
						}
					}
				}
			}
		}
	}

	sounds.sort((a, b) => a.startSec - b.startSec);
	cursors.sort((a, b) => a.startSec - b.startSec);

	return {
		sounds,
		cursors,
		totalDurationSec,
		measurePassOrder: passes.map((p) => p.gm.no),
	};
}

interface ActiveVoiceNode {
	stopAt: (whenSec: number) => void;
}

/**
 * 瀏覽器離線 Web Audio 合成播放器：以 Lookahead 排程暖音色振盪器與游標高亮回呼，
 * 支援播放、暫停、續播與停止歸零。
 */
export class ScorePlayer {
	private ctx: AudioContext | null = null;
	private state: PlayerState = 'stopped';
	private timeline: PlaybackTimeline | null = null;
	private onCursor: ((active: PlaybackCursorSlice[]) => void) | null = null;
	private onStateChange: ((state: PlayerState) => void) | null = null;

	private playOriginCtxSec = 0;
	private pausedAtSongSec = 0;
	private nextSoundIndex = 0;
	private cursorHintIdx = 0;
	private schedulerTimer: number | null = null;
	private rafId: number | null = null;
	private activeNodes = new Set<ActiveVoiceNode>();

	getState(): PlayerState {
		return this.state;
	}

	getCurrentSongSec(): number {
		if (this.state === 'playing' && this.ctx) {
			return Math.max(0, this.ctx.currentTime - this.playOriginCtxSec);
		}
		return this.pausedAtSongSec;
	}

	play(
		timeline: PlaybackTimeline,
		onCursor: (active: PlaybackCursorSlice[]) => void,
		onStateChange?: (state: PlayerState) => void,
	): void {
		this.stopInternal(false);
		this.timeline = timeline;
		this.onCursor = onCursor;
		this.onStateChange = onStateChange ?? null;
		this.pausedAtSongSec = 0;
		this.nextSoundIndex = 0;
		this.cursorHintIdx = 0;
		this.startEngineFromOffset(0);
	}

	pause(): void {
		if (this.state !== 'playing' || !this.ctx) return;
		this.pausedAtSongSec = Math.max(0, this.ctx.currentTime - this.playOriginCtxSec);
		this.clearTimersAndNodes();
		this.setState('paused');
	}

	resume(): void {
		if (this.state !== 'paused' || !this.timeline) return;
		const songSec = this.pausedAtSongSec;
		this.nextSoundIndex = this.timeline.sounds.findIndex((s) => s.startSec >= songSec - 0.01);
		if (this.nextSoundIndex < 0) this.nextSoundIndex = this.timeline.sounds.length;
		this.cursorHintIdx = 0;
		this.startEngineFromOffset(songSec);
	}

	stop(): void {
		this.stopInternal(true);
	}

	private stopInternal(notify: boolean): void {
		this.clearTimersAndNodes();
		this.pausedAtSongSec = 0;
		this.nextSoundIndex = 0;
		this.cursorHintIdx = 0;
		this.onCursor?.([]);
		if (notify) {
			this.setState('stopped');
		} else {
			this.state = 'stopped';
		}
	}

	private setState(next: PlayerState): void {
		this.state = next;
		this.onStateChange?.(next);
	}

	private ensureAudioContext(): AudioContext | null {
		if (typeof window === 'undefined') return null;
		if (!this.ctx) {
			const Ctor = window.AudioContext;
			if (!Ctor) return null;
			this.ctx = new Ctor();
		}
		if (this.ctx.state === 'suspended') {
			void this.ctx.resume();
		}
		return this.ctx;
	}

	private startEngineFromOffset(songSec: number): void {
		const ctx = this.ensureAudioContext();
		if (!ctx || !this.timeline) {
			this.setState('stopped');
			return;
		}
		this.playOriginCtxSec = ctx.currentTime - songSec;
		this.setState('playing');
		this.scheduleAhead();
		this.schedulerTimer = window.setInterval(() => this.scheduleAhead(), 25);
		this.tickCursor();
	}

	private clearTimersAndNodes(): void {
		if (this.schedulerTimer !== null) {
			window.clearInterval(this.schedulerTimer);
			this.schedulerTimer = null;
		}
		if (this.rafId !== null) {
			window.cancelAnimationFrame(this.rafId);
			this.rafId = null;
		}
		const now = this.ctx?.currentTime ?? 0;
		for (const node of this.activeNodes) {
			node.stopAt(now + 0.025);
		}
		this.activeNodes.clear();
	}

	private scheduleAhead(): void {
		if (this.state !== 'playing' || !this.ctx || !this.timeline) return;
		const lookaheadSec = 0.14;
		const songNow = this.ctx.currentTime - this.playOriginCtxSec;

		while (this.nextSoundIndex < this.timeline.sounds.length) {
			const sound = this.timeline.sounds[this.nextSoundIndex]!;
			if (sound.startSec > songNow + lookaheadSec) break;
			this.triggerSound(sound, this.playOriginCtxSec + sound.startSec);
			this.nextSoundIndex += 1;
		}
	}

	private triggerSound(sound: PlaybackSoundNote, whenCtxSec: number): void {
		if (!this.ctx) return;
		const ctx = this.ctx;
		const start = Math.max(ctx.currentTime, whenCtxSec);
		const playDur = Math.max(0.05, sound.durationSec);
		const releaseEnd = start + playDur;

		const oscMain = ctx.createOscillator();
		const oscHarm = ctx.createOscillator();
		const filter = ctx.createBiquadFilter();
		const gain = ctx.createGain();
		const harmGain = ctx.createGain();

		const freq = midiToFrequency(sound.midi);
		oscMain.type = 'triangle';
		oscMain.frequency.setValueAtTime(freq, start);
		oscHarm.type = 'sine';
		oscHarm.frequency.setValueAtTime(freq * 2, start);
		harmGain.gain.setValueAtTime(0.18, start);

		filter.type = 'lowpass';
		filter.frequency.setValueAtTime(Math.min(4800, freq * 5), start);

		const peakGain = Math.min(0.28, sound.velocity * 0.28);
		gain.gain.setValueAtTime(0.0001, start);
		gain.gain.linearRampToValueAtTime(peakGain, start + 0.015);
		gain.gain.exponentialRampToValueAtTime(
			Math.max(0.0001, peakGain * 0.68),
			start + Math.min(0.14, playDur * 0.6),
		);
		gain.gain.setValueAtTime(Math.max(0.0001, peakGain * 0.62), Math.max(start + 0.02, releaseEnd - 0.03));
		gain.gain.linearRampToValueAtTime(0.0001, releaseEnd + 0.03);

		oscMain.connect(filter);
		oscHarm.connect(harmGain);
		harmGain.connect(filter);
		filter.connect(gain);
		gain.connect(ctx.destination);

		const voiceHandle: ActiveVoiceNode = {
			stopAt: (t: number) => {
				try {
					gain.gain.cancelScheduledValues(ctx.currentTime);
					gain.gain.setValueAtTime(gain.gain.value || 0.0001, ctx.currentTime);
					gain.gain.linearRampToValueAtTime(0.0001, t);
					oscMain.stop(t + 0.01);
					oscHarm.stop(t + 0.01);
				} catch {
					// 忽略已停止節點錯誤
				}
			},
		};
		this.activeNodes.add(voiceHandle);

		oscMain.onended = () => {
			this.activeNodes.delete(voiceHandle);
			oscMain.disconnect();
			oscHarm.disconnect();
			harmGain.disconnect();
			filter.disconnect();
			gain.disconnect();
		};

		oscMain.start(start);
		oscHarm.start(start);
		oscMain.stop(releaseEnd + 0.04);
		oscHarm.stop(releaseEnd + 0.04);
	}

	private tickCursor = (): void => {
		if (this.state !== 'playing' || !this.ctx || !this.timeline) return;
		const songSec = this.ctx.currentTime - this.playOriginCtxSec;
		if (songSec >= this.timeline.totalDurationSec + 0.04) {
			this.stop();
			return;
		}
		const cursors = this.timeline.cursors;
		while (this.cursorHintIdx < cursors.length && cursors[this.cursorHintIdx]!.endSec <= songSec) {
			this.cursorHintIdx += 1;
		}
		const active: PlaybackCursorSlice[] = [];
		for (let i = this.cursorHintIdx; i < cursors.length; i++) {
			const c = cursors[i]!;
			if (c.startSec > songSec) break;
			if (c.endSec > songSec) active.push(c);
		}
		this.onCursor?.(active);
		this.rafId = window.requestAnimationFrame(this.tickCursor);
	};
}
