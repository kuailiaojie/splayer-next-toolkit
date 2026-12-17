"use strict";

/**
 * Track 对象（见官方 /types.md）的纯函数工具：格式化、识别平台、生成页面链接。
 * 不依赖 splayer，便于单测。
 */
const { PLATFORM_URL } = require("./constants");

/** 把毫秒向上取整为分钟；0 返回 0，其余至少 1 */
function msToMinutes(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.max(1, Math.round(ms / 60000));
}

/** 艺人名用 " / " 连接；无艺人时返回空串 */
function artistsText(track) {
  if (!track || !Array.isArray(track.artists)) return "";
  return track.artists
    .map(function (a) { return a && a.name; })
    .filter(Boolean)
    .join(" / ");
}

/** "歌名 - 歌手"，任一缺失时只返回存在的一方 */
function titleArtistsText(track) {
  if (!track) return "";
  const title = track.title || "";
  const artists = artistsText(track);
  if (title && artists) return title + " - " + artists;
  return title || artists;
}

/** 歌曲所在平台页面 URL；非内置平台或无 ID 时返回 null */
function platformUrl(track) {
  if (!track || !track.id) return null;
  const template = PLATFORM_URL[track.source];
  if (!template) return null;
  return template.replace("{id}", encodeURIComponent(String(track.id)));
}

/** 判断曲目是否内置在线平台（netease/qqmusic/kugou） */
function isBuiltInOnline(track) {
  return !!track && Object.prototype.hasOwnProperty.call(PLATFORM_URL, track.source);
}

/** 曲目标识串：用于区分真正切歌与宿主重发的“当前曲目快照” */
function trackKey(track) {
  if (!track) return "";
  const artists = Array.isArray(track.artists)
    ? track.artists.map(function (a) { return (a && a.name) || ""; }).join("\u0001")
    : "";
  const id = track.id === undefined || track.id === null ? "" : String(track.id);
  return [track.source || "", id, track.title || "", artists].join("\u0000");
}

module.exports = { msToMinutes, artistsText, titleArtistsText, platformUrl, isBuiltInOnline, trackKey };
