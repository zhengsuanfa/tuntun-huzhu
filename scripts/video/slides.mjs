/*
 * 评委演示视频用的全屏幻灯片（1920×1080）。
 *   titleSlide(q)  题目开场：题号、标题、场景、要求、评分标准、红线
 *   dirSlide(opts) 项目目录：前端 / 共享核心 / 后端，文件与行数在调用时从磁盘实时读取
 *   endSlide(q)    评分点回顾：每个评分点怎么演示的、测试结果、说明文档
 * 每个函数返回完整 HTML 文档字符串；图片用应用自己的绝对路径 /assets/img/…（由录屏器或应用服务提供）。
 * 底部 120px 留给录屏器叠加的字幕条，这里不放重要内容。
 */
import fs from 'node:fs';
import path from 'node:path';

/* ---------------- 工具 ---------------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n).toLocaleString('en-US');
const delay = (i, step = 0.08, base = 0.05) => `--d:${Math.min(base + i * step, 0.6).toFixed(2)}s`;

const BASE_CSS = `
:root{
  --ink:#15172A; --ink-2:#3A3F52; --ink-3:#6B7183; --ink-4:#9AA1B3;
  --blue:#2F78FA; --blue-ink:#2B5FD9; --blue-soft:#E3EDFF;
  --green:#1F9D5B; --green-soft:#DDF5E7; --red:#E04A3F; --red-soft:#FDE7E5;
  --c-core:#7B6FE8; --c-core-soft:#ECEAFD;
  --c-server:#1F9D5B; --c-server-soft:#DDF5E7;
  --c-data:#C27A12; --c-data-soft:#FFF1D9;
  --orange:#EE6A12; --orange-soft:#FFEBDD; --orange-line:#F8B27E;
  --glass:rgba(255,255,255,.76); --glass-line:rgba(255,255,255,.95);
  --shadow:0 14px 36px rgba(70,110,190,.13), 0 2px 6px rgba(70,110,190,.07);
  --bg:linear-gradient(180deg,#DDE8FD 0%,#E3ECFE 38%,#EAF1FE 70%,#EEF3FE 100%);
  --font:"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei",system-ui,sans-serif;
  --mono:"SF Mono","JetBrains Mono",Menlo,Consolas,monospace;
}
*{box-sizing:border-box}
html,body{margin:0;width:1920px;height:1080px;overflow:hidden}
body{font-family:var(--font);color:var(--ink);background:var(--bg);-webkit-font-smoothing:antialiased;position:relative;font-size:22px;line-height:1.5}
body::before,body::after{content:"";position:absolute;border-radius:50%;pointer-events:none;filter:blur(10px)}
body::before{width:900px;height:900px;left:-260px;top:-380px;background:radial-gradient(closest-side,rgba(255,255,255,.75),rgba(255,255,255,0))}
body::after{width:1100px;height:1100px;right:-380px;top:120px;background:radial-gradient(closest-side,rgba(198,216,255,.55),rgba(198,216,255,0))}
.stage{position:absolute;left:0;top:0;width:1920px;height:960px;padding:44px 64px 24px;z-index:1}
.card{background:var(--glass);border:1px solid var(--glass-line);border-radius:20px;box-shadow:var(--shadow)}
code,.mono{font-family:var(--mono)}
.in{opacity:0;animation:rise .62s cubic-bezier(.22,1,.36,1) forwards;animation-delay:var(--d,0s)}
.pop{opacity:0;animation:pop .7s cubic-bezier(.34,1.56,.64,1) forwards;animation-delay:var(--d,0s)}
@keyframes rise{from{opacity:0;transform:translateY(26px)}to{opacity:1;transform:none}}
@keyframes pop{from{opacity:0;transform:scale(.82) translateY(14px)}to{opacity:1;transform:none}}
.mascot{object-fit:contain;-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 14%,#000 86%,transparent 100%),linear-gradient(180deg,transparent 0,#000 14%,#000 86%,transparent 100%);-webkit-mask-composite:source-in;mask-image:linear-gradient(90deg,transparent 0,#000 14%,#000 86%,transparent 100%),linear-gradient(180deg,transparent 0,#000 14%,#000 86%,transparent 100%);mask-composite:intersect}
.brand{display:flex;align-items:center;gap:14px;font-size:24px;font-weight:700;color:var(--ink-2)}
.brand img{width:46px;height:51px;object-fit:contain}
.brand span{font-weight:500;color:var(--ink-3);font-size:21px}
.chip{display:inline-flex;align-items:center;gap:8px;height:42px;padding:0 18px;border-radius:999px;font-size:21px;font-weight:700;white-space:nowrap;background:rgba(255,255,255,.8);border:1px solid var(--glass-line);box-shadow:0 4px 12px rgba(70,110,190,.08);color:var(--ink-2)}
`;

function doc(title, css, body) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>${BASE_CSS}${css}</style></head>
<body>${body}</body></html>`;
}

/* ---------------- 1. 题目开场 ---------------- */
export function titleSlide(q = {}) {
  const reqs = q.reqs || [];
  const criteria = q.criteria || [];
  const red = q.red || [];
  const maxPts = Math.max(1, ...criteria.map((c) => Number(c[1]) || 0));
  const total = criteria.reduce((s, c) => s + (Number(c[1]) || 0), 0);
  const product = q.product || '豚豚互助';

  const css = `
.wrap{height:892px;display:flex;flex-direction:column;justify-content:center}
.grid{display:grid;grid-template-columns:790px 1fr;gap:40px;align-items:start}
.left{display:flex;flex-direction:column;min-height:0}
.right{display:flex;flex-direction:column;gap:24px;min-height:0}
.qrow{display:flex;align-items:center;gap:14px;margin-top:44px}
.qno{display:inline-flex;align-items:center;height:56px;padding:0 26px;border-radius:16px;background:var(--blue);color:#fff;font-size:32px;font-weight:800;letter-spacing:1px;box-shadow:0 10px 22px rgba(47,120,250,.28)}
.lv{background:var(--c-core-soft);color:var(--c-core);border-color:#fff}
.sc{background:var(--green-soft);color:var(--green);border-color:#fff}
h1{margin:26px 0 0;font-size:66px;line-height:1.18;font-weight:800;letter-spacing:.5px}
.scene{position:relative;margin-top:34px;padding:28px 32px 30px;min-height:0}
.lbl{display:inline-flex;align-items:center;gap:10px;font-size:20px;font-weight:700;color:var(--blue-ink);letter-spacing:1px}
.lbl::before{content:"";width:10px;height:10px;border-radius:50%;background:currentColor}
.scene p{margin:12px 0 0;font-size:29px;line-height:1.62;color:var(--ink-2);padding-right:190px}
.scene img{position:absolute;right:16px;bottom:16px;width:206px;height:144px}
.reds{margin-top:30px;display:flex;flex-wrap:wrap;gap:14px}
.redb{display:inline-flex;align-items:center;gap:12px;height:50px;padding:0 20px 0 8px;border-radius:999px;background:#fff;border:1.5px solid #F6C2BD;color:#B4372E;font-size:22px;font-weight:700;box-shadow:0 4px 12px rgba(224,74,63,.10)}
.redb b{display:inline-flex;align-items:center;height:34px;padding:0 12px;border-radius:999px;background:var(--red);color:#fff;font-size:18px;letter-spacing:1px}
.box{padding:28px 34px 30px}
.box h2{display:flex;align-items:baseline;justify-content:space-between;margin:0 0 18px;font-size:31px;font-weight:800}
.box h2 small{font-size:20px;font-weight:600;color:var(--ink-3)}
ol{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:16px}
ol li{display:grid;grid-template-columns:44px 1fr;gap:16px;align-items:start;font-size:26px;line-height:1.5;color:var(--ink-2)}
ol li i{font-style:normal;display:inline-flex;align-items:center;justify-content:center;width:42px;height:42px;border-radius:12px;background:var(--blue-soft);color:var(--blue-ink);font-weight:800;font-size:22px;margin-top:-1px}
.crit{display:flex;flex-direction:column;gap:20px}
.cr{display:grid;grid-template-columns:1fr 250px 100px;gap:18px;align-items:center;font-size:26px;color:var(--ink)}
.cr .bar{height:14px;border-radius:7px;background:rgba(47,120,250,.10);overflow:hidden}
.cr .bar span{display:block;height:100%;border-radius:7px;background:linear-gradient(90deg,#6FA2FF,var(--blue));transform-origin:left center;transform:scaleX(0);animation:grow .8s cubic-bezier(.22,1,.36,1) forwards;animation-delay:var(--d,0s)}
.cr b{text-align:right;font-size:28px;font-weight:800;color:var(--blue-ink);font-variant-numeric:tabular-nums}
.cr b small{font-size:18px;font-weight:700;margin-left:2px}
@keyframes grow{to{transform:scaleX(1)}}
.hero-tt{position:absolute;right:70px;top:30px;width:150px;height:128px}
`;

  const body = `
<div class="stage"><div class="wrap">
  <div class="grid">
    <div class="left">
      <div class="brand in" style="${delay(0)}"><img src="/assets/img/tt-avatar.png" alt="">${esc(product)}<span>· 校园互助小程序 · 全部数据虚构</span></div>
      <div class="qrow in" style="${delay(1)}">
        <span class="qno">第 ${esc(q.no)} 题</span>
        ${q.level ? `<span class="chip lv">${esc(q.level)} 级</span>` : ''}
        ${q.score != null ? `<span class="chip sc">满分 ${esc(q.score)}</span>` : ''}
      </div>
      <h1 class="in" style="${delay(2)}">${esc(q.title)}</h1>
      ${q.bg ? `<div class="card scene in" style="${delay(3)}">
        <span class="lbl">题目场景</span>
        <p>${esc(q.bg)}</p>
        <img class="mascot" src="/assets/img/tt-wave.png" alt="">
      </div>` : ''}
      ${red.length ? `<div class="reds in" style="${delay(5)}">${red.map((r) => `<span class="redb"><b>红线</b>${esc(r)}</span>`).join('')}</div>` : ''}
    </div>
    <div class="right">
      <div class="card box in" style="${delay(3)}">
        <h2>题目要求<small>${reqs.length} 项</small></h2>
        <ol>${reqs.map((r, i) => `<li><i>${i + 1}</i><span>${esc(r)}</span></li>`).join('')}</ol>
      </div>
      <div class="card box in" style="${delay(4)}">
        <h2>评分标准<small>合计 ${esc(total)} 分</small></h2>
        <div class="crit">${criteria.map((c, i) => `
          <div class="cr"><span>${esc(c[0])}</span><div class="bar"><span style="width:${((Number(c[1]) || 0) / maxPts * 100).toFixed(1)}%;${delay(i, 0.07, 0.45)}"></span></div><b>${esc(c[1])}<small>分</small></b></div>`).join('')}
        </div>
      </div>
    </div>
  </div>
</div></div>`;
  return doc(`第 ${q.no} 题 · ${q.title || ''}`, css, body);
}

/* ---------------- 2. 项目目录（实时读取磁盘） ---------------- */
function statFile(root, rel) {
  try {
    const abs = path.join(root, rel);
    const st = fs.statSync(abs);
    if (!st.isFile()) return null;
    const buf = fs.readFileSync(abs);
    let lines = 0;
    for (let i = 0; i < buf.length; i++) if (buf[i] === 10) lines++;
    return { rel, lines, size: st.size };
  } catch { return null; }
}
function listDir(root, relDir, filter = () => true) {
  try {
    return fs.readdirSync(path.join(root, relDir), { withFileTypes: true })
      .filter((d) => d.isFile() && filter(d.name))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b));
  } catch { return []; }
}
function listSubdirs(root, relDir) {
  try {
    return fs.readdirSync(path.join(root, relDir), { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b));
  } catch { return []; }
}
function walk(root, relDir, filter = () => true) {
  const out = [];
  const go = (rd) => {
    let ents = [];
    try { ents = fs.readdirSync(path.join(root, rd), { withFileTypes: true }); } catch { return; }
    for (const d of ents) {
      if (d.name.startsWith('.') || d.name === 'node_modules') continue;
      const r = path.posix.join(rd, d.name);
      if (d.isDirectory()) go(r);
      else if (d.isFile() && filter(d.name)) out.push(r);
    }
  };
  go(relDir);
  return out.sort();
}
/* 按「固定顺序 + 目录里其余文件」生成一组行；不存在的文件直接跳过 */
function group(root, dir, preferred, descs = {}, filter = (n) => n.endsWith('.js')) {
  const names = listDir(root, dir, filter);
  const order = [...preferred.filter((n) => names.includes(n)), ...names.filter((n) => !preferred.includes(n))];
  return order.map((n) => {
    const rel = dir ? `${dir}/${n}` : n;
    const s = statFile(root, rel);
    return s ? { ...s, name: n, desc: descs[n] || '' } : null;
  }).filter(Boolean);
}

const FRONT_PAGES = { 'index.html': '手机小程序', 'demo.html': '三机同屏演示台', 'guide.html': '演示导航', 'architecture.html': '技术架构', 'admin.html': '管理后台' };
const UI_DESC = { 'shell.js': '路由与弹层', 'client.js': '实时连接 SSE', 'main.js': '启动与菜单', 'motion.js': '动效', 'icons.js': '图标' };
const PAGE_DESC = { 'a2a.js': '#11 A2A 互助单', 'privacy.js': '#12 隐私守卫', 'escrow.js': '#13 担保结算', 'credit.js': '#14 信用分', 'matchlab.js': '#15 匹配实验室', 'persona.js': '#16 性格与日记', 'account.js': '登录与账号' };
const CORE_DESC = { 'a2a.js': 'A2A 引擎与协议', 'parse.js': '一句话→任务卡校验', 'world.js': '虚构校园 24 位同学', 'privacy.js': '#12 隐私守卫', 'escrow.js': '#13 担保结算', 'credit.js': '#14 信用分', 'matching.js': '#15 匹配', 'persona.js': '#16 性格', 'diary.js': '#16 日记', 'store.js': '本地/服务端存储' };
const SERVER_DESC = { 'index.js': '启动', 'app.js': '路由与鉴权', 'auth.js': '账号', 'http-util.js': 'HTTP 工具', 'admin.js': '管理后台接口', 'escrow.js': '#13 担保台' };
const FEAT_DESC = { 'index.js': '功能注册表', 'a2a.js': '#11 A2A', 'privacy.js': '#12 隐私', 'escrow.js': '#13 担保', 'credit.js': '#14 互评信用', 'match.js': '#15 匹配理由', 'persona.js': '#16 性格日记' };
const SAIG_DESC = { 'client.js': 'SAIG 客户端', 'config.js': '模型配置', 'errors.js': '错误分类', 'limiter.js': '并发限流' };

export function dirSlide(opts = {}) {
  const root = opts.root || process.cwd();
  const qLabel = opts.qLabel || '';
  const hl = new Set((opts.highlight || []).map((p) => String(p).replace(/^\.?\//, '')));

  const row = (f, i = 0) => {
    const on = hl.has(f.rel) || (f.prefix ? [...hl].some((p) => p.startsWith(f.prefix)) : false);
    const lines = f.isDb
      ? `<em>${(f.size / 1048576).toFixed(1)}<small>MB</small></em>`
      : `<em>${fmt(f.lines)}<small>行</small></em>`;
    return `<div class="r${on ? ' on' : ''}"><code>${esc(f.name)}</code><span class="d">${esc(f.desc)}</span>${on && qLabel ? `<span class="tag">${esc(qLabel)}</span>` : ''}${lines}</div>`;
  };
  const grp = (label, files, extra = '') => files.length ? `<div class="g"><div class="gl"><code>${esc(label)}</code>${extra}</div>${files.map(row).join('')}</div>` : '';
  const sumLines = (arr) => arr.reduce((s, f) => s + (f.isDb ? 0 : f.lines), 0);

  /* 前端 */
  const fPages = group(root, '', Object.keys(FRONT_PAGES), FRONT_PAGES, (n) => n in FRONT_PAGES);
  const fUi = group(root, 'src/ui', Object.keys(UI_DESC), UI_DESC);
  const fUiPages = group(root, 'src/ui/pages', Object.keys(PAGE_DESC), PAGE_DESC);
  const fAdmin = group(root, 'src/admin', ['admin.js'], { 'admin.js': '管理后台前端' });
  const cssFiles = walk(root, 'src/styles', (n) => n.endsWith('.css')).map((r) => statFile(root, r)).filter(Boolean);
  const cssRow = cssFiles.length ? [{ rel: 'src/styles', prefix: 'src/styles/', name: `${cssFiles.length} 个 CSS`, desc: '设计令牌 · 页面样式', lines: sumLines(cssFiles), size: 0 }] : [];
  const frontAll = [...fPages, ...fUi, ...fUiPages, ...fAdmin, ...cssFiles];

  /* 共享核心 */
  const core = group(root, 'src/core', Object.keys(CORE_DESC), CORE_DESC);

  /* 后端 */
  const sTop = group(root, 'server', Object.keys(SERVER_DESC), SERVER_DESC);
  const sBus = group(root, 'server/a2a', ['bus.js'], { 'bus.js': '消息总线 + SSE' });
  const sAi = group(root, 'server/ai', ['routes.js', 'kit.js'], { 'routes.js': '模型接口', 'kit.js': 'AI 共用工具' });
  const sFeat = group(root, 'server/ai/features', Object.keys(FEAT_DESC), FEAT_DESC);
  const sDb = group(root, 'server/db', ['index.js', 'hubstore.js'], { 'index.js': 'SQLite 与迁移', 'hubstore.js': 'A2A 持久化' });
  const sSaig = group(root, 'server/saig', Object.keys(SAIG_DESC), SAIG_DESC);
  let dbFile = null;
  try { const st = fs.statSync(path.join(root, 'data/tuntun.db')); dbFile = { rel: 'data/tuntun.db', name: 'tuntun.db', desc: 'SQLite', size: st.size, isDb: true }; } catch { /* 首次运行前不存在 */ }
  const backAll = [...sTop, ...sBus, ...sAi, ...sFeat, ...sDb, ...sSaig];

  /* 测试 / 脚本 / 文档 */
  const tests = listDir(root, 'tests', (n) => /\.test\.(m?js)$/.test(n)).map((n) => statFile(root, `tests/${n}`)).filter(Boolean);
  const scripts = listDir(root, 'scripts', () => true);
  const scriptDirs = listSubdirs(root, 'scripts');
  const keyScripts = ['start.sh', 'e2e.mjs', 'selftest.mjs', 'saig-smoke.js', 'mock-llm.mjs'].filter((n) => scripts.includes(n));
  const docDirs = listSubdirs(root, 'docs').map((d) => ({ d, n: walk(root, `docs/${d}`).length }));

  /* 本题相关文件里落在 tests/ scripts/ docs/ 的，在杂项卡对应位置标橙色小标签 */
  const hlIn = (dir) => [...hl].filter((p) => p.startsWith(dir + '/') && statFile(root, p)).map((p) => p.slice(dir.length + 1));
  const hlTests = hlIn('tests');
  const hlScripts = hlIn('scripts');
  const hlDocs = hlIn('docs');
  const hlChip = (t) => `<span class="hc">${esc(t)}</span>`;
  /* 其余不在各列里的：补成高亮行，保证高亮不丢 */
  const listed = new Set([...fPages, ...fUi, ...fUiPages, ...fAdmin, ...core, ...backAll, ...(dbFile ? [dbFile] : [])].map((f) => f.rel));
  const extraHl = [...hl].filter((p) => !listed.has(p) && !/^(tests|scripts|docs|src\/styles)\//.test(p))
    .map((p) => statFile(root, p)).filter(Boolean)
    .map((f) => ({ ...f, name: f.rel, desc: '' }));

  const cnt = (files) => `${files.length} 个文件 · ${fmt(sumLines(files))} 行`;
  const colHead = (cls, title, sub, chip) => `<div class="ch ${cls}"><div class="t"><b>${title}</b>${chip ? `<small>${chip}</small>` : ''}</div>${sub ? `<span>${sub}</span>` : ''}</div>`;

  const css = `
.stage{padding:40px 64px 20px}
.top{display:flex;align-items:flex-start;justify-content:space-between;gap:30px;height:128px}
h1{margin:0;font-size:52px;line-height:1.2;font-weight:800;letter-spacing:.5px}
.sub{display:flex;gap:12px;margin-top:14px;flex-wrap:nowrap}
.sub .chip{height:40px;font-size:19px;font-weight:600}
.sub .chip code{font-size:18px;color:var(--blue-ink);font-weight:700}
.sub .chip.live{color:var(--green);background:var(--green-soft);border-color:#fff}
.note{display:flex;align-items:center;gap:16px;max-width:560px;padding:12px 20px 12px 14px}
.note img{width:96px;height:66px;flex:none}
.note p{margin:0;font-size:20px;line-height:1.45;color:var(--ink-2)}
.note p .tag{margin:0 6px 0 0;vertical-align:2px}
.cols{display:grid;grid-template-columns:528px 446px 1fr;gap:20px;height:772px;margin-top:20px}
.col{display:flex;flex-direction:column;gap:16px;min-height:0;min-width:0}
.panel{padding:16px 18px 14px;min-height:0;overflow:hidden}
.ch{display:flex;flex-direction:column;gap:2px;padding:0 4px 9px;margin-bottom:4px;border-bottom:2px solid var(--blue-soft)}
.ch .t{display:flex;align-items:center;justify-content:space-between;gap:10px}
.ch b{font-size:27px;line-height:1.3;font-weight:800;display:flex;align-items:center;gap:10px;white-space:nowrap}
.ch b code{font-size:24px}
.ch span code{font-size:16px;font-weight:700;color:var(--ink-2)}
.ch b::before{content:"";width:12px;height:12px;border-radius:4px;background:var(--cc)}
.ch span{font-size:17px;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ch small{font-size:16px;font-weight:700;color:var(--cc);white-space:nowrap;background:var(--cs);padding:3px 10px;border-radius:999px}
.ch.fe{--cc:var(--blue);--cs:var(--blue-soft);border-color:var(--blue-soft)}
.ch.co{--cc:var(--c-core);--cs:var(--c-core-soft);border-color:var(--c-core-soft)}
.ch.be{--cc:var(--c-server);--cs:var(--c-server-soft);border-color:var(--c-server-soft)}
.ch.ms{--cc:var(--c-data);--cs:var(--c-data-soft);border-color:var(--c-data-soft)}
.g{margin-top:4px}
.gl{display:flex;align-items:center;justify-content:space-between;font-size:16px;color:var(--ink-3);padding:2px 6px 1px;font-weight:600}
.gl code{font-size:16px;color:var(--ink-3);font-weight:700}
.r{display:grid;grid-template-columns:auto 1fr auto auto;align-items:center;gap:9px;height:28px;padding:0 8px;border-radius:8px;font-size:20px;line-height:1}
.r code{font-size:18.5px;font-weight:600;color:var(--ink);white-space:nowrap}
.r .d{font-size:18px;line-height:28px;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.r em{font-style:normal;font-variant-numeric:tabular-nums;font-size:18px;font-weight:600;color:var(--ink-2);text-align:right;min-width:60px;white-space:nowrap}
.r em small{font-size:13px;color:var(--ink-4);margin-left:2px;font-weight:500}
.r.on{background:var(--orange-soft);box-shadow:inset 0 0 0 1.5px var(--orange-line)}
.r.on code{color:#B4480A}
.r.on .d{color:#9A5A2C}
.tag{display:inline-flex;align-items:center;height:24px;padding:0 8px;border-radius:999px;background:var(--orange);color:#fff;font-size:14.5px;font-weight:800;white-space:nowrap;box-shadow:0 3px 8px rgba(238,106,18,.28)}
.be2{display:grid;grid-template-columns:1.1fr 1fr;gap:4px 16px}
.misc .item{display:grid;grid-template-columns:92px 1fr;gap:10px;align-items:start;padding:8px 4px;border-top:1px dashed rgba(160,176,206,.45);font-size:18px;color:var(--ink-2);line-height:1.45}
.misc .item:first-of-type{border-top:0}
.misc .item > code{font-size:17px;font-weight:700;color:var(--ink);padding-top:1px}
.misc .item b{color:var(--c-data);font-variant-numeric:tabular-nums}
.misc .ks{font-size:15px;color:var(--ink-3);font-weight:600}
.dchips{display:flex;flex-wrap:wrap;gap:6px}
.dchips span{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:8px;background:var(--c-data-soft);color:#8A560C;font-family:var(--mono);font-size:15px;font-weight:700}
.dchips span small{font-family:var(--font);font-weight:600;color:var(--ink-3);font-size:13px}
.dchips span.on{background:var(--orange);color:#fff;box-shadow:0 3px 8px rgba(238,106,18,.28)}
.hc{display:inline-flex;align-items:center;height:26px;margin:4px 6px 0 0;padding:0 10px;border-radius:8px;background:var(--orange);color:#fff;font-family:var(--mono);font-size:14.5px;font-weight:700;box-shadow:0 3px 8px rgba(238,106,18,.28)}
.flow{padding:14px 18px 14px;display:flex;flex-direction:column}
.flow .ch{margin-bottom:0}
.steps{display:flex;align-items:center;justify-content:space-between;gap:4px;margin:12px 0 10px;font-size:16.5px}
.steps span{display:inline-flex;flex-direction:column;align-items:center;padding:6px 8px;border-radius:10px;background:#fff;border:1.5px solid rgba(160,176,206,.4);line-height:1.3;color:var(--ink);font-weight:700;white-space:nowrap}
.steps span code{font-size:13px;color:var(--ink-3);font-weight:600}
.modes{margin-top:auto;display:grid;grid-template-columns:1fr 1fr;gap:10px}
.modes div{padding:6px 12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border-radius:10px;background:rgba(255,255,255,.7);font-size:16.5px;line-height:1.45;color:var(--ink-2)}
.modes b{display:block;font-size:17px;color:var(--ink)}
.steps i{font-style:normal;color:var(--ink-4);font-weight:800}
.steps .c-fe{border-color:#BFD5FF}.steps .c-be{border-color:#BBE6CC}.steps .c-co{border-color:#D6D1FA}.steps .c-da{border-color:#F3D7A6}
`;

  const front = `
  <div class="col">
    <div class="card panel in" style="${delay(1)};flex:1">
      ${colHead('fe', '前端', '浏览器 · 原生 JS，无框架无构建', cnt(frontAll))}
      ${grp('根目录页面', fPages)}
      ${grp('src/ui/', fUi)}
      ${grp('src/ui/pages/', fUiPages, '<span>每题一个页面</span>')}
      ${grp('src/admin/ · src/styles/', [...fAdmin, ...cssRow])}
    </div>
  </div>`;

  const misc = `
    <div class="card panel misc in" style="${delay(3)};flex:1">
      ${colHead('ms', '测试 · 脚本 · 文档', '', '')}
      <div class="item"><code>tests/</code><span><b>${tests.length}</b> 个测试文件 · <b>${fmt(sumLines(tests))}</b> 行${hlTests.length ? `<br>${hlTests.map(hlChip).join('')}` : ''}</span></div>
      <div class="item"><code>scripts/</code><span><b>${scripts.length}</b> 个脚本${scriptDirs.length ? ` · <b>${scriptDirs.length}</b> 个子目录` : ''}<br>${hlScripts.length ? hlScripts.map(hlChip).join('') : keyScripts.length ? `<code class="ks">${keyScripts.slice(0, 3).map(esc).join(' · ')}</code>` : ''}</span></div>
      ${docDirs.length ? `<div class="item"><code>docs/</code><div class="dchips">${docDirs.map((x) => {
        const mine = hlDocs.filter((p) => p.startsWith(x.d + '/'));
        return mine.length ? mine.map((p) => `<span class="on">${esc(p)}</span>`).join('') : `<span>${esc(x.d)}<small>${x.n}</small></span>`;
      }).join('')}</div></div>` : ''}
      ${extraHl.length ? `<div class="g">${extraHl.map(row).join('')}</div>` : ''}
    </div>`;

  const coreCol = `
  <div class="col">
    <div class="card panel in" style="${delay(2)}">
      ${colHead('co', '共享业务核心', '<code>src/core/</code> · 浏览器和服务端加载同一份', cnt(core))}
      <div class="g">${core.map(row).join('')}</div>
    </div>
    ${misc}
  </div>`;

  const back = `
  <div class="col">
    <div class="card panel in" style="${delay(3)};flex:none">
      ${colHead('be', '后端 <code>server/</code>', 'Node 22 · 零依赖 · 内置 node:sqlite', cnt(backAll))}
      <div class="be2">
        <div>
          ${grp('server/', sTop)}
          ${grp('server/a2a/', sBus)}
          ${grp('server/db/', sDb)}
          ${dbFile ? grp('data/', [dbFile], '<span>运行时生成</span>') : ''}
        </div>
        <div>
          ${grp('server/ai/', sAi)}
          ${grp('server/ai/features/', sFeat)}
          ${grp('server/saig/', sSaig)}
        </div>
      </div>
    </div>
    <div class="card flow in" style="${delay(4)};flex:1">
      ${colHead('be', '一次请求怎么走', '', '')}
      <div class="steps">
        <span class="c-fe">手机页面<code>src/ui/pages</code></span><i>→</i>
        <span class="c-fe">HTTP / SSE<code>client.js</code></span><i>→</i>
        <span class="c-be">路由鉴权<code>app.js</code></span><i>→</i>
        <span class="c-be">消息总线<code>a2a/bus.js</code></span><i>→</i>
        <span class="c-co">业务核心<code>src/core</code></span><i>→</i>
        <span class="c-da">SQLite<code>data/tuntun.db</code></span>
      </div>
      <div class="modes">
        <div><b>单机模式 · 任意静态服务器</b>页面直接调用 src/core，数据存浏览器本地</div>
        <div><b>服务模式 · npm start</b>同一份 src/core 跑在 Node，SSE 实时推送</div>
      </div>
    </div>
  </div>`;

  const note = opts.note || (qLabel ? '橙色高亮 = 本题相关文件' : '');
  const body = `
<div class="stage">
  <div class="top">
    <div class="in" style="${delay(0)}">
      <h1>项目目录：前端、后端、共享核心</h1>
      <div class="sub">
        <span class="chip">运行：<code>npm start</code> → <code>http://127.0.0.1:8616/</code></span>
        <span class="chip"><code>github.com/zhengsuanfa/tuntun-huzhu</code></span>
        <span class="chip live">行数为磁盘实时统计</span>
      </div>
    </div>
    ${note ? `<div class="card note pop" style="${delay(2)}"><img class="mascot" src="/assets/img/tt-hello.png" alt=""><p>${qLabel ? `<span class="tag">${esc(qLabel)}</span>` : ''}${esc(note)}</p></div>` : ''}
  </div>
  <div class="cols">${front}${coreCol}${back}</div>
</div>`;
  return doc('项目目录 · 豚豚互助', css, body);
}

/* ---------------- 3. 评分点回顾 ---------------- */
export function endSlide(q = {}) {
  const criteria = q.criteria || [];
  const tests = q.tests || [];
  const docs = q.docs || [];
  const total = criteria.reduce((s, c) => s + (Number(c[1]) || 0), 0);

  const css = `
.head{display:flex;align-items:center;gap:26px;height:120px}
.head .av{width:168px;height:128px;flex:none;border-radius:28px;background:#fff;box-shadow:var(--shadow);display:grid;place-items:center}
.head .av img{width:150px;height:117px}
.head h1{margin:0;font-size:62px;line-height:1.15;font-weight:800;letter-spacing:.5px}
.head p{margin:6px 0 0;font-size:26px;color:var(--ink-2);font-weight:600}
.head .tot{margin-left:auto;display:flex;flex-direction:column;align-items:flex-end}
.head .tot b{font-size:58px;line-height:1;font-weight:800;color:var(--blue-ink);font-variant-numeric:tabular-nums}
.head .tot span{font-size:20px;color:var(--ink-3);font-weight:600;margin-top:6px}
.crit{margin-top:22px;padding:6px 30px}
.cr{display:grid;grid-template-columns:104px 500px 1fr;gap:26px;align-items:center;padding:13px 0;border-top:1px solid rgba(160,176,206,.35)}
.cr:first-child{border-top:0}
.pts{display:flex;align-items:baseline;justify-content:center;height:64px;padding-top:9px;border-radius:16px;background:var(--blue-soft);color:var(--blue-ink);font-size:34px;font-weight:800;font-variant-numeric:tabular-nums}
.pts small{font-size:18px;margin-left:2px}
.cr h3{margin:0;font-size:26px;line-height:1.4;font-weight:800}
.cr p{margin:0;font-size:22px;line-height:1.5;color:var(--ink-2);display:flex;gap:12px;align-items:flex-start}
.cr p::before{content:"✓";flex:none;display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;margin-top:2px;border-radius:50%;background:var(--green-soft);color:var(--green);font-weight:900;font-size:18px}
.bottom{display:grid;grid-template-columns:1fr 1fr;gap:22px;margin-top:20px}
.box{padding:18px 26px 20px}
.box h2{margin:0 0 12px;font-size:24px;font-weight:800;display:flex;align-items:center;gap:10px}
.box h2::before{content:"";width:12px;height:12px;border-radius:4px;background:var(--cc,var(--green))}
.chips{display:flex;flex-wrap:wrap;gap:10px}
.tchip{display:inline-flex;align-items:center;gap:12px;height:46px;padding:0 8px 0 18px;border-radius:999px;background:#fff;border:1px solid rgba(160,176,206,.4);font-size:21px;font-weight:600;color:var(--ink-2)}
.tchip b{display:inline-flex;align-items:center;height:32px;padding:0 14px;border-radius:999px;background:var(--green-soft);color:var(--green);font-size:20px;font-weight:800}
.docs{display:flex;flex-wrap:wrap;gap:10px}
.docs code{display:inline-flex;align-items:center;height:42px;font-size:19px;font-weight:600;color:#7A4A08;padding:0 14px;border-radius:10px;background:var(--c-data-soft);white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
`;

  const body = `
<div class="stage">
  <div class="head in" style="${delay(0)}">
    <div class="av"><img class="mascot" src="/assets/img/tt-cheer.png" alt=""></div>
    <div>
      <h1>第 ${esc(q.no)} 题 · 评分点回顾</h1>
      ${q.title ? `<p>${esc(q.title)}</p>` : ''}
    </div>
    ${criteria.length ? `<div class="tot"><b>${esc(total)}</b><span>${criteria.length} 个评分点 · 合计分值</span></div>` : ''}
  </div>
  <div class="card crit in" style="${delay(1)}">
    ${criteria.map((c, i) => `
    <div class="cr in" style="${delay(i, 0.07, 0.2)}">
      <div class="pts">${esc(c[1])}<small>分</small></div>
      <h3>${esc(c[0])}</h3>
      <p>${esc(c[2] || '')}</p>
    </div>`).join('')}
  </div>
  <div class="bottom">
    <div class="card box in" style="${delay(6)}">
      <h2>自动化验证</h2>
      <div class="chips">${tests.map((t) => `<span class="tchip">${esc(t[0])}<b>${esc(t[1])}</b></span>`).join('')}</div>
    </div>
    <div class="card box in" style="--cc:var(--c-data);${delay(7)}">
      <h2>说明文档</h2>
      <div class="docs">${docs.map((d) => `<code>${esc(d)}</code>`).join('')}</div>
    </div>
  </div>
</div>`;
  return doc(`第 ${q.no} 题 · 评分点回顾`, css, body);
}
