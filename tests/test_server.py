import json
import threading
import urllib.error
import urllib.parse
import urllib.request

import pytest

from server import create_server


@pytest.fixture()
def running_server(tmp_path):
    dist_dir = tmp_path / 'dist'
    dist_dir.mkdir()
    (dist_dir / 'index.html').write_text('<!doctype html><html><body>Jianpu Editor</body></html>', encoding='utf-8')

    proj_dir = tmp_path / 'work'
    proj_dir.mkdir()
    sample = {
        'format': 'jianpu-project',
        'version': 1,
        'meta': {'title': '測試曲', 'composer': '', 'source': 'test.pdf', 'sourceApp': 'Encore'},
        'global': {'measures': [{'no': 1, 'time': [4, 4], 'key': 0, 'tempo': None, 'barLeft': 'normal', 'barRight': 'normal', 'volta': None, 'section': None}]},
        'parts': [],
    }
    (proj_dir / 'sample.jianpu.json').write_text(json.dumps(sample, ensure_ascii=False), encoding='utf-8')
    # 非專案檔 JSON 不應出現在專案清單中
    (proj_dir / 'package.json').write_text('{"name": "not-a-project"}', encoding='utf-8')

    srv = create_server(project_root=proj_dir, dist_dir=dist_dir, host='127.0.0.1', port=0)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    host, port = srv.server_address[:2]
    base_url = f'http://{host}:{port}'
    try:
        yield base_url, proj_dir
    finally:
        srv.shutdown()
        srv.server_close()


def test_server_serves_index_and_project_apis(running_server):
    base_url, _ = running_server

    with urllib.request.urlopen(f'{base_url}/') as resp:
        assert resp.status == 200
        assert 'Jianpu Editor' in resp.read().decode('utf-8')

    with urllib.request.urlopen(f'{base_url}/api/projects') as resp:
        assert resp.status == 200
        data = json.loads(resp.read().decode('utf-8'))
        assert [p['path'] for p in data['projects']] == ['sample.jianpu.json']

    q = urllib.parse.urlencode({'path': 'sample.jianpu.json'})
    with urllib.request.urlopen(f'{base_url}/api/project?{q}') as resp:
        assert resp.status == 200
        proj = json.loads(resp.read().decode('utf-8'))
        assert proj['format'] == 'jianpu-project'
        assert proj['meta']['title'] == '測試曲'


def test_server_blocks_path_traversal(running_server):
    base_url, _ = running_server
    q = urllib.parse.urlencode({'path': '../dist/index.html'})
    with pytest.raises(urllib.error.HTTPError) as exc:
        urllib.request.urlopen(f'{base_url}/api/project?{q}')
    assert exc.value.code in (400, 403, 404)


def test_server_saves_project_updates_and_validates_payload(running_server):
    base_url, proj_dir = running_server
    q = urllib.parse.urlencode({'path': 'sample.jianpu.json'})

    with urllib.request.urlopen(f'{base_url}/api/project?{q}') as resp:
        proj = json.loads(resp.read().decode('utf-8'))

    proj['styles'] = {'note': {'size': 16.0, 'color': '#222222', 'bold': True, 'italic': False}}
    proj['layout'] = {'paper': 'A4', 'orientation': 'portrait', 'lineBreakMode': 'fixed', 'barsPerLine': 3}

    req = urllib.request.Request(
        f'{base_url}/api/project?{q}',
        data=json.dumps(proj, ensure_ascii=False).encode('utf-8'),
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    with urllib.request.urlopen(req) as resp:
        assert resp.status == 200
        res = json.loads(resp.read().decode('utf-8'))
        assert res['ok'] is True

    reloaded = json.loads((proj_dir / 'sample.jianpu.json').read_text(encoding='utf-8'))
    assert reloaded['styles']['note']['size'] == 16.0
    assert reloaded['layout']['barsPerLine'] == 3

    # Confirm GET /api/project serves the persisted updates
    with urllib.request.urlopen(f'{base_url}/api/project?{q}') as resp:
        assert resp.status == 200
        get_reloaded = json.loads(resp.read().decode('utf-8'))
        assert get_reloaded['styles']['note']['size'] == 16.0
        assert get_reloaded['layout']['barsPerLine'] == 3

    # Persist edited note pitches, beam state, and deleted elements across save + reload
    proj['parts'] = [
        {
            'id': 'p1',
            'name': '主旋律',
            'octaveBase': 'C4',
            'octaveShift': 0,
            'jianpuKey': [{'from': 1, 'mode': 'follow'}],
            'measures': [
                {
                    'no': 1,
                    'multiRest': None,
                    'voices': [
                        {
                            'events': [
                                {
                                    'type': 'note',
                                    'pitches': [{'step': 'G', 'octave': 4, 'alter': 1}],
                                    'duration': '8',
                                    'dots': 0,
                                    'tuplet': None,
                                    'tieStart': False,
                                    'slurStart': [],
                                    'slurEnd': [],
                                    'articulations': [],
                                    'ornaments': [],
                                    'tremolo': 0,
                                    'techniques': [],
                                    'lyrics': [],
                                    'grace': False,
                                    'beam': 'break',
                                },
                                {
                                    'type': 'note',
                                    'pitches': [{'step': 'A', 'octave': 4, 'alter': 0}],
                                    'duration': '8',
                                    'dots': 0,
                                    'tuplet': None,
                                    'tieStart': False,
                                    'slurStart': [],
                                    'slurEnd': [],
                                    'articulations': [],
                                    'ornaments': [],
                                    'tremolo': 0,
                                    'techniques': [],
                                    'lyrics': [],
                                    'grace': False,
                                    'beam': 'join',
                                },
                            ],
                        }
                    ],
                }
            ],
        }
    ]
    req2 = urllib.request.Request(
        f'{base_url}/api/project?{q}',
        data=json.dumps(proj, ensure_ascii=False).encode('utf-8'),
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    with urllib.request.urlopen(req2) as resp2:
        assert resp2.status == 200
    with urllib.request.urlopen(f'{base_url}/api/project?{q}') as resp3:
        reloaded2 = json.loads(resp3.read().decode('utf-8'))
        ev0 = reloaded2['parts'][0]['measures'][0]['voices'][0]['events'][0]
        assert ev0['beam'] == 'break'
        assert ev0['pitches'][0] == {'step': 'G', 'octave': 4, 'alter': 1}

    # Persist Ticket 05 fields: lyrics, footerNote, skeleton barlines, and anchored texts
    proj['meta']['footerNote'] = '測試自訂頁尾'
    proj['global']['measures'][0]['barLeft'] = 'repeatStart'
    proj['global']['measures'][0]['barRight'] = 'double'
    proj['global']['measures'][0]['tempo'] = {'beat': '4', 'bpm': 108}
    proj['parts'][0]['measures'][0]['voices'][0]['events'][0]['lyrics'] = [
        {'verse': 1, 'text': '春', 'syllabic': 'single', 'extend': False},
    ]
    proj['texts'] = [
        {
            'anchor': 'measure',
            'part': 'p1',
            'measure': 1,
            'at': 0,
            'dx': 12.5,
            'dy': -20.0,
            'text': '排練 A',
            'class': 'inserted',
            'size': 13.0,
        },
        {
            'anchor': 'page',
            'page': 1,
            'x': 0.5,
            'y': 0.9,
            'text': '頁尾註記',
            'class': 'inserted',
            'size': None,
        },
    ]
    req3 = urllib.request.Request(
        f'{base_url}/api/project?{q}',
        data=json.dumps(proj, ensure_ascii=False).encode('utf-8'),
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    with urllib.request.urlopen(req3) as resp4:
        assert resp4.status == 200
    with urllib.request.urlopen(f'{base_url}/api/project?{q}') as resp5:
        reloaded3 = json.loads(resp5.read().decode('utf-8'))
        assert reloaded3['meta']['footerNote'] == '測試自訂頁尾'
        assert reloaded3['global']['measures'][0]['barRight'] == 'double'
        assert reloaded3['parts'][0]['measures'][0]['voices'][0]['events'][0]['lyrics'][0]['text'] == '春'
        assert reloaded3['texts'][0]['dx'] == 12.5
        assert reloaded3['texts'][1]['anchor'] == 'page'

    # Reject path traversal
    bad_q = urllib.parse.urlencode({'path': '../outside.json'})
    bad_req = urllib.request.Request(
        f'{base_url}/api/project?{bad_q}',
        data=json.dumps(proj).encode('utf-8'),
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    with pytest.raises(urllib.error.HTTPError) as exc:
        urllib.request.urlopen(bad_req)
    assert exc.value.code in (400, 403, 404)

    # Reject non-project JSON payload
    non_proj_req = urllib.request.Request(
        f'{base_url}/api/project?{q}',
        data=json.dumps({'format': 'other', 'data': 1}).encode('utf-8'),
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    with pytest.raises(urllib.error.HTTPError) as exc2:
        urllib.request.urlopen(non_proj_req)
    assert exc2.value.code == 400

    # Reject malformed JSON body
    malformed_req = urllib.request.Request(
        f'{base_url}/api/project?{q}',
        data=b'{bad json',
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    with pytest.raises(urllib.error.HTTPError) as exc3:
        urllib.request.urlopen(malformed_req)
    assert exc3.value.code == 400


def test_server_export_endpoint_returns_pdf_png_svg_and_zip(running_server):
    import io
    import zipfile

    import pymupdf

    base_url, _ = running_server
    svg1 = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 595 842" width="595" height="842"><text x="42" y="58" font-family="\'DFKai-SB\', serif" font-size="22">繁花測試</text></svg>'

    # 單一分部 PDF 輸出
    req_pdf = urllib.request.Request(
        f'{base_url}/api/export',
        data=json.dumps(
            {'format': 'pdf', 'archiveName': '繁花', 'items': [{'name': '梆笛', 'svgs': [svg1]}]},
            ensure_ascii=False,
        ).encode('utf-8'),
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    with urllib.request.urlopen(req_pdf) as resp:
        assert resp.status == 200
        assert resp.headers['Content-Type'] == 'application/pdf'
        assert "filename*=UTF-8''" in resp.headers['Content-Disposition']
        pdf_bytes = resp.read()
        doc = pymupdf.open('pdf', pdf_bytes)
        assert len(doc) == 1
        assert '繁花測試' in doc[0].get_text()
        doc.close()

    # 多分部 SVG 外框打包成 .zip
    req_zip = urllib.request.Request(
        f'{base_url}/api/export',
        data=json.dumps(
            {
                'format': 'svg',
                'svgOutline': True,
                'archiveName': '繁花全分部',
                'items': [
                    {'name': '梆笛', 'svgs': [svg1]},
                    {'name': '琵琶', 'svgs': [svg1]},
                ],
            },
            ensure_ascii=False,
        ).encode('utf-8'),
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    with urllib.request.urlopen(req_zip) as resp:
        assert resp.status == 200
        assert resp.headers['Content-Type'] == 'application/zip'
        with zipfile.ZipFile(io.BytesIO(resp.read())) as zf:
            assert len(zf.namelist()) == 2
            for name in zf.namelist():
                txt = zf.read(name).decode('utf-8')
                assert '<path' in txt and '<text' not in txt

    # 150 dpi PNG 與白底 JPG 驗證（透過 /api/export）
    for fmt_name, expected_mime in (('png', 'image/png'), ('jpg', 'image/jpeg')):
        req_img = urllib.request.Request(
            f'{base_url}/api/export',
            data=json.dumps(
                {'format': fmt_name, 'dpi': 150, 'items': [{'name': '梆笛', 'svgs': [svg1]}]},
                ensure_ascii=False,
            ).encode('utf-8'),
            headers={'Content-Type': 'application/json'},
            method='POST',
        )
        with urllib.request.urlopen(req_img) as resp:
            assert resp.status == 200
            assert resp.headers['Content-Type'] == expected_mime
            pix = pymupdf.Pixmap(resp.read())
            assert abs(pix.width - 1240) <= 2

    # 非法 SVG（DOCTYPE）應回傳 400
    req_bad = urllib.request.Request(
        f'{base_url}/api/export',
        data=json.dumps(
            {'format': 'pdf', 'items': [{'name': 'bad', 'svgs': ['<!DOCTYPE svg><svg></svg>']}]},
        ).encode('utf-8'),
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    with pytest.raises(urllib.error.HTTPError) as exc:
        urllib.request.urlopen(req_bad)
    assert exc.value.code == 400


def test_server_export_api_end_to_end_real_fanhua_and_twinkle(running_server, tmp_path):
    """透過真實 POST /api/export 端點驗證《繁花》與《小星星》多格式（PDF/PNG/JPG/外框 SVG）輸出。"""
    import io
    import re
    import subprocess
    import zipfile
    from pathlib import Path

    import pymupdf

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
        "console.log(JSON.stringify({ fSvgs: fSvgs.slice(0, 2), tSvgs }));"
    )
    proc = subprocess.run([str(tsx_bin), '-e', script], cwd=str(root), capture_output=True, text=True, check=True, encoding='utf-8')
    rendered = json.loads(proc.stdout)
    base_url, _ = running_server

    def call_export(payload: dict) -> tuple[str, bytes]:
        req = urllib.request.Request(
            f'{base_url}/api/export',
            data=json.dumps(payload, ensure_ascii=False).encode('utf-8'),
            headers={'Content-Type': 'application/json'},
            method='POST',
        )
        with urllib.request.urlopen(req) as resp:
            assert resp.status == 200
            return resp.headers['Content-Type'], resp.read()

    for label, svgs in (('繁花梆笛', rendered['fSvgs']), ('小星星', rendered['tSvgs'])):
        mime_pdf, pdf_bytes = call_export({'format': 'pdf', 'archiveName': label, 'items': [{'name': label, 'svgs': svgs}]})
        assert mime_pdf == 'application/pdf'
        doc = pymupdf.open('pdf', pdf_bytes)
        assert len(doc) == len(svgs)
        for pg in doc:
            for ft in pg.get_fonts():
                assert re.match(r'^[A-Z]{6}\+', ft[3]), f'未子集化字型：{ft[3]}'
        doc.close()

        for fmt_name in ('png', 'jpg'):
            mime_img, img_bytes = call_export({'format': fmt_name, 'dpi': 150, 'archiveName': label, 'items': [{'name': label, 'svgs': svgs}]})
            assert len(img_bytes) > 0
            if len(svgs) > 1:
                assert mime_img == 'application/zip'
                with zipfile.ZipFile(io.BytesIO(img_bytes)) as zf:
                    assert len(zf.namelist()) == len(svgs)

        mime_svg, svg_bytes = call_export({'format': 'svg', 'svgOutline': True, 'archiveName': label, 'items': [{'name': label, 'svgs': svgs}]})
        assert len(svg_bytes) > 0
        if len(svgs) > 1:
            assert mime_svg == 'application/zip'
            with zipfile.ZipFile(io.BytesIO(svg_bytes)) as zf:
                assert len(zf.namelist()) == len(svgs)
                assert all('<text' not in zf.read(n).decode('utf-8') for n in zf.namelist())
        else:
            assert '<path' in svg_bytes.decode('utf-8') and '<text' not in svg_bytes.decode('utf-8')


def test_server_export_accepts_and_validates_project_json(running_server):
    import json as _json
    import urllib.error
    import urllib.request

    import pymupdf

    base_url, _ = running_server
    sample_svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><text x="10" y="20">1</text></svg>'
    proj_str = _json.dumps({'format': 'jianpu-project', 'version': 1, 'meta': {'title': '測試'}, 'global': {'measures': []}, 'parts': []}, ensure_ascii=False)

    req = urllib.request.Request(
        f'{base_url}/api/export',
        data=_json.dumps(
            {
                'format': 'pdf',
                'archiveName': 'test_embed',
                'items': [{'name': 'test_embed', 'svgs': [sample_svg], 'projectJson': proj_str}],
            },
            ensure_ascii=False,
        ).encode('utf-8'),
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    with urllib.request.urlopen(req) as resp:
        assert resp.status == 200
        pdf_bytes = resp.read()
    doc = pymupdf.open('pdf', pdf_bytes)
    assert 'project.jianpu.json' in doc.embfile_names()
    assert doc.embfile_get('project.jianpu.json').decode('utf-8') == proj_str
    doc.close()

    bad_req = urllib.request.Request(
        f'{base_url}/api/export',
        data=_json.dumps(
            {
                'format': 'pdf',
                'items': [{'name': 'bad', 'svgs': [sample_svg], 'projectJson': 123}],
            },
        ).encode('utf-8'),
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    with pytest.raises(urllib.error.HTTPError) as exc:
        urllib.request.urlopen(bad_req)
    assert exc.value.code == 400
