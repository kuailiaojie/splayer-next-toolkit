"use strict";

/**
 * 单飞工具：同一菜单项 / 同一异步流程被并发触发时复用同一个在途 Promise，
 * 避免快速连点造成的重复网络请求、重复入队或开关状态来回翻转。
 * 任务结束后自动释放；无论成功或失败，下一次调用都会重新执行。
 */
function createSingleFlight() {
  let active = null;

  function run(task) {
    if (active) return active;
    active = Promise.resolve()
      .then(task)
      .then(
        function (value) {
          active = null;
          return value;
        },
        function (error) {
          active = null;
          throw error;
        },
      );
    return active;
  }

  function isRunning() {
    return active !== null;
  }

  return { run: run, isRunning: isRunning };
}

module.exports = { createSingleFlight };
