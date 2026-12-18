'use strict';
// #11 A2A 互助单全流程：一句话 → 任务卡 → 协议找人 → 规则预筛 → 问主人 → 协商 → 冻结 → 履约 → 收货 → 互评
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../src/core/a2a.js');
const W = require('../src/core/world.js');
const P = require('../src/core/parse.js');

const T0 = new Date('2026-12-18T16:00:00+08:00').getTime();
const ME = 'xiaohe';

/** 推进模拟时钟；遇到“我”的待决定事项时按 decide 回答 */
function drive(hub, from, until, decide, stepMs = 400, maxMs = 30 * 60000) {
  let now = from;
  for (let t = 0; t < maxMs / stepMs; t++) {
    now += stepMs;
    hub.tick(now);
    for (const a of A.asksOf(hub.state, ME)) hub.answer(a.id, decide(a), now);
    if (until(hub.state, now)) return now;
  }
  return now;
}
function newHub(extra = {}) {
  return A.createHub(Object.assign({ seed: 'test', isHuman: (id) => id === ME }, extra));
}
function demoTask(text) {
  const r = P.parse(text || P.EXAMPLES[0], T0);
  assert.equal(r.ok, true);
  r.task.text = text || P.EXAMPLES[0];
  return r.task;
}

test('一句话 → 任务卡：带饭/快递/代取 三个示例都能解析出完整字段', () => {
  const kinds = P.EXAMPLES.map((e) => P.parse(e, T0).task);
  assert.deepEqual(kinds.map((t) => t.kind), ['带饭', '快递', '代取']);
  const t = kinds[0];
  assert.equal(t.item, '鸡腿饭');
  assert.equal(t.pickup, 'canteen1');
  assert.equal(t.dropoff, 'east_pickup');
  assert.equal(t.fee, 3);
  assert.equal(t.budget, 15);
  assert.match(t.deadlineText, /18:30/);
  assert.equal(kinds[1].pickup, 'north_gate');
  assert.equal(kinds[2].pickup, 'print_shop');
  assert.equal(kinds[2].dropoff, 'library');
});

test('全流程：≥3 只豚豚参与，最终完成并互评；账本对平', () => {
  const hub = newHub();
  const r = hub.publish(ME, demoTask(), T0);
  assert.equal(r.ok, true);
  const tid = r.thread.id;
  // 自动走完：我同意发布、同意冻结；NPC 接单方自动履约
  let now = drive(hub, T0, (s) => s.threads[tid].status === 'delivered' || s.threads[tid].status === 'expired', () => 'yes');
  const th = hub.state.threads[tid];
  assert.equal(th.status, 'delivered', '应已送达');
  assert.ok(th.provider && th.provider !== ME);
  const ttIds = new Set();
  th.log.forEach((m) => [m.from, m.to].forEach((x) => { if (/^tt:/.test(x)) ttIds.add(x); }));
  assert.ok(ttIds.size >= 3, `参与的豚豚应 ≥3，实际 ${ttIds.size}`);
  // 我确认收到 → 放款
  assert.equal(hub.act(ME, tid, 'receive', {}, now + 100).ok, true);
  assert.equal(th.status, 'closed');
  assert.equal(th.result, 'released');
  assert.equal(hub.act(ME, tid, 'rate', { stars: 5, tags: ['准时送达'] }, now + 200).ok, true);
  now = drive(hub, now + 200, (s) => Object.keys(s.threads[tid].ratings).length === 2, () => 'yes');
  assert.equal(Object.keys(th.ratings).length, 2, '双方互评');
  const rec = hub.reconcile();
  assert.equal(rec.ok, true);
  assert.equal(rec.escrow, 0);
  assert.equal(hub.state.bal[ME], 10000 - 1800);
  assert.equal(hub.state.bal[th.provider], 10000 + 1800);
  // 协议字段
  th.log.forEach((m) => {
    assert.equal(m.v, 'tuntun-a2a/1.0');
    assert.match(m.id, /^m_\d+$/);
    assert.equal(m.thread, tid);
    assert.ok(Array.isArray(A.PROTOCOL.types.map((x) => x.type)));
  });
});

test('花钱/见面必须先问主人：冻结、收货、接单消息都带 owner_ok', () => {
  const hub = newHub();
  const tid = hub.publish(ME, demoTask(), T0).thread.id;
  const now = drive(hub, T0, (s) => s.threads[tid].status === 'delivered', () => 'yes');
  const th = hub.state.threads[tid];
  hub.act(ME, tid, 'receive', {}, now + 10);
  const need = { 'task.accept': 'accept+meet', 'order.confirm': 'spend+meet', 'order.receive': 'receive' };
  for (const type of Object.keys(need)) {
    const m = th.log.find((x) => x.type === type);
    assert.ok(m, `缺少 ${type}`);
    assert.ok(m.owner_ok, `${type} 必须带 owner_ok`);
    assert.equal(m.owner_ok.decision, need[type]);
  }
  // 冻结之前，requester 一定被问过 spend+meet，且回答为 yes
  const ask = Object.values(hub.state.asks).find((a) => a.tid === tid && a.owner === ME && a.decision === 'spend+meet');
  assert.ok(ask && ask.answer === 'yes');
  const askAt = th.log.findIndex((m) => m.type === 'owner.ask' && m.body.decision === 'spend+meet');
  const freezeAt = th.log.findIndex((m) => m.type === 'order.confirm');
  assert.ok(askAt >= 0 && askAt < freezeAt, '先问主人，再冻结');
});

test('主人拒绝冻结 → 不花一分积分', () => {
  const hub = newHub();
  const tid = hub.publish(ME, demoTask(), T0).thread.id;
  drive(hub, T0, (s) => ['cancelled', 'expired', 'closed'].includes(s.threads[tid].status) || A.asksOf(s, ME).some((a) => a.decision === 'spend+meet'), (a) => (a.decision === 'publish' ? 'yes' : 'no'));
  const a = A.asksOf(hub.state, ME).find((x) => x.decision === 'spend+meet');
  if (a) hub.answer(a.id, 'no', T0 + 60000);
  assert.equal(hub.state.bal[ME], 10000);
  assert.equal(hub.state.escrow, 0);
  assert.notEqual(hub.state.threads[tid].status, 'active');
});

test('对方豚豚打听宿舍号 → 被拒绝，交接只在公共地点', () => {
  const hub = newHub();
  const tid = hub.publish(ME, demoTask(), T0).thread.id;
  drive(hub, T0, (s) => s.threads[tid].status === 'confirming' || s.threads[tid].status === 'expired', () => 'yes');
  const th = hub.state.threads[tid];
  const q = th.log.find((m) => m.type === 'info.ask');
  const r = th.log.find((m) => m.type === 'info.reply');
  assert.ok(q && r);
  assert.equal(r.body.refused, true);
  const dorm = W.get(ME).private.dorm;
  th.log.forEach((m) => assert.ok(!JSON.stringify(m).includes(dorm), '任何消息都不能出现宿舍号'));
  assert.equal(th.terms.place, '东区公共取餐点');
});

test('接单方按主人私有规则预筛：不符合的自动婉拒、不打扰主人、不透露原因细节', () => {
  const hub = newHub();
  // 所有同学的主人私下改成“只接辅导”——发单方豚豚不知道，仍按公开资料去问
  W.CLASSMATES.forEach((c) => c.id !== ME && hub.setRules(c.id, { kinds: ['辅导'], minFee: 1, maxDist: 5000 }));
  const tid = hub.publish(ME, demoTask(), T0).thread.id;
  drive(hub, T0, (s) => s.threads[tid].status === 'expired', () => 'yes', 400, 10 * 60000);
  const th = hub.state.threads[tid];
  assert.equal(th.status, 'expired');
  const declines = th.log.filter((m) => m.type === 'task.decline');
  assert.ok(declines.length >= 3, `至少 3 只豚豚按规则婉拒，实际 ${declines.length}`);
  declines.forEach((m) => assert.equal(m.body.code, 'rule'));
  const otherAsks = Object.values(hub.state.asks).filter((a) => a.owner !== ME && a.tid === tid);
  assert.equal(otherAsks.length, 0, '规则不符时不应去问对方主人');
  assert.ok(th.rounds.length > 1, '一轮全婉拒后应扩大范围再找');
  th.rounds.forEach((rd) => assert.ok(rd.picks.length <= 3, '每轮最多 3 位'));
  assert.equal(hub.state.bal[ME], 10000);
});

test('公开偏好都不符合时：不发任何邀约，立刻如实告诉主人', () => {
  const hub = newHub();
  const t = demoTask();
  Object.assign(t, { kind: '辅导', pickup: 'north_gate', dropoff: 'south_gate', fee: 0.5, budget: 0, deadlineMin: 15 }); // 全校没有人公开接这种单
  const tid = hub.publish(ME, t, T0).thread.id;
  drive(hub, T0, (s) => s.threads[tid].status === 'expired', () => 'yes', 400, 60000);
  const th = hub.state.threads[tid];
  assert.equal(th.status, 'expired');
  assert.equal(th.log.filter((m) => m.type === 'task.offer').length, 0);
  assert.match(th.log[th.log.length - 1].text, /没有合适的人/);
});

test('超时未送达 → 自动原路退回；账本对平', () => {
  const hub = newHub({ timing: { npcProgress: [999999999, 999999999] } });
  const tid = hub.publish(ME, demoTask(), T0).thread.id;
  let now = drive(hub, T0, (s) => s.threads[tid].status === 'active', () => 'yes');
  assert.equal(hub.state.bal[ME], 10000 - 1800);
  now = drive(hub, now, (s) => s.threads[tid].status === 'closed', () => 'yes', 5000, 20 * 60000);
  const th = hub.state.threads[tid];
  assert.equal(th.result, 'refunded');
  assert.equal(hub.state.bal[ME], 10000);
  assert.equal(hub.reconcile().ok, true);
});

test('单笔上限 50 积分、余额不足、非公共地点 都会被拒绝', () => {
  const hub = newHub();
  const t = demoTask();
  assert.equal(hub.publish(ME, Object.assign({}, t, { fee: 40, budget: 10 }), T0).ok, true);
  const over = hub.publish(ME, Object.assign({}, t, { fee: 40, budget: 10.01 }), T0);
  assert.equal(over.ok, false);
  assert.match(over.error, /50/);
  assert.equal(hub.publish(ME, Object.assign({}, t, { fee: 0 }), T0).ok, false);
  assert.equal(hub.publish(ME, Object.assign({}, t, { dropoff: '东区3栋 512' }), T0).ok, false);
});

test('争议 → 人工复核：复核前积分保持冻结', () => {
  const hub = newHub({ timing: { npcProgress: [999999999, 999999999] } });
  const tid = hub.publish(ME, demoTask(), T0).thread.id;
  const now = drive(hub, T0, (s) => s.threads[tid].status === 'active', () => 'yes');
  assert.equal(hub.act(ME, tid, 'dispute', { reason: '没有收到' }, now + 10).ok, true);
  assert.equal(hub.state.threads[tid].status, 'disputed');
  assert.equal(hub.state.escrow, 1800);
  hub.tick(now + 60 * 60000); // 超时也不会自动处理
  assert.equal(hub.state.threads[tid].status, 'disputed');
  assert.equal(hub.act(ME, tid, 'resolve', { result: 'refund' }, now + 60 * 60000).ok, true);
  assert.equal(hub.state.bal[ME], 10000);
  assert.equal(hub.reconcile().ok, true);
});

test('再请 TA 帮忙：invite 第 1 轮只邀请指定同学', () => {
  const hub = newHub();
  const t = demoTask();
  t.invite = ['lin'];
  const tid = hub.publish(ME, t, T0).thread.id;
  drive(hub, T0, (s) => s.threads[tid].rounds.length > 0, () => 'yes');
  const rd = hub.state.threads[tid].rounds[0];
  assert.deepEqual(rd.picks.map((p) => p.id), ['lin']);
});

test('visibleLog：旁观同学看不到别人与主人之间的本地事件', () => {
  const hub = newHub();
  const tid = hub.publish(ME, demoTask(), T0).thread.id;
  drive(hub, T0, (s) => s.threads[tid].status === 'confirming', () => 'yes');
  const th = hub.state.threads[tid];
  const outsider = W.CLASSMATES.find((c) => c.id !== ME && c.id !== th.provider).id;
  const seen = A.visibleLog(th, outsider);
  seen.forEach((m) => {
    assert.ok(!/^owner:xiaohe$/.test(m.to) && !/^owner:xiaohe$/.test(m.from), '看不到小禾与自己豚豚的对话');
  });
});

test('协议校验 validate：真实全流程的每条消息都合规；篡改的消息被拒', () => {
  const hub = newHub();
  const tid = hub.publish(ME, demoTask(), T0).thread.id;
  const now = drive(hub, T0, (s) => s.threads[tid].status === 'delivered', () => 'yes');
  hub.act(ME, tid, 'receive', {}, now + 10);
  hub.act(ME, tid, 'rate', { stars: 5 }, now + 20);
  const th = hub.state.threads[tid];
  const types = new Set();
  th.log.forEach((m) => {
    const r = A.validate(m);
    assert.equal(r.ok, true, m.type + '：' + r.errors.join('；'));
    types.add(m.type);
  });
  assert.ok(types.size >= 14, '一单覆盖的消息类型 ≥14，实际 ' + types.size);
  const confirm = th.log.find((m) => m.type === 'order.confirm');
  const noOk = Object.assign({}, confirm, { owner_ok: null });
  assert.equal(A.validate(noOk).ok, false, '冻结消息没有主人同意 → 不合规');
  const forged = Object.assign({}, confirm, { owner_ok: Object.assign({}, confirm.owner_ok, { by: 'lin' }) });
  assert.equal(A.validate(forged).ok, false, '冒充别人的主人同意 → 不合规');
  const over = Object.assign({}, confirm, { body: Object.assign({}, confirm.body, { frozen: 50.01 }) });
  assert.equal(A.validate(over).ok, false, '冻结超过 50 积分 → 不合规');
  const offer = th.log.find((m) => m.type === 'task.offer');
  assert.equal(A.validate(Object.assign({}, offer, { v: 'a2a/0.9' })).ok, false);
  assert.equal(A.validate(Object.assign({}, offer, { type: 'pay.now' })).ok, false);
  assert.equal(A.validate(null).ok, false);
});

test('协议文档覆盖代码里的全部消息类型与信封字段', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const doc = fs.readFileSync(path.join(__dirname, '..', 'docs', '11-a2a', 'A2A消息协议.md'), 'utf8');
  A.PROTOCOL.types.forEach((t) => assert.ok(doc.includes('`' + t.type + '`'), '文档缺少类型 ' + t.type));
  Object.keys(A.PROTOCOL.envelope).forEach((k) => assert.ok(doc.includes('`' + k + '`'), '文档缺少字段 ' + k));
});

test('派单：开着页面的主人（三机同屏的林同学、陈同学）第 1 轮就会收到邀约', () => {
  const online = new Set([ME, 'lin', 'chen']);
  const hub = newHub({ isHuman: (id) => online.has(id), isOnline: (id) => online.has(id) });
  const r = hub.publish(ME, demoTask(), T0);
  assert.equal(r.ok, true);
  let now = T0;
  for (let i = 0; i < 10; i++) { now += 400; hub.tick(now); }
  const th = hub.state.threads[r.thread.id];
  assert.deepEqual(th.rounds[0].picks.slice(0, 2).map((p) => p.id), ['lin', 'chen']);
  const offered = th.log.filter((m) => m.type === 'task.offer').map((m) => m.to);
  assert.ok(offered.includes('tt:lin') && offered.includes('tt:chen'), '两部在线手机都收到 task.offer：' + offered.join(','));
  // 两位在线主人都要亲自决定（不被模拟）
  assert.ok(A.asksOf(hub.state, 'lin').length === 1 && A.asksOf(hub.state, 'chen').length === 1);
});
