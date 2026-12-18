'use strict';
/*
 * 账号与会话。
 *   - 密码：scrypt（N=16384, r=8, p=1）+ 随机盐，常量时间比对；库里只存哈希
 *   - 会话：32 字节随机令牌放 HttpOnly Cookie（tt_sid，SameSite=Lax，可选 Secure），库里只存 SHA-256；7 天有效，滑动续期
 *   - 登录失败限流：同一 IP + 账号 10 分钟内最多 8 次
 *   - 账号种类：seed（24 位虚构演示同学）/ registered（注册的新同学）/ staff（后台管理员）
 *   - 演示模式（TUNTUN_DEMO=1，本地默认开）：未登录也能以虚构演示同学的身份操作（三机演示台、导航页），
 *     注册同学和管理后台始终要登录；上线时设 TUNTUN_DEMO=0，所有操作都要登录，只能操作自己的账号。
 */
const crypto = require('node:crypto');
const W = require('../src/core/world.js');

const COOKIE = 'tt_sid';
const SESSION_MS = 7 * 24 * 3600 * 1000;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILS = 8;
const REG_WINDOW_MS = 60 * 60 * 1000;
const REG_MAX_PER_IP = 20; // 同一来源 1 小时内最多注册 20 个账号（防批量注册）
const NAME_BAD = /(\d[\s-]?){7,}|微信|wechat|vx|qq|电话|手机|宿舍|室/i;

function hashPassword(pw, salt = crypto.randomBytes(16)) {
  const key = crypto.scryptSync(String(pw), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}
function verifyPassword(pw, stored) {
  const p = String(stored || '').split('$');
  if (p.length !== 6 || p[0] !== 'scrypt') return false;
  const [, N, r, pp, salt, key] = p;
  const want = Buffer.from(key, 'base64');
  let got;
  try {
    got = crypto.scryptSync(String(pw), Buffer.from(salt, 'base64'), want.length, { N: Number(N), r: Number(r), p: Number(pp), maxmem: 64 * 1024 * 1024 });
  } catch {
    return false;
  }
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    const k = part.slice(0, i).trim();
    if (k) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function passwordProblem(pw) {
  pw = String(pw || '');
  if (pw.length < 8) return '密码至少 8 位';
  if (pw.length > 72) return '密码最多 72 位';
  if (!/[a-zA-Z]/.test(pw) || !/\d/.test(pw)) return '密码需要同时包含字母和数字';
  return null;
}

/**
 * @param {object} o
 * @param {object} o.db       server/db openDb() 的返回值
 * @param {boolean} o.demo    演示模式
 * @param {string} o.demoPassword   24 位虚构演示同学的初始密码
 * @param {string} o.adminPassword  管理员 admin 的初始密码（只在第一次建号时使用）
 * @param {boolean} o.secureCookie  Cookie 加 Secure（HTTPS 部署时开）
 */
function createAuth(o) {
  const db = o.db;
  const now = o.now || Date.now;
  const demo = !!o.demo;
  const fails = new Map(); // key -> { n, until }
  const regs = new Map(); // ip -> { n, until }

  /* ---------- 初始账号 ---------- */
  function seed() {
    const has = new Set(db.all('SELECT id FROM users').map((r) => r.id));
    const t = now();
    let added = 0;
    db.tx(() => {
      let demoHash = null; // 24 位演示同学共用同一个演示密码：只算一次哈希
      for (const c of W.SEED) {
        if (has.has(c.id)) continue;
        demoHash = demoHash || hashPassword(o.demoPassword);
        db.run('INSERT INTO users (id, name, role, kind, status, pass_hash, profile, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          c.id, c.name, 'student', 'seed', 'active', demoHash, JSON.stringify({ building: c.building, major: c.major }), t, t);
        added++;
      }
      if (!has.has('admin')) {
        db.run('INSERT INTO users (id, name, role, kind, status, pass_hash, profile, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          'admin', '平台管理员', 'admin', 'staff', 'active', hashPassword(o.adminPassword), '{}', t, t);
        added++;
      }
    });
    return added;
  }

  /** 启动时把注册同学放进世界（引擎匹配、名字显示都靠它） */
  function registeredProfiles() {
    return db.all("SELECT id, name, profile FROM users WHERE kind = 'registered' ORDER BY created_at").map((r) => Object.assign({ id: r.id, name: r.name }, JSON.parse(r.profile || '{}')));
  }

  const pub = (u) => u && ({ id: u.id, name: u.name, role: u.role, kind: u.kind, status: u.status, createdAt: Number(u.created_at), lastLoginAt: u.last_login_at == null ? null : Number(u.last_login_at) });
  const getUser = (id) => db.get('SELECT * FROM users WHERE id = ?', String(id || ''));

  /* ---------- 会话 ---------- */
  function cookieHeader(token, maxAgeSec) {
    return `${COOKIE}=${token ? encodeURIComponent(token) : ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}` + (o.secureCookie ? '; Secure' : '');
  }
  function startSession(res, user, req) {
    const token = crypto.randomBytes(32).toString('base64url');
    const t = now();
    db.tx(() => {
      db.run('DELETE FROM sessions WHERE expires_at < ?', t);
      db.run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at, ip, ua) VALUES (?, ?, ?, ?, ?, ?, ?)',
        sha256(token), user.id, t, t + SESSION_MS, t, ipOf(req), String(req.headers['user-agent'] || '').slice(0, 160));
      db.run('UPDATE users SET last_login_at = ? WHERE id = ?', t, user.id);
    });
    res.setHeader('Set-Cookie', cookieHeader(token, SESSION_MS / 1000));
    return token;
  }
  function endSession(req, res) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) db.run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
    res.setHeader('Set-Cookie', cookieHeader('', 0));
  }
  /** 当前登录用户（已停用的账号视为未登录）；会话过半时自动续期 */
  function identify(req) {
    if (req._ttUser !== undefined) return req._ttUser;
    req._ttUser = null;
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (!token || token.length > 128) return null;
    const row = db.get('SELECT s.token_hash, s.expires_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?', sha256(token));
    const t = now();
    if (!row || Number(row.expires_at) < t || row.status !== 'active') return null;
    if (Number(row.expires_at) - t < SESSION_MS / 2) db.run('UPDATE sessions SET expires_at = ?, last_seen_at = ? WHERE token_hash = ?', t + SESSION_MS, t, row.token_hash);
    req._ttUser = row;
    return row;
  }
  function revokeAll(userId) { db.run('DELETE FROM sessions WHERE user_id = ?', userId); }

  /**
   * 能不能以 owner 的身份操作：
   *   已登录 → 自己；演示模式 → 另外可以操作 24 位虚构演示同学；注册同学的账号只有本人能操作
   */
  function canActAs(req, owner) {
    const u = identify(req);
    if (u && u.id === owner) return { ok: true, user: u };
    if (demo && W.isSeed(owner)) return { ok: true, user: u, demo: true }; // 演示模式：虚构演示同学谁都能操作（三机演示台）
    if (!u) return { ok: false, status: 401, error: '请先登录' };
    return { ok: false, status: 403, error: '只能操作自己的账号' };
  }

  /* ---------- 登录 / 注册 ---------- */
  function ipOf(req) { return String((o.trustProxy && req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0] : req.socket && req.socket.remoteAddress) || '').trim().slice(0, 64); }
  function limited(key) {
    const f = fails.get(key);
    return !!(f && f.until > now() && f.n >= LOGIN_MAX_FAILS);
  }
  function fail(key) {
    const t = now();
    const f = fails.get(key);
    if (!f || f.until < t) fails.set(key, { n: 1, until: t + LOGIN_WINDOW_MS });
    else f.n++;
    if (fails.size > 5000) for (const [k, v] of fails) if (v.until < t) fails.delete(k);
  }

  function login(req, res, body) {
    const id = String(body.id || '').trim().toLowerCase();
    const key = ipOf(req) + '|' + id;
    if (limited(key)) return { status: 429, body: { ok: false, error: '尝试次数太多，请 10 分钟后再试' } };
    const u = getUser(id);
    if (!u || !verifyPassword(body.password, u.pass_hash)) { fail(key); return { status: 401, body: { ok: false, error: '账号或密码不对' } }; }
    if (u.status !== 'active') return { status: 403, body: { ok: false, error: '账号已被平台停用' + (u.ban_reason ? '：' + u.ban_reason : '') } };
    if (body.admin && u.role !== 'admin') { fail(key); return { status: 403, body: { ok: false, error: '这个账号没有后台权限' } }; }
    fails.delete(key);
    startSession(res, u, req);
    return { status: 200, body: { ok: true, user: pub(u) }, user: u };
  }

  /** 演示模式快捷进入：只能进 24 位虚构演示同学，不需要密码 */
  function demoLogin(req, res, body) {
    if (!demo) return { status: 403, body: { ok: false, error: '当前不是演示模式' } };
    const u = getUser(body.id);
    if (!u || u.kind !== 'seed') return { status: 400, body: { ok: false, error: '只能用虚构演示同学的身份进入' } };
    if (u.status !== 'active') return { status: 403, body: { ok: false, error: '账号已被平台停用' } };
    startSession(res, u, req);
    return { status: 200, body: { ok: true, user: pub(u) }, user: u };
  }

  function register(req, res, body) {
    const id = String(body.id || '').trim().toLowerCase();
    const name = String(body.name || '').trim();
    if (!W.ID_RE.test(id)) return { status: 400, body: { ok: false, error: '账号需 3–20 位，小写字母开头，只能用小写字母、数字和下划线' } };
    if (['admin', 'root', 'system', 'reviewer', 'tuntun'].includes(id) || W.get(id) || getUser(id)) return { status: 409, body: { ok: false, error: '这个账号已被占用' } };
    if (name.length < 2 || name.length > 12) return { status: 400, body: { ok: false, error: '昵称需 2–12 个字' } };
    if (NAME_BAD.test(name)) return { status: 400, body: { ok: false, error: '昵称里不要带手机号、微信、宿舍等隐私信息' } };
    const pw = passwordProblem(body.password);
    if (pw) return { status: 400, body: { ok: false, error: pw } };
    if (!body.agree) return { status: 400, body: { ok: false, error: '请先阅读并同意使用说明' } };
    const ip = ipOf(req), t0 = now(), rg = regs.get(ip);
    if (rg && rg.until > t0 && rg.n >= REG_MAX_PER_IP) return { status: 429, body: { ok: false, error: '注册太频繁，请稍后再试' } };
    if (!rg || rg.until <= t0) regs.set(ip, { n: 1, until: t0 + REG_WINDOW_MS }); else rg.n++;
    const profile = {
      building: W.BUILDINGS[body.building] ? body.building : '东区 3 栋',
      major: String(body.major || '同学').replace(NAME_BAD, '').slice(0, 16) || '同学',
      persona: ['gentle', 'lively', 'calm'].includes(body.persona) ? body.persona : 'gentle'
    };
    const t = now();
    db.run('INSERT INTO users (id, name, role, kind, status, pass_hash, profile, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, name, 'student', 'registered', 'active', hashPassword(body.password), JSON.stringify(profile), t, t);
    const u = getUser(id);
    startSession(res, u, req);
    return { status: 200, body: { ok: true, user: pub(u) }, user: u, profile: Object.assign({ id, name }, profile) };
  }

  function changePassword(user, body) {
    if (!verifyPassword(body.old, user.pass_hash)) return { status: 400, body: { ok: false, error: '原密码不对' } };
    const pw = passwordProblem(body.password);
    if (pw) return { status: 400, body: { ok: false, error: pw } };
    db.run('UPDATE users SET pass_hash = ?, updated_at = ? WHERE id = ?', hashPassword(body.password), now(), user.id);
    return { status: 200, body: { ok: true } };
  }

  function setPassword(id, pw) {
    const bad = passwordProblem(pw);
    if (bad) return bad;
    db.run('UPDATE users SET pass_hash = ?, updated_at = ? WHERE id = ?', hashPassword(pw), now(), id);
    revokeAll(id);
    return null;
  }
  function setStatus(id, status, reason) {
    db.run('UPDATE users SET status = ?, ban_reason = ?, updated_at = ? WHERE id = ?', status, status === 'banned' ? String(reason || '').slice(0, 60) : null, now(), id);
    if (status === 'banned') revokeAll(id);
  }

  return {
    COOKIE, demo, seed, registeredProfiles, getUser, pub, identify, canActAs, login, demoLogin, register, endSession,
    changePassword, setPassword, setStatus, revokeAll, ipOf, passwordProblem,
    activeSessions: () => Number(db.get('SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?', now()).n)
  };
}

module.exports = { createAuth, hashPassword, verifyPassword, parseCookies, passwordProblem };
