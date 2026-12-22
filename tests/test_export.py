import io
import re
import shutil
import zipfile
from pathlib import Path

import pymupdf
import pytest

from staff2jianpu.export import ExportItem, ExportValidationError, export_bundle, export_svgs_to_pdf

SAMPLE_SVG_P1 = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 595 842" width="595" height="842" style="background:#fff">
<g class="selectable" data-select-type="meta" data-meta-field="partName"><text x="42" y="58" font-family="'Microsoft JhengHei', 'Noto Sans TC', sans-serif" font-size="11" font-weight="700" fill="#111">梆笛簡譜</text></g>
<g class="selectable" data-select-type="meta" data-meta-field="title"><text x="297.5" y="58" text-anchor="middle" font-family="'DFKai-SB', 'KaiTi', serif" font-size="22" font-weight="700" fill="#111">繁 花</text></g>
<g class="selectable" data-select-type="meta" data-meta-field="composer"><text x="553" y="58" text-anchor="end" font-family="'Microsoft JhengHei', 'Noto Sans TC', sans-serif" font-size="10" fill="#111">盧亮輝 編曲</text></g>
<line x1="42" y1="68" x2="553" y2="68" stroke="#666" stroke-width="0.7" />
<text x="42" y="86" font-family="'Microsoft JhengHei', 'Noto Sans TC', sans-serif" font-size="10" font-weight="700" fill="#111">1 = ♭E　4/4</text>
<text x="150" y="86" font-family="'Microsoft JhengHei', 'Noto Sans TC', sans-serif" font-size="10" font-weight="700" fill="#111">♩ = 132</text>
<g class="selectable" data-select-type="pitch"><text x="100" y="132" text-anchor="middle" font-family="Arial, sans-serif" font-size="12.5" font-weight="700" fill="#111">1</text><text x="95.5" y="129" text-anchor="end" font-family="Arial, sans-serif" font-size="10.5" font-weight="700" fill="#111">♯</text><circle cx="100" cy="121" r="1" fill="#111" /></g>
<g class="selectable" data-select-type="lyric"><text x="100" y="152" text-anchor="middle" font-family="'Microsoft JhengHei', 'Noto Sans TC', sans-serif" font-size="9.5" fill="#111">春風</text></g>
<path d="M 100 112 Q 120 104 140 112" fill="none" stroke="#111" stroke-width="0.8" />
<rect x="40" y="108" width="120" height="40" fill="transparent" />
<text x="160" y="132" font-family="'Times New Roman', serif" font-size="9.5" font-weight="700" font-style="italic" fill="#111">mf</text>
</svg>"""

SAMPLE_SVG_P2 = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 595 842" width="595" height="842" style="background:#fff">
<text x="42" y="58" font-family="'DFKai-SB', 'KaiTi', serif" font-size="12" font-weight="700" fill="#111">小星星  <tspan font-family="'Microsoft JhengHei', sans-serif" font-size="9.5" fill="#666">人聲簡譜</tspan></text>
<text x="42" y="120" font-family="'Microsoft JhengHei', sans-serif" font-size="10" fill="#111">♮ 還原記號測試</text>
</svg>"""


def test_export_svgs_to_pdf_embeds_subset_fonts_without_missing_chars():
    pdf_bytes = export_svgs_to_pdf([SAMPLE_SVG_P1, SAMPLE_SVG_P2])
    assert len(pdf_bytes) > 1000
    # 體積遠小於未子集化的整套中文字型（kaiu + msjh 合計 > 25MB）
    assert len(pdf_bytes) < 512 * 1024

    doc = pymupdf.open('pdf', pdf_bytes)
    assert len(doc) == 2

    all_fonts = doc[0].get_fonts() + doc[1].get_fonts()
    assert len(all_fonts) > 0
    for font_tuple in all_fonts:
        font_name = font_tuple[3]
        assert re.match(r'^[A-Z]{6}\+', font_name), f'字型未子集化：{font_name}'

    p1_text = doc[0].get_text()
    assert '繁 花' in p1_text or '繁' in p1_text
    assert '梆笛簡譜' in p1_text
    assert '春風' in p1_text
    assert '♯' in p1_text
    assert '♭' in p1_text
    assert '♩' in p1_text
    p2_text = doc[1].get_text()
    assert '小星星' in p2_text
    assert '人聲簡譜' in p2_text
    assert '♮' in p2_text
    doc.close()


def test_font_fallback_to_bundled_dir_and_builtin_when_system_fonts_missing(tmp_path: Path):
    empty_sys = tmp_path / 'no_sys_fonts'
    empty_sys.mkdir()
    bundled_dir = tmp_path / 'bundled_fonts'
    bundled_dir.mkdir()

    # 若系統有 kaiu.ttf，複製一份當作隨附開源字型檔模擬降級路徑
    sys_kaiu = Path(r'C:\Windows\Fonts\kaiu.ttf')
    if sys_kaiu.exists():
        shutil.copy(sys_kaiu, bundled_dir / 'TW-Kai-Backup.ttf')

    pdf_bundled = export_svgs_to_pdf(
        [SAMPLE_SVG_P1],
        system_fonts_dir=empty_sys,
        fallback_fonts_dir=bundled_dir,
    )
    doc_b = pymupdf.open('pdf', pdf_bundled)
    assert len(doc_b) == 1
    assert '春風' in doc_b[0].get_text()
    for f in doc_b[0].get_fonts():
        assert re.match(r'^[A-Z]{6}\+', f[3])
    doc_b.close()

    # 若連備用資料夾也全空，仍可安全降級使用 PyMuPDF 內建字型（且一樣子集化），且 ♮ 透過向量補繪無空白豆腐塊
    empty_bundled = tmp_path / 'empty_bundled'
    empty_bundled.mkdir()
    pdf_builtin = export_svgs_to_pdf(
        [SAMPLE_SVG_P1, SAMPLE_SVG_P2],
        system_fonts_dir=empty_sys,
        fallback_fonts_dir=empty_bundled,
    )
    doc_i = pymupdf.open('pdf', pdf_builtin)
    assert len(doc_i) == 2
    assert '春風' in doc_i[0].get_text()
    assert '小星星' in doc_i[1].get_text()
    # 即使 ♮ 轉為向量補繪，第 2 頁也應產出對應的四線段還原記號（不遺失）
    drawings = doc_i[1].get_drawings()
    assert len(drawings) >= 1
    assert len(drawings[0]['items']) >= 4
    for f in doc_i[0].get_fonts() + doc_i[1].get_fonts():
        assert re.match(r'^[A-Z]{6}\+', f[3])
    doc_i.close()


def test_export_supports_compound_paths_arcs_inline_css_and_rgba_transparency():
    svg_complex = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
<rect x="0" y="0" width="200" height="200" style="fill:rgba(220,38,38,0.12);stroke:none" />
<path d="M 10 10 L 40 10 L 40 40 Z M 60 60 A 20 20 0 0 1 100 60" style="fill:none;stroke:#111;stroke-width:1.2" />
</svg>"""
    pdf_bytes = export_svgs_to_pdf([svg_complex])
    doc = pymupdf.open('pdf', pdf_bytes)
    drawings = doc[0].get_drawings()
    assert len(drawings) >= 3
    assert any(d.get('fill_opacity', 1.0) < 0.2 for d in drawings if d.get('fill'))
    doc.close()


@pytest.mark.parametrize('dpi,expected_w', [(150, 1240), (300, 2480), (600, 4959)])
def test_export_bundle_png_and_jpg_resolutions_and_white_background(dpi: int, expected_w: int):
    items = [ExportItem(name='梆笛', svgs=[SAMPLE_SVG_P1])]
    res_png = export_bundle(items, fmt='png', dpi=dpi)
    assert res_png.mime == 'image/png'
    pix = pymupdf.Pixmap(res_png.data)
    assert abs(pix.width - expected_w) <= 2

    res_jpg = export_bundle(items, fmt='jpg', dpi=dpi)
    assert res_jpg.mime == 'image/jpeg'
    pix_j = pymupdf.Pixmap(res_jpg.data)
    assert abs(pix_j.width - expected_w) <= 2
    # 左上角為白底 (255, 255, 255)
    assert pix_j.pixel(0, 0)[:3] == (255, 255, 255)


def test_export_bundle_svg_text_vs_outline_and_multi_part_zip():
    items_single = [ExportItem(name='梆笛', svgs=[SAMPLE_SVG_P1])]
    res_plain = export_bundle(items_single, fmt='svg', svg_outline=False)
    assert res_plain.mime == 'image/svg+xml'
    assert '<text' in res_plain.data.decode('utf-8')

    res_outline = export_bundle(items_single, fmt='svg', svg_outline=True)
    assert res_outline.mime == 'image/svg+xml'
    outline_txt = res_outline.data.decode('utf-8')
    assert '<path' in outline_txt
    assert '<text' not in outline_txt

    # 多分部 PDF 批次打包成 .zip，每個分部各自一份合法 PDF
    items_multi = [
        ExportItem(name='梆笛', svgs=[SAMPLE_SVG_P1, SAMPLE_SVG_P2]),
        ExportItem(name='琵琶', svgs=[SAMPLE_SVG_P1]),
    ]
    res_zip = export_bundle(items_multi, fmt='pdf')
    assert res_zip.mime == 'application/zip'
    assert res_zip.filename.endswith('.zip')
    with zipfile.ZipFile(io.BytesIO(res_zip.data)) as zf:
        names = zf.namelist()
        assert len(names) == 2
        assert all(n.endswith('.pdf') for n in names)
        for n in names:
            d = pymupdf.open('pdf', zf.read(n))
            assert len(d) >= 1
            d.close()


def test_export_rejects_unsafe_svg_and_empty_items():
    with pytest.raises(ExportValidationError):
        export_svgs_to_pdf(['<!DOCTYPE svg [<!ENTITY xxe "bad">]><svg></svg>'])
    with pytest.raises(ExportValidationError):
        export_bundle([], fmt='pdf')


def test_real_scores_fanhua_and_twinkle_export_all_formats(tmp_path: Path):
    """使用真實《繁花》梆笛 PDF 與《小星星》.enc 透過前端渲染器產出 SVG，驗證 PDF/PNG/JPG/外框 SVG 與子集字型。"""
    import json
    import subprocess

    from staff2jianpu.parse import parse
    from staff2jianpu.project import measures_to_project

    root = Path(__file__).resolve().parent.parent
    fanhua_pdf = root / 'musicnote' / '01.繁花梆笛.pdf'
    twinkle_enc = root / 'musicnote' / '小星星' / '小星星.enc'
    tsx_bin = root / 'node_modules' / '.bin' / ('tsx.cmd' if (root / 'node_modules' / '.bin' / 'tsx.cmd').exists() else 'tsx')
    if not (fanhua_pdf.is_file() and twinkle_enc.is_file() and tsx_bin.is_file()):
        pytest.skip('缺少真實測試樂譜或 tsx 工具')

    ms, meta = parse(str(fanhua_pdf))
    fanhua_proj = measures_to_project(ms, meta, source_name=fanhua_pdf.name)
    fanhua_json = tmp_path / 'fanhua.jianpu.json'
    fanhua_json.write_text(json.dumps(fanhua_proj, ensure_ascii=False), encoding='utf-8')

    script = (
        "import { readFileSync } from 'node:fs';"
        "import { parseEncToProject } from './editor/src/enc';"
        "import { renderPartPagesSvg } from './editor/src/jianpu';"
        f"const fProj = JSON.parse(readFileSync({json.dumps(str(fanhua_json))}, 'utf-8'));"
        "const fSvgs = renderPartPagesSvg(fProj, 0);"
        f"const encBuf = readFileSync({json.dumps(str(twinkle_enc))});"
        "const tProj = parseEncToProject(encBuf.buffer.slice(encBuf.byteOffset, encBuf.byteOffset + encBuf.byteLength), '小星星.enc');"
        "const tSvgs = renderPartPagesSvg(tProj, 0);"
        "console.log(JSON.stringify({ fSvgs, tSvgs }));"
    )
    proc = subprocess.run([str(tsx_bin), '-e', script], cwd=str(root), capture_output=True, text=True, check=True, encoding='utf-8')
    rendered = json.loads(proc.stdout)
    f_svgs: list[str] = rendered['fSvgs']
    t_svgs: list[str] = rendered['tSvgs']
    assert len(f_svgs) >= 2 and len(t_svgs) >= 1

    # 1. 《繁花》PDF 與外框 SVG、PNG/JPG（取前兩頁驗證點陣/外框速度與頁數一致）
    f_pdf = export_bundle([ExportItem(name='繁花梆笛', svgs=f_svgs)], fmt='pdf')
    doc_f = pymupdf.open('pdf', f_pdf.data)
    assert len(doc_f) == len(f_svgs)
    for pg in doc_f:
        for ft in pg.get_fonts():
            assert re.match(r'^[A-Z]{6}\+', ft[3]), f'未子集化字型：{ft[3]}'
    assert '繁' in doc_f[0].get_text()
    doc_f.close()

    # 2. 《小星星》全格式驗證（PDF、150 dpi PNG/JPG、外框 SVG）
    t_item = [ExportItem(name='小星星', svgs=t_svgs)]
    t_pdf = export_bundle(t_item, fmt='pdf')
    doc_t = pymupdf.open('pdf', t_pdf.data)
    assert len(doc_t) == len(t_svgs)
    for pg in doc_t:
        for ft in pg.get_fonts():
            assert re.match(r'^[A-Z]{6}\+', ft[3]), f'未子集化字型：{ft[3]}'
    doc_t.close()

    t_png = export_bundle(t_item, fmt='png', dpi=150)
    t_jpg = export_bundle(t_item, fmt='jpg', dpi=150)
    t_svg = export_bundle(t_item, fmt='svg', svg_outline=True)
    assert len(t_png.data) > 0 and len(t_jpg.data) > 0 and len(t_svg.data) > 0
    if len(t_svgs) == 1:
        assert '<path' in t_svg.data.decode('utf-8') and '<text' not in t_svg.data.decode('utf-8')
    else:
        with zipfile.ZipFile(io.BytesIO(t_svg.data)) as zf:
            assert len(zf.namelist()) == len(t_svgs)
            assert all('<text' not in zf.read(n).decode('utf-8') for n in zf.namelist())


def test_export_embeds_project_json_in_pdf_and_svgs():
    import base64
    import json
    import xml.etree.ElementTree as ET
    import zlib

    sample_project = json.dumps(
        {
            'format': 'jianpu-project',
            'version': 1,
            'meta': {'title': '內嵌測試', 'composer': '測試', 'source': 't.enc', 'sourceApp': 'Encore'},
            'global': {'measures': [{'no': 1, 'time': [4, 4], 'key': 0, 'tempo': None, 'barLeft': 'normal', 'barRight': 'final', 'volta': None, 'section': None}]},
            'parts': [{'id': 'p1', 'name': '主奏', 'octaveBase': 'C4', 'octaveShift': 0, 'jianpuKey': [{'from': 1, 'mode': 'follow'}], 'measures': [{'no': 1, 'multiRest': None, 'voices': [{'events': []}], 'dynamics': [], 'texts': []}]}],
        },
        ensure_ascii=False,
    )

    pdf_res = export_bundle([ExportItem(name='內嵌測試', svgs=[SAMPLE_SVG_P1], project_json=sample_project)], fmt='pdf')
    doc = pymupdf.open('pdf', pdf_res.data)
    assert 'project.jianpu.json' in doc.embfile_names()
    assert doc.embfile_get('project.jianpu.json').decode('utf-8') == sample_project
    doc.close()

    for outline in (False, True):
        svg_res = export_bundle(
            [ExportItem(name='內嵌測試', svgs=[SAMPLE_SVG_P1], project_json=sample_project)],
            fmt='svg',
            svg_outline=outline,
        )
        root = ET.fromstring(svg_res.data.decode('utf-8'))
        nodes = [el for el in root.iter() if el.tag.endswith('}project') or el.tag == 'project']
        assert len(nodes) == 1
        assert nodes[0].attrib.get('encoding') == 'deflate+base64'
        decoded = zlib.decompress(base64.b64decode(nodes[0].text or '')).decode('utf-8')
        assert decoded == sample_project

