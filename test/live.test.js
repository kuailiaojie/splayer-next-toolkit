"use strict";

/**
 * 可选的联网端到端验证（默认跳过；运行 `npm run test:live` 才会访问 LRCLIB / iTunes）。
 * 通过 host-sim 的完整流程（dist 产物 → musicSearch → 宿主 pickBestCandidate → musicLyric / musicPic）
 * 对真实接口验证歌词补全与封面补全，需联网环境。
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadPlugin } = require("./helpers/host-sim");
const { makeTrack } = require("./helpers/fake-host");

const LIVE = process.env.S2L_LIVE === "1";

async function bootLive(locale) {
  const host = loadPlugin({ locale: locale || "zh-CN" });
  await host.flush(40);
  return host;
}

function enTrack() {
  return makeTrack({
    id: "live-en",
    source: "netease",
    title: "Yellow",
    artists: [{ id: "a", name: "Coldplay" }],
    album: { id: "b", name: "Parachutes" },
    duration: 266773,
    cover: "",
  });
}

function jaTrack() {
  return makeTrack({
    id: "live-ja",
    source: "netease",
    title: "紅蓮華",
    artists: [{ id: "a", name: "LiSA" }],
    album: { id: "b", name: "紅蓮華" },
    duration: 233000,
    cover: "",
  });
}

function cnTrack() {
  return makeTrack({ id: "live-cn", source: "netease", title: "晴天", duration: 270000, cover: "" });
}

function assertLyricShape(res, label) {
  assert.ok(res && typeof res.lyric === "string" && res.lyric.length > 80, label + " 应返回可用歌词，实际：" + JSON.stringify(res));
  assert.match(res.lyric, /\d{2}:\d{2}/, label + " 歌词应带时间轴");
}

async function assertCoverUrl(url, label) {
  assert.ok(url && /^https:\/\//.test(url), label + " 应返回 https 封面 URL，实际：" + url);
  assert.match(url, /\/600x600bb\./, label + " 应放大为 600x600");
  // 实际下载一次，确认这个 URL 可用
  const res = await fetch(url, { method: "GET" });
  assert.equal(res.status, 200, label + " 封面 URL 应返回 200");
  assert.match(res.headers.get("content-type") || "", /^image\//, label + " 应返回图片");
  if (res.body && res.body.cancel) await res.body.cancel();
}

for (const item of [
  { label: "中文曲目", make: cnTrack },
  { label: "英文曲目", make: enTrack },
  { label: "日文曲目", make: jaTrack },
]) {
  test("live: " + item.label + "歌词补全（LRCLIB）", { skip: !LIVE, timeout: 45000 }, async () => {
    const host = await bootLive("zh-CN");
    const res = await host.matchLyric(item.make(), "toolkit-lyric");
    assertLyricShape(res, item.label);
  });

  test("live: " + item.label + "封面补全（iTunes）", { skip: !LIVE, timeout: 45000 }, async () => {
    const host = await bootLive("zh-CN");
    const res = await host.matchCover(item.make(), "toolkit-cover");
    assert.ok(res, item.label + " 应匹配到封面");
    await assertCoverUrl(res.url, item.label);
  });
}

test("live: 英文宿主 locale 下中文曲目通过台湾区回退拿到封面", { skip: !LIVE, timeout: 45000 }, async () => {
  const host = await bootLive("en-US");
  const res = await host.matchCover(cnTrack(), "toolkit-cover");
  assert.ok(res, "en-US 主区服缺少华语原曲时应回退台湾区并成功");
  await assertCoverUrl(res.url, "中文曲目（en-US 宿主）");
  const urls = host._test.requestLog.map((r) => r.url);
  assert.equal(urls.length, 2, "应请求 us 与 tw 两个区服");
  assert.equal(new URL(urls[0]).searchParams.get("country"), "us");
  assert.equal(new URL(urls[1]).searchParams.get("country"), "tw");
});
