
// 试点成效数据一键导出:node stats_export.js [天数,默认30]
// 输出 /opt/fl1202/stats/report-<日期>.md 与 .json
const { PrismaClient } = require('/opt/fl1202/server/node_modules/@prisma/client');
const fs = require('fs');
const path = require('path');
const p = new PrismaClient();
const DAYS = parseInt(process.argv[2] || '30', 10);
const since = new Date(Date.now() - DAYS * 24 * 3600 * 1000);

function fmt(d) { return d.toISOString().slice(0, 19).replace('T', ' '); }

(async () => {
  // 1) 用户统计
  const users = await p.user.findMany({ select: { id: true, name: true, role: true, isAnonymous: true } });
  const byRole = {};
  users.forEach(u => { byRole[u.role] = (byRole[u.role] || 0) + 1; });
  const newUsers = -1; // User 表无 createdAt,以窗口内活跃学习者在下方估算

  // 2) 课程与内容
  const courses = await p.course.findMany({ select: { id: true, title: true, status: true } });
  const cacheEntries = await p.contentCache.count();

  // 3) 学习进度统计
  const progress = await p.progress.findMany({ select: { userId: true, courseId: true, data: true, updatedAt: true } });
  let totalMastered = 0, totalLearning = 0, totalNodes = 0;
  const perUser = {};
  progress.forEach(pr => {
    let mastered = 0, nodes = 0;
    try {
      const obj = typeof pr.data === 'string' ? JSON.parse(pr.data) : (pr.data || {});
      Object.values(obj).forEach(v => {
        nodes++;
        if (v && (v.status === 'MASTERED' || v.status === 'mastered')) mastered++;
      });
    } catch (e) {}
    totalMastered += mastered; totalNodes += nodes;
    perUser[pr.userId] = perUser[pr.userId] || { mastered: 0, nodes: 0, courses: 0, last: pr.updatedAt };
    perUser[pr.userId].mastered += mastered;
    perUser[pr.userId].nodes += nodes;
    perUser[pr.userId].courses += 1;
    if (pr.updatedAt > (perUser[pr.userId].last || 0)) perUser[pr.userId].last = pr.updatedAt;
  });
  const activeSince = Object.values(perUser).filter(v => v.last >= since).length;
  const ranked = Object.entries(perUser).map(([uid, v]) => ({ uid, ...v })).sort((a, b) => b.mastered - a.mastered);
  const userName = {};
  users.forEach(u => userName[u.id] = u.name + '(' + u.role + ')');

  // 4) 日志派生指标(AI 答疑次数 / 测验拉取次数)
  let aiCalls = 0, quizFetches = 0, progressPosts = 0;
  try {
    const log = fs.readFileSync('/var/log/fl1202.log', 'utf8');
    log.split('\n').forEach(line => {
      if (line.includes('POST /api/ai/chat')) aiCalls++;
      if (line.includes('/quiz_pool')) quizFetches++;
      if (line.includes('POST /api/progress')) progressPosts++;
    });
  } catch (e) {}

  const report = {
    generatedAt: fmt(new Date()), windowDays: DAYS,
    users: { total: users.length, byRole },
    courses: { total: courses.length, published: courses.filter(c => c.status === 'ready').length },
    content: { aiGeneratedCache: cacheEntries },
    learning: { progressRecords: progress.length, activeLearnersInWindow: activeSince, nodesTracked: totalNodes, nodesMastered: totalMastered },
    logDerived: { aiChatCalls: aiCalls, quizPoolFetches: quizFetches, progressSaves: progressPosts },
    topLearners: ranked.slice(0, 20).map(r => ({ user: userName[r.uid] || r.uid, mastered: r.mastered, nodes: r.nodes, courses: r.courses, lastActive: fmt(new Date(r.last)) })),
  };

  const dir = '/opt/fl1202/stats';
  fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, 'report-' + new Date().toISOString().slice(0, 10));
  fs.writeFileSync(base + '.json', JSON.stringify(report, null, 2));
  const md = [
    '# 试点成效数据报告(' + report.generatedAt + ',统计窗口 ' + DAYS + ' 天)', '',
    '## 总览', '- 用户总数:' + users.length + '(教师 ' + (byRole.teacher||0) + ' / 管理员 ' + (byRole.admin||0) + ' / 学生 ' + (byRole.student||0) + ');窗口内活跃学习者 ' + activeSince + ' 人',
    '- 课程:' + report.courses.total + ' 门(已发布 ' + report.courses.published + ');AI 生成内容缓存:' + cacheEntries + ' 份',
    '- 学习记录:' + progress.length + ' 条;窗口内活跃学习者 ' + activeSince + ' 人;累计掌握节点 ' + totalMastered + ' 个',
    '- 日志累计:AI 答疑调用 ' + aiCalls + ' 次;测验题库拉取 ' + quizFetches + ' 次;进度保存 ' + progressPosts + ' 次', '',
    '## 学习者排行(Top 20)', '| 用户 | 已掌握节点 | 学习节点 | 课程数 | 最近活跃 |', '|---|---|---|---|---|',
    ...report.topLearners.map(r => '| ' + r.user + ' | ' + r.mastered + ' | ' + r.nodes + ' | ' + r.courses + ' | ' + r.lastActive + ' |'),
  ].join('\n');
  fs.writeFileSync(base + '.md', md);
  console.log(md);
  await p.$disconnect();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
