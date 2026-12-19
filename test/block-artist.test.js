"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const { createToolkit } = require("../src/index");
const { MENU, PLUGIN_ID } = require("../src/core/constants");
const { BLOCKED_ARTISTS_KEY, normalizeArtistName, trackArtistNames } = require("../src/features/block-artist");

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function boot() {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  await tick();
  return { host, tk };
}

function artistTrack(id, names, overrides) {
  return makeTrack(Object.assign({
    id: String(id),
    source: "netease",
    artists: names.map(function (name, index) {
      return { id: String(index + 1), name: name };
    }),
  }, overrides || {}));
}

function simiSong(id, artistNames, overrides) {
  return Object.assign({
    id: id,
    name: "相似" + id,
    duration: 200000,
    artists: artistNames.map(function (name, index) {
      return { id: index + 1, name: name };
    }),
    album: { id: 10, name: "专辑", picUrl: "https://p1.music.126.net/a.jpg" },
    fee: 0,
    mark: 0,
    alia: [],
  }, overrides || {});
}

function simiResponse(songs) {
  return { status: 200, headers: {}, body: { code: 200, songs: songs } };
}

function hotResponse(hotSongs) {
  return { ok: true, status: 200, body: { code: 200, hotSongs: hotSongs, more: false } };
}

test("屏蔽歌手：菜单项 id / 固定 label / 不设 sources，排在第 9 项（共 10 项）；非目标菜单返回 null", async () => {
  const { tk } = await boot();
  assert.equal(MENU.blockArtist, "blockArtist");
  assert.deepEqual(tk.blockArtist.menus(), [{ id: MENU.blockArtist, label: "屏蔽这位歌手" }]);
  const menu = tk.blockArtist.menus()[0];
  assert.equal(menu.sources, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(menu, "sources"), false);
  const all = tk.buildMenus();
  assert.equal(all.length, 10);
  assert.deepEqual(all[8], { id: MENU.blockArtist, label: "屏蔽这位歌手" });
  assert.deepEqual(all[9], { id: MENU.clearBlocked, label: "清空屏蔽名单" });
  assert.deepEqual(all.map((m) => m.label), [
    "复制热门评论",
    "相似歌曲",
    "屏蔽这首歌",
    "开启相似漫游",
    "复制队列歌单",
    "歌手热门歌曲",
    "电台最新节目",
    "开启播完停止",
    "屏蔽这位歌手",
    "清空屏蔽名单",
  ]);
  assert.equal(await tk.blockArtist.onMenuClick("otherMenu", makeTrack()), null);
});

test("屏蔽歌手：歌手名归一化与曲目歌手提取（NFKC / 空白压缩 / 大小写 / 去重）", () => {
  assert.equal(normalizeArtistName("  Taylor   Swift "), "taylor swift");
  assert.equal(normalizeArtistName("Ｔａｙｌｏｒ\u200b Swift"), "taylor swift");
  assert.equal(normalizeArtistName(null), "");
  assert.equal(normalizeArtistName("   "), "");
  assert.deepEqual(trackArtistNames(artistTrack(1, [" 周杰伦 ", "周杰伦", "", "  "])), ["周杰伦"]);
  assert.deepEqual(trackArtistNames({ artists: [{ name: "A" }, "B", null, { name: "a" }] }), ["a", "b"]);
  assert.deepEqual(trackArtistNames(null), []);
  assert.deepEqual(trackArtistNames({}), []);
});

test("屏蔽歌手：storage 预置名单归一化去重后生效（兼容旧格式/大小写/空白）", async () => {
  const host = createFakeHost();
  host._test.setStorage(BLOCKED_ARTISTS_KEY, ["  Taylor   Swift ", "taylor swift", "Artist Beta", "", 123]);
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  await tick();
  assert.equal(tk.blockArtist.isBlocked(artistTrack(1, ["TAYLOR swift"])), true);
  assert.equal(tk.blockArtist.isBlocked(artistTrack(2, ["artist beta"])), true);
  assert.equal(tk.blockArtist.isBlocked(artistTrack(3, ["Artist Gamma"])), false);
  assert.equal(tk.blockArtist.isBlocked(null), false);
  assert.deepEqual(tk.blockArtist.blockedArtists().slice().sort(), ["artist beta", "taylor swift"].sort());
});

test("屏蔽歌手：storage 名单为空 / 损坏时优雅降级，不抛错", async () => {
  for (const value of [null, [], "not-an-array", { foo: 1 }]) {
    const host = createFakeHost();
    if (value !== null) host._test.setStorage(BLOCKED_ARTISTS_KEY, value);
    const tk = createToolkit({ splayer: host, clock: host._test });
    tk.start();
    await tick();
    assert.deepEqual(tk.blockArtist.blockedArtists(), []);
    assert.equal(tk.blockArtist.isBlocked(artistTrack(1, ["周杰伦"])), false);
  }
  const host = createFakeHost();
  host.storage.get = async function () { throw new Error("storage broken"); };
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  await tick();
  assert.deepEqual(tk.blockArtist.blockedArtists(), []);
  const blockWarnings = host._test.log.warn.filter((args) => String(args[0]).includes("block artist"));
  assert.equal(blockWarnings.length, 1);
  assert.match(String(blockWarnings[0][0]), /block artist/);
});

test("屏蔽歌手：点击切换屏蔽 / 取消屏蔽，写入 blockedArtists 并去重，不影响 blocked", async () => {
  const { host, tk } = await boot();
  const track = artistTrack(100, [" 周杰伦 "]);

  const added = await host._test.clickMenu(MENU.blockArtist, track);
  assert.deepEqual(added, { toast: "已屏蔽该歌手" });
  assert.equal(tk.blockArtist.isBlocked(track), true);
  assert.deepEqual(await host.storage.get(BLOCKED_ARTISTS_KEY), ["周杰伦"]);
  assert.equal(await host.storage.get("blocked"), null, "不写入既有屏蔽歌曲键");
  assert.equal(host._test.calls.next.length, 0);

  // 再次点击（另一首同歌手歌曲，大小写/空白不同）→ 取消屏蔽
  const removed = await host._test.clickMenu(MENU.blockArtist, artistTrack(101, ["周杰伦"]));
  assert.deepEqual(removed, { toast: "已取消屏蔽" });
  assert.equal(tk.blockArtist.isBlocked(track), false);
  assert.deepEqual(await host.storage.get(BLOCKED_ARTISTS_KEY), []);
  assert.equal(host._test.calls.next.length, 0);
});

test("屏蔽歌手：多歌手曲目全部加入；部分已屏蔽时补齐，全部已屏蔽时取消该曲全部歌手", async () => {
  const { host, tk } = await boot();
  await host._test.clickMenu(MENU.blockArtist, artistTrack(1, ["甲"]));
  assert.deepEqual(await host.storage.get(BLOCKED_ARTISTS_KEY), ["甲"]);

  const partial = await host._test.clickMenu(MENU.blockArtist, artistTrack(2, ["甲", "乙"]));
  assert.deepEqual(partial, { toast: "已屏蔽该歌手" });
  assert.deepEqual((await host.storage.get(BLOCKED_ARTISTS_KEY)).slice().sort(), ["乙", "甲"].sort());
  assert.equal(tk.blockArtist.isBlocked(artistTrack(3, ["乙"])), true);
  assert.equal(tk.blockArtist.isBlocked(artistTrack(4, ["甲", "乙"])), true);

  const removed = await host._test.clickMenu(MENU.blockArtist, artistTrack(5, ["甲", "乙"]));
  assert.deepEqual(removed, { toast: "已取消屏蔽" });
  assert.deepEqual(await host.storage.get(BLOCKED_ARTISTS_KEY), []);
});

test("屏蔽歌手：当前曲没有歌手名 / 空曲目时优雅提示，不写 storage", async () => {
  const { host, tk } = await boot();
  const badTracks = [
    null,
    {},
    makeTrack({ artists: [] }),
    makeTrack({ artists: undefined }),
    makeTrack({ artists: [{ name: "" }, { name: "   " }, null] }),
  ];
  for (const track of badTracks) {
    const res = await tk.blockArtist.onMenuClick(MENU.blockArtist, track);
    assert.deepEqual(res, { toast: "这首歌没有歌手名" });
  }
  assert.equal(await host.storage.get(BLOCKED_ARTISTS_KEY), null);
});

test("屏蔽歌手：屏蔽当前正在播放歌曲的歌手时立即 next，toast 仍为已屏蔽该歌手", async () => {
  const { host } = await boot();
  const current = artistTrack(777, ["周杰伦"]);
  host._test.setGetNowPlayingResult({ track: current });
  const res = await host._test.clickMenu(MENU.blockArtist, artistTrack(777, ["周杰伦"]));
  assert.deepEqual(res, { toast: "已屏蔽该歌手" });
  assert.equal(host._test.calls.next.length, 1);
  assert.deepEqual(await host.storage.get(BLOCKED_ARTISTS_KEY), ["周杰伦"]);
});

test("屏蔽歌手：getNowPlaying 失败时仅提示已屏蔽，不切歌且记一次告警", async () => {
  const { host } = await boot();
  host._test.setGetNowPlayingResult(new Error("no window"));
  const res = await host._test.clickMenu(MENU.blockArtist, artistTrack(124, ["甲"]));
  assert.deepEqual(res, { toast: "已屏蔽该歌手" });
  assert.equal(host._test.calls.next.length, 0);
  assert.equal(host._test.log.warn.length, 1);
  assert.match(String(host._test.log.warn[0][0]), /block artist/);
});

test("屏蔽歌手：切歌遇到屏蔽歌手自动跳过并提醒，同曲每会话只自动跳一次", async () => {
  const { host, tk } = await boot();
  const track = artistTrack(123, ["周杰伦"]);
  await host._test.clickMenu(MENU.blockArtist, track);
  const baseNext = host._test.calls.next.length;

  assert.deepEqual(tk.blockArtist.onTrackChange(track), { skipped: true });
  assert.equal(host._test.calls.next.length, baseNext + 1);
  assert.equal(host._test.calls.notify[host._test.calls.notify.length - 1], "已跳过该歌手的歌");

  // 同一首第二次（用户手动重新播放）→ 尊重用户，不再自动跳
  assert.deepEqual(tk.blockArtist.onTrackChange(track), { skipped: false });
  assert.equal(host._test.calls.next.length, baseNext + 1);

  // 同歌手另一首歌首次仍可自动跳一次
  assert.deepEqual(tk.blockArtist.onTrackChange(artistTrack(124, ["周杰伦"])), { skipped: true });
  assert.equal(host._test.calls.next.length, baseNext + 2);

  // 非屏蔽曲重置连续跳过计数
  assert.deepEqual(tk.blockArtist.onTrackChange(artistTrack(999, ["其他歌手"])), { skipped: false });
  assert.deepEqual(tk.blockArtist.onTrackChange(null), { skipped: false });
});

test("屏蔽歌手：连续自动跳过 3 次后停手，非屏蔽歌手曲目重置计数", async () => {
  const { host, tk } = await boot();
  for (const id of ["1", "2", "3", "4", "5"]) {
    await host._test.clickMenu(MENU.blockArtist, artistTrack(id, ["屏蔽歌手"]));
  }
  const baseNext = host._test.calls.next.length;

  assert.equal(tk.blockArtist.onTrackChange(artistTrack(1, ["屏蔽歌手"])).skipped, true);
  assert.equal(tk.blockArtist.onTrackChange(artistTrack(2, ["屏蔽歌手"])).skipped, true);
  assert.equal(tk.blockArtist.onTrackChange(artistTrack(3, ["屏蔽歌手"])).skipped, true);
  assert.equal(host._test.calls.next.length, baseNext + 3);
  assert.equal(tk.blockArtist.onTrackChange(artistTrack(4, ["屏蔽歌手"])).skipped, false, "连续 3 次后停手");
  assert.equal(host._test.calls.next.length, baseNext + 3);

  assert.equal(tk.blockArtist.onTrackChange(artistTrack(99, ["其他歌手"])).skipped, false);
  assert.equal(tk.blockArtist.onTrackChange(artistTrack(5, ["屏蔽歌手"])).skipped, true);
  assert.equal(host._test.calls.next.length, baseNext + 4);
});

test("屏蔽歌手：index 的 trackChange 转发——屏蔽歌手自动跳过时不触发漫游补队", async () => {
  const { host, tk } = await boot();
  await host._test.clickMenu(MENU.similarRoam, makeTrack()); // 开启漫游
  await host._test.clickMenu(MENU.blockArtist, artistTrack(555, ["屏蔽歌手"]));
  host._test.setGetQueueResult({ tracks: [], total: 1, currentIndex: 0, offset: 0 });
  host._test.responses.push(simiResponse([simiSong(9001, ["其他歌手"])]));
  const baseNext = host._test.calls.next.length;

  host._test.emitPlayer("trackChange", { track: artistTrack(555, ["屏蔽歌手"]) });
  await tick();
  await tick();
  assert.equal(host._test.calls.next.length, baseNext + 1, "屏蔽歌手模块自动跳过一次");
  assert.equal(host._test.calls.request.length, 0, "被屏蔽歌手曲目不应发起相似歌曲请求");
  assert.equal(host._test.calls.addToQueue.length, 0);
  assert.equal(host._test.calls.notify[host._test.calls.notify.length - 1], "已跳过该歌手的歌");
});

test("屏蔽歌手：相似歌曲入队避开被屏蔽歌手的曲目并更新实际数量", async () => {
  const { host } = await boot();
  await host._test.clickMenu(MENU.blockArtist, artistTrack(9999, ["屏蔽歌手"]));
  const songs = [];
  for (let i = 1001; i <= 1020; i++) {
    songs.push(simiSong(i, i === 1002 || i === 1010 ? ["屏蔽歌手"] : ["其他歌手"]));
  }
  host._test.responses.push(simiResponse(songs));

  const res = await host._test.clickMenu(MENU.similarSongs, artistTrack(9999, ["屏蔽歌手"]));
  assert.deepEqual(res, { toast: "已加入 18 首相似歌曲" });
  assert.equal(host._test.calls.addToQueue.length, 1);
  const ids = host._test.calls.addToQueue[0].tracks.map((t) => t.id);
  assert.equal(ids.length, 18);
  assert.equal(ids.includes("1002"), false);
  assert.equal(ids.includes("1010"), false);
  assert.equal(ids.includes("1001"), true);
});

test("屏蔽歌手：相似歌曲结果全是被屏蔽歌手时提示没找到且不入队", async () => {
  const { host } = await boot();
  await host._test.clickMenu(MENU.blockArtist, artistTrack(9999, ["屏蔽歌手"]));
  const songs = [];
  for (let i = 1; i <= 20; i++) songs.push(simiSong(i, ["屏蔽歌手"]));
  host._test.responses.push(simiResponse(songs));

  const res = await host._test.clickMenu(MENU.similarSongs, artistTrack(9999, ["屏蔽歌手"]));
  assert.deepEqual(res, { toast: "没找到相似歌曲" });
  assert.equal(host._test.calls.addToQueue.length, 0);
});

test("屏蔽歌手：相似漫游补队避开被屏蔽歌手的曲目（保留屏蔽歌曲过滤）", async () => {
  const { host, tk } = await boot();
  await host._test.clickMenu(MENU.similarRoam, makeTrack()); // 开启漫游
  await host._test.clickMenu(MENU.blockArtist, artistTrack(1, ["屏蔽歌手"]));
  host._test.setGetQueueResult((options) => {
    if (options.limit === 1) return { tracks: [], total: 10, currentIndex: 5, offset: 0 };
    return { tracks: [makeTrack({ id: "1003", source: "netease" })], total: 10, currentIndex: 5, offset: 0 };
  });
  const songs = [];
  for (let i = 1001; i <= 1020; i++) {
    songs.push(simiSong(i, i === 1001 || i === 1005 ? ["屏蔽歌手"] : ["其他歌手"]));
  }
  host._test.responses.push(simiResponse(songs));

  const res = await tk.roam.onTrackChange(artistTrack(9999, ["其他歌手"]));
  assert.deepEqual(res, { queued: 17, skipped: false });
  const ids = host._test.calls.addToQueue[0].tracks.map((t) => t.id);
  assert.equal(ids.length, 17);
  assert.equal(ids.includes("1001"), false);
  assert.equal(ids.includes("1003"), false, "队列已有仍被过滤");
  assert.equal(ids.includes("1005"), false);
  assert.equal(ids.includes("1002"), true);
});

test("屏蔽歌手：歌手热门歌曲避开被屏蔽歌手的曲目并按实际数量提示", async () => {
  const { host } = await boot();
  await host._test.clickMenu(MENU.blockArtist, artistTrack(9999, ["屏蔽歌手"]));
  host._test.apiResponses.push(hotResponse([
    simiSong(101, ["屏蔽歌手"]),
    simiSong(102, ["其他歌手"]),
    simiSong(103, ["其他歌手"]),
    simiSong(9999, ["其他歌手"]),
  ]));

  const res = await host._test.clickMenu(MENU.artistHot, artistTrack(9999, ["其他歌手"]));
  assert.deepEqual(res, { toast: "已加入 2 首热门歌曲" });
  assert.deepEqual(host._test.calls.addToQueue[0].tracks.map((t) => t.id), ["102", "103"]);
});

test("屏蔽歌手：歌手热门歌曲全被过滤时提示没找到且不入队", async () => {
  const { host } = await boot();
  await host._test.clickMenu(MENU.blockArtist, artistTrack(9999, ["屏蔽歌手"]));
  host._test.apiResponses.push(hotResponse([
    simiSong(101, ["屏蔽歌手"]),
    simiSong(102, ["屏蔽歌手"]),
  ]));

  const res = await host._test.clickMenu(MENU.artistHot, artistTrack(9999, ["其他歌手"]));
  assert.deepEqual(res, { toast: "没找到热门歌曲" });
  assert.equal(host._test.calls.addToQueue.length, 0);
});

test("屏蔽歌手：电台最新节目入队避开被屏蔽歌手的曲目", async () => {
  const { host } = await boot();
  await host._test.clickMenu(MENU.blockArtist, artistTrack(1, ["主播甲"]));

  const programs = [
    {
      id: 1,
      name: "第一期",
      duration: 1000,
      radio: { id: 11, name: "电台11" },
      dj: { nickname: "主播甲" },
      mainSong: { id: 2001, name: "第一期", artists: [{ id: 1, name: "主播甲" }] },
    },
    {
      id: 2,
      name: "第二期",
      duration: 1000,
      radio: { id: 11, name: "电台11" },
      dj: { nickname: "主播乙" },
      mainSong: { id: 2002, name: "第二期", artists: [{ id: 2, name: "主播乙" }] },
    },
    {
      id: 3,
      name: "第三期",
      duration: 1000,
      radio: { id: 11, name: "电台11" },
      dj: { nickname: "主播乙" },
      mainSong: { id: 2003, name: "第三期", artists: [{ id: 2, name: "主播乙" }] },
    },
  ];
  host._test.setRequestHandler(async function () {
    return { status: 200, headers: {}, body: { code: 200, programs: programs } };
  });

  const pluginTrack = makeTrack({
    id: "9999",
    source: "plugin",
    title: "当前节目",
    plugin: {
      pluginId: PLUGIN_ID,
      source: "toolkit-podcast",
      musicInfo: { id: "9999", radioId: "11" },
    },
  });
  const res = await host._test.clickMenu(MENU.podcastLatest, pluginTrack);
  assert.deepEqual(res, { toast: "已加入 2 期节目" });
  assert.deepEqual(host._test.calls.addToQueue[0].tracks.map((t) => t.id), ["2002", "2003"]);
});

test("屏蔽歌手：不改动既有屏蔽歌曲 storage 键与行为", async () => {
  const { host, tk } = await boot();
  const song = makeTrack({ id: "123", source: "netease" });
  await host._test.clickMenu(MENU.blockTrack, song);
  assert.deepEqual(await host.storage.get("blocked"), ["netease:123"]);
  assert.equal(await host.storage.get(BLOCKED_ARTISTS_KEY), null);
  assert.equal(tk.blacklist.isBlocked(song), true);

  await host._test.clickMenu(MENU.blockArtist, artistTrack(456, ["周杰伦"]));
  assert.deepEqual(await host.storage.get("blocked"), ["netease:123"]);
  assert.deepEqual(await host.storage.get(BLOCKED_ARTISTS_KEY), ["周杰伦"]);
  assert.equal(tk.blacklist.isBlocked(song), true);
  assert.equal(tk.blockArtist.isBlocked(artistTrack(456, ["周杰伦"])), true);
});
