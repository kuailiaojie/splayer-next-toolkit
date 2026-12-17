"use strict";

/**
 * 音量上限 / 夜间模式
 * - 全局上限 volumeMax：任何时候音量都不会超过它。
 * - 夜间模式：在 volumeNightStart~volumeNightEnd（HH:MM，支持跨零点）内，上限降为 volumeNightMax。
 *
 * 宿主没有“音量变化”事件，也没有阻止用户调高音量的钩子，所以只能在
 * 切歌 / 恢复播放时读取 getStatus().volume 并把超限的音量压回上限。
 * 用到的宿主方法：player.getStatus(4, control)、player.setVolume(2, control)。
 */
const { SETTING } = require("../core/constants");

function createVolumeLimiter(ctx) {
  const splayer = ctx.splayer;
  const state = { lastApplied: null };

  function enabled() {
    return splayer.getSetting(SETTING.volumeEnabled) === true;
  }

  /** 读取百分比设置并转为 0~1 */
  function readPercent(key, fallbackPercent) {
    const raw = Number(splayer.getSetting(key));
    const percent = Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : fallbackPercent;
    return percent / 100;
  }

  /** 解析 "HH:MM"，非法返回 null */
  function parseHm(value) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || "").trim());
    if (!match) return null;
    const h = Number(match[1]);
    const m = Number(match[2]);
    if (h > 23 || m > 59) return null;
    return h * 60 + m;
  }

  /** 当前时刻（分钟）是否落在 [start, end) 内，支持跨零点 */
  function inWindow(nowMinutes, start, end) {
    if (start === end) return true;
    if (start < end) return nowMinutes >= start && nowMinutes < end;
    return nowMinutes >= start || nowMinutes < end;
  }

  /** 当前生效的上限音量（0~1）及原因 */
  function currentCap(now) {
    const date = now ? new Date(now) : new Date();
    const nightOn = splayer.getSetting(SETTING.volumeNightEnabled) === true;
    if (nightOn) {
      const start = parseHm(splayer.getSetting(SETTING.volumeNightStart));
      const end = parseHm(splayer.getSetting(SETTING.volumeNightEnd));
      if (start !== null && end !== null) {
        const minutes = date.getHours() * 60 + date.getMinutes();
        if (inWindow(minutes, start, end)) {
          return { cap: readPercent(SETTING.volumeNightMax, 30), reason: "night" };
        }
      }
    }
    return { cap: readPercent(SETTING.volumeMax, 80), reason: "day" };
  }

  /** 读取当前音量并在超限时压回上限；返回是否做了调整 */
  async function enforce() {
    if (!enabled()) return null;
    let status;
    try {
      status = await splayer.player.getStatus();
    } catch (error) {
      splayer.log.warn("[toolkit] volume: getStatus failed", error);
      return null;
    }
    const volume = Number(status.volume);
    if (!Number.isFinite(volume)) return null;
    const { cap, reason } = currentCap();
    if (volume > cap + 1e-6) {
      splayer.player.setVolume(cap);
      state.lastApplied = { from: volume, to: cap, reason };
      splayer.log.info("[toolkit] volume: limited", volume, "->", cap, reason);
      return state.lastApplied;
    }
    return null;
  }

  function onTrackChange(payload) {
    if (payload && payload.track) enforce();
  }

  function onPlayStateChange(payload) {
    if (payload && payload.state === "playing") enforce();
  }

  /** 设置变化时立即重新应用（例如刚把上限调低） */
  function onSettingChange() {
    enforce();
  }

  function describe(now) {
    const { cap, reason } = currentCap(now);
    return "音量上限：" + Math.round(cap * 100) + "%（" + (reason === "night" ? "夜间" : "全天") + "）";
  }

  return { enforce, onTrackChange, onPlayStateChange, onSettingChange, describe, currentCap, inWindow, parseHm, _state: state };
}

module.exports = { createVolumeLimiter };
