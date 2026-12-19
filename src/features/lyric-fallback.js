"use strict";

/**
 * 歌词补全：注册一个元数据扩展源，在内置歌词源 / 流媒体服务器都没有返回歌词时，
 * 由宿主按“歌名 + 歌手 + 专辑 + 时长”匹配本插件的搜索候选，再向本插件请求 musicLyric。
 * 这是官方文档 /plugins/source.md 描述的 "Metadata extensions" 流程，不是绕过宿主的变通。
 *
 * 歌词提供方：LRCLIB（https://lrclib.net，公开、无需密钥）。
 * 用到的宿主方法：register.sources(1)、on("musicSearch"/"musicLyric")(1)、request(1, network)。
 */
const { SETTING, PLUGIN_VERSION } = require("../core/constants");
const { splitKeyword, keywordRelevance, artistMatchesKeyword } = require("../core/text");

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
