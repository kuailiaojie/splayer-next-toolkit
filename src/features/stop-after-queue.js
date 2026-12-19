"use strict";

/**
 * 队列播完停止：宿主「定时关闭」（AutoClose）只有「定时（1–180 分钟）」与「等本曲结束」，
 * 没有「播完当前队列后停止」。宿主在列表循环 / 单曲循环下队列播完会继续循环，
 * 本模块通过菜单开关在开启期间把宿主循环模式强制为顺序（repeat: "off"）实现
 * 「播完当前队列自然停止」，关闭时恢复开启前的循环偏好。
 *
 * 状态持久化：storage key "stopAfterQueue"（boolean，默认 false）与
 * "stopAfterQueueOriginal"（string，开启前宿主 repeat 设置，关闭后删除）。
 * 菜单 label 动态显示「开启播完停止 / 关闭播完停止」，不设 sources（任意来源歌曲都显示）。
 * 切歌时维持顺序模式（覆盖用户手动改回的循环），后台失败只按 60 秒节流写一次日志告警，
 * 不弹 toast、不抛异常。
 *
 * 用到的宿主方法：storage(1, 无权限)、register.menus(2, ui)、on("menuClick")(2, ui)、
 * player.getStatus(4, control)、player.setPlayMode(4, control)、player.on("trackChange") 由 index 统一转发。
 */
const { MENU } = require("../core/constants");
const { createSingleFlight } = require("../core/single-flight");

const STOP_KEY = "stopAfterQueue";
const ORIGINAL_KEY = "stopAfterQueueOriginal";
const VALID_REPEAT = ["list", "one", "off"];
const WARN_THROTTLE_MS = 60000;

function createStopAfterQueue(ctx, deps) {
  const splayer = ctx.splayer;
  const clock = typeof ctx.now === "function"
    ? ctx.now
    : (ctx.clock && typeof ctx.clock.now === "function"
      ? function () { return ctx.clock.now(); }
      : (typeof Date.now === "function" ? function () { return Date.now(); } : function () { return 0; }));

  const single = createSingleFlight();
  const lastWarnAt = new Map();
  let enabled = false;
  let ready = false;
  let loadPromise = null;
  let stateVersion = 0;

  function now() {
    try {
      const value = Number(clock());
      return Number.isFinite(value) ? value : 0;
    } catch (_) {
      return 0;
    }
  }

  /** 后台失败日志：同一类告警 60 秒内至多写一次，调用方静默 */
  function warnThrottled(message, error) {
    const current = now();
    const previous = lastWarnAt.get(message);
    if (previous !== undefined && current - previous < WARN_THROTTLE_MS) return;
    lastWarnAt.set(message, current);
    try {
      splayer.log.warn(message, error);
    } catch (_) {
      /* 忽略日志失败 */
    }
  }

  /** 用户动作失败日志：每次动作最多一条，不让异常抛给宿主 */
  function warnOnce(message, error) {
    try {
      splayer.log.warn(message, error);
    } catch (_) {
      /* 忽略日志失败 */
    }
  }

  function isEnabled() {
    return enabled;
  }

  function menus() {
    return [{
      id: MENU.stopAfterQueue,
      label: enabled ? "关闭播完停止" : "开启播完停止",
    }];
  }

  function requestReRegister() {
    try {
      if (deps && typeof deps.reRegister === "function") return deps.reRegister();
      if (typeof ctx.reRegister === "function") return ctx.reRegister();
    } catch (error) {
      warnThrottled("[toolkit] stop after queue: re-register failed", error);
    }
    return null;
  }

  function storageGet(key) {
    return Promise.resolve()
      .then(function () {
        if (!splayer.storage || typeof splayer.storage.get !== "function") return null;
        return splayer.storage.get(key);
      });
  }

  async function storageSet(key, value) {
    try {
      if (splayer.storage && typeof splayer.storage.set === "function") {
        await splayer.storage.set(key, value);
      }
    } catch (error) {
      warnOnce("[toolkit] stop after queue: save failed", error);
    }
  }

  async function storageRemove(key) {
    try {
      if (splayer.storage && typeof splayer.storage.remove === "function") {
        await splayer.storage.remove(key);
      }
    } catch (error) {
      warnOnce("[toolkit] stop after queue: remove failed", error);
    }
  }

  function loadEnabled() {
    return storageGet(STOP_KEY)
      .then(function (value) {
        const stored = value === true;
        if (stored !== enabled) {
          enabled = stored;
          requestReRegister();
        }
      })
      .catch(function (error) {
        warnThrottled("[toolkit] stop after queue: load failed", error);
      })
      .then(function () {
        ready = true;
      });
  }

  /** 启动时异步读一次开关；与默认值（关）不同才重新注册刷新菜单文案 */
  function start() {
    if (!loadPromise) loadPromise = loadEnabled();
    return loadPromise;
  }

  function readyPromise() {
    return loadPromise || Promise.resolve();
  }

  function isReady() {
    return ready;
  }

  /** 取当前宿主循环模式；失败返回空串并告警（不抛出） */
  async function readRepeat() {
    try {
      const status = await splayer.player.getStatus();
      const repeat = status && typeof status.repeat === "string" ? status.repeat : "";
      return repeat;
    } catch (error) {
      warnOnce("[toolkit] stop after queue: getStatus failed", error);
      return "";
    }
  }

  /** 菜单动作：把宿主循环模式改为指定值；失败只告警，不抛出 */
  async function applyRepeat(repeat) {
    try {
      await splayer.player.setPlayMode({ repeat: repeat });
      return true;
    } catch (error) {
      warnOnce("[toolkit] stop after queue: setPlayMode failed", error);
      return false;
    }
  }

  async function enable() {
    stateVersion += 1;
    enabled = true;
    await storageSet(STOP_KEY, true);
    const original = await readRepeat();
    await storageSet(ORIGINAL_KEY, original);
    if (original !== "off") await applyRepeat("off");
    requestReRegister();
    return { toast: "开启播完停止" };
  }

  async function disable() {
    stateVersion += 1;
    enabled = false;
    await storageSet(STOP_KEY, false);
    let original = "";
    try {
      const stored = await storageGet(ORIGINAL_KEY);
      if (typeof stored === "string") original = stored;
    } catch (error) {
      warnOnce("[toolkit] stop after queue: load original failed", error);
    }
    if (original && VALID_REPEAT.indexOf(original) !== -1) {
      await applyRepeat(original);
    }
    await storageRemove(ORIGINAL_KEY);
    requestReRegister();
    return { toast: "关闭播完停止" };
  }

  async function onMenuClick(menuId) {
    if (menuId !== MENU.stopAfterQueue) return null;
    return single.run(async function () {
      try {
        await start();
        if (enabled) return await disable();
        return await enable();
      } catch (error) {
        warnOnce("[toolkit] stop after queue: toggle failed", error);
        return { toast: "操作失败" };
      }
    });
  }

  /**
   * 切歌时调用（由 index.js 统一转发，模块内部不订阅 player.on）。
   * 开启期间维持顺序循环：宿主 repeat 不是 "off"（用户手动改回 list/one）时压回 "off"；
   * 后台失败只按 60 秒节流写一次日志，不弹 toast、不抛异常。
   */
  async function onTrackChange(track) {
    if (!ready) {
      try {
        await start();
      } catch (_) {
        /* loadEnabled 已处理异常 */
      }
    }
    if (!enabled) return;
    const version = stateVersion;
    let status;
    try {
      status = await splayer.player.getStatus();
    } catch (error) {
      warnThrottled("[toolkit] stop after queue: getStatus failed", error);
      return;
    }
    // 等待期间用户关闭了功能或再次切换：不要覆盖新的循环状态
    if (!enabled || version !== stateVersion) return;
    const repeat = status && typeof status.repeat === "string" ? status.repeat : "";
    if (repeat === "off") return;
    try {
      await splayer.player.setPlayMode({ repeat: "off" });
    } catch (error) {
      warnThrottled("[toolkit] stop after queue: setPlayMode failed", error);
    }
  }

  return {
    menus: menus,
    onMenuClick: onMenuClick,
    onTrackChange: onTrackChange,
    start: start,
    ready: readyPromise,
    isReady: isReady,
    isEnabled: isEnabled,
    STOP_KEY: STOP_KEY,
    ORIGINAL_KEY: ORIGINAL_KEY,
    VALID_REPEAT: VALID_REPEAT,
    WARN_THROTTLE_MS: WARN_THROTTLE_MS,
  };
}

module.exports = {
  createStopAfterQueue,
  STOP_KEY,
  ORIGINAL_KEY,
  VALID_REPEAT,
  WARN_THROTTLE_MS,
};
