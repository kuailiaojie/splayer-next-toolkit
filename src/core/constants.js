"use strict";

/**
 * 插件常量：ID、存储键、设置键。
 * 所有功能模块共用，避免各自硬编码字符串。
 */
const PLUGIN_ID = "kxin.splayer-next-toolkit";
const PLUGIN_VERSION = "1.0.0";

/** 宿主 API 级别：取所有功能所用方法的最低要求（getStatus/notify 为 4）。 */
const API_LEVEL = 4;

/** 设置键 */
const SETTING = Object.freeze({
  sleepEnabled: "sleepEnabled",
  sleepMode: "sleepMode",
  sleepMinutes: "sleepMinutes",
  sleepFadeSeconds: "sleepFadeSeconds",

  menuEnabled: "menuEnabled",

  historyEnabled: "historyEnabled",
  historyLimit: "historyLimit",

  lyricEnabled: "lyricEnabled",
  lyricProvider: "lyricProvider",

  coverEnabled: "coverEnabled",

  volumeEnabled: "volumeEnabled",
  volumeMax: "volumeMax",
  volumeNightEnabled: "volumeNightEnabled",
  volumeNightMax: "volumeNightMax",
  volumeNightStart: "volumeNightStart",
  volumeNightEnd: "volumeNightEnd",
});

/** 存储键 */
const STORAGE = Object.freeze({
  history: "playHistory",
  sleepState: "sleepState",
  volumeSaved: "volumeSaved",
});

/** 内置平台 → 菜单中打开的歌曲页面 URL 模板 */
const PLATFORM_URL = Object.freeze({
  netease: "https://music.163.com/song?id={id}",
  qqmusic: "https://y.qq.com/n/ryqq/songDetail/{id}",
  kugou: "https://www.kugou.com/song/#hash={id}",
});

/** 菜单 ID */
const MENU = Object.freeze({
  copyTitle: "copyTitle",
  copyArtists: "copyArtists",
  copyTitleArtists: "copyTitleArtists",
  openPlatform: "openPlatform",
  copyHistory: "copyHistory",
  clearHistory: "clearHistory",
  startSleep: "startSleep",
  cancelSleep: "cancelSleep",
});

module.exports = {
  PLUGIN_ID,
  PLUGIN_VERSION,
  API_LEVEL,
  SETTING,
  STORAGE,
  PLATFORM_URL,
  MENU,
};
