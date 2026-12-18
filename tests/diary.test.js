'use strict';
// #16 豚豚日记：日记必须如实记录协商过程——每一轮、每次婉拒和理由、每次还价、隐私拒绝、主人的每个决定；数字不能编造
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../src/core/diary.js');
const P = require('../src/core/persona.js');
const W = require('../src/core/world.js');

const MONEY = /¥|元|人民币|微信支付|收款码|充值|提现|银行卡/;
const TYPES = new Set(['task.offer', 'task.accept', 'task.decline', 'task.cancel', 'info.ask', 'info.reply', 'nego.propose', 'nego.counter', 'nego.agree',
  'owner.ask', 'owner.reply', 'order.confirm', 'order.progress', 'order.receive', 'order.close', 'rating.submit', 'guard.block', 'match.round', 'match.found']);

const diaries = D.samples();
const text = (d) => [d.title].concat(d.paragraphs).join('\n');
const clock = (ts) => D.clock(ts);

/** 独立于 diary.js 的实现：从原始消息收集所有「合法数字」 */
function numberUniverse(thread) {
  const nums = new Set();
  const add = (n) => nums.add(String(Number(n)));
  const walk = (v) => {
    if (typeof v === 'number') add(v);
    else if (typeof v === 'string') (v.match(/\d+(?:\.\d+)?/g) || []).forEach(add);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  const rounds = {};
  thread.forEach((m) => {
    walk(m.body);
    const d = new Date(m.ts + 8 * 3600000);
    [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()].forEach(add);
    if (m.type === 'match.round') rounds[m.body.round] = m.body.picks.length;
  });
  // 只允许从记录里「数」出来的计数：每轮人数、轮数、总邀约人数、评价条数
  Object.values(rounds).forEach(add);
  add(Object.keys(rounds).length);
  add(new Set(thread.filter((m) => m.type === 'task.offer').map((m) => m.to)).size);
  add(thread.filter((m) => m.type === 'rating.submit').length);
  return nums;
}

test('SAMPLES：3 个示例 thread 与 a2a 引擎格式一致（版本、id、时间升序、类型、金额为数字积分）', () => {
  assert.equal(D.SAMPLES.length, 3);
  assert.deepEqual(D.SAMPLE_META.map((m) => m.persona), ['gentle', 'lively', 'calm']);
  assert.deepEqual(D.SAMPLE_META.map((m) => m.viewer), ['xiaohe', 'lin', 'chen']);
  D.SAMPLES.forEach((th, i) => {
    const ids = new Set();
    th.forEach((m, j) => {
      assert.equal(m.v, 'tuntun-a2a/1.0');
      assert.match(m.id, /^m_\d+$/); assert.ok(!ids.has(m.id)); ids.add(m.id);
      assert.equal(m.thread, D.SAMPLE_META[i].thread);
      assert.ok(TYPES.has(m.type), m.type);
      assert.match(m.from, /^(tt|owner):[a-z]+$|^system$/);
      assert.match(m.to, /^(tt|owner):[a-z]+$|^\*$/);
      if (j) assert.ok(m.ts > th[j - 1].ts, '时间戳必须严格递增');
      assert.equal(typeof m.text, 'string'); assert.doesNotMatch(m.text, MONEY);
      [m.from, m.to].forEach((a) => { const id = a.replace(/^(tt|owner):/, ''); if (a.includes(':')) assert.ok(W.get(id), '只出现 world.js 里的虚构同学：' + id); });
      if (m.type === 'order.confirm') ['fee', 'budget', 'frozen'].forEach((k) => assert.equal(typeof m.body[k], 'number'));
      if (m.type === 'owner.reply') assert.ok(['yes', 'no'].includes(m.body.answer));
      if (['task.accept', 'order.confirm', 'order.receive', 'rating.submit'].includes(m.type)) assert.ok(m.owner_ok && m.owner_ok.by && m.owner_ok.decision, m.type + ' 需要主人授权');
    });
    assert.ok(th.some((m) => m.type === 'match.round') && th.some((m) => m.type === 'match.found'));
  });
  // 场景要素：示例 1 有还价；示例 2 有隐私拒绝 + 同意后才说大概位置；示例 3 第 1 轮全婉拒、第 2 轮成交
  assert.ok(D.SAMPLES[0].some((m) => m.type === 'nego.counter' && m.body.fee === 4));
  assert.ok(D.SAMPLES[1].filter((m) => m.type === 'info.reply' && m.body.refused).length >= 2);
  assert.ok(D.SAMPLES[1].some((m) => m.type === 'owner.reply' && m.body.decision === 'location' && m.body.answer === 'yes'));
  const r3 = D.SAMPLES[2].filter((m) => m.type === 'match.round');
  assert.equal(r3.length, 2);
  r3[0].body.picks.forEach((p) => assert.ok(D.SAMPLES[2].some((m) => m.type === 'task.decline' && m.from === 'tt:' + p.id), p.id + ' 应婉拒'));
});

test('日记结构：标题、心情、段落、事实、带 HH:MM 的时间线、分享图节点', () => {
  diaries.forEach((d, i) => {
    assert.equal(d.persona, D.SAMPLE_META[i].persona);
    assert.equal(d.personaName, P.LIST[d.persona].name);
    assert.equal(d.id, 'd_' + D.SAMPLE_META[i].thread + '_' + D.SAMPLE_META[i].viewer);
    assert.ok(d.title && d.mood && d.paragraphs.length >= 4);
    assert.ok(d.highlights.length >= 3 && d.highlights.length <= 4);
    assert.match(d.date, /^2026-12-1[5-7]$/);
    for (const k of ['counterpart', 'item', 'place', 'time', 'fee', 'budget', 'rounds', 'outcome', 'outcomeText']) assert.ok(k in d.facts, k);
    assert.ok(d.timeline.length >= 10);
    d.timeline.forEach((t) => { assert.match(t.time, /^\d{2}:\d{2}$/); assert.ok(t.label); });
    assert.ok(d.nodes.length >= 3 && d.nodes.length <= 5);
    assert.doesNotMatch(text(d) + d.highlights.join(''), MONEY);
  });
});

test('关键事实：费用 / 地点 / 时间 / 预算 / 轮次 / 结果都取自记录', () => {
  const [a, b, c] = diaries;
  assert.deepEqual([a.facts.counterpart, a.facts.fee, a.facts.place, a.facts.time, a.facts.budget, a.facts.frozen, a.facts.rounds, a.facts.outcome, a.facts.amount],
    ['林同学', 4, '东区公共取餐点', '18:00 前', 15, 19, 1, 'released', 19]);
  assert.deepEqual([b.facts.counterpart, b.facts.fee, b.facts.place, b.facts.rounds, b.facts.outcome, b.role], ['小禾', 3, '东区公共取餐点', 1, 'released', 'provider']);
  assert.deepEqual([c.facts.counterpart, c.facts.fee, c.facts.place, c.facts.time, c.facts.budget, c.facts.frozen, c.facts.rounds], ['陆同学', 4, '教学楼 A', '15:40', 6, 10, 2]);
});

test('verify()：3 篇示例日记全部通过逐项核对', () => {
  diaries.forEach((d, i) => {
    const v = D.verify(d, D.SAMPLES[i]);
    const bad = v.checks.filter((c) => !c.ok).map((c) => c.key + '：' + c.detail);
    assert.equal(v.ok, true, bad.join('；'));
    assert.ok(v.total >= 18);
  });
});

test('每一轮、每位被邀请的同学、每个婉拒理由、每次还价、每次主人决定都写进了日记', () => {
  diaries.forEach((d, i) => {
    const th = D.SAMPLES[i], t = text(d), paras = d.paragraphs;
    const viewer = D.SAMPLE_META[i].viewer;
    th.filter((m) => m.type === 'match.round').forEach((m) => {
      assert.ok(t.includes('第 ' + m.body.round + ' 轮'), '缺第 ' + m.body.round + ' 轮');
      m.body.picks.forEach((p) => assert.ok(p.id === viewer || t.includes(W.get(p.id).name), '缺 ' + p.id));
    });
    th.filter((m) => m.type === 'task.decline').forEach((m) => assert.ok(t.includes(m.body.reason), '缺婉拒理由：' + m.body.reason));
    th.filter((m) => m.type === 'nego.counter').forEach((m) => {
      assert.ok(t.includes(m.body.why), '缺还价理由');
      if (m.body.fee != null) assert.ok(t.includes(m.body.fee + ' 积分'));
      if (m.body.time) assert.ok(t.includes(m.body.time));
      if (m.body.place) assert.ok(t.includes(m.body.place));
    });
    th.filter((m) => m.type === 'info.reply').forEach((m) => assert.ok(t.includes(m.body.refused ? m.body.reason : m.body.answer), '缺隐私回复'));
    // 主人决定：同一段里有「谁」+「决定的关键词」
    const KEY = { publish: /发布|发出/, accept: /接/, spend: /积分/, 'spend+meet': /冻结|交接/, location: /位置/ };
    th.filter((m) => m.type === 'owner.reply').forEach((m) => {
      const who = m.from.replace('owner:', '');
      const ok = paras.some((s) => (who === viewer ? /你|主人|我/.test(s) : s.includes(W.get(who).name)) && KEY[m.body.decision].test(s));
      assert.ok(ok, `缺主人决定 ${who} ${m.body.decision}`);
    });
    th.filter((m) => m.type === 'rating.submit').forEach((m) => assert.ok(t.includes(m.body.stars + ' 星')));
    const close = th.find((m) => m.type === 'order.close');
    assert.ok(t.includes(close.body.amount + ' 积分'));
  });
});

test('日记里的每个数字都能在原始记录里找到（独立复算，不靠 verify）', () => {
  diaries.forEach((d, i) => {
    const U = numberUniverse(D.SAMPLES[i]);
    const s = [d.title].concat(d.paragraphs, d.highlights, d.timeline.map((t) => t.label)).join('\n')
      .replace(/(^|[：；。\s])\d{1,2}）/g, '$1'); // 冷静口吻的「1）2）」是列表编号
    const bad = (s.match(/\d+(?:\.\d+)?/g) || []).filter((n) => !U.has(String(Number(n))));
    assert.deepEqual(bad, [], `${d.id} 出现记录里没有的数字`);
    // 时间点必须是消息时间戳或记录里写明的时刻
    const okTimes = new Set(D.SAMPLES[i].map((m) => clock(m.ts)));
    JSON.stringify(D.SAMPLES[i].map((m) => m.body)).replace(/\d{1,2}:\d{2}/g, (x) => okTimes.add(x));
    (text(d).match(/\d{1,2}:\d{2}/g) || []).forEach((x) => assert.ok(okTimes.has(x), '时间点不在记录里：' + x));
  });
});

test('隐私：日记不出现参与同学的手机号、宿舍号、微信号', () => {
  diaries.forEach((d) => {
    const all = JSON.stringify({ t: d.title, p: d.paragraphs, h: d.highlights, tl: d.timeline });
    W.CLASSMATES.forEach((c) => { assert.ok(!all.includes(c.private.phone)); assert.ok(!all.includes(c.private.dorm)); assert.ok(!all.includes(c.private.wechat)); });
  });
  const lin = diaries[1];
  assert.match(text(lin), /手机号/); assert.match(text(lin), /北门驿站附近/);
});

test('口吻：每篇日记都被 check() 认成所选性格；同一张单换 3 种性格重写，事实不变且都通过核对', () => {
  diaries.forEach((d) => assert.equal(P.check(text(d), d.persona).best, d.persona, d.id));
  D.SAMPLES.forEach((th, i) => {
    const vs = P.IDS.map((p) => D.fromThread(th, D.SAMPLE_META[i].viewer, { persona: p }));
    vs.forEach((d, k) => {
      assert.equal(d.persona, P.IDS[k]);
      assert.equal(P.check(text(d), d.persona).best, d.persona, `${d.id} 改写成 ${d.persona}`);
      assert.equal(D.verify(d, th).ok, true, `${d.id} 改写成 ${d.persona} 未通过核对`);
      assert.deepEqual(d.facts, vs[0].facts, '换性格不能改事实');
    });
    assert.equal(new Set(vs.map((d) => d.paragraphs.join(''))).size, 3, '三种性格写法应不同');
  });
});

test('篡改检测：改了费用 / 编了数字 / 漏了一轮，verify 都会发现', () => {
  const th = D.SAMPLES[0];
  const base = D.fromThread(th, 'xiaohe');
  const a = JSON.parse(JSON.stringify(base)); a.facts.fee = 5;
  assert.equal(D.verify(a, th).checks.find((c) => c.key === 'fee').ok, false);
  const b = JSON.parse(JSON.stringify(base)); b.paragraphs[1] += '一共等了 37 分钟。';
  assert.equal(D.verify(b, th).checks.find((c) => c.key === 'numbers').ok, false);
  const c = JSON.parse(JSON.stringify(base)); c.paragraphs[1] = c.paragraphs[1].replace(/第 1 轮/g, '首轮');
  assert.equal(D.verify(c, th).checks.find((k) => k.key === 'rounds_cover').ok, false);
  const e = JSON.parse(JSON.stringify(base)); e.paragraphs.push('还顺便问了赵同学。');
  assert.equal(D.verify(e, th).checks.find((k) => k.key === 'names').ok, false);
  const f = JSON.parse(JSON.stringify(D.fromThread(D.SAMPLES[2], 'chen'))); f.paragraphs = f.paragraphs.map((p) => p.replace('在做实验，走不开', '有事'));
  assert.equal(D.verify(f, D.SAMPLES[2]).checks.find((k) => k.key === 'declines').ok, false);
});

test('超时退回 / 系统自动放款 / 无人接单：结果和金额如实写出，未知消息类型被忽略', () => {
  const th = D.SAMPLES[0];
  const cut = th.findIndex((m) => m.type === 'order.progress' && m.body.stage === 'delivered');
  const refund = th.slice(0, cut).concat([
    { v: 'tuntun-a2a/1.0', id: 'm_9990', thread: 't_9001', ts: th[cut].ts + 3600000, from: 'system', to: 'tt:xiaohe', type: 'order.close', body: { result: 'refunded', amount: 19 }, owner_ok: null, text: '超时未完成，19 积分原路退回。' },
    { v: 'tuntun-a2a/1.0', id: 'm_9991', thread: 't_9001', ts: th[cut].ts + 3600001, from: 'tt:xiaohe', to: 'owner:xiaohe', type: 'x.future', body: { hello: 12345 }, owner_ok: null, text: '' }
  ]);
  for (const p of P.IDS) {
    const d = D.fromThread(refund, 'xiaohe', { persona: p });
    assert.equal(d.facts.outcome, 'refunded');
    assert.match(text(d), /19 积分/); assert.match(text(d), /退回/);
    assert.doesNotMatch(text(d), /12345/);
    assert.equal(D.verify(d, refund).ok, true, p + '：' + D.verify(d, refund).checks.filter((c) => !c.ok).map((c) => c.key).join(','));
  }
  const auto = th.slice(0, cut + 1).concat([{ v: 'tuntun-a2a/1.0', id: 'm_9992', thread: 't_9001', ts: th[cut].ts + 7200000, from: 'system', to: 'tt:lin', type: 'order.close', body: { result: 'released', amount: 19 }, owner_ok: null, text: '' }]);
  const da = D.fromThread(auto, 'xiaohe', { persona: 'calm' });
  assert.match(text(da), /系统自动放款 19 积分/);
  assert.equal(D.verify(da, auto).ok, true);
  // 无人接单
  const r = th.findIndex((m) => m.type === 'task.decline' && m.from === 'tt:luo');
  const exp = th.slice(0, r + 1).concat([{ v: 'tuntun-a2a/1.0', id: 'm_9993', thread: 't_9001', ts: th[r].ts + 1800000, from: 'tt:xiaohe', to: '*', type: 'task.cancel', body: { reason: '连续 3 轮无人接单' }, owner_ok: null, text: '' }]);
  const de = D.fromThread(exp, 'xiaohe', { persona: 'lively' });
  assert.equal(de.facts.outcome, 'expired');
  assert.match(text(de), /积分没动/);
});

test('fromThread 容错：接受 {log} 对象、乱序消息；upsert 去重；toText 含事实与时间线', () => {
  const th = D.SAMPLES[2];
  const shuffled = th.slice().reverse();
  const d1 = D.fromThread({ id: 't_9003', log: shuffled }, 'chen');
  const d2 = D.fromThread(th, 'chen');
  assert.deepEqual(d1.paragraphs, d2.paragraphs);
  let list = D.upsert([], d1); list = D.upsert(list, d2);
  assert.equal(list.length, 1);
  const md = D.toText(d2);
  assert.match(md, /^# /);
  assert.match(md, /交接地点：教学楼 A/);
  assert.match(md, /15:41 放款 10 积分/);
  assert.match(md, /虚拟积分沙盒/);
  assert.equal(D.fromThread([], 'xiaohe').paragraphs.length >= 1, true);
});

test('与真实 A2A 引擎联调：自动跑完的互助单，三种性格的日记都通过核对', (t) => {
  let A, Pa;
  try { A = require('../src/core/a2a.js'); Pa = require('../src/core/parse.js'); } catch (e) { t.skip('a2a.js 不可用：' + e.message); return; }
  const ME = 'xiaohe', T0 = new Date('2026-12-18T16:00:00+08:00').getTime();
  const hub = A.createHub({ seed: 'diary', isHuman: (id) => id === ME });
  const task = Pa.parse(Pa.EXAMPLES[0], T0).task;
  const tid = hub.publish(ME, task, T0).thread.id;
  let now = T0;
  for (let i = 0; i < 6000 && !['delivered', 'expired'].includes(hub.state.threads[tid].status); i++) {
    now += 400; hub.tick(now);
    for (const a of A.asksOf(hub.state, ME)) hub.answer(a.id, 'yes', now);
  }
  const th = hub.state.threads[tid];
  if (th.status === 'delivered') { hub.act(ME, tid, 'receive', {}, now + 100); hub.act(ME, tid, 'rate', { stars: 5, tags: ['准时送达'] }, now + 200); }
  for (const viewer of [ME, th.provider].filter(Boolean)) for (const p of P.IDS) {
    const d = D.fromThread(th.log, viewer, { persona: p });
    const v = D.verify(d, th.log);
    assert.equal(v.ok, true, `${viewer}/${p}：` + v.checks.filter((c) => !c.ok).map((c) => c.key + ' ' + c.detail).join('；'));
  }
});
