from pathlib import Path

import pytest

from staff2jianpu.parse import check, finish_parts, parse, split_parts
from staff2jianpu.render import jianpu, key_alter, render

MUSICNOTE_DIR = Path(__file__).resolve().parent.parent / 'musicnote'
PIPA_PDF = MUSICNOTE_DIR / '12.繁花琵琶.pdf'
BANGDI_PDF = MUSICNOTE_DIR / '01.繁花梆笛.pdf'
ERHU_PDF = MUSICNOTE_DIR / '17.繁花二胡.pdf'
QUDI_PDF = MUSICNOTE_DIR / '02.繁花曲笛.pdf'
XINDI_PDF = MUSICNOTE_DIR / '03.繁花新笛.pdf'
STAR_PDF = MUSICNOTE_DIR / '小星星' / '小星星.pdf'
STAR_XML = MUSICNOTE_DIR / '小星星' / '小星星.musicxml'


def _measure(ms, no):
    return next(m for m in ms if m['no'] == no)


def _total(ms):
    return ms[-1]['no'] + ms[-1].get('multirest', 1) - 1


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


@pytest.mark.skipif(not BANGDI_PDF.exists(), reason='測試譜 01.繁花梆笛.pdf 不存在')
def test_bangdi_multidigit_multirest():
    # 梆笛有 15、31、14、15、20 等兩位數的數小節休止，不可只讀第一位數
    ms, _ = parse(str(BANGDI_PDF))
    assert check(ms) == []
    rests = [m['multirest'] for m in ms if 'multirest' in m]
    assert {15, 31, 14, 20} <= set(rests)
    total = ms[-1]['no'] + ms[-1].get('multirest', 1) - 1
    assert total == 347  # 與琵琶分部、參考簡譜（mm. 327 – 347）一致


@pytest.mark.skipif(not BANGDI_PDF.exists(), reason='測試譜 01.繁花梆笛.pdf 不存在')
def test_bangdi_articulations_and_tuplets():
    from collections import Counter

    ms, _ = parse(str(BANGDI_PDF))
    arts = Counter(a for m in ms for e in m['events'] if e['kind'] == 'note' for a in e.get('arts', []))
    assert arts == {'staccato': 143, 'accent': 46, 'tenuto': 74, 'fermata': 1}
    assert sum(1 for m in ms for e in m['events'] if e.get('tuplet')) == 15  # 5 組三連音


@pytest.mark.skipif(not ERHU_PDF.exists(), reason='測試譜 17.繁花二胡.pdf 不存在')
def test_erhu_second_interval_chords():
    # 和弦中有二度音程時，Encore 把其中一個頭符移到符桿另一側；要併回同一個和弦
    ms, _ = parse(str(ERHU_PDF))
    assert check(ms) == []
    assert _total(ms) == 347
    m66 = _measure(ms, 66)  # 兩個全音符錯開排列的二度和弦
    assert [(e['steps'], e['dur']) for e in m66['events']] == [([0, 1], 4)]
    m256 = _measure(ms, 256)  # 附點二分和弦 + 錯開的二度四分和弦
    assert [len(e['steps']) for e in m256['events']] == [2, 2]


@pytest.mark.skipif(not ERHU_PDF.exists(), reason='測試譜 17.繁花二胡.pdf 不存在')
def test_erhu_slur_fill_is_not_beam():
    # 圓滑線底下的填色不可被當成符槓：第 72 小節最後一個音是四分音符
    ms, _ = parse(str(ERHU_PDF))
    assert _measure(ms, 72)['events'][-1]['dur'] == 1


@pytest.mark.skipif(not QUDI_PDF.exists(), reason='測試譜 02.繁花曲笛.pdf 不存在')
def test_qudi_beams_dots_and_triplets():
    ms, _ = parse(str(QUDI_PDF))
    assert _total(ms) == 347
    # 下一個音的斷奏點不可被當成前一個音的附點
    assert not any(e.get('dotted') for e in _measure(ms, 4)['events'][:8])
    # 下一行譜的符槓不可算進來：第 329 小節是 32 個三十二分音符
    assert [str(e['dur']) for e in _measure(ms, 329)['events']] == ['1/8'] * 32
    # 三連音「3」要對到它正上方的三個八分音符（小節最後三個音）
    m346 = _measure(ms, 346)
    assert [bool(e.get('tuplet')) for e in m346['events'][-4:]] == [False, True, True, True]
    # 第 343、344 小節是原譜本身的排版重疊（兩個相鄰音畫在同一個位置），維持由檢查報告標出
    assert [m['no'] for m in ms if any(f"第{m['no']}小節" in x for x in check(ms))] == [343, 344]


@pytest.mark.skipif(not XINDI_PDF.exists(), reason='測試譜 03.繁花新笛.pdf 不存在')
def test_xindi_clean():
    ms, _ = parse(str(XINDI_PDF))
    assert check(ms) == []
    assert _total(ms) == 347


def _musicxml_notes(path):
    """讀 Encore 匯出的 MusicXML（UTF-16）：{(分部名, staff): {小節號: [(音名, 拍數)]}}"""
    import xml.etree.ElementTree as ET
    from fractions import Fraction
    root = ET.parse(path).getroot()
    names = {sp.get('id'): sp.findtext('part-name') for sp in root.iter('score-part')}
    out: dict = {}
    for part in root.iter('part'):
        div = 1
        for m in part.findall('measure'):
            at = m.find('attributes')
            if at is not None and at.findtext('divisions'):
                div = int(at.findtext('divisions'))
            for n in m.findall('note'):
                if n.find('rest') is not None:
                    pn = 'R'
                else:
                    p = n.find('pitch')
                    pn = p.findtext('step') + {'1': '#', '-1': 'b'}.get(p.findtext('alter') or '', '') + p.findtext('octave')
                key = (names[part.get('id')], n.findtext('staff') or '1')
                out.setdefault(key, {}).setdefault(int(m.get('number')), []).append((pn, Fraction(int(n.findtext('duration')), div)))
    return out


def _parsed_notes(m):
    """解析結果的一個小節 → [(音名, 拍數)]（和弦拆成多個音，套用調號與小節內臨時記號）"""
    kalt, acc, got = key_alter(m['key']), {}, []
    for e in m['events']:
        if e['kind'] == 'rest':
            got.append(('R', e['dur']))
            continue
        for st in e['steps']:
            d = 30 + st
            if e['acc'] and st in e['acc']:
                acc[d] = e['acc'][st]
            alt = acc.get(d, kalt[d % 7])
            got.append(('CDEFGAB'[d % 7] + {1: '#', -1: 'b', 0: ''}[alt] + str(d // 7), e['dur']))
    return got


@pytest.mark.skipif(not (STAR_PDF.exists() and STAR_XML.exists()), reason='測試譜 小星星 不存在')
def test_star_print_to_pdf_multistaff_matches_musicxml():
    # 「Microsoft 列印成 PDF」輸出的 Encore 譜：字型改名、符號碼在 U+F0xx、譜表字級 24；
    # 一個系統有人聲＋鋼琴大譜表（含低音譜號）。每一小節要和 Encore 匯出的 MusicXML 完全相同
    from collections import Counter
    ms, meta = parse(str(STAR_PDF))
    assert meta['title'] == '小星星' and meta['composer'] == '民謠'
    parts = dict(split_parts(ms))
    assert list(parts) == ['人聲', '鋼琴（上）', '鋼琴（下）']
    ref = _musicxml_notes(STAR_XML)
    mapping = {'人聲': ('人聲', '1'), '鋼琴（上）': ('鋼琴', '1'), '鋼琴（下）': ('鋼琴', '2')}
    for name, pm in parts.items():
        assert len(pm) == 26
        exp = ref[mapping[name]]
        for m in pm:
            assert Counter(_parsed_notes(m)) == Counter(exp[m['no']]), f'{name} 第 {m["no"]} 小節'
    # 第 10、24 小節原譜本身只有 3 拍（MusicXML 也一樣），要由檢查報告標出
    assert [x.split('：')[1].split('（')[0] for x in check(parts['人聲'])] == ['第10小節', '第24小節']
    assert check(parts['鋼琴（上）']) == [] and check(parts['鋼琴（下）']) == []
    # 第 15 小節起改 D 大調（Encore MusicXML 把 <key> 放在同小節第二個 <attributes> 裡，兩邊都應為 2）
    assert all(m['key'] == 2 for pm in parts.values() for m in pm if m['no'] >= 15)
    # 大譜表的小節線是多段疊在一起的，不可被當成雙小節線
    assert not any(m['right'] == 'double' for m in parts['鋼琴（下）'])
    # 力度要掛在正確的小節（Encore 把力度放在音符左下方、跨在小節線上）
    dyn = [(m['no'], k[2]) for m in parts['人聲'] for k in m['marks'] if k[0] == 'dyn']
    assert dyn[:3] == [(1, 'p'), (2, 'f'), (3, 'p')]


def test_render_pdf_accidental_clearance(tmp_path):
    from fractions import Fraction as F

    import pymupdf

    # 4 小節擠同一行且第 1 音附點八分音符接帶 # 十六分音符時，# 左緣不可疊住前一音符
    def _mk(step, dur, dotted=False, alter=None):
        return {
            'kind': 'note',
            'steps': [step],
            'dur': dur,
            'dotted': dotted,
            'acc': {step: alter} if alter is not None else {},
            'arts': [],
        }

    evs = [
        _mk(-2, F(3, 4), dotted=True),
        _mk(1, F(1, 4), alter=1),
        _mk(2, F(1, 2)),
        _mk(3, F(1, 2)),
        _mk(2, F(1, 2)),
        _mk(1, F(1, 2)),
        _mk(0, F(1, 2)),
        _mk(-1, F(1, 2)),
    ]
    ms = [
        {
            'no': i + 1,
            'page': 1,
            'sys': 1,
            'ts': (4, 4),
            'key': 0,
            'events': [dict(e) for e in evs],
            'marks': [],
            'left': 'normal',
            'right': 'final' if i == 3 else 'normal',
        }
        for i in range(4)
    ]
    out_pdf = tmp_path / 'acc_clearance.pdf'
    render(ms, {'title': '升降間距', 'instrument': '主奏'}, str(out_pdf))
    doc = pymupdf.open(str(out_pdf))
    words = doc[0].get_text('words')
    # 找出第 1 小節中「1」與緊接的「#」x 邊界
    ones = [w for w in words if w[4] == '1']
    sharps = [w for w in words if w[4] == '#']
    assert ones and sharps
    prev_one = min(ones, key=lambda w: w[0])
    first_sharp = min(sharps, key=lambda w: w[0])
    assert first_sharp[0] - prev_one[2] >= 3.0


def test_volta_bracket_is_marked_once():
    """一條跳房括弧只記在開始的小節；跨行時不多算，讀不到編號時依括弧補號"""
    def measure(volta=None, continued=False, line=0, right='bar'):
        m = {'part': 'p', 'page': 1, 'sys': line, 'right': right}
        if volta:
            m.update(volta=volta, volta_continued=continued)
        return m

    measures = [
        measure(), measure('?'), measure('?', True, right='repeat_end'),
        measure('?', line=1), measure('?', True, line=1),
        measure('?', line=2), measure(line=2),
    ]
    finish_parts(measures)
    assert [m.get('volta') for m in measures] == [None, '1', None, '2', None, None, None]
