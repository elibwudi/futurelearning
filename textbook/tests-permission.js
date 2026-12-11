// 权限修正测试：对测试实例（端口 3028，同一数据库）发请求；只用 QA 账号和 QA 课程
require('dotenv').config({ path: '/opt/fl1202/server/.env', quiet: true });
const jwt = require('jsonwebtoken');
const BASE = process.argv[2] || 'http://127.0.0.1:3028';
const S = process.env.JWT_SECRET;
const tok = (id, username, role) => jwt.sign({ id, username, name: username, role, isAnonymous: false }, S, { expiresIn: '10m' });
const T = {
  none: null,
  student: tok('qa_mobile_20261109_student', 'qa_mobile_student_20261109', 'student'),
  member: tok('qa_mobile_20261109_teacher', 'qa_mobile_teacher_20261109', 'teacher'),
  author: tok('qa_mobile_20261109_teacher2', 'qa_mobile_teacher2_20261109', 'teacher'),
  admin: tok('qa_mobile_20261109_admin', 'qa_mobile_admin_20261109', 'admin'),
};
const HID = 'qa_mobile_course_20261109_granted';
const VIS = "c1796732598240";
let pass = 0, fail = 0;
async function req(method, path, who, body, isForm) {
  const h = {}; if (T[who]) h.Authorization = 'Bearer ' + T[who];
  let b; if (body && !isForm) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); } else b = body;
  const r = await fetch(BASE + path, { method, headers: h, body: b });
  let j = null; try { j = await r.json(); } catch (e) {}
  return { s: r.status, j };
}
function check(name, ok, detail) { if (ok) pass++; else fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + JSON.stringify(detail).slice(0, 200))); }
(async () => {
  // 1 隐藏课程
  for (const who of ['none', 'student']) {
    let r = await req('GET', `/api/courses/${HID}`, who); check(`隐藏课程详情 ${who} 不可读`, r.s === 404, r);
    r = await req('GET', `/api/cache/${HID}/n1/lesson`, who); check(`隐藏课程讲义 ${who} 不可读`, r.j && r.j.found === false, r);
    r = await req('GET', `/api/courses/${HID}/permissions`, who); check(`授权名单 ${who} 不可读`, r.s === 401 || r.s === 403, r);
  }
  for (const who of ['member', 'author', 'admin']) {
    let r = await req('GET', `/api/courses/${HID}`, who); check(`隐藏课程详情 ${who} 可读`, r.s === 200, r);
    r = await req('GET', `/api/courses/${HID}/permissions`, who); check(`授权名单 ${who} 可读`, r.s === 200, r);
  }
  let r = await req('GET', `/api/cache/${HID}/n1/lesson`, 'author'); check('隐藏课程讲义 教师可读（找到或不存在都返回200）', r.s === 200, r);
  r = await req('GET', `/api/courses/${VIS}`, 'none'); check('已发布课程 未登录可读', r.s === 200 && r.j.title, r);
  r = await req('GET', `/api/cache/${VIS}/c2/lesson`, 'student'); check('已发布课程讲义 学生可读', r.j && r.j.found === true, r);
  r = await req('GET', `/api/cache/${VIS}/c2/quiz_pool`, 'student'); check('已发布课程题库 学生可读且无出处字段', r.j && r.j.found && !/sourcePage/.test(r.j.data), r);
  r = await req('GET', `/api/courses`, 'student'); check('学生课程列表不含隐藏课程', r.s === 200 && !r.j.some(c => c.id === HID), r.s);
  // 2 保存与作者
  const course = (await req('GET', `/api/courses/${HID}`, 'admin')).j;
  const base = { id: HID, title: course.title, description: course.description, rawText: course.rawText, graphData: course.graphData, createdAt: course.createdAt, status: course.status };
  const g2 = JSON.parse(JSON.stringify(course.graphData)); if (g2.nodes[0]) g2.nodes[0].videoUrl = g2.nodes[0].videoUrl || '';
  r = await req('POST', '/api/courses', 'member', { ...base, graphData: g2 }); check('成员保存（结构不变，仅资源字段）允许', r.s === 200, r);
  let after = (await req('GET', `/api/courses/${HID}`, 'admin')).j; check('成员保存后作者不变', after.authorId === course.authorId, { before: course.authorId, after: after.authorId });
  r = await req('POST', '/api/courses', 'member', { ...base, title: base.title + '（改名测试）' }); check('成员改课程名称被拒', r.s === 403, r);
  const g3 = JSON.parse(JSON.stringify(course.graphData)); g3.nodes.push({ id: 'perm_test_node', label: '测试', description: '' });
  r = await req('POST', '/api/courses', 'member', { ...base, graphData: g3 }); check('成员改图谱结构被拒', r.s === 403, r);
  r = await req('POST', '/api/courses', 'member', { ...base, status: 'ready' }); check('成员改状态被拒', r.s === 403, r);
  after = (await req('GET', `/api/courses/${HID}`, 'admin')).j; check('被拒后课程未变化', after.title === course.title && after.status === course.status && after.graphData.nodes.length === course.graphData.nodes.length, after.title);
  r = await req('POST', '/api/courses', 'author', base); check('创建者保存允许', r.s === 200, r);
  r = await req('POST', '/api/courses', 'admin', base); check('管理员保存允许', r.s === 200, r);
  after = (await req('GET', `/api/courses/${HID}`, 'admin')).j; check('管理员保存后作者仍为创建者', after.authorId === course.authorId, after.authorId);
  r = await req('DELETE', `/api/courses/${HID}`, 'member'); check('成员删除课程被拒', r.s === 403, r);
  after = await req('GET', `/api/courses/${HID}`, 'admin'); check('课程仍存在', after.s === 200, after.s);
  // 3 上传
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
  const form = () => { const f = new FormData(); f.append('file', new Blob([png], { type: 'image/png' }), 'perm-test.png'); return f; };
  r = await req('POST', '/api/upload/image', 'student', form(), true); check('学生上传图片被拒', r.s === 403, r);
  r = await req('POST', '/api/upload/image', 'none', form(), true); check('未登录上传被拒', r.s === 401, r);
  r = await req('POST', '/api/upload/image', 'member', form(), true); check('教师上传图片允许', r.s === 200 && r.j.url, r);
  if (r.j && r.j.url) console.log('UPLOADED ' + r.j.url);
  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
})();
