"use strict";

/**
 * 相似歌曲：Next 1.2.1 没有「相似歌曲 / 以当前歌曲漫游」入口（issue #533）。
 * 菜单点击 → 取相似歌曲（网易云公开推荐接口）→ 映射为宿主 Track → 用
 * player.addToQueue(tracks, "next") 插到当前曲之后，播放仍走宿主官方音源管线。
 *
 * 用到的宿主方法：register.menus(2, ui)、on("menuClick")(2, ui)、
 * request(1, network)、music.searchOnline(4, network)、player.addToQueue(4, control)。
 */
const { MENU } = require("../core/constants");
const { titleMatchScore, artistMatchLevel } = require("../core/text");
const { artistsText } = require("../core/track");
const { createSingleFlight } = require("../core/single-flight");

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
