/* 豚豚 · #16 豚豚性格与豚豚日记（页面）
   /persona            选择性格（3 张卡片，保存到 persona/<me>）
   /persona/compare    同一件事，三种说法（同一组事实，换性格只换口吻）
   /persona/test       一致性自测（3 × 27 个意图 × 全部变体，逐句判别 + 混淆矩阵；也可以自己写一句试试）
   /diary              日记列表（3 篇示例 + diary/<me> 里本机生成的日记）
   /diary/:id          日记详情（性格徽章、正文、关键事实、时间线、核对原始协商记录、一键生成分享图）
   真实模型（SAIG，服务端已配置时）：
     /persona/compare  每种性格「用 SAIG 现场说一句」→ POST /api/ai/persona-say，旁边显示 TTPersona.check 的判别与风格分
     /persona/test     SAIG 现场盲测（3 种性格 × 3 个场景）+ 和豚豚实时聊天（TT.hub.chat → /api/ai/tt-reply，每条回复都打风格分）
     /diary/:id        「让豚豚用 SAIG 重写」（模板日记打开时自动跑一次）→ POST /api/ai/diary；服务端 verify 20 项 + 事实声明 + 口吻全过才返回，
                       本机再复核一遍后存进 diary/<我>（自己的日记，source:'saig:<模型>'）或 diary-ai/<我>（示例日记 / 换性格重写），列表和分享图都用模型版本
     模型失败、未配置或校验不过 → 保留模板版本，标「规则模板」。
   红线：虚拟积分沙盒；只出现 world.js 里的虚构同学；分享图只在本机绘制，不上传、无二维码、无品牌；豚豚形象仅限本题演示。 */
(function () {
  'use strict';
  var TT = window.TT, P = window.TTPersona, D = window.TTDiary, W = window.TTWorld;
  if (!TT || !TT.page || !P || !D || !W) return;

  var SAMPLES = null;
  function samples() { return SAMPLES || (SAMPLES = D.samples()); }
  function me(ctx) { var id = ctx.me; return W.get(id) ? id : 'xiaohe'; }
  function current(ctx) { var v = ctx.load('persona/' + me(ctx), null); return P.LIST[v] ? v : P.forOwner(me(ctx)); }
  function stored(ctx) { var l = ctx.load('diary/' + me(ctx), []); return Array.isArray(l) ? l.filter(function (d) { return d && d.id && d.paragraphs; }) : []; }
  function nm(id) { var c = W.get(id); return c ? c.name : id; }
  function pct(x) { return Math.round(x * 100) + '%'; }

  /* ---------- 真实模型（SAIG）小工具 ---------- */
  function hub() { return TT.hub || { aiOn: function () { return false; } }; }
  function aiOn() { return !!(hub().aiOn && hub().aiOn()); }
  function isSaig(d) { return /^saig/.test((d && d.source) || ''); }
  function failText(fallback) {
    var s = hub().aiStatus;
    if (s && s.code === 'BAD_OUTPUT') return fallback;
    return (s && s.message) || '模型暂不可用，已保留模板版本';
  }
  // 风格分小标签：TTPersona.check 的判别结果（认对打勾）
  function scorePill(ctx, c, pid) {
    var ok = c.best === pid && c.ok;
    return '<span class="ps-score' + (ok ? ' ps-score--ok' : ' ps-score--no') + '" title="TTPersona.check 风格分">' + (ok ? ctx.icon('check') : '') +
      '像' + ctx.esc(P.LIST[c.best].short) + ' ' + pct(c.score) + '</span>';
  }
  // 服务模式握手完成、模型状态变化时，正在看的性格/日记页重绘一次（让 SAIG 按钮出现）
  var renderedAi = null;
  if (TT.hub && TT.hub.on) TT.hub.on(function () {
    if (renderedAi !== null && renderedAi !== aiOn() && /^#\/(persona|diary)/.test(location.hash) && TT.ctx) TT.ctx.rerender();
  });

  function pbadge(ctx, id, extra) {
    var p = P.LIST[id] || P.LIST.gentle;
    return '<span class="ps-pbadge" style="color:' + p.color + ';background:' + p.soft + '">' + ctx.esc(p.name) + (extra || '') + '</span>';
  }
  function seg(ctx, on) {
    var tabs = [['', '选择性格'], ['compare', '三种说法'], ['test', '一致性自测']];
    return '<div class="seg seg--pill ps-seg" role="tablist">' + tabs.map(function (t) {
      return '<button role="tab" aria-selected="' + (t[0] === on) + '" class="' + (t[0] === on ? 'on' : '') + '" data-act="go" data-to="/persona' + (t[0] ? '/' + t[0] : '') + '">' + t[1] + '</button>';
    }).join('') + '</div>';
  }

  // 段落内容的短指纹（只用来让重绘认出「这段换了」）
  function textKey(s) { var h = 0; s = String(s || ''); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }

  /* ================= /persona ================= */
  var SCALE = { gentle: 0.56, lively: 0.62, calm: 0.72 };
  function pickHtml(ctx) {
    var cur = current(ctx), c = P.LIST[cur];
    var h = '<section class="hero ps-hero"><h1 class="hero__title">给豚豚选个性格</h1>' +
      '<div class="hero__sub">替你和同学的豚豚沟通、<br>写豚豚日记，都用这个口吻。</div>' +
      '<div class="hero__art" data-mid="art-' + cur + '">' + ctx.img(c.img, 0.82) + '</div></section>';   // 换性格时插画作为新节点弹出
    h += seg(ctx, '');
    h += '<div class="ps-cards">' + P.IDS.map(function (id) {
      var p = P.LIST[id], on = id === cur;
      return '<button class="card ps-card' + (on ? ' ps-card--on' : '') + '" data-act="ps:pick" data-id="' + id + '" aria-pressed="' + on + '" style="--ps-c:' + p.color + ';--ps-soft:' + p.soft + '">' +
        '<span class="ps-card__art">' + ctx.img(p.img, SCALE[id]) + '</span>' +
        '<span class="ps-card__main"><span class="ps-card__name">' + ctx.esc(p.name) + (on ? '<span class="badge badge--blue">' + ctx.icon('check') + '当前</span>' : '') + '</span>' +
        '<span class="ps-card__desc">' + ctx.esc(p.desc) + '</span></span>' +
        '<span class="ps-card__say">' + ctx.esc(p.sample) + '</span>' +
        '<span class="ps-card__marks">' + p.markers.summary.slice(0, 3).map(function (s) { return '<i>' + ctx.esc(s) + '</i>'; }).join('') + '</span>' +
        '</button>';
    }).join('') + '</div>';
    h += '<div class="note note--blue" style="margin-top:12px">' + ctx.icon('shield') + '<span>性格只改变说话方式：时间、地点、积分、谁婉拒了、为什么，一个字都不改。</span></div>';
    return h;
  }

  /* ================= /persona/compare ================= */
  var SHOW = ['matched', 'counter', 'privacy_refuse', 'ask_spend', 'decline', 'widen', 'delivered', 'timeout_refund', 'ask_location', 'thanks'];
  var CMP_VARS = { owner: '小禾', other: '林同学', kind: '带饭', item: '黄焖鸡米饭', from: '一食堂', place: '东区公共取餐点', time: '18:00 前', fee: 4, total: 19, round: 2, n: 3, reason: '一食堂排队久，还要绕一段路', field: '宿舍号' };
  var CMP_REASON = { privacy_refuse: '主人设置为不对外', decline: '主人这会儿在忙', counter: '一食堂排队久，还要绕一段路', ask_spend: '林同学想把跑腿费从 3 积分调到 4 积分' };
  function cmpVars(intent) { var v = {}, k; for (k in CMP_VARS) v[k] = CMP_VARS[k]; if (CMP_REASON[intent]) v.reason = CMP_REASON[intent]; return v; }
  function compareHtml(ctx) {
    var st = ctx.state, intent = st.intent || 'matched', vi = st.variant || 0;
    var vars = cmpVars(intent), uses = P.USES[intent] || [];
    var h = seg(ctx, 'compare');
    h += '<section class="card card--pad ps-sec"><h2 class="sec-title">' + ctx.icon('talk') + '同一件事，三种说法<small>换说法 ' + (vi + 1) + '</small></h2>' +
      '<div class="chips ps-chips">' + SHOW.map(function (i) {
        return '<button class="chip ' + (i === intent ? 'chip--on' : 'chip--line') + '" data-act="ps:intent" data-i="' + i + '">' + ctx.esc(P.INTENT_LABEL[i] || i) + '</button>';
      }).join('') + '</div>';
    var facts = uses.map(function (k) {
      var lab = { other: '对方', kind: '类型', item: '物品', from: '取件', place: '地点', time: '时间', fee: '跑腿费', total: '合计', round: '轮次', n: '人数', reason: '原因', owner: '主人' }[k] || k;
      var val = k === 'fee' || k === 'total' ? vars[k] + ' 积分' : k === 'round' ? '第 ' + vars[k] + ' 轮' : k === 'n' ? vars[k] + ' 位' : vars[k];
      return '<span class="ps-fact"><em>' + lab + '</em>' + ctx.esc(val) + '</span>';
    }).join('');
    h += '<div class="ps-facts-line">' + (facts || '<span class="ps-fact"><em>事实</em>无需额外事实</span>') + '</div></section>';
    var on = aiOn(), live = st.live || {};
    if (on) h += liveSummary(ctx, live, intent);
    h += '<div class="ps-says">' + P.IDS.map(function (id) {
      var p = P.LIST[id], n = P.variants(id, intent), t = P.say(id, intent, vars, vi % n), c = P.check(t, id);
      return '<div class="ps-say" style="--ps-c:' + p.color + ';--ps-soft:' + p.soft + '">' +
        '<div class="ps-say__who">' + '<span class="ps-say__ava">' + ctx.img(p.img, 0.36) + '</span>' + pbadge(ctx, id) +
        '<span class="ps-say__score" title="风格分">' + (c.best === id ? ctx.icon('check') : '') + '像' + ctx.esc(P.LIST[c.best].short) + ' ' + pct(c.score) + '</span></div>' +
        '<div class="ps-say__bubble">' + ctx.esc(t) + '</div>' +
        '<div class="ps-say__hits">' + c.hits.slice(0, 3).map(function (x) { return '<i>' + ctx.esc(x) + '</i>'; }).join('') + '</div>' +
        (on ? liveBox(ctx, live[intent + '|' + id], id) : '') + '</div>';
    }).join('') + '</div>';
    h += '<button class="btn btn--ghost btn--md btn--block" data-act="ps:variant" style="margin-top:12px">' + ctx.icon('swap') + '再换一种说法</button>';
    h += '<p class="hint" style="margin-top:10px">' + ctx.icon('info') + (on ? '模板句由 TTPersona.say() 生成；SAIG 句由真实模型现场生成，服务端核对事实原样出现、口吻被判别器认对才显示。' : '每句都由 TTPersona.say() 生成，事实原样出现，不联网。') + '</p>';
    return h;
  }
  // 一个性格的「SAIG 现场说一句」区域
  function liveBox(ctx, lv, id) {
    var h = '<div class="ps-live">';
    if (lv && lv.busy) h += '<div class="ps-live__head">' + ctx.aiThinking('SAIG 正在用' + P.LIST[id].short + '口吻说') + '</div>';
    else if (lv && lv.text) {
      h += '<div class="ps-live__head">' + ctx.aiTag(lv.source) + scorePill(ctx, lv.check, id) + (lv.attempts > 1 ? '<span class="ps-live__re">自动重写 1 次</span>' : '') + '</div>' +
        '<div class="ps-live__text">' + ctx.esc(lv.text) + '</div>';
    } else if (lv && lv.err) h += '<div class="ps-live__err">' + ctx.icon('alert') + '<span>' + ctx.esc(lv.err) + '</span>' + ctx.aiTag('rule') + '</div>';
    h += '<button class="btn btn--ghost btn--sm ps-live__btn" data-act="ps:say" data-id="' + id + '"' + (lv && lv.busy ? ' disabled' : '') + '>' + ctx.icon('sparkle') +
      (lv && lv.text ? '再让 SAIG 说一句' : '用 SAIG 现场说一句') + '</button></div>';
    return h;
  }
  // SAIG 现场说过的句子：被判别器认对几句（含被拒回落的）
  function liveStats(live) {
    var n = 0, ok = 0, first = 0, fail = 0, sum = 0;
    Object.keys(live).forEach(function (k) {
      var v = live[k]; if (!v || v.busy) return;
      if (v.err) { fail++; return; }
      n++; sum += v.check.score;
      if (v.check.ok && v.check.best === v.persona) ok++;
      if (v.first && v.first.ok && v.first.best === v.persona) first++;
    });
    return { n: n, ok: ok, first: first, fail: fail, avg: n ? sum / n : 0 };
  }
  function liveSummary(ctx, live, intent) {
    var s = liveStats(live), busy = P.IDS.some(function (id) { return live[intent + '|' + id] && live[intent + '|' + id].busy; });
    return '<div class="card card--pad ps-ai">' +
      '<div class="ps-ai__row">' + ctx.aiTag('saig', 'SAIG 已接入') + '<span class="ps-ai__txt">' + (s.n + s.fail ?
        '现场说了 <b>' + (s.n + s.fail) + '</b> 句，判别器认对 <b>' + s.ok + '</b> 句（一次就认对 ' + s.first + ' 句' + (s.fail ? '，' + s.fail + ' 句未通过、保留模板' : '') + '），平均风格分 ' + pct(s.avg) :
        '让真实模型按三种性格现场说同一件事，再用同一个判别器盲认') + '</span></div>' +
      '<button class="btn btn--primary btn--md btn--block" data-act="ps:sayall"' + (busy ? ' disabled' : '') + '>' + ctx.icon('sparkle') + '三种性格都用 SAIG 说一遍</button></div>';
  }
  function sayLive(ctx, pid, intent, done) {
    var st = ctx.stateOf('persona'), key = intent + '|' + pid;
    st.live = st.live || {};
    if (st.live[key] && st.live[key].busy) return;
    st.live[key] = { busy: true };
    ctx.rerender();
    hub().aiCall('/api/ai/persona-say', { persona: pid, intent: intent, vars: cmpVars(intent) }).then(function (r) {
      st.live[key] = r && r.text
        ? { persona: pid, text: r.text, source: 'saig:' + (r.model || ''), check: P.check(r.text, pid), attempts: r.attempts || 1, first: r.first || null }
        : { persona: pid, err: failText('SAIG 这句没通过性格或事实核对，保留模板说法') };
      if (/^#\/persona/.test(location.hash)) ctx.rerender();
      if (done) done();
    });
  }
  function sayChain(ctx, jobs) {
    if (!jobs.length) return;
    var j = jobs.shift();
    sayLive(ctx, j[0], j[1], function () { sayChain(ctx, jobs); });
  }

  /* ================= /persona/test ================= */
  function testHtml(ctx) {
    var st = ctx.state, r = st.result;
    var h = seg(ctx, 'test');
    h += '<section class="card card--pad ps-sec"><h2 class="sec-title">' + ctx.icon('pulse') + '性格一致性自测</h2>' +
      '<p class="ps-p">让三种豚豚把 ' + P.INTENTS.length + ' 种场景（找人、还价、隐私拒绝、要花积分、送达、退回……）的每一种说法都说一遍，再用风格判别器「盲认」是谁说的。认对了才算口吻一致。</p>';
    if (!r) h += '<button class="btn btn--primary btn--lg btn--block ps-run" data-act="ps:test">' + ctx.icon('zap') + '开始自测</button>';
    else {
      h += '<div class="kpis ps-kpis"><div class="kpi"><div class="k">测试句子</div><div class="v">' + r.total + '</div></div>' +
        '<div class="kpi"><div class="k">认对</div><div class="v">' + r.correct + '</div></div>' +
        '<div class="kpi"><div class="k">一致率</div><div class="v ps-good">' + pct(r.accuracy) + '</div></div></div>';
      h += '<div class="ps-bars">' + P.IDS.map(function (id) {
        var q = r.per[id], p = P.LIST[id];
        return '<div class="ps-barrow" style="--ps-c:' + p.color + '"><div class="ps-barrow__head">' + pbadge(ctx, id) +
          '<span><b>' + pct(q.accuracy) + '</b> 认对 · 风格分 ' + pct(q.avgScore) + '</span></div>' +
          '<div class="bar"><i style="width:' + pct(q.accuracy) + ';background:' + p.color + '"></i></div>' +
          '<div class="ps-barrow__sub">' + q.correct + ' / ' + q.total + ' 句被认成「' + ctx.esc(p.name) + '」</div></div>';
      }).join('') + '</div>';
      h += '<div class="ps-matrix" role="table" aria-label="混淆矩阵"><div class="ps-matrix__row ps-matrix__head" role="row"><span role="columnheader">实际 \\ 判为</span>' + P.IDS.map(function (id) { return '<span role="columnheader">' + ctx.esc(P.LIST[id].short) + '</span>'; }).join('') + '</div>' +
        P.IDS.map(function (a) {
          return '<div class="ps-matrix__row" role="row"><span role="rowheader">' + ctx.esc(P.LIST[a].name) + '</span>' + P.IDS.map(function (b) {
            var n = (r.confusion[a] || {})[b] || 0;
            return '<span role="cell" class="' + (a === b ? 'ps-diag' : n ? 'ps-miss' : '') + '">' + n + '</span>';
          }).join('') + '</div>';
        }).join('') + '</div>';
      h += '<button class="btn btn--ghost btn--md btn--block" data-act="ps:test" style="margin-top:12px">' + ctx.icon('swap') + '重新自测</button>';
    }
    h += '</section>';
    // 判别依据
    h += '<section class="card card--pad ps-sec"><h2 class="sec-title">' + ctx.icon('list') + '怎么认出是谁说的</h2>' + P.IDS.map(function (id) {
      var p = P.LIST[id];
      return '<div class="ps-rule" style="--ps-c:' + p.color + ';--ps-soft:' + p.soft + '">' + pbadge(ctx, id) + '<ul>' + p.markers.summary.map(function (s) { return '<li>' + ctx.esc(s) + '</li>'; }).join('') + '</ul></div>';
    }).join('') + '</section>';
    // 自己写一句
    var who = st.tryP || current(ctx), txt = st.tryText == null ? P.say(who, 'counter', cmpVars('counter'), 1) : st.tryText;
    var c = txt.trim() ? P.check(txt, who) : null;
    h += '<section class="card card--pad ps-sec"><h2 class="sec-title">' + ctx.icon('edit') + '自己写一句试试</h2>' +
      '<div class="seg ps-seg-sm">' + P.IDS.map(function (id) { return '<button class="' + (id === who ? 'on' : '') + '" data-act="ps:tryp" data-id="' + id + '">' + ctx.esc(P.LIST[id].name) + '</button>'; }).join('') + '</div>' +
      '<label class="field"><span>想让「' + ctx.esc(P.LIST[who].name) + '」的豚豚这样说：</span><textarea class="textarea ps-try" id="psTry" rows="4" maxlength="120">' + ctx.esc(txt) + '</textarea></label>' +
      (c ? '<div class="ps-tryres ' + (c.ok ? 'ps-tryres--ok' : 'ps-tryres--no') + '">' + ctx.icon(c.ok ? 'checkCircle' : 'alert') +
        '<div><b>' + (c.ok ? '像「' + ctx.esc(P.LIST[who].name) + '」' : '更像「' + ctx.esc(P.LIST[c.best].name) + '」') + '</b>，风格分 ' + pct(c.score) +
        '<div class="ps-tryres__sub">' + (c.hits.length ? '命中：' + c.hits.map(function (x) { return ctx.esc(x); }).join('、') : '没有命中这个性格的标记') +
        (c.flags.length ? '；扣分：' + c.flags.map(function (x) { return ctx.esc(x); }).join('、') : '') + '</div></div></div>' : '') +
      '</section>';
    if (aiOn()) h += aiTestHtml(ctx) + chatHtml(ctx);
    return h;
  }

  // SAIG 现场盲测：3 种性格 × 3 个场景，真实模型说、同一个判别器认
  var AI_INTENTS = ['matched', 'counter', 'privacy_refuse'];
  function aiTestHtml(ctx) {
    var st = ctx.state, live = st.live || {}, keys = [];
    P.IDS.forEach(function (id) { AI_INTENTS.forEach(function (i) { keys.push(i + '|' + id); }); });
    var sub = {}; keys.forEach(function (k) { if (live[k]) sub[k] = live[k]; });
    var s = liveStats(sub), busy = keys.some(function (k) { return live[k] && live[k].busy; }), any = keys.some(function (k) { return live[k]; });
    var h = '<section class="card card--pad ps-sec"><h2 class="sec-title">' + ctx.icon('sparkle') + 'SAIG 现场一致性' + ctx.aiTag('saig', 'SAIG') + '</h2>' +
      '<p class="ps-p">让真实模型用三种性格各说 ' + AI_INTENTS.length + ' 个场景（' + AI_INTENTS.map(function (i) { return P.INTENT_LABEL[i]; }).join('、') + '），再用上面同一个判别器盲认。服务端还会核对事实是否原样说出，没通过就自动重写 1 次。</p>';
    if (any) {
      h += '<div class="kpis ps-kpis"><div class="kpi"><div class="k">SAIG 句子</div><div class="v">' + (s.n + s.fail) + '</div></div>' +
        '<div class="kpi"><div class="k">认对</div><div class="v ps-good">' + s.ok + '</div></div>' +
        '<div class="kpi"><div class="k">平均风格分</div><div class="v">' + (s.n ? pct(s.avg) : '—') + '</div></div></div>';
      h += '<div class="ps-aigrid">' + P.IDS.map(function (id) {
        var p = P.LIST[id];
        return '<div class="ps-aigrid__row" style="--ps-c:' + p.color + ';--ps-soft:' + p.soft + '">' + pbadge(ctx, id) + AI_INTENTS.map(function (i) {
          var v = live[i + '|' + id];
          return '<div class="ps-aigrid__cell"><span class="ps-aigrid__k">' + ctx.esc(P.INTENT_LABEL[i]) + '</span>' +
            (!v ? '<span class="ps-aigrid__t">—</span>' : v.busy ? ctx.aiThinking() : v.err ? '<span class="ps-live__err">' + ctx.esc(v.err) + '</span>' :
              '<span class="ps-aigrid__t">' + ctx.esc(v.text) + '</span>' + scorePill(ctx, v.check, id)) + '</div>';
        }).join('') + '</div>';
      }).join('') + '</div>';
      if (s.n) h += '<p class="hint">' + ctx.icon('info') + '一次就被认对 ' + s.first + ' / ' + s.n + ' 句' + (s.fail ? '；' + s.fail + ' 句两次都没通过，界面保留模板说法' : '') + '。</p>';
    }
    h += '<button class="btn btn--primary btn--md btn--block" data-act="ps:aitest"' + (busy ? ' disabled' : '') + '>' + ctx.icon('zap') + (any ? '再测一遍' : '开始 SAIG 盲测（9 句）') + '</button></section>';
    return h;
  }

  // 和豚豚实时聊天：TT.hub.chat（/api/ai/tt-reply），每条模型回复都过 TTPersona.check
  function chatHtml(ctx) {
    var st = ctx.state, who = st.chatP || current(ctx), log = (st.chat && st.chat[who]) || [];
    var replies = log.filter(function (m) { return m.role === 'assistant' && m.check; });
    var ok = replies.filter(function (m) { return m.check.ok && m.check.best === who; }).length;
    var avg = replies.length ? replies.reduce(function (a, m) { return a + m.check.score; }, 0) / replies.length : 0;
    var h = '<section class="card card--pad ps-sec ps-chat"><h2 class="sec-title">' + ctx.icon('talk') + '和豚豚聊两句' + ctx.aiTag('saig', 'SAIG 实时') + '</h2>' +
      '<div class="seg ps-seg-sm">' + P.IDS.map(function (id) { return '<button class="' + (id === who ? 'on' : '') + '" data-act="ps:chatp" data-id="' + id + '">' + ctx.esc(P.LIST[id].name) + '</button>'; }).join('') + '</div>';
    if (replies.length) h += '<div class="ps-chat__sum">' + replies.length + ' 条回复 · 认成「' + ctx.esc(P.LIST[who].name) + '」' + ok + ' 条 · 平均风格分 ' + pct(avg) + '</div>';
    h += '<div class="ps-chat__log">' + (log.length ? log.map(function (m) {
      if (m.role === 'user') return '<div class="ps-chat__msg ps-chat__msg--me"><span>' + ctx.esc(m.content) + '</span></div>';
      if (m.err) return '<div class="ps-chat__msg ps-chat__msg--err">' + ctx.icon('alert') + '<span>' + ctx.esc(m.err) + '</span></div>';
      return '<div class="ps-chat__msg ps-chat__msg--tt"><span>' + ctx.esc(m.content) + '</span><div class="ps-chat__meta">' + ctx.aiTag(m.source) + scorePill(ctx, m.check, who) + '</div></div>';
    }).join('') : '<div class="ps-chat__empty">发一句话，看看「' + ctx.esc(P.LIST[who].name) + '」的豚豚怎么回。每条回复都会被风格判别器打分。</div>') +
      (st.chatBusy ? '<div class="ps-chat__msg ps-chat__msg--tt">' + ctx.aiThinking('豚豚在想') + '</div>' : '') + '</div>';
    h += '<form class="ps-chat__form" data-form="ps-chat"><input class="input" id="psChat" maxlength="80" autocomplete="off" placeholder="比如：今晚能帮我带份饭吗？"' + (st.chatBusy ? ' disabled' : '') + '>' +
      '<button class="btn btn--primary btn--md" type="submit"' + (st.chatBusy ? ' disabled' : '') + '>' + ctx.icon('send') + '发送</button></form>';
    return h + '</section>';
  }
  function sendChat(ctx, text) {
    var st = ctx.stateOf('persona'), who = st.chatP || current(ctx);
    text = String(text || '').trim();
    if (!text || st.chatBusy) return;
    st.chat = st.chat || {};
    var log = st.chat[who] = st.chat[who] || [];
    log.push({ role: 'user', content: text });
    st.chatBusy = true;
    ctx.rerender();
    var msgs = log.filter(function (m) { return !m.err; }).slice(-10).map(function (m) { return { role: m.role, content: m.content }; });
    hub().chat(msgs, who).then(function (reply) {
      st.chatBusy = false;
      if (reply) log.push({ role: 'assistant', content: reply, source: 'saig:' + ((hub().ai && hub().ai.model) || ''), check: P.check(reply, who) });
      else log.push({ role: 'assistant', err: failText('模型暂不可用') });
      if (/^#\/persona\/test/.test(location.hash)) ctx.rerender();
    });
  }

  TT.page({
    id: 'persona',
    match: /^\/persona(?:\/(compare|test))?$/,
    render: function (ctx, m) {
      var tab = m[1] || '';
      renderedAi = aiOn();
      return { title: '豚豚性格', back: '/me', tab: null, html: '<div class="ps">' + (tab === 'compare' ? compareHtml(ctx) : tab === 'test' ? testHtml(ctx) : pickHtml(ctx)) + '</div>',
        bar: tab ? '' : '<button class="btn btn--primary btn--lg btn--block" data-act="go" data-to="/diary">' + ctx.icon('book') + '看看豚豚日记</button>' };
    },
    actions: {
      'ps:pick': function (ctx, el) {
        var id = el.getAttribute('data-id'); if (!P.LIST[id]) return;
        ctx.save('persona/' + me(ctx), id);
        if (ctx.hub && ctx.hub.syncPrefs) try { ctx.hub.syncPrefs(); } catch (e) {}
        ctx.toast('已换成「' + P.LIST[id].name + '」，豚豚之后会这样说话', 'ok');
        ctx.rerender();
      },
      'ps:intent': function (ctx, el) { ctx.state.intent = el.getAttribute('data-i'); ctx.state.variant = 0; ctx.rerender(); },
      'ps:variant': function (ctx) { ctx.state.variant = (ctx.state.variant || 0) + 1; ctx.rerender(); },
      'ps:test': function (ctx) { ctx.state.result = P.selfTest(); ctx.rerender(); },
      'ps:say': function (ctx, el) { if (aiOn()) sayLive(ctx, el.getAttribute('data-id'), ctx.state.intent || 'matched'); },
      'ps:sayall': function (ctx) { var i = ctx.state.intent || 'matched'; if (aiOn()) sayChain(ctx, P.IDS.map(function (id) { return [id, i]; })); },
      'ps:aitest': function (ctx) {
        if (!aiOn()) return;
        var jobs = [];
        AI_INTENTS.forEach(function (i) { P.IDS.forEach(function (id) { jobs.push([id, i]); }); });
        sayChain(ctx, jobs);
      },
      'ps:chatp': function (ctx, el) { ctx.state.chatP = el.getAttribute('data-id'); ctx.rerender(); },
      'ps:tryp': function (ctx, el) { ctx.state.tryP = el.getAttribute('data-id'); ctx.rerender(); }
    },
    onSubmit: function (ctx, form) {
      if (form.getAttribute('data-form') !== 'ps-chat') return;
      var el = document.getElementById('psChat'), v = el ? el.value : '';
      if (el) el.value = '';
      if (aiOn()) sendChat(ctx, v);
    },
    // 只响应 input（重绘会让旧输入框失焦并补发 change，若也重绘会重入 innerHTML）
    onChange: function (ctx, el, ev) {
      if (el.id !== 'psTry' || (ev && ev.type !== 'input') || ctx.state.busy) return;
      ctx.state.tryText = el.value; ctx.state.busy = true;
      try { ctx.rerender(); } finally { ctx.state.busy = false; }
    }
  });

  /* ================= /diary ================= */
  function allDiaries(ctx) {
    var mine = stored(ctx).slice().sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
    return { mine: mine, demo: samples() };
  }
  function find(ctx, id) {
    var a = allDiaries(ctx), all = a.mine.concat(a.demo);
    for (var i = 0; i < all.length; i++) if (all[i].id === id) return { d: all[i], demo: a.demo.indexOf(all[i]) >= 0 };
    return null;
  }
  var TONE = { green: 'green', amber: 'amber', gray: 'gray', blue: 'soft' };
  function diaryCard(ctx, d0, demo) {
    var d = withAI(ctx, d0, d0.persona), f = d.facts || {}, p = P.LIST[d.persona] || P.LIST.gentle;
    return '<button class="card ps-dcard" data-act="go" data-to="/diary/' + ctx.esc(d.id) + '" style="--ps-c:' + p.color + ';--ps-soft:' + p.soft + '">' +
      '<span class="ps-dcard__top"><span class="ps-dcard__date">' + ctx.icon('calendar') + ctx.esc(d.dateText || d.date) + '</span>' + pbadge(ctx, d.persona) + (demo ? '<span class="badge badge--gray">示例</span>' : '') + (isSaig(d) ? ctx.aiTag(d.source) : '') + '</span>' +
      '<span class="ps-dcard__title">' + ctx.esc(d.title) + '</span>' +
      '<span class="ps-dcard__hl">' + ctx.esc((d.highlights && d.highlights[0]) || '') + '</span>' +
      '<span class="ps-dcard__foot"><span>' + ctx.esc(nm(d.viewer)) + '的豚豚 · ' + ctx.esc(f.kind || '') + (f.fee != null ? ' · ' + f.fee + ' 积分' : '') + '</span>' +
      '<span class="badge badge--' + (TONE[f.tone] || 'soft') + '">' + ctx.esc(f.outcomeShort || '') + '</span>' + ctx.icon('chevRight', 'chev') + '</span>' +
      '</button>';
  }
  TT.page({
    id: 'diary',
    live: true,
    match: /^\/diary$/,
    render: function (ctx) {
      renderedAi = aiOn();
      var a = allDiaries(ctx), cur = P.LIST[current(ctx)];
      var h = '<div class="ps"><section class="hero ps-hero ps-hero--diary"><h1 class="hero__title">豚豚日记</h1>' +
        '<div class="hero__sub">每张互助单结束后，<br>豚豚用自己的口吻记下来，<br>每一句都能核对。</div>' +
        '<div class="hero__art">' + ctx.img('tt-star', 0.72) + '</div></section>';
      h += '<div class="ps-now card card--pad">' + ctx.img(cur.img, 0.34) + '<div><b>现在的豚豚：' + ctx.esc(cur.name) + '</b><div class="ps-now__sub">新日记会用这个口吻来写</div></div>' +
        '<button class="btn btn--outline btn--sm" data-act="go" data-to="/persona">换性格</button></div>';
      h += '<h2 class="sec-title ps-h2">' + ctx.icon('book') + '我的日记<small>' + a.mine.length + ' 篇</small></h2>';
      h += a.mine.length ? '<div class="ps-dlist" data-stagger>' + a.mine.map(function (d) { return diaryCard(ctx, d, false); }).join('') + '</div>'
        : '<div class="card card--pad ps-empty">' + ctx.img('tt-peek', 0.6) + '<div><b>还没有自己的日记</b><p>在「豚豚」里发一张互助单，完成或撤回后，豚豚会自动写一篇。</p></div></div>';
      h += '<h2 class="sec-title ps-h2">' + ctx.icon('sparkle') + '示例日记<small>3 种性格各一篇</small></h2>';
      h += '<div class="ps-dlist" data-stagger>' + a.demo.map(function (d) { return diaryCard(ctx, d, true); }).join('') + '</div>';
      h += '<p class="foot-note">日记里的同学都是虚构示例 · 金额均为虚拟积分</p></div>';
      return { title: '豚豚日记', back: '/me', tab: null, html: h };
    }
  });

  /* ================= /diary/:id ================= */
  // 模型版本存放：自己的日记（原性格）→ diary/<我>（TTDiary.upsert，source:'saig:<模型>'）；示例日记、换性格重写 → diary-ai/<我>['<id>|<性格>']
  // 读取时一律再跑一遍 verify + claims + 口吻判别，不过就当没有（显示模板）。
  function aiKey(ctx) { return 'diary-ai/' + me(ctx); }
  function aiCache(ctx) { var c = ctx.load(aiKey(ctx), {}); return c && typeof c === 'object' && !Array.isArray(c) ? c : {}; }
  function hasMsgs(d) { return !!(d.messages && d.messages.length); }
  function tplOf(d, p) { return D.fromThread(d.messages, d.viewer, { persona: p, tz: d.tz }); }
  function aiOk(d) { try { return D.verify(d).ok && D.claims(d).ok && P.check(D.textOf(d), d.persona).ok; } catch (e) { return false; } }
  function withAI(ctx, d, p) {
    if (p === d.persona && isSaig(d)) return d;
    var base = p !== d.persona && hasMsgs(d) ? tplOf(d, p) : d;
    var c = hasMsgs(d) ? aiCache(ctx)[d.id + '|' + p] : null;
    if (c && c.paragraphs) { var m = D.withTexts(base, c, c.source); if (aiOk(m)) return m; }
    return base;
  }
  function personaOf(ctx, d) { var st = ctx.stateOf('diary-detail'); return st.rewrite && st.rewriteFor === d.id ? st.rewrite : d.persona; }
  function view(ctx, d) {
    var st = ctx.stateOf('diary-detail'), p = personaOf(ctx, d);
    if (st.tpl && st.tpl[d.id + '|' + p] && hasMsgs(d)) return tplOf(d, p);   // 「看模板版本」
    return withAI(ctx, d, p);
  }
  function onDiary(id) { return location.hash.replace(/^#/, '') === '/diary/' + id; }
  function saveAI(ctx, d, p, m) {
    var mine = me(ctx), list = ctx.load('diary/' + mine, []);
    var own = p === d.persona && d.viewer === mine && Array.isArray(list) && list.some(function (x) { return x && x.id === d.id; });
    if (own) {
      m.id = d.id; if (d.thread) m.thread = d.thread; if (d._sig != null) m._sig = d._sig;   // 保留 _sig：a2a 同步不会再用模板覆盖
      ctx.save('diary/' + mine, D.upsert(list, m));
    } else {
      var c = aiCache(ctx);
      c[d.id + '|' + p] = { title: m.title, mood: m.mood, paragraphs: m.paragraphs, highlights: m.highlights, source: m.source, check: m.aiCheck, at: m.aiAt };
      var ks = Object.keys(c).sort(function (a, b) { return (c[b].at || 0) - (c[a].at || 0); });
      ks.slice(30).forEach(function (k) { delete c[k]; });
      ctx.save(aiKey(ctx), c);
    }
  }
  function runDiaryAI(ctx, d, p) {
    var st = ctx.stateOf('diary-detail'), key = d.id + '|' + p;
    st.busy = st.busy || {}; st.tried = st.tried || {}; st.err = st.err || {}; st.tpl = st.tpl || {};
    if (st.busy[key] || !aiOn() || !hasMsgs(d)) return;
    st.busy[key] = true; st.tried[key] = true; delete st.err[key];
    if (onDiary(d.id)) ctx.rerender();
    hub().aiCall('/api/ai/diary', { messages: d.messages, viewer: d.viewer, persona: p, tz: d.tz }).then(function (r) {
      st.busy[key] = false;
      if (r && r.diary) {
        var base = p === d.persona && !isSaig(d) ? d : tplOf(d, p);
        var m = D.withTexts(base, { title: r.diary.title, mood: r.diary.mood, paragraphs: r.diary.paragraphs, highlights: r.diary.highlights, at: Date.now(),
          check: { passed: r.verify && r.verify.passed, total: r.verify && r.verify.total, style: r.style && r.style.score, attempts: r.attempts || 1 } }, 'saig:' + (r.model || ''));
        if (aiOk(m)) { saveAI(ctx, d, p, m); delete st.tpl[key]; } else st.err[key] = '模型版本没通过本机复核，已保留模板版本';
      } else st.err[key] = failText('SAIG 写的这篇没通过逐条核对，已保留模板版本');
      if (onDiary(d.id)) ctx.rerender();
    });
  }
  // 正文上方的来源条：SAIG 生成 / 规则模板 + 重写按钮
  function aiBar(ctx, base, d) {
    var st = ctx.stateOf('diary-detail'), key = base.id + '|' + d.persona, busy = st.busy && st.busy[key], err = st.err && st.err[key];
    var showTpl = st.tpl && st.tpl[key], c = d.aiCheck || {};
    var h = '<div class="card card--pad ps-ai ps-ai--diary">';
    if (busy) h += '<div class="ps-ai__row">' + ctx.aiThinking('豚豚正在用 SAIG 按「' + P.LIST[d.persona].name + '」口吻重写，写完逐条核对') + '</div>';
    else if (isSaig(d)) {
      h += '<div class="ps-ai__row">' + ctx.aiTag(d.source) + '<span class="ps-ai__txt">正文由 SAIG 按「' + ctx.esc(P.LIST[d.persona].name) + '」口吻写成，已通过 ' +
        (c.total ? c.passed + '/' + c.total : '全部') + ' 项核对' + (c.attempts > 1 ? '（自动重写 1 次）' : '') + '</span></div>' +
        '<div class="ps-ai__acts"><button class="btn btn--ghost btn--sm" data-act="ps:tpl" data-id="' + ctx.esc(base.id) + '">' + ctx.icon('doc') + '看模板版本</button>' +
        '<button class="btn btn--ghost btn--sm" data-act="ps:ai" data-id="' + ctx.esc(base.id) + '">' + ctx.icon('sparkle') + '再写一遍</button></div>';
    } else {
      h += '<div class="ps-ai__row">' + ctx.aiTag('rule') + '<span class="ps-ai__txt">' + (err ? ctx.esc(err) : showTpl ? '这是模板版本，可和 SAIG 版本对照' : '正文是模板生成的') + '</span></div>' +
        '<div class="ps-ai__acts">' + (showTpl ? '<button class="btn btn--ghost btn--sm" data-act="ps:tpl" data-id="' + ctx.esc(base.id) + '">' + ctx.icon('sparkle') + '回到 SAIG 版本</button>' : '') +
        '<button class="btn btn--primary btn--sm" data-act="ps:ai" data-id="' + ctx.esc(base.id) + '">' + ctx.icon('sparkle') + '让豚豚用 SAIG 重写</button></div>';
    }
    return h + '</div>';
  }
  function factsStrip(ctx, d) {
    var f = d.facts || {};
    var tiles = [['coins', '费用', f.fee == null ? '—' : ctx.pts(f.fee, 19)], ['pin', '地点', ctx.esc(f.place || '—')], ['clock', '时间', ctx.esc(f.time || '—')],
      ['checkCircle', '结果', '<span class="badge badge--' + (TONE[f.tone] || 'soft') + '">' + ctx.esc(f.outcomeShort || '—') + '</span>']];
    return '<div class="ps-strip">' + tiles.map(function (t) { return '<div class="ps-strip__tile">' + ctx.icon(t[0]) + '<span class="ps-strip__k">' + t[1] + '</span><span class="ps-strip__v">' + t[2] + '</span></div>'; }).join('') + '</div>';
  }
  function moreFacts(ctx, d) {
    var f = d.facts || {};
    var rows = [['user', '对方', f.counterpart], ['cube', '事项', (f.kind || '') + (f.item ? '（' + f.item + '）' : '')], ['route', '取件', f.pickup],
      ['wallet', f.kind === '带饭' ? '代垫餐费' : '代垫物品费', f.budget ? f.budget + ' 积分' : ''], ['lock', '冻结', f.frozen != null ? f.frozen + ' 积分' : ''],
      ['users', '匹配', f.rounds ? '第 ' + f.rounds + ' 轮成交 · 共问 ' + f.asked + ' 位' : (f.asked ? '共问 ' + f.asked + ' 位' : '')]];
    return '<div class="kv ps-kv">' + rows.filter(function (r) { return r[2]; }).map(function (r) {
      return '<div class="kv__row">' + ctx.icon(r[0]) + '<span class="k">' + r[1] + '</span><span class="v v--r">' + ctx.esc(r[2]) + '</span></div>';
    }).join('') + '</div>';
  }
  function timelineHtml(ctx, d) {
    return '<div class="tl ps-tl">' + (d.timeline || []).map(function (t) {
      return '<div class="tl__item' + (t.tone === 'warn' ? ' ps-tl--warn' : '') + '"><span class="tl__dot">' + ctx.icon(t.tone === 'warn' ? 'minus' : 'check') + '</span>' +
        '<div class="tl__text"><time>' + ctx.esc(t.time) + '</time><span>' + ctx.esc(t.label) + '</span></div></div>';
    }).join('') + '</div>';
  }
  function verifyHtml(ctx, d, open) {
    var v = d.messages && d.messages.length ? D.verify(d) : null;
    if (!v) return '<div class="note">' + ctx.icon('info') + '<span>这篇日记没有附带原始协商记录，无法核对。</span></div>';
    var raw = '[\n' + d.messages.map(function (x) { return '  ' + JSON.stringify(x); }).join(',\n') + '\n]';   // 一条消息一行，合法 JSON
    return '<details class="card ps-verify"' + (open ? ' open' : '') + '><summary>' + ctx.icon('shield') + '<b>核对原始协商记录</b>' +
      '<span class="badge badge--' + (v.ok ? 'green' : 'red') + '">' + v.passed + '/' + v.total + ' 项通过</span>' + ctx.icon('chevDown', 'ps-verify__chev') + '</summary>' +
      '<div class="ps-verify__body"><ul class="ps-checks">' + v.checks.map(function (c) {
        return '<li class="' + (c.ok ? 'ok' : 'bad') + '">' + ctx.icon(c.ok ? 'checkCircle' : 'alert') + '<div><b>' + ctx.esc(c.label) + '</b><span>' + ctx.esc(c.detail) + '</span></div></li>';
      }).join('') + '</ul>' +
      '<div class="ps-raw__head"><b>原始消息 · ' + d.messages.length + ' 条</b><span>tuntun-a2a/1.x · 线程 ' + ctx.esc(d.thread || '') + '</span></div>' +
      '<pre class="json ps-json" tabindex="0" aria-label="原始协商记录 JSON">' + ctx.esc(raw) + '</pre></div></details>';
  }

  TT.page({
    id: 'diary-detail',
    match: /^\/diary\/([\w-]+)$/,
    render: function (ctx, m) {
      var hit = find(ctx, m[1]);
      if (!hit) return { title: '豚豚日记', back: '/diary', html: '<div class="card card--pad empty">' + ctx.img('tt-peek', 0.7) + '<p>找不到这篇日记</p></div>' };
      renderedAi = aiOn();
      var base = hit.d, d = view(ctx, base), meta = P.LIST[d.persona] || P.LIST.gentle;
      var h = '<div class="ps">';
      h += '<section class="card ps-head" style="--ps-c:' + meta.color + ';--ps-soft:' + meta.soft + '">' +
        '<div class="ps-head__meta"><span class="ps-dcard__date">' + ctx.icon('calendar') + ctx.esc(d.dateText || d.date) + '</span>' + (hit.demo ? '<span class="badge badge--gray">示例</span>' : '') + '</div>' +
        '<h1 class="ps-head__title">' + ctx.esc(d.title) + '</h1>' +
        '<div class="ps-head__tags">' + pbadge(ctx, d.persona, '的豚豚') + '<span class="badge badge--soft">心情 · ' + ctx.esc(d.mood) + '</span></div>' +
        '<span class="ps-head__art" data-mid="hart-' + d.persona + '">' + ctx.img(meta.img, d.persona === 'calm' ? 0.62 : 0.5) + '</span></section>';
      if (base.messages && base.messages.length) {
        h += '<div class="ps-rew"><span>换个性格重写：</span><div class="seg seg--pill">' + P.IDS.map(function (id) {
          return '<button class="' + (id === d.persona ? 'on' : '') + '" data-act="ps:rewrite" data-id="' + id + '">' + ctx.esc(P.LIST[id].short) + '</button>';
        }).join('') + '</div></div>';
      }
      h += factsStrip(ctx, d);
      if (hasMsgs(base) && (aiOn() || isSaig(d))) h += aiBar(ctx, base, d);
      // 段落按内容识别：重写（换性格 / SAIG 重写）后新段落依次浮现，没变的段落不动
      h += '<section class="card card--pad ps-body">' + d.paragraphs.map(function (s, i) { return '<p data-mid="p' + i + '-' + textKey(s) + '">' + ctx.esc(s) + '</p>'; }).join('') +
        '<div class="ps-sign">—— ' + ctx.esc(nm(d.viewer)) + '的豚豚（' + ctx.esc(meta.name) + '）' + ctx.aiTag(isSaig(d) ? d.source : 'rule') + '</div></section>';
      h += '<section class="card card--pad ps-sec"><h2 class="sec-title">' + ctx.icon('clipboard') + '关键事实</h2>' + moreFacts(ctx, d) + '</section>';
      h += '<section class="card card--pad ps-sec"><h2 class="sec-title">' + ctx.icon('clock') + '时间线<small>' + (d.timeline || []).length + ' 个节点</small></h2>' + timelineHtml(ctx, d) + '</section>';
      h += verifyHtml(ctx, d, ctx.state.open === d.id);
      h += '<p class="foot-note">豚豚日记 · 虚拟积分沙盒 · 虚构示例</p></div>';
      return { title: '日记详情', back: '/diary', tab: null, html: h,
        bar: '<div class="btn-row"><button class="btn btn--outline btn--lg" data-act="ps:copy" data-id="' + ctx.esc(base.id) + '">' + ctx.icon('doc') + '复制文字</button>' +
          '<button class="btn btn--primary btn--lg ps-sharebtn" data-act="ps:share" data-id="' + ctx.esc(base.id) + '">' + ctx.icon('image') + '一键生成分享图</button></div>' };
    },
    actions: {
      'ps:rewrite': function (ctx, el) {
        var m = /^\/diary\/([\w-]+)$/.exec(location.hash.replace(/^#/, ''));
        ctx.state.rewrite = el.getAttribute('data-id'); ctx.state.rewriteFor = m && m[1]; ctx.rerender();
        // 模型可用时，换性格也交给 SAIG 写（先显示模板，写完替换）
        var hit = m && find(ctx, m[1]);
        if (hit && aiOn() && !isSaig(view(ctx, hit.d))) runDiaryAI(ctx, hit.d, ctx.state.rewrite);
      },
      'ps:ai': function (ctx, el) {
        var hit = find(ctx, el.getAttribute('data-id')); if (!hit) return;
        if (!aiOn()) { ctx.toast('服务端未配置模型，先看模板版本', 'info'); return; }
        var p = personaOf(ctx, hit.d), st = ctx.stateOf('diary-detail');
        if (st.tpl) delete st.tpl[hit.d.id + '|' + p];
        runDiaryAI(ctx, hit.d, p);
      },
      'ps:tpl': function (ctx, el) {
        var hit = find(ctx, el.getAttribute('data-id')); if (!hit) return;
        var st = ctx.stateOf('diary-detail'), key = hit.d.id + '|' + personaOf(ctx, hit.d);
        st.tpl = st.tpl || {}; st.tpl[key] = !st.tpl[key]; ctx.rerender();
      },
      'ps:copy': function (ctx, el) {
        var hit = find(ctx, el.getAttribute('data-id')); if (!hit) return;
        var txt = D.toText(view(ctx, hit.d));
        var done = function () { ctx.toast('日记文字已复制', 'ok'); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, function () { ctx.toast('复制失败，请手动选择文字', 'error'); });
        else ctx.toast('当前浏览器不支持一键复制', 'error');
      },
      'ps:share': function (ctx, el) {
        var hit = find(ctx, el.getAttribute('data-id')); if (!hit) return;
        var d = view(ctx, hit.d);
        var file = '豚豚日记-' + d.date + '-' + nm(d.viewer) + '.png';
        ctx.sheet({
          title: '分享图预览',
          html: '<div class="ps-share"><div class="ps-share__frame"><div class="ps-share__loading">' + ctx.img('tt-chat', 0.8) + '<span>豚豚正在画…</span></div><img class="ps-share__img" alt="豚豚日记分享图：' + ctx.esc(d.title) + '" hidden></div>' +
            '<p class="hint">' + ctx.icon('lock') + '图片只在本机生成，不会上传；无二维码、无品牌标识</p>' +
            '<div class="btn-row ps-share__acts"><button class="btn btn--outline btn--lg" data-close="1">关闭</button>' +
            '<a class="btn btn--primary btn--lg ps-share__save" download="' + ctx.esc(file) + '" aria-disabled="true">' + ctx.icon('download') + '保存图片</a></div></div>',
          mount: function (wrap) {
            var cv = document.createElement('canvas');
            D.drawShareCard(cv, d, { scale: 2 }).then(function () {
              var url = cv.toDataURL('image/png');
              var im = wrap.querySelector('.ps-share__img'), a = wrap.querySelector('.ps-share__save'), ld = wrap.querySelector('.ps-share__loading');
              im.src = url; im.hidden = false; if (ld) ld.remove();
              a.href = url; a.removeAttribute('aria-disabled');
            }).catch(function (e) { ctx.toast('分享图生成失败：' + e.message, 'error'); });
          }
        });
      }
    },
    mount: function (ctx, mm) {
      var det = document.querySelector('.ps-verify');
      // 重绘会保留这个节点（外壳按差异更新），监听只挂一次
      if (det && !det._ttBound) det._ttBound = true;
      else det = null;
      if (det) det.addEventListener('toggle', function () {
        var m = /^\/diary\/([\w-]+)$/.exec(location.hash.replace(/^#/, ''));
        ctx.state.open = det.open && m ? m[1] : null;
      });
      // 模板日记打开时自动让 SAIG 写一次（每篇每种性格只自动试一次；失败就留在模板版本）
      var hit = mm && find(ctx, mm[1]);
      if (!hit || !aiOn() || !hasMsgs(hit.d)) return;
      var st = ctx.stateOf('diary-detail'), p = personaOf(ctx, hit.d), key = hit.d.id + '|' + p;
      if (isSaig(view(ctx, hit.d)) || (st.tpl && st.tpl[key]) || (st.tried && st.tried[key])) return;
      setTimeout(function () { if (onDiary(hit.d.id)) runDiaryAI(ctx, hit.d, p); }, 0);
    }
  });
})();
