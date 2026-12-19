"use strict";

/**
 * SPlayer Next Toolkit 入口：只保留 Next 1.2.1 没有的能力
 * （歌词 / 封面补全、音量上限与夜间限制、复制热门评论、相似歌曲、相似漫游、
 * 屏蔽歌曲、屏蔽歌手、清空屏蔽名单、复制队列歌单、歌手热门歌曲、队列播完停止、评论全屏、播客搜索与电台最新节目入队）。本文件由 scripts/build.js 与 core/、features/ 一起打包为单文件插件。
 */
const { PLUGIN_ID, PLUGIN_VERSION, API_LEVEL, SETTING } = require("./core/constants");
const { createVolumeLimiter } = require("./features/volume-limiter");
const { createCommentTools } = require("./features/comment-tools");
const { createLyricFallback } = require("./features/lyric-fallback");
const { createCoverFallback } = require("./features/cover-fallback");
const { createCommentFullscreen } = require("./features/comment-fullscreen");
const { createSimilarSongs } = require("./features/similar-songs");
const { createBlacklist } = require("./features/blacklist");
const { createBlockArtist } = require("./features/block-artist");
const { createClearBlocked } = require("./features/clear-blocked");
const { createSimilarRoam } = require("./features/similar-roam");
const { createPodcastSearch } = require("./features/podcast-search");
const { createQueueExport } = require("./features/queue-export");
const { createArtistHot } = require("./features/artist-hot");
const { createStopAfterQueue } = require("./features/stop-after-queue");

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
