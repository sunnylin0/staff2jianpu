"""將前端產生的簡譜頁面 SVG 轉為子集化字型 PDF、PNG、JPG 與外框 SVG。"""

from __future__ import annotations

import base64
import io
import math
import re
import xml.etree.ElementTree as ET
import zipfile
import zlib
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import pymupdf

ExportFormat = Literal['pdf', 'png', 'jpg', 'svg']

_MAX_SVG_BYTES = 20 * 1024 * 1024
_EMBEDDED_PDF_FILENAME = 'project.jianpu.json'
_JIANPU_XML_NS = 'https://staff2jianpu.local/ns'
_EXISTING_METADATA_RE = re.compile(
    r'<metadata>\s*<jianpu:project\b[^>]*>[\s\S]*?</jianpu:project>\s*</metadata>',
)
_EXISTING_PROJECT_TAG_RE = re.compile(r'<jianpu:project\b[^>]*>[\s\S]*?</jianpu:project>')
_DEFAULT_SYSTEM_FONTS_DIR = Path(r'C:\Windows\Fonts')
_DEFAULT_FALLBACK_FONTS_DIR = Path(__file__).resolve().parent.parent / 'fonts'

_NAMED_COLORS: dict[str, tuple[float, float, float]] = {
    'black': (0.0, 0.0, 0.0),
    'white': (1.0, 1.0, 1.0),
    'red': (1.0, 0.0, 0.0),
    'green': (0.0, 0.5, 0.0),
    'blue': (0.0, 0.0, 1.0),
    'gray': (0.5, 0.5, 0.5),
    'grey': (0.5, 0.5, 0.5),
}

_PATH_TOKEN_RE = re.compile(r'[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?')
_TRANSFORM_RE = re.compile(r'(translate|scale)\s*\(([^)]*)\)')
_RGB_RE = re.compile(r'^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$')
_STYLE_KEYS = (
    'fill',
    'stroke',
    'stroke-width',
    'fill-rule',
    'font-family',
    'font-size',
    'font-weight',
    'font-style',
    'text-anchor',
)


class ExportValidationError(ValueError):
    """輸出請求參數或 SVG 內容不合法時拋出。"""


@dataclass(frozen=True)
class ExportItem:
    """單一輸出項目（例如一個分部或總譜），包含一至多頁 SVG。"""

    name: str
    svgs: list[str]
    staff_svgs: list[str] | None = None
    project_json: str | None = None


@dataclass(frozen=True)
class ExportResult:
    """圖檔輸出管線回傳之二進位結果與檔名資訊。"""

    data: bytes
    mime: str
    filename: str


@dataclass(frozen=True)
class _Transform2D:
    tx: float = 0.0
    ty: float = 0.0
    sx: float = 1.0
    sy: float = 1.0

    @property
    def avg_scale(self) -> float:
        return (abs(self.sx) + abs(self.sy)) / 2.0

    def apply(self, x: float, y: float) -> pymupdf.Point:
        return pymupdf.Point(x * self.sx + self.tx, y * self.sy + self.ty)


@dataclass(frozen=True)
class _ColorPaint:
    rgb: tuple[float, float, float]
    alpha: float = 1.0


@dataclass
class _FontSlot:
    key: str
    font: Any


class _FontResolver:
    """管理系統字型、隨附備用字型與 PyMuPDF 內建字型的三層降級與字元級分流。"""

    def __init__(
        self,
        system_fonts_dir: Path | None = None,
        fallback_fonts_dir: Path | None = None,
    ) -> None:
        self.sys_dir = system_fonts_dir if system_fonts_dir is not None else _DEFAULT_SYSTEM_FONTS_DIR
        self.fallback_dir = (
            fallback_fonts_dir if fallback_fonts_dir is not None else _DEFAULT_FALLBACK_FONTS_DIR
        )
        self._slots: dict[str, _FontSlot] = {}
        self._chain_cache: dict[tuple[str, bool, bool], list[_FontSlot]] = {}
        self._glyph_cache: dict[tuple[str, bool, bool, int], _FontSlot | None] = {}
        self._width_cache: dict[tuple[str, str, float], float] = {}
        self._init_slots()

    def _register_file(self, key: str, path: Path) -> bool:
        if not path.is_file():
            return False
        try:
            font = pymupdf.Font(fontfile=str(path))
        except Exception:
            return False
        self._slots[key] = _FontSlot(key=key, font=font)
        return True

    def _find_bundled_font(self, keywords: tuple[str, ...]) -> Path | None:
        if not self.fallback_dir.is_dir():
            return None
        files = sorted(
            p
            for p in self.fallback_dir.iterdir()
            if p.is_file() and p.suffix.lower() in ('.ttf', '.ttc', '.otf')
        )
        for p in files:
            low = p.stem.lower()
            if any(k in low for k in keywords):
                return p
        return files[0] if files else None

    def _init_slots(self) -> None:
        # 1. 內建繁中備用字型（交由 TextWriter + subset_fonts() 真正子集化嵌入）
        self._slots['exp_builtin_cjk'] = _FontSlot(
            key='exp_builtin_cjk',
            font=pymupdf.Font('china-t'),
        )

        # 2. 系統字型：標楷體、微軟正黑體、Arial、Times New Roman、Segoe UI Symbol
        candidates: list[tuple[str, str]] = [
            ('exp_kai', 'kaiu.ttf'),
            ('exp_msjh', 'msjh.ttc'),
            ('exp_msjh_bold', 'msjhbd.ttc'),
            ('exp_arial', 'arial.ttf'),
            ('exp_arial_bold', 'arialbd.ttf'),
            ('exp_arial_italic', 'ariali.ttf'),
            ('exp_arial_bi', 'arialbi.ttf'),
            ('exp_times', 'times.ttf'),
            ('exp_times_bold', 'timesbd.ttf'),
            ('exp_times_italic', 'timesi.ttf'),
            ('exp_times_bi', 'timesbi.ttf'),
            ('exp_symbol', 'seguisym.ttf'),
        ]
        for key, fname in candidates:
            self._register_file(key, self.sys_dir / fname)

        # 3. 隨附備用字型目錄（缺系統字型時作為第二層降級）
        if 'exp_kai' not in self._slots:
            bundled_kai = self._find_bundled_font(('kai', '楷'))
            if bundled_kai is not None:
                self._register_file('exp_bundled_kai', bundled_kai)
        if 'exp_msjh' not in self._slots:
            bundled_sans = self._find_bundled_font(('noto', 'sans', 'hei', '黑'))
            if bundled_sans is not None:
                self._register_file('exp_bundled_sans', bundled_sans)

    def _chain_for(self, font_family: str, bold: bool, italic: bool) -> list[_FontSlot]:
        cache_key = (font_family, bold, italic)
        cached = self._chain_cache.get(cache_key)
        if cached is not None:
            return cached
        fam = font_family.lower()
        keys: list[str] = []
        if any(k in fam for k in ('dfkai', 'kaiti', '標楷', '楷')):
            keys.extend(['exp_kai', 'exp_bundled_kai', 'exp_msjh', 'exp_bundled_sans', 'exp_symbol', 'exp_builtin_cjk'])
        elif any(k in fam for k in ('jhenghei', 'noto sans', '正黑', '黑體')):
            if bold:
                keys.append('exp_msjh_bold')
            keys.extend(['exp_msjh', 'exp_bundled_sans', 'exp_kai', 'exp_bundled_kai', 'exp_symbol', 'exp_builtin_cjk'])
        elif 'times' in fam or fam.strip().endswith('serif'):
            if bold and italic:
                keys.append('exp_times_bi')
            elif bold:
                keys.append('exp_times_bold')
            elif italic:
                keys.append('exp_times_italic')
            keys.extend(['exp_times', 'exp_kai', 'exp_bundled_kai', 'exp_msjh', 'exp_bundled_sans', 'exp_symbol', 'exp_builtin_cjk'])
        else:
            if bold and italic:
                keys.append('exp_arial_bi')
            elif bold:
                keys.append('exp_arial_bold')
            elif italic:
                keys.append('exp_arial_italic')
            keys.extend(['exp_arial', 'exp_msjh', 'exp_bundled_sans', 'exp_kai', 'exp_bundled_kai', 'exp_symbol', 'exp_builtin_cjk'])

        seen: set[str] = set()
        out: list[_FontSlot] = []
        for k in keys:
            if k in self._slots and k not in seen:
                seen.add(k)
                out.append(self._slots[k])
        self._chain_cache[cache_key] = out
        return out

    def split_runs(
        self,
        text: str,
        font_family: str,
        bold: bool,
        italic: bool,
    ) -> list[tuple[str, _FontSlot | None]]:
        """依字元字形支援度切分字型連續片段；若所有字型皆缺 ♮ 則以 None 標記交由向量補繪。"""
        if not text:
            return []
        chain = self._chain_for(font_family, bold, italic)
        fallback_slot = chain[-1]
        runs: list[tuple[str, _FontSlot | None]] = []
        cur_slot: _FontSlot | None = None
        cur_is_vector = False
        buf: list[str] = []

        for ch in text:
            cp = ord(ch)
            chosen: _FontSlot | None = None
            is_vector = False
            if cp == 0x3000 or ch.isspace():
                chosen = cur_slot if cur_slot is not None else chain[0]
            else:
                g_key = (font_family, bold, italic, cp)
                if g_key in self._glyph_cache:
                    cached_slot = self._glyph_cache[g_key]
                    if cached_slot is None:
                        is_vector = True
                    else:
                        chosen = cached_slot
                else:
                    for slot in chain:
                        if slot.font.has_glyph(cp) != 0:
                            chosen = slot
                            break
                    if chosen is None:
                        if cp == 0x266E:
                            is_vector = True
                        else:
                            chosen = fallback_slot
                    self._glyph_cache[g_key] = None if is_vector else chosen

            same_bucket = (
                (is_vector and cur_is_vector)
                or (
                    not is_vector
                    and not cur_is_vector
                    and cur_slot is not None
                    and chosen is not None
                    and chosen.key == cur_slot.key
                )
            )
            if not same_bucket:
                if buf:
                    runs.append((''.join(buf), None if cur_is_vector else cur_slot))
                cur_slot = chosen
                cur_is_vector = is_vector
                buf = [ch]
            else:
                buf.append(ch)
        if buf:
            runs.append((''.join(buf), None if cur_is_vector else cur_slot))
        return runs

    def measure_width(self, slot: _FontSlot | None, text: str, fontsize: float) -> float:
        """測量字型片段寬度並快取常見單字元／字級組合，加速多頁輸出。"""
        if slot is None:
            return len(text) * fontsize * 0.44
        if len(text) <= 8:
            w_key = (slot.key, text, fontsize)
            cached = self._width_cache.get(w_key)
            if cached is not None:
                return cached
            w = float(slot.font.text_length(text, fontsize=fontsize))
            if len(self._width_cache) < 4096:
                self._width_cache[w_key] = w
            return w
        return float(slot.font.text_length(text, fontsize=fontsize))


_RESOLVER_CACHE: dict[tuple[Path, Path], _FontResolver] = {}


def _get_resolver(
    system_fonts_dir: Path | None = None,
    fallback_fonts_dir: Path | None = None,
) -> _FontResolver:
    sys_dir = system_fonts_dir if system_fonts_dir is not None else _DEFAULT_SYSTEM_FONTS_DIR
    fb_dir = fallback_fonts_dir if fallback_fonts_dir is not None else _DEFAULT_FALLBACK_FONTS_DIR
    cache_key = (sys_dir, fb_dir)
    resolver = _RESOLVER_CACHE.get(cache_key)
    if resolver is None:
        resolver = _FontResolver(system_fonts_dir=sys_dir, fallback_fonts_dir=fb_dir)
        # 僅快取正常預設系統／備用字型，避免測試的 tmp_path 累積
        if system_fonts_dir is None and fallback_fonts_dir is None:
            _RESOLVER_CACHE[cache_key] = resolver
    return resolver


def _local_tag(tag: str) -> str:
    return tag.rsplit('}', 1)[-1]


def _parse_number(raw: str | None, default: float = 0.0) -> float:
    if not raw:
        return default
    cleaned = raw.strip().removesuffix('px').removesuffix('pt')
    try:
        val = float(cleaned)
    except ValueError:
        return default
    return val if math.isfinite(val) else default


def _parse_color(raw: str | None) -> _ColorPaint | None:
    if not raw:
        return None
    val = raw.strip().lower()
    if val in ('none', 'transparent'):
        return None
    if val in _NAMED_COLORS:
        return _ColorPaint(rgb=_NAMED_COLORS[val], alpha=1.0)
    if val.startswith('#'):
        hex_part = val[1:]
        if len(hex_part) in (3, 4):
            r = int(hex_part[0] * 2, 16) / 255.0
            g = int(hex_part[1] * 2, 16) / 255.0
            b = int(hex_part[2] * 2, 16) / 255.0
            a = int(hex_part[3] * 2, 16) / 255.0 if len(hex_part) == 4 else 1.0
            return _ColorPaint(rgb=(r, g, b), alpha=a) if a > 0.0 else None
        if len(hex_part) in (6, 8):
            r = int(hex_part[0:2], 16) / 255.0
            g = int(hex_part[2:4], 16) / 255.0
            b = int(hex_part[4:6], 16) / 255.0
            a = int(hex_part[6:8], 16) / 255.0 if len(hex_part) == 8 else 1.0
            return _ColorPaint(rgb=(r, g, b), alpha=a) if a > 0.0 else None
    m = _RGB_RE.match(val)
    if m:
        alpha = max(0.0, min(1.0, float(m.group(4)))) if m.group(4) is not None else 1.0
        if alpha <= 0.0:
            return None
        return _ColorPaint(
            rgb=(int(m.group(1)) / 255.0, int(m.group(2)) / 255.0, int(m.group(3)) / 255.0),
            alpha=alpha,
        )
    return None


def _parse_transform(raw: str | None, parent: _Transform2D) -> _Transform2D:
    tx, ty, sx, sy = parent.tx, parent.ty, parent.sx, parent.sy
    if not raw:
        return parent
    for kind, args_raw in _TRANSFORM_RE.findall(raw):
        nums = [_parse_number(p) for p in re.split(r'[\s,]+', args_raw.strip()) if p]
        if kind == 'translate' and nums:
            tx += nums[0] * sx
            ty += (nums[1] if len(nums) > 1 else 0.0) * sy
        elif kind == 'scale' and nums:
            sx *= nums[0]
            sy *= nums[1] if len(nums) > 1 else nums[0]
    return _Transform2D(tx=tx, ty=ty, sx=sx, sy=sy)


def _parse_svg_root(svg_text: str) -> ET.Element:
    if not isinstance(svg_text, str) or not svg_text.strip():
        raise ExportValidationError('SVG 內容不可為空')
    if len(svg_text.encode('utf-8')) > _MAX_SVG_BYTES:
        raise ExportValidationError('單頁 SVG 大小超出限制')
    lower = svg_text[:4096].lower()
    if '<!doctype' in lower or '<!entity' in lower:
        raise ExportValidationError('禁止包含 DOCTYPE 或 ENTITY 宣告的 SVG')
    try:
        root = ET.fromstring(svg_text)
    except ET.ParseError as exc:
        raise ExportValidationError(f'SVG XML 格式無效：{exc}') from exc
    if _local_tag(root.tag) != 'svg':
        raise ExportValidationError('根節點必須為 <svg>')
    return root


def _svg_dimensions(root: ET.Element) -> tuple[float, float]:
    vb = root.attrib.get('viewBox')
    if vb:
        nums = [_parse_number(p) for p in re.split(r'[\s,]+', vb.strip()) if p]
        if len(nums) == 4 and nums[2] > 0 and nums[3] > 0:
            return nums[2], nums[3]
    w = _parse_number(root.attrib.get('width'), 595.0)
    h = _parse_number(root.attrib.get('height'), 842.0)
    return (w if w > 0 else 595.0, h if h > 0 else 842.0)


def _draw_quad_bezier(
    shape: Any,
    xf: _Transform2D,
    cx: float,
    cy: float,
    qx: float,
    qy: float,
    nx: float,
    ny: float,
) -> None:
    c1x = cx + (2.0 / 3.0) * (qx - cx)
    c1y = cy + (2.0 / 3.0) * (qy - cy)
    c2x = nx + (2.0 / 3.0) * (qx - nx)
    c2y = ny + (2.0 / 3.0) * (qy - ny)
    shape.draw_bezier(xf.apply(cx, cy), xf.apply(c1x, c1y), xf.apply(c2x, c2y), xf.apply(nx, ny))


def _arc_segments(
    x0: float,
    y0: float,
    rx: float,
    ry: float,
    phi_deg: float,
    large_arc: bool,
    sweep: bool,
    x1: float,
    y1: float,
) -> list[tuple[float, float]]:
    """依 SVG 橢圓弧參數化公式轉換為連續折線端點。"""
    if (x0 == x1 and y0 == y1) or rx == 0.0 or ry == 0.0:
        return [(x1, y1)]
    rx, ry = abs(rx), abs(ry)
    phi = math.radians(phi_deg % 360.0)
    cos_p, sin_p = math.cos(phi), math.sin(phi)
    dx2, dy2 = (x0 - x1) / 2.0, (y0 - y1) / 2.0
    x1p = cos_p * dx2 + sin_p * dy2
    y1p = -sin_p * dx2 + cos_p * dy2
    lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry)
    if lam > 1.0:
        s = math.sqrt(lam)
        rx *= s
        ry *= s
    sign = -1.0 if large_arc == sweep else 1.0
    num = max(0.0, rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p)
    den = rx * rx * y1p * y1p + ry * ry * x1p * x1p
    coef = sign * math.sqrt(num / den) if den > 1e-12 else 0.0
    cxp = coef * (rx * y1p) / ry
    cyp = coef * -(ry * x1p) / rx
    cx = cos_p * cxp - sin_p * cyp + (x0 + x1) / 2.0
    cy = sin_p * cxp + cos_p * cyp + (y0 + y1) / 2.0

    def vec_angle(ux: float, uy: float, vx: float, vy: float) -> float:
        dot = ux * vx + uy * vy
        mag = math.hypot(ux, uy) * math.hypot(vx, vy)
        ang = math.acos(max(-1.0, min(1.0, dot / mag))) if mag > 0 else 0.0
        return -ang if (ux * vy - uy * vx) < 0 else ang

    t1 = vec_angle(1.0, 0.0, (x1p - cxp) / rx, (y1p - cyp) / ry)
    dt = vec_angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
    if not sweep and dt > 0:
        dt -= 2.0 * math.pi
    elif sweep and dt < 0:
        dt += 2.0 * math.pi

    steps = max(4, int(math.ceil(abs(dt) / (math.pi / 12.0))))
    pts: list[tuple[float, float]] = []
    for k in range(1, steps + 1):
        ang = t1 + dt * (k / steps)
        ex = rx * math.cos(ang)
        ey = ry * math.sin(ang)
        pts.append((cos_p * ex - sin_p * ey + cx, sin_p * ex + cos_p * ey + cy))
    return pts


def _finish_shape(
    shape: Any,
    fill: _ColorPaint | None,
    stroke: _ColorPaint | None,
    stroke_width: float,
    closed: bool,
    even_odd: bool,
) -> None:
    shape.finish(
        color=stroke.rgb if stroke else None,
        fill=fill.rgb if fill else None,
        width=stroke_width,
        closePath=closed,
        even_odd=even_odd,
        fill_opacity=fill.alpha if fill else 1.0,
        stroke_opacity=stroke.alpha if stroke else 1.0,
    )


def _draw_svg_path(
    shape: Any,
    d_attr: str,
    xf: _Transform2D,
    fill: _ColorPaint | None,
    stroke: _ColorPaint | None,
    stroke_width: float,
    even_odd: bool,
) -> None:
    if not d_attr or (fill is None and stroke is None):
        return
    tokens = _PATH_TOKEN_RE.findall(d_attr)
    if not tokens:
        return

    idx = 0
    cmd = ''
    cx = 0.0
    cy = 0.0
    start_x = 0.0
    start_y = 0.0
    last_ctrl_x: float | None = None
    last_ctrl_y: float | None = None
    closed = False
    drew_any = False

    def flush_subpath(is_closed: bool) -> None:
        nonlocal drew_any, closed
        if drew_any:
            _finish_shape(shape, fill, stroke, stroke_width, is_closed, even_odd)
            drew_any = False
        closed = False

    def next_num() -> float:
        nonlocal idx
        val = float(tokens[idx])
        idx += 1
        return val

    def has_num() -> bool:
        return idx < len(tokens) and not tokens[idx].isalpha()

    while idx < len(tokens):
        tok = tokens[idx]
        if tok.isalpha():
            cmd = tok
            idx += 1
        elif not cmd:
            break

        if cmd in ('M', 'm'):
            if drew_any:
                flush_subpath(closed)
            first = True
            while has_num():
                nx, ny = next_num(), next_num()
                if cmd == 'm':
                    nx += cx
                    ny += cy
                if first:
                    cx, cy = nx, ny
                    start_x, start_y = nx, ny
                    first = False
                else:
                    shape.draw_line(xf.apply(cx, cy), xf.apply(nx, ny))
                    cx, cy = nx, ny
                    drew_any = True
            last_ctrl_x = last_ctrl_y = None
        elif cmd in ('L', 'l'):
            while has_num():
                nx, ny = next_num(), next_num()
                if cmd == 'l':
                    nx += cx
                    ny += cy
                shape.draw_line(xf.apply(cx, cy), xf.apply(nx, ny))
                cx, cy = nx, ny
                drew_any = True
            last_ctrl_x = last_ctrl_y = None
        elif cmd in ('H', 'h'):
            while has_num():
                nx = next_num() + (cx if cmd == 'h' else 0.0)
                shape.draw_line(xf.apply(cx, cy), xf.apply(nx, cy))
                cx = nx
                drew_any = True
            last_ctrl_x = last_ctrl_y = None
        elif cmd in ('V', 'v'):
            while has_num():
                ny = next_num() + (cy if cmd == 'v' else 0.0)
                shape.draw_line(xf.apply(cx, cy), xf.apply(cx, ny))
                cy = ny
                drew_any = True
            last_ctrl_x = last_ctrl_y = None
        elif cmd in ('C', 'c'):
            while has_num():
                x1, y1, x2, y2, nx, ny = (next_num() for _ in range(6))
                if cmd == 'c':
                    x1, y1, x2, y2, nx, ny = cx + x1, cy + y1, cx + x2, cy + y2, cx + nx, cy + ny
                shape.draw_bezier(xf.apply(cx, cy), xf.apply(x1, y1), xf.apply(x2, y2), xf.apply(nx, ny))
                last_ctrl_x, last_ctrl_y = x2, y2
                cx, cy = nx, ny
                drew_any = True
        elif cmd in ('S', 's'):
            while has_num():
                x2, y2, nx, ny = (next_num() for _ in range(4))
                if cmd == 's':
                    x2, y2, nx, ny = cx + x2, cy + y2, cx + nx, cy + ny
                x1 = 2 * cx - last_ctrl_x if last_ctrl_x is not None else cx
                y1 = 2 * cy - last_ctrl_y if last_ctrl_y is not None else cy
                shape.draw_bezier(xf.apply(cx, cy), xf.apply(x1, y1), xf.apply(x2, y2), xf.apply(nx, ny))
                last_ctrl_x, last_ctrl_y = x2, y2
                cx, cy = nx, ny
                drew_any = True
        elif cmd in ('Q', 'q'):
            while has_num():
                qx, qy, nx, ny = (next_num() for _ in range(4))
                if cmd == 'q':
                    qx, qy, nx, ny = cx + qx, cy + qy, cx + nx, cy + ny
                _draw_quad_bezier(shape, xf, cx, cy, qx, qy, nx, ny)
                last_ctrl_x, last_ctrl_y = qx, qy
                cx, cy = nx, ny
                drew_any = True
        elif cmd in ('T', 't'):
            while has_num():
                nx, ny = next_num(), next_num()
                if cmd == 't':
                    nx, ny = cx + nx, cy + ny
                qx = 2 * cx - last_ctrl_x if last_ctrl_x is not None else cx
                qy = 2 * cy - last_ctrl_y if last_ctrl_y is not None else cy
                _draw_quad_bezier(shape, xf, cx, cy, qx, qy, nx, ny)
                last_ctrl_x, last_ctrl_y = qx, qy
                cx, cy = nx, ny
                drew_any = True
        elif cmd in ('A', 'a'):
            while has_num():
                rx, ry, rot, la, sw, nx, ny = (next_num() for _ in range(7))
                if cmd == 'a':
                    nx += cx
                    ny += cy
                for px, py in _arc_segments(cx, cy, rx, ry, rot, bool(la), bool(sw), nx, ny):
                    shape.draw_line(xf.apply(cx, cy), xf.apply(px, py))
                    cx, cy = px, py
                    drew_any = True
            last_ctrl_x = last_ctrl_y = None
        elif cmd in ('Z', 'z'):
            if cx != start_x or cy != start_y:
                shape.draw_line(xf.apply(cx, cy), xf.apply(start_x, start_y))
                drew_any = True
            cx, cy = start_x, start_y
            flush_subpath(True)
            last_ctrl_x = last_ctrl_y = None
        else:
            break

    if drew_any:
        _finish_shape(shape, fill, stroke, stroke_width, closed, even_odd)


def _inherit_style(elem: ET.Element, parent: dict[str, str]) -> dict[str, str]:
    attrib = elem.attrib
    inline_css = attrib.get('style', '')
    if not inline_css and not any(k in attrib for k in _STYLE_KEYS):
        return parent
    merged = dict(parent)
    for key in _STYLE_KEYS:
        if key in attrib:
            merged[key] = attrib[key]
    if inline_css:
        for decl in inline_css.split(';'):
            if ':' not in decl:
                continue
            prop, val = decl.split(':', 1)
            p_key = prop.strip().lower()
            if p_key in _STYLE_KEYS:
                merged[p_key] = val.strip()
    return merged


def _draw_natural_fallback(shape: Any, x: float, y: float, fs: float, paint: _ColorPaint) -> float:
    """當系統與備用字型皆缺 ♮ (U+266E) 時以向量線條補繪還原記號，回傳佔用寬度。"""
    w = fs * 0.44
    h = fs * 0.78
    lx = x + w * 0.28
    rx = x + w * 0.72
    top = y - h * 0.95
    mid_top = y - h * 0.56
    mid_bot = y - h * 0.28
    bot = y + h * 0.1
    stroke_w = max(0.45, fs * 0.08)
    shape.draw_line(pymupdf.Point(lx, top), pymupdf.Point(lx, mid_bot))
    shape.draw_line(pymupdf.Point(rx, mid_top), pymupdf.Point(rx, bot))
    shape.draw_line(pymupdf.Point(lx, mid_top), pymupdf.Point(rx, mid_top - fs * 0.06))
    shape.draw_line(pymupdf.Point(lx, mid_bot + fs * 0.06), pymupdf.Point(rx, mid_bot))
    _finish_shape(shape, None, paint, stroke_w, False, False)
    return w


@dataclass(frozen=True)
class _TextSegment:
    text: str
    x: float | None
    y: float | None
    style: dict[str, str]


@dataclass(frozen=True)
class _TextRun:
    text: str
    slot: _FontSlot | None
    width: float


def _draw_text_element(
    page_rect: pymupdf.Rect,
    shape: Any,
    text_writers: dict[tuple[float, float, float], pymupdf.TextWriter],
    elem: ET.Element,
    style: dict[str, str],
    xf: _Transform2D,
    resolver: _FontResolver,
) -> None:
    base_x = _parse_number(elem.attrib.get('x'), 0.0)
    base_y = _parse_number(elem.attrib.get('y'), 0.0)
    anchor = style.get('text-anchor', 'start').strip().lower()
    scale_avg = xf.avg_scale

    segments: list[_TextSegment] = []
    if elem.text:
        segments.append(_TextSegment(elem.text, None, None, style))
    for child in elem:
        if _local_tag(child.tag) == 'tspan':
            c_style = _inherit_style(child, style)
            cx = _parse_number(child.attrib['x']) if 'x' in child.attrib else None
            cy = _parse_number(child.attrib['y']) if 'y' in child.attrib else None
            if child.text:
                segments.append(_TextSegment(child.text, cx, cy, c_style))
        if child.tail:
            segments.append(_TextSegment(child.tail, None, None, style))

    if not segments:
        return

    has_positioned_tspan = any(seg.x is not None for seg in segments)
    prepared: list[tuple[_TextSegment, list[_TextRun]]] = []
    total_w = 0.0
    for seg in segments:
        fs = _parse_number(seg.style.get('font-size'), 12.0) * scale_avg
        fw = seg.style.get('font-weight', '').strip().lower()
        is_bold = fw in ('bold', '700', '800', '900')
        is_italic = seg.style.get('font-style', '').strip().lower() == 'italic'
        raw_runs = resolver.split_runs(seg.text, seg.style.get('font-family', 'Arial'), is_bold, is_italic)
        run_entries: list[_TextRun] = []
        for run_txt, slot in raw_runs:
            w = resolver.measure_width(slot, run_txt, fs)
            run_entries.append(_TextRun(run_txt, slot, w))
            if not has_positioned_tspan:
                total_w += w
        prepared.append((seg, run_entries))

    cur_pt = xf.apply(base_x, base_y)
    cur_x = cur_pt.x
    cur_y = cur_pt.y
    if not has_positioned_tspan:
        if anchor == 'middle':
            cur_x -= total_w / 2.0
        elif anchor == 'end':
            cur_x -= total_w

    for seg, run_entries in prepared:
        if seg.x is not None or seg.y is not None:
            p = xf.apply(seg.x if seg.x is not None else base_x, seg.y if seg.y is not None else base_y)
            seg_w = sum(r.width for r in run_entries)
            seg_anchor = seg.style.get('text-anchor', anchor).strip().lower()
            cur_x = p.x - (seg_w / 2.0 if seg_anchor == 'middle' else seg_w if seg_anchor == 'end' else 0.0)
            cur_y = p.y

        paint = _parse_color(seg.style.get('fill', '#111111'))
        if paint is None:
            cur_x += sum(r.width for r in run_entries)
            continue
        fs = _parse_number(seg.style.get('font-size'), 12.0) * scale_avg
        tw = text_writers.get(paint.rgb)
        if tw is None:
            tw = pymupdf.TextWriter(page_rect)
            text_writers[paint.rgb] = tw
        for run in run_entries:
            if run.slot is None:
                for _ in run.text:
                    cur_x += _draw_natural_fallback(shape, cur_x, cur_y, fs, paint)
            else:
                tw.append(pymupdf.Point(cur_x, cur_y), run.text, font=run.slot.font, fontsize=fs)
                cur_x += run.width


def _render_svg_node(
    page_rect: pymupdf.Rect,
    shape: Any,
    text_writers: dict[tuple[float, float, float], pymupdf.TextWriter],
    elem: ET.Element,
    parent_style: dict[str, str],
    parent_xf: _Transform2D,
    resolver: _FontResolver,
) -> None:
    tag = _local_tag(elem.tag)
    style = _inherit_style(elem, parent_style)
    xf = _parse_transform(elem.attrib.get('transform'), parent_xf)

    if tag in ('svg', 'g'):
        for child in elem:
            _render_svg_node(page_rect, shape, text_writers, child, style, xf, resolver)
        return

    fill = _parse_color(style.get('fill'))
    stroke = _parse_color(style.get('stroke'))
    scale_avg = xf.avg_scale
    stroke_w = max(0.1, _parse_number(style.get('stroke-width'), 1.0) * scale_avg)

    if tag == 'line':
        if stroke is None:
            return
        p1 = xf.apply(_parse_number(elem.attrib.get('x1')), _parse_number(elem.attrib.get('y1')))
        p2 = xf.apply(_parse_number(elem.attrib.get('x2')), _parse_number(elem.attrib.get('y2')))
        shape.draw_line(p1, p2)
        _finish_shape(shape, None, stroke, stroke_w, False, False)
    elif tag == 'rect':
        if fill is None and stroke is None:
            return
        x = _parse_number(elem.attrib.get('x'))
        y = _parse_number(elem.attrib.get('y'))
        w = _parse_number(elem.attrib.get('width'))
        h = _parse_number(elem.attrib.get('height'))
        if w <= 0 or h <= 0:
            return
        shape.draw_rect(pymupdf.Rect(xf.apply(x, y), xf.apply(x + w, y + h)))
        _finish_shape(shape, fill, stroke, stroke_w, True, False)
    elif tag == 'circle':
        if fill is None and stroke is None:
            return
        r = _parse_number(elem.attrib.get('r')) * scale_avg
        if r <= 0:
            return
        shape.draw_circle(xf.apply(_parse_number(elem.attrib.get('cx')), _parse_number(elem.attrib.get('cy'))), r)
        _finish_shape(shape, fill, stroke, stroke_w, True, False)
    elif tag == 'ellipse':
        if fill is None and stroke is None:
            return
        cx, cy = _parse_number(elem.attrib.get('cx')), _parse_number(elem.attrib.get('cy'))
        rx, ry = _parse_number(elem.attrib.get('rx')), _parse_number(elem.attrib.get('ry'))
        if rx <= 0 or ry <= 0:
            return
        shape.draw_oval(pymupdf.Rect(xf.apply(cx - rx, cy - ry), xf.apply(cx + rx, cy + ry)))
        _finish_shape(shape, fill, stroke, stroke_w, True, False)
    elif tag in ('polyline', 'polygon'):
        if (tag == 'polyline' and stroke is None) or (fill is None and stroke is None):
            return
        raw_pts = [_parse_number(p) for p in re.split(r'[\s,]+', elem.attrib.get('points', '').strip()) if p]
        pts = [xf.apply(raw_pts[i], raw_pts[i + 1]) for i in range(0, len(raw_pts) - 1, 2)]
        if len(pts) < 2:
            return
        shape.draw_polyline(pts)
        _finish_shape(shape, fill if tag == 'polygon' else None, stroke, stroke_w, tag == 'polygon', False)
    elif tag == 'path':
        even_odd = style.get('fill-rule', '').strip().lower() == 'evenodd'
        _draw_svg_path(shape, elem.attrib.get('d', ''), xf, fill, stroke, stroke_w, even_odd)
    elif tag == 'text':
        _draw_text_element(page_rect, shape, text_writers, elem, style, xf, resolver)


def _render_svgs_to_doc(svgs: list[str], resolver: _FontResolver) -> pymupdf.Document:
    if not svgs:
        raise ExportValidationError('至少需要一頁 SVG 才能輸出')
    doc = pymupdf.open()
    try:
        for svg_text in svgs:
            root = _parse_svg_root(svg_text)
            width, height = _svg_dimensions(root)
            page = doc.new_page(width=width, height=height)
            shape = page.new_shape()
            text_writers: dict[tuple[float, float, float], pymupdf.TextWriter] = {}
            base_style: dict[str, str] = {
                'fill': '#111111',
                'stroke': 'none',
                'font-family': 'Arial, sans-serif',
                'font-size': '12',
            }
            _render_svg_node(page.rect, shape, text_writers, root, base_style, _Transform2D(), resolver)
            shape.commit()
            for rgb, tw in text_writers.items():
                tw.write_text(page, color=rgb)
        doc.subset_fonts()
    except Exception:
        doc.close()
        raise
    return doc


def _inject_svg_metadata(svg_text: str, project_json: str) -> str:
    """將壓縮並 Base64 編碼之專案 JSON 寫入 SVG `<metadata>` 節點。"""
    close_idx = svg_text.rfind('</svg>')
    if close_idx < 0:
        raise ExportValidationError('SVG 缺少 </svg> 結尾標籤，無法寫入內嵌專案資料')
    compressed = zlib.compress(project_json.encode('utf-8'))
    b64 = base64.b64encode(compressed).decode('ascii')
    metadata_xml = (
        f'<metadata><jianpu:project xmlns:jianpu="{_JIANPU_XML_NS}" '
        f'format="jianpu-project" encoding="deflate+base64" version="1">{b64}</jianpu:project></metadata>'
    )
    cleaned_before = _EXISTING_METADATA_RE.sub('', svg_text[:close_idx])
    cleaned_before = _EXISTING_PROJECT_TAG_RE.sub('', cleaned_before)
    return f'{cleaned_before}{metadata_xml}{svg_text[close_idx:]}'


def _render_pdf_bytes(
    svgs: list[str],
    resolver: _FontResolver,
    project_json: str | None = None,
) -> bytes:
    doc = _render_svgs_to_doc(svgs, resolver)
    try:
        if project_json:
            doc.embfile_add(
                _EMBEDDED_PDF_FILENAME,
                project_json.encode('utf-8'),
                filename=_EMBEDDED_PDF_FILENAME,
                desc='Jianpu Project',
            )
        return bytes(doc.tobytes(deflate=True, garbage=4))
    finally:
        doc.close()


def export_svgs_to_pdf(
    svgs: list[str],
    *,
    system_fonts_dir: Path | None = None,
    fallback_fonts_dir: Path | None = None,
    project_json: str | None = None,
) -> bytes:
    """將一或多頁 SVG 轉為嵌入子集化字型的單一 PDF 位元組。"""
    resolver = _get_resolver(system_fonts_dir=system_fonts_dir, fallback_fonts_dir=fallback_fonts_dir)
    return _render_pdf_bytes(svgs, resolver, project_json=project_json)


def _safe_filename(name: str, fallback: str = 'score') -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', '_', name).strip(' .')
    return cleaned or fallback


def _merge_item_svgs(item: ExportItem) -> list[str]:
    if not item.staff_svgs:
        return list(item.svgs)
    merged: list[str] = []
    for idx, svg in enumerate(item.svgs):
        merged.append(svg)
        if idx < len(item.staff_svgs) and item.staff_svgs[idx]:
            merged.append(item.staff_svgs[idx])
    for extra in item.staff_svgs[len(item.svgs) :]:
        if extra:
            merged.append(extra)
    return merged


def _render_single_item_files(
    item: ExportItem,
    fmt: ExportFormat,
    dpi: int,
    svg_outline: bool,
    resolver: _FontResolver,
) -> list[tuple[str, bytes]]:
    svgs = _merge_item_svgs(item)
    base = _safe_filename(item.name)

    if fmt == 'pdf':
        return [(f'{base}.pdf', _render_pdf_bytes(svgs, resolver, project_json=item.project_json))]

    if fmt == 'svg' and not svg_outline:
        for s in svgs:
            _parse_svg_root(s)
        rendered = [
            _inject_svg_metadata(s, item.project_json) if item.project_json else s
            for s in svgs
        ]
        if len(rendered) == 1:
            return [(f'{base}.svg', rendered[0].encode('utf-8'))]
        return [(f'{base}_p{i + 1:02d}.svg', s.encode('utf-8')) for i, s in enumerate(rendered)]

    doc = _render_svgs_to_doc(svgs, resolver)
    try:
        out: list[tuple[str, bytes]] = []
        total = len(doc)
        pix_fmt = 'jpeg' if fmt == 'jpg' else 'png'
        for idx in range(total):
            page = doc[idx]
            suffix = '' if total == 1 else f'_p{idx + 1:02d}'
            if fmt == 'svg':
                raw_svg = page.get_svg_image(text_as_path=True)
                final_svg = _inject_svg_metadata(raw_svg, item.project_json) if item.project_json else raw_svg
                out.append((f'{base}{suffix}.svg', final_svg.encode('utf-8')))
            else:
                pix = page.get_pixmap(dpi=dpi, alpha=False)
                out.append((f'{base}{suffix}.{fmt}', bytes(pix.tobytes(pix_fmt))))
        return out
    finally:
        doc.close()


def export_bundle(
    items: list[ExportItem],
    *,
    fmt: ExportFormat,
    dpi: int = 300,
    svg_outline: bool = False,
    archive_name: str = 'jianpu_export',
    system_fonts_dir: Path | None = None,
    fallback_fonts_dir: Path | None = None,
) -> ExportResult:
    """統一將單一或多個輸出項目轉為 PDF、PNG、JPG 或 SVG（多檔自動打包為 .zip）。"""
    if not items:
        raise ExportValidationError('沒有可輸出的分部頁面')
    if fmt not in ('pdf', 'png', 'jpg', 'svg'):
        raise ExportValidationError(f'不支援的輸出格式：{fmt}')
    if dpi not in (150, 300, 600):
        raise ExportValidationError('點陣圖解析度僅支援 150、300 或 600 dpi')

    resolver = _get_resolver(system_fonts_dir=system_fonts_dir, fallback_fonts_dir=fallback_fonts_dir)
    all_files: list[tuple[str, bytes]] = []
    used_names: set[str] = set()
    for item in items:
        for fname, raw in _render_single_item_files(item, fmt, dpi, svg_outline, resolver):
            candidate = fname
            seq = 2
            while candidate in used_names:
                stem, ext = fname.rsplit('.', 1)
                candidate = f'{stem}_{seq}.{ext}'
                seq += 1
            used_names.add(candidate)
            all_files.append((candidate, raw))

    if len(all_files) == 1:
        fname, data = all_files[0]
        mime_map = {
            'pdf': 'application/pdf',
            'png': 'image/png',
            'jpg': 'image/jpeg',
            'svg': 'image/svg+xml',
        }
        return ExportResult(data=data, mime=mime_map[fmt], filename=fname)

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
        for fname, data in all_files:
            zf.writestr(fname, data)
    return ExportResult(
        data=buf.getvalue(),
        mime='application/zip',
        filename=f'{_safe_filename(archive_name)}.zip',
    )
