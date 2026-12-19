// 第 13 题演示视频（按评委评分表 7 段，控制在 4 分钟内）：
//   1 产品介绍 → 2 本地文件夹 → 3 前后端代码 → 4 Git 与 GitHub → 5 完整产品演示 → 6 突出亮点 → 7 AI 使用与引用
//   node scripts/video/q13.mjs              豆包语音合成 3.0 配音（.env 里 DOUBAO_TTS_*），输出 ../提交视频/SAIG-13-演示视频.mp4
//   node scripts/video/q13.mjs --preview    系统语音预览，只核对画面和节奏，输出到 ../提交视频/预览/
//   VIDEO_WORK_ROOT=<目录>                  中间文件（帧、配音缓存、临时数据库）放在 <目录>/tuntun-video-13，默认系统临时目录
// 真实服务端（临时数据库、真实账本）+ 真实 SAIG 模型 + 真实 Chrome 点击；三部手机是三个真实账号（小禾 / 阿川 / 管理员登录的复核员）。
// 讲到的每个数字都在录制时对照服务端真实账本核对，不一致就中止，不出片。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { openStudio, probe, thumbs, sleep, ROOT } from './studio.mjs';
import { createTTS, readEnv } from './tts.mjs';
import { titleSlide } from './slides.mjs';
import { folderPage, codePage, gitPage, listSlide } from './pages.mjs';

const require = createRequire(import.meta.url);
const { createServer } = require('../../server/index.js');
const E = require('../../src/core/escrow.js');
const PREVIEW = process.argv.includes('--preview');
const WORK = path.join(process.env.VIDEO_WORK_ROOT || os.tmpdir(), 'tuntun-video-13');
const OUT_DIR = path.join(ROOT, '..', '提交视频', PREVIEW ? '预览' : '');
const OUT = path.join(OUT_DIR, PREVIEW ? 'SAIG-13-演示视频-预览（系统语音）.mp4' : 'SAIG-13-演示视频.mp4');
const REPO = 'https://github.com/zhengsuanfa/tuntun-huzhu';
const DEMO = '/demo.html?phones=xiaohe,achuan,reviewer&page=/escrow';
const SENTENCE = '帮我从食堂带份午饭，跑腿费12积分，一分钟内要有人接';

const Q = {
  no: '13', product: '豚豚互助', title: '互助单担保结算（沙盒）', level: 'A', score: 80,
  bg: '同学之间小额互助，要让付钱的人放心、跑腿的人拿得到钱。本作品直接用平台上 24 位虚构同学的真实虚拟积分账户。',
  reqs: ['下单时冻结跑腿费，确认收到后放款', '超时没接单自动退回，有争议转人工', '每单有完整账目流水', '单笔和每日金额上限可设'],
  criteria: [['冻结、放款、退回、争议四种情况都跑通', 40], ['账目流水对得上', 25], ['单笔和每日金额上限可设', 15], ['说明完整', 20]],
  red: ['比赛中不接真实支付', '单笔上限 50（沙盒 50.00 积分硬上限）']
};
const SCORE = {
  four: ['冻结、放款、退回、争议四种情况都跑通', 40],
  ledger: ['账目流水对得上', 25],
  limit: ['单笔和每日金额上限可设', 15],
  docs: ['说明完整', 20]
};
const DOCS = ['docs/13-escrow/README.md', 'docs/13-escrow/一页说明.pdf', 'docs/13-escrow/状态流转图.svg', 'docs/13-escrow/现场演示.md', 'docs/13-escrow/自测记录.md'];

// ── 录制前核对：本地最新提交 = GitHub 公开仓库 main（直接问远端，不看本地缓存）──
const headFull = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
const remoteFull = (execFileSync('git', ['ls-remote', 'origin', 'refs/heads/main'], { cwd: ROOT, encoding: 'utf8', timeout: 30000 }).split(/\s+/)[0] || '').trim();
const SHORT = headFull.slice(0, 7);

// 讲稿：{显示|读法}，字幕显示前半，配音读后半
const N = {
  p1: '这是豚豚互助，参赛第 13 题：互助单担保结算。',
  p2: '下单冻结、收货放款、超时退回、争议转人工，全用虚拟积分，同学都是虚构的。',
  f1: '本地目录：前端页面在 {src/ui|src 下的 ui}，后端在 server，共享核心在 {src/core|src 下的 core}；数据库是一个 SQLite 文件，启动用 {npm start|npm start}。',
  c1: '前端函数 {act|act} 把动账按钮变成指令 POST 给后端；后端按登录会话定身份，交给 {transact|transact}，',
  c3: '在一个事务里算流水、记真实账本，失败整笔回滚。前端从不直连数据库。',
  g1: '本地 git log 最新提交 {' + SHORT + '|这一条}，已推送到 GitHub 公开仓库 main，两边一致。',
  m1: '完整演示：三部手机是三个真实账号，小禾下单，阿川接单，右边是复核员；每人开户 100 虚拟积分。',
  a1: '评分点一，四种情况。先是冻结：小禾预填一单，跑腿费 12 积分，接单时限 60 秒。',
  a3: '三条检查都通过，小禾点「下单并冻结」。',
  a4: '小禾 100 变 88，担保台冻结 12；阿川的手机上同时出现了这单。',
  a5: '阿川接单、标记送达，这两步只改状态，不动账。',
  a6: '放款：小禾确认收到，弹窗写明放款给阿川。',
  a7: '12 积分进了阿川的账户：小禾 88，阿川 112，担保台归零。',
  b1: '退回：小禾再下一单，8 积分、15 秒接单时限，这次谁都不接。',
  b2: '到期由服务端每秒自动结算，没有手动按钮；过了截止再接单会被拒绝。',
  b3: '15 秒一到，8 积分原路退回，小禾从 80 回到 88。',
  d1: '争议：小禾再下 15 积分，阿川接单后发起争议，积分继续冻结。',
  d2: '等待的同时，复核员用平台管理员账号登录；没登录时这部手机只能看。',
  d3: '复核员写理由，去向不预选，明确选择退回小禾，确认裁决。',
  d4: '15 积分原路退回，小禾回到 88，阿川还是 112。',
  k1: '评分点二，账目流水。本单账本两笔：冻结和退回，带前后余额和交易号，本单对平。',
  k2: '总账本对平：开户 2400，差额 0，7 条不变量全部通过，24 个账户逐笔重放一致。',
  l1: '评分点三，限额。单笔填 50.01 报错：沙盒硬上限 50，只能往下调。',
  l2: '改成单笔 40、每日 60，保存后回读生效，只改阿川自己的。',
  s1: '评分点四，说明完整：状态流转图画清四种结局；说明文档和一页说明 PDF 都在 docs 目录。',
  ai1: 'AI 声明：服务端调用 SAIG 的 {qwen4-max|千问 4 max} 做填单和争议整理，不能动积分；配音是豆包语音 3.0；项目由 Claude Code 辅助开发。谢谢评委。'
};

const checks = [];
function must(cond, what) { checks.push([!!cond, what]); console.log((cond ? '✓ ' : '✗ ') + what); if (!cond) throw new Error('核对失败：' + what); }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

must(remoteFull && remoteFull === headFull, `本地最新提交 ${SHORT} = GitHub 公开仓库 main 的最新提交（git ls-remote）`);
// 题面：评分标准与 guide.html 里第 13 题一致
{
  const g = fs.readFileSync(path.join(ROOT, 'guide.html'), 'utf8');
  const blk = g.slice(g.indexOf("id: '13'"), g.indexOf("shots:", g.indexOf("id: '13'")));
  const crit = Function('return ' + blk.match(/criteria: (\[\[.*?\]\]),/)[1])();
  const steps = [...blk.matchAll(/n: '\d+', text: '([^']+)'/g)].map((m) => m[1]);
  must(same(crit, Q.criteria) && same(steps, Q.reqs.slice(0, 3)) && /level: 'A', score: 80/.test(blk), '题目卡与 guide.html 第 13 题一致（A 级 80 分，4 项评分标准）');
}
must(DOCS.every((f) => fs.existsSync(path.join(ROOT, f))), '说明材料齐全：README、一页说明 PDF、状态流转图、现场演示、自测记录');
{
  const rep = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/13-escrow/e2e-report.json'), 'utf8'));
  must(rep.total === 83 && rep.failed === 0, `担保台真实浏览器走查 ${rep.total} 项全部通过（docs/13-escrow/e2e-report.json）`);
  const idx = fs.readFileSync(path.join(ROOT, 'server/index.js'), 'utf8');
  must(/escrowTick = setInterval\([\s\S]{0,300}?escrow\.tick\(\)[\s\S]{0,300}?\}, 1000\)/.test(idx), '服务端每秒自动结算担保台（server/index.js escrowTick 1000 ms）');
}

const env = readEnv();
const tts = createTTS({ preview: PREVIEW, cacheDir: path.join(WORK, 'tts'), env });
console.log(`配音：${tts.provider}${tts.api ? ' ' + tts.api : ''}（${tts.voice}）`);
await tts.prepare(Object.values(N));
console.log(`旁白合计 ${Object.values(N).reduce((s, l) => s + tts.get(l).dur, 0).toFixed(0)} 秒`);

// 真实服务端：临时数据库；管理员密码本次随机生成，只传给服务端和复核员手机的密码框，不打印、不落盘
const ADMIN_PW = crypto.randomBytes(12).toString('hex');
const srvEnv = { HOST: '127.0.0.1', TUNTUN_ADMIN_PASSWORD: ADMIN_PW };
for (const [k, v] of Object.entries(env)) if (/^(SAIG_|AI_)/.test(k)) srvEnv[k] = v;
fs.rmSync(path.join(WORK, 'db'), { recursive: true, force: true });
fs.mkdirSync(path.join(WORK, 'db'), { recursive: true });
const DB = path.join(WORK, 'db', 'tuntun.db');
const srv = createServer({ env: srvEnv, dbFile: DB, log: () => {} });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const hub = () => srv.bus.core;
must(srv.aiConfig && srv.aiConfig.configured, `服务端已接真实模型：${srv.aiConfig && srv.aiConfig.model}`);

// 业务真相：平台真实账本里的余额 + 担保台冻结（担保台对账与全校账本都对平才算）
const snap = (a = 'xiaohe', b = 'achuan') => {
  const v = srv.escrow.view(), r = E.reconcile(v), bal = hub().state.bal;
  return { bal: [E.fmt(bal[a]), E.fmt(bal[b]), E.fmt(hub().state.desk)], ok: r.ok && hub().reconcile().ok && r.totals.frozen === hub().state.desk };
};
const balIs = (exp, a, b) => { const s = snap(a, b); return s.ok && same(s.bal, exp); };
const ledgerOf = (oid) => hub().state.ledger.filter((e) => e.tid === 'desk:' + oid).map((e) => [e.kind, e.from, e.to, E.fmt(e.amount)]);
const order = (oid) => srv.escrow.view().orders[oid];
const oidOf = (f) => decodeURIComponent(f.url().split('#/escrow/o/')[1] || '');
const lim = (id) => { const l = E.limitsOf(srv.escrow.view(), id); return [E.fmt(l.perOrder), E.fmt(l.daily)]; };

// 前后端代码：按锚点找真实行号（文件改了也不会指错行）
const lineOf = (file, needle, from = 1) => {
  const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n');
  for (let i = from - 1; i < lines.length; i++) if (lines[i].includes(needle)) return i + 1;
  throw new Error(`${file} 里找不到「${needle}」`);
};
const FE = 'src/ui/pages/escrow.js', BE = 'server/escrow.js';
const feAct = lineOf(FE, 'function act(ctx, cmd, key, okMsg)'), feEnd = lineOf(FE, 'function announceSettled', feAct) - 1;
const feRound = lineOf(FE, 'cmd.round = s.round', feAct), feTx = lineOf(FE, 'S.transact(cmd).then', feAct), feErr = lineOf(FE, 'ctx.toast(res.error.message', feAct);
const beFn = lineOf(BE, 'function transact(cmd)'), beTx = lineOf(BE, 'const r = db.tx(', beFn), beApply = lineOf(BE, 'res = E.apply(cur, cmd, now())', beFn);
const bePersist = lineOf(BE, 'persist(res.snapshot)', beFn), bePost = lineOf(BE, 'b.core.deskPost(txs, now())', beFn), beRollback = lineOf(BE, "throw new Error('真实账本拒绝", beFn);
const beNotify = lineOf(BE, 'onChange(snap)', beFn), beEnd = lineOf(BE, 'return Object.assign({}, r', beFn) + 1;
lineOf('server/app.js', "p === '/api/escrow/transact' && req.method === 'POST'");
lineOf('src/core/store.js', "post('/api/escrow/transact'");
const slides = {
  title: titleSlide(Q),
  folder: folderPage({ root: ROOT, dbPath: DB }),
  code: codePage({
    root: ROOT, title: '一次「确认放款」怎么走：前端 → 后端 → 数据库',
    chain: [
      { t: '手机页面', sub: '点「确认放款」' },
      { t: 'escrow.js · act()', sub: 'POST /api/escrow/transact', pane: 0, lines: [feTx] },
      { t: 'app.js 路由', sub: '按登录会话确定身份' },
      { t: 'server/escrow.js', sub: 'transact() · 一个数据库事务', pane: 1, lines: [beTx, beApply] },
      { t: '平台真实账本', sub: '快照 + 余额 + 流水同时写', pane: 1, lines: [bePersist, bePost, beRollback] },
      { t: 'SSE 推回', sub: '三部手机同时刷新', pane: 1, lines: [beNotify] }
    ],
    panes: [
      { file: FE, from: feAct, to: feEnd, label: '前端关键函数 act()', sub: '按钮 → 一条动账指令（带轮次、请求号）→ Store.transact 发给后端', marks: [feRound, feTx, feErr] },
      { file: BE, from: beFn - 1, to: beEnd, label: '后端服务 transact()', sub: '事务内：读最新 → 共享核心算流水 → 写快照和真实账本 → 通知', marks: [beTx, beApply, bePost, beNotify] }
    ],
    note: '前端不直连数据库：页面只发 HTTP 请求，所有读写都经过后端接口'
  }),
  git: gitPage({ root: ROOT, repoUrl: REPO }),
  // 说明文档：仓库里的状态流转图原图（1600×900），放大居中，内容在字幕条上方
  diagram: `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>状态流转图</title><style>html,body{margin:0;width:1920px;height:1080px;overflow:hidden;background:linear-gradient(160deg,#EEF3FE,#E3ECFE)}img{position:absolute;left:118px;top:10px;width:1684px;height:947px;border-radius:26px;box-shadow:0 18px 50px rgba(40,70,140,.14)}</style></head><body><img src="/docs/13-escrow/${encodeURIComponent('状态流转图')}.svg" alt="订单状态流转图"></body></html>`,
  highlight: listSlide({
    kicker: '6 · 突出亮点', title: '这套担保台背后的亮点', mascot: 'tt-cheer',
    items: [
      ['同一本真实账本', '担保台冻结 / 放款 / 退回和互助单、同学借送记在同一本账，余额就是同学真实的虚拟积分', 'ledger'],
      ['一个数据库事务', '担保台快照、真实余额、账本流水一起写入，任何一步失败整笔回滚；同一请求号不会重复结算', 'SQLite'],
      ['到期服务端自动结算', '服务端每秒结算一次，关掉页面也照样退回；争议期间暂停，等人工裁决', '每秒'],
      ['三机实时同步', '三部手机共用一条 SSE，任何一方操作，其他人立刻看到最新余额和状态', 'SSE']
    ],
    foot: '复核员必须用平台管理员账号登录 · 模型只填表和解释，不能动积分'
  }),
  ai: listSlide({
    kicker: '7 · AI 使用与引用', title: 'AI 使用声明与技术来源', mascot: 'tt-hello',
    items: [
      ['大模型 · SAIG qwen4-max', '一句话填单、担保助手解释规则、AI 复核参谋整理争议材料；OpenAI 兼容接口，只在服务端调用，模型不能下单、放款或移动积分', '模型'],
      ['配音 · 豆包语音合成 3.0', '本视频旁白：火山引擎豆包语音「团子 3.0」音色', '语音'],
      ['技术来源', 'Node.js 内置 http / node:sqlite；Playwright（端到端测试与录屏）；AVFoundation（合成视频）', '开源'],
      ['参考', '担保交易（escrow）冻结—放款—退款的通用流程；复式记账「一出一入、总额守恒」的对账思路', '参考'],
      ['AI 辅助开发声明', '代码、文档与本视频脚本在 Claude Code（Anthropic）辅助下完成，由团队审阅，担保台经 83 项真实浏览器走查', '声明']
    ],
    foot: '全部数据虚构 · 虚拟积分沙盒 · 不接真实支付 · 仓库 ' + REPO.replace('https://', '')
  })
};

// 镜头（演示台页面坐标）：手机 小禾 x 24–414 / 阿川 432–822 / 复核员 840–1230，内容 y 130–985
const Z_BAL = { x: 20, y: 320, w: 1220, h: 360 };   // 三部手机的身份卡、我的账户、账本对平
const Z_AI = { x: 20, y: 290, w: 410, h: 500 };     // 小禾：一句话填单 + 表单
const Z_XA = { x: 20, y: 300, w: 810, h: 690 };     // 小禾 + 阿川（含底部按钮）
const Z_WAIT = { x: 20, y: 440, w: 810, h: 440 };   // 小禾倒计时 + 阿川的列表
const Z_R = { x: 836, y: 300, w: 400, h: 690 };     // 阿川 + 复核员（含底部按钮）
const F = { pause: 120, after: 280 };              // 连续操作：光标停顿短一些

const st = await openStudio({ base, workDir: WORK, tts, slides, label: 'tuntun-video-13' });
let ok = false;
const T = []; // 各段开始时间
const mark = (k) => { T.push([k, Date.now()]); };
try {
  await st.start();
  // ── 1 产品介绍 ──
  mark('1');
  await st.chapter('1 · 产品介绍');
  await st.scene('a', '/__video/title.html');
  st.load('b', DEMO); // 三机演示台在后台先连上服务端
  await st.sayAll([N.p1, N.p2]);

  // ── 2 本地文件夹 ──
  mark('2');
  await st.chapter('2 · 本地文件夹：前端、后端、共享核心、数据库');
  const fold = await st.scene('a', '/__video/folder.html');
  await sleep(500);
  const focus = (g) => fold.evaluate((x) => window.focusGroup(x), g);
  const row = (p) => fold.locator(`.row[data-path="${p}"]`).first();
  await focus('fe'); const sf1 = st.say(N.f1);
  await sleep(2300); await focus('be'); await sleep(1500); await focus('core'); await sleep(2000); await focus('db'); await sleep(2000); await focus('start');
  await sf1; await focus(null);

  // ── 3 前后端代码 ──
  mark('3');
  await st.chapter('3 · 前后端代码：一次动账怎么走');
  const code = await st.scene('a', '/__video/code.html');
  await sleep(400);
  const step = (i) => code.evaluate((x) => window.step(x), i);
  await step(0); await sleep(300); await step(1); const sc1 = st.say(N.c1); await sleep(3200); await step(2); await sleep(2200); await step(3); await sc1;
  const sc3 = st.say(N.c3); await sleep(1300); await step(4); await sleep(1500); await step(5); await sleep(700); await st.ring(code.locator('#note')); await sc3;
  await st.unring();

  // ── 4 Git 与 GitHub ──
  mark('4');
  await st.chapter('4 · Git 与 GitHub：本地提交 = 公开仓库');
  const gitp = await st.scene('a', '/__video/git.html');
  await sleep(400);
  await st.ring(gitp.locator('#headHash'));
  await st.say(N.g1);
  await st.unring();

  // ── 5 完整产品演示 ──
  mark('5');
  await st.chapter('5 · 完整演示：三部手机，三个真实账号');
  const demo = await st.frameOf('b');
  await demo.waitForFunction(() => /服务模式/.test(document.getElementById('mode').textContent), null, { timeout: 30000 });
  await st.fit('b', true);
  const phoneFrame = async (i) => (await demo.$(`#phones > .phone:nth-child(${i}) iframe`)).contentFrame();
  const X = await phoneFrame(1), A = await phoneFrame(2), R = await phoneFrame(3);
  for (const [f, id, who] of [[X, 'xiaohe', '小禾'], [A, 'achuan', '阿川'], [R, 'reviewer', '人工复核员']]) {
    await f.waitForFunction((id) => window.TT && TT.deskMe && TT.deskMe() === id && window.Store && Store.server && Store.snapshot, id, { timeout: 30000 });
    must(true, `${who}的手机进入服务模式（账号 ${id}）`);
  }
  await X.waitForSelector('.es-kpis'); await A.waitForSelector('.es-kpis'); await R.waitForSelector('#esRvForm');
  const kpis = (f) => f.$$eval('.es-kpis .kpi .v', (els) => els.map((e) => e.textContent.replace('积分', '').trim()));
  must(balIs(['100.00', '100.00', '0.00']), '开场：小禾 100.00、阿川 100.00、担保台冻结 0.00（平台真实账本，全校对平）');
  must(same(await kpis(X), ['100.00', '0.00', '0.00']) && same(await kpis(A), ['100.00', '0.00', '0.00']), '小禾、阿川手机：我的可用 100.00 / 我冻结的 0.00 / 担保台冻结 0.00');
  const reconTxt = (await X.locator('.es-recon').innerText()).replace(/\s+/g, ' ');
  must(/账本对平/.test(reconTxt) && /全校 24 个账户 · 开户总额 2400\.00/.test(reconTxt), '账本对平条：全校 24 个账户 · 开户总额 2400.00');
  must(await R.evaluate(() => Store.server.canAct === false), '复核员手机没登录管理员时只读（显示管理员登录框）');
  await st.show('b');
  const sm1 = st.say(N.m1);
  await sleep(2400); await st.ring(demo.locator('#phones > .phone:nth-child(1) .phone__label'));
  await sleep(900); await st.ring(demo.locator('#phones > .phone:nth-child(2) .phone__label'));
  await sleep(900); await st.ring(demo.locator('#phones > .phone:nth-child(3) .phone__label'));
  await sleep(700); await st.unring();
  await st.zoom(Z_BAL, { ms: 700 });
  await st.ring(X.locator('.es-kpis'));
  await sm1; await st.unring();

  // 冻结 → 放款
  mark('5A');
  await st.chapter('5 · 完整演示 · 冻结与放款');
  st.score(...SCORE.four);
  const sa1 = st.say(N.a1);
  await st.unzoom(600);
  await st.click(X.locator('.actionbar [data-act="escrow:new"]'), F);
  await X.waitForSelector('#esAmount');
  await st.zoom(Z_XA, { ms: 600 });
  await st.click(X.locator('[data-act="escrow:scenario"][data-key="A"]'), F);
  await st.click(X.locator('[data-act="escrow:timeout"][data-sec="60"]'), F);
  const aTitle = await X.locator('#esTitle').inputValue(), aAmt = await X.locator('#esAmount').inputValue();
  const aSec = Number(await X.locator('[data-act="escrow:timeout"][aria-checked="true"]').getAttribute('data-sec'));
  must(aTitle.trim() && aAmt === '12.00' && aSec === 60, `预填 A：「${aTitle}」、跑腿费 ${aAmt}、接单时限 ${aSec} 秒（只填表）`);
  must(balIs(['100.00', '100.00', '0.00']), '预填只填表不动账（仍 100.00 / 100.00 / 0.00）');
  await sa1;
  const chk = await X.$$eval('#esChecks .es-chk', (els) => els.map((e) => e.classList.contains('es-chk--bad')));
  must(chk.length === 3 && chk.every((b) => !b), '三条实时检查都通过（单笔上限、今日额度、余额）');
  await st.ring(X.locator('#esChecks'));
  const sa3 = st.say(N.a3);
  await sleep(1000);
  await st.unring();
  await st.zoom(Z_XA, { ms: 600 });
  await st.click(X.locator('[data-act="escrow:create"]'), F);
  await X.waitForURL(/#\/escrow\/o\//, { timeout: 10000 });
  const oA = oidOf(X);
  must(balIs(['88.00', '100.00', '12.00']), 'A1 下单并冻结：小禾 100.00 → 88.00，担保台冻结 12.00（全校对平）');
  must(same(ledgerOf(oA), [['freeze', 'xiaohe', 'desk', '12.00']]), 'A1 平台账本记一笔：小禾 → 担保台 12.00');
  await sa3;
  const cardA = A.locator(`[data-to="/escrow/o/${oA}"]`).first();
  await cardA.waitFor({ state: 'visible', timeout: 10000 });
  must(/可接单/.test(await cardA.innerText()) && await X.$('[data-act="escrow:accept"]') === null, '阿川的手机同时出现这单（可接单）；小禾自己的手机上没有接单按钮');
  const sa4 = st.say(N.a4);
  await sleep(200); await st.ring(X.locator('.es-flow'));
  await sleep(2300); await st.ring(cardA);
  await sa4; await st.unring();
  const sa5 = st.say(N.a5);
  await st.click(cardA, F);
  await st.click(A.locator('[data-act="escrow:accept"]'), F);
  await st.click(A.locator('[data-act="escrow:deliver"]'), F);
  await X.waitForFunction(() => { const b = document.querySelector('.es-ohero .badge'); return b && b.textContent.includes('待确认'); }, null, { timeout: 10000 });
  must(order(oA).runner === 'achuan' && order(oA).status === 'confirming' && balIs(['88.00', '100.00', '12.00']), 'A 阿川接单、标记送达：跑腿人 = 阿川，只改状态不动账（仍 88.00 / 100.00 / 12.00）');
  await sa5;
  const sa6 = st.say(N.a6);
  await st.click(X.locator('[data-act="escrow:confirm"]'), F);
  await X.waitForSelector('.sheet-wrap--in [data-ret="yes"]');
  await sleep(300);
  await st.ring(X.locator('.sheet-wrap--in .sheet').first());
  await sleep(1300);
  await st.unring();
  await st.click(X.locator('.sheet-wrap--in [data-ret="yes"]'), F);
  await X.waitForFunction(() => { const b = document.querySelector('.es-ohero .badge'); return b && b.textContent.includes('已放款'); }, null, { timeout: 10000 });
  must(balIs(['88.00', '112.00', '0.00']) && order(oA).status === 'released', 'A2 确认收到放款：阿川 100.00 → 112.00，小禾 88.00，担保台 0.00（全校对平）');
  must(same(ledgerOf(oA), [['freeze', 'xiaohe', 'desk', '12.00'], ['release', 'desk', 'achuan', '12.00']]), 'A2 平台账本：冻结 + 放款给阿川两笔');
  await sa6;
  await A.waitForFunction(() => /112\.00/.test((document.querySelector('.es-flow') || {}).textContent || ''), null, { timeout: 8000 });
  const sa7 = st.say(N.a7);
  await st.ring(X.locator('.es-result'));
  await sleep(2200); await st.ring(A.locator('.es-flow'));
  await sa7; await st.unring();

  // 超时自动退回（真实等待 15 秒，服务端每秒结算）
  mark('5B');
  await st.chapter('5 · 完整演示 · 超时自动退回');
  st.score(...SCORE.four);
  const sb1 = st.say(N.b1);
  await st.unzoom(600);
  await st.click(A.locator('#navBack'), F); // 阿川回到结算台
  await A.waitForSelector('.es-kpis');
  await st.click(X.locator('.actionbar [data-act="escrow:new"]'), F);
  await st.click(X.locator('[data-act="escrow:scenario"][data-key="B"]'), F);
  must(await X.locator('#esTitle').inputValue() === '帮我取个快递' && await X.locator('#esAmount').inputValue() === '8.00' && await X.locator('[data-act="escrow:timeout"][aria-checked="true"]').getAttribute('data-sec') === '15', '预填 B：帮我取个快递 8.00，接单时限 15 秒');
  await st.click(X.locator('[data-act="escrow:create"]'), F);
  await X.waitForURL(/#\/escrow\/o\//, { timeout: 10000 });
  const oB = oidOf(X), tB = Date.now();
  must(oB !== oA && balIs(['80.00', '112.00', '8.00']), 'B1 下单冻结 8.00：小禾 80.00，担保台 8.00');
  await st.zoom(Z_WAIT, { ms: 700 });
  await st.ring(X.locator('.es-cd'));
  await sb1;
  const sb2 = st.say(N.b2);
  const cardB = A.locator(`[data-to="/escrow/o/${oB}"]`).first();
  await sleep(2400); if (await cardB.isVisible()) await st.ring(cardB);
  await sb2; await st.unring();
  // 等待的同时：复核员用平台管理员账号登录（镜头里同时看得到阿川列表上这单的倒计时）
  await st.zoom(Z_R, { ms: 700 });
  const sd2 = st.say(N.d2);
  await st.ring(R.locator('#esRvForm'));
  await sleep(900);
  await st.unring();
  await st.type(R.locator('#esRvPw'), ADMIN_PW, { delay: 25 });
  await st.click(R.locator('#esRvForm button[type="submit"]'), F);
  await R.waitForFunction(() => !document.getElementById('esRvForm') && Store.server.canAct, null, { timeout: 10000 });
  must(/人工复核员/.test(await R.locator('.es-id').innerText()), '复核员用平台管理员账号登录（admin），可以裁决争议');
  await sd2;
  await X.waitForFunction(() => { const b = document.querySelector('.es-ohero .badge'); return b && b.textContent.includes('已退款'); }, null, { timeout: 30000, polling: 200 });
  const waited = (Date.now() - tB) / 1000;
  const resB = order(oB).resolution;
  must(resB && resB.by === 'system' && resB.lateMs <= 2000 && waited >= 14, `B 无人接单，真实等待 ${waited.toFixed(1)} 秒后服务端自动退回（无人工触发，晚于截止 ${resB && resB.lateMs} ms）`);
  must(balIs(['88.00', '112.00', '0.00']), 'B2 8.00 原路退回：小禾 80.00 → 88.00，担保台 0.00');
  must(same(ledgerOf(oB), [['freeze', 'xiaohe', 'desk', '8.00'], ['refund', 'desk', 'xiaohe', '8.00']]), 'B2 平台账本：冻结 + 原路退回两笔');
  const late = srv.escrow.transact({ type: 'accept', actor: 'achuan', orderId: oB, round: srv.escrow.view().round, requestId: 'video13-late-' + Date.now() });
  must(!late.ok && balIs(['88.00', '112.00', '0.00']) && order(oB).status === 'refunded', `过了截止再接单被服务端拒绝（${late.error && late.error.code}），不动账`);
  await st.zoom(Z_WAIT, { ms: 700 });
  const sb3 = st.say(N.b3);
  await st.ring(X.locator('.es-result'));
  await sb3; await st.unring();

  // 争议 → 管理员登录复核 → 裁决退回
  mark('5C');
  await st.chapter('5 · 完整演示 · 争议转人工复核');
  st.score(...SCORE.four);
  await st.zoom(Z_XA, { ms: 600 });
  const sd1 = st.say(N.d1);
  await st.click(X.locator('.actionbar [data-act="escrow:new"]'), F);
  await st.click(X.locator('[data-act="escrow:scenario"][data-key="C"]'), F);
  must(await X.locator('#esTitle').inputValue() === '帮我带份晚饭' && await X.locator('#esAmount').inputValue() === '15.00', '预填 C：帮我带份晚饭 15.00');
  await st.click(X.locator('[data-act="escrow:create"]'), F);
  await X.waitForURL(/#\/escrow\/o\//, { timeout: 10000 });
  const oC = oidOf(X);
  must(oC !== oB && balIs(['73.00', '112.00', '15.00']), 'C 下单冻结 15.00：小禾 73.00，担保台 15.00');
  await st.click(A.locator(`[data-to="/escrow/o/${oC}"]`).first(), F);
  await st.click(A.locator('[data-act="escrow:accept"]'), F);
  await st.click(A.locator('[data-act="escrow:dispute"]'), F);
  await A.waitForSelector('.sheet-wrap--in #esDisputeReason');
  await st.click(A.locator('.sheet-wrap--in [data-act="escrow:fill-dispute"][data-i="0"]'), F);
  await st.click(A.locator('.sheet-wrap--in [data-ret="yes"]'), F);
  await A.waitForFunction(() => { const b = document.querySelector('.es-ohero .badge'); return b && b.textContent.includes('待人工复核'); }, null, { timeout: 10000 });
  await X.waitForFunction(() => { const b = document.querySelector('.es-ohero .badge'); return b && b.textContent.includes('待人工复核'); }, null, { timeout: 10000 });
  must(order(oC).status === 'disputed' && order(oC).runner === 'achuan' && order(oC).frozen === 1500 && balIs(['73.00', '112.00', '15.00']), 'C1 阿川接单后发起争议：待人工复核，持续冻结 15.00（73.00 / 112.00 / 15.00）');
  must(await X.$('[data-act="escrow:confirm"]') === null && /普通确认与超时退回已停用/.test(await X.locator('#view').innerText()), '争议期间小禾没有确认放款入口，普通确认与超时退回已停用');
  await st.ring(A.locator('.es-ohero'));
  await sd1; await st.unring();
  await st.zoom(Z_R, { ms: 700 });
  const sd3 = st.say(N.d3);
  await st.click(R.locator('button:has-text("去复核")'), F);
  await R.waitForSelector('#esReviewForm');
  const decs = (await R.locator('.es-decs').innerText()).replace(/\s+/g, '');
  must(/退回委托人·小禾/.test(decs) && /放款给跑腿人·阿川/.test(decs) && await R.$$eval('.es-decs input', (els) => els.every((e) => !e.checked)), '人工裁决：去向写真实账号（退回委托人 · 小禾 / 放款给跑腿人 · 阿川），不预选');
  await st.click(R.locator('[data-act="escrow:fill-review"][data-i="0"]'), F);
  await st.click(R.locator('label[data-dec="refund"]'), F);
  await st.click(R.locator('[data-act="escrow:resolve"]'), F);
  await R.waitForSelector('.sheet-wrap--in [data-ret="yes"]');
  await sleep(500);
  await st.click(R.locator('.sheet-wrap--in [data-ret="yes"]'), F);
  await R.waitForFunction(() => { const b = document.querySelector('.es-ohero .badge'); return b && b.textContent.includes('已退款'); }, null, { timeout: 10000 });
  const resC = order(oC).resolution;
  must(resC && resC.by === 'reviewer' && order(oC).status === 'refunded' && balIs(['88.00', '112.00', '0.00']), 'C2 复核员裁决退回小禾：小禾 73.00 → 88.00，阿川 112.00，担保台 0.00');
  must(same(ledgerOf(oC), [['freeze', 'xiaohe', 'desk', '15.00'], ['refund', 'desk', 'xiaohe', '15.00']]), 'C2 平台账本：冻结 + 退回小禾两笔');
  await sd3;
  const sd4 = st.say(N.d4);
  await st.ring(R.locator('.es-result'));
  await sd4; await st.unring();

  // 账目流水：本单账本 → 总账本
  mark('5K');
  await st.chapter('5 · 完整演示 · 账目流水与总账本');
  st.score(...SCORE.ledger);
  await X.waitForFunction(() => { const b = document.querySelector('.es-ohero .badge'); return b && b.textContent.includes('已退款'); }, null, { timeout: 8000 });
  const own = X.locator('section[aria-label="本单账本"]');
  const sk1 = st.say(N.k1);
  await own.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(800);
  const ob = await st.sceneBox(own);
  await st.zoom({ x: 24, y: Math.max(150, ob.y - 10), w: 400, h: 390 }, { ms: 800 });
  const rows = await X.$$eval('section[aria-label="本单账本"] .es-tbl tbody tr:not(.es-tbl__sub)', (r) => r.length);
  const ownTxt = await own.innerText();
  must(rows === 2 && /冻结/.test(ownTxt) && /退款|退回/.test(ownTxt) && /交易号/.test(ownTxt) && /本单对平/.test(ownTxt), '本单账本 2 笔流水（冻结 15.00、退回 15.00），每笔有前后余额和交易号，本单对平');
  await st.ring(X.locator('section[aria-label="本单账本"] .es-tbl').first());
  await sleep(3200);
  await st.ring(X.locator('section[aria-label="本单账本"] .es-ocheck').first());
  await sk1; await st.unring();
  await st.zoom(Z_XA, { ms: 600 });
  await st.click(X.locator('.actionbar [data-act="go"][data-to="/escrow/ledger"]'), F);
  await X.waitForSelector('.es-rhero');
  await st.click(X.locator('[data-act="escrow:recheck"]'), F);
  await sleep(300);
  const rv = E.reconcile(srv.escrow.view()), hr = hub().reconcile();
  must(await X.locator('.es-rhero__st b').innerText() === '对平 ✓' && same(await X.$$eval('.es-kpis4 .kpi .v', (e) => e.map((x) => x.textContent)), ['2400.00', '2400.00', '0.00', '0.00']), '总账本：对平 ✓，开户总额 2400.00 / 全校可用 2400.00 / 冻结 + 担保 0.00 / 差额 0.00');
  must(await X.$$eval('.es-inv li', (e) => e.filter((x) => !x.classList.contains('es-inv--bad')).length) === 7 && await X.$$eval('.es-inv li', (e) => e.length) === 7, '7 条账本不变量全部通过');
  must(rv.ok && rv.txCount === 6 && hr.ok && same(hr.replayBad, []) && /24 个真实账户/.test(await X.locator('.es-rhero').innerText()), `担保台 ${rv.txCount} 笔流水逐笔核对；全校 24 个账户按平台账本逐笔重放一致`);
  const sk2 = st.say(N.k2);
  await st.zoom({ x: 24, y: 200, w: 400, h: 700 }, { ms: 700 });
  await st.ring(X.locator('.es-kpis4'));
  await sleep(2600); await st.ring(X.locator('.es-inv'));
  await sk2; await st.unring();

  // 限额：阿川改自己的单笔 / 每日上限
  mark('5L');
  await st.chapter('5 · 完整演示 · 单笔和每日限额');
  st.score(...SCORE.limit);
  await st.unzoom(600);
  const sl1 = st.say(N.l1);
  await st.click(A.locator('#navBack'), F);
  await A.waitForSelector('.es-kpis');
  await st.click(A.locator('[data-act="go"][data-to="/escrow/limits"]').first(), F);
  await A.waitForSelector('#esPer');
  await st.zoom(Z_XA, { ms: 600 });
  await st.click(A.locator('[data-act="escrow:limits-fill"][data-per="50.01"]'), F);
  await st.click(A.locator('[data-act="escrow:limits-save"]'), F);
  const limErr = A.locator('#esLimForm .es-err').first();
  await limErr.waitFor({ state: 'visible', timeout: 5000 });
  must(await limErr.innerText() === '单笔上限不能超过 50.00 积分（沙盒硬上限，只能往下调）' && same(lim('achuan'), ['50.00', '80.00']), '限额 50.01 报错「单笔上限不能超过 50.00 积分（沙盒硬上限，只能往下调）」，限额不变 50.00 / 80.00');
  await st.ring(limErr);
  await sl1; await st.unring();
  const sl2 = st.say(N.l2);
  await st.click(A.locator('[data-act="escrow:limits-fill"][data-per="40"]'), F);
  await st.click(A.locator('[data-act="escrow:limits-save"]'), F);
  await sleep(500);
  const cur = A.locator('section[aria-label="当前限额"]');
  await cur.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await sleep(700);
  const curTxt = (await cur.innerText()).replace(/\s+/g, ' ');
  must(same(lim('achuan'), ['40.00', '60.00']) && same(lim('xiaohe'), ['50.00', '80.00']) && /我的限额/.test(curTxt) && /40\.00/.test(curTxt) && /60\.00/.test(curTxt), '保存并回读：阿川单笔 40.00 / 每日 60.00；小禾仍是 50.00 / 80.00');
  await st.ring(cur);
  await sl2; await st.unring();

  // 说明完整：状态流转图 + docs 材料
  mark('5S');
  await st.chapter('5 · 完整演示 · 说明文档');
  st.score(...SCORE.docs);
  await st.hideCursor();
  const dg = await st.load('c', '/__video/diagram.html');
  await dg.waitForFunction(() => { const i = document.querySelector('img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 10000 });
  must(true, '状态流转图（docs/13-escrow/状态流转图.svg）由本机服务加载');
  await st.fit('c', false);
  await st.show('c');
  await st.say(N.s1);


  // ── 7 AI 使用与引用 ──
  mark('7');
  await st.chapter('7 · AI 使用与引用');
  await st.scene('a', '/__video/ai.html');
  await st.say(N.ai1);
  await sleep(1000);
  await st.stop();
  mark('end');
  // 复核员手机登录前按设计会收到 401（未登录探测），不算页面报错
  const errs = st.errors.filter((e) => !/status of 401/.test(e));
  if (errs.length) console.warn('⚠ 录制期间页面报错 ' + errs.length + ' 条：' + errs.slice(0, 3).join(' | '));
  else must(true, `录制全程页面无脚本报错（另有 ${st.errors.length} 条复核员登录前的 401，属预期）`);
  ok = true;
} finally {
  if (!ok) { await st.page.screenshot({ path: path.join(WORK, 'fail.png') }).catch(() => {}); console.error('录制中止，现场截图：' + path.join(WORK, 'fail.png')); }
  await st.stop().catch(() => {});
  await st.close();
  srv.close();
}

const res = st.compose(OUT);
console.log(probe(WORK, OUT));
const t0 = res.t0;
console.log('分段时间：' + T.slice(0, -1).map(([k, t], i) => `${k} ${Math.max(0, t / 1000 - t0).toFixed(0)}–${Math.max(0, T[i + 1][1] / 1000 - t0).toFixed(0)} 秒`).join('，'));
const dur = res.cues.length ? res.cues[res.cues.length - 1].t + res.cues[res.cues.length - 1].dur : 0;
if (dur > 240) console.warn(`⚠ 时长 ${dur.toFixed(0)} 秒，超过 4 分钟`);
// 字幕文件和带时间的讲稿
const ts = (s, srt) => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return srt ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${x.toFixed(3).padStart(6, '0').replace('.', ',')}` : `${String(m).padStart(2, '0')}:${String(Math.floor(x)).padStart(2, '0')}`; };
fs.writeFileSync(OUT.replace(/\.mp4$/, '.srt'), res.cues.map((c, i) => `${i + 1}\n${ts(c.t, 1)} --> ${ts(c.t + c.dur, 1)}\n${c.text}\n`).join('\n'));
if (!PREVIEW) {
  fs.writeFileSync(path.join(ROOT, 'docs', '13-escrow', '视频讲稿.md'), `# 第 13 题演示视频讲稿\n\n> 由 \`node scripts/video/q13.mjs\` 录制时自动生成；配音：豆包语音合成大模型 3.0（${tts.voice}）。视频是真实服务端 + 真实账本 + 真实 Chrome 的录屏，三部手机是三个真实账号，讲到的数字和提交号都在录制时核对过（${checks.length} 项全部通过）。\n\n| 时间 | 讲解 |\n|---|---|\n` + res.cues.map((c) => `| ${ts(c.t)} | ${c.text} |`).join('\n') + '\n');
}
const marks = []; for (let s = 3; s < dur; s += 15) marks.push(s); marks.push(Math.max(1, dur - 3));
console.log('抽帧：', thumbs(WORK, OUT, path.join(WORK, 'thumbs'), marks).length, '张 →', path.join(WORK, 'thumbs'));
console.log(`完成：${OUT}（时长 ${dur.toFixed(0)} 秒，核对 ${checks.length} 项全部通过）`);
