// 第 16 题演示视频（按评委评分表 7 段，控制在 4 分钟左右）：
//   1 产品介绍 → 2 本地文件夹 → 3 前后端代码 → 4 Git 与 GitHub → 5 完整产品演示 → 6 突出亮点 → 7 AI 使用与引用
//   node scripts/video/q16.mjs              豆包语音合成 3.0 配音（.env 里 DOUBAO_TTS_*），输出 ../提交视频/SAIG-16-演示视频.mp4
//   node scripts/video/q16.mjs --preview    系统语音预览，只核对画面和节奏，输出到 ../提交视频/预览/
//   node scripts/video/q16.mjs --slides     只把自做的幻灯片渲染成 PNG（不录制、不占录制位），看版面
// 演示主线：小禾选「冷静高效」→ 三种说法（SAIG 现场说 + 判别器盲认）→ 一致性自测 656 句 → 真跑一单（口吻前后一致）
//   → 两只豚豚各写一篇日记（冷静 / 元气）→ 日记详情：SAIG 重写 + 20 项核对 → 一键分享图 → 说明文档。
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
const P = require('../../src/core/persona.js');
const D = require('../../src/core/diary.js');
const { DatabaseSync } = require('node:sqlite');
const PREVIEW = process.argv.includes('--preview');
const SLIDES_ONLY = process.argv.includes('--slides');
const WORK = path.join(os.tmpdir(), 'tuntun-video-16');
const OUT_DIR = path.join(ROOT, '..', '提交视频', PREVIEW ? '预览' : '');
const OUT = path.join(OUT_DIR, PREVIEW ? 'SAIG-16-演示视频-预览（系统语音）.mp4' : 'SAIG-16-演示视频.mp4');
const REPO = 'https://github.com/zhengsuanfa/tuntun-huzhu';

// 下单时间要在未来：下午五点后录就改成晚上九点半前
const bjHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', hour12: false }).format(new Date()));
const ORDER = `帮我从一食堂带份鸡腿饭到东区，${bjHour < 17 ? '六点半前' : '九点半前'}，跑腿费3积分，餐费15以内`;

const Q = {
  no: '16', product: '豚豚互助', title: '豚豚性格和“豚豚日记”', level: 'B', score: 60,
  bg: '豚豚是每个同学自己的伙伴，说话要有自己的样子，主人也想知道豚豚今天替自己做了什么。',
  reqs: ['主人给豚豚设定性格（温柔细心 / 元气活泼 / 冷静高效），说话风格前后一致', '两只豚豚商量的过程整理成「豚豚日记」给主人看', '日记可以一键分享成图片', '交付可运行演示、3 篇日记样例、演示说明与截图'],
  criteria: [['3 种性格前后一致', 35], ['日记准确记录过程', 30], ['分享图好看', 15], ['说明完整', 20]],
  red: ['豚豚形象只用于本题，不得另作商用']
};
const SCORE = {
  persona: ['3 种性格前后一致', 35],
  diary: ['日记准确记录过程', 30],
  share: ['分享图好看', 15],
  doc: ['说明完整', 20]
};

const checks = [];
function must(cond, what) { checks.push([!!cond, what]); console.log((cond ? '✓ ' : '✗ ') + what); if (!cond) throw new Error('核对失败：' + what); }

// ── 录制前核对：本地最新提交 = GitHub 公开仓库 main（直接问远端，不看本地缓存）──
let headFull = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
let SHORT = headFull.slice(0, 7);
const remoteHead = () => (execFileSync('git', ['ls-remote', 'origin', 'refs/heads/main'], { cwd: ROOT, encoding: 'utf8', timeout: 30000 }).split(/\s+/)[0] || '').trim();
if (!SLIDES_ONLY) {
  const remoteFull = remoteHead();
  must(remoteFull && remoteFull === headFull, `本地最新提交 ${SHORT} = GitHub 公开仓库 main 的最新提交（git ls-remote）`);
}
gitInfo(ROOT);

// ── 本题的代码事实（口播里的数字都从这里来）──
const NAMES = P.IDS.map((id) => P.LIST[id].name);
must(P.IDS.length === 3 && NAMES.join('/') === '温柔细心/元气活泼/冷静高效', `三种性格：${NAMES.join('、')}`);
const SELF = P.selfTest();
const offDiag = P.IDS.reduce((s, a) => s + P.IDS.reduce((t, b) => t + (a === b ? 0 : (SELF.confusion[a] || {})[b] || 0), 0), 0);
must(P.INTENTS.length === 27 && SELF.total === 656 && SELF.correct === 656 && offDiag === 0, `一致性自测：${P.INTENTS.length} 种场景、${SELF.total} 句，判别器认对 ${SELF.correct} 句（100%），混淆矩阵非对角线 ${offDiag}`);
const samples = D.samples();
must(samples.length === 3 && new Set(samples.map((d) => d.persona)).size === 3 && samples.every((d) => { const v = D.verify(d); return v.ok && v.passed === 20 && v.total === 20; }), '3 篇示例日记三种性格各一篇，verify 都是 20/20');
// 本题文档（说明完整）
const DOC_DIR = 'docs/16-persona';
const SAMPLE_FILES = [['01-温柔-小禾带饭', 'gentle', '小禾带饭'], ['02-活泼-林同学接单取快递', 'lively', '林同学接单取快递'], ['03-冷静-陈同学代取作品集', 'calm', '陈同学代取作品集']];
const lineCount = (rel) => (fs.readFileSync(path.join(ROOT, rel), 'utf8').match(/\n/g) || []).length; // 与 wc -l 一致
const readmeLines = lineCount(`${DOC_DIR}/README.md`), demoLines = lineCount(`${DOC_DIR}/现场演示.md`);
const SHOTS = fs.readdirSync(path.join(ROOT, 'screenshots', '16')).filter((n) => n.endsWith('.png'));
must(SAMPLE_FILES.every(([f]) => /共 20\/20 项通过/.test(fs.readFileSync(path.join(ROOT, DOC_DIR, '日记样例', f + '.md'), 'utf8')) && fs.statSync(path.join(ROOT, DOC_DIR, '日记样例', f + '-分享图.png')).size > 100000), '3 篇日记样例（Markdown 末尾 20/20 核对）+ 3 张分享图都在');
must(SHOTS.length === 5, `screenshots/16 下 5 张关键截图`);
// 本题单测：录制前现场跑一遍
const TEST_FILES = ['tests/persona.test.js', 'tests/diary.test.js', 'tests/persona-ai.test.js'];
let testOut = '';
try { testOut = execFileSync(process.execPath, ['--test', ...TEST_FILES], { cwd: ROOT, encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { testOut = String(e.stdout || '') + '\n# fail ?'; }
const tPass = Number((testOut.match(/^# pass (\d+)/m) || [])[1]), tFail = Number((testOut.match(/^# fail (\d+)/m) || [])[1]);
must(tPass === 44 && tFail === 0, `本题单测 ${TEST_FILES.length} 个文件：${tPass} 项通过、${tFail} 项失败`);

// 讲稿：{显示|读法}，字幕显示前半，配音读后半
const N = {
  p1: '这是豚豚互助，参赛第 16 题：豚豚性格和「豚豚日记」。',
  p2: '主人给豚豚选性格，豚豚说话、写日记都用这个口吻，事实一字不改；每单结束写成日记，还能一键生成分享图。',
  f1: '本地项目目录：前端是根目录的页面加 {src/ui|src 下的 ui}；后端全在 server，本题的模型接口在 {ai/features|ai features}。',
  f2: '{src/core|src 下的 core} 是前后端共用的核心，性格引擎和日记引擎都在这里；数据库是一个 SQLite 文件，启动只要 {npm start|npm start}。',
  c1: '代码看日记这条链路：前端关键函数 {runDiaryAI|run diary AI}，把这单的协商记录 POST 给后端。',
  c2: '后端重算模板、让 SAIG 按性格写，服务函数 {checkDiary|check diary} 用 20 项核对和口吻判别逐条把关。',
  c3: '通过才返回，前端再复核才保存。前端不直连数据库：协商记录在服务端 SQLite。',
  g1: '本地 git log 的最新提交是 {' + SHORT + '|这一条}，',
  g2: '{GitHub 公开仓库 main 分支也是 ' + SHORT + '，两边一致。|GitHub 公开仓库 main 分支的最新提交，是同一个编号。}',
  m1: '完整演示：真实服务端、真实 SAIG 模型，三部手机同时在线。',
  a1: '评分点一，三种性格前后一致。三张卡说同一件事，口吻不同、事实一样；小禾选「冷静高效」，马上同步到服务端。',
  a3: '「三种说法」选「还价」，再让真实模型现场说。先看模板三句：4 积分、18:00 前、东区公共取餐点，一字不差。',
  a5: '模型说的时候看自测：27 种场景、656 句，判别器盲认，一致率 100%。',
  a5t: '自己写一句「搞定！冲！」，冷静高效的豚豚这样说，判别器立刻判成更像元气活泼。',
  a5f: '模型说的每一句，服务端都要核对事实，不合格就自动重写一次。',
  a6: 'SAIG 现场说的三句：事实都原样说出，判别器三句全认对。',
  a6x: 'SAIG 没通过核对的那句，保留模板说法：宁可不用，也不说错。',
  o1: '评分点二，日记准确记录过程。先真跑一单：小禾说一句话，SAIG 整理成任务卡。',
  o2: '发布后，林同学点「接这单」。',
  o3: '花积分要主人点头：小禾确认，18 积分冻结。',
  o4: '林同学取到、送达；小禾确认收到才放款，双方互评。',
  o5: '监视器上，小禾的豚豚已经是冷静高效：字段清楚、不寒暄；林同学的豚豚元气活泼：短句加感叹号。',
  d1: '两只豚豚各写了一篇日记：一篇冷静、一篇元气，跑腿费 3 积分、东区公共取餐点，事实完全一致。',
  d2: '日记的原料，就是服务端数据库里这单的协商记录：第 1 轮问了 3 位、谁接了单、宿舍号被拒、主人的每次确认，都写到了。',
  d2f: 'SAIG 正按冷静高效重写，写完要先过逐条核对，过了才替换上来。',
  d3: 'SAIG 重写的版本通过 20 项核对，替换上来了。',
  d3x: 'SAIG 这次没过核对，保留模板版本：宁可不用，也不让错的数字出现。',
  d4: '展开核对：20 项全绿，每个数字都能在原始记录里找到。',
  s1: '评分点三，分享图：一键在本机现画，性格徽章、关键句、费用地点时间和协商轨迹都在。',
  s2: '不上传、没有二维码，点保存直接存到本机。',
  k1: '评分点四，说明完整：{README|read me}、5 分钟演示稿、5 张截图；三篇日记样例三种性格各一篇，附分享图；本题 44 项单元测试全部通过。',
  h1: '亮点：性格只改怎么说，事实由代码给、由代码核；模型的每句话都要过判别器和 20 项核对，不过就退回模板。',
  ai1: 'AI 使用声明：大模型是 SAIG 平台的 {qwen4-max|千问 4 max}，只在服务端调用，用来按性格说话、重写日记、理解主人的话；配音用豆包语音合成 3.0。',
  ai2: '本项目在 Claude Code 辅助下开发，由团队审阅。谢谢评委。'
};

// ── 前后端代码：按锚点找真实行号（文件改了也不会指错行）──
const lineOf = (file, needle, from = 1) => {
  const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n');
  for (let i = from - 1; i < lines.length; i++) if (lines[i].includes(needle)) return i + 1;
  throw new Error(`${file} 里找不到「${needle}」`);
};
const FE = 'src/ui/pages/persona.js', BE = 'server/ai/features/persona.js';
const feFn = lineOf(FE, 'function runDiaryAI(ctx, d, p)'), feEnd = lineOf(FE, 'function aiBar(', feFn) - 2;
const feCall = lineOf(FE, "aiCall('/api/ai/diary'", feFn), feOk = lineOf(FE, 'if (aiOk(m))', feCall);
const beFn = lineOf(BE, 'function checkDiary(out, cx)'), beEnd = lineOf(BE, 'async function diary(', beFn) - 2;
const beVerify = lineOf(BE, 'D.verify(cand, cx.msgs)', beFn), beClaims = lineOf(BE, 'D.claims(cand, cx.msgs)', beFn), beStyle = lineOf(BE, 'P.check(D.textOf(cand)', beFn);
const beRoute = lineOf(BE, "'/api/ai/diary': { POST: diary }");
must(feEnd - feFn < 30 && beEnd - beFn < 30 && beRoute > beEnd, `代码页：前端 runDiaryAI 第 ${feFn}–${feEnd} 行，后端 checkDiary 第 ${beFn}–${beEnd} 行，路由 POST /api/ai/diary 第 ${beRoute} 行`);

// ── 自做的「说明文档」页：文档清单 + 3 张样例分享图（图片由本机服务端读磁盘）──
function docsSlide() {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const color = { gentle: ['#2F78FA', '#E3EDFF'], lively: ['#E08A00', '#FFF1D9'], calm: ['#6A5BE2', '#ECEAFD'] };
  const items = [
    ['README.md', `性格引擎、三种口吻的判别标记、日记流水线、20 项核对、真实模型接入、评分点与红线对照`, `${readmeLines} 行`],
    ['现场演示.md', '5 分钟演示脚本（每段做什么、讲什么）+ 备用问答', `${demoLines} 行`],
    ['日记样例 × 3', '三种性格各一篇 Markdown，末尾附 20 项核对结果；每篇配一张分享图', '20/20'],
    ['关键截图 × 5', SHOTS.map((n) => n.replace(/^\d+-|\.png$/g, '')).join(' · '), 'screenshots/16'],
    ['单元测试', `persona / diary / 模型接入 3 个测试文件，录制前现场运行：${tPass} 项通过、${tFail} 项失败`, `${tPass} 项`]
  ];
  const imgs = SAMPLE_FILES.map(([f, pid, label], i) => {
    const src = '/' + [DOC_DIR, '日记样例', f + '-分享图.png'].map((s) => s.split('/').map(encodeURIComponent).join('/')).join('/');
    return `<figure class="shot in" id="img-${i}" style="--d:${(0.25 + i * 0.12).toFixed(2)}s;--pc:${color[pid][0]};--ps:${color[pid][1]}"><img src="${src}" alt=""><figcaption><b>${esc(P.LIST[pid].name)}</b>${esc(label)}</figcaption></figure>`;
  }).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>说明文档</title><style>
*{box-sizing:border-box}
html,body{margin:0;width:1920px;height:1080px;overflow:hidden}
body{font-family:"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei",system-ui,sans-serif;color:#15172A;background:linear-gradient(180deg,#DDE8FD 0%,#E3ECFE 38%,#EAF1FE 70%,#EEF3FE 100%);-webkit-font-smoothing:antialiased}
.stage{position:absolute;left:0;top:0;width:1920px;height:960px;padding:40px 64px 0}
.in{animation:rise .62s cubic-bezier(.22,1,.36,1) backwards;animation-delay:var(--d,0s)}
@keyframes rise{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}
.kick{display:inline-flex;align-items:center;height:36px;padding:0 16px;border-radius:12px;background:#2F78FA;color:#fff;font-size:19px;font-weight:800;letter-spacing:1px;box-shadow:0 8px 18px rgba(47,120,250,.25)}
h1{margin:12px 0 0;font-size:52px;line-height:1.15;font-weight:800;letter-spacing:.5px}
.main{display:grid;grid-template-columns:860px 1fr;gap:40px;margin-top:30px}
.list{display:flex;flex-direction:column;gap:14px}
.it{display:grid;grid-template-columns:50px 1fr auto;gap:16px;align-items:center;padding:16px 22px;border-radius:20px;background:rgba(255,255,255,.8);border:1px solid #fff;box-shadow:0 14px 36px rgba(70,110,190,.13),0 2px 6px rgba(70,110,190,.07)}
.it .no{display:flex;align-items:center;justify-content:center;width:48px;height:48px;border-radius:14px;background:#E3EDFF;color:#2B5FD9;font-size:23px;font-weight:800}
.it h3{margin:0;font-size:27px;line-height:1.3;font-weight:800;font-family:"SF Mono",Menlo,"PingFang SC",monospace}
.it p{margin:4px 0 0;font-size:20px;line-height:1.45;color:#3A3F52}
.it em{font-style:normal;white-space:nowrap;display:inline-flex;align-items:center;height:34px;padding:0 14px;border-radius:999px;background:#DDF5E7;color:#1F9D5B;font-size:18px;font-weight:800}
.shots{display:grid;grid-template-columns:repeat(3,1fr);gap:22px;align-items:start}
.shot{margin:0;display:flex;flex-direction:column;align-items:center;gap:12px}
.shot img{width:100%;border-radius:18px;box-shadow:0 0 0 5px #fff,0 18px 40px rgba(40,70,140,.2);display:block}
.shot figcaption{display:flex;flex-direction:column;align-items:center;gap:6px;font-size:19px;color:#3A3F52;font-weight:600}
.shot figcaption b{display:inline-flex;height:32px;align-items:center;padding:0 14px;border-radius:999px;background:var(--ps);color:var(--pc);font-size:18px;font-weight:800}
.cap{font-size:20px;color:#6B7183;font-weight:600;margin:0 0 14px}
</style></head><body><div class="stage">
<div class="in"><span class="kick">5 · 完整演示 · 评分点四</span><h1>说明完整：文档、日记样例、测试</h1></div>
<div class="main">
  <div class="list">${items.map((it, i) => `<div class="it in" id="doc-${i}" style="--d:${(0.08 + i * 0.07).toFixed(2)}s"><span class="no">${i + 1}</span><div><h3>${esc(it[0])}</h3><p>${esc(it[1])}</p></div><em>${esc(it[2])}</em></div>`).join('')}</div>
  <div><p class="cap in">docs/16-persona/日记样例 · 三张分享图（本机 canvas 绘制，2 倍像素）</p><div class="shots">${imgs}</div></div>
</div></div></body></html>`;
}

const env = readEnv();
fs.mkdirSync(WORK, { recursive: true });
const srvEnv = { HOST: '127.0.0.1', TUNTUN_ADMIN_PASSWORD: crypto.randomBytes(12).toString('hex') };
for (const [k, v] of Object.entries(env)) if (/^(SAIG_|AI_)/.test(k)) srvEnv[k] = v;
fs.rmSync(path.join(WORK, 'db'), { recursive: true, force: true });
fs.mkdirSync(path.join(WORK, 'db'), { recursive: true });
const DB = path.join(WORK, 'db', 'tuntun.db');
const srv = createServer({ env: srvEnv, dbFile: DB, log: () => {} });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const core = () => srv.bus.core;
must(srv.aiConfig && srv.aiConfig.configured && srv.aiConfig.model === 'qwen4-max', `服务端已接真实模型：${srv.aiConfig && srv.aiConfig.model}`);

const slides = {
  title: titleSlide(Q),
  folder: folderPage({ root: ROOT, dbPath: DB }),
  code: codePage({
    root: ROOT, title: '豚豚日记怎么写成：前端 → 后端 → 模型 → 核对',
    chain: [
      { t: '日记详情页', sub: '打开时自动请 SAIG 重写', g: 'fe' },
      { t: 'runDiaryAI()', sub: 'POST /api/ai/diary', pane: 0, lines: [feCall] },
      { t: '后端路由 diary()', sub: '重算模板 → SAIG 按性格写', g: 'be' },
      { t: 'checkDiary()', sub: '20 项核对 · 声明 · 口吻', pane: 1, lines: [beVerify, beClaims, beStyle] },
      { t: '前端再复核', sub: 'aiOk() 通过才保存', pane: 0, lines: [feOk] }
    ],
    panes: [
      { file: FE, from: feFn, to: feEnd, label: '前端关键函数 runDiaryAI()', sub: '把这单的协商记录 POST 给后端；拿回来再复核才保存', marks: [feCall, feOk] },
      { file: BE, from: beFn, to: beEnd, label: '后端服务函数 checkDiary()', sub: '模型写的日记：verify 20 项 → 事实声明 → 口吻判别', marks: [beVerify, beClaims, beStyle] }
    ],
    note: '前端不直连数据库：协商记录存在服务端 SQLite，模型只在服务端调用，页面只发 HTTP 请求'
  }),
  git: gitPage({ root: ROOT, repoUrl: REPO }),
  docs: docsSlide(),
  highlight: listSlide({
    kicker: '6 · 突出亮点', title: '性格与日记背后的亮点', mascot: 'tt-cheer',
    items: [
      ['同一事实，三种口吻', `事实先统一格式化，三种性格只换说法；${SELF.total} 句盲认一致率 100%`, 'TTPersona'],
      ['模型只管措辞', 'SAIG 写的每句话、每篇日记都过判别器和 20 项核对，不过就重写 1 次，仍不过退回模板', 'SAIG'],
      ['日记可追溯', '每个数字都能在原始协商记录里找到；详情页展开就是原始 JSON', '20 项'],
      ['分享图本机绘制', 'canvas 现画、豚豚按原图比例、无二维码、不上传', 'canvas']
    ],
    foot: '动效：换性格时插画弹出、日记重写后新段落依次浮现，全部原生 CSS，无框架'
  }),
  ai: listSlide({
    kicker: '7 · AI 使用与引用', title: 'AI 使用声明与技术来源', mascot: 'tt-hello',
    items: [
      ['大模型 · SAIG qwen4-max', '按性格现场说一句、按性格重写日记、理解主人的一句话生成任务卡；OpenAI 兼容接口，只在服务端调用，密钥不进前端', '模型'],
      ['配音 · 豆包语音合成 3.0', '本视频旁白：火山引擎豆包语音「团子 3.0」音色', '语音'],
      ['技术来源', 'Node.js 内置 http / node:sqlite；Canvas 2D（分享图）；Playwright（录屏与端到端测试）；AVFoundation（合成视频）', '开源'],
      ['参考', '口吻判别为自研加权标记打分；豚豚之间的消息 tuntun-a2a/1.1 参考 Google A2A 开放协议', '参考'],
      ['AI 辅助开发声明', `代码、文档与本视频脚本在 Claude Code（Anthropic）辅助下完成，由团队审阅；本题 ${tPass} 项单元测试现场运行全部通过`, '声明']
    ],
    foot: '全部数据虚构 · 虚拟积分沙盒 · 豚豚形象仅用于本题演示 · 仓库 ' + REPO.replace('https://', '')
  })
};

if (SLIDES_ONLY) {
  const { chromium } = require('playwright-core');
  const dir = path.join(WORK, 'slides');
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.route(base + '/__video/**', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: slides[new URL(route.request().url()).pathname.replace(/^\/__video\/|\.html$/g, '')] || 'no' }));
  for (const name of Object.keys(slides)) {
    await page.goto(`${base}/__video/${name}.html`, { waitUntil: 'load' });
    await sleep(1600);
    if (name === 'code') await page.evaluate(() => window.step(3));
    if (name === 'folder') console.log('  #16 文件行：', await page.evaluate(() => ['src/ui/pages/persona.js', 'src/core/persona.js', 'src/core/diary.js', 'server/ai/features/persona.js'].map((p) => p + '=' + document.querySelectorAll(`.row[data-path="${p}"]`).length).join(' ')));
    await page.screenshot({ path: path.join(dir, name + '.png') });
  }
  await browser.close();
  srv.close();
  console.log('幻灯片 →', dir);
  process.exit(0);
}

const tts = createTTS({ preview: PREVIEW, cacheDir: path.join(WORK, 'tts'), env });
console.log(`配音：${tts.provider}${tts.api ? ' ' + tts.api : ''}（${tts.voice}）`);
await tts.prepare(Object.values(N));

// 真实接口返回（只记本题两个模型接口）：口播里讲到的模型结果都对照这里
const aiResp = { say: [], diary: [] };
const st = await openStudio({ base, workDir: WORK, tts, slides, label: 'tuntun-video-16 · 豚豚互助 · 第 16 题' });
st.page.on('response', async (r) => {
  const p = new URL(r.url()).pathname;
  if (p !== '/api/ai/persona-say' && p !== '/api/ai/diary') return;
  let j = null; try { j = await r.json(); } catch {}
  (p === '/api/ai/diary' ? aiResp.diary : aiResp.say).push({ req: (() => { try { return JSON.parse(r.request().postData() || '{}'); } catch { return {}; } })(), res: j || { ok: false } });
});
// 排队等录制位期间别的会话可能推送过：拿到录制位后再核对一次，提交号变了就重做 Git 页和那两句口播
{
  const h2 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(), r2 = remoteHead();
  if (h2 !== headFull) {
    headFull = h2; SHORT = h2.slice(0, 7);
    N.g1 = '本地 git log 的最新提交是 {' + SHORT + '|这一条}，';
    N.g2 = '{GitHub 公开仓库 main 分支也是 ' + SHORT + '，两边一致。|GitHub 公开仓库 main 分支的最新提交，是同一个编号。}';
    slides.git = gitPage({ root: ROOT, repoUrl: REPO });
    await tts.prepare([N.g1, N.g2]);
  }
  must(r2 && r2 === headFull, `拿到录制位后再核对：本地最新提交 ${SHORT} = GitHub 公开仓库 main`);
}
const norm0 = (s) => String(s).replace(/\s+/g, '');
const waitFor = async (fn, ms, what) => { const t = Date.now(); while (!(await fn())) { if (Date.now() - t > ms) throw new Error('等待超时：' + what); await sleep(200); } };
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
  await sleep(400);
  const focus = (g) => fold.evaluate((x) => window.focusGroup(x), g);
  const row = (p) => fold.locator(`.row[data-path="${p}"]`).first();
  for (const p of ['src/ui/pages/persona.js', 'server/ai/features/persona.js', 'src/core/persona.js', 'src/core/diary.js']) must(await row(p).count() === 1, `目录页里有本题文件 ${p}`);
  await focus('fe');
  const sf1 = st.say(N.f1);
  await sleep(2400); await st.ring(row('src/ui/pages/persona.js'));
  await sleep(2400); await st.unring(); await focus('be'); await sleep(1500); await st.ring(row('server/ai/features/persona.js'));
  await sf1; await st.unring();
  await focus('core');
  const sf2 = st.say(N.f2);
  await sleep(1500); await st.ring(row('src/core/persona.js')); await sleep(1200); await st.ring(row('src/core/diary.js'));
  await sleep(2000); await st.unring(); await focus('db'); await sleep(2600); await focus('start');
  await sf2;
  await focus(null);

  // ── 3 前后端代码 ──
  await st.chapter('3 · 前后端代码：日记这条链路');
  const code = await st.scene('a', '/__video/code.html');
  await sleep(300);
  const step = (i) => code.evaluate((x) => window.step(x), i);
  await step(0); await sleep(400); await step(1); await st.say(N.c1);
  await step(2); const sc2 = st.say(N.c2); await sleep(2600); await step(3); await sc2;
  await step(4); const sc3 = st.say(N.c3); await sleep(2400); await st.ring(code.locator('#note')); await sc3;
  await st.unring();

  // ── 4 Git 与 GitHub ──
  await st.chapter('4 · Git 与 GitHub：本地提交 = 公开仓库');
  const gitp = await st.scene('a', '/__video/git.html');
  await sleep(300);
  must(norm0(await gitp.locator('#headHash').innerText()).slice(0, 7) === SHORT && norm0(await gitp.locator('#ghRemote .hsh').innerText()).slice(0, 7) === SHORT, `Git 页：本地 HEAD ${SHORT}，origin/main ${SHORT}（git ls-remote 已核对 GitHub 公开仓库 main 同为 ${SHORT}）`);
  await st.ring(gitp.locator('#headHash'));
  await st.say(N.g1);
  await st.ring(gitp.locator('#ghRemote'));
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
  const ZX = { x: 20, y: 140, w: 400, h: 850 };       // 小禾整部手机
  const sm1 = st.say(N.m1);
  await sleep(1600); await st.ring(demo.locator('#online'));
  await sm1; await st.unring();

  // 评分点一：选性格
  await st.chapter('5 · 完整演示 · 选性格：同一件事，三种口吻');
  st.score(...SCORE.persona);
  await st.zoom(ZX, { ms: 800 });
  await st.click(X.locator('#tabbar a[href="#/me"]'), { pause: 200 });
  await st.click(X.locator('[data-to="/persona"]').first(), { pause: 200 });
  await X.waitForSelector('[data-act="ps:pick"][data-id="calm"]');
  must(await X.locator('.ps-card--on').getAttribute('data-id') === 'gentle' && !core().state.persona.xiaohe, '小禾的豚豚开场是默认的「温柔细心」');
  const cardSays = await X.locator('.ps-card__say').allInnerTexts();
  must(cardSays.length === 3 && cardSays.every((t) => ['林同学', '18:00 前', '东区公共取餐点', '3 积分'].every((k) => t.includes(k))) && cardSays.every((t, i) => P.check(t, P.IDS[i]).best === P.IDS[i]), '三张卡的示例句：同一件事（林同学、18:00 前、东区公共取餐点、3 积分），口吻各被判成对应性格');
  const sa1 = st.say(N.a1);
  for (const id of ['gentle', 'lively']) {
    const say = X.locator(`[data-act="ps:pick"][data-id="${id}"] .ps-card__say`);
    await say.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await sleep(600); await st.ring(say); await sleep(1500);
  }
  await st.unring();
  await st.click(X.locator('[data-act="ps:pick"][data-id="calm"]'), { pause: 200 });
  await waitFor(() => core().state.persona.xiaohe === 'calm', 8000, '服务端收到性格');
  must(core().state.persona.xiaohe === 'calm' && await X.locator('.ps-card--on').getAttribute('data-id') === 'calm', '小禾换成「冷静高效」：页面标「当前」，服务端 core.state.persona.xiaohe = calm');
  await sleep(500); await st.ring(X.locator('.ps-card--on'));
  await sa1; await st.unring();

  // 三种说法：模型现场说（一句一句排队），同时看模板和自测
  await st.chapter('5 · 完整演示 · 三种说法：模板 + 模型现场说');
  await st.click(X.locator('[data-act="go"][data-to="/persona/compare"]'), { pause: 150 });
  await st.click(X.locator('[data-act="ps:intent"][data-i="counter"]'), { pause: 150 });
  await sleep(300);
  const bubbles = await X.locator('.ps-say__bubble').allInnerTexts();
  must(bubbles.length === 3 && bubbles.every((t) => ['4 积分', '18:00 前', '东区公共取餐点'].every((k) => t.includes(k))) && bubbles.every((t, i) => P.check(t, P.IDS[i]).best === P.IDS[i]), '还价的三种模板说法：都含 4 积分、18:00 前、东区公共取餐点，各被判成对应性格');
  const nSay0 = aiResp.say.length;
  const sa3 = st.say(N.a3);
  await st.click(X.locator('[data-act="ps:sayall"]'), { pause: 150 });
  const tSay = Date.now();
  for (let i = 0; i < 3; i++) {
    const b = X.locator('.ps-say__bubble').nth(i);
    await b.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await sleep(600); await st.ring(b); await sleep(1500);
  }
  await sa3; await st.unring();
  const sayDone = () => aiResp.say.length - nSay0 >= 3;
  await st.click(X.locator('[data-act="go"][data-to="/persona/test"]'), { pause: 150 });
  await st.click(X.locator('[data-act="ps:test"]').first(), { pause: 150 });
  await sleep(300);
  const kpi = (await X.locator('.ps-kpis').first().innerText()).replace(/\s+/g, ' ');
  must(/656/.test(kpi) && /100%/.test(kpi) && await X.locator('.ps-matrix .ps-miss').count() === 0, `页面自测：${kpi}，混淆矩阵对角线外 0`);
  const sa5 = st.say(N.a5);
  await st.ring(X.locator('.ps-kpis').first()); await sleep(3000);
  const mx = X.locator('.ps-matrix');
  await mx.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await sleep(600); await st.ring(mx);
  await sa5; await st.unring();
  if (!sayDone()) { // 模型还没说完：现场写一句给判别器认（不留空白）
    const tryBox = X.locator('#psTry');
    await tryBox.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await sleep(600);
    const sa5t = st.say(N.a5t);
    await st.click(X.locator('[data-act="ps:tryp"][data-id="calm"]'), { pause: 100 });
    await st.click(tryBox, { pause: 100, after: 100 });
    await tryBox.fill('搞定！冲！');
    await sleep(500);
    const tr = (await X.locator('.ps-tryres').innerText()).replace(/\s+/g, ' ');
    must(/更像「元气活泼」/.test(tr) && P.check('搞定！冲！', 'calm').best === 'lively', `自己写一句「搞定！冲！」选冷静高效：页面判为「${tr.slice(0, 12)}…」`);
    await st.ring(X.locator('.ps-tryres'));
    await sa5t; await st.unring();
  }
  await st.click(X.locator('[data-act="go"][data-to="/persona/compare"]'), { pause: 150 });
  if (!sayDone()) await st.say(N.a5f);
  await waitFor(sayDone, 150000, 'SAIG 三种性格说完');
  console.log(`  SAIG 三种说法用时 ${((Date.now() - tSay) / 1000).toFixed(1)} 秒`);
  await X.waitForFunction(() => document.querySelectorAll('.ps-live__text, .ps-live__err').length >= 3, null, { timeout: 15000 });
  const said = aiResp.say.slice(nSay0, nSay0 + 3);
  const sayOk = said.map((x) => {
    const r = x.res, pid = x.req.persona;
    return !!(r && r.ok && x.req.intent === 'counter' && Array.isArray(r.must) && r.must.length >= 3 && r.must.every((m) => r.text.replace(/\s+/g, '').includes(m.replace(/\s+/g, ''))) &&
      r.check && r.check.ok && r.check.best === pid && P.check(r.text, pid).best === pid);
  });
  console.log('  SAIG 三种说法：' + said.map((x) => `${x.req.persona}:${x.res.ok ? x.res.text : '未通过'}（attempts ${x.res.attempts || '-'}）`).join(' | '));
  must(new Set(said.map((x) => x.req.persona)).size === 3, 'SAIG 三种性格各说了一句（/api/ai/persona-say × 3）');
  const allSay = sayOk.every(Boolean);
  if (allSay) {
    const sumTxt = (await X.locator('.ps-ai').first().innerText()).replace(/\s+/g, ' ');
    must(/现场说了 3 句，判别器认对 3 句/.test(sumTxt), `SAIG 三句：事实（${said[0].res.must.join('、')}）都原样说出，服务端和本机判别器都认对；页面「${sumTxt.slice(0, 30)}…」`);
  } else must(said.every((x, i) => sayOk[i] || !x.res.ok), 'SAIG 没通过核对的句子页面保留模板说法');
  const sa6 = st.say(allSay ? N.a6 : N.a6x);
  const lives = X.locator('.ps-live');
  for (let i = 0; i < 3; i++) {
    const lv = lives.nth(i);
    await lv.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await sleep(600); await st.ring(lv); await sleep(1300);
  }
  await sa6; await st.unring();

  // 评分点二：真跑一单
  await st.chapter('5 · 完整演示 · 真跑一单：一句话到完成');
  for (let i = 0; i < 3 && !(await X.locator('#tabbar a[href="#/tt"]').isVisible()); i++) { await st.click(X.locator('#navBack'), { pause: 100 }); await sleep(300); }
  await st.click(X.locator('#tabbar a[href="#/tt"]'), { pause: 150 });
  st.score(...SCORE.diary);
  await st.zoom({ x: 20, y: 300, w: 420, h: 690 }, { ms: 800 });
  const so1 = st.say(N.o1);
  await st.type(X.locator('#ttInput'), ORDER, { delay: 40 });
  await st.click(X.locator('#ttForm button.send'), { pause: 120 });
  const tAsk = Date.now();
  const cardReady = X.waitForSelector('[data-act="a2a:publish"], [data-talk="off"]', { timeout: 90000 });
  await so1;
  await cardReady;
  if (await X.$('[data-talk="off"]') && !(await X.$('[data-act="a2a:publish"]'))) { // 模型偶发失败：只重试一次
    await st.click(X.locator('[data-act="a2a:retry"]').last());
    await X.waitForSelector('[data-act="a2a:publish"]', { timeout: 90000 });
  }
  console.log(`  SAIG 理解一句话用时 ${((Date.now() - tAsk) / 1000).toFixed(1)} 秒`);
  await X.evaluate(() => document.getElementById('main').scrollTo({ top: 99999, behavior: 'smooth' }));
  await sleep(600);
  const view = await X.locator('#view').innerText();
  must(/鸡腿饭/.test(view) && /东区公共取餐点/.test(view) && await X.locator('.aa-task .ai-tag--saig').count() > 0, '任务卡由 SAIG 生成：鸡腿饭、东区公共取餐点（标「SAIG 生成」）');
  await st.ring(X.locator('.aa-task').last()); await sleep(800); await st.unring();
  const so2 = st.say(N.o2);
  await st.click(X.locator('[data-act="a2a:publish"]').last(), { pause: 150 });
  const tPub = Date.now(); // 模拟同学让真人先决定的 12 秒从这里开始：后面的操作不等讲解
  const askL = L.locator('[data-act="a2a:askme"]').first();
  await askL.waitFor({ state: 'visible', timeout: 30000 });
  await st.zoom({ x: 430, y: 420, w: 400, h: 570 }, { ms: 600 });
  await st.click(askL, { pause: 100 });
  await L.waitForSelector('#layer .sheet');
  await sleep(350);
  await st.click(L.locator('#layer button:has-text("接这单")'), { pause: 100 });
  must(Date.now() - tPub < 12500, `林同学在发布后 ${((Date.now() - tPub) / 1000).toFixed(1)} 秒点了「接这单」（模拟同学让真人先决定的 12 秒之内）`);
  await so2;
  const tid = await X.evaluate(() => TT.hub.threads()[0].id);
  await waitFor(() => core().state.threads[tid] && core().state.threads[tid].provider === 'lin', 10000, '林同学接单');
  const acc = core().state.threads[tid].log.find((m) => m.type === 'task.accept');
  must(acc && acc.owner_ok && acc.owner_ok.decision === 'accept+meet', '林同学接单：task.accept 带 owner_ok: accept+meet');
  // 协商 → 主人确认冻结
  await X.waitForSelector('[data-act="a2a:answer"][data-v="yes"]', { timeout: 40000 });
  await X.evaluate(() => document.getElementById('main').scrollTo({ top: 99999, behavior: 'smooth' }));
  await st.zoom({ x: 20, y: 160, w: 420, h: 830 }, { ms: 700 });
  const so3 = st.say(N.o3);
  await st.click(X.locator('[data-act="a2a:answer"][data-v="yes"]').last(), { pause: 250 });
  await st.click(X.locator('#layer button:has-text("确认冻结")'), { pause: 150 });
  await sleep(700);
  must(core().state.threads[tid].log.some((m) => m.type === 'order.confirm' && m.owner_ok && m.owner_ok.decision === 'spend+meet') && core().state.escrow === 1800 && core().reconcile().ok, 'order.confirm 带 owner_ok: spend+meet，担保中 18.00，账本对平');
  await so3;
  const so4 = st.say(N.o4);
  await st.click(L.locator('.aa-curr, [data-act="go"][data-to="/t/' + tid + '"]:visible').first(), { pause: 100 });
  await st.click(L.locator('[data-stage="picked_up"]'), { pause: 100 });
  await st.click(X.locator(`[data-act="go"][data-to="/t/${tid}"]:visible`).first(), { pause: 100 });
  await sleep(300);
  await st.click(L.locator('[data-stage="delivered"]'), { pause: 100 });
  await X.waitForFunction(() => /已送达/.test((document.querySelector('.aa-ptitle') || {}).textContent || ''), null, { timeout: 15000 });
  await st.click(X.locator('[data-act="a2a:receive"]').first(), { pause: 100 });
  await st.click(X.locator('#layer button:has-text("确认收到")'), { pause: 100 });
  await X.waitForSelector('[data-act="a2a:rate"]', { timeout: 15000 });
  await st.click(X.locator('[data-act="a2a:tag"]').first(), { pause: 100 });
  await st.click(X.locator('[data-act="a2a:rate"]'), { pause: 100 });
  await L.waitForSelector('[data-act="a2a:rate"]', { timeout: 15000 });
  await st.click(L.locator('[data-act="a2a:rate"]'), { pause: 100 });
  await sleep(500);
  const th = core().state.threads[tid];
  must(th.status === 'closed' && th.result === 'released' && Object.keys(th.ratings).length === 2 && th.log.some((m) => m.type === 'order.receive' && m.owner_ok && m.owner_ok.decision === 'receive'), '确认收到（owner_ok: receive）后放款，双方互评（rating.submit × 2）');
  must(core().state.bal.xiaohe === 8200 && core().state.bal.lin === 11800 && core().reconcile().ok, '小禾 100 → 82，林同学 100 → 118，账本对平');
  // 两边都去看日记：小禾的日记详情一打开，SAIG 就在后台重写（先看监视器，不干等）
  const nD0 = aiResp.diary.length;
  await st.click(X.locator('[data-act="go"][data-to="/diary"]:visible').first(), { pause: 100 });
  await X.waitForSelector('.ps-dcard');
  await st.click(X.locator('.ps-dcard').first(), { pause: 100 });
  await X.waitForSelector('.ps-body');
  await st.click(L.locator('[data-act="go"][data-to="/diary"]:visible').first(), { pause: 100 });
  await L.waitForSelector('.ps-dcard');
  await so4;

  // 监视器：口吻前后一致
  await st.chapter('5 · 完整演示 · 协商里的口吻：前后一致');
  // 只挑豚豚之间的 A2A 消息（监视器蓝色那类），按类型优先级找第一条口吻被判对、且监视器上正显示着的
  const feedOf = (m) => demo.locator('#feed > *', { hasText: m.text.slice(0, 12) }).first();
  const norm = (s) => String(s).replace(/\s+/g, '');
  const pickTone = async (from, pid, re, types) => {
    for (const t of types) {
      for (const m of th.log.filter((x) => x.type === t && x.from === from && /^tt:/.test(x.to || ''))) {
        const c = P.check(m.text, pid);
        if (!(re.test(m.text) && c.ok && c.best === pid)) continue;
        const it = feedOf(m);
        if (await it.count() && norm(await it.innerText()).includes(norm(m.text))) return m;
      }
    }
    return null;
  };
  const mX = await pickTone('tt:xiaohe', 'calm', /：/, ['nego.agree', 'info.reply', 'order.confirm', 'order.receive', 'match.found']);
  const mL = await pickTone('tt:lin', 'lively', /！/, ['order.progress', 'task.accept', 'nego.propose']);
  must(mX && mL, `协商消息：小禾的豚豚（${mX && mX.type}）「${mX && mX.text}」被判为冷静高效；林同学的豚豚（${mL && mL.type}）「${mL && mL.text}」被判为元气活泼；监视器上显示的就是这两条（与服务端记录一致）`);
  await st.zoom({ x: 1250, y: 150, w: 650, h: 700 }, { ms: 800 });
  const so5 = st.say(N.o5);
  for (const m of [mX, mL]) {
    const it = feedOf(m);
    await it.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await sleep(600); await st.ring(it); await sleep(3300);
  }
  await so5; await st.unring();

  // 两只豚豚各写一篇日记
  await st.chapter('5 · 完整演示 · 两只豚豚各写一篇日记');
  const diaryOf = (F, who) => F.evaluate(([w, id]) => { const l = TT.ctx.load('diary/' + w, []); return l.find((x) => (x.thread || '') === id) || null; }, [who, tid]);
  const tplX = (await X.evaluate((id) => TTDiary.fromThread(TT.hub.threads().find((t) => t.id === id).log, 'xiaohe', { persona: 'calm', tz: -new Date().getTimezoneOffset() }), tid));
  const dl = await diaryOf(L, 'lin'), dxS = await diaryOf(X, 'xiaohe');
  must(dxS && dxS.persona === 'calm' && dl && dl.persona === 'lively', '单子结束后两边手机里各自存了一篇日记（diary/xiaohe 冷静高效、diary/lin 元气活泼）');
  const vx = D.verify(tplX, tplX.messages), vl = dl && D.verify(dl, dl.messages);
  must(tplX.persona === 'calm' && dl && dl.persona === 'lively' && vx.passed === 20 && vx.total === 20 && vl.passed === 20 && vl.total === 20, `两篇日记：小禾「${tplX.title}」冷静高效 ${vx.passed}/${vx.total}，林同学「${dl && dl.title}」元气活泼 ${vl && vl.passed}/${vl && vl.total}（node 里同一套 verify 复核）`);
  must(tplX.facts.fee === 3 && dl.facts.fee === 3 && tplX.facts.place === '东区公共取餐点' && dl.facts.place === tplX.facts.place && tplX.facts.time === dl.facts.time && tplX.facts.frozen === 18 && dl.facts.frozen === 18, `两篇事实一致：跑腿费 3 积分、${tplX.facts.place}、${tplX.facts.time}、冻结 18 积分`);
  must(P.check(D.textOf(tplX), 'calm').best === 'calm' && P.check(D.textOf(dl), 'lively').best === 'lively', '两篇全文口吻分别被判为冷静高效、元气活泼');
  const hx = await st.sceneBox(X.locator('.ps-head')), cl = await st.sceneBox(L.locator('.ps-dcard').first());
  await st.zoom({ x: hx.x - 12, y: Math.min(hx.y, cl.y) - 30, w: cl.x + cl.w - hx.x + 24, h: Math.max(hx.y + hx.h, cl.y + cl.h) - Math.min(hx.y, cl.y) + 60 }, { ms: 900 });
  const sd1 = st.say(N.d1);
  await st.ring(X.locator('.ps-head')); await sleep(3200);
  await st.ring(L.locator('.ps-dcard').first()); await sleep(2600);
  await sd1; await st.unring();

  // 日记详情：原料、SAIG 重写、20 项核对
  await st.chapter('5 · 完整演示 · 日记详情：逐条核对原始记录');
  const db = new DatabaseSync(DB, { readOnly: true });
  const dbRows = db.prepare('select id from messages where thread_id = ?').all(tid), dbN = dbRows.length, dbIds = new Set(dbRows.map((r) => r.id));
  db.close();
  must(dbN === th.log.length && tplX.messages.length > 0 && tplX.messages.every((m) => dbIds.has(m.id)), `日记的原料 = 服务端 SQLite 里这单的协商记录：小禾这篇用到的 ${tplX.messages.length} 条全部能按 id 在库里找到（库里共 ${dbN} 条，其他同学主人的私下确认不发给小禾）`);
  must(tplX.facts.rounds === 1 && tplX.facts.asked === 3 && tplX.facts.counterpart === '林同学', '小禾这篇：第 1 轮问了 3 位同学，林同学接单');
  const ck = (v, k) => (v.checks.find((c) => c.key === k) || {}).ok;
  must(['rounds_cover', 'declines', 'privacy', 'owners'].every((k) => ck(vx, k)) && /宿舍号/.test(D.textOf(tplX)), '日记写到：每一轮、未接的邀约、宿舍号被拒、主人的每次决定（verify 对应项通过）');
  await st.zoom(ZX, { ms: 800 });
  const sd2 = st.say(N.d2);
  const body = X.locator('.ps-body');
  await body.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(700); await st.ring(body);
  await sd2; await st.unring();
  if (aiResp.diary.length <= nD0) {
    const busyBar = X.locator('.ps-ai--diary');
    await busyBar.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await sleep(500); await st.ring(busyBar);
    await st.say(N.d2f);
  }
  await waitFor(() => aiResp.diary.length > nD0, 200000, 'SAIG 重写日记');
  const dr = aiResp.diary[nD0];
  await X.waitForFunction(() => !/正在用 SAIG/.test((document.querySelector('.ps-ai--diary') || {}).textContent || ''), null, { timeout: 15000 });
  await sleep(500);
  const bar = X.locator('.ps-ai--diary');
  await bar.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  const barTxt = (await bar.innerText()).replace(/\s+/g, ' ');
  const dxNow = await diaryOf(X, 'xiaohe');
  const aiDone = !!(dr.res && dr.res.ok) && /^saig/.test(dxNow.source || '');
  console.log(`  SAIG 日记：${aiDone ? '通过' : '未通过'}（attempts ${dr.res.attempts || '-'}）；来源条「${barTxt}」`);
  if (aiDone) {
    const v2 = D.verify(dxNow, dxNow.messages);
    must(dr.req.persona === 'calm' && dr.res.verify.passed === 20 && dr.res.verify.total === 20 && dr.res.style.ok && /已通过 20\/20 项核对/.test(barTxt) && /^saig/.test(dxNow.source || '') && v2.passed === 20 && v2.total === 20 && P.check(D.textOf(dxNow), 'calm').best === 'calm', `SAIG 按冷静高效重写：服务端 verify ${dr.res.verify.passed}/${dr.res.verify.total}、口吻通过；保存的版本在 node 里再复核 ${v2.passed}/${v2.total}`);
  } else must(/规则模板|模板/.test(barTxt), 'SAIG 这次没过核对，页面保留模板版本');
  const sd3 = st.say(aiDone ? N.d3 : N.d3x);
  await sleep(500); await st.ring(bar);
  await sd3; await st.unring();
  const sum = X.locator('.ps-verify summary');
  await sum.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await sleep(500);
  await st.click(sum, { pause: 100 });
  await sleep(500);
  const vTxt = (await sum.innerText()).replace(/\s+/g, ' ');
  const okItems = await X.locator('.ps-checks li.ok').count(), badItems = await X.locator('.ps-checks li.bad').count();
  const vFinal = D.verify(dxNow, dxNow.messages);
  must(/20\/20 项通过/.test(vTxt) && okItems === 20 && badItems === 0 && vFinal.passed === 20 && ck(vFinal, 'numbers'), `核对原始协商记录：页面 ${okItems} 项全绿，含「数字都能在记录里找到（不编造）」`);
  const sd4 = st.say(N.d4);
  await st.ring(sum); await sleep(1800); await st.unring();
  const numItem = X.locator('.ps-checks li', { hasText: '数字都能在记录里找到' }).first();
  await numItem.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await sleep(600); await st.ring(numItem);
  await sd4; await st.unring();

  // 评分点三：分享图
  await st.chapter('5 · 完整演示 · 一键生成分享图');
  st.score(...SCORE.share);
  const dlP = st.page.waitForEvent('download', { timeout: 30000 }).catch(() => null);
  await st.click(X.locator('.ps-sharebtn'), { pause: 150 });
  await X.waitForSelector('#layer .ps-share__img:not([hidden])', { timeout: 20000 });
  await sleep(400);
  const nat = await X.locator('#layer .ps-share__img').evaluate((i) => [i.naturalWidth, i.naturalHeight]);
  must(nat[0] === 1500 && nat[1] >= 2400, `分享图在本机 canvas 绘制：${nat[0]}×${nat[1]}（750 宽的逻辑尺寸 × 2 倍像素）`);
  const fr = await st.sceneBox(X.locator('#layer .ps-share__frame'));
  await st.zoom({ x: fr.x - 40, y: fr.y - 10, w: fr.w + 80, h: fr.h + 20 }, { ms: 800 });
  const ss1 = st.say(N.s1);
  await sleep(1000); await st.ring(X.locator('#layer .ps-share__img'));
  await ss1; await st.unring();
  const ss2 = st.say(N.s2);
  await st.zoom({ x: 20, y: 560, w: 400, h: 440 }, { ms: 600 });
  await st.click(X.locator('#layer .ps-share__save'), { pause: 150 });
  const dlf = await dlP;
  must(dlf && /^豚豚日记-\d{4}-\d{2}-\d{2}-小禾\.png$/.test(dlf.suggestedFilename()), `「保存图片」直接下载到本机：${dlf && dlf.suggestedFilename()}`);
  await ss2;
  await st.hideCursor();

  // 评分点四：说明文档
  await st.chapter('5 · 完整演示 · 说明文档');
  const docp = await st.scene('a', '/__video/docs.html');
  st.score(...SCORE.doc);
  await docp.waitForFunction(() => Array.from(document.images).every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15000 });
  must(true, '说明页的 3 张样例分享图由本机服务端从 docs/16-persona/日记样例 读出');
  const sk1 = st.say(N.k1);
  await sleep(1400); await st.ring(docp.locator('#doc-0')); await sleep(1600);
  await st.ring(docp.locator('#doc-1')); await sleep(1300);
  await st.ring(docp.locator('#doc-3')); await sleep(1300);
  await st.ring(docp.locator('.shots')); await sleep(4200);
  await st.ring(docp.locator('#doc-4'));
  await sk1; await st.unring();

  // ── 6 突出亮点 ──
  await st.chapter('6 · 突出亮点');
  await st.scene('a', '/__video/highlight.html');
  await st.say(N.h1);

  // ── 7 AI 使用与引用 ──
  await st.chapter('7 · AI 使用与引用');
  await st.scene('a', '/__video/ai.html');
  await st.sayAll([N.ai1, N.ai2]);
  await sleep(800);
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
  fs.writeFileSync(path.join(ROOT, 'docs', '16-persona', '视频讲稿.md'), `# 第 16 题演示视频讲稿\n\n> 由 \`node scripts/video/q16.mjs\` 录制时自动生成；配音：豆包语音合成大模型 3.0（${tts.voice}）。视频是真实服务端 + 真实 SAIG 模型 + 真实 Chrome 的录屏，讲到的数字和提交号都在录制时核对过（${checks.length} 项全部通过）。\n\n| 时间 | 讲解 |\n|---|---|\n` + res.cues.map((c) => `| ${ts(c.t)} | ${c.text} |`).join('\n') + '\n');
}
const marks = []; for (let s = 3; s < dur; s += 15) marks.push(s); marks.push(Math.max(1, dur - 3));
console.log('抽帧：', thumbs(WORK, OUT, path.join(WORK, 'thumbs'), marks).length, '张 →', path.join(WORK, 'thumbs'));
console.log(`完成：${OUT}（时长 ${dur.toFixed(0)} 秒，核对 ${checks.length} 项全部通过）`);
