"""Generic splitter for the MingziFu9 mkdocs textbooks (one index.md per chapter).
usage: python3 prep_generic.py <repo> <outdir> <site_url>
writes outdir/{sections,figures,mermaids,sims}.json, outdir/fig/*, outdir/book.json
"""
import sys, os, re, json, shutil, base64, urllib.request, time

repo, out, SITE = sys.argv[1], sys.argv[2], sys.argv[3].rstrip('/') + '/'
os.makedirs(f"{out}/fig", exist_ok=True)

def yml(key):
    try:
        for l in open(f"{repo}/course.yml", encoding='utf-8'):
            m = re.match(rf'^{key}:\s*(.+?)\s*(#.*)?$', l)
            if m: return m.group(1).strip().strip('"').strip("'")
    except FileNotFoundError: pass
    return ''

book = {"title": yml('title'), "description": yml('description'), "audience": yml('audience')}
if not book["title"]:
    for l in open(f"{repo}/mkdocs.yml", encoding='utf-8'):
        m = re.match(r'^site_name:\s*(.+)$', l)
        if m: book["title"] = m.group(1).strip().strip('"').strip("'"); break

SKIP = re.compile(r'^(本章|学习目标|情景导入|参考文献|课后练习|思考与练习|拓展阅读|小结|Summary|Concepts Covered|Prerequisites|References|Key Takeaways|Learning Objectives|延伸阅读|习题|练习|实验\s|实训)', re.I)
chdirs = sorted(d for d in os.listdir(f"{repo}/docs/chapters") if re.match(r'^\d{2}-', d) and os.path.exists(f"{repo}/docs/chapters/{d}/index.md"))
sections, figures, mermaids, sims = [], [], [], []

def clean(t):
    t = re.sub(r'```mermaid\n.*?```', '[示意图]', t, flags=re.S)
    t = re.sub(r'<iframe[^>]*>\s*</iframe>', '', t)
    t = re.sub(r'<[^>]+>', '', t)
    t = re.sub(r'!\[[^\]]*\]\([^)]+\)', '', t)
    t = re.sub(r'\[([^\]]+)\]\([^)]+\)(\{[^}]*\})?', r'\1', t)
    t = re.sub(r'\{[#.:][^}]*\}', '', t)
    t = re.sub(r'\n{3,}', '\n\n', t)
    return t.strip()

for idx, d in enumerate(chdirs, start=1):
    m0 = re.match(r'^(\d{2})-', d); chno = int(m0.group(1))
    path = f"{repo}/docs/chapters/{d}"
    md = open(f"{path}/index.md", encoding='utf-8').read()
    md = re.sub(r'^---\n.*?\n---\n', '', md, flags=re.S)
    tm = re.search(r'^#\s+(.+)$', md, re.M)
    chtitle = re.sub(r'\{[^}]*\}', '', tm.group(1)).strip() if tm else d
    url = f"{SITE}chapters/{d}/"
    parts, cur, fence = [], {"h": None, "lines": []}, False
    for line in md.split('\n'):
        if line.strip().startswith('```'):
            fence = not fence
        m = None if fence else re.match(r'^##\s+(.+?)\s*$', line)
        if m:
            parts.append(cur); cur = {"h": m.group(1), "lines": []}
        else:
            cur["lines"].append(line)
    parts.append(cur)
    k = 0
    for p in parts:
        if not p["h"]:
            continue
        h = re.sub(r'\{[^}]*\}', '', p["h"]).strip()
        mnum = re.match(r'^(?:第\s*)?(\d+)(?:\.(\d+))?[.．、\s]\s*(.+)$', h)
        title = mnum.group(3).strip() if mnum else h
        if SKIP.match(title) or SKIP.match(h):
            continue
        body = '\n'.join(p["lines"])
        if len(clean(body)) < 120:
            continue
        k += 1
        code = f"{chno}.{k}"
        # 章内局部编号（如 "## 1. xxx" 下的 "### 1.1 xxx"）改成全书编号，避免与小节编号混淆
        if mnum and mnum.group(2) is None:
            a = int(mnum.group(1)); code = f"{chno}.{a}"
            body = re.sub(rf'^(#{{3,4}})\s+{a}\.(\d+)', lambda x: f"{x.group(1)} {chno}.{a}.{x.group(2)}", body, flags=re.M)
        sec = {"code": code, "chapter": chno, "chapterTitle": chtitle, "title": title, "url": url, "text": "", "figs": []}
        for alt, src in re.findall(r'!\[([^\]]*)\]\(([^)\s]+)', body):
            if src.startswith('http'): continue
            fp = os.path.normpath(os.path.join(path, src))
            if os.path.exists(fp) and os.path.getsize(fp) < 5_000_000:
                fname = f"ch{chno:02d}-{os.path.basename(src)}"
                shutil.copy(fp, f"{out}/fig/{fname}")
                figures.append({"file": fname, "caption": alt or title, "section": code}); sec["figs"].append(fname)
        for mm in re.findall(r'```mermaid\n(.*?)```', body, re.S):
            fname = f"ch{chno:02d}-mermaid-{len(mermaids)+1:02d}.png"
            mermaids.append({"file": fname, "code": mm.strip()})
            figures.append({"file": fname, "caption": f"{code} {title}（示意图）", "section": code}); sec["figs"].append(fname)
        lines = body.split('\n')
        for i, l in enumerate(lines):
            s = re.search(r'<iframe[^>]*src="[^"]*?sims/([^/"]+)/main\.html"[^>]*>', l)
            if not s: continue
            tag = s.group(0)
            hm = re.search(r'height="(\d+)', tag); ttl = re.search(r'title="([^"]+)"', tag)
            desc = ''
            for j in range(i + 1, min(i + 5, len(lines))):
                if lines[j].strip() and not lines[j].strip().startswith('{'):
                    desc = lines[j]; break
            desc = re.sub(r'\[全屏打开\].*$', '', desc); desc = re.sub(r'\*\*交互动画：[^*]+\*\*。?', '', desc)
            desc = re.sub(r'\*\*', '', re.sub(r'\[([^\]]+)\]\([^)]+\)', r'\1', desc)).strip()
            sims.append({"sim": s.group(1), "height": int(hm.group(1)) if hm else 700,
                         "title": ttl.group(1) if ttl else s.group(1), "section": code, "desc": desc})
        sec["text"] = clean(body)
        sections.append(sec)

# render mermaid diagrams
bad = []
for m in mermaids:
    url = 'https://mermaid.ink/img/' + base64.urlsafe_b64encode(m['code'].encode()).decode() + '?type=png&bgColor=FFFFFF&width=900'
    try:
        data = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'textbook-figure-render/1.0'}), timeout=60).read()
        assert data[:4] == b'\x89PNG'
        open(f"{out}/fig/{m['file']}", 'wb').write(data)
    except Exception:
        bad.append(m['file'])
    time.sleep(0.4)
if bad:
    figures = [f for f in figures if f['file'] not in bad]
    for s in sections: s['figs'] = [x for x in s['figs'] if x not in bad]

seen = set(); sims = [s for s in sims if not (s['sim'] in seen or seen.add(s['sim']))]
book["chapters"] = len(chdirs)
for name, obj in [("sections", sections), ("figures", figures), ("mermaids", mermaids), ("sims", sims), ("book", book)]:
    json.dump(obj, open(f"{out}/{name}.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1 if name != 'sections' else None)
print(json.dumps({"title": book["title"], "chapters": len(chdirs), "sections": len(sections), "chars": sum(len(s["text"]) for s in sections),
                  "img": len(figures) - len(mermaids) + len(bad), "mermaid": len(mermaids), "mermaid_bad": len(bad), "sims": len(sims)}, ensure_ascii=False))
