/*
 * 评委演示视频用的全屏页面（1920×1080，底部 120px 留给录屏器叠加的字幕条，内容都在 y=960 以上）。
 *   folderPage({ root, dbPath })                       本地项目目录：真实目录树（前端 / 后端 / 共享核心 / 数据库 / 启动文件分色）+ SQLite 表结构 + 启动文件
 *   codePage({ root, title, chain, panes, note })      前后端代码：请求链路条 + 两块真实源码（真实行号、语法高亮、重点行）
 *   gitPage({ root, repoUrl })                         Git 与 GitHub：真实 git 命令输出 + 公开仓库卡片
 *   listSlide({ kicker, title, items, foot, mascot })  通用条目页（突出亮点、AI 使用与引用）
 *   gitInfo(root)                                      本地 git 信息（HEAD、分支、origin/main、最近提交）
 * 每个页面函数返回完整 HTML 文档字符串；所有数字、文件、表结构、提交都在调用时从磁盘 / git 读取，不写死。
 * 图片和样式用应用自己的绝对路径 /assets/img/…（录屏器把页面挂在应用同源的 /__video/<name>.html）。
 * 页面里的交互：folderPage → window.focusGroup(g)；codePage → window.step(i)。镜头可按 id 推近（见各函数注释）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/* ---------------- 工具 ---------------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n).toLocaleString('en-US');
const delay = (i, step = 0.06, base = 0.05) => `--d:${Math.min(base + i * step, 0.55).toFixed(2)}s`;
const json = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
const safeImg = (name, dflt) => (/^tt-[a-z0-9-]+$/.test(String(name || '')) ? name : dflt);
const humanSize = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);

const BASE_CSS = `
:root{
  --ink:#15172A; --ink-2:#3A3F52; --ink-3:#6B7183; --ink-4:#9AA1B3;
  --blue:#2F78FA; --blue-ink:#2B5FD9; --blue-soft:#E3EDFF;
  --green:#1F9D5B; --green-soft:#DDF5E7; --red:#E04A3F; --red-soft:#FDE7E5;
  --c-core:#7B6FE8; --c-core-soft:#ECEAFD;
  --c-server:#1F9D5B; --c-server-soft:#DDF5E7;
  --c-data:#C27A12; --c-data-soft:#FFF1D9;
  --c-start:#0E8F9B; --c-start-soft:#DAF3F5;
  --orange:#EE6A12; --orange-soft:#FFEBDD; --orange-line:#F8B27E;
  --glass:rgba(255,255,255,.76); --glass-line:rgba(255,255,255,.95);
  --shadow:0 14px 36px rgba(70,110,190,.13), 0 2px 6px rgba(70,110,190,.07);
  --bg:linear-gradient(180deg,#DDE8FD 0%,#E3ECFE 38%,#EAF1FE 70%,#EEF3FE 100%);
  --font:"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei",system-ui,sans-serif;
  --mono:"SF Mono","JetBrains Mono",Menlo,Consolas,"PingFang SC",monospace;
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
/* 入场动画只填充「开始前」，结束后回到元素自身样式，方便之后用 class 调暗 / 高亮 */
.in{animation:rise .62s cubic-bezier(.22,1,.36,1) backwards;animation-delay:var(--d,0s)}
.pop{animation:pop .62s cubic-bezier(.34,1.56,.64,1) backwards;animation-delay:var(--d,0s)}
@keyframes rise{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}
@keyframes pop{from{opacity:0;transform:scale(.84) translateY(12px)}to{opacity:1;transform:none}}
.mascot{object-fit:contain;-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 14%,#000 86%,transparent 100%),linear-gradient(180deg,transparent 0,#000 14%,#000 86%,transparent 100%);-webkit-mask-composite:source-in;mask-image:linear-gradient(90deg,transparent 0,#000 14%,#000 86%,transparent 100%),linear-gradient(180deg,transparent 0,#000 14%,#000 86%,transparent 100%);mask-composite:intersect}
.chip{display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 16px;border-radius:999px;font-size:19px;font-weight:600;white-space:nowrap;background:rgba(255,255,255,.8);border:1px solid var(--glass-line);box-shadow:0 4px 12px rgba(70,110,190,.08);color:var(--ink-2)}
.chip code{font-size:17px;color:var(--blue-ink);font-weight:700}
.chip.live{color:var(--green);background:var(--green-soft);border-color:#fff}
.kick{display:inline-flex;align-items:center;height:36px;padding:0 16px;border-radius:12px;background:var(--blue);color:#fff;font-size:19px;font-weight:800;letter-spacing:1px;box-shadow:0 8px 18px rgba(47,120,250,.25);white-space:nowrap}
`;

function doc(title, css, body, script = '') {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>${BASE_CSS}${css}</style></head>
<body>${body}${script ? `<script>${script}</script>` : ''}</body></html>`;
}

/* 分组：前端 fe / 后端 be / 共享核心 core / 数据库 db / 启动文件 start（一个路径可以属于多个组，空格分隔） */
const GROUPS = {
  fe: { name: '前端', en: 'frontend', c: '#2F78FA', ink: '#2056C8', soft: '#E3EDFF', tint: 'rgba(47,120,250,.07)', line: 'rgba(47,120,250,.30)' },
  be: { name: '后端', en: 'backend', c: '#1F9D5B', ink: '#167A46', soft: '#DDF5E7', tint: 'rgba(31,157,91,.07)', line: 'rgba(31,157,91,.32)' },
  core: { name: '共享核心', en: 'shared core', c: '#7B6FE8', ink: '#5B4FD0', soft: '#ECEAFD', tint: 'rgba(123,111,232,.08)', line: 'rgba(123,111,232,.34)' },
  db: { name: '数据库', en: 'database', c: '#C27A12', ink: '#9A5E08', soft: '#FFF1D9', tint: 'rgba(194,122,18,.08)', line: 'rgba(194,122,18,.36)' },
  start: { name: '启动文件', en: 'entry', c: '#0E8F9B', ink: '#0A6F78', soft: '#DAF3F5', tint: 'rgba(14,143,155,.08)', line: 'rgba(14,143,155,.36)' }
};
function groupOf(p) {
  if (p === 'package.json' || p === 'scripts/start.sh') return 'start';
  if (p === 'server/index.js') return 'be start';
  if (/^[^/]+\.html$/.test(p)) return 'fe';
  if (/^src\/(ui|admin|styles)(\/|$)/.test(p) || /^assets(\/|$)/.test(p)) return 'fe';
  if (/^src\/core(\/|$)/.test(p)) return 'core';
  if (/^server\/db(\/|$)/.test(p)) return 'be db';
  if (/^server(\/|$)/.test(p)) return 'be';
  if (/^data(\/|$)/.test(p)) return 'db';
  return '';
}
const mainGroup = (g) => { const t = String(g || '').split(' ').filter(Boolean); return t[t.length - 1] || ''; };
/* 每个组的高亮样式（focusGroup 用），按组生成 */
const groupCss = () => Object.entries(GROUPS).map(([k, g]) => `
[data-tint="${k}"]{--gc:${g.c};--gi:${g.ink};--gs:${g.soft};--gt:${g.tint};--gl:${g.line}}
body[data-focus="${k}"] .row.hit{background:${g.soft}}
body[data-focus="${k}"] .row.dir.hit{box-shadow:inset 3px 0 0 ${g.c}}
body[data-focus="${k}"] .row.hit .nm{color:${g.ink}}
body[data-focus="${k}"] .blk.hit{background:${g.tint.replace(/[\d.]+\)$/, '.13)')};box-shadow:inset 0 0 0 2px ${g.c},0 6px 18px ${g.tint.replace(/[\d.]+\)$/, '.18)')}}`).join('');

/* ---------------- 磁盘读取 ---------------- */
const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.css', '.html', '.json', '.md', '.sh', '.swift', '.py', '.txt', '.yml', '.yaml', '.svg', '']);
function countLines(abs) {
  try {
    const buf = fs.readFileSync(abs);
    let n = 0;
    for (let i = 0; i < buf.length; i++) if (buf[i] === 10) n++;
    return n;
  } catch { return 0; }
}
function isFile(abs) { try { return fs.statSync(abs).isFile(); } catch { return false; } }
/* 目录树里不出现：.git、node_modules、临时目录、密钥文件 .env 及其他点文件（只保留 .env.example、.gitignore）、数据库备份 */
function okPath(p) {
  const segs = p.split('/');
  if (['.git', 'node_modules', 'tmp', 'evidence'].includes(segs[0])) return false;
  if (p.startsWith('data/backups/')) return false;
  if (segs.some((s) => s.startsWith('.')) && p !== '.env.example' && p !== '.gitignore') return false;
  return true;
}
/* 仓库里的文件 = git 跟踪的 + 未跟踪但没被 .gitignore 忽略的；不是 git 仓库时退回到遍历磁盘 */
function repoFiles(root) {
  let list = null;
  try {
    const out = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20, timeout: 15000 });
    list = [...new Set(out.split('\0').filter(Boolean))];
  } catch { /* 不是 git 仓库 */ }
  if (!list) {
    list = [];
    const go = (rel) => {
      let ents = [];
      try { ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
      for (const d of ents) {
        const r = rel ? `${rel}/${d.name}` : d.name;
        if (!okPath(r) || r === 'data' || r === 'docs/dev') continue;
        if (d.isDirectory()) go(r);
        else if (d.isFile()) list.push(r);
      }
    };
    go('');
  }
  return list.filter((p) => okPath(p) && isFile(path.join(root, p)));
}
function gitIgnored(root, rel) {
  try { execFileSync('git', ['check-ignore', '-q', rel], { cwd: root, stdio: 'ignore', timeout: 5000 }); return true; } catch { return false; }
}

/* ---------------- 1. 本地项目目录 ---------------- */
const OPEN_DIRS = new Set(['src', 'src/ui', 'src/ui/pages', 'src/core', 'src/admin', 'server', 'server/a2a', 'server/ai', 'server/ai/features', 'server/db', 'server/saig', 'data']);
const PEEK = { scripts: ['start.sh'] }; // 收起的目录里仍然露出来的文件
const ROOT_FILE_ORDER = ['index.html', 'demo.html', 'guide.html', 'admin.html', 'architecture.html', 'package.json', 'package-lock.json', 'README.md', 'Dockerfile', '.env.example', '.gitignore'];
const CH = 9.65; // 16px 等宽字的大致字宽，用来估算文件格子宽度

function fileIcon(name) {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') return ['js', 'JS'];
  if (ext === '.html') return ['html', '&lt;&gt;'];
  if (ext === '.css') return ['css', '#'];
  if (ext === '.json') return ['json', '{}'];
  if (ext === '.md') return ['md', 'MD'];
  if (ext === '.sh') return ['sh', '$_'];
  if (ext === '.db') return ['db', 'DB'];
  if (/\.(png|jpe?g|webp|gif|svg)$/.test(ext)) return ['img', 'IMG'];
  if (name === 'Dockerfile') return ['dk', 'DK'];
  return ['etc', '··'];
}
const FOLDER_SVG = '<svg class="fd" viewBox="0 0 20 16" aria-hidden="true"><path d="M1 3.2A2.2 2.2 0 0 1 3.2 1h4.3l2.1 2.2h7.2A2.2 2.2 0 0 1 19 5.4v7.4a2.2 2.2 0 0 1-2.2 2.2H3.2A2.2 2.2 0 0 1 1 12.8z" fill="currentColor"/></svg>';

function buildTree(root, files) {
  const top = { name: '', path: '', dirs: new Map(), files: [] };
  for (const p of files) {
    const segs = p.split('/');
    let node = top;
    for (let i = 0; i < segs.length - 1; i++) {
      if (!node.dirs.has(segs[i])) node.dirs.set(segs[i], { name: segs[i], path: segs.slice(0, i + 1).join('/'), dirs: new Map(), files: [] });
      node = node.dirs.get(segs[i]);
    }
    const abs = path.join(root, p);
    const ext = path.extname(p).toLowerCase();
    node.files.push({ name: segs[segs.length - 1], path: p, lines: TEXT_EXT.has(ext) ? countLines(abs) : 0, text: TEXT_EXT.has(ext) });
  }
  const sum = (n) => {
    let files = n.files.length, lines = n.files.reduce((s, f) => s + f.lines, 0), dirs = n.dirs.size;
    const anc = new Set(n.files.flatMap((f) => groupOf(f.path).split(' ').filter(Boolean)));
    for (const d of n.dirs.values()) { const s = sum(d); files += s.files; lines += s.lines; dirs += s.dirs; s.anc.forEach((g) => anc.add(g)); }
    n.stat = { files, lines, dirs, anc };
    return n.stat;
  };
  sum(top);
  return top;
}
const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });

export function folderPage(opts = {}) {
  const root = path.resolve(opts.root || process.cwd());
  const rootName = path.basename(root);
  const files = repoFiles(root);
  const tree = buildTree(root, files);
  const codeExt = new Set(['.js', '.mjs', '.cjs', '.css', '.html']);
  const codeLines = files.filter((p) => codeExt.has(path.extname(p))).reduce((s, p) => s + (countLines(path.join(root, p))), 0);

  /* data/：数据库文件不进仓库（.gitignore），直接看磁盘 */
  const dbRel = 'data/tuntun.db';
  let dbSize = null;
  try { dbSize = fs.statSync(path.join(root, dbRel)).size; } catch { /* 首次启动前不存在 */ }
  const dbIgnored = gitIgnored(root, dbRel);
  if (!tree.dirs.has('data')) tree.dirs.set('data', { name: 'data', path: 'data', dirs: new Map(), files: [], stat: { files: 0, lines: 0, dirs: 0, anc: new Set(['db']) } });
  const dataNode = tree.dirs.get('data');
  if (!dataNode.files.some((f) => f.path === dbRel)) dataNode.files.unshift({ name: 'tuntun.db', path: dbRel, lines: 0, isDb: true, missing: dbSize == null });
  dataNode.files.forEach((f) => { if (f.path === dbRel) f.isDb = true; });

  const rowAttrs = (p, extraAnc) => {
    const g = groupOf(p);
    const anc = extraAnc ? [...extraAnc].join(' ') : '';
    return `data-path="${esc(p)}" data-group="${esc(g)}"${anc ? ` data-anc="${esc(anc)}"` : ''}${g ? ` data-tint="${mainGroup(g)}"` : ''}`;
  };
  const gpill = (g) => g ? `<span class="gp" data-tint="${mainGroup(g)}">${esc(GROUPS[mainGroup(g)].name)}</span>` : '';
  const ROW_ID = { 'package.json': 'g-start', 'scripts/start.sh': 'g-start-sh', 'server/index.js': 'g-start-entry', [dbRel]: 'g-db-file' };
  const fileRow = (f) => {
    const [cls, lbl] = f.isDb ? ['db', 'DB'] : fileIcon(f.name);
    const meta = f.isDb ? (f.missing ? '首次启动时生成' : `SQLite · ${humanSize(dbSize)}${dbIgnored ? ' · 不进仓库' : ''}`) : '';
    const id = ROW_ID[f.path] ? ` id="${ROW_ID[f.path]}"` : '';
    return `<div class="row f${f.isDb ? ' wide' : ''}"${id} ${rowAttrs(f.path)}><i class="fi ${cls}">${lbl}</i><span class="nm">${esc(f.name)}</span>${meta ? `<span class="meta">${esc(meta)}</span>` : ''}</div>`;
  };
  const filesGrid = (list) => {
    if (!list.length) return '';
    const maxLen = Math.max(...list.map((f) => f.isDb ? 30 : [...f.name].length));
    const cw = Math.ceil(46 + maxLen * CH);
    return `<div class="fg" style="--cw:${cw}px">${list.map(fileRow).join('')}</div>`;
  };
  const BLOCK_ID = { 'src/ui': 'g-fe', 'src/core': 'g-core', server: 'g-be', data: 'g-db', 'server/db': 'g-db-server', 'src/admin': 'g-fe-admin', 'src/styles': 'g-fe-styles', assets: 'g-fe-assets' };
  const parentOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

  const renderDir = (node) => {
    const p = node.path;
    const g = groupOf(p);
    const st = node.stat;
    const open = OPEN_DIRS.has(p);
    const peek = PEEK[p] ? node.files.filter((f) => PEEK[p].includes(f.name)) : [];
    let meta;
    if (p === 'src/styles') meta = `${st.files} 个 CSS · ${fmt(st.lines)} 行`;
    else if (p === 'data') meta = '';
    else if (open) meta = `${st.files} 个文件 · ${fmt(st.lines)} 行`;
    else meta = `${st.dirs ? `${st.dirs} 个目录 · ` : ''}${st.files} 个文件`;
    const isBlock = !!g && g !== groupOf(parentOf(p));
    const head = `<div class="row dir${open || peek.length ? ' open' : ''}" ${rowAttrs(p, st.anc)}><span class="tw">${open || peek.length ? '▾' : '▸'}</span>${FOLDER_SVG}<span class="nm">${esc(node.name)}/</span>${meta ? `<span class="meta">${esc(meta)}</span>` : ''}${isBlock ? gpill(g) : ''}</div>`;
    let kids = '';
    if (open) {
      kids = [...node.dirs.values()].sort(byName).map(renderDir).join('') + filesGrid([...node.files].sort((a, b) => (b.isDb ? 1 : 0) - (a.isDb ? 1 : 0) || byName(a, b)));
    } else if (peek.length) {
      const rest = st.files - peek.length;
      kids = filesGrid(peek) + (rest > 0 ? `<div class="more">… 其余 ${rest} 个文件</div>` : '');
    }
    const inner = head + (kids ? `<div class="kids">${kids}</div>` : '');
    if (!isBlock) return inner;
    const id = BLOCK_ID[p] ? ` id="${BLOCK_ID[p]}"` : ` id="blk-${esc(p.replace(/[^\w]+/g, '-'))}"`;
    return `<div class="blk"${id} data-block="${esc(p)}" data-group="${esc(g)}" data-tint="${mainGroup(g)}">${inner}</div>`;
  };

  /* 顶层：目录在前（字母序），根目录文件在后（页面入口一组，其余一组） */
  const topDirs = [...tree.dirs.values()].sort(byName);
  const rootFiles = [...tree.files].sort((a, b) => {
    const ia = ROOT_FILE_ORDER.indexOf(a.name), ib = ROOT_FILE_ORDER.indexOf(b.name);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || byName(a, b);
  });
  const pages = rootFiles.filter((f) => /\.html$/.test(f.name));
  const others = rootFiles.filter((f) => !/\.html$/.test(f.name));
  /* 估算每块占几行，好把目录树均匀分到两栏 */
  const COL_W = 506;
  const estRows = (node, depth) => {
    const open = OPEN_DIRS.has(node.path);
    let r = 1;
    const fileRows = (list, d) => {
      if (!list.length) return 0;
      const maxLen = Math.max(...list.map((f) => f.isDb ? 30 : [...f.name].length));
      const per = Math.max(1, Math.floor((COL_W - d * 23) / Math.ceil(46 + maxLen * CH)));
      return Math.ceil(list.length / per);
    };
    if (open) { for (const d of node.dirs.values()) r += estRows(d, depth + 1); r += fileRows(node.files, depth + 1); }
    else if (PEEK[node.path]) r += fileRows(node.files.filter((f) => PEEK[node.path].includes(f.name)), depth + 1) + 1;
    return r;
  };
  const blocks = [
    ...topDirs.map((d) => ({ html: renderDir(d), rows: estRows(d, 0) })),
    ...(pages.length ? [{ html: `<div class="blk" id="g-fe-pages" data-block="(root pages)" data-group="fe" data-tint="fe"><div class="cap" data-group="fe" data-tint="fe"><span>根目录 · ${pages.length} 个页面入口</span>${gpill('fe')}</div>${filesGrid(pages)}</div>`, rows: 1 + Math.ceil(pages.length / 2) }] : []),
    ...(others.length ? [{ html: `<div class="rootf">${filesGrid(others)}</div>`, rows: Math.ceil(others.length / 2) }] : [])
  ];
  let best = 1, bestMax = Infinity;
  const total = blocks.reduce((s, b) => s + b.rows, 0);
  for (let k = 1, acc = 0; k < blocks.length; k++) {
    acc += blocks[k - 1].rows;
    const m = Math.max(acc, total - acc);
    if (m < bestMax) { bestMax = m; best = k; }
  }
  const col = (list, i) => `<div class="col" id="col-${i}">${list.map((b, j) => `<div class="in" style="${delay(j + i * 3, 0.05, 0.12)}">${b.html}</div>`).join('')}</div>`;

  /* 右栏 1：数据库结构（只读打开 dbPath；sqlite_* 内部表不列） */
  const dbPath = opts.dbPath ? path.resolve(opts.dbPath) : path.join(root, dbRel);
  let tables = [], dbErr = '', idxCount = 0, mig = null;
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY rowid").all().map((r) => r.name);
      tables = names.map((name) => ({ name, cols: db.prepare(`PRAGMA table_info("${String(name).replace(/"/g, '""')}")`).all().map((c) => ({ name: c.name, pk: Number(c.pk) > 0, type: c.type })) }));
      idxCount = Number(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'").get().n) || 0;
      if (names.includes('schema_migrations')) mig = db.prepare('SELECT max(version) AS v, count(*) AS n FROM schema_migrations').get();
    } finally { db.close(); }
  } catch (e) { dbErr = String(e && e.message || e); }
  const dbShown = dbPath.startsWith(root + path.sep) ? path.relative(root, dbPath).split(path.sep).join('/') : dbRel;
  /* 每张表最多列出前 6 列；按字宽估算放不下的也收进「+N」，保证「+N」本身看得见 */
  const MAX_COLS = 6, COLS_W = 398; // 列区宽 404px；12.5px 等宽字约 7.53px/字，标签左右内边距+边框 14px，PK 徽标 +21px
  const chipW = (c) => 14.5 + [...c.name].length * 7.6 + (c.pk ? 21 : 0);
  const tblRow = (t) => {
    const shown = [];
    let used = 0;
    for (const c of t.cols.slice(0, MAX_COLS)) {
      const rest = t.cols.length - shown.length - 1;
      if (used + chipW(c) + (rest > 0 ? 35 : 0) > COLS_W && shown.length) break;
      shown.push(c); used += chipW(c) + 5;
    }
    const more = t.cols.length - shown.length;
    return `<div class="tb" id="tbl-${esc(t.name)}" data-table="${esc(t.name)}"><code class="tn">${esc(t.name)}</code><span class="cols">${shown.map((c) => `<i class="${c.pk ? 'pk' : ''}">${c.pk ? '<b>PK</b>' : ''}${esc(c.name)}</i>`).join('')}${more > 0 ? `<i class="mo">+${more}</i>` : ''}</span><em>${t.cols.length}<small>列</small></em></div>`;
  };
  const dbCard = `
    <div class="in" style="${delay(2, 0.06, 0.15)}"><div class="card side" id="dbCard" data-tint="db">
      <div class="sh"><b>数据库结构 · SQLite</b><span class="pill">${tables.length} 张表</span></div>
      <div class="ss"><code>${esc(dbShown)}</code> · 内置 <code>node:sqlite</code>${mig && mig.v != null ? ` · 迁移 v${esc(mig.v)}` : ''}${idxCount ? ` · ${idxCount} 个索引` : ''} · 建表 <code>server/db/index.js</code></div>
      ${dbErr ? `<div class="err">无法读取数据库：${esc(dbErr)}</div>` : `<div class="tbs">${tables.map(tblRow).join('')}</div>`}
    </div></div>`;

  /* 右栏 2：启动文件（package.json scripts / engines / 依赖，start.sh 的 exec 行，默认地址） */
  let pkg = {};
  try { pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { /* 没有 package.json */ }
  const scripts = pkg.scripts || {};
  const deps = Object.keys(pkg.dependencies || {});
  const devDeps = Object.keys(pkg.devDependencies || {});
  const startCmd = scripts.start || '';
  const shRel = (startCmd.match(/(?:^|\s)((?:\.\/)?[\w./-]+\.sh)\b/) || [])[1];
  let shExec = '';
  if (shRel) {
    try {
      const m = fs.readFileSync(path.join(root, shRel.replace(/^\.\//, '')), 'utf8').match(/^\s*exec\s+(.+)$/m);
      if (m) shExec = m[1].replace(/\s*"\$@"\s*$/, '').trim();
    } catch { /* 读不到脚本 */ }
  }
  const entry = ((shExec || scripts.serve || startCmd).match(/node\s+([\w./-]+\.m?js)/) || [])[1] || (isFile(path.join(root, 'server/index.js')) ? 'server/index.js' : '');
  let url = '';
  try { const m = fs.readFileSync(path.join(root, 'README.md'), 'utf8').match(/https?:\/\/(?:127\.0\.0\.1|localhost):\d+\//); if (m) url = m[0]; } catch { /* 无 README */ }
  if (!url) {
    try { const m = fs.readFileSync(path.join(root, 'server/saig/config.js'), 'utf8').match(/\bport:\s*(\d{2,5})/); if (m) url = `http://127.0.0.1:${m[1]}/`; } catch { /* 无配置 */ }
  }
  /* devDependencies 在运行时代码（server/、src/、根目录页面）里有没有被引用 */
  const runtimeFiles = files.filter((p) => /^(server|src)\//.test(p) && /\.(m?js|cjs)$/.test(p) || /^[^/]+\.html$/.test(p));
  const usedAt = (name) => {
    const re = new RegExp(`(?:require\\(|from\\s+|import\\()\\s*['"]${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}['"]`);
    return { runtime: runtimeFiles.some((p) => { try { return re.test(fs.readFileSync(path.join(root, p), 'utf8')); } catch { return false; } }) };
  };
  const devInfo = devDeps.map((d) => ({ d, ...usedAt(d) }));
  const otherScripts = Object.keys(scripts).filter((k) => k !== 'start' && k !== 'serve');
  const startChain = [
    startCmd ? `<span class="sc t">npm start</span>` : '',
    shRel ? `<span class="sc">${esc(startCmd)}</span>` : (startCmd ? `<span class="sc">${esc(startCmd)}</span>` : ''),
    shExec ? `<span class="sc e" id="startExec">${esc(shExec)}</span>` : ''
  ].filter(Boolean).join('<i class="ar">→</i>');
  const startCard = `
    <div class="in" style="${delay(3, 0.06, 0.15)}"><div class="card side" id="startCard" data-tint="start">
      <div class="sh"><b>启动文件</b><span class="pill">package.json</span></div>
      ${startChain ? `<div class="kv" id="startCmd"><span class="k">启动</span><span class="v chainv">${startChain}</span></div>` : ''}
      ${entry || url ? `<div class="kv" id="startUrl"><span class="k">入口</span><span class="v">${entry ? `<code class="ent">${esc(entry)}</code>` : ''}${url ? `<i class="ar">→</i><code class="url">${esc(url)}</code>` : ''}${pkg.engines && pkg.engines.node ? `<span class="tagx" id="startEngine">Node <code>${esc(pkg.engines.node)}</code></span>` : ''}</span></div>` : ''}
      <div class="kv" id="startDeps"><span class="k">依赖</span><span class="v">${deps.length ? `<span class="tagx">dependencies：<code>${esc(deps.join(', '))}</code></span>` : '<span class="tagx ok">dependencies：无（零依赖）</span>'}${devInfo.map((x) => `<span class="tagx dev">dev：<code>${esc(x.d)}</code>${!x.runtime ? '（运行时不用）' : ''}</span>`).join('')}</span></div>
      ${otherScripts.length ? `<div class="kv"><span class="k">其他脚本</span><span class="v scs">${(scripts.serve ? ['serve', ...otherScripts] : otherScripts).slice(0, 7).map((k) => `<code>${esc(k)}</code>`).join('')}${otherScripts.length + (scripts.serve ? 1 : 0) > 7 ? `<em>+${otherScripts.length + (scripts.serve ? 1 : 0) - 7}</em>` : ''}</span></div>` : ''}
    </div></div>`;

  const legend = Object.entries({
    fe: ['前端 frontend', '*.html · src/ui · src/admin · src/styles · assets'],
    be: ['后端 backend', 'server/（Node 服务 · API · 调模型）'],
    core: ['共享业务核心', 'src/core（浏览器和服务端加载同一份）'],
    db: ['数据库', 'data/tuntun.db + server/db'],
    start: ['启动文件', 'package.json → start.sh → server/index.js']
  }).map(([k, [t, d]], i) => `<div class="lg pop" id="lg-${k}" data-legend="${k}" data-tint="${k}" style="${delay(i, 0.05, 0.05)}"><b><i></i>${esc(t)}</b><span>${esc(d)}</span></div>`).join('');

  const css = `
.stage{padding:30px 60px 16px}
.top{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;height:80px}
h1{margin:0;font-size:46px;line-height:1.15;font-weight:800;letter-spacing:.5px;display:flex;align-items:center;gap:16px}
.sub{margin-top:6px;font-size:20px;color:var(--ink-2);font-weight:500}
.sub code{font-size:18px;font-weight:700;color:var(--ink)}
.chips{display:flex;gap:10px;padding-bottom:4px}
.legend{display:flex;gap:12px;margin-top:14px}
.lg{flex:1 1 auto;display:flex;flex-direction:column;justify-content:center;gap:1px;height:64px;padding:4px 14px;border-radius:14px;background:rgba(255,255,255,.78);border:1.5px solid var(--gl);box-shadow:0 4px 12px rgba(70,110,190,.07);transition:opacity .45s,box-shadow .45s,background-color .45s;min-width:0}
.lg b{display:flex;align-items:center;gap:8px;font-size:19px;line-height:1.3;color:var(--gi);white-space:nowrap}
.lg b i{width:12px;height:12px;border-radius:4px;background:var(--gc);flex:none}
.lg span{font-size:14px;line-height:1.35;color:var(--ink-3);font-family:var(--mono);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
body[data-focus]:not([data-focus=""]) .lg{opacity:.35}
body[data-focus]:not([data-focus=""]) .lg.hit{opacity:1;background:var(--gs);box-shadow:inset 0 0 0 2px var(--gc),0 6px 16px rgba(70,110,190,.12)}
.main{display:grid;grid-template-columns:1090px 1fr;gap:20px;margin-top:14px;height:722px}
.ex{display:flex;flex-direction:column;padding:0 0 10px;overflow:hidden}
.exh{display:flex;align-items:center;gap:12px;height:40px;padding:0 18px;border-bottom:1px solid rgba(160,176,206,.35);font-size:14px;font-weight:700;letter-spacing:1.5px;color:var(--ink-3)}
.exh .dots{display:flex;gap:7px;margin-right:6px}.exh .dots i{width:12px;height:12px;border-radius:50%;background:#FF5F57}.exh .dots i:nth-child(2){background:#FEBC2E}.exh .dots i:nth-child(3){background:#28C840}
.exh code{font-size:16px;letter-spacing:0;color:var(--ink);font-weight:800}
.exh .r{margin-left:auto;letter-spacing:0;font-weight:600;font-size:14px;color:var(--ink-4)}
.cols2{display:grid;grid-template-columns:1fr 1fr;gap:16px;padding:8px 12px 0;min-height:0}
.col{min-width:0;display:flex;flex-direction:column}
.row{display:flex;align-items:center;gap:7px;height:26px;padding:0 6px;border-radius:7px;white-space:nowrap;min-width:0;transition:opacity .45s,background-color .45s,box-shadow .45s}
.row .nm{font-family:var(--mono);font-size:16px;line-height:26px;color:var(--ink);overflow:hidden;text-overflow:ellipsis;transition:color .45s}
.row.dir .nm{font-weight:800}
.row .tw{width:12px;flex:none;font-size:12px;color:var(--ink-4);text-align:center}
.row .fd{width:19px;height:15px;flex:none;color:#8FA3C8}
.row[data-tint] .fd{color:var(--gc)}
.row .meta{margin-left:auto;padding-left:8px;font-size:13.5px;color:var(--ink-4);font-weight:600;flex:none}
.row.dir .meta + .gp,.row.dir .gp{margin-left:6px}
.row.dir .nm + .gp{margin-left:auto}
.gp{flex:none;display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:999px;background:var(--gc);color:#fff;font-size:12.5px;font-weight:800;letter-spacing:.5px}
.fi{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:16px;border-radius:4px;font:800 9.5px/1 var(--mono);color:#fff;background:#9AA1B3;letter-spacing:-.3px}
.fi.js{background:#F2C200;color:#3A2E00}.fi.html{background:#E5603B}.fi.css{background:#4A7BEA}.fi.json{background:#7A8394}
.fi.md{background:#55607A}.fi.sh{background:#2E3445}.fi.db{background:#C27A12}.fi.img{background:#2BA37F;font-size:8px}.fi.dk{background:#1D8FE0}
.row.f[data-tint="start"] .nm,.row.f[data-tint="db"] .nm{color:var(--gi);font-weight:700}
.row.f[data-tint="start"]{background:var(--gs)}
.row.wide{grid-column:1/-1}
.fg{display:grid;grid-template-columns:repeat(auto-fill,minmax(var(--cw),1fr));column-gap:2px}
.kids{margin-left:11px;padding-left:8px;border-left:1.5px solid rgba(150,168,204,.32)}
.blk{position:relative;margin:2px 0;padding:1px 0;border-radius:10px;background:var(--gt);box-shadow:inset 0 0 0 1.5px var(--gl);transition:background-color .45s,box-shadow .45s}
.blk .blk{margin:2px 4px 2px 0}
.cap{display:flex;align-items:center;justify-content:space-between;height:24px;padding:0 6px 0 10px;font-size:14px;font-weight:700;color:var(--gi);transition:opacity .45s}
.more{height:22px;padding-left:36px;font-size:13.5px;color:var(--ink-4);font-weight:600;transition:opacity .45s}
.rootf{margin-top:2px}
body[data-focus]:not([data-focus=""]) .row.dim,body[data-focus]:not([data-focus=""]) .more,body[data-focus]:not([data-focus=""]) .cap.dim{opacity:.22}
body[data-focus]:not([data-focus=""]) .row.anc{opacity:.6}
body[data-focus]:not([data-focus=""]) .blk:not(.hit){background:transparent;box-shadow:inset 0 0 0 1.5px rgba(150,168,204,.18)}
.side{padding:16px 20px 14px;transition:opacity .45s,box-shadow .45s,background-color .45s}
.sh{display:flex;align-items:center;justify-content:space-between;gap:12px}
.sh b{display:flex;align-items:center;gap:10px;font-size:25px;font-weight:800;line-height:1.3}
.sh b::before{content:"";width:12px;height:12px;border-radius:4px;background:var(--gc)}
.pill{display:inline-flex;align-items:center;height:28px;padding:0 12px;border-radius:999px;background:var(--gs);color:var(--gi);font-size:15px;font-weight:800;white-space:nowrap}
.ss{margin:4px 0 8px;font-size:14.5px;color:var(--ink-3);line-height:1.45;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ss code{font-size:13.5px;font-weight:700;color:var(--ink-2)}
.tbs{display:flex;flex-direction:column}
.tb{display:grid;grid-template-columns:172px minmax(0,1fr) 44px;align-items:center;gap:8px;height:27px;padding:0 6px;border-radius:7px;border-top:1px dashed rgba(160,176,206,.35)}
.tb:first-child{border-top:0}
.tn{font-size:15.5px;font-weight:800;color:#8A560C;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cols{display:flex;gap:5px;min-width:0;overflow:hidden;white-space:nowrap}
.cols i{font-style:normal;display:inline-flex;align-items:center;gap:3px;height:21px;padding:0 6px;border-radius:5px;background:rgba(255,255,255,.85);border:1px solid rgba(160,176,206,.35);font-family:var(--mono);font-size:12.5px;color:var(--ink-2);flex:none}
.cols i.pk{background:var(--c-data-soft);border-color:#F1D29C;color:#7A4A08;font-weight:700}
.cols i b{font-size:9.5px;font-weight:900;color:#fff;background:var(--c-data);border-radius:3px;padding:0 3px;line-height:13px}
.cols i.mo{background:transparent;border-color:transparent;color:var(--ink-4);font-weight:700}
.tb em{font-style:normal;text-align:right;font-size:15px;font-weight:700;color:var(--ink-3);font-variant-numeric:tabular-nums;white-space:nowrap}
.tb em small{font-size:11.5px;margin-left:1px;color:var(--ink-4)}
.err{padding:12px;border-radius:10px;background:var(--red-soft);color:#B4372E;font-size:16px}
#startCard .sh{margin-bottom:6px}
.kv{display:grid;grid-template-columns:72px 1fr;gap:10px;align-items:center;min-height:36px;padding:3px 0;border-top:1px dashed rgba(160,176,206,.35)}
.kv .k{font-size:15px;font-weight:700;color:var(--ink-3);white-space:nowrap}
.kv .v{display:flex;flex-wrap:wrap;align-items:center;gap:6px 6px;font-size:15.5px;color:var(--ink-2);min-width:0}
.kv code{font-size:14.5px;font-weight:700;color:var(--ink);background:rgba(255,255,255,.85);border:1px solid rgba(160,176,206,.35);border-radius:6px;padding:1px 7px;white-space:nowrap}
.kv code.ent{color:var(--c-server);border-color:#BBE6CC;background:var(--green-soft)}
.kv code.url{color:var(--blue-ink);border-color:#BFD5FF;background:var(--blue-soft)}
.sc{display:inline-flex;align-items:center;height:28px;padding:0 9px;border-radius:7px;background:#fff;border:1px solid rgba(160,176,206,.4);font-family:var(--mono);font-size:14px;font-weight:700;color:var(--ink);white-space:nowrap}
.sc.t{background:var(--c-start);border-color:var(--c-start);color:#fff}
.sc.e{color:var(--c-server);border-color:#BBE6CC;background:var(--green-soft)}
.ar{font-style:normal;color:var(--ink-4);font-weight:800}
.tagx{display:inline-flex;align-items:center;gap:2px;height:28px;padding:0 9px;border-radius:7px;background:rgba(255,255,255,.85);border:1px solid rgba(160,176,206,.35);font-size:14px;font-weight:600;white-space:nowrap}
.tagx code{border:0;background:none;padding:0;font-size:13.5px}
.tagx.ok{background:var(--green-soft);border-color:#BBE6CC;color:var(--green);font-weight:800}
.tagx.dev{color:var(--ink-3)}
.scs code{font-size:13.5px;font-weight:600;color:var(--ink-2)}
.scs em{font-style:normal;font-size:13.5px;color:var(--ink-4);font-weight:700}
.rc{display:flex;flex-direction:column;gap:16px;min-height:0}
.rc > .in:last-child{flex:1;display:flex;flex-direction:column}
.rc > .in:last-child > .side{flex:1}
body[data-focus]:not([data-focus=""]) .side{opacity:.3}
body[data-focus]:not([data-focus=""]) .side.hit{opacity:1;background:rgba(255,255,255,.92);box-shadow:inset 0 0 0 2.5px var(--gc),0 16px 40px rgba(70,110,190,.2)}
${groupCss()}
`;

  const body = `
<div class="stage">
  <div class="top">
    <div class="in" style="${delay(0)}">
      <h1>本地项目目录<span class="kick">${esc(rootName)}/</span></h1>
      <div class="sub">仓库里没有名叫 <code>frontend/</code>、<code>backend/</code> 的文件夹 —— 按职责分在下面这些目录，颜色对应：</div>
    </div>
    <div class="chips in" style="${delay(1)}">
      <span class="chip">${fmt(files.length)} 个文件 · ${fmt(codeLines)} 行代码</span>
      <span class="chip">不含 <code>.git</code> · <code>node_modules</code> · 密钥 <code>.env</code></span>
      <span class="chip live">磁盘实时读取</span>
    </div>
  </div>
  <div class="legend" id="legend">${legend}</div>
  <div class="main">
    <div class="card ex in" id="explorer" style="${delay(1)}">
      <div class="exh"><span class="dots"><i></i><i></i><i></i></span>资源管理器 <code>${esc(rootName)}/</code><span class="r">目录在前 · 文件在后 · 收起的目录显示文件数</span></div>
      <div class="cols2">${col(blocks.slice(0, best), 0)}${col(blocks.slice(best), 1)}</div>
    </div>
    <div class="rc">${dbCard}${startCard}</div>
  </div>
</div>`;

  const script = `
(function () {
  var has = function (el, attr, g) { return (el.getAttribute(attr) || '').split(' ').indexOf(g) >= 0; };
  window.focusGroup = function (g) {
    g = g || '';
    document.body.setAttribute('data-focus', g);
    document.querySelectorAll('.row, .cap').forEach(function (r) {
      var hit = !!g && has(r, 'data-group', g), anc = !!g && !hit && has(r, 'data-anc', g);
      r.classList.toggle('hit', hit); r.classList.toggle('anc', anc); r.classList.toggle('dim', !!g && !hit && !anc);
    });
    document.querySelectorAll('.blk').forEach(function (b) { b.classList.toggle('hit', !!g && has(b, 'data-group', g)); });
    document.querySelectorAll('.lg').forEach(function (l) { l.classList.toggle('hit', l.getAttribute('data-legend') === g); });
    document.getElementById('dbCard').classList.toggle('hit', g === 'db');
    document.getElementById('startCard').classList.toggle('hit', g === 'start');
    return document.querySelectorAll('.row.hit').length;
  };
})();`;
  return doc('本地项目目录 · ' + rootName, css, body, script);
}

/* ---------------- 2. 前后端代码 ---------------- */
const JS_KW = new Set('break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new of return super switch throw try typeof var void while with yield async await static get set'.split(' '));
const JS_LIT = new Set('true false null undefined this NaN Infinity'.split(' '));
const REGEX_OK_AFTER_KW = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'instanceof', 'yield', 'await']);

/* 轻量 JS 高亮（在 Node 里做）：注释 / 字符串 / 模板串 / 正则 / 数字 / 关键字 / 函数名；跨行的块注释和模板串保持状态 */
function highlightJS(src) {
  const out = [];
  let cur = '';
  const push = (cls, text) => {
    const parts = text.split('\n');
    parts.forEach((p, i) => {
      if (i > 0) { out.push(cur); cur = ''; }
      if (p) cur += cls ? `<span class="${cls}">${esc(p)}</span>` : esc(p);
    });
  };
  const n = src.length;
  let i = 0, prev = 'op';
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { let j = src.indexOf('\n', i); if (j < 0) j = n; push('c', src.slice(i, j)); i = j; continue; }
    if (c === '/' && d === '*') { let j = src.indexOf('*/', i + 2); j = j < 0 ? n : j + 2; push('c', src.slice(i, j)); i = j; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      if (j < n && src[j] === c) j++;
      push('s', src.slice(i, j)); i = j; prev = 'v'; continue;
    }
    if (c === '`') {
      let j = i + 1;
      while (j < n && src[j] !== '`') j += src[j] === '\\' ? 2 : 1;
      j = Math.min(n, j + 1);
      push('s', src.slice(i, j)); i = j; prev = 'v'; continue;
    }
    if (c === '/' && prev === 'op') {
      let j = i + 1, cls = false;
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '[') cls = true;
        else if (src[j] === ']') cls = false;
        else if (src[j] === '/' && !cls) break;
        j++;
      }
      if (j < n && src[j] === '/') {
        j++;
        while (j < n && /[a-z]/i.test(src[j])) j++;
        push('r', src.slice(i, j)); i = j; prev = 'v'; continue;
      }
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(d || '') && prev === 'op')) {
      const m = src.slice(i).match(/^(0[xXbBoO][\da-fA-F_]+n?|\d[\d_]*(\.\d+)?([eE][+-]?\d+)?n?|\.\d+)/);
      if (m) { push('n', m[0]); i += m[0].length; prev = 'v'; continue; }
    }
    if (/[A-Za-z_$]/.test(c)) {
      const m = src.slice(i).match(/^[A-Za-z_$][\w$]*/)[0];
      let k = i + m.length;
      while (k < n && (src[k] === ' ' || src[k] === '\t')) k++;
      const afterDot = i > 0 && src[i - 1] === '.';
      if (!afterDot && JS_KW.has(m)) { push('k', m); prev = REGEX_OK_AFTER_KW.has(m) ? 'op' : 'v'; }
      else if (!afterDot && JS_LIT.has(m)) { push('l', m); prev = 'v'; }
      else if (src[k] === '(') { push('f', m); prev = 'v'; }
      else if (afterDot) { push('p', m); prev = 'v'; }
      else { push('', m); prev = 'v'; }
      i += m.length; continue;
    }
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { let j = i; while (j < n && /[ \t\r\n]/.test(src[j])) j++; push('', src.slice(i, j).replace(/\r/g, '')); i = j; continue; }
    push('o', c);
    prev = c === ')' || c === ']' ? 'v' : 'op';
    i++;
  }
  out.push(cur);
  return out;
}
function highlightSh(src) {
  return src.split('\n').map((line) => {
    const m = line.match(/^(\s*)(#.*)$/);
    if (m) return esc(m[1]) + `<span class="c">${esc(m[2])}</span>`;
    return esc(line).replace(/(&quot;.*?&quot;|&#39;.*?&#39;)/g, '<span class="s">$1</span>');
  });
}
function highlight(file, src) {
  const ext = path.extname(file).toLowerCase();
  if (['.js', '.mjs', '.cjs', '.ts', '.json'].includes(ext)) return highlightJS(src);
  if (ext === '.sh') return highlightSh(src);
  return src.split('\n').map(esc);
}
/* 行号列表：[12, 15] 或 ['12-20', 30] */
function lineSet(list) {
  const out = [];
  for (const x of [].concat(list || [])) {
    const m = String(x).match(/^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/);
    if (!m) continue;
    const a = Number(m[1]), b = Number(m[2] || m[1]);
    for (let k = Math.min(a, b); k <= Math.max(a, b); k++) out.push(k);
  }
  return [...new Set(out)];
}
const PANE_PILL = { fe: '前端 frontend', be: '后端 backend', core: '共享核心 shared core', db: '数据库', start: '启动文件' };

export function codePage(opts = {}) {
  const root = path.resolve(opts.root || process.cwd());
  const title = opts.title || '前后端代码';
  const chain = (opts.chain || []).map((c) => ({ ...c, lines: lineSet(c.lines) }));
  const panes = (opts.panes || []).slice(0, 2).map((p, idx) => {
    const rel = String(p.file || '').replace(/^\.?\//, '');
    let src = '';
    const abs = path.resolve(root, rel), base = path.basename(rel);
    if (!abs.startsWith(root + path.sep) || (/^\.env/.test(base) && base !== '.env.example')) src = `// 不展示：${rel}（仓库外或密钥文件）`;
    else { try { src = fs.readFileSync(abs, 'utf8'); } catch (e) { src = `// 读不到文件：${rel}`; } }
    const all = src.split('\n');
    const from = Math.max(1, Math.min(Number(p.from) || 1, all.length));
    const to = Math.max(from, Math.min(Number(p.to) || all.length, all.length));
    const html = highlight(rel, all.slice(0, to).join('\n'));
    const g = p.g || mainGroup(groupOf(rel)) || '';
    return { idx, rel, from, to, html: html.slice(from - 1, to), g, label: p.label || '', sub: p.sub || '', marks: new Set(lineSet(p.marks)) };
  });
  const maxLines = Math.max(1, ...panes.map((p) => p.to - p.from + 1));
  const CODE_H = 640; // 代码区可用高度（px），保证最后一行在 y=960 以上
  const lh = Math.max(19, Math.min(27, Math.floor(CODE_H / maxLines)));
  if (maxLines * lh > CODE_H + 12) console.warn(`[codePage] 每块最多放 ${Math.floor((CODE_H + 12) / 19)} 行，当前 ${maxLines} 行，底部会被裁掉`);
  const fs_ = Math.max(15, Math.min(18, Math.round(lh * 0.71 * 2) / 2));
  const noteText = String(opts.note || '');
  const ni = noteText.indexOf('：');
  const noteHtml = ni > 0 ? `<b>${esc(noteText.slice(0, ni))}</b>：${esc(noteText.slice(ni + 1))}` : esc(noteText);

  const chainHtml = chain.map((c, i) => {
    const g = c.g || (c.pane != null && panes[c.pane] ? panes[c.pane].g : '');
    return `${i ? '<span class="arr" aria-hidden="true"><svg viewBox="0 0 28 16"><path d="M1 8h22M17 2l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' : ''}<div class="ck in" id="chain-${i}" data-step="${i}"${g ? ` data-tint="${g}"` : ''} style="${delay(i, 0.06, 0.12)}"><i>${i + 1}</i><div><b>${esc(c.t)}</b>${c.sub ? `<span>${esc(c.sub)}</span>` : ''}</div></div>`;
  }).join('');
  const paneHtml = panes.map((p) => `
    <div class="pw in" style="${delay(2 + p.idx, 0.08, 0.2)}">
    <section class="pane" id="pane-${p.idx}" data-pane="${p.idx}" data-file="${esc(p.rel)}"${p.g ? ` data-tint="${p.g}"` : ''}>
      <div class="tabbar"><span class="tab"><i class="fi ${fileIcon(p.rel)[0]}">${fileIcon(p.rel)[1]}</i>${esc(p.rel)}</span>${p.g && PANE_PILL[p.g] ? `<span class="gp">${esc(PANE_PILL[p.g])}</span>` : ''}<span class="rg">第 ${p.from}–${p.to} 行</span></div>
      ${p.label || p.sub ? `<div class="ph"><b>${esc(p.label)}</b>${p.sub ? `<span>${esc(p.sub)}</span>` : ''}</div>` : ''}
      <div class="code" id="code-${p.idx}">${p.html.map((h, k) => {
        const no = p.from + k;
        return `<div class="ln${p.marks.has(no) ? ' mark' : ''}" id="L${p.idx}-${no}" data-line="${no}"><i>${no}</i><code>${h || ' '}</code></div>`;
      }).join('')}</div>
    </section></div>`).join('');

  const css = `
.stage{padding:28px 60px 12px}
.top{display:flex;align-items:center;justify-content:space-between;gap:28px;height:68px}
h1{margin:0;font-size:42px;line-height:1.15;font-weight:800;letter-spacing:.5px;display:flex;align-items:center;gap:16px;white-space:nowrap}
#note{display:flex;align-items:center;gap:14px;min-width:0;max-width:1080px;height:68px;padding:0 22px 0 10px;border-radius:18px;background:rgba(255,255,255,.88);border:1.5px solid #F6C2BD;box-shadow:0 10px 26px rgba(224,74,63,.12)}
#note img{width:84px;height:58px;flex:none}
#note p{margin:0;font-size:22px;line-height:1.35;color:var(--ink-2);font-weight:600;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
#note p b{color:#C0392B;font-weight:800}
.chain{display:flex;align-items:stretch;gap:8px;height:76px;margin-top:14px}
.ck{flex:1 1 0;min-width:0;display:flex;align-items:center;gap:12px;padding:0 14px;border-radius:16px;background:rgba(255,255,255,.8);border:1.5px solid rgba(160,176,206,.45);box-shadow:0 4px 12px rgba(70,110,190,.07);transition:background-color .4s,border-color .4s,box-shadow .4s,transform .4s,opacity .4s}
.ck > i{flex:none;font-style:normal;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:10px;background:var(--gs,var(--blue-soft));color:var(--gi,var(--blue-ink));font-weight:800;font-size:17px;transition:background-color .4s,color .4s}
.ck > div{min-width:0;display:flex;flex-direction:column}
.ck b{font-size:19px;line-height:1.3;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ck span{font-family:var(--mono);font-size:13.5px;line-height:1.35;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.arr{flex:none;display:flex;align-items:center;width:28px;color:var(--ink-4)}
.arr svg{width:28px;height:16px}
.ck.on{background:#fff;border-color:var(--gc,var(--blue));box-shadow:0 0 0 4px var(--gt,rgba(47,120,250,.12)),0 12px 26px rgba(70,110,190,.18);transform:translateY(-2px)}
.ck.on > i{background:var(--gc,var(--blue));color:#fff}
.ck.done > i{background:var(--gc,var(--blue));color:#fff;opacity:.55}
.chain.stepping .ck:not(.on):not(.done){opacity:.55}
.panes{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-top:16px;height:744px}
.pw{min-width:0;min-height:0}
.pane{height:100%;display:flex;flex-direction:column;border-radius:18px;background:rgba(255,255,255,.9);border:1px solid var(--glass-line);box-shadow:var(--shadow);overflow:hidden;transition:opacity .45s,box-shadow .45s,transform .45s}
.tabbar{display:flex;align-items:center;gap:10px;height:42px;padding:0 14px 0 0;background:rgba(236,242,252,.95);border-bottom:1px solid rgba(160,176,206,.35)}
.tab{display:flex;align-items:center;gap:8px;height:42px;padding:0 18px;background:#fff;border-right:1px solid rgba(160,176,206,.35);box-shadow:inset 0 2px 0 var(--gc,var(--blue));font-family:var(--mono);font-size:16px;font-weight:700;color:var(--ink);white-space:nowrap}
.gp{flex:none;display:inline-flex;align-items:center;height:24px;padding:0 10px;border-radius:999px;background:var(--gc,var(--blue));color:#fff;font-size:13.5px;font-weight:800;letter-spacing:.5px;white-space:nowrap}
.rg{margin-left:auto;font-size:14px;color:var(--ink-4);font-weight:600;white-space:nowrap}
.fi{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:16px;border-radius:4px;font:800 9.5px/1 var(--mono);color:#fff;background:#9AA1B3}
.fi.js{background:#F2C200;color:#3A2E00}.fi.html{background:#E5603B}.fi.css{background:#4A7BEA}.fi.json{background:#7A8394}.fi.sh{background:#2E3445}.fi.md{background:#55607A}
.ph{display:flex;align-items:baseline;gap:14px;height:44px;padding:9px 18px 0;border-bottom:1px solid rgba(160,176,206,.25);white-space:nowrap;overflow:hidden}
.ph b{font-size:21px;font-weight:800;color:var(--gi,var(--ink))}
.ph span{font-size:16px;color:var(--ink-3);overflow:hidden;text-overflow:ellipsis;min-width:0}
.code{position:relative;flex:1;min-height:0;padding:7px 0 0;overflow:hidden;background:#FCFDFF}
.code::after{content:"";position:absolute;top:0;right:0;bottom:0;width:64px;background:linear-gradient(90deg,rgba(252,253,255,0),#FCFDFF 85%);pointer-events:none}
.ln{position:relative;display:grid;grid-template-columns:58px 1fr;align-items:center;height:${lh}px;transition:background-color .35s,box-shadow .35s,opacity .35s}
.ln i{font-style:normal;text-align:right;padding-right:14px;font-family:var(--mono);font-size:${Math.max(12, fs_ - 2.5)}px;color:#B3BACB;user-select:none;font-variant-numeric:tabular-nums}
.ln code{display:block;white-space:pre;overflow:hidden;font-size:${fs_}px;line-height:${lh}px;color:#2A2F45;tab-size:2}
.ln.mark{background:rgba(238,106,18,.08);box-shadow:inset 3px 0 0 rgba(238,106,18,.55)}
.ln.mark i{color:#D9823F}
.ln.hot{background:rgba(255,214,102,.42);box-shadow:inset 4px 0 0 var(--orange)}
.ln.hot i{color:var(--orange);font-weight:800}
.pane.dim{opacity:.42}
.pane.focus{box-shadow:0 0 0 3px var(--gc,var(--blue)),0 18px 44px rgba(70,110,190,.22)}
.pane.has-hot .ln:not(.hot){opacity:.55}
.k{color:#8A3FD1;font-weight:600}.s{color:#1F7A4D}.c{color:#8A93A6;font-style:italic}.n{color:#C2580F}.l{color:#C2410C;font-weight:600}.f{color:#2B5FD9}.r{color:#B4372E}.p{color:#3A5A8C}.o{color:#5B6377}
[data-tint="fe"]{--gc:#2F78FA;--gi:#2056C8;--gs:#E3EDFF;--gt:rgba(47,120,250,.14)}
[data-tint="be"]{--gc:#1F9D5B;--gi:#167A46;--gs:#DDF5E7;--gt:rgba(31,157,91,.15)}
[data-tint="core"]{--gc:#7B6FE8;--gi:#5B4FD0;--gs:#ECEAFD;--gt:rgba(123,111,232,.15)}
[data-tint="db"]{--gc:#C27A12;--gi:#9A5E08;--gs:#FFF1D9;--gt:rgba(194,122,18,.15)}
[data-tint="start"]{--gc:#0E8F9B;--gi:#0A6F78;--gs:#DAF3F5;--gt:rgba(14,143,155,.15)}
`;

  const body = `
<div class="stage">
  <div class="top">
    <h1 class="in" style="${delay(0)}">${esc(title)}${opts.kicker ? `<span class="kick">${esc(opts.kicker)}</span>` : ''}</h1>
    ${noteText ? `<div id="note" class="pop" style="${delay(3, 0.06, 0.2)}"><img class="mascot" src="/assets/img/${safeImg(opts.mascot, 'tt-hello')}.png" alt=""><p>${noteHtml}</p></div>` : ''}
  </div>
  ${chain.length ? `<div class="chain" id="chain">${chainHtml}</div>` : ''}
  <div class="panes">${paneHtml}</div>
</div>`;

  const script = `
(function () {
  var CHAIN = ${json(chain.map((c) => ({ pane: c.pane == null ? null : Number(c.pane), lines: c.lines })))};
  window.step = function (i) {
    i = Number(i);
    var c = i >= 0 ? CHAIN[i] : null;
    document.querySelectorAll('.ck').forEach(function (el, k) { el.classList.toggle('on', !!c && k === i); el.classList.toggle('done', !!c && k < i); });
    var ch = document.getElementById('chain'); if (ch) ch.classList.toggle('stepping', !!c);
    document.querySelectorAll('.ln.hot').forEach(function (e) { e.classList.remove('hot'); });
    document.querySelectorAll('.pane').forEach(function (p, k) {
      var mine = !!c && c.pane === k;
      p.classList.toggle('focus', mine);
      p.classList.toggle('dim', !!c && c.pane != null && !mine);
      p.classList.toggle('has-hot', mine && c.lines && c.lines.length > 0);
    });
    if (c && c.pane != null && c.lines) c.lines.forEach(function (n) { var e = document.getElementById('L' + c.pane + '-' + n); if (e) e.classList.add('hot'); });
    return !!c;
  };
})();`;
  return doc(title, css, body, script);
}

/* ---------------- 3. Git 与 GitHub ---------------- */
function git(root, args) {
  try {
    return execFileSync('git', ['-c', 'color.ui=false', '-c', 'core.quotepath=false', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000 }).replace(/\s+$/, '');
  } catch { return null; }
}
const cleanUrl = (u) => String(u || '').replace(/([a-z][a-z0-9+.-]*:\/\/)[^@/\s]+@/gi, '$1'); // 去掉 URL 里可能带的账号 / 令牌
function webUrl(remote) {
  const u = cleanUrl(remote).trim();
  let m = u.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  if (m) return `https://${m[1]}/${m[2]}`;
  m = u.match(/^(?:ssh:\/\/git@|git:\/\/)([^/]+)\/(.+?)(?:\.git)?$/);
  if (m) return `https://${m[1]}/${m[2]}`;
  return u.replace(/\.git$/, '');
}

export function gitInfo(root = process.cwd()) {
  root = path.resolve(root);
  const head = git(root, ['rev-parse', 'HEAD']);
  const short = git(root, ['rev-parse', '--short', 'HEAD']);
  const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const originMainFull = git(root, ['rev-parse', '--verify', '-q', 'origin/main']);
  const originMain = originMainFull ? git(root, ['rev-parse', '--short', 'origin/main']) : null;
  const remoteUrl = cleanUrl(git(root, ['remote', 'get-url', 'origin']) || '') || null;
  const dirty = !!git(root, ['status', '--porcelain']);
  let ahead = 0, behind = 0;
  if (originMainFull && head) {
    const c = git(root, ['rev-list', '--left-right', '--count', 'origin/main...HEAD']);
    if (c) [behind, ahead] = c.split(/\s+/).map(Number);
  }
  const SEP = '\x1f';
  const raw = git(root, ['log', '-8', '--decorate=short', `--format=%H${SEP}%h${SEP}%D${SEP}%cI${SEP}%s`]) || '';
  const log = raw.split('\n').filter(Boolean).map((l) => {
    const [hash, sh, decor, date, ...s] = l.split(SEP);
    return { hash, short: sh, subject: s.join(SEP), decor, date };
  });
  const count = Number(git(root, ['rev-list', '--count', 'HEAD'])) || 0;
  const firstDate = ((git(root, ['log', '--reverse', '--format=%cI']) || '').split('\n')[0] || '').slice(0, 10) || null;
  return { head, short, branch, originMain, originMainFull, remoteUrl, dirty, ahead, behind, count, firstDate, log };
}

/* git 输出上色：hash 黄、HEAD 青、本地分支绿、远端分支红、tag 黄（与 git 默认配色一致） */
function colorDecor(d) {
  return d.split(', ').map((t) => {
    let m = t.match(/^HEAD -> (.+)$/);
    if (m) return `<span class="dh">HEAD</span><span class="dp"> -&gt; </span><span class="db">${esc(m[1])}</span>`;
    if (t === 'HEAD') return `<span class="dh">HEAD</span>`;
    if ((m = t.match(/^tag: (.+)$/))) return `<span class="dt">tag: ${esc(m[1])}</span>`;
    if (/^[^/]+\/.+/.test(t)) return `<span class="dr">${esc(t)}</span>`;
    return `<span class="db">${esc(t)}</span>`;
  }).join('<span class="dp">, </span>');
}

export function gitPage(opts = {}) {
  const root = path.resolve(opts.root || process.cwd());
  const info = gitInfo(root);
  const repoUrl = opts.repoUrl || (info.remoteUrl ? webUrl(info.remoteUrl) : '');
  const prompt = `${esc(path.basename(root))} %`;
  const logOut = git(root, ['log', '--oneline', '--decorate', '-8']) || '';
  const remoteOut = (git(root, ['remote', '-v']) || '').split('\n').filter((l) => /\(fetch\)\s*$/.test(l)).map(cleanUrl);
  const statusFirst = (git(root, ['status', '-sb']) || '').split('\n')[0] || '';
  const headShort = git(root, ['rev-parse', '--short', 'HEAD']) || '';
  const headDate = info.log[0] && info.log[0].date ? info.log[0].date.replace('T', ' ').slice(0, 16) : '';

  let li = 0;
  const L = (html, cls = '', id = '') => `<div class="tl ${cls}"${id ? ` id="${id}"` : ''} style="${delay(li++, 0.035, 0.15)}">${html}</div>`;
  const cmd = (c, id) => L(`<span class="pr">${prompt}</span> <span class="cm">${esc(c)}</span>`, 'cmdl', id);
  const logLines = logOut.split('\n').filter(Boolean).map((l, i) => {
    const m = l.match(/^([0-9a-f]{4,40})(?: \((.*?)\))? (.*)$/);
    if (!m) return L(esc(l));
    const isHead = /(^|, )HEAD( ->|,|$)/.test(m[2] || '');
    const isOrigin = /(^|, )origin\/main(,|$)/.test(m[2] || '');
    const id = isHead ? 'log-head' : isOrigin ? 'log-origin' : `log-${i}`;
    return L(`<span class="hs">${esc(m[1])}</span>${m[2] ? ` <span class="dp">(</span>${colorDecor(m[2])}<span class="dp">)</span>` : ''} <span class="sj">${esc(m[3])}</span>`, `lg${isHead ? ' is-head' : ''}${isOrigin ? ' is-origin' : ''}`, id);
  }).join('');
  const statusHtml = esc(statusFirst)
    .replace(/^## /, '<span class="dp">## </span>')
    .replace(/(\S+?)(\.\.\.)(\S+)/, '<span class="db">$1</span><span class="dp">$2</span><span class="dr">$3</span>')
    .replace(/\[(.+?)\]/, '<span class="ab">[$1]</span>');

  const terminal = `
    <div class="term in" id="terminal" style="${delay(1)}">
      <div class="tbar"><span class="dots"><i></i><i></i><i></i></span><span class="tt">${esc(path.basename(root))} — zsh — 本机终端（真实输出）</span></div>
      <div class="tbody">
        ${cmd('git log --oneline --decorate -8', 'cmd-log')}
        <div id="out-log">${logLines}</div>
        ${cmd('git remote -v', 'cmd-remote')}
        ${remoteOut.map((l) => L(esc(l).replace(/(https?:\/\/\S+|git@\S+)/, '<span class="url">$1</span>'), '', 'out-remote')).join('')}
        ${cmd('git status -sb', 'cmd-status')}
        ${L(statusHtml, '', 'out-status')}
        ${cmd('git rev-parse --short HEAD', 'cmd-head')}
        ${L(`<span class="hs big" id="headHash">${esc(headShort)}</span>`)}
        ${L(`<span class="pr">${prompt}</span> <span class="cur"></span>`)}
      </div>
    </div>`;

  const synced = info.originMain && info.short && info.originMain === info.short;
  let syncHtml;
  if (!info.originMain) syncHtml = '<span class="sy warn">本地还没有 origin/main</span>';
  else if (synced) syncHtml = '<span class="sy ok">✓ 一致：GitHub 上最新的 commit 就是本地 HEAD</span>';
  else syncHtml = `<span class="sy warn">${info.ahead ? `本地领先 ${info.ahead} 个提交（尚未推送）` : ''}${info.ahead && info.behind ? ' · ' : ''}${info.behind ? `落后 ${info.behind} 个提交` : ''}</span>`;
  const latest = info.log[0];
  const GH = '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>';
  const ghCard = `
    <div class="card gh in" id="ghCard" style="${delay(2)}">
      <div class="ghh">${GH}<b>GitHub 公开仓库</b><img class="mascot ghm" src="/assets/img/${safeImg(opts.mascot, 'tt-peek')}.png" alt=""></div>
      ${repoUrl ? `<div class="ghu" id="ghUrl">${esc(repoUrl.replace(/^https?:\/\//, ''))}</div><div class="ghs">${esc(repoUrl)}</div>` : '<div class="ghs">（没有配置 origin 远端）</div>'}
      <div class="map">
        <div class="mr" id="ghHead"><span class="mk">本地 HEAD</span><code class="hsh">${esc(info.short || '—')}</code><span class="mb">${esc(info.branch || '')}</span></div>
        <div class="mline${synced ? ' ok' : ''}"><i></i><span>${synced ? '同一个提交' : '对照'}</span><i></i></div>
        <div class="mr" id="ghRemote"><span class="mk">远端 main</span><code class="hsh r">${esc(info.originMain || '—')}</code><span class="mb r">origin/main</span></div>
      </div>
      <div id="ghSync">${syncHtml}</div>
      <div class="stats" id="ghStats"><div><b>${fmt(info.count)}</b><span>个提交</span></div>${info.firstDate ? `<div><b>${esc(info.firstDate)}</b><span>首次提交</span></div>` : ''}${headDate ? `<div><b>${esc(headDate.slice(0, 10))}</b><span>最近提交</span></div>` : ''}</div>
      ${latest ? `<div class="lt" id="ghLatest"><span>最新提交 · HEAD</span><b>${esc(latest.subject)}</b><em>${esc(latest.short)}${headDate ? ` · ${esc(headDate)}` : ''}</em></div>` : ''}
    </div>`;

  const css = `
.stage{padding:36px 64px 16px}
.top{display:flex;align-items:flex-end;justify-content:space-between;height:96px}
h1{margin:0;font-size:52px;line-height:1.15;font-weight:800;letter-spacing:.5px}
.sub{margin-top:8px;font-size:22px;color:var(--ink-2);font-weight:500}
.main{display:grid;grid-template-columns:1150px 1fr;gap:24px;margin-top:22px;max-height:776px}
.term{display:flex;flex-direction:column;border-radius:20px;background:#121829;box-shadow:0 24px 60px rgba(20,30,60,.28),0 2px 8px rgba(20,30,60,.2);overflow:hidden;min-width:0}
.tbar{position:relative;display:flex;align-items:center;justify-content:center;height:44px;background:#1C2338;border-bottom:1px solid #262E47}
.tbar .dots{position:absolute;left:18px;display:flex;gap:8px}.tbar .dots i{width:13px;height:13px;border-radius:50%;background:#FF5F57}.tbar .dots i:nth-child(2){background:#FEBC2E}.tbar .dots i:nth-child(3){background:#28C840}
.tt{font-size:15px;color:#8C96B3;font-weight:600}
.tbody{flex:1;padding:22px 26px 18px;font-family:var(--mono);font-size:22px;line-height:38px;color:#D7DEEF;overflow:hidden}
.tl{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border-radius:6px;padding:0 8px;margin:0 -8px}
.cmdl{margin-top:12px}.cmdl:first-child{margin-top:0}
.pr{color:#7FB2FF;font-weight:700}
.cm{color:#FFFFFF;font-weight:600}
.hs{color:#F2C94C}
.hs.big{font-size:26px;font-weight:800;padding:1px 8px;border-radius:6px;background:rgba(242,201,76,.14);box-shadow:inset 0 0 0 1.5px rgba(242,201,76,.5)}
.dh{color:#5CD6E8;font-weight:800}.db{color:#5FD38D;font-weight:800}.dr{color:#FF7B72;font-weight:800}.dt{color:#F2C94C;font-weight:800}.dp{color:#F2C94C}
.ab{color:#FFB86B;font-weight:700}
.sj{color:#D7DEEF}
.url{color:#9CC2FF;text-decoration:underline;text-decoration-color:rgba(156,194,255,.4);text-underline-offset:4px}
.tl.is-head{background:rgba(92,214,232,.09)}
.tl.is-origin{background:rgba(255,123,114,.09)}
.cur{display:inline-block;width:12px;height:24px;vertical-align:-4px;background:#D7DEEF;animation:blink 1.1s steps(1) infinite}
@keyframes blink{50%{opacity:0}}
.gh{position:relative;display:flex;flex-direction:column;padding:26px 28px 22px;min-width:0;overflow:hidden}
.ghh{display:flex;align-items:center;gap:14px}
.ghh svg{width:46px;height:46px;color:#15172A}
.ghh b{font-size:30px;font-weight:800}
.ghu{margin-top:20px;font-family:var(--mono);font-size:25px;font-weight:800;color:var(--blue-ink);word-break:break-all;line-height:1.3}
.ghs{margin-top:4px;font-family:var(--mono);font-size:16px;color:var(--ink-3);word-break:break-all}
.map{margin-top:24px;padding:16px 18px;border-radius:16px;background:rgba(255,255,255,.85);border:1px solid rgba(160,176,206,.4)}
.mr{display:grid;grid-template-columns:110px auto 1fr;align-items:center;gap:14px}
.mk{font-size:19px;font-weight:700;color:var(--ink-2);white-space:nowrap}
.hsh{font-size:27px;font-weight:800;color:#8A5A00;background:#FFF5D6;border:1.5px solid #F2D27A;border-radius:10px;padding:2px 12px}
.hsh.r{color:#B4372E;background:var(--red-soft);border-color:#F6C2BD}
.mb{justify-self:start;font-family:var(--mono);font-size:15px;font-weight:700;color:var(--green);background:var(--green-soft);border-radius:999px;padding:2px 10px}
.mb.r{color:#B4372E;background:var(--red-soft)}
.mline{display:flex;align-items:center;gap:10px;margin:10px 0 10px 110px;color:var(--ink-4);font-size:14px;font-weight:700}
.mline i{flex:1;height:0;border-top:2px dashed rgba(160,176,206,.7)}
.mline.ok{color:var(--green)}.mline.ok i{border-top-color:rgba(31,157,91,.55)}
#ghSync{margin-top:16px}
.sy{display:inline-flex;align-items:center;min-height:40px;padding:4px 16px;border-radius:12px;font-size:18px;font-weight:800;line-height:1.4}
.sy.ok{background:var(--green-soft);color:var(--green)}
.sy.warn{background:var(--orange-soft);color:#B4480A}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:16px}
.stats div{display:flex;flex-direction:column;align-items:flex-start;padding:10px 14px;border-radius:14px;background:rgba(255,255,255,.75);border:1px solid rgba(160,176,206,.35)}
.stats b{font-size:21px;font-weight:800;color:var(--ink);font-variant-numeric:tabular-nums;white-space:nowrap}
.stats span{font-size:14px;color:var(--ink-3);font-weight:600}
.lt{margin-top:16px;display:flex;flex-direction:column;gap:3px;padding:12px 16px;border-radius:14px;background:rgba(255,255,255,.75);border:1px solid rgba(160,176,206,.35)}
.lt span{font-size:15px;color:var(--ink-3);font-weight:700}
.lt b{font-size:19px;line-height:1.45;font-weight:700;color:var(--ink);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.lt em{font-style:normal;font-family:var(--mono);font-size:15px;color:var(--ink-3)}
.ghm{margin-left:auto;width:92px;height:80px;margin-top:-10px;margin-bottom:-10px}
`;
  const body = `
<div class="stage">
  <div class="top in" style="${delay(0)}">
    <div><h1>Git 与 GitHub</h1><div class="sub">本地提交记录、公开仓库地址、最新 commit 一一对应（以下都是本机 git 的真实输出）</div></div>
  </div>
  <div class="main">${terminal}${ghCard}</div>
</div>`;
  return doc('Git 与 GitHub', css, body);
}

/* ---------------- 4. 通用条目页 ---------------- */
export function listSlide(opts = {}) {
  const items = (opts.items || []).map((it) => Array.isArray(it) ? { head: it[0], body: it[1], tag: it[2] } : { head: it.head, body: it.body, tag: it.tag });
  const two = items.length > 4;
  const rows = two ? Math.ceil(items.length / 2) : Math.max(1, items.length);
  const big = rows <= 3;
  const mascot = safeImg(opts.mascot, 'tt-hello');
  const css = `
.stage{display:flex;flex-direction:column;padding:40px 64px 20px}
.head{flex:none;display:flex;align-items:center;gap:28px;height:150px}
.mid{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:center;padding-bottom:20px}
.head .tx{flex:1;min-width:0}
.head h1{margin:12px 0 0;font-size:58px;line-height:1.15;font-weight:800;letter-spacing:.5px}
.head .av{width:176px;height:136px;flex:none;border-radius:30px;background:#fff;box-shadow:var(--shadow);display:grid;place-items:center}
.head .av img{width:156px;height:120px}
.items{display:grid;grid-template-columns:${two ? '1fr 1fr' : '1fr'};grid-auto-rows:minmax(${big ? 150 : 124}px,auto);gap:${big ? 22 : 18}px ${two ? 22 : 0}px}
.it{display:grid;grid-template-columns:${big ? 62 : 52}px 1fr;gap:18px;align-items:center;padding:${big ? '20px 30px' : '14px 24px'};min-height:0;overflow:hidden}
.it .no{display:flex;align-items:center;justify-content:center;width:${big ? 58 : 50}px;height:${big ? 58 : 50}px;border-radius:16px;background:var(--blue-soft);color:var(--blue-ink);font-size:${big ? 28 : 24}px;font-weight:800}
.it .tx{min-width:0}
.it h3{display:flex;align-items:center;gap:12px;margin:0;font-size:${big ? 32 : 27}px;line-height:1.3;font-weight:800}
.it h3 span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.it .tag{flex:none;margin-left:auto;font-style:normal;display:inline-flex;align-items:center;height:32px;padding:0 14px;border-radius:999px;background:var(--green-soft);color:var(--green);font-size:17px;font-weight:800;white-space:nowrap}
.it p{margin:6px 0 0;font-size:${big ? 24 : 21}px;line-height:1.5;color:var(--ink-2);display:-webkit-box;-webkit-line-clamp:${big ? 3 : 2};-webkit-box-orient:vertical;overflow:hidden}
.it p code{font-size:.9em;color:var(--blue-ink);font-weight:700}
.foot{display:flex;align-items:center;gap:12px;margin-top:22px;font-size:21px;color:var(--ink-3);font-weight:600}
.foot::before{content:"";width:10px;height:10px;border-radius:50%;background:var(--blue);flex:none}
`;
  const body = `
<div class="stage">
  <div class="head in" style="${delay(0)}">
    <div class="tx">${opts.kicker ? `<span class="kick">${esc(opts.kicker)}</span>` : ''}<h1>${esc(opts.title || '')}</h1></div>
    <div class="av pop" style="${delay(2)}"><img class="mascot" src="/assets/img/${mascot}.png" alt=""></div>
  </div>
  <div class="mid">
  <div class="items" id="items">${items.map((it, i) => `
    <div class="card it in" id="item-${i}" style="${delay(i, 0.07, 0.18)}">
      <div class="no">${i + 1}</div>
      <div class="tx"><h3><span>${esc(it.head)}</span>${it.tag ? `<em class="tag">${esc(it.tag)}</em>` : ''}</h3>${it.body ? `<p>${esc(it.body)}</p>` : ''}</div>
    </div>`).join('')}
  </div>
  ${opts.foot ? `<div class="foot in" id="foot" style="${delay(items.length, 0.07, 0.2)}">${esc(opts.foot)}</div>` : ''}
  </div>
</div>`;
  return doc(opts.title || '豚豚互助', css, body);
}
