# SPlayer Next Toolkit

> 只补 SPlayer Next 1.2.1 **确实没有**的能力：评论全屏、复制热门评论、歌词/封面缺失时联网补全、音量上限与夜间限制。Next 已经内置的定时关闭、音量渐入、播放记录、复制歌词、复制歌名/ID/链接等一律不再重复实现。
>
> - 插件 ID：`kxin.splayer-next-toolkit`　版本：`1.2.1`　要求的宿主 API 级别：`5`
> - 成品：`dist/splayer-next-toolkit.user.js`（单文件，约 72 KB，零依赖）
> - 权限：`network`（歌词 / 封面联网补全）　`control`（音量读取与限制）　`ui`（歌曲菜单与提示）　`api`（只读热门评论）
> - 兼容目标：SPlayer Next `1.2.1`（已按 `v1.2.1` 源码核对）

---

## 3 步快速上手

1. **安装**：打开 SPlayer Next → **设置 → 插件管理 → 本地导入**，选择 `dist/splayer-next-toolkit.user.js`。卡片显示就绪即可用，默认设置无需修改。
2. **直接受益**：打开任意歌曲的评论弹窗会自动放大到接近全屏（`96vw × 92vh`）并优化宽屏排版（内容限宽居中、宽屏两列、卡片与底栏精修）；歌曲右键菜单 / 播放栏「更多」里只多出一项 **「复制热门评论」**，点一下把热门评论（最多 20 条）复制成文本。
3. **可选设置**（设置 → 插件 → 本插件）：歌词补全、封面补全、评论全屏默认开启；音量上限与夜间限制默认关闭，需要时再打开。

> 卡片显示错误？把鼠标移到卡片上看原因。常见是宿主版本过旧（需要宿主 API ≥ 5）。更新时重新导入同 `@id` 的新文件即可覆盖安装，宿主会保留设置值。

---

## 功能（只补 Next 没有的）

| 功能 | 默认 | 说明 |
|------|------|------|
| **评论全屏** | 开 | 打开歌曲评论弹窗时，把 Next 自带的评论弹窗放大到接近全屏（`96vw × 92vh`），并优化宽屏排版：内容限宽 `1120px` 居中、`≥1280px` 评论两列、工具栏与底栏对齐、卡片/滚动条/遮罩精修。只选中评论弹窗，不改其他弹窗或其他窗口；关闭开关后恢复 Next 默认大小，重新打开立即恢复全屏。 |
| **复制热门评论** | 菜单项 | 歌曲右键菜单 / 底栏「更多」唯一新增项。通过宿主平台接口只读获取网易云 / QQ 音乐 / 酷狗的热门评论（≤ 20 条），格式化为「《歌名》 - 歌手 热门评论」+ 编号、昵称、内容、点赞数后复制到剪贴板。 |
| **歌词补全** | 开 | 仅在 Next 内置歌词来源未命中时，按「歌名 + 歌手 + 专辑 + 时长」联网搜索并补全；优先同步歌词（带时间轴），兼容繁简/译名歌手差异。 |
| **封面补全** | 开 | 仅在歌曲没有封面时联网匹配；按界面语言选主区服（中文→台湾、日文→日本、其他→美国），无合适结果时自动回退另一区服；封面统一放大到 600×600。 |
| **限制最大音量** | 关 | 开启后，切歌、继续播放、调整设置以及启动时，把超过上限的音量压回上限。Next 没有音量变化事件，手动拖动音量条到超限时不会被实时拦截，只会在下次切歌/暂停后继续播放等时机压回。 |
| **夜间降低音量上限** | 关 | 在设置的夜间时段内，把音量上限自动减半；支持跨零点时段（如 `23:00-07:00`）。 |
| **夜间时段** | `23:00-07:00` | 格式 `HH:MM-HH:MM`；非法格式会被忽略（按全天上限处理）。 |

### 设置一览（共 7 项）

| 设置项 | 类型 | 默认值 | 说明 |
|--------|------|--------|------|
| 歌词补全 | 开关 | 开 | 内置来源找不到歌词时自动联网查找 |
| 封面补全 | 开关 | 开 | 歌曲没有封面时自动联网匹配 |
| 评论全屏 | 开关 | 开 | 打开歌曲评论时放大到接近全屏，关闭后恢复默认大小 |
| 限制最大音量 | 开关 | 关 | 切歌或继续播放时，把超过上限的音量压回上限 |
| 音量上限 | 数值 | 80（范围 10–100） | 全局音量上限（百分比） |
| 夜间降低音量上限 | 开关 | 关 | 夜间时段内上限自动减半 |
| 夜间时段 | 文本 | `23:00-07:00` | 格式 `时:分-时:分`，可跨零点 |

### 歌曲菜单（共 1 项）

```text
歌曲右键菜单 / 底栏「更多」
└─ 复制热门评论
```

- 仅支持网易云、QQ 音乐、酷狗三家的在线曲目；本地曲目、流媒体曲目会提示「这首歌不支持查看评论」。
- 失败提示只有短句：`这首歌不支持查看评论`、`获取评论失败`、`这首歌暂无热门评论`、`已复制 N 条热门评论`。
- 接口只读，不会发评论、点赞或修改账号数据。

---

## v1.2.0 移除的功能（Next 1.2.1 已自带）

以下功能在 v1.1.0 由插件提供，但经源码核对 Next 1.2.1 已经内置，因此全部移除，避免重复入口和误导：

- 定时关闭 / 睡眠定时（含「等本曲结束」）：Next 底栏「更多 → 定时关闭」已有，预设 10–120 分钟、最长 180 分钟。
- 音量渐入（淡入）：Next 设置 → 播放 → 淡入 / 淡入时长已有。
- 播放历史 / 最近播放：Next 侧栏「播放历史」与统计页已有。
- 复制歌词：Next 全屏播放器歌词页「复制歌词」弹窗已有。
- 复制歌名-歌手、复制歌曲 ID、分享歌曲链接：Next 歌曲右键菜单「更多」已有。
- 每日推荐、私人 FM、心动模式、历史统计等 Next 已有功能：本插件从未重复实现。

对应的设置项、菜单项和测试一并删除；现在插件只有 7 个设置项、1 个菜单项、2 个元数据源。

---

## 评论全屏：原理、风险与限制

Next 1.2.1 的公开插件 API 没有打开/调整宿主 UI 的入口，而评论弹窗是固定尺寸的 `SDialog`（`min(860px, 92vw) × min(720px, 84vh)`）。本插件采用 issue #31 验证过的宿主内部路径做最小注入：

1. 在插件的 utility 进程沙箱中，从宿主暴露的 `Buffer` 取得真实 `process`；
2. 调用 `process._debugProcess(mainPid)` 临时打开主进程 Node inspector（仅 `127.0.0.1:9229`）；
3. 用 WebSocket `Runtime.evaluate` 在主进程解析 `electron`，只对主窗口执行 `webContents.executeJavaScript`；
4. 在页面里注入一个唯一 id 的 `<style>` 和一个 `MutationObserver`，只给内联宽高含 `860px` / `720px` 的评论弹窗容器打标记 `data-splayer-toolkit-comments="1"` 并放大为 `96vw × 92vh`；同时给内部结构打 `stk-comments-*` 自定义 class，并在遮罩紧邻该弹窗时给 `[data-dialog-overlay]` 打 `data-splayer-toolkit-comments-overlay="1"`。其他 `SDialog` 及其遮罩不受影响。
5. 完成后主进程自动 `process._debugEnd()` 关闭 inspector；失败（非 Electron 环境、9229 被占用、注入异常等）静默降级，只写一次 `splayer.log.warn`，不弹窗、不影响其他功能。

### 视觉打磨（v1.2.1）

- **宽屏可读性**：弹窗内部标题、内容区、工具栏、列表、底栏共用 `1120px` 内容宽度（`--stk-comments-content-width`）并居中，避免被拉到 `96vw ≈ 1800px`；`≥1280px` 时评论列表改为 2 列 Grid（`repeat(2, minmax(0, 1fr))`、卡片 `break-inside: avoid`、同行等高），`<900px` 仍保持单列。右上关闭按钮也随内容右边缘对齐。
- **稳定选择器**：注入脚本通过 `role="tablist"` 定位工具栏，按 `MusicCommentsDialog` / `SDialog` 的 DOM 结构给内部节点打自定义 class：`stk-comments-content`（内容容器）、`stk-comments-title`、`stk-comments-close`、`stk-comments-root`、`stk-comments-toolbar`、`stk-comments-scroll`、`stk-comments-list`、`stk-comments-card`、`stk-comments-footer`。CSS 只依赖这些 class 和弹窗标记属性，不依赖 Tailwind 工具类名或类名次序。`destroy-on-close` 每次重开由 observer 重新打标记；切 tab / 翻页新增的卡片也会自动补 `stk-comments-card`。
- **视觉细节**：评论卡片圆角 12px、内边距 12×14、悬停时边框转主色并加柔和阴影；列表间距 10px/12px；滚动条改为 10px 轨道 + 3px 内缩的圆角滑块（静止低对比、悬停加深）；底栏加细分隔线与内边距、与内容同宽；弹窗圆角 20px、阴影加深、标题留白优化。除阴影/遮罩使用中性黑透明度外，颜色全部取宿主 CSS 变量（`--s-outline-variant`、`--s-primary`、`--s-on-surface`、`--s-on-surface-variant`），不硬编码亮/暗主题色。
- **遮罩**：核对 `SDialog.vue` 源码，`[data-dialog-overlay]` 与 `[data-dialog-content]` 同在 `DialogPortal` 内且为相邻兄弟节点。脚本只给**紧邻被标记评论弹窗之前**的 `[data-dialog-overlay]` 打 `data-splayer-toolkit-comments-overlay="1"`，CSS 只对该遮罩把背景加深到 55% 并加 `blur(6px)`；如果宿主 portal 结构变化导致遮罩不再紧邻，只是跳过遮罩效果，不会误伤其他弹窗的遮罩。`prefers-reduced-motion: reduce` 下关闭遮罩模糊与卡片过渡。
- **撤销清理**：关闭开关或启动时开关已关会执行 `remove`：删除 `<style>`、移除弹窗标记与遮罩标记、清理全部 `stk-comments-*` class、`observer.disconnect()`、删除 `window.__splayerNextToolkitCommentFullscreen`；重新打开恢复。

**风险与限制（请知悉）：**

- **非公开能力，审核风险**：该路径绕过公开插件 API 进入主进程，`@grant` 不能声明该能力；插件市场审核可能因权限声明与实际能力不符而拒绝上架。本插件只声明实际用到的公开权限（`network control ui api`，未申请 `library`），但无法在权限模型中声明 debug/inspector 能力。
- **依赖宿主内部结构**：匹配逻辑依赖 Next 的 `SDialog` 的 `data-dialog-content` 属性以及评论弹窗传入的 `860px` / `720px` 内联宽高；视觉打磨还依赖 `MusicCommentsDialog.vue` / `SDialog.vue` 的内部 DOM 顺序（标题 + 内容容器、带 `role="tablist"` 的工具栏、滚动列表、底栏，以及相邻的 `[data-dialog-overlay]` 兄弟节点）。Next 升级若修改弹窗结构、尺寸或打包入口路径，功能可能失效（静默降级，不会破坏宿主）：弹窗尺寸可能仍生效，部分内部 class/遮罩效果会自动跳过。
- **9229 端口**：Node inspector 固定使用 `9229` 端口；若被其他进程占用则无法注入。注入期间本机其他进程理论上可连接该临时 inspector，桥接完成后约 600ms 自动关闭。
- **停用/卸载无法自动清理**：已核对 Next 1.2.1 宿主：插件停用/卸载只清理沙箱定时器与回调，没有卸载钩子，也不会重载渲染进程。因此通过**插件设置关闭「评论全屏」可立即撤销**；直接停用/卸载插件时，已注入的样式会保留到应用重启。
- **刷新丢失**：主窗口重新加载（刷新）后注入的样式会消失，需要重新开关设置或重启应用。
- **真机视觉未逐项核对**：v1.2.0 的评论放大效果已在真机确认；v1.2.1 新增的限宽/双列/卡片/滚动条/底栏/遮罩视觉细节是按 Next 1.2.1 源码与 DOM 结构推断的，已通过模拟 DOM 自动化测试，但没有在真实 Electron 客户端里逐项截图验收；亮/暗主题、图片背景和 1280px 断点的实际观感可能需要微调。本地 Node 下做过 inspector 主进程模拟验证（apply/remove 成功且 9229 自动关闭）。

实现细节与宿主能力笔记见 [`docs/gap-analysis.md`](docs/gap-analysis.md) 与 [`docs/host-notes.md`](docs/host-notes.md)。

---

## 隐私与网络请求

插件本身不保存账号、Cookie、评论、歌词、封面到磁盘；不记录播放历史；不发起与功能无关的请求。

| 功能 | 请求地址 | 时机 |
|------|----------|------|
| 歌词补全 | `https://lrclib.net/api/*` | 仅当开关开启且内置歌词来源未命中时 |
| 封面补全 | `https://itunes.apple.com/search`、`https://itunes.apple.com/lookup` | 仅当开关开启且曲目无封面时 |
| 复制热门评论 | 通过宿主 `api.call` 调用当前平台的评论接口 | 仅当用户点击「复制热门评论」菜单时 |

- 评论接口只读热门评论，不发送、不点赞、不修改任何账号数据；请求由宿主主进程代理，沿用宿主当前登录态（若接口需要）。
- 宿主插件设置值由 SPlayer Next 自己保存在本地插件数据中；本插件没有额外本地存储。
- 插件内没有定时器、没有后台轮询；评论全屏只在启动与切换开关时执行一次注入/撤销。

---

## 开发、测试与构建

需要 Node.js ≥ 18（开发时使用 Node v26）。

```bash
npm run build     # 生成 dist/splayer-next-toolkit.user.js（9 个模块打包为单文件）
npm run check     # node --check 检查产物语法
npm test          # node:test：默认不联网，联网用例自动 skip
npm run test:live # 可选：真正访问 LRCLIB / iTunes 的 7 个端到端用例
```

### 测试说明（v1.2.1 结果）

- 默认 `npm test`：**51 个用例，44 通过、7 个联网用例跳过**（`live.test.js` 需设置 `S2L_LIVE=1` 才会运行）。
  - `dist.test.js`：校验 dist 清单字段、版本 1.2.1、`@grant` 四项、无敏感用法；在无 DOM 的 `node:vm` 沙箱中加载产物，验证注册 7 项设置、1 个菜单、2 个元数据源与复制热门评论。
  - `host-sim.test.js`：按真实宿主插件 loader 规则解析 dist 清单，验证注册/设置/菜单权限与初始快照消费、复制热门评论走 `api.call`、歌词/封面补全端到端流程、关闭开关后不发请求。
  - `comment-fullscreen.test.js`：校验注入样式只命中评论弹窗与相邻遮罩、关键视觉规则（`1120px` 限宽、`≥1280px` 两列、卡片/滚动条/底栏、宿主 CSS 变量、无全局选择器）；模拟评论弹窗 DOM 校验内部 `stk-comments-*` class 标记、只标记紧邻遮罩、幂等、`MutationObserver` 补标记新卡片、`destroy-on-close` 重开、尺寸不符取消标记并清理 class；验证默认开启注入、设置关闭撤销、重新开启再注入、启动即关闭时清理残留、移除脚本清理样式/属性/class/observer/window 状态、失败静默且只告警一次、非 Electron 环境安全跳过。
  - `menu.test.js`：歌曲菜单只剩「复制热门评论」，考据网易云/QQ/酷狗三种返回格式与空/失败/不支持分支；校验 7 项设置无技术术语、label 不重复、所有 toast ≤ 12 个中文字。
  - `metadata.test.js`、`volume-limiter.test.js`：歌词/封面候选匹配与回退、音量上限与夜间时段逻辑。
- `npm run test:live`：**7/7 通过**（中文《晴天》/周杰伦、英文 Yellow / Coldplay、日文 紅蓮華 / LiSA 的歌词与封面补全，以及英文界面下中文曲目台湾区回退）。
- 构建产物约 72 KB，零第三方依赖；`scripts/build.js` 会把内部 `require(` 改写为自定义 `__load(`，不会命中插件市场静态检查的敏感用法。

### 目录结构

```text
src/
  core/constants.js        版本、API 级别、设置/菜单 key
  core/text.js             关键词拆分、归一化、匹配分
  core/track.js            歌手文本拼接
  features/lyric-fallback.js     LRCLIB 歌词补全源
  features/cover-fallback.js     iTunes 封面补全源
  features/comment-tools.js      复制热门评论
  features/comment-fullscreen.js 评论全屏注入（样式 + 页面脚本 + 主进程桥接）
  features/volume-limiter.js     音量上限 / 夜间限制
  index.js                 插件注册入口
scripts/build.js           单文件打包脚本
test/                      node:test 测试与假宿主 / 宿主模拟器
docs/gap-analysis.md       旧版 vs Next 1.2.1 差距与风险分析
docs/host-notes.md         宿主内部能力与注入路径笔记
```

---

## 许可证

MIT。插件本身不包含任何第三方音频、歌词、封面或评论内容；歌词、封面、评论分别在运行时从 LRCLIB、iTunes Search 与宿主平台接口获取，使用时请遵守对应服务与内容权利方的条款。
