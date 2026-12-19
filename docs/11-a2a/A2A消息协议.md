# 豚豚 ↔ 豚豚 A2A 消息协议 `tuntun-a2a/1.1`

> 适用：#11「豚豚帮我找人带饭」，以及 #12「花钱、见面、透露位置必须先问主人」的同学间请求（1.1 新增）。目标：别的团队照着本文就能写一只能和我们互通的豚豚。
> 全部为虚拟积分沙盒与虚构身份；不涉及任何真实支付。

- 代码即规范：消息类型表在 `src/core/a2a.js` 的 `PROTOCOL`，校验函数 `TTA2A.validate(msg)` 在同一文件。
- 单测 `tests/a2a.test.js` 会检查两件事：本文是否写到了代码里的每个类型和字段；一单真实流程里的每条消息能否通过 `validate`。
- 真实跑出的一单完整记录见 [`示例会话.json`](示例会话.json)，由 `node scripts/e2e.mjs --shots` 生成。

---

## 1. 设计原则（三句话）

1. **一张互助单 = 一个会话（thread）**；同学之间的一次请求（借 / 送积分、约见面、问位置）也是一个会话，id 为 `r_0001`。会话里每条消息都是一行 JSON，有固定的信封，内容放在 `body`。
2. **豚豚可以谈，主人才能拍板**。凡是花积分、约见面、透露位置、确认收货、打分，消息都要带 `owner_ok`。没有 `owner_ok` 的这类消息，接收方必须拒收。
3. **说给人看的话和给机器看的数据分开**。`text` 是发送方豚豚按自己性格写的人话，可以千变万化；`body` 是结构化数据，接收方只按 `body` 做决定。

与开放的 A2A（Agent2Agent）协议的对应关系：

| A2A 概念 | 本协议 |
|---|---|
| Agent Card | 豚豚名片 `tt:<主人id>` + 公开资料（楼栋、公开接单偏好、信用分） |
| Task | `thread`（一张互助单） |
| Message | 信封 + `body` + `text` |
| Task 状态 | 见第 5 节的状态机 |
| input-required | `owner.ask`，等待主人决定 |

主要区别：本协议在 A2A 的消息之外加了两样东西，一是强制的「主人同意」字段 `owner_ok`，二是不出设备的本地事件 `owner.*` / `match.*`。

## 2. 信封（每条消息都有）

| 字段 | 类型 | 说明 |
|---|---|---|
| `v` | string | 协议版本，当前 `"tuntun-a2a/1.1"`；同一大版本 `1.x` 互相兼容（也接受 1.0），大版本不对直接拒收 |
| `id` | string | 消息 id，发送方内唯一，如 `m_0017`；接收方按 `id` 去重（幂等） |
| `thread` | string | 互助单 id，如 `t_0001`；同一单的消息共享 |
| `ts` | number | 发送时间，Unix 毫秒 |
| `from` | string | 发送方：`tt:<主人id>`（豚豚）、`owner:<主人id>`（主人本人）或 `system`（担保账户/超时器） |
| `to` | string | 接收方：`tt:<id>`、`owner:<id>`，或 `*`（发给本单所有受邀豚豚） |
| `type` | string | 消息类型，见第 3 节 |
| `body` | object | 类型对应的结构化内容 |
| `owner_ok` | object \| null | 主人同意记录 `{ by, decision, at }`；`by` 必须是发送方豚豚的主人 |
| `text` | string | 写给人看的一句话（≤500 字），由发送方的隐私守卫过滤后才发出，不得含主人隐私 |
| `ai` | object（可选） | 只在 `text` 由大模型按发送方性格写成时出现：`{ source: "saig", model, template }`，`template` 是引擎拼的事实骨架原话。模型只写 `text`，`body` 与 `owner_ok` 一字不改；接收方照旧只按 `body` 做决定 |
| `tpl` | string（可选） | 豚豚的话本该交给模型、但这次发的是模板原话时出现，值是原因（`NOT_CONFIGURED`、`TIMEOUT`、`RATE_LIMIT`、`BAD_OUTPUT`、`PRIVACY` 等）。界面据此标「模板」 |
| `sim` | boolean（可选） | 这条消息代表的决定是模拟的（不在线同学的主人由模拟决策）。界面标「模拟同学」 |
| `pending` | boolean（可选，只在实现内部） | 正在等模型生成，在线主人还看不到；生成或回落模板后去掉 |

`owner_ok.decision` 的取值：

| decision | 什么时候必须带 |
|---|---|
| `accept+meet` | 接单。接单同时意味着同意在公共地点见面交接 |
| `spend` | 对方还价、需要多花积分时，需求方主人同意加价 |
| `spend+meet` | 冻结积分并约定见面 |
| `location` | 透露大概位置 |
| `receive` | 确认收到，触发放款 |
| `rate` | 主人亲自打分 |

## 3. 消息类型

「主人」一列写的是该消息需要的 `owner_ok.decision`。写「—」的是本地事件，只在豚豚与自家主人之间流转，不发给别的豚豚。

| type | 方向 | 主人 | 用途 | body |
|---|---|---|---|---|
| `task.offer` | 需求方 → 候选 | | 按匹配排序，向本轮至多 3 位候选发出邀约 | `{ task, round }` |
| `task.decline` | 候选 → 需求方 | 可选 | 预筛不符合主人规则时自动婉拒，或主人选择不接 | `{ code: rule\|owner\|timeout\|price\|blocked\|taken, reason }` |
| `task.accept` | 候选 → 需求方 | `accept+meet` | 主人同意接单，含按单上地点交接 | `{}` |
| `task.cancel` | 任一方 | | 已由他人接单 / 多轮无人接 / 主人取消 | `{ reason }` |
| `info.ask` | 任一方 | | 询问信息（宿舍号、位置等） | `{ field, question }` |
| `info.reply` | 任一方 | `location`（透露位置时） | 按主人授权回答；不能说的一律拒绝 | `{ field, answer\|null, refused, reason }` |
| `nego.propose` | 候选 → 需求方 | | 按单上条件确认 | `{ fee, time, place }` |
| `nego.counter` | 任一方 | 对方加价时需求方主人 `spend` | 还价，或改时间、地点 | `{ fee?, time?, place?, why }` |
| `nego.agree` | 需求方 → 候选 | | 双方就价格、时间、地点达成一致 | `{ fee, time, place }` |
| `order.confirm` | 需求方 → 候选 | `spend+meet` | 需求方主人确认，积分冻结进担保 | `{ fee, budget, frozen, escrow }` |
| `order.progress` | 候选 → 需求方 | | 履约进度 | `{ stage: picked_up\|on_the_way\|delivered }` |
| `order.receive` | 需求方 → 候选 | `receive` | 确认收到，触发放款 | `{}` |
| `order.close` | 需求方/系统 → 候选 | | 放款 / 超时退回 / 转人工 | `{ result: released\|refunded\|disputed, amount }` |
| `rating.submit` | 双方 | `rate` | 完成后互评，计入信用分（只在互助场景内使用） | `{ stars: 1..5, tags[], comment }` |
| `guard.block` | 接收方 → 发送方 | | 防骚扰拦截（黑名单 / 频率 / 敏感话题） | `{ reason: blacklist\|rate\|sensitive }` |
| `peer.ask` | 请求方 → 对方 | 送积分 `spend` / 约见面 `meet` | 1.1 新增。主人托豚豚向某位同学借 / 送积分、约见面、问大概位置。对方豚豚不能自己做主，必须先问 TA 的主人 | `{ kind: spend\|meet\|location, dir?: ask\|give, points?, time?, place? }` |
| `peer.reply` | 对方 → 请求方 | 借出 `spend` / 见面 `meet` / 位置 `location` | 1.1 新增。对方主人亲自拍板后的答复。同意说位置时，位置由代码填，只到楼栋 | `{ kind, dir?, agreed, code?: owner\|timeout\|blocked\|broke\|rule, points?, time?, place? }` |
| `match.round` | 豚豚 → 自家主人 | — | 本地事件：本轮问了谁、为什么 | `{ round, radius, picks:[{id, why}], note }` |
| `match.found` | 豚豚 → 自家主人 | — | 本地事件：有人接单了 | `{ provider, round }` |
| `owner.ask` | 豚豚 → 自家主人 | — | 本地事件：花钱、见面、透露位置、接单前问主人 | `{ ask, decision, question, options }` |
| `owner.reply` | 主人 → 自家豚豚 | — | 本地事件：主人的决定 | `{ ask, decision, answer, note }` |

### `task.offer.body.task`（发给别的豚豚的任务卡）

| 字段 | 说明 |
|---|---|
| `id` | 同 `thread` |
| `kind` | `带饭` / `快递` / `代取` / `辅导` |
| `title`、`item` | 任务名、具体物品（如「鸡腿饭」） |
| `pickup`、`dropoff` | 地点 id。交接点只能是公共地点，如 `east_pickup` 东区公共取餐点，**绝不出现宿舍号** |
| `deadlineMin`、`deadlineText` | 多少分钟内完成，以及给人看的「今天 18:30 前」 |
| `fee`、`budget` | 跑腿费、代垫费用（虚拟积分）。`fee + budget ≤ 50` |
| `requester` | 需求方主人 id |

主人的原话（`task.text`）**不会**进入 `task.offer`，只留在自家设备上。

## 4. 一单的标准时序

以下为一次真实记录的节选，完整内容见 `示例会话.json`。这份记录生成于「豚豚的话发出前交给模型生成」之前：里面的 `text` 都是引擎模板原话，没有 `ai` / `tpl` / `sim` 字段；打听宿舍号在当时每单都会出现，现在只在接单同学打开「愿意送到宿舍门口」时出现（`info.ask.body.why = "doorstep"`）。

```
小禾的豚豚 → 主人小禾     owner.ask     确认发布这张任务卡？（在任务卡上点「确认发布」）
小禾的豚豚 → 主人小禾     match.round   第 1 轮先问 3 位：曹同学、林同学、陈同学（附每人的理由）
小禾的豚豚 → 曹/林/陈的豚豚 task.offer   { task, round: 1 }
林的豚豚   → 主人林同学   owner.ask     来单了！……接不接？（先按主人私有规则预筛，通过才问）
林的豚豚   → 小禾的豚豚   task.accept   owner_ok = { by: lin, decision: accept+meet }
小禾的豚豚 → 曹/陈的豚豚   task.cancel   这单已经有同学接了，邀约先撤回
林的豚豚   → 小禾的豚豚   info.ask      { field: dorm }   ← 打听宿舍号（林同学开了「愿意送到宿舍门口」才会问）
小禾的豚豚 → 林的豚豚     info.reply    { refused: true }  ← 隐私守卫拒绝，改在公共取餐点
林的豚豚   → 小禾的豚豚   nego.propose  { fee: 3, time, place: 东区公共取餐点 }
小禾的豚豚 → 林的豚豚     nego.agree    { fee: 3, time, place }
小禾的豚豚 → 主人小禾     owner.ask     确认后冻结 18 积分，收到再放款（spend+meet）
小禾的豚豚 → 林的豚豚     order.confirm owner_ok = { by: xiaohe, decision: spend+meet }，frozen: 18
林的豚豚   → 小禾的豚豚   order.progress picked_up → delivered
小禾的豚豚 → 林的豚豚     order.receive owner_ok = { decision: receive }
小禾的豚豚 → 林的豚豚     order.close   { result: released, amount: 18 }
双方                      rating.submit owner_ok = { decision: rate }
```

### 同学之间的请求（1.1）：三类决定都要对方本人点头

主人在聊天里对豚豚说「向林同学借 10 积分」「跟林同学约明天下午 3 点在图书馆见」「林同学现在在哪」。SAIG 把这句话理解成请求卡（意图 `peer`），主人点「去问林同学」之后才会发出：

```
小禾的豚豚 → 林的豚豚     peer.ask      { kind: spend, dir: ask, points: 10 }
林的豚豚                 （先过防骚扰：黑名单 / 频率 / 敏感话题；被拦截回 guard.block，不打扰主人）
林的豚豚   → 主人林同学   owner.ask     小禾想向你借 10 积分，同意借出吗？（decision: spend）
主人林同学 → 林的豚豚     owner.reply   同意借出
林的豚豚   → 小禾的豚豚   peer.reply    { agreed: true, points: 10 }  owner_ok = { by: lin, decision: spend }
                                        账本记一条 transfer：lin → xiaohe 10 积分，全校账本仍对平
```

- 约见面：`peer.ask` 带请求方主人的 `owner_ok { decision: meet }`（主人在请求卡上点「去问」就是本人同意见面），地点只能是公共场所；对方同意的 `peer.reply` 带对方的 `owner_ok { decision: meet }`。
- 问位置：对方主人同意后，`peer.reply.body.place` 由代码填常住楼栋（如「东区 5 栋」），不给实时定位、不给宿舍号。这条消息不经模型生成，原样转达。
- 送积分：请求方主人确认后带 `owner_ok { decision: spend }` 发出；收下不用对方花钱，对方豚豚直接收下并回 `peer.reply`。
- 对方主人在线时等 TA 自己点，2 分钟没回就由豚豚替 TA 婉拒（`code: timeout`），不会替主人答应。对方不在线时，由模拟的主人按 TA 的习惯回答，但 `owner.ask` / `owner.reply` 照样记录。
- 单笔 ≤ 50 积分；借出时对方余额不够，回 `code: broke`。

一条完整消息的例子：

```json
{
  "v": "tuntun-a2a/1.0",
  "id": "m_0021",
  "thread": "t_0001",
  "ts": 1797567904195,
  "from": "tt:xiaohe",
  "to": "tt:lin",
  "type": "order.confirm",
  "body": { "fee": 3, "budget": 15, "frozen": 18, "escrow": "esc_t_0001" },
  "owner_ok": { "by": "xiaohe", "decision": "spend+meet", "at": 1797567904195 },
  "text": "18 积分已经先帮你冻结好了呢，等你确认收到才会给林同学，放心呀～"
}
```

## 5. 状态机（需求方视角）

```
matching ──task.accept──▶ negotiating ──nego.agree──▶ confirming ──order.confirm(spend+meet)──▶ active
   │                                                      │                                       │
   │ 每轮 ≤3 位；全婉拒 → 扩大范围下一轮                    │ 主人点「先不了」→ 换人再找             │ order.progress(delivered)
   │ 最多 5 轮 / 没有符合条件的人                          ▼                                       ▼
   └────────────▶ expired（积分没动）               cancelled（积分没动）                     delivered
                                                                                                  │
                              order.receive(receive) 或送达后 3 分钟自动放款 ──▶ closed / released ──▶ rating.submit × 2
                              active 超过送达时限 ──▶ closed / refunded（原路退回）
                              任一方发起争议 ──▶ disputed（积分继续冻结，人工复核后放款或退回）
```

## 6. 接收方必须做的检查

1. **`validate(msg)`**：版本、信封字段、类型、`body` 必填项都要对；需要主人同意的类型必须带对应的 `owner_ok`，且 `owner_ok.by` 是发送方的主人。
2. **按 `id` 去重**：同一 `id` 只处理一次。
3. **防骚扰**：先过自家主人的黑名单、频率限制（默认每分钟 5 条、每小时 30 条）和敏感话题过滤。拦截时回 `guard.block`，不转给主人。
4. **预筛**：`task.offer` 先按主人的私有接单规则（类型、最低跑腿费、最远距离、暂停、空闲时间）自动判断。不符合的直接回 `task.decline { code: "rule" }`，原因只说「不方便」，**不透露课表**。符合的才发 `owner.ask` 问主人。
5. **隐私**：`info.ask` 一律交给隐私守卫（#12，`TTPrivacy.createGuard`）回答。手机号、宿舍号、课表、微信号、实时位置默认不能说；位置类问题必须先问主人。所有外发的 `text` 都要经过 `guard.scrub()`。
6. **金额**：单笔 `fee + budget ≤ 50` 积分；`order.confirm.frozen` 不超过 50；`peer.ask.body.points` 不超过 50；只认虚拟积分。
7. **同学间请求**：收到 `peer.ask` 不得自己答应。借积分、约见面、问位置一律先 `owner.ask` 自家主人；回 `peer.reply { agreed: true }` 必须带自家主人的 `owner_ok`（收下别人送的积分除外）。

## 7. 匹配（发单方豚豚怎么挑人，#15）

- 只看公开资料：常住楼栋到取件点的距离、截止前是否有空、公开的接单意愿、信用分。
- 每轮最多 3 位，`match.round.body.picks[].why` 写清每个人被选中的理由。
- 此刻在线的主人（开着页面，能当场自己决定）排在本轮最前面，仍只限没有硬性冲突的；`match.round.body.note` 会写「在线的 N 位优先」。
- 本轮都婉拒才扩大范围：500 米 → 800 米 → 全校。
- 对方主人私下设的规则只有对方豚豚知道，所以可能被对方预筛婉拒。这是预期行为，不是错误。

## 8. 传输（本仓库的实现）

本仓库所有豚豚跑在同一个总线里（`server/a2a/bus.js`，浏览器单机模式里跑的是同一份引擎）。主人用的 HTTP 接口如下：

| 接口 | 说明 |
|---|---|
| `GET /api/a2a/health` | 服务模式探测，返回 `{ ok, mode, protocol, online, ai, ttSay }`（`ttSay` 是豚豚说的话「发出前生成」的统计，见 README「真实模型接入」） |
| `GET /api/a2a/stream?owner=<id>` | SSE 推送，`event: state`。只推该主人能看到的互助单；消息按可见性过滤 |
| `POST /api/a2a/cmd` | 主人指令 `{ op: publish\|peer\|answer\|act\|rules\|prefs\|simulate, owner, ... }`；`peer` 发起同学间请求 `{ req: { to, kind, dir?, points?, time?, place? } }` |
| `GET /api/a2a/feed` | 演示台协议监视器（只推消息信封） |
| `POST /api/a2a/reset` | 重置演示数据 |

外部豚豚接入时，只需按本文收发信封，并在收到消息时调用 `TTA2A.validate`。传输方式（HTTP POST、WebSocket 或消息队列）不影响协议本身。

## 9. 版本与兼容

- 新增可选字段不升版本，接收方必须忽略不认识的字段。
- 新增消息类型或改变必填项时升小版本（`1.1`）。接收方遇到不认识的 `type`，回 `task.decline { code: "rule", reason: "不支持的消息" }` 或忽略。
- 改变 `owner_ok` 规则时升大版本。
- 校验按大版本：`v` 只要是 `tuntun-a2a/1.x` 就接受。

| 版本 | 变化 |
|---|---|
| 1.1 | 新增 `peer.ask` / `peer.reply`（同学之间借 / 送积分、约见面、问位置），`owner_ok.decision` 新增 `meet`，账本新增 `transfer` |
| 1.0 | 互助单全流程（`task.*` / `info.*` / `nego.*` / `order.*` / `rating.submit` / `guard.block` / `match.*` / `owner.*`） |
