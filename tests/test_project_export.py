import pytest

from staff2jianpu.parse import check, finish_parts, is_staff_symbol, parse, parse_staff
from staff2jianpu.project import export_project_file, measures_to_project, pdf_to_project
from tests.test_regression import BANGDI_PDF, ERHU_PDF, PIPA_PDF, STAR_PDF, STAR_XML, _musicxml_notes, _parsed_notes


def _project_measure_notes(m, global_m):
    """將專案檔的一個小節事件轉回 [(音名, 拍數)] 供與 MusicXML 對照驗證。"""
    from fractions import Fraction

    dur_map = {'1': Fraction(4), '2': Fraction(2), '4': Fraction(1), '8': Fraction(1, 2), '16': Fraction(1, 4), '32': Fraction(1, 8), '64': Fraction(1, 16)}
    out = []
    for ev in m['voices'][0]['events']:
        d = dur_map[ev['duration']]
        if ev.get('dots', 0):
            d *= Fraction(3, 2)
        if ev.get('tuplet'):
            d *= Fraction(2, 3)
        if ev['type'] == 'rest':
            out.append(('R', d))
            continue
        for p in ev['pitches']:
            alt = {1: '#', -1: 'b', 0: ''}[p['alter']]
            out.append((f"{p['step']}{alt}{p['octave']}", d))
    return out


@pytest.mark.skipif(not PIPA_PDF.exists(), reason='測試譜 12.繁花琵琶.pdf 不存在')
def test_pipa_pdf_to_project_schema_and_skeleton(tmp_path):
    proj = pdf_to_project(str(PIPA_PDF))

    assert proj['format'] == 'jianpu-project'
    assert proj['version'] == 1
    assert proj['meta']['title'] == '繁花'
    assert proj['meta']['sourceApp'] == 'Encore'

    g_ms = proj['global']['measures']
    assert len(g_ms) == 347
    assert g_ms[0]['no'] == 1
    assert g_ms[0]['time'] == [4, 4]
    assert g_ms[0]['key'] == 0
    assert g_ms[0]['tempo'] == {'beat': 'quarter', 'bpm': 132}
    assert g_ms[1]['tempo'] is None
    assert g_ms[326]['key'] == 0  # 第 327 小節還原為 1=C

    assert len(proj['parts']) == 1
    part = proj['parts'][0]
    assert part['name'] == '琵琶'
    assert part['octaveBase'] == 'C4'
    assert part['octaveShift'] == 0
    assert part['jianpuKey'] == [{'from': 1, 'mode': 'follow'}]
    assert len(part['measures']) == 347

    ev0 = part['measures'][0]['voices'][0]['events'][0]
    assert ev0['pitches'] == [{'step': 'E', 'octave': 5, 'alter': 0}]
    assert ev0['duration'] == '8'
    assert ev0['dots'] == 1
    assert ev0['techniques'] == []
    assert ev0['lyrics'] == []
    assert ev0['slurStart'] == []
    assert ev0['slurEnd'] == []

    # 逐小節驗證全曲 347 小節的調號、數小節休止與原譜音高一致
    raw_ms, _ = parse(str(PIPA_PDF))
    gm_by_no = {m['no']: m for m in g_ms}
    pm_by_no = {m['no']: m for m in part['measures']}
    for raw_m in raw_ms:
        no = raw_m['no']
        gm = gm_by_no[no]
        pm = pm_by_no[no]
        assert gm['key'] == raw_m['key']
        if 'multirest' in raw_m:
            assert pm['multiRest'] == raw_m['multirest']
        else:
            assert _project_measure_notes(pm, gm) == _parsed_notes(raw_m), f'琵琶第 {no} 小節'

    out_json = tmp_path / 'pipa.jianpu.json'
    export_project_file(str(PIPA_PDF), str(out_json))
    assert out_json.exists() and out_json.stat().st_size > 0


@pytest.mark.skipif(not (STAR_PDF.exists() and STAR_XML.exists()), reason='測試譜 小星星 不存在')
def test_star_pdf_to_project_preserves_canonical_pitches():
    from collections import Counter

    proj = pdf_to_project(str(STAR_PDF))
    assert len(proj['global']['measures']) == 26
    assert proj['global']['measures'][14]['key'] == 2  # 第 15 小節轉 D 大調
    assert [p['name'] for p in proj['parts']] == ['人聲', '鋼琴（上）', '鋼琴（下）']
    assert [p['clef'] for p in proj['parts']] == ['treble', 'treble', 'bass']
    # 鋼琴的兩行譜表自動組成大譜表
    assert [p.get('grandStaffId') for p in proj['parts']] == [None, 'grand-1', 'grand-1']
    assert [p.get('notation') for p in proj['parts']] == [None, 'staff', 'staff']

    ref = _musicxml_notes(STAR_XML)
    mapping = {'人聲': ('人聲', '1'), '鋼琴（上）': ('鋼琴', '1'), '鋼琴（下）': ('鋼琴', '2')}
    for part in proj['parts']:
        exp = ref[mapping[part['name']]]
        for gm, pm in zip(proj['global']['measures'], part['measures'], strict=True):
            assert Counter(_project_measure_notes(pm, gm)) == Counter(exp[gm['no']]), f"{part['name']} 第 {gm['no']} 小節"

    # 驗證《小星星》人聲第 1–4 系統中英文歌詞正確擷取並對齊音符
    vocal = proj['parts'][0]
    vocal_lyrics = ''.join(
        ly['text']
        for pm in vocal['measures'][:14]
        for ev in pm['voices'][0]['events']
        for ly in ev['lyrics']
        if ly['verse'] == 1
    )
    assert vocal_lyrics == '一閃一閃亮晶晶滿天都是小星星掛在天上放光明好像許多小眼睛一閃一閃亮晶晶滿天都是小星星abcdefghijkm'
    # 鋼琴分部的 legato / rit 不應被誤認為歌詞
    for piano_part in proj['parts'][1:]:
        assert all(not ev['lyrics'] for pm in piano_part['measures'] for ev in pm['voices'][0]['events'])


@pytest.mark.skipif(not BANGDI_PDF.exists(), reason='測試譜 01.繁花梆笛.pdf 不存在')
def test_bangdi_pdf_to_project_full_marks_slurs_and_sections():
    from collections import Counter

    proj = pdf_to_project(str(BANGDI_PDF))
    g_ms = proj['global']['measures']
    assert len(g_ms) == 347

    sections = {gm['no']: gm['section'] for gm in g_ms if gm['section']}
    assert sections[6] == '(一) 桃花開'
    assert sections[327] == '(六) 茉莉花'
    assert g_ms[125]['volta'] == '1' and g_ms[126]['volta'] == '2'

    part = proj['parts'][0]
    arts = Counter(
        a
        for pm in part['measures']
        for ev in pm['voices'][0]['events']
        for a in ev['articulations']
    )
    assert arts == {'staccato': 143, 'accent': 46, 'tenuto': 74, 'fermata': 1}

    slur_starts = [sid for pm in part['measures'] for ev in pm['voices'][0]['events'] for sid in ev['slurStart']]
    slur_ends = [sid for pm in part['measures'] for ev in pm['voices'][0]['events'] for sid in ev['slurEnd']]
    assert len(slur_starts) > 80
    assert set(slur_starts) == set(slur_ends)

    tuplet_ids = [
        ev['tuplet']['id']
        for pm in part['measures']
        for ev in pm['voices'][0]['events']
        if ev['tuplet']
    ]
    assert len(tuplet_ids) == 15
    assert len(set(tuplet_ids)) == 5

    # 跳房文字 '1.'/'2.' 不應重複出現在表情 texts，而 '漸慢' 應保留
    m52_texts = [t['text'] for t in part['measures'][51]['texts']]
    m126_texts = [t['text'] for t in part['measures'][125]['texts']]
    assert m52_texts == ['漸慢']
    assert m126_texts == []

    # 兩位數數小節休止應完整保留
    multirests = [pm['multiRest'] for pm in part['measures'] if pm['multiRest'] is not None]
    assert {15, 31, 14, 20} <= set(multirests)
    assert len(multirests) == 16


@pytest.mark.skipif(not (BANGDI_PDF.exists() and STAR_PDF.exists()), reason='測試譜不存在')
def test_bangdi_and_star_pdf_extract_trill_ornaments():
    bangdi = pdf_to_project(str(BANGDI_PDF))
    m343 = bangdi['parts'][0]['measures'][342]
    assert m343['voices'][0]['events'][0].get('ornaments') == ['trill']

    star = pdf_to_project(str(STAR_PDF))
    piano_low = star['parts'][2]['measures']
    assert piano_low[0]['voices'][0]['events'][0].get('ornaments') == ['trill']
    assert piano_low[4]['voices'][0]['events'][0].get('ornaments') == ['trill']


@pytest.mark.skipif(not ERHU_PDF.exists(), reason='測試譜 17.繁花二胡.pdf 不存在')
def test_erhu_pdf_recognizes_16th_flag_and_16th_rest():
    erhu = pdf_to_project(str(ERHU_PDF))
    m189 = erhu['parts'][0]['measures'][188]['voices'][0]['events']
    assert m189[0]['type'] == 'rest' and m189[0]['duration'] == '8'
    assert m189[1]['type'] == 'chord' and m189[1]['duration'] == '16'
    assert m189[2]['type'] == 'rest' and m189[2]['duration'] == '16'
    ms, _ = parse(str(ERHU_PDF))
    assert check(ms) == []


def test_parse_staff_grace_trill_tremolo_and_check_ignores_grace():
    # 驗證 parse() 的 A/T 分流保留 14pt 倚音，同時把 0xdf/0xcd 大括號與 0x71 節拍記號留給 T
    assert is_staff_symbol({'font': 'Anastasia', 'size': 14.0, 'c': 0x153}) is True
    assert is_staff_symbol({'font': 'Anastasia', 'size': 14.0, 'c': 0xdf}) is False
    assert is_staff_symbol({'font': 'Anastasia', 'size': 11.2, 'c': 0x71}) is False

    # 構造包含小字倚音 (size=14)、顫音 (0x178)、震音 (0x85..0x88) 與十六分休止 (0x2248) 的系統圖元
    st = {'B': 100.0, 'clef_off': 0, 'x0': 40.0}
    A = [
        {'c': 0x3d, 'ch': '=', 'x': 40.0, 'y': 100.0, 'font': 'Anastasia', 'size': 20.0, 'bbox': (40.0, 90.0, 260.0, 100.0)},
        {'c': 0x3d, 'ch': '=', 'x': 260.0, 'y': 100.0, 'font': 'Anastasia', 'size': 20.0, 'bbox': (240.0, 90.0, 260.0, 100.0)},
        # 倚音 (size=14 < 16.5) 與標準 4 拍音符
        {'c': 0x153, 'ch': 'œ', 'x': 60.0, 'y': 95.0, 'font': 'Anastasia', 'size': 14.0, 'bbox': (60.0, 92.5, 64.0, 97.5)},
        {'c': 0x153, 'ch': 'œ', 'x': 75.0, 'y': 95.0, 'font': 'Anastasia', 'size': 20.0, 'bbox': (75.0, 92.5, 81.0, 97.5)},
        {'c': 0x178, 'ch': 'Ÿ', 'x': 75.0, 'y': 75.0, 'font': 'Anastasia', 'size': 20.0, 'bbox': (74.0, 70.0, 82.0, 80.0)},
        {'c': 0x153, 'ch': 'œ', 'x': 110.0, 'y': 92.5, 'font': 'Anastasia', 'size': 20.0, 'bbox': (110.0, 90.0, 116.0, 95.0)},
        {'c': 0x86, 'ch': '\x86', 'x': 111.0, 'y': 102.0, 'font': 'Anastasia', 'size': 20.0, 'bbox': (110.0, 99.0, 116.0, 105.0)},
        {'c': 0x2d9, 'ch': '˙', 'x': 150.0, 'y': 90.0, 'font': 'Anastasia', 'size': 20.0, 'bbox': (150.0, 87.5, 156.0, 92.5)},
        {'c': 0x88, 'ch': '\x88', 'x': 151.0, 'y': 102.0, 'font': 'Anastasia', 'size': 20.0, 'bbox': (150.0, 99.0, 156.0, 105.0)},
    ]
    ms: list[dict] = []
    parse_staff(st, [st], A, [], [], [], 0, 0, '測試', {}, {}, ms)
    finish_parts(ms)
    assert len(ms) == 1
    assert check(ms) == []
    assert ms[0]['events'][0].get('grace') is True
    assert ms[0]['events'][1].get('ornaments') == ['trill']
    assert ms[0]['events'][2].get('trem') == 2
    assert ms[0]['events'][3].get('trem') == 4

    proj = measures_to_project(ms, {'title': '測試', 'composer': ''}, 'test.pdf')
    evs = proj['parts'][0]['measures'][0]['voices'][0]['events']
    assert evs[0]['grace'] is True
    assert evs[1]['ornaments'] == ['trill']
    assert evs[2]['tremolo'] == 2
    assert evs[3]['tremolo'] == 4
