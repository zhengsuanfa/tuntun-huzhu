/* 豚豚 · 启动：身份、胶囊菜单、A2A 客户端 */
(function () {
  'use strict';
  var TT = window.TT, ctx = TT.ctx, W = window.TTWorld;

  // ?as=lin 指定本标签页的主人身份（三豚豚同时在线演示台用）；?as=reviewer = 担保台人工复核员（须平台管理员登录，只开担保台）
  var q = new URLSearchParams(location.search);
  if (q.get('as') === 'reviewer') { TT.reviewer = true; document.documentElement.setAttribute('data-as', 'reviewer'); }
  else if (q.get('as') && W.get(q.get('as'))) { TT.me = function () { return q.get('as'); }; document.documentElement.setAttribute('data-as', q.get('as')); }
  // 担保台上的账号：复核员或本页主人
  TT.deskMe = function () { return TT.reviewer ? 'reviewer' : TT.me(); };

  /* ---------- 切换账号（所有演示同学都能选；三机演示台里只换这一部手机）----------
   * TT.pickAccount(ctx, { reviewer }) → Promise<id | null>：底部弹层选人（在线的排前面）
   * TT.switchAccount(id, hash)：带 ?as= 的页面（演示台手机 / 单开标签页）改地址重开；普通页面记住新主人后刷新 */
  TT.pickAccount = function (ctx, o) {
    o = o || {};
    var cur = TT.deskMe(), on = (TT.hub && TT.hub.online) || [];
    var list = W.CLASSMATES.filter(function (c) { return !c.registered; }).slice().sort(function (a, b) {
      var x = (W.ONLINE.indexOf(a.id) >= 0 ? 0 : 1) - (W.ONLINE.indexOf(b.id) >= 0 ? 0 : 1);
      return x || (on.indexOf(b.id) >= 0) - (on.indexOf(a.id) >= 0);
    });
    function row(id, name, sub, ava) {
      return '<button class="list__item' + (id === cur ? ' list__item--on' : '') + '" data-ret="' + id + '"' + (id === cur ? ' aria-current="true"' : '') + '>' + ava + '<span>' + ctx.esc(name) + '<small class="muted" style="display:block;font-size:11px">' + ctx.esc(sub) + '</small></span>' +
        '<span class="val">' + (id === cur ? '当前' : on.indexOf(id) >= 0 ? '在线' : '') + ctx.icon('chevRight', 'chev') + '</span></button>';
    }
    var html = '<div class="note" style="margin-bottom:10px">' + ctx.icon('info') + (document.documentElement.getAttribute('data-as') ? '只换这一部手机的账号，其他手机不受影响。' : '换成另一位演示同学，余额、订单、消息都是 TA 在平台上的真实数据。') + '</div>' +
      '<div class="list">' + list.map(function (c) { return row(c.id, c.name, c.building + (c.major ? ' · ' + c.major : ''), ctx.av(c.id, 30)); }).join('') +
      (o.reviewer ? row('reviewer', '人工复核员', '平台管理员登录 · 只开担保台裁决争议', '<span class="ava" style="width:30px;height:30px;display:inline-grid;place-items:center;background:var(--soft,#eef)">' + ctx.icon('shield') + '</span>') : '') + '</div>';
    return ctx.sheet({ title: '切换账号', html: html }).then(function (id) { return id && id !== cur ? id : null; });
  };
  TT.switchAccount = function (id, hash) {
    if (!id) return;
    var fixed = document.documentElement.getAttribute('data-as');
    hash = hash || location.hash;
    if (id === 'reviewer' && !/^#\/escrow/.test(hash)) hash = '#/escrow';
    if (fixed || id === 'reviewer') {
      var p = new URLSearchParams(location.search);
      p.set('as', id);
      var url = location.pathname + '?' + p.toString() + hash;
      try { if (window.parent !== window && window.parent.TTPhoneSwitched) window.parent.TTPhoneSwitched(window, id, hash); } catch (e) { /* 不在演示台里 */ }
      location.replace(url);
      return;
    }
    ctx.save('me', id);
    var a = TT.account;
    // 已用演示同学登录：切换时换成新身份的会话，保证「我是谁」只有一个答案
    if (a && a.user && a.user.kind === 'seed') {
      fetch('/api/auth/demo-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id }), credentials: 'same-origin' }).catch(function () {}).then(function () { location.reload(); });
    } else location.reload();
  };

  TT.globalActions = TT.globalActions || {};
  TT.globalActions['go'] = function (c, el) { c.go(el.getAttribute('data-to')); };

  TT.openMenu = function () {
    var rows = [
      ['shield', '授权与隐私（#12）', '/privacy'],
      ['ledger', '担保结算台（#13）', '/escrow'],
      ['award', '信用分与互评（#14）', '/credit'],
      ['compass', '需求匹配实验室（#15）', '/matchlab'],
      ['smile', '豚豚性格与日记（#16）', '/persona'],
      ['code', 'A2A 消息协议（#11）', '/protocol']
    ];
    ctx.sheet({
      title: '更多',
      html: '<div class="note note--blue" style="margin-bottom:10px">' + ctx.icon('shield') + '虚拟积分沙盒 · 无真实资金 · 全部虚构数据</div>' +
        '<div class="card" style="padding:2px 12px"><div class="list">' + rows.map(function (r) {
          return '<button class="list__item" data-ret="' + r[2] + '">' + ctx.icon(r[0]) + '<span>' + r[1] + '</span><span class="val">' + ctx.icon('chevRight', 'chev') + '</span></button>';
        }).join('') + '</div></div>' +
        (TT.account && TT.account.server && TT.account.demo === false ? '' : // 上线模式：数据在服务端，只有管理员能在后台重置
          '<div class="card" style="padding:2px 12px;margin-top:10px"><div class="list"><button class="list__item" data-ret="reset" style="color:var(--red)">' + ctx.icon('refund') + '<span>重置演示数据</span><span class="val">' + ctx.icon('chevRight', 'chev') + '</span></button></div></div>') +
        '<div class="foot-note">仅供演示 · 所有身份均为虚构</div>'
    }).then(function (v) {
      if (!v) return;
      if (v === 'reset') {
        return ctx.confirm({ title: '重置演示数据', body: (TT.account && TT.account.server) ? '全校共用的演示账本会回到开户值（每位同学 100.00 积分），互助单、担保台一起开新一轮；本机的设置和日记也会清空。所有在线的手机都会看到。' : '只清理本作品在这个浏览器里的演示数据（订单、积分、设置、日记），恢复到初始状态。', ok: '确认重置', tone: 'danger' }).then(function (ok) {
          if (!ok) return;
          if (TT.hub && TT.hub.reset) TT.hub.reset();
          ctx.clearAll();
          if (window.TTEscrowReset) window.TTEscrowReset();
          ctx.toast('已重置演示数据', 'ok'); ctx.go('/campus'); TT.render();
        });
      }
      ctx.go(v);
    });
  };

  function boot() {
    if (TT.initHub) TT.initHub();
    TT.start();
    setInterval(function () { if (TT.tick) TT.tick(); }, 500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
