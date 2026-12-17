"use strict";

/**
 * 定时关闭（旧版用词；菜单与通知里统一叫「定时关闭」，不出现「睡眠」或英文）
 *
 * 菜单按「日常一步可达，不常用项不占位」设计成收起 / 展开 / 进行中三种状态：
 *   收起（默认）：「⏱ N 分钟后关闭」「播完当前歌曲后关闭」「更多时长 ▸」
 *       —— 第 1 条一键启动，N 取上次用过的时长（首次为设置里的「默认关闭时长」，默认 30） *   展开（点过「更多时长 ▸」）：固定预设 15/30/45/60/90/120 逐条直接启动（排除第 1 条正在用的时长）+「◂ 收起」
 *       —— 宿主 menuClick 只能返回 toast / openUrl / copyText，没有选项列表或子菜单，
 *          所以用「切换菜单状态并重新注册」代替弹窗；展开状态只存模块变量，重启后回到收起
 *   进行中：只留「⏱ 取消定时关闭（还剩 N 分钟）」1 条，其它定时项全部隐藏；取消后回到收起
 *
 * 倒计时最后 N 秒音量线性渐出，暂停后恢复原音量；到点前 60 秒用宿主 notify 提醒一次。
 * 每次菜单文案变化都会重新 register({ menus })，宿主会补发当前播放快照；
 * 入口层用 pendingSnapshots 把快照标记出来，避免误触发播完暂停 / 历史 / 渐入。
 *
 * 用到的宿主方法：player.getStatus(4, control)、player.setVolume(2, control)、
 * player.pause(2, control)、notify(4, ui)、storage(1)、player.on(2)、register.menus(2, ui)。
 */
const { SETTING, STORAGE, MENU } = require("../core/constants");
const { trackKey } = require("../core/track");

/** 渐出阶段每步间隔（毫秒） */
const FADE_STEP_MS = 1000;
/** 到点前多少毫秒发提醒 */
const REMIND_BEFORE_MS = 60000;
/** 预设列表固定，不暴露为设置（默认值合理，减少设置页噪音） */
const PRESETS = [15, 30, 45, 60, 90, 120];
const DEFAULT_MINUTES = 30;

function createSleepTimer(ctx) {
  const splayer = ctx.splayer;
  const clock = ctx.clock;
  const state = {
    mode: null, // "countdown" | "trackEnd"
    endAt: 0,
    fadeSeconds: 0,
    reminded: false,
    fadeTimer: null,
    fadeSavedVolume: null,
    fading: false,
    restoredVolume: null,
    lastMenuMinute: null,
    expanded: false, // 「更多时长 ▸」展开状态，只存内存
    rememberedMinutes: null, // 上次用过并记住的时长；null 表示还没选过
  };

  function enabled() {
    return splayer.getSetting(SETTING.sleepMenuEnabled) !== false;
  }

  /** 展开状态下的预设列表（固定） */
  function readPresets() {
    return PRESETS.slice();
  }

  function clampMinutes(raw) {
    const n = Math.round(Number(raw));
    if (!Number.isFinite(n) || n <= 0) return DEFAULT_MINUTES;
    return Math.min(720, n);
  }

  /** 第 1 条菜单使用的时长：上次点过「更多时长」里选的值优先，否则用设置里的「默认关闭时长」 */
  function readMinutes() {
    if (state.rememberedMinutes !== null) return state.rememberedMinutes;
    return clampMinutes(splayer.getSetting(SETTING.sleepMinutes));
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
    state.reminded = false;
    state.lastMenuMinute = null;
  }

  function remainingMs() {
    if (state.mode !== "countdown" || !state.endAt) return null;
    return Math.max(0, state.endAt - clock.now());
  }

  function remainingMinutes() {
    const remaining = remainingMs();
    if (remaining === null) return null;
    return Math.max(1, Math.ceil(remaining / 60000));
  }

  /** 通知入口层重新注册菜单（会触发一次宿主播放快照，入口层已做快照门控）。
   *  定时菜单总开关关闭时，入口层已同步刷新过菜单，这里不再重复注册 */
  function notifyMenus() {
    if (!enabled()) return;
    if (typeof ctx.refreshMenus !== "function") return;
    try {
      ctx.refreshMenus();
    } catch (error) {
      splayer.log.warn("[toolkit] sleep: refresh menus failed", error);
    }
  }

  async function notify(message) {
    try {
      await splayer.notify(message);
    } catch (error) {
      splayer.log.warn("[toolkit] sleep: notify failed", error);
    }
  }

  /** 收起 3 条 / 展开 ≤ 6 条 / 进行中 1 条；不用 ✓ 标记，直接显示用户关心的剩余时间 */
  function menus() {
    if (!enabled()) return [];
    if (state.mode === "countdown") {
      return [{ id: MENU.sleepCancel, label: "⏱ 取消定时关闭（还剩 " + remainingMinutes() + " 分钟）" }];
    }
    if (state.mode === "trackEnd") {
      return [{ id: MENU.sleepCancel, label: "取消定时关闭（播完当前歌曲后）" }];
    }
    if (state.expanded) {
      const current = readMinutes();
      const list = readPresets()
        .filter(function (minutes) { return minutes !== current; })
        .map(function (minutes) {
          return { id: MENU.sleepPresetPrefix + minutes, label: minutes + " 分钟后关闭" };
        });
      list.push({ id: MENU.sleepCollapse, label: "◂ 收起" });
      return list;
    }
    const list = [
      { id: MENU.sleepStart, label: "⏱ " + readMinutes() + " 分钟后关闭" },
      { id: MENU.sleepTrackEnd, label: "播完当前歌曲后关闭" },
      { id: MENU.sleepMore, label: "更多时长 ▸" },
    ];
    return list;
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

  /** 记住本次使用的时长：下次第 1 条菜单直接用它（宿主没有写设置的方法，所以存插件私有存储） */
  async function rememberMinutes(minutes) {
    state.rememberedMinutes = clampMinutes(minutes);
    try {
      await splayer.storage.set(STORAGE.sleepLastMinutes, state.rememberedMinutes);
    } catch (error) {
      splayer.log.warn("[toolkit] sleep: remember minutes failed", error);
    }
  }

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
    state.expanded = false;
    await persist();
    notifyMenus();
    await notify("定时关闭已到，播放已暂停");
  }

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
    const minute = Math.max(1, Math.ceil(remaining / 60000));
    if (minute !== state.lastMenuMinute) {
      state.lastMenuMinute = minute;
      notifyMenus();
    }
    if (!state.reminded && remaining <= REMIND_BEFORE_MS) {
      state.reminded = true;
      await notify("定时关闭将在 1 分钟后暂停播放");
    }
    if (!state.fading && state.fadeSeconds > 0 && remaining <= state.fadeSeconds * 1000) {
      await startFade();
      return;
    }
    state.fadeTimer = clock.setTimeout(onCountdownTick, Math.min(remaining, 1000));
  }

  /** 启动倒计时并记住这个时长；启动后菜单自动收起 */
  async function startCountdown(minutes) {
    clearFadeTimer();
    state.mode = "countdown";
    state.endAt = clock.now() + minutes * 60000;
    state.fadeSeconds = readFadeSeconds();
    state.fading = false;
    state.fadeSavedVolume = null;
    state.reminded = false;
    state.lastMenuMinute = Math.max(1, Math.ceil(minutes));
    state.expanded = false;
    await Promise.all([persist(), rememberMinutes(minutes)]);
    notifyMenus();
    splayer.log.info("[toolkit] sleep: countdown started", minutes, "min");
    await onCountdownTick();
  }

  async function startTrackEnd() {
    clearFadeTimer();
    state.mode = "trackEnd";
    state.endAt = 0;
    state.fading = false;
    state.fadeSavedVolume = null;
    state.reminded = false;
    state.lastMenuMinute = null;
    state.expanded = false;
    await persist();
    notifyMenus();
    splayer.log.info("[toolkit] sleep: will pause after current track");
  }

  async function cancel() {
    const wasActive = !!state.mode;
    if (state.fading && state.fadeSavedVolume !== null) {
      splayer.player.setVolume(state.fadeSavedVolume);
    }
    resetState();
    state.expanded = false;
    await persist();
    notifyMenus();
    return wasActive;
  }

  /** 插件启动：读回上次用过的时长，恢复未到期的定时（宿主重启后仍有效） */
  async function restore() {
    try {
      const remembered = Number(await splayer.storage.get(STORAGE.sleepLastMinutes));
      if (Number.isFinite(remembered) && remembered > 0) state.rememberedMinutes = clampMinutes(remembered);
    } catch (error) {
      splayer.log.debug("[toolkit] sleep: restore last minutes skipped", error);
    }
    if (!enabled()) {
      try {
        await splayer.storage.remove(STORAGE.sleepState);
      } catch (error) {
        splayer.log.warn("[toolkit] sleep: clear disabled state failed", error);
      }
      return;
    }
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
      state.reminded = false;
      state.lastMenuMinute = remainingMinutes();
      notifyMenus();
      await onCountdownTick();
    } else if (saved.mode === "trackEnd") {
      state.mode = "trackEnd";
      state.fadeSeconds = Number.isFinite(saved.fadeSeconds) ? saved.fadeSeconds : 0;
      state.lastMenuMinute = null;
      notifyMenus();
    } else {
      await cancel();
    }
  }

  /** 只有看到 playing 后的真实 trackChange 才触发 trackEnd 暂停（避免就绪/重注册快照误触发） */
  let seenPlaying = false;
  let currentTrackKey = "";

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
      splayer.log.info("[toolkit] sleep: track ended, pausing");
      finish();
    }
  }

  /** 队列自然播完（不再切歌）时 state 变为 stopped，也要收尾 */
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
    if (state.mode === "countdown") return "定时关闭：剩余 " + remainingMinutes() + " 分钟";
    if (state.mode === "trackEnd") return "定时关闭：播完当前歌曲后暂停";
    return "定时关闭：未启用";
  }

  /** 设置变化：关闭开关取消定时；预设 / 默认时长变化刷新菜单文案。
   *  开关本身的菜单显隐由入口层同步刷新，这里只做状态收尾 */
  function onSettingChange(key, value) {
    if (key === SETTING.sleepMenuEnabled) {
      if (value === false) cancel();
      return;
    }
    if (key === SETTING.sleepMinutes) notifyMenus();
  }

  function isFading() {
    return state.fading;
  }

  /** 展开 / 收起只切换菜单状态，不启动定时 */
  function setExpanded(value) {
    state.expanded = !!value;
    notifyMenus();
  }

  async function onMenuClick(menuId) {
    if (!enabled()) return { toast: "定时关闭已在设置中关闭" };
    if (menuId === MENU.sleepCancel) {
      const wasActive = await cancel();
      return { toast: wasActive ? "已取消定时关闭" : "当前没有进行中的定时关闭" };
    }
    if (menuId === MENU.sleepMore) {
      setExpanded(true);
      return { toast: "请选择时长" };
    }
    if (menuId === MENU.sleepCollapse) {
      setExpanded(false);
      return { toast: "已收起" };
    }
    if (menuId === MENU.sleepTrackEnd) {
      await startTrackEnd();
      return { toast: "播完这首歌后关闭" };
    }
    if (menuId === MENU.sleepStart) {
      const minutes = readMinutes();
      await startCountdown(minutes);
      return { toast: "将在 " + minutes + " 分钟后关闭" };
    }
    if (typeof menuId === "string" && menuId.indexOf(MENU.sleepPresetPrefix) === 0) {
      const minutes = clampMinutes(menuId.slice(MENU.sleepPresetPrefix.length));
      await startCountdown(minutes);
      return { toast: "将在 " + minutes + " 分钟后关闭" };
    }
    return null;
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
    isFading,
    readPresets,
    readMinutes,
    setExpanded,
    _state: state,
  };
}

module.exports = { createSleepTimer, PRESETS, REMIND_BEFORE_MS };
