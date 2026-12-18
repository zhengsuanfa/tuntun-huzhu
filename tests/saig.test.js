'use strict';
// 统一模型服务单元测试（全部使用模拟 fetch，不访问网络）。运行：node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const util = require('node:util');
const { getProviderConfig, publicInfo, loadDotEnv } = require('../server/saig/config');
const { createClient, extractJSON } = require('../server/saig/client');
const { createLimiter } = require('../server/saig/limiter');
const { AIError } = require('../server/saig/errors');

const KEY = 'sk-test-SECRET-1234567890';
const ENV = { SAIG_API_KEY: KEY, SAIG_TIMEOUT_MS: '5000' };

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const ok = (content, extra = {}) => json(200, { id: 'chatcmpl-1', model: 'qwen4-max', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { total_tokens: 7 }, ...extra });

// 依次返回 responders[i]（函数或 Response），记录每次调用
function mockFetch(...responders) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const r = responders[Math.min(calls.length - 1, responders.length - 1)];
    return typeof r === 'function' ? r(url, init) : r.clone();
  };
  fn.calls = calls;
  return fn;
}

const client = (fetch, env = ENV) => createClient({ config: getProviderConfig(env), fetch, retryDelayMs: 0 });

async function rejectsCode(promise, code) {
  const err = await promise.then(
    () => assert.fail('应当抛出错误'),
    (e) => e
  );
  assert.ok(err instanceof AIError, `应为 AIError，实际 ${err}`);
  assert.equal(err.code, code, err.message);
  return err;
}

/* ---------- 配置 ---------- */

test('config: 默认值', () => {
  const c = getProviderConfig({});
  assert.equal(c.provider, 'saig');
  assert.equal(c.baseUrl, 'https://llm.markyin.com/v1');
  assert.equal(c.model, 'qwen4-max');
  assert.equal(c.visionModel, 'qwen4-max');
  assert.equal(c.timeoutMs, 45000);
  assert.equal(c.visionTimeoutMs, 90000);
  assert.equal(c.maxConcurrency, 2, 'SAIG 默认并发 2（实测 3 并发无 429，留余量）');
  assert.equal(c.maxQueue, 8);
  assert.equal(getProviderConfig({ AI_PROVIDER: 'openai' }).maxConcurrency, 2, '其他供应商仍默认 2');
  assert.equal(c.minMaxTokens, 2048, 'SAIG 推理模型：max_tokens 下限 2048');
  assert.equal(getProviderConfig({ AI_PROVIDER: 'openai' }).minMaxTokens, 0);
  assert.equal(getProviderConfig({ SAIG_MIN_MAX_TOKENS: '0' }).minMaxTokens, 0);
  assert.equal(publicInfo(c).configured, false);
});

test('config: 环境变量覆盖、去尾斜杠、去空格；切换供应商无需改代码', () => {
  const c = getProviderConfig({ SAIG_BASE_URL: 'https://x.example/v1///', SAIG_MODEL: 'm1', SAIG_VISION_MODEL: 'mv', SAIG_API_KEY: `  ${KEY}  `, SAIG_MAX_CONCURRENCY: '3' });
  assert.equal(c.baseUrl, 'https://x.example/v1');
  assert.equal(c.model, 'm1');
  assert.equal(c.visionModel, 'mv');
  assert.equal(c.apiKey, KEY);
  assert.equal(c.maxConcurrency, 3);
  const o = getProviderConfig({ AI_PROVIDER: 'openai', OPENAI_API_KEY: 'k-openai-123', OPENAI_MODEL: 'gpt-x', SAIG_API_KEY: KEY });
  assert.deepEqual([o.provider, o.model, o.baseUrl, o.apiKey], ['openai', 'gpt-x', 'https://api.openai.com/v1', 'k-openai-123']);
});

test('config: 密钥不出现在 publicInfo / JSON / inspect 中', () => {
  const c = getProviderConfig(ENV);
  const info = publicInfo(c);
  assert.equal(info.configured, true);
  assert.ok(!('apiKey' in info));
  for (const s of [JSON.stringify(info), JSON.stringify(c), util.inspect(c)]) assert.ok(!s.includes(KEY), s);
});

test('config: .env 解析，只补充未设置的变量', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'saig-env-')), '.env');
  fs.writeFileSync(file, '# 注释\n\nSAIG_MODEL="from-file"\nexport SAIG_BASE_URL=https://f.example/v1 # 行尾注释\nPORT=1\nEMPTY=\n');
  const env = { PORT: '9999', SAIG_MODEL: '' };
  assert.equal(loadDotEnv(file, env), true);
  assert.equal(env.SAIG_MODEL, 'from-file');
  assert.equal(env.SAIG_BASE_URL, 'https://f.example/v1');
  assert.equal(env.PORT, '9999');
  assert.equal(loadDotEnv(file + '.missing', env), false);
});

/* ---------- 调用与解析 ---------- */

test('chat: 200 正常解析，请求格式符合 OpenAI 兼容协议', async () => {
  const f = mockFetch(ok('SAIG OK', {}));
  const out = await client(f).chat({ system: '你是一个专业的AI助手。', messages: [{ role: 'user', content: '你好' }, { role: 'assistant', content: '你好！' }, { role: 'user', content: '只回复 SAIG OK' }] });
  assert.equal(out.content, 'SAIG OK');
  assert.equal(out.model, 'qwen4-max');
  assert.equal(out.requestId, 'chatcmpl-1');
  assert.equal(out.finishReason, 'stop');
  assert.deepEqual(out.usage, { total_tokens: 7 });
  const { url, init, body } = f.calls[0];
  assert.equal(url, 'https://llm.markyin.com/v1/chat/completions');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(init.headers['Content-Type'], 'application/json');
  assert.equal(body.model, 'qwen4-max');
  assert.deepEqual(body.messages.map((m) => m.role), ['system', 'user', 'assistant', 'user']);
});

test('chat: 请求头中的 request id 优先', async () => {
  const g = mockFetch(json(200, { choices: [{ message: { content: 'hi' } }] }, { 'x-request-id': 'req-abc' }));
  assert.equal((await client(g).chat({ prompt: 'x' })).requestId, 'req-abc');
});

test('chat: 含图片时自动使用视觉模型', async () => {
  const f = mockFetch(ok('左红右蓝'));
  await client(f, { ...ENV, SAIG_VISION_MODEL: 'vl-model' }).chat({ messages: [{ role: 'user', content: [{ type: 'text', text: '颜色？' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] }] });
  assert.equal(f.calls[0].body.model, 'vl-model');
});

test('chat: 未配置密钥 -> NOT_CONFIGURED，且不发请求', async () => {
  const f = mockFetch(ok('x'));
  const err = await rejectsCode(client(f, {}).chat({ prompt: 'hi' }), 'NOT_CONFIGURED');
  assert.equal(err.status, 503);
  assert.equal(f.calls.length, 0);
});

test('chat: 401 -> AUTH，不重试', async () => {
  const f = mockFetch(json(401, { error: { message: 'invalid api key' } }));
  const err = await rejectsCode(client(f).chat({ prompt: 'hi' }), 'AUTH');
  assert.equal(err.status, 401);
  assert.equal(err.upstreamStatus, 401);
  assert.equal(f.calls.length, 1);
});

test('chat: 403 -> FORBIDDEN，不重试', async () => {
  const f = mockFetch(json(403, { error: { message: 'model not allowed' } }));
  const err = await rejectsCode(client(f).chat({ prompt: 'hi' }), 'FORBIDDEN');
  assert.equal(err.status, 403);
  assert.equal(f.calls.length, 1);
});

test('chat: 429 并发 -> RATE_LIMIT，不重试', async () => {
  const f = mockFetch(json(429, { error: { message: 'Too many concurrent requests' } }));
  const err = await rejectsCode(client(f).chat({ prompt: 'hi' }), 'RATE_LIMIT');
  assert.equal(err.status, 429);
  assert.equal(f.calls.length, 1);
});

test('chat: 429 额度 -> QUOTA', async () => {
  const f = mockFetch(json(429, { error: { message: 'You exceeded your current quota（额度已用完）' } }));
  const err = await rejectsCode(client(f).chat({ prompt: 'hi' }), 'QUOTA');
  assert.match(err.message, /赛务/);
  assert.equal(f.calls.length, 1);
});

test('chat: 500 -> 恰好重试一次后 UPSTREAM(502)', async () => {
  const f = mockFetch(json(500, { error: { message: 'boom' } }));
  const err = await rejectsCode(client(f).chat({ prompt: 'hi' }), 'UPSTREAM');
  assert.equal(err.status, 502);
  assert.equal(err.upstreamStatus, 500);
  assert.equal(f.calls.length, 2);
});

test('chat: 503 后重试成功', async () => {
  const f = mockFetch(json(503, {}), ok('恢复了'));
  assert.equal((await client(f).chat({ prompt: 'hi' })).content, '恢复了');
  assert.equal(f.calls.length, 2);
});

test('chat: 400 -> BAD_REQUEST，不重试', async () => {
  const f = mockFetch(json(400, { error: { message: 'bad param' } }));
  const err = await rejectsCode(client(f).chat({ prompt: 'hi' }), 'BAD_REQUEST');
  assert.equal(err.status, 400);
  assert.equal(f.calls.length, 1);
});

test('chat: 超时 -> TIMEOUT(504)，不重试', async () => {
  const hang = (url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    });
  const f = mockFetch(hang);
  const t0 = Date.now();
  const err = await rejectsCode(client(f).chat({ prompt: 'hi', timeoutMs: 50 }), 'TIMEOUT');
  assert.equal(err.status, 504);
  assert.equal(f.calls.length, 1);
  assert.ok(Date.now() - t0 < 2000);
});

test('chat: 调用方取消 -> ABORTED，并中止上游', async () => {
  let upstreamSignal;
  const f = mockFetch((url, init) => {
    upstreamSignal = init.signal;
    return new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  });
  const ac = new AbortController();
  const p = client(f).chat({ prompt: 'hi', signal: ac.signal });
  setTimeout(() => ac.abort(), 20);
  await rejectsCode(p, 'ABORTED');
  assert.equal(upstreamSignal.aborted, true);
});

test('chat: 网络错误 -> 重试一次后 NETWORK(502)', async () => {
  const f = mockFetch(() => Promise.reject(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })));
  const err = await rejectsCode(client(f).chat({ prompt: 'hi' }), 'NETWORK');
  assert.equal(err.status, 502);
  assert.equal(f.calls.length, 2);
  assert.match(err.detail, /ECONNREFUSED/);
});

test('chat: 200 但没有内容 -> BAD_OUTPUT', async () => {
  await rejectsCode(client(mockFetch(json(200, { choices: [] }))).chat({ prompt: 'hi' }), 'BAD_OUTPUT');
  await rejectsCode(client(mockFetch(new Response('<html>oops</html>', { status: 200 }))).chat({ prompt: 'hi' }), 'BAD_OUTPUT');
});

test('错误信息中的密钥会被脱敏', async () => {
  const f = mockFetch(json(401, { error: { message: `Incorrect API key provided: ${KEY}. Authorization: Bearer ${KEY}` } }));
  const err = await rejectsCode(client(f).chat({ prompt: 'hi' }), 'AUTH');
  const dump = JSON.stringify(err.toJSON()) + err.message + String(err.detail);
  assert.ok(!dump.includes(KEY), dump);
  assert.match(err.detail, /\[REDACTED\]/);
});

/* ---------- 并发限制 ---------- */

test('limiter: max 1 / queue 1 时第三个并发请求立即 LOCAL_BUSY', async () => {
  const lim = createLimiter({ max: 1, maxQueue: 1 });
  let release;
  const gate = new Promise((r) => (release = r));
  const order = [];
  const a = lim.run(async () => {
    order.push('a');
    await gate;
    return 'a';
  });
  const b = lim.run(async () => {
    order.push('b');
    return 'b';
  });
  const err = await lim.run(async () => 'c').catch((e) => e);
  assert.equal(err.code, 'LOCAL_BUSY');
  assert.equal(err.status, 429);
  assert.deepEqual(lim.stats(), { active: 1, queued: 1, max: 1, maxQueue: 1 });
  release();
  assert.deepEqual(await Promise.all([a, b]), ['a', 'b']);
  assert.deepEqual(order, ['a', 'b']);
  assert.deepEqual(lim.stats(), { active: 0, queued: 0, max: 1, maxQueue: 1 });
});

test('limiter: 任务抛错也会归还名额', async () => {
  const lim = createLimiter({ max: 1, maxQueue: 0 });
  await assert.rejects(lim.run(async () => Promise.reject(new Error('x'))));
  assert.equal(await lim.run(async () => 'ok'), 'ok');
});

test('client: 共享并发限制（max 1 / queue 1）', async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const f = mockFetch(async () => {
    await gate;
    return ok('x');
  });
  const c = createClient({ config: getProviderConfig({ ...ENV, SAIG_MAX_CONCURRENCY: '1', SAIG_MAX_QUEUE: '1' }), fetch: f, retryDelayMs: 0 });
  const p1 = c.chat({ prompt: '1' });
  const p2 = c.chat({ prompt: '2' });
  await rejectsCode(c.chat({ prompt: '3' }), 'LOCAL_BUSY');
  release();
  await Promise.all([p1, p2]);
  assert.equal(f.calls.length, 2);
});

/* ---------- 结构化输出 ---------- */

test('extractJSON: 围栏 / 前后缀文字 / think 块', () => {
  assert.deepEqual(extractJSON('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJSON('好的，结果如下：{"a":{"b":2}} 以上。'), { a: { b: 2 } });
  assert.deepEqual(extractJSON('<think>{"x":0}</think>{"a":3}'), { a: 3 });
  assert.equal(extractJSON('没有 JSON'), undefined);
});

test('chatJSON: 默认请求 json_object，并解析围栏 JSON', async () => {
  const f = mockFetch(ok('```json\n{"title":"带饭"}\n```'));
  const out = await client(f).chatJSON({ prompt: '输出 JSON' });
  assert.deepEqual(out.data, { title: '带饭' });
  assert.equal(out.jsonMode, true);
  assert.deepEqual(f.calls[0].body.response_format, { type: 'json_object' });
});

test('chatJSON: 上游 400 不支持 response_format -> 去掉后重试一次', async () => {
  const f = mockFetch(json(400, { error: { message: "Unsupported parameter: 'response_format'" } }), ok('结果：{"ok":true}'));
  const c = client(f);
  const out = await c.chatJSON({ prompt: '输出 JSON' });
  assert.deepEqual(out.data, { ok: true });
  assert.equal(out.jsonMode, false);
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls[0].body.response_format);
  assert.equal(f.calls[1].body.response_format, undefined);
  // 记住该模型不支持，后续不再带 response_format
  await c.chatJSON({ prompt: '再来' });
  assert.equal(f.calls[2].body.response_format, undefined);
});

test('chatJSON: 其他 400 不重试；无法解析 -> BAD_OUTPUT；validate 抛错 -> BAD_OUTPUT', async () => {
  const f = mockFetch(json(400, { error: { message: 'messages too long' } }));
  await rejectsCode(client(f).chatJSON({ prompt: 'x' }), 'BAD_REQUEST');
  assert.equal(f.calls.length, 1);
  await rejectsCode(client(mockFetch(ok('不是 JSON'))).chatJSON({ prompt: 'x' }), 'BAD_OUTPUT');
  const bad = client(mockFetch(ok('{"a":1}'))).chatJSON({
    prompt: 'x',
    validate: () => {
      throw new Error('缺字段');
    }
  });
  await rejectsCode(bad, 'BAD_OUTPUT');
});

/* ---------- 流式 ---------- */

function sseResponse(chunks, headers = {}) {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    start(ctrl) {
      for (const c of chunks) ctrl.enqueue(enc.encode(c));
      ctrl.close();
    }
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream', ...headers } });
}

test('chatStream: 解析 SSE（跨块拆分、注释行、[DONE]）并拼接 delta', async () => {
  const ev = (o) => `data: ${JSON.stringify(o)}\n\n`;
  const full =
    ': keep-alive\n\n' +
    ev({ id: 'c1', model: 'qwen4-max', choices: [{ delta: { role: 'assistant', content: '' } }] }) +
    ev({ id: 'c1', choices: [{ delta: { content: 'SAIG' } }] }) +
    ev({ id: 'c1', choices: [{ delta: { content: ' OK' }, finish_reason: 'stop' }] }) +
    ev({ id: 'c1', choices: [], usage: { total_tokens: 9 } }) +
    'data: [DONE]\n\n';
  const parts = [full.slice(0, 37), full.slice(37, 90), full.slice(90)];
  const f = mockFetch(() => sseResponse(parts, { 'x-request-id': 'rq-stream' }));
  const deltas = [];
  const out = await client(f).chatStream({ prompt: 'hi', onDelta: (d) => deltas.push(d) });
  assert.deepEqual(deltas, ['SAIG', ' OK']);
  assert.equal(out.content, 'SAIG OK');
  assert.equal(out.model, 'qwen4-max');
  assert.equal(out.finishReason, 'stop');
  assert.equal(out.requestId, 'rq-stream');
  assert.deepEqual(out.usage, { total_tokens: 9 });
  assert.equal(f.calls[0].body.stream, true);
});

test('chatStream: 上游返回非 SSE 的 JSON 时作为单个 delta', async () => {
  const deltas = [];
  const out = await client(mockFetch(ok('整段返回'))).chatStream({ prompt: 'hi', onDelta: (d) => deltas.push(d) });
  assert.deepEqual(deltas, ['整段返回']);
  assert.equal(out.streamed, false);
});

test('chatStream: 流中的 error 帧 -> UPSTREAM；首字节前 401 不重试', async () => {
  const f = mockFetch(() => sseResponse([`data: ${JSON.stringify({ choices: [{ delta: { content: '半' } }] })}\n\n`, `data: ${JSON.stringify({ error: { message: 'internal' } })}\n\n`]));
  await rejectsCode(client(f).chatStream({ prompt: 'hi' }), 'UPSTREAM');
  assert.equal(f.calls.length, 1);
  const g = mockFetch(json(401, {}));
  await rejectsCode(client(g).chatStream({ prompt: 'hi' }), 'AUTH');
  assert.equal(g.calls.length, 1);
});

test('chat: max_tokens 不低于下限；finish_reason=length 且正文为空 -> 明确的截断提示，不重试', async () => {
  const f = mockFetch(json(200, { id: 'c1', model: 'qwen4-max', choices: [{ message: { role: 'assistant' }, finish_reason: 'length' }] }));
  const err = await rejectsCode(client(f).chat({ prompt: 'hi', maxTokens: 200 }), 'BAD_OUTPUT');
  assert.match(err.message, /截断/);
  assert.equal(f.calls.length, 1);
  assert.equal(JSON.parse(f.calls[0].init.body).max_tokens, 2048);
  const g = mockFetch(json(200, { id: 'c2', model: 'qwen4-max', choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] }));
  await client(g).chat({ prompt: 'hi', maxTokens: 3000 });
  assert.equal(JSON.parse(g.calls[0].init.body).max_tokens, 3000);
});
