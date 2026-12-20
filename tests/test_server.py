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
