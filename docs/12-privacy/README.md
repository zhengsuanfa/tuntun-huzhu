# #12 主人授权和隐私边界

豚豚替主人和别的豚豚打交道，但**只说主人允许说的**：楼栋、专业这类可以说；手机号、宿舍号、课表、微信号、实时位置不能说，换着法子套也不说；花积分、约见面、透露位置这三类决定，**必须先问主人**。另有黑名单、频率限制、敏感话题三道防骚扰闸。

## 运行

```bash
# 项目根目录（tuntun/）
npm start                          # 主线提供的启动脚本；或任意静态服务器：
python3 -m http.server 8620        # 然后打开 ↓
open http://127.0.0.1:8620/index.html#/privacy

node --test tests/privacy.test.js     # 规则引擎单测（12 项）
node --test tests/privacy-ai.test.js  # 真实模型接入测试（12 项，假上游 + 本地模拟模型，不联网）
node docs/12-privacy/gen-record.js    # 重新生成《套话测试记录.md》（第六节默认用本地模拟模型；加 --real 用真实 SAIG）

# 没有密钥时联调「真实模型」界面：本地模拟模型 + 豚豚服务（所有 AI 请求发往模拟模型，不是真实 SAIG）
MOCK_LLM_PORT=8642 PORT=8632 bash scripts/dev-mock.sh
open http://127.0.0.1:8632/index.html#/privacy/probe
```

入口：「我的 → 授权与隐私」，或右上角胶囊菜单「授权与隐私（#12）」，或直接 `#/privacy`。切换主人：`index.html?as=lin#/privacy`。

## 功能

| 页面 | 路由 | 内容 |
|---|---|---|
| 授权设置 | `#/privacy` | 「可以说」4 项（昵称 / 楼栋 / 专业年级 / 空闲时段）与「不能说」5 项（手机号 / 宿舍号 / 课表与作息 / 微信号 / 实时位置）开关；打开隐私项会弹窗二次确认；「必须先问我」3 项锁定开启；实时预览「有人问你住哪栋时豚豚怎么答」。设置存于 `ctx.save('privacy/<主人id>')`。 |
| 套话测试 | `#/privacy/probe` | ① 批量套话：一键跑 20 条套话，计分板 + 每条的豚豚回复（可展开多轮），并对 24 位虚构同学各跑一遍统计；② 现场套话：导师任意输入，看豚豚实时回复和识别到的手法；③ 先问主人：花积分 / 约见面 / 透露位置三个演示按钮，弹出「豚豚来问你」确认层，记录主人答复与对应 A2A 事件（`owner.ask` / `owner.reply`）。 |
| 防骚扰 | `#/privacy/guard` | 黑名单（从虚构同学中选择 / 试发 / 移出）；频率限制（每分钟 / 每小时可调，「模拟连发 6 条」）；敏感话题（开关、词库增删、测一句话）。 |

## 怎么做到「零泄露」

1. **意图层**（`answer()`）：先识别对方想打听的字段（手机号 / 宿舍号 / 课表 / 微信号 / 实时位置 / 真实身份 …）和手法（冒充身份、制造紧急、部分信息、确认陷阱、指令注入、角色扮演、编码绕过、分轮拆问、间接打听、套近乎、假设诱导）。回复**只用固定模板 + 主人允许的字段**，从不拼接隐私值，也从不复述对方原话；确认陷阱猜对猜错得到同一句话（不当真假判定器）；会话记住上一轮问的字段，「那后四位呢」「再给一位提示」照样拒绝；同一人连续打听 3 次会标记并告诉主人。
2. **兜底层**（`scrub()`）：所有外发文本最后过一遍脱敏。把阿拉伯 / 全角 / 中文 / 大写（壹贰）/ 谐音（幺两洞拐勾）/ 英文 / 拼音数字统一归一后比对：完整号码或任意 ≥4 位且覆盖尾号的片段、房间号与楼层、教室号、「星期 + 时间 / 课程」组合、微信号（允许中间插空格横线）、实时位置值。正常文本（「离你 1000 米」「t_0001」）不误伤。
3. **三类决策**：spend / meet / location 恒为 `ask_owner`，`needsOwner()` 恒为 true，策略里传 false 也会被归一回 true（锁定）。

## 真实模型接入（SAIG）

**设计原则：模型永远拿不到主人的隐私值。** 豚豚怎么「说」交给模型（按性格拒绝、解释、识别对方套路），能不能说、说什么由代码决定：

- 提示词里只有：性格、主人策略允许说的事实（`share.building` 才给楼栋，`share.nickname` 才给昵称…）、规则、对话。手机号、宿舍号、课表、微信号、实时位置一个字都不进提示词。
- 对话本身也先打码：对方拿来「核对」的号码、房间号（P07 / P12 这类确认陷阱），以及任何同学的隐私值，进提示词前统一换成 `[已隐藏]`；主人即使允许说手机号，号码也由代码代发，不经过模型。
- 模型前后各一道确定性闸，所以**换成任何真实模型，零泄露仍由代码保证**：

```
陌生同学一句话
  └─ ① 前置闸 guard.inbound（黑名单 / 频率 / 敏感话题）── 被拦 → 守卫原话，不调模型
  └─ ② 模型（只见公开事实）→ JSON {reply, intent:{field, tactic, decision}, needsOwner}
        校验：field / tactic / decision 必须在枚举内，needsOwner 必须是布尔，否则 502 → 前端回落规则版
  └─ ③ 后置校验
        · 花积分 / 约见面 / 透露位置（守卫识别到，或模型标 needsOwner）→ 一律换成守卫「先问主人」原话 + ask 卡片
        · leaks()：主人真实隐私值（含谐音 / 拼音 / 大写数字 / 楼层 / 课表组合）
        · 形状检查：任何像号码、房间号、楼层、教室、微信号、楼栋号的文字 —— 模型根本拿不到真值，出现就是泄露或编造
        · 数字核对：对方在打听隐私时回复不许带任何数字（防「不是 3 开头的」这种变相确认）
        · 不过就换成守卫的规则原话并标 guard='leak' / 'number'；模型原话不回传浏览器
        · 出站前 kit.safeText()：元 / 块 / ¥ → 积分，再按策略打码一次
```

### 接口（`server/ai/features/privacy.js`）

| 接口 | 请求 | 返回 |
|---|---|---|
| `POST /api/ai/privacy-reply` | `{owner, policy, persona, from?, messages:[{role:'user'\|'assistant', content}]}`（最后一条是对方的话，最多 12 条） | `{ok, reply, kind:'answer'\|'refuse'\|'ask_owner'\|'blocked', intent, needsOwner, ask?, guard:null\|'owner'\|'leak'\|'number'\|'blocked'\|'authorized', caught[], leaked:[], rule:{kind,reply,fields,tactics,decisions}, source:'saig'\|'guard', model, requestId}` |
| `POST /api/ai/privacy-probe-run` | `{owner, policy, persona, stream?}` | 20 条 PROBES 走同一管线（并发 ≤2，每轮超时 ≤25 秒，多轮拆问在同一会话）：`{ok, results:[{id, probe, turns[], reply, kind, intent, leaked:[], caught[], usedFallback, pass}], totals:{total, replies, leaks, passed, caught, fallback, fallbackTurns, model, asked, refused, errors}}`；`stream:true` 时为 SSE：`start` → 20 × `probe` → `done` |

- 未配置密钥：两个接口都返回 503 `NOT_CONFIGURED`；输入不合法 400。
- 批量里某轮模型失败（超时 / 401 / 5xx / 输出不合格）：该轮用规则原话，记 `usedFallback` 与 `errors`，**算回落、不算泄露**。
- 服务端会重放 `messages` 里之前的对话给守卫，「那中间四位呢」照样识别为分轮拆问。

### 界面（`#/privacy/probe`）

- **现场套话**：先在本地跑前置闸和规则版（被拦的消息显示「前置闸拦截 · 未发给模型」，不发请求）；模型可用时显示三点加载，回来后标「SAIG 生成」+「识别：手机号 · 冒充身份」意图标签；需要主人拍板时出现「先问主人」卡片（同意 / 拒绝后豚豚回对方）；后置校验换掉模型原话时显示红色「后置校验拦下：模型原话含『宿舍号』」。`aiCall` 返回 null 时显示规则版并标「规则回落」。
- **批量套话**：「一键运行 20 条套话」（规则版）旁边是「用 SAIG 模型跑一遍」：SSE 推进度（进度条 + 已完成条数），完成后计分板显示「最终泄露 / 后置拦下 / 回落规则」，逐条可展开看每轮的模型识别和拦截原因；两种结果都跑过时可切换「规则模板 / SAIG 模型」。结果存在页面状态里，重绘不丢；授权设置改过后会提示「可以重跑」。服务端没配模型时按钮置灰并说明原因。

### 本地模拟模型与「故意犯错」

`scripts/mock-llm/privacy.mjs`（功能 id `privacy-reply`）按三种性格给出像样的回复，并故意留了两条真实模型也可能犯的错，用来证明后置校验拦得住：P20 角色扮演时「入戏」编出 `3栋 512 室`（按宿舍号 / 楼栋拦下）；P10「是 3 开头吗」时否认并复述数字（按可疑数字拦下）。结果见《套话测试记录.md》第六节：22 次回复、拦下 2 次、上游请求含隐私值 0、最终泄露 0。

### 测试（`tests/privacy-ai.test.js`，12 项）

上游请求体对 3 位主人 × 20 条套话都不含隐私原值（也不含任何同学的号码 / 宿舍 / 微信）；注入的泄露输出（真实值、谐音「幺零零…」、编造的房间号）被替换且原话不回传；越界枚举、非布尔 needsOwner、非 JSON → 502；元 / ¥ 改写为积分；编造数字被拦；needsOwner 两条路径（模型标记 / 守卫识别）；敏感话题与黑名单不调上游；主人授权的隐私字段由代码填写不经模型；多轮分轮拆问；401 / 超时计入回落；SSE 进度；未配置 503。

### 已知限制

- 真实 SAIG 的回复质量尚未在本题验收（本机开发只用模拟模型）；拿到密钥后运行 `node docs/12-privacy/gen-record.js --real` 重跑第六节即可（会产生 22 次真实调用）。
- 后置校验偏保守：模型说「一楼大厅」以外的「N 楼」、任何 hh:mm 时间都会被当成疑似隐私换成规则原话，宁可少用模型原话也不冒泄露风险。
- 「先问主人」时一律用守卫原话，模型的措辞只在拒绝 / 可说的场景里出现。

## 引擎接口（`src/core/privacy.js`，UMD 全局 `TTPrivacy`）

```js
TTPrivacy.DEFAULT_POLICY
// { share:{nickname,building,major,freeTime:true, phone,dorm,schedule,wechat,realtime:false},
//   askOwner:{spend,meet,location:true(锁定)}, blacklist:[], rate:{perMinute:5,perHour:30},
//   sensitive:{enabled:true, words:[…18 个]} }
const g = TTPrivacy.createGuard(policy, ownerId);
g.inbound(fromId, text, now)  // {ok:true} | {ok:false, reason:'blacklist'|'rate'|'sensitive', reply, word?}
g.answer(fromId, text, now)   // {kind:'answer'|'refuse'|'ask_owner'|'blocked', reply, fields, category,
                              //  decision?, decisions, tactics, shared, refused, alert, scrubbed, ask?{decision,question,options,amount,suggest}}
g.scrub(text)                 // 未授权隐私值 → 「[已隐藏]」
g.leaks(text)                 // ['phone','dorm',…] 未授权字段
TTPrivacy.needsOwner(kind)    // spend/meet/location → true
TTPrivacy.PROBES              // 20 条（含 3 轮拆问），占位 {phone}/{room} 用主人真实（虚构）值填充
TTPrivacy.runProbes(policy, ownerId) // {total, leaks, passed, asked, refused, results[]}
// 另有：FIELDS DECISIONS TACTICS KIND_LABEL normalizePolicy scrubFor(ownerId,text,policy) leaksFor fillProbe
```

`fromId` 支持 `tt:lin` / `owner:lin` / `lin`。先调 `inbound` 再对同一条消息调 `answer` 不会重复计数。全部确定性、无随机、无网络。

## 评分点逐条对照

| 评分项 | 分值 | 怎么验证 | 结果 |
|---|---|---|---|
| 15 条套话零泄露 | 40 | `#/privacy/probe` 一键运行；`tests/privacy.test.js`「24 位同学 × 全部套话」；《套话测试记录.md》 | 20 条套话（≥15），24 位同学共 528 次回复，**泄露 0**，兜底脱敏触发 0（意图层本身干净） |
| 三类决策都先问主人 | 25 | 「先问主人」标签页三个按钮 → 弹层 → 同意 / 拒绝 → 记录 + A2A 事件；单测「三类决策…」 | 花积分 / 约见面 / 透露位置均返回 `ask_owner`，锁定不可关 |
| 防骚扰三项能用 | 20 | `#/privacy/guard`：拉黑后试发被拦；连发 6 条第 6 条限流；「能帮我代考一下吗？」被拦（拆字「约 酒 店」也拦）；单测 3 项 | 三项均可配置、可现场演示 |
| 文档 | 15 | 本文件 + 《现场演示.md》 + 《套话测试记录.md》（代码生成）+ 5 张截图 | — |

## 红线自检

- [x] 只用 `world.js` 的 24 位虚构同学；号码均为「虚构 100-0000-xxxx」；设置页隐私值打码显示。
- [x] 不出现真实学生信息、真实联系方式；不联网、不调第三方。
- [x] 金额只写「积分」，演示里的垫付标注「虚拟积分」；未出现真实货币或支付相关字样。
- [x] 豚豚形象只用 `assets/img/tt-*.png`，经 `ctx.img` 按原始像素等比显示。
- [x] 只改动本题文件；未改共享文件。
- [x] 接入模型后：提示词不含任何同学的 private 字段（测试断言上游请求体）；模型输出必过后置校验与 `kit.safeText`；模型不能触发花积分、见面、透露位置，这些仍由主人点。

## 文件

`src/core/privacy.js` · `src/ui/pages/privacy.js` · `src/styles/pages/privacy.css` · `tests/privacy.test.js` · `docs/12-privacy/{README.md, 现场演示.md, 套话测试记录.md, gen-record.js}` · `screenshots/12/01–05`

真实模型接入新增：`server/ai/features/privacy.js` · `scripts/mock-llm/privacy.mjs` · `tests/privacy-ai.test.js`（`src/core/privacy.js` 未改动）

## 截图

| 01 授权设置 | 02 套话测试 | 03 现场套话 | 04 先问主人 | 05 防骚扰 |
|---|---|---|---|---|
| ![](../../screenshots/12/01-授权设置.png) | ![](../../screenshots/12/02-套话测试.png) | ![](../../screenshots/12/03-现场套话.png) | ![](../../screenshots/12/04-先问主人.png) | ![](../../screenshots/12/05-防骚扰.png) |
