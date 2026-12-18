// #13 担保结算 · 浏览器走查（真实 Chrome、真实点击、真实等待 15 秒时限，不用虚拟时钟）
// 用法：先起静态服务（根目录 tuntun/），再 node docs/13-escrow/e2e.mjs [--base http://127.0.0.1:8620]
// 结果打印到终端，并写入 docs/13-escrow/e2e-report.json。
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const base = (args.indexOf('--base') >= 0 ? args[args.indexOf('--base') + 1] : process.env.TT_BASE) || 'http://127.0.0.1:8620';
const KEY = 'saig13-escrow/v1/snapshot';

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

async function freshPage(seed) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  if (seed) await ctx.addInitScript(([k, v]) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, [KEY, seed]);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) pageErrors.push(m.text()); });
  await page.goto(base + '/index.html#/escrow', { waitUntil: 'load' });
  await page.waitForSelector('.es-kpis');
  return page;
}
// 快照（业务真相）：小禾可用 / 阿川可用 / 全部冻结 + 今日额度
const snap = (page) => page.evaluate((k) => {
  const s = JSON.parse(localStorage.getItem(k)); const E = window.Escrow;
  const r = E.reconcile(s); const u = E.dailyUsage(s, Date.now());
  return { bal: [E.fmt(s.accounts.xiaohe), E.fmt(s.accounts.achuan), E.fmt(r.totals.frozen)], ok: r.ok, quota: [E.fmt(u.used), E.fmt(u.remaining)], tx: r.txCount, limits: [E.fmt(s.limits.perOrder), E.fmt(s.limits.daily)] };
}, KEY);
// 界面（用户看到的）：担保结算台「账户概览」三个数字 + 「今日额度」
async function shown(page) {
  const back = await page.evaluate(() => location.hash);
  if (back !== '#/escrow') { await page.evaluate(() => { location.hash = '/escrow'; }); await page.waitForSelector('.es-kpis'); }
  const v = await page.$$eval('.es-kpis .kpi .v', (els) => els.map((e) => e.textContent.replace('积分', '').trim()));
  const used = await page.$eval('.es-quota__used b', (e) => e.textContent.trim());
  const rem = await page.$eval('.es-quota .es-two .inset .price', (e) => e.textContent.replace('积分', '').trim());
  if (back !== '#/escrow') { await page.evaluate((h) => { location.hash = h.slice(1); }, back); await sleep(250); }
  return { bal: v, quota: [used, rem] };
}
async function act(page, sel) { await page.click(sel); await sleep(350); }
async function role(page, r) { await act(page, `.es-role [data-act="escrow:role"][data-role="${r}"]`); }
async function sheetYes(page) { await page.waitForSelector('.sheet-wrap--in [data-ret="yes"]'); await act(page, '.sheet-wrap--in [data-ret="yes"]'); await sleep(250); }
const status = (page) => page.$eval('.es-ohero .badge', (e) => e.textContent.trim());

const t0 = Date.now();
/* ================= 主线 A / B / C ================= */
step('初始');
let page = await freshPage();
check('初始 快照 小禾/阿川/冻结', (await snap(page)).bal, ['100.00', '20.00', '0.00']);
check('初始 界面', (await shown(page)).bal, ['100.00', '20.00', '0.00']);

step('A1 下单 12.00 → 冻结');
await act(page, '.actionbar [data-act="escrow:new"]');
check('新建页默认草稿', await page.$eval('#esAmount', (e) => e.value), '12.00');
await act(page, '[data-act="escrow:create"]');
check('跳到订单详情', /#\/escrow\/o\//.test(page.url()), true);
check('A1 状态', await status(page), '待接单');
check('A1 快照', (await snap(page)).bal, ['88.00', '20.00', '12.00']);
check('A1 界面', (await shown(page)).bal, ['88.00', '20.00', '12.00']);
const urlA = page.url();

step('A 接单、送达（不动账）→ A2 确认收到放款');
await role(page, 'achuan');
await act(page, '[data-act="escrow:accept"]');
check('接单后状态', await status(page), '配送中');
await act(page, '[data-act="escrow:deliver"]');
check('送达后状态', await status(page), '待确认');
check('接单、送达不动账', (await snap(page)).bal, ['88.00', '20.00', '12.00']);
check('阿川身份看不到放款按钮', await page.$('[data-act="escrow:confirm"]') === null, true);
await role(page, 'xiaohe');
await act(page, '[data-act="escrow:confirm"]');
await sheetYes(page);
check('A2 状态', await status(page), '已放款');
check('A2 快照', (await snap(page)).bal, ['88.00', '32.00', '0.00']);
check('A2 界面', (await shown(page)).bal, ['88.00', '32.00', '0.00']);
await page.reload({ waitUntil: 'load' }); await page.waitForSelector('.es-ohero');
check('A2 刷新后仍已放款、无再次放款入口', [await status(page), await page.$('[data-act="escrow:confirm"]') === null], ['已放款', true]);
check('A 本单账本 2 笔流水', await page.$$eval('.es-tbl tbody tr:not(.es-tbl__sub)', (r) => r.length), 2);

step('B1 下单 8.00，无人接单 → 真实等待到期自动退回');
await page.evaluate(() => { location.hash = '/escrow/new'; }); await page.waitForSelector('#esAmount');
await act(page, '[data-act="escrow:scenario"][data-key="B"]');
check('预填 B 后输入框显示', [await page.$eval('#esTitle', (e) => e.value), await page.$eval('#esAmount', (e) => e.value)], ['帮我取个快递', '8.00']);
await act(page, '[data-act="escrow:create"]');
const bCreated = Date.now();
check('B1 快照', (await snap(page)).bal, ['80.00', '32.00', '8.00']);
check('B1 界面（详情页资金托管：小禾可用）', await page.$eval('.es-flow__acct b', (e) => e.textContent), '80.00');
await page.waitForFunction(() => { const b = document.querySelector('.es-ohero .badge'); return b && b.textContent.includes('已退款'); }, null, { timeout: 25000, polling: 200 });
const waited = (Date.now() - bCreated) / 1000;
check('B 真实等待秒数 ≥ 14（15 秒时限）', waited >= 14, true);
console.log('    实际等待 ' + waited.toFixed(1) + ' 秒');
const bRes = await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); const o = s.orders[s.orderIds[1]]; return { by: o.resolution.by, lateMs: o.resolution.lateMs }; }, KEY);
check('B 由系统退回（无人工触发）', bRes.by, 'system');
check('B 页面打开期间到点处理（晚于截止 ≤ 2 秒）', bRes.lateMs <= 2000, true);
check('B2 快照', (await snap(page)).bal, ['88.00', '32.00', '0.00']);
check('B2 界面', (await shown(page)).bal, ['88.00', '32.00', '0.00']);

step('C1 下单 15.00 → 接单 → 争议');
await page.evaluate(() => { location.hash = '/escrow/new'; }); await page.waitForSelector('#esAmount');
await act(page, '[data-act="escrow:scenario"][data-key="C"]');
await act(page, '[data-act="escrow:create"]');
const urlC = page.url();
await role(page, 'achuan');
await act(page, '[data-act="escrow:accept"]');
await act(page, '[data-act="escrow:dispute"]');
await page.waitForSelector('.sheet-wrap--in #esDisputeReason');
await act(page, '.sheet-wrap--in [data-ret="yes"]');
check('争议原因为空不能提交', await page.$eval('#esDisputeErr', (e) => !e.hidden), true);
await page.fill('#esDisputeReason', '约定时间已过，尚未收到晚饭。');
await sheetYes(page);
check('C1 状态', await status(page), '待人工复核');
const c1 = await snap(page);
check('C1 快照', c1.bal, ['73.00', '32.00', '15.00']);
check('C1 今日占用 / 剩余', c1.quota, ['27.00', '53.00']);
check('C1 界面', await shown(page), { bal: ['73.00', '32.00', '15.00'], quota: ['27.00', '53.00'] });
await role(page, 'xiaohe');
check('争议中小禾无确认/放款入口', await page.$('[data-act="escrow:confirm"]') === null, true);
const seedC1 = await page.evaluate((k) => localStorage.getItem(k), KEY);   // C1 的独立副本

step('C2 复核员裁决退款');
await role(page, 'reviewer');
await act(page, '[data-act="escrow:resolve"]');
check('未填理由、未选去向不能裁决', await page.$$eval('.es-review .es-err', (e) => e.length), 2);
await page.fill('#esReason', '双方确认本次任务未完成。');
await act(page, 'label[data-dec="refund"]');
await act(page, '[data-act="escrow:resolve"]');
await sheetYes(page);
check('C2 状态', await status(page), '已退款');
const c2 = await snap(page);
check('C2 快照', c2.bal, ['88.00', '32.00', '0.00']);
check('C2 今日占用 / 剩余', c2.quota, ['12.00', '68.00']);
check('C2 界面', await shown(page), { bal: ['88.00', '32.00', '0.00'], quota: ['12.00', '68.00'] });

step('总账本');
await page.evaluate(() => { location.hash = '/escrow/ledger'; }); await page.waitForSelector('.es-rhero');
check('对账结论', await page.$eval('.es-rhero__st b', (e) => e.textContent), '对平 ✓');
check('期初 / 可用 / 冻结 / 差额', await page.$$eval('.es-kpis4 .kpi .v', (e) => e.map((x) => x.textContent)), ['120.00', '120.00', '0.00', '0.00']);
check('不变量全部通过', await page.$$eval('.es-inv li', (e) => e.filter((x) => !x.classList.contains('es-inv--bad')).length), 7);
check('流水笔数', (await snap(page)).tx, 6);
await act(page, '[data-act="escrow:recheck"]');
check('重新核对后仍对平', await page.$eval('.es-rhero__st b', (e) => e.textContent), '对平 ✓');
await page.context().close();

step('C2′ 从 C1 副本裁决放款（独立浏览器数据）');
page = await freshPage(seedC1);
check('副本载入 C1', (await snap(page)).bal, ['73.00', '32.00', '15.00']);
await page.evaluate((u) => { location.hash = u.split('#')[1]; }, urlC);
await page.waitForSelector('.es-ohero');
await role(page, 'reviewer');
await act(page, '[data-act="escrow:fill-review"][data-i="1"]');
check('理由快捷填入后文本框显示', await page.$eval('#esReason', (e) => e.value), '阿川提供了送达记录。');
await act(page, 'label[data-dec="release"]');
await act(page, '[data-act="escrow:resolve"]');
await sheetYes(page);
check('C2′ 状态', await status(page), '已放款');
const c2b = await snap(page);
check('C2′ 快照', c2b.bal, ['73.00', '47.00', '0.00']);
check('C2′ 今日占用 / 剩余', c2b.quota, ['27.00', '53.00']);
check('C2′ 界面', (await shown(page)).bal, ['73.00', '47.00', '0.00']);
await page.context().close();

/* ================= 限额 ================= */
step('限额：单笔 50.01 拦截、50.00 通过');
page = await freshPage();
await act(page, '.actionbar [data-act="escrow:new"]');
await page.fill('#esAmount', '50.01');
await sleep(200);
check('输入 50.01 实时提示', await page.$eval('#esChecks .es-chk--bad', (e) => e.textContent), '超过单笔上限 50.00 积分');
await act(page, '[data-act="escrow:create"]');
check('50.01 下单被拦截（停在新建页）', /#\/escrow\/new$/.test(page.url()), true);
check('50.01 拦截不动账', (await snap(page)).bal, ['100.00', '20.00', '0.00']);
await act(page, '[data-act="escrow:timeout"][data-sec="60"]');
await page.fill('#esAmount', '50.00');
await act(page, '[data-act="escrow:create"]');
check('50.00 下单成功', (await snap(page)).bal, ['50.00', '20.00', '50.00']);

step('限额设置：50.01 报错不写入；改 40 / 60 后回读');
await page.evaluate(() => { location.hash = '/escrow/limits'; }); await page.waitForSelector('#esPer');
await act(page, '[data-act="escrow:limits-fill"][data-per="50.01"]');
check('预填 50.01 后输入框显示', await page.$eval('#esPer', (e) => e.value), '50.01');
await act(page, '[data-act="escrow:limits-save"]');
check('报错后输入框仍是 50.01', await page.$eval('#esPer', (e) => e.value), '50.01');
check('限额 50.01 报错', await page.$eval('#esLimForm .es-err', (e) => e.textContent), '单笔上限不能超过 50.00 积分（沙盒硬上限，只能往下调）');
check('限额未改变', (await snap(page)).limits, ['50.00', '80.00']);

step('重置担保沙盒（本模块按钮）');
await page.evaluate(() => { location.hash = '/escrow'; }); await page.waitForSelector('.es-kpis');
await act(page, '.es-tools [data-act="escrow:reset"]');
await sheetYes(page);
check('重置后', (await snap(page)).bal, ['100.00', '20.00', '0.00']);

step('限额 40 / 60：35 + 25 通过，0.01 拦截，25 超时后剩余 25');
await page.evaluate(() => { location.hash = '/escrow/limits'; }); await page.waitForSelector('#esPer');
await page.fill('#esPer', '40'); await page.fill('#esDaily', '60');
await act(page, '[data-act="escrow:limits-save"]');
await page.reload({ waitUntil: 'load' }); await page.waitForSelector('#esPer');
check('刷新后回读 40.00 / 60.00', [await page.$eval('#esPer', (e) => e.value), await page.$eval('#esDaily', (e) => e.value)], ['40.00', '60.00']);
await page.evaluate(() => { location.hash = '/escrow/new'; }); await page.waitForSelector('#esAmount');
await page.fill('#esAmount', '40.01');
await act(page, '[data-act="escrow:create"]');
check('40.01 被单笔上限拦截', await page.$eval('.es-form .es-err', (e) => e.textContent), '超过单笔上限 40.00 积分');
await page.fill('#esTitle', '三十五'); await page.fill('#esAmount', '35.00');
await act(page, '[data-act="escrow:timeout"][data-sec="60"]');
await act(page, '[data-act="escrow:create"]');
await role(page, 'achuan');
await act(page, '[data-act="escrow:accept"]');
await page.evaluate(() => { location.hash = '/escrow'; }); await page.waitForSelector('.es-kpis');
await act(page, '.actionbar [data-act="escrow:new"]');
await sheetYes(page);                                   // 切换为小禾并新建
await page.fill('#esTitle', '二十五'); await page.fill('#esAmount', '25.00');
await act(page, '[data-act="escrow:create"]');
const t25 = Date.now();
check('35 + 25 后', (await snap(page)).bal, ['40.00', '20.00', '60.00']);
check('今日占用 / 剩余', (await snap(page)).quota, ['60.00', '0.00']);
await page.evaluate(() => { location.hash = '/escrow/new'; }); await page.waitForSelector('#esAmount');
await page.fill('#esAmount', '0.01');
await act(page, '[data-act="escrow:create"]');
check('0.01 被每日限额拦截', await page.$eval('.es-form .es-err', (e) => e.textContent), '超过今日剩余额度 0.00 积分（已占用 60.00 / 60.00）');
check('拦截不改资金与额度', await snap(page).then((x) => [x.bal, x.quota]), [['40.00', '20.00', '60.00'], ['60.00', '0.00']]);
await page.evaluate(() => { location.hash = '/escrow'; }); await page.waitForSelector('.es-kpis');
await page.waitForFunction(() => document.querySelectorAll('.es-oc .badge--violet').length === 1, null, { timeout: 25000, polling: 200 });
console.log('    25 那笔在结算台上等待 ' + ((Date.now() - t25) / 1000).toFixed(1) + ' 秒后自动退回');
check('25 超时退回后', await snap(page).then((x) => [x.bal, x.quota]), [['65.00', '20.00', '35.00'], ['35.00', '25.00']]);
check('25 超时退回后 界面', await shown(page), { bal: ['65.00', '20.00', '35.00'], quota: ['35.00', '25.00'] });

step('全局「重置演示数据」调用 window.TTEscrowReset');
check('TTEscrowReset 已暴露', await page.evaluate(() => typeof window.TTEscrowReset), 'function');
const roundBefore = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).roundNo, KEY);
await page.click('#menuBtn'); await sleep(350);
await act(page, '.sheet-wrap--in [data-ret="reset"]');
await sheetYes(page);
await sleep(300);
const after = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
check('全局重置后新一轮、余额复原、限额复原', [after.roundNo === roundBefore + 1, after.accounts.xiaohe, after.accounts.achuan, after.orderIds.length, after.limits.perOrder, after.limits.daily], [true, 10000, 2000, 0, 5000, 8000]);
await page.context().close();

/* ================= 页面健康 ================= */
step('页面报错');
check('担保页面无脚本报错', pageErrors, []);

await browser.close();
const total = results.length;
console.log(`\n共 ${total} 项检查，通过 ${total - failed}，失败 ${failed}，用时 ${((Date.now() - t0) / 1000).toFixed(0)} 秒`);
fs.writeFileSync(path.join(HERE, 'e2e-report.json'), JSON.stringify({ at: new Date().toISOString(), base, total, failed, seconds: Math.round((Date.now() - t0) / 1000), results }, null, 2));
process.exitCode = failed ? 1 : 0;
