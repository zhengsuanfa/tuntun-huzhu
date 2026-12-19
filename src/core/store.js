/*
 * 存储适配器：localStorage 单键快照 + 写锁（Web Locks 可用时跨标签串行）+ 版本校验。
 * 只读写本作品自己的键，重置不会碰浏览器里的其他数据。
 * 服务模式（npm start）：Store.useServer() 后改由服务端数据库保存快照，动账走 /api/escrow/transact，
 *   服务端同样用 Escrow.apply 记账，余额就是同学在互助平台上的真实余额（和互助单同一本账），
 *   操作人 = 本页的账号（TT.deskMe()：手机主人或人工复核员），服务端按会话再核一次。
 * 单机兜底（file:// 或纯静态服务器，没有账本服务）：快照自带全体同学账户（每人开户 100.00），只在本浏览器里记账。
 */
(function (root) {
  'use strict';
  var E = root.Escrow;
  var KEY = 'saig13-escrow/v1/snapshot';
  var UI_KEY = 'saig13-escrow/v1/ui';
  var LOCK = 'saig13-escrow-write';

  var state = { snapshot: null, error: null, listeners: [] };
  var server = null; // 服务模式：{ loading, actor, fixedActor, canAct, demo, needAdmin }
  function deskMe() { return root.TT && typeof root.TT.deskMe === 'function' ? root.TT.deskMe() : ''; }
  // 单机兜底的开户：名单里每位同学 100.00（和互助平台开户额一致）
  function localAccounts() {
    var a = {};
    ((root.TTWorld && root.TTWorld.CLASSMATES) || []).forEach(function (c) { a[c.id] = 10000; });
    if (!Object.keys(a).length) return E.clone(E.INITIAL);
    return a;
  }
  // 快照「看起来变了」：版本、轮次或任何真实余额变了都算（互助单、借送也会改余额）
  function sig(s) { return s ? s.round + ':' + s.version + ':' + JSON.stringify(s.accounts) : ''; }

  function storageOk() {
    try {
      var k = KEY + '/probe';
      root.localStorage.setItem(k, '1');
      root.localStorage.removeItem(k);
      return true;
    } catch (e) {
      return false;
    }
  }

  function readRaw() {
    var raw = root.localStorage.getItem(KEY);
    if (raw === null) return { empty: true };
    var obj;
    try {
      obj = JSON.parse(raw);
    } catch (e) {
      return { error: '快照无法解析（JSON 损坏）' };
    }
    var v = E.validateSnapshot(obj);
    if (!v.ok) return { error: v.error };
    return { snapshot: obj };
  }

  function write(snap) {
    var text = JSON.stringify(snap);
    root.localStorage.setItem(KEY, text);
    // 回读确认，避免“假成功”
    if (root.localStorage.getItem(KEY) !== text) throw new Error('写入后回读不一致');
  }

  function load() {
    if (server) { if (!state.snapshot) refresh(); return state; }
    if (!storageOk()) {
      state.error = '浏览器禁止本地存储，无法保存沙盒数据（请勿使用无痕/禁用存储模式）';
      state.snapshot = null;
      return state;
    }
    var r = readRaw();
    if (r.error) {
      state.error = r.error;
      state.snapshot = null;
    } else if (r.empty) {
      var fresh = E.createSnapshot(Date.now(), { accounts: localAccounts() });
      try {
        write(fresh);
        state.snapshot = fresh;
        state.error = null;
      } catch (e) {
        state.error = '初始化存储失败：' + e.message;
      }
    } else {
      state.snapshot = r.snapshot;
      state.error = null;
    }
    return state;
  }

  function emit(info) {
    state.listeners.forEach(function (fn) {
      try { fn(state, info || {}); } catch (e) { console.error(e); }
    });
  }

  function withLock(fn) {
    if (root.navigator && root.navigator.locks && typeof root.navigator.locks.request === 'function') {
      return root.navigator.locks.request(LOCK, { mode: 'exclusive' }, function () { return fn(); });
    }
    return Promise.resolve().then(fn);
  }

  // 一次事务：锁内读取最新快照 → 业务 apply → 写入 → 回读确认；失败保留旧状态。
  function transact(cmd) {
    if (server) return remoteTransact(cmd);
    return withLock(function () {
      var latest = readRaw();
      if (latest.error || latest.empty) {
        state.error = latest.error || '沙盒数据丢失，请重置演示';
        state.snapshot = null;
        emit({ fatal: true });
        return { ok: false, error: { code: 'CORRUPT', message: '快照异常，已停止动账：' + state.error } };
      }
      var cur = latest.snapshot;
      var res;
      try {
        res = E.apply(cur, cmd, Date.now());
      } catch (e) {
        return { ok: false, error: { code: 'INTEGRITY', message: e.message } };
      }
      if (res.changed) {
        try {
          write(res.snapshot);
        } catch (e) {
          state.snapshot = cur;
          emit({});
          return { ok: false, error: { code: 'PERSIST', message: '保存失败，未做任何变动：' + e.message } };
        }
      }
      var versionMoved = !state.snapshot || state.snapshot.version !== res.snapshot.version || state.snapshot.round !== res.snapshot.round;
      state.snapshot = res.snapshot;
      state.error = null;
      if (res.changed || versionMoved) emit({ settled: res.settled || [] });
      return res;
    });
  }

  function reset() {
    if (server) {
      return post('/api/escrow/reset', {}).then(function (r) {
        if (r.ok && r.snapshot) { state.snapshot = r.snapshot; state.error = null; emit({ reset: true }); }
        return r.ok ? { ok: true } : { ok: false, error: { code: 'REMOTE', message: r.error || '重置失败' } };
      });
    }
    return withLock(function () {
      var prev = state.snapshot;
      var fresh = E.createSnapshot(Date.now(), { roundNo: prev ? prev.roundNo + 1 : 1, accounts: localAccounts() });
      try {
        write(fresh);
      } catch (e) {
        return { ok: false, error: { code: 'PERSIST', message: '重置失败：' + e.message } };
      }
      state.snapshot = fresh;
      state.error = null;
      emit({ reset: true });
      return { ok: true };
    });
  }

  // 损坏时给出可导出的原文，便于排查；不静默清空
  function rawText() {
    try { return root.localStorage.getItem(KEY) || ''; } catch (e) { return ''; }
  }

  function subscribe(fn) {
    state.listeners.push(fn);
  }

  // 其他标签页写入后同步
  root.addEventListener('storage', function (ev) {
    if (server || ev.key !== KEY) return;
    var r = readRaw();
    if (r.error) {
      state.error = r.error;
      state.snapshot = null;
      emit({ fatal: true, external: true });
      return;
    }
    if (r.snapshot) {
      state.snapshot = r.snapshot;
      state.error = null;
      emit({ external: true });
    }
  });

  function loadUi() {
    try { return JSON.parse(root.localStorage.getItem(UI_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function saveUi(obj) {
    try { root.localStorage.setItem(UI_KEY, JSON.stringify(obj)); } catch (e) { /* UI 偏好丢失可接受 */ }
  }

  /* ---------- 服务模式 ---------- */
  function post(url, body) {
    return root.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: '服务返回异常（' + r.status + '）' }; }); })
      .catch(function () { return { ok: false, error: '连接服务端失败' }; });
  }
  function applyServerInfo(j) {
    server.actor = j.actor || null;
    server.fixedActor = !!j.fixedActor;
    server.canAct = j.canAct !== false;
    server.demo = j.demo !== false;
    server.denied = j.canAct === false ? (j.error || '无权操作') : null;
    server.needAdmin = !!j.needAdmin;
  }
  function refresh() {
    if (!server) return Promise.resolve(state);
    var who = deskMe();
    return root.fetch('/api/escrow/state' + (who ? '?as=' + encodeURIComponent(who) : ''), { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        server.loading = false;
        if (!j || !j.ok || !j.snapshot) { state.error = (j && j.error) || '服务端没有返回担保台数据'; state.snapshot = null; emit({ fatal: true }); return state; }
        var v = E.validateSnapshot(j.snapshot);
        if (!v.ok) { state.error = v.error; state.snapshot = null; emit({ fatal: true }); return state; }
        var was = server.actor + ':' + server.canAct;
        applyServerInfo(j);
        var moved = sig(state.snapshot) !== sig(j.snapshot) || was !== server.actor + ':' + server.canAct;
        state.snapshot = j.snapshot; state.error = null;
        if (moved) emit({ external: true });
        return state;
      })
      .catch(function () { server.loading = false; return state; });
  }
  function remoteTransact(cmd) {
    return post('/api/escrow/transact', { cmd: cmd }).then(function (r) {
      if (r.snapshot) {
        var moved = sig(state.snapshot) !== sig(r.snapshot);
        state.snapshot = r.snapshot; state.error = null;
        if (moved) emit({ settled: r.settled || [] });
      }
      if (r.actor) server.actor = r.actor;
      var err = r.error ? (typeof r.error === 'string' ? { code: 'REMOTE', message: r.error } : r.error) : null;
      return { ok: !!r.ok, duplicate: !!r.duplicate, result: r.result || null, error: err, settled: r.settled || [], snapshot: state.snapshot, changed: !!r.ok };
    });
  }
  /** 切到服务模式（client.js 连上服务端后调用） */
  function useServer() {
    if (server) return;
    server = { loading: true, actor: null, fixedActor: false, canAct: true, demo: true, denied: null, needAdmin: false };
    state.snapshot = null; state.error = null;
    refresh();
  }

  root.Store = {
    KEY: KEY,
    useServer: useServer,
    refresh: refresh,
    get server() { return server; },
    load: load,
    transact: transact,
    reset: reset,
    subscribe: subscribe,
    rawText: rawText,
    loadUi: loadUi,
    saveUi: saveUi,
    get snapshot() { return state.snapshot; },
    get error() { return state.error; },
    hasLocks: !!(root.navigator && root.navigator.locks)
  };
})(window);
