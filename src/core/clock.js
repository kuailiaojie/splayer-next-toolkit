"use strict";

/**
 * 时钟与计时器抽象：生产环境用宿主注入的 setTimeout/clearTimeout/Date，
 * 测试时注入假时钟以实现快进。插件运行时（node:vm）提供 timers 与 Date。
 */
function createClock(overrides) {
  const opts = overrides || {};
  const setTimeoutFn = opts.setTimeout || function (fn, ms) { return setTimeout(fn, ms); };
  const clearTimeoutFn = opts.clearTimeout || function (id) { return clearTimeout(id); };
  const now = opts.now || function () { return Date.now(); };
  return {
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    now: now,
  };
}

module.exports = { createClock };
