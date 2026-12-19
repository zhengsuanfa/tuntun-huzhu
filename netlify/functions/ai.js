'use strict';
/*
 * Netlify 线上版的模型接口：把 /api/ai/* 交给和本地服务端同一套 server/ai/routes.js 处理。
 * 密钥只从 Netlify 站点环境变量读（SAIG_API_KEY 等），不进前端、不进仓库。
 * 线上版没有常驻服务端（无 SQLite、无 SSE 总线），页面走单机模式，只有模型调用经过这里。
 * 流式回复（/api/ai/chat stream）会整段缓冲后一次返回，前端照常按 SSE 文本解析。
 *
 * 防盗用（server/ai/quota.js）：curl 不带 Origin 也能调到这里，所以在进入 routes.js 之前按客户端 IP 限流、
 * 并设全局每日上限，超限直接 429（不读请求体、不调模型）。只对会调用模型的 POST 计数；
 * GET /api/ai/health 不计数、不限流；未知路径照常 404。限额用环境变量调：
 *   AI_RATE_PER_IP_PER_MIN（默认 30，60 秒滑动窗口）、AI_RATE_PER_IP_PER_DAY（默认 300）、AI_DAILY_CAP（默认 1500），
 *   「每日」按北京时间自然日计。一次请求按它会调用模型的次数记数（隐私套话实测 /api/ai/privacy-probe-run 一次跑 20 条，记 20）。
 *   默认值按「一张互助单从找人到互评，豚豚说的每句话都由页面调 /api/ai/tt-say 生成，约 15–20 次」估算。
 * 注意：计数器是模块级变量——每个函数实例各自计数、互不共享，实例回收后清零，
 * 真实全局上限 ≈ 实例数 × 上限（零依赖做不到跨实例精确计数）。
 */
const { Readable } = require('node:stream');
const { getProviderConfig } = require('../../server/saig/config');
const { createClient } = require('../../server/saig/client');
const { createApiHandler } = require('../../server/ai/routes');
const { createQuota, quotaConfig, publicQuota, clientIp } = require('../../server/ai/quota');

let handleApi = null;
let quota = null;
const postRoutes = new Map(); // 路径 -> 是否为（会调用模型的）POST 路由；只缓存已探明的结果
const ROUTE_CACHE_MAX = 256;

function init() {
  if (handleApi) return handleApi;
  const config = getProviderConfig(process.env);
  const client = createClient({ config, fetch: globalThis.fetch });
  handleApi = createApiHandler({ client, config, allowedOrigins: [], log: (line) => console.log(line) });
  quota = createQuota(quotaConfig(process.env));
  return handleApi;
}

/** 测试用：丢掉缓存的处理器与计数器，下次请求按当前 process.env 重新读配置和限额。 */
exports._resetForTests = () => {
  handleApi = null;
  quota = null;
  postRoutes.clear();
};

function lower(h) {
  const o = {};
  for (const k of Object.keys(h || {})) o[k.toLowerCase()] = h[k];
  return o;
}

/** 把一次请求交给 routes.js 的处理器（假的 req/res），返回 Netlify 响应对象。 */
function dispatch(h, { method, url, pathname, headers, buf }) {
  const req = Readable.from(buf.length ? [buf] : []);
  req.method = method;
  req.url = url;
  req.headers = headers;
  if (buf.length) req.headers['content-length'] = String(buf.length);

  return new Promise((resolve) => {
    const chunks = [];
    const out = {};
    let ended = false;
    const res = {
      statusCode: 200, headersSent: false, writableEnded: false, writableFinished: false, destroyed: false,
      setHeader(k, v) { out[String(k).toLowerCase()] = v; },
      getHeader(k) { return out[String(k).toLowerCase()]; },
      removeHeader(k) { delete out[String(k).toLowerCase()]; },
      writeHead(s, hd) { this.statusCode = s; if (hd) for (const k of Object.keys(hd)) out[k.toLowerCase()] = hd[k]; this.headersSent = true; return this; },
      write(c) { if (c != null) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); this.headersSent = true; return true; },
      end(c) {
        if (ended) return this;
        if (c != null) this.write(c);
        ended = true; this.writableEnded = true; this.writableFinished = true;
        delete out['content-length']; delete out.connection; delete out['x-accel-buffering'];
        resolve({ statusCode: this.statusCode || 200, headers: out, body: Buffer.concat(chunks).toString('utf8') });
        return this;
      },
      flushHeaders() {}, on() { return this; }, once() { return this; }, off() { return this; }, removeListener() { return this; }, emit() { return false; }
    };
    Promise.resolve(h(req, res, pathname))
      .then(() => { if (!ended) res.end(); })
      .catch((err) => {
        console.log('[ai] ' + (err && err.message));
        if (!ended) { res.statusCode = 500; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: '模型接口出错' } })); }
      });
  });
}

/**
 * 这个路径是不是 POST 路由（routes.js 里的 POST 路由都会调用模型）。
 * 用一次不带请求体、不带 Origin 的 OPTIONS 探路由表：未知路径 → 404；已知路径 → 405，Allow 头列出支持的方法。
 * 不读请求体、不调模型，也不用在这里再抄一份路由清单。
 */
async function isPostRoute(h, pathname) {
  if (postRoutes.has(pathname)) return postRoutes.get(pathname);
  const r = await dispatch(h, { method: 'OPTIONS', url: pathname, pathname, headers: {}, buf: Buffer.alloc(0) });
  const allow = String(r.headers.allow || '').split(',').map((s) => s.trim().toUpperCase());
  const yes = r.statusCode === 405 && allow.includes('POST');
  if ((r.statusCode === 404 || r.statusCode === 405) && postRoutes.size < ROUTE_CACHE_MAX) postRoutes.set(pathname, yes);
  return yes;
}

// 一次请求会调用模型多次的接口按实际次数记额度（隐私套话实测：20 条套话各调一次模型）
const COST = { '/api/ai/privacy-probe-run': 20 };

function tooMany(r) {
  return {
    statusCode: 429,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'retry-after': String(r.retryAfter) },
    body: JSON.stringify({ ok: false, error: r.error })
  };
}

// health 额外带上当前限额（不含密钥），方便前端展示
function withQuota(out) {
  try {
    const j = JSON.parse(out.body);
    if (!j || j.ok !== true) return out;
    return { ...out, body: JSON.stringify({ ...j, rateLimit: publicQuota(quota.config) }) };
  } catch {
    return out;
  }
}

exports.handler = async (event) => {
  const h = init();
  let p = String(event.path || '');
  p = p.replace(/^\/\.netlify\/functions\/ai/, '/api/ai');
  if (!p.startsWith('/api/ai')) p = '/api/ai' + (p.startsWith('/') ? p : '/' + p);
  const pathname = p.split('?')[0];
  const method = event.httpMethod || 'GET';
  const headers = lower(event.headers);

  // 会调用模型的 POST 先过限额；超限直接 429，不读请求体、不进 routes.js（方法名与 routes.js 一样按原样比较）
  if (method === 'POST' && (await isPostRoute(h, pathname))) {
    const r = quota.take(clientIp(headers), COST[pathname] || 1);
    if (!r.ok) {
      console.log(`[ai] 429 ${r.error.code} ${pathname}`);
      return tooMany(r);
    }
  }

  const buf = event.body ? Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8') : Buffer.alloc(0);
  const out = await dispatch(h, { method, url: p + (event.rawQuery ? '?' + event.rawQuery : ''), pathname, headers, buf });
  if (pathname === '/api/ai/health' && method === 'GET' && out.statusCode === 200) return withQuota(out);
  return out;
};
