"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const { createToolkit } = require("../src/index");
const { SETTING } = require("../src/core/constants");

function boot() {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  return { host, tk, t: host._test };
}

function json(url, body) {
  return { status: 200, headers: {}, body: body, url: url };
}

test("歌词补全：musicSearch 调 LRCLIB，候选轻量且按时长/歌手排序", async () => {
  const { host, t } = boot();
  t.responses.push(json(null, [
    { id: 2, trackName: "晴天", artistName: "翻唱者", albumName: "X", duration: 269, syncedLyrics: "[00:01.00]x" },
    { id: 1, trackName: "晴天", artistName: "周杰伦", albumName: "叶惠美", duration: 269.4, syncedLyrics: "[00:01.00]y" },
  ]));
  const res = await t.runAction("musicSearch", { source: "toolkit-lyric", keyword: "晴天 周杰伦", page: 1, limit: 20 });
  // 宿主实际传入的 keyword 是 “歌名 歌手” 单空格拼接，应走 LRCLIB 自由文本 q 参数
  const params = new URL(t.calls.request[0].url).searchParams;
  assert.equal(params.get("q"), "晴天 周杰伦");
  assert.equal(params.has("track_name"), false);
  assert.equal(t.calls.request[0].options.responseType, "json");
  assert.equal(t.calls.request.length, 1, "有结果时不再重试");
  assert.deepEqual(res.list.map((c) => c.id), ["1", "2"], "歌手匹配的排前面");
  assert.equal(res.total, 2);
  assert.equal(res.hasMore, false);
  assert.deepEqual(res.list[0], { id: "1", name: "晴天", singer: "周杰伦", album: "叶惠美", durationMs: 269400 });
});

test("歌词补全：q 搜索无结果且关键词含分隔符时，退回结构化 track_name/artist_name", async () => {
  const { t } = boot();
  t.responses.push(json(null, []));
  t.responses.push(json(null, [{ id: 7, trackName: "晴天", artistName: "周杰伦", duration: 269 }]));
  const res = await t.runAction("musicSearch", { source: "toolkit-lyric", keyword: "晴天 - 周杰伦" });
  assert.equal(t.calls.request.length, 2);
  const p0 = new URL(t.calls.request[0].url).searchParams;
  const p1 = new URL(t.calls.request[1].url).searchParams;
  assert.equal(p0.get("q"), "晴天 - 周杰伦");
  assert.equal(p1.get("track_name"), "晴天");
  assert.equal(p1.get("artist_name"), "周杰伦");
  assert.equal(res.list[0].id, "7");
  assert.ok(t.log.warn.length === 0, "空结果不算错误");
});

test("歌词补全：单空格关键词全部无结果时直接返回空，不发结构化请求", async () => {
  const { t } = boot();
  t.responses.push(json(null, []));
  const res = await t.runAction("musicSearch", { source: "toolkit-lyric", keyword: "晴天 周杰伦" });
  assert.deepEqual(res, { list: [] });
  assert.equal(t.calls.request.length, 1);
});

test("歌词补全：分页", async () => {
  const { t } = boot();
  const items = [];
  for (let i = 0; i < 25; i++) items.push({ id: i, trackName: "晴天", artistName: "周杰伦", duration: 269 });
  t.responses.push(json(null, items));
  const p1 = await t.runAction("musicSearch", { source: "toolkit-lyric", keyword: "晴天", page: 1, limit: 20 });
  assert.equal(p1.list.length, 20);
  assert.equal(p1.hasMore, true);
  t.responses.push(json(null, items));
  const p2 = await t.runAction("musicSearch", { source: "toolkit-lyric", keyword: "晴天", page: 2, limit: 20 });
  assert.equal(p2.list.length, 5);
  assert.equal(p2.hasMore, false);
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
  host._test.changeSetting(SETTING.lyricEnabled, false);
  // sources 在脚本加载时声明一次，不随设置重注册
  assert.equal(Object.keys(tk.buildSources()).includes("toolkit-lyric"), false);
  const last = host._test.registrations[host._test.registrations.length - 1];
  assert.equal(last.sources, undefined, "设置变化时不应重注册 sources");
  assert.deepEqual(await t.runAction("musicSearch", { source: "toolkit-lyric", keyword: "x" }), { list: [] });
  assert.equal(t.calls.request.length, 0, "关闭后不发请求");
  await assert.rejects(() => t.runAction("musicLyric", { source: "toolkit-lyric", musicInfo: { id: "1" } }), /disabled/);
});

test("封面补全：musicSearch 调 iTunes，候选带放大后的 cover", async () => {
  const { t } = boot();
  t.responses.push(json(null, { results: [
    { trackId: 5, trackName: "晴天", artistName: "周杰伦", collectionName: "叶惠美", trackTimeMillis: 269000, artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg" },
    { trackId: 6, trackName: "别的歌", artistName: "路人", trackTimeMillis: 1000 },
  ] }));
  const res = await t.runAction("musicSearch", { source: "toolkit-cover", keyword: "晴天 周杰伦", page: 1, limit: 20 });
  assert.ok(t.calls.request[0].url.startsWith("https://itunes.apple.com/search?"));
  assert.match(t.calls.request[0].url, /term=/);
  assert.equal(res.list.length, 1, "不相关的结果被过滤");
  assert.equal(res.list[0].cover, "https://is1-ssl.mzstatic.com/image/thumb/x/600x600bb.jpg");
  assert.equal(res.list[0].durationMs, 269000);
  assert.equal(res.list[0].id, "5");
});

test("封面补全：musicPic 优先用候选 cover，否则按 id lookup", async () => {
  const { t } = boot();
  assert.deepEqual(await t.runAction("musicPic", { source: "toolkit-cover", musicInfo: { id: "5", cover: "https://a/600x600bb.jpg" } }), { url: "https://a/600x600bb.jpg" });
  assert.deepEqual(await t.runAction("musicPic", { source: "toolkit-cover", musicInfo: {} }), { url: "" });
  t.responses.push(json(null, { results: [{ trackId: 5, artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg" }] }));
  assert.deepEqual(await t.runAction("musicPic", { source: "toolkit-cover", musicInfo: { id: "5" } }), { url: "https://is1-ssl.mzstatic.com/image/thumb/x/600x600bb.jpg" });
  t.responses.push(new Error("down"));
  assert.deepEqual(await t.runAction("musicPic", { source: "toolkit-cover", musicInfo: { id: "5" } }), { url: "" });
});

test("封面补全：关闭开关后 handler 返回空", async () => {
  const { host, tk, t } = boot();
  host._test.changeSetting(SETTING.coverEnabled, false);
  assert.equal(Object.keys(tk.buildSources()).includes("toolkit-cover"), false);
  assert.equal(Object.keys(tk.buildSources()).includes("toolkit-lyric"), true);
  assert.deepEqual(await t.runAction("musicSearch", { source: "toolkit-cover", keyword: "x" }), { list: [] });
  assert.deepEqual(await t.runAction("musicPic", { source: "toolkit-cover", musicInfo: { id: "5", cover: "https://a" } }), { url: "" });
  assert.equal(t.calls.request.length, 0);
});
