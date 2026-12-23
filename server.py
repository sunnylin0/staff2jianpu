"""本機微型 HTTP 伺服器：提供編譯後前端靜態檔與磁碟專案檔讀取 API。"""

from __future__ import annotations

import argparse
import json
import mimetypes
import sys
import threading
import urllib.parse
import webbrowser
from functools import partial
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

_SKIP_DIRS = {'.git', '.mypy_cache', '.pytest_cache', '.ruff_cache', '.scratch', '.venv', 'dist', 'node_modules'}


def _safe_under(root: Path, rel_path: str) -> Path | None:
    """解析相對路徑並確保未逸出 root 目錄。"""
    if not rel_path:
        return None
    root_resolved = root.resolve()
    target = (root_resolved / rel_path).resolve()
    try:
        target.relative_to(root_resolved)
    except ValueError:
        return None
    return target


def _list_projects(project_root: Path) -> list[dict[str, str]]:
    items: list[dict[str, str]] = []
    root_resolved = project_root.resolve()
    for p in sorted(root_resolved.rglob('*.json')):
        if any(part in _SKIP_DIRS for part in p.relative_to(root_resolved).parts):
            continue
        try:
            data = json.loads(p.read_text(encoding='utf-8'))
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            continue
        if isinstance(data, dict) and data.get('format') == 'jianpu-project':
            rel = p.relative_to(root_resolved).as_posix()
            title = str((data.get('meta') or {}).get('title') or p.stem)
            items.append({'name': p.name, 'path': rel, 'title': title})
    return items


class JianpuHandler(BaseHTTPRequestHandler):
    """處理靜態頁面與 /api/projects、/api/project 請求。"""

    def __init__(self, *args: Any, project_root: Path, dist_dir: Path, **kwargs: Any) -> None:
        self.project_root = project_root.resolve()
        self.dist_dir = dist_dir.resolve()
        super().__init__(*args, **kwargs)

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    def _send_json(self, status: HTTPStatus, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self, max_bytes: int) -> dict[str, Any] | None:
        try:
            length = int(self.headers.get('Content-Length') or '0')
        except ValueError:
            self._send_json(HTTPStatus.BAD_REQUEST, {'error': 'Content-Length 格式錯誤'})
            return None
        if length <= 0 or length > max_bytes:
            self._send_json(HTTPStatus.BAD_REQUEST, {'error': '請求內容大小超出限制'})
            return None
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode('utf-8'))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(HTTPStatus.BAD_REQUEST, {'error': 'JSON 格式無效'})
            return None
        if not isinstance(data, dict):
            self._send_json(HTTPStatus.BAD_REQUEST, {'error': '請求主體必須為 JSON 物件'})
            return None
        return data

    def _send_file(self, path: Path) -> None:
        if not path.is_file():
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        ctype, _ = mimetypes.guess_type(path.name)
        data = path.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header('Content-Type', ctype or 'application/octet-stream')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == '/api/projects':
            self._send_json(HTTPStatus.OK, {'projects': _list_projects(self.project_root)})
            return
        if parsed.path == '/api/project':
            qs = urllib.parse.parse_qs(parsed.query)
            rel = (qs.get('path') or [''])[0]
            target = _safe_under(self.project_root, rel)
            if target is None or target.suffix.lower() != '.json' or not target.is_file():
                self._send_json(HTTPStatus.NOT_FOUND, {'error': '找不到指定的專案檔'})
                return
            try:
                data = json.loads(target.read_text(encoding='utf-8'))
            except (OSError, UnicodeDecodeError, json.JSONDecodeError):
                self._send_json(HTTPStatus.BAD_REQUEST, {'error': '專案檔格式無法解析'})
                return
            if not isinstance(data, dict) or data.get('format') != 'jianpu-project':
                self._send_json(HTTPStatus.BAD_REQUEST, {'error': '不是有效的 jianpu-project 專案檔'})
                return
            self._send_json(HTTPStatus.OK, data)
            return

        rel_static = parsed.path.lstrip('/') or 'index.html'
        static_target = _safe_under(self.dist_dir, rel_static)
        if static_target is None:
            self.send_error(HTTPStatus.FORBIDDEN)
            return
        self._send_file(static_target)

    def do_POST(self) -> None:
        """處理 POST /api/project。"""
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path != '/api/project':
            self._send_json(HTTPStatus.NOT_FOUND, {'error': '不支援的 API 路徑'})
            return
        qs = urllib.parse.parse_qs(parsed.query)
        rel = (qs.get('path') or [''])[0]
        target = _safe_under(self.project_root, rel)
        if target is None or target.suffix.lower() != '.json':
            self._send_json(HTTPStatus.FORBIDDEN, {'error': '無效或不允許的專案檔路徑'})
            return
        rel_parts = target.relative_to(self.project_root).parts
        if any(part in _SKIP_DIRS for part in rel_parts):
            self._send_json(HTTPStatus.FORBIDDEN, {'error': '禁止寫入保留或系統目錄'})
            return
        if target.is_file():
            try:
                existing = json.loads(target.read_text(encoding='utf-8'))
            except (OSError, UnicodeDecodeError, json.JSONDecodeError):
                existing = None
            if not isinstance(existing, dict) or existing.get('format') != 'jianpu-project':
                self._send_json(HTTPStatus.FORBIDDEN, {'error': '禁止覆寫非 jianpu-project 檔案'})
                return
        data = self._read_json_body(20 * 1024 * 1024)
        if data is None:
            return
        if data.get('format') != 'jianpu-project':
            self._send_json(HTTPStatus.BAD_REQUEST, {'error': '不是有效的 jianpu-project 專案檔'})
            return
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
        self._send_json(HTTPStatus.OK, {'ok': True, 'path': rel})


def create_server(
    project_root: Path | str | None = None,
    dist_dir: Path | str | None = None,
    host: str = '127.0.0.1',
    port: int = 8765,
) -> ThreadingHTTPServer:
    """建立本機 HTTP Server 實例（port=0 可配發隨機可用埠）。"""
    base = Path(__file__).resolve().parent
    p_root = Path(project_root) if project_root is not None else base
    d_dir = Path(dist_dir) if dist_dir is not None else base / 'dist'
    handler = partial(JianpuHandler, project_root=p_root, dist_dir=d_dir)
    return ThreadingHTTPServer((host, port), handler)


def main() -> int:
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser(description='啟動簡譜編輯器本機 HTTP 伺服器')
    ap.add_argument('--port', type=int, default=8765, help='監聽埠號（預設 8765）')
    ap.add_argument('--root', default='.', help='專案檔搜尋根目錄')
    ap.add_argument('--no-browser', action='store_true', help='不自動開啟瀏覽器')
    args = ap.parse_args()

    try:
        srv = create_server(project_root=Path(args.root), port=args.port)
    except OSError:
        srv = create_server(project_root=Path(args.root), port=0)

    url = f'http://127.0.0.1:{srv.server_address[1]}/'
    print(f'簡譜編輯器伺服器已啟動：{url}', flush=True)
    print('按 Ctrl+C 可停止伺服器。', flush=True)
    if not args.no_browser:
        threading.Timer(0.2, webbrowser.open, args=(url,)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
