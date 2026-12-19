/* 豚豚 · 需求匹配引擎（#15）—— 派给最合适的几个豚豚
   - 按 距离 / 空闲时间 / 意愿 / 信用 四项打分排序，权重公开（WEIGHTS）
   - 每轮最多问 3 位；本轮没人接 → 扩大范围再问下一批（RADII）
   - 硬性不合适（不接这类单、截止前没空、报价远低于底线）直接跳过，并写明原因
   - 接单概率模型透明（acceptDetail），模拟用确定性伪随机，同一种子结果完全可复现
   - 全部数据来自 world.js 的 24 位虚构同学；不联网、无真实资金（金额单位：积分）

   对外接口（UMD 全局 TTMatch）：
     WEIGHTS                                   公开权重 {distance,time,willingness,credit}
     rank(task, people, opts)                  → [rankItem]（已排序，排除发起人）
     pickRound(task, people, opts, round, askedIds) → { round, radius, radiusText, picks[≤3], widened, note, ... }
     simulate(task, people, opts, seed)        → { rounds[{ asked[{...rankItem, accepted, reason}] }], accepted, roundsUsed, ... }
     acceptChance(task, person, opts)          → 0..1
     acceptDetail(task, person, opts)          → { p, factors{base,kind,fee,dist,time}, ... }
     benchmark(n = 10, seed = 1, opts)         → { requests[], avgRounds, maxPerRound, allAccepted, ... }
   opts：{ credit:{id:score}, now: 分钟(相对演示开始，默认 0), radius, radii, perRound(≤3), maxRounds, exclude:[id], baseClock: 第 0 分钟对应的时刻(默认 17:00) } */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./world.js'));
  else root.TTMatch = factory(root.TTWorld);
})(typeof self !== 'undefined' ? self : this, function (W) {
  'use strict';

  /* ---------- 公开参数 ---------- */
  // 排序总分 = 100 × Σ 权重 × 分项(0..1)
  var WEIGHTS = { distance: 0.30, time: 0.20, willingness: 0.35, credit: 0.15 };
  var PART_LABEL = { distance: '距离', time: '时间', willingness: '意愿', credit: '信用' };
  // 每轮的搜索半径（米，宿舍楼 → 取件点直线距离）；最后一档为全校
  var FULL = 99999;
  var RADII = [500, 800, FULL];
  var PER_ROUND = 3;          // 每轮最多问几位（硬上限，传更大也会被压到 3）
  var MAX_ROUNDS = 6;         // 最多问几轮
  var WALK = 75;              // 步行速度 米/分钟
  var HANDLE = 5;             // 排队取件/交接 分钟
  var DIST_SCALE = 1200;      // 距离分：有效路程（去取件 + 一半回程）达到 1200 米记 0 分
  var DEFAULT_CREDIT = 70;    // 没有信用分时按 70 计
  var BASE_CLOCK = 17 * 60;   // 第 0 分钟 = 17:00（与原型「今天 18:00 前」一致）

  var PARAMS = {
    weights: WEIGHTS, radii: RADII, perRound: PER_ROUND, maxRounds: MAX_ROUNDS,
    walk: WALK, handle: HANDLE, distScale: DIST_SCALE, defaultCredit: DEFAULT_CREDIT, baseClock: BASE_CLOCK,
    // 与 a2a.js prefilter() 一致的硬规则：不接该类型 / 全程 > maxDist / 跑腿费 + 2 < minFee / 截止前没空
    feeHardGap: 2, feeSoft: { 1: 0.75, 2: 0.55 }, kindOtherFactor: 0.9, distEase: 0.7, distAtMax: 0.6,
    timeLater: 0.9, timeTight: 0.7, chanceMin: 0.05, chanceMax: 0.95
  };

  /* ---------- 工具 ---------- */
  function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
  function clamp(v, a, b) { a = a == null ? 0 : a; b = b == null ? 1 : b; return Math.max(a, Math.min(b, v)); }
  function r2(v) { return Math.round(v * 100) / 100; }
  function r1(v) { return Math.round(v * 10) / 10; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function assign(a) { for (var i = 1; i < arguments.length; i++) { var b = arguments[i]; if (b) for (var k in b) a[k] = b[k]; } return a; }

  // FNV-1a 字符串哈希 + mulberry32 伪随机（确定性）
  function hash(s) {
    s = String(s); var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function prng(seed) {
    var a = (typeof seed === 'number' ? seed : hash(seed)) >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function placeOf(x) {
    if (!x) return null;
    if (typeof x === 'object' && x.x != null) return x;
    return W.PLACES[x] || W.placeByName(x) || null;
  }
  function locOf(p) { return p.loc || (W.BUILDINGS[p.building] || null); }
  function creditOf(id, opts) {
    var m = opts && opts.credit; var v = m && m[id];
    if (v && typeof v === 'object') v = v.score;
    v = Number(v);
    return isFinite(v) && v > 0 ? Math.round(clamp(v, 0, 100)) : DEFAULT_CREDIT;
  }
  // opts.now 是「相对演示开始的分钟」；若传入毫秒时间戳（a2a 主流程），视为第 0 分钟，
  // 并用该时间戳的钟点作为显示基准（与 parse.js「deadlineMin = 距现在的分钟数」一致）
  function timeBase(opts) {
    var n = num(opts && opts.now, 0), base = BASE_CLOCK;
    if (n > 100000) { var d = new Date(n); base = d.getHours() * 60 + d.getMinutes(); n = 0; }
    if (opts && opts.baseClock != null) base = num(opts.baseClock, base);
    return { now: n, base: base };
  }
  function clock(min, base) {
    var t = Math.round((base == null ? BASE_CLOCK : base) + min);
    t = ((t % 1440) + 1440) % 1440;
    return pad(Math.floor(t / 60)) + ':' + pad(t % 60);
  }
  function radiusText(r) { return r >= FULL ? '全校' : r + ' 米'; }
  function taskKey(task) {
    return task.id || [task.kind, task.pickup, task.dropoff, task.deadlineMin, task.fee, task.requester].join('/');
  }

  /* ---------- 空闲时段：先扣掉「正在帮别人跑单」的时间，再看截止前能否抽出一段完整时间 ---------- */
  function subtract(free, busy) {
    if (!busy || !busy.length) return free;
    var out = free.map(function (w) { return [w[0], w[1]]; });
    busy.forEach(function (b) {
      var next = [];
      out.forEach(function (w) {
        if (b[1] <= w[0] || b[0] >= w[1]) { next.push(w); return; }
        if (b[0] > w[0]) next.push([w[0], b[0]]);
        if (b[1] < w[1]) next.push([b[1], w[1]]);
      });
      out = next;
    });
    return out;
  }
  function freeSlot(free, now, deadline, jobMin) {
    var best = null, next = null;
    (free || []).forEach(function (w) {
      var a = Math.max(w[0], now), b = Math.min(w[1], deadline);
      if (b - a >= jobMin) { if (!best || a < best.start) best = { start: a, end: b }; }
      else if (w[0] >= now && (next == null || w[0] < next)) next = w[0];
    });
    if (!best) return { ok: false, next: next };
    return { ok: true, start: best.start, end: best.end, wait: best.start - now, slack: best.end - best.start - jobMin };
  }

  /* ---------- 单人评估：分项、硬性阻断、接单概率、理由 ---------- */
  function evaluate(task, p, opts) {
    opts = opts || {};
    var tb = timeBase(opts), now = tb.now, base = tb.base;
    var pk = placeOf(task.pickup), dp = placeOf(task.dropoff) || pk;
    var loc = locOf(p);
    var approach = pk && loc ? W.dist(loc, pk) : 600;      // 宿舍楼 → 取件点
    var carry = pk && dp ? W.dist(pk, dp) : 0;              // 取件点 → 送达点
    var back = dp && loc ? W.dist(dp, loc) : approach;      // 送达点 → 宿舍楼（回程）
    var route = approach + carry;                            // 完成这一单要走的路
    var jobMin = Math.ceil(route / WALK) + HANDLE;
    var deadline = num(task.deadlineMin, now + 60);
    var dlm = /(\d{1,2})[:：](\d{2})/.exec(task.deadlineText || '');
    var dlText = dlm ? pad(Number(dlm[1])) + ':' + dlm[2] : clock(deadline, base);
    var fee = num(task.fee, 0);
    var rules = p.rules || {};
    var kinds = p.kinds || rules.kinds || [];
    var minFee = num(p.minFee != null ? p.minFee : rules.minFee, 0);
    var maxDist = num(p.maxDist != null ? p.maxDist : rules.maxDist, 1000);
    var will = clamp(num(p.willingness, 0.5));
    var cr = creditOf(p.id, opts);
    var kindIdx = kinds.indexOf(task.kind);
    var free0 = p.free || [[0, 1440]];
    var busy = (opts.busy && opts.busy[p.id]) || null;
    var slot = freeSlot(subtract(free0, busy), now, deadline, jobMin);
    var busyBlock = !slot.ok && busy && freeSlot(free0, now, deadline, jobMin).ok;

    // 硬性阻断：直接跳过，但写明原因
    var blockers = [], codes = [];
    function block(code, text) { codes.push(code); blockers.push(text); }
    if (p.paused) block('paused', '主人暂停接单');
    if (kindIdx < 0) block('kind', '不接' + (task.kind || '这类单'));
    if (route > maxDist) block('dist', '全程约 ' + route + ' 米，超出 TA 设定的 ' + maxDist + ' 米');
    if (fee + PARAMS.feeHardGap < minFee) block('fee', '报价 ' + fee + ' 积分，比 TA 的底线 ' + minFee + ' 积分低太多');
    if (deadline - now < jobMin) block('deadline', '截止太近：最快也要 ' + jobMin + ' 分钟');
    else if (busyBlock) block('busy', '正在帮别人跑单（' + clock(Math.max.apply(null, busy.map(function (b) { return b[1]; })), base) + ' 前都在忙）');
    else if (!slot.ok) block('time', slot.next != null && slot.next < deadline ? clock(slot.next, base) + ' 才有空，赶不及 ' + dlText + ' 前送到'
      : dlText + ' 前没空' + (slot.next != null && slot.next < deadline + 600 ? '（' + clock(slot.next, base) + ' 后才有空）' : ''));

    // 接单概率的各个因子（透明）
    var gap = minFee - fee;
    var ratio = maxDist > 0 ? route / maxDist : 1;
    var f = {
      base: r2(will),
      kind: kindIdx === 0 ? 1 : kindIdx > 0 ? PARAMS.kindOtherFactor : 0,
      // 报价不低于底线：每多 1 积分 +5%（封顶 1.1）；低 1–2 积分：TA 的豚豚会还价，意愿打折；再低：硬性阻断
      fee: gap <= 0 ? Math.min(1.1, 1 + 0.05 * -gap) : (PARAMS.feeSoft[Math.ceil(gap)] || 0),
      // 全程不到 TA 上限的 70%：不打折；70%→100%：线性降到 0.6；超过上限：硬性阻断
      dist: ratio <= PARAMS.distEase ? 1 : ratio <= 1 ? 1 - (1 - PARAMS.distAtMax) * (ratio - PARAMS.distEase) / (1 - PARAMS.distEase) : 0,
      time: !slot.ok ? 0 : (slot.slack < 10 ? PARAMS.timeTight : slot.wait > 0 ? PARAMS.timeLater : 1)
    };
    f.fee = r2(f.fee); f.dist = r2(f.dist);
    var willPart = clamp(will * f.kind * f.fee * f.dist);
    var p0 = blockers.length ? 0 : clamp(willPart * f.time, PARAMS.chanceMin, PARAMS.chanceMax);

    // 四个分项（0..1）
    var span = Math.max(1, deadline - now);
    var parts = {
      distance: clamp(1 - (approach + back / 2) / DIST_SCALE),
      time: slot.ok ? clamp(0.65 * (1 - slot.wait / span) + 0.35 * Math.min(1, slot.slack / 30)) : 0,
      willingness: willPart,
      credit: cr / 100
    };
    var wt = opts.weights || WEIGHTS;
    var score = 0, points = {};
    Object.keys(WEIGHTS).forEach(function (k) { var w = num(wt[k], 0); parts[k] = r2(parts[k]); points[k] = r1(100 * w * parts[k]); score += 100 * w * parts[k]; });
    score = r1(score);

    // 看得懂的理由：离取件点多远 · 什么时候有空 · 常不常接 · 信用
    var shunlu = carry > 0 && back <= 300;
    var timeText = slot.ok ? (slot.wait === 0 ? dlText + ' 前有空' : clock(slot.start, base) + ' 后有空') : '';
    var bits = [];
    if (pk) bits.push('离' + pk.name + ' ' + approach + ' 米');
    if (shunlu) bits.push('送完顺路回宿舍');
    if (timeText) bits.push(timeText);
    if (kindIdx === 0) bits.push('常接' + task.kind); else if (kindIdx > 0) bits.push('也接' + task.kind);
    if (fee < minFee && !blockers.length) bits.push('报价比 TA 习惯的低 ' + (minFee - fee) + ' 积分');
    if (ratio > PARAMS.distEase && !blockers.length) bits.push('全程 ' + route + ' 米接近 TA 的上限');
    bits.push('信用 ' + cr);
    var why = blockers.length ? '跳过：' + blockers.join('；') + '（离' + (pk ? pk.name : '取件点') + ' ' + approach + ' 米）' : bits.join(' · ');

    var tags = [];
    if (slot.ok) tags.push(slot.wait === 0 ? { text: '现在可接', tone: 'green' } : { text: clock(slot.start, base) + ' 后可接', tone: 'gray' });
    if (slot.ok && slot.slack >= 15) tags.push({ text: '时间合适', tone: 'line' });
    if (shunlu || approach <= 250) tags.push({ text: '路线顺路', tone: 'line' });
    if (kindIdx === 0) tags.push({ text: '常接' + task.kind, tone: 'line' });
    if (!blockers.length && fee < minFee) tags.push({ text: '报价偏低 · 可能还价', tone: 'amber' });
    if (!blockers.length && ratio > PARAMS.distEase) tags.push({ text: '路程偏远', tone: 'amber' });

    return {
      id: p.id, name: p.name || p.id, building: p.building || '',
      score: score, parts: parts, points: points,
      eligible: !blockers.length, inRadius: true, blockers: blockers, blockerCodes: codes,
      why: why, tags: tags,
      chance: r2(p0), factors: f,
      credit: cr, minFee: minFee, maxDist: maxDist, willingness: will,
      dist: { approach: approach, carry: carry, back: back, route: route }, jobMin: jobMin,
      slot: slot.ok ? { start: slot.start, end: slot.end, wait: slot.wait, slack: slot.slack, text: timeText } : null,
      freeNow: !!(slot.ok && slot.wait === 0)
    };
  }

  function peopleOf(people) { return people && people.length ? people : W.CLASSMATES; }

  /* ---------- 排序 ---------- */
  function rank(task, people, opts) {
    opts = opts || {};
    var radius = opts.radius != null ? num(opts.radius, FULL) : FULL;
    var ex = opts.exclude || [];
    var list = peopleOf(people).filter(function (p) { return p && p.id !== task.requester && ex.indexOf(p.id) < 0; })
      .map(function (p) {
        var it = evaluate(task, p, opts);
        it.inRadius = it.dist.approach <= radius;
        it.eligible = !it.blockers.length && it.inRadius;
        return it;
      });
    // 没有硬性阻断的在前，组内按总分从高到低；同分按距离近、id 稳定排序
    list.sort(function (a, b) {
      var ba = a.blockers.length ? 1 : 0, bb = b.blockers.length ? 1 : 0;
      if (ba !== bb) return ba - bb;
      if (b.score !== a.score) return b.score - a.score;
      if (a.dist.approach !== b.dist.approach) return a.dist.approach - b.dist.approach;
      return a.id < b.id ? -1 : 1;
    });
    list.forEach(function (it, i) { it.rank = i + 1; });
    return list;
  }

  /* ---------- 每轮挑人：最多 3 位，没人接就扩大范围 ---------- */
  function pickRound(task, people, opts, round, askedIds) {
    opts = opts || {};
    round = Math.max(1, Math.floor(num(round, 1)));
    var asked = askedIds || [];
    var radii = (opts.radii && opts.radii.length ? opts.radii : RADII).slice();
    var per = Math.max(1, Math.min(PER_ROUND, Math.floor(num(opts.perRound, PER_ROUND))));
    var pk = placeOf(task.pickup);
    var ranked = rank(task, people, assign({}, opts, { radius: FULL }));
    var open = ranked.filter(function (x) { return !x.blockers.length && asked.indexOf(x.id) < 0; });
    function pool(r) { return open.filter(function (x) { return x.dist.approach <= r; }); }

    var idx = Math.min(round - 1, radii.length - 1);
    var baseR = radii[idx];
    var prevR = round > 1 ? radii[Math.min(round - 2, radii.length - 1)] : null;
    // 在线的主人（开着页面、能当场自己决定）优先问：只限没有硬性冲突、还没问过的，
    // 不受本轮半径限制（全程距离已过 TA 自己设的上限）；剩下的名额照旧按综合分在半径内补
    var prefer = opts.prefer || [];
    var live = prefer.length ? open.filter(function (x) { return prefer.indexOf(x.id) >= 0; }).slice(0, per) : [];
    function notLive(list) { return list.filter(function (x) { return live.indexOf(x) < 0; }); }
    var cand = notLive(pool(baseR)), auto = false;
    while (!cand.length && idx < radii.length - 1) { idx++; cand = notLive(pool(radii[idx])); auto = true; }
    var radius = radii[idx];
    live.forEach(function (x) { x.online = true; x.why = '在线，能当场决定 · ' + x.why; });
    var picks = live.concat(cand).slice(0, per);
    var where = pk ? pk.name : '取件点';
    function sp(r) { return r >= FULL ? '全校' : ' ' + r + ' 米'; }
    var note;
    var nSkip = ranked.length - open.length - asked.filter(function (id) { return ranked.some(function (x) { return x.id === id && !x.blockers.length; }); }).length;
    if (!picks.length) note = asked.length ? '全校符合条件的同学都问过了，建议提高报价或放宽截止时间'
      : '全校暂时没有合适的同学（' + nSkip + ' 位硬性不合适），建议提高报价、放宽截止或换近一点的地点';
    else if (round === 1 && !auto) note = '先在' + where + sp(radius) + '内找 · 本轮问 ' + picks.length + ' 位';
    else if (round === 1) note = where + sp(baseR) + '内没有合适的同学，直接扩大到' + sp(radius);
    else if (radius > prevR) note = '上一轮没人接，范围从' + sp(prevR) + ' 扩大到' + sp(radius) + (auto ? '（' + radiusText(baseR) + '内已问完）' : '');
    else note = '已是' + sp(radius) + '范围，继续问下一批';
    if (picks.length && picks.length < per) note += ' · 范围内只有 ' + picks.length + ' 位合适';
    if (live.length) note += ' · 在线的 ' + live.length + ' 位优先';

    return {
      round: round, radius: radius, radiusText: radiusText(radius),
      prevRadius: prevR, widened: round > 1 ? radius > prevR : auto,
      picks: picks, note: note, exhausted: !picks.length,
      pool: cand.length + live.length, online: live.length, skipped: ranked.filter(function (x) { return x.blockers.length; }).length,
      outside: open.length - cand.length
    };
  }

  /* ---------- 接单概率（透明模型） ---------- */
  function acceptDetail(task, person, opts) {
    var e = evaluate(task, person, opts);
    return { p: e.chance, factors: e.factors, blockers: e.blockers, formula: 'p = 意愿 × 类型 × 报价 × 路程 × 时间（限制在 0.05–0.95；有硬性阻断时为 0）' };
  }
  function acceptChance(task, person, opts) { return evaluate(task, person, opts).chance; }

  // 模拟同学的婉拒说法（没有明显不合适的因子时，按种子挑一句）：只用于离线模拟，界面一律标「模拟」，不当作真人回复
  var DECLINE_SOFT = ['在赶作业，这次先不接', '临时有事，下次再帮', '刚回宿舍，想歇一会儿', '在排练，腾不开手', '室友约了一起自习'];
  function declineReason(it, task, seedKey) {
    var f = it.factors;
    var cands = [];
    if (f.fee < 1) cands.push([f.fee, '报价 ' + task.fee + ' 积分，比 TA 习惯的 ' + it.minFee + ' 积分低']);
    if (f.dist < 1) cands.push([f.dist, '全程约 ' + it.dist.route + ' 米，快到 TA 愿意走的上限 ' + it.maxDist + ' 米']);
    if (f.time < 1) cands.push([f.time, it.slot && it.slot.slack < 10 ? '时间太赶，怕送不到' : (it.slot ? it.slot.text.replace('有空', '才有空') + '，怕耽误' : '时间对不上')]);
    if (f.kind < 1) cands.push([f.kind + 0.05, '不常接' + task.kind]);
    cands.sort(function (a, b) { return a[0] - b[0]; });
    // 只有明显拉低概率的因子（< 0.8）才当作婉拒原因；否则如实说明是概率内的临时婉拒
    if (cands.length && cands[0][0] < 0.8) return cands[0][1];
    return DECLINE_SOFT[hash(seedKey) % DECLINE_SOFT.length] + '（接单概率 ' + Math.round(it.chance * 100) + '%）';
  }
  function acceptReason(it, task) {
    var pk = placeOf(task.pickup);
    var t = it.slot && it.slot.wait === 0 ? '现在就能出发' : (it.slot ? it.slot.text.replace('有空', '出发') : '');
    return (pk ? pk.name + '离 TA ' + it.dist.approach + ' 米，' : '') + t;
  }

  /* ---------- 模拟一次派单：逐轮问，直到有人接 ---------- */
  function simulate(task, people, opts, seed) {
    opts = opts || {};
    seed = seed == null ? 1 : seed;
    var maxR = Math.max(1, Math.floor(num(opts.maxRounds, MAX_ROUNDS)));
    var asked = [], rounds = [], winner = null, exhausted = false;
    var key = taskKey(task);
    for (var r = 1; r <= maxR && !winner; r++) {
      var pr = pickRound(task, people, opts, r, asked);
      if (!pr.picks.length) { exhausted = true; break; }
      var replies = pr.picks.map(function (it) {
        var roll = prng(hash(seed + '|' + key + '|' + it.id))();
        var ok = roll < it.chance;
        return assign({}, it, { roll: r2(roll), accepted: ok, chosen: false, reason: ok ? acceptReason(it, task) : declineReason(it, task, seed + '|' + key + '|' + it.id + '|why') });
      });
      replies.forEach(function (x) { asked.push(x.id); });
      var acc = replies.filter(function (x) { return x.accepted; });
      if (acc.length) {
        winner = acc[0]; winner.chosen = true;
        acc.slice(1).forEach(function (x) { x.reason += '（也愿意，已选总分更高的' + winner.name + '）'; });
      }
      rounds.push({
        round: r, radius: pr.radius, radiusText: pr.radiusText, widened: pr.widened, note: pr.note,
        pool: pr.pool, skipped: pr.skipped, asked: replies, acceptedId: winner ? winner.id : null
      });
    }
    if (!winner && !exhausted && rounds.length >= maxR) exhausted = false;
    var ranked = rank(task, people, assign({}, opts, { radius: FULL }));
    var maxPer = rounds.reduce(function (m, x) { return Math.max(m, x.asked.length); }, 0);
    var total = asked.length;
    return {
      task: task, seed: seed, rounds: rounds,
      accepted: winner ? winner.id : null, acceptedName: winner ? winner.name : null,
      roundsUsed: rounds.length, totalAsked: total, maxPerRound: maxPer, exhausted: exhausted,
      skipped: ranked.filter(function (x) { return x.blockers.length; }).map(function (x) { return { id: x.id, name: x.name, blockers: x.blockers, codes: x.blockerCodes }; }),
      summary: winner ? '第 ' + rounds.length + ' 轮' + winner.name + '接单 · 共问 ' + total + ' 位 · 每轮 ≤ ' + PER_ROUND + ' 位'
        : (rounds.length ? '问了 ' + rounds.length + ' 轮（' + total + ' 位）还没人接' : '没有符合条件的同学') + '，建议提高报价或放宽截止时间'
    };
  }

  /* ---------- 压测：随机生成 n 个虚构需求，看平均几轮有人接 ---------- */
  var KIND_MIX = [['带饭', 35], ['快递', 35], ['代取', 20], ['辅导', 10]];
  var KIND_SPEC = {
    '带饭': { pickups: ['canteen1', 'canteen2'], items: ['黄焖鸡米饭', '牛肉面', '麻辣烫', '鸡腿饭', '煎饼果子', '番茄炒蛋盖饭'], fee: [2, 4], budget: [10, 18] },
    '快递': { pickups: ['north_gate', 'south_gate'], items: ['小件快递', '一盒文具', '一箱书', '鞋盒快递', '耳机快递'], fee: [2, 5], budget: [0, 0] },
    '代取': { pickups: ['print_shop', 'library', 'teach_a'], items: ['打印好的论文', '图书馆预约的书', '落在教室的雨伞', '课程资料'], fee: [2, 4], budget: [0, 6] },
    '辅导': { pickups: ['library', 'teach_a'], items: ['高数作业答疑', '线代复习', '英语口语练习', '概率论错题讲解'], fee: [3, 6], budget: [0, 0] }
  };
  var DROPS = ['east_pickup', 'west_pickup'];
  var DROPS_PUBLIC = ['teach_a', 'library', 'gym'];

  function pickW(rnd, arr) {
    var tot = arr.reduce(function (s, x) { return s + x[1]; }, 0), v = rnd() * tot;
    for (var i = 0; i < arr.length; i++) { v -= arr[i][1]; if (v < 0) return arr[i][0]; }
    return arr[arr.length - 1][0];
  }
  function pick(rnd, arr) { return arr[Math.floor(rnd() * arr.length)]; }
  function intIn(rnd, a, b) { return a + Math.floor(rnd() * (b - a + 1)); }

  function makeRequests(n, seed, opts) {
    var rnd = prng(hash('bench|' + seed));
    var base = (opts && opts.baseClock != null) ? opts.baseClock : BASE_CLOCK;
    var out = [];
    for (var i = 0; i < n; i++) {
      var kind = pickW(rnd, KIND_MIX), sp = KIND_SPEC[kind];
      var req = pick(rnd, W.SEED || W.CLASSMATES);
      var pickup = pick(rnd, sp.pickups);
      var dropoff;
      if (kind === '辅导') dropoff = pickup;           // 辅导在约定地点见面
      else if (rnd() < 0.7) {                          // 多数送到离发起人最近的公共取餐点（不暴露宿舍号）
        dropoff = DROPS.slice().sort(function (a, b) { return W.dist(req.loc, W.PLACES[a]) - W.dist(req.loc, W.PLACES[b]); })[0];
      } else dropoff = pick(rnd, DROPS_PUBLIC.filter(function (d) { return d !== pickup; }));
      var now = pick(rnd, [0, 15, 30, 45, 60]);
      var deadline = now + pick(rnd, [40, 60, 90, 120]);
      var item = pick(rnd, sp.items);
      out.push({
        id: 'b' + seed + '-' + (i + 1), kind: kind, title: kind + ' · ' + item, item: item,
        pickup: pickup, dropoff: dropoff, deadlineMin: deadline, deadlineText: '今天 ' + clock(deadline, base) + ' 前',
        fee: intIn(rnd, sp.fee[0], sp.fee[1]), budget: intIn(rnd, sp.budget[0], sp.budget[1]),
        requester: req.id, note: '压测生成的虚构需求', now: now
      });
    }
    // 按发单时间先后排好：前面的单被接走后，接单人在送完之前都算「在忙」
    out.sort(function (a, b) { return a.now - b.now; });
    out.forEach(function (t, k) { t.id = 'b' + seed + '-' + (k + 1); });
    return out;
  }

  // 接单人从出发到送完回到宿舍都算在忙：[出发, 出发 + 完成用时 + 回程]
  function busyWindow(sim) {
    if (!sim || !sim.accepted) return null;
    var last = sim.rounds[sim.rounds.length - 1];
    var w = last.asked.filter(function (x) { return x.chosen; })[0];
    if (!w || !w.slot) return null;
    return { id: w.id, window: [w.slot.start, w.slot.start + w.jobMin + Math.ceil(w.dist.back / WALK)] };
  }
  function addBusy(busy, sim) {
    var b = busyWindow(sim); if (!b) return busy;
    busy[b.id] = (busy[b.id] || []).concat([b.window]);
    return busy;
  }

  function benchmark(n, seed, opts) {
    n = Math.max(1, Math.floor(num(n, 10)));
    seed = seed == null ? 1 : seed;
    opts = opts || {};
    var reqs = makeRequests(n, seed, opts);
    var busy = {};
    var maxR = Math.max(1, Math.floor(num(opts.maxRounds, MAX_ROUNDS)));
    var rows = reqs.map(function (t) {
      var o = assign({}, opts, { now: t.now, busy: busy });
      var s = simulate(t, null, o, seed);
      addBusy(busy, s);
      return {
        task: t, roundsUsed: s.roundsUsed, accepted: s.accepted, acceptedName: s.acceptedName,
        // 从严计分：没人接的单按最多轮数计入平均
        countedRounds: s.accepted ? s.roundsUsed : maxR,
        asked: s.totalAsked, perRound: s.rounds.map(function (r) { return r.asked.length; }),
        radii: s.rounds.map(function (r) { return r.radiusText; }), skipped: s.skipped.length,
        busySkipped: s.skipped.filter(function (x) { return x.codes.indexOf('busy') >= 0; }).length,
        rounds: s.rounds, summary: s.summary
      };
    });
    var sum = rows.reduce(function (a, r) { return a + r.countedRounds; }, 0);
    var ok = rows.filter(function (r) { return r.accepted; });
    var hist = {};
    rows.forEach(function (r) { var k = r.accepted ? r.roundsUsed : 'none'; hist[k] = (hist[k] || 0) + 1; });
    return {
      seed: seed, n: n, requests: rows,
      avgRounds: r2(sum / rows.length),
      maxRounds: rows.reduce(function (m, r) { return Math.max(m, r.roundsUsed); }, 0),
      maxPerRound: rows.reduce(function (m, r) { return Math.max(m, Math.max.apply(null, r.perRound.concat([0]))); }, 0),
      allAccepted: ok.length === rows.length, acceptedCount: ok.length,
      within3: rows.filter(function (r) { return r.accepted && r.roundsUsed <= 3; }).length,
      avgAsked: r2(rows.reduce(function (a, r) { return a + r.asked; }, 0) / rows.length),
      hist: hist
    };
  }

  /* ---------- 压测记录（Markdown，供 docs/15-match/压测记录.md） ---------- */
  function report(seeds, n, opts) {
    seeds = seeds && seeds.length ? seeds : [1, 2, 3];
    n = n || 10;
    opts = opts || {};
    var hasCredit = opts.credit && Object.keys(opts.credit).length;
    var L = [];
    L.push('# 压测记录（由代码生成）');
    L.push('');
    L.push('> 生成命令：`node src/core/matching.js report ' + seeds.join(' ') + '`。数据全部为虚构同学（world.js），金额单位为积分（沙盒）。');
    L.push('> 同一种子结果完全可复现；接单与否按 `acceptChance` 的概率掷确定性伪随机数，不做任何人为干预。');
    L.push('');
    L.push('参数：权重 距离 ' + WEIGHTS.distance + ' / 时间 ' + WEIGHTS.time + ' / 意愿 ' + WEIGHTS.willingness + ' / 信用 ' + WEIGHTS.credit +
      '；半径 ' + RADII.map(radiusText).join(' → ') + '；每轮最多 ' + PER_ROUND + ' 位；最多 ' + MAX_ROUNDS + ' 轮；' +
      (hasCredit ? '信用分取自 #14 `TTCredit.scoreMap(dataset().orders)`（虚构模拟数据，与实验室「10 单压测」页一致）。' : '信用分缺省 ' + DEFAULT_CREDIT + '。'));
    L.push('');
    L.push('规则：10 个虚构需求按发单时间先后派；接了单的人从出发到送完回宿舍都算「在忙」，后面的单不会派给 TA；没人接的单按 ' + MAX_ROUNDS + ' 轮从严计入平均。');
    L.push('');
    var all = [];
    seeds.forEach(function (sd) {
      var b = benchmark(n, sd, opts);
      all.push(b);
      L.push('## 种子 ' + sd + ' · 平均 ' + b.avgRounds + ' 轮 · 每轮最多 ' + b.maxPerRound + ' 人 · 成交 ' + b.acceptedCount + '/' + b.n);
      L.push('');
      L.push('| # | 发单 | 需求 | 取件 → 送达 | 截止 | 跑腿费 | 轮数 | 每轮人数 | 半径 | 谁接 |');
      L.push('|---|---|---|---|---|---|---|---|---|---|');
      b.requests.forEach(function (r, i) {
        var t = r.task;
        L.push('| ' + (i + 1) + ' | ' + clock(t.now) + ' | ' + t.title + ' | ' + W.PLACES[t.pickup].name + ' → ' + W.PLACES[t.dropoff].name + ' | ' + clock(t.deadlineMin) + ' 前 | ' + t.fee + ' 积分 | ' +
          r.roundsUsed + ' | ' + r.perRound.join(' / ') + ' | ' + r.radii.join(' → ') + ' | ' + (r.acceptedName || '无人接') + ' |');
      });
      L.push('');
    });
    var avg = r2(all.reduce(function (a, b) { return a + b.avgRounds; }, 0) / all.length);
    L.push('## 汇总');
    L.push('');
    L.push('| 种子 | 平均轮数 | 最多轮数 | 每轮最多人数 | 成交 | 3 轮内成交 | 平均问几人 |');
    L.push('|---|---|---|---|---|---|---|');
    all.forEach(function (b) { L.push('| ' + b.seed + ' | ' + b.avgRounds + ' | ' + b.maxRounds + ' | ' + b.maxPerRound + ' | ' + b.acceptedCount + '/' + b.n + ' | ' + b.within3 + '/' + b.n + ' | ' + b.avgAsked + ' |'); });
    L.push('');
    L.push('三组平均 **' + avg + ' 轮**（要求 ≤ 3），所有轮次问的人数 ≤ ' + Math.max.apply(null, all.map(function (b) { return b.maxPerRound; })) + '（要求 ≤ 3）。');
    // 更大范围的稳定性（不展开明细）
    var many = [], worst = 0, worstSeed = null;
    var over = 0, maxPer = 0, fails = 0;
    for (var s = 1; s <= 200; s++) {
      var bb = benchmark(n, s, opts); many.push(bb.avgRounds);
      if (bb.avgRounds > worst) { worst = bb.avgRounds; worstSeed = s; }
      if (bb.avgRounds > 3) over++;
      maxPer = Math.max(maxPer, bb.maxPerRound); fails += bb.n - bb.acceptedCount;
    }
    var mean = r2(many.reduce(function (a, b) { return a + b; }, 0) / many.length);
    L.push('');
    L.push('稳定性：种子 1–200 各跑 10 单（共 ' + (200 * n) + ' 单），平均轮数的均值 ' + mean + '，最差一组（种子 ' + worstSeed + '）' + worst + ' 轮，平均超过 3 轮的组数 ' + over + '；任何一轮最多问 ' + maxPer + ' 位；无人接 ' + fails + ' 单（多为路程超出所有人上限的远距离单或只有 4 人会的辅导单），已按 ' + MAX_ROUNDS + ' 轮计入。');
    L.push('');
    return L.join('\n');
  }

  var api = {
    WEIGHTS: WEIGHTS, PART_LABEL: PART_LABEL, RADII: RADII, PER_ROUND: PER_ROUND, MAX_ROUNDS: MAX_ROUNDS, PARAMS: PARAMS,
    rank: rank, pickRound: pickRound, simulate: simulate, benchmark: benchmark,
    acceptChance: acceptChance, acceptDetail: acceptDetail, evaluate: evaluate,
    makeRequests: makeRequests, report: report, busyWindow: busyWindow, addBusy: addBusy, timeBase: timeBase,
    clock: clock, radiusText: radiusText, placeOf: placeOf, prng: prng, hash: hash
  };

  // 命令行：node src/core/matching.js report 1 2 3
  if (typeof module === 'object' && module.exports && typeof require === 'function' && require.main === module) {
    var argv = process.argv.slice(2);
    var cliOpts = {};
    try { var C = require('./credit.js'); if (C && C.scoreMap && C.dataset) cliOpts.credit = C.scoreMap(C.dataset().orders); } catch (e) { cliOpts = {}; }
    if (argv[0] === 'report') process.stdout.write(report(argv.slice(1).map(Number).filter(function (x) { return isFinite(x); }), 10, cliOpts) + '\n');
    else {
      var b = benchmark(10, Number(argv[0] || 1), cliOpts);
      console.log('seed', b.seed, 'avgRounds', b.avgRounds, 'maxPerRound', b.maxPerRound, 'accepted', b.acceptedCount + '/' + b.n);
      b.requests.forEach(function (r) { console.log(' ', r.task.title, r.task.pickup + '→' + r.task.dropoff, 'fee', r.task.fee, '|', r.summary); });
    }
  }
  return api;
});
