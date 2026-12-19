/* 豚豚互助 · 管理后台（原生 JS，无构建、无外部依赖）
   - 哈希路由：#/overview #/users #/users/:id #/threads #/threads/:id #/ledger #/escrow #/risk #/safety #/ai #/audit #/system
   - 所有服务端文本都经过 esc() 再拼进 HTML；积分一律写「积分」（虚拟积分，不涉及真实资金）
   - 页面可见时每 10 秒静默刷新当前页；有弹窗、正在输入或表单未提交时暂停，不打断操作 */
(function () {
  'use strict';

  /* ================= 基础工具 ================= */
  var doc = document;
  function $(s, r) { return (r || doc).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || doc).querySelectorAll(s)); }
  function ic(n, c) { return window.TTIcons ? window.TTIcons.icon(n, c) : ''; }
  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
  function enc(v) { return encodeURIComponent(String(v == null ? '' : v)); }
  function clamp(n, a, b) { n = Number(n) || 0; return Math.max(a, Math.min(b, n)); }
  function wpct(p) { return 'width:' + clamp(p, 0, 100).toFixed(2) + '%'; }
  function cssId(s) { return window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^\w-]/g, '\\$&'); }
  function noop() {}

  var NF = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
  var NF2 = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function num(n) { return n == null || n === '' || isNaN(n) ? '—' : NF.format(Number(n)); }
  function cents(c) { return c == null || isNaN(c) ? '—' : NF2.format(Number(c) / 100); }
  function pct(r, d) {
    if (r == null || isNaN(r)) return '—';
    var v = (Number(r) * 100).toFixed(d == null ? 1 : d);
    return v.replace(/\.0+$/, '') + '%';
  }
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  function fullTime(ts) {
    if (!ts) return '';
    var d = new Date(Number(ts));
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
  }
  function clock(ts) { if (!ts) return '—'; var d = new Date(Number(ts)); return p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds()); }
  function fmtTime(ts, sec) {
    if (!ts) return '—';
    var d = new Date(Number(ts)), now = new Date();
    var hm = p2(d.getHours()) + ':' + p2(d.getMinutes()) + (sec ? ':' + p2(d.getSeconds()) : '');
    var day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    var t = d.getTime();
    if (t >= day0 && t < day0 + 86400000) return '今天 ' + hm;
    if (t >= day0 - 86400000 && t < day0) return '昨天 ' + hm;
    if (d.getFullYear() === now.getFullYear()) return p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + hm;
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + hm;
  }
  function ago(ts) {
    if (!ts) return '—';
    var s = Math.round((Date.now() - Number(ts)) / 1000);
    if (s < 0) return fmtTime(ts);
    if (s < 45) return '刚刚';
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + ' 分钟前';
    if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
    if (s < 30 * 86400) return Math.floor(s / 86400) + ' 天前';
    return fmtTime(ts);
  }
  function T(ts, mode) {
    if (!ts) return '<span class="faint">—</span>';
    var txt = mode === 'ago' ? ago(ts) : mode === 'clock' ? clock(ts) : fmtTime(ts, mode === 'sec');
    var iso = '';
    try { iso = new Date(Number(ts)).toISOString(); } catch (e) { iso = ''; }
    return '<time class="nowrap tnum" datetime="' + esc(iso) + '" title="' + esc(fullTime(ts)) + '">' + esc(txt) + '</time>';
  }
  function dur(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    var d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
    if (d) return d + ' 天 ' + h + ' 小时';
    if (h) return h + ' 小时 ' + m + ' 分';
    if (m) return m + ' 分钟';
    return sec + ' 秒';
  }
  function bytes(b) {
    b = Number(b) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
    if (b < 1073741824) return (b / 1048576).toFixed(1) + ' MB';
    return (b / 1073741824).toFixed(2) + ' GB';
  }

  /* ================= 动效 =================
     - 总开关：<html class="m-off">（admin.html 里按 webdriver / ?motion= 设置）或系统「减弱动态效果」时，一律不加动效类、不滚数字
     - 入场（卡片上浮、表格行依次出现、进度条长出来、数字从 0 滚到当前值）只在「进入页面」时播一次；
       自动刷新 / 操作后刷新重绘出来的是新节点，不带 ma-* 类，所以不会重播 */
  var RM = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  function motionOn() { return !doc.documentElement.classList.contains('m-off') && !(RM && RM.matches); }
  var STAGGER_MAX = 8;
  var enterTimer = 0;
  // 重新触发一次性动画：先摘掉类、强制回流，再加回去
  function replay(el, cls) {
    if (!el || !motionOn()) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    el.addEventListener('animationend', function done() { el.classList.remove(cls); el.removeEventListener('animationend', done); }); // 动画可能在子元素上（如图标），冒泡上来也算结束
  }
  function animIn(el, cls, delay) {
    if (!el) return;
    el.classList.add(cls);
    if (delay) el.style.animationDelay = Math.round(delay) + 'ms';
    // 播完就摘掉（只认自己的动画，子元素冒泡上来的不算）
    el.addEventListener('animationend', function done(e) {
      if (e.target !== el) return;
      el.classList.remove(cls);
      if (delay) el.style.animationDelay = '';
      el.removeEventListener('animationend', done);
    });
  }
  // 入场结束后统一清理：摘掉动效类和内联延迟，悬停上浮等过渡恢复正常
  function cleanEnter(scope, wait) {
    clearTimeout(enterTimer);
    enterTimer = setTimeout(function () {
      $$('.ma-in, .ma-row, .ma-grow, .ma-title', scope).forEach(function (el) {
        el.classList.remove('ma-in', 'ma-row', 'ma-grow', 'ma-title');
        el.style.animationDelay = '';
      });
    }, wait);
  }
  // 进入页面的入场：blocks=true 时卡片依次上浮（有外壳的列表页外壳已经上浮过，只让行依次出现）
  function enterView(b, blocks) {
    if (!b || !motionOn()) return;
    var delayOf = typeof WeakMap === 'function' ? new WeakMap() : null;
    var maxEnd = 0;
    if (blocks) {
      var list = [];
      $$(':scope > *', b).forEach(function (el) {
        if (el.matches('.kpis, .grid')) $$(':scope > *', el).forEach(function (c) {
          if (c.matches('.stack')) list.push.apply(list, $$(':scope > *', c)); else list.push(c);
        });
        else list.push(el);
      });
      // 按屏幕上的阅读顺序（先上后下、先左后右）错开，而不是 DOM 顺序
      var pos = list.map(function (el) { var r = el.getBoundingClientRect(); return { el: el, t: Math.round(r.top / 24), l: r.left }; });
      pos.sort(function (x, y) { return x.t - y.t || x.l - y.l; });
      pos.forEach(function (p, i) {
        var d = Math.min(i, STAGGER_MAX) * 40; // 第 8 个以后的跟最后一个一起
        animIn(p.el, 'ma-in', d);
        if (delayOf) delayOf.set(p.el, d);
        maxEnd = Math.max(maxEnd, d + 420);
      });
    }
    function baseDelay(el) {
      if (!blocks || !delayOf) return 0;
      var blk = el.closest('.ma-in');
      return blk && delayOf.has(blk) ? delayOf.get(blk) : 0;
    }
    // 行：表格行、时间线、列表、排行，各自在所属卡片里依次出现（每组前 40 行，错开最多 8 个）
    var groups = [];
    $$('.tbl tbody, .tl2, .list, .bars, .cb', b).forEach(function (g) { groups.push(g); });
    var rankParents = [];
    $$('.rank', b).forEach(function (r) { if (rankParents.indexOf(r.parentNode) < 0) rankParents.push(r.parentNode); });
    groups = groups.concat(rankParents);
    groups.forEach(function (g) {
      var base = baseDelay(g) + (blocks ? 80 : 60);
      $$(':scope > *', g).slice(0, 40).forEach(function (row, j) {
        var d = base + Math.min(j, STAGGER_MAX) * 30;
        animIn(row, 'ma-row', d);
        maxEnd = Math.max(maxEnd, d + 240);
      });
    });
    if (!blocks && !groups.length) $$(':scope > *', b).forEach(function (el) { animIn(el, 'ma-in', 0); maxEnd = Math.max(maxEnd, 420); });
    // 进度条、分布条、信用分条：跟着所在卡片稍晚一点长出来
    $$('.meter > i, .sbar, .cb__track > i', b).forEach(function (el) {
      var d = baseDelay(el) + 160;
      animIn(el, 'ma-grow', d);
      maxEnd = Math.max(maxEnd, d + 700);
    });
    // 数字从 0 滚到当前值，与所在卡片同时开始
    countUp($$('.kpi__val:not(.kpi__val--txt), .big-num, .score > b, .mini b', b).map(function (el) { return { el: el, delay: baseDelay(el) + 80 }; }));
    cleanEnter(b, maxEnd + 120);
  }
  // 数字滚动：只改元素里第一个文字节点，过程中保持原来的小数位与千分位，结束时恢复成原文（一字不差）
  function countUp(list) {
    if (!motionOn() || !list.length || !window.requestAnimationFrame) return;
    var items = [];
    list.forEach(function (x) {
      var node = x.el.firstChild;
      if (!node || node.nodeType !== 3) return;
      var orig = node.nodeValue;
      var m = /^(\s*[+\-−]?)(\d[\d,]*(?:\.\d+)?)(\s*%?\s*)$/.exec(orig);
      if (!m) return;
      var target = parseFloat(m[2].replace(/,/g, ''));
      if (!isFinite(target) || target === 0) return;
      var dec = m[2].indexOf('.') >= 0 ? m[2].split('.')[1].length : 0;
      var fmt = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: m[2].indexOf(',') >= 0 });
      items.push({ node: node, orig: orig, pre: m[1], post: m[3], target: target, fmt: fmt, delay: x.delay || 0 });
    });
    if (!items.length) return;
    items.forEach(function (it) { it.node.nodeValue = it.pre + it.fmt.format(0) + it.post; });
    var t0 = 0, DUR = 700;
    function frame(now) {
      if (!t0) t0 = now;
      var live = false;
      items.forEach(function (it) {
        if (it.done) return;
        if (!it.node.parentNode || !doc.contains(it.node)) { it.done = true; return; } // 已被重绘替换
        if (!motionOn()) { it.node.nodeValue = it.orig; it.done = true; return; }
        var p = (now - t0 - it.delay) / DUR;
        if (p >= 1) { it.node.nodeValue = it.orig; it.done = true; return; }
        live = true;
        if (p <= 0) return;
        var e = 1 - Math.pow(1 - p, 3); // ease-out
        it.node.nodeValue = it.pre + it.fmt.format(it.target * e) + it.post;
      });
      if (live) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  /* ================= 文案字典 ================= */
  var TSTATUS = [
    ['matching', '找人中', 'blue'], ['negotiating', '协商中', 'violet'], ['confirming', '待确认', 'amber'],
    ['active', '进行中', 'blue'], ['delivered', '待收货', 'amber'], ['disputed', '人工复核中', 'red'],
    ['closed', '已完成', 'green'], ['expired', '无人接单', 'gray'], ['cancelled', '已取消', 'gray']
  ];
  var TS = {};
  TSTATUS.forEach(function (s) { TS[s[0]] = { label: s[1], tone: s[2] }; });
  var KIND = { seed: ['虚构同学', 'gray'], registered: ['注册同学', 'blue'], staff: ['管理员', 'violet'] };
  var LEVEL_TONE = { '靠谱': 'green', '良好': 'blue', '需改进': 'amber', '新手': 'violet' };
  var PERSONA = { gentle: '温柔细心', lively: '元气活泼', calm: '冷静高效' };
  var PLACE = {
    north_gate: '北门驿站', south_gate: '南门驿站', canteen1: '一食堂', canteen2: '二食堂', east_pickup: '东区公共取餐点',
    west_pickup: '西区公共取餐点', library: '图书馆', teach_a: '教学楼 A', gym: '体育馆', print_shop: '东区打印店'
  };
  var LEDGER_KIND = { freeze: ['冻结', 'blue'], release: ['放款', 'green'], refund: ['退回', 'amber'], transfer: ['同学间借送', 'violet'] };
  var MSG = {
    'task.offer': ['邀约', 'task'], 'task.decline': ['婉拒', 'task'], 'task.accept': ['接单', 'task'], 'task.cancel': ['撤回', 'task'],
    'info.ask': ['询问', 'info'], 'info.reply': ['回答', 'info'],
    'nego.propose': ['提议', 'nego'], 'nego.counter': ['还价', 'nego'], 'nego.agree': ['谈妥', 'nego'],
    'order.confirm': ['冻结', 'order'], 'order.progress': ['进度', 'order'], 'order.receive': ['确认收到', 'order'], 'order.close': ['结单', 'order'],
    'rating.submit': ['互评', 'rating'], 'guard.block': ['拦截', 'guard'],
    'match.round': ['匹配', 'match'], 'match.found': ['找到人', 'match'],
    'owner.ask': ['问主人', 'owner'], 'owner.reply': ['主人决定', 'owner']
  };
  var DECISION = { publish: '发布', accept: '接单', 'accept+meet': '接单并见面', spend: '花积分', 'spend+meet': '冻结并见面', location: '透露位置', receive: '确认收到', rate: '互评' };
  var DECLINE = { taken: '已由他人接单', rule: '不符合主人规则', owner: '主人这次不接', timeout: '超时未回复', price: '价格不合适', blocked: '被防骚扰拦截' };
  var BLOCK_REASON = { blacklist: '黑名单', rate: '消息太频繁', sensitive: '敏感话题' };
  var FIELD = { nickname: '昵称', building: '楼栋', major: '专业年级', freeTime: '空闲时段', phone: '手机号', dorm: '宿舍号', schedule: '课表与作息', wechat: '微信号', realtime: '实时位置', location: '位置' };
  var AUDIT = {
    login: ['登录', 'green'], login_failed: ['登录失败', 'red'], register: ['注册', 'blue'], password_change: ['改密码', 'gray'],
    user_ban: ['停用账号', 'red'], user_unban: ['恢复账号', 'green'], user_password_reset: ['重设密码', 'amber'],
    thread_resolve: ['人工复核', 'violet'], thread_cancel: ['平台取消', 'violet'], thread_refund: ['平台退回', 'violet'], thread_release: ['平台放款', 'violet'],
    escrow_resolve: ['#13 裁决', 'violet'], escrow_setLimits: ['#13 改限额', 'amber'], escrow_reset: ['#13 重置', 'amber'],
    settings_update: ['改设置', 'blue'], db_backup: ['备份数据库', 'blue'], data_reset: ['重置数据', 'red']
  };
  var DETAIL_KEY = { reason: '原因', note: '说明', result: '结果', decision: '裁决', admin: '后台登录', status: '状态码', building: '楼栋', simulate: '系统模拟', sizeBytes: '大小', scope: '范围', round: '轮次', perOrder: '单笔上限', daily: '每日上限' };
  var DETAIL_VAL = { release: '放款', refund: '退回', a2a: '互助单与账本', escrow: '#13 担保台', all: '全部演示数据' };
  var SCOPE = { a2a: '互助单与账本', escrow: '#13 担保台', all: '全部演示数据' };
  var AI_PATH = { '/api/ai/tt-understand': '豚豚理解主人的话', '/api/ai/tt-reply': '豚豚闲聊回复', '/api/ai/tt-say': '豚豚说的话（发出前生成）', '/api/ai/chat': '通用对话', '/api/ai/order-draft': '#13 下单草稿', '/api/ai/review-brief': '#13 复核摘要' };
  var AI_ERR = { NOT_CONFIGURED: '未配置', RATE_LIMITED: '被限流', QUEUE_FULL: '排队已满', TIMEOUT: '超时', UPSTREAM_ERROR: '上游出错', BAD_OUTPUT: '输出不合格', INVALID_INPUT: '参数不对', NOT_FOUND: '接口不存在', FORBIDDEN_ORIGIN: '来源不允许', AUTH_REQUIRED: '未登录' };
  var TTSAY = [
    ['calls', '模型调用'], ['saig', 'SAIG 生成'], ['template', '用了模板'], ['rejected', '校验未过'], ['failed', '调用失败'],
    ['timeout', '超时'], ['skipped', '暂停/停用时跳过'], ['inflight', '生成中'], ['waiting', '等待生成']
  ];
  var ESC_TONE = { pending: 'blue', delivering: 'blue', confirming: 'amber', disputed: 'red', released: 'green', refunded: 'gray' };
  var ESC_ROLE = { reviewer: '人工复核员', system: '系统' }; // 同学用真实名字（接口返回 names）
  var ESC_NAMES = {};
  function escName(id) { return ESC_ROLE[id] || ESC_NAMES[id] || S.names[id] || id || ''; }
  var TABLES = { users: '账号', sessions: '登录会话', threads: '互助单', messages: 'A2A 消息', ledger: '账本流水', balances: '积分余额', asks: '主人决策', escrow_state: '#13 担保台快照', audit_log: '审计日志', ai_calls: '模型调用记录', settings: '系统设置', hub_meta: '引擎元数据', schema_migrations: '迁移记录' };
  var PATTERN_ICON = { mutual: 'swap', ring: 'route', burst: 'zap' };

  /* ================= 状态 ================= */
  var S = {
    me: null, demo: null, ov: null, names: {}, namesAt: 0,
    route: null, data: null, seq: 0, loading: false, lastAt: 0, syncErr: false,
    modal: null, dirty: false, timer: null,
    f: {
      users: { q: '', kind: '', status: '' },
      threads: { status: '', q: '' },
      ledger: { owner: '' },
      audit: { actor: '', action: '', limit: '200' }
    },
    raw: false, openRaw: {}, msgFilter: 'all', lastBackup: null, resetScope: 'a2a'
  };
  var root = $('#app');
  var view = null;

  /* ================= 接口 ================= */
  function fail(m, auth) { var e = new Error(m); e.auth = !!auth; return e; }
  function errText(j) { if (!j || j.error == null) return ''; return typeof j.error === 'string' ? j.error : (j.error.message || j.error.code || ''); }
  function req(method, url, body) {
    var opt = { method: method, credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } };
    if (method === 'POST') { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body || {}); }
    return fetch(url, opt).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (j) {
        var msg = errText(j);
        if ((res.status === 401 || res.status === 403) && url.indexOf('/api/admin/') === 0) { authLost(); throw fail(msg || '登录已失效', true); }
        if (!res.ok || !j || j.ok === false) throw fail(msg || ('请求失败（HTTP ' + res.status + '）'));
        return j;
      });
    }, function () { throw fail('连不上服务器，请确认豚豚服务正在运行'); });
  }
  function GET(u) { return req('GET', u); }
  function POST(u, b) { return req('POST', u, b); }
  function qs(o) {
    var out = [];
    Object.keys(o).forEach(function (k) { if (o[k] !== '' && o[k] != null) out.push(enc(k) + '=' + enc(o[k])); });
    return out.length ? '?' + out.join('&') : '';
  }

  /* ================= 名字 ================= */
  function absorbUsers(list) { (list || []).forEach(function (u) { if (u && u.id) S.names[u.id] = u.name; }); }
  function loadNames(force) {
    if (!force && S.namesAt && Date.now() - S.namesAt < 60000) return Promise.resolve();
    return GET('/api/admin/users').then(function (j) { absorbUsers(j.users); S.namesAt = Date.now(); }, noop);
  }
  function nameOf(id) { if (id === 'escrow') return '担保'; if (id === 'system') return '平台'; return S.names[id] || id || '—'; }
  function party(addr) {
    if (!addr) return '—';
    if (addr === 'system') return '平台';
    if (addr === 'desk') return '担保台';
    if (addr === '*') return '所有人';
    var m = /^(tt|owner):(.+)$/.exec(addr);
    if (!m) return nameOf(addr);
    return m[1] === 'tt' ? nameOf(m[2]) + '的豚豚' : nameOf(m[2]) + '（主人）';
  }

  /* ================= 小组件 ================= */
  function pill(text, tone, dot, title) {
    return '<span class="pill pill--' + (tone || 'gray') + '"' + (title ? ' title="' + esc(title) + '"' : '') + '>' + (dot ? '<i class="dot"></i>' : '') + esc(text) + '</span>';
  }
  function head(title, icon, sub, extra) {
    return '<div class="cd__head"><h2>' + (icon ? ic(icon) : '') + esc(title) + '</h2>' +
      (sub ? '<span class="sub">' + sub + '</span>' : '') +
      (extra ? '<div class="cd__extra">' + extra + '</div>' : '') + '</div>';
  }
  function card(o) {
    return '<section class="cd' + (o.flush ? ' cd--flush' : '') + (o.cls ? ' ' + o.cls : '') + '">' +
      (o.title ? head(o.title, o.icon, o.sub, o.extra) : '') + (o.body || '') + '</section>';
  }
  function empty(text, sm) {
    return '<div class="empty' + (sm ? ' empty--sm' : '') + '"><img src="assets/img/tt-chat.png" width="' + (sm ? 32 : 48) + '" height="' + (sm ? 28 : 42) + '" alt=""><p>' + esc(text) + '</p></div>';
  }
  function note(tone, icon, html, act) {
    return '<div class="note note--' + tone + '">' + ic(icon) + '<div class="note__body">' + html + '</div>' + (act ? '<div class="note__act">' + act + '</div>' : '') + '</div>';
  }
  function table(cols, rows, o) {
    o = o || {};
    if (!rows.length) return o.emptyHtml || empty(o.empty || '暂无数据', o.emptySm);
    var h = '<div class="tbl-wrap' + (o.wrap ? ' ' + o.wrap : '') + '"><table class="tbl' + (o.cls ? ' ' + o.cls : '') + '">' +
      (o.caption ? '<caption class="sr-only">' + esc(o.caption) + '</caption>' : '') + '<thead><tr>' +
      cols.map(function (c) { return '<th scope="col"' + (c.c ? ' class="' + c.c + '"' : '') + '>' + esc(c.t) + '</th>'; }).join('') + '</tr></thead><tbody>';
    rows.forEach(function (r) {
      h += '<tr' + (r.href ? ' data-href="' + esc(r.href) + '"' : '') + (r.cls ? ' class="' + r.cls + '"' : '') + '>' +
        r.cells.map(function (cell, i) { var c = cols[i] && cols[i].c; return '<td' + (c ? ' class="' + c + '"' : '') + '>' + cell + '</td>'; }).join('') + '</tr>';
    });
    return h + '</tbody></table></div>';
  }
  var PALETTE = ['#7FA8F8', '#F29B76', '#6CC19A', '#A994F0', '#EFB45A', '#5FBCD3', '#EC8BA6', '#8A9BC6'];
  function hashOf(s) { var h = 0; s = String(s || ''); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }
  function initial(name) {
    var n = String(name || '?').replace(/同学$/, '');
    if (n.length >= 2 && /^[小阿老]/.test(n)) return n.charAt(1);
    return n.charAt(0) || '?';
  }
  function av(id, name, o) {
    o = o || {};
    var color = o.color && /^#[0-9a-f]{3,8}$/i.test(o.color) ? o.color : PALETTE[hashOf(id) % PALETTE.length];
    return '<span class="av' + (o.size ? ' av--' + o.size : '') + '" style="background:' + color + '" aria-hidden="true">' +
      esc(o.initial || initial(name)) + (o.online ? '<i class="on-dot"></i>' : '') + '</span>';
  }
  function userLink(id, name) {
    if (!id) return '<span class="faint">—</span>';
    if (id === 'escrow') return '<span class="muted">担保</span>';
    return '<a class="lnk" href="#/users/' + enc(id) + '">' + esc(name || nameOf(id)) + '</a>';
  }
  function threadLink(id) {
    if (id && /^r_/.test(id)) return '<span class="mono" title="同学之间的请求（借 / 送积分），双方主人确认后划转虚拟积分">' + esc(id) + '</span>'; // 同学间请求没有互助单详情页
    if (id && /^desk:/.test(id)) return '<a class="lnk mono" href="#/escrow" title="#13 担保台订单（和互助单同一本账）">' + esc(id) + '</a>';
    return id ? '<a class="lnk mono" href="#/threads/' + enc(id) + '">' + esc(id) + '</a>' : '<span class="faint">—</span>';
  }
  function threadPill(t) {
    var s = TS[t.status] || { label: t.status, tone: 'gray' };
    var tone = t.status === 'closed' && t.result === 'refunded' ? 'gray' : s.tone;
    return pill(t.statusLabel || s.label, tone, true);
  }
  function levelPill(level, newbie) {
    if (!level) return '';
    return pill(level, LEVEL_TONE[level] || 'gray') + (newbie ? ' ' + pill('新手', 'violet') : '');
  }
  function meter(p, tone, label) {
    return '<div class="meter' + (tone ? ' meter--' + tone : '') + '" role="img" aria-label="' + esc(label || pct(p / 100, 0)) + '"><i style="' + wpct(p) + '"></i></div>';
  }
  function seg(key, opts, cur, act) {
    return '<div class="seg" role="group">' + opts.map(function (o) {
      var on = String(o[0]) === String(cur);
      return '<button type="button" data-act="' + (act || 'seg') + '" data-key="' + esc(key) + '" data-v="' + esc(o[0]) + '" aria-pressed="' + on + '"' + (on ? ' class="on"' : '') + '>' + esc(o[1]) + '</button>';
    }).join('') + '</div>';
  }
  function kpi(o) {
    var tag = o.href ? 'a' : 'div';
    return '<' + tag + ' class="cd kpi' + (o.tone ? ' kpi--' + o.tone : '') + '"' + (o.href ? ' href="' + esc(o.href) + '"' : '') + '>' +
      '<div class="kpi__label"><span class="kpi__icon">' + ic(o.icon) + '</span>' + esc(o.label) + '</div>' +
      (o.txt != null ? '<div class="kpi__val kpi__val--txt">' + esc(o.txt) + '</div>'
        : '<div class="kpi__val">' + esc(o.val) + (o.unit ? '<small>' + esc(o.unit) + '</small>' : '') + '</div>') +
      (o.sub ? '<div class="kpi__sub">' + esc(o.sub) + '</div>' : '') +
      (o.foot ? '<div class="kpi__foot">' + o.foot + '</div>' : '') + '</' + tag + '>';
  }
  function dl(rows) {
    return '<dl class="kv">' + rows.filter(Boolean).map(function (r) { return '<dt>' + esc(r[0]) + '</dt><dd>' + r[1] + '</dd>'; }).join('') + '</dl>';
  }
  function counter(id, max) { return '<span class="counter" data-counter="' + esc(id) + '" data-max="' + max + '">0/' + max + '</span>'; }
  function skeleton(kind) {
    if (kind === 'table') return '<div class="state"><div class="spin" role="status" aria-label="正在加载"></div><p>正在加载…</p></div>';
    return '<div class="sk" aria-busy="true"><div class="sk__row"><div class="sk__b"></div><div class="sk__b"></div><div class="sk__b"></div></div><div class="sk__b sk__b--tall"></div></div>';
  }
  function errorState(msg) {
    return '<section class="cd"><div class="state"><img src="assets/img/tt-chat.png" width="64" height="56" alt="">' +
      '<h2>没能加载这一页</h2><p>' + esc(msg || '出了点问题，请稍后再试。') + '</p>' +
      '<div class="btns"><button type="button" class="b b--primary b--sm" data-act="retry">' + ic('refund') + '重新加载</button>' +
      '<a class="b b--ghost b--sm" href="#/overview">回到总览</a></div></div></section>';
  }
  function uaShort(ua) {
    ua = String(ua || '');
    if (!ua) return '—';
    var b = /Edg\//.test(ua) ? 'Edge' : /MicroMessenger/.test(ua) ? '微信' : /HeadlessChrome/.test(ua) ? 'Headless Chrome' : /Chrome\//.test(ua) ? 'Chrome'
      : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : /curl|node|undici|python/i.test(ua) ? '脚本客户端' : '其他浏览器';
    var o = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
    return b + (o ? ' · ' + o : '');
  }
  function fmtDetail(d) {
    if (d == null || d === '') return '<span class="faint">—</span>';
    if (typeof d !== 'object') return esc(d);
    var parts = Object.keys(d).filter(function (k) { return d[k] != null && d[k] !== ''; }).map(function (k) {
      var v = d[k];
      if (typeof v === 'boolean') v = v ? '是' : '否';
      else if (k === 'sizeBytes') v = bytes(v);
      else if (typeof v === 'object') v = JSON.stringify(v);
      else if (DETAIL_VAL[v]) v = DETAIL_VAL[v];
      return '<span class="nowrap"><span class="muted">' + esc(DETAIL_KEY[k] || k) + '：</span>' + esc(v) + '</span>';
    });
    return parts.length ? parts.join('<span class="faint"> · </span>') : '<span class="faint">—</span>';
  }

  /* ================= 提示与弹窗 ================= */
  function toast(msg, kind) {
    var box = $('#toasts');
    if (!box) return;
    var t = doc.createElement('div');
    t.className = 'toast' + (kind ? ' toast--' + kind : '');
    t.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    t.innerHTML = ic(kind === 'error' ? 'alert' : kind === 'ok' ? 'checkCircle' : 'info') + '<span>' + esc(msg) + '</span>';
    box.appendChild(t);
    while (box.children.length > 4) removeToast(box.firstChild);
    setTimeout(function () {
      t.classList.add('toast--out');
      setTimeout(function () { removeToast(t); }, 260);
    }, kind === 'error' ? 5200 : 3200);
  }
  // 移除一条提示后，下面的提示平滑补位（FLIP：先记位置，移除后从旧位置过渡回来）
  function removeToast(t) {
    var box = t && t.parentNode;
    if (!box) return;
    var rest = $$('.toast', box).filter(function (x) { return x !== t; });
    var before = rest.map(function (x) { return x.getBoundingClientRect().top; });
    box.removeChild(t);
    if (!motionOn() || !rest.length || !rest[0].animate) return;
    rest.forEach(function (x, i) {
      var dy = before[i] - x.getBoundingClientRect().top;
      if (Math.abs(dy) > 0.5) x.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.22, 1, .36, 1)' });
    });
  }

  function openModal(o) {
    closeModal(true);
    var m = doc.createElement('div');
    m.className = 'mask';
    m.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mdT">' +
      '<div class="modal__head"><span class="modal__icon' + (o.danger ? ' modal__icon--danger' : '') + '">' + ic(o.icon || (o.danger ? 'alert' : 'info')) + '</span>' +
      '<h3 id="mdT">' + esc(o.title) + '</h3><button type="button" class="modal__x" data-m="close" aria-label="关闭">' + ic('x') + '</button></div>' +
      '<form novalidate autocomplete="off"><div class="modal__body">' + (o.body || '') + '<p class="modal__err" role="alert" hidden></p></div>' +
      '<div class="modal__foot"><button type="button" class="b b--ghost" data-m="close">' + esc(o.cancel || '取消') + '</button>' +
      '<button type="submit" class="b ' + (o.danger ? 'b--danger' : 'b--primary') + '" data-m="ok">' + esc(o.ok || '确认') + '</button></div></form></div>';
    doc.body.appendChild(m);
    var form = $('form', m), err = $('.modal__err', m), okBtn = $('[data-m="ok"]', m);
    var st = S.modal = { el: m, busy: false, prev: doc.activeElement };
    function showErr(t) { err.textContent = t || ''; err.hidden = !t; }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (st.busy || okBtn.disabled) return;
      showErr('');
      var res;
      try { res = o.submit(form); } catch (x) { showErr(x.message); return; }
      if (res === false) return;
      st.busy = true;
      var label = okBtn.textContent;
      okBtn.disabled = true; okBtn.classList.add('is-busy'); okBtn.textContent = '处理中…';
      Promise.resolve(res).then(function (v) {
        st.busy = false;
        closeModal();
        if (o.done) o.done(v);
      }, function (x) {
        st.busy = false;
        okBtn.disabled = false; okBtn.classList.remove('is-busy'); okBtn.textContent = label;
        if (!x || !x.auth) showErr((x && x.message) || '操作失败，请重试');
      });
    });
    m.addEventListener('mousedown', function (e) { if (e.target === m && !st.busy) closeModal(); });
    m.addEventListener('click', function (e) { if (e.target.closest('[data-m="close"]') && !st.busy) closeModal(); });
    if (o.init) o.init(form, okBtn);
    $$('[data-counter]', m).forEach(updateCounter);
    var first = $('[autofocus]', form) || $('input:not([type="hidden"]):not([type="radio"]):not([disabled]), textarea', form) || okBtn;
    setTimeout(function () { try { first.focus(); if (first.select && first.value) first.select(); } catch (e) { /* 忽略 */ } }, 30);
    setSync();
  }
  // instant：换成另一个弹窗时直接移除；否则播一个快速退场（期间不接收点击），播完再移除
  function closeModal(instant) {
    var st = S.modal;
    if (!st) return;
    S.modal = null;
    var el = st.el;
    if (instant === true || !motionOn()) { if (el.parentNode) el.parentNode.removeChild(el); }
    else {
      el.classList.add('is-out');
      el.setAttribute('aria-hidden', 'true');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 180);
    }
    if (st.prev && st.prev.focus && doc.contains(st.prev)) { try { st.prev.focus(); } catch (e) { /* 忽略 */ } }
    setSync();
  }
  function updateCounter(c) {
    var input = doc.getElementById(c.getAttribute('data-counter'));
    if (!input) return;
    var max = Number(c.getAttribute('data-max')) || 60, n = input.value.length;
    c.textContent = n + '/' + max;
    c.classList.toggle('counter--over', n > max);
  }

  /* ================= 登录 ================= */
  function showLogin(me, notice) {
    stopTimer();
    closeModal();
    S.me = null; S.route = null; S.data = null; view = null;
    var other = me && me.user && me.user.role !== 'admin' ? me.user : null;
    doc.title = '登录 · 豚豚互助管理后台';
    root.innerHTML = '<main class="login"><section class="cd login__card" aria-labelledby="lgT">' +
      '<div class="login__art"><img src="assets/img/tt-starhug.png" width="140" height="104" alt=""></div>' +
      '<h1 id="lgT">豚豚互助 · 管理后台</h1>' +
      '<p class="login__lead">登录后查看互助单、账本、风控与系统状态</p>' +
      '<form id="lgF" novalidate>' +
        (notice ? '<p class="login__err" role="alert">' + ic('alert') + '<span>' + esc(notice) + '</span></p>' : '') +
        (other ? note('amber', 'info', '当前浏览器登录的是同学账号「' + esc(other.name) + '」，没有后台权限，请用管理员账号登录。') : '') +
        '<div class="fld"><label for="lgId">管理员账号</label><input class="in" id="lgId" name="username" autocomplete="username" value="admin" spellcheck="false" autocapitalize="off" required></div>' +
        '<div class="fld"><label for="lgPw">密码</label><div class="pw"><input class="in" id="lgPw" name="password" type="password" autocomplete="current-password" required>' +
          '<button type="button" data-pw="lgPw" aria-label="显示密码" title="显示密码">' + ic('eye') + '</button></div></div>' +
        '<p class="login__err" id="lgErr" role="alert" hidden></p>' +
        '<button class="b b--primary b--lg b--block" type="submit" id="lgBtn">登录</button>' +
      '</form>' +
      (S.demo !== false ? '<p class="login__hint">' + ic('info') + '演示环境的初始密码见 README</p>' : '') +
      '<div class="login__foot">' + pill('虚拟积分沙盒 · 全部为虚构数据', 'blue') + '</div>' +
      '</section></main>';
    var f = $('#lgF'), idIn = $('#lgId'), pw = $('#lgPw'), btn = $('#lgBtn'), err = $('#lgErr');
    if (motionOn()) animIn($('.login__card'), 'ma-in', 0); // 登录卡片上浮出现
    setTimeout(function () { (idIn.value ? pw : idIn).focus(); }, 30);
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var id = idIn.value.trim(), p = pw.value;
      function showErr(t) { err.innerHTML = ic('alert') + '<span>' + esc(t) + '</span>'; err.hidden = false; replay(err, 'ma-shake'); }
      if (!id || !p) { showErr(!id ? '请输入管理员账号' : '请输入密码'); (!id ? idIn : pw).focus(); return; }
      err.hidden = true;
      btn.disabled = true; btn.textContent = '登录中…';
      POST('/api/auth/login', { id: id, password: p, admin: true }).then(function (j) {
        if (!j.user || j.user.role !== 'admin') throw fail('这个账号没有后台权限');
        S.me = j.user;
        startApp();
        toast('欢迎回来，' + j.user.name, 'ok');
      }).catch(function (x) {
        btn.disabled = false; btn.textContent = '登录';
        showErr(x.message || '登录失败，请重试');
        pw.value = ''; pw.focus();
      });
    });
  }
  function authLost() {
    if (!S.me) return;
    showLogin(null, '登录已失效或没有后台权限，请重新登录。');
  }
  function logout() {
    POST('/api/auth/logout', {}).catch(noop).then(function () {
      S.ov = null;
      showLogin(null);
      toast('已退出登录');
    });
  }

  /* ================= 外框与导航 ================= */
  var NAV = [
    { group: '运营' },
    { id: 'overview', label: '总览', icon: 'home2' },
    { id: 'users', label: '用户', icon: 'users' },
    { id: 'threads', label: '互助单', icon: 'clipboard', badge: function (ov) { return ov.threads.disputed; } },
    { id: 'ledger', label: '账本', icon: 'ledger', badge: function (ov) { return ov.ledger.reconcile.ok ? 0 : '!'; } },
    { group: '专项' },
    { id: 'escrow', label: '#13 担保台', icon: 'wallet', badge: function (ov) { return ov.escrow13.disputes; } },
    { id: 'risk', label: '风控（#14）', icon: 'flag' },
    { id: 'safety', label: '安全（#12）', icon: 'shield' },
    { id: 'ai', label: '模型（SAIG）', icon: 'robot' },
    { group: '系统' },
    { id: 'audit', label: '审计日志', icon: 'doc' },
    { id: 'system', label: '系统', icon: 'gear' }
  ];
  var TITLES = { overview: '总览', users: '用户', threads: '互助单', ledger: '账本', escrow: '#13 担保台', risk: '风控（#14）', safety: '安全（#12）', ai: '模型（SAIG）', audit: '审计日志', system: '系统' };

  function renderShell() {
    root.innerHTML = '<div class="ad-shell">' +
      '<aside class="ad-side" aria-label="后台导航">' +
        '<a class="ad-brand" href="#/overview" title="豚豚互助 · 管理后台"><img src="assets/img/tt-chat.png" width="40" height="35" alt=""><div><b>豚豚互助</b><small>管理后台</small></div></a>' +
        '<nav class="ad-nav" id="nav"></nav>' +
        '<div class="ad-side__foot"><b>' + ic('shield') + '虚拟积分沙盒</b>同学与互助单均为虚构示例<br><span id="proto"></span></div>' +
      '</aside>' +
      '<div class="ad-main">' +
        '<header class="ad-top"><div class="ad-title" id="title"></div><div class="ad-top__right">' +
          '<span class="sync" id="sync" role="status"><i></i><span>正在连接…</span></span>' +
          '<button type="button" class="b b--ghost b--sm b--icon" data-act="refresh" title="立即刷新" aria-label="立即刷新">' + ic('refund') + '</button>' +
          '<span id="mode"></span><span class="ad-sep" aria-hidden="true"></span>' +
          '<span class="ad-me" title="' + esc(S.me.id) + '">' + av(S.me.id, S.me.name, { size: 'sm' }) + esc(S.me.name) + '</span>' +
          '<button type="button" class="b b--ghost b--sm" data-act="logout">退出</button>' +
        '</div></header>' +
        '<main class="ad-view" id="view" tabindex="-1"></main>' +
      '</div></div>';
    view = $('#view');
    navPrimed = false;
    if (motionOn()) { animIn($('.ad-side'), 'ma-side', 0); animIn($('.ad-top'), 'ma-fade', 0); } // 外框第一次出现
    renderNav();
    renderMode();
  }
  /* 导航只建一次，之后原地更新选中项与徽标：这样选中高亮块能从上一项滑过去，自动刷新也不会整块重建 */
  var navPrimed = false;
  function renderNav() {
    var nav = $('#nav');
    if (!nav) return;
    var cur = S.route ? S.route.page : '';
    var ov = S.ov;
    if (!nav.firstChild) {
      nav.innerHTML = '<i class="ad-nav__ind" aria-hidden="true"></i>' + NAV.map(function (n) {
        if (n.group) return '<div class="ad-nav__group">' + esc(n.group) + '</div>';
        return '<a href="#/' + n.id + '" data-nav="' + n.id + '" title="' + esc(n.label) + '">' + ic(n.icon) + '<span>' + esc(n.label) + '</span></a>';
      }).join('');
    }
    NAV.forEach(function (n) {
      if (n.group) return;
      var a = $('a[data-nav="' + n.id + '"]', nav);
      if (!a) return;
      var on = n.id === cur;
      a.classList.toggle('on', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      var c = ov && n.badge ? n.badge(ov) : 0;
      var b = $('.cnt', a);
      if (!c) { if (b) a.removeChild(b); return; }
      var txt = String(c), changed = !b || b.textContent !== txt;
      if (!b) { b = doc.createElement('b'); b.className = 'cnt'; a.appendChild(b); }
      b.title = c === '!' ? '账本不平' : c + ' 件待处理';
      if (b.textContent !== txt) b.textContent = txt;
      if (changed && navPrimed) replay(b, 'ma-bump'); // 待处理数变了才弹一下，首次显示不弹
    });
    if (ov) navPrimed = true;
    placeInd(nav);
  }
  // 选中高亮块：第一次直接就位，之后平移到新选中项（只动 transform）
  function placeInd(nav, instant) {
    var ind = $('.ad-nav__ind', nav), a = $('a.on', nav);
    if (!ind) return;
    if (!a) { ind.classList.remove('is-on'); nav.classList.remove('has-ind'); return; }
    var jump = instant || !ind.classList.contains('is-on');
    if (jump) ind.classList.add('no-tr');
    ind.style.height = a.offsetHeight + 'px';
    ind.style.transform = 'translateY(' + a.offsetTop + 'px)';
    if (jump) { void ind.offsetWidth; ind.classList.remove('no-tr'); }
    ind.classList.add('is-on');
    nav.classList.add('has-ind');
  }
  function renderMode() {
    var el = $('#mode');
    if (!el) return;
    var demo = S.ov ? S.ov.demo : S.demo;
    el.innerHTML = demo == null ? '' : demo
      ? '<span class="pill pill--amber pill--lg" title="演示模式：未登录也能以虚构同学身份体验；正式上线请设置 TUNTUN_DEMO=0"><i class="dot"></i>演示模式</span>'
      : '<span class="pill pill--green pill--lg" title="上线模式：所有操作都需要登录"><i class="dot"></i>上线模式</span>';
    var pr = $('#proto');
    if (pr && S.ov) pr.textContent = '协议 ' + S.ov.protocol;
  }
  // animate：进入页面时标题轻轻浮上来；内容没变就不重写（自动刷新时不闪）
  function setTitle(title, crumbs, animate) {
    var el = $('#title');
    if (!el) return;
    var html = (crumbs && crumbs.length ? '<nav class="ad-crumb" aria-label="当前位置">' + crumbs.map(function (c) {
      return '<a href="' + esc(c.href) + '">' + esc(c.label) + '</a>' + ic('chevRight');
    }).join('') + '</nav>' : '') + '<h1>' + esc(title) + '</h1>';
    if (el.getAttribute('data-html') !== html) {
      el.innerHTML = html;
      el.setAttribute('data-html', html);
      if (animate && motionOn()) $$(':scope > *', el).forEach(function (x) { animIn(x, 'ma-title', 0); });
    }
    doc.title = title + ' · 豚豚互助管理后台';
  }
  function setSync(state) {
    var el = $('#sync');
    if (!el) return;
    var txt;
    if (state === 'loading') txt = '刷新中…';
    else if (state === 'error') txt = '刷新失败，稍后自动重试';
    else if (S.modal || S.dirty || editing()) { state = 'paused'; txt = '编辑中，自动刷新已暂停'; }
    else txt = S.lastAt ? '每 10 秒自动刷新 · ' + clock(S.lastAt) : '每 10 秒自动刷新';
    el.className = 'sync' + (state ? ' sync--' + state : '');
    el.lastChild.textContent = txt;
    el.title = txt;
  }
  function refreshOv() {
    return GET('/api/admin/overview').then(function (ov) { S.ov = ov; renderNav(); renderMode(); }, noop);
  }

  /* ================= 路由与加载 ================= */
  function parseHash() {
    var h = location.hash.replace(/^#\/?/, '');
    var qi = h.indexOf('?');
    var qstr = qi >= 0 ? h.slice(qi + 1) : '';
    if (qi >= 0) h = h.slice(0, qi);
    var parts = h.split('/').filter(Boolean).map(function (p) { try { return decodeURIComponent(p); } catch (e) { return p; } });
    var page = parts[0] || 'overview';
    var q = {};
    qstr.split('&').forEach(function (kv) {
      if (!kv) return;
      var i = kv.indexOf('=');
      try { q[decodeURIComponent(i < 0 ? kv : kv.slice(0, i))] = decodeURIComponent((i < 0 ? '' : kv.slice(i + 1)).replace(/\+/g, ' ')); } catch (e) { /* 忽略 */ }
    });
    var key = TITLES[page] ? page : 'notfound';
    if (parts[1] && (page === 'users' || page === 'threads')) key = page + 'Detail';
    else if (parts[1]) key = 'notfound';
    return { page: page, id: parts[1] || null, q: q, key: key };
  }
  function applyQuery(r) {
    var q = r.q;
    if (r.key === 'threads') { if ('q' in q) S.f.threads.q = q.q; if ('status' in q) S.f.threads.status = q.status; }
    if (r.key === 'users') { if ('q' in q) S.f.users.q = q.q; if ('kind' in q) S.f.users.kind = q.kind; if ('status' in q) S.f.users.status = q.status; }
    if (r.key === 'ledger' && 'owner' in q) S.f.ledger.owner = q.owner;
    if (r.key === 'audit') { if ('actor' in q) S.f.audit.actor = q.actor; if ('action' in q) S.f.audit.action = q.action; }
  }
  function body() { return $('#body'); }

  function go() {
    if (!S.me || !view) return;
    var r = parseHash();
    applyQuery(r);
    S.route = r; S.data = null; S.dirty = false; S.openRaw = {}; S.msgFilter = 'all'; S.syncErr = false;
    closeModal();
    renderNav();
    var P = PAGES[r.key];
    setTitle(P.title || TITLES[r.page], P.crumbs ? P.crumbs(r) : null, true);
    view.innerHTML = P.shell ? P.shell(r) : '<div id="body" class="stack"></div>';
    body().innerHTML = skeleton(P.skel);
    if (P.shell && motionOn()) $$(':scope > *', view).forEach(function (el) { animIn(el, 'ma-in', 0); }); // 列表页的外壳（工具栏 + 表格卡片）先浮上来
    window.scrollTo(0, 0);
    load('nav');
  }
  /* mode：nav 首次进入；filter 改筛选；auto 自动刷新；action 操作之后；manual 手动刷新 */
  function load(mode) {
    var r = S.route;
    if (!r) return Promise.resolve();
    var P = PAGES[r.key], seq = ++S.seq;
    S.loading = true;
    setSync('loading');
    var b = body();
    if (b && mode === 'filter') b.classList.add('is-loading');
    return Promise.resolve().then(function () { return P.load(r); }).then(function (data) {
      if (seq !== S.seq || S.route !== r) return;
      S.data = data; S.syncErr = false;
      S.lastAt = Date.now();
      paint(mode !== 'nav' && mode !== 'filter', mode === 'nav'); // 只有进入页面（nav）才播入场
    }, function (e) {
      if (seq !== S.seq || S.route !== r || e.auth) return;
      if (mode === 'nav' || mode === 'filter' || !S.data) {
        var bb = body();
        if (bb) { bb.classList.remove('is-loading'); bb.innerHTML = errorState(e.message); }
      } else if (!S.syncErr) {
        toast('刷新失败：' + e.message, 'error');
      }
      S.syncErr = true;
    }).then(function () {
      if (seq !== S.seq) return;
      S.loading = false;
      setSync(S.syncErr ? 'error' : '');
    });
  }
  // enter：本次是「进入页面」后的第一次绘制，播入场；自动刷新、筛选、操作后的重绘都不播
  function paint(keepScroll, enter) {
    var r = S.route, P = PAGES[r.key], b = body();
    if (!b || !S.data) return;
    var keep = keepScroll ? $$('.tbl-wrap, .scroll, pre.json', b).map(function (el) { return [el.scrollTop, el.scrollLeft]; }) : [];
    b.classList.remove('is-loading');
    b.innerHTML = P.render(S.data, r);
    if (keep.length) $$('.tbl-wrap, .scroll, pre.json', b).forEach(function (el, i) { if (keep[i]) { el.scrollTop = keep[i][0]; el.scrollLeft = keep[i][1]; } });
    if (P.title2) setTitle(P.title2(S.data, r), P.crumbs ? P.crumbs(r) : null, enter);
    if (P.after) P.after(S.data, r);
    if (enter) enterView(b, !P.shell);
  }
  function afterAction() { refreshOv(); S.dirty = false; return load('action'); }

  function editing() {
    var a = doc.activeElement;
    if (!a || !view || !view.contains(a) || a.hasAttribute('data-filter')) return false;
    if (a.tagName === 'TEXTAREA' || a.tagName === 'SELECT') return !a.hasAttribute('data-filter-select') && !a.hasAttribute('data-change');
    return a.tagName === 'INPUT' && !/^(checkbox|radio|button|submit)$/i.test(a.type);
  }
  function tick() {
    if (!S.me || doc.visibilityState !== 'visible') return;
    if (!S.route || S.route.key !== 'overview') refreshOv();
    if (S.loading) return;
    if (S.modal || S.dirty || editing()) { setSync(); return; }
    load('auto');
  }
  function startTimer() { stopTimer(); S.timer = setInterval(tick, 10000); }
  function stopTimer() { if (S.timer) clearInterval(S.timer); S.timer = null; }

  function startApp() {
    renderShell();
    if (!/^#\/./.test(location.hash)) history.replaceState(null, '', '#/overview');
    refreshOv();
    loadNames(true);
    go();
    startTimer();
  }

  /* ================= 页面：总览 ================= */
  var PAGES = {};
  PAGES.overview = {
    title: '总览',
    load: function () {
      return Promise.all([GET('/api/admin/overview'), GET('/api/admin/threads?status=disputed&limit=50'), GET('/api/admin/escrow')])
        .then(function (r) { return { ov: r[0], disputed: r[1].threads || [], esc: r[2] }; });
    },
    after: function (d) { S.ov = d.ov; renderNav(); renderMode(); },
    render: function (d) {
      var ov = d.ov, u = ov.users, th = ov.threads, lg = ov.ledger, ai = ov.ai, e13 = ov.escrow13;
      var disputes = (th.disputed || 0) + (e13.disputes || 0);
      var closed = th.byStatus.closed || 0;
      var aiTone = ai.calls && ai.okRate != null && ai.okRate < 0.9 ? 'amber' : 'violet';
      var kpis = [
        kpi({ href: '#/users', icon: 'users', label: '用户', val: num(u.total), unit: '人',
          sub: '虚构同学 ' + u.seed + ' · 注册 ' + u.registered + ' · 管理员 ' + u.staff,
          foot: u.banned ? pill('已停用 ' + u.banned + ' 人', 'red', true) : pill('没有停用的账号', 'green', true) }),
        kpi({ icon: 'pulse', tone: 'green', label: '在线', val: num(u.online), unit: '人',
          sub: '有效登录会话 ' + num(u.sessions) + ' 个',
          foot: ov.simulate ? pill('离线同学由系统模拟', 'blue', true) : pill('系统模拟已关闭', 'gray', true) }),
        kpi({ href: '#/threads', icon: 'clipboard', label: '进行中的互助单', val: num(th.open), unit: '单',
          sub: '累计 ' + num(th.total) + ' 单 · 已完成 ' + num(closed) + ' 单',
          foot: th.total ? meter(th.open / th.total * 100, '', '进行中占比 ' + pct(th.open / th.total, 0)) : '' }),
        kpi({ href: th.disputed ? '#/threads?status=disputed' : (e13.disputes ? '#/escrow' : '#/threads'), icon: 'flag', tone: disputes ? 'amber' : 'green',
          label: '待复核争议', val: num(disputes), unit: '件', sub: '互助单 ' + th.disputed + ' · #13 担保台 ' + e13.disputes,
          foot: disputes ? pill('需要人工处理', 'amber', true) : pill('暂时没有争议', 'green', true) }),
        kpi({ href: '#/ledger', icon: 'ledger', tone: lg.reconcile.ok ? 'green' : 'red', label: '账本对账', txt: lg.reconcile.ok ? '已对平' : '不平',
          sub: '担保中 ' + num(lg.reconcile.escrow) + ' 积分 · 流水 ' + num(lg.entries) + ' 条',
          foot: e13.reconcileOk ? pill('#13 担保台对账正常', 'green', true) : pill('#13 担保台对账异常', 'red', true) }),
        kpi({ href: '#/ai', icon: 'robot', tone: aiTone, label: '模型调用成功率', val: ai.okRate == null ? '—' : pct(ai.okRate),
          sub: ai.calls ? '近 24 小时 ' + num(ai.calls) + ' 次 · 平均 ' + (ai.avgMs == null ? '—' : num(ai.avgMs) + ' ms') : '近 24 小时没有模型调用',
          foot: ai.configured ? pill('已配置 · ' + ai.model, 'green', true) : pill('未配置 · 规则兜底', 'gray', true) })
      ];

      // 状态分布
      var segs = '', leg = '', total = th.total || 0;
      TSTATUS.forEach(function (s) {
        var n = th.byStatus[s[0]] || 0;
        if (!n) return;
        segs += '<i class="c-' + s[0] + '" style="' + wpct(n / total * 100) + '" title="' + esc(s[1] + ' ' + n + ' 单') + '"></i>';
        leg += '<span><i class="c-' + s[0] + '"></i>' + esc(s[1]) + ' <b>' + n + '</b></span>';
      });
      var aria = TSTATUS.filter(function (s) { return th.byStatus[s[0]]; }).map(function (s) { return s[1] + ' ' + th.byStatus[s[0]] + ' 单'; }).join('，');
      var dist = total ? '<div class="sbar" role="img" aria-label="' + esc('互助单状态分布：' + aria) + '">' + segs + '</div><div class="legend">' + leg + '</div>'
        : empty('还没有互助单。同学们发出第一单后，这里会显示各状态的占比。', true);
      var flowMax = Math.max(lg.volume24h, lg.released24h, lg.refunded24h, 1);
      var flow = '<div class="bars">' + [['冻结进担保', lg.volume24h, ''], ['放款给接单同学', lg.released24h, 'green'], ['退回给下单同学', lg.refunded24h, 'amber']].map(function (x) {
        return '<div class="bar-row"><span class="bar-row__label">' + esc(x[0]) + '</span>' + meter(x[1] / flowMax * 100, x[2], x[0] + ' ' + num(x[1]) + ' 积分') + '<span class="bar-row__val">' + num(x[1]) + ' 积分</span></div>';
      }).join('') + '</div>';
      var distCard = card({ title: '互助单状态分布', icon: 'layers', sub: '共 ' + num(total) + ' 单',
        extra: '<a class="b b--ghost b--sm" href="#/threads">查看全部' + ic('chevRight') + '</a>',
        body: dist + '<div style="height:24px"></div>' + head('近 24 小时积分流转', 'coins', '账本流水 ' + num(lg.entries) + ' 条') + flow });

      // 待处理
      var items = [];
      d.disputed.forEach(function (t) {
        var dp = t.dispute || {};
        items.push({ at: dp.at || t.createdAt, html: '<div class="li"><span class="li__icon li__icon--amber">' + ic('flag') + '</span><div style="min-width:0">' +
          '<div class="li__title">' + esc(t.title) + ' <span class="faint mono">' + esc(t.id) + '</span></div>' +
          '<div class="li__sub">' + esc(nameOf(dp.by) + ' 发起争议：' + (dp.reason || '有疑问')) + ' · 冻结 ' + num(t.frozen) + ' 积分 · ' + T(dp.at, 'ago') + '</div></div>' +
          '<a class="b b--outline b--sm" href="#/threads/' + enc(t.id) + '">去复核</a></div>' });
      });
      var escList = {};
      (d.esc.list || []).forEach(function (o) { escList[o.id] = o; });
      (d.esc.disputes || []).forEach(function (x) {
        var dp = x.dispute || {}, o = escList[x.id] || {};
        items.push({ at: dp.at || x.createdAt, html: '<div class="li"><span class="li__icon li__icon--violet">' + ic('wallet') + '</span><div style="min-width:0">' +
          '<div class="li__title">#13 ' + esc(x.title) + ' <span class="faint mono">' + esc(o.no || '') + '</span></div>' +
          '<div class="li__sub">' + esc((ESC_ROLE[dp.by] || dp.by || '当事人') + ' 发起争议：' + (dp.reason || '')) + ' · ' + cents(x.amount) + ' 积分 · ' + T(dp.at, 'ago') + '</div></div>' +
          '<a class="b b--outline b--sm" href="#/escrow">去裁决</a></div>' });
      });
      items.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
      var todo = card({ title: '待处理', icon: 'bell', sub: items.length ? items.length + ' 件' : '',
        body: items.length ? '<div class="list">' + items.map(function (x) { return x.html; }).join('') + '</div>' : empty('暂时没有需要处理的争议，大家都很顺利～') });

      // 系统条
      var strip = card({ title: '系统', icon: 'gear', extra: '<a class="b b--ghost b--sm" href="#/system">系统设置' + ic('chevRight') + '</a>',
        body: '<div class="strip">' +
          '<div><small>运行模式</small><b>' + (ov.demo ? '演示模式' : '上线模式') + '</b></div>' +
          '<div><small>已运行</small><b class="tnum">' + esc(dur(ov.uptimeSec)) + '</b></div>' +
          '<div><small title="' + esc(ov.db.file) + '">数据库 · ' + esc(ov.db.file === ':memory:' ? '内存' : ov.db.file) + '</small><b class="tnum">' + esc(bytes(ov.db.sizeBytes)) + '</b></div>' +
          '<div><small>A2A 协议</small><b class="mono">' + esc(ov.protocol) + '</b></div>' +
          '<div><small>离线同学由系统模拟</small>' + simSwitch(ov.simulate) + '</div>' +
        '</div>' });

      return '<div class="kpis kpis--6">' + kpis.join('') + '</div>' +
        '<div class="grid g-ov">' + distCard + todo + '</div>' + strip;
    }
  };
  function simSwitch(on) {
    return '<label class="sw sw--sm"><input type="checkbox" data-change="simulate"' + (on ? ' checked' : '') + '><i></i><span>' + (on ? '已开启' : '已关闭') + '</span></label>';
  }

  /* ================= 页面：用户 ================= */
  PAGES.users = {
    title: '用户', skel: 'table',
    shell: function () {
      var f = S.f.users;
      return '<section class="cd cd--flush"><div class="tb">' +
        '<label class="search"><span class="sr-only">搜索用户</span>' + ic('search') + '<input class="in" type="search" data-filter="users.q" placeholder="搜索账号或昵称" value="' + esc(f.q) + '"></label>' +
        seg('users.kind', [['', '全部类型'], ['seed', '虚构同学'], ['registered', '注册同学'], ['staff', '管理员']], f.kind) +
        seg('users.status', [['', '全部状态'], ['active', '正常'], ['banned', '已停用']], f.status) +
        '<span class="tb__count" id="cnt"></span></div><div id="body"></div></section>';
    },
    load: function () {
      var f = S.f.users;
      return GET('/api/admin/users' + qs({ q: f.q.trim(), kind: f.kind, status: f.status })).then(function (j) { absorbUsers(j.users); return j; });
    },
    after: function (d) { var c = $('#cnt'); if (c) c.textContent = '共 ' + d.users.length + ' 人'; },
    render: function (d) {
      var f = S.f.users;
      var rows = d.users.map(function (u) {
        var k = KIND[u.kind] || [u.kind, 'gray'];
        return { href: '#/users/' + enc(u.id), cls: u.status === 'banned' ? 'is-off' : '', cells: [
          '<span class="who">' + av(u.id, u.name, { online: u.online }) + '<span class="who__txt"><b><a class="lnk lnk--plain" href="#/users/' + enc(u.id) + '">' + esc(u.name) + '</a></b><small class="mono">' + esc(u.id) + '</small></span></span>',
          pill(k[0], k[1]),
          u.building ? esc(u.building) + '<span class="t2">' + esc(u.major || '') + '</span>' : '<span class="faint">—</span>',
          u.balance == null ? '<span class="faint">—</span>' : num(u.balance),
          u.credit == null ? '<span class="faint">—</span>' : '<b class="tnum">' + u.credit + '</b> ' + levelPill(u.creditLevel),
          num(u.threads),
          u.status === 'banned' ? pill('已停用', 'red', true, u.banReason ? '原因：' + u.banReason : '') : pill('正常', 'green', true),
          u.online ? '<span class="nowrap"><i class="dot-on"></i>在线</span>' : (u.lastLoginAt ? T(u.lastLoginAt, 'ago') : '<span class="faint">从未登录</span>')
        ] };
      });
      return table([{ t: '同学' }, { t: '类型' }, { t: '楼栋 · 专业' }, { t: '积分余额', c: 'r' }, { t: '信用分' }, { t: '互助单', c: 'r' }, { t: '状态' }, { t: '最近登录' }], rows,
        { caption: '用户列表', empty: f.q || f.kind || f.status ? '没有符合条件的用户，换个关键词试试。' : '还没有用户。' });
    }
  };

  /* ================= 页面：用户详情 ================= */
  PAGES.usersDetail = {
    title: '用户详情',
    crumbs: function () { return [{ label: '用户', href: '#/users' }]; },
    load: function (r) { return GET('/api/admin/users/' + enc(r.id)).then(function (d) { S.names[d.user.id] = d.user.name; return d; }); },
    title2: function (d) { return d.user.name; },
    render: function (d) {
      var u = d.user, p = d.profile || {}, c = d.credit, k = KIND[u.kind] || [u.kind, 'gray'];
      var isAdmin = u.role === 'admin';
      var acts = isAdmin
        ? '<span class="muted" style="font-size:13px">管理员账号不能停用</span>'
        : u.status === 'banned'
          ? '<button type="button" class="b b--outline b--sm" data-act="unban" data-id="' + esc(u.id) + '" data-name="' + esc(u.name) + '">' + ic('checkCircle') + '恢复账号</button>'
          : '<button type="button" class="b b--danger-o b--sm" data-act="ban" data-id="' + esc(u.id) + '" data-name="' + esc(u.name) + '">' + ic('ban') + '停用账号</button>';
      acts += '<button type="button" class="b b--ghost b--sm" data-act="resetpw" data-id="' + esc(u.id) + '" data-name="' + esc(u.name) + '">' + ic('lock') + '重设密码</button>';
      if (!isAdmin) acts += '<a class="b b--ghost b--sm" href="#/threads?q=' + enc(u.id) + '">' + ic('clipboard') + '互助单</a><a class="b b--ghost b--sm" href="#/ledger?owner=' + enc(u.id) + '">' + ic('ledger') + '账本</a>';

      var hero = '<section class="cd"><div class="hero2">' + av(u.id, u.name, { size: 'lg', color: p.color, initial: p.initial, online: u.online }) +
        '<div class="hero2__main"><div class="hero2__title"><h2>' + esc(u.name) + '</h2>' + pill(k[0], k[1]) +
          (u.status === 'banned' ? pill('已停用', 'red', true) : pill('正常', 'green', true)) + (u.online ? pill('在线', 'green') : '') + '</div>' +
        '<div class="hero2__meta"><span>' + ic('user') + '<span class="mono">' + esc(u.id) + '</span></span>' +
          (u.building ? '<span>' + ic('home2') + esc(u.building) + (u.major ? ' · ' + esc(u.major) : '') + '</span>' : '') +
          (u.persona ? '<span>' + ic('smile') + '豚豚性格：' + esc(PERSONA[u.persona] || u.persona) + '</span>' : '') +
          '<span>' + ic('calendar') + '注册于 ' + T(u.createdAt) + '</span>' +
          '<span>' + ic('clock') + '最近登录 ' + (u.lastLoginAt ? T(u.lastLoginAt, 'ago') : '从未登录') + '</span></div></div>' +
        '<div class="hero2__acts">' + acts + '</div></div></section>';

      var banned = u.status === 'banned' ? note('red', 'ban', '<b>该账号已停用</b>' + (u.banReason ? '：' + esc(u.banReason) : '') + '。停用期间不能登录，豚豚也不会被匹配到新的互助单。',
        '<button type="button" class="b b--outline b--sm" data-act="unban" data-id="' + esc(u.id) + '" data-name="' + esc(u.name) + '">恢复账号</button>') : '';

      // 余额与资料
      var bal = card({ title: '积分余额', icon: 'coins', body: u.balance == null
        ? '<p class="muted" style="margin:0">管理员账号没有积分账户。</p>'
        : '<div class="big-num">' + num(u.balance) + '<small>积分</small></div><p class="muted" style="margin:8px 0 0;font-size:12.5px">虚拟积分，只在互助单的下单、接单与担保之间流转。</p>' });
      var rules = d.rules || {}, pol = d.policy;
      var kinds = rules.kinds || p.kinds || [];
      var prof = isAdmin ? '' : card({ title: '资料与接单偏好', icon: 'user', extra: d.rules ? pill('主人自定义', 'blue') : '', body: dl([
        ['常住楼栋', esc(p.building || u.building || '—')],
        ['专业年级', esc(p.major || u.major || '—')],
        ['性格描述', esc(p.trait || '—')],
        ['接单类型', kinds.length ? kinds.map(function (x) { return pill(x, 'blue'); }).join(' ') : '<span class="faint">—</span>'],
        ['最低跑腿费', (rules.minFee != null ? rules.minFee : p.minFee) != null ? num(rules.minFee != null ? rules.minFee : p.minFee) + ' 积分' : '—'],
        ['最远距离', (rules.maxDist || p.maxDist) ? num(rules.maxDist || p.maxDist) + ' 米' : '—'],
        rules.paused ? ['接单状态', pill('暂停接单', 'amber')] : null,
        ['隐私设置', pol && pol.share ? esc('可对外说：' + (Object.keys(pol.share).filter(function (x) { return pol.share[x]; }).map(function (x) { return FIELD[x] || x; }).join('、') || '都不说')) +
          ((pol.blacklist || []).length ? '<br><span class="muted">黑名单 ' + pol.blacklist.length + ' 人：' + esc(pol.blacklist.map(nameOf).join('、')) + '</span>' : '') : '<span class="muted">使用默认隐私设置</span>']
      ]) });

      // 信用分
      var credit;
      if (!c) credit = card({ title: '信用分', icon: 'award', body: empty(isAdmin ? '管理员不参与互助，没有信用分。' : '还没有信用分数据。', true) });
      else {
        var cb = (c.breakdown || []).map(function (b) {
          var v = Number(b.points) || 0;
          return '<div class="cb__row"><span class="cb__label">' + esc(b.label) + '</span><div class="cb__track" role="img" aria-label="' + esc(b.label + ' ' + v + ' 分') + '"><i class="' + (v < 0 ? 'neg' : '') + '" style="' + wpct(Math.abs(v) / 40 * 100) + '"></i></div>' +
            '<span class="cb__pts' + (v < 0 ? ' neg' : v === 0 ? ' zero' : '') + '">' + (v > 0 ? '+' : v < 0 ? '−' : '') + esc(num(Math.abs(v))) + '</span>' +
            '<span class="cb__formula">' + esc(b.value) + '</span></div>';
        }).join('');
        var cnt = c.counts || {};
        var chips = [['总单数', cnt.total], ['下单', cnt.asRequester], ['接单', cnt.asProvider], ['完成', cnt.completed], ['超时', cnt.timeout], ['争议', cnt.disputed], ['取消', cnt.cancelled], ['收到评价', cnt.ratings]]
          .filter(function (x) { return x[1] != null; }).map(function (x) { return '<span class="stat-chip">' + esc(x[0]) + '<b>' + num(x[1]) + '</b></span>'; }).join('');
        var inv = (c.involved || []).length ? note('amber', 'flag', '<b>刷分线索</b>：' + c.involved.map(function (f) { return esc(f.label) + (f.core ? '（核心）' : '（相关）'); }).join('、'), '<a class="b b--ghost b--sm" href="#/risk">查看风控</a>') : '';
        credit = card({ title: '信用分', icon: 'award', extra: levelPill(c.level, c.newbie), body:
          '<div class="grid" style="grid-template-columns:auto minmax(0,1fr);gap:24px;align-items:center"><div class="score"><b>' + esc(c.score) + '</b><small>/ 100</small></div><div class="stat-chips">' + chips + '</div></div>' +
          '<div style="height:16px"></div><div class="cb">' + cb + '</div>' + (inv ? '<div style="height:16px"></div>' + inv : '') });
      }

      // 相关互助单
      var thRows = (d.threads || []).map(function (t) {
        var role = t.requester === u.id ? '下单' : t.provider === u.id ? '接单' : '被邀约';
        var other = t.requester === u.id ? t.provider : t.requester;
        return { href: '#/threads/' + enc(t.id), cells: [
          threadLink(t.id), '<span class="clip" style="display:block">' + esc(t.title) + '</span>', pill(role, role === '下单' ? 'blue' : role === '接单' ? 'green' : 'gray'),
          other ? userLink(other, other === t.requester ? t.requesterName : t.providerName) : '<span class="faint">—</span>',
          threadPill(t), num(t.fee), T(t.createdAt)
        ] };
      });
      var threads = card({ title: '相关互助单', icon: 'clipboard', flush: true, sub: '最近 ' + thRows.length + ' 单',
        body: table([{ t: '单号' }, { t: '标题' }, { t: '身份' }, { t: '对方' }, { t: '状态' }, { t: '跑腿费', c: 'r' }, { t: '创建时间' }], thRows, { wrap: 'tbl-wrap--sm', empty: 'TA 还没有参与过互助单。' }) });

      var lgRows = (d.ledger || []).map(function (e) {
        var k2 = LEDGER_KIND[e.kind] || [e.kind, 'gray'];
        var out = e.from === u.id;
        return { cells: [T(e.at), threadLink(e.tid), pill(k2[0], k2[1]),
          '<span class="' + (out ? 'amt-minus' : 'amt-plus') + '">' + (out ? '−' : '+') + num(e.amount) + '</span>',
          '<span class="muted">' + esc(e.note || '') + '</span>'] };
      });
      var ledger = card({ title: '积分流水', icon: 'ledger', flush: true, sub: '最近 ' + lgRows.length + ' 条',
        body: table([{ t: '时间' }, { t: '互助单' }, { t: '类型' }, { t: '变动', c: 'r' }, { t: '说明' }], lgRows, { wrap: 'tbl-wrap--sm', empty: '还没有积分流水。', emptySm: true }) });

      var sRows = (d.sessions || []).map(function (s) {
        return { cells: [T(s.createdAt), T(s.lastSeenAt, 'ago'), '<span class="mono">' + esc(s.ip || '—') + '</span>', '<span class="nowrap" title="' + esc(s.ua || '') + '">' + esc(uaShort(s.ua)) + '</span>'] };
      });
      var sessions = card({ title: '登录会话', icon: 'lock', flush: true, sub: sRows.length + ' 个有效',
        body: table([{ t: '登录于' }, { t: '最近活动' }, { t: 'IP' }, { t: '设备' }], sRows, { wrap: 'tbl-wrap--sm', empty: '当前没有有效的登录会话。', emptySm: true }) });

      var audit = card({ title: '审计记录', icon: 'doc', flush: true, extra: '<a class="b b--ghost b--sm" href="#/audit?actor=' + enc(u.id) + '">全部日志' + ic('chevRight') + '</a>',
        body: auditTable(d.audit || [], { wrap: 'tbl-wrap--sm', empty: '没有和 TA 有关的审计记录。', emptySm: true }) });

      return hero + banned +
        '<div class="grid g-side"><div class="stack">' + bal + prof + '</div>' + credit + '</div>' +
        threads + '<div class="grid g2">' + ledger + sessions + '</div>' + audit;
    }
  };

  function banModal(id, name, preset) {
    openModal({
      title: '停用「' + name + '」的账号', danger: true, icon: 'ban', ok: '确认停用',
      body: '<p>停用后 TA 将不能登录，豚豚也不会再被匹配到新的互助单；进行中的单照常结算。可以随时恢复。</p>' +
        '<div class="fld"><div class="fld__row"><label for="mReason">停用原因</label>' + counter('mReason', 60) + '</div>' +
        '<input class="in in--wide" id="mReason" maxlength="60" value="' + esc(preset || '') + '" placeholder="例如：疑似与他人互刷好评"></div>' +
        '<div class="chips">' + ['疑似刷分', '骚扰其他同学', '多次恶意取消', '违反互助约定'].map(function (t) {
          return '<button type="button" class="chip-btn" data-fill="mReason" data-v="' + esc(t) + '">' + esc(t) + '</button>';
        }).join('') + '</div>',
      submit: function (f) {
        var r = $('#mReason', f).value.trim();
        if (!r) throw new Error('请写明停用原因，它会记入审计日志');
        return POST('/api/admin/users/' + enc(id) + '/status', { status: 'banned', reason: r });
      },
      done: function () { S.names[id] = name; toast('已停用「' + name + '」', 'ok'); afterAction(); }
    });
  }
  function unbanModal(id, name) {
    openModal({
      title: '恢复「' + name + '」的账号', icon: 'checkCircle', ok: '确认恢复',
      body: '<p>恢复后 TA 可以重新登录，豚豚也会重新参与匹配。</p>' +
        '<div class="fld"><div class="fld__row"><label for="mReason">备注（可选）</label>' + counter('mReason', 60) + '</div>' +
        '<input class="in in--wide" id="mReason" maxlength="60" placeholder="例如：核实后确认为误判"></div>',
      submit: function (f) { return POST('/api/admin/users/' + enc(id) + '/status', { status: 'active', reason: $('#mReason', f).value.trim() }); },
      done: function () { toast('已恢复「' + name + '」的账号', 'ok'); afterAction(); }
    });
  }
  function resetPwModal(id, name) {
    openModal({
      title: '重设「' + name + '」的密码', icon: 'lock', ok: '确认重设',
      body: '<p>重设后，TA 在所有设备上的登录都会失效，需要用新密码重新登录。请通过可信的渠道把新密码告诉 TA。</p>' +
        '<div class="fld"><label for="mPw1">新密码</label><div class="pw"><input class="in" id="mPw1" type="password" autocomplete="new-password" minlength="8">' +
          '<button type="button" data-pw="mPw1" aria-label="显示密码" title="显示密码">' + ic('eye') + '</button></div>' +
          '<span class="fld__hint">至少 8 位，需同时包含字母和数字</span></div>' +
        '<div class="fld"><label for="mPw2">再输入一次</label><div class="pw"><input class="in" id="mPw2" type="password" autocomplete="new-password">' +
          '<button type="button" data-pw="mPw2" aria-label="显示密码" title="显示密码">' + ic('eye') + '</button></div></div>',
      submit: function (f) {
        var a = $('#mPw1', f).value, b = $('#mPw2', f).value;
        if (a.length < 8 || !/[A-Za-z]/.test(a) || !/\d/.test(a)) throw new Error('新密码至少 8 位，并且要同时包含字母和数字');
        if (a !== b) throw new Error('两次输入的密码不一致');
        return POST('/api/admin/users/' + enc(id) + '/password', { password: a });
      },
      done: function () { toast('已重设密码，TA 的登录会话已全部失效', 'ok'); afterAction(); }
    });
  }

  /* ================= 页面：互助单 ================= */
  PAGES.threads = {
    title: '互助单', skel: 'table',
    shell: function () {
      return '<section class="cd cd--flush"><div class="tb tb--flat">' +
        '<label class="search"><span class="sr-only">搜索互助单</span>' + ic('search') + '<input class="in" type="search" data-filter="threads.q" placeholder="搜索单号、标题或同学" value="' + esc(S.f.threads.q) + '"></label>' +
        '<span class="tb__count" id="cnt"></span></div>' +
        '<div class="tb tb--tabs"><div class="tabs" id="tabs" role="group" aria-label="按状态筛选"></div></div><div id="body"></div></section>';
    },
    load: function () {
      var f = S.f.threads;
      return Promise.all([GET('/api/admin/threads' + qs({ status: f.status, q: f.q.trim(), limit: 300 })), GET('/api/admin/overview')])
        .then(function (r) { S.ov = r[1]; renderNav(); renderMode(); return { list: r[0].threads || [], total: r[0].total, ov: r[1] }; });
    },
    after: function (d) {
      var f = S.f.threads, by = d.ov.threads.byStatus || {};
      var tabs = [['', '全部', d.ov.threads.total]].concat(TSTATUS.map(function (s) { return [s[0], s[1], by[s[0]] || 0]; }));
      var el = $('#tabs');
      if (el) el.innerHTML = tabs.map(function (t) {
        var on = t[0] === f.status;
        return '<button type="button" class="tab-btn' + (on ? ' on' : '') + (t[0] === 'disputed' && t[2] ? ' tab-btn--hot' : '') + '" data-act="ttab" data-v="' + t[0] + '" aria-pressed="' + on + '">' + esc(t[1]) + '<b>' + num(t[2]) + '</b></button>';
      }).join('');
      var c = $('#cnt');
      if (c) c.textContent = '共 ' + num(d.total) + ' 单' + (d.total > d.list.length ? '，显示最近 ' + d.list.length + ' 单' : '');
    },
    render: function (d) {
      var f = S.f.threads;
      var rows = d.list.map(function (t) {
        var extra = t.dispute ? '<span class="t2" style="color:#9A5A00">争议：' + esc(t.dispute.reason || '有疑问') + '</span>' : t.adminNote ? '<span class="t2">平台：' + esc(t.adminNote) + '</span>' : '';
        return { href: '#/threads/' + enc(t.id), cells: [
          threadLink(t.id),
          '<span class="nowrap"><b>' + esc(t.title) + '</b> ' + pill(t.kind || '其他', 'gray') + '</span>' + extra,
          '<span class="nowrap">' + userLink(t.requester, t.requesterName) + '<span class="arrow">→</span>' + (t.provider ? userLink(t.provider, t.providerName) : '<span class="faint">待匹配</span>') + '</span>',
          threadPill(t), num(t.fee), t.frozen ? num(t.frozen) : '<span class="faint">—</span>', num(t.round), num(t.messages), T(t.createdAt)
        ] };
      });
      return table([{ t: '单号' }, { t: '互助单' }, { t: '下单 → 接单' }, { t: '状态' }, { t: '跑腿费', c: 'r' }, { t: '冻结', c: 'r' }, { t: '轮次', c: 'r' }, { t: '消息', c: 'r' }, { t: '创建时间' }], rows,
        { caption: '互助单列表', empty: f.q || f.status ? '没有符合条件的互助单。' : '还没有互助单，同学们发出第一单后会出现在这里。' });
    }
  };

  /* ================= 页面：互助单详情 ================= */
  PAGES.threadsDetail = {
    title: '互助单详情',
    crumbs: function () { return [{ label: '互助单', href: '#/threads' }]; },
    load: function (r) {
      return Promise.all([GET('/api/admin/threads/' + enc(r.id)), loadNames()]).then(function (x) { return x[0]; });
    },
    title2: function (d) { return d.thread.title || d.thread.id; },
    render: function (d) {
      var th = d.thread, A = d.actions || {}, t = th.task || {};
      var rq = nameOf(th.requester), pv = th.provider ? nameOf(th.provider) : null;
      var btn = function (op, label, icon, cls, why) {
        var on = !!A[op];
        return '<button type="button" class="b ' + cls + ' b--sm" data-act="tact" data-op="' + op + '"' + (on ? '' : ' disabled title="' + esc(why) + '"') + '>' + ic(icon) + esc(label) + '</button>';
      };
      var acts = btn('resolve', '人工复核', 'award', 'b--primary', '只有「人工复核中」的单可以裁决') +
        btn('release', '强制放款', 'coins', 'b--outline', '送达后（或复核中）且有冻结积分才能放款') +
        btn('refund', '强制退回', 'refund', 'b--outline', '有冻结积分的单才能退回') +
        btn('cancel', '平台取消', 'ban', 'b--danger-o', '只有还没冻结积分的单可以取消');

      var hero = '<section class="cd"><div class="hero2"><span class="hero2__badge">' + ic('clipboard') + '</span>' +
        '<div class="hero2__main"><div class="hero2__title"><h2>' + esc(th.title) + '</h2>' + threadPill(th) + pill(th.kind || '其他', 'gray') + '</div>' +
        '<div class="hero2__meta"><span class="mono">' + esc(th.id) + '</span>' +
          '<span>' + ic('calendar') + '创建 ' + T(th.createdAt, 'sec') + '</span>' +
          (th.closedAt ? '<span>' + ic('checkCircle') + '结束 ' + T(th.closedAt, 'sec') + '</span>' : '') +
          '<span>' + ic('route') + '第 ' + num(th.round) + ' 轮</span><span>' + ic('chat') + num(th.messages) + ' 条消息</span></div></div>' +
        '<div class="hero2__acts">' + acts + '</div></div></section>';

      var notes = '';
      if (th.dispute) {
        notes += note(th.status === 'disputed' ? 'amber' : 'blue', 'flag', '<b>' + esc(nameOf(th.dispute.by)) + '</b> 在 ' + T(th.dispute.at, 'sec') + ' 发起争议：' + esc(th.dispute.reason || '有疑问') +
          (th.status === 'disputed' ? '。冻结的 ' + num(th.frozen) + ' 积分继续保留，等平台人工复核。' : '。'),
          th.status === 'disputed' && A.resolve ? '<button type="button" class="b b--primary b--sm" data-act="tact" data-op="resolve">去复核</button>' : '');
      }
      if (th.adminNote) notes += note('blue', 'info', '<b>平台处理说明</b>：' + esc(th.adminNote) + '（已发给双方同学）');

      // 任务卡
      var terms = th.terms;
      var task = card({ title: '任务卡', icon: 'doc', body: dl([
        ['类型', esc(t.kind || th.kind || '—')],
        t.item ? ['物品', esc(t.item)] : null,
        ['取件', esc(PLACE[t.pickup] || t.pickup || '—')],
        ['送达', esc(PLACE[t.dropoff] || t.dropoff || '—')],
        ['时间', esc(t.deadlineText || '—')],
        ['跑腿费', num(t.fee) + ' 积分'],
        t.budget ? ['代垫上限', num(t.budget) + ' 积分'] : null,
        t.note ? ['备注', esc(t.note)] : null,
        terms ? ['双方约定', esc(num(terms.fee) + ' 积分 · ' + (terms.time || '') + ' · ' + (terms.place || ''))] : null
      ]) });

      // 双方
      var asked = (th.asked || []).map(function (id) {
        var r = (th.responses || {})[id];
        var st = !r ? pill('等待回复', 'amber') : r.accepted ? pill('接单', 'green', true) : pill(DECLINE[r.code] || r.reason || '婉拒', 'gray', false, r.reason || '');
        return '<div class="rank" style="grid-template-columns:minmax(0,1fr) auto">' + '<span class="rank__name">' + av(id, nameOf(id), { size: 'sm' }) + userLink(id) + '</span>' + st + '</div>';
      }).join('');
      var parties = card({ title: '双方', icon: 'users', body: dl([
        ['下单同学', userLink(th.requester, th.requesterName)],
        ['接单同学', th.provider ? userLink(th.provider, th.providerName) : '<span class="muted">还没有人接单</span>']
      ]) + (asked ? '<div style="height:16px"></div>' + head('邀约记录', 'send', (th.asked || []).length + ' 人') + '<div class="list">' + asked + '</div>' : '') });

      // 积分
      var lrows = (d.ledger || []).map(function (e) {
        var k2 = LEDGER_KIND[e.kind] || [e.kind, 'gray'];
        return '<div class="rank" style="grid-template-columns:auto minmax(0,1fr) auto">' + pill(k2[0], k2[1]) +
          '<span class="muted" style="font-size:12.5px">' + esc(nameOf(e.from)) + ' → ' + esc(nameOf(e.to)) + ' · ' + T(e.at, 'clock') + '</span><b class="tnum">' + num(e.amount) + '</b></div>';
      }).join('');
      var points = card({ title: '积分', icon: 'coins', body:
        '<div class="big-num">' + num(th.frozen) + '<small>积分冻结中</small></div>' +
        '<p class="muted" style="margin:4px 0 16px;font-size:12.5px">跑腿费 ' + num(th.fee) + ' 积分' + (t.budget ? '，代垫上限 ' + num(t.budget) + ' 积分' : '') + '</p>' +
        (lrows ? '<div class="list">' + lrows + '</div>' : empty('这单还没有积分流水。', true)) });

      // 主人决策
      var asks = (d.asks || []).map(function (a) {
        var st = a.status === 'open' ? pill('等主人决定', 'amber', true) : a.status === 'void' ? pill('已作废', 'gray') : a.answer === 'yes' ? pill('同意', 'green', true) : pill('不同意', 'gray', true);
        return '<div class="li" style="grid-template-columns:minmax(0,1fr) auto"><div style="min-width:0"><div class="li__title">' + esc(nameOf(a.owner)) + ' · ' + esc(DECISION[a.decision] || a.decision) + '</div>' +
          '<div class="li__sub" title="' + esc(a.question) + '">' + esc(a.question) + '</div></div>' + st + '</div>';
      }).join('');
      var askCard = card({ title: '主人决策', icon: 'help', sub: (d.asks || []).length ? (d.asks || []).length + ' 次' : '', body: asks ? '<div class="list">' + asks + '</div>' : empty('这单没有需要主人决定的事项。', true) });

      // 互评
      var ratings = th.ratings || {};
      var rk = Object.keys(ratings);
      var rateCard = rk.length ? card({ title: '互评', icon: 'star', body: '<div class="list">' + rk.map(function (id) {
        var r = ratings[id], other = id === th.requester ? th.provider : th.requester;
        return '<div class="li" style="grid-template-columns:minmax(0,1fr) auto"><div style="min-width:0"><div class="li__title">' + esc(nameOf(id)) + ' → ' + esc(nameOf(other)) + '</div>' +
          '<div class="li__sub">' + esc((r.tags || []).join('、') + (r.comment ? ' · ' + r.comment : '') || '没有留言') + '</div></div><b style="color:var(--amber)" aria-label="' + r.stars + ' 星">' + '★★★★★'.slice(0, r.stars) + '<span class="faint">' + '★★★★★'.slice(r.stars) + '</span></b></div>';
      }).join('') + '</div>' }) : '';

      return hero + notes + '<div class="grid g-main">' + timelineCard(d) + '<div class="stack">' + task + parties + points + askCard + rateCard + '</div></div>';
    }
  };
  function stripValid(m) { var o = {}; Object.keys(m).forEach(function (k) { if (k !== 'valid') o[k] = m[k]; }); return o; }
  function timelineCard(d) {
    var msgs = d.messages || [];
    var isA2A = function (m) { return /^tt:/.test(m.from) && /^tt:/.test(m.to) || m.from === 'system'; };
    var isOwner = function (m) { return /^owner\./.test(m.type); };
    var isBad = function (m) { return (m.valid && !m.valid.ok) || m.type === 'guard.block'; };
    var f = S.msgFilter;
    var list = msgs.filter(function (m) { return f === 'a2a' ? isA2A(m) : f === 'owner' ? isOwner(m) : f === 'bad' ? isBad(m) : true; });
    var nBad = msgs.filter(isBad).length;
    var nAi = msgs.filter(function (m) { return m.ai; }).length;
    var items = list.map(function (m) {
      var meta = MSG[m.type] || [m.type, 'info'];
      var bad = m.valid && !m.valid.ok;
      var ok = m.owner_ok;
      return '<li class="tl2__item' + (bad ? ' tl2__item--bad' : '') + (meta[1] === 'owner' ? ' tl2__item--owner' : '') + '">' +
        '<span class="tl2__time">' + T(m.ts, 'clock') + '</span><span class="tl2__dot k-' + meta[1] + '" aria-hidden="true"></span>' +
        '<div class="tl2__body"><div class="tl2__head"><span class="who-line">' + esc(party(m.from)) + '<span class="arrow">→</span>' + esc(party(m.to)) + '</span>' +
          '<span class="mt mt--' + meta[1] + '">' + esc(meta[0]) + '<code>' + esc(m.type) + '</code></span>' +
          (m.ai ? '<span class="tag-ai" title="' + esc('由 ' + (m.ai.source || 'SAIG') + (m.ai.model ? ' · ' + m.ai.model : '') + ' 改写，已通过校验') + '">' + ic('sparkle') + 'SAIG 生成</span>' : '') +
          (ok ? '<span class="ok-tag" title="' + esc('主人授权：' + (DECISION[ok.decision] || ok.decision || '') + ' · ' + fullTime(ok.at)) + '">' + ic('check') + '主人已授权</span>' : '') +
          (bad ? pill('协议校验未通过', 'red', true) : '') +
        '</div><div class="tl2__text">' + esc(m.text) + '</div>' +
        (bad ? '<div class="tl2__bad">' + ic('alert') + '<span>' + esc((m.valid.errors || []).join('；') || '格式不符合协议') + '</span></div>' : '') +
        '<details class="raw" data-raw="' + esc(m.id) + '"' + (S.raw || S.openRaw[m.id] ? ' open' : '') + '><summary>原始 JSON · <span class="mono">' + esc(m.id) + '</span></summary><pre class="json">' + esc(JSON.stringify(stripValid(m), null, 2)) + '</pre></details>' +
        '</div></li>';
    }).join('');
    var tabs = seg('msg', [['all', '全部 ' + msgs.length], ['a2a', '豚豚之间'], ['owner', '问主人'], ['bad', '异常 ' + nBad]], f, 'msgf');
    return card({ title: '协议消息', icon: 'chat', sub: msgs.length + ' 条' + (nAi ? ' · SAIG 生成 ' + nAi + ' 条' : ''),
      extra: '<label class="sw sw--sm"><input type="checkbox" data-change="raw"' + (S.raw ? ' checked' : '') + '><i></i><span>展开全部 JSON</span></label>',
      body: '<div style="margin-bottom:16px">' + tabs + '</div>' + (items ? '<div class="scroll tl-scroll"><ol class="tl2">' + items + '</ol></div>' : empty(f === 'bad' ? '没有异常消息，协议校验全部通过。' : '这个分类下没有消息。', true)) });
  }
  function threadActModal(op) {
    var d = S.data, th = d.thread;
    var rq = nameOf(th.requester), pv = th.provider ? nameOf(th.provider) : '接单同学';
    var cfg = {
      resolve: { title: '人工复核裁决', icon: 'award', ok: '提交裁决', desc: '请核实双方说法后，决定冻结积分的去向。裁决结果和说明会同时发给双方同学。' },
      release: { title: '强制放款', icon: 'coins', ok: '确认放款', danger: true, desc: '冻结中的 ' + num(th.frozen) + ' 积分将直接放款给接单同学「' + pv + '」，这单随即结束。' },
      refund: { title: '强制退回', icon: 'refund', ok: '确认退回', danger: true, desc: '冻结中的 ' + num(th.frozen) + ' 积分将原路退回给下单同学「' + rq + '」，这单随即结束。' },
      cancel: { title: '平台取消这单', icon: 'ban', ok: '确认取消', danger: true, desc: '这单还没有冻结积分。取消后双方的豚豚会停止找人和协商，积分不会变动。' }
    }[op];
    if (!cfg) return;
    var sum = '<div class="sum"><span><span class="muted">互助单：</span><b>' + esc(th.title) + '</b> <span class="mono faint">' + esc(th.id) + '</span></span>' +
      '<span><span class="muted">双方：</span>' + esc(rq) + ' → ' + esc(pv) + '</span>' +
      (th.frozen ? '<span><span class="muted">冻结中：</span><b>' + num(th.frozen) + ' 积分</b></span>' : '') +
      (th.dispute ? '<span><span class="muted">争议：</span>' + esc(th.dispute.reason || '') + '</span>' : '') + '</div>';
    var radios = op === 'resolve' ? '<div class="radios">' +
      '<label class="radio"><input type="radio" name="result" value="release"><span><b>放款给接单同学「' + esc(pv) + '」</b><small>认可已完成，' + num(th.frozen) + ' 积分转给接单同学</small></span></label>' +
      '<label class="radio"><input type="radio" name="result" value="refund"><span><b>退回给下单同学「' + esc(rq) + '」</b><small>认定未完成，' + num(th.frozen) + ' 积分原路退回</small></span></label></div>' : '';
    openModal({
      title: cfg.title, icon: cfg.icon, ok: cfg.ok, danger: cfg.danger,
      body: sum + '<p>' + esc(cfg.desc) + '</p>' + radios +
        '<div class="fld"><div class="fld__row"><label for="mNote">处理说明</label>' + counter('mNote', 60) + '</div>' +
        '<input class="in in--wide" id="mNote" maxlength="60" placeholder="会同时发给双方同学，例如：核实取餐照片后判定已送达"' + (op === 'resolve' ? '' : ' autofocus') + '></div>',
      submit: function (f) {
        var noteTxt = $('#mNote', f).value.trim();
        var payload;
        if (op === 'resolve') {
          var r = $('input[name="result"]:checked', f);
          if (!r) throw new Error('请选择冻结积分的去向');
          payload = { action: 'resolve', result: r.value, note: noteTxt };
        } else payload = { action: 'admin', op: op, note: noteTxt };
        if (!noteTxt) throw new Error('请写处理说明，它会发给双方同学');
        return POST('/api/admin/threads/' + enc(th.id) + '/action', payload);
      },
      done: function (j) {
        toast(cfg.title + '：已完成', 'ok');
        if (j && j.reconcile && j.reconcile.ok === false) toast('账本对账出现异常，请到「账本」页检查', 'error');
        afterAction();
      }
    });
  }

  /* ================= 页面：账本 ================= */
  PAGES.ledger = {
    title: '账本',
    load: function () {
      return GET('/api/admin/ledger' + qs({ limit: 300, owner: S.f.ledger.owner })).then(function (d) { absorbUsers(d.balances); return d; });
    },
    render: function (d) {
      var r = d.reconcile, bal = d.balances || [], n = bal.length;
      var per = n ? r.expect / n : 0;
      var banner = r.ok
        ? '<div class="note note--green banner">' + ic('checkCircle') + '<div class="note__body"><b>账本已对平</b>：总积分 ' + num(r.total) + ' = 开户积分 ' + num(per) + ' × ' + n + ' 人，担保中 ' + num(r.escrow) + ' 积分。</div></div>'
        : '<div class="note note--red banner">' + ic('alert') + '<div class="note__body"><b>账本不平</b>：总积分 ' + num(r.total) + '，应为 ' + num(r.expect) + '（差 ' + num(r.total - r.expect) + '）；担保账户 ' + num(r.escrow) + ' 积分，互助单冻结合计 ' + num(r.held) + ' 积分。请先暂停放款类操作并排查。</div></div>';
      var owner = S.f.ledger.owner;
      var kp = '<div class="kpis kpis--4">' +
        kpi({ icon: 'list', label: owner ? '相关流水' : '流水总数', val: num(d.total), unit: '条' }) +
        kpi({ icon: 'shield', tone: 'violet', label: '担保账户', val: num(r.escrow), unit: '积分' }) +
        kpi({ icon: 'lock', tone: 'amber', label: '互助单冻结合计', val: num(r.held), unit: '积分' }) +
        kpi({ icon: 'users', tone: 'green', label: '有积分账户的同学', val: num(n), unit: '人' }) + '</div>';
      var sel = '<label class="sr-only" for="ldOwner">按同学筛选</label><select class="in" id="ldOwner" data-change="ledgerOwner"><option value="">全部同学</option>' +
        bal.slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'zh-CN'); }).map(function (b) {
          return '<option value="' + esc(b.id) + '"' + (b.id === owner ? ' selected' : '') + '>' + esc(b.name) + '</option>';
        }).join('') + '</select>';
      var rows = (d.entries || []).map(function (e) {
        var k = LEDGER_KIND[e.kind] || [e.kind, 'gray'];
        return { cells: [T(e.at, 'sec'), '<span class="mono muted">' + esc(e.id) + '</span>', threadLink(e.tid), pill(k[0], k[1]),
          '<span class="nowrap">' + userLink(e.from, e.fromName) + '<span class="arrow">→</span>' + userLink(e.to, e.toName) + '</span>',
          '<b>' + num(e.amount) + '</b>', '<span class="muted">' + esc(e.note || '') + '</span>'] };
      });
      var entries = card({ title: '账本流水', icon: 'ledger', flush: true, sub: (d.entries || []).length < d.total ? '显示最近 ' + d.entries.length + ' 条' : '',
        extra: sel,
        body: table([{ t: '时间' }, { t: '流水号' }, { t: '互助单' }, { t: '类型' }, { t: '从 → 到' }, { t: '积分', c: 'r' }, { t: '说明' }], rows,
          { caption: '账本流水', empty: owner ? '这位同学还没有积分流水。' : '还没有积分流水。第一单冻结后会出现在这里。' }) });
      var max = Math.max.apply(null, bal.map(function (b) { return b.balance; }).concat([1]));
      var balList = bal.map(function (b, i) {
        return '<div class="rank rank--cs rank--bal"><span class="rank__n">' + (i + 1) + '</span><span class="rank__name">' + av(b.id, b.name, { size: 'sm' }) + userLink(b.id, b.name) + '</span>' +
          '<span class="rank__score">' + num(b.balance) + '</span><div class="rank__bar">' + meter(b.balance / max * 100, '', b.name + ' ' + num(b.balance) + ' 积分') + '</div></div>';
      }).join('');
      var balances = card({ title: '积分余额', icon: 'coins', sub: '按余额排序', body: n ? '<div class="scroll" style="max-height:calc(100vh - 300px);overflow:auto;margin-right:-8px;padding-right:8px">' + balList + '</div>' : empty('还没有积分账户。', true) });
      return banner + kp + '<div class="grid g-wide">' + entries + balances + '</div>';
    }
  };

  /* ================= 页面：#13 担保台 ================= */
  function escEvent(e, o) {
    var d = e.detail || {}, who = escName(e.actor);
    o = o || {};
    switch (e.type) {
      case 'order_created': return ['创建订单', who + ' 下单 · 接单时限 ' + d.timeoutSec + ' 秒'];
      case 'funds_frozen': return ['积分已冻结', cents(d.amount) + ' 积分 · ' + who + '可用 → 本单冻结'];
      case 'accepted': return [who + '接单', '距截止还剩 ' + d.secondsLeft + ' 秒'];
      case 'delivered': return [who + '标记送达', '等待' + escName(o.client) + '确认收到'];
      case 'confirmed_release': return [who + '确认收到 · 已放款', cents(d.amount) + ' 积分 → ' + escName(o.runner)];
      case 'dispute_opened': return [who + '发起争议', d.reason || ''];
      case 'resolved': return ['人工裁决：' + (d.decision === 'refund' ? '退回委托人' : '放款给跑腿人'), cents(d.amount) + ' 积分 · ' + (d.reason || '')];
      case 'expired_refund': return ['接单超时 · 自动退回', cents(d.amount) + ' 积分退回' + escName(o.client)];
      case 'limits_updated': return ['限额已修改', d.before && d.after ? '单笔 ' + cents(d.before.perOrder) + ' → ' + cents(d.after.perOrder) + '，每日 ' + cents(d.before.daily) + ' → ' + cents(d.after.daily) : ''];
      default: return [e.type, ''];
    }
  }
  PAGES.escrow = {
    title: '#13 担保台',
    load: function () { return GET('/api/admin/escrow'); },
    render: function (d) {
      var byId = {};
      (d.list || []).forEach(function (o) { byId[o.id] = o; });
      ESC_NAMES = d.names || {};
      var intro = note('blue', 'shield', '<b>#13 担保结算</b>：任何同学都能下单冻结（委托人）、接别人的单（跑腿人），争议由平台管理员（你）裁决；余额就是同学在平台上的真实虚拟积分，和互助单同一本账，金额精确到 0.01 积分。',
        '<span class="muted nowrap" style="font-size:12.5px">轮次 <span class="mono">' + esc(d.round) + '</span> · 第 ' + num(d.version) + ' 版</span>');
      var rec = d.reconcile || {};
      var recNote = rec.ok ? note('green', 'checkCircle', '<b>担保台对账正常</b>：每笔流水来源去向自洽、订单冻结额与流水一致，全校可用 + 担保台冻结 + 互助单担保 = 开户总额。')
        : note('red', 'alert', '<b>担保台对账异常</b>：' + ((rec.issues || []).map(function (x) { return esc(x.message || x.msg || JSON.stringify(x)); }).join('；') || '请检查流水'));
      var tt = d.totals || {}, lim = d.limits || {};
      var kp = '<div class="kpis kpis--4">' +
        kpi({ icon: 'shield', label: '担保台冻结中', val: cents(tt.frozen), unit: '积分' }) +
        kpi({ icon: 'user', tone: 'green', label: '全校开户总额（' + num(tt.accounts || 0) + ' 个账户）', val: cents(tt.expect), unit: '积分' }) +
        kpi({ icon: 'zap', tone: 'amber', label: '默认单笔上限', val: cents(lim.perOrder), unit: '积分' }) +
        kpi({ icon: 'calendar', tone: 'violet', label: '默认每日上限', val: cents(lim.daily), unit: '积分' }) + '</div>';

      var disputes = (d.disputes || []).map(function (x) {
        var o = byId[x.id] || {}, dp = x.dispute || {}, fid = 'er-' + x.id;
        var cn = escName(x.client || o.client), rn = escName(x.runner || o.runner);
        return '<form class="stack" style="gap:12px;padding:16px 0;border-top:1px solid rgba(160,175,205,.22)" data-form="esc" data-submit="escResolve" data-id="' + esc(x.id) + '" data-title="' + esc(x.title) + '" data-no="' + esc(o.no || '') + '" data-cn="' + esc(cn) + '" data-rn="' + esc(rn) + '" data-amount="' + esc(x.amount) + '">' +
          '<div class="btns" style="gap:12px"><b style="font-size:15px">' + esc(x.title) + '</b><span class="mono faint">' + esc(o.no || x.id) + '</span>' + pill(cents(x.amount) + ' 积分', 'blue') +
            '<span class="muted" style="font-size:12.5px">' + esc(cn + ' → ' + rn + ' · ' + escName(dp.by) + ' 发起 · ') + T(dp.at, 'sec') + '</span></div>' +
          note('amber', 'flag', '<b>争议原因</b>：' + esc(dp.reason || '—') + (dp.fromStatus ? '<span class="muted">（发起时状态：' + esc(dp.fromStatus === 'confirming' ? '待确认' : dp.fromStatus === 'delivering' ? '配送中' : dp.fromStatus) + '）</span>' : '')) +
          '<div class="radios radios--row" role="radiogroup" aria-label="积分去向">' +
            '<label class="radio"><input type="radio" name="decision" value="refund"><span><b>退回给' + esc(cn) + '</b><small>' + cents(x.amount) + ' 积分回到委托人可用余额</small></span></label>' +
            '<label class="radio"><input type="radio" name="decision" value="release"><span><b>放款给' + esc(rn) + '</b><small>' + cents(x.amount) + ' 积分转给跑腿人</small></span></label></div>' +
          '<div class="fld"><div class="fld__row"><label for="' + esc(fid) + '">裁决理由</label>' + counter(fid, 60) + '</div>' +
            '<textarea class="in" id="' + esc(fid) + '" name="reason" maxlength="60" rows="2" placeholder="会写入担保台事件与审计日志，例如：照片显示包装破损，判定退回"></textarea></div>' +
          '<div class="btns"><button type="submit" class="b b--primary b--sm">' + ic('award') + '提交裁决</button></div></form>';
      }).join('');
      var dispCard = card({ title: '待裁决争议', icon: 'flag', sub: (d.disputes || []).length ? (d.disputes || []).length + ' 件' : '',
        body: disputes ? '<div style="margin-top:-16px">' + disputes + '</div>' : empty('担保台上没有待裁决的争议。', true) });

      var chips = Object.keys(d.byStatus || {}).map(function (k) {
        var o = (d.list || []).filter(function (x) { return x.status === k; })[0];
        return pill(((o && o.statusLabel) || k) + ' ' + d.byStatus[k], ESC_TONE[k] || 'gray');
      }).join(' ');
      var rows = (d.list || []).map(function (o) {
        var res = o.resolution, dp = o.dispute;
        var info = res ? '<span class="muted">' + esc(escName(res.by) + '：' + (res.kind === 'refund' ? '退款' : '放款') + (res.reason ? ' · ' + res.reason : '')) + '</span>'
          : dp ? '<span style="color:#9A5A00">争议：' + esc(dp.reason || '') + '</span>' : '<span class="faint">—</span>';
        return { cells: ['<span class="mono">' + esc(o.no) + '</span>', '<span class="nowrap">' + esc(o.title) + '</span><span class="t2">' + esc(escName(o.client) + (o.runner ? ' → ' + escName(o.runner) : o.status === 'pending' ? ' · 待接单' : ' · 无人接单')) + '</span>', '<b>' + cents(o.amount) + '</b>', pill(o.statusLabel || o.status, ESC_TONE[o.status] || 'gray', true), T(o.createdAt, 'sec'), T(o.deadline, 'clock'), '<span class="clip" style="display:block;max-width:240px" title="' + esc(res ? res.reason : dp ? dp.reason : '') + '">' + info + '</span>'] };
      });
      var orders = card({ title: '订单', icon: 'list', flush: true, sub: '共 ' + num(d.orders) + ' 单', extra: chips,
        body: table([{ t: '编号' }, { t: '任务' }, { t: '积分', c: 'r' }, { t: '状态' }, { t: '创建' }, { t: '接单截止' }, { t: '争议 / 处理结果' }], rows,
          { wrap: 'tbl-wrap--sm', empty: '这一轮还没有订单。在小程序「#13 担保台」下单后会出现在这里。' }) });
      var ev = (d.events || []).map(function (e) {
        var o = byId[e.orderId] || {}, v = escEvent(e, o);
        return { cells: [T(e.at, 'clock'), '<b>' + esc(v[0]) + '</b><span class="t2">' + esc(v[1]) + '</span>', '<span class="mono muted">' + esc(o.no || '') + '</span>'] };
      });
      var events = card({ title: '最近事件', icon: 'pulse', flush: true, sub: '最近 ' + ev.length + ' 条', body: table([{ t: '时间' }, { t: '事件' }, { t: '订单' }], ev, { wrap: 'tbl-wrap--ev', empty: '还没有事件。', emptySm: true }) });
      return intro + recNote + kp + '<div class="grid g-main">' + dispCard + events + '</div>' + orders;
    }
  };
  function escResolve(form) {
    var dec = $('input[name="decision"]:checked', form);
    var reasonEl = $('textarea[name="reason"]', form);
    var reason = reasonEl.value.trim();
    var cn = form.getAttribute('data-cn'), rn = form.getAttribute('data-rn');
    if (!dec) { toast('请先选择积分去向：退回给' + cn + '，或放款给' + rn, 'error'); return; }
    if (!reason) { toast('请填写裁决理由', 'error'); reasonEl.focus(); return; }
    var id = form.getAttribute('data-id'), title = form.getAttribute('data-title'), no = form.getAttribute('data-no'), amount = form.getAttribute('data-amount');
    var to = dec.value === 'refund' ? '退回给' + cn + '（委托人）' : '放款给' + rn + '（跑腿人）';
    openModal({
      title: '确认 #13 裁决', icon: 'award', ok: '确认裁决',
      body: '<div class="sum"><span><span class="muted">订单：</span><b>' + esc(title) + '</b> <span class="mono faint">' + esc(no) + '</span></span>' +
        '<span><span class="muted">积分去向：</span><b>' + cents(amount) + ' 积分 ' + esc(to) + '</b></span>' +
        '<span><span class="muted">理由：</span>' + esc(reason) + '</span></div><p>裁决提交后立即动账，不能撤销。</p>',
      submit: function () { return POST('/api/admin/escrow/resolve', { orderId: id, decision: dec.value, reason: reason }); },
      done: function () { toast('裁决已生效：' + to, 'ok'); afterAction(); }
    });
  }

  /* ================= 页面：风控（#14） ================= */
  PAGES.risk = {
    title: '风控（#14）',
    load: function () { return GET('/api/admin/risk'); },
    render: function (d) {
      var fs = d.findings || [];
      var users = {}, banned = 0, orders = 0;
      fs.forEach(function (f) { orders += f.orders || 0; f.users.forEach(function (u) { if (!users[u.id]) { users[u.id] = 1; if (u.banned) banned++; } }); });
      var intro = note('blue', 'info', '<b>#14 刷分识别</b>：系统在 ' + num(d.orders) + ' 笔互助记录里自动找出的可疑模式。这些是线索，不是结论；停用账号前请先人工核实。');
      var kp = '<div class="kpis kpis--4">' +
        kpi({ icon: 'flag', tone: fs.length ? 'amber' : 'green', label: '可疑线索', val: num(fs.length), unit: '条' }) +
        kpi({ icon: 'users', label: '涉及同学', val: num(Object.keys(users).length), unit: '人' }) +
        kpi({ icon: 'clipboard', tone: 'violet', label: '涉及订单', val: num(orders), unit: '单' }) +
        kpi({ icon: 'ban', tone: banned ? 'red' : 'green', label: '其中已停用', val: num(banned), unit: '人' }) + '</div>';
      var cards = fs.map(function (f) {
        var chips = f.users.map(function (u) {
          var core = (f.core || []).indexOf(u.id) >= 0;
          return '<span class="uchip' + (u.banned ? ' uchip--banned' : '') + '"><a href="#/users/' + enc(u.id) + '">' + av(u.id, u.name, { size: 'sm' }) + esc(u.name) + '</a>' +
            (core ? pill('核心', 'amber') : '') +
            (u.banned ? pill('已停用', 'red') : '<button type="button" class="b b--danger-o b--xs" data-act="ban" data-id="' + esc(u.id) + '" data-name="' + esc(u.name) + '" data-reason="' + esc('疑似刷分：' + f.label) + '">' + ic('ban') + '停用</button>') + '</span>';
        }).join('');
        return '<section class="cd finding"><div class="finding__head"><span class="finding__icon">' + ic(PATTERN_ICON[f.pattern] || 'flag') + '</span><h3>' + esc(f.label) + '</h3>' +
          pill(f.id, 'gray') + '<span class="muted" style="margin-left:auto;font-size:13px">涉及 ' + num(f.orders) + ' 单 · ' + f.users.length + ' 人</span></div>' +
          '<p class="finding__ev">' + esc(f.evidence) + '</p><div class="uchips">' + chips + '</div></section>';
      }).join('');
      var rank = function (list, tone) {
        return list.length ? '<div class="list">' + list.map(function (c, i) {
          return '<div class="rank rank--cs"><span class="rank__n">' + (i + 1) + '</span><span class="rank__name">' + av(c.id, c.name, { size: 'sm' }) + userLink(c.id, c.name) + '</span>' +
            levelPill(c.level) + '<span class="rank__score">' + esc(c.score) + '</span><div class="rank__bar">' + meter(c.score, tone, c.name + ' 信用分 ' + c.score) + '</div></div>';
        }).join('') + '</div>' : empty('暂无数据', true);
      };
      return intro + kp + '<div class="grid g-wide"><div class="stack">' + (cards || card({ body: empty('没有发现刷分线索，评价数据看起来很健康。') })) + '</div>' +
        '<div class="stack">' + card({ title: '信用分最低', icon: 'alert', body: rank(d.lowest || [], 'amber') }) + card({ title: '信用分最高', icon: 'award', body: rank(d.highest || [], 'green') }) + '</div></div>';
    }
  };

  /* ================= 页面：安全（#12） ================= */
  PAGES.safety = {
    title: '安全（#12）',
    load: function () { return Promise.all([GET('/api/admin/safety'), loadNames()]).then(function (x) { return x[0]; }); },
    render: function (d) {
      var tot = d.totals || {}, by = d.byReason || {};
      var threads = {};
      (d.blocks || []).concat(d.refused || []).forEach(function (x) { threads[x.thread] = 1; });
      var byField = {};
      (d.refused || []).forEach(function (x) { byField[x.field] = (byField[x.field] || 0) + 1; });
      var kp = '<div class="kpis">' +
        kpi({ icon: 'ban', tone: tot.blocks ? 'red' : 'green', label: '防骚扰拦截', val: num(tot.blocks), unit: '次', sub: '黑名单、频率过高、敏感话题' }) +
        kpi({ icon: 'lock', tone: 'violet', label: '隐私拒答', val: num(tot.refused), unit: '次', sub: '豚豚替主人守住宿舍号、手机号、课表等' }) +
        kpi({ icon: 'clipboard', label: '涉及互助单', val: num(Object.keys(threads).length), unit: '单', sub: '近期拦截与拒答发生的互助单' }) + '</div>';
      var bars = function (obj, labels, tone, emptyTxt) {
        var keys = Object.keys(labels).concat(Object.keys(obj).filter(function (k) { return !labels[k]; }));
        var max = Math.max.apply(null, keys.map(function (k) { return obj[k] || 0; }).concat([1]));
        var any = keys.some(function (k) { return obj[k]; });
        if (!any) return empty(emptyTxt, true);
        return '<div class="bars">' + keys.filter(function (k) { return labels[k] || obj[k]; }).map(function (k) {
          var v = obj[k] || 0;
          return '<div class="bar-row"><span class="bar-row__label">' + esc(labels[k] || k) + '</span>' + meter(v / max * 100, tone, (labels[k] || k) + ' ' + v + ' 次') + '<span class="bar-row__val">' + num(v) + ' 次</span></div>';
        }).join('') + '</div>';
      };
      var fieldLabels = {};
      ['dorm', 'phone', 'schedule', 'wechat', 'realtime'].forEach(function (k) { fieldLabels[k] = FIELD[k]; });
      var charts = '<div class="grid g2 stretch">' +
        card({ title: '拦截原因', icon: 'shield', body: bars(by, BLOCK_REASON, 'red', '还没有拦截记录，同学之间相处得很友好。') }) +
        card({ title: '被拒答的信息', icon: 'eyeOff', body: bars(byField, fieldLabels, 'violet', '还没有拒答记录。') }) + '</div>';
      var bRows = (d.blocks || []).map(function (b) {
        return { cells: [T(b.at, 'sec'), threadLink(b.thread), '<span class="nowrap">' + esc(party(b.from)) + '<span class="arrow">→</span>' + esc(party(b.to)) + '</span>', pill(BLOCK_REASON[b.reason] || b.reason || '—', 'red'), '<div class="wrap">' + esc(b.text) + '</div>'] };
      });
      var rRows = (d.refused || []).map(function (b) {
        return { cells: [T(b.at, 'sec'), threadLink(b.thread), '<span class="nowrap">' + esc(party(b.from)) + '<span class="arrow">→</span>' + esc(party(b.to)) + '</span>', pill(FIELD[b.field] || b.field || '—', 'violet'), '<div class="wrap">' + esc(b.text) + '</div>'] };
      });
      return kp + charts +
        card({ title: '防骚扰拦截', icon: 'ban', flush: true, sub: '最近 ' + bRows.length + ' 条', body: table([{ t: '时间' }, { t: '互助单' }, { t: '拦截方 → 被拦截方' }, { t: '原因' }, { t: '豚豚的回复' }], bRows, { wrap: 'tbl-wrap--sm', empty: '还没有防骚扰拦截记录。' }) }) +
        card({ title: '隐私拒答', icon: 'lock', flush: true, sub: '最近 ' + rRows.length + ' 条', body: table([{ t: '时间' }, { t: '互助单' }, { t: '回答方 → 提问方' }, { t: '被问的信息' }, { t: '豚豚的回答' }], rRows, { wrap: 'tbl-wrap--sm', empty: '还没有隐私拒答记录。' }) });
    }
  };

  /* ================= 页面：模型（SAIG） ================= */
  PAGES.ai = {
    title: '模型（SAIG）',
    load: function () { return Promise.all([GET('/api/admin/ai'), loadNames()]).then(function (x) { return x[0]; }); },
    render: function (d) {
      var c = d.config || {};
      var cfg = card({ title: '模型配置', icon: 'robot', extra: c.configured ? pill('已配置', 'green', true) : pill('未配置', 'gray', true), body:
        dl([['供应商', esc(String(c.provider || '—').toUpperCase())], ['文本模型', '<span class="mono">' + esc(c.model || '—') + '</span>'], ['视觉模型', '<span class="mono">' + esc(c.visionModel || '—') + '</span>'], ['接口地址', '<span class="mono">' + esc(c.baseUrl || '—') + '</span>']]) +
        '<div style="height:16px"></div>' +
        (c.configured ? note('gray', 'lock', '密钥只保存在服务端环境变量里，后台页面和接口都不会返回。')
          : note('amber', 'info', '还没有配置模型密钥：一句话解析、豚豚改写等会自动走规则兜底，互助单流程照常可用。')) });
      var win = function (label, s) {
        s = s || {};
        var errs = Object.keys(s.errors || {}).map(function (k) { return '<span class="pill pill--red" title="' + esc(AI_ERR[k] || k) + '"><span class="mono">' + esc(k) + '</span> × ' + s.errors[k] + '</span>'; }).join(' ');
        return '<div><div class="kpi__label" style="margin-bottom:8px">' + esc(label) + '</div><div class="mini mini--4">' +
          '<div class="' + (s.calls ? '' : 'is-zero') + '"><small>调用</small><b>' + num(s.calls) + '</b></div>' +
          '<div><small>成功</small><b>' + num(s.ok) + '</b></div>' +
          '<div class="' + (s.calls && s.okRate < 0.9 ? 'is-warn' : '') + '"><small>成功率</small><b>' + pct(s.okRate) + '</b></div>' +
          '<div><small>平均耗时</small><b>' + (s.avgMs == null ? '—' : num(s.avgMs) + '<small style="display:inline;font-size:12px"> ms</small>') + '</b></div></div>' +
          (errs ? '<div class="chips" style="margin-top:8px">' + errs + '</div>' : '') + '</div>';
      };
      var stats = card({ title: '调用统计', icon: 'pulse', body: '<div class="stack">' + win('近 24 小时', d.last24h) + win('近 1 小时', d.lastHour) + '</div>' });
      var L = d.limiter;
      var lim = card({ title: '并发限流', icon: 'filter', body: L ? '<div class="bars">' +
        '<div class="bar-row"><span class="bar-row__label">同时进行</span>' + meter(L.max ? L.active / L.max * 100 : 0, L.active >= L.max ? 'amber' : '', '并发 ' + L.active + '/' + L.max) + '<span class="bar-row__val">' + L.active + ' / ' + L.max + '</span></div>' +
        '<div class="bar-row"><span class="bar-row__label">排队等待</span>' + meter(L.maxQueue ? L.queued / L.maxQueue * 100 : 0, L.queued ? 'amber' : '', '排队 ' + L.queued + '/' + L.maxQueue) + '<span class="bar-row__val">' + L.queued + ' / ' + L.maxQueue + '</span></div></div>' +
        '<p class="cd__foot">超过排队上限的请求会直接返回「忙」，页面自动走规则兜底。</p>' : empty('限流器未启用。', true) });
      var y = d.ttSay || {};
      var sayPills = (y.enabled ? pill('已开启', 'green', true) : pill('未开启', 'gray', true)) + (y.paused ? ' ' + pill('暂停中', 'amber', true) : '') + (y.stopped ? ' ' + pill('已停止：' + y.stopped, 'red') : '');
      var say = card({ title: '豚豚说话（发出前生成）', icon: 'sparkle', extra: sayPills, body: '<div class="mini">' + TTSAY.map(function (k) {
        var v = y[k[0]];
        var warn = (k[0] === 'failed' || k[0] === 'rejected') && v > 0;
        return '<div class="' + (warn ? 'is-warn' : !v ? 'is-zero' : '') + '"><small>' + esc(k[1]) + '</small><b>' + num(v || 0) + '</b></div>';
      }).join('') + '</div><p class="cd__foot">豚豚对同学和对主人说的话，发出前先交给模型按性格生成（单句 ' + esc(String(Math.round((y.timeoutMs || 15000) / 1000))) + ' 秒超时，最多 ' + esc(String(y.maxInflight || 2)) + ' 句同时生成）；生成结果要通过协议与隐私校验才发出。超时、限流、校验不过时发引擎的模板原话，界面标「模板」。</p>' });
      var pRows = (d.byPath || []).map(function (p) {
        var rate = p.calls ? p.ok / p.calls : null;
        return { cells: ['<span class="mono">' + esc(p.path) + '</span><span class="t2">' + esc(AI_PATH[p.path] || '其他接口') + '</span>', num(p.calls), num(p.ok),
          '<div style="display:grid;grid-template-columns:96px 48px;gap:8px;align-items:center;justify-content:end">' + meter((rate || 0) * 100, rate != null && rate < 0.9 ? 'red' : 'green', '成功率 ' + pct(rate)) + '<span class="tnum">' + pct(rate, 0) + '</span></div>',
          p.avgMs == null ? '—' : num(p.avgMs) + ' ms'] };
      });
      var rRows = (d.recent || []).map(function (r) {
        return { cells: [T(r.at, 'sec'), '<span class="mono">' + esc(r.path) + '</span>', pill(String(r.status), r.status < 400 ? 'green' : 'red'),
          r.code ? '<span class="mono" title="' + esc(AI_ERR[r.code] || '') + '">' + esc(r.code) + '</span>' + (AI_ERR[r.code] ? '<span class="t2">' + esc(AI_ERR[r.code]) + '</span>' : '') : '<span class="faint">—</span>',
          num(r.ms) + ' ms', r.actor ? userLink(r.actor) : '<span class="faint">未登录</span>'] };
      });
      return '<div class="grid g2"><div class="stack">' + cfg + lim + '</div><div class="stack">' + stats + say + '</div></div>' +
        card({ title: '按接口统计（近 24 小时）', icon: 'code', flush: true, body: table([{ t: '接口' }, { t: '调用', c: 'r' }, { t: '成功', c: 'r' }, { t: '成功率', c: 'r' }, { t: '平均耗时', c: 'r' }], pRows, { wrap: 'tbl-wrap--auto', empty: '近 24 小时没有模型调用。', emptySm: true }) }) +
        card({ title: '最近调用', icon: 'clock', flush: true, sub: '最近 ' + rRows.length + ' 次', body: table([{ t: '时间' }, { t: '接口' }, { t: '状态' }, { t: '错误码' }, { t: '耗时', c: 'r' }, { t: '调用者' }], rRows, { wrap: 'tbl-wrap--sm', empty: '还没有模型调用记录。' }) });
    }
  };

  /* ================= 页面：审计日志 ================= */
  function auditTable(list, o) {
    var rows = list.map(function (e) {
      var a = AUDIT[e.action] || [e.action, 'gray'];
      var target = e.target == null ? '<span class="faint">—</span>'
        : /^t_\d+/.test(e.target) ? threadLink(e.target)
          : S.names[e.target] ? userLink(e.target) : '<span class="mono">' + esc(e.target) + '</span>';
      return { cells: [T(e.at, 'sec'),
        S.names[e.actor] ? '<span class="nowrap">' + userLink(e.actor) + ' <span class="mono faint">' + esc(e.actor) + '</span></span>' : '<span class="mono">' + esc(e.actor) + '</span>',
        pill(a[0], a[1]), target, '<div class="wrap" style="min-width:160px">' + fmtDetail(e.detail) + '</div>'].concat(o.ip ? ['<span class="mono muted">' + esc(e.ip || '—') + '</span>'] : []) };
    });
    var cols = [{ t: '时间' }, { t: '操作者' }, { t: '操作' }, { t: '对象' }, { t: '详情' }].concat(o.ip ? [{ t: 'IP' }] : []);
    return table(cols, rows, o);
  }
  PAGES.audit = {
    title: '审计日志', skel: 'table',
    shell: function () {
      var f = S.f.audit;
      return '<section class="cd cd--flush"><div class="tb">' +
        '<label class="search"><span class="sr-only">操作者账号</span>' + ic('user') + '<input class="in" type="search" data-filter="audit.actor" placeholder="操作者账号（精确匹配）" value="' + esc(f.actor) + '"></label>' +
        '<label class="sr-only" for="auAct">操作类型</label><select class="in" id="auAct" data-filter-select="audit.action"><option value="">全部操作</option>' +
          Object.keys(AUDIT).map(function (k) { return '<option value="' + k + '"' + (k === f.action ? ' selected' : '') + '>' + esc(AUDIT[k][0]) + '</option>'; }).join('') + '</select>' +
        '<label class="sr-only" for="auLim">显示条数</label><select class="in" id="auLim" data-filter-select="audit.limit">' +
          ['100', '200', '500'].map(function (n) { return '<option value="' + n + '"' + (n === String(f.limit) ? ' selected' : '') + '>最近 ' + n + ' 条</option>'; }).join('') + '</select>' +
        '<button type="button" class="b b--ghost b--sm" id="auClear" data-act="auditClear"' + (f.actor || f.action ? '' : ' hidden') + '>清除筛选</button>' +
        '<span class="tb__count" id="cnt"></span></div><div id="body"></div></section>';
    },
    load: function () {
      var f = S.f.audit;
      return Promise.all([GET('/api/admin/audit' + qs({ limit: f.limit, actor: f.actor.trim(), action: f.action })), loadNames()]).then(function (x) { return x[0]; });
    },
    after: function (d) {
      var f = S.f.audit, x = $('#auClear'), c = $('#cnt');
      if (x) x.hidden = !(f.actor || f.action);
      if (c && d) c.textContent = '显示 ' + d.entries.length + ' 条';
    },
    render: function (d) {
      var f = S.f.audit;
      return auditTable(d.entries || [], { ip: true, caption: '审计日志', empty: f.actor || f.action ? '没有符合条件的审计记录。' : '还没有审计记录。' });
    }
  };

  /* ================= 页面：系统 ================= */
  PAGES.system = {
    title: '系统',
    load: function () { return GET('/api/admin/system'); },
    render: function (d) {
      var db = d.db || {}, rt = d.runtime || {}, st = d.settings || {};
      var runtime = card({ title: '运行状态', icon: 'pulse', body: dl([
        ['运行模式', rt.demo ? pill('演示模式', 'amber', true) + ' <span class="muted">未登录也能以虚构同学身份体验</span>' : pill('上线模式', 'green', true) + ' <span class="muted">所有操作都需要登录</span>'],
        ['Node.js', '<span class="mono">' + esc(rt.node || '—') + '</span>'],
        ['已运行', esc(dur(rt.uptimeSec))],
        ['内存占用', num(rt.memoryMB) + ' MB'],
        ['数据库文件', '<span class="mono" style="word-break:break-all">' + esc(db.file === ':memory:' ? ':memory:（内存，重启清空）' : db.file) + '</span>'],
        ['数据库大小', esc(bytes(db.sizeBytes))]
      ]) });
      var settings = card({ title: '设置', icon: 'gear', body:
        '<div class="fld__row" style="align-items:flex-start;gap:24px"><div><b>离线的虚构同学由系统模拟决定</b><p class="muted" style="margin:4px 0 0;font-size:13px">开启后，不在线的虚构同学会按各自的接单规则自动回复豚豚（接单、确认、评价）；关闭后只有在线的人能推进互助单。</p></div>' +
        '<label class="sw"><input type="checkbox" data-change="simulate"' + (st.simulate ? ' checked' : '') + ' aria-label="离线的虚构同学由系统模拟决定"><i></i></label></div>' });
      var lb = S.lastBackup;
      var backup = card({ title: '备份与导出', icon: 'download', body:
        '<div class="btns"><button type="button" class="b b--primary b--sm" data-act="backup"' + (rt.backups ? '' : ' disabled title="数据库在内存中，无法生成备份文件"') + '>' + ic('cube') + '立即备份数据库</button>' +
        '<a class="b b--ghost b--sm" href="/api/admin/system/export" download>' + ic('download') + '导出 JSON</a></div>' +
        '<p class="cd__foot" style="margin-top:12px">' + (rt.backups ? '备份文件保存在服务器的 data/backups/ 目录。' : '当前数据库在内存中，不能生成备份文件；可以先导出 JSON。') + '导出内容不含密码哈希和登录会话。</p>' +
        (lb ? note('green', 'checkCircle', '最近一次备份：<span class="mono">' + esc(lb.file) + '</span>（' + esc(bytes(lb.sizeBytes)) + '） · ' + T(lb.at, 'sec')) : '') });
      var max = Math.max.apply(null, (db.tables || []).map(function (t) { return t.rows; }).concat([1]));
      var tRows = (db.tables || []).map(function (t) {
        return { cells: ['<span class="mono">' + esc(t.name) + '</span>', esc(TABLES[t.name] || '—'),
          '<div style="display:grid;grid-template-columns:120px 64px;gap:12px;align-items:center;justify-content:end">' + meter(t.rows / max * 100, '', t.name + ' ' + t.rows + ' 行') + '<b class="tnum">' + num(t.rows) + '</b></div>'] };
      });
      var tables = card({ title: '数据表', icon: 'layers', flush: true, sub: (db.tables || []).length + ' 张表',
        body: table([{ t: '表名' }, { t: '内容' }, { t: '行数', c: 'r' }], tRows, { wrap: 'tbl-wrap--auto', empty: '没有数据表信息。' }) });
      var migs = (db.migrations || []).map(function (m) {
        return '<div class="li"><span class="li__icon">' + ic('layers') + '</span><div style="min-width:0"><div class="li__title li__title--wrap">v' + esc(m.version) + ' · ' + esc(m.name) + '</div><div class="li__sub">应用于 ' + T(m.at, 'sec') + '</div></div><span></span></div>';
      }).join('');
      var migCard = card({ title: '迁移记录', icon: 'clock', body: migs ? '<div class="list">' + migs + '</div>' : empty('没有迁移记录。', true) });
      var sc = S.resetScope;
      var danger = card({ title: '危险操作', icon: 'alert', cls: 'cd--danger', body:
        '<p class="muted" style="margin:0 0 16px;font-size:13.5px">重置会清空所选范围内的演示数据并恢复初始状态；账号、停用状态与审计日志会保留。此操作不可撤销，并会写入审计日志。</p>' +
        '<div class="radios radios--row" role="radiogroup" aria-label="重置范围">' + [
          ['a2a', '互助单与账本', '清空 A2A 互助单、消息和账本流水，积分恢复开户值（担保台同一本账，连带开新一轮）'],
          ['escrow', '#13 担保台', '进行中订单的冻结原路退回委托人，担保台开新一轮；同学余额不改回开户值'],
          ['all', '全部演示数据', '以上两项一起重置']
        ].map(function (x) {
          return '<label class="radio"><input type="radio" name="scope" value="' + x[0] + '" data-change="resetScope"' + (sc === x[0] ? ' checked' : '') + '><span><b>' + esc(x[1]) + '</b><small>' + esc(x[2]) + '</small></span></label>';
        }).join('') + '</div><div class="btns" style="margin-top:16px"><button type="button" class="b b--danger b--sm" data-act="reset">' + ic('alert') + '重置数据…</button></div>' });
      return '<div class="grid g2 stretch">' + runtime + '<div class="stack">' + settings + backup + '</div></div>' +
        '<div class="grid g-wide">' + tables + migCard + '</div>' + danger;
    }
  };

  PAGES.notfound = {
    title: '页面不存在',
    load: function () { return Promise.resolve({}); },
    render: function () {
      return '<section class="cd"><div class="state"><img src="assets/img/tt-chat.png" width="64" height="56" alt=""><h2>没有找到这个页面</h2><p>地址可能输错了，或者页面已经调整。</p>' +
        '<div class="btns"><a class="b b--primary b--sm" href="#/overview">回到总览</a></div></div></section>';
    }
  };

  /* ================= 交互 ================= */
  var fTimer = null;
  function setFilter(key, v) { var k = key.split('.'); if (S.f[k[0]]) S.f[k[0]][k[1]] = v; }
  function simToggle(el) {
    var on = el.checked;
    el.disabled = true;
    POST('/api/admin/system/settings', { simulate: on }).then(function () {
      toast(on ? '已开启：离线的虚构同学由系统模拟决定' : '已关闭系统模拟：只有在线的人能推进互助单', 'ok');
      el.disabled = false;
      afterAction();
    }, function (e) {
      el.disabled = false; el.checked = !on;
      if (!e.auth) toast('设置没有保存：' + e.message, 'error');
    });
  }
  var ACTS = {
    refresh: function (el) { replay(el, 'ma-spin'); refreshOv(); S.dirty = false; load('manual'); },
    retry: function () { var b = body(); if (b) b.innerHTML = skeleton(PAGES[S.route.key].skel); load('nav'); },
    logout: logout,
    seg: function (el) {
      setFilter(el.getAttribute('data-key'), el.getAttribute('data-v'));
      $$('button', el.parentNode).forEach(function (b) { var on = b === el; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      load('filter');
    },
    ttab: function (el) {
      S.f.threads.status = el.getAttribute('data-v');
      $$('.tab-btn', el.parentNode).forEach(function (b) { var on = b === el; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      load('filter');
    },
    msgf: function (el) { S.msgFilter = el.getAttribute('data-v'); paint(true); },
    auditClear: function () { S.f.audit.actor = ''; S.f.audit.action = ''; history.replaceState(null, '', '#/audit'); go(); },
    ban: function (el) { banModal(el.getAttribute('data-id'), el.getAttribute('data-name'), el.getAttribute('data-reason') || ''); },
    unban: function (el) { unbanModal(el.getAttribute('data-id'), el.getAttribute('data-name')); },
    resetpw: function (el) { resetPwModal(el.getAttribute('data-id'), el.getAttribute('data-name')); },
    tact: function (el) { threadActModal(el.getAttribute('data-op')); },
    backup: function (el) {
      el.disabled = true; el.classList.add('is-busy');
      POST('/api/admin/system/backup', {}).then(function (j) {
        S.lastBackup = { file: j.file, sizeBytes: j.sizeBytes, at: Date.now() };
        toast('已备份：' + j.file + '（' + bytes(j.sizeBytes) + '）', 'ok');
        afterAction();
      }, function (e) {
        el.disabled = false; el.classList.remove('is-busy');
        if (!e.auth) toast('备份失败：' + e.message, 'error');
      });
    },
    reset: function () {
      var scope = S.resetScope;
      openModal({
        title: '重置演示数据', danger: true, icon: 'alert', ok: '确认重置',
        body: '<div class="sum"><span><span class="muted">范围：</span><b>' + esc(SCOPE[scope]) + '</b></span></div>' +
          '<p>重置后，所选范围内的数据会被清空并恢复初始状态，<b>不能撤销</b>。账号和审计日志会保留。</p>' +
          '<div class="fld"><label for="mConfirm">请输入大写的 RESET 确认</label><input class="in in--wide mono" id="mConfirm" autocomplete="off" spellcheck="false" autocapitalize="characters" placeholder="RESET"></div>',
        init: function (f, ok) {
          var i = $('#mConfirm', f);
          ok.disabled = true;
          i.addEventListener('input', function () { ok.disabled = i.value.trim() !== 'RESET'; });
        },
        submit: function (f) {
          if ($('#mConfirm', f).value.trim() !== 'RESET') throw new Error('请输入 RESET 确认');
          return POST('/api/admin/system/reset', { scope: scope, confirm: 'RESET' });
        },
        done: function () { toast('已重置：' + SCOPE[scope], 'ok'); loadNames(true); afterAction(); }
      });
    }
  };
  var CHANGES = {
    simulate: simToggle,
    raw: function (el) { S.raw = el.checked; S.openRaw = {}; paint(true); },
    ledgerOwner: function (el) { S.f.ledger.owner = el.value; load('filter'); },
    resetScope: function (el) { S.resetScope = el.value; }
  };
  var SUBMITS = { escResolve: escResolve };

  doc.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var pwb = t.closest('[data-pw]');
    if (pwb) {
      var input = doc.getElementById(pwb.getAttribute('data-pw'));
      if (input) {
        var show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        pwb.innerHTML = ic(show ? 'eyeOff' : 'eye');
        pwb.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
        pwb.title = show ? '隐藏密码' : '显示密码';
      }
      return;
    }
    var fill = t.closest('[data-fill]');
    if (fill) {
      var target = doc.getElementById(fill.getAttribute('data-fill'));
      if (target) { target.value = fill.getAttribute('data-v'); target.dispatchEvent(new Event('input', { bubbles: true })); target.focus(); }
      return;
    }
    var a = t.closest('[data-act]');
    if (a && root.contains(a)) {
      if (a.disabled) return;
      var fn = ACTS[a.getAttribute('data-act')];
      if (fn) { e.preventDefault(); fn(a, e); }
      return;
    }
    var tr = t.closest('tr[data-href]');
    if (tr && !t.closest('a, button, input, select, textarea, label, summary')) {
      if (window.getSelection && String(window.getSelection()).length) return; // 正在选中文字时不跳转
      location.hash = tr.getAttribute('data-href');
    }
  });
  doc.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id) { var c = doc.querySelector('[data-counter="' + cssId(t.id) + '"]'); if (c) updateCounter(c); }
    var fk = t.getAttribute && t.getAttribute('data-filter');
    if (fk) {
      setFilter(fk, t.value);
      clearTimeout(fTimer);
      fTimer = setTimeout(function () { load('filter'); }, 300);
      return;
    }
    if (t.closest && t.closest('[data-form]')) { S.dirty = true; setSync(); }
  });
  doc.addEventListener('change', function (e) {
    var t = e.target;
    var fs = t.getAttribute && t.getAttribute('data-filter-select');
    if (fs) { setFilter(fs, t.value); if (S.route && S.route.key === 'audit') PAGES.audit.after(null); load('filter'); return; }
    var ch = t.getAttribute && t.getAttribute('data-change');
    if (ch && CHANGES[ch]) { CHANGES[ch](t); return; }
    if (t.closest && t.closest('[data-form]')) { S.dirty = true; setSync(); }
  });
  doc.addEventListener('submit', function (e) {
    var f = e.target, k = f.getAttribute && f.getAttribute('data-submit');
    if (k && SUBMITS[k]) { e.preventDefault(); SUBMITS[k](f); }
  });
  doc.addEventListener('toggle', function (e) {
    var t = e.target;
    if (t && t.tagName === 'DETAILS' && t.hasAttribute('data-raw')) S.openRaw[t.getAttribute('data-raw')] = t.open;
  }, true);
  doc.addEventListener('focusout', function () { setTimeout(function () { if (S.me) setSync(S.loading ? 'loading' : S.syncErr ? 'error' : ''); }, 0); });
  doc.addEventListener('keydown', function (e) {
    var st = S.modal;
    if (!st) return;
    if (e.key === 'Escape' && !st.busy) { e.preventDefault(); closeModal(); return; }
    if (e.key === 'Tab') {
      var f = $$('button:not([disabled]), input:not([disabled]), textarea, select, a[href]', st.el).filter(function (x) { return x.offsetParent !== null; });
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!st.el.contains(doc.activeElement)) { e.preventDefault(); first.focus(); }
    }
  });
  doc.addEventListener('visibilitychange', function () {
    if (doc.visibilityState === 'visible' && S.me && Date.now() - S.lastAt > 10000) tick();
  });
  window.addEventListener('hashchange', go);
  // 窗口变窄时侧栏收成图标、每项高度会变：高亮块直接重新就位
  window.addEventListener('resize', function () { var nav = $('#nav'); if (nav) placeInd(nav, true); });

  /* ================= 启动 ================= */
  function boot() {
    GET('/api/auth/me').then(function (j) {
      S.demo = !!j.demo;
      if (j.user && j.user.role === 'admin') { S.me = j.user; startApp(); }
      else showLogin(j);
    }, function (e) {
      root.innerHTML = '<main class="login"><section class="cd login__card"><div class="state" style="padding:16px 0"><img src="assets/img/tt-chat.png" width="64" height="56" alt="">' +
        '<h2>连不上豚豚服务</h2><p>' + esc(e.message) + '。请先用 <span class="mono">npm start</span> 启动服务，再刷新本页。</p>' +
        '<button type="button" class="b b--primary b--sm" id="bootRetry">重试</button></div></section></main>';
      $('#bootRetry').addEventListener('click', boot);
    });
  }
  boot();
})();
