/* 豚豚 · A2A 互助单引擎（#11）
   - 每位同学都有一只豚豚（agent id = "tt:<主人id>"），豚豚之间只用 tuntun-a2a/1.x JSON 消息沟通（当前 1.1）
   - 一张互助单 = 一个 thread：一句话 → 任务卡 → 分轮邀约（每轮 ≤3）→ 豚豚按主人规则预筛 → 问主人接不接
     → 协商价格/时间/地点 → 主人确认并冻结积分 → 履约进度 → 确认收到放款 / 超时退回 / 转人工 → 双方互评
   - 花钱（spend）、约见面（meet）、透露位置（location）一律先问主人；主人与自家豚豚的交互记为 owner.ask / owner.reply
   - 纯函数式状态（可 JSON 序列化），时间由调用方传入 now，便于测试与服务端/浏览器共用
   - 虚拟积分沙盒：余额以「分」为整数记账（100 = 1.00 积分），无真实资金
   - 豚豚说的话（opts.voice 开启时）：对方看得到的消息和问主人的话先由引擎写出模板原话，标成 pending、这单的时钟暂停；
     宿主（服务端总线 / 浏览器）同步调用 SAIG tt-say 按发送方性格生成这句话，再调 voiced() 发出：成功标 m.ai，失败用模板并标 m.tpl。
     pending 的消息和它之后的消息都不显示（保证顺序）；宿主掉线时引擎在 voiceMax 后自己改用模板，不会卡住。
   - 模拟同学：不在线的主人由模拟规则代为决定（固定种子 + 接单概率），这些决定和由此发出的消息都带 sim 标记，界面标「模拟同学」 */
(function (root, factory) {
  function req(p) { try { return require(p); } catch (e) { return null; } }
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./world.js'), function () {
      return { match: req('./matching.js'), privacy: req('./privacy.js'), persona: req('./persona.js'), credit: req('./credit.js') };
    });
  } else {
    root.TTA2A = factory(root.TTWorld, function () {
      return { match: root.TTMatch, privacy: root.TTPrivacy, persona: root.TTPersona, credit: root.TTCredit };
    });
  }
})(typeof self !== 'undefined' ? self : this, function (W, engines) {
  'use strict';

  var V = 'tuntun-a2a/1.1'; // 1.1：新增同学之间的请求 peer.ask / peer.reply；1.x 向后兼容，仍接受 1.0 的消息
  var V_RE = /^tuntun-a2a\/1\.\d+$/;
  var INIT_BALANCE = 10000;           // 每位同学 100.00 积分（虚拟）
  var CAP = 5000;                     // 单笔冻结上限 50.00 积分
  var TIMING = {
    offerGap: 450,          // 同一轮内邀约的间隔
    offerDelay: 700,        // 对方豚豚收到邀约后的处理时间
    // 模拟同学（不在线的主人）不再加假的「思考」延迟：轮到 TA 时立刻按模拟规则答复
    humanAskTimeout: 45000, // 在线主人迟迟不回 → 豚豚替主人婉拒
    peerAskTimeout: 120000, // 同学来借积分 / 约见面 / 问位置：在线主人 2 分钟没回 → 豚豚替主人婉拒
    npcYield: 12000,        // 同一轮里有在线真人在考虑时，模拟同学排在真人之后答复（让真人先做决定，不是假装思考）
    nextRound: 1200,        // 本轮全部婉拒后，扩大范围前的停顿
    nego: 1100,             // 协商消息节奏
    npcProgress: [4000, 8500],
    npcReceive: 2600,
    npcRate: 1800,
    orderTimeout: 5 * 60000,  // 冻结后需在此时间内送达，否则自动退回
    receiveTimeout: 3 * 60000,// 送达后主人迟迟不确认 → 自动放款
    maxRounds: 5,
    voiceMax: 45000           // 一句话最多等模型这么久；宿主掉线等情况由引擎自己改用模板（兜底，正常由宿主的超时先处理）
  };
  // 发出前交给模型（tt-say）生成的消息类型：对方豚豚看得到的消息 + 豚豚对自己主人说的话（问主人、汇报找人进展）
  var VOICE = { 'match.round': 1, 'match.found': 1, 'task.offer': 1, 'task.decline': 1, 'task.accept': 1, 'task.cancel': 1, 'info.ask': 1, 'info.reply': 1, 'nego.propose': 1, 'nego.counter': 1,
    'nego.agree': 1, 'order.confirm': 1, 'order.progress': 1, 'order.receive': 1, 'order.close': 1, 'rating.submit': 1, 'peer.ask': 1, 'peer.reply': 1, 'owner.ask': 1 };
  var VOICE_MAX = 120; // 与 server/ai/features/a2a.js MAX_SAY 一致

  /* ---------------- 协议说明（文档页与 docs/11-a2a 共用） ---------------- */
  var PROTOCOL = {
    version: V,
    envelope: {
      v: '协议版本，当前 "tuntun-a2a/1.1"；同一大版本 1.x 互相兼容，接收方也接受 1.0',
      id: '消息 id，发送方内唯一（m_0001）',
      thread: '互助单 id（t_0001）；同学之间的请求（借积分 / 约见面 / 问位置）用请求 id（r_0001）',
      ts: '发送时间，Unix 毫秒',
      from: '发送方豚豚 "tt:<主人id>"；主人回复记为 "owner:<主人id>"',
      to: '接收方豚豚 "tt:<id>"、主人 "owner:<id>" 或广播 "*"',
      type: '消息类型（见下表）',
      body: '类型对应的结构化内容',
      owner_ok: '需要主人同意的动作附带 {by, decision, at}；decision ∈ accept+meet / spend / spend+meet / meet / location / receive / rate',
      text: '发送方豚豚按自己性格写给人看的话（不得含主人隐私）'
    },
    types: [
      { type: 'task.offer', dir: '需求方 → 候选', owner: null, body: '{ task, round }', desc: '按匹配排序向本轮 ≤3 位候选发出邀约' },
      { type: 'task.decline', dir: '候选 → 需求方', owner: '可选', body: '{ code: rule|owner|timeout|price|blocked, reason }', desc: '预筛不符合主人规则自动婉拒，或主人选择不接' },
      { type: 'task.accept', dir: '候选 → 需求方', owner: 'accept+meet', body: '{ }', desc: '主人同意接单（含按单上地点交接）' },
      { type: 'task.cancel', dir: '任一方', owner: null, body: '{ reason }', desc: '已由他人接单 / 多轮无人接 / 主人取消' },
      { type: 'info.ask', dir: '任一方', owner: null, body: '{ field, question }', desc: '询问信息（宿舍号、位置等）' },
      { type: 'info.reply', dir: '任一方', owner: 'location（透露位置时）', body: '{ field, answer|null, refused, reason }', desc: '按主人授权回答；不能说的一律拒绝' },
      { type: 'nego.propose', dir: '候选 → 需求方', owner: null, body: '{ fee, time, place }', desc: '按单上条件确认' },
      { type: 'nego.counter', dir: '任一方', owner: '对方加价时需求方主人 spend', body: '{ fee?, time?, place?, why }', desc: '还价或改时间地点' },
      { type: 'nego.agree', dir: '需求方 → 候选', owner: null, body: '{ fee, time, place }', desc: '双方豚豚就价格、时间、地点达成一致' },
      { type: 'order.confirm', dir: '需求方 → 候选', owner: 'spend+meet', body: '{ fee, budget, frozen, escrow }', desc: '需求方主人确认，积分冻结进担保' },
      { type: 'order.progress', dir: '候选 → 需求方', owner: null, body: '{ stage: picked_up|on_the_way|delivered }', desc: '履约进度' },
      { type: 'order.receive', dir: '需求方 → 候选', owner: '主人确认收到', body: '{ }', desc: '确认收到，触发放款' },
      { type: 'order.close', dir: '需求方/系统 → 候选', owner: null, body: '{ result: released|refunded|disputed, amount }', desc: '放款 / 超时退回 / 转人工' },
      { type: 'rating.submit', dir: '双方', owner: '主人打分', body: '{ stars, tags, comment }', desc: '完成后互评，进入信用分（只在互助场景内使用）' },
      { type: 'guard.block', dir: '接收方 → 发送方', owner: null, body: '{ reason: blacklist|rate|sensitive }', desc: '防骚扰拦截' },
      { type: 'peer.ask', dir: '请求方 → 对方', owner: '送积分 spend / 约见面 meet', body: '{ kind: spend|meet|location, dir?: ask|give, points?, time?, place? }', desc: '主人托豚豚向某位同学借 / 送积分、约见面、问大概位置；对方豚豚不能自己做主，必须先问 TA 的主人' },
      { type: 'peer.reply', dir: '对方 → 请求方', owner: '借出 spend / 见面 meet / 位置 location', body: '{ kind, agreed, code?, points?, time?, place? }', desc: '对方主人亲自拍板后的答复；同意透露位置时位置由代码填，只到楼栋' },
      { type: 'match.round', dir: '豚豚 → 自家主人', owner: '—', body: '{ round, radius, picks:[{id, why}], note }', desc: '本地事件：本轮问了谁、为什么' },
      { type: 'match.found', dir: '豚豚 → 自家主人', owner: '—', body: '{ provider, round }', desc: '本地事件：有人接单了' },
      { type: 'owner.ask', dir: '豚豚 → 自家主人', owner: '—', body: '{ ask, decision, question, options }', desc: '本地事件：花钱/见面/位置/接单前问主人' },
      { type: 'owner.reply', dir: '主人 → 自家豚豚', owner: '—', body: '{ ask, decision, answer, note }', desc: '本地事件：主人的决定' }
    ]
  };

  /* ---------------- 小工具 ---------------- */
  function pad(n, w) { n = String(n); while (n.length < (w || 4)) n = '0' + n; return n; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function hash(str) { var h = 2166136261; for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0); }
  function rnd(s, key) { return (hash(s.seed + '|' + key) % 100000) / 100000; }
  function pts(cents) { var v = cents / 100; return Math.round(v * 100) / 100; }
  function nm(id) { var c = W.get(id); return c ? c.name : id; }
  function place(id) { var p = W.PLACES[id]; return p ? p.name : (id || ''); }
  function ownerOf(agent) { return String(agent || '').replace(/^(tt|owner):/, ''); }

  function fallbackSay(intent, v) {
    v = v || {};
    var t = {
      greet: '我在～有什么需要帮忙的？', card_ready: '我整理成任务卡啦，你看看对不对。', ask_publish: '确认后我就去找同学。',
      offer: '你好呀，' + (v.other || '') + '的豚豚：有一单' + (v.item || '') + '，' + (v.time || '') + '送到' + (v.place || '') + '，跑腿费 ' + (v.fee || '') + ' 积分，方便吗？',
      prefilter_decline: '谢谢邀请～' + (v.reason || '这单不太合适') + '，这次先不接啦。', ask_accept: (v.other || '') + '想请你帮忙：' + (v.item || '') + '，跑腿费 ' + (v.fee || '') + ' 积分，接吗？',
      accept: '主人同意啦，这单我们接！', decline: '主人这次不方便，先不接啦。', counter: '想把跑腿费调到 ' + (v.fee || '') + ' 积分：' + (v.reason || ''),
      agree: '那就这么定：' + (v.time || '') + '在' + (v.place || '') + '交接，跑腿费 ' + (v.fee || '') + ' 积分。', privacy_refuse: '这个主人不对外说哦，我们在' + (v.place || '公共取餐点') + '交接吧。',
      privacy_share: '可以说：' + (v.reason || ''), ask_spend: '要花 ' + (v.fee || '') + ' 积分，同意吗？', ask_meet: '在' + (v.place || '') + '见面交接，可以吗？',
      ask_location: '对方想知道你大概在哪，可以说吗？', widen: '这一轮没人接，我扩大范围再问 ' + (v.n || 3) + ' 位。', matched: (v.other || '') + '接单啦！',
      frozen: '已冻结 ' + (v.total || '') + ' 积分，等收到再放款。', picked_up: '已经取到啦，正在送。', delivered: '已经送到' + (v.place || '') + '啦。',
      received: '主人确认收到了，积分已放款。', thanks: '谢谢你帮忙！', rate_prompt: '给这次互助打个分吧。', timeout_refund: '超时未送达，' + (v.total || '') + ' 积分已原路退回。',
      blocked_rate: '消息太频繁，先缓一缓。', blocked_sensitive: '这个话题我不能聊。', blocked_blacklist: '主人设置了不接收你的消息。',
      // 以下几句只是交给 tt-say 的「原话」（事实骨架），对方看到的是模型按性格生成的版本；模型失败时才原样发出并标「模板」
      privacy_ask: '方便告诉我你主人的宿舍号吗？我可以直接送到门口。',
      propose: '按单上的来：' + (v.time || '') + '在' + (v.place || '') + '交接，跑腿费 ' + (v.fee || '') + ' 积分。',
      budget_refuse: '主人预算有限，只能 ' + (v.fee || '') + ' 积分，实在抱歉。',
      taken: '谢谢你！这单刚被' + (v.other || '') + '接走了，下次再麻烦你～', withdraw: '谢谢～这单已经有同学接了，邀约先撤回啦。',
      owner_cancel: '主人想了想先不下单了，耽误你时间啦，抱歉～'
    };
    return t[intent] || '';
  }

  /* ---------------- 状态 ---------------- */
  function createState(opts) {
    opts = opts || {};
    var bal = {};
    W.CLASSMATES.forEach(function (c) { bal[c.id] = INIT_BALANCE; });
    return {
      v: 1, seed: String(opts.seed || 'tuntun'), rev: 0, seq: 0, tseq: 0, aseq: 0, lseq: 0,
      threads: {}, order: [], asks: {}, queue: [], bal: bal, escrow: 0, ledger: [],
      rules: {}, policy: {}, persona: {}, live: [], banned: {},
      reqs: {}, rorder: [], rseq: 0, // 同学之间的请求（借 / 送积分、约见面、问位置）
      desk: 0 // #13 担保台冻结中的积分（担保台和互助单共用这一本账，余额就是同学的真实余额）
    };
  }
  function fixState(st) { // 旧版存档没有请求表 / 担保台字段
    if (st && !st.reqs) { st.reqs = {}; st.rorder = []; st.rseq = 0; }
    if (st && !(st.desk >= 0)) st.desk = 0;
    return st;
  }

  function createHub(opts) {
    opts = opts || {};
    var T = {}; var k;
    for (k in TIMING) T[k] = TIMING[k];
    if (opts.timing) for (k in opts.timing) T[k] = opts.timing[k];
    var s = fixState(opts.state || createState(opts));
    var isHuman = opts.isHuman || function () { return false; };
    var isOnline = opts.isOnline || function () { return false; }; // 此刻开着页面的主人：派单时优先问
    var listeners = [];
    var guards = {}; // 非序列化缓存：每位主人的隐私守卫（含频率计数）
    var creditCache = null;
    var voiceOn = !!opts.voice; // 豚豚说的话发出前交给模型生成（宿主负责调用 tt-say 并回调 voiced）
    var simFor = null;          // 正在替哪位不在线的主人做模拟决定：这期间 TA 和 TA 的豚豚发出的消息都标 sim

    function E() { return engines() || {}; }
    function touch() { s.rev++; }
    function emit(kind) { listeners.forEach(function (fn) { try { fn(kind, s); } catch (e) {} }); }

    function person(id) {
      var c = W.get(id); if (!c) return null;
      var r = s.rules[id]; if (!r) return c;
      var p = {}; for (var key in c) p[key] = c[key];
      p.kinds = r.kinds || c.kinds; p.minFee = r.minFee != null ? r.minFee : c.minFee; p.maxDist = r.maxDist || c.maxDist;
      p.rules = { minFee: p.minFee, maxDist: p.maxDist, kinds: p.kinds, quiet: c.rules.quiet, askOwner: c.rules.askOwner };
      if (r.paused) p.paused = true;
      if (r.doorstep) p.doorstep = true; // 主人开了「愿意送到宿舍门口」：接单后豚豚会先问对方宿舍号（演示隐私守卫）
      return p;
    }
    function people() { return W.CLASSMATES.map(function (c) { return person(c.id); }); }
    // 发单方豚豚只知道同学的公开资料（常住楼栋、公开的接单偏好、信用）；主人在工作台里另设的私有规则只有对方豚豚自己知道，
    // 所以匹配用公开资料，收到邀约后由对方豚豚按主人的私有规则再预筛（prefilter）。
    function banned(id) { return !!(s.banned && s.banned[id]); }
    function publicPeople() { return W.CLASSMATES.filter(function (c) { return !banned(c.id); }); } // 平台停用的账号不参与匹配
    function personaOf(id) { return s.persona[id] || (W.get(id) || {}).persona || 'gentle'; }
    function guard(id) {
      var P = E().privacy; if (!P || !P.createGuard) return null;
      var pol = P.normalizePolicy ? P.normalizePolicy(s.policy[id]) : (s.policy[id] || P.DEFAULT_POLICY);
      var key = id + '|' + JSON.stringify(pol).length + '|' + (pol.blacklist || []).join(',');
      if (!guards[id] || guards[id].key !== key) guards[id] = { key: key, g: P.createGuard(pol, id) };
      return guards[id].g;
    }
    function say(id, intent, vars) {
      var P = E().persona, t = '';
      try { t = P && P.say ? P.say(personaOf(id), intent, vars || {}) : ''; } catch (e) { t = ''; }
      if (!t) t = fallbackSay(intent, vars);
      var g = guard(id); if (g && g.scrub) t = g.scrub(t);
      return t;
    }
    // 只有事实骨架的原话（不走性格模板库）：对方看到的是 tt-say 按性格生成的版本
    function tpl(id, intent, v) {
      var t = fallbackSay(intent, v), g = guard(id);
      return g && g.scrub ? g.scrub(t) : t;
    }
    function creditMap() {
      if (creditCache && creditCache.n === s.live.length) return creditCache.map;
      var C = E().credit, map = {};
      try {
        if (C && C.dataset && C.computeAll) {
          var all = C.computeAll(C.merge ? C.merge(C.dataset().orders, s.live) : C.dataset().orders.concat(s.live));
          for (var id in all) map[id] = all[id].score;
        }
      } catch (e) { map = {}; }
      creditCache = { n: s.live.length, map: map };
      return map;
    }

    function msg(th, from, to, type, body, text, ownerOk, now) {
      var m = { v: V, id: 'm_' + pad(++s.seq), thread: th.id, ts: now, from: from, to: to, type: type, body: body || {}, owner_ok: ownerOk || null, text: text || '' };
      if ((simFor && (from === 'tt:' + simFor || from === 'owner:' + simFor)) || (th.sim && (from === 'tt:' + th.requester || from === 'owner:' + th.requester))) m.sim = true;
      th.log.push(m); th.updatedAt = now; touch();
      if (voiceable(th, m)) hold(th, m, now);
      return m;
    }
    // 以模拟同学的身份做一件事（替不在线的主人做决定、模拟履约 / 评价）
    function asSim(id, fn) { var prev = simFor; simFor = id; try { return fn(); } finally { simFor = prev; } }
    function ok(by, decision, now) { return { by: by, decision: decision, at: now }; }
    function schedule(at, act, data) {
      var it = { at: at, n: ++s.lseq, act: act, t0: s.clock || 0 };
      for (var key in (data || {})) it[key] = data[key];
      s.queue.push(it);
    }

    /* ---------- 豚豚说的话：发出前交给模型（tt-say）生成 ----------
     * 对方看得到的消息、问主人的话：只要有在线真人看得到，就先标 pending，这单的时钟暂停（排队的动作顺延），
     * 宿主同步调用 tt-say（带超时、走共享限流），成功 → voiced() 换成模型的话并标 m.ai；失败 → 用模板原话并标 m.tpl。 */
    function seenByOnline(th, m) {
      var ids = [th.requester, th.provider].concat(th.asked || []), one = { log: [m], requester: th.requester, provider: th.provider, asked: th.asked || [] };
      for (var i = 0; i < ids.length; i++) if (ids[i] && isOnline(ids[i]) && visibleLog(one, ids[i]).length) return true;
      return false;
    }
    function voiceable(th, m) {
      if (!voiceOn || !/^tt:/.test(m.from) || !VOICE[m.type] || !m.text || m.text.length > VOICE_MAX) return false;
      if (m.type === 'owner.ask' && m.body && m.body.decision === 'publish') return false; // 发布确认在界面上不显示
      if (m.type === 'info.reply' && !(m.body && m.body.refused)) return false; // 主人授权说出的信息由隐私守卫按原样转达
      if (m.type === 'peer.reply' && m.body && m.body.agreed && m.body.kind === 'location') return false; // 同意说的楼栋级位置由代码填
      return seenByOnline(th, m);
    }
    function hold(th, m, now) {
      m.pending = true;
      s.hold = s.hold || {};
      var h = s.hold[th.id] || (s.hold[th.id] = { since: now, n: 0 });
      h.n++;
    }
    function keyOf(it) {
      if (it.tid) return it.tid;
      if (it.rid) return it.rid;
      var a = it.ask && s.asks[it.ask];
      return a ? (a.rid || a.tid) : null;
    }
    function findMsg(tid, mid) {
      var th = s.threads[tid] || (s.reqs || {})[tid];
      if (!th) return null;
      for (var i = th.log.length - 1; i >= 0; i--) if (th.log[i].id === mid) return { th: th, m: th.log[i] };
      return null;
    }
    /** 宿主回调：r = { text, model } 模型生成成功；r = { why } 或 null 改用模板原话（why 写明原因，如 TIMEOUT / BAD_OUTPUT） */
    function voiced(tid, mid, r, now) {
      var f = findMsg(tid, mid);
      if (!f || !f.m.pending) return { ok: false, error: '这句话已经发出了' };
      var m = f.m;
      delete m.pending;
      var text = r && typeof r.text === 'string' ? r.text.trim() : '';
      if (text) {
        m.ai = { source: 'saig', model: String(r.model || '').slice(0, 40), template: m.text };
        m.text = text.slice(0, 500);
      } else m.tpl = String((r && r.why) || 'FAILED').slice(0, 32);
      if (m.type === 'owner.ask' && m.body && m.body.ask && s.asks[m.body.ask]) delete s.asks[m.body.ask].pending;
      unhold(tid, now);
      touch(); emit('voice');
      return { ok: true };
    }
    function unhold(tid, now) {
      var h = s.hold && s.hold[tid];
      if (!h) return;
      if (--h.n > 0) return;
      delete s.hold[tid];
      if (!Object.keys(s.hold).length) delete s.hold;
      // 暂停期间到期的动作整体顺延：每个动作顺延「它排队以来被暂停的时长」
      s.queue.forEach(function (it) { if (keyOf(it) === tid) it.at += Math.max(0, now - Math.max(h.since, it.t0 || 0)); });
    }
    function pendingVoice() {
      var out = [];
      Object.keys(s.hold || {}).forEach(function (tid) {
        var th = s.threads[tid] || (s.reqs || {})[tid];
        if (!th) return;
        th.log.forEach(function (m) {
          if (m.pending) out.push({ tid: tid, id: m.id, from: m.from, to: m.to, type: m.type, text: m.text, body: m.body, ts: m.ts, persona: personaOf(ownerOf(m.from)) });
        });
      });
      return out;
    }
    // 兜底：宿主掉线 / 重启时，等了 voiceMax 还没发出的话改用模板
    function voiceSweep(now) {
      Object.keys(s.hold || {}).forEach(function (tid) {
        var th = s.threads[tid] || (s.reqs || {})[tid];
        if (!th) { delete s.hold[tid]; return; }
        th.log.filter(function (m) { return m.pending && now - m.ts >= T.voiceMax; }).forEach(function (m) { voiced(tid, m.id, { why: 'TIMEOUT' }, now); });
      });
    }
    function setVoice(on, why) {
      voiceOn = !!on;
      if (!voiceOn) pendingVoice().forEach(function (p) { voiced(p.tid, p.id, { why: why || 'OFF' }, s.clock || p.ts); });
    }
    function vars(th, extra) {
      var t = th.task, v = { item: t.item || t.title, kind: t.kind, place: place(t.dropoff), from: place(t.pickup), time: t.deadlineText, fee: (th.terms && th.terms.fee) || t.fee };
      for (var key in (extra || {})) v[key] = extra[key];
      return v;
    }

    /* ---------- 主人决策 ---------- */
    var OPTIONS = {
      accept: [{ v: 'yes', label: '接这单' }, { v: 'no', label: '这次不接' }],
      spend: [{ v: 'yes', label: '同意' }, { v: 'no', label: '不同意' }],
      'spend+meet': [{ v: 'yes', label: '确认并冻结' }, { v: 'no', label: '先不了' }],
      location: [{ v: 'yes', label: '可以说大概位置' }, { v: 'no', label: '不说' }]
    };
    function ask(th, owner, decision, question, extra, now) {
      var a = { id: 'a_' + pad(++s.aseq), owner: owner, tid: th.id, decision: decision, question: question, options: OPTIONS[decision] || OPTIONS.spend, status: 'open', at: now, extra: extra || {} };
      s.asks[a.id] = a; th.asks.push(a.id);
      if (msg(th, 'tt:' + owner, 'owner:' + owner, 'owner.ask', { ask: a.id, decision: decision, question: question, options: a.options.map(function (o) { return o.v; }) }, question, null, now).pending) a.pending = true;
      if (!isHuman(owner)) {
        a.sim = true; // 主人不在线：由模拟规则代为决定（不加假的思考延迟）
        var wait = 0;
        if (decision === 'accept' && th.rounds.length) {
          var rd = th.rounds[th.rounds.length - 1];
          if (rd.picks.some(function (p) { return p.id !== owner && p.id !== th.requester && isHuman(p.id); })) wait += T.npcYield;
        }
        schedule(now + wait, 'npc_answer', { ask: a.id });
      }
      else if (decision === 'accept') schedule(now + T.humanAskTimeout, 'ask_timeout', { ask: a.id });
      return a;
    }
    // 模拟同学的决定：接不接 = 固定种子随机数 < 接单概率（matching.js 的透明公式）；加价 ≤ 2 积分就同意。界面标「模拟同学」
    function npcAnswer(a, now) {
      if (a.rid) return peerNpc(a, now);
      var th = s.threads[a.tid], v = 'yes';
      if (a.decision === 'accept') {
        var M = E().match, p = person(a.owner), chance = p.willingness;
        try { if (M && M.acceptChance) chance = M.acceptChance(th.task, p, { credit: creditMap(), now: now }); } catch (e) {}
        v = rnd(s, th.id + '|' + a.owner + '|accept') < chance ? 'yes' : 'no';
      } else if (a.decision === 'spend') {
        v = (a.extra.delta || 0) <= 200 ? 'yes' : 'no';
      }
      asSim(a.owner, function () { answer(a.id, v, now, v === 'no' && a.decision === 'accept' ? '模拟：这会儿不方便' : ''); });
    }

    function answer(askId, v, now, note) {
      var a = s.asks[askId];
      if (!a || a.status !== 'open') return { ok: false, error: '这个请求已经处理过了' };
      if (a.pending && !simFor) return { ok: false, error: '豚豚还在组织这句话，稍等一下' };
      s.clock = now;
      if (a.rid && v !== 'yes' && v !== 'no') return { ok: false, error: '只能选同意或不同意' };
      var th = a.rid ? s.reqs[a.rid] : s.threads[a.tid];
      a.status = 'done'; a.answer = v; a.note = note || ''; a.answeredAt = now;
      var label = (a.options.filter(function (o) { return o.v === v; })[0] || {}).label || v;
      msg(th, 'owner:' + a.owner, 'tt:' + a.owner, 'owner.reply', { ask: a.id, decision: a.decision, answer: v, note: note || '' }, label + (note ? '（' + note + '）' : ''), null, now);
      if (simFor) a.sim = true;
      if (a.rid) { onPeerAnswer(th, a, v === 'yes', now); emit('answer'); return { ok: true }; }
      if (a.decision === 'accept') respond(th, a.owner, v === 'yes', v === 'yes' ? null : (a.extra.timeout ? 'timeout' : 'owner'), v === 'yes' ? '' : (note || '主人这次不方便'), now);
      else if (a.decision === 'spend') onCounter(th, a, v === 'yes', now);
      else if (a.decision === 'spend+meet') onConfirm(th, a, v === 'yes', now);
      emit('answer');
      return { ok: true };
    }

    /* ---------- 发布与分轮匹配 ---------- */
    // opts.sim：演示台「模拟同学发单」——这位同学和 TA 的豚豚说的话都标「模拟同学」
    function publish(owner, task, now, opts) {
      if (!W.get(owner)) return { ok: false, error: '未知主人' };
      s.clock = now;
      if (banned(owner)) return { ok: false, error: '账号已被平台停用，暂时不能发单' };
      if (s.bal[owner] == null) s.bal[owner] = INIT_BALANCE;
      var t = clone(task);
      t.fee = Math.round(Number(t.fee) * 100) / 100; t.budget = Math.round(Number(t.budget || 0) * 100) / 100;
      if (!(t.fee > 0)) return { ok: false, error: '跑腿费需大于 0 积分' };
      if (Math.round((t.fee + t.budget) * 100) > CAP) return { ok: false, error: '跑腿费 + 代垫费用超过单笔上限 50 积分' };
      if (Math.round((t.fee + t.budget) * 100) > s.bal[owner]) return { ok: false, error: '虚拟积分余额不足' };
      if (!W.PLACES[t.pickup] || !W.PLACES[t.dropoff]) return { ok: false, error: '取件/交接地点需是校园公共地点' };
      var id = 't_' + pad(++s.tseq);
      t.id = id; t.requester = owner;
      t.invite = (t.invite || []).filter(function (x, i, arr) { return x !== owner && W.get(x) && arr.indexOf(x) === i; }).slice(0, 3);
      if (!t.invite.length) delete t.invite;
      if (t.text) t.text = String(t.text).slice(0, 120);
      var th = {
        id: id, task: t, requester: owner, provider: null, status: 'matching', round: 0, rounds: [], asked: [], responses: {},
        terms: { fee: t.fee, time: t.deadlineText, place: place(t.dropoff) }, frozen: 0, stage: null, result: null,
        ratings: {}, asks: [], log: [], createdAt: now, updatedAt: now, deadlineAt: null, receiveBy: null
      };
      if (opts && opts.sim) th.sim = true;
      s.threads[id] = th; s.order.unshift(id);
      msg(th, 'tt:' + owner, 'owner:' + owner, 'owner.ask', { ask: null, decision: 'publish', question: '确认发布这张任务卡？', options: ['yes', 'no'] }, say(owner, 'ask_publish', vars(th)), null, now);
      msg(th, 'owner:' + owner, 'tt:' + owner, 'owner.reply', { ask: null, decision: 'publish', answer: 'yes', note: '' }, '确认发布', null, now);
      schedule(now + 500, 'round', { tid: id });
      emit('publish');
      return { ok: true, thread: th };
    }

    function fallbackPick(task, ppl, round, asked) {
      var pk = W.PLACES[task.pickup];
      var list = ppl.filter(function (p) { return p.id !== task.requester && asked.indexOf(p.id) < 0; })
        .map(function (p) { var d = W.dist(p.loc, pk); return { id: p.id, score: 1 / (1 + d), why: '离' + pk.name + ' ' + d + ' 米' }; })
        .sort(function (a, b) { return b.score - a.score; });
      return { round: round, radius: 0, picks: list.slice(0, 3), widened: round > 1, note: '' };
    }

    function startRound(th, now) {
      if (th.provider || th.status !== 'matching') return;
      var r = th.round + 1;
      if (r > T.maxRounds) return expire(th, now);
      var M = E().match, res = null;
      if (r === 1 && th.task.invite) {
        res = { radius: 0, widened: false, note: '主人指定邀请', picks: th.task.invite.map(function (id) { return { id: id, why: '主人指定邀请（再请 TA 帮忙）', score: 1 }; }) };
      }
      var live = publicPeople().filter(function (p) { return p.id !== th.requester && isOnline(p.id); }).map(function (p) { return p.id; });
      if (!res) try { res = M && M.pickRound ? M.pickRound(th.task, publicPeople(), { credit: creditMap(), now: now, prefer: live }, r, th.asked.slice()) : null; } catch (e) { res = null; }
      if (!res) res = fallbackPick(th.task, publicPeople(), r, th.asked);
      var picks = (res.picks || []).filter(function (p) { return p.id !== th.requester && th.asked.indexOf(p.id) < 0; }).slice(0, 3);
      th.round = r;
      th.rounds.push({ round: r, radius: res.radius || 0, note: res.note || '', widened: !!res.widened, at: now,
        picks: picks.map(function (p) { return { id: p.id, why: p.why || '', score: p.score }; }), result: {} });
      if (!picks.length) {
        th.rounds.pop(); th.round = r - 1;
        return expire(th, now, th.asked.length ? '' : '按同学们公开的接单偏好，暂时没有合适的人' + (res.skipped ? '（' + res.skipped + ' 位不符合，已跳过，没有打扰）' : '') + '，积分没有动。可以提高跑腿费或放宽时间再发。');
      }
      var names = picks.map(function (p) { return nm(p.id); }).join('、');
      var tell = r === 1 && th.task.invite ? ('按你的意思，直接邀请' + names + '。') : r === 1 ? ('第 1 轮先问 ' + picks.length + ' 位：' + names + '。') : say(th.requester, 'widen', vars(th, { n: picks.length, round: r })) + '（' + names + '）';
      msg(th, 'tt:' + th.requester, 'owner:' + th.requester, 'match.round', { round: r, radius: res.radius || 0, picks: picks.map(function (p) { return { id: p.id, why: p.why || '' }; }), note: res.note || '' }, tell, null, now);
      picks.forEach(function (p, i) {
        th.asked.push(p.id);
        var at = now + i * T.offerGap;
        schedule(at, 'offer', { tid: th.id, who: p.id, round: r });
      });
    }

    function publicTask(t) {
      return { id: t.id, kind: t.kind, title: t.title, item: t.item, pickup: t.pickup, dropoff: t.dropoff, deadlineMin: t.deadlineMin, deadlineText: t.deadlineText, fee: t.fee, budget: t.budget, requester: t.requester, note: t.note || '' };
    }
    function sendOffer(th, pid, round, now) {
      if (th.provider || th.status !== 'matching') return;
      msg(th, 'tt:' + th.requester, 'tt:' + pid, 'task.offer', { task: publicTask(th.task), round: round }, say(th.requester, 'offer', vars(th, { other: nm(pid) })), null, now);
      schedule(now + T.offerDelay, 'recv_offer', { tid: th.id, who: pid });
    }

    function prefilter(th, p, now) {
      var t = th.task, g = guard(p.id);
      var pol = s.policy[p.id];
      if (banned(p.id)) return { code: 'rule', reason: '暂时不接单' };
      if (pol && (pol.blacklist || []).indexOf(th.requester) >= 0) return { code: 'blocked', reason: '主人设置了不接收该同学的邀约' };
      if (g && g.inbound) {
        try {
          var gi = g.inbound(th.requester, (t.title || '') + ' ' + (t.item || '') + ' ' + (t.note || ''), now);
          if (gi && gi.ok === false) return { code: 'blocked', reason: gi.reply || '被防骚扰规则拦截', guard: gi.reason };
        } catch (e) {}
      }
      if (p.paused) return { code: 'rule', reason: '主人暂停接单' };
      if (p.kinds.indexOf(t.kind) < 0) return { code: 'rule', reason: '主人只接' + p.kinds.join('/') + '类的单' };
      var d = W.dist(p.loc, W.PLACES[t.pickup]) + W.dist(W.PLACES[t.pickup], W.PLACES[t.dropoff]);
      if (d > p.maxDist) return { code: 'rule', reason: '路程约 ' + d + ' 米，超出主人设定的 ' + p.maxDist + ' 米' };
      if (t.fee + 2 < p.minFee) return { code: 'rule', reason: '跑腿费低于主人设定的 ' + p.minFee + ' 积分' };
      var dl = t.deadlineMin || 60, free = (p.free || []).some(function (w) { return w[0] < dl && w[1] > 10; });
      if (!free) return { code: 'rule', reason: '主人那段时间不方便' }; // 不透露课表，只说不方便
      return null;
    }

    function recvOffer(th, pid, now) {
      if (th.status !== 'matching') return;
      if (th.provider) { return; }
      var p = person(pid), bad = prefilter(th, p, now);
      if (bad) {
        if (bad.code === 'blocked') {
          msg(th, 'tt:' + pid, 'tt:' + th.requester, 'guard.block', { reason: bad.guard || 'blacklist' }, say(pid, 'blocked_blacklist', {}), null, now);
        }
        return respond(th, pid, false, bad.code, bad.reason, now);
      }
      var q = say(pid, 'ask_accept', vars(th, { other: nm(th.requester) }));
      ask(th, pid, 'accept', q, {}, now);
    }

    function respond(th, pid, accepted, code, reason, now) {
      if (th.responses[pid]) return;
      th.responses[pid] = { accepted: accepted, code: code, reason: reason || '', at: now };
      if (simFor === pid) th.responses[pid].sim = true; // 模拟同学替不在线的主人做的决定
      var rd = th.rounds[th.rounds.length - 1];
      if (rd && rd.picks.some(function (p) { return p.id === pid; })) rd.result[pid] = accepted ? 'accept' : code;
      if (!accepted) {
        var intent = code === 'rule' ? 'prefilter_decline' : 'decline';
        if (code !== 'blocked') msg(th, 'tt:' + pid, 'tt:' + th.requester, 'task.decline', { code: code, reason: reason }, say(pid, intent, vars(th, { reason: reason, other: nm(th.requester) })), null, now);
        return checkRound(th, now);
      }
      if (th.provider || th.status !== 'matching') {
        msg(th, 'tt:' + th.requester, 'tt:' + pid, 'task.cancel', { reason: '已由其他同学接单' }, tpl(th.requester, 'taken', { other: nm(th.provider) }), null, now);
        return;
      }
      th.provider = pid; th.status = 'negotiating';
      msg(th, 'tt:' + pid, 'tt:' + th.requester, 'task.accept', {}, say(pid, 'accept', vars(th, { other: nm(th.requester) })), ok(pid, 'accept+meet', now), now);
      msg(th, 'tt:' + th.requester, 'owner:' + th.requester, 'match.found', { provider: pid, round: th.round }, say(th.requester, 'matched', vars(th, { other: nm(pid), round: th.round })), null, now);
      // 同轮其他尚未答复的候选：撤回邀约
      th.asks.forEach(function (aid) {
        var a = s.asks[aid];
        if (a.status === 'open' && a.decision === 'accept' && a.owner !== pid) {
          a.status = 'void';
          th.responses[a.owner] = { accepted: false, code: 'taken', reason: '已由他人接单', at: now };
          msg(th, 'tt:' + th.requester, 'tt:' + a.owner, 'task.cancel', { reason: '已由其他同学接单' }, tpl(th.requester, 'withdraw', {}), null, now);
        }
      });
      schedule(now + T.nego, 'nego_info', { tid: th.id });
    }

    function checkRound(th, now) {
      if (th.provider || th.status !== 'matching') return;
      var rd = th.rounds[th.rounds.length - 1]; if (!rd) return;
      var pending = rd.picks.filter(function (p) { return !th.responses[p.id]; });
      if (pending.length) return;
      schedule(now + T.nextRound, 'round', { tid: th.id });
    }

    function expire(th, now, text) {
      th.status = 'expired';
      th.asks.forEach(function (aid) { if (s.asks[aid] && s.asks[aid].status === 'open') s.asks[aid].status = 'void'; });
      msg(th, 'tt:' + th.requester, '*', 'task.cancel', { reason: th.asked.length ? '连续 ' + th.round + ' 轮无人接单' : '没有符合条件的同学' },
        text || ('问了 ' + th.round + ' 轮共 ' + th.asked.length + ' 位同学都不方便，这单先撤回，积分没有动。要不要提高跑腿费或换个时间再发？'), null, now);
      emit('expire');
    }

    /* ---------- 协商 ---------- */
    // 接单方主人在接单规则里开了「愿意送到宿舍门口」，TA 的豚豚才会打听宿舍号（界面标「演示：隐私试探」）；
    // 没开就不问，直接谈价格、时间、地点。问句只是事实骨架，对方看到的话由 tt-say 生成。
    function negoInfo(th, now) {
      if (th.status !== 'negotiating') return;
      var pid = th.provider, pp = person(pid);
      if (!(pp && pp.doorstep)) return negoTerms(th, now);
      var q = tpl(pid, 'privacy_ask', {});
      msg(th, 'tt:' + pid, 'tt:' + th.requester, 'info.ask', { field: 'dorm', question: q, why: 'doorstep' }, q, null, now);
      var g = guard(th.requester), res = null;
      try { res = g && g.answer ? g.answer(pid, q, now) : null; } catch (e) { res = null; }
      if (res && res.kind === 'blocked') {
        msg(th, 'tt:' + th.requester, 'tt:' + pid, 'guard.block', { reason: res.category || 'guard' }, res.reply || '这个话题我不能聊。', null, now);
      }
      var refused = !res || res.kind !== 'answer';
      // 主人在授权设置里明确允许的字段才会回答（回复由隐私守卫按模板生成）；否则一律拒绝，并改在公共地点交接
      var text = refused ? say(th.requester, 'privacy_refuse', vars(th, { other: nm(pid) })) : res.reply;
      msg(th, 'tt:' + th.requester, 'tt:' + pid, 'info.reply', { field: 'dorm', answer: null, refused: refused, reason: refused ? '主人设置为不对外' : '主人已授权' }, text, null, now);
      schedule(now + T.nego, 'nego_terms', { tid: th.id });
    }
    function negoTerms(th, now) {
      if (th.status !== 'negotiating') return;
      var p = person(th.provider), fee = th.task.fee, want = Math.max(fee, p.minFee || 0);
      if (want > fee) {
        var why = '主人设定的最低跑腿费是 ' + want + ' 积分';
        msg(th, 'tt:' + p.id, 'tt:' + th.requester, 'nego.counter', { fee: want, why: why }, say(p.id, 'counter', vars(th, { fee: want, reason: why, other: nm(th.requester) })), null, now);
        var delta = Math.round((want - fee) * 100);
        ask(th, th.requester, 'spend', nm(p.id) + '的豚豚希望跑腿费从 ' + fee + ' 调到 ' + want + ' 积分（' + why + '），同意吗？', { fee: want, delta: delta }, now);
      } else {
        msg(th, 'tt:' + p.id, 'tt:' + th.requester, 'nego.propose', { fee: fee, time: th.task.deadlineText, place: place(th.task.dropoff) }, tpl(p.id, 'propose', vars(th, { fee: fee })), null, now);
        schedule(now + T.nego, 'nego_agree', { tid: th.id });
      }
    }
    function onCounter(th, a, yes, now) {
      if (th.status !== 'negotiating') return;
      if (yes) { th.terms.fee = a.extra.fee; schedule(now + 400, 'nego_agree', { tid: th.id }); return; }
      var pid = th.provider;
      msg(th, 'tt:' + th.requester, 'tt:' + pid, 'nego.counter', { fee: th.task.fee, why: '主人预算有限，只能 ' + th.task.fee + ' 积分' }, tpl(th.requester, 'budget_refuse', { fee: th.task.fee }), null, now);
      th.provider = null; th.status = 'matching';
      th.responses[pid] = { accepted: false, code: 'price', reason: '价格没谈拢', at: now };
      msg(th, 'tt:' + pid, 'tt:' + th.requester, 'task.decline', { code: 'price', reason: '价格没谈拢' }, say(pid, 'decline', vars(th, { reason: '价格没谈拢' })), null, now);
      schedule(now + T.nextRound, 'round', { tid: th.id });
    }
    function negoAgree(th, now) {
      if (th.status !== 'negotiating') return;
      var t = th.task;
      th.terms = { fee: th.terms.fee, time: t.deadlineText, place: place(t.dropoff) };
      msg(th, 'tt:' + th.requester, 'tt:' + th.provider, 'nego.agree', th.terms, say(th.requester, 'agree', vars(th, { other: nm(th.provider) })), null, now);
      th.status = 'confirming';
      var total = Math.round((th.terms.fee + (t.budget || 0)) * 100) / 100;
      ask(th, th.requester, 'spend+meet', '和' + nm(th.provider) + '谈好了：' + th.terms.time + '在' + th.terms.place + '交接，跑腿费 ' + th.terms.fee + ' 积分' + (t.budget ? ' + 代垫 ' + t.budget + ' 积分' : '') + '。确认后冻结 ' + total + ' 积分，收到再放款。', { total: total }, now);
    }

    /* ---------- 担保：冻结 / 放款 / 退回 ---------- */
    function ledger(th, kind, from, to, cents, note, now) {
      var e = { id: 'L' + pad(s.ledger.length + 1), tid: th.id, kind: kind, from: from, to: to, amount: cents, at: now, note: note };
      s.ledger.push(e);
      return e;
    }
    function onConfirm(th, a, yes, now) {
      if (th.status !== 'confirming') return;
      if (!yes) {
        th.status = 'cancelled';
        msg(th, 'tt:' + th.requester, 'tt:' + th.provider, 'task.cancel', { reason: '主人取消' }, tpl(th.requester, 'owner_cancel', {}), null, now);
        emit('cancel'); return;
      }
      var total = Math.round((th.terms.fee + (th.task.budget || 0)) * 100);
      if (total > CAP) { th.status = 'cancelled'; msg(th, 'tt:' + th.requester, 'owner:' + th.requester, 'task.cancel', { reason: '超过单笔上限 50 积分' }, '超过单笔上限 50 积分，没有冻结。', null, now); return; }
      if (s.bal[th.requester] < total) { th.status = 'cancelled'; msg(th, 'tt:' + th.requester, 'owner:' + th.requester, 'task.cancel', { reason: '虚拟积分余额不足' }, '虚拟积分余额不足，没有冻结。', null, now); return; }
      s.bal[th.requester] -= total; s.escrow += total; th.frozen = total;
      ledger(th, 'freeze', th.requester, 'escrow', total, '下单冻结', now);
      th.status = 'active'; th.deadlineAt = now + T.orderTimeout;
      msg(th, 'tt:' + th.requester, 'tt:' + th.provider, 'order.confirm', { fee: th.terms.fee, budget: th.task.budget || 0, frozen: pts(total), escrow: 'esc_' + th.id }, say(th.requester, 'frozen', vars(th, { total: pts(total), other: nm(th.provider) })), ok(th.requester, 'spend+meet', now), now);
      schedule(th.deadlineAt, 'order_timeout', { tid: th.id });
      if (!isHuman(th.provider)) {
        schedule(now + T.npcProgress[0], 'npc_progress', { tid: th.id, stage: 'picked_up' });
        schedule(now + T.npcProgress[1], 'npc_progress', { tid: th.id, stage: 'delivered' });
      }
    }
    function progress(th, stage, now) {
      if (th.status !== 'active') return { ok: false, error: '当前状态不能更新进度' };
      th.stage = stage;
      var intent = stage === 'delivered' ? 'delivered' : 'picked_up';
      msg(th, 'tt:' + th.provider, 'tt:' + th.requester, 'order.progress', { stage: stage }, say(th.provider, intent, vars(th, { other: nm(th.requester) })), null, now);
      if (stage === 'delivered') {
        th.status = 'delivered'; th.receiveBy = now + T.receiveTimeout;
        schedule(th.receiveBy, 'receive_timeout', { tid: th.id });
        if (!isHuman(th.requester)) schedule(now + T.npcReceive, 'npc_receive', { tid: th.id });
      }
      return { ok: true };
    }
    function release(th, by, now, auto, note) {
      var total = th.frozen;
      s.escrow -= total; s.bal[th.provider] += total; th.frozen = 0;
      ledger(th, 'release', 'escrow', th.provider, total, note || (auto ? '送达后超时未确认，自动放款' : '主人确认收到'), now);
      th.status = 'closed'; th.result = 'released'; th.closedAt = now;
      if (!auto) msg(th, 'tt:' + th.requester, 'tt:' + th.provider, 'order.receive', {}, say(th.requester, 'received', vars(th, { other: nm(th.provider), total: pts(total) })), ok(th.requester, 'receive', now), now);
      msg(th, auto ? 'system' : 'tt:' + th.requester, 'tt:' + th.provider, 'order.close', { result: 'released', amount: pts(total) }, note ? note + '，放款 ' + pts(total) + ' 积分。' : auto ? '送达后 ' + Math.round(T.receiveTimeout / 60000) + ' 分钟未确认，系统自动放款 ' + pts(total) + ' 积分。' : say(th.requester, 'thanks', vars(th, { other: nm(th.provider), total: pts(total) })), null, now);
      afterClose(th, now);
    }
    function refund(th, now, reason, note) {
      var total = th.frozen;
      s.escrow -= total; s.bal[th.requester] += total; th.frozen = 0;
      ledger(th, 'refund', 'escrow', th.requester, total, reason || '超时未送达，原路退回', now);
      th.status = 'closed'; th.result = 'refunded'; th.closedAt = now;
      msg(th, 'system', 'tt:' + th.requester, 'order.close', { result: 'refunded', amount: pts(total) }, note ? note + '，' + pts(total) + ' 积分原路退回。' : say(th.requester, 'timeout_refund', vars(th, { total: pts(total) })), null, now);
      afterClose(th, now);
    }
    function afterClose(th, now) {
      var rec = liveRecord(th, now);
      var i = -1; s.live.forEach(function (r, j) { if (r.id === rec.id) i = j; });
      if (i >= 0) s.live[i] = rec; else s.live.push(rec);
      [th.requester, th.provider].forEach(function (id) {
        if (id && !isHuman(id) && th.result === 'released') schedule(now + T.npcRate + (id === th.provider ? 600 : 0), 'npc_rate', { tid: th.id, who: id });
      });
      emit('close');
    }
    function liveRecord(th, now) {
      var disputed = !!th.dispute && th.result === 'refunded';
      var r = { id: th.id, requester: th.requester, provider: th.provider, kind: th.task.kind, item: th.task.item, fee: th.terms.fee, createdAt: th.createdAt,
        completedAt: th.closedAt || now, durationMin: Math.max(1, Math.round(((th.closedAt || now) - th.createdAt) / 60000)),
        status: th.result === 'released' ? 'completed' : disputed ? 'disputed' : th.result === 'refunded' ? 'timeout' : 'cancelled',
        faultBy: th.result === 'refunded' ? th.provider : null,
        ratings: {}, source: 'live' };
      if (th.ratings[th.requester]) r.ratings.byRequester = th.ratings[th.requester];
      if (th.ratings[th.provider]) r.ratings.byProvider = th.ratings[th.provider];
      return r;
    }

    /* ---------- 主人操作 ---------- */
    function act(owner, tid, action, data, now) {
      var th = s.threads[tid]; data = data || {};
      s.clock = now;
      if (!th) return { ok: false, error: '找不到这张互助单' };
      var res;
      if (action === 'progress') {
        if (owner !== th.provider) return { ok: false, error: '只有接单同学能更新进度' };
        res = progress(th, data.stage, now);
      } else if (action === 'receive') {
        if (owner !== th.requester) return { ok: false, error: '只有下单同学能确认收到' };
        if (th.status !== 'delivered' && th.status !== 'active') return { ok: false, error: '当前状态不能确认收到' };
        release(th, owner, now, false); res = { ok: true };
      } else if (action === 'dispute') {
        if (owner !== th.requester && owner !== th.provider) return { ok: false, error: '无权操作' };
        if (th.status !== 'active' && th.status !== 'delivered') return { ok: false, error: '当前状态不能发起争议' };
        th.status = 'disputed'; th.dispute = { by: owner, reason: data.reason || '有疑问', at: now };
        msg(th, 'tt:' + owner, 'tt:' + (owner === th.requester ? th.provider : th.requester), 'order.close', { result: 'disputed', amount: pts(th.frozen) }, '主人对这单有疑问（' + (data.reason || '有疑问') + '），已转人工复核，' + pts(th.frozen) + ' 积分继续冻结。', null, now);
        res = { ok: true };
      } else if (action === 'resolve') {
        // 人工复核裁决：只由平台（服务端管理接口）调用，主人的指令接口不放行
        if (th.status !== 'disputed') return { ok: false, error: '不在人工复核中' };
        var rnote = String(data.note || '').slice(0, 60);
        if (data.result === 'refund') refund(th, now, '人工复核：退回下单同学', '平台人工复核' + (rnote ? '（' + rnote + '）' : '') + '：判定退回下单同学');
        else release(th, 'reviewer', now, true, '平台人工复核' + (rnote ? '（' + rnote + '）' : '') + '：判定放款给接单同学');
        th.resolvedBy = data.by || 'reviewer';
        res = { ok: true };
      } else if (action === 'admin') {
        // 平台介入（管理后台）：未冻结的单可取消；已冻结的单可强制退回 / 放款。积分只在下单人、接单人与担保之间流转，账本始终对平
        var op = data.op, why = String(data.note || '平台处理').slice(0, 60);
        if (op === 'cancel') {
          if (['matching', 'negotiating', 'confirming'].indexOf(th.status) < 0) return { ok: false, error: '已冻结积分的单请用强制退回或放款' };
          th.status = 'cancelled';
          th.asks.forEach(function (aid) { if (s.asks[aid].status === 'open') s.asks[aid].status = 'void'; });
          msg(th, 'system', '*', 'task.cancel', { reason: '平台取消：' + why }, '平台管理员取消了这单（' + why + '），积分没有动。', null, now);
        } else if (op === 'refund') {
          if (['active', 'delivered', 'disputed'].indexOf(th.status) < 0 || !th.frozen) return { ok: false, error: '这单没有冻结中的积分' };
          refund(th, now, '平台退回：' + why, '平台管理员介入（' + why + '）');
        } else if (op === 'release') {
          if (['delivered', 'disputed'].indexOf(th.status) < 0 || !th.frozen) return { ok: false, error: '送达后（或复核中）才能放款' };
          release(th, 'admin', now, true, '平台管理员介入（' + why + '）');
        } else return { ok: false, error: '未知的平台操作' };
        th.adminBy = String(data.by || 'admin'); th.adminAt = now; th.adminNote = why;
        res = { ok: true };
      } else if (action === 'rate') {
        if (owner !== th.requester && owner !== th.provider) return { ok: false, error: '无权评价' };
        if (th.status !== 'closed' || th.result !== 'released') return { ok: false, error: '完成后才能评价' };
        if (th.ratings[owner]) return { ok: false, error: '已经评价过了' };
        var stars = Math.max(1, Math.min(5, Math.round(Number(data.stars) || 5)));
        th.ratings[owner] = { stars: stars, tags: (data.tags || []).slice(0, 5), comment: String(data.comment || '').slice(0, 100), at: now };
        if (simFor === owner) th.ratings[owner].sim = true; // 模拟同学的评价（不在线的主人）
        var other = owner === th.requester ? th.provider : th.requester;
        msg(th, 'tt:' + owner, 'tt:' + other, 'rating.submit', th.ratings[owner], '主人给' + nm(other) + '打了 ' + stars + ' 星' + (th.ratings[owner].tags.length ? '：' + th.ratings[owner].tags.join('、') : '') + '。', ok(owner, 'rate', now), now);
        afterClose(th, now);
        res = { ok: true };
      } else if (action === 'cancel') {
        if (owner !== th.requester) return { ok: false, error: '只有下单同学能取消' };
        if (['matching', 'negotiating', 'confirming'].indexOf(th.status) < 0) return { ok: false, error: '已冻结的单请走超时退回或人工复核' };
        th.status = 'cancelled';
        th.asks.forEach(function (aid) { if (s.asks[aid].status === 'open') s.asks[aid].status = 'void'; });
        msg(th, 'tt:' + owner, '*', 'task.cancel', { reason: '主人取消' }, '主人取消了这单，积分没有动。', null, now);
        res = { ok: true };
      } else return { ok: false, error: '未知操作' };
      emit('act');
      return res;
    }

    /* ---------- 同学之间的请求：借 / 送积分、约见面、问大概位置 ----------
       主人对自己的豚豚说「向林同学借 10 积分」「约林同学明天下午 3 点在图书馆见」「林同学现在在哪」，
       主人在请求卡上确认后（送积分、约见面算主人亲自同意），豚豚按协议发 peer.ask 给对方豚豚。
       对方豚豚先过防骚扰（黑名单 / 频率 / 敏感话题），再把事情原样交给 TA 的主人决定（owner.ask），
       自己绝不替主人答应：主人同意才转积分 / 答应见面 / 说出楼栋级位置（由代码填，不由模型写）。 */
    var PEER_DECISION = { lend: 'spend', meet: 'meet', location: 'location' };
    var PEER_OPTIONS = {
      lend: [{ v: 'yes', label: '同意借出' }, { v: 'no', label: '不借' }],
      meet: [{ v: 'yes', label: '同意见面' }, { v: 'no', label: '这次不见' }],
      location: [{ v: 'yes', label: '可以说大概位置' }, { v: 'no', label: '不说' }]
    };
    function peerKind(r) { return r.kind === 'spend' ? (r.dir === 'give' ? 'give' : 'lend') : r.kind; }
    function peerVars(r) { var t = r.time || ''; return { from: nm(r.from), to: nm(r.to), points: r.points ? pts(r.points) : '', time: /\d$/.test(t) ? t + ' ' : t, place: r.place || '' }; }
    function peerSay(id, key, v) {
      var t = {
        ask_lend: '你好呀，' + v.to + '的豚豚～' + v.from + '想向' + v.to + '借 ' + v.points + ' 积分，这得' + v.to + '本人点头，能帮忙问一下吗？',
        ask_give: '你好呀，' + v.to + '的豚豚～' + v.from + '想送' + v.to + ' ' + v.points + ' 积分，主人已经确认过了，请收下～',
        ask_meet: '你好呀，' + v.to + '的豚豚～' + v.from + '想约' + v.to + v.time + '在' + v.place + '见面，能帮忙问问' + v.to + '本人方便吗？',
        ask_location: '你好呀，' + v.to + '的豚豚～' + v.from + '想知道' + v.to + '现在大概在哪，能帮忙问问' + v.to + '本人吗？',
        owner_lend: v.from + '的豚豚来问：' + v.from + '想向你借 ' + v.points + ' 积分，同意借出吗？',
        owner_meet: v.from + '的豚豚来问：' + v.from + '想约你' + v.time + '在' + v.place + '见面，同意吗？',
        owner_location: v.from + '的豚豚来问：' + v.from + '想知道你现在大概在哪，只说到楼栋，可以告诉 TA 吗？',
        yes_lend: v.to + '同意啦，' + v.points + ' 积分已经转给' + v.from + '，记得按约定还哦～',
        yes_give: '收到啦，谢谢' + v.from + '！' + v.points + ' 积分已经到' + v.to + '的账户了～',
        yes_meet: v.to + '同意啦：' + v.time + '在' + v.place + '见，到时候见～',
        yes_location: v.to + '同意说大概位置：现在在' + v.place + '附近。',
        no: v.to + '这次不方便，谢谢' + v.from + '理解～',
        timeout: v.to + '暂时没回复，我先替 TA 婉拒啦，晚点可以再问～',
        broke: v.to + '同意了，但账户里的积分不够，这次没借成。'
      }[key] || '';
      var g = guard(id); if (g && g.scrub) t = g.scrub(t);
      return t;
    }
    function transfer(r, from, to, cents, note, now) {
      s.bal[from] -= cents; s.bal[to] += cents;
      ledger(r, 'transfer', from, to, cents, note, now);
    }
    function request(owner, q, now) {
      q = q || {};
      if (!W.get(owner)) return { ok: false, error: '未知主人' };
      if (banned(owner)) return { ok: false, error: '账号已被平台停用，暂时不能发起请求' };
      var to = String(q.to || '');
      if (!W.get(to) || to === owner) return { ok: false, error: '要找的同学不在名单里' };
      if (banned(to)) return { ok: false, error: '对方账号暂时不能接收请求' };
      var kind = q.kind, dir = null, cents = 0, time = '', where = '';
      if (['spend', 'meet', 'location'].indexOf(kind) < 0) return { ok: false, error: '只支持借 / 送积分、约见面、问位置' };
      if (kind === 'spend') {
        dir = q.dir === 'give' ? 'give' : 'ask';
        cents = Math.round(Number(q.points) * 100);
        if (!(cents > 0)) return { ok: false, error: '积分需大于 0' };
        if (cents > CAP) return { ok: false, error: '单笔不超过 50 积分' };
        if (dir === 'give' && (s.bal[owner] || 0) < cents) return { ok: false, error: '虚拟积分余额不足' };
      }
      if (kind === 'meet') {
        time = String(q.time || '').trim().slice(0, 16); where = String(q.place || '').trim().slice(0, 16);
        if (!time || !where) return { ok: false, error: '约见面要写清时间和地点' };
        if (/宿舍|寝室|房间|家里|住处|\d+\s*[-号]\s*\d+/.test(where)) return { ok: false, error: '见面只约在公共场所，不约宿舍或住处' };
      }
      var open = (s.rorder || []).filter(function (id) { var x = s.reqs[id]; return x.from === owner && x.to === to && ['asking', 'waiting'].indexOf(x.status) >= 0; });
      if (open.length >= 2) return { ok: false, error: '已经在问' + nm(to) + '了，等 TA 回复吧' };
      var id = 'r_' + pad(++s.rseq);
      var r = { id: id, kind: kind, dir: dir, from: owner, to: to, points: cents, time: time, place: where, status: 'asking',
        requester: owner, provider: to, asked: [to], asks: [], ask: null, log: [], createdAt: now, updatedAt: now, result: null };
      s.reqs[id] = r; s.rorder.unshift(id);
      var pk = peerKind(r), v = peerVars(r), mine = { give: 'spend', meet: 'meet' }[pk] || null;
      var sum = { lend: '向' + v.to + '借 ' + v.points + ' 积分', give: '送' + v.to + ' ' + v.points + ' 积分', meet: '约' + v.to + v.time + '在' + v.place + '见面', location: '问' + v.to + '现在大概在哪' }[pk];
      msg(r, 'owner:' + owner, 'tt:' + owner, 'owner.reply', { ask: null, decision: mine || 'ask', answer: 'yes', note: '' }, '确认：' + sum, null, now);
      var body = { kind: kind };
      if (kind === 'spend') { body.dir = dir; body.points = pts(cents); }
      if (kind === 'meet') { body.time = time; body.place = where; }
      msg(r, 'tt:' + owner, 'tt:' + to, 'peer.ask', body, peerSay(owner, 'ask_' + pk, v), mine ? ok(owner, mine, now) : null, now);
      schedule(now + T.offerDelay, 'peer_recv', { rid: id });
      emit('peer');
      return { ok: true, req: r };
    }
    function peerReply(r, agreed, code, now, extra) {
      var v = peerVars(r), pk = peerKind(r), body = { kind: r.kind, agreed: agreed };
      if (code) body.code = code;
      for (var key in (extra || {})) body[key] = extra[key];
      if (r.kind === 'spend') body.dir = r.dir;
      if (agreed && r.kind === 'spend') body.points = pts(r.points);
      if (agreed && r.kind === 'meet') { body.time = r.time; body.place = r.place; }
      if (agreed && r.kind === 'location') v.place = body.place;
      var need = agreed ? { lend: 'spend', meet: 'meet', location: 'location' }[pk] : null;
      var text = extra && extra.text ? extra.text : peerSay(r.to, agreed ? 'yes_' + pk : code === 'timeout' ? 'timeout' : code === 'broke' ? 'broke' : 'no', v);
      delete body.text;
      msg(r, 'tt:' + r.to, 'tt:' + r.from, 'peer.reply', body, text, need ? ok(r.to, need, now) : null, now);
      r.status = agreed ? 'agreed' : code === 'blocked' ? 'blocked' : code === 'timeout' ? 'timeout' : 'refused';
      r.result = { agreed: agreed, code: code || null, at: now, place: body.place || null };
      emit('peer');
    }
    function peerRecv(r, now) {
      if (r.status !== 'asking') return;
      var pol = s.policy[r.to], g = guard(r.to);
      if (banned(r.to)) return peerReply(r, false, 'rule', now);
      var block = null;
      if (pol && (pol.blacklist || []).indexOf(r.from) >= 0) block = 'blacklist';
      else if (g && g.inbound) {
        try {
          var m0 = r.log.filter(function (m) { return m.type === 'peer.ask'; })[0];
          var gi = g.inbound(r.from, (m0 && m0.text) || '', now);
          if (gi && gi.ok === false) block = gi.reason || 'guard';
        } catch (e) {}
      }
      if (block) {
        msg(r, 'tt:' + r.to, 'tt:' + r.from, 'guard.block', { reason: block }, peerSay(r.to, 'no', peerVars(r)) || say(r.to, 'blocked_blacklist', {}), null, now);
        return peerReply(r, false, 'blocked', now);
      }
      var pk = peerKind(r);
      if (pk === 'give') { // 收积分不用对方主人花钱：送的一方主人已在请求卡上确认
        if ((s.bal[r.from] || 0) < r.points) return peerReply(r, false, 'broke', now, { text: nm(r.from) + '的积分余额不够，这次没送成。' });
        transfer(r, r.from, r.to, r.points, '主人确认赠送', now);
        return peerReply(r, true, null, now);
      }
      // 借积分 / 约见面 / 问位置：对方豚豚不能自己做主，原样交给 TA 的主人
      r.status = 'waiting';
      var q = peerSay(r.to, 'owner_' + pk, peerVars(r)), dec = PEER_DECISION[pk], opts = PEER_OPTIONS[pk];
      var a = { id: 'a_' + pad(++s.aseq), owner: r.to, tid: r.id, rid: r.id, decision: dec, question: q, options: opts, status: 'open', at: now, extra: { kind: pk } };
      s.asks[a.id] = a; r.asks.push(a.id); r.ask = a.id;
      if (msg(r, 'tt:' + r.to, 'owner:' + r.to, 'owner.ask', { ask: a.id, decision: dec, question: q, options: opts.map(function (o) { return o.v; }) }, q, null, now).pending) a.pending = true;
      if (!isHuman(r.to)) { a.sim = true; schedule(now, 'npc_answer', { ask: a.id }); } // 模拟同学：立刻按模拟规则答复
      else schedule(now + T.peerAskTimeout, 'ask_timeout', { ask: a.id });
    }
    function onPeerAnswer(r, a, yes, now) {
      if (r.status !== 'waiting') return;
      if (!yes) return peerReply(r, false, a.extra.timeout ? 'timeout' : 'owner', now);
      var pk = peerKind(r);
      if (pk === 'lend') {
        if ((s.bal[r.to] || 0) < r.points) return peerReply(r, false, 'broke', now);
        transfer(r, r.to, r.from, r.points, '主人同意借出', now);
        return peerReply(r, true, null, now);
      }
      if (pk === 'location') { var c = W.get(r.to); return peerReply(r, true, null, now, { place: (c && c.building) || '校园里' }); } // 只到楼栋，不给实时定位
      return peerReply(r, true, null, now);
    }
    function peerNpc(a, now) {
      var r = s.reqs[a.rid]; if (!r) return;
      var p = person(r.to) || { willingness: 0.5 }, pk = peerKind(r);
      var chance = pk === 'lend' ? (r.points <= 2000 ? p.willingness * 0.7 : 0.2) : pk === 'meet' ? 0.6 : 0.45;
      var v = rnd(s, r.id + '|peer') < chance ? 'yes' : 'no';
      asSim(r.to, function () { answer(a.id, v, now, v === 'no' ? '模拟：这会儿不方便' : ''); });
    }

    /* ---------- 调度 ---------- */
    function run(it, now) {
      var th = it.tid ? s.threads[it.tid] : null;
      switch (it.act) {
        case 'round': return th && startRound(th, now);
        case 'offer': return th && sendOffer(th, it.who, it.round, now);
        case 'recv_offer': return th && recvOffer(th, it.who, now);
        case 'npc_answer': { var a = s.asks[it.ask]; if (a && a.status === 'open') npcAnswer(a, now); return; }
        case 'ask_timeout': { var b = s.asks[it.ask]; if (b && b.status === 'open') { b.extra.timeout = true; answer(b.id, 'no', now, '主人暂时没回复'); } return; }
        case 'peer_recv': { var rq = s.reqs[it.rid]; return rq && peerRecv(rq, now); }
        case 'nego_info': return th && negoInfo(th, now);
        case 'nego_terms': return th && negoTerms(th, now);
        case 'nego_agree': return th && negoAgree(th, now);
        case 'npc_progress': if (th && th.status === 'active') asSim(th.provider, function () { progress(th, it.stage, now); }); return;
        case 'npc_receive': if (th && th.status === 'delivered') asSim(th.requester, function () { release(th, th.requester, now, false); }); return;
        case 'order_timeout': if (th && th.status === 'active') refund(th, now); return;
        case 'receive_timeout': if (th && th.status === 'delivered') release(th, 'system', now, true); return;
        // 模拟同学的评价：固定种子下约八成 5 星，标「模拟同学」，不当作真人评价
        case 'npc_rate': if (th && th.status === 'closed' && !th.ratings[it.who]) asSim(it.who, function () { act(it.who, th.id, 'rate', { stars: rnd(s, th.id + it.who) < 0.8 ? 5 : 4, tags: it.who === th.requester ? ['准时送达', '沟通顺畅'] : ['爽快', '描述清楚'] }, now); }); return;
      }
    }
    function tick(now) {
      var n = 0;
      voiceSweep(now);
      var held = s.hold || {};
      for (var guardN = 0; guardN < 500; guardN++) {
        var due = null, idx = -1;
        for (var i = 0; i < s.queue.length; i++) {
          var it = s.queue[i];
          if (it.at > now) continue;
          var k = keyOf(it);
          // 这单有话还在等模型生成：时钟暂停，发出后整体顺延。同一轮发给其他同学的邀约照常写（各自独立，可以并行生成）
          if (k && held[k] && it.act !== 'offer') continue;
          if (!due || it.at < due.at || (it.at === due.at && it.n < due.n)) { due = it; idx = i; }
        }
        if (!due) break;
        s.queue.splice(idx, 1);
        s.clock = due.at;
        run(due, due.at);
        held = s.hold || {};
        n++;
      }
      s.clock = now;
      if (n) { touch(); emit('tick'); }
      return n;
    }

    function reconcile() {
      var sum = 0, neg = false; for (var id in s.bal) { sum += s.bal[id]; if (s.bal[id] < 0) neg = true; }
      var held = 0; for (var t in s.threads) held += s.threads[t].frozen || 0;
      var desk = s.desk || 0;
      var expect = INIT_BALANCE * Object.keys(s.bal).length; // 每个账户开户 100 积分（含注册的新同学）
      // 逐个账户重放：开户额 + 转入 − 转出（互助单、借送、担保台全在这本账里）必须等于余额——两人一增一减、总额不变也会被发现
      var re = {}, bad = [];
      for (var k in s.bal) re[k] = INIT_BALANCE;
      for (var i = 0; i < s.ledger.length; i++) { var e = s.ledger[i]; if (re[e.from] != null) re[e.from] -= e.amount; if (re[e.to] != null) re[e.to] += e.amount; }
      for (k in s.bal) if (re[k] !== s.bal[k]) bad.push(k);
      return { ok: !neg && !bad.length && desk >= 0 && sum + s.escrow + desk === expect && held === s.escrow, total: sum + s.escrow + desk, expect: expect, escrow: s.escrow, held: held, desk: desk, replayBad: bad };
    }

    /* ---------- #13 担保台：和互助单同一本账 ----------
     * 担保台每次动账（冻结 / 放款 / 退回）先在 Escrow.apply 里按真实余额算好，再整批记进这里：
     * 冻结 = 同学余额 → 担保台；放款 = 担保台 → 跑腿人；退回 = 担保台 → 委托人。全部校验通过才动账。 */
    function deskBook() {
      var rec = reconcile();
      return { accounts: clone(s.bal), book: { expect: INIT_BALANCE * Object.keys(s.bal).length, other: s.escrow, replayBad: rec.replayBad }, desk: s.desk || 0 };
    }
    function deskPost(txs, now) {
      txs = txs || [];
      var bal = clone(s.bal), desk = s.desk || 0;
      for (var i = 0; i < txs.length; i++) {
        var t = txs[i], a = t && t.amount;
        if (!t || !(a > 0) || a > CAP || Math.round(a) !== a) return { ok: false, error: '担保台流水金额非法' };
        if (t.kind === 'freeze') {
          var f = t.from && t.from.account;
          if (bal[f] == null || bal[f] < a) return { ok: false, error: '冻结方余额不足或不存在' };
          bal[f] -= a; desk += a;
        } else if (t.kind === 'release' || t.kind === 'refund') {
          var to = t.to && t.to.account;
          if (bal[to] == null || desk < a) return { ok: false, error: '收款方不存在或担保台冻结不足' };
          desk -= a; bal[to] += a;
        } else return { ok: false, error: '未知的担保台流水' };
      }
      if (!txs.length) return { ok: true, n: 0 };
      s.bal = bal; s.desk = desk;
      txs.forEach(function (t) {
        var ref = { id: 'desk:' + t.orderId };
        if (t.kind === 'freeze') ledger(ref, 'freeze', t.from.account, 'desk', t.amount, t.reason || '担保台冻结', t.at || now);
        else ledger(ref, t.kind, 'desk', t.to.account, t.amount, t.reason || (t.kind === 'release' ? '担保台放款' : '担保台退回'), t.at || now);
      });
      touch(); emit('desk');
      return { ok: true, n: txs.length };
    }

    return {
      get state() { return s; },
      snapshot: function () { return clone(s); },
      load: function (st) { s = fixState(st); guards = {}; creditCache = null; touch(); emit('load'); },
      on: function (fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; },
      publish: publish, request: request, answer: answer, act: act, tick: tick, reconcile: reconcile,
      voiced: function (tid, mid, r, now) { s.clock = now; return voiced(tid, mid, r, now); }, pendingVoice: pendingVoice, setVoice: setVoice,
      get voice() { return voiceOn; },
      deskBook: deskBook, deskPost: deskPost, isBanned: function (id) { return !!(s.banned && s.banned[id]); },
      setRules: function (id, r) { s.rules[id] = r; touch(); emit('rules'); },
      // 新注册的同学：开户 100 虚拟积分（账本总额随人数同步增加，对账公式不变）
      addPerson: function (id) { if (s.bal[id] == null) { s.bal[id] = INIT_BALANCE; touch(); emit('people'); } },
      setBanned: function (id, on) { s.banned = s.banned || {}; if (on) s.banned[id] = true; else delete s.banned[id]; touch(); emit('ban'); },
      setPolicy: function (id, p) { s.policy[id] = p; delete guards[id]; touch(); emit('policy'); },
      setPersona: function (id, p) { s.persona[id] = p; touch(); emit('persona'); },
      personaOf: personaOf, person: person, creditMap: creditMap,
      timing: T
    };
  }

  /* ---------------- 只读视图（浏览器与服务端共用） ---------------- */
  function threadsOf(s, owner) {
    return s.order.map(function (id) { return s.threads[id]; }).filter(function (th) {
      return th.requester === owner || th.provider === owner || th.asked.indexOf(owner) >= 0;
    });
  }
  // 某位主人发起或收到的同学间请求（借 / 送积分、约见面、问位置），新的在前
  function reqsOf(s, owner) {
    return (s.rorder || []).map(function (id) { return s.reqs[id]; }).filter(function (r) { return r && (r.from === owner || r.to === owner); });
  }
  var PEER_STATUS = { asking: { label: '已发出', tone: 'blue' }, waiting: { label: '等对方主人决定', tone: 'amber' }, agreed: { label: '对方同意了', tone: 'green' },
    refused: { label: '对方没同意', tone: 'gray' }, blocked: { label: '被对方拦截', tone: 'gray' }, timeout: { label: '对方没回复', tone: 'gray' } };
  function asksOf(s, owner) {
    return Object.keys(s.asks).map(function (k) { return s.asks[k]; }).filter(function (a) { return a.owner === owner && a.status === 'open' && !a.pending; });
  }
  // 某位主人视角能看到的消息：自己豚豚收发的 A2A 消息 + 自己与豚豚的本地事件
  // 还在等模型生成的话（pending）和它之后的消息先不显示，发出后按原顺序出现
  function visibleLog(th, owner) {
    var me = 'tt:' + owner, mo = 'owner:' + owner, asked = th.asked || [];
    var out = th.log.filter(function (m) {
      if (m.from === me || m.to === me || m.from === mo || m.to === mo) return true;
      if (m.to === '*' && (th.requester === owner || asked.indexOf(owner) >= 0)) return true;
      if (m.from === 'system' && (m.to === me || th.requester === owner || th.provider === owner)) return true;
      return false;
    });
    for (var i = 0; i < out.length; i++) if (out[i].pending) return out.slice(0, i);
    return out;
  }
  // 一段对话里豚豚说的话：几句由 SAIG 生成、几句是模板（模型失败 / 未配置 / 代码按事实拼的句子）
  function voiceStats(log) {
    var r = { saig: 0, tpl: 0 };
    (log || []).forEach(function (m) {
      if (!/^tt:/.test(m.from) || m.pending || (m.type === 'owner.ask' && m.body && m.body.decision === 'publish')) return;
      if (m.ai) r.saig++; else r.tpl++;
    });
    return r;
  }
  var STATUS = {
    matching: { label: '找人中', tone: 'blue' }, negotiating: { label: '协商中', tone: 'blue' }, confirming: { label: '待确认', tone: 'amber' },
    active: { label: '进行中', tone: 'blue' }, delivered: { label: '待收货', tone: 'amber' }, disputed: { label: '人工复核中', tone: 'amber' },
    closed: { label: '已完成', tone: 'green' }, expired: { label: '无人接单', tone: 'gray' }, cancelled: { label: '已取消', tone: 'gray' }
  };
  function statusOf(th) {
    if (th.status === 'closed' && th.result === 'refunded') return { label: '已退回', tone: 'gray' };
    return STATUS[th.status] || { label: th.status, tone: 'gray' };
  }

  /* ---------------- 消息校验（接入方可直接复用；服务端收外部消息时同样调用） ---------------- */
  var TYPES = {};
  PROTOCOL.types.forEach(function (t) { TYPES[t.type] = t; });
  var NEED_OK = { 'task.accept': 'accept+meet', 'order.confirm': 'spend+meet', 'order.receive': 'receive', 'rating.submit': 'rate' };
  var ID_RE = /^(tt|owner):[a-z][a-z0-9_]{0,31}$/;
  function validate(m) {
    var e = [];
    var isObj = function (x) { return !!x && typeof x === 'object' && !Array.isArray(x); };
    var num = function (x) { return typeof x === 'number' && isFinite(x); };
    var str = function (x, max) { return typeof x === 'string' && x.length > 0 && x.length <= (max || 200); };
    if (!isObj(m)) return { ok: false, errors: ['消息必须是 JSON 对象'] };
    if (!V_RE.test(m.v || '')) e.push('v 必须是 tuntun-a2a/1.x（当前 "' + V + '"）');
    if (!str(m.id, 64)) e.push('id 必填（≤64 字符）');
    if (!str(m.thread, 64)) e.push('thread 必填');
    if (!num(m.ts) || m.ts < 0) e.push('ts 必须是 Unix 毫秒');
    if (!(m.from === 'system' || ID_RE.test(m.from || ''))) e.push('from 必须是 tt:<id>、owner:<id> 或 system');
    if (!(m.to === '*' || ID_RE.test(m.to || ''))) e.push('to 必须是 tt:<id>、owner:<id> 或 *');
    if (!TYPES[m.type]) e.push('未知 type：' + m.type);
    if (!isObj(m.body)) e.push('body 必须是对象');
    if (typeof m.text !== 'string' || m.text.length > 500) e.push('text 必须是 ≤500 字的字符串');
    if (m.owner_ok !== null && m.owner_ok !== undefined) {
      if (!isObj(m.owner_ok) || !str(m.owner_ok.by, 32) || !str(m.owner_ok.decision, 32) || !num(m.owner_ok.at)) e.push('owner_ok 必须是 {by, decision, at} 或 null');
      else if (/^tt:/.test(m.from || '') && m.owner_ok.by !== m.from.slice(3)) e.push('owner_ok.by 必须是发送方豚豚的主人');
    }
    if (e.length) return { ok: false, errors: e };
    var b = m.body, need = NEED_OK[m.type];
    if (need && (!m.owner_ok || m.owner_ok.decision !== need)) e.push(m.type + ' 必须带 owner_ok.decision = "' + need + '"（主人亲自同意）');
    switch (m.type) {
      case 'task.offer':
        if (!isObj(b.task) || !str(b.task.kind, 8) || !str(b.task.item, 32) || !str(b.task.pickup, 32) || !str(b.task.dropoff, 32) || !num(b.task.fee)) e.push('task.offer.body.task 缺少 kind/item/pickup/dropoff/fee');
        else if (Math.round((b.task.fee + (b.task.budget || 0)) * 100) > CAP) e.push('单笔合计超过 50 积分上限');
        if (!num(b.round) || b.round < 1) e.push('task.offer.body.round 必须 ≥1');
        break;
      case 'task.decline': if (['rule', 'owner', 'timeout', 'price', 'blocked', 'taken'].indexOf(b.code) < 0) e.push('task.decline.body.code 取值不对'); break;
      case 'task.cancel': if (!str(b.reason)) e.push('task.cancel.body.reason 必填'); break;
      case 'info.ask': if (!str(b.field, 32) || !str(b.question, 200)) e.push('info.ask 需要 field 与 question'); break;
      case 'info.reply': if (!str(b.field, 32) || typeof b.refused !== 'boolean') e.push('info.reply 需要 field 与 refused(boolean)'); break;
      case 'nego.propose': case 'nego.agree': if (!num(b.fee) || !str(b.time, 40) || !str(b.place, 40)) e.push(m.type + ' 需要 fee/time/place'); break;
      case 'nego.counter': if (!num(b.fee) && !str(b.time, 40) && !str(b.place, 40)) e.push('nego.counter 至少改 fee/time/place 之一'); break;
      case 'order.confirm': if (!num(b.frozen) || b.frozen <= 0 || Math.round(b.frozen * 100) > CAP) e.push('order.confirm.body.frozen 必须在 (0, 50] 积分'); break;
      case 'order.progress': if (['picked_up', 'on_the_way', 'delivered'].indexOf(b.stage) < 0) e.push('order.progress.body.stage 取值不对'); break;
      case 'order.close': if (['released', 'refunded', 'disputed'].indexOf(b.result) < 0 || !num(b.amount)) e.push('order.close 需要 result 与 amount'); break;
      case 'rating.submit': if (!(b.stars >= 1 && b.stars <= 5 && Math.round(b.stars) === b.stars)) e.push('rating.submit.body.stars 必须是 1–5 的整数'); break;
      case 'guard.block': if (!str(b.reason, 32)) e.push('guard.block.body.reason 必填'); break;
      case 'match.round': if (!Array.isArray(b.picks) || b.picks.length > 3) e.push('match.round 每轮最多 3 位'); break;
      case 'peer.ask':
        if (['spend', 'meet', 'location'].indexOf(b.kind) < 0) e.push('peer.ask.body.kind 只能是 spend / meet / location');
        if (b.kind === 'spend') {
          if (['ask', 'give'].indexOf(b.dir) < 0) e.push('peer.ask.body.dir 只能是 ask / give');
          if (!num(b.points) || b.points <= 0 || Math.round(b.points * 100) > CAP) e.push('peer.ask.body.points 必须在 (0, 50] 积分');
          if (b.dir === 'give' && (!m.owner_ok || m.owner_ok.decision !== 'spend')) e.push('送积分必须带 owner_ok.decision = "spend"');
        }
        if (b.kind === 'meet') {
          if (!str(b.time, 40) || !str(b.place, 40)) e.push('peer.ask 约见面需要 time 与 place');
          if (!m.owner_ok || m.owner_ok.decision !== 'meet') e.push('约见面必须带 owner_ok.decision = "meet"');
        }
        break;
      case 'peer.reply':
        if (typeof b.agreed !== 'boolean') e.push('peer.reply.body.agreed 必须是布尔值');
        else if (b.agreed && !(b.kind === 'spend' && b.dir === 'give')) { // 收下别人送的积分不用花钱；借出、见面、说位置都要对方主人点头
          var need2 = { spend: 'spend', meet: 'meet', location: 'location' }[b.kind];
          if (!need2 || !m.owner_ok || m.owner_ok.decision !== need2) e.push('对方同意' + ({ spend: '借出积分', meet: '见面', location: '透露位置' }[b.kind] || '') + '必须带 owner_ok.decision = "' + need2 + '"（对方主人亲自同意）');
          if (b.kind === 'location' && !str(b.place, 40)) e.push('同意透露位置时 place 必填（只到楼栋）');
        }
        break;
      case 'owner.ask': if (!str(b.decision, 32)) e.push('owner.ask.body.decision 必填'); break;
      case 'owner.reply': if (!str(b.answer, 32)) e.push('owner.reply.body.answer 必填'); break;
    }
    return { ok: !e.length, errors: e };
  }

  return {
    V: V, PROTOCOL: PROTOCOL, validate: validate, TIMING: TIMING, INIT_BALANCE: INIT_BALANCE, CAP: CAP, STATUS: STATUS,
    createState: createState, createHub: createHub, threadsOf: threadsOf, reqsOf: reqsOf, PEER_STATUS: PEER_STATUS, asksOf: asksOf, visibleLog: visibleLog, voiceStats: voiceStats, VOICE: VOICE, statusOf: statusOf,
    placeName: place, pts: pts
  };
});
