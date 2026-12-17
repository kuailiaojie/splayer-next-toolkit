"use strict";

/**
 * 歌词工具：把宿主已经解析好的歌词整段或当前句复制出来。
 * 宿主在 lyricChange 里给出完整 LyricLine[]（含翻译 / 音译），lineChange 给出当前行下标；
 * 插件只做缓存与拼接，不再自己请求歌词。
 * 菜单收起时只占 1 条「歌词 ▸」，展开后「复制歌词」「复制当前句」「◂ 收起」。
 * 用到的宿主方法：player.on("lyricChange" / "lineChange")(2)、register.menus(2, ui)、on("menuClick")(2, ui)。
 */
const { MENU } = require("../core/constants");

function lineText(line) {
  if (!line || !Array.isArray(line.words)) return "";
  return line.words.map(function (w) { return (w && w.word) || ""; }).join("");
}

function createLyricTools(ctx) {
  const state = { lines: [], index: -1, expanded: false };

  function setExpanded(value) {
    state.expanded = !!value;
    if (typeof ctx.refreshMenus === "function") ctx.refreshMenus();
  }

  function menus() {
    if (!state.expanded) return [{ id: MENU.lyricMore, label: "歌词 ▸" }];
    return [
      { id: MENU.copyLyric, label: "复制歌词" },
      { id: MENU.copyLyricLine, label: "复制当前句" },
      { id: MENU.lyricCollapse, label: "◂ 收起" },
    ];
  }

  function fullText() {
    return state.lines
      .map(function (line) {
        const text = lineText(line);
        if (!text) return "";
        return line.translatedLyric ? text + "（" + line.translatedLyric + "）" : text;
      })
      .filter(Boolean)
      .join("\n");
  }

  function currentText() {
    const line = state.lines[state.index];
    const text = lineText(line);
    if (!text) return "";
    return line.translatedLyric ? text + "（" + line.translatedLyric + "）" : text;
  }

  function onLyricChange(data) {
    state.lines = (data && Array.isArray(data.lines)) ? data.lines : [];
    if (state.index >= state.lines.length) state.index = -1;
  }

  function onLineChange(data) {
    state.index = data && Number.isInteger(data.index) ? data.index : -1;
  }

  async function onMenuClick(menuId) {
    if (menuId === MENU.lyricMore) {
      setExpanded(true);
      return { toast: "请选择操作" };
    }
    if (menuId === MENU.lyricCollapse) {
      setExpanded(false);
      return { toast: "已收起" };
    }
    if (menuId === MENU.copyLyric) {
      const text = fullText();
      setExpanded(false);
      if (!text) return { toast: "这首歌没有歌词" };
      return { copyText: text, toast: "已复制歌词" };
    }
    if (menuId === MENU.copyLyricLine) {
      const text = currentText();
      if (!text) return { toast: "当前没有歌词" };
      return { copyText: text, toast: "已复制当前句" };
    }
    return null;
  }

  return { menus, onMenuClick, onLyricChange, onLineChange, setExpanded, fullText, currentText, lineText, _state: state };
}

module.exports = { createLyricTools };
