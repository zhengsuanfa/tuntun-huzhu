// 录屏舞台：真实 Chrome 打开真实页面（真实服务端、真实模型），CDP 逐帧录屏，叠加字幕、光标、点击波纹、镜头推拉，
// 按分句配音排时间轴，最后交给 compose.swift 合成 MP4。舞台和幻灯片走同源的虚拟地址 /__video/*，不改动作品本身。
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const W = 1920;
export const H = 1080;
export const CAP_H = 120; // 底部字幕条占用的高度，镜头取景时避开
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const STAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>录屏舞台</title><style>
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#E3ECFE}
body{font-family:"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei",system-ui,sans-serif}
.cam{position:absolute;left:0;top:0;width:${W}px;height:${H}px;transform-origin:0 0;opacity:0;visibility:hidden;
  transition:transform var(--zt,1000ms) cubic-bezier(.22,1,.36,1),opacity .7s ease,visibility 0s linear .7s}
.cam.on{opacity:1;visibility:visible;transition:transform var(--zt,1000ms) cubic-bezier(.22,1,.36,1),opacity .7s ease,visibility 0s}
.cam iframe{display:block;width:${W}px;height:${H}px;border:0;background:transparent}
#cap{position:absolute;left:50%;bottom:14px;transform:translate(-50%,8px);max-width:1680px;min-width:480px;box-sizing:border-box;
  padding:10px 34px 13px;border-radius:20px;background:rgba(18,22,40,.82);color:#fff;text-align:center;opacity:0;
  transition:opacity .25s ease,transform .25s ease;box-shadow:0 10px 30px rgba(10,20,50,.25);pointer-events:none;z-index:20}
#cap.on{opacity:1;transform:translate(-50%,0)}
#cap b{display:block;font-size:19px;font-weight:600;color:#9EC1FF;letter-spacing:1px;margin-bottom:3px}
#cap b:empty{display:none}
#cap span{display:block;font-size:31px;line-height:1.42;font-weight:500;letter-spacing:.4px}
#cursor{position:absolute;left:0;top:0;width:34px;height:34px;z-index:30;pointer-events:none;opacity:0;
  transition:transform .7s cubic-bezier(.22,1,.36,1),opacity .3s;filter:drop-shadow(0 2px 4px rgba(0,0,0,.35))}
#cursor.on{opacity:1}
#tap{position:absolute;left:0;top:0;width:60px;height:60px;margin:-30px 0 0 -30px;border-radius:50%;background:rgba(47,120,250,.32);
  border:3px solid rgba(47,120,250,.95);z-index:29;pointer-events:none;opacity:0}
#tap.go{animation:tap .6s ease-out}
@keyframes tap{0%{opacity:.95;transform:scale(.3)}100%{opacity:0;transform:scale(1.45)}}
#ring{position:absolute;left:0;top:0;width:0;height:0;z-index:25;pointer-events:none;border:4px solid #FF8A1F;border-radius:16px;
  box-shadow:0 0 0 8px rgba(255,138,31,.22);opacity:0;transition:opacity .35s,left .5s,top .5s,width .5s,height .5s}
#ring.on{opacity:1}
#score{position:absolute;left:50%;top:18px;transform:translate(-50%,-90px);z-index:26;pointer-events:none;display:flex;align-items:center;gap:14px;
  padding:12px 28px 12px 14px;border-radius:999px;background:linear-gradient(135deg,#FF9A3C,#FF6A2B);color:#fff;font-size:27px;font-weight:600;
  box-shadow:0 12px 30px rgba(255,106,43,.35);transition:transform .55s cubic-bezier(.22,1.3,.36,1),opacity .4s;opacity:0;white-space:nowrap}
#score.on{transform:translate(-50%,0);opacity:1}
#score i{font-style:normal;font-size:20px;background:rgba(255,255,255,.95);color:#FF6A2B;border-radius:999px;padding:5px 14px;letter-spacing:1px}
#score em{font-style:normal;font-size:22px;opacity:.92;margin-left:2px}
</style></head><body>
<div class="cam" id="camA"><iframe id="a" name="a"></iframe></div>
<div class="cam" id="camB"><iframe id="b" name="b"></iframe></div>
<div class="cam" id="camC"><iframe id="c" name="c"></iframe></div>
<div id="ring"></div><div id="tap"></div>
<svg id="cursor" viewBox="0 0 34 34"><path d="M4 3 L4 27 L10.5 21 L15 30.5 L19.5 28.6 L15 19.4 L24 19.4 Z" fill="#fff" stroke="#15172A" stroke-width="2" stroke-linejoin="round"/></svg>
<div id="cap"><b></b><span></span></div>
<div id="score"><i>评分点</i><span></span><em></em></div>
<script>
var $ = function (id) { return document.getElementById(id); }, cx = ${W / 2}, cy = ${H / 2};
window.V = {
  load: function (id, url) { return new Promise(function (res) { var f = $(id); f.onload = function () { res(true); }; f.src = url; }); },
  show: function (id) { ['a', 'b', 'c'].forEach(function (k) { $('cam' + k.toUpperCase()).classList.toggle('on', k === id); }); },
  cam: function (id, s, tx, ty, ms) { var c = $('cam' + id.toUpperCase()); c.style.setProperty('--zt', ms + 'ms'); c.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + s + ')'; },
  cursor: function (x, y, on) { cx = x; cy = y; var c = $('cursor'); c.style.transform = 'translate(' + (x - 4) + 'px,' + (y - 3) + 'px)'; c.classList.toggle('on', on !== false); },
  tap: function () { var t = $('tap'); t.style.left = cx + 'px'; t.style.top = cy + 'px'; t.classList.remove('go'); void t.offsetWidth; t.classList.add('go'); },
  ring: function (x, y, w, h) { var r = $('ring'); if (w == null) { r.classList.remove('on'); return; } var p = 8; r.style.left = (x - p) + 'px'; r.style.top = (y - p) + 'px'; r.style.width = (w + 2 * p - 8) + 'px'; r.style.height = (h + 2 * p - 8) + 'px'; r.classList.add('on'); },
  chap: function (t) { $('cap').querySelector('b').textContent = t || ''; },
  score: function (t, pts) { var s = $('score'); if (!t) { s.classList.remove('on'); return; } s.querySelector('span').textContent = t; s.querySelector('em').textContent = pts ? pts + ' 分' : ''; s.classList.add('on'); },
  say: function (t) { var c = $('cap'); if (t) { c.querySelector('span').textContent = t; c.classList.add('on'); } else c.classList.remove('on'); }
};
</script></body></html>`;

function ensureCompose(workDir) {
  const src = path.join(ROOT, 'scripts', 'video', 'compose.swift');
  const bin = path.join(workDir, 'compose');
  if (!fs.existsSync(bin) || fs.statSync(bin).mtimeMs < fs.statSync(src).mtimeMs) {
    console.log('编译合成工具 compose.swift …');
    execFileSync('swiftc', ['-O', src, '-o', bin], { stdio: ['ignore', 'ignore', 'inherit'] });
  }
  return bin;
}

// 录制位：整台电脑同时最多 N 个录制在跑，跨项目、跨会话共用；进程退出（含崩溃）自动让位。
// N 取 VIDEO_SLOTS 环境变量，否则读共享文件 $TMPDIR/video-record-slots/max（可随时改，排队中的进程会跟着变），默认 3。
// 优先级：共享文件 $TMPDIR/video-record-slots/priority 每行「序号 路径片段」，按项目根目录路径匹配，序号小的先录；
// 排队时登记 wait-<pid>.json，有空位时只有排在前面的人都轮到了才轮到自己（同级先到先得）。VIDEO_PRIORITY 可直接指定序号。
const SLOT_DIR = path.join(os.tmpdir(), 'video-record-slots');
function pidAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
function myRank() {
  const env = Number(process.env.VIDEO_PRIORITY);
  if (env) return env;
  let lines = [];
  try { lines = fs.readFileSync(path.join(SLOT_DIR, 'priority'), 'utf8').split('\n'); } catch {}
  const where = [ROOT, process.cwd()].join('\n');
  for (const l of lines) {
    const m = l.trim().match(/^(\d+)\s+(.+)$/);
    if (m && where.includes(m[2].trim())) return Number(m[1]);
  }
  return 99;
}
export async function acquireSlot(label) {
  fs.mkdirSync(SLOT_DIR, { recursive: true });
  const maxSlots = () => { let n = Number(process.env.VIDEO_SLOTS); if (!n) { try { n = Number(fs.readFileSync(path.join(SLOT_DIR, 'max'), 'utf8').trim()); } catch {} } return Math.max(1, Math.min(8, n || 3)); };
  const rank = myRank();
  const at = Date.now();
  const waitFile = path.join(SLOT_DIR, `wait-${process.pid}-${at}.json`);
  fs.writeFileSync(waitFile, JSON.stringify({ pid: process.pid, label, rank, at }));
  const unwait = () => fs.rmSync(waitFile, { force: true });
  process.once('exit', unwait);
  let told = false;
  for (;;) {
    const slots = maxSlots();
    const names = fs.readdirSync(SLOT_DIR);
    // 清掉已退出进程的占位和登记
    for (const n of names) {
      const f = path.join(SLOT_DIR, n);
      if (n.startsWith('slot-')) {
        const o = readJson(path.join(f, 'owner.json'));
        let stale = false;
        if (o) stale = !pidAlive(o.pid);
        else { try { stale = Date.now() - fs.statSync(f).mtimeMs > 60_000; } catch {} }
        if (stale) fs.rmSync(f, { recursive: true, force: true });
      } else if (n.startsWith('wait-')) {
        const o = readJson(f);
        if (o && !pidAlive(o.pid)) fs.rmSync(f, { force: true });
      }
    }
    const busy = [];
    for (let i = 1; i <= slots; i++) if (fs.existsSync(path.join(SLOT_DIR, 'slot-' + i))) busy.push(i);
    const ahead = fs.readdirSync(SLOT_DIR).filter((n) => n.startsWith('wait-')).map((n) => readJson(path.join(SLOT_DIR, n)))
      .filter((o) => o && o.pid !== process.pid && (o.rank < rank || (o.rank === rank && o.at < at))).length;
    if (slots - busy.length > ahead) {
      for (let i = 1; i <= slots; i++) {
        const d = path.join(SLOT_DIR, 'slot-' + i);
        try {
          fs.mkdirSync(d);
          fs.writeFileSync(path.join(d, 'owner.json'), JSON.stringify({ pid: process.pid, label, rank, at: new Date().toISOString() }));
          unwait();
          const release = () => fs.rmSync(d, { recursive: true, force: true });
          process.once('exit', release);
          return release;
        } catch (e) { if (e.code !== 'EEXIST') throw e; }
      }
    }
    if (!told) {
      const who = busy.map((i) => (readJson(path.join(SLOT_DIR, 'slot-' + i, 'owner.json')) || {}).label || 'slot-' + i);
      console.log(`录制位已满（同时最多 ${slots} 个：${who.join('、')}），优先级 ${rank}，前面还有 ${ahead} 个在等，排队中…`);
      told = true;
    }
    if (Date.now() - at > 4 * 3600_000) { unwait(); throw new Error('排队等录制位超过 4 小时，放弃'); }
    await sleep(3000);
  }
}

export async function openStudio({ base, workDir, tts, slides = {}, headless = true, unframe = [], label = path.basename(workDir) }) {
  const releaseSlot = await acquireSlot(label);
  const frameDir = path.join(workDir, 'frames');
  fs.rmSync(frameDir, { recursive: true, force: true });
  fs.mkdirSync(frameDir, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless, args: ['--hide-scrollbars', '--force-color-profile=srgb'] });
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(m.text()); });
  await ctx.route(base + '/__video/**', (route) => {
    const name = new URL(route.request().url()).pathname.replace(/^\/__video\//, '').replace(/\.html$/, '');
    if (name === 'stage') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: STAGE });
    if (slides[name]) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: slides[name] });
    return route.fulfill({ status: 404, body: 'no such slide: ' + name });
  });
  // 公开网页（如 GitHub 仓库页）默认禁止被 iframe 嵌入；录屏时只对文档请求去掉这两个响应头，页面内容原样不动
  for (const pat of unframe) {
    await ctx.route(pat, async (route) => {
      if (route.request().resourceType() !== 'document') return route.continue();
      const r = await route.fetch();
      const headers = Object.assign({}, r.headers());
      delete headers['x-frame-options']; delete headers['content-security-policy'];
      return route.fulfill({ response: r, headers });
    });
  }
  await page.goto(base + '/__video/stage.html', { waitUntil: 'load' });

  // 录屏：画面有变化才出帧；时间戳用帧自带的交换时间（与本机时钟差太多时退回到收到的时间）
  const frames = [];
  const cdp = await ctx.newCDPSession(page);
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    const now = Date.now() / 1000;
    let t = metadata && metadata.timestamp;
    if (!t || Math.abs(t - now) > 5) t = now;
    const file = path.join(frameDir, String(frames.length + 1).padStart(6, '0') + '.jpg');
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    frames.push({ file, t });
  });

  const ID = { s: 1, tx: 0, ty: 0 };
  const FIT = { s: (H - CAP_H) / H, tx: (W - W * (H - CAP_H) / H) / 2, ty: 0 };
  const baseCam = { a: ID, b: ID, c: ID };
  const camState = { a: ID, b: ID, c: ID };
  let active = null;
  const cues = [];
  let chain = Promise.resolve();
  let live = 0;
  let recording = false;
  let tEnd = 0;
  const V = (fn, ...args) => page.evaluate(([f, a]) => window.V[f].apply(null, a), [fn, args]);

  const api = {
    page, errors, cues, frames,
    get active() { return active; },
    async start() {
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
      recording = true;
      await V('cursor', W / 2, H / 2, false);
    },
    // 把页面装进 a / b 两块幕布之一；show=true 时淡入切换
    async load(id, url) { await V('load', id, url.startsWith('http') ? url : base + url); return api.frameOf(id); },
    async show(id) { active = id; await V('show', id); await sleep(800); },
    async scene(id, url, { fit = false } = {}) { await api.load(id, url); await api.fit(id, fit, 0); await api.show(id); return api.frameOf(id); },
    // fit=true：整页缩小到字幕条上方（两侧留白），页面底部的按钮不会被字幕挡住
    async fit(id, on = true, ms = 0) { baseCam[id] = on ? FIT : ID; camState[id] = baseCam[id]; const c = baseCam[id]; await V('cam', id, c.s, c.tx, c.ty, ms); if (ms) await sleep(ms + 120); },
    async frameOf(id) { const el = await page.$('#' + id); return el.contentFrame(); },
    // 镜头：box 是幕布内坐标（等于页面坐标，镜头为 1 倍时）；自动避开底部字幕条
    async zoom(box, { scale, ms = 1100, anchorY } = {}) {
      const availH = H - CAP_H;
      let s = scale || Math.min(W / box.w, availH / box.h) * 0.94;
      s = Math.max(baseCam[active].s, Math.min(s, 2.6));
      const cxs = box.x + box.w / 2, cys = box.y + box.h / 2;
      let tx = W / 2 - cxs * s, ty = (anchorY != null ? anchorY : availH / 2) - cys * s;
      // 页面比画面宽/高时夹在边界内；页面底部最多抬到字幕条上沿，不被字幕挡住
      tx = W * s >= W ? Math.min(0, Math.max(W - W * s, tx)) : (W - W * s) / 2;
      ty = H * s >= availH ? Math.min(0, Math.max(availH - H * s, ty)) : (availH - H * s) / 2;
      camState[active] = { s, tx, ty };
      await V('cam', active, s, tx, ty, ms);
      await sleep(ms + 120);
    },
    async unzoom(ms = 1000) { const c = baseCam[active]; camState[active] = c; await V('cam', active, c.s, c.tx, c.ty, ms); await sleep(ms + 120); },
    // 评分点徽标：顶部弹出，ms 后自动收起（0 = 一直显示，score('') 收起）
    async score(text, pts, ms = 4200) { await V('score', text, pts || 0); if (text && ms) setTimeout(() => V('score', '').catch(() => {}), ms); },
    // 把一个元素在幕布内的位置换算出来（逐层加上 iframe 的偏移，镜头倍数不算在内）
    async sceneBox(loc) {
      const handle = await loc.elementHandle({ timeout: 30000 });
      let r = await handle.evaluate((e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
      let f = (await handle.ownerFrame());
      while (f && f.parentFrame() && f.parentFrame() !== page.mainFrame()) {
        const fe = await f.frameElement();
        const o = await fe.evaluate((e) => { const b = e.getBoundingClientRect(); return { x: b.x + e.clientLeft, y: b.y + e.clientTop, k: b.width / (e.offsetWidth || b.width) }; });
        r = { x: o.x + r.x * o.k, y: o.y + r.y * o.k, w: r.w * o.k, h: r.h * o.k };
        f = f.parentFrame();
      }
      return r;
    },
    // 幕布坐标 → 屏幕坐标（乘上当前镜头）
    toScreen(r) { const c = camState[active] || { s: 1, tx: 0, ty: 0 }; return { x: c.tx + r.x * c.s, y: c.ty + r.y * c.s, w: r.w * c.s, h: r.h * c.s }; },
    async pointAt(loc, { pause = 380 } = {}) {
      await loc.waitFor({ state: 'visible', timeout: 60000 });
      await loc.scrollIntoViewIfNeeded().catch(() => {});
      const r = api.toScreen(await api.sceneBox(loc));
      await V('cursor', Math.round(r.x + r.w / 2), Math.round(r.y + r.h / 2), true);
      await sleep(720 + pause);
      return r;
    },
    async click(loc, opts = {}) { await api.pointAt(loc, opts); await V('tap'); await loc.click({ timeout: 15000 }); await sleep(opts.after == null ? 450 : opts.after); },
    async type(loc, text, { delay = 95 } = {}) { await api.click(loc, { after: 150 }); await loc.pressSequentially(text, { delay }); await sleep(350); },
    async ring(loc, { ms = 0 } = {}) {
      const r = api.toScreen(await api.sceneBox(loc));
      await V('ring', Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h));
      if (ms) { await sleep(ms); await V('ring'); }
    },
    async unring() { await V('ring'); },
    async hideCursor() { await page.evaluate(() => document.getElementById('cursor').classList.remove('on')); },
    async chapter(t) { await V('chap', t); },
    // 分句配音：排在上一句之后播放；返回这句播完的 Promise（动作可以和讲解同时进行）
    say(line, { gap = 260 } = {}) {
      const clip = tts.get(line);
      live++;
      chain = chain.then(async () => {
        const t = Date.now() / 1000;
        cues.push({ file: clip.file, t, dur: clip.dur, text: clip.show });
        await V('say', clip.show).catch(() => {});
        await sleep(clip.dur * 1000 + gap);
        live--;
        if (live === 0) setTimeout(() => { if (live === 0) V('say', '').catch(() => {}); }, 650);
      });
      return chain;
    },
    sayAll(lines, opts) { let p; for (const l of lines) p = api.say(l, opts); return p; },
    idle() { return chain; },
    async stop() {
      if (!recording) return;
      await chain;
      await sleep(900);
      tEnd = Date.now() / 1000;
      if (recording) await cdp.send('Page.stopScreencast');
      recording = false;
      await sleep(300);
    },
    // 生成合成任务并调用 compose；返回 { out, t0, cues }
    compose(out) {
      if (!frames.length) throw new Error('没有录到画面');
      const t0 = frames[0].t;
      const job = {
        width: W, height: H, fps: 30, end: Math.max(tEnd, ...cues.map((c) => c.t + c.dur)) - t0 + 0.5,
        frames: frames.map((f) => ({ file: f.file, t: f.t - t0 })),
        audio: cues.map((c) => ({ file: c.file, t: Math.max(0, c.t - t0) })),
        tmp: path.join(workDir, 'video-only.mov'), out
      };
      fs.mkdirSync(path.dirname(out), { recursive: true });
      const jobFile = path.join(workDir, 'job.json');
      fs.writeFileSync(jobFile, JSON.stringify(job));
      execFileSync(ensureCompose(workDir), [jobFile], { stdio: 'inherit' });
      return { out, t0, cues: cues.map((c) => ({ t: c.t - t0, dur: c.dur, text: c.text })) };
    },
    async close() { await browser.close().catch(() => {}); releaseSlot(); }
  };
  return api;
}

export function probe(workDir, file) { return execFileSync(ensureCompose(workDir), ['--probe', file], { encoding: 'utf8' }).trim(); }
// 每次抽帧前清空目录，免得上一次录制的缩略图混进来
export function thumbs(workDir, file, dir, secs) { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); return execFileSync(ensureCompose(workDir), ['--thumbs', file, dir, secs.map((s) => s.toFixed(1)).join(',')], { encoding: 'utf8' }).trim().split('\n'); }
