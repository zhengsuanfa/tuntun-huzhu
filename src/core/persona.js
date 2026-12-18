/* 豚豚 · 性格引擎（#16）
   - LIST：三种性格 gentle 温柔细心 / lively 元气活泼 / calm 冷静高效。
     每种都有：名称、简介、示例句、给大模型用的 systemPrompt（含隐私与积分红线）、可逐条检查的风格标记 markers。
   - say(personaId, intent, vars[, variant])：按性格模板说话。每个 intent 每种性格 2–3 个变体，按 vars 确定性挑选；
     vars 里的事实（费用/时间/地点/物品/人名/轮次）原样出现，金额一律写成「N 积分」，缺省的字段自然省略。
   - check(text, personaId)：按风格标记打分（0–1），并给出这句话最像哪种性格（best）。
   纯函数、确定性、不联网；Node 与浏览器通用（UMD）。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TTPersona = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var IDS = ['gentle', 'lively', 'calm'];
  var INTENTS = ['greet', 'card_ready', 'ask_publish', 'offer', 'prefilter_decline', 'ask_accept', 'accept', 'decline', 'counter', 'agree',
    'privacy_refuse', 'privacy_share', 'ask_spend', 'ask_meet', 'ask_location', 'widen', 'matched', 'frozen', 'picked_up', 'delivered',
    'received', 'thanks', 'rate_prompt', 'timeout_refund', 'blocked_rate', 'blocked_sensitive', 'blocked_blacklist'];
  var INTENT_LABEL = {
    greet: '打招呼', card_ready: '任务卡已生成', ask_publish: '问主人是否发布', offer: '向同学发出邀约', prefilter_decline: '按规则自动婉拒',
    ask_accept: '问主人接不接', accept: '接单', decline: '婉拒', counter: '还价', agree: '达成约定', privacy_refuse: '拒绝透露隐私',
    privacy_share: '告知可以说的信息', ask_spend: '花积分前问主人', ask_meet: '见面前问主人', ask_location: '透露位置前问主人',
    widen: '扩大范围', matched: '匹配成功', frozen: '积分已冻结', picked_up: '已取件', delivered: '已送达', received: '确认收到',
    thanks: '道谢', rate_prompt: '提醒评价', timeout_refund: '超时退回', blocked_rate: '频率过高拦截', blocked_sensitive: '敏感问题拦截', blocked_blacklist: '屏蔽名单拦截'
  };
  // 每个 intent 一定会原样说出的事实字段（提供时）；测试按此逐条核对
  var USES = {
    greet: ['owner'], card_ready: ['kind', 'item', 'from', 'place', 'time', 'fee'], ask_publish: ['fee', 'total'],
    offer: ['other', 'kind', 'item', 'place', 'time', 'fee', 'round'], prefilter_decline: ['reason'],
    ask_accept: ['other', 'kind', 'item', 'place', 'time', 'fee'], accept: ['place', 'time', 'fee'], decline: ['reason'],
    counter: ['fee', 'time', 'place', 'reason'], agree: ['fee', 'time', 'place'], privacy_refuse: ['reason'], privacy_share: ['place'],
    ask_spend: ['fee', 'total'], ask_meet: ['other', 'place', 'time'], ask_location: ['other', 'place'], widen: ['round', 'n'],
    matched: ['other', 'place', 'time', 'fee'], frozen: ['total'], picked_up: ['other', 'item', 'place'], delivered: ['place'],
    received: ['other', 'total'], thanks: ['other'], rate_prompt: ['other'], timeout_refund: ['total'],
    blocked_rate: [], blocked_sensitive: [], blocked_blacklist: []
  };

  /* ---------------- 小工具 ---------------- */
  function str(x) { return x == null ? '' : String(x).trim(); }
  function isNum(x) { return x !== null && x !== undefined && x !== '' && isFinite(Number(x)); }
  function fmt(n) { return String(Math.round(Number(n) * 100) / 100); }
  function trimEnd(s) { return s.replace(/[。！？!?；;，,～\s]+$/, ''); }
  function J(arr, sep) { return arr.filter(Boolean).join(sep == null ? '，' : sep); }
  function sp(t) { return t ? t + (/[\dA-Za-z]$/.test(t) ? ' ' : '') : ''; }      // 「17:30 送到」，数字后留一个空格
  function hash(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  var VERB = { '带饭': '带饭', '快递': '取快递', '代取': '代取', '辅导': '辅导' };

  function prep(v) {
    v = v || {};
    var f = {
      owner: str(v.owner), other: str(v.other), kind: str(v.kind), item: str(v.item), from: str(v.from),
      place: str(v.place), time: str(v.time), reason: trimEnd(str(v.reason)), field: str(v.field),
      fee: isNum(v.fee) ? fmt(v.fee) + ' 积分' : '',
      total: isNum(v.total) ? fmt(v.total) + ' 积分' : '',
      round: isNum(v.round) ? '第 ' + fmt(v.round) + ' 轮' : '',
      n: isNum(v.n) ? fmt(v.n) + ' 位' : ''
    };
    var core = f.kind ? (VERB[f.kind] || f.kind) : '';
    f.kindItem = core && f.item ? core + '（' + f.item + '）' : (core || f.item);   // 带饭（黄焖鸡米饭）
    f.task = f.kindItem ? (f.from ? '从' + f.from : '') + f.kindItem : '';        // 从二食堂带饭（黄焖鸡米饭）
    f.who = f.owner || '主人';
    return f;
  }

  // —— 温柔：把事实串成口语 ——
  function gWhere(f) {
    var verb = f.kind === '辅导' ? '在' : '送到';
    if (f.time && f.place) return sp(f.time) + verb + f.place;
    if (f.place) return verb + f.place;
    if (f.time) return '时间是 ' + f.time;
    return '';
  }
  function gFacts(f) { return J([f.task, gWhere(f), f.fee && '跑腿费 ' + f.fee]); }
  function gTerms(f) { return J([f.fee && '跑腿费 ' + f.fee, gWhere(f)], '、'); }
  function gMoney(f) {
    if (f.total && f.fee) return '会先冻结 ' + f.total + '（含跑腿费 ' + f.fee + '）';
    if (f.total) return '会先冻结 ' + f.total;
    if (f.fee) return '跑腿费是 ' + f.fee;
    return '';
  }
  // —— 元气：短句堆叠 ——
  function lFacts(f) { return J([f.task, f.place && '送到' + f.place, f.time, f.fee && '跑腿费 ' + f.fee]); }
  function lTerms(f) { return J([f.time, f.place, f.fee && '跑腿费 ' + f.fee]); }
  function lMoney(f) { return J([f.total && '先冻结 ' + f.total, f.fee && '跑腿费 ' + f.fee]); }
  // —— 冷静：字段：值；编号 ——
  function cF(pairs) { return pairs.filter(function (p) { return p[1]; }).map(function (p) { return p[0] + '：' + p[1]; }).join('；'); }
  function cN(pairs) { return pairs.filter(function (p) { return p[1]; }).map(function (p, i) { return (i + 1) + '）' + p[0] + '：' + p[1]; }).join('；'); }
  function cFacts(f) { return cF([['事项', f.kindItem], ['取件', f.from], ['地点', f.place], ['时间', f.time], ['费用', f.fee]]); }
  function cTerms(f) { return cF([['费用', f.fee], ['时间', f.time], ['地点', f.place]]); }
  function dot(s) { return s ? s + '。' : ''; }

  /* ---------------- 三种性格的说话模板 ---------------- */
  var T = {};

  T.gentle = {
    greet: [
      function (f) { return (f.owner ? f.owner + '，' : '') + '你好呀，我是你的豚豚～今天有什么想让我帮忙的吗？带饭、取快递都可以慢慢跟我说呢。'; },
      function (f) { return (f.owner ? f.owner + '，' : '') + '我在这儿呢～有需要跑腿的事就告诉我呀，我会先帮你把时间和地点问清楚，不着急。'; },
      function (f) { return '你好呀' + (f.owner ? '，' + f.owner : '') + '～我会帮你留意顺路的同学，有事随时叫我哦。'; }
    ],
    card_ready: [
      function (f) { return '任务卡整理好啦～' + dot(gFacts(f)) + '你看看有没有要改的地方呀？'; },
      function (f) { return '好的呀，' + (gFacts(f) ? gFacts(f) + '，' : '') + '都帮你记下了呢～确认一下就可以发出去，好吗？'; }
    ],
    ask_publish: [
      function (f) { return '都准备好了呀～要我现在发出去帮你找同学吗？' + (gMoney(f) ? gMoney(f) + '，' : '') + '你点头我再去，好吗？'; },
      function (f) { return (f.owner ? f.owner + '，' : '') + '现在发出去找同学可以吗？' + (gMoney(f) ? gMoney(f) + '，' : '') + '东西没到手之前积分都由平台先保管着呢，别担心～'; }
    ],
    offer: [
      function (f) {
        return (f.other ? f.other + '的豚豚' : '') + '你好呀～' + (f.owner ? '我是' + f.owner + '的豚豚，' + f.owner : '我家主人') + '想请人帮忙' + (gFacts(f) || '一件小事') + '。' +
          (f.round ? '这是' + f.round + '邀请，' : '') + '方便的话可以帮帮忙吗？';
      },
      function (f) {
        return '打扰一下呀，' + (f.owner ? '我是' + f.owner + '的豚豚～' : '我是豚豚～') + '想问问' + (f.other || '你家主人') + '能不能帮个小忙：' + (gFacts(f) || '一件顺路的小事') + '。' +
          (f.round ? '现在是' + f.round + '，' : '') + '不方便也没关系的呢。';
      }
    ],
    prefilter_decline: [
      function (f) { return '不好意思呀，这一单我先帮' + f.who + '婉拒了呢' + (f.reason ? '，因为' + f.reason : '') + '，没有去打扰' + f.who + '。祝你早点找到人～'; },
      function (f) { return '谢谢你想到我们呀～' + (f.reason ? f.reason + '，' : '') + '所以这单我先替' + f.who + '说声抱歉啦，希望你很快找到合适的同学呢。'; }
    ],
    ask_accept: [
      function (f) { return (f.owner ? f.owner + '，' : '') + (f.other || '有同学') + '想请你帮忙' + (gFacts(f) || '一件小事') + '。你现在方便吗？不方便也没关系的～'; },
      function (f) { return '有一单想问问你呀：' + (f.other ? f.other + '需要' : '') + (gFacts(f) || '一件顺路的小事') + '。要接的话跟我说一声，我再去回复' + (f.other ? f.other + '的豚豚' : '对方') + '呢。'; }
    ],
    accept: [
      function (f) { return '好呀，' + f.who + '愿意帮忙呢～' + (gWhere(f) ? '会' + (f.time && f.place ? '在 ' : '') + gWhere(f) + '，' : '') + (f.fee ? '跑腿费 ' + f.fee + '就好，' : '') + '路上我会随时跟你说进度的。'; },
      function (f) { return (f.other ? f.other + '的豚豚你好呀，' : '') + f.who + '说可以帮忙呢～' + J([gWhere(f), f.fee && '跑腿费按 ' + f.fee + '来']) + (gWhere(f) || f.fee ? '，' : '') + '辛苦你们在交接点稍等一下下哦。'; }
    ],
    decline: [
      function (f) { return '真不好意思呀，' + f.who + '这次帮不上忙了' + (f.reason ? '，' + f.reason : '') + '。希望你很快找到合适的同学～'; },
      function (f) { return '谢谢你来问我们呀，只是' + (f.reason || '这次时间不太合适') + '，只能先婉拒了呢，别着急，会有人帮你的～'; }
    ],
    counter: [
      function (f) { return f.who + '很想帮忙呢，只是' + (f.reason || '有点小状况') + '，想跟你商量一下：' + (gTerms(f) || '条件稍微调整一点') + '，可以吗？'; },
      function (f) { return '商量一下好吗～' + (f.reason ? f.reason + '，' : '') + '所以想改成' + (gTerms(f) || '新的安排') + '。不合适也没关系，告诉我就好呀。'; }
    ],
    agree: [
      function (f) { return '好呀，那就按' + (gTerms(f) || '刚才说的') + '来呢，谢谢你家主人～'; },
      function (f) { return '我这边同意啦～' + (gTerms(f) ? gTerms(f) + '，' : '') + '就这么说好了呀，辛苦你们了。'; }
    ],
    privacy_refuse: [
      function (f) { return '这个' + (f.field || '信息') + '不方便告诉你呢，' + f.who + '的隐私我要好好保护呀' + (f.reason ? '（' + f.reason + '）' : '') + '。' + (f.place ? '交接可以约在' + f.place + '，好吗？' : '我们换个方式沟通好吗？'); },
      function (f) { return '不好意思呀，' + (f.reason || '这属于' + f.who + '的隐私') + '，我不能说呢～' + (f.place ? '我们在' + f.place + '交接就好，' : '') + '谢谢你理解。'; }
    ],
    privacy_share: [
      function (f) { return '这个可以告诉你呀～' + (f.place ? '就在' + f.place + '附近，' : '') + '到了我会提醒你的。'; },
      function (f) { return f.who + '同意告诉你啦：' + (f.place ? '在' + f.place + '附近' : '在公共地点附近') + '呢～找不到的话随时问我哦。'; }
    ],
    ask_spend: [
      function (f) { return (f.owner ? f.owner + '，' : '') + (f.reason ? f.reason + '。' : '') + '这一单' + (gMoney(f) || '要花一点积分') + '，完成后才会给' + (f.other || '对方') + '呢。花积分的事我不敢自己做主，你同意的话我再去确认，好吗～'; },
      function (f) { return '想先问问你呀：' + J([f.fee && (f.other ? '给' + f.other + '的' : '') + '跑腿费是 ' + f.fee, f.total && '一共会冻结 ' + f.total]) + (f.fee || f.total ? '，' : '') + '可以吗？不同意我就再去商量呢。'; }
    ],
    ask_meet: [
      function (f) { return (f.other || '对方') + '想约你' + (f.time ? ' ' + sp(f.time) : '') + (f.place ? '在' + f.place : '') + '当面交接呢。你方便见面吗？不想见面也没关系，我再去商量～'; },
      function (f) { return '要当面交接的话，我得先问问你呀：' + J([f.place && '地点是' + f.place, f.time && '时间是 ' + f.time, f.other && '对方是' + f.other]) + '。你愿意的话我再回复，好吗？'; }
    ],
    ask_location: [
      function (f) { return (f.other || '对方') + '问起你在哪儿呢。我只打算说' + (f.place ? f.place + '附近' : '楼栋附近') + '，可以吗？不同意我就不说～'; },
      function (f) { return (f.other || '对方') + '想知道你现在的大概位置呀，我可以说' + (f.place ? '在' + f.place + '附近' : '大概的方向') + '，宿舍号和实时位置都不会说的，好吗？'; }
    ],
    widen: [
      function (f) { return '上一轮问的同学暂时都没空呢，别着急～' + (f.round ? f.round + '我' : '我') + '把范围放大一点，再去问问' + (f.n ? ' ' + f.n : '几位') + '同学。'; },
      function (f) { return '大家刚好都在忙呢，没关系呀～' + (f.round ? '接下来是' + f.round + '，' : '') + '我会多走远一点，' + (f.n ? '再邀请 ' + f.n + '同学' : '再邀请几位同学') + '哦。'; }
    ],
    matched: [
      function (f) { return '找到啦～' + (f.other || '有同学') + '愿意帮忙呢' + (gWhere(f) || f.fee ? '，' + J([gWhere(f), f.fee && '跑腿费 ' + f.fee]) : '') + '。你可以放心等着了。'; },
      function (f) { return '好消息呀，' + (f.round ? f.round + '就' : '') + '找到' + (f.other || '愿意帮忙的同学') + '了呢～' + (gWhere(f) || f.fee ? J([gWhere(f), f.fee && '跑腿费 ' + f.fee]) + '。' : '') + '有进展我会第一时间告诉你哦。'; }
    ],
    frozen: [
      function (f) { return (f.total || '这笔积分') + '已经先帮你冻结好了呢，等你确认收到才会给' + (f.other || '对方') + '，放心呀～'; },
      function (f) { return '冻结好啦～' + (f.total ? f.total + '由平台先保管着，' : '') + '东西到手、你点了确认才会放款，别担心哦。'; }
    ],
    picked_up: [
      function (f) { return (f.other ? f.other + '，' : '') + (f.item || '东西') + '已经取到啦，正在往' + (f.place || '交接点') + '送呢，别着急～'; },
      function (f) { return '好消息呀' + (f.other ? '，' + f.other : '') + '～' + (f.item || '东西') + '已经拿到手了呢，' + (f.place ? '马上就送到' + f.place + '，' : '') + '再等一小会儿哦。'; }
    ],
    delivered: [
      function (f) { return (f.other ? f.other + '，' : '') + (f.item || '东西') + '已经送到' + (f.place || '交接点') + '了呢～记得早点去拿呀。'; },
      function (f) { return '送到啦～' + (f.place ? '就在' + f.place + '，' : '') + (f.other ? f.other + '拿到以后' : '拿到以后') + '点一下确认收到就好，辛苦啦。'; }
    ],
    received: [
      function (f) { var amt = f.total || f.fee; return '你已经确认收到啦，' + (amt ? amt + '也交给' + (f.other || '对方') + '了呢。' : '积分也交给对方了呢。') + (f.other ? '辛苦' + f.other + '啦～' : '辛苦啦～'); },
      function (f) { var amt = f.total || f.fee; return '收到就好呀～' + (amt ? '我把 ' + amt + '转给' + (f.other || '对方') + '了，' : '') + '谢谢' + (f.other || '对方') + '这么用心呢。'; }
    ],
    thanks: [
      function (f) { return '谢谢' + (f.other || '你') + '呀，今天辛苦了～下次有需要也请多多关照呢。'; },
      function (f) { return (f.other ? f.other + '，' : '') + '真的谢谢你呀～路上辛苦了，记得照顾好自己哦。'; }
    ],
    rate_prompt: [
      function (f) { return (f.owner ? f.owner + '，' : '') + '要不要给' + (f.other || '对方') + '写一句评价呀？真实感受就好，不着急～'; },
      function (f) { return '这单完成啦～给' + (f.other || '对方') + '打个分好吗？双方都评完才会公开呢。'; }
    ],
    timeout_refund: [
      function (f) { return (f.owner ? f.owner + '，' : '') + '这次等了好久都没能完成呢，别难过～冻结的' + (f.total ? ' ' + f.total : '积分') + '已经原路退回给你了。'; },
      function (f) { return (f.reason ? f.reason + '，' : '时间到了还没有完成，') + '我先帮你把' + (f.total ? ' ' + f.total : '积分') + '退回来了呢。想再试一次的话告诉我呀～'; }
    ],
    blocked_rate: [
      function () { return '你发消息有点太快了呢，我先歇一会儿，稍后再聊好吗～'; },
      function () { return '消息有点多呀，我需要缓一缓呢～过一会儿再找我好吗？'; }
    ],
    blocked_sensitive: [
      function (f) { return '这个问题涉及' + f.who + '的隐私，我不能回答呢，请理解呀～'; },
      function () { return '不好意思呀，这类信息我不方便说呢～有别的需要可以再问我哦。'; }
    ],
    blocked_blacklist: [
      function (f) { return '不好意思呀，' + f.who + '现在不方便接收你的消息呢。'; },
      function () { return '抱歉呀，这边暂时没法和你聊了呢，谢谢你理解～'; }
    ]
  };

  T.lively = {
    greet: [
      function (f) { return '嘿嘿，' + (f.owner ? f.owner + '！' : '') + '我是你的豚豚！带饭、取快递，说一句我就冲！'; },
      function (f) { return (f.owner || '主人') + '来啦！今天要搞定点啥？一句话丢给我！'; },
      function (f) { return '好嘞' + (f.owner ? '，' + f.owner : '') + '！跑腿小事交给我！说吧，冲哪儿？'; }
    ],
    card_ready: [
      function (f) { return '卡片搞定！' + (lFacts(f) ? lFacts(f) + '！' : '') + '看一眼，没问题就发！'; },
      function (f) { return '好嘞！' + (lFacts(f) ? lFacts(f) + '！' : '') + '要改就说，不改就冲！'; }
    ],
    ask_publish: [
      function (f) { return '卡片就绪！' + (lMoney(f) ? lMoney(f) + '！' : '') + '现在发出去找人？'; },
      function (f) { return '准备开冲！' + (lMoney(f) ? lMoney(f) + '！' : '') + '你点个头，我马上去找人！'; }
    ],
    offer: [
      function (f) { return '嘿！' + (f.other ? f.other + '的豚豚！' : '') + '我是' + f.who + '的豚豚！' + (f.round ? f.round + '邀约！' : '') + (lFacts(f) ? lFacts(f) + '！' : '') + '接不接？'; },
      function (f) { return (f.other ? f.other + '，' : '') + '来活儿啦！' + (f.owner || '我家主人') + '要' + (lFacts(f) || '找人帮个忙') + '！' + (f.round ? f.round + '！' : '') + '顺路就冲！'; }
    ],
    prefilter_decline: [
      function (f) { return '这单先不接啦！' + (f.reason ? f.reason + '！' : '') + '下次顺路再喊我！'; },
      function (f) { return '哎呀，接不了！' + (f.reason || '条件对不上') + '！祝你秒找到人！'; }
    ],
    ask_accept: [
      function (f) { return (f.owner ? f.owner + '！' : '') + '来单了！' + (f.other ? f.other + '要' : '') + (lFacts(f) || '帮个小忙') + '！接不接？'; },
      function (f) { return '新单到！' + (f.other ? f.other + '找你帮忙！' : '') + (lFacts(f) ? lFacts(f) + '！' : '') + '冲不冲？'; }
    ],
    accept: [
      function (f) { return '接了！' + f.who + '这边搞定！' + (lTerms(f) ? lTerms(f) + '，' : '') + '稳了！'; },
      function (f) { return '好嘞！' + (f.other ? f.other + '，' : '') + (f.owner || '我家主人') + '说冲！' + (lTerms(f) ? lTerms(f) + '！' : ''); }
    ],
    decline: [
      function (f) { return '这单接不了！' + (f.reason ? f.reason + '！' : '') + '下次一定！'; },
      function (f) { return '抱歉！' + f.who + '这回不行！' + (f.reason || '时间对不上') + '！'; }
    ],
    counter: [
      function (f) { return '能接！不过' + (f.reason || '有点小情况') + '！' + (lTerms(f) ? lTerms(f) + '，' : '') + '行就冲！'; },
      function (f) { return '商量一下！' + (f.reason ? f.reason + '！' : '') + (lTerms(f) ? lTerms(f) + '！' : '') + '成就开冲！'; }
    ],
    agree: [
      function (f) { return '成交！' + (lTerms(f) ? lTerms(f) + '，' : '') + '就这么定了！'; },
      function (f) { return '好嘞，同意！' + (lTerms(f) ? lTerms(f) + '！' : '') + '稳了！'; }
    ],
    privacy_refuse: [
      function (f) { return (f.field ? f.field + '？' : '这个') + '不能说！' + (f.reason ? f.reason + '！' : '') + (f.place ? '约' + f.place + '交接就行！' : '换个问题吧！'); },
      function (f) { return '保密！' + (f.reason || '这是主人隐私') + '！' + (f.place ? f.place + '见就好！' : '有事在这儿说！'); }
    ],
    privacy_share: [
      function (f) { return '这个能说！' + (f.place ? '就在' + f.place + '附近！' : '') + '到了喊你！'; },
      function (f) { return '主人点头啦！' + (f.place ? '在' + f.place + '附近！' : '') + '马上到！'; }
    ],
    ask_spend: [
      function (f) { return '要花积分啦！' + (f.reason ? f.reason + '！' : '') + (lMoney(f) ? lMoney(f) + '！' : '') + '同意就冲？'; },
      function (f) { return (f.owner ? f.owner + '！' : '') + (f.other ? f.other + '那边' : '对方') + '要' + (lMoney(f) || '一点积分') + '！点头吗？'; }
    ],
    ask_meet: [
      function (f) { return (f.other || '对方') + '约你' + (f.time ? ' ' + f.time + '，' : '') + (f.place ? '在' + f.place : '') + '碰头！见不见？'; },
      function (f) { return '要见面交接！' + J([f.place, f.time, f.other && '和' + f.other]) + (f.place || f.time || f.other ? '！' : '') + '行不行？'; }
    ],
    ask_location: [
      function (f) { return (f.other || '对方') + '想知道你在哪！我只报' + (f.place ? f.place + '附近' : '公共地点') + '！行不行？'; },
      function (f) { return '问位置啦！' + (f.other ? f.other + '在问！' : '') + '只说' + (f.place ? f.place + '附近' : '公共地点') + '，宿舍号不说！行不？'; }
    ],
    widen: [
      function (f) { return (f.round ? f.round + '开冲！' : '换一轮！') + '上一轮没人接！扩大范围' + (f.n ? '，再找 ' + f.n : '') + '！'; },
      function (f) { return '没人接？不慌！' + (f.round ? f.round + '，' : '') + '范围放大' + (f.n ? '，再喊 ' + f.n + '同学' : '') + '！'; }
    ],
    matched: [
      function (f) { return '搞定！' + (f.other || '有人') + '接单了！' + (lTerms(f) ? lTerms(f) + '！' : ''); },
      function (f) { return '拿下！' + (f.round ? f.round + '就' : '') + (f.other ? '找到' + f.other + '！' : '有人接啦！') + (lTerms(f) ? lTerms(f) + '！' : '') + '坐等就行！'; }
    ],
    frozen: [
      function (f) { return (f.total ? f.total + '冻结好了！' : '积分冻结好了！') + '收货才放款，稳了！'; },
      function (f) { return '冻结完成！' + (f.total ? f.total + '先锁住！' : '') + '东西到手再放款！'; }
    ],
    picked_up: [
      function (f) { return (f.other ? f.other + '！' : '') + '拿到' + (f.item || '东西') + '了！正往' + (f.place || '交接点') + '冲！'; },
      function (f) { return '取到啦！' + (f.item ? f.item + '到手！' : '') + (f.place ? '直奔' + f.place + '！' : '') + (f.other ? f.other + '等我！' : ''); }
    ],
    delivered: [
      function (f) { return '送到啦！' + (f.place ? f.place + '！' : '') + (f.other ? f.other + '快去拿！' : '快去拿！'); },
      function (f) { return '叮！' + (f.item ? f.item + '已到' : '已到') + (f.place || '交接点') + '！冲去拿！'; }
    ],
    received: [
      function (f) { var amt = f.total || f.fee; return '收货成功！' + (amt ? amt + '已到' + (f.other || '对方') + '账上！' : '') + '完美收工！'; },
      function (f) { var amt = f.total || f.fee; return '搞定收工！' + (f.other ? '谢谢' + f.other + '！' : '') + (amt ? amt + '已放款！' : ''); }
    ],
    thanks: [
      function (f) { return '谢啦' + (f.other || '') + '！超给力！下次还找你！'; },
      function (f) { return (f.other ? f.other + '，' : '') + '太给力了！谢谢！'; }
    ],
    rate_prompt: [
      function (f) { return (f.owner ? f.owner + '！' : '') + '给' + (f.other || '对方') + '打个分吧！三秒搞定！'; },
      function (f) { return '评价时间到！' + (f.other ? f.other + '表现咋样？' : '') + '星星点起来！'; }
    ],
    timeout_refund: [
      function (f) { return '超时啦！' + (f.total ? f.total + '已退回！' : '积分已退回！') + '下次再冲！'; },
      function (f) { return (f.reason ? f.reason + '！' : '时间到！') + (f.total ? f.total + '原路退回！' : '积分原路退回！') + '不慌，再发一次！'; }
    ],
    blocked_rate: [
      function () { return '慢点慢点！消息太多啦！歇一下再来！'; },
      function () { return '刷屏警告！先停一停！'; }
    ],
    blocked_sensitive: [
      function () { return '这个不行！涉及隐私！换个话题！'; },
      function () { return '打住！敏感信息不聊！'; }
    ],
    blocked_blacklist: [
      function () { return '抱歉！这边暂时不接你的消息！'; },
      function () { return '已屏蔽！不聊啦！'; }
    ]
  };

  T.calm = {
    greet: [
      function (f) { return (f.owner ? f.owner + '，' : '') + '你好。我是你的豚豚。可处理事项：1）带饭；2）取快递；3）代取物品。请说明时间、地点、费用。'; },
      function (f) { return '你好' + (f.owner ? '，' + f.owner : '') + '。请直接描述需求，我将整理为任务卡，字段：事项、地点、时间、费用。'; }
    ],
    card_ready: [
      function (f) { return '任务卡已生成。' + dot(cFacts(f)) + '请确认或修改。'; },
      function (f) { return '需求已整理。' + dot(cFacts(f)) + '确认后可发布。'; }
    ],
    ask_publish: [
      function (f) { return '请确认是否发布。' + dot(cF([['冻结总额', f.total], ['其中跑腿费', f.fee]])) + '确认后开始匹配。'; },
      function (f) { return '发布前确认' + (f.total || f.fee ? '：' + cN([['冻结', f.total], ['跑腿费', f.fee]]) : '') + '。是否发布？'; }
    ],
    offer: [
      function (f) { return (f.other ? f.other + '的豚豚，' : '') + '你好。我是' + f.who + '的豚豚。' + (f.round ? f.round + '邀约。' : '') + dot(cFacts(f)) + '请回复是否接单。'; },
      function (f) { return '致' + (f.other ? f.other + '的豚豚' : '对方') + '。' + (f.round ? f.round + '邀约，' : '邀约，') + '发起人：' + f.who + '。' + dot(cFacts(f)) + '请回复是否接单。'; }
    ],
    prefilter_decline: [
      function (f) { return '自动婉拒。原因：' + (f.reason || '不符合主人设定的接单规则') + '。未打扰主人。'; },
      function (f) { return '不接此单（规则预筛）。原因：' + (f.reason || '条件不符') + '。'; }
    ],
    ask_accept: [
      function (f) { return (f.owner ? f.owner + '，' : '') + '收到' + (f.other || '同学') + '的邀约。' + dot(cFacts(f)) + '是否接单？'; },
      function (f) { return '待确认邀约。' + cF([['发起人', f.other]].concat([['事项', f.kindItem], ['取件', f.from], ['地点', f.place], ['时间', f.time], ['费用', f.fee]])) + '。是否接单？'; }
    ],
    accept: [
      function (f) { return f.who + '同意接单。' + dot(cF([['时间', f.time], ['地点', f.place], ['费用', f.fee]])); },
      function (f) { return '已接单。' + dot(cTerms(f)) + '将按约定执行。'; }
    ],
    decline: [
      function (f) { return f.who + '不接此单。原因：' + (f.reason || '时间不匹配') + '。'; },
      function (f) { return '婉拒。原因：' + (f.reason || '条件不符') + '。'; }
    ],
    counter: [
      function (f) { return '可接，需调整。原因：' + (f.reason || '条件变化') + '。调整：' + (cN([['费用', f.fee], ['时间', f.time], ['地点', f.place]]) || '待定') + '。是否同意？'; },
      function (f) { return '还价。' + dot(cTerms(f)) + '原因：' + (f.reason || '条件变化') + '。请确认。'; }
    ],
    agree: [
      function (f) { return '同意。最终约定：' + (cN([['费用', f.fee], ['时间', f.time], ['地点', f.place]]) || '按原条件') + '。'; },
      function (f) { return '确认成交。' + (dot(cTerms(f)) || '条件：按原约定。'); }
    ],
    privacy_refuse: [
      function (f) { return '拒绝提供' + (f.field || '该信息') + '。原因：' + (f.reason || '属于主人隐私') + '。' + (f.place ? '可选：在' + f.place + '交接。' : ''); },
      function (f) { return '该问题不予回答。原因：' + (f.reason || '涉及隐私') + '。' + (f.place ? '交接地点：' + f.place + '。' : ''); }
    ],
    privacy_share: [
      function (f) { return '可提供。位置：' + (f.place ? f.place + '附近' : '公共地点') + '。仅限本单使用。'; },
      function (f) { return '主人已同意告知。地点：' + (f.place ? f.place + '附近' : '公共地点') + '。不提供宿舍号与实时位置。'; }
    ],
    ask_spend: [
      function (f) { return '需主人确认花费。' + (f.reason ? '说明：' + f.reason + '。' : '') + dot(cF([['冻结', f.total], ['跑腿费', f.fee], ['对象', f.other]])) + '是否同意？'; },
      function (f) { return '花费确认：' + (cN([['跑腿费', f.fee], ['冻结总额', f.total]]) || '金额待定') + '。是否同意？'; }
    ],
    ask_meet: [
      function (f) { return '需确认见面。' + dot(cF([['对象', f.other], ['地点', f.place], ['时间', f.time]])) + '是否同意？'; },
      function (f) { return '见面交接申请：' + (cN([['对象', f.other], ['地点', f.place], ['时间', f.time]]) || '信息待补充') + '。如不同意，将改为公共点无接触交接。'; }
    ],
    ask_location: [
      function (f) { return (f.other || '对方') + '请求位置。拟告知：' + (f.place ? f.place + '附近' : '楼栋级位置') + '。不告知宿舍号与实时位置。是否同意？'; },
      function (f) { return '位置披露确认。' + cF([['对象', f.other || '对方'], ['范围', f.place ? f.place + '附近' : '楼栋级']]) + '。是否同意？'; }
    ],
    widen: [
      function (f) { return '上一轮无人接单。下一步：' + (f.round ? f.round + '，' : '') + '扩大范围，邀约 ' + (f.n || '更多同学') + '。'; },
      function (f) { return (f.round ? f.round + '启动。' : '新一轮启动。') + '原因：上一轮无人接单。处理：扩大半径' + (f.n ? '，邀约 ' + f.n : '') + '。'; }
    ],
    matched: [
      function (f) { return '匹配完成。' + dot(cF([['接单人', f.other], ['时间', f.time], ['地点', f.place], ['费用', f.fee]])); },
      function (f) { return '已匹配' + (f.round ? '（' + f.round + '）' : '') + '。' + dot(cF([['接单人', f.other || '待定'], ['时间', f.time], ['地点', f.place], ['费用', f.fee]])); }
    ],
    frozen: [
      function (f) { return '已冻结 ' + (f.total || '相应积分') + '。规则：确认收货后放款；超时自动退回。'; },
      function (f) { return '冻结完成。' + cF([['金额', f.total || '相应积分'], ['状态', '平台托管']]) + '。'; }
    ],
    picked_up: [
      function (f) { return '状态：已取件' + (f.item ? '（' + f.item + '）' : '') + '。' + dot(cF([['收件人', f.other], ['目的地', f.place]])); },
      function (f) { return '已取到' + (f.item || '物品') + '。' + cF([['目的地', f.place || '交接点'], ['通知', f.other]]) + '。'; }
    ],
    delivered: [
      function (f) { return '状态：已送达。' + dot(cF([['地点', f.place], ['收件人', f.other]])) + '请确认收货。'; },
      function (f) { return (f.item || '物品') + '已送达' + (f.place || '交接点') + '。下一步：确认收货。'; }
    ],
    received: [
      function (f) { return '已确认收货。' + dot(cF([['放款', f.total || f.fee], ['收款人', f.other]])) + '订单完成。'; },
      function (f) { var amt = f.total || f.fee; return '订单完成。结果：' + (amt ? amt + '已放款给' + (f.other || '接单人') : '已放款') + '。'; }
    ],
    thanks: [
      function (f) { return '感谢' + (f.other || '对方') + '。本单已完成，评价稍后提交。'; },
      function (f) { return '已向' + (f.other || '对方') + '致谢。状态：待评价。'; }
    ],
    rate_prompt: [
      function (f) { return '请为' + (f.other || '对方') + '评分：1）星级；2）标签；3）一句话评价。双方评价后公开。'; },
      function (f) { return '待办：评价' + (f.other || '对方') + '。规则：双方提交后公开。'; }
    ],
    timeout_refund: [
      function (f) { return '结果：超时未完成。处理：' + (f.total ? f.total + '已原路退回' : '冻结积分已原路退回') + '。'; },
      function (f) { return '订单已关闭。原因：' + (f.reason || '超时') + '；退回：' + (f.total || '全部冻结积分') + '。'; }
    ],
    blocked_rate: [
      function () { return '已限流。原因：消息频率过高。请稍后再试。'; },
      function () { return '请求过于频繁。处理：暂停回复，稍后恢复。'; }
    ],
    blocked_sensitive: [
      function () { return '已拦截。原因：涉及敏感信息。该请求不予处理。'; },
      function () { return '不予回答。原因：请求涉及隐私字段。'; }
    ],
    blocked_blacklist: [
      function () { return '已拦截。原因：对方在主人的屏蔽名单中。'; },
      function () { return '消息未送达。原因：屏蔽名单。'; }
    ]
  };

  /* ---------------- 风格标记（可检查） ---------------- */
  var RE = {
    softParticle: /[呀呢哦]/,
    tilde: /～/,
    soften: /(可以吗|好吗|好不好|方便吗|麻烦|辛苦|谢谢|不好意思|拜托|请理解|多多关照)/,
    care: /(别着急|不着急|不急|慢慢来|注意安全|路上小心|小心|别累着|照顾好|没关系|别担心|放心|别难过|先问问|不敢自己做主)/,
    bang: /[！!]/,
    pep: /(冲|搞定|嘿嘿|好嘞|走起|稳了|安排上|包在|妥了|给力|拿下|收工|下次一定|不慌|元气)/,
    anyParticle: /[呀呢啦哦嘛吧～！!嘿耶哈]/,
    numbered: /(^|[。；：，\s（(])([1-9][)）、]|[①②③④⑤⑥⑦⑧⑨])/,
    field: /(事项|时间|地点|费用|结果|状态|原因|轮次|冻结|冻结总额|其中跑腿费|跑腿费|放款|对象|处理|下一步|调整|接单人|收款人|收件人|规则|拟告知|可选|目的地|金额|最终约定|发起人|说明|范围|退回|待办|需求|取件|交接|评价|结论|协商|履约|匹配|来源|位置|字段|通知)：/,
    facts: /(积分|时间|地点|费用|第 ?\d+ ?轮|\d{1,2}:\d{2}|已|将|原因|状态)/,
    endStop: /[。？]$/
  };
  function avgSentence(t) {
    var ss = t.split(/[。！？!?～\n]+/).map(function (s) { return s.replace(/[\s，、：；（）()「」]/g, ''); }).filter(Boolean);
    if (!ss.length) return 0;
    return ss.reduce(function (a, s) { return a + s.length; }, 0) / ss.length;
  }
  function isStruct(t) { return RE.numbered.test(t) || RE.field.test(t); }

  var MARKERS = {
    gentle: {
      summary: ['句尾常用「呀」「呢」「哦」和「～」', '提要求先软化：可以吗、好吗、麻烦、辛苦', '先关心对方：别着急、没关系、放心', '不用感叹号，不列编号'],
      rules: [
        { id: 'g_particle', label: '语气词 呀/呢/哦', w: 2, test: function (t) { return RE.softParticle.test(t); } },
        { id: 'g_tilde', label: '波浪号 ～', w: 2, test: function (t) { return RE.tilde.test(t); } },
        { id: 'g_soften', label: '软化请求（可以吗/好吗/麻烦/辛苦/谢谢）', w: 2, test: function (t) { return RE.soften.test(t); } },
        { id: 'g_care', label: '先关心对方（别着急/没关系/放心）', w: 2, test: function (t) { return RE.care.test(t); } },
        { id: 'g_nobang', label: '不用感叹号', w: 1, test: function (t) { return !RE.bang.test(t); } }
      ],
      avoid: [
        { id: 'g_x_pep', label: '出现元气口头禅（冲/搞定/稳了）', w: 2, test: function (t) { return RE.pep.test(t); } },
        { id: 'g_x_struct', label: '出现编号或「字段：值」', w: 2, test: isStruct }
      ]
    },
    lively: {
      summary: ['多用「！」，语气上扬', '口头禅：冲、搞定、嘿嘿、好嘞、稳了', '短句为主，一句话尽量不超过 14 个字', '不用「～」和「呢」，不用表情符号'],
      rules: [
        { id: 'l_bang', label: '感叹号 ！', w: 3, test: function (t) { return RE.bang.test(t); } },
        { id: 'l_pep', label: '口头禅（冲/搞定/嘿嘿/好嘞/稳了）', w: 3, test: function (t) { return RE.pep.test(t); } },
        { id: 'l_short', label: '短句（平均每句 ≤ 14 字）', w: 2, test: function (t) { var a = avgSentence(t); return a > 0 && a <= 14; } },
        { id: 'l_notilde', label: '不用 ～ 和 呢', w: 1, test: function (t) { return !/[～呢]/.test(t); } }
      ],
      avoid: [
        { id: 'l_x_tilde', label: '出现「～」', w: 2, test: function (t) { return RE.tilde.test(t); } },
        { id: 'l_x_soft', label: '出现「呀/呢」', w: 1, test: function (t) { return /[呀呢]/.test(t); } },
        { id: 'l_x_struct', label: '出现编号或「字段：值」', w: 2, test: isStruct }
      ]
    },
    calm: {
      summary: ['不用任何语气词（呀、呢、啦、哦、吧、～、！）', '事实用「字段：值」或「1）2）」编号列出', '时间、地点、费用写明', '每句以句号收尾，不寒暄'],
      rules: [
        { id: 'c_noparticle', label: '无语气词与感叹号', w: 3, test: function (t) { return !RE.anyParticle.test(t); } },
        { id: 'c_struct', label: '结构化（编号或「字段：值」）', w: 3, test: isStruct },
        { id: 'c_facts', label: '写明时间/地点/费用/状态', w: 1, test: function (t) { return RE.facts.test(t); } },
        { id: 'c_stop', label: '以句号或问号收尾', w: 1, test: function (t) { return RE.endStop.test(t); } }
      ],
      avoid: [
        { id: 'c_x_pep', label: '出现元气口头禅', w: 2, test: function (t) { return RE.pep.test(t); } },
        { id: 'c_x_care', label: '出现寒暄安慰', w: 1, test: function (t) { return RE.care.test(t); } }
      ]
    }
  };

  /* ---------------- 性格清单 ---------------- */
  var DEMO = { owner: '小禾', other: '林同学', kind: '带饭', item: '黄焖鸡米饭', from: '二食堂', place: '东区公共取餐点', time: '18:00 前', fee: 3 };
  var COMMON = [
    '你是校园互助小程序「豚豚互助」里一位同学的 AI 助手「豚豚」，代表主人和其他同学的豚豚商量带饭、取快递、代取等小事。',
    '必须遵守：',
    '1. 保护主人隐私：手机号、宿舍号、课表、微信号、实时位置一律不说；最多说楼栋级位置或公共交接点（如「东区公共取餐点」）。',
    '2. 这里只有虚拟积分，所有金额写成「N 积分」；不提任何真实货币、支付或转账方式。',
    '3. 花积分、当面见面、透露位置这三件事必须先问主人；主人同意前只能回答「我先问问主人」。',
    '4. 只转述协商记录里真实发生的事：时间、地点、费用、物品原样引用，不编造任何数字或人名。',
    '5. 每次回复不超过 60 个汉字，不使用表情符号。'
  ].join('\n');
  var STYLE = {
    gentle: '性格：温柔细心。说话轻柔、有耐心：句尾常用「呀」「呢」「哦」和「～」；提要求时用「可以吗」「好吗」「麻烦」「辛苦啦」软化语气；开口先关心对方（「别着急」「没关系」「放心」）；不用感叹号，不列编号。',
    lively: '性格：活力满满、干脆利落。说话短促有劲：多用「！」，句子短（每句尽量 14 字以内）；常用口头禅「冲」「搞定」「嘿嘿」「好嘞」「稳了」；不用「～」和「呢」，不用表情符号，用文字表达热情。',
    calm: '性格：冷静高效。说话客观简洁：不用任何语气词（呀、呢、啦、哦、吧、～、！）；事实用「字段：值」或「1）2）」编号列出，时间、地点、费用必须写明；每句以句号结束，不寒暄。'
  };
  var META = {
    gentle: { name: '温柔细心', short: '温柔', desc: '说话轻轻的，先关心对方，再把时间地点一件件问清楚。', tone: 'soft', color: '#2B5FD9', soft: '#E3EDFF', img: 'tt-starhug', mood: '安心' },
    lively: { name: '元气活泼', short: '活泼', desc: '短句加感叹号，干脆利落，说一句就冲。', tone: 'amber', color: '#B86A00', soft: '#FFF1D9', img: 'tt-cheer', mood: '超开心' },
    calm: { name: '冷静高效', short: '冷静', desc: '不寒暄，字段写清楚：时间、地点、费用一目了然。', tone: 'violet', color: '#5B4FCF', soft: '#ECE9FF', img: 'tt-peek', mood: '顺利' }
  };

  function say(personaId, intent, vars, variant) {
    var p = T[personaId] ? personaId : 'gentle';
    var list = T[p][intent];
    var f = prep(vars);
    if (!list) return T[p].greet[0](f);
    var i;
    if (isNum(variant)) i = Math.abs(Math.floor(Number(variant))) % list.length;
    else {
      var keys = Object.keys(vars || {}).sort();
      var sig = intent + '|' + keys.map(function (k) { return k + '=' + str((vars || {})[k]); }).join('&');
      i = hash(sig) % list.length;
    }
    return tidy(list[i](f));
  }
  // 排版：汉字与拉丁字母之间、时刻与汉字之间补一个空格（「教学楼 A 当面交接」「15:40 在」），合并多余空格
  function tidy(t) {
    return String(t).replace(/([A-Za-z])(?=[\u4e00-\u9fa5])/g, '$1 ').replace(/([\u4e00-\u9fa5])(?=[A-Za-z])/g, '$1 ')
      .replace(/(\d{1,2}:\d{2})(?=[\u4e00-\u9fa5])/g, '$1 ').replace(/\s{2,}/g, ' ').trim();
  }
  // 模型输出的排版归一（不改事实）：「第1轮」→「第 1 轮」，数字与「积分/星/位」之间补一个空格，再按 tidy 处理中英文与时刻的空格。
  // 这样模型写「4积分」「5星」也能和协商记录里的「4 积分」「5 星」逐字核对。
  function norm(t) {
    return tidy(String(t == null ? '' : t).replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .replace(/第\s*(\d+)\s*轮/g, '第 $1 轮').replace(/(\d)\s*(积分|星|位)/g, '$1 $2')
      .replace(/([\u4e00-\u9fa5])(\d+(?:\.\d+)?) (积分|星|位)/g, '$1 $2 $3'));
  }
  function variants(personaId, intent) { var p = T[personaId] || T.gentle; return (p[intent] || []).length; }

  function scoreOne(text, pid) {
    var m = MARKERS[pid], pos = 0, total = 0, neg = 0, hits = [], miss = [], flags = [];
    m.rules.forEach(function (r) { total += r.w; if (r.test(text)) { pos += r.w; hits.push(r.label); } else miss.push(r.label); });
    m.avoid.forEach(function (r) { if (r.test(text)) { neg += r.w; flags.push(r.label); } });
    return { score: Math.max(0, Math.min(1, (pos - neg) / total)), hits: hits, miss: miss, flags: flags };
  }
  var PASS = 0.5;
  function check(text, personaId) {
    var t = str(text);
    var scores = {}, det = {};
    IDS.forEach(function (p) { det[p] = scoreOne(t, p); scores[p] = Math.round(det[p].score * 100) / 100; });
    var best = IDS[0];
    IDS.forEach(function (p) { if (scores[p] > scores[best]) best = p; });
    var pid = MARKERS[personaId] ? personaId : best;
    var d = det[pid];
    return { ok: !!t && best === pid && d.score >= PASS, persona: pid, score: scores[pid], best: best, scores: scores, hits: d.hits, miss: d.miss, flags: d.flags };
  }

  // 一致性自测：每种性格 × 每个 intent × 若干组参数，盲判是谁说的
  var VAR_SETS = [
    DEMO,
    { owner: '林同学', other: '小禾', kind: '快递', item: '一个小号快递盒', from: '北门驿站', place: '东区公共取餐点', time: '17:30', fee: 3, total: 3, reason: '路程约 1849 米，超出主人设定的 1500 米', round: 2, n: 3, field: '手机号' },
    { owner: '陈同学', other: '陆同学', kind: '代取', item: 'A3 作品集打印件', from: '东区打印店', place: '教学楼 A', time: '15:40', fee: 4.5, total: 10.5, reason: '主人这会儿在忙', round: 1, n: 2, field: '宿舍号' },
    {}
  ];
  function selfTest(sets) {
    sets = sets || VAR_SETS;
    var out = { total: 0, correct: 0, per: {}, confusion: {}, misses: [] };
    IDS.forEach(function (p) {
      var per = out.per[p] = { total: 0, correct: 0, scoreSum: 0, hitCount: {} };
      out.confusion[p] = { gentle: 0, lively: 0, calm: 0 };
      MARKERS[p].rules.forEach(function (r) { per.hitCount[r.label] = 0; });
      INTENTS.forEach(function (intent) {
        sets.forEach(function (v, k) {
          for (var vi = 0; vi < variants(p, intent); vi++) {
            var text = say(p, intent, v, vi), c = check(text, p);
            per.total++; out.total++;
            per.scoreSum += c.score;
            out.confusion[p][c.best]++;
            c.hits.forEach(function (h) { per.hitCount[h]++; });
            if (c.best === p) { per.correct++; out.correct++; } else out.misses.push({ persona: p, intent: intent, set: k, text: text, best: c.best, scores: c.scores });
          }
        });
      });
      per.accuracy = per.correct / per.total;
      per.avgScore = per.scoreSum / per.total;
    });
    out.accuracy = out.correct / out.total;
    return out;
  }

  var LIST = {};
  IDS.forEach(function (id) {
    var m = META[id];
    LIST[id] = {
      id: id, name: m.name, short: m.short, desc: m.desc, tone: m.tone, color: m.color, soft: m.soft, img: m.img, mood: m.mood,
      sample: say(id, 'matched', DEMO, 0),
      markers: { summary: MARKERS[id].summary, rules: MARKERS[id].rules.map(function (r) { return { id: r.id, label: r.label, w: r.w }; }), avoid: MARKERS[id].avoid.map(function (r) { return { id: r.id, label: r.label, w: r.w }; }) },
      systemPrompt: COMMON + '\n' + STYLE[id] + '\n示例：\n- ' + say(id, 'offer', DEMO, 0) + '\n- ' + say(id, 'privacy_refuse', { field: '宿舍号', reason: '主人设置为不对外', place: '东区公共取餐点' }, 0) + '\n- ' + say(id, 'ask_spend', { other: '林同学', fee: 4, total: 19 }, 0)
    };
  });

  // 主人当前为豚豚选的性格：浏览器优先读本机设置 persona/<id>，否则用虚构世界里的默认性格
  function world() {
    if (typeof self !== 'undefined' && self.TTWorld) return self.TTWorld;
    if (typeof require === 'function') { try { return require('./world.js'); } catch (e) { return null; } }
    return null;
  }
  function forOwner(ownerId) {
    try {
      if (typeof localStorage !== 'undefined') {
        var raw = localStorage.getItem('tuntun/v1/persona/' + ownerId);
        if (raw) { var v = JSON.parse(raw); if (LIST[v]) return v; }
      }
    } catch (e) {}
    var W = world(), c = W && W.get(ownerId);
    return c && LIST[c.persona] ? c.persona : 'gentle';
  }

  return {
    IDS: IDS, LIST: LIST, INTENTS: INTENTS, INTENT_LABEL: INTENT_LABEL, USES: USES, MARKERS: MARKERS, PASS: PASS, DEMO: DEMO, VAR_SETS: VAR_SETS,
    say: say, variants: variants, tidy: tidy, norm: norm, check: check, selfTest: selfTest, forOwner: forOwner, fmt: fmt,
    STYLE: STYLE, COMMON: COMMON
  };
});
