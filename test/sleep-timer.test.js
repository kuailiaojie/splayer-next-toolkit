"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const { createToolkit } = require("../src/index");
const { MENU, SETTING, STORAGE } = require("../src/core/constants");
const { PRESETS, REMIND_BEFORE_MS } = require("../src/features/sleep-timer");

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function boot(options) {
  const host = createFakeHost(options);
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  host._test.prime(null, "paused"); // 模拟宿主就绪时补发的初始快照，并消费 pending
  return { host, tk, t: host._test };
}

/** 模拟宿主在每次 register 后补发当前播放快照（真实宿主行为） */
function hostPrime(t, track, state) {
  t.prime(track || null, state || "paused");
}

function sleepIds(tk) {
  return tk.sleep.menus().map((m) => m.id);
}

test("定时关闭：收起时固定 3 条，第 1 条直接写分钟数，默认 30", () => {
  const { tk } = boot();
  const menus = tk.sleep.menus();
  assert.equal(menus.length, 3);
  assert.deepEqual(menus.map((m) => m.id), [MENU.sleepStart, MENU.sleepTrackEnd, MENU.sleepMore]);
  assert.equal(menus[0].label, "⏱ 30 分钟后关闭");
  assert.equal(menus[1].label, "播完当前歌曲后关闭");
  assert.equal(menus[2].label, "更多时长 ▸");
});

test("定时关闭：点「更多时长」展开为固定预设（排除当前时长）+ 收起；不启动定时", async () => {
  const { host, tk, t } = boot();
  const res = await t.clickMenu(MENU.sleepMore);
  assert.equal(res.toast, "请选择时长");
  hostPrime(t);
  let menus = tk.sleep.menus();
  assert.deepEqual(menus.map((m) => m.label), ["15 分钟后关闭", "45 分钟后关闭", "60 分钟后关闭", "90 分钟后关闭", "120 分钟后关闭", "◂ 收起"]);
  assert.ok(menus.length <= 6, "展开状态 ≤ 6 条");
  assert.equal(t.calls.pause.length, 0);
  assert.equal(await host.storage.get(STORAGE.sleepState), null, "展开不应启动定时");

  const res2 = await t.clickMenu(MENU.sleepCollapse);
  assert.equal(res2.toast, "已收起");
  hostPrime(t);
  assert.deepEqual(sleepIds(tk), [MENU.sleepStart, MENU.sleepTrackEnd, MENU.sleepMore]);
});

test("定时关闭：展开后点预设直接启动、自动收起，并记住为新的默认时长", async () => {
  const { host, tk, t } = boot();
  await t.clickMenu(MENU.sleepMore);
  hostPrime(t);
  const res = await t.clickMenu(MENU.sleepPresetPrefix + 45);
  assert.equal(res.toast, "将在 45 分钟后关闭");
  hostPrime(t);
  assert.match(tk.sleep.describe(), /剩余 45 分钟/);
  assert.deepEqual(sleepIds(tk), [MENU.sleepCancel], "进行中只留取消 1 条");
  assert.equal(await host.storage.get(STORAGE.sleepLastMinutes), 45);

  await t.clickMenu(MENU.sleepCancel);
  hostPrime(t);
  const menus = tk.sleep.menus();
  assert.equal(menus[0].label, "⏱ 45 分钟后关闭", "取消后第 1 条使用记住的时长");
  assert.equal(menus.length, 3);
});

test("定时关闭：第 1 条一键启动；进行中显示剩余分钟并随分钟更新", async () => {
  const { host, tk, t } = boot();
  const res = await t.clickMenu(MENU.sleepStart);
  assert.equal(res.toast, "将在 30 分钟后关闭");
  hostPrime(t);
  assert.equal(t.calls.pause.length, 0, "快照不应触发暂停");
  assert.match(tk.sleep.describe(), /剩余 30 分钟/);
  let label = tk.sleep.menus()[0].label;
  assert.equal(label, "⏱ 取消定时关闭（还剩 30 分钟）");

  const beforeRegs = t.registrations.length;
  await t.advance(60000);
  assert.ok(t.registrations.length > beforeRegs, "剩余分钟变化应刷新菜单");
  hostPrime(t);
  label = tk.sleep.menus()[0].label;
  assert.ok(label.includes("还剩 29 分钟"));
  assert.equal(t.calls.pause.length, 0);
  assert.equal(await host.storage.get(STORAGE.sleepLastMinutes), 30);
});

test("定时关闭：设置里的「默认关闭时长」决定首次第 1 条；选过后以记住的为准", async () => {
  const { host, tk, t } = boot();
  host._test.changeSetting(SETTING.sleepMinutes, 20);
  hostPrime(t);
  assert.equal(tk.sleep.menus()[0].label, "⏱ 20 分钟后关闭");

  await t.clickMenu(MENU.sleepMore);
  hostPrime(t);
  await t.clickMenu(MENU.sleepPresetPrefix + 60);
  await t.clickMenu(MENU.sleepCancel);
  hostPrime(t);
  assert.equal(tk.sleep.menus()[0].label, "⏱ 60 分钟后关闭", "记住的时长优先于设置值");
});

test("定时关闭：到点暂停，最后 10 秒渐出并恢复原音量；到点前 1 分钟提醒", async () => {
  const { host, t } = boot({ status: { volume: 0.6 } });
  host._test.changeSetting(SETTING.sleepMinutes, 2);
  host._test.changeSetting(SETTING.sleepFadeSeconds, 10);
  hostPrime(t);
  const res = await t.clickMenu(MENU.sleepStart);
  assert.equal(res.toast, "将在 2 分钟后关闭");
  hostPrime(t);
  assert.equal(t.calls.pause.length, 0);

  await t.advance(58000);
  assert.equal(t.calls.notify.length, 0, "1 分钟前尚未提醒");
  // 倒计时每秒跳一次，提醒会在剩余 ≤ 60 秒的第一次跳动时发出
  await t.advance(3000);
  assert.deepEqual(t.calls.notify, ["定时关闭将在 1 分钟后暂停播放"]);
  assert.equal(t.calls.setVolume.length, 0, "渐出前不应改音量");

  await t.advance(60000);
  const vols = t.calls.setVolume;
  assert.ok(vols.length >= 11, "应有渐出步骤 + 一次恢复");
  const fadeVols = vols.slice(0, -1);
  for (let i = 1; i < fadeVols.length; i++) assert.ok(fadeVols[i] <= fadeVols[i - 1], "渐出应单调递减");
  assert.equal(fadeVols[fadeVols.length - 1], 0, "渐出最后一步音量为 0");
  assert.equal(t.calls.pause.length, 1);
  assert.equal(vols[vols.length - 1], 0.6, "暂停后恢复原音量");
  assert.deepEqual(t.calls.notify, ["定时关闭将在 1 分钟后暂停播放", "定时关闭已到，播放已暂停"]);
  assert.equal(await host.storage.get(STORAGE.sleepState), null);
  assert.equal(REMIND_BEFORE_MS, 60000);
});

test("定时关闭：渐出秒数为 0 时到点直接暂停且不改音量", async () => {
  const { host, t } = boot({ status: { volume: 0.5 } });
  host._test.changeSetting(SETTING.sleepMinutes, 1);
  host._test.changeSetting(SETTING.sleepFadeSeconds, 0);
  hostPrime(t);
  await t.clickMenu(MENU.sleepStart);
  hostPrime(t);
  await t.advance(60000);
  assert.equal(t.calls.pause.length, 1);
  assert.deepEqual(t.calls.setVolume, []);
});

test("定时关闭：取消后不再暂停；渐出中取消会恢复音量", async () => {
  const { host, t } = boot({ status: { volume: 0.8 } });
  host._test.changeSetting(SETTING.sleepMinutes, 1);
  host._test.changeSetting(SETTING.sleepFadeSeconds, 10);
  hostPrime(t);
  await t.clickMenu(MENU.sleepStart);
  hostPrime(t);
  await t.advance(52000); // 已进入渐出
  assert.ok(t.calls.setVolume.length >= 1);
  const res = await t.clickMenu(MENU.sleepCancel);
  assert.equal(res.toast, "已取消定时关闭");
  hostPrime(t);
  assert.equal(t.calls.setVolume[t.calls.setVolume.length - 1], 0.8);
  await t.advance(120000);
  assert.equal(t.calls.pause.length, 0, "取消后不应暂停");
  assert.equal(t.pendingTimers(), 0);
  assert.equal(tk_sleepCancelVisible(t), false);
});

function tk_sleepCancelVisible(t) {
  const reg = t.registrations[t.registrations.length - 1];
  return reg.menus.some((m) => m.id === MENU.sleepCancel);
}

test("定时关闭：没有进行中定时时点取消只提示", async () => {
  const { tk, t } = boot();
  tk.sleep._state.mode = "trackEnd";
  const res = await t.clickMenu(MENU.sleepCancel);
  assert.equal(res.toast, "已取消定时关闭");
  const res2 = await t.clickMenu(MENU.sleepCancel);
  assert.equal(res2.toast, "当前没有进行中的定时关闭");
});

test("定时关闭：关闭开关会隐藏全部定时项并取消进行中的定时", async () => {
  const { host, tk, t } = boot();
  host._test.changeSetting(SETTING.sleepMenuEnabled, false);
  hostPrime(t);
  assert.deepEqual(tk.sleep.menus(), []);
  const menus = t.registrations[t.registrations.length - 1].menus;
  assert.equal(menus.some((m) => m.id.startsWith("sleep")), false);
  const res = await t.clickMenu(MENU.sleepPresetPrefix + 15);
  assert.equal(res.toast, "定时关闭已在设置中关闭");

  // 再打开后启动一个定时，运行中关闭开关应取消
  host._test.changeSetting(SETTING.sleepMenuEnabled, true);
  hostPrime(t);
  await t.clickMenu(MENU.sleepStart);
  hostPrime(t);
  host._test.changeSetting(SETTING.sleepMenuEnabled, false);
  hostPrime(t);
  await t.advance(31 * 60000);
  assert.equal(t.calls.pause.length, 0);
  assert.equal(tk.sleep.describe(), "定时关闭：未启用");
});

test("定时关闭：播完当前歌曲后关闭（trackChange 触发）", async () => {
  const { host, t } = boot();
  const current = makeTrack({ id: "current" });
  t.emitPlayer("playStateChange", { state: "playing", position: 0 });
  const res = await t.clickMenu(MENU.sleepTrackEnd);
  assert.equal(res.toast, "播完这首歌后关闭");
  hostPrime(t, current, "playing");
  let menus = t.registrations[t.registrations.length - 1].menus;
  assert.ok(menus.find((m) => m.id === MENU.sleepCancel).label.includes("播完当前歌曲"));
  assert.equal(menus.filter((m) => m.id.startsWith("sleep")).length, 1);
  assert.equal(t.calls.pause.length, 0, "启动 / 快照不应暂停");

  t.emitPlayer("trackChange", { track: makeTrack({ id: "next" }) });
  await tick();
  assert.equal(t.calls.pause.length, 1);
  assert.equal(t.calls.notify.length, 1);
  await hostPrime(t, makeTrack({ id: "next" }), "paused");
  // 定时结束后的再切歌不再暂停
  t.emitPlayer("trackChange", { track: makeTrack({ id: "next2" }) });
  await tick();
  assert.equal(t.calls.pause.length, 1);
});

test("定时关闭：队列自然播完（isFinished）也会收尾", async () => {
  const { t } = boot();
  t.emitPlayer("playStateChange", { state: "playing", position: 0 });
  await t.clickMenu(MENU.sleepTrackEnd);
  hostPrime(t, makeTrack({ id: "a" }), "playing"); // 启动后的快照，不暂停
  t.setStatus({ state: "stopped", isFinished: true });
  t.emitPlayer("playStateChange", { state: "stopped", position: 240000 });
  await tick();
  assert.equal(t.calls.pause.length, 1);
});

test("定时关闭：初始 / 重注册快照不会误触发播完暂停或记录", async () => {
  const { host, t } = boot();
  t.emitPlayer("playStateChange", { state: "playing", position: 0 });
  await t.clickMenu(MENU.sleepTrackEnd);
  // 启动后宿主补发快照
  hostPrime(t, makeTrack({ id: "first" }), "playing");
  assert.equal(t.calls.pause.length, 0);

  // 切换定时菜单开关重注册，宿主再补发快照：不应暂停
  host._test.changeSetting(SETTING.sleepMenuEnabled, false);
  hostPrime(t, makeTrack({ id: "first" }), "playing");
  assert.equal(t.calls.pause.length, 0, "重注册触发的快照不应触发暂停");

  // 真正切到下一首时才暂停
  t.emitPlayer("trackChange", { track: makeTrack({ id: "second" }) });
  await tick();
  assert.equal(t.calls.pause.length, 0, "开关已关闭，定时已取消");
});

test("定时关闭：重启恢复播完当前歌曲时，就绪快照不会立即暂停，真正切歌才暂停", async () => {
  const host = createFakeHost();
  await host.storage.set(STORAGE.sleepState, { mode: "trackEnd", endAt: 0, fadeSeconds: 5 });
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  await tk.sleep.restore();
  assert.match(tk.sleep.describe(), /播完当前歌曲/);
  // 初始注册 + restore 刷新菜单各触发一次宿主快照
  host._test.prime(null, "paused");
  host._test.prime(null, "paused");
  assert.equal(host._test.calls.pause.length, 0, "就绪快照不应触发暂停");
  await host._test.playTrack(makeTrack({ id: "next" }));
  await tick();
  assert.equal(host._test.calls.pause.length, 1);
});

test("定时关闭：只有影响菜单的设置才重新注册", () => {
  const { host, t } = boot();
  const count = t.registrations.length;
  host._test.changeSetting(SETTING.sleepFadeSeconds, 3);
  host._test.changeSetting(SETTING.volumeMax, 60);
  assert.equal(t.registrations.length, count, "非菜单设置变化不应调用 register");
  host._test.changeSetting(SETTING.sleepMinutes, 5);
  assert.equal(t.registrations.length, count + 1, "默认时长变化要刷新菜单文案");
  hostPrime(t);
});

test("定时关闭：重启后恢复未到期的倒计时，并读回记住的时长", async () => {
  const host = createFakeHost();
  await host.storage.set(STORAGE.sleepState, {
    mode: "countdown",
    endAt: 5 * 60000,
    fadeSeconds: 5,
  });
  await host.storage.set(STORAGE.sleepLastMinutes, 5);
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  await tk.sleep.restore();
  assert.match(tk.sleep.describe(), /剩余 5 分钟/);
  assert.equal(tk.sleep.readMinutes(), 5);
  // 初始注册 + restore 刷新菜单
  host._test.prime(null, "paused");
  host._test.prime(null, "paused");
  await host._test.advance(5 * 60000);
  assert.equal(host._test.calls.pause.length, 1);
});

test("定时关闭：已过期的持久化状态在恢复时被清理", async () => {
  const host = createFakeHost();
  await host.storage.set(STORAGE.sleepState, { mode: "countdown", endAt: 0, fadeSeconds: 5 });
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  await tk.sleep.restore();
  assert.equal(tk.sleep.describe(), "定时关闭：未启用");
  assert.equal(await host.storage.get(STORAGE.sleepState), null);
  assert.equal(host._test.calls.pause.length, 0);
});

test("定时关闭：预设固定为 15/30/45/60/90/120", () => {
  assert.deepEqual(PRESETS, [15, 30, 45, 60, 90, 120]);
});
