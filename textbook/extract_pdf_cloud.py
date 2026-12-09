"""Extract per-page text, figures (raster + vector, located by caption) and page previews from a textbook PDF.
usage: python -I extract.py <pdf> <outdir>
outputs: outdir/pages.json, outdir/figures.json, outdir/fig/*.png, outdir/page/*.jpg
"""
import sys, os, re, json, unicodedata
import pymupdf

pdf, out = sys.argv[1], sys.argv[2]
os.makedirs(f"{out}/fig", exist_ok=True)
os.makedirs(f"{out}/page", exist_ok=True)

MAP = {'ꎬ': '，', 'ꎮ': '。', 'ꎻ': '；', '\U001001B0': '.', '\U001001BA': '', '\U00100170': '·'}

def norm(s):
    for k, v in MAP.items():
        s = s.replace(k, v)
    s = unicodedata.normalize('NFKC', s)
    # NFKC turns Chinese full-width punctuation into ASCII; restore the common ones in Chinese context
    s = s.replace('(', '（').replace(')', '）') if False else s
    return s

doc = pymupdf.open(pdf)
CAP = re.compile(r'^\s*图\s*(\d+)\s*[-－.]\s*(\d+)\s*(.{0,40})$')
pages, figures = [], []

for i, page in enumerate(doc):
    raw = page.get_text()
    text = norm(raw)
    # printed page number: a standalone number in the first or last lines
    lines = [l.strip() for l in text.split('\n') if l.strip()]
    printed = None
    for l in lines[:3] + lines[-3:]:
        if re.fullmatch(r'\d{1,3}', l):
            printed = int(l); break
    pages.append({'pdf': i + 1, 'printed': printed, 'text': text})

    # page preview for the review page
    page.get_pixmap(dpi=60).save(f"{out}/page/p{i+1:03d}.jpg", jpg_quality=70)

    # figures: find caption lines, then the graphic region right above them
    d = page.get_text('dict')
    W = page.rect.width
    text_lines = []
    for b in d['blocks']:
        if b['type'] != 0:
            continue
        for l in b['lines']:
            s = norm(''.join(sp['text'] for sp in l['spans'])).strip()
            if s:
                text_lines.append((pymupdf.Rect(l['bbox']), s))
    graphics = [pymupdf.Rect(x['bbox']) for x in page.get_image_info()]
    for dr in page.get_drawings():
        r = dr['rect']
        if r.width > 3 or r.height > 3:
            graphics.append(pymupdf.Rect(r))
    for rect, s in text_lines:
        m = CAP.match(s)
        if not m or '所示' in s or len(s) > 45:
            continue
        fid = f"{m.group(1)}-{m.group(2)}"
        title = m.group(3).strip()
        # body text lines above the caption: long lines (> 60% width) mark the end of the previous paragraph
        above_body = [r for r, t in text_lines if r.y1 <= rect.y0 + 1 and r.width > 0.6 * (W - 120) and not CAP.match(t)]
        top_limit = max([r.y1 for r in above_body] + [76])
        region = None
        for g in graphics:
            if g.y1 <= rect.y0 + 2 and g.y0 >= top_limit - 2 and g.width < W - 10 and g.height < 700:
                if g.width * g.height < 50 and g.height < 2:
                    continue
                region = g if region is None else region | g
        if region is None or region.height < 25:
            continue
        clip = (region | rect) + (-6, -6, 6, 6)
        clip &= page.rect
        fname = f"fig-{fid}.png"
        if any(f['id'] == fid for f in figures):
            fname = f"fig-{fid}-p{i+1}.png"
        page.get_pixmap(dpi=150, clip=clip).save(f"{out}/fig/{fname}")
        figures.append({'id': fid, 'title': title, 'pdf': i + 1, 'printed': printed, 'file': fname,
                        'w': round(clip.width), 'h': round(clip.height)})

json.dump(pages, open(f"{out}/pages.json", 'w', encoding='utf-8'), ensure_ascii=False)
json.dump(figures, open(f"{out}/figures.json", 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('pages', len(pages), 'figures', len(figures), 'printed-missing', sum(1 for p in pages if p['printed'] is None))
