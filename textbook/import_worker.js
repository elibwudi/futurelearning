// 教材导入后台任务：node import_worker.js <jobId>
// 流程：（仓库）下载 → 识别结构 → 解析教材 → 构建知识图谱 → 生成讲义题库 → 嵌入交互动画 → 完成
require('dotenv').config({ path: '/opt/fl1202/server/.env', quiet: true });
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { Client } = require('pg');
const crypto = require('crypto');

const JOB = process.argv[2];
const T = '/opt/fl1202/textbook';
const UP = '/opt/fl1202/server/public/uploads/textbook';
const W = `${T}/imports/${JOB}`;
const MAX_RUNNING = 2;
let db;

const upd = (fields) => {
  const keys = Object.keys(fields);
  return db.query(`UPDATE import_job SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [JOB, ...keys.map(k => fields[k])]);
};
const log = (m) => fs.appendFileSync(`${W}/worker.log`, `${new Date().toISOString()} ${m}\n`);

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: opts.cwd || '/opt/fl1202/server', env: { ...process.env, NODE_PATH: '/opt/fl1202/server/node_modules', GIT_TERMINAL_PROMPT: '0', ...(opts.env || {}) } });
    let out = '';
    const onData = d => { const s = d.toString(); out += s; fs.appendFileSync(`${W}/worker.log`, s); if (opts.onLine) s.split('\n').forEach(opts.onLine); };
    p.stdout.on('data', onData); p.stderr.on('data', onData);
    const timer = opts.timeout ? setTimeout(() => { p.kill('SIGKILL'); out += '\nTIMEOUT'; }, opts.timeout) : null;
    p.on('close', code => { if (timer) clearTimeout(timer); resolve({ code, out }); });
  });
}
const du = (dir) => { let n = 0; const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else n += fs.statSync(f).size; } }; walk(dir); return n; };
const cp = (src, dst) => { fs.mkdirSync(dst, { recursive: true }); for (const e of fs.readdirSync(src, { withFileTypes: true })) { const s = path.join(src, e.name), d = path.join(dst, e.name); if (e.isDirectory()) cp(s, d); else if (!e.name.endsWith('.md')) fs.copyFileSync(s, d); } };

// 大模型接口的常见错误，换成老师看得懂的提示
function aiError(out) {
  if (/HTTP 402|Insufficient Balance|insufficient_balance/i.test(out)) return '大模型账户余额不足（DeepSeek 返回 402）。请管理员充值，或在“系统设置”中更换模型/API Key 后重试。';
  if (/HTTP 401|Authentication|invalid api key|invalid_api_key/i.test(out)) return '大模型 API Key 无效或已过期。请管理员在“系统设置”中更新 API Key 后重试。';
  if (/HTTP 429|rate limit/i.test(out)) return '大模型接口调用过于频繁，请稍后重试。';
  return null;
}
async function fail(status, message) { await upd({ status, message }); log(`${status}: ${message}`); await db.end(); process.exit(0); }

async function main() {
  db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
  const job = (await db.query('SELECT * FROM import_job WHERE id=$1', [JOB])).rows[0];
  if (!job) throw new Error('job not found');
  fs.mkdirSync(W, { recursive: true });
  // 排队：同时最多 MAX_RUNNING 个
  for (;;) {
    const r = (await db.query(`SELECT count(*)::int n FROM import_job WHERE status='running' AND id<>$1 AND updated_at > now() - interval '30 minutes'`, [JOB])).rows[0].n;
    if (r < MAX_RUNNING) break;
    await upd({ status: 'queued', stage: '排队中', message: `前面还有 ${r} 个导入任务` });
    await new Promise(r => setTimeout(r, 15000));
  }
  await upd({ status: 'running', stage: '准备', progress: 2, message: '' });

  // 按教师修剪后的图谱生成全课内容（kind='gen'，source = 'missing' | 'all'）
  if (job.kind === 'gen') {
    const cid = job.course_id, dataDir = job.data_dir;
    if (!cid || !dataDir || !fs.existsSync(`${dataDir}/sections.json`)) return fail('failed', '找不到这门课的教材解析数据，无法按教材生成内容。');
    const c = (await db.query('SELECT title FROM courses WHERE id=$1', [cid])).rows[0];
    if (!c) return fail('failed', '课程不存在。');
    const metaRow = (await db.query(`SELECT data FROM content_cache WHERE "courseId"=$1 AND "nodeId"='__course__' AND type='textbook_meta'`, [cid])).rows[0];
    const meta = metaRow ? JSON.parse(metaRow.data) : {};
    const env = { SITE: meta.siteUrl || '', COURSE_TITLE: c.title.replace(/（教材版）$/, '') };
    await upd({ stage: '为新增知识点对应教材', progress: 5 });
    const r = await run('node', [`${T}/import_generate.js`, cid, dataDir, job.user_id, 'x', 'map'], { env, timeout: 900000 });
    if (r.code !== 0) return fail('failed', aiError(r.out) || '知识点与教材对应失败，请稍后重试。');
    await generateContent(cid, dataDir, job.user_id, env, job.source !== 'all', 10);
    await db.end(); return;
  }

  let pdfPath = null, dataDir = `${W}/data`, kind = null, site = '', repoDir = null;
  if (job.kind === 'repo') {
    await upd({ stage: '下载仓库', progress: 5 });
    repoDir = `${W}/repo`;
    const r = await run('git', ['clone', '--depth', '1', '--single-branch', job.source, repoDir], { timeout: 600000 });
    if (r.code !== 0) return fail('failed', '仓库下载失败：请确认地址正确且仓库是公开的。');
    if (du(repoDir) > 2 * 1024 ** 3) return fail('failed', '仓库超过 2GB，无法导入。');
    const gh = job.source.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
    site = gh ? `https://${gh[1].toLowerCase()}.github.io/${gh[2]}/` : job.source;
    const mk = fs.existsSync(`${repoDir}/mkdocs.yml`) ? fs.readFileSync(`${repoDir}/mkdocs.yml`, 'utf8') : '';
    if (/- "\d+\.\d+ [^"]+": chapters\//.test(mk)) kind = 'web-secfiles';
    else if (fs.existsSync(`${repoDir}/docs/chapters`) && fs.readdirSync(`${repoDir}/docs/chapters`).some(d => /^\d{2}-/.test(d))) kind = 'web-chapters';
    else {
      // 仓库里的 PDF：优先中文版，其次体积最大
      const pdfs = [];
      const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === '.git') continue; const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.pdf$/i.test(e.name)) pdfs.push(f); } };
      walk(repoDir);
      if (!pdfs.length) return fail('failed', '没有识别到教材内容：仓库需要是 mkdocs 教材（docs/chapters 目录），或包含文字版 PDF。');
      pdfs.sort((a, b) => (/(zh|cn|中文)/i.test(path.basename(b)) - /(zh|cn|中文)/i.test(path.basename(a))) || (fs.statSync(b).size - fs.statSync(a).size));
      pdfPath = pdfs[0]; kind = 'pdf';
      log(`repo pdf: ${pdfPath}`);
    }
  } else { pdfPath = `${W}/source.pdf`; kind = 'pdf'; }

  await upd({ stage: '解析教材', progress: 10 });
  let r;
  if (kind === 'pdf') r = await run(`${T}/venv/bin/python`, [`${T}/prep_pdf.py`, pdfPath, dataDir], { timeout: 1800000 });
  else if (kind === 'web-chapters') r = await run('python3', [`${T}/prep_generic.py`, repoDir, dataDir, site], { timeout: 1800000 });
  else r = await run('python3', [`${T}/prep_secfiles.py`, repoDir, dataDir, site], { timeout: 1800000 });
  if (r.code === 3) return fail('rejected', '这是扫描版（图片型）PDF，没有可提取的文字层，平台无法依据教材原文生成内容。请上传文字版 PDF（例如由 Word、WPS 或排版软件直接导出的 PDF）。');
  if (r.code === 4) return fail('failed', '没能识别出教材的章节结构（没有目录书签，也没有明显的章节标题）。');
  if (r.code !== 0) return fail('failed', '教材解析失败。');
  const summary = JSON.parse(r.out.trim().split('\n').filter(l => l.startsWith('{')).pop() || '{}');
  const book = JSON.parse(fs.readFileSync(`${dataDir}/book.json`, 'utf8'));
  const sections = JSON.parse(fs.readFileSync(`${dataDir}/sections.json`, 'utf8'));
  if (sections.length < 5) return fail('failed', `只识别出 ${sections.length} 个小节，教材内容太少或结构无法识别。`);
  const title = (job.title || '').trim() || book.title;
  await upd({ message: `识别到 ${book.chapters} 章 ${sections.length} 节，正文约 ${Math.round(sections.reduce((a, s) => a + s.text.length, 0) / 1000)} 千字，插图 ${summary.figures ?? summary.img ?? 0} 张` });

  // 资源
  const cid = 'c' + Date.now() + String(Math.floor(Math.random() * 10));
  const tok = crypto.randomBytes(8).toString('hex');
  const dst = `${UP}/${cid}`; fs.mkdirSync(dst, { recursive: true });
  if (fs.existsSync(`${dataDir}/fig`)) for (const f of fs.readdirSync(`${dataDir}/fig`)) fs.copyFileSync(`${dataDir}/fig/${f}`, `${dst}/${f}`);
  if (kind === 'pdf') cp(`${dataDir}/page`, `${dst}/pages-${tok}`);
  else fs.copyFileSync(`${dataDir}/sections.json`, `${dst}/sections-${tok}.json`);
  if (repoDir && fs.existsSync(`${repoDir}/docs/sims`)) cp(`${repoDir}/docs/sims`, `${dst}/sims`);

  await upd({ stage: '构建知识图谱', progress: 20 });
  const env = { SITE: site, COURSE_TITLE: title };
  r = await run('node', [`${T}/import_generate.js`, cid, dataDir, job.user_id, tok, 'graph'], { env, timeout: 900000 });
  if (r.code !== 0) return fail('failed', aiError(r.out) || '知识图谱构建失败，请稍后重试。');
  await upd({ course_id: cid, data_dir: dataDir });
  const nodes = (await db.query('SELECT jsonb_array_length("graphData"->\'nodes\') n FROM courses WHERE id=$1', [cid])).rows[0].n;
  if (job.mode === 'graph') {   // 只生成图谱：交给教师修剪，之后在“创建新课程”页点“一键生成全课内容”
    await upd({ status: 'graph_ready', stage: '图谱已生成', progress: 100, message: `知识图谱已生成：${nodes} 个知识点。请根据教学对象修剪图谱，然后点“一键生成全课内容”。` });
    await db.end(); return;
  }
  await generateContent(cid, dataDir, job.user_id, env, false, 25);
  await db.end();
}

async function generateContent(cid, dataDir, userId, env, onlyMissing, startPct) {
  const nodes = (await db.query('SELECT jsonb_array_length("graphData"->\'nodes\') n FROM courses WHERE id=$1', [cid])).rows[0].n;
  await upd({ stage: '生成讲义和题库', progress: startPct, message: `知识图谱 ${nodes} 个知识点，正在依据教材逐个生成讲义和题库` });
  let done = 0, todo = nodes;
  await run('node', [`${T}/import_generate.js`, cid, dataDir, userId, 'x', 'gen'], { env: { ...env, ONLY_MISSING: onlyMissing ? '1' : '0' }, timeout: 7200000,
    onLine: l => {
      const m = l.match(/ gen todo (\d+)/); if (m) todo = Math.max(1, Number(m[1]));
      if (/ ok \{/.test(l)) { done++; upd({ progress: startPct + Math.round(done / todo * (93 - startPct)), message: `已生成 ${done}/${todo} 个知识点` }).catch(() => {}); }
    } });
  const repf = `${dataDir}/report-${cid}.json`;
  const rep = fs.existsSync(repf) ? JSON.parse(fs.readFileSync(repf, 'utf8')) : [];
  const failed = rep.filter(x => x.error).map(x => x.id);
  if (failed.length) {
    await upd({ stage: '重试失败的知识点', progress: 94 });
    await run('node', [`${T}/import_generate.js`, cid, dataDir, userId, 'x', 'gen', ...failed], { env: { ...env, ONLY_MISSING: '0' }, timeout: 1800000 });
  }
  if (fs.existsSync(`${dataDir}/sims.json`) && JSON.parse(fs.readFileSync(`${dataDir}/sims.json`, 'utf8')).length) {
    await upd({ stage: '嵌入交互动画', progress: 97 });
    await run('node', [`${T}/add_sims.js`, cid, `${dataDir}/sims.json`], { timeout: 600000 });
  }
  const st = (await db.query(`SELECT count(*) FILTER (WHERE type='lesson')::int l, count(*) FILTER (WHERE type='quiz_pool')::int q FROM content_cache WHERE "courseId"=$1`, [cid])).rows[0];
  await upd({ status: 'done', stage: '完成', progress: 100, message: `全课内容已生成：${nodes} 个知识点，讲义 ${st.l} 篇、题库 ${st.q} 组。课程处于隐藏状态，请在审核页核对后发布。` });
}

main().catch(async e => {
  try { fs.appendFileSync(`${W}/worker.log`, 'FATAL ' + e.stack + '\n'); await upd({ status: 'failed', message: '导入过程出错：' + e.message.slice(0, 200) }); await db.end(); } catch (x) {}
  process.exit(1);
});
