/* 豚豚 · A2A 客户端
   - 服务模式（npm start）：所有豚豚跑在本机服务端，多部手机/多个标签页共享同一校园（SSE 推送状态，POST 下发主人指令）
   - 单机模式（任意静态服务器）：在页面里跑同一个引擎，只有当前主人是真人，其他同学的主人由模拟决策（界面标「模拟同学」）
   - 线上静态版（Netlify）：单机模式 + /api/ai/* 云函数。探到模型已配置，豚豚对外说的话和问主人的话发出前
     由本页调用 /api/ai/tt-say 生成（和服务模式同一套提示词与校验）；没配置或失败就用模板原话，界面标「模板」
   两种模式共用 src/core/a2a.js，页面只调用 TT.hub 的方法 */
(function () {
  'use strict';
  var TT = window.TT = window.TT || {};
  var A = window.TTA2A;
  var KEY = 'tuntun/v1/a2a/state';
  var listeners = [];
  var core = null, es = null;

  var hub = {
    mode: 'local', ready: false, state: A.createState({ seed: 'tuntun-demo' }), rev: 0, online: [],
    ai: { configured: false },
    on: function (fn) { listeners.push(fn); },
    threads: function () { return A.threadsOf(hub.state, TT.me()); },
    asks: function () { return A.asksOf(hub.state, TT.me()); },
    reqs: function () { return A.reqsOf(hub.state, TT.me()); }, // 同学之间的请求：借 / 送积分、约见面、问位置
    req: function (id) { return (hub.state.reqs || {})[id] || null; },
    thread: function (id) { return hub.state.threads[id] || null; },
    visible: function (th) { return A.visibleLog(th, TT.me()); },
    balance: function (id) { return (hub.state.bal[id || TT.me()] || 0) / 100; },
    publish: function (task) { return cmd({ op: 'publish', task: task }); },
    request: function (req) { return cmd({ op: 'peer', req: req }); },
    answer: function (askId, v, note) { return cmd({ op: 'answer', ask: askId, answer: v, note: note || '' }); },
    act: function (tid, action, data) { return cmd({ op: 'act', tid: tid, action: action, data: data || {} }); },
    setRules: function (r) { return cmd({ op: 'rules', rules: r }); },
    simulate: function (owner, task) { return cmd({ op: 'simulate', as: owner, task: task }); },
    syncPrefs: syncPrefs,
    reset: function () {
      if (hub.mode === 'server') return post('/api/a2a/reset', {});
      core = makeCore(null); hub.state = core.state; persist(); changed();
      return Promise.resolve({ ok: true });
    }
  };
  TT.hub = hub;

  function changed() {
    hub.rev = hub.state.rev;
    listeners.forEach(function (fn) { try { fn(hub.state); } catch (e) { console.error(e); } });
    if (TT.refresh) TT.refresh();
  }
  function persist() { try { localStorage.setItem(KEY, JSON.stringify(core.state)); } catch (e) {} }
  function makeCore(saved) {
    var mine = function (id) { return id === TT.me(); };
    var c = A.createHub({ seed: 'tuntun-demo', state: saved || undefined, isHuman: mine, isOnline: mine, voice: voice.on });
    c.on(function () { persist(); if (voice.on) setTimeout(voicePump, 0); });
    return c;
  }

  /* ---------- 线上静态版：豚豚说的话发出前调用 /api/ai/tt-say 生成 ----------
   * 同时最多 2 句、单句 15 秒超时、同一句不重试；失败就用模板原话并标原因。
   * 429（同一网络调用太频繁）→ 按 Retry-After 暂停，期间的话用模板；额度用完 / 未配置 / 认证失败 → 本页停用，之后都用模板。 */
  var voice = { on: false, inflight: {}, n: 0, pausedUntil: 0, stopped: null, stats: { calls: 0, saig: 0, template: 0 } };
  var VOICE_MAX = 2, VOICE_TIMEOUT_MS = 15000;
  var VOICE_STOP = { QUOTA: 1, AUTH: 1, FORBIDDEN: 1, NOT_CONFIGURED: 1, DAILY_CAP: 1 };
  hub.voice = voice;
  function leaky(text) {
    var P = window.TTPrivacy;
    if (!P || !P.leaksFor) return false;
    return window.TTWorld.CLASSMATES.some(function (c) { return P.leaksFor(c.id, text).length > 0; });
  }
  function voiceDone(p, r) {
    if (!core) return;
    var out = core.voiced(p.tid, p.id, r, Date.now());
    if (!(out && out.ok)) return;
    if (r && r.text) voice.stats.saig++; else voice.stats.template++;
    hub.state = core.state; changed();
  }
  function voicePump() {
    if (!voice.on || !core) return;
    var list = core.pendingVoice().sort(function (a, b) { return a.id < b.id ? -1 : 1; });
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (voice.inflight[p.id]) continue;
      var why = voice.stopped || (Date.now() < voice.pausedUntil ? 'RATE_LIMIT' : leaky(p.text) ? 'PRIVACY' : null);
      if (why) { voiceDone(p, { why: why }); continue; }
      if (voice.n >= VOICE_MAX) continue;
      voiceRun(p);
    }
  }
  function voiceRun(p) {
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, VOICE_TIMEOUT_MS);
    voice.inflight[p.id] = true; voice.n++; voice.stats.calls++;
    fetch('/api/ai/tt-say', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl ? ctrl.signal : undefined,
      body: JSON.stringify({ text: p.text, type: p.type, persona: p.persona, body: p.body }) })
      .then(function (r) {
        var retry = Number(r.headers.get('retry-after')) || 0;
        return r.json().catch(function () { return null; }).then(function (j) { return { j: j, retry: retry }; });
      })
      .then(function (x) {
        var j = x.j;
        if (j && j.ok && j.text) return { text: j.text, model: j.model };
        var code = (j && j.error && j.error.code) || 'ERROR';
        if (code === 'RATE_LIMIT' || code === 'RATE_LIMIT_IP' || code === 'LOCAL_BUSY') voice.pausedUntil = Date.now() + Math.max(5, x.retry || 30) * 1000;
        if (VOICE_STOP[code] || (code === 'RATE_LIMIT_IP' && j.error.retryable === false)) voice.stopped = code;
        hub.aiStatus = { path: '/api/ai/tt-say', ok: false, code: code, message: (j && j.error && j.error.message) || '模型暂不可用', at: Date.now() };
        return { why: code };
      }, function () { return { why: ctrl && ctrl.signal.aborted ? 'TIMEOUT' : 'NETWORK' }; })
      .then(function (r) {
        clearTimeout(timer);
        delete voice.inflight[p.id]; voice.n--;
        voiceDone(p, r);
        voicePump();
      });
  }
  function voiceOn(on, why) {
    voice.on = !!on;
    if (core) core.setVoice(voice.on, why);
    if (voice.on) voicePump();
  }

  function post(url, body) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: '服务返回异常' }; }); })
      .catch(function () { return { ok: false, error: '连接本地服务失败' }; });
  }

  function cmd(c) {
    c.owner = TT.me();
    if (hub.mode === 'server') {
      return post('/api/a2a/cmd', c).then(function (res) {
        if (res && res.state) { hub.state = res.state; changed(); }
        return res;
      });
    }
    var now = Date.now(), res;
    if (c.op === 'publish') res = core.publish(c.owner, c.task, now);
    else if (c.op === 'peer') res = core.request(c.owner, c.req, now);
    else if (c.op === 'simulate') res = c.as !== c.owner ? core.publish(c.as, c.task, now, { sim: true }) : { ok: false, error: '不能模拟自己' };
    else if (c.op === 'answer') {
      var a = core.state.asks[c.ask];
      res = a && a.owner === c.owner ? core.answer(c.ask, c.answer, now, c.note) : { ok: false, error: '这不是你的决定' };
    } else if (c.op === 'act') res = core.act(c.owner, c.tid, c.action, c.data, now);
    else if (c.op === 'rules') { core.setRules(c.owner, c.rules); res = { ok: true }; }
    else if (c.op === 'prefs') { if (c.policy) core.setPolicy(c.owner, c.policy); if (c.persona) core.setPersona(c.owner, c.persona); res = { ok: true }; }
    hub.state = core.state; persist(); changed();
    if (res && res.thread) res = { ok: true, tid: res.thread.id };
    if (res && res.req) res = { ok: true, rid: res.req.id };
    return Promise.resolve(res || { ok: false, error: '未知操作' });
  }

  // 把 #12 授权设置、#16 性格设置、接单规则同步给豚豚引擎
  var lastPrefs = '';
  function syncPrefs() {
    var ctx = TT.ctx; if (!ctx) return;
    var me = TT.me();
    var policy = ctx.load('privacy/' + me, null), persona = ctx.load('persona/' + me, null), rules = ctx.load('rules/' + me, null);
    var sig = JSON.stringify([me, policy, persona, rules]);
    if (sig === lastPrefs) return;
    lastPrefs = sig;
    if (policy || persona) cmd({ op: 'prefs', policy: policy || undefined, persona: persona || undefined });
    if (rules) cmd({ op: 'rules', rules: rules });
  }

  TT.tick = function () {
    if (hub.mode !== 'local' || !core) return;
    if (core.tick(Date.now())) { hub.state = core.state; changed(); }
    if (voice.on) voicePump();
  };

  function startLocal() {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { saved = null; }
    if (saved && (saved.v !== 1 || !saved.threads)) saved = null;
    core = makeCore(saved);
    hub.mode = 'local'; hub.state = core.state; hub.ready = true;
    window.addEventListener('storage', function (e) {
      if (e.key !== KEY || !e.newValue) return;
      try { var st = JSON.parse(e.newValue); if (st.rev > core.state.rev) { core.load(st); hub.state = core.state; changed(); } } catch (err) {}
    });
    syncPrefs(); changed();
  }

  function startServer() {
    hub.mode = 'server';
    var me = TT.me();
    if (window.Store && window.Store.useServer) window.Store.useServer(); // #13 担保台改由服务端数据库记账
    var escrowV = null;
    // 收到的是原始 JSON 字符串，在本页解析（演示台里由父页面转发，避免跨页面对象）
    function onState(data) {
      try {
        var d = JSON.parse(data); if (d.owner && d.owner !== me) return;
        if (d.people) d.people.forEach(function (p) { window.TTWorld.addPerson(p); }); // 新注册同学的公开资料
        if (d.escrowV && d.escrowV !== escrowV) { if (escrowV !== null && window.Store && window.Store.refresh) window.Store.refresh(); escrowV = d.escrowV; }
        hub.state = d.state; hub.online = d.online || []; hub.ready = true; changed();
      } catch (err) {}
    }
    function onStatus(off) { hub.offline = off; if (off && TT.refresh) TT.refresh(); }
    // 嵌在演示台里：共用父页面的一条 SSE（浏览器对同一主机只给 6 条连接，三台手机各开一条会把图片请求卡住）
    var shared = null;
    try { if (window.parent !== window && window.parent.location.origin === location.origin && window.parent.TTShared) shared = window.parent.TTShared; } catch (err) { shared = null; }
    if (shared) {
      var unsub = shared.subscribe(me, onState, onStatus);
      window.addEventListener('pagehide', function () { unsub(); });
    } else {
      es = new EventSource('/api/a2a/stream?owner=' + encodeURIComponent(me));
      es.addEventListener('state', function (e) { onState(e.data); });
      es.onerror = function () { onStatus(true); };
      es.onopen = function () { onStatus(false); };
    }
    syncPrefs();
  }

  var HEALTH_WAIT_MS = 6000, REVIVE_EVERY_MS = 5000, RELOAD_KEY = 'tuntun/hub-revive';
  function health() { return fetch('/api/a2a/health', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }); }
  // 服务端暂时连不上（刚重启、浏览器连接被别的页面占满）而退回单机模式时：每 5 秒再探一次，
  // 服务端答上了就刷新一次，切回服务模式（接真实模型）。同一页面 1 分钟内最多刷新一次，防止来回刷。
  function revive() {
    var t = setInterval(function () {
      health().then(function (j) {
        if (!(j && j.ok)) return;
        clearInterval(t);
        var last = 0;
        try { last = Number(sessionStorage.getItem(RELOAD_KEY) || 0); } catch (e) { last = 0; }
        if (Date.now() - last < 60000) return;
        try { sessionStorage.setItem(RELOAD_KEY, String(Date.now())); } catch (e) {}
        location.reload();
      }).catch(function () {});
    }, REVIVE_EVERY_MS);
  }
  function goLocal(why) {
    hub.localWhy = why; // file | static | timeout | offline
    startLocal();
    if (why === 'timeout' || why === 'offline') revive();
    if (why === 'static') probeAi();
    else voiceOn(false, 'NO_SERVER'); // 没有服务端也没有云函数：豚豚的话只能用模板（界面标「模板」）
  }
  // 线上静态版（Netlify）：没有常驻服务端，但 /api/ai/* 由云函数提供 —— 探到已配置就让模型照常可用，豚豚的话也由模型生成
  function probeAi() {
    fetch('/api/ai/health', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!(j && j.ok && j.configured)) { voiceOn(false, 'NOT_CONFIGURED'); return; }
      hub.ai = j; hub.aiDirect = true;
      voiceOn(true);
      if (TT.render) TT.render();
    }).catch(function () { voiceOn(false, 'NO_SERVER'); });
  }

  /* ---------- 账号（服务模式）----------
   * TT.account = { ready, demo, user, profile, needLogin }
   *   登录的是同学（演示同学或注册同学）→ 本页的主人就是这个账号；
   *   演示模式未登录 → 沿用「切换演示主人」/ ?as= 的虚构身份；上线模式未登录 → 只能看登录页 */
  var account = TT.account = { ready: false, demo: true, user: null, profile: null, needLogin: false, server: false };
  function loadAccount() {
    return fetch('/api/auth/me', { cache: 'no-store', credentials: 'same-origin' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }).then(function (j) {
      account.ready = true; account.server = true;
      if (!j || !j.ok) return;
      account.demo = j.demo !== false;
      account.user = j.user;
      account.profile = j.profile;
      if (j.profile) window.TTWorld.addPerson(j.profile);
      var asFixed = document.documentElement.getAttribute('data-as');
      var student = j.user && j.user.role === 'student' && window.TTWorld.get(j.user.id);
      if (student && !(account.demo && asFixed)) { var id = j.user.id; TT.me = function () { return id; }; }
      account.needLogin = !account.demo && !student;
    });
  }
  TT.signOut = function () {
    return fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', credentials: 'same-origin' }).catch(function () {}).then(function () { location.hash = account.demo ? '/me' : '/login'; location.reload(); });
  };

  TT.initHub = function () {
    // file:// 或纯静态服务器 → 单机模式；本项目服务端 → 服务模式
    if (location.protocol === 'file:') return goLocal('file');
    var done = false;
    // 不要太快放弃：服务端刚重启或浏览器连接被占满时探测会慢，过早退回单机模式就接不上真实模型
    var timer = setTimeout(function () { if (!done) { done = true; goLocal('timeout'); } }, HEALTH_WAIT_MS);
    health().then(function (j) {
      if (done) return; done = true; clearTimeout(timer);
      if (!(j && j.ok)) return goLocal('static');
      hub.ai = j.ai || { configured: false };
      account.demo = j.demo !== false;
      loadAccount().then(function () {
        if (account.needLogin) { hub.mode = 'server'; hub.ready = true; if (TT.render) TT.render(); return; } // 上线模式未登录：不连状态流，只显示登录页
        // 担保台复核员（?as=reviewer）：不以任何同学身份连状态流（免得把某位同学算成在线），担保台自己每 2 秒拉取
        if (TT.reviewer) { hub.mode = 'server'; hub.ready = true; if (window.Store && window.Store.useServer) window.Store.useServer(); if (TT.render) TT.render(); return; }
        startServer();
        if (TT.render) TT.render();
      });
    }).catch(function () { if (!done) { done = true; clearTimeout(timer); goLocal('offline'); } });
  };
  // 模型为什么没用上（界面在「规则模板」旁边说明原因）
  hub.aiWhyNot = function () {
    if (hub.mode === 'local' && !hub.aiDirect) return hub.localWhy === 'file' ? '单机模式没有服务端，接不了模型' : hub.localWhy === 'static' ? '线上版的云函数没配置模型密钥（或没有云函数）' : '暂时没连上服务端，连上后会自动切回';
    if (!(hub.ai && hub.ai.configured)) return '服务端没配置模型密钥';
    var s = hub.aiStatus;
    if (s && !s.ok) return '模型这次没答上（' + String(s.message || s.code || '出错').slice(0, 24) + '）';
    return '';
  };
  window.addEventListener('hashchange', function () { syncPrefs(); });

  /* ---------- 真实模型（SAIG）：所有题共用 ----------
   * hub.aiOn()            服务模式且服务端已配置密钥
   * hub.aiCall(path, body) → Promise<结果对象 | null>；未配置、网络错误、校验不过都返回 null，调用方回落到规则/模板版本
   * hub.aiStatus          最近一次调用的状态 { path, ok, code, message, at }（界面可提示「模型暂不可用，已用规则版本」）
   */
  hub.aiOn = function () { return (hub.mode === 'server' || hub.aiDirect === true) && !!(hub.ai && hub.ai.configured); };
  hub.aiStatus = null;
  hub.aiCall = function (path, body) {
    if (!hub.aiOn()) return Promise.resolve(null);
    return post(path, body || {}).then(function (r) {
      var ok = !!(r && r.ok);
      hub.aiStatus = { path: path, ok: ok, code: ok ? null : (r && r.error && r.error.code) || 'ERROR', message: ok ? '' : (r && r.error && (r.error.message || r.error)) || '模型暂不可用', at: Date.now() };
      return ok ? r : null;
    });
  };

  // 主人对豚豚说的每一句话（可附照片）都交给模型理解：返回 { intent: task|ask|chat, reply, task, guessed, seen, model }；
  // 没配模型、网络错误或模型两次都没答好时返回 null —— 不用规则凑答案，界面如实告诉主人为什么。
  hub.understand = function (o) {
    o = o || {};
    return hub.aiCall('/api/ai/tt-understand', {
      text: o.text || '', image: o.image || undefined, history: o.history || [], draft: o.draft || undefined,
      persona: o.persona, owner: o.owner || TT.me(), now: o.now || Date.now()
    });
  };
  hub.chat = function (messages, persona) {
    return hub.aiCall('/api/ai/tt-reply', { messages: messages, persona: persona, owner: TT.me() }).then(function (r) { return r ? r.text : null; });
  };
})();
