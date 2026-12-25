"""將 parse() 解析結果轉換為 jianpu-project (.json) 專案檔。"""

from __future__ import annotations

import json
import re
from fractions import Fraction
from pathlib import Path
from typing import Any

from staff2jianpu.parse import parse, split_parts
from staff2jianpu.theory import key_alter

_LETTERS = 'CDEFGAB'
_DUR_STR: dict[Fraction, tuple[str, int]] = {
    Fraction(4): ('1', 0),
    Fraction(6): ('1', 1),
    Fraction(2): ('2', 0),
    Fraction(3): ('2', 1),
    Fraction(1): ('4', 0),
    Fraction(3, 2): ('4', 1),
    Fraction(1, 2): ('8', 0),
    Fraction(3, 4): ('8', 1),
    Fraction(1, 4): ('16', 0),
    Fraction(3, 8): ('16', 1),
    Fraction(1, 8): ('32', 0),
    Fraction(3, 16): ('32', 1),
    Fraction(1, 16): ('64', 0),
    Fraction(3, 32): ('64', 1),
}
_BAR_RIGHT_MAP = {
    'repeat_end': 'repeatEnd',
    'double': 'double',
    'thickthin': 'double',
    'thinthick': 'double',
    'bar': 'normal',
    'end': 'normal',
}
_TEMPO_RE = re.compile(r'♩\s*=\s*(\d+)')
_SECTION_RE = re.compile(r'^(?:[（(][一二三四五六七八九十百]+[）)]|[一二三四五六七八九十]+[\s　]+)')
_VOLTA_TXT_RE = re.compile(r'^\d+\.$')


def _duration_fields(ev: dict[str, Any]) -> tuple[str, int]:
    """將 Fraction 拍長換算成 (duration 字串, 附點數)。"""
    dur: Fraction = ev['dur']
    if ev.get('tuplet'):
        dur = dur * Fraction(3, 2)
    if dur in _DUR_STR:
        return _DUR_STR[dur]
    base = dur * Fraction(2, 3) if ev.get('dotted') else dur
    if base in _DUR_STR:
        return _DUR_STR[base][0], 1 if ev.get('dotted') else 0
    return '4', 0


def _make_event(
    ev_type: str,
    duration: str,
    dots: int = 0,
    pitches: list[dict[str, Any]] | None = None,
    tuplet: dict[str, Any] | None = None,
    articulations: list[str] | None = None,
    ornaments: list[str] | None = None,
    tremolo: int = 0,
    lyrics: list[dict[str, Any]] | None = None,
    slur_start: list[str] | None = None,
    slur_end: list[str] | None = None,
    grace: bool = False,
) -> dict[str, Any]:
    return {
        'type': ev_type,
        'pitches': pitches or [],
        'duration': duration,
        'dots': dots,
        'tuplet': tuplet,
        'tieStart': False,
        'slurStart': slur_start or [],
        'slurEnd': slur_end or [],
        'articulations': articulations or [],
        'ornaments': ornaments or [],
        'tremolo': tremolo,
        'techniques': [],
        'lyrics': lyrics or [],
        'grace': grace,
    }


def _parse_tempo(marks: list[tuple[Any, ...]]) -> dict[str, Any] | None:
    for mk in marks:
        if mk[0] == 'text':
            m = _TEMPO_RE.search(str(mk[2]))
            if m:
                return {'beat': 'quarter', 'bpm': int(m.group(1))}
    return None


def _parse_section(marks: list[tuple[Any, ...]]) -> str | None:
    for mk in marks:
        if mk[0] == 'text':
            txt = str(mk[2]).strip()
            if _SECTION_RE.match(txt):
                return txt
    return None


def _nearest_event_index(events: list[dict[str, Any]], x: float) -> int:
    if not events:
        return 0
    return min(range(len(events)), key=lambda i: abs(float(events[i].get('x', 0.0)) - x))


def _assign_part_slurs(pm_list: list[dict[str, Any]]) -> tuple[dict[int, list[str]], dict[int, list[str]]]:
    """將解析結果中的 arcs 與跨行 start_open 轉成成對的 slurStart/slurEnd ID（鍵為事件物件 id()）。"""
    ordered_notes = [e for m in pm_list for e in m['events'] if e['kind'] == 'note']
    ev_by_arcid: dict[int, dict[str, Any]] = {
        e['arcid']: e for e in ordered_notes if 'arcid' in e
    }
    starts_by_ev_id: dict[int, list[str]] = {}
    ends_by_ev_id: dict[int, list[str]] = {}
    counter = 0

    for idx, ev in enumerate(ordered_notes):
        for kind, target_arcid in ev.get('arcs', []):
            target_ev: dict[str, Any] | None = None
            if kind == 'start' and target_arcid in ev_by_arcid:
                target_ev = ev_by_arcid[target_arcid]
            elif kind == 'start_open' and idx + 1 < len(ordered_notes):
                target_ev = ordered_notes[idx + 1]
            if target_ev is None:
                continue
            counter += 1
            sid = f's{counter}'
            starts_by_ev_id.setdefault(id(ev), []).append(sid)
            ends_by_ev_id.setdefault(id(target_ev), []).append(sid)
    return starts_by_ev_id, ends_by_ev_id


def _convert_measure_events(
    m: dict[str, Any],
    slur_starts: dict[int, list[str]],
    slur_ends: dict[int, list[str]],
) -> list[dict[str, Any]]:
    kalt = key_alter(m['key'])
    acc_state: dict[int, int] = {}
    out: list[dict[str, Any]] = []
    for e in m['events']:
        dur_str, dots = _duration_fields(e)
        tid = str(e.get('tuplet_id') or '')
        tuplet = {'actual': 3, 'normal': 2, 'id': tid} if e.get('tuplet') else None
        arts = list(e.get('arts', []))
        if e['kind'] == 'rest':
            out.append(_make_event('rest', dur_str, dots=dots, tuplet=tuplet, articulations=arts))
            continue

        pitches: list[dict[str, Any]] = []
        ev_acc = e.get('acc') or {}
        for st in e['steps']:
            d = 30 + st
            if st in ev_acc:
                acc_state[d] = ev_acc[st]
            elif str(st) in ev_acc:
                acc_state[d] = ev_acc[str(st)]
            alter = acc_state.get(d, kalt[d % 7])
            pitches.append({'step': _LETTERS[d % 7], 'octave': d // 7, 'alter': alter})

        trem_raw = e.get('trem', 0)
        tremolo = (3 if trem_raw else 0) if isinstance(trem_raw, bool) else int(trem_raw or 0)
        out.append(
            _make_event(
                'chord' if len(pitches) > 1 else 'note',
                dur_str,
                dots=dots,
                pitches=pitches,
                tuplet=tuplet,
                articulations=arts,
                ornaments=list(e.get('ornaments', [])),
                tremolo=tremolo,
                lyrics=[dict(ly) for ly in e.get('lyrics', [])],
                slur_start=slur_starts.get(id(e), []),
                slur_end=slur_ends.get(id(e), []),
                grace=bool(e.get('grace')),
            )
        )
    return out


def _blank_rest_measure(no: int, ts: tuple[int, int]) -> dict[str, Any]:
    beat_dur = Fraction(ts[0] * 4, ts[1])
    dur_str, dots = _DUR_STR.get(beat_dur, ('1', 0))
    return {
        'no': no,
        'multiRest': None,
        'voices': [{'events': [_make_event('rest', dur_str, dots=dots)]}],
        'dynamics': [],
        'texts': [],
        'sysBreak': False,
    }


def _slug_part_id(name: str, idx: int) -> str:
    ascii_slug = re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')
    return ascii_slug or f'part-{idx + 1}'


def measures_to_project(
    measures: list[dict[str, Any]],
    meta: dict[str, Any],
    source_name: str = '',
) -> dict[str, Any]:
    """將 parse() 的小節與詮釋資料轉成 jianpu-project v1 結構。"""
    parts_raw = split_parts(measures)
    total_measures = max((pm[-1]['no'] + pm[-1].get('multirest', 1) - 1 for _, pm in parts_raw if pm), default=0)

    # 先收集每個小節號的代表資訊，並記錄多小節休止末尾對應的小節線
    skel_by_no: dict[int, dict[str, Any]] = {}
    end_bar_by_no: dict[int, str] = {}
    for _, pm in parts_raw:
        for m in pm:
            no = m['no']
            span = m.get('multirest') or 1
            cur = skel_by_no.get(no)
            if cur is None or ('multirest' in cur and 'multirest' not in m):
                skel_by_no[no] = m
            end_no = no + span - 1
            if end_no not in end_bar_by_no or span == 1:
                end_bar_by_no[end_no] = m.get('right', 'bar')

    global_measures: list[dict[str, Any]] = []
    cur_time = [4, 4]
    cur_key = 0
    for no in range(1, total_measures + 1):
        src = skel_by_no.get(no)
        if src is not None:
            cur_time = [src['ts'][0], src['ts'][1]]
            cur_key = src['key']
            tempo = _parse_tempo(src['marks'])
            section = _parse_section(src['marks'])
            bar_left = 'repeatStart' if src.get('left') == 'repeat_start' else 'normal'
            volta = src.get('volta')
        else:
            tempo = None
            section = None
            bar_left = 'normal'
            volta = None

        raw_right = end_bar_by_no.get(no, 'bar')
        bar_right = 'final' if raw_right == 'thinthick' and no == total_measures else _BAR_RIGHT_MAP.get(raw_right, 'normal')

        global_measures.append(
            {
                'no': no,
                'time': list(cur_time),
                'key': cur_key,
                'tempo': tempo,
                'barLeft': bar_left,
                'barRight': bar_right,
                'volta': volta,
                'section': section,
            }
        )

    parts_out: list[dict[str, Any]] = []
    for idx, (name, pm) in enumerate(parts_raw):
        slur_starts, slur_ends = _assign_part_slurs(pm)
        part_measures: list[dict[str, Any]] = []
        prev_sys: tuple[int, float] | None = None
        for m in pm:
            no = m['no']
            m_rest = m.get('multirest')
            cur_sys = (m['page'], m['sys'])
            sys_break = prev_sys is not None and cur_sys != prev_sys
            prev_sys = cur_sys

            dyns = [
                {'at': _nearest_event_index(m['events'], float(mk[1])), 'text': mk[2]}
                for mk in m['marks']
                if mk[0] == 'dyn'
            ]
            texts = []
            for mk in m['marks']:
                if mk[0] != 'text':
                    continue
                txt = str(mk[2]).strip()
                if not txt or _TEMPO_RE.search(txt) or _SECTION_RE.match(txt) or _VOLTA_TXT_RE.match(txt):
                    continue
                texts.append({'at': _nearest_event_index(m['events'], float(mk[1])), 'text': txt, 'class': 'expression'})

            events = (
                _convert_measure_events(m, slur_starts, slur_ends)
                if m_rest is None
                else _blank_rest_measure(no, m['ts'])['voices'][0]['events']
            )
            part_measures.append(
                {
                    'no': no,
                    'multiRest': m_rest,
                    'voices': [{'events': events}],
                    'dynamics': dyns,
                    'texts': texts,
                    'sysBreak': sys_break,
                }
            )
            if m_rest is not None and m_rest > 1:
                for extra_no in range(no + 1, no + m_rest):
                    part_measures.append(_blank_rest_measure(extra_no, m['ts']))

        part_out: dict[str, Any] = {
            'id': _slug_part_id(name, idx),
            'name': name,
            'octaveBase': 'C4',
            'octaveShift': 0,
            'jianpuKey': [{'from': 1, 'mode': 'follow'}],
            'measures': part_measures,
        }
        clef = next((m['clef'] for m in pm if m.get('clef')), None)
        if clef:
            part_out['clef'] = clef
        parts_out.append(part_out)

    # 同一樂器的兩行譜表組成大譜表，並以五線譜顯示
    index_by_name = {name: i for i, (name, _) in enumerate(parts_raw)}
    for seq, upper in enumerate(meta.get('grand_staves', []), start=1):
        top = index_by_name.get(meta['parts'][upper])
        if top is None or top + 1 >= len(parts_out):
            continue
        for part in parts_out[top : top + 2]:
            part['grandStaffId'] = f'grand-{seq}'
            part['notation'] = 'staff'

    return {
        'format': 'jianpu-project',
        'version': 1,
        'meta': {
            'title': meta.get('title') or '',
            'composer': meta.get('composer') or '',
            'source': source_name,
            'sourceApp': 'Encore',
        },
        'global': {'measures': global_measures},
        'parts': parts_out,
        'texts': [],
        'styles': {
            'noteSize': 12.5,
            'measureNoSize': 7.5,
            'titleSize': 22.0,
            'partNameSize': 11.0,
            'composerSize': 10.0,
            'infoSize': 10.0,
            'lyricSize': 9.5,
            'footerSize': 8.0,
        },
        'layout': {
            'paper': 'A4',
            'orientation': 'portrait',
            'lineBreakMode': 'source',
        },
    }


def pdf_to_project(pdf_path: str) -> dict[str, Any]:
    """解析 Encore PDF 並輸出 jianpu-project 字典。"""
    p = Path(pdf_path)
    ms, meta = parse(str(p))
    return measures_to_project(ms, meta, source_name=p.name)


def export_project_file(pdf_path: str, out_path: str) -> dict[str, Any]:
    """解析 Encore PDF 並將專案檔寫入磁碟 .json。"""
    proj = pdf_to_project(pdf_path)
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(proj, ensure_ascii=False, indent=2), encoding='utf-8')
    return proj
