"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const track = require("../src/core/track");
const text = require("../src/core/text");
const { createToolkit } = require("../src/index");
const { MENU, SETTING, PLATFORM_URL } = require("../src/core/constants");

test("core/track: 格式化歌名与歌手", () => {
  const t = makeTrack({ artists: [{ name: "A" }, { name: "B" }, { name: "" }] });
  assert.equal(track.artistsText(t), "A / B");
  assert.equal(track.titleArtistsText(t), "晴天 - A / B");
  assert.equal(track.titleArtistsText({ title: "X" }), "X");
  assert.equal(track.titleArtistsText(null), "");
  assert.equal(track.msToMinutes(59999), 1);
  assert.equal(track.msToMinutes(0), 0);
});

test("core/track: 平台页面链接", () => {
  assert.equal(track.platformUrl(makeTrack({ source: "netease", id: 123 })), PLATFORM_URL.netease.replace("{id}", "123"));
  assert.equal(track.platformUrl(makeTrack({ source: "qqmusic", id: "abc" })), "https://y.qq.com/n/ryqq/songDetail/abc");
  assert.equal(track.platformUrl(makeTrack({ source: "kugou", id: "H" })), "https://www.kugou.com/song/#hash=H");
  assert.equal(track.platformUrl(makeTrack({ source: "local" })), null);
  assert.equal(track.platformUrl({ id: "1", source: "netease" }), "https://music.163.com/song?id=1");
  assert.equal(track.isBuiltInOnline(makeTrack()), true);
  assert.equal(track.isBuiltInOnline(makeTrack({ source: "streaming" })), false);
});

test("core/text: 关键词拆分与归一化", () => {
  assert.deepEqual(text.splitKeyword("晴天 周杰伦"), { title: "晴天 周杰伦", artist: "" });
  assert.deepEqual(text.splitKeyword("晴天 - 周杰伦"), { title: "晴天", artist: "周杰伦" });
  assert.deepEqual(text.splitKeyword("晴天  周杰伦"), { title: "晴天", artist: "周杰伦" });
  assert.equal(text.normalize("Hello (Live) - World!"), "hello world");
  assert.equal(text.relevance("晴天", "周杰伦", "晴天", "周杰伦", true), 9);
  assert.equal(text.relevance("晴天", "周杰伦", "晴天", "周杰伦", false), 8);
  assert.ok(text.relevance("晴天 (Live)", "周杰伦", "晴天", "周杰伦", true) > text.relevance("夜曲", "周杰伦", "晴天", "周杰伦", true));
});

test("歌曲菜单：注册并复制歌名 / 歌手 / 歌名-歌手，打开平台页面", async () => {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  const reg = host._test.registrations[0];
  const ids = reg.menus.map((m) => m.id);
  assert.ok(ids.includes(MENU.copyTitle) && ids.includes(MENU.openPlatform));

  const t = makeTrack();
  assert.deepEqual(await host._test.clickMenu(MENU.copyTitle, t), { copyText: "晴天", toast: "已复制歌名" });
  assert.deepEqual(await host._test.clickMenu(MENU.copyArtists, t), { copyText: "周杰伦", toast: "已复制歌手" });
  assert.equal((await host._test.clickMenu(MENU.copyTitleArtists, t)).copyText, "晴天 - 周杰伦");
  assert.deepEqual(await host._test.clickMenu(MENU.openPlatform, t), { openUrl: "https://music.163.com/song?id=123" });
  const local = makeTrack({ source: "local", id: "x" });
  assert.equal((await host._test.clickMenu(MENU.openPlatform, local)).toast.includes("无法打开"), true);
  // 未知菜单返回空对象
  assert.deepEqual(await host._test.clickMenu("nope", t), {});
});

test("歌曲菜单：关闭开关后菜单不再注册", async () => {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  host._test.changeSetting(SETTING.menuEnabled, false);
  const last = host._test.registrations[host._test.registrations.length - 1];
  assert.equal(last.menus.some((m) => m.id === MENU.copyTitle), false);
  assert.equal(last.menus.some((m) => m.id === MENU.copyHistory), true);
});

test("注册：清单中的设置默认值写入宿主，权限事件与控制标记正确", () => {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  const reg = host._test.registrations[0];
  assert.equal(reg.controls, true);
  assert.deepEqual(reg.events, ["trackChange", "playStateChange"]);
  assert.ok(reg.settings.find((s) => s.key === SETTING.sleepEnabled).default === false);
  assert.ok(reg.settings.find((s) => s.key === SETTING.menuEnabled).default === true);
  assert.ok(Object.keys(reg.sources).includes("toolkit-lyric"));
  assert.ok(Object.keys(reg.sources).includes("toolkit-cover"));
  assert.equal(host._test.settings.get(SETTING.sleepMinutes), 30);
});
