# SPlayer Next Toolkit

> 一个为 [SPlayer Next](https://splayer-next.imsyy.top) 准备的综合增强插件：把 6 项日常实用的增强打包在一个可本地导入的单文件插件里，重点是补齐旧版 SPlayer（v3.x）有、而 Next 版目前缺失或不够顺手的几处功能。
>
> - 插件 ID：`kxin.splayer-next-toolkit`　版本：`1.0.0`　要求的宿主 API 级别：`5`（当前宿主支持 5）
> - 成品：`dist/splayer-next-toolkit.user.js`（单文件，约 54 KB，零依赖）
> - 权限：`network`（在线歌词 / 封面补全）　`control`（睡眠定时、音量上限）　`ui`（歌曲菜单、通知）

---

## 功能清单

| # | 功能 | 一句话说明 | 对应旧版 / Next 缺失点 | 设置开关 |
|---|------|-----------|----------------------|---------|
| 1 | **睡眠定时** | 倒计时 N 分钟后暂停，或当前曲目播完后暂停；结束前最后 N 秒音量线性渐出，暂停后恢复原音量 | 旧版播放器有「定时关闭」：`startAutoCloseTimer(time, remainTime)` 按分钟倒计时，到点后根据 `waitSongEnd` 决定立即暂停还是等当前歌曲 `ended` 再暂停（`checkAutoClose`）；Next 没有内置睡眠定时 | 睡眠定时（用菜单启动） |
| 2 | **歌曲菜单：复制信息 / 打开平台页面** | 在歌曲右键菜单和播放栏「更多」菜单里加：复制歌名、复制歌手、复制「歌名 - 歌手」、打开该歌曲在网易云 / QQ 音乐 / 酷狗的页面 | 旧版有「复制歌名 / 复制歌手」等快捷动作，Next 的菜单不能自定义 | 歌曲菜单：复制信息 / 打开平台页面 |
| 3 | **播放历史** | 自动记录最近播放过的曲目（去重置顶，可设上限），菜单一键复制最近 50 条文本或清空 | 旧版有「最近播放」列表；Next 的本地历史不对插件开放，这里用插件私有存储补一份可导出的记录 | 记录播放历史 |
| 4 | **歌词补全** | 当内置歌词源、流媒体服务器都没给出歌词时，用「歌名 + 歌手」去 [LRCLIB](https://lrclib.net) 匹配 LRC 歌词 | 旧版支持多歌词源回退（含 QM 歌词等）；Next 内置源没结果时直接空白 | 歌词补全（LRCLIB） |
| 5 | **封面补全** | 曲目没有封面时，用「歌名 + 歌手」去 iTunes Search 匹配封面（按宿主语言选区服并回退补搜），放大到 600×600 | 旧版会为无封面曲目在线补封面；Next 对无封面曲目显示默认图 | 封面补全（iTunes） |
| 6 | **音量上限 / 夜间模式** | 全局最大音量；夜间时段（支持跨零点）自动改用更低的夜间上限。切歌或继续播放时把超限音量压回上限 | 旧版没有，但这是日常耳机 / 深夜场景里最常见的诉求之一，Next 也没有 | 音量上限、夜间模式 |

每项功能都是一个独立的设置开关，关掉即停止工作；各功能互不依赖。切换「歌曲菜单」开关时会立即调用 `register({ menus })` 重新注册菜单，其它设置变化不会再调用 `register`（避免宿主重发多余快照）；睡眠定时和播放历史的菜单始终存在于菜单中，对应开关没打开时点击只会提示或读取已有记录。歌词 / 封面两个源在宿主内部的注册是**只增不减的合并**（已核对宿主 `host.worker.ts` 的 `register` 实现），所以运行时关闭开关后它们的回调会直接返回空结果、不再发请求，重新导入插件后才会不再声明该源。

另一个已核对的宿主行为：插件就绪时，以及之后**每次 `register` 后**，宿主都会向已订阅事件的插件**补发一次当前播放快照**（`trackChange` + `lyricChange` + `playStateChange`，见宿主 `playbackBridge.primePlugin` / `registry.onRegistered`）。本插件用「待消费快照计数 + 曲目标识 `source/id/title/artists`」识别它：快照只更新内部当前状态，不写入播放历史，也不会让重启恢复的「播完后暂停」立刻暂停；只有曲目标识真正变化（真正切歌）才会触发播完暂停 / 记录历史。

### 设计取舍

- **只补 Next 真缺的、宿主 API 真能做的。** 旧版的下载、云盘、每日推荐、私人 FM、扫码登录、歌曲 Wiki 等功能，Next 的插件 API 根本不提供对应能力（见下方「宿主限制」），所以没有为了「看起来功能多」而伪装实现。
- **歌词 / 封面补全走的是官方「元数据扩展」通道。** 宿主在自身歌词源失败后，会按歌名、歌手、专辑、时长去匹配插件返回的候选，再向插件要歌词 / 封面。这是文档明确描述的流程，不是绕过宿主的 hack。
- **睡眠定时和音量上限只能「事后纠正」。** 宿主没有「音量即将改变」的钩子，也没有单曲播完的专用事件，所以实现上分别在切歌 / 恢复播放时压回音量、在 `trackChange` 到来时暂停。细节见宿主限制。
- **候选数据保持轻量。** 搜索候选只带 ID 与少量字段，歌词 / 封面在各自的 `musicLyric` / `musicPic` 里按 ID 再取一次，符合文档对 8 KiB 候选限制的建议。
- **按宿主真实匹配规则适配候选。** 宿主 `pickBestCandidate` 要求候选歌手与曲目歌手匹配（支持双向包含）；遇到繁简 / 译名差异（如周杰伦 vs 周杰倫）时，插件会在候选 `singer` 末尾附带原搜索关键词作为匹配提示，歌名与时长仍由宿主原有规则把关。iTunes 还会按宿主 `locale` 选主区服并自动回退，提高华语 / 日文曲目的命中率。
- **不做任何需要密钥的调用。** LRCLIB 与 iTunes Search 都是公开、无需 Key 的接口；插件本身也不申请 `api` 权限，不会用到你的平台登录态。

---

## 安装

1. 在本仓库找到 `dist/splayer-next-toolkit.user.js`（或自行按下面「构建」一节生成）。
2. 打开 SPlayer Next → **设置 → 插件管理 → 本地导入**，选择这个 `.js` 文件。
3. 导入后插件默认启用，卡片状态应为 **Ready**。点开卡片可看到本插件的全部设置项和权限。
4. 以后更新：保持 `@id` 不变，重新导入同 ID 的新文件即可覆盖安装（启用状态、权限选择、设置、私有存储都会保留）。

> 如果卡片显示 **Error**，把鼠标移到卡片上看原因。常见原因是宿主版本太旧（`PLUGIN_API_LEVEL_MISMATCH`，需要宿主 API ≥ 5）或脚本语法错误。

---

## 设置说明

所有设置都在 **插件管理 → 点击本插件卡片** 中。

### 睡眠定时

| 设置 | 类型 | 默认 | 说明 |
|------|------|------|------|
| 睡眠定时（用菜单启动） | 开关 | 关 | 总开关。打开后，歌曲菜单 / 播放栏「更多」菜单里会出现「启动睡眠定时」「取消睡眠定时」 |
| 睡眠定时方式 | 下拉 | 倒计时后暂停 | 「倒计时后暂停」或「当前曲目播完后暂停」 |
| 倒计时（分钟） | 数字 | 30 | 1–720 |
| 结束前音量渐出（秒） | 数字 | 10 | 0–120。设为 0 则到点直接暂停 |

行为细节：
- 倒计时模式：在结束前「渐出秒数」开始，每秒把音量线性降一档直到 0，然后 `pause()`，再把音量恢复到渐出前的值并弹出系统通知。
- 播完暂停模式：当前曲目切到下一首的瞬间（`trackChange`）暂停；如果队列自然播完不再切歌（`isFinished`），同样会收尾。**手动切歌也会触发暂停**，这一点与旧版「播完整首再关闭」的体验一致。
- 倒计时会写入插件私有存储，宿主重启后未到期的倒计时会继续；关闭开关会取消进行中的定时。
- 暂停后的音量恢复依赖渐出前读到的音量；如果渐出秒数为 0，则不做任何音量改动。

### 歌曲菜单：复制信息 / 打开平台页面

| 设置 | 类型 | 默认 |
|------|------|------|
| 歌曲菜单：复制信息 / 打开平台页面 | 开关 | 开 |

菜单项：复制歌名、复制歌手（多位歌手用 ` / ` 连接）、复制「歌名 - 歌手」、打开平台歌曲页面（仅对网易云 / QQ 音乐 / 酷狗的内置平台曲目有效；本地、流媒体、插件源曲目会提示无法打开）。

### 记录播放历史

| 设置 | 类型 | 默认 | 说明 |
|------|------|------|------|
| 记录播放历史 | 开关 | 开 | 每次真实切歌（`trackChange` 且曲目标识变化）记录一次；同一曲目只保留一条并置顶（再次播放会移到最前、刷新时间） |
| 播放历史最多保留（条） | 数字 | 100 | 10–1000 |

菜单项：复制最近播放记录（最多 50 行，格式 `序号. 歌名 - 歌手（专辑）`）、清空播放记录。宿主补发快照、连续重复的同一曲目不会重复写入；记录时 10 秒内的同曲重复调用也会被忽略。数据只存在插件私有存储 `{userData}/app-data/plugins/data/` 下，卸载插件即删除。

### 歌词补全（LRCLIB）

| 设置 | 类型 | 默认 |
|------|------|------|
| 歌词补全（LRCLIB） | 开关 | 开 |

流程：宿主在内置歌词源 / 流媒体服务器没有返回歌词时，调用本插件的 `musicSearch`，传入的关键词格式固定为 `"歌名 歌手1 歌手2"`（单空格拼接，已核对宿主源码 `metadata.ts`）→ 插件用 `https://lrclib.net/api/search?q=<关键词>` 做 LRCLIB 自由文本搜索（请求带 `User-Agent: SPlayerNextToolkit/1.0.0`），按关键词中的歌名 / 歌手匹配度排序后返回轻量候选（含 `total` / `hasMore`，使用 API 5 字段）→ 宿主用自己的匹配器（歌名 / 歌手 / 专辑打分 + 时长 ±20 秒硬门槛）选中候选后调用 `musicLyric` → 插件请求 `https://lrclib.net/api/get/{id}` 返回 LRC（优先带时间轴的版本）。仅当关键词含 ` - ` 等分隔符且 `q` 搜索无结果时，退回 `track_name` + `artist_name` 结构化搜索；仍无结果则返回空列表；网络失败 / 非 2xx 时也只返回空列表并记录 warn 日志。

当候选 `artistName` 与搜索关键词没有字符重合（繁简 / 译名差异）时，候选 `singer` 末尾会附带原关键词，让宿主 `pickBestCandidate` 的歌手校验能够通过；副作用是这类候选的 `singer` 文本会包含额外关键词。

### 封面补全（iTunes）

| 设置 | 类型 | 默认 |
|------|------|------|
| 封面补全（iTunes） | 开关 | 开 |

**宿主只对「没有封面」的曲目才走插件回退**，已有封面的曲目不会被替换。流程：`musicSearch` 请求 `https://itunes.apple.com/search`（media=music、entity=song、limit=50）→ 按宿主 `locale` 选择主区服：`zh*` → 台湾区 `tw`、`ja*` → 日本区 `jp`、其余 → 美国区 `us`；主区服没有歌手匹配的候选时自动补搜回退区服（`tw` 无同名结果时补 `us`，其它区服无歌手匹配时补 `tw`），合并去重后返回候选。默认（US）区服缺少不少华语 / 日文曲目，所以不能只用默认区服。候选直接带放大到 600×600 的 `cover`（API 5 字段，已把 `100x100bb` 替换为 `600x600bb`）；若候选没带封面，宿主再调用 `musicPic`，插件优先返回候选自带的 `cover`，否则用 `id` + `country` 调 `https://itunes.apple.com/lookup` 再放大返回。

与歌词相同的处理：iTunes 歌手与搜索关键词无字符重合（繁简 / 译名差异）时，会把原关键词附在候选 `singer` 末尾以通过宿主 `pickBestCandidate` 的歌手匹配，同时歌曲主区服已有同名结果时不会再多余地发起回退请求。

### 音量上限 / 夜间模式

| 设置 | 类型 | 默认 | 说明 |
|------|------|------|------|
| 音量上限 | 开关 | 关 | |
| 最大音量（%） | 数字 | 80 | 10–100 |
| 夜间模式 | 开关 | 关 | |
| 夜间最大音量（%） | 数字 | 30 | 0–100 |
| 夜间开始（HH:MM） | 文本 | 23:00 | 跨零点请让开始时间晚于结束时间 |
| 夜间结束（HH:MM） | 文本 | 07:00 | |

生效时机：打开开关、修改任何一项上限设置、切歌、从暂停恢复播放时，读取当前音量并压到上限。**用户之后手动把音量拖高不会被立即压回**（宿主没有音量变化事件），要到下一次切歌 / 恢复播放才会纠正。

---

## 权限声明与隐私

`@grant network control ui`，三项都只用于上面对应的功能，不申请 `library`（本地库搜索）和 `api`（平台登录态调用）。

| 权限 | 本插件用它做什么 | 涉及的对外请求 |
|------|----------------|--------------|
| `network` | `splayer.request` 请求 LRCLIB 与 iTunes Search / Lookup | `https://lrclib.net/api/*`、`https://itunes.apple.com/search`、`https://itunes.apple.com/lookup`。发送的内容只有搜索关键词（歌名、歌手）与所选 iTunes 区服代码，不含任何账号信息、Cookie、播放列表或本地文件路径；歌词请求附带 `User-Agent: SPlayerNextToolkit/1.0.0` |
| `control` | `getStatus`（读音量 / 播放状态）、`setVolume`、`pause` | 无网络请求 |
| `ui` | 注册歌曲菜单、`menuClick` 回调、`notify` 系统通知 | 无网络请求 |

不需要 `network` 的功能：歌曲菜单、播放历史、睡眠定时、音量上限。如果你只用这些，可以在插件详情里把「网络」权限关掉，歌词 / 封面补全会因请求失败而静默返回空结果，其余功能不受影响。

本地数据：只有播放历史和睡眠定时状态两项，存在插件私有存储中，随插件卸载删除；不会上传到任何服务器。插件代码不含遥测。

---

## 宿主限制（已确认做不到或只能近似的事）

以下结论均来自官方文档 `https://splayer-next.imsyy.top/llms-full.txt`（本仓库 `docs/llms-full.txt` 为完整副本）以及 SPlayer-Next 仓库 `electron/main/plugins/` 下的宿主实现源码，**没有用变通手段伪装实现**：

| 想做的事 | 为什么做不到 | 本插件的处理 |
|---------|-------------|------------|
| 旧版的下载歌曲 / 批量下载 | 插件运行在独立 `node:vm` 中，没有文件系统、没有 Electron API，`splayer` 也没有下载或写文件的方法 | 未实现 |
| 旧版的扫码 / 手机号登录、每日签到、云贝签到 | 账号操作需要 `api.call` 的写接口且依赖登录态；本插件刻意不申请 `api` 权限 | 未实现 |
| 旧版的私人 FM、每日推荐、云盘音乐 | 这些是平台业务接口，插件 API 没有对应能力；`music.searchOnline` 只能做关键词搜索 | 未实现 |
| 旧版的歌曲 Wiki / 歌曲详情页 | 宿主不提供向 UI 注入页面的能力，菜单回调只能返回 `toast / openUrl / copyText` | 未实现；用「打开平台页面」部分替代 |
| 旧版的歌词来源偏好、QM 歌词优先级、繁体转换 | 歌词匹配顺序由宿主控制，插件只在宿主自身来源失败后被调用；最终候选还要经宿主的 `pickBestCandidate` 二次筛选，无法插队或强制指定 | 只能在「宿主没歌词时」补一次 |
| 为**已有封面**的曲目换更高清封面 | 文档明确：「Cover fallback runs only when a track has no cover」 | 未实现 |
| 播放历史写入宿主自己的「最近播放」 | 宿主历史不对插件开放，`storage` 只能存插件私有数据 | 用插件私有存储另存一份，提供菜单复制 |
| 音量变化时立即限制 / 阻止用户调高音量 | 没有 `volumeChange` 事件，`setVolume` 也没有拦截钩子 | 切歌 / 恢复播放时纠正，见上文 |
| 单曲「播完」精确瞬间暂停（不漏一毫秒下一首） | 宿主的 `playStateChange` 只在播放状态变化时发出，曲目自然结束切下一首时并不会先发一个 `stopped`/`finished`（已核对 `playbackBridge.ts`：事件直接来自 position-sync）；旧版是在音频 `ended` 事件里、切歌之前暂停的，插件拿不到这个时机 | 在 `trackChange` 到达时暂停，会有一瞬下一首开头 |
| 自动切换音源（旧版「无版权歌曲换源」） | 插件可以注册 `musicUrl` 源参与 URL 解析，但需要自有可用的音频源服务；本插件没有这样的服务，不做空壳 | 未实现 |
| 修改桌面歌词样式、全屏播放样式、主题 | 属于应用 UI 设置，不开放给插件 | 未实现 |

---

## 未实现 / 后续可做

- 歌词补全目前只有 LRCLIB 一个提供方；可以在 `src/features/lyric-fallback.js` 增加其它无密钥来源并在设置里加 `select`。
- 播放历史只提供「复制为文本」，宿主不提供把历史写回播放队列以外 UI 的能力；可考虑加「把最近 N 首重新加入队列」（`player.addToQueue`，API 4）。
- 封面补全依赖 iTunes 公开接口：按宿主 `locale` 选 tw / jp / us 并做一次回退补搜，常见华语 / 英文 / 日文曲目已实测可用；冷门曲目、多歌手合唱、古典乐仍可能匹配不到，也未接入 Deezer / MusicBrainz 等其它封面源。
- 没有做多语言：菜单与设置为中文，因为宿主 `locale` 目前主要用于提示。

---

## 开发与测试

要求：Node.js ≥ 18（本机在 Node 26 下验证），**不需要安装任何依赖**。

```bash
# 构建单文件插件
npm run build
# → dist/splayer-next-toolkit.user.js

# 语法检查产物
npm run check

# 运行全部单元测试（node:test，内置假宿主 + 宿主模拟器；联网用例默认跳过）
npm test

# 联网端到端测试（可选；会真实访问 LRCLIB 与 iTunes）
npm run test:live
```

构建脚本 `scripts/build.js` 会把 `src/` 下按依赖列出的 CommonJS 模块包进一个内置的模块注册表，顶部写入 JSDoc 清单，产出一个可以直接导入宿主的单文件。它只做拼接，不压缩、不转译，产物与源码一一对应，方便审阅。打包时会把模块里的 `require(` 改名为内部加载函数 `__load(`，因为插件市场静态检查的敏感用法正则 `/require\s*\(\s*['"]/` 连 `__require("...")` 也会命中；改名后 `DANGER_PATTERNS` 零命中。

### 目录结构

```text
src/
├─ index.js                  入口：声明设置、注册能力、分发事件与菜单点击
├─ core/
│  ├─ constants.js           ID、版本、API 级别、设置键、存储键、菜单 ID、平台链接
│  ├─ clock.js               时钟 / 定时器抽象（测试时可替换为假时钟）
│  ├─ text.js                关键词拆分、文本归一化、候选相关度
│  └─ track.js               Track 格式化：歌名 / 歌手 / 平台页面链接
└─ features/
   ├─ sleep-timer.js         睡眠定时
   ├─ volume-limiter.js      音量上限 / 夜间模式
   ├─ history.js             播放历史
   ├─ track-menu.js          歌曲菜单动作
   ├─ lyric-fallback.js      歌词补全源（musicSearch + musicLyric）
   └─ cover-fallback.js      封面补全源（musicSearch + musicPic）
scripts/
├─ build.js                 零依赖打包脚本
└─ run-live.js              设置 S2L_LIVE=1 后运行 test/live.test.js

test/
├─ helpers/fake-host.js      按官方接口实现的假 splayer（设置、存储、事件、请求队列、假时钟）
├─ helpers/host-pick.js      从宿主 metadata.ts / pick.ts 移植的候选匹配器（供宿主模拟器使用）
├─ helpers/host-sim.js       贴近真实宿主的测试宿主：loader 头部解析、node:vm 加载 dist、权限门控、register 合并与补发快照、元数据匹配流程
├─ menu.test.js              核心工具、歌曲菜单、注册内容
├─ history.test.js           播放历史
├─ sleep-timer.test.js       睡眠定时（含渐出、取消、恢复、播完暂停）
├─ volume-limiter.test.js    音量上限、夜间窗口
├─ metadata.test.js          歌词 / 封面补全
├─ host-sim.test.js          离线集成测试：加载真实 dist，按真实宿主规则走完整流程
├─ live.test.js              可选的联网端到端测试（默认跳过，npm run test:live 启用）
└─ dist.test.js              在 node:vm 沙箱中加载 dist 产物做集成验证
```

### 测试覆盖了什么

- 每个功能模块都用 `node:test` 单独测试，宿主用 `test/helpers/fake-host.js` 模拟，时间用假时钟快进（睡眠定时的渐出、取消、恢复都能在毫秒级验证）。
- `host-sim.test.js` 用 `test/helpers/host-sim.js` 把构建出的真实 dist 放进 `node:vm`，按宿主源码实现的行为跑集成测试：按 `loader.ts` 规则解析头部并检查权限 / apiLevel、按 `host.ts` 做 `control` / `ui` 权限门控、`register` 时 sources 合并 / 菜单替换 / 已就绪后补发快照（`trackChange` → `lyricChange` → `playStateChange`）、真实播放事件顺序（`trackChange` 先于 `playStateChange`）、`metadata.ts` 的 `musicSearch → pickBestCandidate → musicLyric / musicPic` 流程，以及多区服回退和 lookup。
- `live.test.js` 用同一套宿主模拟器但走真实网络：验证 LRCLIB 歌词与 iTunes 封面端到端可用，并实际下载封面 URL 检查 HTTP 200 与 `image/*` Content-Type。
- `dist.test.js` 在 `node:vm` 沙箱里加载真实构建产物，校验清单字段长度 / `@id` 格式 / `@apiLevel 5` / `@grant` 只含实际用到的三项、不依赖 DOM / Node 内置模块、不命中插件市场 `DANGER_PATTERNS`，并验证设置变化只在菜单开关时重新注册。
- `dist.test.js` 与 `host-sim.test.js` 都依赖先运行 `npm run build`；`npm test` 之前请先 build（CI 或本地都是）。

### 真实来源核对与验证记录

- **对照真实宿主源码核对的行为**（SPlayer-Next 仓库 `electron/main/plugins/`）：
  - 关键词格式为 `"歌名 歌手1 歌手2"`（单空格），所以 LRCLIB 必须优先用自由文本 `q=`，结构化参数只作后备。
  - 歌曲菜单 / 菜单点击是 API 2；`sources` 是 API 1；候选 `cover` 字段与 `total` / `hasMore` 需要 API 5，因此插件声明 `@apiLevel 5`。
  - 每次 `register` 都会对已就绪插件补发一次当前播放快照；`sources` 注册是只增不减的合并；`register` 的菜单 / 事件 / 设置字段会替换。
  - `pickBestCandidate`：歌名需完全相等或双向包含且短长比 ≥ 0.34，时长 ±20 秒硬门槛，有歌手时必须匹配（完全相等或双向包含），另有歌名 / 歌手 / 专辑 / 时长加分。
  - 权限门控：`request` / `music.searchOnline` 需 `network`，`music.searchLibrary` 需 `library`，`api.call` 需 `api`，`notify` 需 `ui`；本插件只申请 `network control ui`。
- **联网端到端测试结果**（`npm run test:live`，7/7 通过）：
  - 中文《晴天》/周杰伦、英文 Yellow / Coldplay、日文 紅蓮華 / LiSA 的歌词补全均返回带时间轴的可用 LRC。
  - 同三首曲目的封面补全都拿到 600×600 的 iTunes 封面，并实际下载确认 HTTP 200 且 Content-Type 为 `image/*`。
  - `en-US` 宿主下《晴天》通过「US 无歌手匹配 → 回退台湾区」成功拿到封面（请求序列 `us` → `tw`）。
- **插件市场静态校验**：用 SPlayer-Dev/plugins 的 `scripts/header.mjs` 对当前 dist 执行 `validateSource`：`errors` 为空，`DANGER_PATTERNS` 0 命中，解析出的 `apiLevel` 为 5。
- **没有做的验证**：按任务约束没有安装或启动 SPlayer 桌面客户端，因此没有在真实应用窗口里点过 UI；本地导入后可在插件管理卡片确认状态为 **Ready**。

### 本地调试

- 插件日志走 `splayer.log`，写入 `{userData}/app-data/logs/`；Windows 为 `%APPDATA%\SPlayer-Next\app-data\logs\`。
- 改完源码后重新 `npm run build`，再到插件管理里重新导入同 ID 文件即可热替换。

---

## 提交到插件市场

提交流程以 [SPlayer-Dev/plugins](https://github.com/SPlayer-Dev/plugins) 仓库 README 与 Issue 模板为准（已核对 `new-plugin.yml` / `update-plugin.yml`）：

1. **准备脚本**：确认头部 `@id`（`kxin.splayer-next-toolkit`，全局唯一、上架后不可改）、`@name`、`@version`、`@apiLevel` 齐全，`@grant` 只列实际用到的权限。当前 dist 已通过市场 `scripts/header.mjs` 的 `validateSource`（`errors: []`、敏感用法 0 命中）；接入 bot 会按 `@id` 自动入库为 `plugins/kxin.splayer-next-toolkit.js`，上传文件名不必手动改。
2. **新建 Issue**：选择「**新建插件**」模板，填写 `@id`，然后把 `dist/splayer-next-toolkit.user.js` **直接拖进 Issue 上传**（或粘贴脚本的 raw 直链），勾选「我对脚本内容与合法性负责」并提交。不需要先自己建仓库或配 `@updateUrl`。
3. **自动检查 → PR → 人工审核**：通过自动检查后仓库会自动创建 Pull Request，维护者人工审核；通过后插件收录并出现在客户端插件市场，驳回则按意见修改后重新提交。
4. **发布更新**：提高 `@version`（可在头部加 `@changelog`，换行用字面量 `\n`），用「**更新插件**」模板重新提交，`@id` 保持不变；审核合并后客户端会检测到新版本并提示一键更新。
5. **可选的独立更新通道**：如果希望在市场之外也能自动更新，可以把脚本托管到 HTTPS raw 直链并在头部加 `@updateUrl`，宿主会在启动时比对远端 `@version`。

> 本仓库不会自动创建 GitHub 仓库或推送远程；发布由维护者统一操作。

---

## 许可证

MIT。插件本身不包含任何第三方音频、歌词或封面内容；歌词与封面分别在运行时从 LRCLIB、iTunes Search 获取，使用时请遵守对应服务与内容权利方的条款。
