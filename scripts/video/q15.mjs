// 第 15 题演示视频（按评委评分表 7 段，控制在 4 分钟内）：
//   1 产品介绍 → 2 本地文件夹 → 3 前后端代码 → 4 Git 与 GitHub → 5 完整产品演示 → 6 突出亮点 → 7 AI 使用与引用
//   node scripts/video/q15.mjs              豆包语音合成 3.0 配音（.env 里 DOUBAO_TTS_*），输出 ../提交视频/SAIG-15-演示视频.mp4
//   node scripts/video/q15.mjs --preview    系统语音预览，只核对画面和节奏，输出到 ../提交视频/预览/
//   node scripts/video/q15.mjs --tts-only   只合成配音、打印每句时长后退出（不录制）
// 真实服务端 + 真实 SAIG 模型 + 真实 Chrome 点击；讲到的每个数字、每个提交号都在录制时核对，不一致就中止，不出片。
// 演示的是需求匹配实验室（index.html#/matchlab）：一句话发需求 → 逐轮派单（每轮 ≤3 位）→ 完整排序 → 连发 10 单 → 压测 → 说明文档。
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
const TTMatch = require('../../src/core/matching.js');
const TTWorld = require('../../src/core/world.js');
const TTCredit = require('../../src/core/credit.js');
const PREVIEW = process.argv.includes('--preview');
const TTS_ONLY = process.argv.includes('--tts-only');
const WORK = process.env.VIDEO_WORK || path.join(os.tmpdir(), 'tuntun-video-15');
const OUT_DIR = path.join(ROOT, '..', '提交视频', PREVIEW ? '预览' : '');
const OUT = path.join(OUT_DIR, PREVIEW ? 'SAIG-15-演示视频-预览（系统语音）.mp4' : 'SAIG-15-演示视频.mp4');
const REPO = 'https://github.com/zhengsuanfa/tuntun-huzhu';
const LS = 'tuntun/v1/'; // 小程序 localStorage 键前缀（src/ui/shell.js）

// 导师的第一单：一句话发需求（交给 SAIG 理解）；期望理解成实验室的默认需求，清空现场记录后结果可复现
const SENTENCE = '北门驿站有个快递，帮我拿到教学楼A，一小时内，给3积分';
const REQ = { kind: '快递', pickup: 'north_gate', dropoff: 'teach_a', deadline: 60, fee: 3, requester: 'xiaohe' };

// 题面（guide.html 第 15 题）
const Q = {
  no: '15', product: '豚豚互助', title: '需求匹配：派给最合适的几个豚豚', level: 'B', score: 60,
  bg: '一条求助群发给所有人会变成骚扰，要先派给最可能接的几个人。',
  reqs: ['自己虚构同学和求助数据（题目不提供素材）', '按距离、空闲时间、意愿、信用给候选人排序', '每次最多问 3 个豚豚，没人接再扩大范围', '解释为什么选了这几个人；验收时导师现场发求助'],
  criteria: [['导师现场发 10 条求助，平均 3 轮内有人接', 35], ['每轮不超过 3 人', 25], ['排序理由可读', 20], ['说明完整', 20]],
  red: ['不使用任何真实学生信息', '虚拟积分 · 不接真实支付']
};
const SCORE = {
  ten: ['导师现场发 10 条求助，平均 3 轮内有人接', 35],
  per3: ['每轮不超过 3 人', 25],
  why: ['排序理由可读', 20],
  doc: ['说明完整', 20]
};

const checks = [];
function must(cond, what) { checks.push([!!cond, what]); console.log((cond ? '✓ ' : '✗ ') + what); if (!cond) throw new Error('核对失败：' + what); }

// ── 录制前核对：本地最新提交 = GitHub 公开仓库 main（直接问远端，不看本地缓存）──
const gi = gitInfo(ROOT);
const headFull = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
const remoteFull = (execFileSync('git', ['ls-remote', 'origin', 'refs/heads/main'], { cwd: ROOT, encoding: 'utf8', timeout: 30000 }).split(/\s+/)[0] || '').trim();
const SHORT = headFull.slice(0, 7);
if (!TTS_ONLY) must(remoteFull && remoteFull === headFull, `本地最新提交 ${SHORT} = GitHub 公开仓库 main 的最新提交（git ls-remote）`);

// 题面与演示导航一致
const guideSrc = fs.readFileSync(path.join(ROOT, 'guide.html'), 'utf8');
must(guideSrc.includes(`title: '${Q.title}', level: '${Q.level}', score: ${Q.score}`) && guideSrc.includes('criteria: ' + JSON.stringify(Q.criteria).replace(/"/g, "'").replace(/,/g, ', ').replace(/\], \[/g, '], [')), '题目卡与演示导航 guide.html 第 15 题的题面、评分标准一致');

// 匹配引擎的公开常量
must(TTMatch.PER_ROUND === 3 && TTMatch.RADII[0] === 500 && TTMatch.RADII[1] === 800 && TTMatch.MAX_ROUNDS === 6, '匹配引擎：每轮最多 3 位，半径 500 → 800 米 → 全校，没人接按 6 轮从严计');
const WT = TTMatch.WEIGHTS;
must(WT.distance === 0.3 && WT.time === 0.2 && WT.willingness === 0.35 && WT.credit === 0.15, '排序权重：距离 30%、时间 20%、意愿 35%、信用 15%');
must(TTWorld.CLASSMATES.length === 24, '模拟数据集：world.js 虚构 24 位同学');
// 共享核心：浏览器和服务端加载同一份 matching.js；真实互助单里服务端每轮调用 pickRound，写成 match.round
const a2aSrc = fs.readFileSync(path.join(ROOT, 'src/core/a2a.js'), 'utf8');
must(/req\('\.\/matching\.js'\)/.test(a2aSrc) && /M\.pickRound\(/.test(a2aSrc) && /'match\.round'/.test(a2aSrc) && fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').includes('src/core/matching.js'), '同一份 src/core/matching.js：浏览器加载、服务端 A2A 核心 require 并每轮调用 pickRound');
// 前端不直连数据库、不碰模型密钥
const srcFiles = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', 'src', 'index.html', 'demo.html', 'guide.html', 'admin.html'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
must(srcFiles.length > 20 && srcFiles.every((f) => !/sqlite|SAIG_API_KEY/i.test(fs.readFileSync(path.join(ROOT, f), 'utf8'))), `前端页面与共享核心 ${srcFiles.length} 个文件里没有数据库连接、没有模型密钥`);

// 自动化测试（匹配引擎 + 模型接入）
let TESTS = 0;
{
  let out = '';
  try { out = execFileSync(process.execPath, ['--test', 'tests/matching.test.js', 'tests/match-ai.test.js'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 }); } catch (e) { out = String(e.stdout || '') + '\n# fail 1'; }
  const pass = Number((out.match(/^# pass (\d+)/m) || [])[1] || 0), fail = Number((out.match(/^# fail (\d+)/m) || [])[1] || 0);
  TESTS = pass;
  must(pass > 0 && fail === 0, `匹配引擎与模型接入测试 ${pass} 项全部通过（node --test）`);
}

// 第一单（默认需求，现场记录为空 → 种子 1、没人在忙）在 Node 里用同一个引擎先算一遍；页面上的结果要和它一致
const KIND_LABEL = { '带饭': '带饭', '快递': '快递代取', '代取': '物品代取', '辅导': '学习辅导' };
const ITEM = { '带饭': '一份晚饭', '快递': '小件快递', '代取': '打印好的资料', '辅导': '高数作业答疑' };
const taskOf = (req) => ({ // 与 src/ui/pages/matchlab.js 的 taskOf 相同
  kind: req.kind, title: KIND_LABEL[req.kind] + ' · ' + ITEM[req.kind], item: ITEM[req.kind],
  pickup: req.pickup, dropoff: req.dropoff, deadlineMin: req.deadline, deadlineText: '今天 ' + TTMatch.clock(req.deadline) + ' 前',
  fee: req.fee, budget: 0, requester: req.requester, note: '导师现场发单（虚构）'
});
const busyFrom = (entries) => { const b = {}; entries.forEach((e) => { if (e && e.busy && e.busy.id) b[e.busy.id] = (b[e.busy.id] || []).concat([e.busy.window]); }); return b; };
const CREDIT0 = TTCredit.scoreMap(TTCredit.dataset().orders);
const rank0 = TTMatch.rank(taskOf(REQ), TTWorld.CLASSMATES, { credit: CREDIT0, now: 0, busy: {} });
const ok0 = rank0.filter((x) => !x.blockers.length), bad0 = rank0.filter((x) => x.blockers.length);
const near0 = ok0.filter((x) => x.dist.approach <= TTMatch.RADII[0]).length;
const sim0 = TTMatch.simulate(taskOf(REQ), TTWorld.CLASSMATES, { credit: CREDIT0, now: 0, busy: {} }, 1);
const [R1, R2] = sim0.rounds;
const P1 = R1.asked[0];
const WIN = R2 && R2.asked.find((x) => x.chosen);
const ALSO = R2 && R2.asked.find((x) => x.accepted && !x.chosen);
must(near0 === 2 && ok0.length === 5 && bad0.length === 18, `默认需求预估：500 米内可问 ${near0} 位 · 全校 ${ok0.length} 位 · 跳过 ${bad0.length} 位`);
must(sim0.rounds.length === 2 && R1.radius === 500 && R1.asked.length === 2 && R1.asked.every((x) => !x.accepted) && R2.radius === 800 && R2.asked.length === 3 && WIN && WIN.name === '林同学' && ALSO && ALSO.name === '阿川' && sim0.totalAsked === 5,
  `引擎结果：第 1 轮 500 米问 ${R1.asked.length} 位都婉拒 → 第 2 轮 800 米问 ${R2.asked.length} 位，${WIN && WIN.name}接单、${ALSO && ALSO.name}也愿意，共问 ${sim0.totalAsked} 位`);
must(P1.name === '陆同学' && P1.dist.approach === 495 && P1.slot && P1.slot.text === '17:15 后有空', `第 1 轮第 1 位：${P1.name}，离北门驿站 ${P1.dist.approach} 米、${P1.slot && P1.slot.text}`);
const skipCodes = new Set(bad0.flatMap((x) => x.blockerCodes));
must(['kind', 'dist', 'time'].every((c) => skipCodes.has(c)), '跳过原因含：不接这类单、全程超出上限、截止前没空');
must(JSON.stringify(TTMatch.simulate(taskOf(REQ), TTWorld.CLASSMATES, { credit: CREDIT0, now: 0, busy: {} }, 1).rounds.map((r) => r.asked.map((x) => x.id + x.accepted))) === JSON.stringify(sim0.rounds.map((r) => r.asked.map((x) => x.id + x.accepted))), '同一种子再算一遍结果完全一样（可复现）');
// 压测：种子 1 与种子 1–200（压测记录.md 的数字）
const bench1 = TTMatch.benchmark(10, 1, { credit: CREDIT0 });
const avgs = []; for (let s = 1; s <= 200; s++) avgs.push(TTMatch.benchmark(10, s, { credit: CREDIT0 }).avgRounds);
const MEAN200 = Math.round(avgs.reduce((a, b) => a + b, 0) / avgs.length * 100) / 100, WORST200 = Math.max(...avgs);
const benchDoc = fs.readFileSync(path.join(ROOT, 'docs/15-match/压测记录.md'), 'utf8');
must(bench1.avgRounds === 1.2 && bench1.maxPerRound === 3 && MEAN200 === 1.27 && WORST200 === 2.3 && benchDoc.includes(`平均轮数的均值 ${MEAN200}`) && benchDoc.includes(`${WORST200} 轮`), `压测：种子 1 平均 ${bench1.avgRounds} 轮；种子 1–200 共 2000 单平均 ${MEAN200} 轮、最差一组 ${WORST200} 轮（与压测记录.md 一致）`);
// 说明文档齐全
const shots15 = fs.readdirSync(path.join(ROOT, 'screenshots/15')).filter((f) => f.endsWith('.png'));
must(['README.md', '现场演示.md', '压测记录.md'].every((f) => fs.statSync(path.join(ROOT, 'docs/15-match', f)).size > 500) && shots15.length === 5, `说明文档：README、现场演示、压测记录，关键截图 ${shots15.length} 张`);

// 讲稿：{显示|读法}，字幕显示前半，配音读后半
const N = {
  p1: '这是豚豚互助，参赛第 15 题：需求匹配，派给最合适的几个豚豚。',
  p2: '群发求助就是骚扰：豚豚按距离、时间、意愿和信用排序，每轮最多问 3 位。',
  f1: '本地项目目录：前端页面在 {src/ui|src 下的 ui}，本题是 {matchlab.js|match lab 点 js}；',
  f2: '后端在 server，接口是 {features/match.js|features 下的 match 点 js}；',
  f3: '{src/core|src 下的 core} 是共享核心，匹配引擎前后端共用一份；',
  f4: '数据库是 SQLite，启动用 {npm start|npm start}。',
  c1: '点「派单」，共享核心 TTMatch 先在浏览器里排序、定好每轮问谁；',
  c2: '前端函数 {reasonsFor|reasons for} 把每人的分项 POST 给后端；',
  c3: '后端请 SAIG 模型写成一句理由，',
  c4: '再逐条核对数字，对不上就整批退回。',
  c5: '前端不直连数据库，也不直连模型。',
  g1: '代码用 Git 管理：本地 git log 最新提交 {' + SHORT + '|在这里}；',
  g2: '{右边远端 main 也是 ' + SHORT + '，和 GitHub 公开仓库一致。|右边远端 main 也是同一个提交，和 GitHub 公开仓库一致。}',
  m1: '下面是完整演示：真实服务端、真实 SAIG 模型；24 位同学都是自建的模拟数据。',
  n1: '导师说一句需求，豚豚交给 SAIG 模型理解，自动填进表单。',
  n1b: '模型只负责听懂这句话；派给谁，由公开的公式来算。',
  n2: `预估：500 米内可问 ${near0} 位，全校 ${ok0.length} 位，跳过 ${bad0.length} 位。`,
  r1a: `评分点二，每轮不超过 3 人：第 1 轮只在 500 米内找，只有 ${R1.asked.length} 位合适，就只问 ${R1.asked.length} 位。`,
  r1b: '每一轮只调一次模型写理由，模型改不了排序。',
  r1cS: `理由由 SAIG 写成，小字是规则依据：离北门驿站 ${P1.dist.approach} 米、${P1.slot.text}。两位都婉拒了。`,
  r1cR: `这轮模型理由没通过核对，页面如实用规则理由：离北门驿站 ${P1.dist.approach} 米、${P1.slot.text}。两位都婉拒了。`,
  r2a: `两位都没接，第 2 轮才扩大到 800 米，问 ${R2.asked.length} 位：${WIN.name}接单；${ALSO.name}也愿意，但选了总分更高的${WIN.name}。`,
  r2b: `第 2 轮成交，共问 ${sim0.totalAsked} 位，每轮最多 3 位。`,
  r3a: '评分点三，理由看得懂：排序公式公开，每人的四个分项和接单概率都列出来。',
  r3b: `跳过的 ${bad0.length} 位逐条写原因：不接这类单、路程超出上限、截止前没空，不去打扰。`,
  t1: '评分点一，导师现场发 10 条求助：刚才是第 1 单，再用「随机一单」连发 9 单；',
  t2: '每单都真实派出，先问近的，没人接才扩大；接了单的同学送完前算在忙。',
  t2b: '每派一单，卡片上照样写着这一轮问了谁、为什么。',
  s1: '派单记录保存在本机浏览器里，刷新页面也不丢。',
  b1: `压测：种子 1 平均 ${bench1.avgRounds} 轮；种子 1 到 200 共 2000 单，平均 ${MEAN200} 轮，最差一组 ${WORST200} 轮。`,
  d1: '评分点四，说明完整：演示导航列着本题全部交付物，含 5 张截图和压测记录。',
  d2: '压测记录由代码生成，结果可复现。',
  h1: '亮点：公式公开、结果可复现；每轮最多 3 位；模型只写理由，数字逐条核对。',
  ai1: 'AI 声明：大模型是 SAIG 平台的 {qwen4-max|千问 4 max}，只在服务端调用；配音是豆包语音合成 3.0。',
  ai2: `本项目在 Claude Code 辅助下开发，匹配相关 ${TESTS} 项测试全部通过。谢谢评委。`
};
// 现场记录的结论（录制时按页面真实结果生成，再当场合成这一句）
const tenLine = (avg, maxPer, okN) => `现场记录：10 单平均 ${avg} 轮有人接，每轮最多问 ${maxPer} 位，${okN === 10 ? '10 单全部有人接。' : okN + ' 单有人接；没人接的按 6 轮从严计入。'}`;

const env = readEnv();
const tts = createTTS({ preview: PREVIEW, cacheDir: path.join(WORK, 'tts'), env });
console.log(`配音：${tts.provider}${tts.api ? ' ' + tts.api : ''}（${tts.voice}）`);
await tts.prepare(Object.values(N));
{
  const durs = Object.entries(N).filter(([k]) => !['n1b', 'r1b', 'r1cR'].includes(k)).map(([, l]) => tts.get(l).dur);
  console.log(`旁白合计约 ${durs.reduce((a, b) => a + b, 0).toFixed(0)} 秒（不含备用句、现场记录一句和动作间隙）`);
}
if (TTS_ONLY) process.exit(0);

const srvEnv = { HOST: '127.0.0.1', TUNTUN_ADMIN_PASSWORD: crypto.randomBytes(12).toString('hex') };
for (const [k, v] of Object.entries(env)) if (/^(SAIG_|AI_)/.test(k)) srvEnv[k] = v;
fs.rmSync(path.join(WORK, 'db'), { recursive: true, force: true });
fs.mkdirSync(path.join(WORK, 'db'), { recursive: true });
const DB = path.join(WORK, 'db', 'tuntun.db');
const srv = createServer({ env: srvEnv, dbFile: DB, log: () => {} });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
must(srv.aiConfig && srv.aiConfig.configured && srv.aiConfig.model === 'qwen4-max', `服务端已接真实模型：${srv.aiConfig && srv.aiConfig.model}`);

// 前后端代码：按锚点找真实行号（文件改了也不会指错行）
const lineOf = (file, needle, from = 1) => {
  const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n');
  for (let i = from - 1; i < lines.length; i++) if (lines[i].includes(needle)) return i + 1;
  throw new Error(`${file} 里找不到「${needle}」`);
};
const FE = 'src/ui/pages/matchlab.js', BE = 'server/ai/features/match.js';
const feFn = lineOf(FE, 'function reasonsFor(ctx, key, req, list)');
const feCall = lineOf(FE, "TT.hub.aiCall('/api/ai/match-reasons'", feFn), feCand = lineOf(FE, 'candidates: list.map', feFn);
const feOk = lineOf(FE, "AIR[key] = { st: 'ok'", feFn), feFail = lineOf(FE, "AIR[key] = { st: 'fail' }", feFn), feEnd = lineOf(FE, 'return e;', feFn) + 1;
const beNorm = lineOf(BE, 'function normalize(raw, cands)');
const beOrder = lineOf(BE, 'id !== cands[i].id', beNorm), beNums = lineOf(BE, 'kit.numbersSubset(text, allowedFor(cands[i]))', beNorm);
const beFn = lineOf(BE, 'async function matchReasons(', beNorm), beTask = lineOf(BE, 'const task = readTask(body.task)', beFn), beCands = lineOf(BE, 'const cands = readCandidates(', beFn);
const beChat = lineOf(BE, 'client.chatJSON({', beFn), beVal = lineOf(BE, 'validate: (raw) => normalize(raw, cands)', beFn), beSend = lineOf(BE, 'sendJSON(res, 200', beFn);
lineOf(BE, "'/api/ai/match-reasons': { POST: matchReasons }", beSend);
const slides = {
  title: titleSlide(Q),
  folder: folderPage({ root: ROOT, dbPath: DB }),
  code: codePage({
    root: ROOT, title: '一次「派单」怎么走：前端 → 后端 → 模型',
    chain: [
      { t: '派单页', sub: '导师点「派单」' },
      { t: 'TTMatch 共享核心', sub: '排序 · 每轮 ≤3 位', g: 'core' },
      { t: 'reasonsFor()', sub: 'POST /api/ai/match-reasons', pane: 0, lines: [feCall, feCand] },
      { t: 'match.js 后端', sub: '校验输入 → SAIG', pane: 1, lines: [beTask, beCands, beChat] },
      { t: '逐条核对', sub: '数字 · 顺序 · 隐私', pane: 1, lines: [beOrder, beNums, beVal] },
      { t: '回到页面', sub: 'SAIG 生成 / 规则理由', pane: 0, lines: [feOk, feFail] }
    ],
    panes: [
      { file: FE, from: feFn - 1, to: feEnd, label: '前端关键函数 reasonsFor()', sub: '本轮候选人的分项 → POST 给后端；拿回理由再刷新', marks: [feCall, feCand, feOk, feFail] },
      { file: BE, from: beNorm, to: beSend + 1, label: '后端路由 POST /api/ai/match-reasons', sub: '校验输入 → 模型写理由 → 逐条核对 → 返回', marks: [beOrder, beNums, beTask, beChat, beVal, beSend] }
    ],
    note: '前端不直连数据库、也不直连模型：页面只发 HTTP 请求，密钥和数据库都在服务端'
  }),
  git: gitPage({ root: ROOT, repoUrl: REPO }),
  highlight: listSlide({
    kicker: '6 · 突出亮点', title: '需求匹配背后的亮点', mascot: 'tt-cheer',
    items: [
      ['公式公开、可复现', '总分 = 100 ×（0.30 距离 + 0.20 时间 + 0.35 意愿 + 0.15 信用）；确定性随机数，同一种子结果完全一样', 'TTMatch'],
      ['少打扰', '每轮最多 3 位；硬性不合适的人直接跳过并写明原因；没人接才 500 → 800 米 → 全校', '≤ 3 位'],
      ['模型只写理由', '谁被选中、排第几全由代码算；理由里的数字逐条核对，不合格就回落规则理由', 'SAIG'],
      ['同一引擎进主流程', '真实互助单里服务端每轮调用同一个 pickRound，结果作为 match.round 写进 SQLite', '#11 联动']
    ],
    foot: `压测：种子 1–200 共 2000 单，平均 ${MEAN200} 轮，最差一组 ${WORST200} 轮；任何一轮最多问 3 位`
  }),
  ai: listSlide({
    kicker: '7 · AI 使用与引用', title: 'AI 使用声明与技术来源', mascot: 'tt-hello',
    items: [
      [`大模型 · SAIG ${srv.aiConfig.model}`, '一句话发需求的理解、每位候选人的一句理由；OpenAI 兼容接口，只在服务端调用，密钥不进前端', '模型'],
      ['配音 · 豆包语音合成 3.0', '本视频旁白：火山引擎豆包语音「团子 3.0」音色', '语音'],
      ['技术来源', 'Node.js 内置 http / node:sqlite；Playwright（端到端测试与录屏）；AVFoundation（合成视频）', '开源'],
      ['算法与数据', '多因素加权排序 + 由近及远逐轮扩大；权重与半径用种子 1–500 压测对比选定；24 位同学全部虚构', '参考'],
      ['AI 辅助开发声明', `代码、文档与本视频脚本在 Claude Code（Anthropic）辅助下完成，由团队审阅；匹配相关 ${TESTS} 项测试全部通过`, '声明']
    ],
    foot: '全部数据虚构 · 虚拟积分沙盒 · 不接真实支付 · 仓库 ' + REPO.replace('https://', '')
  })
};
const st = await openStudio({ base, workDir: WORK, tts, slides, unframe: ['https://github.com/**'], label: 'tuntun-video-15' });
const FAST = { pause: 40, after: 220 };
const SEC = []; // 七段的起止时间
const section = async (t) => { SEC.push([t, Date.now() / 1000]); await st.chapter(t); };
let ok = false;
try {
  await st.start();
  // ── 1 产品介绍 ──
  await section('1 · 产品介绍');
  await st.scene('a', '/__video/title.html');
  st.load('b', '/index.html?as=xiaohe#/matchlab'); // 小禾的手机：需求匹配实验室，在后台先连上服务端
  await st.sayAll([N.p1, N.p2]);

  // ── 2 本地文件夹 ──
  await section('2 · 本地文件夹：前端、后端、共享核心、数据库');
  const fold = await st.scene('a', '/__video/folder.html');
  await sleep(500);
  const focus = (g) => fold.evaluate((x) => window.focusGroup(x), g);
  const row = (p) => fold.locator(`.row[data-path="${p}"]`).first();
  await focus('fe'); const sf1 = st.say(N.f1); await sleep(1600); await st.ring(row('src/ui/pages/matchlab.js')); await sf1;
  await focus('be'); const sf2 = st.say(N.f2); await st.ring(row('server/ai/features/match.js')); await sf2;
  await focus('core'); const sf3 = st.say(N.f3); await st.ring(row('src/core/matching.js')); await sf3;
  await st.unring();
  await focus('db'); const sf4 = st.say(N.f4); await sleep(1500); await focus('start'); await sf4;
  await focus(null);

  // ── 3 前后端代码 ──
  await section('3 · 前后端代码：一次派单怎么走');
  const code = await st.scene('a', '/__video/code.html');
  await sleep(400);
  const step = (i) => code.evaluate((x) => window.step(x), i);
  await step(0); await sleep(400); await step(1); await st.say(N.c1);
  await step(2); await st.say(N.c2);
  await step(3); await st.say(N.c3);
  await step(4); await st.say(N.c4);
  await step(5); const sc5 = st.say(N.c5); await sleep(1000); await st.ring(code.locator('#note')); await sc5;
  await st.unring();

  // ── 4 Git 与 GitHub ──
  await section('4 · Git 与 GitHub：本地提交 = 公开仓库');
  const gitp = await st.scene('a', '/__video/git.html');
  await sleep(400);
  const syncTxt = await gitp.locator('#ghSync').innerText(), remTxt = await gitp.locator('#ghRemote').innerText();
  must(remTxt.includes(SHORT) && syncTxt.includes('一致'), `Git 页：本地 HEAD 与远端 main 都是 ${SHORT}，显示「一致」`);
  await st.ring(gitp.locator('#headHash'));
  await st.say(N.g1);
  await st.ring(gitp.locator('#ghRemote'));
  const sg2 = st.say(N.g2);
  await sleep(1800);
  await st.ring(gitp.locator('#ghSync'));
  await sg2;
  await st.unring();

  // ── 5 完整产品演示 ──
  await section('5 · 完整演示：需求匹配实验室');
  const app = await st.frameOf('b');
  await app.waitForFunction(() => window.TT && TT.hub && TT.hub.ready && TT.hub.mode === 'server' && TT.hub.aiOn && TT.hub.aiOn(), null, { timeout: 30000 });
  must(true, '小禾的手机进入服务模式，SAIG 已连接');
  const lsGet = (k) => app.evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), LS + k);
  const creditLive = (await lsGet('credit/live')) || [];
  must(Array.isArray(creditLive) && creditLive.length === 0 && !(await lsGet('matchlab/live')), '现场记录为空、所有人空闲（新开的浏览器）');
  await st.fit('b', true);
  await st.show('b');
  st.load('c', '/guide.html'); // 演示导航在第三块幕布后台先打开（说明文档用）
  const phone = app.locator('#app');
  const PHONE = await st.sceneBox(phone);
  const lookPhone = (ms = 800) => st.zoom({ x: PHONE.x - 10, y: PHONE.y - 6, w: PHONE.w + 20, h: PHONE.h + 12 }, { ms });
  const look = async (loc, { pad = 14, maxH = 900, ms = 900 } = {}) => { const b = await st.sceneBox(loc); await st.zoom({ x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: Math.min(b.h + 2 * pad, maxH) }, { ms }); };
  // 手机内容区滚动：让 sel 停在内容区顶部往下 off 像素处（sel = null 回到顶部）
  const scrollMain = (sel, off = 12) => app.evaluate(([s, o]) => { const m = document.getElementById('main'), e = s ? document.querySelector(s) : null; const top = e ? m.scrollTop + e.getBoundingClientRect().top - m.getBoundingClientRect().top - o : (s === null ? 0 : 99999); m.scrollTo({ top: Math.max(0, top), behavior: 'smooth' }); }, [sel, off]);
  const sm1 = st.say(N.m1);
  await sleep(1500);
  await lookPhone(1000);
  await sm1;

  // 一句话发需求（SAIG 理解）
  await st.chapter('5 · 完整演示 · 导师一句话发需求');
  const tb = await st.sceneBox(app.locator('.ml-task')), pb = await st.sceneBox(app.locator('.ml-preview'));
  await st.zoom({ x: tb.x - 12, y: tb.y - 12, w: tb.w + 24, h: pb.y + pb.h - tb.y + 24 });
  const sn1 = st.say(N.n1);
  await st.type(app.locator('#mlNL'), SENTENCE, { delay: 55 });
  const nlDone = () => app.evaluate(() => { const s = document.querySelector('.ml-nl__st'); return !!s && !s.querySelector('.ai-thinking'); });
  const nlWait = () => app.waitForFunction(() => { const s = document.querySelector('.ml-nl__st'); return !!s && !s.querySelector('.ai-thinking'); }, null, { timeout: 90000 });
  await st.click(app.locator('.ml-nl button[type="submit"]'));
  const tNL = Date.now();
  await sn1;
  if (!(await nlDone())) await st.say(N.n1b); // 模型还在想就多讲一句，不留空白
  await nlWait();
  if (await app.locator('.ml-nl__st--err').count()) { // 模型偶发失败：只重试一次
    console.log('  一句话理解第一次没成功，重试 1 次');
    await st.click(app.locator('.ml-nl button[type="submit"]'));
    await nlWait();
  }
  console.log(`  SAIG 理解一句话用时 ${((Date.now() - tNL) / 1000).toFixed(1)} 秒`);
  const nlTxt = await app.locator('.ml-nl__st').innerText();
  must(await app.locator('.ml-nl__st .ai-tag--saig').count() === 1 && nlTxt.includes('已填入：快递代取 · 北门驿站 → 教学楼 A · 60 分钟内 · 3 积分'), 'SAIG 理解导师的一句话：快递代取 · 北门驿站 → 教学楼 A · 60 分钟内 · 3 积分（标「SAIG 识别」）');
  const last = await lsGet('matchlab/last');
  must(last && JSON.stringify(last.req) === JSON.stringify(REQ), '表单里的需求 = 引擎预算用的需求（小禾发起）');
  await st.ring(app.locator('.ml-nl__st'));
  await sleep(1000);
  await st.unring();
  await scrollMain('.ml-nl', 10); // 填好的表单和下方的预估一起露出来
  await sleep(700);
  const nb = await st.sceneBox(app.locator('.ml-nl')), pb2 = await st.sceneBox(app.locator('.ml-preview'));
  await st.zoom({ x: nb.x - 12, y: nb.y - 12, w: nb.w + 24, h: pb2.y + pb2.h - nb.y + 24 }, { ms: 800 });
  const pvTxt = await app.locator('.ml-preview').innerText();
  must(pvTxt.includes(`500 米内可问 ${near0} 位 · 全校 ${ok0.length} 位 · 跳过 ${bad0.length} 位`), `页面预估：${pvTxt.trim()}`);
  await st.ring(app.locator('.ml-preview'));
  await st.say(N.n2);
  await st.unring();

  // 派单：第 1 轮只问 500 米内的 2 位
  await st.chapter('5 · 完整演示 · 每轮最多问 3 位，没人接再扩大');
  await lookPhone(700);
  st.score(...SCORE.per3);
  await st.click(app.locator('[data-act="ml:dispatch"]'));
  await app.waitForSelector('#ml-r1');
  const tR1 = Date.now();
  const r1 = app.locator('#ml-r1');
  const sr1 = st.say(N.r1a);
  await look(r1, { maxH: 600 });
  await st.ring(r1.locator('.ml-rhead'));
  const r1Names = await r1.locator('.ml-cand__name b').allInnerTexts();
  must(r1Names.length === R1.asked.length && r1Names.join() === R1.asked.map((x) => x.name).join() && /500 米内 · 问 2 位/.test(await r1.locator('.ml-rhead').innerText()), `页面第 1 轮：北门驿站 500 米内问 ${r1Names.length} 位（${r1Names.join('、')}），与引擎一致`);
  await sleep(2600);
  await st.ring(r1.locator('.ml-rnote'));
  await sr1;
  await st.unring();
  if (await r1.locator('.ai-thinking').count()) await st.say(N.r1b);
  await app.waitForFunction(() => !document.querySelector('#ml-r1 .ai-thinking'), null, { timeout: 90000 });
  console.log(`  SAIG 写第 1 轮理由用时 ${((Date.now() - tR1) / 1000).toFixed(1)} 秒`);
  const saigN = await r1.locator('.ai-tag--saig').count(), ruleN = await r1.locator('.ai-tag--rule').count();
  const basis = await r1.locator('.ml-basis').allInnerTexts();
  must(saigN === 2 ? basis.length === 2 && basis[0].includes(P1.why) : ruleN === 2, saigN === 2 ? '第 1 轮 2 条理由由 SAIG 写成（标「SAIG 生成」），下方保留规则依据' : '第 1 轮模型理由没通过核对，2 张卡片如实标「规则模板」');
  must((await r1.locator('.ml-reply--no').count()) === 2, '第 1 轮 2 位都婉拒，原因写在卡片上');
  const first = r1.locator('.ml-cand').first();
  const sr1c = st.say(saigN === 2 ? N.r1cS : N.r1cR);
  await st.ring(first.locator('.ml-why'));
  await sleep(2600);
  if (saigN === 2) { await st.ring(first.locator('.ml-basis')); await sleep(2600); }
  await st.ring(r1.locator('.ml-reply').last());
  await sr1c;
  await st.unring();

  // 第 2 轮：扩大到 800 米，林同学接单
  await lookPhone(700);
  await st.click(app.locator('[data-act="ml:next"]'));
  await app.waitForSelector('#ml-r2');
  const r2 = app.locator('#ml-r2');
  const sr2 = st.say(N.r2a);
  await sleep(500);
  await look(r2, { maxH: 640 });
  await st.ring(r2.locator('.ml-rhead'));
  const r2Names = await r2.locator('.ml-cand__name b').allInnerTexts();
  const winName = await r2.locator('.ml-cand--win .ml-cand__name b').innerText();
  must(r2Names.join() === R2.asked.map((x) => x.name).join() && /800 米内 · 问 3 位/.test(await r2.locator('.ml-rhead').innerText()) && winName === WIN.name, `页面第 2 轮：扩大到 800 米问 ${r2Names.length} 位（${r2Names.join('、')}），${winName}接单`);
  await sleep(3200);
  await st.ring(r2.locator('.ml-cand--win'));
  await sr2;
  await scrollMain('#ml-done', 260);
  await sleep(700);
  await lookPhone(700);
  const doneTxt = await app.locator('#ml-done').innerText();
  must(doneTxt.includes(`${WIN.name}接单啦`) && doneTxt.includes(`第 2 轮成交 · 共问 ${sim0.totalAsked} 位 · 每轮 ≤ 3 位`), `成交卡：第 2 轮成交 · 共问 ${sim0.totalAsked} 位 · 每轮 ≤ 3 位`);
  await st.ring(app.locator('#ml-done'));
  await st.say(N.r2b);
  await st.unring();

  // 完整排序：公开公式、四个分项、跳过原因
  await st.chapter('5 · 完整演示 · 排序公式公开，理由看得懂');
  st.score(...SCORE.why);
  await st.click(app.locator('.ml-nav [data-to="/matchlab/rank"]'));
  await app.waitForSelector('.ml-wcard');
  const sr3 = st.say(N.r3a);
  await look(app.locator('.ml-wcard'), { maxH: 560 });
  const fml = await app.locator('.ml-formula').innerText();
  must(fml.replace(/\s+/g, '') === '总分=100×(0.30×距离+0.20×时间+0.35×意愿+0.15×信用)', `页面公开公式：${fml.replace(/\s+/g, ' ').trim()}`);
  await st.ring(app.locator('.ml-formula'));
  await sleep(3200);
  await scrollMain('.ml-rlist', 150);
  await sleep(800);
  await lookPhone(700);
  const rrows = app.locator('.ml-rlist .ml-rrow');
  must(await rrows.count() === ok0.length && await app.locator('.ml-rlist .ml-part').count() === ok0.length * 4, `可以问的 ${ok0.length} 位，每人距离、时间、意愿、信用四个分项条 + 接单概率`);
  await st.ring(rrows.first());
  await sr3;
  await scrollMain('.ml-slist', 200);
  await sleep(800);
  const srows = app.locator('.ml-slist .ml-srow');
  must(await srows.count() === bad0.length, `跳过的 ${bad0.length} 位逐条写原因`);
  await st.ring(srows.nth(1));
  const sr3b = st.say(N.r3b);
  await sleep(3000);
  await st.ring(srows.nth(3));
  await sr3b;
  await st.unring();

  // 导师现场连发 10 单
  await st.chapter('5 · 完整演示 · 导师现场连发 10 单');
  st.score(...SCORE.ten);
  await st.unzoom(500); await lookPhone(600);
  await st.click(app.locator('.ml-nav [data-to="/matchlab"]'));
  await app.waitForSelector('.ml-edit');
  const st1 = st.say(N.t1); const st2 = st.say(N.t2); const st2b = st.say(N.t2b);
  for (let i = 2; i <= 10; i++) {
    await app.locator('.ml-edit').click(); await sleep(250); // 回到发单页（真实点击，光标只演示「派单」）
    await app.locator('[data-act="ml:random"]').click(); await sleep(350);
    await st.click(app.locator('[data-act="ml:dispatch"]'), FAST);
    await app.waitForSelector('.ml-edit');
  }
  const log = await lsGet('matchlab/live');
  must(Array.isArray(log) && log.length === 10, '现场记录 10 单（第 1 单一句话 + 9 单随机）');
  const credit = TTCredit.scoreMap(TTCredit.dataset().orders.concat((await lsGet('credit/live')) || []));
  const bad = log.filter((e, i) => {
    const s = TTMatch.simulate(taskOf(e.req), TTWorld.CLASSMATES, { credit, now: 0, busy: busyFrom(log.slice(0, i)) }, e.seed);
    return !(s.roundsUsed === e.rounds && s.accepted === e.accepted && (s.acceptedName || null) === (e.name || null) && JSON.stringify(s.rounds.map((r) => r.asked.length)) === JSON.stringify(e.perRound));
  });
  must(bad.length === 0 && log[0].rounds === 2 && log[0].name === WIN.name, '10 单逐单用同一个引擎复算：轮数、每轮人数、谁接，和页面完全一致');
  const avg = Math.round(log.reduce((a, e) => a + (e.accepted ? e.rounds : TTMatch.MAX_ROUNDS), 0) / log.length * 100) / 100;
  const maxPer = Math.max(...log.flatMap((e) => e.perRound.concat([0])));
  const okN = log.filter((e) => e.accepted).length;
  must(avg <= 3 && maxPer <= 3, `10 单平均 ${avg} 轮（没人接按 6 轮从严计）≤ 3；每轮最多问 ${maxPer} 位 ≤ 3；${okN}/10 有人接`);
  console.log('  10 单：' + log.map((e) => (e.accepted ? `第${e.rounds}轮${e.name}` : `${e.rounds}轮无人接`)).join(' · '));
  const T3 = tenLine(avg, maxPer, okN);
  const prep = tts.prepare([T3]); // 当场合成这一句（数字来自页面真实结果）
  await st.click(app.locator('.ml-edit'), FAST);
  await scrollMain('.ml-log', 120);
  await sleep(900);
  await look(app.locator('.ml-log'), { maxH: 640 });
  const kp = (await app.locator('.ml-log .kpis').innerText()).replace(/\s+/g, ' ');
  must(kp.includes(`平均轮数 ${avg}`) && kp.includes(`每轮最多问 ${maxPer} 位`) && kp.includes(`有人接 ${okN}/10`), `页面现场记录：${kp.trim()}`);
  await st.ring(app.locator('.ml-log .kpis'));
  await prep; await st1; await st2; await st2b;
  await st.say(T3);
  await st.unring();

  // 数据保存：刷新页面，现场记录还在
  const ss1 = st.say(N.s1);
  await app.evaluate(() => location.reload()).catch(() => {});
  await app.waitForFunction(() => window.TT && TT.hub && TT.hub.ready && document.querySelector('.ml-edit'), null, { timeout: 30000 });
  await sleep(400);
  await st.click(app.locator('.ml-edit'), FAST);
  await scrollMain('.ml-log', 120);
  await sleep(800);
  await look(app.locator('.ml-log'), { maxH: 640, ms: 600 });
  const kp2 = (await app.locator('.ml-log .kpis').innerText()).replace(/\s+/g, ' ');
  must(/已派 10 单/.test(await app.locator('.ml-log .sec-title').innerText()) && kp2 === kp, '刷新页面后现场记录仍是 10 单，数字不变（保存在浏览器本地）');
  await st.ring(app.locator('.ml-log .sec-title'));
  await ss1;
  await st.unring();

  // 10 单压测
  await lookPhone(600);
  await scrollMain(null);
  await sleep(500);
  await st.click(app.locator('.ml-nav [data-to="/matchlab/bench"]'));
  await app.waitForSelector('.ml-bhead');
  await look(app.locator('.ml-bhead'), { maxH: 560 });
  const bk = (await app.locator('.ml-bhead .kpis').innerText()).replace(/\s+/g, ' ');
  must(/种子 1 ·/.test(await app.locator('.ml-bhead').innerText()) && bk.includes(`平均轮数 ${bench1.avgRounds}`) && bk.includes('每轮最多问 3 位') && bk.includes(`3 轮内有人接 ${bench1.within3}/10`), `页面 10 单压测（种子 1）：${bk.trim()}`);
  await st.ring(app.locator('.ml-bhead .kpis'));
  await st.say(N.b1);
  await st.unring();

  // 说明完整：演示导航里的交付物与压测记录
  await st.chapter('5 · 完整演示 · 说明文档');
  st.score(...SCORE.doc);
  const guide = await st.frameOf('c');
  await guide.waitForSelector('[data-task="15"]', { timeout: 20000 });
  await st.fit('c', true);
  await st.show('c');
  const sd1 = st.say(N.d1);
  await st.click(guide.locator('[data-task="15"]'));
  await guide.waitForFunction(() => /#15/.test((document.querySelector('#left .hero h2') || {}).textContent || ''), null, { timeout: 10000 });
  await sleep(500);
  await look(guide.locator('#left .grid2'), { pad: 20, maxH: 400 });
  const deliv = await guide.locator('#left .deliv').innerText();
  must(['可运行演示', '压测记录', '现场演示 5 分钟 + 5 张关键截图', '说明文档'].every((t) => deliv.includes(t)), '演示导航第 15 题交付物：可运行演示、压测记录、现场演示 5 分钟 + 5 张关键截图、说明文档');
  await st.ring(guide.locator('#left .deliv'));
  await sleep(2800);
  await st.unring();
  await st.click(guide.locator('#left .deliv [data-doc="docs/15-match/压测记录.md"]'));
  await guide.waitForSelector('#modal.is-on .modal__b', { timeout: 10000 });
  await sleep(700);
  const mb = await st.sceneBox(guide.locator('#modal .modal__in'));
  await st.zoom({ x: mb.x, y: mb.y, w: mb.w, h: Math.min(mb.h, 620) });
  must(/压测记录（由代码生成）/.test(await guide.locator('#modalB').innerText()) && (await guide.locator('#modalT').innerText()).includes('压测记录'), '打开的是由代码生成的压测记录.md');
  await sd1;
  await st.say(N.d2);
  await st.hideCursor();
  await st.unzoom(700);

  // ── 6 突出亮点 ──
  await section('6 · 突出亮点');
  await st.scene('a', '/__video/highlight.html');
  await st.say(N.h1);

  // ── 7 AI 使用与引用 ──
  await section('7 · AI 使用与引用');
  await st.scene('a', '/__video/ai.html');
  await st.sayAll([N.ai1, N.ai2]);
  await sleep(1000);
  await st.stop();
  SEC.push(['结束', Date.now() / 1000]);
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
// 七段用时
console.log('分段：' + SEC.slice(0, -1).map(([t, at], i) => `${t.split(' · ')[0]} ${Math.max(0, at - res.t0).toFixed(0)}s→${(SEC[i + 1][1] - res.t0).toFixed(0)}s（${(SEC[i + 1][1] - at).toFixed(0)} 秒）`).join('；'));
// 字幕文件和带时间的讲稿
const ts = (s, srt) => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return srt ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${x.toFixed(3).padStart(6, '0').replace('.', ',')}` : `${String(m).padStart(2, '0')}:${String(Math.floor(x)).padStart(2, '0')}`; };
fs.writeFileSync(OUT.replace(/\.mp4$/, '.srt'), res.cues.map((c, i) => `${i + 1}\n${ts(c.t, 1)} --> ${ts(c.t + c.dur, 1)}\n${c.text}\n`).join('\n'));
if (!PREVIEW) {
  fs.writeFileSync(path.join(ROOT, 'docs', '15-match', '视频讲稿.md'), `# 第 15 题演示视频讲稿\n\n> 由 \`node scripts/video/q15.mjs\` 录制时自动生成；配音：豆包语音合成大模型 3.0（${tts.voice}）。视频是真实服务端 + 真实 SAIG 模型 + 真实 Chrome 的录屏，讲到的数字和提交号都在录制时核对过（${checks.length} 项全部通过）。「现场记录」一句的数字来自录制当场随机发出的 10 单，每次录制会不同。\n\n| 时间 | 讲解 |\n|---|---|\n` + res.cues.map((c) => `| ${ts(c.t)} | ${c.text} |`).join('\n') + '\n');
}
const marks = []; for (let s = 3; s < dur; s += 15) marks.push(s); marks.push(Math.max(1, dur - 3));
console.log('抽帧：', thumbs(WORK, OUT, path.join(WORK, 'thumbs'), marks).length, '张 →', path.join(WORK, 'thumbs'));
console.log(`完成：${OUT}（时长 ${dur.toFixed(0)} 秒，核对 ${checks.length} 项全部通过）`);
