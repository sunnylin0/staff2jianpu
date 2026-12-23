"""驗證 Python（parse.py + project.py）與 TypeScript（encore-pdf-mupdf.ts）雙軌 Encore PDF 解析一致性。"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

import pytest

from staff2jianpu.project import pdf_to_project

_ROOT = Path(__file__).resolve().parent.parent
_GOLDEN_PDFS: list[Path] = [
    _ROOT / 'musicnote' / '01.繁花梆笛.pdf',
    _ROOT / 'musicnote' / '02.繁花曲笛.pdf',
    _ROOT / 'musicnote' / '03.繁花新笛.pdf',
    _ROOT / 'musicnote' / '12.繁花琵琶.pdf',
    _ROOT / 'musicnote' / '17.繁花二胡.pdf',
    _ROOT / 'musicnote' / '小星星' / '小星星.pdf',
]


def _tsx_executable() -> Path | None:
    for name in ('tsx.cmd', 'tsx'):
        candidate = _ROOT / 'node_modules' / '.bin' / name
        if candidate.is_file():
            return candidate
    return None


def _run_ts_encore_pdf(pdfs: list[Path], tsx_bin: Path) -> dict[str, dict[str, Any]]:
    """單次啟動 tsx / MuPDF WASM 批次解析 Encore PDF，減少重複初始化成本。"""
    script = (
        '(async () => {'
        "const { readFileSync } = await import('node:fs');"
        "const { basename } = await import('node:path');"
        "const { parseEncorePdfBytesWithMupdf } = await import('./editor/src/encore-pdf-mupdf');"
        "const paths: string[] = JSON.parse(readFileSync(0, 'utf-8'));"
        'const out: Record<string, unknown> = {};'
        'for (const p of paths) {'
        '  const buf = readFileSync(p);'
        '  out[p] = parseEncorePdfBytesWithMupdf('
        '    new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),'
        '    basename(p),'
        '  );'
        '}'
        'console.log(JSON.stringify(out));'
        '})().catch((err) => { console.error(err); process.exit(1); });'
    )
    proc = subprocess.run(
        [str(tsx_bin), '-e', script],
        cwd=str(_ROOT),
        input=json.dumps([str(p) for p in pdfs]),
        capture_output=True,
        text=True,
        check=True,
        encoding='utf-8',
    )
    parsed: dict[str, dict[str, Any]] = json.loads(proc.stdout)
    return parsed


def test_python_and_ts_encore_pdf_parsers_produce_equivalent_projects() -> None:
    """確保《繁花》五分部與《小星星.pdf》經 Python 與瀏覽器 WASM 解析後產出完全對等之專案檔。"""
    tsx_bin = _tsx_executable()
    available = [p for p in _GOLDEN_PDFS if p.is_file()]
    if tsx_bin is None or not available:
        pytest.skip('缺少 tsx 工具或 musicnote/ 黃金測試 PDF')

    ts_results = _run_ts_encore_pdf(available, tsx_bin)
    for pdf_path in available:
        py_proj = pdf_to_project(str(pdf_path))
        ts_proj = ts_results[str(pdf_path)]
        assert ts_proj == py_proj, f'{pdf_path.name} 在 TypeScript 與 Python 解析結果不一致'
