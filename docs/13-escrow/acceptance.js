// #13 担保结算 · 验收数值核对脚本（纯 Node，无依赖）
// 用法：node docs/13-escrow/acceptance.js
// 直接调用 src/core/escrow.js 的真实业务函数，按现场演示顺序逐步执行，打印「期望 / 实际」。
// 时间用虚拟时钟推进（到期退回在这里是瞬间判定）；真实服务端 + 真实账本 + 真实等待 15 秒的版本见 docs/13-escrow/e2e.mjs。
// 账户和真实平台一致：每位同学开户 100.00 积分；委托人 = 下单的同学（小禾），跑腿人 = 接单的同学（阿川）。
'use strict';
const path = require('path');
const E = require(path.join(__dirname, '../../src/core/escrow.js'));

const T0 = Date.UTC(2026, 11, 18, 4, 0, 0); // 北京时间 2026-12-18 12:00:00
let rid = 0, pass = 0, fail = 0;
const rows = [];

function run(s, cmd, now) { return E.apply(s, Object.assign({ requestId: 'acc-' + ++rid }, cmd), now); }
function ok(s, cmd, now) { const r = run(s, cmd, now); if (!r.ok) throw new Error(cmd.type + ' 失败：' + r.error.message); return r.snapshot; }
function bal(s) { const rep = E.reconcile(s); return [E.fmt(s.accounts.xiaohe), E.fmt(s.accounts.achuan), E.fmt(rep.totals.frozen)].join(' / ') + (rep.ok ? '' : '（对账异常）'); }
function quota(s, now, who = 'xiaohe') { const u = E.dailyUsage(s, now, who); return '占用 ' + E.fmt(u.used) + ' / 剩余 ' + E.fmt(u.remaining); }
function row(step, expect, actual) { const good = expect === actual; good ? pass++ : fail++; rows.push([good ? '✔' : '✘', step, expect, actual]); }
const last = (s) => s.orderIds[s.orderIds.length - 1];
const fresh = () => E.createSnapshot(T0, { accounts: { xiaohe: 10000, achuan: 10000 } }); // 开户 100.00（与真实账本一致）
const create = (title, amount, timeoutSec) => ({ type: 'create', actor: 'xiaohe', title, amount, timeoutSec: timeoutSec || 15 });

// ---- 主线 A / B / C ----
let s = fresh();
row('初始（小禾 / 阿川 / 冻结）', '100.00 / 100.00 / 0.00', bal(s));

s = ok(s, create('帮我带份午饭', '12.00'), T0);
const A = last(s);
row('A1 下单冻结 12.00', '88.00 / 100.00 / 12.00', bal(s));
s = ok(s, { type: 'accept', actor: 'achuan', orderId: A }, T0 + 6000);
s = ok(s, { type: 'deliver', actor: 'achuan', orderId: A }, T0 + 9000);
s = ok(s, { type: 'confirm', actor: 'xiaohe', orderId: A }, T0 + 12000);
row('A2 确认收到 → 放款', '88.00 / 112.00 / 0.00', bal(s));

s = ok(s, create('帮我取个快递', '8.00'), T0 + 20000);
const B = last(s);
row('B1 下单冻结 8.00', '80.00 / 112.00 / 8.00', bal(s));
row('B 截止前 1 毫秒不退', 'false', String(run(s, { type: 'tick' }, T0 + 34999).changed));
s = run(s, { type: 'tick' }, T0 + 35000).snapshot;
row('B 15 秒无人接单 → 自动退回', '88.00 / 112.00 / 0.00', bal(s));
row('B 退回执行人', 'system', s.orders[B].resolution.by);

s = ok(s, create('帮我带份晚饭', '15.00', 30), T0 + 40000);
const C = last(s);
s = ok(s, { type: 'accept', actor: 'achuan', orderId: C }, T0 + 42000);
s = ok(s, { type: 'dispute', actor: 'achuan', orderId: C, reason: '约定时间已过，尚未收到晚饭。' }, T0 + 44000);
row('C1 接单后争议，继续冻结', '73.00 / 112.00 / 15.00', bal(s));
row('C1 今日额度', '占用 27.00 / 剩余 53.00', quota(s, T0 + 44000));
row('C1 争议中到原时限也不退', 'false', String(run(s, { type: 'tick' }, T0 + 600000).changed));
const copy = E.clone(s);

s = ok(s, { type: 'resolve', actor: 'reviewer', orderId: C, decision: 'refund', reason: '双方确认本次任务未完成。' }, T0 + 50000);
row('C2 人工裁决退款', '88.00 / 112.00 / 0.00', bal(s));
row('C2 今日额度', '占用 12.00 / 剩余 68.00', quota(s, T0 + 50000));
const rep = E.reconcile(s);
row('总账本：对平 / 开户总额 / 差额 / 流水数', 'true / 200.00 / 0 / 6', [rep.ok, E.fmt(rep.totals.expect), rep.totals.diff, rep.txCount].join(' / '));

const c2 = ok(copy, { type: 'resolve', actor: 'reviewer', orderId: C, decision: 'release', reason: '跑腿人提供了送达记录。' }, T0 + 50000);
row("C2' 副本：裁决放款", '73.00 / 127.00 / 0.00', bal(c2));
row("C2' 今日额度", '占用 27.00 / 剩余 53.00', quota(c2, T0 + 50000));

// ---- 单笔上限 ----
let L = fresh();
const r5001 = run(L, create('超一分', '50.01'), T0);
row('单笔 50.01', '拒绝：超过单笔上限 50.00 积分', r5001.ok ? '通过' : '拒绝：' + r5001.error.message);
row('50.01 拒单不动账', '100.00 / 100.00 / 0.00', bal(r5001.snapshot));
L = ok(L, create('五十', '50.00', 60), T0);
row('单笔 50.00', '50.00 / 100.00 / 50.00', bal(L));
const rLim = run(fresh(), { type: 'setLimits', actor: 'xiaohe', perOrder: '50.01', daily: '80.00' }, T0);
row('限额设置把单笔改成 50.01', '拒绝', rLim.ok ? '通过' : '拒绝');

// ---- 可配置限额 40 / 60 ----
let D = fresh();
D = ok(D, { type: 'setLimits', actor: 'xiaohe', perOrder: '40', daily: '60' }, T0);
row('小禾把自己的限额改为单笔 40 / 每日 60 后回读', '40.00 / 60.00', E.fmt(E.limitsOf(D, 'xiaohe').perOrder) + ' / ' + E.fmt(E.limitsOf(D, 'xiaohe').daily));
row('阿川的限额不受影响', '50.00 / 80.00', E.fmt(E.limitsOf(D, 'achuan').perOrder) + ' / ' + E.fmt(E.limitsOf(D, 'achuan').daily));
D = ok(D, create('三十五', '35.00', 60), T0);
const o35 = last(D);
D = ok(D, { type: 'accept', actor: 'achuan', orderId: o35 }, T0 + 1000);
D = ok(D, create('二十五', '25.00', 15), T0 + 2000);
row('35 + 25 下单成功', '40.00 / 100.00 / 60.00', bal(D));
row('35 + 25 后今日额度', '占用 60.00 / 剩余 0.00', quota(D, T0 + 2000));
const r001 = run(D, create('一分', '0.01'), T0 + 3000);
row('再下 0.01', '拒绝（每日限额）', r001.ok ? '通过' : '拒绝（' + (r001.error.code === 'LIMIT_DAILY' ? '每日限额' : r001.error.code) + '）');
D = run(D, { type: 'tick' }, T0 + 17000).snapshot;
row('25 那笔超时退回后', '65.00 / 100.00 / 35.00', bal(D));
row('25 退回后今日剩余', '占用 35.00 / 剩余 25.00', quota(D, T0 + 17000));

// ---- 输出 ----
const w = (t, n) => { let len = 0; for (const ch of t) len += ch.charCodeAt(0) > 255 ? 2 : 1; return t + ' '.repeat(Math.max(1, n - len)); };
console.log('#13 担保结算 · 验收数值（src/core/escrow.js 实算，单位：积分）\n');
console.log('   ' + w('步骤', 36) + w('期望', 34) + '实际');
for (const [m, step, e, a] of rows) console.log(m + '  ' + w(step, 36) + w(e, 34) + a);
console.log('\n共 ' + rows.length + ' 项，通过 ' + pass + '，失败 ' + fail);
process.exitCode = fail ? 1 : 0;
