"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const { createToolkit } = require("../src/index");
const { MENU } = require("../src/core/constants");

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function boot(options) {
  const host = createFakeHost(options);
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  await tick();
  return { host, tk };
}

test("屏蔽歌曲：菜单项 id / 固定 label / 支持来源", async () => {
  const { tk } = await boot();
  assert.deepEqual(tk.blacklist.menus(), [{
    id: MENU.blockTrack,
    label: "屏蔽这首歌",
    sources: ["netease", "qqmusic", "kugou"],
  }]);
  assert.deepEqual(tk.buildMenus()[2], {
    id: MENU.blockTrack,
    label: "屏蔽这首歌",
    sources: ["netease", "qqmusic", "kugou"],
  });
  assert.equal(await tk.blacklist.onMenuClick("otherMenu", makeTrack()), null);
  assert.deepEqual(await tk.blacklist.onMenuClick(MENU.blockTrack, makeTrack({ source: "local" })), { toast: "这首歌不支持" });
});

test("屏蔽歌曲：启动时读取本地屏蔽名单（storage 预置）", async () => {
  const host = createFakeHost();
  host._test.setStorage("blocked", ["netease:123", "qqmusic:q1"]);
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  await tick();
  assert.equal(tk.blacklist.isBlocked(makeTrack({ id: "123", source: "netease" })), true);
  assert.equal(tk.blacklist.isBlocked(makeTrack({ id: "q1", source: "qqmusic" })), true);
  assert.equal(tk.blacklist.isBlocked(makeTrack({ id: "999", source: "netease" })), false);
  assert.equal(tk.blacklist.isBlocked(null), false);
  assert.deepEqual(tk.blacklist.blockedKeys().slice().sort(), ["netease:123", "qqmusic:q1"]);
});

test("屏蔽歌曲：菜单点击切换屏蔽 / 取消屏蔽并写入 storage", async () => {
  const { host, tk } = await boot();
  const track = makeTrack({ id: "123", source: "netease" });

  const added = await host._test.clickMenu(MENU.blockTrack, track);
  assert.deepEqual(added, { toast: "已屏蔽这首歌" });
  assert.equal(tk.blacklist.isBlocked(track), true);
  assert.deepEqual(await host.storage.get("blocked"), ["netease:123"]);
  assert.equal(host._test.calls.next.length, 0, "当前曲不是该曲时不切歌");

  const removed = await host._test.clickMenu(MENU.blockTrack, track);
  assert.deepEqual(removed, { toast: "已取消屏蔽" });
  assert.equal(tk.blacklist.isBlocked(track), false);
  assert.deepEqual(await host.storage.get("blocked"), []);
  assert.equal(host._test.calls.next.length, 0);
});

test("屏蔽歌曲：屏蔽当前正在播放的曲目会立即 next 一次并提示已跳过", async () => {
  const { host } = await boot();
  const current = makeTrack({ id: "777", source: "netease" });
  host._test.setGetNowPlayingResult({ track: current, position: 1000, state: "playing", playing: true });

  const res = await host._test.clickMenu(MENU.blockTrack, makeTrack({ id: "777", source: "netease" }));
  assert.deepEqual(res, { toast: "已跳过不喜欢的歌" });
  assert.equal(host._test.calls.next.length, 1);
  assert.deepEqual(await host.storage.get("blocked"), ["netease:777"]);
});

test("屏蔽歌曲：getNowPlaying 失败或无当前曲时仅提示已屏蔽，不切歌", async () => {
  {
    const { host } = await boot();
    host._test.setGetNowPlayingResult(new Error("no window"));
    const res = await host._test.clickMenu(MENU.blockTrack, makeTrack({ id: "124" }));
    assert.deepEqual(res, { toast: "已屏蔽这首歌" });
    assert.equal(host._test.calls.next.length, 0);
    assert.equal(host._test.log.warn.length, 1);
  }
  {
    const { host } = await boot();
    host._test.setGetNowPlayingResult({ track: null });
    const res = await host._test.clickMenu(MENU.blockTrack, makeTrack({ id: "125" }));
    assert.deepEqual(res, { toast: "已屏蔽这首歌" });
    assert.equal(host._test.calls.next.length, 0);
  }
});

test("屏蔽歌曲：trackChange 首次遇到屏蔽曲自动跳过并提醒，会话内同一首第二次不再跳", async () => {
  const { host, tk } = await boot();
  const track = makeTrack({ id: "123", source: "netease" });
  await host._test.clickMenu(MENU.blockTrack, track);
  const baseNext = host._test.calls.next.length;

  assert.deepEqual(tk.blacklist.onTrackChange(track), { skipped: true });
  assert.equal(host._test.calls.next.length, baseNext + 1);
  assert.equal(host._test.calls.notify[host._test.calls.notify.length - 1], "已跳过不喜欢的歌");

  // 会话内第二次遇到同一首（用户手动播放）→ 尊重用户，不自动跳
  assert.deepEqual(tk.blacklist.onTrackChange(track), { skipped: false });
  assert.equal(host._test.calls.next.length, baseNext + 1);
  // 未屏蔽曲重置连续跳过计数
  assert.deepEqual(tk.blacklist.onTrackChange(makeTrack({ id: "999" })), { skipped: false });
  assert.deepEqual(tk.blacklist.onTrackChange(null), { skipped: false });
});

test("屏蔽歌曲：连续自动跳过 3 次后停手，防队列全是屏蔽曲死循环；非屏蔽曲重置计数", async () => {
  const { host, tk } = await boot();
  for (const id of ["1", "2", "3", "4", "5"]) {
    await host._test.clickMenu(MENU.blockTrack, makeTrack({ id: id, source: "netease" }));
  }
  const baseNext = host._test.calls.next.length;

  assert.equal(tk.blacklist.onTrackChange(makeTrack({ id: "1" })).skipped, true);
  assert.equal(tk.blacklist.onTrackChange(makeTrack({ id: "2" })).skipped, true);
  assert.equal(tk.blacklist.onTrackChange(makeTrack({ id: "3" })).skipped, true);
  assert.equal(host._test.calls.next.length, baseNext + 3);
  assert.equal(tk.blacklist.onTrackChange(makeTrack({ id: "4" })).skipped, false, "连续 3 次后停手");
  assert.equal(host._test.calls.next.length, baseNext + 3);

  // 非屏蔽曲重置连续跳过计数；新的屏蔽曲允许再自动跳一次
  assert.equal(tk.blacklist.onTrackChange(makeTrack({ id: "999" })).skipped, false);
  assert.equal(tk.blacklist.onTrackChange(makeTrack({ id: "5" })).skipped, true);
  assert.equal(host._test.calls.next.length, baseNext + 4);
});

test("屏蔽歌曲：index 的 trackChange 统一转发——屏蔽曲跳过时不触发漫游补队", async () => {
  const { host, tk } = await boot();
  tk.roam.start();
  await tick();
  await tk.roam.onMenuClick(MENU.similarRoam, makeTrack()); // 开启漫游
  const blocked = makeTrack({ id: "555", source: "netease" });
  await host._test.clickMenu(MENU.blockTrack, blocked);
  host._test.setGetQueueResult({ tracks: [], total: 1, currentIndex: 0, offset: 0 });
  const baseNext = host._test.calls.next.length;

  host._test.emitPlayer("trackChange", { track: blocked });
  await tick();
  assert.equal(host._test.calls.next.length, baseNext + 1, "屏蔽模块自动跳过一次");
  assert.equal(host._test.calls.request.length, 0, "被屏蔽曲目不应发起相似歌曲请求");
  assert.equal(host._test.calls.addToQueue.length, 0);
  assert.equal(host._test.calls.notify[host._test.calls.notify.length - 1], "已跳过不喜欢的歌");
});
