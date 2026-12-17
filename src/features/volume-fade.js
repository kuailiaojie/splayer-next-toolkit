"use strict";

/**
 * 音量渐入：切歌或从暂停恢复播放时，把音量从 0 平滑升到当前目标音量。
 * 与音量上限、定时关闭渐出协调：
 *  - 目标音量经 limiter.capVolume 约束（先 enforce 一次，避免超过上限）。
 *  - 定时关闭正在渐出时跳过渐入，避免两边同时写音量。
 *  - 宿主没有“暂停前”钩子，用户点暂停时声音已经停止，无法在暂停前淡出；
 *    本模块在暂停事件时取消渐入并恢复目标音量（真正的淡出暂停仍由定时关闭做）。
 *
 * 用到的宿主方法：player.getStatus(4, control)、player.setVolume(2, control)、player.on(2)。
 */
const { SETTING } = require("../core/constants");

const STEP_MS = 50;
/** 渐入总时长固定 600 毫秒：默认值合理，不暴露为设置项 */
const FADE_MS = 600;

function createVolumeFade(ctx) {
  const splayer = ctx.splayer;
  const clock = ctx.clock;
  let timer = null;
  let token = 0;
  let pending = false;
  let active = false;
  let target = 0;
  let lastStartAt = -Infinity;

  function enabled() {
    return splayer.getSetting(SETTING.fadeInEnabled) === true;
  }

  function readMs() {
    return FADE_MS;
  }

  function clamp(v) {
    if (!Number.isFinite(v)) return 0;
    return Math.max(0, Math.min(1, v));
  }

  function clearTimer() {
    if (timer !== null) {
      clock.clearTimeout(timer);
      timer = null;
    }
  }

  /** 取消进行中的渐入；restore=true 时恢复目标音量 */
  function cancel(restore) {
    const wasRunning = active || pending;
    token += 1;
    clearTimer();
    active = false;
    pending = false;
    if (restore && wasRunning) {
      splayer.player.setVolume(clamp(target));
    }
  }

  async function start() {
    if (!enabled()) return;
    if (ctx.sleep && ctx.sleep.isFading()) return;
    if (pending) return;
    if (active) {
      if (clock.now() - lastStartAt < 100) return;
      cancel(false);
    }
    pending = true;
    lastStartAt = clock.now();
    const my = ++token;
    try {
      if (ctx.limiter) {
        try {
          await ctx.limiter.enforce();
        } catch (error) {
          splayer.log.warn("[toolkit] fade: enforce failed", error);
        }
      }
      const status = await splayer.player.getStatus();
      if (my !== token) return;
      pending = false;
      const volume = Number(status.volume);
      if (!Number.isFinite(volume) || volume <= 0) return;
      target = ctx.limiter ? ctx.limiter.capVolume(volume) : clamp(volume);
      if (target <= 0) return;
      const steps = Math.max(1, Math.round(readMs() / STEP_MS));
      active = true;
      splayer.player.setVolume(0);
      let step = 1;
      const tick = () => {
        if (my !== token) return;
        const next = target * Math.min(1, step / steps);
        splayer.player.setVolume(next);
        if (step >= steps) {
          active = false;
          timer = null;
          return;
        }
        step += 1;
        timer = clock.setTimeout(tick, STEP_MS);
      };
      timer = clock.setTimeout(tick, STEP_MS);
    } catch (error) {
      if (my === token) pending = false;
      splayer.log.warn("[toolkit] fade: start failed", error);
    }
  }

  function onTrackChange(payload, isSnapshot) {
    if (!payload || !payload.track || isSnapshot) return;
    start();
  }

  function onPlayStateChange(payload, isSnapshot) {
    if (!payload || isSnapshot) return;
    if (payload.state === "playing") {
      start();
    } else if (payload.state === "paused" || payload.state === "stopped" || payload.state === "idle") {
      cancel(true);
    }
  }

  function onSettingChange(value) {
    if (value === false) cancel(true);
  }

  function describe() {
    return describeAt(clock.now());
  }

  function describeAt(now) {
    if (!enabled()) return "音量渐入：未启用";
    const ms = readMs();
    return "音量渐入：" + ms + " 毫秒（切歌 / 恢复播放时）";
  }

  return { start, cancel, onTrackChange, onPlayStateChange, onSettingChange, describe, _state: { get active() { return active; }, get target() { return target; }, get timer() { return timer; } } };
}

module.exports = { createVolumeFade, STEP_MS, FADE_MS };
