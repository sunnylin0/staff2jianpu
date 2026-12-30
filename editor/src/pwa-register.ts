/**
 * PWA 的 Service Worker 註冊與更新提示。
 * 採提示模式：發現新版本時只顯示橫幅，由使用者決定何時重新整理，避免編輯中途被強制重載。
 */
import { registerSW } from 'virtual:pwa-register';

/**
 * 註冊 Service Worker 並綁定更新橫幅。瀏覽器不支援時不做任何事。
 *
 * @param banner 更新橫幅容器（有新版本時顯示）
 * @param applyBtn 「重新整理以更新」按鈕：套用新版本並重新載入
 * @param dismissBtn 「稍後」按鈕：隱藏橫幅，下次啟動再提示
 */
export function setupServiceWorker(
	banner: HTMLElement,
	applyBtn: HTMLButtonElement,
	dismissBtn: HTMLButtonElement,
): void {
	if (!('serviceWorker' in navigator)) return;
	const updateSW = registerSW({
		immediate: true,
		onNeedRefresh() {
			banner.hidden = false;
		},
	});
	applyBtn.addEventListener('click', () => {
		void updateSW(true);
	});
	dismissBtn.addEventListener('click', () => {
		banner.hidden = true;
	});
}
