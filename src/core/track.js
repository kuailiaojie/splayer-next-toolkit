"use strict";

/**
 * Track 对象（见官方 /types.md）的纯函数工具。
 * 不依赖 splayer，便于单测。
 */

/** 艺人名用 " / " 连接；无艺人时返回空串 */
function artistsText(track) {
  if (!track || !Array.isArray(track.artists)) return "";
  return track.artists
    .map(function (a) { return a && a.name ? String(a.name).trim() : ""; })
    .filter(Boolean)
    .join(" / ");
}

module.exports = { artistsText };
