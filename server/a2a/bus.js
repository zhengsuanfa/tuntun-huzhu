'use strict';
/*
 * 豚豚 A2A 总线（服务模式）：全校 24 只豚豚跑在同一个引擎里（src/core/a2a.js，与浏览器单机模式同一份代码）。
 *   GET  /api/a2a/health              服务模式探测 + 模型配置（不含密钥）
 *   GET  /api/a2a/stream?owner=<id>   SSE：推送该主人视角的状态（只含与 TA 有关的互助单/待决定事项）
 *   GET  /api/a2a/stream?owners=a,b,c&feed=1
 *                                     同一条 SSE 推多位主人（每位一条 event: state，带 owner 字段）+ 可选监视器 event: feed。
 *                                     演示台三台手机共用这一条：浏览器对同一主机最多 6 条 HTTP/1.1 连接，
 *                                     每台手机各开一条时再多开两个页面，图片和接口请求就会排队卡住。
 *   POST /api/a2a/cmd                 主人指令 {op: publish|peer|answer|act|rules|prefs|simulate, owner, ...}
 *   GET  /api/a2a/feed                SSE：演示台协议监视器（在线主人相关互助单的消息信封，不计为真人）
 *   POST /api/a2a/reset               重置演示数据（演示模式或管理员）
 * 身份：extra.authorize(req, owner) 决定能不能以某位主人的身份收状态、发指令（server/auth.js 的 canActAs）；
 *       平台介入（admin）只走管理后台接口；人工复核裁决（resolve）上线模式只走管理后台，演示模式保留小程序里的「人工复核（演示）」按钮。
 * 持久化：opts.store（server/db/hubstore.js）——启动时从数据库恢复引擎状态，之后每次变化写穿到数据库。
 * 有 SSE 连接的主人 = 真人（豚豚遇到花积分/见面/透露位置会等 TA 决定）；其余同学的主人由模拟决策。
 *
 * 豚豚说的话由模型生成（配置了模型密钥时，opts.ai = { client, config }）：
 *   引擎（opts.voice）把「在线真人看得到的、豚豚发出的」消息和问主人的话先标 pending、这单的时钟暂停；
 *   总线同步调用 server/ai/features/a2a.js 的 sayLine()（tt-say），按发送方豚豚的性格把事实骨架写成一句话，
 *   校验通过才发出并标 m.ai（来源 saig + 模型名）；失败就发出模板原话并标 m.tpl（原因），界面标「模板」。
 *   body / owner_ok / 账本永远不动。调用走共享限流器（和主人自己的请求同一个并发 / 排队上限）：
 *   - 同时最多 SAIG_SAY_INFLIGHT 句（默认 2）；按消息先后顺序生成（对话顺序不乱）；
 *   - 单句 SAIG_SAY_TIMEOUT_MS 超时（默认 15 秒），同一句话从不重试，超时 / 校验不过 / 出错 → 模板；
 *   - 原话含隐私字段 → 不发给模型，直接用模板；
 *   - 429 → 30 秒内的话都用模板；额度用尽 / 认证失败 / 无权限 → 停用到服务重启（之后全部用模板，界面如实标注）。
 *   没配置密钥时不生成，所有豚豚的话都是模板并标「模板」。
 */
const A = require('../../src/core/a2a.js');
const W = require('../../src/core/world.js');
const Persona = require('../../src/core/persona.js');

const MAX_BODY = 64 * 1024;
const HUMAN_GRACE_MS = 20000; // 断线重连期间仍视为真人，避免刚好落到模拟决策
const posInt = (v, d) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : d);
// 创建总线时再读环境变量（server/index.js 先 require 本模块、后加载 .env）
const sayDefaults = (env = process.env) => ({
  maxInflight: posInt(env.SAIG_SAY_INFLIGHT, 2),
  timeoutMs: posInt(env.SAIG_SAY_TIMEOUT_MS, 15000),
  pauseMs: 30000,
  pumpMs: 250
});
const SAY_PAUSE = new Set(['RATE_LIMIT']);
const SAY_STOP = new Set(['QUOTA', 'AUTH', 'FORBIDDEN', 'NOT_CONFIGURED']);
const seqOf = (id) => Number(String(id).slice(2)) || 0;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const ctype = String(req.headers['content-type'] || '').toLowerCase();
    if (!ctype.startsWith('application/json')) return reject(Object.assign(new Error('需要 application/json'), { status: 415 }));
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('x');
        resolve(v);
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { status: 400 }));
      }
    });
    req.on('error', () => reject(Object.assign(new Error('连接中断'), { status: 400 })));
  });
}

function send(res, status, obj) {
  if (res.headersSent) return;
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

/** 某位主人能看到的状态：只含与 TA 相关的互助单（消息按 visibleLog 过滤）、TA 自己的待决定事项与设置 */
function viewFor(core, owner) {
  const s = core.state;
  const threads = {};
  const order = [];
  A.threadsOf(s, owner).forEach((th) => {
    // voicing：这单有话还在等模型生成（界面显示「豚豚正在请 SAIG 组织语言」）
    const copy = Object.assign({}, th, { log: A.visibleLog(th, owner), voicing: th.log.some((m) => m.pending) });
    threads[th.id] = copy;
    order.push(th.id);
  });
  // 同学之间的请求（借 / 送积分、约见面、问位置）：只给发起方和对方看，各自只看到自己豚豚收发的消息
  const reqs = {};
  const rorder = [];
  A.reqsOf(s, owner).forEach((r) => { reqs[r.id] = Object.assign({}, r, { log: A.visibleLog(r, owner), voicing: r.log.some((m) => m.pending) }); rorder.push(r.id); });
  const asks = {};
  Object.keys(s.asks).forEach((k) => {
    const a = s.asks[k];
    if (a.owner === owner || (threads[a.tid] && a.status !== 'open')) asks[k] = a;
  });
  const ledger = s.ledger.filter((e) => e.from === owner || e.to === owner || threads[e.tid]);
  const sum = Object.keys(s.bal).reduce((n, k) => n + s.bal[k], 0);
  return {
    v: s.v, seed: s.seed, rev: s.rev, seq: s.seq, tseq: s.tseq,
    threads, order, reqs, rorder, asks, queue: [], bal: s.bal, escrow: s.escrow, desk: s.desk || 0, ledger,
    rules: s.rules[owner] ? { [owner]: s.rules[owner] } : {},
    policy: s.policy[owner] ? { [owner]: s.policy[owner] } : {},
    persona: s.persona, live: s.live,
    recon: Object.assign(core.reconcile(), { sum })
  };
}

function createBus(opts = {}) {
  const log = opts.log || (() => {});
  const now = opts.now || (() => Date.now());
  const clients = new Set(); // {owners: [id...], feed: bool, res}
  const feeds = new Set(); // 演示台监视器
  const lastSeen = {}; // owner -> ts（断线宽限）
  const simulate = () => (typeof opts.simulate === 'function' ? opts.simulate() : opts.simulate !== false);
  // 此刻开着页面（或刚断线、在重连宽限内）的主人：派单时优先问 TA
  const isOnline = (id) => {
    for (const c of clients) if (c.owners.includes(id)) return true;
    return !!(lastSeen[id] && now() - lastSeen[id] < HUMAN_GRACE_MS);
  };
  const isHuman = (id) => {
    const p = W.get(id);
    if (p && p.registered) return true; // 注册的真实同学从不被模拟：要主人决定的事一直等 TA 上线处理
    if (!simulate()) return true; // 关闭模拟：所有人都等主人亲自决定
    return isOnline(id);
  };
  const store = opts.store || null;
  function freshCore(state) {
    const h = A.createHub({ seed: 'tuntun-demo', isHuman, isOnline, timing: opts.timing, state: state || undefined, voice: !!(opts.ai && opts.ai.client) });
    W.CLASSMATES.forEach((c) => h.addPerson(c.id)); // 每位同学（含注册的）都有账户
    if (!h.voice) h.setVoice(false, 'NOT_CONFIGURED'); // 上次配置了模型、这次没有：存档里还在等的话直接用模板
    return h;
  }
  let core = freshCore(store ? store.load() : null);
  let pending = null;
  let dirRev = 1; // 注册同学目录的版本：变了就随状态把公开资料推给浏览器
  const escrowV = typeof opts.escrowVersion === 'function' ? opts.escrowVersion : () => null;
  /* ---------- 持久化：变化后 60ms 内合并写一次 ---------- */
  let saveTimer = null;
  function persistNow() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (!store) return;
    try { store.save(core.state, now()); } catch (e) { log(`[db] 写入失败：${e && e.message}`); }
  }
  function persistSoon() {
    if (!store || saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; persistNow(); }, 60);
  }
  const people = () => W.CLASSMATES.filter((c) => c.registered).map(W.publicProfile);

  function online() {
    const seen = new Set();
    for (const c of clients) c.owners.forEach((o) => seen.add(o));
    return Array.from(seen);
  }
  function push(c) {
    if (c.res.writableEnded || c.res.destroyed) return;
    const on = online();
    const dir = c.dirRev !== dirRev ? people() : undefined; // 注册同学目录只在变化时带上
    c.dirRev = dirRev;
    const ev = escrowV();
    // owner 放在第一个字段：演示台父页面只用正则取出 owner 分发，原始字符串交给各手机自己解析
    c.owners.forEach((o) => c.res.write(`event: state\ndata: ${JSON.stringify({ owner: o, state: viewFor(core, o), online: on, people: dir, escrowV: ev })}\n\n`));
    if (c.feed) pushFeed(c.res);
  }
  function feedData() {
    const s = core.state;
    const who = new Set(online().concat(W.ONLINE));
    const msgs = [];
    s.order.map((id) => s.threads[id]).concat((s.rorder || []).map((id) => s.reqs[id])).forEach((th) => {
      if (!(who.has(th.requester) || who.has(th.provider) || th.asked.some((x) => who.has(x)))) return;
      th.log.forEach((m) => msgs.push({ id: m.id, ts: m.ts, thread: m.thread, type: m.type, from: m.from, to: m.to, text: m.text, owner_ok: m.owner_ok ? m.owner_ok.decision : null }));
    });
    msgs.sort((a, b) => (a.id < b.id ? -1 : 1));
    const threads = s.order.slice(-6).map((id) => {
      const th = s.threads[id];
      return { id, title: th.task.title, requester: th.requester, provider: th.provider || null, status: A.statusOf(th).label, round: th.round || 0 };
    });
    return { msgs: msgs.slice(-120), threads, online: online(), recon: core.reconcile(), protocol: A.V };
  }
  function pushFeed(res) {
    if (!res.writableEnded && !res.destroyed) res.write(`event: feed\ndata: ${JSON.stringify(feedData())}\n\n`);
  }
  function broadcast() {
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      for (const c of clients) push(c);
      for (const f of feeds) pushFeed(f);
    }, 40);
  }
  /* ---------- 豚豚说的话：发出前同步交给模型（tt-say） ---------- */
  const ai = opts.ai && opts.ai.client ? opts.ai : null;
  const Say = ai ? require('../ai/features/a2a.js') : null;
  const kit = ai ? require('../ai/kit.js') : null;
  const SC = Object.assign(sayDefaults(), opts.say || {});
  const say = {
    gen: 0, inflight: new Map(), pausedUntil: 0, stopped: null,
    stats: { calls: 0, saig: 0, template: 0, rejected: 0, failed: 0, timeout: 0, skipped: 0 }
  };
  function sayDone(p, r) {
    const out = core.voiced(p.tid, p.id, r, now());
    if (r && r.text) say.stats.saig++;
    else say.stats.template++;
    return out;
  }
  function sayPump() {
    if (!ai || closed) return;
    const list = core.pendingVoice().sort((a, b) => seqOf(a.id) - seqOf(b.id)); // 按对话先后生成
    const t = now();
    for (const p of list) {
      if (say.inflight.has(p.id)) continue;
      // 停用 / 暂停 / 原话含隐私：这句直接用模板（不发给模型）
      const why = say.stopped || (t < say.pausedUntil ? 'RATE_LIMIT' : kit.leaks(p.text).length ? 'PRIVACY' : p.text.length > Say.MAX_SAY ? 'TOO_LONG' : null);
      if (why) { say.stats.skipped++; sayDone(p, { why }); continue; }
      if (say.inflight.size >= SC.maxInflight) continue;
      sayRun(p);
    }
  }
  async function sayRun(p) {
    const ctrl = new AbortController();
    const gen = say.gen;
    say.inflight.set(p.id, ctrl);
    say.stats.calls++;
    let res = null;
    try {
      const r = await Say.sayLine(ai.client, {
        persona: p.persona, type: p.type, text: p.text,
        numbers: Say.bodyNumbers(p.body), signal: ctrl.signal, timeoutMs: SC.timeoutMs
      });
      res = { text: r.text, model: r.model };
    } catch (e) {
      const code = (e && e.code) || 'INTERNAL';
      if (code === 'BAD_OUTPUT') say.stats.rejected++;
      else if (code === 'TIMEOUT') say.stats.timeout++;
      else say.stats.failed++;
      if (SAY_PAUSE.has(code)) say.pausedUntil = now() + SC.pauseMs;
      if (SAY_STOP.has(code)) say.stopped = code;
      res = { why: code };
      if (code !== 'ABORTED') log(`[a2a] 豚豚这句话用了模板：${code}${e && e.detail ? ' ' + e.detail : ''}${SAY_PAUSE.has(code) ? '（' + Math.round(SC.pauseMs / 1000) + ' 秒内都用模板）' : SAY_STOP.has(code) ? '（停用到服务重启）' : ''}`);
    } finally {
      say.inflight.delete(p.id);
    }
    if (gen !== say.gen || closed) return; // 演示数据已重置
    sayDone(p, res);
  }
  function sayReset() {
    say.gen++;
    for (const c of say.inflight.values()) c.abort();
    say.inflight.clear();
  }
  function sayStats() {
    const t = now();
    return Object.assign({ enabled: !!ai, mode: 'sync', inflight: say.inflight.size, waiting: ai ? core.pendingVoice().length : 0, paused: t < say.pausedUntil, stopped: say.stopped, timeoutMs: SC.timeoutMs, maxInflight: SC.maxInflight }, say.stats);
  }
  let closed = false;
  const sayTimer = ai ? setInterval(sayPump, SC.pumpMs) : null;
  if (sayTimer && sayTimer.unref) sayTimer.unref();

  function wire() { core.on(() => { persistSoon(); broadcast(); if (ai) setImmediate(() => { try { sayPump(); } catch (e) { log(`[a2a] 豚豚说话排队出错：${e && e.message}`); } }); }); }
  wire();
  persistNow(); // 首次启动：把初始状态写进数据库

  const timer = setInterval(() => {
    try { core.tick(now()); } catch (e) { log(`[a2a] tick 出错：${e && e.message}`); }
  }, opts.tickMs || 200);
  if (timer.unref) timer.unref();
  const ping = setInterval(() => {
    for (const c of clients) if (!c.res.writableEnded) c.res.write(': ping\n\n');
    for (const f of feeds) if (!f.writableEnded) f.write(': ping\n\n');
  }, 15000);
  if (ping.unref) ping.unref();

  function command(c) {
    const owner = c.owner;
    const t = now();
    if (!W.get(owner)) return { ok: false, error: '未知主人' };
    switch (c.op) {
      case 'publish': return core.publish(owner, c.task || {}, t);
      case 'simulate':
        if (!W.get(c.as) || c.as === owner) return { ok: false, error: '模拟发单的同学不合法' };
        return core.publish(c.as, c.task || {}, t, { sim: true });
      case 'answer': {
        const a = core.state.asks[c.ask];
        if (!a || a.owner !== owner) return { ok: false, error: '这不是你的决定' };
        return core.answer(c.ask, c.answer === 'yes' ? 'yes' : c.answer === 'no' ? 'no' : String(c.answer || ''), t, String(c.note || '').slice(0, 60));
      }
      case 'peer': return core.request(owner, c.req || {}, t);
      case 'act': return core.act(owner, String(c.tid || ''), String(c.action || ''), c.data || {}, t);
      case 'rules': core.setRules(owner, c.rules || {}); return { ok: true };
      case 'prefs':
        if (c.persona && !Persona.IDS.includes(c.persona)) return { ok: false, error: '没有这种豚豚性格' };
        if (c.policy) core.setPolicy(owner, c.policy);
        if (c.persona) core.setPersona(owner, c.persona);
        return { ok: true };
      default: return { ok: false, error: '未知操作' };
    }
  }

  async function handle(req, res, pathname, extra = {}) {
    const url = new URL(req.url, 'http://x');
    const authorize = extra.authorize || (() => ({ ok: true }));
    const demo = extra.demo !== false;
    const isAdmin = extra.isAdmin || (() => false);
    if (pathname === '/api/a2a/health' && (req.method === 'GET' || req.method === 'HEAD')) {
      return send(res, 200, { ok: true, mode: 'server', protocol: A.V, demo, db: !!store, online: online(), ai: extra.ai || { configured: false }, ttSay: sayStats() });
    }
    if (pathname === '/api/a2a/stream' && req.method === 'GET') {
      const raw = (url.searchParams.get('owners') || url.searchParams.get('owner') || '').split(',').map((x) => x.trim()).filter(Boolean);
      const owners = Array.from(new Set(raw));
      const feed = url.searchParams.get('feed') === '1';
      if (owners.length > 8) return send(res, 400, { ok: false, error: '一条连接最多 8 位主人' });
      if ((!owners.length && !feed) || owners.some((o) => !W.get(o))) return send(res, 400, { ok: false, error: '未知主人' });
      if (feed && !demo && !isAdmin(req)) return send(res, 403, { ok: false, error: '协议监视器只在演示模式或管理员可用' });
      for (const o of owners) {
        const a = authorize(req, o);
        if (!a.ok) return send(res, a.status || 403, { ok: false, error: a.error || '无权查看' });
      }
      if (owners.length > 1 && !demo) return send(res, 403, { ok: false, error: '一条连接只能看自己的账号' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
      res.write('retry: 1500\n\n');
      const c = { owners, feed, res };
      clients.add(c);
      owners.forEach((o) => { lastSeen[o] = now(); });
      push(c);
      broadcast(); // 在线名单变了
      req.on('close', () => {
        clients.delete(c);
        owners.forEach((o) => { lastSeen[o] = now(); });
        broadcast();
      });
      return;
    }
    if (pathname === '/api/a2a/feed' && req.method === 'GET') {
      if (!demo && !isAdmin(req)) return send(res, 403, { ok: false, error: '协议监视器只在演示模式或管理员可用' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
      res.write('retry: 1500\n\n');
      feeds.add(res);
      pushFeed(res);
      req.on('close', () => feeds.delete(res));
      return;
    }
    if (pathname === '/api/a2a/cmd' && req.method === 'POST') {
      let body;
      try { body = await readBody(req); } catch (e) { return send(res, e.status || 400, { ok: false, error: e.message }); }
      const who = authorize(req, String(body.owner || ''));
      if (!who.ok) return send(res, who.status || 403, { ok: false, error: who.error || '无权操作' });
      if (body.op === 'act' && body.action === 'admin') return send(res, 403, { ok: false, error: '平台介入只能在管理后台操作' });
      if (body.op === 'act' && body.action === 'resolve') {
        if (!demo) return send(res, 403, { ok: false, error: '人工复核由平台管理员在管理后台处理' });
        body.data = { result: body.data && body.data.result === 'refund' ? 'refund' : 'release' }; // 演示模式的「人工复核（演示）」按钮：不接受自报的复核人和说明
      }
      if (body.op === 'simulate' && !demo) return send(res, 403, { ok: false, error: '模拟发单只在演示模式可用' });
      let out;
      try { out = command(body); } catch (e) {
        log(`[a2a] 指令出错：${e && e.message}`);
        out = { ok: false, error: '服务端处理失败' };
      }
      if (out && out.thread) out = { ok: true, tid: out.thread.id };
      if (out && out.req) out = { ok: true, rid: out.req.id };
      return send(res, 200, Object.assign({}, out, { state: viewFor(core, body.owner) }));
    }
    if (pathname === '/api/a2a/reset' && req.method === 'POST') {
      if (!demo && !isAdmin(req)) return send(res, 403, { ok: false, error: '重置演示数据需要管理员' });
      reset();
      if (extra.onReset) extra.onReset(req);
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { ok: false, error: '未找到' });
  }

  /** 重置 A2A 数据（演示重置 / 后台）：清库、重建引擎（banned 名单保留在账号表里，由调用方重新下发） */
  function reset() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (store) store.clear();
    core = freshCore(null);
    sayReset();
    wire();
    persistNow();
    // 担保台和互助单是同一本账：账本清空后担保台也开新一轮（否则旧单冻结的积分没有着落）
    if (typeof opts.onReset === 'function') { try { opts.onReset(); } catch (e) { log(`[a2a] 重置担保台失败：${e && e.message}`); } }
    broadcast();
  }

  return {
    handle,
    command,
    reset,
    flush: persistNow,
    /** 在调用方的数据库事务里立即写入（担保台动账与真实账本同一事务）：出错直接抛出 */
    saveNow() { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; } if (store) store.save(core.state, now()); },
    /** 注册了新同学：放进世界、开户，并把公开资料推给在线页面 */
    addPerson(profile) {
      const c = W.addPerson(profile);
      if (!c) return null;
      core.addPerson(c.id);
      dirRev++;
      broadcast();
      return c;
    },
    setBanned(id, on) { core.setBanned(id, on); },
    /** 后台操作：resolve（人工复核裁决）/ admin（平台介入：cancel、refund、release） */
    adminAct(tid, action, data) {
      if (action !== 'resolve' && action !== 'admin') return { ok: false, error: '不支持的后台操作' };
      return core.act('admin', String(tid || ''), action, data || {}, now());
    },
    notify: broadcast,
    get dirRev() { return dirRev; },
    get core() { return core; },
    viewFor: (owner) => viewFor(core, owner),
    online,
    feedData,
    sayStats,
    sayPump,
    close() {
      persistNow();
      closed = true;
      clearInterval(timer);
      clearInterval(ping);
      if (sayTimer) clearInterval(sayTimer);
      sayReset();
      for (const c of clients) c.res.end();
      for (const f of feeds) f.end();
      clients.clear();
      feeds.clear();
    }
  };
}

module.exports = { createBus, viewFor };
