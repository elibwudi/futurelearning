// 教材版课程生成：按教材原文（含插图）为每个知识点生成讲义和题库，题目标注出自教材第几页。
// 用法（在 /opt/fl1202/server 下运行）：
//   node /opt/fl1202/textbook/tb_generate.js <srcCourseId> <newCourseId> <dataDir> <pageTok> [map|gen|all] [nodeId...]
require('dotenv').config({ path: '/opt/fl1202/server/.env' });
const fs = require('fs');
const { Client } = require('pg');

const [srcId, newId, dataDir, pageTok, mode = 'all', ...onlyNodes] = process.argv.slice(2);
const IMG_BASE = `/uploads/textbook/${newId}`;
const LOG = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const pages = JSON.parse(fs.readFileSync(`${dataDir}/pages.json`, 'utf8'));
const figures = JSON.parse(fs.readFileSync(`${dataDir}/figures.json`, 'utf8'));
const clean = t => t.replace(/[ \t　]+/g, ' ').replace(/\n{2,}/g, '\n');

// ---------- sections from headings ----------
function buildSections() {
  const H = /^(\d+)\.(\d+)(?:\.(\d+))?\s+(\S.{1,30})$/;
  const secs = [];
  for (const p of pages) {
    if (p.pdf < 11) continue;
    for (const raw of p.text.split('\n')) {
      const l = raw.trim();
      const m = l.match(H);
      if (!m || l.length > 40) continue;
      const code = m[3] ? `${m[1]}.${m[2]}.${m[3]}` : `${m[1]}.${m[2]}`;
      if (secs.some(s => s.code === code)) continue;
      secs.push({ code, title: m[4].trim(), startPdf: p.pdf });
    }
  }
  secs.sort((a, b) => a.startPdf - b.startPdf);
  secs.forEach((s, i) => { s.endPdf = i + 1 < secs.length ? Math.max(s.startPdf, secs[i + 1].startPdf) : pages.length; });
  return secs;
}
const printedOf = pdf => { const p = pages[pdf - 1]; return p && p.printed != null ? p.printed : pdf - 10; };

// ---------- LLM ----------
let KEY, MODEL;
async function llm(prompt, system, json = false, tries = 3) {
  for (let t = 1; t <= tries; t++) {
    try {
      const r = await fetch('https://api.deepseek.com/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
        body: JSON.stringify({ model: MODEL, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
          temperature: 0.4, response_format: json ? { type: 'json_object' } : undefined, max_tokens: 8000 })
      });
      if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
      const d = await r.json();
      const c = d.choices?.[0]?.message?.content || '';
      if (!c.trim()) throw new Error('empty reply');
      return c;
    } catch (e) { LOG('LLM retry', t, e.message); if (t === tries) throw e; await new Promise(r => setTimeout(r, 3000 * t)); }
  }
}
const parseJson = s => JSON.parse(s.replace(/```json|```/g, '').trim());

// ---------- excerpt for a node ----------
function excerptFor(pdfPages, maxChars = 16000) {
  let out = '', used = [];
  for (const pdf of pdfPages) {
    const p = pages[pdf - 1]; if (!p) continue;
    const block = `\n【教材第${printedOf(pdf)}页】\n${clean(p.text)}`;
    if (out.length + block.length > maxChars) break;
    out += block; used.push(pdf);
  }
  return { text: out, used };
}

function shuffleQuestion(q) {
  const idx = q.options.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  const correct = q.options[q.correctOptionIndex];
  const options = idx.map(i => q.options[i].replace(/^[A-D][.、．:：]\s*/, ''));
  return { ...q, options, correctOptionIndex: options.indexOf(correct.replace(/^[A-D][.、．:：]\s*/, '')) };
}

async function main() {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const s = (await db.query('SELECT provider, "deepseekApiKey", "deepseekModel" FROM settings WHERE id=1')).rows[0];
  KEY = s.deepseekApiKey; MODEL = s.deepseekModel || 'deepseek-flash';
  const src = (await db.query('SELECT * FROM courses WHERE id=$1', [srcId])).rows[0];
  if (!src) throw new Error('source course not found');
  const nodes = src.graphData.nodes;
  const secs = buildSections();
  LOG('sections', secs.length, 'nodes', nodes.length, 'figures', figures.length);

  // ---------- 1) create demo course (hidden) if missing ----------
  const exists = (await db.query('SELECT id FROM courses WHERE id=$1', [newId])).rows[0];
  if (!exists) {
    const fullText = pages.map(p => `--- 教材第 ${printedOf(p.pdf)} 页（PDF 第 ${p.pdf} 页）---\n${clean(p.text)}`).join('\n');
    await db.query(`INSERT INTO courses (id, title, description, "rawText", "graphData", status, "authorId", "createdAt")
                    VALUES ($1,$2,$3,$4,$5,'hidden',$6,now())`,
      [newId, '云计算及应用（教材版·示范）', '依照《云计算及应用》（赵宇丹主编，国家开放大学出版社）全书生成，讲义含教材插图，题目可追溯教材页码。审核通过前仅教师可见。',
       fullText, src.graphData, src.authorId]);
    await db.query(`INSERT INTO course_permissions ("courseId","userId","permissionLevel","grantedBy","grantedAt")
                    SELECT $1,"userId","permissionLevel","grantedBy",now() FROM course_permissions WHERE "courseId"=$2
                    ON CONFLICT DO NOTHING`, [newId, srcId]);
    LOG('created course', newId);
  }

  // ---------- 2) map nodes -> sections ----------
  let map;
  const mapRow = (await db.query(`SELECT data FROM content_cache WHERE "courseId"=$1 AND "nodeId"='__course__' AND type='textbook_map'`, [newId])).rows[0];
  if (mapRow && mode !== 'map') map = JSON.parse(mapRow.data);
  else {
    const secList = secs.map(x => `${x.code} ${x.title}（第${printedOf(x.startPdf)}-${printedOf(x.endPdf)}页）`).join('\n');
    const nodeList = nodes.map(n => `${n.id}: ${n.label}——${(n.description || '').slice(0, 60)}`).join('\n');
    const out = await llm(`下面是教材《云计算及应用》的章节目录（含页码）和课程知识图谱的知识点。请为每个知识点选出教材中讲解它的 1–3 个最相关的小节（用小节编号），优先选最具体的三级小节。\n\n【章节目录】\n${secList}\n\n【知识点】\n${nodeList}\n\n只输出 JSON：{"map": {"知识点id": ["小节编号", ...], ...}}，每个知识点都必须出现。`,
      '你是严谨的课程设计专家，只输出 JSON。', true);
    const m = parseJson(out).map || {};
    map = {};
    for (const n of nodes) {
      const codes = (m[n.id] || []).filter(c => secs.some(x => x.code === c));
      const pdfs = new Set();
      codes.forEach(c => { const x = secs.find(y => y.code === c); for (let p = x.startPdf; p <= x.endPdf; p++) pdfs.add(p); });
      map[n.id] = { sections: codes.map(c => { const x = secs.find(y => y.code === c); return { code: c, title: x.title, from: printedOf(x.startPdf), to: printedOf(x.endPdf) }; }),
                    pdfPages: [...pdfs].sort((a, b) => a - b) };
    }
    await db.query(`INSERT INTO content_cache ("courseId","nodeId",type,data,"createdAt") VALUES ($1,'__course__','textbook_map',$2,now())
                    ON CONFLICT ("courseId","nodeId",type) DO UPDATE SET data=EXCLUDED.data`, [newId, JSON.stringify(map)]);
    const unmapped = nodes.filter(n => !map[n.id].pdfPages.length).map(n => n.label);
    LOG('mapping saved; unmapped:', unmapped.join('、') || '无');
  }
  if (mode === 'map') { await db.end(); return; }

  // ---------- 3) generate per node ----------
  const todo = nodes.filter(n => !onlyNodes.length || onlyNodes.includes(n.id));
  const report = [];
  let cursor = 0;
  async function worker() {
    while (cursor < todo.length) {
      const n = todo[cursor++];
      try { report.push(await genNode(db, n, map[n.id] || { sections: [], pdfPages: [] })); }
      catch (e) { LOG('FAIL', n.id, n.label, e.message); report.push({ id: n.id, label: n.label, error: e.message }); }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  fs.writeFileSync(`${dataDir}/report-${newId}.json`, JSON.stringify(report, null, 1));
  LOG('done', report.filter(r => !r.error).length, 'ok,', report.filter(r => r.error).length, 'failed');
  await db.end();
}

async function genNode(db, n, m) {
  const ex = excerptFor(m.pdfPages);
  if (!ex.text.trim()) throw new Error('no textbook pages mapped');
  const pageSet = new Set(ex.used);
  const figs = figures.filter(f => pageSet.has(f.pdf));
  const figList = figs.map(f => `[[FIG:${f.file}]] 图${f.id} ${f.title}（教材第${f.printed ?? printedOf(f.pdf)}页）`).join('\n') || '（本部分教材无插图）';
  const secTxt = m.sections.map(s => `${s.code} ${s.title}（第${s.from}-${s.to}页）`).join('；');

  // lesson
  const lessonPrompt = `请依据下面的教材原文，讲授知识点「${n.label}」（${n.description || ''}）。对应教材小节：${secTxt}。
硬性要求：
1. 内容必须忠实于教材原文：概念定义、分类、要点、数据、案例都以教材为准，不得编造教材中没有的事实；可以用更通俗的语言解释，可适当补充生活化类比，但类比要明确是帮助理解。
2. 按以下结构输出 HTML（不要输出 Markdown 代码块，不要用 ** 符号）：
<h3>1. 为什么学这个？</h3> 结合教材说明它的意义与在课程中的位置。
<h3>2. 核心内容</h3> 依教材条理讲清定义、组成/分类、特点、原理等，关键词用 <b>。
<h3>3. 看图理解</h3> 如果下面"可用插图"里有与本知识点直接相关的图，挑选 1–3 张，在合适位置单独一行写占位符（原样照抄，如 [[FIG:fig-2-3.png]]），并在占位符后用一两句话解读这张图；若没有相关插图，本节改为"案例与应用"，用教材中的案例。
<h3>4. 互动小思考</h3> 1–2 个启发性问题。
<h3>5. 学习秘籍</h3> 1–2 条掌握建议，并提示"详见教材第X页"。
3. 篇幅 900–1600 字。

【可用插图】
${figList}

【教材原文】${ex.text}`;
  let lesson = await llm(lessonPrompt, '你是一位严谨又善于启发的大学课程导师，讲解严格依据所给教材。只输出 HTML 片段。');
  lesson = lesson.replace(/```html|```/g, '').trim();
  const usedFigs = [];
  lesson = lesson.replace(/\[\[FIG:([^\]]+)\]\]/g, (_, file) => {
    const f = figs.find(x => x.file === file.trim());
    if (!f) return '';
    usedFigs.push(`图${f.id}`);
    return `<p><img src="${IMG_BASE}/${f.file}" alt="图${f.id} ${f.title}" style="max-width:100%;height:auto"></p><p style="text-align:center;color:#64748b;font-size:0.9em">图${f.id} ${f.title}（教材第${f.printed ?? printedOf(f.pdf)}页）</p>`;
  });

  // quiz
  const quizPrompt = `依据下面的教材原文，围绕知识点「${n.label}」出 10 道单项选择题。
要求：
- 题目必须考查教材原文中明确讲到的知识点（定义、分类、特点、对比、原理、教材案例），不能出教材里没有的内容；干扰项要似是而非但明确错误。
- 难度：3 道 Easy（概念识记）、4 道 Medium（理解应用）、3 道 Hard（分析辨析）。
- 每题 4 个选项，选项文字不要带 A/B/C/D 前缀。
- 每题给出依据的教材页码 sourcePage（取原文中"【教材第N页】"标记的 N，只填数字），以及教材原文中能证明答案的一句话 sourceQuote（不超过 60 字，尽量原句摘录）。
- explanation 用学生能看懂的话解释为什么对，不要出现"教材第几页"字样。
只输出 JSON：{"questions":[{"id":"q1","difficulty":"Easy","question":"...","options":["...","...","...","..."],"correctOptionIndex":0,"explanation":"...","sourcePage":12,"sourceQuote":"..."}]}

【教材原文】${ex.text}`;
  const qOut = parseJson(await llm(quizPrompt, '你是严谨的命题教师，题目必须有教材依据。只输出 JSON。', true));
  const printedSet = new Set(ex.used.map(printedOf));
  let qs = (qOut.questions || []).filter(q => q && q.question && Array.isArray(q.options) && q.options.length === 4
      && Number.isInteger(q.correctOptionIndex) && q.correctOptionIndex >= 0 && q.correctOptionIndex < 4)
    .slice(0, 10)
    .map((q, i) => shuffleQuestion({ id: `q${i + 1}`, difficulty: ['Easy', 'Medium', 'Hard'].includes(q.difficulty) ? q.difficulty : 'Medium',
      question: q.question, options: q.options, correctOptionIndex: q.correctOptionIndex, explanation: q.explanation || '',
      sourcePage: Number(q.sourcePage) || null, sourceQuote: (q.sourceQuote || '').slice(0, 80), pageInRange: printedSet.has(Number(q.sourcePage)) }));
  if (qs.length < 6) throw new Error(`only ${qs.length} valid questions`);

  const up = `INSERT INTO content_cache ("courseId","nodeId",type,data,"createdAt") VALUES ($1,$2,$3,$4,now())
              ON CONFLICT ("courseId","nodeId",type) DO UPDATE SET data=EXCLUDED.data, "createdAt"=now()`;
  await db.query(up, [newId, n.id, 'lesson', lesson]);
  await db.query(up, [newId, n.id, 'quiz_pool', JSON.stringify(qs)]);
  const r = { id: n.id, label: n.label, sections: m.sections.map(s => s.code).join(','), pages: `${printedOf(ex.used[0])}-${printedOf(ex.used[ex.used.length - 1])}`,
    lessonChars: lesson.length, figures: usedFigs.join(' '), questions: qs.length, pageOutOfRange: qs.filter(q => !q.pageInRange).length };
  LOG('ok', n.id, n.label, JSON.stringify(r));
  return r;
}

main().catch(e => { console.error('FATAL', e); process.exit(1); });
