import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { build } from 'vite';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const DIST_DIR = path.join(ROOT, 'dist');
const MOUNT_PREFIX = '/staff2jianpu/';

const MIME_MAP = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'application/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.wasm': 'application/wasm',
	'.ttf': 'font/ttf',
	'.txt': 'text/plain; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.json': 'application/json; charset=utf-8',
};

function findBrowserExecutable() {
	if (process.env.BROWSER_PATH && existsSync(process.env.BROWSER_PATH)) {
		return process.env.BROWSER_PATH;
	}
	const candidates =
		process.platform === 'win32'
			? [
					'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
					'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
					'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
				]
			: process.platform === 'darwin'
				? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
				: ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
	return candidates.find((p) => existsSync(p)) ?? null;
}

/**
 * 啟動掛載於指定子路徑（預設 `/staff2jianpu/`）的本機純靜態伺服器，模擬 GitHub Pages 環境並記錄資產請求狀態。
 *
 * @param distDir `dist/` 建置產物絕對路徑
 * @param mountPrefix 模擬的 URL 子路徑前綴（須以 `/` 起訖）
 */
function startStaticServer(distDir, mountPrefix = MOUNT_PREFIX) {
	const prefix = mountPrefix.endsWith('/') ? mountPrefix : `${mountPrefix}/`;
	const requestedAssets = [];
	const unexpectedErrors = [];

	return new Promise((resolve, reject) => {
		const srv = http.createServer((req, res) => {
			const rawPath = (req.url || '/').split('?')[0];
			if (!rawPath.startsWith(prefix)) {
				if (rawPath !== '/api/projects' && rawPath !== '/favicon.ico') {
					unexpectedErrors.push({ path: rawPath, status: 404 });
				}
				res.writeHead(404);
				res.end('Not found');
				return;
			}
			const subPath = rawPath.slice(prefix.length);
			const rel = subPath === '' ? 'index.html' : decodeURIComponent(subPath).replace(/^\/+/, '');
			const full = path.resolve(distDir, rel);
			if (!full.startsWith(distDir) || !existsSync(full)) {
				unexpectedErrors.push({ path: rawPath, status: 404 });
				res.writeHead(404);
				res.end('Not found');
				return;
			}
			const ext = path.extname(full).toLowerCase();
			requestedAssets.push({ path: rawPath, status: 200 });
			res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'application/octet-stream' });
			res.end(readFileSync(full));
		});
		srv.on('error', reject);
		srv.listen(0, '127.0.0.1', () => {
			const addr = srv.address();
			resolve({
				server: srv,
				url: `http://127.0.0.1:${addr.port}${prefix}`,
				requestedAssets,
				unexpectedErrors,
			});
		});
	});
}

/** 已載入的 JS 是否包含 abcjs 的音符圖形資料，用來確認 abcjs 只在需要時載入。 */
function hasLoadedAbcjs(distDir, requestedAssets) {
	return requestedAssets.some(
		(r) =>
			r.path.endsWith('.js') &&
			readFileSync(path.join(distDir, r.path.slice(MOUNT_PREFIX.length)), 'utf8').includes(
				'noteheads.quarter',
			),
	);
}

/** 以正式建置設定另外打包五線譜探測頁，不影響 `dist/`。 */
async function buildStaffProbe(outDir) {
	await build({
		configFile: path.join(ROOT, 'vite.config.ts'),
		logLevel: 'warn',
		build: {
			outDir,
			copyPublicDir: false,
			rollupOptions: { input: path.join(ROOT, 'editor', 'scripts', 'staff-probe.html') },
		},
	});
}

/**
 * 驗證 abcjs 內部模組在正式建置與子路徑下可動態載入，且音符頭中心落在指定的 x。
 *
 * @param client 已連線的瀏覽器分頁
 * @param probeDir 探測頁建置產物目錄
 */
async function verifyStaffProbe(client, probeDir) {
	const { server, url, requestedAssets, unexpectedErrors } = await startStaticServer(probeDir, MOUNT_PREFIX);
	try {
		await client.send('Page.navigate', { url: `${url}scripts/staff-probe.html` });
		await waitUntil(
			() => client.eval("typeof window.runStaffProbe === 'function'"),
			10000,
			'staff probe page',
		);
		if (hasLoadedAbcjs(probeDir, requestedAssets)) throw new Error('尚未使用五線譜就載入了 abcjs');
		const res = await client.eval('window.runStaffProbe()');
		if (!hasLoadedAbcjs(probeDir, requestedAssets)) throw new Error('探測頁未載入 abcjs 內部模組');
		if (unexpectedErrors.length > 0) {
			throw new Error(`五線譜探測頁資源載入失敗：${JSON.stringify(unexpectedErrors)}`);
		}
		// 最後一個和弦有三個音符頭，共用同一個 x
		const expected = [...res.expected, res.expected.at(-1), res.expected.at(-1)];
		const maxError = Math.max(...expected.map((x, i) => Math.abs(x - res.centers[i])));
		if (res.centers.length !== expected.length || !(maxError <= 0.1)) {
			throw new Error(`五線譜音符頭未對齊指定位置：${JSON.stringify(res)}`);
		}
		if (res.beams < 1 || res.tripletText !== '3' || res.hasNaN) {
			throw new Error(`五線譜符槓或三連音繪製異常：${JSON.stringify(res)}`);
		}
		return maxError;
	} finally {
		server.close();
	}
}

class CdpClient {
	constructor(ws) {
		this.ws = ws;
		this.nextId = 1;
		this.pending = new Map();
		this.events = [];
		ws.addEventListener('message', (ev) => {
			const msg = JSON.parse(String(ev.data));
			if (msg.id) {
				const slot = this.pending.get(msg.id);
				if (!slot) return;
				this.pending.delete(msg.id);
				if (msg.error) slot.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
				else slot.resolve(msg.result);
			} else if (msg.method) {
				this.events.push(msg);
			}
		});
	}

	send(method, params = {}) {
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			this.pending.set(id, { resolve, reject });
			this.ws.send(JSON.stringify({ id, method, params }));
		});
	}

	async eval(expression) {
		const res = await this.send('Runtime.evaluate', {
			expression,
			awaitPromise: true,
			returnByValue: true,
		});
		if (res.exceptionDetails) {
			throw new Error(
				res.exceptionDetails.exception?.description ||
					res.exceptionDetails.text ||
					JSON.stringify(res.exceptionDetails),
			);
		}
		return res.result?.value;
	}
}

async function waitUntil(fn, timeoutMs = 15000, label = 'condition') {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const val = await fn();
		if (val) return val;
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`Timed out waiting for: ${label}`);
}

async function launchBrowserAndConnect(browserExe, url) {
	const userDataDir = mkdtempSync(path.join(os.tmpdir(), 'jianpu-cdp-'));
	const proc = spawn(
		browserExe,
		[
			'--headless=new',
			'--disable-gpu',
			'--no-first-run',
			'--no-default-browser-check',
			'--remote-debugging-port=0',
			`--user-data-dir=${userDataDir}`,
			url,
		],
		{ stdio: ['ignore', 'ignore', 'pipe'] },
	);

	const wsBrowserUrl = await new Promise((resolve, reject) => {
		let stderr = '';
		const timer = setTimeout(() => reject(new Error(`瀏覽器啟動逾時：${stderr}`)), 15000);
		proc.stderr.on('data', (chunk) => {
			stderr += chunk.toString('utf8');
			const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr);
			if (m) {
				clearTimeout(timer);
				resolve(m[1]);
			}
		});
		proc.on('exit', (code) => {
			clearTimeout(timer);
			reject(new Error(`瀏覽器提前結束（code ${code}）：${stderr}`));
		});
	});

	const portMatch = /:(\d+)\//.exec(wsBrowserUrl);
	const targetsResp = await fetch(`http://127.0.0.1:${portMatch[1]}/json/list`);
	const targets = await targetsResp.json();
	const pageTarget = targets.find((t) => t.type === 'page') ?? targets[0];
	if (!pageTarget?.webSocketDebuggerUrl) {
		throw new Error('找不到可用的 CDP Page target');
	}

	const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
	await new Promise((resolve, reject) => {
		ws.addEventListener('open', resolve, { once: true });
		ws.addEventListener('error', reject, { once: true });
	});

	const cleanup = () => {
		try {
			ws.close();
		} catch {
			// ignore
		}
		try {
			proc.kill();
		} catch {
			// ignore
		}
		try {
			rmSync(userDataDir, { recursive: true, force: true });
		} catch {
			// ignore
		}
	};

	return { client: new CdpClient(ws), cleanup };
}

async function main() {
	if (!existsSync(path.join(DIST_DIR, 'index.html'))) {
		throw new Error('dist/index.html 不存在，請先執行 pnpm build');
	}
	const browserExe = findBrowserExecutable();
	if (!browserExe) {
		throw new Error('找不到 Chrome 或 Edge 執行檔（可設定環境變數 BROWSER_PATH）');
	}

	const { server, url, requestedAssets, unexpectedErrors } = await startStaticServer(DIST_DIR, MOUNT_PREFIX);
	const tempDir = mkdtempSync(path.join(os.tmpdir(), 'jianpu-e2e-'));
	let cleanupBrowser = () => {};
	const probeDir = path.join(tempDir, 'staff-probe');

	try {
		// 打包會占住主執行緒，使同一程序內的靜態伺服器無法回應，須在開啟瀏覽器前完成
		await buildStaffProbe(probeDir);

		const { client, cleanup } = await launchBrowserAndConnect(browserExe, url);
		cleanupBrowser = cleanup;

		await client.send('Runtime.enable');
		await client.send('DOM.enable');
		await client.send('Page.enable');

		// 1. 驗證純靜態模式啟動且無 JS 例外
		const badge = await waitUntil(
			() => client.eval("document.getElementById('meta-badge')?.textContent?.trim() || ''"),
			10000,
			'static mode badge',
		);
		if (!badge.includes('純靜態模式')) {
			throw new Error(`預期純靜態模式徽章，實得：${badge}`);
		}

		// 2. 準備測試檔（先用最小 .jianpu.json 確認純簡譜，再用真實小星星.enc）
		const realEnc = path.join(ROOT, 'musicnote', '小星星', '小星星.enc');
		const minimalProject = path.join(tempDir, 'smoke.jianpu.json');
		const inputFilePath = existsSync(realEnc) ? realEnc : minimalProject;

		writeFileSync(
			minimalProject,
			JSON.stringify({
				format: 'jianpu-project',
				version: 1,
				meta: { title: '煙霧測試', composer: '', source: 'smoke.json', sourceApp: 'Test' },
				global: {
					measures: [
						{
							no: 1,
							time: [4, 4],
							key: 0,
							tempo: null,
							barLeft: 'normal',
							barRight: 'final',
							volta: null,
							section: null,
						},
					],
				},
				parts: [
					{
						id: 'p1',
						name: '主奏',
						octaveBase: 'C4',
						octaveShift: 0,
						jianpuKey: [{ from: 1, mode: 'follow' }],
						measures: [
							{
								no: 1,
								multiRest: null,
								voices: [
									{
										events: [
											{
												type: 'note',
												pitches: [{ step: 'C', octave: 4, alter: 0 }],
												duration: '1',
												dots: 0,
												tuplet: null,
												tieStart: false,
												slurStart: [],
												slurEnd: [],
												articulations: [],
												ornaments: [],
												tremolo: 0,
												techniques: [],
												lyrics: [],
												grace: false,
											},
										],
									},
								],
								dynamics: [{ at: 0, text: 'mf' }],
								texts: [],
							},
						],
					},
				],
			}),
			'utf8',
		);

		const docNode = await client.send('DOM.getDocument', { depth: 1 });
		const inputNode = await client.send('DOM.querySelector', {
			nodeId: docNode.root.nodeId,
			selector: '#enc-file-input',
		});
		await client.send('DOM.setFileInputFiles', { nodeId: inputNode.nodeId, files: [minimalProject] });

		const svgCount = await waitUntil(
			async () => {
				const cnt = await client.eval("document.querySelectorAll('#canvas svg').length");
				return cnt > 0 ? cnt : 0;
			},
			15000,
			'canvas svg render',
		);

		// 3. 驗證總譜切換，且純簡譜時不載入 abcjs
		await client.eval(`(() => {
			const vm = document.getElementById('view-mode-select');
			vm.value = 'score';
			vm.dispatchEvent(new Event('change'));
		})()`);
		await waitUntil(
			() => client.eval("document.querySelectorAll('#canvas svg').length > 0"),
			5000,
			'score view',
		);

		if (hasLoadedAbcjs(DIST_DIR, requestedAssets)) {
			throw new Error('純簡譜操作不應載入 abcjs');
		}

		// 匯入含鋼琴兩行譜表的樂譜會自動成組並顯示五線譜；之後解散並改回簡譜，供後續檢查使用
		if (inputFilePath === realEnc) {
			await client.send('DOM.setFileInputFiles', { nodeId: inputNode.nodeId, files: [realEnc] });
			await waitUntil(
				() => client.eval("document.querySelectorAll('.part-grand-staff .part-row-item').length === 2"),
				15000,
				'imported grand staff',
			);
			const setSelect = (id, value) =>
				client.eval(`(() => {
					const el = document.getElementById('${id}');
					el.value = '${value}';
					el.dispatchEvent(new Event('change'));
				})()`);
			await setSelect('view-mode-select', 'part');
			await setSelect('part-select', '1');
			await waitUntil(
				() =>
					client.eval(
						"document.querySelectorAll('#canvas .grand-staff-brace').length > 0 && document.querySelectorAll('#canvas .staff-line .abcjs-notehead').length > 0",
					),
				15000,
				'imported grand staff notation',
			);
			await client.eval("document.querySelector('.part-grand-staff .part-ungroup-btn').click()");
			for (const idx of ['1', '2']) {
				await setSelect('part-select', idx);
				await setSelect('notation-select', 'jianpu');
			}
			await setSelect('part-select', '0');
			const left = await client.eval(
				"document.querySelectorAll('.part-grand-staff, #canvas .staff-line').length",
			);
			if (left !== 0) throw new Error('自動成組的大譜表無法解散或改回簡譜');
		}

		// 3a. 切換成五線譜：首次才載入 abcjs，第一個音符頭對齊共用拍點，可復原與重做
		const changeSelect = (id, value) =>
			client.eval(`(() => {
				const el = document.getElementById('${id}');
				el.value = '${value}';
				el.dispatchEvent(new Event('change'));
			})()`);
		const mouse = (type, x, y) =>
			client.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: 1, clickCount: 1 });
		await changeSelect('view-mode-select', 'part');
		await changeSelect('notation-select', 'staff');
		await waitUntil(
			() => client.eval("document.querySelectorAll('#canvas .staff-line .abcjs-notehead').length > 0"),
			15000,
			'staff notation part view',
		);
		const staffPart = await client.eval(`(() => {
			const svg = document.querySelector('#canvas svg');
			const head = svg.querySelector('.staff-line .abcjs-notehead').getBoundingClientRect();
			const rect = svg.querySelector('.measure-group rect[data-at0-x]');
			const box = svg.getBoundingClientRect();
			const scale = box.width / svg.viewBox.baseVal.width;
			return {
				error: Math.abs((head.left + head.width / 2 - box.left) / scale - Number(rect.dataset.at0X)),
				clef: document.getElementById('clef-select').value,
				clefHidden: document.getElementById('clef-control').hidden,
				hasNaN: /NaN|undefined|Infinity/.test(svg.outerHTML),
			};
		})()`);
		if (
			!(staffPart.error <= 0.1) ||
			staffPart.clef !== 'treble' ||
			staffPart.clefHidden ||
			staffPart.hasNaN
		) {
			throw new Error(`五線譜分譜繪製異常：${JSON.stringify(staffPart)}`);
		}
		// 五線譜大小可單獨調整，且只開放大小欄位；譜表要跟著放大
		const staffHeight = () =>
			client.eval("document.querySelector('#canvas .staff-line').getBoundingClientRect().height");
		const heightBefore = await staffHeight();
		await changeSelect('style-category-select', 'staff');
		await changeSelect('style-size-num', '18');
		const heightAfter = await staffHeight();
		const fontDisabled = await client.eval("document.getElementById('style-font-select').disabled");
		// 樣式調整不列入復原紀錄，改回原本的大小
		await changeSelect('style-size-num', '12.5');
		await changeSelect('style-category-select', 'note');
		if (!(heightAfter > heightBefore * 1.2) || !fontDisabled || (await staffHeight()) !== heightBefore) {
			throw new Error(`五線譜大小設定異常：${heightBefore} → ${heightAfter}、字型停用 ${fontDisabled}`);
		}
		const notationState = () =>
			client.eval(
				"document.getElementById('notation-select').value + ':' + document.querySelectorAll('#canvas .staff-line').length",
			);
		await client.eval("document.getElementById('undo-btn').click()");
		const undone = await notationState();
		await client.eval("document.getElementById('redo-btn').click()");
		const redone = await notationState();
		if (undone !== 'jianpu:0' || !/^staff:[1-9]/.test(redone)) {
			throw new Error(`記譜方式的復原或重做異常：${undone}、${redone}`);
		}
		// 播放時五線譜上的音要跟著標示，停止後清除
		const playingNotes = () =>
			client.eval("document.querySelectorAll('#canvas .selectable.is-playing > .staff-hit').length");
		await client.eval("document.getElementById('play-pause-btn').click()");
		await waitUntil(async () => (await playingNotes()) > 0, 10000, 'staff playback highlight');
		await client.eval("document.getElementById('stop-play-btn').click()");
		if ((await playingNotes()) > 0) throw new Error('停止播放後五線譜仍有播放標示');
		// 五線譜點選編輯：每個音的中心都點得到自己；以真實滑鼠與鍵盤移動一個音級並復原
		const blocked = await client.eval(`(() => {
			const hits = [...document.querySelectorAll('#canvas .staff-hit')];
			const missed = hits.filter((rect) => {
				rect.scrollIntoView({ block: 'center' });
				const r = rect.getBoundingClientRect();
				const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
				return el?.closest('.selectable') !== rect.parentElement;
			});
			return { total: hits.length, missed: missed.length };
		})()`);
		if (blocked.total === 0 || blocked.missed > 0) {
			throw new Error(`五線譜音符點選範圍被遮住：${JSON.stringify(blocked)}`);
		}
		const firstNote = () =>
			client.eval(`(() => {
				const head = document.querySelector('#canvas .staff-line .abcjs-notehead');
				head.scrollIntoView({ block: 'center' });
				const r = head.getBoundingClientRect();
				const selected = [...document.querySelectorAll('#canvas .selectable.is-selected')];
				return {
					x: r.left + r.width / 2,
					y: r.top + r.height / 2,
					svgY: r.top - head.ownerSVGElement.getBoundingClientRect().top,
					height: r.height,
					selected: selected.map((el) => el.dataset.selectType).join(),
				};
			})()`);
		const pressKey = async (key) => {
			await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key });
			await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key });
		};
		const noteBefore = await firstNote();
		await mouse('mousePressed', noteBefore.x, noteBefore.y);
		await mouse('mouseReleased', noteBefore.x, noteBefore.y);
		const noteClicked = await firstNote();
		await pressKey('ArrowUp');
		const noteUp = await firstNote();
		const stepRatio = (noteBefore.svgY - noteUp.svgY) / noteBefore.height;
		await client.eval("document.getElementById('undo-btn').click()");
		const noteUndone = await firstNote();
		if (
			noteClicked.selected !== 'pitch' ||
			noteUp.selected !== 'pitch' ||
			!(stepRatio > 0.3 && stepRatio < 0.7) ||
			Math.abs(noteUndone.svgY - noteBefore.svgY) > 0.1
		) {
			throw new Error(
				`五線譜點選編輯異常：${JSON.stringify({ noteBefore, noteClicked, noteUp, noteUndone })}`,
			);
		}

		// 總譜混排：五線譜音符頭與簡譜數字的實際圖形中心都要落在共用拍點上
		await changeSelect('view-mode-select', 'score');
		const mixedScore = await client.eval(`(() => {
			const svg = document.querySelector('#canvas svg');
			const box = svg.getBoundingClientRect();
			const scale = box.width / svg.viewBox.baseVal.width;
			const rows = [...svg.querySelectorAll('.score-part-row')];
			const staffRow = rows.find((row) => row.querySelector('.staff-line .abcjs-notehead'));
			const at0 = (row) => [...row.querySelectorAll('.measure-group rect[data-at0-x]')].map((r) => Number(r.dataset.at0X));
			const lefts = (row) => [...row.querySelectorAll('.measure-group rect[data-at0-x]')].map((r) => r.getAttribute('x'));
			const head = staffRow?.querySelector('.staff-line .abcjs-notehead').getBoundingClientRect();
			const headX = head ? (head.left + head.width / 2 - box.left) / scale : NaN;
			return {
				rows: rows.length,
				staffRows: rows.filter((row) => row.querySelector('.staff-line')).length,
				error: staffRow ? Math.min(...at0(staffRow).map((x) => Math.abs(x - headX))) : NaN,
				sameMeasures: rows.length < 2 || lefts(rows[0]).join() === lefts(rows[1]).join(),
				hasNaN: /NaN|undefined|Infinity/.test(svg.outerHTML),
			};
		})()`);
		if (
			!(mixedScore.error <= 0.1) ||
			mixedScore.staffRows === 0 ||
			!mixedScore.sameMeasures ||
			mixedScore.hasNaN
		) {
			throw new Error(`總譜混排繪製異常：${JSON.stringify(mixedScore)}`);
		}
		// 大譜表：由分部清單成組後分譜顯示兩行，可點選下行，並可復原
		const canGroup = await client.eval(`(() => {
			const btn = document.querySelector('.part-group-btn');
			if (!btn || btn.disabled) return false;
			btn.click();
			return true;
		})()`);
		if (canGroup) {
			await changeSelect('view-mode-select', 'part');
			const frame = () =>
				client.eval(`(() => {
					const rows = [...document.querySelectorAll('#canvas .score-part-row')];
					const hit = rows[1]?.querySelector('.staff-hit');
					hit?.scrollIntoView({ block: 'center' });
					const r = hit?.getBoundingClientRect();
					const lefts = (row) => [...row.querySelectorAll('.measure-group rect[data-at0-x]')].map((el) => el.getAttribute('x')).join();
					return {
						rows: rows.length,
						braces: document.querySelectorAll('#canvas .grand-staff-brace').length,
						aligned: rows.length > 1 && lefts(rows[0]) === lefts(rows[1]),
						notations: document.querySelectorAll('.part-grand-staff .part-notation-select').length,
						boxed: document.querySelectorAll('.part-grand-staff .part-row-item').length,
						part: document.getElementById('part-select').value,
						selected: Boolean(rows[1]?.querySelector('.is-selected')),
						hasNaN: /NaN|undefined|Infinity/.test(document.getElementById('canvas').innerHTML),
						x: r ? r.left + r.width / 2 : 0,
						y: r ? r.top + r.height / 2 : 0,
					};
				})()`);
			const grouped = await frame();
			await mouse('mousePressed', grouped.x, grouped.y);
			await mouse('mouseReleased', grouped.x, grouped.y);
			const clicked = await frame();
			if (
				grouped.rows < 2 ||
				grouped.braces * 2 !== grouped.rows ||
				!grouped.aligned ||
				grouped.boxed !== 2 ||
				grouped.notations !== 1 ||
				grouped.hasNaN ||
				!clicked.selected ||
				clicked.part !== '1'
			) {
				throw new Error(`大譜表顯示或點選異常：${JSON.stringify({ grouped, clicked })}`);
			}
			await client.eval("document.getElementById('undo-btn').click()");
			await changeSelect('part-select', '0');
			const undone = await frame();
			const part1Rows = await client.eval(
				`document.querySelectorAll('#canvas .score-part-row[data-part-idx="1"]').length`,
			);
			if (undone.braces !== 0 || undone.boxed !== 0 || part1Rows !== 0) {
				throw new Error(`大譜表成組後無法復原：${JSON.stringify({ ...undone, part1Rows })}`);
			}
			await changeSelect('view-mode-select', 'score');
		} else if (mixedScore.rows > 1) {
			throw new Error('分部清單無法組成大譜表');
		}

		await changeSelect('notation-select', 'jianpu');
		await waitUntil(
			() => client.eval("document.querySelectorAll('#canvas .staff-line').length === 0"),
			5000,
			'score view back to jianpu',
		);

		// 分部清單的記譜方式：改非目前分部時不切換分部，且與工具列同步、可復原
		if (mixedScore.rows > 1) {
			const listState = () =>
				client.eval(`(() => ({
					list: [...document.querySelectorAll('.part-notation-select')].map((el) => el.value).join(),
					staffRows: [...document.querySelectorAll('#canvas .score-part-row')]
						.filter((row) => row.querySelector('.staff-line'))
						.map((row) => row.dataset.partIdx)
						.filter((idx, i, all) => all.indexOf(idx) === i)
						.join(),
					part: document.getElementById('part-select').value,
					toolbar: document.getElementById('notation-select').value,
				}))()`);
			const setInList = (idx, value) =>
				client.eval(`(() => {
					const el = document.querySelectorAll('.part-notation-select')[${idx}];
					el.value = '${value}';
					el.dispatchEvent(new Event('change'));
				})()`);
			await setInList(1, 'staff');
			const other = await listState();
			await client.eval("document.getElementById('undo-btn').click()");
			await setInList(0, 'staff');
			const active = await listState();
			await changeSelect('notation-select', 'jianpu');
			const back = await listState();
			if (
				!other.list.startsWith('jianpu,staff') ||
				other.staffRows !== '1' ||
				other.part !== '0' ||
				other.toolbar !== 'jianpu' ||
				!active.list.startsWith('staff,jianpu') ||
				active.staffRows !== '0' ||
				active.toolbar !== 'staff' ||
				back.list.includes('staff') ||
				back.staffRows !== ''
			) {
				throw new Error(`分部清單的記譜方式異常：${JSON.stringify({ other, active, back })}`);
			}
		}

		// 選取小節：點空白處選一個分部，點上方選所有分部，Shift 延伸範圍，Esc 取消
		if (mixedScore.rows > 1) {
			const spot = (partIdx, no, above) =>
				client.eval(`(() => {
					const row = [...document.querySelectorAll('#canvas .score-part-row[data-part-idx="${partIdx}"]')]
						.find((el) => el.querySelector('.measure-group[data-measure-no="${no}"]'));
					const rect = row.querySelector('.measure-group[data-measure-no="${no}"] > rect');
					rect.scrollIntoView({ block: 'center', inline: 'center' });
					const box = rect.getBoundingClientRect();
					const bar = row.querySelector('.selectable[data-select-type="barline"] rect').getBoundingClientRect();
					const [top, bottom] = ${above} ? [bar.top - 8, bar.top - 2] : [bar.top + 2, box.bottom - 2];
					for (let y = top; y <= bottom; y += 2) {
						for (let x = box.left + 4; x < box.right - 8; x += 3) {
							const el = document.elementFromPoint(x, y);
							if (el?.closest('#canvas svg') && !el.closest('.selectable')) return { x, y };
						}
					}
					return null;
				})()`);
			const clickSpot = async (partIdx, no, { above = false, shift = false } = {}) => {
				const point = await spot(partIdx, no, above);
				if (!point) throw new Error(`第 ${no} 小節找不到可點的空白處`);
				await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, button: 'none' });
				const hint = await client.eval("document.querySelectorAll('.measure-hint').length");
				for (const type of ['mousePressed', 'mouseReleased']) {
					await client.send('Input.dispatchMouseEvent', {
						type,
						...point,
						button: 'left',
						buttons: 1,
						clickCount: 1,
						modifiers: shift ? 8 : 0,
					});
				}
				return hint;
			};
			const measureState = () =>
				client.eval(`(() => {
					const rects = [...document.querySelectorAll('#canvas .measure-selection')];
					return {
						label: document.getElementById('status-info').textContent.split('（Shift')[0],
						blocks: rects.length,
						nativeText: getSelection().toString().trim(),
						height: rects.length > 0 ? Number(rects[0].getAttribute('height')) : 0,
					};
				})()`);
			const pressKey = (key, shift) =>
				client.eval(
					`document.activeElement?.blur(); document.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', shiftKey: ${shift}, bubbles: true }))`,
				);
			const hintInside = await clickSpot(1, 3);
			const one = await measureState();
			await clickSpot(1, 7, { shift: true });
			const range = await measureState();
			await pressKey('ArrowLeft', true);
			const shorter = await measureState();
			const hintAbove = await clickSpot(0, 2, { above: true });
			const all = await measureState();
			await pressKey('Escape', false);
			const none = await measureState();
			if (
				hintInside !== 0 ||
				hintAbove !== 1 ||
				one.blocks !== 1 ||
				!one.label.endsWith('的第 3 小節') ||
				range.blocks !== 2 ||
				range.nativeText !== '' ||
				!range.label.endsWith('的第 3～7 小節') ||
				!shorter.label.endsWith('的第 3～6 小節') ||
				all.label !== '已選取所有分部的第 2 小節' ||
				all.height <= one.height * 1.5 ||
				none.blocks !== 0
			) {
				throw new Error(
					`選取小節異常：${JSON.stringify({ hintInside, hintAbove, one, range, shorter, all, none })}`,
				);
			}

			// 複製、貼上與清空小節：按鍵與右鍵選單
			const pressCtrl = async (key, shift = false) => {
				for (const type of ['rawKeyDown', 'keyUp']) {
					await client.send('Input.dispatchKeyEvent', { type, key, code: key, modifiers: shift ? 10 : 2 });
				}
			};
			const pitchesOf = (partIdx, no) =>
				client.eval(
					`[...document.querySelectorAll('#canvas .score-part-row[data-part-idx="${partIdx}"] .measure-group[data-measure-no="${no}"] [data-select-type="pitch"]')].map((el) => el.textContent.trim()).join('')`,
				);
			const menuOp = (op) =>
				client.eval(`(() => {
					const rect = document.querySelector('#canvas .score-part-row[data-part-idx="1"] .measure-group[data-measure-no="6"] > rect');
					const box = rect.getBoundingClientRect();
					rect.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: box.left + 3, clientY: box.bottom - 3 }));
					const btn = document.querySelector('[data-ctx-item="measureContent:${op}"]');
					const enabled = !btn.disabled;
					btn.click();
					return enabled;
				})()`);
			const pitchesBefore = [await pitchesOf(1, 5), await pitchesOf(1, 6)];
			await clickSpot(1, 5);
			await pressCtrl('c');
			await clickSpot(1, 6);
			await pressCtrl('v');
			const pasted = await pitchesOf(1, 6);
			const cleared = (await menuOp('clear')) ? await pitchesOf(1, 6) : '無法清空';
			const pastedByMenu = (await menuOp('paste')) ? await pitchesOf(1, 6) : '無法貼上';
			await clickSpot(1, 7);
			await pressCtrl('V', true);
			const pastedByNote = await pitchesOf(1, 7);
			for (let i = 0; i < 4; i += 1) {
				await client.eval("document.getElementById('undo-btn').click()");
			}
			const restored = await pitchesOf(1, 6);
			if (
				pitchesBefore[0] === pitchesBefore[1] ||
				pasted !== pitchesBefore[0] ||
				/[1-7]/.test(cleared) ||
				pastedByMenu !== pitchesBefore[0] ||
				pastedByNote !== pitchesBefore[0] ||
				restored !== pitchesBefore[1]
			) {
				throw new Error(
					`複製貼上小節異常：${JSON.stringify({ pitchesBefore, pasted, cleared, pastedByMenu, pastedByNote, restored })}`,
				);
			}

			// 貼到曲尾：自動補小節，一次復原
			const lastMeasureNo = () =>
				client.eval(
					"Math.max(...[...document.querySelectorAll('#canvas .measure-group')].map((el) => Number(el.dataset.measureNo)))",
				);
			const endBefore = await lastMeasureNo();
			await clickSpot(1, 1);
			await clickSpot(1, 3, { shift: true });
			await pressCtrl('c');
			await clickSpot(1, endBefore);
			await pressCtrl('v');
			const endAfter = await lastMeasureNo();
			await client.eval("document.getElementById('undo-btn').click()");
			const endRestored = await lastMeasureNo();
			if (endAfter !== endBefore + 2 || endRestored !== endBefore) {
				throw new Error(`貼到曲尾補小節異常：${JSON.stringify({ endBefore, endAfter, endRestored })}`);
			}

			// Ctrl+←／→ 調整每行小節數，排出 5、4、5，再以右鍵選單還原
			const lineCounts = () =>
				client.eval(
					`[...document.querySelectorAll('#canvas .score-part-row[data-part-idx="0"]')].map((el) => el.querySelectorAll('.measure-group').length)`,
				);
			const linesBefore = await lineCounts();
			await clickSpot(1, 6);
			await pressCtrl('ArrowRight');
			const linesRight = await lineCounts();
			await pressCtrl('ArrowLeft');
			await client.eval("document.getElementById('undo-btn').click()");
			await client.eval("document.getElementById('undo-btn').click()");
			await clickSpot(1, 6);
			await pressCtrl('ArrowLeft');
			await clickSpot(1, 15);
			await pressCtrl('ArrowLeft');
			const linesAdjusted = await lineCounts();
			const resetLines = () =>
				client.eval(`(() => {
					document.querySelector('#canvas .measure-group')
						.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 120 }));
					const btn = document.querySelector('[data-ctx-item="resetLines"]');
					const enabled = !btn.disabled;
					btn.click();
					return enabled;
				})()`);
			// 調整後仍可設定手動換行，插入小節時只有那一行多一小節
			const menuClick = (no, selector) =>
				client.eval(`(() => {
					document.querySelector('#canvas .measure-group[data-measure-no="${no}"]')
						.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 120 }));
					document.querySelector('${selector}').click();
				})()`);
			await menuClick(8, '[data-ctx-item="toggleSysBreak"]');
			const linesBroken = await lineCounts();
			await menuClick(1, '[data-ctx-item="measureOp:insertAfter"]');
			const linesInserted = await lineCounts();
			for (let i = 0; i < 2; i += 1) {
				await client.eval("document.getElementById('undo-btn').click()");
			}
			if (
				linesBroken.slice(0, 4).join() !== '5,2,2,5' ||
				linesInserted.slice(0, 4).join() !== '6,2,2,5' ||
				(await lineCounts()).join() !== linesAdjusted.join()
			) {
				throw new Error(`調整後換行異常：${JSON.stringify({ linesAdjusted, linesBroken, linesInserted })}`);
			}
			const couldReset = await resetLines();
			const linesReset = await lineCounts();
			const canResetAgain = await resetLines();
			await pressKey('Escape', false);
			if (
				linesRight[1] !== linesBefore[1] - 1 ||
				linesAdjusted.slice(0, 3).join() !== '5,4,5' ||
				!couldReset ||
				canResetAgain ||
				linesReset.join() !== linesBefore.join()
			) {
				throw new Error(
					`調整每行小節數異常：${JSON.stringify({ linesBefore, linesRight, linesAdjusted, linesReset, couldReset, canResetAgain })}`,
				);
			}
		}

		// 3b. 驗證清空樣式／單一文字字級輸入框不會將字級靜默改寫為最小值 4
		const inputGuardErr = await client.eval(`(() => {
			document.getElementById('toggle-panel-btn').click();
			const styleNum = document.getElementById('style-size-num');
			const origStyle = styleNum.value;
			styleNum.value = '';
			styleNum.dispatchEvent(new Event('change'));
			if (styleNum.value !== origStyle) {
				return '清空 style-size-num 後誤變為 ' + styleNum.value;
			}
			const sel = document.getElementById('single-text-select');
			if (sel.options.length > 0 && !sel.options[0].disabled && sel.options[0].value !== '') {
				sel.selectedIndex = 0;
				sel.dispatchEvent(new Event('change'));
				const singleInput = document.getElementById('single-text-size');
				const beforeSingle = singleInput.value;
				singleInput.value = '';
				document.getElementById('apply-single-size-btn').click();
				if (singleInput.value !== beforeSingle) {
					return '清空 single-text-size 套用後誤寫入 ' + singleInput.value;
				}
			}
			return '';
		})()`);
		if (inputGuardErr) {
			throw new Error(inputGuardErr);
		}

		// 3c. 驗證工具列按鈕（marcato）、右鍵選單（fermata）與畫布單選刪除
		const artUiErr = await client.eval(`(() => {
			const pitchEl = document.querySelector('#canvas .selectable[data-select-type="pitch"]');
			if (!pitchEl) return '找不到可選取的音符元素';
			pitchEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
			const marcatoBtn = document.getElementById('art-marcato-btn');
			const fermataBtn = document.getElementById('art-fermata-btn');
			if (!marcatoBtn || !fermataBtn) return '缺少工具列 marcato / fermata 按鈕';
			marcatoBtn.click();
			const marcatoEl = document.querySelector('#canvas [data-select-type="articulation"][data-attr="marcato"]');
			if (!marcatoEl) return '點擊工具列按鈕後未繪出 marcato';

			pitchEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 120 }));
			const ctxFermata = document.querySelector('[data-ctx-item="art:fermata"]');
			if (!ctxFermata || ctxFermata.hidden) return '右鍵選單缺少延長記號選項';
			ctxFermata.click();
			if (!document.querySelector('#canvas [data-select-type="articulation"][data-attr="fermata"]')) {
				return '點擊右鍵選單後未繪出 fermata';
			}

			const freshMarcato = document.querySelector('#canvas [data-select-type="articulation"][data-attr="marcato"]');
			if (!freshMarcato) return '找不到重繪後的 marcato 元素';
			freshMarcato.dispatchEvent(new MouseEvent('click', { bubbles: true }));
			document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
			if (document.querySelector('#canvas [data-select-type="articulation"][data-attr="marcato"]')) {
				return '單獨選取 marcato 按 Delete 後未刪除';
			}
			if (!document.querySelector('#canvas [data-select-type="articulation"][data-attr="fermata"]')) {
				return '刪除 marcato 時誤刪同音符上的 fermata';
			}
			return '';
		})()`);
		if (artUiErr) {
			throw new Error(artUiErr);
		}

		// 3c-2. 以右鍵選單輸入和弦名稱，再以真實滑鼠事件拖動
		const chordSetup = await client.eval(`(() => {
			const pitchEl = document.querySelector('#canvas .selectable[data-select-type="pitch"][data-voice="0"]')
				?? document.querySelector('#canvas .selectable[data-select-type="pitch"]');
			pitchEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 120 }));
			const btn = document.querySelector('[data-ctx-item="editChordName"]');
			if (!btn || btn.disabled) return { error: '右鍵選單無法設定和弦名稱' };
			const originalPrompt = window.prompt;
			window.prompt = () => 'Am      D';
			btn.click();
			window.prompt = originalPrompt;
			const dynamicCount = () => document.querySelectorAll('#canvas [data-text-source="dynamics"]').length;
			const lastNote = [...document.querySelectorAll('#canvas .selectable[data-select-type="pitch"]')].at(-1);
			const count = dynamicCount();
			lastNote.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 120 }));
			const ffBtn = document.querySelector('[data-ctx-item="dynamic:ff"]');
			if (!ffBtn || ffBtn.disabled) return { error: '右鍵選單無法新增力度' };
			ffBtn.click();
			if (dynamicCount() !== count + 1) return { error: '點選力度後未繪出' };
			return document.querySelector('#canvas [data-select-type="chordName"]')
				? { error: '' }
				: { error: '設定後未繪出和弦名稱' };
		})()`);
		if (chordSetup.error) throw new Error(chordSetup.error);
		const markBox = (selector) =>
			client.eval(`(() => {
				const el = document.querySelector('#canvas ${selector}');
				if (!el) return null;
				el.scrollIntoView({ block: 'center' });
				const r = el.getBoundingClientRect();
				return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
			})()`);
		for (const [label, selector] of [
			['和弦名稱', '[data-select-type="chordName"]'],
			['力度', '[data-text-source="dynamics"]'],
		]) {
			const from = await markBox(selector);
			if (!from) throw new Error(`找不到可拖動的${label}`);
			await mouse('mousePressed', from.x, from.y);
			await mouse('mouseMoved', from.x + 15, from.y - 5);
			await mouse('mouseMoved', from.x + 30, from.y - 10);
			await mouse('mouseReleased', from.x + 30, from.y - 10);
			const to = await client.eval(`(() => {
				const r = document.querySelector('#canvas ${selector}').getBoundingClientRect();
				return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
			})()`);
			if (Math.abs(to.x - from.x - 30) > 2 || Math.abs(to.y - from.y + 10) > 2) {
				throw new Error(
					`拖動${label}後的位移不符：${(to.x - from.x).toFixed(1)}, ${(to.y - from.y).toFixed(1)}`,
				);
			}
		}

		// 3c-2a. 拖動行中的小節線：只移動這一條線、可一次復原，點選仍可選取；行尾的不能拖
		const barlines = () =>
			client.eval(`(() => {
				const first = document.querySelector('#canvas .selectable[data-select-type="barline"][data-barline-side="right"]');
				first.scrollIntoView({ block: 'center' });
				const top = first.getBoundingClientRect().top;
				return [...document.querySelectorAll('#canvas .selectable[data-select-type="barline"][data-barline-side="right"]')]
					.map((el) => ({ el, r: el.querySelector('rect').getBoundingClientRect() }))
					.filter(({ r }) => Math.abs(r.top - top) < 3)
					.map(({ el, r }) => ({
						x: r.left + r.width / 2,
						y: r.top + r.height / 2,
						selected: el.classList.contains('is-selected'),
						draggable: el.classList.contains('is-draggable-x'),
					}));
			})()`);
		const dragX = async (from, dx) => {
			await mouse('mousePressed', from.x, from.y);
			await mouse('mouseMoved', from.x + dx / 2, from.y);
			await mouse('mouseMoved', from.x + dx, from.y);
			await mouse('mouseReleased', from.x + dx, from.y);
		};
		const barsBefore = await barlines();
		if (barsBefore.length < 3) throw new Error(`第一行的小節線不足：${barsBefore.length}`);
		await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...barsBefore[0], button: 'none' });
		if (!(await barlines())[0].draggable) throw new Error('行中小節線未顯示可拖動的游標');
		await dragX(barsBefore[0], 12);
		const barsAfter = await barlines();
		const moved = barsAfter.map((bar, i) => bar.x - barsBefore[i].x);
		if (Math.abs(moved[0] - 12) > 1 || moved.slice(1).some((dx) => Math.abs(dx) > 0.2)) {
			throw new Error(`拖動小節線後的位移不符：${moved.map((dx) => dx.toFixed(1)).join(', ')}`);
		}
		await client.eval("document.getElementById('undo-btn').click()");
		const barsUndone = await barlines();
		if (barsUndone.some((bar, i) => Math.abs(bar.x - barsBefore[i].x) > 0.01)) {
			throw new Error('復原後小節線未回到原位');
		}
		// 右鍵還原此小節與全部還原，整行都還原後回到原位
		const resetWidth = (op) =>
			client.eval(`(() => {
				const bar = document.querySelector('#canvas .selectable[data-select-type="barline"][data-barline-side="right"]');
				const r = bar.getBoundingClientRect();
				bar.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left, clientY: r.top }));
				const btn = document.querySelector('[data-ctx-item="widthOp:${op}"]');
				const disabled = btn.disabled;
				btn.click();
				document.getElementById('measure-context-menu').hidden = true;
				return disabled;
			})()`);
		const movedBars = async () => {
			const bars = await barlines();
			return bars.some((bar, i) => Math.abs(bar.x - barsBefore[i].x) > 0.01);
		};
		await dragX(barsUndone[0], 12);
		if (await resetWidth('resetOne')) throw new Error('調整過的小節無法還原寬度');
		if (!(await resetWidth('resetOne'))) throw new Error('已還原的小節仍可再還原');
		if (await resetWidth('resetAll')) throw new Error('無法全部還原小節寬度');
		if (await movedBars()) throw new Error('全部還原後小節線未回到原位');
		await dragX(barsUndone.at(-1), -20);
		const barsEnd = await barlines();
		if (barsEnd.some((bar, i) => Math.abs(bar.x - barsBefore[i].x) > 0.01)) {
			throw new Error('行尾小節線不應可拖動');
		}
		await mouse('mousePressed', barsEnd[0].x, barsEnd[0].y);
		await mouse('mouseReleased', barsEnd[0].x, barsEnd[0].y);
		if (!(await barlines())[0].selected) throw new Error('點選小節線後未選取');

		// 3c-2b. 雙擊和弦名稱直接修改，輸入框內可打多個空白
		const chordAt = await markBox('[data-select-type="chordName"]');
		for (const clickCount of [1, 2]) {
			for (const type of ['mousePressed', 'mouseReleased']) {
				await client.send('Input.dispatchMouseEvent', {
					type,
					x: chordAt.x,
					y: chordAt.y,
					button: 'left',
					buttons: 1,
					clickCount,
				});
			}
		}
		const editing = await client.eval(`(() => {
			const box = document.getElementById('inline-edit-box');
			const input = document.getElementById('inline-edit-input');
			if (box.hidden) return '雙擊和弦名稱後未開啟輸入框';
			if (input.value !== 'Am      D') return '輸入框內容不符：' + input.value;
			input.focus();
			input.select();
			return '';
		})()`);
		if (editing) throw new Error(editing);
		const typeKey = (key, code) =>
			client.send('Input.dispatchKeyEvent', {
				type: 'keyDown',
				key,
				text: key === 'Enter' ? '\r' : key,
				windowsVirtualKeyCode: code,
			});
		for (const ch of 'G7   C') await typeKey(ch, ch.charCodeAt(0));
		await typeKey('Enter', 13);
		const edited = await client.eval(
			`document.querySelector('#canvas [data-select-type="chordName"] text').textContent.replaceAll('\u00a0', ' ')`,
		);
		if (edited !== 'G7   C') throw new Error(`雙擊修改和弦名稱後不符：${edited}`);

		// 3c-3. 樣式面板的大小滑桿：和弦音只影響疊放的數字，和弦名稱只影響 Am 等文字
		const styleErr = await client.eval(`(() => {
			const pitchEl = document.querySelector('#canvas .selectable[data-select-type="pitch"]');
			pitchEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 120 }));
			document.querySelector('[data-ctx-item="chord:5"]').click();
			const sizes = () => ({
				chord: document.querySelector('#canvas [data-select-type="pitch"][data-pitch-idx="1"] text')?.getAttribute('font-size'),
				chordName: document.querySelector('#canvas [data-select-type="chordName"] text')?.getAttribute('font-size'),
			});
			if (!sizes().chord) return '新增和弦音後未繪出疊放的數字';
			const category = document.getElementById('style-category-select');
			const range = document.getElementById('style-size-range');
			for (const [key, size] of [['chord', '20'], ['chordName', '17']]) {
				category.value = key;
				category.dispatchEvent(new Event('change'));
				const before = sizes();
				range.value = size;
				range.dispatchEvent(new Event('input'));
				const after = sizes();
				if (after[key] !== size) return key + ' 改大小後仍為 ' + after[key];
				const other = key === 'chord' ? 'chordName' : 'chord';
				if (after[other] !== before[other]) return '調整 ' + key + ' 時誤改 ' + other;
			}
			return '';
		})()`);
		if (styleErr) throw new Error(styleErr);

		// 3d. 每行小節數放不下時顯示提示，減少後提示消失（最小測試檔只有一小節，不適用）
		if (inputFilePath === realEnc) {
			const crowdedErr = await client.eval(`(() => {
				const mode = document.getElementById('linebreak-mode-select');
				const bars = document.getElementById('bars-per-line-num');
				const set = (el, value) => {
					el.value = value;
					el.dispatchEvent(new Event('change'));
				};
				const original = [mode.value, bars.value];
				set(mode, 'fixed');
				set(bars, '16');
				const chip = document.querySelector('#beat-issues .crowded-chip');
				if (!chip || !chip.textContent.includes('放不下')) return '每行 16 小節時未顯示放不下的提示';
				chip.click();
				set(bars, '2');
				if (document.querySelector('#beat-issues .crowded-chip')) return '每行 2 小節時仍顯示放不下的提示';
				set(bars, original[1]);
				set(mode, original[0]);
				return '';
			})()`);
			if (crowdedErr) throw new Error(crowdedErr);
		}

		// 4. 驗證 Worker 輸出 SVG 與 PDF（含 MuPDF WASM 與 Iansui 字型）
		for (const fmt of ['svg', 'pdf']) {
			await client.eval(`(() => {
				const sel = document.getElementById('export-format-select');
				sel.value = '${fmt}';
				sel.dispatchEvent(new Event('change'));
				document.getElementById('export-status').textContent = '';
				document.getElementById('export-download-btn').click();
			})()`);
			const expText = await waitUntil(
				() => {
					return client.eval(`(() => {
					const s = document.getElementById('export-status')?.textContent || '';
					if (s.startsWith('已下載：') || s.startsWith('輸出失敗：')) return s;
					return '';
				})()`);
				},
				25000,
				`${fmt} export`,
			);
			if (!expText.startsWith('已下載：')) {
				throw new Error(`${fmt.toUpperCase()} 輸出錯誤：${expText}`);
			}
		}

		// 4b. 內建範例皆可從選單開啟；後續檢查會拖動和弦名稱，最後開啟測試二
		for (const label of ['小星星', '測試一', '測試三', '測試四', '測試二']) {
			await client.eval(`(() => {
				const sel = document.getElementById('sample-select');
				sel.value = [...sel.options].find((o) => o.textContent === '${label}').value;
				sel.dispatchEvent(new Event('change'));
			})()`);
			await waitUntil(
				() =>
					client.eval(
						`document.getElementById('status-info').textContent.startsWith('已開啟：範例（${label}）') && !!document.querySelector('#canvas .page-sheet')`,
					),
				10000,
				`sample ${label}`,
			);
		}

		// 4c. 樂譜區與樣式面板各自捲動，整頁不捲動；樣式面板可切換分頁、縮成按鈕列與整個隱藏
		const wheel = (at, deltaY, modifiers = 0) =>
			client.send('Input.dispatchMouseEvent', {
				type: 'mouseWheel',
				x: at.x,
				y: at.y,
				deltaX: 0,
				deltaY,
				modifiers,
			});
		const view = () =>
			client.eval(`(() => {
				const center = (el) => {
					const r = el.getBoundingClientRect();
					return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
				};
				const canvas = document.getElementById('canvas');
				const panel = document.querySelector('#style-panel .panel-pages');
				const page = canvas.querySelector('.page-sheet').getBoundingClientRect();
				return {
					canvas: { ...center(canvas), top: canvas.scrollTop },
					panel: { ...center(panel), top: panel.scrollTop },
					page: { x: page.left, y: page.top, w: page.width },
					windowTop: document.scrollingElement.scrollTop,
					bodyOverflow: document.documentElement.scrollHeight - window.innerHeight,
					label: document.getElementById('zoom-reset-btn').textContent,
				};
			})()`);
		const panelUiErr = await client.eval(`(() => {
			const panel = document.getElementById('style-panel');
			const pages = panel.querySelector('.panel-pages');
			const elementTab = panel.querySelector('[data-page-tab="element"]');
			const layoutTab = panel.querySelector('[data-page-tab="layout"]');
			panel.hidden = false;
			if (!panel.querySelector('[data-page="layout"] #save-template-btn')) {
				return '樣式範本未放在版面頁內';
			}
			// 全部收合應縮成 44px 按鈕列（含左框線 1px 共 45px）
			document.getElementById('panel-collapse-btn').click();
			const railWidth = Math.round(panel.getBoundingClientRect().width);
			if (!pages.hidden || railWidth !== 45) {
				return '全部收合後面板寬度應為 45px，實際：' + railWidth;
			}
			// 只剩按鈕列時按工具列鈕應整個隱藏
			document.getElementById('toggle-panel-btn').click();
			if (!panel.hidden) return '按鈕列狀態下按工具列樣式／版面未隱藏整個面板';
			document.getElementById('toggle-panel-btn').click();
			if (panel.hidden) return '再按工具列樣式／版面未重新顯示面板';
			// 同時展開版面與元素兩頁以便驗證各自捲動
			layoutTab.click();
			elementTab.click();
			const openWidth = Math.round(panel.getBoundingClientRect().width);
			if (pages.hidden || openWidth !== 335) {
				return '展開分頁後寬度未恢復 335px，實際：' + openWidth;
			}
			pages.scrollTop = 0;
			document.getElementById('canvas').scrollTop = 0;
			return '';
		})()`);
		if (panelUiErr) throw new Error(panelUiErr);
		const v0 = await view();
		await wheel(v0.canvas, 200);
		const v1 = await waitUntil(
			async () => {
				const v = await view();
				return v.canvas.top > 100 ? v : null;
			},
			5000,
			'canvas scroll',
		);
		await wheel(v0.panel, 150);
		const v2 = await waitUntil(
			async () => {
				const v = await view();
				return v.panel.top > 80 ? v : null;
			},
			5000,
			'panel scroll',
		);
		if (v1.panel.top !== 0) throw new Error('捲動樂譜區時樣式面板跟著捲動');
		if (v2.windowTop !== 0 || v2.bodyOverflow > 0) throw new Error('整頁仍可捲動');
		await client.eval(`(() => {
			document.querySelector('#style-panel [data-page-tab="element"]').click();
			document.querySelector('#style-panel .panel-pages').scrollTop = 0;
		})()`);

		// 4d. Ctrl＋滾輪縮放時游標下的位置不動；按鈕可放大與還原；放大後拖動仍準確
		await new Promise((r) => setTimeout(r, 300));
		const z0 = await view();
		const cursor = { x: z0.canvas.x + 60, y: z0.canvas.y + 40 };
		for (let i = 0; i < 4; i += 1) await wheel(cursor, -100, 2);
		const z1 = await waitUntil(
			async () => {
				const v = await view();
				return v.label === '149%' ? v : null;
			},
			5000,
			'ctrl+wheel zoom',
		);
		const ratio = z1.page.w / z0.page.w;
		if (Math.abs(ratio - 1.49) > 0.02) throw new Error(`縮放後頁面寬度比例不符：${ratio}`);
		const driftY = z1.page.y + (cursor.y - z0.page.y) * ratio - cursor.y;
		if (Math.abs(driftY) > 3) throw new Error(`縮放時游標下的樂譜位移 ${driftY.toFixed(1)}`);
		const zoomChord = await markBox('[data-select-type="chordName"]');
		await mouse('mousePressed', zoomChord.x, zoomChord.y);
		await mouse('mouseMoved', zoomChord.x + 15, zoomChord.y - 5);
		await mouse('mouseMoved', zoomChord.x + 30, zoomChord.y - 10);
		await mouse('mouseReleased', zoomChord.x + 30, zoomChord.y - 10);
		const zoomDrag = await client.eval(`(() => {
			const r = document.querySelector('#canvas [data-select-type="chordName"]').getBoundingClientRect();
			return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
		})()`);
		if (Math.abs(zoomDrag.x - zoomChord.x - 30) > 2 || Math.abs(zoomDrag.y - zoomChord.y + 10) > 2) {
			throw new Error('放大後拖動的位移不符');
		}
		const buttonZoom = await client.eval(`(() => {
			const label = () => document.getElementById('zoom-reset-btn').textContent;
			const press = (id) => (document.getElementById(id).click(), label());
			const canvas = document.getElementById('canvas');
			const result = [press('zoom-reset-btn'), press('zoom-in-btn'), press('zoom-reset-btn'), press('zoom-out-btn')];
			for (let i = 0; i < 20; i += 1) press('zoom-in-btn');
			canvas.scrollLeft = 0;
			const leftReachable =
				canvas.querySelector('.page-sheet').getBoundingClientRect().left >= canvas.getBoundingClientRect().left;
			press('zoom-reset-btn');
			return [...result, leftReachable].join();
		})()`);
		if (buttonZoom !== '100%,110%,100%,90%,true') throw new Error(`縮放按鈕結果不符：${buttonZoom}`);

		// 5. 檢查子路徑靜態資源（含 Iansui 字型與 WASM）皆回傳 200 且執行期無未攔截例外
		if (!existsSync(path.join(DIST_DIR, '.nojekyll'))) {
			throw new Error('dist/.nojekyll 不存在，可能導致 GitHub Pages 略過底線開頭資源');
		}
		if (unexpectedErrors.length > 0) {
			throw new Error(`子路徑靜態請求發生預期外失敗：${JSON.stringify(unexpectedErrors)}`);
		}
		const loadedFont = requestedAssets.some(
			(r) => r.path === `${MOUNT_PREFIX}fonts/Iansui-Regular.ttf` && r.status === 200,
		);
		const loadedWasm = requestedAssets.some(
			(r) => r.path.startsWith(`${MOUNT_PREFIX}assets/`) && r.path.endsWith('.wasm') && r.status === 200,
		);
		if (!loadedFont || !loadedWasm) {
			throw new Error(`缺少子路徑字型或 WASM 200 載入紀錄（font=${loadedFont}, wasm=${loadedWasm}）`);
		}

		// 6. 驗證五線譜轉接模組（abcjs 內部模組）的打包與定位
		const staffMaxError = await verifyStaffProbe(client, probeDir);

		const exceptions = client.events.filter((e) => e.method === 'Runtime.exceptionThrown');
		if (exceptions.length > 0) {
			throw new Error(`瀏覽器發生執行期例外：${JSON.stringify(exceptions[0])}`);
		}

		console.log(
			`瀏覽器 E2E 煙霧測試通過（子路徑 ${MOUNT_PREFIX}、SVG 頁數：${svgCount}、字型／WASM／五線譜／總譜／SVG & PDF Worker 輸出均正常；五線譜轉接模組定位誤差 ${staffMaxError.toFixed(3)}）`,
		);
	} finally {
		cleanupBrowser();
		server.close();
		rmSync(tempDir, { recursive: true, force: true });
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
