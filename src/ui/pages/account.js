/* 豚豚 · 账号：登录 /login · 注册 /register · 账号与安全 /account
   只在服务模式（npm start）下可用；单机模式下这些页面说明「需要服务端」。
   不收集任何真实身份信息：昵称、账号、密码、楼栋（虚构校园）、豚豚性格。 */
(function () {
  'use strict';
  var TT = window.TT, W = window.TTWorld;
  var PERSONAS = [['gentle', '温柔细心'], ['lively', '元气活泼'], ['calm', '冷静高效']];

  function acc() { return TT.account || { server: false }; }
  function post(url, body) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), credentials: 'same-origin' })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: '服务返回异常（' + r.status + '）' }; }); })
      .catch(function () { return { ok: false, error: '连接服务端失败' }; });
  }
  function enterApp() { location.hash = '/me'; location.reload(); }
  function noServer(ctx, title) {
    return { title: title, back: '/me', tab: null, html: '<div class="card card--pad ac-card"><div class="note note--amber">' + ctx.icon('info') + '<span>账号需要服务端。请用 <b>npm start</b> 启动后从本机地址打开；单机模式下用「切换演示主人」体验。</span></div></div>' };
  }
  function errBox(msg) { return msg ? '<div class="note note--red ac-err" role="alert">' + TT.ctx.icon('alert') + '<span>' + TT.ctx.esc(msg) + '</span></div>' : ''; }
  function busyBtn(ctx, label, busy) { return '<button type="submit" class="btn btn--primary btn--lg ac-submit"' + (busy ? ' disabled aria-busy="true"' : '') + '>' + (busy ? ctx.aiThinking('请稍候') : label) + '</button>'; }

  /* ========== 登录 ========== */
  TT.page({
    id: 'login', match: /^\/login$/,
    render: function (ctx) {
      var a = acc(), st = ctx.state;
      if (!a.server && a.ready !== false && TT.hub && TT.hub.mode === 'local') return noServer(ctx, '登录');
      if (a.user && a.user.role === 'student') return { title: '登录', back: '/me', tab: null, html: '<div class="card card--pad ac-card"><div class="note note--green">' + ctx.icon('checkCircle') + '<span>已登录为 <b>' + ctx.esc(a.user.name) + '</b>（' + ctx.esc(a.user.id) + '）</span></div><button class="btn btn--outline btn--md ac-wide" data-act="go" data-to="/me">回到我的</button></div>' };
      var html = '<div class="ac-hero">' + ctx.img('tt-wave', 0.9) + '<h2>欢迎来到豚豚互助</h2><p>你的豚豚会替你找同学帮忙、和其他豚豚商量；花积分、见面、说位置都先问你。</p></div>' +
        '<form class="card card--pad ac-card" id="acLogin" autocomplete="on">' +
        '<label class="field"><span>账号</span><input class="input" id="acId" name="username" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="20" placeholder="小写字母开头，例如 xiaohe" required></label>' +
        '<label class="field"><span>密码</span><input class="input" id="acPw" name="password" type="password" autocomplete="current-password" maxlength="72" required></label>' +
        errBox(st.err) + busyBtn(ctx, '登录', st.busy) +
        '<p class="ac-switch">还没有账号？<a href="#/register">注册新同学</a></p></form>';
      if (a.demo !== false) {
        html += '<section class="card card--pad ac-card"><h3 class="sec-title">' + ctx.icon('users') + '演示快速进入<small>虚构同学 · 免密码</small></h3>' +
          '<div class="list">' + W.ONLINE.concat(['achuan']).map(function (id) {
            var c = W.get(id);
            return '<button class="list__item" data-act="ac:demo" data-id="' + id + '">' + ctx.av(id, 30) + '<span>' + ctx.esc(c.name) + ' · ' + ctx.esc(c.building) + '</span><span class="val">进入' + ctx.icon('chevRight', 'chev') + '</span></button>';
          }).join('') + '</div><div class="note" style="margin-top:8px">' + ctx.icon('info') + '<span>演示模式才有这个入口；上线（TUNTUN_DEMO=0）后只能用账号密码登录。</span></div></section>';
      }
      html += '<div class="foot-note">' + ctx.esc(W.DISCLAIMER) + '</div>';
      return { title: '登录', back: a.needLogin ? null : '/me', tab: null, tag: true, html: html };
    },
    onSubmit: function (ctx, form) {
      if (form.id !== 'acLogin' || ctx.state.busy) return;
      var st = ctx.state;
      st.busy = true; st.err = ''; ctx.rerender();
      post('/api/auth/login', { id: document.getElementById('acId').value, password: document.getElementById('acPw').value }).then(function (r) {
        st.busy = false;
        if (r.ok && r.user && r.user.role === 'admin') { st.err = '管理员请从管理后台登录（admin.html）'; post('/api/auth/logout'); ctx.rerender(); return; }
        if (r.ok) { ctx.toast('登录成功', 'ok'); enterApp(); return; }
        st.err = r.error || '登录失败'; ctx.rerender();
        var pw = document.getElementById('acPw'); if (pw) { pw.value = ''; pw.focus(); }
      });
    },
    actions: {
      'ac:demo': function (ctx, el) {
        post('/api/auth/demo-login', { id: el.getAttribute('data-id') }).then(function (r) {
          if (r.ok) { try { ctx.save('me', r.user.id); } catch (e) {} enterApp(); } else ctx.toast(r.error || '进入失败', 'error');
        });
      }
    }
  });

  /* ========== 注册 ========== */
  TT.page({
    id: 'register', match: /^\/register$/,
    render: function (ctx) {
      var a = acc(), st = ctx.state;
      if (!a.server && TT.hub && TT.hub.mode === 'local') return noServer(ctx, '注册');
      var persona = st.persona || 'gentle';
      var html = '<div class="ac-hero ac-hero--sm">' + ctx.img('tt-hello', 0.7) + '<h2>领养你的豚豚</h2><p>只要一个昵称就能开始，不需要真实姓名、手机号或宿舍号。</p></div>' +
        '<form class="card card--pad ac-card" id="acReg" autocomplete="on">' +
        '<label class="field"><span>昵称<small class="ac-hint">2–12 个字，同学们看到的名字</small></span><input class="input" id="rgName" maxlength="12" placeholder="例如 小满" required></label>' +
        '<label class="field"><span>账号<small class="ac-hint">登录用，3–20 位小写字母 / 数字 / 下划线</small></span><input class="input" id="rgId" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="20" placeholder="例如 xiaoman" required></label>' +
        '<label class="field"><span>密码<small class="ac-hint">至少 8 位，含字母和数字</small></span><input class="input" id="rgPw" type="password" autocomplete="new-password" maxlength="72" required></label>' +
        '<label class="field"><span>常住楼栋<small class="ac-hint">虚构校园，用于估算距离</small></span><select class="select" id="rgBuilding">' + Object.keys(W.BUILDINGS).map(function (b) { return '<option' + (b === '东区 3 栋' ? ' selected' : '') + '>' + ctx.esc(b) + '</option>'; }).join('') + '</select></label>' +
        '<div class="field"><span>豚豚性格</span><div class="seg seg--pill ac-seg" role="radiogroup" aria-label="豚豚性格">' + PERSONAS.map(function (p) {
          return '<button type="button" role="radio" aria-checked="' + (p[0] === persona) + '" class="' + (p[0] === persona ? 'on' : '') + '" data-act="ac:persona" data-p="' + p[0] + '">' + p[1] + '</button>';
        }).join('') + '</div></div>' +
        '<label class="ac-agree"><input type="checkbox" id="rgAgree"><span>我知道这里只用<b>虚拟积分</b>、没有真实资金；我不会在昵称和留言里填写真实姓名、手机号、微信号、宿舍号。</span></label>' +
        errBox(st.err) + busyBtn(ctx, '注册并进入', st.busy) +
        '<p class="ac-switch">已有账号？<a href="#/login">去登录</a></p></form>' +
        '<div class="foot-note">新同学开户即得 100 积分（虚拟）· 单笔最多 50 积分</div>';
      return { title: '注册', back: '/login', tab: null, tag: true, html: html };
    },
    onSubmit: function (ctx, form) {
      if (form.id !== 'acReg' || ctx.state.busy) return;
      var st = ctx.state, v = function (id) { return document.getElementById(id).value; };
      st.busy = true; st.err = ''; ctx.rerender();
      post('/api/auth/register', { name: v('rgName'), id: v('rgId'), password: v('rgPw'), building: v('rgBuilding'), persona: st.persona || 'gentle', agree: document.getElementById('rgAgree').checked }).then(function (r) {
        st.busy = false;
        if (r.ok) { ctx.toast('注册成功，豚豚来啦', 'ok'); enterApp(); return; }
        st.err = r.error || '注册失败'; ctx.rerender();
      });
    },
    actions: { 'ac:persona': function (ctx, el) { ctx.state.persona = el.getAttribute('data-p'); ctx.rerender(); } }
  });

  /* ========== 账号与安全 ========== */
  TT.page({
    id: 'account', match: /^\/account$/,
    render: function (ctx) {
      var a = acc(), st = ctx.state;
      if (!a.server) return noServer(ctx, '账号与安全');
      if (!a.user) { location.hash = '/login'; return { title: '账号与安全', html: '' }; }
      var u = a.user;
      var kind = u.kind === 'seed' ? '虚构演示同学' : u.kind === 'registered' ? '注册同学' : '平台账号';
      var html = '<div class="card card--pad ac-card"><div class="row ac-me" style="grid-template-columns:52px 1fr">' + ctx.av(u.id, 48) + '<div><b>' + ctx.esc(u.name) + '</b><div class="muted aa-small">账号 ' + ctx.esc(u.id) + ' · ' + kind + '</div></div></div>' +
        '<div class="ac-meta"><span>注册于 ' + new Date(u.createdAt).toLocaleDateString('zh-CN') + '</span>' + (u.lastLoginAt ? '<span>最近登录 ' + new Date(u.lastLoginAt).toLocaleString('zh-CN', { hour12: false }) + '</span>' : '') + '</div></div>' +
        '<form class="card card--pad ac-card" id="acPwd"><h3 class="sec-title">' + ctx.icon('shield') + '修改密码</h3>' +
        '<label class="field"><span>原密码</span><input class="input" id="pwOld" type="password" autocomplete="current-password" maxlength="72" required></label>' +
        '<label class="field"><span>新密码<small class="ac-hint">至少 8 位，含字母和数字</small></span><input class="input" id="pwNew" type="password" autocomplete="new-password" maxlength="72" required></label>' +
        errBox(st.err) + (st.done ? '<div class="note note--green ac-err">' + ctx.icon('checkCircle') + '<span>密码已修改</span></div>' : '') +
        '<button type="submit" class="btn btn--outline btn--md ac-wide"' + (st.busy ? ' disabled' : '') + '>保存新密码</button></form>' +
        '<button class="btn btn--danger btn--lg ac-wide ac-logout" data-act="ac:logout">退出登录</button>' +
        '<div class="foot-note">退出后本机不再保留登录状态；积分、订单都保存在服务端数据库里。</div>';
      return { title: '账号与安全', back: '/me', tab: null, html: html };
    },
    onSubmit: function (ctx, form) {
      if (form.id !== 'acPwd' || ctx.state.busy) return;
      var st = ctx.state;
      st.busy = true; st.err = ''; st.done = false; ctx.rerender();
      post('/api/auth/password', { old: document.getElementById('pwOld').value, password: document.getElementById('pwNew').value }).then(function (r) {
        st.busy = false; if (r.ok) st.done = true; else st.err = r.error || '修改失败';
        ctx.rerender();
        if (r.ok) ['pwOld', 'pwNew'].forEach(function (id) { var el = document.getElementById(id); if (el) el.value = ''; });
      });
    },
    actions: {
      'ac:logout': function (ctx) {
        ctx.confirm({ title: '退出登录', body: '退出后需要重新登录才能处理你的订单。', ok: '退出', tone: 'danger' }).then(function (y) { if (y) TT.signOut(); });
      }
    }
  });
})();
