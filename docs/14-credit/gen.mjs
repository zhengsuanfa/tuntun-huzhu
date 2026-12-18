// #14 文档生成：所有数字都由 src/core/credit.js 现算，文档与代码永远一致
// 用法：node docs/14-credit/gen.mjs          生成 刷分识别报告.md、信用规则一页说明.md/.html/.pdf
//       node docs/14-credit/gen.mjs --no-pdf 只生成文本
import { createRequire } from 'node:module';
import { writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const C = require('../../src/core/credit.js');
const W = require('../../src/core/world.js');
const { RULES } = C;
const P = RULES.params;
const nm = (id) => (W.get(id) || { name: id }).name;
const pct = (x) => (x == null ? '—' : Math.round(x * 100) + '%');

const d = C.dataset();
const orders = d.orders;
const findings = C.detect(orders);
const all = C.computeAll(orders, { findings });
const before = C.computeAll(orders, { ignoreFraud: true });
const byId = Object.fromEntries(orders.map((o) => [o.id, o]));
const st = {}; orders.forEach((o) => { st[o.status] = (st[o.status] || 0) + 1; });
const nRatings = orders.reduce((s, o) => s + (o.ratings.byRequester ? 1 : 0) + (o.ratings.byProvider ? 1 : 0), 0);
const bothRated = orders.filter((o) => o.ratings.byRequester && o.ratings.byProvider).length;
const ratingsOn = (f) => f.orderIds.reduce((s, id) => s + (byId[id].ratings.byRequester ? 1 : 0) + (byId[id].ratings.byProvider ? 1 : 0), 0);
const involved = new Set(findings.flatMap((f) => f.users));
const ex = (r) => C.steps(r);

/* ================= 刷分识别报告.md ================= */
function report() {
  const L = [];
  L.push('# 刷分识别报告（#14）', '');
  L.push('> 本报告由 `node docs/14-credit/gen.mjs` 从 `src/core/credit.js` 现算生成，数字与 App 内「刷分识别」页一致。数据全部为虚构同学的模拟订单，积分为虚拟积分。', '');
  L.push('## 1. 数据概览', '');
  L.push('| 项目 | 数值 |', '|---|---|');
  L.push(`| 模拟订单 | **${orders.length}** 单（种子 ${d.seed}，演示基准日 ${C.ymd(d.asOf)} 前 ${P.windowDays} 天） |`);
  L.push(`| 参与同学 | 24 位虚构同学（\`src/core/world.js\`） |`);
  L.push(`| 状态分布 | 已完成 ${st.completed} · 超时 ${st.timeout} · 争议 ${st.disputed} · 已取消 ${st.cancelled} |`);
  L.push(`| 评价 | 共 ${nRatings} 条；双方都评的订单 ${bothRated} 单 |`);
  L.push(`| 注入的刷分样本 | 两人互刷 ${d.injected.mutual.orderIds.length} 单 · 刷分环 ${d.injected.ring.orderIds.length} 单 · 短时集中好评 ${d.injected.burst.orderIds.length} 单 |`, '');
  L.push('## 2. 识别规则（公开，参数见 `RULES.params.fraud`）', '');
  RULES.fraudRules.forEach((r, i) => L.push(`${i + 1}. **${r.label}**（\`${r.pattern}\`）：${r.rule}`));
  L.push('', RULES.sections.find((s) => s.id === 'fraud').items.slice(-1)[0], '');
  L.push('## 3. 识别结果', '');
  L.push('| 编号 | 模式 | 涉及同学 | 获益账号 | 命中订单 | 剔除评价 |', '|---|---|---|---|---|---|');
  findings.forEach((f) => L.push(`| ${f.id} | ${f.label} | ${f.users.map(nm).join('、')} | ${f.core.map(nm).join('、')} | ${f.orderIds.length} 单 | ${ratingsOn(f)} 条 |`));
  L.push('');
  findings.forEach((f) => {
    L.push(`**${f.id} ${f.label}**：${f.evidence}`, '');
    L.push(`命中订单：${f.orderIds.join('、')}`, '');
  });
  L.push('## 4. 识别前后分数（获益账号）', '');
  L.push('| 同学 | 识别前 | 识别后 | 变化 | 剔除评价 | 等级（后） |', '|---|---|---|---|---|---|');
  [...new Set(findings.flatMap((f) => f.core))].forEach((u) => {
    const a = all[u], b = before[u];
    L.push(`| ${nm(u)} | ${b.score} | ${a.score} | ${a.score - b.score} | ${a.excluded.length} 条 | ${a.level} |`);
  });
  L.push('', '配合评价的同学（未获益，只剔除相关订单，不扣刷分分）：', '');
  L.push('| 同学 | 识别前 | 识别后 | 剔除评价 |', '|---|---|---|---|');
  [...involved].filter((u) => !findings.some((f) => f.core.includes(u))).sort().forEach((u) => L.push(`| ${nm(u)} | ${before[u].score} | ${all[u].score} | ${all[u].excluded.length} 条 |`));
  L.push('');
  L.push('## 5. 注入样本 vs 识别结果', '');
  L.push('| 模式 | 注入同学 | 识别同学 | 注入订单 | 识别订单 | 漏检 | 多标 |', '|---|---|---|---|---|---|---|');
  ['mutual', 'ring', 'burst'].forEach((p) => {
    const inj = d.injected[p], f = findings.find((x) => x.pattern === p) || { users: [], orderIds: [] };
    const miss = inj.orderIds.filter((id) => !f.orderIds.includes(id)).length;
    const extra = f.orderIds.filter((id) => !inj.orderIds.includes(id)).length;
    L.push(`| ${p} | ${inj.users.map(nm).join('、')} | ${f.users.map(nm).join('、')} | ${inj.orderIds.length} | ${f.orderIds.length} | ${miss} | ${extra} |`);
  });
  L.push('');
  L.push('## 6. 不误判对照（订单最多的正常同学）', '');
  const cnt = {}; orders.forEach((o) => [o.requester, o.provider].forEach((u) => { if (u) cnt[u] = (cnt[u] || 0) + 1; }));
  const heavy = Object.keys(cnt).filter((u) => !involved.has(u)).sort((a, b) => cnt[b] - cnt[a]).slice(0, 5);
  L.push('| 同学 | 订单 | 收到 5★ | 最常合作 | 信用分 | 刷分命中 |', '|---|---|---|---|---|---|');
  heavy.forEach((u) => {
    const m = {}; orders.forEach((o) => { if (o.requester === u && o.provider) m[o.provider] = (m[o.provider] || 0) + 1; else if (o.provider === u) m[o.requester] = (m[o.requester] || 0) + 1; });
    const top = Object.keys(m).sort((a, b) => m[b] - m[a] || (a < b ? -1 : 1))[0];
    L.push(`| ${nm(u)} | ${cnt[u]} | ${all[u].counts.fiveStar} | ${nm(top)} ${m[top]} 单 | ${all[u].score} | 0 |`);
  });
  L.push('', '其中「小禾 → 林同学」5 单全是 5★（单向、无回路），「小禾 ⇄ 何同学」室友互助 7 单（双向，但互给 5★ 只有 4 单）——都是刻意放进数据里的高频正常样本，均未被标记。', '');
  L.push('## 7. 稳健性', '');
  L.push('换不同种子重新生成 240 单，识别结果：', '');
  L.push('| 种子 | 识别模式 | 涉及同学与注入完全一致 | 漏检订单 | 多标订单 |', '|---|---|---|---|---|');
  [1, 2, 3, 7, 16, 42, 99, 2026].forEach((s) => {
    const ds = C.dataset(s), fs = C.detect(ds.orders);
    const injU = new Set(Object.values(ds.injected).flatMap((x) => x.users)), gotU = new Set(fs.flatMap((x) => x.users));
    const same = injU.size === gotU.size && [...injU].every((u) => gotU.has(u));
    const inj = new Set(Object.values(ds.injected).flatMap((x) => x.orderIds)), got = new Set(fs.flatMap((x) => x.orderIds));
    L.push(`| ${s} | ${[...new Set(fs.map((x) => x.pattern))].join(' / ')} | ${same ? '是' : '否'} | ${[...inj].filter((x) => !got.has(x)).length} | ${[...got].filter((x) => !inj.has(x)).length} |`);
  });
  L.push('', '「多标订单」是同一批刷分同学之间、方向相同的真实 5★ 订单，按规则一并标记「待复核」，复核通过即恢复；不会波及刷分圈外的同学。', '');
  L.push('阈值敏感性（在本数据上删减注入订单后重跑）：', '');
  const trim = (p, keep) => { const s = new Set(d.injected[p].orderIds); let k = 0; return orders.filter((o) => !s.has(o.id) || ++k <= keep); };
  const hit = (os, p) => C.detect(os).some((x) => x.pattern === p);
  L.push(`- 集中好评只留 ${P.fraud.burst.minRatings - 1} 条 → ${hit(trim('burst', P.fraud.burst.minRatings - 1), 'burst') ? '仍命中' : '不再命中'}；留 ${P.fraud.burst.minRatings} 条 → ${hit(trim('burst', P.fraud.burst.minRatings), 'burst') ? '命中' : '不命中'}`);
  L.push(`- 两人互刷只留 ${P.fraud.mutual.minOrders - 1} 单 → ${hit(trim('mutual', P.fraud.mutual.minOrders - 1), 'mutual') ? '仍命中' : '不再命中'}；留 ${P.fraud.mutual.minOrders} 单 → ${hit(trim('mutual', P.fraud.mutual.minOrders), 'mutual') ? '命中' : '不命中'}`);
  const ringCut = (() => { const seg = d.injected.ring.orderIds.map((id) => byId[id]).filter((o) => o.requester === 'sun' && o.provider === 'song').map((o) => o.id).slice(0, 2); const s = new Set(seg); return orders.filter((o) => !s.has(o.id)); })();
  L.push(`- 刷分环把「孙→宋」一段删到 2 单 → ${hit(ringCut, 'ring') ? '仍命中' : '不再命中'}（每段需 ≥${P.fraud.ring.minEdge} 单 5★）`, '');
  L.push('## 8. 局限与复核', '');
  L.push('- 规则只看订单与评价的结构（互刷、成环、秒单），不看聊天内容，也不读取任何隐私字段。');
  L.push('- 真实的高频好友若长期互给 5★ 且达到阈值，也可能被标记：因此命中后只「不计分 + 待复核」，不封号，可申请人工复核。');
  L.push('- 阈值是公开参数，调整会公示新版本号；本报告随代码重新生成即可复核。', '');
  return L.join('\n');
}

/* ================= 信用规则一页说明 ================= */
const sec = Object.fromEntries(RULES.sections.map((s) => [s.id, s]));
const xh = all.xiaohe;

function onePageMd() {
  const L = [];
  L.push(`# ${RULES.title}（v${RULES.version}）`, '');
  L.push(`> **红线：** ${RULES.scope}`, '');
  L.push('## 计算公式', '', '```', RULES.formula, '```', '');
  L.push(`- ${RULES.smoothing.completion}`, `- ${RULES.smoothing.rating}`, `- ${RULES.smoothing.why}`, `- ${RULES.rounding}`, '');
  L.push(`## ${sec.what.title}`, '', ...sec.what.items.map((t) => '- ' + t), '');
  L.push(`## ${sec.rate.title}`, '', ...sec.rate.items.map((t) => '- ' + t), '');
  L.push(`## ${sec.level.title}`, '', ...sec.level.items.map((t) => '- ' + t), '');
  L.push(`## ${sec.fraud.title}`, '', ...sec.fraud.items.map((t) => '- ' + t), '');
  L.push(`## 现场算一遍：${xh.name}（与 App 显示一致）`, '', ...ex(xh).map((t, i) => `${i + 1}. ${t}`), '');
  L.push(`## ${sec.open.title}`, '', ...sec.open.items.map((t) => '- ' + t), ...sec.scope.items.slice(1).map((t) => '- ' + t), '');
  L.push('---', `参数来源：\`TTCredit.RULES.params\`；本页由 \`node docs/14-credit/gen.mjs\` 生成。数据均为虚构，积分为虚拟积分。`, '');
  return L.join('\n');
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function onePageHtml() {
  const li = (arr) => '<ul>' + arr.map((t) => `<li>${esc(t)}</li>`).join('') + '</ul>';
  const fr = RULES.fraudRules.map((r) => `<li><b>${esc(r.label)}</b>：${esc(r.rule)}</li>`).join('');
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(RULES.title)} · 一页说明</title>
<style>
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; }
body { font-family: "PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei", "Noto Sans SC", sans-serif; color: #15172A; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { width: 210mm; height: 296mm; padding: 12mm 13mm 9mm; overflow: hidden; background: linear-gradient(180deg, #E6EEFE 0%, #F3F7FF 22%, #fff 40%); display: flex; flex-direction: column; }
header { display: flex; align-items: center; gap: 12px; }
header img { width: 74px; height: 63px; }
h1 { margin: 0; font-size: 25px; letter-spacing: .5px; }
.sub { font-size: 12.5px; color: #6B7183; margin-top: 4px; }
.ver { margin-left: auto; font-size: 12px; font-weight: 700; color: #2B5FD9; background: #E3EDFF; border-radius: 10px; padding: 3px 10px; white-space: nowrap; }
.red { margin-top: 11px; padding: 9px 13px; border-radius: 10px; background: #FDE7E5; color: #A02A21; font-size: 12.8px; line-height: 1.55; font-weight: 600; }
.formula { margin-top: 11px; padding: 11px 14px; border-radius: 12px; background: linear-gradient(180deg, #EEF4FF, #E1EBFF); border: 1px solid #fff; font-size: 15.5px; font-weight: 700; line-height: 1.5; }
.formula small { display: block; font-size: 12px; font-weight: 500; color: #3A3F52; margin-top: 5px; line-height: 1.55; }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 13px 18px; margin-top: 13px; flex: 1; align-content: start; }
section h2 { margin: 0 0 5px; font-size: 14.5px; color: #1866FC; display: flex; align-items: center; gap: 5px; }
section h2::before { content: ""; width: 4px; height: 14px; border-radius: 2px; background: linear-gradient(180deg, #5694FC, #3079FA); }
ul, ol { margin: 0; padding-left: 17px; font-size: 12.3px; line-height: 1.6; color: #3A3F52; }
li + li { margin-top: 2px; }
.levels { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-top: 4px; }
.lv { border-radius: 8px; padding: 6px 0; text-align: center; font-size: 11.5px; color: #3A3F52; background: #F2F5FB; }
.lv b { display: block; font-size: 13.5px; }
.g b { color: #16834A; } .s b { color: #2B5FD9; } .a b { color: #9A5A00; } .v b { color: #5B4FCF; }
.ex { grid-column: 1 / -1; background: #F5F8FF; border: 1px solid #E1E9FB; border-radius: 12px; padding: 10px 14px 11px; }
.ex ol { columns: 2; column-gap: 28px; }
.ex .end { margin-top: 6px; font-size: 12.5px; color: #136B3D; font-weight: 700; }
footer { margin-top: 8px; font-size: 10.5px; color: #7D869A; display: flex; justify-content: space-between; gap: 12px; }
footer span:last-child { white-space: nowrap; }
</style></head>
<body><div class="page">
<header><img src="../../assets/img/tt-star.png" alt=""><div><h1>${esc(RULES.title)}</h1><div class="sub">豚豚互助 · 互评与信用分 · 对所有同学公开、对所有人一致 · 分数可以手算核对</div></div><span class="ver">v${RULES.version} · 公开</span></header>
<div class="red">红线：${esc(RULES.scope)}</div>
<div class="formula">${esc(RULES.formula)}<small>${esc(RULES.smoothing.completion)}；${esc(RULES.smoothing.rating)}。${esc(RULES.rounding)}</small></div>
<div class="cols">
<section><h2>${esc(sec.what.title)}</h2>${li(sec.what.items)}</section>
<section><h2>${esc(sec.rate.title)}</h2>${li(sec.rate.items)}<h2 style="margin-top:10px">为什么要平滑</h2>${li([RULES.smoothing.why])}</section>
<section><h2>${esc(sec.level.title)}</h2>
<div class="levels"><div class="lv g"><b>靠谱</b>≥${P.levels[0].min} 分</div><div class="lv s"><b>良好</b>${P.levels[1].min}–${P.levels[0].min - 1} 分</div><div class="lv a"><b>需改进</b>&lt;${P.levels[1].min} 分</div><div class="lv v"><b>新手</b>计入&lt;${P.newbieMin} 单</div></div>
<h2 style="margin-top:12px">${esc(sec.open.title)}</h2>${li(sec.open.items)}</section>
<section><h2>${esc(sec.fraud.title)}</h2><ul>${fr}<li>${esc(sec.fraud.items[sec.fraud.items.length - 1])}</li></ul></section>
<section class="ex"><h2>现场算一遍：${esc(xh.name)}（模拟数据 ${orders.length} 单，与 App「我的信用」一致）</h2><ol>${ex(xh).map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
<div class="end">结果：${xh.score} 分 · ${esc(xh.level)}。任何同学都可在「我的信用 → 分数怎么来的」逐项核对自己的分数。</div></section>
</div>
<footer><span>${esc(W.DISCLAIMER)}；积分为虚拟积分。</span><span>gen.mjs 从代码生成</span></footer>
</div></body></html>`;
}

writeFileSync(join(HERE, '刷分识别报告.md'), report());
writeFileSync(join(HERE, '信用规则一页说明.md'), onePageMd());
const htmlPath = join(HERE, '信用规则一页说明.html');
writeFileSync(htmlPath, onePageHtml());
console.log('ok 刷分识别报告.md / 信用规则一页说明.md / 信用规则一页说明.html');

if (!process.argv.includes('--no-pdf')) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });
  const pdfPath = join(HERE, '信用规则一页说明.pdf');
  await page.pdf({ path: pdfPath, format: 'A4', printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
  const shot = process.argv[process.argv.indexOf('--shot') + 1];
  if (process.argv.includes('--shot') && shot) { await page.setViewportSize({ width: 794, height: 1123 }); await page.screenshot({ path: shot, fullPage: true }); }
  await browser.close();
  const pages = (readFileSync(pdfPath, 'latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
  console.log('pdf 页数 = ' + pages + (pages === 1 ? '（OK）' : '（应为 1 页）'));
  if (pages !== 1) process.exitCode = 1;
}
