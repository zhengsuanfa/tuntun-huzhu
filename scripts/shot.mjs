// 截图工具：node scripts/shot.mjs <hash路由> <输出.png> [--base http://127.0.0.1:8620] [--as lin] [--wait 600] [--full]
// 例：node scripts/shot.mjs '#/credit' /tmp/credit.png
// 以 390×844（2x）手机视口打开 index.html，等待渲染后截取小程序容器（.app）。
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const route = args[0] || '#/campus';
const out = args[1] || 'shot.png';
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const base = opt('base', process.env.TT_BASE || 'http://127.0.0.1:8620');
const as = opt('as', '');
const wait = Number(opt('wait', 700));
const full = args.includes('--full');
const clicks = (opt('click', '') || '').split('|').filter(Boolean); // 依次点击的 CSS 选择器

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
// 单机（静态服务器）模式下 /api/a2a/health 探测返回 404 是预期行为，不算页面错误
page.on('console', (m) => { if (m.type() !== 'error') return; const u = (m.location() || {}).url || ''; if (/\/api\/a2a\/health/.test(u)) return; errors.push(m.text() + (u ? ' @ ' + u : '')); });
await page.goto(base + '/index.html' + (as ? '?as=' + as : '') + route, { waitUntil: 'load' });
await page.waitForTimeout(wait);
for (const sel of clicks) { await page.click(sel); await page.waitForTimeout(wait); }
const el = await page.$('#app');
if (full) {
  await page.evaluate(() => { const m = document.getElementById('main'); const a = document.getElementById('app'); a.style.height = 'auto'; m.style.overflow = 'visible'; });
}
await (el || page).screenshot({ path: out });
await browser.close();
if (errors.length) { console.error('页面错误：\n' + errors.join('\n')); process.exitCode = 1; }
else console.log('ok ' + out);
