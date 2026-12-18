/* 豚豚 · 启动：身份、胶囊菜单、A2A 客户端 */
(function () {
  'use strict';
  var TT = window.TT, ctx = TT.ctx, W = window.TTWorld;

  // ?as=lin 指定本标签页的主人身份（三豚豚同时在线演示台用）
  var q = new URLSearchParams(location.search);
  if (q.get('as') && W.get(q.get('as'))) { TT.me = function () { return q.get('as'); }; document.documentElement.setAttribute('data-as', q.get('as')); }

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
        return ctx.confirm({ title: '重置演示数据', body: '只清理本作品在这个浏览器里的演示数据（订单、积分、设置、日记），恢复到初始状态。', ok: '确认重置', tone: 'danger' }).then(function (ok) {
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
