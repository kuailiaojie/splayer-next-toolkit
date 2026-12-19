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
const { MENU, PLUGIN_ID } = require("../core/constants");
const { mapSongToTrack } = require("./similar-songs");
const { createSingleFlight } = require("../core/single-flight");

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
