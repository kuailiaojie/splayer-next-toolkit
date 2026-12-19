"use strict";

/**
 * 屏蔽歌曲：宿主没有普通歌曲的黑名单 /「不感兴趣」能力（只有私人 FM 的 dislikeFmTrack）。
 * 本模块提供菜单切换式屏蔽，持久化在插件本地 storage（key: "blocked"），
 * 并在切歌时自动跳过当前会话首次遇到的屏蔽曲（同一首只自动跳一次，连续跳 3 次后停手）。
 *
 * 用到的宿主方法：storage(1, 无权限)、register.menus(2, ui)、on("menuClick")(2, ui)、
 * player.on("trackChange")(2)、player.getNowPlaying / player.next(control)、notify(4, ui)。
 */
const { MENU } = require("../core/constants");
const { createSingleFlight } = require("../core/single-flight");

const BLOCKED_KEY = "blocked";
const SUPPORTED_SOURCES = ["netease", "qqmusic", "kugou"];
const MAX_CONSECUTIVE_SKIPS = 3;

/** 屏蔽键：`${source}:${id}`；无效曲目返回空串 */
function trackKey(track) {
  if (!track || track.source == null || track.id == null) return "";
  const source = String(track.source);
  const id = String(track.id);
  if (!source || !id) return "";
  return source + ":" + id;
}

function createBlacklist(ctx) {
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

  /** 调用 player.next()，同步异常与 Promise 拒绝都只记日志，不产生未处理拒绝 */
  function skipNext() {
    try {
      if (!splayer.player || typeof splayer.player.next !== "function") return;
      const result = splayer.player.next();
      if (result && typeof result.catch === "function") {
        result.catch(function (error) {
          warn("[toolkit] blacklist: next failed", error);
        });
      }
    } catch (error) {
      warn("[toolkit] blacklist: next failed", error);
    }
  }

  function load() {
    return Promise.resolve()
      .then(function () {
        if (!splayer.storage || typeof splayer.storage.get !== "function") return null;
        return splayer.storage.get(BLOCKED_KEY);
      })
      .then(function (list) {
        if (!Array.isArray(list)) return;
        list.forEach(function (key) {
          if (typeof key === "string" && key) blocked.add(key);
        });
      })
      .catch(function (error) {
        warn("[toolkit] blacklist: load failed", error);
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
      id: MENU.blockTrack,
      label: "屏蔽这首歌",
      sources: SUPPORTED_SOURCES.slice(),
    }];
  }

  function isBlocked(track) {
    const key = trackKey(track);
    return !!key && blocked.has(key);
  }

  function blockedKeys() {
    return Array.from(blocked);
  }

  async function persist() {
    try {
      if (splayer.storage && typeof splayer.storage.set === "function") {
        await splayer.storage.set(BLOCKED_KEY, blockedKeys());
      }
      return true;
    } catch (error) {
      warn("[toolkit] blacklist: save failed", error);
      return false;
    }
  }

  /** 清空内存名单与会话跳过记录，并把 storage 的 blocked 键写为空数组（保留其它键） */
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
    if (menuId !== MENU.blockTrack) return null;
    return single.run(async function () {
      try {
        const key = trackKey(track);
        if (!key || SUPPORTED_SOURCES.indexOf(String(track.source)) === -1) {
          return { toast: "这首歌不支持" };
        }
        await loadPromise;

        if (blocked.has(key)) {
          blocked.delete(key);
          await persist();
          return { toast: "已取消屏蔽" };
        }

        blocked.add(key);
        await persist();

        // 刚屏蔽的正是当前播放曲目 → 立即跳过（只跳一次，后续手动播放尊重用户）
        let currentKey = "";
        try {
          if (splayer.player && typeof splayer.player.getNowPlaying === "function") {
            const now = await splayer.player.getNowPlaying();
            currentKey = trackKey(now && now.track);
          }
        } catch (error) {
          warn("[toolkit] blacklist: getNowPlaying failed", error);
        }
        if (currentKey && currentKey === key) {
          try {
            if (splayer.player && typeof splayer.player.next === "function") {
              await splayer.player.next();
            }
          } catch (error) {
            warn("[toolkit] blacklist: next failed", error);
          }
          return { toast: "已跳过不喜欢的歌" };
        }
        return { toast: "已屏蔽这首歌" };
      } catch (error) {
        warn("[toolkit] blacklist: failed", error);
        return { toast: "操作失败" };
      }
    });
  }

  /**
   * 切歌时调用（由 index.js 统一转发，模块内部不订阅 player.on）。
   * 返回 { skipped } 供漫游判断本次是否已被跳过。
   */
  function onTrackChange(track) {
    const key = trackKey(track);
    if (!key || !blocked.has(key)) {
      skipCount = 0;
      return { skipped: false };
    }
    if (sessionSkipped.has(key)) return { skipped: false };
    if (skipCount >= MAX_CONSECUTIVE_SKIPS) return { skipped: false };

    skipCount += 1;
    sessionSkipped.add(key);
    skipNext();
    notify("已跳过不喜欢的歌");
    return { skipped: true };
  }

  return {
    menus: menus,
    onMenuClick: onMenuClick,
    onTrackChange: onTrackChange,
    clear: clear,
    isBlocked: isBlocked,
    blockedKeys: blockedKeys,
    trackKey: trackKey,
    ready: readyPromise,
    isReady: isReady,
    BLOCKED_KEY: BLOCKED_KEY,
    SUPPORTED_SOURCES: SUPPORTED_SOURCES,
    MAX_CONSECUTIVE_SKIPS: MAX_CONSECUTIVE_SKIPS,
  };
}

module.exports = {
  createBlacklist,
  trackKey,
  BLOCKED_KEY,
  SUPPORTED_SOURCES,
  MAX_CONSECUTIVE_SKIPS,
};
