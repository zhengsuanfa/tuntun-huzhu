/* 豚豚 · 小程序外壳：路由、页面注册、底部弹层、提示条、标签栏
   页面约定（各题模块按此注册）：
   TT.page({
     id: 'credit',
     match: /^\/credit(?:\/([\w-]+))?$/,          // 匹配 location.hash 去掉 '#' 后的路径
     render: function (ctx, m) {                    // m 为正则匹配结果
       return { title, back: '/me' | null, tab: 0..4 | null, tag: true|false, html, bar }
     },
     actions: { 'credit:recalc': function (ctx, el, ev) {} },   // [data-act] 点击
     onChange: function (ctx, el, ev) {},           // 表单 input/change（可选）
     onSubmit: function (ctx, form, ev) {},         // 表单提交（可选，已 preventDefault）
     mount: function (ctx) {}                       // 渲染后回调（可选，例如画布）
   });
*/
(function () {
  'use strict';
  var TT = window.TT = window.TT || {};
  var I = window.TTIcons;
  var W = window.TTWorld;
  var pages = [];
  var pageState = {};
  var current = null;
  var $ = function (id) { return document.getElementById(id); };
  var MO = window.TTMotion || { on: function () { return false; }, morph: function (el, h) { el.innerHTML = h; return []; }, play: function () {}, enter: function () {}, count: function () {}, seg: function () {}, burst: function () {} };

  var IMG = {
    'tt-wave': [162, 113], 'tt-hello': [156, 108], 'tt-chat': [64, 56], 'tt-parcel': [182, 131], 'tt-star': [148, 126],
    'tt-cheer': [128, 100], 'tt-bubble': [239, 150], 'tt-avatar': [78, 86], 'tt-starhug': [140, 104], 'tt-peek': [99, 86],
    'ic-food': [66, 60], 'ic-books': [65, 60], 'ic-parcel': [64, 60], 'ic-shop': [65, 60], 'ic-people': [66, 58], 'ic-calendar': [65, 58],
    'ic-bag': [65, 58], 'ic-crown': [65, 58], 'ic-parcel-s': [44, 42], 'ic-laptop': [114, 66], 'ic-parcel-l': [88, 88], 'ic-books-l': [88, 74],
    'ic-bell': [69, 74], 'ic-cal-l': [67, 69], 'ic-box-p': [59, 46], 'ic-cube-p': [54, 48], 'ic-food-s': [74, 54],
    'av-lin': [87, 87], 'av-chen': [87, 90], 'av-lin-s': [64, 64], 'av-xiaolin': [64, 69], 'il-map': [300, 370], 'il-route': [362, 169]
  };
  TT.IMG = IMG;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // 图片一律按原始像素尺寸 × scale 等比显示，不拉伸
  function img(name, scale, style) {
    var wh = IMG[name] || [48, 48]; var s = scale || 1;
    var w = Math.round(wh[0] * s), h = Math.round(wh[1] * s);
    return '<img src="assets/img/' + name + '.png" width="' + w + '" height="' + h + '" alt="" style="width:' + w + 'px;height:' + h + 'px;' + (style || '') + '">';
  }
  function icon(n, cls) { return I.icon(n, cls); }
  // 模型来源标注：source 以 'saig' 开头 → 「SAIG 生成」，否则「规则模板」；title 里带模型名。
  // 本地联调（npm run dev:mock）时模型名以 mock 开头：那不是真实 SAIG，一律标「模拟模型」
  function isMockModel(s) {
    var h = window.TT && window.TT.hub, m = (h && h.ai && h.ai.model) || '';
    return /^saig:mock/i.test(s) || /^mock/i.test(m);
  }
  function aiTag(source, label) {
    var s = String(source || '');
    if (s.indexOf('saig') === 0 && isMockModel(s)) return '<span class="ai-tag ai-tag--mock" title="本地模拟模型（npm run dev:mock），不是真实 SAIG">模拟模型</span>';
    if (s.indexOf('saig') === 0) return '<span class="ai-tag ai-tag--saig" title="' + esc(s.replace(/^saig:?/, '') || 'SAIG') + '">' + (label || 'SAIG 生成') + '</span>';
    return '<span class="ai-tag ai-tag--rule">' + (label || '规则模板') + '</span>';
  }
  function aiThinking(text) { return '<span class="ai-thinking"><i></i><i></i><i></i>' + (text ? ' ' + esc(text) : '') + '</span>'; }
  function pts(n, size, cls) {
    var v = typeof n === 'number' ? n.toFixed(2).replace(/\.00$/, '') : n;
    return '<span class="price ' + (cls || '') + '" style="font-size:' + (size || 18) + 'px">' + esc(v) + '<small>积分</small></span>';
  }
  // 头像：有插画用插画，否则用首字圆标
  function av(id, size) {
    var c = W.get(id) || { initial: '豚', color: '#7FA8F8', name: id };
    var s = size || 44;
    if (c.avatar) return '<span class="ava" style="width:' + s + 'px;height:' + s + 'px">' + '<img src="assets/img/' + c.avatar + '.png" alt="" style="width:100%;height:100%;object-fit:cover"></span>';
    return '<span class="ava ava--txt" style="width:' + s + 'px;height:' + s + 'px;font-size:' + Math.round(s * 0.42) + 'px;background:linear-gradient(160deg,' + c.color + ',' + shade(c.color) + ')">' + esc(c.initial) + '</span>';
  }
  function ttAv(size) { var s = size || 40; return '<span class="tt-ava" style="width:' + s + 'px;height:' + s + 'px"><img src="assets/img/tt-chat.png" alt="豚豚"></span>'; }
  function shade(hex) {
    var n = parseInt(hex.slice(1), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    var f = function (v) { return Math.max(0, Math.round(v * 0.78)); };
    return 'rgb(' + f(r) + ',' + f(g) + ',' + f(b) + ')';
  }

  /* ---------- 存储（本地 KV，按作品前缀隔离） ---------- */
  var PREFIX = 'tuntun/v1/';
  function load(key, def) {
    try { var raw = localStorage.getItem(PREFIX + key); return raw == null ? def : JSON.parse(raw); } catch (e) { return def; }
  }
  function save(key, val) { try { localStorage.setItem(PREFIX + key, JSON.stringify(val)); return true; } catch (e) { return false; } }
  function clearAll() {
    var ks = []; for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf(PREFIX) === 0) ks.push(k); }
    ks.forEach(function (k) { localStorage.removeItem(k); });
  }

  /* ---------- 提示条 ---------- */
  function toast(msg, tone) {
    var box = $('toasts'); if (!box) return;
    var el = document.createElement('div');
    el.className = 'toast toast--' + (tone || 'info');
    el.innerHTML = icon(tone === 'error' ? 'alert' : tone === 'ok' ? 'checkCircle' : 'info') + '<span>' + esc(msg) + '</span>';
    box.appendChild(el);
    while (box.children.length > 3) box.removeChild(box.firstChild);
    setTimeout(function () { el.classList.add('toast--out'); setTimeout(function () { el.remove(); }, 300); }, 2600);
  }

  /* ---------- 底部弹层 ---------- */
  var sheetStack = [];
  function sheet(opts) {
    return new Promise(function (resolve) {
      var layer = $('layer');
      var wrap = document.createElement('div');
      wrap.className = 'sheet-wrap';
      wrap.innerHTML = '<div class="sheet-mask" data-close="1"></div><div class="sheet" role="dialog" aria-modal="true" aria-label="' + esc(opts.title || '') + '">' +
        '<div class="sheet__handle"></div>' +
        (opts.title ? '<div class="sheet__head"><b>' + esc(opts.title) + '</b><button class="sheet__x" data-close="1" aria-label="关闭">' + icon('x') + '</button></div>' : '') +
        '<div class="sheet__body">' + (opts.html || '') + '</div>' +
        (opts.actions && opts.actions.length ? '<div class="sheet__acts">' + opts.actions.map(function (a, i) {
          return '<button class="btn btn--' + (a.tone || (i === opts.actions.length - 1 ? 'primary' : 'outline')) + ' btn--lg" data-ret="' + esc(a.value) + '">' + esc(a.label) + '</button>';
        }).join('') + '</div>' : '') + '</div>';
      layer.appendChild(wrap);
      var prevFocus = document.activeElement;
      function close(v) {
        if (!wrap.parentNode) return;
        wrap.classList.add('sheet-wrap--out');
        setTimeout(function () { wrap.remove(); }, MO.on() ? 260 : 0);
        sheetStack.pop();
        if (prevFocus && prevFocus.focus) try { prevFocus.focus(); } catch (e) {}
        resolve(v);
      }
      sheetStack.push(close);
      wrap.addEventListener('click', function (e) {
        var t = e.target.closest('[data-close],[data-ret]'); if (!t) return;
        if (t.hasAttribute('data-close')) return close(null);
        var v = t.getAttribute('data-ret');
        if (opts.collect) { var r = opts.collect(wrap, v); if (r === false) return; if (r !== undefined) return close(r); }
        close(v);
      });
      if (opts.mount) opts.mount(wrap, close);
      MO.seg(wrap);
      requestAnimationFrame(function () { wrap.classList.add('sheet-wrap--in'); var f = wrap.querySelector('[autofocus],input,textarea,select,.sheet__acts .btn'); if (f) f.focus(); });
    });
  }
  function confirm(o) {
    return sheet({ title: o.title, html: '<div class="sheet__text">' + (o.html || esc(o.body || '')) + '</div>', actions: [{ label: o.cancel || '取消', value: 'no', tone: 'outline' }, { label: o.ok || '确定', value: 'yes', tone: o.tone || 'primary' }] })
      .then(function (v) { return v === 'yes'; });
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && sheetStack.length) sheetStack[sheetStack.length - 1](null); });

  /* ---------- 路由与渲染 ---------- */
  var TABS = [['home', '校园', '/campus'], ['compass', '发现', '/discover'], ['chat', '豚豚', '/tt'], ['bell', '消息', '/msgs'], ['user', '我的', '/me']];
  function tabbar(on) {
    return TABS.map(function (t, i) {
      return '<a class="tab' + (i === on ? ' tab--on' : '') + '" href="#' + t[2] + '"' + (i === on ? ' aria-current="page"' : '') + '>' + icon(t[0]) + t[1] + '</a>';
    }).join('');
  }
  function path() { var h = location.hash.replace(/^#/, ''); return h || '/campus'; }
  // 切换方向：点返回 / 回到上一页 → pop（从左滑入）；底部标签之间 → tab（上浮）；其余 → push（从右滑入）
  var trail = [], navDir = null, lastTab = null;
  function direction(p, tab) {
    var dir;
    if (navDir) { dir = navDir; navDir = null; }
    else if (!trail.length || (tab != null && lastTab != null)) dir = 'tab';
    else if (trail.length > 1 && trail[trail.length - 2] === p) dir = 'pop';
    else dir = 'push';
    if (dir === 'tab') trail = [p];
    else if (dir === 'pop') { var i = trail.lastIndexOf(p); trail = i >= 0 ? trail.slice(0, i + 1) : [p]; }
    else if (trail[trail.length - 1] !== p) trail.push(p);
    if (trail.length > 30) trail = trail.slice(-30);
    lastTab = tab;
    return dir;
  }
  function go(p) { if (('#' + p) === location.hash) render(); else location.hash = p; }

  var ctx = {
    icon: icon, img: img, esc: esc, aiTag: aiTag, aiThinking: aiThinking, pts: pts, av: av, ttAv: ttAv, toast: toast, sheet: sheet, confirm: confirm,
    load: load, save: save, clearAll: clearAll, go: go, world: W,
    get me() { return TT.me(); },
    get state() { return current ? (pageState[current.id] = pageState[current.id] || {}) : {}; },
    stateOf: function (id) { return (pageState[id] = pageState[id] || {}); },
    rerender: function () { render(true); },
    get hub() { return TT.hub; }
  };
  TT.ctx = ctx;
  TT.me = function () { return load('me', W.ONLINE[0]); };

  function render(keepScroll) {
    var p = path(), m = null, pg = null;
    // 上线模式没登录：除登录 / 注册页外都先去登录
    var acc = TT.account;
    if (acc && acc.needLogin && !/^\/(login|register)(\/|$)/.test(p)) { location.hash = '/login'; return; }
    if (TT.reviewer && !/^\/escrow(\/|$)/.test(p)) { location.hash = '/escrow'; return; } // 复核员手机只开担保台
    for (var i = 0; i < pages.length; i++) { m = pages[i].match.exec(p); if (m) { pg = pages[i]; break; } }
    if (!pg) { location.hash = '/campus'; return; }
    var body = $('main');
    var same = keepScroll && current === pg;
    var top = same ? body.scrollTop : 0;
    var nearBottom = same && body.scrollHeight - body.scrollTop - body.clientHeight < 60;
    // 重绘时保留输入框内容与焦点（实时刷新不打断主人输入）
    var keep = {}, focusId = null, selS = 0, selE = 0;
    if (same) {
      Array.prototype.forEach.call($('app').querySelectorAll('input[id],textarea[id],select[id]'), function (el) {
        keep[el.id] = el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value;
      });
      var ae = document.activeElement;
      if (ae && ae.id && $('app').contains(ae)) { focusId = ae.id; try { selS = ae.selectionStart; selE = ae.selectionEnd; } catch (e) {} }
    }
    current = pg;
    var out;
    try { out = pg.render(ctx, m) || {}; } catch (err) { console.error(err); out = { title: '出错了', html: '<div class="card card--pad">页面渲染失败：' + esc(err.message) + '</div>', back: '/campus' }; }
    var title = $('navTitle'), newTitle = out.title || '豚豚';
    if (title.textContent !== newTitle) { title.textContent = newTitle; MO.play(title, 'mx-title'); }
    document.title = (out.title || '豚豚') + ' · 豚豚互助';
    var back = $('navBack'); back.hidden = false; back.style.visibility = out.back ? 'visible' : 'hidden'; back.tabIndex = out.back ? 0 : -1; back.setAttribute('aria-hidden', out.back ? 'false' : 'true'); back.setAttribute('data-back', out.back || '');
    $('app').classList.toggle('has-tag', out.tag !== false);
    // 同一页面重绘：只改变化的节点（过渡动画才播得出来，输入与滚动不被打断）；换页面：整块换掉并播入场
    var view = $('view');
    if (same) MO.morph(view, out.html || '');
    else { view.innerHTML = out.html || ''; MO.enter(view, direction(p, out.tab)); }
    var bar = $('actions'), hadBar = !bar.hidden; MO.morph(bar, out.bar || ''); bar.hidden = !out.bar;
    if (out.bar && (!same || !hadBar)) MO.play(bar, 'mx-bar');
    var tb = $('tabbar'); tb.hidden = out.tab == null; if (out.tab != null) { tb.style.setProperty('--tab', out.tab); MO.morph(tb, tabbar(out.tab)); }
    if (same) {
      Object.keys(keep).forEach(function (id) {
        var el = document.getElementById(id); if (!el) return;
        if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked !== keep[id]) el.checked = keep[id]; }
        else if (el.getAttribute('data-keep') !== 'no' && el.value !== keep[id]) el.value = keep[id];
      });
      // 焦点还在原来的输入框上（重绘保留了它）就不再动，免得打断中文输入法
      if (focusId) { var f = document.getElementById(focusId); if (f && document.activeElement !== f) { f.focus(); try { f.setSelectionRange(selS, selE); } catch (e) {} } }
    }
    body.scrollTop = out.scrollBottom && (!same || nearBottom) ? body.scrollHeight : top;
    if (pg.mount) try { pg.mount(ctx, m); } catch (err) { console.error(err); }
    MO.seg(view); MO.seg(bar);
    MO.count(view, !same);
  }
  // 数据变化时：当前页面声明 live 才重绘；底部弹层打开时延后
  var pendingRefresh = false;
  TT.refresh = function () {
    if (!current || !current.live) return;
    if (sheetStack.length) { pendingRefresh = true; return; }
    if (pendingRefresh) pendingRefresh = false;
    render(true);
  };
  setInterval(function () { if (pendingRefresh && !sheetStack.length) TT.refresh(); }, 400);
  TT.render = render;
  TT.page = function (def) { pages.push(def); };
  TT.go = go;
  TT.motion = MO;
  ctx.motion = MO;

  function findAct(e) { return e.target.closest('[data-act]'); }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('#navBack'); if (b) { navDir = 'pop'; var t = b.getAttribute('data-back'); if (t) go(t); else history.back(); return; }
    if (e.target.closest('#menuBtn')) { TT.openMenu && TT.openMenu(); return; }
    if (e.target.closest('#homeBtn')) { go('/campus'); return; }
    var a = findAct(e); if (!a || !current) return;
    if (!document.getElementById('app').contains(a)) return;
    var name = a.getAttribute('data-act');
    var h = (current.actions && current.actions[name]) || (TT.globalActions && TT.globalActions[name]);
    if (h) { e.preventDefault(); h(ctx, a, e); }
  });
  ['input', 'change'].forEach(function (type) {
    document.addEventListener(type, function (e) { if (current && current.onChange && $('app').contains(e.target)) current.onChange(ctx, e.target, e); });
  });
  document.addEventListener('submit', function (e) {
    if (!current || !current.onSubmit || !$('app').contains(e.target)) return;
    e.preventDefault(); current.onSubmit(ctx, e.target, e);
  });
  window.addEventListener('hashchange', function () { render(false); });
  TT.start = function () { render(false); };
})();
