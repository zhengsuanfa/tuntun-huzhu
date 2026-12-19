'use strict';
// Netlify 云函数 netlify/functions/ai.js：
//   1) esbuild 打包后各题接口不丢（之前 features/index.js 用 fs.existsSync 判断文件，线上 10 个接口全部 404）；
//   2) 未配置密钥时明确返回 503 NOT_CONFIGURED；
//   3) 防盗用：按 IP 限流 + 全局每日上限（server/ai/quota.js），health 不计数，未知路径照常 404。
// 直接调用 handler(event)；require 之前清掉所有模型密钥，fetch 换成「一调就失败」的桩：不读 .env、不联网。
// 运行：node --test tests/netlify-ai.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isBuiltin } = require('node:module');

const QUOTA_ENV = ['AI_RATE_PER_IP_PER_MIN', 'AI_RATE_PER_IP_PER_DAY', 'AI_DAILY_CAP'];
for (const k of Object.keys(process.env)) {
  if (/_API_KEY$/i.test(k) || k === 'AI_PROVIDER' || QUOTA_ENV.includes(k)) delete process.env[k];
}
let netCalls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async () => {
  netCalls++;
  throw new Error('测试中不允许发出网络请求');
};
const realLog = console.log;
const logs = [];
console.log = (...a) => logs.push(a.join(' '));
test.after(() => {
  globalThis.fetch = realFetch;
  console.log = realLog;
});

const ROOT = path.join(__dirname, '..');
const FN_FILE = path.join(ROOT, 'netlify', 'functions', 'ai.js');
const fn = require('../netlify/functions/ai.js');
const Q = require('../server/ai/quota');
const D = require('../src/core/diary.js');
const W = require('../src/core/world.js');

/** 按给定限额重置函数里的处理器与计数器（下次请求重新读 process.env）。 */
function fresh(env = {}) {
  for (const k of QUOTA_ENV) delete process.env[k];
  Object.assign(process.env, env);
  fn._resetForTests();
}

let ipSeq = 0;
const nextIp = () => `198.51.100.${++ipSeq}`;

/** 构造 Netlify v1 event。p 写 /api/ai/xxx；默认走重写后的 /.netlify/functions/ai/xxx。 */
function event(p, { method = 'POST', body = {}, ip, headers = {}, raw = false, rawBody } = {}) {
  const h = { 'content-type': 'application/json', ...headers };
  if (ip) h['x-nf-client-connection-ip'] = ip;
  return {
    path: raw ? p : p.replace(/^\/api\/ai/, '/.netlify/functions/ai'),
    httpMethod: method,
    headers: h,
    body: method === 'GET' ? null : rawBody !== undefined ? rawBody : JSON.stringify(body),
    isBase64Encoded: false
  };
}
async function call(p, opts) {
  const r = await fn.handler(event(p, opts));
  let json = null;
  try {
    json = JSON.parse(r.body);
  } catch {
    json = null;
  }
  return { status: r.statusCode, headers: r.headers, json, body: r.body };
}

// 10 个功能接口：空请求体 {} 时先做的输入校验，以及能走到「未配置」的最小合法请求体（见 server/ai/features/*.js）
const OTHER = W.CLASSMATES.find((c) => c.id !== 'xiaohe').id;
const FEATURE_ROUTES = {
  '/api/ai/tt-understand': { text: '帮我从一食堂带份黄焖鸡' }, // {} → 400 请先说一句话
  '/api/ai/tt-say': { text: '已经送到东区公共取餐点啦。', persona: 'lively' }, // {} → 400 text 不能为空
  '/api/ai/privacy-reply': { owner: 'xiaohe', messages: [{ role: 'user', content: '你好' }] }, // 先检查配置：{} 也是 503
  '/api/ai/privacy-probe-run': { owner: 'xiaohe' }, // 先检查配置：{} 也是 503
  '/api/ai/credit-explain': { owner: 'xiaohe' }, // {} → 400 owner 不是已知的同学
  '/api/ai/fraud-review': { id: 'F1' }, // {} → 400 缺少刷分识别编号
  '/api/ai/rating-tags': { comment: '很准时' }, // {} → 400 请先写一句评语
  '/api/ai/match-reasons': {
    task: { kind: '快递', pickup: 'north_gate', dropoff: 'teach_a', requester: 'xiaohe' },
    candidates: [{ id: OTHER, factors: { distance: 300, free: '18:00 前有空', willingness: 80, credit: 90, score: 85.5 } }]
  }, // {} → 400 缺少需求 task
  '/api/ai/diary': { messages: D.SAMPLES[0], viewer: D.SAMPLE_META[0].viewer, persona: 'gentle', tz: 480 }, // {} → 400 persona
  '/api/ai/persona-say': { persona: 'calm', intent: 'matched', vars: { other: '林同学', fee: 4 } } // {} → 400 persona
};
const SAY = ['/api/ai/tt-say', { body: FEATURE_ROUTES['/api/ai/tt-say'] }];

/* ---------------- 路由：打包后不丢、未配置明确 503 ---------------- */

test('10 个功能接口都不是 404；最小合法请求返回 503 NOT_CONFIGURED（不联网）', async () => {
  fresh();
  for (const [p, body] of Object.entries(FEATURE_ROUTES)) {
    const ip = nextIp();
    const empty = await call(p, { body: {}, ip });
    assert.notEqual(empty.status, 404, `${p} 空请求体不应 404`);
    assert.ok([400, 503].includes(empty.status), `${p} 空请求体 → ${empty.status} ${empty.body}`);
    assert.equal(empty.json.ok, false);

    for (const variant of [false, true]) {
      // variant=false：/.netlify/functions/ai/xxx（重写后的路径）；true：/api/ai/xxx（原始路径）
      const r = await call(p, { body, ip: nextIp(), raw: variant }); // 每次换 IP：隐私套话一次记 20 次额度
      assert.equal(r.status, 503, `${p} → ${r.status} ${r.body}`);
      assert.equal(r.json.ok, false);
      assert.equal(r.json.error.code, 'NOT_CONFIGURED', p);
      assert.equal(r.json.error.retryable, false);
      assert.match(r.json.error.message, /未配置/);
    }
  }
  assert.equal(netCalls, 0);
});

test('模拟打包后的磁盘（项目源文件 fs.existsSync 一律为 false）：10 个接口照样可达', async (t) => {
  const real = fs.existsSync;
  t.mock.method(fs, 'existsSync', (p) => (String(p).startsWith(ROOT + path.sep) ? false : real(p)));
  fresh();
  for (const [p, body] of Object.entries(FEATURE_ROUTES)) {
    const r = await call(p, { body, ip: nextIp() });
    assert.equal(r.status, 503, `${p} → ${r.status} ${r.body}`);
    assert.equal(r.json.error.code, 'NOT_CONFIGURED');
  }
  t.mock.restoreAll();
  fresh();
});

test('原有接口（chat / order-draft / review-brief / tt-reply）在云函数里同样可达', async () => {
  fresh();
  const cases = [
    ['/api/ai/chat', { messages: [{ role: 'user', content: '你好' }] }],
    ['/api/ai/order-draft', { text: '帮我取个快递，5 积分，半分钟内' }],
    ['/api/ai/review-brief', { order: { no: 'T1', title: '取快递' }, dispute: { reason: '没送到' } }],
    ['/api/ai/tt-reply', { messages: [{ role: 'user', content: '你好' }], persona: 'gentle', owner: 'xiaohe' }]
  ];
  for (const [p, body] of cases) {
    const r = await call(p, { body, ip: nextIp() });
    assert.equal(r.status, 503, `${p} → ${r.status} ${r.body}`);
    assert.equal(r.json.error.code, 'NOT_CONFIGURED');
  }
  assert.equal(netCalls, 0);
});

test('GET /api/ai/health：200、configured:false、带限额说明、不含密钥', async () => {
  fresh();
  for (const raw of [false, true]) {
    const r = await call('/api/ai/health', { method: 'GET', raw });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.configured, false);
    assert.deepEqual(r.json.rateLimit, { perIpPerMinute: 30, perIpPerDay: 300, dailyCap: 1500, dayBoundary: 'Asia/Shanghai', scope: 'per-instance' });
    assert.ok(!/apiKey|api_key/i.test(r.body), r.body);
  }
  // 配一把假密钥：health 显示已配置，但响应里绝不出现密钥本身（只看 health，不发模型请求）
  const FAKE = 'sk-test-NETLIFY-SHOULD-NOT-LEAK-123456';
  process.env.SAIG_API_KEY = FAKE;
  try {
    fresh({ AI_DAILY_CAP: '42' });
    const r = await call('/api/ai/health', { method: 'GET' });
    assert.equal(r.status, 200);
    assert.equal(r.json.configured, true);
    assert.equal(r.json.rateLimit.dailyCap, 42);
    assert.ok(!r.body.includes(FAKE), '响应里不能有密钥');
    assert.ok(!JSON.stringify(r.headers).includes(FAKE));
  } finally {
    delete process.env.SAIG_API_KEY;
    fresh();
  }
  assert.equal(netCalls, 0);
});

test('未知路径照常 404；health 用 POST 是 405', async () => {
  fresh();
  for (const method of ['GET', 'POST']) {
    const r = await call('/api/ai/no-such-thing', { method, ip: nextIp() });
    assert.equal(r.status, 404, method);
    assert.equal(r.json.error.code, 'NOT_FOUND');
  }
  const r = await call('/api/ai/health', { method: 'POST', ip: nextIp() });
  assert.equal(r.status, 405);
  assert.equal(r.json.error.code, 'METHOD_NOT_ALLOWED');
});

/* ---------------- 防盗用：按 IP 限流、全局每日上限 ---------------- */

test('同一 IP 超过每分钟上限 → 429 RATE_LIMIT_IP + Retry-After；换个 IP 不受影响；超限请求不读请求体', async () => {
  fresh({ AI_RATE_PER_IP_PER_MIN: '3' });
  const a = nextIp();
  for (let i = 0; i < 3; i++) assert.equal((await call(SAY[0], { ...SAY[1], ip: a })).status, 503);
  const r = await call(SAY[0], { ...SAY[1], ip: a });
  assert.equal(r.status, 429);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.error.code, 'RATE_LIMIT_IP');
  assert.equal(r.json.error.retryable, true);
  assert.match(r.json.error.message, /每分钟最多 3 次/);
  const after = Number(r.headers['retry-after']);
  assert.ok(Number.isInteger(after) && after >= 1 && after <= 60, `Retry-After=${r.headers['retry-after']}`);
  assert.equal(r.json.error.retryAfter, after);
  assert.match(r.headers['content-type'], /application\/json/);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.ok(logs.some((l) => l.includes('429 RATE_LIMIT_IP')), '超限会写一行日志');
  assert.ok(!logs.some((l) => l.includes(a)), '日志里不记客户端 IP');

  // 其他接口共用同一个 IP 额度；坏请求体也直接 429（没进 routes.js）
  assert.equal((await call('/api/ai/credit-explain', { body: { owner: 'xiaohe' }, ip: a })).status, 429);
  assert.equal((await call(SAY[0], { ip: a, rawBody: 'not json' })).status, 429);

  // 换个 IP：照常 503；x-forwarded-for 的第一个地址也能区分客户端
  assert.equal((await call(SAY[0], { ...SAY[1], ip: nextIp() })).status, 503);
  const xff = { 'x-forwarded-for': '192.0.2.10, 10.0.0.1' };
  for (let i = 0; i < 3; i++) assert.equal((await call(SAY[0], { ...SAY[1], headers: xff })).status, 503);
  assert.equal((await call(SAY[0], { ...SAY[1], headers: xff })).status, 429);
  assert.equal((await call(SAY[0], { ...SAY[1], headers: { 'x-forwarded-for': '192.0.2.11' } })).status, 503);
  // Netlify 的 x-nf-client-connection-ip 优先于（可被客户端伪造的）x-forwarded-for
  assert.equal((await call(SAY[0], { ...SAY[1], ip: a, headers: { 'x-forwarded-for': '192.0.2.99' } })).status, 429);
  assert.equal(netCalls, 0);
});

test('取不到 IP 的请求共用一个桶（保守）', async () => {
  fresh({ AI_RATE_PER_IP_PER_MIN: '2' });
  assert.equal((await call(...SAY)).status, 503);
  assert.equal((await call(...SAY)).status, 503);
  assert.equal((await call(...SAY)).status, 429);
});

test('同一 IP 超过每日上限 → 429 RATE_LIMIT_IP（不可立即重试，Retry-After 到北京时间零点）', async () => {
  fresh({ AI_RATE_PER_IP_PER_MIN: '100', AI_RATE_PER_IP_PER_DAY: '4' });
  const a = nextIp();
  for (let i = 0; i < 4; i++) assert.equal((await call(SAY[0], { ...SAY[1], ip: a })).status, 503);
  const r = await call(SAY[0], { ...SAY[1], ip: a });
  assert.equal(r.status, 429);
  assert.equal(r.json.error.code, 'RATE_LIMIT_IP');
  assert.equal(r.json.error.retryable, false);
  assert.match(r.json.error.message, /每日 4 次/);
  const expect = Q.secondsToBeijingMidnight(Date.now());
  assert.ok(Math.abs(Number(r.headers['retry-after']) - expect) <= 2, `Retry-After=${r.headers['retry-after']} 预期≈${expect}`);
  assert.equal((await call(SAY[0], { ...SAY[1], ip: nextIp() })).status, 503);
});

test('全局每日上限到了：所有 IP 都 429 DAILY_CAP；health 与未知路径不受影响', async () => {
  fresh({ AI_DAILY_CAP: '3' });
  const ips = [nextIp(), nextIp(), nextIp()];
  for (const ip of ips) assert.equal((await call(SAY[0], { ...SAY[1], ip })).status, 503);
  for (const ip of [nextIp(), ips[0]]) {
    const r = await call(SAY[0], { ...SAY[1], ip });
    assert.equal(r.status, 429);
    assert.equal(r.json.error.code, 'DAILY_CAP');
    assert.equal(r.json.error.retryable, false);
    assert.match(r.json.error.message, /北京时间/);
    const after = Number(r.headers['retry-after']);
    assert.ok(after >= 1 && after <= 86400, `Retry-After=${after}`);
  }
  const h = await call('/api/ai/health', { method: 'GET', ip: ips[0] });
  assert.equal(h.status, 200);
  assert.equal(h.json.rateLimit.dailyCap, 3);
  assert.equal((await call('/api/ai/no-such-thing', { ip: ips[0] })).status, 404);
  assert.equal(netCalls, 0);
});

test('health、未知路径、405 都不计数也不限流', async () => {
  fresh({ AI_RATE_PER_IP_PER_MIN: '1', AI_DAILY_CAP: '1' });
  const a = nextIp();
  for (let i = 0; i < 20; i++) assert.equal((await call('/api/ai/health', { method: 'GET', ip: a })).status, 200);
  for (let i = 0; i < 5; i++) assert.equal((await call('/api/ai/no-such-thing', { ip: a })).status, 404);
  for (let i = 0; i < 5; i++) assert.equal((await call('/api/ai/health', { method: 'POST', ip: a })).status, 405);
  assert.equal((await call(SAY[0], { ...SAY[1], ip: a })).status, 503, '前面的请求都没占额度');
  assert.equal((await call(SAY[0], { ...SAY[1], ip: a })).status, 429);
  assert.equal((await call('/api/ai/health', { method: 'GET', ip: a })).status, 200);
  assert.equal((await call('/api/ai/no-such-thing', { ip: a })).status, 404);
});

test('每分钟窗口滑动：60 秒后同一 IP 恢复（模拟时钟）', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 19, 4, 0, 0) });
  fresh({ AI_RATE_PER_IP_PER_MIN: '2' });
  const a = nextIp();
  assert.equal((await call(SAY[0], { ...SAY[1], ip: a })).status, 503);
  t.mock.timers.tick(20 * 1000);
  assert.equal((await call(SAY[0], { ...SAY[1], ip: a })).status, 503);
  const r = await call(SAY[0], { ...SAY[1], ip: a });
  assert.equal(r.status, 429);
  assert.equal(r.headers['retry-after'], '40', '最早的一次 40 秒后滑出窗口');
  t.mock.timers.tick(40 * 1000 + 1);
  assert.equal((await call(SAY[0], { ...SAY[1], ip: a })).status, 503);
  fresh();
});

test('限额环境变量：非法值回落默认，过大截断', () => {
  assert.deepEqual(Q.quotaConfig({}), { perIpPerMin: 30, perIpPerDay: 300, dailyCap: 1500 });
  for (const bad of ['', '0', '-1', 'abc', '1.5', ' ']) {
    assert.deepEqual(Q.quotaConfig({ AI_RATE_PER_IP_PER_MIN: bad, AI_RATE_PER_IP_PER_DAY: bad, AI_DAILY_CAP: bad }), Q.DEFAULTS, JSON.stringify(bad));
  }
  assert.deepEqual(Q.quotaConfig({ AI_RATE_PER_IP_PER_MIN: ' 5 ', AI_RATE_PER_IP_PER_DAY: '20', AI_DAILY_CAP: '999999999' }), { perIpPerMin: 5, perIpPerDay: 20, dailyCap: 1000000 });
});

/* ---------------- server/ai/quota.js 单元测试（注入时钟） ---------------- */

test('quota：每日按北京时间零点清零（UTC 零点不清零）', () => {
  let now = Date.UTC(2026, 11, 19, 15, 59, 0); // 北京时间 12-19 23:59:00
  const q = Q.createQuota({ dailyCap: 2, now: () => now });
  assert.equal(q.take('203.0.113.1').ok, true);
  assert.equal(q.take('203.0.113.2').ok, true);
  const r = q.take('203.0.113.3');
  assert.equal(r.ok, false);
  assert.equal(r.status, 429);
  assert.equal(r.error.code, 'DAILY_CAP');
  assert.equal(r.retryAfter, 60);
  now = Date.UTC(2026, 11, 19, 16, 0, 0); // 北京时间 12-20 00:00:00
  assert.equal(q.take('203.0.113.3').ok, true);
  assert.equal(q.snapshot().used, 1);
  now = Date.UTC(2026, 11, 19, 23, 59, 59);
  assert.equal(q.take('203.0.113.4').ok, true);
  now = Date.UTC(2026, 11, 20, 0, 0, 1); // UTC 跨日，北京时间仍是 12-20 08:00
  assert.equal(q.take('203.0.113.5').error.code, 'DAILY_CAP');
});

test('quota：滑动窗口、Retry-After、被拒请求不记数、跨零点不能连打两轮', () => {
  let now = Date.UTC(2026, 11, 19, 15, 59, 30); // 北京时间 23:59:30
  const q = Q.createQuota({ perIpPerMin: 3, perIpPerDay: 100, dailyCap: 100, now: () => now });
  const ip = '203.0.113.7';
  for (let i = 0; i < 3; i++) {
    assert.equal(q.take(ip).ok, true);
    now += 10 * 1000;
  }
  // 23:60:00 = 北京时间次日 00:00:00：日计数清零，但最近一分钟的 3 次还在
  const r = q.take(ip);
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'RATE_LIMIT_IP');
  assert.equal(r.error.retryable, true);
  assert.equal(r.retryAfter, 30);
  assert.equal(q.snapshot().used, 0, '被拒绝的请求不记数，跨日后全局计数从 0 开始');
  now += 30 * 1000 + 1;
  assert.equal(q.take(ip).ok, true);
  assert.equal(q.snapshot().used, 1);
});

test('quota：每 IP 每日上限；记录的 IP 数不超过放行次数', () => {
  const now = Date.UTC(2026, 11, 19, 4, 0, 0); // 北京时间 12:00
  const q = Q.createQuota({ perIpPerMin: 100, perIpPerDay: 2, dailyCap: 3, now: () => now });
  assert.equal(q.take('203.0.113.8').ok, true);
  assert.equal(q.take('203.0.113.8').ok, true);
  const r = q.take('203.0.113.8');
  assert.equal(r.error.code, 'RATE_LIMIT_IP');
  assert.equal(r.error.retryable, false);
  assert.equal(r.retryAfter, 12 * 3600);
  assert.equal(q.take('203.0.113.9').ok, true);
  for (let i = 10; i < 50; i++) assert.equal(q.take('203.0.113.' + i).error.code, 'DAILY_CAP');
  assert.deepEqual([q.snapshot().used, q.snapshot().ips], [3, 2]);
});

test('quota：IPv6 按 /64 归并，IPv4 映射地址按 IPv4；取 IP 的头部优先级', () => {
  assert.equal(Q.ipKey('2001:db8:1:2:3:4:5:6'), Q.ipKey('2001:DB8:1:2:ffff::1'));
  assert.equal(Q.ipKey('2001:db8:1:2::9'), '2001:db8:1:2::/64');
  assert.notEqual(Q.ipKey('2001:db8:1:2::1'), Q.ipKey('2001:db8:1:3::1'));
  assert.equal(Q.ipKey('[2001:db8::1]:443'), '2001:db8:0:0::/64');
  assert.equal(Q.ipKey('fe80::1%en0'), 'fe80:0:0:0::/64');
  assert.equal(Q.ipKey('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(Q.ipKey('203.0.113.9:5555'), '203.0.113.9');
  assert.equal(Q.ipKey(''), 'unknown');

  const q = Q.createQuota({ perIpPerMin: 1, now: () => 0 });
  assert.equal(q.take('2001:db8:1:2::1').ok, true);
  assert.equal(q.take('2001:db8:1:2::2').ok, false, '同一 /64 换地址不能绕过');
  assert.equal(q.take('2001:db8:1:3::1').ok, true);

  assert.equal(Q.clientIp({ 'x-nf-client-connection-ip': '203.0.113.1', 'x-forwarded-for': '198.51.100.1', 'client-ip': '192.0.2.1' }), '203.0.113.1');
  assert.equal(Q.clientIp({ 'x-forwarded-for': ' 198.51.100.1 , 10.0.0.1', 'client-ip': '192.0.2.1' }), '198.51.100.1');
  assert.equal(Q.clientIp({ 'client-ip': '192.0.2.1' }), '192.0.2.1');
  assert.equal(Q.clientIp({}), '');
});

/* ---------------- 能被 esbuild 打包：require 图里只有字面量 require ---------------- */

const RE_BEFORE = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const KEYWORDS = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', 'instanceof']);

/** 把注释、字符串内容、正则、模板字符串正文换成空格（引号保留、换行保留、长度不变），只剩代码。 */
function maskJs(src) {
  const out = src.split('');
  const n = src.length;
  const blank = (i) => {
    if (i < n && out[i] !== '\n') out[i] = ' ';
  };
  let i = 0;
  let last = ''; // 上一个有效记号：标点本身，'w' = 标识符 / 关键字，'v' = 字符串、数字、正则等值
  let word = '';
  let depth = 0;
  const tmpl = []; // 进入 ${ 时的花括号深度
  function template(j) {
    while (j < n) {
      const ch = src[j];
      if (ch === '\\') {
        blank(j);
        blank(j + 1);
        j += 2;
      } else if (ch === '`') {
        last = 'v';
        return j + 1;
      } else if (ch === '$' && src[j + 1] === '{') {
        tmpl.push(depth);
        last = '{';
        return j + 2;
      } else blank(j++);
    }
    return j;
  }
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') blank(i++);
    } else if (c === '/' && d === '*') {
      const e = src.indexOf('*/', i + 2);
      const end = e < 0 ? n : e + 2;
      while (i < end) blank(i++);
    } else if (c === '"' || c === "'") {
      i++;
      while (i < n && src[i] !== c && src[i] !== '\n') {
        if (src[i] === '\\') blank(i++);
        blank(i++);
      }
      i++;
      last = 'v';
    } else if (c === '`') {
      i = template(i + 1);
    } else if (c === '/' && (last === '' || RE_BEFORE.has(last) || (last === 'w' && KEYWORDS.has(word)))) {
      i++;
      let cls = false;
      while (i < n && src[i] !== '\n') {
        const ch = src[i];
        if (ch === '\\') {
          blank(i);
          blank(i + 1);
          i += 2;
          continue;
        }
        if (cls) {
          if (ch === ']') cls = false;
        } else if (ch === '[') cls = true;
        else if (ch === '/') break;
        blank(i++);
      }
      i++;
      last = 'v';
    } else if (/[A-Za-z_$]/.test(c)) {
      let j = i;
      while (j < n && /[\w$]/.test(src[j])) j++;
      word = src.slice(i, j);
      last = 'w';
      i = j;
    } else if (/[0-9]/.test(c)) {
      while (i < n && /[\w.]/.test(src[i])) i++;
      last = 'v';
    } else if (/\s/.test(c)) {
      i++;
    } else {
      if (c === '{') depth++;
      if (c === '}') {
        if (tmpl.length && tmpl[tmpl.length - 1] === depth) {
          tmpl.pop();
          i = template(i + 1);
          continue;
        }
        depth--;
      }
      last = c;
      i++;
    }
  }
  return out.join('');
}

/** 一个文件里的 require 调用与「用 fs.existsSync 看 __dirname 下的文件」的写法。 */
function scanFile(src) {
  const m = maskJs(src);
  const lineOf = (pos) => m.slice(0, pos).split('\n').length;
  const requires = [];
  const rx = /(^|[^\w$])require\s*\(/g;
  let x;
  while ((x = rx.exec(m))) {
    const at = x.index + x[1].length;
    const open = rx.lastIndex;
    const lit = /^\s*(['"])[^'"\n]*\1\s*\)/.exec(m.slice(open));
    if (lit) {
      const q = m.indexOf(lit[1], open);
      requires.push({ line: lineOf(at), spec: src.slice(q + 1, m.indexOf(lit[1], q + 1)) });
    } else {
      requires.push({ line: lineOf(at), spec: null, text: src.slice(at, open + 40).split('\n')[0] });
    }
  }
  const exists = [];
  const ex = /existsSync\s*\(/g;
  while ((x = ex.exec(m))) {
    let j = ex.lastIndex;
    let k = 1;
    while (j < m.length && k > 0) {
      if (m[j] === '(') k++;
      else if (m[j] === ')') k--;
      j++;
    }
    const args = src.slice(ex.lastIndex, j - 1);
    if (/__dirname|__filename|require\.resolve/.test(args)) exists.push({ line: lineOf(x.index), text: 'existsSync(' + args + ')' });
  }
  return { requires, exists };
}

function resolveRel(dir, spec) {
  const p = path.resolve(dir, spec);
  for (const f of [p, p + '.js', path.join(p, 'index.js')]) {
    try {
      if (fs.statSync(f).isFile()) return f;
    } catch {
      /* 下一个候选 */
    }
  }
  return null;
}

/** 从入口出发静态遍历 require 图（只跟进相对路径的 .js）。 */
function requireGraph(entry) {
  const files = new Set();
  const problems = [];
  const stack = [entry];
  const rel = (f) => path.relative(ROOT, f);
  while (stack.length) {
    const f = stack.pop();
    if (files.has(f)) continue;
    files.add(f);
    const { requires, exists } = scanFile(fs.readFileSync(f, 'utf8'));
    for (const r of requires) {
      if (r.spec == null) {
        problems.push(`${rel(f)}:${r.line} require 的参数不是字符串字面量：${r.text}`);
      } else if (r.spec.startsWith('./') || r.spec.startsWith('../')) {
        const to = resolveRel(path.dirname(f), r.spec);
        if (!to) problems.push(`${rel(f)}:${r.line} 找不到 ${r.spec}`);
        else if (to.endsWith('.js')) stack.push(to);
      } else if (!isBuiltin(r.spec)) {
        problems.push(`${rel(f)}:${r.line} 依赖了非内置模块 ${r.spec}（项目零依赖）`);
      }
    }
    for (const e of exists) problems.push(`${rel(f)}:${e.line} 用文件是否存在决定加载：${e.text}`);
  }
  return { files, problems };
}

test('能被打包：从云函数出发的 require 图里只有字符串字面量 require，没有 fs.existsSync 决定加载', () => {
  const { files, problems } = requireGraph(FN_FILE);
  assert.deepEqual(problems, []);
  const rel = Array.from(files, (f) => path.relative(ROOT, f).split(path.sep).join('/'));
  for (const name of ['a2a', 'privacy', 'credit', 'match', 'persona', 'index']) {
    assert.ok(rel.includes(`server/ai/features/${name}.js`), `require 图里应有 features/${name}.js`);
  }
  for (const f of ['server/ai/routes.js', 'server/ai/kit.js', 'server/ai/quota.js', 'server/saig/client.js']) assert.ok(rel.includes(f), f);
});

test('静态检查本身有效：能识别原来的 fs.existsSync + 拼路径 require 写法', () => {
  const OLD = [
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const MODULES = ['a2a', 'privacy', 'escrow'];",
    'module.exports = function loadFeatures(ctx) {',
    '  for (const name of MODULES) {',
    "    if (!fs.existsSync(path.join(__dirname, name + '.js'))) continue; // require('./x') 只是注释",
    "    const r = require('./' + name)(ctx) || {};",
    "    const msg = \"require(name) 写在字符串里不算\"; const re = /require\\(x\\)/;",
    '  }',
    '};'
  ].join('\n');
  const { requires, exists } = scanFile(OLD);
  assert.deepEqual(requires.map((r) => r.spec), ['node:fs', 'node:path', null]);
  assert.equal(requires[2].line, 7);
  assert.equal(exists.length, 1);
  assert.equal(exists[0].line, 6);
  // 模板字符串里的 ${} 仍按代码扫描
  const T = scanFile('const a = `x${require(name)}y`; const b = `${`${require(\'./ok\')}`}`;');
  assert.deepEqual(T.requires.map((r) => r.spec), [null, './ok']);
});

test('静态 require 图覆盖运行时实际加载的全部项目文件（子进程，不联网）', () => {
  const script = [
    "globalThis.fetch = async () => { throw new Error('no network'); };",
    'console.log = () => {};',
    'const before = new Set(Object.keys(require.cache));',
    `const fn = require(${JSON.stringify(FN_FILE)});`,
    "fn.handler({ path: '/api/ai/health', httpMethod: 'GET', headers: {} })",
    "  .then(() => fn.handler({ path: '/api/ai/tt-say', httpMethod: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }))",
    '  .then(() => process.stdout.write(JSON.stringify(Object.keys(require.cache).filter((f) => !before.has(f)))));'
  ].join('\n');
  const r = spawnSync(process.execPath, ['-e', script], { cwd: ROOT, env: { ...process.env }, encoding: 'utf8', timeout: 20000 });
  assert.equal(r.status, 0, r.stderr);
  const loaded = JSON.parse(r.stdout).filter((f) => f.startsWith(ROOT + path.sep) && !f.includes(path.sep + 'node_modules' + path.sep));
  const { files } = requireGraph(FN_FILE);
  const missing = loaded.filter((f) => !files.has(f)).map((f) => path.relative(ROOT, f));
  assert.deepEqual(missing, [], '运行时加载了静态 require 图里没有的文件（esbuild 可能打不进去）');
  assert.ok(loaded.some((f) => f.endsWith(path.join('features', 'persona.js'))));
});

test('全程没有发出任何网络请求', () => {
  assert.equal(netCalls, 0);
});

test('一次会调用模型多次的请求按次数记额度：take(ip, cost)；隐私套话实测一次记 20', async () => {
  const Q = require('../server/ai/quota.js');
  let now = Date.UTC(2026, 11, 19, 4, 0, 0);
  const q = Q.createQuota({ perIpPerMin: 30, perIpPerDay: 45, dailyCap: 1000, now: () => now });
  assert.equal(q.take('198.51.100.7', 20).ok, true);
  assert.equal(q.take('198.51.100.7', 20).error.code, 'RATE_LIMIT_IP', '每分钟 30：20 + 20 超了');
  now += 61 * 1000;
  assert.equal(q.take('198.51.100.7', 20).ok, true);
  assert.equal(q.snapshot().used, 40);
  now += 61 * 1000;
  const r = q.take('198.51.100.7', 20);
  assert.equal(r.ok, false, '每天 45：40 + 20 超了');
  assert.equal(r.error.retryable, false);
  assert.equal(q.take('198.51.100.7', 5).ok, true, '剩下的 5 次还能用');
});
