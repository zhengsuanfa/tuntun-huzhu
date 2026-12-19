// #13 担保结算 · 浏览器走查（真实 Chrome、真实点击、真实等待 15 秒时限，不用虚拟时钟）
// 全程用真实服务端 + 全新数据库 + 真实账本：每位同学用自己的手机（独立浏览器）操作自己的账号，
// 余额就是互助平台上的真实虚拟积分（开户 100.00），复核员用平台管理员账号登录后裁决。
// 用法：npm run e2e:escrow（自己起服务端，跑完即关；不碰 data/ 里的数据库）
//       加 --shots 时顺便在关键时刻截 5 张图到 screenshots/13/（都是真实账本数据）
// 结果打印到终端，并写入 docs/13-escrow/e2e-report.json。
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { createServer } = require('../../server/index.js');
const E = require('../../src/core/escrow.js');

/* ---------- 真实服务端（临时数据库；管理员密码本次随机生成，不写进任何文件） ---------- */
const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuntun-e2e13-'));
const ADMIN_PW = 'e2e-' + crypto.randomBytes(9).toString('base64url');
// 模型配置照 npm start 的方式从 .env / 环境变量读（只传给服务端进程内，不打印）；走查本身不调用模型
const { loadDotEnv } = require('../../server/saig/config.js');
const fileEnv = {};
loadDotEnv(path.join(HERE, '..', '..', '.env'), fileEnv);
const aiEnv = {};
for (const [k, v] of Object.entries(Object.assign({}, fileEnv, process.env))) if (/^(SAIG_|AI_)/.test(k)) aiEnv[k] = v;
const srv = createServer({ env: Object.assign(aiEnv, { HOST: '127.0.0.1', TUNTUN_ADMIN_PASSWORD: ADMIN_PW }), dbFile: path.join(dbDir, 'tuntun.db'), log: () => {} });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const hub = () => srv.bus.core;
const SHOTS = process.argv.includes('--shots');
const SHOT_DIR = path.join(HERE, '..', '..', 'screenshots', '13');
async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  await page.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 6000 }).catch(() => {}); // 提示条消失再截
  await sleep(700); // 等数字滚动、入场动效播完
  await page.screenshot({ path: path.join(SHOT_DIR, name + '.png'), fullPage: true });
  console.log('    截图 screenshots/13/' + name + '.png');
}

const results = [];
let failed = 0;
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed++;
  results.push({ name, ok, actual, expected });
  console.log((ok ? '  ✔ ' : '  ✘ ') + name + (ok ? '  ' + JSON.stringify(actual) : `  预期 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`));
}
const step = (t) => console.log('\n▶ ' + t);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const pageErrors = [];
const contexts = [];

/** 一部手机 = 一个独立浏览器（各自的 Cookie / 本地存储），打开时就是这位同学的账号 */
async function phone(id, hash = '/escrow') {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  contexts.push(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(id + ': ' + e));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|401|403/.test(m.text())) pageErrors.push(id + ': ' + m.text()); });
  await page.goto(`${base}/index.html?as=${id}#${hash}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.Store && Store.server && Store.snapshot, null, { timeout: 10000 });
  await page.waitForSelector(hash === '/escrow' ? '.es-kpis' : '.app');
  return page;
}
const go = async (page, hash, sel) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForSelector(sel); await sleep(200); };
// 业务真相：真实账本里的余额 + 担保台冻结（全校账本对平才算）
function snap(a = 'xiaohe', b = 'achuan') {
  const v = srv.escrow.view(), r = E.reconcile(v), bal = hub().state.bal;
  return { bal: [E.fmt(bal[a]), E.fmt(bal[b]), E.fmt(hub().state.desk)], ok: r.ok && hub().reconcile().ok && r.totals.frozen === hub().state.desk, tx: r.txCount };
}
const quota = (id) => { const u = E.dailyUsage(srv.escrow.view(), Date.now(), id); return [E.fmt(u.used), E.fmt(u.remaining)]; };
const ledgerOf = (oid) => hub().state.ledger.filter((e) => e.tid === 'desk:' + oid).map((e) => [e.kind, e.from, e.to, E.fmt(e.amount)]);
const oidOf = (page) => decodeURIComponent(page.url().split('#/escrow/o/')[1] || '');
// 界面（用户看到的）：担保台「我的账户」三个数字 + 「今日额度」
async function shown(page) {
  const back = await page.evaluate(() => location.hash);
  if (back !== '#/escrow') await go(page, '/escrow', '.es-kpis');
  const v = await page.$$eval('.es-kpis .kpi .v', (els) => els.map((e) => e.textContent.replace('积分', '').trim()));
  const used = await page.$eval('.es-quota__used b', (e) => e.textContent.trim());
  const rem = await page.$eval('.es-quota .es-two .inset .price', (e) => e.textContent.replace('积分', '').trim());
  if (back !== '#/escrow') { await page.evaluate((h) => { location.hash = h.slice(1); }, back); await sleep(250); }
  return { bal: v, quota: [used, rem] };
}
async function act(page, sel) { await page.click(sel); await sleep(350); }
async function sheetYes(page) { await page.waitForSelector('.sheet-wrap--in [data-ret="yes"]'); await act(page, '.sheet-wrap--in [data-ret="yes"]'); await sleep(250); }
const status = (page) => page.$eval('.es-ohero .badge', (e) => e.textContent.trim());
const waitStatus = (page, label, ms = 8000) => page.waitForFunction((l) => { const b = document.querySelector('.es-ohero .badge'); return b && b.textContent.includes(l); }, label, { timeout: ms, polling: 200 }).then(() => true, () => false);

const t0 = Date.now();
/* ================= 主线 A / B / C：小禾下单，阿川在自己的手机上接单 ================= */
step('初始：全新数据库，每位同学开户 100.00 积分（真实账本）');
const X = await phone('xiaohe');
const A = await phone('achuan');
check('初始 真实账本 小禾 / 阿川 / 担保台冻结', snap().bal, ['100.00', '100.00', '0.00']);
check('初始 小禾手机：我的可用 / 我冻结的 / 担保台冻结', (await shown(X)).bal, ['100.00', '0.00', '0.00']);
check('身份卡是真实账号（无模拟身份切换）', [await X.$eval('.es-id', (e) => e.textContent.includes('小禾')), await X.$('[data-act="escrow:role"]') === null], [true, true]);

step('A1 小禾下单 12.00 → 从真实余额冻结');
await act(X, '.actionbar [data-act="escrow:new"]');
check('新建页默认草稿', await X.$eval('#esAmount', (e) => e.value), '12.00');
await act(X, '[data-act="escrow:create"]');
check('跳到订单详情', /#\/escrow\/o\//.test(X.url()), true);
const oA = oidOf(X);
check('A1 状态', await status(X), '待接单');
check('A1 真实账本', snap().bal, ['88.00', '100.00', '12.00']);
check('A1 小禾手机', (await shown(X)).bal, ['88.00', '12.00', '12.00']);
check('A1 真实账本流水：小禾 → 担保台', ledgerOf(oA), [['freeze', 'xiaohe', 'desk', '12.00']]);

step('A 阿川在自己的手机上接单、送达（不动账）→ 小禾确认收到放款');
await go(A, '/escrow/o/' + oA, '[data-act="escrow:accept"]');
check('小禾的手机上没有接单按钮（不能接自己的单）', await X.$('[data-act="escrow:accept"]') === null, true);
await act(A, '[data-act="escrow:accept"]');
check('接单后状态', await status(A), '配送中');
check('订单上记下跑腿人 = 阿川', srv.escrow.view().orders[oA].runner, 'achuan');
await act(A, '[data-act="escrow:deliver"]');
check('送达后状态', await status(A), '待确认');
check('接单、送达不动账', snap().bal, ['88.00', '100.00', '12.00']);
check('阿川手机上没有放款按钮', await A.$('[data-act="escrow:confirm"]') === null, true);
check('小禾手机实时变成「待确认」', await waitStatus(X, '待确认'), true);
await act(X, '[data-act="escrow:confirm"]');
await sheetYes(X);
check('A2 状态', await status(X), '已放款');
check('A2 真实账本', snap().bal, ['88.00', '112.00', '0.00']);
check('A2 小禾手机', (await shown(X)).bal, ['88.00', '0.00', '0.00']);
check('A2 阿川手机', (await shown(A)).bal, ['112.00', '0.00', '0.00']);
check('A2 真实账本流水：冻结 + 放款给阿川', ledgerOf(oA), [['freeze', 'xiaohe', 'desk', '12.00'], ['release', 'desk', 'achuan', '12.00']]);
await X.reload({ waitUntil: 'load' }); await X.waitForSelector('.es-ohero');
check('A2 刷新后仍已放款、无再次放款入口', [await status(X), await X.$('[data-act="escrow:confirm"]') === null], ['已放款', true]);
check('A 本单账本 2 笔流水', await X.$$eval('.es-tbl tbody tr:not(.es-tbl__sub)', (r) => r.length), 2);
await shot(X, '02-下单冻结与确认放款');

step('B1 小禾下单 8.00，无人接单 → 真实等待到期，服务端自动退回');
await go(X, '/escrow/new', '#esAmount');
await act(X, '[data-act="escrow:scenario"][data-key="B"]');
check('预填 B 后输入框显示', [await X.$eval('#esTitle', (e) => e.value), await X.$eval('#esAmount', (e) => e.value)], ['帮我取个快递', '8.00']);
await act(X, '[data-act="escrow:create"]');
const oB = oidOf(X);
const bCreated = Date.now();
check('B1 真实账本', snap().bal, ['80.00', '112.00', '8.00']);
check('B1 界面（详情页资金托管：小禾可用）', await X.$eval('.es-flow__acct b', (e) => e.textContent), '80.00');
check('B 到期自动退回', await waitStatus(X, '已退款', 25000), true);
const waited = (Date.now() - bCreated) / 1000;
check('B 真实等待秒数 ≥ 14（15 秒时限）', waited >= 14, true);
console.log('    实际等待 ' + waited.toFixed(1) + ' 秒');
const bRes = srv.escrow.view().orders[oB].resolution;
check('B 由系统退回（无人工触发）', bRes.by, 'system');
check('B 到点处理（晚于截止 ≤ 2 秒）', bRes.lateMs <= 2000, true);
check('B2 真实账本', snap().bal, ['88.00', '112.00', '0.00']);
await shot(X, '03-超时自动退回');
check('B2 真实账本流水：冻结 + 原路退回小禾', ledgerOf(oB), [['freeze', 'xiaohe', 'desk', '8.00'], ['refund', 'desk', 'xiaohe', '8.00']]);

step('C1 小禾下单 15.00 → 阿川接单 → 阿川发起争议');
await go(X, '/escrow/new', '#esAmount');
await act(X, '[data-act="escrow:scenario"][data-key="C"]');
await act(X, '[data-act="escrow:create"]');
const oC = oidOf(X);
await go(A, '/escrow/o/' + oC, '[data-act="escrow:accept"]');
await act(A, '[data-act="escrow:accept"]');
await act(A, '[data-act="escrow:dispute"]');
await A.waitForSelector('.sheet-wrap--in #esDisputeReason');
await act(A, '.sheet-wrap--in [data-ret="yes"]');
check('争议原因为空不能提交', await A.$eval('#esDisputeErr', (e) => !e.hidden), true);
await A.fill('#esDisputeReason', '约定地点找不到人，已经等了很久。');
await sheetYes(A);
check('C1 状态', await status(A), '待人工复核');
check('C1 真实账本', snap().bal, ['73.00', '112.00', '15.00']);
check('C1 小禾今日占用 / 剩余', quota('xiaohe'), ['27.00', '53.00']);
check('C1 小禾手机', await shown(X), { bal: ['73.00', '15.00', '15.00'], quota: ['27.00', '53.00'] });
await go(X, '/escrow/o/' + oC, '.es-ohero');
check('争议中小禾无确认 / 放款入口', await X.$('[data-act="escrow:confirm"]') === null, true);
if (SHOTS) { await go(X, '/escrow', '.es-kpis'); await shot(X, '01-担保结算台'); await go(X, '/escrow/o/' + oC, '.es-ohero'); }

step('C2 复核员：没登录管理员只读 → 用平台管理员账号登录 → 裁决退回小禾');
const R = await phone('reviewer');
check('没登录管理员：显示登录框、不能裁决', [await R.$('#esRvForm') !== null, (await R.evaluate(() => Store.server.canAct)) === false], [true, true]);
await R.fill('#esRvPw', 'wrong-password');
await act(R, '#esRvForm button[type="submit"]');
await sleep(500);
check('密码错误不能登录', await R.$('#esRvForm') !== null, true);
await R.fill('#esRvPw', ADMIN_PW);
await act(R, '#esRvForm button[type="submit"]');
await R.waitForFunction(() => !document.getElementById('esRvForm') && Store.server.canAct, null, { timeout: 8000 });
check('管理员登录后成为复核员', await R.$eval('.es-id', (e) => e.textContent.includes('人工复核员')), true);
await go(R, '/escrow/o/' + oC, '[data-act="escrow:resolve"]');
await act(R, '[data-act="escrow:resolve"]');
check('未填理由、未选去向不能裁决', await R.$$eval('.es-review .es-err', (e) => e.length), 2);
await R.fill('#esReason', '双方确认本次任务未完成。');
check('去向选项写的是真实账号', await R.$$eval('.es-decs label', (e) => e.map((x) => x.textContent.replace(/\s+/g, ''))).then((t) => [t[0].includes('小禾'), t[1].includes('阿川')]), [true, true]);
await act(R, 'label[data-dec="refund"]');
await shot(R, '04-争议转人工复核');
await act(R, '[data-act="escrow:resolve"]');
await sheetYes(R);
check('C2 状态', await status(R), '已退款');
check('C2 真实账本', snap().bal, ['88.00', '112.00', '0.00']);
check('C2 小禾今日占用 / 剩余', quota('xiaohe'), ['12.00', '68.00']);
check('C2 小禾手机', await shown(X), { bal: ['88.00', '0.00', '0.00'], quota: ['12.00', '68.00'] });
check('C2 裁决记的是管理员（复核员）', srv.escrow.view().orders[oC].resolution.by, 'reviewer');

step('C2′ 另一单争议：复核员裁决放款给阿川');
await go(X, '/escrow/new', '#esAmount');
await act(X, '[data-act="escrow:scenario"][data-key="C"]');
await act(X, '[data-act="escrow:create"]');
const oD = oidOf(X);
await go(A, '/escrow/o/' + oD, '[data-act="escrow:accept"]');
await act(A, '[data-act="escrow:accept"]');
check('小禾手机实时变成「配送中」', await waitStatus(X, '配送中'), true);
await act(X, '[data-act="escrow:dispute"]');
await X.waitForSelector('.sheet-wrap--in #esDisputeReason');
await X.fill('#esDisputeReason', '约定时间已过，尚未收到晚饭。');
await sheetYes(X);
await go(R, '/escrow/o/' + oD, '[data-act="escrow:resolve"]');
await act(R, '[data-act="escrow:fill-review"][data-i="1"]');
check('理由快捷填入后文本框显示', await R.$eval('#esReason', (e) => e.value), '跑腿人提供了送达记录。');
await act(R, 'label[data-dec="release"]');
await act(R, '[data-act="escrow:resolve"]');
await sheetYes(R);
check('C2′ 状态', await status(R), '已放款');
check('C2′ 真实账本', snap().bal, ['73.00', '127.00', '0.00']);
check('C2′ 小禾今日占用 / 剩余', quota('xiaohe'), ['27.00', '53.00']);
check('C2′ 阿川手机', (await shown(A)).bal, ['127.00', '0.00', '0.00']);

step('总账本（真实账本：24 个账户）');
await go(X, '/escrow/ledger', '.es-rhero');
check('对账结论', await X.$eval('.es-rhero__st b', (e) => e.textContent), '对平 ✓');
check('开户总额 / 全校可用 / 冻结 + 担保 / 差额', await X.$$eval('.es-kpis4 .kpi .v', (e) => e.map((x) => x.textContent)), ['2400.00', '2400.00', '0.00', '0.00']);
check('不变量全部通过', await X.$$eval('.es-inv li', (e) => e.filter((x) => !x.classList.contains('es-inv--bad')).length), 7);
check('流水笔数', snap().tx, 8);
check('全校账本逐账户重放一致', hub().reconcile().replayBad, []);
await act(X, '[data-act="escrow:recheck"]');
check('重新核对后仍对平', await X.$eval('.es-rhero__st b', (e) => e.textContent), '对平 ✓');
await shot(X, '05-总账本对平与限额');

/* ================= 限额（林同学下单、陈同学接单） ================= */
step('限额：单笔 50.01 拦截、50.00 通过（林同学）');
const L = await phone('lin');
const C = await phone('chen');
await act(L, '.actionbar [data-act="escrow:new"]');
await L.fill('#esAmount', '50.01');
await sleep(200);
check('输入 50.01 实时提示', await L.$eval('#esChecks .es-chk--bad', (e) => e.textContent), '超过单笔上限 50.00 积分');
await act(L, '[data-act="escrow:create"]');
check('50.01 下单被拦截（停在新建页）', /#\/escrow\/new$/.test(L.url()), true);
check('50.01 拦截不动账', snap('lin', 'chen').bal, ['100.00', '100.00', '0.00']);
await act(L, '[data-act="escrow:timeout"][data-sec="60"]');
await L.fill('#esAmount', '50.00');
await act(L, '[data-act="escrow:create"]');
check('50.00 下单成功', snap('lin', 'chen').bal, ['50.00', '100.00', '50.00']);

step('限额设置：50.01 报错不写入');
await go(L, '/escrow/limits', '#esPer');
await act(L, '[data-act="escrow:limits-fill"][data-per="50.01"]');
check('预填 50.01 后输入框显示', await L.$eval('#esPer', (e) => e.value), '50.01');
await act(L, '[data-act="escrow:limits-save"]');
check('报错后输入框仍是 50.01', await L.$eval('#esPer', (e) => e.value), '50.01');
check('限额 50.01 报错', await L.$eval('#esLimForm .es-err', (e) => e.textContent), '单笔上限不能超过 50.00 积分（沙盒硬上限，只能往下调）');
const lim0 = E.limitsOf(srv.escrow.view(), 'lin');
check('限额未改变', [E.fmt(lim0.perOrder), E.fmt(lim0.daily)], ['50.00', '80.00']);

step('重置担保台：进行中的冻结原路退回委托人（记进真实账本）');
const round0 = srv.escrow.view().round;
await go(L, '/escrow', '.es-kpis');
await act(L, '.es-tools [data-act="escrow:reset"]');
await sheetYes(L);
await sleep(400);
check('重置后林同学余额退回、担保台清空、新一轮', [snap('lin', 'chen').bal, srv.escrow.view().round !== round0, srv.escrow.view().orderIds.length], [['100.00', '100.00', '0.00'], true, 0]);
check('已结算的不回滚（阿川仍 127.00）', E.fmt(hub().state.bal.achuan), '127.00');

step('林同学把自己的限额改成 40 / 60：35 + 25 通过，0.01 拦截，25 超时后剩余 25');
await go(L, '/escrow/limits', '#esPer');
await L.fill('#esPer', '40'); await L.fill('#esDaily', '60');
await act(L, '[data-act="escrow:limits-save"]');
await L.reload({ waitUntil: 'load' }); await L.waitForSelector('#esPer');
check('刷新后回读 40.00 / 60.00', [await L.$eval('#esPer', (e) => e.value), await L.$eval('#esDaily', (e) => e.value)], ['40.00', '60.00']);
const limC = E.limitsOf(srv.escrow.view(), 'chen');
check('只改了林同学自己的，陈同学仍是默认 50 / 80', [E.fmt(limC.perOrder), E.fmt(limC.daily)], ['50.00', '80.00']);
await go(L, '/escrow/new', '#esAmount');
await L.fill('#esAmount', '40.01');
await act(L, '[data-act="escrow:create"]');
check('40.01 被单笔上限拦截', await L.$eval('.es-form .es-err', (e) => e.textContent), '超过单笔上限 40.00 积分');
await L.fill('#esTitle', '三十五'); await L.fill('#esAmount', '35.00');
await act(L, '[data-act="escrow:timeout"][data-sec="60"]');
await act(L, '[data-act="escrow:create"]');
const o35 = oidOf(L);
await go(C, '/escrow/o/' + o35, '[data-act="escrow:accept"]');
await act(C, '[data-act="escrow:accept"]');
await go(L, '/escrow/new', '#esAmount');
await L.fill('#esTitle', '二十五'); await L.fill('#esAmount', '25.00');
await act(L, '[data-act="escrow:timeout"][data-sec="15"]');
await act(L, '[data-act="escrow:create"]');
const t25 = Date.now();
check('35 + 25 后', snap('lin', 'chen').bal, ['40.00', '100.00', '60.00']);
check('林同学今日占用 / 剩余', quota('lin'), ['60.00', '0.00']);
await go(L, '/escrow/new', '#esAmount');
await L.fill('#esAmount', '0.01');
await act(L, '[data-act="escrow:create"]');
check('0.01 被每日限额拦截', await L.$eval('.es-form .es-err', (e) => e.textContent), '超过今日剩余额度 0.00 积分（已占用 60.00 / 60.00）');
check('拦截不改资金与额度', [snap('lin', 'chen').bal, quota('lin')], [['40.00', '100.00', '60.00'], ['60.00', '0.00']]);
await go(L, '/escrow', '.es-kpis');
await L.waitForFunction(() => document.querySelectorAll('.es-oc .badge--violet').length === 1, null, { timeout: 25000, polling: 200 });
console.log('    25 那笔在结算台上等待 ' + ((Date.now() - t25) / 1000).toFixed(1) + ' 秒后自动退回');
check('25 超时退回后', [snap('lin', 'chen').bal, quota('lin')], [['65.00', '100.00', '35.00'], ['35.00', '25.00']]);
check('25 超时退回后 林同学手机', await shown(L), { bal: ['65.00', '35.00', '35.00'], quota: ['35.00', '25.00'] });

/* ================= 全局重置 ================= */
step('全局「重置演示数据」：全校账本回到开户值，担保台连带开新一轮');
check('TTEscrowReset 已暴露', await L.evaluate(() => typeof window.TTEscrowReset), 'function');
const round1 = srv.escrow.view().round;
await go(L, '/campus', '.app');
await L.click('#menuBtn'); await sleep(350);
await act(L, '.sheet-wrap--in [data-ret="reset"]');
await sheetYes(L);
await sleep(800);
const after = srv.escrow.view();
const limL = E.limitsOf(after, 'lin');
check('全局重置后新一轮、余额回开户值、限额回默认', [after.round !== round1, E.fmt(hub().state.bal.lin), E.fmt(hub().state.bal.achuan), hub().state.desk, after.orderIds.length, E.fmt(limL.perOrder), E.fmt(limL.daily)], [true, '100.00', '100.00', 0, 0, '50.00', '80.00']);
check('重置后全校账本对平', hub().reconcile().ok, true);

/* ================= 页面健康 ================= */
step('页面报错');
check('担保页面无脚本报错', pageErrors, []);

for (const c of contexts) await c.close().catch(() => {});
await browser.close();
await new Promise((r) => { srv.close(r); if (srv.closeAllConnections) srv.closeAllConnections(); });
fs.rmSync(dbDir, { recursive: true, force: true });
const total = results.length;
console.log(`\n共 ${total} 项检查，通过 ${total - failed}，失败 ${failed}，用时 ${((Date.now() - t0) / 1000).toFixed(0)} 秒`);
fs.writeFileSync(path.join(HERE, 'e2e-report.json'), JSON.stringify({ at: new Date().toISOString(), mode: '真实服务端 + 全新数据库 + 真实账本', total, failed, seconds: Math.round((Date.now() - t0) / 1000), results }, null, 2));
process.exitCode = failed ? 1 : 0;
