// 上线后正式站点检查（未登录访客，只读）
const { chromium } = require('./pw/node_modules/playwright-core');
const EXE = 'C:/Users/admin/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe';
const B = 'https://8.163.117.26:15500';
let pass = 0, fail = 0; const ok = (n, c, d) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : ' -> ' + String(JSON.stringify(d)).slice(0, 150))); };
(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  for (const [name, vp] of [['手机', { width: 390, height: 844 }], ['电脑', { width: 1366, height: 820 }]]) {
    const ctx = await browser.newContext({ viewport: vp, ignoreHTTPSErrors: true, isMobile: vp.width < 768, hasTouch: vp.width < 768 });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(B + '/'); await p.waitForTimeout(3500);
    ok(`${name}：首页加载新版本`, await p.evaluate(() => [...document.scripts].some(s => s.src.includes('index-BvVJlPB2'))));
    ok(`${name}：课程列表显示`, await p.locator('text=进入学习').count() > 3);
    await p.evaluate(() => { const h = [...document.querySelectorAll('h3,h2')].find(e => e.textContent.includes('云计算及应用（教材版）')); let el = h; for (let i = 0; i < 6 && el; i++) { const b = [...el.querySelectorAll('button')].find(x => x.textContent.includes('进入学习')); if (b) { b.click(); return; } el = el.parentElement; } });
    await p.waitForTimeout(4000);
    const n = await p.evaluate(() => document.querySelectorAll('svg circle').length); ok(`${name}：知识图谱显示（${n} 个节点）`, n > 10);
    if (vp.width < 768) {
      const fit = await p.evaluate(() => { const s = [...document.querySelectorAll('svg')].sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height - a.getBoundingClientRect().width * a.getBoundingClientRect().height)[0]; const r = s.querySelector(':scope > g').getBoundingClientRect(), q = s.getBoundingClientRect(); return { gw: r.width, sw: q.width, gh: r.height, sh: q.height }; });
      ok('手机：图谱自动缩放到屏幕内', (fit.gw > fit.sw * 0.6 || fit.gh > fit.sh * 0.6) && fit.gw <= fit.sw * 1.1, fit);
    }
    await p.evaluate(() => { const t = [...document.querySelectorAll('svg text')].find(e => e.textContent.trim() === '云计算'); (t.closest('g') || t).dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await p.waitForTimeout(4000);
    ok(`${name}：讲义打开`, await p.locator('text=为什么学这个').count() > 0);
    ok(`${name}：页面无横向溢出`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    let clickable = true; await p.locator('button:has-text("测验")').first().click({ timeout: 3000 }).catch(() => { clickable = false; });
    ok(`${name}：能点到“测验”`, clickable);
    await p.screenshot({ path: `live-${vp.width}.png` });
    await p.goto(B + '/review.html'); await p.waitForTimeout(1500);
    const notice = await p.locator('text=请在电脑端操作').count() > 0;
    ok(`${name}：审核页${vp.width < 768 ? '显示电脑端提示' : '不显示电脑端提示'}`, vp.width < 768 ? notice : !notice);
    ok(`${name}：无脚本错误`, errs.length === 0, errs);
    await ctx.close();
  }
  await browser.close();
  console.log(`\n正式站点检查 通过 ${pass} 项，失败 ${fail} 项`);
})();
