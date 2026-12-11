// 进度合并测试：QA 学生在已发布课程上的进度；测试前读出原值，测试后恢复
require('dotenv').config({ path: '/opt/fl1202/server/.env', quiet: true });
const jwt = require('jsonwebtoken');
const B = process.argv[2] || 'http://127.0.0.1:3028', S = process.env.JWT_SECRET;
const { Client } = require('pg');
const U = 'qa_mobile_20261109_student', C = 'c1796732598240';
const t1 = jwt.sign({ id: U, username: U, name: U, role: 'student', isAnonymous: false }, S, { expiresIn: '10m' });
const t2 = jwt.sign({ id: U, username: U, name: U, role: 'student', isAnonymous: false, jti: 'phone' }, S, { expiresIn: '10m' });
const other = jwt.sign({ id: 'qa_mobile_20261109_student2', username: 'x', name: 'x', role: 'student', isAnonymous: false }, S, { expiresIn: '10m' });
let p = 0, f = 0; const ok = (n, c, d) => { c ? p++ : f++; console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : ' -> ' + JSON.stringify(d).slice(0, 200))); };
const save = async (t, data) => { const r = await fetch(B + '/api/progress', { method: 'POST', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: U, courseId: C, data }) }); return { s: r.status, j: await r.json().catch(() => null) }; };
const load = async () => (await (await fetch(`${B}/api/progress/${U}/${C}`, { headers: { Authorization: 'Bearer ' + t1 } })).json());
(async () => {
  const db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
  const orig = (await db.query('SELECT data FROM progress WHERE "userId"=$1 AND "courseId"=$2', [U, C])).rows[0];
  try {
    await db.query('DELETE FROM progress WHERE "userId"=$1 AND "courseId"=$2', [U, C]);
    const init = { a: { status: 'AVAILABLE', attempts: 0 }, b: { status: 'AVAILABLE', attempts: 0 }, c: { status: 'LOCKED', attempts: 0 }, d: { status: 'AVAILABLE', attempts: 0 } };
    let r = await save(t1, init); ok('首次保存', r.s === 200 && r.j.data, r);
    // 电脑掌握 a，手机掌握 b，同时提交（各自带着对方节点的旧状态）
    const pc = { ...init, a: { status: 'MASTERED', attempts: 1 } }, phone = { ...init, b: { status: 'MASTERED', attempts: 1 } };
    for (let k = 0; k < 5; k++) {
      await save(t1, init); // 不会降级，仅用于制造并发
      await Promise.all([save(t1, pc), save(t2, phone)]);
    }
    let d = await load(); ok('两端同时保存：a、b 都是已掌握（不互相覆盖）', d.a.status === 'MASTERED' && d.b.status === 'MASTERED', d);
    r = await save(t1, { ...init, d: { status: 'LEARNING', attempts: 0 } }); d = await load(); ok('“学习中”存入数据库', d.d.status === 'LEARNING', d.d);
    ok('保存后返回合并结果', r.j && r.j.data && r.j.data.a.status === 'MASTERED', r.j);
    await save(t2, { ...init }); d = await load(); ok('旧的“可学习”不覆盖“学习中/已掌握”', d.d.status === 'LEARNING' && d.a.status === 'MASTERED', d);
    await save(t2, { ...init, a: { status: 'LEARNING', attempts: 0 } }); d = await load(); ok('旧的“学习中”不覆盖“已掌握”', d.a.status === 'MASTERED', d.a);
    await save(t1, { ...init, b: { status: 'REMEDIATION', attempts: 2 } }); d = await load(); ok('测验失败可从已掌握转为需复习', d.b.status === 'REMEDIATION' && d.b.attempts === 2, d.b);
    await save(t1, { ...init, b: { status: 'MASTERED', attempts: 0 } }); d = await load(); ok('次数取较大值', d.b.status === 'MASTERED' && d.b.attempts === 2, d.b);
    await save(t1, { ...init, c: { status: 'AVAILABLE', attempts: 0 } }); d = await load(); ok('解锁（未解锁→可学习）生效', d.c.status === 'AVAILABLE', d.c);
    r = await fetch(B + '/api/progress', { method: 'POST', headers: { Authorization: 'Bearer ' + other, 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: U, courseId: C, data: init }) }); ok('不能写别人的进度', r.status === 403, r.status);
    r = await save(t1, 'bad'); ok('无效数据被拒', r.s === 400, r);
  } finally {
    await db.query('DELETE FROM progress WHERE "userId"=$1 AND "courseId"=$2', [U, C]);
    if (orig) await db.query('INSERT INTO progress ("userId","courseId",data,"updatedAt") VALUES ($1,$2,$3,now())', [U, C, orig.data]);
    console.log('已恢复 QA 学生原进度：' + (orig ? '有' : '原本无记录'));
    await db.end();
  }
  console.log(`\n进度合并 通过 ${p} 项，失败 ${f} 项`);
})();
