# 评审演示视频：录制方法与要求

每道题单独一支视频：**真实服务端 + 真实模型 + 真实 Chrome 点击**的录屏，豆包语音合成 3.0 配音，字幕、镜头推拉、评分点徽标都在录制时叠加，最后用 AVFoundation 合成 1920×1080 / 30 fps 的 MP4。讲到的每个数字、每个提交号都在录制时对照真实状态核对（`must()`），不一致就中止，**不出片**。

样板：`q11.mjs`（第 11 题，3 分 44 秒，23 项核对）。新题照着它写。

## 一、评委评分表（结构固定，按这个顺序）

| # | 段落 | 建议 | 我们的目标 | 要点 |
|---|---|---|---|---|
| 1 | 产品介绍 | 0:30 | ~0:15 | 产品名、赛题编号、解决的问题，一句话说清（`titleSlide`） |
| 2 | 本地文件夹 | 0:30 | ~0:25 | 真实项目目录、源码结构、**数据库结构**、**启动文件**；分清前端 / 后端（`folderPage` + `focusGroup`） |
| 3 | 前后端代码 | 0:30 | ~0:25 | 打开真实源码：一个前端关键函数 + 一个后端路由 / 服务函数，讲清请求链路；**强调前端不直连数据库，经后端 API**（`codePage` + `step`） |
| 4 | Git 与 GitHub | 0:30 | ~0:15 | 本地项目目录 + 本地 git log，最新 commit 与远端对应（`gitPage`）。**不必打开 GitHub 网页**（用户确认：用本地项目目录即可；网页易被限流） |
| 5 | 完整产品演示 | 2:30 | ~2:00–2:30 | 实际操作网页：输入、处理、结果、数据保存；**每个功能单独说明，反复点评分点**（`st.score()` 徽标 + 口播「评分点一…」） |
| 6 | 突出亮点 | 0:15 | ~0:10 | 可选：动效、技术优势（`listSlide`） |
| 7 | AI 使用与引用 | 0:15 | ~0:20 | 模型、用途、技术来源、参考、**AI 辅助开发声明**（`listSlide`） |

总时长 **3–5 分钟，尽量 4 分钟内**；产品演示以外的段落都压短。口播按 6 字/秒估（豆包 1.15 倍速），全片旁白 ≈ 1100–1300 字。

## 二、硬性要求

- **真实数据**：进程内启动项目自己的服务端（临时数据库）、接真实模型；页面用真实 Chrome 点击。不放截图冒充，不用假数据冒充真实结果（题目本身要求的模拟数据集除外，口播里说明是生成的）。
- **核对**：口播 / 字幕里的数字、状态、提交号，录制时都用 `must(条件, '说明')` 对照服务端真实状态核对；失败就抛错、不出片。
- **密钥**：只从 `.env` 读；不打印、不进仓库、不进前端；`.env` 必须在 `.gitignore` 里。
- **不无限重试**：模型调用最多重试 1 次；录制失败修好再整支重录。
- **Git 段**：用本地项目目录和本地 git log 讲，不打开 GitHub 网页。已推送的项目，`gitPage` 顺带显示远端提交号与本地一致；没推送的项目，不必为录视频去推送。推送到 GitHub 需要用户明确同意。
- **视频不进仓库**：MP4 很大（100 MB+），输出目录要被 `.gitignore` 忽略或在仓库外。
- 红线照题目：虚拟积分 / 虚构人物 / 不接真实支付等，口播和画面里不能出现违规字样。

## 三、工具组成（`scripts/video/`）

| 文件 | 作用 |
|---|---|
| `studio.mjs` | 录屏舞台：三块幕布 a / b / c（iframe，交叉淡入）、CDP 逐帧录屏、字幕条、光标与点击波纹、橙色高亮框、镜头推拉、评分点徽标、**录制位排队**（整机同时最多 3 个录制，共享文件 `$TMPDIR/video-record-slots/max` 可随时调） |
| `tts.mjs` | 配音：豆包语音合成 3.0（`DOUBAO_TTS_API=seed3`）/ v1 / v3；`--preview` 用 macOS `say`。按内容哈希缓存，顺序合成，最多重试 1 次，报错脱敏 |
| `compose.swift` | AVFoundation：恒定 30 fps H.264 + 配音轨合成 MP4；`--probe` 看参数，`--thumbs` 抽帧（首次运行自动 `swiftc` 编译） |
| `slides.mjs` | `titleSlide(q)`（题目卡）等 |
| `pages.mjs` | `folderPage` / `codePage` / `gitPage` / `gitInfo` / `listSlide`：内容在调用时从磁盘、真实数据库、真实 git 读取 |
| `q11.mjs` | 第 11 题录制脚本（样板） |

环境：macOS、Google Chrome、`swiftc`（Xcode 命令行工具）、Node 22+、`playwright-core`（devDependency，只录制用）。

`.env`（豆包语音合成 3.0，团子 3.0 音色）：
```
DOUBAO_TTS_API=seed3
DOUBAO_TTS_API_KEY=…            # 火山引擎控制台 API Key
DOUBAO_TTS_VOICE=multi_female_tuanzi_v3_uranus_bigtts
DOUBAO_TTS_SPEED=1.15
```

## 四、给别的项目用

1. 复制 `studio.mjs tts.mjs compose.swift slides.mjs pages.mjs README.md` 到该项目的 `scripts/video/`（或同类目录）；`npm i -D playwright-core`（项目没有时）。
2. 把豆包的 4 行配置加进该项目的 `.env`（先确认 `.env` 被 `.gitignore` 忽略；用命令追加，不要打印出来）。
3. **改 `pages.mjs` 的 `folderPage` 分组规则**（文件开头的 `GROUPS` / `groupOf` / `OPEN_DIRS` / `BLOCK_ID` 和图例文字），对应该项目的前端、后端、共享代码、数据库、启动文件目录。`codePage` / `gitPage` / `listSlide` 通用。
4. `titleSlide(q)` 的题目信息照该题的题面填（编号、标题、等级、满分、场景、要求、评分标准、红线）。
5. 照 `q11.mjs` 写每道题的 `qNN.mjs`；每题一支，单独录。
6. 输出放在**该项目文件夹**的 `提交视频/`（视频不进 git），同名 `.srt` 字幕一起放；正式版顺便生成 `视频讲稿.md`。

## 五、`openStudio` 速查

```js
const st = await openStudio({ base, workDir, tts, slides, unframe: ['https://github.com/**'], label: '项目 · 第 N 题' });
await st.start();                       // 开始录屏（拿到录制位才会走到这里）
await st.chapter('5 · 完整演示 · …');     // 字幕条上方的小标题
await st.scene('a', '/__video/title.html');          // 装页面并淡入；slides 里的页面走 /__video/<名字>.html
st.load('b', '/app.html');              // 后台先装（不显示），之后 st.fit('b', true); st.show('b')
await st.fit('b', true);                // 整页缩到字幕条上方居中：底部按钮不会被字幕挡住（实机演示页一律开）
await st.zoom({ x, y, w, h });          // 镜头推近（页面坐标），自动避开字幕条；st.unzoom() 回到基准
await st.click(locator); await st.type(locator, '文字');   // 光标移过去、波纹、真实点击 / 输入
await st.ring(locator); st.unring();    // 橙色高亮框
st.score('评分点名称', 35);              // 顶部弹出评分点徽标（约 4 秒）
const p = st.say(N.x);                  // 排队播一句（返回这句播完的 Promise），动作可以和讲解同时进行
await st.stop(); st.compose(OUT);       // 合成
```
讲稿写法 `{显示|读法}`：字幕显示前半，配音读后半（英文缩写、文件名、提交号要给读法）。

## 六、经验（踩过的坑）

- **先做动作、后讲解**：有时间窗的操作（如在线主人 12 秒内接单）不要等口播结束；讲解可以事后回看监视器补。
- **模型在想的时候不留空白**：等模型时先讲一句；还没好就再讲一句备用的（`r1b2`）。
- **详情页可能没有底部标签栏**：先点返回再切标签。
- **底部字幕**：实机页面用 `fit` 模式；自做的页面内容一律在 y ≤ 960 以内。
- **公开网页嵌入**（可选，现在不用）：多项目同时打开 GitHub 页面会触发限流（Too many requests）。GitHub 默认禁止 iframe，`unframe` 只对文档请求去掉 `X-Frame-Options` / `CSP` 头；用 `getByText(短提交号)` 找到并放大。
- **行号别写死**：`codePage` 的行号按锚点字符串现找（见 `q11.mjs` 的 `lineOf`）。
- **数字随代码变**：讲「21 种消息」这类数字前，用代码里的真实常量 `must()` 一下；顺手修掉文档里的旧数字。
- **先 `--preview` 或分段试跑**选择器，再正式录；正式录一次约等于视频时长 + 1 分钟合成。
- 录完**抽帧检查**（脚本结尾会打印抽帧目录）：看镜头、字幕、徽标、有没有报错状态，再交付。
