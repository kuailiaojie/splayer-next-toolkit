"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const { createToolkit } = require("../src/index");
const { MENU } = require("../src/core/constants");
const { mapSongToTrack } = require("../src/features/similar-songs");
const { pickArtistId, MAX_TRACKS } = require("../src/features/artist-hot");

function song(id, overrides) {
  return Object.assign(
    {
      id: id,
      name: "热门" + id,
      duration: 200000,
      artists: [{ id: 1, name: "歌手甲" }],
      album: { id: 10, name: "专辑", picUrl: "https://p1.music.126.net/a.jpg" },
      fee: 0,
      mark: 0,
      alia: [],
    },
    overrides || {},
  );
}

function hotResponse(hotSongs) {
  return { ok: true, status: 200, body: { code: 200, hotSongs: hotSongs, more: false } };
}

function songsRange(start, count) {
  const list = [];
  for (let i = 0; i < count; i++) list.push(song(start + i));
  return list;
}

function boot() {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host });
  tk.start();
  return { host, tk };
}

function neteaseTrack(id, artists, overrides) {
  return makeTrack(Object.assign({ id: String(id), source: "netease", artists: artists || [{ id: "1", name: "歌手甲" }] }, overrides || {}));
}

test("歌手热门歌曲：菜单项 id/label/sources 正确且排在菜单第 6 项", () => {
  const { tk } = boot();
  assert.equal(MENU.artistHot, "artistHot");
  assert.deepEqual(tk.artistHot.menus(), [{
    id: MENU.artistHot,
    label: "歌手热门歌曲",
    sources: ["netease"],
  }]);
  const all = tk.buildMenus();
  assert.equal(all.length, 10);
  assert.deepEqual(all[5], { id: MENU.artistHot, label: "歌手热门歌曲", sources: ["netease"] });
  assert.deepEqual(all[6], { id: MENU.podcastLatest, label: "电台最新节目", sources: ["plugin"] });
  assert.deepEqual(all[7], { id: MENU.stopAfterQueue, label: "开启播完停止" });
  assert.deepEqual(all[8], { id: MENU.blockArtist, label: "屏蔽这位歌手" });
  assert.deepEqual(all[9], { id: MENU.clearBlocked, label: "清空屏蔽名单" });
  assert.deepEqual(all.map((m) => m.label), ["复制热门评论", "相似歌曲", "屏蔽这首歌", "开启相似漫游", "复制队列歌单", "歌手热门歌曲", "电台最新节目", "开启播完停止", "屏蔽这位歌手", "清空屏蔽名单"]);
  assert.equal(all[5].sources.length, 1, "仅网易云曲目显示");
});

test("歌手热门歌曲：hotSongs 映射为 Track（复用 mapSongToTrack，封面尺寸/explicit/别名/歌手 id）", async () => {
  const { host } = boot();
  const pic = "https://p1.music.126.net/a.jpg";
  const complex = {
    id: 42,
    name: "夜曲",
    duration: "123456",
    artists: [{ id: 7, name: "甲" }, { id: null, name: "乙" }],
    album: { id: 8, name: "专辑名", picUrl: pic },
    fee: 1,
    mark: 1 << 20,
    alia: ["", "   ", "第一别名", "第二别名"],
  };
  const simple = {
    id: "43",
    name: "晴天",
    duration: 0,
    artists: [],
    album: { id: 9, name: "叶惠美", picUrl: pic + "?param=500y500" },
    mark: 1 << 19,
    alias: ["别名一"],
  };
  host._test.apiResponses.push(hotResponse([complex, simple]));

  const res = await host._test.clickMenu(
    MENU.artistHot,
    neteaseTrack(9999, [{ name: "无 id" }, { id: 7, name: "甲" }, { id: 8, name: "乙" }]),
  );
  assert.deepEqual(res, { toast: "已加入 2 首热门歌曲" });
  assert.equal(host._test.calls.api.length, 1);
  assert.deepEqual(host._test.calls.api[0], { platform: "netease", name: "artists", params: { id: "7" } });
  assert.equal(host._test.calls.addToQueue.length, 1);
  assert.equal(host._test.calls.addToQueue[0].position, "next");
  const tracks = host._test.calls.addToQueue[0].tracks;
  assert.equal(tracks.length, 2);
  assert.deepEqual(tracks[0], mapSongToTrack(complex));
  assert.deepEqual(tracks[1], mapSongToTrack(simple));

  assert.equal(tracks[0].id, "42");
  assert.equal(tracks[0].source, "netease");
  assert.equal(tracks[0].title, "夜曲");
  assert.equal(tracks[0].comment, "第一别名");
  assert.deepEqual(tracks[0].artists, [
    { id: "7", name: "甲" },
    { id: undefined, name: "乙" },
  ]);
  assert.deepEqual(tracks[0].album, { id: "8", name: "专辑名", cover: pic + "?param=300y300" });
  assert.equal(tracks[0].cover, pic + "?param=300y300");
  assert.equal(tracks[0].coverOriginal, pic + "?param=1024y1024");
  assert.equal(tracks[0].duration, 123456);
  assert.equal(tracks[0].fee, 1);
  assert.equal(tracks[0].explicit, true);

  assert.equal(tracks[1].cover, pic + "?param=500y500");
  assert.equal(tracks[1].coverOriginal, pic + "?param=500y500");
  assert.equal(tracks[1].comment, "别名一");
  assert.equal(tracks[1].explicit, undefined);
  assert.equal(host._test.log.warn.length, 0);
});

test("歌手热门歌曲：取 hotSongs 前 20 首并剔除当前曲种子", async () => {
  const { host } = boot();
  host._test.apiResponses.push(hotResponse(songsRange(1, 25)));

  const res = await host._test.clickMenu(MENU.artistHot, neteaseTrack(5));
  assert.equal(MAX_TRACKS, 20);
  assert.deepEqual(res, { toast: "已加入 19 首热门歌曲" });
  const ids = host._test.calls.addToQueue[0].tracks.map((t) => t.id);
  assert.equal(ids.length, 19);
  assert.equal(ids.includes("5"), false, "应剔除当前曲自身");
  assert.equal(ids.includes("20"), true, "保留前 20 首内的最后一首");
  assert.equal(ids.includes("21"), false, "第 21 首起应被截断");
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(host._test.log.warn.length, 0);
});

test("歌手热门歌曲：先查队列去重，只提交 fresh 并用实际数量提示", async () => {
  const { host } = boot();
  host._test.apiResponses.push(hotResponse([song(1001), song(1002), song(1003), song(1004)]));
  host._test.setGetQueueResult({
    tracks: [makeTrack({ id: "1001" }), makeTrack({ id: "1003" })],
    total: 10,
    currentIndex: 0,
    offset: 0,
  });

  const res = await host._test.clickMenu(MENU.artistHot, neteaseTrack(9999));
  assert.deepEqual(res, { toast: "已加入 2 首热门歌曲" });
  assert.deepEqual(host._test.calls.getQueue, [{ limit: 100, offset: 0 }]);
  assert.equal(host._test.calls.addToQueue.length, 1);
  assert.equal(host._test.calls.addToQueue[0].position, "next");
  assert.deepEqual(host._test.calls.addToQueue[0].tracks.map((t) => t.id), ["1002", "1004"]);
  assert.equal(host._test.log.warn.length, 0);
});

test("歌手热门歌曲：全部已在队列时提示已在队列且不再调用 addToQueue", async () => {
  const { host } = boot();
  host._test.apiResponses.push(hotResponse([song(2001), song(2002), song(2003)]));
  host._test.setGetQueueResult({
    tracks: [makeTrack({ id: "2001" }), makeTrack({ id: "2002" }), makeTrack({ id: "2003" })],
    total: 3,
    currentIndex: 0,
    offset: 0,
  });

  const res = await host._test.clickMenu(MENU.artistHot, neteaseTrack(9999));
  assert.deepEqual(res, { toast: "热门歌曲已在队列" });
  assert.equal(host._test.calls.getQueue.length, 1);
  assert.equal(host._test.calls.addToQueue.length, 0);
  assert.equal(host._test.log.warn.length, 0);
});

test("歌手热门歌曲：getQueue 抛错时回退提交数（count > 0 与 count = 0）", async () => {
  {
    const { host } = boot();
    host._test.apiResponses.push(hotResponse([song(3001), song(3002), song(3003)]));
    host._test.setGetQueueResult(new Error("queue timeout"));
    host._test.setAddToQueueResult({ count: 7 });

    const res = await host._test.clickMenu(MENU.artistHot, neteaseTrack(9999));
    assert.deepEqual(res, { toast: "已加入 7 首热门歌曲" });
    assert.equal(host._test.calls.getQueue.length, 1);
    assert.equal(host._test.calls.addToQueue.length, 1);
    assert.equal(host._test.calls.addToQueue[0].position, "next");
    assert.equal(host._test.calls.addToQueue[0].tracks.length, 3);
    assert.equal(host._test.log.warn.length, 0, "回退成功不算失败");
  }
  {
    const { host } = boot();
    host._test.apiResponses.push(hotResponse([song(3101)]));
    host._test.setGetQueueResult(new Error("queue timeout"));
    host._test.setAddToQueueResult({ count: 0 });

    const res = await host._test.clickMenu(MENU.artistHot, neteaseTrack(9999));
    assert.deepEqual(res, { toast: "热门歌曲已在队列" });
    assert.equal(host._test.calls.addToQueue.length, 1);
    assert.equal(host._test.log.warn.length, 0);
  }
});

test("歌手热门歌曲：找不到歌手 / hotSongs 为空或非数组 / 接口失败 / 不支持来源 的提示", async () => {
  // 无歌手 id（含 artists 缺失、id 为空）
  {
    const { host } = boot();
    assert.equal(pickArtistId({ artists: [{ name: "甲" }] }), "");
    assert.equal(pickArtistId({ artists: [{ id: null }, { id: "" }, { id: 0, name: "零" }] }), "0");
    assert.equal(pickArtistId(null), "");
    for (const track of [
      neteaseTrack(1, []),
      neteaseTrack(1, [{ name: "甲" }]),
      neteaseTrack(1, [{ id: null }, { id: "" }]),
      makeTrack({ source: "netease", artists: undefined }),
    ]) {
      const res = await host._test.clickMenu(MENU.artistHot, track);
      assert.deepEqual(res, { toast: "没找到歌手" });
    }
    assert.equal(host._test.calls.api.length, 0);
    assert.equal(host._test.calls.addToQueue.length, 0);
    assert.equal(host._test.log.warn.length, 0);
  }

  // hotSongs 空 / 非数组
  for (const body of [{ hotSongs: [] }, { hotSongs: null }, {}, null]) {
    const { host } = boot();
    host._test.apiResponses.push({ ok: true, status: 200, body: body });
    const res = await host._test.clickMenu(MENU.artistHot, neteaseTrack(1));
    assert.deepEqual(res, { toast: "没找到热门歌曲" });
    assert.equal(host._test.calls.addToQueue.length, 0);
    assert.equal(host._test.log.warn.length, 0, "空结果不算请求失败");
  }

  // api.call 抛错
  {
    const { host } = boot();
    host._test.apiResponses.push(new Error("api timeout"));
    const res = await host._test.clickMenu(MENU.artistHot, neteaseTrack(1));
    assert.deepEqual(res, { toast: "获取热门歌曲失败" });
    assert.equal(host._test.calls.addToQueue.length, 0);
    assert.equal(host._test.log.warn.length, 1);
    assert.match(String(host._test.log.warn[0][0]), /artist hot/);
  }

  // api.call 返回 ok: false
  {
    const { host } = boot();
    host._test.apiResponses.push({ ok: false, error: "upstream failed" });
    const res = await host._test.clickMenu(MENU.artistHot, neteaseTrack(1));
    assert.deepEqual(res, { toast: "获取热门歌曲失败" });
    assert.equal(host._test.calls.addToQueue.length, 0);
    assert.equal(host._test.log.warn.length, 1);
    assert.match(String(host._test.log.warn[0][0]), /artist hot/);
  }

  // 非网易云曲目（防御性直调）
  {
    const { host, tk } = boot();
    for (const source of ["qqmusic", "kugou", "local", "streaming"]) {
      const res = await tk.artistHot.onMenuClick(MENU.artistHot, makeTrack({ source: source }));
      assert.deepEqual(res, { toast: "这首歌不支持" });
    }
    assert.deepEqual(await tk.artistHot.onMenuClick(MENU.artistHot, null), { toast: "这首歌不支持" });
    assert.equal(host._test.calls.api.length, 0);
    assert.equal(host._test.calls.addToQueue.length, 0);
    assert.equal(host._test.log.warn.length, 0);
  }

  // 非目标菜单返回 null / 经 index 返回 {}
  {
    const { host, tk } = boot();
    assert.equal(await tk.artistHot.onMenuClick("nope", neteaseTrack(1)), null);
    assert.equal(await tk.artistHot.onMenuClick(MENU.similarSongs, neteaseTrack(1)), null);
    assert.deepEqual(await host._test.clickMenu("nope", neteaseTrack(1)), {});
    assert.equal(host._test.calls.api.length, 0);
    assert.equal(host._test.log.warn.length, 0);
  }
});

test("歌手热门歌曲：入队阶段异常兜底为获取失败并只 warn 一次，不抛给宿主", async () => {
  const { host } = boot();
  host._test.apiResponses.push(hotResponse([song(4001), song(4002)]));
  host._test.setGetQueueResult({ tracks: [], total: 0, currentIndex: -1, offset: 0 });
  host._test.setAddToQueueResult(function () {
    throw new Error("enqueue failed");
  });

  const res = await host._test.clickMenu(MENU.artistHot, neteaseTrack(9999));
  assert.deepEqual(res, { toast: "获取热门歌曲失败" });
  assert.equal(host._test.log.warn.length, 1);
  assert.match(String(host._test.log.warn[0][0]), /artist hot/);
});
