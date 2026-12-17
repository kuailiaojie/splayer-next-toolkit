# SPlayer Next 相比旧版缺失的重要功能：差距分析与可做性

> 范围：只列用户日常能感知的功能（定时、歌曲菜单、歌词、封面、评论、快捷操作、播放体验），不列纯内部差异（构建系统、Vue 版本、PWA 等）。
> 判定依据：Next 官方插件文档（`docs/llms-full.txt`）与宿主源码 `electron/main/plugins/`（loader / host / registry / playbackBridge）及 `electron/main/apis/`（平台接口模块清单），旧版功能列表取自 imsyy/SPlayer 仓库 README（dev 分支）。
> 结论分三档：**能做**（插件 API 直接可做）、**做不到**（卡在宿主能力，附一句话 issue 描述）、**不用做**（Next 已有等价实现或可由设置替代）。

---

## 一、高影响且插件 API 能做

按「用户体验影响 ÷ 实现成本」排序。前两项已做进 v1.1.0，其余列入 README「后续计划」。

| 功能 | 旧版有什么 / Next 缺什么 | 用到的宿主方法 | API 级别 / 权限 | 状态 |
|------|------------------------|--------------|---------------|------|
| **定时关闭一键化** | 旧版播放栏有「定时关闭」按钮弹时间选择；Next 没有睡眠定时 | `register.menus` / `on("menuClick")`、`player.pause`、`player.setVolume`、`player.getStatus`、`notify`、`storage` | 2 / 4，`ui` `control` | **v1.1.0 已做**：收起 3 条（一键 / 播完当前 / 更多时长展开），记住上次时长，到点前 1 分钟提醒，最后 N 秒渐出 |
| **歌曲菜单快捷动作** | 旧版右键有复制歌名 / 歌手、分享等；Next 菜单不可自定义 | `register.menus` / `on("menuClick")`，返回 `copyText` / `openUrl` / `toast` | 2，`ui` | **v1.1.0 已做**：复制歌名-歌手、复制歌曲链接（含平台地址）、在浏览器中打开 |
| **复制热门评论** | 旧版有评论区（固定弹窗）；Next 评论弹窗尺寸固定且不能全屏，想摘录评论只能手动选中 | `api.call("netease"\|"qqmusic"\|"kugou", <comment endpoint>, params)` | 4，`api` | **v1.1.0 已做**：菜单「复制热门评论」只读取 ≤ 20 条并复制为文本 |
| **复制歌词 / 复制当前歌词行** | 旧版歌词页可选中复制；Next 桌面歌词 / 歌词页不便整段复制 | `player.on("lyricChange")`（`{ lines: LyricLine[] }`，含 `translatedLyric` / `romanLyric`）、`player.on("lineChange")`（当前行 `index`），菜单返回 `copyText` | 2，`ui` | 可做，成本很低（一个事件缓存 + 一个菜单项）。建议菜单「复制歌词」「复制当前句」，歌词行用 `line.words.map(w => w.word).join("")` 拼接，可选带翻译 |
| **「我喜欢」/ 取消喜欢当前歌曲** | 旧版有红心按钮；Next 有但藏在歌曲页 | `api.call(platform, "like"\|"song_like", { id, like: true\|false })`（网易云模块 `like.ts` / `song_like.ts`，QQ / 酷狗同类端点在各自 modules 下） | 4，`api` | 可做。需要先确认 QQ / 酷狗的端点名与参数（宿主仓库 `electron/main/apis/qqmusic/modules`），建议加菜单项「喜欢这首歌 / 取消喜欢」并 toast 结果；写操作前应在 README 明确说明会改动账号数据 |
| **把最近播放重新加入队列** | 旧版「最近播放」列表可一键播放；Next 本地历史不对插件开放 | `player.addToQueue(tracks, "next"\|"end")`（API 4，1–50 首完整 Track），Track 从插件自己记录的播放记录里取（需保留完整 Track 对象而不是精简字段） | 4，`control` | 可做，成本中等：播放记录目前只存精简字段，要改为存完整 Track（注意 `storage` 体积，建议保留 50 条完整 + 100 条精简） |
| **私人 FM / 每日推荐 一键播放** | 旧版有私人 FM、每日推荐入口；Next 没有直达入口 | `api.call("netease", "personal_fm", { limit })`、`api.call("netease", "recommend_songs")` / `recommend_resource`，再 `player.playTrack(track)` 或 `addToQueue` | 4，`api` `control` | 可做但要注意：返回的是平台原始歌曲对象，需确认与宿主 Track 结构的映射（宿主 `search.ts` 返回的是已转换的 Track，建议先用 `music.searchOnline` 核对字段）。菜单「播放私人 FM」会直接切换当前播放，属于高打扰操作，建议放在「更多 ▸」展开里 |
| **歌曲 Wiki / 百科信息** | 旧版有歌曲详情页；Next 无 | `api.call("netease", "song_wiki_info", { id })`，返回文本后 `copyText` 或 `openUrl` 到平台页面 | 4，`api` | 可做但体验有限：只能复制文本，不能渲染页面。优先级低于上面几项 |
| **音量渐入 / 渐出** | 旧版有「音乐渐入渐出」；Next 设置里有 fades 但只是切歌交叉淡入 | `player.setVolume`、`player.on("trackChange"\|"playStateChange")` | 2 / 4，`control` | **v1.1.0 已做渐入**（切歌 / 恢复播放 600ms 从 0 升到当前音量，默认关）。暂停前淡出宿主没有「暂停前」钩子做不到 |

---

## 二、高影响但插件 API 做不到

每条写清卡在哪个宿主能力，并给出向宿主提 issue 的一句话描述。

| 功能 | 卡在哪 | 向宿主提 issue 的一句话 |
|------|-------|----------------------|
| **评论全屏** | 宿主评论界面是固定尺寸的 `SDialog`（`src/components/modals/MusicCommentsDialog.vue`：`width="min(860px, 92vw)" height="min(720px, 84vh)"`），插件 API 没有打开 / 调整宿主 UI 的任何方法，`menuClick` 只能返回 toast / openUrl / copyText | 建议评论弹窗支持最大化 / 全屏（双击标题栏或加一个按钮），并记住尺寸 |
| **下载歌曲 / 批量下载** | 插件运行在 `node:vm` 沙箱，没有文件系统与 Electron API；宿主也没有「下载到本地」的方法。`api.call("netease", "song_download_url")` 能拿到下载地址，但只能复制链接让用户自己去浏览器下载 | 希望提供 `splayer.player.download(track, { quality })` 或 `splayer.download(url, filename)`，让插件能把歌曲保存到用户选择的目录 |
| **扫码 / 手机号登录、每日签到** | 宿主有 `login_qr_create` / `login_qr_check` / `login_qr_key` / `login_cellphone` 等端点，但扫码登录需要把二维码图片显示给用户并轮询，插件没有任何渲染能力；签到（`daily_signin`）端点在宿主 apis 里**不存在**（已核对 netease/modules 列表），无法调用 | 希望插件 API 能弹出系统对话框（图片 / 确认 / 输入），或至少提供 `splayer.ui.showImage(base64)`，这样扫码登录、验证码等交互才可能由插件完成 |
| **歌单管理（新建 / 收藏 / 编辑歌单）** | `api.call` 能做写操作（`playlist_create` / `playlist_subscribe` / `playlist_tracks` 等都在），但需要用户输入歌单名、从列表里选择，插件没有输入框 / 列表选择 UI | 同上：需要 `splayer.ui.prompt(text)` / `splayer.ui.select(options)` 这类最小交互能力 |
| **云盘上传 / 纠正 / 删除** | 上传需要读取本地文件（无文件系统）；纠正 / 删除需要列表选择 UI | 同上，另外上传需要 `splayer.fs.pickFile()` |
| **桌面歌词样式 / 全屏播放页 / 主题色** | 属于应用 UI 设置，不开放给插件；旧版的封面主题色自适应、Light/Dark 切换在 Next 里是应用自身设置 | 不需要提 issue，Next 已有对应设置（见第三档） |
| **Last.fm Scrobble** | 需要用户的 Last.fm 账号授权与 API 密钥；插件可以用 `request` 调 Last.fm API，但 OAuth 流程与密钥保管超出「零配置」范围，且 Next 可能自己会做 | 希望宿主内置 Last.fm Scrobble（设置里填账号即可），与旧版对齐 |
| **修改歌词来源优先级 / 强制用插件歌词** | 歌词匹配顺序由宿主控制，插件只在宿主自身来源失败后被调用，且候选还要经宿主 `pickBestCandidate` 二次筛选 | 希望设置里能调整「插件歌词源」相对内置源的顺序，或允许某首曲目标记为「优先用插件源」 |
| **为已有封面的曲目换更高清封面** | 文档明确：封面回退只对没有封面的曲目生效 | 希望增加「右键 → 重新匹配封面」菜单，让有封面但模糊的曲目也能走插件补全 |
| **单曲「播完」瞬间暂停（不漏下一首开头）** | 宿主 `playStateChange` 只在状态变化时发出，自然播完切下一首时不会先发 `ended`；插件只能在 `trackChange` 到达时暂停，会有一瞬下一首开头 | 希望 `trackChange` 之前能收到一个 `trackEnding` / `ended` 事件（提前约 1 秒），用于定时关闭 / 交叉淡出 |

---

## 三、旧版有但 Next 已有等价实现或可由设置替代（不做）

| 功能 | Next 在哪里设置 / 怎么用 |
|------|------------------------|
| 逐字歌词、歌词翻译、歌词音译 | 内置支持 LRC / QRC / YRC / TTML，含逐字高亮、翻译、音译；**设置 → 歌词** |
| 歌词来源偏好、QM 歌词优先级 | **设置 → 歌词 → 来源偏好**，可调顺序与格式偏好 |
| 高质量逐字歌词（AMLL TTML DB） | **设置 → 歌词 → 在线 TTML 歌词（Beta）** |
| 本地歌词库 | **设置 → 歌词 → 歌词扩展 → 本地歌词库（Beta）**，支持 ttml / lrc / lys / ass / srt |
| 桌面歌词窗口、灵动岛、任务栏歌词 | 内置三种歌词窗口，播放器 / 托盘菜单可切换，样式各自独立配置 |
| 封面主题色自适应、Light / Dark / Auto | Next 应用自身设置 |
| 切歌渐入渐出（交叉淡入） | **设置 → 播放 → fades**（v1.1.0 的「切歌时音量渐入」是另一种：从 0 升到当前音量，二者可同时开） |
| 响度均衡、均衡器、变速变调 | **设置 → 播放** |
| 全局快捷键 | **设置 → 快捷键**（Windows / Linux / macOS 系统级） |
| 系统媒体控制（SMTC / MPRIS / Now Playing）、Discord 状态 | 内置，**设置 → 系统集成** |
| 本地音乐库扫描、标签编辑、封面修改 | 内置，**设置 → 本地音乐**，元数据编辑器可改标签与封面 |
| Subsonic / Navidrome / Jellyfin / Emby 流媒体 | 内置，**设置 → 流媒体**，支持多服务器 |
| MV / 视频播放 | Next 定位为音乐播放器，未提供；属于产品方向差异，不建议插件做 |
| 移动端 / PWA | Next 是桌面应用，不做 |
| 搜索 / 队列 / 随机 / 单曲循环 / 拖动排序 | 内置 |
| 扫码登录 / 手机号登录 | Next 应用自身已支持登录（插件做不到的是「用插件去登录」，见第二档） |

---

## 四、结论与取舍

1. **已做进 v1.1.0 的「能做」项**：定时关闭一键化、歌曲菜单快捷动作、复制热门评论、音量渐入。
2. **建议下一版补的「能做」项（按性价比）**：
   - 复制歌词 / 复制当前句（成本最低，`lyricChange` + 菜单，约 60 行）
   - 「我喜欢」当前歌曲（一次 `api.call`，需先核对 QQ / 酷狗端点参数，README 要写明会改账号数据）
   - 最近播放重新加入队列（需要把播放记录改为存完整 Track）
   - 私人 FM / 每日推荐一键播放（要先核对平台歌曲对象到 Track 的映射）
3. **要向宿主提的 issue（按用户呼声）**：评论弹窗可最大化、下载 API、最小交互 UI（prompt / select / showImage）、`trackEnding` 事件、插件歌词源顺序可配置。
4. **刻意不做**：下载（只能给链接）、需要输入 / 选择 UI 的写操作（歌单管理、云盘）、Last.fm（需要密钥与授权流程）、MV / 移动端（产品方向不同）。
