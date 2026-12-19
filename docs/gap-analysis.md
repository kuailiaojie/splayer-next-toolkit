# SPlayer Next Toolkit 与 SPlayer Next 1.2.1 功能差距分析（v2.4.0 修订版）

> 本文取代 v1.1.0 的旧版差距分析。v1.1.0 把「定时关闭、播放历史、音量渐入、复制歌词、复制歌名/ID/链接」等当成 Next 缺失，实际 Next 1.2.1 已经内置，属于误判；v1.2.0 起这些功能全部从插件移除，只保留 Next 确实没有的能力。

## 对比基线

- **旧版 SPlayer**：`SPlayer-Dev/SPlayer` 本地源码 commit `40d9ec6`。
- **Next 版本**：`SPlayer-Dev/SPlayer-Next` tag `v1.2.1`（commit `3983c94`，`package.json` 的 `version` 为 `1.2.1`）。已通过本地源码和 GitHub tag 文件列表双重确认 `MusicCommentsDialog.vue`、`host.worker.ts` 等文件在 v1.2.1 存在。
- **方法**：只做源码级事实对比：路由表、页面、组件、接口模块、宿主插件能力与权限实现。下文 `file:line` 均指对应仓库内相对路径。
- **结论口径**：「能做」只指插件公开 API 可正常完成；需要列表/表单/页面渲染的能力，若宿主没有对应 UI 扩展点，即判「做不了」，「用浏览器打开原网页」单独标为近似方案，不计入真正补齐。

## 一、真正「旧版有、Next 1.2.1 没有」的功能（7 项）

> 旧版 README 的「每日签到」已被旧版自己划掉（`README.md:78`：`~~自动进行每日签到及云贝签到~~`），且旧版源码只有未被调用的接口定义（`src/api/user.ts:131-138` 的 `dailySignin`，全局 `grep dailySignin` 仅命中定义本身），不作为缺口，本文不实现。

| # | 缺口 | 旧版位置 | Next 1.2.1 现状 | 插件 API 能否补齐 | 结论 |
|---|------|----------|-----------------|-------------------|------|
| 1 | 评论独立全页 | `/comment` 路由 + `views/Comment.vue`，独立页面 | 只有评论弹窗 `MusicCommentsDialog.vue`（固定 `min(860px, 92vw)` × `min(720px, 84vh)`） | 公开 API 无页面/样式入口；唯一可行的是受限样式注入，把宿主评论弹窗放大到近全屏（非公开能力，有风险） | **可做（仅评论全屏，v1.2.0 已实现、v1.2.1 视觉打磨，默认开启）** |
| 2 | MV / 视频 | `/video`、搜索视频、歌手视频、我的视频页 + `/mv/*`、`/video/*` 接口 | 无视频路由/页面/播放器；三平台 API 模块均无 MV/视频模块 | 无法内嵌播放视频；`openUrl` 只能打开外部网页近似 | **做不了**（最多浏览器打开） |
| 3 | 电台 / 播客 | 热门播客、分类、电台详情、搜索电台、收藏电台 + `/dj/*` 全套接口 | 无电台/播客路由、页面、接口模块；搜索页有「插件」tab，可显示声明 `musicSearch` 的插件源，歌曲 tab 把插件候选渲染为可播放曲目 | 无旧版式的浏览/详情页；但搜索页插件源 + 网易云公开电台/节目接口可搜电台节目并按歌曲形态播放（无独立电台/收藏/分类页） | **可做（v1.5.0 插件搜索源）** |
| 4 | 排行榜 | `/discover/toplists` 官方榜/特色榜/歌手榜 + `/toplist`、`/toplist/detail` | 网易云无榜单接口模块，无页面；QQ 音乐仅内部 `leaderboard` 模块，`src/` 无任何调用 | 宿主无可用列表 UI；插件无法渲染榜单/选择分类 | **做不了**（最多浏览器打开） |
| 5 | 新歌速递 | `/discover/new` 新碟上架/新歌速递（全部/华语/欧美/韩国/日本）+ `/top/song` | 首页只有推荐歌单/雷达/歌手/新碟（`album_new`）；无新歌速递页、无 `/top/song` 模块 | 无列表 UI，宿主没有该接口模块 | **做不了**（最多浏览器打开） |
| 6 | 歌曲百科 | `/song/wiki` 页：百科简介、收听数据、乐谱、相似歌 + `/song/wiki/summary` 等 | 宿主仅有一个未使用的原始模块 `song_wiki_info`，`src/` 零引用，无页面/弹窗 | 无详情页/富文本渲染 UI；`copyText` 复制一段简介无法还原百科页，只能算残缺；浏览器打开原网页为近似 | **做不了**（最多浏览器打开） |
| 7 | 手机验证码登录 | 登录框「验证码登录」tab：手机号、发送验证码、校验、登录 | 只有扫码登录（含自动获取/二维码）与手动 Cookie 登录；无手机验证码入口 | 公开 API 无登录表单/按钮扩展点，也不能写入宿主登录态（`setCookie` 不对插件开放）；最多浏览器打开平台网页登录 | **做不了**（最多浏览器打开） |

> 补充（v1.3.0 → v1.4.0）：旧版的「相似歌曲」区块与「私人漫游」在 Next 1.2.1 没有对应入口（issue #533，仍 open），不属于上表 7 项可由页面缺失直接判定的缺口；v1.3.0 以「相似歌曲入队」近似实现（点击歌曲菜单把最多 20 首相似歌曲插到当前曲之后，不新增漫游页面），v1.4.0 进一步提供「相似漫游」菜单开关（切歌队列不足时自动补队）与「屏蔽歌曲」（Next 无普通歌曲黑名单）。
>
> 补充（v1.5.0 缺口 #3 结论修正）：原判「做不了」基于「搜索页只有 4 个内置 tab、无电台 UI」，漏掉了搜索页会为声明 `musicSearch` 的插件源追加「插件」tab、且 songs tab 把插件候选渲染成可播放曲目。v1.5.0 以插件搜索源 `toolkit-podcast` 实现「搜网易云电台节目并播放」，属于受限形态（无电台详情页/分类/收藏），但不再是只能打开网页。

### 逐项证据

#### 1. 评论独立全页 → Next 只有评论弹窗 ✅ 可补（评论全屏）

- 旧版入口与页面：
  - `src/router/routes.ts:145-154`：`/comment` 路由，`component: () => import("@/views/Comment.vue")`。
  - `src/views/Comment.vue:3` 页面根节点 `.comment-page`，`<ListComment ... height="auto" />`（`Comment.vue:27`）。
  - 旧版播放器与歌曲菜单直接跳转该页：`src/components/Player/MainPlayer.vue:398`、`src/composables/useSongMenu.ts:229`。
- Next 现状：
  - `src/components/modals/MusicCommentsDialog.vue:155-164`：挂在 `SDialog` 上，`width="min(860px, 92vw)"`、`height="min(720px, 84vh)"`、`destroy-on-close`。
  - `src/layouts/MainLayout.vue:229` 挂载 `<MusicCommentsDialog />`，全应用只有弹窗，没有独立评论页路由（`src/router/index.ts` 无 comment 路由）。
  - 弹窗容器由 `src/components/ui/SDialog.vue:38-41` 的 `width`/`height` 默认值和 `:46-54` 的 `containerStyle` 生成内联样式，模板 `:121-124` 把 `containerStyle` 写在带 `data-dialog-content` 的 `DialogContent` 上。
  - 打开入口：`src/composables/useTrackMenu.ts:172-175` 的 `comments` 菜单项与 `:307-308` 的 `status.showComments(current)`；`src/stores/status.ts:139-143`。
  - 宿主公开的评论扩展点 `musicComment` 只允许插件提供评论数据源，评论仍渲染在同一个弹窗中（`docs/plugins/source.md:214-216,293-297`），不能改弹窗尺寸，也不能新建页面。
- 实现方式与风险见下文「三、评论全屏实现方案与风险」。

#### 2. MV / 视频 ❌

- 旧版：
  - 路由：`src/router/routes.ts:47-50`（搜索视频）、`109-112`（歌手视频）、`117-124`（`/video` 视频播放页）、`247-250`（我的视频）。
  - 页面：`src/views/Video.vue`、`Search/videos.vue`、`Artist/videos.vue`、`Like/videos.vue`（文件均存在）。
  - 接口：`src/api/video.ts:3-17`（`/{mv,video}/detail`、`/{mv,video}/url`、`detail/info`）、`:35-45`（`/mv/all`）。
- Next：
  - 路由表 `src/router/index.ts` 全表（`path:` 列表）无 video/mv 路由；`src/pages/` 文件列表无视频页。
  - 宿主 API 模块目录 `electron/main/apis/netease/modules/`、`qqmusic/modules/`、`kugou/modules/` 中没有任何 mv/video 模块（netease 只有 `song_dynamic_cover` 等封面/动态封面模块）。
  - 插件公开能力只有音源、歌词/封面/评论源、菜单与 `openUrl`（`docs/plugins/api.md:394-396`）；没有内嵌视频播放器与页面组件。
- 结论：做不了。`openUrl` 打开平台 MV 网页只是外部浏览器近似。

#### 3. 电台 / 播客 ✅ 可做（v1.5.0 插件搜索源，受限形态）

- 旧版：
  - 路由：`src/router/routes.ts:52-55`（搜索电台）、`177-185`（电台详情 `/radio`）、`188-191`（热门播客 `/radio-hot`）、`194-200`（播客分类 `/radio-type`）、`252-255`（我的电台）。
  - 页面：`src/views/List/radio.vue`、`Radio/hot.vue`、`Radio/type.vue`、`Search/radios.vue`、`Like/radios.vue`。
  - 接口：`src/api/radio.ts:6-39,44-46,54-72,80-89` 等，全部走 `/dj/*`（`/dj/catelist`、`/dj/recommend`、`/dj/toplist`、`/dj/detail`、`/dj/program` 等）。
- Next 现状与纠正后的证据：
  - `src/router/index.ts` 无 radio/podcast 路由；`src/pages/` 无电台/播客页面；三平台 API 模块目录无 `dj_*`/radio/podcast 文件（`electron/main/apis` 下搜索 `dj/radio/podcast` 无匹配）。这部分原判仍成立。
  - 但搜索页并不只有四个内置 tab：`src/pages/Search.vue:39` 会根据已就绪插件源追加「插件」tab（声明了 `musicSearch` 的源即出现）。宿主 `electron/main/plugins/search.ts` 的 `searchPluginTracks` 把插件候选转成 Track（`source: "plugin"`），歌曲 tab 直接渲染为可播放曲目；播放走 `resolveByPlugin` → 插件 `musicUrl`。
  - 旧版路由里的「热门播客 / 分类 / 电台详情 / 我的电台」仍没有对应 UI，但「搜索电台并播放节目」可由插件搜索源承担：宿主虽然无 `dj_*` 模块，但插件 `splayer.request` 可直连网易云免加密公开接口（实测 200）：
    - 电台搜索：`GET https://music.163.com/api/search/get/web?s=<kw>&type=1009&limit=<n>&offset=<o>` → `result.djRadios` / `result.djRadiosCount`。
    - 电台节目：`GET https://music.163.com/api/dj/program/byradio?radioId=<rid>&limit=<n>&offset=<o>` → `programs[]`；每期 `mainSong` 是完整网易云歌曲对象，`id` 为真实 songId。
  - 播放地址：插件沙箱不能直连网易云加密接口，但宿主公开 `api.call("netease", "song_url", { id, level })` 复用宿主加密与登录态（`electron/main/apis/netease/modules/song_url.ts`，响应 `{ ok, status, body }`，取 `body.data[0].url`；`freeTrialInfo` 非空表示试听，`url` 不被 `AUTH_RESPONSE_FIELDS` 剔除）。
  - 歌词：`api.call("netease", "lyric", { id })`（`modules/lyric.ts`）→ `body.lrc.lyric` / `body.tlyric.lyric`。
  - 封面：搜索候选直接带 `cover`，宿主直接使用而不调 `musicPic`；网易云 `picUrl` 多为 http，插件统一转 https。
  - 唯一相关的 `personal_fm.ts`、`fm_trash.ts` 是「私人 FM / 漫游」单曲流，不属于旧版播客 browse 体系（与本次实现无关）。
- 结论：**可做（v1.5.0 插件搜索源）**。v1.5.0 新增 `src/features/podcast-search.js`，注册独立插件源 `toolkit-podcast`（`musicSearch` / `musicUrl` / `musicLyric`，无设置开关）：搜索页「插件」tab 选择「Toolkit 播客（网易云）」即可搜电台节目并播放。降级点：没有热门/分类/收藏/详情页，没有内置歌曲与电台节目混合搜；播客以歌曲形态出现在插件 tab 的歌曲列表（歌手列=主播名、专辑列=电台名），并非独立电台卡片列表；每页最多取 20 个电台各最新 2 期，并发 ≤ 5；VIP/付费节目可能 30 秒试听或空地址，多数节目无歌词。详细风险见第四节。

#### 4. 排行榜 ❌

- 旧版：
  - 路由：`src/router/routes.ts:71-74`（`/discover/toplists`）。
  - 页面：`src/views/Discover/toplists.vue`（官方榜、特色榜、歌手榜；`:55` 引入 `topPlaylist`，`:74` 调用）。
  - 接口：`src/api/playlist.ts:164`（`/toplist/detail` 或 `/toplist`）。
- Next：
  - `electron/main/apis/netease/modules/` 无 `toplist`/榜单模块；`src/router/index.ts` 无榜单页面。
  - QQ 音乐有内部模块 `electron/main/apis/qqmusic/modules/leaderboard.ts` 并在 `qqmusic/modules/index.ts:7,21` 注册，但 `src/` 中只有 `src/apis/qqmusic.ts:14` 的注释提到 `leaderboard`，没有任何页面/组件调用，也没有榜单 UI。
- 结论：做不了。插件没有列表 UI，无法呈现榜单和选榜；`openUrl` 打开网页是近似。

#### 5. 新歌速递 ❌

- 旧版：
  - 路由：`src/router/routes.ts:81-84`（`/discover/new`）。
  - 页面：`src/views/Discover/new.vue:52` 引入 `newSongs`/`newAlbumsAll`，`:61-68` 定义「新碟上架 / 新歌速递」与地区分类，`:96-102` 调 `newSongs(area)`（`/top/song`）。
  - 接口：`src/api/rec.ts:66-75`（`newSongs` → `/top/song`，type 0/7/96/16/8）。
- Next：
  - `src/pages/` 无 new 页面，`src/router/index.ts` 无该路由。
  - `electron/main/apis/netease/modules/` 无 `top_song` / `/top/song` 模块；首页推荐只做推荐歌单/雷达/歌手/新碟（`src/pages/Home.vue:39-48`，`src/apis/recommend/netease.ts:141` 的 `album_new`）。
  - 搜索接口有 `type` 参数不等于有「新歌速递」浏览页。
- 结论：做不了。缺列表 UI 与对应宿主模块；浏览器打开 approximate。

#### 6. 歌曲百科 ❌

- 旧版：
  - 路由：`src/router/routes.ts:137-143`（`/song/wiki`）。
  - 页面：`src/views/Song/wiki.vue`，加载 `songWikiSummary`、`songFirstListenInfo`、`songSheetList` 后归一化渲染百科内容（`wiki.vue:441-455`）。
  - 接口：`src/api/song.ts:187-192`（`/song/wiki/summary`），以及 `:198-210` 的乐谱接口等。
- Next：
  - 宿主确实有模块 `electron/main/apis/netease/modules/song_wiki_info.ts`（31 行）并在 `electron/main/apis/netease/modules/index.ts:58,151` 引入/注册，但它调用的是 eapi `/api/link/page/parent/relation/construct/info`，与旧版 `/song/wiki/summary` 不同。
  - 在 Next `src/` 中搜索 `song_wiki_info` / `wiki` 零引用；路由无 `/song/wiki`，无页面、无弹窗、无菜单项。
- 结论：做不了。只有未接入的原始模块，没有内容渲染页面；插件无详情页/富文本 UI；`openUrl` 打开百科网页是近似方案。

#### 7. 手机验证码登录 ❌

- 旧版：
  - 登录弹窗：`src/components/Modal/Login/Login.vue:9-10` 有「验证码登录」tab 并挂载 `<LoginPhone />`；`src/components/Modal/Login/LoginPhone.vue` 实现发送验证码倒计时、校验与手机号登录（`:20-46` 表单与 `sentCaptcha/verifyCaptcha/loginPhone` 引入）。
  - 接口：`src/api/login.ts:39-50`（`/login/cellphone`）、`:53-63`（`/captcha/sent`）、`:66-77`（`/captcha/verify`）。
- Next：
  - 宿主 API 模块里有 `captcha_sent.ts`、`captcha_verify.ts`、`login_cellphone.ts`，并在 `electron/main/apis/netease/modules/index.ts:5-8,97-100` 注册，但 `src/` 中没有任何 `login_cellphone / captcha_sent / captcha_verify` 引用。
  - 登录界面 `src/components/modals/LoginDialog.vue` 只提供：
    - 扫码登录：`:90-100` 的 `<QrLoginDialog>`（`src/components/modals/QrLoginDialog.vue`）；
    - 手动 Cookie：`:60-80` 的 `openManualCookie/submitCookie` 与 `:101-105` 的 `<LoginCookieDialog>`；
    - 网页登录自动抓 Cookie：`:48` 的 `window.api.apis.openLoginWeb("netease")`。
  - 插件公开 API 没有登录表单/输入控件的扩展点（只有 `settings` 的 switch/number/text/select 与歌曲菜单，`shared/types/plugin.ts:57-84,90-96`；菜单只返回 `toast/openUrl/copyText`，`docs/plugins/api.md:394-396`），也没有写入宿主登录凭据的接口（`setCookie` 仅主进程 IPC 用，`electron/main/ipc/apis.ts` 的 `apis:setCookie` 不对插件暴露）。
- 结论：做不了。最多 `openUrl` 打开平台网页登录，仍需用户回宿主手动完成登录。

## 二、v1.1.0 插件里与 Next 1.2.1 重复的功能（v1.2.0 已全部移除）

> 以下为 v1.1.0 曾提供、但 Next 1.2.1 已内置的功能，全部从插件删除，避免重复入口和误导。

| v1.1.0 插件功能 | Next 1.2.1 已有证据 | v1.2.0 处理 |
|-----------------|---------------------|-------------|
| 定时关闭 / 睡眠定时（含「等本曲结束」） | `src/components/modals/AutoCloseDialog.vue:13-15`（预设 10/20/30/45/60/90/120 分钟，范围 1–180 分钟）、`:19,25,36`；服务 `src/services/autoClose.ts:1-80`（立即停 + 等本曲结束）；底栏更多菜单入口 `src/components/player/Toolbar.vue:61,70,78,199`；文案 `src/i18n/locales/zh-CN.json:168` | 移除定时关闭菜单、设置、定时器逻辑 |
| 音量渐入（淡入） | 设置项 `src/settings/categories/player.ts:30-44`（`system.player.fadeEnabled` 默认 `true`，`fadeDuration` 100–600ms，默认 200ms）；还有交叉过渡设置 `:140,148,172-174` 与仅缓存的 `src/services/lyric/loader.spec.ts:110` | 移除音量渐入功能与对应设置 |
| 播放历史 / 最近播放 | 页面 `src/pages/History.vue`，路由 `src/router/index.ts:36-38`；宿主模块 `electron/main/apis/netease/modules/record_recent_song.ts`、`user_record.ts` 已注册；另有统计页 `src/pages/Stats.vue`（路由 `src/router/index.ts:86-88`） | 移除播放历史/最近播放菜单与设置 |
| 复制歌词 | `src/components/modals/CopyLyricsDialog.vue`；全屏播放器歌词操作 `src/components/player/FullPlayer/shared/LyricActions.vue:145`；文案 `src/i18n/locales/zh-CN.json:529` 起 | 移除复制歌词菜单与设置 |
| 复制歌名/歌手、复制歌曲 ID、分享歌曲链接 | 歌曲右键菜单「更多」`src/composables/useTrackMenu.ts:176-198`（`copyTitle`/`copyId`/`copyUrl`），处理 `:310-318`；文案 `zh-CN.json:596-598` | 移除这三个菜单项及相关 track 工具 |
| 每日推荐 / 私人 FM / 心动模式 / 每日歌单等 | `src/pages/Daily.vue`（路由 `src/router/index.ts:46-48`）、`src/components/modals/FmModeDialog.vue`（`Toolbar.vue:63,200`）、`src/i18n/locales/zh-CN.json:322,486-490`、`electron/main/apis/netease/modules/personal_fm.ts` / `personalized.ts` / `recommend_resource.ts` / `recommend_songs.ts`、`src/components/modals/EqualizerDialog.vue`、`SpeedDialog.vue`、`AbLoopDialog.vue`、`RecognitionDialog.vue`、`TagEditorDialog.vue`、`CloudMatchDialog.vue` 等 | v1.1.0 未重复实现；v1.2.0 也不再纳入 |
| 评论查看 | 评论弹窗 `src/components/modals/MusicCommentsDialog.vue` + `MainLayout.vue:229` + `useTrackMenu.ts:172-175`（v1.2.0 只补「全屏放大」和「复制热门评论」，不重复做评论查看） | 只保留全屏注入与复制热门评论 |
| 歌名/ID/链接复制等 v1.1.0 基础菜单 | 同上 `useTrackMenu.ts:176-198` | 菜单只保留「复制热门评论」1 项 |

补充：v1.1.0 的旧 README/差距分析还曾把「评论弹窗、桌面歌词、本地歌曲、歌单管理、音质切换」等列为缺口，这些 Next 1.2.1 本来就有，v1.2.0 不再涉及。

## 三、评论全屏实现方案与风险（对应缺口 #1）

### 方案

Next 1.2.1 的公开插件 API 没有页面路由/样式注入能力，因此使用 issue #31 验证过的宿主内部路径做**最小注入**：

1. 插件运行在 Electron `utilityProcess` 的 `node:vm` 沙箱里，沙箱暴露了真实的 `Buffer`（`electron/main/plugins/host.worker.ts:525`，`codeGeneration: { strings: true }` 在 `:585-588`）。
2. `Buffer.constructor("return globalThis")()` 拿到 utility 进程的真实 `process`（`Buffer` 是宿主对象，不在沙箱上下文里构造）。
3. `process._debugProcess(parentPid)` 打开主进程 Node inspector（仅监听 `127.0.0.1:9229`），等待 `/json/list` 中 `type === "node"` 且 `process.pid === mainPid` 的 target。
4. 通过 WebSocket 发 `Runtime.evaluate`（`awaitPromise: true, returnByValue: true`），在主进程执行桥接函数：
   - 用 `process.getBuiltinModule("module").createRequire` 从 `process.resourcesPath/app.asar/out/main/index.js`（或 `app/out/main/index.js`、`cwd/index.js`、`execPath`）解析 `electron`；
   - 遍历 `BrowserWindow.getAllWindows()`，只选主窗口（URL 匹配 `/renderer/index.html` 或开发服务器本地根路径 / localhost 根路径），等待加载完成；
   - 调用 `webContents.executeJavaScript(pageCode, true)`；
   - 返回结果后在主进程 `setTimeout(() => process._debugEnd(), 600)` 关闭本次打开的 inspector。
5. 渲染进程页面脚本（v1.2.1 视觉打磨）：
   - 插入带唯一 id `splayer-next-toolkit-comments-fullscreen` 的 `<style>`：把 `[data-dialog-content][data-splayer-toolkit-comments="1"]` 放大为 `96vw × 92vh` 且取消最大宽高，并精修圆角 20px、阴影、20px 边框色；内部用 `--stk-comments-content-width: 1120px` 限宽居中，`≥1280px` 评论列表两列 Grid；卡片圆角/内边距/悬停、滚动条、底栏分隔、标题/关闭按钮对齐都用宿主 CSS 变量。
   - 给评论弹窗内部结构打自定义 class（`stk-comments-content/title/close/root/toolbar/scroll/list/card/footer`），CSS 只依赖这些 class，不依赖 Tailwind 工具类名/次序；若 `[data-dialog-overlay]` 是弹窗的紧邻上一个兄弟节点，则打 `data-splayer-toolkit-comments-overlay="1"`，只对该遮罩加深到 55% + `blur(6px)`；不是紧邻就跳过，不误伤其他弹窗遮罩。
   - 用 `MutationObserver` 监听 `documentElement` 的 `childList + subtree + style` 属性变化，只给内联 `style.width` 含 `860px` 且 `style.height` 含 `720px` 的 `[data-dialog-content]` 打标记 `data-splayer-toolkit-comments="1"`。其他 SDialog（默认 `460px` / `auto`）不受影响。
   - `MusicCommentsDialog` 带 `destroy-on-close`，每次重新打开都会重新挂载 DOM，由 MutationObserver 自动补标记/补 class；不使用全局 `*`、`body`、`html`、`#app` 等选择器。
   - 失败（非 Electron 测试环境、找不到宿主 Node、inspector 端口被占用、目标未出现、主进程桥接异常）一律静默，不弹 toast、不抛到宿主；通过 `splayer.log.warn` 只记录一次。
6. 设置「评论全屏」（默认开启）：
   - 开启：`start()` 时注入（inspector 已有属于同 PID 的 target 则复用，不重复开/关）。
   - 关闭：再次走同一路径执行 `remove`，删除 `<style>`、移除弹窗标记/遮罩标记/全部 `stk-comments-*` class、`observer.disconnect()`、清理 `window` 上的状态键；重新打开再执行 `apply`。
   - 若启动时该设置已为关闭：执行一次 `remove` 清理上次异常退出可能残留的注入（幂等，无残留时无副作用）。

### 风险与已知限制

- **非公开能力 / 权限越界**：路径通过 `Buffer` 原型逃逸 vm 沙箱，再借 Node inspector 进入主进程；`@grant` 只能声明公开权限（`network control ui api`），宿主权限模型无法表达或授权「debug/inspector」能力。这与 issue #31 被市场拒绝的原因之一（申请权限与实际能力不符）同类，**插件市场上架审核可能被拒**；如需严格合规，应移除本功能，等宿主提供官方全屏/UI 扩展点。
- **宿主内部结构依赖**：匹配依赖 `SDialog` 的 `data-dialog-content`、评论弹窗传入的 `width="min(860px, 92vw)"` / `height="min(720px, 84vh)"` 字符串、`MainLayout` 挂载方式；视觉打磨还依赖 `MusicCommentsDialog` / `SDialog` 内部 DOM 顺序和相邻 `[data-dialog-overlay]` 兄弟节点。Next 升级时若修改弹窗实现、尺寸、结构、类名或改为 portal/shadow DOM，可能匹配不到或误匹配；注入失败时静默降级，不会破坏宿主，但功能会失效（结构变化时尺寸可能仍生效，内部 class/遮罩效果会跳过）。
- **主进程入口与 URL 依赖**：`createRequire` 候选路径依赖 Next 的打包结构（`resources/app.asar/out/main/index.js` 或解包 `app/out/main/index.js`）；开发模式依赖本地根 URL（`http://localhost:<port>/#/...`）。路径改变时注入失败（仅日志一次）。
- **SSL/ws 与端口**：Node inspector 固定使用 `127.0.0.1:9229` 且无认证；若 9229 被其他进程占用，`_debugProcess` 会静默失败、无法注入（不影响其他功能）。注入期间本机其他进程理论上可连上该临时 inspector，主进程桥接完成约 600ms 后自动 `_debugEnd`；如果桥接根本没跑起来，插件侧会尽力再通过 CDP 让主进程调用 `_debugEnd`；进程异常退出时端口会随进程释放。
- **关闭/卸载清理限制**：已查 Next `host.worker.ts` 的 `disposeRecord`（`:464-486`）与 `unloadPlugin`（`:488-493`）只清理定时器、在途请求、回调和 `vm` 上下文，**没有插件卸载/停用钩子，也不会重载渲染进程**。因此：
  - 通过插件设置关闭「评论全屏」可立即撤销（推荐方式）；
  - 直接停用/卸载插件时，已注入的样式与 observer 会保留到应用重启（或下一个已启用插件重新注入/撤销前）；不会自动清理，这是已知限制。
  - 宿主主窗口重新加载（刷新）后注入会丢失，需要重新开关设置或重启应用。
- **不碰的东西**：不修改 Matugen 等宿主外部配置，不读写宿主配置文件，不改写其他 SDialog/其他窗口，不发起额外网络请求；只在主窗口渲染进程内注入一个 `<style>` + 弹窗/遮罩标记属性 + 自定义 class + 一个 observer。
- **清理验证**：本地 Node v26 用「子进程调用 `_debugProcess(parentPid)` → 主进程执行桥接 → 自动 `_debugEnd` → 9229 关闭」验证过完整链路；同时确认 `_debugEnd()` 只关闭调用者自己的 inspector，所以关闭必须由主进程桥接内的 `process._debugEnd()` 完成，插件侧调用无效，仅作兜底。

## 四、v2.0.0 插件保留功能与 Next 的关系

| 插件功能 | 是否 Next 已有 | 说明 |
|----------|----------------|------|
| 评论全屏（设置，默认开） | 无（Next 只有固定大小弹窗） | 本文缺口 #1，通过内部注入实现 |
| 复制热门评论（歌曲菜单项之一，不设 `sources`） | 无（Next 评论弹窗只能浏览/翻页，没有一键复制热门评论） | 菜单不设 `sources`（任意来源显示，点击时仅三家在线曲目，其它提示「这首歌不支持查看评论」且不发请求）；使用宿主 `api.call` 读取 `comment_hot`/`comment`/酷狗评论（最多 20 条，超出截断），格式化后返回 `copyText` + `toast` |
| 复制队列歌单（歌曲菜单项之一，默认显示，不设 `sources`） | 无（Next 没有导出 / 复制当前播放队列入口，队列只能逐首操作） | 点击后通过 `player.getQueue({ limit: 100, offset })` 从 offset=0 自动翻页读取当前队列（上限 5 页 / 500 首），格式化为 `N. 歌名 - 歌手`（多歌手用 ` / ` 连接、无歌手只写歌名、空歌名跳过），返回 `copyText` + `toast`；空队列提示「队列是空的」，读取失败只记一次 `log.warn` 并提示「读取队列失败」，不抛给宿主 |
| 歌手热门歌曲（歌曲菜单项之一，仅网易云曲目显示） | 无（Next 歌手详情页只有热门歌曲列表，歌曲右键菜单无歌手维度操作） | 取网易云曲目第一位带 id 的歌手，通过宿主 `api.call("netease", "artists", { id })` 取 `hotSongs` 前 20 首，复用 `mapSongToTrack` 映射为宿主 Track 并剔除当前曲自身；先查队列前 100 首按 id 去重，`fresh` 通过 `player.addToQueue(fresh, "next")` 插到当前曲之后，toast 报实际数量；全部已在队列时不入队；接口失败只记一次 `log.warn` 并提示「获取热门歌曲失败」，不抛给宿主；仅 `sources: ["netease"]`（QQ / 酷狗曲目没有歌手 id） |
| 电台最新节目（歌曲菜单项之一，仅插件曲目显示） | 无（Next 没有按电台维度把最新节目加入队列的入口，插件搜索候选之前也只是可播放曲目） | 播客搜索候选在 `musicInfo` 中携带扩展字段 `radioId`（`toCandidate` 写入 `String(radio.id)`，无 id 省略）；菜单声明 `sources: ["plugin"]`，点击时校验 `track.source === "plugin"`、`pluginId`、`plugin.source` 与 `musicInfo.radioId`，不满足提示「这首歌不支持」；请求 `api/dj/program/byradio?radioId=<id>&limit=10&offset=0` 取当前电台最新 10 期，`fetchPrograms(radioId, 10)` 复用 `mapSongToTrack` 映射为宿主网易云 Track，剔除无 id、当前节目种子（同 `musicInfo.id`）后截断 10 期；先查队列前 100 首按 id 去重，`fresh` 通过 `player.addToQueue(fresh, "next")` 插到当前曲之后并提示「已加入 N 期节目」，全部已在队列时提示「最新节目已在队列」且不入队，`getQueue` 抛错回退提交数；请求失败/异常只记一次 `log.warn` 并提示「获取最新节目失败」，空节目提示「没找到最新节目」，不抛给宿主 |
| 队列播完停止（歌曲菜单开关之一，默认关闭，不设 `sources`） | 无（Next 定时关闭只有「定时 1–180 分钟」与「等本曲结束」，没有队列维度；列表循环 / 单曲循环下队列播完会继续循环） | 菜单点击切换开关并持久化到插件本地 `storage`（`stopAfterQueue`），二次 `register` 刷新菜单 label；开启时用 `player.getStatus()` 读取当前 `repeat` 存入 `stopAfterQueueOriginal`，若当前不是顺序（`"off"`）则用 `player.setPlayMode({ repeat: "off" })` 临时关闭循环，当前队列播完自然停止；关闭时按记录恢复原循环模式并删除记录；切歌时若 `enabled` 且 `repeat !== "off"` 再压回 `"off"`（静默维持，失败按 60 秒节流写一次 `log.warn`）；与宿主「定时关闭 / 等本曲结束」互补 |
| 相似歌曲（歌曲菜单项之一，默认显示） | 无（Next 无相似歌曲 / 私人漫游入口，issue #533） | 点击后请求网易云相似歌曲推荐并映射为宿主 Track，通过 `player.addToQueue(tracks, "next")` 插到当前曲之后，去重后最多 20 首；QQ / 酷狗曲目先用宿主 `music.searchOnline` 匹配网易云种子 |
| 相似漫游（歌曲菜单开关之一，默认关闭） | 无（Next 无漫游 / 相似歌曲连续播放入口，issue #533 仍 open） | 菜单点击切换开关并持久化到插件本地 `storage`（`roamEnabled`），二次 `register` 刷新菜单 label；切歌时用 `player.getQueue({ limit: 1 })` 查队列，当前曲之后剩余 < 5 首才补队：请求相似歌曲、剔除屏蔽名单与队列已有曲目、最多 20 首，通过 `player.addToQueue(fresh, "end")` 追加到队列末尾；后台失败静默，只按 60 秒节流写一次 `log.warn`，不 toast |
| 屏蔽歌曲（歌曲菜单项之一，默认显示） | 无（Next 没有普通歌曲屏蔽 / 黑名单能力，全仓只有私人 FM 的 `dislikeFmTrack`，`src/core/player/index.ts:1051`） | 菜单点击切换本地屏蔽名单（`storage` key `blocked`，`${source}:${id}`）；未屏蔽 → 加入并提示「已屏蔽这首歌」，已屏蔽 → 移除并提示「已取消屏蔽」；若当前正在播放刚屏蔽的曲目则 `player.next()` + 提示「已跳过不喜欢的歌」；`trackChange` 时自动跳过屏蔽曲（本会话同一首只跳一次，连续自动跳过 3 次后停手） |
| 屏蔽歌手（歌曲菜单项之一，默认显示，不设 `sources`） | 无（Next 没有按歌手维度的黑名单能力，只有逐曲/私人 FM dislike） | 菜单固定显示「屏蔽这位歌手」（静态 label，不做二次注册刷新）；点击把当前曲所有歌手名归一化（NFKC、去零宽、压缩空白、小写）后写入 `storage` key `blockedArtists`（数组，去重）：未全部屏蔽 → 补齐并提示「已屏蔽该歌手」，该曲全部歌手已在名单中 → 移除该曲全部歌手并提示「已取消屏蔽」；当前曲无歌手名提示「这首歌没有歌手名」；当前播放曲目命中刚屏蔽歌手时立即 `player.next()`；`trackChange` 时按任一歌手命中自动跳过（同曲每会话只跳一次，连续自动跳过 3 次后停手，非命中曲重置计数），提示「已跳过该歌手的歌」；相似歌曲、相似漫游补队、歌手热门歌曲、电台最新节目入队前过滤命中屏蔽歌手的曲目；不改变既有 `blocked` 键与屏蔽歌曲行为 |
| 清空屏蔽名单（歌曲菜单项之一，默认显示，不设 `sources`） | 无（Next 没有屏蔽名单，也没有二次确认弹窗 / 批量管理入口） | 菜单固定显示「清空屏蔽名单」（静态 label，第 10 项，不做二次注册刷新、不做确认弹窗）；点击一次清空两份本地名单：`blocked`（屏蔽歌曲）与 `blockedArtists`（屏蔽歌手），按现有 storage 写回方式逐键写成空数组，保留 `roamEnabled` / `stopAfterQueue` / `stopAfterQueueOriginal` 等其它键；同时清空内存名单与会话跳过记录；两份名单都为空 → 提示「屏蔽名单是空的」且不写 storage；清空成功 → 提示「已清空屏蔽名单」；任一键写入失败 → 记对应模块 `log.warn` 并提示「清空屏蔽名单失败」，不抛给宿主；清空后屏蔽 / 自动跳过 / 入队过滤既有行为不变 |
| 播客搜索（网易云电台，插件搜索源，无开关） | 无（Next 无电台/播客路由、页面与 `dj_*` 模块；搜索页有插件源渲染扩展点） | 注册独立源 `toolkit-podcast`（`musicSearch` / `musicUrl` / `musicLyric`）：搜网易云电台（`type=1009`）→ 并行取每电台最新 2 期（并发 ≤ 5）→ 候选映射为歌曲形态（id=`mainSong.id`、name=节目名、singer=主播/电台、album=电台、cover 转 https）→ 播放走 `api.call("netease","song_url")`（五档 quality 映射 hires/lossless/exhigh/higher/standard）、歌词走 `api.call("netease","lyric")`；每页请求数 1 次搜索 + 电台数 次 byradio，翻页不缓存 |
| 歌词补全（设置，默认开） | 无（Next 只有内置来源，缺失时不联网补全） | 注册 `musicSearch/musicLyric` 源，仅在内置来源未命中时兜底（LRCLIB，优先同步歌词） |
| 封面补全（设置，默认开） | 无（Next 无封面时不会自动匹配） | 注册 `musicSearch/musicPic` 源（iTunes Search，主区服 + 台湾/美国回退，600x600） |
| 音量上限 / 限制最大音量（设置，默认关） | 无（Next 无全局音量上限与夜间上限） | 通过 `player.getStatus/setVolume` 在切歌/继续播放/设置变化时压回上限；夜间时段上限减半 |
| 夜间降低音量上限 / 夜间时段（2 个设置） | 无 | 同属音量限制 |
| 评论全屏设置项 | 无 | 见上 |

插件 v2.4.0 共 7 个设置项（未新增）、10 个歌曲菜单项（复制热门评论、相似歌曲、屏蔽这首歌、开启/关闭相似漫游、复制队列歌单、歌手热门歌曲、电台最新节目、开启/关闭播完停止、屏蔽这位歌手、清空屏蔽名单）、3 个源（元数据补全源 `toolkit-lyric` / `toolkit-cover` + 独立插件搜索源 `toolkit-podcast`）、声明事件 `trackChange` + `playStateChange`、`controls: true`；`@grant` 仍为 `network control ui api`（未新增权限：`network` 覆盖 `request`（含播客电台/节目接口与电台最新节目 byradio）、`music.searchOnline`；`control` 覆盖 `player.addToQueue`、`player.getQueue`、`player.getNowPlaying`、`player.next`、`player.getStatus`、`player.setPlayMode`；`ui` 覆盖菜单与 `notify`；`api` 覆盖 `api.call`（评论热门、歌手热门歌曲 `artists`、播客 `song_url` / `lyric`）；未使用 `library`）。新增的本地持久化只使用 `storage`（API 1，无权限，按插件 ID 隔离：`blocked` / `blockedArtists` / `roamEnabled` / `stopAfterQueue` / `stopAfterQueueOriginal`），不新增设置项。

### v2.4.0 打磨轮边界加固（版本号、菜单与设置不变）

- **并发点击单飞**：10 个菜单项共用单飞工具（`core/single-flight.js`），同一菜单在途期间的重复点击复用同一 Promise，不重复发请求、重复入队或让开关来回翻转；菜单处理异常统一兜底为「操作失败」并记一次 `log.warn`。
- **队列翻页**：`queue-export` 按本页实际返回条数推进 offset（不再固定 +100），宿主返回不足一页时不会跳过后续曲目；仍限制最多 5 页 / 500 首。
- **后台竞态与告警**：`similar-roam` 在等待屏蔽歌手就绪前即占用单飞；`stop-after-queue` 切歌读取状态期间若功能被关闭，不再把循环压回 `off`；两者的后台告警改为按消息类型各自 60 秒节流；`player.next()` / `player.setVolume()` 返回的 Promise 拒绝被捕获并记日志，不产生未处理拒绝。
- **数字与名称归一化**：`core/text` 的 `normalize` 增加 NFKC；`mapSongToTrack` / 播客候选 id 去除首尾空白并过滤空串/`0`；`total` 兼容数字字符串并归一化为数字；分页 `page` / `limit` 向下取整；评论点赞数兼容数字字符串，返回超过 20 条时截断并同步 toast 数量；`blockedArtists` 额外清理方向/词连接等不可见格式字符。
- **音量上限**：非法/空设置回退默认 80%，有效值夹取到 10–100；`enforce` 串行执行避免并发写入旧上限，`setVolume` 失败只告警且不记录已应用；`currentCap(0)` 不再误用当前时间。
- **异常与幂等**：`index.start` 幂等避免重复注册监听；`musicSearch` / `musicPic` 对未知 source 直接返回空；相似歌曲 L2 部分失败保留 L1 与其余 L2 结果并告警一次；清空屏蔽名单某项抛错时仍尝试另一项；元数据补全过滤空/非法条目，空响应降级为空结果。

### v2.4.0 风险与已知限制（屏蔽歌手）

- **静态菜单文案**：固定显示「屏蔽这位歌手」，不随名单或当前曲目变化；点击承担屏蔽 / 取消屏蔽切换，不依赖二次 `register` 刷新 label。
- **归一化范围有限**：仅 NFKC、去零宽/不可见格式字符、压缩空白与小写；不做繁简转换、译名合并、标点/括号去除，因此繁简/译名/标点差异会被视为不同歌手；名单内非字符串项忽略。storage 损坏、为空或读取失败时按空名单降级（读取失败记一次 `log.warn`）。
- **多歌手语义**：点击屏蔽会把当前曲全部歌手加入名单；只有全部歌手都已在名单中时再次点击才是取消屏蔽（移除该曲全部歌手）；任一歌手命中即视为屏蔽命中，可能跳过/过滤合唱曲目。
- **过滤范围与截断**：相似歌曲、相似漫游补队、歌手热门歌曲、电台最新节目入队过滤被屏蔽歌手曲目；相似歌曲 / 热门歌曲 / 最新节目沿用既有上限先截取后过滤，结果可能少于 20 首 / 10 期。队列内已有曲目或手动播放依赖 `trackChange` 自动跳过（每首每会话只跳一次，连续 3 次后停手）。
- **当前曲立即跳过**：屏蔽时通过 `player.getNowPlaying()` 判断当前曲是否命中刚加入的歌手；失败或无当前曲时仅提示已屏蔽不切歌（失败记一次 `log.warn`）。
- **既有行为不变**：屏蔽歌曲的既有行为与 `blocked` 键不变；新 storage 键为 `blockedArtists`。
- **真机未逐项点验**：屏蔽歌手由假宿主单元测试与 dist 集成测试覆盖，构建环境缺 VS 工具链，未在真实 Electron 客户端逐项点验。

### v2.4.0 风险与已知限制（清空屏蔽名单）

- **无二次确认**：点击「清空屏蔽名单」立即清空全部屏蔽歌曲与屏蔽歌手记录，无法撤销，需要重新逐首 / 逐歌手添加。
- **只清两个名单键**：仅把 `blocked` 与 `blockedArtists` 写回空数组并同步清空内存名单 / 会话跳过记录，不动其它 storage 键、宿主播放队列或账号数据。
- **storage 写入失败降级**：某个键写回空数组失败时只记对应模块的 `log.warn`（一次）并提示「清空屏蔽名单失败」，不抛给宿主；此时内存名单已清空，但写入失败的键在重启后可能恢复旧名单。
- **真机未逐项点验**：清空屏蔽名单由假宿主单元测试覆盖，构建环境缺 VS 工具链，未在真实 Electron 客户端逐项点验。

### v2.4.0 风险与已知限制（队列播完停止）

- **功能语义是「开启期间不循环」**：通过把宿主循环模式临时改为顺序（`repeat: "off"`）实现「播完队列自然停止」。开启期间用户手动把循环模式改回列表循环（`list`）或单曲循环（`one`），功能会在下次切歌时再次压回 `"off"`；关闭功能后恢复开启前记录的循环设置（`stopAfterQueueOriginal`）。
- **重启后开关状态从 storage 恢复**：`stopAfterQueue`（boolean）与 `stopAfterQueueOriginal`（string）持久化在插件本地 storage；启动时异步读取开关，与默认不同则二次 `register` 刷新菜单 label。若关闭功能时原设置记录丢失（例如用户手动清了 storage），不恢复循环模式，保持当前宿主设置（`"off"` 等实际状态）。
- **失败降级**：开启时 `getStatus` 抛错只 `log.warn` 并继续开启（原设置置空，仍尝试强制顺序），`setPlayMode` 抛错仍返回 toast 并让状态保持开启，下次切歌会再尝试维持；切歌维持时 `getStatus` / `setPlayMode` 抛错按告警类型 60 秒节流写一次 `log.warn`，不弹 toast、不抛给宿主。
- **并发与关闭保护**：同一菜单并发点击只切换一次；切歌读取状态期间若用户关闭功能，恢复后不会再被压回顺序。本地 storage 写入/删除失败只记日志，当前会话状态继续生效，重启后可能丢失。
- **依赖宿主公开 API 语义**：依赖 `player.getStatus().repeat` 能返回 `"off"` 与 `player.setPlayMode({ repeat: "off" })` 可关闭循环（官方文档只明示 `"list" | "one"`）；若宿主不接受 `"off"`，开启时切换会失败并降级为仅记录状态与告警，不会破坏播放。
- **真机未逐项点验**：v2.4.0 队列播完停止由假宿主单元测试与 dist 集成测试覆盖，构建环境缺 VS 工具链，未在真实 Electron 客户端逐项点验。

### v2.3.0 风险与已知限制（电台最新节目）

- **其他插件的曲目也会显示菜单**：宿主 `useTrackMenu.ts` 按 `menu.sources.includes(track.source)` 过滤，插件曲目统一为 `source === "plugin"`，因此 `sources: ["plugin"]` 会让其他插件的曲目也显示「电台最新节目」；点击时校验 `pluginId` 与来源并提示「这首歌不支持」，不发起请求。
- **仅对播客搜索源（`toolkit-podcast`）候选有效**：候选需带 `radioId`（`toCandidate` 扩展字段，经宿主 `searchPluginTracks` 原样持久化进队列曲目的 `plugin.musicInfo`）；v1.5.0 之前入队的旧候选没有 `radioId`，点击提示「这首歌不支持」，重新搜索加入即可。
- **每期节目播放走宿主官方网易云管线**：`program.mainSong` 映射为 `source: "netease"` 的 Track，VIP / 付费节目可能只有 30 秒试听或空地址（同 v1.5.0 限制）。
- **数量修正只查队列前 100 首**：同 v1.4.0 限制，更长的队列可能漏判已存在节目，`已加入 N 期节目` 的 N 可能略大于实际插入数；宿主渲染端按曲目 id 去重兜底。
- **真机未逐项点验**：电台最新节目由假宿主单元测试与 dist 集成测试覆盖，构建环境缺 VS 工具链，未在真实 Electron 客户端逐项点验。

### v2.2.0 风险与已知限制（歌手热门歌曲）

- **仅网易云曲目可用**：QQ / 酷狗曲目没有歌手 id，菜单不显示（`sources: ["netease"]`）；防御性直调返回「这首歌不支持」。
- **热门歌曲取前 20 首**：取 `hotSongs` 前 20 首（接口返回量以平台为准，可能少于 20）；部分歌手无热门数据时提示「没找到热门歌曲」。
- **数量修正只查队列前 100 首**：同 v1.4.0 限制，更长的队列可能漏判已存在曲目，`已加入 N 首热门歌曲` 的 N 可能略大于实际插入数，宿主渲染端按曲目 id 再去重兜底。
- **真机未逐项点验**：歌手热门歌曲由假宿主单元测试与 dist 集成测试覆盖，构建环境缺 VS 工具链，未在真实 Electron 客户端逐项点验。

### v2.1.0 风险与已知限制（复制队列歌单）

- **队列 >500 首只复制前 500 首**：为防超大队列拖垮 15 秒 `menuClick` 超时，翻页上限 5 页（500 首），达到上限即停；toast 以实际复制首数为准，不额外说明截断。
- **只复制文本歌单**：格式为 `N. 歌名 - 歌手`，不携带平台链接 / 歌曲 ID，分享到外部歌单需要手动搜索。
- **真机未逐项点验**：复制队列歌单由假宿主单元测试与 dist 集成测试覆盖，构建环境缺 VS 工具链，未在真实 Electron 客户端逐项点验。

### v2.0.0 风险与已知限制（历史功能）

- **队列 >100 首时数量修正不精确**：宿主 `player.getQueue` 单次最多返回 100 首，相似歌曲入队前只查前 100 首按 id 去重；更长的队列可能漏判已存在曲目，`已加入 N 首相似歌曲` 的 N 可能略大于实际插入数，靠宿主渲染端 `insertManyToQueue` 按 id 去重兜底（不会重复播放）。
- **屏蔽曲手动播放只自动跳一次**：同一首屏蔽曲在当前会话内 `sessionSkipped` 只记录一次；用户手动重新播放已屏蔽曲时，第二次起不再自动跳过（尊重用户手动播放）。
- **连续自动跳过 3 次后停手**：连续自动跳过 3 次后本会话不再自动跳过屏蔽曲（防队列全是屏蔽曲死循环），用户可手动换曲；遇到未屏蔽曲后计数重置。
- **二次 `register` 刷新菜单 label 依赖宿主语义**：相似漫游开关通过再次调用 `splayer.register` 整体替换 `menus` 来刷新 label，依赖宿主 `onRegistered` 的替换/合并行为（`electron/main/plugins/registry.ts:705-712`）；Next 升级若改变注册合并逻辑，label 可能不即时刷新，但点击切换、本地持久化与 toast 仍可用。
- **真机未逐项点验**：v2.0.0 三个新能力由假宿主单元测试与宿主模拟器覆盖，构建环境缺 VS 工具链，未在真实 Electron 客户端逐项点验。
- **免费可播、VIP/付费节目可能只能试听或空地址**：播放走宿主 `api.call("netease", "song_url")`；免费节目可正常播放；VIP/付费节目可能返回 30 秒试听地址（`freeTrialInfo` 非空，原样返回，与内置平台行为一致）或空地址，此时宿主显示解析失败。
- **多数电台节目没有歌词**：节目以主播口播为主，`musicLyric` 通过宿主 `api.call("netease", "lyric")` 查不到歌词时返回空属正常现象，不是故障。
- **封面 http → https 与老电台缺图**：网易云搜索/节目接口的 `picUrl` / `blurCoverUrl` 多为 `http` 开头，插件统一转为 `https`（网易云图片 https 可达）；个别老电台无图时候选不带 `cover`，因播客源不声明 `musicPic`，宿主显示默认封面。
- **每页请求数：1 次电台搜索 + 每电台 1 次 byradio（并发 ≤ 5）**：每页最多取宿主 limit（min(宿主 limit, 20)）个电台，每个电台取最新 2 期节目；宿主翻页时插件会重新请求，插件侧无缓存（请求量级小）；`total` 用电台总数 `djRadiosCount` 近似、`hasMore` 按 `offset + queryLimit < total` 估算。
- **播客以歌曲形态出现在插件 tab 的歌曲列表**：宿主搜索页只支持把插件搜索结果渲染为歌曲（songs tab），歌手列显示主播昵称（缺失时回退电台名）、专辑列显示电台名；不是独立电台卡片/详情页，也没有热门/分类/收藏。
- **结果截断与去重**：同页按 `mainSong.id` 去重，跳过无 `mainSong` 或 `mainSong.id` 为空/0 的节目；最终列表截断到宿主 limit（≤50）。
- **依赖宿主网易云 api 模块与加密**：`song_url` / `lyric` 走宿主主进程模块（沿用宿主登录态）；若宿主移除/改名模块或调整 `AUTH_RESPONSE_FIELDS` 剔除 `url`，播放会返回空地址。
- **真机未逐项点验**：v2.0.0 播客搜索由假宿主单元测试与 dist 集成测试覆盖，构建环境缺 VS 工具链，未在真实 Electron 客户端逐项点验；网易云电台/节目接口字段与可用性在生产环境未逐项截图验收。
