import { describe, expect, it } from 'vitest';
import {
	IDENTITY_AFFINE,
	applyAffine,
	inheritSvgStyle,
	parseSvgColor,
	parseSvgDimensions,
	parseSvgTransform,
	parseSvgXml,
} from './svg-xml';

describe('parseSvgXml', () => {
	it('parses nested SVG elements, attributes, XML entities, and mixed text/tspan tails', () => {
		const root = parseSvgXml(
			'<?xml version="1.0"?><!-- comment --><svg viewBox="0 0 595 842"><g transform="translate(10, 20)"><text x="5" y="10">A &amp; <tspan font-weight="700">B</tspan> C&#x21;</text><rect x="0" y="0" width="10" height="10" fill="#111" /></g></svg>',
		);
		expect(root.tag).toBe('svg');
		expect(parseSvgDimensions(root)).toEqual([595, 842]);
		const g = root.children[0]!;
		expect(g.tag).toBe('g');
		const text = g.children[0]!;
		expect(text.text).toBe('A & ');
		expect(text.children[0]!.text).toBe('B');
		expect(text.children[0]!.tail).toBe(' C!');
	});

	it('rejects empty, DOCTYPE/ENTITY, malformed, or non-svg roots', () => {
		expect(() => parseSvgXml('')).toThrow('不可為空');
		expect(() => parseSvgXml('<!DOCTYPE svg><svg />')).toThrow('DOCTYPE');
		expect(() => parseSvgXml('<svg><g></svg>')).toThrow('未成對');
		expect(() => parseSvgXml('<html></html>')).toThrow('<svg>');
	});
});

describe('SVG style, color, and transform helpers', () => {
	it('parses hex, named, and rgba colors', () => {
		expect(parseSvgColor('none')).toBeNull();
		expect(parseSvgColor('transparent')).toBeNull();
		expect(parseSvgColor('#f00')).toEqual({ rgb: [1, 0, 0], alpha: 1 });
		expect(parseSvgColor('rgba(220, 38, 38, 0.5)')).toEqual({
			rgb: [220 / 255, 38 / 255, 38 / 255],
			alpha: 0.5,
		});
	});

	it('composes translate, scale, and rotate transforms and inherits CSS styles', () => {
		const m = parseSvgTransform('translate(10, 20) scale(2)', IDENTITY_AFFINE);
		expect(applyAffine(m, 3, 4)).toEqual([16, 28]);
		const node = parseSvgXml(
			'<svg><text style="fill: #222; font-weight: bold" font-size="14">hi</text></svg>',
		).children[0]!;
		const st = inheritSvgStyle(node, { fill: '#111', 'font-family': 'Arial' });
		expect(st['fill']).toBe('#222');
		expect(st['font-weight']).toBe('bold');
		expect(st['font-size']).toBe('14');
		expect(st['font-family']).toBe('Arial');
	});
});
