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
  assert.equal(host.manifest.version, "2.4.0");
  assert.equal(host.manifest.apiLevel, 5);
  assert.deepEqual(host.manifest.grants.slice().sort(), ["api", "control", "network", "ui"]);
  assert.equal(host.manifest.grants.includes("library"), false);
  assert.equal(host.manifest.grants.includes("api"), true, "评论工具通过宿主 api.call 读取热门评论");

  await host.flush(25);
  assert.equal(host.ready(), true);
  assert.equal(host._test.pendingPrimes, 0, "初始快照应已送达并被消费");
  const reg = host._test.registration;
  assert.equal(reg.controls, true);
  assert.deepEqual(reg.events, ["trackChange", "playStateChange"]);
  assert.equal(reg.settings.length, 7);
  assert.ok(reg.settings.some((s) => s.key === SETTING.commentFullscreenEnabled && s.default === true));
  assert.ok(reg.settings.some((s) => s.key === SETTING.lyricEnabled));
  assert.ok(reg.settings.some((s) => s.key === SETTING.coverEnabled));
  assert.ok(reg.settings.some((s) => s.key === SETTING.volumeEnabled));
  assert.equal(reg.settings.some((s) => s.key === "sleepMenuEnabled"), false);
  assert.equal(reg.settings.some((s) => s.key === "historyEnabled"), false);
  assert.equal(reg.settings.some((s) => s.key === "fadeInEnabled"), false);
  assert.deepEqual(reg.menus.map((m) => m.id), [MENU.commentCopyHot, MENU.similarSongs, MENU.blockTrack, MENU.similarRoam, MENU.copyQueue, MENU.artistHot, MENU.podcastLatest, MENU.stopAfterQueue, MENU.blockArtist, MENU.clearBlocked]);
  assert.deepEqual(Object.keys(host._test.sources).sort(), ["toolkit-cover", "toolkit-lyric", "toolkit-podcast"]);
  assert.ok(host._test.sources["toolkit-lyric"] && host._test.sources["toolkit-cover"] && host._test.sources["toolkit-podcast"]);
  assert.deepEqual(Array.from(host._test.sources["toolkit-podcast"].actions), ["musicSearch", "musicUrl", "musicLyric"]);
  assert.ok(host._test.logs.some((l) => l.level === "info" && String(l.args[0]).includes("ready")));
});

test("host-sim：复制热门评论走宿主 api.call 与菜单校验；设置变化不触发重注册", async () => {
  const calls = [];
  const host = loadPlugin({
    request: noNetwork,
    api: (platform, name, params) => {
      calls.push({ platform, name, params });
      return {
        ok: true,
        body: { hotComments: [{ user: { nickname: "甲" }, content: "好听", likedCount: 3 }] },
      };
    },
  });
  await host.flush(25);
  const track = makeTrack();
  const res = await host.invokeMenu(MENU.commentCopyHot, track);
  assert.equal(res.toast, "已复制 1 条热门评论");
  assert.match(res.copyText, /^《晴天》/);
  assert.match(res.copyText, /1\. 甲：好听（赞 3）/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].platform, "netease");
  assert.equal(calls[0].name, "comment_hot");
  assert.equal(calls[0].params.id, String(track.id));
  assert.equal(calls[0].params.limit, 20);
  await assert.rejects(() => host.invokeMenu("not-a-menu", track), /menu not registered/);

  const before = host._test.calls.register;
  host.updateSetting(SETTING.volumeMax, 60);
  host.updateSetting(SETTING.commentFullscreenEnabled, false);
  host.updateSetting(SETTING.commentFullscreenEnabled, true);
  assert.equal(host._test.calls.register, before, "设置变化不调用 register");
  await host.flush(20);
  assert.equal(host._test.pendingPrimes, 0);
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

test("host-sim：相似歌曲菜单走 request + 宿主 addToQueue，QQ 曲目走 searchOnline 选种子", async () => {
  const router = makeRouter()
    .on((u) => u.hostname === "music.163.com" && u.pathname === "/api/discovery/simiSong", (u, opts) => {
      assert.equal(opts.method, "POST");
      assert.equal(opts.headers["Content-Type"], "application/x-www-form-urlencoded");
      const params = new URLSearchParams(opts.body);
      const seed = params.get("songid");
      assert.equal(params.get("limit"), "20");
      assert.equal(params.get("offset"), "0");
      return {
        code: 200,
        songs: [
          {
            id: Number(seed) + 1000,
            name: "相似" + seed,
            duration: 200000,
            artists: [{ id: 1, name: "甲歌手" }],
            album: { id: 2, name: "专辑", picUrl: "https://p1.music.126.net/a.jpg" },
            fee: 0,
            mark: 0,
          },
        ],
      };
    });
  const host = loadPlugin({
    request: router.request,
    searchOnline: (options) => {
      assert.equal(options.platform, "netease");
      assert.equal(options.query, "晴天 甲歌手");
      assert.equal(options.limit, 10);
      return {
        platform: "netease",
        page: 1,
        total: 1,
        hasMore: false,
        tracks: [{ id: "321", source: "qqmusic", title: "晴天", artists: [{ id: "1", name: "甲歌手" }], duration: 269000 }],
      };
    },
  });
  await host.flush(25);

  const qqTrack = makeTrack({
    id: "qq1",
    source: "qqmusic",
    title: "晴天",
    artists: [{ id: "1", name: "甲歌手" }],
    duration: 269000,
  });
  const res = await host.invokeMenu(MENU.similarSongs, qqTrack);
  // L1 返回 1 首（种子 321 → 1321），不足 20 首再以 1321 做 L2 得 2321，共 2 首
  assert.equal(res.toast, "已加入 2 首相似歌曲");
  assert.equal(host._test.calls.searchOnline.length, 1);
  assert.equal(host._test.calls.addToQueue.length, 1);
  assert.equal(host._test.calls.addToQueue[0].position, "next");
  assert.deepEqual(host._test.calls.addToQueue[0].tracks.map((t) => t.id), ["1321", "2321"]);
  assert.equal(host._test.calls.addToQueue[0].tracks[0].cover, "https://p1.music.126.net/a.jpg?param=300y300");
});
