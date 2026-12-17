"use strict";

/**
 * 睡眠定时器
 * - countdown：N 分钟后暂停；最后 fadeSeconds 秒音量线性渐出到 0，暂停后恢复原音量。
 * - trackEnd：当前曲目播完后暂停（依赖 trackChange 事件，并在切换瞬间暂停）。
 *
 * 用到的宿主方法：player.getStatus(4, control)、player.setVolume(2, control)、
 * player.pause(2, control)、notify(4, ui)、player.on(2)。
 */
const { SETTING, STORAGE, MENU } = require("../core/constants");
const { msToMinutes, trackKey } = require("../core/track");

/** 渐出阶段每步间隔（毫秒） */
const FADE_STEP_MS = 1000;

function createSleepTimer(ctx) {
  const splayer = ctx.splayer;
  const clock = ctx.clock;
  const state = {
    mode: null, // "countdown" | "trackEnd"
    endAt: 0, // countdown 模式的绝对结束时间戳
    fadeSeconds: 0,
    fadeTimer: null,
    fadeSavedVolume: null,
    fading: false,
    restoredVolume: null,
  };

  function enabled() {
    return splayer.getSetting(SETTING.sleepEnabled) === true;
  }

  function readMinutes() {
    const raw = Number(splayer.getSetting(SETTING.sleepMinutes));
    if (!Number.isFinite(raw) || raw <= 0) return 30;
    return Math.min(720, Math.round(raw));
  }

  function readFadeSeconds() {
    const raw = Number(splayer.getSetting(SETTING.sleepFadeSeconds));
    if (!Number.isFinite(raw) || raw < 0) return 10;
    return Math.min(120, Math.round(raw));
  }

  function clampVolume(v) {
    if (!Number.isFinite(v)) return 0;
    return Math.max(0, Math.min(1, v));
  }

  function clearFadeTimer() {
    if (state.fadeTimer !== null) {
      clock.clearTimeout(state.fadeTimer);
      state.fadeTimer = null;
    }
  }

  function resetState() {
    clearFadeTimer();
    state.mode = null;
    state.endAt = 0;
    state.fading = false;
    state.fadeSavedVolume = null;
  }

  /** 倒计时剩余毫秒；未运行返回 null */
  function remainingMs() {
    if (state.mode !== "countdown" || !state.endAt) return null;
    return Math.max(0, state.endAt - clock.now());
  }

  async function currentVolume() {
    try {
      const status = await splayer.player.getStatus();
      return clampVolume(status.volume);
    } catch (error) {
      splayer.log.warn("[toolkit] sleep: read volume failed", error);
      return null;
    }
  }

  /** 真正执行暂停并恢复音量 */
  async function finish() {
    if (!state.mode && !state.fading) return;
    clearFadeTimer();
    state.fading = false;
    splayer.player.pause();
    if (state.fadeSavedVolume !== null) {
      const restore = state.fadeSavedVolume;
      state.fadeSavedVolume = null;
      splayer.player.setVolume(restore);
      state.restoredVolume = restore;
    }
    resetState();
    await persist();
    try {
      await splayer.notify("睡眠定时已到，播放已暂停");
    } catch (error) {
      splayer.log.warn("[toolkit] sleep: notify failed", error);
    }
  }

  /** 渐出：把音量从 savedVolume 线性降到 0，再暂停 */
  async function startFade() {
    if (state.fading) return;
    const saved = await currentVolume();
    state.fading = true;
    state.fadeSavedVolume = saved === null ? 1 : saved;
    const totalSteps = Math.max(1, Math.round(state.fadeSeconds * 1000 / FADE_STEP_MS));
    let step = 1;
    const tick = async () => {
      if (!state.fading) return;
      const ratio = 1 - step / totalSteps;
      splayer.player.setVolume(clampVolume(state.fadeSavedVolume * ratio));
      step += 1;
      if (step > totalSteps) {
        await finish();
        return;
      }
      state.fadeTimer = clock.setTimeout(tick, FADE_STEP_MS);
    };
    await tick();
  }

  async function onCountdownTick() {
    const remaining = remainingMs();
    if (remaining === null) return;
    if (remaining <= 0) {
      await finish();
      return;
    }
    if (!state.fading && remaining <= state.fadeSeconds * 1000 && state.fadeSeconds > 0) {
      await startFade();
      return;
    }
    state.fadeTimer = clock.setTimeout(onCountdownTick, Math.min(remaining, 1000));
  }

  /** 启动倒计时（分钟） */
  async function startCountdown(minutes) {
    clearFadeTimer();
    state.mode = "countdown";
    state.fadeSeconds = readFadeSeconds();
    state.endAt = clock.now() + minutes * 60000;
    await persist();
    splayer.log.info("[toolkit] sleep: countdown started", minutes, "min");
    await onCountdownTick();
  }

  /** 设置为当前曲目播完后暂停 */
  async function startTrackEnd() {
    clearFadeTimer();
    state.mode = "trackEnd";
    state.endAt = 0;
    await persist();
    splayer.log.info("[toolkit] sleep: will pause after current track");
  }

  async function cancel() {
    const wasActive = !!state.mode;
    if (state.fading && state.fadeSavedVolume !== null) {
      splayer.player.setVolume(state.fadeSavedVolume);
    }
    resetState();
    await persist();
    return wasActive;
  }

  async function persist() {
    try {
      if (!state.mode) {
        await splayer.storage.remove(STORAGE.sleepState);
      } else {
        await splayer.storage.set(STORAGE.sleepState, {
          mode: state.mode,
          endAt: state.endAt,
          fadeSeconds: state.fadeSeconds,
        });
      }
    } catch (error) {
      splayer.log.warn("[toolkit] sleep: persist failed", error);
    }
  }

  /** 插件启动时恢复未到期的倒计时（宿主重启后仍有效） */
  async function restore() {
    if (!enabled()) return;
    let saved = null;
    try {
      saved = await splayer.storage.get(STORAGE.sleepState);
    } catch (error) {
      saved = null;
    }
    if (!saved || !saved.mode) return;
    if (saved.mode === "countdown" && Number.isFinite(saved.endAt) && saved.endAt > clock.now()) {
      state.mode = "countdown";
      state.endAt = saved.endAt;
      state.fadeSeconds = Number.isFinite(saved.fadeSeconds) ? saved.fadeSeconds : 0;
      await onCountdownTick();
    } else if (saved.mode === "trackEnd") {
      state.mode = "trackEnd";
    } else {
      await cancel();
    }
  }

  /** 只有看到 playing 后的真实 trackChange 才触发 trackEnd 暂停（避免插件就绪时补发的快照误触发） */
  let seenPlaying = false;
  /** 上一次见到的曲目标识：用于识破宿主在就绪 / 重新注册 menus 后重发的“当前曲目快照” */
  let currentTrackKey = "";

  /**
   * 由外部转发进来的播放事件
   * @param payload - 事件数据
   * @param isSnapshot - 是否宿主补发的当前播放快照（不是真实切歌）
   */
  function onTrackChange(payload, isSnapshot) {
    const track = payload && payload.track;
    if (track) {
      const key = trackKey(track);
      const repeated = key === currentTrackKey;
      currentTrackKey = key;
      if (repeated) return;
    }
    if (isSnapshot) return;
    if (state.mode === "trackEnd" && seenPlaying) {
      // 新曲目已经开始：立即暂停（手动切歌同样会触发，与旧版行为一致）
      splayer.log.info("[toolkit] sleep: track ended, pausing");
      finish();
    }
  }

  /**
   * 队列自然播完（不再切到下一首）时 state 变为 stopped，也要暂停收尾
   * @param payload - 事件数据
   * @param isSnapshot - 是否宿主补发的当前播放快照
   */
  async function onPlayStateChange(payload, isSnapshot) {
    if (payload && payload.state === "playing") seenPlaying = true;
    if (isSnapshot) return;
    if (state.mode !== "trackEnd" || !seenPlaying || !payload || payload.state === "playing") return;
    try {
      const status = await splayer.player.getStatus();
      if (status.isFinished || status.state === "stopped") await finish();
    } catch (error) {
      splayer.log.warn("[toolkit] sleep: status check failed", error);
    }
  }

  function describe() {
    if (state.mode === "countdown") {
      const remaining = remainingMs() || 0;
      return "睡眠定时：剩余 " + msToMinutes(remaining) + " 分钟";
    }
    if (state.mode === "trackEnd") return "睡眠定时：当前曲目播完后暂停";
    return "睡眠定时：未启用";
  }

  /** 设置开关被关闭时取消定时 */
  function onSettingChange(value) {
    if (value === false) cancel();
  }

  function menus() {
    return [
      { id: MENU.startSleep, label: "启动睡眠定时" },
      { id: MENU.cancelSleep, label: "取消睡眠定时" },
    ];
  }

  async function onMenuClick(menuId) {
    if (menuId === MENU.startSleep) {
      if (!enabled()) return { toast: "请先在插件设置中打开“睡眠定时”开关" };
      if (splayer.getSetting(SETTING.sleepMode) === "trackEnd") {
        await startTrackEnd();
      } else {
        await startCountdown(readMinutes());
      }
      return { toast: describe() };
    }
    if (menuId !== MENU.cancelSleep) return null;
    const wasActive = await cancel();
    return { toast: wasActive ? "已取消睡眠定时" : "当前没有进行中的睡眠定时" };
  }

  return {
    startCountdown,
    startTrackEnd,
    cancel,
    restore,
    onTrackChange,
    onPlayStateChange,
    onSettingChange,
    menus,
    onMenuClick,
    describe,
    _state: state,
  };
}

module.exports = { createSleepTimer };
