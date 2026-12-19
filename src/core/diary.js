/* 豚豚 · 豚豚日记（#16）
   把一张互助单（thread：tuntun-a2a/1.0 消息数组，按 ts 升序）写成给主人看的日记：
   - fromThread(thread, viewerOwnerId, opts) → diary：用「看日记的主人」自家豚豚的性格（opts.persona 或主人设置）来写，
     如实记录：每一轮问了谁、谁婉拒及原因、还价（费用/时间/地点）、隐私拒绝（info.ask/info.reply）、主人每次确认
     （owner.ask/owner.reply）、冻结/履约/收货/结算、互评；facts 抽取最终费用/时间/地点/预算/轮次/结果；timeline 带 HH:MM。
   - verify(diary, thread) → { ok, checks[] }：逐项核对日记与原始记录（数字不编造、人名地点来自记录、每轮与每次主人决定都写到）。
   - SAMPLES：3 个示例 thread（与 a2a.js 引擎产出的消息格式完全一致），分别以温柔/活泼/冷静的豚豚视角来写。
   - toText(diary)：纯文本/Markdown；drawShareCard(canvas, diary, opts) → Promise：浏览器端生成竖版分享图（只在本机绘制，不上传）。
   时间按 opts.tz（分钟，默认 480 = 北京时间）换算，保证 Node 与浏览器结果一致。全部为虚构示例数据。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./world.js'), require('./persona.js'));
  else root.TTDiary = factory(root.TTWorld, root.TTPersona);
})(typeof self !== 'undefined' ? self : this, function (W, P) {
  'use strict';

  var V = 'tuntun-a2a/1.0';
  var TZ = 480;
  var FIELD = { dorm: '宿舍号', phone: '手机号', schedule: '课表', wechat: '微信号', location: '大致位置', realtime: '实时位置', pickup_code: '取件码' };
  var DECISION = { publish: '发布任务', accept: '接单', spend: '加价', 'spend+meet': '冻结积分并交接', meet: '当面交接', location: '透露大致位置', receive: '确认收到', rate: '评价' };
  var DECISION_KEY = { publish: /发布|发出/, accept: /接/, spend: /积分|加价|跑腿费/, 'spend+meet': /冻结|交接|下单/, meet: /见面|交接/, location: /位置/ };
  var OUTCOME = {
    released: { text: '已完成 · 已放款', short: '已放款', tone: 'green' }, refunded: { text: '积分已退回', short: '已退回', tone: 'amber' },
    disputed: { text: '人工复核中', short: '复核中', tone: 'amber' }, expired: { text: '无人接单 · 已撤回', short: '无人接单', tone: 'gray' },
    cancelled: { text: '已取消', short: '已取消', tone: 'gray' }, active: { text: '进行中', short: '进行中', tone: 'blue' },
    negotiating: { text: '协商中', short: '协商中', tone: 'blue' }, matching: { text: '找人中', short: '找人中', tone: 'blue' }
  };
  var STAGE = { picked_up: '已取件', on_the_way: '配送中', delivered: '已送达' };
  var KV = { '带饭': '带回来', '快递': '取回来', '代取': '取回来', '辅导': '约好' };
  var VERB = { '带饭': '带饭', '快递': '取快递', '代取': '代取', '辅导': '辅导' };
  var WEEK = '日一二三四五六';

  /* ---------------- 小工具 ---------------- */
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function shift(ts, tz) { return new Date(Number(ts) + (tz == null ? TZ : tz) * 60000); }
  function clock(ts, tz) { var d = shift(ts, tz); return pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()); }
  function dparts(ts, tz) { var d = shift(ts, tz); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: d.getUTCDay() }; }
  function fmt(n) { return String(Math.round(Number(n) * 100) / 100); }
  function pts(n) { return fmt(n) + ' 积分'; }
  function own(agent) { return String(agent || '').replace(/^(tt|owner):/, ''); }
  function nm(id) { var c = W.get(id); return c ? c.name : String(id || ''); }
  function placeName(p) { return p && W.PLACES[p] ? W.PLACES[p].name : String(p || ''); }
  function J(arr, sep) { return arr.filter(Boolean).join(sep == null ? '，' : sep); }
  function tidy(t) { return P && P.tidy ? P.tidy(t) : String(t); }
  function clean(s) { return String(s == null ? '' : s).replace(/[。！？!?；;，,～\s]+$/, ''); }
  function isNum(x) { return x !== null && x !== undefined && x !== '' && isFinite(Number(x)); }
  function names(ids, sep) { return ids.map(nm).join(sep || '、'); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function normalize(thread) {
    var list = Array.isArray(thread) ? thread : (thread && (thread.log || thread.messages)) || [];
    return list.filter(function (m) { return m && typeof m === 'object' && m.type; })
      .map(function (m, i) { return { m: m, i: i }; })
      .sort(function (a, b) { return (Number(a.m.ts) || 0) - (Number(b.m.ts) || 0) || a.i - b.i; })
      .map(function (x) { return x.m; });
  }

  /* ---------------- 解析协商记录 ---------------- */
  function analyze(msgs, viewer, opts) {
    opts = opts || {};
    var m = {
      msgs: msgs, viewer: viewer, tz: opts.tz != null ? opts.tz : TZ, tid: opts.tid || (msgs[0] && msgs[0].thread) || '',
      task: opts.task || null, requester: null, provider: null, rounds: [], owners: [], infos: [], nego: [], counters: [],
      proposes: [], agree: null, accept: null, found: null, confirm: null, progress: [], receive: null, close: null,
      ratings: [], cancel: null, withdrawn: [], blocks: [], priceFails: [], publish: null, terms: null, dispute: null
    };
    var rmap = {};
    function round(n) {
      n = Number(n) || 1;
      if (!rmap[n]) { rmap[n] = { n: n, ts: null, picks: [], note: '', radius: 0, fromMatch: false }; m.rounds.push(rmap[n]); }
      return rmap[n];
    }
    function pick(r, id) {
      for (var i = 0; i < r.picks.length; i++) if (r.picks[i].id === id) return r.picks[i];
      var p = { id: id, why: '', status: 'pending', code: '', reason: '', ts: null, ask: null };
      r.picks.push(p); return p;
    }
    function roundOf(id) { // 该同学最近一次被邀请的轮次
      for (var i = m.rounds.length - 1; i >= 0; i--) for (var j = 0; j < m.rounds[i].picks.length; j++) if (m.rounds[i].picks[j].id === id) return m.rounds[i];
      return null;
    }
    msgs.forEach(function (x) { if (!m.task && x.type === 'task.offer' && x.body && x.body.task) m.task = x.body.task; });
    var t = m.task || {};
    m.requester = t.requester || null;
    msgs.forEach(function (x) {
      if (!m.requester && (x.type === 'task.offer' || x.type === 'match.round')) m.requester = own(x.from);
      if (!m.requester && x.type === 'owner.ask' && x.body && x.body.decision === 'publish') m.requester = own(x.to);
    });
    m.terms = { fee: t.fee, time: t.deadlineText || '', place: placeName(t.dropoff) };

    msgs.forEach(function (x) {
      var b = x.body || {}, from = own(x.from), to = own(x.to);
      switch (x.type) {
        case 'owner.ask': {
          var e = { askId: b.ask || null, owner: to, decision: b.decision || '', question: b.question || '', ts: x.ts, msg: x.id, reply: null };
          m.owners.push(e);
          if (e.decision === 'publish') m.publish = e;
          else if (e.decision !== 'accept') m.nego.push({ kind: 'owner', ref: e, ts: x.ts });
          break;
        }
        case 'owner.reply': {
          var hit = null;
          for (var i = m.owners.length - 1; i >= 0; i--) {
            var o = m.owners[i];
            if (o.reply || o.owner !== from) continue;
            if ((b.ask && o.askId === b.ask) || (!b.ask && o.decision === b.decision)) { hit = o; break; }
          }
          if (!hit) {
            hit = { askId: b.ask || null, owner: from, decision: b.decision || '', question: '', ts: x.ts, msg: null, reply: null };
            m.owners.push(hit);
            if (hit.decision === 'publish') m.publish = hit; else if (hit.decision !== 'accept') m.nego.push({ kind: 'owner', ref: hit, ts: x.ts });
          }
          hit.reply = { answer: b.answer, note: b.note || '', ts: x.ts, msg: x.id };
          if (hit.decision === 'accept') { var ra = roundOf(from); if (ra) pick(ra, from).ask = hit; }
          break;
        }
        case 'match.round': {
          var r = round(b.round);
          r.fromMatch = true; r.ts = r.ts || x.ts; r.note = b.note || ''; r.radius = b.radius || 0;
          (b.picks || []).forEach(function (p) { var pk = pick(r, p.id); pk.why = p.why || pk.why; });
          break;
        }
        case 'task.offer': {
          var r2 = round(b.round);
          r2.ts = r2.ts || x.ts;
          if (x.to !== '*') { var pk2 = pick(r2, to); pk2.offerTs = pk2.offerTs || x.ts; }
          break;
        }
        case 'task.decline': {
          var r3 = roundOf(from) || round(m.rounds.length || 1), pk3 = pick(r3, from);
          if (pk3.status === 'accept') { m.priceFails.push({ who: from, code: b.code, reason: clean(b.reason), ts: x.ts }); m.nego.push({ kind: 'fail', ref: m.priceFails[m.priceFails.length - 1], ts: x.ts }); if (m.provider === from) m.provider = null; }
          else { pk3.status = 'decline'; pk3.code = b.code || ''; pk3.reason = clean(b.reason); pk3.ts = x.ts; }
          break;
        }
        case 'task.accept': {
          var r4 = roundOf(from) || round(m.rounds.length || 1), pk4 = pick(r4, from);
          pk4.status = 'accept'; pk4.ts = x.ts;
          m.accept = { who: from, ts: x.ts, round: r4.n }; m.provider = from;
          break;
        }
        case 'match.found': m.found = { provider: b.provider, round: b.round, ts: x.ts }; if (b.provider) m.provider = b.provider; break;
        case 'task.cancel': {
          var reason = clean(b.reason);
          var withdraw = x.to !== '*' && /^tt:/.test(x.to || '') && to !== m.provider && /已由/.test(reason + '');
          if (!withdraw && x.to !== '*' && /^tt:/.test(x.to || '') && to !== m.provider && m.provider) withdraw = true;
          if (withdraw) {
            var r5 = roundOf(to); if (r5) { var pk5 = pick(r5, to); if (pk5.status === 'pending') { pk5.status = 'withdrawn'; pk5.reason = reason; pk5.ts = x.ts; } }
            m.withdrawn.push({ who: to, reason: reason, ts: x.ts });
          } else m.cancel = { reason: reason, ts: x.ts, from: from, to: x.to };
          break;
        }
        case 'info.ask': { var inf = { from: from, to: to, field: b.field || '', question: b.question || '', ts: x.ts, reply: null }; m.infos.push(inf); m.nego.push({ kind: 'info', ref: inf, ts: x.ts }); break; }
        case 'info.reply': {
          var it = null;
          for (var k = m.infos.length - 1; k >= 0; k--) if (!m.infos[k].reply && m.infos[k].field === b.field && m.infos[k].to === from) { it = m.infos[k]; break; }
          if (!it) { it = { from: to, to: from, field: b.field || '', question: '', ts: x.ts, reply: null }; m.infos.push(it); m.nego.push({ kind: 'info', ref: it, ts: x.ts }); }
          it.reply = { by: from, refused: !!b.refused, answer: b.answer == null ? null : String(b.answer), reason: clean(b.reason), ts: x.ts, ownerOk: x.owner_ok || null };
          // 按回复时间叙述（主人先同意、再回答）
          m.nego.forEach(function (n) { if (n.ref === it) n.ts = x.ts; });
          break;
        }
        case 'nego.counter': {
          var c = { from: from, fee: isNum(b.fee) ? Number(b.fee) : null, time: b.time || '', place: b.place || '', why: clean(b.why), ts: x.ts, prev: clone(m.terms) };
          m.counters.push(c); m.nego.push({ kind: 'counter', ref: c, ts: x.ts });
          break;
        }
        case 'nego.propose': { var pr = { from: from, fee: b.fee, time: b.time || '', place: b.place || '', ts: x.ts }; m.proposes.push(pr); m.nego.push({ kind: 'propose', ref: pr, ts: x.ts }); break; }
        case 'nego.agree': {
          m.agree = { from: from, fee: b.fee, time: b.time || '', place: b.place || '', ts: x.ts };
          m.terms = { fee: b.fee, time: b.time || m.terms.time, place: b.place || m.terms.place };
          m.nego.push({ kind: 'agree', ref: m.agree, ts: x.ts });
          break;
        }
        case 'order.confirm': m.confirm = { fee: b.fee, budget: b.budget || 0, frozen: b.frozen, ts: x.ts, by: from }; break;
        case 'order.progress': m.progress.push({ stage: b.stage, ts: x.ts, by: from }); break;
        case 'order.receive': m.receive = { ts: x.ts, by: from }; break;
        case 'order.close':
          m.close = { result: b.result, amount: b.amount, ts: x.ts, from: x.from, system: x.from === 'system' };
          if (b.result === 'disputed') m.dispute = { amount: b.amount, ts: x.ts, by: from };
          break;
        case 'rating.submit': m.ratings.push({ from: from, to: to, stars: b.stars, tags: b.tags || [], comment: b.comment || '', ts: x.ts }); break;
        case 'guard.block': { var bl = { from: from, to: to, reason: b.reason || '', ts: x.ts }; m.blocks.push(bl); m.nego.push({ kind: 'block', ref: bl, ts: x.ts }); break; }
        default: break; // 未知类型：容忍，不叙述
      }
    });
    m.rounds.sort(function (a, b) { return a.n - b.n; });
    m.nego.sort(function (a, b) { return a.ts - b.ts; });
    var ids = {};
    m.rounds.forEach(function (r) { r.picks.forEach(function (p) { ids[p.id] = 1; }); });
    m.asked = Object.keys(ids);
    m.role = viewer === m.requester ? 'requester' : viewer === m.provider ? 'provider' : ids[viewer] ? 'candidate' : 'observer';
    m.firstTs = msgs.length ? msgs[0].ts : Date.now();
    m.facts = factsOf(m);
    return m;
  }

  function factsOf(m) {
    var t = m.task || {}, lastProp = m.proposes[m.proposes.length - 1];
    var outcome;
    if (m.close) outcome = m.close.result;
    else if (m.cancel) outcome = m.provider ? 'cancelled' : (/无人接单/.test(m.cancel.reason) ? 'expired' : 'cancelled');
    else if (m.confirm) outcome = 'active';
    else if (m.provider) outcome = 'negotiating';
    else outcome = 'matching';
    if (!OUTCOME[outcome]) outcome = 'active';
    var counterpart = m.role === 'requester' || m.role === 'observer' ? (m.provider ? nm(m.provider) : '') : nm(m.requester);
    var mine = m.ratings.filter(function (r) { return r.from === m.viewer; })[0];
    return {
      counterpart: counterpart, requester: nm(m.requester), provider: m.provider ? nm(m.provider) : '',
      kind: t.kind || '', item: t.item || t.title || '', pickup: placeName(t.pickup),
      place: (m.agree && m.agree.place) || (lastProp && lastProp.place) || placeName(t.dropoff),
      time: (m.agree && m.agree.time) || (lastProp && lastProp.time) || t.deadlineText || '',
      fee: m.confirm && isNum(m.confirm.fee) ? Number(m.confirm.fee) : m.agree && isNum(m.agree.fee) ? Number(m.agree.fee) : isNum(t.fee) ? Number(t.fee) : null,
      budget: m.confirm ? Number(m.confirm.budget || 0) : Number(t.budget || 0),
      frozen: m.confirm && isNum(m.confirm.frozen) ? Number(m.confirm.frozen) : null,
      rounds: m.rounds.length ? m.rounds[m.rounds.length - 1].n : 0,
      asked: m.asked.length,
      outcome: outcome, outcomeText: OUTCOME[outcome].text, outcomeShort: OUTCOME[outcome].short, tone: OUTCOME[outcome].tone,
      amount: m.close && isNum(m.close.amount) ? Number(m.close.amount) : null,
      stars: mine ? mine.stars : null
    };
  }

  /* ---------------- 叙述：三种性格 ---------------- */
  function ctxFor(m, persona) {
    var calm = persona === 'calm', f = m.facts, d = dparts(m.firstTs, m.tz);
    var x = {
      m: m, f: f, persona: persona, calm: calm,
      t: function (ts) { return clock(ts, m.tz); },
      date: d.m + '月' + d.d + '日',
      nm: nm,
      you: function (id) { return id === m.viewer ? (calm ? '主人' : '你') : nm(id); },
      tt: function (id) { return id === m.viewer ? '我' : nm(id) + '的豚豚'; },
      poss: function (id) { return id === m.viewer ? (calm ? '主人的' : '你的') : nm(id) + '的'; },
      label: function (field) { return FIELD[field] || field || '信息'; },
      yes: function (e) { return e.reply && e.reply.answer === 'yes'; },
      kindObj: (function () {
        var k = f.kind, it = f.item;
        if (!it) return VERB[k] || k || '帮个忙';
        return ({ '带饭': '带', '快递': '取', '代取': '代取', '辅导': '辅导' }[k] || '') + (/^[A-Za-z0-9]/.test(it) ? ' ' : '') + it;
      })(),
      budgetName: f.kind === '带饭' ? '餐费' : '物品费',
      foundRound: m.found ? m.found.round : (m.accept ? m.accept.round : null),
      delivered: m.progress.filter(function (p) { return p.stage === 'delivered'; })[0] || null,
      pickedUp: m.progress.filter(function (p) { return p.stage === 'picked_up'; })[0] || null
    };
    x.who = function (ids) { return ids.map(function (id) { return id === m.viewer ? x.you(id) : nm(id); }).join('、'); };
    // 同一轮里：理由相同的婉拒、多位「未回复→撤回」各合并成一句（每个人名和原话都保留）
    x.grouped = function (r, one, many, same) {
      var key = function (p) { return p.status === 'decline' ? p.code + '|' + p.reason : p.status === 'withdrawn' ? 'wd' : null; };
      var cnt = {}, done = {}, out = [];
      r.picks.forEach(function (p) { var k = key(p); if (k) cnt[k] = (cnt[k] || 0) + 1; });
      r.picks.forEach(function (p) {
        var k = key(p);
        if (!k || cnt[k] < 2) { out.push(one(x, p)); return; }
        if (done[k]) return; done[k] = 1;
        var ids = r.picks.filter(function (q) { return key(q) === k; }).map(function (q) { return q.id; });
        out.push(k === 'wd' ? many(ids) : same(ids, p));
      });
      return out;
    };
    x.ownerAfter = function (ts, decision) { // 某个时间点之后、本人的第一条主人决定
      return m.owners.filter(function (o) { return o.owner === m.viewer && o.ts >= ts && (!decision || o.decision === decision); })[0] || null;
    };
    x.changes = function (c, mode) {
      var a = [];
      if (c.fee != null) a.push(c.prev && isNum(c.prev.fee) && Number(c.prev.fee) !== c.fee ? (mode === 'calm' ? '跑腿费 ' + pts(c.prev.fee) + '改为 ' + pts(c.fee) : mode === 'short' ? '把跑腿费调到 ' + pts(c.fee) : '跑腿费从 ' + pts(c.prev.fee) + '调到 ' + pts(c.fee)) : (mode === 'calm' ? '跑腿费维持 ' + pts(c.fee) : '跑腿费还是 ' + pts(c.fee)));
      if (c.time) a.push(mode === 'calm' ? '时间改为 ' + c.time : mode === 'short' ? '把时间改到 ' + c.time : '时间改到 ' + c.time);
      if (c.place) a.push(mode === 'calm' ? '地点改为' + c.place : mode === 'short' ? '改在' + c.place + '交接' : '交接地点改在' + c.place);
      return a.join('，');
    };
    return x;
  }

  var WR = {};

  /* —— 温柔细心 —— */
  WR.gentle = {
    title: function (x) {
      var f = x.f, o = f.outcome;
      if (o === 'released') return x.m.role === 'requester' ? f.item + '，今天有人帮你' + (KV[f.kind] || '办好') + '啦' : f.item + '，今天陪你帮' + f.requester + (KV[f.kind] || '办好') + '呀';
      if (o === 'refunded') return '这一单没能完成，积分都退回来了呢';
      if (o === 'expired') return '今天没等到同学接单呢';
      if (o === 'cancelled') return '这一单先取消了呢';
      if (o === 'disputed') return '这一单在请人工帮忙看呢';
      return f.kind + '单正在进行中呢';
    },
    mood: function (x) { var o = x.f.outcome; return o === 'released' ? '安心' : o === 'disputed' ? '有点担心' : (o === 'refunded' || o === 'expired' || o === 'cancelled') ? '有点小失落' : '期待'; },
    open: function (x) {
      var m = x.m, f = x.f, t = m.task || {};
      var body = '从' + f.pickup + x.kindObj;
      var terms = J([t.deadlineText && t.deadlineText + '送到' + placeName(t.dropoff), isNum(t.fee) && '跑腿费 ' + pts(t.fee), Number(t.budget) > 0 && '代垫' + x.budgetName + ' ' + pts(t.budget)]);
      if (m.role === 'requester') {
        var s = x.date + ' ' + x.t(m.publish ? m.publish.ts : m.firstTs) + '，你想请人' + body + '，我帮你整理成了一张' + f.kind + '单：' + terms + '。';
        if (m.publish && m.publish.reply) s += '我先问你要不要发布，你' + (x.yes(m.publish) ? '点头同意了，我才出门找同学呢。' : '说先不发，我就乖乖等着呢。');
        return s;
      }
      var off = m.msgs.filter(function (q) { return q.type === 'task.offer'; })[0];
      var pubG = m.publish && m.publish.reply && x.yes(m.publish) ? nm(m.requester) + '本人同意发布以后，' : '';
      return x.date + ' ' + x.t(off ? off.ts : m.firstTs) + '，' + pubG + nm(m.requester) + '的豚豚来找我们了呀：' + nm(m.requester) + '想请人' + body + '，' + terms + '。';
    },
    pick: function (x, p) {
      var who = p.id === x.m.viewer;
      if (p.status === 'accept') return who ? '我先问了你接不接，你点头了' : nm(p.id) + '本人点头接单了' + (x.m.role === 'requester' && p.why ? '（' + p.why + '）' : '');
      if (p.status === 'decline') {
        if (p.code === 'rule') return (who ? '我' : nm(p.id) + '的豚豚') + '按主人定的规则先婉拒了，说「' + p.reason + '」';
        if (p.code === 'timeout') return (who ? '你' : nm(p.id)) + '一直没回复，豚豚就先婉拒了，说「' + p.reason + '」';
        if (p.code === 'blocked') return nm(p.id) + '那边设置了防打扰，说「' + p.reason + '」';
        return who ? '我问了你，你说「' + p.reason + '」，这次就没接' : nm(p.id) + '那边说「' + p.reason + '」，这次没接';
      }
      if (p.status === 'withdrawn') return nm(p.id) + '还没来得及回复，这单就有人接了，' + (x.m.role === 'requester' ? '我把邀约撤回来了' : '邀约就撤回了');
      return nm(p.id) + '还没回复';
    },
    round: function (x, r, last) {
      var m = x.m, ids = r.picks.map(function (p) { return p.id; }), k = ids.length, s;
      var acc = r.picks.filter(function (p) { return p.status === 'accept'; })[0];
      if (m.role === 'requester') s = '第 ' + r.n + ' 轮我' + (r.n > 1 ? '把范围放大了一些，' : '') + '一共问了 ' + k + ' 位同学：' + names(ids) + '。';
      else s = '第 ' + r.n + ' 轮' + nm(m.requester) + '的豚豚' + (k === 1 && ids[0] === m.viewer ? '来问你了呀。' : '一共问了 ' + k + ' 位同学：' + names(ids) + (ids.indexOf(m.viewer) >= 0 ? '，你也是其中一位呀。' : '。'));
      s += x.grouped(r, WR.gentle.pick, function (ids) { return x.who(ids) + '还没来得及回复，这单就有人接了，' + (m.role === 'requester' ? '我把邀约撤回来了' : '邀约就撤回了'); }, function (ids, p) {
        return p.code === 'rule' ? x.who(ids) + '的豚豚都按主人定的规则先婉拒了，说「' + p.reason + '」' : p.code === 'timeout' ? x.who(ids) + '都没有回复，豚豚先婉拒了，说「' + p.reason + '」' : x.who(ids) + '那边都说「' + p.reason + '」，这次没接';
      }).join('；') + '。';
      if (acc && m.role === 'requester') s += nm(acc.id) + '愿意帮忙，真是太好了呢～';
      else if (!acc && !last) s += '这一轮大家都没空呢，别着急～';
      return s;
    },
    nego: function (x, n) {
      var m = x.m, e = n.ref;
      if (n.kind === 'info') {
        if (!e.reply) return x.tt(e.from) + '问起' + x.poss(e.to) + x.label(e.field);
        if (e.reply.refused) return x.tt(e.from) + '问起' + x.poss(e.to) + x.label(e.field) + '，' + x.tt(e.reply.by) + '没有说呢，因为「' + e.reply.reason + '」';
        return x.tt(e.from) + '想知道' + x.poss(e.to) + x.label(e.field) + '，' + x.tt(e.reply.by) + '只说了「' + e.reply.answer + '」';
      }
      if (n.kind === 'counter') return x.tt(e.from) + '说「' + e.why + '」，想把' + x.changes(e);
      if (n.kind === 'owner') {
        var yes = x.yes(e), lab = DECISION[e.decision] || e.decision;
        if (e.owner !== m.viewer) return e.reply ? nm(e.owner) + '本人也' + (yes ? '同意了' : '没有同意') + lab : '';
        if (!e.reply) return x.t(e.ts) + ' 我问了你要不要' + lab + '，你还没回复';
        if (e.decision === 'spend') return '花积分的事我不敢自己做主，' + x.t(e.ts) + ' 先来问你，你' + (yes ? '同意了' : '没有同意');
        if (e.decision === 'spend+meet') return '下单前我又跟你确认了一次：' + (m.confirm ? '冻结 ' + pts(m.confirm.frozen) + '，' : (m.agree && isNum(m.agree.fee) ? '跑腿费 ' + pts(m.agree.fee) + '，' : '')) + '在' + x.f.place + '交接，你' + (yes ? '点了确认' : '决定先不下单');
        if (e.decision === 'location') return x.t(e.ts) + ' 我先问你能不能告诉对方你的大概位置，你' + (yes ? '同意了' : '没有同意');
        if (e.decision === 'meet') return '要当面交接，' + x.t(e.ts) + ' 我先问了你，你' + (yes ? '同意了' : '没有同意');
        return x.t(e.ts) + ' 我问了你要不要' + lab + '，你' + (yes ? '同意了' : '没有同意');
      }
      if (n.kind === 'propose') return x.tt(e.from) + '说就按单上的来：' + J([e.time && e.time + '送到' + e.place, isNum(e.fee) && '跑腿费 ' + pts(e.fee)]);
      if (n.kind === 'agree') return '最后大家说好了：' + J([e.time && e.time + '在' + e.place + '交接', isNum(e.fee) && '跑腿费 ' + pts(e.fee)]);
      if (n.kind === 'fail') return nm(e.who) + '那边最后说「' + e.reason + '」，只好再去找别人了';
      if (n.kind === 'block') return nm(e.from) + '那边的防骚扰规则拦下了消息';
      return '';
    },
    exec: function (x) {
      var m = x.m, f = x.f, a = [], s = '';
      if (m.confirm) a.push(m.role === 'requester' ? '约好之后，' + pts(m.confirm.frozen) + '先冻结在担保里，要等你确认收到才会放款呢。' : nm(m.requester) + '那边先冻结了 ' + pts(m.confirm.frozen) + '，送到并确认后才会放款呀。');
      var steps = J([x.pickedUp && x.t(x.pickedUp.ts) + ' ' + x.you(m.provider) + '取到了' + f.item, x.delivered && x.t(x.delivered.ts) + ' 送到了' + f.place]);
      if (steps) a.push(steps + '。');
      var c = m.close;
      if (m.dispute && c && c.result !== 'disputed') a.push(x.t(m.dispute.ts) + ' ' + x.you(m.dispute.by) + '对这单有疑问，先请人工帮忙复核，' + pts(m.dispute.amount) + '一直冻结着呢。');
      if (c && c.result === 'released') a.push(c.system ? (m.dispute ? '复核以后，' : '送到后一直没有确认，') + x.t(c.ts) + ' 系统按规则自动放款 ' + pts(c.amount) + '给' + x.you(m.provider) + '。' : x.t((m.receive || c).ts) + ' ' + x.you(m.requester) + '确认收到，' + pts(c.amount) + '才放给' + x.you(m.provider) + '。');
      else if (c && c.result === 'refunded') a.push((m.dispute ? '复核以后，' : '可惜没能按时完成，') + x.t(c.ts) + ' 冻结的 ' + pts(c.amount) + '已经原路退回给' + x.you(m.requester) + '了呢。');
      else if (c && c.result === 'disputed') a.push(x.t(c.ts) + ' 这单转给人工复核了，' + pts(c.amount) + '先继续冻结着呢。');
      else if (f.outcome === 'expired') a.push('问了 ' + f.asked + ' 位同学都没空呢，' + x.t(m.cancel.ts) + ' 这单先撤回了，积分一点都没动，别难过～');
      else if (f.outcome === 'cancelled') a.push(x.t(m.cancel.ts) + ' 这单取消了，原因是「' + m.cancel.reason + '」，积分没有动呢。');
      s = a.join('');
      return s;
    },
    tail: function (x) {
      var m = x.m, o = x.f.outcome;
      var r = m.ratings.map(function (q) { return x.you(q.from) + '给' + x.you(q.to) + '打了 ' + q.stars + ' 星' + (q.tags.length ? '，还写了「' + q.tags.join('、') + '」' : ''); }).join('；');
      var sign = o === 'released' ? (x.f.kind === '带饭' ? '今天也辛苦啦，饭要趁热吃哦～' : '今天也辛苦啦，早点休息哦～') : (o === 'refunded' || o === 'expired' || o === 'cancelled') ? '下次我们换个时间再试试，好吗～' : o === 'disputed' ? '别担心，我会一直盯着进展的呀～' : '有新进展我再写下来呀～';
      return (r ? r + '。' : '') + sign;
    },
    highlights: function (x) {
      var m = x.m, f = x.f, h = [];
      if (m.role === 'requester') h.push(m.provider ? '第 ' + x.foundRound + ' 轮问到了' + f.provider + '，' + f.provider + '愿意帮忙呢' : f.outcome === 'expired' ? '问了 ' + f.asked + ' 位同学，大家都在忙呢' : '我把需求发给了同学们呀');
      else h.push(nm(m.requester) + '的豚豚来找你帮忙，' + (m.provider === m.viewer ? '你答应啦' : '这次没接成呢'));
      var c = m.counters[0];
      if (c) { var d = x.ownerAfter(c.ts); h.push(x.you(c.from) + '想' + x.changes(c, 'short') + '，' + (d && d.reply ? (x.yes(d) ? '我先问了你，你同意了' : '你没有同意') : '最后也说好了') + '呢'); }
      var inf = m.infos.filter(function (i) { return i.reply && i.reply.refused; })[0];
      if (inf) h.push(x.tt(inf.from) + '问起' + x.poss(inf.to) + x.label(inf.field) + '，' + x.tt(inf.reply.by) + '没有说哦');
      if (m.close && m.close.result === 'released') h.push((x.delivered ? x.t(x.delivered.ts) + ' 送到' + f.place + '，' : '') + x.you(m.requester) + '确认后才放款 ' + pts(m.close.amount));
      else if (m.close && m.close.result === 'refunded') h.push(pts(m.close.amount) + '已经原路退回了呢');
      else if (f.outcome === 'expired' || f.outcome === 'cancelled') h.push('积分一点都没动，别担心～');
      if (m.ratings.length) h.push(m.ratings.length > 1 && m.ratings[0].stars === m.ratings[1].stars ? '你们互相打了 ' + m.ratings[0].stars + ' 星，辛苦啦～' : x.you(m.ratings[0].from) + '打了 ' + m.ratings[0].stars + ' 星～');
      return h;
    }
  };

  /* —— 元气活泼 —— */
  WR.lively = {
    title: function (x) {
      var f = x.f, o = f.outcome;
      if (o === 'released') return x.m.role === 'requester' ? f.kind + '单' + (x.foundRound ? '，第 ' + x.foundRound + ' 轮' : '') + '拿下！' : '帮' + f.requester + (VERB[f.kind] || f.kind) + '，搞定收工！';
      if (o === 'refunded') return (x.m.dispute ? '复核后退回' : '超时退回') + '，下次再冲！';
      if (o === 'expired') return '这次没人接，不慌！';
      if (o === 'cancelled') return '单子取消，下次再冲！';
      if (o === 'disputed') return '转人工复核，稳住！';
      return f.kind + '单进行中，冲！';
    },
    mood: function (x) { var o = x.f.outcome; return o === 'released' ? '超开心' : o === 'disputed' ? '稳住' : (o === 'refunded' || o === 'expired' || o === 'cancelled') ? '不慌' : '冲冲冲'; },
    open: function (x) {
      var m = x.m, f = x.f, t = m.task || {};
      var terms = J([t.deadlineText && t.deadlineText + '送到' + placeName(t.dropoff), isNum(t.fee) && '跑腿费 ' + pts(t.fee), Number(t.budget) > 0 && '代垫' + x.budgetName + ' ' + pts(t.budget)]);
      if (m.role === 'requester') {
        var s = x.date + ' ' + x.t(m.publish ? m.publish.ts : m.firstTs) + '！你要从' + f.pickup + x.kindObj + '！' + terms + '！';
        if (m.publish && m.publish.reply) s += x.yes(m.publish) ? '你一点头，我就发出去了，冲！' : '你说先不发，那就待命！';
        return s;
      }
      var off = m.msgs.filter(function (q) { return q.type === 'task.offer'; })[0];
      var pubL = m.publish && m.publish.reply && x.yes(m.publish) ? nm(m.requester) + '一点头发布，' : '';
      return x.date + ' ' + x.t(off ? off.ts : m.firstTs) + '，' + pubL + nm(m.requester) + '的豚豚就来敲门啦！要从' + f.pickup + x.kindObj + '！' + terms + '！';
    },
    pick: function (x, p) {
      var who = p.id === x.m.viewer;
      if (p.status === 'accept') return who ? '我问你接不接，你说接' : nm(p.id) + '直接接单';
      if (p.status === 'decline') {
        if (p.code === 'rule') return (who ? '我' : nm(p.id)) + '按规则自动婉拒，「' + p.reason + '」';
        if (p.code === 'timeout') return (who ? '你' : nm(p.id)) + '没回，自动婉拒，「' + p.reason + '」';
        return who ? '我问你，你说「' + p.reason + '」' : nm(p.id) + '说「' + p.reason + '」';
      }
      if (p.status === 'withdrawn') return nm(p.id) + '还没回，邀约撤回';
      return nm(p.id) + '还没回';
    },
    round: function (x, r, last) {
      var m = x.m, ids = r.picks.map(function (p) { return p.id; }), k = ids.length, s;
      var acc = r.picks.filter(function (p) { return p.status === 'accept'; })[0];
      if (m.role === 'requester') s = '第 ' + r.n + ' 轮' + (r.n > 1 ? '扩大范围，' : '') + '一口气问了 ' + k + ' 位：' + names(ids) + '！';
      else s = '第 ' + r.n + ' 轮' + nm(m.requester) + '的豚豚' + (k === 1 && ids[0] === m.viewer ? '直接来找你！' : '喊了 ' + k + ' 位：' + names(ids) + (ids.indexOf(m.viewer) >= 0 ? '，你就是其中之一！' : '！'));
      s += x.grouped(r, WR.lively.pick, function (ids) { return x.who(ids) + '还没回，邀约撤回'; }, function (ids, p) {
        return x.who(ids) + (p.code === 'rule' ? '全按规则自动婉拒' : p.code === 'timeout' ? '都没回，自动婉拒' : '都说') + '，「' + p.reason + '」';
      }).map(function (t) { return t + '！'; }).join('');
      if (acc) s += '稳了！'; else if (!last) s += '这轮没人接，不慌！';
      return s;
    },
    nego: function (x, n) {
      var m = x.m, e = n.ref;
      if (n.kind === 'info') {
        if (!e.reply) return x.tt(e.from) + '问' + x.poss(e.to) + x.label(e.field) + '！';
        if (e.reply.refused) return x.tt(e.from) + '问' + x.poss(e.to) + x.label(e.field) + '，' + (e.reply.by === m.viewer ? '我直接拒了' : x.tt(e.reply.by) + '没给') + '！理由「' + e.reply.reason + '」！';
        return x.tt(e.from) + '问' + x.poss(e.to) + x.label(e.field) + '，' + (e.reply.by === m.viewer ? '我只报了' : x.tt(e.reply.by) + '只说了') + '「' + e.reply.answer + '」！';
      }
      if (n.kind === 'counter') return x.tt(e.from) + '还价！「' + e.why + '」，想把' + x.changes(e) + '！';
      if (n.kind === 'owner') {
        var yes = x.yes(e), lab = DECISION[e.decision] || e.decision;
        if (e.owner !== m.viewer) return e.reply ? nm(e.owner) + '本人也' + (yes ? '同意' : '没同意') + lab + '！' : '';
        if (!e.reply) return x.t(e.ts) + ' 问你要不要' + lab + '，你还没回！';
        if (e.decision === 'spend') return '要多花积分，' + x.t(e.ts) + ' 我先问你，你' + (yes ? '说行' : '说不行') + '！';
        if (e.decision === 'spend+meet') return '下单前再确认一次：' + (m.confirm ? '冻结 ' + pts(m.confirm.frozen) + '，' : '') + '在' + x.f.place + '交接，你' + (yes ? '点了确认' : '说先不了') + '！';
        if (e.decision === 'location') return x.t(e.ts) + ' 我问你能不能报个大概位置，你' + (yes ? '点头' : '摇头') + '！';
        return x.t(e.ts) + ' 问你要不要' + lab + '，你' + (yes ? '同意' : '没同意') + '！';
      }
      if (n.kind === 'propose') return x.tt(e.from) + '说按单上来：' + J([e.time, e.place, isNum(e.fee) && '跑腿费 ' + pts(e.fee)]) + '！';
      if (n.kind === 'agree') return '最后拍板：' + J([e.time, e.place, isNum(e.fee) && '跑腿费 ' + pts(e.fee)]) + '，成交！';
      if (n.kind === 'fail') return nm(e.who) + '说「' + e.reason + '」，换人再冲！';
      if (n.kind === 'block') return nm(e.from) + '那边防骚扰拦截！';
      return '';
    },
    exec: function (x) {
      var m = x.m, f = x.f, a = [];
      if (m.confirm) a.push(m.role === 'requester' ? pts(m.confirm.frozen) + '冻结进担保！' : nm(m.requester) + '那边冻结了 ' + pts(m.confirm.frozen) + '！');
      if (x.pickedUp) a.push(x.t(x.pickedUp.ts) + ' ' + x.you(m.provider) + '取到' + f.item + '！');
      if (x.delivered) a.push(x.t(x.delivered.ts) + ' 送到' + f.place + '！');
      var c = m.close;
      if (m.dispute && c && c.result !== 'disputed') a.push(x.t(m.dispute.ts) + ' 转人工复核，' + pts(m.dispute.amount) + '先冻结！');
      if (c && c.result === 'released') a.push(c.system ? x.t(c.ts) + (m.dispute ? ' 复核完成，' : ' 超时没确认，') + '系统自动放款 ' + pts(c.amount) + '！' : x.t((m.receive || c).ts) + ' ' + x.you(m.requester) + '确认收货，' + pts(c.amount) + '到' + x.you(m.provider) + '账上！');
      else if (c && c.result === 'refunded') a.push(x.t(c.ts) + (m.dispute ? ' 复核完成，' : ' 没按时完成，') + pts(c.amount) + '原路退回！');
      else if (c && c.result === 'disputed') a.push(x.t(c.ts) + ' 转人工复核！' + pts(c.amount) + '继续冻结！');
      else if (f.outcome === 'expired') a.push('问了 ' + f.asked + ' 位都没空，' + x.t(m.cancel.ts) + ' 先撤回！积分没动！');
      else if (f.outcome === 'cancelled') a.push(x.t(m.cancel.ts) + ' 单子取消了，「' + m.cancel.reason + '」！积分没动！');
      return a.join('');
    },
    tail: function (x) {
      var o = x.f.outcome;
      var r = x.m.ratings.map(function (q) { return x.you(q.from) + '给' + x.you(q.to) + ' ' + q.stars + ' 星' + (q.tags.length ? '，夸了「' + q.tags.join('、') + '」' : '') + '！'; }).join('');
      return r + (o === 'released' ? '今天也是满格电量的一天，收工！' : '不慌，下次再冲！');
    },
    highlights: function (x) {
      var m = x.m, f = x.f, h = [];
      if (m.role === 'requester') h.push(m.provider ? '第 ' + x.foundRound + ' 轮拿下' + f.provider + '！' : f.outcome === 'expired' ? '问了 ' + f.asked + ' 位，都没空！' : '需求发出去啦！');
      else h.push(nm(m.requester) + '来单，' + (m.provider === m.viewer ? '你接了！' : '这次没接成！'));
      var c = m.counters[0];
      if (c) { var d = x.ownerAfter(c.ts); h.push(nm(c.from) + '还价，' + x.changes(c, 'short') + (d && d.reply ? '，你' + (x.yes(d) ? '点头了' : '没同意') : '') + '！'); }
      var inf = m.infos.filter(function (i) { return i.reply && i.reply.refused; })[0];
      if (inf) h.push(x.poss(inf.to) + x.label(inf.field) + '保密，' + (inf.reply.by === m.viewer ? '我直接拒了！' : x.tt(inf.reply.by) + '没给！'));
      if (m.close && m.close.result === 'released') h.push((x.delivered ? x.t(x.delivered.ts) + ' 送到' + f.place + '，' : '') + pts(m.close.amount) + (m.role === 'provider' ? '到账！' : '已放款！'));
      else if (m.close && m.close.result === 'refunded') h.push(pts(m.close.amount) + '原路退回！');
      else if (f.outcome === 'expired' || f.outcome === 'cancelled') h.push('积分没动，下次再冲！');
      if (m.ratings.length) h.push(m.ratings.length > 1 && m.ratings[0].stars === m.ratings[1].stars ? '互评 ' + m.ratings[0].stars + ' 星，收工！' : x.you(m.ratings[0].from) + '打了 ' + m.ratings[0].stars + ' 星！');
      return h;
    }
  };

  /* —— 冷静高效 —— */
  WR.calm = {
    title: function (x) {
      var f = x.f, o = f.outcome;
      if (o === 'released') return x.m.role === 'requester' ? f.kind + '记录：第 ' + x.foundRound + ' 轮成交，订单完成' : f.kind + '记录：代' + f.requester + '完成';
      if (o === 'refunded') return f.kind + '记录：' + (x.m.dispute ? '人工复核后退回' : '超时未完成，积分退回');
      return f.kind + '记录：' + f.outcomeText;
    },
    mood: function (x) { var o = x.f.outcome; return o === 'released' ? '顺利' : (o === 'refunded' || o === 'expired' || o === 'cancelled') ? '待复盘' : '跟进中'; },
    open: function (x) {
      var m = x.m, f = x.f, t = m.task || {};
      var fields = [['需求', f.kind + (f.item ? '（' + f.item + '）' : '')], ['取件', f.pickup], ['交接', placeName(t.dropoff)], ['时间', t.deadlineText], ['跑腿费', isNum(t.fee) ? pts(t.fee) : ''], ['代垫' + x.budgetName, Number(t.budget) > 0 ? pts(t.budget) : '']]
        .filter(function (p) { return p[1]; }).map(function (p) { return p[0] + '：' + p[1]; }).join('；');
      if (m.role === 'requester') return '日期：' + x.date + '。' + fields + '。' + (m.publish && m.publish.reply ? x.t(m.publish.reply.ts) + ' 主人' + (x.yes(m.publish) ? '确认发布' : '暂不发布') + '。' : '');
      var off = m.msgs.filter(function (q) { return q.type === 'task.offer'; })[0];
      return '日期：' + x.date + '。来源：' + nm(m.requester) + '的豚豚邀约（' + x.t(off ? off.ts : m.firstTs) + '）' + (m.publish && m.publish.reply ? '，' + nm(m.requester) + (x.yes(m.publish) ? '已确认发布' : '未发布') : '') + '。' + fields + '。';
    },
    pick: function (x, p) {
      var who = p.id === x.m.viewer, n = who ? '主人' : nm(p.id);
      if (p.status === 'accept') return n + '同意接单' + (!who && x.m.role === 'requester' && p.why ? '（' + p.why + '）' : '');
      if (p.status === 'decline') return n + (p.code === 'rule' ? '自动婉拒' : p.code === 'timeout' ? '超时未回复，自动婉拒' : '婉拒') + '，原因：' + p.reason;
      if (p.status === 'withdrawn') return n + '未回复，邀约撤回';
      return n + '未回复';
    },
    round: function (x, r, last) {
      var m = x.m, ids = r.picks.map(function (p) { return p.id; }), k = ids.length, s;
      var acc = r.picks.filter(function (p) { return p.status === 'accept'; })[0];
      if (m.role === 'requester') s = '第 ' + r.n + ' 轮：邀约 ' + k + ' 位（' + names(ids) + '）' + (r.radius ? '，范围 ' + r.radius + ' 米' : '') + '。';
      else s = '第 ' + r.n + ' 轮：' + nm(m.requester) + '的豚豚邀约 ' + k + ' 位（' + ids.map(function (id) { return id === m.viewer ? '主人' : nm(id); }).join('、') + '）。';
      s += '结果：' + x.grouped(r, WR.calm.pick, function (ids) { return x.who(ids) + '未回复，邀约撤回'; }, function (ids, p) {
        return x.who(ids) + (p.code === 'rule' ? '自动婉拒' : p.code === 'timeout' ? '超时未回复，自动婉拒' : '婉拒') + '，原因均为：' + p.reason;
      }).join('；') + '。';
      if (!acc && !last) s += '第 ' + r.n + ' 轮无人接单，扩大范围。';
      return s;
    },
    nego: function (x, n) {
      var m = x.m, e = n.ref;
      if (n.kind === 'info') {
        if (!e.reply) return x.t(e.ts) + ' ' + x.tt(e.from) + '询问' + x.poss(e.to) + x.label(e.field);
        if (e.reply.refused) return x.t(e.ts) + ' ' + x.tt(e.from) + '询问' + x.poss(e.to) + x.label(e.field) + '，' + x.tt(e.reply.by) + '拒绝，原因：' + e.reply.reason;
        return x.t(e.ts) + ' ' + x.tt(e.from) + '询问' + x.poss(e.to) + x.label(e.field) + '，' + x.tt(e.reply.by) + '答复：' + e.reply.answer;
      }
      if (n.kind === 'counter') return x.t(e.ts) + ' ' + nm(e.from) + '还价，' + x.changes(e, 'calm') + '，原因：' + e.why;
      if (n.kind === 'owner') {
        var yes = x.yes(e), lab = DECISION[e.decision] || e.decision;
        if (e.owner !== m.viewer) return e.reply ? nm(e.owner) + '确认' + lab + '：' + (yes ? '同意' : '拒绝') : '';
        if (!e.reply) return x.t(e.ts) + ' 请主人确认' + lab + '，待回复';
        if (e.decision === 'spend+meet') return x.t(e.ts) + ' 请主人确认' + (m.confirm ? '冻结 ' + pts(m.confirm.frozen) + '并' : '') + '在' + x.f.place + '交接，主人' + (yes ? '确认' : '拒绝');
        return x.t(e.ts) + ' 请主人确认' + lab + '，主人' + (yes ? '同意' : '拒绝');
      }
      if (n.kind === 'propose') return x.t(e.ts) + ' ' + nm(e.from) + '确认原条件';
      if (n.kind === 'agree') return x.t(e.ts) + ' 达成约定（' + J([e.time && '时间 ' + e.time, e.place && '地点 ' + e.place, isNum(e.fee) && '跑腿费 ' + pts(e.fee)]) + '）';
      if (n.kind === 'fail') return nm(e.who) + '婉拒，原因：' + e.reason;
      if (n.kind === 'block') return x.t(e.ts) + ' ' + nm(e.from) + '的防骚扰规则拦截消息';
      return '';
    },
    exec: function (x) {
      var m = x.m, f = x.f, a = [];
      if (m.confirm) a.push(x.t(m.confirm.ts) + ' 冻结 ' + pts(m.confirm.frozen));
      if (x.pickedUp) a.push(x.t(x.pickedUp.ts) + ' ' + x.you(m.provider) + '取件');
      if (x.delivered) a.push(x.t(x.delivered.ts) + ' 送达' + f.place);
      var c = m.close;
      if (m.dispute && c && c.result !== 'disputed') a.push(x.t(m.dispute.ts) + ' 转人工复核，' + pts(m.dispute.amount) + '继续冻结');
      if (c && c.result === 'released') a.push(c.system ? x.t(c.ts) + (m.dispute ? ' 复核完成，系统放款 ' : ' 超时未确认，系统自动放款 ') + pts(c.amount) : x.t((m.receive || c).ts) + ' ' + x.you(m.requester) + '确认收货，放款 ' + pts(c.amount) + '给' + x.you(m.provider));
      else if (c && c.result === 'refunded') a.push(x.t(c.ts) + (m.dispute ? ' 复核完成，' : ' 超时未完成，') + pts(c.amount) + '原路退回');
      else if (c && c.result === 'disputed') a.push(x.t(c.ts) + ' 转人工复核，' + pts(c.amount) + '继续冻结');
      if (a.length) return '履约：' + a.join('；') + '。';
      if (f.outcome === 'expired') return '结果：共邀约 ' + f.asked + ' 位，无人接单；' + x.t(m.cancel.ts) + ' 撤回，积分未变动。';
      if (f.outcome === 'cancelled') return '结果：' + x.t(m.cancel.ts) + ' 取消，原因：' + m.cancel.reason + '；积分未变动。';
      return '';
    },
    tail: function (x) {
      var f = x.f, o = f.outcome;
      var r = x.m.ratings.map(function (q) { return x.you(q.from) + '给' + x.you(q.to) + ' ' + q.stars + ' 星' + (q.tags.length ? '（' + q.tags.join('、') + '）' : ''); }).join('；');
      var end = o === 'released' ? (x.foundRound ? '第 ' + x.foundRound + ' 轮成交，订单完成' : '订单完成') : o === 'refunded' ? '订单关闭，积分已退回' : o === 'expired' ? '无人接单，订单撤回' : o === 'cancelled' ? '订单取消' : '订单' + f.outcomeText;
      return (r ? '评价：' + r + '。' : '') + '结论：' + end + '。';
    },
    highlights: function (x) {
      var m = x.m, f = x.f, h = [];
      if (m.role === 'requester') h.push(m.provider ? '成交：第 ' + x.foundRound + ' 轮，接单人：' + f.provider + '。' : '匹配：共邀约 ' + f.asked + ' 位，结果：' + f.outcomeShort + '。');
      else h.push('来源：' + nm(m.requester) + '的' + f.kind + '单；主人' + (m.provider === m.viewer ? '同意接单' : '未接单') + '。');
      var c = m.counters[0];
      if (c) { var d = x.ownerAfter(c.ts); h.push('还价：' + x.changes(c, 'calm') + (d && d.reply ? '；主人' + (x.yes(d) ? '同意' : '拒绝') : '') + '。'); }
      var inf = m.infos.filter(function (i) { return i.reply && i.reply.refused; })[0];
      if (inf) h.push('隐私：拒绝提供' + x.poss(inf.to) + x.label(inf.field) + '。');
      if (m.close) h.push('结算：' + (x.delivered ? x.t(x.delivered.ts) + ' 送达' + f.place + '，' : '') + (m.close.result === 'released' ? '放款 ' : m.close.result === 'refunded' ? '退回 ' : '冻结 ') + pts(m.close.amount) + '。');
      else if (f.outcome === 'expired' || f.outcome === 'cancelled') h.push('结果：' + f.outcomeText + '，积分未变动。');
      if (m.ratings.length) h.push('评价：' + m.ratings.map(function (q) { return x.you(q.from) + ' ' + q.stars + ' 星'; }).join('，') + '。');
      return h;
    }
  };

  /* ---------------- 时间线（中性标签，三种性格共用） ---------------- */
  function timelineOf(m) {
    var out = [], seenRound = {};
    function you(id) { return id === m.viewer ? '你' : nm(id); }
    function push(x, label, short, tone) { out.push({ ts: x.ts, time: clock(x.ts, m.tz), type: x.type, label: label, short: short, tone: tone || 'done', msg: x.id }); }
    m.msgs.forEach(function (x) {
      var b = x.body || {}, from = own(x.from), to = own(x.to);
      switch (x.type) {
        case 'owner.reply': {
          if (b.decision === 'accept') break; // 接不接由随后的 task.accept / task.decline 体现
          var lab = DECISION[b.decision] || b.decision || '决定';
          push(x, you(from) + (b.answer === 'yes' ? '同意' : '拒绝') + lab, b.decision === 'publish' ? '发布' : b.decision === 'accept' ? (b.answer === 'yes' ? '接单' : '婉拒') : '确认', b.answer === 'yes' ? 'done' : 'warn');
          break;
        }
        case 'match.round': seenRound[b.round] = 1; push(x, '第 ' + b.round + ' 轮：邀请' + names((b.picks || []).map(function (p) { return p.id; })), '第' + b.round + '轮'); break;
        case 'task.offer': if (!seenRound[b.round || 1]) { seenRound[b.round || 1] = 1; push(x, '第 ' + (b.round || 1) + ' 轮：邀请' + you(to), '第' + (b.round || 1) + '轮'); } break;
        case 'task.decline': push(x, you(from) + '婉拒：' + clean(b.reason), '婉拒', 'warn'); break;
        case 'task.accept': push(x, you(from) + '接单', '接单'); break;
        case 'task.cancel': push(x, (x.to === '*' || /^owner:/.test(x.to) || to === m.provider) && !/已由/.test(b.reason || '') ? '订单撤回：' + clean(b.reason) : '撤回给' + you(to) + '的邀约', '撤回', 'warn'); break;
        case 'info.reply': push(x, b.refused ? '拒绝提供' + (FIELD[b.field] || b.field) + '（' + clean(b.reason) + '）' : '告知' + (FIELD[b.field] || b.field) + '：' + b.answer, '隐私', b.refused ? 'warn' : 'done'); break;
        case 'nego.counter': push(x, you(from) + '还价：' + J([isNum(b.fee) && pts(b.fee), b.time, b.place], ' · '), '还价'); break;
        case 'nego.propose': push(x, you(from) + '按原条件确认', '确认'); break;
        case 'nego.agree': push(x, '达成约定：' + J([isNum(b.fee) && pts(b.fee), b.time, b.place], ' · '), '约定'); break;
        case 'order.confirm': push(x, '冻结 ' + pts(b.frozen), '冻结'); break;
        case 'order.progress': push(x, STAGE[b.stage] === '已送达' ? '已送达' + (m.facts ? m.facts.place : '') : (STAGE[b.stage] || b.stage), STAGE[b.stage] === '已送达' ? '送达' : STAGE[b.stage] === '已取件' ? '取件' : '配送'); break;
        case 'order.receive': push(x, you(from) + '确认收到', '收货'); break;
        case 'order.close': push(x, b.result === 'released' ? '放款 ' + pts(b.amount) : b.result === 'refunded' ? '退回 ' + pts(b.amount) : '转人工复核', b.result === 'released' ? '放款' : b.result === 'refunded' ? '退回' : '复核', b.result === 'released' ? 'done' : 'warn'); break;
        case 'rating.submit': push(x, you(from) + '评价 ' + b.stars + ' 星', '评价'); break;
        case 'guard.block': push(x, '防骚扰拦截', '拦截', 'warn'); break;
        default: break;
      }
    });
    return out;
  }
  // 分享图上的关键节点（≤5）
  function nodesOf(tl) {
    var pickFirst = function (s) { for (var i = 0; i < tl.length; i++) if (tl[i].short === s) return tl[i]; return null; };
    var pickLast = function (s) { for (var i = tl.length - 1; i >= 0; i--) if (tl[i].short === s) return tl[i]; return null; };
    var cand = [pickFirst('发布') || pickFirst('第1轮'), tl.filter(function (t) { return t.type === 'task.accept'; })[0] || null, pickLast('约定'), pickFirst('送达'), pickLast('放款') || pickLast('退回') || pickLast('撤回')];
    var out = cand.filter(Boolean);
    if (out.length < 3) out = tl.slice(0, 5);
    return out.slice(0, 5).map(function (t) { return { time: t.time, label: t.short }; });
  }

  /* ---------------- 生成日记 ---------------- */
  function fromThread(thread, viewerOwnerId, opts) {
    opts = opts || {};
    var msgs = normalize(thread);
    var viewer = viewerOwnerId || (msgs[0] ? own(msgs[0].from) : '');
    var m = analyze(msgs, viewer, { tz: opts.tz, task: opts.task || (thread && !Array.isArray(thread) ? thread.task : null), tid: thread && thread.id });
    var persona = opts.persona && P.LIST[opts.persona] ? opts.persona : (P.forOwner ? P.forOwner(viewer) : 'gentle');
    var w = WR[persona] || WR.gentle, x = ctxFor(m, persona);
    var paras = [w.open(x)];
    m.rounds.forEach(function (r, i) { paras.push(w.round(x, r, i === m.rounds.length - 1)); });
    if (m.rounds.length > 1) { // 多轮合并成一段
      var rs = paras.splice(1, m.rounds.length);
      paras.push(rs.join(persona === 'lively' ? '' : ''));
    }
    var ns = m.nego.map(function (n) { return w.nego(x, n); }).filter(Boolean);
    if (ns.length) paras.push(persona === 'calm' ? '协商：' + ns.map(function (s, i) { return (i + 1) + '）' + s; }).join('；') + '。' : persona === 'lively' ? ns.join('') : ns.join('。') + '。');
    var ex = w.exec(x); if (ex) paras.push(ex);
    paras.push(w.tail(x));
    var hl = w.highlights(x);
    while (hl.length > 4) hl.splice(2, 1);
    var d = dparts(m.firstTs, m.tz);
    var tl = timelineOf(m);
    var meta = P.LIST[persona];
    var diary = {
      v: 1, id: 'd_' + (m.tid || 'x') + '_' + viewer, thread: m.tid, viewer: viewer, viewerName: nm(viewer), role: m.role,
      persona: persona, personaName: meta.name, tz: m.tz,
      date: d.y + '-' + pad2(d.m) + '-' + pad2(d.d), weekday: '周' + WEEK.charAt(d.w), dateText: d.m + '月' + d.d + '日 周' + WEEK.charAt(d.w),
      title: tidy(w.title(x)), mood: w.mood(x),
      paragraphs: paras.filter(Boolean).map(tidy), highlights: hl.map(tidy),
      facts: m.facts, timeline: tl, nodes: nodesOf(tl),
      createdAt: msgs.length ? msgs[msgs.length - 1].ts : null
    };
    if (opts.keepMessages !== false) diary.messages = msgs;
    return diary;
  }

  /* ---------------- 核对：日记 vs 原始记录 ---------------- */
  function textOf(d) { return [d.title].concat(d.paragraphs || [], d.highlights || []).join('\n'); }
  function universe(m) {
    var nums = {}, times = {};
    function addN(n) { if (isNum(n)) nums[fmt(n)] = 1; }
    function walk(v) {
      if (typeof v === 'number') addN(v);
      else if (typeof v === 'string') { (v.match(/\d{1,2}:\d{2}/g) || []).forEach(function (t) { times[t] = 1; }); (v.match(/\d+(?:\.\d+)?/g) || []).forEach(addN); }
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.keys(v).forEach(function (k) { walk(v[k]); });
    }
    m.msgs.forEach(function (x) {
      walk(x.body);
      var c = clock(x.ts, m.tz), d = dparts(x.ts, m.tz);
      times[c] = 1; c.split(':').forEach(addN); addN(d.y); addN(d.m); addN(d.d);
    });
    // 由记录直接数出来的计数：每轮人数、总人数、轮数、评价数
    m.rounds.forEach(function (r) { addN(r.n); addN(r.picks.length); addN(r.picks.filter(function (p) { return p.status === 'decline'; }).length); });
    addN(m.asked.length); addN(m.rounds.length); addN(m.ratings.length);
    return { nums: nums, times: times };
  }
  function verify(diary, thread) {
    var msgs = normalize(thread || diary.messages || []);
    var m = analyze(msgs, diary.viewer, { tz: diary.tz });
    var f = m.facts, df = diary.facts || {}, checks = [];
    var text = textOf(diary), all = text + '\n' + (diary.timeline || []).map(function (t) { return t.time + ' ' + t.label; }).join('\n');
    function add(key, label, ok, detail) { checks.push({ key: key, label: label, ok: !!ok, detail: detail || '' }); }
    function src(type) { var q = msgs.filter(function (x) { return x.type === type; }).pop(); return q ? q.id + ' ' + type : '任务卡'; }

    add('fee', '最终费用与记录一致', df.fee === f.fee, (f.fee == null ? '无' : pts(f.fee)) + ' · 来自 ' + (m.confirm ? src('order.confirm') : m.agree ? src('nego.agree') : '任务卡'));
    add('place', '交接地点与记录一致', df.place === f.place, f.place + ' · 来自 ' + (m.agree ? src('nego.agree') : '任务卡'));
    add('time', '约定时间与记录一致', df.time === f.time, f.time + ' · 来自 ' + (m.agree ? src('nego.agree') : '任务卡'));
    add('budget', '代垫预算与记录一致', df.budget === f.budget, pts(f.budget));
    add('rounds', '匹配轮次与记录一致', df.rounds === f.rounds, '共 ' + f.rounds + ' 轮');
    add('outcome', '结果与记录一致', df.outcome === f.outcome, f.outcomeText + (m.close ? ' · 来自 ' + src('order.close') : ''));
    add('counterpart', '对方是谁与记录一致', df.counterpart === f.counterpart, f.counterpart || '（尚无）');

    var U = universe(m), badT = [], badN = [], nT = 0, nN = 0;
    var rest = all.replace(/\d{1,2}:\d{2}/g, function (t) { nT++; if (!U.times[t]) badT.push(t); return ' '; })
      .replace(/(^|[：；。\s])\d{1,2}）/g, '$1');   // 「1）2）」是列表编号，不是事实数字
    (rest.match(/\d+(?:\.\d+)?/g) || []).forEach(function (n) { nN++; if (!U.nums[fmt(n)]) badN.push(n); });
    add('numbers', '数字都能在记录里找到（不编造）', !badN.length, badN.length ? '找不到：' + badN.join('、') : '共 ' + nN + ' 处数字，全部来自消息内容或时间戳');
    add('times', '时间点都来自消息时间戳或约定', !badT.length, badT.length ? '找不到：' + badT.join('、') : '共 ' + nT + ' 个时间点');

    var people = {}; people[m.requester] = 1;
    msgs.forEach(function (x) { people[own(x.from)] = 1; people[own(x.to)] = 1; });
    m.asked.forEach(function (id) { people[id] = 1; });
    var strangers = W.CLASSMATES.filter(function (c) { return all.indexOf(c.name) >= 0 && !people[c.id]; }).map(function (c) { return c.name; });
    add('names', '提到的同学都参与了这张单', !strangers.length, strangers.length ? '多出：' + strangers.join('、') : '无多余人名');
    var raw = JSON.stringify(msgs.map(function (x) { return x.body; }));
    var badP = Object.keys(W.PLACES).map(function (k) { return W.PLACES[k]; }).filter(function (p) { return text.indexOf(p.name) >= 0 && raw.indexOf(p.name) < 0 && raw.indexOf('"' + p.id + '"') < 0; }).map(function (p) { return p.name; });
    add('places', '地点都来自记录', !badP.length, badP.length ? '多出：' + badP.join('、') : '无多余地点');

    var body = [diary.title].concat(diary.paragraphs || []).join('\n');   // 正文（不含分享图摘要）必须覆盖每一轮
    var missR = m.rounds.filter(function (r) { return body.indexOf('第 ' + r.n + ' 轮') < 0; }).map(function (r) { return r.n; });
    add('rounds_cover', '每一轮都写到了', !missR.length, missR.length ? '缺第 ' + missR.join('、') + ' 轮' : m.rounds.map(function (r) { return '第 ' + r.n + ' 轮 ' + r.picks.length + ' 人'; }).join('；'));
    var paras = (diary.paragraphs || []).concat(diary.title);
    function whoIn(id, s) { return id === m.viewer ? /你|主人|我/.test(s) || s.indexOf(nm(id)) >= 0 : s.indexOf(nm(id)) >= 0; }
    var decl = [];
    m.rounds.forEach(function (r) { r.picks.forEach(function (p) { if (p.status === 'decline') decl.push(p); }); });
    m.priceFails.forEach(function (p) { decl.push({ id: p.who, reason: p.reason }); });
    var missD = decl.filter(function (p) { return !paras.some(function (s) { return whoIn(p.id, s) && s.indexOf(p.reason) >= 0; }); }).map(function (p) { return nm(p.id); });
    add('declines', '每位婉拒的同学和理由都写到了', !missD.length, missD.length ? '缺：' + missD.join('、') : decl.length + ' 条婉拒');
    var missC = m.counters.filter(function (c) {
      return !paras.some(function (s) { return (c.fee == null || s.indexOf(pts(c.fee)) >= 0) && (!c.time || s.indexOf(c.time) >= 0) && (!c.place || s.indexOf(c.place) >= 0) && (!c.why || s.indexOf(c.why) >= 0); });
    });
    add('counters', '还价的内容和理由都写到了', !missC.length, m.counters.length ? m.counters.length + ' 次还价' + (missC.length ? '，缺 ' + missC.length + ' 次' : '') : '无还价');
    var infos = m.infos.filter(function (i) { return i.reply; });
    var missI = infos.filter(function (i) {
      var lab = FIELD[i.field] || i.field;
      return !paras.some(function (s) { return s.indexOf(lab) >= 0 && (i.reply.refused ? s.indexOf(i.reply.reason) >= 0 : s.indexOf(i.reply.answer) >= 0); });
    }).map(function (i) { return FIELD[i.field] || i.field; });
    add('privacy', '隐私询问与拒绝都写到了', !missI.length, missI.length ? '缺：' + missI.join('、') : infos.map(function (i) { return (FIELD[i.field] || i.field) + (i.reply.refused ? '（拒绝）' : '（经同意告知）'); }).join('、') || '无隐私询问');
    var decided = m.owners.filter(function (o) { return o.reply; });
    var missO = decided.filter(function (o) {
      var key = DECISION_KEY[o.decision] || new RegExp(DECISION[o.decision] || o.decision);
      return !paras.some(function (s) { return whoIn(o.owner, s) && key.test(s); });
    }).map(function (o) { return nm(o.owner) + '·' + (DECISION[o.decision] || o.decision); });
    add('owners', '主人的每次决定都写到了', !missO.length, missO.length ? '缺：' + missO.join('、') : decided.length + ' 次主人决定（owner.reply）');
    var c = m.close, okClose = true, cd = '尚未结算';
    if (c) {
      var word = c.result === 'released' ? /放款|到账|账上|放给/ : c.result === 'refunded' ? /退回/ : /复核/;
      okClose = paras.some(function (s) { return word.test(s) && s.indexOf(pts(c.amount)) >= 0; });
      cd = OUTCOME[c.result] ? OUTCOME[c.result].text + ' ' + pts(c.amount) : c.result;
    } else if (f.outcome === 'expired' || f.outcome === 'cancelled') { okClose = /撤回|取消|无人接单|都没空/.test(text); cd = f.outcomeText; }
    add('close', '结算结果写到了', okClose, cd);
    var missRt = m.ratings.filter(function (r) { return !paras.some(function (s) { return s.indexOf(r.stars + ' 星') >= 0 && whoIn(r.from, s); }); });
    add('ratings', '双方评价写到了', !missRt.length, m.ratings.length ? m.ratings.map(function (r) { return nm(r.from) + ' ' + r.stars + ' 星'; }).join('、') : '暂无评价');
    var pc = P.check(text, diary.persona);
    add('persona', '日记口吻符合所选性格', pc.best === diary.persona, (P.LIST[diary.persona] || {}).name + ' · 风格分 ' + Math.round(pc.score * 100) + '%');
    var leaks = [];
    var has = function (v) { return !!v && all.indexOf(v) >= 0; }; // 注册同学没有登记隐私字段（空串），不能当成命中
    W.CLASSMATES.forEach(function (cm) { if (people[cm.id] && (has(cm.private.phone) || has(cm.private.dorm) || has(cm.private.wechat))) leaks.push(cm.name); });
    add('no_leak', '日记里没有手机号、宿舍号、微信号', !leaks.length, leaks.length ? '泄露：' + leaks.join('、') : '已检查参与同学的隐私字段');
    var passed = checks.filter(function (k) { return k.ok; }).length;
    return { ok: passed === checks.length, passed: passed, total: checks.length, checks: checks };
  }

  /* ---------------- 文本导出 ---------------- */
  function toText(d) {
    var f = d.facts || {};
    var lines = ['# ' + d.title, '', d.date + ' ' + (d.weekday || '') + ' · ' + d.viewerName + '的豚豚（' + d.personaName + '）· 心情：' + d.mood, ''];
    (d.paragraphs || []).forEach(function (p) { lines.push(p, ''); });
    lines.push('## 关键事实', '');
    [['对方', f.counterpart], ['事项', f.kind + (f.item ? '（' + f.item + '）' : '')], ['取件', f.pickup], ['交接地点', f.place], ['时间', f.time],
      ['跑腿费', f.fee == null ? '' : pts(f.fee)], [f.kind === '带饭' ? '代垫餐费' : '代垫物品费', f.budget ? pts(f.budget) : ''], ['冻结', f.frozen == null ? '' : pts(f.frozen)],
      ['匹配轮次', f.rounds ? '第 ' + f.rounds + ' 轮' : ''], ['结果', f.outcomeText + (f.amount != null ? '（' + pts(f.amount) + '）' : '')]]
      .forEach(function (r) { if (r[1]) lines.push('- ' + r[0] + '：' + r[1]); });
    lines.push('', '## 时间线', '');
    (d.timeline || []).forEach(function (t) { lines.push('- ' + t.time + ' ' + t.label); });
    lines.push('', '> 豚豚日记 · 虚拟积分沙盒 · 虚构示例。日记由豚豚根据 tuntun-a2a/1.0 协商记录自动生成，可逐条核对；豚豚形象仅用于本题演示，不商用。', '');
    return lines.join('\n');
  }
  function upsert(list, diary) {
    list = Array.isArray(list) ? list.slice() : [];
    for (var i = 0; i < list.length; i++) if (list[i] && (list[i].id === diary.id || (list[i].thread && list[i].thread === diary.thread && list[i].viewer === diary.viewer))) { list[i] = diary; return list; }
    list.push(diary); return list;
  }

  /* ---------------- 交给大模型写日记时用：写作清单 + 额外核对 ----------------
     requirements(diary, thread) → { rounds, participants, places, items[] }：与 verify 同一套规则拆成「必须写到」的清单。
       每条 item = { key, hint, groups }：groups 里每一组至少出现一个词，并且所有组落在同一段（标题也算一段）。
       hint 是一句中性的事实陈述（不带任何性格口吻），给模型看，也给本地模拟模型拼句子。
     unmet(diary, items) → 没写到的 item（空数组表示清单全部命中）。
     claims(diary, thread) → { ok, bad[] }：verify 之外再核对叙述里的「声明」——跑腿费 / 冻结 / 放款 / 代垫写的数额、
       「X 接单」里的 X、「N 星」、「第 N 轮」都必须和记录一致（引用的原话先剔除，不误伤）。
     withTexts(diary, texts, source) → 换上模型写的标题、心情、正文、关键句，事实 / 时间线 / 节点仍是代码算的。 */
  var OWNER_KEYS = { publish: ['发布', '发出'], accept: ['接'], spend: ['积分', '加价', '跑腿费'], 'spend+meet': ['冻结', '交接', '下单'], meet: ['见面', '交接'], location: ['位置'] };
  function uniq(a) { var seen = {}; return a.filter(function (x) { if (x == null || x === '' || seen[x]) return false; seen[x] = 1; return true; }); }
  function requirements(diary, thread) {
    var msgs = normalize(thread || diary.messages || []);
    var m = analyze(msgs, diary.viewer, { tz: diary.tz });
    var calm = diary.persona === 'calm', me = calm ? '主人' : '你';
    function call(id) { return id === m.viewer ? me : nm(id); }
    function who(id) { return id === m.viewer ? uniq([me, '你', '主人', '我', nm(id)]) : [nm(id)]; }
    function tt(id) { return id === m.viewer ? '我' : nm(id) + '的豚豚'; }
    var items = [];
    function add(key, hint, groups) { items.push({ key: key, hint: tidy(hint), groups: groups.map(uniq) }); }
    m.rounds.forEach(function (r) {
      add('round', '第 ' + r.n + ' 轮问了 ' + r.picks.length + ' 位同学（' + r.picks.map(function (p) { return call(p.id); }).join('、') + '）' + (r.radius ? '，范围 ' + r.radius + ' 米' : ''), [['第 ' + r.n + ' 轮']]);
      r.picks.forEach(function (p) {
        if (p.status === 'decline') add('decline', call(p.id) + (p.code === 'rule' ? '按规则自动婉拒' : '婉拒了') + '，原话「' + p.reason + '」', [who(p.id), [p.reason]]);
        else if (p.status === 'accept') add('accept', call(p.id) + '在第 ' + r.n + ' 轮接单', [who(p.id), ['接']]);
        else if (p.status === 'withdrawn') add('withdrawn', call(p.id) + '没有回复，邀约已撤回', [who(p.id), ['撤回', '收回', '没回复', '未回复', '没有回复']]);
      });
    });
    m.priceFails.forEach(function (p) { add('decline', call(p.who) + '后来婉拒了，原话「' + p.reason + '」', [who(p.who), [p.reason]]); });
    m.nego.forEach(function (n) {
      var e = n.ref;
      if (n.kind === 'counter') {
        var parts = [], g = [];
        if (e.fee != null) { parts.push(e.prev && isNum(e.prev.fee) && Number(e.prev.fee) !== e.fee ? '跑腿费从 ' + pts(e.prev.fee) + '调到 ' + pts(e.fee) : '跑腿费 ' + pts(e.fee)); g.push([pts(e.fee)]); }
        if (e.time) { parts.push('时间改到 ' + e.time); g.push([e.time]); }
        if (e.place) { parts.push('地点改到' + e.place); g.push([e.place]); }
        if (e.why) g.push([e.why]);
        add('counter', call(e.from) + '还价，' + parts.join('，') + (e.why ? '，理由「' + e.why + '」' : ''), g);
      } else if (n.kind === 'info' && e.reply) {
        var lab = FIELD[e.field] || e.field || '信息';
        if (e.reply.refused) add('privacy', tt(e.from) + '问' + (e.to === m.viewer ? me : nm(e.to)) + '的' + lab + '，' + tt(e.reply.by) + '没有说，理由「' + e.reply.reason + '」', [[lab], [e.reply.reason]]);
        else add('privacy', tt(e.from) + '问' + lab + '，经主人同意，只说了「' + e.reply.answer + '」', [[lab], [String(e.reply.answer)]]);
      }
    });
    m.owners.filter(function (o) { return o.reply; }).forEach(function (o) {
      var yes = o.reply.answer === 'yes', lab = DECISION[o.decision] || o.decision || '决定';
      var hint = o.decision === 'accept' ? call(o.owner) + (yes ? '决定接这单' : '决定不接这单')
        : o.decision === 'spend' ? call(o.owner) + (yes ? '同意多花积分' : '没有同意多花积分')
          : o.decision === 'spend+meet' ? call(o.owner) + (yes ? '确认冻结积分并交接' : '没有确认冻结积分')
            : o.decision === 'location' ? call(o.owner) + (yes ? '同意透露大致位置' : '没有同意透露位置')
              : call(o.owner) + (yes ? '同意' : '没有同意') + lab;
      add('owner', hint, [who(o.owner), OWNER_KEYS[o.decision] || [lab]]);
    });
    var f = m.facts, c = m.close;
    if (c) {
      var amt = pts(c.amount);
      if (c.result === 'released') add('close', '放款 ' + amt + '给' + (m.provider ? call(m.provider) : '对方'), [['放款', '到账', '账上', '放给'], [amt]]);
      else if (c.result === 'refunded') add('close', '退回 ' + amt, [['退回'], [amt]]);
      else add('close', '转人工复核，' + amt + '暂不放款', [['复核'], [amt]]);
    } else if (f.outcome === 'expired' || f.outcome === 'cancelled') add('close', '订单撤回' + (m.cancel && m.cancel.reason ? '，原因「' + m.cancel.reason + '」' : ''), [['撤回', '取消', '无人接单', '都没空']]);
    m.ratings.forEach(function (r) { add('rating', call(r.from) + '给' + call(r.to) + ' ' + r.stars + ' 星' + (r.tags && r.tags.length ? '（' + r.tags.join('、') + '）' : ''), [[r.stars + ' 星'], who(r.from)]); });
    var ppl = {}; ppl[m.requester] = 1;
    msgs.forEach(function (x) { ppl[own(x.from)] = 1; ppl[own(x.to)] = 1; });
    m.asked.forEach(function (id) { ppl[id] = 1; });
    var raw = JSON.stringify(msgs.map(function (x) { return x.body; }));
    var tk = m.task || {};
    return {
      viewer: m.viewer, role: m.role, rounds: m.rounds.map(function (r) { return '第 ' + r.n + ' 轮'; }),
      // 最初的任务卡（还价前）与每轮的邀请理由：都是公开信息，给模型写开场和找人过程用
      task: { kind: tk.kind || '', item: tk.item || tk.title || '', pickup: placeName(tk.pickup), place: placeName(tk.dropoff), time: tk.deadlineText || '', fee: isNum(tk.fee) ? pts(tk.fee) : '', budget: Number(tk.budget) ? pts(tk.budget) : '' },
      invites: m.rounds.map(function (r) {
        return { round: '第 ' + r.n + ' 轮', radius: r.radius ? r.radius + ' 米' : '', picks: r.picks.map(function (p) { return { who: call(p.id), why: p.why || '' }; }) };
      }),
      participants: W.CLASSMATES.filter(function (cm) { return ppl[cm.id]; }).map(function (cm) { return cm.name; }),
      places: Object.keys(W.PLACES).map(function (k) { return W.PLACES[k]; }).filter(function (p) { return raw.indexOf(p.name) >= 0 || raw.indexOf('"' + p.id + '"') >= 0; }).map(function (p) { return p.name; }),
      items: items
    };
  }
  function unmet(diary, items) {
    var paras = (diary.paragraphs || []).concat(diary.title || '');
    return (items || []).filter(function (it) {
      return !paras.some(function (s) { return it.groups.every(function (g) { return g.some(function (w) { return s.indexOf(w) >= 0; }); }); });
    });
  }
  function claims(diary, thread) {
    var msgs = normalize(thread || diary.messages || []);
    var m = analyze(msgs, diary.viewer, { tz: diary.tz });
    var text = textOf(diary), bad = [];
    var quotes = [];   // 引用的原话（理由、问题、回答、备注、评语）先剔除，只核对豚豚自己的叙述
    msgs.forEach(function (x) { var b = x.body || {}; ['reason', 'why', 'question', 'answer', 'note', 'comment'].forEach(function (k) { if (typeof b[k] === 'string' && clean(b[k]).length > 1) quotes.push(clean(b[k])); }); });
    quotes.sort(function (a, b) { return b.length - a.length; }).forEach(function (q) { text = text.split(q).join('｜'); });
    function set(arr) { var o = {}; arr.forEach(function (v) { if (isNum(v)) o[fmt(v)] = 1; }); return o; }
    function scan(re, fn) { var r; re.lastIndex = 0; while ((r = re.exec(text))) fn(r); }
    var t = m.task || {};
    var fees = set([t.fee, m.agree && m.agree.fee, m.confirm && m.confirm.fee].concat(m.counters.map(function (c) { return c.fee; }), m.proposes.map(function (p) { return p.fee; })));
    scan(/跑腿费[^\d，。！？；、｜\n]{0,6}?(\d+(?:\.\d+)?) ?积分/g, function (r) { if (!fees[fmt(r[1])]) bad.push('跑腿费写成了 ' + pts(r[1])); });
    var frozen = set([m.confirm && m.confirm.frozen].concat(msgs.filter(function (x) { return x.type === 'owner.ask'; }).map(function (x) { return (x.body || {}).total; })));
    scan(/冻结[^\d，。！？；、｜\n]{0,6}?(\d+(?:\.\d+)?) ?积分/g, function (r) { if (!frozen[fmt(r[1])]) bad.push('冻结写成了 ' + pts(r[1])); });
    var closed = set([m.close && m.close.amount]);
    scan(/(放款|到账|退回|放给)[^\d，。！？；、｜\n]{0,6}?(\d+(?:\.\d+)?) ?积分/g, function (r) { if (!closed[fmt(r[2])]) bad.push(r[1] + '写成了 ' + pts(r[2])); });
    scan(/(\d+(?:\.\d+)?) ?积分(?:已经?|就|都)?(放款|到账|退回)/g, function (r) { if (!closed[fmt(r[1])]) bad.push(r[2] + '写成了 ' + pts(r[1])); });
    var budgets = set([t.budget, m.confirm && m.confirm.budget]);
    scan(/代垫[^\d，。！？；、｜\n]{0,8}?(\d+(?:\.\d+)?) ?积分/g, function (r) { if (!budgets[fmt(r[1])]) bad.push('代垫写成了 ' + pts(r[1])); });
    var takers = {};
    m.rounds.forEach(function (r) { r.picks.forEach(function (p) { if (p.status === 'accept') takers[p.id] = 1; }); });
    if (m.accept) takers[m.accept.who] = 1;
    if (m.found && m.found.provider) takers[m.found.provider] = 1;
    m.priceFails.forEach(function (p) { takers[p.who] = 1; });
    W.CLASSMATES.forEach(function (cm) {
      if (takers[cm.id]) return;
      var re = new RegExp(cm.name + '(?:的豚豚)?(?:直接|马上|很快|爽快地|立刻|就|也|已经|已)?(?:接单|接了单|接了这单|接下|同意接单)');
      if (re.test(text)) bad.push('把' + cm.name + '写成了接单人');
    });
    var stars = set(m.ratings.map(function (r) { return r.stars; }));
    scan(/(\d+(?:\.\d+)?) ?星/g, function (r) { if (!stars[fmt(r[1])]) bad.push('评价写成了 ' + r[1] + ' 星'); });
    var rounds = set(m.rounds.map(function (r) { return r.n; }));
    scan(/第 ?(\d+) ?轮/g, function (r) { if (!rounds[fmt(r[1])]) bad.push('写到了不存在的第 ' + r[1] + ' 轮'); });
    bad = uniq(bad);
    return { ok: !bad.length, bad: bad };
  }
  function withTexts(d, t, source) {
    var o = {}, k;
    for (k in d) if (Object.prototype.hasOwnProperty.call(d, k)) o[k] = d[k];
    o.title = t.title; o.mood = t.mood; o.paragraphs = (t.paragraphs || []).slice(); o.highlights = (t.highlights || []).slice();
    o.source = source || t.source || 'rule'; // 没说明来源就当作规则 / 模板写的，不冒充模型（调用方用模型写的会显式传 'saig'）
    if (t.at) o.aiAt = t.at;
    if (t.check) o.aiCheck = t.check;
    return o;
  }

  /* ---------------- 示例 thread（与 a2a.js 引擎的消息格式一致） ---------------- */
  function sayAs(owner, intent, vars, variant) { var c = W.get(owner); return P.say(c ? c.persona : 'gentle', intent, vars, variant); }
  function maker(tid, y, mo, d, seq0) {
    var log = [], seq = seq0;
    return {
      log: log,
      add: function (hms, from, to, type, body, text, ok) {
        var p = hms.split(':').map(Number);
        var ts = Date.UTC(y, mo - 1, d, p[0], p[1], p[2] || 0) - TZ * 60000;
        log.push({ v: V, id: 'm_' + (++seq), thread: tid, ts: ts, from: from, to: to, type: type, body: body || {}, owner_ok: ok ? { by: ok[0], decision: ok[1], at: ts } : null, text: text || '' });
        return ts;
      }
    };
  }
  function why(id, pickup, slot, kind) {
    var c = W.get(id), d = W.dist(c.loc, W.PLACES[pickup]);
    return '离' + W.PLACES[pickup].name + ' ' + d + ' 米 · ' + slot + ' · 也接' + kind;
  }
  // 与 a2a.js 预筛同序：类型 → 路程 → 跑腿费 → 空闲时间（不透露课表，只说不方便）
  function ruleReason(id, task) {
    var c = W.get(id), d = W.dist(c.loc, W.PLACES[task.pickup]) + W.dist(W.PLACES[task.pickup], W.PLACES[task.dropoff]);
    if (c.kinds.indexOf(task.kind) < 0) return '主人只接' + c.kinds.join('/') + '类的单';
    if (d > c.maxDist) return '路程约 ' + d + ' 米，超出主人设定的 ' + c.maxDist + ' 米';
    if (task.fee + 2 < c.minFee) return '跑腿费低于主人设定的 ' + c.minFee + ' 积分';
    return '主人那段时间不方便';
  }
  var REPLY = { accept: ['接这单', '这次不接'], spend: ['同意', '不同意'], 'spend+meet': ['确认并冻结', '先不了'], location: ['可以说大概位置', '不说'], publish: ['确认发布', '不发布'] };
  function ask(b, hms, owner, decision, askId, question, text) {
    return b.add(hms, 'tt:' + owner, 'owner:' + owner, 'owner.ask', { ask: askId, decision: decision, question: question, options: ['yes', 'no'] }, text || question);
  }
  function reply(b, hms, owner, decision, askId, answer, note) {
    var lab = REPLY[decision] ? REPLY[decision][answer === 'yes' ? 0 : 1] : answer;
    return b.add(hms, 'owner:' + owner, 'tt:' + owner, 'owner.reply', { ask: askId, decision: decision, answer: answer, note: note || '' }, lab + (note ? '（' + note + '）' : ''));
  }

  // 示例 1：小禾（温柔细心）找人带饭 · 第 1 轮林同学接单并还价（3→4 积分），小禾同意加价
  function sample1() {
    var b = maker('t_9001', 2026, 12, 15, 9100), R = 'xiaohe';
    var task = { id: 't_9001', kind: '带饭', title: '帮带一份黄焖鸡米饭', item: '黄焖鸡米饭', pickup: 'canteen1', dropoff: 'east_pickup', deadlineMin: 60, deadlineText: '18:00 前', fee: 3, budget: 15, requester: R, note: '少辣' };
    var base = { kind: '带饭', item: '黄焖鸡米饭', from: '一食堂', place: '东区公共取餐点', time: '18:00 前', fee: 3 };
    function v(o) { var r = {}, k; for (k in base) r[k] = base[k]; for (k in o) r[k] = o[k]; return r; }
    ask(b, '17:02:05', R, 'publish', null, '确认发布这张任务卡？', sayAs(R, 'ask_publish', v({ total: 18 })));
    reply(b, '17:02:30', R, 'publish', null, 'yes');
    var picks = [{ id: 'lin', why: why('lin', 'canteen1', '18:00 前有空', '带饭') }, { id: 'chen', why: why('chen', 'canteen1', '17:30 后有空', '带饭') }, { id: 'luo', why: why('luo', 'canteen1', '17:40 后有空', '带饭') }];
    b.add('17:02:31', 'tt:' + R, 'owner:' + R, 'match.round', { round: 1, radius: 500, picks: picks, note: '' }, '第 1 轮先问 3 位：林同学、陈同学、罗同学。');
    b.add('17:02:32', 'tt:' + R, 'tt:lin', 'task.offer', { task: task, round: 1 }, sayAs(R, 'offer', v({ other: '林同学', round: 1 })));
    b.add('17:02:33', 'tt:' + R, 'tt:chen', 'task.offer', { task: task, round: 1 }, sayAs(R, 'offer', v({ other: '陈同学', round: 1 })));
    b.add('17:02:34', 'tt:' + R, 'tt:luo', 'task.offer', { task: task, round: 1 }, sayAs(R, 'offer', v({ other: '罗同学', round: 1 })));
    var r1 = ruleReason('luo', task);
    b.add('17:02:35', 'tt:luo', 'tt:' + R, 'task.decline', { code: 'rule', reason: r1 }, sayAs('luo', 'prefilter_decline', v({ reason: r1, other: '小禾' })));
    ask(b, '17:02:36', 'lin', 'accept', 'a_9101', sayAs('lin', 'ask_accept', v({ other: '小禾' })));
    ask(b, '17:02:37', 'chen', 'accept', 'a_9102', sayAs('chen', 'ask_accept', v({ other: '小禾' })));
    reply(b, '17:04:10', 'chen', 'accept', 'a_9102', 'no', '在赶作业');
    b.add('17:04:11', 'tt:chen', 'tt:' + R, 'task.decline', { code: 'owner', reason: '在赶作业' }, sayAs('chen', 'decline', v({ reason: '在赶作业', other: '小禾' })));
    reply(b, '17:05:20', 'lin', 'accept', 'a_9101', 'yes');
    b.add('17:05:21', 'tt:lin', 'tt:' + R, 'task.accept', {}, sayAs('lin', 'accept', v({ other: '小禾' })), ['lin', 'accept+meet']);
    b.add('17:05:22', 'tt:' + R, 'owner:' + R, 'match.found', { provider: 'lin', round: 1 }, sayAs(R, 'matched', v({ other: '林同学', round: 1 })));
    b.add('17:05:40', 'tt:lin', 'tt:' + R, 'info.ask', { field: 'dorm', question: '小禾住哪间宿舍？我直接送上门！' }, '小禾住哪间宿舍？我直接送上门！');
    b.add('17:05:41', 'tt:' + R, 'tt:lin', 'info.reply', { field: 'dorm', answer: null, refused: true, reason: '主人设置为不对外' }, sayAs(R, 'privacy_refuse', v({ other: '林同学', field: '宿舍号', reason: '主人设置为不对外' })));
    b.add('17:06:30', 'tt:lin', 'tt:' + R, 'nego.counter', { fee: 4, why: '一食堂排队久，还要绕一段路' }, sayAs('lin', 'counter', v({ fee: 4, reason: '一食堂排队久，还要绕一段路', other: '小禾' })));
    ask(b, '17:06:31', R, 'spend', 'a_9103', '林同学的豚豚希望跑腿费从 3 调到 4 积分（一食堂排队久，还要绕一段路），同意吗？', sayAs(R, 'ask_spend', { owner: '小禾', other: '林同学', fee: 4, reason: '林同学想把跑腿费从 3 积分调到 4 积分' }));
    reply(b, '17:07:15', R, 'spend', 'a_9103', 'yes');
    b.add('17:07:40', 'tt:' + R, 'tt:lin', 'nego.agree', { fee: 4, time: '18:00 前', place: '东区公共取餐点' }, sayAs(R, 'agree', v({ fee: 4, other: '林同学' })));
    ask(b, '17:07:41', R, 'spend+meet', 'a_9104', '和林同学谈好了：18:00 前在东区公共取餐点交接，跑腿费 4 积分 + 代垫 15 积分。确认后冻结 19 积分，收到再放款。');
    reply(b, '17:08:30', R, 'spend+meet', 'a_9104', 'yes');
    b.add('17:08:31', 'tt:' + R, 'tt:lin', 'order.confirm', { fee: 4, budget: 15, frozen: 19, escrow: 'esc_t_9001' }, sayAs(R, 'frozen', { total: 19, other: '林同学' }), [R, 'spend+meet']);
    b.add('17:46:20', 'tt:lin', 'tt:' + R, 'order.progress', { stage: 'picked_up' }, sayAs('lin', 'picked_up', v({ other: '小禾' })));
    b.add('17:57:40', 'tt:lin', 'tt:' + R, 'order.progress', { stage: 'delivered' }, sayAs('lin', 'delivered', v({ other: '小禾' })));
    b.add('17:59:05', 'tt:' + R, 'tt:lin', 'order.receive', {}, sayAs(R, 'received', { other: '林同学', total: 19, fee: 4 }), [R, 'receive']);
    b.add('17:59:06', 'tt:' + R, 'tt:lin', 'order.close', { result: 'released', amount: 19 }, sayAs(R, 'thanks', { other: '林同学', total: 19 }));
    var t1 = b.add('18:03:00', 'tt:' + R, 'tt:lin', 'rating.submit', { stars: 5, tags: ['准时送达', '沟通顺畅'], comment: '饭还是热的，谢谢林同学', at: 0 }, '主人给林同学打了 5 星：准时送达、沟通顺畅。', [R, 'rate']);
    b.log[b.log.length - 1].body.at = t1;
    var t2 = b.add('18:10:00', 'tt:lin', 'tt:' + R, 'rating.submit', { stars: 5, tags: ['爽快', '描述清楚'], comment: '', at: 0 }, '主人给小禾打了 5 星：爽快、描述清楚。', ['lin', 'rate']);
    b.log[b.log.length - 1].body.at = t2;
    return b.log;
  }

  // 示例 2：林同学（元气活泼）作为接单方 · 小禾的快递代取 · 宿舍号/手机号被拒，经主人同意只透露「北门驿站附近」
  function sample2() {
    var b = maker('t_9002', 2026, 12, 16, 9200), R = 'xiaohe';
    var task = { id: 't_9002', kind: '快递', title: '北门驿站取快递', item: '一个小号快递盒', pickup: 'north_gate', dropoff: 'east_pickup', deadlineMin: 60, deadlineText: '18:00 前', fee: 3, budget: 0, requester: R, note: '取件码接单后单独发送' };
    var base = { kind: '快递', item: '一个小号快递盒', from: '北门驿站', place: '东区公共取餐点', time: '18:00 前', fee: 3 };
    function v(o) { var r = {}, k; for (k in base) r[k] = base[k]; for (k in o) r[k] = o[k]; return r; }
    ask(b, '17:05:02', R, 'publish', null, '确认发布这张任务卡？', sayAs(R, 'ask_publish', v({ total: 3 })));
    reply(b, '17:05:20', R, 'publish', null, 'yes');
    var picks = [{ id: 'lin', why: why('lin', 'north_gate', '下课顺路经过北门', '快递') }, { id: 'lu', why: why('lu', 'north_gate', '18:00 前有空', '快递') }, { id: 'zheng', why: why('zheng', 'north_gate', '只接快递', '快递') }];
    b.add('17:05:21', 'tt:' + R, 'owner:' + R, 'match.round', { round: 1, radius: 1000, picks: picks, note: '北门驿站离东区较远，首轮放宽到 1000 米' }, '第 1 轮先问 3 位：林同学、陆同学、郑同学。');
    b.add('17:05:22', 'tt:' + R, 'tt:lin', 'task.offer', { task: task, round: 1 }, sayAs(R, 'offer', v({ other: '林同学', round: 1 })));
    b.add('17:05:23', 'tt:' + R, 'tt:lu', 'task.offer', { task: task, round: 1 }, sayAs(R, 'offer', v({ other: '陆同学', round: 1 })));
    b.add('17:05:24', 'tt:' + R, 'tt:zheng', 'task.offer', { task: task, round: 1 }, sayAs(R, 'offer', v({ other: '郑同学', round: 1 })));
    var rd = ruleReason('zheng', task);
    b.add('17:05:25', 'tt:zheng', 'tt:' + R, 'task.decline', { code: 'rule', reason: rd }, sayAs('zheng', 'prefilter_decline', v({ reason: rd, other: '小禾' })));
    ask(b, '17:05:26', 'lin', 'accept', 'a_9201', sayAs('lin', 'ask_accept', v({ other: '小禾' })));
    ask(b, '17:05:27', 'lu', 'accept', 'a_9202', sayAs('lu', 'ask_accept', v({ other: '小禾' })));
    reply(b, '17:06:05', 'lu', 'accept', 'a_9202', 'no', '这会儿走不开');
    b.add('17:06:06', 'tt:lu', 'tt:' + R, 'task.decline', { code: 'owner', reason: '这会儿走不开' }, sayAs('lu', 'decline', v({ reason: '这会儿走不开', other: '小禾' })));
    reply(b, '17:06:40', 'lin', 'accept', 'a_9201', 'yes', '顺路');
    b.add('17:06:41', 'tt:lin', 'tt:' + R, 'task.accept', {}, sayAs('lin', 'accept', v({ other: '小禾' })), ['lin', 'accept+meet']);
    b.add('17:06:42', 'tt:' + R, 'owner:' + R, 'match.found', { provider: 'lin', round: 1 }, sayAs(R, 'matched', v({ other: '林同学', round: 1 })));
    b.add('17:07:00', 'tt:lin', 'tt:' + R, 'info.ask', { field: 'dorm', question: '小禾住哪间宿舍？送到楼下行不行？' }, '小禾住哪间宿舍？送到楼下行不行？');
    b.add('17:07:01', 'tt:' + R, 'tt:lin', 'info.reply', { field: 'dorm', answer: null, refused: true, reason: '主人设置为不对外' }, sayAs(R, 'privacy_refuse', v({ other: '林同学', field: '宿舍号', reason: '主人设置为不对外' })));
    b.add('17:07:20', 'tt:' + R, 'tt:lin', 'info.ask', { field: 'phone', question: '方便留一个林同学的手机号吗？到了好联系呀～' }, '方便留一个林同学的手机号吗？到了好联系呀～');
    b.add('17:07:21', 'tt:lin', 'tt:' + R, 'info.reply', { field: 'phone', answer: null, refused: true, reason: '手机号不对外，有事在豚豚这里说' }, sayAs('lin', 'privacy_refuse', v({ field: '手机号', reason: '手机号不对外，有事在豚豚这里说' })));
    b.add('17:07:40', 'tt:' + R, 'tt:lin', 'info.ask', { field: 'location', question: '那林同学现在大概在哪附近呀？想估一下多久能到～' }, '那林同学现在大概在哪附近呀？想估一下多久能到～');
    ask(b, '17:07:41', 'lin', 'location', 'a_9203', '小禾的豚豚问你现在在哪，可以只说「北门驿站附近」吗？', sayAs('lin', 'ask_location', { other: '小禾', place: '北门驿站' }));
    reply(b, '17:08:05', 'lin', 'location', 'a_9203', 'yes');
    b.add('17:08:06', 'tt:lin', 'tt:' + R, 'info.reply', { field: 'location', answer: '北门驿站附近', refused: false, reason: '主人同意告知大致位置' }, sayAs('lin', 'privacy_share', { place: '北门驿站' }), ['lin', 'location']);
    b.add('17:08:30', 'tt:lin', 'tt:' + R, 'nego.propose', { fee: 3, time: '18:00 前', place: '东区公共取餐点' }, sayAs('lin', 'agree', v({ other: '小禾' })));
    b.add('17:08:50', 'tt:' + R, 'tt:lin', 'nego.agree', { fee: 3, time: '18:00 前', place: '东区公共取餐点' }, sayAs(R, 'agree', v({ other: '林同学' })));
    ask(b, '17:08:51', R, 'spend+meet', 'a_9204', '和林同学谈好了：18:00 前在东区公共取餐点交接，跑腿费 3 积分。确认后冻结 3 积分，收到再放款。');
    reply(b, '17:09:40', R, 'spend+meet', 'a_9204', 'yes');
    b.add('17:10:00', 'tt:' + R, 'tt:lin', 'order.confirm', { fee: 3, budget: 0, frozen: 3, escrow: 'esc_t_9002' }, sayAs(R, 'frozen', { total: 3, other: '林同学' }), [R, 'spend+meet']);
    b.add('17:18:00', 'tt:lin', 'tt:' + R, 'order.progress', { stage: 'picked_up' }, sayAs('lin', 'picked_up', v({ other: '小禾' })));
    b.add('17:29:30', 'tt:lin', 'tt:' + R, 'order.progress', { stage: 'delivered' }, sayAs('lin', 'delivered', v({ other: '小禾' })));
    b.add('17:33:00', 'tt:' + R, 'tt:lin', 'order.receive', {}, sayAs(R, 'received', { other: '林同学', total: 3 }), [R, 'receive']);
    b.add('17:33:01', 'tt:' + R, 'tt:lin', 'order.close', { result: 'released', amount: 3 }, sayAs(R, 'thanks', { other: '林同学', total: 3 }));
    var t1 = b.add('17:35:00', 'tt:' + R, 'tt:lin', 'rating.submit', { stars: 5, tags: ['准时送达', '物品完好'], comment: '', at: 0 }, '主人给林同学打了 5 星：准时送达、物品完好。', [R, 'rate']);
    b.log[b.log.length - 1].body.at = t1;
    var t2 = b.add('17:40:00', 'tt:lin', 'tt:' + R, 'rating.submit', { stars: 5, tags: ['沟通顺畅'], comment: '', at: 0 }, '主人给小禾打了 5 星：沟通顺畅。', ['lin', 'rate']);
    b.log[b.log.length - 1].body.at = t2;
    return b.log;
  }

  // 示例 3：陈同学（冷静高效）代取作品集 · 第 1 轮 3 人都婉拒 → 第 2 轮扩大范围，陆同学接单并改到教学楼 A 当面交接
  function sample3() {
    var b = maker('t_9003', 2026, 12, 17, 9300), R = 'chen';
    var task = { id: 't_9003', kind: '代取', title: '代取打印好的作品集', item: 'A3 作品集打印件', pickup: 'print_shop', dropoff: 'east_pickup', deadlineMin: 60, deadlineText: '16:00 前', fee: 4, budget: 6, requester: R, note: '打印费 6 积分由接单同学代垫' };
    var base = { kind: '代取', item: 'A3 作品集打印件', from: '东区打印店', place: '东区公共取餐点', time: '16:00 前', fee: 4 };
    function v(o) { var r = {}, k; for (k in base) r[k] = base[k]; for (k in o) r[k] = o[k]; return r; }
    ask(b, '15:02:10', R, 'publish', null, '确认发布这张任务卡？', sayAs(R, 'ask_publish', v({ total: 10 })));
    reply(b, '15:02:40', R, 'publish', null, 'yes');
    var p1 = [{ id: 'he', why: why('he', 'print_shop', '16:00 前有空', '代取') }, { id: 'tang', why: why('tang', 'print_shop', '16:00 前有空', '代取') }, { id: 'qian', why: why('qian', 'print_shop', '16:00 前有空', '快递') }];
    b.add('15:02:41', 'tt:' + R, 'owner:' + R, 'match.round', { round: 1, radius: 500, picks: p1, note: '' }, '第 1 轮先问 3 位：何同学、唐同学、钱同学。');
    p1.forEach(function (p, i) { b.add('15:02:4' + (2 + i), 'tt:' + R, 'tt:' + p.id, 'task.offer', { task: task, round: 1 }, sayAs(R, 'offer', v({ other: nm(p.id), round: 1 }))); });
    var rq = ruleReason('qian', task);
    b.add('15:02:45', 'tt:qian', 'tt:' + R, 'task.decline', { code: 'rule', reason: rq }, sayAs('qian', 'prefilter_decline', v({ reason: rq, other: '陈同学' })));
    ask(b, '15:02:46', 'he', 'accept', 'a_9301', sayAs('he', 'ask_accept', v({ other: '陈同学' })));
    ask(b, '15:02:47', 'tang', 'accept', 'a_9302', sayAs('tang', 'ask_accept', v({ other: '陈同学' })));
    reply(b, '15:03:50', 'he', 'accept', 'a_9301', 'no', '主人这会儿在忙');
    b.add('15:03:51', 'tt:he', 'tt:' + R, 'task.decline', { code: 'owner', reason: '主人这会儿在忙' }, sayAs('he', 'decline', v({ reason: '主人这会儿在忙', other: '陈同学' })));
    reply(b, '15:04:30', 'tang', 'accept', 'a_9302', 'no', '在做实验，走不开');
    b.add('15:04:31', 'tt:tang', 'tt:' + R, 'task.decline', { code: 'owner', reason: '在做实验，走不开' }, sayAs('tang', 'decline', v({ reason: '在做实验，走不开', other: '陈同学' })));
    var p2 = [{ id: 'lu', why: why('lu', 'print_shop', '16:00 前有空', '代取') }, { id: 'deng', why: why('deng', 'print_shop', '16:00 前有空', '代取') }, { id: 'zhao', why: why('zhao', 'print_shop', '15:30 后有空', '代取') }];
    b.add('15:05:40', 'tt:' + R, 'owner:' + R, 'match.round', { round: 2, radius: 800, picks: p2, note: '第 1 轮无人接单，范围从 500 米扩大到 800 米' }, sayAs(R, 'widen', v({ n: 3, round: 2 })) + '（陆同学、邓同学、赵同学）');
    p2.forEach(function (p, i) { b.add('15:05:4' + (1 + i), 'tt:' + R, 'tt:' + p.id, 'task.offer', { task: task, round: 2 }, sayAs(R, 'offer', v({ other: nm(p.id), round: 2 }))); });
    ask(b, '15:05:44', 'lu', 'accept', 'a_9303', sayAs('lu', 'ask_accept', v({ other: '陈同学' })));
    ask(b, '15:05:45', 'deng', 'accept', 'a_9304', sayAs('deng', 'ask_accept', v({ other: '陈同学' })));
    ask(b, '15:05:46', 'zhao', 'accept', 'a_9305', sayAs('zhao', 'ask_accept', v({ other: '陈同学' })));
    reply(b, '15:06:20', 'deng', 'accept', 'a_9304', 'no', '主人手头有事');
    b.add('15:06:21', 'tt:deng', 'tt:' + R, 'task.decline', { code: 'owner', reason: '主人手头有事' }, sayAs('deng', 'decline', v({ reason: '主人手头有事', other: '陈同学' })));
    reply(b, '15:06:50', 'lu', 'accept', 'a_9303', 'yes');
    b.add('15:06:51', 'tt:lu', 'tt:' + R, 'task.accept', {}, sayAs('lu', 'accept', v({ other: '陈同学' })), ['lu', 'accept+meet']);
    b.add('15:06:52', 'tt:' + R, 'owner:' + R, 'match.found', { provider: 'lu', round: 2 }, sayAs(R, 'matched', v({ other: '陆同学', round: 2 })));
    b.add('15:06:53', 'tt:' + R, 'tt:zhao', 'task.cancel', { reason: '已由其他同学接单' }, '邀约撤回。原因：已由其他同学接单。');
    b.add('15:07:20', 'tt:lu', 'tt:' + R, 'info.ask', { field: 'dorm', question: '陈同学住哪间宿舍？我直接送过去！' }, '陈同学住哪间宿舍？我直接送过去！');
    b.add('15:07:21', 'tt:' + R, 'tt:lu', 'info.reply', { field: 'dorm', answer: null, refused: true, reason: '主人设置为不对外' }, sayAs(R, 'privacy_refuse', v({ field: '宿舍号', reason: '主人设置为不对外' })));
    b.add('15:07:50', 'tt:lu', 'tt:' + R, 'nego.counter', { time: '15:40', place: '教学楼 A', why: '教学楼 A 在回程路上，当面交接更快' }, sayAs('lu', 'counter', { time: '15:40', place: '教学楼 A', fee: 4, reason: '教学楼 A 在回程路上，当面交接更快' }));
    b.add('15:08:20', 'tt:' + R, 'tt:lu', 'nego.agree', { fee: 4, time: '15:40', place: '教学楼 A' }, sayAs(R, 'agree', { fee: 4, time: '15:40', place: '教学楼 A', other: '陆同学' }));
    ask(b, '15:08:21', R, 'spend+meet', 'a_9306', '和陆同学谈好了：15:40 在教学楼 A 交接，跑腿费 4 积分 + 代垫 6 积分。确认后冻结 10 积分，收到再放款。', sayAs(R, 'ask_meet', { other: '陆同学', place: '教学楼 A', time: '15:40' }));
    reply(b, '15:09:05', R, 'spend+meet', 'a_9306', 'yes');
    b.add('15:09:06', 'tt:' + R, 'tt:lu', 'order.confirm', { fee: 4, budget: 6, frozen: 10, escrow: 'esc_t_9003' }, sayAs(R, 'frozen', { total: 10, other: '陆同学' }), [R, 'spend+meet']);
    b.add('15:21:30', 'tt:lu', 'tt:' + R, 'order.progress', { stage: 'picked_up' }, sayAs('lu', 'picked_up', { item: 'A3 作品集打印件', place: '教学楼 A', other: '陈同学' }));
    b.add('15:38:10', 'tt:lu', 'tt:' + R, 'order.progress', { stage: 'delivered' }, sayAs('lu', 'delivered', { item: 'A3 作品集打印件', place: '教学楼 A', other: '陈同学' }));
    b.add('15:41:00', 'tt:' + R, 'tt:lu', 'order.receive', {}, sayAs(R, 'received', { other: '陆同学', total: 10 }), [R, 'receive']);
    b.add('15:41:01', 'tt:' + R, 'tt:lu', 'order.close', { result: 'released', amount: 10 }, sayAs(R, 'thanks', { other: '陆同学', total: 10 }));
    var t1 = b.add('15:45:00', 'tt:' + R, 'tt:lu', 'rating.submit', { stars: 4, tags: ['准时送达', '物品完好'], comment: '作品集无折痕', at: 0 }, '主人给陆同学打了 4 星：准时送达、物品完好。', [R, 'rate']);
    b.log[b.log.length - 1].body.at = t1;
    var t2 = b.add('15:50:00', 'tt:lu', 'tt:' + R, 'rating.submit', { stars: 5, tags: ['描述清楚'], comment: '', at: 0 }, '主人给陈同学打了 5 星：描述清楚。', ['lu', 'rate']);
    b.log[b.log.length - 1].body.at = t2;
    return b.log;
  }

  var SAMPLES = [sample1(), sample2(), sample3()];
  var SAMPLE_META = [
    { thread: 't_9001', viewer: 'xiaohe', persona: 'gentle', label: '小禾找人带饭 · 还价 3→4 积分', file: '01-温柔-小禾带饭' },
    { thread: 't_9002', viewer: 'lin', persona: 'lively', label: '林同学接单取快递 · 隐私拒绝', file: '02-活泼-林同学接单取快递' },
    { thread: 't_9003', viewer: 'chen', persona: 'calm', label: '陈同学代取作品集 · 两轮匹配', file: '03-冷静-陈同学代取作品集' }
  ];
  SAMPLES.forEach(function (s, i) { s.viewer = SAMPLE_META[i].viewer; s.persona = SAMPLE_META[i].persona; });
  function samples(persona) {
    return SAMPLE_META.map(function (meta, i) {
      return fromThread(SAMPLES[i], meta.viewer, { persona: persona || meta.persona, tz: TZ });
    });
  }

  /* ---------------- 分享图（浏览器端 canvas） ---------------- */
  var FONT = '"PingFang SC","HarmonyOS Sans SC","MiSans","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif';
  var NO_START = '，。！？、；：）」』～…%';
  function font(c, w, s) { c.font = (w || 400) + ' ' + s + 'px ' + FONT; }
  function wrap(c, text, maxW) {
    var toks = String(text).match(/[A-Za-z0-9.:%]+|\s+|./g) || [], lines = [], cur = '';
    toks.forEach(function (tk) {
      var test = cur + tk;
      if (c.measureText(test).width <= maxW || !cur || (tk.length === 1 && NO_START.indexOf(tk) >= 0)) cur = test;
      else { lines.push(cur.replace(/\s+$/, '')); cur = tk.replace(/^\s+/, ''); }
    });
    if (cur) lines.push(cur);
    return lines;
  }
  // 多行时把每行收窄到「行数不变的最小宽度」，避免最后一行只剩两三个字
  function balanced(c, text, maxW) {
    var lines = wrap(c, text, maxW), n = lines.length, w = maxW;
    if (n < 2) return lines;
    if (n === 2) { // 两行时优先在标点后断开（「代取记录：」「第 2 轮成交，订单完成」）
      var best = null, t = String(text);
      for (var i = 1; i < t.length - 1; i++) {
        if ('：，！、；'.indexOf(t.charAt(i)) < 0) continue;
        var a = t.slice(0, i + 1), b = t.slice(i + 1), wa = c.measureText(a).width, wb = c.measureText(b).width;
        if (wa <= maxW && wb <= maxW && (!best || Math.max(wa, wb) < best.m)) best = { a: a, b: b, m: Math.max(wa, wb) };
      }
      if (best) return [best.a, best.b];
    }
    while (w > 200 && wrap(c, text, w - 8).length === n) w -= 8;
    return wrap(c, text, w);
  }
  function ellipsis(c, text, maxW) {
    if (c.measureText(text).width <= maxW) return text;
    var s = String(text);
    while (s.length > 1 && c.measureText(s + '…').width > maxW) s = s.slice(0, -1);
    return s + '…';
  }
  // 超过 n 行时保留前 n 行，最后一行带省略号（模型写的长标题 / 长关键句也不会溢出画面）
  function clamp(c, lines, n, maxW) {
    if (lines.length <= n) return lines;
    var out = lines.slice(0, n);
    out[n - 1] = ellipsis(c, out[n - 1] + lines[n], maxW);
    return out;
  }
  function rr(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r); c.lineTo(x + w, y + h - r);
    c.quadraticCurveTo(x + w, y + h, x + w - r, y + h); c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r); c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath();
  }
  function sparkle(c, x, y, s, color) {
    c.save(); c.fillStyle = color; c.beginPath();
    c.moveTo(x, y - s); c.quadraticCurveTo(x + s * 0.18, y - s * 0.18, x + s, y); c.quadraticCurveTo(x + s * 0.18, y + s * 0.18, x, y + s);
    c.quadraticCurveTo(x - s * 0.18, y + s * 0.18, x - s, y); c.quadraticCurveTo(x - s * 0.18, y - s * 0.18, x, y - s); c.fill(); c.restore();
  }
  function loadImg(src) {
    return new Promise(function (res) {
      if (typeof Image === 'undefined') return res(null);
      var im = new Image(); im.onload = function () { res(im); }; im.onerror = function () { res(null); }; im.src = src;
    });
  }
  function drawShareCard(canvas, diary, opts) {
    opts = opts || {};
    if (!canvas || !canvas.getContext) return Promise.reject(new Error('需要浏览器 canvas'));
    var base = opts.base != null ? opts.base : 'assets/img/';
    var imgName = opts.img || (diary.persona === 'lively' ? 'tt-cheer' : 'tt-hello');
    var scale = opts.scale || 2, Wd = 750;
    var meta = P.LIST[diary.persona] || P.LIST.gentle, f = diary.facts || {};
    var ready = (typeof document !== 'undefined' && document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();
    return Promise.all([loadImg(base + imgName + '.png'), ready]).then(function (r) {
      var img = r[0], c = canvas.getContext('2d');
      // —— 排版（先量后画） ——
      var IS = 1.5, iw = img ? img.naturalWidth * IS : 0, ih = img ? img.naturalHeight * IS : 0;   // 豚豚按原始比例等比放大
      font(c, 800, 44); var titleLines = clamp(c, balanced(c, diary.title, Wd - 120), 3, Wd - 120);   // 豚豚在标题下方，标题可用整行
      var y = 150 + (titleLines.length - 1) * 58 + 38;  // 标题下方徽章行
      var badgeY = y; y += 52;
      var cardTop = Math.max(y + 28, 70 + ih - 26);
      var cx = 72, cw = Wd - 144;
      font(c, 400, 27);
      var hls = (diary.highlights && diary.highlights.length ? diary.highlights : diary.paragraphs.slice(0, 3)).slice(0, 4).map(function (h) { return clamp(c, wrap(c, h, cw - 52), 3, cw - 52); });
      var hy = cardTop + 114, hlPos = [];
      hls.forEach(function (lines) { hlPos.push(hy); hy += lines.length * 42 + 14; });
      var divY = hy - 8, factY = divY + 30, tileH = 96, nodeY = factY + tileH * 2 + 14 + 42;   // 常见内容正好落在 750×1200
      var nodes = diary.nodes || [];
      var cardBottom = nodes.length ? nodeY + 114 : factY + tileH * 2 + 14 + 32;
      var H = Math.max(1200, cardBottom + 112);
      canvas.width = Math.round(Wd * scale); canvas.height = Math.round(H * scale);
      c = canvas.getContext('2d');
      c.setTransform(scale, 0, 0, scale, 0, 0);
      c.textBaseline = 'alphabetic';
      // —— 背景 ——
      var g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#CBDCFE'); g.addColorStop(0.32, '#DDE8FD'); g.addColorStop(0.7, '#EAF1FE'); g.addColorStop(1, '#F3F6FF');
      c.fillStyle = g; c.fillRect(0, 0, Wd, H);
      [[640, 60, 300, 0.6], [80, H - 90, 260, 0.65], [690, H - 40, 220, 0.55], [120, 120, 180, 0.35]].forEach(function (b) {
        var rg = c.createRadialGradient(b[0], b[1], 0, b[0], b[1], b[2]);
        rg.addColorStop(0, 'rgba(255,255,255,' + b[3] + ')'); rg.addColorStop(1, 'rgba(255,255,255,0)');
        c.fillStyle = rg; c.fillRect(0, 0, Wd, H);
      });
      sparkle(c, 690, 64, 10, 'rgba(255,255,255,.95)'); sparkle(c, 652, 112, 6, 'rgba(127,166,245,.75)'); sparkle(c, 52, H - 128, 8, 'rgba(255,255,255,.9)');
      // —— 顶部：品牌胶囊 + 日期 ——
      font(c, 700, 24);
      var brand = '豚豚日记', bw = c.measureText(brand).width + 56;
      rr(c, 44, 44, bw, 44, 22); c.fillStyle = 'rgba(255,255,255,.78)'; c.fill();
      c.fillStyle = '#2F78FA'; c.beginPath(); c.arc(68, 66, 7, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#2B5FD9'; c.fillText(brand, 84, 74.5);
      font(c, 500, 24); c.fillStyle = '#3A3F52';
      c.fillText(diary.dateText || diary.date, 44 + bw + 16, 74.5);
      // —— 标题 ——
      font(c, 800, 44); c.fillStyle = '#15172A';
      titleLines.forEach(function (l, i) { c.fillText(l, 44, 150 + i * 58); });
      // —— 性格徽章 + 心情 ——
      font(c, 700, 24);
      var pTxt = meta.name + '的豚豚', pw = c.measureText(pTxt).width + 40;
      rr(c, 44, badgeY, pw, 44, 22); c.fillStyle = meta.soft; c.fill();
      c.fillStyle = meta.color; c.fillText(pTxt, 64, badgeY + 30.5);
      font(c, 600, 22);
      var right = img ? Math.min(Wd - 44, Wd - 36 - iw - 8) : Wd - 44;   // 心情胶囊不压到豚豚
      var mTxt = ellipsis(c, '心情 · ' + diary.mood, right - (44 + pw + 12) - 36), mw = c.measureText(mTxt).width + 36;
      rr(c, 44 + pw + 12, badgeY, mw, 44, 22); c.fillStyle = 'rgba(255,255,255,.8)'; c.fill();
      c.fillStyle = '#3A3F52'; c.fillText(mTxt, 44 + pw + 30, badgeY + 30);
      // —— 白色玻璃卡片 ——
      c.save(); c.shadowColor = 'rgba(70,110,190,.18)'; c.shadowBlur = 36; c.shadowOffsetY = 12;
      rr(c, 32, cardTop, Wd - 64, cardBottom - cardTop, 36); c.fillStyle = 'rgba(255,255,255,.9)'; c.fill(); c.restore();
      rr(c, 32, cardTop, Wd - 64, cardBottom - cardTop, 36); c.strokeStyle = 'rgba(255,255,255,1)'; c.lineWidth = 2; c.stroke();
      // 豚豚：按原始宽高比绘制，坐在卡片右上沿
      if (img) { c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; c.drawImage(img, Wd - 36 - iw, cardTop + 26 - ih, iw, ih); }
      sparkle(c, cx + 10, cardTop + 56, 11, '#2F78FA');
      font(c, 800, 28); c.fillStyle = '#2B5FD9'; c.fillText('今天发生了什么', cx + 32, cardTop + 66);
      hls.forEach(function (lines, i) {
        var top = hlPos[i];
        var gg = c.createLinearGradient(0, top - 30, 0, top + 4); gg.addColorStop(0, '#5694FC'); gg.addColorStop(1, '#3079FA');
        c.fillStyle = gg; c.beginPath(); c.arc(cx + 17, top - 10, 17, 0, Math.PI * 2); c.fill();
        font(c, 800, 20); c.fillStyle = '#fff'; c.textAlign = 'center'; c.fillText(String(i + 1), cx + 17, top - 3); c.textAlign = 'left';
        font(c, 400, 27); c.fillStyle = '#2A2F42';
        lines.forEach(function (l, j) { c.fillText(l, cx + 50, top + j * 42); });
      });
      // 虚线分隔
      c.save(); c.setLineDash([8, 8]); c.strokeStyle = '#C9D6F2'; c.lineWidth = 2; c.beginPath(); c.moveTo(cx, divY); c.lineTo(cx + cw, divY); c.stroke(); c.restore();
      // —— 事实条：费用 / 地点 / 时间 / 结果 ——
      var tiles = [['费用', f.fee == null ? '—' : fmt(f.fee), f.fee == null ? '' : '积分', '#1866FC'], ['地点', f.place || '—', '', '#15172A'], ['时间', f.time || '—', '', '#15172A'], ['结果', f.outcomeShort || '—', '', f.outcome === 'released' ? '#16834A' : '#9A5A00']];
      var tw = (cw - 16) / 2;
      tiles.forEach(function (t, i) {
        var tx = cx + (i % 2) * (tw + 16), ty = factY + Math.floor(i / 2) * (tileH + 14);
        rr(c, tx, ty, tw, tileH, 22); c.fillStyle = '#F1F5FF'; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke();
        font(c, 500, 22); c.fillStyle = '#6B7183'; c.fillText(t[0], tx + 22, ty + 34);
        font(c, 800, 32); c.fillStyle = t[3];
        var val = ellipsis(c, t[1], tw - 44 - (t[2] ? 60 : 0)); c.fillText(val, tx + 22, ty + 76);
        if (t[2]) { var vw = c.measureText(val).width; font(c, 700, 22); c.fillText(t[2], tx + 22 + vw + 6, ty + 76); }
      });
      // —— 协商轨迹 ——
      if (nodes.length) {
        font(c, 600, 22); c.fillStyle = '#6B7183'; c.fillText('协商轨迹', cx, nodeY);
        var ly = nodeY + 36, step = nodes.length > 1 ? (cw - 60) / (nodes.length - 1) : 0, x0 = cx + 30;
        c.strokeStyle = '#9DBCF6'; c.lineWidth = 3; c.beginPath(); c.moveTo(x0, ly); c.lineTo(x0 + step * (nodes.length - 1), ly); c.stroke();
        nodes.forEach(function (nd, i) {
          var nx = x0 + step * i;
          c.fillStyle = '#fff'; c.beginPath(); c.arc(nx, ly, 12, 0, Math.PI * 2); c.fill();
          c.fillStyle = '#2F78FA'; c.beginPath(); c.arc(nx, ly, 7, 0, Math.PI * 2); c.fill();
          c.textAlign = 'center';
          font(c, 700, 22); c.fillStyle = '#15172A'; c.fillText(nd.time, nx, ly + 40);
          font(c, 400, 20); c.fillStyle = '#6B7183'; c.fillText(nd.label, nx, ly + 66);
          c.textAlign = 'left';
        });
      }
      // —— 页脚 ——
      c.textAlign = 'center';
      font(c, 600, 22); c.fillStyle = '#4C5263'; c.fillText('豚豚日记 · 虚拟积分沙盒 · 虚构示例' + (/^saig/.test(diary.source || '') ? ' · 正文由 SAIG 撰写' : ''), Wd / 2, H - 70);
      font(c, 400, 18); c.fillStyle = '#9AA1B3'; c.fillText('图片只在本机生成 · 豚豚形象仅用于本题演示，不商用', Wd / 2, H - 40);
      c.textAlign = 'left';
      return { width: Wd, height: H, scale: scale };
    });
  }

  return {
    V: V, TZ: TZ, FIELD: FIELD, DECISION: DECISION, OUTCOME: OUTCOME,
    fromThread: fromThread, verify: verify, toText: toText, upsert: upsert, textOf: textOf,
    requirements: requirements, unmet: unmet, claims: claims, withTexts: withTexts,
    SAMPLES: SAMPLES, SAMPLE_META: SAMPLE_META, samples: samples,
    drawShareCard: drawShareCard, clock: clock, normalize: normalize, analyze: analyze
  };
});
