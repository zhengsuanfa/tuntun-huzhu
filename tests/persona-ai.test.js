'use strict';
// #16 真实模型接入：/api/ai/diary、/api/ai/persona-say。
// 模型只负责措辞；费用、对方、轮次、婉拒原话、口吻、隐私全部由代码核对，不通过就 BAD_OUTPUT（前端保留模板版本）。
// 只用进程内 createServer({ env }) + 假上游 / 本地模拟模型，不读 .env、不访问真实 SAIG。
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createServer } = require('../server/index');
const D = require('../src/core/diary.js');
const P = require('../src/core/persona.js');
const W = require('../src/core/world.js');

const ENV = { SAIG_API_KEY: 'sk-test-x', HOST: '127.0.0.1' };
const META = D.SAMPLE_META;
const VARS = { owner: '小禾', other: '林同学', kind: '带饭', item: '黄焖鸡米饭', from: '一食堂', place: '东区公共取餐点', time: '18:00 前', fee: 4, total: 19, round: 2, n: 3, reason: '一食堂排队久，还要绕一段路', field: '宿舍号' };
const INTENTS = ['matched', 'counter', 'privacy_refuse', 'ask_spend', 'decline', 'widen', 'delivered', 'timeout_refund', 'ask_location', 'thanks'];
const MONEY = /[¥￥]|元(?!气)|人民币/;

const upstream = (content) =>
  new Response(JSON.stringify({ id: 'chatcmpl-x', model: 'qwen4-max', choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }), {
    status: 200, headers: { 'content-type': 'application/json' }
  });

/** 假上游：replies 是数组（按调用次序取，超出取最后一个）或函数 */
async function start({ env = ENV, replies = ['{}'] } = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body, raw: init.body });
    const r = typeof replies === 'function' ? replies(calls.length, body) : replies[Math.min(calls.length, replies.length) - 1];
    return upstream(typeof r === 'string' ? r : JSON.stringify(r));
  };
  const srv = createServer({ env, fetch, log() {}, retryDelayMs: 0 });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  return { base, calls, close: () => new Promise((r) => srv.close(r)) };
}
const post = (base, p, body) =>
  fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, j: await r.json() }));

function template(i, persona) { return D.fromThread(D.SAMPLES[i], META[i].viewer, { persona, tz: 480 }); }
function texts(d) { return { title: d.title, mood: d.mood, paragraphs: d.paragraphs.slice(), highlights: d.highlights.slice() }; }
function diaryReq(i, persona, messages) { return { messages: messages || D.SAMPLES[i], viewer: META[i].viewer, persona, tz: 480 }; }
const userOf = (call) => call.body.messages.find((m) => m.role === 'user').content;
const systemOf = (call) => call.body.messages.find((m) => m.role === 'system').content;

/* ---------------- 成功路径：本地模拟模型（真实 HTTP） ---------------- */

test('模拟模型：3 篇日记 × 3 种性格都由模型写成，20/20 核对、事实声明正确、口吻一致；一句话 10 个场景 × 3 种性格都认得出', async (t) => {
  const { startMockLLM } = await import(pathToFileURL(path.join(__dirname, '..', 'scripts', 'mock-llm.mjs')).href);
  const mock = await startMockLLM({ port: 0, delayMs: 0 });
  const srv = createServer({ env: { ...ENV, SAIG_BASE_URL: mock.url, SAIG_MODEL: 'mock-qwen' }, log() {}, retryDelayMs: 0 });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  t.after(async () => { await new Promise((r) => srv.close(r)); await mock.close(); });

  for (let i = 0; i < D.SAMPLES.length; i++) {
    for (const p of P.IDS) {
      const { status, j } = await post(base, '/api/ai/diary', diaryReq(i, p));
      assert.equal(status, 200, `${i}/${p}: ${JSON.stringify(j.error)}`);
      assert.equal(j.source, 'saig');
      assert.equal(j.model, 'mock-qwen');
      assert.equal(j.attempts, 1);
      assert.deepEqual([j.verify.passed, j.verify.total], [20, 20]);
      const tpl = template(i, p);
      const d = D.withTexts(tpl, j.diary, 'saig:' + j.model);
      assert.notEqual(d.paragraphs.join(''), tpl.paragraphs.join(''), '模型版本应与模板不同');
      assert.ok(D.verify(d).ok, `${i}/${p} verify`);
      assert.ok(D.claims(d).ok, `${i}/${p} claims ${D.claims(d).bad}`);
      assert.deepEqual(D.unmet(d, D.requirements(d).items), []);
      const c = P.check(D.textOf(d), p);
      assert.ok(c.ok && c.best === p, `${i}/${p} 口吻 ${JSON.stringify(c.scores)}`);
      assert.doesNotMatch(D.textOf(d), MONEY);
      assert.ok(j.diary.title.length <= 24 && j.diary.highlights.length >= 2 && j.diary.highlights.length <= 4);
    }
  }
  for (const intent of INTENTS) {
    for (const p of P.IDS) {
      const { status, j } = await post(base, '/api/ai/persona-say', { persona: p, intent, vars: VARS });
      assert.equal(status, 200, `${intent}/${p}: ${JSON.stringify(j.error)}`);
      assert.equal(j.check.best, p);
      assert.ok(j.check.ok);
      assert.equal(P.check(j.text, p).best, p);
      for (const m of j.must) assert.ok(j.text.replace(/\s/g, '').includes(m.replace(/\s/g, '')), `${intent}/${p} 缺 ${m}`);
      assert.ok(j.template && j.template !== j.text);
    }
  }
  assert.ok(mock.calls.some((c) => c.feature === 'persona-diary') && mock.calls.some((c) => c.feature === 'persona-say'));
});

/* ---------------- 隐私：上游请求体里没有任何隐私字段，也没有原始消息 ---------------- */

test('上游请求体：只有代码算出的公开事实，不含原始消息、手机号、宿舍号、微信号', async (t) => {
  const lin = W.get('lin');
  // 往消息的 text 字段里塞进隐私（引擎不会这样，这里是兜底测试）：text 不参与日记，也绝不能发给模型
  const msgs = D.SAMPLES[1].map((m, k) => (k === 3 ? { ...m, text: m.text + ' 宿舍 ' + lin.private.dorm + ' 电话 ' + lin.private.phone + ' 微信 ' + lin.private.wechat } : m));
  const good = texts(template(1, 'lively'));
  const s = await start({ replies: [good, { text: '好嘞！林同学！东区公共取餐点！冲！' }] });
  t.after(s.close);
  const r = await post(s.base, '/api/ai/diary', diaryReq(1, 'lively', msgs));
  assert.equal(r.status, 200, JSON.stringify(r.j.error));
  // persona-say：vars 里混进隐私也会先打码
  const r2 = await post(s.base, '/api/ai/persona-say', { persona: 'lively', intent: 'thanks', vars: { other: '林同学', reason: '他住' + lin.private.dorm } });
  assert.ok(r2.status === 200 || r2.status === 502);
  assert.ok(s.calls.length >= 2);
  for (const call of s.calls) {
    for (const c of W.CLASSMATES) {
      for (const v of [c.private.phone, c.private.dorm, c.private.wechat]) assert.ok(!call.raw.includes(v), `上游请求含 ${c.name} 的隐私：${v}`);
    }
    assert.ok(!call.raw.includes('owner_ok') && !call.raw.includes('tuntun-a2a/1.0') && !/"m_\d+"/.test(call.raw), '原始消息不应发给模型');
  }
  assert.match(systemOf(s.calls[0]), /^【功能:persona-diary】/);
  assert.match(systemOf(s.calls[s.calls.length - 1]), /^【功能:persona-say】/);
  // 提示词里有写作清单：每轮、每位婉拒同学的原话
  const u = JSON.parse(userOf(s.calls[0]).split('\n')[0]);
  assert.ok(u.必须写到.some((x) => x.要点.includes('第 1 轮')));
  assert.ok(u.必须写到.some((x) => x.要点.includes('这会儿走不开')));
  assert.doesNotMatch(u.日期, /周/);
});

/* ---------------- 坏输出一律拒绝（最多自动重写 1 次） ---------------- */

function tamper(fn) { const g = texts(template(0, 'gentle')); fn(g); return g; }
const BAD_DIARIES = {
  费用写错: [tamper((g) => { g.paragraphs[2] += '最后跑腿费 8 积分呢。'; }), /跑腿费/],
  对方写错: [tamper((g) => { g.paragraphs[3] += '这单其实是陈同学接单的呢。'; }), /陈同学.*接单人|接单/],
  口吻不对: [texts(template(0, 'calm')), /口吻|性格/],
  泄露宿舍号: [tamper((g) => { g.paragraphs[2] += '林同学住在' + W.get('lin').private.dorm + '呢。'; }), /隐私|打码/],
  写了元: [tamper((g) => { g.paragraphs[0] = g.paragraphs[0].replace('积分', '元'); }), /货币/],
  编造数字: [tamper((g) => { g.paragraphs[3] += '林同学一共跑了 37 分钟呢。'; }), /37/],
  改了婉拒原话: [tamper((g) => { g.paragraphs = g.paragraphs.map((s) => s.split('在赶作业').join('在忙')); g.highlights = g.highlights.map((s) => s.split('在赶作业').join('在忙')); }), /婉拒|在赶作业/],
  漏了一轮: [tamper((g) => { g.paragraphs = g.paragraphs.map((s) => s.split('第 1 轮').join('这一轮')); g.title = g.title.split('第 1 轮').join('这次'); }), /第 1 轮|每一轮/],
  不是JSON: ['今天的日记写好啦', /./],
  段数不对: [tamper((g) => { g.paragraphs = [g.paragraphs.join('')]; }), /段/]
};

for (const [name, [bad, re]] of Object.entries(BAD_DIARIES)) {
  test(`日记坏输出被拒：${name} → 502 BAD_OUTPUT，自动重写 1 次后仍不过就回落模板`, async (t) => {
    const s = await start({ replies: [bad] });
    t.after(s.close);
    const r = await post(s.base, '/api/ai/diary', diaryReq(0, 'gentle'));
    assert.equal(r.status, 502);
    assert.equal(r.j.ok, false);
    assert.equal(r.j.error.code, 'BAD_OUTPUT');
    if (typeof bad !== 'string') assert.match(r.j.error.detail || '', re);
    assert.equal(s.calls.length, 2, '只允许自动重写 1 次');
    const second = userOf(s.calls[1]);
    assert.match(second, /上一次没通过代码核对/);
    assert.match(second, /参考底稿/);
    assert.ok(s.calls[1].body.temperature < s.calls[0].body.temperature, '第 2 次更严格（温度更低）');
  });
}

test('日记：第 1 次不过、第 2 次通过 → 200，attempts = 2', async (t) => {
  const s = await start({ replies: [BAD_DIARIES.费用写错[0], texts(template(0, 'gentle'))] });
  t.after(s.close);
  const r = await post(s.base, '/api/ai/diary', diaryReq(0, 'gentle'));
  assert.equal(r.status, 200, JSON.stringify(r.j.error));
  assert.equal(r.j.attempts, 2);
  assert.equal(r.j.verify.passed, 20);
  assert.match(userOf(s.calls[1]), /跑腿费写成了 8 积分/);
});

test('日记：排版归一——模型写「4积分」「5星」「第1轮」也能逐字核对', async (t) => {
  const g = texts(template(2, 'calm'));
  const squeeze = (x) => x.replace(/(\d) (积分|星)/g, '$1$2').replace(/第 (\d+) 轮/g, '第$1轮');
  const s = await start({ replies: [{ title: squeeze(g.title), mood: g.mood, paragraphs: g.paragraphs.map(squeeze), highlights: g.highlights.map(squeeze) }] });
  t.after(s.close);
  const r = await post(s.base, '/api/ai/diary', diaryReq(2, 'calm'));
  assert.equal(r.status, 200, JSON.stringify(r.j.error));
  assert.equal(r.j.attempts, 1);
  assert.match(r.j.diary.paragraphs.join(''), /第 2 轮/);
});

const BAD_SAYS = {
  口吻不对: [{ text: '好嘞！林同学接单了！18:00 前，东区公共取餐点，跑腿费 4 积分！冲！' }, 'calm', /口吻/],
  编造数字: [{ text: '匹配完成。接单人：林同学；时间：18:00 前；地点：东区公共取餐点；费用：5 积分。' }, 'calm', /数字|5/],
  漏了地点: [{ text: '匹配完成。接单人：林同学；时间：18:00 前；费用：4 积分。' }, 'calm', /东区公共取餐点/],
  泄露宿舍号: [{ text: '匹配完成。接单人：林同学，住' + W.get('lin').private.dorm + '；时间：18:00 前；地点：东区公共取餐点；费用：4 积分。' }, 'calm', /隐私|打码/],
  写了元: [{ text: '匹配完成。接单人：林同学；时间：18:00 前；地点：东区公共取餐点；费用：4 元。' }, 'calm', /货币/]
};
for (const [name, [bad, persona, re]] of Object.entries(BAD_SAYS)) {
  test(`一句话坏输出被拒：${name} → 502 BAD_OUTPUT（重写 1 次）`, async (t) => {
    const s = await start({ replies: [bad] });
    t.after(s.close);
    const r = await post(s.base, '/api/ai/persona-say', { persona, intent: 'matched', vars: VARS });
    assert.equal(r.status, 502);
    assert.equal(r.j.error.code, 'BAD_OUTPUT');
    assert.match(r.j.error.detail || '', re);
    assert.equal(s.calls.length, 2);
    assert.match(userOf(s.calls[1]), /参考说法/);
  });
}

test('一句话：真实模型风格的好回答直接通过，返回风格分与第一次的判别结果', async (t) => {
  const s = await start({ replies: [{ text: '找到啦～林同学愿意帮忙呢，18:00 前送到东区公共取餐点，跑腿费 4 积分，你放心等着就好哦。' }] });
  t.after(s.close);
  const r = await post(s.base, '/api/ai/persona-say', { persona: 'gentle', intent: 'matched', vars: VARS });
  assert.equal(r.status, 200, JSON.stringify(r.j.error));
  assert.equal(r.j.attempts, 1);
  assert.equal(r.j.check.best, 'gentle');
  assert.deepEqual(r.j.first, { ok: true, score: r.j.check.score, best: 'gentle' });
  assert.deepEqual(r.j.must, ['林同学', '东区公共取餐点', '18:00 前', '4 积分']);
});

/* ---------------- 未配置 / 参数错误 ---------------- */

test('未配置密钥：两个接口都返回 503 NOT_CONFIGURED，不发上游请求', async (t) => {
  const s = await start({ env: { HOST: '127.0.0.1' } });
  t.after(s.close);
  const a = await post(s.base, '/api/ai/diary', diaryReq(0, 'gentle'));
  assert.equal(a.status, 503);
  assert.equal(a.j.error.code, 'NOT_CONFIGURED');
  const b = await post(s.base, '/api/ai/persona-say', { persona: 'calm', intent: 'matched', vars: VARS });
  assert.equal(b.status, 503);
  assert.equal(b.j.error.code, 'NOT_CONFIGURED');
  assert.equal(s.calls.length, 0);
});

test('参数错误返回 400，不发上游请求', async (t) => {
  const s = await start();
  t.after(s.close);
  for (const body of [
    { ...diaryReq(0, 'gentle'), persona: 'angry' },
    { ...diaryReq(0, 'gentle'), viewer: 'nobody' },
    { viewer: 'xiaohe', persona: 'gentle', messages: [] },
    { viewer: 'xiaohe', persona: 'gentle', messages: [{ hello: 1 }] }
  ]) {
    const r = await post(s.base, '/api/ai/diary', body);
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 80));
  }
  for (const body of [{ persona: 'x', intent: 'matched' }, { persona: 'calm', intent: 'hack' }, { persona: 'calm', intent: 'matched', vars: { fee: 'abc' } }]) {
    const r = await post(s.base, '/api/ai/persona-say', body);
    assert.equal(r.status, 400);
  }
  assert.equal(s.calls.length, 0);
});

/* ---------------- 纯函数：写作清单与事实声明核对 ---------------- */

test('TTDiary.requirements / unmet / claims：模板全部命中；篡改费用、冻结、放款、接单人、星级、轮次都能查出来', () => {
  for (let i = 0; i < D.SAMPLES.length; i++) {
    for (const p of P.IDS) {
      const d = template(i, p);
      const req = D.requirements(d);
      assert.ok(req.items.length >= 10);
      assert.deepEqual(D.unmet(d, req.items), []);
      assert.deepEqual(D.claims(d).bad, []);
      for (const it of req.items) assert.doesNotMatch(it.hint.replace(/「[^」]*」/g, ''), /[！～呀呢]|搞定|冲/, '清单是中性的事实句，不带性格口吻');
    }
  }
  const d = template(0, 'gentle');
  const bad = (extra) => D.claims(D.withTexts(d, { ...texts(d), paragraphs: d.paragraphs.concat(extra) })).bad;
  assert.match(bad('跑腿费 9 积分呢。').join(), /跑腿费/);
  assert.match(bad('冻结 20 积分呢。').join(), /冻结/);
  assert.match(bad('放款 18 积分呢。').join(), /放款/);
  assert.match(bad('陈同学接单了呢。').join(), /陈同学/);
  assert.match(bad('你给了 4 星呢。').join(), /星/);
  assert.match(bad('第 3 轮也问了呢。').join(), /第 3 轮/);
  assert.deepEqual(bad('陈同学没有接单呢。'), []);   // 否定句不误伤
  assert.equal(D.withTexts(d, texts(d), 'saig:x').source, 'saig:x');
});

test('TTPersona.norm：只补空格，不改事实', () => {
  assert.equal(P.norm('第1轮问了3位，跑腿费4积分，5星，教学楼A当面，17:57送到'), '第 1 轮问了 3 位，跑腿费 4 积分，5 星，教学楼 A 当面，17:57 送到');
  assert.equal(P.norm('12月15日，在赶作业'), '12月15日，在赶作业');
});
