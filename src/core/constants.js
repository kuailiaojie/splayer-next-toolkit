"use strict";

/**
 * 插件常量：ID、版本、设置键、菜单 ID。
 * 所有功能模块共用，避免各自硬编码字符串。
 */
const PLUGIN_ID = "kxin.splayer-next-toolkit";
const PLUGIN_VERSION = "2.4.0";

/** 宿主 API 级别：musicSearch 候选的 cover 字段与 total / hasMore 需 5，故为 5 */
const API_LEVEL = 5;

/** 设置键（只保留 Next 没有的能力；默认值合理的细节不暴露为设置） */
const SETTING = Object.freeze({
  lyricEnabled: "lyricEnabled",
  coverEnabled: "coverEnabled",
  commentFullscreenEnabled: "commentFullscreenEnabled",
  volumeEnabled: "volumeEnabled",
  volumeMax: "volumeMax",
  volumeNightEnabled: "volumeNightEnabled",
  volumeNightRange: "volumeNightRange",
});

/** 菜单 ID：复制热门评论、相似歌曲、相似漫游、屏蔽歌曲、复制队列歌单、歌手热门歌曲、电台最新节目、队列播完停止、屏蔽歌手、清空屏蔽名单 */
const MENU = Object.freeze({
  commentCopyHot: "commentCopyHot",
  similarSongs: "similarSongs",
  similarRoam: "similarRoam",
  blockTrack: "blockTrack",
  copyQueue: "copyQueue",
  artistHot: "artistHot",
  podcastLatest: "podcastLatest",
  stopAfterQueue: "stopAfterQueue",
  blockArtist: "blockArtist",
  clearBlocked: "clearBlocked",
});

module.exports = {
  PLUGIN_ID,
  PLUGIN_VERSION,
  API_LEVEL,
  SETTING,
  MENU,
};
