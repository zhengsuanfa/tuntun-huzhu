/* 豚豚互助 · #15 需求匹配实验室
   路由：/matchlab 发需求 + 逐轮派单 · /matchlab/rank 完整排序与跳过原因 · /matchlab/bench 10 单压测
   排序与模拟全部来自 TTMatch（src/core/matching.js），页面只负责展示；信用分取自 #14 TTCredit（虚构数据集）。
   持久化：matchlab/last（最近一次需求）、matchlab/live（导师现场派单记录）、matchlab/benchSeed。虚拟积分沙盒 · 全部虚构同学。
   真实模型（SAIG）：排序、每轮问谁仍 100% 由 TTMatch 计算；模型只把每个人的分项写成一句自然理由。
     派单：每轮一次 POST /api/ai/match-reasons（≤3 人）；完整排序：可问的人一次批量调用。
     一句话发需求：TT.hub.understand（交给 SAIG 模型理解，没有规则兜底）。
   模型不可用或校验不过时显示 TTMatch 的模板理由，标「规则模板」。 */
(function () {
  'use strict';
  var TT = window.TT, M = window.TTMatch, W = window.TTWorld;
  if (!TT || !TT.page || !M || !W) return;

  var KINDS = ['带饭', '快递', '代取', '辅导'];
  var KIND_LABEL = { '带饭': '带饭', '快递': '快递代取', '代取': '物品代取', '辅导': '学习辅导' };
  var KIND_IMG = { '带饭': ['ic-food-s', 0.6], '快递': ['ic-parcel-s', 1], '代取': ['ic-box-p', 0.8], '辅导': ['ic-books', 0.68] };
  var ITEM = { '带饭': '一份晚饭', '快递': '小件快递', '代取': '打印好的资料', '辅导': '高数作业答疑' };
  var PLACE_IDS = Object.keys(W.PLACES);
  var ALL = 99;
  var LOG_CAP = 60;
  var BK_TONE = { kind: 'gray', dist: 'amber', fee: 'amber', time: 'violet', deadline: 'violet', busy: 'blue', paused: 'gray' };
  var BK_LABEL = { kind: '不接这类单', dist: '路程超出上限', fee: '报价低于底线', time: '截止前没空', deadline: '截止太近', busy: '正在帮别人跑单', paused: '暂停接单' };

  var ui = { inited: false, last: null, view: 'compose', shown: ALL, benchSeed: 1, scrollTo: null, nl: null };
  var creditCache = null;

  /* ---------- 真实模型（SAIG）：理由缓存在内存，页面重绘不丢 ---------- */
  var AIR = {};
  function aiOn() { return !!(TT.hub && TT.hub.aiOn && TT.hub.aiOn()); }
  function onRoute() { return /^#\/matchlab(\/|$)/.test(location.hash); }
  var aiSeen = false;
  if (TT.hub && TT.hub.on) TT.hub.on(function () { var on = aiOn(); if (on && !aiSeen && onRoute() && TT.ctx) TT.ctx.rerender(); aiSeen = on; });
  // 发给模型的只有这几个已算好的分项（与 server/ai/features/match.js 的 factors 一致）
  function aiFactors(x) {
    return { distance: x.dist.approach, free: x.slot ? x.slot.text : '', willingness: Math.round(x.parts.willingness * 100), credit: Math.round(x.credit), score: x.score };
  }
  // 一批候选人（一轮 / 完整排序）一次调用；返回缓存项 { st:'loading'|'ok'|'fail', map, src }，模型不可用时返回 null
  function reasonsFor(ctx, key, req, list) {
    if (!list.length) return null;
    if (AIR[key]) return AIR[key];
    if (!aiOn()) return null;
    var e = AIR[key] = { st: 'loading' };
    TT.hub.aiCall('/api/ai/match-reasons', {
      task: { kind: req.kind, pickup: req.pickup, dropoff: req.dropoff, requester: req.requester },
      candidates: list.map(function (x) { return { id: x.id, factors: aiFactors(x), tags: x.tags.map(function (t) { return t.text; }) }; })
    }).then(function (res) {
      var ok = res && Array.isArray(res.reasons) && res.reasons.length === list.length && res.reasons.every(function (r, i) { return r && r.id === list[i].id && r.text; });
      if (ok) {
        var map = {};
        res.reasons.forEach(function (r) { map[r.id] = r.text; });
        AIR[key] = { st: 'ok', map: map, src: (res.source || 'saig') + ':' + (res.model || '') };
      } else AIR[key] = { st: 'fail' };
      if (onRoute()) ctx.rerender();
    });
    return e;
  }
  function aiText(e, x) { return e && e.st === 'ok' && e.map[x.id] ? e.map[x.id] : ''; }
  function reasonTag(ctx, e, x) {
    if (e && e.st === 'loading') return ctx.aiThinking();
    var t = aiText(e, x);
    return ctx.aiTag(t ? e.src : 'rule');
  }
  function reqKey(req) { return [req.kind, req.pickup, req.dropoff, req.deadline, req.fee, req.requester].join(','); }

  /* ---------- 数据 ---------- */
  function clampInt(v, a, b, d) { v = Math.round(Number(v)); return isFinite(v) ? Math.max(a, Math.min(b, v)) : d; }
  function defReq(ctx) { return { kind: '快递', pickup: 'north_gate', dropoff: 'teach_a', deadline: 60, fee: 3, requester: W.get(ctx.me) ? ctx.me : 'xiaohe' }; }
  function normReq(r, ctx) {
    var d = defReq(ctx); r = r || {};
    return {
      kind: KINDS.indexOf(r.kind) >= 0 ? r.kind : d.kind,
      pickup: W.PLACES[r.pickup] ? r.pickup : d.pickup,
      dropoff: W.PLACES[r.dropoff] ? r.dropoff : d.dropoff,
      deadline: clampInt(r.deadline, 20, 180, d.deadline),
      fee: clampInt(r.fee, 1, 10, d.fee),
      requester: W.get(r.requester) ? r.requester : d.requester
    };
  }
  function init(ctx) {
    if (ui.inited) return;
    ui.inited = true;
    var l = ctx.load('matchlab/last', null) || {};
    ui.last = { req: normReq(l.req, ctx), logIndex: typeof l.logIndex === 'number' ? l.logIndex : null };
    var log = getLog(ctx);
    if (ui.last.logIndex != null && !log[ui.last.logIndex]) ui.last.logIndex = null;
    ui.view = ui.last.logIndex != null ? 'result' : 'compose';
    ui.benchSeed = clampInt(ctx.load('matchlab/benchSeed', 1), 1, 99999, 1);
  }
  function saveLast(ctx) { ctx.save('matchlab/last', { req: ui.last.req, logIndex: ui.last.logIndex }); }
  function getLog(ctx) { var l = ctx.load('matchlab/live', []); return Array.isArray(l) ? l : []; }

  function taskOf(req) {
    return {
      kind: req.kind, title: KIND_LABEL[req.kind] + ' · ' + ITEM[req.kind], item: ITEM[req.kind],
      pickup: req.pickup, dropoff: req.dropoff, deadlineMin: req.deadline, deadlineText: '今天 ' + M.clock(req.deadline) + ' 前',
      fee: req.fee, budget: 0, requester: req.requester, note: '导师现场发单（虚构）'
    };
  }
  // 信用分：#14 模拟数据集 + 主线写入的实时订单（只在互助场景内部使用）
  function creditMap(ctx, withLive) {
    var C = window.TTCredit;
    if (!C || !C.dataset || !(C.scoreMap || C.computeAll)) return {};
    var live = withLive ? (ctx.load('credit/live', []) || []) : [];
    var key = (withLive ? 'L' : 'D') + live.length;
    if (creditCache && creditCache[key]) return creditCache[key];
    var map = {};
    try {
      var orders = C.dataset().orders.concat(live);
      if (C.scoreMap) map = C.scoreMap(orders);
      else { var all = C.computeAll(orders); for (var id in all) map[id] = all[id].score; }
    } catch (e) { map = {}; }
    creditCache = creditCache || {};
    creditCache[key] = map;
    return map;
  }
  function hasCredit() { return !!(window.TTCredit && window.TTCredit.dataset); }
  function busyFrom(entries) {
    var b = {};
    entries.forEach(function (e) { if (e && e.busy && e.busy.id) b[e.busy.id] = (b[e.busy.id] || []).concat([e.busy.window]); });
    return b;
  }
  // 当前需求：已派出的单按当时的「在忙」名单复算（确定性，与派单时完全一致）；未派出的按全部记录
  function current(ctx) {
    var log = getLog(ctx), li = ui.last.logIndex;
    var entry = li != null ? log[li] : null;
    var upto = entry ? li : log.length;
    var task = taskOf(ui.last.req);
    var opts = { credit: creditMap(ctx, true), now: 0, busy: busyFrom(log.slice(0, upto)) };
    var seed = entry ? entry.seed : log.length + 1;
    return { task: task, opts: opts, seed: seed, entry: entry, log: log, sim: entry ? M.simulate(task, W.CLASSMATES, opts, seed) : null };
  }
  function strictRounds(e) { return e.accepted ? e.rounds : M.MAX_ROUNDS; }

  /* ---------- 小部件 ---------- */
  function E(ctx, s) { return ctx.esc(s); }
  function pname(id) { return W.PLACES[id] ? W.PLACES[id].name : id; }
  function cname(id) { var c = W.get(id); return c ? c.name : id; }
  function nav(on) {
    var items = [['派单', '/matchlab'], ['完整排序', '/matchlab/rank'], ['10 单压测', '/matchlab/bench']];
    return '<div class="seg seg--pill ml-nav" role="tablist" aria-label="匹配实验室">' + items.map(function (x, i) {
      return '<button role="tab" aria-selected="' + (i === on) + '"' + (i === on ? ' class="on"' : '') + ' data-act="go" data-to="' + x[1] + '">' + x[0] + '</button>';
    }).join('') + '</div>';
  }
  function kindImg(ctx, kind, k) { var m = KIND_IMG[kind]; return ctx.img(m[0], m[1] * (k || 1)); }
  function taskCard(ctx, req, right) {
    return '<div class="card ml-task">' + '<span class="ml-task__ic">' + kindImg(ctx, req.kind) + '</span>' +
      '<div class="ml-task__main"><div class="ml-task__t"><b>' + KIND_LABEL[req.kind] + ' · 今天 ' + M.clock(req.deadline) + ' 前 · </b>' + ctx.pts(req.fee, 18) + '</div>' +
      '<div class="ml-task__sub">' + E(ctx, pname(req.pickup)) + ' → ' + E(ctx, pname(req.dropoff)) + ' · ' + E(ctx, cname(req.requester)) + '发起</div></div>' + (right || '') + '</div>';
  }
  function hint(ctx, text) { return '<div class="ml-hint"><span class="ml-hint__ic">' + ctx.icon('sparkle') + '</span>' + text + '</div>'; }
  function tagHtml(ctx, t) {
    if (t.tone === 'green') return '<span class="badge badge--green"><span class="dot"></span>' + E(ctx, t.text) + '</span>';
    if (t.tone === 'gray') return '<span class="badge badge--gray">' + ctx.icon('clock', 'mini') + E(ctx, t.text) + '</span>';
    if (t.tone === 'amber') return '<span class="badge badge--amber">' + E(ctx, t.text) + '</span>';
    return '<span class="ml-tag">' + E(ctx, t.text) + '</span>';
  }
  function bk(ctx, code, text) { return '<span class="ml-bk ml-bk--' + (BK_TONE[code] || 'gray') + '">' + E(ctx, text) + '</span>'; }
  function partsHtml(ctx, x) {
    return '<div class="ml-parts">' + ['distance', 'time', 'willingness', 'credit'].map(function (k) {
      var v = Math.round(x.parts[k] * 100);
      return '<span class="ml-part"><span class="ml-part__k">' + M.PART_LABEL[k] + '<b>' + v + '</b></span><span class="bar ml-part__bar"><i style="width:' + v + '%"></i></span></span>';
    }).join('') + '</div>';
  }
  function bandOf(x) {
    var r = M.RADII, a = x.dist.approach;
    for (var i = 0; i < r.length; i++) if (a <= r[i]) return i;
    return r.length - 1;
  }

  /* ---------- 发需求 ---------- */
  function stepper(ctx, k, val, unit, sub, d, label) {
    return '<div class="ml-step" role="group" aria-label="' + label + '">' +
      '<button type="button" data-act="ml:step" data-k="' + k + '" data-d="' + (-d) + '" aria-label="' + label + '减少">' + ctx.icon('minus') + '</button>' +
      '<output aria-live="polite"><span><b>' + val + '</b>' + unit + '</span>' + (sub ? '<small>' + sub + '</small>' : '') + '</output>' +
      '<button type="button" data-act="ml:step" data-k="' + k + '" data-d="' + d + '" aria-label="' + label + '增加">' + ctx.icon('plus') + '</button></div>';
  }
  function placeSelect(ctx, k, val, label) {
    return '<label class="field"><span>' + label + '</span><select class="select" data-k="' + k + '">' + PLACE_IDS.map(function (id) {
      return '<option value="' + id + '"' + (id === val ? ' selected' : '') + '>' + E(ctx, pname(id)) + '</option>';
    }).join('') + '</select></label>';
  }
  function preview(ctx, cur) {
    var list = M.rank(cur.task, W.CLASSMATES, cur.opts);
    var ok = list.filter(function (x) { return !x.blockers.length; });
    var near = ok.filter(function (x) { return x.dist.approach <= M.RADII[0]; }).length;
    var bad = list.length - ok.length;
    if (!ok.length) {
      var cnt = {};
      list.forEach(function (x) { x.blockerCodes.forEach(function (c) { cnt[c] = (cnt[c] || 0) + 1; }); });
      var top = Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; })[0];
      return '<div class="note note--red">' + ctx.icon('alert') + '<span>全校没有合适的同学（最多的原因：' + (BK_LABEL[top] || top) + ' ' + cnt[top] + ' 位）。试试提高跑腿费、放宽截止或换近一点的地点。</span></div>';
    }
    return '<div class="note note--blue ml-preview">' + ctx.icon('users') + '<span>' + M.RADII[0] + ' 米内可问 ' + near + ' 位 · 全校 ' + ok.length + ' 位 · 跳过 ' + bad + ' 位</span></div>';
  }
  function logCard(ctx, log) {
    var n = log.length;
    var head = '<h3 class="sec-title">' + ctx.icon('list') + '现场记录<small>' + (n ? '已派 ' + n + ' 单' : '还没有派单') + '</small></h3>';
    if (!n) return '<div class="card card--pad ml-log">' + head + '<div class="ml-empty">导师每派一单都记在这里，自动算平均几轮有人接、每轮问了几位。接了单的同学送完之前算「在忙」，不会被重复派单。</div></div>';
    var sum = log.reduce(function (a, e) { return a + strictRounds(e); }, 0);
    var maxPer = log.reduce(function (m, e) { return Math.max(m, Math.max.apply(null, (e.perRound || []).concat([0]))); }, 0);
    var okN = log.filter(function (e) { return e.accepted; }).length;
    var kp = '<div class="kpis ml-kpis"><div class="kpi"><div class="k">平均轮数</div><div class="v">' + (Math.round(sum / n * 100) / 100) + '</div></div>' +
      '<div class="kpi"><div class="k">每轮最多问</div><div class="v">' + maxPer + ' 位</div></div>' +
      '<div class="kpi"><div class="k">有人接</div><div class="v">' + okN + '/' + n + '</div></div></div>';
    var rows = log.map(function (e, i) { return [e, i]; }).slice(-8).reverse().map(function (p) {
      var e = p[0], r = e.req;
      return '<div class="ml-lrow"><span class="ml-lno">' + (p[1] + 1) + '</span><div class="ml-lmain"><b>' + KIND_LABEL[r.kind] + ' · ' + r.fee + ' 积分</b><span>' + E(ctx, pname(r.pickup)) + ' → ' + E(ctx, pname(r.dropoff)) + ' · ' + M.clock(r.deadline) + ' 前</span></div>' +
        (e.accepted ? '<span class="badge badge--green">第 ' + e.rounds + ' 轮 · ' + E(ctx, e.name) + '</span>' : '<span class="badge badge--red">' + e.rounds + ' 轮无人接</span>') + '</div>';
    }).join('');
    return '<div class="card card--pad ml-log">' + head + kp + '<div class="ml-lrows">' + rows + '</div>' +
      (n > 8 ? '<div class="ml-more">仅显示最近 8 单 · 平均按全部 ' + n + ' 单计（没人接按 ' + M.MAX_ROUNDS + ' 轮从严计）</div>' : '<div class="ml-more">没人接的单按 ' + M.MAX_ROUNDS + ' 轮从严计入平均</div>') +
      '<button class="btn btn--ghost btn--sm ml-clear" data-act="ml:clearlog">' + ctx.icon('refund') + '清空现场记录</button></div>';
  }
  function composeView(ctx) {
    var req = ui.last.req, cur = current(ctx);
    var chips = KINDS.map(function (k) {
      return '<button type="button" class="chip' + (k === req.kind ? ' chip--on' : '') + '" data-act="ml:kind" data-v="' + k + '" aria-pressed="' + (k === req.kind) + '">' + KIND_LABEL[k] + '</button>';
    }).join('');
    var reqOpts = W.CLASSMATES.map(function (c) { return '<option value="' + c.id + '"' + (c.id === req.requester ? ' selected' : '') + '>' + E(ctx, c.name) + ' · ' + E(ctx, c.building) + '</option>'; }).join('');
    return nav(0) + taskCard(ctx, req) +
      hint(ctx, '按距离、时间、意愿与信用推荐 · 每轮只问 3 位') +
      nlCard(ctx) +
      '<div class="card card--pad ml-form">' +
      '<h3 class="sec-title">' + ctx.icon('edit') + '发一个需求<small><button type="button" class="ml-link" data-act="ml:random">' + ctx.icon('zap') + '随机一单</button></small></h3>' +
      '<div class="field"><span>类型</span><div class="chips ml-kinds">' + chips + '</div></div>' +
      '<div class="ml-2col">' + placeSelect(ctx, 'pickup', req.pickup, '取件点') + placeSelect(ctx, 'dropoff', req.dropoff, '送达点') + '</div>' +
      '<div class="ml-2col">' +
      '<div class="field"><span>多久内送到</span>' + stepper(ctx, 'deadline', req.deadline, ' 分钟', M.clock(req.deadline) + ' 前', 10, '截止时间') + '</div>' +
      '<div class="field"><span>跑腿费</span>' + stepper(ctx, 'fee', req.fee, ' 积分', '', 1, '跑腿费') + '</div></div>' +
      '<label class="field"><span>发起人（不会派给自己）</span><select class="select" data-k="requester">' + reqOpts + '</select></label>' +
      '</div>' + preview(ctx, cur) + logCard(ctx, cur.log);
  }

  // 一句话发需求：TT.hub.understand（/api/ai/tt-understand，服务端校验地点与上限；模型不可用时如实提示，可在下面手填）
  function nlCard(ctx) {
    var n = ui.nl, st = '';
    if (n && n.busy) st = '<div class="ml-nl__st">' + ctx.aiThinking('豚豚在理解') + '</div>';
    else if (n && n.err) st = '<div class="ml-nl__st ml-nl__st--err">' + ctx.icon('alert', 'mini') + E(ctx, n.err) + '</div>';
    else if (n && n.filled) st = '<div class="ml-nl__st">' + ctx.aiTag(n.src, /^saig/.test(n.src) ? 'SAIG 识别' : '规则识别') + '<span>已填入：' + E(ctx, n.filled) + '</span></div>';
    return '<form class="card card--pad ml-nl" data-form="ml-nl" autocomplete="off">' +
      '<label class="ml-nl__lb" for="mlNL">' + ctx.icon('talk', 'mini') + '一句话发需求</label>' +
      '<div class="ml-nl__row"><input id="mlNL" class="input" type="text" maxlength="120" enterkeyhint="done" placeholder="北门驿站取个快递送到教学楼A，40分钟内，3积分">' +
      '<button class="btn btn--primary btn--sm" type="submit"' + (n && n.busy ? ' disabled' : '') + '>识别</button></div>' + st + '</form>';
  }
  function applyParsed(ctx, t) {
    var before = { deadline: t.deadlineMin, fee: t.fee };
    var req = normReq({ kind: t.kind, pickup: t.pickup, dropoff: t.dropoff, deadline: t.deadlineMin, fee: t.fee, requester: ui.last.req.requester }, ctx);
    ui.last.req = req; ui.last.logIndex = null; saveLast(ctx);
    var adj = Math.round(Number(before.deadline)) !== req.deadline || Math.round(Number(before.fee)) !== req.fee;
    return KIND_LABEL[req.kind] + ' · ' + pname(req.pickup) + ' → ' + pname(req.dropoff) + ' · ' + req.deadline + ' 分钟内 · ' + req.fee + ' 积分' + (adj ? '（实验室限 20–180 分钟、1–10 积分，已调整）' : '');
  }

  /* ---------- 逐轮结果 ---------- */
  function candHtml(ctx, x, e) {
    var tags = x.tags.slice(0, 3).map(function (t) { return tagHtml(ctx, t); }).join('');
    var badge = x.accepted ? (x.chosen ? '<span class="badge badge--green">' + ctx.icon('check', 'mini') + '接单</span>' : '<span class="badge badge--soft">也愿意</span>') : '<span class="badge badge--gray">婉拒</span>';
    var s = Math.round(x.score);
    return '<div class="card ml-cand' + (x.chosen ? ' ml-cand--win' : '') + '" data-mid="c-' + x.id + '">' +
      '<div class="ml-cand__top">' + ctx.av(x.id, 46) +
      '<div class="ml-cand__main"><div class="ml-cand__name"><b>' + E(ctx, x.name) + '</b><span>' + E(ctx, x.building) + '</span></div><div class="ml-tags">' + tags + '</div></div>' +
      '<div class="ml-score"><b data-count>' + s + '</b><small>综合分</small><span class="bar"><i style="width:' + s + '%"></i></span></div></div>' +
      '<div class="ml-why">' + ctx.icon('route', 'mini') + '<span>' + E(ctx, aiText(e, x) || x.why) + '</span>' + reasonTag(ctx, e, x) + '</div>' +
      (aiText(e, x) ? '<div class="ml-basis">依据：' + E(ctx, x.why) + '</div>' : '') +
      // 接不接、婉拒的说法都是模拟结果（固定种子 + 接单概率），不是真人回复，也不经模型：标「模拟」
      '<div class="ml-reply ml-reply--' + (x.accepted ? 'ok' : 'no') + '">' + badge + '<span class="ml-reply__t">' + E(ctx, x.reason.replace(/（接单概率 \d+%）$/, '')) + '</span><span class="ai-tag ai-tag--sim" title="接不接由固定种子按接单概率模拟；婉拒的说法也是模拟的，不是真人回复">模拟</span><em>接单概率 ' + Math.round(x.chance * 100) + '%</em></div></div>';
  }
  function roundHtml(ctx, r, pk, e) {
    return '<section class="ml-round" id="ml-r' + r.round + '" aria-label="第 ' + r.round + ' 轮">' +
      '<div class="ml-rhead"><span class="badge badge--blue">第 ' + r.round + ' 轮</span><span class="ml-rhead__t">' + ctx.icon('pin', 'mini') + E(ctx, pk) + ' ' + r.radiusText + (r.radiusText === '全校' ? '' : '内') + ' · 问 ' + r.asked.length + ' 位</span></div>' +
      '<div class="ml-rnote">' + E(ctx, r.note) + '</div>' +
      r.asked.map(function (x) { return candHtml(ctx, x, e); }).join('') + '</section>';
  }
  function skippedCard(ctx, sim) {
    var cnt = {};
    sim.skipped.forEach(function (x) { x.codes.forEach(function (c) { cnt[c] = (cnt[c] || 0) + 1; }); });
    var keys = Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; });
    return '<div class="card card--pad ml-skip"><div class="ml-skip__t">' + ctx.icon('filter') + '<b>跳过 ' + sim.skipped.length + ' 位</b><span>硬性不合适的人不打扰，原因如下</span></div>' +
      '<div class="ml-blk">' + keys.map(function (k) { return bk(ctx, k, (BK_LABEL[k] || k) + ' ' + cnt[k]); }).join('') + '</div>' +
      '<button class="btn btn--outline btn--sm ml-skip__go" data-act="go" data-to="/matchlab/rank">' + ctx.icon('list') + '看完整排序与每个人的原因</button></div>';
  }
  function resultView(ctx) {
    var cur = current(ctx), sim = cur.sim, req = ui.last.req;
    if (!sim) { ui.view = 'compose'; return composeView(ctx); }
    var pk = pname(req.pickup);
    var shown = Math.min(ui.shown, sim.rounds.length);
    var out = nav(0) + taskCard(ctx, req, '<button class="ml-edit" data-act="ml:edit" aria-label="修改需求">' + ctx.icon('edit') + '</button>');
    out += hint(ctx, '按距离、时间、意愿与信用推荐 · 每轮最多问 3 位');
    if (!sim.rounds.length) {
      return out + '<div class="note note--red">' + ctx.icon('alert') + '<span>' + E(ctx, sim.summary) + '</span></div>' + skippedCard(ctx, sim);
    }
    for (var i = 0; i < shown; i++) {
      var r = sim.rounds[i];
      var ids = r.asked.map(function (x) { return x.id; });
      out += roundHtml(ctx, r, pk, reasonsFor(ctx, 'round|' + cur.seed + '|' + reqKey(req) + '|' + r.round + '|' + ids.join(','), req, r.asked));
      var next = sim.rounds[i + 1];
      if (!r.acceptedId && next) {
        out += '<div class="note note--amber ml-widen">' + ctx.icon('route') + '<span>' + r.asked.length + ' 位都没接 → 第 ' + next.round + ' 轮' + (next.radius > r.radius ? '扩大到 ' + next.radiusText : '在 ' + next.radiusText + '内换下一批') + '</span></div>';
      }
    }
    if (shown >= sim.rounds.length) {
      if (sim.accepted) {
        out += '<div class="card ml-done" id="ml-done"><div class="ml-done__txt"><b>' + E(ctx, sim.acceptedName) + '接单啦</b>' +
          '<span>第 ' + sim.roundsUsed + ' 轮成交 · 共问 ' + sim.totalAsked + ' 位 · 每轮 ≤ 3 位</span>' +
          '<small>接下来两边的豚豚协商时间和地点；花积分、见面都先问主人</small></div>' + ctx.img('tt-cheer', 0.62) + '</div>';
      } else {
        out += '<div class="note note--red" id="ml-done">' + ctx.icon('alert') + '<span>' + E(ctx, sim.summary) + '</span></div>';
      }
      out += skippedCard(ctx, sim);
      out += '<div class="hint ml-foot"><i></i>最终时间和费用由双方主人确认<i></i></div>';
    }
    return out;
  }

  /* ---------- 完整排序 ---------- */
  function weightsCard(ctx) {
    var w = M.WEIGHTS;
    var rows = [
      ['distance', '1 − (宿舍→取件点 + ½ 回程) ÷ ' + M.PARAMS.distScale + ' 米'],
      ['time', '截止前能抽出完整一段时间；越早能出发、余量越大分越高'],
      ['willingness', '平时接单意愿 × 类型偏好 × 报价 × 路程（接近 TA 的上限会打折）'],
      ['credit', '#14 信用分 ÷ 100' + (hasCredit() ? '' : '（未接入时按 ' + M.PARAMS.defaultCredit + '）')]
    ];
    return '<div class="card card--pad ml-wcard"><h3 class="sec-title">' + ctx.icon('layers') + '排序公式（公开）</h3>' +
      '<div class="ml-formula">总分 = 100 × (' + ['distance', 'time', 'willingness', 'credit'].map(function (k) { return w[k].toFixed(2) + '×' + M.PART_LABEL[k]; }).join(' + ') + ')</div>' +
      rows.map(function (r) {
        return '<div class="ml-wrow"><span class="ml-wk"><b>' + M.PART_LABEL[r[0]] + '</b><em>' + Math.round(w[r[0]] * 100) + '%</em></span><span class="ml-wv">' + r[1] + '</span></div>';
      }).join('') +
      '<div class="ml-rule">' + ctx.icon('ban', 'mini') + '<span><b>直接跳过：</b>不接这类单 · 全程超出 TA 设的上限 · 报价比底线低 2 积分以上 · 截止前没空 · 正在帮别人跑单（与豚豚自动婉拒的规则一致）</span></div>' +
      '<div class="ml-rule">' + ctx.icon('route', 'mini') + '<span><b>每轮最多问 3 位：</b>' + M.RADII.map(M.radiusText).join(' → ') + '；上一轮没人接才扩大范围</span></div></div>';
  }
  function rankView(ctx) {
    var cur = current(ctx), req = ui.last.req;
    var list = M.rank(cur.task, W.CLASSMATES, cur.opts);
    var asked = {};
    if (cur.sim) cur.sim.rounds.forEach(function (r) { r.asked.forEach(function (x) { asked[x.id] = { round: r.round, ok: x.accepted, chosen: x.chosen }; }); });
    var ok = list.filter(function (x) { return !x.blockers.length; });
    var bad = list.filter(function (x) { return x.blockers.length; });
    var ae = reasonsFor(ctx, 'rank|' + cur.seed + '|' + reqKey(req) + '|' + ok.map(function (x) { return x.id + ':' + x.score; }).join(','), req, ok);
    var okRows = ok.map(function (x, i) {
      var a = asked[x.id], b = bandOf(x);
      var st = a ? (a.chosen ? '<span class="badge badge--green">第 ' + a.round + ' 轮 · 接单</span>' : '<span class="badge badge--gray">第 ' + a.round + ' 轮 · ' + (a.ok ? '也愿意' : '婉拒') + '</span>')
        : '<span class="ml-band">' + (b < M.RADII.length - 1 ? M.RADII[b] + ' 米内' : '全校') + '</span>';
      return '<div class="ml-rrow" data-mid="r-' + x.id + '"><span class="ml-rno">' + (i + 1) + '</span>' + ctx.av(x.id, 36) +
        '<div class="ml-rmain"><div class="ml-rname"><b>' + E(ctx, x.name) + '</b>' + st + '</div>' +
        '<div class="ml-rwhy">' + E(ctx, aiText(ae, x) || x.why) + ' ' + reasonTag(ctx, ae, x) + '</div>' + partsHtml(ctx, x) + '</div>' +
        '<div class="ml-rscore"><b data-count>' + x.score.toFixed(1) + '</b><small>' + Math.round(x.chance * 100) + '%</small></div></div>';
    }).join('');
    var badRows = bad.map(function (x) {
      return '<div class="ml-srow" data-mid="s-' + x.id + '">' + ctx.av(x.id, 30) + '<div class="ml-smain"><div class="ml-sname"><b>' + E(ctx, x.name) + '</b><span>离' + E(ctx, pname(req.pickup)) + ' ' + x.dist.approach + ' 米</span></div>' +
        '<div class="ml-blk">' + x.blockers.map(function (t, i) { return bk(ctx, x.blockerCodes[i], t); }).join('') + '</div></div></div>';
    }).join('');
    return nav(1) + taskCard(ctx, req) + weightsCard(ctx) +
      '<div class="card card--pad ml-rank"><h3 class="sec-title">' + ctx.icon('users') + '可以问的 ' + ok.length + ' 位<small>右侧：总分 / 接单概率</small></h3>' +
      // 权重一改，排名条目从旧位置滑到新位置
      (ok.length ? '<div class="ml-rlist" data-flip data-stagger>' + okRows + '</div>' : '<div class="ml-empty">全校都不合适，见下方原因</div>') + '</div>' +
      '<div class="card card--pad ml-rank"><h3 class="sec-title">' + ctx.icon('filter') + '跳过的 ' + bad.length + ' 位<small>写明原因，不打扰</small></h3>' +
      (bad.length ? '<div class="ml-slist" data-flip data-stagger>' + badRows + '</div>' : '<div class="ml-empty">没有人被跳过</div>') + '</div>' +
      '<div class="foot-note">' + E(ctx, W.DISCLAIMER) + ' · 信用分只用于互助匹配</div>';
  }

  /* ---------- 10 单压测 ---------- */
  function benchView(ctx) {
    var seed = ui.benchSeed;
    var b = M.benchmark(10, seed, { credit: creditMap(ctx, false) });
    var hist = [1, 2, 3].map(function (k) { return [k + ' 轮', b.hist[k] || 0]; });
    var more = Object.keys(b.hist).filter(function (k) { return k !== 'none' && Number(k) > 3; }).reduce(function (a, k) { return a + b.hist[k]; }, 0);
    if (more) hist.push(['4 轮+', more]);
    hist.push(['没人接', b.hist.none || 0]);
    var maxH = Math.max.apply(null, hist.map(function (h) { return h[1]; }).concat([1]));
    var rows = b.requests.map(function (r, i) {
      var t = r.task;
      var dots = r.perRound.map(function (k, j) {
        var last = j === r.perRound.length - 1;
        return '<span class="ml-dot' + (last && r.accepted ? ' ml-dot--ok' : '') + '" title="第 ' + (j + 1) + ' 轮问 ' + k + ' 位">' + k + '</span>';
      }).join('');
      var tone = !r.accepted ? 'red' : r.roundsUsed === 1 ? 'green' : r.roundsUsed <= 3 ? 'soft' : 'amber';
      return '<div class="ml-brow"><span class="ml-bno">' + (i + 1) + '</span>' +
        '<div class="ml-bmain"><b>' + E(ctx, t.title) + ' · ' + t.fee + ' 积分</b>' +
        '<span>' + M.clock(t.now) + ' 发 · ' + E(ctx, pname(t.pickup)) + (t.dropoff !== t.pickup ? ' → ' + E(ctx, pname(t.dropoff)) : ' 见面') + ' · ' + M.clock(t.deadlineMin) + ' 前</span>' +
        '<div class="ml-bres">' + (dots || '<span class="ml-dot">0</span>') + '<em>' + (r.accepted ? E(ctx, r.acceptedName) + '接 · 共问 ' + r.asked + ' 位' : (r.asked ? '问了 ' + r.asked + ' 位都没接' : '全校没有合适的人')) + '</em></div></div>' +
        '<span class="badge badge--' + tone + '">' + (r.accepted ? '第 ' + r.roundsUsed + ' 轮' : '无人接') + '</span></div>';
    }).join('');
    return nav(2) +
      '<div class="card card--pad ml-bhead"><div class="ml-bhead__top"><div><b class="ml-bhead__t">10 个需求压测</b><div class="ml-bhead__s">种子 ' + seed + ' · 虚构需求按发单先后派，接了单的人送完前算在忙</div></div>' + ctx.img('tt-star', 0.42) + '</div>' +
      '<div class="kpis"><div class="kpi"><div class="k">平均轮数</div><div class="v' + (b.avgRounds <= 3 ? ' ml-good' : ' ml-bad') + '">' + b.avgRounds + '</div></div>' +
      '<div class="kpi"><div class="k">每轮最多问</div><div class="v' + (b.maxPerRound <= 3 ? ' ml-good' : ' ml-bad') + '">' + b.maxPerRound + ' 位</div></div>' +
      '<div class="kpi"><div class="k">3 轮内有人接</div><div class="v">' + b.within3 + '/' + b.n + '</div></div></div>' +
      '<div class="ml-hist">' + hist.map(function (h) {
        return '<div class="ml-hbar"><span>' + h[0] + '</span><span class="bar"><i style="width:' + Math.round(h[1] / maxH * 100) + '%"></i></span><b>' + h[1] + '</b></div>';
      }).join('') + '</div>' +
      '<div class="ml-more">要求：平均 ≤ 3 轮、每轮 ≤ 3 位 · 没人接按 ' + M.MAX_ROUNDS + ' 轮从严计' + (hasCredit() ? ' · 信用分来自 #14 模拟数据' : '') + '</div></div>' +
      '<div class="card card--pad ml-blist"><h3 class="sec-title">' + ctx.icon('clipboard') + '逐单结果<small>圆点 = 每轮问了几位</small></h3>' + rows + '</div>';
  }

  /* ---------- 页面 ---------- */
  TT.page({
    id: 'matchlab',
    match: /^\/matchlab(?:\/(rank|bench))?$/,
    render: function (ctx, m) {
      init(ctx);
      var sub = m[1] || '';
      if (sub === 'rank') {
        return { title: '完整排序', back: '/matchlab', tab: null, tag: true, html: rankView(ctx),
          bar: '<div class="btn-row"><button class="btn btn--outline btn--lg" data-act="go" data-to="/matchlab/bench">' + ctx.icon('pulse') + '10 单压测</button><button class="btn btn--primary btn--lg" data-act="go" data-to="/matchlab">' + ctx.icon('send') + '回到派单</button></div>' };
      }
      if (sub === 'bench') {
        return { title: '10 单压测', back: '/matchlab', tab: null, tag: true, html: benchView(ctx),
          bar: '<div class="btn-row"><button class="btn btn--outline btn--lg" data-act="go" data-to="/matchlab">回实验室</button><button class="btn btn--primary btn--lg" data-act="ml:bench">' + ctx.icon('refund') + '再测一组</button></div>' };
      }
      var html, bar;
      if (ui.view === 'result' && ui.last.logIndex != null) {
        html = resultView(ctx);
        var cur = current(ctx), n = cur.sim ? cur.sim.rounds.length : 0;
        if (cur.sim && ui.shown < n) {
          bar = '<div class="btn-row"><button class="btn btn--outline btn--lg" data-act="ml:all">一次看完</button><button class="btn btn--primary btn--lg" data-act="ml:next">看第 ' + (ui.shown + 1) + ' 轮' + ctx.icon('chevRight') + '</button></div>';
        } else {
          bar = '<div class="btn-row"><button class="btn btn--outline btn--lg" data-act="go" data-to="/matchlab/rank">' + ctx.icon('list') + '完整排序</button><button class="btn btn--primary btn--lg" data-act="ml:edit">' + ctx.icon('edit') + '发下一单</button></div>';
        }
      } else {
        html = composeView(ctx);
        bar = '<div class="btn-row"><button class="btn btn--outline btn--lg" data-act="go" data-to="/matchlab/rank">' + ctx.icon('list') + '看排序</button><button class="btn btn--primary btn--lg" data-act="ml:dispatch">' + ctx.icon('send') + '派单</button></div>';
      }
      return { title: '需求匹配实验室', back: '/discover', tab: null, tag: true, html: html, bar: bar };
    },
    actions: {
      'ml:kind': function (ctx, el) { var k = el.getAttribute('data-v'); if (KINDS.indexOf(k) < 0) return; ui.last.req.kind = k; ui.nl = null; ui.last.logIndex = null; saveLast(ctx); ctx.rerender(); },
      'ml:step': function (ctx, el) {
        var k = el.getAttribute('data-k'), d = Number(el.getAttribute('data-d')), r = ui.last.req;
        if (k === 'deadline') r.deadline = clampInt(r.deadline + d, 20, 180, 60);
        else if (k === 'fee') r.fee = clampInt(r.fee + d, 1, 10, 3);
        else return;
        ui.nl = null; ui.last.logIndex = null; saveLast(ctx); ctx.rerender();
      },
      'ml:random': function (ctx) {
        var t = M.makeRequests(1, 'live-' + Date.now())[0];
        ui.last.req = normReq({ kind: t.kind, pickup: t.pickup, dropoff: t.dropoff, deadline: t.deadlineMin - t.now, fee: t.fee, requester: t.requester }, ctx);
        ui.nl = null; ui.last.logIndex = null; saveLast(ctx); ctx.rerender();
        ctx.toast('已随机生成一个虚构需求', 'info');
      },
      'ml:dispatch': function (ctx) {
        var log = getLog(ctx);
        if (log.length >= LOG_CAP) { ctx.toast('现场记录已满 ' + LOG_CAP + ' 单，请先清空', 'error'); return; }
        var task = taskOf(ui.last.req);
        var opts = { credit: creditMap(ctx, true), now: 0, busy: busyFrom(log) };
        var seed = log.length + 1;
        var sim = M.simulate(task, W.CLASSMATES, opts, seed);
        log.push({
          n: log.length + 1, req: JSON.parse(JSON.stringify(ui.last.req)), seed: seed,
          rounds: sim.roundsUsed, accepted: sim.accepted, name: sim.acceptedName, asked: sim.totalAsked,
          perRound: sim.rounds.map(function (r) { return r.asked.length; }), busy: M.busyWindow(sim)
        });
        ctx.save('matchlab/live', log);
        ui.last.logIndex = log.length - 1; saveLast(ctx);
        ui.view = 'result'; ui.shown = 1; ui.scrollTo = 'top';
        ctx.rerender();
      },
      'ml:next': function (ctx) { ui.shown += 1; ui.scrollTo = 'ml-r' + ui.shown; ctx.rerender(); },
      'ml:all': function (ctx) { ui.shown = ALL; ui.scrollTo = 'ml-done'; ctx.rerender(); },
      'ml:edit': function (ctx) { ui.view = 'compose'; ui.scrollTo = 'top'; ctx.rerender(); },
      'ml:clearlog': function (ctx) {
        ctx.confirm({ title: '清空现场记录', body: '只清空本实验室的派单记录（平均轮数重新计算、所有人恢复空闲），不影响其他演示数据。', ok: '清空', tone: 'danger' }).then(function (ok) {
          if (!ok) return;
          ctx.save('matchlab/live', []);
          ui.last.logIndex = null; saveLast(ctx); ui.view = 'compose';
          ctx.toast('已清空现场记录', 'ok'); ctx.rerender();
        });
      },
      'ml:bench': function (ctx) { ui.benchSeed += 1; ctx.save('matchlab/benchSeed', ui.benchSeed); ui.scrollTo = 'top'; ctx.rerender(); }
    },
    onSubmit: function (ctx, form) {
      if (form.getAttribute('data-form') !== 'ml-nl') return;
      var inp = document.getElementById('mlNL'), text = String(inp ? inp.value : '').replace(/\s+/g, ' ').trim();
      if (!text) { ctx.toast('先说一句需求', 'info'); return; }
      if (!TT.hub || !TT.hub.understand) { ctx.toast('一句话理解不可用，请直接在下面填', 'error'); return; }
      if (!TT.hub.aiOn || !TT.hub.aiOn()) { ui.nl = { err: '一句话理解要用 SAIG 模型，' + (TT.hub.aiWhyNot ? TT.hub.aiWhyNot() : '模型没连上') + '；可以直接在下面填' }; ctx.rerender(); return; }
      ui.nl = { busy: true }; ctx.rerender();
      TT.hub.understand({ text: text, owner: ui.last.req.requester }).then(function (r) {
        if (r && r.intent === 'task' && r.task && KINDS.indexOf(r.task.kind) >= 0) {
          var GUESS = { item: '物品', pickup: '取件点', dropoff: '送达点', time: '时限', fee: '跑腿费', budget: '代垫费用' };
          var g = (r.guessed || []).map(function (k) { return GUESS[k]; }).filter(Boolean);
          ui.nl = { src: 'saig:' + (r.model || ''), filled: applyParsed(ctx, r.task) + (g.length ? '；' + g.join('、') + '是豚豚推测的，可在下面改' : '') };
        }
        else if (r && r.reply) ui.nl = { err: r.reply };
        else ui.nl = { err: '模型这次没答上（' + ((TT.hub.aiWhyNot && TT.hub.aiWhyNot()) || '请稍后再试') + '），可以直接在下面填' };
        if (onRoute()) ctx.rerender();
      }, function () { ui.nl = { err: '解析失败，请直接在下面填' }; if (onRoute()) ctx.rerender(); });
    },
    onChange: function (ctx, el) {
      var k = el.getAttribute && el.getAttribute('data-k');
      if (!k || ['pickup', 'dropoff', 'requester'].indexOf(k) < 0) return;
      if (ui.last.req[k] === el.value) return;
      ui.last.req[k] = el.value;
      ui.last.req = normReq(ui.last.req, ctx);
      ui.nl = null; ui.last.logIndex = null; saveLast(ctx); ctx.rerender();
    },
    mount: function () {
      var main = document.getElementById('main');
      if (!ui.scrollTo || !main) return;
      var id = ui.scrollTo; ui.scrollTo = null;
      if (id === 'top') { main.scrollTop = 0; return; }
      var el = document.getElementById(id);
      if (el) main.scrollTop = Math.max(0, el.offsetTop - 8);
    }
  });
})();
