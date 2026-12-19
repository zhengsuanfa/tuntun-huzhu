'use strict';
/*
 * 管理后台接口（全部要求管理员登录；所有写操作记审计日志 audit_log）。
 *   GET  /api/admin/overview                         总览：用户、互助单、账本对账、担保台、模型、数据库
 *   GET  /api/admin/users?q=&kind=&status=           用户列表（余额、信用分、单数）
 *   GET  /api/admin/users/:id                        用户详情（资料、余额、信用分明细、相关互助单、账本、刷分线索）
 *   POST /api/admin/users/:id/status                 停用 / 恢复 {status:'banned'|'active', reason}
 *   POST /api/admin/users/:id/password               重设密码 {password}（会让该账号所有会话失效）
 *   GET  /api/admin/threads?status=&q=&limit=        互助单列表
 *   GET  /api/admin/threads/:id                      互助单详情（全部 A2A 消息 + 协议校验结果 + 账本）
 *   POST /api/admin/threads/:id/action               人工复核 {action:'resolve', result:'release'|'refund', note}
 *                                                    平台介入 {action:'admin', op:'cancel'|'refund'|'release', note}
 *   GET  /api/admin/ledger?limit=&owner=             A2A 账本流水 + 对账
 *   GET  /api/admin/escrow                           #13 担保台概况（订单、争议、对账）
 *   POST /api/admin/escrow/resolve                   #13 争议裁决 {orderId, decision:'refund'|'release', reason}
 *   GET  /api/admin/risk                             #14 刷分识别线索 + 信用分排行
 *   GET  /api/admin/safety                           #12 防骚扰拦截、拒答记录
 *   GET  /api/admin/ai                               SAIG 配置（不含密钥）、限流器、豚豚说话（发出前生成）统计、最近调用
 *   GET  /api/admin/audit?limit=&actor=&action=      审计日志
 *   GET  /api/admin/system                           数据库（表、行数、大小、迁移）、运行参数
 *   POST /api/admin/system/settings                  {simulate: boolean}（离线的虚构同学是否自动决定）
 *   POST /api/admin/system/backup                    生成一致性备份文件（data/backups/）
 *   POST /api/admin/system/reset                     重置演示数据 {scope:'a2a'|'escrow'|'all', confirm:'RESET'}
 *   GET  /api/admin/system/export                    导出 JSON（不含密码哈希、会话）
 */
const path = require('node:path');
const A = require('../src/core/a2a.js');
const W = require('../src/core/world.js');
const C = require('../src/core/credit.js');
const E = require('../src/core/escrow.js');
const { readJson, sendJson } = require('./http-util');

const yuan = (cents) => Math.round(Number(cents) || 0) / 100;
const ROOT = path.join(__dirname, '..');
// 数据库文件名：在项目里显示相对路径，否则只显示文件名（不暴露服务器目录结构）
const dbName = (f) => (f === ':memory:' ? ':memory:' : (path.relative(ROOT, f).startsWith('..') ? path.basename(f) : path.relative(ROOT, f)));

function createAdminRoutes({ db, auth, bus, escrow, audit, ai = {}, client = null, backupDir, startedAt = Date.now(), now = Date.now, onSetting = () => {} }) {
  const nm = (id) => (W.get(id) || {}).name || id;

  function creditAll() {
    const st = bus.core.state;
    const orders = C.merge ? C.merge(C.dataset().orders, st.live) : C.dataset().orders.concat(st.live);
    const findings = C.detect(orders);
    return { all: C.computeAll(orders, { findings }), findings, orders };
  }
  function threadRow(th) {
    return {
      id: th.id, title: th.task.title || th.task.item, kind: th.task.kind, requester: th.requester, requesterName: nm(th.requester),
      provider: th.provider || null, providerName: th.provider ? nm(th.provider) : null, status: th.status, statusLabel: A.statusOf(th).label,
      result: th.result || null, fee: th.terms ? th.terms.fee : th.task.fee, frozen: yuan(th.frozen || 0), round: th.round || 0,
      createdAt: th.createdAt, closedAt: th.closedAt || null, messages: th.log.length, dispute: th.dispute || null, adminNote: th.adminNote || null
    };
  }
  function userRow(u, credit, st) {
    const p = W.get(u.id);
    const threads = st.order.filter((id) => { const th = st.threads[id]; return th.requester === u.id || th.provider === u.id; }).length;
    return {
      id: u.id, name: u.name, role: u.role, kind: u.kind, status: u.status, banReason: u.ban_reason || null,
      building: p ? p.building : null, major: p ? p.major : null, persona: p ? (st.persona[u.id] || p.persona) : null,
      balance: st.bal[u.id] == null ? null : yuan(st.bal[u.id]), credit: credit[u.id] ? credit[u.id].score : null, creditLevel: credit[u.id] ? credit[u.id].level : null,
      threads, online: bus.online().includes(u.id), createdAt: Number(u.created_at), lastLoginAt: u.last_login_at == null ? null : Number(u.last_login_at)
    };
  }
  function aiStats(sinceMs) {
    const rows = db.all('SELECT status, ms, code FROM ai_calls WHERE at >= ?', now() - sinceMs);
    const ok = rows.filter((r) => Number(r.status) < 400);
    return {
      calls: rows.length, ok: ok.length, okRate: rows.length ? ok.length / rows.length : null,
      avgMs: ok.length ? Math.round(ok.reduce((n, r) => n + Number(r.ms), 0) / ok.length) : null,
      errors: rows.filter((r) => Number(r.status) >= 400).reduce((m, r) => { const k = r.code || String(r.status); m[k] = (m[k] || 0) + 1; return m; }, {})
    };
  }

  const handlers = {
    'GET /api/admin/overview': () => {
      const st = bus.core.state;
      const byStatus = {};
      st.order.forEach((id) => { const s = st.threads[id].status; byStatus[s] = (byStatus[s] || 0) + 1; });
      const users = db.all('SELECT kind, status, COUNT(*) AS n FROM users GROUP BY kind, status');
      const cnt = (f) => users.filter(f).reduce((n, r) => n + Number(r.n), 0);
      const dayAgo = now() - 24 * 3600 * 1000;
      const flow = st.ledger.filter((e) => e.at >= dayAgo);
      const rec = bus.core.reconcile();
      return {
        users: { total: cnt(() => true), seed: cnt((r) => r.kind === 'seed'), registered: cnt((r) => r.kind === 'registered'), staff: cnt((r) => r.kind === 'staff'), banned: cnt((r) => r.status === 'banned'), online: bus.online().length, sessions: auth.activeSessions() },
        threads: { total: st.order.length, byStatus, disputed: byStatus.disputed || 0, open: st.order.filter((id) => !['closed', 'expired', 'cancelled'].includes(st.threads[id].status)).length },
        ledger: { reconcile: { ok: rec.ok, total: yuan(rec.total), expect: yuan(rec.expect), escrow: yuan(rec.escrow) }, entries: st.ledger.length, volume24h: yuan(flow.filter((e) => e.kind === 'freeze').reduce((n, e) => n + e.amount, 0)), released24h: yuan(flow.filter((e) => e.kind === 'release').reduce((n, e) => n + e.amount, 0)), refunded24h: yuan(flow.filter((e) => e.kind === 'refund').reduce((n, e) => n + e.amount, 0)) },
        escrow13: (() => { const s = escrow.summary(); return { orders: s.orders, disputes: s.disputes.length, reconcileOk: s.reconcile.ok, byStatus: s.byStatus }; })(),
        ai: Object.assign({ configured: !!ai.configured, model: ai.model || null }, aiStats(24 * 3600 * 1000)),
        db: { file: dbName(db.file), sizeBytes: db.sizeBytes() },
        demo: auth.demo, simulate: db.setting('simulate', true), uptimeSec: Math.round((now() - startedAt) / 1000), protocol: A.V
      };
    },

    'GET /api/admin/users': (req, q) => {
      const st = bus.core.state;
      const credit = creditAll().all;
      const kw = String(q.get('q') || '').trim().toLowerCase();
      let rows = db.all('SELECT * FROM users ORDER BY CASE kind WHEN \'staff\' THEN 0 WHEN \'registered\' THEN 1 ELSE 2 END, created_at DESC');
      if (q.get('kind')) rows = rows.filter((u) => u.kind === q.get('kind'));
      if (q.get('status')) rows = rows.filter((u) => u.status === q.get('status'));
      if (kw) rows = rows.filter((u) => u.id.includes(kw) || String(u.name).toLowerCase().includes(kw));
      return { users: rows.map((u) => userRow(u, credit, st)) };
    },

    'GET /api/admin/users/:id': (req, q, id) => {
      const u = auth.getUser(id);
      if (!u) return { status: 404, error: '没有这个用户' };
      const st = bus.core.state;
      const cr = creditAll();
      const c = cr.all[id] || null;
      return {
        user: userRow(u, cr.all, st),
        profile: W.publicProfile(W.get(id)),
        rules: st.rules[id] || null, policy: st.policy[id] || null,
        credit: c ? { score: c.score, level: c.level, newbie: c.newbie, breakdown: c.breakdown, counts: c.counts, involved: c.involved } : null,
        threads: st.order.map((t) => st.threads[t]).filter((th) => th.requester === id || th.provider === id || th.asked.includes(id)).slice(-30).reverse().map(threadRow),
        ledger: st.ledger.filter((e) => e.from === id || e.to === id).slice(-50).reverse().map((e) => Object.assign({}, e, { amount: yuan(e.amount) })),
        sessions: db.all('SELECT created_at, expires_at, last_seen_at, ip, ua FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen_at DESC', id, now()).map((s) => ({ createdAt: Number(s.created_at), lastSeenAt: Number(s.last_seen_at), ip: s.ip, ua: s.ua })),
        audit: db.all('SELECT at, actor, action, target, detail FROM audit_log WHERE actor = ? OR target = ? ORDER BY id DESC LIMIT 30', id, id).map(auditRow)
      };
    },

    'POST /api/admin/users/:id/status': (req, q, id, body, admin) => {
      const u = auth.getUser(id);
      if (!u) return { status: 404, error: '没有这个用户' };
      if (u.role === 'admin') return { status: 400, error: '不能停用管理员账号' };
      const status = body.status === 'banned' ? 'banned' : body.status === 'active' ? 'active' : null;
      if (!status) return { status: 400, error: 'status 只能是 banned 或 active' };
      const reason = String(body.reason || '').trim().slice(0, 60);
      if (status === 'banned' && !reason) return { status: 400, error: '停用需要写明原因' };
      auth.setStatus(id, status, reason);
      bus.setBanned(id, status === 'banned');
      audit(req, admin.id, status === 'banned' ? 'user_ban' : 'user_unban', id, { reason });
      return { user: userRow(auth.getUser(id), creditAll().all, bus.core.state) };
    },

    'POST /api/admin/users/:id/password': (req, q, id, body, admin) => {
      const u = auth.getUser(id);
      if (!u) return { status: 404, error: '没有这个用户' };
      const bad = auth.setPassword(id, body.password);
      if (bad) return { status: 400, error: bad };
      audit(req, admin.id, 'user_password_reset', id);
      return { done: true };
    },

    'GET /api/admin/threads': (req, q) => {
      const st = bus.core.state;
      const kw = String(q.get('q') || '').trim();
      let list = st.order.map((id) => st.threads[id]);
      if (q.get('status')) list = list.filter((th) => th.status === q.get('status'));
      if (kw) list = list.filter((th) => th.id.includes(kw) || [th.requester, th.provider, nm(th.requester), th.provider ? nm(th.provider) : '', th.task.title, th.task.item].some((x) => x && String(x).includes(kw)));
      const limit = Math.min(500, Math.max(1, Number(q.get('limit')) || 200));
      return { threads: list.slice(-limit).reverse().map(threadRow), total: list.length };
    },

    'GET /api/admin/threads/:id': (req, q, id) => {
      const th = bus.core.state.threads[id];
      if (!th) return { status: 404, error: '没有这张互助单' };
      return {
        thread: Object.assign(threadRow(th), { task: th.task, terms: th.terms || null, asked: th.asked, responses: th.responses, ratings: th.ratings }),
        messages: th.log.map((m) => Object.assign({}, m, { valid: A.validate(m) })),
        ledger: bus.core.state.ledger.filter((e) => e.tid === id).map((e) => Object.assign({}, e, { amount: yuan(e.amount) })),
        asks: Object.values(bus.core.state.asks).filter((a) => a.tid === id),
        actions: {
          resolve: th.status === 'disputed',
          cancel: ['matching', 'negotiating', 'confirming'].includes(th.status),
          refund: ['active', 'delivered', 'disputed'].includes(th.status) && th.frozen > 0,
          release: ['delivered', 'disputed'].includes(th.status) && th.frozen > 0
        }
      };
    },

    'POST /api/admin/threads/:id/action': (req, q, id, body, admin) => {
      const note = String(body.note || '').trim().slice(0, 60);
      if (!note) return { status: 400, error: '请写明处理说明（会发给双方）' };
      let r;
      if (body.action === 'resolve') r = bus.adminAct(id, 'resolve', { result: body.result === 'refund' ? 'refund' : 'release', note, by: admin.id });
      else if (body.action === 'admin') r = bus.adminAct(id, 'admin', { op: body.op, note, by: admin.id });
      else return { status: 400, error: '未知操作' };
      if (!r || !r.ok) return { status: 400, error: (r && r.error) || '操作失败' };
      audit(req, admin.id, body.action === 'resolve' ? 'thread_resolve' : 'thread_' + body.op, id, { result: body.result, note });
      bus.flush();
      return { thread: threadRow(bus.core.state.threads[id]), reconcile: bus.core.reconcile() };
    },

    'GET /api/admin/ledger': (req, q) => {
      const st = bus.core.state;
      const owner = q.get('owner');
      let list = st.ledger;
      if (owner) list = list.filter((e) => e.from === owner || e.to === owner);
      const limit = Math.min(1000, Math.max(1, Number(q.get('limit')) || 300));
      const rec = bus.core.reconcile();
      return {
        entries: list.slice(-limit).reverse().map((e) => Object.assign({}, e, { amount: yuan(e.amount), fromName: e.from === 'escrow' ? '担保' : nm(e.from), toName: e.to === 'escrow' ? '担保' : nm(e.to) })),
        total: list.length,
        reconcile: { ok: rec.ok, total: yuan(rec.total), expect: yuan(rec.expect), escrow: yuan(rec.escrow), held: yuan(rec.held) },
        balances: Object.keys(st.bal).map((k) => ({ id: k, name: nm(k), balance: yuan(st.bal[k]) })).sort((a, b) => b.balance - a.balance)
      };
    },

    'GET /api/admin/escrow': () => {
      const s = escrow.snapshot;
      return Object.assign(escrow.summary(), {
        list: E.listOrders(s).slice().reverse().map((o) => ({ id: o.id, no: o.no, title: o.title, amount: o.amount, status: o.status, statusLabel: (E.STATUS[o.status] || {}).label || o.status, createdAt: o.createdAt, deadline: o.deadline, dispute: o.dispute, resolution: o.resolution,
          client: o.client, clientName: nm(o.client), runner: o.runner, runnerName: o.runner ? nm(o.runner) : null })),
        names: Object.fromEntries(W.CLASSMATES.map((c) => [c.id, c.name])),
        events: s.events.slice(-40).reverse()
      });
    },

    'POST /api/admin/escrow/resolve': (req, q, id, body, admin) => {
      const r = escrow.transact({ type: 'resolve', actor: 'reviewer', orderId: String(body.orderId || ''), decision: body.decision, reason: String(body.reason || '').slice(0, 200), requestId: 'admin-' + now() + '-' + Math.random().toString(36).slice(2, 8) });
      if (!r.ok) return { status: 400, error: (r.error && r.error.message) || '裁决失败' };
      audit(req, admin.id, 'escrow_resolve', body.orderId, { decision: body.decision, reason: body.reason });
      return { done: true, summary: escrow.summary() };
    },

    'GET /api/admin/risk': () => {
      const cr = creditAll();
      const rows = Object.keys(cr.all).map((id) => cr.all[id]);
      return {
        findings: cr.findings.map((f) => ({ id: f.id, pattern: f.pattern, label: f.label, users: f.users.map((u) => ({ id: u, name: nm(u), banned: auth.getUser(u) ? auth.getUser(u).status === 'banned' : false })), core: f.core, orders: (f.orderIds || []).length, evidence: f.evidence })),
        lowest: rows.slice().sort((a, b) => a.score - b.score).slice(0, 8).map((c) => ({ id: c.userId, name: c.name, score: c.score, level: c.level })),
        highest: rows.slice().sort((a, b) => b.score - a.score).slice(0, 8).map((c) => ({ id: c.userId, name: c.name, score: c.score, level: c.level })),
        orders: cr.orders.length
      };
    },

    'GET /api/admin/safety': () => {
      const st = bus.core.state;
      const blocks = [], refused = [];
      st.order.forEach((id) => st.threads[id].log.forEach((m) => {
        if (m.type === 'guard.block') blocks.push({ id: m.id, thread: m.thread, at: m.ts, from: m.from, to: m.to, reason: m.body.reason, text: m.text });
        if (m.type === 'info.reply' && m.body && m.body.refused) refused.push({ id: m.id, thread: m.thread, at: m.ts, from: m.from, to: m.to, field: m.body.field, text: m.text });
      }));
      const byReason = blocks.reduce((m, b) => { m[b.reason] = (m[b.reason] || 0) + 1; return m; }, {});
      return { blocks: blocks.reverse().slice(0, 100), refused: refused.reverse().slice(0, 100), byReason, totals: { blocks: blocks.length, refused: refused.length } };
    },

    'GET /api/admin/ai': () => ({
      config: ai, limiter: client && client.limiter && client.limiter.stats ? client.limiter.stats() : null,
      ttSay: bus.sayStats(), last24h: aiStats(24 * 3600 * 1000), lastHour: aiStats(3600 * 1000),
      recent: db.all('SELECT at, path, status, code, ms, actor FROM ai_calls ORDER BY id DESC LIMIT 60').map((r) => ({ at: Number(r.at), path: r.path, status: Number(r.status), code: r.code, ms: Number(r.ms), actor: r.actor })),
      byPath: db.all('SELECT path, COUNT(*) AS n, SUM(CASE WHEN status < 400 THEN 1 ELSE 0 END) AS ok, CAST(AVG(ms) AS INTEGER) AS ms FROM ai_calls WHERE at >= ? GROUP BY path ORDER BY n DESC', now() - 24 * 3600 * 1000).map((r) => ({ path: r.path, calls: Number(r.n), ok: Number(r.ok), avgMs: Number(r.ms) }))
    }),

    'GET /api/admin/audit': (req, q) => {
      const where = [], args = [];
      if (q.get('actor')) { where.push('actor = ?'); args.push(q.get('actor')); }
      if (q.get('action')) { where.push('action = ?'); args.push(q.get('action')); }
      const limit = Math.min(500, Math.max(1, Number(q.get('limit')) || 200));
      return { entries: db.all(`SELECT * FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ${limit}`, ...args).map(auditRow) };
    },

    'GET /api/admin/system': () => ({
      db: { file: dbName(db.file), sizeBytes: db.sizeBytes(), tables: db.tables(), migrations: db.migrations().map((m) => ({ version: Number(m.version), name: m.name, at: Number(m.at) })) },
      settings: { simulate: db.setting('simulate', true) },
      runtime: { node: process.version, demo: auth.demo, uptimeSec: Math.round((now() - startedAt) / 1000), memoryMB: Math.round(process.memoryUsage().rss / 1048576), backups: !!backupDir && db.file !== ':memory:' }
    }),

    'POST /api/admin/system/settings': (req, q, id, body, admin) => {
      if (typeof body.simulate !== 'boolean') return { status: 400, error: 'simulate 需要是 true / false' };
      db.setSetting('simulate', body.simulate);
      onSetting('simulate', body.simulate);
      audit(req, admin.id, 'settings_update', null, { simulate: body.simulate });
      return { settings: { simulate: body.simulate } };
    },

    'POST /api/admin/system/backup': (req, q, id, body, admin) => {
      if (!backupDir) return { status: 400, error: '没有配置备份目录' };
      bus.flush();
      let out;
      try { out = db.backup(backupDir); } catch (e) { return { status: 400, error: e.message }; }
      audit(req, admin.id, 'db_backup', path.basename(out.file), { sizeBytes: out.sizeBytes });
      return { file: path.basename(out.file), sizeBytes: out.sizeBytes };
    },

    'POST /api/admin/system/reset': (req, q, id, body, admin) => {
      if (body.confirm !== 'RESET') return { status: 400, error: '请在 confirm 里填 RESET 确认' };
      const scope = ['a2a', 'escrow', 'all'].includes(body.scope) ? body.scope : null;
      if (!scope) return { status: 400, error: 'scope 只能是 a2a / escrow / all' };
      // 担保台和互助单同一本账：重置账本（a2a / all）会连带担保台开新一轮；只重置担保台时，进行中的冻结原路退回委托人
      if (scope !== 'escrow') {
        bus.reset();
        db.all("SELECT id FROM users WHERE status = 'banned'").forEach((u) => bus.setBanned(u.id, true));
      } else escrow.reset();
      audit(req, admin.id, 'data_reset', scope);
      return { scope };
    },

    'GET /api/admin/system/export': () => {
      bus.flush();
      return {
        __download: 'tuntun-export-' + new Date(now()).toISOString().slice(0, 10) + '.json',
        exportedAt: now(), protocol: A.V,
        users: db.all('SELECT id, name, role, kind, status, profile, created_at, last_login_at FROM users').map((u) => Object.assign({}, u, { profile: JSON.parse(u.profile || '{}') })),
        threads: bus.core.state.order.map((tid) => bus.core.state.threads[tid]),
        ledger: bus.core.state.ledger, balances: bus.core.state.bal,
        escrow13: escrow.snapshot,
        audit: db.all('SELECT * FROM audit_log ORDER BY id').map(auditRow)
      };
    }
  };

  function auditRow(r) {
    let detail = null;
    try { detail = r.detail ? JSON.parse(r.detail) : null; } catch { detail = r.detail; }
    return { id: r.id == null ? undefined : Number(r.id), at: Number(r.at), actor: r.actor, action: r.action, target: r.target, detail, ip: r.ip };
  }

  function route(method, p) {
    const direct = handlers[method + ' ' + p];
    if (direct) return { fn: direct, id: null };
    const m = /^\/api\/admin\/(users|threads)\/([^/]+)(\/[a-z]+)?$/.exec(p);
    if (!m) return null;
    const key = `${method} /api/admin/${m[1]}/:id${m[3] || ''}`;
    return handlers[key] ? { fn: handlers[key], id: decodeURIComponent(m[2]) } : null;
  }

  return async function handle(req, res, p) {
    const r = route(req.method, p);
    if (!r) { sendJson(res, 404, { ok: false, error: '未找到' }); return; }
    const u = auth.identify(req);
    if (!u) { sendJson(res, 401, { ok: false, error: '请先登录管理后台' }); return; }
    if (u.role !== 'admin') { sendJson(res, 403, { ok: false, error: '没有后台权限' }); return; }
    let body = {};
    if (req.method === 'POST') {
      try { body = await readJson(req); } catch (e) { sendJson(res, e.status || 400, { ok: false, error: e.message }); return; }
    }
    let out;
    try {
      out = r.fn(req, new URL(req.url, 'http://x').searchParams, r.id, body, u);
    } catch (e) {
      sendJson(res, 500, { ok: false, error: '后台处理失败：' + (e && e.message) });
      return;
    }
    if (out && out.status && out.error) { sendJson(res, out.status, { ok: false, error: out.error }); return; }
    if (out && out.__download) {
      const name = out.__download;
      delete out.__download;
      sendJson(res, 200, Object.assign({ ok: true }, out), { 'Content-Disposition': `attachment; filename="${name}"` });
      return;
    }
    sendJson(res, 200, Object.assign({ ok: true }, out));
  };
}

module.exports = { createAdminRoutes };
