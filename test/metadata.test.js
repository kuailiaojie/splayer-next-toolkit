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

function json(url, body) {
  return { status: 200, headers: {}, body: body, url: url };
}

/** 与曲目歌手字符串不同的“另一个写法”（模拟繁简/译名差异） */
function otherArtist(artist) {
  return artist === "周杰倫" ? "周杰伦" : "周杰倫";
}

test("歌词补全：musicSearch 调 LRCLIB，候选轻量且按时长/歌手排序", async () => {
  const { t } = boot();
  const track = makeTrack();
  const artist = track.artists[0].name;
  t.responses.push(json(null, [
    { id: 2, trackName: track.title, artistName: "翻唱者", albumName: "X", duration: 269, syncedLyrics: "[00:01.00]x" },
    { id: 1, trackName: track.title, artistName: artist, albumName: track.album.name, duration: 269.4, syncedLyrics: "[00:01.00]y" },
  ]));
  const res = await t.runAction("musicSearch", { source: "toolkit-lyric", keyword: track.title + " " + artist, page: 1, limit: 20 });
  // 宿主实际传入的 keyword 是 “歌名 歌手” 单空格拼接，应走 LRCLIB 自由文本 q 参数
  const params = new URL(t.calls.request[0].url).searchParams;
  assert.equal(params.get("q"), track.title + " " + artist);
  assert.equal(params.has("track_name"), false);
  assert.equal(t.calls.request[0].options.responseType, "json");
  assert.match(t.calls.request[0].options.headers["User-Agent"], /^SPlayerNextToolkit\//);
  assert.equal(t.calls.request.length, 1, "有结果时不再重试");
  assert.deepEqual(res.list.map((c) => c.id), ["1", "2"], "歌手匹配的排前面");
  assert.equal(res.total, 2);
  assert.equal(res.hasMore, false);
  assert.deepEqual(res.list[0], { id: "1", name: track.title, singer: artist, album: track.album.name, durationMs: 269400 });
});

test("歌词补全：q 搜索无结果且关键词含分隔符时，退回结构化 track_name/artist_name", async () => {
  const { t } = boot();
  const track = makeTrack();
  const artist = track.artists[0].name;
  t.responses.push(json(null, []));
  t.responses.push(json(null, [{ id: 7, trackName: track.title, artistName: artist, duration: 269 }]));
  const res = await t.runAction("musicSearch", { source: "toolkit-lyric", keyword: track.title + " - " + artist });
  assert.equal(t.calls.request.length, 2);
  const p0 = new URL(t.calls.request[0].url).searchParams;
  const p1 = new URL(t.calls.request[1].url).searchParams;
  assert.equal(p0.get("q"), track.title + " - " + artist);
  assert.equal(p1.get("track_name"), track.title);
  assert.equal(p1.get("artist_name"), artist);
  assert.equal(res.list[0].id, "7");
  assert.ok(t.log.warn.length === 0, "空结果不算错误");
});

test("歌词补全：单空格关键词全部无结果时直接返回空，不发结构化请求", async () => {
  const { t } = boot();
  const track = makeTrack();
  t.responses.push(json(null, []));
  const res = await t.runAction("musicSearch", { source: "toolkit-lyric", keyword: track.title + " " + track.artists[0].name });
  assert.deepEqual(res, { list: [] });
  assert.equal(t.calls.request.length, 1);
});

test("歌词补全：分页", async () => {
  const { t } = boot();
  const track = makeTrack();
  const items = [];
  for (let i = 0; i < 25; i++) items.push({ id: i, trackName: track.title, artistName: track.artists[0].name, duration: 269 });
  t.responses.push(json(null, items));
  const p1 = await t.runAction("musicSearch", { source: "toolkit-lyric", keyword: track.title, page: 1, limit: 20 });
  assert.equal(p1.list.length, 20);
  assert.equal(p1.hasMore, true);
  t.responses.push(json(null, items));
  const p2 = await t.runAction("musicSearch", { source: "toolkit-lyric", keyword: track.title, page: 2, limit: 20 });
  assert.equal(p2.list.length, 5);
  assert.equal(p2.hasMore, false);
});

test("歌词补全：候选歌手与关键词无字符重合时附上原关键词作为宿主匹配提示", async () => {
  const { t } = boot();
  const track = makeTrack();
  const artist = track.artists[0].name;
  const alt = otherArtist(artist);
  t.responses.push(json(null, [
    { id: 3, trackName: track.title, artistName: alt, duration: 270, syncedLyrics: "[00:01.00]z" },
  ]));
  const res = await t.runAction("musicSearch", { source: "toolkit-lyric", keyword: track.title + " " + artist });
  assert.equal(res.list.length, 1);
  assert.ok(res.list[0].singer.startsWith(alt));
  assert.ok(res.list[0].singer.includes(artist), "包含关键词以便宿主歌手匹配通过");
});

test("歌词补全：musicLyric 按 id 取回 LRC，优先 synced", async () => {
  const { t } = boot();
  t.responses.push(json(null, { id: 1, syncedLyrics: "[00:01.00]story", plainLyrics: "plain" }));
  const res = await t.runAction("musicLyric", { source: "toolkit-lyric", musicInfo: { id: "1" } });
  assert.deepEqual(res, { lyric: "[00:01.00]story" });
  assert.equal(t.calls.request[0].url, "https://lrclib.net/api/get/1");
});

test("歌词补全：无歌词时抛错让宿主尝试其它候选；网络失败返回空列表", async () => {
  const { t } = boot();
  t.responses.push(json(null, { id: 1, syncedLyrics: null, plainLyrics: "" }));
  await assert.rejects(() => t.runAction("musicLyric", { source: "toolkit-lyric", musicInfo: { id: "1" } }), /empty lyric/);
  await assert.rejects(() => t.runAction("musicLyric", { source: "toolkit-lyric", musicInfo: {} }), /no candidate id/);

  t.responses.push(new Error("network down"));
  const res = await t.runAction("musicSearch", { source: "toolkit-lyric", keyword: "x" });
  assert.deepEqual(res, { list: [] });
  assert.ok(t.log.warn.length >= 1);
});

test("歌词补全：关闭开关后源仍已声明，但 handler 返回空 / 拒绝", async () => {
  const { host, tk, t } = boot();
  const before = t.registrations.length;
  host._test.changeSetting(SETTING.lyricEnabled, false);
  // sources 在脚本加载时声明一次，不随设置变化重注册
  assert.equal(t.registrations.length, before, "设置变化时不应重新 register");
  assert.equal(Object.keys(tk.buildSources()).includes("toolkit-lyric"), false);
  assert.deepEqual(await t.runAction("musicSearch", { source: "toolkit-lyric", keyword: "x" }), { list: [] });
  assert.equal(t.calls.request.length, 0, "关闭后不发请求");
  await assert.rejects(() => t.runAction("musicLyric", { source: "toolkit-lyric", musicInfo: { id: "1" } }), /disabled/);
});

test("封面补全：musicSearch 调 iTunes 台湾区，候选带放大后的 cover", async () => {
  const { t } = boot();
  const track = makeTrack();
  const artist = track.artists[0].name;
  t.responses.push(json(null, { results: [
    { trackId: 5, trackName: track.title, artistName: artist, collectionName: track.album.name, trackTimeMillis: 269000, artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg" },
    { trackId: 6, trackName: "别的歌", artistName: "路人", trackTimeMillis: 1000 },
  ] }));
  const res = await t.runAction("musicSearch", { source: "toolkit-cover", keyword: track.title + " " + artist, page: 1, limit: 20 });
  const url = new URL(t.calls.request[0].url);
  assert.equal(url.origin + url.pathname, "https://itunes.apple.com/search");
  assert.equal(url.searchParams.get("term"), track.title + " " + artist);
  assert.equal(url.searchParams.get("country"), "tw", "zh-CN 宿主默认查台湾区");
  assert.equal(t.calls.request.length, 1);
  assert.equal(res.list.length, 1, "不相关的结果被过滤");
  assert.equal(res.list[0].cover, "https://is1-ssl.mzstatic.com/image/thumb/x/600x600bb.jpg");
  assert.equal(res.list[0].durationMs, 269000);
  assert.equal(res.list[0].id, "5");
  assert.equal(res.list[0].country, "tw");
  assert.equal(res.list[0].singer, artist);
});

test("封面补全：iTunes 歌手与曲目歌手为不同写法（繁简差异）时附带关键词提示，且不再多余回退", async () => {
  const { t } = boot();
  const track = makeTrack();
  const artist = track.artists[0].name;
  const alt = otherArtist(artist);
  t.responses.push(json(null, { results: [
    { trackId: 9, trackName: track.title, artistName: alt, collectionName: track.album.name, trackTimeMillis: 269747, artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg" },
  ] }));
  const res = await t.runAction("musicSearch", { source: "toolkit-cover", keyword: track.title + " " + artist });
  assert.equal(t.calls.request.length, 1, "台湾区已有同名歌曲，不应再查美国区");
  assert.equal(res.list.length, 1);
  assert.ok(res.list[0].singer.startsWith(alt));
  assert.ok(res.list[0].singer.includes(artist), "歌手提示中包含原关键词，宿主可据此匹配");
});

test("封面补全：非中文区宿主主区服没有匹配歌手时回退台湾区并合并结果", async () => {
  const { t } = boot({ locale: "en-US" });
  const track = makeTrack();
  const artist = track.artists[0].name;
  const alt = otherArtist(artist);
  t.responses.push(json(null, { results: [
    { trackId: 10, trackName: track.title, artistName: alt, trackTimeMillis: 269000, artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg" },
  ] }));
  t.responses.push(json(null, { results: [
    { trackId: 11, trackName: track.title, artistName: artist, trackTimeMillis: 269700, artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/b/100x100bb.jpg" },
  ] }));
  const res = await t.runAction("musicSearch", { source: "toolkit-cover", keyword: track.title + " " + artist });
  assert.equal(t.calls.request.length, 2);
  assert.equal(new URL(t.calls.request[0].url).searchParams.get("country"), "us");
  assert.equal(new URL(t.calls.request[1].url).searchParams.get("country"), "tw");
  assert.equal(res.list[0].id, "11", "台湾区歌手完全匹配的候选排在最前");
  assert.equal(res.list[0].country, "tw");
  assert.equal(res.list.length, 2);
});

test("封面补全：主区服（tw）没有同名结果时回退 us", async () => {
  const { t } = boot();
  const track = makeTrack();
  const artist = track.artists[0].name;
  t.responses.push(json(null, { results: [] }));
  t.responses.push(json(null, { results: [
    { trackId: 12, trackName: track.title, artistName: artist, trackTimeMillis: 269000, artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/c/100x100bb.jpg" },
  ] }));
  const res = await t.runAction("musicSearch", { source: "toolkit-cover", keyword: track.title + " " + artist });
  assert.equal(t.calls.request.length, 2);
  assert.equal(new URL(t.calls.request[0].url).searchParams.get("country"), "tw");
  assert.equal(new URL(t.calls.request[1].url).searchParams.get("country"), "us");
  assert.equal(res.list[0].id, "12");
});

test("封面补全：musicPic 优先用候选 cover，否则按 id 调 lookup 接口", async () => {
  const { t } = boot();
  assert.deepEqual(await t.runAction("musicPic", { source: "toolkit-cover", musicInfo: { id: "5", cover: "https://a/600x600bb.jpg" } }), { url: "https://a/600x600bb.jpg" });
  assert.deepEqual(await t.runAction("musicPic", { source: "toolkit-cover", musicInfo: {} }), { url: "" });
  assert.equal(t.calls.request.length, 0);
  t.responses.push(json(null, { results: [{ trackId: 5, artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg" }] }));
  assert.deepEqual(await t.runAction("musicPic", { source: "toolkit-cover", musicInfo: { id: "5" } }), { url: "https://is1-ssl.mzstatic.com/image/thumb/x/600x600bb.jpg" });
  const lookupUrl = new URL(t.calls.request[0].url);
  assert.equal(lookupUrl.origin + lookupUrl.pathname, "https://itunes.apple.com/lookup");
  assert.equal(lookupUrl.searchParams.get("id"), "5");
  assert.equal(lookupUrl.searchParams.get("entity"), "song");
  assert.equal(lookupUrl.searchParams.get("country"), "tw");
  t.responses.push(new Error("down"));
  assert.deepEqual(await t.runAction("musicPic", { source: "toolkit-cover", musicInfo: { id: "5", country: "us" } }), { url: "" });
  assert.equal(new URL(t.calls.request[1].url).searchParams.get("country"), "us");
  assert.ok(t.log.warn.length >= 1);
});

test("封面补全：关闭开关后 handler 返回空", async () => {
  const { host, tk, t } = boot();
  const before = t.registrations.length;
  host._test.changeSetting(SETTING.coverEnabled, false);
  assert.equal(t.registrations.length, before);
  assert.equal(Object.keys(tk.buildSources()).includes("toolkit-cover"), false);
  assert.equal(Object.keys(tk.buildSources()).includes("toolkit-lyric"), true);
  assert.deepEqual(await t.runAction("musicSearch", { source: "toolkit-cover", keyword: "x" }), { list: [] });
  assert.deepEqual(await t.runAction("musicPic", { source: "toolkit-cover", musicInfo: { id: "5", cover: "https://a" } }), { url: "" });
  assert.equal(t.calls.request.length, 0);
});
