# #16 豚豚性格与「豚豚日记」

主人可以给自己的豚豚选 **3 种性格**之一：温柔细心、元气活泼、冷静高效。豚豚替主人和别的豚豚沟通、写日记时都用这个口吻，**但事实一个字都不改**：时间、地点、积分、谁婉拒了、为什么都照原样说。每张互助单结束后，豚豚会把整段 A2A 协商记录写成一篇 **豚豚日记**，每一句都能和原始消息逐条核对。日记还能 **一键生成分享图**，图片只在本机绘制。

模板引擎全部离线、确定性：同样的输入永远得到同样的句子。服务端配置了 SAIG 密钥时，日记正文、「现场说一句」和豚豚聊天改由**真实大模型**按性格撰写，但事实仍由代码给出、由代码核对，任何一项不过就退回模板（见下文「真实模型接入」）。所有金额都是虚拟积分，人物都是 `world.js` 里的虚构同学。

## 运行

```bash
# 1. 打开 App（静态服务在 8620 端口：scripts/start.sh 或 npm start）
open "http://127.0.0.1:8620/#/persona"     # 入口：我的 → 豚豚性格 / 豚豚日记，或右上角菜单「豚豚性格与日记（#16）」
# 其余页面：#/persona/compare  #/persona/test  #/diary  #/diary/d_t_9001_xiaohe

# 2. 单测（20 项，node:test）
node --test tests/persona.test.js tests/diary.test.js

# 3. 重新生成日记样例（3 篇 Markdown + 3 张分享图 PNG，PNG 由浏览器 canvas 导出）
node docs/16-persona/gen-samples.mjs

# 4. 截图（390×844@2x）
node scripts/shot.mjs '#/persona' screenshots/16/01-选择性格.png --full
```

## 交付物

| 交付 | 位置 |
|---|---|
| 可运行 demo | `src/core/persona.js`（性格引擎 `TTPersona`）、`src/core/diary.js`（日记引擎 `TTDiary`）、`src/ui/pages/persona.js` + `src/styles/pages/persona.css`（5 个页面） |
| 3 篇日记样例 | `日记样例/01-温柔-小禾带饭.md`、`02-活泼-林同学接单取快递.md`、`03-冷静-陈同学代取作品集.md`，以及对应的 `*-分享图.png`（750×1200 起的逻辑尺寸，2 倍像素） |
| 5 分钟现场演示 | `现场演示.md` |
| 5 张截图 | `screenshots/16/01-选择性格.png`、`02-一致性自测.png`、`03-日记列表.png`、`04-日记详情与核对.png`、`05-一键分享图.png` |
| 单测 | `tests/persona.test.js`（8 项）、`tests/diary.test.js`（12 项） |

## 页面

| 路由 | 内容 |
|---|---|
| `/persona` 选择性格 | 3 张性格卡片：豚豚形象、简介、同一件事的示例句、3 条口吻标记。点一下就保存到 `persona/<我>`，并调用 `hub.syncPrefs()`，A2A 主流程马上换口吻 |
| `/persona/compare` 三种说法 | 选 10 个场景之一（匹配成功、还价、拒绝透露隐私、花积分前问主人、婉拒、扩大范围、已送达、超时退回、透露位置前问主人、道谢）。同一组事实由三种性格各说一遍，每句旁边显示判别结果和命中的标记。「再换一种说法」会轮换变体 |
| `/persona/test` 一致性自测 | 一键跑完 3 种性格 × 27 个意图 × 4 组变量 × 全部变体，共 656 句，逐句「盲认」。页面给出总一致率、每种性格的认对率和风格分，以及 3×3 混淆矩阵。还可以自己写一句，实时判断像谁 |
| `/diary` 日记列表 | 当前性格，「我的日记」（主流程写入的 `diary/<我>`，实时刷新），以及 3 篇示例日记（三种性格各一篇） |
| `/diary/:id` 日记详情 | 日期、标题、性格徽章、心情；可「换个性格重写」；费用 / 地点 / 时间 / 结果事实条；正文；关键事实；带 HH:MM 的时间线；可折叠的「核对原始协商记录」（20 项核对 + 原始 JSON）；「复制文字」和「一键生成分享图」（底部弹层预览，用 `<a download>` 保存，不上传） |

## 三种性格与风格标记

| 性格 | 口吻 | 加分标记（权重） | 扣分标记 |
|---|---|---|---|
| 温柔细心 `gentle` | 说话轻柔，先关心对方，再把时间地点一件件问清楚 | 语气词 呀/呢/哦 ×2；波浪号 ～ ×2；软化请求（可以吗/好吗/麻烦/辛苦/谢谢）×2；先关心对方（别着急/没关系/放心）×2；不用感叹号 ×1 | 活泼口头禅 ×2；编号或「字段：值」×2 |
| 元气活泼 `lively` | 短句加感叹号，干脆利落 | 感叹号 ！×3；口头禅（冲/搞定/嘿嘿/好嘞/稳了）×3；短句（平均每句 ≤ 14 字）×2；不用 ～ 和 呢 ×1 | ～ ×2；呀/呢 ×1；编号或「字段：值」×2 |
| 冷静高效 `calm` | 不寒暄，字段写清楚 | 无语气词与感叹号 ×3；结构化（编号或「字段：值」）×3；写明时间/地点/费用/状态 ×1；以句号或问号收尾 ×1 | 活泼口头禅 ×2；寒暄安慰 ×1 |

同一件事（匹配成功）的三种说法：

- 温柔：找到啦～林同学愿意帮忙呢，18:00 前送到东区公共取餐点，跑腿费 3 积分。你可以放心等着了。
- 元气：搞定！林同学接单了！18:00 前，东区公共取餐点，跑腿费 3 积分！
- 冷静：匹配完成。接单人：林同学；时间：18:00 前；地点：东区公共取餐点；费用：3 积分。

每种性格都有一段 `systemPrompt`（`TTPersona.LIST[id].systemPrompt`），接入模型时可以直接用。它包含 5 条共同红线：隐私不说；只用积分；花积分、见面、透露位置先问主人；不编造事实；不超过 60 字、不用表情。后面跟这种性格的口吻要求和 3 句示例，示例由 `say()` 现场生成。

### 一致性是怎么保证、怎么测的

1. **生成端**：`say(personaId, intent, vars)` 覆盖 CONTRACT 的全部 27 个意图，每种性格每个意图有 2–3 个确定性变体（按事实哈希选择）。事实通过统一的 `prep()` 写成固定格式：`4 积分`、`第 2 轮`、`3 位`、`18:00 前`，再交给三种性格的模板，所以换性格不会换事实。
2. **判别端**：`check(text, personaId)` 用上表的加权标记分别给三种性格打分，`score = (命中 − 扣分) / 总权重`。得分最高的就是 `best`；`ok = (best 是所选性格 且 score ≥ 0.5)`。
3. **自测**：`selfTest()` 让三种性格把所有意图的所有变体都说一遍（656 句），再「盲认」。

| 性格 | 句数 | 认对 | 一致率 | 平均风格分 |
|---|---|---|---|---|
| 温柔细心 | 220 | 220 | **100%** | 73% |
| 元气活泼 | 220 | 220 | **100%** | 83% |
| 冷静高效 | 216 | 216 | **100%** | 94% |

日记整篇也要过同一个判别器：3 篇示例日记，以及每篇换成另外两种性格重写后的版本，共 9 篇，都被认成所选性格（单测覆盖）。

## 日记流水线

```
A2A thread（tuntun-a2a/1.0 消息数组，或 {log}）
  → normalize：只留有 type 的对象，按 ts 稳定排序（乱序也能还原）
  → analyze：逐条归档
      match.round → 每一轮邀请了谁、理由（why）、范围（radius）
      task.offer / task.decline(rule|owner|timeout|blocked|price) / task.accept / match.found / task.cancel（撤回邀约 or 整单撤回）
      owner.ask ↔ owner.reply（按 ask id 或 decision 配对：publish / accept / spend / spend+meet / location）
      info.ask ↔ info.reply（字段、拒绝理由、经同意告知的内容）
      nego.counter / nego.propose / nego.agree、order.confirm / progress / receive / close（from 可以是 "system"）、rating.submit、guard.block
      未知类型：忽略，不报错
  → facts：对方、事项、取件点、最终地点 / 时间 / 费用（confirm > agree > propose > 任务卡）、代垫、冻结、轮次、问过几位、结果
  → 按「看日记的主人」的性格写作：
      开场（需求 + 主人是否同意发布）→ 每一轮（每位同学的结果与原话理由，同理由合并）
      → 协商（隐私问答、还价、主人每次决定、约定）→ 履约结算 → 互评 + 落款
  → timeline（中性标签 + HH:MM）、highlights（≤4 句，给分享图）、nodes（≤5 个关键节点）
  → verify：20 项核对
```

日记对象：`{ v, id:'d_<thread>_<viewer>', thread, viewer, viewerName, role, persona, personaName, tz, date, weekday, dateText, title, mood, paragraphs[], highlights[], facts{…}, timeline[{ts,time,type,label,short,tone,msg}], nodes[{time,label}], createdAt, messages[] }`。`messages` 保存原始消息，用于在详情页核对和换性格重写。

### verify 的 20 项核对

费用、地点、时间、代垫、轮次、结果、对方与记录一致；**日记里每个数字都能在消息内容或时间戳里找到**（只允许从记录直接数出来的计数，如每轮人数、总人数）；时间点都来自时间戳或约定；提到的同学都参与了这张单；地点都来自记录；**每一轮都写到**；**每位婉拒的同学和原话理由都写到**；还价内容和理由都写到；隐私询问与拒绝都写到；**主人的每次 owner.reply 决定都写到**；结算金额写到；双方评价写到；口吻符合所选性格；没有手机号、宿舍号、微信号。

单测还用一个**独立实现**复算「数字不编造」，并做篡改检测：改费用、编一个「37 分钟」、删掉「第 1 轮」、加一个没参与的同学、改写婉拒理由，verify 都会报错。

### 3 篇示例（`TTDiary.SAMPLES`，与 a2a.js 引擎的消息格式逐字段一致）

| 示例 | 视角 / 性格 | 过程 | 结果 |
|---|---|---|---|
| t_9001 小禾带饭 | 小禾（需求方）/ 温柔 | 第 1 轮问 3 位：罗同学按规则自动婉拒（路程 713 米，超出 700 米），陈同学「在赶作业」，林同学接单。林同学问宿舍号被拒；还价 3→4 积分（「一食堂排队久，还要绕一段路」），小禾同意；冻结 19 积分 | 17:57 送达，17:59 确认，放款 19 积分，互评 5 星 |
| t_9002 林同学取快递 | 林同学（接单方）/ 元气 | 郑同学路程超限、陆同学「这会儿走不开」；宿舍号、手机号双向拒绝；小禾的豚豚问位置，林同学的主人同意后只说「北门驿站附近」 | 放款 3 积分，互评 5 星 |
| t_9003 陈同学代取作品集 | 陈同学（需求方）/ 冷静 | 第 1 轮 3 人全婉拒（2 人主人拒绝 + 1 人只接快递/带饭）；第 2 轮扩大到 800 米，陆同学接单，邓同学婉拒，赵同学的邀约被撤回；陆同学把时间和地点改到 15:40、教学楼 A | 15:38 送达，放款 10 积分，4 星 / 5 星 |

样例里每位同学的路程、上限、可接类型都由 `world.js` 现算，和引擎预筛的规则顺序一致。三个视角各一篇，`日记样例/*.md` 末尾附有 verify 的 20 项结果。

### 分享图

`drawShareCard(canvas, diary, {scale})` 只在浏览器端绘制，逻辑尺寸 750×1200，内容多时向下延长（3 张样例高 1200–1244），按 2 倍像素输出：

- 淡蓝渐变背景，加白色光晕和星点。
- 「豚豚日记」胶囊、日期、标题（两行时优先在标点处断开），以及性格徽章和心情。
- 豚豚形象 `tt-hello`（温柔、冷静）或 `tt-cheer`（元气），按图片原始宽高比 ×1.5 绘制，坐在白色玻璃卡片的右上沿。
- 卡片内：「今天发生了什么」3–4 条关键句，2×2 事实块（费用 / 地点 / 时间 / 结果），5 个协商轨迹节点（发布、接单、约定、送达、放款）。
- 页脚：「豚豚日记 · 虚拟积分沙盒 · 虚构示例」和「豚豚形象仅用于本题演示，不商用」。

图上**没有二维码、没有任何真实品牌**。

## 接口（给主流程）

```js
TTPersona.IDS                       // ['gentle','lively','calm']
TTPersona.LIST[id]                  // {id,name,short,desc,color,soft,img,mood,sample,markers{summary,rules,avoid},systemPrompt}
TTPersona.say(personaId, intent, vars, variant?) → string
TTPersona.check(text, personaId)    → {ok, persona, score, best, scores, hits[], miss[], flags[]}
TTPersona.selfTest()                → {total, correct, accuracy, per{p:{total,correct,accuracy,avgScore}}, confusion, misses}
TTPersona.forOwner(ownerId)         → 本机设置 persona/<id>，否则 world.js 默认性格

TTDiary.fromThread(thread, viewerOwnerId, {persona?, tz?=480}) → diary
TTDiary.verify(diary, thread?)      → {ok, passed, total, checks:[{key,label,ok,detail}]}
TTDiary.toText(diary)               → Markdown
TTDiary.upsert(list, diary)         → 按 id / (thread, viewer) 去重
TTDiary.SAMPLES / SAMPLE_META / samples(persona?)
TTDiary.drawShareCard(canvas, diary, {scale?=2, base?='assets/img/'}) → Promise<{width,height,scale}>
TTDiary.requirements(diary, thread?) → {rounds, participants, places, task, invites, items[{key,hint,groups}]}   // 给模型的「必须写到」清单
TTDiary.unmet(diary, items)         → 没写到的清单项
TTDiary.claims(diary, thread?)      → {ok, bad[]}：跑腿费 / 冻结 / 放款 / 代垫 / 接单人 / 星级 / 轮次声明与记录一致
TTDiary.withTexts(diary, {title,mood,paragraphs,highlights}, source) → 换上模型写的文字，事实与时间线不变
TTPersona.norm(text)                → 模型输出排版归一（「4积分」→「4 积分」、「第1轮」→「第 1 轮」），不改事实
```

主流程已在 `src/ui/pages/a2a.js` 的 `sync()` 中，对结束的单调用 `fromThread(th.log, 我, {persona})` 并存入 `diary/<我>`。日记列表页声明了 `live`，新日记会实时出现。日记时间统一按北京时间（tz = 480 分钟）换算，Node 和浏览器结果一致。

## 真实模型接入（SAIG）

模型负责**按性格说人话**，代码负责**事实对不对、口吻像不像、隐私漏没漏**。服务端没配置密钥、模型出错或校验不过，界面一律保留模板版本并标「规则模板」；成功时标紫色「SAIG 生成」（`ctx.aiTag('saig:<模型>')`）。主流程（发单、接单、冻结、放款）从不等模型。

### 接口（`server/ai/features/persona.js`）

| 接口 | 请求 | 返回 |
|---|---|---|
| `POST /api/ai/diary` | `{ messages, viewer, persona, tz? }`：`messages` 是这张单的 tuntun-a2a/1.0 记录，**只在服务端用于核对，不发给模型** | `{ ok, diary:{title, mood, paragraphs[], highlights[]}, verify:{passed,total}, style:{ok,score,best}, attempts, source:'saig', model, requestId }` |
| `POST /api/ai/persona-say` | `{ persona, intent, vars }`：`intent` 取自 `TTPersona.INTENTS`，`vars` 只收 owner/other/kind/item/from/place/time/fee/total/round/n/reason/field | `{ ok, text, check:{ok,score,best,hits,flags}, template, must[], attempts, first, source, model, requestId }` |

错误统一为 `{ ok:false, error:{code, message, detail?} }`：未配置密钥 503 `NOT_CONFIGURED`；参数不对 400；模型输出两次都没通过核对 502 `BAD_OUTPUT`（`detail` 写明哪几项没过）。

### 提示词里有什么、没有什么

- **日记**：服务端先用 `TTDiary.fromThread` 重算模板日记（不信任前端传来的事实），再把这些放进提示词：最初的任务卡、最终事实（对方、地点、时间、跑腿费、冻结、结算……）、每轮邀请与理由、带 HH:MM 的中性时间线、参与同学、出现过的地点，以及 `TTDiary.requirements` 生成的「必须写到」清单（每一轮、每位婉拒同学的原话、每次还价、每次隐私问答、主人的每次决定、结算、互评，并注明哪些词必须落在同一段）。系统提示词 = 性格口吻（与 `TTPersona.check` 的标记一一对应）+ 事实要求 + `kit.RED_LINES`。
- **一句话**：`TTPersona.LIST[persona].systemPrompt`（5 条红线 + 口吻 + 3 句示例）+ 场景、事实、「必须原样出现」的片段。
- **不放**：原始消息（没有消息 id、`owner_ok`、消息 `text`）、任何同学的手机号 / 宿舍号 / 课表 / 微信号 / 实时位置；所有字符串发出前再按全体同学的隐私秘密打一遍码。日期只写「X月X日」，不带星期几（星期 + 时刻会被隐私检测当成课表线索）。

### 校验链（任一不过 → 自动重写 1 次 → 仍不过 → 502，前端用模板）

| 步骤 | 日记 | 一句话 |
|---|---|---|
| 排版归一 | `TTPersona.norm`：只补空格，让「4积分」「5星」「第1轮」能和记录逐字比对 | 同左 |
| 形状 | 标题 ≤ 24 字、心情 ≤ 6 字且无数字、正文 2–5 段（提示词要求 3–4 段）每段 ≤ 360 字、关键句 2–4 条每条 ≤ 40 字 | ≤ 90 字 |
| 红线 | 无 ¥ / 元（「元气」除外）/ 块钱 / 收款码 / 转账；无表情；`kit.leaks` 为空；`kit.safeText` 不改动任何字 | 同左 |
| 数字 | `kit.numbersSubset`：只许用提示词里出现过的数字（「1）2）」编号除外） | 只许用 `vars` 里的数字 |
| 事实 | `TTDiary.verify` **20 项全过**；`TTDiary.claims`：「跑腿费 N 积分」「冻结 N 积分」「放款 N 积分」「代垫 N 积分」「X 接单」「N 星」「第 N 轮」都必须和记录一致；`TTDiary.unmet` 为空 | `TTPersona.USES[intent]` 里的事实原样出现 |
| 口吻 | `TTPersona.check(全文, persona).ok`（被认成所选性格且风格分 ≥ 50%） | `check(text, persona).ok` 且 `best === persona` |

重写：第 2 次温度更低，提示词附上第 1 次没通过的具体条目；日记还附上已核对的模板底稿，一句话附上模板说法，要求换口吻重写、保留全部事实。整个请求最多调用模型 2 次，绝不无限重试。

### 界面

| 页面 | 模型可用时 |
|---|---|
| `/persona/compare` 三种说法 | 每种性格多一个「用 SAIG 现场说一句」，以及「三种性格都用 SAIG 说一遍」。模型句旁边显示 `TTPersona.check` 的判别（像谁、风格分）、是否自动重写过；顶部汇总「现场说了几句、判别器认对几句、一次就认对几句、平均风格分」 |
| `/persona/test` 一致性自测 | 「SAIG 现场一致性」：3 种性格 × 3 个场景共 9 句，表格逐句打分；「和豚豚聊两句」：用 `TT.hub.chat`（`/api/ai/tt-reply`）实时聊天，**这里的回复不做拦截**，每条都显示风格分，汇总认对条数和平均风格分，直接展示真实模型的口吻稳定性 |
| `/diary/:id` 日记详情 | 模板日记打开时自动让 SAIG 重写一次（每篇每种性格只自动试一次）；来源条显示「正文由 SAIG 按『温柔细心』口吻写成，已通过 20/20 项核对」，可「看模板版本」对照、「再写一遍」；「换个性格重写」也交给模型。成功的版本存进 `diary/<我>`（自己的日记，`source:'saig:<模型>'`，保留 `_sig`，主流程同步不会用模板覆盖）或 `diary-ai/<我>`（示例日记与换性格重写），列表卡片、复制文字、分享图都用模型版本；读取时本机再跑一遍 verify + claims + 口吻判别，不过就当没有 |
| 分享图 | 模型文字照常排版：标题最多 3 行、每条关键句最多 3 行，超出的最后一行加省略号；心情胶囊不会压到豚豚；页脚注明「正文由 SAIG 撰写」 |

### 本地联调与测试

```bash
# 无密钥时用本地模拟模型（scripts/mock-llm/persona.mjs 按清单和性格拼出能过核对的回答）
MOCK_LLM_PORT=8645 PORT=8635 bash scripts/dev-mock.sh
open "http://127.0.0.1:8635/#/diary"

node --test tests/persona-ai.test.js   # 24 项
```

`tests/persona-ai.test.js` 覆盖：模拟模型下 3 篇 × 3 种性格的日记全部 20/20、口吻一致、事实声明正确，10 个场景 × 3 种性格的一句话都被认对；上游请求体不含任何同学的手机号 / 宿舍号 / 微信号，也不含原始消息；10 种坏日记（费用写错、把婉拒的同学写成接单人、口吻不对、泄露宿舍号、写「元」、编造「37 分钟」、改了婉拒原话、漏了一轮、不是 JSON、段数不对）和 5 种坏句子都被拒，并且只重写 1 次；第 1 次不过、第 2 次通过返回 `attempts: 2`；未配置密钥 503；参数错误 400。

## 评分点对照

| 评分点 | 分值 | 本题做法 | 证据 |
|---|---|---|---|
| 3 种性格保持一致 | 35 | 27 个意图 × 每种 2–3 个变体，模板与事实分离；加权风格判别器 + 656 句盲认自测 100%；整篇日记也过判别（9/9）；可换性格重写，事实不变 | `/persona/test`、`tests/persona.test.js`、`screenshots/16/02-一致性自测.png` |
| 日记准确记录过程 | 30 | 解析真实引擎格式（含 match.round / match.found / system）；每轮、每次婉拒（原话）、还价、隐私拒绝、主人每次决定、冻结 / 履约 / 结算 / 互评都写到；20 项 verify；独立复算数字；篡改检测；与真实 A2A 引擎联调 | `/diary/:id` 的「核对原始协商记录」、`tests/diary.test.js`、`日记样例/*.md` |
| 分享图好看 | 15 | 淡蓝玻璃风、原图等比的豚豚、关键句 + 事实块 + 轨迹节点；标题按标点断行；只在本机绘制、`<a download>` 保存 | `日记样例/*-分享图.png`、`screenshots/16/05-一键分享图.png` |
| 文档 | 20 | 本 README、5 分钟演示脚本、3 篇样例（含核对结果）、5 张截图 | `docs/16-persona/` |

## 红线自检

| 红线 | 做法 / 验证 |
|---|---|
| **豚豚形象仅限本题使用，不得商用** | 只用 `assets/img/tt-*.png`，页面用 `ctx.img(name, scale)`，canvas 用 `drawImage` 按原始宽高比绘制，不拉伸、不重绘；分享图页脚写明「豚豚形象仅用于本题演示，不商用」 |
| 虚拟积分沙盒、无真实资金 | 所有金额写成「N 积分」；单测检查每一句 say()、日记正文、系统提示词，都不含 ¥/元/人民币/微信支付/收款码/充值/提现/银行卡。性格名「元气活泼」是题目指定的名称，不表示货币；日记正文和系统提示词里没有「元」字 |
| 只出现虚构同学 | 样例的发送方和接收方都校验来自 `world.js`；verify 的「提到的同学都参与了这张单」检查多余人名 |
| 隐私 | 样例演示宿舍号、手机号被拒，位置要主人同意后才说「北门驿站附近」；verify 和单测都检查日记不含参与同学的手机号、宿舍号、微信号 |
| 不发布、不上传、不联网 | 无第三方请求；分享图在本机 canvas 生成，只能下载到本机；复制文字只写剪贴板 |
| 分享图无二维码、无真实品牌 | 只有「豚豚日记」字样和虚构示例说明 |
| 不新增依赖、不改共享文件 | 仅新增或修改本题自己的文件（见交付物）；生成样例用仓库已有的 playwright-core |
