"use strict";

/**
 * 封面补全：宿主仅在曲目没有封面时才走插件回退（官方行为）。
 * search 候选可直接带 cover（API 5），宿主会直接使用；再提供 musicPic 作为后备。
 * 封面提供方：iTunes Search API（https://itunes.apple.com/search，公开、无需密钥）。
 * 用到的宿主方法：register.sources(1)、on("musicSearch"/"musicPic")(1)、request(1, network)。
 */
const { SETTING } = require("../core/constants");
const { splitKeyword, relevance } = require("../core/text");

const SOURCE_KEY = "toolkit-cover";
const ITUNES_BASE = "https://itunes.apple.com/search";

function createCoverFallback(ctx) {
  const splayer = ctx.splayer;

  function enabled() {
    return splayer.getSetting(SETTING.coverEnabled) !== false;
  }

  /** 把 100x100 的 artworkUrl 放大为 600x600 */
  function enlarge(url) {
    return String(url || "").replace(/\/\d+x\d+bb\./, "/600x600bb.");
  }

  async function itunes(query) {
    const url = ITUNES_BASE + "?" + query.toString();
    const response = await splayer.request(url, { responseType: "json", timeout: 10000 });
    if (response.status < 200 || response.status >= 300) throw new Error("itunes http " + response.status);
    const body = response.body || {};
    return Array.isArray(body.results) ? body.results : [];
  }

  function toCandidate(result) {
    const durationMs = Number(result.trackTimeMillis);
    return {
      id: String(result.trackId),
      name: result.trackName || "",
      singer: result.artistName || "",
      album: result.collectionName || "",
      durationMs: Number.isFinite(durationMs) ? Math.round(durationMs) : undefined,
      cover: result.artworkUrl100 ? enlarge(result.artworkUrl100) : "",
    };
  }

  function score(result, title, artist) {
    return relevance(result.trackName, result.artistName, title, artist, !!result.artworkUrl100);
  }

  async function onMusicSearch(req) {
    if (!enabled()) return { list: [] };
    const keyword = (req && req.keyword) || "";
    const page = Math.max(1, Number(req && req.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req && req.limit) || 20));
    const { title, artist } = splitKeyword(keyword);
    if (!title) return { list: [] };

    let results = [];
    try {
      const query = new URLSearchParams({ term: title + (artist ? " " + artist : ""), media: "music", entity: "song", limit: "50" });
      results = await itunes(query);
    } catch (error) {
      splayer.log.warn("[toolkit] cover: search failed", error);
      return { list: [] };
    }
    results = results
      .map(function (item) { return { item: item, s: score(item, title, artist) }; })
      .filter(function (x) { return x.s > 0; })
      .sort(function (a, b) { return b.s - a.s; })
      .map(function (x) { return x.item; });
    const start = (page - 1) * limit;
    const pageItems = results.slice(start, start + limit);
    return {
      list: pageItems.map(toCandidate),
      total: results.length,
      hasMore: start + pageItems.length < results.length,
    };
  }

  async function onMusicPic(req) {
    if (!enabled()) return { url: "" };
    const info = (req && req.musicInfo) || {};
    if (info.cover) return { url: info.cover };
    // 候选没有带 cover 时按 ID 重新查询（lookup 接口）
    if (!info.id) return { url: "" };
    try {
      const items = await itunes(new URLSearchParams({ id: String(info.id), entity: "song" }));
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

  return { sources, onMusicSearch, onMusicPic, enlarge, score, toCandidate, SOURCE_KEY, ITUNES_BASE };
}

module.exports = { createCoverFallback };
