'use strict';
// #15 需求匹配 · 真实模型接入：/api/ai/match-reasons（一轮一次调用，同序同 id，数字只来自该同学自己的分项）
// 真实 HTTP 服务 + 假上游 fetch（不联网）；最后一项用本地模拟模型跑通 10 个随机需求。运行：node --test tests/match-ai.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');
const M = require('../src/core/matching.js');
const C = require('../src/core/credit.js');
const W = require('../src/core/world.js');

const ENV = { SAIG_API_KEY: 'sk-test-x', HOST: '127.0.0.1' };
const P = '/api/ai/match-reasons';

const upstreamOk = (content) =>
  new Response(JSON.stringify({ id: 'chatcmpl-x', model: 'qwen4-max', choices: [{ message: { role: 'assistant', content: typeof content === 'string' ? content : JSON.stringify(content) }, finish_reason: 'stop' }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
async function start(reply, env = ENV) {
  const calls = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body, raw: init.body });
    return upstreamOk(reply(body, calls.length));
  };
  const srv = createServer({ env, fetch, log: () => {}, retryDelayMs: 0 });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${srv.address().port}`, calls, close: () => new Promise((r) => srv.close(r)) };
}
async function call(s, body) {
  const r = await fetch(s.base + P, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, j: await r.json() };
}
function privateValues() {
  const out = [];
  W.CLASSMATES.forEach((c) => {
    const p = c.private;
    out.push(p.phone, p.dorm, p.wechat, p.realtime);
    p.schedule.forEach((s) => out.push(s.room));
  });
  return out;
}

// 与 pages/matchlab.js 的 aiFactors() 相同：只发已算好的分项
const factors = (x) => ({ distance: x.dist.approach, free: x.slot ? x.slot.text : '', willingness: Math.round(x.parts.willingness * 100), credit: Math.round(x.credit), score: x.score });
const TASK = { kind: '快递', pickup: 'north_gate', dropoff: 'teach_a', deadlineMin: 60, deadlineText: '今天 18:00 前', fee: 3, requester: 'xiaohe' };
const CREDIT = C.scoreMap(C.dataset().orders);
function ranked(task = TASK) { return M.rank(task, W.CLASSMATES, { credit: CREDIT, now: 0 }).filter((x) => !x.blockers.length); }
function body(list, task = TASK) {
  return {
    task: { kind: task.kind, pickup: task.pickup, dropoff: task.dropoff, requester: task.requester },
    candidates: list.map((x) => ({ id: x.id, factors: factors(x), tags: x.tags.map((t) => t.text) }))
  };
}
const good = (x) => ({ id: x.id, text: `离北门驿站 ${x.dist.approach} 米，信用 ${Math.round(x.credit)}` });

test('match-reasons：成功路径——同序同 id、一轮一次、标 SAIG、只发公开资料', async (t) => {
  const round = ranked().slice(0, 3);
  assert.equal(round.length, 3, '测试需求应有 ≥3 位可问的同学');
  const s = await start(() => ({ reasons: round.map(good) }));
  t.after(s.close);
  const { status, j } = await call(s, body(round));
  assert.equal(status, 200, JSON.stringify(j));
  assert.deepEqual(j.reasons.map((r) => r.id), round.map((x) => x.id));
  assert.equal(j.reasons[0].text, good(round[0]).text);
  assert.equal(j.source, 'saig');
  assert.equal(s.calls.length, 1, '一轮只调用一次');
  const up = s.calls[0].body;
  assert.match(up.messages[0].content, /^【功能:match-reasons】/);
  const payload = JSON.parse(up.messages[1].content.slice(up.messages[1].content.indexOf('{')));
  payload.candidates.forEach((c) => assert.deepEqual(Object.keys(c).sort(), ['building', 'factors', 'id', 'name', 'tags', 'trait']));
  for (const v of privateValues()) assert.ok(!s.calls[0].raw.includes(v), '上游请求体含隐私值：' + v);
  for (const k of ['minFee', 'maxDist', 'private', 'free":[[', 'willingness":0.']) assert.ok(!s.calls[0].raw.includes(k), '上游请求体含非公开字段：' + k);
});

test('match-reasons：编造数字、用别人的数字、改顺序、未知 id、条数不符、提到别人、写元、泄露隐私、过长 → 502', async (t) => {
  const round = ranked().slice(0, 3);
  const [a, b, c] = round;
  assert.notEqual(a.dist.approach, b.dist.approach);
  const lin = W.get('lin').private;
  const bads = [
    [{ id: a.id, text: '离北门驿站 1234 米' }, good(b), good(c)],
    [{ id: a.id, text: `离北门驿站 ${b.dist.approach} 米` }, good(b), good(c)],
    [good(b), good(a), good(c)],
    [{ id: 'nobody', text: '离得近' }, good(b), good(c)],
    [good(a), good(b)],
    [{ id: a.id, text: '比' + b.name + '更近' }, good(b), good(c)],
    [{ id: a.id, text: `信用 ${Math.round(a.credit)}，跑一趟给 3 元` }, good(b), good(c)],
    [{ id: a.id, text: '有事加微信 ' + lin.wechat.replace(/\d+$/, '') }, good(b), good(c)],
    [{ id: a.id, text: '这位同学离取件点非常非常近而且现在马上就有空并且平时非常乐于助人接单意愿很高' }, good(b), good(c)]
  ];
  let i = 0;
  const s = await start(() => ({ reasons: bads[i] }));
  t.after(s.close);
  for (; i < bads.length; i++) {
    const { status, j } = await call(s, body(round));
    assert.equal(status, 502, '第 ' + (i + 1) + ' 组应被拒绝：' + JSON.stringify(bads[i]));
    assert.equal(j.error.code, 'BAD_OUTPUT');
  }
});

test('match-reasons：超长理由在逗号处截断而不是切半句', async (t) => {
  const [a] = ranked();
  const s = await start(() => ({ reasons: [{ id: a.id, text: `离北门驿站 ${a.dist.approach} 米，信用 ${Math.round(a.credit)}，这位同学平时非常乐于助人而且很守时。` }] }));
  t.after(s.close);
  const { status, j } = await call(s, body([a]));
  assert.equal(status, 200, JSON.stringify(j));
  assert.equal(j.reasons[0].text, `离北门驿站 ${a.dist.approach} 米，信用 ${Math.round(a.credit)}`);
});

test('match-reasons：输入校验——发起人、重复 id、超过 24 位、分项越界、空闲字段夹带课表、未知地点/类型 → 400', async (t) => {
  const s = await start(() => ({ reasons: [] }));
  t.after(s.close);
  const [a, b] = ranked();
  const base = body([a, b]);
  const cases = [
    { ...base, candidates: [{ ...base.candidates[0], id: 'xiaohe' }] },
    { ...base, candidates: [base.candidates[0], base.candidates[0]] },
    { ...base, candidates: Array.from({ length: 25 }, () => base.candidates[0]) },
    { ...base, candidates: [{ ...base.candidates[0], factors: { ...base.candidates[0].factors, distance: 'abc' } }] },
    { ...base, candidates: [{ ...base.candidates[0], factors: { ...base.candidates[0].factors, credit: 120 } }] },
    { ...base, candidates: [{ ...base.candidates[0], factors: { ...base.candidates[0].factors, free: '周一 08:00 高等数学' } }] },
    { ...base, task: { ...base.task, pickup: '7-312 室' } },
    { ...base, task: { ...base.task, kind: '代购' } },
    { ...base, candidates: [] }
  ];
  for (const c of cases) {
    const { status } = await call(s, c);
    assert.equal(status, 400, JSON.stringify(c).slice(0, 200));
  }
  assert.equal(s.calls.length, 0, '输入不合法时不调用上游');
});

test('match-reasons：未配置密钥 → 503 NOT_CONFIGURED', async (t) => {
  const s = await start(() => ({}), { HOST: '127.0.0.1' });
  t.after(s.close);
  const { status, j } = await call(s, body(ranked().slice(0, 3)));
  assert.equal(status, 503);
  assert.equal(j.error.code, 'NOT_CONFIGURED');
});

test('本地模拟模型：10 个随机需求的每一轮与完整排序都能通过校验', async (t) => {
  const { startMockLLM } = await import('../scripts/mock-llm.mjs');
  const m = await startMockLLM({ port: 0, delayMs: 0 });
  const srv = createServer({ env: { SAIG_API_KEY: 'mock', SAIG_BASE_URL: m.url, SAIG_MODEL: 'mock-qwen', HOST: '127.0.0.1' }, log: () => {}, retryDelayMs: 0 });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(async () => { await new Promise((r) => srv.close(r)); await m.close(); });
  const s = { base: `http://127.0.0.1:${srv.address().port}` };
  let rounds = 0;
  for (const task of M.makeRequests(10, 7)) {
    const opts = { credit: CREDIT, now: task.now };
    const sim = M.simulate(task, W.CLASSMATES, opts, 7);
    for (const r of sim.rounds) {
      const { status, j } = await call(s, body(r.asked, task));
      assert.equal(status, 200, JSON.stringify(j));
      assert.ok(r.asked.length <= 3);
      assert.deepEqual(j.reasons.map((x) => x.id), r.asked.map((x) => x.id));
      rounds++;
    }
    const all = M.rank(task, W.CLASSMATES, opts).filter((x) => !x.blockers.length);
    if (all.length) {
      const { status, j } = await call(s, body(all, task));
      assert.equal(status, 200, JSON.stringify(j));
      assert.equal(j.reasons.length, all.length);
    }
  }
  assert.ok(rounds >= 10);
});
