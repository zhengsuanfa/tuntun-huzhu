'use strict';
// #11 豚豚 A2A · 真实模型接入：豚豚说的话发出前同步交给模型（tt-say）、校验与回落（标「模板」）、共享限流、调试接口、带图任务卡
// 全部用模拟上游（createServer 传入 env 时不读 .env，不访问网络）
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../server/index');
const { createBus } = require('../server/a2a/bus');
const { createClient } = require('../server/saig/client');
const { getProviderConfig } = require('../server/saig/config');
const Say = require('../server/ai/features/a2a.js');
const A = require('../src/core/a2a.js');
const P = require('../src/core/parse.js');
const { exampleTask } = require('./example-task.js');
const W = require('../src/core/world.js');
const kit = require('../server/ai/kit.js');

const KEY = 'sk-test-a2a-ai-SECRET-0001';
const ENV = { SAIG_API_KEY: KEY, HOST: '127.0.0.1' };
const FAST = { offerGap: 5, offerDelay: 10, npcThink: [10, 20], npcYield: 0, nego: 10, nextRound: 10, npcProgress: [30, 60], npcReceive: 20, npcRate: 20 };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const completion = (content, model = 'qwen4-max') =>
  new Response(JSON.stringify({ id: 'x', model, choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
const httpError = (status, message) => new Response(JSON.stringify({ error: { message } }), { status, headers: { 'content-type': 'application/json' } });
const featureOf = (body) => (/【功能:([a-z0-9-]+)】/.exec(String(body.messages[0].content)) || [])[1] || '';
const sayInput = (body) => JSON.parse(body.messages[body.messages.length - 1].content);
// 合格的「按性格改写」：只加语气、换标点
const lively = (body) => completion('好嘞！' + sayInput(body).text.replace(/。/g, '！'));

async function start({ reply, say, timing = FAST, env = ENV } = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    return reply(body, init);
  };
  const config = getProviderConfig(env);
  const client = createClient({ config, fetch, retryDelayMs: 0 });
  const configured = Boolean(env.SAIG_API_KEY);
  const bus = createBus({ log() {}, timing, ai: configured ? { client, config } : null, say: Object.assign({ pumpMs: 20 }, say) });
  const srv = createServer({ env, client, bus, log() {} });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const subs = [];
  return {
    srv, bus, client, calls, base,
    sayCalls: () => calls.filter((b) => featureOf(b) === 'tt-say'),
    /** 打开某位主人的 SSE = 真人在线 */
    online: async (owner) => {
      const req = http.get({ host: '127.0.0.1', port: srv.address().port, path: '/api/a2a/stream?owner=' + owner });
      req.on('error', () => {});
      subs.push(req);
      await sleep(60);
    },
    close: () => new Promise((r) => { subs.forEach((q) => q.destroy()); srv.close(r); if (srv.closeAllConnections) srv.closeAllConnections(); })
  };
}
const post = (base, p, body) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));
const publish = (s, owner = 'xiaohe', ex = 0) => post(s.base, '/api/a2a/cmd', { op: 'publish', owner, task: exampleTask(ex) });
async function waitFor(fn, ms = 5000, step = 25) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(step); }
  return fn();
}
const allMsgs = (bus) => Object.values(bus.core.state.threads).flatMap((th) => th.log);
/** 记录每条消息第一次出现时的模板 text、body、owner_ok（改写前） */
function snapshot(bus) {
  const seen = new Map();
  const grab = () => allMsgs(bus).forEach((m) => { if (!seen.has(m.id)) seen.set(m.id, { text: m.text, body: JSON.stringify(m.body), owner_ok: JSON.stringify(m.owner_ok) }); });
  bus.core.on(grab);
  return seen;
}
const PRIVATE = W.CLASSMATES.flatMap((c) => [c.private.phone, c.private.dorm, c.private.wechat]);

/* ---------------- 校验器 ---------------- */

test('checkSay：合格改写通过；编造/丢掉数字、写元¥块、泄露隐私、增删人名地点、打听隐私、超长、问句变陈述一律拒绝', () => {
  const T = '和林同学谈好了：今天 18:29 前在东区公共取餐点交接，跑腿费 3 积分 + 代垫 15 积分。确认后冻结 18 积分，收到再放款。';
  const good = Say.checkSay('“和林同学谈好啦～今天 18:29 前在东区取餐点交接，跑腿费 3 积分 + 代垫 15 积分，确认后冻结 18 积分，收到再放款呢～”', T);
  assert.equal(good.ok, true);
  assert.ok(!good.text.startsWith('“'), '去掉模型包的引号');
  assert.equal(Say.checkSay('元气满满！和林同学谈好了：今天 18:29 前在东区公共取餐点交接，跑腿费 3 积分 + 代垫 15 积分，冻结 18 积分！', T).ok, true, '「元气」不是货币');
  const why = (out, tpl = T) => Say.checkSay(out, tpl).why;
  assert.equal(why(T.replace('跑腿费 3', '跑腿费 5')), 'invented_number');
  assert.equal(why(T.replace('，收到再放款', '，另加 2 积分小费')), 'invented_number');
  assert.equal(why('和林同学谈好了，确认后冻结 18 积分。'), 'dropped_number');
  assert.equal(why(T.replace('跑腿费 3 积分', '跑腿费三积分')), 'dropped_number');
  assert.equal(why(T.replace('冻结 18 积分', '冻结 18 元')), 'money');
  assert.equal(why(T.replace('冻结 18 积分', '冻结 ¥18')), 'money');
  assert.equal(why(T.replace('冻结 18 积分', '冻结 18 块')), 'money');
  assert.equal(why(T + '可以转账给你'), 'money');
  assert.equal(why(T + '我送到' + W.get('xiaohe').private.dorm), 'privacy');
  assert.equal(why(T + '电话' + W.get('lin').private.phone), 'privacy');
  assert.equal(why(T + W.get('chen').private.wechat), 'privacy');
  assert.equal(why(T.replace('林同学', '陈同学')), 'dropped_name');
  assert.equal(why(T + '陈同学也说好'), 'invented_name');
  assert.equal(why(T.replace('东区公共取餐点', '图书馆')), 'dropped_place');
  assert.equal(why(T + '或者图书馆也行'), 'invented_place');
  assert.equal(why(T + '方便说下你的宿舍吗？'), 'sensitive_topic');
  assert.equal(why(T + '啊'.repeat(80)), 'too_long');
  assert.equal(why('', T), 'empty');
  const Q = '来单了！小禾要从一食堂带饭（鸡腿饭），送到东区公共取餐点，今天 18:29 前，跑腿费 3 积分！接不接？';
  assert.equal(why(Q.replace('接不接？', '接了！'), Q), 'not_question');
  assert.equal(Say.checkSay(Q.replace('接不接？', '要不要接呀？'), Q).ok, true);
  // body 里的结构化数字也算原话里有
  assert.equal(Say.checkSay('冻结 18 积分，第 1 轮', '冻结 18 积分', { numbers: [1] }).ok, true);
});

test('引擎模板本身干净，并能原样通过改写校验（校验不会误伤正常的话）', () => {
  const hub = A.createHub({ seed: 'tuntun-demo' });
  let t0 = Date.now();
  hub.publish('xiaohe', exampleTask(0, t0), t0);
  for (let i = 0; i < 2000; i++) { t0 += 100; hub.tick(t0); }
  const msgs = Object.values(hub.state.threads).flatMap((th) => th.log).filter((m) => /^tt:/.test(m.from));
  assert.ok(msgs.length > 10);
  for (const m of msgs) {
    assert.deepEqual(kit.leaks(m.text), [], '引擎模板不含隐私');
    assert.equal(Say.checkSay(m.text, m.text, { numbers: Say.bodyNumbers(m.body) }).ok, true, '模板原样通过校验：' + m.text);
  }
});

/* ---------------- 同步生成：成功路径 ---------------- */

test('总线同步生成：在线主人看得到的豚豚消息发出前由模型生成并标 m.ai；body / owner_ok / 账本不变；上游请求不含任何同学隐私', async (t) => {
  const s = await start({ reply: (b) => (featureOf(b) === 'tt-say' ? lively(b) : completion('好的')) });
  t.after(s.close);
  const snap = snapshot(s.bus);
  await s.online('xiaohe');
  const r = await publish(s);
  assert.equal(r.json.ok, true);
  const tid = r.json.tid;
  const th = () => s.bus.core.state.threads[tid];
  // 小禾是真人：凡是问她的（加价、冻结）都替她点同意
  const answerAll = async () => {
    for (const a of Object.values(s.bus.core.state.asks)) {
      if (a.owner === 'xiaohe' && a.status === 'open') await post(s.base, '/api/a2a/cmd', { op: 'answer', owner: 'xiaohe', ask: a.id, answer: 'yes' });
    }
  };
  assert.ok(await waitFor(async () => { await answerAll(); return th().status === 'delivered'; }, 8000), '应走到送达');
  // 主人提争议时理由里写了自己的宿舍号：这条消息含隐私，不能发给模型
  const dorm = W.get('xiaohe').private.dorm;
  assert.equal((await post(s.base, '/api/a2a/cmd', { op: 'act', owner: 'xiaohe', tid, action: 'dispute', data: { reason: '是不是放到' + dorm + '了' } })).json.ok, true);
  assert.equal((await post(s.base, '/api/a2a/cmd', { op: 'act', owner: 'xiaohe', tid, action: 'resolve', data: { result: 'release' } })).json.ok, true);
  await waitFor(() => s.bus.sayStats().waiting === 0 && s.bus.sayStats().inflight === 0, 4000);

  const log = th().log;
  const rewritten = log.filter((m) => m.ai);
  assert.ok(rewritten.length >= 3, `至少 3 条由模型生成（实际 ${rewritten.length}）`);
  assert.ok(!log.some((m) => m.pending), '没有卡在等待中的话');
  for (const m of log) {
    const o = snap.get(m.id);
    assert.ok(o, '每条消息都被快照到');
    assert.equal(JSON.stringify(m.body), o.body, `${m.id} body 不变`);
    assert.equal(JSON.stringify(m.owner_ok), o.owner_ok, `${m.id} owner_ok 不变`);
    assert.equal(A.validate(m).ok, true, `${m.id} 仍是合法协议消息`);
    if (m.ai) {
      assert.deepEqual(m.ai, { source: 'saig', model: 'qwen4-max', template: o.text }, '记下模板原话（事实骨架）');
      assert.match(m.from, /^tt:/, '只改写豚豚说的话');
      assert.equal(m.text, '好嘞！' + o.text.replace(/。/g, '！'));
      assert.ok(A.visibleLog({ log: [m], requester: th().requester, provider: th().provider, asked: th().asked }, 'xiaohe').length, '只改写在线主人看得到的消息');
    } else assert.equal(m.text, o.text, `${m.id} 未改写的保持模板`);
  }
  assert.ok(!log.some((m) => m.ai && ['owner.reply', 'guard.block'].includes(m.type)));
  assert.ok(log.some((m) => m.ai && m.type === 'owner.ask'), '问主人的话也由模型生成');
  const disp = log.find((m) => m.type === 'order.close' && m.body.result === 'disputed');
  assert.ok(disp && !disp.ai && disp.text.includes(dorm), '含宿舍号的消息保持原样、不经模型');
  assert.equal(disp.tpl, 'PRIVACY', '标明用了模板的原因');
  // 账本：冻结额 = 放款额，对平
  const led = s.bus.core.state.ledger.filter((e) => e.tid === tid);
  assert.deepEqual(led.map((e) => e.kind), ['freeze', 'release']);
  assert.equal(led[0].amount, led[1].amount);
  assert.equal(s.bus.core.reconcile().ok, true);
  assert.equal(s.bus.core.state.bal.xiaohe, 10000 - led[0].amount);
  // 红线：上游请求体里没有任何同学的手机号 / 宿舍号 / 微信号，也没有密钥
  const sent = JSON.stringify(s.calls);
  assert.ok(s.sayCalls().length >= 3);
  for (const v of PRIVATE) assert.ok(!sent.includes(v), '上游请求体不能含隐私字段：' + v);
  assert.ok(!sent.includes(KEY));
  // 提示词：发送方豚豚的性格 + 红线
  const sys = s.sayCalls()[0].messages[0].content;
  assert.match(sys, /^【功能:tt-say】/);
  assert.match(sys, /温柔细心/, '小禾的豚豚是温柔性格');
  assert.match(sys, /不要写元、块、¥/);
  // 健康检查带出改写统计（不含密钥）
  const h = await (await fetch(s.base + '/api/a2a/health')).json();
  assert.equal(h.ttSay.enabled, true);
  assert.equal(h.ttSay.mode, 'sync');
  assert.ok(h.ttSay.saig >= 3);
  // 界面统计：SAIG 生成 N 句 / 模板 M 句
  const vs = A.voiceStats(A.visibleLog(th(), 'xiaohe'));
  assert.ok(vs.saig >= 3 && vs.tpl >= 1, JSON.stringify(vs));
});

test('只改写在线真人看得到的消息：没人在线时不调用模型', async (t) => {
  const s = await start({ reply: lively });
  t.after(s.close);
  await publish(s);
  await sleep(500);
  assert.equal(s.sayCalls().length, 0);
  assert.ok(!allMsgs(s.bus).some((m) => m.ai));
});

/* ---------------- 校验不过 / 未配置 → 保留模板 ---------------- */

test('模型改写不合格（编造数字、写元、泄露宿舍号）→ 全部保留模板，不打标', async (t) => {
  const dorm = W.get('xiaohe').private.dorm;
  let i = 0;
  const bads = [(x) => x + '另加 99 积分', (x) => x.replace(/积分/, '元'), (x) => x + '送到' + dorm];
  const s = await start({ reply: (b) => completion(bads[i++ % bads.length](sayInput(b).text)) });
  t.after(s.close);
  const snap = snapshot(s.bus);
  await s.online('xiaohe');
  await publish(s);
  assert.ok(await waitFor(() => s.bus.sayStats().rejected >= 3, 5000), '至少 3 次被校验拒收');
  for (const m of allMsgs(s.bus)) {
    assert.equal(m.ai, undefined);
    assert.equal(m.text, snap.get(m.id).text);
  }
  assert.ok(allMsgs(s.bus).filter((m) => m.tpl === 'BAD_OUTPUT').length >= 3, '被拒收的话标「模板」并写明原因');
});

test('未配置密钥：总线不改写，模板照常；调试接口与豚豚理解接口 503', async (t) => {
  const s = await start({ env: { HOST: '127.0.0.1', SAIG_API_KEY: '' }, reply: lively });
  t.after(s.close);
  await s.online('xiaohe');
  assert.equal((await publish(s)).json.ok, true);
  assert.ok(await waitFor(() => allMsgs(s.bus).length > 6, 4000), '找人流程照常进行');
  await sleep(200);
  assert.equal(s.calls.length, 0);
  assert.ok(!allMsgs(s.bus).some((m) => m.ai || m.pending), '不生成、也不等待');
  const vs = A.voiceStats(A.visibleLog(Object.values(s.bus.core.state.threads)[0], 'xiaohe'));
  assert.ok(vs.saig === 0 && vs.tpl > 0, '全部计为模板');
  const h = await (await fetch(s.base + '/api/a2a/health')).json();
  assert.equal(h.ttSay.enabled, false);
  const r = await post(s.base, '/api/ai/tt-say', { text: '已经送到东区公共取餐点啦。', persona: 'lively' });
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, 'NOT_CONFIGURED');
  const r2 = await post(s.base, '/api/ai/tt-understand', { text: '帮我带这个', image: PNG });
  assert.equal(r2.status, 503);
});

/* ---------------- 共享限流、顺序与时钟暂停 ---------------- */

test('豚豚的话走共享限流器：主人自己的请求占满并发时排队等，这单的时钟暂停、对话不乱序；放行后按顺序发出', async (t) => {
  let open;
  const gate = new Promise((r) => { open = r; });
  let inflight = 0;
  let peak = 0;
  const s = await start({
    env: Object.assign({}, ENV, { SAIG_MAX_CONCURRENCY: '1' }),
    say: { timeoutMs: 5000 },
    reply: async (b) => {
      if (featureOf(b) === 'tt-understand') { await gate; return completion(JSON.stringify({ intent: 'task', reply: '整理好啦，你看看？', task: { kind: '带饭', title: '晚饭代带', item: '面', pickup: 'canteen1', dropoff: 'east_pickup', deadlineMin: 60, fee: 3, budget: 0 }, guessed: [] })); }
      inflight++; peak = Math.max(peak, inflight);
      await sleep(30);
      inflight--;
      return lively(b);
    }
  });
  t.after(s.close);
  await s.online('xiaohe');
  const card = post(s.base, '/api/ai/tt-understand', { text: '帮我带碗面', owner: 'xiaohe' }); // 主人自己的请求占着唯一的并发
  await waitFor(() => s.client.limiter.stats().active === 1, 2000);
  const tid = (await publish(s)).json.tid;
  const th = () => s.bus.core.state.threads[tid];
  assert.ok(await waitFor(() => th().log.some((m) => m.pending), 3000), '话还在等模型');
  await sleep(300);
  assert.equal(s.sayCalls().length, 0, '并发被占满时豚豚的话在限流器里排队');
  assert.ok(!th().log.some((m) => m.type === 'task.accept' || m.type === 'task.decline'), '这单的时钟暂停：邀约没发出去，对方豚豚不会先回复');
  const seen = A.visibleLog(th(), 'xiaohe');
  assert.ok(!seen.some((m) => m.pending), '还在等的话不显示');
  open();
  assert.equal((await card).json.ok, true);
  assert.ok(await waitFor(() => th().log.some((m) => m.ai && m.type === 'task.offer'), 4000), '放行后照常生成');
  assert.ok(await waitFor(() => th().log.some((m) => m.type === 'task.accept'), 6000), '对话继续往下走');
  // 时钟暂停：每位同学的回复都晚于发给 TA 的邀约真正发出（voiced）的时间
  for (const off of th().log.filter((m) => m.type === 'task.offer' && m.ai)) {
    const back = th().log.find((m) => m.from === off.to && /^task\.(accept|decline)$/.test(m.type));
    if (back) assert.ok(back.id > off.id);
  }
  assert.equal(peak, 1, '并发上限 1 时同时最多 1 句');
});

test('429 → 这句用模板并标原因，30 秒内其余的话也直接用模板、不再调用模型；对话照常往下走', async (t) => {
  const s = await start({ reply: () => httpError(429, 'Too many requests, please retry later') });
  t.after(s.close);
  await s.online('xiaohe');
  await publish(s);
  assert.ok(await waitFor(() => s.bus.sayStats().paused, 3000));
  await sleep(100);
  const n = s.sayCalls().length;
  assert.ok(n >= 1 && n <= 2, '最多同时在途的那几句调用过（并发上限 2）');
  await publish(s, 'xiaohe', 1);
  await sleep(1200);
  assert.equal(s.sayCalls().length, n, '暂停期间不再调用模型');
  const st = s.bus.sayStats();
  assert.equal(st.paused, true);
  assert.equal(st.failed, n);
  assert.ok(st.skipped >= 1);
  assert.ok(!allMsgs(s.bus).some((m) => m.ai || m.pending));
  assert.ok(allMsgs(s.bus).some((m) => m.tpl === 'RATE_LIMIT'));
  assert.ok(allMsgs(s.bus).some((m) => m.type === 'task.accept' || m.type === 'task.decline'), '没有卡住');
});

test('额度用尽 / 认证失败 → 停用到服务重启，之后的话全部用模板', async () => {
  for (const [status, msg, code] of [[429, '额度已用尽，请联系管理员', 'QUOTA'], [401, 'invalid api key', 'AUTH']]) {
    const s = await start({ reply: () => httpError(status, msg) });
    try {
      await s.online('xiaohe');
      await publish(s);
      await waitFor(() => s.bus.sayStats().stopped, 3000);
      assert.equal(s.bus.sayStats().stopped, code);
      await sleep(100);
      const n = s.sayCalls().length;
      assert.ok(n >= 1 && n <= 2, '只有停用前已在途的那几句调用过（并发上限 2）');
      await publish(s, 'xiaohe', 1);
      await sleep(500);
      assert.equal(s.sayCalls().length, n, code + '：之后不再调用模型');
      assert.ok(allMsgs(s.bus).some((m) => m.tpl === code));
      assert.ok(!allMsgs(s.bus).some((m) => m.pending));
    } finally {
      await s.close();
    }
  }
});

test('单句超时 → 用模板（标 TIMEOUT），同一句不重试；三张单同时进行也按顺序发完、不会卡住', async (t) => {
  const h = await start({ reply: (b, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason))), say: { timeoutMs: 80 } });
  t.after(h.close);
  await h.online('xiaohe');
  await Promise.all([publish(h, 'xiaohe', 0), publish(h, 'xiaohe', 1), publish(h, 'xiaohe', 2)]);
  await waitFor(() => h.bus.sayStats().timeout >= 6, 6000);
  const st = h.bus.sayStats();
  assert.ok(st.timeout >= 6, JSON.stringify(st));
  const texts = h.sayCalls().map((b) => sayInput(b).text);
  const ids = new Set();
  for (const m of allMsgs(h.bus)) if (m.tpl === 'TIMEOUT') ids.add(m.id);
  assert.ok(ids.size >= texts.length - st.inflight, '每次调用对应不同的消息（同一句不重试）');
  assert.ok(!allMsgs(h.bus).some((m) => m.ai));
  assert.equal(st.maxInflight, 2);
  Object.values(h.bus.core.state.threads).forEach((th) => assert.ok(th.round >= 1));
});

/* ---------------- 调试接口与带图任务卡 ---------------- */

test('POST /api/ai/tt-say：按性格改写并校验；原话含隐私直接 400 且不出服务端；不合格 502', async (t) => {
  const s = await start({ reply: (b) => (/冷静高效/.test(b.messages[0].content) ? completion('结论：已送到东区公共取餐点。') : completion('送到啦，加 5 积分')) });
  t.after(s.close);
  const ok = await post(s.base, '/api/ai/tt-say', { text: '已经送到东区公共取餐点啦。', persona: 'calm', type: 'order.progress' });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.text, '结论：已送到东区公共取餐点。');
  assert.equal(ok.json.source, 'saig');
  assert.equal(ok.json.model, 'qwen4-max');
  const n = s.calls.length;
  const leak = await post(s.base, '/api/ai/tt-say', { text: '送到' + W.get('xiaohe').private.dorm, persona: 'calm' });
  assert.equal(leak.status, 400);
  assert.equal(s.calls.length, n, '含隐私的原话不发给模型');
  const bad = await post(s.base, '/api/ai/tt-say', { text: '已经送到东区公共取餐点啦。', persona: 'lively' });
  assert.equal(bad.status, 502);
  assert.equal(bad.json.error.code, 'BAD_OUTPUT');
});

test('POST /api/ai/tt-understand 带照片：视觉模型认出物品；宿舍不能做交接点（改一次仍不行就如实报错），隐私先打码', async (t) => {
  const dorm = W.get('xiaohe').private.dorm;
  const good = { intent: 'task', reply: '卡片整理好啦，跑腿费是我猜的，看一眼呀？', task: { kind: '带饭', title: '午饭代带', item: '番茄牛腩饭', pickup: 'canteen2', dropoff: 'east_pickup', deadlineMin: 45, fee: 9, budget: 16 }, guessed: [], seen: '二食堂菜单，圈出番茄牛腩饭 16 元' };
  let n = 0;
  const s = await start({ reply: () => completion(JSON.stringify(n++ === 0 ? { ...good, task: { ...good.task, dropoff: dorm } } : good)) });
  t.after(s.close);
  const r = await post(s.base, '/api/ai/tt-understand', { text: '帮我带图上这个，送到' + dorm + '，给4积分', image: PNG, owner: 'xiaohe', now: Date.now() });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.intent, 'task');
  assert.equal(r.json.task.item, '番茄牛腩饭');
  assert.equal(r.json.task.dropoff, 'east_pickup');
  assert.equal(r.json.task.fee, 9, '不改模型给的值……');
  assert.ok(r.json.guessed.includes('fee'), '……但主人没说过 9，一定标成豚豚推测的');
  assert.match(r.json.seen, /番茄牛腩饭/);
  assert.ok(!/元/.test(r.json.seen), '图里的「元」改写成积分');
  assert.equal(r.json.source, 'saig');
  const calls = s.calls.filter((c) => featureOf(c) === 'tt-understand');
  assert.equal(calls.length, 2, '第一次交接点是宿舍 → 把原因告诉模型，只改一次');
  assert.match(JSON.stringify(calls[1].messages), /系统校验/);
  const parts = calls[0].messages[1].content;
  assert.ok(Array.isArray(parts) && parts.some((p) => p.type === 'image_url' && /^data:image\/png;base64,/.test(p.image_url.url)));
  assert.ok(!JSON.stringify(calls[0]).includes(dorm), '主人自己写的宿舍号也先打码再发给模型');
  // 坏图片 400，不调用模型
  const k = s.calls.length;
  assert.equal((await post(s.base, '/api/ai/tt-understand', { text: 'x', image: 'data:image/png;base64,AAAA' })).status, 400);
  assert.equal(s.calls.length, k);
});
