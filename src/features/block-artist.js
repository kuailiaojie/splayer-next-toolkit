"use strict";

/**
 * 屏蔽歌手：宿主没有按歌手维度的本地黑名单能力，歌曲菜单只有逐曲屏蔽。
 * 本模块提供菜单切换式屏蔽，持久化在插件本地 storage（key: "blockedArtists"，
 * 按歌手名归一化去重后的数组），并在切歌时自动跳过歌手在名单中的曲目
 * （同一首每会话只自动跳一次，连续自动跳过 3 次后停手防死循环）。
 * 相似歌曲 / 相似漫游补队 / 歌手热门歌曲 / 电台最新节目入队都会避开被屏蔽歌手的曲目。
 *
 * 用到的宿主方法：storage(1, 无权限)、register.menus(2, ui)、on("menuClick")(2, ui)、
 * player.getNowPlaying / player.next(control)、notify(4, ui)；trackChange 由 index 统一转发。
 */
const { MENU } = require("../core/constants");
const { createSingleFlight } = require("../core/single-flight");

const BLOCKED_ARTISTS_KEY = "blockedArtists";
const MAX_CONSECUTIVE_SKIPS = 3;

/** 歌手名归一化：NFKC（全角转半角）、去零宽字符、压缩空白、小写 */
function normalizeArtistName(name) {
  if (typeof name !== "string") return "";
  let text = name;
  try {
    text = text.normalize("NFKC");
  } catch (_) {
    /* 环境不支持 normalize 时按原串处理 */
  }
  return text
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/** 提取曲目的歌手名并归一化、去重；保留首次出现顺序；无歌手返回空数组 */
function trackArtistNames(track) {
  if (!track) return [];
  const raw = Array.isArray(track.artists) ? track.artists : [];
  const seen = new Set();
  const out = [];
  raw.forEach(function (artist) {
    let name = "";
    if (typeof artist === "string") name = artist;
    else if (artist && artist.name !== undefined && artist.name !== null) name = artist.name;
    const normalized = normalizeArtistName(name);
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    out.push(normalized);
  });
  return out;
}

/** 会话内曲目键：优先 source:id；无 id 的退回曲名+歌手组合 */
function sessionKey(track) {
  if (!track) return "";
  if (track.source != null && track.id != null) {
    const source = String(track.source);
    const id = String(track.id);
    if (source && id) return source + ":" + id;
  }
  const names = trackArtistNames(track).join("|");
  const title = track.title == null ? "" : String(track.title).trim().toLowerCase();
  if (names || title) return "track:" + title + ":" + names;
  return "";
}

function createBlockArtist(ctx) {
  const splayer = ctx.splayer;
  const single = createSingleFlight();
  const blocked = new Set();
  const sessionSkipped = new Set();
  let skipCount = 0;
  let ready = false;

  const loadPromise = load();

  function warn(message, error) {
    try {
      if (error === undefined) splayer.log.warn(message);
      else splayer.log.warn(message, error);
    } catch (_) {
      /* 忽略日志失败 */
    }
  }

  function load() {
    return Promise.resolve()
      .then(function () {
        if (!splayer.storage || typeof splayer.storage.get !== "function") return null;
        return splayer.storage.get(BLOCKED_ARTISTS_KEY);
      })
      .then(function (list) {
        if (!Array.isArray(list)) return;
        list.forEach(function (name) {
          const normalized = normalizeArtistName(name);
          if (normalized) blocked.add(normalized);
        });
      })
      .catch(function (error) {
        warn("[toolkit] block artist: load failed", error);
      })
      .then(function () {
        ready = true;
      });
  }

  function readyPromise() {
    return loadPromise;
  }

  function isReady() {
    return ready;
  }

  function menus() {
    return [{
      id: MENU.blockArtist,
      label: "屏蔽这位歌手",
    }];
  }

  function isBlocked(track) {
    if (!blocked.size) return false;
    const names = trackArtistNames(track);
    for (let i = 0; i < names.length; i++) {
      if (blocked.has(names[i])) return true;
    }
    return false;
  }

  function isArtistBlocked(track) {
    return isBlocked(track);
  }

  function blockedArtists() {
    return Array.from(blocked);
  }

  async function persist() {
    try {
      if (splayer.storage && typeof splayer.storage.set === "function") {
        await splayer.storage.set(BLOCKED_ARTISTS_KEY, blockedArtists());
      }
      return true;
    } catch (error) {
      warn("[toolkit] block artist: save failed", error);
      return false;
    }
  }

  /** 清空内存名单与会话跳过记录，并把 storage 的 blockedArtists 键写为空数组（保留其它键） */
  async function clear() {
    await loadPromise;
    blocked.clear();
    sessionSkipped.clear();
    skipCount = 0;
    return persist();
  }

  function notify(message) {
    try {
      if (typeof splayer.notify !== "function") return;
      const result = splayer.notify(message);
      if (result && typeof result.catch === "function") {
        result.catch(function () {});
      }
    } catch (_) {
      /* 通知失败不影响播放控制 */
    }
  }

  async function onMenuClick(menuId, track) {
    if (menuId !== MENU.blockArtist) return null;
    return single.run(async function () {
      try {
        await loadPromise;
        const names = trackArtistNames(track);
        if (!names.length) return { toast: "这首歌没有歌手名" };

        const allBlocked = names.every(function (name) { return blocked.has(name); });
        if (allBlocked) {
          names.forEach(function (name) { blocked.delete(name); });
          await persist();
          return { toast: "已取消屏蔽" };
        }

        const added = names.filter(function (name) { return !blocked.has(name); });
        added.forEach(function (name) { blocked.add(name); });
        await persist();

        // 刚屏蔽的歌手正是当前播放曲目的歌手 → 立即跳过（后续手动播放由切歌逻辑按次判断）
        let shouldSkip = false;
        try {
          if (splayer.player && typeof splayer.player.getNowPlaying === "function") {
            const now = await splayer.player.getNowPlaying();
            const currentNames = trackArtistNames(now && now.track);
            shouldSkip = currentNames.some(function (name) { return added.indexOf(name) !== -1; });
          }
        } catch (error) {
          warn("[toolkit] block artist: getNowPlaying failed", error);
        }
        if (shouldSkip) {
          try {
            if (splayer.player && typeof splayer.player.next === "function") {
              await splayer.player.next();
            }
          } catch (error) {
            warn("[toolkit] block artist: next failed", error);
          }
        }
        return { toast: "已屏蔽该歌手" };
      } catch (error) {
        warn("[toolkit] block artist: failed", error);
        return { toast: "操作失败" };
      }
    });
  }

  /**
   * 切歌时调用（由 index.js 统一转发，模块内部不订阅 player.on）。
   * 返回 { skipped } 供漫游判断本次是否已被跳过。
   */
  function onTrackChange(track) {
    if (!isBlocked(track)) {
      skipCount = 0;
      return { skipped: false };
    }
    const key = sessionKey(track);
    if (key && sessionSkipped.has(key)) return { skipped: false };
    if (skipCount >= MAX_CONSECUTIVE_SKIPS) return { skipped: false };

    skipCount += 1;
    if (key) sessionSkipped.add(key);
    try {
      if (splayer.player && typeof splayer.player.next === "function") {
        const result = splayer.player.next();
        if (result && typeof result.catch === "function") {
          result.catch(function (error) {
            warn("[toolkit] block artist: next failed", error);
          });
        }
      }
    } catch (error) {
      warn("[toolkit] block artist: next failed", error);
    }
    notify("已跳过该歌手的歌");
    return { skipped: true };
  }

  return {
    menus: menus,
    onMenuClick: onMenuClick,
    onTrackChange: onTrackChange,
    clear: clear,
    isBlocked: isBlocked,
    isArtistBlocked: isArtistBlocked,
    blockedArtists: blockedArtists,
    trackArtistNames: trackArtistNames,
    ready: readyPromise,
    isReady: isReady,
    BLOCKED_ARTISTS_KEY: BLOCKED_ARTISTS_KEY,
    MAX_CONSECUTIVE_SKIPS: MAX_CONSECUTIVE_SKIPS,
  };
}

module.exports = {
  createBlockArtist,
  normalizeArtistName,
  trackArtistNames,
  BLOCKED_ARTISTS_KEY,
  MAX_CONSECUTIVE_SKIPS,
};
