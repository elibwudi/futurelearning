// 教材导入生成（PDF 或网站/仓库版）：env SITE（可空）、COURSE_TITLE
// 用法：node import_generate.js <newCourseId> <dataDir> <authorUserId> <tok> graph|gen [nodeId...]
require('dotenv').config({ path: '/opt/fl1202/server/.env', quiet: true });
const fs = require('fs');
const { Client } = require('pg');

const [newId, dataDir, authorId, secTok, mode, ...onlyNodes] = process.argv.slice(2);
const IMG_BASE = `/uploads/textbook/${newId}`;
const SITE = process.env.SITE;
const COURSE = process.env.COURSE_TITLE;
const LOG = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sections = JSON.parse(fs.readFileSync(`${dataDir}/sections.json`, 'utf8'));
const figures = JSON.parse(fs.readFileSync(`${dataDir}/figures.json`, 'utf8'));
const secBy = Object.fromEntries(sections.map(s => [s.code, s]));
const BOOK = JSON.parse(fs.readFileSync(`${dataDir}/book.json`, 'utf8'));
const CH = BOOK.chapters; const NT = Math.max(Math.min(36, sections.length), Math.min(50, CH * 4, sections.length));
const PDF = !!BOOK.pageLabel;
const P2P = PDF ? JSON.parse(fs.readFileSync(`${dataDir}/printed_to_pdf.json`, 'utf8')) : null;

let KEY, MODEL;
async function llm(prompt, system, json = false, tries = 3, maxTokens = 8000) {
  for (let t = 1; t <= tries; t++) {
    try {
      const r = await fetch('https://api.deepseek.com/chat/completions', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
        body: JSON.stringify({ model: MODEL, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
          temperature: 0.4, response_format: json ? { type: "json_object" } : undefined, max_tokens: maxTokens })
      });
      if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
      const c = (await r.json()).choices?.[0]?.message?.content || '';
      if (!c.trim()) throw new Error('empty reply');
      return c;
    } catch (e) { LOG('LLM retry', t, e.message); if (t === tries) throw e; await new Promise(r => setTimeout(r, 3000 * t)); }
  }
}
const parseJson = s => JSON.parse(s.replace(/```json|```/g, '').trim());

function shuffleQuestion(q) {
  const strip = o => String(o).replace(/^[A-D][.、．:：]\s*/, '');
  const correct = strip(q.options[q.correctOptionIndex]);
  const options = q.options.map(strip);
  for (let i = options.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [options[i], options[j]] = [options[j], options[i]]; }
  return { ...q, options, correctOptionIndex: options.indexOf(correct) };
}

function excerpt(codes, max = 16000) {
  let out = '';
  for (const c of codes) {
    const s = secBy[c]; if (!s) continue;
    const block = `\n【第${s.chapter}章 ${s.code} ${s.title}】\n${s.text}`;
    out += block.length + out.length > max ? block.slice(0, Math.max(0, max - out.length)) : block;
    if (out.length >= max) break;
  }
  return out;
}

async function main() {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const s = (await db.query('SELECT "deepseekApiKey", "deepseekModel" FROM settings WHERE id=1')).rows[0];
  KEY = s.deepseekApiKey; MODEL = s.deepseekModel || 'deepseek-flash';

  if (mode === 'graph') {
    const exists = (await db.query('SELECT id FROM courses WHERE id=$1', [newId])).rows[0];
    if (exists) throw new Error('course already exists; refusing to rebuild graph');
    const secList = sections.map(x => `${x.code} ${x.title}（${x.text.length}字）`).join('\n');
    const out = await llm(`下面是教材《${BOOK.title}》（${CH} 章；读者：${BOOK.audience || '成人教育专科学生'}）的全部小节目录。请为它构建课程知识图谱：
1. 提取 ${NT - 3}–${NT + 3} 个核心知识点（节点），覆盖全部 ${CH} 章，每章 3–6 个；label 简练（2–12 字），description 一句话（30–60 字），措辞以教材为准。
2. 每个知识点注明它对应的 1–3 个小节编号 sections（只能用下面列出的编号）。
3. 边只表示"先修关系"：source 是必须先学的知识点，target 是后学的知识点；每个知识点（除第一个）至少有 1 条入边；不得出现环；边数 ${NT + 5}–${NT + 25} 条。
只输出 JSON：{"nodes":[{"id":"n1","label":"...","description":"...","sections":["1.1"]}],"edges":[{"source":"n1","target":"n2"}]}

【小节目录】
${secList}`, `你是资深的课程架构师，熟悉《${COURSE}》课程教学。只输出 JSON。`, true, 3, 32000);
    const g = parseJson(out);
    const nodes = (g.nodes || []).filter(n => n.id && n.label).map(n => ({ id: String(n.id), label: n.label, description: n.description || '',
      sections: (n.sections || []).filter(c => secBy[c]) }));
    const ids = new Set(nodes.map(n => n.id));
    // keep only edges between known nodes, drop cycles (keep edge only if it doesn't create a path target->source)
    const adj = new Map(nodes.map(n => [n.id, []]));
    const reach = (a, b) => { const st = [a], seen = new Set(); while (st.length) { const x = st.pop(); if (x === b) return true; if (seen.has(x)) continue; seen.add(x); st.push(...adj.get(x)); } return false; };
    const edges = [];
    for (const e of g.edges || []) {
      const a = String(e.source), b = String(e.target);
      if (!ids.has(a) || !ids.has(b) || a === b || reach(b, a) || edges.some(x => x.source === a && x.target === b)) continue;
      adj.get(a).push(b); edges.push({ source: a, target: b, relationship: '先修知识' });
    }
    const graph = { nodes: nodes.map(({ sections, ...n }) => n), edges };
    const map = Object.fromEntries(nodes.map(n => [n.id, { sections: n.sections.map(c => (Object.assign({ code: c, title: secBy[c].title, chapter: secBy[c].chapter, url: secBy[c].url }, PDF ? { from: secBy[c].from, to: secBy[c].to } : {}))) }]));
    const author = authorId;
    const fullText = sections.map(x => `--- 第${x.chapter}章 ${x.code} ${x.title} ---\n${x.text}`).join('\n');
    await db.query(`INSERT INTO courses (id,title,description,"rawText","graphData",status,"authorId","createdAt") VALUES ($1,$2,$3,$4,$5,'hidden',$6,now())`,
      [newId, `${COURSE}（教材版）`, PDF ? `依照《${BOOK.title}》（PDF 教材，教师导入）全书生成，讲义含教材插图，题目可追溯教材页码。审核通过前仅教师可见。` : `依照《${BOOK.title}》（${SITE}）全书生成，讲义含教材插图，题目可追溯教材小节。审核通过前仅教师可见。`, fullText, graph, author]);
    const up = `INSERT INTO content_cache ("courseId","nodeId",type,data,"createdAt") VALUES ($1,'__course__',$2,$3,now())
                ON CONFLICT ("courseId","nodeId",type) DO UPDATE SET data=EXCLUDED.data`;
    await db.query(up, [newId, 'textbook_map', JSON.stringify(map)]);
    await db.query(up, [newId, 'textbook_meta', JSON.stringify(PDF ? { sourceType: 'pdf', pageBase: `${IMG_BASE}/pages-${secTok}`, printedToPdf: P2P, textbook: `《${BOOK.title}》`, pageLabel: BOOK.pageLabel } : { sourceType: 'web', siteUrl: SITE, sectionsUrl: `${IMG_BASE}/sections-${secTok}.json`, textbook: `《${BOOK.title}》（网站版）` })]);
    const noSec = nodes.filter(n => !n.sections.length).map(n => n.label);
    const noIn = nodes.slice(1).filter(n => !edges.some(e => e.target === n.id)).map(n => n.label);
    LOG('graph', nodes.length, 'nodes', edges.length, 'edges; no-section:', noSec.join('、') || '无', '; no-prereq:', noIn.join('、') || '无');
    nodes.forEach(n => LOG(' ', n.id, n.label, n.sections.join(',')));
    await db.end(); return;
  }

  // ---------- map：教师修剪图谱后，为没有对应教材小节的知识点（新增或改名）补对应关系 ----------
  if (mode === 'map') {
    const course = (await db.query('SELECT "graphData" FROM courses WHERE id=$1', [newId])).rows[0];
    const graph = typeof course.graphData === 'string' ? JSON.parse(course.graphData) : course.graphData;
    const mapRow = (await db.query(`SELECT data FROM content_cache WHERE "courseId"=$1 AND "nodeId"='__course__' AND type='textbook_map'`, [newId])).rows[0];
    const map = mapRow ? JSON.parse(mapRow.data) : {};
    const need = graph.nodes.filter(n => !map[n.id] || !(map[n.id].sections || []).length);
    if (need.length) {
      const secList = sections.map(x => `${x.code} ${x.title}`).join('\n');
      const out = await llm(`下面是教材《${BOOK.title}》的小节目录，以及课程知识图谱中尚未对应教材的知识点。请为每个知识点选出教材中讲解它的 1–3 个最相关小节编号（只能用目录里的编号）。
只输出 JSON：{"map":{"知识点id":["小节编号"]}}

【小节目录】
${secList}

【知识点】
${need.map(n => `${n.id}: ${n.label}——${(n.description || '').slice(0, 80)}`).join('\n')}`, '你是严谨的课程设计专家，只输出 JSON。', true, 3, 16000);
      const m = parseJson(out).map || {};
      for (const n of need) {
        const codes = (m[n.id] || []).filter(c => secBy[c]);
        map[n.id] = { sections: codes.map(c => Object.assign({ code: c, title: secBy[c].title, chapter: secBy[c].chapter, url: secBy[c].url }, PDF ? { from: secBy[c].from, to: secBy[c].to } : {})) };
      }
      await db.query(`INSERT INTO content_cache ("courseId","nodeId",type,data,"createdAt") VALUES ($1,'__course__','textbook_map',$2,now())
                      ON CONFLICT ("courseId","nodeId",type) DO UPDATE SET data=EXCLUDED.data`, [newId, JSON.stringify(map)]);
    }
    LOG('map', 'mapped', need.length, 'new nodes:', need.map(n => n.label).join('、') || '无');
    await db.end(); return;
  }

  // ---------- gen ----------
  const course = (await db.query('SELECT "graphData" FROM courses WHERE id=$1', [newId])).rows[0];
  const map = JSON.parse((await db.query(`SELECT data FROM content_cache WHERE "courseId"=$1 AND "nodeId"='__course__' AND type='textbook_map'`, [newId])).rows[0].data);
  let todo = (typeof course.graphData === 'string' ? JSON.parse(course.graphData) : course.graphData).nodes.filter(n => !onlyNodes.length || onlyNodes.includes(n.id));
  if (process.env.ONLY_MISSING === '1') {   // 只为还没有讲义或题库的知识点生成，不覆盖已有内容（含教师修改过的）
    const have = (await db.query(`SELECT "nodeId", count(*)::int c FROM content_cache WHERE "courseId"=$1 AND type IN ('lesson','quiz_pool') GROUP BY 1`, [newId])).rows;
    const full = new Set(have.filter(r => r.c >= 2).map(r => r.nodeId));
    todo = todo.filter(n => !full.has(n.id));
  }
  LOG('gen', 'todo', todo.length);
  const report = []; let cursor = 0;
  const worker = async () => { while (cursor < todo.length) { const n = todo[cursor++];
    try { report.push(await genNode(db, n, map[n.id] || { sections: [] })); } catch (e) { LOG('FAIL', n.id, n.label, e.message); report.push({ id: n.id, label: n.label, error: e.message }); } } };
  await Promise.all([worker(), worker(), worker(), worker()]);
  fs.writeFileSync(`${dataDir}/report-${newId}.json`, JSON.stringify(report, null, 1));
  LOG('done', report.filter(r => !r.error).length, 'ok,', report.filter(r => r.error).length, 'failed');
  await db.end();
}

async function genNode(db, n, m) {
  const codes = m.sections.map(s => s.code);
  const text = excerpt(codes);
  if (!text.trim()) throw new Error('no sections mapped');
  const figs = figures.filter(f => codes.includes(f.section));
  const figList = figs.map(f => `[[FIG:${f.file}]] ${f.caption}（${f.section} 节）`).join('\n') || '（本部分无插图）';
  const secTxt = m.sections.map(s => `第${s.chapter}章 ${s.code} ${s.title}`).join('；');

  let lesson = await llm(`请依据下面的教材原文，讲授知识点「${n.label}」（${n.description || ''}）。对应教材：${secTxt}。
硬性要求：
1. 内容必须忠实于教材原文：概念、方法步骤、公式、例子、工具和数据都以教材为准，不得编造教材中没有的事实；可以换更通俗的说法，可适当用生活化类比帮助理解。
2. 如果教材中有简短的 Python 示例代码与本知识点直接相关，可保留 1 段（用 <pre><code> 包裹，控制在 15 行内）。
3. 按以下结构输出 HTML（不要输出 Markdown 代码块标记，不要用 ** 符号）：
<h3>1. 为什么学这个？</h3> 结合教材中的情景和实例说明意义；读者是成人教育专科学生，多为在职学习者，语言要通俗。
<h3>2. 核心内容</h3> 依教材条理讲清定义、原理、方法、优缺点，关键词用 <b>。
<h3>3. 看图理解</h3> 如果下面"可用插图"里有与本知识点直接相关的图，挑选 1–3 张，在合适位置单独一行写占位符（原样照抄，如 [[FIG:ch05-mermaid-08.png]]），并用一两句话解读；没有相关插图时本节改为"例子演示"，用教材中的例子。
<h3>4. 互动小思考</h3> 1–2 个启发性问题。
<h3>5. 学习秘籍</h3> 1–2 条掌握建议，并提示${PDF ? '"详见教材第X页"（页码取原文中【教材第N页】标记）' : '"详见教材第X章 X.X 节"'}。
4. 篇幅 900–1600 字。

【可用插图】
${figList}

【教材原文】${text}`, `你是一位严谨又善于启发的《${COURSE}》课程导师，讲解严格依据所给教材。只输出 HTML 片段。`);
  lesson = lesson.replace(/```html|```/g, '').trim();
  const used = [];
  lesson = lesson.replace(/\[\[FIG:([^\]]+)\]\]/g, (_, file) => {
    const f = figs.find(x => x.file === file.trim()); if (!f) return '';
    used.push(f.file);
    return `<p><img src="${IMG_BASE}/${f.file}" alt="${f.caption}" style="max-width:100%;height:auto"></p><p style="text-align:center;color:#64748b;font-size:0.9em">${f.caption}（${PDF ? `教材第${f.printed}页` : `教材 ${f.section} 节`}）</p>`;
  });

  const qOut = parseJson(await llm(`依据下面的教材原文，围绕知识点「${n.label}」出 10 道单项选择题。
要求：
- 题目必须考查教材原文中明确讲到的内容（概念、原理、方法步骤、对比、教材中的例子和计算），不能出教材里没有的内容；干扰项似是而非但明确错误；计算题的数字必须能由教材方法算出。
- 难度：3 道 Easy（概念识记）、4 道 Medium（理解应用）、3 道 Hard（分析辨析）。
- 每题 4 个选项，选项不要带 A/B/C/D 前缀。
${PDF ? '- 每题给出依据的教材页码 sourcePage（取原文中【教材第N页】标记里的 N，只填数字），以及教材原文中能证明答案的一句话 sourceQuote（不超过 60 字，尽量原句摘录）。' : '- 每题给出依据的教材小节编号 sourceSection（取原文中【第N章 X.X ...】标记里的 X.X，或更细的 X.X.X），以及教材原文中能证明答案的一句话 sourceQuote（不超过 60 字，尽量原句摘录）。'}
- explanation 用学生能看懂的话解释为什么对，不要出现"教材第几页/第几节"字样。
只输出 JSON：{"questions":[{"id":"q1","difficulty":"Easy","question":"...","options":["...","...","...","..."],"correctOptionIndex":0,"explanation":"...",${PDF ? '"sourcePage":12' : '"sourceSection":"5.4"'},"sourceQuote":"..."}]}

【教材原文】${text}`, '你是严谨的命题教师，题目必须有教材依据。只输出 JSON。', true));
  const qs = (qOut.questions || []).filter(q => q && q.question && Array.isArray(q.options) && q.options.length === 4 && new Set(q.options.map(o => String(o).trim())).size === 4
      && Number.isInteger(q.correctOptionIndex) && q.correctOptionIndex >= 0 && q.correctOptionIndex < 4).slice(0, 10)
    .map((q, i) => {
      const sec = String(q.sourceSection || '');
      const top = sec.split('.').slice(0, 2).join('.');
      const base = { id: `q${i + 1}`, difficulty: ['Easy', 'Medium', 'Hard'].includes(q.difficulty) ? q.difficulty : 'Medium',
        question: q.question, options: q.options, correctOptionIndex: q.correctOptionIndex, explanation: q.explanation || '', sourceQuote: String(q.sourceQuote || '').slice(0, 80) };
      if (PDF) { const pg = Number(q.sourcePage) || null;
        return shuffleQuestion({ ...base, sourcePage: pg, pageInRange: !!pg && m.sections.some(s => pg >= s.from && pg <= s.to) }); }
      return shuffleQuestion({ ...base, sourceSection: sec, sourceTitle: secBy[top] ? `第${secBy[top].chapter}章 ${top} ${secBy[top].title}` : '', pageInRange: codes.includes(top) });
    });
  if (qs.length < 6) throw new Error(`only ${qs.length} valid questions`);
  const up = `INSERT INTO content_cache ("courseId","nodeId",type,data,"createdAt") VALUES ($1,$2,$3,$4,now())
              ON CONFLICT ("courseId","nodeId",type) DO UPDATE SET data=EXCLUDED.data, "createdAt"=now()`;
  await db.query(up, [newId, n.id, 'lesson', lesson]);
  await db.query(up, [newId, n.id, 'quiz_pool', JSON.stringify(qs)]);
  const r = { id: n.id, label: n.label, sections: codes.join(','), lessonChars: lesson.length, figures: used.length, questions: qs.length, outOfRange: qs.filter(q => !q.pageInRange).length };
  LOG('ok', JSON.stringify(r));
  return r;
}

main().catch(e => { console.error('FATAL', e); process.exit(1); });
