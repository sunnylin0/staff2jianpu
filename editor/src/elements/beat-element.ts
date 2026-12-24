/** 只有同一層的圖形才會互相推開。 */
export type ElementLayer = 'note' | 'lyric' | 'chord' | 'above';

/** 記號對水平間距的影響（占寬方式）。 */
export type WidthMode = 'left' | 'right' | 'both' | 'none';

/** 組內的單一圖形。 */
export interface ElementPart {
	kind: string;
	/** 左緣與拍點中心的距離，往左為負。 */
	dx: number;
	width: number;
	widthMode: WidthMode;
	layer: ElementLayer;
	/** 只在小節內排版、且下一個音帶左側記號時才計入，斷行權重與一般相鄰音符都略過。 */
	layoutOnly?: boolean;
	/** 不論是否重疊都固定多留的空間：`width` 為像素，`weight` 為斷行用的線權重。 */
	margin?: { side: 'left' | 'right'; width: number; weight: number };
}

/** 一個拍點上的整組元素，五線譜與簡譜共用。 */
export class BeatElement {
	/** 拍點中心，由間距計算填入。 */
	x = 0;

	/**
	 * @param onset 小節內起拍 tick，四分音符為 192；連音可能不是整數
	 * @param weight 時值權重，不含任何記號占寬
	 * @param isLeading 是否為前倚音：依附在同一起拍的主音之前，不與其他聲部對齊
	 */
	constructor(
		readonly onset: number,
		readonly weight: number,
		readonly parts: readonly ElementPart[],
		readonly isLeading = false,
	) {}

	/**
	 * 指定圖層在拍點左右兩側的占寬；不占寬度的圖形不列入。
	 *
	 * @param skipLayoutOnly 傳入 `true` 時略過 `layoutOnly` 圖形
	 */
	extent(layer: ElementLayer, skipLayoutOnly = false): { left: number; right: number } {
		let left = 0;
		let right = 0;
		for (const part of this.parts) {
			if (part.layer !== layer || part.widthMode === 'none') continue;
			if (skipLayoutOnly && part.layoutOnly) continue;
			if (part.widthMode !== 'right') left = Math.max(left, -part.dx);
			if (part.widthMode !== 'left') right = Math.max(right, part.dx + part.width);
		}
		return { left, right };
	}

	setX(x: number): void {
		this.x = x;
	}
}
