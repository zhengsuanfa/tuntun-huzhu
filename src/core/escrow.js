/*
 * 豚豚互助 · 担保台 —— 纯业务核心（状态机 + 账本 + 限额 + 对账重放）
 * v2：任何同学账号都能下单（委托人）或接别人的单（跑腿人），复核员是平台管理员（reviewer）。
 *     服务模式下 accounts 是真实账本里每位同学的余额（每次动账前由服务端填入），
 *     book = { expect: 全校开户总额, other: 互助单担保中 }，对账核对「可用 + 担保台冻结 + 互助单担保 = 开户总额」。
 *     单机兜底（没有服务端）时 accounts 由页面给出，book.other = 0。
 * 浏览器（file:// 或 localhost）与 Node 测试共用同一份代码，无任何依赖。
 * 金额一律以整数“分”（0.01 积分）存储与计算。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Escrow = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SCHEMA_VERSION = 2;
  var APP_ID = 'saig13-escrow';
  var HARD_PER_ORDER = 5000; // 50.00 积分：沙盒单笔硬上限（题设默认 50）
  var DEFAULT_LIMITS = { perOrder: 5000, daily: 8000 };
  var INITIAL = { xiaohe: 10000, achuan: 2000 }; // 只用于纯函数测试的默认开户；服务模式用真实账本的余额
  var TIMEOUTS = [15, 30, 60];
  var MAX_TITLE = 30;
  var MAX_REASON = 200;
  var MAX_REQUESTS = 300;
  var TZ_OFFSET_MS = 8 * 3600 * 1000; // Asia/Shanghai，无夏令时

  // 平台身份；同学账号用自己的 id（委托人 = 下单的人，跑腿人 = 接单的人）
  var ROLES = {
    reviewer: { id: 'reviewer', name: '人工复核员', title: '复核员' },
    system: { id: 'system', name: '系统', title: '自动处理' }
  };
  function isAccount(s, id) { return typeof id === 'string' && !ROLES[id] && Object.prototype.hasOwnProperty.call(s.accounts, id) && Number.isSafeInteger(s.accounts[id]); }
  function sumAccounts(accts) { var n = 0; for (var k in accts) if (Object.prototype.hasOwnProperty.call(accts, k)) n += accts[k]; return n; }
  /** 某位同学在这一单里的身份：client 委托人 / runner 跑腿人 / null */
  function partyOf(order, id) { return !order ? null : order.client === id ? 'client' : order.runner && order.runner === id ? 'runner' : null; }

  var STATUS = {
    pending: { label: '待接单', tone: 'mint', open: true },
    delivering: { label: '配送中', tone: 'mint', open: true },
    confirming: { label: '待确认', tone: 'mint', open: true },
    disputed: { label: '待人工复核', tone: 'amber', open: true },
    released: { label: '已放款', tone: 'green', open: false },
    refunded: { label: '已退款', tone: 'blue', open: false }
  };

  function BizError(code, message, extra) {
    this.code = code;
    this.message = message;
    this.extra = extra || null;
  }

  function fail(code, message, extra) {
    throw new BizError(code, message, extra);
  }

  /* ---------- 金额 ---------- */

  // 严格十进制解析：拒绝空白、正负号、指数、NaN/Infinity、0、超过两位小数、超安全范围。
  function parseAmount(input, label) {
    label = label || '金额';
    if (input === null || input === undefined) return { ok: false, error: '请填写' + label };
    if (typeof input === 'number') return { ok: false, error: label + '必须以文本形式输入' };
    var s = String(input);
    if (s.length === 0) return { ok: false, error: '请填写' + label };
    if (/\s/.test(s)) return { ok: false, error: label + '不能包含空格' };
    if (/^[+-]/.test(s)) return { ok: false, error: label + '不能带正负号' };
    if (/[eE]/.test(s)) return { ok: false, error: label + '不支持科学计数法' };
    var m = /^(\d+)(?:\.(\d+))?$/.exec(s);
    if (!m) return { ok: false, error: label + '格式不正确，请输入如 12.00 的数字' };
    var intPart = m[1];
    var frac = m[2] === undefined ? '' : m[2];
    if (s.charAt(s.length - 1) === '.') return { ok: false, error: label + '格式不正确，请输入如 12.00 的数字' };
    if (frac.length > 2) return { ok: false, error: label + '最多两位小数（最小单位 0.01 积分）' };
    intPart = intPart.replace(/^0+(?=\d)/, '');
    if (intPart.length > 13) return { ok: false, error: label + '超出允许范围' };
    var cents = Number(intPart) * 100 + Number((frac + '00').slice(0, 2));
    if (!Number.isSafeInteger(cents)) return { ok: false, error: label + '超出允许范围' };
    if (cents <= 0) return { ok: false, error: label + '必须大于 0' };
    return { ok: true, value: cents };
  }

  function fmt(cents) {
    var neg = cents < 0;
    var v = Math.abs(cents);
    var str = Math.floor(v / 100) + '.' + String(v % 100).padStart(2, '0');
    return (neg ? '-' : '') + str;
  }

  /* ---------- 时间 ---------- */

  function dayKey(ms) {
    return new Date(ms + TZ_OFFSET_MS).toISOString().slice(0, 10);
  }

  function clock(ms) {
    return new Date(ms + TZ_OFFSET_MS).toISOString().slice(11, 19);
  }

  function stamp(ms) {
    var iso = new Date(ms + TZ_OFFSET_MS).toISOString();
    return iso.slice(5, 10) + ' ' + iso.slice(11, 19);
  }

  function secondsLeft(order, now) {
    if (!order || order.status !== 'pending') return 0;
    return Math.max(0, Math.ceil((order.deadline - now) / 1000));
  }

  /* ---------- 快照 ---------- */

  function randomId() {
    var bytes = [];
    var c = (typeof globalThis !== 'undefined' && globalThis.crypto) || null;
    if (c && typeof c.getRandomValues === 'function') {
      var arr = new Uint8Array(6);
      c.getRandomValues(arr);
      for (var i = 0; i < arr.length; i++) bytes.push(arr[i]);
    } else {
      for (var j = 0; j < 6; j++) bytes.push(Math.floor(Math.random() * 256));
    }
    return bytes.map(function (b) { return b.toString(36).padStart(2, '0'); }).join('').slice(0, 10).toUpperCase();
  }

  /**
   * opts.accounts：{ id: 分 }，服务模式传真实账本余额；不传时用 INITIAL（纯函数测试）
   * opts.book：{ expect, other }，不传时 expect = 账户合计、other = 0
   */
  function createSnapshot(now, opts) {
    opts = opts || {};
    var accts = clone(opts.accounts || INITIAL);
    return {
      schemaVersion: SCHEMA_VERSION,
      app: APP_ID,
      round: opts.round || ('R' + randomId()),
      roundNo: opts.roundNo || 1,
      version: 0,
      seq: 0,
      orderSeq: 0,
      createdAt: now,
      accounts: accts,
      // 单机（没有真实账本）：记下开户余额，对账时逐账户重放；服务模式由真实账本逐账户重放（book.replayBad）
      book: opts.book ? bookOf(opts.book, accts) : Object.assign(bookOf(null, accts), { initial: clone(accts) }),
      limits: { perOrder: DEFAULT_LIMITS.perOrder, daily: DEFAULT_LIMITS.daily, updatedAt: now },
      userLimits: {},
      orders: {},
      orderIds: [],
      tx: [],
      events: [],
      requests: {},
      requestOrder: []
    };
  }

  function clone(s) {
    return JSON.parse(JSON.stringify(s));
  }
  function bookOf(b, accts) {
    b = b || {};
    var other = Number.isSafeInteger(b.other) && b.other >= 0 ? b.other : 0;
    var out = { expect: Number.isSafeInteger(b.expect) ? b.expect : sumAccounts(accts) + other, other: other };
    if (b.initial) out.initial = b.initial;
    if (Array.isArray(b.replayBad)) out.replayBad = b.replayBad.slice(0, 50);
    return out;
  }
  /** 换上最新的真实余额与全校总账（不改版本号）：服务端每次动账、每次下发快照前调用 */
  function withBook(s, accounts, book) {
    var out = clone(s);
    out.accounts = clone(accounts);
    var frozen = 0;
    for (var i = 0; i < out.orderIds.length; i++) frozen += out.orders[out.orderIds[i]].frozen;
    out.book = bookOf(book, out.accounts);
    if (!book || !Number.isSafeInteger(book.expect)) out.book.expect = sumAccounts(out.accounts) + frozen + out.book.other;
    return out;
  }

  function nextSeq(s) {
    s.seq += 1;
    return s.seq;
  }

  function addEvent(s, now, orderId, type, actor, detail) {
    var seq = nextSeq(s);
    var ev = { id: s.round + '-E' + String(seq).padStart(5, '0'), seq: seq, at: now, orderId: orderId || null, type: type, actor: actor, detail: detail || {} };
    s.events.push(ev);
    return ev;
  }

  function moveFunds(s, now, kind, order, actor, reason) {
    var amount = order.amount;
    var from, to;
    if (kind === 'freeze') {
      var src = order.client;
      if (!isAccount(s, src)) fail('NO_ACCOUNT', '委托人账户不存在');
      from = { account: src, before: s.accounts[src] };
      to = { account: 'order:' + order.id, before: order.frozen };
      s.accounts[src] -= amount;
      order.frozen += amount;
      from.after = s.accounts[src];
      to.after = order.frozen;
    } else {
      var dest = kind === 'release' ? order.runner : order.client;
      if (!isAccount(s, dest)) fail('NO_ACCOUNT', (kind === 'release' ? '跑腿人' : '委托人') + '账户不存在');
      from = { account: 'order:' + order.id, before: order.frozen };
      to = { account: dest, before: s.accounts[dest] };
      order.frozen -= amount;
      s.accounts[dest] += amount;
      from.after = order.frozen;
      to.after = s.accounts[dest];
    }
    if (from.after < 0 || to.after < 0) fail('NEGATIVE', '余额不足，已阻止本次变动');
    var seq = nextSeq(s);
    var tx = {
      id: s.round + '-T' + String(seq).padStart(5, '0'),
      seq: seq,
      at: now,
      orderId: order.id,
      kind: kind,
      amount: amount,
      actor: actor,
      from: from,
      to: to,
      reason: reason
    };
    s.tx.push(tx);
    return tx;
  }

  /* ---------- 限额 ---------- */

  /** 某位同学的限额：自己设过就用自己的，否则用平台默认 */
  function limitsOf(s, id) {
    var u = id && s.userLimits && s.userLimits[id];
    return u ? { perOrder: u.perOrder, daily: u.daily, updatedAt: u.updatedAt, own: true } : { perOrder: s.limits.perOrder, daily: s.limits.daily, updatedAt: s.limits.updatedAt, own: false };
  }
  /** 今日额度：按这位同学作为委托人、今天（北京时间）下的、没有退回的单累计 */
  function dailyUsage(s, now, id) {
    var today = dayKey(now);
    var used = 0;
    for (var i = 0; i < s.orderIds.length; i++) {
      var o = s.orders[s.orderIds[i]];
      if ((!id || o.client === id) && o.dayKey === today && o.status !== 'refunded') used += o.amount;
    }
    var lim = limitsOf(s, id);
    return { day: today, used: used, limit: lim.daily, remaining: Math.max(0, lim.daily - used), over: used > lim.daily, perOrder: lim.perOrder, own: lim.own };
  }

  /* ---------- 到期清算 ---------- */

  function settleExpired(s, now) {
    var settled = [];
    for (var i = 0; i < s.orderIds.length; i++) {
      var o = s.orders[s.orderIds[i]];
      if (o.status === 'pending' && now >= o.deadline) {
        var late = now - o.deadline;
        var tx = moveFunds(s, now, 'refund', o, 'system', '接单时限已到且无人接单，原路退回委托人');
        o.status = 'refunded';
        o.resolution = { kind: 'refund', by: 'system', reason: '接单超时自动退回', at: now, deadline: o.deadline, lateMs: late, txId: tx.id };
        addEvent(s, now, o.id, 'expired_refund', 'system', { amount: o.amount, txId: tx.id, deadline: o.deadline, processedAt: now, lateMs: late });
        settled.push(o.id);
      }
    }
    return settled;
  }

  /* ---------- 命令处理 ---------- */

  function requireOrder(s, id) {
    var o = s.orders[id];
    if (!o) fail('NOT_FOUND', '订单不存在或已随重置清除');
    return o;
  }

  function cleanText(v, label, max) {
    var t = typeof v === 'string' ? v.trim() : '';
    if (!t) fail('VALIDATION', '请填写' + label);
    if (t.length > max) fail('VALIDATION', label + '不能超过 ' + max + ' 个字');
    return t;
  }

  function expiredMessage(o) {
    return '已超过接单时限（截止 ' + clock(o.deadline) + '），积分已原路退回委托人';
  }

  var handlers = {
    tick: function () {
      return { result: null };
    },

    create: function (s, cmd, now) {
      if (!isAccount(s, cmd.actor)) fail('FORBIDDEN_ROLE', '请用同学账号下单（复核员不能下单）');
      var me = cmd.actor;
      var title = cleanText(cmd.title, '任务名称', MAX_TITLE);
      var timeoutSec = Number(cmd.timeoutSec);
      if (TIMEOUTS.indexOf(timeoutSec) < 0) fail('VALIDATION', '接单时限只能是 15、30 或 60 秒');
      var p = parseAmount(cmd.amount, '跑腿费');
      if (!p.ok) fail('VALIDATION', p.error, { field: 'amount' });
      var amount = p.value;
      var lim = limitsOf(s, me);
      if (amount > lim.perOrder) fail('LIMIT_PER_ORDER', '超过单笔上限 ' + fmt(lim.perOrder) + ' 积分', { field: 'amount' });
      var usage = dailyUsage(s, now, me);
      if (usage.used + amount > usage.limit) {
        fail('LIMIT_DAILY', usage.over
          ? '今日已超额度（已占用 ' + fmt(usage.used) + ' / 上限 ' + fmt(usage.limit) + '），暂停新单'
          : '超过今日剩余额度 ' + fmt(usage.remaining) + ' 积分（已占用 ' + fmt(usage.used) + ' / ' + fmt(usage.limit) + '）', { field: 'amount' });
      }
      if (amount > s.accounts[me]) fail('INSUFFICIENT', '可用余额不足（可用 ' + fmt(s.accounts[me]) + ' 积分）', { field: 'amount' });

      s.orderSeq += 1;
      var id = s.round + '-O' + String(s.orderSeq).padStart(3, '0');
      var order = {
        id: id,
        no: 'HT-' + String(s.orderSeq).padStart(3, '0'),
        title: title,
        amount: amount,
        client: me,
        runner: null,
        status: 'pending',
        frozen: 0,
        createdAt: now,
        dayKey: dayKey(now),
        timeoutSec: timeoutSec,
        deadline: now + timeoutSec * 1000,
        acceptedAt: null,
        deliveredAt: null,
        dispute: null,
        resolution: null
      };
      s.orders[id] = order;
      s.orderIds.push(id);
      addEvent(s, now, id, 'order_created', me, { title: title, amount: amount, timeoutSec: timeoutSec, deadline: order.deadline });
      var tx = moveFunds(s, now, 'freeze', order, me, '下单冻结跑腿费');
      addEvent(s, now, id, 'funds_frozen', me, { amount: amount, txId: tx.id });
      return { result: { orderId: id, txId: tx.id } };
    },

    accept: function (s, cmd, now, settled) {
      var o = requireOrder(s, cmd.orderId);
      if (!isAccount(s, cmd.actor)) fail('FORBIDDEN_ROLE', '请用同学账号接单');
      if (cmd.actor === o.client) fail('FORBIDDEN_ROLE', '不能接自己发的单');
      if (settled.indexOf(o.id) >= 0 || (o.status === 'refunded' && o.resolution && o.resolution.by === 'system')) fail('EXPIRED', expiredMessage(o));
      if (o.status !== 'pending') fail('BAD_STATE', '当前状态为「' + STATUS[o.status].label + '」，不能接单');
      if (now >= o.deadline) fail('EXPIRED', expiredMessage(o));
      o.status = 'delivering';
      o.runner = cmd.actor;
      o.acceptedAt = now;
      addEvent(s, now, o.id, 'accepted', cmd.actor, { secondsLeft: Math.ceil((o.deadline - now) / 1000) });
      return { result: { orderId: o.id } };
    },

    deliver: function (s, cmd, now) {
      var o = requireOrder(s, cmd.orderId);
      if (o.status !== 'delivering') fail('BAD_STATE', '当前状态为「' + STATUS[o.status].label + '」，不能标记送达');
      if (cmd.actor !== o.runner) fail('FORBIDDEN_ROLE', '只有接这单的跑腿人可以标记送达');
      o.status = 'confirming';
      o.deliveredAt = now;
      addEvent(s, now, o.id, 'delivered', o.runner, {});
      return { result: { orderId: o.id } };
    },

    confirm: function (s, cmd, now) {
      var o = requireOrder(s, cmd.orderId);
      if (cmd.actor !== o.client) fail('FORBIDDEN_ROLE', '只有下单的委托人可以确认收到');
      if (o.status !== 'confirming') fail('BAD_STATE', '当前状态为「' + STATUS[o.status].label + '」，不能确认收到');
      var tx = moveFunds(s, now, 'release', o, o.client, '委托人确认收到，放款给跑腿人');
      o.status = 'released';
      o.resolution = { kind: 'release', by: o.client, reason: '委托人确认收到', at: now, txId: tx.id };
      addEvent(s, now, o.id, 'confirmed_release', o.client, { amount: o.amount, txId: tx.id });
      return { result: { orderId: o.id, txId: tx.id } };
    },

    dispute: function (s, cmd, now) {
      var o = requireOrder(s, cmd.orderId);
      if (!partyOf(o, cmd.actor)) fail('FORBIDDEN_ROLE', '只有这单的委托人或跑腿人可以发起争议');
      if (o.status !== 'delivering' && o.status !== 'confirming') fail('BAD_STATE', '当前状态为「' + STATUS[o.status].label + '」，不能发起争议');
      var reason = cleanText(cmd.reason, '争议原因', MAX_REASON);
      var fromStatus = o.status;
      o.status = 'disputed';
      o.dispute = { by: cmd.actor, reason: reason, at: now, fromStatus: fromStatus };
      addEvent(s, now, o.id, 'dispute_opened', cmd.actor, { reason: reason, fromStatus: fromStatus });
      return { result: { orderId: o.id } };
    },

    resolve: function (s, cmd, now) {
      var o = requireOrder(s, cmd.orderId);
      if (cmd.actor !== 'reviewer') fail('FORBIDDEN_ROLE', '只有人工复核员可以裁决');
      if (o.status !== 'disputed') fail('BAD_STATE', '当前状态为「' + STATUS[o.status].label + '」，不能裁决');
      if (cmd.decision !== 'refund' && cmd.decision !== 'release') fail('VALIDATION', '请选择积分去向');
      var reason = cleanText(cmd.reason, '处理理由', MAX_REASON);
      var tx = moveFunds(s, now, cmd.decision, o, 'reviewer', '人工裁决：' + reason);
      o.status = cmd.decision === 'refund' ? 'refunded' : 'released';
      o.resolution = { kind: cmd.decision, by: 'reviewer', reason: reason, at: now, txId: tx.id };
      addEvent(s, now, o.id, 'resolved', 'reviewer', { decision: cmd.decision, reason: reason, amount: o.amount, txId: tx.id });
      return { result: { orderId: o.id, txId: tx.id } };
    },

    // 同学设自己的限额；复核员（平台）设默认限额
    setLimits: function (s, cmd, now) {
      if (cmd.actor !== 'reviewer' && !isAccount(s, cmd.actor)) fail('FORBIDDEN_ROLE', '未知身份');
      var per = parseAmount(cmd.perOrder, '单笔上限');
      if (!per.ok) fail('VALIDATION', per.error, { field: 'perOrder' });
      if (per.value > HARD_PER_ORDER) fail('VALIDATION', '单笔上限不能超过 50.00 积分（沙盒硬上限，只能往下调）', { field: 'perOrder' });
      var daily = parseAmount(cmd.daily, '每日上限');
      if (!daily.ok) fail('VALIDATION', daily.error, { field: 'daily' });
      var mine = cmd.actor !== 'reviewer';
      var cur = mine ? limitsOf(s, cmd.actor) : s.limits;
      var before = { perOrder: cur.perOrder, daily: cur.daily };
      if (mine) s.userLimits[cmd.actor] = { perOrder: per.value, daily: daily.value, updatedAt: now };
      else s.limits = { perOrder: per.value, daily: daily.value, updatedAt: now };
      addEvent(s, now, null, 'limits_updated', cmd.actor, { scope: mine ? 'self' : 'default', before: before, after: { perOrder: per.value, daily: daily.value } });
      return { result: { perOrder: per.value, daily: daily.value } };
    }
  };

  /*
   * 一次写入边界：读取最新快照 → 检查轮次与防重 → 清算所有已到期的待接单 → 校验业务前置 → 构造新快照 → 自检。
   * 命令失败时，已到期的系统退回依旧保留（不会被一起回滚）。
   */
  function apply(prev, cmd, now) {
    if (!cmd || !handlers[cmd.type]) return { snapshot: prev, changed: false, ok: false, error: { code: 'UNKNOWN', message: '未知操作' } };
    if (cmd.round && cmd.round !== prev.round) {
      return { snapshot: prev, changed: false, ok: false, error: { code: 'STALE_ROUND', message: '演示已重置，旧页面上的操作已失效' } };
    }
    if (cmd.requestId && prev.requests[cmd.requestId]) {
      var rec = prev.requests[cmd.requestId];
      return { snapshot: prev, changed: false, ok: true, duplicate: true, result: rec.result };
    }

    var base = clone(prev);
    var settled = settleExpired(base, now);
    var next = clone(base);
    var out;
    try {
      out = handlers[cmd.type](next, cmd, now, settled);
    } catch (e) {
      if (!(e instanceof BizError)) throw e;
      if (settled.length) {
        base.version += 1;
        assertConsistent(base);
      }
      return { snapshot: settled.length ? base : prev, changed: settled.length > 0, ok: false, settled: settled, error: { code: e.code, message: e.message, extra: e.extra } };
    }

    var mutated = cmd.type !== 'tick' || settled.length > 0;
    if (!mutated) return { snapshot: prev, changed: false, ok: true, settled: settled, result: null };
    if (cmd.requestId) {
      next.requests[cmd.requestId] = { at: now, type: cmd.type, result: out.result };
      next.requestOrder.push(cmd.requestId);
      while (next.requestOrder.length > MAX_REQUESTS) delete next.requests[next.requestOrder.shift()];
    }
    next.version += 1;
    assertConsistent(next);
    return { snapshot: next, changed: true, ok: true, settled: settled, result: out.result };
  }

  function assertConsistent(s) {
    var rep = reconcile(s);
    if (!rep.ok) {
      var first = rep.issues[0];
      throw new Error('账本自检失败，已阻止写入：' + (first ? first.message : '未知原因'));
    }
  }

  /* ---------- 对账（独立重放） ---------- */

  var LIVE = { pending: 1, delivering: 1, confirming: 1, disputed: 1 };

  /*
   * 对账：同学余额还会被互助单、同学间借送改动，所以不从期初重放余额，改为
   *   ① 每条流水：交易号唯一、序号递增、金额 = 订单金额、路线 = 委托人 → 本单 → 跑腿人 / 委托人、变动前后自洽；
   *   ② 每张单：恰好冻结一次、结算至多一次且与状态对应、冻结额与流水重放一致；
   *   ③ 全校总账：所有同学可用 + 担保台冻结 + 互助单担保 = 开户总额（book.expect）；任何账户不得为负。
   */
  function reconcile(s) {
    var issues = [];
    function issue(orderId, field, expected, actual, message) {
      issues.push({ orderId: orderId, field: field, expected: expected, actual: actual, message: message });
    }
    var frozen = {};
    var perOrder = {};
    var moved = {}; // 单机重放：每个账户因担保台流水的净变动
    var seenTx = {};
    var lastSeq = 0;
    var i;

    for (i = 0; i < s.orderIds.length; i++) {
      frozen[s.orderIds[i]] = 0;
      perOrder[s.orderIds[i]] = { freeze: 0, settle: 0, settleKind: null };
    }

    for (i = 0; i < s.tx.length; i++) {
      var t = s.tx[i];
      var label = t && t.id ? t.id : '#' + i;
      if (!t || typeof t.id !== 'string') { issue(null, 'tx.id', '唯一交易号', String(t && t.id), '流水缺少交易号'); continue; }
      if (seenTx[t.id]) issue(t.orderId, 'tx.id', '唯一', t.id, '交易号重复：' + t.id);
      seenTx[t.id] = true;
      if (!(t.seq > lastSeq)) issue(t.orderId, 'tx.seq', '> ' + lastSeq, String(t.seq), '流水序号不递增：' + label);
      lastSeq = Math.max(lastSeq, t.seq || 0);
      if (!Number.isSafeInteger(t.amount) || t.amount <= 0) { issue(t.orderId, 'tx.amount', '正整数', String(t.amount), '流水金额非法：' + label); continue; }
      var o = s.orders[t.orderId];
      if (!o) { issue(t.orderId, 'tx.orderId', '存在的订单', String(t.orderId), '流水指向不存在的订单：' + label); continue; }
      if (t.amount !== o.amount) issue(o.id, 'tx.amount', fmt(o.amount), fmt(t.amount), '流水金额与订单金额不符：' + label);
      var orderAcct = 'order:' + o.id;
      var expectFrom, expectTo;
      if (t.kind === 'freeze') { expectFrom = o.client; expectTo = orderAcct; }
      else if (t.kind === 'release') { expectFrom = orderAcct; expectTo = o.runner; }
      else if (t.kind === 'refund') { expectFrom = orderAcct; expectTo = o.client; }
      else { issue(o.id, 'tx.kind', 'freeze/release/refund', String(t.kind), '未知流水类型：' + label); continue; }
      if (!expectTo || !t.from || !t.to || t.from.account !== expectFrom || t.to.account !== expectTo) {
        issue(o.id, 'tx.route', expectFrom + ' → ' + expectTo, (t.from && t.from.account) + ' → ' + (t.to && t.to.account), '资金来源或去向不符：' + label);
        continue;
      }
      var po = perOrder[o.id];
      if (t.kind === 'freeze') {
        po.freeze += 1;
        if (po.freeze > 1) issue(o.id, 'freeze.count', '1', String(po.freeze), '同一订单重复冻结');
        if (po.settle > 0) issue(o.id, 'freeze.order', '冻结在结算之前', '冻结在结算之后', '冻结顺序异常');
      } else {
        po.settle += 1;
        po.settleKind = t.kind;
        if (po.freeze < 1) issue(o.id, 'settle.order', '先冻结后结算', '未冻结先结算', '结算前没有冻结');
        if (po.settle > 1) issue(o.id, 'settle.count', '≤ 1', String(po.settle), '同一订单重复结算（退款与放款互斥）');
      }
      // 本单冻结账户按流水连续重放；同学账户只校验这一笔前后自洽（两笔之间可能有互助单、借送动过余额）
      var side = expectFrom === orderAcct ? t.from : t.to;
      if (side.before !== frozen[o.id]) issue(o.id, 'tx.order.before', fmt(frozen[o.id]), fmt(side.before), '本单冻结额与重放不连续：' + label);
      if (t.from.after !== t.from.before - t.amount) issue(o.id, 'tx.from.after', fmt(t.from.before - t.amount), fmt(t.from.after), '转出方变动前后不自洽：' + label);
      if (t.to.after !== t.to.before + t.amount) issue(o.id, 'tx.to.after', fmt(t.to.before + t.amount), fmt(t.to.after), '转入方变动前后不自洽：' + label);
      if (t.from.after < 0) issue(o.id, 'balance', '≥ 0', fmt(t.from.after), '出现负余额：' + label);
      frozen[o.id] = expectFrom === orderAcct ? t.from.after : t.to.after;
      var acct = expectFrom === orderAcct ? expectTo : expectFrom;
      moved[acct] = (moved[acct] || 0) + (expectFrom === orderAcct ? t.amount : -t.amount);
    }

    var available = 0;
    Object.keys(s.accounts).forEach(function (k) {
      var v = s.accounts[k];
      if (!Number.isSafeInteger(v)) { issue(null, 'accounts.' + k, '整数（分）', String(v), k + ' 余额不是整数'); return; }
      if (v < 0) issue(null, 'accounts.' + k, '≥ 0', fmt(v), k + ' 可用余额为负');
      available += v;
    });

    var bk = s.book || {};
    if (bk.initial) { // 单机：余额只会被担保台改动，逐账户从开户额重放
      Object.keys(s.accounts).forEach(function (k) {
        var want = (bk.initial[k] || 0) + (moved[k] || 0);
        if (s.accounts[k] !== want) issue(null, 'accounts.' + k, fmt(want), fmt(s.accounts[k]), k + ' 可用余额与流水重放不符');
      });
    }
    if (bk.replayBad && bk.replayBad.length) { // 服务模式：真实账本逐账户重放（开户 + 转入 − 转出）
      bk.replayBad.forEach(function (k) { issue(null, 'accounts.' + k, '开户 + 流水', fmt(s.accounts[k]), k + ' 余额与真实账本流水重放不符'); });
    }

    var rows = [];
    var frozenSum = 0;
    for (i = 0; i < s.orderIds.length; i++) {
      var od = s.orders[s.orderIds[i]];
      var p = perOrder[od.id];
      var replayFrozen = frozen[od.id];
      frozenSum += od.frozen;
      if (od.frozen !== replayFrozen) issue(od.id, 'order.frozen', fmt(replayFrozen), fmt(od.frozen), od.no + ' 冻结额与流水重放不符');
      if (p.freeze !== 1) issue(od.id, 'freeze.count', '1', String(p.freeze), od.no + ' 应恰好冻结一次');
      if (LIVE[od.status]) {
        if (od.frozen !== od.amount) issue(od.id, 'order.frozen', fmt(od.amount), fmt(od.frozen), od.no + '（' + STATUS[od.status].label + '）冻结额应等于订单金额');
        if (p.settle !== 0) issue(od.id, 'settle.count', '0', String(p.settle), od.no + ' 未终结却已有结算流水');
      } else if (od.status === 'released' || od.status === 'refunded') {
        var want = od.status === 'released' ? 'release' : 'refund';
        if (od.frozen !== 0) issue(od.id, 'order.frozen', '0.00', fmt(od.frozen), od.no + ' 已终结但冻结未归零');
        if (p.settle !== 1 || p.settleKind !== want) issue(od.id, 'settle.kind', want, String(p.settleKind), od.no + ' 状态与结算流水不对应');
      } else {
        issue(od.id, 'order.status', '合法状态', String(od.status), od.no + ' 状态未知');
      }
      rows.push({ id: od.id, no: od.no, title: od.title, amount: od.amount, status: od.status, frozen: od.frozen, replayFrozen: replayFrozen, client: od.client, runner: od.runner });
    }

    var book = s.book || { expect: available + frozenSum, other: 0 };
    var diff = book.expect - (available + frozenSum + book.other);
    if (diff !== 0) issue(null, 'total', fmt(book.expect), fmt(available + frozenSum + book.other), '全校可用 + 担保台冻结 + 互助单担保 ≠ 开户总额（差额 ' + fmt(diff) + '）');

    return {
      ok: issues.length === 0,
      issues: issues,
      totals: { expect: book.expect, available: available, frozen: frozenSum, other: book.other, diff: diff, accounts: Object.keys(s.accounts).length },
      rows: rows,
      txCount: s.tx.length,
      eventCount: s.events.length
    };
  }

  /* ---------- 快照结构校验（防损坏数据继续动账） ---------- */

  function validateSnapshot(s) {
    try {
      if (!s || typeof s !== 'object') return { ok: false, error: '快照不是对象' };
      if (s.app !== APP_ID) return { ok: false, error: '不是本作品的数据' };
      if (s.schemaVersion !== SCHEMA_VERSION) return { ok: false, error: '数据版本不兼容（' + s.schemaVersion + '）' };
      var need = ['round', 'version', 'seq', 'orderSeq', 'accounts', 'book', 'limits', 'userLimits', 'orders', 'orderIds', 'tx', 'events', 'requests', 'requestOrder'];
      for (var i = 0; i < need.length; i++) if (s[need[i]] === undefined) return { ok: false, error: '缺少字段 ' + need[i] };
      if (!Array.isArray(s.orderIds) || !Array.isArray(s.tx) || !Array.isArray(s.events)) return { ok: false, error: '数组字段损坏' };
      if (!Number.isSafeInteger(s.limits.perOrder) || s.limits.perOrder <= 0 || s.limits.perOrder > HARD_PER_ORDER) return { ok: false, error: '单笔上限损坏' };
      if (!Number.isSafeInteger(s.limits.daily) || s.limits.daily <= 0) return { ok: false, error: '每日上限损坏' };
      for (var j = 0; j < s.orderIds.length; j++) {
        var o = s.orders[s.orderIds[j]];
        if (!o || !STATUS[o.status] || !Number.isSafeInteger(o.amount)) return { ok: false, error: '订单数据损坏' };
      }
      var rep = reconcile(s);
      if (!rep.ok) return { ok: false, error: '账本重放不一致：' + rep.issues[0].message, report: rep };
      return { ok: true };
    } catch (e) {
      return { ok: false, error: '快照解析异常：' + e.message };
    }
  }

  /* ---------- 视图辅助 ---------- */

  function listOrders(s, filter) {
    var all = s.orderIds.map(function (id) { return s.orders[id]; });
    if (filter === 'open') return all.filter(function (o) { return STATUS[o.status].open; });
    if (filter === 'closed') return all.filter(function (o) { return !STATUS[o.status].open; });
    return all;
  }

  function orderTimeline(s, orderId) {
    return s.events.filter(function (e) { return e.orderId === orderId; }).sort(function (a, b) { return a.seq - b.seq; });
  }

  function orderTx(s, orderId) {
    return s.tx.filter(function (t) { return t.orderId === orderId; }).sort(function (a, b) { return a.seq - b.seq; });
  }

  // 当前身份（同学 id 或 reviewer）在该订单上的主动作与等待提示（UI 只做提示，真正的权限在 apply 里再查一次）
  // wait.who：轮到谁（同学 id / reviewer / null = 任何其他同学）
  function nextStep(order, me, now, nameOf) {
    if (!order) return null;
    var nm = function (id) { return id ? (nameOf ? nameOf(id) : id) : '其他同学'; };
    var st = order.status;
    if (st === 'pending') {
      if (now >= order.deadline) return { kind: 'wait', text: '已到期，系统正在原路退回' };
      if (me !== 'reviewer' && me && me !== order.client) return { kind: 'act', action: 'accept', label: '立即接单' };
      return { kind: 'wait', text: me === order.client ? '已发布，等待其他同学接单' : '等待同学接单', who: null };
    }
    if (st === 'delivering') {
      if (me === order.runner) return { kind: 'act', action: 'deliver', label: '标记已送达' };
      return { kind: 'wait', text: nm(order.runner) + '配送中，等待' + nm(order.runner) + '标记送达', who: order.runner };
    }
    if (st === 'confirming') {
      if (me === order.client) return { kind: 'act', action: 'confirm', label: '确认收到并放款' };
      return { kind: 'wait', text: '已送达，等待' + nm(order.client) + '确认收到', who: order.client };
    }
    if (st === 'disputed') {
      if (me === 'reviewer') return { kind: 'act', action: 'resolve', label: '人工裁决' };
      return { kind: 'wait', text: '争议处理中，积分继续冻结，等待人工复核员裁决', who: 'reviewer' };
    }
    return { kind: 'done' };
  }

  function canDispute(order, me) {
    return !!order && (order.status === 'delivering' || order.status === 'confirming') && !!partyOf(order, me);
  }

  return {
    SCHEMA_VERSION: SCHEMA_VERSION,
    APP_ID: APP_ID,
    HARD_PER_ORDER: HARD_PER_ORDER,
    DEFAULT_LIMITS: DEFAULT_LIMITS,
    INITIAL: INITIAL,
    TIMEOUTS: TIMEOUTS,
    MAX_TITLE: MAX_TITLE,
    MAX_REASON: MAX_REASON,
    ROLES: ROLES,
    STATUS: STATUS,
    parseAmount: parseAmount,
    fmt: fmt,
    dayKey: dayKey,
    clock: clock,
    stamp: stamp,
    secondsLeft: secondsLeft,
    createSnapshot: createSnapshot,
    withBook: withBook,
    limitsOf: limitsOf,
    partyOf: partyOf,
    isAccount: isAccount,
    apply: apply,
    reconcile: reconcile,
    validateSnapshot: validateSnapshot,
    dailyUsage: dailyUsage,
    listOrders: listOrders,
    orderTimeline: orderTimeline,
    orderTx: orderTx,
    nextStep: nextStep,
    canDispute: canDispute,
    clone: clone,
    randomId: randomId
  };
});
