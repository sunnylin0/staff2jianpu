/** 編輯器的播放：開始、暫停與停止，並將播放位置換算成畫面上要標示的音符。 */
import { partViewIndices } from './grand-staff';
import {
	buildPlaybackTimeline,
	type PlaybackCursorSlice,
	type PlaybackTimeline,
	type PlayerState,
} from './playback';
import { clampFinite } from './numeric';
import { rowPrefix, type WorkspaceCore } from './workspace-core';

export interface PlaybackHost {
	getState(): PlayerState;
	play(
		timeline: PlaybackTimeline,
		onCursor: (active: PlaybackCursorSlice[]) => void,
		onStateChange: (state: PlayerState) => void,
	): void;
	pause(): void;
	resume(): void;
	stop(): void;
}

export interface PlaybackControl {
	toggle(options?: { scope?: 'part' | 'all'; startMeasureNo?: number }): PlayerState;
	stop(): void;
	/** 樂譜改變後，將起播小節限制在現有的小節範圍內。 */
	clampStart(): void;
}

export function createPlaybackControl(
	{ state, emit, showStatus }: WorkspaceCore,
	player: PlaybackHost | undefined,
): PlaybackControl {
	function clampMeasureNo(measureNo: number): number {
		const measures = state.project?.global.measures ?? [];
		const firstNo = measures[0]?.no ?? 1;
		const lastNo = measures[measures.length - 1]?.no ?? firstNo;
		return Math.trunc(clampFinite(measureNo, firstNo, Math.max(firstNo, lastNo), firstNo));
	}

	function clampStart(): void {
		state.playStartMeasureNo = clampMeasureNo(state.playStartMeasureNo);
	}

	function setPlayerState(next: PlayerState): PlayerState {
		state.playbackState = next;
		emit(['playback']);
		return next;
	}

	function clearCursors(): void {
		state.playingJianpuSelectors = [];
		state.autoScrollKey = '';
	}

	function stop(): void {
		player?.stop();
		const wasActive =
			state.playbackState !== 'stopped' ||
			state.playingJianpuSelectors.length > 0 ||
			state.autoScrollKey !== '';
		clearCursors();
		state.playbackState = 'stopped';
		if (wasActive) emit(['playback']);
	}

	function showCursors(cursors: PlaybackCursorSlice[]): void {
		if (cursors.length === 0) {
			if (state.playingJianpuSelectors.length > 0) {
				state.playingJianpuSelectors = [];
				emit(['playback']);
			}
			return;
		}
		const { project, viewMode, activePartIdx } = state;
		const visibleParts =
			viewMode === 'part' && project ? new Set(partViewIndices(project, activePartIdx)) : null;
		const visible = cursors.filter((cur) => !visibleParts || visibleParts.has(cur.partIdx));
		state.playingJianpuSelectors = visible.map(
			(cur) =>
				`${rowPrefix(state, cur.partIdx)}.selectable[data-select-type="pitch"][data-measure-no="${cur.measureNo}"][data-voice-idx="${cur.voiceIdx}"][data-event-idx="${cur.eventIdx}"]`,
		);
		const [first] = visible;
		if (first) state.autoScrollKey = `${first.measureNo}:${first.voiceIdx}:${first.eventIdx}`;
		emit(['playback']);
	}

	function toggle(options?: { scope?: 'part' | 'all'; startMeasureNo?: number }): PlayerState {
		const { project, activePartIdx } = state;
		if (!project || !player) return state.playbackState;
		const current = player.getState();
		if (current === 'playing') {
			player.pause();
			return setPlayerState('paused');
		}
		if (current === 'paused') {
			player.resume();
			return setPlayerState('playing');
		}

		const startNo = clampMeasureNo(options?.startMeasureNo ?? state.playStartMeasureNo);
		state.playStartMeasureNo = startNo;
		const timeline = buildPlaybackTimeline(project, {
			partIdx: options?.scope === 'all' ? null : partViewIndices(project, activePartIdx),
			startMeasureNo: startNo,
		});
		if (timeline.totalDurationSec <= 0) {
			showStatus('無可播放的小節內容');
			return state.playbackState;
		}
		setPlayerState('playing');
		player.play(timeline, showCursors, (next) => {
			if (next === 'stopped') clearCursors();
			setPlayerState(next);
		});
		return state.playbackState;
	}

	return { toggle, stop, clampStart };
}
