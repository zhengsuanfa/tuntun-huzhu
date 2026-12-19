/* 豚豚 · 示例句子 + 规则版「一句话 → 任务卡」（只用于测试数据，不参与产品里的任何判断）
   产品运行时只用到 EXAMPLES（发单页的示例句子、演示台「模拟同学发单」说的那句话）；
   主人说的每一句话都由 SAIG 的 /api/ai/tt-understand 理解，服务端和页面都不调用这里的 parse() / normalize()。
   parse() / normalize() 只给单元测试（tests/*.test.js）和本地模拟模型（scripts/mock-llm/，npm run dev:mock）造确定性的任务卡。
   输出 task：{ kind, title, item, pickup, dropoff, deadlineMin, deadlineText, fee, budget, note }
   约束：交接地点只能是校园公共地点（不会送到宿舍门口）；金额一律按虚拟积分；单笔（跑腿费+代垫）≤ 50 积分 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./world.js'));
  else root.TTParse = factory(root.TTWorld);
})(typeof self !== 'undefined' ? self : this, function (W) {
  'use strict';

  var CN = { '零': 0, '〇': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };
  function cnNum(t) {
    if (t == null) return NaN;
    t = String(t);
    if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
    if (t === '半') return 0.5;
    var m = /^([一二两三四五六七八九])?十([一二三四五六七八九])?$/.exec(t);
    if (m) return (m[1] ? CN[m[1]] : 1) * 10 + (m[2] ? CN[m[2]] : 0);
    if (t.length === 1 && CN[t] != null) return CN[t];
    return NaN;
  }
  var NUM = '(\\d+(?:\\.\\d+)?|[一二两三四五六七八九十]+)';

  var KINDS = [
    ['带饭', /(带饭|带份|带一份|带个|饭|餐|外卖|奶茶|咖啡|早餐|午饭|晚饭|夜宵|食堂|面|粥|饺子|麻辣烫)/],
    ['快递', /(快递|包裹|驿站|取件|菜鸟|件)/],
    ['辅导', /(辅导|讲题|教我|答疑|补习)/],
    ['代取', /(代取|取|拿|打印|文件|资料|钥匙)/]
  ];
  var DEFAULT_FEE = { '带饭': 3, '快递': 2, '代取': 3, '辅导': 10 };
  var DEFAULT_BUDGET = { '带饭': 15, '快递': 0, '代取': 0, '辅导': 0 };
  var DEFAULT_PICKUP = { '带饭': 'canteen1', '快递': 'north_gate', '代取': 'print_shop', '辅导': 'library' };

  var ALIASES = [
    ['canteen1', /(一食堂|第一食堂|一餐)/], ['canteen2', /(二食堂|第二食堂|二餐)/],
    ['north_gate', /(北门驿站|北门|菜鸟驿站|驿站)/], ['south_gate', /(南门驿站|南门)/],
    ['library', /(图书馆)/], ['teach_a', /(教学楼|A ?楼|教室)/], ['gym', /(体育馆|操场)/], ['print_shop', /(打印店|打印)/],
    ['east_pickup', /(东区公共取餐点|东区取餐点|东区)/], ['west_pickup', /(西区公共取餐点|西区取餐点|西区)/]
  ];
  // 楼栋 → 最近的公共交接点（不送宿舍门口）
  function nearestPickup(x, y) {
    var best = null, bd = 1e9;
    ['east_pickup', 'west_pickup', 'north_gate', 'south_gate'].forEach(function (id) {
      var p = W.PLACES[id], d = Math.hypot(p.x - x, p.y - y);
      if (d < bd) { bd = d; best = id; }
    });
    return best;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function hhmm(d) { return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }

  function parseTime(text, now) {
    var d = new Date(now);
    var m = new RegExp(NUM + '\\s*(分钟|小时|个小时|个钟头)\\s*(内|以内|之内|后)?').exec(text);
    if (/半(个)?小时/.test(text)) return { min: 30 };
    if (m) { var n = cnNum(m[1]); if (!isNaN(n)) return { min: /小时|钟头/.test(m[2]) ? Math.round(n * 60) : Math.round(n) }; }
    var t = /(早上|上午|中午|下午|傍晚|晚上|今晚)?\s*(\d{1,2}|[一二两三四五六七八九十]+)\s*(?:[:：点])\s*(\d{1,2}|半|[一二三四五]十(?:[一二三四五六七八九])?)?\s*(分)?\s*(前|之前|以前|左右)?/.exec(text);
    if (t) {
      var h = cnNum(t[2]); var mm = t[3] ? (t[3] === '半' ? 30 : cnNum(t[3])) : 0;
      if (!isNaN(h)) {
        if ((/下午|傍晚|晚上|今晚/.test(t[1] || '') && h < 12) || (!t[1] && h >= 1 && h <= 6)) h += 12;
        var target = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, isNaN(mm) ? 0 : mm, 0);
        var diff = Math.round((target - d) / 60000);
        if (diff > 0) return { min: diff, at: target };
        return { min: 60, past: true };
      }
    }
    if (/马上|尽快|现在|立刻/.test(text)) return { min: 30 };
    return null;
  }

  function parse(text, now) {
    now = now || Date.now();
    var raw = String(text || '').trim();
    var notes = [], missing = [];
    if (!raw) return { ok: false, error: '先说说需要帮什么忙吧' };
    if (raw.length > 120) raw = raw.slice(0, 120);
    if (/(¥|￥|人民币|元|块钱|微信支付|支付宝|转账|红包|收款码|充值|提现)/.test(raw)) notes.push('沙盒里只用虚拟积分，金额已按积分处理，不涉及真实支付');

    // 先去掉地点名再判断类型和物品（避免「取餐点」「打印店」干扰）
    var bare = raw;
    ALIASES.forEach(function (a) { bare = bare.replace(new RegExp(a[1].source, 'g'), ' '); });
    bare = bare.replace(/([东西南北]区)\s*(\d+|[一二三四五六七八九十]+)\s*(栋|号楼|幢)(楼下)?|研究生公寓/g, ' ');
    var kind = null;
    for (var i = 0; i < KINDS.length; i++) if (KINDS[i][1].test(bare)) { kind = KINDS[i][0]; break; }
    if (!kind) { kind = '代取'; missing.push('kind'); }

    var found = [];
    ALIASES.forEach(function (a) { var m = a[1].exec(raw); if (m) found.push({ id: a[0], at: m.index, len: m[0].length }); });
    found.sort(function (a, b) { return a.at - b.at; });
    var pickup = null, dropoff = null;
    // 「送到/带到/放到 X」→ 交接点；其余第一个地点 → 取件点
    var toM = /(送到|带到|放到|送去|拿到|交到|到)\s*([^，,。；;\s]{1,12})/.exec(raw);
    found.forEach(function (f) {
      var inTo = toM && f.at >= toM.index && f.at < toM.index + toM[0].length;
      if (inTo && !dropoff) dropoff = f.id; else if (!pickup && f.id !== dropoff) pickup = f.id;
    });
    var bm = /([东西南北]区)\s*(\d+|[一二三四五六七八九十]+)\s*(栋|号楼|幢)|研究生公寓/.exec(raw);
    if (bm) {
      var bname = bm[0] === '研究生公寓' ? '研究生公寓' : bm[1] + ' ' + cnNum(bm[2]) + ' 栋';
      var b = W.BUILDINGS[bname];
      if (b) { var np = nearestPickup(b.x, b.y); if (!dropoff || /^(east|west)_pickup$/.test(dropoff)) dropoff = np; notes.push('不送宿舍门口：改在离' + bname + '最近的' + W.PLACES[np].name + '交接'); }
    }
    if (/宿舍|寝室|房间|门口/.test(raw) && !bm) notes.push('宿舍号属于隐私：交接改在公共取餐点');
    if (!pickup) { pickup = DEFAULT_PICKUP[kind]; if (kind !== '带饭' || !/食堂/.test(raw)) missing.push('pickup'); }
    if (!dropoff) { dropoff = 'east_pickup'; missing.push('dropoff'); }
    if (pickup === dropoff) dropoff = pickup === 'east_pickup' ? 'west_pickup' : 'east_pickup';

    var item = '';
    var im = /(带|买|取|拿|打印)(?:一下|一|1)?(?:份|个|杯|碗|盒|件|下)?\s*([^，,。；;\s到送前后的吗呢吧]{1,8}?)(?=(到|送|，|,|。|$|\s|回|给|帮|吗|呢|吧))/.exec(bare);
    if (im && im[2] && !/^(快递|包裹|饭|个)$/.test(im[2])) item = im[2];
    if (!item) item = kind === '带饭' ? '晚饭' : kind === '快递' ? '快递包裹' : kind === '辅导' ? '课程答疑' : '物品';
    item = item.replace(/^(我的|一下)/, '');

    var tm = parseTime(raw, now), deadlineMin = 60, deadlineText;
    if (tm) {
      deadlineMin = Math.max(15, Math.min(720, tm.min));
      if (tm.past) notes.push('这个时间已经过了，先按 1 小时内处理');
      if (tm.min > 720) notes.push('超过 12 小时的需求先按 12 小时内处理');
    } else missing.push('time');
    // 主人说了具体时刻（如「六点半前」）就照原样显示，不按分钟倒推（倒推会因秒数显示成 18:29）
    var dl = tm && tm.at && deadlineMin === tm.min ? tm.at : new Date(now + deadlineMin * 60000);
    deadlineText = '今天 ' + hhmm(dl) + ' 前';

    var fee = null, budget = null;
    var fm = new RegExp('(跑腿费|辛苦费|小费|给)\\s*' + NUM + '\\s*(积分|个积分|分|块|元)?').exec(raw)
      || new RegExp(NUM + '\\s*(?:个)?积分\\s*(跑腿|辛苦|小费)').exec(raw);
    if (fm) fee = cnNum(fm[2] || fm[1]);
    var bmm = new RegExp('(餐费|饭钱|预算|不超过|以内)\\s*' + NUM).exec(raw) || new RegExp(NUM + '\\s*(积分|块|元)?\\s*(以内|左右的)').exec(raw);
    if (bmm) budget = cnNum(bmm[2] || bmm[1]);
    if (fee == null || isNaN(fee)) { fee = DEFAULT_FEE[kind]; missing.push('fee'); }
    if (budget == null || isNaN(budget)) budget = DEFAULT_BUDGET[kind];
    fee = Math.max(0.5, Math.min(50, Math.round(fee * 100) / 100));
    budget = Math.max(0, Math.round(budget * 100) / 100);
    if (fee + budget > 50) { budget = Math.max(0, 50 - fee); notes.push('单笔上限 50 积分，代垫费用已调整为 ' + budget + ' 积分'); }

    var hr = dl.getHours();
    var meal = /奶茶|咖啡|饮料|果茶|豆浆/.test(raw) ? '饮品' : /早/.test(raw) || hr < 10 ? '早饭' : /午/.test(raw) || hr < 14 ? '午饭' : /夜宵/.test(raw) || hr >= 21 ? '夜宵' : '晚饭';
    var title = { '带饭': meal + '代带', '快递': '快递代取', '代取': '物品代取', '辅导': '学习答疑' }[kind];
    return {
      ok: true,
      task: { kind: kind, title: title, item: item, pickup: pickup, dropoff: dropoff, deadlineMin: deadlineMin, deadlineText: deadlineText, fee: fee, budget: budget, note: '' },
      missing: missing, notes: notes, source: 'rules',
      given: { time: !!tm, fee: !!fm, budget: !!bmm }   // 主人原话里明确说了的数字（normalize 用它锁定模型输出）
    };
  }

  // 校验并补全模型给出的结构化结果（模型输出不可信：地点必须在地图内、金额受上限约束）。
  // 传入主人原话 raw 时：原话里明确说了的时间、跑腿费、代垫费一律以规则从原话解析的值为准
  // （模型不知道现在几点，常把「六点半前」估成「30 分钟内」；数字由代码定，模型只负责理解）。
  function normalize(t, now, raw) {
    if (!t || typeof t !== 'object') return null;
    var base = parse((t.item || '') + ' ' + (t.kind || ''), now).task;
    var out = {};
    out.kind = ['带饭', '快递', '代取', '辅导'].indexOf(t.kind) >= 0 ? t.kind : base.kind;
    out.title = String(t.title || base.title).slice(0, 12);
    out.item = String(t.item || base.item).slice(0, 16);
    var byName = function (v) { if (W.PLACES[v]) return v; var p = W.placeByName(v); return p ? p.id : null; };
    out.pickup = byName(t.pickup) || DEFAULT_PICKUP[out.kind];
    out.dropoff = byName(t.dropoff) || 'east_pickup';
    if (!/(pickup|gate)$/.test(out.dropoff) && W.PLACES[out.dropoff].kind !== '公共') out.dropoff = 'east_pickup';
    out.deadlineMin = Math.max(15, Math.min(720, Number(t.deadlineMin) || 60));
    var dl = new Date((now || Date.now()) + out.deadlineMin * 60000);
    out.deadlineText = '今天 ' + hhmm(dl) + ' 前';
    out.fee = Math.max(0.5, Math.min(50, Number(t.fee) || DEFAULT_FEE[out.kind]));
    out.budget = Math.max(0, Math.min(50 - out.fee, Number(t.budget) || 0));
    out.note = String(t.note || '').slice(0, 40);
    var said = raw ? parse(raw, now) : null;
    if (said && said.ok && said.given) {
      if (said.given.time) { out.deadlineMin = said.task.deadlineMin; out.deadlineText = said.task.deadlineText; }
      if (said.given.fee) out.fee = said.task.fee;
      if (said.given.budget) out.budget = Math.max(0, Math.min(50 - out.fee, said.task.budget));
    }
    return out;
  }

  var EXAMPLES = [
    '帮我从一食堂带份鸡腿饭到东区，六点半前，跑腿费3积分，餐费15以内',
    '北门驿站有个快递，帮我取到东区取餐点，一小时内，给2积分',
    '帮我去打印店拿一下资料送到图书馆，半小时内，辛苦费4积分'
  ];

  return { parse: parse, normalize: normalize, EXAMPLES: EXAMPLES, cnNum: cnNum };
});
