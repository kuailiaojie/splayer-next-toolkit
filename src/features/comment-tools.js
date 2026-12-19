"use strict";

/**
 * 复制热门评论：宿主评论弹窗只能逐条看/手动选中，没有一键复制整条热门评论的能力。
 * 本模块通过官方 api.call 读取热门评论并复制为纯文本；只读、不发送评论、不改动账号数据。
 * 评论弹窗放大到接近全屏由 comment-fullscreen 模块负责。
 *
 * 用到的宿主方法：register.menus(2, ui)、on("menuClick")(2, ui)、api.call(4, api)。
 */
const { MENU } = require("../core/constants");
const { artistsText } = require("../core/track");
const { createSingleFlight } = require("../core/single-flight");

const MAX_COMMENTS = 20;
const MAX_TEXT_LENGTH = 500;

function createCommentTools(ctx) {
  const splayer = ctx.splayer;
  const single = createSingleFlight();

  function warn(message, error) {
    try {
      if (error === undefined) splayer.log.warn(message);
      else splayer.log.warn(message, error);
    } catch (_) {
      /* 忽略日志失败 */
    }
  }

  function menus() {
    return [{ id: MENU.commentCopyHot, label: "复制热门评论" }];
  }

  function platformId(track) {
    if (!track || !track.source) return "";
    if (track.source === "netease") return track.id ? String(track.id) : "";
    if (track.source === "qqmusic" || track.source === "kugou") {
      const id = track.extId || track.id;
      return id ? String(id) : "";
    }
    return "";
  }

  function requestArgs(track, id) {
    if (track.source === "netease") {
      return ["netease", "comment_hot", { id: id, type: "R_SO_4_", limit: MAX_COMMENTS, offset: 0 }];
    }
    if (track.source === "qqmusic") {
      return ["qqmusic", "comment", { id: id, type: "hot", page: 1, limit: MAX_COMMENTS }];
    }
    return ["kugou", "comment", { id: id, page: 1, limit: MAX_COMMENTS }];
  }

  function cleanText(value) {
    const text = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    return text.length > MAX_TEXT_LENGTH ? text.slice(0, MAX_TEXT_LENGTH) + "…" : text;
  }

  function asList() {
    for (let i = 0; i < arguments.length; i += 1) {
      if (Array.isArray(arguments[i])) return arguments[i];
    }
    return [];
  }

  function toLikedCount(value) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
    return null;
  }

  /** 宿主 api.call 的返回包装：netease 为 { ok, status, body }，QQ/酷狗为 { ok, data } */
  function normalizeComments(source, res) {
    if (!res || res.ok === false) return [];
    if (source === "netease") {
      const body = res.body || {};
      const list = asList(body.hotComments, body.comments, body.data && body.data.comments);
      return list.map(function (item) {
        return {
          userName: cleanText(item && item.user && item.user.nickname) || "匿名用户",
          text: cleanText(item && item.content),
          likedCount: toLikedCount(item && item.likedCount),
        };
      }).filter(function (item) { return item.text; }).slice(0, MAX_COMMENTS);
    }
    if (source === "qqmusic") {
      const body = res.data || {};
      const list = asList(body.comments);
      return list.map(function (item) {
        return {
          userName: cleanText(item && item.Nick) || "匿名用户",
          text: cleanText(item && item.Content),
          likedCount: toLikedCount(item && item.PraiseNum),
        };
      }).filter(function (item) { return item.text; }).slice(0, MAX_COMMENTS);
    }
    if (source === "kugou") {
      const body = res.data || {};
      const list = asList(body.data && body.data.list, body.list);
      return list.map(function (item) {
        return {
          userName: cleanText(item && item.user_name) || "匿名用户",
          text: cleanText(item && item.content),
          likedCount: toLikedCount(item && item.like && item.like.count),
        };
      }).filter(function (item) { return item.text; }).slice(0, MAX_COMMENTS);
    }
    return [];
  }

  function formatComments(track, comments) {
    const title = cleanText(track && track.title) || "未知歌曲";
    const artists = artistsText(track);
    const lines = ["《" + title + "》" + (artists ? " - " + artists : "") + " 热门评论"];
    comments.slice(0, MAX_COMMENTS).forEach(function (item, index) {
      const likes = item.likedCount !== null && item.likedCount !== undefined ? "（赞 " + item.likedCount + "）" : "";
      lines.push(index + 1 + ". " + item.userName + "：" + item.text + likes);
    });
    return lines.join("\n");
  }

  async function fetchHotComments(track) {
    const id = platformId(track);
    if (!id) return { ok: false, reason: "unsupported" };
    const args = requestArgs(track, id);
    const response = await splayer.api.call(args[0], args[1], args[2]);
    if (!response || response.ok === false) {
      return { ok: false, reason: "api", error: response && response.error };
    }
    const comments = normalizeComments(track.source, response);
    return { ok: true, comments: comments };
  }

  async function onMenuClick(menuId, track) {
    if (menuId !== MENU.commentCopyHot) return null;
    if (!track || !platformId(track)) {
      return { toast: "这首歌不支持查看评论" };
    }
    return single.run(async function () {
      try {
        const result = await fetchHotComments(track);
        if (!result.ok) {
          if (result.reason === "unsupported") return { toast: "这首歌不支持查看评论" };
          warn("[toolkit] comments: api failed", result.error || result.reason);
          return { toast: "获取评论失败" };
        }
        if (!result.comments.length) return { toast: "这首歌暂无热门评论" };
        const text = formatComments(track, result.comments);
        return { copyText: text, toast: "已复制 " + result.comments.length + " 条热门评论" };
      } catch (error) {
        warn("[toolkit] comments: fetch failed", error);
        return { toast: "获取评论失败" };
      }
    });
  }

  return { menus, onMenuClick, fetchHotComments, normalizeComments, formatComments, platformId, MAX_COMMENTS };
}

module.exports = { createCommentTools, MAX_COMMENTS };
