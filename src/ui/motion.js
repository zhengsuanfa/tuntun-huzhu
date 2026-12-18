/* 豚豚 · 动效层（外壳与各页面共用，UMD 全局 TTMotion）
   1. 开关：自动化测试（navigator.webdriver）下默认关闭，保证断言与截图稳定；?motion=on 强制打开，?motion=off 关闭；
      系统「减弱动态效果」时只保留淡入淡出。关闭时 <html> 带 m-off，CSS 一律不播放。
   2. morph(target, html)：同一页面重绘时只改变化的节点，不整块替换。这样开关、进度条、分段指示器的过渡才播得出来，
      输入框、焦点、滚动位置也不会被打断；新插入的节点带 mx-in 播一次入场。节点用 id 或 data-mid 识别身份。
   3. enter(view, dir)：切换页面时的入场（push 从右、pop 从左、tab 上浮），配合 CSS 逐个错开。
   4. count(root, fromZero)：数字从 0（或上一次的值）滚到当前值，只改文字节点，结束时与原文一字不差。
   5. seg(root)：分段控件的高亮块滑到选中项。
   6. burst(el)：庆祝时刻的一小簇彩点（发布成功、零泄露、放款等）。 */
(function (root) {
  'use strict';
  var html = document.documentElement;
  var q = location.search || '';
  if (/[?&]motion=off\b/.test(q) || (navigator.webdriver && !/[?&]motion=on\b/.test(q))) html.classList.add('m-off');
  var RM = root.matchMedia ? root.matchMedia('(prefers-reduced-motion: reduce)') : null;
  function on() { return !html.classList.contains('m-off'); }
  function moving() { return on() && !(RM && RM.matches); }   // 允许位移 / 数字滚动

  /* ---------- morph：按身份比对，只改变化的部分 ---------- */
  function keyOf(n) { return n.nodeType === 1 ? (n.id || n.getAttribute('data-mid') || '') : ''; }
  function same(a, b) { return !!a && !!b && a.nodeType === b.nodeType && a.nodeName === b.nodeName && keyOf(a) === keyOf(b); }
  // 表单控件沿用外壳原来的规则：有 id 的控件保留主人正在输入的值（data-keep="no" 的输入框跟随新内容），没 id 的跟随新内容
  function keeps(el) { return !!el.id && (el.type === 'checkbox' || el.type === 'radio' || el.getAttribute('data-keep') !== 'no'); }
  // 运行时加上的动效类（mx- 前缀）在同步 class 时保留，避免重绘把正在播放的动画打断
  function runtimeClasses(a) {
    var c = a.getAttribute('class');
    if (!c || c.indexOf('mx-') < 0) return '';
    return c.split(/\s+/).filter(function (x) { return x.indexOf('mx-') === 0; }).join(' ');
  }
  function syncAttrs(a, b) {
    var i, n, keepCls = runtimeClasses(a);
    for (i = a.attributes.length - 1; i >= 0; i--) {
      n = a.attributes[i].name;
      if (!b.hasAttribute(n)) { if (n === 'class' && keepCls) a.setAttribute('class', keepCls); else a.removeAttribute(n); }
    }
    for (i = 0; i < b.attributes.length; i++) {
      var at = b.attributes[i], v = at.value;
      if (at.name === 'class' && keepCls) v = v + ' ' + keepCls;
      if (a.getAttribute(at.name) !== v) a.setAttribute(at.name, v);
    }
  }
  var inserted = null;
  function insert(parent, node, before) {
    parent.insertBefore(node, before || null);
    if (node.nodeType === 1 && inserted) inserted.push(node);
  }
  // data-mx：运行时加的装饰节点（分段高亮块等），重绘时原样保留，不参与比对
  function deco(n) { return n && n.nodeType === 1 && n.hasAttribute('data-mx'); }
  function skipDeco(n) { while (deco(n)) n = n.nextSibling; return n; }
  function morphChildren(from, to) {
    var f = skipDeco(from.firstChild), t = to.firstChild;
    while (t) {
      f = skipDeco(f);
      var next = t.nextSibling;
      if (same(f, t)) { morphNode(f, t); f = f.nextSibling; t = next; continue; }
      var k = keyOf(t), hit = null, s;
      if (k) for (s = f; s; s = s.nextSibling) { if (s.nodeType === 1 && s.nodeName === t.nodeName && keyOf(s) === k) { hit = s; break; } }
      if (hit) { from.insertBefore(hit, f); morphNode(hit, t); t = next; continue; }
      if (f && !keyOf(f) && same(skipDeco(f.nextSibling), t)) { var gone = f; f = f.nextSibling; from.removeChild(gone); continue; }   // 删掉了一个
      if (f && next && same(f, next)) { insert(from, t, f); t = next; continue; }                                          // 插进来一个
      if (f && !keyOf(f)) { var old = f; f = f.nextSibling; insert(from, t, old); from.removeChild(old); t = next; continue; } // 换掉一个
      insert(from, t, f); t = next;
    }
    while (f) { var n2 = f.nextSibling; if (!deco(f)) from.removeChild(f); f = n2; }
  }
  function morphNode(a, b) {
    if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
    var tag = a.nodeName;
    if (tag === 'INPUT') {
      var v = a.value, c = a.checked;
      syncAttrs(a, b);
      if (a.type === 'file') return;
      if (a.type === 'checkbox' || a.type === 'radio') { var nc = keeps(a) ? c : b.hasAttribute('checked'); if (a.checked !== nc) a.checked = nc; }
      else { var nv = keeps(a) ? v : (b.getAttribute('value') || ''); if (a.value !== nv) a.value = nv; }
      return;
    }
    if (tag === 'TEXTAREA') {
      var tv = a.value;
      syncAttrs(a, b);
      if (a.defaultValue !== b.defaultValue) a.defaultValue = b.defaultValue;
      var want = keeps(a) ? tv : b.defaultValue;
      if (a.value !== want) a.value = want;
      return;
    }
    if (tag === 'SELECT') {
      var sv = a.value;
      syncAttrs(a, b); morphChildren(a, b);
      var nsv = keeps(a) ? sv : b.value;
      if (a.value !== nsv) a.value = nsv;
      return;
    }
    // <details> 的展开 / 收起由主人点，重绘时保留（实时刷新不把主人打开的条目收起来）
    var open = tag === 'DETAILS' ? a.open : null;
    syncAttrs(a, b);
    if (open !== null && a.open !== open) a.open = open;
    if (a.hasAttribute('data-morph-skip')) return;   // 例如画布：内容由页面脚本自己画
    morphChildren(a, b);
  }
  // data-flip 容器里带 data-mid 的条目：重排时从旧位置滑到新位置（FLIP）
  function morph(target, markup) {
    var tpl = document.createElement('template');
    tpl.innerHTML = markup;
    var flips = [];
    if (moving()) Array.prototype.forEach.call(target.querySelectorAll('[data-flip] > [data-mid]'), function (el) { flips.push([el, el.getBoundingClientRect()]); });
    inserted = [];
    morphChildren(target, tpl.content);
    var list = inserted; inserted = null;
    if (on()) {
      // 同一处一次插进来好几个（例如一轮对话的两条气泡、重写后的几段）：依次错开 45ms
      var parents = [], counts = [];
      list.forEach(function (el) {
        var i = parents.indexOf(el.parentNode);
        if (i < 0) { parents.push(el.parentNode); counts.push(0); i = parents.length - 1; }
        if (counts[i]) el.style.setProperty('--mx-d', Math.min(counts[i], 8) * 45 + 'ms');
        counts[i]++;
        play(el, 'mx-in');
      });
    }
    flips.forEach(function (f) {
      var el = f[0]; if (!el.isConnected || !el.animate) return;
      var r = el.getBoundingClientRect(), dx = f[1].left - r.left, dy = f[1].top - r.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      el.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }], { duration: 560, easing: 'cubic-bezier(.22, 1, .36, 1)' });
    });
    return list;
  }
  // 播一次性的动效类：播完自动移除；同一个类重复触发时先移除再加，确保重新播放
  function play(el, cls) {
    if (!el || !on()) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    var done = function (e) { if (e && e.target !== el) return; el.classList.remove(cls); el.removeEventListener('animationend', done); };
    el.addEventListener('animationend', done);
    setTimeout(function () { done(); }, 1600);
  }

  /* ---------- 页面入场 ---------- */
  var enterTimer = 0;
  function enter(view, dir) {
    if (!view) return;
    view.classList.remove('m-enter', 'm-enter--push', 'm-enter--pop', 'm-enter--tab');
    if (!on()) return;
    void view.offsetWidth;
    view.classList.add('m-enter', 'm-enter--' + (dir || 'push'));
    clearTimeout(enterTimer);
    enterTimer = setTimeout(function () { view.classList.remove('m-enter', 'm-enter--push', 'm-enter--pop', 'm-enter--tab'); }, 1100);
  }

  /* ---------- 数字滚动 ---------- */
  var NUM = /-?\d[\d,]*(?:\.\d+)?/;
  var shown = typeof WeakMap === 'function' ? new WeakMap() : null;
  function numNode(el) {
    var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null), n;
    while ((n = w.nextNode())) if (NUM.test(n.nodeValue)) return n;
    return null;
  }
  function parseNum(s) { var m = NUM.exec(s); if (!m) return null; var raw = m[0]; return { raw: raw, v: Number(raw.replace(/,/g, '')), dec: (raw.split('.')[1] || '').length, comma: raw.indexOf(',') >= 0, at: m.index }; }
  function fmt(v, p) {
    var s = v.toFixed(p.dec);
    if (p.comma) { var parts = s.split('.'); parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ','); s = parts.join('.'); }
    return s;
  }
  var COUNT_SEL = '[data-count], .kpi .v';
  function count(scope, fromZero) {
    if (!scope || !shown) return;
    var els = scope.querySelectorAll ? scope.querySelectorAll(COUNT_SEL) : [];
    Array.prototype.forEach.call(els, function (el) {
      var node = numNode(el); if (!node) return;
      var finalText = node.nodeValue, p = parseNum(finalText); if (!p || !isFinite(p.v)) return;
      var rec = shown.get(el);
      if (rec && rec.node === node && rec.final === finalText) { if (rec.raf) node.nodeValue = rec.text; return; }   // 重绘把文字改回终值时，接着播
      var from = fromZero || !rec ? 0 : rec.value;
      if (rec && rec.raf) cancelAnimationFrame(rec.raf);
      if (rec && !fromZero) play(el, 'mx-bump');
      var r = { node: node, final: finalText, value: from, text: finalText, raf: 0 };
      shown.set(el, r);
      if (!moving() || from === p.v || Math.abs(p.v) > 1e7) { r.value = p.v; return; }
      var t0 = 0, dur = Math.min(900, 520 + Math.abs(p.v - from) * 6);
      var head = finalText.slice(0, p.at), tail = finalText.slice(p.at + p.raw.length);
      function step(ts) {
        if (!t0) t0 = ts;
        var k = Math.min(1, (ts - t0) / dur), e = 1 - Math.pow(1 - k, 3);
        var cur = from + (p.v - from) * e;
        r.value = cur;
        r.text = k < 1 ? head + fmt(cur, p) + tail : finalText;
        if (node.nodeValue !== r.text) node.nodeValue = r.text;
        r.raf = k < 1 ? requestAnimationFrame(step) : 0;
      }
      r.text = head + fmt(from, p) + tail; node.nodeValue = r.text;
      r.raf = requestAnimationFrame(step);
    });
  }

  /* ---------- 分段控件：高亮块滑到选中项 ----------
     第一次见到某个分段控件时，照着选中项的样子（背景、圆角、阴影）做一块高亮，放在按钮下面；
     之后选中项变了，高亮块滑过去。高亮块带 data-mx，重绘时保留。 */
  function seg(scope) {
    var list = (scope || document).querySelectorAll('.seg');
    Array.prototype.forEach.call(list, function (s) {
      var onEl = null, i;
      for (i = 0; i < s.children.length; i++) if (s.children[i].classList.contains('on')) { onEl = s.children[i]; break; }
      var pill = null;
      for (i = 0; i < s.children.length; i++) if (s.children[i].classList.contains('m-seg-pill')) { pill = s.children[i]; break; }
      if (!onEl || !onEl.offsetWidth) { if (pill) pill.style.opacity = '0'; return; }
      var fresh = !pill;
      if (fresh) {
        var cs = getComputedStyle(onEl);
        pill = document.createElement('span');
        pill.className = 'm-seg-pill';
        pill.setAttribute('data-mx', '');
        pill.setAttribute('aria-hidden', 'true');
        pill.style.background = cs.backgroundImage && cs.backgroundImage !== 'none' ? cs.backgroundImage : cs.backgroundColor;
        pill.style.borderRadius = cs.borderRadius;
        pill.style.boxShadow = cs.boxShadow;
        pill.style.transition = 'none';
        s.insertBefore(pill, s.firstChild);
        s.classList.add('mx-seg');
      }
      pill.style.opacity = '1';
      pill.style.width = onEl.offsetWidth + 'px';
      pill.style.height = onEl.offsetHeight + 'px';
      pill.style.transform = 'translate3d(' + onEl.offsetLeft + 'px,' + onEl.offsetTop + 'px,0)';
      if (fresh) { void pill.offsetWidth; pill.style.transition = ''; }
    });
  }
  root.addEventListener('resize', function () { seg(document); });

  /* ---------- 庆祝：一小簇彩点 ---------- */
  var COLORS = ['#2F78FA', '#7C5CFF', '#36C48A', '#FFB648', '#FF7A8A', '#5AB8FF'];
  // el 可以是元素，也可以是事先量好的位置（元素可能在重绘后消失）
  function burst(el, n) {
    if (!el || !moving()) return;
    var r = el.getBoundingClientRect ? el.getBoundingClientRect() : el, host = document.getElementById('app') || document.body, hr = host.getBoundingClientRect();
    var box = document.createElement('div');
    box.className = 'm-burst';
    box.style.left = (r.left - hr.left + r.width / 2) + 'px';
    box.style.top = (r.top - hr.top + r.height / 2) + 'px';
    var count = n || 14;
    for (var i = 0; i < count; i++) {
      var d = document.createElement('i'), ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5, dist = 38 + Math.random() * 34;
      d.style.setProperty('--dx', (Math.cos(ang) * dist).toFixed(1) + 'px');
      d.style.setProperty('--dy', (Math.sin(ang) * dist - 10).toFixed(1) + 'px');
      d.style.setProperty('--rot', Math.round(Math.random() * 360) + 'deg');
      d.style.background = COLORS[i % COLORS.length];
      if (i % 3 === 0) d.className = 'm-burst__bar';
      box.appendChild(d);
    }
    host.appendChild(box);
    setTimeout(function () { box.remove(); }, 1100);
  }

  root.TTMotion = { on: on, moving: moving, morph: morph, play: play, enter: enter, count: count, seg: seg, burst: burst };
})(window);
