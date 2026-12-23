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
