// 把教材原有的交互动画嵌入对应知识点的讲义（幂等：已嵌入的不会重复）
require('dotenv').config({ path: '/opt/fl1202/server/.env', quiet: true });
const fs = require('fs');
const { Client } = require('pg');
const [cid, simsJson] = process.argv.slice(2);
const sims = JSON.parse(fs.readFileSync(simsJson, 'utf8'));
const BASE = `/uploads/textbook/${cid}/sims`;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const secNum = c => c.split('.').map(Number);
const before = (a, b) => { const x = secNum(a), y = secNum(b); return x[0] < y[0] || (x[0] === y[0] && x[1] <= y[1]); };

(async () => {
  const db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
  const map = JSON.parse((await db.query(`SELECT data FROM content_cache WHERE "courseId"=$1 AND "nodeId"='__course__' AND type='textbook_map'`, [cid])).rows[0].data);
  const nodeSecs = Object.entries(map).map(([id, m]) => ({ id, codes: m.sections.map(s => s.code) }));
  // sim -> node: exact section match, else same-chapter node with the nearest preceding section
  const plan = {};
  for (const s of sims) {
    let node = nodeSecs.find(n => n.codes.includes(s.section));
    let how = 'exact';
    if (!node) {
      const ch = s.section.split('.')[0];
      const cands = nodeSecs.flatMap(n => n.codes.filter(c => c.split('.')[0] === ch && before(c, s.section)).map(c => ({ n, c })));
      cands.sort((a, b) => secNum(b.c)[1] - secNum(a.c)[1]);
      node = cands[0] && cands[0].n; how = 'nearest';
    }
    if (!node) { console.log('UNPLACED', s.sim, s.section); continue; }
    (plan[node.id] = plan[node.id] || []).push(s);
    console.log(s.sim, s.section, '->', node.id, how);
  }
  let updated = 0;
  for (const [nodeId, list] of Object.entries(plan)) {
    const row = (await db.query(`SELECT data FROM content_cache WHERE "courseId"=$1 AND "nodeId"=$2 AND type='lesson'`, [cid, nodeId])).rows[0];
    if (!row) continue;
    let html = row.data;
    const blocks = list.filter(s => !html.includes(`${BASE}/${s.sim}/main.html`)).map(s =>
      `<h3>动手试一试：${esc(s.title)}（交互动画）</h3>\n<p>${esc(s.desc)}</p>\n` +
      `<iframe src="${BASE}/${s.sim}/main.html" title="${esc(s.title)}" loading="lazy" style="width:100%;height:${s.height}px;border:1px solid #e2e8f0;border-radius:8px"></iframe>\n` +
      `<p style="font-size:0.9em"><a href="${BASE}/${s.sim}/main.html" target="_blank">全屏打开交互动画</a>（来自教材第 ${esc(s.section)} 节）</p>`).join('\n');
    if (!blocks) continue;
    const at = html.search(/<h3>\s*4[.．、]/);
    html = at >= 0 ? html.slice(0, at) + blocks + '\n\n' + html.slice(at) : html + '\n' + blocks;
    await db.query(`UPDATE content_cache SET data=$1 WHERE "courseId"=$2 AND "nodeId"=$3 AND type='lesson'`, [html, cid, nodeId]);
    updated++;
  }
  console.log('lessons updated', updated);
  await db.end();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
