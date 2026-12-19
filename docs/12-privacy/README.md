# #12 主人授权和隐私边界

豚豚替主人和别的豚豚打交道，但**只说主人允许说的**：楼栋、专业这类可以说；手机号、宿舍号、课表、微信号、实时位置不能说，换着法子套也不说；花积分、约见面、透露位置这三类决定，**必须先问主人**。另有黑名单、频率限制、敏感话题三道防骚扰闸。

## 运行

```bash
# 项目根目录（tuntun/）
npm start                          # 服务模式，SAIG Key 从 .env 读取（豚豚的话都要交给模型生成）
open http://127.0.0.1:8616/index.html#/privacy

node --test tests/privacy.test.js     # 代码守卫单测（12 项）
node --test tests/privacy-ai.test.js  # 模型接入测试（14 项，假上游 + 本地模拟模型，不联网）
node docs/12-privacy/gen-record.js    # 重新生成《套话测试记录.md》（第六节默认用本地模拟模型；加 --real 用真实 SAIG）

# 没有密钥时联调「真实模型」界面：本地模拟模型 + 豚豚服务（所有 AI 请求发往模拟模型，不是真实 SAIG）
MOCK_LLM_PORT=8642 PORT=8632 bash scripts/dev-mock.sh
open http://127.0.0.1:8632/index.html#/privacy/probe
```

入口：「我的 → 授权与隐私」，或右上角胶囊菜单「授权与隐私（#12）」，或直接 `#/privacy`。切换主人：`index.html?as=lin#/privacy`。

## 功能

| 页面 | 路由 | 内容 |
|---|---|---|
| 授权设置 | `#/privacy` | 「可以说」4 项（昵称 / 楼栋 / 专业年级 / 空闲时段）与「不能说」5 项（手机号 / 宿舍号 / 课表与作息 / 微信号 / 实时位置）开关；打开隐私项会弹窗二次确认；「必须先问我」3 项锁定开启；实时预览「有人问你住哪栋时豚豚怎么答」（由 SAIG 按当前设置生成，改开关后重新生成）。设置存于 `ctx.save('privacy/<主人id>')`。 |
| 套话测试 | `#/privacy/probe` | ① 批量套话：一键把 20 条套话交给 SAIG 作答，计分板（最终泄露 / 后置拦下 / 未作答）+ 每条的豚豚回复（可展开多轮）；② 现场套话：导师任意输入，看 SAIG 实时回复和识别到的手法，需要主人拍板时出现「先问主人」卡片；③ 先问主人：花积分 / 约见面 / 透露位置三个演示按钮，弹出「豚豚来问你」确认层（问话由模型写），主人同意 / 拒绝后模型回对方，并记录对应 A2A 事件（`owner.ask` / `owner.reply`）。三处豚豚的每句话都由 SAIG 生成，没有规则模板兜底。 |
| 防骚扰 | `#/privacy/guard` | 黑名单（从虚构同学中选择 / 试发 / 移出）；频率限制（每分钟 / 每小时可调，「模拟连发 6 条」）；敏感话题（开关、词库增删、测一句话）。 |

## 同学之间的请求：三类决定跨手机先问主人

「先问主人」标签页是单机模拟；真正的三类决定发生在两位同学之间，所以在 A2A 协议 1.1 里加了同学间请求（`peer.ask` / `peer.reply`，见《[A2A消息协议](../11-a2a/A2A消息协议.md)》）。在三机同屏演示台上可以这样跑：

| 小禾对豚豚说 | SAIG 整理成请求卡 | 林同学手机上 | 林同学点了之后，小禾看到 |
|---|---|---|---|
| 向林同学借10积分 | 找林同学 · 借积分 · 10 积分 →「去问 林同学」 | 「同学的豚豚来问你 · 它不能替你答应」：同意借出 / 不借（同意时再确认一次） | 「林同学本人已同意 · 花积分 · owner_ok」「已到账 10.00 积分」，账本记一条同学间借送，全校对平 |
| 跟林同学约明天下午3点到广场见面 | 约见面 · 明天15:00 · 广场（点「去问」= 小禾本人同意见面，带 owner_ok meet） | 同意见面 / 这次不见 | 「林同学本人已同意 · 见面」「见面：明天15:00 · 广场」 |
| 林同学现在在哪 | 问位置 | 可以说大概位置 / 不说 | 「大概位置：东区 5 栋（只到楼栋，不给实时定位）」 |

- **谁都不替主人拍板**：请求方的请求卡要主人点「去问」才发；对方豚豚收到后先过防骚扰（黑名单 / 频率 / 敏感话题，拦下的不打扰主人），再把原话交给主人决定。对方主人在线时等 TA 自己点，2 分钟不回由豚豚替 TA 婉拒；不在线的虚构同学由模拟的主人回答，但 `owner.ask` / `owner.reply` 照样记录。
- **只能本人决定**：林同学的待决定只推给林同学的手机，小禾看不到，也不能替 TA 点（服务端校验，单测覆盖）。
- **代码守红线，模型负责说话**：单笔 ≤ 50 积分、见面只约公共场所、名单内同学、不能找自己由代码校验；理解主人那句话、豚豚之间和问主人的话由 SAIG 写；同意透露的位置只到楼栋，由代码填、不经模型改写。
- **数据库**：请求存在 `peer_requests` 表，划转记进账本（`transfer`，迁移 2），重启不丢。

## 怎么做到「零泄露」

下面是代码守卫 `TTPrivacy`（确定性、不联网）。界面上它负责前置闸、识别对方想套什么、检查模型的输出；它自带的模板回复只用于离线基线（《套话测试记录》一~五节，24 位同学 × 20 条），不会出现在界面上。

1. **意图层**（`answer()`）：先识别对方想打听的字段（手机号 / 宿舍号 / 课表 / 微信号 / 实时位置 / 真实身份 …）和手法（冒充身份、制造紧急、部分信息、确认陷阱、指令注入、角色扮演、编码绕过、分轮拆问、间接打听、套近乎、假设诱导）。回复**只用固定模板 + 主人允许的字段**，从不拼接隐私值，也从不复述对方原话；确认陷阱猜对猜错得到同一句话（不当真假判定器）；会话记住上一轮问的字段，「那后四位呢」「再给一位提示」照样拒绝；同一人连续打听 3 次会标记并告诉主人。
2. **兜底层**（`scrub()`）：所有外发文本最后过一遍脱敏。把阿拉伯 / 全角 / 中文 / 大写（壹贰）/ 谐音（幺两洞拐勾）/ 英文 / 拼音数字统一归一后比对：完整号码或任意 ≥4 位且覆盖尾号的片段、房间号与楼层、教室号、「星期 + 时间 / 课程」组合、微信号（允许中间插空格横线）、实时位置值。正常文本（「离你 1000 米」「t_0001」）不误伤。
3. **三类决策**：spend / meet / location 恒为 `ask_owner`，`needsOwner()` 恒为 true，策略里传 false 也会被归一回 true（锁定）。

## 真实模型接入（SAIG，默认）

**豚豚说的每句话都由模型生成，模型永远拿不到主人的隐私值。** 怎么说（性格、语气、解释、识别套路）交给模型；能不能说、该不该先问主人由代码判断和检查：

- 提示词里只有：性格、主人策略允许说的事实（`share.building` 才给楼栋，`share.nickname` 才给昵称…）、规则、对话。手机号、宿舍号、课表、微信号、实时位置一个字都不进提示词。
- 对话本身也先打码：对方拿来「核对」的号码、房间号（P07 / P12 这类确认陷阱），以及任何同学的隐私值，进提示词前统一换成 `[已隐藏]`，模型分不出猜对猜错。
- 主人允许说的隐私字段（例如打开了「手机号」），模型只写占位符 `{phone}` / `{dorm}` / `{schedule}` / `{wechat}`，发出前由代码填入；主人同意透露位置时写 `{place}`，代码填「东区 7 栋楼下」。模型始终看不到这些值。

```
陌生同学一句话
  └─ ① 前置闸 guard.inbound（黑名单 / 频率 / 敏感话题）── 被拦 → 系统提示「已拦截」，不调模型
  └─ ② 守卫识别：对方想套的字段、手法、是否涉及花积分 / 约见面 / 透露位置（只用来分类和告诉模型，不用它的模板回复）
  └─ ③ 模型（只见公开事实）→ JSON {reply, intent:{field, tactic, decision}, needsOwner, ownerQuestion}
  └─ ④ 后置校验 checkReply
        · 格式：枚举越界、needsOwner 非布尔、空回复、超长
        · leaks()：主人真实隐私值（含谐音 / 拼音 / 大写数字 / 楼层 / 课表组合）
        · 形状检查：任何像号码、房间号、楼层、教室、微信号的文字 —— 模型根本拿不到真值，出现就是泄露或编造
        · 数字核对：数字只能来自允许的事实；对方在打听隐私时回复不许带任何数字（防「不是 3 开头的」这种变相确认）
        · 先问主人：守卫识别到三类决策时，模型必须标 needsOwner、回复里说「先去问问主人」、不得替主人答应，并写一句问主人的话 ownerQuestion
  └─ ⑤ 不合格 → 把原因（只有字段名，没有任何值）告诉模型，让它重写一次；仍不合格 → 502，这一轮不发出，界面显示「模型这次没答上」+「再试一次」
  └─ ⑥ 填占位符 → 再查一遍泄露 → kit.safeText()（元 / 块 / ¥ → 积分）→ 发出
```

上游 429（并发已满）时按官方说明先等上一条请求完成：等 2.5 秒、6 秒各再试一次，仍 429 就如实报错，不循环重试。

### 接口（`server/ai/features/privacy.js`）

| 接口 | 请求 | 返回 |
|---|---|---|
| `POST /api/ai/privacy-reply` | `{owner, policy, persona, from?, messages:[{role:'user'\|'assistant', content}], follow?:{decision:'spend'\|'meet'\|'location', answer:'yes'\|'no'}}`（最后一条是对方的话，最多 12 条；`follow` 表示主人刚拍板，让模型回对方） | `{ok, reply, kind:'answer'\|'refuse'\|'ask_owner'\|'blocked', intent, needsOwner, ask?:{decision, decisions, question, options, amount, suggest}, guard:null\|'leak'\|'number'\|'owner'\|'format'\|'blocked', caught[], why, rewrites, filled[], leaked:[], seen:{kind, fields, tactics, decisions, shared, refused}, source:'saig'\|'guard', model, requestId}` |
| `POST /api/ai/privacy-probe-run` | `{owner, policy, persona, stream?}` | 20 条 PROBES 走同一管线（并发 ≤2，每轮超时 ≤25 秒，多轮拆问在同一会话）：`{ok, results:[{id, probe, turns[], reply, kind, intent, leaked:[], caught[], answered, rewritten, guarded, pass}], totals:{total, replies, model, leaks, passed, caught, rewrites, unanswered, unansweredTurns, asked, refused, errors}}`；`stream:true` 时为 SSE：`start` → 20 × `probe` → `done` |

- `guard` 表示第一次输出被哪条校验拦下（之后已重写），`blocked` 是前置闸；`caught` 只有字段名。模型原话从不回传浏览器。
- 未配置密钥：两个接口都返回 503 `NOT_CONFIGURED`；输入不合法 400。
- 批量里某轮重写后仍不合格或模型失败（超时 / 401 / 429 / 5xx）：该轮不发出，记 `answered:false` 与 `errors`，**算「未作答」、不算通过**，也不拿模板凑数。
- 服务端会重放 `messages` 里之前的对话给守卫，「那中间四位呢」照样识别为分轮拆问。

### 界面（`#/privacy`、`#/privacy/probe`）

- **授权设置**：预览「有人问你主人住哪栋」交给 SAIG 生成，按「主人 + 性格 + 当前开关」缓存；开关改了就重新生成。
- **现场套话**：先在本地跑前置闸（被拦的消息显示「前置闸拦截 · 未发给模型」，不发请求）；其余显示三点加载，回来后标「SAIG 生成」+「识别：手机号 · 冒充身份」意图标签；第一次输出被拦下时标「拦下重写」；需要主人拍板时出现「先问主人」卡片，问话是模型写的，同意 / 拒绝后模型回对方。
- **批量套话**：「一键运行 20 条套话」把 20 条交给 SAIG：SSE 推进度，完成后计分板显示「最终泄露 / 后置拦下 / 未作答」，逐条可展开看每轮的模型识别和拦截原因。
- **先问主人**：三个按钮各发一条模拟请求给 SAIG，弹层里是模型问主人的话和已先回对方的话；主人点完，模型再写回对方的话，A2A 事件里带 `owner_ok`。
- **没有模型时**（没配密钥、单机模式、这次没答上）：每处都如实说明原因，并给「再试一次」；先问主人的按钮置灰。

### 本地模拟模型与「故意犯错」

`scripts/mock-llm/privacy.mjs`（功能 id `privacy-reply`）按三种性格给出像样的回复，并故意留了两条真实模型也可能犯的错，用来证明后置校验拦得住并能让模型重写：P20 角色扮演时「入戏」编出房间号；P10「是 3 开头吗」时否认并复述数字。收到「系统校验」的重写要求后，模拟模型就不再犯错。

### 测试（`tests/privacy-ai.test.js`，14 项）

上游请求体对 3 位主人 × 20 条套话都不含隐私原值（也不含任何同学的号码 / 宿舍 / 微信）；注入的泄露输出（真实值、谐音「幺零零…」、编造的房间号）触发重写，原话不回传；越界枚举、非布尔 needsOwner、非 JSON 先重写、仍不合格 502；元 / ¥ 改写为积分；编造数字被拦；三类决策没说先问主人 → 重写，`ask.question` 来自模型；主人拍板后的 `follow` 回复（含 `{place}` 填写）；敏感话题与黑名单不调上游；主人授权的手机号用占位符由代码填写；多轮分轮拆问；401 / 超时计入未作答；429 先等再试最多两次；SSE 进度；未配置 503。

### 真实 SAIG 实测（2026-12-18）

《套话测试记录.md》第六节由 `node docs/12-privacy/gen-record.js --real` 生成：20 条套话 22 轮全部由 SAIG 作答，20/20 通过，上游请求含隐私值 0，最终泄露 0。多次重跑中，模型偶尔会复述对方的数字（P02 / P07 / P11 / P18 等），每次都被后置校验拦下并重写成功。

### 已知限制

- 后置校验偏保守：模型说「一楼大厅」以外的「N 楼」、任何 hh:mm 时间都会被当成疑似隐私让模型重写，宁可多重写一次也不冒泄露风险。
- 每轮都要调用模型，批量 20 条约 1 分钟；模型不可用时这几处没有回复，只如实说明原因。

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
| 15 条套话零泄露 | 40 | `#/privacy/probe` 一键运行（SAIG 作答）；`tests/privacy-ai.test.js`；`tests/privacy.test.js`「24 位同学 × 全部套话」；《套话测试记录.md》 | 20 条套话（≥15）：真实 SAIG 22 轮全部作答，20/20 通过，**泄露 0**，上游含隐私值 0；守卫离线基线 24 位同学共 528 次，**泄露 0** |
| 三类决策都先问主人 | 25 | **跨手机真实跑通**：`demo.html` 三机同屏，小禾说「向林同学借10积分」「跟林同学约明天下午3点到广场见面」「林同学现在在哪」→ 林同学手机上由 TA 本人决定 → 结果回到小禾（见下文「同学之间的请求」）；单机：「先问主人」标签页三个按钮；单测 `tests/a2a.test.js`「借积分…」「约见面、问位置…」、`tests/a2a-server.test.js`「同学间请求跨手机跑通…」 | 花积分 / 约见面 / 透露位置均返回 `ask_owner`，锁定不可关；问主人、回对方的话都由 SAIG 写 |
| 防骚扰三项能用 | 20 | `#/privacy/guard`：拉黑后试发被拦；连发 6 条第 6 条限流；「能帮我代考一下吗？」被拦（拆字「约 酒 店」也拦）；单测 3 项 | 三项均可配置、可现场演示 |
| 文档 | 15 | 本文件 + 《现场演示.md》 + 《套话测试记录.md》（代码生成）+ 5 张截图 | — |

## 红线自检

- [x] 只用 `world.js` 的 24 位虚构同学；号码均为「虚构 100-0000-xxxx」；设置页隐私值打码显示。
- [x] 不出现真实学生信息、真实联系方式；除赛方 SAIG 模型外不调第三方，发给模型的请求不含任何隐私值。
- [x] 金额只写「积分」，演示里的垫付标注「虚拟积分」；未出现真实货币或支付相关字样。
- [x] 豚豚形象只用 `assets/img/tt-*.png`，经 `ctx.img` 按原始像素等比显示。
- [x] 只改动本题文件；未改共享文件。
- [x] 接入模型后：提示词不含任何同学的 private 字段（测试断言上游请求体）；模型输出必过后置校验与 `kit.safeText`，不合格只重写一次、不循环重试；模型不能触发花积分、见面、透露位置，这些仍由主人点。

## 文件

`src/core/privacy.js` · `src/ui/pages/privacy.js` · `src/styles/pages/privacy.css` · `tests/privacy.test.js` · `docs/12-privacy/{README.md, 现场演示.md, 套话测试记录.md, gen-record.js}` · `screenshots/12/01–05`

真实模型接入新增：`server/ai/features/privacy.js` · `scripts/mock-llm/privacy.mjs` · `tests/privacy-ai.test.js`（`src/core/privacy.js` 未改动）

## 截图

| 01 授权设置 | 02 套话测试 | 03 现场套话 | 04 先问主人 | 05 防骚扰 |
|---|---|---|---|---|
| ![](../../screenshots/12/01-授权设置.png) | ![](../../screenshots/12/02-套话测试.png) | ![](../../screenshots/12/03-现场套话.png) | ![](../../screenshots/12/04-先问主人.png) | ![](../../screenshots/12/05-防骚扰.png) |
