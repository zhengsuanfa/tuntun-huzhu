// 生成 docs/16-persona/日记样例/：3 篇示例日记的 Markdown（TTDiary.toText）+ 3 张分享图 PNG（浏览器 canvas 导出）
// 运行：先启动本地静态服务（scripts/start.sh，默认 http://127.0.0.1:8620），再执行
//   node docs/16-persona/gen-samples.mjs [--base http://127.0.0.1:8620]
// 只访问本机地址；分享图由页面里的 TTDiary.drawShareCard 绘制后导出 dataURL，再写到本地文件，不上传任何内容。
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const require = createRequire(import.meta.url);
const D = require(join(root, 'src/core/diary.js'));
const out = join(here, '日记样例');
mkdirSync(out, { recursive: true });
const args = process.argv.slice(2);
const i = args.indexOf('--base');
const base = i >= 0 ? args[i + 1] : 'http://127.0.0.1:8620';

const diaries = D.samples();
diaries.forEach((d, k) => {
  const meta = D.SAMPLE_META[k];
  const v = D.verify(d, D.SAMPLES[k]);
  const md = D.toText(d) + '\n## 核对结果（verify）\n\n' + v.checks.map((c) => `- [${c.ok ? 'x' : ' '}] ${c.label}：${c.detail}`).join('\n') +
    `\n\n共 ${v.passed}/${v.total} 项通过。原始协商记录见 \`TTDiary.SAMPLES[${k}]\`（${D.SAMPLES[k].length} 条 tuntun-a2a/1.0 消息）。\n`;
  writeFileSync(join(out, meta.file + '.md'), md);
  console.log('md ', meta.file, v.passed + '/' + v.total);
});

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await page.goto(base + '/index.html#/diary', { waitUntil: 'load' });
await page.waitForFunction(() => window.TTDiary && window.TTDiary.drawShareCard);
for (let k = 0; k < diaries.length; k++) {
  const url = await page.evaluate(async (k) => {
    const D = window.TTDiary, d = D.samples()[k], cv = document.createElement('canvas');
    await D.drawShareCard(cv, d, { scale: 2 });
    return cv.toDataURL('image/png');
  }, k);
  const file = join(out, D.SAMPLE_META[k].file + '-分享图.png');
  writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
  console.log('png', file);
}
await browser.close();
