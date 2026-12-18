/*
 * 存储适配器：localStorage 单键快照 + 写锁（Web Locks 可用时跨标签串行）+ 版本校验。
 * 只读写本作品自己的键，重置不会碰浏览器里的其他数据。
 */
(function (root) {
  'use strict';
  var E = root.Escrow;
  var KEY = 'saig13-escrow/v1/snapshot';
  var UI_KEY = 'saig13-escrow/v1/ui';
  var LOCK = 'saig13-escrow-write';

  var state = { snapshot: null, error: null, listeners: [] };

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
      var fresh = E.createSnapshot(Date.now());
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
    return withLock(function () {
      var prev = state.snapshot;
      var fresh = E.createSnapshot(Date.now(), { roundNo: prev ? prev.roundNo + 1 : 1 });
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
    if (ev.key !== KEY) return;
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

  root.Store = {
    KEY: KEY,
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
