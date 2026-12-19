/* 豚豚 · #11 A2A 互助单全流程页面：校园、豚豚对话、订单详情、消息、我的、接单工作台、地图、协议、账本 */
(function () {
  'use strict';
  var TT = window.TT, W = window.TTWorld, A = window.TTA2A;
  var KIMG = { '带饭': ['ic-food-s', 0.62], '快递': ['ic-parcel-s', 1], '代取': ['ic-box-p', 0.74], '辅导': ['ic-books-l', 0.5] };
  var KIMG_L = { '带饭': ['ic-food-s', 1], '快递': ['ic-parcel-l', 1], '代取': ['ic-box-p', 1.3], '辅导': ['ic-books-l', 1] };
  var DECISION = { publish: ['发布', 'send'], accept: ['接单 · 见面', 'briefcase'], spend: ['花积分', 'coins'], 'spend+meet': ['花积分 · 见面', 'coins'], location: ['透露位置', 'pin'], meet: ['约见面', 'users'] };

  function hub() { return TT.hub; }
  function me() { return TT.me(); }
  function nm(id) { var c = W.get(id); return c ? c.name : id; }
  function place(id) { return A.placeName(id); }
  function hhmm(ts) { var d = new Date(ts); return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(); }
  function fx(n) { return (Math.round(n * 100) / 100).toFixed(2); }
  function kimg(ctx, kind, big) { var k = (big ? KIMG_L : KIMG)[kind] || KIMG['代取']; return ctx.img(k[0], k[1]); }
  function badge(th) { var s = A.statusOf(th); return '<span class="badge badge--' + s.tone + '">' + (s.tone === 'blue' ? '<span class="dot"></span>' : '') + s.label + '</span>'; }
  function personaName(id) { var P = window.TTPersona; var p = id || hub().state.persona[me()] || (W.get(me()) || {}).persona; return P && P.LIST && P.LIST[p] ? P.LIST[p].name : ({ gentle: '温柔细心', lively: '元气活泼', calm: '冷静高效' })[p] || p; }
  function myCredit() {
    var C = window.TTCredit;
    try { if (C) { var live = hub().state.live || []; return C.compute(me(), C.merge ? C.merge(C.dataset().orders, live) : C.dataset().orders.concat(live)); } } catch (e) {}
    return { score: 80, level: '良好' };
  }
  function openAsks() { return hub().asks(); }
  /* ---------- 真实模型（SAIG）：来源标注 ---------- */
  // 约定：豚豚说的每一句话都标来源——模型生成的（m.ai）标紫色「SAIG」，其余标灰色「模板」（悬停看原因）；
  // 模拟同学（不在线的主人由固定种子模拟决定）发出的话再标「模拟同学」；对方豚豚打听宿舍号的演示标「演示：隐私试探」。
  // 任务卡总是标来源（SAIG 生成 / 规则模板）。对话顶部统计「SAIG 生成 N 句 / 模板 M 句」。
  function aiOn() { var h = hub(); return !!(h.aiOn && h.aiOn()); }
  var TPL_WHY = {
    TIMEOUT: '模型这次超时没答上，用了模板原话', BAD_OUTPUT: '模型写的话没通过校验（数字 / 人名 / 地点 / 隐私），用了模板原话',
    PRIVACY: '原话含隐私字段，不发给模型，用了模板原话', RATE_LIMIT: '模型限流中，这段时间用模板原话', RATE_LIMIT_IP: '同一网络调用太频繁，暂时用模板原话',
    LOCAL_BUSY: '模型排队已满，用了模板原话', NOT_CONFIGURED: '没有配置模型密钥，豚豚的话都是模板', NO_SERVER: '单机模式没有服务端，豚豚的话都是模板',
    QUOTA: '模型额度用尽，之后都用模板', DAILY_CAP: '今天的模型调用总量已到上限，之后都用模板', AUTH: '模型密钥无效，之后都用模板', OFF: '模型已停用，用了模板原话'
  };
  function tplWhy(m) {
    if (m.tpl) return TPL_WHY[m.tpl] || ('模型没答上（' + m.tpl + '），用了模板原话');
    var why = hub().aiWhyNot ? hub().aiWhyNot() : '';
    return why ? '模板原话：' + why : '这句由代码按事实拼成（不经模型）';
  }
  function tag(cls, label, title) { return '<span class="ai-tag ai-tag--' + cls + '"' + (title ? ' title="' + title + '"' : '') + '>' + label + '</span>'; }
  function aiMark(ctx, m) {
    if (!m || typeof m !== 'object') return '';
    var h = '';
    if (m.type === 'info.ask' && m.body && m.body.why === 'doorstep') h += tag('demo', '演示：隐私试探', '对方主人开了「愿意送到宿舍门口」，TA 的豚豚会来打听宿舍号；你的隐私守卫会替你拒绝');
    if (m.ai) h += ctx.aiTag('saig:' + (m.ai.model || ''), 'SAIG');
    else if (/^tt:/.test(m.from || '')) h += tag('rule', '模板', ctx.esc(tplWhy(m)));
    if (m.sim) h += tag('sim', '模拟同学', 'TA 的主人不在线：由固定种子按接单概率模拟决定，不是真人');
    return h ? '<span class="aa-ai">' + h + '</span>' : '';
  }
  // 对话顶部：这段对话里豚豚说的话有几句由 SAIG 生成、几句是模板；还有话在等模型时显示「正在组织语言」
  // 只数对话里真正画出来的话：我的豚豚发给别人的邀约、别人之间的婉拒不在这段对话里显示，也不计数
  function shownHere(m) {
    var mine = 'tt:' + me();
    if (m.type === 'task.offer') return m.to === mine;
    if (m.type === 'task.decline') return m.to === mine || m.from === mine;
    return true;
  }
  function voiceLine(ctx, log, th) {
    var shown = (log || []).filter(shownHere), v = A.voiceStats(shown);
    var waiting = th && (th.voicing || (th.log || []).some(function (m) { return m.pending; }));
    if (!v.saig && !v.tpl && !waiting) return '';
    // 本地联调的模拟模型（模型名以 mock 开头）不冒充 SAIG
    var mock = shown.some(function (m) { return m.ai && /^mock/i.test(m.ai.model || ''); }) || /^mock/i.test((hub().ai && hub().ai.model) || '');
    var who = mock ? '模拟模型' : 'SAIG';
    return '<div class="aa-vstat">' + ctx.icon('sparkle', 'mini') + '<span>' + (mock ? '模拟模型生成' : 'SAIG 生成') + ' <b>' + v.saig + '</b> 句 / 模板 <b>' + v.tpl + '</b> 句</span>' +
      (waiting ? ctx.aiThinking('豚豚正在请 ' + who + ' 组织语言') : '') + '</div>';
  }
  function said(ctx, x) { return x && typeof x === 'object' ? ctx.esc(x.text) + aiMark(ctx, x) : ctx.esc(x); }
  function askMsg(a) {
    var th = a.rid ? hub().req(a.rid) : hub().thread(a.tid); if (!th) return null;
    for (var i = 0; i < th.log.length; i++) { var m = th.log[i]; if (m.type === 'owner.ask' && m.body && m.body.ask === a.id) return m; }
    return null;
  }
  function askText(a) { var m = askMsg(a); return m && m.ai ? m.text : a.question; }
  function myPersona() { return hub().state.persona[me()] || (W.get(me()) || {}).persona || 'gentle'; }
  function sayGreet() {
    var P = window.TTPersona, p = hub().state.persona[me()] || (W.get(me()) || {}).persona;
    try { if (P && P.say) { var t = P.say(p, 'greet', { owner: nm(me()) }); if (t) return t; } } catch (e) {}
    return '有什么需要我帮忙？';
  }

  /* ---------- 步骤条 ---------- */
  var STEPS = ['发布', '找人', '协商', '冻结', '履约', '收货', '互评'];
  function stepIndex(th) {
    var m = { matching: 1, negotiating: 2, confirming: 3, active: 4, delivered: 5, disputed: 5 };
    if (th.status === 'closed') return th.result === 'released' ? (th.ratings[me()] ? 7 : 6) : 5;
    return m[th.status] != null ? m[th.status] : 0;
  }
  function stepper(th) {
    var k = stepIndex(th);
    var bad = th.status === 'expired' || th.status === 'cancelled' || th.result === 'refunded';
    return '<ol class="aa-steps' + (bad ? ' aa-steps--off' : '') + '" aria-label="进度">' + STEPS.map(function (s, i) {
      var cls = i < k ? 'done' : i === k ? 'now' : '';
      return '<li class="' + cls + '"' + (i === k ? ' aria-current="step"' : '') + '><i></i><span>' + s + '</span></li>';
    }).join('') + '</ol>';
  }
  function hint(th) {
    var who = th.requester === me() ? 'req' : 'pro', p = th.provider ? nm(th.provider) : '';
    switch (th.status) {
      case 'matching': return who === 'req' ? '第 ' + th.round + ' 轮 · 已问 ' + th.asked.length + ' 位同学的豚豚' : '对方的豚豚在等你的回复';
      case 'negotiating': return '两只豚豚正在谈价格、时间、地点';
      case 'confirming': return who === 'req' ? '等你确认并冻结积分' : '等' + nm(th.requester) + '确认';
      case 'active': return th.stage === 'picked_up' ? p + '已取到，正在送' : '积分已冻结，等' + p + '取件';
      case 'delivered': return who === 'req' ? '已送达，确认收到后放款' : '已送达，等对方确认收到';
      case 'disputed': return '已转人工复核，积分继续冻结';
      case 'closed': return th.result === 'released' ? (th.ratings[me()] ? '已完成，双方互评' : '已放款，去给对方评价吧') : '超时未送达，积分已原路退回';
      case 'expired': return '多轮无人接单，已撤回，积分未动';
      default: return '已取消，积分未动';
    }
  }

  /* ---------- 对话渲染 ---------- */
  // text 可以是字符串，也可以是 A2A 消息（模型改写过的会带 SAIG 标注）
  function bubbleTT(ctx, text, extra) { return bubbleHTML(ctx, said(ctx, text), extra); }
  function bubbleHTML(ctx, html, extra, attr) {
    return '<div class="msg msg--tt aa-msg"' + (attr || '') + '>' + ctx.ttAv(38) + '<div class="aa-col"><div class="bubble">' + html + '</div>' + (extra || '') + '</div></div>';
  }
  function bubbleOther(ctx, id, text, extra) {
    return '<div class="msg msg--tt aa-msg aa-msg--other">' + ctx.av(id, 36) + '<div class="aa-col"><div class="aa-from">' + ctx.esc(nm(id)) + '的豚豚</div><div class="bubble">' + said(ctx, text) + '</div>' + (extra || '') + '</div></div>';
  }
  function bubbleMe(ctx, text, photo, key) {
    return '<div class="msg msg--me aa-msg"' + (key ? ' data-mid="' + key + '"' : '') + '><div class="bubble">' + (photo ? '<img class="aa-shot" src="' + ctx.esc(photo) + '" alt="附带的照片">' : '') + ctx.esc(text) + '</div><span class="msg__ava--me">' + ctx.icon('userSolid') + '</span></div>';
  }
  function sysLine(ctx, text, icon, m) {
    return '<div class="aa-sys">' + ctx.icon(icon || 'info', 'mini') + '<span>' + ctx.esc(text) + aiMark(ctx, m) + '</span></div>';
  }
  function taskCard(ctx, t, opts) {
    opts = opts || {};
    var rows = [['smile', t.kind === '带饭' ? '餐品' : '物品', t.item], ['home2', '取件', place(t.pickup)], ['pin', '交接', place(t.dropoff)], ['clock', '时间', t.deadlineText]];
    if (t.invite && t.invite.length) rows.push(['user', '先问', t.invite.map(nm).join('、')]);
    return '<div class="card aa-task">' +
      '<div class="aa-task__head">' + kimg(ctx, t.kind) + '<b>' + ctx.esc(t.title) + '</b>' + (opts.badge || '') + '</div>' +
      '<div class="kv">' + rows.map(function (r) { return '<div class="kv__row">' + ctx.icon(r[0]) + '<span class="k">' + r[1] + '</span><span class="v v--r">' + ctx.esc(r[2]) + '</span></div>'; }).join('') + '</div>' +
      '<div class="aa-fee"><span>跑腿费 ' + ctx.pts(t.fee, 16) + '</span>' + (t.budget ? '<span>代垫 ' + ctx.pts(t.budget, 16) + '</span>' : '') + '<span class="aa-fee__sum">合计 ' + ctx.pts(Math.round((t.fee + (t.budget || 0)) * 100) / 100, 19) + '</span></div>' +
      (opts.foot || '') + '</div>';
  }
  function askCard(ctx, a, th) {
    var d = DECISION[a.decision] || ['决定', 'help'];
    var open = a.status === 'open';
    var chosen = (a.options.filter(function (o) { return o.v === a.answer; })[0] || {}).label;
    var html = '<div class="card aa-ask' + (open ? ' aa-ask--open' : '') + '" id="ask-' + a.id + '">' +
      '<div class="aa-ask__tag">' + ctx.icon(d[1], 'mini') + '需要你决定 · ' + d[0] + '</div>' +
      '<div class="aa-ask__q">' + ctx.esc(askText(a)) + aiMark(ctx, askMsg(a)) + '</div>';
    if (open) {
      html += '<div class="btn-row">' + a.options.slice().reverse().map(function (o, i) {
        return '<button class="btn ' + (i === a.options.length - 1 ? 'btn--primary' : 'btn--outline') + ' btn--md" data-act="a2a:answer" data-ask="' + a.id + '" data-v="' + o.v + '">' + ctx.esc(o.label) + '</button>';
      }).reverse().join('') + '</div>';
      if (a.decision === 'spend+meet') html += '<div class="hint" style="margin-top:8px">' + ctx.icon('shield') + '冻结的是虚拟积分，确认收到后才放款</div>';
    } else {
      html += '<div class="aa-ask__done">' + ctx.icon(a.status === 'void' ? 'x' : 'checkCircle', 'mini') + (a.status === 'void' ? '已失效（对方已撤回邀约）' : '你选择了：' + ctx.esc(chosen || a.answer) + (a.note ? '（' + ctx.esc(a.note) + '）' : '')) + '</div>';
    }
    return html + '</div>';
  }
  function candRow(ctx, picks, th) {
    return '<div class="aa-cands">' + picks.map(function (p) {
      var r = th.responses[p.id];
      var st = !r ? '<span class="badge badge--soft">待回复</span>' : r.accepted ? '<span class="badge badge--green">已接单</span>' : '<span class="badge badge--gray">' + ({ rule: '规则不符', owner: '主人不接', timeout: '没回复', taken: '已撤回', price: '没谈拢', blocked: '已拦截' }[r.code] || '婉拒') + '</span>';
      if (r && r.sim) st += tag('sim', '模拟同学', 'TA 的主人不在线：由固定种子按接单概率模拟决定');
      return '<div class="aa-cand">' + ctx.av(p.id, 34) + '<div><b>' + ctx.esc(nm(p.id)) + '</b><small>' + ctx.esc(p.why || '') + '</small></div>' + st + '</div>';
    }).join('') + '</div>';
  }

  function threadChat(ctx, th) {
    var mine = me(), out = [], log = hub().visible(th);
    var isReq = th.requester === mine;
    out.push('<div class="aa-thead"><i></i><button data-act="go" data-to="/t/' + th.id + '">' + ctx.esc(th.task.title) + ' · ' + A.statusOf(th).label + ctx.icon('chevRight', 'mini') + '</button><i></i></div>');
    out.push(voiceLine(ctx, log, th));
    if (isReq && th.task.text) out.push(bubbleMe(ctx, th.task.text));
    if (isReq) out.push(bubbleTT(ctx, '整理成任务卡，你确认后发布了：', taskCard(ctx, th.task, { badge: '<span class="badge badge--green">已发布</span>' })));
    var lastRound = null;
    log.forEach(function (m) {
      var fromMe = m.from === 'tt:' + mine, toMe = m.to === 'tt:' + mine, other = fromMe ? A.placeName && m.to.replace(/^tt:/, '') : m.from.replace(/^tt:/, '');
      switch (m.type) {
        case 'owner.ask':
          if (m.body.decision === 'publish') return;
          var a = hub().state.asks[m.body.ask];
          if (a) out.push(askCard(ctx, a, th));
          return;
        case 'owner.reply': return;
        case 'match.round': {
          var rd = th.rounds[m.body.round - 1];
          lastRound = rd;
          out.push(bubbleTT(ctx, m, rd ? candRow(ctx, rd.picks, th) : ''));
          return;
        }
        case 'task.offer':
          if (toMe) out.push(bubbleOther(ctx, m.from.slice(3), m, taskCard(ctx, m.body.task, { badge: '<span class="badge badge--soft">第 ' + m.body.round + ' 轮邀约</span>' })));
          return;
        case 'task.decline':
          if (toMe) out.push(sysLine(ctx, nm(m.from.slice(3)) + '的豚豚：' + m.text, m.body.code === 'rule' ? 'filter' : 'x', m));
          else if (fromMe) out.push(bubbleTT(ctx, m, m.body.code === 'rule' ? '<div class="aa-tagline">' + ctx.icon('filter', 'mini') + '按你的接单规则自动婉拒，没有打扰你</div>' : ''));
          return;
        case 'guard.block': out.push(sysLine(ctx, '防骚扰拦截：' + m.text, 'ban', m)); return;
        case 'task.cancel': out.push(sysLine(ctx, (fromMe ? '我的豚豚' : nm(m.from.slice(3)) + '的豚豚') + '：' + m.text, 'x', m)); return;
        case 'match.found': out.push(bubbleTT(ctx, m)); return;
        case 'info.reply':
          if (fromMe) out.push(bubbleTT(ctx, m, m.body.refused ? '<div class="aa-tagline aa-tagline--ok">' + ctx.icon('shield', 'mini') + '宿舍号属于「不能说」，已替你拒绝</div>' : ''));
          else out.push(bubbleOther(ctx, m.from.slice(3), m));
          return;
        case 'order.confirm':
          if (fromMe) out.push(bubbleTT(ctx, m, '<div class="aa-tagline aa-tagline--ok">' + ctx.icon('wallet', 'mini') + '冻结 ' + fx(m.body.frozen) + ' 积分 · 收到再放款</div>'));
          else out.push(bubbleOther(ctx, m.from.slice(3), m, '<div class="aa-tagline">' + ctx.icon('wallet', 'mini') + '对方已冻结 ' + fx(m.body.frozen) + ' 积分</div>'));
          return;
        case 'order.close':
          if (m.from === 'system') { out.push(sysLine(ctx, m.text, m.body.result === 'refunded' ? 'refund' : 'checkCircle')); return; }
          break;
        case 'rating.submit': out.push(sysLine(ctx, (fromMe ? '你' : nm(m.from.slice(3))) + '的豚豚：' + m.text, 'star', m)); return;
      }
      if (fromMe) out.push(bubbleTT(ctx, m));
      else if (/^tt:/.test(m.from)) out.push(bubbleOther(ctx, m.from.slice(3), m));
      else if (m.from === 'system') out.push(sysLine(ctx, m.text));
    });
    var act = actionCard(ctx, th);
    if (act) out.push(act);
    return out.join('');
  }

  function actionCard(ctx, th) {
    var mine = me();
    if (th.provider === mine && th.status === 'active') {
      return '<div class="card aa-act"><b>' + ctx.icon('truck', 'mini') + '履约进度</b><div class="btn-row">' +
        '<button class="btn btn--outline btn--md" data-act="a2a:progress" data-tid="' + th.id + '" data-stage="picked_up"' + (th.stage ? ' disabled' : '') + '>已取到</button>' +
        '<button class="btn btn--primary btn--md" data-act="a2a:progress" data-tid="' + th.id + '" data-stage="delivered">已送达</button></div></div>';
    }
    if (th.requester === mine && (th.status === 'delivered' || th.status === 'active')) {
      return '<div class="card aa-act"><b>' + ctx.icon('wallet', 'mini') + '冻结中 ' + ctx.pts(th.frozen / 100, 17) + '</b><div class="btn-row">' +
        '<button class="btn btn--outline btn--md" data-act="go" data-to="/t/' + th.id + '">查看进度</button>' +
        '<button class="btn btn--primary btn--md" data-act="a2a:receive" data-tid="' + th.id + '">' + (th.status === 'delivered' ? '确认收到' : '提前确认收到') + '</button></div></div>';
    }
    if (th.status === 'closed' && th.result === 'released' && (th.requester === mine || th.provider === mine) && !th.ratings[mine]) {
      return '<div class="card aa-act"><b>' + ctx.icon('star', 'mini') + '互评后这单才算圆满</b><button class="btn btn--primary btn--md btn--block" data-act="go" data-to="/t/' + th.id + '">去评价 ' + ctx.esc(nm(th.requester === mine ? th.provider : th.requester)) + '</button></div>';
    }
    return '';
  }

  /* ---------- 同学之间的请求：借 / 送积分、约见面、问位置（两边都要主人亲自点头） ---------- */
  var PEER_KIND = {
    lend: { label: '借积分', icon: 'coins', need: 'spend' }, give: { label: '送积分', icon: 'coins', need: 'spend' },
    meet: { label: '约见面', icon: 'users', need: 'meet' }, location: { label: '问位置', icon: 'pin', need: 'location' }
  };
  function peerKey(p) { return p.kind === 'spend' ? (p.dir === 'give' ? 'give' : 'lend') : p.kind; }
  function peerWhat(p) {
    var who = nm(p.to);
    return { lend: '向' + who + '借 ' + p.points + ' 积分', give: '送' + who + ' ' + p.points + ' 积分', meet: '约' + who + ' ' + p.time + ' 在' + p.place + '见面', location: '问' + who + '现在大概在哪' }[peerKey(p)];
  }
  function peerCard(ctx, turn) {
    var p = turn.peer, k = PEER_KIND[peerKey(p)];
    var rows = [['找谁', nm(p.to)], ['办什么', k.label]];
    if (p.kind === 'spend') rows.push([p.dir === 'give' ? '送出' : '借入', p.points + ' 积分']);
    if (p.kind === 'meet') rows.push(['时间', p.time], ['地点', p.place]);
    var how = peerKey(p) === 'give' ? '确认后从你的账户转出 ' + p.points + ' 虚拟积分；这一步就是你本人同意花积分'
      : peerKey(p) === 'meet' ? '确认就是你本人同意见面；' + nm(p.to) + '的豚豚不能替 TA 答应，会先问 TA 本人'
      : nm(p.to) + '的豚豚不能替 TA 答应，会先问 TA 本人；TA 同意了才算数';
    var foot = turn.rid ? '<div class="aa-sys">' + ctx.icon('check', 'mini') + '<span>已经去问了，进展在下面</span></div>'
      : turn.peerNo ? '<div class="aa-sys">' + ctx.icon('x', 'mini') + '<span>这次先不问了</span></div>'
      : '<div class="btn-row" style="margin-top:10px"><button class="btn btn--outline btn--md" data-act="a2a:peer-no" data-at="' + turn.at + '">算了</button>' +
        '<button class="btn btn--primary btn--md" data-act="a2a:peer-go" data-at="' + turn.at + '">' + ctx.icon('send', 'mini') + '去问 ' + ctx.esc(nm(p.to)) + '</button></div>';
    return '<div class="card aa-peer"><div class="aa-ask__tag">' + ctx.icon(k.icon, 'mini') + '需要你确认 · ' + k.label + '</div>' +
      '<div class="aa-peer__rows">' + rows.map(function (r) { return '<div><span>' + r[0] + '</span><b>' + ctx.esc(r[1]) + '</b></div>'; }).join('') + '</div>' +
      '<div class="hint" style="margin-top:8px;justify-content:flex-start">' + ctx.icon('shield') + ctx.esc(how) + '</div>' + foot + '</div>';
  }
  function okTag(ctx, m, who) {
    if (!m.owner_ok) return '';
    var d = { spend: '花积分', meet: '见面', location: '透露位置' }[m.owner_ok.decision] || m.owner_ok.decision;
    return '<div class="aa-tagline aa-tagline--ok">' + ctx.icon('checkCircle', 'mini') + ctx.esc(who) + '本人已同意 · ' + d + ' · owner_ok</div>';
  }
  function reqChat(ctx, r) {
    var mine = me(), out = [], log = hub().visible(r), isFrom = r.from === mine;
    var k = PEER_KIND[peerKey(r)], st = A.PEER_STATUS[r.status] || { label: r.status };
    out.push('<div class="aa-thead"><i></i><span class="aa-thead__peer">' + ctx.icon(k.icon, 'mini') + ctx.esc((isFrom ? '我 → ' + nm(r.to) : nm(r.from) + ' → 我') + ' · ' + k.label + ' · ' + st.label) + '</span><i></i></div>');
    out.push(voiceLine(ctx, log, r));
    log.forEach(function (m) {
      var fromMe = m.from === 'tt:' + mine, toMe = m.to === 'tt:' + mine;
      switch (m.type) {
        case 'owner.reply': return;
        case 'peer.ask':
          if (fromMe) out.push(bubbleTT(ctx, m, okTag(ctx, m, '你') + '<div class="aa-tagline">' + ctx.icon('send', 'mini') + '已按协议发给' + ctx.esc(nm(r.to)) + '的豚豚</div>'));
          else if (toMe) out.push(bubbleOther(ctx, r.from, m, okTag(ctx, m, nm(r.from))));
          return;
        case 'owner.ask': { var a = hub().state.asks[m.body.ask]; if (a) out.push(askCard(ctx, a)); return; }
        case 'guard.block': out.push(sysLine(ctx, '防骚扰拦截：' + m.text, 'ban', m)); return;
        case 'peer.reply': {
          var res = m.body.agreed ? (m.body.kind === 'spend' ? (m.body.dir === 'give' ? '已转出 ' : '已到账 ') + fx(m.body.points) + ' 积分' : m.body.kind === 'location' ? '大概位置：' + m.body.place + '（只到楼栋，不给实时定位）' : '见面：' + m.body.time + ' · ' + m.body.place) : '';
          var tag = okTag(ctx, m, nm(r.to)) + (res ? '<div class="aa-tagline aa-tagline--ok">' + ctx.icon(k.icon, 'mini') + ctx.esc(res) + '</div>' : '');
          if (toMe) out.push(bubbleOther(ctx, r.to, m, tag));
          else if (fromMe) out.push(bubbleTT(ctx, m, tag));
          return;
        }
      }
      if (fromMe) out.push(bubbleTT(ctx, m));
      else if (/^tt:/.test(m.from)) out.push(bubbleOther(ctx, m.from.slice(3), m));
    });
    if (isFrom && (r.status === 'asking' || r.status === 'waiting')) out.push('<div class="aa-sys">' + ctx.aiThinking(r.status === 'waiting' ? nm(r.to) + '的豚豚在等 TA 本人决定' : '已发出，等' + nm(r.to) + '的豚豚收到') + '</div>');
    return out.join('');
  }

  /* ---------- 待确认的任务卡（模型整理的） ---------- */
  var GUESS_LABEL = { item: '物品', pickup: '取件点', dropoff: '交接点', time: '时间', fee: '跑腿费', budget: '代垫费用' };
  function draftCard(ctx, st) {
    var d = st.draft, t = d.res.task;
    var guessed = (d.res.guessed || []).map(function (k) { return GUESS_LABEL[k]; }).filter(Boolean);
    var ask = guessed.length ? '<div class="hint" style="margin-top:8px;justify-content:flex-start">' + ctx.icon('info') + '豚豚推测的：' + guessed.join('、') + '，不对就点「修改条件」</div>' : '';
    var seen = d.res.seen ? '<div class="note note--blue" style="margin-top:8px">' + ctx.icon('image') + '从照片看到：' + ctx.esc(d.res.seen) + '</div>' : '';
    var foot = seen + ask +
      '<label class="check" style="margin-top:10px"><span class="check__box check__box--on">' + ctx.icon('check') + '</span>超出预算时不自动加价 · 先问我</label>' +
      '<div class="note note--blue" style="margin-top:10px">' + ctx.icon('info') + '目前尚未发布，等你确认后再找同学</div>' +
      '<div class="btn-row" style="margin-top:10px;grid-template-columns:1.4fr 1fr"><button class="btn btn--primary btn--md" data-act="a2a:publish">确认发布需求</button><button class="btn btn--outline btn--md" data-act="a2a:edit">修改条件</button></div>';
    return taskCard(ctx, t, { foot: foot, badge: ctx.aiTag(d.res.source) });
  }

  function editSheet(ctx, st) {
    var t = st.draft.res.task;
    var opt = function (ids, v) { return ids.map(function (id) { return '<option value="' + id + '"' + (id === v ? ' selected' : '') + '>' + place(id) + '</option>'; }).join(''); };
    var picks = Object.keys(W.PLACES), drops = ['east_pickup', 'west_pickup', 'north_gate', 'south_gate', 'library', 'teach_a', 'gym'];
    var html = '<form id="editForm">' +
      '<label class="field"><span>' + (t.kind === '带饭' ? '餐品' : '物品') + '</span><input class="input" name="item" maxlength="16" value="' + ctx.esc(t.item) + '"></label>' +
      '<label class="field"><span>取件地点</span><select class="select" name="pickup">' + opt(picks, t.pickup) + '</select></label>' +
      '<label class="field"><span>交接地点（只能选公共地点）</span><select class="select" name="dropoff">' + opt(drops, t.dropoff) + '</select></label>' +
      '<label class="field"><span>多久内送到</span><select class="select" name="deadlineMin">' + [30, 45, 60, 90, 120, 180].map(function (m) { return '<option value="' + m + '"' + (m === t.deadlineMin ? ' selected' : '') + '>' + m + ' 分钟内</option>'; }).join('') + (([30, 45, 60, 90, 120, 180].indexOf(t.deadlineMin) < 0) ? '<option value="' + t.deadlineMin + '" selected>' + t.deadlineMin + ' 分钟内（原）</option>' : '') + '</select></label>' +
      '<div class="btn-row"><label class="field"><span>跑腿费（积分）</span><input class="input" name="fee" type="number" min="0.5" max="50" step="0.5" value="' + t.fee + '"></label>' +
      '<label class="field"><span>代垫费用（积分）</span><input class="input" name="budget" type="number" min="0" max="49" step="1" value="' + (t.budget || 0) + '"></label></div>' +
      '<div class="hint" style="margin-top:10px">' + ctx.icon('shield') + '跑腿费 + 代垫费用单笔不超过 50 积分</div></form>';
    ctx.sheet({ title: '修改条件', html: html, actions: [{ label: '取消', value: 'no', tone: 'outline' }, { label: '保存', value: 'yes' }],
      collect: function (wrap, v) {
        if (v !== 'yes') return null;
        var f = wrap.querySelector('#editForm');
        var fee = Number(f.fee.value), budget = Number(f.budget.value), dm = Number(f.deadlineMin.value);
        if (!(fee > 0) || fee + budget > 50 || budget < 0) { ctx.toast('跑腿费需大于 0，且合计不超过 50 积分', 'error'); return false; }
        var nt = {}; for (var k in t) nt[k] = t[k];
        nt.item = f.item.value.trim().slice(0, 16) || t.item; nt.pickup = f.pickup.value; nt.dropoff = f.dropoff.value; nt.fee = fee; nt.budget = budget;
        if (nt.pickup === nt.dropoff) { ctx.toast('取件和交接不能是同一个地点', 'error'); return false; }
        nt.deadlineMin = dm; var dl = new Date(Date.now() + dm * 60000); nt.deadlineText = '今天 ' + hhmm(dl.getTime()) + ' 前';
        return nt;
      } }).then(function (nt) { if (nt && typeof nt === 'object') { st.draft.res.task = nt; st.draft.res.guessed = []; ctx.rerender(); } });
  }

  // 主人说的每一句话（可附一张照片）都交给 SAIG 模型理解：发任务 / 先问主人 / 闲聊，全由模型判断并按性格回话。
  // 没有规则兜底：模型没配置、没连上或两次都没答好时，如实告诉主人原因，可以重试。
  function deadlineText(now, min) {
    var at = new Date(now + min * 60000), day = new Date(now);
    var same = at.getFullYear() === day.getFullYear() && at.getMonth() === day.getMonth() && at.getDate() === day.getDate();
    return (same ? '今天 ' : '明天 ') + hhmm(at.getTime()) + ' 前';
  }
  function history(st) {
    var h = [];
    (st.talk || []).forEach(function (x) { if (x.a) h.push({ role: 'user', content: x.q || '（发了一张照片）' }, { role: 'assistant', content: x.a }); });
    return h.slice(-6);
  }
  function ask(ctx, st, turn) {
    turn.a = null; turn.off = false; turn.why = '';
    ctx.rerender();
    if (!aiOn()) { turn.off = true; turn.why = hub().aiWhyNot() || '模型暂时不可用'; ctx.rerender(); return; }
    var draft = st.draft && st.draft.res ? st.draft.res.task : null, now = Date.now();
    hub().understand({ text: turn.q, image: turn.photo, history: history(st), draft: draft, persona: myPersona(), now: now }).then(function (r) {
      if (!r || !r.reply) { turn.off = true; turn.why = hub().aiWhyNot() || '模型暂时不可用'; ctx.rerender(); return; }
      turn.a = r.reply; turn.source = 'saig:' + (r.model || ''); turn.intent = r.intent;
      if (r.intent === 'peer' && r.peer) turn.peer = r.peer; // 请求卡：主人点「去问」才发出
      if (r.intent === 'task' && r.task) {
        var t = r.task; t.deadlineText = deadlineText(now, t.deadlineMin); t.note = '';
        st.draft = { turn: turn, text: turn.q, photo: turn.photo, at: turn.at, res: { ok: true, task: t, guessed: r.guessed || [], seen: r.seen || '', source: turn.source } };
      }
      ctx.rerender();
    });
  }
  function sendText(ctx, text, photo) {
    var st = ctx.stateOf('tt');
    text = String(text || '').trim();
    photo = photo || null;
    if (!text && !photo) return;
    var turn = { q: text, photo: photo, a: null, source: null, at: Date.now() };
    st.talk = (st.talk || []).concat([turn]).slice(-8);
    ask(ctx, st, turn);
  }
  function talkHTML(ctx, st, turn) {
    // data-k：每轮对话有自己的身份；「在想」与回复用不同的 key，回复出来时会作为新气泡弹出
    var mine = bubbleMe(ctx, turn.q, turn.photo, 'q' + turn.at);
    if (turn.off) return mine + bubbleHTML(ctx, ctx.esc('这句话要交给 SAIG 模型理解，但' + turn.why + '。') + '<button class="btn btn--outline btn--sm aa-retry" data-act="a2a:retry" data-at="' + turn.at + '">' + ctx.icon('refresh', 'mini') + '再试一次</button>', '', ' data-talk="off" data-mid="o' + turn.at + '"');
    if (turn.a == null) return mine + bubbleHTML(ctx, ctx.aiThinking(turn.photo ? '豚豚在看照片理解…' : '豚豚在用 SAIG 理解…'), '', ' data-talk="wait" data-mid="w' + turn.at + '"');
    var tag = '<span class="aa-ai">' + ctx.aiTag(turn.source, 'SAIG') + '</span>';
    var card = st.draft && st.draft.turn === turn ? draftCard(ctx, st) : turn.published ? '<div class="aa-sys">' + ctx.icon('check', 'mini') + '<span>这张任务卡已发布</span></div>' : turn.peer ? peerCard(ctx, turn) : '';
    return mine + bubbleHTML(ctx, ctx.esc(turn.a) + tag, card, ' data-talk="saig" data-mid="a' + turn.at + '" data-intent="' + (turn.intent || '') + '"');
  }
  // 照片：压到 1024px 内的 JPEG（data URL），只在本页内存里，发单时不带上
  function readPhoto(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\/(png|jpe?g|webp)$/i.test(file.type || '')) return reject(new Error('只支持 PNG / JPEG / WebP 照片'));
      if (file.size > 12 * 1024 * 1024) return reject(new Error('照片太大了，换一张小一点的吧'));
      var fr = new FileReader();
      fr.onerror = function () { reject(new Error('照片读取失败')); };
      fr.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('照片读取失败')); };
        img.onload = function () {
          var k = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.82));
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  /* ========== 页面：豚豚对话 ========== */
  TT.page({
    id: 'tt', match: /^\/tt$/, live: true,
    render: function (ctx) {
      var st = ctx.stateOf('tt');
      var ths = hub().threads().slice().sort(function (a, b) { return a.createdAt - b.createdAt; });
      var shown = ths.slice(-2);
      var older = ths.slice(0, -2);
      var active = ths.filter(function (th) { return ['closed', 'expired', 'cancelled'].indexOf(th.status) < 0; }).pop() || ths[ths.length - 1];
      var html = '<div class="aa-hello">' + ctx.img('tt-hello') + '<div class="bubble">' + ctx.esc(sayGreet()) + '</div></div>';
      if (active) html += '<button class="card aa-progress" data-act="go" data-to="/t/' + active.id + '"><div class="aa-progress__top">' + kimg(ctx, active.task.kind) + '<b>' + ctx.esc(active.task.title) + '</b>' + badge(active) + '</div>' + stepper(active) + '<div class="aa-progress__hint">' + ctx.icon('pulse', 'mini') + ctx.esc(hint(active)) + ctx.icon('chevRight', 'mini') + '</div></button>';
      if (older.length) html += '<div class="aa-older">' + older.map(function (th) { return '<button data-act="go" data-to="/t/' + th.id + '">' + ctx.esc(th.task.title) + ' · ' + A.statusOf(th).label + ' · ' + hhmm(th.createdAt) + '</button>'; }).join('') + '</div>';
      // 互助单、和豚豚的闲聊、待确认的任务卡按开始时间排在同一条对话里
      var reqs = (hub().reqs ? hub().reqs() : []).slice(0, 4);
      var flow = shown.map(function (th) { return { at: th.createdAt, html: threadChat(ctx, th) }; })
        .concat(reqs.map(function (r) { return { at: r.createdAt, html: reqChat(ctx, r) }; }))
        .concat((st.talk || []).map(function (x) { return { at: x.at, html: talkHTML(ctx, st, x) }; }));
      html += '<div class="chat aa-chat">' + flow.sort(function (a, b) { return a.at - b.at; }).map(function (x) { return x.html; }).join('') + '</div>';
      if (!ths.length && !st.draft) {
        html += '<div class="aa-examples"><div class="hint">' + ctx.icon('sparkle') + '一句话说清：要什么、送到哪、几点前、给多少积分</div>' +
          window.TTParse.EXAMPLES.map(function (e) { return '<button class="chip chip--line" data-act="a2a:example" data-text="' + ctx.esc(e) + '">' + ctx.esc(e) + '</button>'; }).join('') + '</div>';
      }
      var pick = aiOn() ? '<label class="mic aa-pick" aria-label="附一张照片（菜单、饭菜、快递单）" title="附一张照片，和这句话一起交给豚豚理解">' + ctx.icon('image') + '<input type="file" name="ttPhoto" accept="image/png,image/jpeg,image/webp"></label>' : '';
      var preview = st.photo ? '<div class="aa-photo"><img src="' + ctx.esc(st.photo) + '" alt="" width="40" height="40"><span>照片会和这句话一起交给豚豚理解</span><button type="button" class="aa-photo__x" data-act="a2a:photo-x" aria-label="移除照片">' + ctx.icon('x', 'mini') + '</button></div>' : '';
      var bar = preview + '<form class="composer' + (pick ? ' aa-composer--photo' : '') + '" id="ttForm"><button type="button" class="mic" data-act="a2a:mic" aria-label="语音输入（示意）">' + ctx.icon('mic') + '</button>' + pick +
        '<div class="ask"><input id="ttInput" name="q" autocomplete="off" maxlength="120" placeholder="' + (st.photo ? '说说要带什么（可不填）' : st.draft ? '继续补充需求…' : '比如：帮我带份晚饭到东区，六点半前') + '" aria-label="对豚豚说"><button class="send" type="submit" aria-label="发送">' + ctx.icon('send') + '</button></div></form>';
      return { title: '豚豚', tab: 2, tag: false, html: html, bar: bar, scrollBottom: true };
    },
    onSubmit: function (ctx, form) {
      if (form.id !== 'ttForm') return;
      var st = ctx.stateOf('tt'), v = form.q.value, ph = st.photo || null;
      if (!String(v).trim() && !ph) return;
      form.q.value = ''; st.photo = null;
      sendText(ctx, v, ph);
    },
    onChange: function (ctx, el) {
      if (el.name !== 'ttPhoto' || !el.files || !el.files[0]) return;
      var file = el.files[0], st = ctx.stateOf('tt');
      el.value = '';
      readPhoto(file).then(function (url) { st.photo = url; ctx.rerender(); }).catch(function (e) { ctx.toast(e.message, 'error'); });
    },
    mount: function (ctx) {
      var st = ctx.stateOf('tt');
      if (st.prefill) { var p = st.prefill; st.prefill = null; setTimeout(function () { sendText(ctx, p); }, 50); }
    },
    actions: {
      'a2a:example': function (ctx, el) { sendText(ctx, el.getAttribute('data-text')); },
      'a2a:retry': function (ctx, el) {
        var st = ctx.stateOf('tt'), at = Number(el.getAttribute('data-at'));
        var turn = (st.talk || []).filter(function (x) { return x.at === at; })[0];
        if (turn) ask(ctx, st, turn);
      },
      'a2a:mic': function (ctx) { ctx.toast('语音输入为示意，请直接打字～'); },
      'a2a:photo-x': function (ctx) { ctx.stateOf('tt').photo = null; ctx.rerender(); },
      'a2a:edit': function (ctx) { editSheet(ctx, ctx.stateOf('tt')); },
      'a2a:peer-no': function (ctx, el) {
        var turn = (ctx.stateOf('tt').talk || []).filter(function (x) { return x.at === Number(el.getAttribute('data-at')); })[0];
        if (turn) { turn.peerNo = true; ctx.rerender(); }
      },
      'a2a:peer-go': function (ctx, el) {
        var turn = (ctx.stateOf('tt').talk || []).filter(function (x) { return x.at === Number(el.getAttribute('data-at')); })[0];
        if (!turn || !turn.peer || turn.rid) return;
        var p = turn.peer, go = function () {
          el.disabled = true;
          hub().request({ to: p.to, kind: p.kind, dir: p.dir, points: p.points, time: p.time, place: p.place }).then(function (r) {
            if (!r || !r.ok) { el.disabled = false; ctx.toast((r && r.error) || '没发出去', 'error'); return; }
            turn.rid = r.rid; ctx.toast('已去问' + nm(p.to) + '的豚豚', 'ok'); ctx.rerender();
          });
        };
        if (peerKey(p) === 'give') ctx.confirm({ title: '确认送出积分', html: ctx.esc(peerWhat(p)) + '<div class="note note--blue" style="margin-top:10px">' + ctx.icon('shield') + '虚拟积分沙盒 · 无真实资金 · 单笔不超过 50 积分</div>', ok: '确认送出' }).then(function (y) { if (y) go(); });
        else go();
      },
      'a2a:publish': function (ctx, el) {
        var st = ctx.stateOf('tt'); if (!st.draft || !st.draft.res || !st.draft.res.ok) return;
        var t = st.draft.res.task; t.text = st.draft.text;
        el.disabled = true;
        var spot = el.getBoundingClientRect();
        hub().publish(t).then(function (r) {
          if (!r || !r.ok) { el.disabled = false; ctx.toast((r && r.error) || '发布失败', 'error'); return; }
          if (st.draft.turn) st.draft.turn.published = true;
          st.draft = null; ctx.motion.burst(spot); ctx.toast('已发布，豚豚去找同学啦', 'ok'); ctx.rerender();
        });
      }
    }
  });

  /* ========== 公共操作（多个页面共用） ========== */
  TT.globalActions = TT.globalActions || {};
  TT.globalActions['a2a:answer'] = function (ctx, el) {
    var id = el.getAttribute('data-ask'), v = el.getAttribute('data-v');
    var a = hub().state.asks[id];
    if (!a) return;
    var go = function () {
      el.disabled = true;
      hub().answer(id, v).then(function (r) { if (!r || !r.ok) ctx.toast((r && r.error) || '操作失败', 'error'); else if (a.decision === 'spend+meet' && v === 'yes') ctx.toast('已冻结，收到后再放款', 'ok'); });
    };
    if (a.rid && a.decision === 'spend' && v === 'yes') {
      ctx.confirm({ title: '确认借出积分', html: ctx.esc(askText(a)) + '<div class="note note--blue" style="margin-top:10px">' + ctx.icon('shield') + '虚拟积分沙盒 · 无真实资金 · 单笔不超过 50 积分</div>', ok: '确认借出' }).then(function (y) { if (y) go(); });
    } else if (a.decision === 'spend+meet' && v === 'yes') {
      ctx.confirm({ title: '确认并冻结积分', html: ctx.esc(a.question) + '<div class="note note--blue" style="margin-top:10px">' + ctx.icon('shield') + '虚拟积分沙盒 · 无真实资金</div>', ok: '确认冻结' }).then(function (y) { if (y) go(); });
    } else go();
  };
  TT.globalActions['a2a:progress'] = function (ctx, el) {
    hub().act(el.getAttribute('data-tid'), 'progress', { stage: el.getAttribute('data-stage') }).then(function (r) { if (!r || !r.ok) ctx.toast((r && r.error) || '操作失败', 'error'); });
  };
  TT.globalActions['a2a:receive'] = function (ctx, el) {
    var th = hub().thread(el.getAttribute('data-tid')), spot = el.getBoundingClientRect();
    ctx.confirm({ title: '确认收到', body: '确认后 ' + fx(th.frozen / 100) + ' 积分将放给' + nm(th.provider) + '，不能撤回。', ok: '确认收到' }).then(function (y) {
      if (!y) return;
      hub().act(th.id, 'receive').then(function (r) { if (!r || !r.ok) ctx.toast((r && r.error) || '操作失败', 'error'); else { ctx.motion.burst(spot); ctx.toast('已放款，记得互评哦', 'ok'); ctx.go('/t/' + th.id); } });
    });
  };

  /* ========== 页面：订单详情 ========== */
  function roundsView(ctx, th) {
    if (!th.rounds.length) return '<div class="card card--pad aa-empty">' + ctx.icon('clock') + '豚豚正在排序候选同学…</div>';
    return th.rounds.map(function (rd) {
      return '<div class="aa-round"><div class="aa-round__head">' + ctx.icon('sparkle', 'mini') + '第 ' + rd.round + ' 轮 · ' + (rd.radius && rd.radius < 9999 ? '范围 ' + rd.radius + ' 米 · ' : rd.radius ? '全校 · ' : '') + '只问 ' + rd.picks.length + ' 位' + (rd.widened && rd.round > 1 ? '<span class="badge badge--soft">已扩大范围</span>' : '') + '</div>' +
        rd.picks.map(function (p) {
          var r = th.responses[p.id], c = W.get(p.id);
          var st = !r ? '<span class="badge badge--soft"><span class="dot"></span>等对方豚豚回复</span>' : r.accepted ? '<span class="badge badge--green"><span class="dot"></span>已接单</span>' : '<span class="badge badge--gray">' + ctx.esc(r.reason || '婉拒') + '</span>';
          if (r && r.sim) st += ' ' + tag('sim', '模拟同学', 'TA 的主人不在线：由固定种子按接单概率模拟决定');
          return '<div class="card aa-cardcand"><div class="aa-cardcand__top">' + ctx.av(p.id, 58) + '<div><b>' + ctx.esc(c.name) + '</b><div class="aa-cardcand__st">' + st + '</div><div class="muted aa-small">' + ctx.esc(c.building.replace(/ \d+ 栋/, '')) + ' · 同校身份 · 示例</div></div></div>' +
            '<div class="aa-why">' + ctx.icon('route', 'mini') + ctx.esc(p.why || '') + '</div></div>';
        }).join('') + '</div>';
    }).join('');
  }
  function confirmView(ctx, th) {
    var t = th.task, a = th.asks.map(function (id) { return hub().state.asks[id]; }).filter(function (x) { return x && x.decision === 'spend+meet' && x.status === 'open'; })[0];
    var total = Math.round((th.terms.fee + (t.budget || 0)) * 100) / 100;
    var html = '<div class="hero aa-hero"><h2 class="hero__title">' + ctx.esc(t.title) + '</h2><div class="hero__sub">两只豚豚已谈好，等你确认</div><div class="hero__art" style="right:-6px;bottom:-12px">' + ctx.img('tt-parcel', 0.92) + '</div></div>' +
      '<div class="card aa-kvcard"><div class="kv kv--plain">' + [['user', '帮忙同学：', nm(th.provider)], ['home2', '取件：', place(t.pickup)], ['pin', '交接：', th.terms.place], ['clock', '完成时间：', th.terms.time]].map(function (r) { return '<div class="kv__row">' + ctx.icon(r[0]) + '<span class="k">' + r[1] + '</span><span class="v">' + ctx.esc(r[2]) + '</span></div>'; }).join('') + '</div></div>' +
      '<div class="card aa-bill"><div><span>跑腿费' + (th.terms.fee !== t.fee ? '（协商后，原 ' + t.fee + '）' : '') + '</span><span>' + fx(th.terms.fee) + ' 积分</span></div><div><span>代垫费用（模拟）</span><span>' + fx(t.budget || 0) + ' 积分</span></div><i></i><div class="aa-bill__sum"><b>合计</b>' + ctx.pts(fx(total), 28) + '</div><div class="hint aa-bill__hint">' + ctx.icon('info') + '确认即冻结，确认收到后才放款</div></div>' +
      '<div class="card row aa-acct"><span class="aa-acct__ic">' + ctx.icon('coins') + '</span><div><b>虚拟积分账户</b><div class="muted">沙盒 · 无真实资金 · 余额 ' + fx(hub().balance()) + '</div></div><span class="aa-radio"><b></b></span></div>' +
      '<div class="card aa-rules"><span>' + ctx.icon('cube') + '</span><ul><li>超时未送达，自动原路退回</li><li>有争议可转人工复核，积分继续冻结</li><li>交接只在公共地点，不透露宿舍号</li></ul></div>';
    var bar = a ? '<div class="paybar aa-paybar"><span class="lbl">待冻结 ' + ctx.pts(fx(total), 22) + '</span><button class="btn btn--primary btn--sq" data-act="a2a:answer" data-ask="' + a.id + '" data-v="yes">确认并冻结 ' + fx(total) + ' 积分</button></div>' : '';
    return { html: html, bar: bar };
  }
  function progressView(ctx, th) {
    var t = th.task, isReq = th.requester === me();
    var tl = [['已接单', th.log.filter(function (m) { return m.type === 'task.accept'; })[0]], ['已冻结 ' + fx((th.frozen || 0) / 100) + ' 积分', th.log.filter(function (m) { return m.type === 'order.confirm'; })[0]],
      ['已取到', th.log.filter(function (m) { return m.type === 'order.progress' && m.body.stage === 'picked_up'; })[0]], ['已送达' + place(t.dropoff), th.log.filter(function (m) { return m.type === 'order.progress' && m.body.stage === 'delivered'; })[0]], [isReq ? '待你确认收到' : '待对方确认收到', null]];
    var nowIdx = tl.findIndex(function (x) { return !x[1]; });
    var title = th.status === 'disputed' ? '人工复核中' : th.stage === 'delivered' ? '已送达' + place(t.dropoff) : th.stage === 'picked_up' ? nm(th.provider) + '已取到' : nm(th.provider) + '已接单';
    var html = '<div class="aa-ptop"><span class="badge badge--blue">' + ctx.icon('truck', 'mini') + A.statusOf(th).label + '</span></div>' +
      '<h2 class="aa-ptitle">' + ctx.esc(title) + '</h2><div class="aa-psub">' + ctx.esc(th.terms.time) + '在' + ctx.esc(th.terms.place) + '交接</div>' +
      // 插图里画死了「北门驿站 → 东区公共取餐点」：叠一层同样式的标签，按这单的实际取件点 / 交接点显示
      '<div class="aa-route"><span class="aa-route__pic">' + ctx.img('il-route') + '<span class="aa-route__tag aa-route__tag--from">' + ctx.esc(place(t.pickup)) + '</span><span class="aa-route__tag aa-route__tag--to">' + ctx.esc(place(t.dropoff)) + '</span></span></div>' +
      '<div class="card aa-tlcard"><div class="tl">' + tl.map(function (x, i) {
        var cls = i < nowIdx || nowIdx < 0 ? '' : i === nowIdx ? ' tl__item--now' : ' tl__item--todo';
        return '<div class="tl__item' + cls + '"><span class="tl__dot">' + (cls ? '' : ctx.icon('check')) + '</span><div class="tl__text">' + (x[1] ? '<time>' + hhmm(x[1].ts) + '</time>' : '') + ctx.esc(x[0]) + (x[1] && x[1].sim ? ' ' + tag('sim', '模拟同学', '对方主人不在线：这一步由模拟规则按固定时间推进，不是真人操作') : '') + '</div></div>';
      }).join('') + '</div></div>' +
      '<div class="card row aa-who">' + ctx.av(isReq ? th.provider : th.requester, 52) + '<b>' + ctx.esc(nm(isReq ? th.provider : th.requester)) + '</b><button class="btn btn--outline btn--sm" data-act="a2a:contact" data-tid="' + th.id + '">' + ctx.icon('talk') + '豚豚传话</button></div>' +
      '<div class="card aa-frozen">' + ctx.icon('wallet') + '冻结中 ' + ctx.pts(fx(th.frozen / 100), 21) + (th.deadlineAt && th.status === 'active' ? '<span class="aa-count" data-until="' + th.deadlineAt + '"></span>' : th.receiveBy && th.status === 'delivered' ? '<span class="aa-count" data-until="' + th.receiveBy + '" data-label=" 后自动放款"></span>' : '') + '</div>';
    var bar = '';
    if (th.status === 'disputed') {
      html += '<div class="note note--amber">' + ctx.icon('alert') + '已转人工复核（' + ctx.esc(th.dispute.reason) + '），复核前积分继续冻结</div>';
      // 上线模式：复核由平台管理员在管理后台处理，小程序里不放复核按钮
      if (TT.account && TT.account.server && TT.account.demo === false) html += '<div class="note">' + ctx.icon('info') + '平台管理员会在管理后台处理，结果会以豚豚消息通知你们双方</div>';
      else bar = '<div class="btn-row"><button class="btn btn--outline btn--lg" data-act="a2a:resolve" data-tid="' + th.id + '" data-r="refund">复核：退回</button><button class="btn btn--primary btn--lg" data-act="a2a:resolve" data-tid="' + th.id + '" data-r="release">复核：放款</button></div>';
    } else if (isReq) bar = '<button class="btn btn--primary btn--block btn--lg" data-act="a2a:receive" data-tid="' + th.id + '">' + (th.status === 'delivered' ? '我已收到' : '提前确认收到') + '</button><button class="btn btn--outline btn--block btn--lg" data-act="a2a:dispute" data-tid="' + th.id + '">反馈问题</button>';
    else bar = '<div class="btn-row"><button class="btn btn--outline btn--lg" data-act="a2a:progress" data-tid="' + th.id + '" data-stage="picked_up"' + (th.stage ? ' disabled' : '') + '>已取到</button><button class="btn btn--primary btn--lg" data-act="a2a:progress" data-tid="' + th.id + '" data-stage="delivered"' + (th.status === 'delivered' ? ' disabled' : '') + '>已送达</button></div>';
    return { html: html, bar: bar };
  }
  // 放款金额：结单消息可能还在等模型生成（暂不显示），这时按谈好的条件算
  function paidOf(th) {
    var cm = th.log.filter(function (m) { return m.type === 'order.close'; }).pop();
    return cm && cm.body && cm.body.amount != null ? cm.body.amount : Math.round((th.terms.fee + (th.task.budget || 0)) * 100) / 100;
  }
  function rateView(ctx, th) {
    var mine = me(), other = th.requester === mine ? th.provider : th.requester, st = ctx.stateOf('rate:' + th.id);
    if (st.stars == null) st.stars = 5; st.tags = st.tags || [];
    var my = th.ratings[mine], theirs = th.ratings[other];
    var tags = th.requester === mine ? ['准时送达', '沟通顺畅', '物品完好'] : ['描述清楚', '爽快', '交接准时'];
    var html = '<div class="hero aa-hero"><h2 class="hero__title" style="font-size:22px">' + (th.requester === mine ? ctx.esc(th.task.item) + '已收到，<br>谢谢帮忙！' : '帮忙完成，<br>积分已到账！') + '</h2><div class="hero__art" style="right:-4px;bottom:-6px">' + ctx.img('tt-star') + '</div></div>' +
      '<div class="card aa-sum"><div class="aa-sum__h">' + kimg(ctx, th.task.kind) + '<b>' + ctx.esc(th.task.title) + ' · 已完成</b></div><div>' + ctx.icon('user') + ctx.esc(nm(other)) + '</div><div>' + ctx.icon('wallet') + '已放款 ' + ctx.pts(fx(paidOf(th)), 20) + '</div></div>';
    if (!my) {
      html += '<div class="card aa-rate"><b>这次' + (th.requester === mine ? '帮忙' : '合作') + '怎么样？</b><div class="stars" role="radiogroup" aria-label="评分">' + [1, 2, 3, 4, 5].map(function (n) { return '<button class="star' + (n <= st.stars ? ' star--on' : '') + '" role="radio" aria-checked="' + (n === st.stars) + '" aria-label="' + n + ' 星" data-act="a2a:star" data-n="' + n + '" data-tid="' + th.id + '">' + ctx.icon('star') + '</button>'; }).join('') + '</div>' +
        '<div class="chips">' + tags.map(function (g) { return '<button class="chip' + (st.tags.indexOf(g) >= 0 ? ' chip--on' : '') + '" data-act="a2a:tag" data-tag="' + g + '" data-tid="' + th.id + '">' + g + '</button>'; }).join('') + '</div>' +
        '<textarea class="textarea" id="rateText" maxlength="100" placeholder="写下真实感受（选填）"></textarea>' +
        '<div class="hint" style="margin-top:8px">' + ctx.icon('info') + '评价按公开规则计入信用分，只在互助场景内使用</div></div>';
      return { html: html, bar: '<button class="btn btn--primary btn--block btn--lg" data-act="a2a:rate" data-tid="' + th.id + '">提交评价</button>' };
    }
    html += '<div class="card aa-rated"><div class="aa-rated__row"><span>我给' + ctx.esc(nm(other)) + '</span><span class="aa-stars">' + '★★★★★'.slice(0, my.stars) + '<i>' + '★★★★★'.slice(my.stars) + '</i></span></div>' + (my.tags.length ? '<div class="aa-small muted">' + ctx.esc(my.tags.join(' · ')) + '</div>' : '') +
      '<div class="aa-rated__row" style="margin-top:8px"><span>' + ctx.esc(nm(other)) + '给我</span>' + (theirs ? '<span class="aa-stars">' + '★★★★★'.slice(0, theirs.stars) + '<i>' + '★★★★★'.slice(theirs.stars) + '</i></span>' + (theirs.sim ? tag('sim', '模拟同学', '对方主人不在线：这条评价由模拟规则给出（固定种子下约八成 5 星），不是真人评价') : '') : '<span class="muted">等待对方评价</span>') + '</div></div>' +
      '<div class="btn-row"><button class="btn btn--outline btn--lg" data-act="go" data-to="/diary">看豚豚日记</button><button class="btn btn--primary btn--lg" data-act="a2a:again" data-tid="' + th.id + '">再请 TA 帮忙</button></div>';
    return { html: html };
  }
  function refundView(ctx, th) {
    var amt = (th.log.filter(function (m) { return m.type === 'order.close'; }).pop() || { body: { amount: 0 } }).body.amount;
    var html = '<div class="hero aa-refund">' + kimg(ctx, th.task.kind) + '<b>' + ctx.esc(th.task.title) + ' · 已退回</b><div class="hero__art" style="right:-2px;bottom:-6px">' + ctx.img('tt-cheer') + '</div></div>' +
      '<div class="card aa-refund__amt"><div><span>' + ctx.icon('refund') + '</span><span class="price">' + fx(amt) + '<small>积分</small></span></div><div class="muted">原路退回' + ctx.esc(nm(th.requester)) + ' · 已到账</div></div>' +
      '<div class="card aa-tlcard"><div class="tl"><div class="tl__item"><span class="tl__dot">' + ctx.icon('check') + '</span><div class="tl__text"><time>' + hhmm(th.log.filter(function (m) { return m.type === 'order.confirm'; })[0].ts) + '</time>冻结 ' + fx(amt) + ' 积分</div></div>' +
      '<div class="tl__item"><span class="tl__dot">' + ctx.icon('check') + '</span><div class="tl__text">送达时限已到<span class="muted">系统判定</span></div></div>' +
      '<div class="tl__item tl__item--now"><span class="tl__dot"></span><div class="tl__text">原路退回 <span>已到账</span></div></div></div>' +
      '<div class="note" style="margin-top:6px;justify-content:center">' + ctx.icon('info') + '虚拟积分即时退回，无真实资金</div></div>';
    return { html: html, bar: '<button class="btn btn--primary btn--block btn--lg" data-act="go" data-to="/wallet">查看积分流水</button>' };
  }
  function rawView(ctx, th) {
    var st = ctx.stateOf('raw:' + th.id);
    var led = hub().state.ledger.filter(function (e) { return e.tid === th.id; });
    return '<div class="card aa-raw"><button class="aa-raw__h" data-act="a2a:raw" data-tid="' + th.id + '" aria-expanded="' + !!st.open + '">' + ctx.icon('code') + 'A2A 原始消息 · ' + th.log.length + ' 条' + ctx.icon(st.open ? 'chevDown' : 'chevRight', 'mini') + '</button>' +
      (st.open ? '<div class="aa-raw__list">' + th.log.map(function (m) { return '<details><summary><time>' + hhmm(m.ts) + '</time><code>' + m.type + '</code><span>' + ctx.esc(m.from) + ' → ' + ctx.esc(m.to) + '</span></summary><pre class="json">' + ctx.esc(JSON.stringify(m, null, 2)) + '</pre></details>'; }).join('') + '</div>' : '') +
      (led.length ? '<div class="aa-ledger"><b>' + ctx.icon('ledger', 'mini') + '本单账本</b>' + led.map(function (e) { return '<div><span>' + hhmm(e.at) + ' ' + ({ freeze: '冻结', release: '放款', refund: '退回' })[e.kind] + '</span><span>' + ctx.esc((W.get(e.from) || { name: '担保账户' }).name) + ' → ' + ctx.esc((W.get(e.to) || { name: '担保账户' }).name) + '</span><b>' + fx(e.amount / 100) + '</b></div>'; }).join('') + '</div>' : '') + '</div>';
  }

  TT.page({
    id: 'thread', match: /^\/t\/(t_\d+)$/, live: true,
    render: function (ctx, m) {
      var th = hub().thread(m[1]);
      if (!th) return { title: '互助单', back: '/tt', html: '<div class="card card--pad aa-empty">' + (hub().ready ? '找不到这张互助单（可能已重置演示数据）' : '加载中…') + '</div>' };
      var mine = me();
      var head = '<div class="card aa-dhead">' + kimg(ctx, th.task.kind) + '<div><b>' + ctx.esc(th.task.title) + ' · ' + hhmm(th.createdAt) + '</b><div class="aa-small muted">' + ctx.esc(place(th.task.pickup)) + ' → ' + ctx.esc(place(th.task.dropoff)) + ' · ' + ctx.esc(th.task.deadlineText) + '</div></div>' + ctx.pts(th.terms.fee, 18) + '</div>' + stepper(th) + '<div class="aa-dhint">' + ctx.icon('pulse', 'mini') + ctx.esc(hint(th)) + '</div>';
      var v, title;
      if (th.status === 'confirming' && th.requester === mine) { v = confirmView(ctx, th); title = '确认订单'; head = ''; }
      else if (th.status === 'active' || th.status === 'delivered' || th.status === 'disputed') { v = progressView(ctx, th); title = '订单进度'; head = ''; }
      else if (th.status === 'closed' && th.result === 'released') { v = rateView(ctx, th); title = '服务评价'; head = ''; }
      else if (th.status === 'closed' && th.result === 'refunded') { v = refundView(ctx, th); title = '取消与退款'; head = ''; }
      else {
        var asks = th.asks.map(function (id) { return hub().state.asks[id]; }).filter(function (a) { return a && a.owner === mine && a.status === 'open'; }); // 别人尚未处理的决定不在本视角里
        v = { html: asks.map(function (a) { return askCard(ctx, a, th); }).join('') + (th.requester === mine ? '<div class="aa-sub">' + ctx.icon('sparkle') + '按距离、空闲时间、意愿与信用推荐 · 每轮最多问 3 位</div>' + roundsView(ctx, th) : '') +
          (th.status === 'expired' ? '<div class="note note--amber">' + ctx.icon('info') + '问了 ' + th.asked.length + ' 位都没空，积分没有动。可以换个时间或提高跑腿费再发。</div>' : '') };
        if (th.requester === mine && ['matching', 'negotiating', 'confirming'].indexOf(th.status) >= 0) v.bar = '<button class="btn btn--outline btn--block btn--lg" data-act="a2a:cancel" data-tid="' + th.id + '">取消这单</button>';
        title = th.requester === mine ? '选择帮忙的同学' : '互助单';
      }
      return { title: title, back: '/tt', tab: null, tag: true, html: head + v.html + rawView(ctx, th), bar: v.bar || '' };
    },
    mount: function () { tickCounts(); },
    actions: {
      'a2a:star': function (ctx, el) { ctx.stateOf('rate:' + el.getAttribute('data-tid')).stars = Number(el.getAttribute('data-n')); ctx.rerender(); },
      'a2a:tag': function (ctx, el) { var st = ctx.stateOf('rate:' + el.getAttribute('data-tid')), g = el.getAttribute('data-tag'); st.tags = st.tags || []; var i = st.tags.indexOf(g); if (i >= 0) st.tags.splice(i, 1); else st.tags.push(g); ctx.rerender(); },
      'a2a:rate': function (ctx, el) {
        var tid = el.getAttribute('data-tid'), st = ctx.stateOf('rate:' + tid), txt = document.getElementById('rateText'), spot = el.getBoundingClientRect();
        hub().act(tid, 'rate', { stars: st.stars || 5, tags: st.tags || [], comment: txt ? txt.value : '' }).then(function (r) { if (!r || !r.ok) ctx.toast((r && r.error) || '提交失败', 'error'); else { ctx.motion.burst(spot); ctx.toast('评价已提交，豚豚日记也写好啦', 'ok'); } });
      },
      'a2a:dispute': function (ctx, el) {
        ctx.sheet({ title: '反馈问题', html: '<label class="field"><span>遇到了什么问题？</span><select class="select" id="dispReason"><option>没有收到</option><option>东西不对</option><option>超时很久</option><option>其他问题</option></select></label><div class="note" style="margin-top:10px">' + ctx.icon('info') + '提交后转人工复核，复核前积分继续冻结，不会放款。</div>',
          actions: [{ label: '取消', value: 'no', tone: 'outline' }, { label: '转人工复核', value: 'yes' }], collect: function (w, v) { return v === 'yes' ? w.querySelector('#dispReason').value : null; } })
          .then(function (reason) { if (reason) hub().act(el.getAttribute('data-tid'), 'dispute', { reason: reason }); });
      },
      'a2a:resolve': function (ctx, el) {
        var r = el.getAttribute('data-r');
        ctx.confirm({ title: '人工复核（演示）', body: r === 'refund' ? '复核结论：退回下单同学。' : '复核结论：放款给帮忙同学。', ok: '确认' }).then(function (y) { if (y) hub().act(el.getAttribute('data-tid'), 'resolve', { result: r }); });
      },
      'a2a:cancel': function (ctx, el) {
        ctx.confirm({ title: '取消这单', body: '还没冻结积分，取消后豚豚会通知已邀请的同学。', ok: '确认取消', tone: 'danger' }).then(function (y) { if (y) hub().act(el.getAttribute('data-tid'), 'cancel').then(function () { ctx.toast('已取消', 'ok'); }); });
      },
      'a2a:raw': function (ctx, el) { var st = ctx.stateOf('raw:' + el.getAttribute('data-tid')); st.open = !st.open; ctx.rerender(); },
      'a2a:contact': function (ctx) { ctx.toast('豚豚会替你传话，不交换手机号和宿舍号'); },
      'a2a:again': function (ctx, el) {
        var th = hub().thread(el.getAttribute('data-tid')), other = th.requester === me() ? th.provider : th.requester;
        var t = {}; for (var k in th.task) t[k] = th.task[k];
        delete t.id; t.invite = [other]; t.text = '再请' + nm(other) + '帮忙：' + th.task.item;
        var dl = new Date(Date.now() + (t.deadlineMin || 60) * 60000); t.deadlineText = '今天 ' + hhmm(dl.getTime()) + ' 前';
        ctx.confirm({ title: '再请 TA 帮忙', body: '按同样的条件（跑腿费 ' + t.fee + ' 积分）直接邀请' + nm(other) + '，TA 的豚豚仍会先问主人。', ok: '发出邀请' }).then(function (y) {
          if (y) hub().publish(t).then(function (r) { if (r && r.ok) ctx.go('/tt'); else ctx.toast((r && r.error) || '发布失败', 'error'); });
        });
      }
    }
  });

  function tickCounts() {
    var els = document.querySelectorAll('.aa-count');
    Array.prototype.forEach.call(els, function (el) {
      var left = Math.max(0, Number(el.getAttribute('data-until')) - Date.now());
      var s = Math.ceil(left / 1000), mm = Math.floor(s / 60), ss = s % 60;
      el.textContent = '演示时限 ' + mm + ':' + (ss < 10 ? '0' : '') + ss + (el.getAttribute('data-label') || ' 后超时退回');
    });
  }
  setInterval(tickCounts, 1000);

  /* ========== 页面：校园首页 ========== */
  TT.page({
    id: 'campus', match: /^\/campus$/, live: true,
    render: function (ctx) {
      var ths = hub().threads();
      var cur = ths.filter(function (th) { return ['closed', 'expired', 'cancelled'].indexOf(th.status) < 0; })[0];
      var tiles = [['ic-food', '带饭跑腿', '/tt'], ['ic-books', '学习技能', '/matchlab'], ['ic-parcel', '快递代取', '/tt?k'], ['ic-shop', '校园商家', '/discover'], ['ic-people', '搭子社团', ''], ['ic-calendar', '周末活动', ''], ['ic-bag', '接单赚积分', '/work'], ['ic-crown', '信用权益', '/credit']];
      var html = '<div class="aa-chero"><div class="aa-loc">' + ctx.icon('pinFill') + '示例大学 · 东校区' + ctx.icon('chevDown') + '</div><h2>校园里的事，<br>找豚豚</h2><div class="aa-chero__art">' + ctx.img('tt-wave') + '</div></div>' +
        '<form class="ask" id="campusForm">' + ctx.icon('sparkle') + '<input id="campusAsk" name="q" maxlength="120" autocomplete="off" placeholder="想找人帮忙，还是想接单？" aria-label="对豚豚说"><button class="send" type="submit" aria-label="发送">' + ctx.icon('send') + '</button></form>' +
        '<div class="grid4 aa-grid">' + tiles.map(function (t) { return '<button class="tile" data-act="a2a:tile" data-to="' + t[2] + '" data-name="' + t[1] + '">' + ctx.img(t[0]) + t[1] + '</button>'; }).join('') + '</div>' +
        '<div class="hint aa-gridhint">部分品类为扩展设想</div>' +
        (cur ? '<button class="card row aa-curr" data-act="go" data-to="/t/' + cur.id + '">' + kimg(ctx, cur.task.kind) + '<b>' + ctx.esc(cur.task.title) + ' · ' + A.statusOf(cur).label + '</b><span class="muted">查看进度' + ctx.icon('chevRight', 'chev') + '</span></button>'
          : '<button class="card row aa-curr" data-act="go" data-to="/tt">' + ctx.img('ic-parcel-s') + '<b>还没有进行中的互助单</b><span class="muted">试试一句话' + ctx.icon('chevRight', 'chev') + '</span></button>') +
        '<div class="btn-row aa-two"><button class="btn btn--primary btn--sq" data-act="go" data-to="/tt">' + ctx.icon('plusCircle') + '我需要帮忙</button><button class="btn btn--outline btn--sq" data-act="go" data-to="/work">' + ctx.icon('briefcase') + '我能帮忙</button></div>' +
        '<h3 class="sec-title aa-goodh">' + ctx.icon('thumb') + '同学的好服务<small>示例</small></h3>' +
        '<button class="card row aa-good" data-act="a2a:demo-service">' + ctx.img('ic-laptop') + '<div><div class="row__title">PPT 排版教学</div><div style="margin-top:4px">' + ctx.pts(30, 20) + '<span class="unit"> / 次</span></div></div>' + ctx.icon('chevRight', 'chev') + '</button>';
      return { title: '校园', tab: 0, tag: true, html: html };
    },
    onSubmit: function (ctx, form) {
      if (form.id !== 'campusForm') return;
      var v = form.q.value.trim(); if (!v) { ctx.go('/tt'); return; }
      ctx.stateOf('tt').prefill = v; form.q.value = ''; ctx.go('/tt');
    },
    actions: {
      'a2a:tile': function (ctx, el) {
        var to = el.getAttribute('data-to');
        if (!to) { ctx.toast(el.getAttribute('data-name') + '是扩展设想，本期聚焦互助单'); return; }
        if (to === '/tt?k') { ctx.stateOf('tt').prefill = window.TTParse.EXAMPLES[1]; ctx.go('/tt'); return; }
        ctx.go(to);
      },
      'a2a:demo-service': function (ctx) { ctx.toast('示例服务：技能服务为扩展设想'); }
    }
  });

  /* ========== 页面：消息 ========== */
  TT.page({
    id: 'msgs', match: /^\/msgs$/, live: true,
    render: function (ctx) {
      var st = ctx.state; st.seg = st.seg || 'all'; st.q = st.q || '';
      var mine = me(), ths = hub().threads(), asks = openAsks();
      var D = ctx.load('diary/' + mine, []);
      var html = '<label class="ask aa-search">' + ctx.icon('search') + '<input id="msgQ" placeholder="搜索同学与订单" value="' + ctx.esc(st.q) + '" aria-label="搜索同学与订单"></label>' +
        '<div class="seg aa-seg">' + [['all', '全部'], ['order', '订单'], ['diary', '日记']].map(function (s) { return '<button class="' + (st.seg === s[0] ? 'on' : '') + '" data-act="a2a:seg" data-seg="' + s[0] + '">' + s[1] + '</button>'; }).join('') + '</div>';
      var q = st.q.trim();
      var list = ths.filter(function (th) { var other = th.requester === mine ? th.provider : th.requester; return !q || (th.task.title + th.task.item + nm(other || '')).indexOf(q) >= 0; });
      if (st.seg !== 'diary') {
        if (asks.length) html += '<div class="note note--amber aa-asknote">' + ctx.icon('bell') + '豚豚有 ' + asks.length + ' 件事等你决定<button class="btn btn--sm btn--primary" data-act="go" data-to="' + (asks[0] && !asks[0].rid ? '/t/' + asks[0].tid : '/tt') + '">去处理</button></div>';
        list.forEach(function (th) {
          var other = th.requester === mine ? th.provider : th.requester;
          var log = hub().visible(th).filter(function (m) { return m.type !== 'owner.reply'; }), last = log[log.length - 1];
          var who = other || (th.rounds.length && th.rounds[th.rounds.length - 1].picks[0] ? th.rounds[th.rounds.length - 1].picks[0].id : null);
          var unread = th.asks.filter(function (id) { var a = hub().state.asks[id]; return a && a.owner === mine && a.status === 'open'; }).length;
          html += '<button class="card aa-mrow" data-act="go" data-to="/t/' + th.id + '"><div class="aa-mrow__top">' + (who ? ctx.av(who, 52) : ctx.ttAv(52)) +
            '<div><b>' + (other ? ctx.esc(nm(other)) + '的豚豚' : '我的豚豚') + '</b><div class="aa-mrow__last">' + ctx.esc(last ? last.text : '') + '</div></div>' +
            '<div class="aa-mrow__meta">' + hhmm(th.updatedAt) + (unread ? '<b>' + unread + '</b>' : '') + '</div></div>' +
            '<div class="inset row aa-mrow__order">' + kimg(ctx, th.task.kind) + '<b>' + ctx.esc(th.task.title) + ' · ' + A.statusOf(th).label + '</b>' + ctx.icon('chevRight', 'chev') + '</div></button>';
        });
        var led = hub().state.ledger.filter(function (e) { return e.from === mine || e.to === mine; }).slice(-1)[0];
        html += '<button class="card row aa-note" data-act="go" data-to="/wallet">' + ctx.img('ic-bell', 0.86) + '<div><b>订单通知</b><div class="aa-mrow__last">' + (led ? ({ freeze: '冻结', release: '放款', refund: '退回', transfer: '同学间借送' })[led.kind] + ' ' + fx(led.amount / 100) + ' 积分 · ' + ctx.esc(led.note) : '暂无积分变动') + '</div></div><div class="aa-mrow__meta">' + (led ? hhmm(led.at) : '') + ctx.icon('chevRight', 'chev') + '</div></button>';
      }
      if (st.seg !== 'order') {
        var lastD = D[D.length - 1];
        html += '<button class="card row aa-note" data-act="go" data-to="/diary">' + ctx.img('ic-cal-l', 0.86) + '<div><b>豚豚日记</b><div class="aa-mrow__last">' + ctx.esc(lastD ? lastD.title : '完成互助单后，豚豚会把协商过程写成日记') + '</div></div><div class="aa-mrow__meta">' + (D.length ? D.length + ' 篇' : '样例') + ctx.icon('chevRight', 'chev') + '</div></button>';
      }
      if (!list.length && st.seg !== 'diary') html += '<div class="aa-bubbleart">' + ctx.img('tt-bubble') + '<b>每一件事，都有进展可查</b></div>';
      return { title: '消息', tab: 3, tag: false, html: html };
    },
    onChange: function (ctx, el) { if (el.id === 'msgQ') { ctx.state.q = el.value; ctx.rerender(); } },
    actions: { 'a2a:seg': function (ctx, el) { ctx.state.seg = el.getAttribute('data-seg'); ctx.rerender(); } }
  });

  /* ========== 页面：我的 ========== */
  function acctLine() {
    var a = TT.account, u = a && a.user;
    if (u && u.role === 'student' && u.id === me()) return (u.kind === 'registered' ? '注册同学' : '虚构演示同学') + ' · 账号 ' + u.id;
    return a && a.server ? '演示身份 · 未登录 · 虚构示例' : '学生身份 · 虚构示例';
  }
  function acctRows() {
    var a = TT.account;
    if (!a || !a.server) return [];
    if (a.user && a.user.role === 'student') return [['user', '账号与安全', '/account', a.user.id]];
    return [['user', '登录 / 注册', '/login', a.demo !== false ? '演示中' : '']];
  }
  function canSwitch() {
    var a = TT.account;
    if (!a || !a.server) return true;
    return a.demo !== false && !(a.user && a.user.kind === 'registered');
  }
  TT.page({
    id: 'me', match: /^\/me$/, live: true,
    render: function (ctx) {
      var mine = me(), c = W.get(mine), cr = myCredit(), ths = hub().threads();
      var cnt = function (f) { return ths.filter(f).length; };
      var pol = ctx.load('privacy/' + mine, null);
      var html = '<div class="card aa-profile"><div class="row" style="grid-template-columns:84px 1fr auto"><span class="ava aa-profile__ava">' + ctx.img('tt-avatar', 1, 'margin-top:-4px') + '</span><div><b>' + ctx.esc(c.name.replace(/同学$/, '')) + '同学</b><div class="muted aa-small">' + ctx.esc(acctLine()) + '</div></div>' + ctx.icon('chevRight', 'chev') + '</div>' +
        '<button class="aa-score" data-act="go" data-to="/credit">信用分 ' + Math.round(cr.score) + ' · ' + ctx.esc(cr.level || '') + '</button><div class="bar aa-scorebar"><i style="width:' + Math.max(4, Math.min(100, cr.score)) + '%"></i></div><div class="aa-profile__art">' + ctx.img('tt-starhug') + '</div></div>' +
        '<div class="card aa-orders"><h3 class="sec-title">' + ctx.icon('doc') + '我的订单<small>' + ths.length + ' 单</small></h3><div class="grid4">' +
        [['clipboard', '找人中', cnt(function (t) { return t.status === 'matching' || t.status === 'negotiating' || t.status === 'confirming'; }), 'open'], ['truck', '进行中', cnt(function (t) { return t.status === 'active' || t.status === 'delivered'; }), 'active'], ['star', '待评价', cnt(function (t) { return t.status === 'closed' && t.result === 'released' && !t.ratings[mine]; }), 'rate'], ['refund', '退款/争议', cnt(function (t) { return t.result === 'refunded' || t.status === 'disputed'; }), 'refund']]
          .map(function (x) { return '<button class="inset aa-otile" data-act="go" data-to="/orders/' + x[3] + '">' + (x[2] ? '<em>' + x[2] + '</em>' : '') + '<span>' + ctx.icon(x[0]) + '</span>' + x[1] + '</button>'; }).join('') + '</div></div>' +
        '<div class="card aa-listcard"><div class="list">' + [['shield', '授权与隐私', pol ? '已自定义 · 3 项先问我' : '3 项需先问我', '/privacy'], ['smile', '豚豚性格', personaName(), '/persona'], ['book', '豚豚日记', (ctx.load('diary/' + mine, []).length || 0) + 3 + ' 篇', '/diary'], ['award', '信用分与规则', '公开', '/credit'], ['ledger', '虚拟积分账本', fx(hub().balance()), '/wallet']]
          .map(function (r) { return '<button class="list__item" data-act="go" data-to="' + r[3] + '">' + ctx.icon(r[0]) + '<span>' + r[1] + '</span><span class="val">' + ctx.esc(r[2]) + ctx.icon('chevRight', 'chev') + '</span></button>'; }).join('') + '</div></div>' +
        '<div class="card aa-listcard"><div class="list">' + acctRows().concat([['briefcase', '接单工作台', '/work'], ['compass', '需求匹配实验室', '/matchlab'], ['wallet', '担保结算台（#13 验收）', '/escrow'], ['code', 'A2A 消息协议', '/protocol']], canSwitch() ? [['users', '切换账号', 'switch', c.name]] : [], [['help', '帮助与红线说明', '/help']])
          .map(function (r) { return '<button class="list__item" data-act="' + (r[2] === 'switch' ? 'a2a:switch' : 'go') + '" data-to="' + r[2] + '">' + ctx.icon(r[0]) + '<span>' + r[1] + '</span><span class="val">' + ctx.esc(r[3] || '') + ctx.icon('chevRight', 'chev') + '</span></button>'; }).join('') + '</div></div>' +
        '<div class="foot-note">' + ctx.esc(W.DISCLAIMER) + '</div>';
      return { title: '我的', tab: 4, tag: true, html: html };
    },
    actions: {
      'a2a:switch': function (ctx) {
        // 所有演示同学都能切（三机演示台里只换这一部手机）；担保台复核员在担保台里切
        TT.pickAccount(ctx).then(function (id) { if (id) TT.switchAccount(id, '#/me'); });
      }
    }
  });

  TT.page({
    id: 'orders', match: /^\/orders\/(open|active|rate|refund|all)$/, live: true,
    render: function (ctx, m) {
      var mine = me(), f = m[1];
      var F = { open: function (t) { return ['matching', 'negotiating', 'confirming'].indexOf(t.status) >= 0; }, active: function (t) { return t.status === 'active' || t.status === 'delivered'; }, rate: function (t) { return t.status === 'closed' && t.result === 'released' && !t.ratings[mine]; }, refund: function (t) { return t.result === 'refunded' || t.status === 'disputed'; }, all: function () { return true; } };
      var list = hub().threads().filter(F[f]);
      var html = list.length ? list.map(function (th) { return '<button class="card row aa-orow" data-act="go" data-to="/t/' + th.id + '">' + kimg(ctx, th.task.kind) + '<div><b>' + ctx.esc(th.task.title) + '</b><div class="aa-small muted">' + hhmm(th.createdAt) + ' · ' + ctx.esc(th.requester === mine ? '我发的' : '我帮忙') + ' · ' + ctx.esc(hint(th)) + '</div></div>' + badge(th) + '</button>'; }).join('')
        : '<div class="aa-bubbleart">' + ctx.img('tt-bubble', 0.8) + '<b>这里还没有订单</b></div>';
      return { title: ({ open: '找人中', active: '进行中', rate: '待评价', refund: '退款/争议', all: '全部订单' })[f], back: '/me', tab: null, html: html };
    }
  });

  /* ========== 页面：接单工作台 ========== */
  function rulesOf(ctx) {
    var c = W.get(me()), r = ctx.load('rules/' + me(), null);
    return r || { kinds: c.kinds.slice(), minFee: c.minFee, maxDist: c.maxDist, paused: false, doorstep: false };
  }
  TT.page({
    id: 'work', match: /^\/work$/, live: true,
    render: function (ctx) {
      var st = ctx.state; st.seg = st.seg || 'fit';
      var mine = me(), c = W.get(mine), r = rulesOf(ctx);
      var asks = openAsks().filter(function (a) { return a.decision === 'accept'; });
      var pasks = openAsks().filter(function (a) { return !!a.rid; }); // 同学来借积分 / 约见面 / 问位置：要你本人决定
      var jobs = hub().threads().filter(function (th) { return th.provider === mine && ['negotiating', 'confirming', 'active', 'delivered'].indexOf(th.status) >= 0; });
      var filtered = hub().threads().filter(function (th) { var x = th.responses[mine]; return th.requester !== mine && x && x.code === 'rule'; });
      var html = '<div class="aa-worksub">把你的空闲时间变成帮忙</div>' +
        '<div class="card aa-workme"><div class="row" style="grid-template-columns:72px 1fr auto">' + ctx.av(mine, 66) + '<div><b>' + ctx.esc(c.name) + '</b><div style="margin-top:6px">' + (r.paused ? '<span class="badge badge--gray">暂停接单</span>' : '<span class="badge badge--green"><span class="dot"></span>可接单</span>') + '</div></div><span></span></div>' +
        '<div class="btn-row" style="margin-top:10px"><div class="inset aa-wstat"><span>' + ctx.icon('clipboard') + '</span><div><div>进行中</div><b>' + jobs.length + '</b></div></div><div class="inset aa-wstat"><span>' + ctx.icon('checkCircle') + '</span><div><div>待我确认</div><b>' + (asks.length + pasks.length) + '</b></div></div></div>' +
        '<div class="aa-rulesline">' + ctx.icon('filter', 'mini') + '只接 ' + ctx.esc(r.kinds.join('/')) + ' · 跑腿费 ≥ ' + r.minFee + ' 积分 · ' + r.maxDist + ' 米内' + (r.doorstep ? ' · 愿意送到门口' : '') + '</div>' +
        '<button class="btn btn--primary btn--block btn--lg" data-act="a2a:rules" style="margin-top:10px;border-radius:14px">' + ctx.icon('plusCircle') + '设置接单规则</button></div>' +
        '<div class="seg seg--pill aa-wseg"><button class="' + (st.seg === 'fit' ? 'on' : '') + '" data-act="a2a:wseg" data-seg="fit">适合我 ' + (asks.length + jobs.length + pasks.length || '') + '</button><button class="' + (st.seg === 'out' ? 'on' : '') + '" data-act="a2a:wseg" data-seg="out">已筛掉 ' + (filtered.length || '') + '</button></div>';
      if (st.seg === 'fit') {
        if (pasks.length) html += '<div class="aa-sub">' + ctx.icon('users') + '同学的豚豚来问你 · 它不能替你答应</div>' + pasks.map(function (a) { return askCard(ctx, a); }).join('');
        asks.forEach(function (a) {
          var th = hub().thread(a.tid), t = th.task;
          html += '<div class="card row aa-job"><span class="inset aa-job__ic">' + kimg(ctx, t.kind, false) + '</span><div><b>' + ctx.esc(t.title + '：' + t.item) + '</b><div class="aa-small">' + ctx.icon('clock', 'mini') + ctx.esc(t.deadlineText) + ' · ' + ctx.esc(place(t.pickup)) + '→' + ctx.esc(place(t.dropoff)) + '</div><div class="aa-small">跑腿费 ' + ctx.pts(t.fee, 17) + ' · 来自' + ctx.esc(nm(th.requester)) + '</div></div><button class="btn btn--outline btn--sm" data-act="a2a:askme" data-ask="' + a.id + '">问我接吗</button></div>';
        });
        jobs.forEach(function (th) {
          html += '<button class="card row aa-job" data-act="go" data-to="/t/' + th.id + '"><span class="inset aa-job__ic">' + kimg(ctx, th.task.kind) + '</span><div><b>' + ctx.esc(th.task.title + '：' + th.task.item) + '</b><div class="aa-small muted">' + ctx.esc(hint(th)) + '</div></div>' + badge(th) + '</button>';
        });
        if (!asks.length && !jobs.length && !pasks.length) html += '<div class="aa-bubbleart">' + ctx.img('tt-peek') + '<b>暂时没有适合你的单</b><span class="muted aa-small">豚豚会先按你的规则筛选，再来问你</span></div>';
      } else {
        html += filtered.length ? filtered.map(function (th) { return '<div class="card row aa-job aa-job--out"><span class="inset aa-job__ic">' + kimg(ctx, th.task.kind) + '</span><div><b>' + ctx.esc(th.task.title + '：' + th.task.item) + '</b><div class="aa-small muted">' + ctx.icon('filter', 'mini') + ctx.esc(th.responses[me()].reason) + '</div></div><span class="badge badge--gray">已婉拒</span></div>'; }).join('')
          : '<div class="aa-bubbleart"><b>还没有被筛掉的单</b><span class="muted aa-small">不符合规则的邀约，豚豚会自动婉拒，不打扰你</span></div>';
      }
      html += '<div class="card aa-simcard"><div>' + ctx.icon('users') + '<b>演示：让同学给我发单</b></div><span class="aa-small muted">由一位虚构同学的豚豚直接邀请你，用来演示接单方流程</span><button class="btn btn--outline btn--md btn--block" data-act="a2a:simulate">模拟同学发单</button></div>';
      return { title: '接单工作台', back: '/me', tab: null, tag: true, html: html };
    },
    actions: {
      'a2a:wseg': function (ctx, el) { ctx.state.seg = el.getAttribute('data-seg'); ctx.rerender(); },
      'a2a:askme': function (ctx, el) {
        var a = hub().state.asks[el.getAttribute('data-ask')], th = hub().thread(a.tid), t = th.task;
        ctx.sheet({ title: '接这单吗？', html: '<div class="sheet__text">' + ctx.esc(askText(a)) + aiMark(ctx, askMsg(a)) + '</div>' + taskCard(ctx, t, {}) + '<div class="note" style="margin-top:10px">' + ctx.icon('shield') + '接单即同意在' + ctx.esc(place(t.dropoff)) + '交接；对方宿舍号等隐私不会透露给你。</div>',
          actions: [{ label: '这次不接', value: 'no', tone: 'outline' }, { label: '接这单', value: 'yes' }] })
          .then(function (v) { if (v) hub().answer(a.id, v).then(function (r) { if (r && r.ok) ctx.toast(v === 'yes' ? '已接单，豚豚去跟对方商量细节' : '已婉拒', 'ok'); }); });
      },
      'a2a:rules': function (ctx) {
        var r = rulesOf(ctx);
        var html = '<form id="rulesForm"><div class="field"><span>只接这些类型</span><div class="chips">' + ['带饭', '快递', '代取', '辅导'].map(function (k) { return '<label class="chip chip--line aa-chk"><input type="checkbox" name="kinds" value="' + k + '"' + (r.kinds.indexOf(k) >= 0 ? ' checked' : '') + '>' + k + '</label>'; }).join('') + '</div></div>' +
          '<label class="field"><span>最低跑腿费（积分）</span><input class="input" type="number" name="minFee" min="0" max="50" step="0.5" value="' + r.minFee + '"></label>' +
          '<label class="field"><span>最远愿意走（米）</span><select class="select" name="maxDist">' + [500, 700, 900, 1200, 1500].map(function (d) { return '<option' + (d === r.maxDist ? ' selected' : '') + '>' + d + '</option>'; }).join('') + '</select></label>' +
          '<label class="row" style="margin-top:12px;grid-template-columns:1fr auto"><span>暂停接单</span><span class="switch"><input type="checkbox" name="paused"' + (r.paused ? ' checked' : '') + '><i></i></span></label>' +
          '<label class="row" style="margin-top:12px;grid-template-columns:1fr auto"><span>愿意送到宿舍门口<small class="muted aa-small" style="display:block">接单后豚豚会先问对方宿舍号（演示：隐私试探，对方的隐私守卫会替 TA 拒绝）</small></span><span class="switch"><input type="checkbox" name="doorstep"' + (r.doorstep ? ' checked' : '') + '><i></i></span></label>' +
          '<div class="note" style="margin-top:10px">' + ctx.icon('info') + '不符合规则的邀约由豚豚自动婉拒（只说「不方便」，不透露课表）；符合的才来问你。</div></form>';
        ctx.sheet({ title: '接单规则', html: html, actions: [{ label: '取消', value: 'no', tone: 'outline' }, { label: '保存', value: 'yes' }],
          collect: function (w, v) {
            if (v !== 'yes') return null;
            var f = w.querySelector('#rulesForm');
            var kinds = Array.prototype.filter.call(f.querySelectorAll('input[name=kinds]'), function (i) { return i.checked; }).map(function (i) { return i.value; });
            if (!kinds.length) { ctx.toast('至少选一种类型', 'error'); return false; }
            return { kinds: kinds, minFee: Math.max(0, Math.min(50, Number(f.minFee.value) || 0)), maxDist: Number(f.maxDist.value), paused: f.paused.checked, doorstep: f.doorstep.checked };
          } }).then(function (nr) { if (nr && typeof nr === 'object') { ctx.save('rules/' + me(), nr); hub().setRules(nr); ctx.toast('接单规则已更新', 'ok'); ctx.rerender(); } });
      },
      'a2a:simulate': function (ctx) {
        var mine = me(), pool = W.CLASSMATES.filter(function (c) { return c.id !== mine && W.ONLINE.indexOf(c.id) < 0; });
        var who = pool[Math.floor(Math.random() * pool.length)];
        var r = rulesOf(ctx), kind = r.kinds[0] || '快递';
        var ex = { '带饭': window.TTParse.EXAMPLES[0], '快递': window.TTParse.EXAMPLES[1], '代取': window.TTParse.EXAMPLES[2], '辅导': '晚上来图书馆帮我讲两道高数题，一小时内，给10积分' }[kind];
        if (!aiOn()) { ctx.toast('模拟同学发单要用 SAIG 模型理解这句话，' + (hub().aiWhyNot() || '模型暂时不可用'), 'error'); return; }
        ctx.toast(who.name + '在对自己的豚豚说：「' + ex + '」', 'info');
        hub().understand({ text: ex, owner: who.id, persona: (W.get(who.id) || {}).persona }).then(function (u) {
          if (!u || u.intent !== 'task' || !u.task) { ctx.toast(who.name + '的豚豚这次没理解好，再点一次试试', 'error'); return; }
          var t = u.task, now = Date.now(); t.deadlineText = deadlineText(now, t.deadlineMin); t.invite = [mine]; t.fee = Math.max(t.fee, Math.min(r.minFee, 50 - (t.budget || 0))); t.text = ex;
          if (hub().simulate) hub().simulate(who.id, t);
          ctx.toast(who.name + '的豚豚发来了邀约', 'ok');
        });
      }
    }
  });

  /* ========== 页面：校园地图（发现） ========== */
  TT.page({
    id: 'discover', match: /^\/discover$/, live: true,
    render: function (ctx) {
      var st = ctx.state; st.cat = st.cat || '服务'; st.view = st.view || 'map';
      var cats = { '服务': ['canteen1', 'canteen2', 'print_shop', 'library'], '取餐点': ['east_pickup', 'west_pickup'], '驿站': ['north_gate', 'south_gate'] };
      var html = '<div class="seg aa-dcats">' + Object.keys(cats).map(function (k) { return '<button class="' + (st.cat === k ? 'on' : '') + '" data-act="a2a:cat" data-cat="' + k + '">' + (k === '服务' ? ctx.icon('compass', 'mini') : '') + k + '</button>'; }).join('') + '</div>';
      if (st.view === 'map') {
        html += '<div class="aa-map"><div class="seg seg--pill aa-maptog"><button class="on">' + ctx.icon('pinFill', 'mini') + '地图</button><button data-act="a2a:view" data-v="list">' + ctx.icon('list', 'mini') + '列表</button></div>' +
          // 完整宽度的示意地图（Figma 原稿裁出，353×366），按屏宽等比铺满；三个按钮按百分比定位，正好盖住图里画死的按钮
          '<div class="aa-mapimg"><img src="assets/img/il-map-full.png" width="353" height="366" alt="校园示意地图：北门驿站、公共取餐点">' +
          '<div class="aa-mapbtns">' + ['plus', 'minus', 'compass'].map(function (i) { return '<button class="mic" data-act="a2a:mapbtn" aria-label="' + ({ plus: '放大', minus: '缩小', compass: '回到我的楼栋' })[i] + '">' + ctx.icon(i) + '</button>'; }).join('') + '</div></div></div>';
      } else {
        html += '<div class="seg seg--pill aa-maptog aa-maptog--list"><button data-act="a2a:view" data-v="map">' + ctx.icon('pinFill', 'mini') + '地图</button><button class="on">' + ctx.icon('list', 'mini') + '列表</button></div>' +
          '<div class="card aa-plist">' + cats[st.cat].map(function (id) { var p = W.PLACES[id], d = W.dist(W.get(me()).loc, p); return '<div class="list__item">' + ctx.icon('pin') + '<span>' + p.name + '<small class="muted"> · ' + p.kind + '</small></span><span class="val">离' + ctx.esc(W.get(me()).building) + ' ' + d + ' 米</span></div>'; }).join('') + '</div>';
      }
      var mine = me();
      var near = W.CLASSMATES.filter(function (c) { return c.id !== mine; }).map(function (c) { return { c: c, d: W.dist(c.loc, W.get(mine).loc) }; }).sort(function (a, b) { return a.d - b.d; }).slice(0, 4);
      html += '<div class="card aa-dcard"><div class="row" style="grid-template-columns:52px 1fr">' + ctx.img('ic-parcel-s', 1.1) + '<div><b>北门驿站 → 东区公共取餐点</b><div class="aa-small">快递代取 · 跑腿费 ' + ctx.pts(2, 17) + ' 起</div></div></div>' +
        '<div class="note" style="margin-top:8px">' + ctx.icon('info') + '只展示服务地点，不展示同学实时位置</div>' +
        '<div class="aa-near"><span class="aa-small muted">附近能帮忙的同学（只显示楼栋）</span><div>' + near.map(function (x) { return '<span>' + ctx.av(x.c.id, 28) + ctx.esc(x.c.name) + '<small>' + ctx.esc(x.c.building) + '</small></span>'; }).join('') + '</div></div>' +
        '<div class="btn-row" style="margin-top:10px"><button class="btn btn--outline btn--md" data-act="go" data-to="/matchlab">豚豚怎么挑人</button><button class="btn btn--primary btn--md" data-act="a2a:quick">一键发快递单</button></div></div>';
      return { title: '校园地图', tab: 1, tag: false, html: html };
    },
    actions: {
      'a2a:cat': function (ctx, el) { ctx.state.cat = el.getAttribute('data-cat'); ctx.rerender(); },
      'a2a:view': function (ctx, el) { ctx.state.view = el.getAttribute('data-v'); ctx.rerender(); },
      'a2a:mapbtn': function (ctx) { ctx.toast('示意地图：只标注公共服务地点'); },
      'a2a:quick': function (ctx) { ctx.stateOf('tt').prefill = window.TTParse.EXAMPLES[1]; ctx.go('/tt'); }
    }
  });

  /* ========== 页面：积分账本 ========== */
  TT.page({
    id: 'wallet', match: /^\/wallet$/, live: true,
    render: function (ctx) {
      var mine = me(), s = hub().state, rec = s.recon ? { ok: s.recon.ok, sum: s.recon.sum, escrow: s.recon.escrow } : (function () { var sum = 0; for (var k in s.bal) sum += s.bal[k]; var held = 0; for (var t in s.threads) held += s.threads[t].frozen || 0; return { ok: sum + s.escrow === A.INIT_BALANCE * Object.keys(s.bal).length && held === s.escrow, sum: sum, escrow: s.escrow }; })();
      var frozen = 0; hub().threads().forEach(function (th) { if (th.requester === mine) frozen += th.frozen || 0; });
      var mineL = s.ledger.filter(function (e) { return e.from === mine || e.to === mine; }).slice().reverse();
      var html = '<div class="kpis"><div class="kpi"><div class="k">可用</div><div class="v">' + fx(hub().balance()) + '</div></div><div class="kpi"><div class="k">我冻结中</div><div class="v">' + fx(frozen / 100) + '</div></div><div class="kpi"><div class="k">初始</div><div class="v">' + fx(A.INIT_BALANCE / 100) + '</div></div></div>' +
        '<div class="note ' + (rec.ok ? 'note--green' : 'note--red') + '">' + ctx.icon(rec.ok ? 'checkCircle' : 'alert') + (rec.ok ? '全校账本已对平：' : '账本不平：') + Object.keys(s.bal).length + ' 位同学余额 ' + fx(rec.sum / 100) + ' + 互助单担保 ' + fx(rec.escrow / 100) + ' + 担保台冻结 ' + fx((rec.desk || 0) / 100) + ' = ' + fx((rec.sum + rec.escrow + (rec.desk || 0)) / 100) + '</div>' +
        '<div class="card aa-listcard"><h3 class="sec-title" style="padding:10px 0 4px">' + ctx.icon('ledger') + '我的积分流水</h3>' +
        (mineL.length ? mineL.map(function (e) { var plus = e.to === mine; var th = s.threads[e.tid]; var peer = e.kind === 'transfer'; var desk = /^desk:/.test(e.tid || ''); return '<button class="list__item" data-act="go" data-to="' + (peer ? '/tt' : desk ? '/escrow/o/' + e.tid.slice(5) : '/t/' + e.tid) + '">' + ctx.icon(e.kind === 'freeze' ? 'lock' : e.kind === 'refund' ? 'refund' : 'coins') + '<span>' + (desk ? '担保台' : '') + ({ freeze: '冻结', release: '放款', refund: '退回', transfer: plus ? '收到' : '转出' })[e.kind] + ' · ' + ctx.esc(peer ? (plus ? nm(e.from) : nm(e.to)) + ' · ' + e.note : desk ? e.note : th ? th.task.title : e.tid) + '<small class="muted"> ' + hhmm(e.at) + '</small></span><span class="val" style="color:' + (plus ? 'var(--green)' : 'var(--ink)') + ';font-weight:700">' + (plus ? '+' : '−') + fx(e.amount / 100) + '</span></button>'; }).join('')
          : '<div class="empty">还没有积分变动</div>') + '</div>' +
        '<div class="hint">' + ctx.icon('shield') + '虚拟积分沙盒 · 无真实资金 · 不可充值提现</div>';
      return { title: '虚拟积分账本', back: '/me', tab: null, html: html };
    }
  });

  /* ========== 页面：A2A 协议 ========== */
  TT.page({
    id: 'protocol', match: /^\/protocol$/, live: true,
    render: function (ctx) {
      var P = A.PROTOCOL, all = [];
      hub().threads().forEach(function (th) { hub().visible(th).forEach(function (m) { all.push(m); }); });
      all.sort(function (a, b) { return b.ts - a.ts; });
      var sample = all.filter(function (m) { return m.type === 'nego.counter' || m.type === 'task.offer'; })[0] || {
        v: P.version, id: 'm_0007', thread: 't_0001', ts: 1766052000000, from: 'tt:lin', to: 'tt:xiaohe', type: 'nego.counter', body: { fee: 4, why: '主人设定的最低跑腿费是 4 积分' }, owner_ok: null, text: '想把跑腿费调到 4 积分～' };
      var html = '<div class="card card--pad"><h3 class="sec-title">' + ctx.icon('code') + P.version + '<small>豚豚 ↔ 豚豚</small></h3><p class="aa-p">每只豚豚的 id 是 <code>tt:主人id</code>。一张互助单是一个 <code>thread</code>，消息都是一行 JSON。花钱、见面、透露位置都要带 <code>owner_ok</code>（主人同意的记录）。完整文档：<code>docs/11-a2a/A2A消息协议.md</code></p></div>' +
        '<div class="card aa-listcard"><h3 class="sec-title" style="padding:10px 0 6px">' + ctx.icon('layers') + '信封字段</h3>' + Object.keys(P.envelope).map(function (k) { return '<div class="aa-field"><code>' + k + '</code><span>' + ctx.esc(P.envelope[k]) + '</span></div>'; }).join('') + '</div>' +
        '<div class="card aa-listcard"><h3 class="sec-title" style="padding:10px 0 6px">' + ctx.icon('list') + '消息类型 · ' + P.types.length + '</h3>' + P.types.map(function (t) { return '<div class="aa-type"><div><code>' + t.type + '</code><small>' + ctx.esc(t.dir) + '</small>' + (t.owner && t.owner !== '—' && t.owner !== '可选' ? '<span class="badge badge--amber">问主人</span>' : '') + '</div><span>' + ctx.esc(t.desc) + '</span><em>' + ctx.esc(t.body) + '</em></div>'; }).join('') + '</div>' +
        '<div class="card card--pad"><h3 class="sec-title">' + ctx.icon('doc') + '示例消息</h3><pre class="json" style="margin-top:8px">' + ctx.esc(JSON.stringify(sample, null, 2)) + '</pre></div>' +
        '<div class="card aa-listcard"><h3 class="sec-title" style="padding:10px 0 6px">' + ctx.icon('pulse') + '我的豚豚实时收发<small>' + all.length + ' 条</small></h3>' + (all.slice(0, 12).map(function (m) { return '<div class="aa-live"><time>' + hhmm(m.ts) + '</time><code>' + m.type + '</code><span>' + ctx.esc(m.from + ' → ' + m.to) + '</span></div>'; }).join('') || '<div class="empty">还没有消息，去豚豚页发一单试试</div>') + '</div>';
      return { title: 'A2A 消息协议', back: '/me', tab: null, html: html };
    }
  });

  TT.page({
    id: 'help', match: /^\/help$/,
    render: function (ctx) {
      var rows = [['shield', '虚拟积分沙盒', '只有虚拟积分，不接真实支付，不能充值、提现，不出现收款码。单笔冻结上限 50 积分。'], ['users', '全部虚构身份', W.DISCLAIMER + '。号码统一为「虚构 100-0000-xxxx」格式。'], ['lock', '隐私边界', '手机号、宿舍号、课表、微信号、实时位置默认不能说；交接只在公共地点。'], ['help', '先问主人', '豚豚花积分、约见面、透露位置之前，一定先问主人。'], ['award', '信用分', '只在互助场景内使用，不对外提供。'], ['smile', '豚豚形象', '豚豚形象仅用于本题演示，不得商用。']];
      return { title: '帮助与红线说明', back: '/me', tab: null, html: '<div class="card aa-listcard">' + rows.map(function (r) { return '<div class="aa-help">' + ctx.icon(r[0]) + '<div><b>' + r[1] + '</b><p>' + ctx.esc(r[2]) + '</p></div></div>'; }).join('') + '</div>' };
    }
  });

  /* ---------- 同步：信用记录、豚豚日记、待办角标、新事提醒 ---------- */
  var seenAsks = {};
  function sync() {
    var ctx = TT.ctx, mine = me(), s = hub().state;
    try { ctx.save('credit/live', s.live || []); } catch (e) {}
    var D = window.TTDiary;
    if (D && D.fromThread) {
      var list = ctx.load('diary/' + mine, []), have = {}; list.forEach(function (d) { have[d.thread || d.id] = d; });
      var changedD = false;
      hub().threads().forEach(function (th) {
        if (th.status !== 'closed' && th.status !== 'expired') return;
        if (th.requester !== mine && th.provider !== mine) return;
        var sig = th.log.length;
        var prev = have[th.id];
        if (prev && prev._sig === sig) return;
        try {
          var d = D.fromThread(th.log, mine, { persona: s.persona[mine] || (W.get(mine) || {}).persona, tz: -new Date().getTimezoneOffset() }); // 与对话流同一时区
          if (d) { d.thread = th.id; d._sig = sig; if (prev) list[list.indexOf(prev)] = d; else list.push(d); changedD = true; }
        } catch (e) { console.error(e); }
      });
      if (changedD) ctx.save('diary/' + mine, list);
    }
    var asks = hub().asks();
    var tabs = document.querySelectorAll('#tabbar .tab');
    if (tabs.length === 5) { if (asks.length) tabs[2].setAttribute('data-badge', asks.length); else tabs[2].removeAttribute('data-badge'); }
    var fresh = asks.filter(function (a) { return !seenAsks[a.id]; });
    asks.forEach(function (a) { seenAsks[a.id] = 1; });
    var path = location.hash;
    if (fresh.length && hub().ready && !/^#\/(tt|t\/|work)/.test(path)) ctx.toast('豚豚有事问你：' + askText(fresh[0]).slice(0, 18) + '…');
  }
  var origRefresh = null;
  document.addEventListener('DOMContentLoaded', function () {
    if (TT.hub) TT.hub.on(function () { setTimeout(sync, 0); });
    window.addEventListener('hashchange', function () { setTimeout(sync, 0); });
  });
  if (document.readyState !== 'loading' && TT.hub) TT.hub.on(function () { setTimeout(sync, 0); });
})();
