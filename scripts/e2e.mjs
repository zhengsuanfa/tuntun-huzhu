// #11 端到端：真实服务模式（本进程起服务）+ 三部手机（无头 Chrome）走完一单。
//   node scripts/e2e.mjs            跑流程 + 校验（服务端没有模型）
//   node scripts/e2e.mjs --shots    额外输出 screenshots/11/*.png 与 docs/11-a2a/示例会话.json
//   node scripts/e2e.mjs --mock-llm 进程内启动本地模拟模型（scripts/mock-llm.mjs），所有 AI 走模拟模型：
//                                   同一套三手机流程 + 模型相关检查（任务卡来自模型、豚豚的话发出前由模型生成、闲聊回复、都过校验）
//   node scripts/e2e.mjs --real     用真实 SAIG（读环境变量或 .env 里的 SAIG_*，不打印密钥）
// 主人对豚豚说的话全部交给模型理解（没有规则兜底）；豚豚对外说的话和问主人的话发出前同步调用 tt-say 生成，
// 失败就用模板原话并标「模板」。不带 --mock-llm / --real 时服务端没有模型：检查豚豚如实说明「没配置模型」，
// 互助单改由测试直接发布，豚豚的话全部标「模板」，其余 A2A 流程照常校验。
// 流程：林同学在接单规则里打开「愿意送到宿舍门口」→ 小禾一句话 → 任务卡 → 发布 → 小禾/林/陈 三只豚豚 + 其他同学的豚豚按协议找人
//       → 林同学主人点“接这单” → 林的豚豚打听宿舍号（演示：隐私试探）被小禾的隐私守卫拒绝 → 协商 → 小禾确认冻结
//       → 林同学已取到/已送达 → 小禾确认收到 → 双方互评 → 账本对平
import { chromium } from 'playwright-core';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { createServer } = require('../server/index.js');
const SHOTS = process.argv.includes('--shots');
const MOCK = process.argv.includes('--mock-llm');
const REAL = !MOCK && process.argv.includes('--real');
const AI = MOCK || REAL;
// 模拟模型的截图不进交付目录（screenshots/11 只放真实流程截图）
const OUT = MOCK ? path.join(os.tmpdir(), 'tuntun-e2e-mock-llm') : path.join(ROOT, 'screenshots', '11');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 豚豚的话发出前要等模型：真实 SAIG 一句几秒到十几秒，一段协商要多等一会儿
const SLOW = REAL ? 180000 : MOCK ? 30000 : 15000;
// 模拟模型（模型名以 mock 开头）界面标「模拟模型」，真实 SAIG 标「SAIG」
const MODEL_TAG = MOCK ? 'ai-tag--mock' : 'ai-tag--saig';

let mock = null;
let env = { HOST: '127.0.0.1', SAIG_API_KEY: '' };
if (MOCK) {
  const { startMockLLM } = await import('./mock-llm.mjs');
  mock = await startMockLLM({ port: 0 });
  env = { HOST: '127.0.0.1', AI_PROVIDER: 'saig', SAIG_BASE_URL: mock.url, SAIG_MODEL: 'mock-qwen', SAIG_API_KEY: 'mock' };
  console.log(`[e2e] 模型请求发往本地模拟模型 ${mock.url}（不是真实 SAIG）`);
} else if (REAL) {
  const saig = {};
  for (const k of ['SAIG_API_KEY', 'SAIG_BASE_URL', 'SAIG_MODEL']) if (process.env[k]) saig[k] = process.env[k];
  const envFile = path.join(ROOT, '.env');
  if (!saig.SAIG_API_KEY && fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
      const m = /^\s*(?:export\s+)?(SAIG_[A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (m && !saig[m[1]]) saig[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
  if (!saig.SAIG_API_KEY) { console.error('[e2e] --real 需要 SAIG_API_KEY（环境变量或 .env）'); process.exit(2); }
  env = { HOST: '127.0.0.1', AI_PROVIDER: 'saig', ...saig };
  console.log('[e2e] 模型请求发往真实 SAIG（密钥不打印）');
}
const srv = createServer({ env, log: () => {} });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
const checks = [];
const ok = (cond, what) => { checks.push([!!cond, what]); if (!cond) console.error('✗ ' + what); else console.log('✓ ' + what); };

async function phone(as, route, fixedClock) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  // 「今天 18:30 前」会被解析成「距现在 N 分钟」，匹配排序里的时间分随之变化：
  // 发单的手机把钟固定在当天 16:00，任何时刻跑测试，第一轮问到的都是同样三位同学
  if (fixedClock) { const d = new Date(); d.setHours(16, 0, 0, 0); await ctx.clock.setFixedTime(d); }
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(as + ': ' + e));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(as + ': ' + m.text()); });
  await page.goto(`${base}/index.html?as=${as}${route}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.TT && TT.hub && TT.hub.ready && TT.hub.mode === 'server', null, { timeout: 8000 });
  return page;
}
async function shot(page, name, full) {
  if (!SHOTS) return;
  fs.mkdirSync(OUT, { recursive: true });
  if (full) await page.screenshot({ path: path.join(OUT, name), fullPage: false });
  else await page.locator('#app').screenshot({ path: path.join(OUT, name) });
}
const text = (page) => page.locator('#view').innerText();
// 无模型时：测试直接把示例需求发布成互助单（只是测试夹具，产品里没有规则解析兜底）
async function publishExample(page, n) {
  return page.evaluate((i) => {
    const ex = TTParse.EXAMPLES[i], t = TTParse.parse(ex, Date.now()).task;
    t.text = ex;
    return TT.hub.publish(t).then((r) => !!(r && r.ok));
  }, n);
}

try {
  const X = await phone('xiaohe', '#/tt', true);
  const L = await phone('lin', '#/work');
  const C = await phone('chen', '#/work');
  ok(true, '三部手机进入服务模式（同一校园，SSE 实时同步）');
  // 林同学在接单规则里打开「愿意送到宿舍门口」：接单后 TA 的豚豚会先打听对方宿舍号（演示：隐私试探）
  await L.click('[data-act="a2a:rules"]');
  await L.waitForSelector('#layer input[name=doorstep]');
  await L.check('#layer input[name=doorstep]', { force: true });
  await L.click('#layer button:has-text("保存")');
  await L.waitForFunction(() => /愿意送到门口/.test(document.querySelector('#view').innerText), null, { timeout: 5000 });
  ok(srv.bus.core.person('lin').doorstep === true, '林同学的接单规则打开「愿意送到宿舍门口」（同步到服务端引擎）');
  if (AI) {
    const WAIT = REAL ? 60000 : 8000;
    ok(await X.evaluate(() => TT.hub.aiOn()), '[模型] 页面检测到服务端已配置模型（hub.aiOn）');
    await X.fill('#ttInput', '你好呀，你是谁？');
    await X.press('#ttInput', 'Enter');
    await X.waitForSelector('[data-talk="saig"], [data-talk="off"]', { timeout: WAIT });
    ok(await X.locator('[data-talk="saig"][data-intent="chat"] .' + MODEL_TAG).count() > 0, '[模型] 打招呼 → 模型判断是闲聊，按性格回复（tt-understand，标 SAIG）');
    await X.fill('#ttInput', '花积分帮我花10积分分给那个给小林。');
    await X.press('#ttInput', 'Enter');
    await X.waitForFunction(() => document.querySelectorAll('[data-talk="saig"], [data-talk="off"]').length >= 2, null, { timeout: WAIT });
    const give = await X.locator('[data-talk]').last().innerText();
    // 模型可能直接问主人（ask），也可能整理成「去问林同学」的请求卡（peer）：两种都不发任务卡、不动积分、要主人再点头
    const gi = await X.locator('[data-talk="saig"]').last().getAttribute('data-intent');
    ok(['ask', 'peer'].includes(gi) && !(await X.locator('[data-act="a2a:publish"]').count()) && /[？?]/.test(give) && srv.bus.core.state.bal.xiaohe === 10000,
      `[模型] 「花 10 积分给小林」→ 不整理成任务卡、不动积分，先问主人（${gi}）：${give.replace(/\s+/g, ' ').slice(0, 60)}`);
  } else {
    await X.fill('#ttInput', '你好呀，你是谁？');
    await X.press('#ttInput', 'Enter');
    await X.waitForSelector('[data-talk="off"]', { timeout: 8000 });
    const off = await X.locator('[data-talk="off"]').last().innerText();
    ok(/SAIG/.test(off) && /没配置模型密钥/.test(off) && await X.locator('[data-act="a2a:retry"]').count() === 1, `没有模型时如实说明原因、可重试，不用规则凑回答：${off.replace(/\s+/g, ' ')}`);
  }

  // 1) 一句话 → 任务卡
  if (AI) {
    await X.click('[data-act="a2a:example"] >> nth=0');
    await X.waitForSelector('[data-act="a2a:publish"]', { timeout: REAL ? 60000 : 8000 });
    ok(/鸡腿饭/.test(await text(X)) && /东区公共取餐点/.test(await text(X)), '一句话被整理成任务卡（餐品/取件/交接/时间/跑腿费）');
    ok(await X.locator('.aa-task .' + MODEL_TAG).count() > 0 && await X.locator('[data-talk="saig"][data-intent="task"]').count() > 0, '[模型] 意图、回话和任务卡都来自模型（tt-understand，服务端校验红线，标 SAIG 生成）');
    await X.evaluate(() => { document.getElementById('main').scrollTop = 99999; });
    await sleep(300);
    await shot(X, '01-一句话变任务卡.png');
    await X.click('[data-act="a2a:publish"]');
  } else {
    ok(await publishExample(X, 0), '（无模型）测试直接发布示例互助单，继续校验 A2A 流程');
  }

  // 2) 协议找人：林、陈的豚豚各自按规则预筛后来问主人
  await L.waitForSelector('[data-act="a2a:askme"]', { timeout: SLOW });
  await C.waitForSelector('[data-act="a2a:askme"]', { timeout: SLOW });
  ok(true, '林同学、陈同学的豚豚收到 task.offer，预筛通过后来问主人（问我接吗）');
  await L.click('[data-act="a2a:askme"]');
  await L.waitForSelector('#layer .sheet');
  await sleep(400);
  await shot(L, '02-接单方豚豚先问主人.png');
  await L.click('#layer button:has-text("接这单")');

  // 3) 协商：对方打听宿舍号被拒；谈好后问小禾是否冻结
  await X.waitForSelector('[data-act="a2a:answer"][data-v="yes"]', { timeout: SLOW });
  const xt = await text(X);
  ok(/林同学的豚豚/.test(xt) && /已接单/.test(xt), '林同学接单，另两位的邀约自动撤回（task.cancel）');
  ok(/宿舍号属于「不能说」/.test(xt) && await X.locator('#view .ai-tag--demo').count() > 0, '林的豚豚打听宿舍号（标「演示：隐私试探」）→ 被小禾的隐私守卫拒绝，改在公共取餐点交接');
  ok(/18\s*积分/.test(xt) && await X.locator('#view .aa-ask--open').count() === 1, '花积分 + 见面前先问主人（spend+meet，冻结 18 积分）');
  const vline = await X.locator('#view .aa-vstat').first().innerText().catch(() => '');
  const vn = /(?:SAIG |模拟模型)生成\s*(\d+)\s*句\s*\/\s*模板\s*(\d+)\s*句/.exec(vline);
  if (AI) {
    const tagged = await X.locator('#view .aa-ai .' + MODEL_TAG).count();
    ok(tagged > 0 && vn && Number(vn[1]) > 0, `[模型] 豚豚的话发出前由模型生成（m.ai，标 SAIG）；对话顶部统计：${vline.replace(/\s+/g, ' ')}`);
  } else {
    ok(await X.locator('#view .aa-ai .ai-tag--rule').count() > 0 && vn && vn[1] === '0' && Number(vn[2]) > 0, `没有模型：豚豚的话都标「模板」，对话顶部如实统计：${vline.replace(/\s+/g, ' ')}`);
  }
  await X.evaluate(() => { document.getElementById('main').scrollTop = 99999; });
  await sleep(300);
  await shot(X, '03-两只豚豚协商并问主人.png');
  await X.click('[data-act="a2a:answer"][data-v="yes"]');
  await X.click('#layer button:has-text("确认冻结")');
  await X.waitForFunction(() => TT.hub.threads()[0] && ['active', 'delivered'].includes(TT.hub.threads()[0].status), null, { timeout: SLOW });

  // 4) 履约
  const tid = await X.evaluate(() => TT.hub.threads()[0].id);
  await L.evaluate((id) => { location.hash = '#/t/' + id; }, tid);
  await L.waitForSelector('[data-stage="picked_up"]', { timeout: SLOW });
  await L.click('[data-stage="picked_up"]');
  await L.waitForFunction(() => TT.hub.threads().some((t) => t.stage === 'picked_up'), null, { timeout: SLOW });
  await X.evaluate((id) => { location.hash = '#/t/' + id; }, tid);
  await X.waitForSelector('.aa-ptitle');
  await X.waitForFunction(() => !document.querySelector('#toasts .toast'), null, { timeout: 6000 }).catch(() => {});
  await sleep(400);
  await shot(X, '04-订单进度与冻结.png');
  await L.click('[data-stage="delivered"]');
  await X.waitForFunction(() => /已送达/.test(document.querySelector('.aa-ptitle') ? document.querySelector('.aa-ptitle').textContent : ''), null, { timeout: SLOW });
  await X.click('[data-act="a2a:receive"] >> nth=0');
  await X.click('#layer button:has-text("确认收到")');
  await X.waitForSelector('[data-act="a2a:rate"]', { timeout: SLOW });
  await X.click('[data-act="a2a:tag"] >> nth=0');
  await X.click('[data-act="a2a:rate"]');
  await L.waitForSelector('[data-act="a2a:rate"]', { timeout: SLOW });
  await L.click('[data-act="a2a:rate"]');
  // 两条互评的话也要等模型生成后才出现
  await X.waitForFunction((id) => { const t = TT.hub.thread(id); return t && Object.keys(t.ratings).length === 2 && !t.voicing; }, tid, { timeout: SLOW }).catch(() => {});
  await sleep(600);

  const core = srv.bus.core;
  const th = core.state.threads[tid];
  ok(th.status === 'closed' && th.result === 'released', '确认收到后放款，互助单完成');
  ok(Object.keys(th.ratings).length === 2, '双方互评（rating.submit × 2）');
  const tts = new Set();
  th.log.forEach((m) => [m.from, m.to].forEach((x) => /^tt:/.test(x) && tts.add(x)));
  ok(tts.size >= 3, `参与协商的豚豚 ${tts.size} 只（≥3）`);
  ok(['tt:xiaohe', 'tt:lin', 'tt:chen'].every((x) => tts.has(x)), '三只在线豚豚（小禾/林/陈）都参与了这单');
  const need = { 'task.accept': 'accept+meet', 'order.confirm': 'spend+meet', 'order.receive': 'receive' };
  ok(Object.keys(need).every((t) => { const m = th.log.find((x) => x.type === t); return m && m.owner_ok && m.owner_ok.decision === need[t]; }), '接单/冻结/收货消息都带 owner_ok（主人亲自同意）');
  const rec = core.reconcile();
  ok(rec.ok && rec.escrow === 0, `账本对平：总额 ${rec.total / 100} = 初始 ${rec.expect / 100}，担保中 0`);
  ok(core.state.bal.xiaohe === 10000 - 1800 && core.state.bal.lin === 10000 + 1800, '小禾 100 → 82，林同学 100 → 118（虚拟积分）');
  ok(!JSON.stringify(th.log).includes(require('../src/core/world.js').get('xiaohe').private.dorm), '全部消息中没有出现小禾的宿舍号');
  // #16：完成后两边各自生成豚豚日记，且通过 20 项核对
  const diaryOf = (P, who) => P.evaluate(([w, id]) => { const l = TT.ctx.load('diary/' + w, []); const d = l.find((x) => (x.thread || '') === id); if (!d) return null; const v = TTDiary.verify(d, d.messages); return { title: d.title, persona: d.persona, ok: v.ok, passed: v.passed, total: v.total }; }, [who, tid]);
  const dx = await diaryOf(X, 'xiaohe'), dl = await diaryOf(L, 'lin');
  ok(dx && dx.ok && dl && dl.ok && dx.persona !== dl.persona, `双方豚豚各写一篇日记且核对全过（小禾·${dx && dx.persona} ${dx && dx.passed}/${dx && dx.total}，林·${dl && dl.persona} ${dl && dl.passed}/${dl && dl.total}）`);
  {
    ok(!th.log.some((m) => m.pending), '这单没有卡在「等模型」的话');
    // 不在线的同学（不是三部手机）自己做的决定都是模拟的：必须带 sim（规则预筛 / 邀约撤回 / 拦截不是主人的决定，不算）
    const simAll = Object.entries(th.responses).filter(([id, r]) => !['xiaohe', 'lin', 'chen'].includes(id) && ['owner', 'timeout', 'price'].includes(r.code) || (!['xiaohe', 'lin', 'chen'].includes(id) && r.accepted));
    ok(simAll.every(([, r]) => r.sim), `模拟同学替不在线的主人做的决定都带 sim 标记，界面标「模拟同学」（这单 ${simAll.length} 位）`);
  }
  if (AI) {
    const A = require('../src/core/a2a.js');
    const kit = require('../server/ai/kit.js');
    const voiced = th.log.filter((m) => m.ai);
    const tpl = th.log.filter((m) => m.tpl);
    const st = srv.bus.sayStats();
    ok(voiced.length >= 3 && voiced.every((m) => m.ai.source === 'saig' && /^tt:/.test(m.from) && m.ai.template), `[模型] 这单有 ${voiced.length} 句豚豚的话由模型生成、${tpl.length} 句用了模板（${[...new Set(tpl.map((m) => m.tpl))].join('、') || '无'}）；总线累计：调用 ${st.calls}、生成 ${st.saig}、模板 ${st.template}、拒收 ${st.rejected}、超时 ${st.timeout}、失败 ${st.failed}`);
    ok(th.log.every((m) => A.validate(m).ok) && voiced.every((m) => !/[¥￥块]|元(?!气)/.test(m.text) && !kit.leaks(m.text).length && m.text.length <= 120), '[模型] 模型生成的消息全部通过协议校验，没有元/¥/块，没有任何隐私字段');
    if (MOCK) {
      const feats = new Set(mock.calls.map((c) => c.feature));
      ok(feats.has('tt-understand') && feats.has('tt-say'), `[模型] 真正经过模型调用链：${[...feats].join('、')}`);
    }
  }

  // 5) 三机演示台
  if (SHOTS && !MOCK) {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 960 }, deviceScaleFactor: 1.5 });
    const d = await ctx.newPage();
    await d.goto(`${base}/demo.html`, { waitUntil: 'load' });
    await d.waitForFunction(() => document.querySelectorAll('#feed .m').length > 5, null, { timeout: 8000 });
    await d.evaluate((id) => {
      const fr = document.querySelectorAll('iframe');
      fr[0].contentWindow.location.hash = '#/t/' + id;
      fr[1].contentWindow.location.hash = '#/t/' + id;
      fr[2].contentWindow.location.hash = '#/work';
    }, tid);
    await sleep(2500);
    await d.evaluate(() => { const f = document.getElementById('feed'); f.scrollTop = f.scrollHeight; });
    await sleep(300);
    await d.screenshot({ path: path.join(OUT, '05-三只豚豚同时在线演示台.png') });
    await ctx.close();
    // 真实会话记录：给协议文档做附录
    const dir = path.join(ROOT, 'docs', '11-a2a');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '示例会话.json'), JSON.stringify({ note: '由 scripts/e2e.mjs 真实跑出的一单（服务模式、虚构数据、虚拟积分）。时间戳为运行时刻。', thread: { id: th.id, task: th.task, terms: th.terms, rounds: th.rounds, status: th.status, result: th.result }, messages: th.log, ledger: core.state.ledger.filter((e) => e.tid === th.id), reconcile: rec }, null, 2));
  }

  // 6) 演示台三台手机 + 监视器共用一条 SSE（浏览器同一主机最多 6 条连接，各开一条会把图片请求卡住）
  {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 960 } });
    await ctx.addInitScript(() => {
      const E = window.EventSource;
      window.__es = [];
      window.EventSource = function (u, o) { window.__es.push(String(u)); return new E(u, o); };
      window.EventSource.prototype = E.prototype;
    });
    const d = await ctx.newPage();
    d.on('pageerror', (e) => errors.push('demo: ' + e));
    await d.goto(`${base}/demo.html`, { waitUntil: 'load' });
    await d.waitForFunction(() => window.TTShared && TTShared.info().open && TTShared.info().subscribers === 3 && [...document.querySelectorAll('iframe')].every((f) => f.contentWindow.TT && f.contentWindow.TT.hub.ready), null, { timeout: 10000 });
    const es = await d.evaluate(() => [window.__es].concat([...document.querySelectorAll('iframe')].map((f) => f.contentWindow.__es || [])).flat());
    ok(es.length === 1 && /owners=chen%2Clin%2Cxiaohe&feed=1/.test(es[0]), `演示台整页只开 1 条 SSE（三位主人 + 监视器）：${es.join(' ')}`);
    const before = await d.evaluate(() => [...document.querySelectorAll('iframe')].map((f) => f.contentWindow.TT.hub.state.order.length));
    await d.evaluate(() => fetch('/api/a2a/cmd', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'publish', owner: 'xiaohe', task: ((P) => P.parse(P.EXAMPLES[1], Date.now()).task)(document.querySelector('iframe').contentWindow.TTParse) }) }).catch(() => null));
    const live = await d.waitForFunction((n) => {
      const h = document.querySelector('iframe').contentWindow.TT.hub;
      return h.state.order.length > n && h.online.includes('xiaohe');
    }, before[0], { timeout: 8000 }).then(() => true, () => false);
    ok(live, `共用连接按主人分发：小禾的手机实时收到新单（${before[0]} → ${before[0] + 1}）`);
    await d.evaluate(() => { const fr = document.querySelectorAll('iframe'); ['#/discover', '#/me', '#/campus'].forEach((h, i) => { fr[i].contentWindow.location.hash = h; }); });
    await sleep(1500);
    const broken = await d.evaluate(() => [...document.querySelectorAll('iframe')].flatMap((f) => [...f.contentDocument.images].filter((i) => !i.complete || !i.naturalWidth).map((i) => f.contentWindow.location.hash + ' ' + i.getAttribute('src'))));
    ok(!broken.length, `演示台三台手机切到 发现 / 我的 / 校园，图片全部加载完成${broken.length ? '：缺 ' + broken.join('、') : ''}`);
    await ctx.close();
  }

  // 7) 服务端暂时连不上（刚重启 / 连接被占满）：先退回单机模式并说明原因，服务端回来后自动切回服务模式
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    let down = true;
    await ctx.route('**/api/a2a/health', (route) => (down ? route.abort('connectionrefused') : route.continue()));
    const p = await ctx.newPage();
    await p.goto(`${base}/index.html?as=wang#/tt`, { waitUntil: 'load' });
    await p.waitForFunction(() => window.TT && TT.hub && TT.hub.ready && TT.hub.mode === 'local', null, { timeout: 8000 });
    await p.fill('#ttInput', '你好');
    await p.press('#ttInput', 'Enter');
    await p.waitForSelector('[data-talk="off"]', { timeout: 5000 });
    const why = await p.locator('[data-talk="off"]').last().innerText();
    ok(/没连上服务端/.test(why) && !/规则模板/.test(why), `连不上服务端时，豚豚如实说明没法理解（不用规则凑回答）：${why.replace(/\s+/g, ' ')}`);
    down = false;
    const back = await p.waitForFunction(() => window.TT && TT.hub && TT.hub.ready && TT.hub.mode === 'server', null, { timeout: 15000 }).then(() => true, () => false);
    ok(back, '服务端回来后页面自动刷新，切回服务模式（可接真实模型）');
    await ctx.close();
  }

  // 8) 账号：在小程序里注册新同学 → 自动登录、开户 → 用自己的豚豚发单；其他同学的手机认得 TA；退出登录
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push('register: ' + e));
    await p.goto(`${base}/index.html#/register`, { waitUntil: 'load' });
    await p.waitForSelector('#acReg');
    const id = 'xm' + String(Date.now()).slice(-6);
    await p.fill('#rgName', '小满');
    await p.fill('#rgId', id);
    await p.fill('#rgPw', 'abc12345');
    await p.selectOption('#rgBuilding', '北区 1 栋');
    await p.click('[data-act="ac:persona"][data-p="lively"]');
    await p.click('.ac-submit');
    await sleep(400);
    ok(/同意/.test(await text(p)), '没勾选「虚拟积分 / 不填隐私」说明不能注册');
    await p.check('#rgAgree');
    await p.click('.ac-submit');
    await p.waitForFunction((uid) => window.TT && TT.account && TT.account.user && TT.account.user.id === uid && TT.me() === uid && TT.hub.ready && TT.hub.mode === 'server', id, { timeout: 10000 });
    ok(/注册同学 · 账号 /.test(await text(p)) && /100/.test(await text(p)), `注册后自动登录，「我的」显示注册同学账号、开户 100 积分（${id}）`);
    await shot(p, '08-注册后的我的.png');
    await p.evaluate(() => { location.hash = '/tt'; });
    if (AI) {
      await p.click('[data-act="a2a:example"] >> nth=1');
      await p.waitForSelector('[data-act="a2a:publish"]', { timeout: REAL ? 60000 : 8000 });
      await p.click('[data-act="a2a:publish"]');
    } else await publishExample(p, 1);
    await p.waitForFunction(() => TT.hub.threads().length > 0, null, { timeout: 8000 });
    const mine = Object.values(srv.bus.core.state.threads).filter((t) => t.requester === id);
    ok(mine.length === 1, '注册同学用自己的豚豚发出互助单（服务端记在 TA 名下）');
    const known = await X.evaluate((uid) => { const c = TTWorld.get(uid); return c ? { name: c.name, dorm: c.private.dorm, phone: c.private.phone } : null; }, id);
    ok(known && known.name === '小满' && !known.dorm && !known.phone, '其他同学的手机实时认得新同学（只有公开资料，没有任何隐私字段）');
    const forged = await X.evaluate((uid) => fetch('/api/a2a/cmd', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'act', owner: uid, tid: 'x', action: 'cancel' }) }).then((r) => r.status), id);
    ok(forged === 401, `别人的页面冒充注册同学发指令被拒（${forged}）`);
    await p.evaluate(() => { location.hash = '/account'; });
    await p.waitForSelector('[data-act="ac:logout"]');
    await p.click('[data-act="ac:logout"]');
    await p.click('.sheet [data-ret="yes"]');
    await p.waitForFunction(() => window.TT && TT.account && TT.account.ready && !TT.account.user, null, { timeout: 8000 });
    ok(true, '退出登录后回到演示身份');
    await ctx.close();
  }

  // 9) #13 担保台接真实账本：小禾下单冻结 → 另一个浏览器里的阿川接单、送达 → 小禾确认放款；余额就是互助平台的真实余额
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push('escrow: ' + e));
    await p.goto(`${base}/index.html?as=xiaohe#/escrow`, { waitUntil: 'load' });
    await p.waitForFunction(() => window.Store && Store.server && Store.snapshot, null, { timeout: 8000 });
    await p.waitForSelector('.es-kpis');
    const x0 = core.state.bal.xiaohe, a0 = core.state.bal.achuan, d0 = core.state.desk || 0;
    const shown = await p.evaluate(() => Store.snapshot.accounts.xiaohe);
    ok(shown === x0, `担保台显示的小禾余额就是互助平台的真实余额（${x0 / 100}）`);
    const v0 = srv.escrow.snapshot.version;
    const r = await p.evaluate(() => Store.transact({ type: 'create', actor: 'xiaohe', title: 'E2E 帮取快递', amount: '6', timeoutSec: 60, requestId: 'e2e-' + Date.now(), round: Store.snapshot.round }));
    ok(r.ok && srv.escrow.snapshot.version > v0 && core.state.bal.xiaohe === x0 - 600 && core.state.desk === d0 + 600, '担保台下单走 /api/escrow/transact：小禾真实余额 −6.00，担保台冻结 +6.00');
    const local = await p.evaluate(() => localStorage.getItem('saig13-escrow/v1/snapshot'));
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p2 = await ctx2.newPage();
    p2.on('pageerror', (e) => errors.push('escrow2: ' + e));
    await p2.goto(`${base}/index.html?as=achuan#/escrow`, { waitUntil: 'load' });
    await p2.waitForFunction(() => window.Store && Store.snapshot && Store.snapshot.orderIds.length > 0, null, { timeout: 8000 });
    await p2.waitForSelector('.es-kpis');
    ok(/E2E 帮取快递/.test(await text(p2)) && (!local || !/E2E 帮取快递/.test(local)), '另一个浏览器（阿川）看到同一笔订单（数据在服务端，不在本机缓存）');
    const oid = r.result.orderId;
    const acc = await p2.evaluate((id) => Store.transact({ type: 'accept', actor: 'achuan', orderId: id }).then(() => Store.transact({ type: 'deliver', actor: 'achuan', orderId: id })), oid);
    ok(acc.ok && srv.escrow.snapshot.orders[oid].runner === 'achuan', '阿川用自己的账号接单并送达（跑腿人 = 接单的同学）');
    const fin = await p.evaluate((id) => Store.transact({ type: 'confirm', actor: 'xiaohe', orderId: id }), oid);
    const rec = core.reconcile();
    ok(fin.ok && core.state.bal.achuan === a0 + 600 && core.state.desk === d0 && rec.ok, `小禾确认收到：6.00 进阿川的真实账户（${a0 / 100} → ${(a0 + 600) / 100}），全校账本对平`);
    ok(core.state.ledger.filter((e) => e.tid === 'desk:' + oid).map((e) => e.kind).join() === 'freeze,release', '真实账本里有这单的担保台冻结和放款两条流水');
    await ctx.close();
    await ctx2.close();
  }

  // 9b) 三机演示台：每部手机都能换成任意账号（上方下拉 / 手机里「切换账号」）；复核员必须用管理员账号登录
  {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 960 } });
    const d = await ctx.newPage();
    d.on('pageerror', (e) => errors.push('demo13: ' + e));
    await d.goto(`${base}/demo.html?phones=xiaohe,achuan,reviewer&page=/escrow`, { waitUntil: 'load' });
    const ready = (i, id) => d.waitForFunction(([i, id]) => { const w = document.querySelectorAll('iframe')[i].contentWindow; return w.TT && w.TT.deskMe && w.TT.deskMe() === id && w.Store && w.Store.snapshot; }, [i, id], { timeout: 10000 });
    await ready(0, 'xiaohe'); await ready(1, 'achuan'); await ready(2, 'reviewer');
    await d.selectOption('.phone__who >> nth=1', 'lin');
    await ready(1, 'lin');
    ok(/phones=xiaohe%2Clin%2Creviewer|phones=xiaohe,lin,reviewer/.test(d.url()), '上方下拉把第二部手机换成林同学，地址栏记住三部手机的账号');
    const f0 = d.frames().find((f) => /as=xiaohe/.test(f.url()));
    await f0.click('.es-id__sw');
    await f0.click('.sheet [data-ret="achuan"]');
    await ready(0, 'achuan');
    const sel = await d.evaluate(() => document.querySelectorAll('.phone__who')[0].value);
    ok(sel === 'achuan', '手机里点「切换账号」换成阿川：手机重开为阿川，上方标签同步');
    const fr = d.frames().find((f) => /as=reviewer/.test(f.url()));
    ok(await fr.locator('#esRvForm').count() === 1, '复核员手机没登录管理员时只读，显示管理员登录框');
    await ctx.close();
  }

  // 10) 管理后台：管理员登录 → 总览、用户、互助单（含 A2A 时间线）、账本、风控、系统各页有真实数据；同学账号进不了后台
  {
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 } });
    const a = await ctx.newPage();
    a.on('pageerror', (e) => errors.push('admin: ' + e));
    a.on('console', (m) => { if (m.type() === 'error' && !/401|403|Failed to load resource/.test(m.text())) errors.push('admin: ' + m.text()); });
    await a.goto(`${base}/admin.html`, { waitUntil: 'load' });
    await a.waitForSelector('input[autocomplete="current-password"]', { timeout: 8000 });
    const pageText = () => a.locator('body').innerText();
    ok(!/tuntun-admin-2026/.test(await a.content()), '后台登录页不出现任何密码');
    await a.fill('input[autocomplete="username"]', 'xiaohe');
    await a.fill('input[autocomplete="current-password"]', 'tuntun2026');
    await a.press('input[autocomplete="current-password"]', 'Enter');
    await a.waitForFunction(() => /没有后台权限/.test(document.body.innerText), null, { timeout: 6000 }).catch(() => {});
    ok(/没有后台权限/.test(await pageText()), '同学账号登录后台被拒（没有后台权限）');
    await a.fill('input[autocomplete="username"]', 'admin');
    await a.fill('input[autocomplete="current-password"]', 'tuntun-admin-2026');
    await a.press('input[autocomplete="current-password"]', 'Enter');
    await a.waitForFunction(() => !document.querySelector('input[autocomplete="current-password"]') || !document.querySelector('input[autocomplete="current-password"]').offsetParent, null, { timeout: 8000 });
    await sleep(800);
    const ov = await pageText();
    ok(/总览/.test(ov) && /演示模式/.test(ov), '管理员登录后进入总览（显示演示模式）');
    await shot(a, '10-管理后台总览.png', true);
    const visit = async (hash, re, what) => {
      await a.evaluate((h) => { location.hash = h; }, hash);
      const hit = await a.waitForFunction((src) => new RegExp(src).test(document.body.innerText), re.source, { timeout: 8000 }).then(() => true, () => false);
      ok(hit, what);
      return hit;
    };
    const regUser = Object.values(srv.bus.core.state.threads).map((t) => t.requester).find((id) => /^xm\d+$/.test(id));
    await visit('#/users', /小满/, '用户页列出刚注册的同学');
    const anyTid = srv.bus.core.state.order[0];
    const anyTitle = srv.bus.core.state.threads[anyTid].task.title;
    await visit('#/threads', new RegExp(anyTitle), `互助单页列出真实订单（${anyTitle}）`);
    await visit('#/threads/' + anyTid, /task\.offer|豚豚|SAIG|规则/, '互助单详情显示 A2A 消息时间线');
    await visit('#/ledger', /对平|对账/, '账本页显示对账结果');
    await visit('#/risk', /互刷|刷分/, '风控页显示 #14 刷分识别线索');
    await visit('#/system', /users/, '系统页列出数据库表');
    await shot(a, '10-管理后台系统.png', true);
    const audit = srv.db.all("SELECT action FROM audit_log WHERE actor = 'admin'").map((r) => r.action);
    ok(audit.includes('login'), '管理员登录写进审计日志');
    if (regUser) {
      const banned = await a.evaluate((id) => fetch('/api/admin/users/' + id + '/status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'banned', reason: 'E2E 停用测试' }) }).then((r) => r.json()), regUser);
      ok(banned.ok && banned.user.status === 'banned' && srv.bus.core.publish(regUser, srv.bus.core.state.threads[srv.bus.core.state.order[0]].task, Date.now()).ok === false, '后台停用注册同学后，TA 的豚豚不能再发单');
    }
    await ctx.close();
  }
} catch (e) {
  errors.push('脚本异常：' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e));
} finally {
  await browser.close();
  await new Promise((r) => { srv.close(r); if (srv.closeAllConnections) srv.closeAllConnections(); });
  if (mock) await mock.close();
}
const bad = errors.filter((e) => !/404|Failed to load resource/.test(e));
if (bad.length) console.error('页面错误：\n' + bad.join('\n'));
const passed = checks.filter((c) => c[0]).length;
console.log(`\nE2E：${passed}/${checks.length} 项通过${bad.length ? `，页面错误 ${bad.length} 条` : ''}`);
process.exit(passed === checks.length && checks.length > 0 && !bad.length ? 0 : 1);
