#!/usr/bin/env bash
# 打包 #11–#16 六份提交包到 ../提交包/SAIG-NN-提交包.zip（UTF-8 文件名）
# 每份都含可运行的完整小程序 + 全部文档，只带本题的 5 张截图，并在根目录放「提交说明.md」。
# 不含：node_modules、.env、evidence、tmp、内部开发契约（docs/dev）；Figma 参考图只带原型对照页用到的 12 张。
# 打包后自动扫描：不得出现密钥样式字符串、本机路径、.env 文件。
set -euo pipefail
cd "$(dirname "$0")/.."
python3 - "$@" <<'PY'
import os, re, sys, zipfile, datetime

ROOT = os.getcwd()
OUT = os.path.join(os.path.dirname(ROOT), '提交包')
os.makedirs(OUT, exist_ok=True)

TASKS = {
  '11': ('豚豚帮我找人带饭：A2A 互助单全流程', 'docs/11-a2a', '#/tt（三机演示：/demo.html）',
         ['可运行 demo：≥3 只豚豚在线完成一单（npm start → demo.html；npm run e2e 自动验证）',
          '豚豚↔豚豚 JSON 消息协议文档：docs/11-a2a/A2A消息协议.md（附示例会话.json、TTA2A.validate）',
          '5 分钟现场演示脚本：docs/11-a2a/现场演示.md', '5 张截图：screenshots/11/']),
  '12': ('主人授权和隐私边界', 'docs/12-privacy', '#/privacy',
         ['可运行 demo + 授权设置界面：#/privacy、#/privacy/probe、#/privacy/guard',
          '15+ 条套话测试零泄露记录：docs/12-privacy/套话测试记录.md',
          '5 分钟现场演示脚本：docs/12-privacy/现场演示.md', '5 张截图：screenshots/12/']),
  '13': ('互助单担保结算（沙盒）', 'docs/13-escrow', '#/escrow',
         ['可运行 demo：demo.html?phones=xiaohe,achuan,reviewer&page=/escrow 三机同屏，真实账号 + 平台真实账本（冻结/放款/超时退回/争议转管理员复核、逐单账本、限额配置）',
          '状态流转图：docs/13-escrow/状态流转图.svg', '5 分钟现场演示脚本：docs/13-escrow/现场演示.md',
          '5 张截图：screenshots/13/']),
  '14': ('互评与信用规则', 'docs/14-credit', '#/credit',
         ['可运行 demo：#/credit（≥200 单模拟、互评、完成率与信用分、刷分识别）',
          '信用规则一页说明：docs/14-credit/信用规则一页说明.pdf（可编辑源 .md/.html）',
          '5 分钟现场演示脚本：docs/14-credit/现场演示.md', '5 张截图：screenshots/14/']),
  '15': ('需求匹配', 'docs/15-match', '#/matchlab',
         ['可运行 demo：#/matchlab（排序理由、每轮 ≤3 位、无人接扩大范围、十单压测）',
          '5 分钟现场演示脚本：docs/15-match/现场演示.md', '压测记录：docs/15-match/压测记录.md',
          '5 张截图：screenshots/15/']),
  '16': ('豚豚性格和「豚豚日记」', 'docs/16-persona', '#/persona',
         ['可运行 demo：#/persona、#/diary（3 种性格、协商过程写成日记、一键分享图）',
          '3 篇日记样例：docs/16-persona/', '5 分钟现场演示脚本：docs/16-persona/现场演示.md',
          '5 张截图：screenshots/16/']),
}
only = [a for a in sys.argv[1:] if a in TASKS] or list(TASKS)

COMMON_FILES = ['README.md', 'index.html', 'demo.html', 'guide.html', 'admin.html', 'architecture.html', 'package.json', 'package-lock.json', '.env.example', '.gitignore', '.dockerignore', 'Dockerfile']
COMMON_DIRS = ['assets', 'src', 'server', 'scripts', 'tests', 'prototype', 'docs']
SKIP_DIRS = {'node_modules', 'evidence', 'tmp', '.git', 'dev', '__pycache__', 'data', 'backups'}
PROTO_REFS = set(re.findall(r'ref/([0-9]+\.png)', open(os.path.join(ROOT, 'prototype', 'index.html'), encoding='utf-8').read())) if os.path.exists(os.path.join(ROOT, 'prototype', 'index.html')) else set()
SKIP_FILES = {'.DS_Store', '.env', '.env.local'}
SKIP_EXT = {'.db', '.db-wal', '.db-shm'}
SECRET = re.compile(r'(sk-[A-Za-z0-9_\-]{16,}|Bearer\s+[A-Za-z0-9_\-\.]{20,}|SAIG_API_KEY\s*=\s*[A-Za-z0-9_\-\.]{16,})')
PRIVATE = re.compile(r'(/Users/[^/\s"\']+|/private/tmp/|scratch-workspaces|[A-Za-z0-9._%+-]+@(?:gmail|qq|163|126|outlook|hotmail|icloud)\.com)')
TEXT_EXT = {'.js', '.mjs', '.json', '.md', '.html', '.css', '.svg', '.sh', '.txt', '.example', ''}

def walk(rel):
  base = os.path.join(ROOT, rel)
  for d, dirs, files in os.walk(base):
    dirs[:] = sorted(x for x in dirs if x not in SKIP_DIRS)
    for f in sorted(files):
      if f in SKIP_FILES or os.path.splitext(f)[1] in SKIP_EXT: continue
      if os.path.basename(d) == 'ref' and f not in PROTO_REFS: continue
      yield os.path.relpath(os.path.join(d, f), ROOT)

def notes(n, title, doc, route, items):
  return f"""# SAIG-{n} 提交说明 · #{n} {title}

> 武汉市青年卡 · 豚豚（T02）｜虚拟积分沙盒 · 无真实资金 · 全部虚构身份｜选手编号：＿＿＿＿

## 交付物
{chr(10).join('- ' + x for x in items)}

## 怎么运行
```bash
npm start            # Node 22.13+（数据库用 Node 自带 SQLite）；打开 http://127.0.0.1:8616/index.html{route}
npm test             # 全部单测
```
不启动服务也可以：任意静态服务器打开 `index.html`（单机模式）。详细说明见 `{doc}/README.md` 与根目录 `README.md`。

## 说明
- 六道题（#11–#16）做在同一个小程序里，共用一套引擎；本包含完整可运行代码与全部文档，截图只放本题的 5 张。
- 服务端数据存在 `data/tuntun.db`（SQLite，重启不丢）；管理后台 `/admin.html`，技术架构图 `/architecture.html`；演示账号与初始密码见根目录 `README.md`。
- 不含 node_modules（运行时零依赖；截图/E2E 需 `npm install` 安装 playwright-core）、不含任何密钥与个人信息。
- 豚豚形象为自绘示意，仅用于本题演示，不得商用。

打包时间：{datetime.datetime.now().strftime('%Y-%m-%d %H:%M')}
"""

report = []
for n in only:
  title, doc, route, items = TASKS[n]
  name = f'SAIG-{n}-提交包.zip'
  top = f'SAIG-{n}-豚豚互助'
  files = [f for f in COMMON_FILES if os.path.exists(os.path.join(ROOT, f))]
  for d in COMMON_DIRS:
    if os.path.isdir(os.path.join(ROOT, d)): files += list(walk(d))
  shots = os.path.join('screenshots', n)
  shot_files = list(walk(shots)) if os.path.isdir(os.path.join(ROOT, shots)) else []
  files += shot_files
  problems = []
  if not os.path.isdir(os.path.join(ROOT, doc)): problems.append(f'缺少 {doc}')
  if len([f for f in shot_files if f.endswith('.png')]) != 5: problems.append(f'screenshots/{n} 应为 5 张 PNG，实际 {len(shot_files)}')
  path = os.path.join(OUT, name)
  with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
    for f in files:
      full = os.path.join(ROOT, f)
      ext = os.path.splitext(f)[1].lower()
      if ext in TEXT_EXT and os.path.getsize(full) < 3_000_000 and f not in ('scripts/pack.sh', 'scripts/selftest.mjs'):
        txt = open(full, 'rb').read().decode('utf-8', 'ignore')
        if SECRET.search(txt) and not f.startswith('tests/'): problems.append(f'疑似密钥：{f}')
        m = PRIVATE.search(txt)
        if m: problems.append(f'本机/个人信息「{m.group(0)}」：{f}')
      z.write(full, f'{top}/{f}')
    z.writestr(f'{top}/提交说明.md', notes(n, title, doc, route, items))
  size = os.path.getsize(path) / 1048576
  report.append((name, len(files) + 1, size, problems))

ok = True
for name, cnt, size, problems in report:
  print(f'{"✓" if not problems else "✗"} {name}  {cnt} 个文件  {size:.1f} MB')
  for p in problems: print('    - ' + p); ok = False
print('输出目录：../提交包/')
sys.exit(0 if ok else 1)
PY
