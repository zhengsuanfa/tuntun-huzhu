// 一键自测：逐个跑单测 → #11 三手机 E2E → #13 验收数值 → 红线扫描 → SAIG 状态，写出 docs/自测记录.md
// 用法：node scripts/selftest.mjs            （E2E 需要本机 Chrome；加 --no-e2e 跳过浏览器部分）
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const args = new Set(process.argv.slice(2));
const run = (cmd, argv, opts = {}) => {
  const t = Date.now();
  const r = spawnSync(cmd, argv, { cwd: ROOT, encoding: 'utf8', timeout: opts.timeout || 300000, env: Object.assign({}, process.env, opts.env || {}) });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), ms: Date.now() - t };
};
const md = [];
const p = (s = '') => md.push(s);
let allOk = true;

const stamp = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
p('# 自测记录（#11–#16 豚豚互助）');
p();
p(`> 由 \`node scripts/selftest.mjs\` 自动生成 · ${stamp}（北京时间） · Node ${process.version} · ${process.platform}`);
p('> 虚拟积分沙盒 · 无真实资金 · 全部虚构身份');
p();

/* 1. 单测 */
const LABEL = {
  'a2a.test.js': '#11 A2A 引擎（全流程、owner_ok、预筛、扩圈、超时、争议、协议校验、文档覆盖）',
  'a2a-server.test.js': '#11 服务端总线（SSE、按主人过滤、同源校验、密钥不外泄）',
  'parse.test.js': '#11 一句话 → 任务卡',
  'privacy.test.js': '#12 授权与隐私（套话零泄露、先问主人、防骚扰）',
  'escrow.test.js': '#13 担保结算（冻结/放款/超时退回/争议、对账、限额）',
  'credit.test.js': '#14 互评与信用（公开规则复算、刷分识别）',
  'matching.test.js': '#15 需求匹配（每轮 ≤3、扩圈、理由、十单压测）',
  'persona.test.js': '#16 豚豚性格（三种性格说话一致）',
  'diary.test.js': '#16 豚豚日记（与协商记录一致、分享图）',
  'server.test.js': 'SAIG 接入：服务端路由（模拟上游）',
  'platform.test.js': '平台：SQLite 持久化与重启恢复、账号会话、防冒充、上线模式、#13 服务端记账、管理后台',
  'saig.test.js': 'SAIG 接入：配置、错误分类、并发与重试',
};
p('## 1. 单元与集成测试（node --test）');
p();
p('| 测试文件 | 覆盖 | 通过 | 失败 | 用时 |');
p('|---|---|---|---|---|');
let tp = 0, tf = 0;
for (const f of fs.readdirSync(path.join(ROOT, 'tests')).filter((x) => x.endsWith('.test.js')).sort()) {
  const r = run(process.execPath, ['--test', 'tests/' + f]);
  const pass = +((r.out.match(/^# pass (\d+)/m) || [])[1] || 0);
  const fail = +((r.out.match(/^# fail (\d+)/m) || [])[1] || (r.code ? 1 : 0));
  tp += pass; tf += fail; if (fail || r.code) allOk = false;
  p(`| \`${f}\` | ${LABEL[f] || ''} | ${pass} | ${fail} | ${(r.ms / 1000).toFixed(1)}s |`);
}
p(`| **合计** | | **${tp}** | **${tf}** | |`);
p();

/* 2. #11 E2E */
p('## 2. #11 三部手机端到端（scripts/e2e.mjs）');
p();
if (args.has('--no-e2e')) p('本次跳过（--no-e2e）。');
else {
  const r = run(process.execPath, ['scripts/e2e.mjs'], { timeout: 240000 });
  if (r.code) allOk = false;
  p('进程内启动服务 + 3 个无头 Chrome 手机（小禾 / 林同学 / 陈同学），真实点击走完一单：');
  p();
  p('```');
  p(r.out.split('\n').filter((l) => /^[✓✗]|^E2E/.test(l.trim())).join('\n') || r.out.slice(-1500));
  p('```');
}
p();

/* 3. #13 验收数值 */
p('## 3. #13 担保结算验收数值（docs/13-escrow/acceptance.js）');
p();
if (fs.existsSync(path.join(ROOT, 'docs/13-escrow/acceptance.js'))) {
  const r = run(process.execPath, ['docs/13-escrow/acceptance.js']);
  if (r.code) allOk = false;
  p('```');
  p(r.out.trim());
  p('```');
  p('真实浏览器点击 + 真实等待超时的版本：`node docs/13-escrow/e2e.mjs`，结果见 `docs/13-escrow/e2e-report.json`。');
} else p('（缺少 acceptance.js）');
p();

/* 4. 各题专项报告 */
p('## 4. 各题专项报告');
p();
const reports = [
  ['#12', 'docs/12-privacy/套话测试记录.md', '套话测试逐条记录（零泄露）'],
  ['#13', 'docs/13-escrow/e2e-report.json', '担保结算浏览器验收报告'],
  ['#14', 'docs/14-credit/刷分识别报告.md', '200+ 单模拟与刷分识别'],
  ['#15', 'docs/15-match/压测记录.md', '十单压测与平均轮数'],
  ['#16', 'docs/16-persona/README.md', '三种性格与日记样例'],
];
for (const [t, f, d] of reports) p(`- ${t} ${d}：${fs.existsSync(path.join(ROOT, f)) ? '[`' + f + '`](' + path.relative('docs', f) + ')' : '（未找到 ' + f + '）'}`);
p();

/* 5. 红线与交付物扫描 */
p('## 5. 红线与交付物扫描');
p();
const walk = (dir, out = []) => {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    if (['node_modules', '.git', 'evidence', 'tmp', 'ref', 'data'].includes(e.name)) continue;
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) walk(rel, out); else out.push(rel);
  }
  return out;
};
const files = walk('.').map((f) => f.replace(/^\.\//, ''));
const textFiles = files.filter((f) => /\.(js|mjs|json|md|html|css|svg|sh|example)$/.test(f) && f !== 'scripts/selftest.mjs' && f !== 'scripts/pack.sh');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const scan = (re, list) => list.filter((f) => re.test(read(f)));
const checks = [];
const check = (ok, what, detail) => { checks.push([ok, what, detail]); if (!ok) allOk = false; };
const uiFiles = textFiles.filter((f) => /^(src\/|index\.html|demo\.html|admin\.html|guide\.html|architecture\.html)/.test(f));
// 只识别用户输入里的 ¥ 的正则（如「¥15」→ 提示改用积分）不算展示
const yen = uiFiles.filter((f) => read(f).split('\n').some((l) => /[¥￥]/.test(l) && !/\/\(.*[¥￥].*\)\/\.test\(/.test(l)));
check(!yen.length, '界面与引擎不展示 ¥ 符号（识别用户输入的正则除外）', yen.join('、'));
check(!scan(/收款码图片|wx\.requestPayment|alipay|stripe\.com/i, uiFiles).length, '没有接入任何真实支付 / 收款码', '');
const secretRe = /(sk-[A-Za-z0-9_\-]{16,}|Bearer\s+[A-Za-z0-9_\-\.]{20,}|SAIG_API_KEY\s*=\s*[A-Za-z0-9_\-\.]{16,})/;
const secretHits = scan(secretRe, textFiles.filter((f) => !f.startsWith('tests/')));
check(!secretHits.length, '仓库文件中没有密钥样式字符串（测试用假密钥除外）', secretHits.join('、'));
const envIgnored = /^\.env$/m.test(read('.gitignore'));
check(!files.includes('.env') || envIgnored, '.env 只留在本机（已被 .gitignore 忽略，打包脚本排除并扫描）', files.includes('.env') ? '本机 .env 存放 SAIG Key，不进仓库、不进提交包' : '');
const feHits = scan(/SAIG_API_KEY|llm\.markyin\.com/, textFiles.filter((f) => /^(src\/|index\.html|demo\.html|admin\.html|guide\.html|prototype\/)/.test(f)));
check(!feHits.length, '前端代码不出现密钥变量名或上游地址（只调自家 /api）', feHits.join('、'));
const privRe = /\/Users\/|scratch-workspaces|@gmail\.com/;
const privHits = scan(privRe, textFiles);
check(!privHits.length, '没有本机路径或个人邮箱', privHits.join('、'));
const W = require(path.join(ROOT, 'src/core/world.js'));
const people = W.CLASSMATES || [];
check(people.length >= 20, `虚构同学 ≥20 位（实际 ${people.length}）`, '');
const phones = people.map((x) => (x.private && x.private.phone) || x.phone || '').filter(Boolean);
check(phones.every((t) => /虚构/.test(t)), '所有号码都标明「虚构」', '');
for (const n of ['11', '12', '13', '14', '15', '16']) {
  const d = path.join(ROOT, 'screenshots', n);
  const c = fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.png')).length : 0;
  check(c === 5, `screenshots/${n} 恰好 5 张 PNG（实际 ${c}）`, '');
}
for (const n of ['11-a2a', '12-privacy', '13-escrow', '14-credit', '15-match', '16-persona']) {
  check(fs.existsSync(path.join(ROOT, 'docs', n, '现场演示.md')), `docs/${n}/现场演示.md 存在`, '');
}
p('| 结果 | 检查项 | 说明 |');
p('|---|---|---|');
for (const [ok, what, detail] of checks) p(`| ${ok ? '✅' : '❌'} | ${what} | ${detail || ''} |`);
p();

/* 6. SAIG 真实 API */
p('## 6. SAIG 大模型真实 API');
p();
let configured = false;
try {
  const C = require(path.join(ROOT, 'server/saig/config.js'));
  const env = Object.assign({}, process.env);
  C.loadDotEnv(undefined, env); // 与 npm start 相同：环境变量优先，.env 补充（只读进副本，不影响前面已跑完的测试）
  configured = !!C.getProviderConfig(env).apiKey;
} catch (e) {}
if (configured) {
  const r = run(process.execPath, ['scripts/saig-smoke.js', '--all'], { timeout: 300000 });
  p(r.code === 0 ? '✅ 真实链路冒烟通过（「只回复 SAIG OK」+ 流式 + 看图 + 结构化 + 带图复核）：' : '❌ 真实链路冒烟失败：');
  p();
  p('```');
  p(r.out.replace(secretRe, '***').trim().slice(-2000));
  p('```');
  if (r.code) allOk = false;
} else {
  p('⚠️ **未执行**：当前环境没有 `SAIG_API_KEY`（.env、环境变量和 `SAIG_KEYCHAIN_SERVICE` 指定的钥匙串条目里都没有找到）。');
  p();
  p('已完成的是模拟上游的集成测试（见第 1 节 `server.test.js` / `saig.test.js` / `a2a-server.test.js`）。配好密钥后执行：');
  p();
  p('```bash');
  p('npm run smoke:saig          # 只回复 SAIG OK');
  p('npm run smoke:saig -- --all # 再测流式、图片理解、结构化输出');
  p('```');
}
p();
p(`**总结：${allOk ? '全部通过' : '有未通过项，见上表'}。**`);

fs.writeFileSync(path.join(ROOT, 'docs', '自测记录.md'), md.join('\n') + '\n');
console.log(`已写出 docs/自测记录.md · 单测 ${tp} 通过 / ${tf} 失败 · ${allOk ? '全部通过' : '有未通过项'}`);
process.exit(allOk ? 0 : 1);
