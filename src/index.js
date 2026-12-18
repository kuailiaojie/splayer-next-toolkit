"use strict";

/**
 * SPlayer Next Toolkit 入口：只保留 Next 1.2.1 没有的能力
 * （歌词 / 封面补全、音量上限与夜间限制、复制热门评论、相似歌曲、评论全屏）。
 * 本文件由 scripts/build.js 与 core/、features/ 一起打包为单文件插件。
 */
const { PLUGIN_ID, PLUGIN_VERSION, API_LEVEL, SETTING } = require("./core/constants");
const { createVolumeLimiter } = require("./features/volume-limiter");
const { createCommentTools } = require("./features/comment-tools");
const { createLyricFallback } = require("./features/lyric-fallback");
const { createCoverFallback } = require("./features/cover-fallback");
const { createCommentFullscreen } = require("./features/comment-fullscreen");
const { createSimilarSongs } = require("./features/similar-songs");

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

  const limiter = createVolumeLimiter(context);
  const comments = createCommentTools(context);
  const lyric = createLyricFallback(context);
  const cover = createCoverFallback(context);
  const similar = createSimilarSongs(context);
  const fullscreen = createCommentFullscreen(context, {
    transport: ctx.commentFullscreenTransport,
  });

  /** 汇总菜单：复制热门评论 + 相似歌曲 */
  function buildMenus() {
    return comments.menus().concat(similar.menus());
  }

  /** 汇总元数据扩展源 */
  function buildSources() {
    return Object.assign({}, lyric.sources(), cover.sources());
  }

  async function onMenuClick(req) {
    const menuId = req && req.menuId;
    const track = (req && req.track) || null;
    const res = await comments.onMenuClick(menuId, track);
    if (res) return res;
    const similarRes = await similar.onMenuClick(menuId, track);
    return similarRes || {};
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

  function start() {
    splayer.register({
      sources: buildSources(),
      events: ["trackChange", "playStateChange"],
      controls: true,
      settings: buildSettings(),
      menus: buildMenus(),
    });
    Object.keys(SETTING).forEach(function (name) {
      splayer.onSettingChange(SETTING[name], function (value) {
        onSettingChange(SETTING[name], value);
      });
    });

    splayer.player.on("trackChange", function (data) {
      limiter.onTrackChange(data);
    });
    splayer.player.on("playStateChange", function (data) {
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
    limiter: limiter,
    comments: comments,
    lyric: lyric,
    cover: cover,
    similar: similar,
    fullscreen: fullscreen,
  };
}

module.exports = { createToolkit, buildSettings, PLUGIN_ID, PLUGIN_VERSION, API_LEVEL };
