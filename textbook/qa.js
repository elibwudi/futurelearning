// 教材版课程质量检查：讲义/题库完整性、图片与动画路径、题目格式
require('dotenv').config({ path: '/opt/fl1202/server/.env', quiet: true });
const fs = require('fs');
const { Client } = require('pg');
const ROOT = '/opt/fl1202/server/public';
(async () => {
  const db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
  const courses = (await db.query(`SELECT id, title, status, "graphData" FROM courses WHERE title LIKE '%（教材版）' ORDER BY "createdAt"`)).rows;
  const all = [];
  for (const c of courses) {
    const rows = (await db.query(`SELECT "nodeId", type, data FROM content_cache WHERE "courseId"=$1 AND type IN ('lesson','quiz_pool')`, [c.id])).rows;
    const P = []; const add = (n, m) => P.push(`${n}: ${m}`);
    let imgs = 0, frames = 0, qs = 0;
    for (const n of c.graphData.nodes) {
      const L = rows.find(r => r.nodeId === n.id && r.type === 'lesson');
      const Q = rows.find(r => r.nodeId === n.id && r.type === 'quiz_pool');
      if (!L) add(n.label, '缺讲义'); else {
        const h = L.data;
        if (h.replace(/<[^>]+>/g, '').length < 800) add(n.label, '讲义过短');
        if (/\[\[FIG:/.test(h)) add(n.label, '残留图片占位符');
        { const t = h.replace(/<pre[\s\S]*?<\/pre>/g, '').replace(/<code>[\s\S]*?<\/code>/g, '');
          const mm = t.match(/.{0,30}(```|\*\*).{0,30}/); if (mm) add(n.label, '残留Markdown符号: ' + mm[0].replace(/<[^>]+>/g, '')); }
        if (!/核心内容/.test(h)) add(n.label, '缺"核心内容"小节');
        for (const m of h.matchAll(/<img[^>]+src="([^"]+)"/g)) { imgs++; if (m[1].startsWith('/uploads/') && !fs.existsSync(ROOT + m[1])) add(n.label, '图片不存在 ' + m[1]); }
        for (const m of h.matchAll(/<iframe[^>]+src="([^"]+)"/g)) { frames++; if (!fs.existsSync(ROOT + m[1])) add(n.label, '动画不存在 ' + m[1]); }
      }
      if (!Q) { add(n.label, '缺题库'); continue; }
      let arr; try { arr = JSON.parse(Q.data); } catch (e) { add(n.label, '题库JSON损坏'); continue; }
      qs += arr.length;
      if (arr.length < 10) add(n.label, `题目只有${arr.length}道`);
      const seen = new Set();
      arr.forEach(q => {
        const opts = (q.options || []).map(o => String(o).trim());
        if (opts.length !== 4 || opts.some(o => !o) || new Set(opts).size !== 4) add(n.label, `${q.id} 选项异常: ${JSON.stringify(opts)}`);
        if (!(q.correctOptionIndex >= 0 && q.correctOptionIndex < 4)) add(n.label, `${q.id} 答案下标异常`);
        if (seen.has(q.question)) add(n.label, `${q.id} 题目重复`); seen.add(q.question);
        if (!q.sourcePage && !q.sourceSection) add(n.label, `${q.id} 无出处`);
        if (q.pageInRange === false) add(n.label, `${q.id} 出处不在对应小节`);
      });
    }
    all.push({ title: c.title, id: c.id, status: c.status, nodes: c.graphData.nodes.length, imgs, frames, qs, problems: P });
  }
  for (const r of all) {
    console.log(`${r.title}|${r.status}|知识点${r.nodes}|题${r.qs}|图${r.imgs}|动画${r.frames}|问题${r.problems.length}`);
    r.problems.slice(0, 12).forEach(p => console.log('   - ' + p));
  }
  fs.writeFileSync('/opt/fl1202/textbook/qa-report.json', JSON.stringify(all, null, 1));
  await db.end();
})();
