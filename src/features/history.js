"use strict";

/**
 * 播放记录：用 storage 记录最近播放过的曲目；菜单收起时只占 1 条「最近播放 ▸」，
 * 点开后才显示「复制最近 50 首」「清空记录」「◂ 收起」（与定时关闭同一套展开机制）。
 * 用到的宿主方法：player.on("trackChange")(2)、storage.get/set/remove(1)、menuClick(2, ui)。
 */
const { SETTING, STORAGE, MENU } = require("../core/constants");
const { titleArtistsText, trackKey } = require("../core/track");

function createHistory(ctx) {
  const splayer = ctx.splayer;
  const state = { cache: null, expanded: false };

  function enabled() {
    return splayer.getSetting(SETTING.historyEnabled) === true;
  }

  function readLimit() {
    const raw = Number(splayer.getSetting(SETTING.historyLimit));
    if (!Number.isFinite(raw) || raw <= 0) return 100;
    return Math.min(1000, Math.round(raw));
  }

  /** 把 Track 压缩成可序列化的精简记录 */
  function toEntry(track, playedAt) {
    return {
      id: String(track.id || ""),
      source: track.source || "",
      title: track.title || "",
      artists: (track.artists || []).map(function (a) { return a && a.name; }).filter(Boolean),
      album: track.album && track.album.name ? track.album.name : "",
      duration: Number.isFinite(track.duration) ? track.duration : 0,
      cover: track.cover || "",
      playedAt: playedAt,
    };
  }

  async function load() {
    if (state.cache) return state.cache;
    let list = null;
    try {
      list = await splayer.storage.get(STORAGE.history);
    } catch (error) {
      list = null;
    }
    state.cache = Array.isArray(list) ? list : [];
    return state.cache;
  }

  async function save(list) {
    state.cache = list;
    try {
      await splayer.storage.set(STORAGE.history, list);
    } catch (error) {
      splayer.log.warn("[toolkit] history: save failed", error);
    }
  }

  /** 记录一次播放；同一曲目在 10 秒内重复触发不重复记录 */
  async function record(track, now) {
    if (!track || !track.title) return null;
    const list = await load();
    const ts = typeof now === "number" ? now : Date.now();
    const head = list[0];
    if (head && head.id === String(track.id || "") && head.source === (track.source || "") && ts - head.playedAt < 10000) {
      return null;
    }
    const entry = toEntry(track, ts);
    const next = [entry].concat(list.filter(function (e) {
      return !(e.id === entry.id && e.source === entry.source);
    }));
    next.length = Math.min(next.length, readLimit());
    await save(next);
    return entry;
  }

  async function clear() {
    state.cache = [];
    try {
      await splayer.storage.remove(STORAGE.history);
    } catch (error) {
      splayer.log.warn("[toolkit] history: clear failed", error);
    }
  }

  /** 上一次见到的曲目标识：宿主重发当前曲目快照时不应重复写入历史 */
  let currentTrackKey = "";

  /**
   * 真实切歌时记录；插件就绪 / 重注册时宿主补发的当前曲目快照（isSnapshot）不算新播放。
   * 不再依赖“先收到 playing 状态”：真实播放时 trackChange 可能先于 playStateChange 到达。
   * @param payload - 事件数据
   * @param isSnapshot - 是否宿主补发的当前播放快照
   */
  function onTrackChange(payload, isSnapshot) {
    const track = payload && payload.track;
    if (!track) return;
    const key = trackKey(track);
    const repeated = key === currentTrackKey;
    currentTrackKey = key;
    if (isSnapshot || repeated || !enabled()) return;
    record(track);
  }

  /** 生成可复制的文本：每行 "歌名 - 歌手（专辑）"，最多 maxLines 行 */
  async function formatRecent(maxLines) {
    const list = await load();
    const lines = list.slice(0, Math.max(1, maxLines || 50)).map(function (e, i) {
      const artists = (e.artists || []).join(" / ");
      const album = e.album ? "（" + e.album + "）" : "";
      return String(i + 1).padStart(2, "0") + ". " + e.title + (artists ? " - " + artists : "") + album;
    });
    return lines.length ? lines.join("\n") : "暂无播放记录";
  }

  function onSettingChange(value) {
    if (value === false) state.cache = null;
  }

  function setExpanded(value) {
    state.expanded = !!value;
    if (typeof ctx.refreshMenus === "function") ctx.refreshMenus();
  }

  function menus() {
    if (!state.expanded) return [{ id: MENU.historyMore, label: "最近播放 ▸" }];
    return [
      { id: MENU.copyHistory, label: "复制最近 50 首" },
      { id: MENU.clearHistory, label: "清空记录" },
      { id: MENU.historyCollapse, label: "◂ 收起" },
    ];
  }

  async function onMenuClick(menuId) {
    if (menuId === MENU.historyMore) {
      setExpanded(true);
      return { toast: "请选择操作" };
    }
    if (menuId === MENU.historyCollapse) {
      setExpanded(false);
      return { toast: "已收起" };
    }
    if (menuId === MENU.copyHistory) {
      const text = await formatRecent(50);
      setExpanded(false);
      return { copyText: text, toast: "已复制最近播放记录" };
    }
    if (menuId === MENU.clearHistory) {
      await clear();
      setExpanded(false);
      return { toast: "已清空播放记录" };
    }
    return null;
  }

  return { record, clear, load, formatRecent, onTrackChange, onSettingChange, menus, onMenuClick, setExpanded, toEntry, _state: state };
}

module.exports = { createHistory };
