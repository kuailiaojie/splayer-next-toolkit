/**
 * @name SPlayer Next Toolkit
 * @id kxin.splayer-next-toolkit
 * @version 2.4.0
 * @description 只补 SPlayer Next 没有的：评论全屏、复制热门评论、复制队列歌单、相似歌曲与漫游、屏蔽歌曲与歌手、清空屏蔽、歌手热门歌曲、电台最新节目、队列播完停止、播客搜索、歌词封面补全与音量限制
 * @author kxin
 * @homepage https://github.com/kuailiaojie/splayer-next-toolkit
 * @updateUrl https://raw.githubusercontent.com/kuailiaojie/splayer-next-toolkit/master/dist/splayer-next-toolkit.user.js
 * @changelog v2.4.0：新增「队列播完停止」——菜单开关开启后，当前队列播完自动停止、不再循环（关闭时恢复之前的循环设置；不新增权限与设置项）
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
     * 插件常量：ID、版本、设置键、菜单 ID。
     * 所有功能模块共用，避免各自硬编码字符串。
     */
    const PLUGIN_ID = "kxin.splayer-next-toolkit";
    const PLUGIN_VERSION = "2.4.0";
    
    /** 宿主 API 级别：musicSearch 候选的 cover 字段与 total / hasMore 需 5，故为 5 */
    const API_LEVEL = 5;
    
    /** 设置键（只保留 Next 没有的能力；默认值合理的细节不暴露为设置） */
    const SETTING = Object.freeze({
      lyricEnabled: "lyricEnabled",
      coverEnabled: "coverEnabled",
      commentFullscreenEnabled: "commentFullscreenEnabled",
      volumeEnabled: "volumeEnabled",
      volumeMax: "volumeMax",
      volumeNightEnabled: "volumeNightEnabled",
      volumeNightRange: "volumeNightRange",
    });
    
    /** 菜单 ID：复制热门评论、相似歌曲、相似漫游、屏蔽歌曲、复制队列歌单、歌手热门歌曲、电台最新节目、队列播完停止、屏蔽歌手、清空屏蔽名单 */
    const MENU = Object.freeze({
      commentCopyHot: "commentCopyHot",
      similarSongs: "similarSongs",
      similarRoam: "similarRoam",
      blockTrack: "blockTrack",
      copyQueue: "copyQueue",
      artistHot: "artistHot",
      podcastLatest: "podcastLatest",
      stopAfterQueue: "stopAfterQueue",
      blockArtist: "blockArtist",
      clearBlocked: "clearBlocked",
    });
    
    module.exports = {
      PLUGIN_ID,
      PLUGIN_VERSION,
      API_LEVEL,
      SETTING,
      MENU,
    };

  });
  // ---- core/text.js ----
  __define("core/text.js", function (module, exports, __load) {
    "use strict";

    /**
     * 关键词与文本归一化工具（纯函数，供歌词 / 封面补全共用）。
     * 宿主调用元数据扩展时传入的 keyword 通常是 “歌名 歌手1 歌手2”（单空格拼接），
     * 也兼容用户手动输入里带 “ - ” 或多空格的写法。
     */

    /** NFKC 归一化（全角转半角）、小写、去括号内容、去标点、压缩空白 */
    function normalize(text) {
      let value = String(text || "");
      try {
        value = value.normalize("NFKC");
      } catch (_) {
        /* 环境不支持 normalize 时按原串处理 */
      }
      return value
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
     * Track 对象（见官方 /types.md）的纯函数工具。
     * 不依赖 splayer，便于单测。
     */

    /** 艺人名用 " / " 连接；无艺人时返回空串 */
    function artistsText(track) {
      if (!track || !Array.isArray(track.artists)) return "";
      return track.artists
        .map(function (a) { return a && a.name ? String(a.name).trim() : ""; })
        .filter(Boolean)
        .join(" / ");
    }

    module.exports = { artistsText };

  });
  // ---- core/single-flight.js ----
  __define("core/single-flight.js", function (module, exports, __load) {
    "use strict";

    /**
     * 单飞工具：同一菜单项 / 同一异步流程被并发触发时复用同一个在途 Promise，
     * 避免快速连点造成的重复网络请求、重复入队或开关状态来回翻转。
     * 任务结束后自动释放；无论成功或失败，下一次调用都会重新执行。
     */
    function createSingleFlight() {
      let active = null;

      function run(task) {
        if (active) return active;
        active = Promise.resolve()
          .then(task)
          .then(
            function (value) {
              active = null;
              return value;
            },
            function (error) {
              active = null;
              throw error;
            },
          );
        return active;
      }

      function isRunning() {
        return active !== null;
      }

      return { run: run, isRunning: isRunning };
    }

    module.exports = { createSingleFlight };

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
     * 切歌 / 恢复播放 / 设置变化时读取 getStatus().volume 并把超限的音量压回上限。
     * 用到的宿主方法：player.getStatus(4, control)、player.setVolume(2, control)、
     * player.on("trackChange"/"playStateChange")(2)。
     */
    const { SETTING } = __load("../core/constants");
    
    const DEFAULT_RANGE = "23:00-07:00";
    const NIGHT_RATIO = 0.5;
    const MIN_PERCENT = 10;
    const MAX_PERCENT = 100;
    
    function createVolumeLimiter(ctx) {
      const splayer = ctx.splayer;
      const state = { lastApplied: null };
      let enforceChain = Promise.resolve();
    
      function enabled() {
        return splayer.getSetting(SETTING.volumeEnabled) === true;
      }
    
      function warn(message, error) {
        try {
          if (error === undefined) splayer.log.warn(message);
          else splayer.log.warn(message, error);
        } catch (_) {
          /* 忽略日志失败 */
        }
      }
    
      /** 读取百分比设置并转为 0~1；非法/空值回退默认值，并按设置范围 10–100 夹取 */
      function readPercent(key, fallbackPercent) {
        const rawValue = splayer.getSetting(key);
        if (rawValue === null || rawValue === undefined || rawValue === "") return fallbackPercent / 100;
        const raw = Number(rawValue);
        if (!Number.isFinite(raw)) return fallbackPercent / 100;
        const percent = Math.max(MIN_PERCENT, Math.min(MAX_PERCENT, raw));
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
        const date = now === undefined || now === null ? new Date() : new Date(now);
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
    
      /** 按当前上限约束任意音量（未启用上限时仅做 0~1 夹取） */
      function capVolume(value) {
        const v = Number(value);
        const volume = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
        if (!enabled()) return volume;
        return Math.min(volume, currentCap().cap);
      }
    
      async function doEnforce() {
        if (!enabled()) return null;
        let status;
        try {
          status = await splayer.player.getStatus();
        } catch (error) {
          warn("[toolkit] volume: getStatus failed", error);
          return null;
        }
        if (!enabled()) return null;
        const volume = Number(status && status.volume);
        if (!Number.isFinite(volume)) return null;
        const { cap, reason } = currentCap();
        if (volume > cap + 1e-6) {
          try {
            await splayer.player.setVolume(cap);
          } catch (error) {
            warn("[toolkit] volume: setVolume failed", error);
            return null;
          }
          state.lastApplied = { from: volume, to: cap, reason };
          try {
            splayer.log.info("[toolkit] volume: limited", volume, "->", cap, reason);
          } catch (_) {
            /* 忽略日志失败 */
          }
          return state.lastApplied;
        }
        return null;
      }
    
      /** 串行执行并读取当前音量，超限时压回上限；返回是否做了调整（永不 reject） */
      function enforce() {
        function safeRun() {
          return doEnforce().catch(function (error) {
            warn("[toolkit] volume: enforce failed", error);
            return null;
          });
        }
        const run = enforceChain.then(safeRun, safeRun);
        enforceChain = run.then(function () {}, function () {});
        return run;
      }
    
      function onTrackChange(payload) {
        if (payload && payload.track) return enforce();
        return Promise.resolve(null);
      }
    
      function onPlayStateChange(payload) {
        if (payload && payload.state === "playing") return enforce();
        return Promise.resolve(null);
      }
    
      /** 设置变化时立即重新应用（例如刚把上限调低） */
      function onSettingChange() {
        return enforce();
      }
    
      function describe(now) {
        const { cap, reason } = currentCap(now);
        return "音量上限：" + Math.round(cap * 100) + "%（" + (reason === "night" ? "夜间" : "全天") + "）";
      }
    
      return { enforce, capVolume, onTrackChange, onPlayStateChange, onSettingChange, describe, currentCap, inWindow, parseHm, parseRange, DEFAULT_RANGE, NIGHT_RATIO, _state: state };
    }
    
    module.exports = { createVolumeLimiter };

  });
  // ---- features/comment-tools.js ----
  __define("features/comment-tools.js", function (module, exports, __load) {
    "use strict";

    /**
     * 复制热门评论：宿主评论弹窗只能逐条看/手动选中，没有一键复制整条热门评论的能力。
     * 本模块通过官方 api.call 读取热门评论并复制为纯文本；只读、不发送评论、不改动账号数据。
     * 评论弹窗放大到接近全屏由 comment-fullscreen 模块负责。
     *
     * 用到的宿主方法：register.menus(2, ui)、on("menuClick")(2, ui)、api.call(4, api)。
     */
    const { MENU } = __load("../core/constants");
    const { artistsText } = __load("../core/track");
    const { createSingleFlight } = __load("../core/single-flight");

    const MAX_COMMENTS = 20;
    const MAX_TEXT_LENGTH = 500;

    function createCommentTools(ctx) {
      const splayer = ctx.splayer;
      const single = createSingleFlight();

      function warn(message, error) {
        try {
          if (error === undefined) splayer.log.warn(message);
          else splayer.log.warn(message, error);
        } catch (_) {
          /* 忽略日志失败 */
        }
      }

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

      function asList() {
        for (let i = 0; i < arguments.length; i += 1) {
          if (Array.isArray(arguments[i])) return arguments[i];
        }
        return [];
      }

      function toLikedCount(value) {
        if (typeof value === "number" && Number.isFinite(value)) return value;
        if (typeof value === "string" && value.trim() !== "") {
          const parsed = Number(value);
          if (Number.isFinite(parsed)) return parsed;
        }
        return null;
      }

      /** 宿主 api.call 的返回包装：netease 为 { ok, status, body }，QQ/酷狗为 { ok, data } */
      function normalizeComments(source, res) {
        if (!res || res.ok === false) return [];
        if (source === "netease") {
          const body = res.body || {};
          const list = asList(body.hotComments, body.comments, body.data && body.data.comments);
          return list.map(function (item) {
            return {
              userName: cleanText(item && item.user && item.user.nickname) || "匿名用户",
              text: cleanText(item && item.content),
              likedCount: toLikedCount(item && item.likedCount),
            };
          }).filter(function (item) { return item.text; }).slice(0, MAX_COMMENTS);
        }
        if (source === "qqmusic") {
          const body = res.data || {};
          const list = asList(body.comments);
          return list.map(function (item) {
            return {
              userName: cleanText(item && item.Nick) || "匿名用户",
              text: cleanText(item && item.Content),
              likedCount: toLikedCount(item && item.PraiseNum),
            };
          }).filter(function (item) { return item.text; }).slice(0, MAX_COMMENTS);
        }
        if (source === "kugou") {
          const body = res.data || {};
          const list = asList(body.data && body.data.list, body.list);
          return list.map(function (item) {
            return {
              userName: cleanText(item && item.user_name) || "匿名用户",
              text: cleanText(item && item.content),
              likedCount: toLikedCount(item && item.like && item.like.count),
            };
          }).filter(function (item) { return item.text; }).slice(0, MAX_COMMENTS);
        }
        return [];
      }

      function formatComments(track, comments) {
        const title = cleanText(track && track.title) || "未知歌曲";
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
        return { ok: true, comments: comments };
      }

      async function onMenuClick(menuId, track) {
        if (menuId !== MENU.commentCopyHot) return null;
        if (!track || !platformId(track)) {
          return { toast: "这首歌不支持查看评论" };
        }
        return single.run(async function () {
          try {
            const result = await fetchHotComments(track);
            if (!result.ok) {
              if (result.reason === "unsupported") return { toast: "这首歌不支持查看评论" };
              warn("[toolkit] comments: api failed", result.error || result.reason);
              return { toast: "获取评论失败" };
            }
            if (!result.comments.length) return { toast: "这首歌暂无热门评论" };
            const text = formatComments(track, result.comments);
            return { copyText: text, toast: "已复制 " + result.comments.length + " 条热门评论" };
          } catch (error) {
            warn("[toolkit] comments: fetch failed", error);
            return { toast: "获取评论失败" };
          }
        });
      }

      return { menus, onMenuClick, fetchHotComments, normalizeComments, formatComments, platformId, MAX_COMMENTS };
    }

    module.exports = { createCommentTools, MAX_COMMENTS };

  });
  // ---- features/similar-songs.js ----
  __define("features/similar-songs.js", function (module, exports, __load) {
    "use strict";
    
    /**
     * 相似歌曲：Next 1.2.1 没有「相似歌曲 / 以当前歌曲漫游」入口（issue #533）。
     * 菜单点击 → 取相似歌曲（网易云公开推荐接口）→ 映射为宿主 Track → 用
     * player.addToQueue(tracks, "next") 插到当前曲之后，播放仍走宿主官方音源管线。
     *
     * 用到的宿主方法：register.menus(2, ui)、on("menuClick")(2, ui)、
     * request(1, network)、music.searchOnline(4, network)、player.addToQueue(4, control)。
     */
    const { MENU } = __load("../core/constants");
    const { titleMatchScore, artistMatchLevel } = __load("../core/text");
    const { artistsText } = __load("../core/track");
    const { createSingleFlight } = __load("../core/single-flight");
    
    const SIMI_URL = "https://music.163.com/api/discovery/simiSong";
    const SUPPORTED_SOURCES = ["netease", "qqmusic", "kugou"];
    const MAX_TRACKS = 20;
    const MAX_L2_SEEDS = 4;
    const REQUEST_TIMEOUT = 8000;
    const SEARCH_LIMIT = 10;
    const CLOSE_DURATION_MS = 3000;
    const FAR_DURATION_MS = 8000;
    const EXPLICIT_MARK_BIT = 1 << 20;
    
    /** 拼封面地址：已有 ?param= 时保持原样，否则追加尺寸参数 */
    function withCoverSize(picUrl, size) {
      if (!picUrl) return undefined;
      const url = String(picUrl);
      if (url.includes("?param=")) return url;
      return url + "?param=" + size;
    }
    
    /** 单首相似歌曲 → 宿主 Track（字段对应 neteaseToTrack） */
    function mapSongToTrack(song) {
      const item = song || {};
      const album = item.album || null;
      const picUrl = album && album.picUrl ? album.picUrl : "";
      const cover = withCoverSize(picUrl, "300y300");
      const coverOriginal = withCoverSize(picUrl, "1024y1024");
      const rawAlia = item.alia || item.alias || [];
      const alia = Array.isArray(rawAlia) ? rawAlia : [];
      const comment = alia.find(function (text) {
        return typeof text === "string" && text.trim();
      }) || undefined;
      const artists = Array.isArray(item.artists) ? item.artists : [];
      const mark = item.mark;
      const explicit = mark != null && (mark & EXPLICIT_MARK_BIT) !== 0 ? true : undefined;
      return {
        id: item.id == null ? "" : String(item.id).trim(),
        source: "netease",
        title: item.name || "",
        comment: comment,
        artists: artists.map(function (artist) {
          const a = artist || {};
          return {
            id: a.id == null ? undefined : String(a.id),
            name: a.name || "",
          };
        }),
        album: album && album.name
          ? {
              id: album.id == null ? undefined : String(album.id),
              name: album.name,
              cover: cover,
            }
          : undefined,
        duration: Number(item.duration) || 0,
        cover: cover,
        coverOriginal: coverOriginal,
        fee: item.fee,
        explicit: explicit,
      };
    }
    
    /**
     * 合并 L1 与 L2 结果：按 id 去重、剔除种子自身、保持 L1 在前 L2 在后、截断 20 首。
     * l2Groups 为各 L2 种子对应的歌曲数组（按种子顺序）。
     */
    function mergeSimilarSongs(seedId, l1, l2Groups) {
      const seed = seedId == null ? "" : String(seedId);
      const seen = new Set();
      const out = [];
    
      function push(song) {
        if (!song || song.id == null) return;
        const id = String(song.id).trim();
        if (!id || id === seed || seen.has(id)) return;
        seen.add(id);
        out.push(song);
      }
    
      (Array.isArray(l1) ? l1 : []).forEach(push);
      (Array.isArray(l2Groups) ? l2Groups : []).forEach(function (group) {
        (Array.isArray(group) ? group : []).forEach(push);
      });
      return out.slice(0, MAX_TRACKS);
    }
    
    /** 种子搜索关键词：歌名 + 歌手（单空格拼接，与宿主 keyword 习惯一致） */
    function buildSeedQuery(track) {
      if (!track) return "";
      const parts = [];
      if (track.title) parts.push(String(track.title));
      const artists = Array.isArray(track.artists) ? track.artists : [];
      artists.forEach(function (artist) {
        if (artist && artist.name) parts.push(String(artist.name));
      });
      return parts.join(" ").trim();
    }
    
    /**
     * 候选种子打分：歌名必须命中；曲目有歌手时歌手也需命中；
     * 双方都有时长时时长差 > 8s 直接淘汰，≤ 3s 加 2 分，≤ 8s 加 1 分。
     * 命中返回正分，否则返回 -1。
     */
    function scoreSeedCandidate(track, candidate, keyword) {
      if (!track || !candidate) return -1;
      const kw = keyword || buildSeedQuery(track);
      if (!kw) return -1;
      const titleScore = titleMatchScore(candidate.title, kw);
      if (titleScore <= 0) return -1;
    
      const singer = artistsText(candidate);
      const artistScore = artistMatchLevel(singer, kw);
      const trackArtists = Array.isArray(track.artists)
        ? track.artists.filter(function (a) { return a && a.name; })
        : [];
      if (trackArtists.length && artistScore <= 0) return -1;
    
      const trackDuration = Number(track.duration);
      const candidateDuration = Number(candidate.duration);
      let durationBonus = 0;
      if (trackDuration > 0 && candidateDuration > 0) {
        const diff = Math.abs(trackDuration - candidateDuration);
        if (diff > FAR_DURATION_MS) return -1;
        durationBonus = diff <= CLOSE_DURATION_MS ? 2 : 1;
      }
      return titleScore + artistScore + durationBonus;
    }
    
    /** 从在线搜索候选中选种子 id；找不到返回空串 */
    function pickSeedId(track, candidates) {
      if (!Array.isArray(candidates)) return "";
      const keyword = buildSeedQuery(track);
      let best = null;
      let bestScore = 0;
      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i];
        if (!candidate || candidate.id == null) continue;
        const score = scoreSeedCandidate(track, candidate, keyword);
        if (score > bestScore) {
          bestScore = score;
          best = candidate;
        }
      }
      return best ? String(best.id) : "";
    }
    
    /** 请求体：songid=<id>&limit=20&offset=0 */
    function buildSimiBody(songId) {
      return "songid=" + encodeURIComponent(String(songId)) + "&limit=20&offset=0";
    }
    
    function createSimilarSongs(ctx, deps) {
      const splayer = ctx.splayer;
      const blockArtist = deps && deps.blockArtist ? deps.blockArtist : null;
      const single = createSingleFlight();
    
      function warn(message, error) {
        try {
          if (error === undefined) splayer.log.warn(message);
          else splayer.log.warn(message, error);
        } catch (_) {
          /* 忽略日志失败 */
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
    
      function isBlockedArtistTrack(track) {
        if (!blockArtist || typeof blockArtist.isBlocked !== "function") return false;
        try {
          return blockArtist.isBlocked(track) === true;
        } catch (_) {
          return false;
        }
      }
    
      function menus() {
        return [{
          id: MENU.similarSongs,
          label: "相似歌曲",
          sources: SUPPORTED_SOURCES.slice(),
        }];
      }
    
      async function requestSimi(songId) {
        const response = await splayer.request(SIMI_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: buildSimiBody(songId),
          responseType: "json",
          timeout: REQUEST_TIMEOUT,
        });
        if (!response || response.status < 200 || response.status >= 300) {
          throw new Error("simiSong http " + (response && response.status));
        }
        const body = response.body || {};
        if (body.code !== 200) throw new Error("simiSong code " + body.code);
        return Array.isArray(body.songs) ? body.songs : [];
      }
    
      /** L1 一次；不足 20 首时取 L1 前 4 首各做一次 L2（并行），合并去重截断 */
      async function collectSimilarSongs(seedId) {
        const l1 = await requestSimi(seedId);
        if (!l1.length) return [];
        if (l1.length >= MAX_TRACKS) return mergeSimilarSongs(seedId, l1, []);
        const seed = String(seedId);
        const l2Seeds = [];
        for (let i = 0; i < l1.length && l2Seeds.length < MAX_L2_SEEDS; i++) {
          const song = l1[i];
          if (!song || song.id == null) continue;
          const id = String(song.id);
          if (id === seed || l2Seeds.indexOf(id) !== -1) continue;
          l2Seeds.push(id);
        }
        let l2Failed = false;
        const l2Groups = await Promise.all(l2Seeds.map(function (id) {
          return requestSimi(id).catch(function () {
            l2Failed = true;
            return [];
          });
        }));
        if (l2Failed) warn("[toolkit] similar songs: L2 request failed");
        return mergeSimilarSongs(seedId, l1, l2Groups);
      }
    
      async function resolveSeedId(track) {
        if (track.source === "netease") {
          return track.id == null ? "" : String(track.id).trim();
        }
        const query = buildSeedQuery(track);
        if (!query) return "";
        const result = await splayer.music.searchOnline({
          platform: "netease",
          query: query,
          limit: SEARCH_LIMIT,
        });
        const tracks = result && Array.isArray(result.tracks) ? result.tracks : [];
        return pickSeedId(track, tracks);
      }
    
      async function onMenuClick(menuId, track) {
        if (menuId !== MENU.similarSongs) return null;
        if (!track || SUPPORTED_SOURCES.indexOf(track.source) === -1) {
          return { toast: "这首歌不支持" };
        }
        return single.run(async function () {
          try {
            await awaitBlockArtistReady();
            const seedId = await resolveSeedId(track);
            if (!seedId) return { toast: "没找到相似歌曲" };
            const songs = await collectSimilarSongs(seedId);
            const mapped = songs.map(mapSongToTrack);
            if (!mapped.length) return { toast: "没找到相似歌曲" };
            const tracks = mapped.filter(function (item) { return !isBlockedArtistTrack(item); });
            if (!tracks.length) return { toast: "没找到相似歌曲" };
    
            // addToQueue 的 count 是提交数而非去重后实际插入数；先查队列（最多前 100 首）自行去重
            let existingIds = null;
            try {
              if (splayer.player && typeof splayer.player.getQueue === "function") {
                const queue = await splayer.player.getQueue({ limit: 100, offset: 0 });
                const queueTracks = queue && Array.isArray(queue.tracks) ? queue.tracks : [];
                existingIds = queueTracks.map(function (item) {
                  return item && item.id != null ? String(item.id) : "";
                });
              }
            } catch (error) {
              existingIds = null;
            }
    
            if (existingIds) {
              const fresh = tracks.filter(function (item) {
                return existingIds.indexOf(String(item.id)) === -1;
              });
              if (!fresh.length) return { toast: "相似歌曲已在队列" };
              await splayer.player.addToQueue(fresh, "next");
              return { toast: "已加入 " + fresh.length + " 首相似歌曲" };
            }
    
            // 查队列失败：回退到宿主返回的提交数
            const result = await splayer.player.addToQueue(tracks, "next");
            const count = result && typeof result.count === "number" ? result.count : 0;
            if (count > 0) return { toast: "已加入 " + count + " 首相似歌曲" };
            return { toast: "相似歌曲已在队列" };
          } catch (error) {
            warn("[toolkit] similar songs: failed", error);
            return { toast: "获取相似歌曲失败" };
          }
        });
      }
    
      return {
        menus: menus,
        onMenuClick: onMenuClick,
        requestSimi: requestSimi,
        collectSimilarSongs: collectSimilarSongs,
        resolveSeedId: resolveSeedId,
        mapSongToTrack: mapSongToTrack,
        mergeSimilarSongs: mergeSimilarSongs,
        pickSeedId: pickSeedId,
        scoreSeedCandidate: scoreSeedCandidate,
        buildSeedQuery: buildSeedQuery,
        buildSimiBody: buildSimiBody,
        SIMI_URL: SIMI_URL,
        MAX_TRACKS: MAX_TRACKS,
      };
    }
    
    module.exports = {
      createSimilarSongs,
      mapSongToTrack,
      mergeSimilarSongs,
      buildSeedQuery,
      scoreSeedCandidate,
      pickSeedId,
      buildSimiBody,
      withCoverSize,
      SIMI_URL,
      SUPPORTED_SOURCES,
      MAX_TRACKS,
    };

  });
  // ---- features/artist-hot.js ----
  __define("features/artist-hot.js", function (module, exports, __load) {
    "use strict";
    
    /**
     * 歌手热门歌曲：宿主歌手详情页有「热门歌曲」列表，但歌曲右键菜单没有按歌手维度
     * 一键把当前歌手的热门歌曲加入队列的入口（QQ / 酷狗曲目没有歌手 id，菜单不显示）。
     * 菜单点击 → 取当前网易云曲目的第一位有 id 的歌手 → 通过宿主
     * api.call("netease", "artists", { id }) 取 hotSongs（字段与 simiSong 同构）→
     * 复用 similar-songs 的 mapSongToTrack 映射为宿主 Track → 剔除当前曲 →
     * 先查队列（最多前 100 首）去重 → player.addToQueue(fresh, "next") 插到当前曲之后。
     *
     * 用到的宿主方法：register.menus(2, ui)、on("menuClick")(2, ui)、
     * api.call(4, api)、player.getQueue(5, control)、player.addToQueue(4, control)。
     */
    const { MENU } = __load("../core/constants");
    const { mapSongToTrack } = __load("./similar-songs");
    const { createSingleFlight } = __load("../core/single-flight");
    
    const SUPPORTED_SOURCES = ["netease"];
    const MAX_TRACKS = 20;
    
    /** 取曲目第一位带 id 的歌手，返回字符串 id；找不到返回空串 */
    function pickArtistId(track) {
      const artists = track && Array.isArray(track.artists) ? track.artists : [];
      for (let i = 0; i < artists.length; i++) {
        const artist = artists[i];
        if (artist && artist.id != null) {
          const id = String(artist.id).trim();
          if (id) return id;
        }
      }
      return "";
    }
    
    function createArtistHot(ctx, deps) {
      const splayer = ctx.splayer;
      const blockArtist = deps && deps.blockArtist ? deps.blockArtist : null;
      const single = createSingleFlight();
    
      async function awaitBlockArtistReady() {
        if (!blockArtist || typeof blockArtist.ready !== "function") return;
        try {
          await blockArtist.ready();
        } catch (_) {
          /* 加载失败已在屏蔽歌手模块记录 */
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
    
      function menus() {
        return [{
          id: MENU.artistHot,
          label: "歌手热门歌曲",
          sources: SUPPORTED_SOURCES.slice(),
        }];
      }
    
      function warnOnce(message, error) {
        try {
          splayer.log.warn(message, error);
        } catch (_) {
          /* 忽略日志失败 */
        }
      }
    
      async function onMenuClick(menuId, track) {
        if (menuId !== MENU.artistHot) return null;
        return single.run(async function () {
          try {
            if (!track || track.source !== "netease") {
              return { toast: "这首歌不支持" };
            }
            const artistId = pickArtistId(track);
            if (!artistId) return { toast: "没找到歌手" };
    
            let res;
            try {
              res = await splayer.api.call("netease", "artists", { id: artistId });
            } catch (error) {
              warnOnce("[toolkit] artist hot: api failed", error);
              return { toast: "获取热门歌曲失败" };
            }
            if (!res || res.ok === false) {
              warnOnce("[toolkit] artist hot: api failed", res);
              return { toast: "获取热门歌曲失败" };
            }
    
            const body = res.body || {};
            const hotSongs = Array.isArray(body.hotSongs) ? body.hotSongs : [];
            if (!hotSongs.length) return { toast: "没找到热门歌曲" };
    
            await awaitBlockArtistReady();
            const seedId = track.id == null ? "" : String(track.id).trim();
            const mapped = hotSongs
              .slice(0, MAX_TRACKS)
              .filter(function (song) { return song && song.id != null; })
              .map(mapSongToTrack)
              .filter(function (item) { return String(item.id) !== seedId; });
            const tracks = mapped.filter(function (item) { return !isBlockedArtistTrack(item); });
            if (!tracks.length) return { toast: "没找到热门歌曲" };
    
            // addToQueue 的 count 是提交数而非去重后实际插入数；先查队列（最多前 100 首）自行去重
            let existingIds = null;
            try {
              if (splayer.player && typeof splayer.player.getQueue === "function") {
                const queue = await splayer.player.getQueue({ limit: 100, offset: 0 });
                const queueTracks = queue && Array.isArray(queue.tracks) ? queue.tracks : [];
                existingIds = queueTracks.map(function (item) {
                  return item && item.id != null ? String(item.id) : "";
                });
              }
            } catch (error) {
              existingIds = null;
            }
    
            if (existingIds) {
              const fresh = tracks.filter(function (item) {
                return existingIds.indexOf(String(item.id)) === -1;
              });
              if (!fresh.length) return { toast: "热门歌曲已在队列" };
              await splayer.player.addToQueue(fresh, "next");
              return { toast: "已加入 " + fresh.length + " 首热门歌曲" };
            }
    
            // 查队列失败：回退到宿主返回的提交数
            const result = await splayer.player.addToQueue(tracks, "next");
            const count = result && typeof result.count === "number" ? result.count : 0;
            if (count > 0) return { toast: "已加入 " + count + " 首热门歌曲" };
            return { toast: "热门歌曲已在队列" };
          } catch (error) {
            warnOnce("[toolkit] artist hot: failed", error);
            return { toast: "获取热门歌曲失败" };
          }
        });
      }
    
      return {
        menus: menus,
        onMenuClick: onMenuClick,
        pickArtistId: pickArtistId,
      };
    }
    
    module.exports = {
      createArtistHot,
      pickArtistId,
      SUPPORTED_SOURCES,
      MAX_TRACKS,
    };

  });
  // ---- features/blacklist.js ----
  __define("features/blacklist.js", function (module, exports, __load) {
    "use strict";

    /**
     * 屏蔽歌曲：宿主没有普通歌曲的黑名单 /「不感兴趣」能力（只有私人 FM 的 dislikeFmTrack）。
     * 本模块提供菜单切换式屏蔽，持久化在插件本地 storage（key: "blocked"），
     * 并在切歌时自动跳过当前会话首次遇到的屏蔽曲（同一首只自动跳一次，连续跳 3 次后停手）。
     *
     * 用到的宿主方法：storage(1, 无权限)、register.menus(2, ui)、on("menuClick")(2, ui)、
     * player.on("trackChange")(2)、player.getNowPlaying / player.next(control)、notify(4, ui)。
     */
    const { MENU } = __load("../core/constants");
    const { createSingleFlight } = __load("../core/single-flight");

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

  });
  // ---- features/similar-roam.js ----
  __define("features/similar-roam.js", function (module, exports, __load) {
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
    const { MENU } = __load("../core/constants");
    const { mapSongToTrack } = __load("./similar-songs");
    const { createSingleFlight } = __load("../core/single-flight");
    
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

  });
  // ---- features/queue-export.js ----
  __define("features/queue-export.js", function (module, exports, __load) {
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
    const { MENU } = __load("../core/constants");
    const { artistsText } = __load("../core/track");
    const { createSingleFlight } = __load("../core/single-flight");

    const PAGE_SIZE = 100;
    const MAX_PAGES = 5;
    const MAX_TRACKS = PAGE_SIZE * MAX_PAGES;

    function createQueueExport(ctx) {
      const splayer = ctx.splayer;
      const single = createSingleFlight();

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
        return single.run(async function () {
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

              const remaining = MAX_TRACKS - lines.length;
              const batch = tracks.length > remaining ? tracks.slice(0, remaining) : tracks;
              for (let i = 0; i < batch.length; i++) {
                const line = formatLine(batch[i], lines.length);
                if (line) lines.push(line);
              }

              // 按本页实际返回条数推进 offset：宿主若返回不足一页，不会跳过后续曲目
              offset += tracks.length;
              if (!totalKnown || offset >= total || lines.length >= MAX_TRACKS) break;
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
        });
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

  });
  // ---- features/stop-after-queue.js ----
  __define("features/stop-after-queue.js", function (module, exports, __load) {
    "use strict";

    /**
     * 队列播完停止：宿主「定时关闭」（AutoClose）只有「定时（1–180 分钟）」与「等本曲结束」，
     * 没有「播完当前队列后停止」。宿主在列表循环 / 单曲循环下队列播完会继续循环，
     * 本模块通过菜单开关在开启期间把宿主循环模式强制为顺序（repeat: "off"）实现
     * 「播完当前队列自然停止」，关闭时恢复开启前的循环偏好。
     *
     * 状态持久化：storage key "stopAfterQueue"（boolean，默认 false）与
     * "stopAfterQueueOriginal"（string，开启前宿主 repeat 设置，关闭后删除）。
     * 菜单 label 动态显示「开启播完停止 / 关闭播完停止」，不设 sources（任意来源歌曲都显示）。
     * 切歌时维持顺序模式（覆盖用户手动改回的循环），后台失败只按 60 秒节流写一次日志告警，
     * 不弹 toast、不抛异常。
     *
     * 用到的宿主方法：storage(1, 无权限)、register.menus(2, ui)、on("menuClick")(2, ui)、
     * player.getStatus(4, control)、player.setPlayMode(4, control)、player.on("trackChange") 由 index 统一转发。
     */
    const { MENU } = __load("../core/constants");
    const { createSingleFlight } = __load("../core/single-flight");

    const STOP_KEY = "stopAfterQueue";
    const ORIGINAL_KEY = "stopAfterQueueOriginal";
    const VALID_REPEAT = ["list", "one", "off"];
    const WARN_THROTTLE_MS = 60000;

    function createStopAfterQueue(ctx, deps) {
      const splayer = ctx.splayer;
      const clock = typeof ctx.now === "function"
        ? ctx.now
        : (ctx.clock && typeof ctx.clock.now === "function"
          ? function () { return ctx.clock.now(); }
          : (typeof Date.now === "function" ? function () { return Date.now(); } : function () { return 0; }));

      const single = createSingleFlight();
      const lastWarnAt = new Map();
      let enabled = false;
      let ready = false;
      let loadPromise = null;
      let stateVersion = 0;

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

      /** 用户动作失败日志：每次动作最多一条，不让异常抛给宿主 */
      function warnOnce(message, error) {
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
          id: MENU.stopAfterQueue,
          label: enabled ? "关闭播完停止" : "开启播完停止",
        }];
      }

      function requestReRegister() {
        try {
          if (deps && typeof deps.reRegister === "function") return deps.reRegister();
          if (typeof ctx.reRegister === "function") return ctx.reRegister();
        } catch (error) {
          warnThrottled("[toolkit] stop after queue: re-register failed", error);
        }
        return null;
      }

      function storageGet(key) {
        return Promise.resolve()
          .then(function () {
            if (!splayer.storage || typeof splayer.storage.get !== "function") return null;
            return splayer.storage.get(key);
          });
      }

      async function storageSet(key, value) {
        try {
          if (splayer.storage && typeof splayer.storage.set === "function") {
            await splayer.storage.set(key, value);
          }
        } catch (error) {
          warnOnce("[toolkit] stop after queue: save failed", error);
        }
      }

      async function storageRemove(key) {
        try {
          if (splayer.storage && typeof splayer.storage.remove === "function") {
            await splayer.storage.remove(key);
          }
        } catch (error) {
          warnOnce("[toolkit] stop after queue: remove failed", error);
        }
      }

      function loadEnabled() {
        return storageGet(STOP_KEY)
          .then(function (value) {
            const stored = value === true;
            if (stored !== enabled) {
              enabled = stored;
              requestReRegister();
            }
          })
          .catch(function (error) {
            warnThrottled("[toolkit] stop after queue: load failed", error);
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

      /** 取当前宿主循环模式；失败返回空串并告警（不抛出） */
      async function readRepeat() {
        try {
          const status = await splayer.player.getStatus();
          const repeat = status && typeof status.repeat === "string" ? status.repeat : "";
          return repeat;
        } catch (error) {
          warnOnce("[toolkit] stop after queue: getStatus failed", error);
          return "";
        }
      }

      /** 菜单动作：把宿主循环模式改为指定值；失败只告警，不抛出 */
      async function applyRepeat(repeat) {
        try {
          await splayer.player.setPlayMode({ repeat: repeat });
          return true;
        } catch (error) {
          warnOnce("[toolkit] stop after queue: setPlayMode failed", error);
          return false;
        }
      }

      async function enable() {
        stateVersion += 1;
        enabled = true;
        await storageSet(STOP_KEY, true);
        const original = await readRepeat();
        await storageSet(ORIGINAL_KEY, original);
        if (original !== "off") await applyRepeat("off");
        requestReRegister();
        return { toast: "开启播完停止" };
      }

      async function disable() {
        stateVersion += 1;
        enabled = false;
        await storageSet(STOP_KEY, false);
        let original = "";
        try {
          const stored = await storageGet(ORIGINAL_KEY);
          if (typeof stored === "string") original = stored;
        } catch (error) {
          warnOnce("[toolkit] stop after queue: load original failed", error);
        }
        if (original && VALID_REPEAT.indexOf(original) !== -1) {
          await applyRepeat(original);
        }
        await storageRemove(ORIGINAL_KEY);
        requestReRegister();
        return { toast: "关闭播完停止" };
      }

      async function onMenuClick(menuId) {
        if (menuId !== MENU.stopAfterQueue) return null;
        return single.run(async function () {
          try {
            await start();
            if (enabled) return await disable();
            return await enable();
          } catch (error) {
            warnOnce("[toolkit] stop after queue: toggle failed", error);
            return { toast: "操作失败" };
          }
        });
      }

      /**
       * 切歌时调用（由 index.js 统一转发，模块内部不订阅 player.on）。
       * 开启期间维持顺序循环：宿主 repeat 不是 "off"（用户手动改回 list/one）时压回 "off"；
       * 后台失败只按 60 秒节流写一次日志，不弹 toast、不抛异常。
       */
      async function onTrackChange(track) {
        if (!ready) {
          try {
            await start();
          } catch (_) {
            /* loadEnabled 已处理异常 */
          }
        }
        if (!enabled) return;
        const version = stateVersion;
        let status;
        try {
          status = await splayer.player.getStatus();
        } catch (error) {
          warnThrottled("[toolkit] stop after queue: getStatus failed", error);
          return;
        }
        // 等待期间用户关闭了功能或再次切换：不要覆盖新的循环状态
        if (!enabled || version !== stateVersion) return;
        const repeat = status && typeof status.repeat === "string" ? status.repeat : "";
        if (repeat === "off") return;
        try {
          await splayer.player.setPlayMode({ repeat: "off" });
        } catch (error) {
          warnThrottled("[toolkit] stop after queue: setPlayMode failed", error);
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
        STOP_KEY: STOP_KEY,
        ORIGINAL_KEY: ORIGINAL_KEY,
        VALID_REPEAT: VALID_REPEAT,
        WARN_THROTTLE_MS: WARN_THROTTLE_MS,
      };
    }

    module.exports = {
      createStopAfterQueue,
      STOP_KEY,
      ORIGINAL_KEY,
      VALID_REPEAT,
      WARN_THROTTLE_MS,
    };

  });
  // ---- features/block-artist.js ----
  __define("features/block-artist.js", function (module, exports, __load) {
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
    const { MENU } = __load("../core/constants");
    const { createSingleFlight } = __load("../core/single-flight");
    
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

  });
  // ---- features/clear-blocked.js ----
  __define("features/clear-blocked.js", function (module, exports, __load) {
    "use strict";

    /**
     * 清空屏蔽名单：一次清空本地保存的屏蔽歌曲名单（storage key: "blocked"）与
     * 屏蔽歌手名单（storage key: "blockedArtists"），保留其它 storage 键不动。
     * 菜单项固定显示「清空屏蔽名单」，不设 sources（任意来源曲目都显示），
     * 不做确认弹窗、不做二次注册刷新 label；不改动屏蔽 / 跳过 / 过滤的既有逻辑。
     *
     * 用到的宿主方法：storage(1, 无权限)、register.menus(2, ui)、on("menuClick")(2, ui)。
     */
    const { MENU } = __load("../core/constants");
    const { createSingleFlight } = __load("../core/single-flight");

    const EMPTY_TOAST = "屏蔽名单是空的";
    const CLEARED_TOAST = "已清空屏蔽名单";
    const FAILED_TOAST = "清空屏蔽名单失败";

    function createClearBlocked(ctx, deps) {
      const splayer = ctx && ctx.splayer ? ctx.splayer : null;
      const blacklist = deps && deps.blacklist;
      const blockArtist = deps && deps.blockArtist;
      const single = createSingleFlight();

      function warn(message, error) {
        try {
          if (splayer && splayer.log) {
            if (error === undefined) splayer.log.warn(message);
            else splayer.log.warn(message, error);
          }
        } catch (_) {
          /* 忽略日志失败 */
        }
      }

      function menus() {
        return [{
          id: MENU.clearBlocked,
          label: "清空屏蔽名单",
        }];
      }

      function waitReady() {
        const jobs = [];
        if (blacklist && typeof blacklist.ready === "function") jobs.push(blacklist.ready());
        if (blockArtist && typeof blockArtist.ready === "function") jobs.push(blockArtist.ready());
        return Promise.all(jobs);
      }

      function hasAnyBlocked() {
        const songs = blacklist && typeof blacklist.blockedKeys === "function" ? blacklist.blockedKeys().length : 0;
        const artists = blockArtist && typeof blockArtist.blockedArtists === "function" ? blockArtist.blockedArtists().length : 0;
        return songs > 0 || artists > 0;
      }

      async function onMenuClick(menuId) {
        if (menuId !== MENU.clearBlocked) return null;
        return single.run(async function () {
          try {
            await waitReady();
            if (!hasAnyBlocked()) return { toast: EMPTY_TOAST };

            // 两项逐键清空：各自清内存名单并写回对应的 storage 键（空数组），其它键不动。
            let attempted = 0;
            let ok = true;
            const targets = [blacklist, blockArtist];
            for (let i = 0; i < targets.length; i += 1) {
              const target = targets[i];
              if (!target || typeof target.clear !== "function") continue;
              attempted += 1;
              try {
                const result = await target.clear();
                if (result === false) ok = false;
              } catch (error) {
                ok = false;
                warn("[toolkit] clear blocked: clear failed", error);
              }
            }
            return { toast: attempted > 0 && ok ? CLEARED_TOAST : FAILED_TOAST };
          } catch (error) {
            warn("[toolkit] clear blocked: failed", error);
            return { toast: FAILED_TOAST };
          }
        });
      }

      return {
        menus: menus,
        onMenuClick: onMenuClick,
        EMPTY_TOAST: EMPTY_TOAST,
        CLEARED_TOAST: CLEARED_TOAST,
        FAILED_TOAST: FAILED_TOAST,
      };
    }

    module.exports = {
      createClearBlocked,
      EMPTY_TOAST,
      CLEARED_TOAST,
      FAILED_TOAST,
    };

  });
  // ---- features/podcast-search.js ----
  __define("features/podcast-search.js", function (module, exports, __load) {
    "use strict";
    
    /**
     * 播客搜索（网易云电台）：以宿主「插件搜索源」的形态把网易云电台节目接入搜索页。
     * 宿主搜索页的「插件」tab 会展示声明了 musicSearch 的源，歌曲 tab 把候选渲染成可播放曲目；
     * 播放走本模块的 musicUrl（内部用宿主 api.call 调网易云 song_url，复用宿主加密与登录态），
     * 歌词走 musicLyric（宿主 api.call 调网易云 lyric；电台节目多数没有歌词，返回空属正常）。
     * 候选自带 cover（网易云 http 图片统一转 https），不声明 musicPic。
     * v2.3.0 起同时贡献「电台最新节目」菜单：播客曲目候选携带扩展字段 radioId，
     * 菜单点击时读取 track.plugin.musicInfo.radioId，取当前电台最新 10 期节目映射为
     * 宿主网易云 Track 并入队（播放仍走宿主官方音源管线）。
     *
     * 用到的宿主方法：register.sources(1)、register.menus(2, ui)、on("menuClick")(2, ui)、
     * on("musicSearch"/"musicUrl"/"musicLyric")(1/5)、request(1, network)、api.call(4, api)、
     * player.getQueue(5, control)、player.addToQueue(4, control)。
     */
    const { MENU, PLUGIN_ID } = __load("../core/constants");
    const { mapSongToTrack } = __load("./similar-songs");
    const { createSingleFlight } = __load("../core/single-flight");
    
    const SOURCE_KEY = "toolkit-podcast";
    const SOURCE_NAME = "Toolkit 播客（网易云）";
    const SEARCH_URL = "https://music.163.com/api/search/get/web";
    const PROGRAM_URL = "https://music.163.com/api/dj/program/byradio";
    const SEARCH_TYPE = 1009;
    const SEARCH_TIMEOUT = 10000;
    const PROGRAM_LIMIT = 2;
    const LATEST_PROGRAM_LIMIT = 10;
    const MAX_HOST_LIMIT = 50;
    const MAX_QUERY_LIMIT = 20;
    const MAX_CONCURRENCY = 5;
    const DEFAULT_LEVEL = "exhigh";
    const LEVEL_MAP = Object.freeze({
      "hi-res": "hires",
      lossless: "lossless",
      hq: "exhigh",
      sq: "higher",
      lq: "standard",
    });
    
    /** 网易云图片地址多为 http，统一升级为 https */
    function toHttps(url) {
      return String(url == null ? "" : url).trim().replace(/^http:/i, "https:");
    }
    
    /** 宿主 quality → 网易云 song_url level（与宿主内置平台映射一致），未知 quality 默认 exhigh */
    function mapLevel(quality) {
      const key = String(quality == null ? "" : quality);
      return Object.prototype.hasOwnProperty.call(LEVEL_MAP, key) ? LEVEL_MAP[key] : DEFAULT_LEVEL;
    }
    
    /** 宿主 request 响应是否合法：2xx 且业务 code === 200 */
    function isOkResponse(response) {
      if (!response) return false;
      const status = Number(response.status);
      if (!(status >= 200 && status < 300)) return false;
      const body = response.body;
      return !!body && body.code === 200;
    }
    
    /** 限制并发执行异步任务，保持结果顺序 */
    async function mapWithConcurrency(items, limit, worker) {
      const list = Array.isArray(items) ? items : [];
      const results = new Array(list.length);
      let next = 0;
      async function run() {
        for (;;) {
          const index = next;
          next += 1;
          if (index >= list.length) return;
          results[index] = await worker(list[index], index);
        }
      }
      const count = Math.max(1, Math.min(limit, list.length));
      const runners = [];
      for (let i = 0; i < count; i++) runners.push(run());
      await Promise.all(runners);
      return results;
    }
    
    function radioProgramsUrl(radioId, limit) {
      const count = limit === undefined || limit === null ? PROGRAM_LIMIT : limit;
      const query = new URLSearchParams({
        radioId: String(radioId),
        limit: String(count),
        offset: "0",
      });
      return PROGRAM_URL + "?" + query.toString();
    }
    
    function createPodcastSearch(ctx, deps) {
      const splayer = ctx.splayer;
      const blockArtist = deps && deps.blockArtist ? deps.blockArtist : null;
      const single = createSingleFlight();
    
      async function awaitBlockArtistReady() {
        if (!blockArtist || typeof blockArtist.ready !== "function") return;
        try {
          await blockArtist.ready();
        } catch (_) {
          /* 加载失败已在屏蔽歌手模块记录 */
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
    
      function warn(message, detail) {
        try {
          if (detail === undefined) splayer.log.warn(message);
          else splayer.log.warn(message, detail);
        } catch (_) {
          /* 忽略日志失败 */
        }
      }
    
      /** 节目 → 宿主候选；缺少真实 mainSong.id 的节目跳过 */
      function toCandidate(program, radio) {
        if (!program || !program.mainSong) return null;
        const rawId = program.mainSong.id;
        if (rawId === undefined || rawId === null) return null;
        const id = String(rawId).trim();
        if (!id || id === "0") return null;
        const dj = program.dj && program.dj.nickname ? program.dj.nickname : "";
        const radioName = program.radio && program.radio.name ? program.radio.name : "";
        const rawCover = program.blurCoverUrl || program.coverUrl || (radio && radio.picUrl) || "";
        const cover = toHttps(rawCover);
        const durationMs = Number(program.duration) || undefined;
        const candidate = {
          id: id,
          name: program.name == null ? "" : String(program.name),
          singer: dj || radioName || "",
          album: radioName || "",
          durationMs: durationMs,
        };
        const rawRadioId = radio && radio.id;
        const radioId = rawRadioId === undefined || rawRadioId === null ? "" : String(rawRadioId).trim();
        if (radioId) candidate.radioId = radioId;
        if (cover) candidate.cover = cover;
        return candidate;
      }
    
      async function searchRadios(keyword, offset, limit) {
        const query = new URLSearchParams({
          s: keyword,
          type: String(SEARCH_TYPE),
          limit: String(limit),
          offset: String(offset),
        });
        const response = await splayer.request(SEARCH_URL + "?" + query.toString(), {
          responseType: "json",
          timeout: SEARCH_TIMEOUT,
        });
        if (!isOkResponse(response)) {
          throw new Error("podcast search failed: http " + (response && response.status) + " code " + (response && response.body && response.body.code));
        }
        const body = response.body;
        const result = body.result && typeof body.result === "object" ? body.result : {};
        return {
          radios: Array.isArray(result.djRadios) ? result.djRadios : [],
          count: result.djRadiosCount,
        };
      }
    
      async function fetchPrograms(radioId, limit) {
        const response = await splayer.request(radioProgramsUrl(radioId, limit), {
          responseType: "json",
          timeout: SEARCH_TIMEOUT,
        });
        if (!isOkResponse(response)) {
          throw new Error("podcast program failed: radio " + radioId + " http " + (response && response.status) + " code " + (response && response.body && response.body.code));
        }
        const programs = response.body.programs;
        return Array.isArray(programs) ? programs : [];
      }
    
      async function onMusicSearch(req) {
        const keyword = String((req && req.keyword) || "").trim();
        if (!keyword) return { list: [] };
        const page = Math.max(1, Math.floor(Number(req && req.page) || 1));
        const hostLimit = Math.min(MAX_HOST_LIMIT, Math.max(1, Math.floor(Number(req && req.limit) || 20)));
        const queryLimit = Math.min(hostLimit, MAX_QUERY_LIMIT);
        const offset = (page - 1) * queryLimit;
    
        let searchResult;
        try {
          searchResult = await searchRadios(keyword, offset, queryLimit);
        } catch (error) {
          warn("[toolkit] podcast: search failed", error);
          return { list: [] };
        }
    
        const radios = searchResult.radios.slice(0, hostLimit);
        let failed = 0;
        let firstError = null;
        let programsByRadio;
        try {
          programsByRadio = await mapWithConcurrency(radios, MAX_CONCURRENCY, async function (radio) {
            const radioId = radio && radio.id;
            if (radioId === undefined || radioId === null || String(radioId) === "") return [];
            try {
              return await fetchPrograms(radioId);
            } catch (error) {
              failed += 1;
              if (!firstError) firstError = error;
              return [];
            }
          });
        } catch (error) {
          warn("[toolkit] podcast: programs failed", error);
          return { list: [] };
        }
        if (failed > 0) {
          warn("[toolkit] podcast: some radio programs failed", {
            failed: failed,
            total: radios.length,
            error: firstError ? String(firstError.message || firstError) : "",
          });
        }
    
        const list = [];
        const seen = new Set();
        outer:
        for (let r = 0; r < radios.length; r++) {
          const radio = radios[r];
          const programs = programsByRadio[r] || [];
          for (let p = 0; p < programs.length; p++) {
            const candidate = toCandidate(programs[p], radio);
            if (!candidate) continue;
            if (seen.has(candidate.id)) continue;
            seen.add(candidate.id);
            list.push(candidate);
            if (list.length >= hostLimit) break outer;
          }
        }
    
        const rawTotal = searchResult.count;
        let total = list.length;
        if (typeof rawTotal === "number" && Number.isFinite(rawTotal) && rawTotal >= 0) {
          total = Math.floor(rawTotal);
        } else if (typeof rawTotal === "string" && rawTotal.trim() !== "") {
          const parsed = Number(rawTotal);
          if (Number.isFinite(parsed) && parsed >= 0) total = Math.floor(parsed);
        }
        const hasMore = offset + queryLimit < total;
        return { list: list, total: total, hasMore: hasMore };
      }
    
      async function onMusicUrl(req) {
        const info = (req && req.musicInfo) || {};
        const rawId = info.id;
        if (rawId === undefined || rawId === null || String(rawId).trim() === "") return { url: "" };
        const id = String(rawId);
        const level = mapLevel(req && req.quality);
        try {
          const res = await splayer.api.call("netease", "song_url", { id: id, level: level });
          if (!res || res.ok === false) return { url: "" };
          const body = res.body;
          const first = body && Array.isArray(body.data) ? body.data[0] : null;
          const url = first && first.url ? String(first.url) : "";
          if (!url) return { url: "" };
          // 试听地址（freeTrialInfo 非空）原样返回，与内置平台行为一致
          return { url: url, quality: req && req.quality };
        } catch (error) {
          warn("[toolkit] podcast: song_url failed", error);
          return { url: "" };
        }
      }
    
      async function onMusicLyric(req) {
        const info = (req && req.musicInfo) || {};
        const rawId = info.id;
        if (rawId === undefined || rawId === null || String(rawId).trim() === "") return { lyric: "" };
        const id = String(rawId);
        try {
          const res = await splayer.api.call("netease", "lyric", { id: id });
          if (!res || res.ok === false) return { lyric: "" };
          const body = res.body || {};
          const lyric = body.lrc && body.lrc.lyric;
          if (!lyric) return { lyric: "" };
          return { lyric: lyric, tlyric: body.tlyric && body.tlyric.lyric };
        } catch (error) {
          warn("[toolkit] podcast: lyric failed", error);
          return { lyric: "" };
        }
      }
    
      /** 歌曲菜单：仅对播客来源（source === "plugin"）显示 */
      function menus() {
        return [{
          id: MENU.podcastLatest,
          label: "电台最新节目",
          sources: ["plugin"],
        }];
      }
    
      async function onMenuClick(menuId, track) {
        if (menuId !== MENU.podcastLatest) return null;
        return single.run(async function () {
          try {
            if (!track || track.source !== "plugin") return { toast: "这首歌不支持" };
            const plugin = track.plugin || null;
            if (!plugin || plugin.pluginId !== PLUGIN_ID || plugin.source !== SOURCE_KEY) {
              return { toast: "这首歌不支持" };
            }
            const musicInfo = plugin.musicInfo || null;
            const rawRadioId = musicInfo && musicInfo.radioId;
            const radioId = rawRadioId === undefined || rawRadioId === null ? "" : String(rawRadioId).trim();
            if (!radioId) return { toast: "这首歌不支持" };
    
            let programs;
            try {
              programs = await fetchPrograms(radioId, LATEST_PROGRAM_LIMIT);
            } catch (error) {
              warn("[toolkit] podcast: latest programs failed", error);
              return { toast: "获取最新节目失败" };
            }
            if (!Array.isArray(programs) || !programs.length) return { toast: "没找到最新节目" };
    
            await awaitBlockArtistReady();
            const seedId = musicInfo.id == null ? "" : String(musicInfo.id).trim();
            const mapped = programs
              .map(function (program) { return program && program.mainSong ? program.mainSong : null; })
              .filter(function (song) {
                if (!song || song.id == null) return false;
                const id = String(song.id).trim();
                return id !== "" && id !== "0";
              })
              .map(mapSongToTrack)
              .filter(function (item) { return item.id && item.id !== seedId; })
              .slice(0, LATEST_PROGRAM_LIMIT);
            const tracks = mapped.filter(function (item) { return !isBlockedArtistTrack(item); });
            if (!tracks.length) return { toast: "没找到最新节目" };
    
            // addToQueue 的 count 是提交数而非去重后实际插入数；先查队列（最多前 100 首）自行去重
            let existingIds = null;
            try {
              if (splayer.player && typeof splayer.player.getQueue === "function") {
                const queue = await splayer.player.getQueue({ limit: 100, offset: 0 });
                const queueTracks = queue && Array.isArray(queue.tracks) ? queue.tracks : [];
                existingIds = queueTracks.map(function (item) {
                  return item && item.id != null ? String(item.id) : "";
                });
              }
            } catch (error) {
              existingIds = null;
            }
    
            if (existingIds) {
              const existing = new Set(existingIds);
              const fresh = tracks.filter(function (item) {
                return !existing.has(String(item.id));
              });
              if (!fresh.length) return { toast: "最新节目已在队列" };
              await splayer.player.addToQueue(fresh, "next");
              return { toast: "已加入 " + fresh.length + " 期节目" };
            }
    
            // 查队列失败：回退到宿主返回的提交数
            const result = await splayer.player.addToQueue(tracks, "next");
            const count = result && typeof result.count === "number" ? result.count : 0;
            if (count > 0) return { toast: "已加入 " + count + " 期节目" };
            return { toast: "最新节目已在队列" };
          } catch (error) {
            warn("[toolkit] podcast: latest failed", error);
            return { toast: "获取最新节目失败" };
          }
        });
      }
    
      /** 插件源声明：无开关设置，始终可用；候选恒带 cover，不声明 musicPic */
      function sources() {
        return {
          [SOURCE_KEY]: {
            name: SOURCE_NAME,
            actions: ["musicSearch", "musicUrl", "musicLyric"],
          },
        };
      }
    
      return {
        sources: sources,
        menus: menus,
        onMenuClick: onMenuClick,
        onMusicSearch: onMusicSearch,
        onMusicUrl: onMusicUrl,
        onMusicLyric: onMusicLyric,
        fetchPrograms: fetchPrograms,
        toCandidate: toCandidate,
        SOURCE_KEY: SOURCE_KEY,
        SOURCE_NAME: SOURCE_NAME,
        SEARCH_URL: SEARCH_URL,
        PROGRAM_URL: PROGRAM_URL,
        LEVEL_MAP: LEVEL_MAP,
        MAX_CONCURRENCY: MAX_CONCURRENCY,
        LATEST_PROGRAM_LIMIT: LATEST_PROGRAM_LIMIT,
      };
    }
    
    module.exports = {
      createPodcastSearch,
      SOURCE_KEY,
      SOURCE_NAME,
      SEARCH_URL,
      PROGRAM_URL,
      LEVEL_MAP,
      MAX_CONCURRENCY,
      LATEST_PROGRAM_LIMIT,
    };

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

      function warn(message, error) {
        try {
          if (error === undefined) splayer.log.warn(message);
          else splayer.log.warn(message, error);
        } catch (_) {
          /* 忽略日志失败 */
        }
      }

      async function lrclib(path, query) {
        const url = LRCLIB_BASE + path + (query ? "?" + query.toString() : "");
        const response = await splayer.request(url, {
          responseType: "json",
          timeout: 10000,
          headers: { "User-Agent": "SPlayerNextToolkit/" + PLUGIN_VERSION },
        });
        if (!response || response.status < 200 || response.status >= 300) {
          throw new Error("lrclib http " + (response && response.status));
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
        if (!item || typeof item !== "object") return 0;
        return keywordRelevance(item.trackName, item.artistName, keyword, !!item.syncedLyrics);
      }

      async function onMusicSearch(req) {
        if (!enabled()) return { list: [] };
        // 宿主传入的 keyword 形如 “歌名 歌手1 歌手2”（单空格拼接，见宿主 metadata.ts），
        // 因此优先用 LRCLIB 的自由文本 q 参数；结构化 track_name/artist_name 只作后备。
        const keyword = String((req && req.keyword) || "").trim();
        const page = Math.max(1, Math.floor(Number(req && req.page) || 1));
        const limit = Math.min(50, Math.max(1, Math.floor(Number(req && req.limit) || 20)));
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
            warn("[toolkit] lyric: search failed", error);
            items = [];
          }
          if (items.length) break;
        }
        if (!items.length) return { list: [] };
        items = items
          .filter(function (item) {
            if (!item || typeof item !== "object" || item.id == null) return false;
            return String(item.id).trim() !== "";
          })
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
          const item = (await lrclib("/get/" + encodeURIComponent(String(id)))) || {};
          const lyric = item.syncedLyrics || item.plainLyrics || "";
          if (!lyric) throw new Error("empty lyric");
          return { lyric: lyric };
        } catch (error) {
          warn("[toolkit] lyric: fetch failed", error);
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

      function warn(message, error) {
        try {
          if (error === undefined) splayer.log.warn(message);
          else splayer.log.warn(message, error);
        } catch (_) {
          /* 忽略日志失败 */
        }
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
        if (!response || response.status < 200 || response.status >= 300) throw new Error("itunes http " + (response && response.status));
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
        if (!response || response.status < 200 || response.status >= 300) throw new Error("itunes lookup http " + (response && response.status));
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
        const page = Math.max(1, Math.floor(Number(req && req.page) || 1));
        const limit = Math.min(50, Math.max(1, Math.floor(Number(req && req.limit) || 20)));
        if (!keyword) return { list: [] };

        const primary = primaryCountry();
        let primaryResults;
        try {
          primaryResults = await itunesSearch(primary, keyword);
        } catch (error) {
          warn("[toolkit] cover: search failed", error);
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
            warn("[toolkit] cover: fallback search failed", error);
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
          warn("[toolkit] cover: lookup failed", error);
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
  // ---- features/comment-fullscreen.js ----
  __define("features/comment-fullscreen.js", function (module, exports, __load) {
    "use strict";
    
    /**
     * 评论全屏：把宿主评论弹窗放大到接近全屏（96vw × 92vh）。
     *
     * 为什么需要注入：宿主官方插件 API 没有打开 / 调整宿主 UI 的入口，评论弹窗是
     * SDialog（MusicCommentsDialog.vue 传入 width="min(860px, 92vw)"、
     * height="min(720px, 84vh)"）。插件只在自己的沙箱里运行，拿不到渲染进程 DOM，
     * 因此按 issue #31 验证过的路径做最小注入：
     *   插件沙箱 Buffer -> 宿主 utility 进程 process
     *   -> process._debugProcess(ppid) 让主进程 inspector 监听 127.0.0.1:9229
     *   -> WebSocket Runtime.evaluate 在主进程里取 Electron BrowserWindow
     *   -> webContents.executeJavaScript 往主窗口渲染进程注入 <style> 与 MutationObserver
     * 只改渲染进程的样式与属性，不碰宿主外部配置、不写任何文件；只匹配评论弹窗
     * 独有的内联宽高（860px / 720px），不使用全局通配选择器，不影响其他 SDialog 和其他窗口。
     *
     * 失败（拿不到宿主 Node / 主进程 PID / 端口被占用 / 注入异常）一律静默降级，
     * 只通过 splayer.log.warn 记录一次，不弹 toast、不影响插件其他功能。
     *
     * 已知限制：宿主 loader 停用 / 卸载插件时只清理沙箱定时器与回调，不会重载渲染进程，
     * 也没有插件卸载钩子；停用或卸载后已注入的样式会保留到应用重启（设置里关闭开关可立即撤销）。
     */
    const { SETTING } = __load("../core/constants");
    
    const STYLE_ID = "splayer-next-toolkit-comments-fullscreen";
    const DIALOG_ATTR = "data-splayer-toolkit-comments";
    const OVERLAY_ATTR = "data-splayer-toolkit-comments-overlay";
    const WINDOW_KEY = "__splayerNextToolkitCommentFullscreen";
    const COMMENT_WIDTH_TOKEN = "860px";
    const COMMENT_HEIGHT_TOKEN = "720px";
    const INSPECTOR_PORT = 9229;
    
    /** 标记在评论弹窗内部结构上的自定义 class（CSS 只依赖这些 class，不依赖宿主 Tailwind 工具类） */
    const CLASS_NAMES = Object.freeze({
      content: "stk-comments-content",
      title: "stk-comments-title",
      close: "stk-comments-close",
      root: "stk-comments-root",
      toolbar: "stk-comments-toolbar",
      scroll: "stk-comments-scroll",
      list: "stk-comments-list",
      card: "stk-comments-card",
      footer: "stk-comments-footer",
    });
    
    /** 注入到渲染进程的样式：只命中被标记的评论弹窗及其相邻遮罩 */
    function styleCss() {
      var dialog = '[data-dialog-content][' + DIALOG_ATTR + '="1"]';
      var overlay = '[data-dialog-overlay][' + OVERLAY_ATTR + '="1"]';
      var content = dialog + " ." + CLASS_NAMES.content;
      var title = dialog + " ." + CLASS_NAMES.title;
      var close = dialog + " ." + CLASS_NAMES.close;
      var root = dialog + " ." + CLASS_NAMES.root;
      var toolbar = dialog + " ." + CLASS_NAMES.toolbar;
      var scroll = dialog + " ." + CLASS_NAMES.scroll;
      var list = dialog + " ." + CLASS_NAMES.list;
      var card = dialog + " ." + CLASS_NAMES.card;
      var footer = dialog + " ." + CLASS_NAMES.footer;
      return [
        dialog + " {",
        "  --stk-comments-content-width: 1120px;",
        "  width: 96vw !important;",
        "  height: 92vh !important;",
        "  max-width: none !important;",
        "  max-height: none !important;",
        "  border-radius: 20px !important;",
        "  border-color: rgb(var(--s-outline-variant) / 0.35) !important;",
        "  box-shadow: 0 28px 72px -20px rgb(0 0 0 / 0.45), 0 8px 24px -10px rgb(0 0 0 / 0.22) !important;",
        "}",
        overlay + " {",
        "  background-color: rgb(0 0 0 / 0.55) !important;",
        "  -webkit-backdrop-filter: blur(6px) saturate(1.05);",
        "  backdrop-filter: blur(6px) saturate(1.05);",
        "}",
        content + " {",
        "  display: flex;",
        "  flex-direction: column;",
        "  overflow: hidden !important;",
        "}",
        title + " {",
        "  box-sizing: border-box;",
        "  width: 100%;",
        "  max-width: var(--stk-comments-content-width);",
        "  margin: 0 auto;",
        "  padding: 18px 52px 10px 20px !important;",
        "  letter-spacing: -0.01em;",
        "}",
        close + " {",
        "  top: 14px !important;",
        "  right: max(12px, calc((100% - var(--stk-comments-content-width)) / 2 + 8px)) !important;",
        "}",
        root + " {",
        "  box-sizing: border-box;",
        "  width: 100%;",
        "  max-width: var(--stk-comments-content-width);",
        "  height: 100%;",
        "  min-height: 0;",
        "  margin: 0 auto;",
        "  gap: 10px !important;",
        "}",
        toolbar + " {",
        "  padding: 0 2px;",
        "}",
        scroll + " {",
        "  padding-right: 6px !important;",
        "  overscroll-behavior: contain;",
        "  scrollbar-width: thin;",
        "  scrollbar-color: rgb(var(--s-on-surface) / 0.18) transparent;",
        "}",
        scroll + "::-webkit-scrollbar {",
        "  width: 10px;",
        "}",
        scroll + "::-webkit-scrollbar-track {",
        "  background: transparent;",
        "}",
        scroll + "::-webkit-scrollbar-thumb {",
        "  background-color: rgb(var(--s-on-surface) / 0.16);",
        "  border: 3px solid transparent;",
        "  border-radius: 999px;",
        "  background-clip: padding-box;",
        "}",
        scroll + "::-webkit-scrollbar-thumb:hover {",
        "  background-color: rgb(var(--s-on-surface) / 0.32);",
        "}",
        list + " {",
        "  display: flex;",
        "  flex-direction: column;",
        "  gap: 10px;",
        "}",
        list + " > ." + CLASS_NAMES.card + " {",
        "  margin-top: 0 !important;",
        "  min-width: 0;",
        "}",
        card + " {",
        "  border-radius: 12px !important;",
        "  border-color: rgb(var(--s-outline-variant) / 0.32) !important;",
        "  padding: 12px 14px !important;",
        "  box-shadow: 0 1px 2px rgb(0 0 0 / 0.04);",
        "  transition: border-color 180ms ease, box-shadow 180ms ease;",
        "}",
        card + ":hover {",
        "  border-color: rgb(var(--s-primary) / 0.35) !important;",
        "  box-shadow: 0 6px 18px -8px rgb(0 0 0 / 0.22);",
        "}",
        footer + " {",
        "  margin-top: -2px;",
        "  padding: 10px 2px 0;",
        "  border-top: 1px solid rgb(var(--s-outline-variant) / 0.32);",
        "  color: rgb(var(--s-on-surface-variant) / 0.85);",
        "  line-height: 1.4;",
        "}",
        "@media (min-width: 1280px) {",
        "  " + list + " {",
        "    display: grid;",
        "    grid-template-columns: repeat(2, minmax(0, 1fr));",
        "    gap: 12px;",
        "    align-items: stretch;",
        "  }",
        "  " + card + " {",
        "    break-inside: avoid;",
        "  }",
        "}",
        "@media (prefers-reduced-motion: reduce) {",
        "  " + overlay + " {",
        "    -webkit-backdrop-filter: none;",
        "    backdrop-filter: none;",
        "  }",
        "  " + card + " {",
        "    transition: none;",
        "  }",
        "}",
      ].join("\n");
    }
    
    /**
     * 在渲染进程执行的页面脚本（通过 toString 传到主进程再 executeJavaScript）。
     * 必须自包含：不能引用本模块作用域里的变量。
     * @param command - "apply" 注入样式与观察器；"remove" 撤销全部改动
     * @param cfg - 常量配置（样式 id、标记属性、自定义 class、匹配用的宽高 token）
     */
    function pageWorker(command, cfg) {
      var doc = typeof document !== "undefined" ? document : null;
      var win = typeof window !== "undefined" ? window : null;
      if (!doc || !doc.documentElement) return { ok: false, error: "no-document" };
    
      var cls = cfg.classes;
      var classNames = [
        cls.content,
        cls.title,
        cls.close,
        cls.root,
        cls.toolbar,
        cls.scroll,
        cls.list,
        cls.card,
        cls.footer,
      ];
    
      function elements(parent) {
        var out = [];
        if (!parent || !parent.children) return out;
        for (var i = 0; i < parent.children.length; i += 1) out.push(parent.children[i]);
        return out;
      }
    
      function addClass(el, name) {
        if (!el || !name) return;
        if (el.classList) {
          if (!el.classList.contains(name)) el.classList.add(name);
          return;
        }
        var current = el.getAttribute && el.getAttribute("class") ? String(el.getAttribute("class")) : "";
        var parts = current ? current.split(/\s+/) : [];
        if (parts.indexOf(name) === -1) {
          parts.push(name);
          if (el.setAttribute) el.setAttribute("class", parts.join(" "));
        }
      }
    
      function removeClass(el, name) {
        if (!el || !name) return;
        if (el.classList) {
          if (el.classList.contains(name)) el.classList.remove(name);
          return;
        }
        var current = el.getAttribute && el.getAttribute("class") ? String(el.getAttribute("class")) : "";
        var parts = current ? current.split(/\s+/) : [];
        var kept = [];
        for (var i = 0; i < parts.length; i += 1) {
          if (parts[i] && parts[i] !== name) kept.push(parts[i]);
        }
        if (el.setAttribute) el.setAttribute("class", kept.join(" "));
      }
    
      function clearClasses(node) {
        if (!node) return;
        for (var n = 0; n < classNames.length; n += 1) removeClass(node, classNames[n]);
        var kids = elements(node);
        for (var i = 0; i < kids.length; i += 1) clearClasses(kids[i]);
      }
    
      function hasSelector(node, selector) {
        try {
          return !!(node && node.querySelector && node.querySelector(selector));
        } catch (error) {
          return false;
        }
      }
    
      function removeAll() {
        var style = doc.getElementById(cfg.styleId);
        if (style && style.parentNode) style.parentNode.removeChild(style);
        var marked = doc.querySelectorAll("[" + cfg.dialogAttr + "]");
        for (var i = 0; i < marked.length; i += 1) {
          if (marked[i].hasAttribute(cfg.dialogAttr)) marked[i].removeAttribute(cfg.dialogAttr);
          clearClasses(marked[i]);
        }
        var overlays = doc.querySelectorAll("[" + cfg.overlayAttr + "]");
        for (var j = 0; j < overlays.length; j += 1) overlays[j].removeAttribute(cfg.overlayAttr);
        try {
          var leftovers = doc.querySelectorAll("." + classNames.join(", ."));
          for (var k = 0; k < leftovers.length; k += 1) {
            for (var c = 0; c < classNames.length; c += 1) removeClass(leftovers[k], classNames[c]);
          }
        } catch (error) { /* ignore */ }
        var state = win && win[cfg.windowKey];
        if (state && state.observer) {
          try { state.observer.disconnect(); } catch (error) { /* ignore */ }
        }
        if (win) {
          try { delete win[cfg.windowKey]; } catch (error) { win[cfg.windowKey] = undefined; }
        }
        return { ok: true, mode: "remove" };
      }
    
      if (command === "remove") return removeAll();
    
      var style = doc.getElementById(cfg.styleId);
      if (!style) {
        style = doc.createElement("style");
        style.id = cfg.styleId;
        style.textContent = cfg.css;
        (doc.head || doc.documentElement).appendChild(style);
      } else if (style.textContent !== cfg.css) {
        style.textContent = cfg.css;
      }
    
      function matches(node) {
        if (!node || typeof node.hasAttribute !== "function") return false;
        if (!node.hasAttribute("data-dialog-content")) return false;
        var width = node.style && node.style.width ? String(node.style.width) : "";
        var height = node.style && node.style.height ? String(node.style.height) : "";
        return width.indexOf(cfg.widthToken) !== -1 && height.indexOf(cfg.heightToken) !== -1;
      }
    
      function isScrollable(node) {
        try {
          if (win && typeof win.getComputedStyle === "function") {
            var computed = win.getComputedStyle(node);
            if (computed && /(auto|scroll)/.test(String(computed.overflowY || ""))) return true;
          }
        } catch (error) { /* ignore */ }
        var value = node.getAttribute ? String(node.getAttribute("class") || "") : "";
        return /\boverflow-y-(auto|scroll)\b/.test(value);
      }
    
      /** 给评论弹窗内部结构打自定义 class；失败时等待下一次 DOM 变化重试 */
      function tagDialog(dialog) {
        var direct = elements(dialog);
        var slot = null;
        for (var i = 0; i < direct.length; i += 1) {
          if (hasSelector(direct[i], '[role="tablist"]')) {
            slot = direct[i];
            break;
          }
        }
        if (!slot) return false;
        var root = slot.firstElementChild || elements(slot)[0];
        if (!root || !root.children || root.children.length < 2) return false;
        var toolbar = root.children[0];
        if (!hasSelector(toolbar, '[role="tablist"]')) return false;
        var middle = root.children[1];
        var footer = root.children.length >= 3 ? root.children[root.children.length - 1] : null;
    
        var titleMarked = false;
        for (var t = 0; t < direct.length; t += 1) {
          if (direct[t] === slot) continue;
          if (hasSelector(direct[t], "h2") || hasSelector(direct[t], '[role="heading"]')) {
            addClass(direct[t], cls.title);
            titleMarked = true;
            break;
          }
        }
        if (!titleMarked) {
          for (var q = 0; q < direct.length; q += 1) {
            if (direct[q] === slot) break;
            var titleTag = direct[q].tagName ? String(direct[q].tagName).toUpperCase() : "";
            if (titleTag !== "BUTTON" && direct[q].children && direct[q].children.length) {
              addClass(direct[q], cls.title);
              break;
            }
          }
        }
        for (var b = 0; b < direct.length; b += 1) {
          var tag = direct[b].tagName ? String(direct[b].tagName).toUpperCase() : "";
          if (tag === "BUTTON") addClass(direct[b], cls.close);
        }
        addClass(slot, cls.content);
        addClass(root, cls.root);
        addClass(toolbar, cls.toolbar);
    
        if (isScrollable(middle)) {
          addClass(middle, cls.scroll);
          var list = middle.firstElementChild || elements(middle)[0];
          if (list) {
            addClass(list, cls.list);
            var cards = elements(list);
            for (var c = 0; c < cards.length; c += 1) addClass(cards[c], cls.card);
          }
        }
        if (footer) addClass(footer, cls.footer);
        return true;
      }
    
      function unmarkDialog(dialog) {
        if (dialog.hasAttribute(cfg.dialogAttr)) dialog.removeAttribute(cfg.dialogAttr);
        clearClasses(dialog);
      }
    
      function syncOverlays(matched) {
        var desired = [];
        for (var i = 0; i < matched.length; i += 1) {
          var prev = matched[i].previousElementSibling;
          if (prev && typeof prev.hasAttribute === "function" && prev.hasAttribute("data-dialog-overlay")) {
            if (desired.indexOf(prev) === -1) desired.push(prev);
          }
        }
        var marked = doc.querySelectorAll("[" + cfg.overlayAttr + "]");
        for (var j = 0; j < marked.length; j += 1) {
          if (desired.indexOf(marked[j]) === -1) marked[j].removeAttribute(cfg.overlayAttr);
        }
        for (var k = 0; k < desired.length; k += 1) {
          if (desired[k].getAttribute(cfg.overlayAttr) !== "1") desired[k].setAttribute(cfg.overlayAttr, "1");
        }
      }
    
      function sweep() {
        var list = doc.querySelectorAll("[data-dialog-content]");
        var matched = [];
        for (var i = 0; i < list.length; i += 1) {
          var node = list[i];
          if (matches(node)) {
            matched.push(node);
            if (node.getAttribute(cfg.dialogAttr) !== "1") node.setAttribute(cfg.dialogAttr, "1");
            clearClasses(node);
            tagDialog(node);
          } else if (node.hasAttribute(cfg.dialogAttr)) {
            unmarkDialog(node);
          }
        }
        syncOverlays(matched);
        return matched.length;
      }
    
      var state = win[cfg.windowKey] || {};
      if (!state.observer && typeof MutationObserver === "function") {
        var observer = new MutationObserver(function () { sweep(); });
        observer.observe(doc.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["style"],
        });
        state.observer = observer;
        win[cfg.windowKey] = state;
      }
      var matched = sweep();
      return { ok: true, mode: "apply", matched: matched };
    }
    
    function buildPageCode(command) {
      var cfg = {
        styleId: STYLE_ID,
        dialogAttr: DIALOG_ATTR,
        overlayAttr: OVERLAY_ATTR,
        windowKey: WINDOW_KEY,
        widthToken: COMMENT_WIDTH_TOKEN,
        heightToken: COMMENT_HEIGHT_TOKEN,
        classes: CLASS_NAMES,
        css: styleCss(),
      };
      return "(" + pageWorker.toString() + ")(" + JSON.stringify(command) + "," + JSON.stringify(cfg) + ")";
    }
    
    /**
     * 在主进程里执行的桥接函数（通过 inspector 的 Runtime.evaluate 执行）。
     * 必须自包含：只用参数 cfg 与主进程全局。
     * 取 Electron -> 只挑主窗口（renderer/index.html 或本地开发地址）-> executeJavaScript。
     * 若 inspector 是本次打开的，返回前在主进程安排关闭，避免 9229 常驻。
     */
    async function mainBridge(cfg) {
      try {
        if (typeof process === "undefined" || process.pid !== cfg.mainPid) {
          return { ok: false, error: "pid-mismatch" };
        }
        var path = process.getBuiltinModule("path");
        var createRequire = process.getBuiltinModule("module").createRequire;
        var candidates = [];
        try {
          if (process.resourcesPath) {
            candidates.push(path.join(process.resourcesPath, "app.asar", "out", "main", "index.js"));
            candidates.push(path.join(process.resourcesPath, "app", "out", "main", "index.js"));
          }
        } catch (error) { /* ignore */ }
        try {
          candidates.push(path.join(process.cwd(), "index.js"));
        } catch (error) { /* ignore */ }
        candidates.push(process.execPath);
    
        var electron = null;
        for (var i = 0; i < candidates.length && !electron; i += 1) {
          var base = candidates[i];
          try {
            if (!base || !path.isAbsolute(base)) continue;
            electron = createRequire(base)("electron");
          } catch (error) {
            electron = null;
          }
        }
        if (!electron || !electron.BrowserWindow) return { ok: false, error: "electron-unavailable" };
    
        function isMainWindow(win) {
          try {
            if (!win || (typeof win.isDestroyed === "function" && win.isDestroyed())) return false;
            var contents = win.webContents;
            if (!contents || typeof contents.executeJavaScript !== "function") return false;
            var url = typeof contents.getURL === "function" ? String(contents.getURL() || "") : "";
            if (/\/renderer\/index\.html(?:[?#]|$)/.test(url)) return true;
            return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?(?:[?#]|$)/.test(url);
          } catch (error) {
            return false;
          }
        }
    
        function waitLoaded(contents) {
          return new Promise(function (resolve) {
            if (typeof contents.isLoading !== "function" || !contents.isLoading()) return resolve();
            var done = false;
            var timer = setTimeout(finish, 8000);
            function finish() {
              if (done) return;
              done = true;
              clearTimeout(timer);
              try { contents.removeListener("did-finish-load", finish); } catch (error) { /* ignore */ }
              resolve();
            }
            try { contents.once("did-finish-load", finish); } catch (error) { finish(); }
          });
        }
    
        async function findMainWindows() {
          for (var attempt = 0; attempt < 15; attempt += 1) {
            var all = electron.BrowserWindow.getAllWindows();
            var matched = all.filter(isMainWindow);
            if (matched.length) return matched;
            var pending = all.filter(function (win) {
              try {
                return win && !win.isDestroyed() && win.webContents && typeof win.webContents.executeJavaScript === "function";
              } catch (error) {
                return false;
              }
            });
            if (!pending.length) return [];
            await new Promise(function (resolve) { setTimeout(resolve, 200); });
          }
          return electron.BrowserWindow.getAllWindows().filter(isMainWindow);
        }
    
        var windows = await findMainWindows();
        var results = [];
        for (var j = 0; j < windows.length; j += 1) {
          var contents = windows[j].webContents;
          try {
            await waitLoaded(contents);
            var result = await contents.executeJavaScript(cfg.pageCode, true);
            results.push(result);
          } catch (error) {
            results.push({ ok: false, error: String((error && error.message) || error) });
          }
        }
        return { ok: true, windows: windows.length, results: results };
      } finally {
        if (cfg.closeInspector) {
          try {
            setTimeout(function () {
              try { if (typeof process._debugEnd === "function") process._debugEnd(); } catch (error) { /* ignore */ }
            }, 600);
          } catch (error) { /* ignore */ }
        }
      }
    }
    
    /** 检测是否运行在真实宿主（Electron utility 进程）里，并拿到真实 process / 主进程 PID */
    function detectHostRuntime() {
      try {
        if (typeof Buffer === "undefined" || !Buffer || !Buffer.constructor) {
          return { ok: false, skipped: true, reason: "no-buffer" };
        }
        var host = Buffer.constructor("return globalThis")();
        var node = host && host.process;
        if (!node || typeof node.getBuiltinModule !== "function") {
          return { ok: false, skipped: true, reason: "no-node" };
        }
        if (!node.versions || !node.versions.electron) {
          return { ok: false, skipped: true, reason: "not-electron" };
        }
        var pid = node.ppid;
        if (!Number.isInteger(pid) || pid <= 0) return { ok: false, reason: "no-main-pid" };
        if (typeof node._debugProcess !== "function") return { ok: false, reason: "no-debug-process" };
        return { ok: true, host: host, node: node, pid: pid };
      } catch (error) {
        return { ok: false, reason: "detect-failed", error: error };
      }
    }
    
    function delay(ms) {
      return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }
    
    function httpJson(http, url, timeoutMs) {
      return new Promise(function (resolve) {
        var done = false;
        function finish(value) {
          if (done) return;
          done = true;
          resolve(value);
        }
        var request;
        try {
          request = http.get(url, function (response) {
            var body = "";
            response.setEncoding("utf8");
            response.on("data", function (chunk) { body += chunk; });
            response.on("error", function () { finish(null); });
            response.on("end", function () {
              try { finish(JSON.parse(body)); } catch (error) { finish(null); }
            });
          });
        } catch (error) {
          return finish(null);
        }
        request.on("error", function () { finish(null); });
        request.setTimeout(timeoutMs || 1500, function () {
          try { request.destroy(); } catch (error) { /* ignore */ }
          finish(null);
        });
      });
    }
    
    function cdpEvaluate(WebSocketImpl, wsUrl, expression, timeoutMs) {
      return new Promise(function (resolve) {
        if (!WebSocketImpl) return resolve({ ok: false, error: "no-websocket" });
        var socket;
        try {
          socket = new WebSocketImpl(wsUrl);
        } catch (error) {
          return resolve({ ok: false, error: String((error && error.message) || error) });
        }
        var settled = false;
        var timer = setTimeout(function () { finish({ ok: false, error: "timeout" }); }, timeoutMs || 15000);
        function finish(value) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { socket.close(); } catch (error) { /* ignore */ }
          resolve(value);
        }
        socket.onopen = function () {
          try {
            socket.send(JSON.stringify({
              id: 1,
              method: "Runtime.evaluate",
              params: {
                expression: expression,
                awaitPromise: true,
                returnByValue: true,
                includeCommandLineAPI: true,
              },
            }));
          } catch (error) {
            finish({ ok: false, error: "send: " + String((error && error.message) || error) });
          }
        };
        socket.onmessage = function (event) {
          var message;
          try { message = JSON.parse(String(event.data)); } catch (error) { return; }
          if (!message || message.id !== 1) return;
          if (message.error) return finish({ ok: false, error: message.error.message || "cdp-error" });
          var result = message.result || {};
          if (result.exceptionDetails) {
            var details = result.exceptionDetails;
            var description = details.exception && details.exception.description;
            return finish({ ok: false, error: description || details.text || "exception" });
          }
          finish({ ok: true, value: result.result ? result.result.value : undefined });
        };
        socket.onerror = function () { finish({ ok: false, error: "ws-error" }); };
        socket.onclose = function () { finish({ ok: false, error: "ws-closed" }); };
      });
    }
    
    async function findInspectorTarget(http, WebSocketImpl, pid) {
      var list = await httpJson(http, "http://127.0.0.1:" + INSPECTOR_PORT + "/json/list", 700);
      if (!Array.isArray(list)) return null;
      for (var i = 0; i < list.length; i += 1) {
        var entry = list[i];
        if (!entry || !entry.webSocketDebuggerUrl || entry.type !== "node") continue;
        var probe = await cdpEvaluate(WebSocketImpl, entry.webSocketDebuggerUrl, "process.pid", 1500);
        if (probe && probe.ok && Number(probe.value) === Number(pid)) return entry;
      }
      return null;
    }
    
    function makeLogOnce(splayer) {
      var warned = false;
      return function (tag, message, error) {
        if (warned) return;
        warned = true;
        try {
          var detail = error ? (error && error.message ? error.message : String(error)) : "";
          splayer.log.warn("[toolkit] comment fullscreen unavailable:", message, detail);
        } catch (ignored) { /* ignore */ }
      };
    }
    
    async function injectViaInspector(mode, pageCode, logOnce) {
      var runtime = detectHostRuntime();
      if (!runtime.ok) {
        if (!runtime.skipped) logOnce("fullscreen", runtime.reason, runtime.error);
        return { ok: false, skipped: !!runtime.skipped, reason: runtime.reason };
      }
      var node = runtime.node;
      var host = runtime.host;
      var http;
      try {
        http = node.getBuiltinModule("http");
      } catch (error) {
        http = null;
      }
      var WebSocketImpl = host.WebSocket;
      if (!http || !WebSocketImpl) {
        logOnce("fullscreen", "no-transport", null);
        return { ok: false, reason: "no-transport" };
      }
    
      var target = await findInspectorTarget(http, WebSocketImpl, runtime.pid);
      var opened = false;
      if (!target) {
        try {
          node._debugProcess(runtime.pid);
          opened = true;
        } catch (error) {
          logOnce("fullscreen", "debug-process-failed", error);
          return { ok: false, reason: "debug-process" };
        }
        for (var attempt = 0; attempt < 60 && !target; attempt += 1) {
          target = await findInspectorTarget(http, WebSocketImpl, runtime.pid);
          if (!target) await delay(100);
        }
      }
      if (!target) {
        logOnce("fullscreen", "inspector-target-not-found", null);
        return { ok: false, reason: "inspector-target-not-found" };
      }
    
      var mainExecuted = false;
      try {
        var bridgeCfg = { mainPid: runtime.pid, pageCode: pageCode, closeInspector: opened };
        var expression = "(" + mainBridge.toString() + ")(" + JSON.stringify(bridgeCfg) + ")";
        var evaluated = await cdpEvaluate(WebSocketImpl, target.webSocketDebuggerUrl, expression, 20000);
        if (!evaluated || !evaluated.ok) {
          logOnce("fullscreen", "evaluate-failed", evaluated && evaluated.error);
          return { ok: false, reason: "evaluate" };
        }
        mainExecuted = true;
        var value = evaluated.value;
        if (!value || value.ok === false) {
          logOnce("fullscreen", "bridge-failed", value && value.error);
          return { ok: false, reason: (value && value.error) || "bridge-failed" };
        }
        var results = Array.isArray(value.results) ? value.results : [];
        var okCount = results.filter(function (item) { return item && item.ok; }).length;
        if (!value.windows || !okCount) {
          logOnce("fullscreen", value.windows === 0 ? "no-window" : "page-script-failed", null);
          return { ok: false, reason: value.windows === 0 ? "no-window" : "page-script-failed", windows: value.windows || 0 };
        }
        return { ok: true, mode: mode, windows: value.windows, pages: okCount };
      } finally {
        if (opened) {
          try {
            host.setTimeout(function () {
              try { node._debugEnd(); } catch (error) { /* ignore */ }
              // 主进程桥接没跑起来时 inspector 可能仍开着：再尝试从主进程侧关闭一次
              if (!mainExecuted) {
                cdpEvaluate(WebSocketImpl, target.webSocketDebuggerUrl, "process._debugEnd()", 1200).catch(function () {});
              }
            }, 1000);
          } catch (error) { /* ignore */ }
        }
      }
    }
    
    /**
     * 创建评论全屏模块。
     * options.transport(mode, pageCode) 仅测试注入用；生产环境走 inspector 注入。
     */
    function createCommentFullscreen(ctx, options) {
      const splayer = ctx.splayer;
      const transport = options && typeof options.transport === "function" ? options.transport : null;
      const logOnce = makeLogOnce(splayer);
      const state = { current: null, lastResult: null };
      let queue = Promise.resolve();
    
      function isEnabled() {
        return splayer.getSetting(SETTING.commentFullscreenEnabled) !== false;
      }
    
      async function run(mode) {
        const pageCode = buildPageCode(mode);
        let result;
        try {
          if (transport) result = await transport(mode, pageCode);
          else result = await injectViaInspector(mode, pageCode, logOnce);
        } catch (error) {
          logOnce("fullscreen", "inject-exception", error);
          result = { ok: false, reason: "exception" };
        }
        state.lastResult = result;
        if (result && result.ok) state.current = mode === "apply" ? "apply" : null;
        return result;
      }
    
      function enqueue(mode) {
        queue = queue.then(function () { return run(mode); }, function () { return run(mode); });
        return queue;
      }
    
      function activate() {
        if (!isEnabled()) return Promise.resolve({ ok: false, skipped: true, reason: "disabled" });
        return enqueue("apply");
      }
    
      function deactivate() {
        return enqueue("remove");
      }
    
      function onSettingChange(value) {
        if (value === false) return deactivate();
        return activate();
      }
    
      /** 插件启动：开启时注入；关闭时也执行一次撤销，清理上次异常残留的样式 */
      function start() {
        return isEnabled() ? activate() : deactivate();
      }
    
      function whenIdle() {
        return queue;
      }
    
      return { start, activate, deactivate, onSettingChange, whenIdle, buildPageCode, styleCss, _state: state };
    }
    
    module.exports = {
      createCommentFullscreen,
      buildPageCode,
      styleCss,
      detectHostRuntime,
      CLASS_NAMES,
      STYLE_ID,
      DIALOG_ATTR,
      OVERLAY_ATTR,
      WINDOW_KEY,
      COMMENT_WIDTH_TOKEN,
      COMMENT_HEIGHT_TOKEN,
      INSPECTOR_PORT,
    };

  });
  // ---- index.js ----
  __define("index.js", function (module, exports, __load) {
    "use strict";
    
    /**
     * SPlayer Next Toolkit 入口：只保留 Next 1.2.1 没有的能力
     * （歌词 / 封面补全、音量上限与夜间限制、复制热门评论、相似歌曲、相似漫游、
     * 屏蔽歌曲、屏蔽歌手、清空屏蔽名单、复制队列歌单、歌手热门歌曲、队列播完停止、评论全屏、播客搜索与电台最新节目入队）。本文件由 scripts/build.js 与 core/、features/ 一起打包为单文件插件。
     */
    const { PLUGIN_ID, PLUGIN_VERSION, API_LEVEL, SETTING } = __load("./core/constants");
    const { createVolumeLimiter } = __load("./features/volume-limiter");
    const { createCommentTools } = __load("./features/comment-tools");
    const { createLyricFallback } = __load("./features/lyric-fallback");
    const { createCoverFallback } = __load("./features/cover-fallback");
    const { createCommentFullscreen } = __load("./features/comment-fullscreen");
    const { createSimilarSongs } = __load("./features/similar-songs");
    const { createBlacklist } = __load("./features/blacklist");
    const { createBlockArtist } = __load("./features/block-artist");
    const { createClearBlocked } = __load("./features/clear-blocked");
    const { createSimilarRoam } = __load("./features/similar-roam");
    const { createPodcastSearch } = __load("./features/podcast-search");
    const { createQueueExport } = __load("./features/queue-export");
    const { createArtistHot } = __load("./features/artist-hot");
    const { createStopAfterQueue } = __load("./features/stop-after-queue");
    
    /** 设置声明：7 项，每项说明「对用户意味着什么」，不写实现细节与产品名 */
    function buildSettings() {
      return [
        {
          key: SETTING.lyricEnabled,
          type: "switch",
          label: "歌词补全",
          default: true,
          description: "内置来源找不到歌词时自动联网查找",
        },
        {
          key: SETTING.coverEnabled,
          type: "switch",
          label: "封面补全",
          default: true,
          description: "歌曲没有封面时自动联网匹配",
        },
        {
          key: SETTING.commentFullscreenEnabled,
          type: "switch",
          label: "评论全屏",
          default: true,
          description: "打开歌曲评论时放大到接近全屏，关闭后恢复默认大小",
        },
        {
          key: SETTING.volumeEnabled,
          type: "switch",
          label: "限制最大音量",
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
     * 创建插件实例。ctx 可注入假宿主；commentFullscreenTransport 仅供测试注入。
     * 返回各功能实例，供测试直接调用。
     */
    function createToolkit(ctx) {
      const splayer = ctx.splayer;
      const context = { splayer: splayer };
      if (typeof ctx.now === "function") context.now = ctx.now;
      else if (ctx.clock && typeof ctx.clock.now === "function") {
        context.now = function () { return ctx.clock.now(); };
      }
    
      const limiter = createVolumeLimiter(context);
      const comments = createCommentTools(context);
      const lyric = createLyricFallback(context);
      const cover = createCoverFallback(context);
      const blockArtist = createBlockArtist(context);
      const podcast = createPodcastSearch(context, { blockArtist: blockArtist });
      const similar = createSimilarSongs(context, { blockArtist: blockArtist });
      const fullscreen = createCommentFullscreen(context, {
        transport: ctx.commentFullscreenTransport,
      });
    
      const blacklist = createBlacklist(context);
      const clearBlocked = createClearBlocked(context, { blacklist: blacklist, blockArtist: blockArtist });
      const queueExport = createQueueExport(context);
      const artistHot = createArtistHot(context, { blockArtist: blockArtist });
      let roam = null;
      let stopAfterQueue = null;
    
      /** 汇总菜单：复制热门评论 + 相似歌曲 + 屏蔽歌曲 + 相似漫游 + 复制队列歌单 + 歌手热门歌曲 + 电台最新节目 + 队列播完停止 + 屏蔽歌手 + 清空屏蔽名单（共 10 项） */
      function buildMenus() {
        return comments.menus()
          .concat(similar.menus())
          .concat(blacklist.menus())
          .concat(roam.menus())
          .concat(queueExport.menus())
          .concat(artistHot.menus())
          .concat(podcast.menus())
          .concat(stopAfterQueue.menus())
          .concat(blockArtist.menus())
          .concat(clearBlocked.menus());
      }
    
      /** 汇总元数据扩展源 */
      function buildSources() {
        return Object.assign({}, lyric.sources(), cover.sources(), podcast.sources());
      }
    
      /** 统一注册 / 重新注册：二次 register 会把最新 menus 推给宿主，用于刷新漫游菜单文案 */
      function registerAll() {
        splayer.register({
          sources: buildSources(),
          events: ["trackChange", "playStateChange"],
          controls: true,
          settings: buildSettings(),
          menus: buildMenus(),
        });
      }
    
      context.reRegister = registerAll;
      roam = createSimilarRoam(context, { similar: similar, blacklist: blacklist, blockArtist: blockArtist });
      stopAfterQueue = createStopAfterQueue(context, { reRegister: registerAll });
    
      function logWarn(message, error) {
        try {
          if (error === undefined) splayer.log.warn(message);
          else splayer.log.warn(message, error);
        } catch (_) {
          /* 忽略日志失败 */
        }
      }
    
      async function onMenuClick(req) {
        try {
          const menuId = req && req.menuId;
          const track = (req && req.track) || null;
          const res = await comments.onMenuClick(menuId, track);
          if (res) return res;
          const similarRes = await similar.onMenuClick(menuId, track);
          if (similarRes) return similarRes;
          const blacklistRes = await blacklist.onMenuClick(menuId, track);
          if (blacklistRes) return blacklistRes;
          const roamRes = await roam.onMenuClick(menuId, track);
          if (roamRes) return roamRes;
          const queueRes = await queueExport.onMenuClick(menuId, track);
          if (queueRes) return queueRes;
          const artistHotRes = await artistHot.onMenuClick(menuId, track);
          if (artistHotRes) return artistHotRes;
          const podcastRes = await podcast.onMenuClick(menuId, track);
          if (podcastRes) return podcastRes;
          const stopRes = await stopAfterQueue.onMenuClick(menuId, track);
          if (stopRes) return stopRes;
          const blockArtistRes = await blockArtist.onMenuClick(menuId, track);
          if (blockArtistRes) return blockArtistRes;
          const clearBlockedRes = await clearBlocked.onMenuClick(menuId, track);
          return clearBlockedRes || {};
        } catch (error) {
          logWarn("[toolkit] menu click failed", error);
          return { toast: "操作失败" };
        }
      }
    
      function onSettingChange(key, value) {
        switch (key) {
          case SETTING.volumeEnabled:
          case SETTING.volumeMax:
          case SETTING.volumeNightEnabled:
          case SETTING.volumeNightRange:
            limiter.onSettingChange(value);
            break;
          case SETTING.commentFullscreenEnabled:
            fullscreen.onSettingChange(value);
            break;
          default:
            break;
        }
      }
    
      let started = false;
    
      function start() {
        if (started) return;
        started = true;
        registerAll();
        Object.keys(SETTING).forEach(function (name) {
          splayer.onSettingChange(SETTING[name], function (value) {
            onSettingChange(SETTING[name], value);
          });
        });
    
        roam.start();
        stopAfterQueue.start();
    
        // 唯一 trackChange 订阅点：先限流，再屏蔽歌曲 / 屏蔽歌手（跳过的曲目不再触发漫游补队），再漫游，最后队列播完停止（与是否跳过无关）
        splayer.player.on("trackChange", function (data) {
          limiter.onTrackChange(data);
          const track = data && data.track;
          function dispatch() {
            const blocked = blacklist.onTrackChange(track);
            let skipped = !!(blocked && blocked.skipped);
            if (!skipped) {
              const artistSkipped = blockArtist.onTrackChange(track);
              if (artistSkipped && artistSkipped.skipped) skipped = true;
            }
            const pending = [];
            if (!skipped) {
              const roamResult = roam.onTrackChange(track, { skipped: false });
              if (roamResult && typeof roamResult.then === "function") pending.push(roamResult);
            }
            const stopResult = stopAfterQueue.onTrackChange(track);
            if (stopResult && typeof stopResult.then === "function") pending.push(stopResult);
            if (!pending.length) return null;
            return pending.length === 1 ? pending[0] : Promise.all(pending);
          }
          if (blacklist.isReady() && blockArtist.isReady() && roam.isReady()) {
            const result = dispatch();
            if (result && typeof result.catch === "function") {
              result.catch(function (error) {
                try { splayer.log.warn("[toolkit] trackChange handler failed", error); } catch (_) {}
              });
            }
            return;
          }
          Promise.all([blacklist.ready(), blockArtist.ready(), roam.ready()]).then(dispatch).catch(function (error) {
            try { splayer.log.warn("[toolkit] trackChange handler failed", error); } catch (_) {}
          });
        });
        splayer.player.on("playStateChange", function (data) {
          limiter.onPlayStateChange(data);
        });
    
        splayer.on("menuClick", onMenuClick);
        splayer.on("musicSearch", async function (req) {
          const source = req && req.source;
          if (source === podcast.SOURCE_KEY) return podcast.onMusicSearch(req);
          if (source === cover.SOURCE_KEY) return cover.onMusicSearch(req);
          if (source === lyric.SOURCE_KEY) return lyric.onMusicSearch(req);
          return { list: [] };
        });
        splayer.on("musicUrl", function (req) {
          const source = req && req.source;
          if (source === podcast.SOURCE_KEY) return podcast.onMusicUrl(req);
          return { url: "" };
        });
        splayer.on("musicLyric", function (req) {
          const source = req && req.source;
          if (source === podcast.SOURCE_KEY) return podcast.onMusicLyric(req);
          if (source === lyric.SOURCE_KEY) return lyric.onMusicLyric(req);
          return { lyric: "" };
        });
        splayer.on("musicPic", function (req) {
          const source = req && req.source;
          if (source === cover.SOURCE_KEY) return cover.onMusicPic(req);
          return { url: "" };
        });
    
        limiter.enforce();
        fullscreen.start();
        splayer.log.info("[toolkit] ready", PLUGIN_VERSION, "apiLevel", splayer.apiLevel);
      }
    
      return {
        start,
        onMenuClick,
        onSettingChange,
        buildMenus,
        buildSources,
        buildSettings,
        reRegister: registerAll,
        limiter: limiter,
        comments: comments,
        lyric: lyric,
        cover: cover,
        podcast: podcast,
        similar: similar,
        blacklist: blacklist,
        blockArtist: blockArtist,
        clearBlocked: clearBlocked,
        roam: roam,
        queueExport: queueExport,
        artistHot: artistHot,
        stopAfterQueue: stopAfterQueue,
        fullscreen: fullscreen,
      };
    }
    
    module.exports = { createToolkit, buildSettings, PLUGIN_ID, PLUGIN_VERSION, API_LEVEL };

  });
  var toolkit = __load.call({ __id: "index.js" }, "./index.js");
  toolkit.createToolkit({ splayer: splayer }).start();
})();
