/**
 * 觸控手勢的 DOM 繫接：把譜面與視窗的指標、觸控移動事件轉成 `TouchGesture` 呼叫，
 * 並把結果套用到譜面（捏合縮放、拖曳、`touch-action`）。手勢狀態不在此處保存。
 */
import type { TouchGesture, TouchPointerInfo } from './touch-gesture';

export interface TouchGestureHost {
	/** 譜面元素，指標與 touch-action 都綁定於此。 */
	canvas: HTMLElement;
	gesture: TouchGesture;
	getZoom(): number;
	zoomAt(zoom: number, x: number, y: number): void;
	cancelDrag(): void;
	moveDrag(x: number, y: number): void;
	endDrag(x: number, y: number): void;
	/**
	 * 指標按在譜面上、且不是捏合時呼叫。命中判斷與拖曳起點由主程式處理，
	 * 並在通過命中檢查後呼叫 `gesture.press`、`gesture.dragStarted`。
	 */
	onTargetPress(e: PointerEvent): void;
}

function infoOf(e: PointerEvent): TouchPointerInfo {
	return {
		pointerId: e.pointerId,
		pointerType: e.pointerType,
		isPrimary: e.isPrimary,
		x: e.clientX,
		y: e.clientY,
	};
}

/**
 * 綁定觸控手勢的所有事件。只需在初始化時呼叫一次。
 *
 * @param host 譜面與主程式提供的回呼
 */
export function bindTouchGesture(host: TouchGestureHost): void {
	const { canvas, gesture } = host;
	const applyTouchAction = (): void => {
		canvas.style.touchAction = gesture.touchAction();
	};

	canvas.addEventListener('pointerdown', (e) => {
		const down = gesture.down({ ...infoOf(e), zoom: host.getZoom() });
		if (down.pinchStarted) host.cancelDrag();
		if (down.proceed) host.onTargetPress(e);
		applyTouchAction();
	});

	window.addEventListener('pointermove', (e) => {
		const { pinch } = gesture.move(infoOf(e));
		if (pinch) {
			// 雙指捏合：依兩指距離縮放，並以兩指中點為固定點
			host.zoomAt(pinch.zoom, pinch.x, pinch.y);
			return;
		}
		host.moveDrag(e.clientX, e.clientY);
	});

	window.addEventListener('pointercancel', (e) => {
		gesture.cancel(infoOf(e));
		host.cancelDrag();
		applyTouchAction();
	});

	window.addEventListener('pointerup', (e) => {
		gesture.up(infoOf(e));
		host.endDrag(e.clientX, e.clientY);
		applyTouchAction();
	});

	// 拖曳元素或雙指捏合時阻止瀏覽器捲動；touchmove 必須非 passive 才能取消
	canvas.addEventListener(
		'touchmove',
		(e) => {
			if (gesture.preventScroll()) e.preventDefault();
		},
		{ passive: false },
	);
	// Safari 的頁面縮放手勢也阻止（整頁範圍），捏合只在樂譜區由指標事件縮放
	document.addEventListener('gesturestart', (e) => e.preventDefault());
	document.addEventListener('gesturechange', (e) => e.preventDefault());
}
