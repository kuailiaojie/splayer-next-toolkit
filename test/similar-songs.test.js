"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const { createToolkit } = require("../src/index");
const { MENU } = require("../src/core/constants");
const simi = require("../src/features/similar-songs");

function song(id, name, overrides) {
  return Object.assign(
    {
      id: id,
      name: name || "相似" + id,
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

function jsonResponse(body, status) {
  return { status: status === undefined ? 200 : status, headers: {}, body: body };
}

function simiResponse(songs) {
  return jsonResponse({ code: 200, songs: songs });
}

function boot() {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host });
  tk.start();
  return { host, tk };
}

/** 编程 L1(5 首) + 4 个 L2 响应，返回 20 首去重结果（L2 里含重复与种子） */
function programNetease(host, seedId) {
  host._test.responses.push(simiResponse([
    song(1001, "一"), song(1002, "二"), song(1003, "三"), song(1004, "四"), song(1005, "五"),
  ]));
  host._test.responses.push(simiResponse([
    song(1001, "一"), song(1002, "二"), song(2001, "六"), song(2002, "七"), song(2003, "八"),
  ]));
  host._test.responses.push(simiResponse([
    song(1002, "二"), song(seedId, "种子"), song(2003, "八"), song(2004, "九"), song(2005, "十"),
  ]));
  host._test.responses.push(simiResponse([
    song(2006, "十一"), song(2007, "十二"), song(2008, "十三"), song(2009, "十四"), song(2010, "十五"),
  ]));
  host._test.responses.push(simiResponse([
    song(2011, "十六"), song(2012, "十七"), song(2013, "十八"), song(2014, "十九"), song(2015, "二十"),
  ]));
}

test("相似歌曲：Track 映射（封面尺寸、explicit 位、别名、歌手 id 字符串化）", () => {
  const pic = "https://p1.music.126.net/a.jpg";
  const track = simi.mapSongToTrack({
    id: 42,
    name: "夜曲",
    duration: "123456",
    artists: [{ id: 7, name: "甲" }, { id: null, name: "乙" }, { name: "丙" }],
    album: { id: 8, name: "专辑名", picUrl: pic },
    fee: 1,
    mark: 1 << 20,
    alia: ["", "   ", "第一别名", "第二别名"],
  });
  assert.equal(track.id, "42");
  assert.equal(track.source, "netease");
  assert.equal(track.title, "夜曲");
  assert.equal(track.comment, "第一别名");
  assert.deepEqual(track.artists, [
    { id: "7", name: "甲" },
    { id: undefined, name: "乙" },
    { id: undefined, name: "丙" },
  ]);
  assert.deepEqual(track.album, { id: "8", name: "专辑名", cover: pic + "?param=300y300" });
  assert.equal(track.duration, 123456);
  assert.equal(track.cover, pic + "?param=300y300");
  assert.equal(track.coverOriginal, pic + "?param=1024y1024");
  assert.equal(track.fee, 1);
  assert.equal(track.explicit, true);

  // 别名回退 alias；explicit 位未命中；已有 ?param= 时不重复追加
  const track2 = simi.mapSongToTrack({
    id: "43",
    name: "晴天",
    duration: 0,
    artists: [],
    album: { id: 9, name: "叶惠美", picUrl: pic + "?param=500y500" },
    mark: 1 << 19,
    alias: ["别名一", "别名二"],
  });
  assert.equal(track2.comment, "别名一");
  assert.equal(track2.explicit, undefined);
  assert.equal(track2.cover, pic + "?param=500y500");
  assert.equal(track2.coverOriginal, pic + "?param=500y500");
  assert.equal(track2.album.cover, pic + "?param=500y500");

  // 无专辑名 / 无图 / 无 artists / 无 mark
  const track3 = simi.mapSongToTrack({ id: 44, name: "无", duration: null, album: { id: 1, name: "", picUrl: "" } });
  assert.equal(track3.album, undefined);
  assert.equal(track3.cover, undefined);
  assert.equal(track3.coverOriginal, undefined);
  assert.deepEqual(track3.artists, []);
  assert.equal(track3.duration, 0);
  assert.equal(track3.comment, undefined);
  assert.equal(track3.explicit, undefined);
});

test("相似歌曲：合并去重、剔除种子、保持 L1 在前 L2 在后并截断 20 首", () => {
  const l1 = [song(1), song(2), song(3)];
  const l2 = [
    [song(3), song(4), song(5), song(1)],
    [song(6), song(2), song(7)],
  ];
  const merged = simi.mergeSimilarSongs("1", l1, l2);
  assert.deepEqual(merged.map((s) => String(s.id)), ["2", "3", "4", "5", "6", "7"]);

  const many = [];
  for (let i = 10; i < 40; i++) many.push(song(i));
  const extra = simi.mergeSimilarSongs("999", many.slice(0, 3), [many.slice(3, 15), many.slice(15)]);
  assert.equal(extra.length, 20);
  assert.deepEqual(extra.map((s) => String(s.id)), many.slice(0, 20).map((s) => String(s.id)));

  const invalid = simi.mergeSimilarSongs("", [null, { name: "no id" }, song(5)], [[undefined, song(5), song(6)]]);
  assert.deepEqual(invalid.map((s) => String(s.id)), ["5", "6"]);
});

test("相似歌曲：种子打分拒选同名不同歌手与时长差过大", () => {
  const track = makeTrack({
    id: "qq1",
    source: "qqmusic",
    title: "晴天",
    artists: [{ id: "1", name: "甲歌手" }],
    duration: 269000,
  });
  assert.equal(simi.buildSeedQuery(track), "晴天 甲歌手");
  assert.equal(simi.buildSeedQuery(makeTrack({ title: "晴天", artists: [{ name: "甲歌手" }, { name: "乙歌手" }] })),
    "晴天 甲歌手 乙歌手");

  const wrongArtist = makeTrack({ id: "888", title: "晴天", artists: [{ id: "2", name: "乙歌手" }], duration: 269000 });
  assert.ok(simi.scoreSeedCandidate(track, wrongArtist) < 0);
  assert.equal(simi.pickSeedId(track, [wrongArtist]), "");

  const farDuration = makeTrack({ id: "889", title: "晴天", artists: [{ id: "1", name: "甲歌手" }], duration: 290000 });
  assert.ok(simi.scoreSeedCandidate(track, farDuration) < 0);
  assert.equal(simi.pickSeedId(track, [farDuration]), "");

  const closeDuration = makeTrack({ id: "777", title: "晴天", artists: [{ id: "1", name: "甲歌手" }], duration: 270500 });
  const midDuration = makeTrack({ id: "778", title: "晴天", artists: [{ id: "1", name: "甲歌手" }], duration: 275000 });
  const wrongTitle = makeTrack({ id: "779", title: "七里香", artists: [{ id: "1", name: "甲歌手" }], duration: 269000 });
  assert.ok(simi.scoreSeedCandidate(track, closeDuration) > simi.scoreSeedCandidate(track, midDuration));
  assert.ok(simi.scoreSeedCandidate(track, midDuration) > 0);
  assert.ok(simi.scoreSeedCandidate(track, wrongTitle) < 0);
  assert.equal(simi.pickSeedId(track, [wrongTitle, wrongArtist, farDuration, midDuration, closeDuration]), "777");
});

test("相似歌曲：菜单项与支持来源", () => {
  const { tk } = boot();
  assert.ok(tk.similar, "实例应挂到 toolkit 上");
  assert.deepEqual(tk.buildMenus(), [
    { id: MENU.commentCopyHot, label: "复制热门评论" },
    { id: MENU.similarSongs, label: "相似歌曲", sources: ["netease", "qqmusic", "kugou"] },
    { id: MENU.blockTrack, label: "屏蔽这首歌", sources: ["netease", "qqmusic", "kugou"] },
    { id: MENU.similarRoam, label: "开启相似漫游", sources: ["netease", "qqmusic", "kugou"] },
    { id: MENU.copyQueue, label: "复制队列歌单" },
    { id: MENU.artistHot, label: "歌手热门歌曲", sources: ["netease"] },
    { id: MENU.podcastLatest, label: "电台最新节目", sources: ["plugin"] },
    { id: MENU.stopAfterQueue, label: "开启播完停止" },
    { id: MENU.blockArtist, label: "屏蔽这位歌手" },
    { id: MENU.clearBlocked, label: "清空屏蔽名单" },
  ]);
});

test("相似歌曲：网易云曲目 → L1 + 4 个并行 L2 → 去重截断入队", async () => {
  const { host, tk } = boot();
  const track = makeTrack({ id: "9999", source: "netease", title: "当前曲" });
  programNetease(host, "9999");

  const res = await host._test.clickMenu(MENU.similarSongs, track);
  assert.equal(res.toast, "已加入 20 首相似歌曲");
  assert.equal(host._test.calls.request.length, 5, "L1 一次 + L2 四次");
  const first = host._test.calls.request[0];
  assert.equal(first.url, "https://music.163.com/api/discovery/simiSong");
  assert.equal(first.options.method, "POST");
  assert.deepEqual(first.options.headers, { "Content-Type": "application/x-www-form-urlencoded" });
  assert.equal(first.options.body, "songid=9999&limit=20&offset=0");
  assert.equal(first.options.responseType, "json");
  assert.equal(first.options.timeout, 8000);
  assert.deepEqual(
    host._test.calls.request.slice(1).map((c) => c.options.body),
    ["1001", "1002", "1003", "1004"].map((id) => "songid=" + id + "&limit=20&offset=0"),
  );
  assert.ok(host._test.log.warn.length === 0, "不应有失败告警");

  assert.equal(host._test.calls.addToQueue.length, 1);
  const queueCall = host._test.calls.addToQueue[0];
  assert.equal(queueCall.position, "next");
  const ids = queueCall.tracks.map((t) => t.id);
  assert.equal(ids.length, 20);
  assert.equal(new Set(ids).size, 20, "不应有重复");
  assert.equal(ids.includes("9999"), false, "不应包含种子自身");
  assert.deepEqual(ids, [
    "1001", "1002", "1003", "1004", "1005",
    "2001", "2002", "2003", "2004", "2005",
    "2006", "2007", "2008", "2009", "2010",
    "2011", "2012", "2013", "2014", "2015",
  ]);
  const firstTrack = queueCall.tracks[0];
  assert.equal(firstTrack.source, "netease");
  assert.equal(firstTrack.title, "一");
  assert.equal(firstTrack.cover, "https://p1.music.126.net/a.jpg?param=300y300");
  assert.equal(firstTrack.coverOriginal, "https://p1.music.126.net/a.jpg?param=1024y1024");
  assert.equal(firstTrack.artists[0].id, "1");
  assert.equal(firstTrack.album.id, "10");

  // 非目标菜单由模块返回 null
  assert.equal(await tk.similar.onMenuClick(MENU.commentCopyHot, track), null);
});

test("相似歌曲：QQ 音乐曲目先在线搜索选种子，再按该 id 取相似歌曲", async () => {
  const { host } = boot();
  const track = makeTrack({
    id: "qq1",
    source: "qqmusic",
    title: "晴天",
    artists: [{ id: "1", name: "甲歌手" }],
    duration: 269000,
  });
  host._test.searchOnlineResponses.push({
    platform: "netease",
    page: 1,
    total: 3,
    hasMore: false,
    tracks: [
      makeTrack({ id: "888", title: "晴天", artists: [{ id: "2", name: "乙歌手" }], duration: 269000 }),
      makeTrack({ id: "889", title: "晴天", artists: [{ id: "1", name: "甲歌手" }], duration: 295000 }),
      makeTrack({ id: "777", title: "晴天", artists: [{ id: "1", name: "甲歌手" }], duration: 270000 }),
    ],
  });
  // L1 仅 5 首 → 触发 4 个 L2
  programNetease(host, "777");

  const res = await host._test.clickMenu(MENU.similarSongs, track);
  assert.equal(res.toast, "已加入 20 首相似歌曲");
  assert.deepEqual(host._test.calls.searchOnline, [{ platform: "netease", query: "晴天 甲歌手", limit: 10 }]);
  assert.equal(host._test.calls.request.length, 5);
  assert.equal(host._test.calls.request[0].options.body, "songid=777&limit=20&offset=0");
  assert.equal(host._test.calls.addToQueue.length, 1);
  assert.equal(host._test.calls.addToQueue[0].position, "next");
});

test("相似歌曲：找不到候选种子时提示没找到", async () => {
  const track = makeTrack({
    id: "qq2",
    source: "qqmusic",
    title: "晴天",
    artists: [{ id: "1", name: "甲歌手" }],
    duration: 269000,
  });

  // 只有同名不同歌手 / 时长差过大 → 不选
  {
    const { host } = boot();
    host._test.searchOnlineResponses.push({
      platform: "netease",
      page: 1,
      total: 2,
      hasMore: false,
      tracks: [
        makeTrack({ id: "888", title: "晴天", artists: [{ id: "2", name: "乙歌手" }], duration: 269000 }),
        makeTrack({ id: "889", title: "晴天", artists: [{ id: "1", name: "甲歌手" }], duration: 300000 }),
      ],
    });
    const res = await host._test.clickMenu(MENU.similarSongs, track);
    assert.deepEqual(res, { toast: "没找到相似歌曲" });
    assert.equal(host._test.calls.request.length, 0);
    assert.equal(host._test.calls.addToQueue.length, 0);
    assert.equal(host._test.log.warn.length, 0, "找不到种子不算请求失败");
  }

  // 在线搜索直接返回空
  {
    const { host } = boot();
    host._test.searchOnlineResponses.push({ platform: "netease", page: 1, total: 0, hasMore: false, tracks: [] });
    const res = await host._test.clickMenu(MENU.similarSongs, track);
    assert.deepEqual(res, { toast: "没找到相似歌曲" });
    assert.equal(host._test.calls.request.length, 0);
  }
});

test("相似歌曲：空结果 / 请求失败 / 接口异常 / 入队为 0 / 不支持来源 的提示", async () => {
  // 空结果
  {
    const { host } = boot();
    host._test.responses.push(simiResponse([]));
    const res = await host._test.clickMenu(MENU.similarSongs, makeTrack({ id: "1" }));
    assert.deepEqual(res, { toast: "没找到相似歌曲" });
    assert.equal(host._test.calls.addToQueue.length, 0);
    assert.equal(host._test.log.warn.length, 0);
  }

  // 请求抛错（超时）
  {
    const { host } = boot();
    host._test.responses.push(new Error("request timeout"));
    const res = await host._test.clickMenu(MENU.similarSongs, makeTrack({ id: "1" }));
    assert.deepEqual(res, { toast: "获取相似歌曲失败" });
    assert.equal(host._test.calls.addToQueue.length, 0);
    assert.equal(host._test.log.warn.length, 1);
    assert.match(String(host._test.log.warn[0][0]), /similar/);
  }

  // 非 2xx 与 body.code !== 200
  {
    const { host } = boot();
    host._test.responses.push(jsonResponse({ code: 200, songs: [song(1)] }, 500));
    const res = await host._test.clickMenu(MENU.similarSongs, makeTrack({ id: "1" }));
    assert.deepEqual(res, { toast: "获取相似歌曲失败" });
    assert.equal(host._test.log.warn.length, 1);
  }
  {
    const { host } = boot();
    host._test.responses.push(jsonResponse({ code: 400, songs: [] }));
    const res = await host._test.clickMenu(MENU.similarSongs, makeTrack({ id: "1" }));
    assert.deepEqual(res, { toast: "获取相似歌曲失败" });
    assert.equal(host._test.log.warn.length, 1);
  }

  // getQueue 失败时回退到宿主提交数；addToQueue 提交数为 0 → 已在队列
  {
    const { host } = boot();
    host._test.setGetQueueResult(new Error("queue unavailable"));
    host._test.setAddToQueueResult({ count: 0 });
    host._test.responses.push(simiResponse([song(1), song(2), song(3), song(4), song(5)]));
    host._test.responses.push(simiResponse([]));
    host._test.responses.push(simiResponse([]));
    host._test.responses.push(simiResponse([]));
    host._test.responses.push(simiResponse([]));
    const res = await host._test.clickMenu(MENU.similarSongs, makeTrack({ id: "9999" }));
    assert.deepEqual(res, { toast: "相似歌曲已在队列" });
    assert.equal(host._test.calls.addToQueue.length, 1);
    assert.equal(host._test.calls.addToQueue[0].tracks.length, 5);
    assert.equal(host._test.log.warn.length, 0);
  }

  // 来源不支持（防御性）与非目标菜单
  {
    const { host, tk } = boot();
    const res = await host._test.clickMenu(MENU.similarSongs, makeTrack({ source: "local" }));
    assert.deepEqual(res, { toast: "这首歌不支持" });
    assert.equal(host._test.calls.request.length, 0);
    assert.equal(host._test.calls.searchOnline.length, 0);
    assert.deepEqual(await host._test.clickMenu("nope", makeTrack()), {});
    assert.equal(await tk.similar.onMenuClick("nope", makeTrack()), null);
  }
});

test("相似歌曲：先查队列去重，toast 使用实际新增数量且跳过队列已有 id", async () => {
  const { host } = boot();
  const songs = [];
  for (let i = 1001; i <= 1020; i++) songs.push(song(i));
  host._test.responses.push(simiResponse(songs));
  host._test.setGetQueueResult({
    tracks: [makeTrack({ id: "1001" }), makeTrack({ id: "1002" })],
    total: 22,
    currentIndex: 0,
    offset: 0,
  });

  const res = await host._test.clickMenu(MENU.similarSongs, makeTrack({ id: "9999" }));
  assert.deepEqual(res, { toast: "已加入 18 首相似歌曲" });
  assert.equal(host._test.calls.request.length, 1);
  assert.equal(host._test.calls.getQueue.length, 1);
  assert.deepEqual(host._test.calls.getQueue[0], { limit: 100, offset: 0 });
  assert.equal(host._test.calls.addToQueue.length, 1);
  assert.equal(host._test.calls.addToQueue[0].position, "next");
  const ids = host._test.calls.addToQueue[0].tracks.map((t) => t.id);
  assert.equal(ids.length, 18);
  assert.equal(ids.includes("1001"), false);
  assert.equal(ids.includes("1002"), false);
  assert.equal(ids.includes("1003"), true);
  assert.equal(ids.includes("1020"), true);
  assert.equal(host._test.log.warn.length, 0);
});

test("相似歌曲：全部已在队列时提示已在队列且不再调用 addToQueue", async () => {
  const { host } = boot();
  const songs = [];
  for (let i = 2001; i <= 2020; i++) songs.push(song(i));
  host._test.responses.push(simiResponse(songs));
  host._test.setGetQueueResult({
    tracks: songs.map((s) => makeTrack({ id: String(s.id) })),
    total: 20,
    currentIndex: 0,
    offset: 0,
  });

  const res = await host._test.clickMenu(MENU.similarSongs, makeTrack({ id: "9999" }));
  assert.deepEqual(res, { toast: "相似歌曲已在队列" });
  assert.equal(host._test.calls.request.length, 1);
  assert.equal(host._test.calls.getQueue.length, 1);
  assert.equal(host._test.calls.addToQueue.length, 0);
  assert.equal(host._test.log.warn.length, 0);
});

test("相似歌曲：getQueue 抛错时回退到提交数提示", async () => {
  const { host } = boot();
  const songs = [];
  for (let i = 3001; i <= 3020; i++) songs.push(song(i));
  host._test.responses.push(simiResponse(songs));
  host._test.setGetQueueResult(new Error("queue timeout"));
  host._test.setAddToQueueResult({ count: 7 });

  const res = await host._test.clickMenu(MENU.similarSongs, makeTrack({ id: "9999" }));
  assert.deepEqual(res, { toast: "已加入 7 首相似歌曲" });
  assert.equal(host._test.calls.getQueue.length, 1);
  assert.equal(host._test.calls.addToQueue.length, 1);
  assert.equal(host._test.calls.addToQueue[0].position, "next");
  assert.equal(host._test.calls.addToQueue[0].tracks.length, 20);
  assert.equal(host._test.log.warn.length, 0);
});
