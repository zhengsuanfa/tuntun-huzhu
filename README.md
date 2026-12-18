# 豚豚互助 · 武汉市青年卡 T02（#11–#16）

一个校园互助**手机小程序**原型：一句话告诉豚豚你需要什么，它会去找同学的豚豚谈好，再回来问你。
六道题做在同一个小程序里，共用同一套 A2A 引擎、隐私守卫、担保账本、信用分、匹配和性格系统。

> **红线**
> - 只有虚拟积分，没有任何真实支付、收款码、充值或提现；单笔冻结上限 50 积分。
> - 24 位同学全部是虚构身份。
> - 信用分只在互助场景内使用，不对外提供。
> - 豚豚形象是自绘示意图，仅用于本题，不得商用。

## 快速开始

需要 Node.js 18 或更高版本。运行时零依赖；`npm install` 只为截图和端到端测试安装 `playwright-core`，它使用本机 Chrome。

```bash
cd tuntun
npm start          # 服务模式：http://127.0.0.1:8616/   演示导航：/guide.html   三机演示台：/demo.html
npm test           # 全部单测（node --test）
npm run e2e        # 三部无头手机走完一单（#11）
npm run selftest   # 单测 + E2E + #13 验收数值 + 红线扫描 → docs/自测记录.md
```

- **单机模式**：不启动服务也能用，例如 `python3 -m http.server 8620` 后打开 `index.html`。A2A 引擎会在浏览器里运行，其他同学的主人由模拟决策。单机模式没有后端，不接模型，豚豚的话都标「规则模板」并写明原因。用 `npm start` 打开时，如果服务端刚好在重启，页面会先退回单机模式，等服务端恢复后自动刷新，切回接真实模型的服务模式。
- **多机演示**：要让多部手机或多个标签页共享同一个校园，请用 `npm start`，然后打开 `demo.html`。
- **切换身份**：每个标签页可以用 `?as=lin` 指定主人身份。
- **现场演示**：打开 `guide.html`（演示导航）。左边按 #11→#16 列出每题「要做什么」、验收分值、红线、操作和讲解要点，右边的手机框会跳到对应页面；自带 5 分钟计时、「已演示」勾选和备用截图，键盘 ←/→ 切步骤、1–6 切题。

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
一句话 ──(#11 parse / SAIG task-card)──▶ 任务卡 ──主人确认──▶ #15 匹配（每轮 ≤3 位、讲理由、无人接就扩大范围）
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
server/               零依赖 Node 服务：静态托管 + /api/a2a/*（豚豚总线、SSE） + /api/ai/*（SAIG）
prototype/            Figma 预览图 → 12 页高保真原型（screens.js），也已导入 Figma
tests/                node --test 单测与服务集成测试
scripts/              start.sh  e2e.mjs  shot.mjs  saig-smoke.js  pack.sh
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
- **输出必须过代码校验**：数字只能来自事实、不得泄露隐私、不得出现元或 ¥。校验不过就回落到规则 / 模板版本，页面标「规则模板」；通过的标「SAIG 生成」。模型出错或没配 Key 时，全部流程照常可用。
- **模型拿不到隐私**：提示词里只有公开资料（姓名、楼栋、特点）和主人允许说的事实，测试逐条断言发给模型的请求体里没有任何同学的手机号、宿舍号、微信号、课表教室或实时位置。

| 项 | 说明 |
|---|---|
| 配置集中在 | `server/saig/config.js`：读取 `SAIG_BASE_URL`（默认 `https://llm.markyin.com/v1`）、`SAIG_MODEL`（默认 `qwen4-max`）、`SAIG_API_KEY` |
| 统一模型服务 | `server/saig/client.js`：`chat` / `chatStream` / `chatJSON`。支持系统提示词、多轮对话、图片输入、流式输出、JSON 结构化输出（不支持时自动降级） |
| 稳定性 | 超时 45 秒（含图片的请求 90 秒）；SAIG 默认本机并发 2、排队上限 8（官方要求 429 时先等上一条请求完成；实测这把 Key 3 并发无 429，留余量），可用 `SAIG_MAX_CONCURRENCY` 调整；`max_tokens` 下限 2048（qwen4-max 的内部推理也计入上限，太小会截断成空回答），可用 `SAIG_MIN_MAX_TOKENS` 调整；401 / 403 / 429 / 5xx 分类成中文错误并带请求 ID；401、403、429 一律不重试，只有 5xx 和网络错误重试一次，不会无限重试 |
| 业务接口 | 每题的模型接口集中在 `server/ai/features/<题>.js`，统一由 `server/ai/features/index.js` 注册：<br>**#11** `task-card`（一句话 → 任务卡）、`task-card-image`（附照片识别）、`tt-reply`（豚豚闲聊）、`tt-say`（豚豚之间的话按性格改写，A2A 总线在后台调用）<br>**#12** `privacy-reply`（现场套话）、`privacy-probe-run`（20 条套话批量跑）<br>**#13** `order-draft`（一句话填单）、`chat`（担保助手，流式）、`review-brief`（争议复核参谋，可附图）<br>**#14** `credit-explain`（读懂信用分）、`fraud-review`（刷分复核参谋）、`rating-tags`（评语 → 标签）<br>**#15** `match-reasons`（每轮候选人理由）<br>**#16** `diary`（日记重写 + 20 项核对）、`persona-say`（按性格说一句）<br>全部路径为 `POST /api/ai/<名称>`；`GET /api/ai/health`、`GET /api/a2a/health` 返回配置状态（不含密钥） |
| 前端 | 只调用自己的后端 `/api/*`。密钥只在服务端内存里，不进前端、不进日志、不进仓库（`.env` 已被 `.gitignore` 忽略） |
| 未配置密钥时 | 模型接口返回 503 `NOT_CONFIGURED`；一句话解析自动改用规则解析，全部流程照常可用 |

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
