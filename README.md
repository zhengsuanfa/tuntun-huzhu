# 豚豚互助 · 武汉市青年卡 T02（#11–#16）

一个校园互助**手机小程序**原型：一句话告诉豚豚你需要什么，它会去找同学的豚豚谈好，再回来问你。
六道题做在同一个小程序里，共用同一套 A2A 引擎、隐私守卫、担保账本、信用分、匹配和性格系统。

> **红线**
> - 只有虚拟积分，没有任何真实支付、收款码、充值或提现；单笔冻结上限 50 积分。
> - 24 位同学全部是虚构身份。
> - 信用分只在互助场景内使用，不对外提供。
> - 豚豚形象是自绘示意图，仅用于本题，不得商用。

## 快速开始

需要 Node.js **22.13** 或更高版本（数据库用 Node 自带的 SQLite）。运行时零依赖；`npm install` 只为截图和端到端测试安装 `playwright-core`，它使用本机 Chrome。

```bash
cd tuntun
npm start          # 服务模式：http://127.0.0.1:8616/   演示导航：/guide.html   三机演示台：/demo.html   管理后台：/admin.html   技术架构图：/architecture.html
npm test           # 全部单测（node --test）
npm run backup     # 备份数据库到 data/backups/
npm run e2e        # 三部无头手机走完一单（#11），再验注册登录、服务端担保台、管理后台（无模型 40 项；`--mock-llm` 47 项；`--real` 用真实 SAIG 43 项）
npm run selftest   # 单测 + E2E + #13 验收数值 + 红线扫描 → docs/自测记录.md
```

- **单机模式**：不启动服务也能用，例如 `python3 -m http.server 8620` 后打开 `index.html`。A2A 引擎会在浏览器里运行，其他同学的主人由模拟决策。单机模式没有后端，不接模型：#11 主人对豚豚说的话、#12 豚豚回陌生同学的话会如实说明「要交给 SAIG 模型」，其余豚豚的话标「规则模板」并写明原因。用 `npm start` 打开时，如果服务端刚好在重启，页面会先退回单机模式，等服务端恢复后自动刷新，切回接真实模型的服务模式。
- **多机演示**：要让多部手机或多个标签页共享同一个校园，请用 `npm start`，然后打开 `demo.html`。
- **切换身份**：每个标签页可以用 `?as=lin` 指定主人身份。
- **现场演示**：打开 `guide.html`（演示导航）。左边按 #11→#16 列出每题「要做什么」、验收分值、红线、操作和讲解要点，右边的手机框会跳到对应页面；自带 5 分钟计时、「已演示」勾选和备用截图，键盘 ←/→ 切步骤、1–6 切题。

## 数据库、账号与管理后台

服务模式下所有数据存进 **SQLite**（`data/tuntun.db`，Node 自带 `node:sqlite`，不需要装数据库）。重启服务后，互助单、聊天消息、积分余额、账本、#13 担保台、账号和审计日志都还在。

| 表 | 存什么 |
|---|---|
| `users` / `sessions` | 账号（scrypt 加盐哈希）、登录会话（只存令牌的 SHA-256） |
| `threads` / `messages` / `asks` | A2A 互助单、每条协议消息（含模型改写后的话）、等主人决定的事 |
| `ledger` / `balances` | 积分账本（只追加；约束保证单笔 0–50 积分、种类只能是冻结/放款/退回）和余额（不能为负） |
| `escrow_state` | #13 担保结算台快照（服务端与浏览器共用同一份 `Escrow.apply` 记账） |
| `audit_log` / `ai_calls` / `settings` | 后台操作审计、模型调用统计（不含内容和密钥）、系统设置 |

引擎仍在内存里运行，每次状态变化后 60 毫秒内**在一个事务里**写进数据库，只写有变化的行；退出时（Ctrl+C / `docker stop`）先写盘再关。

**账号**
- 小程序「我的 → 登录 / 注册」：注册只要昵称、账号、密码、楼栋（虚构校园）和豚豚性格。昵称里不能带手机号、微信号或宿舍号。注册即开户，得 100 积分（虚拟）。
- 注册同学的豚豚**只有本人能操作和查看**。服务端按登录会话校验每一条指令和每一条状态推送，别人的页面冒充会被拒绝（401 / 403）。注册同学也从不被「模拟主人」代答：要 TA 决定的事会一直等 TA 本人。
- 演示账号：24 位虚构同学的初始密码是 `tuntun2026`；管理员账号 `admin`，演示环境的初始密码是 `tuntun-admin-2026`。两者都只在第一次建库时写入，可以用 `TUNTUN_DEMO_PASSWORD` / `TUNTUN_ADMIN_PASSWORD` 改掉。登录页还有「演示快速进入」，免密码进入虚构同学的身份。

**管理后台 `/admin.html`**（只有管理员账号能登录，所有写操作记审计日志）
- 总览：用户、在线人数、进行中和待复核的单、账本对账、模型成功率。
- 用户：搜索和筛选；详情里有余额、信用分明细、相关互助单、流水和登录会话。可以停用账号（立即下线，豚豚不再发单接单）、恢复、重设密码。
- 互助单：完整 A2A 消息时间线，每条都过协议校验。可以人工复核争议（放款 / 退回），也可以平台介入（取消、退回、放款）。处理说明会以豚豚消息发给双方。
- 账本：流水、余额，以及「总积分 = 开户积分 × 人数」对账。
- 各题专页：#13 担保台裁决，#14 刷分线索（可直接停用相关账号），#12 拦截和拒答记录。
- 模型：SAIG 配置（不含密钥）、限流器、后台改写队列、24 小时调用统计。
- 审计日志，以及系统页：表与行数、迁移、模拟开关、一键备份、导出 JSON（不含密码哈希和会话）、重置（要输入 RESET）。

**上线（不再是演示）**

```bash
TUNTUN_DEMO=0 TUNTUN_ADMIN_PASSWORD='换成强密码' TUNTUN_COOKIE_SECURE=1 npm start
# 或 Docker：数据在卷里，密钥只走环境变量
docker build -t tuntun . && docker run -d -p 8616:8616 -v tuntun-data:/app/data \
  -e TUNTUN_DEMO=0 -e TUNTUN_ADMIN_PASSWORD='换成强密码' -e SAIG_API_KEY='…' tuntun
```

`TUNTUN_DEMO=0` 后，所有操作都要登录，每人只能操作自己的账号。以下全部关闭：免密演示入口、模拟别人发单、协议监视器、重置、小程序里的「人工复核（演示）」按钮（复核只能在后台做）。模型接口也要登录才能调用，防止额度被白嫖。没设管理员密码时拒绝启动。放在 HTTPS 反向代理后面时，再加 `TRUST_PROXY=1`，登录限流就会按真实来源 IP 计算。备份可以用 `npm run backup` 配合 cron，也可以在后台点「立即备份」。要恢复，就停掉服务，把备份文件拷成 `TUNTUN_DB` 指向的文件。

## 六道题入口

| 题 | 入口（小程序内） | 文档 | 截图 |
|---|---|---|---|
| #11 一句话找人带饭：A2A 全流程 | 底部「豚豚」页 · `demo.html` 三机演示台 · 我的 → A2A 消息协议 | [docs/11-a2a](docs/11-a2a/README.md)（含 [A2A消息协议.md](docs/11-a2a/A2A消息协议.md)） | `screenshots/11/` |
| #12 主人授权与隐私边界 | 我的 → 授权与隐私（`#/privacy`、套话测试 `#/privacy/probe`、防骚扰 `#/privacy/guard`） | [docs/12-privacy](docs/12-privacy/README.md) | `screenshots/12/` |
| #13 互助单担保结算（沙盒） | 我的 → 担保结算台（`#/escrow`） | [docs/13-escrow](docs/13-escrow/README.md) | `screenshots/13/` |
| #14 互评与信用规则 | 我的 → 信用分与规则（`#/credit`） | [docs/14-credit](docs/14-credit/README.md) | `screenshots/14/` |
| #15 需求匹配 | 发现 → 豚豚怎么挑人（`#/matchlab`） | [docs/15-match](docs/15-match/README.md) | `screenshots/15/` |
| #16 豚豚性格与豚豚日记 | 我的 → 豚豚性格 / 豚豚日记（`#/persona`、`#/diary`） | [docs/16-persona](docs/16-persona/README.md) | `screenshots/16/` |

右上角胶囊菜单「···」里有六个模块的快捷入口，以及「重置演示数据」。

## 它们怎么连在一起

```
一句话 ──(SAIG tt-understand：意图 + 回话 + 任务卡)──▶ 任务卡 ──主人确认──▶ #15 匹配（每轮 ≤3 位、讲理由、无人接就扩大范围）
   ──task.offer──▶ 对方豚豚：#12 防骚扰 + 主人私有规则预筛 ──owner.ask──▶ 对方主人「接这单」
   ──nego.*──▶ 两只豚豚协商（#12 隐私守卫拒绝打听宿舍号；#16 各自性格说话）
   ──owner.ask(spend+meet)──▶ #13 冻结进担保 ──▶ 履约 ──▶ 收货放款 / 超时退回 / 争议转人工
   ──rating.submit──▶ #14 信用分（公开规则、刷分识别）──▶ 回流到 #15 匹配
   ──▶ #16 把协商过程写成豚豚日记，可一键生成分享图
```

## 目录

```
index.html            小程序（390×844 手机框；≥1000px 屏宽时左侧显示作品说明）
demo.html             三机演示台（服务模式）
guide.html            演示导航：六道题依次演示（左侧步骤 + 右侧手机）
src/core/             引擎：a2a  parse  world  privacy  escrow  credit  matching  persona  diary  store
src/ui/               shell（路由/组件）  client（TT.hub：服务/单机两种模式）  pages/*（各题页面）
src/styles/           tt.css 设计系统（来自 Figma 高保真原型） + app.css + pages/*.css
admin.html            管理后台（src/admin/、src/styles/admin.css）
architecture.html     技术架构图：总体架构、一单时序、请求鉴权、模型接入、数据库、部署、测试
server/               零依赖 Node 服务：静态托管 + /api/a2a/*（豚豚总线、SSE） + /api/ai/*（SAIG）
  db/                 SQLite：迁移、事务、备份（index.js）；A2A 状态写穿持久化（hubstore.js）
  auth.js app.js      账号、会话、登录限流；/api/auth/*、/api/escrow/*（#13 服务端记账）
  admin.js            /api/admin/*（总览、用户、互助单复核与介入、账本、风控、安全、模型、审计、系统）
prototype/            Figma 预览图 → 12 页高保真原型（screens.js），也已导入 Figma
tests/                node --test 单测与服务集成测试
scripts/              start.sh  e2e.mjs  shot.mjs  saig-smoke.js  pack.sh  backup.js
docs/NN-*/            每题的 README、现场演示（5 分钟）、专项报告
screenshots/NN/       每题 5 张截图
```

## 设计来源：Figma → 高保真原型 → 开发

1. 从 Figma 文件「数命科技」第 26:2 页（豚豚 · 单页预览，共 24 页）拉取预览图。
2. 按预览图逐屏写成 12 页 HTML 高保真原型（`prototype/`）：所有豚豚、图标都是原尺寸裁切，按原始比例显示，不拉伸。
3. 用 Figma MCP 把 12 页原型导回同一个 Figma 文件的新页面「豚豚 · 高保真原型（12页）」。
4. 再从原型提炼设计系统 `src/styles/tt.css`，按它开发全部页面。

## SAIG 大模型接入

六道题里所有「说人话」的环节都接了真实模型（SAIG · qwen4-max）。分工很明确：

- **模型负责语言**：理解一句话、看图、豚豚按性格说话、解释信用分、写匹配理由、复核参谋、写日记。
- **代码负责硬约束**：金额、账本、冻结放款、信用分、刷分标记、匹配排序、隐私打码、是否先问主人，全部由代码决定，模型改不了。
- **输出必须过代码校验**：数字只能来自事实、不得泄露隐私、不得出现元或 ¥。校验不过就把原因告诉模型、让它改一次；通过的标「SAIG 生成」。#11 主人对豚豚说的话、#12 豚豚回陌生同学和问主人的话没有规则兜底：仍不合格或模型不可用时如实说明原因、可「再试一次」。其余各题回落到规则 / 模板版本，页面标「规则模板」，流程照常可用。
- **模型拿不到隐私**：提示词里只有公开资料（姓名、楼栋、特点）和主人允许说的事实，测试逐条断言发给模型的请求体里没有任何同学的手机号、宿舍号、微信号、课表教室或实时位置。

| 项 | 说明 |
|---|---|
| 配置集中在 | `server/saig/config.js`：读取 `SAIG_BASE_URL`（默认 `https://llm.markyin.com/v1`）、`SAIG_MODEL`（默认 `qwen4-max`）、`SAIG_API_KEY` |
| 统一模型服务 | `server/saig/client.js`：`chat` / `chatStream` / `chatJSON`。支持系统提示词、多轮对话、图片输入、流式输出、JSON 结构化输出（不支持时自动降级） |
| 稳定性 | 超时 45 秒（含图片的请求 90 秒）；SAIG 默认本机并发 2、排队上限 8（官方要求 429 时先等上一条请求完成；实测这把 Key 3 并发无 429，留余量），可用 `SAIG_MAX_CONCURRENCY` 调整；`max_tokens` 下限 2048（qwen4-max 的内部推理也计入上限，太小会截断成空回答），可用 `SAIG_MIN_MAX_TOKENS` 调整；401 / 403 / 429 / 5xx 分类成中文错误并带请求 ID；401、403、429 一律不重试，只有 5xx 和网络错误重试一次，不会无限重试 |
| 业务接口 | 每题的模型接口集中在 `server/ai/features/<题>.js`，统一由 `server/ai/features/index.js` 注册：<br>**#11** `tt-understand`（主人对豚豚说的每句话、可附照片 → 意图、回话、任务卡，没有规则兜底）、`tt-reply`（豚豚闲聊，#16 性格对话用）、`tt-say`（豚豚之间的话按性格改写，A2A 总线在后台调用）<br>**#12** `privacy-reply`（授权预览、现场套话、先问主人：豚豚的每句话，主人允许说的隐私值用占位符由代码填，没有规则兜底）、`privacy-probe-run`（20 条套话批量跑）<br>**#13** `order-draft`（一句话填单）、`chat`（担保助手，流式）、`review-brief`（争议复核参谋，可附图）<br>**#14** `credit-explain`（读懂信用分）、`fraud-review`（刷分复核参谋）、`rating-tags`（评语 → 标签）<br>**#15** `match-reasons`（每轮候选人理由）<br>**#16** `diary`（日记重写 + 20 项核对）、`persona-say`（按性格说一句）<br>全部路径为 `POST /api/ai/<名称>`；`GET /api/ai/health`、`GET /api/a2a/health` 返回配置状态（不含密钥） |
| 前端 | 只调用自己的后端 `/api/*`。密钥只在服务端内存里，不进前端、不进日志、不进仓库（`.env` 已被 `.gitignore` 忽略） |
| 未配置密钥时 | 模型接口返回 503 `NOT_CONFIGURED`；#11 一句话理解、#12 隐私回复如实提示「服务端没配置模型密钥」；其余功能改用规则版本，流程照常可用 |

**启动与密钥**：`npm start` 会执行 `scripts/start.sh`，它的取值顺序如下，全程不回显密钥：
1. 环境变量或 `.env` 里已有的 `SAIG_API_KEY`；
2. 否则从 macOS 钥匙串读取：`security find-generic-password -a qidu -s SAIG-2026-Claude-Code -w`。

写入 `.env`：运行 `npm run set-key`，按提示粘贴 Key（输入不显示，文件权限 600）。`.env` 已被 `.gitignore` 忽略，打包脚本也会排除它。

**切换模型**：
- 换模型：设置 `SAIG_MODEL=<模型名>`；图片理解可单独用 `SAIG_VISION_MODEL`。
- 换供应商：设置 `AI_PROVIDER=openai`，程序会改读 `OPENAI_BASE_URL` / `OPENAI_MODEL` / `OPENAI_API_KEY`，任意 OpenAI 兼容服务都适用。

**线上环境变量**：
- 在部署平台设置 `SAIG_API_KEY`、`SAIG_BASE_URL`、`SAIG_MODEL`。
- 设置 `HOST=0.0.0.0` 和 `PORT`。
- 前后端不同源时，再设置 `AI_ALLOWED_ORIGINS`。

完整示例见 `.env.example`。

**真实 API 冒烟测试**：`npm run smoke:saig` 走真实链路发送「只回复 SAIG OK」；加 `--all` 还会测流式输出、图片理解和结构化输出。
- 退出码 2 表示缺少密钥。

**真实 API 测试结果（2026-12-18，qwen4-max，经项目后端 `/api/ai/*` 真实链路）**：

| 项目 | 结果 |
|---|---|
| 文本对话「只回复 SAIG OK」 | 通过，模型返回 `SAIG OK`（约 2.8 秒） |
| 流式输出（SSE） | 通过，拼接结果 `SAIG OK` |
| 图片理解（左红右蓝测试图） | 通过，返回「左红右蓝」 |
| 一句话发单（结构化 JSON） | 通过，`10.00` 积分 / 30 秒，「块」自动按积分理解 |
| 争议复核参谋（结构化 JSON + 图片） | 通过，输出事实、图片发现、建议与缺失证据 |

接口兼容性（直接探测 `https://llm.markyin.com/v1/chat/completions`）：
- `response_format: json_object`：原生支持，返回纯 JSON，项目默认用它。
- `response_format: json_schema`：接口接受，但不强制执行（模型仍可能用 ```json 代码块包裹）；项目不依赖它，统一用代码校验并去掉代码块。
- `tools` / `tool_choice`：支持，返回 `finish_reason=tool_calls`。当前业务不需要工具调用（所有动作都要主人确认，由代码执行）。
- 图片输入：标准 OpenAI `image_url`（支持 data URL），`qwen4-max` 可直接看图。
