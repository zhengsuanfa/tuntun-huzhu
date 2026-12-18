// 生成高保真原型页：prototype/index.html（对照模式）与 prototype/figma.html（内联资源，供 html_to_figma 导入）
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
delete require.cache[require.resolve('../prototype/screens.js')];
const { screens } = require('../prototype/screens.js');
const css = fs.readFileSync(path.join(root, 'src/styles/tt.css'), 'utf8');
const extra = `
body{background:#C9D3E6;padding:24px;font-family:var(--font)}
.wrap{display:flex;flex-wrap:wrap;gap:28px}
.pair{display:grid;grid-template-columns:auto auto auto;gap:12px;align-items:start}
.pair h4{grid-column:1/-1;margin:0;font-size:14px;color:#334}
.ref{width:362px;border-radius:22px;display:block}
.diff{position:relative;width:362px;height:795px;border-radius:22px;overflow:hidden}
.diff .ref{position:absolute;inset:0;width:100%;height:auto}
.diff .scr{position:absolute;inset:0;mix-blend-mode:difference}
.loc-ic{width:16px;height:16px;color:#2F78FA}.loc-chev{width:16px;height:16px}.mini{width:14px;height:14px}.big-refund{width:44px;height:44px;stroke-width:2}
`;
const mode = process.argv[2] || 'compare';
let html;
if (mode === 'figma') {
  const inline = (s) => s.replace(/\.\.\/assets\/img\/([\w-]+)\.png/g, (_, n) => 'data:image/png;base64,' + fs.readFileSync(path.join(root, 'assets/img', n + '.png')).toString('base64'));
  html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>豚豚 · 高保真原型</title><style>${css}${extra}body{background:#D8E0F0}.wrap{gap:60px}</style></head><body><div class="wrap">${screens.map(s => `<section class="scr" data-name="${s.name}">${inline(s.html)}</section>`).join('')}</div></body></html>`;
  fs.writeFileSync(path.join(root, 'prototype/figma.html'), html);
} else {
  html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>豚豚 · 高保真原型对照</title><link rel="stylesheet" href="../src/styles/tt.css"><style>${extra}</style></head><body><div class="wrap">${screens.map(s => `<div class="pair" id="p${s.id}"><h4>${s.name} · 原型 / Figma 原图 / 差异叠加</h4><section class="scr">${s.html}</section><img class="ref" src="ref/${s.id}.png"><div class="diff"><img class="ref" src="ref/${s.id}.png"><section class="scr">${s.html}</section></div></div>`).join('')}</div></body></html>`;
  fs.writeFileSync(path.join(root, 'prototype/index.html'), html);
}
console.log('built', mode, screens.length, 'screens', Math.round(html.length / 1024) + 'KB');
