# 解析 Encore 輸出的五線譜 PDF（Anastasia 音樂字型），產生結構化的小節資料
import sys
import unicodedata
from fractions import Fraction as F

import pymupdf


class UnsupportedScore(Exception):
    """不是本工具支援的樂譜 PDF"""

HEAD_DOWN, HEAD_UP, HEAD_HALF, HEAD_WHOLE = 0x153, 0x2c6, 0x2d9, 0x77
RESTS = {0x2030: F(1, 2), 0x152: F(1), 0xd3: F(2), 0x2211: None, 0x2248: F(1, 4), 0xae: F(1, 8)}
FLAG_WEIGHTS = {0x4a: 1, 0x6a: 1, 0x4b: 2, 0x6b: 2, 0x4c: 3}
TRILL_CODES = {0x178, 0xd9, 0x60}
TREMOLO_SLOTS = {0xe6: 3, 0x85: 1, 0xd6: 1, 0x86: 2, 0xdc: 2, 0x87: 3, 0xe1: 3, 0x88: 4, 0xe0: 4}
GRACE_SIZE_LIMIT = 16.5
DYN = {0x66: 'f', 0x46: 'mf', 0x50: 'mp', 0x70: 'p', 0x220f: 'ppp', 0x3c0: 'pp', 0x192: 'ff'}
DIGITS = {0x30 + i: i for i in range(10)}


MUSIC = 'Anastasia'   # 統一後的音樂字型名稱
REF_SIZE = 19.98      # 《繁花》的譜表字級；其他字級的座標會換算到這個比例


def music_font_names(p):
    """找出頁面上的 Encore 音樂字型。
    Acrobat Distiller 輸出的 PDF 保留原名 Anastasia；「Microsoft 列印成 PDF」會改名成 CIDFont+F2 之類，
    所以改用「含有譜表線字元（= 或 U+F03D）」來認。"""
    names = set()
    for b in p.get_text('rawdict')['blocks']:
        for l in b.get('lines', []):
            for s in l['spans']:
                if s['size'] > 12 and any(ch['c'] in ('=', '\uf03d') for ch in s['chars']):
                    names.add(s['font'])
    return names


def normalize_code(c):
    """「列印成 PDF」把 Anastasia 的位元組碼放在 U+F0xx（符號字型私用區）；
    Distiller 則以 MacRoman 解碼成一般字元（例如 0xF6 → ˆ）。統一成 Distiller 的編碼。"""
    if 0xF000 <= c <= 0xF0FF:
        return ord(bytes([c - 0xF000]).decode('mac_roman'))
    return c


def glyphs(p):
    music = music_font_names(p)
    out = []
    for b in p.get_text('rawdict')['blocks']:
        for l in b.get('lines', []):
            for s in l['spans']:
                is_music = s['font'] in music
                for ch in s['chars']:
                    if ch['c'] == ' ':
                        continue
                    c = normalize_code(ord(ch['c'])) if is_music else ord(ch['c'])
                    out.append(dict(c=c, ch=chr(c), x=ch['origin'][0], y=ch['origin'][1],
                                    font=MUSIC if is_music else s['font'], size=s['size'], bbox=ch['bbox']))
    return out


def is_staff_symbol(g):
    """判斷縮放後的音樂字型圖元是否應送入譜表音符串 A（含 70% 縮放之小字倚音，但排除大括號 0xdf/0xcd 與節拍字 q）。"""
    if g['font'] != MUSIC:
        return False
    if g['size'] > 15:
        return True
    return g['size'] > 11.5 and g['c'] not in (0xdf, 0xcd, 0x71)
def page_scale(G):
    """譜表字級相對《繁花》的倍數（小星星字級 24 → 1.2）"""
    from collections import Counter
    sizes = Counter(round(g['size'], 1) for g in G if g['font'] == MUSIC and g['c'] == 0x3d)
    return sizes.most_common(1)[0][0] / REF_SIZE if sizes else 1.0


def scale_glyphs(G, k):
    for g in G:
        g['x'] /= k
        g['y'] /= k
        g['size'] /= k
        g['bbox'] = tuple(v / k for v in g['bbox'])
    return G


def poly_beams(p, exclude=(), k=1.0):
    """回傳 (x0,x1,y_at(x)) 的填色多邊形（符槓）。
    exclude：圓滑線／連結線的外框；Encore 會在這些弧線底下另外填色，與其左右端點重合者不是符槓。"""
    res = []
    for d in p.get_drawings():
        if d['type'] != 'f':
            continue
        r = d['rect']
        if any(abs(r.x0 - e.x0) < 0.6 and abs(r.x1 - e.x1) < 0.6 and abs(r.y0 - e.y0) < 3 for e in exclude):
            continue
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
        th = max(max(ly) - min(ly), max(ry) - min(ry))
        res.append(dict(x0=x0 / k, x1=x1 / k, yl=yl / k, yr=yr / k, h=(r.y1 - r.y0) / k, w=(x1 - x0) / k, th=th / k))
    return res


def merge_displaced_seconds(groups, stem_x):
    """和弦裡有二度音程時，Encore 會把其中一個頭符移到符桿另一側。
    被移開的頭符沒有自己的符桿，把它併入左右 9pt 內、音高差一度且有符桿的和弦。
    全音符沒有符桿：相鄰 9pt 內、音高差一度的兩個全音符，右邊那個併入左邊。
    groups 須已依 hx 排序；回傳合併後的清單。"""
    def has_stem(gr):
        return any(abs(x - gr['hx']) < 0.6 for x in stem_x)

    def second_apart(a, b):
        return any(abs(h1['step'] - h2['step']) == 1 for h1 in a['heads'] for h2 in b['heads'])

    absorbed = set()
    for gr in groups:
        if gr.get('grace') or (gr['type'] != HEAD_WHOLE and has_stem(gr)):
            continue
        for other in groups:
            if other is gr or other.get('grace') or id(other) in absorbed or abs(other['hx'] - gr['hx']) > 9 or not second_apart(gr, other):
                continue
            if gr['type'] == HEAD_WHOLE:
                ok = other['type'] == HEAD_WHOLE and other['hx'] < gr['hx']
            else:
                ok = other['type'] != HEAD_WHOLE and has_stem(other)
            if ok:
                other['heads'] += gr['heads']
                absorbed.add(id(gr))
                break
    return [g for g in groups if id(g) not in absorbed]


def is_staccato_dot(dot, heads):
    """斷奏點在頭符右方約 2pt、上下錯開；它可能剛好落在前一個音的附點位置，不可當成附點。"""
    return any(1 < dot['x'] - h['x'] < 3.5 and abs(dot['y'] - h['y']) > 3.5 for h in heads)


def strokes(p, k=1.0):
    """線條（圓滑線、連結線、反覆跳房括弧）；座標除以 k 換算到標準譜表大小。
    raw_rect 保留原始座標，給 poly_beams 排除圓滑線填色用。"""
    res = []
    for d in p.get_drawings():
        if d['type'] != 's':
            continue
        r = d['rect']
        res.append(dict(kind=''.join(i[0] for i in d['items']), raw_rect=r,
                        rect=pymupdf.Rect(r.x0 / k, r.y0 / k, r.x1 / k, r.y1 / k), width=(d.get('width') or 0) / k))
    return res


def text_bbox(spans):
    """這些文字片段的外框；同一列旁邊的音樂符號不算在內。"""
    boxes = [s['bbox'] for s in spans]
    return (min(b[0] for b in boxes), min(b[1] for b in boxes),
            max(b[2] for b in boxes), max(b[3] for b in boxes))


def read_meta(doc):
    """從第一頁頂端抓曲名、作曲/編曲者、樂器名"""
    meta = dict(title='', composer='', instrument='')
    p = doc[0]
    music = music_font_names(p)
    lines = []
    for b in p.get_text('dict')['blocks']:
        for l in b.get('lines', []):
            spans = [s for s in l['spans'] if s['font'] not in music and s['text'].strip()]
            if not spans:
                continue
            txt = unicodedata.normalize('NFKC', ''.join(s['text'] for s in spans)).strip()
            lines.append(dict(t=txt, size=max(s['size'] for s in spans), bb=text_bbox(spans)))
    top = [l for l in lines if l['bb'][1] < 110 and not l['t'].isdigit() and '=' not in l['t']]
    if top:
        meta['title'] = max(top, key=lambda l: l['size'])['t']
        for l in top:
            if l['t'] != meta['title'] and ('曲' in l['t'] or '編' in l['t'] or '詞' in l['t']):
                meta['composer'] = l['t']
        if not meta['composer']:
            # 沒有「曲／編／詞」字樣時（例如「民謠」）：取右側、不是頁首（曲名＋頁碼）的文字
            right = [l for l in top if l['t'] != meta['title'] and not l['t'].startswith(meta['title'])
                     and l['bb'][0] > p.rect.width * 0.6]
            if right:
                meta['composer'] = max(right, key=lambda l: l['bb'][1])['t']
    # 樂器名改由 parse() 依譜表位置判斷（staff_names）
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
    # 各分部（以系統內第幾行譜表區分）各自的調號、拍號狀態；正數＝升記號數，負數＝降記號數
    key_by: dict = {}
    ts_by: dict = {}
    roles: list = []   # 第一個系統各行譜表的分部名稱
    for pi, p in enumerate(doc):
        G = glyphs(p)
        k = page_scale(G)
        scale_glyphs(G, k)
        A = [g for g in G if is_staff_symbol(g)]
        T = [g for g in G if not is_staff_symbol(g)]
        S = strokes(p, k)
        beams = poly_beams(p, [s['raw_rect'] for s in S if s['kind'] == 'cc'], k)
        staves = find_staves(A)
        if not staves:
            continue
        sys_groups = group_systems(A, staves)
        if pi == 0:
            roles, meta['grand_staves'] = staff_names(T, sys_groups[0])
            meta['parts'] = roles
        for sg in sys_groups:
            if len(sg) != len(roles):
                raise UnsupportedScore(f'第 {pi + 1} 頁有系統的譜表數（{len(sg)} 行）和第一個系統（{len(roles)} 行）不同；'
                                       '目前不支援隱藏空白譜表的排版。')
        for sg in sys_groups:
            for role, st in enumerate(sg):
                parse_staff(st, staves, A, T, S, beams, pi, role, roles[role], key_by, ts_by, measures)
            copy_voltas(measures, pi, sg)
        assign_tuplets([m for m in measures if m['page'] == pi + 1], [g for g in A if g['c'] == 0xa3])
        attach_texts(p, k, sys_groups, measures, pi, meta)
        attach_lyrics(T, sys_groups, measures, pi, meta)
    finish_parts(measures)
    meta['instrument'] = roles[0] if len(roles) == 1 else '、'.join(dict.fromkeys(roles))
    return measures, meta


def parse_staff(st, staves, A, T, S, beams, pi, role, part_name, key_by, ts_by, measures):
    """解析一行譜表：依小節線切小節，產生音符、休止、記號。staves 是本頁所有譜表。"""
    B = st['B']
    key = key_by.get(role, 0)
    timesig = ts_by.get(role, (4, 4))
    # 這行譜表的上下範圍：預設上 48、下 30，但不可超過與上下相鄰譜表的中線，避免讀到鄰行
    # （反覆跳房括弧例外，見下方）
    above = [s['B'] for s in staves if s['B'] < B]
    below_ = [s['B'] for s in staves if s['B'] > B]
    # 上方鄰行的第五線 Ba 與本行第一線 B-20 的中點；下方鄰行的第一線 Bb-20 與本行第五線 B 的中點
    lo = max(-48.0, (max(above) - B - 20) / 2) if above else -48.0
    hi = min(30.0, (min(below_) - B - 20) / 2) if below_ else 30.0
    def ins(y, lo=lo, hi=hi, b=B):
        return b + lo < y < b + hi
    SG = [g for g in A if ins(g['y'])]
    # 小節線
    bars = []
    # 系統左括弧由「“ ¬ L」三個字元組成（x 相同）；有 ¬ 的「“」是括弧，不是粗細小節線
    bracket_x = [g['x'] for g in SG if g['c'] == 0xac]
    for g in SG:
        if g['x'] < st['x0'] + 3:
            continue  # 譜表左端的系統線
        if g['c'] == 0x6c:
            bars.append((g['x'], 'bar'))
        elif g['c'] == 0x201c and not any(abs(g['x'] - bx) < 1.5 for bx in bracket_x):
            bars.append((g['x'], 'thickthin'))
        elif g['c'] == 0x201d:
            bars.append((g['x'], 'thinthick'))
    dots7b = [g['x'] for g in SG if g['c'] == 0x7b]
    bars.sort()
    # 大譜表的小節線由多段 l 疊成（x 相同），先去掉重複，才不會被當成雙小節線
    dedup: list = []
    for x, kind in bars:
        if dedup and abs(x - dedup[-1][0]) < 0.6 and kind == dedup[-1][1]:
            continue
        dedup.append((x, kind))
    bars = dedup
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
        h['step'] = round((B - h['y']) / 2.5) + st['clef_off']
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
        # 數小節休止的數字：譜表上方的大號數字（不是音樂字型）
        multi = [t for t in T if t['font'] != MUSIC and t['ch'].isdigit() and t['size'] > 15
                 and x0 < t['x'] < x1 and B - 60 < t['y'] < B + 10]
        if not mh and not rests and not multi:
            continue  # 譜表尾端的提示調號等
        m = dict(page=pi + 1, sys=B, part=part_name, role=role, clef=st.get('clef'), x0=x0, x1=x1, key=key, ts=timesig, left=kind0,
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
        # 依符桿 x 分組（倚音因字級明顯較小，不與主音混為和弦）
        groups = []
        for h in sorted(mh, key=lambda h: h['x']):
            is_grace = h['size'] < GRACE_SIZE_LIMIT
            sx = h['x'] + (5.6 if h['c'] == HEAD_UP else 0)
            for gr in groups:
                if abs(gr['hx'] - h['x']) < 0.8 and gr['up'] == (h['c'] == HEAD_UP) and gr['grace'] == is_grace:
                    gr['heads'].append(h)
                    break
            else:
                groups.append(dict(hx=h['x'], sx=sx, up=h['c'] == HEAD_UP, heads=[h], type=h['c'], grace=is_grace))
        # 和弦裡有二度音程時，Encore 會把其中一個頭符移到符桿另一側。
        # 被移開的頭符沒有自己的符桿，把它併入左右 9pt 內、音高差一度的和弦。
        # 全音符沒有符桿：相鄰 9pt 內、音高差一度的兩個全音符視為同一個和弦。
        groups.sort(key=lambda g: g['hx'])
        groups = merge_displaced_seconds(groups, [g['x'] for g in mg if g['c'] in (0xab, 0xbb)])
        for gr in groups:
            t = gr['type']
            if t == HEAD_WHOLE:
                dur = F(4)
            elif t == HEAD_HALF:
                dur = F(2)
            else:
                dur = F(1)
                flags = [g for g in mg if g['c'] in FLAG_WEIGHTS and abs(g['x'] - gr['hx']) < 0.8]
                nb = 0
                ys = [h['y'] for h in gr['heads']]
                # 符桿末端：符桿由一段段 0xab（向上）／0xbb（向下）字元組成，取最遠一段再延伸 5pt。
                # 符槓只會疊在末端往內約 16pt 的範圍；用這個範圍可避免數到上下一行譜的符槓。
                seg = [g['y'] for g in mg if g['c'] == (0xab if gr['up'] else 0xbb) and abs(g['x'] - gr['hx']) < 0.6]
                tip = (min(seg) - 5 if gr['up'] else max(seg) + 5) if seg else None
                for b in beams:
                    if b['x0'] - 0.6 <= gr['sx'] <= b['x1'] + 0.6 and b['th'] < 5 and b['w'] > 2:
                        yb = b['yl'] + (b['yr'] - b['yl']) * ((gr['sx'] - b['x0']) / max(b['w'], 1e-6))
                        if tip is not None:
                            ok = (tip - 2 <= yb <= tip + 16) if gr['up'] else (tip - 16 <= yb <= tip + 2)
                        else:
                            dist = (min(ys) - yb) if gr['up'] else (yb - max(ys))
                            ok = B - 60 < yb < B + 40 and 7 < dist < 45
                        if ok:
                            nb += 1
                # 單一複合符尾（如 0x4b/0x6b 雙尾）直接取權重；多片單線符尾疊加則計枚數
                nflag = FLAG_WEIGHTS[flags[0]['c']] if len(flags) == 1 else len(flags)
                n = max(nb, nflag)
                dur = F(1, 2 ** n)
                gr['nbeam'] = nb
                gr['nflag'] = nflag
            # 附點（排除其他音符的斷奏點，見 is_staccato_dot）
            dots = [g for g in mg if g['c'] == 0x2e and 5.5 < g['x'] - gr['hx'] < 11
                    and any(abs(g['y'] - h['y']) < 2.6 for h in gr['heads']) and not is_staccato_dot(g, mh)]
            if dots:
                dur = dur * F(3, 2)
            gr['dotted'] = bool(dots)
            gr['dur'] = dur
            trem_slashes = max(
                (
                    TREMOLO_SLOTS[g['c']]
                    for g in mg
                    if g['c'] in TREMOLO_SLOTS and abs(g['x'] - gr['hx'] - (3 if gr['up'] else 0)) < 7
                ),
                default=0,
            )
            gr['trem'] = trem_slashes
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
            # 音符（含符桿）的上下範圍：給三連音「3」判斷屬於哪一組音用
            yext = [h['y'] for h in gr['heads']] + [g['y'] for g in mg if g['c'] in (0xab, 0xbb) and abs(g['x'] - gr['hx']) < 0.6]
            m['events'].append(dict(kind='note', x=gr['hx'], sx=gr['sx'], steps=sorted(h['step'] for h in gr['heads']),
                                    dur=gr['dur'], dotted=gr['dotted'], trem=gr['trem'], acc=gr['acc'], arts=arts,
                                    ornaments=[], grace=bool(gr.get('grace')),
                                    beams=gr.get('nbeam', 0), up=gr['up'], ylo=min(yext) - 5, yhi=max(yext) + 5))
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
            m['events'].append(dict(kind='rest', x=r['x'], dur=d, whole=whole, dotted=bool(dots), ylo=r['y'] - 10, yhi=r['y'] + 5))
        m['events'].sort(key=lambda e: e['x'])
        note_evs = [e for e in m['events'] if e['kind'] == 'note']
        main_notes = [e for e in note_evs if not e.get('grace')] or note_evs
        for g in mg:
            if g['c'] in TRILL_CODES and main_notes:
                tgt = min(main_notes, key=lambda e: abs(e['x'] - g['x']))
                if abs(tgt['x'] - g['x']) < 16 and 'trill' not in tgt['ornaments']:
                    tgt['ornaments'].append('trill')
        # 三連音在整頁解析完後由 assign_tuplets 處理（「3」可能比較靠近鄰行譜表）
        for g in mg:
            if g['c'] == 0x55:
                m['marks'].append(('fermata', g['x'], ''))
        measures.append(m)
    # 連結線／圓滑線：成對 'cc'
    ccs = sorted([s for s in S if s['kind'] == 'cc' and ins(s['rect'].y0, max(lo, -50), hi)], key=lambda s: s['rect'].x0)
    sys_ms = [m for m in measures if m['page'] == pi + 1 and m['sys'] == B]
    # 力度：Encore 把力度記號放在音符左下方，常常跨在小節線上；改成掛到水平距離最近的音符／休止所在的小節
    for g in A:
        if g['c'] not in DYN or not (B - 2 < g['y'] < B + min(38.0, hi + 8)):
            continue
        gx = (g['bbox'][0] + g['bbox'][2]) / 2
        evs = [(abs(e['x'] + 3 - gx), m) for m in sys_ms for e in m['events']]
        if evs:
            dist, tgt = min(evs, key=lambda t: t[0])
            if dist < 30:
                tgt['marks'].append(('dyn', g['x'], DYN[g['c']]))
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
        if role == 0 and s['width'] > 0.3 and s['kind'] in ('ll', 'lll') and B - 50 < s['rect'].y0 < B - 15:
            r = s['rect']
            # 編號（1. 2.）：括弧下緣附近的數字；讀不到時之後由 finish_parts 依序補上
            lab = [t for t in T if t['font'] != MUSIC and t['ch'].isdigit() and abs(t['y'] - r.y1) < 4 and r.x0 - 2 < t['x'] < r.x1]
            covered = [m for m in sys_ms if r.x0 - 15 < m['x0'] < r.x1 - 10]
            for i, m in enumerate(covered):
                m['volta'] = (lab[0]['ch'] if lab else '?')
                m['volta_continued'] = i > 0  # 與前一小節在同一條括弧下
    key_by[role] = key
    ts_by[role] = timesig


def find_staves(A):
    """找出頁面上的每一行譜表：譜表線字元（=）的 y 是第五線（最下線）。
    回傳依 y 排序的 [{B, clef_off, clef, x0}]；clef 是讀到的譜號（找不到時為 None）；clef_off 把低音／中音譜號的位置換算成以 E4 為 0 的音階位置。"""
    from collections import Counter
    ys = Counter(round(g['y'], 1) for g in A if g['c'] == 0x3d)
    staves = []
    for y, n in sorted(ys.items()):
        if n < 3 or (staves and y - staves[-1]['B'] < 5):
            continue
        clefs = [g for g in A if g['c'] in (0x26, 0x3f, 0x42) and abs(g['y'] - y) < 1.5]
        clef = min(clefs, key=lambda g: g['x'])['c'] if clefs else 0x26
        # 高音譜號第五線＝E4（0）；低音譜號第五線＝G2（−12）；中音譜號第五線＝F3（−6）
        off = {0x26: 0, 0x3f: -12, 0x42: -6}[clef]
        x0 = min(g['x'] for g in A if g['c'] == 0x3d and abs(g['y'] - y) < 1.5)
        name = {0x26: 'treble', 0x3f: 'bass', 0x42: 'alto'}[clef] if clefs else None
        staves.append(dict(B=y, clef_off=off, clef=name, x0=x0))
    return staves


def group_systems(A, staves):
    """把同一個系統的譜表放在一組。
    多行譜表的系統，左端有一條貫穿所有譜表的系統線（一串 l 字元，x 等於譜表起點）；
    被同一條連續的系統線涵蓋的譜表屬於同一個系統。沒有系統線的譜表（例如《繁花》）各自成一個系統。"""
    groups: list = []
    for st in staves:
        segs = sorted(g['y'] for g in A if g['c'] == 0x6c and abs(g['x'] - st['x0']) < 1.5)
        prev = groups[-1][-1] if groups else None
        if prev is not None and abs(prev['x0'] - st['x0']) < 1.5 and segs:
            # 從上一行的第五線到這一行的第一線（B-20）之間，系統線要連續（每段 l 約長 20）
            covered = [y for y in segs if prev['B'] - 1 <= y <= st['B'] + 1]
            ys = [prev['B']] + covered + [st['B']]
            if covered and all(b - a <= 21 for a, b in zip(ys, ys[1:], strict=False)):
                groups[-1].append(st)
                continue
        groups.append([st])
    return groups


def staff_names(T, first_system):
    """第一個系統左側的樂器名（例如「人聲」「鋼琴」）。
    名字對到最近的一行譜表；沒有名字的譜表（如鋼琴下行）沿用大括號連起來的同一個名字；
    同名的多行加上（上）（下）。
    另回傳大譜表（大括號連起來、屬於同一樂器的兩行譜表）的上行索引。"""
    names: list = [None] * len(first_system)
    grand_staves: list[int] = []
    left_x = min(st['x0'] for st in first_system)
    spans = {}
    top_y = first_system[0]['B'] - 30
    bottom_y = first_system[-1]['B'] + 10
    for t in T:
        if t['font'] != MUSIC and t['bbox'][2] < left_x + 2 and not t['ch'].isdigit() and t['ch'].strip():
            spans.setdefault(round(t['y'], 0), []).append(t)
    for y, ts in spans.items():
        txt = unicodedata.normalize('NFKC', ''.join(t['ch'] for t in sorted(ts, key=lambda t: t['x']))).strip()
        cy = y - ts[0]['size'] * 0.4
        if not txt or not top_y <= cy <= bottom_y:
            continue
        # 對到最近的一行譜表（以譜表中線 B-10 計）
        names[min(range(len(first_system)), key=lambda i: abs(cy - (first_system[i]['B'] - 10)))] = txt
    # 鋼琴大括號：ß（上端）與 Í（下端）字元，涵蓋的兩行譜表共用同一個名字
    braces = sorted((g for g in T if g['font'] == MUSIC and g['c'] in (0xdf, 0xcd)), key=lambda g: g['y'])
    for top in (g for g in braces if g['c'] == 0xdf):
        bot = next((g for g in braces if g['c'] == 0xcd and g['y'] > top['y']), None)
        if bot is None:
            continue
        idx = [i for i, st in enumerate(first_system) if st['B'] - 20 <= bot['y'] + 25 and st['B'] >= top['y'] - 5]
        # 兩行各有不同名稱時是兩個樂器，不成組
        if len(idx) == 2 and len({names[i] for i in idx if names[i]}) <= 1:
            grand_staves.append(idx[0])
        name = next((names[i] for i in idx if names[i]), None)
        for i in idx:
            names[i] = names[i] or name
    for i, n in enumerate(names):
        names[i] = n or f'分部{i + 1}'
    counts: dict = {}
    for n in names:
        counts[n] = counts.get(n, 0) + 1
    if any(c > 1 for c in counts.values()):
        seen: dict = {}
        for i, n in enumerate(names):
            if counts[n] > 1:
                seen[n] = seen.get(n, 0) + 1
                names[i] = f"{n}（{'上' if seen[n] == 1 else '下' if seen[n] == counts[n] else seen[n]}）"
    return names, grand_staves


def assign_tuplets(page_measures, threes):
    """三連音「3」：配給三個連續、尚未歸入其他三連音的事件。
    每一行譜表先照原規則挑出最佳的三個（時值相同優先，再比中心與「3」的水平距離，不能各自挑最近的三個，
    否則會跨到隔壁的音群）；有多行譜表都有候選時，再選音符（含符桿）上下範圍離「3」最近的那一行。
    Encore 把「3」放在符桿那一側，在多行譜表的系統裡它可能比較靠近鄰行，所以不能只看它落在哪行的範圍。"""
    for t in sorted(threes, key=lambda g: g['x']):
        tx = (t['bbox'][0] + t['bbox'][2]) / 2  # 「3」字的中心（origin 是左緣）
        per_staff = []
        for sys_b in dict.fromkeys(m['sys'] for m in page_measures):
            cands = []
            for m in page_measures:
                if m['sys'] != sys_b or not (m['x0'] - 2 < tx < m['x1'] + 2):
                    continue
                evs = m['events']
                cands += [evs[k:k + 3] for k in range(len(evs) - 2) if not any(e.get('tuplet') for e in evs[k:k + 3])]
            if not cands:
                continue
            best = min(cands, key=lambda w: (len({e['dur'] for e in w}) > 1, abs((w[0]['x'] + w[2]['x']) / 2 + 3 - tx)))
            if abs((best[0]['x'] + best[2]['x']) / 2 + 3 - tx) > 40:
                continue
            lo_, hi_ = min(e['ylo'] for e in best), max(e['yhi'] for e in best)
            vdist = 0 if lo_ <= t['y'] <= hi_ else min(abs(t['y'] - lo_), abs(t['y'] - hi_))
            per_staff.append((len({e['dur'] for e in best}) > 1, vdist, best))
        if not per_staff:
            continue
        best = min(per_staff, key=lambda c: (c[0], c[1]))[2]
        tid = f"p{page_measures[0]['page']}t{len([e for m in page_measures for e in m['events'] if e.get('tuplet')]) // 3 + 1}"
        for e in best:
            e['tuplet'] = True
            e['tuplet_id'] = tid
            e['dur'] = e['dur'] * F(2, 3)


def copy_voltas(measures, pi, sg):
    """反覆跳房括弧只畫在系統最上面那行；把它複製到同系統其他行對應的小節"""
    if len(sg) < 2:
        return
    top = [m for m in measures if m['page'] == pi + 1 and m['sys'] == sg[0]['B']]
    for st in sg[1:]:
        for m in measures:
            if m['page'] == pi + 1 and m['sys'] == st['B']:
                src = next((t for t in top if abs(t['x0'] - m['x0']) < 2), None)
                if src is not None and src.get('volta'):
                    m['volta'] = src['volta']
                    m['volta_continued'] = src.get('volta_continued', False)


def _is_ignored_score_text(txt, meta):
    """曲名、作曲者、頁首（曲名＋頁碼）與樂器名不屬於樂譜表情／歌詞標記。"""
    return (txt in (meta['title'], meta['composer'])
            or (bool(meta['title']) and txt.startswith(meta['title']))
            or any(txt == n or n.startswith(txt) for n in meta.get('parts', [])))


def attach_texts(p, k, sys_groups, measures, pi, meta):
    """文字（速度、段落名、漸慢）：放在系統最上面那行譜表上方的文字，掛到該系統每一行的對應小節。
    系統內譜表之間的文字（歌詞等）不處理。"""
    music = music_font_names(p)
    for b in p.get_text('dict')['blocks']:
        for l in b.get('lines', []):
            spans = [s for s in l['spans'] if s['font'] not in music]
            txt = ''.join(s['text'] for s in spans).strip()
            if not txt or txt.isdigit():
                continue
            # 速度前的音符（「♩ = 132」的 q）是標示的一部分
            beat = [s for s in l['spans'] if '=' in txt and s['font'] in music and s['text'].strip() == 'q']
            bb = [v / k for v in text_bbox(spans + beat)]
            if '=' in txt:
                ttxt = '♩' + txt.replace(' ', '').replace('q', '')
            else:
                ttxt = unicodedata.normalize('NFKC', txt)
            if _is_ignored_score_text(ttxt, meta):
                continue
            tops = [sg for sg in sys_groups if sg[0]['B'] - 60 < bb[3] < sg[0]['B'] - 8]
            if not tops:
                continue
            sg = min(tops, key=lambda g: g[0]['B'])
            cx = bb[0] + 3
            for st in sg:
                cands = [m for m in measures if m['page'] == pi + 1 and m['sys'] == st['B']]
                if not cands:
                    continue
                tgt = [m for m in cands if m['x0'] - 3 <= cx < m['x1']]
                if not tgt and cx < cands[0]['x0']:
                    tgt = [cands[0]]   # 系統左端（例如「輕快」）：掛到第一個小節
                if tgt:
                    tgt[0]['marks'].append(('text', cx, ttxt))


_NON_LYRIC_WORDS = {
    'legato', 'rit', 'rit.', 'rall', 'rall.', 'a tempo', 'cresc', 'cresc.', 'dim', 'dim.',
    'poco', 'molto', 'espressivo', 'cantabile', '漸慢', '漸強', '漸弱',
}


def attach_lyrics(T, sys_groups, measures, pi, meta):
    """從譜表下方至下一譜表前擷取音符對齊文字作為歌詞，依 y 層級指派 verse 1, 2..."""
    chars = sorted(
        (
            g for g in T
            if g['size'] <= 11 and g['ch'].strip() and g['c'] < 0xE000
            and not g['ch'].isdigit() and g['ch'] not in ('=', '.', ':')
        ),
        key=lambda g: (round(g['y'], 1), g['x']),
    )
    # 先將相鄰（同一行且字間距小於字級 0.45）的字元合併為單一音節／詞條
    lines_chars: list[list[dict]] = []
    for g in chars:
        if lines_chars and abs(lines_chars[-1][0]['y'] - g['y']) < 1.5:
            lines_chars[-1].append(g)
        else:
            lines_chars.append([g])

    syllables: list[dict] = []
    for row in lines_chars:
        row.sort(key=lambda g: g['x'])
        cur: list[dict] = []
        for g in row:
            if cur and g['bbox'][0] - cur[-1]['bbox'][2] < max(cur[-1]['size'] * 0.45, 3.5):
                cur.append(g)
            else:
                if cur:
                    syllables.append(cur)
                cur = [g]
        if cur:
            syllables.append(cur)

    # 將合併後的群組轉成文字並對應至各行譜表音符
    words = []
    for grp in syllables:
        txt = unicodedata.normalize('NFKC', ''.join(g['ch'] for g in grp)).strip()
        if not txt or _is_ignored_score_text(txt, meta) or txt.lower() in _NON_LYRIC_WORDS or '=' in txt:
            continue
        x0 = grp[0]['bbox'][0]
        x1 = grp[-1]['bbox'][2]
        words.append(dict(text=txt, cx=(x0 + x1) / 2, y=grp[0]['y'], x0=x0))

    for si, sg in enumerate(sys_groups):
        for ri, st in enumerate(sg):
            next_top = (
                sg[ri + 1]['B'] - 20
                if ri + 1 < len(sg)
                else (sys_groups[si + 1][0]['B'] - 25 if si + 1 < len(sys_groups) else st['B'] + 42)
            )
            staff_ms = [m for m in measures if m['page'] == pi + 1 and m['sys'] == st['B']]
            note_cands = [e for m in staff_ms for e in m['events'] if e['kind'] == 'note']
            if not staff_ms or not note_cands:
                continue
            min_x = staff_ms[0]['x0']
            matched: list[tuple[dict, dict]] = []
            for w in words:
                if not (st['B'] + 3 < w['y'] < next_top and w['x0'] > min_x):
                    continue
                nearest = min(note_cands, key=lambda e: abs((e['x'] + 3) - w['cx']))
                if abs((nearest['x'] + 3) - w['cx']) <= 12:
                    matched.append((w, nearest))
            if not matched:
                continue

            # 依 y 座標聚類得出多段歌詞層級（verse 1, 2...）
            ys = sorted(w['y'] for w, _ in matched)
            layers: list[float] = []
            for yv in ys:
                if not layers or abs(yv - layers[-1]) >= 4.0:
                    layers.append(yv)
            prev_syl_by_verse: dict[int, str] = {}
            for w, ev in sorted(matched, key=lambda pair: (pair[0]['y'], pair[0]['cx'])):
                verse = min(range(len(layers)), key=lambda i: abs(layers[i] - w['y'])) + 1
                raw = w['text']
                if raw == '_':
                    ev.setdefault('lyrics', []).append({'verse': verse, 'text': '', 'syllabic': 'single', 'extend': True})
                    continue
                prev = prev_syl_by_verse.get(verse, 'single')
                if raw.endswith('-'):
                    txt = raw[:-1]
                    syl = 'middle' if prev in ('begin', 'middle') else 'begin'
                else:
                    txt = raw
                    syl = 'end' if prev in ('begin', 'middle') else 'single'
                prev_syl_by_verse[verse] = syl
                ev.setdefault('lyrics', []).append({'verse': verse, 'text': txt, 'syllabic': syl})


def finish_parts(measures):
    """依分部分別處理：讀不到編號的反覆跳房、實際小節號（多小節休止算多個小節）"""
    for part in dict.fromkeys(m['part'] for m in measures):
        ms = [m for m in measures if m['part'] == part]
        # 讀不到編號的反覆跳房：同一組內接續前一個編號（1 → 2），新的一組從 1 開始
        last = None
        prev = None
        for m in ms:
            before, prev = prev, m
            v = m.get('volta')
            if v is None:
                last = None
                continue
            # 括弧跨行時，下一行的括弧沒有編號，而且前一小節沒有右反覆
            wraps = (v == '?' and last is not None and before is not None
                     and (before['page'], before['sys']) != (m['page'], m['sys'])
                     and before['right'] != 'repeat_end')
            if m.get('volta_continued') or wraps:
                del m['volta']
                continue
            if v == '?':
                m['volta'] = str(int(last) + 1) if last and last.isdigit() else '1'
            last = m['volta']
        no = 1
        for m in ms:
            m['no'] = no
            no += m.get('multirest', 1)


def split_parts(measures):
    """依分部拆開：回傳 [(分部名稱, 該分部的小節)]，順序同譜表由上而下"""
    return [(name, [m for m in measures if m['part'] == name]) for name in dict.fromkeys(m['part'] for m in measures)]


def describe(m):
    """把一個小節寫成一行文字（除錯與檢查報告用）"""
    ev = ' '.join((f"{'R' if e['kind'] == 'rest' else ','.join(map(str, e['steps']))}:{e['dur']}"
                   + ('~' if e.get('trem') else '') + ('t' if e.get('tuplet') else '')) for e in m['events'])
    if 'multirest' in m:
        ev = f"[{m['multirest']} 小節休止]"
    return f"第{m.get('no', '?')}小節（原譜第{m['page']}頁）調號={m['key']} 拍號={m['ts'][0]}/{m['ts'][1]}  {ev}"


def check(measures):
    """檢查每小節拍數是否等於拍號；回傳有問題的小節說明。
    第一小節與最後一小節可能是弱起/不完全小節，另行標示；倚音不計入拍長。"""
    issues = []
    for i, m in enumerate(measures):
        if 'multirest' in m:
            continue
        tot = sum((e['dur'] for e in m['events'] if not e.get('grace')), F(0))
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
