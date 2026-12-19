// 线上静态版（Netlify）端到端：没有常驻服务端，只有静态文件 + /api/ai/* 云函数（netlify/functions/ai.js）。
// 本脚本在本机模拟这套部署：静态文件原样发出，/api/a2a/* 一律 404（和线上一样），/api/ai/* 交给云函数的 handler。
//   node scripts/e2e-static.mjs              云函数没配置密钥：豚豚的话全部用模板并标「模板」，对话顶部统计 SAIG 0 句
//   node scripts/e2e-static.mjs --mock-llm   云函数接本地模拟模型：豚豚的话发出前由页面调 /api/ai/tt-say 生成（标「模拟模型」）
//   node scripts/e2e-static.mjs --real       云函数接真实 SAIG（读环境变量或 .env 里的 SAIG_*，不打印密钥）
// 不部署、不访问 Netlify。
import { chromium } from 'playwright-core';
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOCK = process.argv.includes('--mock-llm');
const REAL = !MOCK && process.argv.includes('--real');
const AI = MOCK || REAL;
const SLOW = REAL ? 180000 : 30000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const keep = process.env.E2E_SAIG_BASE_URL;
for (const k of Object.keys(process.env)) if (/^(SAIG|OPENAI|AI)_/.test(k)) delete process.env[k];
if (keep) process.env.E2E_SAIG_BASE_URL = keep;
let mock = null;
if (MOCK) {
  const { startMockLLM } = await import('./mock-llm.mjs');
  mock = await startMockLLM({ port: 0 });
  Object.assign(process.env, { AI_PROVIDER: 'saig', SAIG_BASE_URL: mock.url, SAIG_MODEL: 'mock-qwen', SAIG_API_KEY: 'mock' });
  console.log(`[static] 云函数的模型请求发往本地模拟模型 ${mock.url}（不是真实 SAIG）`);
} else if (REAL) {
  const envFile = path.join(ROOT, '.env');
  const want = ['SAIG_API_KEY', 'SAIG_BASE_URL', 'SAIG_MODEL', 'SAIG_TIMEOUT_MS', 'SAIG_MAX_CONCURRENCY'];
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
      const m = /^\s*(?:export\s+)?(SAIG_[A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (m && want.includes(m[1]) && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
  if (process.env.E2E_SAIG_BASE_URL) process.env.SAIG_BASE_URL = process.env.E2E_SAIG_BASE_URL; // 例如本机计数代理
  if (!process.env.SAIG_API_KEY) { console.error('[static] --real 需要 SAIG_API_KEY（环境变量或 .env）'); process.exit(2); }
  process.env.AI_PROVIDER = 'saig';
  console.log('[static] 云函数的模型请求发往真实 SAIG（密钥不打印）');
}
const fn = require('../netlify/functions/ai.js');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const fnCalls = [];
const srv = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/ai/')) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const out = await fn.handler({ path: url.pathname, httpMethod: req.method, headers: { ...req.headers, 'x-nf-client-connection-ip': '198.51.100.20' }, body: Buffer.concat(chunks).toString('utf8'), isBase64Encoded: false, rawQuery: url.search.slice(1) });
    fnCalls.push({ path: url.pathname, status: out.statusCode });
    res.writeHead(out.statusCode, out.headers || {});
    return res.end(out.body);
  }
  if (url.pathname.startsWith('/api/')) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not Found'); } // 线上没有 /api/a2a、/api/auth
  const file = path.join(ROOT, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
const checks = [];
const ok = (cond, what) => { checks.push([!!cond, what]); console.log((cond ? '✓ ' : '✗ ') + what); };

try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${base}/index.html?as=xiaohe#/tt`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.TT && TT.hub && TT.hub.ready && TT.hub.mode === 'local' && TT.hub.localWhy === 'static', null, { timeout: 15000 });
  ok(true, '没有 /api/a2a 服务端：页面进入单机模式（线上静态版）');
  if (AI) await page.waitForFunction(() => TT.hub.aiDirect === true && TT.hub.voice.on, null, { timeout: 10000 });
  else await sleep(1500);
  const st0 = await page.evaluate(() => ({ direct: !!TT.hub.aiDirect, on: TT.hub.aiOn(), voice: TT.hub.voice.on }));
  ok(AI ? st0.direct && st0.on && st0.voice : !st0.on && !st0.voice, AI ? '探到云函数已配置模型：模型可用，豚豚的话由页面调 /api/ai/tt-say 生成' : '云函数没配置模型：不调用模型');

  // 发一单（测试夹具直接发布示例单；主人一句话变任务卡的模型链路在 scripts/e2e.mjs 里测）
  const tid = await page.evaluate(() => { const ex = TTParse.EXAMPLES[0], t = TTParse.parse(ex, Date.now()).task; t.text = ex; return TT.hub.publish(t).then((r) => r && r.tid); });
  ok(!!tid, '发布一张互助单');
  await page.evaluate((id) => { location.hash = '#/tt'; }, tid);
  // 等到豚豚来问主人「同意冻结吗」（中间的邀约、接单、协商都要先生成）或单子结束
  await page.waitForFunction((id) => { const t = TT.hub.thread(id); return t && (t.status === 'confirming' || ['expired', 'cancelled'].includes(t.status)) && !t.log.some((m) => m.pending); }, tid, { timeout: SLOW });
  await page.waitForFunction(() => document.querySelector('#view .aa-vstat'), null, { timeout: 5000 }).catch(() => {});
  await sleep(500);
  const r = await page.evaluate((id) => {
    const t = TT.hub.thread(id);
    const tt = t.log.filter((m) => /^tt:/.test(m.from) && !(m.type === 'owner.ask' && m.body.decision === 'publish'));
    return {
      status: t.status, saig: tt.filter((m) => m.ai).length, tpl: tt.filter((m) => !m.ai).length, why: [...new Set(tt.map((m) => m.tpl).filter(Boolean))],
      vline: (document.querySelector('#view .aa-vstat') || {}).innerText || '',
      tagModel: document.querySelectorAll('#view .aa-ai .ai-tag--saig, #view .aa-ai .ai-tag--mock').length,
      tagTpl: document.querySelectorAll('#view .aa-ai .ai-tag--rule').length,
      sim: Object.values(t.responses).filter((x) => x.sim).length, simTag: document.querySelectorAll('#view .ai-tag--sim').length,
      stats: TT.hub.voice.stats
    };
  }, tid);
  ok(r.status === 'confirming', `豚豚找到人、谈好条件，来问主人是否冻结（${r.status}）`);
  if (AI) {
    ok(r.saig >= 3 && r.tagModel >= 3, `豚豚的话发出前由页面调云函数 tt-say 生成：模型 ${r.saig} 句、模板 ${r.tpl} 句（${r.why.join('、') || '无失败'}）；本页调用 ${r.stats.calls} 次`);
    ok(/(SAIG |模拟模型)生成\s*\d+\s*句/.test(r.vline) && !/生成\s*0\s*句/.test(r.vline), `对话顶部统计：${r.vline.replace(/\s+/g, ' ')}`);
    ok(fnCalls.some((c) => c.path === '/api/ai/tt-say' && c.status === 200), `云函数收到 tt-say 请求（${fnCalls.filter((c) => c.path === '/api/ai/tt-say').length} 次）`);
    if (MOCK) ok(r.tagModel > 0 && await page.locator('#view .ai-tag--mock').count() > 0, '模拟模型生成的话标「模拟模型」，不冒充 SAIG');
  } else {
    ok(r.saig === 0 && r.tagTpl > 0 && /SAIG 生成\s*0\s*句/.test(r.vline), `没有模型：豚豚的话全部标「模板」（${r.why.join('、')}）；${r.vline.replace(/\s+/g, ' ')}`);
    ok(!fnCalls.some((c) => c.path === '/api/ai/tt-say'), '没有模型时不调用 tt-say');
  }
  ok(r.sim === 0 || r.simTag > 0, `模拟同学的决定标「模拟同学」（${r.sim} 位）`);
  await ctx.close();
} catch (e) {
  errors.push('脚本异常：' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e));
} finally {
  await browser.close();
  srv.close();
  if (mock) await mock.close();
}
if (errors.length) console.error('页面错误：\n' + errors.join('\n'));
const passed = checks.filter((c) => c[0]).length;
console.log(`\n静态版 E2E：${passed}/${checks.length} 项通过${errors.length ? `，页面错误 ${errors.length} 条` : ''}`);
process.exit(passed === checks.length && checks.length > 0 && !errors.length ? 0 : 1);
