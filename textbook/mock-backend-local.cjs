// 本机手机适配预览用的模拟后台（不连真实服务器）
const http = require('http'), fs = require('fs'), path = require('path');
const [DIST, FIG, SIMS] = process.argv.slice(2);
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.json': 'application/json' };
const nodes = ['云计算的定义', '虚拟化技术', '容器技术', '分布式存储', '分布式计算', '云网络', '云安全', '云平台运维'].map((l, i) => ({ id: 'n' + (i + 1), label: l, description: l + '的教材讲解要点，帮助学员理解核心概念。' }));
const edges = [[1, 2], [2, 3], [2, 4], [4, 5], [2, 6], [6, 7], [3, 8], [5, 8]].map(([a, b]) => ({ source: 'n' + a, target: 'n' + b, relationship: '先修知识' }));
const mk = (id, title, status) => ({ id, title, description: '依照教材全书生成，讲义含教材插图，题目可追溯教材小节。', status, createdAt: Date.now() - 86400000, authorId: 'u_teacher', graphData: { nodes, edges }, rawText: '教材原文……' });
const courses = [mk('c1', '云计算及应用（教材版）', 'ready'), mk('c2', '自然语言处理（教材版）', 'ready'), mk('c3', '人工智能导论（教材版）', 'hidden')];
const lesson = `<h3>1. 为什么学这个？</h3><p>虚拟化是云计算的基石技术。教材第2章以亚马逊案例导入：促销期流量激增可能导致服务器崩溃……这段文字比较长，用来检查手机上的换行和行距是否合适，长长的句子不应该把页面撑出横向滚动条。</p>
<h3>2. 核心内容</h3><p><b>1. 虚拟化体系结构。</b>物理机称为<b>主机</b>，虚拟机称为<b>客户端</b>；运行在两者之间的软件层是<b>虚拟机监视器（VMM/Hypervisor）</b>。</p>
<table border="1"><tr><th>对比项</th><th>虚拟机</th><th>容器</th><th>说明</th></tr><tr><td>虚拟化层次</td><td>硬件级</td><td>操作系统级</td><td>容器共享宿主机内核</td></tr><tr><td>启动速度</td><td>分钟级</td><td>秒级</td><td>镜像体积差异很大</td></tr></table>
<pre><code>docker run -d --name web -p 8080:80 nginx:latest  # 启动一个很长很长的命令行示例，检查代码块横向滚动</code></pre>
<h3>3. 看图理解</h3><p><img src="/mock-fig.png" alt="图2-3 Hypervisor架构" style="max-width:100%;height:auto"></p><p style="text-align:center;color:#64748b;font-size:0.9em">图2-3 Hypervisor架构（教材第46页）</p>
<h3>动手试一试：TF-IDF 计算器（交互动画）</h3><p>选一篇文章，表格会列出每个词的 TF、IDF 和 TF-IDF。</p>
<iframe src="/sims/tfidf-calculator/main.html" title="TF-IDF 计算器" loading="lazy" style="width:100%;height:900px;border:1px solid #e2e8f0;border-radius:8px"></iframe>
<h3>4. 互动小思考</h3><p>1. 全虚拟化和半虚拟化各有什么取舍？</p><h3>5. 学习秘籍</h3><p>先抓一张层次图。详见教材第42—47页。</p>`;
const quiz = Array.from({ length: 10 }, (_, i) => ({ id: 'q' + (i + 1), difficulty: ['Easy', 'Medium', 'Hard'][i % 3], question: `第 ${i + 1} 题：在常见的虚拟化体系结构中，运行在物理机和虚拟机之间、负责管理虚拟机运行的软件层通常称为什么？`, options: ['Hypervisor（虚拟机监视器）', '宿主操作系统', '客户操作系统', 'Docker 守护进程'], correctOptionIndex: 0, explanation: 'Hypervisor 又称虚拟机监视器，位于物理机和虚拟机之间。', sourcePage: 42, sourceQuote: '运行在物理机和虚拟机之间的软件层称为虚拟机监视器', pageInRange: true }));
let progress = {};
const users = [{ id: 'u_admin', name: '管理员', role: 'admin', username: 'admin' }, { id: 'u_teacher', name: '王老师', role: 'teacher', username: 'teacher_wang' }, { id: 'u_stu', name: '张同学', role: 'student', username: 'stu_zhang', className: '人工智能技术应用2026' }];
http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  const json = (o, s = 200) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  const body = () => new Promise(r => { let b = ''; req.on('data', d => b += d); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch (e) { r({}); } }); });
  if (u === '/__reset') { progress = {}; return json({ ok: 1 }); }
  if (u === '/mock-fig.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return fs.createReadStream(FIG).pipe(res); }
  if (u.startsWith('/sims/')) { const f = path.join(SIMS, u.slice(6)); if (fs.existsSync(f)) { res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'text/plain' }); return fs.createReadStream(f).pipe(res); } }
  if (u.startsWith('/api/')) {
    if (u === '/api/health') return json({ status: 'ok' });
    if (u === '/api/auth/me') { try { const t = (req.headers.authorization || '').split(' ')[1]; const pl = JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()); if (pl.stale) return json({ error: 'bad token' }, 403); return json({ user: { id: pl.id, username: pl.id, name: pl.name, role: pl.role, isAnonymous: false } }); } catch (e) { return json({ error: 'bad' }, 403); } }
    if (u === '/api/courses' && req.method === 'GET') return json(courses);
    if (u === '/api/courses' && req.method === 'POST') return body().then(() => json({ message: 'Saved' }));
    let m = u.match(/^\/api\/courses\/(c\d)$/); if (m) return json({ ...courses.find(c => c.id === m[1]), hasPermission: m[1] !== 'c2', permissionLevel: m[1] !== 'c2' ? 'owner' : null });
    if (/^\/api\/courses\/c\d\/permissions$/.test(u)) return json([{ userId: 'u_teacher', name: '王老师', username: 'teacher_wang', permissionLevel: 'owner', role: 'teacher' }]);
    if (u === '/api/settings') return json({ provider: 'deepseek', deepseekApiKey: '********', deepseekModel: 'deepseek-flash' });
    if (u.startsWith('/api/cache/')) { const t = u.split('/').pop(); return json(t === 'lesson' ? { found: true, data: lesson } : t === 'quiz_pool' ? { found: true, data: JSON.stringify(quiz) } : { found: false }); }
    if (u.startsWith('/api/progress/')) return json(progress);
    if (u === '/api/progress') return body().then(b => { progress = { ...progress, ...(b.data || {}) }; json({ message: 'Saved', data: progress }); });
    if (u === '/api/users') return json(users);
    if (u === '/api/classes') return json([{ id: 'k1', name: '人工智能技术应用2026', studentCount: 56 }]);
    if (u.startsWith('/api/classes/')) return json([]);
    if (u === '/api/ai/chat') return json({ result: '这是 AI 导师的预览回答：Hypervisor 位于物理机和虚拟机之间。' });
    if (u === '/api/review/courses') return json(courses.map(c => ({ id: c.id, title: c.title, status: c.status })));
    m = u.match(/^\/api\/review\/(c\d)$/); if (m) return json({ course: courses.find(c => c.id === m[1]), meta: {}, nodes: nodes.map((n, i) => ({ id: n.id, label: n.label, sections: [{ code: '2.' + (i + 1), title: n.label, from: 40 + i * 3, to: 42 + i * 3 }], quizCount: 10, review: i < 2 ? { decision: 'approved' } : null })) });
    m = u.match(/^\/api\/review\/(c\d)\/(n\d)$/); if (m) return json({ map: { sections: [{ code: '2.1', title: '虚拟化的体系结构与类型', from: 42, to: 49 }] }, meta: {}, lesson, quiz, history: [] });
    if (u === '/api/import/jobs') return json([{ id: 'imp1', kind: 'repo', source: 'https://github.com/MingziFu9/xqjys', title: '学前教育史', status: 'running', stage: '生成讲义和题库', progress: 56, message: '已生成 20/45 个知识点', created_at: new Date().toISOString() }, { id: 'imp2', kind: 'pdf', source: '通知.pdf', title: '', status: 'rejected', message: '这是扫描版（图片型）PDF，没有可提取的文字层。', created_at: new Date().toISOString() }]);
    if (u.startsWith('/api/import/textbook/')) return json({ available: true, legacy: true });
    return json({});
  }
  let f = path.join(DIST, u === '/' ? 'index.html' : u);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, 'index.html');
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(4181, () => console.log('mockfull on 4181'));
