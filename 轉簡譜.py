# 五線譜 PDF → 簡譜 PDF 命令列入口
#
# 用法：
#   python 轉簡譜.py 樂譜.pdf [樂譜2.pdf ...]     轉換指定檔案
#   python 轉簡譜.py 資料夾                        轉換資料夾內所有 PDF（略過已轉出的 *_簡譜.pdf）
#   python 轉簡譜.py 樂譜.pdf -o 輸出資料夾         指定輸出位置（預設與原檔同資料夾）
#   python 轉簡譜.py 樂譜.pdf --dump               另外輸出逐小節解析內容（除錯用）
#
# 一個系統有多行譜表時（例如人聲＋鋼琴），每個分部各輸出一份：原檔名_簡譜_分部.pdf
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from staff2jianpu.parse import UnsupportedScore, check, describe, parse, split_parts  # noqa: E402
from staff2jianpu.project import measures_to_project  # noqa: E402
from staff2jianpu.render import render  # noqa: E402

SUFFIX = '_簡譜'


def collect(inputs):
    files = []
    for s in inputs:
        p = Path(s)
        if p.is_dir():
            # 略過本工具轉出的檔案（檔名含「_簡譜」）
            files += sorted(f for f in p.glob('*.pdf') if SUFFIX not in f.stem)
        elif p.suffix.lower() == '.pdf' and p.exists():
            files.append(p)
        else:
            print(f'略過（不是 PDF 或不存在）：{s}')
    return files


def convert(pdf, outdir, dump, emit_json=False):
    """轉換一份 PDF；回傳 (每個分部的 (名稱, 輸出檔, 小節數, 拍數問題)), 檢查報告路徑)"""
    import json

    folder = outdir or pdf.parent
    report = folder / f'{pdf.stem}{SUFFIX}_檢查.txt'
    ms, meta = parse(str(pdf))
    parts = split_parts(ms)
    lines = [f'來源：{pdf.name}',
             f'曲名：{meta.get("title") or "（未抓到）"}　{meta.get("composer") or ""}',
             f'分部：{"、".join(name for name, _ in parts)}']
    json_out = None
    if emit_json:
        proj = measures_to_project(ms, meta, source_name=pdf.name)
        json_out = folder / f'{pdf.stem}.jianpu.json'
        json_out.write_text(json.dumps(proj, ensure_ascii=False, indent=2), encoding='utf-8')
        lines.append(f'專案檔：{json_out.name}')
    lines.append('')

    results = []
    for name, pm in parts:
        issues = check(pm)
        total = pm[-1]['no'] + pm[-1].get('multirest', 1) - 1 if pm else 0
        if json_out is not None:
            out = json_out
            lines.append(f'【{name}】共 {total} 小節')
        else:
            # 單一分部沿用原本的檔名；多分部時加上分部名稱
            out = folder / (f'{pdf.stem}{SUFFIX}.pdf' if len(parts) == 1 else f'{pdf.stem}{SUFFIX}_{name}.pdf')
            pages = render(pm, dict(meta, instrument=name), str(out))
            lines.append(f'【{name}】共 {total} 小節，輸出 {pages} 頁：{out.name}')
        if issues:
            lines.append(f'  ⚠ 有 {len(issues)} 個小節拍數對不上，請對照原譜確認：')
            lines += ['    ' + x for x in issues]
        else:
            lines.append('  ✔ 每小節拍數都與拍號相符。')
        if dump:
            lines += ['  ── 逐小節解析內容（音高以 E4=0 的譜表位置表示，R=休止，~=震音，t=三連音）──']
            lines += ['    ' + describe(m) for m in pm]
        lines.append('')
        results.append((name, out, total, issues))
    report.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    return results, report


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser(description='把 Encore 輸出的五線譜 PDF 轉成簡譜 PDF')
    ap.add_argument('inputs', nargs='+', help='PDF 檔或資料夾')
    ap.add_argument('-o', '--outdir', help='輸出資料夾（預設與原檔相同）')
    ap.add_argument('--dump', action='store_true', help='在檢查報告中附上逐小節解析內容')
    ap.add_argument('--json', action='store_true', help='改為輸出新版編輯器用 .jianpu.json 專案檔')
    a = ap.parse_args()
    outdir = Path(a.outdir) if a.outdir else None
    if outdir:
        outdir.mkdir(parents=True, exist_ok=True)
    files = collect(a.inputs)
    if not files:
        print('沒有可轉換的 PDF。')
        return 1
    failed = 0
    for pdf in files:
        print(f'▶ {pdf.name}')
        try:
            results, report = convert(pdf, outdir, a.dump, emit_json=a.json)
        except UnsupportedScore as e:
            print(f'  ✘ 無法轉換：{e}')
            failed += 1
            continue
        except Exception as e:  # 單一檔案失敗不影響其他檔案
            print(f'  ✘ 轉換時發生錯誤：{type(e).__name__}: {e}')
            failed += 1
            continue
        for name, out, total, issues in results:
            label = f'［{name}］' if len(results) > 1 else ''
            print(f'  ✔ {label}{total} 小節 → {out}')
            if issues:
                print(f'  ⚠ {label}{len(issues)} 個小節拍數對不上，詳見 {report.name}')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
