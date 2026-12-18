// #14 互评与信用规则 · 单测（node --test tests/credit.test.js）
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/core/credit.js');
const W = require('../src/core/world.js');

const { RULES } = C;
const P = RULES.params;
const DAY = 864e5;
const IDS = new Set(W.CLASSMATES.map((c) => c.id));

// —— 独立重算：只读 RULES.params，不调用 compute 内部任何函数 ——
function recompute(uid, orders, findings) {
  const flagged = new Set(findings.flatMap((f) => f.orderIds));
  const fraud = findings.filter((f) => f.core.includes(uid)).length;
  let done = 0, to = 0, dp = 0, n = 0, sum = 0;
  for (const o of orders) {
    if (o.requester !== uid && o.provider !== uid) continue;
    if (o.source !== 'live' && o.createdAt < P.asOf - P.windowDays * DAY) continue;
    if (flagged.has(o.id)) continue;
    const rs = o.ratings || {};
    if (o.status === 'completed') {
      done++;
      const r = o.provider === uid ? rs.byRequester : rs.byProvider;
      if (r) { n++; sum += r.stars; }
    } else if (o.status === 'timeout' && (o.faultBy || o.provider) === uid) to++;
    else if (o.status === 'disputed' && o.faultBy === uid) dp++;
  }
  const counted = done + to + dp;
  const sc = (done + P.priorN * P.priorCompletion) / (counted + P.priorN);
  const sr = (sum + P.priorN * P.priorRating) / (n + P.priorN);
  const r1 = (x) => Math.round(x * 10) / 10;
  const parts = [P.base, r1(P.wCompletion * sc), r1(P.wRating * (sr - 1) / 4), -P.timeoutPenalty * to, -P.disputePenalty * dp, -P.fraudPenalty * fraud];
  const total = parts.reduce((s, x) => s + Math.round(x * 10), 0) / 10;
  const score = Math.min(100, Math.max(0, Math.round(total)));
  let level;
  if (counted < P.newbieMin) level = P.newbie.name;
  else level = P.levels.find((l) => score >= l.min).name;
  return { score, total, level, completionRate: counted ? done / counted : null, avgRating: n ? sum / n : null };
}

test('模拟数据：≥200 单，字段齐全，只用 24 位虚构同学', () => {
  const d = C.dataset();
  assert.ok(d.orders.length >= 200, '订单数 ' + d.orders.length);
  const seen = new Set();
  const statuses = new Set();
  for (const o of d.orders) {
    assert.ok(!seen.has(o.id), '订单号重复 ' + o.id); seen.add(o.id);
    assert.ok(IDS.has(o.requester), '需求方不是虚构同学 ' + o.requester);
    assert.ok(o.provider === null || IDS.has(o.provider), '帮忙方不是虚构同学 ' + o.provider);
    assert.notStrictEqual(o.requester, o.provider);
    assert.ok(['带饭', '快递', '代取', '辅导'].includes(o.kind));
    assert.ok(o.fee > 0 && Number.isFinite(o.fee));
    assert.strictEqual(o.source, 'sim');
    assert.ok(['completed', 'timeout', 'cancelled', 'disputed'].includes(o.status)); statuses.add(o.status);
    assert.ok(o.createdAt >= P.asOf - P.windowDays * DAY && o.createdAt <= P.asOf, '不在近 60 天：' + o.id);
    if (o.status === 'completed') {
      assert.ok(o.completedAt > o.createdAt && o.durationMin >= 1);
      assert.strictEqual(Math.round((o.completedAt - o.createdAt) / 6e4), o.durationMin);
    }
    for (const side of ['byRequester', 'byProvider']) {
      const r = o.ratings[side];
      if (!r) continue;
      assert.strictEqual(o.status, 'completed', '只有已完成订单能评价');
      assert.ok(Number.isInteger(r.stars) && r.stars >= 1 && r.stars <= 5);
      assert.ok(Array.isArray(r.tags) && typeof r.comment === 'string' && r.comment.length <= 100);
      assert.ok(r.at >= o.completedAt && r.at <= P.asOf);
    }
  }
  assert.deepStrictEqual([...statuses].sort(), ['cancelled', 'completed', 'disputed', 'timeout']);
  const rated = d.orders.filter((o) => o.ratings.byRequester && o.ratings.byProvider).length;
  assert.ok(rated >= 150, '双方互评订单 ' + rated);
});

test('确定性：同一种子结果完全一致，返回副本互不影响', () => {
  const a = C.dataset(), b = C.dataset();
  assert.deepStrictEqual(a, b);
  assert.deepStrictEqual(C.dataset(7), C.dataset(7));
  assert.notDeepStrictEqual(C.dataset(7).orders, C.dataset(8).orders);
  a.orders[0].fee = 999;
  assert.notStrictEqual(C.dataset().orders[0].fee, 999);
  assert.deepStrictEqual(C.detect(a.orders.slice(1)), C.detect(b.orders.slice(1)));
});

test('公开规则：文本由参数生成，公式里的数字与参数一致', () => {
  const f = RULES.formula;
  for (const k of ['base', 'wCompletion', 'wRating', 'timeoutPenalty', 'disputePenalty', 'fraudPenalty']) assert.ok(f.includes(String(P[k])), k + ' 不在公式文本里');
  assert.ok(RULES.smoothing.completion.includes(P.priorN + ' × ' + P.priorCompletion));
  assert.ok(RULES.smoothing.rating.includes(P.priorN + ' × ' + P.priorRating));
  const all = JSON.stringify(RULES.sections);
  assert.ok(all.includes('不对外提供'), '缺红线说明');
  assert.ok(!/[¥￥]|人民币|元\b|充值|提现/.test(all + f), '出现真实货币字样');
  assert.strictEqual(RULES.fraudRules.length, 3);
  assert.ok(RULES.fraudRules.every((r) => r.rule && r.label));
});

test('分数与公开规则一致：24 人逐个独立重算，明细相加等于总分', () => {
  const { orders } = C.dataset();
  const findings = C.detect(orders);
  const all = C.computeAll(orders);
  assert.strictEqual(Object.keys(all).length, 24);
  for (const id of IDS) {
    const r = all[id];
    const x = recompute(id, orders, findings);
    assert.strictEqual(r.score, x.score, id + ' 分数不一致');
    assert.strictEqual(r.level, x.level, id + ' 等级不一致');
    assert.strictEqual(r.total, x.total, id + ' 合计不一致');
    assert.strictEqual(r.completionRate, x.completionRate);
    assert.strictEqual(r.avgRating, x.avgRating);
    const sum = r.breakdown.reduce((s, b) => s + Math.round(b.points * 10), 0) / 10;
    assert.strictEqual(sum, r.total, id + ' 明细相加 ≠ 合计');
    assert.strictEqual(Math.min(100, Math.max(0, Math.round(sum))), r.score);
    assert.ok(r.score >= 0 && r.score <= 100);
  }
  const levels = new Set(Object.values(all).map((r) => r.level));
  for (const l of ['靠谱', '良好', '需改进', '新手']) assert.ok(levels.has(l), '缺少等级 ' + l);
});

test('平滑：新人不会因 1 单 5★ 直接满分', () => {
  const one = [{ id: 'L1', requester: 'xiaohe', provider: 'han', kind: '带饭', fee: 3, createdAt: P.asOf + 1e3, completedAt: P.asOf + 6e5, durationMin: 10, status: 'completed',
    ratings: { byRequester: { stars: 5, tags: [], comment: '', at: P.asOf + 7e5 }, byProvider: null }, source: 'live' }];
  const r = C.compute('han', one);
  assert.strictEqual(r.level, '新手');
  assert.ok(r.score < 90, '新人 1 单就 ' + r.score);
  assert.strictEqual(r.score, recompute('han', one, []).score);
});

test('刷分识别：3 种模式全部命中注入的同学与订单', () => {
  const d = C.dataset();
  const f = C.detect(d.orders);
  for (const p of ['mutual', 'ring', 'burst']) {
    const hits = f.filter((x) => x.pattern === p);
    assert.strictEqual(hits.length, 1, p + ' 命中 ' + hits.length + ' 起');
    const h = hits[0], inj = d.injected[p];
    assert.deepStrictEqual(h.users, inj.users, p + ' 涉及同学不对');
    assert.deepStrictEqual(h.core, inj.core, p + ' 获益账号不对');
    for (const id of inj.orderIds) assert.ok(h.orderIds.includes(id), p + ' 漏掉订单 ' + id);
    assert.ok(h.evidence.length > 20 && /\d/.test(h.evidence), p + ' 证据太空');
    const byId = Object.fromEntries(d.orders.map((o) => [o.id, o]));
    for (const id of h.orderIds) { const o = byId[id]; assert.ok(inj.users.includes(o.requester) && inj.users.includes(o.provider), p + ' 误伤订单 ' + id); }
  }
  const flagged = new Set(f.flatMap((x) => x.orderIds));
  const injected = new Set(Object.values(d.injected).flatMap((x) => x.orderIds));
  assert.strictEqual(flagged.size, injected.size, '标记订单数 ' + flagged.size + ' ≠ 注入 ' + injected.size);
});

test('不误判：正常高频同学（订单最多的人、互助频繁的室友）不在任何刷分结果里', () => {
  const d = C.dataset();
  const f = C.detect(d.orders);
  const inv = new Set(f.flatMap((x) => x.users));
  const fraudUsers = new Set(Object.values(d.injected).flatMap((x) => x.users));
  const cnt = {};
  d.orders.forEach((o) => { [o.requester, o.provider].forEach((u) => { if (u) cnt[u] = (cnt[u] || 0) + 1; }); });
  const heavy = Object.keys(cnt).filter((u) => !fraudUsers.has(u)).sort((a, b) => cnt[b] - cnt[a])[0];
  assert.ok(cnt[heavy] >= 25, '最高频正常同学只有 ' + cnt[heavy] + ' 单');
  assert.ok(!inv.has(heavy), heavy + ' 被误判');
  assert.ok(!inv.has('xiaohe') && !inv.has('he') && !inv.has('lin'), '高频室友/常客被误判');
  for (const u of inv) assert.ok(fraudUsers.has(u), '误判 ' + u);
});

test('规则泛化：换 5 个种子都能识别 3 种刷分且不误判', () => {
  for (const seed of [1, 2, 3, 42, 2026]) {
    const d = C.dataset(seed);
    const f = C.detect(d.orders);
    assert.deepStrictEqual([...new Set(f.map((x) => x.pattern))].sort(), ['burst', 'mutual', 'ring'], 'seed ' + seed);
    const fraudUsers = new Set(Object.values(d.injected).flatMap((x) => x.users));
    for (const x of f) for (const u of x.users) assert.ok(fraudUsers.has(u), 'seed ' + seed + ' 误判 ' + u);
  }
});

test('阈值：集中好评少于 5 条就不算刷分', () => {
  const d = C.dataset();
  const burst = new Set(d.injected.burst.orderIds);
  let keep = 0;
  const trimmed = d.orders.filter((o) => !burst.has(o.id) || ++keep <= P.fraud.burst.minRatings - 1);
  assert.ok(!C.detect(trimmed).some((x) => x.pattern === 'burst'));
});

test('被剔除的评价不影响分数；识别前后分数有差别', () => {
  const d = C.dataset();
  const findings = C.detect(d.orders);
  for (const uid of ['wu', 'luo', 'sun', 'song', 'xie', 'zhou']) {
    const r = C.compute(uid, d.orders, { findings });
    assert.ok(r.excluded.length > 0, uid + ' 没有被剔除的评价');
    const ex = new Set(r.excluded.map((e) => e.orderId));
    const tampered = d.orders.map((o) => {
      if (!ex.has(o.id)) return o;
      const c = JSON.parse(JSON.stringify(o));
      if (c.ratings.byRequester) c.ratings.byRequester.stars = 1;
      if (c.ratings.byProvider) c.ratings.byProvider.stars = 1;
      return c;
    });
    const r2 = C.compute(uid, tampered, { findings });
    assert.strictEqual(r2.score, r.score, uid + ' 被剔除评价改了星级后分数变了');
    assert.strictEqual(r2.counts.ratingSum, r.counts.ratingSum);
    const before = C.compute(uid, d.orders, { ignoreFraud: true });
    assert.ok(before.score > r.score, uid + ' 识别前 ' + before.score + ' 应高于识别后 ' + r.score);
    assert.strictEqual(before.excluded.length, 0);
  }
});

test('实时订单合并 + addRating：新评价按公式进入分数', () => {
  const d = C.dataset();
  const now = P.asOf + 3 * 3600e3;
  let live = { id: 't_0001', requester: 'xiaohe', provider: 'lin', kind: '快递', fee: 3, createdAt: now - 30 * 6e4, completedAt: now, durationMin: 30, status: 'completed', ratings: {}, source: 'live' };
  live = C.addRating(live, 'xiaohe', 5, ['准时送达', '沟通顺畅'], '谢谢！', now + 6e4);
  live = C.addRating(live, 'lin', 4, ['描述清楚'], '', now + 12e4);
  assert.strictEqual(live.ratings.byRequester.stars, 5);
  assert.strictEqual(live.ratings.byProvider.stars, 4);
  assert.throws(() => C.addRating(live, 'xiaohe', 5), /只能评一次/);
  assert.throws(() => C.addRating(live, 'chen', 5), /双方/);
  assert.throws(() => C.addRating({ ...live, ratings: {} }, 'xiaohe', 6), /1–5/);
  assert.throws(() => C.addRating({ ...live, status: 'timeout', ratings: {} }, 'xiaohe', 5), /已完成/);

  const merged = C.merge(d.orders, [live, { id: 't_0002', requester: 'chen', provider: 'lin', kind: '带饭', fee: 4, createdAt: now, status: 'timeout', ratings: {}, source: 'live' }]);
  assert.strictEqual(merged.length, d.orders.length + 2);
  const f = C.detect(merged);
  for (const uid of ['lin', 'xiaohe', 'chen']) {
    const r = C.compute(uid, merged, { findings: f });
    assert.strictEqual(r.score, recompute(uid, merged, f).score, uid);
    assert.strictEqual(r.counts.live, { lin: 2, xiaohe: 1, chen: 1 }[uid]);
  }
  const lin = C.compute('lin', merged, { findings: f });
  assert.strictEqual(lin.counts.timeout, C.compute('lin', d.orders).counts.timeout + 1, '实时超时单应计入帮忙方');
  // 同 id 再写一次（如补评价）不会重复计入
  assert.strictEqual(C.merge(merged, [live]).length, merged.length);
});

test('explain / steps：中文说明与手算步骤', () => {
  const r = C.computeAll(C.dataset().orders).xiaohe;
  const s = C.explain(r);
  assert.ok(s.includes(String(r.score)) && s.includes(r.level) && s.includes('小禾'));
  const st = C.steps(r);
  assert.ok(st.length >= 6 && st[st.length - 1].includes('信用分 ' + r.score));
  const z = C.computeAll(C.dataset().orders).zhou;
  assert.ok(C.explain(z).includes('刷分'));
});
