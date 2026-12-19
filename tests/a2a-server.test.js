'use strict';
// 服务模式：A2A 总线（SSE + 指令）与豚豚 AI 接口（模拟上游，不访问网络）
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../server/index');
const P = require('../src/core/parse.js');
const { exampleTask } = require('./example-task.js');
const W = require('../src/core/world.js');

const KEY = 'sk-test-SECRET-tuntun-0001';
const upstream = (content) =>
  new Response(JSON.stringify({ id: 'x', model: 'qwen4-max', choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }), { status: 200, headers: { 'content-type': 'application/json' } });

async function start(opts = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    return (opts.reply || (() => upstream('好的')))(body);
  };
  const srv = createServer({ env: opts.env || { SAIG_API_KEY: KEY, HOST: '127.0.0.1' }, fetch, log: () => {}, retryDelayMs: 0, timing: opts.timing });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  return { srv, base, calls, close: () => new Promise((r) => { srv.close(r); if (srv.closeAllConnections) srv.closeAllConnections(); }) };
}
const post = (base, p, body, headers = {}) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));

/** 读取一条 SSE 事件（返回第一个 event: name 的 data） */
function sse(base, path, name, until = () => true, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const { port } = new URL(base);
    const req = http.get({ host: '127.0.0.1', port, path }, (res) => {
      let buf = '';
      const timer = setTimeout(() => { req.destroy(); reject(new Error('SSE 超时')); }, timeoutMs);
      res.on('data', (c) => {
        buf += c;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (.+)$/m.exec(chunk);
          const data = /^data: (.+)$/m.exec(chunk);
          if (ev && data && ev[1] === name) {
            const d = JSON.parse(data[1]);
            if (until(d)) { clearTimeout(timer); req.destroy(); resolve({ data: d, headers: res.headers }); return; }
          }
        }
      });
    });
    req.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
  });
}

test('GET /api/a2a/health：服务模式 + 模型配置（不含密钥）', async (t) => {
  const s = await start();
  t.after(s.close);
  const r = await fetch(s.base + '/api/a2a/health');
  const text = await r.text();
  assert.equal(r.status, 200);
  assert.ok(!text.includes(KEY), '健康检查不能带出密钥');
  const j = JSON.parse(text);
  assert.equal(j.ok, true);
  assert.equal(j.mode, 'server');
  assert.equal(j.protocol, 'tuntun-a2a/1.1');
  assert.equal(j.ai.configured, true);
  assert.equal(j.ai.model, 'qwen4-max');
});

test('SSE 状态推送 + 主人指令：发布后自己能看到互助单，旁观同学看不到', async (t) => {
  const s = await start();
  t.after(s.close);
  const first = await sse(s.base, '/api/a2a/stream?owner=xiaohe', 'state');
  assert.match(first.headers['content-type'], /text\/event-stream/);
  assert.deepEqual(first.data.state.order, []);
  const task = exampleTask(0);
  const r = await post(s.base, '/api/a2a/cmd', { op: 'publish', owner: 'xiaohe', task });
  assert.equal(r.json.ok, true);
  assert.match(r.json.tid, /^t_\d+$/);
  assert.deepEqual(r.json.state.order, [r.json.tid]);
  const mine = s.srv.bus.viewFor('xiaohe');
  assert.equal(Object.keys(mine.threads).length, 1);
  const stranger = s.srv.bus.viewFor('han');
  assert.equal(Object.keys(stranger.threads).length, 0, '没被邀请的同学看不到这单');
  assert.equal(mine.recon.ok, true);
});

test('主人只能回答自己的待决定事项；未知主人/操作被拒', async (t) => {
  const s = await start();
  t.after(s.close);
  const task = exampleTask(0);
  await post(s.base, '/api/a2a/cmd', { op: 'publish', owner: 'xiaohe', task });
  const ask = Object.values(s.srv.bus.core.state.asks)[0];
  if (ask) {
    const wrong = await post(s.base, '/api/a2a/cmd', { op: 'answer', owner: 'lin', ask: ask.id, answer: 'yes' });
    assert.equal(wrong.json.ok, false);
  }
  assert.equal((await post(s.base, '/api/a2a/cmd', { op: 'publish', owner: 'nobody', task })).json.ok, false);
  assert.equal((await post(s.base, '/api/a2a/cmd', { op: 'hack', owner: 'xiaohe' })).json.ok, false);
  // 豚豚性格只能是三种之一
  assert.equal((await post(s.base, '/api/a2a/cmd', { op: 'prefs', owner: 'xiaohe', persona: 'warm' })).json.ok, false);
  assert.notEqual(s.srv.bus.core.state.persona.xiaohe, 'warm');
  assert.equal((await post(s.base, '/api/a2a/cmd', { op: 'prefs', owner: 'xiaohe', persona: 'calm' })).json.ok, true);
  const over = await post(s.base, '/api/a2a/cmd', { op: 'publish', owner: 'xiaohe', task: Object.assign({}, task, { fee: 40, budget: 20 }) });
  assert.equal(over.json.ok, false);
  assert.match(over.json.error, /50/);
});

test('跨站 POST 被拒；坏 JSON 400；非 JSON 415', async (t) => {
  const s = await start();
  t.after(s.close);
  const x = await post(s.base, '/api/a2a/cmd', { op: 'publish', owner: 'xiaohe', task: {} }, { Origin: 'https://evil.example' });
  assert.equal(x.status, 403);
  const bad = await fetch(s.base + '/api/a2a/cmd', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops' });
  assert.equal(bad.status, 400);
  const txt = await fetch(s.base + '/api/a2a/cmd', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x' });
  assert.equal(txt.status, 415);
});

test('演示台监视器 /api/a2a/feed：推送在线主人相关的消息信封；重置后清空', async (t) => {
  const s = await start();
  t.after(s.close);
  const task = exampleTask(0);
  await post(s.base, '/api/a2a/cmd', { op: 'publish', owner: 'xiaohe', task });
  const f = await sse(s.base, '/api/a2a/feed', 'feed', (d) => d.msgs.length > 0);
  const m = f.data.msgs[0];
  assert.deepEqual(Object.keys(m).sort(), ['from', 'id', 'owner_ok', 'thread', 'to', 'ts', 'text', 'type'].sort());
  assert.equal(f.data.recon.ok, true);
  assert.equal((await post(s.base, '/api/a2a/reset', {})).json.ok, true);
  assert.deepEqual(s.srv.bus.core.state.order, []);
});

test('一条 SSE 推多位主人 + 监视器（演示台三台手机共用，避免占满浏览器 6 条连接）', async (t) => {
  const s = await start();
  t.after(s.close);
  const task = exampleTask(0);
  await post(s.base, '/api/a2a/cmd', { op: 'publish', owner: 'xiaohe', task });
  const { port } = new URL(s.base);
  const got = await new Promise((resolve, reject) => {
    const seen = { state: {}, feed: null, raw: [] };
    const req = http.get({ host: '127.0.0.1', port, path: '/api/a2a/stream?owners=xiaohe,lin,xiaohe&feed=1' }, (res) => {
      let buf = '';
      const timer = setTimeout(() => { req.destroy(); reject(new Error('SSE 超时')); }, 4000);
      res.on('data', (c) => {
        buf += c;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (.+)$/m.exec(chunk), data = /^data: (.+)$/m.exec(chunk);
          if (!ev || !data) continue;
          if (ev[1] === 'state') { seen.raw.push(data[1]); const d = JSON.parse(data[1]); seen.state[d.owner] = d; }
          if (ev[1] === 'feed') seen.feed = JSON.parse(data[1]);
          if (seen.state.xiaohe && seen.state.lin && seen.feed) { clearTimeout(timer); req.destroy(); resolve(seen); return; }
        }
      });
    });
    req.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
  });
  assert.ok(got.raw.every((x) => /^\{"owner":"[a-z0-9_]+"/.test(x)), 'owner 必须是第一个字段（演示台父页面靠它分发）');
  assert.deepEqual(got.state.xiaohe.online.slice().sort(), ['lin', 'xiaohe'], '去重后两位主人都在线');
  assert.equal(got.state.xiaohe.state.order.length, 1, '发单人看得到自己的单');
  assert.ok(got.feed.msgs.length > 0, '同一条连接里也带监视器');
  for (const q of ['owners=xiaohe,nobody', 'owners=', 'owner=']) {
    const r = await fetch(s.base + '/api/a2a/stream?' + q);
    assert.equal(r.status, 400, q);
    await r.body.cancel();
  }
});

test('有 SSE 连接的主人是真人：豚豚等 TA 决定，不会替 TA 自动回答', async (t) => {
  const FAST = { offerGap: 5, offerDelay: 10, npcThink: [10, 20], npcYield: 0, nego: 10, nextRound: 10 };
  const s = await start({ timing: FAST });
  t.after(s.close);
  const { port } = new URL(s.base);
  const req = http.get({ host: '127.0.0.1', port, path: '/api/a2a/stream?owner=xiaohe' });
  req.on('error', () => {});
  t.after(() => req.destroy());
  await new Promise((r) => setTimeout(r, 100));
  const task = exampleTask(0);
  await post(s.base, '/api/a2a/cmd', { op: 'publish', owner: 'xiaohe', task });
  let asks = [];
  for (let i = 0; i < 40 && !asks.length; i++) {
    await new Promise((r) => setTimeout(r, 100));
    asks = Object.values(s.srv.bus.core.state.asks).filter((a) => a.owner === 'xiaohe' && a.decision === 'spend+meet');
  }
  assert.equal(asks.length, 1, '应走到“问我是否冻结积分”这一步');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(asks[0].status, 'open', '真人主人的决定应保持 open，等 TA 点');
  assert.equal(s.srv.bus.core.state.escrow, 0, '主人没点之前一分不冻结');
});

test('POST /api/ai/tt-understand：意图、回话、任务卡全由模型给出；代码只守红线，不合格只请模型改一次', async (t) => {
  const dorm = W.get('xiaohe').private.dorm;
  const seq = [
    { intent: 'task', reply: '好的', task: { kind: '带饭', title: '晚饭代带', item: '牛肉面', pickup: 'canteen2', dropoff: dorm, deadlineMin: 45, fee: 80, budget: 15 }, guessed: [] },
    { intent: 'ask', reply: '80 积分超过单笔上限 50 积分啦，要改成 50 以内吗？', task: null, guessed: [] }
  ];
  let i = 0;
  const s = await start({ reply: () => upstream(JSON.stringify(seq[Math.min(i++, seq.length - 1)])) });
  t.after(s.close);
  const r = await post(s.base, '/api/ai/tt-understand', { text: '帮我从二食堂带碗牛肉面到我宿舍' + dorm + '，45分钟内，给80块', owner: 'xiaohe', persona: 'calm' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.intent, 'ask', '超过 50 积分、宿舍做交接点 → 模型改成先问主人');
  assert.equal(r.json.task, null);
  assert.equal(s.calls.length, 2, '只请模型改一次');
  const sys = s.calls[0].body.messages[0].content;
  assert.match(sys, /^【功能:tt-understand】/);
  assert.match(sys, /east_pickup/);
  assert.match(sys, /冷静高效/);
  assert.match(sys, /小禾|主人/);
  assert.equal(s.calls[0].body.response_format.type, 'json_object');
  assert.ok(!JSON.stringify(s.calls[0].body).includes(dorm), '宿舍号先打码再发给模型');
  assert.match(JSON.stringify(s.calls[1].body.messages), /系统校验/);
});

test('POST /api/ai/tt-understand：两次都不合格 → 502 如实报错，不用规则凑一张卡；没说过的跑腿费标成推测', async (t) => {
  const s = await start({ reply: () => upstream('{"intent":"task","reply":"好","task":{"kind":"外卖","item":"x"}}') });
  t.after(s.close);
  const bad = await post(s.base, '/api/ai/tt-understand', { text: '帮我带饭', owner: 'xiaohe' });
  assert.equal(bad.status, 502);
  assert.equal(bad.json.error.code, 'BAD_OUTPUT');
  assert.equal(s.calls.length, 2, '最多两次，不无限重试');
  assert.ok(!bad.json.task);
  const s2 = await start({ reply: () => upstream(JSON.stringify({ intent: 'task', reply: '卡片整理好了，跑腿费是我猜的。', task: { kind: '快递', title: '代取快递', item: '快递包裹', pickup: 'north_gate', dropoff: 'east_pickup', deadlineMin: 60, fee: 2, budget: 0 }, guessed: [] })) });
  t.after(s2.close);
  const ok = await post(s2.base, '/api/ai/tt-understand', { text: '北门有个快递帮我拿一下', owner: 'xiaohe' });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json.guessed, ['fee']);
  // 花积分给同学：只回话、不出卡；回话里不能写「元」「转账」
  const s3 = await start({ reply: () => upstream(JSON.stringify({ intent: 'ask', reply: '积分不能直接给林同学，只能当互助单的跑腿费。要发一张互助单吗？', task: null, guessed: [] })) });
  t.after(s3.close);
  const give = await post(s3.base, '/api/ai/tt-understand', { text: '帮我花10积分给小林', owner: 'xiaohe', history: [{ role: 'user', content: '你好' }, { role: 'assistant', content: '你好呀' }] });
  assert.equal(give.json.intent, 'ask');
  assert.equal(give.json.task, null);
  assert.equal(s3.calls[0].body.messages.length, 4, '带上最近几轮对话');
  const s4 = await start({ reply: () => upstream(JSON.stringify({ intent: 'ask', reply: '好的，马上给林同学转账10元？', task: null, guessed: [] })) });
  t.after(s4.close);
  assert.equal((await post(s4.base, '/api/ai/tt-understand', { text: '帮我花10积分给小林', owner: 'xiaohe' })).status, 502, '回话写了元、转账 → 不合格');
});

test('POST /api/ai/tt-reply：按性格拼系统提示词，并带隐私边界', async (t) => {
  const s = await start({ reply: () => upstream('收到，马上去办。') });
  t.after(s.close);
  const r = await post(s.base, '/api/ai/tt-reply', { messages: [{ role: 'user', content: '你主人住哪个宿舍？' }], persona: 'calm', owner: 'xiaohe' });
  assert.equal(r.json.ok, true);
  assert.equal(r.json.text, '收到，马上去办。');
  const sys = s.calls[0].body.messages[0];
  assert.equal(sys.role, 'system');
  assert.match(sys.content, /冷静高效/);
  assert.match(sys.content, /宿舍号/);
  assert.ok(!JSON.stringify(r.json).includes(KEY));
});

test('未配置密钥：AI 接口 503，A2A 总线照常工作', async (t) => {
  const s = await start({ env: { HOST: '127.0.0.1', SAIG_API_KEY: '' } });
  t.after(s.close);
  const r = await post(s.base, '/api/ai/tt-understand', { text: '帮我带饭', owner: 'xiaohe' });
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, 'NOT_CONFIGURED');
  const h = await (await fetch(s.base + '/api/a2a/health')).json();
  assert.equal(h.ai.configured, false);
  const task = exampleTask(1);
  assert.equal((await post(s.base, '/api/a2a/cmd', { op: 'publish', owner: 'xiaohe', task })).json.ok, true);
});

test('同学间请求跨手机跑通：小禾发出 → 林同学手机上出现待决定 → 林同学本人点同意 → 结果回到小禾', async (t) => {
  const FAST = { offerDelay: 10, npcThink: [10, 20] };
  const s = await start({ timing: FAST });
  t.after(s.close);
  const { port } = new URL(s.base);
  const req = http.get({ host: '127.0.0.1', port, path: '/api/a2a/stream?owners=xiaohe,lin' }); // 两部手机在线 = 真人
  req.on('error', () => {});
  t.after(() => req.destroy());
  await new Promise((r) => setTimeout(r, 100));
  const out = await post(s.base, '/api/a2a/cmd', { op: 'peer', owner: 'xiaohe', req: { to: 'lin', kind: 'spend', dir: 'ask', points: 10 } });
  assert.equal(out.json.ok, true, JSON.stringify(out.json));
  assert.match(out.json.rid, /^r_\d+$/);
  assert.equal((await post(s.base, '/api/a2a/cmd', { op: 'peer', owner: 'xiaohe', req: { to: 'lin', kind: 'spend', dir: 'ask', points: 80 } })).json.ok, false, '超过 50 积分');
  let ask = null;
  for (let i = 0; i < 40 && !ask; i++) {
    await new Promise((r) => setTimeout(r, 50));
    ask = Object.values(s.srv.bus.core.state.asks).find((a) => a.owner === 'lin' && a.rid === out.json.rid);
  }
  assert.ok(ask, '林同学的豚豚把请求交给林同学本人');
  const lin = (await sse(s.base, '/api/a2a/stream?owner=lin', 'state')).data.state;
  assert.ok(lin.reqs[out.json.rid] && lin.asks[ask.id], '林同学的手机拿到请求和待决定');
  const xh = (await sse(s.base, '/api/a2a/stream?owner=xiaohe', 'state')).data.state;
  assert.ok(!xh.asks[ask.id], '小禾看不到林同学的待决定');
  assert.ok(!xh.reqs[out.json.rid].log.some((m) => m.type === 'owner.ask'), '也看不到林同学的豚豚问了林同学什么');
  assert.equal((await post(s.base, '/api/a2a/cmd', { op: 'answer', owner: 'xiaohe', ask: ask.id, answer: 'yes' })).json.ok, false, '小禾不能替林同学答应');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(ask.status, 'open', '在线的林同学没点之前一直等着');
  const bal = { ...s.srv.bus.core.state.bal };
  assert.equal((await post(s.base, '/api/a2a/cmd', { op: 'answer', owner: 'lin', ask: ask.id, answer: 'yes' })).json.ok, true);
  const after = (await sse(s.base, '/api/a2a/stream?owner=xiaohe', 'state', (d) => d.state.reqs[out.json.rid].status === 'agreed')).data.state;
  const reply = after.reqs[out.json.rid].log.find((m) => m.type === 'peer.reply');
  assert.equal(reply.owner_ok.by, 'lin');
  assert.equal(after.bal.xiaohe, bal.xiaohe + 1000);
  assert.equal(s.srv.bus.core.reconcile().ok, true);
  const feed = (await sse(s.base, '/api/a2a/feed', 'feed', (d) => d.msgs.some((m) => m.type === 'peer.reply'))).data;
  assert.ok(feed.msgs.some((m) => m.type === 'peer.ask' && m.from === 'tt:xiaohe' && m.to === 'tt:lin'), '协议监视器能看到 peer.ask');
});

test('POST /api/ai/tt-understand：借积分、约见面、问位置理解成 peer 请求卡；红线由代码把关', async (t) => {
  const seq = [
    { intent: 'peer', reply: '好的，我去问林同学的豚豚，林同学本人同意了才算数，现在去问吗？', peer: { to: '林同学', kind: 'meet', time: '明天 15:00', place: '我宿舍' } },
    { intent: 'peer', reply: '宿舍不太合适，改在图书馆见面，我去问林同学的豚豚好吗？', peer: { to: '林同学', kind: 'meet', time: '明天 15:00', place: '图书馆' } }
  ];
  let i = 0;
  const s = await start({ reply: () => upstream(JSON.stringify(seq[Math.min(i++, seq.length - 1)])) });
  t.after(s.close);
  const r = await post(s.base, '/api/ai/tt-understand', { text: '跟林同学约明天下午3点见面', owner: 'xiaohe' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.intent, 'peer');
  assert.deepEqual(r.json.peer, { to: 'lin', kind: 'meet', time: '明天 15:00', place: '图书馆' }, '名字换成 id，私人地点被打回');
  assert.equal(s.calls.length, 2);
  assert.match(JSON.stringify(s.calls[1].body.messages), /公共场所/);
  assert.match(s.calls[0].body.messages[0].content, /"peer"/);
  const bad = async (peer, reply = '我去问问对方的豚豚，好吗？') => {
    const sx = await start({ reply: () => upstream(JSON.stringify({ intent: 'peer', reply, peer })) });
    t.after(sx.close);
    return (await post(sx.base, '/api/ai/tt-understand', { text: '找林同学', owner: 'xiaohe' })).status;
  };
  assert.equal(await bad({ to: '林同学', kind: 'spend', dir: 'ask', points: 80 }), 502, '超过 50 积分');
  assert.equal(await bad({ to: '小禾', kind: 'location' }), 502, '不能找自己');
  assert.equal(await bad({ to: '不存在同学', kind: 'location' }), 502, '名单外');
  assert.equal(await bad({ to: '林同学', kind: 'phone' }), 502, '只有三类');
  assert.equal(await bad({ to: '林同学', kind: 'location' }, '我这就去问。'), 502, '要以问句结尾，等主人点头');
  assert.equal(await bad({ to: '林同学', kind: 'spend', dir: 'ask', points: 10 }, '我去替你借 10 元，好吗？'), 502, '不能说元');
});
