/* 豚豚互助 · 互评与信用规则（#14）—— 纯计算核心，浏览器与 Node 共用，无依赖、不联网
   红线：信用分只在互助场景内部使用（匹配排序参考、接单前查看），不对外提供、不导出、不做互助以外的任何评价。

   ── 订单记录格式（模拟数据与主线写入 ctx.save('credit/live') 的实时订单完全相同）──
   {
     id:          'S0001' | 't_0001',            // 模拟单 S 开头；实时单用 A2A thread id
     requester:   'xiaohe',                       // 需求方（下单的人）
     provider:    'lin' | null,                   // 帮忙方（接单的人；接单前取消可为 null）
     kind:        '带饭' | '快递' | '代取' | '辅导',
     item:        '二食堂牛肉面',                 // 可选，展示用
     fee:         3,                              // 跑腿费（积分，虚拟）
     createdAt:   1765000000000,                  // 下单时刻（毫秒时间戳）
     completedAt: 1765001800000 | null,           // 完成时刻（未完成为 null）
     durationMin: 30 | null,                      // 下单→完成用时（分钟）
     status:      'completed' | 'timeout' | 'cancelled' | 'disputed',
     faultBy:     'lin' | null,                   // 可选：超时/争议的责任方（超时缺省=帮忙方；争议缺省=未判定）
     ratings: {
       byRequester: { stars: 1..5, tags: ['准时送达'], comment: '谢谢', at: 时间戳 } | null,  // 需求方 → 帮忙方
       byProvider:  { stars, tags, comment, at } | null                                    // 帮忙方 → 需求方
     },
     source:      'sim' | 'live'
   }

   ── 对外接口 ──
   RULES                                       公开规则（文本 + 数值参数，文本由参数生成，二者永远一致）
   dataset(seed?)          → { seed, asOf, orders[240], injected{mutual,ring,burst} }   确定性
   detect(orders)          → [{ id, pattern:'mutual'|'ring'|'burst', label, users[], core[], orderIds[], evidence, stats }]
   compute(userId, orders, opts?) → { userId, score, level, tone, completionRate, avgRating, counts, inputs, breakdown[], total, excluded[], findings[] }
                                    opts: { findings, ignoreFraud, asOf }
   computeAll(orders, opts?) → { id: result }   （24 位同学）
   scoreMap(orders)        → { id: score }      （给 TTMatch.rank 的 opts.credit）
   addRating(order, by, stars, tags, comment, at?) → 新订单对象（不改原对象）
   explain(result)         → 中文一句话；steps(result) → 手算步骤 []
   merge(simOrders, liveOrders) → 合并去重并按时间排序；normalize(order)
*/
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./world.js'));
  else root.TTCredit = factory(root.TTWorld);
})(typeof self !== 'undefined' ? self : this, function (W) {
  'use strict';

  var MIN = 60 * 1000, HOUR = 60 * MIN, DAY = 24 * HOUR;
  var TZ = 8 * HOUR; // 展示统一按 UTC+8
  var AS_OF = Date.UTC(2026, 11, 18, 10, 0, 0); // 演示基准日 2026-12-18 18:00（UTC+8）
  var DEFAULT_SEED = 14;
  var STATUSES = ['completed', 'timeout', 'cancelled', 'disputed'];
  var STATUS_TEXT = { completed: '已完成', timeout: '超时', cancelled: '已取消', disputed: '争议' };

  /* ============ 公开规则（参数是唯一来源，文本由参数生成） ============ */
  var P = {
    asOf: AS_OF,
    windowDays: 60,
    base: 20,
    wCompletion: 40,
    wRating: 40,
    priorN: 5,
    priorCompletion: 0.8,
    priorRating: 3.5,
    timeoutPenalty: 3,
    disputePenalty: 5,
    fraudPenalty: 8,
    newbieMin: 5,
    levels: [{ min: 85, name: '靠谱', tone: 'green' }, { min: 70, name: '良好', tone: 'soft' }, { min: 0, name: '需改进', tone: 'amber' }],
    newbie: { name: '新手', tone: 'violet' },
    fraud: {
      mutual: { minOrders: 6, minEachWay: 2, minFiveShare: 0.7 },
      ring: { minLen: 3, maxLen: 5, minEdge: 3 },
      burst: { windowMin: 30, minRatings: 5, maxMedianMin: 5 }
    }
  };

  function pct(x) { return Math.round(x * 100) + '%'; }
  function ymd(ts) { var d = new Date(ts + TZ); return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function md(ts) { var d = new Date(ts + TZ); return pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()); }

  var FRAUD_RULES = [
    { pattern: 'mutual', label: '两人互刷好评', icon: 'swap',
      rule: '同一对同学之间「双方互给 5★」的订单 ≥' + P.fraud.mutual.minOrders + ' 单、两人各当过 ≥' + P.fraud.mutual.minEachWay + ' 次需求方，且占两人全部订单的 ≥' + pct(P.fraud.mutual.minFiveShare) + '。' },
    { pattern: 'ring', label: '多人刷分环', icon: 'route',
      rule: P.fraud.ring.minLen + '–' + P.fraud.ring.maxLen + ' 人按 A→B→C→…→A 单向循环下单，环上每一段（需求方→帮忙方）都有 ≥' + P.fraud.ring.minEdge + ' 单 5★ 好评。' },
    { pattern: 'burst', label: '短时集中好评', icon: 'zap',
      rule: '同一人 ' + P.fraud.burst.windowMin + ' 分钟内收到 ≥' + P.fraud.burst.minRatings + ' 条 5★，且这些订单用时中位数 <' + P.fraud.burst.maxMedianMin + ' 分钟（远快于正常跑腿）。' }
  ];

  var FORMULA = '信用分 = ' + P.base + ' + ' + P.wCompletion + ' × 平滑完成率 + ' + P.wRating + ' × (平滑均星 − 1) ÷ 4 − ' +
    P.timeoutPenalty + ' × 超时单 − ' + P.disputePenalty + ' × 争议单 − ' + P.fraudPenalty + ' × 刷分起数';

  var RULES = {
    version: '1.0',
    title: '豚豚互助 · 公开信用规则',
    scope: '信用分只在豚豚互助的互助场景内使用（匹配排序参考、接单前查看），不对外提供：不开放查询、不导出、不用于评优或任何互助以外的评价。',
    formula: FORMULA,
    rounding: '每一项四舍五入到 1 位小数，各项相加后四舍五入取整，并限定在 0–100。',
    smoothing: {
      completion: '平滑完成率 = (已完成 + ' + P.priorN + ' × ' + P.priorCompletion + ') ÷ (计入单数 + ' + P.priorN + ')',
      rating: '平滑均星 = (收到星数合计 + ' + P.priorN + ' × ' + P.priorRating + ') ÷ (收到评价条数 + ' + P.priorN + ')',
      why: '相当于每人先自带 ' + P.priorN + ' 单「完成率 ' + pct(P.priorCompletion) + '、' + P.priorRating + ' 星」的保守样本：新人不会因 1 单 5★ 直接满分，也不会因 1 次差评跌到谷底；单数越多，越接近真实表现。'
    },
    params: P,
    fraudRules: FRAUD_RULES,
    statusText: STATUS_TEXT,
    sections: [
      { id: 'scope', title: '适用范围（红线）', items: [
        '信用分只在豚豚互助的互助场景内使用：匹配排序时作为一项参考、接单前查看对方是否靠谱。',
        '不对外提供：不开放查询接口、不导出、不用于评优、借贷或任何互助以外的评价。',
        '全部数据为 24 位虚构同学的模拟订单，加上本机演示中真实完成的互助单；积分为虚拟积分。'
      ] },
      { id: 'what', title: '统计哪些订单', items: [
        '演示基准日（' + ymd(AS_OF) + '）前 ' + P.windowDays + ' 天的模拟订单 + 本机完成的互助单；你作为需求方或帮忙方参与的都算。',
        '已完成：计入完成率，双方可以互评。',
        '超时：由帮忙方负责（另有判定以责任方为准），计入其完成率分母，并每单扣 ' + P.timeoutPenalty + ' 分。',
        '争议：经复核判定的责任方计入完成率分母，并每单扣 ' + P.disputePenalty + ' 分；尚未判定责任时不计入任何一方。',
        '已取消（接单前取消或双方协商取消）：不计入任何一方。'
      ] },
      { id: 'rate', title: '互评', items: [
        '订单完成后，需求方与帮忙方各自给对方打 1–5 星，可选标签和 100 字以内评语；每方每单只能评一次。',
        '你收到的星级计入你的均星；未评价不计分，不默认好评。',
        '完成率 = 已完成 ÷ (已完成 + 你负责的超时单 + 你负责的争议单)。'
      ] },
      { id: 'formula', title: '计算公式', items: [
        FORMULA + '。',
        '平滑完成率 = (已完成 + ' + P.priorN + ' × ' + P.priorCompletion + ') ÷ (计入单数 + ' + P.priorN + ')；平滑均星 = (收到星数合计 + ' + P.priorN + ' × ' + P.priorRating + ') ÷ (收到评价条数 + ' + P.priorN + ')。',
        '每一项四舍五入到 1 位小数，各项相加后四舍五入取整，并限定在 0–100。'
      ] },
      { id: 'level', title: '等级', items: [
        '计入单数少于 ' + P.newbieMin + ' 单：新手（分数仅供参考）。',
        '≥' + P.levels[0].min + ' 分：靠谱；' + P.levels[1].min + '–' + (P.levels[0].min - 1) + ' 分：良好；<' + P.levels[1].min + ' 分：需改进。'
      ] },
      { id: 'fraud', title: '刷分识别（3 种）', items: FRAUD_RULES.map(function (f) { return f.label + '：' + f.rule; }).concat([
        '处理：命中订单的评价全部不计分、订单不计入完成率；获益账号每起扣 ' + P.fraudPenalty + ' 分，并标记「待复核」。可申请人工复核，复核通过即恢复。'
      ]) },
      { id: 'open', title: '公开与核对', items: [
        '规则对所有人公开，任何人都能用「我的信用」里的明细逐项手算核对。',
        '规则调整会公示新版本号，旧分数按新规则重新计算。'
      ] }
    ]
  };

  /* ============ 工具 ============ */
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function r1(x) { return Math.round(x * 10) / 10; }
  function nm(id) { var c = W && W.get(id); return c ? c.name : String(id); }
  function median(arr) {
    if (!arr.length) return null;
    var s = arr.slice().sort(function (a, b) { return a - b; }), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function fmt(ts, withYear) {
    if (ts == null) return '';
    var d = new Date(ts + TZ);
    return (withYear ? d.getUTCFullYear() + '-' : '') + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) + ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes());
  }
  function hm(ts) { var d = new Date(ts + TZ); return pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()); }

  /* ============ 模拟数据 ============ */
  var KIND_W = [['带饭', 0.38], ['快递', 0.34], ['代取', 0.18], ['辅导', 0.10]];
  var FEE = { '带饭': [2, 6], '快递': [2, 5], '代取': [2, 4], '辅导': [6, 10] };
  var DUR = { '带饭': [18, 55], '快递': [15, 50], '代取': [12, 40], '辅导': [45, 110] };
  var ITEMS = {
    '带饭': ['一食堂盖浇饭', '二食堂牛肉面', '一食堂鸡腿饭', '二食堂麻辣烫', '二食堂煲仔饭', '一食堂早餐包子'],
    '快递': ['北门驿站 1 件', '南门驿站 2 件', '北门驿站大件', '南门驿站文件袋'],
    '代取': ['东区打印店讲义', '图书馆预约的书', '体育馆球拍', '教学楼 A 遗落的伞'],
    '辅导': ['高数作业答疑', '英语口语练习', '线性代数复习', '程序设计调试']
  };
  var TAGS = {
    forProvider: { good: ['准时送达', '沟通顺畅', '物品完好', '主动报备进度', '很靠谱'], mid: ['稍有延迟', '沟通较少'], bad: ['迟到较久', '物品有损', '态度一般'] },
    forRequester: { good: ['交接顺利', '描述清楚', '准时取件', '很有礼貌'], mid: ['等待较久', '地址不够清楚'], bad: ['临时改需求', '联系不上'] }
  };
  var COMMENTS = {
    forProvider: { 5: ['谢谢，饭还是热的', '下次还找你', '超快，帮大忙了', '包装很仔细'], 4: ['挺好的，稍微晚了一点', '沟通很及时'], 3: ['有点晚，但提前说了', '还行'], 2: ['等了挺久', '没提前沟通'], 1: ['超时很久才到'] },
    forRequester: { 5: ['人很好，交接很快', '描述很清楚'], 4: ['交接顺利'], 3: ['等了一会儿'], 2: ['地址写得不清楚'], 1: ['联系不上'] }
  };
  // 画像只影响「模拟数据怎么生成」，不参与计分：q 帮忙时被评均值、r 按时完成概率、req 下单活跃度、qr 作为需求方被评均值
  var PROFILE = {
    xiaohe: { q: 4.3, r: 0.86, req: 2.4, qr: 4.4 }, lin: { q: 4.8, r: 0.97, req: 0.6 }, chen: { q: 4.5, r: 0.9, req: 1.6 },
    achuan: { q: 4.5, r: 0.93 }, lu: { q: 4.7, r: 0.95 }, deng: { q: 4.5, r: 0.92 }, cao: { q: 4.4, r: 0.9 },
    zhou: { q: 3.8, r: 0.76 }, wu: { q: 3.9, r: 0.8 }, luo: { q: 3.7, r: 0.76 }, zheng: { q: 3.6, r: 0.66, qr: 4.0 },
    sun: { q: 4.0, r: 0.84 }, song: { q: 3.9, r: 0.82 }, xie: { q: 4.0, r: 0.84 }, han: { q: 4.4, r: 0.95, req: 0.35 },
    wang: { q: 4.0, r: 0.8 }, tang: { q: 4.1, r: 0.8, qr: 4.2 }
  };

  function makeGen(seed) {
    var rnd = mulberry32(seed >>> 0);
    var g = {
      rnd: rnd,
      int: function (a, b) { return a + Math.floor(rnd() * (b - a + 1)); },
      pick: function (arr) { return arr[Math.floor(rnd() * arr.length)]; },
      wpick: function (pairs) {
        var t = 0, i; for (i = 0; i < pairs.length; i++) t += pairs[i][1];
        var x = rnd() * t; for (i = 0; i < pairs.length; i++) { x -= pairs[i][1]; if (x < 0) return pairs[i][0]; }
        return pairs[pairs.length - 1][0];
      },
      gauss: function () { var u = 1 - rnd(), v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); },
      sample: function (arr, n) { var a = arr.slice(), out = []; while (out.length < n && a.length) out.push(a.splice(Math.floor(rnd() * a.length), 1)[0]); return out; }
    };
    return g;
  }
  function stars(g, q) { return clamp(Math.round(q + g.gauss() * 0.65), 1, 5); }
  function mkRating(g, s, side, at) {
    var T = TAGS[side], pool = s >= 4 ? T.good : s === 3 ? T.mid : T.bad;
    var tags = g.sample(pool, s >= 4 && g.rnd() < 0.4 ? 2 : 1);
    var comment = g.rnd() < 0.3 ? g.pick(COMMENTS[side][s]) : '';
    return { stars: s, tags: tags, comment: comment, at: at };
  }
  function baseOrder(o) {
    return {
      id: '', requester: o.requester, provider: o.provider, kind: o.kind, item: o.item || '', fee: o.fee,
      createdAt: o.createdAt, completedAt: o.completedAt == null ? null : o.completedAt,
      durationMin: o.durationMin == null ? null : o.durationMin, status: o.status, faultBy: o.faultBy || null,
      ratings: { byRequester: o.byRequester || null, byProvider: o.byProvider || null }, source: 'sim'
    };
  }
  // 一张正常订单：时间落在基准日前 60 天内的 8:00–22:00
  function normalTime(g, dayMin, dayMax) {
    var day = g.int(dayMin, dayMax);
    var start = AS_OF - day * DAY - 10 * HOUR; // 当天 08:00（UTC+8）
    return start + g.int(0, 14 * 60 - 1) * MIN;
  }
  function completeWith(g, o, durMin, rateReq, rateProv, qProv, qReq) {
    o.status = 'completed'; o.durationMin = durMin; o.completedAt = o.createdAt + durMin * MIN;
    if (rateReq) {
      var at1 = o.completedAt + g.int(3, 600) * MIN;
      if (at1 <= AS_OF) o.ratings.byRequester = mkRating(g, rateReq === 'exact' ? qProv : stars(g, qProv), 'forProvider', at1);
    }
    if (rateProv) {
      var at2 = o.completedAt + g.int(5, 900) * MIN;
      if (at2 <= AS_OF) o.ratings.byProvider = mkRating(g, rateProv === 'exact' ? qReq : stars(g, qReq), 'forRequester', at2);
    }
    return o;
  }

  function generate(seed) {
    var g = makeGen(seed);
    var SEEDS = W.SEED || W.CLASSMATES; // 历史订单只在 24 位种子同学之间生成，注册新同学不改变它
    var ids = SEEDS.map(function (c) { return c.id; });
    var prof = {};
    SEEDS.forEach(function (c) {
      var p = PROFILE[c.id] || {};
      prof[c.id] = {
        q: p.q != null ? p.q : 4.0 + g.rnd() * 0.6,
        r: p.r != null ? p.r : 0.82 + g.rnd() * 0.14,
        req: p.req != null ? p.req : 0.8 + g.rnd() * 0.4,
        qr: p.qr != null ? p.qr : 4.3 + g.rnd() * 0.5,
        will: c.willingness, kinds: c.kinds, minFee: c.minFee
      };
    });
    var normal = [];
    var NORMAL_N = 207;

    // —— 对照组（正常但高频，用来证明「不误判」）——
    // 小禾常找林同学带饭/取快递（单向、5★，但没有回路，不是刷分）
    for (var i = 0; i < 5; i++) {
      var k1 = i % 2 ? '快递' : '带饭';
      var o1 = baseOrder({ requester: 'xiaohe', provider: 'lin', kind: k1, item: g.pick(ITEMS[k1]), fee: g.int(3, 4), createdAt: normalTime(g, 3 + i * 11, 9 + i * 11) });
      normal.push(completeWith(g, o1, g.int(DUR[k1][0], DUR[k1][1]), 'exact', true, 5, prof.xiaohe.qr));
    }
    // 小禾与同楼的何同学互相帮忙 7 单（双向，但评价有高有低，互评 5★ 只占 57%）
    [['xiaohe', 5, 5], ['he', 4, 5], ['xiaohe', 5, 5], ['he', 5, 4], ['xiaohe', 5, 5], ['xiaohe', 4, 5], ['he', 5, 5]].forEach(function (t, j) {
      var req = t[0], prov = req === 'xiaohe' ? 'he' : 'xiaohe';
      var k = req === 'xiaohe' ? '带饭' : '代取';
      var o = baseOrder({ requester: req, provider: prov, kind: k, item: g.pick(ITEMS[k]), fee: g.int(2, 4), createdAt: normalTime(g, 2 + j * 8, 7 + j * 8) });
      normal.push(completeWith(g, o, g.int(DUR[k][0], DUR[k][1]), 'exact', 'exact', t[1], t[2]));
    });

    // —— 随机正常订单 ——
    var reqPairs = ids.map(function (id) { return [id, prof[id].req]; });
    while (normal.length < NORMAL_N) {
      var kind = g.wpick(KIND_W);
      var requester = g.wpick(reqPairs);
      var provPairs = ids.filter(function (id) { return id !== requester; }).map(function (id) {
        var p = prof[id]; return [id, Math.pow(p.will, 1.3) * (p.kinds.indexOf(kind) >= 0 ? 1 : 0.1)];
      });
      var provider = g.wpick(provPairs);
      var pp = prof[provider];
      var fee = Math.max(pp.minFee, g.int(FEE[kind][0], FEE[kind][1]));
      var o2 = baseOrder({ requester: requester, provider: provider, kind: kind, item: g.pick(ITEMS[kind]), fee: fee, createdAt: normalTime(g, 1, 59) });
      var u = g.rnd();
      if (u < 0.06) { o2.status = 'cancelled'; if (g.rnd() < 0.5) o2.provider = null; }
      else if (g.rnd() < pp.r) completeWith(g, o2, g.int(DUR[kind][0], DUR[kind][1]), g.rnd() < 0.92, g.rnd() < 0.85, pp.q, prof[requester].qr);
      else if (g.rnd() < 0.7) { o2.status = 'timeout'; o2.faultBy = provider; }
      else {
        o2.status = 'disputed';
        var f = g.rnd(); o2.faultBy = f < 0.6 ? provider : f < 0.85 ? requester : null;
      }
      normal.push(o2);
    }

    // —— 注入刷分样本 ——
    var mutual = [], ring = [], burst = [];
    // (a) 两人互刷：吴同学 ↔ 罗同学，14 张 1 积分小单，交替下单，双方秒回 5★
    for (var m = 0; m < 14; m++) {
      var mreq = m % 2 ? 'luo' : 'wu', mprov = m % 2 ? 'wu' : 'luo';
      var mt = AS_OF - (40 - Math.floor(m * 1.45)) * DAY - 10 * HOUR + g.int(4 * 60, 13 * 60) * MIN;
      var mo = baseOrder({ requester: mreq, provider: mprov, kind: '代取', item: g.pick(ITEMS['代取']), fee: 1, createdAt: mt });
      var md = g.int(3, 8);
      mo.status = 'completed'; mo.durationMin = md; mo.completedAt = mt + md * MIN;
      mo.ratings.byRequester = { stars: 5, tags: ['很靠谱'], comment: g.pick(['好评', '五星', '']), at: mo.completedAt + g.int(1, 3) * MIN };
      mo.ratings.byProvider = { stars: 5, tags: ['很有礼貌'], comment: g.pick(['好评', '']), at: mo.completedAt + g.int(1, 4) * MIN };
      mutual.push(mo);
    }
    // (b) 刷分环：孙同学 → 宋同学 → 谢同学 → 孙同学，每段 4 单，单向循环 5★，从不反向下单
    var cyc = ['sun', 'song', 'xie'];
    for (var rI = 0; rI < 12; rI++) {
      var a = cyc[rI % 3], b = cyc[(rI + 1) % 3];
      var rt = AS_OF - (34 - rI * 2) * DAY - 10 * HOUR + g.int(3 * 60, 12 * 60) * MIN;
      var ro = baseOrder({ requester: a, provider: b, kind: '代取', item: g.pick(ITEMS['代取']), fee: g.int(1, 2), createdAt: rt });
      var rd = g.int(8, 16);
      ro.status = 'completed'; ro.durationMin = rd; ro.completedAt = rt + rd * MIN;
      ro.ratings.byRequester = { stars: 5, tags: ['很靠谱', '准时送达'], comment: g.pick(['好评', '']), at: ro.completedAt + g.int(2, 30) * MIN };
      ro.ratings.byProvider = g.rnd() < 0.6 ? { stars: 5, tags: ['交接顺利'], comment: '', at: ro.completedAt + g.int(5, 60) * MIN } : null;
      ring.push(ro);
    }
    // (c) 短时集中好评：周同学 12-09 22:10 起 26 分钟内连收 7 条 5★，每单 1 积分、1–3 分钟「完成」
    var raters = ['xu', 'qian', 'feng', 'li', 'xu', 'qian', 'feng'];
    var bt0 = AS_OF - 9 * DAY + (4 * 60 + 10) * MIN;
    for (var bI = 0; bI < 7; bI++) {
      var bt = bt0 + bI * 4 * MIN - g.int(2, 4) * MIN;
      var bo = baseOrder({ requester: raters[bI], provider: 'zhou', kind: '代取', item: '东区打印店讲义', fee: 1, createdAt: bt });
      var bd = g.int(1, 3);
      bo.status = 'completed'; bo.durationMin = bd; bo.completedAt = bt + bd * MIN;
      bo.ratings.byRequester = { stars: 5, tags: ['准时送达'], comment: bI < 5 ? '好评' : '', at: bo.completedAt + g.int(0, 1) * MIN };
      bo.ratings.byProvider = { stars: 5, tags: ['交接顺利'], comment: '', at: bo.completedAt + g.int(1, 2) * MIN };
      burst.push(bo);
    }

    var all = normal.concat(mutual, ring, burst);
    all.sort(function (x, y) { return x.createdAt - y.createdAt || (x.requester < y.requester ? -1 : 1); });
    all.forEach(function (o, idx) { o.id = 'S' + pad4(idx + 1); });
    var idsOf = function (list) { return list.map(function (o) { return o.id; }).sort(); };
    return {
      seed: seed, asOf: AS_OF, orders: all,
      injected: {
        mutual: { users: ['luo', 'wu'], core: ['luo', 'wu'], orderIds: idsOf(mutual) },
        ring: { users: ['song', 'sun', 'xie'], core: ['song', 'sun', 'xie'], orderIds: idsOf(ring) },
        burst: { users: ['feng', 'li', 'qian', 'xu', 'zhou'], core: ['zhou'], orderIds: idsOf(burst) }
      }
    };
  }
  function pad4(n) { n = String(n); while (n.length < 4) n = '0' + n; return n; }

  var CACHE = {};
  function dataset(seed) {
    var s = seed == null ? DEFAULT_SEED : seed;
    if (!CACHE[s]) CACHE[s] = JSON.stringify(generate(s));
    return JSON.parse(CACHE[s]); // 每次返回新副本，调用方随便改也不会污染
  }

  /* ============ 归一化与合并 ============ */
  function normRating(x) {
    if (!x || typeof x !== 'object') return null;
    var s = Math.round(Number(x.stars));
    if (!(s >= 1 && s <= 5)) return null;
    return { stars: s, tags: Array.isArray(x.tags) ? x.tags.slice(0, 5).map(String) : [], comment: String(x.comment || '').slice(0, 100), at: Number(x.at) || null };
  }
  function normalize(o) {
    if (!o || typeof o !== 'object' || !o.requester) return null;
    var st = STATUSES.indexOf(o.status) >= 0 ? o.status : 'cancelled';
    var r = o.ratings || {};
    var created = Number(o.createdAt) || 0;
    var done = o.completedAt == null ? null : Number(o.completedAt);
    var dur = o.durationMin != null ? Number(o.durationMin) : (done && created ? Math.max(1, Math.round((done - created) / MIN)) : null);
    return {
      id: String(o.id), requester: o.requester, provider: o.provider || null, kind: o.kind || '带饭', item: o.item || '',
      fee: Number(o.fee) || 0, createdAt: created, completedAt: st === 'completed' ? done : (done || null), durationMin: dur,
      status: st, faultBy: o.faultBy || null,
      ratings: { byRequester: normRating(r.byRequester), byProvider: normRating(r.byProvider) },
      source: o.source === 'sim' ? 'sim' : 'live'
    };
  }
  function merge(sim, live) {
    var map = {}, out = [];
    (sim || []).concat(live || []).forEach(function (o) {
      var n = o && o.source === 'sim' && o.ratings && 'byRequester' in o.ratings ? o : normalize(o);
      if (!n) return;
      if (map[n.id] != null) out[map[n.id]] = n; else { map[n.id] = out.length; out.push(n); }
    });
    return out.sort(function (a, b) { return a.createdAt - b.createdAt; });
  }
  function rt(o, side) { return o.ratings ? o.ratings[side] || null : null; }

  /* ============ 刷分识别 ============ */
  function detect(orders) {
    var F = P.fraud, out = [];
    var done = (orders || []).filter(function (o) { return o && o.status === 'completed' && o.provider && o.requester !== o.provider; });

    // (a) 两人互刷
    var pairs = {};
    done.forEach(function (o) {
      var a = o.requester < o.provider ? o.requester : o.provider, b = a === o.requester ? o.provider : o.requester;
      (pairs[a + '|' + b] = pairs[a + '|' + b] || []).push(o);
    });
    Object.keys(pairs).sort().forEach(function (k) {
      var list = pairs[k], ab = k.split('|'), a = ab[0], b = ab[1];
      var hit = list.filter(function (o) { var x = rt(o, 'byRequester'), y = rt(o, 'byProvider'); return x && y && x.stars === 5 && y.stars === 5; });
      var both5 = hit.length;
      var nAB = hit.filter(function (o) { return o.requester === a; }).length, nBA = both5 - nAB;
      if (both5 >= F.mutual.minOrders && nAB >= F.mutual.minEachWay && nBA >= F.mutual.minEachWay && both5 / list.length >= F.mutual.minFiveShare) {
        var st = stat(hit);
        out.push({
          pattern: 'mutual', label: '两人互刷好评', users: [a, b], core: [a, b], orderIds: ids(hit),
          evidence: nm(a) + '与' + nm(b) + '在 ' + md(st.from) + ' 至 ' + md(st.to) + ' 间有 ' + both5 + ' 单「双方互给 5★」（' + nm(a) + '下单 ' + nAB + ' 单、' + nm(b) + '下单 ' + nBA +
            ' 单），占两人全部 ' + list.length + ' 单的 ' + pct(both5 / list.length) + '；平均跑腿费 ' + st.avgFee + ' 积分，用时中位数 ' + st.medDur + ' 分钟。',
          stats: { orders: list.length, aToB: nAB, bToA: nBA, bothFive: both5, fiveShare: both5 / list.length, avgFee: st.avgFee, medianDuration: st.medDur, from: st.from, to: st.to }
        });
      }
    });

    // (b) 刷分环：需求方 → 帮忙方 的「5★ 边」，找 3–5 人的有向环
    var edges = {}, edges5 = {};
    done.forEach(function (o) {
      var k = o.requester + '>' + o.provider, x = rt(o, 'byRequester');
      (edges[k] = edges[k] || []).push(o);
      if (x && x.stars === 5) (edges5[k] = edges5[k] || []).push(o);
    });
    var adj = {};
    Object.keys(edges5).forEach(function (k) {
      if (edges5[k].length >= F.ring.minEdge) { var p = k.split('>'); (adj[p[0]] = adj[p[0]] || []).push(p[1]); }
    });
    Object.keys(adj).forEach(function (k) { adj[k].sort(); });
    var cycles = [], seen = {};
    Object.keys(adj).sort().forEach(function (start) {
      (function dfs(node, path) {
        (adj[node] || []).forEach(function (nx) {
          if (nx === start && path.length >= F.ring.minLen) {
            var key = path.slice().sort().join(',');
            if (!seen[key]) { seen[key] = 1; cycles.push(path.slice()); }
          } else if (nx > start && path.indexOf(nx) < 0 && path.length < F.ring.maxLen) dfs(nx, path.concat([nx]));
        });
      })(start, [start]);
    });
    cycles.forEach(function (cy) {
      var list = [], segs = [];
      for (var i = 0; i < cy.length; i++) {
        var e = edges5[cy[i] + '>' + cy[(i + 1) % cy.length]];
        list = list.concat(e); segs.push(e.length);
      }
      var st = stat(list);
      var reverse = 0;
      for (var j = 0; j < cy.length; j++) reverse += (edges[cy[(j + 1) % cy.length] + '>' + cy[j]] || []).length;
      var names = cy.map(nm).concat([nm(cy[0])]).join(' → ');
      out.push({
        pattern: 'ring', label: '多人刷分环', users: cy.slice().sort(), core: cy.slice().sort(), orderIds: ids(list), cycle: cy,
        evidence: names + ' 单向循环下单好评：各段 5★ 单数 ' + segs.join('/') + '，合计 ' + list.length + ' 单（' + md(st.from) + ' 至 ' + md(st.to) + '）；环内反向下单只有 ' + reverse + ' 单；平均跑腿费 ' + st.avgFee + ' 积分。',
        stats: { orders: list.length, segments: segs, fiveStar: st.five, reverse: reverse, avgFee: st.avgFee, medianDuration: st.medDur, from: st.from, to: st.to }
      });
    });

    // (c) 短时集中好评：按「收到 5★ 的时刻」滑动窗口
    var recv = {};
    done.forEach(function (o) {
      var x = rt(o, 'byRequester'), y = rt(o, 'byProvider');
      if (x && x.stars === 5 && x.at) (recv[o.provider] = recv[o.provider] || []).push({ at: x.at, o: o, by: o.requester });
      if (y && y.stars === 5 && y.at) (recv[o.requester] = recv[o.requester] || []).push({ at: y.at, o: o, by: o.provider });
    });
    Object.keys(recv).sort().forEach(function (uid) {
      var L = recv[uid].sort(function (p, q) { return p.at - q.at; });
      var i = 0;
      while (i < L.length) {
        var j = i;
        while (j + 1 < L.length && L[j + 1].at - L[i].at <= F.burst.windowMin * MIN) j++;
        var win = L.slice(i, j + 1);
        var med = median(win.map(function (w) { return w.o.durationMin == null ? 9999 : w.o.durationMin; }));
        if (win.length >= F.burst.minRatings && med < F.burst.maxMedianMin) {
          var list = win.map(function (w) { return w.o; });
          var raters = uniq(win.map(function (w) { return w.by; })).sort();
          var st = stat(list);
          var span = Math.round((win[win.length - 1].at - win[0].at) / MIN);
          var same = {}; list.forEach(function (o) { var c = (rt(o, o.provider === uid ? 'byRequester' : 'byProvider') || {}).comment; if (c) same[c] = (same[c] || 0) + 1; });
          var top = Object.keys(same).sort(function (p, q) { return same[q] - same[p]; })[0];
          out.push({
            pattern: 'burst', label: '短时集中好评', users: [uid].concat(raters.filter(function (r) { return r !== uid; })).sort(), core: [uid], orderIds: ids(list),
            evidence: nm(uid) + '在 ' + fmt(win[0].at) + '–' + hm(win[win.length - 1].at) + '（' + span + ' 分钟）内收到 ' + win.length + ' 条 5★，来自 ' + raters.length + ' 位同学；这些订单用时中位数 ' + med +
              ' 分钟、跑腿费均 ' + st.avgFee + ' 积分' + (top ? '，评语雷同「' + top + '」×' + same[top] : '') + '。',
            stats: { orders: list.length, ratings: win.length, spanMin: span, medianDuration: med, avgFee: st.avgFee, raters: raters, from: win[0].at, to: win[win.length - 1].at }
          });
          i = j + 1;
        } else i++;
      }
    });

    var order = { mutual: 0, ring: 1, burst: 2 };
    out.sort(function (a, b) { return order[a.pattern] - order[b.pattern] || (a.users[0] < b.users[0] ? -1 : 1); });
    out.forEach(function (f, k) { f.id = 'F' + (k + 1); });
    return out;
  }
  function ids(list) { return uniq(list.map(function (o) { return o.id; })).sort(); }
  function uniq(a) { var s = {}, o = []; a.forEach(function (x) { if (!s[x]) { s[x] = 1; o.push(x); } }); return o; }
  function stat(list) {
    var fees = list.map(function (o) { return o.fee; });
    return {
      avgFee: r1(fees.reduce(function (s, x) { return s + x; }, 0) / (fees.length || 1)),
      medDur: median(list.map(function (o) { return o.durationMin || 0; })),
      five: list.filter(function (o) { var x = rt(o, 'byRequester'); return x && x.stars === 5; }).length,
      from: Math.min.apply(null, list.map(function (o) { return o.createdAt; })),
      to: Math.max.apply(null, list.map(function (o) { return o.createdAt; }))
    };
  }

  /* ============ 计分 ============ */
  function levelOf(score, counted) {
    if (counted < P.newbieMin) return P.newbie;
    for (var i = 0; i < P.levels.length; i++) if (score >= P.levels[i].min) return P.levels[i];
    return P.levels[P.levels.length - 1];
  }
  function fx(x, d) { return Number(x).toFixed(d); }

  function compute(userId, orders, opts) {
    opts = opts || {};
    var findings = opts.ignoreFraud ? [] : (opts.findings || detect(orders));
    var flagged = {};
    findings.forEach(function (f) { f.orderIds.forEach(function (id) { if (!flagged[id]) flagged[id] = f; }); });
    var since = (opts.asOf || P.asOf) - P.windowDays * DAY;
    var c = { total: 0, asRequester: 0, asProvider: 0, completed: 0, timeout: 0, disputed: 0, cancelled: 0, otherFault: 0,
      counted: 0, ratings: 0, ratingSum: 0, fiveStar: 0, excludedOrders: 0, excludedRatings: 0, live: 0 };
    var excluded = [], received = [];
    (orders || []).forEach(function (o) {
      if (!o || (o.requester !== userId && o.provider !== userId)) return;
      if (o.source !== 'live' && o.createdAt < since) return;
      var asProv = o.provider === userId;
      c.total++; if (asProv) c.asProvider++; else c.asRequester++;
      if (o.source === 'live') c.live++;
      var got = rt(o, asProv ? 'byRequester' : 'byProvider');
      var by = asProv ? o.requester : o.provider;
      if (flagged[o.id]) {
        c.excludedOrders++;
        if (got) { c.excludedRatings++; excluded.push({ orderId: o.id, by: by, stars: got.stars, at: got.at, pattern: flagged[o.id].pattern, label: flagged[o.id].label, findingId: flagged[o.id].id }); }
        return;
      }
      if (o.status === 'completed') {
        c.completed++;
        if (got && o.status === 'completed') { c.ratings++; c.ratingSum += got.stars; if (got.stars === 5) c.fiveStar++; received.push({ orderId: o.id, by: by, stars: got.stars, tags: got.tags, comment: got.comment, at: got.at }); }
      } else if (o.status === 'timeout') {
        if ((o.faultBy || o.provider) === userId) c.timeout++; else c.otherFault++;
      } else if (o.status === 'disputed') {
        if (o.faultBy === userId) c.disputed++; else c.otherFault++;
      } else c.cancelled++;
    });
    c.counted = c.completed + c.timeout + c.disputed;
    var core = findings.filter(function (f) { return f.core.indexOf(userId) >= 0; });
    var sc = (c.completed + P.priorN * P.priorCompletion) / (c.counted + P.priorN);
    var sr = (c.ratingSum + P.priorN * P.priorRating) / (c.ratings + P.priorN);
    var pts = {
      base: P.base,
      completion: r1(P.wCompletion * sc),
      rating: r1(P.wRating * (sr - 1) / 4),
      timeout: -P.timeoutPenalty * c.timeout,
      dispute: -P.disputePenalty * c.disputed,
      fraud: -P.fraudPenalty * core.length
    };
    var tenths = 0; for (var k in pts) tenths += Math.round(pts[k] * 10);
    var total = tenths / 10;
    var score = clamp(Math.round(total), 0, 100);
    var lv = levelOf(score, c.counted);
    var breakdown = [
      { key: 'base', label: '基础分', value: '人人都有', points: pts.base },
      { key: 'completion', label: '完成率分', value: P.wCompletion + ' × 平滑完成率 ' + fx(sc * 100, 2) + '%', points: pts.completion },
      { key: 'rating', label: '评价分', value: P.wRating + ' × (平滑均星 ' + fx(sr, 4) + ' − 1) ÷ 4', points: pts.rating },
      { key: 'timeout', label: '超时扣分', value: c.timeout + ' 单 × ' + P.timeoutPenalty, points: pts.timeout },
      { key: 'dispute', label: '争议扣分', value: c.disputed + ' 单 × ' + P.disputePenalty, points: pts.dispute },
      { key: 'fraud', label: '刷分处理', value: core.length + ' 起 × ' + P.fraudPenalty, points: pts.fraud }
    ];
    return {
      userId: userId, name: nm(userId), score: score, total: total, level: lv.name, tone: lv.tone, newbie: c.counted < P.newbieMin,
      completionRate: c.counted ? c.completed / c.counted : null,
      avgRating: c.ratings ? c.ratingSum / c.ratings : null,
      counts: c,
      inputs: { smoothCompletion: sc, smoothRating: sr, fraudCount: core.length },
      breakdown: breakdown,
      excluded: excluded,
      received: received.sort(function (a, b) { return (b.at || 0) - (a.at || 0); }),
      findings: core.map(function (f) { return { id: f.id, pattern: f.pattern, label: f.label }; }),
      involved: findings.filter(function (f) { return f.users.indexOf(userId) >= 0; }).map(function (f) { return { id: f.id, pattern: f.pattern, label: f.label, core: f.core.indexOf(userId) >= 0 }; })
    };
  }

  function computeAll(orders, opts) {
    opts = opts || {};
    var o2 = { asOf: opts.asOf, ignoreFraud: opts.ignoreFraud, findings: opts.ignoreFraud ? [] : (opts.findings || detect(orders)) };
    var out = {};
    W.CLASSMATES.forEach(function (c) { out[c.id] = compute(c.id, orders, o2); });
    return out;
  }
  function scoreMap(orders) {
    var all = computeAll(orders), m = {};
    for (var k in all) m[k] = all[k].score;
    return m;
  }

  /* ============ 互评写入 ============ */
  function addRating(order, by, stars, tags, comment, at) {
    if (!order) throw new Error('订单不存在');
    if (order.status !== 'completed') throw new Error('只有已完成的订单可以互评');
    var side = by === order.requester ? 'byRequester' : by === order.provider ? 'byProvider' : null;
    if (!side) throw new Error('只有订单双方可以评价');
    var s = Number(stars);
    if (!(s >= 1 && s <= 5 && Math.round(s) === s)) throw new Error('星级必须是 1–5 的整数');
    var ratings = order.ratings || {};
    if (ratings[side]) throw new Error('每方每单只能评一次');
    var copy = JSON.parse(JSON.stringify(order));
    copy.ratings = { byRequester: ratings.byRequester || null, byProvider: ratings.byProvider || null };
    copy.ratings[side] = {
      stars: s,
      tags: (Array.isArray(tags) ? tags : []).slice(0, 5).map(function (t) { return String(t).slice(0, 12); }),
      comment: String(comment || '').trim().slice(0, 100),
      at: at != null ? at : Date.now()
    };
    return copy;
  }

  /* ============ 解释 ============ */
  function explain(r) {
    if (!r) return '';
    var c = r.counts, s = r.name + '的信用分 ' + r.score + '（' + r.level + '）：';
    if (!c.counted && !c.ratings) s += '还没有计入的订单，先按保守样本给分';
    else {
      s += '计入 ' + c.counted + ' 单、完成 ' + c.completed + ' 单，完成率 ' + (r.completionRate == null ? '—' : pct(r.completionRate));
      s += c.ratings ? '，收到 ' + c.ratings + ' 条评价、平均 ' + fx(r.avgRating, 1) + ' 星' : '，还没有收到评价';
    }
    var pen = [];
    if (c.timeout) pen.push('超时 ' + c.timeout + ' 单扣 ' + c.timeout * P.timeoutPenalty + ' 分');
    if (c.disputed) pen.push('争议 ' + c.disputed + ' 单扣 ' + c.disputed * P.disputePenalty + ' 分');
    if (r.inputs.fraudCount) pen.push('涉及刷分 ' + r.inputs.fraudCount + ' 起扣 ' + r.inputs.fraudCount * P.fraudPenalty + ' 分');
    if (pen.length) s += '；' + pen.join('、');
    if (r.excluded.length) s += '；另有 ' + r.excluded.length + ' 条评价因刷分嫌疑未计入';
    if (r.newbie) s += '；计入不足 ' + P.newbieMin + ' 单，暂为新手';
    return s + '。';
  }
  function steps(r) {
    var c = r.counts, i = r.inputs;
    var pen = c.timeout * P.timeoutPenalty + c.disputed * P.disputePenalty + i.fraudCount * P.fraudPenalty;
    var b = {}; r.breakdown.forEach(function (x) { b[x.key] = x.points; });
    return [
      '计入单数 = 已完成 ' + c.completed + ' + 本人负责的超时 ' + c.timeout + ' + 本人负责的争议 ' + c.disputed + ' = ' + c.counted,
      '平滑完成率 = (' + c.completed + ' + ' + P.priorN + '×' + P.priorCompletion + ') ÷ (' + c.counted + ' + ' + P.priorN + ') = ' + fx(i.smoothCompletion * 100, 2) + '%',
      '完成率分 = ' + P.wCompletion + ' × ' + fx(i.smoothCompletion, 4) + ' ≈ ' + fx(b.completion, 1),
      '收到评价 ' + c.ratings + ' 条，星数合计 ' + c.ratingSum + (c.excludedRatings ? '（已剔除刷分评价 ' + c.excludedRatings + ' 条）' : ''),
      '平滑均星 = (' + c.ratingSum + ' + ' + P.priorN + '×' + P.priorRating + ') ÷ (' + c.ratings + ' + ' + P.priorN + ') = ' + fx(i.smoothRating, 4),
      '评价分 = ' + P.wRating + ' × (' + fx(i.smoothRating, 4) + ' − 1) ÷ 4 ≈ ' + fx(b.rating, 1),
      '扣分 = ' + P.timeoutPenalty + '×' + c.timeout + ' + ' + P.disputePenalty + '×' + c.disputed + ' + ' + P.fraudPenalty + '×' + i.fraudCount + ' = ' + pen,
      '合计 = ' + P.base + ' + ' + fx(b.completion, 1) + ' + ' + fx(b.rating, 1) + ' − ' + pen + ' = ' + fx(r.total, 1) + ' → 信用分 ' + r.score + '（' + r.level + '）'
    ];
  }

  return {
    RULES: RULES, TAGS: TAGS, STATUS_TEXT: STATUS_TEXT, DEFAULT_SEED: DEFAULT_SEED, AS_OF: AS_OF,
    dataset: dataset, detect: detect, compute: compute, computeAll: computeAll, scoreMap: scoreMap,
    addRating: addRating, explain: explain, steps: steps, merge: merge, normalize: normalize, fmt: fmt, ymd: ymd
  };
});
