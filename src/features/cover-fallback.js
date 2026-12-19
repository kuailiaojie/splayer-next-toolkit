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
const { SETTING } = require("../core/constants");
const {
  keywordRelevance,
  titleMatchScore,
  artistMatchLevel,
  artistMatchesKeyword,
} = require("../core/text");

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
