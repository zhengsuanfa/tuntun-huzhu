'use strict';
// #14 互评与信用 · 真实模型接入：/api/ai/credit-explain、/api/ai/fraud-review、/api/ai/rating-tags
// 真实 HTTP 服务 + 假上游 fetch（不联网）；最后一项用本地模拟模型跑通整条链路。运行：node --test tests/credit-ai.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server/index');
const C = require('../src/core/credit.js');
const W = require('../src/core/world.js');

const ENV = { SAIG_API_KEY: 'sk-test-x', HOST: '127.0.0.1' };
const MIN = 60 * 1000;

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
  const base = `http://127.0.0.1:${srv.address().port}`;
  return { base, calls, close: () => new Promise((r) => srv.close(r)) };
}
const post = (base, p, body) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
async function call(s, p, body) { const r = await post(s.base, p, body); return { status: r.status, j: await r.json() }; }

// 所有同学的隐私值：任何一个都不许出现在发给模型的请求体里
function privateValues() {
  const out = [];
  W.CLASSMATES.forEach((c) => {
    const p = c.private;
    out.push(p.phone, p.dorm, p.wechat, p.realtime);
    p.schedule.forEach((s) => out.push(s.room));
  });
  return out;
}
function assertNoPrivate(calls) {
  assert.ok(calls.length > 0, '应当调用了上游');
  for (const c of calls) for (const v of privateValues()) assert.ok(!c.raw.includes(v), '上游请求体含隐私值：' + v);
}

const sim = () => C.dataset().orders;
const me = (id = 'xiaohe', live = []) => C.compute(id, C.merge(sim(), live));
const pct = (x) => Math.round(x * 100) + '%';

/* ---------------- credit-explain ---------------- */

test('credit-explain：成功路径——服务端重算、数字核对、标 SAIG、提示词无隐私', async (t) => {
  const r = me();
  const s = await start(() => ({
    summary: `小禾的信用分 ${r.score}（${r.level}），完成率 ${pct(r.completionRate)}、平均 ${r.avgRating.toFixed(1)} 星，超时 ${r.counts.timeout} 单被扣了分。`,
    tips: ['1. 接单前估好时间，超时每单扣 3 分', '完成后记得互评']
  }));
  t.after(s.close);
  const { status, j } = await call(s, '/api/ai/credit-explain', { owner: 'xiaohe', score: r.score });
  assert.equal(status, 200, JSON.stringify(j));
  assert.equal(j.ok, true);
  assert.equal(j.score, r.score);
  assert.equal(j.level, r.level);
  assert.equal(j.source, 'saig');
  assert.equal(j.model, 'qwen4-max');
  assert.ok(j.summary.includes(String(r.score)));
  assert.deepEqual(j.tips, ['接单前估好时间，超时每单扣 3 分', '完成后记得互评']); // 去掉序号
  const up = s.calls[0].body;
  assert.match(up.messages[0].content, /^【功能:credit-explain】/);
  assert.deepEqual(up.response_format, { type: 'json_object' });
  assert.ok(up.messages[1].content.includes(`"score":${r.score}`), '事实里带服务端重算的分数');
  assertNoPrivate(s.calls);
});

test('credit-explain：编造数字、漏写最终分、提互助以外用途、写元/¥、泄露隐私 → 502 BAD_OUTPUT', async (t) => {
  const r = me();
  const lin = W.get('lin').private;
  const bads = [
    { summary: `小禾的信用分 ${r.score}，比上周涨了 4321 分。`, tips: [] },
    { summary: '小禾的信用分很靠谱，继续保持。', tips: [] },
    { summary: `小禾的信用分 ${r.score}，评奖学金时很有用。`, tips: [] },
    { summary: `小禾的信用分 ${r.score}（${r.level}）。`, tips: ['按时送达能多赚 3 元'] },
    { summary: `小禾的信用分 ${r.score}（${r.level}）。`, tips: ['¥3 跑腿费也要准时'] },
    { summary: `小禾的信用分 ${r.score}（${r.level}）。`, tips: ['有事加林同学微信 ' + lin.wechat] }
  ];
  let i = 0;
  const s = await start(() => bads[i]);
  t.after(s.close);
  for (; i < bads.length; i++) {
    const { status, j } = await call(s, '/api/ai/credit-explain', { owner: 'xiaohe' });
    assert.equal(status, 502, '第 ' + (i + 1) + ' 条应被拒绝：' + JSON.stringify(bads[i]));
    assert.equal(j.error.code, 'BAD_OUTPUT');
  }
});

test('credit-explain：前端分数与重算不一致 / 未知同学 → 400，不调用上游；本机实时单参与重算', async (t) => {
  const s = await start((body) => {
    const facts = JSON.parse(body.messages[1].content.slice(body.messages[1].content.indexOf('{')));
    return { summary: `信用分 ${facts.score}（${facts.level}）。`, tips: [] };
  });
  t.after(s.close);
  let res = await call(s, '/api/ai/credit-explain', { owner: 'xiaohe', score: me().score + 1 });
  assert.equal(res.status, 400);
  res = await call(s, '/api/ai/credit-explain', { owner: 'nobody' });
  assert.equal(res.status, 400);
  assert.equal(s.calls.length, 0);

  // 本机完成的一单（含 1★ 评价）会改变分数：前端带上 live，服务端按同一规则重算后一致
  const done = C.AS_OF - 30 * MIN;
  const live = [{ id: 't_test_1', requester: 'lin', provider: 'xiaohe', kind: '带饭', fee: 3, createdAt: done - 40 * MIN, completedAt: done, status: 'completed', ratings: { byRequester: { stars: 1, tags: ['迟到较久'], comment: '', at: done + MIN } }, source: 'live' }];
  const withLive = me('xiaohe', live);
  assert.notEqual(withLive.score, me().score, '测试数据应当改变分数');
  res = await call(s, '/api/ai/credit-explain', { owner: 'xiaohe', score: withLive.score, live });
  assert.equal(res.status, 200, JSON.stringify(res.j));
  assert.equal(res.j.score, withLive.score);
  // 不带 live 却报带 live 的分数 → 不一致
  res = await call(s, '/api/ai/credit-explain', { owner: 'xiaohe', score: withLive.score });
  assert.equal(res.status, 400);
  // 冒充模拟单号的 live 单被忽略（不能覆盖公开数据）
  const forged = [{ ...live[0], id: 'S0001' }];
  res = await call(s, '/api/ai/credit-explain', { owner: 'xiaohe', score: me().score, live: forged });
  assert.equal(res.status, 200);
});

test('未配置密钥：三个接口都返回 503 NOT_CONFIGURED', async (t) => {
  const s = await start(() => ({}), { HOST: '127.0.0.1' });
  t.after(s.close);
  for (const [p, body] of [['/api/ai/credit-explain', { owner: 'xiaohe' }], ['/api/ai/fraud-review', { id: 'F1' }], ['/api/ai/rating-tags', { comment: '很准时' }]]) {
    const { status, j } = await call(s, p, body);
    assert.equal(status, 503, p);
    assert.equal(j.error.code, 'NOT_CONFIGURED');
  }
  assert.equal(s.calls.length, 0);
});

/* ---------------- fraud-review ---------------- */

test('fraud-review：成功路径——规则标记保持、理由数字来自证据、提示词无隐私', async (t) => {
  const f = C.detect(sim()).filter((x) => x.pattern === 'mutual')[0];
  const s = await start(() => ({
    summary: `罗同学与吴同学之间 ${f.stats.bothFive} 单双方互给 5★，符合两人互刷规则。`,
    why: [`互给 5★ 占两人全部订单的 ${Math.round(f.stats.fiveShare * 100)}%`, `平均跑腿费 ${f.stats.avgFee} 积分，用时中位数 ${f.stats.medianDuration} 分钟`],
    suggestion: 'keep_flag'
  }));
  t.after(s.close);
  const { status, j } = await call(s, '/api/ai/fraud-review', { id: f.id, pattern: 'mutual' });
  assert.equal(status, 200, JSON.stringify(j));
  assert.equal(j.flag, 'kept');
  assert.equal(j.suggestion, 'keep_flag');
  assert.equal(j.why.length, 2);
  assert.equal(j.source, 'saig');
  assert.match(s.calls[0].body.messages[0].content, /^【功能:fraud-review】/);
  assertNoPrivate(s.calls);
});

test('fraud-review：建议越界、声称已撤销、编造数字 → 502；编号不存在/类型不符 → 400', async (t) => {
  const f = C.detect(sim()).filter((x) => x.pattern === 'burst')[0];
  const bads = [
    { summary: '周同学短时集中收到好评。', why: ['时间很集中'], suggestion: 'remove_flag' },
    { summary: '周同学短时集中收到好评，已撤销标记。', why: ['时间很集中'], suggestion: 'needs_human' },
    { summary: '周同学 3 分钟内收到 99 条 5★。', why: ['时间很集中'], suggestion: 'keep_flag' },
    { summary: '周同学短时集中收到好评。', why: [], suggestion: 'keep_flag' }
  ];
  let i = 0;
  const s = await start(() => bads[i]);
  t.after(s.close);
  for (; i < bads.length; i++) {
    const { status, j } = await call(s, '/api/ai/fraud-review', { id: f.id });
    assert.equal(status, 502, JSON.stringify(bads[i]));
    assert.equal(j.error.code, 'BAD_OUTPUT');
  }
  const n = s.calls.length;
  assert.equal((await call(s, '/api/ai/fraud-review', { id: 'F9' })).status, 400);
  assert.equal((await call(s, '/api/ai/fraud-review', { id: f.id, pattern: 'ring' })).status, 400);
  assert.equal((await call(s, '/api/ai/fraud-review', {})).status, 400);
  assert.equal(s.calls.length, n, '输入不合法时不调用上游');
});

/* ---------------- rating-tags ---------------- */

test('rating-tags：成功路径——标签必须在白名单内', async (t) => {
  const s = await start(() => ({ tags: ['准时送达', '物品完好'], flags: { abusive: false, privacy: false }, note: '' }));
  t.after(s.close);
  const { status, j } = await call(s, '/api/ai/rating-tags', { comment: '饭还是热的，超快', stars: 5 });
  assert.equal(status, 200, JSON.stringify(j));
  assert.deepEqual(j.tags, ['准时送达', '物品完好']);
  assert.deepEqual(j.flags, { abusive: false, privacy: false });
  assert.ok(j.allowed.includes('准时送达') && j.allowed.includes('迟到较久'));
  assert.equal(j.source, 'saig');
  const up = s.calls[0].body.messages[1].content;
  assert.match(s.calls[0].body.messages[0].content, /^【功能:rating-tags】/);
  assert.ok(up.includes('allowedTags'));
  // 评需求方时用另一份清单
  const r2 = await call(s, '/api/ai/rating-tags', { comment: '交接很顺利', side: 'forRequester' });
  assert.equal(r2.status, 502, '「准时送达」不在评需求方的清单里');
});

test('rating-tags：清单外标签 → 502；评语为空/过长/星级越界 → 400', async (t) => {
  const s = await start(() => ({ tags: ['准时送达', '五星好评'], flags: {}, note: '' }));
  t.after(s.close);
  const r = await call(s, '/api/ai/rating-tags', { comment: '很准时' });
  assert.equal(r.status, 502);
  assert.equal(r.j.error.code, 'BAD_OUTPUT');
  assert.equal((await call(s, '/api/ai/rating-tags', { comment: '  ' })).status, 400);
  assert.equal((await call(s, '/api/ai/rating-tags', { comment: '好'.repeat(101) })).status, 400);
  assert.equal((await call(s, '/api/ai/rating-tags', { comment: '很准时', stars: 9 })).status, 400);
});

test('rating-tags：隐私先打码再发给模型，规则检查兜底（模型说没问题也照样标记）', async (t) => {
  const s = await start(() => ({ tags: [], flags: { abusive: false, privacy: false }, note: '' }));
  t.after(s.close);
  const lin = W.get('lin').private;
  const comment = `送得快，有事打 ${lin.phone} 或加 ${lin.wechat}，备用 13812345678`;
  const { status, j } = await call(s, '/api/ai/rating-tags', { comment });
  assert.equal(status, 200, JSON.stringify(j));
  assert.equal(j.flags.privacy, true);
  assert.equal(j.ruleFlags.privacy, true);
  assert.equal(j.modelFlags.privacy, false);
  for (const v of [lin.phone, lin.wechat, '13812345678']) {
    assert.ok(!s.calls[0].raw.includes(v), '上游请求体含隐私：' + v);
    assert.ok(!j.safeComment.includes(v));
  }
  assertNoPrivate(s.calls);
  const r2 = await call(s, '/api/ai/rating-tags', { comment: '你个傻逼，迟到这么久' });
  assert.equal(r2.j.flags.abusive, true, '辱骂由规则兜底');
  const r3 = await call(s, '/api/ai/rating-tags', { comment: '饭还是滚烫的，谢谢' });
  assert.equal(r3.j.flags.abusive, false, '「滚烫」不是辱骂');
});

/* ---------------- 本地模拟模型整条链路 ---------------- */

test('本地模拟模型：三个接口对全部 24 位同学 / 3 起刷分都能通过校验', async (t) => {
  const { startMockLLM } = await import('../scripts/mock-llm.mjs');
  const m = await startMockLLM({ port: 0, delayMs: 0 });
  const srv = createServer({ env: { SAIG_API_KEY: 'mock', SAIG_BASE_URL: m.url, SAIG_MODEL: 'mock-qwen', HOST: '127.0.0.1' }, log: () => {}, retryDelayMs: 0 });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(async () => { await new Promise((r) => srv.close(r)); await m.close(); });
  const s = { base: `http://127.0.0.1:${srv.address().port}` };
  for (const c of W.CLASSMATES) {
    const { status, j } = await call(s, '/api/ai/credit-explain', { owner: c.id, score: me(c.id).score });
    assert.equal(status, 200, c.id + ' ' + JSON.stringify(j));
    assert.ok(j.summary.includes(String(j.score)));
  }
  for (const f of C.detect(sim())) {
    const { status, j } = await call(s, '/api/ai/fraud-review', { id: f.id, pattern: f.pattern });
    assert.equal(status, 200, f.id + ' ' + JSON.stringify(j));
    assert.equal(j.flag, 'kept');
  }
  const { j } = await call(s, '/api/ai/rating-tags', { comment: '饭还是热的，路上一直报备进度，下次还找你' });
  assert.ok(j.tags.length >= 1 && j.tags.every((x) => j.allowed.includes(x)));
});
