"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const { createToolkit } = require("../src/index");
const { SETTING } = require("../src/core/constants");

function boot(options) {
  const host = createFakeHost(options);
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  host._test.prime(null, "paused"); // 模拟宿主就绪时补发的初始快照
  return { host, tk, t: host._test };
}

test("音量上限：开关关闭时不干预", async () => {
  const { t } = boot({ status: { volume: 1 } });
  await t.emitPlayer("playStateChange", { state: "playing", position: 0 });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.calls.setVolume.length, 0);
});

test("音量上限：切歌 / 恢复播放时把超过上限的音量压回上限", async () => {
  const { host, t } = boot({ status: { volume: 1 } });
  host._test.changeSetting(SETTING.volumeEnabled, true);
  host._test.changeSetting(SETTING.volumeMax, 60);
  await new Promise((r) => setTimeout(r, 0));
  // 启用与改上限都会触发 enforce；最终音量被压到 60%
  assert.ok(t.calls.setVolume.length >= 1);
  assert.equal(t.calls.setVolume[t.calls.setVolume.length - 1], 0.6);
  const base = t.calls.setVolume.length;

  t.setStatus({ volume: 1 });
  await t.emitPlayer("trackChange", { track: makeTrack() });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.calls.setVolume.length, base + 1);
  assert.equal(t.calls.setVolume[t.calls.setVolume.length - 1], 0.6);

  t.setStatus({ volume: 0.3 });
  await t.emitPlayer("playStateChange", { state: "playing", position: 0 });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.calls.setVolume.length, base + 1, "低于上限时不调整");
});

test("音量上限：夜间模式跨零点时段使用更低上限", async () => {
  const { host, t } = boot({ status: { volume: 0.9 } });
  host._test.changeSetting(SETTING.volumeEnabled, true);
  host._test.changeSetting(SETTING.volumeMax, 100);
  host._test.changeSetting(SETTING.volumeNightEnabled, true);
  host._test.changeSetting(SETTING.volumeNightRange, "23:00-07:00");
  const limiter = createToolkit({ splayer: host, clock: host._test }).limiter;

  // 用固定时间验证窗口判断：23:30 在夜间，12:00 不在，00:30 在，07:00 不在
  assert.equal(limiter.inWindow(23 * 60 + 30, 23 * 60, 7 * 60), true);
  assert.equal(limiter.inWindow(12 * 60, 23 * 60, 7 * 60), false);
  assert.equal(limiter.inWindow(30, 23 * 60, 7 * 60), true);
  assert.equal(limiter.inWindow(7 * 60, 23 * 60, 7 * 60), false);
  assert.equal(limiter.inWindow(0, 0, 0), true, "start==end 视为全天");
  assert.equal(limiter.parseHm("7:5"), null);
  assert.equal(limiter.parseHm("24:00"), null);
  assert.equal(limiter.parseHm("07:05"), 7 * 60 + 5);
  assert.deepEqual(limiter.parseRange("23:00-07:00"), { start: 23 * 60, end: 7 * 60 });
  assert.deepEqual(limiter.parseRange(" 0:30 - 6:00 "), { start: 30, end: 6 * 60 });
  assert.equal(limiter.parseRange("23:00"), null);
  assert.equal(limiter.parseRange("25:00-07:00"), null);

  // 夜间上限 = 音量上限的一半：上限 100 → 夜间 50
  const night = limiter.currentCap(new Date(2026, 0, 1, 23, 30).getTime());
  assert.deepEqual(night, { cap: 0.5, reason: "night" });
  const day = limiter.currentCap(new Date(2026, 0, 1, 12, 0).getTime());
  assert.deepEqual(day, { cap: 1, reason: "day" });
  assert.match(limiter.describe(new Date(2026, 0, 1, 23, 30).getTime()), /夜间/);
});

test("音量上限：非法时段文本时忽略夜间设置", async () => {
  const { host } = boot();
  host._test.changeSetting(SETTING.volumeEnabled, true);
  host._test.changeSetting(SETTING.volumeNightEnabled, true);
  host._test.changeSetting(SETTING.volumeNightRange, "abc");
  const limiter = createToolkit({ splayer: host, clock: host._test }).limiter;
  assert.equal(limiter.currentCap(new Date(2026, 0, 1, 23, 30).getTime()).reason, "day");
});

test("音量上限：describe 可带时间参数", async () => {
  const { host } = boot();
  const limiter = createToolkit({ splayer: host, clock: host._test }).limiter;
  assert.match(limiter.describe(new Date(2026, 0, 1, 12, 0).getTime()), /全天/);
});
