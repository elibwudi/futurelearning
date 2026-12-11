// 手机端学生学习流程 + 管理功能提示 + 电脑端不变 的本机自动检查（模拟后台）
const { chromium } = require('./pw/node_modules/playwright-core');
const EXE = 'C:/Users/admin/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe';
const out = process.argv[2]; const fs = require('fs'); fs.mkdirSync(out, { recursive: true });
const B = 'http://127.0.0.1:4181';
const fakeJwt = (u, extra = {}) => 'x.' + Buffer.from(JSON.stringify({ ...u, exp: Math.floor(Date.now() / 1000) + 3600, ...extra })).toString('base64url') + '.sig';
const user = (role) => ({ id: role === 'student' ? 'u_stu' : role === 'teacher' ? 'u_teacher' : 'u_admin', username: role, name: role === 'student' ? '张同学' : role === 'teacher' ? '王老师' : '管理员', role, isAnonymous: false });
let pass = 0, fail = 0; const ok = (n, c, d) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : ' -> ' + String(JSON.stringify(d)).slice(0, 160))); };
async function open(browser, vp, role) {
  const ctx = await browser.newContext({ viewport: vp, isMobile: vp.width < 768, hasTouch: vp.width < 768 });
  await ctx.addInitScript((u) => { localStorage.setItem('cognitive_map_auth_user', JSON.stringify(u)); localStorage.setItem('cognitive_map_jwt_token', u.__t); }, { ...user(role), __t: fakeJwt(user(role)) });
  const p = await ctx.newPage(); p.on('dialog', d => d.accept()); return { ctx, p };
}
const noOverflow = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
async function enterCourse(p, title) {
  await p.goto(B + '/'); await p.waitForTimeout(1500);
  await p.evaluate((t) => { const h = [...document.querySelectorAll('h3,h2')].find(e => e.textContent.includes(t)); let el = h; for (let i = 0; i < 6 && el; i++) { const b = [...el.querySelectorAll('button')].find(x => x.textContent.includes('进入学习')); if (b) { b.click(); return; } el = el.parentElement; } }, title);
  await p.waitForTimeout(2500);
}
async function clickNode(p, label) {
  await p.evaluate((l) => { const t = [...document.querySelectorAll('svg text')].find(e => e.textContent.trim() === l); (t.closest('g') || t).dispatchEvent(new MouseEvent('click', { bubbles: true })); }, label);
  await p.waitForTimeout(2500);
}
(async () => {
  await fetch(B + '/__reset');
  const browser = await chromium.launch({ executablePath: EXE });
  const phone = { width: 390, height: 844 }, desk = { width: 1366, height: 820 };
  // ---- 手机：学生 ----
  let { ctx, p } = await open(browser, phone, 'student');
  await p.goto(B + '/'); await p.waitForTimeout(1500);
  ok('手机首页无横向溢出', await noOverflow(p)); await p.screenshot({ path: `${out}/phone-1-home.png` });
  await enterCourse(p, '自然语言处理'); await p.waitForTimeout(1500);
  await p.waitForTimeout(1500);
  const fit = await p.evaluate(() => { const s = [...document.querySelectorAll('svg')].sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height - a.getBoundingClientRect().width * a.getBoundingClientRect().height)[0]; const g = s.querySelector(':scope > g'); const r = g.getBoundingClientRect(), q = s.getBoundingClientRect(); return { gw: Math.round(r.width), sw: Math.round(q.width), gh: Math.round(r.height), sh: Math.round(q.height) }; });
  ok('手机图谱自动缩放到适合屏幕（宽或高占可视区 60% 以上且不超出）', fit && (fit.gw > fit.sw * 0.6 || fit.gh > fit.sh * 0.6) && fit.gw <= fit.sw * 1.05 && fit.gh <= fit.sh * 1.05, fit);
  await p.screenshot({ path: `${out}/phone-2-graph.png` });
  await clickNode(p, '云计算的定义');
  ok('讲义已打开', await p.locator('text=为什么学这个').count() > 0);
  ok('讲义页无横向溢出', await noOverflow(p));
  const media = await p.evaluate(() => ({ img: [...document.querySelectorAll('.prose img')].map(i => i.getBoundingClientRect().width), ifr: [...document.querySelectorAll('.prose iframe, iframe')].map(i => i.getBoundingClientRect().width), vw: innerWidth }));
  ok('插图不超出屏幕', media.img.length > 0 && media.img.every(w => w <= media.vw), media);
  ok('交互动画不超出屏幕', media.ifr.length > 0 && media.ifr.every(w => w <= media.vw), media);
  await p.screenshot({ path: `${out}/phone-3-lesson.png` });
  const quizTab = p.locator('button:has-text("测验")').first();
  let clickable = true; await quizTab.click({ timeout: 3000 }).catch(() => { clickable = false; });
  ok('学生能点到“测验”页签', clickable);
  await p.waitForTimeout(800);
  // 进入测验：开始按钮
  const start = p.locator('button:has-text("开始"), button:has-text("测验"), button:has-text("抽取")');
  for (const label of ['开始测验', '开始挑战', '开始', '抽取题目']) { const b = p.locator(`button:has-text("${label}")`).first(); if (await b.count()) { await b.click().catch(() => {}); break; } }
  await p.waitForTimeout(1500);
  ok('测验题目显示', await p.locator('text=第 1 题').count() + await p.locator('text=问题 1').count() > 0);
  await p.screenshot({ path: `${out}/phone-4-quiz.png` });
  // 答 3 题（第一个选项即正确答案）
  for (let i = 0; i < 3; i++) {
    const opt = p.locator('button:has-text("Hypervisor")').first(); if (await opt.count()) await opt.click();
    for (const label of ['提交答案', '确认', '提交']) { const b = p.locator(`button:has-text("${label}")`).first(); if (await b.count()) { await b.click(); break; } }
    await p.waitForTimeout(400);
    for (const label of ['下一题', '查看结果']) { const b = p.locator(`button:has-text("${label}")`).first(); if (await b.count()) { await b.click(); break; } }
    await p.waitForTimeout(400);
  }
  ok('答完显示通过', await p.locator('text=挑战成功').count() > 0);
  await p.screenshot({ path: `${out}/phone-5-quiz-result.png` });
  const mark = p.locator('button:has-text("标记为已掌握")'); if (await mark.count()) { await mark.click(); await p.waitForTimeout(1500); }
  const prog = await (await fetch(B + '/api/progress/u_stu/c2')).json();
  ok('进度：已掌握写入后台', prog.n1 && prog.n1.status === 'MASTERED', prog.n1);
  ok('进度：后续知识点解锁', prog.n2 && prog.n2.status === 'AVAILABLE', prog.n2);
  // AI 导师对话
  await clickNode(p, '虚拟化技术');
  // 手机上对话区收在“提问”按钮后面（手机阅读布局），先点“提问”
  const askBtn = p.locator('nav button:has-text("提问")').first(); if (await askBtn.count()) { await askBtn.click().catch(() => {}); await p.waitForTimeout(600); }
  const chatInput = p.locator('input[placeholder*="问"], textarea[placeholder*="问"]').first();
  if (await chatInput.isVisible().catch(() => false)) { await chatInput.fill('Hypervisor 是什么？'); await chatInput.press('Enter'); await p.waitForTimeout(1500); }
  ok('AI 导师回答显示', await p.locator('text=AI 导师的预览回答').count() > 0);
  const prog2 = await (await fetch(B + '/api/progress/u_stu/c2')).json();
  ok('点开知识点后“学习中”写入后台', prog2.n2 && prog2.n2.status === 'LEARNING', prog2.n2);
  await p.screenshot({ path: `${out}/phone-6-chat.png` });
  // 个人中心 → 提示
  await p.goto(B + '/'); await p.waitForTimeout(1200);
  const me = p.locator('button:has-text("个人中心")').first(); if (await me.count()) { await me.click(); await p.waitForTimeout(600); }
  ok('手机：个人中心显示“请在电脑端操作”', await p.locator('text=请在电脑端操作').count() > 0);
  await ctx.close();
  // ---- 手机：教师 ----
  ({ ctx, p } = await open(browser, phone, 'teacher'));
  await enterCourse(p, '云计算及应用'); await clickNode(p, '云计算的定义');
  clickable = true; await p.locator('button:has-text("测验")').first().click({ timeout: 3000 }).catch(() => { clickable = false; });
  ok('教师在手机上也能点到“测验”页签（编辑按钮不再遮挡）', clickable);
  await p.goto(B + '/'); await p.waitForTimeout(1200);
  ok('手机：老师登录后也按学生界面显示（无“发布新课程”等管理入口）', await p.locator('text=发布新课程').count() === 0 && await p.locator('text=退出管理').count() === 0);
  await p.locator('button:has-text("个人中心")').first().click().catch(() => {}); await p.waitForTimeout(800);
  ok('手机：老师点个人中心显示“请在电脑端操作”', await p.locator('text=请在电脑端操作').count() > 0);
  await p.screenshot({ path: `${out}/phone-7-creator-notice.png` });
  await p.locator('button:has-text("返回")').first().click().catch(() => {}); await p.waitForTimeout(800);
  ok('提示页“返回”回到课程列表', await p.locator('text=课程列表').count() > 0);
  for (const [page, name] of [['/review.html', '教材审核'], ['/import.html', '教材导入'], ['/classadmin.html', '班级管理']]) {
    await p.goto(B + page); await p.waitForTimeout(1000);
    ok(`手机：${name}页显示“请在电脑端操作”`, await p.locator('text=请在电脑端操作').count() > 0);
  }
  await p.screenshot({ path: `${out}/phone-8-review-notice.png` });
  await ctx.close();
  // ---- 电脑：管理功能照常 ----
  ({ ctx, p } = await open(browser, desk, 'teacher'));
  await p.goto(B + '/'); await p.waitForTimeout(1200);
  await p.locator('text=发布新课程').first().click().catch(() => {}); await p.waitForTimeout(800);
  ok('电脑：创建新课程正常打开', await p.locator('text=课程生成方式').count() > 0 && await p.locator('text=请在电脑端操作').count() === 0);
  for (const [page, key] of [['/review.html', '#courseSel'], ['/import.html', '#go']]) {
    await p.goto(B + page); await p.waitForTimeout(1000);
    ok(`电脑：${page} 正常`, await p.locator(key).count() > 0 && await p.locator('text=请在电脑端操作').count() === 0);
  }
  await enterCourse(p, '云计算及应用'); await clickNode(p, '云计算的定义');
  ok('电脑：教师讲义编辑按钮仍显示', await p.locator('label[title*="视"]').count() > 0);
  await p.screenshot({ path: `${out}/desktop-lesson-teacher.png` });
  await ctx.close();
  await browser.close();
  console.log(`\n手机适配检查 通过 ${pass} 项，失败 ${fail} 项`);
})();
