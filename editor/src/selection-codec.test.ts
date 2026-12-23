import { describe, expect, it } from 'vitest';
import type { EditorSelection } from './editor';
import {
	decodeSelectionFromElement,
	isSelectionActive,
	parseFiniteIntAttr,
	selectionToDomSelectors,
	wrapSelectableGroup,
	type SelectableElementLike,
} from './selection-codec';
import { parseSvgXml, type SvgNode } from './svg-xml';

function makeElementAdapter(node: SvgNode, ancestors: SvgNode[] = []): SelectableElementLike {
	return {
		getAttribute(name: string): string | null {
			return name in node.attrib ? node.attrib[name]! : null;
		},
		hasAttribute(name: string): boolean {
			return name in node.attrib;
		},
		closest(selector: string): SelectableElementLike | null {
			if (selector !== '[data-part-idx]') return null;
			for (let i = ancestors.length - 1; i >= 0; i--) {
				const anc = ancestors[i]!;
				if ('data-part-idx' in anc.attrib) {
					return makeElementAdapter(anc, ancestors.slice(0, i));
				}
			}
			return null;
		},
	};
}

describe('selection-codec', () => {
	it('round-trips all 11 EditorSelection variants through SVG attributes and respects ancestor data-part-idx', () => {
		const samples: EditorSelection[] = [
			{ kind: 'pitch', partIdx: 2, measureNo: 3, voiceIdx: 1, eventIdx: 4, pitchIdx: 1 },
			{ kind: 'key', partIdx: 1, measureNo: 5 },
			{ kind: 'technique', partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 0, index: 2 },
			{ kind: 'articulation', partIdx: 1, measureNo: 2, voiceIdx: 0, eventIdx: 1, attr: 'accent' },
			{ kind: 'tie', partIdx: 2, measureNo: 4, voiceIdx: 0, eventIdx: 2 },
			{ kind: 'slur', partIdx: 1, slurId: 's"1&2' },
			{ kind: 'barline', partIdx: 0, measureNo: 8, side: 'right' },
			{ kind: 'measureNo', partIdx: 1, measureNo: 9 },
			{ kind: 'lyric', partIdx: 2, measureNo: 6, voiceIdx: 0, eventIdx: 3, verse: 2 },
			{ kind: 'meta', partIdx: 1, field: 'section', measureNo: 7 },
			{ kind: 'text', partIdx: 0, measureNo: 0, source: 'inserted', index: 3 },
		];

		for (const sel of samples) {
			const groupSvg = wrapSelectableGroup('<text>x</text>', sel, sel);
			const wrapped = `<svg xmlns="http://www.w3.org/2000/svg"><g class="score-part-row" data-part-idx="${sel.partIdx}">${groupSvg}</g></svg>`;
			const root = parseSvgXml(wrapped);
			const rowNode = root.children[0]!;
			const selNode = rowNode.children[0]!;
			expect(selNode.attrib['class']).toContain('is-selected');
			const decoded = decodeSelectionFromElement(makeElementAdapter(selNode, [rowNode]), 0);
			expect(decoded).toEqual(sel);
		}
	});

	it('handles wholeEvent, range, and CSS selector escaping safely', () => {
		const candidate: EditorSelection = {
			kind: 'pitch',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 2,
			pitchIdx: 1,
		};
		expect(
			isSelectionActive(
				{ kind: 'pitch', partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 2, pitchIdx: 0, wholeEvent: true },
				candidate,
			),
		).toBe(true);
		expect(
			isSelectionActive(
				{ kind: 'pitch', partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 1, pitchIdx: 0, range: [1, 2, 3] },
				candidate,
			),
		).toBe(true);

		expect(selectionToDomSelectors({ kind: 'slur', partIdx: 0, slurId: 'a"b' })).toEqual([
			'[data-select-type="slur"][data-slur-id="a\\"b"]',
		]);
		expect(
			selectionToDomSelectors({
				kind: 'pitch',
				partIdx: 0,
				measureNo: 1,
				voiceIdx: 0,
				eventIdx: 0,
				pitchIdx: 0,
				range: [0, 1],
			}),
		).toHaveLength(2);
	});

	it('parseFiniteIntAttr 安全解析 DOM 屬性整數並拒絕無效字串', () => {
		const root = parseSvgXml(
			'<svg><g data-measure-no="12.7" data-zero="0" data-empty="" data-bad="x" /></svg>',
		);
		const adapter = makeElementAdapter(root.children[0]!);
		expect(parseFiniteIntAttr(adapter, 'data-measure-no')).toBe(12);
		expect(parseFiniteIntAttr(adapter, 'data-zero')).toBe(0);
		expect(parseFiniteIntAttr(adapter, 'data-empty')).toBeNull();
		expect(parseFiniteIntAttr(adapter, 'data-bad')).toBeNull();
		expect(parseFiniteIntAttr(adapter, 'data-missing')).toBeNull();
	});
});
