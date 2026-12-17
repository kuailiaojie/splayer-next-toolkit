/**
 * @name SPlayer Next Toolkit
 * @id kxin.splayer-next-toolkit
 * @version 1.0.0
 * @description 综合增强：睡眠定时、播放历史、歌曲菜单（复制/打开平台页）、歌词与封面补全、音量上限/夜间模式
 * @author kxin
 * @apiLevel 5
 * @grant network control ui
 */

"use strict";
// 本文件由 scripts/build.js 生成，请勿直接编辑；源码在 src/。
(function () {
  var __modules = {};
  var __cache = {};
  function __define(id, fn) { __modules[id] = fn; }
  function __resolve(fromId, request) {
    if (request.charAt(0) !== ".") throw new Error("cannot require bare module: " + request);
    var base = fromId.split("/").slice(0, -1);
    request.split("/").forEach(function (seg) {
      if (seg === "." || seg === "") return;
      if (seg === "..") base.pop();
      else base.push(seg);
    });
    var id = base.join("/");
    if (!/\.js$/.test(id)) id += ".js";
    return id;
  }
  function __load(request) {
    var id = __resolve(this.__id, request);
    if (__cache[id]) return __cache[id].exports;
    var fn = __modules[id];
    if (!fn) throw new Error("module not found: " + id);
    var mod = { exports: {}, __id: id };
    __cache[id] = mod;
    fn.call(mod, mod, mod.exports, __load.bind(mod));
    return mod.exports;
  }
  // ---- core/constants.js ----
  __define("core/constants.js", function (module, exports, __load) {
    "use strict";

    /**
     * 插件常量：ID、存储键、设置键。
     * 所有功能模块共用，避免各自硬编码字符串。
     */
    const PLUGIN_ID = "kxin.splayer-next-toolkit";
    const PLUGIN_VERSION = "1.0.0";

    /** 宿主 API 级别：取所有功能所用方法与字段的最低要求。
     *  getStatus / notify 需 4；musicSearch 候选的 cover 字段与 total / hasMore 需 5，故为 5。 */
    const API_LEVEL = 5;

    /** 设置键 */
    const SETTING = Object.freeze({
      sleepEnabled: "sleepEnabled",
      sleepMode: "sleepMode",
      sleepMinutes: "sleepMinutes",
      sleepFadeSeconds: "sleepFadeSeconds",

      menuEnabled: "menuEnabled",

      historyEnabled: "historyEnabled",
      historyLimit: "historyLimit",

      lyricEnabled: "lyricEnabled",

      coverEnabled: "coverEnabled",

      volumeEnabled: "volumeEnabled",
      volumeMax: "volumeMax",
      volumeNightEnabled: "volumeNightEnabled",
      volumeNightMax: "volumeNightMax",
      volumeNightStart: "volumeNightStart",
      volumeNightEnd: "volumeNightEnd",
    });

    /** 存储键 */
    const STORAGE = Object.freeze({
      history: "playHistory",
      sleepState: "sleepState",
    });

    /** 内置平台 → 菜单中打开的歌曲页面 URL 模板 */
    const PLATFORM_URL = Object.freeze({
      netease: "https://music.163.com/song?id={id}",
      qqmusic: "https://y.qq.com/n/ryqq/songDetail/{id}",
      kugou: "https://www.kugou.com/song/#hash={id}",
    });

    /** 菜单 ID */
    const MENU = Object.freeze({
      copyTitle: "copyTitle",
      copyArtists: "copyArtists",
      copyTitleArtists: "copyTitleArtists",
      openPlatform: "openPlatform",
      copyHistory: "copyHistory",
      clearHistory: "clearHistory",
      startSleep: "startSleep",
      cancelSleep: "cancelSleep",
    });

    module.exports = {
      PLUGIN_ID,
      PLUGIN_VERSION,
      API_LEVEL,
      SETTING,
      STORAGE,
      PLATFORM_URL,
      MENU,
    };

  });
  // ---- core/clock.js ----
  __define("core/clock.js", function (module, exports, __load) {
    "use strict";

    /**
     * 时钟与计时器抽象：生产环境用宿主注入的 setTimeout/clearTimeout/Date，
     * 测试时注入假时钟以实现快进。插件运行时（node:vm）提供 timers 与 Date。
     */
    function createClock(overrides) {
      const opts = overrides || {};
      const setTimeoutFn = opts.setTimeout || function (fn, ms) { return setTimeout(fn, ms); };
      const clearTimeoutFn = opts.clearTimeout || function (id) { return clearTimeout(id); };
      const now = opts.now || function () { return Date.now(); };
      return {
        setTimeout: setTimeoutFn,
        clearTimeout: clearTimeoutFn,
        now: now,
      };
    }

    module.exports = { createClock };

  });
  // ---- core/text.js ----
  __define("core/text.js", function (module, exports, __load) {
    "use strict";

    /**
     * 关键词与文本归一化工具（纯函数，供歌词 / 封面补全共用）。
     * 宿主调用元数据扩展时传入的 keyword 通常是 “歌名 歌手1 歌手2”（单空格拼接），
     * 也兼容用户手动输入里带 “ - ” 或多空格的写法。
     */

    /** 小写、去括号内容、去标点、压缩空白 */
    function normalize(text) {
      return String(text || "")
        .toLowerCase()
        .replace(/[（(].*?[)）]/g, "")
        .replace(/\s*[-–—~]\s*/g, " ")
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .replace(/\s+/g, " ")
        .trim();
    }

    /** 从 keyword（通常为 “歌名 歌手” 或 “歌名 - 歌手”）中粗略拆出歌名与歌手 */
    function splitKeyword(keyword) {
      const raw = String(keyword || "").trim();
      if (!raw) return { title: "", artist: "" };
      const parts = raw.split(/\s*[-–—~]\s*|\s{2,}/).filter(Boolean);
      if (parts.length >= 2) return { title: parts[0].trim(), artist: parts.slice(1).join(" ").trim() };
      return { title: raw, artist: "" };
    }

    /** 候选项相关性打分：歌名与歌手都命中优先，带资源者加分 */
    function relevance(name, singer, title, artist, hasResource) {
      const n = normalize(name);
      const s = normalize(singer);
      const t = normalize(title);
      const a = normalize(artist);
      let score = 0;
      if (t && n === t) score += 4;
      else if (t && (n.includes(t) || t.includes(n))) score += 2;
      if (a && s === a) score += 4;
      else if (a && s.includes(a)) score += 2;
      if (hasResource) score += 1;
      return score;
    }

    /** 候选歌名与 keyword 的匹配分：4 = 完整/前缀命中，2 = 宽松包含，0 = 不相关 */
    function titleMatchScore(name, keyword) {
      const n = normalize(name);
      if (!n) return 0;
      const parts = splitKeyword(keyword);
      const t = normalize(parts.title);
      if (!t) return 0;
      if (n === t) return 4;
      // 单空格关键词 “歌名 歌手...” 中，歌名位于开头
      if (!parts.artist && t.startsWith(n + " ")) return 4;
      if (n.includes(t) || t.includes(n)) return 2;
      return 0;
    }

    const ARTIST_SEP_RE = /[、&;，,/|·・]+/g;

    /** 候选歌手与 keyword 的匹配等级：4 = 歌手整串在关键词中，2 = 某个歌手分段命中，0 = 无字符重合 */
    function artistMatchLevel(singer, keyword) {
      const s = normalize(singer);
      const k = normalize(keyword);
      if (!s || !k) return 0;
      const paddedK = " " + k + " ";
      if (paddedK.includes(" " + s + " ")) return 4;
      const parts = String(singer || "").split(ARTIST_SEP_RE).map(normalize).filter(Boolean);
      for (let i = 0; i < parts.length; i++) {
        if (parts[i].length >= 2 && paddedK.includes(" " + parts[i] + " ")) return 2;
      }
      return 0;
    }

    /** 候选歌手是否与搜索关键词有重合（繁简/译名不同则返回 false） */
    function artistMatchesKeyword(singer, keyword) {
      return artistMatchLevel(singer, keyword) > 0;
    }

    /** 以搜索关键词为准的相关性打分：歌名 + 歌手 + 是否有资源（时间轴歌词 / 封面） */
    function keywordRelevance(name, singer, keyword, hasResource) {
      return titleMatchScore(name, keyword) + artistMatchLevel(singer, keyword) + (hasResource ? 1 : 0);
    }

    module.exports = {
      normalize,
      splitKeyword,
      relevance,
      titleMatchScore,
      artistMatchLevel,
      artistMatchesKeyword,
      keywordRelevance,
    };

  });
  // ---- core/track.js ----
  __define("core/track.js", function (module, exports, __load) {
    "use strict";

    /**
     * Track 对象（见官方 /types.md）的纯函数工具：格式化、识别平台、生成页面链接。
     * 不依赖 splayer，便于单测。
     */
    const { PLATFORM_URL } = __load("./constants");

    /** 把毫秒向上取整为分钟；0 返回 0，其余至少 1 */
    function msToMinutes(ms) {
      if (!Number.isFinite(ms) || ms <= 0) return 0;
      return Math.max(1, Math.round(ms / 60000));
    }

    /** 艺人名用 " / " 连接；无艺人时返回空串 */
    function artistsText(track) {
      if (!track || !Array.isArray(track.artists)) return "";
      return track.artists
        .map(function (a) { return a && a.name; })
        .filter(Boolean)
        .join(" / ");
    }

    /** "歌名 - 歌手"，任一缺失时只返回存在的一方 */
    function titleArtistsText(track) {
      if (!track) return "";
      const title = track.title || "";
      const artists = artistsText(track);
      if (title && artists) return title + " - " + artists;
      return title || artists;
    }

    /** 歌曲所在平台页面 URL；非内置平台或无 ID 时返回 null */
    function platformUrl(track) {
      if (!track || !track.id) return null;
      const template = PLATFORM_URL[track.source];
      if (!template) return null;
      return template.replace("{id}", encodeURIComponent(String(track.id)));
    }

    /** 判断曲目是否内置在线平台（netease/qqmusic/kugou） */
    function isBuiltInOnline(track) {
      return !!track && Object.prototype.hasOwnProperty.call(PLATFORM_URL, track.source);
    }

    /** 曲目标识串：用于区分真正切歌与宿主重发的“当前曲目快照” */
    function trackKey(track) {
      if (!track) return "";
      const artists = Array.isArray(track.artists)
        ? track.artists.map(function (a) { return (a && a.name) || ""; }).join("\u0001")
        : "";
      const id = track.id === undefined || track.id === null ? "" : String(track.id);
      return [track.source || "", id, track.title || "", artists].join("\u0000");
    }

    module.exports = { msToMinutes, artistsText, titleArtistsText, platformUrl, isBuiltInOnline, trackKey };

  });
  // ---- features/sleep-timer.js ----
  __define("features/sleep-timer.js", function (module, exports, __load) {
    "use strict";

    /**
     * 睡眠定时器
     * - countdown：N 分钟后暂停；最后 fadeSeconds 秒音量线性渐出到 0，暂停后恢复原音量。
     * - trackEnd：当前曲目播完后暂停（依赖 trackChange 事件，并在切换瞬间暂停）。
     *
     * 用到的宿主方法：player.getStatus(4, control)、player.setVolume(2, control)、
     * player.pause(2, control)、notify(4, ui)、player.on(2)。
     */
    const { SETTING, STORAGE, MENU } = __load("../core/constants");
    const { msToMinutes, trackKey } = __load("../core/track");

    /** 渐出阶段每步间隔（毫秒） */
    const FADE_STEP_MS = 1000;

    function createSleepTimer(ctx) {
      const splayer = ctx.splayer;
      const clock = ctx.clock;
      const state = {
        mode: null, // "countdown" | "trackEnd"
        endAt: 0, // countdown 模式的绝对结束时间戳
        fadeSeconds: 0,
        fadeTimer: null,
        fadeSavedVolume: null,
        fading: false,
        restoredVolume: null,
      };

      function enabled() {
        return splayer.getSetting(SETTING.sleepEnabled) === true;
      }

      function readMinutes() {
        const raw = Number(splayer.getSetting(SETTING.sleepMinutes));
        if (!Number.isFinite(raw) || raw <= 0) return 30;
        return Math.min(720, Math.round(raw));
      }

      function readFadeSeconds() {
        const raw = Number(splayer.getSetting(SETTING.sleepFadeSeconds));
        if (!Number.isFinite(raw) || raw < 0) return 10;
        return Math.min(120, Math.round(raw));
      }

      function clampVolume(v) {
        if (!Number.isFinite(v)) return 0;
        return Math.max(0, Math.min(1, v));
      }

      function clearFadeTimer() {
        if (state.fadeTimer !== null) {
          clock.clearTimeout(state.fadeTimer);
          state.fadeTimer = null;
        }
      }

      function resetState() {
        clearFadeTimer();
        state.mode = null;
        state.endAt = 0;
        state.fading = false;
        state.fadeSavedVolume = null;
      }

      /** 倒计时剩余毫秒；未运行返回 null */
      function remainingMs() {
        if (state.mode !== "countdown" || !state.endAt) return null;
        return Math.max(0, state.endAt - clock.now());
      }

      async function currentVolume() {
        try {
          const status = await splayer.player.getStatus();
          return clampVolume(status.volume);
        } catch (error) {
          splayer.log.warn("[toolkit] sleep: read volume failed", error);
          return null;
        }
      }

      /** 真正执行暂停并恢复音量 */
      async function finish() {
        if (!state.mode && !state.fading) return;
        clearFadeTimer();
        state.fading = false;
        splayer.player.pause();
        if (state.fadeSavedVolume !== null) {
          const restore = state.fadeSavedVolume;
          state.fadeSavedVolume = null;
          splayer.player.setVolume(restore);
          state.restoredVolume = restore;
        }
        resetState();
        await persist();
        try {
          await splayer.notify("睡眠定时已到，播放已暂停");
        } catch (error) {
          splayer.log.warn("[toolkit] sleep: notify failed", error);
        }
      }

      /** 渐出：把音量从 savedVolume 线性降到 0，再暂停 */
      async function startFade() {
        if (state.fading) return;
        const saved = await currentVolume();
        state.fading = true;
        state.fadeSavedVolume = saved === null ? 1 : saved;
        const totalSteps = Math.max(1, Math.round(state.fadeSeconds * 1000 / FADE_STEP_MS));
        let step = 1;
        const tick = async () => {
          if (!state.fading) return;
          const ratio = 1 - step / totalSteps;
          splayer.player.setVolume(clampVolume(state.fadeSavedVolume * ratio));
          step += 1;
          if (step > totalSteps) {
            await finish();
            return;
          }
          state.fadeTimer = clock.setTimeout(tick, FADE_STEP_MS);
        };
        await tick();
      }

      async function onCountdownTick() {
        const remaining = remainingMs();
        if (remaining === null) return;
        if (remaining <= 0) {
          await finish();
          return;
        }
        if (!state.fading && remaining <= state.fadeSeconds * 1000 && state.fadeSeconds > 0) {
          await startFade();
          return;
        }
        state.fadeTimer = clock.setTimeout(onCountdownTick, Math.min(remaining, 1000));
      }

      /** 启动倒计时（分钟） */
      async function startCountdown(minutes) {
        clearFadeTimer();
        state.mode = "countdown";
        state.fadeSeconds = readFadeSeconds();
        state.endAt = clock.now() + minutes * 60000;
        await persist();
        splayer.log.info("[toolkit] sleep: countdown started", minutes, "min");
        await onCountdownTick();
      }

      /** 设置为当前曲目播完后暂停 */
      async function startTrackEnd() {
        clearFadeTimer();
        state.mode = "trackEnd";
        state.endAt = 0;
        await persist();
        splayer.log.info("[toolkit] sleep: will pause after current track");
      }

      async function cancel() {
        const wasActive = !!state.mode;
        if (state.fading && state.fadeSavedVolume !== null) {
          splayer.player.setVolume(state.fadeSavedVolume);
        }
        resetState();
        await persist();
        return wasActive;
      }

      async function persist() {
        try {
          if (!state.mode) {
            await splayer.storage.remove(STORAGE.sleepState);
          } else {
            await splayer.storage.set(STORAGE.sleepState, {
              mode: state.mode,
              endAt: state.endAt,
              fadeSeconds: state.fadeSeconds,
            });
          }
        } catch (error) {
          splayer.log.warn("[toolkit] sleep: persist failed", error);
        }
      }

      /** 插件启动时恢复未到期的倒计时（宿主重启后仍有效） */
      async function restore() {
        if (!enabled()) return;
        let saved = null;
        try {
          saved = await splayer.storage.get(STORAGE.sleepState);
        } catch (error) {
          saved = null;
        }
        if (!saved || !saved.mode) return;
        if (saved.mode === "countdown" && Number.isFinite(saved.endAt) && saved.endAt > clock.now()) {
          state.mode = "countdown";
          state.endAt = saved.endAt;
          state.fadeSeconds = Number.isFinite(saved.fadeSeconds) ? saved.fadeSeconds : 0;
          await onCountdownTick();
        } else if (saved.mode === "trackEnd") {
          state.mode = "trackEnd";
        } else {
          await cancel();
        }
      }

      /** 只有看到 playing 后的真实 trackChange 才触发 trackEnd 暂停（避免插件就绪时补发的快照误触发） */
      let seenPlaying = false;
      /** 上一次见到的曲目标识：用于识破宿主在就绪 / 重新注册 menus 后重发的“当前曲目快照” */
      let currentTrackKey = "";

      /**
       * 由外部转发进来的播放事件
       * @param payload - 事件数据
       * @param isSnapshot - 是否宿主补发的当前播放快照（不是真实切歌）
       */
      function onTrackChange(payload, isSnapshot) {
        const track = payload && payload.track;
        if (track) {
          const key = trackKey(track);
          const repeated = key === currentTrackKey;
          currentTrackKey = key;
          if (repeated) return;
        }
        if (isSnapshot) return;
        if (state.mode === "trackEnd" && seenPlaying) {
          // 新曲目已经开始：立即暂停（手动切歌同样会触发，与旧版行为一致）
          splayer.log.info("[toolkit] sleep: track ended, pausing");
          finish();
        }
      }

      /**
       * 队列自然播完（不再切到下一首）时 state 变为 stopped，也要暂停收尾
       * @param payload - 事件数据
       * @param isSnapshot - 是否宿主补发的当前播放快照
       */
      async function onPlayStateChange(payload, isSnapshot) {
        if (payload && payload.state === "playing") seenPlaying = true;
        if (isSnapshot) return;
        if (state.mode !== "trackEnd" || !seenPlaying || !payload || payload.state === "playing") return;
        try {
          const status = await splayer.player.getStatus();
          if (status.isFinished || status.state === "stopped") await finish();
        } catch (error) {
          splayer.log.warn("[toolkit] sleep: status check failed", error);
        }
      }

      function describe() {
        if (state.mode === "countdown") {
          const remaining = remainingMs() || 0;
          return "睡眠定时：剩余 " + msToMinutes(remaining) + " 分钟";
        }
        if (state.mode === "trackEnd") return "睡眠定时：当前曲目播完后暂停";
        return "睡眠定时：未启用";
      }

      /** 设置开关被关闭时取消定时 */
      function onSettingChange(value) {
        if (value === false) cancel();
      }

      function menus() {
        return [
          { id: MENU.startSleep, label: "启动睡眠定时" },
          { id: MENU.cancelSleep, label: "取消睡眠定时" },
        ];
      }

      async function onMenuClick(menuId) {
        if (menuId === MENU.startSleep) {
          if (!enabled()) return { toast: "请先在插件设置中打开“睡眠定时”开关" };
          if (splayer.getSetting(SETTING.sleepMode) === "trackEnd") {
            await startTrackEnd();
          } else {
            await startCountdown(readMinutes());
          }
          return { toast: describe() };
        }
        if (menuId !== MENU.cancelSleep) return null;
        const wasActive = await cancel();
        return { toast: wasActive ? "已取消睡眠定时" : "当前没有进行中的睡眠定时" };
      }

      return {
        startCountdown,
        startTrackEnd,
        cancel,
        restore,
        onTrackChange,
        onPlayStateChange,
        onSettingChange,
        menus,
        onMenuClick,
        describe,
        _state: state,
      };
    }

    module.exports = { createSleepTimer };

  });
  // ---- features/volume-limiter.js ----
  __define("features/volume-limiter.js", function (module, exports, __load) {
    "use strict";

    /**
     * 音量上限 / 夜间模式
     * - 全局上限 volumeMax：任何时候音量都不会超过它。
     * - 夜间模式：在 volumeNightStart~volumeNightEnd（HH:MM，支持跨零点）内，上限降为 volumeNightMax。
     *
     * 宿主没有“音量变化”事件，也没有阻止用户调高音量的钩子，所以只能在
     * 切歌 / 恢复播放时读取 getStatus().volume 并把超限的音量压回上限。
     * 用到的宿主方法：player.getStatus(4, control)、player.setVolume(2, control)。
     */
    const { SETTING } = __load("../core/constants");

    function createVolumeLimiter(ctx) {
      const splayer = ctx.splayer;
      const state = { lastApplied: null };

      function enabled() {
        return splayer.getSetting(SETTING.volumeEnabled) === true;
      }

      /** 读取百分比设置并转为 0~1 */
      function readPercent(key, fallbackPercent) {
        const raw = Number(splayer.getSetting(key));
        const percent = Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : fallbackPercent;
        return percent / 100;
      }

      /** 解析 "HH:MM"，非法返回 null */
      function parseHm(value) {
        const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || "").trim());
        if (!match) return null;
        const h = Number(match[1]);
        const m = Number(match[2]);
        if (h > 23 || m > 59) return null;
        return h * 60 + m;
      }

      /** 当前时刻（分钟）是否落在 [start, end) 内，支持跨零点 */
      function inWindow(nowMinutes, start, end) {
        if (start === end) return true;
        if (start < end) return nowMinutes >= start && nowMinutes < end;
        return nowMinutes >= start || nowMinutes < end;
      }

      /** 当前生效的上限音量（0~1）及原因 */
      function currentCap(now) {
        const date = now ? new Date(now) : new Date();
        const nightOn = splayer.getSetting(SETTING.volumeNightEnabled) === true;
        if (nightOn) {
          const start = parseHm(splayer.getSetting(SETTING.volumeNightStart));
          const end = parseHm(splayer.getSetting(SETTING.volumeNightEnd));
          if (start !== null && end !== null) {
            const minutes = date.getHours() * 60 + date.getMinutes();
            if (inWindow(minutes, start, end)) {
              return { cap: readPercent(SETTING.volumeNightMax, 30), reason: "night" };
            }
          }
        }
        return { cap: readPercent(SETTING.volumeMax, 80), reason: "day" };
      }

      /** 读取当前音量并在超限时压回上限；返回是否做了调整 */
      async function enforce() {
        if (!enabled()) return null;
        let status;
        try {
          status = await splayer.player.getStatus();
        } catch (error) {
          splayer.log.warn("[toolkit] volume: getStatus failed", error);
          return null;
        }
        const volume = Number(status.volume);
        if (!Number.isFinite(volume)) return null;
        const { cap, reason } = currentCap();
        if (volume > cap + 1e-6) {
          splayer.player.setVolume(cap);
          state.lastApplied = { from: volume, to: cap, reason };
          splayer.log.info("[toolkit] volume: limited", volume, "->", cap, reason);
          return state.lastApplied;
        }
        return null;
      }

      function onTrackChange(payload) {
        if (payload && payload.track) enforce();
      }

      function onPlayStateChange(payload) {
        if (payload && payload.state === "playing") enforce();
      }

      /** 设置变化时立即重新应用（例如刚把上限调低） */
      function onSettingChange() {
        enforce();
      }

      function describe(now) {
        const { cap, reason } = currentCap(now);
        return "音量上限：" + Math.round(cap * 100) + "%（" + (reason === "night" ? "夜间" : "全天") + "）";
      }

      return { enforce, onTrackChange, onPlayStateChange, onSettingChange, describe, currentCap, inWindow, parseHm, _state: state };
    }

    module.exports = { createVolumeLimiter };

  });
  // ---- features/history.js ----
  __define("features/history.js", function (module, exports, __load) {
    "use strict";

    /**
     * 播放历史：用 storage 记录最近播放过的曲目，菜单可复制最近 N 条、清空。
     * 用到的宿主方法：player.on("trackChange")(2)、storage.get/set/remove(1)、menuClick(2, ui)。
     */
    const { SETTING, STORAGE, MENU } = __load("../core/constants");
    const { titleArtistsText, trackKey } = __load("../core/track");

    function createHistory(ctx) {
      const splayer = ctx.splayer;
      const state = { cache: null };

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

      function menus() {
        return [
          { id: MENU.copyHistory, label: "复制最近播放记录" },
          { id: MENU.clearHistory, label: "清空播放记录" },
        ];
      }

      async function onMenuClick(menuId) {
        if (menuId === MENU.copyHistory) {
          const text = await formatRecent(50);
          return { copyText: text, toast: "已复制最近播放记录" };
        }
        if (menuId === MENU.clearHistory) {
          await clear();
          return { toast: "已清空播放记录" };
        }
        return null;
      }

      return { record, clear, load, formatRecent, onTrackChange, onSettingChange, menus, onMenuClick, toEntry, _state: state };
    }

    module.exports = { createHistory };

  });
  // ---- features/track-menu.js ----
  __define("features/track-menu.js", function (module, exports, __load) {
    "use strict";

    /**
     * 歌曲菜单动作：复制歌名 / 歌手 / “歌名 - 歌手”，打开对应平台页面。
     * 用到的宿主方法：register.menus(2, ui)、on("menuClick")(2, ui)。
     */
    const { SETTING, MENU } = __load("../core/constants");
    const { artistsText, titleArtistsText, platformUrl } = __load("../core/track");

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

  });
  // ---- features/lyric-fallback.js ----
  __define("features/lyric-fallback.js", function (module, exports, __load) {
    "use strict";

    /**
     * 歌词补全：注册一个元数据扩展源，在内置歌词源 / 流媒体服务器都没有返回歌词时，
     * 由宿主按“歌名 + 歌手 + 专辑 + 时长”匹配本插件的搜索候选，再向本插件请求 musicLyric。
     * 这是官方文档 /plugins/source.md 描述的 "Metadata extensions" 流程，不是绕过宿主的变通。
     *
     * 歌词提供方：LRCLIB（https://lrclib.net，公开、无需密钥）。
     * 用到的宿主方法：register.sources(1)、on("musicSearch"/"musicLyric")(1)、request(1, network)。
     */
    const { SETTING, PLUGIN_VERSION } = __load("../core/constants");
    const { splitKeyword, keywordRelevance, artistMatchesKeyword } = __load("../core/text");

    const SOURCE_KEY = "toolkit-lyric";
    const LRCLIB_BASE = "https://lrclib.net/api";

    function createLyricFallback(ctx) {
      const splayer = ctx.splayer;

      function enabled() {
        return splayer.getSetting(SETTING.lyricEnabled) !== false;
      }

      async function lrclib(path, query) {
        const url = LRCLIB_BASE + path + (query ? "?" + query.toString() : "");
        const response = await splayer.request(url, {
          responseType: "json",
          timeout: 10000,
          headers: { "User-Agent": "SPlayerNextToolkit/" + PLUGIN_VERSION },
        });
        if (response.status < 200 || response.status >= 300) {
          throw new Error("lrclib http " + response.status);
        }
        return response.body;
      }

      /**
       * 转成宿主候选。宿主匹配器要求候选 singer 与曲目歌手字符串匹配；
       * 遇到繁简/译名差异（候选歌手与搜索关键词无字符重合）时，把原始关键词附在 singer 末尾作为匹配提示，
       * 歌名与时长仍由宿主原有规则把关。
       */
      function toCandidate(item, keyword) {
        const durationMs = Number(item.duration);
        const rawSinger = item.artistName || "";
        let singer = rawSinger;
        if (keyword) {
          if (!rawSinger) singer = keyword;
          else if (!artistMatchesKeyword(rawSinger, keyword)) singer = rawSinger + " " + keyword;
        }
        return {
          id: String(item.id),
          name: item.trackName || "",
          singer: singer,
          album: item.albumName || "",
          durationMs: Number.isFinite(durationMs) ? Math.round(durationMs * 1000) : undefined,
        };
      }

      /** 候选排序分：按宿主传入的 “歌名 歌手” 关键词整体计算歌名 / 歌手匹配 + 时间轴歌词加分 */
      function score(item, keyword) {
        return keywordRelevance(item.trackName, item.artistName, keyword, !!item.syncedLyrics);
      }

      async function onMusicSearch(req) {
        if (!enabled()) return { list: [] };
        // 宿主传入的 keyword 形如 “歌名 歌手1 歌手2”（单空格拼接，见宿主 metadata.ts），
        // 因此优先用 LRCLIB 的自由文本 q 参数；结构化 track_name/artist_name 只作后备。
        const keyword = String((req && req.keyword) || "").trim();
        const page = Math.max(1, Number(req && req.page) || 1);
        const limit = Math.min(50, Math.max(1, Number(req && req.limit) || 20));
        if (!keyword) return { list: [] };

        const { title, artist } = splitKeyword(keyword);
        const attempts = [new URLSearchParams({ q: keyword })];
        if (artist) attempts.push(new URLSearchParams({ track_name: title, artist_name: artist }));
        let items = [];
        for (let i = 0; i < attempts.length; i++) {
          try {
            const body = await lrclib("/search", attempts[i]);
            items = Array.isArray(body) ? body : [];
          } catch (error) {
            splayer.log.warn("[toolkit] lyric: search failed", error);
            items = [];
          }
          if (items.length) break;
        }
        if (!items.length) return { list: [] };
        items = items
          .map(function (item) { return { item: item, s: score(item, keyword) }; })
          .filter(function (x) { return x.s > 0; })
          .sort(function (a, b) { return b.s - a.s; })
          .map(function (x) { return x.item; });
        if (!items.length) return { list: [] };
        const start = (page - 1) * limit;
        const pageItems = items.slice(start, start + limit);
        return {
          list: pageItems.map(function (item) { return toCandidate(item, keyword); }),
          total: items.length,
          hasMore: start + pageItems.length < items.length,
        };
      }

      async function onMusicLyric(req) {
        if (!enabled()) throw new Error("lyric fallback disabled");
        const id = req && req.musicInfo && req.musicInfo.id;
        if (!id) throw new Error("no candidate id");
        try {
          const item = await lrclib("/get/" + encodeURIComponent(String(id)));
          const lyric = item.syncedLyrics || item.plainLyrics || "";
          if (!lyric) throw new Error("empty lyric");
          return { lyric: lyric };
        } catch (error) {
          splayer.log.warn("[toolkit] lyric: fetch failed", error);
          throw error;
        }
      }

      function sources() {
        if (!enabled()) return {};
        return {
          [SOURCE_KEY]: {
            name: "Toolkit 歌词补全（LRCLIB）",
            actions: ["musicSearch", "musicLyric"],
          },
        };
      }

      return { sources, onMusicSearch, onMusicLyric, score, toCandidate, SOURCE_KEY, LRCLIB_BASE };
    }

    module.exports = { createLyricFallback };

  });
  // ---- features/cover-fallback.js ----
  __define("features/cover-fallback.js", function (module, exports, __load) {
    "use strict";

    /**
     * 封面补全：宿主仅在曲目没有封面时才走插件回退（官方行为）。
     * search 候选可直接带 cover（API 5），宿主会直接使用；再提供 musicPic 作为后备。
     * 封面提供方：iTunes Search API（https://itunes.apple.com，公开、无需密钥）。
     * 用到的宿主方法：register.sources(1)、on("musicSearch"/"musicPic")(1)、request(1, network)。
     *
     * 地区区服：iTunes 默认（US）区服缺少部分华语/日文曲目，或用英文标题/当地译名返回；
     * 因此按宿主 locale 选择主区服（中文 → tw、日文 → jp、其余 → us），
     * 若主区服结果里没有同时命中歌名与歌手的候选，再用 tw 区服补搜一次并合并。
     */
    const { SETTING } = __load("../core/constants");
    const {
      keywordRelevance,
      titleMatchScore,
      artistMatchLevel,
      artistMatchesKeyword,
    } = __load("../core/text");

    const SOURCE_KEY = "toolkit-cover";
    const ITUNES_BASE = "https://itunes.apple.com/search";
    const ITUNES_LOOKUP = "https://itunes.apple.com/lookup";

    function createCoverFallback(ctx) {
      const splayer = ctx.splayer;

      function enabled() {
        return splayer.getSetting(SETTING.coverEnabled) !== false;
      }

      /** 把 100x100 的 artworkUrl 放大为 600x600 */
      function enlarge(url) {
        return String(url || "").replace(/\/\d+x\d+bb\./, "/600x600bb.");
      }

      /** 按宿主 locale 选择主区服（zh → 台湾区，ja → 日本区，其余 → 美国区） */
      function primaryCountry() {
        const locale = String(splayer.locale || "").toLowerCase();
        if (locale.indexOf("zh") === 0) return "tw";
        if (locale.indexOf("ja") === 0) return "jp";
        return "us";
      }

      async function itunesSearch(country, keyword) {
        const query = new URLSearchParams({
          term: keyword,
          media: "music",
          entity: "song",
          limit: "50",
          country: country,
        });
        const response = await splayer.request(ITUNES_BASE + "?" + query.toString(), {
          responseType: "json",
          timeout: 10000,
        });
        if (response.status < 200 || response.status >= 300) throw new Error("itunes http " + response.status);
        const body = response.body || {};
        return Array.isArray(body.results) ? body.results : [];
      }

      async function lookup(id, country) {
        const query = new URLSearchParams({ id: String(id), entity: "song" });
        if (country) query.set("country", country);
        const response = await splayer.request(ITUNES_LOOKUP + "?" + query.toString(), {
          responseType: "json",
          timeout: 10000,
        });
        if (response.status < 200 || response.status >= 300) throw new Error("itunes lookup http " + response.status);
        const body = response.body || {};
        return Array.isArray(body.results) ? body.results : [];
      }

      /** 计算单个候选的匹配分，并过滤掉歌名不相关的项 */
      function evaluate(results, keyword, country) {
        const out = [];
        for (let i = 0; i < results.length; i++) {
          const result = results[i];
          if (!result || !result.trackId) continue;
          const titleScore = titleMatchScore(result.trackName, keyword);
          if (titleScore <= 0) continue;
          const entry = {
            result: result,
            country: country,
            score: keywordRelevance(result.trackName, result.artistName, keyword, !!result.artworkUrl100),
            titleScore: titleScore,
            artistMatch: artistMatchLevel(result.artistName, keyword) > 0,
            rank: 0,
          };
          out.push(entry);
        }
        return out;
      }

      /** 合并多组候选：同一 trackId 去重；权重更高者优先，同分保持先出现的分组顺序 */
      function combine(groups) {
        const list = [];
        const index = new Map();
        for (let g = 0; g < groups.length; g++) {
          const group = groups[g];
          for (let i = 0; i < group.length; i++) {
            const entry = group[i];
            const id = String(entry.result.trackId);
            if (index.has(id)) {
              const at = index.get(id);
              if (entry.score > list[at].score) {
                entry.rank = list[at].rank;
                list[at] = entry;
              }
              continue;
            }
            entry.rank = list.length;
            index.set(id, list.length);
            list.push(entry);
          }
        }
        list.sort(function (a, b) { return b.score - a.score || a.rank - b.rank; });
        return list;
      }

      /** 转成宿主候选；歌手与关键词无字符重合时附上原关键词作为匹配提示（见 README） */
      function toCandidate(result, keyword, country) {
        const durationMs = Number(result.trackTimeMillis);
        const rawSinger = result.artistName || "";
        let singer = rawSinger;
        if (keyword) {
          if (!rawSinger) singer = keyword;
          else if (!artistMatchesKeyword(rawSinger, keyword)) singer = rawSinger + " " + keyword;
        }
        const candidate = {
          id: String(result.trackId),
          name: result.trackName || "",
          singer: singer,
          album: result.collectionName || "",
          durationMs: Number.isFinite(durationMs) ? Math.round(durationMs) : undefined,
          country: country,
        };
        if (result.artworkUrl100) candidate.cover = enlarge(result.artworkUrl100);
        return candidate;
      }

      /** 候选相关性分（供测试与排序） */
      function score(result, keyword) {
        return keywordRelevance(result.trackName, result.artistName, keyword, !!result.artworkUrl100);
      }

      async function onMusicSearch(req) {
        if (!enabled()) return { list: [] };
        const keyword = String((req && req.keyword) || "").trim();
        const page = Math.max(1, Number(req && req.page) || 1);
        const limit = Math.min(50, Math.max(1, Number(req && req.limit) || 20));
        if (!keyword) return { list: [] };

        const primary = primaryCountry();
        let primaryResults;
        try {
          primaryResults = await itunesSearch(primary, keyword);
        } catch (error) {
          splayer.log.warn("[toolkit] cover: search failed", error);
          return { list: [] };
        }
        const primaryEntries = evaluate(primaryResults, keyword, primary);

        // 主区服是 tw 时仅在没有歌名相关结果时回退 us；
        // 其他区服若没有同时命中歌名+歌手的结果（例如 US 区服没有华语原曲、JP 区服返回当地译名），再搜一次 tw。
        const needFallback = primary === "tw"
          ? primaryEntries.length === 0
          : !primaryEntries.some(function (e) { return e.artistMatch; });
        let altEntries = null;
        if (needFallback) {
          const alt = primary === "tw" ? "us" : "tw";
          try {
            altEntries = evaluate(await itunesSearch(alt, keyword), keyword, alt);
          } catch (error) {
            splayer.log.warn("[toolkit] cover: fallback search failed", error);
          }
        }
        const groups = altEntries ? [altEntries, primaryEntries] : [primaryEntries];
        const entries = combine(groups);
        if (!entries.length) return { list: [] };

        const start = (page - 1) * limit;
        const pageItems = entries.slice(start, start + limit);
        return {
          list: pageItems.map(function (entry) {
            return toCandidate(entry.result, keyword, entry.country);
          }),
          total: entries.length,
          hasMore: start + pageItems.length < entries.length,
        };
      }

      async function onMusicPic(req) {
        if (!enabled()) return { url: "" };
        const info = (req && req.musicInfo) || {};
        if (info.cover) return { url: info.cover };
        // 候选没有带 cover 时按 ID 用 lookup 接口重新查询
        if (!info.id) return { url: "" };
        try {
          const items = await lookup(info.id, info.country || primaryCountry());
          const hit = items[0];
          return { url: hit && hit.artworkUrl100 ? enlarge(hit.artworkUrl100) : "" };
        } catch (error) {
          splayer.log.warn("[toolkit] cover: lookup failed", error);
          return { url: "" };
        }
      }

      function sources() {
        if (!enabled()) return {};
        return {
          [SOURCE_KEY]: {
            name: "Toolkit 封面补全（iTunes）",
            actions: ["musicSearch", "musicPic"],
          },
        };
      }

      return {
        sources,
        onMusicSearch,
        onMusicPic,
        enlarge,
        search: itunesSearch,
        primaryCountry,
        evaluate,
        combine,
        score,
        toCandidate,
        SOURCE_KEY,
        ITUNES_BASE,
        ITUNES_LOOKUP,
      };
    }

    module.exports = { createCoverFallback };

  });
  // ---- index.js ----
  __define("index.js", function (module, exports, __load) {
    "use strict";

    /**
     * SPlayer Next Toolkit 入口：组装各功能模块、声明设置、注册能力并分发事件。
     * 本文件由 scripts/build.js 与 core/、features/ 一起打包为单文件插件。
     */
    const { PLUGIN_ID, PLUGIN_VERSION, API_LEVEL, SETTING } = __load("./core/constants");
    const { createClock } = __load("./core/clock");
    const { createSleepTimer } = __load("./features/sleep-timer");
    const { createVolumeLimiter } = __load("./features/volume-limiter");
    const { createHistory } = __load("./features/history");
    const { createTrackMenu } = __load("./features/track-menu");
    const { createLyricFallback } = __load("./features/lyric-fallback");
    const { createCoverFallback } = __load("./features/cover-fallback");

    /** 设置声明：每个功能一个开关，附该功能的参数 */
    function buildSettings() {
      return [
        { key: SETTING.sleepEnabled, type: "switch", label: "睡眠定时（用菜单启动）", default: false, description: "在歌曲右键菜单 / 播放栏更多菜单中选择“睡眠定时”后生效" },
        { key: SETTING.sleepMode, type: "select", label: "睡眠定时方式", default: "countdown", options: [ { label: "倒计时后暂停", value: "countdown" }, { label: "当前曲目播完后暂停", value: "trackEnd" } ] },
        { key: SETTING.sleepMinutes, type: "number", label: "倒计时（分钟）", default: 30, min: 1, max: 720 },
        { key: SETTING.sleepFadeSeconds, type: "number", label: "结束前音量渐出（秒）", default: 10, min: 0, max: 120 },

        { key: SETTING.menuEnabled, type: "switch", label: "歌曲菜单：复制信息 / 打开平台页面", default: true },

        { key: SETTING.historyEnabled, type: "switch", label: "记录播放历史", default: true, description: "保存在插件私有存储中，可通过菜单复制或清空" },
        { key: SETTING.historyLimit, type: "number", label: "播放历史最多保留（条）", default: 100, min: 10, max: 1000 },

        { key: SETTING.lyricEnabled, type: "switch", label: "歌词补全（LRCLIB）", default: true, description: "内置歌词源没有结果时，用歌名 / 歌手匹配在线歌词" },
        { key: SETTING.coverEnabled, type: "switch", label: "封面补全（iTunes）", default: true, description: "曲目没有封面时，用歌名 / 歌手匹配在线封面" },

        { key: SETTING.volumeEnabled, type: "switch", label: "音量上限", default: false, description: "切歌或继续播放时，把超过上限的音量压回上限" },
        { key: SETTING.volumeMax, type: "number", label: "最大音量（%）", default: 80, min: 10, max: 100 },
        { key: SETTING.volumeNightEnabled, type: "switch", label: "夜间模式", default: false },
        { key: SETTING.volumeNightMax, type: "number", label: "夜间最大音量（%）", default: 30, min: 0, max: 100 },
        { key: SETTING.volumeNightStart, type: "text", label: "夜间开始（HH:MM）", default: "23:00", placeholder: "23:00" },
        { key: SETTING.volumeNightEnd, type: "text", label: "夜间结束（HH:MM）", default: "07:00", placeholder: "07:00" },
      ];
    }

    /**
     * 创建插件实例。ctx 可注入假宿主与时钟，便于测试。
     * 返回各功能实例，供测试直接调用。
     */
    function createToolkit(ctx) {
      const splayer = ctx.splayer;
      const clock = createClock(ctx.clock);
      const context = { splayer: splayer, clock: clock };

      const sleep = createSleepTimer(context);
      const limiter = createVolumeLimiter(context);
      const history = createHistory(context);
      const menu = createTrackMenu(context);
      const lyric = createLyricFallback(context);
      const cover = createCoverFallback(context);

      /** 汇总菜单：歌曲动作 + 睡眠定时 + 播放历史 */
      function buildMenus() {
        return [].concat(menu.menus(), sleep.menus(), history.menus());
      }

      /** 汇总元数据扩展源 */
      function buildSources() {
        return Object.assign({}, lyric.sources(), cover.sources());
      }

      /** 唯一的 menuClick 处理器（重复注册会覆盖，所以统一分发） */
      async function onMenuClick(req) {
        const menuId = req && req.menuId;
        const track = (req && req.track) || null;
        let res = await menu.onMenuClick(menuId, track);
        if (res) return res;
        res = await sleep.onMenuClick(menuId);
        if (res) return res;
        res = await history.onMenuClick(menuId);
        if (res) return res;
        return {};
      }

      /** 每次调用 register 后，宿主都会向已就绪插件补发一次当前播放快照（trackChange + playStateChange）。
       *  这里记录待消费的快照数，让事件分发器把对应事件标记为快照，避免误当成真实切歌。 */
      let pendingSnapshots = 0;
      let inSnapshot = false;

      function registerAll() {
        pendingSnapshots += 1;
        splayer.register({
          sources: buildSources(),
          events: ["trackChange", "playStateChange"],
          controls: true,
          settings: buildSettings(),
          menus: buildMenus(),
        });
      }

      /** 设置变化：只有影响菜单项的设置（menuEnabled）才重新注册 menus。
       *  - register 的 menus 字段会整体替换，但已就绪插件每次 register 时宿主都会补发一次当前播放快照；
       *    因此其它设置变化不调用 register，避免多余快照（真实行为见宿主 registry.onRegistered）。
       *  - sources 不在这里重注册：文档说明 sources 每次脚本加载只声明一次，
       *    运行时关闭歌词 / 封面开关由各 handler 自己返回空结果。 */
      function onSettingChange(key, value) {
        if (key === SETTING.menuEnabled) {
          pendingSnapshots += 1;
          splayer.register({ menus: buildMenus() });
        }
        switch (key) {
          case SETTING.sleepEnabled: sleep.onSettingChange(value); break;
          case SETTING.historyEnabled: history.onSettingChange(value); break;
          case SETTING.volumeEnabled:
          case SETTING.volumeMax:
          case SETTING.volumeNightEnabled:
          case SETTING.volumeNightMax:
          case SETTING.volumeNightStart:
          case SETTING.volumeNightEnd:
            limiter.onSettingChange(value);
            break;
          default: break;
        }
      }

      function start() {
        registerAll();
        Object.keys(SETTING).forEach(function (name) {
          splayer.onSettingChange(SETTING[name], function (value) { onSettingChange(SETTING[name], value); });
        });

        splayer.player.on("trackChange", function (data) {
          let snapshot = false;
          if (pendingSnapshots > 0 && !inSnapshot) {
            snapshot = true;
            inSnapshot = true;
          }
          sleep.onTrackChange(data, snapshot);
          limiter.onTrackChange(data);
          history.onTrackChange(data, snapshot);
        });
        splayer.player.on("playStateChange", function (data) {
          let snapshot = false;
          if (inSnapshot) {
            snapshot = true;
            inSnapshot = false;
            pendingSnapshots = Math.max(0, pendingSnapshots - 1);
          }
          sleep.onPlayStateChange(data, snapshot);
          limiter.onPlayStateChange(data);
        });

        splayer.on("menuClick", onMenuClick);
        splayer.on("musicSearch", async function (req) {
          const source = req && req.source;
          if (source === cover.SOURCE_KEY) return cover.onMusicSearch(req);
          return lyric.onMusicSearch(req);
        });
        splayer.on("musicLyric", function (req) { return lyric.onMusicLyric(req); });
        splayer.on("musicPic", function (req) { return cover.onMusicPic(req); });

        sleep.restore();
        limiter.enforce();
        splayer.log.info("[toolkit] ready", PLUGIN_VERSION, "apiLevel", splayer.apiLevel);
      }

      return { start, registerAll, onMenuClick, onSettingChange, buildMenus, buildSources, buildSettings,
        sleep: sleep, limiter: limiter, history: history, menu: menu, lyric: lyric, cover: cover };
    }

    module.exports = { createToolkit, buildSettings, PLUGIN_ID, PLUGIN_VERSION, API_LEVEL };

  });
  var toolkit = __load.call({ __id: "index.js" }, "./index.js");
  toolkit.createToolkit({ splayer: splayer }).start();
})();
