'use strict';
// #11 豚豚说的话由模型生成（引擎层）：pending → 宿主调 tt-say → voiced；等待期间这单的时钟暂停、对话不乱序；
// 宿主掉线时引擎兜底改用模板；模拟同学的决定都带 sim 标记、没有假的思考延迟。全部离线，不调用模型。
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../src/core/a2a.js');
const W = require('../src/core/world.js');
const P = require('../src/core/parse.js');
const { openDb } = require('../server/db');
const { createHubStore } = require('../server/db/hubstore');

const T0 = new Date('2026-12-18T16:00:00+08:00').getTime();
const ME = 'xiaohe';
function task() {
  const r = P.parse(P.EXAMPLES[0], T0);
  r.task.text = P.EXAMPLES[0];
  return r.task;
}
function voiceHub(extra = {}) {
  return A.createHub(Object.assign({ seed: 'voice', voice: true, isHuman: (id) => id === ME, isOnline: (id) => id === ME }, extra));
}
const pendingOf = (hub) => hub.pendingVoice();

test('豚豚的话先 pending：在线主人看不到、这单的时钟暂停；宿主生成后按原顺序出现并标 m.ai，排队的动作整体顺延', () => {
  const hub = voiceHub();
  const tid = hub.publish(ME, task(), T0).thread.id;
  let now = T0;
  for (let i = 0; i < 10; i++) { now += 200; hub.tick(now); }
  const th = hub.state.threads[tid];
  const waiting = pendingOf(hub);
  assert.ok(waiting.length >= 1, '邀约在等模型');
  assert.ok(waiting.every((p) => ['match.round', 'task.offer'].includes(p.type) && p.persona && p.text), '交给宿主的是事实骨架 + 发送方性格');
  assert.equal(waiting[0].type, 'match.round', '先向主人汇报这一轮问谁（也由模型生成）');
  const seen = A.visibleLog(th, ME);
  assert.ok(!seen.some((m) => m.pending), '在线主人看不到还在等的话');
  const firstPending = th.log.findIndex((m) => m.pending);
  assert.ok(!seen.some((m) => th.log.indexOf(m) > firstPending), '在等的话之后的消息也先不显示（保证顺序）');
  // 再过 20 秒：这单的时钟暂停，对方豚豚收不到邀约，不会回复
  for (let i = 0; i < 100; i++) { now += 200; hub.tick(now); }
  assert.ok(!th.log.some((m) => m.type === 'task.accept' || m.type === 'task.decline' || (m.type === 'owner.ask' && m.to !== 'owner:' + ME)));
  // 宿主生成完毕：按顺序发出
  const voicedAt = now;
  let k = 0;
  while (pendingOf(hub).length && k++ < 20) {
    pendingOf(hub).forEach((p) => hub.voiced(p.tid, p.id, { text: '（模型）' + p.text, model: 'qwen4-max' }, now));
    for (let i = 0; i < 5; i++) { now += 200; hub.tick(now); }
  }
  const offers = th.log.filter((m) => m.type === 'task.offer');
  assert.ok(offers.length >= 1 && offers.every((m) => m.ai && m.ai.source === 'saig' && m.ai.model === 'qwen4-max' && m.text.startsWith('（模型）')));
  assert.ok(offers.every((m) => m.ai.template && !m.ai.template.startsWith('（模型）')), '记下模板原话');
  const firstReply = th.log.find((m) => m.type === 'owner.ask' && m.to !== 'owner:' + ME);
  assert.ok(firstReply && firstReply.ts >= voicedAt + hub.timing.offerDelay, '对方豚豚在邀约真正发出后才收到（时钟顺延）');
  assert.ok(A.visibleLog(th, ME).some((m) => m.type === 'task.offer'), '发出后主人看得到');
  assert.equal(hub.state.hold, undefined, '全部发出后不再暂停');
});

test('问主人的话也先生成：生成前主人看不到这个决定、也不能抢答；生成后才出现', () => {
  const hub = voiceHub();
  const tid = hub.publish(ME, task(), T0).thread.id;
  let now = T0;
  let ask = null;
  for (let i = 0; i < 3000 && !ask; i++) {
    now += 200; hub.tick(now);
    pendingOf(hub).forEach((p) => {
      if (p.type === 'owner.ask') ask = p;
      else hub.voiced(p.tid, p.id, { text: p.text + '～', model: 'm' }, now);
    });
  }
  assert.ok(ask, '轮到问主人');
  const a = hub.state.asks[ask.body.ask];
  assert.equal(a.pending, true);
  assert.equal(A.asksOf(hub.state, ME).length, 0, '生成前不显示这个决定');
  assert.equal(hub.answer(a.id, 'yes', now).ok, false, '生成前不能抢答');
  hub.voiced(tid, ask.id, { why: 'BAD_OUTPUT' }, now);
  const m = hub.state.threads[tid].log.find((x) => x.id === ask.id);
  assert.equal(m.tpl, 'BAD_OUTPUT', '模型失败 → 用模板原话并写明原因');
  assert.equal(m.ai, undefined);
  assert.equal(A.asksOf(hub.state, ME).length, 1, '发出后主人看得到');
  assert.equal(hub.answer(a.id, 'yes', now).ok, true);
});

test('宿主掉线 / 重启：等了 voiceMax 还没发出的话由引擎改用模板（标 TIMEOUT），对话不会卡住', () => {
  const hub = voiceHub({ timing: { voiceMax: 5000 } });
  const tid = hub.publish(ME, task(), T0).thread.id;
  let now = T0;
  for (let i = 0; i < 400; i++) { now += 200; hub.tick(now); }
  const th = hub.state.threads[tid];
  assert.ok(th.log.some((m) => m.tpl === 'TIMEOUT'));
  assert.ok(th.log.some((m) => m.type === 'task.accept' || m.type === 'task.decline'), '兜底后对话继续');
  assert.ok(!th.log.some((m) => m.ai));
});

test('关闭生成（未配置 / 停用）：在等的话立刻改用模板；没人在线时根本不等', () => {
  const hub = voiceHub();
  hub.publish(ME, task(), T0);
  let now = T0;
  for (let i = 0; i < 10; i++) { now += 200; hub.tick(now); }
  assert.ok(pendingOf(hub).length >= 1);
  hub.setVoice(false, 'NOT_CONFIGURED');
  assert.equal(pendingOf(hub).length, 0);
  assert.ok(Object.values(hub.state.threads).flatMap((t) => t.log).some((m) => m.tpl === 'NOT_CONFIGURED'));

  const off = A.createHub({ seed: 'voice', voice: true, isHuman: () => false, isOnline: () => false });
  off.publish(ME, task(), T0);
  for (let i = 0, t = T0; i < 50; i++) { t += 200; off.tick(t); }
  assert.equal(off.pendingVoice().length, 0, '没有在线真人看得到的话不调用模型');
});

test('模拟同学：替不在线的主人做的决定和由此发出的话都带 sim；没有假的思考延迟（收到邀约当刻答复）', () => {
  const hub = A.createHub({ seed: 'voice', isHuman: (id) => id === ME });
  const tid = hub.publish(ME, task(), T0).thread.id;
  let now = T0;
  for (let i = 0; i < 9000 && hub.state.threads[tid].status !== 'closed'; i++) {
    now += 200; hub.tick(now);
    for (const a of A.asksOf(hub.state, ME)) hub.answer(a.id, 'yes', now);
    const th = hub.state.threads[tid];
    if (th.status === 'delivered') hub.act(ME, tid, 'receive', {}, now);
  }
  for (let i = 0; i < 100; i++) { now += 200; hub.tick(now); }
  const th = hub.state.threads[tid];
  assert.equal(th.status, 'closed');
  const npcAsks = Object.values(hub.state.asks).filter((a) => a.tid === tid && a.owner !== ME);
  assert.ok(npcAsks.length >= 1 && npcAsks.every((a) => a.sim), '问模拟同学的决定标 sim');
  for (const a of npcAsks) {
    const q = th.log.find((m) => m.type === 'owner.ask' && m.body.ask === a.id);
    const r = th.log.find((m) => m.type === 'owner.reply' && m.body.ask === a.id);
    if (r) assert.equal(r.ts, q.ts, '模拟同学当刻答复（没有 1.4–2.6 秒的假延迟）');
  }
  const acc = th.log.find((m) => m.type === 'task.accept');
  assert.equal(acc.sim, true, '模拟同学同意接单的话标 sim');
  assert.equal(th.responses[th.provider].sim, true);
  assert.ok(th.log.filter((m) => m.type === 'order.progress').every((m) => m.sim), '模拟履约');
  assert.equal(th.ratings[th.provider] && th.ratings[th.provider].sim, true, '模拟同学的评价标 sim');
  assert.ok(!th.log.some((m) => m.sim && (m.from === 'tt:' + ME || m.from === 'owner:' + ME)), '真人的话从不标 sim');
});

test('voiceStats：一段对话里几句 SAIG 生成、几句模板（不含还在等的、不含发布确认）', () => {
  const log = [
    { from: 'tt:a', type: 'task.offer', ai: { source: 'saig' } },
    { from: 'tt:a', type: 'task.cancel', tpl: 'TIMEOUT' },
    { from: 'tt:a', type: 'match.round' },
    { from: 'tt:a', type: 'owner.ask', body: { decision: 'publish' } },
    { from: 'tt:a', type: 'task.offer', pending: true },
    { from: 'owner:a', type: 'owner.reply' },
    { from: 'system', type: 'order.close' }
  ];
  assert.deepEqual(A.voiceStats(log), { saig: 1, tpl: 2 });
});

test('等模型的话、模板原因、模拟标记、暂停中的时钟都能落库，重启后原样恢复', () => {
  const db = openDb(':memory:');
  const store = createHubStore(db);
  const hub = voiceHub();
  hub.publish(ME, task(), T0);
  let now = T0;
  for (let i = 0; i < 10; i++) { now += 200; hub.tick(now); }
  const p = pendingOf(hub);
  assert.ok(p.length >= 2);
  hub.voiced(p[0].tid, p[0].id, { why: 'TIMEOUT' }, now);
  store.save(hub.state, now);
  const back = createHubStore(db).load();
  assert.deepEqual(JSON.parse(JSON.stringify(back)), JSON.parse(JSON.stringify(hub.state)));
  const again = voiceHub({ state: back });
  assert.equal(again.pendingVoice().length, p.length - 1, '重启后宿主还能接着生成');
  assert.ok(W.get(ME));
});
