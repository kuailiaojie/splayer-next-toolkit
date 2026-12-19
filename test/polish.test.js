"use strict";

/**
 * 打磨轮边界测试：翻页条数、并发连点单飞、设置异常值、后台告警节流、
 * 数字/歌手名归一化、异常兜底与文案约束。
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const { createToolkit } = require("../src/index");
const { createSimilarRoam, ROAM_KEY } = require("../src/features/similar-roam");
const { createPodcastSearch, SEARCH_URL, PROGRAM_URL } = require("../src/features/podcast-search");
const { normalizeArtistName } = require("../src/features/block-artist");
const { EMPTY_TOAST, CLEARED_TOAST, FAILED_TOAST } = require("../src/features/clear-blocked");
const { MENU, SETTING } = require("../src/core/constants");
const text = require("../src/core/text");
const trackUtil = require("../src/core/track");

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function boot(options) {
  const host = createFakeHost(options);
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  return { host, tk };
}

let seq = 0;
function simpleTrack(title, artists) {
  seq += 1;
  const item = { id: String(seq), source: "netease", title: title };
  if (artists !== undefined) item.artists = artists;
  return item;
}

function tracksRange(start, count) {
  const list = [];
  for (let i = 0; i < count; i++) list.push(simpleTrack("曲" + (start + i), [{ name: "歌手" }]));
  return list;
}

function simiSong(id, artistName, overrides) {
  return Object.assign({
    id: id,
    name: "相似" + id,
    duration: 200000,
    artists: [{ id: 1, name: artistName || "歌手甲" }],
    album: { id: 10, name: "专辑", picUrl: "https://p1.music.126.net/a.jpg" },
    fee: 0,
    mark: 0,
    alia: [],
  }, overrides || {});
}

function simiResponse(songs) {
  return { status: 200, headers: {}, body: { code: 200, songs: songs } };
}

test("归一化：NFKC 全角/半角、歌手文本裁剪与屏蔽歌手格式字符清理", () => {
  assert.equal(text.normalize("ＡＢＣ　１２３"), "abc 123");
  assert.equal(text.normalize("晴天（Live）"), "晴天");
  assert.equal(trackUtil.artistsText({ artists: [{ name: "  A  " }, { name: 0 }, { name: "B" }] }), "A / B");
  assert.equal(normalizeArtistName("\u2060\u200e Ｔａｙｌｏｒ\u202e Swift "), "taylor swift");
  assert.equal(normalizeArtistName("\ufeff  歌手\u200d甲\u2064  "), "歌手甲");
});

test("文案：10 个菜单 label 简短一致、无标点，清空屏蔽名单提示不超 12 字", () => {
  const { tk } = boot();
  const menus = tk.buildMenus();
  assert.equal(menus.length, 10);
  for (const menu of menus) {
    assert.ok(menu.label.length >= 4 && menu.label.length <= 6, "label 长度应简短一致：" + menu.label);
    assert.doesNotMatch(menu.label, /[，。！？、\s]/);
  }
  for (const toast of [EMPTY_TOAST, CLEARED_TOAST, FAILED_TOAST, "操作失败"]) {
    const cjk = (toast.match(/[\u4e00-\u9fff]/g) || []).length;
    assert.ok(cjk <= 12, "toast 超过 12 个中文字：" + toast);
  }
});

test("复制队列歌单：宿主返回不足一页时按实际条数推进 offset，不跳过后续曲目", async () => {
  const { host, tk } = boot();
  await tick();
  const pages = {
    0: tracksRange(1, 60),
    60: tracksRange(61, 60),
    120: tracksRange(121, 10),
  };
  host._test.setGetQueueResult((options) => ({
    tracks: pages[options.offset] || [],
    total: 130,
    currentIndex: 0,
    offset: options.offset,
  }));

  const res = await host._test.clickMenu(MENU.copyQueue, makeTrack());
  assert.deepEqual(host._test.calls.getQueue.map((c) => c.offset), [0, 60, 120]);
  assert.equal(res.toast, "已复制 130 首队列歌曲");
  const lines = res.copyText.split("\n");
  assert.equal(lines.length, 130);
  assert.equal(lines[0], "1. 曲1 - 歌手");
  assert.equal(lines[129], "130. 曲130 - 歌手");
  assert.equal(tk.queueExport.menus()[0].label, "复制队列歌单");
});

test("复制队列歌单：并发点击复用在途请求，只读取一次队列", async () => {
  const { host } = boot();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  host._test.setGetQueueResult(async () => {
    await gate;
    return { tracks: tracksRange(1, 2), total: 2, currentIndex: 0, offset: 0 };
  });

  const p1 = host._test.clickMenu(MENU.copyQueue, makeTrack());
  const p2 = host._test.clickMenu(MENU.copyQueue, makeTrack());
  await tick();
  release();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(host._test.calls.getQueue.length, 1);
  assert.deepEqual(r1, { copyText: "1. 曲1 - 歌手\n2. 曲2 - 歌手", toast: "已复制 2 首队列歌曲" });
  assert.deepEqual(r2, r1);
});

test("相似歌曲：L2 部分失败时保留 L1 与其余 L2 结果并只告警一次", async () => {
  const { host } = boot();
  host._test.setRequestHandler(async (url, options) => {
    const songId = new URLSearchParams(options.body).get("songid");
    if (songId === "seed") {
      return simiResponse([simiSong(1), simiSong(2), simiSong(3), simiSong(4), simiSong(5)]);
    }
    if (songId === "1") throw new Error("L2 down");
    return simiResponse([simiSong(100 + Number(songId))]);
  });

  const res = await host._test.clickMenu(MENU.similarSongs, makeTrack({ id: "seed", source: "netease" }));
  assert.deepEqual(res, { toast: "已加入 8 首相似歌曲" });
  assert.equal(host._test.calls.request.length, 5);
  assert.equal(host._test.calls.addToQueue[0].tracks.length, 8);
  assert.equal(host._test.log.warn.length, 1);
  assert.match(String(host._test.log.warn[0][0]), /L2/);
});

test("相似歌曲：并发点击复用在途请求，不重复请求与入队", async () => {
  const { host } = boot();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let requests = 0;
  host._test.setRequestHandler(async () => {
    requests += 1;
    await gate;
    return simiResponse(
      Array.from({ length: 20 }, (_, i) => simiSong(i + 1)),
    );
  });

  const track = makeTrack({ id: "999", source: "netease" });
  const p1 = host._test.clickMenu(MENU.similarSongs, track);
  const p2 = host._test.clickMenu(MENU.similarSongs, track);
  await tick();
  release();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(requests, 1);
  assert.equal(host._test.calls.addToQueue.length, 1);
  assert.deepEqual(r1, { toast: "已加入 20 首相似歌曲" });
  assert.deepEqual(r2, r1);
});

test("音量上限：非法/空设置回退默认值，0 或过小值夹取到 10%", async () => {
  const { host, tk } = boot({ status: { volume: 1 } });
  await tick();
  host._test.changeSetting(SETTING.volumeEnabled, true);
  host._test.changeSetting(SETTING.volumeMax, null);
  await tick();
  await tick();
  assert.equal(host._test.calls.setVolume[host._test.calls.setVolume.length - 1], 0.8);

  host._test.setStatus({ volume: 1 });
  host._test.changeSetting(SETTING.volumeMax, 0);
  await tick();
  await tick();
  assert.equal(host._test.calls.setVolume[host._test.calls.setVolume.length - 1], 0.1);
  assert.equal(tk.limiter._state.lastApplied.to, 0.1);
});

test("音量上限：setVolume 失败只记告警，不记录已应用", async () => {
  const host = createFakeHost({ status: { volume: 1 } });
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  await tick();
  host._test.settings.set(SETTING.volumeEnabled, true);
  host._test.settings.set(SETTING.volumeMax, 50);
  host.player.setVolume = async () => { throw new Error("volume locked"); };

  const result = await tk.limiter.enforce();
  assert.equal(result, null);
  assert.equal(tk.limiter._state.lastApplied, null);
  assert.ok(host._test.log.warn.some((args) => /setVolume failed/.test(String(args[0]))));
});

test("音量上限：并发 enforce 串行执行，设置变化后以最新上限为准", async () => {
  const host = createFakeHost({ status: { volume: 1 } });
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  await tick();
  host._test.settings.set(SETTING.volumeEnabled, true);
  host._test.settings.set(SETTING.volumeMax, 80);
  let release;
  let first = true;
  host._test.setGetStatusResult(() => {
    if (!first) return undefined;
    first = false;
    return new Promise((resolve) => { release = () => resolve({ volume: 1, repeat: "list" }); });
  });

  const p1 = tk.limiter.enforce();
  await tick();
  host._test.settings.set(SETTING.volumeMax, 40);
  const p2 = tk.limiter.enforce();
  release();
  await Promise.all([p1, p2]);
  assert.equal(host._test.calls.setVolume[host._test.calls.setVolume.length - 1], 0.4);
});

test("队列播完停止：并发点击只切换一次并复用在途结果", async () => {
  const { host } = boot();
  await tick();
  host._test.setStatus({ repeat: "list" });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const baseSet = host.storage.set;
  let setCalls = 0;
  host.storage.set = async function (key, value) {
    setCalls += 1;
    await gate;
    return baseSet.call(this, key, value);
  };

  const p1 = host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  const p2 = host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  await tick();
  release();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, { toast: "开启播完停止" });
  assert.deepEqual(r2, r1);
  assert.equal(setCalls, 2, "STOP_KEY 与 ORIGINAL_KEY 各写一次");
  assert.equal(host._test.calls.setPlayMode.length, 1);
  assert.equal(host._test.registrations.length, 2);
  assert.equal(await host.storage.get("stopAfterQueue"), true);
});

test("队列播完停止：切歌读取状态期间关闭功能后不再压回顺序", async () => {
  const { host, tk } = boot();
  await tick();
  host._test.setStatus({ repeat: "list" });
  await host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  host._test.calls.setPlayMode.length = 0;

  let resolveStatus;
  host._test.setGetStatusResult(() => new Promise((resolve) => { resolveStatus = resolve; }));
  const pending = tk.stopAfterQueue.onTrackChange(makeTrack());
  await tick();
  assert.equal(typeof resolveStatus, "function");

  const offRes = await host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  assert.deepEqual(offRes, { toast: "关闭播完停止" });
  assert.deepEqual(host._test.calls.setPlayMode, [{ repeat: "list" }]);

  resolveStatus({ repeat: "list" });
  await pending;
  assert.deepEqual(host._test.calls.setPlayMode, [{ repeat: "list" }]);
  assert.equal(host._test.status.repeat, "list");
});

test("队列播完停止：不同告警类型各自按 60 秒节流", async () => {
  const { host, tk } = boot();
  await tick();
  host._test.setStatus({ repeat: "list" });
  await host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  const baseWarn = host._test.log.warn.length;

  host._test.setGetStatusResult(new Error("status unavailable"));
  await tk.stopAfterQueue.onTrackChange(makeTrack());
  assert.equal(host._test.log.warn.length, baseWarn + 1);

  host._test.setGetStatusResult(undefined);
  host._test.setStatus({ repeat: "list" });
  host._test.setPlayModeResult(new Error("play mode unavailable"));
  await tk.stopAfterQueue.onTrackChange(makeTrack());
  assert.equal(host._test.log.warn.length, baseWarn + 2, "不同类型的告警互不吞掉");
  assert.match(String(host._test.log.warn[baseWarn + 1][0]), /setPlayMode failed/);
});

test("相似漫游：等待屏蔽歌手就绪期间并发切歌只补队一次", async () => {
  const host = createFakeHost();
  await host.storage.set(ROAM_KEY, true);
  let resolveReady;
  const readyPromise = new Promise((resolve) => { resolveReady = resolve; });
  let collectCalls = 0;
  const roam = createSimilarRoam(
    { splayer: host, now: host._test.now.bind(host._test) },
    {
      similar: {
        resolveSeedId: async () => "seed",
        collectSimilarSongs: async () => {
          collectCalls += 1;
          return [{ id: 1 }, { id: 2 }];
        },
        mapSongToTrack: (item) => ({ id: String(item.id), source: "netease", title: "相似" + item.id }),
      },
      blacklist: { isBlocked: () => false, onTrackChange: () => ({ skipped: false }) },
      blockArtist: { ready: () => readyPromise, isBlocked: () => false },
    },
  );
  await roam.start();
  host._test.setGetQueueResult({ tracks: [], total: 0, currentIndex: -1, offset: 0 });

  const track = makeTrack({ id: "seed", source: "netease" });
  const p1 = roam.onTrackChange(track);
  const p2 = roam.onTrackChange(track);
  await tick();
  assert.equal(collectCalls, 0);
  resolveReady();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(collectCalls, 1);
  assert.equal(r1.queued, 2);
  assert.deepEqual(r2, { queued: 0, skipped: false });
  assert.equal(host._test.calls.addToQueue.length, 1);
});

test("相似漫游：并发点击开关只切换一次", async () => {
  const { host, tk } = boot();
  await tick();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const baseSet = host.storage.set;
  let setCalls = 0;
  host.storage.set = async function (key, value) {
    setCalls += 1;
    await gate;
    return baseSet.call(this, key, value);
  };

  const p1 = host._test.clickMenu(MENU.similarRoam, makeTrack());
  const p2 = host._test.clickMenu(MENU.similarRoam, makeTrack());
  await tick();
  release();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, { toast: "开启相似漫游" });
  assert.deepEqual(r2, r1);
  assert.equal(setCalls, 1);
  assert.equal(tk.roam.isEnabled(), true);
  assert.equal(host._test.registrations.length, 2);
});

test("屏蔽歌曲：并发点击只屏蔽一次，next() 拒绝被捕获", async () => {
  const { host } = boot();
  await tick();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const baseSet = host.storage.set;
  let setCalls = 0;
  host.storage.set = async function (key, value) {
    setCalls += 1;
    await gate;
    return baseSet.call(this, key, value);
  };

  const track = makeTrack({ id: "321", source: "netease" });
  const p1 = host._test.clickMenu(MENU.blockTrack, track);
  const p2 = host._test.clickMenu(MENU.blockTrack, track);
  await tick();
  release();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, { toast: "已屏蔽这首歌" });
  assert.deepEqual(r2, r1);
  assert.equal(setCalls, 1);
  assert.deepEqual(await host.storage.get("blocked"), ["netease:321"]);

  const host2 = createFakeHost();
  const tk2 = createToolkit({ splayer: host2, clock: host2._test });
  tk2.start();
  await tick();
  await host2._test.clickMenu(MENU.blockTrack, makeTrack({ id: "654", source: "netease" }));
  host2.player.next = () => Promise.reject(new Error("next unavailable"));
  const res = tk2.blacklist.onTrackChange(makeTrack({ id: "654", source: "netease" }));
  assert.deepEqual(res, { skipped: true });
  await tick();
  assert.ok(host2._test.log.warn.some((args) => /blacklist: next failed/.test(String(args[0]))));
});

test("屏蔽歌曲：storage 写入失败只记告警，本次会话仍可屏蔽且不抛错", async () => {
  const { host, tk } = boot();
  await tick();
  host.storage.set = async () => { throw new Error("storage broken"); };
  const res = await host._test.clickMenu(MENU.blockTrack, makeTrack({ id: "432", source: "netease" }));
  assert.deepEqual(res, { toast: "已屏蔽这首歌" });
  assert.equal(tk.blacklist.isBlocked(makeTrack({ id: "432", source: "netease" })), true);
  assert.equal(host._test.log.warn.length, 1);
  assert.match(String(host._test.log.warn[0][0]), /blacklist: save failed/);
});

test("屏蔽歌手：next() 拒绝被捕获并提示已跳过该歌手的歌", async () => {
  const { host, tk } = boot();
  await tick();
  await host._test.clickMenu(MENU.blockArtist, makeTrack({ id: "77", artists: [{ name: "歌手甲" }] }));
  host.player.next = () => Promise.reject(new Error("next unavailable"));
  const res = tk.blockArtist.onTrackChange(makeTrack({ id: "78", artists: [{ name: "歌手甲" }] }));
  assert.deepEqual(res, { skipped: true });
  await tick();
  assert.equal(host._test.calls.notify[host._test.calls.notify.length - 1], "已跳过该歌手的歌");
  assert.ok(host._test.log.warn.some((args) => /block artist: next failed/.test(String(args[0]))));
});

test("复制热门评论：超过 20 条截断、点赞数字字符串归一化、异常结构降级", async () => {
  const { host } = boot();
  await tick();
  const list = [];
  for (let i = 0; i < 25; i++) {
    list.push({ user: { nickname: "用户" + i }, content: "评论" + i, likedCount: String(i) });
  }
  host._test.apiResponses.push({ ok: true, body: { hotComments: list } });
  const res = await host._test.clickMenu(MENU.commentCopyHot, makeTrack());
  assert.deepEqual(res.toast, "已复制 20 条热门评论");
  const lines = res.copyText.split("\n");
  assert.equal(lines.length, 21);
  assert.match(lines[1], /用户0：评论0（赞 0）/);
  assert.match(lines[20], /用户19：评论19（赞 19）/);

  host._test.apiResponses.push({
    ok: true,
    body: { hotComments: { bad: true }, comments: [{ user: { nickname: "甲" }, content: "回退", likedCount: "3" }] },
  });
  const fallback = await host._test.clickMenu(MENU.commentCopyHot, makeTrack());
  assert.equal(fallback.toast, "已复制 1 条热门评论");
  assert.match(fallback.copyText, /甲：回退（赞 3）/);

  host._test.apiResponses.push({ ok: true, body: { hotComments: { bad: true } } });
  const malformed = await host._test.clickMenu(MENU.commentCopyHot, makeTrack());
  assert.deepEqual(malformed, { toast: "这首歌暂无热门评论" });
  assert.equal(host._test.log.warn.length, 0);
});

test("播客搜索：分页与 limit 取整、total 数字归一化、空白/0 id 过滤", async () => {
  const host = createFakeHost();
  const podcast = createPodcastSearch({ splayer: host });
  host._test.setRequestHandler(async (url) => {
    const parsed = new URL(url);
    const path = parsed.origin + parsed.pathname;
    if (path === SEARCH_URL) {
      return {
        status: 200,
        body: {
          code: 200,
          result: {
            djRadios: [{ id: 1, name: "电台1", picUrl: "http://x" }],
            djRadiosCount: "100",
          },
        },
      };
    }
    if (path === PROGRAM_URL) {
      return {
        status: 200,
        body: {
          code: 200,
          programs: [
            { id: 1, name: "正常", duration: 1000, radio: { id: " 1 ", name: "电台1" }, mainSong: { id: " 101 " } },
            { id: 2, name: "空白", duration: 1000, radio: { id: 1, name: "电台1" }, mainSong: { id: "   " } },
            { id: 3, name: "零", duration: 1000, radio: { id: 1, name: "电台1" }, mainSong: { id: " 0 " } },
          ],
        },
      };
    }
    throw new Error("unexpected " + url);
  });

  const res = await podcast.onMusicSearch({ keyword: "故事", page: 1.9, limit: 2.9 });
  const searchParams = new URL(host._test.calls.request[0].url).searchParams;
  assert.equal(searchParams.get("limit"), "2");
  assert.equal(searchParams.get("offset"), "0");
  assert.equal(res.total, 100);
  assert.equal(typeof res.total, "number");
  assert.equal(res.hasMore, true);
  assert.equal(res.list.length, 1);
  assert.equal(res.list[0].id, "101");
  assert.equal(res.list[0].radioId, "1");
  assert.equal(res.list[0].cover, "https://x");
});

test("元数据补全：非法条目被跳过不发请求崩溃，空响应降级为空结果", async () => {
  const { host, tk } = boot();
  await tick();
  host._test.setRequestHandler(async (url) => {
    if (url.includes("lrclib.net/api/search")) {
      return {
        status: 200,
        body: [
          null,
          { id: "", trackName: "晴天", artistName: "甲" },
          { id: 55, trackName: "晴天", artistName: "甲", duration: 269, syncedLyrics: "[00:01.00]x" },
        ],
      };
    }
    return null;
  });
  const lyricRes = await host._test.runAction("musicSearch", { source: "toolkit-lyric", keyword: "晴天 甲", page: 1.9, limit: 2.9 });
  assert.equal(lyricRes.list.length, 1);
  assert.equal(lyricRes.list[0].id, "55");
  const lyricUrl = new URL(host._test.calls.request[0].url);
  assert.equal(lyricUrl.searchParams.get("q"), "晴天 甲");

  const coverRes = await host._test.runAction("musicSearch", { source: "toolkit-cover", keyword: "晴天 甲" });
  assert.deepEqual(coverRes, { list: [] });
  assert.ok(tk.cover && tk.lyric);
  assert.ok(host._test.log.warn.length >= 1);
});

test("入口：start 幂等，避免重复注册监听；未知源分发直接返回空", async () => {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host, clock: host._test });
  let trackSubs = 0;
  const origOn = host.player.on;
  host.player.on = function (kind, handler) {
    if (kind === "trackChange") trackSubs += 1;
    return origOn.call(host.player, kind, handler);
  };
  tk.start();
  tk.start();
  await tick();

  assert.equal(trackSubs, 1);
  assert.equal(host._test.registrations.length, 1);
  assert.equal(host._test.log.info.filter((args) => String(args[0]).includes("ready")).length, 1);
  assert.deepEqual(await host._test.runAction("musicSearch", { source: "unknown", keyword: "x" }), { list: [] });
  assert.deepEqual(await host._test.runAction("musicPic", { source: "unknown", musicInfo: { id: "1" } }), { url: "" });
  assert.equal(host._test.calls.request.length, 0);
});

test("入口：菜单处理异常被兜底为操作失败提示并只记一次告警", async () => {
  const { host, tk } = boot();
  await tick();
  tk.comments.onMenuClick = async () => { throw new Error("boom"); };
  const res = await host._test.clickMenu(MENU.commentCopyHot, makeTrack());
  assert.deepEqual(res, { toast: "操作失败" });
  assert.equal(host._test.log.warn.length, 1);
  assert.match(String(host._test.log.warn[0][0]), /menu click failed/);
});

test("清空屏蔽名单：某一项清空抛错时仍尝试另一项并返回失败提示", async () => {
  const { host, tk } = boot();
  await tick();
  await host._test.clickMenu(MENU.blockTrack, makeTrack({ id: "1", source: "netease" }));
  await host._test.clickMenu(MENU.blockArtist, makeTrack({ id: "2", artists: [{ name: "甲" }] }));
  let artistCleared = false;
  tk.blacklist.clear = async () => { throw new Error("blacklist clear boom"); };
  tk.blockArtist.clear = async () => { artistCleared = true; return true; };

  const res = await host._test.clickMenu(MENU.clearBlocked, makeTrack());
  assert.deepEqual(res, { toast: "清空屏蔽名单失败" });
  assert.equal(artistCleared, true);
  assert.ok(host._test.log.warn.some((args) => /clear blocked/.test(String(args[0]))));
});
