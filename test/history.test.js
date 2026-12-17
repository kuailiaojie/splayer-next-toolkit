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

test("播放历史：trackChange 记录曲目，去重置顶，并按上限截断", async () => {
  const { host, t } = boot();
  host._test.changeSetting(SETTING.historyLimit, 3);
  await t.emitPlayer("playStateChange", { state: "playing", position: 0 });
  await t.emitPlayer("trackChange", { track: makeTrack({ id: "1", title: "A" }) });
  await new Promise((r) => setTimeout(r, 0));
  await t.emitPlayer("trackChange", { track: makeTrack({ id: "2", title: "B" }) });
  await new Promise((r) => setTimeout(r, 0));
  await t.emitPlayer("trackChange", { track: makeTrack({ id: "3", title: "C" }) });
  await new Promise((r) => setTimeout(r, 0));
  await t.emitPlayer("trackChange", { track: makeTrack({ id: "1", title: "A" }) });
  await new Promise((r) => setTimeout(r, 0));
  const list = await host.storage.get(STORAGE.history);
  assert.deepEqual(list.map((e) => e.id), ["1", "3", "2"], "最新在前，重复的置顶，超过上限截断");
  assert.equal(list[0].artists[0], "周杰伦");
  assert.equal(list[0].album, "叶惠美");
});

test("播放历史：同一曲目 10 秒内重复触发不重复记录，之后再次播放只置顶不重复", async () => {
  const { host } = boot();
  const tk2 = createToolkit({ splayer: host, clock: host._test });
  tk2.start();
  const first = await tk2.history.record(makeTrack({ id: "9" }), 1000);
  const dup = await tk2.history.record(makeTrack({ id: "9" }), 5000);
  const later = await tk2.history.record(makeTrack({ id: "9" }), 20000);
  assert.ok(first && dup === null && later, "10 秒内重复返回 null，之后返回新记录");
  assert.equal((await host.storage.get(STORAGE.history)).length, 1, "同一曲目只保留一条");
  assert.equal((await host.storage.get(STORAGE.history))[0].playedAt, 20000);
});

test("播放记录：菜单收起 1 条，展开后复制 / 清空 / 收起，操作后自动收起", async () => {
  const { host, tk, t } = boot();
  assert.deepEqual(tk.history.menus().map((m) => m.label), ["最近播放 ▸"]);
  await t.playTrack(makeTrack({ id: "1", title: "A" }));
  const open = await t.clickMenu(MENU.historyMore);
  assert.equal(open.toast, "请选择操作");
  assert.deepEqual(tk.history.menus().map((m) => m.label), ["复制最近 50 首", "清空记录", "◂ 收起"]);

  const res = await t.clickMenu(MENU.copyHistory);
  assert.equal(res.copyText, "01. A - 周杰伦（叶惠美）");
  assert.equal(res.toast, "已复制最近播放记录");
  assert.deepEqual(tk.history.menus().map((m) => m.label), ["最近播放 ▸"], "复制后自动收起");

  await t.clickMenu(MENU.historyMore);
  const cleared = await t.clickMenu(MENU.clearHistory);
  assert.equal(cleared.toast, "已清空播放记录");
  assert.equal(await host.storage.get(STORAGE.history), null);
  assert.deepEqual(tk.history.menus().map((m) => m.label), ["最近播放 ▸"], "清空后自动收起");

  await t.clickMenu(MENU.historyMore);
  await t.clickMenu(MENU.clearHistory);
  await t.clickMenu(MENU.historyMore);
  const res2 = await t.clickMenu(MENU.copyHistory);
  assert.equal(res2.copyText, "暂无播放记录");

  await t.clickMenu(MENU.historyMore);
  const closed = await t.clickMenu(MENU.historyCollapse);
  assert.equal(closed.toast, "已收起");
  assert.deepEqual(tk.history.menus().map((m) => m.label), ["最近播放 ▸"]);
});

test("播放历史：关闭开关后不再记录", async () => {
  const { host, t } = boot();
  host._test.changeSetting(SETTING.historyEnabled, false);
  await t.emitPlayer("trackChange", { track: makeTrack({ id: "1" }) });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(await host.storage.get(STORAGE.history), null);
});

test("播放历史：插件就绪时的初始快照不算播放，之后的真实切歌才记录", async () => {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  host._test.prime(makeTrack({ id: "current", title: "当前曲目" }), "playing");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(await host.storage.get(STORAGE.history), null, "初始快照不应记录");
  // 真实播放时 trackChange 可能先于 playStateChange 到达：首个真实切歌仍应记录
  host._test.emitPlayer("trackChange", { track: makeTrack({ id: "first", title: "首曲" }) });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual((await host.storage.get(STORAGE.history)).map((e) => e.id), ["first"]);
  host._test.emitPlayer("trackChange", { track: makeTrack({ id: "second", title: "次曲" }) });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual((await host.storage.get(STORAGE.history)).map((e) => e.id), ["second", "first"]);
});

test("播放历史：切菜单开关触发重新注册后宿主补发的快照不重复记录", async () => {
  const { host, t } = boot();
  await t.playTrack(makeTrack({ id: "1", title: "A" }));
  const stored = await host.storage.get(STORAGE.history);
  assert.equal(stored.length, 1);
  const firstTs = stored[0].playedAt;
  host._test.changeSetting(SETTING.sleepMenuEnabled, false);
  t.prime(makeTrack({ id: "1", title: "A" }), "playing"); // 重新注册后的当前曲目快照
  await new Promise((r) => setTimeout(r, 0));
  const after = await host.storage.get(STORAGE.history);
  assert.equal(after.length, 1);
  assert.equal(after[0].playedAt, firstTs, "快照不应刷新播放时间");
  // 快照之后真正的切歌仍会记录
  await t.playTrack(makeTrack({ id: "2", title: "B" }));
  assert.deepEqual((await host.storage.get(STORAGE.history)).map((e) => e.id), ["2", "1"]);
});

test("播放历史：无 track 的 trackChange 被忽略", async () => {
  const { host, t } = boot();
  await t.emitPlayer("playStateChange", { state: "playing", position: 0 });
  await t.emitPlayer("trackChange", { track: null });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(await host.storage.get(STORAGE.history), null);
});
