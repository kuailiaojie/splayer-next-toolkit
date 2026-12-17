# 任务：为 SPlayer Next 做一个综合性增强插件

用户原话：“我希望你来做一个稍微复杂点儿的综合性扩展然后来提升一下这个 nex 版本，尤其是这个版本缺少了不少原先版本的功能”。

## 目标

交付一个可本地导入的单文件 SPlayer Next 插件（`dist/*.js`），在一个插件里组合多项实用增强，优先补齐旧版 SPlayer 有、Next 版缺失的功能。代码要有模块结构（`src/` 下分模块，构建或简单拼接成单文件），不要写成一大坨。

## 已知约束（来自官方插件文档）

- 插件是单个 JS 脚本，头部用 JSDoc 声明 `@name @id @version @description @author @apiLevel @grant`。
- 当前宿主 API 级别为 5。`@apiLevel` 写所用方法要求的最低级别。
- 权限用 `@grant` 声明：`network`（request、music.searchOnline）、`control`（播放控制与状态查询；`player.on` 监听不需要权限）、`ui`（歌曲菜单、notify）、`library`（music.searchLibrary）、`api`（api.call，用应用当前登录态）。只申请用到的。
- 能力：`splayer.register({ sources, events, controls, settings, menus })`；`splayer.on(action, handler)` 处理 `musicUrl/musicSearch/musicLyric/musicPic/musicComment`；`splayer.player.on(event)` 订阅播放事件；设置项类型 `switch/number/text/select`，`splayer.getSetting`、`splayer.onSettingChange`；`splayer.storage.get/set/remove/keys`；`splayer.request`、`splayer.notify`、`splayer.log`、`splayer.utils`。
- 音源 source key：`wy`（netease）、`tx`（qqmusic）、`kg`（kugou）。

## 文档

`docs/llms-full.part-a.txt` 和 `docs/llms-full.part-b.txt` 是官方 `https://splayer-next.imsyy.top/llms-full.txt` 的两段（下载不稳定被截断，两段有重叠）。先读这两份；缺的部分再按分段续传重新抓取（Range 请求，一次几十 KB，多试几次）。以官方文档为准，不要猜 API 名。

## 需要你完成

1. 读文档，列出 Next 版插件 API 实际能做到的增强项；再对照旧版 SPlayer 的功能，找出 API 做不到的，明确写进 README 的“宿主限制”一节。
2. 选 4~6 个彼此独立、日常真用得上的功能做进一个插件，每个功能一个设置开关。候选（自行取舍，可加更好的）：
   - 睡眠定时：倒计时或当前曲目播完后暂停，最后 N 秒音量渐出，暂停后恢复原音量。
   - 歌曲菜单动作：复制歌名/歌手、复制“歌名 - 歌手”、打开对应平台页面。
   - 播放记录：本地记录播放历史（storage），提供菜单查看最近播放。
   - 歌词补全：为内置来源在歌词缺失时通过 `musicSearch + musicLyric` 补歌词/翻译。
   - 封面补全：为没有封面的曲目补封面（`musicPic`）。
   - 音量上限/夜间模式：按时间段限制最大音量。
3. 代码放 `src/`，按功能分模块；提供 `npm run build`（无依赖或极少依赖的 Node 脚本）产出 `dist/splayer-next-toolkit.user.js`。
4. 写 `test/`：用 Node 内置 `node:test` 写一个假的 `splayer` 宿主对象，对每个功能模块做单元测试，`npm test` 全绿。
5. 写 `README.md`：功能列表、安装方式（设置 → 插件管理 → 本地导入）、每项设置说明、宿主限制、提交到 SPlayer-Dev/plugins 市场的步骤。
6. 用 `node --check` 检查 dist 产物；不要提交到任何远端仓库，不要开 Issue/PR，不要发布。

## 交付

- 仓库路径、构建与测试命令及结果。
- dist 文件的绝对路径。
- 功能清单、宿主限制、你做的取舍和未完成项。
- 不要安装 SPlayer 应用做真机验证；说明这一点，给出用户手动验证的步骤。
