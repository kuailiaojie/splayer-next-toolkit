"use strict";

/**
 * 相似漫游：宿主没有「漫游 / 相似歌曲连续播放」入口（issue #533）。
 * 菜单里提供一个开关（持久化在插件本地 storage，key: "roamEnabled"）；
 * 开启后，每次切歌检查当前播放队列：当前曲之后的剩余曲目少于 5 首时，
 * 取当前曲的最多 20 首相似歌曲（过滤已屏蔽与队列已有）追加到队列末尾。
 * 后台行为失败只按 60 秒节流写一次日志告警，不弹 toast、不抛异常。
 *
 * 用到的宿主方法：storage(1, 无权限)、register.menus(2, ui)、on("menuClick")(2, ui)、
 * player.on("trackChange")(2)、player.getQueue(5, control)、player.addToQueue(4, control)。
 */
const { MENU } = require("../core/constants");
const { mapSongToTrack } = require("./similar-songs");
const { createSingleFlight } = require("../core/single-flight");

const ROAM_KEY = "roamEnabled";
const SUPPORTED_SOURCES = ["netease", "qqmusic", "kugou"];
const MIN_REMAINING = 5;
const MAX_ADD = 20;
const WARN_THROTTLE_MS = 60000;

function createSimilarRoam(ctx, deps) {
  const splayer = ctx.splayer;
  const similar = deps && deps.similar;
  const blacklist = deps && deps.blacklist;
  const blockArtist = deps && deps.blockArtist;
  const clock = typeof ctx.now === "function"
    ? ctx.now
    : (ctx.clock && typeof ctx.clock.now === "function"
      ? function () { return ctx.clock.now(); }
      : (typeof Date.now === "function" ? function () { return Date.now(); } : function () { return 0; }));
  const single = createSingleFlight();

  let enabled = false;
  let inFlight = false;
  let ready = false;
  let loadPromise = null;
  const lastWarnAt = new Map();

  function now() {
    try {
      const value = Number(clock());
      return Number.isFinite(value) ? value : 0;
    } catch (_) {
      return 0;
    }
  }

  /** 后台失败日志：同一类告警 60 秒内至多写一次，调用方静默 */
  function warnThrottled(message, error) {
    const current = now();
    const previous = lastWarnAt.get(message);
    if (previous !== undefined && current - previous < WARN_THROTTLE_MS) return;
    lastWarnAt.set(message, current);
    try {
      splayer.log.warn(message, error);
    } catch (_) {
      /* 忽略日志失败 */
    }
  }

  function isEnabled() {
    return enabled;
  }

  function menus() {
    return [{
      id: MENU.similarRoam,
      label: enabled ? "关闭相似漫游" : "开启相似漫游",
      sources: SUPPORTED_SOURCES.slice(),
    }];
  }

  function requestReRegister() {
    try {
      if (deps && typeof deps.reRegister === "function") return deps.reRegister();
      if (typeof ctx.reRegister === "function") return ctx.reRegister();
    } catch (error) {
      warnThrottled("[toolkit] similar roam: re-register failed", error);
    }
    return null;
  }

  function loadEnabled() {
    return Promise.resolve()
      .then(function () {
        if (!splayer.storage || typeof splayer.storage.get !== "function") return null;
        return splayer.storage.get(ROAM_KEY);
      })
      .then(function (value) {
        const stored = value === true;
        if (stored !== enabled) {
          enabled = stored;
          requestReRegister();
        }
      })
      .catch(function (error) {
        warnThrottled("[toolkit] similar roam: load failed", error);
      })
      .then(function () {
        ready = true;
      });
  }

  /** 启动时异步读一次开关；与默认值（关）不同才重新注册刷新菜单文案 */
  function start() {
    if (!loadPromise) loadPromise = loadEnabled();
    return loadPromise;
  }

  function readyPromise() {
    return loadPromise || Promise.resolve();
  }

  function isReady() {
    return ready;
  }

  async function onMenuClick(menuId, track) {
    if (menuId !== MENU.similarRoam) return null;
    return single.run(async function () {
      try {
        await start();
        enabled = !enabled;
        try {
          if (splayer.storage && typeof splayer.storage.set === "function") {
            await splayer.storage.set(ROAM_KEY, enabled);
          }
        } catch (error) {
          warnThrottled("[toolkit] similar roam: save failed", error);
        }
        requestReRegister();
        if (enabled) return { toast: "开启相似漫游" };
        return { toast: "关闭相似漫游" };
      } catch (error) {
        warnThrottled("[toolkit] similar roam: toggle failed", error);
        return { toast: "操作失败" };
      }
    });
  }

  function isBlockedTrack(track) {
    if (!blacklist || typeof blacklist.isBlocked !== "function") return false;
    try {
      return blacklist.isBlocked(track) === true;
    } catch (_) {
      return false;
    }
  }

  function isBlockedArtistTrack(track) {
    if (!blockArtist || typeof blockArtist.isBlocked !== "function") return false;
    try {
      return blockArtist.isBlocked(track) === true;
    } catch (_) {
      return false;
    }
  }

  async function awaitBlockArtistReady() {
    if (!blockArtist || typeof blockArtist.ready !== "function") return;
    try {
      await blockArtist.ready();
    } catch (_) {
      /* 加载失败已在屏蔽歌手模块记录 */
    }
  }

  /**
   * 切歌时调用（由 index.js 统一转发，模块内部不订阅 player.on）。
   * blacklistResult 可选：index.js 已先调用 blacklist.onTrackChange 并传入结果；
   * 直接调用模块方法时若未传，则自行调用 blacklist.onTrackChange 判断是否本次已跳过。
   */
  async function onTrackChange(track, blacklistResult) {
    if (!ready) {
      try {
        await start();
      } catch (_) {
        /* loadEnabled 已处理异常 */
      }
    }
    if (!enabled || inFlight) return { queued: 0, skipped: false };
    if (!track || SUPPORTED_SOURCES.indexOf(track.source) === -1) {
      return { queued: 0, skipped: false };
    }

    let skipped = false;
    if (blacklistResult && typeof blacklistResult.skipped === "boolean") {
      skipped = blacklistResult.skipped;
    } else if (blacklist && typeof blacklist.onTrackChange === "function") {
      try {
        const result = blacklist.onTrackChange(track);
        skipped = !!(result && result.skipped);
      } catch (error) {
        warnThrottled("[toolkit] similar roam: blacklist failed", error);
      }
    }
    if (skipped) return { queued: 0, skipped: true };
    if (inFlight) return { queued: 0, skipped: false };
    inFlight = true;
    try {
      await awaitBlockArtistReady();
      let queue;
      try {
        queue = await splayer.player.getQueue({ limit: 1 });
      } catch (error) {
        warnThrottled("[toolkit] similar roam: getQueue failed", error);
        return { queued: 0, skipped: false };
      }
      const total = Number(queue && queue.total);
      const rawIndex = queue && queue.currentIndex;
      const numericIndex = Number(rawIndex);
      const currentIndex = rawIndex !== null && rawIndex !== undefined && rawIndex !== "" && Number.isFinite(numericIndex)
        ? numericIndex
        : -1;
      const remaining = (Number.isFinite(total) ? total : 0) - currentIndex - 1;
      if (!(remaining < MIN_REMAINING)) return { queued: 0, skipped: false };

      if (!similar || typeof similar.resolveSeedId !== "function" || typeof similar.collectSimilarSongs !== "function") {
        return { queued: 0, skipped: false };
      }
      const seedId = await similar.resolveSeedId(track);
      if (!seedId) return { queued: 0, skipped: false };
      const songs = await similar.collectSimilarSongs(seedId);
      const raw = Array.isArray(songs) ? songs : [];
      const mapper = typeof similar.mapSongToTrack === "function" ? similar.mapSongToTrack : mapSongToTrack;
      let fresh = raw.map(function (song) { return mapper(song); }).filter(function (item) {
        return !!item && item.id != null && String(item.id).trim() !== "";
      });
      fresh = fresh.filter(function (item) { return !isBlockedTrack(item) && !isBlockedArtistTrack(item); });

      let existingIds;
      try {
        const page = await splayer.player.getQueue({ limit: 100 });
        existingIds = new Set();
        const existingTracks = page && Array.isArray(page.tracks) ? page.tracks : [];
        existingTracks.forEach(function (item) {
          if (item && item.id != null) existingIds.add(String(item.id));
        });
      } catch (error) {
        warnThrottled("[toolkit] similar roam: getQueue failed", error);
        return { queued: 0, skipped: false };
      }

      fresh = fresh.filter(function (item) { return !existingIds.has(String(item.id)); });
      fresh = fresh.slice(0, MAX_ADD);
      if (!fresh.length) return { queued: 0, skipped: false };

      await splayer.player.addToQueue(fresh, "end");
      return { queued: fresh.length, skipped: false };
    } catch (error) {
      warnThrottled("[toolkit] similar roam: refill failed", error);
      return { queued: 0, skipped: false };
    } finally {
      inFlight = false;
    }
  }

  return {
    menus: menus,
    onMenuClick: onMenuClick,
    onTrackChange: onTrackChange,
    start: start,
    ready: readyPromise,
    isReady: isReady,
    isEnabled: isEnabled,
    ROAM_KEY: ROAM_KEY,
    SUPPORTED_SOURCES: SUPPORTED_SOURCES,
    MIN_REMAINING: MIN_REMAINING,
    MAX_ADD: MAX_ADD,
    WARN_THROTTLE_MS: WARN_THROTTLE_MS,
  };
}

module.exports = {
  createSimilarRoam,
  ROAM_KEY,
  SUPPORTED_SOURCES,
  MIN_REMAINING,
  MAX_ADD,
  WARN_THROTTLE_MS,
};
