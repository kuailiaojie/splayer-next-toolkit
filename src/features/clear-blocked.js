"use strict";

/**
 * 清空屏蔽名单：一次清空本地保存的屏蔽歌曲名单（storage key: "blocked"）与
 * 屏蔽歌手名单（storage key: "blockedArtists"），保留其它 storage 键不动。
 * 菜单项固定显示「清空屏蔽名单」，不设 sources（任意来源曲目都显示），
 * 不做确认弹窗、不做二次注册刷新 label；不改动屏蔽 / 跳过 / 过滤的既有逻辑。
 *
 * 用到的宿主方法：storage(1, 无权限)、register.menus(2, ui)、on("menuClick")(2, ui)。
 */
const { MENU } = require("../core/constants");
const { createSingleFlight } = require("../core/single-flight");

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
