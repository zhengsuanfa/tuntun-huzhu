/* 豚豚 · #14 互评与信用（页面）
   /credit          我的信用（分数卡、明细、入口）
   /credit/rules    公开信用规则（公式 + 现场计算示例）
   /credit/records  模拟订单记录（≥200 单，状态筛选、按同学搜索、互评、刷分标记）
   /credit/fraud    刷分识别（3 种模式、证据、识别前后分数）
   /credit/board    同学信用一览（仅站内可见）
   数据：TTCredit.dataset() 模拟订单 + ctx.load('credit/live', []) 本机完成的互助单。
   红线：信用分只在互助场景内使用，不对外提供（无导出、无对外接口）。
   真实模型（SAIG）：只写「人话」那一层，分数/刷分标记/标签清单仍由 TTCredit 按公开规则算；服务端会用同一份代码重算再校验。
     /credit        「豚豚帮你读懂这个分」→ POST /api/ai/credit-explain（自动，一人一次，结果缓存在内存）
     /credit/fraud  每起刷分旁的「复核参谋」→ POST /api/ai/fraud-review（按需点击，规则标记始终有效）
     /credit        「试写一条评价」演示 → POST /api/ai/rating-tags（标签只能从白名单里挑）
   模型不可用或校验不过（aiCall 返回 null）时回落到规则版本，标「规则模板」。 */
(function () {
  'use strict';
  var TT = window.TT, C = window.TTCredit, W = window.TTWorld;
  if (!TT || !TT.page || !C || !W) return;

  var P = C.RULES.params;
  var PAGE = 30;
  var SIM = null, memo = null;

  /* ---------- 真实模型（SAIG）：状态只放内存，页面重绘不丢 ---------- */
  var AI = { explain: {}, fraud: {} };
  function aiOn() { return !!(TT.hub && TT.hub.aiOn && TT.hub.aiOn()); }
  function onRoute() { return /^#\/credit(\/|$)/.test(location.hash); }
  function liveOrders(ctx) { var l = ctx.load('credit/live', []); return Array.isArray(l) ? l : []; }
  function srcOf(r) { return (r.source || 'saig') + ':' + (r.model || ''); }
  // 服务模式下模型状态是异步拿到的：从「不可用」变成「可用」时重绘一次，让本页补上模型版本
  var aiSeen = false;
  if (TT.hub && TT.hub.on) TT.hub.on(function () { var on = aiOn(); if (on && !aiSeen && onRoute() && TT.ctx) TT.ctx.rerender(); aiSeen = on; });

  // 互评标签白名单（与 server/ai/features/credit.js 一致）：TTCredit.TAGS + 主流程互评页的标签
  var APP_TAGS = { forProvider: ['准时送达', '沟通顺畅', '物品完好'], forRequester: ['描述清楚', '爽快', '交接准时'] };
  function allowedTags(side) {
    var T = C.TAGS[side] || C.TAGS.forProvider, out = [];
    [].concat(T.good, T.mid, T.bad, APP_TAGS[side] || []).forEach(function (t) { if (out.indexOf(t) < 0) out.push(t); });
    return out;
  }
  // 规则版：关键词 → 标签；辱骂词表；隐私（任何同学的隐私字段 + 号码/微信形态）
  var KW = [
    [/准时|按时|很快|超快|及时|没迟到/, ['准时送达', '准时取件', '交接准时']],
    [/热|完好|没洒|包装|仔细/, ['物品完好']],
    [/沟通|回复|回消息|报备/, ['沟通顺畅', '主动报备进度']],
    [/靠谱|放心|下次还找/, ['很靠谱']],
    [/(?:^|[^没])迟到/, ['迟到较久']],
    [/晚了|迟了|慢|等了/, ['稍有延迟', '等待较久', '迟到较久']],
    [/清楚|详细/, ['描述清楚']],
    [/礼貌|客气/, ['很有礼貌']],
    [/爽快|痛快|干脆/, ['爽快']],
    [/顺利/, ['交接顺利']],
    [/联系不上|不回/, ['联系不上']]
  ];
  var ABUSIVE = /傻[逼比bB叉]|煞笔|\bsb\b|滚(?:开|蛋|出去|远点)|去死|垃圾人|废物|脑残|白痴|妈的|tmd|操你|贱人|有病吧/i;
  var GENERIC_PRIVATE = /1[3-9]\d[-\s]?\d{4}[-\s]?\d{4}|\d[\d\-\s]{6,}\d|(?:微信号?|vx|wx|v信|qq)\s*[:：是为]?\s*[A-Za-z0-9_-]{5,}|[A-Za-z]?\d{1,2}[-－]\d{3,4}|\d{3,4}\s*(?:室|寝|宿舍)/i;
  function rulePrivacy(text) {
    if (GENERIC_PRIVATE.test(text)) return true;
    var Pv = window.TTPrivacy;
    return !!(Pv && Pv.leaksFor && W.CLASSMATES.some(function (c) { return Pv.leaksFor(c.id, text).length > 0; }));
  }
  function ruleTags(text, side) {
    var allowed = allowedTags(side), tags = [];
    KW.forEach(function (k) {
      if (!k[0].test(text)) return;
      var t = k[1].filter(function (x) { return allowed.indexOf(x) >= 0; })[0];
      if (t && tags.indexOf(t) < 0) tags.push(t);
    });
    var flags = { abusive: ABUSIVE.test(text), privacy: rulePrivacy(text) };
    return { tags: tags.slice(0, 3), flags: flags, note: flags.abusive ? '换个温和的说法，对方更容易接受' : flags.privacy ? '别在评价里写联系方式，提交时会被打码' : '', src: 'rule' };
  }

  function sim() { return SIM || (SIM = C.dataset()); }
  function data(ctx) {
    var live = ctx.load('credit/live', []);
    if (!Array.isArray(live)) live = [];
    var key = JSON.stringify(live);
    if (memo && memo.key === key) return memo.d;
    var orders = C.merge(sim().orders, live);
    var findings = C.detect(orders);
    var all = C.computeAll(orders, { findings: findings });
    var flagged = {};
    findings.forEach(function (f) { f.orderIds.forEach(function (id) { if (!flagged[id]) flagged[id] = f; }); });
    var d = { orders: orders, findings: findings, all: all, flagged: flagged, live: orders.filter(function (o) { return o.source === 'live'; }).length, before: null };
    memo = { key: key, d: d };
    return d;
  }
  function before(d) { return d.before || (d.before = C.computeAll(d.orders, { ignoreFraud: true })); }
  function viewer(ctx) { var id = ctx.me; return W.get(id) ? id : 'xiaohe'; }
  function nm(id) { var c = id && W.get(id); return c ? c.name : (id ? String(id) : '未接单'); }
  function rule(p) { for (var i = 0; i < C.RULES.fraudRules.length; i++) if (C.RULES.fraudRules[i].pattern === p) return C.RULES.fraudRules[i]; return {}; }

  /* ---------- 小部件 ---------- */
  function lv(r) { return '<span class="badge badge--' + r.tone + '">' + r.level + '</span>'; }
  function stars(ctx, n) {
    var s = '<span class="cr-stars" aria-label="' + n + ' 星">';
    for (var i = 1; i <= 5; i++) s += ctx.icon('star', i <= n ? 'cr-on' : '');
    return s + '</span>';
  }
  function sgn(x, dec) {
    if (!x) return '0';
    var v = dec ? Math.abs(x).toFixed(1) : String(Math.abs(x));
    return (x > 0 ? '+' : '−') + v;
  }
  function pct(x) { return x == null ? '—' : Math.round(x * 100) + '%'; }
  function avg(x) { return x == null ? '—' : x.toFixed(1); }
  var STATUS_TONE = { completed: 'green', timeout: 'amber', cancelled: 'gray', disputed: 'red' };
  function statusBadge(o) { return '<span class="badge badge--' + STATUS_TONE[o.status] + '">' + C.STATUS_TEXT[o.status] + '</span>'; }

  function breakdownHtml(ctx, r) {
    var rows = r.breakdown.map(function (b) {
      var dec = b.key === 'completion' || b.key === 'rating';
      var cls = b.points > 0 ? 'cr-pos' : b.points < 0 ? 'cr-neg' : 'cr-zero';
      return '<div class="cr-bd__row"><div class="cr-bd__k"><b>' + b.label + '</b><span>' + ctx.esc(b.value) + '</span></div><em class="' + cls + '">' + sgn(b.points, dec) + '</em></div>';
    }).join('');
    return '<div class="cr-bd">' + rows +
      '<div class="cr-bd__sum"><span>合计 ' + r.total.toFixed(1) + '，四舍五入</span><b>' + r.score + ' 分</b></div></div>';
  }

  /* ---------- /credit 我的信用 ---------- */
  function home(ctx, d) {
    var me = viewer(ctx), r = d.all[me], c = W.get(me);
    var nRecords = d.orders.length;
    var html = '' +
      '<div class="card cr-hero">' +
        '<div class="cr-hero__who">' + ctx.av(me, 50) + '<div><b>' + ctx.esc(c.name) + '</b><div class="cr-sub">' + ctx.esc(c.major) + (c.registered ? ' · 注册同学' : ' · 虚构示例') + '</div></div></div>' +
        '<div class="cr-hero__label">信用分</div>' +
        '<div class="cr-hero__score"><span class="cr-hero__num" data-count>' + r.score + '</span>' + lv(r) + '</div>' +
        '<div class="bar cr-hero__bar"><i style="width:' + r.score + '%"></i></div>' +
        '<div class="cr-hero__art">' + ctx.img('tt-starhug', 0.92) + '</div>' +
      '</div>' +
      '<div class="kpis">' +
        '<div class="kpi"><div class="k">完成率</div><div class="v">' + pct(r.completionRate) + '</div></div>' +
        '<div class="kpi"><div class="k">平均星级</div><div class="v">' + avg(r.avgRating) + '<small class="cr-kpi-u">★</small></div></div>' +
        '<div class="kpi"><div class="k">计入订单</div><div class="v">' + r.counts.counted + '<small class="cr-kpi-u">单</small></div></div>' +
      '</div>' +
      '<div class="note note--blue">' + ctx.icon('shield') + '信用分只在互助场景内使用，不对外提供</div>' +
      '<div class="card card--pad">' +
        '<h3 class="sec-title">' + ctx.icon('layers') + '分数怎么来的<small>按公开规则逐项可算</small></h3>' +
        breakdownHtml(ctx, r) +
      '</div>' +
      explainCard(ctx, d, r) +
      (r.excluded.length ? '<button class="note note--amber cr-notebtn" data-act="go" data-to="/credit/fraud">' + ctx.icon('alert') + '<span>有 ' + r.excluded.length + ' 条评价因刷分嫌疑未计入，点此查看</span>' + ctx.icon('chevRight') + '</button>' : '') +
      '<div class="card cr-entries"><div class="list">' +
        entry(ctx, 'book', '公开信用规则', 'v' + C.RULES.version + ' · 人人可见', '/credit/rules') +
        entry(ctx, 'list', '模拟订单记录', nRecords + ' 单' + (d.live ? ' · 含本机 ' + d.live : ''), '/credit/records') +
        entry(ctx, 'alert', '刷分识别', '识别 ' + d.findings.length + ' 起', '/credit/fraud') +
        entry(ctx, 'users', '同学信用一览', '仅站内', '/credit/board') +
      '</div></div>' +
      recent(ctx, r) +
      tryCard(ctx) +
      '<div class="foot-note">' + ctx.esc(W.DISCLAIMER) + '</div>';
    return { title: '我的信用', back: '/me', tab: null, tag: true, html: html };
  }

  // 「豚豚帮你读懂这个分」：模型把公开规则算出的明细说成人话；数字由服务端逐个核对，回落为规则解释
  function explainCard(ctx, d, r) {
    var key = r.userId + '|' + r.score + '|' + r.total + '|' + d.live;
    var e = AI.explain[key];
    if (!e && aiOn()) {
      e = AI.explain[key] = { st: 'loading' };
      TT.hub.aiCall('/api/ai/credit-explain', { owner: r.userId, score: r.score, live: liveOrders(ctx) }).then(function (res) {
        AI.explain[key] = res && res.score === r.score && res.summary ? { st: 'ok', summary: res.summary, tips: res.tips || [], src: srcOf(res) } : { st: 'fail' };
        if (onRoute()) ctx.rerender();
      });
    }
    var ok = !!(e && e.st === 'ok'), loading = !!(e && e.st === 'loading');
    var tips = ok ? e.tips : [];
    return '<div class="card card--pad cr-ai">' +
      '<h3 class="sec-title">' + ctx.icon('sparkle') + '豚豚帮你读懂这个分<small class="cr-ai__tag">' + (loading ? ctx.aiThinking('豚豚在读') : ctx.aiTag(ok ? e.src : 'rule')) + '</small></h3>' +
      '<div class="cr-say">' + ctx.ttAv(40) + '<div class="bubble cr-say__b">' + ctx.esc(ok ? e.summary : C.explain(r)) + '</div></div>' +
      (tips.length ? '<ul class="cr-tips">' + tips.map(function (t) { return '<li>' + ctx.icon('check', 'mini') + '<span>' + ctx.esc(t) + '</span></li>'; }).join('') + '</ul>' : '') +
      '<div class="cr-ai__foot">' + (ok ? '数字都来自上面的明细，已逐个核对；分数只按公开规则算，豚豚只负责解释' : '按公开规则自动生成，和上面的明细一致') + '</div>' +
    '</div>';
  }

  // 「试写一条评价」：评语 → 白名单标签 + 辱骂/隐私提醒（演示，不提交；正式互评页可调同一接口）
  function tryState(ctx) { var s = ctx.stateOf('credit'); if (!s.tr) s.tr = { side: 'forProvider', text: '', res: null, busy: false }; return s.tr; }
  function tryCard(ctx) {
    var st = tryState(ctx), res = st.res;
    var sides = [['forProvider', '评帮忙方'], ['forRequester', '评需求方']].map(function (x) {
      var on = st.side === x[0];
      return '<button type="button" class="chip' + (on ? ' chip--on' : ' chip--line') + '" data-act="credit:tryside" data-side="' + x[0] + '" aria-pressed="' + on + '">' + x[1] + '</button>';
    }).join('');
    var out = '';
    if (st.busy) out = '<div class="cr-try__res">' + ctx.aiThinking('豚豚在挑标签') + '</div>';
    else if (res) {
      out = '<div class="cr-try__res"><div class="cr-try__tags"><span class="cr-try__k">标签</span>' +
        (res.tags.length ? res.tags.map(function (t) { return '<span class="badge badge--soft">' + ctx.esc(t) + '</span>'; }).join('') : '<span class="cr-try__none">没有贴切的标签</span>') +
        ctx.aiTag(res.src) + '</div>' +
        (res.flags.abusive ? '<div class="note note--red cr-mt">' + ctx.icon('alert') + '<span>措辞可能伤人，建议改一改再提交</span></div>' : '') +
        (res.flags.privacy ? '<div class="note note--amber cr-mt">' + ctx.icon('lock') + '<span>含联系方式或宿舍等隐私，提交时会被打码</span></div>' : '') +
        (res.note ? '<p class="cr-p">' + ctx.esc(res.note) + '</p>' : '') + '</div>';
    }
    return '<div class="card card--pad cr-try">' +
      '<h3 class="sec-title">' + ctx.icon('edit') + '试写一条评价<small>演示 · 不会提交</small></h3>' +
      '<div class="chips cr-try__sides" role="group" aria-label="评价对象">' + sides + '</div>' +
      '<label class="cr-vh" for="crTry">评语</label>' +
      '<textarea id="crTry" class="textarea cr-try__txt" maxlength="100" rows="2" placeholder="比如：饭还是热的，路上一直报备进度，下次还找你">' + ctx.esc(st.text || '') + '</textarea>' +
      '<div class="cr-try__bar"><span>标签只从公开清单里挑，不会改星级</span><button class="btn btn--primary btn--sm" data-act="credit:trytags"' + (st.busy ? ' disabled' : '') + '>' + ctx.icon('sparkle') + '帮我挑标签</button></div>' +
      out + '</div>';
  }
  function entry(ctx, ic, t, v, to) {
    return '<button class="list__item" data-act="go" data-to="' + to + '">' + ctx.icon(ic) + '<span>' + t + '</span><span class="val">' + ctx.esc(v) + ctx.icon('chevRight', 'chev') + '</span></button>';
  }
  function recent(ctx, r) {
    var list = r.received.slice(0, 3);
    if (!list.length) return '';
    return '<div class="card card--pad"><h3 class="sec-title">' + ctx.icon('star') + '最近收到的评价<small>共 ' + r.counts.ratings + ' 条</small></h3>' +
      '<div class="cr-recv">' + list.map(function (x) {
        return '<div class="cr-recv__item">' + ctx.av(x.by, 34) + '<div class="cr-recv__main"><div class="cr-recv__top"><b>' + ctx.esc(nm(x.by)) + '</b>' + stars(ctx, x.stars) + '<span class="cr-recv__t">' + C.fmt(x.at) + '</span></div>' +
          '<div class="cr-recv__txt">' + ctx.esc(x.tags.join(' · ')) + (x.comment ? '<q>' + ctx.esc(x.comment) + '</q>' : '') + '</div></div></div>';
      }).join('') + '</div></div>';
  }

  /* ---------- /credit/rules 公开规则 ---------- */
  function rules(ctx, d) {
    var me = viewer(ctx), r = d.all[me];
    var sec = {}; C.RULES.sections.forEach(function (s) { sec[s.id] = s; });
    function ul(items) { return '<ul class="cr-ul">' + items.map(function (t) { return '<li>' + ctx.esc(t) + '</li>'; }).join('') + '</ul>'; }
    var html = '' +
      '<div class="hero cr-rhero"><h2 class="hero__title">规则公开，<br>分数可手算</h2><div class="hero__sub">' + ctx.esc(C.RULES.title) + ' · v' + C.RULES.version + '</div><div class="hero__art">' + ctx.img('tt-star', 0.74) + '</div></div>' +
      '<div class="note note--blue">' + ctx.icon('shield') + '只在互助场景内使用，不对外提供</div>' +
      '<div class="card card--pad">' +
        '<h3 class="sec-title">' + ctx.icon('doc') + '计算公式</h3>' +
        '<div class="cr-formula">' +
          '<div><b>信用分</b> = ' + P.base + '</div>' +
          '<div>+ ' + P.wCompletion + ' × 平滑完成率</div>' +
          '<div>+ ' + P.wRating + ' × (平滑均星 − 1) ÷ 4</div>' +
          '<div>− ' + P.timeoutPenalty + ' × 超时单 − ' + P.disputePenalty + ' × 争议单</div>' +
          '<div>− ' + P.fraudPenalty + ' × 刷分起数</div>' +
        '</div>' +
        '<p class="cr-p">' + ctx.esc(C.RULES.rounding) + '</p>' +
        '<div class="cr-smooth">' +
          '<div class="inset cr-smooth__i"><b>平滑完成率</b><span>' + ctx.esc(C.RULES.smoothing.completion.replace('平滑完成率 = ', '')) + '</span></div>' +
          '<div class="inset cr-smooth__i"><b>平滑均星</b><span>' + ctx.esc(C.RULES.smoothing.rating.replace('平滑均星 = ', '')) + '</span></div>' +
        '</div>' +
        '<p class="cr-p">' + ctx.esc(C.RULES.smoothing.why) + '</p>' +
      '</div>' +
      '<div class="card card--pad">' +
        '<h3 class="sec-title">' + ctx.icon('award') + '等级</h3>' +
        '<div class="cr-levels">' +
          '<div><span class="badge badge--green">靠谱</span><small>≥' + P.levels[0].min + ' 分</small></div>' +
          '<div><span class="badge badge--soft">良好</span><small>' + P.levels[1].min + '–' + (P.levels[0].min - 1) + ' 分</small></div>' +
          '<div><span class="badge badge--amber">需改进</span><small>&lt;' + P.levels[1].min + ' 分</small></div>' +
          '<div><span class="badge badge--violet">新手</span><small>计入 &lt;' + P.newbieMin + ' 单</small></div>' +
        '</div>' +
      '</div>' +
      '<div class="card card--pad"><h3 class="sec-title">' + ctx.icon('clipboard') + sec.what.title + '</h3>' + ul(sec.what.items) + '</div>' +
      '<div class="card card--pad"><h3 class="sec-title">' + ctx.icon('star') + sec.rate.title + '</h3>' + ul(sec.rate.items) + '</div>' +
      '<div class="card card--pad"><h3 class="sec-title">' + ctx.icon('alert') + sec.fraud.title + '</h3>' +
        '<div class="cr-frules">' + C.RULES.fraudRules.map(function (f) {
          return '<div class="cr-frule"><span class="cr-frule__ic">' + ctx.icon(f.icon) + '</span><div><b>' + f.label + '</b><p>' + ctx.esc(f.rule) + '</p></div></div>';
        }).join('') + '</div>' +
        '<p class="cr-p">' + ctx.esc(sec.fraud.items[sec.fraud.items.length - 1]) + '</p>' +
      '</div>' +
      '<div class="card card--pad cr-example">' +
        '<h3 class="sec-title">' + ctx.icon('pulse') + '现场算一遍<small>' + ctx.esc(nm(me)) + ' · 实时数据</small></h3>' +
        '<ol class="cr-steps">' + C.steps(r).map(function (t) { return '<li>' + ctx.esc(t) + '</li>'; }).join('') + '</ol>' +
        '<div class="cr-example__end">与「我的信用」显示一致：<b>' + r.score + ' 分 · ' + r.level + '</b></div>' +
      '</div>' +
      '<div class="card card--pad"><h3 class="sec-title">' + ctx.icon('shield') + sec.scope.title + '</h3>' + ul(sec.scope.items.concat(sec.open.items)) + '</div>';
    return { title: '公开信用规则', back: '/credit', tab: null, tag: true, html: html };
  }

  /* ---------- /credit/records 订单记录 ---------- */
  var FILTERS = [['all', '全部'], ['completed', '已完成'], ['timeout', '超时'], ['disputed', '争议'], ['cancelled', '已取消'], ['flag', '刷分标记'], ['live', '本机']];
  function recState(ctx) { var s = ctx.stateOf('credit'); if (!s.rec) s.rec = { f: 'all', q: '', n: PAGE, fid: '' }; return s.rec; }
  function filtered(ctx, d, st) {
    var q = (st.q || '').trim().toLowerCase();
    return d.orders.filter(function (o) {
      if (st.f === 'flag') { if (!d.flagged[o.id] || (st.fid && d.flagged[o.id].id !== st.fid)) return false; }
      else if (st.f === 'live') { if (o.source !== 'live') return false; }
      else if (st.f !== 'all' && o.status !== st.f) return false;
      if (!q) return true;
      return nm(o.requester).toLowerCase().indexOf(q) >= 0 || nm(o.provider).toLowerCase().indexOf(q) >= 0 ||
        String(o.requester).indexOf(q) >= 0 || String(o.provider || '').indexOf(q) >= 0 || o.id.toLowerCase().indexOf(q) >= 0;
    }).slice().reverse(); // 新的在前
  }
  function rateLine(ctx, o, side, flag) {
    var by = side === 'byRequester' ? o.requester : o.provider, to = side === 'byRequester' ? o.provider : o.requester;
    var x = o.ratings && o.ratings[side];
    var who = '<span class="cr-rt__who">' + ctx.esc(nm(by)) + '评' + ctx.esc(nm(to)) + '</span>';
    if (!x) return '<div class="cr-rt cr-rt--none">' + who + '<span class="cr-rt__txt">未评价 · 不计分</span></div>';
    return '<div class="cr-rt' + (flag ? ' cr-rt--x' : '') + '">' + who + stars(ctx, x.stars) +
      '<span class="cr-rt__txt">' + ctx.esc(x.tags.join(' · ')) + (x.comment ? '「' + ctx.esc(x.comment) + '」' : '') + '</span></div>';
  }
  function recRow(ctx, d, o) {
    var f = d.flagged[o.id];
    return '<div class="cr-rec' + (f ? ' cr-rec--flag' : '') + '">' +
      '<div class="cr-rec__head"><span class="cr-kind">' + ctx.esc(o.kind) + '</span><b class="cr-rec__item">' + ctx.esc(o.item || o.kind) + '</b>' + ctx.pts(o.fee, 15) + '</div>' +
      '<div class="cr-rec__who">' + ctx.esc(nm(o.requester)) + '<span class="cr-arrow">' + ctx.icon('chevRight') + '</span>' + ctx.esc(o.provider ? nm(o.provider) : '未接单') +
        '<span class="cr-rec__meta">' + C.fmt(o.createdAt) + (o.status === 'completed' && o.durationMin ? ' · 用时 ' + o.durationMin + ' 分' : '') + '</span>' + statusBadge(o) + '</div>' +
      (o.status === 'completed' ? rateLine(ctx, o, 'byRequester', f) + rateLine(ctx, o, 'byProvider', f) : '') +
      (f ? '<div class="cr-rec__flag">' + ctx.icon('alert') + ctx.esc(f.label) + ' · ' + f.id + ' · 评价不计分</div>' : '') +
      '<div class="cr-rec__id">' + ctx.esc(o.id) + (o.source === 'live' ? ' · 本机' : ' · 模拟') + '</div>' +
    '</div>';
  }
  function listHtml(ctx, d, st) {
    var L = filtered(ctx, d, st), shown = L.slice(0, st.n);
    var more = L.length > shown.length ? '<button class="btn btn--outline btn--md btn--block" data-act="credit:more">再显示 ' + Math.min(PAGE, L.length - shown.length) + ' 单（还有 ' + (L.length - shown.length) + ' 单）</button>' : '';
    return {
      count: '筛出 <b>' + L.length + '</b> 单' + (st.f === 'flag' && st.fid ? ' · 仅 ' + st.fid : ''),
      html: shown.length ? '<div class="card cr-recs">' + shown.map(function (o) { return recRow(ctx, d, o); }).join('') + '</div>' + more
        : '<div class="card empty">' + ctx.img('tt-peek', 0.7) + '没有符合条件的订单</div>'
    };
  }
  function records(ctx, d) {
    var st = recState(ctx);
    var counts = { all: d.orders.length, flag: Object.keys(d.flagged).length, live: d.live };
    d.orders.forEach(function (o) { counts[o.status] = (counts[o.status] || 0) + 1; });
    var L = listHtml(ctx, d, st);
    var html = '' +
      '<div class="card cr-rsum">' +
        '<div class="cr-rsum__n"><b>' + d.orders.length + '</b><span>条订单记录</span></div>' +
        '<div class="cr-rsum__t">模拟 ' + (d.orders.length - d.live) + ' 单（近 ' + P.windowDays + ' 天 · 24 位虚构同学）' + (d.live ? ' + 本机完成 ' + d.live + ' 单' : '') + '<br>完成后双方互评，规则对所有人公开</div>' +
      '</div>' +
      '<label class="cr-search">' + ctx.icon('search') + '<span class="cr-vh">按同学搜索</span><input id="crQ" type="search" autocomplete="off" placeholder="按同学搜索，如：林同学" value="' + ctx.esc(st.q) + '"></label>' +
      '<div class="chips cr-chips" role="group" aria-label="按状态筛选">' + FILTERS.filter(function (f) { return f[0] !== 'live' || d.live; }).map(function (f) {
        var on = st.f === f[0];
        return '<button class="chip' + (on ? ' chip--on' : ' chip--line') + (f[0] === 'flag' ? ' cr-chip--flag' : '') + '" data-act="credit:filter" data-f="' + f[0] + '" aria-pressed="' + on + '">' + f[1] + '<small>' + (counts[f[0]] || 0) + '</small></button>';
      }).join('') + '</div>' +
      '<div class="cr-count" id="crCount">' + L.count + (st.fid ? ' <button class="cr-link" data-act="credit:clearfid">看全部刷分单</button>' : '') + '</div>' +
      '<div id="crList" class="cr-list">' + L.html + '</div>';
    return { title: '模拟订单记录', back: '/credit', tab: null, tag: true, html: html };
  }

  /* ---------- /credit/fraud 刷分识别 ---------- */
  function fraud(ctx, d) {
    var B = before(d);
    var users = {}, exRatings = 0;
    var byId = {}; d.orders.forEach(function (o) { byId[o.id] = o; });
    d.findings.forEach(function (f) { f.users.forEach(function (u) { users[u] = 1; }); });
    function nRatings(f) { var n = 0; f.orderIds.forEach(function (id) { var o = byId[id]; if (o.ratings.byRequester) n++; if (o.ratings.byProvider) n++; }); return n; }
    d.findings.forEach(function (f) { exRatings += nRatings(f); });
    var cards = d.findings.map(function (f) {
      var R = rule(f.pattern);
      return '<div class="card card--pad cr-fc">' +
        '<div class="cr-fc__head"><span class="cr-fc__ic">' + ctx.icon(R.icon || 'alert') + '</span><div class="cr-fc__ttl"><b>' + ctx.esc(f.label) + '</b><span>' + ctx.esc(R.rule) + '</span></div><span class="badge badge--red">' + f.id + '</span></div>' +
        '<div class="inset cr-fc__ev"><b>证据</b>' + ctx.esc(f.evidence) + '</div>' +
        '<div class="cr-fc__users">' + f.users.map(function (u) {
          var core = f.core.indexOf(u) >= 0;
          return '<div class="cr-u">' + ctx.av(u, 40) + '<span>' + ctx.esc(nm(u)) + '</span><em class="' + (core ? 'cr-u--core' : '') + '">' + (core ? '获益' : '配合评价') + '</em></div>';
        }).join('') + '</div>' +
        '<div class="cr-fc__ba">' + f.core.map(function (u) {
          var a = d.all[u], b = B[u];
          return '<div class="cr-ba"><span class="cr-ba__n">' + ctx.esc(nm(u)) + '</span><span class="cr-ba__s"><s>' + b.score + '</s>' + ctx.icon('chevRight') + '<b>' + a.score + '</b></span>' + lv(a) + '</div>';
        }).join('') + '</div>' +
        '<div class="cr-fc__foot"><span>命中 ' + f.orderIds.length + ' 单 · 剔除评价 ' + nRatings(f) + ' 条</span><button class="btn btn--outline btn--sm" data-act="credit:seeflag" data-fid="' + f.id + '">查看订单</button></div>' +
        fraudAI(ctx, f) +
      '</div>';
    }).join('');
    // 对照：没被标记的高频同学
    var cnt = {};
    d.orders.forEach(function (o) { [o.requester, o.provider].forEach(function (u) { if (u) cnt[u] = (cnt[u] || 0) + 1; }); });
    var normal = Object.keys(cnt).filter(function (u) { return !users[u]; }).sort(function (a, b) { return cnt[b] - cnt[a]; }).slice(0, 3);
    var ctrl = '<div class="card card--pad"><h3 class="sec-title">' + ctx.icon('checkCircle') + '对照：高频同学未被误判</h3>' +
      '<p class="cr-p">订单多、也常给好评，但没有互刷/成环/秒单的特征，分数照常计算。</p>' +
      '<div class="cr-ctrl">' + normal.map(function (u) {
        var a = d.all[u], top = topPartner(d.orders, u);
        return '<div class="cr-ctrl__row">' + ctx.av(u, 36) + '<div class="cr-ctrl__m"><b>' + ctx.esc(nm(u)) + '</b><span>' + cnt[u] + ' 单 · 最常合作 ' + ctx.esc(nm(top[0])) + ' ' + top[1] + ' 单</span></div><span class="badge badge--green"><span class="dot"></span>无异常</span><b class="cr-ctrl__s">' + a.score + '</b></div>';
      }).join('') + '</div></div>';
    var html = '' +
      '<div class="hero cr-fhero"><h2 class="hero__title">好评刷不出来，<br>证据摆在这里</h2><div class="hero__sub">' + d.orders.length + ' 单里自动识别 3 种刷分</div><div class="hero__art">' + ctx.img('tt-peek', 0.96) + '</div></div>' +
      '<div class="kpis">' +
        '<div class="kpi"><div class="k">识别刷分</div><div class="v">' + d.findings.length + '<small class="cr-kpi-u">起</small></div></div>' +
        '<div class="kpi"><div class="k">涉及同学</div><div class="v">' + Object.keys(users).length + '<small class="cr-kpi-u">人</small></div></div>' +
        '<div class="kpi"><div class="k">剔除评价</div><div class="v">' + exRatings + '<small class="cr-kpi-u">条</small></div></div>' +
      '</div>' +
      '<div class="note">' + ctx.icon('info') + '<span>命中订单的评价不计分、不计完成率；获益账号每起 −' + P.fraudPenalty + ' 分，可申请人工复核</span></div>' +
      cards + ctrl;
    return { title: '刷分识别', back: '/credit', tab: null, tag: true, html: html };
  }
  // 复核参谋：按需点击（不会对每起自动调用）；规则标记始终有效，参谋意见只供人工复核参考
  function fraudKey(f) { return f.id + '|' + f.pattern + '|' + f.orderIds.join(','); }
  function ruleReview(f) {
    var R = rule(f.pattern);
    return { st: 'ok', src: 'rule', suggestion: 'keep_flag', summary: f.label + '：命中公开规则，涉及 ' + f.users.length + ' 位同学、' + f.orderIds.length + ' 单。', why: [R.rule, f.evidence] };
  }
  function fraudAI(ctx, f) {
    var e = AI.fraud[fraudKey(f)];
    if (!e) {
      return '<div class="cr-fr"><button class="btn btn--ghost btn--sm" data-act="credit:review" data-fid="' + f.id + '">' + ctx.icon('sparkle') + '请复核参谋看看</button><span class="cr-fr__hint">按需调用 · 只作参考</span></div>';
    }
    if (e.st === 'loading') return '<div class="cr-fr cr-fr--box" aria-live="polite">' + ctx.aiThinking('复核参谋在看证据') + '</div>';
    var keep = e.suggestion === 'keep_flag';
    return '<div class="cr-fr cr-fr--box" aria-live="polite">' +
      '<div class="cr-fr__head"><b>复核参谋</b>' + ctx.aiTag(e.src) + '<span class="badge badge--' + (keep ? 'green' : 'amber') + ' cr-tiny">' + (keep ? '建议维持标记' : '建议人工复核') + '</span></div>' +
      '<p class="cr-fr__sum">' + ctx.esc(e.summary) + '</p>' +
      '<ul class="cr-fr__why">' + e.why.map(function (t) { return '<li>' + ctx.esc(t) + '</li>'; }).join('') + '</ul>' +
      '<div class="cr-fr__foot">' + ctx.icon('shield', 'mini') + '<span>规则标记仍然有效；参谋意见只供人工复核参考，不会改分</span></div>' +
    '</div>';
  }
  function topPartner(orders, u) {
    var m = {};
    orders.forEach(function (o) {
      if (o.requester === u && o.provider) m[o.provider] = (m[o.provider] || 0) + 1;
      else if (o.provider === u) m[o.requester] = (m[o.requester] || 0) + 1;
    });
    var k = Object.keys(m).sort(function (a, b) { return m[b] - m[a] || (a < b ? -1 : 1); })[0];
    return [k, m[k] || 0];
  }

  /* ---------- /credit/board 同学信用一览 ---------- */
  function board(ctx, d) {
    var me = viewer(ctx);
    var list = W.CLASSMATES.map(function (c) { return d.all[c.id]; }).sort(function (a, b) { return b.score - a.score || (a.userId < b.userId ? -1 : 1); });
    var lvCount = {}; list.forEach(function (r) { lvCount[r.level] = (lvCount[r.level] || 0) + 1; });
    var html = '' +
      '<div class="note note--blue">' + ctx.icon('lock') + '仅在豚豚互助内可见 · 不对外提供 · 不可导出</div>' +
      '<div class="cr-lvsum">' + ['靠谱', '良好', '需改进', '新手'].map(function (n) {
        var tone = n === '靠谱' ? 'green' : n === '良好' ? 'soft' : n === '需改进' ? 'amber' : 'violet';
        return '<div class="cr-lvsum__i"><span class="badge badge--' + tone + '">' + n + '</span><b>' + (lvCount[n] || 0) + '</b></div>';
      }).join('') + '</div>' +
      '<div class="card cr-board">' + list.map(function (r, i) {
        var flag = r.findings.length ? '<span class="badge badge--red cr-tiny">待复核</span>' : r.involved.length ? '<span class="badge badge--gray cr-tiny">配合刷分</span>' : '';
        return '<button class="cr-brow' + (r.userId === me ? ' cr-brow--me' : '') + '" data-act="credit:peek" data-id="' + r.userId + '">' +
          '<span class="cr-rank">' + (i + 1) + '</span>' + ctx.av(r.userId, 38) +
          '<span class="cr-brow__m"><b>' + ctx.esc(r.name) + (r.userId === me ? '<em>我</em>' : '') + flag + '</b><span>完成率 ' + pct(r.completionRate) + ' · ' + avg(r.avgRating) + '★ · 计入 ' + r.counts.counted + ' 单</span></span>' +
          '<span class="cr-brow__s"><b>' + r.score + '</b>' + lv(r) + '</span>' +
        '</button>';
      }).join('') + '</div>' +
      '<div class="foot-note">点任意同学可查看分数明细 · ' + ctx.esc(W.DISCLAIMER) + '</div>';
    return { title: '同学信用一览', back: '/credit', tab: null, tag: true, html: html };
  }

  /* ---------- 注册 ---------- */
  TT.page({
    id: 'credit',
    match: /^\/credit(?:\/([\w-]+))?$/,
    render: function (ctx, m) {
      var d = data(ctx), sub = m[1] || '';
      if (sub === 'rules') return rules(ctx, d);
      if (sub === 'records') return records(ctx, d);
      if (sub === 'fraud') return fraud(ctx, d);
      if (sub === 'board') return board(ctx, d);
      return home(ctx, d);
    },
    actions: {
      'credit:filter': function (ctx, el) { var st = recState(ctx); st.f = el.getAttribute('data-f'); st.fid = ''; st.n = PAGE; ctx.rerender(); },
      'credit:more': function (ctx) { var st = recState(ctx); st.n += PAGE; ctx.rerender(); },
      'credit:clearfid': function (ctx) { var st = recState(ctx); st.fid = ''; ctx.rerender(); },
      'credit:seeflag': function (ctx, el) { var st = recState(ctx); st.f = 'flag'; st.fid = el.getAttribute('data-fid') || ''; st.q = ''; st.n = PAGE; ctx.go('/credit/records'); },
      'credit:review': function (ctx, el) {
        var d = data(ctx), fid = el.getAttribute('data-fid');
        var f = d.findings.filter(function (x) { return x.id === fid; })[0];
        if (!f) return;
        var key = fraudKey(f);
        if (!aiOn()) { AI.fraud[key] = ruleReview(f); ctx.rerender(); return; }
        AI.fraud[key] = { st: 'loading' }; ctx.rerender();
        TT.hub.aiCall('/api/ai/fraud-review', { id: f.id, pattern: f.pattern, live: liveOrders(ctx) }).then(function (res) {
          AI.fraud[key] = res && res.id === f.id && res.summary ? { st: 'ok', src: srcOf(res), suggestion: res.suggestion, summary: res.summary, why: res.why || [] } : ruleReview(f);
          if (onRoute()) ctx.rerender();
        });
      },
      'credit:tryside': function (ctx, el) { var st = tryState(ctx); st.side = el.getAttribute('data-side') === 'forRequester' ? 'forRequester' : 'forProvider'; st.res = null; ctx.rerender(); },
      'credit:trytags': function (ctx) {
        var st = tryState(ctx), ta = document.getElementById('crTry');
        var text = String(ta ? ta.value : st.text || '').replace(/\s+/g, ' ').trim().slice(0, 100);
        st.text = text;
        if (!text) { ctx.toast('先写一句评语', 'info'); return; }
        var side = st.side;
        if (!aiOn()) { st.res = ruleTags(text, side); ctx.rerender(); return; }
        st.busy = true; st.res = null; ctx.rerender();
        TT.hub.aiCall('/api/ai/rating-tags', { comment: text, side: side }).then(function (res) {
          st.busy = false;
          if (res && Array.isArray(res.tags)) {
            var allowed = allowedTags(side), rf = ruleTags(text, side).flags;
            st.res = { tags: res.tags.filter(function (t) { return allowed.indexOf(t) >= 0; }), flags: { abusive: !!(res.flags && res.flags.abusive) || rf.abusive, privacy: !!(res.flags && res.flags.privacy) || rf.privacy }, note: res.note || '', src: srcOf(res) };
          } else st.res = ruleTags(text, side);
          if (onRoute()) ctx.rerender();
        });
      },
      'credit:peek': function (ctx, el) {
        var d = data(ctx), id = el.getAttribute('data-id'), r = d.all[id];
        if (!r) return;
        var bf = before(d)[id];
        ctx.sheet({
          title: r.name + ' · ' + r.score + ' 分',
          html: '<div class="cr-peek">' + ctx.av(id, 44) + '<div><b>' + ctx.esc(r.name) + '</b> ' + lv(r) + '<div class="cr-sub">完成率 ' + pct(r.completionRate) + ' · 均星 ' + avg(r.avgRating) + ' · 收到评价 ' + r.counts.ratings + ' 条</div></div></div>' +
            breakdownHtml(ctx, r) +
            (r.excluded.length ? '<div class="note note--amber cr-mt">' + ctx.icon('alert') + '<span>' + r.excluded.length + ' 条评价因刷分嫌疑未计入（识别前 ' + bf.score + ' 分）</span></div>' : '') +
            '<p class="cr-p">' + ctx.esc(C.explain(r)) + '</p>' +
            '<div class="hint cr-mt">' + ctx.icon('lock') + '仅在互助场景内可见，不对外提供</div>',
          actions: [{ label: '看计算规则', value: 'rules', tone: 'outline' }, { label: '知道了', value: 'ok' }]
        }).then(function (v) { if (v === 'rules') ctx.go('/credit/rules'); });
      }
    },
    onChange: function (ctx, el) {
      if (el.id === 'crTry') { tryState(ctx).text = el.value; return; }
      if (el.id !== 'crQ') return;
      var st = recState(ctx); st.q = el.value; st.n = PAGE;
      var d = data(ctx), L = listHtml(ctx, d, st);
      var list = document.getElementById('crList'), cnt = document.getElementById('crCount');
      if (list) list.innerHTML = L.html;
      if (cnt) cnt.innerHTML = L.count;
    }
  });
})();
