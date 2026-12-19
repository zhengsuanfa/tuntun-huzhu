'use strict';
/*
 * 小程序用户侧接口：
 *   GET  /api/auth/me                 当前登录状态（演示模式标记、公开资料）
 *   POST /api/auth/login              账号 + 密码登录
 *   POST /api/auth/demo-login         演示模式：以虚构演示同学身份进入（不需要密码）
 *   POST /api/auth/register           注册新同学（昵称、账号、密码、楼栋；不收集任何隐私）
 *   POST /api/auth/logout             退出登录
 *   POST /api/auth/password           修改密码
 *   GET  /api/escrow/state            #13 担保台快照 + 我在台上的身份
 *   POST /api/escrow/transact         #13 动账（身份由服务端决定，见 server/escrow.js）
 *   POST /api/escrow/reset            #13 重置（演示模式或管理员）
 */
const W = require('../src/core/world.js');
const { readJson, sendJson } = require('./http-util');

function createAudit(db, now = Date.now) {
  return function audit(req, actor, action, target, detail) {
    try {
      db.run('INSERT INTO audit_log (at, actor, action, target, detail, ip) VALUES (?, ?, ?, ?, ?, ?)',
        now(), String(actor || 'anonymous'), action, target == null ? null : String(target), detail == null ? null : JSON.stringify(detail),
        req && req.socket ? String(req.socket.remoteAddress || '').slice(0, 64) : null);
    } catch { /* 审计写失败不影响业务 */ }
  };
}

function createAppRoutes({ db, auth, bus, escrow, audit, log = () => {} }) {
  const demo = auth.demo;

  function me(req) {
    const u = auth.identify(req);
    const p = u ? W.get(u.id) : null;
    return { ok: true, demo, user: u ? auth.pub(u) : null, profile: p ? W.publicProfile(p) : null };
  }

  /**
   * 担保台上的身份（和互助单同一套账号）：
   *   - 页面带 as=同学 id：能以这位同学操作才行（本人登录；演示模式下的虚构演示同学，三机演示台每部手机一个账号）
   *   - as=reviewer：人工复核员，必须是已登录的平台管理员（真实账号，演示模式也一样）
   *   - 不带 as：登录的同学就是自己，管理员就是复核员
   */
  function escrowActor(req, claimed) {
    const u = auth.identify(req);
    claimed = typeof claimed === 'string' ? claimed : '';
    if (claimed === 'reviewer') {
      if (u && u.role === 'admin') return { ok: true, actor: 'reviewer', fixed: true };
      return { ok: false, status: u ? 403 : 401, needAdmin: true, error: '人工复核员要用平台管理员账号登录' };
    }
    if (claimed && claimed !== 'system' && W.get(claimed)) {
      const c = auth.canActAs(req, claimed);
      if (!c.ok) return { ok: false, status: c.status, error: c.error };
      if (bus.core.isBanned(claimed)) return { ok: false, status: 403, error: '账号已被平台停用，担保台只能查看' };
      return { ok: true, actor: claimed, fixed: true };
    }
    if (u && u.role === 'admin') return { ok: true, actor: 'reviewer', fixed: true };
    if (u && W.get(u.id)) return escrowActor(req, u.id);
    if (!u) return { ok: false, status: 401, error: '请先登录' };
    return { ok: false, status: 403, error: '这个账号不能在担保台操作' };
  }

  return async function handle(req, res, p) {
    const send = (s, o, h) => sendJson(res, s, o, h);
    let body = {};
    if (req.method === 'POST') {
      try { body = await readJson(req); } catch (e) { send(e.status || 400, { ok: false, error: e.message }); return true; }
    }
    /* ---------- 账号 ---------- */
    if (p === '/api/auth/me' && req.method === 'GET') { send(200, me(req)); return true; }
    if (p === '/api/auth/login' && req.method === 'POST') {
      const r = auth.login(req, res, body);
      audit(req, r.user ? r.user.id : String(body.id || '').slice(0, 24), r.user ? 'login' : 'login_failed', null, r.user ? { admin: !!body.admin } : { status: r.status });
      send(r.status, r.body);
      return true;
    }
    if (p === '/api/auth/demo-login' && req.method === 'POST') {
      const r = auth.demoLogin(req, res, body);
      send(r.status, r.body);
      return true;
    }
    if (p === '/api/auth/register' && req.method === 'POST') {
      let r;
      try { r = auth.register(req, res, body); } catch (e) { log(`[auth] 注册失败：${e.message}`); r = { status: 500, body: { ok: false, error: '注册失败，请稍后再试' } }; }
      if (r.user) {
        bus.addPerson(r.profile);
        audit(req, r.user.id, 'register', r.user.id, { building: r.profile.building });
      }
      send(r.status, r.body);
      return true;
    }
    if (p === '/api/auth/logout' && req.method === 'POST') {
      auth.endSession(req, res);
      send(200, { ok: true });
      return true;
    }
    if (p === '/api/auth/password' && req.method === 'POST') {
      const u = auth.identify(req);
      if (!u) { send(401, { ok: false, error: '请先登录' }); return true; }
      const r = auth.changePassword(u, body);
      if (r.status === 200) audit(req, u.id, 'password_change', u.id);
      send(r.status, r.body);
      return true;
    }
    /* ---------- #13 担保台 ---------- */
    if (p === '/api/escrow/state' && req.method === 'GET') {
      const a = escrowActor(req, new URL(req.url, 'http://x').searchParams.get('as'));
      send(200, { ok: true, demo, snapshot: escrow.view(), actor: a.ok ? a.actor : null, fixedActor: !!(a.ok && a.fixed), canAct: a.ok, needAdmin: !!a.needAdmin, error: a.ok ? null : a.error });
      return true;
    }
    if (p === '/api/escrow/transact' && req.method === 'POST') {
      const cmd = body.cmd && typeof body.cmd === 'object' ? Object.assign({}, body.cmd) : null;
      if (!cmd || typeof cmd.type !== 'string') { send(400, { ok: false, error: { code: 'VALIDATION', message: '缺少指令' } }); return true; }
      const a = escrowActor(req, cmd.actor);
      if (!a.ok) { send(a.status, { ok: false, error: { code: 'FORBIDDEN_ROLE', message: a.error } }); return true; }
      cmd.actor = a.actor;
      const r = escrow.transact(cmd);
      if (r.ok && r.changed && cmd.type !== 'tick') {
        const u = auth.identify(req);
        audit(req, u ? u.id : 'demo:' + a.actor, 'escrow_' + cmd.type, cmd.orderId || null, { decision: cmd.decision, reason: cmd.reason, perOrder: cmd.perOrder, daily: cmd.daily });
      }
      send(200, { ok: r.ok, duplicate: !!r.duplicate, result: r.result || null, error: r.error || null, settled: r.settled || [], snapshot: r.snapshot, actor: a.actor });
      return true;
    }
    if (p === '/api/escrow/reset' && req.method === 'POST') {
      const u = auth.identify(req);
      if (!demo && !(u && u.role === 'admin')) { send(403, { ok: false, error: '重置担保台需要管理员' }); return true; }
      const s = escrow.reset();
      audit(req, u ? u.id : 'demo', 'escrow_reset', null, { round: s.round });
      send(200, { ok: true, snapshot: s });
      return true;
    }
    return false;
  };
}

module.exports = { createAppRoutes, createAudit };
