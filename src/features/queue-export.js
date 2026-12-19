"use strict";

/**
 * 复制队列歌单：宿主没有「导出 / 复制当前播放队列」入口（队列只能逐首操作）。
 * 菜单点击后通过公开 API player.getQueue({ limit: 100, offset }) 从 offset=0 起翻页读取队列，
 * 最多读 5 页（500 首，防超大队列拖垮 15 秒 menuClick 超时），格式化为「N. 歌名 - 歌手」文本，
 * 返回 copyText + toast 交给渲染层写入剪贴板并提示。
 *
 * 菜单不设 sources：任意来源歌曲（含 local / streaming）的右键菜单都显示。
 * 用到的宿主方法：register.menus(2, ui)、on("menuClick")(2, ui)、player.getQueue(5, control)。
 */
const { MENU } = require("../core/constants");
const { artistsText } = require("../core/track");

const PAGE_SIZE = 100;
const MAX_PAGES = 5;
const MAX_TRACKS = PAGE_SIZE * MAX_PAGES;

function createQueueExport(ctx) {
  const splayer = ctx.splayer;

  function menus() {
    return [{ id: MENU.copyQueue, label: "复制队列歌单" }];
  }

  function warnOnce(message, error) {
    try {
      splayer.log.warn(message, error);
    } catch (_) {
      /* 忽略日志失败 */
    }
  }

  function formatLine(track, index) {
    if (!track) return null;
    const title = track.title == null ? "" : String(track.title).trim();
    if (!title) return null;
    const artist = artistsText(track);
    return (index + 1) + ". " + title + (artist ? " - " + artist : "");
  }

  async function onMenuClick(menuId) {
    if (menuId !== MENU.copyQueue) return null;
    try {
      const lines = [];
      let offset = 0;
      let pages = 0;
      let total = NaN;

      while (pages < MAX_PAGES && lines.length < MAX_TRACKS) {
        let page;
        try {
          page = await splayer.player.getQueue({ limit: PAGE_SIZE, offset: offset });
        } catch (error) {
          warnOnce("[toolkit] queue export: getQueue failed", error);
          return { toast: "读取队列失败" };
        }
        pages += 1;

        const tracks = page && Array.isArray(page.tracks) ? page.tracks : [];
        total = Number(page && page.total);
        const totalKnown = Number.isFinite(total);

        // 队列为空（total === 0）或本页无曲目：终止翻页
        if ((pages === 1 && totalKnown && total <= 0) || tracks.length === 0) break;

        for (let i = 0; i < tracks.length; i++) {
          const line = formatLine(tracks[i], lines.length);
          if (line) lines.push(line);
        }

        offset += PAGE_SIZE;
        if (!totalKnown || offset >= total) break;
      }

      if (!lines.length) return { toast: "队列是空的" };
      return {
        copyText: lines.join("\n"),
        toast: "已复制 " + lines.length + " 首队列歌曲",
      };
    } catch (error) {
      warnOnce("[toolkit] queue export: failed", error);
      return { toast: "读取队列失败" };
    }
  }

  return {
    menus: menus,
    onMenuClick: onMenuClick,
  };
}

module.exports = {
  createQueueExport,
  PAGE_SIZE,
  MAX_PAGES,
  MAX_TRACKS,
};
