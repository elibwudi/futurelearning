"""通用 PDF 教材解析：按页取文字、识别章节（目录书签或字号）、截取插图、生成页面预览。
用法: venv/bin/python prep_pdf.py <pdf> <outdir>
退出码 3 = 扫描版/无文字层（拒绝），stdout 最后一行为 JSON 摘要。
"""
import sys, os, re, json, unicodedata, collections, hashlib
import pymupdf

pdf, out = sys.argv[1], sys.argv[2]
os.makedirs(f"{out}/fig", exist_ok=True); os.makedirs(f"{out}/page", exist_ok=True)
MAP = {'ꎬ': '，', 'ꎮ': '。', 'ꎻ': '；', '\U001001B0': '.', '\U001001BA': '', '\U00100170': '·'}
def norm(s):
    for k, v in MAP.items(): s = s.replace(k, v)
    return unicodedata.normalize('NFKC', s)

doc = pymupdf.open(pdf)
N = len(doc)
if N == 0:
    print(json.dumps({"error": "empty"})); sys.exit(2)

# ---------- 1) 扫描版检测 ----------
sample = list(range(N)) if N <= 60 else sorted(set(list(range(0, N, max(1, N // 60)))))
chars = []
for i in sample:
    t = doc[i].get_text()
    chars.append(len(re.sub(r'\s', '', t)))
textish = sum(1 for c in chars if c >= 80) / len(chars)
cjk_or_alpha = 0
for i in sample[:20]:
    t = doc[i].get_text()
    cjk_or_alpha += len(re.findall(r'[一-鿿A-Za-z]', t))
if textish < 0.35 or sum(chars) / len(chars) < 60 or cjk_or_alpha < 200:
    print(json.dumps({"error": "scanned", "pages": N, "textPagesRatio": round(textish, 2), "avgChars": round(sum(chars) / len(chars))}, ensure_ascii=False))
    sys.exit(3)

# ---------- 2) 逐页文字、印刷页码、行信息 ----------
pages, lines_all = [], []
for i, p in enumerate(doc):
    text = norm(p.get_text())
    ls = [l.strip() for l in text.split('\n') if l.strip()]
    printed = None
    for l in ls[:3] + ls[-3:]:
        if re.fullmatch(r'\d{1,4}', l): printed = int(l); break
    pages.append({"pdf": i + 1, "printed": printed, "text": text})
    for b in p.get_text('dict')['blocks']:
        if b['type'] != 0: continue
        for l in b['lines']:
            t = norm(''.join(s['text'] for s in l['spans'])).strip()
            if not t: continue
            size = round(max(s['size'] for s in l['spans']), 1)
            bold = any((s['flags'] & 16) or 'Bold' in s.get('font', '') or 'Heavy' in s.get('font', '') for s in l['spans'])
            lines_all.append({"page": i + 1, "y": l['bbox'][1], "size": size, "bold": bold, "text": t})
    p.get_pixmap(dpi=60).save(f"{out}/page/p{i+1:03d}.jpg", jpg_quality=70)

# 印刷页码必须与 PDF 页序保持固定偏移（排除脚注序号等干扰），否则改用 PDF 页码
offs = collections.Counter(p['printed'] - p['pdf'] for p in pages if p['printed'] is not None)
OFFSET, hits = offs.most_common(1)[0] if offs else (0, 0)
use_printed = hits >= 0.5 * N
def label(pdfno):
    return pdfno + OFFSET if use_printed and pdfno + OFFSET >= 1 else pdfno

# ---------- 3) 章节结构 ----------
FRONT = re.compile(r'^(前\s*言|序\s*言|序$|自序|给读者的话|写在前面|致读者|关于本书|如何使用本书|本书使用说明|编写说明|出版说明|Preface|Foreword)', re.I)
SKIPT = re.compile(r'^(目\s*录|版权|Contents|参考文献|索引|致谢|后记|Index|Copyright|事实与出处|出处|注释|尾注|References|Notes|Bibliography)', re.I)
heads = []  # (pdf_page, level, title, y)
toc = [t for t in doc.get_toc() if t[2] >= 1]
if len(toc) >= 4:
    lv = sorted({t[0] for t in toc})
    ch_lv = lv[0]; sec_lv = lv[1] if len(lv) > 1 else lv[0]
    # 若顶层很少（如只有一个书名），下移一层
    if sum(1 for t in toc if t[0] == ch_lv) <= 2 and len(lv) > 2: ch_lv, sec_lv = lv[1], lv[2]
    for t in toc:
        if t[0] == ch_lv: heads.append((t[2], 1, norm(t[1]).strip(), 0))
        elif t[0] == sec_lv: heads.append((t[2], 2, norm(t[1]).strip(), 0))
    method = 'toc'
else:
    body = collections.Counter()
    for l in lines_all: body[l['size']] += len(l['text'])
    body_size = body.most_common(1)[0][0]
    cand = [l for l in lines_all if l['size'] >= body_size + 1.0 and 2 <= len(l['text']) <= 40 and (l['bold'] or l['size'] >= body_size * 1.25)]
    by = collections.defaultdict(list)
    for l in cand: by[l['size']].append(l)
    def wordy(ls): return sum(1 for l in ls if re.search(r'[一-鿿A-Za-z]{2,}', l['text']) and not re.fullmatch(r'[\d.%\s]+', l['text'])) / len(ls)
    levels = {s: ls for s, ls in by.items() if len(ls) >= 3 and wordy(ls) >= 0.7}
    if not levels:
        print(json.dumps({"error": "nostructure"})); sys.exit(4)
    sec_size = max(levels, key=lambda s: len(levels[s]))
    bigger = [s for s in levels if s > sec_size and len(levels[s]) >= 3]
    ch_size = max(bigger, key=lambda s: len(levels[s])) if bigger else None
    for l in lines_all:
        if not (2 <= len(l['text']) <= 40): continue
        if ch_size and l['size'] == ch_size and l in levels[ch_size]: heads.append((l['page'], 1, l['text'], l['y']))
        elif l['size'] == sec_size and l in levels[sec_size]: heads.append((l['page'], 2, l['text'], l['y']))
    # 正文里没有章级标题时，用“第N章”行做章
    if not ch_size:
        for l in lines_all:
            if re.match(r'^第\s*\d+\s*章', l['text']) and len(l['text']) <= 30: heads.append((l['page'], 1, l['text'], l['y']))
    method = 'font'
heads.sort(key=lambda h: (h[0], h[3]))
# 合并同页相邻的章标题碎行
merged = []
for h in heads:
    if merged and h[1] == merged[-1][1] == 1 and h[0] == merged[-1][0] and abs(h[3] - merged[-1][3]) < 40:
        merged[-1] = (h[0], 1, merged[-1][2] + h[2], merged[-1][3]); continue
    merged.append(h)
heads = merged

# 页内按标题切分文字：用行坐标把每页的文字分配给最近的前一个标题
page_lines = collections.defaultdict(list)
for l in lines_all: page_lines[l['page']].append(l)
units = []   # 每个小节
chapter_no, chapter_title, k = 0, '', 0
hidx = {(h[0], h[2]): h for h in heads}
events = sorted(heads, key=lambda h: (h[0], h[3]))
def new_unit(title, page):
    return {"chapter": chapter_no, "chapterTitle": chapter_title, "title": title, "pages": [page], "buf": [], "figs": []}
cur = None
ev_i = 0
for pg in range(1, N + 1):
    ls = sorted(page_lines.get(pg, []), key=lambda l: l['y'])
    page_events = [h for h in events if h[0] == pg]
    for l in ls:
        hit = next((h for h in page_events if h[2].startswith(l['text']) and (method == 'toc' or abs(h[3] - l['y']) < 1)), None)
        if hit and method == 'toc' and l['text'] not in hit[2][:len(l['text'])]: hit = None
        if hit:
            page_events.remove(hit)
            if hit[1] == 1:
                chapter_no += 1; chapter_title = hit[2]; k = 0
                if cur: units.append(cur)
                cur = new_unit('本章导言', pg); cur['intro'] = True
                continue
            if cur: units.append(cur)
            k += 1; cur = new_unit(hit[2], pg)
            continue
        if cur is None: continue
        if pg not in cur['pages']: cur['pages'].append(pg)
        if pg != cur.get('lastpg'):
            cur['buf'].append(f"\n【教材第{label(pg)}页】"); cur['lastpg'] = pg
        cur['buf'].append(l['text'])
    # TOC 模式下标题行可能匹配不上，未消费的标题在页首开新小节
    for h in page_events:
        if method != 'toc': continue
        if h[1] == 1:
            chapter_no += 1; chapter_title = h[2]; k = 0
            if cur: units.append(cur)
            cur = new_unit('本章导言', pg); cur['intro'] = True
        else:
            if cur: units.append(cur)
            cur = new_unit(h[2], pg)
if cur: units.append(cur)

sections = []
counter = collections.Counter()
for u in units:
    text = '\n'.join(u['buf']).strip()
    body_len = len(re.sub(r'【教材第\d+页】|\s', '', text))
    if body_len < 150 or SKIPT.match(u['title']) or SKIPT.match(u['chapterTitle'] or '') or FRONT.match(u['chapterTitle'] or ''): continue
    ch = max(u['chapter'], 0)
    counter[ch] += 1
    code = f"{ch}.{counter[ch]}"
    title = u['title'] if not u.get('intro') else (u['chapterTitle'] + '（概述）')
    sections.append({"code": code, "chapter": ch, "chapterTitle": u['chapterTitle'] or '前言', "title": title, "url": None,
                     "pdfPages": u['pages'], "from": label(u['pages'][0]), "to": label(u['pages'][-1]), "text": text, "figs": []})

# ---------- 4) 插图：图注定位 + 大尺寸图片 ----------
CAP = re.compile(r'^\s*图\s*(\d+)\s*[-－.．]\s*(\d+)\s*(.{0,40})$')
figures = []
xref_pages = collections.Counter()
for p in doc:
    for img in p.get_images(full=True): xref_pages[img[0]] += 1
page_sec = {}
for s in sections:
    for pg in s['pdfPages']: page_sec.setdefault(pg, s)
for i, p in enumerate(doc):
    pg = i + 1
    sec = page_sec.get(pg)
    if not sec: continue
    W = p.rect.width
    infos = [x for x in p.get_image_info(xrefs=True) if (x['bbox'][2] - x['bbox'][0]) >= 140 and (x['bbox'][3] - x['bbox'][1]) >= 90
             and xref_pages.get(x.get('xref', 0), 0) <= 3]
    tl = sorted(page_lines.get(pg, []), key=lambda l: l['y'])
    for n, x in enumerate(infos):
        r = pymupdf.Rect(x['bbox']) & p.rect
        if r.width * r.height > 0.85 * p.rect.width * p.rect.height: continue   # 整页背景图
        cap = next((l['text'] for l in tl if 0 <= l['y'] - r.y1 <= 40 and len(l['text']) <= 50), '')
        m = CAP.match(cap)
        caption = f"图{m.group(1)}-{m.group(2)} {m.group(3).strip()}" if m else f"{sec['title']}（插图）"
        fname = f"p{pg:03d}-{n+1}.png"
        p.get_pixmap(dpi=150, clip=r + (-4, -4, 4, 4)).save(f"{out}/fig/{fname}")
        figures.append({"file": fname, "caption": caption, "section": sec['code'], "pdf": pg, "printed": label(pg)})
        sec['figs'].append(fname)

title = norm(doc.metadata.get('title') or '').strip()
if not title or len(title) > 60 or len(title) < 2:
    title = re.sub(r'[-_ ]*(v?\d{4,}|zh|cn|en)\b', '', os.path.splitext(os.path.basename(pdf))[0], flags=re.I).replace('-', ' ').strip() or '未命名教材'
book = {"title": title, "audience": "", "chapters": len({s['chapter'] for s in sections}), "pages": N,
        "pageLabel": "printed" if use_printed else "pdf", "method": method}
json.dump(sections, open(f"{out}/sections.json", 'w', encoding='utf-8'), ensure_ascii=False)
json.dump(figures, open(f"{out}/figures.json", 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
json.dump(book, open(f"{out}/book.json", 'w', encoding='utf-8'), ensure_ascii=False)
json.dump([], open(f"{out}/sims.json", 'w', encoding='utf-8'))
json.dump({str(label(p['pdf'])): p['pdf'] for p in pages}, open(f"{out}/printed_to_pdf.json", 'w'))
print(json.dumps({"ok": True, "title": title, "pages": N, "method": method, "chapters": book['chapters'], "sections": len(sections),
                  "chars": sum(len(s['text']) for s in sections), "figures": len(figures), "pageLabel": book['pageLabel']}, ensure_ascii=False))
