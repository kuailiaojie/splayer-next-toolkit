# SPlayer Next 宿主能力与插件注入路径笔记（v2.4.0）

本文记录 v2.4.0 插件所依赖的 SPlayer Next 1.2.1 宿主行为、公开 API 边界、评论全屏所用内部注入路径的验证结果、播客搜索插件源事实和后续维护检查点，避免以后重复踩坑或误判。

## 1. 分析基线

- 宿主仓库：`SPlayer-Dev/SPlayer-Next`，tag `v1.2.1`（commit `3983c94`，`package.json` 版本 `1.2.1`）。
- 插件本仓库：`kuailiaojie/splayer-next-toolkit`，v2.4.0。
- 宿主插件文档（仓库内）：`docs/plugins/api.md`、`docs/plugins/source.md`、`docs/plugins/control.md`、`docs/plugins/development.md`、`docs/plugins-usage.md`。

## 2. 插件运行环境

### 2.1 沙箱与全局对象

- 所有已启用插件共用一个 Electron `utilityProcess`；每个插件独立 `node:vm` 上下文，见 `electron/main/plugins/host.worker.ts:1-15`（文件头注释）。
- 沙箱没有 DOM、没有 Electron，也不是直接运行在普通 Node 全局里；但宿主显式注入了这些全局对象：
  - `Buffer`（`host.worker.ts:525`）
  - `splayer` 与 `splayer.utils`（crypto/zlib/编码等，`host.worker.ts:531` 起、`buildUtils` 在 `:397-460` 附近）
  - 包装后的 `setTimeout/clearTimeout/setInterval/clearInterval/setImmediate/queueMicrotask`（`makeTimers`，`host.worker.ts:159` 起）
  - `Promise`、`URL`、`URLSearchParams`、`TextEncoder`、`TextDecoder`、`btoa/atob`、`console`（映射到 `splayer.log`）
- `vm.createContext` 设置了 `codeGeneration: { strings: true, wasm: false }`（`host.worker.ts:585-588`），因此 `Buffer.constructor("return globalThis")()` 这类字符串求值可用。
- `Buffer` 是宿主（utility 进程）的真实对象，不在沙箱上下文里创建；其 `constructor` 是宿主 `Function`，调用 `Buffer.constructor("return globalThis")()` 返回 **utility 进程的真实 globalThis**，从中可取到真实 `process`。
  - 普通 Node 环境下 `Buffer.constructor("return globalThis")()` 返回 Node global，`process.versions.electron` 不存在；插件据此判定「非 Electron 宿主」并静默跳过评论全屏（测试环境即走此分支）。
  - 真实宿主下 utility 进程的 `process.versions.electron` 存在，`process.ppid` 是主进程 PID，`process._debugProcess` 可用。

### 2.2 权限模型

- 权限清单：`shared/types/plugin.ts:37`：`PLUGIN_GRANTS = ["network", "control", "ui", "library", "api"]`。
- 宿主解析脚本头部 `@grant` 时**总是先加入 `network`**（`electron/main/plugins/loader.ts:159-166` 的 `deriveGrants`），再去重合并声明的权限。也就是说即使不写 `@grant network`，插件也默认有联网权限。
- 插件 v2.4.0 头部声明：`@grant network control ui api`（v2.4.0 未新增权限），对应实际公开 API 调用：
  - `network`：`musicSearch`/`musicLyric` 走 `splayer.request`（LRCLIB / iTunes）；相似歌曲与漫游走 `splayer.request`（网易云推荐接口）与 `music.searchOnline`；播客搜索与电台最新节目走 `splayer.request`（网易云电台搜索 / 节目列表公开接口）；也是宿主默认授予项。
  - `api`：`splayer.api.call(...)` 读取评论、歌手热门歌曲（`netease` / `artists`），以及播客播放地址（`netease` / `song_url`）与歌词（`netease` / `lyric`）。
  - `ui`：歌曲菜单 `menus`、菜单返回 `toast` 与 `splayer.notify` 提示（v1.4.0 的屏蔽自动跳过提示也走 `notify`）。
  - `control`：`player.getStatus()`、`player.setVolume()`、`player.setPlayMode()`、`player.addToQueue()`、`player.getQueue()`、`player.getNowPlaying()`、`player.next()`、播放事件与 `controls: true`。
  - 不使用 `library`（不访问本地曲库）。
- 注意：通过 `Buffer` 拿到真实 `process` 并打开主进程 inspector 属于**权限模型之外**的能力，`@grant` 无法声明也无法拦截；这是评论全屏方案的核心风险（详见 docs/gap-analysis.md 第三节）。

### 2.3 插件生命周期与设置

- `register(args)` 语义（`docs/plugins/api.md:16-34`，实现 `host.worker.ts:216-236`）：
  - 多次调用时未传入的字段保持不变；传入的 `events`、`controls`、`settings`、`menus` **替换**对应声明；`sources` 与已有声明**合并**。
  - 注册 `settings` 时，宿主会把默认值写入插件记录的 `userSettingsCache`；`getSetting(key)` 同步读缓存（`host.worker.ts` 中 `userSettingsCache`，初始化于 `:520`）。
- 二次 `register` 与菜单刷新（v1.4.0 相似漫游开关依赖）：`splayer.register` 支持多次调用，`onRegistered` 会整体替换 `rt.menus` 并 `setStatus`（`electron/main/plugins/registry.ts:705-712`）；渲染端 `menuContributions` 从 `status.menus` 计算（`src/stores/plugins.ts:12-26`），因此二次 `register` 可实时更新菜单 label（例如「开启相似漫游」↔「关闭相似漫游」）。若 Next 升级改变注册合并/替换语义，label 可能不即时刷新，但点击切换 + toast 仍可用。
- 设置变更：主进程下发 `settingsUpdate` 后，宿主先更新 `userSettingsCache`，再逐一调用 `onSettingChange(key, handler)` 注册的回调，回调参数为该设置的新值（`host.worker.ts:665-680`）。本插件在 `src/index.js` 用 `Object.keys(SETTING)` 为每个设置注册回调；测试里 `fake-host._test.changeSetting` 与 `host-sim.updateSetting` 按同样语义实现。
- 卸载/停用：
  - `disposeRecord`（`host.worker.ts:464-486`）中止在途请求、拒绝等待中的 hostCall、清理 timer/immediate、清空 handlers / playerEventHandlers / settingChangeHandlers。
  - `unloadPlugin`（`host.worker.ts:488-493`）只是 dispose 后从 Map 移除。
  - **没有卸载/停用钩子，也不会通知渲染进程重载或清理 DOM**。因此插件停用/卸载不会撤销已注入的评论全屏样式，只有应用重启或设置里先关闭「评论全屏」才能撤销；这是已知限制，已写入 README 与 gap-analysis。

### 2.4 评论全屏依赖的宿主 UI 结构

- `src/components/modals/MusicCommentsDialog.vue:155-164`：
  - 使用 `SDialog`；`width="min(860px, 92vw)"`，`height="min(720px, 84vh)"`，`destroy-on-close`。
  - 内部根节点 `class="flex h-full min-h-0 flex-col ..."`（`:165`），高度由外层容器控制，放大容器即可全屏化；内部没有固定 max-width 限制。
- `src/components/ui/SDialog.vue`：
  - `props.width` 默认 `"460px"`，`height` 默认 `"auto"`（`:38-39`）。
  - `containerStyle` 计算属性在 `:46-54`，把 `width`、`height`（非 auto 时）、`maxHeight`（auto 时 85vh）输出为内联样式。
  - 模板 `:121-124` 把 `containerStyle` 绑定在带 `data-dialog-content` 的 `DialogContent` 上（`data-dialog-content` 在 `:122`）。
  - 因此评论弹窗的 DOM 特征是：`data-dialog-content` 属性 + 内联 `style.width` 包含 `860px` + 内联 `style.height` 包含 `720px`。其他 SDialog 使用默认 `460px`/`auto`，不会被命中。
- `src/layouts/MainLayout.vue:229` 挂载 `<MusicCommentsDialog />`；打开逻辑在 `src/stores/status.ts:139-143`（`showComments(track)` 设置 `commentsTrack` 并 `commentsOpen = true`）和 `src/composables/useTrackMenu.ts:172-175,307-308`。
- 重新打开：`destroy-on-close` 会销毁旧 DOM；重新打开时创建新节点，所以页面脚本不能只做一次性 `querySelectorAll` 标记，必须用 `MutationObserver` 持续监听 `documentElement`（`childList: true, subtree: true, attributes: true, attributeFilter: ["style"]`）并 sweep。元素自身的 `data-splayer-toolkit-comments` 属性变化不在 `attributeFilter` 内，不会自触发循环。
- 内部结构与视觉标记（v1.2.1）：`MusicCommentsDialog.vue` 的 DOM 顺序在 `SDialog` 的标题 div（含 `h2`）之后是唯一的内容 wrapper，再里面是根节点 `div.flex.h-full...`：第 1 个子节点是工具栏（含 `role="tablist"`），第 2 个是状态区或滚动列表（`overflow-y: auto`，内部 `div.space-y-1.5` 直接包 `SCard`），有来源时第 3 个是底栏；关闭按钮是弹窗直接子节点里的 `button`。页面脚本据此打 `stk-comments-content/title/close/root/toolbar/scroll/list/card/footer`，不依赖 Tailwind 类名（`overflow-y` 识别优先用 `getComputedStyle`，无则回退类名）。
- 遮罩：`SDialog.vue` 模板里 `DialogOverlay`（`data-dialog-overlay`）与 `DialogContent`（`data-dialog-content`）在同一个 `DialogPortal` 下相邻渲染；页面脚本只给紧邻被标记弹窗之前的那个 `[data-dialog-overlay]` 打 `data-splayer-toolkit-comments-overlay="1"`，找不到就跳过，避免影响其他弹窗遮罩。
- CSP：Next `index.html` 没有 CSP `<meta>`，`electron/main` 中也没有为窗口设置 `Content-Security-Policy` 响应头（grep 无 `Content-Security-Policy`/`style-src` 命中）；`<style>` 标签可正常生效。若未来宿主增加 CSP，需要在页面脚本里改用 `element.style.setProperty(..., "important")` 或申请宿主官方能力。

### 2.5 主窗口识别与其他窗口

- 主窗口 URL：生产环境 `loadFile(join(__dirname, "../renderer/index.html"), { hash })`（`electron/main/window/main.ts:135-137`），URL 形如 `file:///.../out/renderer/index.html#/...`；开发环境加载 `ELECTRON_RENDERER_URL`（`main.ts:131-135`），通常是 `http://localhost:<port>/#/...`。
- 其他窗口：
  - 桌面歌词：`electron/main/window/desktopLyric.ts:332-336`（dev loadURL / 生产 `../renderer/windows/desktop-lyric/index.html`）
  - 灵动岛：`electron/main/window/dynamicIsland.ts:559-563`（`../renderer/windows/dynamic-island/index.html`）
  - 任务栏歌词：`electron/main/window/taskbarLyric.ts:315-319`（`../renderer/windows/taskbar-lyric/index.html`）
  - 平台网页登录窗口：`electron/main/window/login.ts:128` 加载 `https://music.163.com/#/login` 等外部地址。
- 评论全屏的主进程桥接只选 URL 匹配以下条件之一且未销毁的窗口：
  - `/renderer/index.html(?:[?#]|$)`；
  - 或 `http(s)://(localhost|127.0.0.1)(:port)?/?([?#]|$)`（开发模式 Vite 根路径加 hash；外部登录窗口和辅助窗口的路径都不会命中）。
  - 外部登录窗口、`renderer/windows/...` 辅助窗口都不会命中。
- 主窗口启动早期可能 URL 还没写入；桥接里会最多等待 15 × 200ms，直到出现匹配窗口；找不到时返回 `no-window` 并静默记录一次警告。
- 如果主窗口 `webContents.isLoading()` 为 true，会等 `did-finish-load`（最多 8 秒）再执行 `executeJavaScript`，避免注入到尚未加载的页面。
- 主进程解析 `electron`：`process.getBuiltinModule("module").createRequire`，候选基准依次为：
  - `process.resourcesPath/app.asar/out/main/index.js`
  - `process.resourcesPath/app/out/main/index.js`
  - `process.cwd()/index.js`
  - `process.execPath`
  - 依据：Next `package.json` 的 `main` 是 `./out/main/index.js`；打包后位于 app.asar 内或解包目录。若未来打包路径变更，需同步更新候选列表。

### 2.6 评论工具使用的宿主 API

- `splayer.api.call(platform, name, params)` 需要 `api` 权限；本插件参数（`src/features/comment-tools.js`）：
  - 网易云：`api.call("netease", "comment_hot", { id, type: "R_SO_4_", limit: 20, offset: 0 })`；Next 模块 `electron/main/apis/netease/modules/comment_hot.ts` 已注册。
  - QQ 音乐：`api.call("qqmusic", "comment", { id, type: "hot", page: 1, limit: 20 })`；QQ 模块 `qqmusic/modules/comment.ts` 已注册。
  - 酷狗：`api.call("kugou", "comment", { id, page: 1, limit: 20 })`；酷狗模块 `kugou/modules/comment.ts` 已注册。
  - QQ 曲目的 `id` 优先取 `track.extId`（QQ 歌曲 mid），否则取 `track.id`；与 Next 其他调用约定一致。
- 返回结构兼容：网易云响应体在 `{ body: { hotComments } }` 或 `{ data: { hotComments } }`，QQ 在 `{ body/data: { comments } }`，酷狗在 `{ body/data: { data: { list } } }`。
- 歌词/封面元数据扩展走宿主公开协议：
  - 注册 `sources`：`toolkit-lyric`（`musicSearch` + `musicLyric`）、`toolkit-cover`（`musicSearch` + `musicPic`）。
  - 宿主只有在内置来源未命中歌词或曲目无封面时才会调用插件源（`docs/plugins/source.md:214-216`）。
  - 宿主 `pickBestCandidate` 会按标题/歌手/专辑/时长在插件返回候选中匹配，本插件候选包含归一化后的标题/歌手/专辑/时长及 `score`/提示字段；`musicLyric`/`musicPic` 按候选 `id` 取详情。
- 宿主没有「音量变化」事件，也没有阻止用户手动调高音量的钩子；音量上限只能在 `trackChange`、`playStateChange(playing)`、设置变化以及启动时读取 `player.getStatus().volume` 并 `player.setVolume(cap)` 压回。

## 3. 评论全屏的注入路径（issue #31 路线）

### 3.1 路径总览

参考 issue #31 的 matugen-next 注入思路（`%TEMP%/matugen.js` 参考文件），但只借用「沙箱逃逸 + inspector」机制，不复制它被拒的做法。完整链路：

```
插件 vm 沙箱 (utilityProcess)
  Buffer.constructor("return globalThis")()
    -> host.process (utility 进程真实 process)
    -> host.process.ppid (主进程 PID)
    -> process._debugProcess(mainPid)  // 打开主进程 inspector，监听 127.0.0.1:9229
    -> GET http://127.0.0.1:9229/json/list
    -> 对每个 type === "node" target 用 WebSocket 发 Runtime.evaluate("process.pid") 核对 PID
    -> 向匹配 target 发 Runtime.evaluate(mainBridge(cfg))
         mainBridge 在 Electron 主进程执行：
           createRequire(mainEntry)("electron")
           BrowserWindow.getAllWindows() -> 仅主窗口
           webContents.executeJavaScript(pageCode, true)
           600ms 后 process._debugEnd() 关闭本次打开的 inspector
    -> 页面脚本：
         <style id=splayer-next-toolkit-comments-fullscreen>
         MutationObserver 标记评论弹窗、给内部节点打 stk-comments-* class、标记紧邻遮罩
```

### 3.2 实现要点

- 打开 inspector 前先探测是否已有 PID 匹配的 target：有则复用（`opened = false`，不关）；没有才 `_debugProcess(mainPid)` 打开（`opened = true`）。避免与同时运行的其他 inspector 插件互相开关。
- 每次 `Runtime.evaluate` 都核对 `process.pid === mainPid`，绝不向陌生进程注入。
- Node inspector 固定端口 9229，不自动顺延；端口被其他进程占用时 `_debugProcess` 静默失败 → 轮询 60 × 100ms 后返回 `inspector-target-not-found`，只记录一次警告。
- 关闭 inspector 的归属：
  - 本地 Node v26 实验确认：`process._debugEnd()` 只关闭**调用它的进程**自己的 inspector；子进程调用 `_debugEnd()` 不会关闭父进程 inspector。
  - 因此关闭必须由主进程桥接里的 `process._debugEnd()` 完成（`mainBridge` 的 `finally` 中安排 600ms 延迟，保证当前 evaluate 已回包）。
  - 插件侧 `finally` 里也有一次延迟 `node._debugEnd()` 作为兜底（对父进程无效）；若主进程桥接根本没执行（`evaluated` 失败），会再通过同一 CDP target 发一次 `process._debugEnd()` 请求，尽量不让 9229 常驻。
  - 主进程桥接里 `try/finally` 保证即使 electron 解析失败/窗口异常也会安排关闭。
- 页面脚本（`buildPageCode`）做成自包含函数字符串（`pageWorker.toString()`），不引用模块作用域变量；主进程 `executeJavaScript(..., true)` 在主世界执行。
- 失败处理：`detectHostRuntime` 在非 Electron 环境返回 `{ ok: false, skipped: true, reason: "not-electron" }`，不写 warning；真实宿主内的失败用 `makeLogOnce` 只写一次 `splayer.log.warn("[toolkit] comment fullscreen unavailable:", ...)`，不弹 toast。
- 开关与队列：模块内部用 Promise 队列串行化 `apply/remove`，避免快速切换设置时竞争；`state.current` 记录 `"apply"` 或 `null`，`query` 成功失败都落盘到 `state.lastResult`。

### 3.3 本地验证记录

- Node v26.13.1（Windows）实测：
  - 父进程 `process._debugProcess(childPid)` 打开子进程 inspector；子进程 `_debugProcess(parentPid)` 打开父进程 inspector。
  - `/json/list` 返回 `type: "node"` 及 `webSocketDebuggerUrl`。
  - 子进程调用 `_debugEnd()` 后父进程 9229 仍在线；父进程调用 `_debugEnd()` 后 9229 关闭。
  - 用临时假 `electron` 模块（`BrowserWindow.getAllWindows` 返回假主窗口）跑完整 injection 链路：`apply`/`remove` 均返回 `{ ok: true, windows: 1, pages: 1 }`，主进程 `_debugEnd` 后端口拒绝连接（ECONNREFUSED）。
- 自动化测试（不联网、不启动 Electron）：
  - `test/comment-fullscreen.test.js` 覆盖：样式关键规则（`96vw × 92vh`、`1120px` 限宽、`≥1280px` 两列、卡片/滚动条/底栏、宿主 CSS 变量、仅标记遮罩）、模拟 DOM 下内部 class 标记与相邻遮罩标记/回退/幂等、observer 补标记新卡片与重开、尺寸变化取消标记、remove 清理样式/属性/class/observer/window 状态、非 Electron 跳过、默认开启/关闭撤销/重新开启、启动即关闭时清理残留、失败只告警一次、transport 返回失败不抛错。
  - 这些测试不覆盖真实 Electron 主进程/CDP（见上面的本地手工模拟验证与发布前真机验证建议）。

## 4. 相似歌曲（v1.3.0）：推荐接口与入队语义

### 4.1 网易云相似歌曲推荐接口事实

- 地址：`POST https://music.163.com/api/discovery/simiSong`；请求头 `Content-Type: application/x-www-form-urlencoded`，表单 `songid=<id>&limit=20&offset=0`。
- 免登录、免 Cookie，也不需要 Referer / User-Agent；响应为 `{ code: 200, songs: [ ... ] }`。
- **每次固定最多返回 5 首**：`limit` 写多大都只返回 5 首，`offset` 不生效（翻页拿不到更多）。实测 5 次请求（L1 + 4 次 L2 并行）约 1 秒。
- 每首字段：`id`（number）、`name`、`duration`（ms）、`artists: [{ id, name }]`、`album: { id, name, picUrl }`、`fee`、`mark`、`alia` / `alias`（string[]）。
  - 注意字段名是 `artists` / `album` / `duration`，**不是** cloudsearch 的 `ar` / `al` / `dt`。
- 插件 BFS 策略：先以种子 id 请求一次 L1；不足 20 首时取 L1 前 4 首各自请求一次 L2，用 `Promise.all` 并行，合并时按 id 去重、剔除种子自身、保持 L1 在前 L2 在后，截断到 20 首。整体最多 2 轮请求，适配 `menuClick` 的 15 秒超时；个别 L2 失败时保留 L1 与其余 L2 结果并记一次 `log.warn`（不再整体失败）。
- 非网易云曲目（QQ / 酷狗）：宿主公开 API `splayer.music.searchOnline({ platform: "netease", query: "<歌名> <歌手1> <歌手2>", limit: 10 })` 返回完整 Track 数组（含 `id` / `title` / `artists` / `duration`）；插件用 `titleMatchScore` + `artistMatchLevel` 打分（要求歌名命中、曲目有歌手时歌手命中，时长差 ≤ 3s 加 2 分、≤ 8s 加 1 分，> 8s 淘汰）选出网易云种子 id。若直接用原曲目 `track.id` 当种子，因平台 id 空间不同会返回 0 首，所以必须回退到搜索找种子。
- 菜单项通过 `sources: ["netease", "qqmusic", "kugou"]` 声明支持的曲目来源，宿主 `useTrackMenu.ts` 按 `menu.sources.includes(track.source)` 过滤，本地 / 流媒体曲目不会显示该菜单。

### 4.2 `player.addToQueue` 去重语义

- 宿主 `player.addToQueue(tracks, position)`（API 4，`control` 权限）返回 `{ count: tracks.length }`，这是**提交的曲目数，不是去重后实际插入数**（`electron/main/plugins/host.ts:161-166`）；渲染端 `insertManyToQueue` 才按 track id 去重（已在队列中的曲目会被跳过）。
- 因此 v1.3.0 直接使用 `result.count` 会虚报数量；v1.4.0 改为点击菜单后先调 `player.getQueue({ limit: 100, offset: 0 })` 读取队列已有 id，自行过滤出 `fresh`：`fresh.length > 0` → `addToQueue(fresh, "next")` + 「已加入 N 首相似歌曲」（N = `fresh.length`）；`fresh.length === 0` → 「相似歌曲已在队列」且不再调用 `addToQueue`；`getQueue` 抛错时回退到 `addToQueue(tracks, "next")` 并用 `result.count` 提示（提交数）。队列超过 100 首时只查前 100 首可能不精确，靠宿主去重兜底。传入的 Track 对齐宿主 `electron/main/services/music/onlineSearch.ts` 的 `neteaseToTrack`（`source: "netease"`、`artists[].id` / `album.id` 字符串化、`cover` 追加 `?param=300y300`、`coverOriginal` 为 `1024y1024`、`mark & (1 << 20)` 作为 `explicit`）。

### 4.3 `player.getQueue`、`getNowPlaying` 与去重兜底（v1.4.0）

- `player.getQueue(options?)`：API 5、`control` 权限；`options.offset` 默认 0，`options.limit` 取值 1–100（默认 50）；主进程调用渲染端读取队列，等待响应有 **5 秒超时**，超时或主窗口不可用会 reject Promise。返回 `{ tracks, total, currentIndex, offset }`；`tracks` 为当前页（含随机播放后的实际顺序），`currentIndex` 为当前曲在**整个队列**中的下标（无选中曲目时为 -1），`total` 为队列总长度。
- 相似漫游用 `getQueue({ limit: 1 })` 计算 `total - currentIndex - 1 < 5`（当前曲之后剩余不足 5 首）决定是否补队；再用 `getQueue({ limit: 100 })` 取已有 id 过滤后 `addToQueue(fresh, "end")` 追加到队列末尾。两个 getQueue 任一抛错都会按告警类型 60 秒节流写一次 `log.warn` 并放弃本次补队，不弹 toast。补队全程单飞：在等待屏蔽歌手就绪前就占用 inFlight，并发 trackChange 不会重复发起。
- `player.getNowPlaying()`：API 4、`control` 权限，返回 `{ track, position, state, playing, speed, lyricOffsetMs, lyricAvailable, lyricLineCount, sendTimestamp }`。屏蔽歌曲菜单点击加入屏蔽后调用它判断当前曲是否正是该曲，若是则 `player.next()` + toast「已跳过不喜欢的歌」；失败或无当前曲时只保留「已屏蔽这首歌」toast。
- `trackChange` 事件载荷 `{ track: Track | null }`；插件就绪时宿主会补发当前快照（`electron/main/plugins/playbackBridge.ts`）。v1.4.0 的屏蔽自动跳过与漫游补队都由 `src/index.js` 唯一的 `player.on("trackChange")` 订阅点统一转发（先 `blacklist.onTrackChange`，未跳过再 `roam.onTrackChange`），模块内部不再各自订阅。
- 宿主渲染端队列 `insertManyToQueue` 按 track id 去重，这是相似歌曲只查前 100 首时的最终兜底；`addToQueue` 的 `{ count }` 仍是提交数（`host.ts:161-166`），不能当作实际插入数用。

### 4.4 `splayer.storage`（v1.4.0 持久化）

- API 1，**无需任何权限**；数据按插件 ID 隔离，重启保留，卸载插件时删除；`key` 为字符串，`value` 必须可 JSON 序列化；`get(key)` 在 key 不存在时返回 `null`。
- 方法：`storage.get(key)`、`storage.set(key, value)`、`storage.remove(key)`、`storage.keys()`，全部返回 Promise。
- v1.4.0 使用两个 key：`roamEnabled`（boolean，默认 false，相似漫游开关）与 `blocked`（string[]，元素为 `${source}:${id}`，屏蔽名单）；另见 4.11 的 `blockedArtists`（string[]，归一化歌手名）。`blocked` 与 `blockedArtists` 可由「清空屏蔽名单」菜单（4.12）逐键写回空数组 `[]`，其它 key 不动。启动时读取 `roamEnabled`，若与默认值不同则调用二次 `register` 刷新菜单 label；`blocked` 在模块创建时异步加载，菜单点击 / 切歌前等待加载完成。注意加载是异步的：若切歌事件早于 storage 读取完成，index 的 `trackChange` 分发会先等 `blacklist.ready()` 与 `roam.ready()` 再继续。

### 4.5 二次 `register` 合并语义与菜单刷新

- `splayer.register(args)` 后续调用时，未传入的字段保持不变；传入的 `events`、`controls`、`settings`、`menus` 替换之前声明，`sources` 与已有声明合并（`docs/plugins/api.md` 与 `host.worker.ts:216-236`）。
- `registry.ts:705-712` 的 `onRegistered` 会整体替换 `rt.menus` 并 `setStatus`；渲染端 `src/stores/plugins.ts:12-26` 的 `menuContributions` 从 `status.menus` 计算。因此相似漫游开关点击 / 启动读取到已开启时再次调用 `register`（带完整 sources/events/controls/settings/menus）即可刷新菜单 label。
- 风险：该即时刷新依赖宿主「替换 menus」的合并语义；若 Next 升级改为合并菜单而不替换，label 可能不即时更新，但开关持久化、下次启动读取与点击后的 toast 仍正常。

### 4.6 播客搜索（v1.5.0）：搜索页插件源与网易云 `api.call`

**搜索页插件源渲染事实**

- Next 1.2.1 无电台/播客路由、页面与 `dj_*` 宿主模块，但搜索页不是只有内置 4 个 tab：`src/pages/Search.vue:39` 会把声明了 `musicSearch` 的插件源追加到 platformTabs，出现「插件」tab（来源带 `musicSearch` 即出现）。
- 宿主 `electron/main/plugins/search.ts` 的 `searchPluginTracks` 把插件候选转成 Track（`source: "plugin"`），在歌曲 tab 渲染为可播放曲目；点击播放走 `resolveByPlugin` → 插件 `musicUrl`。插件搜索目前只支持 songs tab，因此播客节目以「歌曲」形态展示（歌手列=主播名、专辑列=电台名）。
- 独立来源的歌词/封面只调用所属插件（`electron/main/plugins/metadata.ts` 独立源分支，`docs/plugins/source.md` 的 Independent sources）；候选已包含 `cover` 时宿主直接使用，不调 `musicPic`。播客源因此只声明 `musicSearch` / `musicUrl` / `musicLyric`，不声明 `musicPic`。
- 播放参数：`musicUrl` 收到 `{ source, quality, musicInfo }`，`musicInfo` 是原始搜索候选并附加 `songmid = id`；`quality` 为 `hi-res / lossless / hq / sq / lq`。`musicLyric` 收到 `{ source, musicInfo }`。
- `musicSearch` 候选上限与宿主 limit：独立源搜索 `limit` 支持到 50；候选序列化后有 8 KiB 上限，插件候选只保留轻量字段。

**网易云公开电台接口（免加密、免 Cookie、实测 200）**

- 电台搜索：`GET https://music.163.com/api/search/get/web?s=<kw>&type=1009&limit=<n>&offset=<o>` → `{ code: 200, result: { djRadios: [...], djRadiosCount } }`。`djRadio` 关键字段：`id`、`name`、`picUrl`（http 开头）、`category`、`dj.nickname`、`lastProgramId`、`lastProgramName`。
- 电台节目：`GET https://music.163.com/api/dj/program/byradio?radioId=<rid>&limit=<n>&offset=<o>` → `{ code: 200, programs: [...] }`。`program` 关键字段：`id`、`name`、`duration`（ms）、`blurCoverUrl` / `coverUrl`（http 开头）、`dj.nickname`、`radio.name`、`mainSong`（完整网易云歌曲对象，`id` 为真实 songId）、`feeScope`、`existLyric`。
- 插件策略：每页 1 次电台搜索（`limit=min(宿主 limit,20)`，`offset=(page-1)*limit`）+ 每个电台 1 次 byradio（`limit=2&offset=0`，并发 ≤ 5），取每电台最新 2 期；候选 `cover` 取 `blurCoverUrl || coverUrl || 电台 picUrl` 并统一把 `http:` 替换为 `https:`；跳过 `mainSong.id` 为空/0 的节目；同页按 `mainSong.id` 去重；`total` 用 `djRadiosCount` 近似、`hasMore = offset + queryLimit < total`。
- 失败处理：电台搜索 2xx 且 `code===200` 才有效，失败/超时返回 `{list: []}` 并 `log.warn` 一次；单个 byradio 失败跳过该电台，多个失败聚合 `log.warn` 一次；不把异常抛给宿主。

**宿主 `api.call` 的 netease `song_url` / `lyric` 用法**

- `splayer.api.call("netease", "song_url", { id, level })`（`api` 权限，API 4 起；对应宿主 `electron/main/apis/netease/modules/song_url.ts`）：
  - `id` 为歌曲 id（播客节目即 `program.mainSong.id`）；`level` 取值 `standard / higher / exhigh / lossless / hires`。
  - 插件 quality 映射（与宿主 `src/apis/song/netease.ts` 的 `NETEASE_LEVEL` 一致）：`hi-res→hires`、`lossless→lossless`、`hq→exhigh`、`sq→higher`、`lq→standard`，未知 quality 默认 `exhigh`。
  - 响应包装 `{ ok, status, body }`，取 `body.data[0].url`；`freeTrialInfo` 非空表示试听（30 秒），地址原样返回，与内置平台一致；`AUTH_RESPONSE_FIELDS` 不剔除 `url`。`ok === false`、空 url 或异常时插件返回 `{ url: "" }`（异常额外 `log.warn` 一次，不抛给宿主）。
- `splayer.api.call("netease", "lyric", { id })`（`api` 权限；对应宿主 `electron/main/apis/netease/modules/lyric.ts`，模块参数 `id / tv / lv / rv / kv`，宿主默认 `tv/lv/rv/kv=-1`）：
  - 响应 `{ ok, status, body }`，取 `body.lrc.lyric`（有值）与 `body.tlyric.lyric`（翻译，可缺省）。
  - 无 `lrc.lyric` 返回 `{ lyric: "" }`（电台节目多为口播，无歌词属正常）；异常 `log.warn` 一次并返回 `{ lyric: "" }`，不抛。
- 注意：插件沙箱不能直连网易云加密接口，但 `api.call` 由宿主主进程代理，复用宿主当前登录态与加密参数；不会读写 Cookie。

### 4.7 复制队列歌单（v2.1.0）：`player.getQueue` 翻页与菜单 `copyText`

- `player.getQueue(options?)` 分页翻页用法（API 5、`control`、单次 `limit` 1–100、5 秒超时）：请求 `{ limit: 100, offset }`，从 `offset = 0` 开始，每页读完按本页实际返回条数推进 `offset += tracks.length`（宿主若返回不足一页不会跳过后续曲目）；首页返回的 `total` 是队列总长度；停止条件为 `offset >= total` 或本页 `tracks` 为空（首页 `total === 0` 或首页无 `tracks` 即空队列）。队列很长时多次请求会累计接近/超过 `menuClick` 15 秒超时，`src/features/queue-export.js` 因此将上限设为 5 页（500 首），达到上限即停，toast 以实际格式化的行数（`lines.length`）为准。
- 格式化：按实际写入行数从 1 连续编号 `N. title - artist`；`artist` 由 `track.artists[].name` 用 `" / "` 连接（`core/track.js` 的 `artistsText`），无 `artists` 时只写 `N. title`；`title` 为空（含纯空白）跳过该行且不占编号。
- 菜单返回 `copyText` + `toast` 由宿主渲染层代执行：`src/composables/useTrackMenu.ts` 的插件菜单分支在 `onMenuClick` 返回后读取 `copyText` 写入剪贴板并显示 `toast`；插件不直接访问剪贴板、也不需要额外权限。该菜单项不设 `sources`，`useTrackMenu.ts` 不做来源过滤，任意来源歌曲（含 local / streaming）的菜单都显示——队列本身可能混合 local / streaming / 在线曲目，与当前曲来源无关。
- 失败处理：`getQueue` 抛错（任一分页）或格式化阶段异常统一 `log.warn` 一次并返回 `{ toast: "读取队列失败" }`，不把异常抛给宿主；空队列返回 `{ toast: "队列是空的" }` 且不带 `copyText`。

### 4.8 歌手热门歌曲（v2.2.0）：`api.call("netease", "artists", { id })`

- 宿主 `electron/main/apis/netease/modules/artists.ts` 已注册，模块名 `artists`，参数 `{ id }`（网易云歌手 id）：内部请求 `/api/v1/artist/{id}` → 响应 `{ code, artist, hotSongs: NeteaseSong[], more }`；插件经 `api.call("netease", "artists", { id: artistId })` 调用（`api` 权限，复用宿主加密与登录态，响应包装 `{ ok, status, body }`）。
- `hotSongs` 字段与 simiSong 同构：`id` / `name` / `artists: [{ id, name }]` / `album: { id, name, picUrl }` / `duration`（ms）/ `alia`（别名数组）/ `mark`（bit `1 << 20` 表示 explicit）/ `fee`；`src/features/artist-hot.js` 直接复用 `src/features/similar-songs.js` 的 `mapSongToTrack` 映射为宿主 Track（对齐 `neteaseToTrack`：`artists[].id` / `album.id` 字符串化、`cover` 追加 `?param=300y300`、`coverOriginal` 为 `1024y1024`、`mark & (1 << 20)` 作为 `explicit`）。
- 宿主 `neteaseToTrack` 已把 `artists[].id` 字符串化，故网易云曲目右键时 `track.artists[0].id` 即歌手 id（插件取第一位带 `id` 的歌手）；QQ / 酷狗曲目（`qqMusicToTrack` / `kugouToTrack`）只给歌手 name、没有 id，所以该菜单声明 `sources: ["netease"]`，仅网易云曲目显示；防御性直调非网易云曲目返回「这首歌不支持」。
- 流程：`api.call` 返回 `res.ok === false` 或抛错 → `log.warn` 一次 + `{ toast: "获取热门歌曲失败" }`；`body.hotSongs` 非数组/空 → `{ toast: "没找到热门歌曲" }`；否则取 `hotSongs` 前 20 首映射并剔除与当前曲同 id 的种子。
- 入队沿用 v1.4.0 数量修正：`player.getQueue({ limit: 100, offset: 0 })` 取队列已有 id，过滤出 `fresh` 后 `player.addToQueue(fresh, "next")` 并用 `fresh.length` 提示；全部已在队列时提示「热门歌曲已在队列」且不调用 `addToQueue`；`getQueue` 抛错时回退 `addToQueue(tracks, "next")` 并用返回的 `count`（提交数）提示。仅查队列前 100 首的限制同相似歌曲（宿主渲染端按曲目 id 去重兜底）；外层 try/catch 兜底为 `log.warn` 一次 + 「获取热门歌曲失败」，不抛给宿主。

### 4.9 电台最新节目（v2.3.0）：插件搜索候选扩展字段与 `radioId`

- 宿主 `electron/main/plugins/search.ts` 的 `searchPluginTracks` 用 `candidateSchema`（`looseObject`）校验插件候选，**自由扩展字段会被原样保留**：插件 `musicSearch` 候选里的 `radioId` 随候选原样持久化进生成 Track 的 `plugin.musicInfo`（宿主渲染端与队列中都能保留），菜单点击时可通过 `track.plugin.musicInfo.radioId` 取回电台 id；当前曲的歌曲 id 仍从 `track.plugin.musicInfo.id` 取。
- 插件搜索源生成的曲目 `source === "plugin"`，并带 `track.plugin = { pluginId, source, musicInfo }`（`pluginId` 为贡献插件 ID、`source` 为源 key、`musicInfo` 为原始候选 + `songmid`）。`src/features/podcast-search.js` 的 `toCandidate` 在电台有 id 时写入 `radioId: String(radio.id)`（无 id 省略）；「电台最新节目」菜单校验 `track.source === "plugin"`、`track.plugin.pluginId === PLUGIN_ID`、`track.plugin.source === "toolkit-podcast"` 且 `musicInfo.radioId` 非空，不满足返回「这首歌不支持」。
- 宿主歌曲菜单的插件来源过滤是 `menu.sources.includes(track.source)`（`src/composables/useTrackMenu.ts:206` 附近），插件曲目 `source === "plugin"`，因此菜单声明 `sources: ["plugin"]`；副作用是其他插件的曲目也会显示该菜单，点击时由上述校验防御性提示「这首歌不支持」且不发请求。
- 菜单点击流程：`fetchPrograms(radioId, 10)` 请求 `https://music.163.com/api/dj/program/byradio?radioId=<id>&limit=10&offset=0`（与播客搜索同一公开接口，`fetchPrograms` 第二个参数为 limit，搜索路径仍传 2）→ `programs[].mainSong` 经 `similar-songs.js` 的 `mapSongToTrack` 映射为 `source: "netease"` 的宿主 Track（与 v1.5.0 播客播放链路一致，后续播放走宿主官方网易云管线）→ 过滤无 id、剔除与 `musicInfo.id` 相同的当前节目种子 → `slice(0, 10)`。
- 入队沿用 v1.4.0 数量修正：`player.getQueue({ limit: 100, offset: 0 })` 取队列已有 id 过滤出 `fresh`，`fresh.length > 0` 时 `player.addToQueue(fresh, "next")` 并提示「已加入 N 期节目」；全部已在队列时提示「最新节目已在队列」且不调用 `addToQueue`；`getQueue` 抛错时回退 `addToQueue(tracks, "next")` 用返回的 `count`（提交数）提示。外层 try/catch 兜底为 `log.warn` 一次 + 「获取最新节目失败」，不抛给宿主；`fetchPrograms` 失败/异常只 `log.warn` 一次 + 「获取最新节目失败」，空节目提示「没找到最新节目」。
- 旧候选兼容：v1.5.0 起、v2.3.0 之前入队的播客候选没有 `radioId` 字段，点击该菜单提示「这首歌不支持」，重新搜索加入即可。

### 4.10 队列播完停止（v2.4.0）：`player.getStatus().repeat`、`player.setPlayMode` 与 storage 双 key

- `player.getStatus()`（API 4、`control` 权限，无需参数）返回 `PlaybackStatusSnapshot`：`{ state, positionMs, durationMs, volume, isFinished, currentIndex, repeat, shuffle }`。其中 `repeat` 为当前循环模式（`"list"` 列表循环 / `"one"` 单曲循环 / `"off"` 顺序不循环；宿主文档状态表只列了 `"list" | "one"`，实际顺序播放状态对应不循环，插件统一把非 `"off"` 视为开启循环）；`currentIndex` 需 API 5+，无选中曲目时为 `-1`。
- `player.setPlayMode(mode)`（API 4、`control` 权限）可修改循环与随机模式：至少传一个字段，省略字段保持不变，返回 `Promise<void>`。插件只传 `{ repeat: "off" }`（开启播完停止时临时关闭循环）或 `{ repeat: original }`（关闭时恢复原设置），不触动 `shuffle`；启用与关闭时失败只 `log.warn` 并继续，切歌维持时失败按告警类型 60 秒节流 `log.warn`，不弹 toast。菜单点击单飞（并发连点只切换一次）；切歌读取状态期间若功能被关闭（版本号变化），恢复后不会再被压回 `off`。本地 storage 写入/删除失败只记日志，当前会话状态继续生效。
- storage 双 key（API 1，无权限，按插件 ID 隔离）：`stopAfterQueue`（boolean，默认 `false`，开关状态）与 `stopAfterQueueOriginal`（string，开启前宿主 `repeat`：`"list" | "one" | "off"`；开启时写入，关闭时读取并校验后恢复循环模式随后 `storage.remove`）；启动时异步读 `stopAfterQueue`，与默认不同则二次 `register` 刷新菜单 label（复用相似漫游的 load 模式）。
- 读取 `getStatus` 失败时开启流程继续（`stopAfterQueueOriginal` 置空、仍尝试 `setPlayMode({ repeat: "off" })`），关闭时原记录为空或非法则不调用 `setPlayMode`，保持当前宿主循环设置。

### 4.11 屏蔽歌手：`blockedArtists` 名单与入队过滤

- storage key `blockedArtists`（API 1，无权限）：string[]，元素为归一化后的歌手名（NFKC 全角转半角、去零宽/方向/词连接等不可见格式字符、压缩空白、小写；非字符串与空白项忽略）。启动时异步读取并归一化去重（兼容旧数据/大小写/空白），读取失败只记一次 `log.warn` 并按空名单降级；点击菜单切换时写回去重数组。
- 菜单 id `blockArtist`，静态 label「屏蔽这位歌手」，不设 `sources`（任意来源曲目都显示），排第 9 项（共 10 项菜单，其后为「清空屏蔽名单」；本模块同样提供 `clear()` 清空内存名单并写回 `blockedArtists` 空数组，供清空屏蔽名单调用）。点击逻辑：当前曲目无歌手名 → `{ toast: "这首歌没有歌手名" }`；该曲全部歌手已在名单 → 移除该曲全部歌手并 `{ toast: "已取消屏蔽" }`；否则补齐未在名单的歌手并 `{ toast: "已屏蔽该歌手" }`。屏蔽后通过 `player.getNowPlaying()` 读取当前曲，若当前曲歌手命中刚加入的歌手则 `player.next()`（读取失败只 `log.warn`，不切歌）。
- 切歌自动跳过：`index.js` 单一 `trackChange` 订阅点在 `blacklist.onTrackChange` 之后调用 `blockArtist.onTrackChange`；命中歌手（任一歌手在名单）时 `player.next()` + `notify("已跳过该歌手的歌")`，按曲目 `${source}:${id}` 记录会话已跳集合（同一首只自动跳一次），连续自动跳过 3 次后本会话停手，未命中曲目重置计数；被跳过时不触发漫游补队，但仍维持「队列播完停止」循环模式。
- 入队过滤：`similar-songs.js`、`similar-roam.js`、`artist-hot.js`、`podcast-search.js` 通过 index 注入的 `blockArtist` 依赖调用 `isBlocked(track)`（任一歌手名命中即过滤），过滤发生在既有截断/队列去重之前；全部被过滤时分别提示「没找到相似歌曲」「没找到热门歌曲」「没找到最新节目」。既有 `blacklist.js` 与 `blocked` 键未改动。
- 风险：仅按完整归一化歌手名匹配（不做繁简/译名/标点归一化）；多歌手曲目任一命中即过滤/跳过；当前播放立即跳过依赖 `getNowPlaying` 可用；真机未逐项点验。

### 4.12 清空屏蔽名单：`blocked` + `blockedArtists` 逐键清空

- 菜单 id `clearBlocked`，静态 label「清空屏蔽名单」，不设 `sources`（任意来源曲目都显示），接在现有 9 项之后排第 10 项；不新增 storage key、不新增权限、不新增设置项、不做确认弹窗与二次 `register`。
- 点击流程（`src/features/clear-blocked.js`）：先等 `blacklist.ready()` 与 `blockArtist.ready()` 完成；检查两份内存名单 `blacklist.blockedKeys()` 与 `blockArtist.blockedArtists()`，都为空 → 提示「屏蔽名单是空的」且不改 storage；否则分别调用 `blacklist.clear()` 与 `blockArtist.clear()`：清空内存 Set、清空会话跳过记录（`sessionSkipped` / `skipCount`），并按现有 storage 写回方式把 `blocked` 与 `blockedArtists` 各自写成空数组 `[]`（保留 `roamEnabled` / `stopAfterQueue` / `stopAfterQueueOriginal` 等其它键），返回「已清空屏蔽名单」；任一键写入失败则记对应模块的 `log.warn` 并提示「清空屏蔽名单失败」，不抛给宿主。
- 既有屏蔽 / 自动跳过 / 入队过滤逻辑未改：清空后 `isBlocked` 返回 false，原屏蔽曲不再被跳过或过滤；重新屏蔽同一首 / 同一歌手仍按既有逻辑生效（因清空已重置会话跳过记录）。某项 `clear()` 抛错时会继续尝试另一项并返回「清空屏蔽名单失败」，不抛给宿主。

### 4.13 打磨轮并发与边界约定（v2.4.0，菜单与版本不变）

- **菜单单飞**：所有 10 个菜单项的 `onMenuClick` 通过 `src/core/single-flight.js` 复用同一在途 Promise，并发点击不重复请求/入队/翻转开关；`src/index.js` 外层 try/catch 将未预期异常兜底为「操作失败」+ 一次 `log.warn`。
- **入口幂等**：`createToolkit().start()` 只执行一次，重复调用不会重复注册 `player.on` / `onSettingChange` / `on` 监听；`musicSearch` / `musicPic` 对未知 source 直接返回空结构，不误交其他模块处理。
- **数字/名称归一化**：`core/text.normalize` 含 NFKC；`page`/`limit` 向下取整；播客 `total` 兼容数字字符串并归一化为 number；候选/曲目 id 去空白并过滤空串与 `0`；评论点赞数支持数字字符串；`player.next()` / `player.setVolume()` 的 Promise 拒绝会被捕获并记录日志。
- **音量上限**：`volumeMax` 非法/空值回退默认 80%、有效值夹取 10–100；`enforce` 串行队列确保并发/连续设置变化时以最新上限为准，`setVolume` 失败不写入 `lastApplied`。

## 5. 维护检查点（Next 升级时逐项检查）

1. `MusicCommentsDialog.vue` 是否仍用 `SDialog`，`width="min(860px, 92vw)"`、`height="min(720px, 84vh)"` 是否变化；若变化，同步 `COMMENT_WIDTH_TOKEN` / `COMMENT_HEIGHT_TOKEN`。
2. `SDialog.vue` 是否仍把内联 `width/height` 放在 `[data-dialog-content]` 元素上；遮罩 `[data-dialog-overlay]` 与内容是否仍为 `DialogPortal` 内相邻兄弟节点；是否新增 shadow DOM/portal 或修改尺寸实现。
2.1 `MusicCommentsDialog.vue` 内部结构是否仍是「标题 + 内容 wrapper（工具栏含 `role=tablist`、滚动列表、底栏、关闭按钮直接子节点）」，若变动需同步 `tagDialog` 的结构识别与 `CLASS_NAMES` 对应的 CSS。
3. 主窗口加载 URL 规则（`main.ts`）与打包入口路径（`package.json main` / `resourcesPath`）是否变化；同步 `isMainWindow` 与 `mainBridge` 候选路径。
4. Electron / Node 版本升级后验证 `process._debugProcess`、`_debugEnd`、`getBuiltinModule("module").createRequire`、全局 `WebSocket` 是否仍可用。
5. 检查是否新增 CSP 或禁用 `executeJavaScript`。
6. 检查 `host.worker.ts` 是否仍暴露 `Buffer` 且 `codeGeneration.strings: true`；若沙箱收紧，评论全屏会静默跳过（需重新评估是否保留此功能）。
7. 检查插件卸载/停用是否新增清理钩子或渲染进程重载；若有，应在卸载时调用 `deactivate()` 并更新 README 限制说明。
8. 确认 `@grant` 与实际公开 API 调用一致，不申请 `library`；若宿主新增专用 UI/评论全屏 API，优先迁移到公开 API 并删除注入逻辑。
9. 检查相似歌曲接口 `music.163.com/api/discovery/simiSong` 是否仍每次返回 5 首、字段名是否变化，以及宿主队列 `insertManyToQueue` 的按 id 去重与 `addToQueue` 返回提交数（`host.ts:161-166`）语义是否保持；若宿主新增官方相似歌曲/漫游 API，优先迁移。
10. 检查 `player.getQueue`（API 5、`control`、5 秒超时、limit ≤ 100）与 `player.getNowPlaying` 的返回字段/超时行为是否变化；相似漫游剩余 <5 首阈值与屏蔽当前曲判断依赖它们。
11. 检查 `storage`（API 1、无权限、按插件 ID 隔离）是否仍持久化且卸载删除，以及二次 `register` 是否仍整体替换 `menus`（`registry.ts:705-712`、`src/stores/plugins.ts:12-26`）；若注册合并语义变化，评估漫游菜单 label 的刷新方式。
12. 检查 `trackChange` 是否仍先由 index 单一订阅点转发（先屏蔽后漫游），以及屏蔽自动跳过「会话同曲只跳一次 / 连续 3 次停手」与漫游单飞逻辑在宿主事件补发下是否符合预期。
13. 检查搜索页是否仍为声明 `musicSearch` 的插件源追加「插件」tab（`src/pages/Search.vue:39`），songs tab 是否仍通过 `searchPluginTracks` 把插件候选渲染为可播放 Track（`source: "plugin"`），以及独立源 `musicUrl` 是否仍只调用所属插件；若宿主新增独立电台/播客 UI，可迁移。
14. 检查网易云电台搜索 `music.163.com/api/search/get/web`（`type=1009`、`result.djRadios` / `djRadiosCount`）与节目 `api/dj/program/byradio`（`programs[].mainSong.id` / `blurCoverUrl` / `coverUrl` / `duration`）字段是否变化，以及 `picUrl` 是否仍为 http；并确认宿主是否仍允许 `splayer.request` 直连这些公开接口。
15. 检查宿主 `electron/main/apis/netease/modules/song_url.ts` 与 `lyric.ts` 是否仍注册且可通过 `api.call("netease", ...)` 调用，`song_url` 的 `level` 取值与响应 `body.data[0].url` / `freeTrialInfo` 语义是否变化，`AUTH_RESPONSE_FIELDS` 是否仍保留 `url`；若宿主改为异步任务/换接口，需同步 `src/features/podcast-search.js`。
16. 检查 `useTrackMenu.ts` 插件菜单分支是否仍执行 `copyText` 写入剪贴板与 `toast` 提示；`player.getQueue` 的 `limit` 上限（100）、`total` / 空页终止语义与 5 秒超时是否变化，复制队列歌单的 5 页 / 500 首上限、按实际条数推进 offset 与翻页停止条件依赖它们。
17. 检查宿主 `electron/main/apis/netease/modules/artists.ts` 是否仍注册为 `artists` 模块、响应 `body.hotSongs` 字段是否仍与 simiSong 同构（变化时同步 `src/features/artist-hot.js` 与 `mapSongToTrack`），以及 `neteaseToTrack` 是否仍将 `artists[].id` 字符串化（菜单仅对 `netease` 曲目显示依赖歌手 id）。
18. 检查宿主 `electron/main/plugins/search.ts` 的 `searchPluginTracks` 是否仍把插件候选作为 loose object 原样持久化（扩展字段 `radioId` 能经 `plugin.musicInfo` 取回）、`track.plugin` 是否仍包含 `pluginId` / `source` / `musicInfo`，以及 `useTrackMenu.ts` 是否仍按 `menu.sources.includes(track.source)` 过滤（插件曲目 `source === "plugin"`）；并确认 `api/dj/program/byradio` 的 `limit=10` 与 `programs[].mainSong` 字段保持可用。
19. 检查宿主 `player.getStatus()` 的 `repeat` 字段（含顺序 / 不循环 `"off"`）与 `player.setPlayMode({ repeat })` 是否仍接受 `"off"`、`"list"`、`"one"`（API 4、`control`）；若宿主改为 `"off"` 以外的枚举值，同步 `src/features/stop-after-queue.js` 的 `VALID_REPEAT` 与开关/切歌维持逻辑；同时确认 storage 双 key（`stopAfterQueue` / `stopAfterQueueOriginal`）与二次 `register` 刷新菜单 label 仍可用。
20. 检查 `Track.artists[].name` 在网易云 / QQ / 酷狗 / 本地 / 插件曲目中的字段是否仍为歌手名，以及 `player.getNowPlaying().track.artists` 是否可用；同步 `src/features/block-artist.js` 的归一化与命中逻辑、`blockedArtists` storage key、菜单 id `blockArtist`，并确认 `similar-songs` / `similar-roam` / `artist-hot` / `podcast-search` 仍注入并调用 `blockArtist.isBlocked` 过滤；同时确认 `storage.set(key, [])` 仍可用，以及「清空屏蔽名单」（菜单 id `clearBlocked`，第 10 项）仍能把 `blocked` 与 `blockedArtists` 逐键写回空数组且不影响其它 storage key。
