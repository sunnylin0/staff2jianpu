from pathlib import Path

import pytest

from staff2jianpu.parse import check, parse
from staff2jianpu.render import jianpu, render

PIPA_PDF = Path(__file__).resolve().parent.parent.parent / '12.繁花琵琶.pdf'


def test_jianpu_c_major_and_accidentals():
    # E4=0 -> 3 (C4=-2 -> 1)
    assert jianpu(-2, 0, {}, None) == (1, 0, '')
    assert jianpu(0, 0, {}, None) == (3, 0, '')
    assert jianpu(5, 0, {}, None) == (1, 1, '')
    assert jianpu(1, 0, {}, 1) == (4, 0, '#')


def test_jianpu_key_signatures():
    # 1=G (key=1): F#4 (step=1) is 7 without accidental, F4 (local=0) is b7
    assert jianpu(1, 1, {}, None) == (7, -1, '')
    assert jianpu(1, 1, {}, 0) == (7, -1, 'b')
    # 1=Eb (key=-3): Eb4 (step=0) is 1
    assert jianpu(0, -3, {}, None) == (1, 0, '')


@pytest.mark.skipif(not PIPA_PDF.exists(), reason='測試譜 12.繁花琵琶.pdf 不存在')
def test_pipa_score_regression(tmp_path):
    ms, meta = parse(str(PIPA_PDF))
    assert check(ms) == []

    total = ms[-1]['no'] + ms[-1].get('multirest', 1) - 1
    assert total == 347

    m327 = next(m for m in ms if m['no'] == 327)
    assert m327['key'] == 0  # M327 應還原為 1=C

    out_pdf = tmp_path / 'pipa_jianpu.pdf'
    pages = render(ms, meta, str(out_pdf))
    assert pages > 0
    assert out_pdf.exists() and out_pdf.stat().st_size > 0
