/* 高保真原型：按 Figma「豚豚 · 单页预览（24页）」逐屏还原（362×795 基准）
   红线改写：¥ → 积分；微信支付 → 虚拟积分账户（沙盒）；「概念示例」→「虚拟积分 · 沙盒」 */
const { icon } = require('../src/ui/icons.js');

const img = (n, w, h, style = '') => `<img src="../assets/img/${n}.png" width="${w}" height="${h}" alt="" style="width:${w}px;height:${h}px;${style}">`;
const IMG = {
  'tt-wave': [162, 113], 'tt-hello': [156, 108], 'tt-chat': [64, 56], 'tt-parcel': [182, 131], 'tt-star': [148, 126],
  'tt-cheer': [128, 100], 'tt-bubble': [239, 150], 'tt-avatar': [78, 86], 'tt-starhug': [140, 104], 'tt-peek': [99, 86],
  'ic-food': [66, 60], 'ic-books': [65, 60], 'ic-parcel': [64, 60], 'ic-shop': [65, 60], 'ic-people': [66, 58], 'ic-calendar': [65, 58],
  'ic-bag': [65, 58], 'ic-crown': [65, 58], 'ic-parcel-s': [44, 42], 'ic-laptop': [114, 66], 'ic-parcel-l': [88, 88], 'ic-books-l': [88, 74],
  'ic-bell': [69, 74], 'ic-cal-l': [67, 69], 'ic-box-p': [59, 46], 'ic-cube-p': [54, 48], 'ic-food-s': [74, 54],
  'av-lin': [87, 87], 'av-chen': [87, 90], 'av-lin-s': [64, 64], 'av-xiaolin': [64, 69], 'il-map': [300, 370], 'il-route': [362, 169]
};
const im = (n, style, scale) => { const [w, h] = IMG[n]; const s = scale || 1; return img(n, Math.round(w * s), Math.round(h * s), style); };

const tag = (t = '虚拟积分 · 沙盒') => `<div class="scr__tag">${icon('shield')}${t}</div>`;
const capsule = `<div class="capsule"><button aria-label="更多"><span class="dots"><b></b><b></b><b></b></span></button><i></i><button aria-label="首页"><span class="ring"><b></b></span></button></div>`;
const nav = (title, back) => `<header class="nav">${back ? `<button class="nav__back" aria-label="返回">${icon('chevLeft')}</button>` : '<span></span>'}<h1 class="nav__title">${title}</h1>${capsule}</header>`;
const TABS = [['home', '校园'], ['compass', '发现'], ['chat', '豚豚'], ['bell', '消息'], ['user', '我的']];
const tabbar = (on) => `<nav class="tabbar">${TABS.map(([i, t], k) => `<a class="tab${k === on ? ' tab--on' : ''}">${icon(i)}${t}</a>`).join('')}</nav>`;
const pts = (n, big) => `<span class="price" style="font-size:${big || 20}px">${n}<small>积分</small></span>`;

const S = [];

/* 01 校园首页 */
S.push({ id: '01', name: '01 · 校园首页', html: `
${tag()}${nav('校园')}
<div class="body" style="padding-top:11px">
  <div style="position:relative;height:115px">
    <div class="loc-pill" style="display:inline-flex;align-items:center;gap:5px;height:29px;padding:0 16px 0 9px;margin-left:3px;border-radius:15px;background:rgba(255,255,255,.62);border:1px solid #fff;font-size:14px;color:#24283A">${icon('pinFill', 'loc-ic')}示例大学 · 东校区${icon('chevDown', 'loc-chev')}</div>
    <h2 style="margin:14px 0 0 10px;font-size:26px;font-weight:800;line-height:31px;letter-spacing:.5px">校园里的事，<br>找豚豚</h2>
    <div style="position:absolute;right:-5px;top:3px">${im('tt-wave')}</div>
  </div>
  <div class="ask" style="margin-top:0">${icon('sparkle')}<span>想找人帮忙，还是想接单？</span><button class="send" aria-label="发送">${icon('send')}</button></div>
  <div class="grid4" style="margin-top:12px">
    ${[['ic-food', '带饭跑腿'], ['ic-books', '学习技能'], ['ic-parcel', '二手闲置'], ['ic-shop', '校园商家'], ['ic-people', '搭子社团'], ['ic-calendar', '周末活动'], ['ic-bag', '兼职项目'], ['ic-crown', '成长权益']].map(([i, t]) => `<button class="tile">${im(i)}${t}</button>`).join('')}
  </div>
  <div class="hint" style="margin:5px 0 10px">部分品类为扩展设想</div>
  <div class="card row" style="height:52px;padding:0 12px 0 8px;grid-template-columns:46px 1fr auto">${im('ic-parcel-s')}<b style="font-size:16px">晚饭代带 · 待接单</b><span class="muted" style="font-size:14px;display:flex;align-items:center;gap:2px">查看进度${icon('chevRight', 'chev')}</span></div>
  <div class="btn-row" style="grid-template-columns:174px 1fr;margin-top:13px">
    <button class="btn btn--primary btn--sq" style="height:53px;font-size:17px">${icon('plusCircle')}我需要帮忙</button>
    <button class="btn btn--outline btn--sq" style="height:53px;font-size:17px">${icon('briefcase')}我能帮忙</button>
  </div>
  <h3 class="sec-title" style="margin:10px 0 7px 4px;height:28px">${icon('thumb')}同学的好服务</h3>
  <div class="card row" style="height:70px;padding:0 12px 0 6px;grid-template-columns:120px 1fr auto">${im('ic-laptop')}<div><div class="row__title" style="font-size:17px">PPT 排版教学</div><div style="margin-top:4px">${pts('30', 20)}<span class="unit"> / 次</span></div></div>${icon('chevRight', 'chev')}</div>
</div>
${tabbar(0)}` });

/* 09 豚豚对话 */
S.push({ id: '09', name: '09 · AI需求对话', html: `
${nav('豚豚')}
<div class="body" style="padding-top:0">
  <div style="position:relative;height:104px">
    <div style="position:absolute;left:-3px;top:-6px">${im('tt-hello')}</div>
    <div class="bubble" style="position:absolute;left:150px;top:22px;font-size:17px;font-weight:700;padding:10px 16px;border-radius:18px;white-space:nowrap;max-width:none">有什么需要我帮忙？</div>
  </div>
  <div class="chat" style="margin-top:0;gap:6px">
    <div class="msg msg--me" style="align-items:center"><span class="msg__ava--me">${icon('userSolid')}</span><div class="bubble" style="width:224px;max-width:none;font-size:16.5px;padding:6px 18px;line-height:1.4">18点前，帮我取快递到<br>东区取餐点</div></div>
    <div class="msg msg--tt" style="align-items:center;margin-left:-6px"><span class="msg__ava" style="width:64px;height:56px">${im('tt-chat')}</span><div class="bubble" style="white-space:nowrap;max-width:none">可以，先确认取件信息和预算。</div></div>
  </div>
  <div class="card" style="margin-top:6px;padding:6px 12px 11px">
    <div style="display:flex;align-items:center;gap:10px;margin-left:16px">${im('ic-parcel-s', '', 1.05)}<b style="font-size:18px">快递代取</b></div>
    <div class="inset kv" style="margin-top:2px;padding:0 12px">
      <div class="kv__row">${icon('pin')}<span class="k">取件：</span><span class="v" style="padding-left:22px">北门驿站</span></div>
      <div class="kv__row">${icon('pin')}<span class="k">交接：</span><span class="v" style="padding-left:22px">东区公共取餐点</span></div>
      <div class="kv__row">${icon('clock')}<span class="k">时间：</span><span class="v" style="padding-left:22px">今天18:00 前</span></div>
      <div class="kv__row">${icon('coins')}<span class="k">帮忙费：</span><span class="v" style="padding-left:8px">${pts('3', 22)}</span></div>
    </div>
    <div class="note" style="margin-top:12px;height:34px">${icon('info')}取件码接单后单独发送</div>
    <button class="btn btn--primary btn--block" style="margin-top:13px;height:42px">确认并找同学</button>
  </div>
  <div class="btn-row" style="margin-top:7px;padding:0 6px;grid-template-columns:134px 1fr;gap:16px">
    <button class="btn btn--outline btn--md">${icon('clock')}修改时间</button>
    <button class="btn btn--ghost btn--md">${icon('swap')}改成交接自取</button>
  </div>
  <div class="composer" style="margin-top:15px">
    <button class="mic" aria-label="语音">${icon('mic')}</button>
    <div class="ask"><span style="color:#8A90A0">继续补充需求…</span><button class="send" aria-label="发送">${icon('send')}</button></div>
  </div>
</div>
${tabbar(2)}` });

/* 05 带饭需求确认 */
S.push({ id: '05', name: '05 · 带饭需求确认', html: `
${tag()}${nav('豚豚帮我办', true)}
<div class="body" style="padding-top:12px">
  <div class="msg msg--me" style="align-items:center;gap:12px"><div class="bubble" style="max-width:192px;font-size:15px">帮我带份晚饭到东区，跑腿费 3 积分</div><span class="msg__ava--me" style="width:42px;height:42px;background:var(--grad);color:#fff">${icon('userSolid')}</span></div>
  <div class="msg msg--tt" style="align-items:center;margin:2px 0 0 -10px"><span class="msg__ava" style="width:99px;height:86px">${im('tt-peek')}</span><div class="bubble" style="font-size:15px">先确认这些条件，再找同学。</div></div>
  <div class="card" style="margin-top:4px;padding:10px 14px 6px">
    <div style="display:flex;align-items:center;gap:10px">${im('ic-food-s', '', .8)}<b style="font-size:19px">晚饭代带</b></div>
    <div class="kv" style="margin-top:4px">
      ${[['smile', '餐品', '鸡腿饭'], ['home2', '取餐', '一食堂'], ['pin', '交接', '东区公共取餐点'], ['clock', '时间', '今天 18:30 前']].map(([i, k, v]) => `<div class="kv__row" style="min-height:37px">${icon(i)}<span class="k" style="color:var(--ink)">${k}</span><span class="v v--r">${v}${icon('chevRight')}</span></div>`).join('')}
    </div>
  </div>
  <div class="card" style="margin-top:8px;padding:12px 12px 10px">
    <div style="display:flex;justify-content:space-between;padding:0 10px;font-size:16px"><span>餐费（模拟）</span>${pts('15', 18)}</div>
    <div style="display:flex;justify-content:space-between;padding:0 10px;margin-top:10px;font-size:16px"><span>跑腿费</span>${pts('3', 18)}</div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;height:38px;padding:0 12px;border-radius:12px;background:rgba(206,222,255,.9);font-size:18px;font-weight:800"><span>合计冻结</span>${pts('18', 24)}</div>
    <div class="hint" style="margin-top:9px">${icon('info')}餐费按小票核对，变价需主人再次同意</div>
  </div>
  <label class="check" style="margin:12px 0 0 4px"><span class="check__box"></span>超出预算时不自动加价 · 先问我</label>
  <div class="note note--blue" style="margin-top:12px;height:40px">${icon('info')}目前尚未发布，等待你确认后再找同学</div>
  <div class="btn-row" style="margin-top:14px;grid-template-columns:188px 1fr">
    <button class="btn btn--primary btn--sq" style="height:48px">确认发布需求</button>
    <button class="btn btn--outline btn--sq" style="height:48px">修改条件</button>
  </div>
</div>` });

/* 10 候选对比 */
S.push({ id: '10', name: '10 · 候选对比', html: `
${nav('选择帮忙的同学', true)}
<div class="body" style="padding-top:10px">
  <div class="card" style="height:62px;display:flex;align-items:center;gap:10px;padding:0 14px">${im('ic-parcel-s', '', 1.1)}<b style="font-size:15.5px">快递代取 · 今天18:00前 · </b>${pts('3', 18)}</div>
  <div style="display:flex;align-items:center;gap:7px;margin:15px 0 15px 8px;font-size:14.5px;color:var(--ink-2);white-space:nowrap"><span style="color:#4D86F5">${icon('sparkle')}</span>按时间、路线与信用推荐 · 第 1 轮只问 3 位</div>
  <div class="card" style="position:relative;padding:14px 12px 12px">
    <div style="display:flex;gap:14px"><span class="ava" style="width:85px;height:85px">${im('av-lin')}</span>
      <div style="padding-top:4px"><b style="font-size:19px">林同学</b>
        <div style="display:flex;align-items:center;gap:6px;margin-top:6px;font-size:13.5px;color:var(--ink-2)"><span class="badge badge--green"><span class="dot"></span>现在可接</span>· 顺路经过北门</div>
        <div class="muted" style="font-size:13.5px;margin-top:6px">同校身份 · 示例</div></div></div>
    <div class="chips" style="margin-top:14px"><span class="chip chip--line" style="color:var(--blue-ink)">${icon('clock')}时间合适</span><span class="chip chip--line" style="color:var(--blue-ink)">${icon('pin')}路线顺路</span></div>
    <div style="position:absolute;right:8px;top:86px">${im('ic-parcel-l')}</div>
    <div style="margin-top:16px;font-size:15px">报价 ${pts('3', 21)}</div>
    <div class="btn-row" style="margin-top:12px"><button class="btn btn--outline btn--md" style="height:42px">${icon('talk')}先聊聊</button><button class="btn btn--primary btn--md" style="height:42px">选择 TA</button></div>
  </div>
  <div class="card" style="position:relative;margin-top:17px;padding:14px 12px 16px">
    <div style="display:flex;gap:14px"><span class="ava" style="width:85px;height:85px">${im('av-chen')}</span>
      <div style="padding-top:4px"><b style="font-size:19px">陈同学</b>
        <div style="display:flex;align-items:center;gap:6px;margin-top:6px;font-size:14px;color:var(--ink-2)"><span style="width:7px;height:7px;border-radius:50%;background:#8E97AA"></span>17:40后可接</div>
        <div class="muted" style="font-size:13.5px;margin-top:6px">同校身份 · 示例</div></div></div>
    <div style="position:absolute;right:8px;top:52px">${im('ic-books-l')}</div>
    <div style="margin-top:18px;font-size:15px">报价 ${pts('3', 21)}</div>
    <button class="btn btn--outline btn--md btn--block" style="margin-top:14px;height:42px">${icon('doc')}查看详情</button>
  </div>
  <div class="hint" style="margin-top:22px;gap:12px"><i style="width:40px;height:1px;background:#C3CBDB"></i>最终时间和费用由双方主人确认<i style="width:40px;height:1px;background:#C3CBDB"></i></div>
</div>` });

/* 13 费用确认（积分冻结） */
S.push({ id: '13', name: '13 · 费用确认', html: `
${nav('确认订单', true)}
<div class="body" style="padding-top:20px">
  <div class="hero" style="height:112px;min-height:0;padding:30px 0 0 22px"><h2 class="hero__title" style="font-size:27px;font-weight:900">快递代取</h2><div class="hero__art" style="right:-6px;bottom:-12px">${im('tt-parcel')}</div></div>
  <div class="card" style="margin-top:8px;padding:9px 18px">
    <div class="kv kv--plain">${[['user', '帮忙同学：', '林同学'], ['pin', '取件：', '北门驿站'], ['pin', '交接：', '东区公共取餐点'], ['clock', '完成时间：', '今天 18:00 前']].map(([i, k, v]) => `<div class="kv__row" style="grid-template-columns:24px auto 1fr;gap:12px;font-size:15.5px">${icon(i)}<span class="k">${k}</span><span class="v">${v}</span></div>`).join('')}</div>
  </div>
  <div class="card" style="margin-top:12px;padding:10px 18px 8px">
    <div style="display:flex;justify-content:space-between;font-size:16px"><span>帮忙费</span><span>3.00 积分</span></div>
    <div style="display:flex;justify-content:space-between;font-size:16px;margin-top:9px"><span>其他费用</span><span>0.00 积分</span></div>
    <div style="height:1px;background:rgba(150,165,195,.35);margin:10px 0 8px"></div>
    <div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:19px">合计</b>${pts('3.00', 28)}</div>
    <div class="hint" style="margin-top:5px;height:24px;border-radius:12px;background:rgba(228,233,244,.75)">${icon('info')}下单即冻结，确认收到后才放款</div>
  </div>
  <div class="card row" style="margin-top:10px;height:58px;padding:0 16px;grid-template-columns:38px 1fr auto"><span style="width:36px;height:30px;border-radius:9px;background:var(--grad);display:grid;place-items:center;color:#fff">${icon('coins')}</span><div><b style="font-size:16px">虚拟积分账户</b><div class="muted" style="font-size:12px">沙盒 · 无真实资金 · 余额 97.00</div></div><span style="width:24px;height:24px;border-radius:50%;border:2px solid var(--blue);display:grid;place-items:center"><b style="width:12px;height:12px;border-radius:50%;background:var(--blue)"></b></span></div>
  <div class="card" style="margin-top:10px;padding:10px 16px;display:grid;grid-template-columns:52px 1fr;align-items:center"><span style="color:#8EA9EE">${icon('cube')}</span><ul style="margin:0;padding-left:16px;font-size:15px;line-height:1.7"><li>未接单前可申请取消，原路退回</li><li>取件码仅向接单同学提供</li></ul></div>
  <label class="check" style="margin:12px 0 0 6px"><span class="check__box check__box--on">${icon('check')}</span>查看并确认<span style="color:var(--blue);text-decoration:underline">服务与取消规则</span></label>
</div>
<div class="paybar"><span class="lbl">待冻结 ${pts('3.00', 22)}</span><button class="btn btn--primary btn--sq" style="height:50px;font-size:16.5px;justify-self:end">确认并冻结 3.00 积分</button></div>` });

/* 14 履约进度 */
S.push({ id: '14', name: '14 · 履约进度', html: `
${nav('订单进度', true)}
<div style="padding:17px 12px 0 24px"><span class="badge badge--blue" style="height:28px;padding:0 12px;font-size:14px">${icon('truck')}配送中</span></div>
<h2 style="margin:10px 0 0;text-align:center;font-size:26px;font-weight:900">林同学已取件</h2>
<div style="text-align:center;font-size:15px;color:var(--ink-2);margin-top:4px">预计 17:30 到公共取餐点</div>
<div style="margin-top:4px">${im('il-route')}</div>
<div class="body" style="padding-top:0;margin-top:-4px">
  <div class="card" style="padding:16px 22px 8px">
    <div class="tl">
      <div class="tl__item"><span class="tl__dot">${icon('check')}</span><div class="tl__text"><time>17:10</time>已接单</div></div>
      <div class="tl__item"><span class="tl__dot">${icon('check')}</span><div class="tl__text"><time>17:18</time>已取件</div></div>
      <div class="tl__item tl__item--now"><span class="tl__dot"></span><div class="tl__text">交接中</div></div>
      <div class="tl__item tl__item--todo"><span class="tl__dot"></span><div class="tl__text">待你确认收件</div></div>
    </div>
  </div>
  <div class="card row" style="margin-top:10px;height:66px;padding:0 12px 0 14px;grid-template-columns:52px 1fr auto"><span class="ava ava--sm" style="width:58px;height:58px">${im('av-lin-s', 'width:100%;height:100%', 1)}</span><b style="font-size:16.5px">林同学</b><button class="btn btn--outline btn--sm">${icon('talk')}联系同学</button></div>
  <div class="card" style="margin-top:9px;height:42px;display:flex;align-items:center;gap:12px;padding:0 18px;font-size:15px">${icon('wallet')}冻结中 ${pts('3.00', 21)}</div>
  <button class="btn btn--primary btn--block btn--lg" style="margin-top:12px;border-radius:14px">我已收到快递</button>
  <button class="btn btn--outline btn--block btn--lg" style="margin-top:10px;border-radius:14px">反馈问题</button>
</div>` });

/* 15 完成评价 */
S.push({ id: '15', name: '15 · 完成评价', html: `
${nav('服务评价', true)}
<div class="body" style="padding-top:20px">
  <div class="hero" style="height:122px;padding:26px 0 0 20px"><h2 class="hero__title" style="font-size:22px;font-weight:900">快递已收到，<br>谢谢帮忙！</h2><div class="hero__art" style="right:-4px;bottom:-6px">${im('tt-star')}</div></div>
  <div class="card" style="margin-top:10px;padding:10px 20px">
    <div style="display:flex;align-items:center;gap:10px">${im('ic-box-p', '', .86)}<b style="font-size:16.5px">快递代取 · 已完成</b></div>
    <div style="display:flex;align-items:center;gap:12px;margin-top:6px;font-size:15px">${icon('user')}林同学</div>
    <div style="display:flex;align-items:center;gap:12px;margin-top:8px;font-size:15px">${icon('wallet')}已放款 ${pts('3.00', 20)}</div>
  </div>
  <div class="card" style="margin-top:12px;padding:14px 16px 12px">
    <b style="font-size:18px">这次帮忙怎么样？</b>
    <div class="stars" style="margin-top:12px">${[1, 2, 3, 4, 5].map(() => `<span class="star star--on">${icon('star')}</span>`).join('')}</div>
    <div class="chips" style="margin-top:12px;justify-content:space-between"><span class="chip">准时送达</span><span class="chip">沟通顺畅</span><span class="chip">物品完好</span></div>
    <div class="textarea" style="margin-top:14px;height:86px">${icon('edit')} 写下真实感受<span style="position:absolute;right:12px;bottom:8px;font-size:13px">0/100</span></div>
    <label class="check" style="margin-top:10px"><span class="check__box"></span>匿名展示评价</label>
  </div>
  <button class="btn btn--primary btn--block btn--lg" style="margin-top:12px;border-radius:14px">提交评价</button>
  <button class="btn btn--outline btn--block btn--lg" style="margin-top:10px;border-radius:14px">再请 TA 帮忙</button>
  <div class="hint" style="margin-top:12px">${icon('info')}双方都评价后才公开，规则对所有人可见</div>
</div>` });

/* 16 取消退款 */
S.push({ id: '16', name: '16 · 取消退款', html: `
${nav('取消与退款', true)}
<div style="text-align:center;margin-top:-6px"><span class="badge badge--soft" style="height:28px;padding:0 18px;font-size:14px">另一订单 · 超时退回分支</span></div>
<div class="body" style="padding-top:10px">
  <div class="hero" style="height:92px;padding:0 0 0 14px;display:flex;align-items:center;gap:10px">${im('ic-cube-p')}<b style="font-size:17px;position:relative;z-index:1">快递代取 · 已取消</b><div class="hero__art" style="right:-2px;bottom:-6px">${im('tt-cheer')}</div></div>
  <div class="card" style="margin-top:9px;padding:14px 0 12px;text-align:center">
    <div style="display:flex;align-items:center;justify-content:center;gap:14px"><span style="color:var(--blue)">${icon('refund', 'big-refund')}</span><span class="price" style="font-size:38px;color:var(--ink);font-weight:900">3.00<small style="font-size:16px">积分</small></span></div>
    <div style="font-size:15px;color:var(--ink-2);margin-top:2px">原路退回小禾 · 已到账</div>
  </div>
  <div class="card" style="margin-top:10px;padding:16px 22px 12px">
    <div class="tl">
      <div class="tl__item"><span class="tl__dot">${icon('check')}</span><div class="tl__text">接单时限<span class="muted">15 秒已到</span></div></div>
      <div class="tl__item"><span class="tl__dot">${icon('check')}</span><div class="tl__text">无人接单<span class="muted">系统判定</span></div></div>
      <div class="tl__item tl__item--now"><span class="tl__dot"></span><div class="tl__text">原路退回 <span>已到账</span></div></div>
    </div>
    <div class="note" style="margin-top:6px;justify-content:center;height:34px;border-radius:17px">${icon('info')}虚拟积分即时退回，无真实资金</div>
  </div>
  <div class="card row" style="margin-top:10px;height:44px;padding:0 14px;grid-template-columns:24px 1fr auto">${icon('clipboard')}<span style="font-size:15.5px">取消原因：接单超时，自动取消</span>${icon('chevDown', 'chev')}</div>
  <div class="card row" style="margin-top:10px;height:44px;padding:0 14px;grid-template-columns:24px 1fr auto">${icon('card')}<span style="font-size:15.5px">退回去向：小禾的虚拟积分账户</span><span></span></div>
  <button class="btn btn--primary btn--block btn--lg" style="margin-top:16px;border-radius:14px">查看积分流水</button>
  <button class="btn btn--outline btn--block btn--lg" style="margin-top:10px;border-radius:14px">联系人工复核</button>
</div>` });

/* 12 消息中心 */
S.push({ id: '12', name: '12 · 消息中心', html: `
${nav('消息')}
<div class="body" style="padding-top:0">
  <div class="ask" style="height:40px;grid-template-columns:22px 1fr;border-radius:20px;padding-left:14px">${icon('search')}<span style="color:#7C8394;font-size:15px">搜索同学与订单</span></div>
  <div class="seg" style="margin-top:14px"><button class="on">全部</button><button>订单</button><button>日记</button></div>
  <div class="card" style="margin-top:14px;padding:10px 12px 10px 10px">
    <div style="display:grid;grid-template-columns:64px 1fr auto;gap:10px;align-items:start">${im('av-lin-s')}
      <div><b style="font-size:17px">林同学的豚豚</b><div style="font-size:14.5px;color:var(--ink-2);margin-top:5px">可以，17:30左右到取餐点</div></div>
      <div style="display:grid;justify-items:end;gap:6px;font-size:13px;color:var(--ink-3)">17:12<b style="width:20px;height:20px;border-radius:50%;background:var(--blue);color:#fff;display:grid;place-items:center;font-size:12px">1</b></div></div>
    <div class="inset row" style="margin:8px 0 0 70px;height:36px;padding:0 10px;grid-template-columns:28px 1fr auto">${im('ic-parcel-s', '', .62)}<b style="font-size:14px">快递代取 · 进行中</b>${icon('chevRight', 'chev')}</div>
  </div>
  <div class="card row" style="margin-top:10px;height:78px;padding:0 12px 0 8px;grid-template-columns:70px 1fr auto">${im('ic-bell', '', .9)}<div><b style="font-size:17px">订单通知</b><div style="font-size:14.5px;color:var(--ink-2);margin-top:5px">快递代取已接单，3.00 积分冻结中</div></div><div style="display:grid;justify-items:end;gap:8px;font-size:13px;color:var(--ink-3)">17:10${icon('chevRight', 'chev')}</div></div>
  <div class="card row" style="margin-top:10px;height:78px;padding:0 12px 0 8px;grid-template-columns:70px 1fr auto">${im('ic-cal-l', '', .9)}<div><b style="font-size:17px">豚豚日记</b><div style="font-size:14.5px;color:var(--ink-2);margin-top:5px">今天替你谈成了一单快递代取</div></div><div style="display:grid;justify-items:end;gap:8px;font-size:13px;color:var(--ink-3)">昨天${icon('chevRight', 'chev')}</div></div>
  <div style="display:grid;justify-items:center;margin-top:16px">${im('tt-bubble')}<b style="font-size:18px;margin-top:8px">每一件事，都有进展可查</b></div>
</div>
${tabbar(3)}` });

/* 03 接单工作台 */
S.push({ id: '03', name: '03 · 接单工作台', html: `
${tag()}${nav('接单工作台')}
<div style="text-align:center;font-size:14.5px;color:var(--ink-2);margin-top:-6px">把你的空闲时间变成帮忙</div>
<div class="body" style="padding-top:10px">
  <div class="card" style="padding:12px 12px 12px">
    <div class="row" style="grid-template-columns:72px 1fr auto"><span class="ava" style="width:66px;height:66px">${im('av-xiaolin')}</span><div><b style="font-size:18px">林同学</b><div style="margin-top:6px"><span class="badge badge--green"><span class="dot"></span>可接单</span></div></div>${icon('chevRight', 'chev')}</div>
    <div class="btn-row" style="margin-top:10px">
      <div class="inset" style="height:64px;display:grid;grid-template-columns:40px 1fr;align-items:center;padding:0 10px"><span style="color:#6D97F2">${icon('clipboard')}</span><div><div style="font-size:14px">进行中</div><b style="font-size:20px">1</b></div></div>
      <div class="inset" style="height:64px;display:grid;grid-template-columns:40px 1fr;align-items:center;padding:0 10px"><span style="color:#6D97F2">${icon('checkCircle')}</span><div><div style="font-size:14px">待我确认</div><b style="font-size:20px">1</b></div></div>
    </div>
    <button class="btn btn--primary btn--block btn--lg" style="margin-top:12px;border-radius:14px">${icon('plusCircle')}设置接单规则</button>
  </div>
  <div class="seg seg--pill" style="margin-top:12px"><button class="on">适合我</button><button>已筛掉</button></div>
  <div class="card row" style="margin-top:10px;padding:12px;grid-template-columns:74px 1fr auto;align-items:center"><span class="inset" style="width:70px;height:70px;display:grid;place-items:center">${im('ic-parcel-s', '', 1.2)}</span><div><b style="font-size:16.5px">取快递到东区</b><div style="display:flex;align-items:center;gap:4px;font-size:13.5px;color:var(--ink-2);margin-top:5px">${icon('clock', 'mini')}今天 17:30 前</div><div style="margin-top:4px;font-size:14px">帮忙费 ${pts('3', 19)}</div></div><button class="btn btn--outline btn--sm">问我接吗</button></div>
  <div class="card row" style="margin-top:10px;padding:12px;grid-template-columns:74px 1fr auto;align-items:center"><span class="inset" style="width:70px;height:70px;display:grid;place-items:center">${im('ic-food-s', '', .85)}</span><div><b style="font-size:16.5px">帮带一份晚饭</b><div style="font-size:13.5px;color:var(--ink-2);margin-top:5px">豚豚已按你的规则筛过</div><div style="margin-top:4px;font-size:14px">跑腿费 ${pts('4', 19)}</div></div><button class="btn btn--outline btn--sm">问我接吗</button></div>
</div>
${tabbar(4)}` });

/* 04 我的 */
S.push({ id: '04', name: '04 · 我的', html: `
${tag()}${nav('我的')}
<div class="body" style="padding-top:8px">
  <div class="card" style="position:relative;height:152px;padding:12px 14px">
    <div class="row" style="grid-template-columns:84px 1fr auto"><span class="ava" style="width:78px;height:78px;background:#E6EEFF">${im('tt-avatar', 'margin:-4px 0 0 0')}</span><div><b style="font-size:18px">小禾同学</b><div class="muted" style="font-size:13.5px;margin-top:4px">学生身份 · 虚构示例</div></div>${icon('chevRight', 'chev')}</div>
    <div style="margin-top:10px;font-size:19px;font-weight:900">信用分 86 · 靠谱</div>
    <div style="margin-top:8px;width:190px;height:10px;border-radius:5px;background:rgba(255,255,255,.9)"><div style="width:86%;height:100%;border-radius:5px;background:var(--grad-h)"></div></div>
    <div style="position:absolute;right:2px;bottom:0">${im('tt-starhug')}</div>
  </div>
  <div class="card" style="margin-top:10px;padding:12px 12px">
    <h3 class="sec-title" style="font-size:16.5px">${icon('doc')}我的订单</h3>
    <div class="grid4" style="margin-top:10px;gap:8px">${[['clipboard', '待接单'], ['truck', '进行中'], ['star', '待评价'], ['refund', '退款/争议']].map(([i, t]) => `<div class="inset" style="height:62px;display:grid;justify-items:center;align-content:center;gap:4px;font-size:13.5px"><span style="color:var(--blue)">${icon(i)}</span>${t}</div>`).join('')}</div>
  </div>
  <div class="card" style="margin-top:10px;padding:4px 14px">
    <div class="list">${[['shield', '授权与隐私', '3 项需先问我'], ['smile', '豚豚性格', '温柔细心'], ['book', '豚豚日记', '3 篇'], ['award', '信用分与规则', '公开'], ['ledger', '虚拟积分账本', '97.00']].map(([i, t, v]) => `<button class="list__item">${icon(i)}<span>${t}</span><span class="val">${v}${icon('chevRight', 'chev')}</span></button>`).join('')}</div>
  </div>
  <div class="card" style="margin-top:10px;padding:4px 14px">
    <div class="list">${[['code', 'A2A 消息协议'], ['help', '帮助与红线说明']].map(([i, t]) => `<button class="list__item">${icon(i)}<span>${t}</span><span class="val">${icon('chevRight', 'chev')}</span></button>`).join('')}</div>
  </div>
</div>
${tabbar(4)}` });

/* 11 校园地图 */
S.push({ id: '11', name: '11 · 校园地图', html: `
${nav('校园地图')}
<div class="body" style="padding-top:0">
  <div class="seg" style="grid-auto-columns:auto;justify-content:start;gap:10px"><button class="on" style="padding:0 16px;display:flex;align-items:center;gap:5px">${icon('compass', 'mini')}服务</button><button style="padding:0 16px">取餐点</button><button style="padding:0 16px">驿站</button></div>
  <div style="position:relative;margin:10px -9px 0 -11px;height:407px;overflow:hidden">
    <div class="seg seg--pill" style="position:absolute;right:12px;top:4px;width:150px;z-index:1"><button class="on" style="height:30px;font-size:14px">${icon('pinFill', 'mini')}地图</button><button style="height:30px;font-size:14px">${icon('list', 'mini')}列表</button></div>
    ${im('il-map', 'position:absolute;left:0;top:38px')}
    <div style="position:absolute;right:10px;top:262px;display:grid;gap:8px">${['plus', 'minus', 'compass'].map(i => `<button class="mic" style="width:34px;height:34px">${icon(i)}</button>`).join('')}</div>
  </div>
  <div class="card" style="margin-top:-6px;padding:12px">
    <div class="row" style="grid-template-columns:52px 1fr">${im('ic-parcel-s', '', 1.1)}<div><b style="font-size:16.5px">北门驿站 → 东区公共取餐点</b><div style="font-size:14px;color:var(--ink-2);margin-top:4px">快递代取 · 帮忙费 ${pts('3', 17)}</div></div></div>
    <div class="note" style="margin-top:8px">${icon('info')}只展示服务地点，不展示同学实时位置</div>
    <button class="btn btn--primary btn--block btn--lg" style="margin-top:10px">查看附近服务</button>
  </div>
</div>
${tabbar(1)}` });

module.exports = { screens: S, IMG };
