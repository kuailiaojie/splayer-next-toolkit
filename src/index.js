"use strict";

/**
 * SPlayer Next Toolkit 入口：组装各功能模块、声明设置、注册能力并分发事件。
 * 本文件由 scripts/build.js 与 core/、features/ 一起打包为单文件插件。
 */
const { PLUGIN_ID, PLUGIN_VERSION, API_LEVEL, SETTING } = require("./core/constants");
const { createClock } = require("./core/clock");
const { createSleepTimer } = require("./features/sleep-timer");
const { createVolumeLimiter } = require("./features/volume-limiter");
const { createHistory } = require("./features/history");
const { createTrackMenu } = require("./features/track-menu");
const { createLyricFallback } = require("./features/lyric-fallback");
const { createCoverFallback } = require("./features/cover-fallback");

/** 设置声明：每个功能一个开关，附该功能的参数 */
function buildSettings() {
  return [
    { key: SETTING.sleepEnabled, type: "switch", label: "睡眠定时（用菜单启动）", default: false, description: "在歌曲右键菜单 / 播放栏更多菜单中选择“睡眠定时”后生效" },
    { key: SETTING.sleepMode, type: "select", label: "睡眠定时方式", default: "countdown", options: [ { label: "倒计时后暂停", value: "countdown" }, { label: "当前曲目播完后暂停", value: "trackEnd" } ] },
    { key: SETTING.sleepMinutes, type: "number", label: "倒计时（分钟）", default: 30, min: 1, max: 720 },
    { key: SETTING.sleepFadeSeconds, type: "number", label: "结束前音量渐出（秒）", default: 10, min: 0, max: 120 },

    { key: SETTING.menuEnabled, type: "switch", label: "歌曲菜单：复制信息 / 打开平台页面", default: true },

    { key: SETTING.historyEnabled, type: "switch", label: "记录播放历史", default: true, description: "保存在插件私有存储中，可通过菜单复制或清空" },
    { key: SETTING.historyLimit, type: "number", label: "播放历史最多保留（条）", default: 100, min: 10, max: 1000 },

    { key: SETTING.lyricEnabled, type: "switch", label: "歌词补全（LRCLIB）", default: true, description: "内置歌词源没有结果时，用歌名 / 歌手匹配在线歌词" },
    { key: SETTING.coverEnabled, type: "switch", label: "封面补全（iTunes）", default: true, description: "曲目没有封面时，用歌名 / 歌手匹配在线封面" },

    { key: SETTING.volumeEnabled, type: "switch", label: "音量上限", default: false, description: "切歌或继续播放时，把超过上限的音量压回上限" },
    { key: SETTING.volumeMax, type: "number", label: "最大音量（%）", default: 80, min: 10, max: 100 },
    { key: SETTING.volumeNightEnabled, type: "switch", label: "夜间模式", default: false },
    { key: SETTING.volumeNightMax, type: "number", label: "夜间最大音量（%）", default: 30, min: 0, max: 100 },
    { key: SETTING.volumeNightStart, type: "text", label: "夜间开始（HH:MM）", default: "23:00", placeholder: "23:00" },
    { key: SETTING.volumeNightEnd, type: "text", label: "夜间结束（HH:MM）", default: "07:00", placeholder: "07:00" },
  ];
}

/**
 * 创建插件实例。ctx 可注入假宿主与时钟，便于测试。
 * 返回各功能实例，供测试直接调用。
 */
function createToolkit(ctx) {
  const splayer = ctx.splayer;
  const clock = createClock(ctx.clock);
  const context = { splayer: splayer, clock: clock };

  const sleep = createSleepTimer(context);
  const limiter = createVolumeLimiter(context);
  const history = createHistory(context);
  const menu = createTrackMenu(context);
  const lyric = createLyricFallback(context);
  const cover = createCoverFallback(context);

  /** 汇总菜单：歌曲动作 + 睡眠定时 + 播放历史 */
  function buildMenus() {
    return [].concat(menu.menus(), sleep.menus(), history.menus());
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
    res = await sleep.onMenuClick(menuId);
    if (res) return res;
    res = await history.onMenuClick(menuId);
    if (res) return res;
    return {};
  }

  /** 每次调用 register 后，宿主都会向已就绪插件补发一次当前播放快照（trackChange + playStateChange）。
   *  这里记录待消费的快照数，让事件分发器把对应事件标记为快照，避免误当成真实切歌。 */
  let pendingSnapshots = 0;
  let inSnapshot = false;

  function registerAll() {
    pendingSnapshots += 1;
    splayer.register({
      sources: buildSources(),
      events: ["trackChange", "playStateChange"],
      controls: true,
      settings: buildSettings(),
      menus: buildMenus(),
    });
  }

  /** 设置变化：只有影响菜单项的设置（menuEnabled）才重新注册 menus。
   *  - register 的 menus 字段会整体替换，但已就绪插件每次 register 时宿主都会补发一次当前播放快照；
   *    因此其它设置变化不调用 register，避免多余快照（真实行为见宿主 registry.onRegistered）。
   *  - sources 不在这里重注册：文档说明 sources 每次脚本加载只声明一次，
   *    运行时关闭歌词 / 封面开关由各 handler 自己返回空结果。 */
  function onSettingChange(key, value) {
    if (key === SETTING.menuEnabled) {
      pendingSnapshots += 1;
      splayer.register({ menus: buildMenus() });
    }
    switch (key) {
      case SETTING.sleepEnabled: sleep.onSettingChange(value); break;
      case SETTING.historyEnabled: history.onSettingChange(value); break;
      case SETTING.volumeEnabled:
      case SETTING.volumeMax:
      case SETTING.volumeNightEnabled:
      case SETTING.volumeNightMax:
      case SETTING.volumeNightStart:
      case SETTING.volumeNightEnd:
        limiter.onSettingChange(value);
        break;
      default: break;
    }
  }

  function start() {
    registerAll();
    Object.keys(SETTING).forEach(function (name) {
      splayer.onSettingChange(SETTING[name], function (value) { onSettingChange(SETTING[name], value); });
    });

    splayer.player.on("trackChange", function (data) {
      let snapshot = false;
      if (pendingSnapshots > 0 && !inSnapshot) {
        snapshot = true;
        inSnapshot = true;
      }
      sleep.onTrackChange(data, snapshot);
      limiter.onTrackChange(data);
      history.onTrackChange(data, snapshot);
    });
    splayer.player.on("playStateChange", function (data) {
      let snapshot = false;
      if (inSnapshot) {
        snapshot = true;
        inSnapshot = false;
        pendingSnapshots = Math.max(0, pendingSnapshots - 1);
      }
      sleep.onPlayStateChange(data, snapshot);
      limiter.onPlayStateChange(data);
    });

    splayer.on("menuClick", onMenuClick);
    splayer.on("musicSearch", async function (req) {
      const source = req && req.source;
      if (source === cover.SOURCE_KEY) return cover.onMusicSearch(req);
      return lyric.onMusicSearch(req);
    });
    splayer.on("musicLyric", function (req) { return lyric.onMusicLyric(req); });
    splayer.on("musicPic", function (req) { return cover.onMusicPic(req); });

    sleep.restore();
    limiter.enforce();
    splayer.log.info("[toolkit] ready", PLUGIN_VERSION, "apiLevel", splayer.apiLevel);
  }

  return { start, registerAll, onMenuClick, onSettingChange, buildMenus, buildSources, buildSettings,
    sleep: sleep, limiter: limiter, history: history, menu: menu, lyric: lyric, cover: cover };
}

module.exports = { createToolkit, buildSettings, PLUGIN_ID, PLUGIN_VERSION, API_LEVEL };
