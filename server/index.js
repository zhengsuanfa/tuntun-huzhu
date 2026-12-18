'use strict';
/*
 * 本地服务（零依赖）：静态托管豚豚小程序原型 + /api/a2a/* 豚豚总线（多部手机同一校园）+ /api/ai/* SAIG 模型接口。
 * 不启动本服务时页面自动进入单机模式（同一套 A2A 引擎在浏览器里跑），核心流程照常可用。
 * 用法：bash scripts/start.sh（推荐，自动从钥匙串加载密钥）或 node server/index.js
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, loadDotEnv, getProviderConfig, getServerConfig, publicInfo, isConfigured } = require('./saig/config');
const { createClient } = require('./saig/client');
const { createApiHandler } = require('./ai/routes');
const { createBus } = require('./a2a/bus');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2'
};
const NO_STORE = new Set(['.html', '.js', '.mjs', '.css']);
const DENY_TOP = new Set(['server', 'tests', 'node_modules', 'scripts', 'tmp', 'evidence']);
const DENY_FILES = new Set(['package.json', 'package-lock.json']);
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

function plain(res, status, text) {
  if (res.headersSent) return res.end();
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

function serveStatic(req, res, rawPath, root) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return plain(res, 405, '405 请求方法不被允许');
  }
  let rel;
  try {
    rel = decodeURIComponent(rawPath);
  } catch {
    return plain(res, 400, '400 路径编码错误');
  }
  if (rel.includes('\0') || rel.includes('\\')) return plain(res, 400, '400 路径不合法');
  const segs = rel.split('/').filter(Boolean);
  if (segs.some((s) => s === '..')) return plain(res, 403, '403 禁止访问');
  if (segs.some((s) => s.startsWith('.')) || (segs.length && DENY_TOP.has(segs[0])) || (segs.length === 1 && DENY_FILES.has(segs[0]))) {
    return plain(res, 404, '404 未找到');
  }
  if (!segs.length || rel.endsWith('/')) segs.push('index.html');
  const file = path.resolve(root, ...segs);
  if (file !== root && !file.startsWith(root + path.sep)) return plain(res, 403, '403 禁止访问');
  const type = MIME[path.extname(file).toLowerCase()];
  if (!type) return plain(res, 404, '404 未找到');

  fs.realpath(file, (err, real) => {
    if (err) return plain(res, 404, '404 未找到');
    fs.realpath(root, (err2, realRoot) => {
      if (err2 || !real.startsWith(realRoot + path.sep)) return plain(res, 403, '403 禁止访问');
      fs.stat(real, (err3, st) => {
        if (err3 || !st.isFile()) return plain(res, 404, '404 未找到');
        res.writeHead(200, {
          'Content-Type': type,
          'Content-Length': st.size,
          'Cache-Control': NO_STORE.has(path.extname(file).toLowerCase()) ? 'no-store' : 'no-cache'
        });
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(real).on('error', () => res.destroy()).pipe(res);
      });
    });
  });
}

function createServer(opts = {}) {
  if (!opts.env && !opts.config) loadDotEnv();
  const env = opts.env || process.env;
  const config = opts.config || getProviderConfig(env);
  const server = getServerConfig(env);
  const root = path.resolve(opts.root || ROOT);
  const log = opts.log || ((line) => console.log(line));
  const client = opts.client || createClient({ config, fetch: opts.fetch || globalThis.fetch, retryDelayMs: opts.retryDelayMs });
  const allowedOrigins = String(env.AI_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const handleApi = createApiHandler({ client, config, allowedOrigins, log });
  const bus = opts.bus || createBus({ log, timing: opts.timing, ai: isConfigured(config) ? { client, config } : null });
  const loopbackOnly = LOOPBACK.has(server.host);

  const srv = http.createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const rawUrl = req.url || '/';
    const q = rawUrl.indexOf('?');
    const rawPath = q >= 0 ? rawUrl.slice(0, q) : rawUrl;

    if (rawPath === '/api' || rawPath.startsWith('/api/')) {
      const t0 = Date.now();
      if (rawPath !== '/api/a2a/stream') res.on('close', () => log(`[api] ${req.method} ${rawPath.slice(0, 80)} ${res.statusCode} ${Date.now() - t0}ms ${res.aiCode || '-'}`));
      // 监听本机时只接受本机 Host，防 DNS 重绑定
      const hostname = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
      if (loopbackOnly && !LOOPBACK.has(hostname)) {
        res.aiCode = 'FORBIDDEN_ORIGIN';
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: false, error: { code: 'FORBIDDEN_ORIGIN', message: '仅允许通过 127.0.0.1 / localhost 访问 AI 接口。' } }));
      }
      if (rawPath.startsWith('/api/a2a/')) {
        if (req.method === 'POST' && req.headers.origin) {
          let same = false;
          try { same = new URL(req.headers.origin).host === req.headers.host; } catch { same = false; }
          if (!same) {
            res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
            return res.end(JSON.stringify({ ok: false, error: '只接受同源请求' }));
          }
        }
        return bus.handle(req, res, rawPath, { ai: publicInfo(config) });
      }
      return handleApi(req, res, rawPath);
    }
    serveStatic(req, res, rawPath, root);
  });
  srv.aiConfig = publicInfo(config);
  srv.bus = bus;
  srv.on('close', () => bus.close());
  srv.serverConfig = server;
  return srv;
}

if (require.main === module) {
  loadDotEnv();
  const { port, host } = getServerConfig();
  const srv = createServer({ env: process.env });
  srv.on('error', (err) => {
    if (err.code === 'EADDRINUSE') console.error(`端口 ${port} 已被占用：请关闭占用程序，或用 PORT=8626 npm start 换个端口。`);
    else console.error(`服务启动失败：${err.message}`);
    process.exit(1);
  });
  srv.listen(port, host, () => {
    const info = srv.aiConfig;
    const shown = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
    const base = `http://${shown}:${srv.address().port}`;
    console.log(`豚豚互助 已启动：${base}/  （三机演示台：${base}/demo.html）`);
    console.log(
      info.configured
        ? `AI 已就绪：${info.provider} / ${info.model}（视觉：${info.visionModel}）@ ${info.baseUrl}`
        : `AI 未配置（缺少 ${info.provider.toUpperCase()}_API_KEY）：模型功能停用，豚豚互助单流程照常可用（规则解析兜底）。`
    );
  });
  const stop = () => {
    srv.close(() => process.exit(0));
    if (srv.closeAllConnections) srv.closeAllConnections();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

module.exports = { createServer };
