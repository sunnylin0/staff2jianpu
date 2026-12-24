/**
 * E2E 專用探測頁：在正式建置的瀏覽器環境中動態載入五線譜轉接模組，量測音符頭實際位置。
 * 不屬於產品畫面，只由 smoke-browser.mjs 另外建置到暫存目錄。
 */
const FRAGMENT = 'X:1\nL:1/8\nM:4/4\nK:D clef=treble\n^CD (3EFG A2 c4 [CEG]8 |';

async function runStaffProbe() {
	const { renderStaffLine } = await import('../src/elements/staff-builder');
	const expected: number[] = [];
	const { svg } = renderStaffLine(FRAGMENT, 640, (slots) => {
		let x = 0;
		return slots.map((slot) => {
			if (slot.type === 'staff-extra') {
				const placed = x;
				x += slot.right + 6;
				return placed;
			}
			x += 47.3;
			if (slot.type === 'note') expected.push(x);
			return x;
		});
	});
	const host = document.getElementById('host')!;
	host.innerHTML = svg;
	const centers = [...host.querySelectorAll<SVGGraphicsElement>('.abcjs-notehead')].map((el) => {
		const box = el.getBBox();
		return box.x + box.width / 2;
	});
	return {
		expected,
		centers,
		beams: host.querySelectorAll('.abcjs-beam-elem').length,
		tripletText: host.querySelector('.abcjs-triplet text')?.textContent ?? '',
		hasNaN: /NaN|undefined|Infinity/.test(svg),
	};
}

Object.assign(window, { runStaffProbe });
