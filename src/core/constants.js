"use strict";

/**
 * 插件常量：ID、版本、存储键、设置键、菜单 ID。
 * 所有功能模块共用，避免各自硬编码字符串。
 */
const PLUGIN_ID = "kxin.splayer-next-toolkit";
const PLUGIN_VERSION = "1.1.0";

/** 宿主 API 级别：取所有功能所用方法与字段的最低要求。
 *  getStatus / notify / api.call 需 4；musicSearch 候选的 cover 字段与 total / hasMore 需 5，故为 5。 */
const API_LEVEL = 5;

/** 设置键（设置页保持 12 项以内；预设列表 / 渐入时长等默认值合理的不暴露） */
const SETTING = Object.freeze({
  sleepMenuEnabled: "sleepMenuEnabled",
  sleepMinutes: "sleepMinutes",
  sleepFadeSeconds: "sleepFadeSeconds",

  historyEnabled: "historyEnabled",
  historyLimit: "historyLimit",

  lyricEnabled: "lyricEnabled",
  coverEnabled: "coverEnabled",

  fadeInEnabled: "fadeInEnabled",

  volumeEnabled: "volumeEnabled",
  volumeMax: "volumeMax",
  volumeNightEnabled: "volumeNightEnabled",
  volumeNightRange: "volumeNightRange",
});

/** 存储键 */
const STORAGE = Object.freeze({
  history: "playHistory",
  sleepState: "sleepState",
  sleepLastMinutes: "sleepLastMinutes",
});

/** 内置平台展示名与歌曲页面 URL 模板 */
const PLATFORM_NAME = Object.freeze({
  netease: "网易云音乐",
  qqmusic: "QQ 音乐",
  kugou: "酷狗音乐",
});

const PLATFORM_URL = Object.freeze({
  netease: "https://music.163.com/song?id={id}",
  qqmusic: "https://y.qq.com/n/ryqq/songDetail/{id}",
  kugou: "https://www.kugou.com/song/#hash={id}",
});

/** 菜单 ID */
const MENU = Object.freeze({
  copyTitleArtists: "copyTitleArtists",
  copyLink: "copyLink",
  openPlatform: "openPlatform",
  commentCopyHot: "commentCopyHot",

  /** 定时关闭 */
  sleepStart: "sleepStart",
  sleepPresetPrefix: "sleepPreset",
  sleepMore: "sleepMore",
  sleepCollapse: "sleepCollapse",
  sleepTrackEnd: "sleepTrackEnd",
  sleepCancel: "sleepCancel",

  /** 歌词 */
  lyricMore: "lyricMore",
  copyLyric: "copyLyric",
  copyLyricLine: "copyLyricLine",
  lyricCollapse: "lyricCollapse",

  /** 最近播放 */
  historyMore: "historyMore",
  copyHistory: "copyHistory",
  clearHistory: "clearHistory",
  historyCollapse: "historyCollapse",
});

module.exports = {
  PLUGIN_ID,
  PLUGIN_VERSION,
  API_LEVEL,
  SETTING,
  STORAGE,
  PLATFORM_NAME,
  PLATFORM_URL,
  MENU,
};
