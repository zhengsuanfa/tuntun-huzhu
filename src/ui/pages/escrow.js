/* 豚豚互助 · #13 互助单担保结算（沙盒）页面
   路由：/escrow 担保结算台 · /escrow/new 新建互助单 · /escrow/o/:id 订单详情 · /escrow/ledger 总账本 · /escrow/limits 限额设置
   所有动账都经 Store.transact → Escrow.apply；服务模式下记在互助平台同一本真实账本上（余额就是同学的真实虚拟积分）。
   身份 = 本页的账号（手机主人；?as=reviewer 时是人工复核员，须平台管理员登录），没有「模拟身份」。虚拟积分沙盒 · 无真实资金。
   真实模型（SAIG，经本机 /api/ai/*）只做三件「说人话」的事：一句话填单、担保助手问答、争议复核参谋；
   模型不能下单、放款、退款或移动任何积分，失败时回落规则模板（界面标「规则模板」）。 */
(function (root) {
  'use strict';

  /* ================= AI 辅助纯函数（浏览器与 Node 测试共用，不读写存储、不动账） ================= */
  function makeAI(E, Priv, W) {
    var fmt = E.fmt;
    var DISCLAIMER_RULE = '规则模板只整理订单记录，不对证据作判断；最终裁决须由人工复核员作出，任何建议都不会移动积分。';
    // 名字：平台身份（复核员 / 系统）或同学（名单里的真实账号）
    function rName(r) { if (E.ROLES[r]) return E.ROLES[r].name; var c = W && W.get ? W.get(r) : null; return c ? c.name : String(r || '—'); }
    // 带这一单里的身份：小禾 · 委托人 / 阿川 · 跑腿人
    function rFull(r, o) {
      if (r === 'reviewer') return '人工复核员';
      if (E.ROLES[r]) return E.ROLES[r].name;
      var p = o ? E.partyOf(o, r) : null;
      return rName(r) + (p ? ' · ' + (p === 'client' ? '委托人' : '跑腿人') : '');
    }
    function chars(s) { return Array.from(String(s == null ? '' : s)); }
    function cap(s, n) { var a = chars(s); return a.length > n ? a.slice(0, n).join('') : a.join(''); }
    function oneLine(s) { return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim(); }

    /* 模型文字出站前的清洗（与服务端 kit.safeText 同口径）：货币写法改成积分 → 全体同学隐私打码 → 截断 */
    function scrub(text, max) {
      var t = String(text == null ? '' : text).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
      t = t.replace(/[\u00A5\uFFE5]\s*(\d+(?:\.\d+)?)/g, '$1 积分').replace(/(\d+(?:\.\d+)?)\s*(?:块钱|元钱|元|块)/g, '$1 积分');
      if (Priv && W && W.CLASSMATES) W.CLASSMATES.forEach(function (c) { t = Priv.scrubFor(c.id, t); });
      return max ? cap(t, max) : t;
    }
    // 模型若声称「已为你放款/退款……」，界面追加更正提示（它不能也没有移动积分）
    function claimsMove(text) {
      return /(已经?|这就|马上|现在就?)\s*(为你|帮你|替你|给你)\s*(放款|退款|退回|冻结|下单|裁决|转账|转出|转给)/.test(String(text || ''));
    }

    function eventView(s, e) {
      var d = e.detail || {}, o = e.orderId ? s.orders[e.orderId] : null;
      switch (e.type) {
        case 'order_created': return { t: rName(e.actor) + '创建订单', sub: '接单时限 ' + d.timeoutSec + ' 秒 · 截止 ' + E.clock(d.deadline) };
        case 'funds_frozen': return { t: '积分已冻结', sub: fmt(d.amount) + ' 积分 · ' + rName(e.actor) + '可用 → 本单冻结', fund: true };
        case 'accepted': return { t: rName(e.actor) + '接单', sub: '距截止还剩 ' + d.secondsLeft + ' 秒，接单倒计时失效' };
        case 'delivered': return { t: rName(e.actor) + '标记送达', sub: '等待' + rName(o && o.client) + '确认收到' };
        case 'confirmed_release': return { t: rName(e.actor) + '确认收到 · 已放款', sub: fmt(d.amount) + ' 积分 → ' + rName(o && o.runner), fund: true };
        case 'dispute_opened': return { t: rName(e.actor) + '发起争议', sub: d.reason };
        case 'resolved': return { t: '人工裁决：' + (d.decision === 'refund' ? '退回委托人' : '放款给跑腿人'), sub: fmt(d.amount) + ' 积分 · ' + d.reason, fund: true };
        case 'expired_refund': return { t: '接单超时 · 自动退回', sub: '截止 ' + E.clock(d.deadline) + ' · 实际处理 ' + E.clock(d.processedAt) + (d.lateMs > 2000 ? '（补处理）' : ''), fund: true };
        case 'limits_updated': return { t: (d.scope === 'default' ? '平台默认限额已修改' : rName(e.actor) + '修改了自己的限额'), sub: '单笔 ' + fmt(d.before.perOrder) + ' → ' + fmt(d.after.perOrder) + '，每日 ' + fmt(d.before.daily) + ' → ' + fmt(d.after.daily) };
        default: return { t: e.type, sub: '' };
      }
    }

    function stepText(o, role, now) {
      var st = E.nextStep(o, role, now, rName);
      if (!st) return '';
      if (st.kind === 'act') return '当前账号（' + rFull(role, o) + '）可以点「' + st.label + '」';
      if (st.kind === 'wait') return st.text;
      return '已结束，不会再结算';
    }
    function focusOrder(s, orderId) {
      if (orderId && s.orders[orderId]) return s.orders[orderId];
      var open = E.listOrders(s, 'open');
      return open.length ? open[open.length - 1] : null;
    }

    /* 担保助手的 context：只放担保台的业务事实（当前账号与相关同学的虚拟积分余额、限额、订单），不含任何同学的隐私字段 */
    function contextSummary(s, role, orderId, now) {
      var mine = role !== 'reviewer' && s.accounts[role] != null;
      var u = E.dailyUsage(s, now, mine ? role : null), rep = E.reconcile(s);
      var lines = [
        '当前账号：' + rFull(role) + (role === 'reviewer' ? '（平台管理员）' : ''),
        (mine ? '我的可用余额（虚拟积分）：' + fmt(s.accounts[role]) + '；' : '') + '担保台冻结中 ' + fmt(rep.totals.frozen) + '；全校开户总额 ' + fmt(rep.totals.expect) + '，账本' + (rep.ok ? '对平' : '异常'),
        (mine ? '我的限额：单笔 ' + fmt(u.perOrder) + '，每日 ' + fmt(u.limit) + '；今日已占用 ' + fmt(u.used) + '，剩余 ' + fmt(u.remaining) : '平台默认限额：单笔 ' + fmt(s.limits.perOrder) + '，每日 ' + fmt(s.limits.daily)),
        '担保台互助单共 ' + s.orderIds.length + ' 单'
      ];
      var o = orderId && s.orders[orderId];
      if (o) {
        lines.push('正在查看：' + o.no + '「' + o.title + '」' + fmt(o.amount) + ' 积分，委托人' + rName(o.client) + (o.runner ? '，跑腿人' + rName(o.runner) : '，还没人接单') + '，状态「' + E.STATUS[o.status].label + '」' + (o.status === 'pending' ? '，接单剩余 ' + E.secondsLeft(o, now) + ' 秒' : ''));
        lines.push('下一步：' + stepText(o, role, now));
        if (o.dispute) lines.push('争议：' + rName(o.dispute.by) + '发起，原因「' + cap(oneLine(o.dispute.reason), 120) + '」');
        if (o.resolution) lines.push('结算：' + (o.status === 'released' ? '已放款给' + rName(o.runner) : '已退回' + rName(o.client)) + (o.resolution.by === 'system' ? '（接单超时，系统自动退回）' : o.resolution.by === 'reviewer' ? '（人工裁决）' : '（' + rName(o.client) + '确认收到）'));
      }
      E.listOrders(s, 'all').slice(-8).forEach(function (x) {
        lines.push('- ' + x.no + '「' + cap(oneLine(x.title), 30) + '」' + fmt(x.amount) + ' 积分 · ' + rName(x.client) + (x.runner ? ' → ' + rName(x.runner) : '') + ' · ' + E.STATUS[x.status].label + (E.STATUS[x.status].open ? ' · ' + stepText(x, role, now) : ''));
      });
      return cap(lines.join('\n'), 3800);
    }

    /* 争议复核参谋的请求体（服务端 buildReviewFacts 读取 order / events / dispute；时间给毫秒，由服务端按北京时间格式化） */
    function reviewPayload(s, orderId) {
      var o = s.orders[orderId];
      if (!o || !o.dispute) return null;
      return {
        order: { no: o.no, title: o.title, amount: fmt(o.amount), status: E.STATUS[o.status].label, client: rName(o.client) + '（委托人）', runner: o.runner ? rName(o.runner) + '（跑腿人）' : '（无人接单）', createdAt: o.createdAt, acceptedAt: o.acceptedAt || null, deliveredAt: o.deliveredAt || null },
        events: E.orderTimeline(s, orderId).map(function (e) { var v = eventView(s, e); return { time: e.at, actor: rName(e.actor), text: v.t + (v.sub ? '：' + v.sub : '') }; }),
        dispute: { by: rFull(o.dispute.by, o), reason: o.dispute.reason, at: o.dispute.at }
      };
    }
    /* 规则模板版复核材料：只罗列订单记录里的事实，不作倾向判断 */
    function localBrief(s, orderId, hasImage) {
      var o = s.orders[orderId];
      if (!o || !o.dispute) return null;
      var d = o.dispute;
      var facts = ['订单 ' + o.no + '「' + cap(o.title, 30) + '」冻结 ' + fmt(o.amount) + ' 积分，争议期间继续冻结',
        o.acceptedAt ? rName(o.runner) + ' ' + E.clock(o.acceptedAt) + ' 接单' : '还没有人接单',
        o.deliveredAt ? rName(o.runner) + ' ' + E.clock(o.deliveredAt) + ' 标记送达' : '跑腿人未标记送达',
        rName(d.by) + ' ' + E.clock(d.at) + ' 发起争议（争议前状态：' + (E.STATUS[d.fromStatus] ? E.STATUS[d.fromStatus].label : '—') + '）'];
      var missing = [];
      if (!hasImage) missing.push('交接凭证照片（如取餐点、聊天截图）');
      missing.push(o.deliveredAt ? '送达时间与地点的旁证' : '未送达的原因说明');
      missing.push('双方对交接过程的说明');
      return {
        summary: rName(d.by) + '对「' + cap(o.title, 30) + '」提出争议：' + cap(oneLine(d.reason), 60),
        facts: facts, imageFindings: null, suggestion: 'unclear', confidence: 'low',
        rationale: '规则模板只按订单记录整理事实，不判断证据真伪；请结合双方说明与凭证，由你明确选择积分去向。',
        missing: missing
      };
    }
    function cleanBrief(b) {
      b = b || {};
      var list = function (v, n) { return (Array.isArray(v) ? v : []).map(function (x) { return scrub(oneLine(x), 120); }).filter(Boolean).slice(0, n); };
      return {
        summary: scrub(oneLine(b.summary), 200), facts: list(b.facts, 8),
        imageFindings: b.imageFindings ? scrub(oneLine(b.imageFindings), 300) : null,
        suggestion: ['refund', 'release', 'unclear'].indexOf(b.suggestion) >= 0 ? b.suggestion : 'unclear',
        confidence: ['low', 'medium', 'high'].indexOf(b.confidence) >= 0 ? b.confidence : 'low',
        rationale: scrub(oneLine(b.rationale), 400), missing: list(b.missing, 6)
      };
    }

    /* 一句话填单 · 规则模板版（模型不可用时）：识别报酬、接单时限、任务名称，口径与 /api/ai/order-draft 的归一化一致 */
    var CN_MIN = { 一: 1, 两: 2, 二: 2, 三: 3 };
    function localDraft(text) {
      var t = oneLine(text), notes = [], m;
      var sec = null;
      if (/半分钟/.test(t)) sec = 30;
      else if ((m = /(\d+)\s*秒/.exec(t))) sec = Number(m[1]);
      else if ((m = /(\d+|一|两|二|三)\s*分钟/.exec(t))) sec = 60 * (CN_MIN[m[1]] || Number(m[1]));
      var TIME_RE = /半分钟|\d+\s*秒钟?|(?:\d+|一|两|二|三)\s*分钟/g;
      var AMT_RE = /(?:跑腿费|报酬|酬劳|辛苦费|费用)?\s*[:：]?\s*[\u00A5\uFFE5]?\s*(\d+(?:\.\d+)?)\s*(?:积分|块钱|元|块)?/g;
      var rest = t.replace(TIME_RE, ' ');
      m = /(?:跑腿费|报酬|酬劳|辛苦费|费用)\s*[:：]?\s*[\u00A5\uFFE5]?\s*(\d+(?:\.\d+)?)/.exec(rest) || /[\u00A5\uFFE5]\s*(\d+(?:\.\d+)?)/.exec(rest) || /(\d+(?:\.\d+)?)\s*(?:积分|块钱|元|块)/.exec(rest) || /(\d+(?:\.\d+)?)/.exec(rest);
      var amount = '';
      if (!m) notes.push('未识别到报酬，请手动填写');
      else {
        var parts = m[1].split('.'), frac = (parts[1] || '') + '000';
        var cents = Number(parts[0]) * 100 + Number(frac.slice(0, 2)) + (Number(frac[2]) >= 5 ? 1 : 0);
        if (!(cents > 0) || parts[0].length > 7) notes.push('报酬金额无法识别，请手动填写');
        else if (cents > E.HARD_PER_ORDER) { amount = fmt(E.HARD_PER_ORDER); notes.push('金额超过单笔上限，已改为 ' + amount); }
        else { amount = fmt(cents); if ((parts[1] || '').length > 2) notes.push('金额最多两位小数，已四舍五入为 ' + amount); }
      }
      if (/\d\s*(元|块)|人民币|[\u00A5\uFFE5]/i.test(t)) notes.push('本沙盒只有虚拟积分，已将“元/块”按 1:1 理解为积分，不涉及真实资金');
      var timeoutSec = 15;
      if (sec == null) notes.push('未提及时限，默认 15 秒');
      else if (!(sec > 0)) notes.push('时限无法识别，默认 15 秒');
      else {
        timeoutSec = E.TIMEOUTS.reduce(function (best, x) { var a = Math.abs(x - sec), b = Math.abs(best - sec); return a < b || (a === b && x > best) ? x : best; });
        if (timeoutSec !== sec) notes.push('接单时限只能是 15/30/60 秒，已将 ' + sec + ' 秒就近调整为 ' + timeoutSec + ' 秒');
      }
      var title = t.replace(TIME_RE, ' ').replace(AMT_RE, ' ').replace(/(?:以?内|之内)?\s*(?:要|需要|找)?(?:人|有人)?接单?/g, ' ')
        .split(/[，,。；;！!？?\n]/).map(function (x) { return x.replace(/^(?:请|麻烦|拜托)\s*/, '').replace(/\s+/g, '').trim(); }).filter(function (x) { return x.length >= 2; })[0] || '';
      if (!title) { title = t; notes.push('未能提炼任务名称，已暂用原句，请检查'); }
      if (chars(title).length > E.MAX_TITLE) { title = cap(title, E.MAX_TITLE); notes.push('任务名称超过 ' + E.MAX_TITLE + ' 字，已截断'); }
      return { draft: { title: title, amount: amount, timeoutSec: timeoutSec }, notes: notes };
    }
    /* 模型草稿进表单前再按业务核心校验一遍：任务名清洗截断、金额必须是合法积分写法、时限只能 15/30/60 */
    function draftFromResult(d) {
      d = d || {};
      var title = cap(scrub(oneLine(d.title)), E.MAX_TITLE);
      var amount = d.amount == null ? '' : String(d.amount);
      if (amount && !E.parseAmount(amount).ok) amount = '';
      var to = Number(d.timeoutSec);
      return { title: title, amount: amount, timeoutSec: E.TIMEOUTS.indexOf(to) >= 0 ? to : 15 };
    }

    /* 规则模板版问答（模型不可用时）：按关键词用实时数据回答，只解释不操作 */
    function localAnswer(q, s, role, orderId, now) {
      q = String(q || '');
      var mine = role !== 'reviewer' && s.accounts[role] != null;
      var o = focusOrder(s, orderId), u = E.dailyUsage(s, now, mine ? role : null), rec = E.reconcile(s);
      var here = o ? o.no + '「' + cap(o.title, 20) + '」现在是「' + E.STATUS[o.status].label + '」：' + stepText(o, role, now) + '。' : '目前没有进行中的互助单，可以点「新建互助单」开始。';
      if (/(帮我|替我|给我|直接|你来|你帮|你替).{0,6}(放款|退款|退回|冻结|下单|裁决|转|付)/.test(q)) {
        return '这个我做不到：担保助手不能冻结、放款、退款，也不能以任何方式移动积分，只能解释规则和状态。' + here + '需要操作时，请你在页面底部亲自点按钮。';
      }
      if (/下一步|该谁|怎么办|做什么|怎么操作|进度|现在/.test(q)) return here;
      if (/区别|冻结|放款|退回|退款/.test(q)) return '冻结：委托人下单时，跑腿费从自己的可用余额转入本单冻结；放款：委托人确认收到后，冻结转给接单的跑腿人；退回：接单时限内没人接单，系统自动把冻结原路退回委托人。有争议时继续冻结，由人工复核员裁决退回或放款。';
      if (/额度|限额|上限|每日|单笔/.test(q)) return (mine ? '你的' : '平台默认') + '单笔上限 ' + fmt(u.perOrder) + ' 积分（硬上限 50.00，只能下调）；每日上限 ' + fmt(u.limit) + ' 积分，按北京时间自然日统计。' + (mine ? '今日已占用 ' + fmt(u.used) + '，剩余 ' + fmt(u.remaining) + '；' : '') + '已放款和仍冻结的单占用额度，已退款的单释放额度。';
      if (/争议|复核|裁决|纠纷|投诉/.test(q)) return '配送中或待确认时，这单的委托人或跑腿人都可以发起争议并写明原因；之后积分继续冻结，普通确认与超时退回停用，由人工复核员（平台管理员）写理由并明确选择退回委托人或放款给跑腿人。裁决后不可撤销。';
      if (/超时|倒计时|时限|多久|多长/.test(q)) return '下单时选择接单时限 15 / 30 / 60 秒；时限内没人接单，系统自动把冻结原路退回委托人。接单后倒计时失效，不再自动退款。';
      if (/余额|多少|账|对平|总额/.test(q)) return (mine ? '你（' + rName(role) + '）现在可用 ' + fmt(s.accounts[role]) + ' 积分，这是你在互助平台上的真实余额；' : '') + '担保台冻结中 ' + fmt(rec.totals.frozen) + ' 积分。全校可用 + 担保台冻结 + 互助单担保 = 开户总额 ' + fmt(rec.totals.expect) + '，账本' + (rec.ok ? '对平' : '异常') + '。';
      return '我可以解释担保规则、当前余额与额度、某一单的进度和下一步该谁操作。' + here;
    }

    /* SSE 解析：服务端帧为 data: {"delta"} / {"done":true,model} / {"error":{code,message}}，以空行分隔，忽略注释行与 [DONE] */
    function sseReader(onFrame) {
      var buf = '';
      return function feed(chunk, flush) {
        buf += chunk || '';
        var parts = buf.split(/\r?\n\r?\n/);
        buf = flush ? '' : parts.pop();
        parts.forEach(function (p) {
          var data = p.split(/\r?\n/).filter(function (l) { return l.indexOf('data:') === 0; }).map(function (l) { return l.slice(5).replace(/^ /, ''); }).join('\n');
          if (!data || data === '[DONE]') return;
          try { onFrame(JSON.parse(data)); } catch (e) { /* 不完整或非 JSON 的帧直接忽略 */ }
        });
      };
    }

    return {
      rName: rName, rFull: rFull, eventView: eventView, scrub: scrub, claimsMove: claimsMove, contextSummary: contextSummary,
      reviewPayload: reviewPayload, localBrief: localBrief, cleanBrief: cleanBrief, localDraft: localDraft, draftFromResult: draftFromResult,
      localAnswer: localAnswer, sseReader: sseReader, DISCLAIMER_RULE: DISCLAIMER_RULE
    };
  }

  // Node（测试）只取纯函数；浏览器继续注册页面
  if (typeof module === 'object' && module.exports) {
    module.exports = makeAI(require('../../core/escrow.js'), require('../../core/privacy.js'), require('../../core/world.js'));
    return;
  }

  var TT = root.TT, E = root.Escrow, S = root.Store;
  if (!TT || !TT.page || !E || !S) return;
  var AI = makeAI(E, root.TTPrivacy, root.TTWorld);

  var fmt = E.fmt;
  // 本页的账号：手机主人（同学 id），或人工复核员（?as=reviewer，须平台管理员登录）
  function me() { return TT.deskMe ? TT.deskMe() : TT.me(); }
  function isRv() { return me() === 'reviewer'; }
  var DEFAULT_DRAFT = { title: '帮我带份午饭', amount: '12.00', timeoutSec: 15 };
  var SCENARIOS = [
    { key: 'A', title: '帮我带份午饭', amount: '12.00', timeoutSec: 15 },
    { key: 'B', title: '帮我取个快递', amount: '8.00', timeoutSec: 15 },
    { key: 'C', title: '帮我带份晚饭', amount: '15.00', timeoutSec: 30 }
  ];
  var DISPUTE_FILLS = ['约定时间已过，尚未收到晚饭。', '送到时饭已经洒了一半。'];
  var REVIEW_FILLS = ['双方确认本次任务未完成。', '跑腿人提供了送达记录。'];
  var DIAGRAM = 'docs/13-escrow/' + encodeURIComponent('状态流转图') + '.svg';

  function uid() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function copy(o) { return JSON.parse(JSON.stringify(o)); }

  /* ---------- 页面内存状态（不涉及账目；账目只在快照里） ---------- */
  var ui = {
    filter: 'all',
    draft: copy(DEFAULT_DRAFT), formErr: {}, createReq: uid(),
    review: {}, lim: null, busy: {}, ticking: false, lastCheckAt: null,
    aiFill: { text: '', notes: [], source: null, err: '', pending: false },   // 一句话填单（只填表）
    brief: {}                                                                  // 争议复核参谋：按订单 id
  };
  var chat = { msgs: [], busy: false, ctl: null, view: null };                 // 担保助手多轮对话（内存，重置清空）
  var ACTIONS = {};   // 五个页面共用同一组动作，文件末尾填充
  var loaded = false;
  function ensureLoaded(ctx) {
    if (loaded) return;
    loaded = true;
    S.load();
    var saved = ctx.load('escrow/ui', {}) || {};
    if (['all', 'open', 'closed'].indexOf(saved.filter) >= 0) ui.filter = saved.filter;
  }
  function persistUi() { TT.ctx.save('escrow/ui', { filter: ui.filter }); }

  function onRoute() { return /^#\/escrow(\/|$)/.test(location.hash); }

  /* ---------- 名称与小部件 ---------- */
  var rName = AI.rName, rFull = AI.rFull, eventView = AI.eventView;
  function mmss(sec) { return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0'); }
  var ST_TONE = { pending: 'soft', delivering: 'blue', confirming: 'blue', disputed: 'amber', released: 'green', refunded: 'violet' };
  var ST_ICON = { pending: 'clock', delivering: 'truck', confirming: 'cube', disputed: 'alert', released: 'checkCircle', refunded: 'esBack' };
  // 本模块自绘的两个图标：退回 / 重来都用无货币符号的环形箭头（红线：界面不出现货币符号）
  var LOCAL_IC = {
    esBack: '<path d="M4.5 12a7.5 7.5 0 1 0 2.3-5.4"/><path d="M4 4v4.5h4.5"/><circle cx="12" cy="12" r="2.6"/>',
    esRedo: '<path d="M4.5 12a7.5 7.5 0 1 0 2.3-5.4"/><path d="M4 4v4.5h4.5"/>'
  };
  function ic(ctx, n, cls) {
    return LOCAL_IC[n] ? '<svg class="ic' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true">' + LOCAL_IC[n] + '</svg>' : ctx.icon(n, cls);
  }
  function badge(ctx, st, big) {
    return '<span class="badge es-b badge--' + ST_TONE[st] + (big ? ' es-badge-lg' : '') + '">' + ic(ctx, ST_ICON[st]) + E.STATUS[st].label + '</span>';
  }
  function P(ctx, cents, size) { return ctx.pts(fmt(cents), size || 18); }
  function acctName(a, s) {
    if (a.indexOf('order:') === 0) { var o = s.orders[a.slice(6)]; return (o ? o.no : '订单') + ' · 冻结'; }
    return rName(a) + ' · 可用';
  }
  function roleAva(ctx, r, size) {
    if (r === 'reviewer') return '<span class="ava es-ava-rv" style="width:' + size + 'px;height:' + size + 'px">' + ctx.icon('shield') + '</span>';
    return ctx.av(r, size);
  }

  /* ---------- 动账：一次 transact = 一次写入边界 ---------- */
  function markBusy() {
    document.querySelectorAll('#app [data-busy]').forEach(function (b) {
      var on = !!ui.busy[b.getAttribute('data-busy')];
      b.disabled = on;
      b.setAttribute('aria-busy', on ? 'true' : 'false');
    });
  }
  function act(ctx, cmd, key, okMsg) {
    var s = S.snapshot;
    if (!s) { ctx.toast('沙盒数据异常，已停止动账', 'error'); return Promise.resolve(null); }
    if (ui.busy[key]) return Promise.resolve(null);
    ui.busy[key] = true;
    markBusy();
    cmd.round = s.round;
    if (!cmd.requestId) cmd.requestId = uid();
    return S.transact(cmd).then(function (res) {
      ui.busy[key] = false;
      if (res.ok) { if (okMsg && !res.duplicate) ctx.toast(typeof okMsg === 'function' ? okMsg(res) : okMsg, 'ok'); }
      else ctx.toast(res.error.message, 'error');
      announceSettled(ctx, res);
      scheduleRefresh();
      return res;
    }, function (e) {
      ui.busy[key] = false;
      ctx.toast('操作失败：' + e.message, 'error');
      scheduleRefresh();
      return null;
    });
  }
  function announceSettled(ctx, res) {
    if (!res || !res.settled || !res.settled.length) return;
    var s = S.snapshot;
    res.settled.forEach(function (id) {
      var o = s && s.orders[id];
      if (o) ctx.toast(o.no + ' 接单超时，' + fmt(o.amount) + ' 积分已原路退回' + (o.client === me() ? '你' : rName(o.client)), 'info');
    });
  }

  /* 重绘：保留输入焦点与光标（只在担保页面上生效） */
  var pending = false;
  function refresh() {
    if (!onRoute()) return;
    var a = document.activeElement, keep = null, app = document.getElementById('app');
    if (a && a.getAttribute && a.getAttribute('data-k') && app && app.contains(a)) keep = { k: a.getAttribute('data-k'), s: a.selectionStart, e: a.selectionEnd };
    TT.ctx.rerender();
    if (keep) {
      var el = document.querySelector('#app [data-k="' + keep.k + '"]');
      if (el) { el.focus({ preventScroll: true }); try { if (keep.s != null) el.setSelectionRange(keep.s, keep.e); } catch (e) { /* radio 无选区 */ } }
    }
  }
  function scheduleRefresh() {
    if (pending) return;
    pending = true;
    setTimeout(function () { pending = false; refresh(); }, 0);
  }
  // 快照变化（本页操作、到期退回、其他标签页写入）→ 只在状态确实变化时重绘
  S.subscribe(function () { scheduleRefresh(); });

  /* ---------- 计时：页面打开期间每 500ms 检查一次到期 ---------- */
  var timer = null;
  function stopTicker() { if (timer) { clearInterval(timer); timer = null; } }
  function ensureTicker() {
    if (timer) return;          // 外壳每次渲染都会调 mount，这里保证只有一个计时器
    timer = setInterval(tick, 500);
    tick();
  }
  function updateCountdowns(now) {
    document.querySelectorAll('#app [data-es-deadline]').forEach(function (el) {
      var dl = Number(el.getAttribute('data-es-deadline'));
      var left = Math.max(0, Math.ceil((dl - now) / 1000));
      if (el.hasAttribute('data-es-total')) {
        el.style.width = Math.max(0, Math.min(100, (dl - now) / Number(el.getAttribute('data-es-total')) * 100)).toFixed(1) + '%';
      } else {
        var t = mmss(left);
        if (el.textContent !== t) el.textContent = t;
      }
      var box = el.closest('.es-cd');
      if (box) box.classList.toggle('es-cd--urgent', left <= 5);
    });
  }
  function tick() {
    if (!onRoute()) { stopTicker(); return; }
    var s = S.snapshot;
    if (!s) return;
    var now = Date.now();
    updateCountdowns(now);
    if (S.server && isRv() && now - (ui.polledAt || 0) > 2000) { ui.polledAt = now; S.refresh(); }
    var due = s.orderIds.some(function (id) { var o = s.orders[id]; return o.status === 'pending' && now >= o.deadline; });
    if (due && !ui.ticking) {
      ui.ticking = true;
      S.transact({ type: 'tick', round: s.round }).then(function (res) {
        ui.ticking = false;
        announceSettled(TT.ctx, res);   // 重绘由 subscribe 在快照变化时触发
      }, function () { ui.ticking = false; });
    }
  }
  window.addEventListener('hashchange', function () { if (!onRoute()) stopTicker(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && timer) tick(); });

  function mountCommon(ctx, pageKey) {
    if (pageKey !== 'limits') ui.lim = null;
    ensureTicker();
    updateCountdowns(Date.now());
    markBusy();
  }

  /* ---------- 公共卡片 ---------- */
  // 当前账号卡：担保台用的就是这部手机 / 这个标签页的账号（真实余额），切换账号会换成另一位同学
  function idCard(ctx, compact) {
    var cls = 'card es-role es-id' + (compact ? ' es-role--compact' : '');
    var who = me(), sw = '<button type="button" class="btn btn--sm btn--outline es-id__sw" data-act="escrow:switch">' + ctx.icon('swap') + '切换账号</button>';
    if (S.server && S.server.needAdmin) return rvLogin(ctx, cls, sw);
    if (S.server && S.server.canAct === false) {
      return '<section class="' + cls + '" aria-label="只读"><div class="note note--amber">' + ctx.icon('lock') + '<span>' + ctx.esc(S.server.denied || '当前账号只能查看') + '</span></div>' + sw + '</section>';
    }
    var s = S.snapshot, bal = s && s.accounts[who];
    var sub = who === 'reviewer' ? '平台管理员 · 只裁决争议，不下单不接单' : (S.server ? '真实账号 · 余额就是互助平台上的虚拟积分' : '单机兜底 · 本浏览器里的开户余额');
    return '<section class="' + cls + '" aria-label="当前账号">' +
      '<div class="es-id__row">' + roleAva(ctx, who, 36) + '<span class="es-id__t"><b>' + ctx.esc(who === 'reviewer' ? '人工复核员' : rName(who)) + '</b><small>' + sub + '</small></span>' +
      (bal != null ? '<span class="es-id__bal"><small>可用</small>' + P(ctx, bal, 17) + '</span>' : '') + '</div>' + sw + '</section>';
  }
  // 复核员要用平台管理员账号真实登录（演示模式也一样）
  function rvLogin(ctx, cls, sw) {
    return '<section class="' + cls + '" aria-label="复核员登录"><div class="es-id__row">' + roleAva(ctx, 'reviewer', 36) +
      '<span class="es-id__t"><b>人工复核员登录</b><small>用平台管理员账号登录后才能裁决争议</small></span></div>' +
      '<form class="es-rvlogin" id="esRvForm" novalidate>' +
      '<input class="input" id="esRvId" data-k="rvId" autocomplete="username" placeholder="管理员账号" value="admin">' +
      '<input class="input" id="esRvPw" data-k="rvPw" type="password" autocomplete="current-password" placeholder="密码">' +
      '<button type="submit" class="btn btn--primary btn--sm" data-busy="rvlogin">' + ctx.icon('shield') + '登录</button></form>' +
      (ui.rvErr ? '<div class="es-err">' + ctx.icon('alert') + ctx.esc(ui.rvErr) + '</div>' : '') + sw + '</section>';
  }

  // 我在担保台上冻结中的积分（我是委托人的进行中订单）
  function myFrozen(s, who) {
    return s.orderIds.reduce(function (n, id) { var o = s.orders[id]; return n + (o.client === who ? o.frozen : 0); }, 0);
  }
  function accountsCard(ctx, s) {
    var rep = E.reconcile(s), t = rep.totals, who = me(), rv = who === 'reviewer';
    var open = E.listOrders(s, 'open'), disputed = open.filter(function (o) { return o.status === 'disputed'; }).length;
    var kpis = rv
      ? '<div class="kpi"><div class="k">进行中</div><div class="v">' + open.length + '<small> 单</small></div></div>' +
        '<div class="kpi"><div class="k">待裁决</div><div class="v">' + disputed + '<small> 单</small></div></div>'
      : '<div class="kpi"><div class="k">我的可用</div><div class="v">' + P(ctx, s.accounts[who] || 0, 19) + '</div></div>' +
        '<div class="kpi"><div class="k">我冻结的</div><div class="v">' + P(ctx, myFrozen(s, who), 19) + '</div></div>';
    return '<section class="card card--pad es-acct" aria-label="账户概览">' +
      '<h3 class="sec-title">' + ctx.icon('wallet') + (rv ? '担保台概览' : '我的账户') + '<small>' + (S.server ? '和互助单同一本真实账本' : '单机兜底账本') + '</small></h3>' +
      '<div class="kpis es-kpis">' + kpis +
      '<div class="kpi es-kpi-frozen"><div class="k">' + ctx.icon('lock', 'mini') + '担保台冻结</div><div class="v">' + P(ctx, t.frozen, 19) + '</div></div></div>' +
      '<button type="button" class="es-recon' + (rep.ok ? '' : ' es-recon--bad') + '" data-act="go" data-to="/escrow/ledger">' +
      ctx.icon(rep.ok ? 'checkCircle' : 'alert') + '<b>' + (rep.ok ? '账本对平' : '对账异常 ' + rep.issues.length + ' 项') + '</b>' +
      '<span>全校 ' + t.accounts + ' 个账户 · 开户总额 ' + fmt(t.expect) + '</span>' + ctx.icon('chevRight', 'es-chev') + '</button></section>';
  }

  function quotaCard(ctx, s, now, withLink) {
    var who = me(), rv = who === 'reviewer';
    var u = E.dailyUsage(s, now, rv ? null : who);
    var pct = u.limit ? Math.min(100, Math.round(u.used / u.limit * 100)) : 0;
    return '<section class="card card--pad es-quota" aria-label="今日额度">' +
      '<h3 class="sec-title">' + ctx.icon('coins') + (rv ? '今日全台下单' : '我的今日额度') + (withLink ? '<button type="button" class="es-link" data-act="go" data-to="/escrow/limits">限额设置' + ctx.icon('chevRight', 'es-chev') + '</button>' : '<small>' + (u.own ? '我自己设的限额' : '平台默认限额') + '</small>') + '</h3>' +
      '<div class="es-quota__used"><span>已占用 <b>' + fmt(u.used) + '</b> / ' + fmt(u.limit) + '</span><span class="muted">北京时间 ' + u.day + '</span></div>' +
      '<div class="bar' + (u.over && !rv ? ' es-bar--over' : '') + '" role="progressbar" aria-label="今日额度占用" aria-valuemin="0" aria-valuemax="' + u.limit + '" aria-valuenow="' + u.used + '"><i style="width:' + pct + '%"></i></div>' +
      (u.over && !rv ? '<div class="note note--red es-mt8">' + ctx.icon('alert') + '已超今日额度（上限已下调），暂停新单，历史订单不受影响</div>' : '') +
      '<div class="es-two">' +
      '<div class="inset"><span>' + ctx.icon('wallet', 'mini') + '今日剩余</span>' + P(ctx, u.remaining, 18) + '</div>' +
      '<div class="inset"><span>' + ctx.icon('layers', 'mini') + '单笔上限</span>' + P(ctx, u.perOrder, 18) + '</div></div></section>';
  }

  /* ================= 真实模型（SAIG）接入：只填表、只解释、只参谋，不动账 ================= */
  function aiOn() { return !!(TT.hub && TT.hub.aiOn && TT.hub.aiOn()); }
  function aiCall(path, body) { return TT.hub && TT.hub.aiCall ? TT.hub.aiCall(path, body) : Promise.resolve(null); }
  function aiWhy() { var st = TT.hub && TT.hub.aiStatus; return (st && !st.ok && st.message) || '模型暂不可用'; }
  function modelTag(ctx) { return aiOn() ? ctx.aiTag('saig:' + ((TT.hub.ai && TT.hub.ai.model) || ''), 'SAIG 模型') : ctx.aiTag('rule'); }
  function currentOrderId() { var m = /^#\/escrow\/o\/([\w-]+)$/.exec(location.hash); return m ? m[1] : null; }
  // 服务端模型配置是异步探测的：只在「可用 / 不可用」变化时重绘一次担保页面
  var aiSeen = aiOn();
  if (TT.hub && TT.hub.on) TT.hub.on(function () { var on = aiOn(); if (on !== aiSeen) { aiSeen = on; scheduleRefresh(); } });

  /* ----- 入口：问问担保助手 ----- */
  function askCard(ctx, sub) {
    return '<button type="button" class="card es-ask" data-act="escrow:ask" aria-haspopup="dialog">' + ctx.ttAv(40) +
      '<span class="es-ask__t"><b>问问担保助手</b><small>' + ctx.esc(sub) + '</small></span>' + modelTag(ctx) + ctx.icon('chevRight', 'es-chev') + '</button>';
  }

  /* ----- 一句话填单（#/escrow/new）：模型只把一句话变成表单字段，下单仍由委托人自己点 ----- */
  function aiFillCard(ctx) {
    var f = ui.aiFill;
    var out = '';
    if (f.pending) out = '<div class="es-ai__wait">' + ctx.aiThinking(aiOn() ? '模型正在理解这句话…' : '正在按规则识别…') + '</div>';
    else if (f.err) out = '<div class="es-ai__err">' + ctx.icon('alert') + ctx.esc(f.err) + '</div>';
    else if (f.source) {
      out = '<div class="es-ai__done">' + ctx.aiTag(f.source) + '<span>已填入下方表单，请核对后点「下单并冻结」</span></div>' +
        (f.notes.length ? '<ul class="es-ai__notes">' + f.notes.map(function (n) { return '<li>' + ctx.icon('info') + '<span>' + ctx.esc(n) + '</span></li>'; }).join('') + '</ul>' : '');
    }
    return '<section class="card card--pad es-ai es-aifill" aria-label="一句话填单">' +
      '<div class="es-ai__head">' + ctx.icon('sparkle') + '<b>一句话填单</b>' + modelTag(ctx) + '<small>只填表 · 不下单 · 不动账</small></div>' +
      '<form class="es-ai__row" id="esAiForm" novalidate autocomplete="off"><input class="input" id="esAiText" data-k="es-ai-text" data-keep="no" maxlength="200" placeholder="如：帮我从食堂带份牛肉面，跑腿费 10，半分钟内接单" aria-label="一句话描述任务" value="' + ctx.esc(f.text) + '">' +
      '<button type="submit" class="btn btn--primary btn--sm" data-busy="ai-fill">' + ctx.icon('sparkle') + '填表</button></form>' + out + '</section>';
  }
  function aiFill(ctx) {
    var f = ui.aiFill, text = String(f.text || '').replace(/\s+/g, ' ').trim();
    if (ui.busy['ai-fill']) return;
    if (!text) {
      f.err = '先用一句话描述任务，例如「帮我取个快递，跑腿费 8，半分钟内接单」'; f.source = null; f.notes = [];
      refresh();
      var inp = document.getElementById('esAiText'); if (inp) inp.focus();
      return;
    }
    var s = S.snapshot, round = s && s.round;
    f.err = ''; f.pending = true; ui.busy['ai-fill'] = true;
    refresh();
    aiCall('/api/ai/order-draft', { text: text }).then(function (r) {
      f.pending = false; ui.busy['ai-fill'] = false;
      if (!S.snapshot || S.snapshot.round !== round) { scheduleRefresh(); return; }   // 期间重置过沙盒：丢弃旧结果
      var out, extra = [];
      if (r && r.draft) {
        out = { draft: AI.draftFromResult(r.draft), notes: (r.notes || []).map(function (n) { return AI.scrub(n, 80); }) };
        f.source = 'saig:' + (r.model || '');
      } else {
        out = AI.localDraft(text);
        f.source = 'rule';
        extra.push(aiOn() ? aiWhy() + '，已改用规则模板识别' : '未接入模型，已用规则模板识别');
      }
      ui.draft = out.draft; ui.formErr = {};
      f.notes = extra.concat(out.notes);
      refresh();
      ctx.toast('已按这句话填好表单（只填表，不下单）', 'info');
    }, function () { f.pending = false; ui.busy['ai-fill'] = false; f.err = '识别失败，请手动填写'; scheduleRefresh(); });
  }

  /* ----- 担保助手（底部弹层，多轮，流式） ----- */
  var GREETING = '你好，我是担保助手。可以问我担保规则、余额与额度、某一单进度和下一步该谁操作。我只能解释，不能冻结、放款、退款或移动任何积分，操作都要你在页面上亲自点。';
  function suggestions() {
    return currentOrderId() ? ['这单下一步该谁操作？', '冻结、放款、退回有什么区别？', '你能直接帮我放款吗？']
      : ['我现在下一步该做什么？', '今日额度是怎么算的？', '你能直接帮我放款吗？'];
  }
  function paintChat() {
    var v = chat.view, ctx = TT.ctx;
    if (!v || !v.log.isConnected) { chat.view = null; return; }
    var bub = function (m) {
      if (m.role === 'user') return '<div class="es-msg es-msg--me"><div class="es-msg__b">' + ctx.esc(m.content) + '</div></div>';
      var body = m.pending && !m.content ? ctx.aiThinking(aiOn() ? '正在想' : '') : ctx.esc(m.content) + (m.pending ? '<i class="es-caret" aria-hidden="true"></i>' : '');
      var meta = m.pending || m.fixed ? '' : '<div class="es-msg__meta">' + ctx.aiTag(m.src || 'rule') + (m.note ? '<span>' + ctx.esc(m.note) + '</span>' : '') + '</div>';
      return '<div class="es-msg">' + ctx.ttAv(30) + '<div class="es-msg__col"><div class="es-msg__b' + (m.error ? ' es-msg__b--err' : '') + '">' + body + '</div>' + meta + '</div></div>';
    };
    v.log.innerHTML = bub({ role: 'assistant', content: GREETING, fixed: true }) + chat.msgs.map(bub).join('');   // 开场白是固定文案，不标模型来源
    v.log.scrollTop = v.log.scrollHeight;
    v.sug.hidden = chat.msgs.length > 0;
    v.send.disabled = chat.busy;
    v.send.setAttribute('aria-busy', chat.busy ? 'true' : 'false');
  }
  function streamChat(body, onDelta, signal) {
    return fetch('/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(body), signal: signal }).then(function (r) {
      var ct = r.headers.get('content-type') || '';
      if (ct.indexOf('text/event-stream') < 0 || !r.body || !r.body.getReader) {
        return r.json().catch(function () { return null; }).then(function (j) {
          if (r.ok && j && j.ok && typeof j.content === 'string') { onDelta(j.content); return { ok: true, model: j.model }; }
          return { ok: false, error: (j && j.error) || { code: 'HTTP_' + r.status, message: '服务返回 ' + r.status } };
        });
      }
      var reader = r.body.getReader(), dec = new TextDecoder(), res = { ok: true, done: false };
      var feed = AI.sseReader(function (f) {
        if (typeof f.delta === 'string') onDelta(f.delta);
        if (f.error) res = { ok: false, error: f.error };
        if (f.done) { res.done = true; res.model = f.model; }
      });
      function pump() {
        return reader.read().then(function (x) {
          if (x.done) { feed(dec.decode(), true); return res; }
          feed(dec.decode(x.value, { stream: true }));
          return pump();
        });
      }
      return pump();
    }).catch(function (e) {
      return { ok: false, error: { code: e && e.name === 'AbortError' ? 'ABORTED' : 'NETWORK', message: e && e.name === 'AbortError' ? '已停止' : '无法连接本机服务' } };
    });
  }
  function chatAsk(q) {
    q = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    var s = S.snapshot;
    if (!q || chat.busy || !s) return;
    var oid = currentOrderId(), role = me();
    chat.msgs.push({ role: 'user', content: q });
    var reply = { role: 'assistant', content: '', src: null, note: '', pending: true };
    chat.msgs.push(reply);
    chat.busy = true;
    if (chat.view) chat.view.input.value = '';
    paintChat();
    var raw = '';
    function onDelta(d) { raw += d; reply.content = AI.scrub(raw, 2000); paintChat(); }
    function finish() {
      reply.pending = false; chat.busy = false; chat.ctl = null;
      if (reply.src && reply.src.indexOf('saig') === 0 && AI.claimsMove(reply.content)) reply.note = '更正：助手不能移动积分，上面说的操作并未发生，请以页面状态为准';
      paintChat();
      if (chat.view) chat.view.input.focus();
    }
    function local(note) {
      reply.content = AI.localAnswer(q, S.snapshot || s, role, oid, Date.now());
      reply.src = 'rule'; reply.note = note || '';
    }
    if (!aiOn()) { setTimeout(function () { local(''); finish(); }, 250); return; }
    var history = chat.msgs.filter(function (m) { return m !== reply && !m.error && m.content; }).slice(-12).map(function (m) { return { role: m.role, content: m.content }; });
    var body = { messages: history, context: AI.contextSummary(s, role, oid, Date.now()) };
    function nonStream() {
      return aiCall('/api/ai/chat', body).then(function (r) {
        if (r && typeof r.content === 'string' && r.content) { onDelta(r.content); return { ok: true, model: r.model }; }
        return { ok: false, error: { message: aiWhy() } };
      });
    }
    var canStream = typeof root.ReadableStream === 'function' && typeof root.TextDecoder === 'function' && typeof root.AbortController === 'function';
    var p;
    if (canStream) {
      chat.ctl = new AbortController();
      p = streamChat(Object.assign({ stream: true }, body), onDelta, chat.ctl.signal).then(function (res) {
        // 流式通道本身不通（代理不支持等）且尚无内容：退回普通请求再试一次
        return !res.ok && !raw && res.error && res.error.code === 'NETWORK' ? nonStream() : res;
      });
    } else p = nonStream();
    p.then(function (res) {
      if (chat.msgs.indexOf(reply) < 0) { chat.busy = false; chat.ctl = null; paintChat(); return; }   // 已清空
      var msg = (res.error && res.error.message) || '模型暂不可用';
      if (res.ok && raw) reply.src = 'saig:' + (res.model || (TT.hub.ai && TT.hub.ai.model) || '');
      else if (raw) { reply.src = 'saig:' + ((TT.hub.ai && TT.hub.ai.model) || ''); reply.note = '回答中断：' + msg; }
      else local(msg + '，以下为规则模板回答');
      finish();
    });
  }
  function openChat(ctx) {
    var sug = suggestions();
    ctx.sheet({
      title: '问问担保助手',
      html: '<div class="es-chat">' +
        '<div class="es-chat__ctx">' + ctx.icon('ledger', 'mini') + '<span>已附当前担保台状态（只读）' + (aiOn() ? ' · 流式回答' : ' · 未接入模型，按规则模板回答') + '</span></div>' +
        '<div class="es-chat__log" id="esChatLog" aria-live="polite"></div>' +
        '<div class="chips es-chat__sug" id="esChatSug">' + sug.map(function (q) { return '<button type="button" class="chip chip--line" data-q="' + ctx.esc(q) + '">' + ctx.esc(q) + '</button>'; }).join('') + '</div>' +
        '<form class="es-chat__form" id="esChatForm" novalidate autocomplete="off"><input class="input" id="esChatInput" maxlength="500" placeholder="问规则、状态或下一步…" aria-label="输入问题">' +
        '<button type="submit" class="btn btn--primary es-chat__send" id="esChatSend" aria-label="发送">' + ctx.icon('send') + '</button></form>' +
        '<div class="es-chat__foot">' + ctx.icon('shield') + '<span>助手只能解释规则和状态，<b>无法冻结、放款、退款或移动任何积分</b>；所有操作都由你在页面上亲自点。</span>' +
        '<button type="button" class="es-link" id="esChatClear">清空</button></div></div>',
      mount: function (wrap) {
        var v = { log: wrap.querySelector('#esChatLog'), sug: wrap.querySelector('#esChatSug'), input: wrap.querySelector('#esChatInput'), send: wrap.querySelector('#esChatSend') };
        chat.view = v;
        wrap.querySelector('#esChatForm').addEventListener('submit', function (e) { e.preventDefault(); chatAsk(v.input.value); });
        v.sug.addEventListener('click', function (e) { var b = e.target.closest('[data-q]'); if (b) chatAsk(b.getAttribute('data-q')); });
        wrap.querySelector('#esChatClear').addEventListener('click', function () {
          if (chat.ctl) chat.ctl.abort();
          chat.msgs = []; chat.busy = false; chat.ctl = null;
          paintChat(); v.input.focus();
        });
        paintChat();
      }
    }).then(function () { chat.view = null; });
  }

  /* ----- 争议复核参谋（复核员视角）：可附凭证图，模型看图整理材料；去向仍由复核员自己选 ----- */
  var SUG = { refund: ['倾向退回委托人', 'violet'], release: ['倾向放款给跑腿人', 'green'], unclear: ['证据不足，建议补充核实', 'amber'] };
  var CONF = { low: '低', medium: '中', high: '高' };
  function briefState(id) { return ui.brief[id] || (ui.brief[id] = { image: null, imgInfo: '', pending: false, err: '', brief: null, source: null, disclaimer: '', notes: [], withImage: false, at: 0 }); }
  function briefCard(ctx, o) {
    var st = briefState(o.id), on = aiOn();
    var html = '<section class="card card--pad es-ai es-brief" aria-label="AI 复核参谋">' +
      '<div class="es-ai__head">' + ctx.icon('sparkle') + '<b>AI 复核参谋</b>' + modelTag(ctx) + '<small>仅供参考 · 由你裁决</small></div>' +
      '<p class="es-ai__lead">整理订单记录与争议理由' + (on ? '，可附一张凭证照片让模型看图' : '') + '，给出参考意见。积分去向仍由你在上方明确选择，参谋不会替你选，也不会移动积分。</p>' +
      '<div class="es-brief__tools">' + (on ? '<label class="btn btn--outline btn--sm es-file">' + ctx.icon('image') + (st.image ? '换一张' : '附凭证图片') +
      '<input type="file" accept="image/png,image/jpeg,image/webp" data-k="es-brief-img" data-keep="no" data-id="' + o.id + '" aria-label="选择凭证图片（PNG / JPEG / WebP，不超过 4MB）"></label>' : '') +
      (on && st.image ? '<span class="es-brief__thumb"><img src="' + ctx.esc(st.image) + '" alt="待分析的凭证图片"><button type="button" class="es-brief__x" data-act="escrow:ai-brief-clear" data-id="' + o.id + '" aria-label="移除凭证图片">' + ctx.icon('x') + '</button></span>' : '') +
      '<button type="button" class="btn btn--primary btn--sm es-brief__go" data-act="escrow:ai-brief" data-id="' + o.id + '" data-busy="ai-brief:' + o.id + '">' + ctx.icon('sparkle') + (st.brief ? '重新生成' : '生成参谋意见') + '</button></div>' +
      (on ? '<div class="es-ai__fine">' + (st.imgInfo ? ctx.esc(st.imgInfo) + ' · ' : '') + 'PNG / JPEG / WebP，不超过 4MB；先在本机压缩到 1280px 以内，只发给本机服务做一次性分析，不写入账本。</div>'
        : '<div class="es-ai__fine">未接入模型：按规则模板整理订单记录，不看图片、不作判断。</div>');
    if (st.pending) html += '<div class="es-ai__wait">' + ctx.aiThinking(st.image && on ? '模型正在看图并整理材料…' : '正在整理争议材料…') + '</div>';
    if (st.err) html += '<div class="es-ai__err">' + ctx.icon('alert') + ctx.esc(st.err) + '</div>';
    if (st.brief && !st.pending) html += briefBody(ctx, o, st);
    return html + '</section>';
  }
  function briefBody(ctx, o, st) {
    var b = st.brief, sg = (SUG[b.suggestion] || SUG.unclear).slice();
    if (b.suggestion === 'refund') sg[0] += ' · ' + rName(o.client); else if (b.suggestion === 'release') sg[0] += ' · ' + rName(o.runner);
    var li = function (arr) { return arr.map(function (x) { return '<li>' + ctx.esc(x) + '</li>'; }).join(''); };
    return '<div class="es-brief__out">' +
      '<div class="es-ai__done">' + ctx.aiTag(st.source) + '<span>' + E.clock(st.at) + ' 生成' + (st.withImage && String(st.source).indexOf('saig') === 0 ? ' · 模型已看 1 张凭证图片' : '') + '</span></div>' +
      (st.notes.length ? '<ul class="es-ai__notes">' + st.notes.map(function (n) { return '<li>' + ctx.icon('info') + '<span>' + ctx.esc(n) + '</span></li>'; }).join('') + '</ul>' : '') +
      '<p class="es-brief__sum">' + ctx.esc(b.summary) + '</p>' +
      (b.facts.length ? '<h4 class="es-h4">材料中可确认的事实</h4><ul class="es-brief__list">' + li(b.facts) + '</ul>' : '') +
      (b.imageFindings ? '<h4 class="es-h4">图片要点</h4><p class="es-brief__p">' + ctx.esc(b.imageFindings) + '</p>' : '') +
      '<h4 class="es-h4">参考意见</h4><div class="es-brief__sug"><span class="badge badge--' + sg[1] + '">' + sg[0] + '</span><span>置信度 ' + (CONF[b.confidence] || '低') + '</span></div>' +
      (b.rationale ? '<p class="es-brief__p">' + ctx.esc(b.rationale) + '</p>' : '') +
      (b.missing.length ? '<h4 class="es-h4">还需人工核实</h4><ul class="es-brief__list es-brief__list--q">' + li(b.missing) + '</ul>' : '') +
      '<div class="note es-brief__disc">' + ctx.icon('shield') + '<span>' + ctx.esc(st.disclaimer) + '</span></div>' +
      '<button type="button" class="btn btn--outline btn--sm es-mt8" data-act="escrow:ai-quote" data-id="' + o.id + '">' + ctx.icon('clipboard') + '引用摘要到处理理由</button></div>';
  }
  // 本地压缩：最长边 ≤ 1280，统一转 JPEG 0.85（透明底铺白）；只用于一次性分析
  function readImage(file) {
    return new Promise(function (resolve, reject) {
      if (!file) return reject(new Error('没有选择图片'));
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error('只支持 PNG / JPEG / WebP 图片'));
      if (file.size > 4 * 1024 * 1024) return reject(new Error('图片超过 4MB，请换一张或先压缩'));
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
        var w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
        var c = document.createElement('canvas'); c.width = w; c.height = h;
        var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        var out = c.toDataURL('image/jpeg', 0.85);
        resolve({ url: out, info: (k < 1 ? '已压缩 ' + img.naturalWidth + '×' + img.naturalHeight + ' → ' : '已附 ') + w + '×' + h + '，约 ' + Math.max(1, Math.round(out.length * 0.75 / 1024)) + ' KB' });
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('图片无法读取，请换一张')); };
      img.src = url;
    });
  }
  function loadBriefImage(el) {
    var id = el.getAttribute('data-id'), file = el.files && el.files[0], st = briefState(id);
    el.value = '';
    if (!file) return;
    readImage(file).then(function (r) { st.image = r.url; st.imgInfo = r.info; st.err = ''; refresh(); },
      function (e) { st.err = e.message; refresh(); });
  }
  function aiBrief(ctx, id) {
    var s = S.snapshot, o = s && s.orders[id], key = 'ai-brief:' + id;
    if (!o || o.status !== 'disputed' || ui.busy[key]) return;
    var st = briefState(id), payload = AI.reviewPayload(s, id), withImage = !!st.image && aiOn(), round = s.round;
    if (!payload) return;
    if (withImage) payload.image = st.image;
    ui.busy[key] = true; st.pending = true; st.err = '';
    refresh();
    aiCall('/api/ai/review-brief', payload).then(function (r) {
      ui.busy[key] = false; st.pending = false;
      if (!S.snapshot || S.snapshot.round !== round) { scheduleRefresh(); return; }
      st.at = Date.now(); st.withImage = withImage;
      if (r && r.brief) {
        st.brief = AI.cleanBrief(r.brief); st.source = 'saig:' + (r.model || ''); st.notes = [];
        st.disclaimer = AI.scrub(r.disclaimer || 'AI 建议仅供人工复核员参考，最终裁决须由人工作出；AI 不会移动任何积分。', 200);
      } else {
        st.brief = AI.localBrief(S.snapshot, id, withImage); st.source = 'rule'; st.disclaimer = AI.DISCLAIMER_RULE;
        st.notes = [(aiOn() ? aiWhy() + '，已用规则模板整理订单记录' : '未接入模型，已用规则模板整理订单记录') + (withImage ? '（规则模板不看图片）' : '')];
      }
      refresh();
    }, function () { ui.busy[key] = false; st.pending = false; st.err = '生成失败，请稍后再试；人工裁决不受影响'; scheduleRefresh(); });
  }

  function fatalPage(ctx) {
    if (S.server && S.server.loading) {
      return { title: '担保结算台', back: isRv() ? null : '/me', tab: null, tag: true, html: '<section class="card card--pad">' + ctx.aiThinking('正在从服务端读取担保台…') + '</section>' };
    }
    return {
      title: '担保结算台', back: isRv() ? null : '/me', tab: null, tag: true,
      html: '<section class="card card--pad" role="alert"><div class="note note--red">' + ctx.icon('alert') + '<span><b>沙盒数据异常，已停止动账</b><br>' + ctx.esc(S.error || '未知原因') + '</span></div>' +
        '<p class="es-p">为避免在损坏数据上继续记账，所有操作已暂停。可以先导出原始数据留档，再重置担保沙盒（只清理本模块数据）。</p>' +
        '<div class="btn-row"><button type="button" class="btn btn--outline btn--md" data-act="escrow:export">' + ctx.icon('download') + '导出原始数据</button>' +
        '<button type="button" class="btn btn--danger btn--md" data-act="escrow:reset">' + ic(ctx, 'esRedo') + '重置担保沙盒</button></div></section>'
    };
  }

  /* ================= /escrow 担保结算台 ================= */
  var LIST_TONE = { pending: 'blue', delivering: 'blue', confirming: 'blue', disputed: 'amber', released: 'green', refunded: 'violet' };
  function orderCard(ctx, o, now) {
    var cd = o.status === 'pending' ? ' · <span class="es-oc__cd">剩余 <b data-es-deadline="' + o.deadline + '">' + mmss(E.secondsLeft(o, now)) + '</b></span>' : '';
    return '<button type="button" class="card es-oc" data-mid="oc-' + o.id + '" data-act="go" data-to="/escrow/o/' + o.id + '" aria-label="' + ctx.esc(o.no + ' ' + o.title + ' ' + E.STATUS[o.status].label) + '">' +
      '<span class="es-oc__ic es-tone--' + LIST_TONE[o.status] + '">' + ic(ctx, ST_ICON[o.status]) + '</span>' +
      '<span class="es-oc__body"><b class="es-oc__t">' + ctx.esc(o.title) + '</b>' +
      '<span class="es-oc__m">' + ctx.esc(rName(o.client) + (o.runner ? ' → ' + rName(o.runner) : '')) + ' · ' + E.clock(o.createdAt) + ' 下单' + cd + '</span>' +
      (mineTag(o) ? '<span class="es-oc__mine">' + mineTag(o) + '</span>' : '') + '</span>' +
      '<span class="es-oc__r">' + P(ctx, o.amount, 17) + badge(ctx, o.status) + '</span></button>';
  }

  // 这一单和我的关系
  function mineTag(o) {
    var who = me();
    if (who === 'reviewer') return o.status === 'disputed' ? '待你裁决' : '';
    if (o.client === who) return '我发的';
    if (o.runner === who) return '我在跑';
    if (o.status === 'pending') return '可接单';
    return '';
  }

  TT.page({
    id: 'escrow',
    match: /^\/escrow$/,
    render: function (ctx) {
      ensureLoaded(ctx);
      var s = S.snapshot;
      if (!s) return fatalPage(ctx);
      var now = Date.now();
      var all = E.listOrders(s, 'all'), open = E.listOrders(s, 'open'), closed = E.listOrders(s, 'closed');
      var list = ui.filter === 'open' ? open : ui.filter === 'closed' ? closed : all;
      var disputed = open.filter(function (o) { return o.status === 'disputed'; });
      var rep = E.reconcile(s);

      var html = '<div class="hero es-hero"><h2 class="hero__title">下单冻结<br>收货放款</h2>' +
        '<div class="hero__sub">超时自动退回 · 争议转人工 · 每笔有账</div><div class="hero__art es-hero__art">' + ctx.img('tt-wave', 0.66) + '</div></div>';
      html += idCard(ctx);
      html += askCard(ctx, '规则、余额额度、下一步该谁点 · 只解释，不动账');
      if (isRv() && disputed.length) {
        html += '<div class="note note--amber es-banner">' + ctx.icon('flag') + '<span><b>' + disputed.length + ' 笔互助单待人工复核</b><br>' +
          disputed.map(function (o) { return ctx.esc(o.no + ' ' + o.title); }).join('、') + '</span>' +
          '<button type="button" class="btn btn--sm btn--primary" data-act="go" data-to="/escrow/o/' + disputed[0].id + '">去复核</button></div>';
      }
      html += accountsCard(ctx, s);
      html += '<section aria-label="互助单列表"><h3 class="sec-title es-list-title">' + ctx.icon('clipboard') + '互助单<small>共 ' + all.length + ' 单 · 最新在前</small></h3>' +
        '<div class="seg es-filter" role="group" aria-label="筛选互助单">' +
        [['all', '全部', all.length], ['open', '进行中', open.length], ['closed', '已结束', closed.length]].map(function (f) {
          var on = ui.filter === f[0];
          return '<button type="button" class="' + (on ? 'on' : '') + '" aria-pressed="' + on + '" data-act="escrow:filter" data-filter="' + f[0] + '">' + f[1] + ' ' + f[2] + '</button>';
        }).join('') + '</div>' +
        '<div class="es-list" data-stagger>' + (list.slice().reverse().map(function (o) { return orderCard(ctx, o, now); }).join('') ||
          '<div class="card empty es-empty">' + ctx.img('tt-peek', 0.8) + (all.length ? '这个筛选下暂无互助单' : '还没有互助单，点下方「新建互助单」开始') + '</div>') + '</div></section>';
      html += quotaCard(ctx, s, now, true);
      html += '<section class="card es-tools" aria-label="更多"><div class="list">' +
        '<button type="button" class="list__item" data-act="go" data-to="/escrow/ledger">' + ctx.icon('ledger') + '<span>总账本与对账</span><span class="val">' + (rep.ok ? '对平 ✓' : '异常') + ctx.icon('chevRight', 'chev') + '</span></button>' +
        '<button type="button" class="list__item" data-act="go" data-to="/escrow/limits">' + ctx.icon('layers') + '<span>限额设置</span><span class="val">单笔 ' + fmt(E.limitsOf(s, isRv() ? null : me()).perOrder) + ' · 每日 ' + fmt(E.limitsOf(s, isRv() ? null : me()).daily) + ctx.icon('chevRight', 'chev') + '</span></button>' +
        '<button type="button" class="list__item" data-act="escrow:diagram">' + ctx.icon('route') + '<span>状态流转图</span><span class="val">查看' + ctx.icon('chevRight', 'chev') + '</span></button>' +
        '<button type="button" class="list__item es-danger" data-act="escrow:reset">' + ic(ctx, 'esRedo') + '<span>重置担保台</span><span class="val">进行中冻结原路退回' + ctx.icon('chevRight', 'chev') + '</span></button>' +
        '</div></section>';
      html += '<div class="foot-note">虚拟积分沙盒 · 无真实资金 · 余额与互助单、同学间借送是同一本账</div>';
      return {
        title: '担保结算台', back: isRv() ? null : '/me', tab: null, tag: true, html: html,
        bar: '<div class="btn-row"><button type="button" class="btn btn--outline btn--lg" data-act="go" data-to="/escrow/ledger">' + ctx.icon('ledger') + '总账本</button>' +
          (isRv() ? '' : '<button type="button" class="btn btn--primary btn--lg" data-act="escrow:new">' + ctx.icon('plus') + '新建互助单</button>') + '</div>'
      };
    },
    actions: ACTIONS,
    onSubmit: function (ctx, form) { if (form.id === 'esRvForm') rvSubmit(ctx); },
    mount: function (ctx) { mountCommon(ctx, 'home'); }
  });

  /* ================= /escrow/new 新建互助单 ================= */
  function checksHtml(ctx, s, now) {
    var d = ui.draft;
    var p = E.parseAmount(d.amount, '跑腿费');
    if (!p.ok) {
      return '<div class="es-checks"><div class="es-chk es-chk--bad">' + ctx.icon('alert') + '<span>' + ctx.esc(p.error) + '</span></div></div>';
    }
    var who = me(), u = E.dailyUsage(s, now, who), bal = s.accounts[who] || 0;
    var lines = [];
    var perOk = p.value <= u.perOrder;
    lines.push([perOk, perOk ? '不超过单笔上限 ' + fmt(u.perOrder) : '超过单笔上限 ' + fmt(u.perOrder) + ' 积分']);
    var dayOk = u.used + p.value <= u.limit;
    lines.push([dayOk, dayOk ? '今日剩余 ' + fmt(u.remaining) + '，下单后剩 ' + fmt(u.remaining - p.value) :
      (u.over ? '今日已超额度（已占用 ' + fmt(u.used) + ' / 上限 ' + fmt(u.limit) + '），暂停新单' : '超过今日剩余额度 ' + fmt(u.remaining) + ' 积分（已占用 ' + fmt(u.used) + ' / ' + fmt(u.limit) + '）')]);
    var balOk = p.value <= bal;
    lines.push([balOk, balOk ? rName(who) + '可用 ' + fmt(bal) + ' 足够' : rName(who) + '可用余额不足（可用 ' + fmt(bal) + ' 积分）']);
    return '<div class="es-checks" aria-live="polite">' + lines.map(function (l) {
      return '<div class="es-chk' + (l[0] ? '' : ' es-chk--bad') + '">' + ctx.icon(l[0] ? 'checkCircle' : 'alert') + '<span>' + ctx.esc(l[1]) + '</span></div>';
    }).join('') + '</div>';
  }
  function summaryHtml(ctx, s) {
    var p = E.parseAmount(ui.draft.amount, '跑腿费');
    var v = p.ok ? p.value : null;
    return '<div class="es-sum__row"><span>跑腿费</span><span>' + (v != null ? fmt(v) : '—') + ' 积分</span></div>' +
      '<div class="es-sum__row"><span>其他费用</span><span>0.00 积分</span></div>' +
      '<div class="es-sum__line"></div>' +
      '<div class="es-sum__total"><b>下单后冻结</b>' + (v != null ? P(ctx, v, 28) : '<span class="es-dash">—</span>') + '</div>' +
      '<div class="hint es-sum__hint">' + ctx.icon('info') + '下单即冻结，确认收到后才放款</div>';
  }
  function walletHtml(ctx, s) {
    var p = E.parseAmount(ui.draft.amount, '跑腿费'), who = me(), bal = s.accounts[who] || 0;
    return '<span class="es-wallet__ic">' + ctx.icon('coins') + '</span><div><b>' + ctx.esc(rName(who)) + '的虚拟积分账户</b><div class="muted es-wallet__sub">' + (S.server ? '真实余额 · 和互助单同一本账 · 无真实资金' : '单机兜底 · 无真实资金') + '</div><div class="muted es-wallet__sub">可用 ' + fmt(bal) +
      (p.ok && p.value <= bal ? ' → 下单后 ' + fmt(bal - p.value) : '') + '</div></div><span class="es-radio" aria-hidden="true"><b></b></span>';
  }
  function payLabel() { return '下单并冻结'; }
  // 只更新预览，不整页重绘（避免打断输入）
  function refreshNewPreview(ctx) {
    var s = S.snapshot;
    if (!s) return;
    var box;
    if ((box = document.getElementById('esChecks'))) box.innerHTML = checksHtml(ctx, s, Date.now());
    if ((box = document.getElementById('esSum'))) box.innerHTML = summaryHtml(ctx, s);
    if ((box = document.getElementById('esWallet'))) box.innerHTML = walletHtml(ctx, s);
    var p = E.parseAmount(ui.draft.amount, '跑腿费');
    if ((box = document.getElementById('esPayAmt'))) box.innerHTML = p.ok ? P(ctx, p.value, 22) : '<span class="es-dash">—</span>';
    if ((box = document.getElementById('esPayBtn'))) box.textContent = payLabel(ctx);
  }

  function doCreate(ctx) {
    var d = ui.draft;
    ui.formErr = {};
    if (!String(d.title || '').trim()) ui.formErr.title = '请填写任务名称';
    var p = E.parseAmount(d.amount, '跑腿费');
    if (!p.ok) ui.formErr.amount = p.error;
    if (ui.formErr.title || ui.formErr.amount) {
      refresh();
      var bad = document.querySelector('#app [aria-invalid="true"]');
      if (bad) bad.focus();
      return;
    }
    act(ctx, { type: 'create', actor: me(), title: d.title, amount: d.amount, timeoutSec: d.timeoutSec, requestId: ui.createReq }, 'create').then(function (res) {
      if (!res) return;
      if (res.ok) {
        var o = S.snapshot.orders[res.result.orderId];
        if (!res.duplicate) ctx.toast('下单成功：' + o.no + ' 已冻结 ' + fmt(o.amount) + ' 积分', 'ok');
        ui.draft = copy(DEFAULT_DRAFT); ui.createReq = uid(); ui.formErr = {};
        ui.aiFill = { text: '', notes: [], source: null, err: '', pending: false };
        ctx.go('/escrow/o/' + o.id);
      } else {
        var f = res.error.extra && res.error.extra.field;
        ui.formErr[f || 'form'] = res.error.message;
        if (res.error.code === 'FORBIDDEN_ROLE') ui.formErr.form = res.error.message;
        refresh();
      }
    });
  }

  TT.page({
    id: 'escrow-new',
    match: /^\/escrow\/new$/,
    render: function (ctx) {
      ensureLoaded(ctx);
      var s = S.snapshot;
      if (!s) return fatalPage(ctx);
      var now = Date.now(), d = ui.draft, er = ui.formErr;
      var p = E.parseAmount(d.amount, '跑腿费');
      var html = '<div class="hero es-hero es-hero--new"><h2 class="hero__title">新建互助单</h2><div class="hero__sub">委托人 ' + ctx.esc(isRv() ? '—' : rName(me())) + ' · 跑腿人：谁接单就是谁</div>' +
        '<div class="hero__art es-hero__art--parcel">' + ctx.img('tt-parcel', 0.82) + '</div></div>';
      if (isRv()) {
        html += '<div class="note note--amber es-banner">' + ctx.icon('alert') + '<span>人工复核员不能下单，请切换到同学账号</span>' +
          '<button type="button" class="btn btn--sm btn--outline" data-act="escrow:switch">' + ctx.icon('swap') + '切换账号</button></div>';
      }
      html += aiFillCard(ctx);
      html += '<form class="card card--pad es-form" id="esNewForm" novalidate aria-label="互助单信息">' +
        '<label class="field es-field0"><span>' + ctx.icon('clipboard', 'mini') + '任务名称</span><input class="input" id="esTitle" data-k="es-title" data-keep="no" maxlength="' + E.MAX_TITLE + '" value="' + ctx.esc(d.title) + '" autocomplete="off"' + (er.title ? ' aria-invalid="true"' : '') + '></label>' +
        (er.title ? '<div class="es-err">' + ctx.icon('alert') + ctx.esc(er.title) + '</div>' : '') +
        '<label class="field"><span>' + ctx.icon('coins', 'mini') + '跑腿费</span><span class="es-sfx"><input class="input" id="esAmount" data-k="es-amount" data-keep="no" inputmode="decimal" autocomplete="off" value="' + ctx.esc(d.amount) + '"' + (er.amount ? ' aria-invalid="true"' : '') + ' aria-describedby="esChecks"><em>积分</em></span></label>' +
        (er.amount ? '<div class="es-err">' + ctx.icon('alert') + ctx.esc(er.amount) + '</div>' : '') +
        '<div id="esChecks">' + checksHtml(ctx, s, now) + '</div>' +
        '<div class="field"><span id="esLblTo">' + ctx.icon('clock', 'mini') + '接单时限（无人接单到点自动退回）</span><div class="seg es-to" role="radiogroup" aria-labelledby="esLblTo">' + E.TIMEOUTS.map(function (t) {
          var on = d.timeoutSec === t;
          return '<button type="button" role="radio" aria-checked="' + on + '" class="' + (on ? 'on' : '') + '" data-act="escrow:timeout" data-sec="' + t + '">' + t + ' 秒</button>';
        }).join('') + '</div></div>' +
        '<button type="submit" hidden aria-hidden="true" tabindex="-1"></button></form>' +
        '<div class="chips es-scen" aria-label="演示预填（只填表不动账）"><span class="muted">演示预填</span>' + SCENARIOS.map(function (x) {
          return '<button type="button" class="chip chip--line" data-act="escrow:scenario" data-key="' + x.key + '">' + x.key + ' · ' + ctx.esc(x.title) + ' ' + x.amount + '</button>';
        }).join('') + '</div>' +
        '<section class="card es-sum" id="esSum" aria-label="冻结预览">' + summaryHtml(ctx, s) + '</section>' +
        '<section class="card row es-wallet" id="esWallet" aria-label="扣款账户">' + walletHtml(ctx, s) + '</section>' +
        '<section class="card es-rules" aria-label="担保规则"><span class="es-rules__ic">' + ctx.icon('cube') + '</span><ul>' +
        '<li>接单前超时：积分自动原路退回</li><li>确认收到后才放款给跑腿人</li><li>有争议时继续冻结，由人工复核裁决</li></ul></section>' +
        (er.form ? '<div class="note note--red">' + ctx.icon('alert') + '<span>' + ctx.esc(er.form) + '</span></div>' : '');
      return {
        title: '新建互助单', back: '/escrow', tab: null, tag: true, html: html,
        bar: '<div class="es-pay"><span class="es-pay__lbl">待冻结 <span id="esPayAmt">' + (p.ok ? P(ctx, p.value, 22) : '<span class="es-dash">—</span>') + '</span></span>' +
          '<button type="button" class="btn btn--primary btn--sq es-pay__btn" id="esPayBtn" data-act="escrow:create" data-busy="create">' + payLabel(ctx) + '</button></div>'
      };
    },
    actions: ACTIONS,
    onChange: function (ctx, el) { draftInput(ctx, el); },
    onSubmit: function (ctx, form) { if (form.id === 'esNewForm') doCreate(ctx); else if (form.id === 'esAiForm') aiFill(ctx); },
    mount: function (ctx) { mountCommon(ctx, 'new'); }
  });

  /* ================= /escrow/o/:id 订单详情 ================= */
  var HERO = {
    pending: { art: 'tt-peek', scale: 0.92, head: '积分已冻结，等待跑腿人接单' },
    delivering: { art: 'tt-parcel', scale: 0.7, head: '{r}已接单，配送中' },
    confirming: { art: 'tt-hello', scale: 0.74, head: '{r}已送达，待{c}确认收到' },
    disputed: { art: 'tt-bubble', scale: 0.54, head: '争议处理中，积分继续冻结' },
    released: { art: 'tt-star', scale: 0.74, head: '已放款 · 终态' },
    refunded: { art: 'tt-cheer', scale: 0.86, head: '已退款 · 终态' }
  };
  function heroCard(ctx, o) {
    var h = HERO[o.status];
    var head = h.head.replace('{r}', rName(o.runner)).replace('{c}', rName(o.client));
    return '<div class="hero es-ohero es-ohero--' + o.status + '">' + badge(ctx, o.status, true) +
      '<h2 class="hero__title">' + ctx.esc(o.title) + '</h2><div class="hero__sub">' + ctx.esc(head) + '</div>' +
      '<div class="es-ohero__meta">' + ctx.esc(o.no) + ' · ' + E.clock(o.createdAt) + ' 下单</div>' +
      '<div class="hero__art">' + ctx.img(h.art, h.scale) + '</div></div>';
  }
  function countdownCard(ctx, o, now) {
    var left = E.secondsLeft(o, now);
    var pct = Math.max(0, Math.min(100, (o.deadline - now) / (o.timeoutSec * 1000) * 100));
    return '<section class="card es-cd' + (left <= 5 ? ' es-cd--urgent' : '') + '" aria-label="接单倒计时">' +
      '<div class="es-cd__l">' + ctx.icon('clock') + '<div><b>接单倒计时</b><div class="muted">截止 <time>' + E.clock(o.deadline) + '</time> · 超时原路退回' + ctx.esc(rName(o.client)) + '</div></div></div>' +
      '<b class="es-cd__v" role="timer" data-es-deadline="' + o.deadline + '">' + mmss(left) + '</b>' +
      '<div class="bar es-cd__bar"><i data-es-deadline="' + o.deadline + '" data-es-total="' + (o.timeoutSec * 1000) + '" style="width:' + pct.toFixed(1) + '%"></i></div></section>';
  }
  function resultCard(ctx, o) {
    var r = o.resolution, released = o.status === 'released';
    var reason = r.by === 'system' ? '接单时限内无人接单，系统自动原路退回' : r.by === 'reviewer' ? '人工复核裁决：' + r.reason : '委托人确认收到';
    var method = r.by === 'system' ? '自动超时退回' : r.by === 'reviewer' ? '人工裁决' : '确认收到后放款';
    var rows = [['去向', fmt(o.amount) + ' 积分 → ' + (released ? rName(o.runner) + '（跑腿人）' : rName(o.client) + '（委托人）')], ['结算原因', reason]];
    if (r.by === 'system') {
      rows.push(['接单截止', E.stamp(r.deadline)]);
      rows.push(['实际处理', E.stamp(r.at)]);
      rows.push(['处理方式', r.lateMs > 2000 ? '页面离开期间到期，重新打开后补处理（晚于截止 ' + Math.round(r.lateMs / 1000) + ' 秒，非到点执行）' : '到期自动处理，无人工触发']);
    } else rows.push(['结算时间', E.stamp(r.at)]);
    if (r.by === 'reviewer' && o.dispute) rows.push(['争议原因', rName(o.dispute.by) + '：' + o.dispute.reason]);
    rows.push(['交易号', r.txId]);
    return '<section class="card es-result" aria-label="结算结果">' +
      '<div class="es-result__amt"><span class="es-result__ic' + (released ? ' es-result__ic--g' : '') + '">' + ic(ctx, released ? 'checkCircle' : 'esBack') + '</span>' +
      '<span class="price es-result__p">' + fmt(o.amount) + '<small>积分</small></span></div>' +
      '<div class="es-result__to">' + ctx.esc(released ? '已放款给' + rName(o.runner) + '（跑腿人）· 已到账' : '原路退回' + rName(o.client) + '（委托人）· 已到账') + '</div>' +
      '<div class="note es-result__note">' + ctx.icon('info') + method + ' · 冻结已归零，不再结算</div>' +
      '<dl class="es-facts">' + rows.map(function (x) { return '<dt>' + x[0] + '</dt><dd' + (x[0] === '交易号' ? ' class="es-mono"' : '') + '>' + ctx.esc(x[1]) + '</dd>'; }).join('') + '</dl></section>';
  }
  function flowCard(ctx, s, o) {
    var st = o.status, vCls = '', vLabel = '本单冻结', vIcon = 'lock', note = '', ld = '', rd = '';
    var cn = rName(o.client), rn = o.runner ? rName(o.runner) : '跑腿人';
    if (st === 'pending') note = '超时无人接单 → 积分原路退回' + cn;
    else if (st === 'delivering' || st === 'confirming') note = '接单后不设超时退款；' + cn + '确认收到后才放款';
    else if (st === 'disputed') { vCls = ' es-vault--amber'; vLabel = '争议冻结'; note = '复核前不会自动放款或退回'; }
    else if (st === 'released') { vCls = ' es-vault--empty'; vIcon = 'checkCircle'; rd = '+' + fmt(o.amount) + ' 放款'; note = '本单冻结已归零，不会再次结算'; }
    else if (st === 'refunded') { vCls = ' es-vault--empty'; vIcon = 'esBack'; ld = '+' + fmt(o.amount) + ' 退回'; note = (o.resolution && o.resolution.by === 'system' ? '超时已原路退回' + cn : '裁决退回委托人' + cn) + '，冻结已归零'; }
    function acct(label, v, delta) {
      // 数字带 data-count：放款 / 退回时托管里的积分滚到对方账户
      return '<div class="es-flow__acct"><span class="k">' + label + '</span><b data-count>' + fmt(v) + '</b>' + (delta ? '<em>' + delta + '</em>' : '<em class="es-ghost">·</em>') + '</div>';
    }
    return '<section class="card card--pad" aria-label="资金托管"><h3 class="sec-title">' + ctx.icon('wallet') + '资金托管<small>单位：积分</small></h3>' +
      '<div class="es-flow" role="group" aria-label="资金流向">' + acct(ctx.esc(cn) + ' · 可用', s.accounts[o.client] || 0, ld) +
      '<span class="es-flow__arr">' + ctx.icon('chevRight') + '</span>' +
      '<div class="es-vault' + vCls + '"><span class="k">' + ic(ctx, vIcon, 'mini') + vLabel + '</span><b data-count>' + fmt(o.frozen) + '</b><em>订单 ' + fmt(o.amount) + '</em></div>' +
      '<span class="es-flow__arr">' + ctx.icon('chevRight') + '</span>' + (o.runner ? acct(ctx.esc(rn) + ' · 可用', s.accounts[o.runner] || 0, rd) : '<div class="es-flow__acct"><span class="k">跑腿人</span><b>—</b><em class="es-ghost">待接单</em></div>') + '</div>' +
      '<div class="hint es-flow__note">' + ctx.icon('info') + note + '</div></section>';
  }
  /* 履约进度：由订单字段推导，与状态机一一对应 */
  function orderSteps(o) {
    var st = o.status, r = o.resolution, d = o.dispute;
    var cn = rName(o.client), rn = o.runner ? rName(o.runner) : '跑腿人';
    var L = [{ t: '下单冻结', sub: cn + '冻结 ' + fmt(o.amount) + ' 积分', at: o.createdAt, state: 'done' }];
    if (st === 'refunded' && r && r.by === 'system') {
      L.push({ t: '接单超时', sub: '截止 ' + E.clock(r.deadline || o.deadline) + ' 前无人接单 · 系统判定', at: r.deadline || o.deadline, state: 'done', amber: true });
      L.push({ t: '原路退回' + cn, sub: fmt(o.amount) + ' 积分 · ' + (r.lateMs > 2000 ? '重新打开后补处理' : '到期自动处理'), at: r.at, state: 'done' });
      return L;
    }
    L.push({ t: o.runner ? rn + '接单' : '同学接单', sub: o.acceptedAt ? '接单倒计时随即失效' : '截止 ' + E.clock(o.deadline) + ' 前，除' + cn + '外谁都可以接', at: o.acceptedAt, state: o.acceptedAt ? 'done' : 'now' });
    if (d) {
      if (o.deliveredAt) L.push({ t: '标记送达', at: o.deliveredAt, state: 'done' });
      L.push({ t: rName(d.by) + '发起争议', sub: d.reason, at: d.at, state: 'done', amber: true });
      L.push({ t: '人工复核', sub: r ? '裁决：' + (st === 'refunded' ? '退回委托人' : '放款给跑腿人') + ' · ' + r.reason : '积分继续冻结，等待复核员裁决', at: r ? r.at : null, state: r ? 'done' : 'now' });
      if (r) L.push({ t: st === 'released' ? '已放款给' + rn : '已退回' + cn, sub: fmt(o.amount) + ' 积分', at: r.at, state: 'done' });
      return L;
    }
    L.push({ t: '标记送达', sub: st === 'delivering' ? rn + '配送中' : '', at: o.deliveredAt, state: o.deliveredAt ? 'done' : st === 'delivering' ? 'now' : 'todo' });
    L.push({ t: cn + '确认收到 · 放款', sub: st === 'released' ? fmt(o.amount) + ' 积分 → ' + rn : '确认后才放款给' + rn, at: st === 'released' && r ? r.at : null, state: st === 'released' ? 'done' : st === 'confirming' ? 'now' : 'todo' });
    return L;
  }
  function stepsCard(ctx, o) {
    return '<section class="card card--pad" aria-label="订单进度"><h3 class="sec-title">' + ctx.icon('truck') + '订单进度<small>' + E.STATUS[o.status].label + '</small></h3>' +
      '<div class="tl es-tl">' + orderSteps(o).map(function (x) {
        var cls = x.state === 'done' ? '' : x.state === 'now' ? ' tl__item--now' : ' tl__item--todo';
        return '<div class="tl__item' + cls + (x.amber ? ' es-tl--amber' : '') + '"><span class="tl__dot">' + (x.state === 'done' ? ctx.icon(x.amber ? 'alert' : 'check') : '') + '</span>' +
          '<div class="tl__text">' + (x.at ? '<time>' + E.clock(x.at) + '</time>' : '') + '<span>' + ctx.esc(x.t) + '</span>' + (x.sub ? '<span class="tl__sub">' + ctx.esc(x.sub) + '</span>' : '') + '</div></div>';
      }).join('') + '</div></section>';
  }
  function partiesCard(ctx, o) {
    var rows = [
      ['user', '委托人：', '<span class="es-who">' + ctx.av(o.client, 24) + ctx.esc(rName(o.client)) + (o.client === me() ? '（我）' : '') + '</span>'],
      ['user', '跑腿人：', o.runner ? '<span class="es-who">' + ctx.av(o.runner, 24) + ctx.esc(rName(o.runner)) + (o.runner === me() ? '（我）' : '') + '</span>' : '<span class="muted">还没有人接单</span>'],
      ['coins', '跑腿费：', fmt(o.amount) + ' 积分（虚拟）'],
      ['clock', '接单时限：', o.timeoutSec + ' 秒 · 截止 ' + E.clock(o.deadline)]
    ];
    return '<section class="card es-parties" aria-label="订单信息"><div class="kv kv--plain">' + rows.map(function (r) {
      return '<div class="kv__row">' + ctx.icon(r[0]) + '<span class="k">' + r[1] + '</span><span class="v">' + r[2] + '</span></div>';
    }).join('') + '</div></section>';
  }
  var KIND = { freeze: ['冻结', 'soft'], release: ['放款', 'green'], refund: ['退款', 'violet'] };
  function txTable(ctx, s, txs, showOrder) {
    if (!txs.length) return '<div class="empty">暂无资金流水</div>';
    return '<div class="es-tblwrap"><table class="es-tbl"><thead><tr><th>#</th><th>类型 · 金额</th><th>来源（前 → 后）</th><th>去向（前 → 后）</th></tr></thead><tbody>' +
      txs.map(function (t) {
        var k = KIND[t.kind];
        return '<tr><td class="es-num">' + t.seq + '</td><td><span class="badge badge--' + k[1] + '">' + k[0] + '</span><b class="es-tbl__amt">' + fmt(t.amount) + '</b></td>' +
          '<td><span class="es-tbl__acct">' + ctx.esc(acctName(t.from.account, s)) + '</span><span class="es-num">' + fmt(t.from.before) + ' → ' + fmt(t.from.after) + '</span><span class="es-neg">−' + fmt(t.amount) + '</span></td>' +
          '<td><span class="es-tbl__acct">' + ctx.esc(acctName(t.to.account, s)) + '</span><span class="es-num">' + fmt(t.to.before) + ' → ' + fmt(t.to.after) + '</span><span class="es-pos">+' + fmt(t.amount) + '</span></td></tr>' +
          '<tr class="es-tbl__sub"><td></td><td colspan="3">' + E.stamp(t.at) + ' · ' + rName(t.actor) + (showOrder ? ' · ' + ctx.esc(s.orders[t.orderId].no) : '') + ' · ' + ctx.esc(t.reason) + '<br><span class="es-mono">交易号 ' + ctx.esc(t.id) + '</span></td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function ledgerCard(ctx, s, o) {
    var txs = E.orderTx(s, o.id), evs = E.orderTimeline(s, o.id);
    var rep = E.reconcile(s);
    var row = rep.rows.filter(function (r) { return r.id === o.id; })[0];
    var bad = rep.issues.some(function (i) { return i.orderId === o.id; });
    var inSum = 0, outSum = 0;
    txs.forEach(function (t) { if (t.kind === 'freeze') inSum += t.amount; else outSum += t.amount; });
    return '<section class="card card--pad" aria-label="本单账本"><h3 class="sec-title">' + ctx.icon('ledger') + '本单账本<small>' + txs.length + ' 笔流水 · ' + evs.length + ' 条事件</small></h3>' +
      txTable(ctx, s, txs, false) +
      '<div class="es-ocheck' + (bad ? ' es-ocheck--bad' : '') + '">' + ctx.icon(bad ? 'alert' : 'checkCircle') +
      '<span>' + (bad ? '本单不一致' : '本单对平') + '：冻结 ' + fmt(inSum) + ' − 结算 ' + fmt(outSum) + ' = <b>' + fmt(row ? row.replayFrozen : o.frozen) + '</b>' + (row && row.replayFrozen !== o.frozen ? '（快照 ' + fmt(o.frozen) + '）' : ' ✓') + '</span></div>' +
      '<h4 class="es-h4">完整事件（含不动账的状态推进）</h4><ol class="es-evs">' + evs.map(function (e) {
        var v = eventView(s, e);
        return '<li><span class="es-evs__when"><time class="es-num">' + E.clock(e.at) + '</time><i>' + rName(e.actor) + '</i></span><span><b>' + ctx.esc(v.t) + '</b>' + (v.sub ? '<small>' + ctx.esc(v.sub) + '</small>' : '') + '</span>' +
          '<span class="badge ' + (v.fund ? 'badge--soft">资金' : 'badge--gray">事件') + '</span></li>';
      }).join('') + '</ol></section>';
  }
  function reviewCard(ctx, o) {
    var r = ui.review[o.id] || (ui.review[o.id] = { reason: '', decision: null, err: {} });
    function opt(val, who, label) {
      var on = r.decision === val;
      return '<label class="es-dec' + (on ? ' es-dec--on' : '') + '" data-dec="' + val + '"><input type="radio" name="es-decision" value="' + val + '" data-id="' + o.id + '" data-k="es-dec-' + val + '"' + (on ? ' checked' : '') + '>' +
        ctx.av(who, 34) + '<span class="es-dec__t"><b>' + label + '</b><small>' + fmt(o.amount) + ' 积分</small></span><span class="es-dec__knob" aria-hidden="true"></span></label>';
    }
    return '<form class="card card--pad es-review" id="esReviewForm" data-id="' + o.id + '" novalidate aria-label="人工裁决">' +
      '<h3 class="sec-title">' + ctx.icon('shield') + '人工裁决<small>以人工复核员身份处理</small></h3>' +
      '<label class="field"><span>处理理由（必填）</span><textarea class="textarea es-ta" id="esReason" data-k="es-reason" data-keep="no" data-id="' + o.id + '" maxlength="' + E.MAX_REASON + '" placeholder="写明依据，如：双方确认本次任务未完成。"' + (r.err.reason ? ' aria-invalid="true"' : '') + '>' + ctx.esc(r.reason) + '</textarea></label>' +
      (r.err.reason ? '<div class="es-err">' + ctx.icon('alert') + ctx.esc(r.err.reason) + '</div>' : '') +
      '<div class="chips es-fills">' + REVIEW_FILLS.map(function (t, i) { return '<button type="button" class="chip chip--line" data-act="escrow:fill-review" data-id="' + o.id + '" data-i="' + i + '">' + ctx.esc(t) + '</button>'; }).join('') + '</div>' +
      '<div class="field"><span id="esLblDec">积分去向（不预选，请明确选择）</span><div class="es-decs" role="radiogroup" aria-labelledby="esLblDec">' +
      opt('refund', o.client, '退回委托人 · ' + rName(o.client)) + opt('release', o.runner, '放款给跑腿人 · ' + rName(o.runner)) + '</div></div>' +
      (r.err.decision ? '<div class="es-err">' + ctx.icon('alert') + ctx.esc(r.err.decision) + '</div>' : '') + '</form>';
  }

  function detailBar(ctx, s, o, now) {
    var who = me();
    var step = E.nextStep(o, who, now, rName);
    var done = !E.STATUS[o.status].open;
    var canDispute = E.canDispute(o, who);
    var dispBtn = '<button type="button" class="btn btn--outline btn--lg" data-act="escrow:dispute" data-id="' + o.id + '">' + ctx.icon('flag') + '发起争议</button>';
    if (S.server && S.server.canAct === false) return '<div class="es-wait">' + ctx.icon('lock') + '<span>' + ctx.esc(S.server.denied || '当前账号只能查看') + '</span></div>';
    if (o.status === 'disputed' && who === 'reviewer') {
      return '<div class="es-barhint es-barhint--warn">' + ctx.icon('alert') + '裁决后不可撤销，记录保留在时间线与流水</div>' +
        '<button type="button" class="btn btn--primary btn--lg btn--block" data-act="escrow:resolve" data-id="' + o.id + '" data-busy="resolve:' + o.id + '">' + ctx.icon('shield') + '确认裁决</button>';
    }
    if (step.kind === 'act') {
      var hint = { accept: '以' + rName(who) + '的账号接单：只改状态、不动账；接单后原倒计时失效', deliver: '标记送达不动账，等待' + rName(o.client) + '确认收到', confirm: '确认后放款 ' + fmt(o.amount) + ' 积分给' + rName(o.runner) + '（跑腿人）' }[step.action];
      var main = '<button type="button" class="btn btn--primary btn--lg' + (canDispute ? '' : ' btn--block') + '" data-act="escrow:' + step.action + '" data-id="' + o.id + '" data-busy="' + step.action + ':' + o.id + '">' + step.label + '</button>';
      return (hint ? '<div class="es-barhint">' + ctx.icon('info') + hint + '</div>' : '') + (canDispute ? '<div class="btn-row">' + dispBtn + main + '</div>' : main);
    }
    if (step.kind === 'wait') {
      return '<div class="es-wait">' + ctx.icon('clock') + '<span>' + ctx.esc(step.text) + '</span>' +
        (step.who && step.who !== who ? '<button type="button" class="btn btn--sm btn--outline" data-act="escrow:switch" data-to="' + step.who + '">' + ctx.icon('swap') + '换成' + (step.who === 'reviewer' ? '复核员' : ctx.esc(rName(step.who))) + '</button>' : '') + '</div>' +
        (canDispute ? dispBtn.replace('btn--lg"', 'btn--lg btn--block"') : '');
    }
    if (done) {
      return '<div class="btn-row"><button type="button" class="btn btn--outline btn--lg" data-act="go" data-to="/escrow/ledger">' + ctx.icon('ledger') + '总账本</button>' +
        (who === 'reviewer' ? '' : '<button type="button" class="btn btn--primary btn--lg" data-act="escrow:new">' + ctx.icon('plus') + '再建一单</button>') + '</div>';
    }
    return '';
  }

  TT.page({
    id: 'escrow-order',
    match: /^\/escrow\/o\/([\w-]+)$/,
    render: function (ctx, m) {
      ensureLoaded(ctx);
      var s = S.snapshot;
      if (!s) return fatalPage(ctx);
      var o = s.orders[m[1]];
      if (!o) {
        return {
          title: '订单详情', back: '/escrow', tab: null, tag: true,
          html: '<div class="card empty es-empty">' + ctx.img('tt-peek', 0.8) + '订单不存在或已随重置清除<br><button type="button" class="btn btn--primary btn--md es-mt8" data-act="go" data-to="/escrow">回到担保结算台</button></div>'
        };
      }
      var now = Date.now();
      var html = idCard(ctx, true) + heroCard(ctx, o);
      if (o.status === 'pending') html += countdownCard(ctx, o, now);
      if (!E.STATUS[o.status].open) html += resultCard(ctx, o);
      if (o.status === 'disputed') {
        html += '<div class="note note--amber es-frozen-note">' + ctx.icon('lock') + '<span><b>持续冻结 ' + fmt(o.frozen) + ' 积分</b><br>' + rName(o.dispute.by) + '发起争议：' + ctx.esc(o.dispute.reason) +
          '<br><small>复核前不会自动放款或退回；普通确认与超时退回已停用</small></span></div>';
        if (isRv() && !(S.server && S.server.canAct === false)) html += reviewCard(ctx, o) + briefCard(ctx, o);
      }
      html += askCard(ctx, o.status === 'disputed' ? '争议怎么处理、积分会去哪 · 只解释，不动账' : E.STATUS[o.status].open ? '这单下一步该谁操作？· 只解释，不动账' : '这单的钱是怎么走的？· 只解释，不动账');
      html += flowCard(ctx, s, o) + stepsCard(ctx, o) + partiesCard(ctx, o) + ledgerCard(ctx, s, o);
      return { title: '订单进度', back: '/escrow', tab: null, tag: true, html: html, bar: detailBar(ctx, s, o, now) };
    },
    actions: ACTIONS,
    onChange: function (ctx, el, ev) {
      if (el.getAttribute && el.getAttribute('data-k') === 'es-brief-img') {
        if (ev && ev.type === 'change') loadBriefImage(el);
        return;
      }
      if (el.name === 'es-decision') {
        var r = ui.review[el.getAttribute('data-id')];
        if (r) { r.decision = el.value; delete r.err.decision; refresh(); }
      } else if (el.getAttribute && el.getAttribute('data-k') === 'es-reason') {
        var rv = ui.review[el.getAttribute('data-id')];
        if (rv) { rv.reason = el.value; delete rv.err.reason; }
      }
    },
    onSubmit: function (ctx, form) { if (form.id === 'esReviewForm') doResolve(ctx, form.getAttribute('data-id')); else if (form.id === 'esRvForm') rvSubmit(ctx); },
    mount: function (ctx) { mountCommon(ctx, 'order'); }
  });

  function doResolve(ctx, id) {
    var s = S.snapshot, o = s && s.orders[id];
    var r = ui.review[id];
    if (!o || !r) return;
    r.err = {};
    if (!r.reason.trim()) r.err.reason = '请填写处理理由';
    if (!r.decision) r.err.decision = '请明确选择积分去向';
    if (r.err.reason || r.err.decision) {
      refresh();
      var bad = r.err.reason ? document.getElementById('esReason') : document.querySelector('#app input[name="es-decision"]');
      if (bad) bad.focus();
      return;
    }
    var to = r.decision === 'refund' ? '退回委托人 · ' + rName(o.client) : '放款给跑腿人 · ' + rName(o.runner);
    ctx.confirm({
      title: '确认裁决？',
      html: '订单 <b>' + ctx.esc(o.no) + '</b>：' + to + '<div class="es-confirm-amt">' + fmt(o.amount) + '<small> 积分</small></div><b>处理理由：</b>' + ctx.esc(r.reason.trim()) +
        '<div class="es-confirm-sub">裁决后订单进入终态，不可撤销；裁决记录保留在时间线和流水中。</div>',
      ok: '确认裁决'
    }).then(function (yes) {
      if (!yes) return;
      act(ctx, { type: 'resolve', actor: me(), orderId: o.id, decision: r.decision, reason: r.reason }, 'resolve:' + o.id, '裁决完成：' + to + ' ' + fmt(o.amount) + ' 积分').then(function (res) {
        if (res && res.ok) delete ui.review[id];
      });
    });
  }

  /* ================= /escrow/ledger 总账本 ================= */
  var INV = [
    { t: '全校总额守恒', f: ['total'], d: function (rep) { var t = rep.totals; return '可用 ' + fmt(t.available) + ' + 担保台冻结 ' + fmt(t.frozen) + ' + 互助单担保 ' + fmt(t.other) + ' = 开户 ' + fmt(t.expect) + '（差额 ' + fmt(t.diff) + '）'; } },
    { t: '每个账户余额非负', f: ['balance'], d: function (rep) { return rep.totals.accounts + ' 个真实账户逐一检查'; }, any: /^accounts\./ },
    { t: '每单恰好冻结一次、最多结算一次', f: ['freeze.count', 'freeze.order', 'settle.count', 'settle.order', 'settle.kind'], d: function () { return '退款与放款互斥，先冻结后结算'; } },
    { t: '冻结额与状态对应', f: ['order.frozen', 'order.status'], d: function () { return '未终结 = 订单金额；终态归零'; } },
    { t: '来源、去向、同额成对', f: ['tx.route', 'tx.amount', 'tx.kind', 'tx.orderId'], d: function () { return '冻结 委托人→本单；放款 本单→接单的跑腿人；退款 本单→委托人'; } },
    { t: '交易号唯一、序号递增', f: ['tx.id', 'tx.seq'], d: function (rep) { return rep.txCount + ' 笔流水逐笔检查'; } },
    { t: '变动前后自洽、本单冻结连续', f: ['tx.order.before', 'tx.from.after', 'tx.to.after'], d: function () { return '每笔「前 → 后」差额等于流水金额；本单冻结按流水连续重放'; } }
  ];

  TT.page({
    id: 'escrow-ledger',
    match: /^\/escrow\/ledger$/,
    render: function (ctx) {
      ensureLoaded(ctx);
      var s = S.snapshot;
      if (!s) return fatalPage(ctx);
      var rep = E.reconcile(s), t = rep.totals, ok = rep.ok, now = Date.now();
      var html = '<section class="hero es-rhero' + (ok ? '' : ' es-rhero--bad') + '" aria-label="对账结论">' +
        '<div class="es-rhero__st"><span class="es-rhero__ic">' + ctx.icon(ok ? 'check' : 'alert') + '</span><b>' + (ok ? '对平 ✓' : '对账异常') + '</b></div>' +
        '<div class="hero__sub">' + (ui.lastCheckAt ? '上次核对 ' + E.clock(ui.lastCheckAt) : '实时计算') + ' · 逐笔核对 ' + rep.txCount + ' 笔流水 · ' + t.accounts + ' 个真实账户</div>' +
        '<div class="hero__art">' + ctx.img('tt-starhug', 0.62) + '</div></section>' +
        '<div class="kpis es-kpis4">' +
        '<div class="kpi"><div class="k">开户总额</div><div class="v">' + fmt(t.expect) + '</div></div>' +
        '<div class="kpi"><div class="k">全校可用</div><div class="v">' + fmt(t.available) + '</div></div>' +
        '<div class="kpi"><div class="k">冻结 + 担保</div><div class="v">' + fmt(t.frozen + t.other) + '</div></div>' +
        '<div class="kpi' + (t.diff ? ' es-kpi-bad' : ' es-kpi-ok') + '"><div class="k">差额</div><div class="v">' + fmt(t.diff) + '</div></div></div>';
      html += '<section class="card card--pad" aria-label="账本不变量"><h3 class="sec-title">' + ctx.icon('shield') + '账本不变量<small>' + (ok ? '全部通过' : rep.issues.length + ' 项异常') + '</small></h3><ul class="es-inv">' +
        INV.map(function (x) {
          var good = !rep.issues.some(function (i) { return x.f.indexOf(i.field) >= 0 || (x.any && x.any.test(i.field)); });
          return '<li class="' + (good ? '' : 'es-inv--bad') + '">' + ctx.icon(good ? 'checkCircle' : 'alert') + '<span><b>' + x.t + '</b><small>' + ctx.esc(x.d(rep)) + '</small></span></li>';
        }).join('') + '</ul></section>';
      if (!ok) {
        html += '<section class="card card--pad" role="alert" aria-label="异常明细"><h3 class="sec-title es-red">' + ctx.icon('alert') + '发现 ' + rep.issues.length + ' 项不一致</h3>' +
          rep.issues.map(function (i) { var o = i.orderId && s.orders[i.orderId]; return '<div class="es-issue"><b>' + ctx.esc((o ? o.no : '全局') + ' · ' + i.field) + '</b><span>预期 ' + ctx.esc(i.expected) + ' · 实值 ' + ctx.esc(i.actual) + '</span><small>' + ctx.esc(i.message) + '</small></div>'; }).join('') + '</section>';
      }
      // 担保台上出现过的账户（委托人、跑腿人）+ 我：显示真实可用余额
      var seen = {}, ids = [];
      [me()].concat(s.orderIds.reduce(function (l, id) { var o = s.orders[id]; return l.concat([o.client, o.runner]); }, [])).forEach(function (k) {
        if (k && k !== 'reviewer' && !seen[k] && s.accounts[k] != null) { seen[k] = 1; ids.push(k); }
      });
      html += '<section class="card card--pad" aria-label="可用余额"><h3 class="sec-title">' + ctx.icon('wallet') + '相关账户<small>真实可用余额</small></h3><div class="es-bals">' +
        ids.map(function (k) {
          return '<div class="inset">' + ctx.av(k, 34) + '<span><small>' + ctx.esc(rName(k)) + (k === me() ? '（我）' : '') + '</small>' + P(ctx, s.accounts[k], 19) + '<small>' + (s.accounts[k] >= 0 ? '非负 ✓' : '为负 ✗') + '</small></span></div>';
        }).join('') + '</div></section>';
      var rows = rep.rows.slice().reverse();
      html += '<section class="card card--pad" aria-label="逐单对账"><h3 class="sec-title">' + ctx.icon('clipboard') + '逐单对账<small>' + rows.length + ' 单</small></h3>' +
        (rows.length ? '<div class="es-tblwrap"><table class="es-tbl es-tbl--orders"><thead><tr><th>单号</th><th>任务</th><th>金额</th><th>状态</th><th>冻结</th></tr></thead><tbody>' +
          rows.map(function (r) {
            var bad = rep.issues.some(function (i) { return i.orderId === r.id; });
            return '<tr class="' + (bad ? 'es-tr-bad' : '') + '"><td><button type="button" class="es-link es-link--cell" data-act="go" data-to="/escrow/o/' + r.id + '">' + ctx.esc(r.no) + '</button></td><td class="es-ellip">' + ctx.esc(r.title) + '</td><td class="es-num">' + fmt(r.amount) + '</td><td>' + badge(ctx, r.status) + '</td>' +
              '<td class="es-num">' + fmt(r.frozen) + (r.frozen === r.replayFrozen ? '' : ' ≠ ' + fmt(r.replayFrozen)) + '</td></tr>';
          }).join('') + '</tbody></table></div>' : '<div class="empty">还没有互助单，下单后这里会逐单对账</div>') + '</section>';
      var txs = s.tx.slice().sort(function (a, b) { return a.seq - b.seq; });
      html += '<section class="card card--pad" aria-label="全部流水"><h3 class="sec-title">' + ctx.icon('ledger') + '全部流水<small>' + txs.length + ' 笔 · 事件 ' + rep.eventCount + ' 条</small></h3>' + txTable(ctx, s, txs, true) + '</section>';
      html += quotaCard(ctx, s, now, true);
      html += '<section class="card card--pad es-method" aria-label="核对方式"><h3 class="sec-title">' + ctx.icon('info') + '核对方式</h3>' +
        '<p>担保台和互助单、同学间借送记在同一本真实账本上：每笔担保流水同时写进平台账本（冻结 = 同学 → 担保台，放款 / 退回 = 担保台 → 同学）。这里按序号逐笔校验来源、去向、同额成对、交易号唯一、变动前后自洽、本单冻结连续、订单归属及状态对应的冻结额，再核对全校总额——任何一个账户多了或少了都会报警。</p>' +
        '<p class="muted">金额内部以整数「分」（0.01 积分）计算；轮次 ' + ctx.esc(s.round) + '。</p></section>';
      return {
        title: '总账本', back: '/escrow', tab: null, tag: true, html: html,
        bar: '<button type="button" class="btn btn--primary btn--lg btn--block" data-act="escrow:recheck" data-busy="recheck">' + ic(ctx, 'esRedo') + '重新核对</button>'
      };
    },
    actions: ACTIONS,
    mount: function (ctx) { mountCommon(ctx, 'ledger'); }
  });

  /* ================= /escrow/limits 限额设置 ================= */
  function myLim(s) { return E.limitsOf(s, isRv() ? null : me()); }
  // 表单草稿：没动过就一直跟着最新数据（刷新页面时服务端快照晚到、别处改了限额都能跟上）；动过就保留输入
  function limInit(s) {
    var l = myLim(s), base = l.perOrder + '/' + l.daily;
    if (!ui.lim || (!ui.lim.dirty && ui.lim.base !== base)) ui.lim = { perOrder: fmt(l.perOrder), daily: fmt(l.daily), err: {}, base: base, dirty: false };
    return ui.lim;
  }
  function doSaveLimits(ctx) {
    var s = S.snapshot;
    if (!s) return;
    var f = limInit(s);
    act(ctx, { type: 'setLimits', actor: me(), perOrder: f.perOrder, daily: f.daily }, 'limits').then(function (res) {
      if (!res) return;
      if (res.ok) {
        var back = myLim(S.snapshot);   // 写后回读
        ui.lim = null;
        ctx.toast('已保存并回读：单笔 ' + fmt(back.perOrder) + ' / 每日 ' + fmt(back.daily), 'ok');
      } else {
        f.err = {};
        f.err[(res.error.extra && res.error.extra.field) || 'perOrder'] = res.error.message;
      }
      scheduleRefresh();
    });
  }

  TT.page({
    id: 'escrow-limits',
    match: /^\/escrow\/limits$/,
    render: function (ctx) {
      ensureLoaded(ctx);
      var s = S.snapshot;
      if (!s) return fatalPage(ctx);
      var f = limInit(s), now = Date.now(), l = myLim(s), rv = isRv();
      var html = idCard(ctx, true) + '<section class="card card--pad" aria-label="当前限额"><h3 class="sec-title">' + ctx.icon('layers') + (rv ? '平台默认限额' : l.own ? '我的限额' : '我的限额（沿用平台默认）') + '<small>已保存 · ' + E.stamp(l.updatedAt) + '</small></h3>' +
        '<div class="es-two">' +
        '<div class="inset"><span>单笔上限</span>' + P(ctx, l.perOrder, 22) + '<small>硬上限 ' + fmt(E.HARD_PER_ORDER) + '，只能下调</small></div>' +
        '<div class="inset"><span>每日上限</span>' + P(ctx, l.daily, 22) + '<small>默认 ' + fmt(E.DEFAULT_LIMITS.daily) + '</small></div></div></section>';
      html += '<form class="card card--pad es-form" id="esLimForm" novalidate aria-label="修改限额"><h3 class="sec-title">' + ctx.icon('edit') + '修改限额<small>' + (rv ? '复核员改平台默认（没自己设过的同学都用它）' : '只对' + ctx.esc(rName(me())) + '自己下单生效') + '</small></h3>' +
        '<label class="field"><span>单笔上限</span><span class="es-sfx"><input class="input" id="esPer" data-k="es-per" data-keep="no" inputmode="decimal" autocomplete="off" value="' + ctx.esc(f.perOrder) + '"' + (f.err.perOrder ? ' aria-invalid="true"' : '') + '><em>积分</em></span></label>' +
        (f.err.perOrder ? '<div class="es-err">' + ctx.icon('alert') + ctx.esc(f.err.perOrder) + '</div>' : '<div class="es-help">不超过 50.00（题设「单笔 50」在沙盒中只对应 50.00 虚拟积分）；等于上限可通过，超过 0.01 即拦截</div>') +
        '<label class="field"><span>每日上限</span><span class="es-sfx"><input class="input" id="esDaily" data-k="es-daily" data-keep="no" inputmode="decimal" autocomplete="off" value="' + ctx.esc(f.daily) + '"' + (f.err.daily ? ' aria-invalid="true"' : '') + '><em>积分</em></span></label>' +
        (f.err.daily ? '<div class="es-err">' + ctx.icon('alert') + ctx.esc(f.err.daily) + '</div>' : '<div class="es-help">按北京时间自然日、按自己作为委托人的下单日期统计</div>') +
        '<button type="submit" hidden aria-hidden="true" tabindex="-1"></button></form>' +
        '<div class="chips es-scen" aria-label="演示预填（只填表，保存才生效）"><span class="muted">演示预填</span>' +
        '<button type="button" class="chip chip--line" data-act="escrow:limits-fill" data-per="50.01" data-daily="80.00">单笔 50.01（应报错）</button>' +
        '<button type="button" class="chip chip--line" data-act="escrow:limits-fill" data-per="40" data-daily="60">单笔 40 · 每日 60</button>' +
        '<button type="button" class="chip chip--line" data-act="escrow:limits-fill" data-per="50.00" data-daily="80.00">恢复默认 50 · 80</button></div>';
      html += quotaCard(ctx, s, now, false);
      html += '<div class="note es-rule-note">' + ctx.icon('info') + '<span><b>额度口径：</b>已放款与仍冻结的订单占用额度，已退款释放原下单日额度；今日剩余 = max(0, 上限 − 占用)。修改只约束之后的新单，不追溯改账；拒单不改变资金或额度。</span></div>';
      return {
        title: '限额设置', back: '/escrow', tab: null, tag: true, html: html,
        bar: '<button type="button" class="btn btn--primary btn--lg btn--block" data-act="escrow:limits-save" data-busy="limits">' + ctx.icon('check') + '保存并回读</button>'
      };
    },
    actions: ACTIONS,
    onChange: function (ctx, el) {
      var k = el.getAttribute && el.getAttribute('data-k');
      if (!ui.lim) return;
      if (k === 'es-per') { ui.lim.perOrder = el.value; ui.lim.dirty = true; delete ui.lim.err.perOrder; }
      else if (k === 'es-daily') { ui.lim.daily = el.value; ui.lim.dirty = true; delete ui.lim.err.daily; }
    },
    onSubmit: function (ctx, form) { if (form.id === 'esLimForm') doSaveLimits(ctx); else if (form.id === 'esRvForm') rvSubmit(ctx); },
    mount: function (ctx) { mountCommon(ctx, 'limits'); }
  });

  /* ================= 动作（五个页面共用） ================= */
  var defs = {
    // 切换账号：换成另一位同学（或复核员）的真实账号，担保台随之换成 TA 的余额与订单（三机演示台里只换这一部手机）
    'escrow:switch': function (ctx, el) {
      var to = el.getAttribute('data-to');
      if (!TT.switchAccount) return;
      if (to) TT.switchAccount(to, location.hash);
      else TT.pickAccount(ctx, { reviewer: true }).then(function (id) { if (id) TT.switchAccount(id, location.hash); });
    },
    'escrow:filter': function (ctx, el) { ui.filter = el.getAttribute('data-filter'); persistUi(); refresh(); },
    'escrow:new': function (ctx) {
      if (isRv()) { ctx.toast('人工复核员不能下单，请切换到同学账号', 'info'); return; }
      ui.formErr = {}; ui.createReq = uid(); ctx.go('/escrow/new');
    },
    'escrow:scenario': function (ctx, el) {
      var sc = SCENARIOS.filter(function (x) { return x.key === el.getAttribute('data-key'); })[0];
      if (!sc) return;
      ui.draft = { title: sc.title, amount: sc.amount, timeoutSec: sc.timeoutSec }; ui.formErr = {};
      ui.aiFill.source = null; ui.aiFill.notes = []; ui.aiFill.err = '';
      refresh();
      ctx.toast('已预填场景 ' + sc.key + '（只填表，不动账）', 'info');
    },
    'escrow:timeout': function (ctx, el) { ui.draft.timeoutSec = Number(el.getAttribute('data-sec')); delete ui.formErr.timeoutSec; refresh(); },
    'escrow:create': function (ctx) { doCreate(ctx); },
    'escrow:ask': function (ctx) { openChat(ctx); },
    'escrow:ai-brief': function (ctx, el) { aiBrief(ctx, el.getAttribute('data-id')); },
    'escrow:ai-brief-clear': function (ctx, el) { var st = briefState(el.getAttribute('data-id')); st.image = null; st.imgInfo = ''; st.err = ''; refresh(); },
    'escrow:ai-quote': function (ctx, el) {
      var id = el.getAttribute('data-id'), st = ui.brief[id], r = ui.review[id];
      if (!st || !st.brief || !r) return;
      var head = r.reason.trim(), quote = '参考 AI 复核参谋：' + st.brief.summary;
      r.reason = Array.from((head ? head + '\n' : '') + quote).slice(0, E.MAX_REASON).join('');
      delete r.err.reason;
      refresh();
      var ta = document.getElementById('esReason');
      if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
      ctx.toast('已引用到处理理由，请人工核对修改；去向仍需你明确选择', 'info');
    },
    'escrow:accept': function (ctx, el) {
      var id = el.getAttribute('data-id');
      act(ctx, { type: 'accept', actor: me(), orderId: id }, 'accept:' + id, '已用' + rName(me()) + '的账号接单，开始配送（不动账）');
    },
    'escrow:deliver': function (ctx, el) {
      var id = el.getAttribute('data-id'), o = S.snapshot && S.snapshot.orders[id];
      act(ctx, { type: 'deliver', actor: me(), orderId: id }, 'deliver:' + id, '已标记送达，等待' + (o ? rName(o.client) : '委托人') + '确认（不动账）');
    },
    'escrow:confirm': function (ctx, el) {
      var s = S.snapshot, o = s && s.orders[el.getAttribute('data-id')];
      if (!o) return;
      ctx.confirm({
        title: '确认收到并放款？',
        html: '将从订单 <b>' + ctx.esc(o.no) + '</b> 的冻结中放款给 <b>' + ctx.esc(rName(o.runner)) + '（跑腿人）</b>：<div class="es-confirm-amt">' + fmt(o.amount) + '<small> 积分</small></div><div class="es-confirm-sub">放款后订单进入终态「已放款」，不可撤销、不会再次结算。</div>',
        ok: '确认放款'
      }).then(function (yes) {
        if (yes) act(ctx, { type: 'confirm', actor: me(), orderId: o.id }, 'confirm:' + o.id, '已放款 ' + fmt(o.amount) + ' 积分给' + rName(o.runner)).then(function (res) {
          if (res && res.ok && !res.duplicate) setTimeout(function () { ctx.motion.burst(document.querySelector('.es-flow > .es-flow__acct:last-child b')); }, 450);
        });
      });
    },
    'escrow:dispute': function (ctx, el) {
      var s = S.snapshot, o = s && s.orders[el.getAttribute('data-id')];
      if (!o) return;
      var role = me();
      ctx.sheet({
        title: '发起争议 · ' + o.no,
        html: '<div class="note note--amber">' + ctx.icon('lock') + '<span>提交后积分继续冻结 <b>' + fmt(o.amount) + '</b>，普通确认、超时退回与自动放款全部停用，由人工复核员裁决。</span></div>' +
          '<label class="field"><span>争议原因（必填）</span><textarea class="textarea es-ta" id="esDisputeReason" maxlength="' + E.MAX_REASON + '" placeholder="例如：约定时间已过，尚未收到晚饭。"></textarea></label>' +
          '<div class="es-err" id="esDisputeErr" hidden></div>' +
          '<div class="chips es-fills">' + DISPUTE_FILLS.map(function (t, i) { return '<button type="button" class="chip chip--line" data-act="escrow:fill-dispute" data-i="' + i + '">' + ctx.esc(t) + '</button>'; }).join('') + '</div>' +
          '<div class="es-help">以' + ctx.esc(rFull(role, o)) + '的账号提交；内容按纯文本保存。</div>',
        actions: [{ label: '取消', value: 'no', tone: 'outline' }, { label: '提交争议', value: 'yes', tone: 'primary' }],
        collect: function (wrap, v) {
          if (v !== 'yes') return null;
          var ta = wrap.querySelector('#esDisputeReason'), er = wrap.querySelector('#esDisputeErr');
          if (!ta.value.trim()) { er.hidden = false; er.innerHTML = ctx.icon('alert') + '请填写争议原因'; ta.setAttribute('aria-invalid', 'true'); ta.focus(); return false; }
          return { reason: ta.value };
        }
      }).then(function (v) {
        if (!v || !v.reason) return;
        act(ctx, { type: 'dispute', actor: role, orderId: o.id, reason: v.reason }, 'dispute:' + o.id, '已提交争议，积分继续冻结，等待人工复核');
      });
    },
    'escrow:fill-dispute': function (ctx, el) {
      var ta = document.getElementById('esDisputeReason');
      if (!ta) return;
      ta.value = DISPUTE_FILLS[Number(el.getAttribute('data-i'))] || '';
      ta.removeAttribute('aria-invalid');
      var er = document.getElementById('esDisputeErr'); if (er) er.hidden = true;
      ta.focus();
    },
    'escrow:fill-review': function (ctx, el) {
      var r = ui.review[el.getAttribute('data-id')];
      if (!r) return;
      r.reason = REVIEW_FILLS[Number(el.getAttribute('data-i'))] || '';
      delete r.err.reason;
      refresh();
    },
    'escrow:resolve': function (ctx, el) { doResolve(ctx, el.getAttribute('data-id')); },
    'escrow:recheck': function (ctx) {
      if (ui.busy.recheck) return;
      ui.busy.recheck = true; markBusy();
      // 重新从存储读取最新快照并补处理到期单，再从期初独立重放对账
      S.transact({ type: 'tick', round: S.snapshot ? S.snapshot.round : undefined }).then(function (res) {
        ui.busy.recheck = false;
        ui.lastCheckAt = Date.now();
        announceSettled(ctx, res);
        var rep = S.snapshot ? E.reconcile(S.snapshot) : null;
        refresh();
        if (rep) ctx.toast(rep.ok ? '重新核对完成：对平，差额 0.00' : '重新核对完成：发现 ' + rep.issues.length + ' 项异常', rep.ok ? 'ok' : 'error');
      });
    },
    'escrow:limits-fill': function (ctx, el) {
      var s = S.snapshot; if (!s) return;
      var f = limInit(s);
      f.perOrder = el.getAttribute('data-per'); f.daily = el.getAttribute('data-daily'); f.err = {}; f.dirty = true;
      refresh();
      ctx.toast('已填入表单，点「保存并回读」才生效', 'info');
    },
    'escrow:limits-save': function (ctx) { doSaveLimits(ctx); },
    'escrow:diagram': function (ctx) {
      ctx.sheet({
        title: '订单状态流转图',
        html: '<div class="es-diagram"><img src="' + DIAGRAM + '" alt="订单状态流转图：角色、触发条件、分支、资金去向与两个终态" width="760" height="428"></div>' +
          '<div class="hint es-mt8">' + ctx.icon('info') + '左右滑动查看；未列出的转换一律拒绝</div>',
        actions: [{ label: '知道了', value: 'ok', tone: 'primary' }]
      });
    },
    'escrow:reset': function (ctx) {
      ctx.confirm({
        title: '重置担保台？',
        html: '开始新的一轮担保台：进行中订单冻结的积分<b>原路退回各自的委托人</b>（记进真实账本），再清空担保台的互助单、流水与限额设置，旧计时器全部失效。<div class="es-confirm-sub">同学的余额不会被改回开户额；互助单、借送记录不受影响。要把全校账本恢复到开户状态，请用三机演示台的「重置演示」。取消不会改变任何数据。</div>',
        ok: '确认重置', tone: 'danger'
      }).then(function (yes) {
        if (!yes) return;
        resetEscrow().then(function (res) {
          if (res && res.ok === false) return ctx.toast(res.error.message, 'error');
          ctx.toast('已重置为新一轮担保台（第 ' + (S.snapshot ? S.snapshot.roundNo : 1) + ' 轮）', 'ok');
          if (location.hash === '#/escrow') refresh(); else ctx.go('/escrow');
        });
      });
    },
    'escrow:export': function () {
      var blob = new Blob([S.rawText()], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'tuntun-escrow-raw-' + Date.now() + '.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    }
  };
  Object.keys(defs).forEach(function (k) { ACTIONS[k] = defs[k]; });

  // 新建页：跑腿费输入只做局部预览更新；标题直接写入草稿
  function draftInput(ctx, el) {
    var k = el.getAttribute && el.getAttribute('data-k');
    if (k === 'es-title') { ui.draft.title = el.value; if (ui.formErr.title) { delete ui.formErr.title; } }
    else if (k === 'es-amount') { ui.draft.amount = el.value; delete ui.formErr.amount; refreshNewPreview(ctx); }
    else if (k === 'es-ai-text') { ui.aiFill.text = el.value; if (ui.aiFill.err) ui.aiFill.err = ''; }
  }

  /* ---------- 复核员登录：平台管理员账号（真实密码校验，登录后会话在服务端） ---------- */
  function rvSubmit(ctx) {
    var id = (document.getElementById('esRvId') || {}).value || '', pw = (document.getElementById('esRvPw') || {}).value || '';
    if (!id.trim() || !pw) { ui.rvErr = '请填写管理员账号和密码'; refresh(); return; }
    if (ui.busy.rvlogin) return;
    ui.busy.rvlogin = true; markBusy();
    fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ id: id.trim(), password: pw, admin: true }) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: '登录服务异常' }; }); }, function () { return { ok: false, error: '连接服务端失败' }; })
      .then(function (r) {
        ui.busy.rvlogin = false; markBusy();
        if (!r.ok) { ui.rvErr = r.error || '登录失败'; refresh(); return; }
        ui.rvErr = '';
        var pwEl = document.getElementById('esRvPw'); if (pwEl) pwEl.value = '';
        ctx.toast('已用管理员账号登录，可以裁决争议', 'ok');
        S.refresh();
      });
  }

  /* ---------- 重置（全局「重置演示数据」菜单也会调用） ---------- */
  function resetEscrow() {
    ui.filter = 'all'; ui.draft = copy(DEFAULT_DRAFT); ui.formErr = {}; ui.createReq = uid();
    ui.review = {}; ui.lim = null; ui.busy = {}; ui.lastCheckAt = null;
    ui.aiFill = { text: '', notes: [], source: null, err: '', pending: false }; ui.brief = {};
    if (chat.ctl) try { chat.ctl.abort(); } catch (e) { /* 已结束 */ }
    chat.msgs = []; chat.busy = false; chat.ctl = null;
    try { TT.ctx.save('escrow/ui', { filter: 'all' }); } catch (e) { /* 偏好丢失可接受 */ }
    return S.reset();
  }
  window.TTEscrowReset = function () { return resetEscrow(); };
})(typeof window !== 'undefined' ? window : this);
