"use strict";

/**
 * 歌曲菜单动作：「复制歌名 - 歌手」「复制歌曲链接」（歌名 - 歌手 + 平台页面地址，可直接粘贴分享或打开）。
 * 旧版单独的「复制歌名」「复制歌手」已合并：90% 的复制场景要的就是「歌名 - 歌手」这一条；
 * 「在浏览器中打开」也已砍掉——链接已在「复制歌曲链接」里，想打开的粘贴到浏览器即可。
 * 用到的宿主方法：register.menus(2, ui)、on("menuClick")(2, ui)。
 */
const { MENU } = require("../core/constants");
const { platformUrl, titleArtistsText } = require("../core/track");

function createTrackMenu(ctx) {
  function menus() {
    return [
      { id: MENU.copyTitleArtists, label: "复制歌名 - 歌手" },
      { id: MENU.copyLink, label: "复制歌曲链接" },
    ];
  }

  function shareText(track) {
    const url = platformUrl(track);
    if (!url) return null;
    return titleArtistsText(track) + "\n" + url;
  }

  async function onMenuClick(menuId, track) {
    if (menuId === MENU.copyTitleArtists) {
      return { copyText: titleArtistsText(track), toast: "已复制歌名和歌手" };
    }
    if (menuId === MENU.copyLink) {
      const text = shareText(track);
      if (!text) return { toast: "这首歌没有分享链接" };
      return { copyText: text, toast: "已复制歌曲链接" };
    }
    return null;
  }

  return { menus, onMenuClick, shareText };
}

module.exports = { createTrackMenu };
