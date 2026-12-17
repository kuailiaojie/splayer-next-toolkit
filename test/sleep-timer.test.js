"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const { createToolkit } = require("../src/index");
const { MENU, SETTING, STORAGE } = require("../src/core/constants");

function boot(options) {
  const host = createFakeHost(options);
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  host._test.prime(null, "paused"); // 模拟宿主就绪时补发的初始快照
  return { host, tk, t: host._test };
}

test("睡眠定时：开关关闭时菜单提示先打开设置", async () => {
  const { host } = boot();
  const res = await host._test.clickMenu(MENU.startSleep);
  assert.match(res.toast, /先在插件设置中打开/);
  assert.equal(host._test.calls.pause.length, 0);
});

test("睡眠定时：倒计时 N 分钟后暂停，最后 10 秒渐出，暂停后恢复原音量", async () => {
  const { host, t } = boot({ status: { volume: 0.6 } });
  host._test.changeSetting(SETTING.sleepEnabled, true);
  host._test.changeSetting(SETTING.sleepMinutes, 2);
  host._test.changeSetting(SETTING.sleepFadeSeconds, 10);
  const res = await t.clickMenu(MENU.startSleep);
  assert.match(res.toast, /剩余/);
  assert.equal(t.calls.pause.length, 0);

  // 走到渐出开始前（2 分钟 - 10 秒），音量不应被改动
  await t.advance(109000);
  assert.equal(t.calls.setVolume.length, 0, "渐出前不应改音量");

  // 渐出阶段：每秒一步，共 10 步，最后一步为 0
  await t.advance(11000);
  assert.ok(t.calls.setVolume.length >= 11, "应有渐出步骤 + 一次恢复");
  // 渐出单调递减
  const vols = t.calls.setVolume;
  const fadeVols = vols.slice(0, -1);
  for (let i = 1; i < fadeVols.length; i++) assert.ok(fadeVols[i] <= fadeVols[i - 1], "渐出应单调递减");
  assert.equal(fadeVols[fadeVols.length - 1], 0, "渐出最后一步音量为 0");

  // 暂停一次，然后恢复原音量 0.6
  assert.equal(t.calls.pause.length, 1);
  assert.equal(vols[vols.length - 1], 0.6);
  assert.equal(t.calls.notify.length, 1);
  // 状态已清理并持久化为空
  assert.equal(await host.storage.get(STORAGE.sleepState), null);
  // 定时器已清空
  assert.equal(t.pendingTimers(), 0);
});

test("睡眠定时：渐出秒数为 0 时直接暂停并恢复音量", async () => {
  const { host, t } = boot({ status: { volume: 0.5 } });
  host._test.changeSetting(SETTING.sleepEnabled, true);
  host._test.changeSetting(SETTING.sleepMinutes, 1);
  host._test.changeSetting(SETTING.sleepFadeSeconds, 0);
  await t.clickMenu(MENU.startSleep);
  await t.advance(60000);
  assert.equal(t.calls.pause.length, 1);
  assert.deepEqual(t.calls.setVolume, [], "无渐出且未保存音量时不需要恢复");
});

test("睡眠定时：取消后不再暂停，渐出中取消会恢复音量", async () => {
  const { host, t } = boot({ status: { volume: 0.8 } });
  host._test.changeSetting(SETTING.sleepEnabled, true);
  host._test.changeSetting(SETTING.sleepMinutes, 1);
  host._test.changeSetting(SETTING.sleepFadeSeconds, 10);
  await t.clickMenu(MENU.startSleep);
  await t.advance(52000); // 已进入渐出 2 步
  const before = t.calls.setVolume.length;
  assert.ok(before >= 1);
  const res = await t.clickMenu(MENU.cancelSleep);
  assert.equal(res.toast, "已取消睡眠定时");
  assert.equal(t.calls.setVolume[t.calls.setVolume.length - 1], 0.8);
  await t.advance(120000);
  assert.equal(t.calls.pause.length, 0, "取消后不应暂停");
  assert.equal(t.pendingTimers(), 0);
});

test("睡眠定时：关闭设置开关会取消进行中的定时", async () => {
  const { host, t } = boot();
  host._test.changeSetting(SETTING.sleepEnabled, true);
  host._test.changeSetting(SETTING.sleepMinutes, 1);
  await t.clickMenu(MENU.startSleep);
  host._test.changeSetting(SETTING.sleepEnabled, false);
  await t.advance(120000);
  assert.equal(t.calls.pause.length, 0);
});

test("睡眠定时：当前曲目播完后暂停（trackChange 触发）", async () => {
  const { host, t } = boot();
  host._test.changeSetting(SETTING.sleepEnabled, true);
  host._test.changeSetting(SETTING.sleepMode, "trackEnd");
  const res = await t.clickMenu(MENU.startSleep);
  assert.match(res.toast, /播完后暂停/);
  assert.equal(t.calls.pause.length, 0);
  await t.playTrack(makeTrack({ id: "next" }));
  assert.equal(t.calls.pause.length, 1);
  assert.equal(t.calls.notify.length, 1);
  // 再次切歌不再暂停
  await t.playTrack(makeTrack({ id: "next2" }));
  assert.equal(t.calls.pause.length, 1);
});

test("睡眠定时：队列自然播完（isFinished）也会收尾", async () => {
  const { host, t } = boot();
  host._test.changeSetting(SETTING.sleepEnabled, true);
  host._test.changeSetting(SETTING.sleepMode, "trackEnd");
  await t.clickMenu(MENU.startSleep);
  await t.playTrack(makeTrack());
  t.setStatus({ state: "stopped", isFinished: true });
  await t.emitPlayer("playStateChange", { state: "stopped", position: 240000 });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.calls.pause.length, 1);
});

test("睡眠定时：当前曲目播完后暂停，且不再对初始快照 / 重注册快照误触发", async () => {
  const { host, t } = boot();
  host._test.changeSetting(SETTING.sleepEnabled, true);
  host._test.changeSetting(SETTING.sleepMode, "trackEnd");
  // 用户点选新曲：trackChange 先于 playStateChange 到达时不应立即暂停（新曲还未播放）
  t.emitPlayer("trackChange", { track: makeTrack({ id: "first" }) });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.calls.pause.length, 0);
  await t.clickMenu(MENU.startSleep);
  // 开始播放当前曲目后，宿主因切菜单开关重发当前曲目快照：不应暂停
  t.emitPlayer("playStateChange", { state: "playing", position: 0 });
  host._test.changeSetting(SETTING.menuEnabled, false);
  t.prime(makeTrack({ id: "first" }), "playing");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.calls.pause.length, 0, "重注册触发的快照不应触发暂停");
  // 真正切到下一首时才暂停
  t.emitPlayer("trackChange", { track: makeTrack({ id: "second" }) });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.calls.pause.length, 1);
});

test("睡眠定时：重启恢复 trackEnd 时，就绪快照不会立即暂停，真正的切歌才暂停", async () => {
  const host = createFakeHost();
  await host.storage.set(STORAGE.sleepState, { mode: "trackEnd", endAt: 0, fadeSeconds: 5 });
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  host._test.changeSetting(SETTING.sleepEnabled, true);
  await tk.sleep.restore();
  assert.match(tk.sleep.describe(), /播完后暂停/);
  host._test.prime(); // 就绪快照：不应暂停
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(host._test.calls.pause.length, 0, "就绪快照不应触发暂停");
  await host._test.playTrack(makeTrack({ id: "next" }));
  assert.equal(host._test.calls.pause.length, 1);
});

test("睡眠定时：只有影响菜单项的设置才重新注册（避免多余快照）", () => {
  const { host, t } = boot();
  const count = t.registrations.length;
  t.changeSetting(SETTING.sleepMinutes, 5);
  t.changeSetting(SETTING.sleepFadeSeconds, 3);
  t.changeSetting(SETTING.volumeMax, 60);
  t.changeSetting(SETTING.sleepEnabled, true);
  assert.equal(t.registrations.length, count, "非菜单设置变化不应调用 register");
  t.changeSetting(SETTING.menuEnabled, false);
  assert.equal(t.registrations.length, count + 1, "菜单开关变化才重新注册 menus");
});

test("睡眠定时：重启后恢复未到期的倒计时", async () => {
  const host = createFakeHost();
  await host.storage.set(STORAGE.sleepState, { mode: "countdown", endAt: 5 * 60000, fadeSeconds: 5 });
  host._test.changeSetting; // noop
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  host._test.changeSetting(SETTING.sleepEnabled, true);
  await tk.sleep.restore();
  assert.match(tk.sleep.describe(), /剩余/);
  await host._test.advance(5 * 60000);
  assert.equal(host._test.calls.pause.length, 1);
});

test("睡眠定时：已过期的持久化状态在恢复时被清理", async () => {
  const host = createFakeHost();
  await host.storage.set(STORAGE.sleepState, { mode: "countdown", endAt: 0, fadeSeconds: 5 });
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  host._test.changeSetting(SETTING.sleepEnabled, true);
  await tk.sleep.restore();
  assert.equal(tk.sleep.describe(), "睡眠定时：未启用");
  assert.equal(await host.storage.get(STORAGE.sleepState), null);
  assert.equal(host._test.calls.pause.length, 0);
});
