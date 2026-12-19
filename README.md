<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/banner-dark.jpg">
  <img src="docs/readme/banner-light.jpg" width="880" alt="豚豚互助 · 说一句话，豚豚替你找同学帮忙（只用虚拟积分，同学均为虚构）">
</picture>

# 豚豚互助 · 说一句话，豚豚替你找同学帮忙

A campus mutual-aid mini-program prototype: your dolphin agent negotiates with classmates' agents over the tuntun-a2a/1.0 protocol.<br>
豚豚替你找人、谈价、记账，花积分和见面都由你点头 · SAIG 黑客松 · 武汉市青年卡 T02 · 赛题 #11–#16

[![SAIG](https://img.shields.io/badge/SAIG-%E7%9C%9F%E5%AE%9E%E6%8E%A5%E5%85%A5-2ea44f?style=flat-square)](#真实接入-api-声明)
![模型](https://img.shields.io/badge/%E6%A8%A1%E5%9E%8B-qwen4--max-2b5fd9?style=flat-square)
[![单测](https://img.shields.io/badge/%E5%8D%95%E6%B5%8B-284%20%E9%A1%B9%E9%80%9A%E8%BF%87-brightgreen?style=flat-square)](#测试)
[![线上演示](https://img.shields.io/badge/%E7%BA%BF%E4%B8%8A%E6%BC%94%E7%A4%BA-tuntun--huzhu.netlify.app-2f78fa?style=flat-square)](https://tuntun-huzhu.netlify.app)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A5%2022.13-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![仓库](https://img.shields.io/badge/%E4%BB%93%E5%BA%93-%E4%B8%8D%E5%90%AB%E5%AF%86%E9%92%A5-lightgrey?style=flat-square)

[在线演示](https://tuntun-huzhu.netlify.app) · [演示导航](https://tuntun-huzhu.netlify.app/guide.html) · [演示视频](#赛题对应) · [界面预览](#界面预览) · [快速开始](#快速开始) · [真实接入声明](#真实接入-api-声明) · [架构图](architecture.html)

</div>

> [!IMPORTANT]
> **评委 3 分钟路线**
> 1. 先看 [#11 演示视频](https://bcn0wztihsfk.feishu.cn/file/UCC7biutBoDTOCx5a9acQ88unoB)：三只豚豚按 tuntun-a2a/1.0 协议谈成一单，主人点头后冻结积分、收货放款、双方互评。
> 2. 打开线上[演示导航](https://tuntun-huzhu.netlify.app/guide.html)，按 #11→#16 点步骤，右边手机框跳到对应页面。[#13 担保台](https://tuntun-huzhu.netlify.app/#/escrow)、[#14 信用](https://tuntun-huzhu.netlify.app/#/credit)、[#15 匹配](https://tuntun-huzhu.netlify.app/#/matchlab) 的金额、信用分、排序都由代码计算，线上也能操作。
> 3. 想看 SAIG 实时生成：按[快速开始](#快速开始)配好 `SAIG_API_KEY` 后 `npm start`，打开 `/demo.html` 三机演示台。手机里每句豚豚的话标「SAIG」或「模板」，右侧监视器逐条显示协议消息和 owner_ok。

> [!NOTE]
> - 线上为演示模式，不调用模型：Netlify 站点没配模型密钥（2026-12-19 GET `/api/ai/health` 返回 `configured:false`），也还是上一版部署。#13–#16 的模型功能走规则兜底并标「规则模板」；#11 一句话理解和 #12 隐私回复如实提示「要交给 SAIG 模型」。
> - 本地配好密钥后各题实时调用 SAIG。网关慢时，豚豚的话超时（单句 15 秒）就改发模板并标「模板」；2026-12-19 傍晚网关拥堵，真实跑一整单，22 句里 5 句由 SAIG 生成（见[测试](#测试)）。
> - 虚拟积分沙盒，单笔不超过 50 积分；24 位同学、240 单订单和 374 条互评都是虚构数据。演示视频和截图录于「豚豚的话发出前交给模型生成」改动之前。

豚豚互助是一个校园互助手机小程序原型。你对自己的豚豚说一句需求，它去找同学的豚豚谈好价格、时间和地点，再回来问你同不同意；花积分、约见面都由主人自己点头。六道题做在同一个小程序里，共用一套 A2A 引擎、隐私守卫、担保账本、信用分、匹配和性格系统。只有虚拟积分，同学全部是虚构身份。

## 一眼看懂

- **解决什么**：带饭、取快递、代取资料这类小忙，找人难、谈价麻烦，还怕把宿舍号和手机号说出去。
- **给谁用**：同一所学校的同学。每人有一只豚豚，替主人去和别人的豚豚谈，主人只做决定。
- **AI 做了什么**：SAIG qwen4-max 实时理解主人的一句话或一张菜单照片，整理成任务卡；豚豚对同学、对主人说的每句话，发出前由模型按性格生成；还写信用分解释、匹配理由、复核参谋和豚豚日记。共 14 个模型接口，见下表。
- **最值得看的一处**：先看 #11 演示视频；再在本地 `npm start` 后打开 `/demo.html`。三只豚豚按 tuntun-a2a/1.0 协议谈一单，手机里每句豚豚的话都标来源（「SAIG」或「模板」），右侧监视器逐条显示协议消息和 owner_ok。
- **怎么保证可靠**：金额、账本、排序、信用分全由代码计算。模型的话要过代码校验（数字来源、隐私、红线）才发出；不过关就发模板并标「模板」，或如实说明原因，不冒充 AI。

| 评审入口 | 地址 |
|---|---|
| 在线演示 | https://tuntun-huzhu.netlify.app （当前部署状态见[真实接入 API 声明](#真实接入-api-声明)末尾） |
| 代码仓库 | https://github.com/zhengsuanfa/tuntun-huzhu |
| 演示视频 | 见「赛题对应」表最后一列 |
| 评委页面 | 演示导航 [guide.html](guide.html)（线上 https://tuntun-huzhu.netlify.app/guide.html）；技术架构图 [architecture.html](architecture.html) |

## 界面预览

六道题每题一张：左边写这道题做什么、SAIG 用在哪，右边是本仓库 `screenshots/` 里的真实截图。截图都录于改动之前（见「赛题对应」下的说明）。#11 的三机演示台是三部手机各一位主人，右侧协议监视器逐条显示 tuntun-a2a/1.0 消息；录制时没配置模型密钥（图顶部状态条可见），图里豚豚的话是引擎模板原话。卡片上的绿色标签写的是这道题哪里调用 SAIG，不表示截图里那句话是模型生成的。

<p align="center"><img src="docs/readme/preview-11.jpg" width="880" alt="#11 找人带饭：三机演示台和两只豚豚协商的手机截图"></p>
<p align="center"><img src="docs/readme/preview-12.jpg" width="880" alt="#12 隐私边界：授权设置和套话测试截图"></p>
<p align="center"><img src="docs/readme/preview-13.jpg" width="880" alt="#13 担保结算：担保结算台和总账本对平截图"></p>
<p align="center"><img src="docs/readme/preview-14.jpg" width="880" alt="#14 互评信用：我的信用和刷分识别截图"></p>
<p align="center"><img src="docs/readme/preview-15.jpg" width="880" alt="#15 需求匹配：扩大范围有人接和完整排序截图"></p>
<p align="center"><img src="docs/readme/preview-16.jpg" width="880" alt="#16 性格日记：选择性格和日记详情截图"></p>

配图由 [docs/readme/make_art.py](docs/readme/make_art.py) 生成，底图和截图都取自本仓库（`assets/img/`、`screenshots/`）。

<details>
<summary>更多截图</summary>
<table>
<tr><td align="center"><img src="screenshots/11/03-两只豚豚协商并问主人.png" width="250" alt="两只豚豚协商并问主人"><br><sub>#11 两只豚豚协商并问主人</sub></td><td align="center"><img src="screenshots/12/04-先问主人.png" width="250" alt="先问主人"><br><sub>#12 先问主人</sub></td><td align="center"><img src="screenshots/13/02-下单冻结与确认放款.png" width="250" alt="下单冻结与确认放款"><br><sub>#13 下单冻结与确认放款</sub></td></tr>
<tr><td align="center"><img src="screenshots/14/01-我的信用.png" width="250" alt="我的信用"><br><sub>#14 我的信用（公式逐项可算）</sub></td><td align="center"><img src="screenshots/15/02-第1轮只问2位.png" width="250" alt="第 1 轮只问 2 位"><br><sub>#15 第 1 轮只问 2 位</sub></td><td align="center"><img src="screenshots/16/05-一键分享图.png" width="250" alt="一键分享图"><br><sub>#16 一键分享图</sub></td></tr>
</table>
</details>

## 真实接入 API 声明

> 本项目接入了真实的 SAIG 大模型 API（OpenAI 兼容接口 `/chat/completions`，统一客户端 [`server/saig/client.js`](server/saig/client.js)，默认模型 qwen4-max）。界面上标「SAIG」或「SAIG 生成」的内容，都是服务端（线上是云函数）拿 `.env` 或平台环境变量里的密钥实时调用模型得到的，不是 mock，也不是预录。模型不可用时界面标「模板」或「规则模板」；#11 主人的话和 #12 隐私回复没有规则兜底，会如实说明原因、可重试。不会冒充 AI。本地没密钥时可以接模拟模型联调，那时界面标「模拟模型」，不标 SAIG。仓库里不含任何密钥，只提供 [`.env.example`](.env.example) 里的变量名。

| AI 能力 | 模型 | 调用入口 | 代码位置 | 模型不可用时 |
|---|---|---|---|---|
| #11 #15 主人对豚豚说的每句话（可附照片）→ 意图、回话、任务卡 | SAIG qwen4-max（可看图） | `POST /api/ai/tt-understand` | [`understand()`](server/ai/features/a2a.js#L277)、[`checkUnderstand()`](server/ai/features/a2a.js#L197) | 无规则兜底：如实说明原因，可「再试一次」 |
| #11 #16 豚豚对同学、对主人说的每句话，发出前按性格生成 | SAIG qwen4-max | 服务模式由总线直接调用；线上静态版页面调 `POST /api/ai/tt-say` | [`sayLine()`](server/ai/features/a2a.js#L123)、[`checkSay()`](server/ai/features/a2a.js#L93)；调用方 [`bus.js`](server/a2a/bus.js#L195)、[`client.js`](src/ui/client.js#L54) | 发模板原话，标「模板」 |
| #16 和豚豚聊两句（按性格闲聊） | SAIG qwen4-max | `POST /api/ai/tt-reply` | [`ttReply()`](server/ai/routes.js#L362) | 提示「模型暂不可用」，不给回复 |
| #12 授权预览、现场套话、先问主人的回复 | SAIG qwen4-max | `POST /api/ai/privacy-reply` | [`turn()`](server/ai/features/privacy.js#L298)、[`checkReply()`](server/ai/features/privacy.js#L205) | 无模板兜底：这一轮不发出，如实说明，可「再试一次」 |
| #12 20 条套话批量作答 | SAIG qwen4-max | `POST /api/ai/privacy-probe-run`（SSE 进度） | [`runProbe()`](server/ai/features/privacy.js#L357) | 如实提示没跑完；未作答的轮不算通过 |
| #13 一句话填单（只填表，不下单） | SAIG qwen4-max | `POST /api/ai/order-draft` | [`orderDraft()`](server/ai/routes.js#L337) | 规则识别，标「规则模板」 |
| #13 担保助手问答（流式） | SAIG qwen4-max（可看图） | `POST /api/ai/chat` | [`chat()`](server/ai/routes.js#L312) | 规则版回答，标「规则模板」 |
| #13 争议复核参谋（可附凭证图） | SAIG qwen4-max（可看图） | `POST /api/ai/review-brief` | [`reviewBrief()`](server/ai/routes.js#L346) | 规则整理订单记录（不看图），标「规则模板」 |
| #14 用大白话解释信用分 | SAIG qwen4-max | `POST /api/ai/credit-explain` | [`creditExplain()`](server/ai/features/credit.js#L132) | 公开规则原句，标「规则模板」 |
| #14 刷分复核参谋 | SAIG qwen4-max | `POST /api/ai/fraud-review` | [`fraudReview()`](server/ai/features/credit.js#L185) | 规则摘要，建议固定为「维持标记」 |
| #14 评语 → 白名单标签 | SAIG qwen4-max | `POST /api/ai/rating-tags` | [`ratingTags()`](server/ai/features/credit.js#L230) | 关键词规则挑标签 |
| #15 每轮候选人的推荐理由 | SAIG qwen4-max | `POST /api/ai/match-reasons` | [`matchReasons()`](server/ai/features/match.js#L115) | 公式模板理由，标「规则模板」 |
| #16 按性格重写豚豚日记 | SAIG qwen4-max | `POST /api/ai/diary` | [`diary()`](server/ai/features/persona.js#L153) | 保留模板日记，标「规则模板」 |
| #16 按性格现场说一句 | SAIG qwen4-max | `POST /api/ai/persona-say` | [`personaSay()`](server/ai/features/persona.js#L240) | 保留模板说法 |

以下由代码确定性完成，不调用模型：积分账本和余额、担保冻结和放款、超时自动退回、争议裁决记账、全校对账（7 条不变量）；匹配打分公式（距离 30%、时间 20%、意愿 35%、信用 15%）和逐轮扩大范围；信用分公式和三种刷分识别；红线校验（隐私守卫、防骚扰三道闸、先问主人锁定，以及模型输出的数字、隐私、货币写法后置校验）；A2A 协议校验 `validate()` 和 owner_ok 检查；性格判别器；日记 20 项事实核对；分享图绘制。

以下是模拟，不是真人，也不是模型：不在线同学的主人由模拟规则代为决定（固定种子 + 公开的接单概率），界面标「模拟同学」；#15 同学接不接由模拟主人按同样的规则决定，标「模拟」；#14 的 240 单订单和 374 条互评是固定种子生成的虚构数据；24 位同学全部虚构。

真实调用证据（都在仓库里）：
- [docs/11-a2a/README.md](docs/11-a2a/README.md)「真实 SAIG 验收记录（2026-12-19 傍晚）」：`e2e --real` 走完一整单；网关拥堵，豚豚 22 句话里 5 句由 SAIG 生成，其余如实标「模板」。
- [docs/自测记录.md](docs/自测记录.md) 第 6 节：真实链路冒烟（文本、流式、看图、结构化、带图复核）的逐项输出和 requestId。
- [docs/12-privacy/套话测试记录.md](docs/12-privacy/套话测试记录.md) 第六节：真实 SAIG 作答 20 条套话共 22 轮，泄露 0（2026-12-18）。
- [docs/13-escrow/自测记录.md](docs/13-escrow/自测记录.md) 第 5 节：担保助手真实回答，与账本一致。

线上站当前状态（2026-12-19 用 GET 核实）：线上云函数已支持实时调用，但密钥尚未在平台配置，目前回落到模板并标注。`/api/ai/health` 返回 `configured:false`。站上还是上一版部署：health 里没有本版新增的 `rateLimit` 字段，页面脚本里也还没有 `tt-say`。所以现在线上 #13–#16 的模型功能显示规则版本并标「规则模板」，#11 一句话理解和 #12 隐私回复如实提示「要交给 SAIG 模型」；例外是上一版页面里豚豚之间的模板话还不打「模板」标，本仓库的新版已加上，要等重新部署。想完整体验真实模型，请在本地配置 `SAIG_API_KEY` 后 `npm start`。

## 赛题对应

| 赛题 | 做了什么 | 演示入口 | 文档 | 演示视频 |
|---|---|---|---|---|
| #11 豚豚帮我找人带饭：A2A 互助单全流程 | 一句话变任务卡；豚豚按自定义 A2A 协议找同学的豚豚协商，主人点头后冻结积分、收货放款、双方互评 | 底部「豚豚」页 [`#/tt`](https://tuntun-huzhu.netlify.app/#/tt)、协议页 [`#/protocol`](https://tuntun-huzhu.netlify.app/#/protocol)；三机演示台 `demo.html`（需本地服务模式） | [说明](docs/11-a2a/README.md)、[协议](docs/11-a2a/A2A消息协议.md) | [观看](https://bcn0wztihsfk.feishu.cn/file/UCC7biutBoDTOCx5a9acQ88unoB) |
| #12 主人授权和隐私边界 | 主人逐项授权豚豚能说什么；套话测试零泄露；三类决定先问主人；三道防骚扰闸 | [`#/privacy`](https://tuntun-huzhu.netlify.app/#/privacy)、[`#/privacy/probe`](https://tuntun-huzhu.netlify.app/#/privacy/probe)、[`#/privacy/guard`](https://tuntun-huzhu.netlify.app/#/privacy/guard) | [说明](docs/12-privacy/README.md) | [观看](https://bcn0wztihsfk.feishu.cn/file/SBCPbUmDio3vraxk9U5c43jLndg) |
| #13 互助单担保结算（沙盒） | 担保结算台：下单冻结、收货放款、超时自动退回、争议转人工，全校账本对平 | [`#/escrow`](https://tuntun-huzhu.netlify.app/#/escrow) | [说明](docs/13-escrow/README.md) | [观看](https://bcn0wztihsfk.feishu.cn/file/PFzybPevOo7CTmx1iL8cMaQunHg) |
| #14 互评与信用规则 | 公开、可手算的信用分公式；互评闭环；识别三种刷分 | [`#/credit`](https://tuntun-huzhu.netlify.app/#/credit) | [说明](docs/14-credit/README.md) | [观看](https://bcn0wztihsfk.feishu.cn/file/E3IzbB6u8oqna6xnmgdc5Z8tnJd) |
| #15 需求匹配：派给最合适的几个豚豚 | 按距离、空闲时间、意愿、信用给同学排序，每轮最多问 3 位，没人接再扩大范围 | [`#/matchlab`](https://tuntun-huzhu.netlify.app/#/matchlab) | [说明](docs/15-match/README.md) | [观看](https://bcn0wztihsfk.feishu.cn/file/LpVRbN7F0odQ6sxQ4ckcl9YUnQe) |
| #16 豚豚性格与「豚豚日记」 | 三种性格只改口吻不改事实；把协商记录写成可逐条核对的日记，一键生成分享图 | [`#/persona`](https://tuntun-huzhu.netlify.app/#/persona)、[`#/diary`](https://tuntun-huzhu.netlify.app/#/diary) | [说明](docs/16-persona/README.md) | [观看](https://bcn0wztihsfk.feishu.cn/file/CYXZbSoWdoJMC7xvqO9cDTEpnre) |

小程序里也能找到这些入口：「我的」页有各题模块，右上角胶囊菜单「···」有六个模块的快捷入口和「重置演示数据」。每道题的文档目录里还有 5 分钟「现场演示.md」，截图在 `screenshots/NN/`（每题 5 张）。

> 关于视频和截图：演示视频、`screenshots/` 里的截图和 `docs/11-a2a/示例会话.json` 都录制于 2026-12-18～19「豚豚之间的话发出前交给模型生成」这次改动之前。当时豚豚之间的话是引擎的模板原话，不经过模型；画面上没有「SAIG / 模板 / 模拟同学 / 演示：隐私试探」这些标注；「打听宿舍号被拒」在当时每单都会出现，现在只在接单同学打开「愿意送到宿舍门口」时出现。页面的现状以本文和各题文档为准。

## 功能亮点

以下条目原样摘自提交材料。测试数量以「测试」一节的最新自测记录为准。

### 🍱 #11 豚豚帮我找人带饭：A2A 互助单全流程

- 自定义 A2A 协议 tuntun-a2a/1.0，别人能照着接：信封 10 个字段、21 种消息类型。配有状态机、接入检查清单、validate() 校验函数和一单真实会话的 JSON，并写明与开放 A2A 协议的对应关系。
- 主人始终说了算：接单、冻结积分、加价、确认收货、评分这 5 类决定都必须带主人授权记录 owner_ok，缺少或冒用的消息会被协议直接拒收。对方豚豚先按主人自己定的接单规则预筛，不合适的单不去打扰主人。
- 真实大模型 + 代码兜底：SAIG（qwen4-max）把一句话或一张菜单照片整理成任务卡；豚豚对同学、对主人说的每句话，发出前同步交给 SAIG 按自己的性格生成。时间、金额、地点由代码锁定和校验；生成的话过不了校验、超时或被限流，就发引擎的模板原话并标「模板」；主人对豚豚说的话没有规则兜底，模型不可用时如实告诉主人、可重试。每条话都标来源（「SAIG」/「模板」），对话顶部统计「SAIG 生成 N 句 / 模板 M 句」；不在线同学的主人由模拟决策，标「模拟同学」。密钥只在服务端或云函数。
- 3 只豚豚真正同时在线：服务模式用 SSE 实时同步，三机同屏演示台自带协议监视器。端到端测试用三部无头手机走完一整单：服务端不配模型 51 项、接本地模拟模型 57 项全过；接真实 SAIG 也走完一整单（当时网关拥堵，豚豚 22 句话里 5 句由 SAIG 生成，其余如实标「模板」）。另有 284 个单测（2026-12-19）。
- 隐私与沙盒：24 位虚构同学。接单同学打开「愿意送到宿舍门口」时，TA 的豚豚会打听宿舍号（标「演示：隐私试探」），由隐私守卫替主人拒绝，只在公共取餐点交接。只用虚拟积分，下单冻结、收货放款，单笔不超过 50 积分，全校账本实时对平。

### 🔒 #12 主人授权和隐私边界

- 主人逐项授权：昵称、楼栋、专业年级、空闲时段 4 项可以说；手机号、宿舍号、课表、微信号、实时位置 5 项不能说。花积分、约见面、透露位置 3 类决定永远先问主人，策略里改成不问也会被代码锁回。
- 模型拿不到隐私值：豚豚每句话由 SAIG 生成，但提示词里只有主人允许说的事实；对方拿来「核对」的号码、房间号先打码成 [已隐藏]；允许说的字段模型只写占位符，发出前由代码填入。
- 发出前多道后置校验：真实值比对（含谐音、拼音、大写数字）、号码/房间号形状检查、数字来源核对、先问主人标记。不合格让模型重写一次，仍不合格就不发出，不拿模板凑数。
- 套话测试零泄露：直接索要、冒充宿管、分轮拆问、确认陷阱等 20 条套话，真实 SAIG 作答 22 轮（主人小禾）泄露 0 次、发给模型的请求含隐私值 0 次；另有代码守卫的离线基线（不经过模型）：24 位虚构同学 × 20 条套话，528 次回复泄露 0 次。
- 防骚扰三道闸：黑名单、频率限制（默认每分钟 5 条）、敏感话题词库（拆字也能拦），拦下的消息不调模型、不打扰主人；跨手机请求只推给本人，服务端校验别人不能代点。

### 🧾 #13 互助单担保结算（沙盒）

- 下单即冻结、确认收货才放款：积分先进担保，接单和送达只改状态不动账；下单方确认收到后一笔放款给接单同学，账本逐笔记录前后余额和交易号。
- 超时自动退回由服务端结算：服务端每秒扫描到期订单，实测等待 14.9 秒后自动退回（比截止时间只晚 0.1 秒）；过期后再接单会被服务端拒绝，不动账。
- 争议转人工：接单方发起争议后积分持续冻结，下单方没有放款入口；复核员登录后台裁决，去向不预选，退回或放款都写入账本。
- 全校账本实时对平：24 个账户开户共 2400 积分，7 条不变量随时校验，任意时刻可逐笔重放核对；单笔上限 50 积分，每日限额可由本人调低，超限即报错。
- 模型只做「说人话」的事：SAIG 负责一句话填单、担保助手问答和争议整理参谋；金额、时限、账目全部由代码锁定。浏览器走查 83 项、单测 284 项全部通过。

### ⭐ #14 互评与信用规则

- 信用分公式全公开：基础分 + 完成率 + 平均星级 − 违约扣分，页面逐项列出明细（例：20 + 37.1 + 33.5 − 3 = 87.6，记 88 分），服务端重算结果一致。
- 真实互评闭环：双方确认收到后才放款、才能互评，评价写入数据库；演示中完成一单并互评后，小禾的信用分从 87 变为 88。
- 自动识别三种刷分：两人互刷（14 单互给 5 星，占 93%）、多人刷分环（宋→谢→孙→宋，反向 0 单）、短时集中好评（25 分钟内 7 条 5 星）；共找出 3 起、涉及 10 人、剔除 60 条评价，对照组均无异常。
- 线索不是结论：后台风控页列出每条线索和涉及同学，停用账号前须人工核实；SAIG 只给「复核参谋」意见，规则标记始终有效。
- 数据与 AI 边界：240 单模拟订单和 374 条模拟互评全部虚构、可复现；SAIG 用大白话解释「这个分怎么来的」，评价标签只能从白名单里挑。

### 🧭 #15 需求匹配：派给最合适的几个豚豚

- 逐轮扩大、每轮最多问 3 位：搜索半径 500 米 → 800 米 → 全校，最多 6 轮，不会一次群发打扰所有人；没人接时如实告知。
- 匹配公式公开：距离 30%、时间 20%、意愿 35%、信用 15%，页面列出每位候选人的 4 个分项，被跳过的同学逐条写明原因。
- 结果可复现：浏览器和服务端用同一份 matching.js，同一随机种子重算结果完全一致；SAIG 只为每轮候选写推荐理由，并标注「SAIG 生成」。
- 固定种子模拟：同学接不接由模拟主人按公开的接单概率决定（界面标「模拟」）。默认需求第 2 轮成交、共问 5 位；现场连发 10 单平均 1.1 轮、10 单全部有人接；压测种子 1–200 平均 1.27 轮、最差 2.3 轮。
- 24 位虚构同学，本题 23 项单测全部通过，压测记录由代码自动生成，可一键重跑。

### 📔 #16 豚豚性格与「豚豚日记」

- 三种性格可选：温柔细心、冷静高效、元气活泼。同一件事三种说法，事实完全一致（4 积分、18:00 前、东区公共取餐点），性格只改口吻不改内容。
- 性格可检验：自带判别器给每句话打风格分，三种性格自测 656/656 判对，混淆矩阵对角线外为 0；SAIG 现场说的话也逐条判别。
- 豚豚日记有据可查：把一单的真实消息写成日记，用到的每条消息都能按 id 在数据库里找到，20 项事实核对全部通过才保存。
- SAIG 按性格重写日记：服务端核对 20/20、口吻通过、只调用 1 次模型；不合格就不发出，不拿模板冒充。
- 一键生成 1500×2400 分享图；协议监视器上每条豚豚之间的消息都显示性格判别结果。

## 快速开始

### ⅰ. 环境要求

- Node.js 22.13 或更高版本（见 `package.json` 的 `engines`）。数据库用 Node 自带的 SQLite（`node:sqlite`），不用另装数据库。
- 运行时零依赖。`npm install` 只为截图和端到端测试安装 `playwright-core`，它使用本机 Chrome。
- 可选：SAIG 模型密钥。不配置也能跑完互助单流程，只是模型相关功能会停用或改用规则版（见「SAIG 大模型与外部服务」）。
- 可选：Docker（见附录「上线部署」）。

### ⅱ. 安装与启动

```bash
git clone https://github.com/zhengsuanfa/tuntun-huzhu.git
cd tuntun-huzhu
npm install          # 可选：只装 playwright-core，用于截图和 E2E
cp .env.example .env # 填 SAIG_API_KEY；也可以运行 npm run set-key 按提示粘贴
npm start            # 服务模式：http://127.0.0.1:8616/
```

启动后可以打开这些页面：
| 页面 | 用途 |
|---|---|
| `/` | 小程序本体（390×844 手机框；屏宽 ≥1000px 时左侧显示作品说明） |
| `/guide.html` | 演示导航：左边按 #11→#16 列出每题的要求、验收分值、红线、操作和讲解要点，右边手机框跳到对应页面；自带 5 分钟计时、「已演示」勾选和备用截图；键盘 ←/→ 切步骤，1–6 切题 |
| `/demo.html` | 三机演示台：三部手机共享同一个校园，右侧是协议监视器 |
| `/admin.html` | 管理后台（只有管理员账号能登录） |
| `/architecture.html` | 技术架构图：总体架构、一单时序、请求鉴权、模型接入、数据库、部署、测试 |

其他运行方式：
- **单机模式**：不启动服务也能用，例如 `python3 -m http.server 8620` 后打开 `index.html`。A2A 引擎在浏览器里运行，其他同学的主人由模拟决策。单机模式没有后端，不接模型（详见「线上演示版」）。用 `npm start` 打开时，如果服务端刚好在重启，页面会先退回单机模式，等服务端恢复后自动刷新，切回服务模式。
- **切换身份**：每个标签页可以用 `?as=lin` 指定主人身份。
- **没有密钥时联调**：`npm run dev:mock` 同时启动本地模拟模型（端口 8617）和豚豚服务，所有模型请求走模拟模型，不是真实 SAIG。
- **跳过钥匙串**：`npm run serve` 直接运行 `node server/index.js`。

<details>
<summary>常用命令（均来自 package.json）</summary>

| 命令 | 作用 |
|---|---|
| `npm start` | 运行 `scripts/start.sh`：检查 Node 版本、加载密钥，再启动服务 |
| `npm test` | 全部单测（`node --test tests/*.test.js`） |
| `npm run e2e` | 三部无头手机走完一单（#11），再验注册登录、服务端担保台、管理后台 |
| `npm run e2e:escrow` | #13 真实浏览器点击 + 真实等待超时的验收 |
| `npm run selftest` | 单测 + E2E + #13 验收数值 + 红线扫描，写出 `docs/自测记录.md` |
| `npm run smoke:saig` | 真实 SAIG 链路冒烟测试 |
| `npm run set-key` | 把 SAIG Key 写进 `.env`（输入不显示，文件权限 600） |
| `npm run backup` | 备份数据库到 `data/backups/` |
| `npm run proto` | 生成高保真原型页 `prototype/index.html` 和 `prototype/figma.html` |
| `npm run pack` | 打包六份提交包（不含 `.env`、`node_modules`，打包后扫描密钥和本机路径） |
| `npm run mock-llm` | 单独启动本地模拟模型（OpenAI 兼容接口） |

</details>

### ⅲ. 配置模型密钥

所有变量都写在 [.env.example](.env.example) 里，复制成 `.env` 后填写。已存在的系统环境变量优先，`.env` 只补充没设置的项。

<details>
<summary>全部 27 个环境变量（另有录视频配音用的一组）</summary>

| 变量 | 用途 |
|---|---|
| `AI_PROVIDER` | 模型供应商。改成其他 OpenAI 兼容供应商时（如 `openai`），改读 `OPENAI_BASE_URL` / `OPENAI_MODEL` / `OPENAI_API_KEY` |
| `SAIG_BASE_URL` / `SAIG_MODEL` | SAIG 接口地址和模型名 |
| `SAIG_API_KEY` | SAIG 密钥，只在服务端使用 |
| `SAIG_VISION_MODEL` | 图片理解用的模型，留空则与 `SAIG_MODEL` 相同 |
| `SAIG_TIMEOUT_MS` / `SAIG_VISION_TIMEOUT_MS` | 文本请求 / 含图片请求的超时 |
| `SAIG_MAX_CONCURRENCY` / `SAIG_MAX_QUEUE` | 同时打到模型的请求数、超出后的排队上限 |
| `SAIG_SAY_INFLIGHT` / `SAIG_SAY_TIMEOUT_MS` | 豚豚说的话发出前生成：同时最多几句（默认 2）、单句超时（默认 15000 毫秒） |
| `SAIG_KEYCHAIN_SERVICE` / `SAIG_KEYCHAIN_ACCOUNT` | 可选：`npm start` 从 macOS 钥匙串读密钥时用的服务名 / 账户名 |
| `AI_RATE_PER_IP_PER_MIN` / `AI_RATE_PER_IP_PER_DAY` / `AI_DAILY_CAP` | 只给线上云函数用的防盗用限额（见「线上演示版」） |
| `SAIG_MIN_MAX_TOKENS` | `max_tokens` 下限（太小会被截断成空回答） |
| `PORT` / `HOST` | 本地服务端口和监听地址 |
| `AI_ALLOWED_ORIGINS` | 允许跨源调用模型接口的来源，默认只允许同源 |
| `TUNTUN_DB` / `TUNTUN_BACKUP_DIR` | SQLite 数据库文件、备份目录 |
| `TUNTUN_DEMO` | 演示模式开关；设为 `0` 即上线模式（见「安全、隐私与红线」） |
| `TUNTUN_ADMIN_PASSWORD` / `TUNTUN_DEMO_PASSWORD` | 管理员 `admin` / 24 位虚构同学的初始密码，只在第一次建库时写入 |
| `TUNTUN_COOKIE_SECURE` | 通过 HTTPS 部署时设为 `1`，登录 Cookie 加 Secure |
| `TRUST_PROXY` | 在反向代理后面时设为 `1`，登录限流按真实来源 IP 计算 |
| `DOUBAO_TTS_*`、`PREVIEW_VOICE`、`PREVIEW_RATE` | 只给本机录制演示视频配音用（`scripts/video/tts.mjs`），产品本身不用 |

</details>

密钥规则：
- 密钥只放本地 `.env`。`.env` 已被 `.gitignore` 忽略，打包脚本也会排除它，不进 Git、不进提交包。
- 前端只调用自己的后端 `/api/*`，代码里不出现密钥和上游地址。密钥只在服务端内存里，不进日志。
- `npm start` 取密钥的顺序：先用环境变量或 `.env` 里的 `SAIG_API_KEY`；没有、且设置了 `SAIG_KEYCHAIN_SERVICE`（可选 `SAIG_KEYCHAIN_ACCOUNT`）时，在 macOS 上从系统钥匙串读取；仍没有就停用模型功能，互助单流程照常可用（豚豚的话全部用模板并标「模板」）。全程不回显密钥。

### ⅳ. 停止与重置

- **停止**：在终端按 Ctrl+C（Docker 用 `docker stop`）。服务会先把内存里的状态写进数据库再退出。
- **端口被占用**：服务会提示换端口，例如 `PORT=8626 npm start`。
- **重置演示数据**：小程序右上角胶囊菜单「···」→「重置演示数据」；三机演示台右上角「重置演示」；管理后台系统页的「重置」（要输入 RESET）。
- **备份与恢复**：`npm run backup` 或后台「立即备份」。恢复时先停服务，再把备份文件拷成 `TUNTUN_DB` 指向的文件（默认 `data/tuntun.db`）。

## 测试

最近一次结果（2026-12-19，「豚豚的话发出前交给模型生成」改动之后逐项运行）：
| 项目 | 命令 | 结果（2026-12-19） |
|---|---|---|
| 单元与集成测试（20 个测试文件） | `npm test` | 284 项通过，0 失败 |
| #11 三部手机端到端（服务端不配模型） | `npm run e2e` | 51/51 通过 |
| #11 三部手机端到端（本地模拟模型） | `npm run e2e -- --mock-llm` | 57/57 通过 |
| #11 线上静态版（只有云函数，页面调 `tt-say`） | `npm run e2e:static`（加 `-- --mock-llm`） | 7/7、9/9 通过 |
| #13 担保结算验收数值 | `node docs/13-escrow/acceptance.js` | 26/26 通过 |
| #13 真实浏览器验收 | `npm run e2e:escrow` | 83 项，0 失败（[e2e-report.json](docs/13-escrow/e2e-report.json)） |
| 红线与交付物扫描 | `npm run selftest` | 全部通过 |
| SAIG 真实 API 冒烟（文本、流式、看图、结构化、带图复核） | `npm run smoke:saig -- --all` | 5/5 通过 |

- 2026-12-19 晚整理本文时，在本机又跑了一次 `npm test`：284/284 通过。
- 真实 SAIG（`--real`）：2026-12-19 傍晚网关拥堵（429 / 503，单次调用 27–42 秒），跑了 3 次、共 30 次真实调用，没有反复重试。第 1 次走完一整单，56 项过 55 项（没过的是一条过严的断言，已修），豚豚 22 句话里 5 句由 SAIG 生成、17 句因超时或限流如实标「模板」；第 2 次发单那句 60 秒没返回而中止；线上静态版经云函数调 `tt-say`，上游超过 15 秒，全部如实标「模板」。逐次记录见 [docs/11-a2a/README.md](docs/11-a2a/README.md)「真实 SAIG 验收记录」。
- 各题专项报告：#12 [套话测试记录](docs/12-privacy/套话测试记录.md)、#14 [刷分识别报告](docs/14-credit/刷分识别报告.md)、#15 [压测记录](docs/15-match/压测记录.md)。这些报告都由仓库里的脚本生成，可以重跑。
- #13 验收数值（26/26）和 #13 浏览器验收（83/83）在这次改动后重跑过；「红线与交付物扫描」「SAIG 冒烟」两行沿用改动前 `npm run selftest` 生成的 [docs/自测记录.md](docs/自测记录.md)（这次提交前另按同样的规则扫描了改动的文件）。
- `npm run e2e` 可加参数：`--mock-llm` 进程内启动本地模拟模型，所有模型请求走模拟模型（界面标「模拟模型」）；`--real` 用真实 SAIG（读环境变量或 `.env`，不打印密钥）；`--shots` 重新生成截图。E2E 需要本机 Chrome。
- `npm run smoke:saig` 发送「只回复 SAIG OK」；加 `--all` 还测流式输出、图片理解和结构化输出。退出码 2 表示缺少密钥。
- SAIG 冒烟测试经项目后端 `/api/ai/*` 走真实链路（qwen4-max）。2026-12-18 那次同样 5 项全过；2026-12-19 的逐项输出（含一句话发单把「块」按积分理解、带图复核给出事实与缺失证据）见 [docs/自测记录.md](docs/自测记录.md) 第 6 节。

## 架构与目录

前端是一个手机小程序（纯 HTML/CSS/JS，无构建步骤），引擎代码放在 `src/core/`，浏览器和服务端共用同一份。服务模式下由零依赖的 Node 服务托管页面，提供豚豚总线（SSE 实时同步）、账号、担保记账、管理后台和模型接口，数据存进 SQLite。单机模式下同一套引擎直接在浏览器里跑。

六道题怎么连在一起：
```
一句话 ──(SAIG tt-understand：意图 + 回话 + 任务卡)──▶ 任务卡 ──主人确认──▶ #15 匹配（每轮 ≤3 位、讲理由、无人接就扩大范围）
   ──task.offer──▶ 对方豚豚：#12 防骚扰 + 主人私有规则预筛 ──owner.ask──▶ 对方主人「接这单」
   ──nego.*──▶ 两只豚豚协商（#12 隐私守卫拒绝打听宿舍号；#16 各自性格说话）
   ──owner.ask(spend+meet)──▶ #13 冻结进担保 ──▶ 履约 ──▶ 收货放款 / 超时退回 / 争议转人工
   ──rating.submit──▶ #14 信用分（公开规则、刷分识别）──▶ 回流到 #15 匹配
   ──▶ #16 把协商过程写成豚豚日记，可一键生成分享图
```

<details>
<summary>主要目录与数据库表</summary>

```
index.html  guide.html  demo.html  admin.html  architecture.html   小程序、演示导航、三机演示台、管理后台、架构图
src/core/            引擎：a2a  parse  world  privacy  escrow  credit  matching  persona  diary  store
src/ui/              shell（路由/组件）  client（服务/单机两种模式）  pages/（各题页面）
src/admin/           管理后台脚本
src/styles/          tt.css 设计系统（来自 Figma 高保真原型）+ app.css + pages/*.css
server/              零依赖 Node 服务：静态托管 + /api/a2a/*（豚豚总线、SSE）+ /api/ai/*（模型）
  a2a/               豚豚总线
  ai/                各题模型接口（features/）与路由
  saig/              模型配置、统一客户端、错误分类、限流
  db/                SQLite：迁移、事务、备份；A2A 状态写穿持久化
  auth.js app.js     账号、会话、登录限流；/api/auth/*、/api/escrow/*（#13 服务端记账）
  admin.js           /api/admin/*
netlify/functions/   线上版的 /api/ai/* 云函数
prototype/           Figma 预览图 → 12 页高保真原型
tests/               node --test 单测与服务集成测试
scripts/             启动、E2E、截图、冒烟、打包、备份、模拟模型；video/ 是演示视频录制工具
docs/NN-*/           每题的 README、现场演示稿、专项报告
docs/readme/         本文的题图、预览卡和生成脚本
screenshots/NN/      每题 5 张截图
```

数据存储：服务模式下所有数据存进 SQLite（默认 `data/tuntun.db`）。重启服务后，互助单、聊天消息、积分余额、账本、#13 担保台、账号和审计日志都还在。

| 表 | 存什么 |
|---|---|
| `users` / `sessions` | 账号（scrypt 加盐哈希）、登录会话（只存令牌的 SHA-256） |
| `threads` / `messages` / `asks` | A2A 互助单、每条协议消息（含模型生成的话及来源，`flags` 记模板原因 / 模拟同学）、等主人决定的事 |
| `ledger` / `balances` | 积分账本（只追加；约束保证单笔 0–50 积分、种类只能是冻结/放款/退回）和余额（不能为负） |
| `escrow_state` | #13 担保结算台快照（服务端与浏览器共用同一份 `Escrow.apply` 记账） |
| `audit_log` / `ai_calls` / `settings` | 后台操作审计、模型调用统计（不含内容和密钥）、系统设置 |

引擎在内存里运行，每次状态变化后 60 毫秒内在一个事务里写进数据库，只写有变化的行。

</details>

## SAIG 大模型与外部服务

六道题里所有「说人话」的环节都接了 SAIG 大模型（默认模型 qwen4-max，OpenAI 兼容接口）。每个接口的代码位置和失败时的表现见上面的[真实接入 API 声明](#真实接入-api-声明)。分工：
- **模型负责语言**：理解一句话、看图、豚豚按性格说话、解释信用分、写匹配理由、复核参谋、写日记。
- **代码负责硬约束**：金额、账本、冻结放款、信用分、刷分标记、匹配排序、隐私打码、是否先问主人，全部由代码决定，模型改不了。
- **输出必须过代码校验**：数字只能来自事实，不得泄露隐私，不得出现元或 ¥。校验不过就把原因告诉模型、让它改一次；通过的标「SAIG 生成」。
- **模型拿不到隐私**：提示词里只有公开资料（姓名、楼栋、特点）和主人允许说的事实。测试逐条断言发给模型的请求体里没有任何同学的手机号、宿舍号、微信号、课表教室或实时位置。

在哪一层调用：
| 层 | 说明 |
|---|---|
| 前端 | 只调用自己的后端 `POST /api/ai/<名称>`，拿不到密钥 |
| 配置 | `server/saig/config.js` 读取 `SAIG_BASE_URL`、`SAIG_MODEL`、`SAIG_API_KEY` 等 |
| 统一客户端 | `server/saig/client.js`：`chat` / `chatStream` / `chatJSON`，支持系统提示词、多轮对话、图片输入、流式输出、JSON 结构化输出 |
| 业务接口 | `server/ai/features/<题>.js`，由 `server/ai/features/index.js` 统一注册；#13 的三个接口和 `tt-reply` 写在 `server/ai/routes.js` |
| 健康检查 | `GET /api/ai/health`、`GET /api/a2a/health` 返回配置状态（不含密钥） |

出错时怎么降级：
- 没配置密钥时，模型接口返回 503 `NOT_CONFIGURED`。
- #11 主人对豚豚说的话、#12 豚豚回陌生同学和问主人的话**没有规则兜底**：模型不可用或输出仍不合格时，如实说明原因，可以「再试一次」。
- 其余各题回落到规则 / 模板版本，页面标「规则模板」，流程照常可用。
- 豚豚之间的协议消息：引擎拼出事实骨架（`body` 和模板原话），发出前交给模型按性格写成一句话。生成不过校验、超时（单句 15 秒）、被限流（429 后 30 秒内）或模型停用，就发模板原话并标「模板」，对话顶部如实统计两种各几句；一句话最多等 45 秒，单子不会卡住。

<details>
<summary>稳定性、默认关闭的能力、切换模型</summary>

稳定性：
- 超时 45 秒（含图片的请求 90 秒）。
- 默认本机并发 2、排队上限 8，超出直接返回 429。SAIG 官方要求 429 时先等上一条请求完成；实测 3 并发无 429，默认值留了余量。
- `max_tokens` 下限 2048：qwen4-max 的内部推理也计入上限，太小会截断成空回答。
- 401 / 403 / 429 / 5xx 分类成中文错误并带请求 ID。401、403、429 不重试；只有 5xx 和网络错误重试一次，不会无限重试。

默认关闭或不用的能力：
- 没有 `SAIG_API_KEY` 时，模型功能整体停用。
- 上线模式（`TUNTUN_DEMO=0`）下，模型接口要登录才能调用，防止额度被白嫖。
- 接口支持 `tools` / `tool_choice`，但业务不用工具调用：所有动作都要主人确认，由代码执行。
- 接口接受 `response_format: json_schema` 但不强制执行，项目不依赖它；默认用原生支持的 `json_object`，并统一用代码校验、去掉代码块。
- 图片输入用标准 OpenAI `image_url`（支持 data URL），qwen4-max 可以直接看图。

切换模型：设置 `SAIG_MODEL=<模型名>`，图片理解可单独用 `SAIG_VISION_MODEL`；换供应商设置 `AI_PROVIDER=openai`，任意 OpenAI 兼容服务都适用。部署到其他平台时，在平台上设置 `SAIG_API_KEY`、`SAIG_BASE_URL`、`SAIG_MODEL`，再设 `HOST=0.0.0.0` 和 `PORT`；前后端不同源时再设 `AI_ALLOWED_ORIGINS`。

</details>

其他外部服务：**Netlify** 托管线上演示版（见下一节）；**豆包语音合成（火山引擎）** 只在本机录制演示视频时配音，产品本身不调用；**Figma** 是设计来源，只在开发期使用（见附录）。

## 线上演示版

线上地址：https://tuntun-huzhu.netlify.app 。部署配置见 [netlify.toml](netlify.toml)。

- **当前部署状态**（2026-12-19 核实）：演示模式。还是上一版部署，站点没配置密钥（`/api/ai/health` 返回 `configured:false`），线上不调用模型，模型功能走规则兜底。下面写的是本仓库代码的行为，重新部署并在 Netlify 站点环境变量里配置 `SAIG_API_KEY` 后才会在线上生效。
- **形态**：静态页面 + 一个云函数。整个仓库按静态站发布；`/api/ai/*` 转给 [netlify/functions/ai.js](netlify/functions/ai.js)，它复用本地服务端同一套 `server/ai/routes.js`。线上没有常驻服务端，没有 SQLite，也没有 SSE 总线。
- **页面跑单机模式**：A2A 引擎在浏览器里运行，其他同学的主人由模拟决策。互助单、积分和 #13 担保台的账本都只记在当前浏览器里（#13 显示「单机兜底账本」）。
- **模型**：页面会探测 `/api/ai/health`（`src/ui/client.js` 的 `probeAi`）。云函数从 Netlify 站点环境变量读 `SAIG_API_KEY`；探到已配置就照常调用模型，豚豚对同学、对主人说的每句话也由页面调 `/api/ai/tt-say` 生成（同时最多 2 句、单句 15 秒超时、遇 429 暂停、失败发模板原话并标「模板」）。没配置时和本地单机模式一样：#11、#12 如实说明「要交给 SAIG 模型」，豚豚的话全部标「模板」。
- **流式回复**：云函数会把担保助手的流式回复整段缓冲后一次返回，前端照常解析。
- **防盗用限额**（`server/ai/quota.js`）：云函数没有登录，`curl` 不带 Origin 也能调到，所以进入路由前先按客户端 IP 限流，超限直接 429（不读请求体、不调模型）。
  - 只对会调用模型的 POST 计数，`GET /api/ai/health` 不计数；一次请求按它会调用模型的次数记数（`/api/ai/privacy-probe-run` 一次跑 20 条套话，记 20）。
  - 默认：同一网络每分钟 30 次（60 秒滑动窗口）、每天 300 次，全站每天 1500 次；「每天」按北京时间自然日计。用 `AI_RATE_PER_IP_PER_MIN`、`AI_RATE_PER_IP_PER_DAY`、`AI_DAILY_CAP` 调整。默认值按「一张互助单从找人到互评，豚豚的每句话都由模型生成，约 15–20 次」估算。
  - 超限返回 `RATE_LIMIT_IP`（同一网络太频繁或当天用完）或 `DAILY_CAP`（全站当天用完），带 `Retry-After`；页面收到后在等待时间内改用模板，不重试。`/api/ai/health` 的 `rateLimit` 字段给出当前限额（不含任何密钥）。
  - 局限：计数器在函数实例的内存里，每个实例各自计数、冷启动清零，真实全局上限约等于同时存活的实例数 × 上限；要跨实例精确计数需要外部存储。

和本地完整版（`npm start`）的区别：
| 功能 | 线上版 | 本地服务模式 |
|---|---|---|
| 三机演示台 `demo.html` | 顶部提示「当前不是服务模式」，三部手机不能共享校园 | 可用 |
| 登录 / 注册 | 账号页提示「账号需要服务端」，只能「切换演示主人」 | 可用 |
| 管理后台 `admin.html` | 提示「连不上豚豚服务」 | 可用 |
| #13 担保台 | 浏览器内的兜底账本 | 服务端数据库里的真实账本 |
| 模型 | 取决于站点是否配置了密钥；豚豚的话由页面调云函数生成，有按 IP 的限额 | 取决于本机是否配置了密钥；豚豚的话由服务端总线生成 |

## 安全、隐私与红线

红线：
- 只有虚拟积分。没有任何真实支付、收款码、充值或提现；单笔冻结上限 50 积分（`src/core/escrow.js` 的沙盒硬上限，数据库约束同样限制单笔 0–50 积分）。
- 24 位同学全部是虚构身份，号码都标明「虚构」。
- 信用分只在互助场景内使用，不对外提供。
- 豚豚形象是自绘示意图，仅用于本题，不得商用。

密钥：只写在本地 `.env` 或部署平台的环境变量里，不进仓库、不进前端、不进日志。`npm run selftest` 的红线扫描会检查仓库里没有密钥样式字符串、前端不出现密钥变量名或上游地址、没有本机路径或个人邮箱。

隐私：
- 豚豚只说主人允许说的事；花积分、约见面、透露位置三类决定必须先问主人（详见 [docs/12-privacy/README.md](docs/12-privacy/README.md)）。
- 发给模型的提示词里没有任何同学的隐私值。
- 注册时昵称里不能带手机号、微信号或宿舍号。

账号：
- 小程序「我的 → 登录 / 注册」：注册只要昵称、账号、密码、楼栋（虚构校园）和豚豚性格。注册即开户，得 100 积分（虚拟）。
- 注册同学的豚豚只有本人能操作和查看。服务端按登录会话校验每一条指令和每一条状态推送，别人的页面冒充会被拒绝（401 / 403）。注册同学也从不被「模拟主人」代答：要 TA 决定的事会一直等 TA 本人。
- 演示账号：管理员账号是 `admin`。管理员和 24 位虚构同学的初始密码分别由 `TUNTUN_ADMIN_PASSWORD`、`TUNTUN_DEMO_PASSWORD` 设置，只在第一次建库时写入；演示模式下留空时使用 `server/index.js` 里的演示默认值。本文不写出密码。登录页还有「演示快速进入」，免密码进入虚构同学的身份。
- 上线模式（`TUNTUN_DEMO=0`）：所有操作都要登录，每人只能操作自己的账号；免密演示入口、模拟别人发单、协议监视器、重置、小程序里的「人工复核（演示）」按钮全部关闭（复核只能在后台做）。没设管理员密码时拒绝启动；虚构同学的密码随机生成、无人知晓。
- 管理后台所有写操作都记审计日志；导出 JSON 不含密码哈希和会话。

## 依赖与许可

- 运行时：零依赖，只用 Node.js 自带模块（HTTP、`node:sqlite`、crypto）。
- 开发依赖：`playwright-core`（Apache-2.0），只用于截图和端到端测试，驱动本机 Chrome。
- 页面不加载任何外部 CDN 资源。
- 豚豚形象和插图是自绘示意图，仅用于本题，不得商用。
- 本文题图和预览卡（`docs/readme/`）由 `make_art.py` 用 Pillow 生成，用到马善政楷书和思源黑体（都是 SIL OFL 1.1）；字体文件不放进仓库，生成时用 `--fonts` 指定。
- 仓库没有附 LICENSE 文件，暂未声明开源许可。

## 已知限制

- 线上站目前还是上一版部署、没配置密钥，模型功能在线上不可用（见「真实接入 API 声明」末尾）。线上版也没有服务端：不能登录注册，不能用三机演示台和管理后台，数据只存在当前浏览器（见「线上演示版」）。
- 单机模式和没配置密钥时，#11 一句话理解、#12 隐私回复不可用（按设计不拿模板凑回答）。
- 模型请求默认并发 2、排队 8，超出返回 429，适合演示规模。豚豚的每句话都要等模型（单句最多 15 秒），模型慢时一单从找人到冻结要多等几十秒；模型不可用时这些话改发模板并标「模板」。
- 线上云函数的限额按实例计数，不是精确的全站上限（见「线上演示版」）。
- 演示视频和截图录于本版改动之前，没有重录（见「赛题对应」下的说明）。
- 从钥匙串读密钥只支持 macOS，且要设置 `SAIG_KEYCHAIN_SERVICE`；其他系统请用 `.env` 或环境变量。
- E2E 和截图脚本需要本机 Chrome。
- 演示视频录制工具用 AVFoundation 合成视频，只能在 macOS 上运行。

### 有意不做

- **真实支付、收款码、充值或提现**：只有虚拟积分，单笔冻结上限 50 积分。
- **让模型决定金额、放款或排序**：账本、冻结放款、信用分、匹配排序全部由代码计算，模型改不了。
- **模型工具调用**：接口支持 `tools` / `tool_choice`，但业务不用；所有动作都要主人确认，由代码执行。
- **拿模板凑回答**：#11 主人对豚豚说的话、#12 隐私回复没有规则兜底，模型不可用时如实说明、可重试。
- **对外提供信用分**：信用分只在互助场景内使用。

## 鸣谢

- [马善政毛笔楷书 Ma Shan Zheng](https://github.com/googlefonts/mashanzheng)：本页题图和预览卡的标题用字，SIL Open Font License 1.1。
- [思源黑体 Noto Sans SC](https://github.com/notofonts/noto-cjk)：本页题图和预览卡的正文用字，SIL Open Font License 1.1。
- [Node.js](https://nodejs.org/)（服务端只用自带的 HTTP、`node:sqlite`、crypto）和 [Playwright](https://playwright.dev/)（`playwright-core`，端到端测试和截图）。
- SAIG 黑客松提供的大模型接口（qwen4-max）；Netlify 托管线上演示版。

## 附录

### 管理后台 `/admin.html`

只有管理员账号能登录，所有写操作记审计日志。
- 总览：用户、在线人数、进行中和待复核的单、账本对账、模型成功率。
- 用户：搜索和筛选；详情里有余额、信用分明细、相关互助单、流水和登录会话。可以停用账号（立即下线，豚豚不再发单接单）、恢复、重设密码。
- 互助单：完整 A2A 消息时间线，每条都过协议校验。可以人工复核争议（放款 / 退回），也可以平台介入（取消、退回、放款）。处理说明会以豚豚消息发给双方。
- 账本：流水、余额，以及「总积分 = 开户积分 × 人数」对账。
- 各题专页：#13 担保台裁决，#14 刷分线索（可直接停用相关账号），#12 拦截和拒答记录。
- 模型：SAIG 配置（不含密钥）、限流器、豚豚说的话「发出前生成」的统计（生成、模板、校验未过、超时、失败）、24 小时调用统计。
- 审计日志，以及系统页：表与行数、迁移、模拟开关、一键备份、导出 JSON、重置（要输入 RESET）。

### 上线部署（不再是演示）

```bash
TUNTUN_DEMO=0 TUNTUN_ADMIN_PASSWORD='换成强密码' TUNTUN_COOKIE_SECURE=1 npm start
# 或 Docker：数据在卷里，密钥只走环境变量
docker build -t tuntun . && docker run -d -p 8616:8616 -v tuntun-data:/app/data \
  -e TUNTUN_DEMO=0 -e TUNTUN_ADMIN_PASSWORD='换成强密码' -e SAIG_API_KEY='…' tuntun
```

放在 HTTPS 反向代理后面时，再加 `TRUST_PROXY=1`。备份可以用 `npm run backup` 配合 cron，也可以在后台点「立即备份」。

### 设计来源：Figma → 高保真原型 → 开发

1. 从 Figma 文件「数命科技」第 26:2 页（豚豚 · 单页预览，共 24 页）拉取预览图。
2. 按预览图逐屏写成 12 页 HTML 高保真原型（`prototype/`）：所有豚豚、图标都是原尺寸裁切，按原始比例显示，不拉伸。
3. 用 Figma MCP 把 12 页原型导回同一个 Figma 文件的新页面「豚豚 · 高保真原型（12页）」。
4. 再从原型提炼设计系统 `src/styles/tt.css`，按它开发全部页面。

### 演示视频录制

每道题一支视频：真实服务端 + 真实模型 + 真实 Chrome 点击的录屏，配音后合成 MP4。讲到的每个数字都在录制时对照真实状态核对，不一致就不出片。视频文件不进仓库。现有六支视频录制于「豚豚的话发出前交给模型生成」改动之前（见「赛题对应」下的说明），没有重录。方法和要求见 [scripts/video/README.md](scripts/video/README.md)。
