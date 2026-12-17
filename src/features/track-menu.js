"use strict";

/**
 * 歌曲菜单动作：复制歌名 / 歌手 / “歌名 - 歌手”，打开对应平台页面。
 * 用到的宿主方法：register.menus(2, ui)、on("menuClick")(2, ui)。
 */
const { SETTING, MENU } = require("../core/constants");
const { artistsText, titleArtistsText, platformUrl } = require("../core/track");

function createTrackMenu(ctx) {
  const splayer = ctx.splayer;

  function enabled() {
    return splayer.getSetting(SETTING.menuEnabled) !== false;
  }

  function menus() {
    if (!enabled()) return [];
    return [
      { id: MENU.copyTitle, label: "复制歌名" },
      { id: MENU.copyArtists, label: "复制歌手" },
      { id: MENU.copyTitleArtists, label: "复制“歌名 - 歌手”" },
      { id: MENU.openPlatform, label: "打开平台歌曲页面" },
    ];
  }

  async function onMenuClick(menuId, track) {
    switch (menuId) {
      case MENU.copyTitle:
        return { copyText: (track && track.title) || "", toast: "已复制歌名" };
      case MENU.copyArtists:
        return { copyText: artistsText(track), toast: "已复制歌手" };
      case MENU.copyTitleArtists:
        return { copyText: titleArtistsText(track), toast: "已复制" };
      case MENU.openPlatform: {
        const url = platformUrl(track);
        if (!url) return { toast: "该曲目不是内置在线平台歌曲，无法打开页面" };
        return { openUrl: url };
      }
      default:
        return null;
    }
  }

  return { menus, onMenuClick };
}

module.exports = { createTrackMenu };
