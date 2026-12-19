// 业务核心测试：调用真实业务函数，预期值一律写成常量，不复用被测计算。
// 虚拟时钟只用于边界单测；真实等待在浏览器 E2E（docs/13-escrow/e2e.mjs）里完成。
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/core/escrow.js');

const T0 = Date.UTC(2026, 11, 18, 4, 0, 0); // 北京时间 2026-12-18 12:00:00
let rid = 0;
const req = () => 'req-' + ++rid;

function run(s, cmd, now) {
  const r = E.apply(s, cmd, now);
  return r;
}
function ok(s, cmd, now) {
  const r = run(s, cmd, now);
  assert.equal(r.ok, true, 'expected ok, got ' + JSON.stringify(r.error));
  return r.snapshot;
}
function bad(s, cmd, now, code) {
  const r = run(s, cmd, now);
  assert.equal(r.ok, false, 'expected failure for ' + cmd.type);
  if (code) assert.equal(r.error.code, code, r.error.message);
  return r;
}
function bal(s) {
  const rep = E.reconcile(s);
  assert.equal(rep.ok, true, JSON.stringify(rep.issues));
  return [E.fmt(s.accounts.xiaohe), E.fmt(s.accounts.achuan), E.fmt(rep.totals.frozen)];
}
const create = (title, amount, timeoutSec = 15, actor = 'xiaohe') => ({ type: 'create', actor, title, amount, timeoutSec, requestId: req() });
const lastOrder = (s) => s.orderIds[s.orderIds.length - 1];

test('金额严格解析', () => {
  const good = { '12.00': 1200, '0.01': 1, '50': 5000, '50.0': 5000, '007.5': 750 };
  for (const [k, v] of Object.entries(good)) assert.equal(E.parseAmount(k).value, v, k);
  for (const k of ['', ' 12', '12 ', '-1', '+1', '1e2', 'NaN', 'Infinity', '0', '0.00', '0.001', '12.', '.5', '1,000', '１２', '99999999999999.00']) {
    assert.equal(E.parseAmount(k).ok, false, 'should reject ' + JSON.stringify(k));
  }
  assert.equal(E.parseAmount(12).ok, false, '数字类型不接受，必须是字符串');
  assert.equal(E.fmt(1), '0.01');
  assert.equal(E.fmt(12000), '120.00');
});

test('A/B/C 连续演示主线（含 C2 副本放款）', () => {
  let s = E.createSnapshot(T0);
  assert.deepEqual(bal(s), ['100.00', '20.00', '0.00']);

  // A1
  s = ok(s, create('帮我带份午饭', '12.00'), T0);
  const A = lastOrder(s);
  assert.deepEqual(bal(s), ['88.00', '20.00', '12.00']);
  s = ok(s, { type: 'accept', actor: 'achuan', orderId: A }, T0 + 6000);
  s = ok(s, { type: 'deliver', actor: 'achuan', orderId: A }, T0 + 30000);
  assert.deepEqual(bal(s), ['88.00', '20.00', '12.00']);
  // A2
  s = ok(s, { type: 'confirm', actor: 'xiaohe', orderId: A, requestId: 'confirm-A' }, T0 + 31000);
  assert.deepEqual(bal(s), ['88.00', '32.00', '0.00']);
  const dup = run(s, { type: 'confirm', actor: 'xiaohe', orderId: A, requestId: 'confirm-A' }, T0 + 32000);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.changed, false);
  bad(s, { type: 'confirm', actor: 'xiaohe', orderId: A }, T0 + 33000, 'BAD_STATE');
  assert.deepEqual(bal(s), ['88.00', '32.00', '0.00']);

  // B1：无人接单，等待到期自动退回
  s = ok(s, create('帮我取个快递', '8.00'), T0 + 40000);
  const B = lastOrder(s);
  assert.deepEqual(bal(s), ['80.00', '32.00', '8.00']);
  let r = run(s, { type: 'tick' }, T0 + 54999);
  assert.equal(r.changed, false, '截止前 1ms 不得退款');
  r = run(s, { type: 'tick' }, T0 + 55000);
  assert.equal(r.changed, true);
  s = r.snapshot;
  assert.equal(s.orders[B].status, 'refunded');
  assert.equal(s.orders[B].resolution.by, 'system');
  assert.deepEqual(bal(s), ['88.00', '32.00', '0.00']);

  // C1：接单后争议
  s = ok(s, create('帮我带份晚饭', '15.00', 30), T0 + 60000);
  const C = lastOrder(s);
  s = ok(s, { type: 'accept', actor: 'achuan', orderId: C }, T0 + 62000);
  bad(s, { type: 'dispute', actor: 'achuan', orderId: C, reason: '   ' }, T0 + 63000, 'VALIDATION');
  s = ok(s, { type: 'dispute', actor: 'xiaohe', orderId: C, reason: '约定时间已过，尚未收到晚饭。' }, T0 + 64000);
  assert.deepEqual(bal(s), ['73.00', '32.00', '15.00']);
  let u = E.dailyUsage(s, T0 + 64000);
  assert.equal(E.fmt(u.used), '27.00');
  assert.equal(E.fmt(u.remaining), '53.00');
  // 普通角色不能释放
  bad(s, { type: 'confirm', actor: 'xiaohe', orderId: C }, T0 + 65000, 'BAD_STATE');
  bad(s, { type: 'resolve', actor: 'xiaohe', orderId: C, decision: 'refund', reason: 'x' }, T0 + 65000, 'FORBIDDEN_ROLE');
  bad(s, { type: 'resolve', actor: 'achuan', orderId: C, decision: 'release', reason: 'x' }, T0 + 65000, 'FORBIDDEN_ROLE');
  bad(s, { type: 'resolve', actor: 'reviewer', orderId: C, decision: 'refund', reason: '' }, T0 + 65000, 'VALIDATION');
  bad(s, { type: 'resolve', actor: 'reviewer', orderId: C, reason: '无默认裁决' }, T0 + 65000, 'VALIDATION');
  // 争议中到达原接单时限也不会退回
  r = run(s, { type: 'tick' }, T0 + 600000);
  assert.equal(r.changed, false);

  const copy = E.clone(s); // C1 的独立测试副本

  // C2 主线：裁决退款
  s = ok(s, { type: 'resolve', actor: 'reviewer', orderId: C, decision: 'refund', reason: '双方确认本次任务未完成。' }, T0 + 70000);
  assert.deepEqual(bal(s), ['88.00', '32.00', '0.00']);
  u = E.dailyUsage(s, T0 + 70000);
  assert.equal(E.fmt(u.used), '12.00');
  assert.equal(E.fmt(u.remaining), '68.00');
  bad(s, { type: 'resolve', actor: 'reviewer', orderId: C, decision: 'release', reason: '再裁一次' }, T0 + 71000, 'BAD_STATE');
  assert.deepEqual(bal(s), ['88.00', '32.00', '0.00']);
  assert.ok(E.orderTimeline(s, C).some((e) => e.type === 'resolved' && e.detail.decision === 'refund'));

  // C2 副本：裁决放款
  let c2 = ok(copy, { type: 'resolve', actor: 'reviewer', orderId: C, decision: 'release', reason: '阿川提供了送达记录。' }, T0 + 70000);
  assert.deepEqual(bal(c2), ['73.00', '47.00', '0.00']);
  u = E.dailyUsage(c2, T0 + 70000);
  assert.equal(E.fmt(u.used), '27.00');
  assert.equal(E.fmt(u.remaining), '53.00');

  // 全部 tx 成对、对账通过
  const rep = E.reconcile(s);
  assert.equal(rep.ok, true);
  assert.equal(E.fmt(rep.totals.expect), '120.00');
  assert.equal(rep.totals.diff, 0);
  assert.equal(rep.txCount, 6);
});

test('接单时限边界：deadline 前 1ms 可接，到达 deadline 拒绝且系统退回不随之回滚', () => {
  let s = E.createSnapshot(T0);
  s = ok(s, create('边界单', '5.00'), T0);
  const id = lastOrder(s);
  const okAccept = run(s, { type: 'accept', actor: 'achuan', orderId: id }, T0 + 14999);
  assert.equal(okAccept.ok, true);
  const r = run(s, { type: 'accept', actor: 'achuan', orderId: id }, T0 + 15000);
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'EXPIRED');
  assert.equal(r.changed, true, '拒绝接单的同时，到期退回必须被提交');
  assert.equal(r.snapshot.orders[id].status, 'refunded');
  assert.deepEqual(bal(r.snapshot), ['100.00', '20.00', '0.00']);
});

test('关闭后重开：到期后首次写入补处理，并记录真实截止与实际处理时间', () => {
  let s = E.createSnapshot(T0);
  s = ok(s, create('关窗单', '8.00'), T0);
  const id = lastOrder(s);
  const reopen = T0 + 15000 + 3 * 60000;
  const r = run(s, { type: 'tick' }, reopen);
  const o = r.snapshot.orders[id];
  assert.equal(o.status, 'refunded');
  assert.equal(o.resolution.deadline, T0 + 15000);
  assert.equal(o.resolution.at, reopen);
  assert.equal(o.resolution.lateMs, 180000);
});

test('限额：单笔 50.00 成功、50.01 失败；40/60 日限额与超时释放', () => {
  let s = E.createSnapshot(T0);
  s = ok(s, create('五十', '50.00', 60), T0);
  bad(s, create('超一分', '50.01'), T0, 'LIMIT_PER_ORDER');

  s = E.createSnapshot(T0);
  // 限额设置失败不写入
  const before = JSON.stringify([s.limits, s.userLimits]);
  bad(s, { type: 'setLimits', actor: 'xiaohe', perOrder: '50.01', daily: '80.00' }, T0, 'VALIDATION');
  bad(s, { type: 'setLimits', actor: 'xiaohe', perOrder: '40', daily: '0' }, T0, 'VALIDATION');
  bad(s, { type: 'setLimits', actor: 'xiaohe', perOrder: '', daily: '60' }, T0, 'VALIDATION');
  assert.equal(JSON.stringify([s.limits, s.userLimits]), before);

  // 同学改的是自己的限额，平台默认不变
  s = ok(s, { type: 'setLimits', actor: 'xiaohe', perOrder: '40', daily: '60' }, T0);
  assert.equal(E.limitsOf(s, 'xiaohe').perOrder, 4000);
  assert.equal(E.limitsOf(s, 'xiaohe').daily, 6000);
  assert.equal(s.limits.perOrder, 5000, '平台默认不受某位同学影响');
  assert.equal(E.limitsOf(s, 'achuan').perOrder, 5000);
  bad(s, create('超单笔', '40.01'), T0, 'LIMIT_PER_ORDER');
  s = ok(s, create('三十五', '35.00', 60), T0);
  const o35 = lastOrder(s);
  s = ok(s, { type: 'accept', actor: 'achuan', orderId: o35 }, T0 + 1000);
  s = ok(s, create('二十五', '25.00', 15), T0 + 2000);
  const o25 = lastOrder(s);
  const blocked = bad(s, create('一分', '0.01'), T0 + 3000, 'LIMIT_DAILY');
  assert.equal(blocked.changed, false, '拒单不改变资金或额度');
  assert.deepEqual(bal(s), ['40.00', '20.00', '60.00']);
  // 25 超时退款，35 仍冻结
  s = run(s, { type: 'tick' }, T0 + 17000).snapshot;
  assert.equal(s.orders[o25].status, 'refunded');
  assert.equal(s.orders[o35].status, 'delivering');
  const u = E.dailyUsage(s, T0 + 17000, 'xiaohe');
  assert.equal(E.fmt(u.used), '35.00');
  assert.equal(E.fmt(u.remaining), '25.00');
  assert.deepEqual(bal(s), ['65.00', '20.00', '35.00']);
  s = ok(s, create('正好剩余', '25.00'), T0 + 18000);
  bad(s, create('再多一分', '0.01'), T0 + 18000, 'LIMIT_DAILY');
});

test('下调每日上限低于已占用：显示超额并阻止新单，不改历史', () => {
  let s = E.createSnapshot(T0);
  s = ok(s, create('三十', '30.00', 60), T0);
  s = ok(s, { type: 'setLimits', actor: 'reviewer', perOrder: '50', daily: '20' }, T0 + 1000);
  const u = E.dailyUsage(s, T0 + 1000);
  assert.equal(u.over, true);
  assert.equal(E.fmt(u.remaining), '0.00');
  bad(s, create('新单', '1.00'), T0 + 2000, 'LIMIT_DAILY');
  assert.equal(s.orders[lastOrder(s)].status, 'pending');
  assert.deepEqual(bal(s), ['70.00', '20.00', '30.00']);
});

test('跨日：占用按北京时间下单日统计，跨日退款不增加今天额度', () => {
  const lateNight = Date.UTC(2026, 11, 18, 15, 59, 50); // 北京时间 23:59:50
  let s = E.createSnapshot(lateNight);
  s = ok(s, create('夜宵', '20.00', 15), lateNight);
  assert.equal(s.orders[lastOrder(s)].dayKey, '2026-12-18');
  const nextDay = lateNight + 20000; // 次日 00:00:10，订单已到期
  s = run(s, { type: 'tick' }, nextDay).snapshot;
  const today = E.dailyUsage(s, nextDay);
  assert.equal(today.day, '2026-12-19');
  assert.equal(E.fmt(today.used), '0.00');
  assert.equal(E.fmt(today.remaining), '80.00');
  // 前一天未退款的订单不占今天额度
  let s2 = E.createSnapshot(lateNight);
  s2 = ok(s2, create('前日单', '30.00', 60), lateNight);
  s2 = ok(s2, { type: 'accept', actor: 'achuan', orderId: lastOrder(s2) }, lateNight + 1000);
  assert.equal(E.fmt(E.dailyUsage(s2, nextDay).used), '0.00');
  assert.equal(E.fmt(E.dailyUsage(s2, lateNight + 1000).used), '30.00');
});

test('余额不足：日限额 150，先冻结两笔 50，再下 0.01 被拦截', () => {
  let s = E.createSnapshot(T0);
  s = ok(s, { type: 'setLimits', actor: 'xiaohe', perOrder: '50', daily: '150' }, T0);
  s = ok(s, create('五十一', '50.00', 60), T0);
  s = ok(s, create('五十二', '50.00', 60), T0);
  assert.deepEqual(bal(s), ['0.00', '20.00', '100.00']);
  bad(s, create('一分', '0.01'), T0, 'INSUFFICIENT');
});

test('非法输入与越权', () => {
  let s = E.createSnapshot(T0);
  for (const a of ['', '0', '-1', '0.001', 'abc', '1e3', ' 5']) bad(s, create('x', a), T0, 'VALIDATION');
  bad(s, create('  ', '1.00'), T0, 'VALIDATION');
  bad(s, { ...create('x', '1.00'), timeoutSec: 20 }, T0, 'VALIDATION');
  bad(s, create('不存在的账户', '1.00', 15, 'ghost'), T0, 'FORBIDDEN_ROLE');
  bad(s, create('复核员不能下单', '1.00', 15, 'reviewer'), T0, 'FORBIDDEN_ROLE');
  bad(s, create('系统不能下单', '1.00', 15, 'system'), T0, 'FORBIDDEN_ROLE');
  s = ok(s, create('正常', '10.00', 30), T0);
  const id = lastOrder(s);
  bad(s, { type: 'accept', actor: 'xiaohe', orderId: id }, T0 + 1000, 'FORBIDDEN_ROLE'); // 不能接自己发的单
  bad(s, { type: 'accept', actor: 'reviewer', orderId: id }, T0 + 1000, 'FORBIDDEN_ROLE');
  bad(s, { type: 'deliver', actor: 'achuan', orderId: id }, T0 + 1000, 'BAD_STATE');
  bad(s, { type: 'dispute', actor: 'xiaohe', orderId: id, reason: '待接单不能争议' }, T0 + 1000, 'BAD_STATE');
  s = ok(s, { type: 'accept', actor: 'achuan', orderId: id }, T0 + 1000);
  bad(s, { type: 'confirm', actor: 'xiaohe', orderId: id }, T0 + 2000, 'BAD_STATE');
  bad(s, { type: 'deliver', actor: 'xiaohe', orderId: id }, T0 + 2000, 'FORBIDDEN_ROLE');
  bad(s, { type: 'dispute', actor: 'reviewer', orderId: id, reason: '复核员不能发起' }, T0 + 2000, 'FORBIDDEN_ROLE');
  s = ok(s, { type: 'deliver', actor: 'achuan', orderId: id }, T0 + 3000);
  bad(s, { type: 'confirm', actor: 'achuan', orderId: id }, T0 + 4000, 'FORBIDDEN_ROLE');
  bad(s, { type: 'accept', actor: 'achuan', orderId: 'nope' }, T0, 'NOT_FOUND');
  assert.deepEqual(bal(s), ['90.00', '20.00', '10.00']);
});

test('创建防重：同一请求 ID 只建一单', () => {
  let s = E.createSnapshot(T0);
  const cmd = create('防重', '3.00');
  s = ok(s, cmd, T0);
  const r = run(s, cmd, T0 + 10);
  assert.equal(r.duplicate, true);
  assert.equal(r.snapshot.orderIds.length, 1);
  assert.deepEqual(bal(r.snapshot), ['97.00', '20.00', '3.00']);
});

test('并发多单互不影响，到期只退各自那一单', () => {
  let s = E.createSnapshot(T0);
  s = ok(s, create('一', '1.00', 15), T0);
  const a = lastOrder(s);
  s = ok(s, create('二', '2.00', 30), T0 + 100);
  const b = lastOrder(s);
  s = ok(s, create('三', '3.00', 60), T0 + 200);
  const c = lastOrder(s);
  s = ok(s, { type: 'accept', actor: 'achuan', orderId: c }, T0 + 1000);
  s = run(s, { type: 'tick' }, T0 + 20000).snapshot;
  assert.equal(s.orders[a].status, 'refunded');
  assert.equal(s.orders[b].status, 'pending');
  assert.equal(s.orders[c].status, 'delivering');
  assert.deepEqual(bal(s), ['95.00', '20.00', '5.00']);
  assert.equal(E.listOrders(s, 'open').length, 2);
  assert.equal(E.listOrders(s, 'closed').length, 1);
});

test('重置后旧轮次请求失效，业务 ID 不碰撞', () => {
  let s = E.createSnapshot(T0);
  s = ok(s, create('旧轮', '5.00'), T0);
  const oldId = lastOrder(s);
  const fresh = E.createSnapshot(T0 + 1000, { roundNo: 2 });
  const r = run(fresh, { type: 'accept', actor: 'achuan', orderId: oldId, round: s.round }, T0 + 2000);
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'STALE_ROUND');
  const s2 = ok(fresh, create('新轮', '5.00'), T0 + 3000);
  assert.notEqual(lastOrder(s2), oldId);
  assert.equal(s2.orders[lastOrder(s2)].no, 'HT-001');
});

test('对账：一增一减总额不变也要报警；故意造差额要报警', () => {
  let s = E.createSnapshot(T0);
  s = ok(s, create('对账', '12.00'), T0);
  assert.equal(E.reconcile(s).ok, true);

  const swap = E.clone(s);
  swap.accounts.xiaohe += 500;
  swap.accounts.achuan -= 500;
  const r1 = E.reconcile(swap);
  assert.equal(r1.ok, false);
  assert.equal(r1.totals.diff, 0, '总额没变');
  assert.ok(r1.issues.some((i) => i.field === 'accounts.xiaohe' && i.expected === '88.00' && i.actual === '93.00'));

  const gap = E.clone(s);
  gap.accounts.achuan += 1;
  const r2 = E.reconcile(gap);
  assert.equal(r2.ok, false);
  assert.equal(r2.totals.diff, -1);

  const froze = E.clone(s);
  froze.orders[lastOrder(s)].frozen = 0;
  assert.equal(E.reconcile(froze).ok, false);

  const dupTx = E.clone(s);
  dupTx.tx.push({ ...dupTx.tx[0], seq: dupTx.tx[0].seq + 100 });
  assert.equal(E.reconcile(dupTx).ok, false);

  const statusLie = E.clone(s);
  statusLie.orders[lastOrder(s)].status = 'released';
  assert.equal(E.reconcile(statusLie).ok, false);

  assert.equal(E.validateSnapshot(swap).ok, false, '损坏快照必须拒绝继续动账');
  assert.equal(E.validateSnapshot(s).ok, true);
  assert.equal(E.validateSnapshot({}).ok, false);
});

test('切换角色、查看流水等只读操作不动账；tick 无到期时不产生新版本', () => {
  let s = E.createSnapshot(T0);
  s = ok(s, create('只读', '4.00', 60), T0);
  const v = s.version;
  const r = run(s, { type: 'tick' }, T0 + 1000);
  assert.equal(r.changed, false);
  assert.equal(r.snapshot.version, v);
  E.orderTx(s, lastOrder(s));
  E.orderTimeline(s, lastOrder(s));
  E.nextStep(s.orders[lastOrder(s)], 'reviewer', T0 + 1000);
  assert.equal(s.version, v);
});

test('nextStep 给出正确的等待与切换提示', () => {
  let s = E.createSnapshot(T0);
  s = ok(s, create('提示', '4.00', 15), T0);
  const id = lastOrder(s);
  let o = s.orders[id];
  assert.equal(E.nextStep(o, 'xiaohe', T0).kind, 'wait', '委托人等别人接单');
  assert.equal(E.nextStep(o, 'achuan', T0).action, 'accept');
  assert.equal(E.nextStep(o, 'reviewer', T0).kind, 'wait', '复核员不接单');
  assert.equal(E.nextStep(o, 'achuan', T0 + 15000).kind, 'wait');
  s = ok(s, { type: 'accept', actor: 'achuan', orderId: id }, T0 + 1000);
  o = s.orders[id];
  assert.equal(E.nextStep(o, 'xiaohe', T0 + 1000).who, 'achuan');
  assert.equal(E.nextStep(o, 'achuan', T0 + 1000).action, 'deliver');
});

test('任何同学都能下单、接别人的单：钱按订单上的委托人 / 跑腿人走（真实账本余额）', () => {
  // 服务模式：余额来自真实账本（4 人开户共 400.00；可用 366.00，另有互助单担保 34.00 在担保台之外）
  const accounts = { xiaohe: 5600, lin: 11000, chen: 10000, achuan: 10000 };
  let s = E.createSnapshot(T0, { accounts, book: { expect: 40000, other: 3400 } });
  assert.equal(E.reconcile(s).ok, true);
  s = ok(s, create('帮我取快递', '8.00', 30, 'lin'), T0);
  const id = lastOrder(s);
  assert.equal(s.orders[id].client, 'lin');
  assert.equal(s.orders[id].runner, null);
  assert.equal(s.accounts.lin, 10200);
  bad(s, { type: 'accept', actor: 'lin', orderId: id }, T0 + 500, 'FORBIDDEN_ROLE');
  s = ok(s, { type: 'accept', actor: 'chen', orderId: id }, T0 + 1000);
  assert.equal(s.orders[id].runner, 'chen');
  bad(s, { type: 'deliver', actor: 'xiaohe', orderId: id }, T0 + 2000, 'FORBIDDEN_ROLE');
  bad(s, { type: 'dispute', actor: 'xiaohe', orderId: id, reason: '旁观者不能争议' }, T0 + 2000, 'FORBIDDEN_ROLE');
  s = ok(s, { type: 'deliver', actor: 'chen', orderId: id }, T0 + 3000);
  bad(s, { type: 'confirm', actor: 'chen', orderId: id }, T0 + 4000, 'FORBIDDEN_ROLE');
  s = ok(s, { type: 'confirm', actor: 'lin', orderId: id }, T0 + 5000);
  assert.equal(s.accounts.lin, 10200);
  assert.equal(s.accounts.chen, 10800);
  const tx = E.orderTx(s, id);
  assert.deepEqual(tx.map((t) => [t.kind, t.from.account, t.to.account]), [['freeze', 'lin', 'order:' + id], ['release', 'order:' + id, 'chen']]);
  assert.equal(E.reconcile(s).ok, true);
  // 账外（互助单、借送）改了余额：换上新余额后照样对平；总额对不上就报警
  const later = E.withBook(s, Object.assign({}, s.accounts, { xiaohe: 5000, achuan: 10600 }), { expect: 40000, other: 3400 });
  assert.equal(E.reconcile(later).ok, true);
  const leak = E.withBook(s, Object.assign({}, s.accounts, { xiaohe: 5000 }), { expect: 40000, other: 3400 });
  assert.equal(E.reconcile(leak).ok, false);
  // 真实账本逐账户重放不一致（两人一增一减）也要报警
  const swapped = E.withBook(s, s.accounts, { expect: 40000, other: 3400, replayBad: ['xiaohe', 'achuan'] });
  assert.ok(E.reconcile(swapped).issues.some((i) => i.field === 'accounts.xiaohe'));
  // 各自的每日额度
  assert.equal(E.dailyUsage(s, T0 + 5000, 'lin').used, 800);
  assert.equal(E.dailyUsage(s, T0 + 5000, 'chen').used, 0);
});
