"use strict";

/**
 * SPlayer Next Toolkit 入口：组装各功能模块、声明设置、注册能力并分发事件。
 * 本文件由 scripts/build.js 与 core/、features/ 一起打包为单文件插件。
 */
const { PLUGIN_ID, PLUGIN_VERSION, API_LEVEL, SETTING } = require("./core/constants");
const { createClock } = require("./core/clock");
const { createSleepTimer } = require("./features/sleep-timer");
const { createVolumeLimiter } = require("./features/volume-limiter");
const { createVolumeFade } = require("./features/volume-fade");
const { createHistory } = require("./features/history");
const { createTrackMenu } = require("./features/track-menu");
const { createCommentTools } = require("./features/comment-tools");
const { createLyricFallback } = require("./features/lyric-fallback");
const { createCoverFallback } = require("./features/cover-fallback");
const { createLyricTools } = require("./features/lyric-tools");

/** 设置声明：保持 12 项以内，每项说明「对用户意味着什么」，不写实现细节与产品名 */
function buildSettings() {
  return [
    {
      key: SETTING.sleepMenuEnabled,
      type: "switch",
      label: "定时关闭",
      default: true,
      description: "在歌曲菜单里显示「N 分钟后关闭」等定时项；关闭后隐藏这些菜单",
    },
    {
      key: SETTING.sleepMinutes,
      type: "number",
      label: "默认关闭时长",
      default: 30,
      min: 1,
      max: 720,
      description: "菜单第一键使用的分钟数；点「更多时长」选过的时长会成为新的默认",
    },
    {
      key: SETTING.sleepFadeSeconds,
      type: "number",
      label: "关闭前音量渐淡",
      default: 10,
      min: 0,
      max: 120,
      description: "最后几秒把音量慢慢降到 0 再暂停；填 0 表示到点直接暂停",
    },

    {
      key: SETTING.historyEnabled,
      type: "switch",
      label: "播放记录",
      default: true,
      description: "自动记下最近播过的歌，可从菜单一键复制出来",
    },
    {
      key: SETTING.historyLimit,
      type: "number",
      label: "播放记录保留条数",
      default: 100,
      min: 10,
      max: 1000,
    },

    {
      key: SETTING.lyricEnabled,
      type: "switch",
      label: "歌词补全",
      default: true,
      description: "内置源找不到歌词时自动联网查找",
    },
    {
      key: SETTING.coverEnabled,
      type: "switch",
      label: "封面补全",
      default: true,
      description: "歌曲没有封面时自动联网匹配",
    },

    {
      key: SETTING.fadeInEnabled,
      type: "switch",
      label: "切歌时音量渐入",
      default: false,
      description: "每首歌开始时从无声平滑升到当前音量，避免突然响起",
    },

    {
      key: SETTING.volumeEnabled,
      type: "switch",
      label: "音量上限",
      default: false,
      description: "切歌或继续播放时，把超过上限的音量压回上限",
    },
    {
      key: SETTING.volumeMax,
      type: "number",
      label: "音量上限",
      default: 80,
      min: 10,
      max: 100,
    },
    {
      key: SETTING.volumeNightEnabled,
      type: "switch",
      label: "夜间降低音量上限",
      default: false,
      description: "夜间时段内上限自动减半",
    },
    {
      key: SETTING.volumeNightRange,
      type: "text",
      label: "夜间时段",
      default: "23:00-07:00",
      placeholder: "23:00-07:00",
      description: "格式 时:分-时:分，可以跨零点",
    },
  ];
}

/**
 * 创建插件实例。ctx 可注入假宿主与时钟，便于测试。
 * 返回各功能实例，供测试直接调用。
 */
function createToolkit(ctx) {
  const splayer = ctx.splayer;
  const clock = createClock(ctx.clock);
  const context = { splayer: splayer, clock: clock, refreshMenus: refreshMenus };

  const sleep = createSleepTimer(context);
  const limiter = createVolumeLimiter(context);
  const fade = createVolumeFade(Object.assign({}, context, { sleep: sleep, limiter: limiter }));
  const history = createHistory(context);
  const menu = createTrackMenu(context);
  const comments = createCommentTools(context);
  const lyric = createLyricFallback(context);
  const cover = createCoverFallback(context);
  const lyricTools = createLyricTools(context);

  /** 汇总菜单（顺序即用户看到的顺序）：歌曲动作 → 评论 → 定时关闭 → 浏览器打开 → 歌词 → 最近播放 */
  function buildMenus() {
    return [].concat(
      menu.menus(),
      comments.menus(),
      sleep.menus(),
      [menu.openMenu()],
      lyricTools.menus(),
      history.menus(),
    );
  }

  /** 汇总元数据扩展源 */
  function buildSources() {
    return Object.assign({}, lyric.sources(), cover.sources());
  }

  /** 唯一的 menuClick 处理器（重复注册会覆盖，所以统一分发） */
  async function onMenuClick(req) {
    const menuId = req && req.menuId;
    const track = (req && req.track) || null;
    let res = await menu.onMenuClick(menuId, track);
    if (res) return res;
    res = await menu.onOpen(menuId, track);
    if (res) return res;
    res = await comments.onMenuClick(menuId, track);
    if (res) return res;
    res = await sleep.onMenuClick(menuId);
    if (res) return res;
    res = await lyricTools.onMenuClick(menuId);
    if (res) return res;
    res = await history.onMenuClick(menuId);
    if (res) return res;
    return {};
  }

  /** 每次调用 register 后，宿主都会向已就绪插件补发一次当前播放快照
   *  （trackChange + lyricChange + playStateChange）。这里记录待消费快照数：
   *  pendingSnapshots > 0 时的 trackChange / playStateChange 都标记为快照，
   *  并在 playStateChange 到达时消费一次，避免误触发播完暂停 / 历史 / 音量渐入。 */
  let pendingSnapshots = 0;
  let started = false;

  function registerAll() {
    pendingSnapshots += 1;
    splayer.register({
      sources: buildSources(),
      events: ["trackChange", "lyricChange", "lineChange", "playStateChange"],
      controls: true,
      settings: buildSettings(),
      menus: buildMenus(),
    });
  }

  /** 菜单文案 / 展开状态变化时只重新注册 menus；宿主会补发快照，入口层按 pendingSnapshots 门控 */
  function refreshMenus() {
    if (!started) return;
    pendingSnapshots += 1;
    splayer.register({ menus: buildMenus() });
  }

  /** 设置变化：影响菜单的设置由这里同步刷新；源仍只在加载时声明一次 */
  function onSettingChange(key, value) {
    if (key === SETTING.sleepMenuEnabled || key === SETTING.sleepMinutes) {
      refreshMenus();
      if (key === SETTING.sleepMenuEnabled && value === false) sleep.onSettingChange(key, value);
      return;
    }
    switch (key) {
      case SETTING.historyEnabled:
        history.onSettingChange(value);
        break;
      case SETTING.fadeInEnabled:
        fade.onSettingChange(value);
        break;
      case SETTING.volumeEnabled:
      case SETTING.volumeMax:
      case SETTING.volumeNightEnabled:
      case SETTING.volumeNightRange:
        limiter.onSettingChange(value);
        break;
      default:
        break;
    }
  }

  function start() {
    registerAll();
    Object.keys(SETTING).forEach(function (name) {
      splayer.onSettingChange(SETTING[name], function (value) {
        onSettingChange(SETTING[name], value);
      });
    });

    splayer.player.on("trackChange", function (data) {
      const snapshot = pendingSnapshots > 0;
      sleep.onTrackChange(data, snapshot);
      limiter.onTrackChange(data, snapshot);
      fade.onTrackChange(data, snapshot);
      history.onTrackChange(data, snapshot);
    });
    splayer.player.on("playStateChange", function (data) {
      const snapshot = pendingSnapshots > 0;
      if (snapshot) pendingSnapshots = Math.max(0, pendingSnapshots - 1);
      sleep.onPlayStateChange(data, snapshot);
      limiter.onPlayStateChange(data, snapshot);
      fade.onPlayStateChange(data, snapshot);
    });
    splayer.player.on("lyricChange", function (data) {
      // 宿主补发快照时 lyricChange 的 lines 为空：不能用它清掉真实歌词
      if (pendingSnapshots > 0) return;
      lyricTools.onLyricChange(data);
    });
    splayer.player.on("lineChange", function (data) { lyricTools.onLineChange(data); });

    splayer.on("menuClick", onMenuClick);
    splayer.on("musicSearch", async function (req) {
      const source = req && req.source;
      if (source === cover.SOURCE_KEY) return cover.onMusicSearch(req);
      return lyric.onMusicSearch(req);
    });
    splayer.on("musicLyric", function (req) { return lyric.onMusicLyric(req); });
    splayer.on("musicPic", function (req) { return cover.onMusicPic(req); });

    started = true;
    sleep.restore();
    limiter.enforce();
    splayer.log.info("[toolkit] ready", PLUGIN_VERSION, "apiLevel", splayer.apiLevel);
  }

  return {
    start,
    registerAll,
    onMenuClick,
    onSettingChange,
    buildMenus,
    buildSources,
    buildSettings,
    sleep: sleep,
    limiter: limiter,
    fade: fade,
    history: history,
    menu: menu,
    comments: comments,
    lyric: lyric,
    cover: cover,
    lyricTools: lyricTools,
  };
}

module.exports = { createToolkit, buildSettings, PLUGIN_ID, PLUGIN_VERSION, API_LEVEL };
