// #15 需求匹配：node --test tests/matching.test.js
const test = require('node:test');
const assert = require('node:assert');
const W = require('../src/core/world.js');
const M = require('../src/core/matching.js');

const LAB = { kind: '快递', title: '快递 · 小件快递', item: '小件快递', pickup: 'north_gate', dropoff: 'teach_a', deadlineMin: 60, deadlineText: '今天 18:00 前', fee: 3, budget: 0, requester: 'xiaohe' };
const task = (o) => Object.assign({}, LAB, o || {});

// 与 a2a.js prefilter() 相同的硬规则（主线给出的口径）
function prefilterFails(t, p) {
  if (p.kinds.indexOf(t.kind) < 0) return 'kind';
  const d = W.dist(p.loc, W.PLACES[t.pickup]) + W.dist(W.PLACES[t.pickup], W.PLACES[t.dropoff]);
  if (d > p.maxDist) return 'dist';
  if (t.fee + 2 < p.minFee) return 'fee';
  const dl = t.deadlineMin || 60;
  if (!(p.free || []).some((w) => w[0] < dl && w[1] > 10)) return 'time';
  return null;
}

function sampleTasks(n, seed) { return M.makeRequests(n, seed); }

test('公开权重：四项、和为 1', () => {
  assert.deepStrictEqual(Object.keys(M.WEIGHTS).sort(), ['credit', 'distance', 'time', 'willingness']);
  const sum = Object.values(M.WEIGHTS).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
});

test('排序：没有硬性阻断的在前，组内按总分单调不增；总分 = Σ 权重 × 分项', () => {
  for (const t of sampleTasks(30, 11).concat([task()])) {
    const list = M.rank(t, W.CLASSMATES, { now: t.now || 0 });
    const firstBlocked = list.findIndex((x) => x.blockers.length);
    if (firstBlocked >= 0) assert.ok(list.slice(firstBlocked).every((x) => x.blockers.length), '阻断的都排在后面');
    const ok = firstBlocked < 0 ? list : list.slice(0, firstBlocked);
    const bad = firstBlocked < 0 ? [] : list.slice(firstBlocked);
    [ok, bad].forEach((seg) => { for (let i = 1; i < seg.length; i++) assert.ok(seg[i - 1].score >= seg[i].score, '分数单调不增'); });
    list.forEach((x) => {
      Object.values(x.parts).forEach((v) => assert.ok(v >= 0 && v <= 1));
      const s = Object.keys(M.WEIGHTS).reduce((a, k) => a + 100 * M.WEIGHTS[k] * x.parts[k], 0);
      assert.ok(Math.abs(s - x.score) < 0.6, x.id + ' 总分与分项一致');
    });
  }
});

test('发起人永远不在候选里（rank / pickRound / simulate）', () => {
  for (const c of W.CLASSMATES) {
    const t = task({ requester: c.id });
    assert.ok(M.rank(t, W.CLASSMATES, {}).every((x) => x.id !== c.id));
    const sim = M.simulate(t, W.CLASSMATES, {}, 3);
    sim.rounds.forEach((r) => r.asked.forEach((x) => assert.notStrictEqual(x.id, c.id)));
    for (let r = 1; r <= 4; r++) assert.ok(M.pickRound(t, W.CLASSMATES, {}, r, []).picks.every((x) => x.id !== c.id));
  }
});

test('每轮最多问 3 位（即使传 perRound: 10），且同一人不会被重复问', () => {
  for (const t of sampleTasks(40, 5)) {
    const pr = M.pickRound(t, W.CLASSMATES, { perRound: 10, now: t.now }, 1, []);
    assert.ok(pr.picks.length <= 3);
    const sim = M.simulate(t, W.CLASSMATES, { now: t.now }, 9);
    const seen = new Set();
    sim.rounds.forEach((r) => {
      assert.ok(r.asked.length >= 1 && r.asked.length <= 3, '每轮 1–3 位');
      r.asked.forEach((x) => { assert.ok(!seen.has(x.id), '不重复问 ' + x.id); seen.add(x.id); assert.strictEqual(x.blockers.length, 0, '不问被硬性阻断的人'); });
    });
    assert.ok(sim.maxPerRound <= 3);
  }
});

test('扩大范围：第 2 轮半径更大；本轮范围内没人可问时自动再扩大', () => {
  const t = task();
  const r1 = M.pickRound(t, W.CLASSMATES, {}, 1, []);
  const r2 = M.pickRound(t, W.CLASSMATES, {}, 2, r1.picks.map((x) => x.id));
  assert.strictEqual(r1.radius, M.RADII[0]);
  assert.ok(r2.radius > r1.radius && r2.widened === true);
  assert.match(r2.note, /扩大/);
  r1.picks.forEach((x) => assert.ok(x.dist.approach <= r1.radius));
  // 500 米内一个可问的都没有：直接扩大，并写明原因
  const far = task({ kind: '辅导', pickup: 'north_gate', dropoff: 'east_pickup', fee: 5, deadlineMin: 120, requester: 'xiaohe' });
  assert.strictEqual(M.rank(far, W.CLASSMATES, { radius: M.RADII[0] }).filter((x) => x.eligible).length, 0, '前提：500 米内没人可问');
  const pr = M.pickRound(far, W.CLASSMATES, {}, 1, []);
  assert.ok(pr.picks.length > 0);
  assert.ok(pr.widened && pr.radius > M.RADII[0]);
  assert.match(pr.note, /直接扩大/);
});

test('模拟：上一轮全部婉拒 → 下一轮扩大范围（默认演示单）', () => {
  const sim = M.simulate(task(), W.CLASSMATES, {}, 1);
  assert.ok(sim.rounds.length >= 2, '默认演示单需要第 2 轮');
  assert.ok(sim.rounds[0].asked.every((x) => !x.accepted));
  assert.ok(sim.rounds[1].widened && sim.rounds[1].radius > sim.rounds[0].radius);
  assert.ok(sim.accepted);
  // 一般性质：每一轮前面的轮次都没人接；半径不缩小
  for (const t of sampleTasks(40, 21)) {
    const s = M.simulate(t, W.CLASSMATES, { now: t.now }, 4);
    s.rounds.forEach((r, i) => {
      if (i > 0) { assert.ok(s.rounds[i - 1].asked.every((x) => !x.accepted)); assert.ok(r.radius >= s.rounds[i - 1].radius); }
    });
  }
});

test('理由看得懂：非空，提到距离（米）和时间（有空/前）；跳过的人写明原因', () => {
  for (const t of sampleTasks(20, 2)) {
    M.rank(t, W.CLASSMATES, { now: t.now }).forEach((x) => {
      assert.ok(x.why && x.why.length > 4);
      if (x.blockers.length) { assert.match(x.why, /^跳过：/); x.blockers.forEach((b) => assert.ok(b.length > 1)); }
      else { assert.match(x.why, /离.+ \d+ 米/); assert.match(x.why, /有空/); assert.match(x.why, /信用 \d+/); }
    });
  }
  const sim = M.simulate(task(), W.CLASSMATES, {}, 1);
  sim.rounds.forEach((r) => r.asked.forEach((x) => assert.ok(x.reason && x.reason.length > 3)));
});

test('硬规则与 a2a prefilter 一致：被判可问的人一定不会被对方豚豚自动婉拒', () => {
  const tasks = sampleTasks(60, 8).map((t) => Object.assign({}, t, { now: 0 }));
  for (const t of tasks) {
    for (const x of M.rank(t, W.CLASSMATES, {})) {
      const p = W.get(x.id);
      if (!x.blockers.length) assert.strictEqual(prefilterFails(t, p), null, x.id + ' 被判可问，但 prefilter 会拒');
      else if (prefilterFails(t, p)) assert.strictEqual(x.chance, 0);
    }
  }
  // 报价比底线低 1–2 积分：不阻断（对方会还价），但意愿打折
  const lin = W.get('chen'); // minFee 3
  const low = task({ kind: '带饭', pickup: 'canteen1', dropoff: 'east_pickup', fee: 1, requester: 'xiaohe', deadlineMin: 120 });
  const e = M.rank(low, [lin], {})[0];
  assert.strictEqual(e.blockerCodes.indexOf('fee'), -1);
  assert.ok(e.factors.fee < 1);
  const lower = M.rank(Object.assign({}, low, { fee: 0 }), [lin], {})[0];
  assert.ok(lower.blockerCodes.indexOf('fee') >= 0);
});

test('接单概率：透明因子，被阻断为 0；报价越高不会越低', () => {
  const t = task({ kind: '带饭', pickup: 'canteen1', dropoff: 'east_pickup', deadlineMin: 120 });
  for (const p of W.CLASSMATES) {
    const d = M.acceptDetail(t, p, {});
    assert.ok(d.p >= 0 && d.p <= 0.95);
    ['base', 'kind', 'fee', 'dist', 'time'].forEach((k) => assert.ok(k in d.factors));
    if (d.blockers.length) assert.strictEqual(d.p, 0); else assert.ok(d.p >= 0.05);
    let prev = -1;
    for (let fee = 1; fee <= 8; fee++) { const c = M.acceptChance(Object.assign({}, t, { fee }), p, {}); assert.ok(c >= prev - 1e-9); prev = c; }
  }
});

test('信用：来自 opts.credit（数字或 {score}），缺省 70', () => {
  const t = task({ kind: '带饭', pickup: 'canteen1', dropoff: 'east_pickup', deadlineMin: 120 });
  const a = M.rank(t, W.CLASSMATES, {});
  assert.ok(a.every((x) => x.credit === 70));
  const b = M.rank(t, W.CLASSMATES, { credit: { lin: 95, cao: { score: 40 } } });
  assert.strictEqual(b.find((x) => x.id === 'lin').credit, 95);
  assert.strictEqual(b.find((x) => x.id === 'cao').credit, 40);
  assert.ok(b.find((x) => x.id === 'lin').score > a.find((x) => x.id === 'lin').score);
});

test('主流程传毫秒时间戳 now：按演示第 0 分钟处理，结果与 now=0 一致', () => {
  const ts = new Date(2026, 11, 18, 17, 0, 0).getTime();
  const a = M.rank(task(), W.CLASSMATES, { now: 0 }).map((x) => x.id + ':' + x.blockers.length);
  const b = M.rank(task(), W.CLASSMATES, { now: ts }).map((x) => x.id + ':' + x.blockers.length);
  assert.deepStrictEqual(a, b);
  assert.ok(M.pickRound(task(), W.CLASSMATES, { now: ts }, 1, []).picks.length > 0);
});

test('正在帮别人跑单的人：标为 busy 并跳过', () => {
  const t = task({ kind: '带饭', pickup: 'canteen1', dropoff: 'east_pickup', deadlineMin: 60 });
  const x = M.rank(t, W.CLASSMATES, { busy: { lin: [[0, 70]] } }).find((y) => y.id === 'lin');
  assert.ok(x.blockerCodes.indexOf('busy') >= 0);
  assert.match(x.why, /正在帮别人跑单/);
});

test('压测：多个种子下 10 单平均 ≤ 3 轮（没人接按 6 轮从严计），每轮 ≤ 3 人', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const b = M.benchmark(10, seed);
    assert.strictEqual(b.requests.length, 10);
    assert.ok(b.avgRounds <= 3, 'seed ' + seed + ' avg ' + b.avgRounds);
    assert.ok(b.maxPerRound <= 3, 'seed ' + seed + ' maxPerRound ' + b.maxPerRound);
    b.requests.forEach((r) => r.perRound.forEach((k) => assert.ok(k <= 3)));
  }
  const b1 = M.benchmark(10, 1);
  assert.ok(b1.allAccepted);
});

test('压测：换任意信用分表（随机 30–100）也保持平均 ≤ 3 轮、每轮 ≤ 3 人', () => {
  for (let seed = 1; seed <= 15; seed++) {
    const rnd = M.prng('credit-' + seed), credit = {};
    W.CLASSMATES.forEach((c) => { credit[c.id] = 30 + Math.floor(rnd() * 71); });
    const b = M.benchmark(10, seed, { credit });
    assert.ok(b.avgRounds <= 3 && b.maxPerRound <= 3, 'seed ' + seed + ' avg ' + b.avgRounds);
  }
});

test('确定性：同一种子结果完全一致；换种子会变化', () => {
  const strip = (b) => JSON.stringify(b.requests.map((r) => [r.task, r.accepted, r.perRound]));
  assert.strictEqual(strip(M.benchmark(10, 7)), strip(M.benchmark(10, 7)));
  assert.notStrictEqual(strip(M.benchmark(10, 7)), strip(M.benchmark(10, 8)));
  assert.deepStrictEqual(M.simulate(task(), W.CLASSMATES, {}, 42), M.simulate(task(), W.CLASSMATES, {}, 42));
  assert.deepStrictEqual(M.rank(task(), null, {}), M.rank(task(), W.CLASSMATES, {}));
});

test('红线：只用虚构同学；金额只写积分', () => {
  const ids = new Set(W.CLASSMATES.map((c) => c.id));
  const b = M.benchmark(10, 3);
  b.requests.forEach((r) => { assert.ok(ids.has(r.task.requester)); if (r.accepted) assert.ok(ids.has(r.accepted)); });
  const text = JSON.stringify(b) + M.report([1]);
  assert.doesNotMatch(text, /[¥￥]|元|人民币|微信支付|充值|提现|银行卡/);
});

test('在线的主人优先问：只限没有硬性冲突的，名额仍是每轮 3 位，其余按综合分补', () => {
  const t = task({ kind: '带饭', item: '鸡腿饭', pickup: 'canteen1', dropoff: 'east_pickup', fee: 3, deadlineMin: 90, requester: 'xiaohe' });
  const base = M.pickRound(t, W.CLASSMATES, {}, 1, []);
  assert.ok(!base.picks.some((x) => x.id === 'chen'), '前提：不优先时第 1 轮问不到陈同学');
  const pr = M.pickRound(t, W.CLASSMATES, { prefer: ['lin', 'chen'] }, 1, []);
  assert.deepEqual(pr.picks.slice(0, 2).map((x) => x.id), ['lin', 'chen']);
  assert.strictEqual(pr.picks.length, 3);
  assert.ok(pr.picks[0].online && /在线/.test(pr.picks[0].why));
  assert.match(pr.note, /在线的 2 位优先/);
  // 第 3 个名额照旧给不在线、排名最高的
  assert.strictEqual(pr.picks[2].id, base.picks.find((x) => x.id !== 'lin' && x.id !== 'chen').id);
  // 在线但被自己的规则挡掉（全程超出 TA 设的 900 米）：仍然不打扰
  const far = task({ kind: '快递', pickup: 'north_gate', dropoff: 'teach_a', fee: 3, deadlineMin: 90, requester: 'xiaohe' });
  assert.ok(M.rank(far, W.CLASSMATES, { radius: 99999 }).find((x) => x.id === 'chen').blockers.length, '前提：陈同学对这单有硬性冲突');
  assert.ok(!M.pickRound(far, W.CLASSMATES, { prefer: ['chen'] }, 1, []).picks.some((x) => x.id === 'chen'));
  // 问过的不再问
  assert.ok(!M.pickRound(t, W.CLASSMATES, { prefer: ['lin', 'chen'] }, 2, pr.picks.map((x) => x.id)).picks.some((x) => x.id === 'lin' || x.id === 'chen'));
});
