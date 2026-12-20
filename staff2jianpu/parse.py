# 解析 Encore 輸出的五線譜 PDF（Anastasia 音樂字型），產生結構化的小節資料
import sys
import unicodedata
from fractions import Fraction as F

import pymupdf


class UnsupportedScore(Exception):
    """不是本工具支援的樂譜 PDF"""

HEAD_DOWN, HEAD_UP, HEAD_HALF, HEAD_WHOLE = 0x153, 0x2c6, 0x2d9, 0x77
RESTS = {0x2030: F(1, 2), 0x152: F(1), 0xd3: F(2), 0x2211: None}
DYN = {0x66: 'f', 0x46: 'mf', 0x50: 'mp', 0x70: 'p', 0x220f: 'ppp', 0x3c0: 'pp', 0x192: 'ff'}
DIGITS = {0x30 + i: i for i in range(10)}


def glyphs(p):
    out = []
    for b in p.get_text('rawdict')['blocks']:
        for l in b.get('lines', []):
            for s in l['spans']:
                for ch in s['chars']:
                    if ch['c'] == ' ':
                        continue
                    out.append(dict(c=ord(ch['c']), ch=ch['c'], x=ch['origin'][0], y=ch['origin'][1],
                                    font=s['font'], size=s['size'], bbox=ch['bbox']))
    return out


def poly_beams(p):
    """回傳 (x0,x1,y_at(x)) 的填色多邊形（符槓）"""
    res = []
    for d in p.get_drawings():
        if d['type'] != 'f':
            continue
        r = d['rect']
        pts = []
        for it in d['items']:
            if it[0] == 'l':
                pts += [it[1], it[2]]
            elif it[0] == 're':
                rr = it[1]
                pts += [pymupdf.Point(rr.x0, rr.y0), pymupdf.Point(rr.x1, rr.y0), pymupdf.Point(rr.x0, rr.y1), pymupdf.Point(rr.x1, rr.y1)]
        if not pts:
            continue
        x0, x1 = r.x0, r.x1
        ly = [pt.y for pt in pts if abs(pt.x - x0) < 0.6]
        ry = [pt.y for pt in pts if abs(pt.x - x1) < 0.6]
        if not ly or not ry:
            continue
        yl, yr = sum(ly) / len(ly), sum(ry) / len(ry)
        res.append(dict(x0=x0, x1=x1, yl=yl, yr=yr, h=r.y1 - r.y0, w=x1 - x0, th=max(max(ly) - min(ly), max(ry) - min(ry))))
    return res


def strokes(p):
    res = []
    for d in p.get_drawings():
        if d['type'] != 's':
            continue
        res.append(dict(kind=''.join(i[0] for i in d['items']), rect=d['rect'], width=d.get('width') or 0))
    return res


def read_meta(doc):
    """從第一頁頂端抓曲名、作曲/編曲者、樂器名"""
    meta = dict(title='', composer='', instrument='')
    p = doc[0]
    lines = []
    for b in p.get_text('dict')['blocks']:
        for l in b.get('lines', []):
            spans = [s for s in l['spans'] if s['font'] != 'Anastasia' and s['text'].strip()]
            if not spans:
                continue
            txt = unicodedata.normalize('NFKC', ''.join(s['text'] for s in spans)).strip()
            lines.append(dict(t=txt, size=max(s['size'] for s in spans), bb=l['bbox']))
    top = [l for l in lines if l['bb'][1] < 110 and not l['t'].isdigit() and '=' not in l['t']]
    if top:
        meta['title'] = max(top, key=lambda l: l['size'])['t']
        for l in top:
            if l['t'] != meta['title'] and ('曲' in l['t'] or '編' in l['t'] or '詞' in l['t']):
                meta['composer'] = l['t']
    # 樂器名：譜表左側的文字（同一行可能夾雜音樂字型，故逐段落判斷）
    for b in p.get_text('dict')['blocks']:
        for l in b.get('lines', []):
            for s in l['spans']:
                t = unicodedata.normalize('NFKC', s['text']).strip()
                if s['font'] != 'Anastasia' and t and not t.isdigit() and s['bbox'][2] < 60 and not meta['instrument']:
                    meta['instrument'] = t
    return meta


def parse(pdf_path):
    """回傳 (小節清單, 曲目資訊)"""
    doc = pymupdf.open(pdf_path)
    meta = read_meta(doc)
    if not any(g['font'] == 'Anastasia' for p in doc for g in glyphs(p)[:400]):
        creator = (doc.metadata or {}).get('creator') or ''
        if not doc[0].get_text().strip() and doc[0].get_images():
            why = '這是掃描／圖片檔，沒有可讀取的音符資料'
        elif 'Finale' in creator:
            why = '這是 Finale 輸出的 PDF（目前只支援 Encore）'
        else:
            why = '不是 Encore 輸出的五線譜 PDF（可能是其他打譜軟體，或本身已是簡譜）'
        raise UnsupportedScore(why + '。')
    measures = []
    key = 0  # 正數=升記號數，負數=降記號數
    timesig = (4, 4)
    for pi, p in enumerate(doc):
        G = glyphs(p)
        A = [g for g in G if g['font'] == 'Anastasia' and g['size'] > 15]
        T = [g for g in G if g['font'] != 'Anastasia' or g['size'] <= 15]
        beams = poly_beams(p)
        S = strokes(p)
        # 譜表：高音譜號 0x26 的 y 為第五線（最下線）
        systems = sorted({round(g['y'], 1) for g in A if g['c'] == 0x26})
        if not systems and any(g['c'] in (0x3f, 0x42) for g in A):
            raise UnsupportedScore(f'第 {pi + 1} 頁找不到高音譜號：本工具目前只支援單行高音譜表。')
        for B in systems:
            def ins(y, lo=-48, hi=30, b=B):
                return b + lo < y < b + hi
            SG = [g for g in A if ins(g['y'])]
            # 小節線
            bars = []
            for g in SG:
                if g['c'] == 0x6c:
                    bars.append((g['x'], 'bar'))
                elif g['c'] == 0x201c and g['x'] > 100:
                    bars.append((g['x'], 'thickthin'))
                elif g['c'] == 0x201d:
                    bars.append((g['x'], 'thinthick'))
            dots7b = [g['x'] for g in SG if g['c'] == 0x7b]
            bars.sort()
            # 合併相鄰的雙小節線
            merged = []
            for x, k in bars:
                if merged and x - merged[-1][0] < 5:
                    merged[-1] = (x, 'double' if k == 'bar' and merged[-1][1] == 'bar' else (merged[-1][1] if k == 'bar' else k))
                else:
                    merged.append((x, k))
            bars = merged
            start_x = 40
            edges = [(start_x, 'start')] + bars
            sys_right = max(g['x'] for g in SG if g['c'] == 0x3d) + 15
            # 頭符
            heads = [g for g in SG if g['c'] in (HEAD_DOWN, HEAD_UP, HEAD_HALF, HEAD_WHOLE)]
            for h in heads:
                h['step'] = round((B - h['y']) / 2.5)
            accs = [g for g in SG if g['c'] in (0x23, 0x62, 0x6e)]
            # 判斷臨時記號 vs 調號
            for a in accs:
                a['local'] = None
                for h in heads:
                    if 1 < h['x'] - a['x'] < 16 and abs(h['y'] - a['y']) < 1.4:
                        a['local'] = h
                        break
            for i in range(len(edges)):
                x0, kind0 = edges[i]
                x1 = edges[i + 1][0] if i + 1 < len(edges) else sys_right

                def inside(g, x0=x0, x1=x1):
                    return x0 + 0.5 < g['x'] < x1 - 0.5

                mg = [g for g in SG if inside(g)]
                mh = [h for h in heads if inside(h)]
                # 調號
                ks = [a for a in accs if inside(a) and a['local'] is None]
                if ks:
                    ns = sum(1 for a in ks if a['c'] == 0x23)
                    nf = sum(1 for a in ks if a['c'] == 0x62)
                    newkey = ns if ns else -nf
                    first_note_x = min([h['x'] for h in mh] + [g['x'] for g in mg if g['c'] in RESTS] + [1e9])
                    if min(a['x'] for a in ks) < first_note_x:
                        key = newkey
                # 拍號
                top = [g for g in mg if g['c'] in DIGITS and abs(g['y'] - (B - 15)) < 1.5]
                bot = [g for g in mg if g['c'] in DIGITS and abs(g['y'] - (B - 5)) < 1.5]
                if top and bot:
                    timesig = (DIGITS[top[0]['c']], DIGITS[bot[0]['c']])
                rests = [g for g in mg if g['c'] in RESTS]
                multi = [t for t in T if t['font'] == 'TimesNewRomanPSMT' and t['size'] > 15 and x0 < t['x'] < x1 and ins(t['y'], -60, 10)]
                if not mh and not rests and not multi:
                    continue  # 譜表尾端的提示調號等
                m = dict(page=pi + 1, sys=B, x0=x0, x1=x1, key=key, ts=timesig, left=kind0,
                         right=edges[i + 1][1] if i + 1 < len(edges) else 'end', events=[], marks=[])
                if kind0 == 'thickthin' and any(abs(d - x0) < 12 for d in dots7b):
                    m['left'] = 'repeat_start'
                if m['right'] == 'thinthick' and any(abs(d - x1) < 12 for d in dots7b):
                    m['right'] = 'repeat_end'
                if multi:
                    # 數字可能是多位數（如 15、31），同一列的數字字元依 x 排序後串起來
                    y0 = multi[0]['y']
                    digits = sorted((t for t in multi if abs(t['y'] - y0) < 1 and t['ch'].isdigit()), key=lambda t: t['x'])
                    m['multirest'] = int(''.join(t['ch'] for t in digits))
                    measures.append(m)
                    continue
                # 依符桿 x 分組
                groups = []
                for h in sorted(mh, key=lambda h: h['x']):
                    sx = h['x'] + (5.6 if h['c'] == HEAD_UP else 0)
                    for gr in groups:
                        if abs(gr['hx'] - h['x']) < 0.8 and gr['up'] == (h['c'] == HEAD_UP):
                            gr['heads'].append(h)
                            break
                    else:
                        groups.append(dict(hx=h['x'], sx=sx, up=h['c'] == HEAD_UP, heads=[h], type=h['c']))
                # 和弦：不同方向/位移的頭符可能屬同一和弦（二度音程錯位），以 x 相近合併
                groups.sort(key=lambda g: g['hx'])
                for gr in groups:
                    t = gr['type']
                    if t == HEAD_WHOLE:
                        dur = F(4)
                    elif t == HEAD_HALF:
                        dur = F(2)
                    else:
                        dur = F(1)
                        flags = [g for g in mg if g['c'] in (0x4a, 0x6a, 0x4b, 0x6b, 0x4c) and abs(g['x'] - gr['hx']) < 0.8]
                        nb = 0
                        ys = [h['y'] for h in gr['heads']]
                        for b in beams:
                            if b['x0'] - 0.6 <= gr['sx'] <= b['x1'] + 0.6 and b['th'] < 5 and b['w'] > 2:
                                yb = b['yl'] + (b['yr'] - b['yl']) * ((gr['sx'] - b['x0']) / max(b['w'], 1e-6))
                                dist = (min(ys) - yb) if gr['up'] else (yb - max(ys))
                                if B - 60 < yb < B + 40 and 7 < dist < 45:
                                    nb += 1
                        nflag = len(flags)
                        n = max(nb, nflag)
                        dur = F(1, 2 ** n)
                        gr['nbeam'] = nb
                        gr['nflag'] = nflag
                    # 附點
                    dots = [g for g in mg if g['c'] == 0x2e and 5.5 < g['x'] - gr['hx'] < 11 and any(abs(g['y'] - h['y']) < 2.6 for h in gr['heads'])]
                    if dots:
                        dur = dur * F(3, 2)
                    gr['dotted'] = bool(dots)
                    gr['dur'] = dur
                    trem = [g for g in mg if g['c'] == 0xe6 and abs(g['x'] - gr['hx'] - (3 if gr['up'] else 0)) < 7]
                    gr['trem'] = bool(trem)
                    gr['acc'] = {}
                    for a in accs:
                        if a['local'] is not None and a['local'] in gr['heads']:
                            gr['acc'][a['local']['step']] = {0x23: 1, 0x62: -1, 0x6e: 0}[a['c']]
                    arts = []
                    for g in mg:
                        if abs(g['x'] - gr['hx']) < 4:
                            if g['c'] == 0x3e:
                                arts.append('accent')
                            if g['c'] == 0x2d:
                                arts.append('tenuto')
                            if g['c'] == 0x55:
                                arts.append('fermata')
                            if (g['c'] == 0x2e and 1 < g['x'] - gr['hx'] < 3.5
                                    and all(abs(g['y'] - h['y']) > 3.5 for h in gr['heads'])):
                                arts.append('staccato')
                    gr['arts'] = arts
                    m['events'].append(dict(kind='note', x=gr['hx'], sx=gr['sx'], steps=sorted(h['step'] for h in gr['heads']),
                                            dur=gr['dur'], dotted=gr['dotted'], trem=gr['trem'], acc=gr['acc'], arts=arts,
                                            beams=gr.get('nbeam', 0), up=gr['up']))
                for r in rests:
                    d = RESTS[r['c']]
                    dots = [g for g in mg if g['c'] == 0x2e and 3 < g['x'] - r['x'] < 14 and abs(g['y'] - r['y']) < 6]
                    if d is None:
                        d = F(m['ts'][0] * 4, m['ts'][1])
                        whole = True
                    else:
                        whole = False
                        if dots:
                            d *= F(3, 2)
                    m['events'].append(dict(kind='rest', x=r['x'], dur=d, whole=whole, dotted=bool(dots)))
                m['events'].sort(key=lambda e: e['x'])
                # 三連音
                for t in mg:
                    if t['c'] == 0xa3:
                        cand = sorted([e for e in m['events']], key=lambda e: abs(e['x'] + 3 - t['x']))[:3]
                        for e in cand:
                            e['tuplet'] = True
                            e['dur'] = e['dur'] * F(2, 3)
                # 力度
                for g in A:
                    if g['c'] in DYN and x0 < g['x'] < x1 and B - 2 < g['y'] < B + 38:
                        m['marks'].append(('dyn', g['x'], DYN[g['c']]))
                for g in mg:
                    if g['c'] == 0x55:
                        m['marks'].append(('fermata', g['x'], ''))
                measures.append(m)
            # 連結線／圓滑線：成對 'cc'
            ccs = sorted([s for s in S if s['kind'] == 'cc' and B - 50 < s['rect'].y0 < B + 30], key=lambda s: s['rect'].x0)
            sys_ms = [m for m in measures if m['page'] == pi + 1 and m['sys'] == B]
            notes = [(e, m) for m in sys_ms for e in m['events'] if e['kind'] == 'note']
            j = 0
            while j + 1 < len(ccs):
                a, b = ccs[j], ccs[j + 1]
                if abs(a['rect'].x1 - b['rect'].x0) < 0.5:
                    xa, xb = a['rect'].x0, b['rect'].x1
                    na = min(notes, key=lambda nm: abs(nm[0]['x'] - xa))
                    nb_ = min(notes, key=lambda nm: abs(nm[0]['x'] - xb))
                    if na[0] is not nb_[0]:
                        na[0].setdefault('arcs', []).append(('start', id(nb_[0])))
                        nb_[0]['arcid'] = id(nb_[0])
                    elif xb > max(e['x'] for e, _ in notes) + 3:
                        na[0].setdefault('arcs', []).append(('start_open', None))
                    j += 2
                else:
                    j += 1
            # 反覆跳房
            for s in S:
                if s['width'] > 0.3 and s['kind'] in ('ll', 'lll') and B - 50 < s['rect'].y0 < B - 15:
                    r = s['rect']
                    lab = [t for t in T if t['font'].startswith('TimesNewRomanPS-Bold') and abs(t['y'] - r.y1) < 4 and r.x0 - 2 < t['x'] < r.x1]
                    for m in sys_ms:
                        if r.x0 - 15 < m['x0'] < r.x1 - 10:
                            m['volta'] = (lab[0]['ch'] if lab else '?')
        # 文字（速度、段落名、漸慢）
        for b in p.get_text('dict')['blocks']:
            for l in b.get('lines', []):
                txt = ''.join(s['text'] for s in l['spans'] if s['font'] != 'Anastasia').strip()
                bb = l['bbox']
                if not txt or txt.isdigit():
                    continue
                if txt.startswith('=') or '=' in txt:
                    ttxt = '♩' + txt.replace(' ', '').replace('q', '')
                else:
                    ttxt = unicodedata.normalize('NFKC', txt)
                # 曲名、作曲者、左側樂器名不算樂譜標記
                if ttxt in (meta['title'], meta['composer'], meta['instrument']) or bb[2] < 60:
                    continue
                # 指定給下方最近的譜表
                below = [B for B in systems if B - 60 < bb[3] < B]
                if not below:
                    continue
                Bs = min(below)
                cands = [m for m in measures if m['page'] == pi + 1 and m['sys'] == Bs]
                cx = bb[0] + 3
                tgt = [m for m in cands if m['x0'] - 3 <= cx < m['x1']]
                if tgt:
                    tgt[0]['marks'].append(('text', cx, ttxt))
    # 讀不到編號的反覆跳房：同一組內接續前一個編號（1 → 2），新的一組從 1 開始
    last = None
    for m in measures:
        v = m.get('volta')
        if v is None:
            last = None
            continue
        if v == '?':
            m['volta'] = str(int(last) + 1) if last and last.isdigit() else '1'
        last = m['volta']
    # 實際小節號（多小節休止算多個小節）
    no = 1
    for m in measures:
        m['no'] = no
        no += m.get('multirest', 1)
    return measures, meta


def describe(m):
    """把一個小節寫成一行文字（除錯與檢查報告用）"""
    ev = ' '.join((f"{'R' if e['kind'] == 'rest' else ','.join(map(str, e['steps']))}:{e['dur']}"
                   + ('~' if e.get('trem') else '') + ('t' if e.get('tuplet') else '')) for e in m['events'])
    if 'multirest' in m:
        ev = f"[{m['multirest']} 小節休止]"
    return f"第{m['no']}小節（原譜第{m['page']}頁）調號={m['key']} 拍號={m['ts'][0]}/{m['ts'][1]}  {ev}"


def check(measures):
    """檢查每小節拍數是否等於拍號；回傳有問題的小節說明。
    第一小節與最後一小節可能是弱起/不完全小節，另行標示。"""
    issues = []
    for i, m in enumerate(measures):
        if 'multirest' in m:
            continue
        tot = sum((e['dur'] for e in m['events']), F(0))
        exp = F(m['ts'][0] * 4, m['ts'][1])
        if tot != exp:
            note = '（可能是弱起或不完全小節）' if i in (0, len(measures) - 1) else ''
            issues.append(f"拍數 {tot} 拍，應為 {exp} 拍{note}：{describe(m)}")
    return issues


if __name__ == '__main__':
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    ms, meta = parse(sys.argv[1])
    print(meta)
    for m in ms:
        print(describe(m), m.get('volta', ''), [mk[2] for mk in m['marks']])
    for x in check(ms):
        print('!!', x)
