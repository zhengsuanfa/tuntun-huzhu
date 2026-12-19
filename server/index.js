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
const { openDb } = require('./db');
const { createHubStore } = require('./db/hubstore');
const { createAuth } = require('./auth');
const { createEscrowService } = require('./escrow');
const { createAppRoutes, createAudit } = require('./app');
const { createAdminRoutes } = require('./admin');
const { sendJson, sameOrigin } = require('./http-util');
const crypto = require('node:crypto');
const W = require('../src/core/world.js');

// 本地演示用的默认密码（只在演示模式下使用；上线模式 TUNTUN_DEMO=0 必须用环境变量自己设）
const DEMO_STUDENT_PASSWORD = 'tuntun2026';
const DEMO_ADMIN_PASSWORD = 'tuntun-admin-2026';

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
const DENY_TOP = new Set(['server', 'tests', 'node_modules', 'scripts', 'tmp', 'evidence', 'data']); // data/ 是数据库与备份，绝不静态托管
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

  /* ---------- 数据库、账号、担保台 ---------- */
  const demo = String(env.TUNTUN_DEMO == null ? '1' : env.TUNTUN_DEMO) !== '0';
  const dbFile = opts.dbFile || env.TUNTUN_DB || ':memory:';
  const db = opts.db || openDb(dbFile);
  const adminPassword = env.TUNTUN_ADMIN_PASSWORD || (demo ? DEMO_ADMIN_PASSWORD : null);
  if (!adminPassword && !db.get("SELECT 1 AS x FROM users WHERE id = 'admin'")) {
    throw new Error('上线模式（TUNTUN_DEMO=0）第一次启动需要设置 TUNTUN_ADMIN_PASSWORD（管理员初始密码）。');
  }
  const auth = createAuth({
    db, demo,
    demoPassword: env.TUNTUN_DEMO_PASSWORD || (demo ? DEMO_STUDENT_PASSWORD : crypto.randomBytes(18).toString('base64url')), // 上线模式下虚构同学的密码随机、无人知晓
    adminPassword: adminPassword || crypto.randomBytes(18).toString('base64url'),
    secureCookie: env.TUNTUN_COOKIE_SECURE === '1',
    trustProxy: env.TRUST_PROXY === '1'
  });
  auth.seed();
  auth.registeredProfiles().forEach((p) => W.addPerson(p)); // 注册的同学先进世界，引擎恢复状态时才认得
  const audit = createAudit(db);
  let busRef = null;
  // 担保台记在 A2A 同一本真实账本上：总线后创建，这里用 busRef 取
  const escrow = createEscrowService({ db, hub: () => busRef, log, onChange: () => busRef && busRef.notify() });
  const settings = { simulate: db.setting('simulate', true) !== false };
  const bus = opts.bus || createBus({
    log, timing: opts.timing, ai: isConfigured(config) ? { client, config } : null,
    store: createHubStore(db), simulate: () => settings.simulate,
    // 担保台版本 + 真实账本条数：互助单、借送改了余额，担保台页面也要刷新
    escrowVersion: () => escrow.snapshot.round + ':' + escrow.snapshot.version + ':' + (busRef ? busRef.core.state.ledger.length : 0),
    onReset: () => escrow.reset({ fresh: true })
  });
  busRef = bus;
  db.all("SELECT id FROM users WHERE status = 'banned'").forEach((u) => bus.setBanned && bus.setBanned(u.id, true));
  let tickErr = '';
  const escrowTick = setInterval(() => {
    try { escrow.tick(); tickErr = ''; } catch (e) { if (e.message !== tickErr) log(`[escrow] 定时结算出错：${e.message}`); tickErr = e.message; } // 同一错误只记一次
  }, 1000);
  if (escrowTick.unref) escrowTick.unref();
  const handleApp = createAppRoutes({ db, auth, bus, escrow, audit, log });
  const handleAdmin = createAdminRoutes({
    db, auth, bus, escrow, audit, ai: publicInfo(config), client,
    backupDir: db.file === ':memory:' ? null : (env.TUNTUN_BACKUP_DIR || path.join(path.dirname(db.file), 'backups')),
    onSetting: (k, v) => { if (k === 'simulate') settings.simulate = !!v; }
  });
  const recordAi = (p, status, code, ms, actor) => {
    try { db.run('INSERT INTO ai_calls (at, path, status, code, ms, actor) VALUES (?, ?, ?, ?, ?, ?)', Date.now(), p.slice(0, 60), status, code || null, ms, actor || null); } catch { /* 统计失败不影响请求 */ }
  };
  const loopbackOnly = LOOPBACK.has(server.host);

  const srv = http.createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const rawUrl = req.url || '/';
    const q = rawUrl.indexOf('?');
    const rawPath = q >= 0 ? rawUrl.slice(0, q) : rawUrl;

    if (rawPath === '/api' || rawPath.startsWith('/api/')) {
      const t0 = Date.now();
      if (rawPath !== '/api/a2a/stream') {
        res.on('close', () => {
          log(`[api] ${req.method} ${rawPath.slice(0, 80)} ${res.statusCode} ${Date.now() - t0}ms ${res.aiCode || '-'}`);
          if (rawPath.startsWith('/api/ai/') && req.method === 'POST' && res.statusCode !== 404) { // 不存在的接口不计入模型调用统计
            const u = auth.identify(req);
            recordAi(rawPath, res.statusCode, res.aiCode, Date.now() - t0, u ? u.id : null);
          }
        });
      }
      // 监听本机时只接受本机 Host，防 DNS 重绑定
      const hostname = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
      if (loopbackOnly && !LOOPBACK.has(hostname)) {
        res.aiCode = 'FORBIDDEN_ORIGIN';
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: false, error: { code: 'FORBIDDEN_ORIGIN', message: '仅允许通过 127.0.0.1 / localhost 访问 AI 接口。' } }));
      }
      const own = /^\/api\/(a2a|auth|escrow|admin)\//.test(rawPath);
      if (own && req.method === 'POST' && !sameOrigin(req)) return sendJson(res, 403, { ok: false, error: '只接受同源请求' });
      if (rawPath.startsWith('/api/a2a/')) {
        return bus.handle(req, res, rawPath, {
          ai: publicInfo(config), demo,
          authorize: (r, owner) => auth.canActAs(r, owner),
          isAdmin: (r) => { const u = auth.identify(r); return !!(u && u.role === 'admin'); },
          onReset: (r) => { const u = auth.identify(r); audit(r, u ? u.id : 'demo', 'data_reset', 'a2a'); db.all("SELECT id FROM users WHERE status = 'banned'").forEach((x) => bus.setBanned(x.id, true)); }
        });
      }
      if (rawPath.startsWith('/api/admin/')) return handleAdmin(req, res, rawPath);
      if (rawPath.startsWith('/api/auth/') || rawPath.startsWith('/api/escrow/')) {
        return handleApp(req, res, rawPath).then((done) => { if (!done) sendJson(res, 404, { ok: false, error: '未找到' }); }, (e) => sendJson(res, 500, { ok: false, error: '服务端处理失败：' + e.message }));
      }
      // 上线模式：模型接口要登录才能调（防止被人白嫖额度）
      if (!demo && rawPath.startsWith('/api/ai/') && rawPath !== '/api/ai/health' && !auth.identify(req)) return sendJson(res, 401, { ok: false, error: { code: 'AUTH_REQUIRED', message: '请先登录' } });
      return handleApi(req, res, rawPath);
    }
    serveStatic(req, res, rawPath, root);
  });
  srv.aiConfig = publicInfo(config);
  srv.bus = bus;
  srv.db = db;
  srv.auth = auth;
  srv.escrow = escrow;
  srv.demo = demo;
  srv.on('close', () => { clearInterval(escrowTick); bus.close(); if (!opts.db) db.close(); });
  srv.serverConfig = server;
  return srv;
}

if (require.main === module) {
  loadDotEnv();
  const { port, host } = getServerConfig();
  let srv;
  try {
    srv = createServer({ env: process.env, dbFile: process.env.TUNTUN_DB || path.join(ROOT, 'data', 'tuntun.db') });
  } catch (e) {
    console.error(`服务启动失败：${e.message}`);
    process.exit(1);
  }
  srv.on('error', (err) => {
    if (err.code === 'EADDRINUSE') console.error(`端口 ${port} 已被占用：请关闭占用程序，或用 PORT=8626 npm start 换个端口。`);
    else console.error(`服务启动失败：${err.message}`);
    process.exit(1);
  });
  srv.listen(port, host, () => {
    const info = srv.aiConfig;
    const shown = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
    const base = `http://${shown}:${srv.address().port}`;
    console.log(`豚豚互助 已启动：${base}/  （三机演示台：${base}/demo.html · 管理后台：${base}/admin.html）`);
    console.log(`数据库：${srv.db.file === ':memory:' ? '内存（重启清空）' : path.relative(process.cwd(), srv.db.file)} · ${srv.demo ? '演示模式（未登录可用虚构同学身份；上线请设 TUNTUN_DEMO=0）' : '上线模式（所有操作需要登录）'}`);
    console.log(
      info.configured
        ? `AI 已就绪：${info.provider} / ${info.model}（视觉：${info.visionModel}）@ ${info.baseUrl}`
        : `AI 未配置（缺少 ${info.provider.toUpperCase()}_API_KEY）：模型功能停用，豚豚互助单流程照常可用（规则解析兜底）。`
    );
  });
  // 优雅退出：先把引擎里还没落库的变化写进数据库，再关连接、关数据库（WAL 检查点）
  let stopping = false;
  const stop = (sig) => {
    if (stopping) return;
    stopping = true;
    console.log(`收到 ${sig}，正在保存数据并退出…`);
    try { srv.bus.flush(); } catch (e) { console.error(`退出前保存失败：${e.message}`); }
    const force = setTimeout(() => process.exit(0), 5000);
    force.unref();
    srv.close(() => process.exit(0)); // close 事件里会关数据库
    if (srv.closeAllConnections) srv.closeAllConnections();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

module.exports = { createServer };
