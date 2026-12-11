// 登录状态校验与手机学生界面检查
const { chromium } = require('./pw/node_modules/playwright-core');
const EXE = 'C:/Users/admin/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe';
const B = process.argv[2] || 'http://127.0.0.1:4181';
const jwt = (o) => 'x.' + Buffer.from(JSON.stringify(o)).toString('base64url') + '.sig';
const admin = { id: 'u_admin', username: 'admin', name: '管理员', role: 'admin', isAnonymous: false };
const teacher = { id: 'u_teacher', username: 'teacher', name: '王老师', role: 'teacher', isAnonymous: false };
let pass = 0, fail = 0; const ok = (n, c, d) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : ' -> ' + String(JSON.stringify(d)).slice(0, 150))); };
(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const run = async (vp, user, token) => {
    const ctx = await browser.newContext({ viewport: vp, isMobile: vp.width < 768, hasTouch: vp.width < 768, ignoreHTTPSErrors: true });
    if (user) await ctx.addInitScript(([u, t]) => { if (!sessionStorage.getItem('__init')) { sessionStorage.setItem('__init', '1'); localStorage.setItem('cognitive_map_auth_user', JSON.stringify(u)); localStorage.setItem('cognitive_map_jwt_token', t); } }, [user, token]);
    const p = await ctx.newPage(); await p.goto(B + '/'); await p.waitForTimeout(2500);
    const r = { text: await p.evaluate(() => document.body.innerText), ls: await p.evaluate(() => [localStorage.getItem('cognitive_map_auth_user'), localStorage.getItem('cognitive_map_jwt_token')]) };
    await ctx.close(); return r;
  };
  const phone = { width: 390, height: 844 }, desk = { width: 1366, height: 820 };
  const future = Math.floor(Date.now() / 1000) + 3600, past = Math.floor(Date.now() / 1000) - 60;
  let r = await run(phone, admin, jwt({ ...admin, exp: future, stale: true }));
  ok('手机：残留管理员信息+无效令牌 → 学生界面', !/系统管理员|退出管理|系统设置|创建新课程/.test(r.text) && /课程列表/.test(r.text), r.text.slice(0, 120));
  ok('手机：残留登录信息已清除', r.ls[0] === null && r.ls[1] === null, r.ls);
  r = await run(desk, admin, jwt({ ...admin, exp: past }));
  ok('电脑：令牌已过期 → 学生界面并清除', !/系统管理员|退出管理/.test(r.text) && r.ls[1] === null, r.text.slice(0, 120));
  r = await run(desk, admin, jwt({ ...admin, exp: future, stale: true }));
  ok('电脑：令牌无效（后台拒绝）→ 学生界面并清除', !/系统管理员|退出管理/.test(r.text) && r.ls[1] === null, r.text.slice(0, 120));
  r = await run(desk, teacher, jwt({ ...teacher, exp: future }));
  ok('电脑：老师有效登录 → 老师界面照常', /教师后台|退出管理/.test(r.text) && /发布新课程|创建新课程/.test(r.text), r.text.slice(0, 160));
  r = await run(phone, teacher, jwt({ ...teacher, exp: future }));
  ok('手机：老师有效登录 → 按学生界面显示，无管理按钮', !/教师后台|退出管理|系统设置|发布新课程|我是老师/.test(r.text) && /课程列表/.test(r.text), r.text.slice(0, 160));
  ok('手机：不显示隐藏课程', !/人工智能导论（教材版）/.test(r.text), null);
  ok('手机：登录信息保留（只是显示为学生）', r.ls[1] !== null, r.ls);
  r = await run(phone, null, null);
  ok('手机：未登录新访客 → 学生界面，不显示“我是老师”', /课程列表/.test(r.text) && !/我是老师/.test(r.text), r.text.slice(0, 120));
  r = await run(desk, null, null);
  ok('电脑：未登录新访客 → 显示“我是老师”入口', /我是老师/.test(r.text), r.text.slice(0, 120));
  await browser.close();
  console.log(`\n登录状态检查 通过 ${pass} 项，失败 ${fail} 项`);
})();
