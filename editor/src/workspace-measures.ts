/** 以小節為單位的操作：複製、剪下、貼上、清空，以及設定換行與換頁。 */
import { findMeasureIn } from './measure-lookup';
import { hasAdjustedLines, setLineStartsCommand } from './editor';
import { partViewIndices } from './grand-staff';
import { moveLineStarts, toggleLineStart } from './line-starts';
import {
	clearMeasuresCommand,
	copyMeasures,
	missingMeasures,
	pasteMeasuresCommand,
	type MeasureClip,
} from './measure-clipboard';
import type { MeasureSelection } from './measure-selection';
import { reflowClip } from './note-reflow';
import { resolveLayout } from './styles';
import type { JianpuProject, Part } from './types';
import { widthScope, type WorkspaceCore } from './workspace-core';

/**
 * 切換小節的手動斷行（`sysBreak`）或換頁（`pageBreak`）標記。
 * 只異動使用者標記，保留原譜的 sysBreak，方便切回「依原譜」模式。
 *
 * @returns 找不到該小節時為 `false`
 */
export function toggleMeasureBreak(
	part: Part,
	measureNo: number,
	kind: 'sysBreak' | 'pageBreak',
	enabled: boolean,
): boolean {
	const pm = findMeasureIn(part.measures, measureNo);
	if (!pm) return false;
	if (kind === 'sysBreak') {
		pm.manualBreak = enabled;
	} else {
		pm.pageBreak = enabled;
	}
	return true;
}

export type MeasureContentOp = 'copy' | 'cut' | 'paste' | 'pasteNotes' | 'clear';

export interface MeasureActions {
	/** 小節選取的名稱，例如「二胡的第 3～7 小節」。 */
	describe(sel: MeasureSelection): string;
	/** 是否已複製小節；改開其他專案後仍可貼上。 */
	hasClip(): boolean;
	/** 對選取的小節執行複製、剪下、貼上或清空；回傳是否修改了樂譜。 */
	runContentOp(op: MeasureContentOp, sel: MeasureSelection): boolean;
	/** 指定小節是否有可取消的換行；調整過每行小節數時，以目前的行首為準。 */
	hasLineBreakAt(measureNo: number): boolean;
	toggleLineBreak(partIdx: number, measureNo: number): boolean;
	togglePageBreak(partIdx: number, measureNo: number): boolean;
	/** 把小節所在行的第一小節移到前一行（`-1`），或最後一小節移到後一行（`1`）。 */
	moveLine(measureNo: number, dir: 1 | -1): boolean;
}

function hasActiveLineBreak(layout: JianpuProject['layout'], pm: Part['measures'][number]): boolean {
	const mode = resolveLayout(layout).lineBreakMode;
	return mode === 'source' ? Boolean(pm.manualBreak ?? pm.sysBreak) : pm.manualBreak === true;
}

export function createMeasureActions(core: WorkspaceCore): MeasureActions {
	const { state, mutate, showStatus } = core;
	let clipboard: MeasureClip | null = null;

	function describe({ partIdxs, fromNo, toNo }: MeasureSelection): string {
		const range = fromNo === toNo ? `${fromNo}` : `${fromNo}～${toNo}`;
		const name = state.project?.parts[partIdxs[0]!]?.name ?? '此分部';
		return `${partIdxs.length > 1 ? '所有分部' : name}的第 ${range} 小節`;
	}

	/** 修改小節內容，並改選受影響的小節。 */
	function mutateMeasures(
		sel: MeasureSelection,
		statusMessage: string,
		mutator: (proj: JianpuProject) => boolean,
	): boolean {
		return mutate(
			(proj) => {
				if (!mutator(proj)) return false;
				core.selectElement(null);
				state.measureSelection = sel;
				return true;
			},
			{ statusMessage },
		);
	}

	/** 貼上複製的小節；`byNote` 為真時依目標拍號重新分配音符。 */
	function paste(project: JianpuProject, sel: MeasureSelection, byNote: boolean): boolean {
		if (!clipboard) {
			showStatus('尚未複製任何小節');
			return false;
		}
		const copied = clipboard.parts.length;
		let { partIdxs } = sel;
		if (copied === 1 && partIdxs.length > 1) {
			partIdxs = [partIdxs.includes(state.activePartIdx) ? state.activePartIdx : partIdxs[0]!];
		}
		if (copied > 1 && partIdxs.length === 1) {
			showStatus('複製的是所有分部，請先選取所有分部的小節');
			return false;
		}
		if (copied !== partIdxs.length) {
			showStatus(`複製了 ${copied} 個分部，但選取了 ${partIdxs.length} 個分部，數量相同才能貼上`);
			return false;
		}
		const targets = project.global.measures.filter(({ no }) => no >= sel.fromNo);
		const clip = byNote ? reflowClip(clipboard, targets) : clipboard;
		const target = {
			...sel,
			partIdxs,
			toNo: sel.fromNo + clip.parts[0]!.length - 1,
			anchorNo: sel.fromNo,
			focusNo: sel.fromNo,
		};
		const added = missingMeasures(project, clip, sel.fromNo);
		const extended = added > 0 ? `；曲尾已補 ${added} 小節` : '';
		return mutateMeasures(target, `已${byNote ? '以音符' : ''}貼到${describe(target)}${extended}`, (proj) =>
			pasteMeasuresCommand(proj, clip, partIdxs, sel.fromNo),
		);
	}

	function runContentOp(op: MeasureContentOp, sel: MeasureSelection): boolean {
		const { project } = state;
		if (!project) return false;
		if (op === 'paste' || op === 'pasteNotes') return paste(project, sel, op === 'pasteNotes');
		const target = describe(sel);
		if (op !== 'clear') clipboard = copyMeasures(project, sel);
		if (op === 'copy') {
			showStatus(`已複製${target}（選取目標小節後按 Ctrl＋V 以小節貼上，Ctrl＋Shift＋V 以音符貼上）`);
			return false;
		}
		const verb = op === 'cut' ? '剪下' : '清空';
		const changed = mutateMeasures(sel, `已${verb}${target}`, (proj) => clearMeasuresCommand(proj, sel));
		if (!changed) showStatus(op === 'cut' ? `已複製${target}，原本就沒有內容` : `${target}原本就沒有內容`);
		return changed;
	}

	/** 目前檢視中共用換行的分部：總譜為所有顯示的分部，分譜為該分部或整組大譜表。 */
	function lineBreakParts(proj: JianpuProject): Part[] {
		if (state.viewMode === 'score') return proj.parts.filter((p) => p.showInScore !== false);
		return partViewIndices(proj, state.activePartIdx).map((idx) => proj.parts[idx]!);
	}

	/** 目前檢視中，在指定小節有換行的分部。 */
	const partsBreakingAt = (proj: JianpuProject, measureNo: number): Part[] =>
		lineBreakParts(proj).filter((p) =>
			p.measures.some((m) => m.no === measureNo && hasActiveLineBreak(proj.layout, m)),
		);

	const startsPage = (proj: JianpuProject, measureNo: number): boolean =>
		lineBreakParts(proj).some((p) => p.measures.some((m) => m.no === measureNo && m.pageBreak));

	/** 目前檢視每一行各欄的小節號。 */
	const lineMeasureNos = (): number[][] => state.measureLines.map((line) => line.map(({ no }) => no));

	function hasLineBreakAt(measureNo: number): boolean {
		const { project, measureLines } = state;
		if (!project) return false;
		if (!hasAdjustedLines(project, widthScope(state))) return partsBreakingAt(project, measureNo).length > 0;
		return measureLines.slice(1).some((line) => line[0]?.no === measureNo);
	}

	/** 在調整過每行小節數的檢視設定或取消換行，只影響目前的總譜或分譜。 */
	function toggleAdjustedBreak(project: JianpuProject, measureNo: number): boolean {
		const isPageStart = startsPage(project, measureNo);
		const starts = isPageStart ? null : toggleLineStart(lineMeasureNos(), measureNo);
		if (starts) return mutate((proj) => setLineStartsCommand(proj, widthScope(state), starts));
		showStatus(isPageStart ? '這一小節已因手動換頁而另起一行' : '第一小節本來就是行首');
		return false;
	}

	function toggleLineBreak(partIdx: number, measureNo: number): boolean {
		const { project } = state;
		if (!project) return false;
		if (hasAdjustedLines(project, widthScope(state))) return toggleAdjustedBreak(project, measureNo);
		return mutate((proj) => {
			const part = proj.parts[partIdx];
			if (!part?.measures.some((m) => m.no === measureNo)) return false;
			// 各分部共用換行，取消時要一起取消才會生效
			const breaking = partsBreakingAt(proj, measureNo);
			if (breaking.length === 0) return toggleMeasureBreak(part, measureNo, 'sysBreak', true);
			for (const p of breaking) toggleMeasureBreak(p, measureNo, 'sysBreak', false);
			return true;
		});
	}

	function togglePageBreak(partIdx: number, measureNo: number): boolean {
		return mutate((proj) => {
			const part = proj.parts[partIdx];
			const measure = findMeasureIn(part?.measures ?? [], measureNo);
			if (!part || !measure) return false;
			return toggleMeasureBreak(part, measureNo, 'pageBreak', !measure.pageBreak);
		});
	}

	function moveLine(measureNo: number, dir: 1 | -1): boolean {
		const { project } = state;
		if (!project) return false;
		const starts = moveLineStarts(lineMeasureNos(), measureNo, dir, (no) => startsPage(project, no));
		if (starts) return mutate((proj) => setLineStartsCommand(proj, widthScope(state), starts));
		showStatus(dir === -1 ? '這一行前面沒有可以移入的行' : '這一行只有一小節，而且後面沒有可以移入的行');
		return false;
	}

	return {
		describe,
		hasClip: () => clipboard !== null,
		runContentOp,
		hasLineBreakAt,
		toggleLineBreak,
		togglePageBreak,
		moveLine,
	};
}
