"use strict";

/**
 * 评论工具：读取内置平台的热门评论并复制为文本。
 *
 * 背景：宿主当前评论界面是固定尺寸的 SDialog（见 README 的「评论全屏」核对），
 * 插件 API 没有打开/调整宿主 UI 的能力，所以无法把宿主评论改成全屏。
 * 这里提供插件侧能做到的替代：通过官方 api.call 读取热门评论后一键复制，
 * 方便粘贴到全屏笔记 / 弹幕工具；只读、不发送评论、不改动账号数据。
 *
 * 用到的宿主方法：register.menus(2, ui)、on("menuClick")(2, ui)、api.call(4, api)。
 */
const { MENU, PLATFORM_NAME } = require("../core/constants");
const { artistsText } = require("../core/track");

const MAX_COMMENTS = 20;
const MAX_TEXT_LENGTH = 500;

function createCommentTools(ctx) {
  const splayer = ctx.splayer;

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

  /** 宿主 api.call 的返回包装：netease 为 { ok, status, body }，QQ/酷狗为 { ok, data } */
  function normalizeComments(source, res) {
    if (!res || res.ok === false) return [];
    if (source === "netease") {
      const body = res.body || {};
      const list = body.hotComments || body.comments || (body.data && body.data.comments) || [];
      return list.map(function (item) {
        return {
          userName: cleanText(item && item.user && item.user.nickname) || "匿名用户",
          text: cleanText(item && item.content),
          likedCount: item && Number.isFinite(item.likedCount) ? item.likedCount : null,
        };
      }).filter(function (item) { return item.text; });
    }
    if (source === "qqmusic") {
      const body = res.data || {};
      const list = body.comments || [];
      return list.map(function (item) {
        return {
          userName: cleanText(item && item.Nick) || "匿名用户",
          text: cleanText(item && item.Content),
          likedCount: item && Number.isFinite(item.PraiseNum) ? item.PraiseNum : null,
        };
      }).filter(function (item) { return item.text; });
    }
    if (source === "kugou") {
      const body = res.data || {};
      const list = (body.data && body.data.list) || body.list || [];
      return list.map(function (item) {
        const liked = item && item.like && item.like.count;
        return {
          userName: cleanText(item && item.user_name) || "匿名用户",
          text: cleanText(item && item.content),
          likedCount: Number.isFinite(liked) ? liked : null,
        };
      }).filter(function (item) { return item.text; });
    }
    return [];
  }

  function formatComments(track, comments) {
    const title = (track && track.title) || "未知歌曲";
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
    return { ok: true, comments: comments, platformName: PLATFORM_NAME[track.source] || track.source };
  }

  async function onMenuClick(menuId, track) {
    if (menuId !== MENU.commentCopyHot) return null;
    if (!track || !platformId(track)) {
      return { toast: "这首歌不支持查看评论" };
    }
    try {
      const result = await fetchHotComments(track);
      if (!result.ok) {
        if (result.reason === "unsupported") return { toast: "这首歌不支持查看评论" };
        splayer.log.warn("[toolkit] comments: api failed", result.error || result.reason);
        return { toast: "获取评论失败" };
      }
      if (!result.comments.length) return { toast: "这首歌暂无热门评论" };
      const text = formatComments(track, result.comments);
      return { copyText: text, toast: "已复制 " + result.comments.length + " 条热门评论" };
    } catch (error) {
      splayer.log.warn("[toolkit] comments: fetch failed", error);
      return { toast: "获取评论失败" };
    }
  }

  return { menus, onMenuClick, fetchHotComments, normalizeComments, formatComments, platformId, MAX_COMMENTS };
}

module.exports = { createCommentTools, MAX_COMMENTS };
