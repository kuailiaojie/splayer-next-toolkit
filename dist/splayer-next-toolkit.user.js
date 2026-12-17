/**
 * @name SPlayer Next Toolkit
 * @id kxin.splayer-next-toolkit
 * @version 1.1.0
 * @description 让 SPlayer Next 更接近旧版体验：菜单一键定时关闭、播放记录、歌曲链接 / 热门评论 / 歌词复制、歌词/封面补全、音量渐入与上限
 * @author kxin
 * @homepage https://github.com/kuailiaojie/splayer-next-toolkit
 * @updateUrl https://raw.githubusercontent.com/kuailiaojie/splayer-next-toolkit/master/dist/splayer-next-toolkit.user.js
 * @changelog v1.1.0：菜单精简：一键定时关闭（记住上次时长、更多时长展开）、复制歌名-歌手 / 歌曲链接、复制热门评论、最近播放展开；新增切歌音量渐入与歌词复制；设置项压缩到 12 项
 * @apiLevel 5
 * @grant network control ui api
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
     * 插件常量：ID、版本、存储键、设置键、菜单 ID。
     * 所有功能模块共用，避免各自硬编码字符串。
     */
    const PLUGIN_ID = "kxin.splayer-next-toolkit";
    const PLUGIN_VERSION = "1.1.0";

    /** 宿主 API 级别：取所有功能所用方法与字段的最低要求。
     *  getStatus / notify / api.call 需 4；musicSearch 候选的 cover 字段与 total / hasMore 需 5，故为 5。 */
    const API_LEVEL = 5;

    /** 设置键（设置页保持 12 项以内；预设列表 / 渐入时长等默认值合理的不暴露） */
    const SETTING = Object.freeze({
      sleepMenuEnabled: "sleepMenuEnabled",
      sleepMinutes: "sleepMinutes",
      sleepFadeSeconds: "sleepFadeSeconds",

      historyEnabled: "historyEnabled",
      historyLimit: "historyLimit",

      lyricEnabled: "lyricEnabled",
      coverEnabled: "coverEnabled",

      fadeInEnabled: "fadeInEnabled",

      volumeEnabled: "volumeEnabled",
      volumeMax: "volumeMax",
      volumeNightEnabled: "volumeNightEnabled",
      volumeNightRange: "volumeNightRange",
    });

    /** 存储键 */
    const STORAGE = Object.freeze({
      history: "playHistory",
      sleepState: "sleepState",
      sleepLastMinutes: "sleepLastMinutes",
    });

    /** 内置平台展示名与歌曲页面 URL 模板 */
    const PLATFORM_NAME = Object.freeze({
      netease: "网易云音乐",
      qqmusic: "QQ 音乐",
      kugou: "酷狗音乐",
    });

    const PLATFORM_URL = Object.freeze({
      netease: "https://music.163.com/song?id={id}",
      qqmusic: "https://y.qq.com/n/ryqq/songDetail/{id}",
      kugou: "https://www.kugou.com/song/#hash={id}",
    });

    /** 菜单 ID */
    const MENU = Object.freeze({
      copyTitleArtists: "copyTitleArtists",
      copyLink: "copyLink",
      openPlatform: "openPlatform",
      commentCopyHot: "commentCopyHot",

      /** 定时关闭 */
      sleepStart: "sleepStart",
      sleepPresetPrefix: "sleepPreset",
      sleepMore: "sleepMore",
      sleepCollapse: "sleepCollapse",
      sleepTrackEnd: "sleepTrackEnd",
      sleepCancel: "sleepCancel",

      /** 歌词 */
      lyricMore: "lyricMore",
      copyLyric: "copyLyric",
      copyLyricLine: "copyLyricLine",
      lyricCollapse: "lyricCollapse",

      /** 最近播放 */
      historyMore: "historyMore",
      copyHistory: "copyHistory",
      clearHistory: "clearHistory",
      historyCollapse: "historyCollapse",
    });

    module.exports = {
      PLUGIN_ID,
      PLUGIN_VERSION,
      API_LEVEL,
      SETTING,
      STORAGE,
      PLATFORM_NAME,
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
     * 定时关闭（旧版用词；菜单与通知里统一叫「定时关闭」，不出现「睡眠」或英文）
     *
     * 菜单按「日常一步可达，不常用项不占位」设计成收起 / 展开 / 进行中三种状态：
     *   收起（默认）：「⏱ N 分钟后关闭」「播完当前歌曲后关闭」「更多时长 ▸」
     *       —— 第 1 条一键启动，N 取上次用过的时长（首次为设置里的「默认关闭时长」，默认 30） *   展开（点过「更多时长 ▸」）：固定预设 15/30/45/60/90/120 逐条直接启动（排除第 1 条正在用的时长）+「◂ 收起」
     *       —— 宿主 menuClick 只能返回 toast / openUrl / copyText，没有选项列表或子菜单，
     *          所以用「切换菜单状态并重新注册」代替弹窗；展开状态只存模块变量，重启后回到收起
     *   进行中：只留「⏱ 取消定时关闭（还剩 N 分钟）」1 条，其它定时项全部隐藏；取消后回到收起
     *
     * 倒计时最后 N 秒音量线性渐出，暂停后恢复原音量；到点前 60 秒用宿主 notify 提醒一次。
     * 每次菜单文案变化都会重新 register({ menus })，宿主会补发当前播放快照；
     * 入口层用 pendingSnapshots 把快照标记出来，避免误触发播完暂停 / 历史 / 渐入。
     *
     * 用到的宿主方法：player.getStatus(4, control)、player.setVolume(2, control)、
     * player.pause(2, control)、notify(4, ui)、storage(1)、player.on(2)、register.menus(2, ui)。
     */
    const { SETTING, STORAGE, MENU } = __load("../core/constants");
    const { trackKey } = __load("../core/track");

    /** 渐出阶段每步间隔（毫秒） */
    const FADE_STEP_MS = 1000;
    /** 到点前多少毫秒发提醒 */
    const REMIND_BEFORE_MS = 60000;
    /** 预设列表固定，不暴露为设置（默认值合理，减少设置页噪音） */
    const PRESETS = [15, 30, 45, 60, 90, 120];
    const DEFAULT_MINUTES = 30;

    function createSleepTimer(ctx) {
      const splayer = ctx.splayer;
      const clock = ctx.clock;
      const state = {
        mode: null, // "countdown" | "trackEnd"
        endAt: 0,
        fadeSeconds: 0,
        reminded: false,
        fadeTimer: null,
        fadeSavedVolume: null,
        fading: false,
        restoredVolume: null,
        lastMenuMinute: null,
        expanded: false, // 「更多时长 ▸」展开状态，只存内存
        rememberedMinutes: null, // 上次用过并记住的时长；null 表示还没选过
      };

      function enabled() {
        return splayer.getSetting(SETTING.sleepMenuEnabled) !== false;
      }

      /** 展开状态下的预设列表（固定） */
      function readPresets() {
        return PRESETS.slice();
      }

      function clampMinutes(raw) {
        const n = Math.round(Number(raw));
        if (!Number.isFinite(n) || n <= 0) return DEFAULT_MINUTES;
        return Math.min(720, n);
      }

      /** 第 1 条菜单使用的时长：上次点过「更多时长」里选的值优先，否则用设置里的「默认关闭时长」 */
      function readMinutes() {
        if (state.rememberedMinutes !== null) return state.rememberedMinutes;
        return clampMinutes(splayer.getSetting(SETTING.sleepMinutes));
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
        state.reminded = false;
        state.lastMenuMinute = null;
      }

      function remainingMs() {
        if (state.mode !== "countdown" || !state.endAt) return null;
        return Math.max(0, state.endAt - clock.now());
      }

      function remainingMinutes() {
        const remaining = remainingMs();
        if (remaining === null) return null;
        return Math.max(1, Math.ceil(remaining / 60000));
      }

      /** 通知入口层重新注册菜单（会触发一次宿主播放快照，入口层已做快照门控）。
       *  定时菜单总开关关闭时，入口层已同步刷新过菜单，这里不再重复注册 */
      function notifyMenus() {
        if (!enabled()) return;
        if (typeof ctx.refreshMenus !== "function") return;
        try {
          ctx.refreshMenus();
        } catch (error) {
          splayer.log.warn("[toolkit] sleep: refresh menus failed", error);
        }
      }

      async function notify(message) {
        try {
          await splayer.notify(message);
        } catch (error) {
          splayer.log.warn("[toolkit] sleep: notify failed", error);
        }
      }

      /** 收起 3 条 / 展开 ≤ 6 条 / 进行中 1 条；不用 ✓ 标记，直接显示用户关心的剩余时间 */
      function menus() {
        if (!enabled()) return [];
        if (state.mode === "countdown") {
          return [{ id: MENU.sleepCancel, label: "⏱ 取消定时关闭（还剩 " + remainingMinutes() + " 分钟）" }];
        }
        if (state.mode === "trackEnd") {
          return [{ id: MENU.sleepCancel, label: "取消定时关闭（播完当前歌曲后）" }];
        }
        if (state.expanded) {
          const current = readMinutes();
          const list = readPresets()
            .filter(function (minutes) { return minutes !== current; })
            .map(function (minutes) {
              return { id: MENU.sleepPresetPrefix + minutes, label: minutes + " 分钟后关闭" };
            });
          list.push({ id: MENU.sleepCollapse, label: "◂ 收起" });
          return list;
        }
        const list = [
          { id: MENU.sleepStart, label: "⏱ " + readMinutes() + " 分钟后关闭" },
          { id: MENU.sleepTrackEnd, label: "播完当前歌曲后关闭" },
          { id: MENU.sleepMore, label: "更多时长 ▸" },
        ];
        return list;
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

      /** 记住本次使用的时长：下次第 1 条菜单直接用它（宿主没有写设置的方法，所以存插件私有存储） */
      async function rememberMinutes(minutes) {
        state.rememberedMinutes = clampMinutes(minutes);
        try {
          await splayer.storage.set(STORAGE.sleepLastMinutes, state.rememberedMinutes);
        } catch (error) {
          splayer.log.warn("[toolkit] sleep: remember minutes failed", error);
        }
      }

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
        state.expanded = false;
        await persist();
        notifyMenus();
        await notify("定时关闭已到，播放已暂停");
      }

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
        const minute = Math.max(1, Math.ceil(remaining / 60000));
        if (minute !== state.lastMenuMinute) {
          state.lastMenuMinute = minute;
          notifyMenus();
        }
        if (!state.reminded && remaining <= REMIND_BEFORE_MS) {
          state.reminded = true;
          await notify("定时关闭将在 1 分钟后暂停播放");
        }
        if (!state.fading && state.fadeSeconds > 0 && remaining <= state.fadeSeconds * 1000) {
          await startFade();
          return;
        }
        state.fadeTimer = clock.setTimeout(onCountdownTick, Math.min(remaining, 1000));
      }

      /** 启动倒计时并记住这个时长；启动后菜单自动收起 */
      async function startCountdown(minutes) {
        clearFadeTimer();
        state.mode = "countdown";
        state.endAt = clock.now() + minutes * 60000;
        state.fadeSeconds = readFadeSeconds();
        state.fading = false;
        state.fadeSavedVolume = null;
        state.reminded = false;
        state.lastMenuMinute = Math.max(1, Math.ceil(minutes));
        state.expanded = false;
        await Promise.all([persist(), rememberMinutes(minutes)]);
        notifyMenus();
        splayer.log.info("[toolkit] sleep: countdown started", minutes, "min");
        await onCountdownTick();
      }

      async function startTrackEnd() {
        clearFadeTimer();
        state.mode = "trackEnd";
        state.endAt = 0;
        state.fading = false;
        state.fadeSavedVolume = null;
        state.reminded = false;
        state.lastMenuMinute = null;
        state.expanded = false;
        await persist();
        notifyMenus();
        splayer.log.info("[toolkit] sleep: will pause after current track");
      }

      async function cancel() {
        const wasActive = !!state.mode;
        if (state.fading && state.fadeSavedVolume !== null) {
          splayer.player.setVolume(state.fadeSavedVolume);
        }
        resetState();
        state.expanded = false;
        await persist();
        notifyMenus();
        return wasActive;
      }

      /** 插件启动：读回上次用过的时长，恢复未到期的定时（宿主重启后仍有效） */
      async function restore() {
        try {
          const remembered = Number(await splayer.storage.get(STORAGE.sleepLastMinutes));
          if (Number.isFinite(remembered) && remembered > 0) state.rememberedMinutes = clampMinutes(remembered);
        } catch (error) {
          splayer.log.debug("[toolkit] sleep: restore last minutes skipped", error);
        }
        if (!enabled()) {
          try {
            await splayer.storage.remove(STORAGE.sleepState);
          } catch (error) {
            splayer.log.warn("[toolkit] sleep: clear disabled state failed", error);
          }
          return;
        }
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
          state.reminded = false;
          state.lastMenuMinute = remainingMinutes();
          notifyMenus();
          await onCountdownTick();
        } else if (saved.mode === "trackEnd") {
          state.mode = "trackEnd";
          state.fadeSeconds = Number.isFinite(saved.fadeSeconds) ? saved.fadeSeconds : 0;
          state.lastMenuMinute = null;
          notifyMenus();
        } else {
          await cancel();
        }
      }

      /** 只有看到 playing 后的真实 trackChange 才触发 trackEnd 暂停（避免就绪/重注册快照误触发） */
      let seenPlaying = false;
      let currentTrackKey = "";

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
          splayer.log.info("[toolkit] sleep: track ended, pausing");
          finish();
        }
      }

      /** 队列自然播完（不再切歌）时 state 变为 stopped，也要收尾 */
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
        if (state.mode === "countdown") return "定时关闭：剩余 " + remainingMinutes() + " 分钟";
        if (state.mode === "trackEnd") return "定时关闭：播完当前歌曲后暂停";
        return "定时关闭：未启用";
      }

      /** 设置变化：关闭开关取消定时；预设 / 默认时长变化刷新菜单文案。
       *  开关本身的菜单显隐由入口层同步刷新，这里只做状态收尾 */
      function onSettingChange(key, value) {
        if (key === SETTING.sleepMenuEnabled) {
          if (value === false) cancel();
          return;
        }
        if (key === SETTING.sleepMinutes) notifyMenus();
      }

      function isFading() {
        return state.fading;
      }

      /** 展开 / 收起只切换菜单状态，不启动定时 */
      function setExpanded(value) {
        state.expanded = !!value;
        notifyMenus();
      }

      async function onMenuClick(menuId) {
        if (!enabled()) return { toast: "定时关闭已在设置中关闭" };
        if (menuId === MENU.sleepCancel) {
          const wasActive = await cancel();
          return { toast: wasActive ? "已取消定时关闭" : "当前没有进行中的定时关闭" };
        }
        if (menuId === MENU.sleepMore) {
          setExpanded(true);
          return { toast: "请选择时长" };
        }
        if (menuId === MENU.sleepCollapse) {
          setExpanded(false);
          return { toast: "已收起" };
        }
        if (menuId === MENU.sleepTrackEnd) {
          await startTrackEnd();
          return { toast: "播完这首歌后关闭" };
        }
        if (menuId === MENU.sleepStart) {
          const minutes = readMinutes();
          await startCountdown(minutes);
          return { toast: "将在 " + minutes + " 分钟后关闭" };
        }
        if (typeof menuId === "string" && menuId.indexOf(MENU.sleepPresetPrefix) === 0) {
          const minutes = clampMinutes(menuId.slice(MENU.sleepPresetPrefix.length));
          await startCountdown(minutes);
          return { toast: "将在 " + minutes + " 分钟后关闭" };
        }
        return null;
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
        isFading,
        readPresets,
        readMinutes,
        setExpanded,
        _state: state,
      };
    }

    module.exports = { createSleepTimer, PRESETS, REMIND_BEFORE_MS };

  });
  // ---- features/volume-limiter.js ----
  __define("features/volume-limiter.js", function (module, exports, __load) {
    "use strict";

    /**
     * 音量上限 / 夜间降低上限
     * - 全局上限 volumeMax：任何时候音量都不会超过它。
     * - 夜间：在 volumeNightRange（"HH:MM-HH:MM"，支持跨零点）内，上限降为「音量上限」的一半。
     *
     * 宿主没有“音量变化”事件，也没有阻止用户调高音量的钩子，所以只能在
     * 切歌 / 恢复播放时读取 getStatus().volume 并把超限的音量压回上限。
     * 用到的宿主方法：player.getStatus(4, control)、player.setVolume(2, control)。
     */
    const { SETTING } = __load("../core/constants");

    const DEFAULT_RANGE = "23:00-07:00";
    const NIGHT_RATIO = 0.5;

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

      /** 解析 "HH:MM-HH:MM"（允许两端有空格），非法返回 null */
      function parseRange(value) {
        const match = /^\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\s*$/.exec(String(value || ""));
        if (!match) return null;
        const start = parseHm(match[1]);
        const end = parseHm(match[2]);
        if (start === null || end === null) return null;
        return { start: start, end: end };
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
        const dayCap = readPercent(SETTING.volumeMax, 80);
        if (splayer.getSetting(SETTING.volumeNightEnabled) === true) {
          const range = parseRange(splayer.getSetting(SETTING.volumeNightRange));
          if (range) {
            const minutes = date.getHours() * 60 + date.getMinutes();
            if (inWindow(minutes, range.start, range.end)) {
              return { cap: dayCap * NIGHT_RATIO, reason: "night" };
            }
          }
        }
        return { cap: dayCap, reason: "day" };
      }

      /** 按当前上限约束任意音量（未启用上限时仅做 0~1 夹取）；供音量渐入等模块复用，避免互相打架 */
      function capVolume(value) {
        const v = Number(value);
        const volume = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
        if (!enabled()) return volume;
        return Math.min(volume, currentCap().cap);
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

      return { enforce, capVolume, onTrackChange, onPlayStateChange, onSettingChange, describe, currentCap, inWindow, parseHm, parseRange, DEFAULT_RANGE, NIGHT_RATIO, _state: state };
    }

    module.exports = { createVolumeLimiter };

  });
  // ---- features/volume-fade.js ----
  __define("features/volume-fade.js", function (module, exports, __load) {
    "use strict";

    /**
     * 音量渐入：切歌或从暂停恢复播放时，把音量从 0 平滑升到当前目标音量。
     * 与音量上限、定时关闭渐出协调：
     *  - 目标音量经 limiter.capVolume 约束（先 enforce 一次，避免超过上限）。
     *  - 定时关闭正在渐出时跳过渐入，避免两边同时写音量。
     *  - 宿主没有“暂停前”钩子，用户点暂停时声音已经停止，无法在暂停前淡出；
     *    本模块在暂停事件时取消渐入并恢复目标音量（真正的淡出暂停仍由定时关闭做）。
     *
     * 用到的宿主方法：player.getStatus(4, control)、player.setVolume(2, control)、player.on(2)。
     */
    const { SETTING } = __load("../core/constants");

    const STEP_MS = 50;
    /** 渐入总时长固定 600 毫秒：默认值合理，不暴露为设置项 */
    const FADE_MS = 600;

    function createVolumeFade(ctx) {
      const splayer = ctx.splayer;
      const clock = ctx.clock;
      let timer = null;
      let token = 0;
      let pending = false;
      let active = false;
      let target = 0;
      let lastStartAt = -Infinity;

      function enabled() {
        return splayer.getSetting(SETTING.fadeInEnabled) === true;
      }

      function readMs() {
        return FADE_MS;
      }

      function clamp(v) {
        if (!Number.isFinite(v)) return 0;
        return Math.max(0, Math.min(1, v));
      }

      function clearTimer() {
        if (timer !== null) {
          clock.clearTimeout(timer);
          timer = null;
        }
      }

      /** 取消进行中的渐入；restore=true 时恢复目标音量 */
      function cancel(restore) {
        const wasRunning = active || pending;
        token += 1;
        clearTimer();
        active = false;
        pending = false;
        if (restore && wasRunning) {
          splayer.player.setVolume(clamp(target));
        }
      }

      async function start() {
        if (!enabled()) return;
        if (ctx.sleep && ctx.sleep.isFading()) return;
        if (pending) return;
        if (active) {
          if (clock.now() - lastStartAt < 100) return;
          cancel(false);
        }
        pending = true;
        lastStartAt = clock.now();
        const my = ++token;
        try {
          if (ctx.limiter) {
            try {
              await ctx.limiter.enforce();
            } catch (error) {
              splayer.log.warn("[toolkit] fade: enforce failed", error);
            }
          }
          const status = await splayer.player.getStatus();
          if (my !== token) return;
          pending = false;
          const volume = Number(status.volume);
          if (!Number.isFinite(volume) || volume <= 0) return;
          target = ctx.limiter ? ctx.limiter.capVolume(volume) : clamp(volume);
          if (target <= 0) return;
          const steps = Math.max(1, Math.round(readMs() / STEP_MS));
          active = true;
          splayer.player.setVolume(0);
          let step = 1;
          const tick = () => {
            if (my !== token) return;
            const next = target * Math.min(1, step / steps);
            splayer.player.setVolume(next);
            if (step >= steps) {
              active = false;
              timer = null;
              return;
            }
            step += 1;
            timer = clock.setTimeout(tick, STEP_MS);
          };
          timer = clock.setTimeout(tick, STEP_MS);
        } catch (error) {
          if (my === token) pending = false;
          splayer.log.warn("[toolkit] fade: start failed", error);
        }
      }

      function onTrackChange(payload, isSnapshot) {
        if (!payload || !payload.track || isSnapshot) return;
        start();
      }

      function onPlayStateChange(payload, isSnapshot) {
        if (!payload || isSnapshot) return;
        if (payload.state === "playing") {
          start();
        } else if (payload.state === "paused" || payload.state === "stopped" || payload.state === "idle") {
          cancel(true);
        }
      }

      function onSettingChange(value) {
        if (value === false) cancel(true);
      }

      function describe() {
        return describeAt(clock.now());
      }

      function describeAt(now) {
        if (!enabled()) return "音量渐入：未启用";
        const ms = readMs();
        return "音量渐入：" + ms + " 毫秒（切歌 / 恢复播放时）";
      }

      return { start, cancel, onTrackChange, onPlayStateChange, onSettingChange, describe, _state: { get active() { return active; }, get target() { return target; }, get timer() { return timer; } } };
    }

    module.exports = { createVolumeFade, STEP_MS, FADE_MS };

  });
  // ---- features/history.js ----
  __define("features/history.js", function (module, exports, __load) {
    "use strict";

    /**
     * 播放记录：用 storage 记录最近播放过的曲目；菜单收起时只占 1 条「最近播放 ▸」，
     * 点开后才显示「复制最近 50 首」「清空记录」「◂ 收起」（与定时关闭同一套展开机制）。
     * 用到的宿主方法：player.on("trackChange")(2)、storage.get/set/remove(1)、menuClick(2, ui)。
     */
    const { SETTING, STORAGE, MENU } = __load("../core/constants");
    const { titleArtistsText, trackKey } = __load("../core/track");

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

  });
  // ---- features/track-menu.js ----
  __define("features/track-menu.js", function (module, exports, __load) {
    "use strict";

    /**
     * 歌曲菜单动作：「复制歌名 - 歌手」「复制歌曲链接」（歌名 - 歌手 + 平台页面地址，可直接粘贴分享）。
     * 旧版单独的「复制歌名」「复制歌手」已合并：90% 的复制场景要的就是「歌名 - 歌手」这一条。
     * 用到的宿主方法：register.menus(2, ui)、on("menuClick")(2, ui)。
     */
    const { MENU } = __load("../core/constants");
    const { platformUrl, titleArtistsText } = __load("../core/track");
    function createTrackMenu(ctx) {
      function menus() {
        return [
          { id: MENU.copyTitleArtists, label: "复制歌名 - 歌手" },
          { id: MENU.copyLink, label: "复制歌曲链接" },
        ];
      }

      /** 「在浏览器中打开」排在评论 / 定时之后，单独一个方法供入口层按顺序拼接 */
      function openMenu() {
        return { id: MENU.openPlatform, label: "在浏览器中打开" };
      }

      async function onOpen(menuId, track) {
        if (menuId !== MENU.openPlatform) return null;
        const url = platformUrl(track);
        return url ? { openUrl: url } : { toast: "这首歌没有网页版" };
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

      return { menus, openMenu, onOpen, onMenuClick, shareText };
    }

    module.exports = { createTrackMenu };

  });
  // ---- features/comment-tools.js ----
  __define("features/comment-tools.js", function (module, exports, __load) {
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
    const { MENU, PLATFORM_NAME } = __load("../core/constants");
    const { artistsText } = __load("../core/track");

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
  // ---- features/lyric-tools.js ----
  __define("features/lyric-tools.js", function (module, exports, __load) {
    "use strict";

    /**
     * 歌词工具：把宿主已经解析好的歌词整段或当前句复制出来。
     * 宿主在 lyricChange 里给出完整 LyricLine[]（含翻译 / 音译），lineChange 给出当前行下标；
     * 插件只做缓存与拼接，不再自己请求歌词。
     * 菜单收起时只占 1 条「歌词 ▸」，展开后「复制歌词」「复制当前句」「◂ 收起」。
     * 用到的宿主方法：player.on("lyricChange" / "lineChange")(2)、register.menus(2, ui)、on("menuClick")(2, ui)。
     */
    const { MENU } = __load("../core/constants");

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
    const { createVolumeFade } = __load("./features/volume-fade");
    const { createHistory } = __load("./features/history");
    const { createTrackMenu } = __load("./features/track-menu");
    const { createCommentTools } = __load("./features/comment-tools");
    const { createLyricFallback } = __load("./features/lyric-fallback");
    const { createCoverFallback } = __load("./features/cover-fallback");
    const { createLyricTools } = __load("./features/lyric-tools");

    /** 设置声明：保持 12 项以内，每项说明「对用户意味着什么」，不写实现细节与产品名 */
    function buildSettings() {
      return [
        {
          key: SETTING.sleepMenuEnabled,
          type: "switch",
          label: "定时关闭",
          default: true,
          description: "在歌曲菜单里显示「N 分钟后关闭」等定时项；关闭后隐藏这些菜单",
        },
        {
          key: SETTING.sleepMinutes,
          type: "number",
          label: "默认关闭时长",
          default: 30,
          min: 1,
          max: 720,
          description: "菜单第一键使用的分钟数；点「更多时长」选过的时长会成为新的默认",
        },
        {
          key: SETTING.sleepFadeSeconds,
          type: "number",
          label: "关闭前音量渐淡",
          default: 10,
          min: 0,
          max: 120,
          description: "最后几秒把音量慢慢降到 0 再暂停；填 0 表示到点直接暂停",
        },

        {
          key: SETTING.historyEnabled,
          type: "switch",
          label: "播放记录",
          default: true,
          description: "自动记下最近播过的歌，可从菜单一键复制出来",
        },
        {
          key: SETTING.historyLimit,
          type: "number",
          label: "播放记录保留条数",
          default: 100,
          min: 10,
          max: 1000,
        },

        {
          key: SETTING.lyricEnabled,
          type: "switch",
          label: "歌词补全",
          default: true,
          description: "内置源找不到歌词时自动联网查找",
        },
        {
          key: SETTING.coverEnabled,
          type: "switch",
          label: "封面补全",
          default: true,
          description: "歌曲没有封面时自动联网匹配",
        },

        {
          key: SETTING.fadeInEnabled,
          type: "switch",
          label: "切歌时音量渐入",
          default: false,
          description: "每首歌开始时从无声平滑升到当前音量，避免突然响起",
        },

        {
          key: SETTING.volumeEnabled,
          type: "switch",
          label: "音量上限",
          default: false,
          description: "切歌或继续播放时，把超过上限的音量压回上限",
        },
        {
          key: SETTING.volumeMax,
          type: "number",
          label: "音量上限",
          default: 80,
          min: 10,
          max: 100,
        },
        {
          key: SETTING.volumeNightEnabled,
          type: "switch",
          label: "夜间降低音量上限",
          default: false,
          description: "夜间时段内上限自动减半",
        },
        {
          key: SETTING.volumeNightRange,
          type: "text",
          label: "夜间时段",
          default: "23:00-07:00",
          placeholder: "23:00-07:00",
          description: "格式 时:分-时:分，可以跨零点",
        },
      ];
    }

    /**
     * 创建插件实例。ctx 可注入假宿主与时钟，便于测试。
     * 返回各功能实例，供测试直接调用。
     */
    function createToolkit(ctx) {
      const splayer = ctx.splayer;
      const clock = createClock(ctx.clock);
      const context = { splayer: splayer, clock: clock, refreshMenus: refreshMenus };

      const sleep = createSleepTimer(context);
      const limiter = createVolumeLimiter(context);
      const fade = createVolumeFade(Object.assign({}, context, { sleep: sleep, limiter: limiter }));
      const history = createHistory(context);
      const menu = createTrackMenu(context);
      const comments = createCommentTools(context);
      const lyric = createLyricFallback(context);
      const cover = createCoverFallback(context);
      const lyricTools = createLyricTools(context);

      /** 汇总菜单（顺序即用户看到的顺序）：歌曲动作 → 评论 → 定时关闭 → 浏览器打开 → 歌词 → 最近播放 */
      function buildMenus() {
        return [].concat(
          menu.menus(),
          comments.menus(),
          sleep.menus(),
          [menu.openMenu()],
          lyricTools.menus(),
          history.menus(),
        );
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
        res = await menu.onOpen(menuId, track);
        if (res) return res;
        res = await comments.onMenuClick(menuId, track);
        if (res) return res;
        res = await sleep.onMenuClick(menuId);
        if (res) return res;
        res = await lyricTools.onMenuClick(menuId);
        if (res) return res;
        res = await history.onMenuClick(menuId);
        if (res) return res;
        return {};
      }

      /** 每次调用 register 后，宿主都会向已就绪插件补发一次当前播放快照
       *  （trackChange + lyricChange + playStateChange）。这里记录待消费快照数：
       *  pendingSnapshots > 0 时的 trackChange / playStateChange 都标记为快照，
       *  并在 playStateChange 到达时消费一次，避免误触发播完暂停 / 历史 / 音量渐入。 */
      let pendingSnapshots = 0;
      let started = false;

      function registerAll() {
        pendingSnapshots += 1;
        splayer.register({
          sources: buildSources(),
          events: ["trackChange", "lyricChange", "lineChange", "playStateChange"],
          controls: true,
          settings: buildSettings(),
          menus: buildMenus(),
        });
      }

      /** 菜单文案 / 展开状态变化时只重新注册 menus；宿主会补发快照，入口层按 pendingSnapshots 门控 */
      function refreshMenus() {
        if (!started) return;
        pendingSnapshots += 1;
        splayer.register({ menus: buildMenus() });
      }

      /** 设置变化：影响菜单的设置由这里同步刷新；源仍只在加载时声明一次 */
      function onSettingChange(key, value) {
        if (key === SETTING.sleepMenuEnabled || key === SETTING.sleepMinutes) {
          refreshMenus();
          if (key === SETTING.sleepMenuEnabled && value === false) sleep.onSettingChange(key, value);
          return;
        }
        switch (key) {
          case SETTING.historyEnabled:
            history.onSettingChange(value);
            break;
          case SETTING.fadeInEnabled:
            fade.onSettingChange(value);
            break;
          case SETTING.volumeEnabled:
          case SETTING.volumeMax:
          case SETTING.volumeNightEnabled:
          case SETTING.volumeNightRange:
            limiter.onSettingChange(value);
            break;
          default:
            break;
        }
      }

      function start() {
        registerAll();
        Object.keys(SETTING).forEach(function (name) {
          splayer.onSettingChange(SETTING[name], function (value) {
            onSettingChange(SETTING[name], value);
          });
        });

        splayer.player.on("trackChange", function (data) {
          const snapshot = pendingSnapshots > 0;
          sleep.onTrackChange(data, snapshot);
          limiter.onTrackChange(data, snapshot);
          fade.onTrackChange(data, snapshot);
          history.onTrackChange(data, snapshot);
        });
        splayer.player.on("playStateChange", function (data) {
          const snapshot = pendingSnapshots > 0;
          if (snapshot) pendingSnapshots = Math.max(0, pendingSnapshots - 1);
          sleep.onPlayStateChange(data, snapshot);
          limiter.onPlayStateChange(data, snapshot);
          fade.onPlayStateChange(data, snapshot);
        });
        splayer.player.on("lyricChange", function (data) {
          // 宿主补发快照时 lyricChange 的 lines 为空：不能用它清掉真实歌词
          if (pendingSnapshots > 0) return;
          lyricTools.onLyricChange(data);
        });
        splayer.player.on("lineChange", function (data) { lyricTools.onLineChange(data); });

        splayer.on("menuClick", onMenuClick);
        splayer.on("musicSearch", async function (req) {
          const source = req && req.source;
          if (source === cover.SOURCE_KEY) return cover.onMusicSearch(req);
          return lyric.onMusicSearch(req);
        });
        splayer.on("musicLyric", function (req) { return lyric.onMusicLyric(req); });
        splayer.on("musicPic", function (req) { return cover.onMusicPic(req); });

        started = true;
        sleep.restore();
        limiter.enforce();
        splayer.log.info("[toolkit] ready", PLUGIN_VERSION, "apiLevel", splayer.apiLevel);
      }

      return {
        start,
        registerAll,
        onMenuClick,
        onSettingChange,
        buildMenus,
        buildSources,
        buildSettings,
        sleep: sleep,
        limiter: limiter,
        fade: fade,
        history: history,
        menu: menu,
        comments: comments,
        lyric: lyric,
        cover: cover,
        lyricTools: lyricTools,
      };
    }

    module.exports = { createToolkit, buildSettings, PLUGIN_ID, PLUGIN_VERSION, API_LEVEL };

  });
  var toolkit = __load.call({ __id: "index.js" }, "./index.js");
  toolkit.createToolkit({ splayer: splayer }).start();
})();
