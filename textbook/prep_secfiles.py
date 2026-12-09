"""ai-literacy: one markdown file per X.Y section. Produce sections.json / figures.json / mermaids.json / sims.json.
usage: python -I prep_ail.py <repo> <outdir>
"""
import sys, os, re, json, shutil
repo, out = sys.argv[1], sys.argv[2]
os.makedirs(f"{out}/fig", exist_ok=True)
SITE = sys.argv[3].rstrip("/") + "/"

sections, figures, mermaids, sims = [], [], [], []
chno, chtitle = 0, ''
for line in open(f"{repo}/mkdocs.yml", encoding="utf-8"):
    m = re.match(r'\s*- "第 (\d+) 章 (.+)":\s*$', line)
    if m:
        chno, chtitle = int(m.group(1)), m.group(2); continue
    m = re.match(r'\s*- "(\d+)\.(\d+) (.+)": chapters/([^/]+)/([^/]+)\.md', line)
    if not m:
        continue
    code = f"{m.group(1)}.{m.group(2)}"; title = m.group(3); d, f = m.group(4), m.group(5)
    path = f"{repo}/docs/chapters/{d}/{f}.md"
    md = open(path, encoding="utf-8").read()
    md = re.sub(r'^---\n.*?\n---\n', '', md, flags=re.S)
    url = f"{SITE}chapters/{d}/{f}/"
    sec = {"code": code, "chapter": int(m.group(1)), "chapterTitle": chtitle, "title": title, "url": url, "text": "", "figs": []}
    # images
    for alt, src in re.findall(r'!\[([^\]]*)\]\(([^)\s]+)', md):
        if src.startswith('http'):
            continue
        p = os.path.normpath(f"{repo}/docs/chapters/{d}/{src}")
        if os.path.exists(p):
            fname = f"ch{chno:02d}-{os.path.basename(src)}"
            shutil.copy(p, f"{out}/fig/{fname}")
            figures.append({"file": fname, "caption": alt or os.path.basename(src), "section": code})
            sec["figs"].append(fname)
    # mermaid
    for mm in re.findall(r'```mermaid\n(.*?)```', md, re.S):
        n = len(mermaids) + 1
        fname = f"ch{chno:02d}-mermaid-{n:02d}.png"
        mermaids.append({"file": fname, "code": mm.strip()})
        figures.append({"file": fname, "caption": f"{code} {title}（示意图）", "section": code})
        sec["figs"].append(fname)
    # sims
    lines = md.split('\n')
    for i, l in enumerate(lines):
        s = re.search(r'<iframe class="sim-frame" src="(?:\.\./)+sims/([^/]+)/main.html" height="(\d+)"[^>]*title="([^"]+)"', l)
        if s:
            desc = ''
            for j in range(i + 1, min(i + 5, len(lines))):
                if lines[j].strip():
                    desc = lines[j]; break
            desc = re.sub(r'\[全屏打开\].*$', '', desc); desc = re.sub(r'\*\*', '', desc).strip()
            sims.append({"sim": s.group(1), "height": int(s.group(2)), "title": s.group(3), "section": code, "desc": desc})
    # text
    t = re.sub(r'```mermaid\n.*?```', '[示意图]', md, flags=re.S)
    t = re.sub(r'<iframe[^>]*></iframe>', '', t)
    t = re.sub(r'<[^>]+>', '', t)
    t = re.sub(r'!\[[^\]]*\]\([^)]+\)', '', t)
    t = re.sub(r'\[([^\]]+)\]\([^)]+\)(\{[^}]*\})?', r'\1', t)
    t = re.sub(r'\{[#.][^}]*\}', '', t)
    t = re.sub(r'\n{3,}', '\n\n', t)
    sec["text"] = t.strip()
    sections.append(sec)

json.dump(sections, open(f"{out}/sections.json", "w", encoding="utf-8"), ensure_ascii=False)
json.dump(figures, open(f"{out}/figures.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
json.dump(mermaids, open(f"{out}/mermaids.json", "w", encoding="utf-8"), ensure_ascii=False)
json.dump(sims, open(f"{out}/sims.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)


# book.json + mermaid
import base64, urllib.request, time
title = ""
for l in open(f"{repo}/mkdocs.yml", encoding="utf-8"):
    m2 = re.match(r'^site_name:\s*(.+)$', l)
    if m2: title = m2.group(1).strip().strip('"').strip("'"); break
bad = []
for mm in mermaids:
    url = 'https://mermaid.ink/img/' + base64.urlsafe_b64encode(mm['code'].encode()).decode() + '?type=png&bgColor=FFFFFF&width=900'
    try:
        data = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'textbook-figure-render/1.0'}), timeout=60).read()
        assert data[1:4] == b'PNG'; open(f"{out}/fig/{mm['file']}", 'wb').write(data)
    except Exception: bad.append(mm['file'])
    time.sleep(0.4)
if bad:
    figures = [f for f in figures if f['file'] not in bad]
    for s in sections: s['figs'] = [x for x in s['figs'] if x not in bad]
    json.dump(sections, open(f"{out}/sections.json", "w", encoding="utf-8"), ensure_ascii=False)
    json.dump(figures, open(f"{out}/figures.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
json.dump({"title": title, "audience": "", "chapters": len({s["chapter"] for s in sections})}, open(f"{out}/book.json", "w", encoding="utf-8"), ensure_ascii=False)

print(json.dumps({"ok": True, "sections": len(sections), "figures": len(figures), "sims": len(sims)}))
