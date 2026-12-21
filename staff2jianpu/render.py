# 將解析出的小節資料排成簡譜 PDF
import math
from fractions import Fraction as F

import pymupdf

from staff2jianpu.theory import FLAT_ORDER, KEY_TONIC, SHARP_ORDER, key_alter  # noqa: F401


def jianpu(step, key, measure_acc, local):
    """step：以 E4 為 0 的譜表位置；回傳 (級數, 八度, 臨時記號字串)"""
    D = 30 + step
    letter = D % 7
    kalt = key_alter(key)
    if local is not None:
        measure_acc[D] = local
    actual = measure_acc.get(D, kalt[letter])
    tl, _ = KEY_TONIC[key]
    tonicD = 4 * 7 + tl
    deg = (letter - tl) % 7 + 1
    octv = math.floor((D - tonicD) / 7)
    diff = actual - kalt[letter]
    acc = {1: '#', -1: 'b', 0: ''}.get(diff, '')
    if diff == 0 and local == 0 and kalt[letter] == 0:
        acc = ''
    return deg, octv, acc


# ---------- 排版參數 ----------
PW, PH = 595, 842
ML, MR = 42, 42
FS = 12.5          # 數字字級
DIG_W = FS * 0.55
ACC_FS = 10.0      # 臨時升降記號字級
ACC_GAP = 3.8      # 升降記號右緣距主音左緣
ACC_W = ACC_FS * 0.50
UL_GAP = 2.6       # 減時線間距
FONT = 'hebo'


def new_page(doc):
    pg = doc.new_page(width=PW, height=PH)
    pg.insert_font(fontname='cjk', fontbuffer=pymupdf.Font('china-t').buffer)
    n = len(doc)
    pg.insert_text((PW / 2 - 4, 30), str(n), fontsize=9, fontname='helv')
    return pg


def put_cjk(pg, x, y, s, fs, center=False):
    w = len(s) * fs
    if center:
        x -= w / 2
    pg.insert_text((x, y), s, fontsize=fs, fontname='cjk')



def underline_count(e):
    d = e['dur']
    if e.get('tuplet'):
        d = d * F(3, 2)
    if e.get('dotted'):
        d = d * F(2, 3)
    n = 0
    while d < 1 and n < 6:
        d *= 2
        n += 1
    return n

def _resolve_event_digits(e, key, measure_acc):
    """回傳事件各音的簡譜數字 tuple 列表 [(deg, oct, acc), ...]。"""
    if e['kind'] == 'rest':
        return [('0', 0, '')]
    digs = []
    for st in e['steps']:
        loc = e['acc'].get(st) if e['acc'] else None
        if loc is None and e['acc']:
            loc = e['acc'].get(str(st))
        digs.append(jianpu(st, key, measure_acc, loc))
    return digs


# 計算各小節的權重
def ev_tokens(m):
    toks = []
    if 'multirest' in m:
        return [('multi', 70.0)]
    measure_acc = {}
    for e in m['events']:
        if e['kind'] == 'rest' and (e.get('whole') or e['dur'] >= 2):
            nq = int(e['dur'])
            for k in range(nq):
                toks.append(('rest0', 16.0, e, k))
            continue
        has_acc = any(acc for _, _, acc in _resolve_event_digits(e, m['key'], measure_acc))
        d = e['dur']
        if d >= 1 and not e.get('tuplet'):
            base_q = d * F(2, 3) if e.get('dotted') else d
            base_w = 16.0 if not e.get('dotted') else 20.0
        else:
            nlv = underline_count(e)
            base_w = {1: 11.5, 2: 9.8, 3: 8.6}.get(nlv, 8.0)
            if e.get('dotted'):
                base_w += 4.0

        # 僅在相鄰音距不足容納 ACC_W 時補齊短缺寬度，寬音符不額外撐寬
        acc_pad = 0.0
        if has_acc:
            prev_tok = toks[-1] if toks else None
            prev_e = prev_tok[2] if prev_tok and len(prev_tok) > 2 else None
            prev_dotted = bool(prev_e and prev_e.get('dotted') and prev_e['dur'] < 2)
            left_ext = DIG_W / 2 + ACC_GAP + ACC_W
            prev_right = (DIG_W / 2 + (3.6 if prev_dotted else 0.0)) if prev_tok else 0.0
            needed_dist = (prev_right + 1.0 + left_ext) if prev_tok else (0.8 + left_ext)
            natural_dist = (prev_tok[1] / 2 if prev_tok else 0.0) + base_w / 2
            acc_pad = max(0.0, needed_dist * 1.15 - natural_dist)

        if d >= 1 and not e.get('tuplet'):
            toks.append(('main', base_w + acc_pad, e, acc_pad, has_acc))
            for _k in range(int(base_q) - 1):
                toks.append(('dash', 15.0, e))
            if e.get('dotted') and base_q >= 2:
                # 附點二分音符 = 再一個延長線
                toks.append(('dash', 15.0, e))
        else:
            toks.append(('main', base_w + acc_pad, e, acc_pad, has_acc))
    return toks



def split_lines(lines, usable):
    out = []
    for line in lines:
        ws = [sum(t[1] for t in ev_tokens(m)) + 8 + 14 for m in line]
        if sum(ws) <= usable:
            out.append(line)
            continue
        k = math.ceil(sum(ws) / usable)
        n = len(line)
        per = math.ceil(n / k)
        for i in range(0, n, per):
            out.append(line[i:i + per])
    return out


def render(ms, meta, out_path):
    """ms、meta 來自 parse.parse()；輸出簡譜 PDF，回傳頁數"""
    # ---------- 前處理 ----------
    for m in ms:
        texts = [mk for mk in m['marks'] if mk[0] == 'text']
        keep = []
        buf = ''
        for t in texts:
            s = t[2]
            if s in ('1.', '2.', '') or s == meta.get('composer'):
                continue
            if len(s) == 1:
                buf += s
                continue
            keep.append(s)
        if buf:
            keep.append(buf.replace(')', ') ').replace('  ', ' '))
        m['texts'] = keep
        m['dyns'] = [mk[2] for mk in m['marks'] if mk[0] == 'dyn']

    # 依原譜的系統（行）分組
    lines = []
    for m in ms:
        k = (m['page'], m['sys'])
        if not lines or lines[-1][0] != k:
            lines.append((k, []))
        lines[-1][1].append(m)
    lines = [l[1] for l in lines]

    doc = pymupdf.open()
    page = new_page(doc)
    y = 50
    # 標題
    put_cjk(page, PW / 2, y + 12, meta.get('title') or '（未命名）', 22, center=True)
    y += 34
    sub = f"（{meta['instrument']} 簡譜）" if meta.get('instrument') else '（簡譜）'
    put_cjk(page, PW / 2, y, sub, 11, center=True)
    if meta.get('composer'):
        put_cjk(page, PW - MR - len(meta['composer']) * 10, y + 14, meta['composer'], 10)
    y += 28

    pending_arcs = {}   # 尚未畫完的連結/圓滑線：目標事件 id -> (x, y)
    cur_key = None
    cur_ts = None


    lines = split_lines(lines, PW - MR - (ML + 18))

    for li, line in enumerate(lines):
        maxchord = max([len(e['steps']) for m in line for e in m['events'] if e['kind'] == 'note'] + [1])
        line_h = 70 + (maxchord - 1) * FS * 1.05
        if any(m['dyns'] for m in line):
            line_h += 8
        if y + line_h > PH - 30:
            page = new_page(doc)
            y = 50
        # y 為此行上緣；數字基線
        top_space = 26 + (maxchord - 1) * FS * 1.05
        base = y + top_space + FS
        x_start = ML + 18
        usable = PW - MR - x_start
        # 行首小節號
        page.insert_text((ML - 6, base - FS - 10), str(line[0]['no']), fontsize=7.5, fontname='helv', color=(0.35, 0.35, 0.35))

        mtoks = [ev_tokens(m) for m in line]
        extras = []
        for m in line:
            ex = 8.0
            if cur_ts is None or m['ts'] != cur_ts or (cur_key is None or m['key'] != cur_key):
                pass
            extras.append(ex)
        weights = [sum(t[1] for t in tk) + extras[i] for i, tk in enumerate(mtoks)]
        # 預留拍號/調號變更空間
        pre = []
        ts_k = cur_ts
        for m in line:
            p_ = 0
            if m['ts'] != ts_k and ts_k is not None:
                p_ += 14
                ts_k = m['ts']
            pre.append(p_)
        total_w = sum(weights)
        avail = usable - sum(pre)
        unit = avail / total_w

        x = x_start
        # 行首左邊線
        page.draw_line((x - 4, base - FS - 2), (x - 4, base + 8), width=0.6)
        for mi, m in enumerate(line):
            mx0 = x
            # 調號（1=X）與拍號
            hdr = []
            if m['key'] != cur_key:
                hdr.append('1=' + KEY_TONIC[m['key']][1])
                cur_key = m['key']
            tsnew = m['ts'] != cur_ts
            if tsnew:
                cur_ts = m['ts']
            if hdr or (tsnew and li == 0 and mi == 0):
                s = '  '.join(hdr)
                if li == 0 and mi == 0:
                    s = f"{s}   {m['ts'][0]}/{m['ts'][1]}"
                tx = mx0
                page.insert_text((tx, base - FS - 22 - (maxchord - 1) * FS * 1.05), s.replace('b', '♭') if False else s, fontsize=10, fontname='hebo')
            if tsnew and not (li == 0 and mi == 0):
                page.insert_text((x + 1, base - 5), str(m['ts'][0]), fontsize=8, fontname='hebo')
                page.draw_line((x, base - 3.5), (x + 7, base - 3.5), width=0.5)
                page.insert_text((x + 1, base + 4), str(m['ts'][1]), fontsize=8, fontname='hebo')
                x += 14
            # 文字標記（速度、段落、漸慢）
            tline = base - FS - 22 - (maxchord - 1) * FS * 1.05
            tx = mx0 + (40 if hdr else 0)
            for t in m['texts']:
                if t.startswith('♩'):
                    page.insert_text((tx, tline), '♩', fontsize=10, fontname='cjk')
                    page.insert_text((tx + 10, tline), t[1:], fontsize=9, fontname='helv')
                    tx += 50
                else:
                    put_cjk(page, tx, tline, t, 9.5)
                    tx += len(t) * 9.5 + 8
            # 反覆跳房
            if m.get('volta'):
                vy = base - FS - 14 - (maxchord - 1) * FS * 1.05
                page.draw_line((mx0 + 1, vy), (mx0 + weights[mi] * unit - 3, vy), width=0.6)
                page.draw_line((mx0 + 1, vy), (mx0 + 1, vy + 6), width=0.6)
                page.insert_text((mx0 + 4, vy + 8), m['volta'], fontsize=8, fontname='helv')
            x += unit * 4.0
            measure_acc = {}
            onset = F(0)
            placed = []   # (事件, x 中心, 底線 y)
            if 'multirest' in m:
                w = unit * 62
                page.draw_rect(pymupdf.Rect(x + 4, base - 6, x + w - 4, base - 2), color=None, fill=(0, 0, 0))
                page.insert_text((x + w / 2 - 3, base - 10), str(m['multirest']), fontsize=10, fontname='hebo')
                x += w
            tok_list = mtoks[mi]
            raw_meas_w = (weights[mi] - 8.0) * unit
            body_w_sum = sum(
                max(1.0, tok[1] - (tok[3] if tok[0] == 'main' else 0.0))
                for tok in tok_list
                if tok[0] != 'multi'
            )
            acc_offsets = [0.0] * len(tok_list)
            for _it in range(3):
                used_px = sum(acc_offsets)
                b_unit = max(0.0, raw_meas_w - used_px) / max(body_w_sum, 1.0)
                cur_x = x
                changed = False
                for ti, tok in enumerate(tok_list):
                    if tok[0] == 'multi':
                        continue
                    body_wt = tok[1] - (tok[3] if tok[0] == 'main' else 0.0)
                    l_pad = acc_offsets[ti]
                    b_px = body_wt * b_unit
                    cx_sim = cur_x + l_pad + b_px / 2
                    if tok[0] == 'main' and tok[4]:
                        left_ext = DIG_W / 2 + ACC_GAP + ACC_W
                        if ti == 0:
                            min_cx = x + 1.2 + left_ext
                        else:
                            prev_e = tok_list[ti - 1][2] if len(tok_list[ti - 1]) > 2 else None
                            prev_dotted = bool(prev_e and prev_e.get('dotted') and prev_e['dur'] < 2)
                            prev_right = DIG_W / 2 + (3.6 if prev_dotted else 0.0)
                            prev_body_wt = tok_list[ti - 1][1] - (tok_list[ti - 1][3] if tok_list[ti - 1][0] == 'main' else 0.0)
                            prev_cx = cur_x - (prev_body_wt * b_unit) / 2
                            min_cx = prev_cx + prev_right + 1.0 + left_ext
                        if cx_sim < min_cx:
                            acc_offsets[ti] += min_cx - cx_sim
                            changed = True
                    cur_x += l_pad + b_px
                if not changed:
                    break
            total_acc_px = sum(acc_offsets)
            acc_scale_down = (
                (raw_meas_w * 0.90) / total_acc_px
                if total_acc_px > raw_meas_w * 0.90 > 0
                else 1.0
            )
            body_unit = (
                (raw_meas_w - total_acc_px * acc_scale_down) / max(body_w_sum, 1.0)
                if total_acc_px > 0
                else unit
            )

            for ti, tok in enumerate(tok_list):
                if tok[0] == 'multi':
                    continue
                kind = tok[0]
                left_pad = acc_offsets[ti] * acc_scale_down
                body_wt = tok[1] - (tok[3] if kind == 'main' else 0.0)
                body_px = body_wt * body_unit if total_acc_px > 0 else tok[1] * unit
                w = left_pad + body_px
                e = tok[2]
                cx = x + left_pad + body_px / 2
                if kind == 'rest0':
                    page.insert_text((cx - DIG_W / 2, base), '0', fontsize=FS, fontname=FONT)
                elif kind == 'dash':
                    page.draw_line((cx - 3.5, base - FS * 0.35), (cx + 3.5, base - FS * 0.35), width=1.1)
                else:
                    nl = underline_count(e)
                    digs = _resolve_event_digits(e, m['key'], measure_acc)
                    # 由下而上疊放
                    ytop = base
                    low_room = 0
                    for k, (d, o, acc) in enumerate(digs):
                        yy = base - k * FS * 1.05 - (2.6 if (k > 0 and digs[k - 1][1] > 0) else 0) - (2.6 if (k > 0 and o < 0) else 0)
                        page.insert_text((cx - DIG_W / 2, yy), str(d), fontsize=FS, fontname=FONT)
                        if acc:
                            page.insert_text((cx - DIG_W / 2 - ACC_GAP, yy - FS * 0.24), acc, fontsize=ACC_FS, fontname='tibo' if acc == 'b' else 'hebo')
                        # 高音點
                        for j in range(max(o, 0)):
                            page.draw_circle((cx, yy - FS * 0.82 - 1.2 - j * 2.8), 0.95, color=None, fill=(0, 0, 0))
                        if o < 0:
                            if k == 0:
                                low_room = -o
                            else:
                                for j in range(-o):
                                    page.draw_circle((cx, yy + 2.0 + j * 2.8), 0.95, color=None, fill=(0, 0, 0))
                        ytop = yy - FS * 0.82 - (max(o, 0) * 2.8)
                    # 附點
                    if e.get('dotted') and e['dur'] < 2:
                        page.draw_circle((cx + DIG_W / 2 + 2.6, base - FS * 0.32), 1.05, color=None, fill=(0, 0, 0))
                    # 輪指（震音）記號：數字上方三短斜線
                    if e.get('trem'):
                        for j in range(3):
                            yy0 = ytop - 4.0 - j * 2.4
                            page.draw_line((cx - 3.0, yy0), (cx + 3.0, yy0 - 2.0), width=0.8)
                        ytop -= 11
                    arts = e.get('arts', [])
                    if 'accent' in arts:
                        page.insert_text((cx - 2.6, ytop - 2), '>', fontsize=8, fontname='helv')
                        ytop -= 7
                    if 'tenuto' in arts:
                        page.draw_line((cx - 3, ytop - 2.5), (cx + 3, ytop - 2.5), width=0.8)
                        ytop -= 4
                    if 'staccato' in arts:
                        page.draw_polyline([(cx - 1.6, ytop - 5), (cx + 1.6, ytop - 5), (cx, ytop - 1.5), (cx - 1.6, ytop - 5)], color=None, fill=(0, 0, 0))
                        ytop -= 6
                    if 'fermata' in arts:
                        page.draw_bezier((cx - 5, ytop - 3), (cx - 4, ytop - 9), (cx + 4, ytop - 9), (cx + 5, ytop - 3), width=0.7)
                        page.draw_circle((cx, ytop - 4), 0.8, color=None, fill=(0, 0, 0))
                        ytop -= 10
                    placed.append(dict(e=e, cx=cx, nl=nl, onset=onset, ytop=ytop, low=low_room))
                    # 連結線/圓滑線
                    if 'arcid' in e and id(e) in pending_arcs:
                        sx, sy = pending_arcs.pop(id(e))
                        ay = min(sy, ytop) - 1
                        if sx is None:
                            sx = x_start - 6
                        page.draw_bezier((sx, ay), (sx + (cx - sx) * 0.25, ay - 6), (sx + (cx - sx) * 0.75, ay - 6), (cx, ay), width=0.7)
                    for a in e.get('arcs', []):
                        if a[0] == 'start':
                            pending_arcs[a[1]] = (cx, ytop)
                        else:
                            pending_arcs[('open', id(e))] = (cx, ytop)
                if kind != 'dash' and kind != 'rest0':
                    onset += e['dur']
                x += w
            # 三連音組別編號
            tcount = 0
            for pnt in placed:
                if pnt['e'].get('tuplet'):
                    pnt['tg'] = tcount // 3
                    tcount += 1
            # 減時線（依拍分組相連）
            for i, pnt in enumerate(placed):
                nl = pnt['nl']
                for lv in range(nl):
                    yy = base + 2.4 + lv * UL_GAP
                    x0_ = pnt['cx'] - DIG_W / 2 - 0.6
                    x1_ = pnt['cx'] + DIG_W / 2 + 0.6
                    if i + 1 < len(placed):
                        q = placed[i + 1]
                        if pnt['e'].get('tuplet') or q['e'].get('tuplet'):
                            same_beat = pnt.get('tg') is not None and pnt.get('tg') == q.get('tg')
                        else:
                            same_beat = math.floor(pnt['onset']) == math.floor(q['onset'])
                        if same_beat and q['nl'] > lv:
                            x1_ = q['cx'] - DIG_W / 2 - 0.6
                    page.draw_line((x0_, yy), (x1_, yy), width=0.75)
                if pnt['low']:
                    for j in range(pnt['low']):
                        page.draw_circle((pnt['cx'], base + 2.4 + max(nl - 1, 0) * UL_GAP + (3.4 if nl else 1.6) + j * 2.8), 0.95, color=None, fill=(0, 0, 0))
            # 三連音標記
            tup = [p_ for p_ in placed if p_['e'].get('tuplet')]
            for k in range(0, len(tup), 3):
                grp = tup[k:k + 3]
                if grp:
                    cxm = (grp[0]['cx'] + grp[-1]['cx']) / 2
                    yt = min(g['ytop'] for g in grp) - 3
                    page.insert_text((cxm - 2.2, yt), '3', fontsize=7.5, fontname='tiit')
            # 力度
            dx = mx0 + 4
            for d_ in m['dyns']:
                page.insert_text((dx, base + 22), d_, fontsize=9.5, fontname='tibi')
                dx += 22
            x = mx0 + weights[mi] * unit + pre[mi]
            # 小節線
            bt, bb = base - FS - 2, base + 8
            r = m['right']
            if r == 'repeat_end':
                page.draw_line((x - 4, bt), (x - 4, bb), width=0.6)
                page.draw_line((x - 1, bt), (x - 1, bb), width=2.0)
                page.draw_circle((x - 7.5, base - FS * 0.6), 0.9, fill=(0, 0, 0), color=None)
                page.draw_circle((x - 7.5, base - FS * 0.1), 0.9, fill=(0, 0, 0), color=None)
            elif r in ('thinthick',) and mi == len(line) - 1 and li == len(lines) - 1:
                page.draw_line((x - 4, bt), (x - 4, bb), width=0.6)
                page.draw_line((x - 1, bt), (x - 1, bb), width=2.0)
            elif r in ('double', 'thickthin', 'thinthick'):
                page.draw_line((x - 3.5, bt), (x - 3.5, bb), width=0.6)
                page.draw_line((x - 1, bt), (x - 1, bb), width=0.6)
            else:
                page.draw_line((x - 1, bt), (x - 1, bb), width=0.6)
            if m['left'] == 'repeat_start':
                lx = mx0
                page.draw_line((lx - 2, bt), (lx - 2, bb), width=2.0)
                page.draw_line((lx + 1, bt), (lx + 1, bb), width=0.6)
                page.draw_circle((lx + 3.6, base - FS * 0.6), 0.9, fill=(0, 0, 0), color=None)
                page.draw_circle((lx + 3.6, base - FS * 0.1), 0.9, fill=(0, 0, 0), color=None)
        # 跨行的連結線：畫到行尾
        for k_, (sx, sy) in list(pending_arcs.items()):
            if sx is not None:
                ay = sy - 1
                ex = PW - MR + 2
                page.draw_bezier((sx, ay), (sx + (ex - sx) * 0.25, ay - 6), (sx + (ex - sx) * 0.75, ay - 6), (ex, ay), width=0.7)
                if isinstance(k_, tuple):
                    del pending_arcs[k_]
                else:
                    pending_arcs[k_] = (None, sy)
        y += line_h

    # 說明
    if y + 40 > PH - 30:
        page = new_page(doc)
        y = 50
    put_cjk(page, ML, y + 14, '說明：數字上方三短斜線＝原譜震音記號（琵琶輪指）；▼＝斷奏；＞＝重音；短橫＝保持音。', 8.5)
    put_cjk(page, ML, y + 27, '本簡譜依原五線譜逐音轉寫，各段以首調唱名（1=調性主音）標示，行首數字為小節號。', 8.5)
    doc.save(out_path, garbage=3, deflate=True)
    return len(doc)
