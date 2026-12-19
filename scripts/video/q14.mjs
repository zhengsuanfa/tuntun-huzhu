// 第 14 题演示视频（按评委评分表 7 段，控制在 4 分钟内）：
//   1 产品介绍 → 2 本地文件夹 → 3 前后端代码 → 4 Git 与 GitHub → 5 完整产品演示 → 6 突出亮点 → 7 AI 使用与引用
//   node scripts/video/q14.mjs              豆包语音合成 3.0 配音（.env 里 DOUBAO_TTS_*），输出 ../提交视频/SAIG-14-演示视频.mp4
//   node scripts/video/q14.mjs --preview    系统语音预览，只核对画面和节奏，输出到 ../提交视频/预览/
//   node scripts/video/q14.mjs --rehearse   彩排：整套动作和核对照跑，但不录屏、不出片，关键画面截图到 <工作目录>/rehearse/
//   工作目录默认 <系统临时目录>/tuntun-video-14，可用环境变量 VIDEO_WORK 指定
// 真实服务端 + 真实 SAIG 模型 + 真实 Chrome 点击；讲到的每个数字、每个提交号都在录制时核对，不一致就中止，不出片。
// 演示前先在镜头外用真实界面走完第 11 题的下单流程（发单 → 林同学接单 → 冻结 → 已取到），镜头里从「已送达 → 确认收到 → 双方互评」开始，
// 再看这单怎样进入信用分：240 单模拟订单（题目要求自己生成 ≥200 单，口播说明是程序生成的虚构数据）+ 本机这 1 单。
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
const C = require('../../src/core/credit.js');
const W = require('../../src/core/world.js');
const PREVIEW = process.argv.includes('--preview');
const REHEARSE = process.argv.includes('--rehearse');
const WORK = process.env.VIDEO_WORK || path.join(os.tmpdir(), 'tuntun-video-14');
const OUT_DIR = path.join(ROOT, '..', '提交视频', PREVIEW ? '预览' : '');
const OUT = path.join(OUT_DIR, PREVIEW ? 'SAIG-14-演示视频-预览（系统语音）.mp4' : 'SAIG-14-演示视频.mp4');
const REPO = 'https://github.com/zhengsuanfa/tuntun-huzhu';
const DOC_DIR = 'docs/14-credit';
const ONEPAGER = DOC_DIR + '/信用规则一页说明';
const REPORT = DOC_DIR + '/刷分识别报告.md';

// 镜头外下单用：下单时间要在未来（下午五点后录就改成晚上九点半前）
const bjHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', hour12: false }).format(new Date()));
const ORDER = `帮我从一食堂带份鸡腿饭到东区，${bjHour < 17 ? '六点半前' : '九点半前'}，跑腿费3积分，餐费15以内`;
const COMMENT = '饭还是热的，下次还找你';
const TAGS_X = ['准时送达', '物品完好'], TAGS_L = ['描述清楚'];

// 题面（guide.html 里 #14 的原题信息）
const Q = {
  no: '14', product: '豚豚互助', title: '互评与信用规则', level: 'B', score: 60,
  bg: '谁靠谱，要有一套大家都看得懂、不容易刷的规则。',
  reqs: ['完成后双方互评', '算出履约率和信用分，规则对所有人公开', '识别刷分（同两人反复互评等）', '不提供素材：自己生成至少 200 条模拟订单记录'],
  criteria: [['信用分计算和公开规则一致', 35], ['能识别 3 种刷分方式', 30], ['界面清楚', 15], ['说明完整', 20]],
  red: ['信用分只在互助场景内使用，不对外提供']
};
const SCORE = {
  rule: ['信用分计算和公开规则一致', 35],
  fraud: ['能识别 3 种刷分方式', 30],
  ui: ['界面清楚', 15],
  doc: ['说明完整', 20]
};

const checks = [];
function must(cond, what) { checks.push([!!cond, what]); console.log((cond ? '✓ ' : '✗ ') + what); if (!cond) throw new Error('核对失败：' + what); }

// ── 录制前核对：本地最新提交 = GitHub 公开仓库 main（直接问远端，不看本地缓存）──
const gi = gitInfo(ROOT);
const headFull = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
const remoteFull = (execFileSync('git', ['ls-remote', 'origin', 'refs/heads/main'], { cwd: ROOT, encoding: 'utf8', timeout: 30000 }).split(/\s+/)[0] || '').trim();
const SHORT = headFull.slice(0, 7);
must(remoteFull && remoteFull === headFull, `本地最新提交 ${SHORT} = GitHub 公开仓库 main 的最新提交（git ls-remote）`);
must(gi.originMainFull === headFull && gi.short === SHORT, `Git 页的对照卡：本地 HEAD 与 origin/main 都是 ${SHORT}`);

// ── 自动化测试：讲「255 项」之前先真跑一遍 ──
const testFiles = fs.readdirSync(path.join(ROOT, 'tests')).filter((f) => f.endsWith('.test.js')).map((f) => path.join('tests', f));
const runTests = () => { try { return execFileSync(process.execPath, ['--test', ...testFiles], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180000 }); } catch (e) { return String(e.stdout || ''); } };
let testOut = runTests();
let tPass = Number((/^# pass (\d+)/m.exec(testOut) || [])[1]), tFail = Number((/^# fail (\d+)/m.exec(testOut) || [])[1]);
if (tFail) { // 整机同时在录多支视频时，个别带计时的用例可能偶发超时：记下失败项，整套只重跑一次
  console.log('⚠ 自动化测试有 ' + tFail + ' 项失败：' + (testOut.match(/^\s*not ok \d+ - .*$/gm) || []).map((l) => l.trim()).join(' | ') + '；整套重跑一次');
  testOut = runTests();
  tPass = Number((/^# pass (\d+)/m.exec(testOut) || [])[1]); tFail = Number((/^# fail (\d+)/m.exec(testOut) || [])[1]);
}
must(tPass === 255 && tFail === 0, `自动化测试 ${tPass} 项全部通过（失败 ${tFail}）`);

// ── 信用数据：240 单模拟订单 + 镜头里将完成的这 1 单（双方各 5★）；口播里的数字都从这里来，录制时再对照页面与服务端 ──
const P = C.RULES.params;
const SIM = C.dataset();
const simPeople = new Set(); SIM.orders.forEach((o) => { simPeople.add(o.requester); if (o.provider) simPeople.add(o.provider); });
must(SIM.orders.length === 240 && simPeople.size === 24 && [...simPeople].every((id) => W.get(id)) && P.windowDays === 60, `模拟订单 ${SIM.orders.length} 单（程序按种子 ${SIM.seed} 生成）、${simPeople.size} 位虚构同学、近 ${P.windowDays} 天`);
const now0 = Date.now();
const EXP_LIVE = { id: 't_expect', requester: 'xiaohe', provider: 'lin', kind: '带饭', item: '鸡腿饭', fee: 3, createdAt: now0 - 180000, completedAt: now0, durationMin: 3, status: 'completed', faultBy: null,
  ratings: { byRequester: { stars: 5, tags: TAGS_X, comment: COMMENT, at: now0 }, byProvider: { stars: 5, tags: TAGS_L, comment: '', at: now0 } }, source: 'live' };
const world = (live) => { const orders = C.merge(SIM.orders, live); const findings = C.detect(orders); return { orders, findings, all: C.computeAll(orders, { findings }), before: C.computeAll(orders, { ignoreFraud: true }) }; };
const W0 = world([]), W1 = world([EXP_LIVE]);
const X0 = W0.all.xiaohe, X1 = W1.all.xiaohe;
const bd = Object.fromEntries(X1.breakdown.map((b) => [b.key, b.points]));
const pct = (x) => Math.round(x * 100) + '%';
must(X0.score === 87 && X1.score === 88 && X1.level === '靠谱', `加上这单互评，小禾信用分 ${X0.score} → ${X1.score}（${X1.level}）`);
must(pct(X1.completionRate) === '96%' && X1.avgRating.toFixed(1) === '4.5' && X1.counts.counted === 23, `小禾：完成率 ${pct(X1.completionRate)}、平均 ${X1.avgRating.toFixed(1)} 星、计入 ${X1.counts.counted} 单`);
must(bd.base === 20 && bd.completion === 37.1 && bd.rating === 33.5 && bd.timeout === -3 && bd.dispute === 0 && bd.fraud === 0 && X1.total.toFixed(1) === '87.6',
  `明细：基础 ${bd.base} + 完成率 ${bd.completion} + 评价 ${bd.rating} ${bd.timeout}（超时）= ${X1.total.toFixed(1)} → ${X1.score}`);
must(P.priorN === 5 && P.fraudPenalty === 8, `平滑先带 ${P.priorN} 单保守样本；刷分每起扣 ${P.fraudPenalty} 分`);
const FX = Object.fromEntries(W1.findings.map((f) => [f.pattern, f]));
must(W1.findings.length === 3 && FX.mutual && FX.ring && FX.burst, `识别 3 种刷分：${W1.findings.map((f) => f.id + ' ' + f.label).join('、')}`);
const fraudUsers = new Set(); W1.findings.forEach((f) => f.users.forEach((u) => fraudUsers.add(u)));
const byId = Object.fromEntries(W1.orders.map((o) => [o.id, o]));
const exRatings = W1.findings.reduce((n, f) => n + f.orderIds.reduce((k, id) => k + (byId[id].ratings.byRequester ? 1 : 0) + (byId[id].ratings.byProvider ? 1 : 0), 0), 0);
must(fraudUsers.size === 10 && exRatings === 60, `刷分涉及 ${fraudUsers.size} 位同学，剔除评价 ${exRatings} 条`);
must(FX.mutual.users.join() === 'luo,wu' && FX.mutual.stats.bothFive === 14 && pct(FX.mutual.stats.fiveShare) === '93%', `F1 两人互刷：罗同学 ⇄ 吴同学 ${FX.mutual.stats.bothFive} 单互给 5★，占 ${pct(FX.mutual.stats.fiveShare)}`);
must(/宋同学 → 谢同学 → 孙同学 → 宋同学/.test(FX.ring.evidence) && FX.ring.stats.reverse === 0, 'F2 刷分环：宋 → 谢 → 孙 → 宋 单向循环，反向 0 单');
must(FX.burst.core.join() === 'zhou' && FX.burst.stats.spanMin === 25 && FX.burst.stats.ratings === 7, `F3 短时集中好评：周同学 ${FX.burst.stats.spanMin} 分钟收到 ${FX.burst.stats.ratings} 条 5★`);
must(W1.before.luo.score === 92 && W1.all.luo.score === 77, `罗同学识别前 ${W1.before.luo.score} → 识别后 ${W1.all.luo.score}`);
// 文档：一页说明（md / html / pdf，pdf 恰好 1 页）、刷分识别报告与代码现算一致
const pdfBuf = fs.readFileSync(path.join(ROOT, ONEPAGER + '.pdf'), 'latin1');
const pdfPages = (pdfBuf.match(/\/Type\s*\/Page(?!s)/g) || []).length;
const onepagerHtml = fs.readFileSync(path.join(ROOT, ONEPAGER + '.html'), 'utf8');
must(pdfPages === 1 && fs.existsSync(path.join(ROOT, ONEPAGER + '.md')) && onepagerHtml.includes(C.RULES.formula.replace(/^信用分 = /, '').slice(0, 20)), `信用规则一页说明：md / html / pdf（PDF ${pdfPages} 页 A4），公式与代码 RULES 一致`);
const reportMd = fs.readFileSync(path.join(ROOT, REPORT), 'utf8');
const simRatings = SIM.orders.reduce((n, o) => n + (o.ratings.byRequester ? 1 : 0) + (o.ratings.byProvider ? 1 : 0), 0);
must(simRatings === 374 && /共 374 条/.test(reportMd), `模拟订单里共 ${simRatings} 条互评（完成后双方各评一次，未评不计分）`);
must(W0.findings.every((f) => reportMd.includes(f.evidence)) && /\*\*240\*\* 单/.test(reportMd), '刷分识别报告：240 单、3 起刷分的证据与代码现算逐字一致');

// 讲稿：{显示|读法}，字幕显示前半，配音读后半
const N = {
  p1: '这是豚豚互助，参赛第 14 题：互评与信用规则。',
  p2: '谁靠谱，要有一套看得懂、不好刷的规则：完成后双方互评，按公开公式算信用分，还能识别刷分。',
  f1: '这是本地项目目录：前端是根目录页面和 {src/ui|src 下的 ui}，信用页面在这里。',
  f2: '后端在 server 目录，信用分的模型接口在这里。',
  f3: '计分引擎在 {src/core|src 下的 core}，浏览器和服务端共用同一份。',
  f4: '数据库是一个 SQLite 文件，右边是真实表结构；启动只要一条 {npm start|npm start}。',
  c1: '前端关键函数是信用页的 {explainCard|explain card}：把主人和分数 POST 给后端。',
  c2: '后端 {creditExplain|credit explain} 不信前端的分数，用同一份公开规则重算，对不上就拒绝；',
  c3: '再请 SAIG 写解释，数字核对后才返回。前端不直连数据库，读写都经过后端接口。',
  g1: '代码用 Git 管理，这是本地的 git log，最新提交 {' + SHORT + '|在这里}。',
  g2: '{右边是 GitHub 公开仓库：远端 main 分支的最新提交也是 ' + SHORT + '，和本地一致。|右边是 GitHub 公开仓库：远端 main 分支的最新提交，和本地是同一个编号。}',
  m1: '下面是完整演示：真实服务端、真实 SAIG 模型。小禾和林同学已按第 11 题约好一单，饭已取到。',
  r1a: '题目第一条，完成后双方互评。林同学点「已送达」，小禾确认收到才放款。',
  r1b: '评分点三，界面清楚：小禾给林同学打 5 星、选标签、写评语；林同学也给小禾打 5 星，两条评价都写进数据库。',
  r2a: '打开小禾的信用页，看订单记录：一共 241 单。',
  r2b: '其中 240 单是程序生成的模拟订单：24 位虚构同学、近 60 天，满足至少 200 单；双方互评共 374 条，没评的不计分。',
  r2c: '点「本机」，就是刚才真实完成的这一单，两条评价都在。',
  r3a: '评分点一，信用分和公开规则一致。加上这单，小禾从 87 分变成 88 分：完成率 96%，平均 4.5 星，计入 23 单。',
  r3b: '明细逐项列出：基础分 20，完成率 37.1，评价 33.5，超时扣 3，合计 87.6，取整 88。',
  r3c: '豚豚再请 SAIG 把它说成大白话，数字都经后端核对。',
  r3c2: '模型只负责解释，分数完全由规则计算。',
  r4: '公开规则页人人可见：一行公式，先带 5 单保守样本做平滑；下面用实时数据现场算一遍，同样 88 分。',
  r5a: '评分点二，识别 3 种刷分：241 单里找出 3 起，涉及 10 位同学，剔除 60 条评价。',
  r5b: '{F1|F 1} 两人互刷：罗同学和吴同学 14 单互给 5 星，占两人订单 93%。',
  r5d: '命中的评价不计分，获益账号每起扣 8 分：罗同学从 92 降到 77。',
  r5c: '{F2|F 2} 宋、谢、孙三人单向循环好评；{F3|F 3} 周同学 25 分钟收到 7 条 5 星。',
  r5e: '点「请复核参谋看看」，SAIG 读证据写意见；规则标记始终有效。',
  r5f: '对照：订单最多的林同学、陈同学、何同学都没有被误判。',
  r6: '管理后台风控页由服务端重算，同样是这 3 起；信用分只在互助场景内使用，不对外提供。',
  r7: '评分点四，说明完整：一页 A4 规则说明和 PDF、刷分识别报告，都由代码从同一份参数生成，数字和页面一致。',
  h1: '亮点：分数由规则算，话由模型说；前后端共用一份计分代码；刷分有证据、有对照。',
  ai1: 'AI 使用声明：大模型是 SAIG 平台的 {qwen4-max|千问 4 max}，只在服务端用来解释信用分、写复核意见；配音是豆包语音合成 3.0。',
  ai2: '本项目在 Claude Code 辅助下开发，经过 255 项自动化测试。谢谢评委。'
};

const env = readEnv();
const tts = createTTS({ preview: PREVIEW, cacheDir: path.join(WORK, 'tts'), env });
console.log(`配音：${tts.provider}${tts.api ? ' ' + tts.api : ''}（${tts.voice}）`);
await tts.prepare(Object.values(N));
console.log(`旁白合计 ${Object.values(N).reduce((s, l) => s + tts.get(l).dur, 0).toFixed(0)} 秒`);

const ADMIN_PW = crypto.randomBytes(12).toString('hex'); // 只在本进程内存里，不打印、不落盘
const srvEnv = { HOST: '127.0.0.1', TUNTUN_ADMIN_PASSWORD: ADMIN_PW };
for (const [k, v] of Object.entries(env)) if (/^(SAIG_|AI_)/.test(k)) srvEnv[k] = v;
fs.rmSync(path.join(WORK, 'db'), { recursive: true, force: true });
fs.mkdirSync(path.join(WORK, 'db'), { recursive: true });
const DB = path.join(WORK, 'db', 'tuntun.db');
const srv = createServer({ env: srvEnv, dbFile: DB, log: () => {} });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const core = () => srv.bus.core;
must(srv.aiConfig && srv.aiConfig.configured && srv.aiConfig.model === 'qwen4-max', `服务端已接真实模型：${srv.aiConfig && srv.aiConfig.model}`);

// 前后端代码：按锚点找真实行号（文件改了也不会指错行）
const lineOf = (file, needle, from = 1) => {
  const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n');
  for (let i = from - 1; i < lines.length; i++) if (lines[i].includes(needle)) return i + 1;
  throw new Error(`${file} 里找不到「${needle}」`);
};
const FE = 'src/ui/pages/credit.js', BE = 'server/ai/features/credit.js';
const feFn = lineOf(FE, 'function explainCard(ctx, d, r)'), feCall = lineOf(FE, "TT.hub.aiCall('/api/ai/credit-explain'", feFn);
const feCheck = lineOf(FE, 'res.score === r.score', feCall), feFall = lineOf(FE, 'C.explain(r)', feCheck), feEnd = lineOf(FE, '「试写一条评价」', feFall) - 2;
const beFn = lineOf(BE, 'async function creditExplain('), beCompute = lineOf(BE, 'C.compute(owner, orders', beFn), beReject = lineOf(BE, '分数与公开规则重算结果不一致', beCompute);
const beModel = lineOf(BE, 'client.chatJSON(', beReject), beValidate = lineOf(BE, 'validate: (raw) => normalizeExplain', beModel), beSend = lineOf(BE, 'sendJSON(res, 200', beValidate);
must(lineOf(BE, "'/api/ai/credit-explain': { POST: creditExplain }") > beSend, '后端路由 POST /api/ai/credit-explain → creditExplain()');

// 说明完整：一页说明放在 A4 纸样的页面里（文档本身原样从服务端加载），旁边列出 docs/14-credit 的真实文件
const docFiles = fs.readdirSync(path.join(ROOT, DOC_DIR)).filter((f) => !f.startsWith('.')).map((f) => ({ f, size: fs.statSync(path.join(ROOT, DOC_DIR, f)).size }));
const humanSize = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DOC_NOTE = { '信用规则一页说明.pdf': 'A4 · ' + pdfPages + ' 页', '信用规则一页说明.html': '同一份规则', '信用规则一页说明.md': '同一份规则', '刷分识别报告.md': '代码现算', 'README.md': '说明文档', '现场演示.md': '5 分钟演示', 'gen.mjs': '从 RULES 生成' };
const onepagerSlide = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>信用规则一页说明</title><style>
html,body{margin:0;width:1920px;height:1080px;overflow:hidden;background:linear-gradient(160deg,#F2F6FF 0%,#DFE9FD 100%);font-family:"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei",system-ui,sans-serif;color:#15172A}
.paper{position:absolute;left:690px;top:26px;width:794px;height:1123px;transform:scale(.82);transform-origin:0 0;background:#fff;border-radius:8px;box-shadow:0 26px 70px rgba(30,60,140,.22);overflow:hidden}
.paper iframe{display:block;width:794px;height:1123px;border:0}
.side{position:absolute;left:96px;top:120px;width:520px}
.side h1{margin:0;font-size:46px;font-weight:800;letter-spacing:.5px}
.side p{margin:14px 0 30px;font-size:24px;line-height:1.55;color:#3A3F52}
.files{background:rgba(255,255,255,.9);border-radius:22px;padding:18px 26px;box-shadow:0 12px 30px rgba(30,60,140,.10)}
.files div{display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid #EDF1F8;font-size:22px}
.files div:last-child{border-bottom:0}
.files b{flex:1;font-weight:700;font-family:ui-monospace,Menlo,monospace;font-size:19px}
.files em{font-style:normal;font-size:17px;font-weight:700;color:#2B5FD9;background:#E3EDFF;border-radius:999px;padding:4px 12px}
.files span{font-size:17px;color:#6B7183;width:70px;text-align:right}
.path{margin-top:18px;font-size:19px;color:#6B7183;font-family:ui-monospace,Menlo,monospace}
</style></head><body>
<div class="side"><h1>说明文档</h1><p>信用规则一页说明由 <b>gen.mjs</b> 从代码里的同一份公开参数生成（md / html / pdf），刷分识别报告的数字由代码现算。</p>
<div class="files" id="files">${docFiles.map((d) => `<div><b>${esc(d.f)}</b>${DOC_NOTE[d.f] ? `<em>${esc(DOC_NOTE[d.f])}</em>` : ''}<span>${humanSize(d.size)}</span></div>`).join('')}</div>
<div class="path">${esc(DOC_DIR)}/</div></div>
<div class="paper" id="paper"><iframe id="doc" src="/${encodeURI(ONEPAGER)}.html"></iframe></div>
</body></html>`;

const slides = {
  title: titleSlide(Q),
  folder: folderPage({ root: ROOT, dbPath: DB }),
  code: codePage({
    root: ROOT, title: '「我的信用」的解释怎么来：前端 → 后端 → 模型',
    chain: [
      { t: '手机页面', sub: '打开「我的信用」' },
      { t: 'explainCard()', sub: 'POST /api/ai/credit-explain', pane: 0, lines: [feCall] },
      { t: '后端 creditExplain', sub: '按公开规则重算，不信前端分数', pane: 1, lines: [beCompute, beReject] },
      { t: 'SAIG 模型', sub: '只写解释，数字逐个核对', pane: 1, lines: [beModel, beValidate] },
      { t: '回到页面', sub: '标「SAIG 生成」，否则回落规则', pane: 0, lines: [feCheck] }
    ],
    panes: [
      { file: FE, from: feFn, to: feEnd, label: '前端关键函数 explainCard()', sub: '把主人和分数 POST 给后端；返回的分数对得上才显示模型解释', marks: [feCall, feCheck, feFall] },
      { file: BE, from: beFn, to: beSend + 1, label: '后端服务 POST /api/ai/credit-explain', sub: '共享核心重算 → 不一致 400 → 模型写解释 → 校验数字 → 返回', marks: [beCompute, beReject, beValidate] }
    ],
    note: '前端不直连数据库：页面只发 HTTP 请求，评价、订单和信用重算都在后端'
  }),
  git: gitPage({ root: ROOT, repoUrl: REPO }),
  onepager: onepagerSlide,
  highlight: listSlide({
    kicker: '6 · 突出亮点', title: '这套信用规则的亮点', mascot: 'tt-cheer',
    items: [
      ['分数由规则算，话由模型说', '分数、刷分标记、标签清单 100% 按公开规则计算；SAIG 只写解释和复核意见，数字逐个核对', 'SAIG'],
      ['前后端同一份计分代码', 'src/core/credit.js 浏览器和服务端共用；后端不采信前端传来的分数，重算后再回答', '一致'],
      ['刷分有证据、有对照', '3 种模式各给规则、证据和识别前后分数；高频的正常同学不误判', '#14 30 分'],
      ['文档由代码生成', '一页说明（md / html / pdf）和刷分识别报告都由 gen.mjs 从同一份参数现算', '文档']
    ],
    foot: '评价提交后信用分立刻重算；240 单模拟订单由程序按固定种子生成，全部虚构'
  }),
  ai: listSlide({
    kicker: '7 · AI 使用与引用', title: 'AI 使用声明与技术来源', mascot: 'tt-hello',
    items: [
      ['大模型 · SAIG qwen4-max', '解释信用分、给刷分写复核意见、从评语挑标签；OpenAI 兼容接口，只在服务端调用，密钥不进前端', '模型'],
      ['配音 · 豆包语音合成 3.0', '本视频旁白：火山引擎豆包语音「团子 3.0」音色', '语音'],
      ['技术来源', 'Node.js 内置 http / node:sqlite；Playwright（端到端测试与录屏）；AVFoundation（合成视频）', '开源'],
      ['规则参考', '平滑用贝叶斯平均思路（先带 5 单保守样本）处理小样本；3 条刷分规则为自研公开参数', '参考'],
      ['AI 辅助开发声明', '代码、文档与本视频脚本在 Claude Code（Anthropic）辅助下完成，由团队审阅，经 255 项自动化测试', '声明']
    ],
    foot: '全部数据虚构 · 虚拟积分 · 信用分只在互助场景内使用 · 仓库 ' + REPO.replace('https://', '')
  })
};

const st = await openStudio({ base, workDir: WORK, tts, slides, label: 'tuntun-video-14' });
// 彩排时把关键画面存下来核对（正式录制不截图）
let snapN = 0;
const snap = async (name) => { if (!REHEARSE) return; await sleep(650); const d = path.join(WORK, 'rehearse'); fs.mkdirSync(d, { recursive: true }); await st.page.screenshot({ path: path.join(d, String(++snapN).padStart(2, '0') + '-' + name + '.png') }); };
const marks = {}; let tRec = 0; const mark = (k) => { marks[k] = (Date.now() - tRec) / 1000; };
let ok = false;
try {
  // ── 镜头外准备：用真实界面走完第 11 题前半程（发单 → 林同学接单 → 主人确认冻结 → 已取到），不录 ──
  if (REHEARSE) fs.rmSync(path.join(WORK, 'rehearse'), { recursive: true, force: true });
  await st.load('b', '/demo.html');
  await st.fit('b', true);
  await st.show('b');
  const demo = await st.frameOf('b');
  await demo.waitForFunction(() => /服务模式/.test(document.getElementById('mode').textContent) && /3/.test(document.getElementById('online').textContent), null, { timeout: 30000 });
  const phoneFrame = async (i) => (await demo.$(`#phones > .phone:nth-child(${i}) iframe`)).contentFrame();
  const X = await phoneFrame(1), L = await phoneFrame(2), Ch = await phoneFrame(3);
  for (const [f, who] of [[X, '小禾'], [L, '林同学'], [Ch, '陈同学']]) await f.waitForFunction(() => window.TT && TT.hub && TT.hub.ready && TT.hub.mode === 'server', null, { timeout: 20000 }).then(() => must(true, `${who}的手机进入服务模式`));
  await X.locator('#ttInput').fill(ORDER);
  await X.locator('#ttForm button.send').click();
  await X.waitForSelector('[data-act="a2a:publish"], [data-talk="off"]', { timeout: 90000 });
  if (await X.$('[data-talk="off"]') && !(await X.$('[data-act="a2a:publish"]'))) { // 模型偶发失败：只重试一次
    await X.locator('[data-act="a2a:retry"]').last().click();
    await X.waitForSelector('[data-act="a2a:publish"]', { timeout: 90000 });
  }
  await X.locator('[data-act="a2a:publish"]').last().click();
  const tPub = Date.now();
  const askL = L.locator('[data-act="a2a:askme"]').first();
  await askL.waitFor({ state: 'visible', timeout: 30000 });
  await askL.click();
  await L.waitForSelector('#layer .sheet');
  await L.locator('#layer button:has-text("接这单")').click();
  must(Date.now() - tPub < 12000, `（镜头外）林同学在发布后 ${((Date.now() - tPub) / 1000).toFixed(1)} 秒接单`);
  const tid = await X.evaluate(() => TT.hub.threads()[0].id);
  await X.waitForSelector('[data-act="a2a:answer"][data-v="yes"]', { timeout: 60000 });
  await X.locator('[data-act="a2a:answer"][data-v="yes"]').last().click();
  await X.locator('#layer button:has-text("确认冻结")').click();
  await sleep(800);
  const tFreeze = Date.now();
  await L.locator('.aa-curr, [data-act="go"][data-to="/t/' + tid + '"]:visible').first().click();
  await L.locator('[data-stage="picked_up"]').click();
  await X.locator(`[data-act="go"][data-to="/t/${tid}"]:visible`).first().click();
  await sleep(1000);
  const th0 = core().state.threads[tid];
  must(th0.provider === 'lin' && th0.status === 'active' && th0.log.some((m) => m.type === 'order.confirm' && m.owner_ok && m.owner_ok.decision === 'spend+meet') &&
    th0.log.some((m) => m.type === 'order.progress' && m.body.stage === 'picked_up') && core().state.escrow === 1800 && core().reconcile().ok, '（镜头外）小禾 → 林同学 一单：主人确认冻结 18 积分、林同学已取到，账本对平');
  must(core().state.live.length === 0 && core().state.bal.xiaohe === 8200, '录制前：本机还没有完成的互助单，信用分只按 240 单模拟订单算');
  await L.locator('[data-stage="delivered"]').waitFor({ state: 'visible', timeout: 10000 });
  await snap('setup');
  await st.show('none'); // 幕布全部收起，开场从空白淡入
  // 拿到录制位、准备好以后再问一次远端：别的会话可能刚推送过（推送只在没有录制时进行）
  const head2 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const remote2 = (execFileSync('git', ['ls-remote', 'origin', 'refs/heads/main'], { cwd: ROOT, encoding: 'utf8', timeout: 30000 }).split(/\s+/)[0] || '').trim();
  must(head2 === headFull && remote2 === headFull, `开录前再核对：本地 HEAD 与 GitHub main 仍是 ${SHORT}`);

  // ── 开始录制 ──
  if (!REHEARSE) await st.start();
  tRec = Date.now();
  // ── 1 产品介绍 ──
  mark('1 产品介绍');
  await st.chapter('1 · 产品介绍');
  await st.scene('a', '/__video/title.html');
  await sleep(600); await snap('title');
  await st.sayAll([N.p1, N.p2]);

  // ── 2 本地文件夹 ──
  mark('2 本地文件夹');
  await st.chapter('2 · 本地文件夹：前端、后端、共享核心、数据库');
  const fold = await st.scene('a', '/__video/folder.html');
  await sleep(500);
  const focus = (g) => fold.evaluate((x) => window.focusGroup(x), g);
  const row = (p) => fold.locator(`[data-path="${p}"]`).first();
  await focus('fe'); const sf1 = st.say(N.f1); await sleep(2600); await st.ring(row('src/ui/pages/credit.js')); await snap('folder-fe'); await sf1;
  await focus('be'); const sf2 = st.say(N.f2); await sleep(1200); await st.ring(row('server/ai/features/credit.js')); await sf2;
  await focus('core'); const sf3 = st.say(N.f3); await st.ring(row('src/core/credit.js')); await sf3;
  await st.unring();
  await focus('db'); const sf4 = st.say(N.f4); await sleep(2600); await focus('start'); await snap('folder-start'); await sf4;
  await focus(null);

  // ── 3 前后端代码 ──
  mark('3 前后端代码');
  await st.chapter('3 · 前后端代码：一次请求怎么走');
  const code = await st.scene('a', '/__video/code.html');
  await sleep(400);
  const step = (i) => code.evaluate((x) => window.step(x), i);
  await step(0); await sleep(500); await step(1); await st.say(N.c1);
  await step(2); await snap('code-2'); await st.say(N.c2);
  await step(3); const sc3 = st.say(N.c3); await sleep(2600); await step(4); await sleep(1400); await st.ring(code.locator('#note')); await snap('code-note'); await sc3;
  await st.unring();

  // ── 4 Git 与 GitHub ──
  mark('4 Git 与 GitHub');
  await st.chapter('4 · Git 与 GitHub：本地提交 = 公开仓库');
  const gitp = await st.scene('a', '/__video/git.html');
  await sleep(400);
  await st.ring(gitp.locator('#headHash'));
  await st.say(N.g1);
  await st.unring();
  const ghT = (await gitp.locator('#ghCard').innerText()).replace(/\s+/g, '');
  must(ghT.includes('本地HEAD' + SHORT) && ghT.includes('远端main' + SHORT) && ghT.includes('一致：GitHub上最新的commit就是本地HEAD'), `Git 页：本地 HEAD 与 GitHub 远端 main 都是 ${SHORT}，显示「一致」`);
  await st.ring(gitp.locator('#ghCard'));
  await snap('github');
  await st.say(N.g2);
  await st.unring();

  // ── 5 完整产品演示 ──
  mark('5 完整演示');
  await st.chapter('5 · 完整演示：完成后双方互评');
  await st.show('b');
  const appLoad = st.load('c', '/index.html?as=xiaohe#/me'); // 小禾的手机单开一页（同一个账号、同一个服务端），后台先连上
  const sm1 = st.say(N.m1);
  await sleep(2400); await st.ring(demo.locator('#online'));
  await sleep(2400); await st.ring(demo.locator('#threads'));
  await snap('demo');
  await sm1; await st.unring();
  must(Date.now() - tFreeze < 270000, `冻结后 ${((Date.now() - tFreeze) / 1000).toFixed(0)} 秒送达（规则：5 分钟内）`);
  await st.zoom({ x: 20, y: 430, w: 806, h: 560 }, { ms: 800 });
  const s1 = st.say(N.r1a);
  await st.click(L.locator('[data-stage="delivered"]'));
  await X.waitForFunction(() => /已送达/.test((document.querySelector('.aa-ptitle') || {}).textContent || ''), null, { timeout: 15000 });
  await st.click(X.locator('[data-act="a2a:receive"]').first());
  await st.click(X.locator('#layer button:has-text("确认收到")'));
  await X.waitForSelector('[data-act="a2a:rate"]', { timeout: 15000 });
  must(core().state.threads[tid].log.some((m) => m.type === 'order.receive' && m.owner_ok && m.owner_ok.decision === 'receive') && core().state.threads[tid].result === 'released', '确认收到才放款：order.receive 带 owner_ok: receive');
  await s1;
  st.score(...SCORE.ui);
  const s2 = st.say(N.r1b);
  for (const t of TAGS_X) await st.click(X.locator(`[data-act="a2a:tag"][data-tag="${t}"]`), { pause: 150, after: 250 });
  await st.type(X.locator('#rateText'), COMMENT, { delay: 70 });
  await snap('rate-x');
  await st.click(X.locator('[data-act="a2a:rate"]'));
  await L.waitForSelector('[data-act="a2a:rate"]', { timeout: 15000 });
  for (const t of TAGS_L) await st.click(L.locator(`[data-act="a2a:tag"][data-tag="${t}"]`), { pause: 150, after: 250 });
  await st.click(L.locator('[data-act="a2a:rate"]'));
  await sleep(700);
  await snap('rated');
  const th = core().state.threads[tid];
  must(th.status === 'closed' && th.ratings.xiaohe && th.ratings.xiaohe.stars === 5 && th.ratings.xiaohe.tags.join() === TAGS_X.join() && th.ratings.xiaohe.comment === COMMENT &&
    th.ratings.lin && th.ratings.lin.stars === 5 && th.ratings.lin.tags.join() === TAGS_L.join(), '双方互评：小禾给林同学 5★（准时送达、物品完好 + 评语），林同学给小禾 5★（描述清楚）');
  const liveRec = core().state.live.find((r) => r.id === tid);
  must(liveRec && liveRec.status === 'completed' && liveRec.ratings.byRequester && liveRec.ratings.byProvider && core().state.live.length === 1, '这单进入信用记录（本机 1 单，带双方评价）');
  await sleep(300);
  const dbRates = srv.db.all("SELECT owner_ok FROM messages WHERE thread_id = ? AND type = 'rating.submit'", tid);
  must(dbRates.length === 2 && dbRates.every((r) => /rate/.test(String(r.owner_ok))), '两条 rating.submit（带主人确认）已写进 SQLite');
  await s2;
  // 镜头里的这单和录制前预测的一致：口播数字照预测讲，这里用服务端的真实记录再算一遍
  const WR = world(core().state.live);
  must(WR.all.xiaohe.score === X1.score && WR.all.xiaohe.total === X1.total && WR.findings.length === 3 && WR.orders.length === 241, `服务端真实记录重算：241 单，小禾 ${WR.all.xiaohe.score} 分（合计 ${WR.all.xiaohe.total}），刷分 ${WR.findings.length} 起`);

  // 订单记录：240 单模拟 + 本机 1 单
  mark('5b 订单记录');
  await st.chapter('5 · 完整演示 · 241 单订单记录与双方互评');
  const app = await appLoad;
  await app.waitForFunction(() => window.TT && TT.hub && TT.hub.ready && TT.hub.mode === 'server' && /信用分/.test((document.querySelector('.aa-score') || {}).textContent || ''), null, { timeout: 20000 });
  const NAV = { pause: 150, after: 300 }; // 页面间跳转的点击：光标停顿短一些
  const PHONE_UP = { x: 935, y: 128, w: 410, h: 600 }, PHONE_DOWN = { x: 935, y: 372, w: 410, h: 600 };
  const scrollTo = (sel, block = 'start') => app.evaluate(([s, b]) => { const e = document.querySelector(s); if (e) e.scrollIntoView({ behavior: 'smooth', block: b }); }, [sel, block]).then(() => sleep(750));
  const scrollTop = () => app.evaluate(() => document.getElementById('main').scrollTo({ top: 0, behavior: 'smooth' })).then(() => sleep(600));
  await st.fit('c', true);
  await st.show('c');
  await st.zoom(PHONE_UP, { ms: 900 });
  const s3 = st.say(N.r2a);
  must(/信用分 88 · 靠谱/.test(await app.locator('.aa-score').innerText()), '「我的」页：信用分 88 · 靠谱');
  await st.click(app.locator('.aa-score'), NAV);
  await app.waitForSelector('.cr-entries');
  await scrollTo('.cr-entries', 'center');
  await st.click(app.locator('[data-to="/credit/records"]'), NAV);
  await app.waitForSelector('.cr-rsum');
  await sleep(400);
  const rsum = await app.locator('.cr-rsum').innerText();
  must(/241/.test(rsum) && /模拟 240 单/.test(rsum) && /24 位虚构同学/.test(rsum) && /本机完成 1 单/.test(rsum), '订单记录：241 条 = 模拟 240 单（24 位虚构同学）+ 本机完成 1 单');
  await st.ring(app.locator('.cr-rsum'));
  await snap('records');
  await s3;
  const s4 = st.say(N.r2b);
  await sleep(2200);
  const firstSim = app.locator('.cr-rec', { hasText: '模拟' }).filter({ has: app.locator('.cr-rt:not(.cr-rt--none)') }).first();
  await st.ring(firstSim);
  await sleep(2600);
  await st.ring(app.locator('.cr-chips'));
  await s4;
  const s5 = st.say(N.r2c);
  await st.click(app.locator('[data-act="credit:filter"][data-f="live"]'));
  await sleep(500);
  const liveRow = app.locator('.cr-rec').first();
  const lr = await liveRow.innerText();
  must(/小禾评林同学/.test(lr) && lr.includes(TAGS_X.join(' · ')) && lr.includes(COMMENT) && /林同学评小禾/.test(lr) && /描述清楚/.test(lr) && /本机/.test(lr) && await app.locator('.cr-rec').count() === 1, '「本机」筛出 1 单：小禾评林同学、林同学评小禾，星级、标签、评语都在');
  await st.ring(liveRow);
  await snap('records-live');
  await s5;
  await st.unring();

  // 信用分：明细逐项相加 = 总分；公开规则页现场算一遍
  mark('5c 信用分与规则');
  await st.chapter('5 · 完整演示 · 信用分与公开规则');
  await st.click(app.locator('#navBack'), NAV);
  await app.waitForSelector('.cr-hero');
  await scrollTop();
  st.score(...SCORE.rule);
  const s6 = st.say(N.r3a);
  const heroT = await app.locator('.cr-hero').innerText(), kpiT = (await app.locator('#view .kpis').first().innerText()).replace(/\s+/g, '');
  must(/88/.test(heroT) && /靠谱/.test(heroT) && kpiT.includes('完成率96%') && kpiT.includes('平均星级4.5') && kpiT.includes('计入订单23'), '「我的信用」：88 · 靠谱，完成率 96%、平均 4.5★、计入 23 单');
  await st.ring(app.locator('.cr-hero'));
  await sleep(3200);
  await st.ring(app.locator('#view .kpis').first());
  await snap('credit-top');
  await s6;
  const s7 = st.say(N.r3b);
  await scrollTo('.cr-bd', 'center');
  await st.zoom(PHONE_DOWN, { ms: 700 });
  const bdT = (await app.locator('.cr-bd').innerText()).replace(/\s+/g, '');
  must(bdT.includes('基础分人人都有+20') && bdT.includes('+37.1') && bdT.includes('+33.5') && bdT.includes('超时扣分1单×3−3') && bdT.includes('合计87.6，四舍五入88分'), '明细逐项：+20、+37.1、+33.5、−3，合计 87.6 → 88 分');
  await st.ring(app.locator('.cr-bd'));
  await sleep(4200);
  await st.ring(app.locator('.cr-bd__sum'));
  await snap('credit-breakdown');
  await s7;
  // 「豚豚帮你读懂这个分」：打开页面时已自动请求 SAIG；失败只重试一次（重新打开页面）
  const s8 = st.say(N.r3c);
  await scrollTo('.cr-ai', 'center');
  const explainDone = () => app.waitForFunction(() => { const c = document.querySelector('.cr-ai'); return c && !/豚豚在读/.test(c.innerText); }, null, { timeout: 60000 });
  await explainDone();
  if (!(await app.locator('.cr-ai .ai-tag--saig').count())) {
    await app.evaluate(() => location.reload());
    await app.waitForFunction(() => window.TT && TT.hub && TT.hub.ready && document.querySelector('.cr-ai'), null, { timeout: 30000 });
    await scrollTo('.cr-ai', 'center');
    await st.say(N.r3c2);
    await explainDone();
  }
  const aiT = await app.locator('.cr-ai').innerText();
  must(await app.locator('.cr-ai .ai-tag--saig').count() > 0 && /88/.test(aiT.split('\n').slice(2).join(' ')), '「豚豚帮你读懂这个分」由 SAIG 生成，写出 88 分（后端逐个核对数字）');
  await st.ring(app.locator('.cr-ai'));
  await snap('credit-ai');
  await s8;
  await st.unring();
  const s9 = st.say(N.r4);
  await scrollTo('.cr-entries', 'center');
  await st.click(app.locator('[data-to="/credit/rules"]'), NAV);
  await app.waitForSelector('.cr-formula');
  await st.zoom(PHONE_UP, { ms: 700 });
  await scrollTo('.cr-formula', 'center');
  await st.ring(app.locator('.cr-formula'));
  await sleep(3000);
  await scrollTo('.cr-smooth', 'center');
  await st.ring(app.locator('.cr-smooth'));
  await sleep(2600);
  await scrollTo('.cr-example', 'center');
  await st.zoom(PHONE_DOWN, { ms: 700 });
  const exT = await app.locator('.cr-example').innerText();
  must(/合计 = 20 \+ 37\.1 \+ 33\.5 − 3 = 87\.6 → 信用分 88（靠谱）/.test(exT) && /与「我的信用」显示一致：88 分 · 靠谱/.test(exT), '公开规则页「现场算一遍」：20 + 37.1 + 33.5 − 3 = 87.6 → 88，与「我的信用」一致');
  await st.ring(app.locator('.cr-example'));
  await snap('rules-example');
  await s9;
  await st.unring();

  // 刷分识别
  mark('5d 刷分识别');
  await st.chapter('5 · 完整演示 · 自动识别 3 种刷分');
  await st.zoom(PHONE_UP, { ms: 600 }); // 返回键在手机顶部，先把镜头移回上半屏
  await st.click(app.locator('#navBack'), NAV);
  await app.waitForSelector('.cr-entries');
  await scrollTo('.cr-entries', 'center');
  await st.click(app.locator('[data-to="/credit/fraud"]'), NAV);
  await app.waitForSelector('.cr-fc');
  await st.zoom(PHONE_UP, { ms: 700 });
  st.score(...SCORE.fraud);
  const s10 = st.say(N.r5a);
  const fk = (await app.locator('#view .kpis').first().innerText()).replace(/\s+/g, '');
  must(fk.includes('识别刷分3起') && fk.includes('涉及同学10人') && fk.includes('剔除评价60条'), '刷分识别页：3 起、涉及 10 人、剔除评价 60 条');
  await st.ring(app.locator('#view .kpis').first());
  await snap('fraud-top');
  await s10;
  const card = (i) => app.locator('.cr-fc').nth(i);
  const c0 = await card(0).innerText(), c1 = await card(1).innerText(), c2 = await card(2).innerText();
  must(/两人互刷好评/.test(c0) && /F1/.test(c0) && /罗同学与吴同学/.test(c0) && /14 单「双方互给 5★」/.test(c0) && /93%/.test(c0), 'F1 卡片：罗同学与吴同学 14 单双方互给 5★，占 93%');
  must(/多人刷分环/.test(c1) && /宋同学 → 谢同学 → 孙同学 → 宋同学/.test(c1) && /反向下单只有 0 单/.test(c1), 'F2 卡片：宋 → 谢 → 孙 → 宋，反向 0 单');
  must(/短时集中好评/.test(c2) && /25 分钟）内收到 7 条 5★/.test(c2), 'F3 卡片：周同学 25 分钟内收到 7 条 5★');
  const s11 = st.say(N.r5b);
  await app.evaluate(() => document.querySelectorAll('.cr-fc')[0].querySelector('.cr-fc__ev').scrollIntoView({ behavior: 'smooth', block: 'center' })); await sleep(700);
  await st.ring(card(0).locator('.cr-fc__ev'));
  await snap('fraud-f1');
  await s11;
  const s12 = st.say(N.r5d);
  const ba = card(0).locator('.cr-ba').first();
  must(/罗同学/.test(await ba.innerText()) && (await ba.innerText()).replace(/\s+/g, '').includes('9277'), 'F1 识别前后：罗同学 92 → 77');
  await app.evaluate(() => document.querySelectorAll('.cr-fc')[0].querySelector('.cr-fc__ba').scrollIntoView({ behavior: 'smooth', block: 'center' })); await sleep(700);
  await st.ring(card(0).locator('.cr-fc__ba'));
  await s12;
  const s13 = st.say(N.r5c);
  await app.evaluate(() => document.querySelectorAll('.cr-fc')[1].querySelector('.cr-fc__ev').scrollIntoView({ behavior: 'smooth', block: 'center' })); await sleep(700);
  await st.ring(card(1).locator('.cr-fc__ev'));
  await sleep(3600);
  await app.evaluate(() => document.querySelectorAll('.cr-fc')[2].querySelector('.cr-fc__ev').scrollIntoView({ behavior: 'smooth', block: 'center' })); await sleep(700);
  await st.ring(card(2).locator('.cr-fc__ev'));
  await snap('fraud-f3');
  await s13;
  await st.unring();
  // 复核参谋：按需点击才调用 SAIG；失败只重试一次（重新打开页面再点）
  const s14 = st.say(N.r5e);
  await app.evaluate(() => document.querySelectorAll('.cr-fc')[2].querySelector('.cr-fc__foot').scrollIntoView({ behavior: 'smooth', block: 'start' })); await sleep(700);
  await st.click(card(2).locator('[data-act="credit:review"]'));
  const reviewDone = () => app.waitForFunction(() => { const b = document.querySelectorAll('.cr-fc')[2].querySelector('.cr-fr--box'); return b && !/复核参谋在看证据/.test(b.innerText); }, null, { timeout: 60000 });
  await reviewDone();
  if (!(await card(2).locator('.cr-fr--box .ai-tag--saig').count())) {
    await app.evaluate(() => location.reload());
    await app.waitForFunction(() => window.TT && TT.hub && TT.hub.ready && document.querySelectorAll('.cr-fc').length === 3, null, { timeout: 30000 });
    await app.evaluate(() => document.querySelectorAll('.cr-fc')[2].querySelector('.cr-fc__foot').scrollIntoView({ block: 'start' })); await sleep(500);
    await st.click(card(2).locator('[data-act="credit:review"]'));
    await reviewDone();
  }
  const rvT = await card(2).locator('.cr-fr--box').innerText();
  must(await card(2).locator('.cr-fr--box .ai-tag--saig').count() > 0 && /建议维持标记|建议人工复核/.test(rvT) && /规则标记仍然有效/.test(rvT), `F3 复核参谋由 SAIG 生成（${/建议维持标记/.test(rvT) ? '建议维持标记' : '建议人工复核'}），写明规则标记仍然有效`);
  await app.evaluate(() => document.querySelectorAll('.cr-fc')[2].querySelector('.cr-fr--box').scrollIntoView({ behavior: 'smooth', block: 'center' })); await sleep(700);
  await st.ring(card(2).locator('.cr-fr--box'));
  await snap('fraud-review');
  await s14;
  // 管理员登录（密码只在内存里，用页面内请求登录，不出现在画面上），后台风控页先在第二块幕布打开
  const login = await app.evaluate((pw) => fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ id: 'admin', password: pw, admin: true }) }).then((r) => r.status), ADMIN_PW);
  must(login === 200, '管理员登录后台（随机密码，不打印）');
  const adminLoad = st.load('b', '/admin.html#/risk');
  const s15 = st.say(N.r5f);
  await scrollTo('.cr-ctrl', 'center');
  const ctrlNames = await app.locator('.cr-ctrl .cr-ctrl__m b').allInnerTexts();
  must(ctrlNames.join('、') === '林同学、陈同学、何同学' && (await app.locator('.cr-ctrl').innerText()).split('无异常').length === 4, '对照：订单最多的林同学、陈同学、何同学「无异常」');
  await st.ring(app.locator('.cr-ctrl'));
  await snap('fraud-ctrl');
  await s15;
  await st.unring();
  await st.hideCursor();

  // 管理后台风控页：服务端用同一份规则重算
  const adm = await adminLoad;
  await adm.waitForFunction(() => /系统在 \d+ 笔互助记录/.test(document.body.innerText) && document.querySelectorAll('.finding').length === 3, null, { timeout: 20000 });
  const admT = await adm.locator('body').innerText();
  must(/系统在 241 笔互助记录/.test(admT) && /两人互刷好评/.test(admT) && /多人刷分环/.test(admT) && /短时集中好评/.test(admT), '管理后台风控页：服务端在 241 笔记录里重算出同样 3 起');
  await st.fit('b', true);
  const oneLoad = st.load('a', '/__video/onepager.html');
  await st.show('b');
  const s16 = st.say(N.r6);
  await st.zoom({ x: 250, y: 80, w: 1450, h: 920 }, { ms: 800 });
  await st.ring(adm.locator('.kpis').first());
  await sleep(2600);
  await st.ring(adm.locator('.finding').first());
  await snap('admin-risk');
  await s16;
  await st.unring();

  // 说明完整：一页说明（A4 / PDF）+ 刷分识别报告
  mark('5e 说明文档');
  await st.chapter('5 · 完整演示 · 一页规则说明与刷分识别报告');
  const guideLoad = st.load('c', '/guide.html');
  const one = await oneLoad;
  const docFrame = await (await one.$('#doc')).contentFrame();
  await docFrame.waitForLoadState('load');
  must(/公开信用规则/.test(await docFrame.locator('body').innerText()), '一页说明从服务端原样加载（docs/14-credit/信用规则一页说明.html）');
  await st.fit('a', true);
  await st.show('a');
  st.score(...SCORE.doc);
  const s17 = st.say(N.r7);
  await sleep(1800);
  await st.ring(one.locator('#files'));
  await snap('onepager-files');
  await sleep(1600);
  await st.unring();
  await st.zoom({ x: 680, y: 30, w: 670, h: 520 }, { ms: 900 });
  await snap('onepager');
  await sleep(2600);
  const g = await guideLoad;
  await g.evaluate(() => { const t = document.querySelector('[data-task="14"]'); if (t) t.click(); });
  await g.waitForSelector('[data-doc="' + REPORT + '"]', { state: 'attached', timeout: 10000 });
  await st.fit('c', true);
  await st.show('c');
  await st.click(g.locator('[data-doc="' + REPORT + '"]').first());
  await g.waitForFunction(() => /刷分识别报告（#14）/.test((document.getElementById('modalB') || {}).innerText || ''), null, { timeout: 10000 });
  const repT = await g.locator('#modalB').innerText();
  must(/240/.test(repT) && /罗同学与吴同学在 11-08 至 11-26 间有 14 单/.test(repT), '刷分识别报告（渲染后）：240 单、F1 罗同学与吴同学 14 单');
  await st.zoom({ x: 480, y: 30, w: 960, h: 820 }, { ms: 800 });
  await snap('report');
  await s17;
  await st.hideCursor();

  // ── 6 突出亮点 ──
  mark('6 突出亮点');
  await st.chapter('6 · 突出亮点');
  await st.scene('a', '/__video/highlight.html');
  await snap('highlight');
  await st.say(N.h1);

  // ── 7 AI 使用与引用 ──
  mark('7 AI 使用与引用');
  await st.chapter('7 · AI 使用与引用');
  await st.scene('a', '/__video/ai.html');
  await snap('ai');
  await st.sayAll([N.ai1, N.ai2]);
  await sleep(1000);
  mark('结束');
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

console.log('分段起点（秒）：' + Object.entries(marks).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(' · '));
if (REHEARSE) { console.log(`彩排完成：核对 ${checks.length} 项全部通过；截图 → ${path.join(WORK, 'rehearse')}`); process.exit(0); }

const res = st.compose(OUT);
console.log(probe(WORK, OUT));
const dur = res.cues.length ? res.cues[res.cues.length - 1].t + res.cues[res.cues.length - 1].dur : 0;
if (dur > 240) console.warn(`⚠ 时长 ${dur.toFixed(0)} 秒，超过 4 分钟`);
// 字幕文件和带时间的讲稿
const ts = (s, srt) => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return srt ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${x.toFixed(3).padStart(6, '0').replace('.', ',')}` : `${String(m).padStart(2, '0')}:${String(Math.floor(x)).padStart(2, '0')}`; };
fs.writeFileSync(OUT.replace(/\.mp4$/, '.srt'), res.cues.map((c, i) => `${i + 1}\n${ts(c.t, 1)} --> ${ts(c.t + c.dur, 1)}\n${c.text}\n`).join('\n'));
if (!PREVIEW) {
  fs.writeFileSync(path.join(ROOT, 'docs', '14-credit', '视频讲稿.md'), `# 第 14 题演示视频讲稿\n\n> 由 \`node scripts/video/q14.mjs\` 录制时自动生成；配音：豆包语音合成大模型 3.0（${tts.voice}）。视频是真实服务端 + 真实 SAIG 模型 + 真实 Chrome 的录屏，讲到的数字和提交号都在录制时核对过（${checks.length} 项全部通过）。240 单模拟订单是程序按固定种子生成的虚构数据（题目要求自己生成至少 200 单），另 1 单是录制时真实完成并互评的互助单。\n\n| 时间 | 讲解 |\n|---|---|\n` + res.cues.map((c) => `| ${ts(c.t)} | ${c.text} |`).join('\n') + '\n');
}
const shotAt = []; for (let s = 3; s < dur; s += 15) shotAt.push(s); shotAt.push(Math.max(1, dur - 3));
console.log('抽帧：', thumbs(WORK, OUT, path.join(WORK, 'thumbs'), shotAt).length, '张 →', path.join(WORK, 'thumbs'));
console.log(`完成：${OUT}（时长 ${dur.toFixed(0)} 秒，核对 ${checks.length} 项全部通过）`);
