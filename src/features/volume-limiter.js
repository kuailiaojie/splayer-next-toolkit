"use strict";

/**
 * 音量上限 / 夜间降低上限
 * - 全局上限 volumeMax：任何时候音量都不会超过它。
 * - 夜间：在 volumeNightRange（"HH:MM-HH:MM"，支持跨零点）内，上限降为「音量上限」的一半。
 *
 * 宿主没有“音量变化”事件，也没有阻止用户调高音量的钩子，所以只能在
 * 切歌 / 恢复播放 / 设置变化时读取 getStatus().volume 并把超限的音量压回上限。
 * 用到的宿主方法：player.getStatus(4, control)、player.setVolume(2, control)、
 * player.on("trackChange"/"playStateChange")(2)。
 */
const { SETTING } = require("../core/constants");

const DEFAULT_RANGE = "23:00-07:00";
const NIGHT_RATIO = 0.5;
const MIN_PERCENT = 10;
const MAX_PERCENT = 100;

function createVolumeLimiter(ctx) {
  const splayer = ctx.splayer;
  const state = { lastApplied: null };
  let enforceChain = Promise.resolve();

  function enabled() {
    return splayer.getSetting(SETTING.volumeEnabled) === true;
  }

  function warn(message, error) {
    try {
      if (error === undefined) splayer.log.warn(message);
      else splayer.log.warn(message, error);
    } catch (_) {
      /* 忽略日志失败 */
    }
  }

  /** 读取百分比设置并转为 0~1；非法/空值回退默认值，并按设置范围 10–100 夹取 */
  function readPercent(key, fallbackPercent) {
    const rawValue = splayer.getSetting(key);
    if (rawValue === null || rawValue === undefined || rawValue === "") return fallbackPercent / 100;
    const raw = Number(rawValue);
    if (!Number.isFinite(raw)) return fallbackPercent / 100;
    const percent = Math.max(MIN_PERCENT, Math.min(MAX_PERCENT, raw));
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

  /** 解析 "HH:MM-HH:MM"（允许两端有空格），非法返回 null */
  function parseRange(value) {
    const match = /^\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\s*$/.exec(String(value || ""));
    if (!match) return null;
    const start = parseHm(match[1]);
    const end = parseHm(match[2]);
    if (start === null || end === null) return null;
    return { start: start, end: end };
  }

  /** 当前时刻（分钟）是否落在 [start, end) 内，支持跨零点 */
  function inWindow(nowMinutes, start, end) {
    if (start === end) return true;
    if (start < end) return nowMinutes >= start && nowMinutes < end;
    return nowMinutes >= start || nowMinutes < end;
  }

  /** 当前生效的上限音量（0~1）及原因 */
  function currentCap(now) {
    const date = now === undefined || now === null ? new Date() : new Date(now);
    const dayCap = readPercent(SETTING.volumeMax, 80);
    if (splayer.getSetting(SETTING.volumeNightEnabled) === true) {
      const range = parseRange(splayer.getSetting(SETTING.volumeNightRange));
      if (range) {
        const minutes = date.getHours() * 60 + date.getMinutes();
        if (inWindow(minutes, range.start, range.end)) {
          return { cap: dayCap * NIGHT_RATIO, reason: "night" };
        }
      }
    }
    return { cap: dayCap, reason: "day" };
  }

  /** 按当前上限约束任意音量（未启用上限时仅做 0~1 夹取） */
  function capVolume(value) {
    const v = Number(value);
    const volume = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
    if (!enabled()) return volume;
    return Math.min(volume, currentCap().cap);
  }

  async function doEnforce() {
    if (!enabled()) return null;
    let status;
    try {
      status = await splayer.player.getStatus();
    } catch (error) {
      warn("[toolkit] volume: getStatus failed", error);
      return null;
    }
    if (!enabled()) return null;
    const volume = Number(status && status.volume);
    if (!Number.isFinite(volume)) return null;
    const { cap, reason } = currentCap();
    if (volume > cap + 1e-6) {
      try {
        await splayer.player.setVolume(cap);
      } catch (error) {
        warn("[toolkit] volume: setVolume failed", error);
        return null;
      }
      state.lastApplied = { from: volume, to: cap, reason };
      try {
        splayer.log.info("[toolkit] volume: limited", volume, "->", cap, reason);
      } catch (_) {
        /* 忽略日志失败 */
      }
      return state.lastApplied;
    }
    return null;
  }

  /** 串行执行并读取当前音量，超限时压回上限；返回是否做了调整（永不 reject） */
  function enforce() {
    function safeRun() {
      return doEnforce().catch(function (error) {
        warn("[toolkit] volume: enforce failed", error);
        return null;
      });
    }
    const run = enforceChain.then(safeRun, safeRun);
    enforceChain = run.then(function () {}, function () {});
    return run;
  }

  function onTrackChange(payload) {
    if (payload && payload.track) return enforce();
    return Promise.resolve(null);
  }

  function onPlayStateChange(payload) {
    if (payload && payload.state === "playing") return enforce();
    return Promise.resolve(null);
  }

  /** 设置变化时立即重新应用（例如刚把上限调低） */
  function onSettingChange() {
    return enforce();
  }

  function describe(now) {
    const { cap, reason } = currentCap(now);
    return "音量上限：" + Math.round(cap * 100) + "%（" + (reason === "night" ? "夜间" : "全天") + "）";
  }

  return { enforce, capVolume, onTrackChange, onPlayStateChange, onSettingChange, describe, currentCap, inWindow, parseHm, parseRange, DEFAULT_RANGE, NIGHT_RATIO, _state: state };
}

module.exports = { createVolumeLimiter };
