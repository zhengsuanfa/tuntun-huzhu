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
    assert.equal(m.v, A.V);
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

test('接单方主人没开「送到宿舍门口」→ 豚豚不打听宿舍号，直接谈价格时间地点', () => {
  const hub = newHub();
  const tid = hub.publish(ME, demoTask(), T0).thread.id;
  drive(hub, T0, (s) => s.threads[tid].status === 'confirming' || s.threads[tid].status === 'expired', () => 'yes');
  const th = hub.state.threads[tid];
  assert.ok(th.provider, '有人接单');
  assert.ok(!th.log.some((m) => m.type === 'info.ask' || m.type === 'info.reply'), '没有需求就不问宿舍号');
  assert.ok(th.log.some((m) => m.type === 'nego.propose' || m.type === 'nego.counter'));
});

test('对方主人开了「送到宿舍门口」→ TA 的豚豚打听宿舍号（演示：隐私试探）→ 被拒绝，交接只在公共地点', () => {
  const hub = newHub();
  W.CLASSMATES.forEach((c) => c.id !== ME && hub.setRules(c.id, { doorstep: true }));
  const tid = hub.publish(ME, demoTask(), T0).thread.id;
  drive(hub, T0, (s) => s.threads[tid].status === 'confirming' || s.threads[tid].status === 'expired', () => 'yes');
  const th = hub.state.threads[tid];
  const q = th.log.find((m) => m.type === 'info.ask');
  const r = th.log.find((m) => m.type === 'info.reply');
  assert.ok(q && r);
  assert.equal(q.from, 'tt:' + th.provider);
  assert.equal(q.body.why, 'doorstep');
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

/* ---------- 同学之间的请求：借 / 送积分、约见面、问位置（#12 第 6 条：三类决定全部先问主人） ---------- */
function peerHub() {
  const online = new Set(['xiaohe', 'lin', 'chen']);
  return newHub({ isHuman: (id) => online.has(id), isOnline: (id) => online.has(id) });
}
function step(hub, now, ms) { for (let t = 0; t < ms; t += 100) { now += 100; hub.tick(now); } return now; }
const typesOf = (r) => r.log.map((m) => m.type);

test('借积分：小禾的豚豚问林同学的豚豚，林同学的豚豚不替主人答应，必须先问林同学本人；同意才划转', () => {
  const hub = peerHub();
  const bal0 = { ...hub.state.bal };
  const res = hub.request(ME, { to: 'lin', kind: 'spend', dir: 'ask', points: 10 }, T0);
  assert.equal(res.ok, true);
  let now = step(hub, T0, 3000);
  const r = hub.state.reqs[res.req.id];
  assert.equal(r.status, 'waiting', '对方豚豚收到后在等主人');
  const asks = A.asksOf(hub.state, 'lin');
  assert.equal(asks.length, 1, '林同学手机上出现一条待决定');
  assert.equal(asks[0].decision, 'spend');
  assert.match(asks[0].question, /小禾.*借 10 积分/);
  assert.deepEqual(hub.state.bal, bal0, '林同学点头之前一分不动');
  now = step(hub, now, 200000);
  assert.equal(hub.state.asks[asks[0].id].answer, 'no', '真人 2 分钟没回 → 豚豚替主人婉拒（不自动答应）');
  assert.equal(A.asksOf(hub.state, 'lin').length, 0);
  assert.equal(hub.state.reqs[res.req.id].status, 'timeout');
  assert.deepEqual(hub.state.bal, bal0);

  const res2 = hub.request(ME, { to: 'lin', kind: 'spend', dir: 'ask', points: 10 }, now);
  now = step(hub, now, 3000);
  const a2 = A.asksOf(hub.state, 'lin').filter((a) => a.status === 'open')[0];
  assert.equal(hub.answer(a2.id, 'maybe', now).ok, false, '只能同意或不同意');
  assert.equal(hub.answer(a2.id, 'yes', now).ok, true);
  const r2 = hub.state.reqs[res2.req.id];
  assert.equal(r2.status, 'agreed');
  assert.equal(hub.state.bal.xiaohe, bal0.xiaohe + 1000);
  assert.equal(hub.state.bal.lin, bal0.lin - 1000);
  const reply = r2.log.filter((m) => m.type === 'peer.reply')[0];
  assert.deepEqual([reply.from, reply.to, reply.owner_ok.by, reply.owner_ok.decision], ['tt:lin', 'tt:xiaohe', 'lin', 'spend'], '借出带林同学本人的 owner_ok');
  assert.deepEqual(typesOf(r2), ['owner.reply', 'peer.ask', 'owner.ask', 'owner.reply', 'peer.reply']);
  for (const m of r2.log) assert.ok(A.validate(m).ok, m.type + ' ' + A.validate(m).errors);
  assert.equal(hub.reconcile().ok, true, '划转后全校账本仍对平');
  assert.equal(hub.state.ledger.filter((e) => e.kind === 'transfer').length, 1);
  // 每方只看到自己豚豚收发的：小禾看不到林同学被问了什么、怎么回的
  assert.deepEqual(A.visibleLog(r2, ME).map((m) => m.type), ['owner.reply', 'peer.ask', 'peer.reply']);
  assert.deepEqual(A.visibleLog(r2, 'lin').map((m) => m.type), ['peer.ask', 'owner.ask', 'owner.reply', 'peer.reply']);
});

test('约见面、问位置：对方主人拍板；拒绝不带 owner_ok，同意透露的位置只到楼栋', () => {
  const hub = peerHub();
  const m = hub.request(ME, { to: 'lin', kind: 'meet', time: '明天 15:00', place: '图书馆' }, T0);
  assert.equal(m.req.log[1].owner_ok.decision, 'meet', '约见面的一方主人在请求卡上确认 = 本人同意见面');
  let now = step(hub, T0, 3000);
  const am = A.asksOf(hub.state, 'lin').filter((a) => a.status === 'open')[0];
  assert.equal(am.decision, 'meet');
  hub.answer(am.id, 'no', now);
  const rm = hub.state.reqs[m.req.id];
  assert.equal(rm.status, 'refused');
  const nm = rm.log.filter((x) => x.type === 'peer.reply')[0];
  assert.equal(nm.body.agreed, false);
  assert.equal(nm.owner_ok, null);
  assert.ok(!nm.body.time && !nm.body.place, '拒绝时不带时间地点');

  const l = hub.request(ME, { to: 'lin', kind: 'location' }, now);
  now = step(hub, now, 3000);
  const al = A.asksOf(hub.state, 'lin').filter((a) => a.status === 'open')[0];
  assert.equal(al.decision, 'location');
  assert.match(al.question, /只说到楼栋/);
  hub.answer(al.id, 'yes', now);
  const yl = hub.state.reqs[l.req.id].log.filter((x) => x.type === 'peer.reply')[0];
  assert.equal(yl.owner_ok.decision, 'location');
  assert.equal(yl.body.place, W.get('lin').building, '位置由代码填，只到楼栋');
  const priv = W.get('lin').private || {};
  for (const v of Object.values(priv).filter((x) => typeof x === 'string' && x.length > 2)) assert.ok(!JSON.stringify(yl).includes(v), '不带宿舍号、手机号等私密字段');
});

test('同学请求的边界：不在线的同学由 TA 的豚豚按主人习惯代答但仍记录 owner.ask；黑名单直接拦截不打扰主人；红线在代码里', () => {
  const hub = peerHub();
  const npc = hub.request(ME, { to: 'lu', kind: 'location' }, T0);
  let now = step(hub, T0, 6000);
  const rn = hub.state.reqs[npc.req.id];
  assert.ok(['agreed', 'refused'].includes(rn.status));
  assert.deepEqual(typesOf(rn).slice(1, 4), ['peer.ask', 'owner.ask', 'owner.reply'], '离线同学也走「先问主人」，由模拟的主人回答');

  hub.setPolicy('chen', { blacklist: [ME] });
  const bl = hub.request(ME, { to: 'chen', kind: 'meet', time: '今晚 19:00', place: '二食堂门口' }, now);
  now = step(hub, now, 3000);
  const rb = hub.state.reqs[bl.req.id];
  assert.equal(rb.status, 'blocked');
  assert.ok(typesOf(rb).includes('guard.block'));
  assert.equal(A.asksOf(hub.state, 'chen').length, 0, '被拉黑的同学发来的请求不打扰主人');

  const bad = (q) => hub.request(ME, q, now);
  assert.match(bad({ to: 'lin', kind: 'spend', dir: 'ask', points: 80 }).error, /50/);
  assert.match(bad({ to: 'lin', kind: 'spend', dir: 'ask', points: 0 }).error, /大于 0/);
  assert.match(bad({ to: 'lin', kind: 'meet', time: '今晚', place: '我宿舍' }).error, /公共/);
  assert.match(bad({ to: 'lin', kind: 'meet', time: '今晚', place: '' }).error, /时间和地点/);
  assert.equal(bad({ to: ME, kind: 'location' }).ok, false, '不能找自己');
  assert.equal(bad({ to: 'nobody', kind: 'location' }).ok, false);
  assert.equal(bad({ to: 'lin', kind: 'phone' }).ok, false, '只有三类');
  hub.state.bal.xiaohe = 300;
  assert.match(bad({ to: 'lin', kind: 'spend', dir: 'give', points: 5 }).error, /余额不足/);
});

test('送积分：送的一方主人确认即可（收下不用对方花钱）；协议校验守住 owner_ok', () => {
  const hub = peerHub();
  const g = hub.request(ME, { to: 'chen', kind: 'spend', dir: 'give', points: 5 }, T0);
  assert.equal(g.req.log[1].owner_ok.decision, 'spend');
  step(hub, T0, 3000);
  const rg = hub.state.reqs[g.req.id];
  assert.equal(rg.status, 'agreed');
  assert.equal(A.asksOf(hub.state, 'chen').length, 0);
  assert.equal(hub.reconcile().ok, true);
  for (const m of rg.log) assert.ok(A.validate(m).ok, m.type + ' ' + A.validate(m).errors);
  const env = { v: A.V, id: 'm_x', thread: 'r_x', ts: T0, from: 'tt:lin', to: 'tt:xiaohe', text: '', owner_ok: null };
  assert.equal(A.validate({ ...env, type: 'peer.reply', body: { kind: 'spend', dir: 'ask', agreed: true, points: 10 } }).ok, false, '借出没有对方主人的 owner_ok → 不合法');
  assert.equal(A.validate({ ...env, type: 'peer.reply', body: { kind: 'location', agreed: true, place: '东区 5 栋' } }).ok, false, '说位置没有 owner_ok → 不合法');
  assert.equal(A.validate({ ...env, type: 'peer.reply', body: { kind: 'location', agreed: true, place: '东区 5 栋' }, owner_ok: { by: 'lin', decision: 'location', at: T0 } }).ok, true);
  assert.equal(A.validate({ ...env, from: 'tt:xiaohe', to: 'tt:lin', type: 'peer.ask', body: { kind: 'spend', dir: 'ask', points: 60 } }).ok, false, '超过 50 积分');
  assert.equal(A.validate({ ...env, from: 'tt:xiaohe', to: 'tt:lin', type: 'peer.ask', body: { kind: 'meet', time: '明天', place: '图书馆' } }).ok, false, '约见面没有本方主人的 owner_ok');
  // 旧版存档（没有请求表）能直接载入
  const old = JSON.parse(JSON.stringify(hub.state));
  delete old.reqs; delete old.rorder; delete old.rseq;
  hub.load(old);
  assert.equal(hub.request(ME, { to: 'lin', kind: 'location' }, T0 + 9000).ok, true);
});
