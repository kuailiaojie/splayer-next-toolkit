"use strict";

/**
 * 对照真实宿主源码实现的 `host-sim` 集成测试（不联网）：
 * 加载真正的 dist 产物，走宿主 loader / 权限门控 / register / 补发快照 /
 * metadata.ts 的 musicSearch → pickBestCandidate → musicLyric/musicPic 流程。
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadPlugin } = require("./helpers/host-sim");
const { makeTrack } = require("./helpers/fake-host");
const { MENU, SETTING } = require("../src/core/constants");

function otherArtist(artist) {
  return artist === "周杰倫" ? "周杰伦" : "周杰倫";
}

function makeRouter() {
  const routes = [];
  const log = [];
  async function request(url, opts) {
    const parsed = new URL(url);
    log.push({ url, parsed, opts });
    for (const route of routes) {
      if (route.match(parsed)) {
        const out = route.respond(parsed, opts);
        if (out instanceof Error) throw out;
        if (out && typeof out === "object" && typeof out.status === "number") return out;
        return { status: 200, headers: {}, body: out };
      }
    }
    throw new Error("unexpected request: " + url);
  }
  return {
    request,
    log,
    on(match, respond) { routes.push({ match, respond }); return this; },
  };
}

const noNetwork = async (url) => { throw new Error("unexpected network request: " + url); };

test("host-sim：按真实 loader 规则解析 dist 清单，就绪后注册并能消费初始快照", async () => {
  const host = loadPlugin({ request: noNetwork });
  assert.equal(host.manifest.id, "kxin.splayer-next-toolkit");
  assert.equal(host.manifest.version, "1.1.0");
  assert.equal(host.manifest.apiLevel, 5);
  assert.deepEqual(host.manifest.grants.slice().sort(), ["api", "control", "network", "ui"]);
  assert.equal(host.manifest.grants.includes("library"), false);
  assert.equal(host.manifest.grants.includes("api"), true, "评论工具通过宿主 api.call 读取热门评论");

  await host.flush(25);
  assert.equal(host.ready(), true);
  assert.equal(host._test.pendingPrimes, 0, "初始快照应已送达并被消费");
  const reg = host._test.registration;
  assert.equal(reg.controls, true);
  assert.deepEqual(reg.events, ["trackChange", "lyricChange", "lineChange", "playStateChange"]);
  assert.ok(reg.settings.some((s) => s.key === SETTING.sleepMenuEnabled));
  assert.ok(reg.settings.some((s) => s.key === SETTING.fadeInEnabled));
  assert.ok(reg.menus.some((m) => m.id === MENU.copyTitleArtists));
  assert.ok(host._test.sources["toolkit-lyric"] && host._test.sources["toolkit-cover"]);
  assert.ok(host._test.logs.some((l) => l.level === "info" && String(l.args[0]).includes("ready")));
});

test("host-sim：菜单点击走宿主权限与注册清单校验；仅切换菜单开关才重新注册", async () => {
  const host = loadPlugin({ request: noNetwork });
  await host.flush(25);
  const track = makeTrack();
  const titleRes = await host.invokeMenu(MENU.copyTitleArtists, track);
  assert.equal(titleRes.copyText, track.title + " - " + track.artists[0].name);
  assert.equal(titleRes.toast, "已复制歌名和歌手");
  const linkRes = await host.invokeMenu(MENU.copyLink, track);
  assert.equal(linkRes.copyText, track.title + " - " + track.artists[0].name + "\nhttps://music.163.com/song?id=" + track.id);
  await assert.rejects(() => host.invokeMenu("not-a-menu", track), /menu not registered/);

  const before = host._test.calls.register;
  host.updateSetting(SETTING.sleepFadeSeconds, 5);
  host.updateSetting(SETTING.volumeMax, 60);
  assert.equal(host._test.calls.register, before, "非菜单设置变化不调用 register");
  await host.flush(20);
  assert.equal(host._test.pendingPrimes, 0);

  host.updateSetting(SETTING.sleepMenuEnabled, false);
  assert.equal(host._test.calls.register, before + 1);
  await host.flush(25);
  assert.equal(host._test.pendingPrimes, 0, "重注册后的宿主补发快照也被消费");
  assert.equal(host._test.registration.menus.some((m) => m.id === MENU.sleepStart), false);
  assert.ok(host._test.registration.menus.some((m) => m.id === MENU.historyMore), "最近播放菜单仍保留");
  await assert.rejects(() => host.invokeMenu(MENU.sleepStart, track), /menu not registered/);
});

test("host-sim：歌词补全端到端（musicSearch → 宿主 pickBestCandidate → musicLyric）", async () => {
  const track = makeTrack({ id: "lyric-1", title: "晴天", duration: 270000, cover: "" });
  const artist = track.artists[0].name;
  const alt = otherArtist(artist);
  const router = makeRouter()
    .on((u) => u.hostname === "lrclib.net" && u.pathname === "/api/search", (u) => {
      assert.equal(u.searchParams.get("q"), track.title + " " + artist);
      return [
        { id: 111, trackName: track.title, artistName: alt, albumName: track.album.name, duration: 269.7, syncedLyrics: "[00:01.00]alt" },
        { id: 112, trackName: track.title, artistName: artist, albumName: track.album.name, duration: 270, syncedLyrics: "[00:01.00]good" },
      ];
    })
    .on((u) => u.hostname === "lrclib.net" && u.pathname === "/api/get/112", () => ({
      id: 112,
      syncedLyrics: "[00:01.00]good lyric",
      plainLyrics: "good lyric",
    }));
  const host = loadPlugin({ request: router.request });
  await host.flush(25);

  const res = await host.matchLyric(track, "toolkit-lyric");
  assert.ok(res, "宿主应匹配到歌词候选");
  assert.equal(res.lyric, "[00:01.00]good lyric");
  const urls = host._test.requestLog.map((r) => r.url);
  assert.equal(urls.length, 2, "搜索 + 取歌词各一次");
  assert.match(urls[0], /^https:\/\/lrclib\.net\/api\/search\?q=/);
  assert.match(urls[1], /^https:\/\/lrclib\.net\/api\/get\/112$/);
});

test("host-sim：歌词候选歌手与曲目为不同写法时，宿主匹配器仍能选中并取到歌词", async () => {
  const track = makeTrack({ id: "lyric-2", title: "晴天", duration: 270000, cover: "" });
  const artist = track.artists[0].name;
  const alt = otherArtist(artist);
  const router = makeRouter()
    .on((u) => u.hostname === "lrclib.net" && u.pathname === "/api/search", () =>
      [{ id: 221, trackName: track.title, artistName: alt, albumName: track.album.name, duration: 270, syncedLyrics: "[00:02.00]hint" }],
    )
    .on((u) => u.hostname === "lrclib.net" && u.pathname === "/api/get/221", () => ({
      id: 221,
      syncedLyrics: "[00:02.00]hint lyric",
      plainLyrics: "",
    }));
  const host = loadPlugin({ request: router.request });
  await host.flush(25);

  const res = await host.matchLyric(track, "toolkit-lyric");
  assert.ok(res, "如果候选 singer 不带匹配提示，宿主 pickBestCandidate 会因歌手不匹配返回 null");
  assert.equal(res.lyric, "[00:02.00]hint lyric");
});

test("host-sim：封面补全端到端（iTunes 台湾区差异歌手 → cover 候选 → musicPic）", async () => {
  const track = makeTrack({ id: "cover-1", title: "晴天", duration: 270000, cover: "" });
  const artist = track.artists[0].name;
  const alt = otherArtist(artist);
  const router = makeRouter().on((u) => u.hostname === "itunes.apple.com" && u.pathname === "/search", (u) => {
    assert.equal(u.searchParams.get("country"), "tw");
    assert.equal(u.searchParams.get("term"), track.title + " " + artist);
    return {
      results: [
        { trackId: 777, trackName: track.title, artistName: alt, collectionName: track.album.name, trackTimeMillis: 269747, artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg" },
      ],
    };
  });
  const host = loadPlugin({ request: router.request, locale: "zh-CN" });
  await host.flush(25);

  const res = await host.matchCover(track, "toolkit-cover");
  assert.ok(res, "宿主应通过 pickBestCandidate 选中候选并取得封面");
  assert.equal(res.url, "https://is1-ssl.mzstatic.com/image/thumb/x/600x600bb.jpg");
  assert.equal(host._test.requestLog.length, 1, "台湾区一次搜索即可");
});

test("host-sim：英文宿主封面补全回退台湾区；候选无 cover 时 musicPic 走 lookup 接口", async () => {
  const track = makeTrack({ id: "cover-2", title: "晴天", duration: 270000, cover: "" });
  const artist = track.artists[0].name;
  const alt = otherArtist(artist);
  const router = makeRouter()
    .on((u) => u.hostname === "itunes.apple.com" && u.pathname === "/search" && u.searchParams.get("country") === "us", () => ({
      results: [
        { trackId: 31, trackName: track.title, artistName: alt, trackTimeMillis: 269000, artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg" },
      ],
    }))
    .on((u) => u.hostname === "itunes.apple.com" && u.pathname === "/search" && u.searchParams.get("country") === "tw", () => ({
      results: [
        { trackId: 32, trackName: track.title, artistName: artist, collectionName: track.album.name, trackTimeMillis: 269747 },
      ],
    }))
    .on((u) => u.hostname === "itunes.apple.com" && u.pathname === "/lookup", (u) => {
      assert.equal(u.searchParams.get("id"), "32");
      assert.equal(u.searchParams.get("country"), "tw");
      return {
        results: [
          { trackId: 32, artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/b/100x100bb.jpg" },
        ],
      };
    });
  const host = loadPlugin({ request: router.request, locale: "en-US" });
  await host.flush(25);

  const res = await host.matchCover(track, "toolkit-cover");
  assert.ok(res);
  assert.equal(res.url, "https://is1-ssl.mzstatic.com/image/thumb/b/600x600bb.jpg");
  const urls = host._test.requestLog.map((r) => r.url);
  assert.equal(urls.length, 3, "us 搜索 → tw 回退搜索 → lookup 取封面");
  assert.equal(new URL(urls[0]).searchParams.get("country"), "us");
  assert.equal(new URL(urls[1]).searchParams.get("country"), "tw");
  assert.match(urls[2], /^https:\/\/itunes\.apple\.com\/lookup\?/);
});

test("host-sim：真实播放事件顺序（trackChange 先于 playing）也能记录历史并正确触发播完暂停", async () => {
  const trackA = makeTrack({ id: "seed-a", title: "初始曲" });
  const trackB = makeTrack({ id: "real-b", title: "第一首" });
  const trackC = makeTrack({ id: "real-c", title: "第二首" });
  const host = loadPlugin({
    request: noNetwork,
    currentTrack: trackA,
    status: { state: "paused", volume: 0.5 },
  });
  await host.flush(25);
  // 初始快照（当前曲目 A）不写入历史
  assert.equal(await host._test.storage.get("playHistory"), undefined);
  assert.equal(host._test.calls.pause.length, 0);

  // 从暂停开始播放新曲 B：宿主先发 trackChange 再发 playStateChange(playing)
  host.playTrack(trackB);
  await host.flush(10);
  let history = JSON.parse(host._test.storage.get("playHistory"));
  assert.deepEqual(history.map((e) => e.id), ["real-b"], "首个真实曲目不能因事件顺序被漏记");

  // 从菜单直接选「播完当前歌曲后关闭」
  let res = await host.invokeMenu(MENU.sleepTrackEnd, trackB);
  assert.equal(res.toast, "播完这首歌后关闭");

  // 切换定时菜单开关 → 宿主重新补发当前曲目 B 的快照：不应暂停、不应刷新历史时间
  const firstPlayedAt = history[0].playedAt;
  host.updateSetting(SETTING.sleepMenuEnabled, false);
  await host.flush(30);
  assert.equal(host._test.pendingPrimes, 0);
  assert.equal(host._test.calls.pause.length, 0, "重注册快照不应触发播完暂停");
  history = JSON.parse(host._test.storage.get("playHistory"));
  assert.equal(history.length, 1);
  assert.equal(history[0].playedAt, firstPlayedAt, "重注册快照不应重复记录历史");

  // 重新打开定时开关并再次设置，真正切到下一首 C 时触发暂停并通知
  host.updateSetting(SETTING.sleepMenuEnabled, true);
  await host.flush(30);
  await host.invokeMenu(MENU.sleepTrackEnd, trackB);
  await host.flush(30); // 启动后菜单重注册的快照先消费掉
  host.playTrack(trackC, false);
  await host.flush(20);
  assert.equal(host._test.calls.pause.length, 1);
  assert.equal(host._test.notifications.length, 1);
  history = JSON.parse(host._test.storage.get("playHistory"));
  assert.deepEqual(history.map((e) => e.id), ["real-c", "real-b"]);
});

test("host-sim：关闭歌词 / 封面开关后宿主 source 合并仍在，但 handler 返回空且不发请求", async () => {
  const router = makeRouter();
  const host = loadPlugin({ request: router.request });
  await host.flush(25);
  host.updateSetting(SETTING.lyricEnabled, false);
  host.updateSetting(SETTING.coverEnabled, false);
  await host.flush(10);
  assert.ok(host._test.sources["toolkit-lyric"], "宿主侧已声明的 source 只增不减");
  assert.ok(host._test.sources["toolkit-cover"]);
  assert.deepEqual(await host.callAction("musicSearch", { source: "toolkit-lyric", keyword: "x" }), { list: [] });
  assert.deepEqual(await host.callAction("musicSearch", { source: "toolkit-cover", keyword: "x" }), { list: [] });
  assert.deepEqual(await host.callAction("musicPic", { source: "toolkit-cover", musicInfo: { id: "1", cover: "https://a" } }), { url: "" });
  assert.equal(router.log.length, 0);
});
