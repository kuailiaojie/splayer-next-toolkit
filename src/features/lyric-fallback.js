"use strict";

/**
 * 歌词补全：注册一个元数据扩展源，在内置歌词源 / 流媒体服务器都没有返回歌词时，
 * 由宿主按“歌名 + 歌手 + 专辑 + 时长”匹配本插件的搜索候选，再向本插件请求 musicLyric。
 * 这是官方文档 /plugins/source.md 描述的 "Metadata extensions" 流程，不是绕过宿主的变通。
 *
 * 歌词提供方：LRCLIB（https://lrclib.net，公开、无需密钥）。
 * 用到的宿主方法：register.sources(1)、on("musicSearch"/"musicLyric")(1)、request(1, network)。
 */
const { SETTING } = require("../core/constants");
const { splitKeyword, relevance } = require("../core/text");

const SOURCE_KEY = "toolkit-lyric";
const LRCLIB_BASE = "https://lrclib.net/api";

function createLyricFallback(ctx) {
  const splayer = ctx.splayer;

  function enabled() {
    return splayer.getSetting(SETTING.lyricEnabled) !== false;
  }

  async function lrclib(path, query) {
    const url = LRCLIB_BASE + path + (query ? "?" + query.toString() : "");
    const response = await splayer.request(url, { responseType: "json", timeout: 10000 });
    if (response.status < 200 || response.status >= 300) {
      throw new Error("lrclib http " + response.status);
    }
    return response.body;
  }

  function toCandidate(item) {
    const durationMs = Number(item.duration);
    return {
      id: String(item.id),
      name: item.trackName || "",
      singer: item.artistName || "",
      album: item.albumName || "",
      durationMs: Number.isFinite(durationMs) ? Math.round(durationMs * 1000) : undefined,
    };
  }

  /** 候选排序分：歌名对 name，歌手对 singer（关键词无分隔符时取最后一段作为歌手），带时间轴歌词加分 */
  function score(item, title, artist) {
    return relevance(item.trackName, item.artistName, title, artist, !!item.syncedLyrics);
  }

  /** 宿主关键词 “歌名 歌手1 歌手2” 无分隔符时，粗略取最后一段作为歌手用于排序 */
  function artistGuess(keyword, artist) {
    if (artist) return artist;
    const parts = String(keyword).trim().split(/\s+/);
    return parts.length > 1 ? parts[parts.length - 1] : "";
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
    const artistForRank = artistGuess(keyword, artist);
    const attempts = [new URLSearchParams({ q: keyword })];
    if (artist) attempts.push(new URLSearchParams({ track_name: title, artist_name: artist }));
    let items = [];
    for (const query of attempts) {
      try {
        const body = await lrclib("/search", query);
        items = Array.isArray(body) ? body : [];
      } catch (error) {
        splayer.log.warn("[toolkit] lyric: search failed", error);
        items = [];
      }
      if (items.length) break;
    }
    if (!items.length) return { list: [] };
    items = items
      .map(function (item) { return { item: item, s: score(item, title, artistForRank) }; })
      .sort(function (a, b) { return b.s - a.s; })
      .map(function (x) { return x.item; });
    const start = (page - 1) * limit;
    const pageItems = items.slice(start, start + limit);
    return {
      list: pageItems.map(toCandidate),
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

  return { sources, onMusicSearch, onMusicLyric, score, artistGuess, toCandidate, SOURCE_KEY, LRCLIB_BASE };
}

module.exports = { createLyricFallback };
