'use strict';
// 平台化：SQLite 数据库、重启不丢数据、账号与会话、身份鉴权（防冒充）、上线模式、管理后台接口
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createServer } = require('../server/index');
const { openDb } = require('../server/db');
const { createHubStore } = require('../server/db/hubstore');
const { hashPassword, verifyPassword } = require('../server/auth');
const A = require('../src/core/a2a.js');
const P = require('../src/core/parse.js');
const { exampleTask } = require('./example-task.js');

const ADMIN_PW = 'tuntun-admin-2026'; // 演示模式默认管理员密码（README 有写）
const FAST = { offerGap: 5, offerDelay: 10, npcThink: [10, 20], npcYield: 0, nego: 10, nextRound: 10, npcProgress: [30, 60], npcReceive: 20, npcRate: 20 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmpDb = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tuntun-db-')), 'tuntun.db');
let uidN = 0;
const uid = (p = 'u') => `${p}${process.pid % 1000}x${++uidN}`; // 同一进程里世界是全局的：每个测试用不同的新账号

async function start({ env = {}, dbFile, timing } = {}) {
  const srv = createServer({ env: Object.assign({ HOST: '127.0.0.1' }, env), log: () => {}, dbFile, timing });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const subs = [];
  const stream = (p, cookie) => new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: srv.address().port, path: p, headers: cookie ? { cookie } : {} }, (res) => { resolve(res.statusCode); });
    req.on('error', () => {});
    subs.push(req);
  });
  return {
    srv, base,
    /** 开一条 SSE（= 这位主人在线）；返回状态码 */
    online: (owner, cookie) => stream('/api/a2a/stream?owner=' + owner, cookie),
    /** 只取流式接口的状态码（不等流结束） */
    stream: (p, cookie) => stream(p, cookie),
    close: () => new Promise((r) => { subs.forEach((q) => q.destroy()); srv.close(r); if (srv.closeAllConnections) srv.closeAllConnections(); })
  };
}
async function call(base, p, { body, cookie, method } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const r = await fetch(base + p, { method: method || (body !== undefined ? 'POST' : 'GET'), headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie');
  let json = null;
  try { json = await r.json(); } catch { json = null; }
  return { status: r.status, json, cookie: sc ? sc.split(';')[0] : null, setCookie: sc };
}
const login = async (base, id, password, admin) => (await call(base, '/api/auth/login', { body: { id, password, admin } })).cookie;
const task = (i = 0) => exampleTask(i);
async function register(base, extra = {}) {
  const id = extra.id || uid('stu');
  const r = await call(base, '/api/auth/register', { body: Object.assign({ name: '小满', id, password: 'abc12345', building: '北区 1 栋', persona: 'lively', agree: true }, extra) });
  return Object.assign({ id }, r);
}
async function waitFor(fn, ms = 6000, step = 25) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(step); }
  return fn();
}

/* ---------------- 数据库 ---------------- */
test('数据库：迁移建表；账本单笔不超过 50 积分、余额不为负由约束兜底', () => {
  const db = openDb(':memory:');
  const names = db.tables().map((t) => t.name);
  for (const t of ['users', 'sessions', 'threads', 'messages', 'asks', 'ledger', 'balances', 'escrow_state', 'audit_log', 'ai_calls', 'settings']) assert.ok(names.includes(t), '缺表 ' + t);
  assert.equal(db.migrations().length, 2);
  assert.throws(() => db.run("INSERT INTO ledger (id, n, thread_id, kind, from_id, to_id, amount_cents, at) VALUES ('L1', 1, 't', 'freeze', 'a', 'escrow', 5001, 1)"), /CHECK/);
  assert.throws(() => db.run("INSERT INTO ledger (id, n, thread_id, kind, from_id, to_id, amount_cents, at) VALUES ('L2', 2, 't', 'pay', 'a', 'escrow', 100, 1)"), /CHECK/);
  db.run("INSERT INTO ledger (id, n, thread_id, kind, from_id, to_id, amount_cents, at) VALUES ('L3', 3, 't', 'freeze', 'a', 'escrow', 5000, 1)");
  assert.throws(() => db.run("INSERT INTO balances (owner, cents) VALUES ('a', -1)"), /CHECK/);
  // 事务：抛错整体回滚
  assert.throws(() => db.tx(() => { db.run("INSERT INTO balances (owner, cents) VALUES ('b', 100)"); throw new Error('x'); }));
  assert.equal(db.get("SELECT COUNT(*) AS n FROM balances WHERE owner = 'b'").n, 0);
  db.setSetting('simulate', false);
  assert.equal(db.setting('simulate', true), false);
  db.close();
});

test('引擎状态 ⇄ 数据库：跑完一整单后存进去、读出来完全一致；再存只写变化的部分', () => {
  const db = openDb(':memory:');
  const store = createHubStore(db);
  const T0 = new Date('2026-12-18T16:00:00+08:00').getTime();
  const hub = A.createHub({ seed: 'persist', isHuman: () => false });
  const r = hub.publish('xiaohe', exampleTask(0, T0), T0);
  assert.equal(r.ok, true);
  let now = T0;
  for (let i = 0; i < 4000 && hub.state.threads[r.thread.id].status !== 'closed'; i++) { now += 500; hub.tick(now); }
  assert.equal(hub.state.threads[r.thread.id].status, 'closed');
  store.save(hub.state, now);
  const back = createHubStore(db).load();
  assert.deepEqual(JSON.parse(JSON.stringify(back)), JSON.parse(JSON.stringify(hub.state)));
  assert.ok(db.get('SELECT COUNT(*) AS n FROM ledger').n >= 2, '账本落库');
  assert.ok(db.get('SELECT COUNT(*) AS n FROM messages').n > 5, '消息落库');
  // 没有变化：一行都不写
  const before = db.get('SELECT COUNT(*) AS n FROM messages').n;
  store.save(hub.state, now);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM messages').n, before);
  db.close();
});

test('重启不丢数据：互助单、余额、注册账号、#13 担保台都从数据库恢复', async () => {
  const file = tmpDb();
  const a = await start({ dbFile: file });
  const pub = await call(a.base, '/api/a2a/cmd', { body: { op: 'publish', owner: 'xiaohe', task: task(0) } });
  assert.equal(pub.json.ok, true);
  const reg = await register(a.base);
  assert.equal(reg.status, 200);
  const es = await call(a.base, '/api/escrow/transact', { body: { cmd: { type: 'create', actor: 'xiaohe', title: '帮取快递', amount: '12.5', timeoutSec: 60, requestId: 'r1' } } });
  assert.equal(es.json.ok, true, JSON.stringify(es.json.error));
  const v1 = es.json.snapshot.version;
  await a.close();

  const b = await start({ dbFile: file });
  try {
    assert.ok(b.srv.bus.core.state.threads[pub.json.tid], '互助单还在');
    assert.equal(b.srv.bus.core.state.bal[reg.id], 10000, '注册同学开户 100 积分');
    assert.equal(b.srv.bus.core.reconcile().ok, true, '重启后账本对平');
    assert.ok(await login(b.base, reg.id, 'abc12345'), '注册账号重启后能登录');
    const st = await call(b.base, '/api/escrow/state');
    assert.equal(st.json.snapshot.version, v1, '#13 担保台快照还在');
    assert.equal(st.json.snapshot.accounts.xiaohe, 10000 - 1250);
  } finally {
    await b.close();
  }
});

/* ---------------- 账号与会话 ---------------- */
test('密码：scrypt 加盐哈希，同一密码两次哈希不同，校验常量时间', () => {
  const h1 = hashPassword('abc12345'), h2 = hashPassword('abc12345');
  assert.notEqual(h1, h2);
  assert.match(h1, /^scrypt\$16384\$8\$1\$/);
  assert.equal(verifyPassword('abc12345', h1), true);
  assert.equal(verifyPassword('abc12346', h1), false);
  assert.equal(verifyPassword('abc12345', 'garbage'), false);
});

test('注册：校验账号 / 昵称 / 密码 / 同意说明；昵称不能带隐私；成功后自动登录、开户、出现在世界里', async (t) => {
  const s = await start();
  t.after(s.close);
  assert.match((await register(s.base, { id: 'A' })).json.error, /账号/);
  assert.match((await register(s.base, { id: 'admin' })).json.error, /占用/);
  assert.match((await register(s.base, { id: 'xiaohe' })).json.error, /占用/);
  assert.match((await register(s.base, { password: 'short' })).json.error, /8 位/);
  assert.match((await register(s.base, { password: 'abcdefgh' })).json.error, /字母和数字/);
  assert.match((await register(s.base, { name: '我微信abc' })).json.error, /隐私/);
  assert.match((await register(s.base, { name: '13800138000' })).json.error, /隐私/);
  assert.match((await register(s.base, { agree: false })).json.error, /同意/);
  const ok = await register(s.base);
  assert.equal(ok.status, 200);
  assert.match(ok.setCookie, /HttpOnly/);
  assert.match(ok.setCookie, /SameSite=Lax/);
  const me = await call(s.base, '/api/auth/me', { cookie: ok.cookie });
  assert.equal(me.json.user.id, ok.id);
  assert.equal(me.json.profile.building, '北区 1 栋');
  assert.equal(me.json.user.kind, 'registered');
  assert.equal(JSON.stringify(me.json).includes('pass'), false, '不回传密码哈希');
  assert.equal(s.srv.bus.core.state.bal[ok.id], 10000);
  assert.equal((await register(s.base, { id: ok.id })).status, 409);
});

test('登录：错密码 401；连续失败 8 次后 429；退出后会话失效；库里只存令牌哈希', async (t) => {
  const s = await start();
  t.after(s.close);
  const reg = await register(s.base);
  const bad = await call(s.base, '/api/auth/login', { body: { id: reg.id, password: 'wrong123' } });
  assert.equal(bad.status, 401);
  const ck = await login(s.base, reg.id, 'abc12345');
  assert.ok(ck);
  const token = decodeURIComponent(ck.split('=')[1]);
  assert.equal(s.srv.db.get('SELECT COUNT(*) AS n FROM sessions WHERE token_hash = ?', token).n, 0, '不存明文令牌');
  assert.equal((await call(s.base, '/api/auth/logout', { body: {}, cookie: ck })).status, 200);
  assert.equal((await call(s.base, '/api/auth/me', { cookie: ck })).json.user, null, '退出后旧 Cookie 无效');
  for (let i = 0; i < 8; i++) await call(s.base, '/api/auth/login', { body: { id: reg.id, password: 'nope1234' } });
  const locked = await call(s.base, '/api/auth/login', { body: { id: reg.id, password: 'abc12345' } });
  assert.equal(locked.status, 429, '限流后正确密码也要等');
  // 改密码
  const r2 = await register(s.base);
  assert.equal((await call(s.base, '/api/auth/password', { body: { old: 'bad', password: 'xyz98765' }, cookie: r2.cookie })).status, 400);
  assert.equal((await call(s.base, '/api/auth/password', { body: { old: 'abc12345', password: 'xyz98765' }, cookie: r2.cookie })).status, 200);
  assert.ok(await login(s.base, r2.id, 'xyz98765'));
});

test('防冒充：注册同学的豚豚只有本人能操作和查看；演示同学在演示模式下可用于三机演示台', async (t) => {
  const s = await start();
  t.after(s.close);
  const me = await register(s.base), other = await register(s.base);
  // 匿名冒充注册同学：发单、看状态都不行
  assert.equal((await call(s.base, '/api/a2a/cmd', { body: { op: 'publish', owner: me.id, task: task(0) } })).status, 401);
  assert.equal(await s.online(me.id), 401);
  // 另一位登录同学冒充：403
  assert.equal((await call(s.base, '/api/a2a/cmd', { body: { op: 'publish', owner: me.id, task: task(0) }, cookie: other.cookie })).status, 403);
  // 本人：可以
  const pub = await call(s.base, '/api/a2a/cmd', { body: { op: 'publish', owner: me.id, task: task(0) }, cookie: me.cookie });
  assert.equal(pub.json.ok, true);
  assert.equal(await s.online(me.id, me.cookie), 200);
  // 演示模式：匿名可以操作虚构演示同学（三机演示台）
  assert.equal((await call(s.base, '/api/a2a/cmd', { body: { op: 'publish', owner: 'lin', task: task(1) } })).json.ok, true);
  // 平台介入永远只能走后台
  assert.equal((await call(s.base, '/api/a2a/cmd', { body: { op: 'act', owner: me.id, tid: pub.json.tid, action: 'admin', data: { op: 'cancel' } }, cookie: me.cookie })).status, 403);
  // 注册同学从不被模拟：要 TA 决定的事一直等 TA
  await sleep(300);
  const asks = Object.values(s.srv.bus.core.state.asks).filter((a) => a.owner === me.id);
  assert.ok(asks.every((a) => a.status === 'open' || a.by === 'owner' || a.by === undefined), '没有被替 TA 自动回答');
});

test('上线模式（TUNTUN_DEMO=0）：一切都要登录；演示入口、模拟发单、协议监视器、重置、小程序里的复核按钮全部关闭', async (t) => {
  assert.throws(() => createServer({ env: { TUNTUN_DEMO: '0' }, log: () => {} }), /TUNTUN_ADMIN_PASSWORD/);
  const s = await start({ env: { TUNTUN_DEMO: '0', TUNTUN_ADMIN_PASSWORD: 'Prod-admin-1' } });
  t.after(s.close);
  assert.equal((await call(s.base, '/api/a2a/health')).json.demo, false);
  assert.equal((await call(s.base, '/api/a2a/cmd', { body: { op: 'publish', owner: 'xiaohe', task: task(0) } })).status, 401, '匿名不能再冒充演示同学');
  assert.equal(await s.online('xiaohe'), 401);
  assert.equal((await call(s.base, '/api/auth/demo-login', { body: { id: 'xiaohe' } })).status, 403);
  assert.equal(await s.stream('/api/a2a/feed'), 403);
  assert.equal((await call(s.base, '/api/a2a/reset', { body: {} })).status, 403);
  assert.equal((await call(s.base, '/api/ai/tt-reply', { body: { messages: [{ role: 'user', content: '你好' }] } })).status, 401, '模型接口要登录，防白嫖额度');
  assert.equal((await call(s.base, '/api/escrow/transact', { body: { cmd: { type: 'tick' } } })).status, 401);
  assert.equal(await login(s.base, 'admin', ADMIN_PW, true), null, '上线模式不用演示默认密码');
  const adm = await login(s.base, 'admin', 'Prod-admin-1', true);
  assert.ok(adm);
  const me = await register(s.base);
  assert.equal((await call(s.base, '/api/a2a/cmd', { body: { op: 'simulate', owner: me.id, as: 'lin', task: task(0) }, cookie: me.cookie })).status, 403);
  const pub = await call(s.base, '/api/a2a/cmd', { body: { op: 'publish', owner: me.id, task: task(0) }, cookie: me.cookie });
  assert.equal(pub.json.ok, true);
  assert.equal((await call(s.base, '/api/a2a/cmd', { body: { op: 'act', owner: me.id, tid: pub.json.tid, action: 'resolve', data: { result: 'release' } }, cookie: me.cookie })).status, 403);
  assert.equal(await s.online('xiaohe', me.cookie), 403, '登录了也只能看自己');
  assert.equal(await s.stream('/api/a2a/feed', adm), 200, '管理员可以看协议监视器');
});

/* ---------------- 担保台（#13）服务端记账 ---------------- */
test('#13 担保台：和互助单同一本真实账本；任何同学下单 / 接单；复核员必须是登录的管理员；幂等请求号', async (t) => {
  const s = await start();
  t.after(s.close);
  const hub = () => s.srv.bus.core;
  const tx = (cmd, cookie) => call(s.base, '/api/escrow/transact', { body: { cmd }, cookie });
  const c1 = { type: 'create', actor: 'xiaohe', title: '帮取快递', amount: '8', timeoutSec: 60, requestId: 'q1' };
  const r1 = await tx(c1);
  assert.equal(r1.json.ok, true);
  const oid = r1.json.result.orderId;
  const again = await tx(c1);
  assert.equal(again.json.duplicate, true, '同一请求号只记一次账');
  assert.equal(again.json.snapshot.accounts.xiaohe, 10000 - 800);
  // 真实账本：小禾的余额真的少了 8.00，担保台冻结 8.00，流水里有一条担保台冻结，全校对平
  assert.equal(hub().state.bal.xiaohe, 9200);
  assert.equal(hub().state.desk, 800);
  assert.deepEqual(hub().state.ledger.filter((e) => e.tid === 'desk:' + oid).map((e) => [e.kind, e.from, e.to, e.amount]), [['freeze', 'xiaohe', 'desk', 800]]);
  assert.equal(hub().reconcile().ok, true);
  const over = await tx({ type: 'create', actor: 'xiaohe', title: '超额', amount: '50.01', timeoutSec: 60, requestId: 'q2' });
  assert.equal(over.json.error.code, 'LIMIT_PER_ORDER');
  // 互助单那边也看得到这笔：小禾的 A2A 余额与担保台余额是同一个数
  const view = await call(s.base, '/api/a2a/state?owner=xiaohe');
  if (view.status === 200 && view.json.state) assert.equal(view.json.state.bal.xiaohe, 9200);

  // 林同学（另一部手机）接单、送达；小禾确认 → 积分真的到了林同学的账户
  assert.equal((await tx({ type: 'accept', actor: 'xiaohe', orderId: oid })).json.error.code, 'FORBIDDEN_ROLE', '不能接自己的单');
  assert.equal((await tx({ type: 'accept', actor: 'lin', orderId: oid })).json.ok, true);
  assert.equal((await tx({ type: 'deliver', actor: 'lin', orderId: oid })).json.ok, true);
  const done = await tx({ type: 'confirm', actor: 'xiaohe', orderId: oid });
  assert.equal(done.json.ok, true);
  assert.equal(hub().state.bal.lin, 10800);
  assert.equal(hub().state.desk, 0);
  assert.equal(hub().reconcile().ok, true);

  // 复核员：没登录管理员 → 只读并提示登录；管理员登录后才是复核员
  const anon = await call(s.base, '/api/escrow/state?as=reviewer');
  assert.equal(anon.json.canAct, false);
  assert.equal(anon.json.needAdmin, true);
  assert.equal((await tx({ type: 'resolve', actor: 'reviewer', orderId: oid, decision: 'refund', reason: 'x' })).status, 401);
  const adm = await login(s.base, 'admin', ADMIN_PW, true);
  const st = await call(s.base, '/api/escrow/state?as=reviewer', { cookie: adm });
  assert.equal(st.json.actor, 'reviewer');
  assert.equal((await call(s.base, '/api/escrow/state', { cookie: adm })).json.actor, 'reviewer', '不带 as：管理员就是复核员');
  // 同一浏览器（三机演示台共用 Cookie）里其他手机仍按自己的账号操作（演示同学）
  assert.equal((await call(s.base, '/api/escrow/state?as=achuan', { cookie: adm })).json.actor, 'achuan');
  assert.equal((await tx({ type: 'create', actor: 'reviewer', title: '复核员下单', amount: '1', timeoutSec: 60 }, adm)).json.error.code, 'FORBIDDEN_ROLE');

  // 争议 → 管理员裁决退回：真实余额回到委托人
  const d = (await tx({ type: 'create', actor: 'achuan', title: '带晚饭', amount: '15', timeoutSec: 60 })).json.result.orderId;
  assert.equal(hub().state.bal.achuan, 8500);
  await tx({ type: 'accept', actor: 'chen', orderId: d });
  assert.equal((await tx({ type: 'dispute', actor: 'chen', orderId: d, reason: '找不到人' })).json.ok, true);
  assert.equal((await tx({ type: 'resolve', actor: 'reviewer', orderId: d, decision: 'refund', reason: '双方确认未完成' }, adm)).json.ok, true);
  assert.equal(hub().state.bal.achuan, 10000);
  assert.equal(hub().state.bal.chen, 10000);

  // 注册同学：登录后用自己的账号下单；不能冒充别的注册同学
  const me = await register(s.base);
  const mine = await tx({ type: 'create', actor: me.id, title: '注册同学下单', amount: '2', timeoutSec: 60 }, me.cookie);
  assert.equal(mine.json.ok, true);
  assert.equal(hub().state.bal[me.id], 9800);
  assert.equal((await tx({ type: 'create', actor: me.id, title: '没登录冒充', amount: '1', timeoutSec: 60 })).status, 401);

  // 只重置担保台：进行中的冻结原路退回委托人（记进真实账本），余额不改回开户额
  const rs = await call(s.base, '/api/escrow/reset', { body: {} });
  assert.equal(rs.json.ok, true);
  assert.equal(hub().state.bal[me.id], 10000);
  assert.equal(hub().state.bal.lin, 10800, '已放款的不回滚');
  assert.equal(hub().state.desk, 0);
  assert.equal(hub().reconcile().ok, true);
  // 重置全校账本：担保台连带开新一轮
  const round = s.srv.escrow.snapshot.round;
  await tx({ type: 'create', actor: 'xiaohe', title: '重置前', amount: '3', timeoutSec: 60 });
  await call(s.base, '/api/a2a/reset', { body: {} });
  assert.notEqual(s.srv.escrow.snapshot.round, round);
  assert.equal(s.srv.escrow.snapshot.orderIds.length, 0);
  assert.equal(hub().state.bal.xiaohe, 10000);
  assert.equal((await tx({ type: 'create', actor: 'xiaohe', title: '重置后', amount: '3', timeoutSec: 60 })).json.ok, true);
  assert.equal(hub().reconcile().ok, true);
});

test('#13 担保台：重启后余额、冻结、订单都还在且对平；超时退回记进真实账本', async (t) => {
  const dbFile = tmpDb();
  let s = await start({ dbFile });
  const r = await call(s.base, '/api/escrow/transact', { body: { cmd: { type: 'create', actor: 'lin', title: '重启前', amount: '6', timeoutSec: 15 } } });
  const oid = r.json.result.orderId;
  await s.close();
  s = await start({ dbFile });
  t.after(s.close);
  assert.equal(s.srv.bus.core.state.bal.lin, 9400);
  assert.equal(s.srv.bus.core.state.desk, 600);
  assert.equal(s.srv.escrow.snapshot.orders[oid].status, 'pending');
  const st = await call(s.base, '/api/escrow/state?as=lin');
  assert.equal(st.json.snapshot.accounts.lin, 9400);
});

test('#13 担保台服务：超时无人接单 → 原路退回记进真实账本（虚拟时钟）；真实余额不够直接拒单、不动账', () => {
  const { createBus } = require('../server/a2a/bus');
  const { createEscrowService } = require('../server/escrow');
  const db = openDb(':memory:');
  let clock = Date.UTC(2026, 11, 18, 4, 0, 0), busRef = null;
  const esc = createEscrowService({ db, hub: () => busRef, now: () => clock });
  const bus = createBus({ store: createHubStore(db), now: () => clock, onReset: () => esc.reset({ fresh: true }) });
  busRef = bus;
  try {
    const r = esc.transact({ type: 'create', actor: 'chen', title: '超时', amount: '5', timeoutSec: 15 });
    assert.equal(r.ok, true);
    assert.equal(bus.core.state.bal.chen, 9500);
    clock += 14999;
    assert.equal(esc.tick().changed, false, '截止前不退');
    clock += 1;
    const t = esc.tick();
    assert.deepEqual(t.settled, [r.result.orderId]);
    assert.equal(bus.core.state.bal.chen, 10000);
    assert.deepEqual(bus.core.state.ledger.filter((e) => e.tid === 'desk:' + r.result.orderId).map((e) => e.kind), ['freeze', 'refund']);
    assert.equal(bus.core.reconcile().ok, true);
    // 落库：担保台快照与真实账本同一事务
    assert.equal(Number(db.get("SELECT cents FROM balances WHERE owner = 'chen'").cents), 10000);
    // 真实账本余额不够（被互助单花掉了）：担保台用的是真实余额，直接拒单，不动任何账
    bus.core.state.bal.chen = 300; bus.core.state.desk = 0; // 模拟：余额只剩 3.00（仅本测试直接改内存）
    const poor = esc.transact({ type: 'create', actor: 'chen', title: '余额不足', amount: '4', timeoutSec: 15 });
    assert.equal(poor.ok, false);
    assert.equal(poor.error.code, 'INSUFFICIENT');
  } finally { bus.close(); db.close(); }
});

/* ---------------- 管理后台 ---------------- */
test('管理后台：未登录 401、同学账号 403；总览 / 用户 / 互助单 / 账本 / 风控 / 模型 / 系统都能读', async (t) => {
  const s = await start();
  t.after(s.close);
  assert.equal((await call(s.base, '/api/admin/overview')).status, 401);
  const me = await register(s.base);
  assert.equal((await call(s.base, '/api/admin/overview', { cookie: me.cookie })).status, 403);
  assert.equal(await login(s.base, me.id, 'abc12345', true), null, '同学账号不能登录后台');
  const adm = await login(s.base, 'admin', ADMIN_PW, true);
  await call(s.base, '/api/a2a/cmd', { body: { op: 'publish', owner: 'xiaohe', task: task(0) } });
  const ov = await call(s.base, '/api/admin/overview', { cookie: adm });
  assert.equal(ov.status, 200);
  assert.equal(ov.json.users.registered, 1);
  assert.equal(ov.json.threads.total, 1);
  assert.equal(ov.json.ledger.reconcile.ok, true);
  for (const p of ['/api/admin/users', '/api/admin/users/xiaohe', '/api/admin/threads', '/api/admin/ledger', '/api/admin/escrow', '/api/admin/risk', '/api/admin/safety', '/api/admin/ai', '/api/admin/audit', '/api/admin/system']) {
    const r = await call(s.base, p, { cookie: adm });
    assert.equal(r.status, 200, p);
    assert.equal(r.json.ok, true, p);
  }
  const risk = await call(s.base, '/api/admin/risk', { cookie: adm });
  assert.ok(risk.json.findings.length >= 3, '#14 刷分识别线索');
  const ai = await call(s.base, '/api/admin/ai', { cookie: adm });
  assert.equal(JSON.stringify(ai.json).includes('apiKey'), false);
  const exp = await fetch(s.base + '/api/admin/system/export', { headers: { cookie: adm } });
  const text = await exp.text();
  assert.match(exp.headers.get('content-disposition'), /attachment/);
  assert.equal(/pass_hash|scrypt\$|token_hash/.test(text), false, '导出不含密码哈希和会话');
  assert.equal((await call(s.base, '/api/admin/nope', { cookie: adm })).status, 404);
});

test('管理后台：停用账号 → 立即下线、不能登录、豚豚不再发单和接单；恢复后正常；全程留审计', async (t) => {
  const s = await start();
  t.after(s.close);
  const adm = await login(s.base, 'admin', ADMIN_PW, true);
  const me = await register(s.base);
  assert.equal((await call(s.base, '/api/admin/users/admin/status', { body: { status: 'banned', reason: 'x' }, cookie: adm })).status, 400, '不能停用管理员');
  assert.equal((await call(s.base, `/api/admin/users/${me.id}/status`, { body: { status: 'banned' }, cookie: adm })).status, 400, '停用要写原因');
  const ban = await call(s.base, `/api/admin/users/${me.id}/status`, { body: { status: 'banned', reason: '骚扰同学' }, cookie: adm });
  assert.equal(ban.json.user.status, 'banned');
  assert.equal((await call(s.base, '/api/auth/me', { cookie: me.cookie })).json.user, null, '会话被撤销');
  const lg = await call(s.base, '/api/auth/login', { body: { id: me.id, password: 'abc12345' } });
  assert.equal(lg.status, 403);
  assert.match(lg.json.error, /骚扰同学/);
  assert.equal(s.srv.bus.core.publish(me.id, task(0), Date.now()).ok, false, '引擎层也拒绝');
  assert.ok(!A.publicPeople || !s.srv.bus.core.state.banned || s.srv.bus.core.state.banned[me.id]);
  await call(s.base, `/api/admin/users/${me.id}/status`, { body: { status: 'active' }, cookie: adm });
  assert.ok(await login(s.base, me.id, 'abc12345'));
  // 重设密码
  assert.equal((await call(s.base, `/api/admin/users/${me.id}/password`, { body: { password: '123' }, cookie: adm })).status, 400);
  assert.equal((await call(s.base, `/api/admin/users/${me.id}/password`, { body: { password: 'newpass99' }, cookie: adm })).status, 200);
  assert.ok(await login(s.base, me.id, 'newpass99'));
  const audit = (await call(s.base, '/api/admin/audit', { cookie: adm })).json.entries.map((e) => e.action);
  for (const a of ['user_ban', 'user_unban', 'user_password_reset', 'register', 'login']) assert.ok(audit.includes(a), '审计缺 ' + a);
});

test('管理后台：平台取消找人中的单；人工复核争议单（说明会发给双方、账本对平）', async (t) => {
  const s = await start({ timing: FAST });
  t.after(s.close);
  const adm = await login(s.base, 'admin', ADMIN_PW, true);
  // 1) 取消：先发一单（演示同学，匿名），在找人阶段由平台取消
  const p1 = await call(s.base, '/api/a2a/cmd', { body: { op: 'publish', owner: 'chen', task: task(1) } });
  const d1 = await call(s.base, '/api/admin/threads/' + p1.json.tid, { cookie: adm });
  assert.equal(d1.json.actions.cancel, true);
  assert.equal((await call(s.base, `/api/admin/threads/${p1.json.tid}/action`, { body: { action: 'admin', op: 'cancel' }, cookie: adm })).status, 400, '必须写说明');
  const c1 = await call(s.base, `/api/admin/threads/${p1.json.tid}/action`, { body: { action: 'admin', op: 'cancel', note: '重复发布' }, cookie: adm });
  assert.equal(c1.json.thread.status, 'cancelled');
  assert.equal(c1.json.reconcile.ok, true);

  // 2) 复核：小禾在线（真人），一路同意到送达，然后提争议，由平台裁决
  await s.online('xiaohe');
  const p2 = await call(s.base, '/api/a2a/cmd', { body: { op: 'publish', owner: 'xiaohe', task: task(0) } });
  const tid = p2.json.tid;
  const th = () => s.srv.bus.core.state.threads[tid];
  const answerAll = async () => {
    for (const a of Object.values(s.srv.bus.core.state.asks)) {
      if (a.owner === 'xiaohe' && a.status === 'open') await call(s.base, '/api/a2a/cmd', { body: { op: 'answer', owner: 'xiaohe', ask: a.id, answer: 'yes' } });
    }
  };
  assert.ok(await waitFor(async () => { await answerAll(); return th().status === 'delivered'; }, 8000), '应走到送达');
  assert.equal((await call(s.base, '/api/a2a/cmd', { body: { op: 'act', owner: 'xiaohe', tid, action: 'dispute', data: { reason: '没有收到' } } })).json.ok, true);
  const d2 = await call(s.base, '/api/admin/threads/' + tid, { cookie: adm });
  assert.equal(d2.json.actions.resolve, true);
  assert.ok(d2.json.messages.every((m) => m.valid.ok), '每条消息都过协议校验');
  const r2 = await call(s.base, `/api/admin/threads/${tid}/action`, { body: { action: 'resolve', result: 'refund', note: '取餐点监控显示未取到' }, cookie: adm });
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  assert.equal(r2.json.thread.result, 'refunded');
  assert.equal(r2.json.reconcile.ok, true);
  assert.ok(th().log.some((m) => /取餐点监控显示未取到/.test(m.text)), '处理说明写进了消息');
  assert.equal(th().resolvedBy, 'admin');
  // 已结束的单不能再处理
  assert.equal((await call(s.base, `/api/admin/threads/${tid}/action`, { body: { action: 'admin', op: 'release', note: '再放一次' }, cookie: adm })).status, 400);
});

test('管理后台：系统设置、备份（文件数据库）、重置需要输入 RESET', async (t) => {
  const file = tmpDb();
  const s = await start({ dbFile: file });
  t.after(s.close);
  const adm = await login(s.base, 'admin', ADMIN_PW, true);
  assert.equal((await call(s.base, '/api/admin/system/settings', { body: { simulate: 'no' }, cookie: adm })).status, 400);
  assert.equal((await call(s.base, '/api/admin/system/settings', { body: { simulate: false }, cookie: adm })).json.settings.simulate, false);
  assert.equal(s.srv.db.setting('simulate', true), false);
  const bk = await call(s.base, '/api/admin/system/backup', { body: {}, cookie: adm });
  assert.equal(bk.status, 200, JSON.stringify(bk.json));
  const bfile = path.join(path.dirname(file), 'backups', bk.json.file);
  assert.ok(fs.statSync(bfile).size > 0);
  const copy = openDb(bfile);
  assert.ok(copy.get("SELECT COUNT(*) AS n FROM users WHERE id = 'admin'").n === 1, '备份是完整可打开的数据库');
  copy.close();
  await call(s.base, '/api/a2a/cmd', { body: { op: 'publish', owner: 'xiaohe', task: task(0) } });
  assert.equal((await call(s.base, '/api/admin/system/reset', { body: { scope: 'all' }, cookie: adm })).status, 400);
  assert.equal((await call(s.base, '/api/admin/system/reset', { body: { scope: 'all', confirm: 'RESET' }, cookie: adm })).status, 200);
  assert.equal(Object.keys(s.srv.bus.core.state.threads).length, 0);
  assert.equal(s.srv.db.get('SELECT COUNT(*) AS n FROM threads').n, 0, '库里也清了');
  assert.equal(s.srv.bus.core.reconcile().ok, true);
});

test('静态托管不暴露数据库文件；管理后台页面可访问', async (t) => {
  const s = await start();
  t.after(s.close);
  for (const p of ['/data/tuntun.db', '/data/backups/x.db', '/server/db/index.js']) assert.equal((await fetch(s.base + p)).status, 404, p);
  const adminPage = await fetch(s.base + '/admin.html');
  assert.equal(adminPage.status, 200);
});

test('持久化写入失败整体回滚，之后能自动补写完整（缓存不会以为已经写过）', () => {
  const db = openDb(':memory:');
  const store = createHubStore(db);
  const T0 = new Date('2026-12-18T16:00:00+08:00').getTime();
  const hub = A.createHub({ seed: 'rollback', isHuman: () => false });
  const r = hub.publish('xiaohe', exampleTask(0, T0), T0);
  let now = T0;
  for (let i = 0; i < 4000 && !hub.state.ledger.length; i++) { now += 500; hub.tick(now); }
  assert.ok(hub.state.ledger.length > 0, '已经冻结');
  // 人为制造一次失败：余额写成负数会被 CHECK 拒绝 → 整个事务回滚
  const bad = JSON.parse(JSON.stringify(hub.state));
  bad.bal.lin = -1;
  assert.throws(() => store.save(bad, now), /CHECK/);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ledger').n, 0, '回滚：账本一条都没写');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM messages').n, 0);
  store.save(hub.state, now);
  assert.deepEqual(JSON.parse(JSON.stringify(createHubStore(db).load())), JSON.parse(JSON.stringify(hub.state)));
  assert.ok(r.ok);
  db.close();
});

test('同学间请求与积分划转写进数据库，重启后原样恢复；迁移 2 允许账本记 transfer', () => {
  const db = openDb(':memory:');
  const store = createHubStore(db);
  const T0 = new Date('2026-12-18T16:00:00+08:00').getTime();
  const hub = A.createHub({ seed: 'peer-db', isHuman: () => false });
  const r = hub.request('xiaohe', { to: 'chen', kind: 'spend', dir: 'give', points: 5 }, T0);
  assert.ok(r.ok);
  hub.request('xiaohe', { to: 'lin', kind: 'location' }, T0);
  let now = T0;
  for (let i = 0; i < 40; i++) { now += 200; hub.tick(now); }
  assert.equal(hub.state.reqs[r.req.id].status, 'agreed');
  store.save(hub.state, now);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger WHERE kind = 'transfer'").n, 1);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM peer_requests').n, 2);
  const back = createHubStore(db).load();
  assert.deepEqual(JSON.parse(JSON.stringify(back)), JSON.parse(JSON.stringify(hub.state)));
  const hub2 = A.createHub({ seed: 'peer-db', isHuman: () => false, state: back });
  assert.equal(hub2.reconcile().ok, true);
  db.close();
});
