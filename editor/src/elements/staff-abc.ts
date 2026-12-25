/** 將五線譜小節轉成交給 abcjs 的單行 ABC；只含音高、時值、符槓、連音與倚音，其他記號由本專案繪製。 */
import { abcKeyName, buildTupletPrefix, durationToAbcSuffix, formatAbcPitch } from '../abc';
import { eventQuarterBeats, keyAlter } from '../theory';
import type { CanonicalPitch, NoteEvent } from '../types';
import { sameBeamGroup, ticksPerBeat, type BeamMeta } from './beaming';
import { isFullMeasureRest, type StaffMeasure } from './staff-elements';

const TICKS_PER_QUARTER = 192;
/** 小節線由本專案繪製，這裡只用來分隔小節。 */
export const HIDDEN_BAR = '[|]';

const isBeamable = (ev: NoteEvent): boolean =>
	ev.type !== 'rest' && ev.pitches.length > 0 && !['1', '2', '4'].includes(ev.duration);

/** 占滿整小節的休止符；4/4 以內一律以全休止符表示。 */
function fullMeasureRest(symbol: 'z' | 'x', [beats, beatType]: readonly [number, number]): string {
	const eighths = (beats * 8) / beatType;
	return `${symbol}${eighths > 8 && Number.isInteger(eighths) ? eighths : 8}`;
}

/** 依序列出主音，並附上緊接在前面的倚音；每個倚音可能是單音或和弦。 */
function groupGraces(events: readonly NoteEvent[]): Array<{ ev: NoteEvent; graces: CanonicalPitch[][] }> {
	let graces: CanonicalPitch[][] = [];
	return events.flatMap((ev) => {
		if (ev.grace) {
			if (ev.pitches.length > 0) graces.push(ev.pitches);
			return [];
		}
		const group = { ev, graces };
		graces = [];
		return [group];
	});
}

/** 單一聲部一小節的 ABC。 */
function voiceMeasureToAbc(measure: StaffMeasure, voiceIdx: number): string {
	const groups = groupGraces(measure.voices[voiceIdx] ?? []);
	const events = groups.map((group) => group.ev);
	if (events.length === 0) {
		return fullMeasureRest(voiceIdx === 0 && !measure.isBlank ? 'z' : 'x', measure.time);
	}
	if (isFullMeasureRest(events, measure.time)) return fullMeasureRest('z', measure.time);

	const keyAlters = keyAlter(measure.key);
	const measureAlters = new Map<string, number>();
	const beatTicks = ticksPerBeat(measure.time);
	let activeTupletId: string | null = null;
	let onset = 0;
	let prev: { ev: NoteEvent; meta: BeamMeta } | null = null;
	let out = '';
	events.forEach((ev, i) => {
		const tuplet = buildTupletPrefix(events, i, activeTupletId);
		activeTupletId = tuplet.nextTupletId;
		const meta: BeamMeta = {
			beatIndex: Math.floor((onset + 0.01) / beatTicks),
			tupletKey: activeTupletId,
			beam: ev.beam,
		};
		onset += eventQuarterBeats(ev) * TICKS_PER_QUARTER;
		const joined = prev && isBeamable(prev.ev) && isBeamable(ev) && sameBeamGroup(prev.meta, meta);
		prev = { ev, meta };

		const length = durationToAbcSuffix(ev.duration, ev.dots);
		const chordToAbc = (pitches: readonly CanonicalPitch[]): string => {
			const notes = pitches.map((p) => formatAbcPitch(p, measureAlters, keyAlters)).join('');
			return pitches.length > 1 ? `[${notes}]` : notes;
		};
		const graces = groups[i]!.graces.map(chordToAbc).join('');
		const gracePrefix = graces ? `{${graces}}` : '';
		let body = 'z';
		if (ev.type !== 'rest' && ev.pitches.length > 0) body = chordToAbc(ev.pitches);
		out += `${joined ? '' : ' '}${tuplet.prefix}${gracePrefix}${body}${length}`;
	});
	return out.trim();
}

/** 調號或拍號與前一小節不同時，寫在小節開頭的變更。 */
function signatureChange(measure: StaffMeasure, prev: StaffMeasure | undefined): string {
	if (!prev) return '';
	const key = measure.key === prev.key ? '' : `[K:${abcKeyName(measure.key)}]`;
	const time = measure.time.join('/') === prev.time.join('/') ? '' : `[M:${measure.time.join('/')}]`;
	return key + time;
}

/**
 * 產生一行樂譜的 ABC。譜號、調號、拍號取自第一個小節，之後的變更寫在小節開頭。
 *
 * @param measures 同一行的小節，至少一個
 */
export function staffLineToAbc(measures: readonly StaffMeasure[]): string {
	const first = measures[0]!;
	const voiceCount = Math.max(1, ...measures.map((m) => m.voices.length));
	const voiceIds = Array.from({ length: voiceCount }, (_, i) => i + 1);
	const lines = ['X:1', 'L:1/8', `M:${first.time.join('/')}`];
	if (voiceCount > 1) lines.push(`%%score (${voiceIds.join(' ')})`);
	lines.push(`K:${abcKeyName(first.key)} clef=${first.clef}`);
	for (const id of voiceIds) {
		const body = measures.map(
			(m, i) => signatureChange(m, measures[i - 1]) + voiceMeasureToAbc(m, id - 1) + ` ${HIDDEN_BAR}`,
		);
		if (voiceCount > 1) lines.push(`V:${id}`);
		lines.push(body.join(' '));
	}
	return lines.join('\n');
}
