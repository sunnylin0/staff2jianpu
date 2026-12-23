import { describe, expect, it } from 'vitest';
import {
	childText,
	decodeXmlBytes,
	decodeXmlEntities,
	escapeXml,
	findChild,
	findChildren,
	parseXml,
} from './xml';

describe('xml core module', () => {
	it('parses lenient MusicXML with DOCTYPE, mismatched tags, and entity filtering', () => {
		const raw =
			'<?xml version="1.0" encoding="UTF-8"?>\n' +
			'<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n' +
			'<score-partwise version="3.1"><part id="P1"><measure number="1"><note><unclosed>A &amp; &#x1f;&#66;</measure></part></score-partwise>';
		const root = parseXml(raw, { strict: false, allowDoctype: true, entityPolicy: 'strictText' });
		expect(root?.tag).toBe('score-partwise');
		const part = findChild(root!, 'part');
		expect(part?.attrib['id']).toBe('P1');
		const measures = findChildren(part!, 'measure');
		expect(measures).toHaveLength(1);
		expect(childText(findChild(measures[0]!, 'note')!, 'unclosed')).toBe('A & B');
	});

	it('decodes BOM and BOM-less UTF-16LE / UTF-16BE bytes cleanly', () => {
		const utf16LeNoBom = new Uint8Array([0x3c, 0x00, 0x73, 0x00, 0x2f, 0x00, 0x3e, 0x00]);
		expect(decodeXmlBytes(utf16LeNoBom)).toBe('<s/>');

		const utf16BeBom = new Uint8Array([0xfe, 0xff, 0x00, 0x3c, 0x00, 0x61, 0x00, 0x3e]);
		expect(decodeXmlBytes(utf16BeBom)).toBe('<a>');
	});

	it('escapes and decodes XML entities predictably', () => {
		expect(escapeXml(`A & <"B">`)).toBe('A &amp; &lt;&quot;B&quot;&gt;');
		expect(decodeXmlEntities('x&#x21;&unknown;')).toBe('x!&unknown;');
		expect(decodeXmlEntities('x&#x01;&#x21;&unknown;', 'strictText')).toBe('x!');
	});
});
