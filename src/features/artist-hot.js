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
const { MENU } = require("../core/constants");
const { mapSongToTrack } = require("./similar-songs");
const { createSingleFlight } = require("../core/single-flight");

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
