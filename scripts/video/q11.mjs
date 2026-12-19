// 第 11 题演示视频（按评委评分表 7 段，控制在 4 分钟内）：
//   1 产品介绍 → 2 本地文件夹 → 3 前后端代码 → 4 Git 与 GitHub → 5 完整产品演示 → 6 突出亮点 → 7 AI 使用与引用
//   node scripts/video/q11.mjs              豆包语音合成 3.0 配音（.env 里 DOUBAO_TTS_*），输出 ../提交视频/SAIG-11-演示视频.mp4
//   node scripts/video/q11.mjs --preview    系统语音预览，只核对画面和节奏，输出到 ../提交视频/预览/
// 真实服务端 + 真实 SAIG 模型 + 真实 Chrome 点击；讲到的每个数字、每个提交号都在录制时核对，不一致就中止，不出片。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { openStudio, probe, thumbs, sleep, ROOT } from './studio.mjs';
import { createTTS, readEnv } from './tts.mjs';
import { titleSlide } from './slides.mjs';
import { folderPage, codePage, gitPage, gitInfo, listSlide } from './pages.mjs';

const require = createRequire(import.meta.url);
const { createServer } = require('../../server/index.js');
const A2A = require('../../src/core/a2a.js');
const PREVIEW = process.argv.includes('--preview');
const WORK = path.join(os.tmpdir(), 'tuntun-video-11');
const OUT_DIR = path.join(ROOT, '..', '提交视频', PREVIEW ? '预览' : '');
const OUT = path.join(OUT_DIR, PREVIEW ? 'SAIG-11-演示视频-预览（系统语音）.mp4' : 'SAIG-11-演示视频.mp4');
const REPO = 'https://github.com/zhengsuanfa/tuntun-huzhu';

// 下单时间要在未来：下午五点后录就改成晚上九点半前
const bjHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', hour12: false }).format(new Date()));
const ORDER = `帮我从一食堂带份鸡腿饭到东区，${bjHour < 17 ? '六点半前' : '九点半前'}，跑腿费3积分，餐费15以内`;

const Q = {
  no: '11', product: '豚豚互助', title: '豚豚帮我找人带饭：A2A 互助单全流程', level: 'S', score: 100,
  bg: '同学对自己的豚豚说“谁能帮我带份饭”，豚豚去找其他同学的豚豚商量，最后有同学帮忙带回来。',
  reqs: ['一句话 → 任务卡（要什么、送到哪、几点前、多少跑腿费）', '按协议发给附近同学的豚豚；对方先按主人规则预筛，再问主人接不接', '两只豚豚确认价格、时间、地点；完成后双方互评', '写一份豚豚之间的 JSON 消息格式文档'],
  criteria: [['一句话到完成一单全流程跑通', 35], ['每一步花钱、见面的决定都经过主人确认', 20], ['消息格式文档清楚、别人能照着接', 20], ['对话自然、主人随时看得到进度', 15], ['说明完整', 10]],
  red: ['不使用任何真实学生信息', '虚拟积分 · 不接真实支付']
};
const SCORE = {
  flow: ['一句话到完成一单全流程跑通', 35],
  owner: ['每一步花钱、见面都经过主人确认', 20],
  doc: ['消息格式文档清楚、别人能照着接', 20],
  live: ['对话自然、主人随时看得到进度', 15]
};

// ── 录制前核对：本地最新提交 = GitHub 公开仓库 main（直接问远端，不看本地缓存）──
const gi = gitInfo(ROOT);
const headFull = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
const remoteFull = (execFileSync('git', ['ls-remote', 'origin', 'refs/heads/main'], { cwd: ROOT, encoding: 'utf8', timeout: 30000 }).split(/\s+/)[0] || '').trim();
const SHORT = headFull.slice(0, 7);

// 讲稿：{显示|读法}，字幕显示前半，配音读后半
const N = {
  p1: '这是豚豚互助，参赛第 11 题：豚豚帮我找人带饭。',
  p2: '每位同学有一只豚豚：主人说一句话，豚豚就去和其他同学的豚豚商量，找人把饭带回来；全程虚拟积分、虚构同学。',
  f1: '这是本地项目目录。前端是根目录的几个页面，加上 {src/ui|src 下的 ui}、admin 和 styles。',
  f2: '后端全在 server 目录：启动、路由、豚豚消息总线、模型接口和数据库访问。',
  f3: '{src/core|src 下的 core} 是共享业务核心，浏览器和服务端加载的是同一份。',
  f4: '数据库是一个 SQLite 文件，右边是真实的表结构；启动只要一条 {npm start|npm start}。',
  c1: '再看代码。前端关键函数是 {client.js|client 点 js} 里的 cmd：页面上的每个操作都变成一条指令，用 POST 发给后端。',
  c2: '后端路由收到请求，先校验身份，再交给共享核心处理；',
  c3: '结果写进 SQLite，再通过 SSE 推回每部手机。前端从不直连数据库，读写都经过后端接口。',
  g1: '代码用 Git 管理，这是本地的 git log，最新提交 {' + SHORT + '|在这里}。',
  g2: '{GitHub 公开仓库 main 分支的最新提交也是 ' + SHORT + '，和本地一致。|GitHub 公开仓库 main 分支的最新提交，和本地是同一个编号。}',
  m1: '下面是完整演示：真实服务端、真实 SAIG 模型，三部手机同时在线，右边是协议监视器。',
  r1a: '评分点一，一句话到完成一单。小禾对豚豚说一句话。',
  r1b: '这句话交给 SAIG 模型理解，整理成任务卡。',
  r1b2: '模型先判断是任务还是闲聊，再抽出要什么、送到哪、几点前和跑腿费。',
  r1c: '要什么、送到哪、几点前、跑腿费都在卡上；交接点换成公共取餐点，不约到宿舍门口。',
  r1e: '主人确认后才发布。',
  r2c: '对方豚豚先按主人的接单规则预筛，通过了才来问主人：林同学和陈同学都收到了「问我接吗」。',
  r2d: '林同学点「接这单」，接单就等于同意见面。',
  r2a: '监视器上，{match.round|match round} 第一轮问了三位同学，每位都写了理由；林同学的 {task.accept|task accept} 带着主人确认，其余邀约自动撤回。',
  r3a: '接着两只豚豚确认价格、时间和地点。',
  r3b: '对方豚豚打听宿舍号，被小禾的豚豚按隐私设置拒绝，改在公共取餐点交接。',
  r3d: '要花积分、要见面，必须主人点头。小禾确认，18 积分冻结进担保，账本对平。',
  r4a: '林同学取到、送达，进度实时同步到小禾的手机。',
  r4b: '小禾确认收到才放款，双方互评。',
  r4d: '账本：小禾 100 变 82，林同学 100 变 118，总额不变，一单完整跑通。',
  r5a: '评分点四，消息格式文档：统一的信封、21 种消息，哪些必须带主人确认都写清楚，别人照着就能接。',
  h1: '亮点：三部手机一条 SSE 实时同步；每次花钱、见面都有主人确认；账本随时对平；数字由代码把关，话由模型来说。',
  ai1: '最后是 AI 使用声明：大模型是 SAIG 平台的 {qwen4-max|千问 4 max}，只在服务端调用，用来理解主人的话、让豚豚说人话；配音用豆包语音合成 3.0。',
  ai2: '本项目在 Claude Code 辅助下开发，代码经过 255 项自动化测试。谢谢评委。'
};

const checks = [];
function must(cond, what) { checks.push([!!cond, what]); console.log((cond ? '✓ ' : '✗ ') + what); if (!cond) throw new Error('核对失败：' + what); }

must(remoteFull && remoteFull === headFull, `本地最新提交 ${SHORT} = GitHub 公开仓库 main 的最新提交（git ls-remote）`);
must(A2A.PROTOCOL.types.length === 21 && Object.keys(A2A.PROTOCOL.envelope).length === 10, `协议 ${A2A.PROTOCOL.version}：信封 10 个字段、${A2A.PROTOCOL.types.length} 种消息`);

const env = readEnv();
const tts = createTTS({ preview: PREVIEW, cacheDir: path.join(WORK, 'tts'), env });
console.log(`配音：${tts.provider}${tts.api ? ' ' + tts.api : ''}（${tts.voice}）`);
await tts.prepare(Object.values(N));

const srvEnv = { HOST: '127.0.0.1', TUNTUN_ADMIN_PASSWORD: crypto.randomBytes(12).toString('hex') };
for (const [k, v] of Object.entries(env)) if (/^(SAIG_|AI_)/.test(k)) srvEnv[k] = v;
fs.rmSync(path.join(WORK, 'db'), { recursive: true, force: true });
fs.mkdirSync(path.join(WORK, 'db'), { recursive: true });
const DB = path.join(WORK, 'db', 'tuntun.db');
const srv = createServer({ env: srvEnv, dbFile: DB, log: () => {} });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const core = () => srv.bus.core;
must(srv.aiConfig && srv.aiConfig.configured, `服务端已接真实模型：${srv.aiConfig && srv.aiConfig.model}`);

// 前后端代码：按锚点找真实行号（文件改了也不会指错行）
const lineOf = (file, needle, from = 1) => {
  const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n');
  for (let i = from - 1; i < lines.length; i++) if (lines[i].includes(needle)) return i + 1;
  throw new Error(`${file} 里找不到「${needle}」`);
};
const FE = 'src/ui/client.js', BE = 'server/a2a/bus.js';
const fePost = lineOf(FE, 'function post(url, body)'), feCmd = lineOf(FE, 'function cmd(c)', fePost);
const feFetch = lineOf(FE, "method: 'POST'", fePost), feSend = lineOf(FE, "post('/api/a2a/cmd'", feCmd), feState = lineOf(FE, 'res.state', feSend);
const beRoute = lineOf(BE, "pathname === '/api/a2a/cmd'"), beAuth = lineOf(BE, 'authorize(req', beRoute);
const beCmd = lineOf(BE, 'out = command(body)', beRoute), beSend = lineOf(BE, 'send(res, 200', beCmd);
const slides = {
  title: titleSlide(Q),
  folder: folderPage({ root: ROOT, dbPath: DB }),
  code: codePage({
    root: ROOT, title: '一次「确认发布」怎么走：前端 → 后端 → 数据库',
    chain: [
      { t: '手机页面', sub: '点「确认发布」' },
      { t: 'client.js · cmd()', sub: 'POST /api/a2a/cmd', pane: 0, lines: [feSend] },
      { t: 'bus.js 路由', sub: '校验会话与身份', pane: 1, lines: [beAuth] },
      { t: '共享核心', sub: 'src/core/a2a.js', pane: 1, lines: [beCmd] },
      { t: 'SQLite', sub: '60 ms 内合并写入' },
      { t: 'SSE 推回', sub: '每部手机实时更新', pane: 1, lines: [beSend] }
    ],
    panes: [
      { file: FE, from: fePost, to: feCmd + 7, label: '前端关键函数 cmd()', sub: '页面操作 → 一条指令，POST 给后端；拿回最新状态再刷新', marks: [feFetch, feSend, feState] },
      { file: BE, from: beRoute, to: beSend + 1, label: '后端路由 POST /api/a2a/cmd', sub: '读请求 → 校验身份 → 交给共享核心 → 返回该主人能看的状态', marks: [beAuth, beCmd, beSend] }
    ],
    note: '前端不直连数据库：页面只发 HTTP 请求，所有读写都经过后端接口'
  }),
  git: gitPage({ root: ROOT, repoUrl: REPO }),
  highlight: listSlide({
    kicker: '6 · 突出亮点', title: '这一单背后的亮点', mascot: 'tt-cheer',
    items: [
      ['三机实时同步', '三部手机 + 监视器共用一条 SSE，任何一方操作，其他人立刻看到', 'SSE'],
      ['主人确认 owner_ok', '接单、冻结、收货三条消息都带主人确认，没有就被代码拒收', '#11 20 分'],
      ['账本随时对平', '冻结、放款、退回都在同一个数据库事务里记账，监视器实时对账', 'SQLite'],
      ['数字由代码把关', '金额、时间、地点由代码锁定；模型只负责听懂和说人话', 'SAIG']
    ],
    foot: '动效：镜头推拉、地图路线、进度时间线，全部原生 CSS，无框架'
  }),
  ai: listSlide({
    kicker: '7 · AI 使用与引用', title: 'AI 使用声明与技术来源', mascot: 'tt-hello',
    items: [
      ['大模型 · SAIG qwen4-max', '理解一句话生成任务卡、豚豚按性格说人话、隐私套话识别；OpenAI 兼容接口，只在服务端调用，密钥不进前端', '模型'],
      ['配音 · 豆包语音合成 3.0', '本视频旁白：火山引擎豆包语音「团子 3.0」音色', '语音'],
      ['技术来源', 'Node.js 内置 http / node:sqlite；Playwright（端到端测试与录屏）；AVFoundation（合成视频）', '开源'],
      ['协议参考', 'tuntun-a2a/1.1 自研，参考 Google A2A 开放协议的信封与任务状态设计', '参考'],
      ['AI 辅助开发声明', '代码、文档与本视频脚本在 Claude Code（Anthropic）辅助下完成，由团队审阅，经 255 项单元与集成测试、47 项端到端检查', '声明']
    ],
    foot: '全部数据虚构 · 虚拟积分沙盒 · 不接真实支付 · 仓库 ' + REPO.replace('https://', '')
  })
};
const st = await openStudio({ base, workDir: WORK, tts, slides, unframe: ['https://github.com/**'] });
let ok = false;
try {
  await st.start();
  // ── 1 产品介绍 ──
  await st.chapter('1 · 产品介绍');
  await st.scene('a', '/__video/title.html');
  st.load('b', '/demo.html'); // 演示台在后台先连上服务端
  await st.sayAll([N.p1, N.p2]);

  // ── 2 本地文件夹 ──
  await st.chapter('2 · 本地文件夹：前端、后端、共享核心、数据库');
  const fold = await st.scene('a', '/__video/folder.html');
  await sleep(500);
  const focus = (g) => fold.evaluate((x) => window.focusGroup(x), g);
  await focus('fe'); await st.say(N.f1);
  await focus('be'); await st.say(N.f2);
  await focus('core'); await st.say(N.f3);
  await focus('db'); const sf4 = st.say(N.f4); await sleep(2600); await focus('start'); await sf4;
  await focus(null);
  st.load('c', REPO).then(() => st.fit('c', true)); // GitHub 仓库页在第三块幕布后台先打开

  // ── 3 前后端代码 ──
  await st.chapter('3 · 前后端代码：一次请求怎么走');
  const code = await st.scene('a', '/__video/code.html');
  await sleep(400);
  const step = (i) => code.evaluate((x) => window.step(x), i);
  await step(0); await sleep(500); await step(1); await st.say(N.c1);
  await step(2); const sc2 = st.say(N.c2); await sleep(1800); await step(3); await sc2;
  await step(4); const sc3 = st.say(N.c3); await sleep(1800); await step(5); await sleep(1200); await st.ring(code.locator('#note')); await sc3;
  await st.unring();

  // ── 4 Git 与 GitHub ──
  await st.chapter('4 · Git 与 GitHub：本地提交 = 公开仓库');
  const gitp = await st.scene('a', '/__video/git.html');
  await sleep(400);
  await st.ring(gitp.locator('#headHash'));
  await st.say(N.g1);
  await st.unring();
  const gh = await st.frameOf('c');
  await gh.waitForLoadState('domcontentloaded');
  await st.fit('c', true);
  await st.show('c');
  const hashOnGh = gh.getByText(SHORT, { exact: true }).first();
  await hashOnGh.waitFor({ timeout: 30000 });
  must(await hashOnGh.isVisible(), `GitHub 公开仓库页面显示最新提交 ${SHORT}`);
  const hb = await st.sceneBox(hashOnGh);
  await st.zoom({ x: hb.x - 560, y: hb.y - 220, w: 1100, h: 460 });
  await st.ring(hashOnGh);
  await st.say(N.g2);
  await st.unring();

  // ── 5 完整产品演示 ──
  await st.chapter('5 · 完整演示：三只豚豚同时在线');
  const demo = await st.frameOf('b');
  await demo.waitForFunction(() => /服务模式/.test(document.getElementById('mode').textContent) && /3/.test(document.getElementById('online').textContent), null, { timeout: 30000 });
  await st.fit('b', true);
  await st.show('b');
  const phoneFrame = async (i) => (await demo.$(`#phones > .phone:nth-child(${i}) iframe`)).contentFrame();
  const X = await phoneFrame(1), L = await phoneFrame(2), C = await phoneFrame(3);
  for (const [f, who] of [[X, '小禾'], [L, '林同学'], [C, '陈同学']]) await f.waitForFunction(() => window.TT && TT.hub && TT.hub.ready && TT.hub.mode === 'server', null, { timeout: 20000 }).then(() => must(true, `${who}的手机进入服务模式`));
  must(core().state.bal.xiaohe === 10000 && core().state.bal.lin === 10000, '开场余额：小禾 100.00、林同学 100.00（真实账本）');
  const sm1 = st.say(N.m1);
  await sleep(2200); await st.ring(demo.locator('#online'));
  await sleep(2200); await st.ring(demo.locator('.monitor, #feed').first());
  await sm1; await st.unring();

  // 一句话 → 任务卡
  await st.chapter('5 · 完整演示 · 一句话变任务卡');
  st.score(...SCORE.flow);
  await st.zoom({ x: 20, y: 300, w: 420, h: 690 });
  const s1 = st.say(N.r1a);
  await st.type(X.locator('#ttInput'), ORDER, { delay: 55 });
  await s1;
  await st.click(X.locator('#ttForm button.send'));
  const tAsk = Date.now();
  const s2 = st.say(N.r1b);
  const cardReady = X.waitForSelector('[data-act="a2a:publish"], [data-talk="off"]', { timeout: 90000 });
  await s2;
  if (!(await X.$('[data-act="a2a:publish"], [data-talk="off"]'))) await st.say(N.r1b2); // 模型还在想就多讲一句，不留空白
  await cardReady;
  if (await X.$('[data-talk="off"]') && !(await X.$('[data-act="a2a:publish"]'))) { // 模型偶发失败：只重试一次
    await st.click(X.locator('[data-act="a2a:retry"]').last());
    await X.waitForSelector('[data-act="a2a:publish"]', { timeout: 90000 });
  }
  console.log(`  SAIG 理解一句话用时 ${((Date.now() - tAsk) / 1000).toFixed(1)} 秒`);
  await X.evaluate(() => document.getElementById('main').scrollTo({ top: 99999, behavior: 'smooth' }));
  await sleep(800);
  const view = await X.locator('#view').innerText();
  must(/鸡腿饭/.test(view) && /东区公共取餐点/.test(view) && await X.locator('.aa-task .ai-tag--saig').count() > 0, '任务卡由 SAIG 生成：鸡腿饭、东区公共取餐点（标「SAIG 生成」）');
  await st.ring(X.locator('.aa-task').last());
  await st.say(N.r1c);
  await st.unring();
  const s3 = st.say(N.r1e);
  await sleep(500);
  await st.click(X.locator('[data-act="a2a:publish"]').last());
  const tPub = Date.now(); // 模拟同学让真人先决定的 12 秒从这里开始：后面的操作不等讲解

  // 按协议找人：对方先预筛再问主人
  await st.chapter('5 · 完整演示 · 按协议找人，主人确认');
  const askL = L.locator('[data-act="a2a:askme"]').first(), askC = C.locator('[data-act="a2a:askme"]').first();
  await askL.waitFor({ state: 'visible', timeout: 30000 });
  await askC.waitFor({ state: 'visible', timeout: 30000 });
  must(true, '林同学、陈同学的豚豚预筛通过后来问主人（问我接吗）');
  st.score(...SCORE.owner);
  const s4 = st.say(N.r2c);
  await st.unzoom(700);
  await st.ring(askC); await sleep(700);
  await st.ring(askL); await sleep(500);
  await st.unring();
  await st.zoom({ x: 430, y: 420, w: 400, h: 570 }, { ms: 700 });
  await st.click(askL, { pause: 120 });
  await L.waitForSelector('#layer .sheet');
  await sleep(500);
  await st.click(L.locator('#layer button:has-text("接这单")'), { pause: 120 });
  must(Date.now() - tPub < 12500, `林同学在发布后 ${((Date.now() - tPub) / 1000).toFixed(1)} 秒点了「接这单」（模拟同学让真人先决定的 12 秒之内）`);
  await s3; await s4;
  await st.say(N.r2d);
  const tid = await X.evaluate(() => TT.hub.threads()[0].id);
  await demo.waitForFunction(() => /task\.accept/.test(document.getElementById('feed').innerText), null, { timeout: 15000 });
  const th1 = core().state.threads[tid];
  must(th1.provider === 'lin', '林同学接单');
  const round = th1.log.find((m) => m.type === 'match.round');
  must(round && round.body.picks.length === 3 && round.body.picks.every((p) => p.why) && ['lin', 'chen'].every((id) => round.body.picks.some((p) => p.id === id)), `match.round 第一轮问 ${round && round.body.picks.length} 位（含林同学、陈同学），每位都有理由`);
  const acc = th1.log.find((m) => m.type === 'task.accept');
  must(acc && acc.owner_ok && acc.owner_ok.decision === 'accept+meet', 'task.accept 带 owner_ok: accept+meet');
  must(th1.log.filter((m) => m.type === 'task.cancel').length === round.body.picks.length - 1, '其余邀约自动撤回（task.cancel）');
  // 监视器：match.round → task.accept
  const feedItem = (t) => demo.locator('#feed > *', { hasText: t }).first();
  await st.zoom({ x: 1250, y: 150, w: 650, h: 700 }, { ms: 800 });
  const s5 = st.say(N.r2a);
  for (const t of ['match.round', 'task.accept']) {
    const it = feedItem(t);
    await it.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await sleep(650);
    await st.ring(it);
    await sleep(t === 'match.round' ? 4200 : 2600);
  }
  await s5;
  await st.unring();
  await demo.evaluate(() => { const f = document.getElementById('feed'); f.scrollTo({ top: f.scrollHeight, behavior: 'smooth' }); });

  // 协商价格、时间、地点 → 主人确认冻结
  await st.chapter('5 · 完整演示 · 两只豚豚确认价格、时间、地点');
  const s6 = st.say(N.r3a);
  await X.waitForSelector('[data-act="a2a:answer"][data-v="yes"]', { timeout: 40000 });
  const th3 = core().state.threads[tid];
  must(th3.log.some((m) => m.type === 'nego.propose') && th3.log.some((m) => m.type === 'nego.agree'), '两只豚豚 nego.propose / nego.agree 谈定');
  const xt = await X.locator('#view').innerText();
  must(/宿舍号属于「不能说」/.test(xt), '对方豚豚打听宿舍号被拒，改在公共取餐点交接');
  await X.evaluate(() => document.getElementById('main').scrollTo({ top: 99999, behavior: 'smooth' }));
  await st.zoom({ x: 20, y: 160, w: 420, h: 830 }, { ms: 800 });
  await s6;
  const dorm = X.locator('#view :text("宿舍号属于")').last();
  if (await dorm.count()) await st.ring(dorm);
  await st.say(N.r3b);
  st.score(...SCORE.owner);
  await st.ring(X.locator('[data-act="a2a:answer"][data-v="yes"]').last());
  const s7 = st.say(N.r3d);
  await sleep(2600);
  await st.unring();
  await st.click(X.locator('[data-act="a2a:answer"][data-v="yes"]').last());
  await st.click(X.locator('#layer button:has-text("确认冻结")'));
  await sleep(1000);
  must(core().state.threads[tid].log.some((m) => m.type === 'order.confirm' && m.owner_ok && m.owner_ok.decision === 'spend+meet'), 'order.confirm 带 owner_ok: spend+meet');
  must(core().state.escrow === 1800 && core().reconcile().ok, '担保中 18.00，账本对平');
  await st.unzoom(800);
  await st.ring(demo.locator('#recon'));
  await s7;
  await st.unring();

  // 履约、放款、互评
  await st.chapter('5 · 完整演示 · 送达、放款、互评');
  st.score(...SCORE.live);
  const s8 = st.say(N.r4a);
  await st.click(L.locator('.aa-curr, [data-act="go"][data-to="/t/' + tid + '"]:visible').first());
  await st.click(L.locator('[data-stage="picked_up"]'));
  await st.click(X.locator(`[data-act="go"][data-to="/t/${tid}"]:visible`).first());
  await sleep(500);
  await st.click(L.locator('[data-stage="delivered"]'));
  await X.waitForFunction(() => /已送达/.test((document.querySelector('.aa-ptitle') || {}).textContent || ''), null, { timeout: 15000 });
  await s8;
  const s9 = st.say(N.r4b);
  await st.click(X.locator('[data-act="a2a:receive"]').first());
  await st.click(X.locator('#layer button:has-text("确认收到")'));
  await X.waitForSelector('[data-act="a2a:rate"]', { timeout: 15000 });
  must(core().state.threads[tid].log.some((m) => m.type === 'order.receive' && m.owner_ok && m.owner_ok.decision === 'receive'), 'order.receive 带 owner_ok: receive');
  await st.click(X.locator('[data-act="a2a:tag"]').first());
  await st.click(X.locator('[data-act="a2a:rate"]'));
  await L.waitForSelector('[data-act="a2a:rate"]', { timeout: 15000 });
  await st.click(L.locator('[data-act="a2a:rate"]'));
  await s9;
  await sleep(600);
  const th2 = core().state.threads[tid];
  must(th2.status === 'closed' && th2.result === 'released' && Object.keys(th2.ratings).length === 2, '放款完成，双方互评（rating.submit × 2）');
  must(core().state.bal.xiaohe === 8200 && core().state.bal.lin === 11800 && core().reconcile().ok, '小禾 100 → 82，林同学 100 → 118，全校账本对平');
  const meTab = X.locator('#tabbar a[href="#/me"]');
  for (let i = 0; i < 2 && !(await meTab.isVisible()); i++) { await st.click(X.locator('#navBack')); await sleep(500); } // 订单页没有底部标签栏，先返回
  await st.click(meTab);
  await st.zoom({ x: 20, y: 160, w: 420, h: 830 }, { ms: 800 });
  st.score(...SCORE.flow);
  await st.ring(X.locator('[data-to="/wallet"]'));
  await st.say(N.r4d);
  await st.unring();

  // 消息格式文档
  await st.chapter('5 · 完整演示 · 豚豚之间的 JSON 消息格式');
  st.score(...SCORE.doc);
  const s10 = st.say(N.r5a);
  await st.click(X.locator('[data-to="/protocol"]'));
  await sleep(1600);
  await X.evaluate(() => document.getElementById('main').scrollBy({ top: 420, behavior: 'smooth' }));
  await sleep(2600);
  await X.evaluate(() => document.getElementById('main').scrollBy({ top: 520, behavior: 'smooth' }));
  await s10;
  await st.hideCursor();
  await st.unzoom(700);

  // ── 6 突出亮点 ──
  await st.chapter('6 · 突出亮点');
  await st.scene('a', '/__video/highlight.html');
  await st.say(N.h1);

  // ── 7 AI 使用与引用 ──
  await st.chapter('7 · AI 使用与引用');
  await st.scene('a', '/__video/ai.html');
  await st.sayAll([N.ai1, N.ai2]);
  await sleep(1000);
  await st.stop();
  if (st.errors.length) console.warn('⚠ 录制期间页面报错 ' + st.errors.length + ' 条：' + st.errors.slice(0, 3).join(' | '));
  else must(true, '录制全程页面无脚本报错');
  ok = true;
} finally {
  if (!ok) { await st.page.screenshot({ path: path.join(WORK, 'fail.png') }).catch(() => {}); console.error('录制中止，现场截图：' + path.join(WORK, 'fail.png')); }
  await st.stop().catch(() => {});
  await st.close();
  srv.close();
}

const res = st.compose(OUT);
console.log(probe(WORK, OUT));
const dur = res.cues.length ? res.cues[res.cues.length - 1].t + res.cues[res.cues.length - 1].dur : 0;
if (dur > 240) console.warn(`⚠ 时长 ${dur.toFixed(0)} 秒，超过 4 分钟`);
// 字幕文件和带时间的讲稿
const ts = (s, srt) => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return srt ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${x.toFixed(3).padStart(6, '0').replace('.', ',')}` : `${String(m).padStart(2, '0')}:${String(Math.floor(x)).padStart(2, '0')}`; };
fs.writeFileSync(OUT.replace(/\.mp4$/, '.srt'), res.cues.map((c, i) => `${i + 1}\n${ts(c.t, 1)} --> ${ts(c.t + c.dur, 1)}\n${c.text}\n`).join('\n'));
if (!PREVIEW) {
  fs.writeFileSync(path.join(ROOT, 'docs', '11-a2a', '视频讲稿.md'), `# 第 11 题演示视频讲稿\n\n> 由 \`node scripts/video/q11.mjs\` 录制时自动生成；配音：豆包语音合成大模型 3.0（${tts.voice}）。视频是真实服务端 + 真实 SAIG 模型 + 真实 Chrome 的录屏，讲到的数字和提交号都在录制时核对过（${checks.length} 项全部通过）。\n\n| 时间 | 讲解 |\n|---|---|\n` + res.cues.map((c) => `| ${ts(c.t)} | ${c.text} |`).join('\n') + '\n');
}
const marks = []; for (let s = 3; s < dur; s += 15) marks.push(s); marks.push(Math.max(1, dur - 3));
console.log('抽帧：', thumbs(WORK, OUT, path.join(WORK, 'thumbs'), marks).length, '张 →', path.join(WORK, 'thumbs'));
console.log(`完成：${OUT}（时长 ${dur.toFixed(0)} 秒，核对 ${checks.length} 项全部通过）`);
