"use strict";

/**
 * 播客搜索（网易云电台）单元与接线测试：
 * - 源声明、musicSearch 映射/去重/截断/分页/失败降级/并发上限
 * - musicUrl 的 level 映射、试听原样返回、失败降级
 * - musicLyric 的有/无/异常分支
 * - index 的源注册、musicSearch 分发与 musicUrl/musicLyric 非播客源返回空
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeHost } = require("./helpers/fake-host");
const {
  createPodcastSearch,
  SOURCE_KEY,
  SEARCH_URL,
  PROGRAM_URL,
} = require("../src/features/podcast-search");
const { createToolkit } = require("../src/index");

function jsonResponse(body, status) {
  return { status: status === undefined ? 200 : status, headers: {}, body: body };
}

function makeRadio(id, extra) {
  return Object.assign(
    {
      id: id,
      name: "电台" + id,
      picUrl: "http://p1.music.126.net/radio-" + id + ".jpg",
      category: "播客",
      dj: { nickname: "主播" + id },
      lastProgramId: 1000 + id,
      lastProgramName: "最新节目",
    },
    extra || {},
  );
}

function makeProgram(pid, songId, radioId, extra) {
  return Object.assign(
    {
      id: pid,
      name: "节目" + pid,
      duration: 180000 + pid,
      blurCoverUrl: "http://p1.music.126.net/program-" + pid + ".jpg",
      coverUrl: "https://p1.music.126.net/cover-" + pid + ".jpg",
      dj: { nickname: "主播" + radioId },
      radio: { id: radioId, name: "电台" + radioId },
      mainSong: { id: songId, name: "节目" + pid },
      feeScope: 0,
      existLyric: false,
    },
    extra || {},
  );
}

function pathOf(url) {
  const parsed = new URL(url);
  return parsed.origin + parsed.pathname;
}

function bootPodcast(handler) {
  const host = createFakeHost();
  const podcast = createPodcastSearch({ splayer: host });
  if (typeof handler === "function") host._test.setRequestHandler(handler);
  return { host, podcast, t: host._test };
}

/** 按 URL 路由的假请求：电台搜索 + byradio（programsByRadio 可为数组、函数或 Error） */
function makeRouter(options) {
  const opts = options || {};
  const calls = [];
  async function handler(url, requestOpts) {
    calls.push({ url: url, options: requestOpts || {} });
    const parsed = new URL(url);
    const path = parsed.origin + parsed.pathname;
    if (path === SEARCH_URL) {
      if (typeof opts.search === "function") return opts.search(parsed, requestOpts);
      if (opts.search instanceof Error) throw opts.search;
      if (opts.search !== undefined) return opts.search;
      return jsonResponse({
        code: 200,
        result: {
          djRadios: opts.radios || [],
          djRadiosCount: opts.count === undefined ? (opts.radios || []).length : opts.count,
        },
      });
    }
    if (path === PROGRAM_URL) {
      const radioId = parsed.searchParams.get("radioId");
      if (typeof opts.programs === "function") return opts.programs(radioId, parsed, requestOpts);
      const entry = opts.programs && opts.programs[radioId];
      if (entry instanceof Error) throw entry;
      if (typeof entry === "function") return entry(parsed, requestOpts);
      if (entry && typeof entry === "object" && typeof entry.status === "number") return entry;
      return jsonResponse({ code: 200, programs: Array.isArray(entry) ? entry : [] });
    }
    throw new Error("unexpected request: " + url);
  }
  return { handler: handler, calls: calls };
}

test("播客搜索：源声明 SOURCE_KEY / name / actions 恰为 musicSearch + musicUrl + musicLyric", () => {
  const { podcast } = bootPodcast();
  assert.equal(SOURCE_KEY, "toolkit-podcast");
  const sources = podcast.sources();
  assert.deepEqual(Object.keys(sources), ["toolkit-podcast"]);
  assert.equal(sources[SOURCE_KEY].name, "Toolkit 播客（网易云）");
  assert.deepEqual(sources[SOURCE_KEY].actions, ["musicSearch", "musicUrl", "musicLyric"]);
  assert.equal(sources[SOURCE_KEY].actions.includes("musicPic"), false);
});

test("播客搜索：空 keyword 直接返回空列表且不发请求", async () => {
  const { podcast, t } = bootPodcast(makeRouter().handler);
  assert.deepEqual(await podcast.onMusicSearch({ keyword: "   " }), { list: [] });
  assert.deepEqual(await podcast.onMusicSearch({}), { list: [] });
  assert.equal(t.calls.request.length, 0);
});

test("播客搜索：200 响应映射候选字段，cover 统一 https 化（blurCoverUrl / coverUrl / 电台 picUrl 回退）", async () => {
  const radios = [makeRadio(11), makeRadio(22)];
  const programs = {
    11: [
      makeProgram(1, 101, 11, {
        name: "第一期",
        duration: 123456,
        blurCoverUrl: "http://p1.music.126.net/blur-1.jpg",
        dj: { nickname: "主播甲" },
        radio: { id: 11, name: "电台甲" },
      }),
      makeProgram(2, 102, 11, { blurCoverUrl: "", coverUrl: "http://p1.music.126.net/cover-2.jpg" }),
    ],
    22: [
      makeProgram(3, "103", 22, { blurCoverUrl: "", coverUrl: "" }),
    ],
  };
  const router = makeRouter({ radios: radios, programs: programs });
  const { podcast, t } = bootPodcast(router.handler);

  const res = await podcast.onMusicSearch({ keyword: "故事", page: 1, limit: 10 });
  assert.equal(t.calls.request.length, 3, "1 次电台搜索 + 2 次 byradio");
  assert.equal(pathOf(t.calls.request[0].url), SEARCH_URL);
  const searchParams = new URL(t.calls.request[0].url).searchParams;
  assert.equal(searchParams.get("s"), "故事");
  assert.equal(searchParams.get("type"), "1009");
  assert.equal(searchParams.get("limit"), "10");
  assert.equal(searchParams.get("offset"), "0");
  assert.equal(t.calls.request[0].options.responseType, "json");
  assert.equal(t.calls.request[0].options.timeout, 10000);

  const radioIds = t.calls.request.slice(1).map((c) => {
    const parsed = new URL(c.url);
    assert.equal(parsed.origin + parsed.pathname, PROGRAM_URL);
    assert.equal(parsed.searchParams.get("limit"), "2");
    assert.equal(parsed.searchParams.get("offset"), "0");
    assert.equal(c.options.responseType, "json");
    assert.equal(c.options.timeout, 10000);
    return parsed.searchParams.get("radioId");
  });
  assert.deepEqual(radioIds.sort(), ["11", "22"]);

  assert.deepEqual(res.list, [
    {
      id: "101",
      name: "第一期",
      singer: "主播甲",
      album: "电台甲",
      durationMs: 123456,
      cover: "https://p1.music.126.net/blur-1.jpg",
    },
    {
      id: "102",
      name: "节目2",
      singer: "主播11",
      album: "电台11",
      durationMs: 180002,
      cover: "https://p1.music.126.net/cover-2.jpg",
    },
    {
      id: "103",
      name: "节目3",
      singer: "主播22",
      album: "电台22",
      durationMs: 180003,
      cover: "https://p1.music.126.net/radio-22.jpg",
    },
  ]);
  assert.equal(res.total, 2, "total 取 djRadiosCount");
  assert.equal(res.hasMore, false);
});

test("播客搜索：无 mainSong 或 mainSong.id 为空/0 的节目跳过", async () => {
  const radios = [makeRadio(1)];
  const programs = {
    1: [
      makeProgram(1, 201, 1),
      makeProgram(2, 0, 1),
      makeProgram(3, "0", 1),
      makeProgram(4, "", 1),
      makeProgram(5, null, 1, { mainSong: { id: null } }),
      makeProgram(6, 999, 1, { mainSong: null }),
      makeProgram(7, 999, 1, { mainSong: {} }),
      makeProgram(8, 208, 1),
    ],
  };
  const router = makeRouter({ radios: radios, programs: programs });
  const { podcast } = bootPodcast(router.handler);
  const res = await podcast.onMusicSearch({ keyword: "跳过", limit: 20 });
  assert.deepEqual(res.list.map((c) => c.id), ["201", "208"]);
});

test("播客搜索：同页按 mainSong.id 去重，保留先出现的一条", async () => {
  const radios = [makeRadio(1), makeRadio(2)];
  const programs = {
    1: [
      makeProgram(1, 301, 1, { name: "首次出现" }),
      makeProgram(2, 301, 1, { name: "同电台重复" }),
    ],
    2: [
      makeProgram(3, 301, 2, { name: "跨电台重复" }),
      makeProgram(4, 302, 2, { name: "不同节目" }),
    ],
  };
  const router = makeRouter({ radios: radios, programs: programs });
  const { podcast } = bootPodcast(router.handler);
  const res = await podcast.onMusicSearch({ keyword: "去重", limit: 20 });
  assert.deepEqual(res.list.map((c) => c.id), ["301", "302"]);
  assert.equal(res.list[0].name, "首次出现");
});

test("播客搜索：超过宿主 limit 截断；limit 超过 20 时请求 limit 取 20，offset 按页计算", async () => {
  const radios = [];
  const programs = {};
  for (let i = 1; i <= 20; i++) {
    radios.push(makeRadio(i));
    programs[i] = [makeProgram(i * 10 + 1, 5000 + i * 10 + 1, i, { name: "R" + i + "P1" }), makeProgram(i * 10 + 2, 5000 + i * 10 + 2, i, { name: "R" + i + "P2" })];
  }
  const router = makeRouter({ radios: radios, programs: programs, count: 100 });
  const { podcast } = bootPodcast(router.handler);

  const p1 = await podcast.onMusicSearch({ keyword: "分页", page: 1, limit: 3 });
  const searchCallsAfterP1 = router.calls.filter((c) => pathOf(c.url) === SEARCH_URL);
  const search1 = new URL(searchCallsAfterP1[0].url).searchParams;
  assert.equal(search1.get("limit"), "3");
  assert.equal(search1.get("offset"), "0");
  assert.deepEqual(p1.list.map((c) => c.name), ["R1P1", "R1P2", "R2P1"]);
  assert.equal(p1.total, 100);
  assert.equal(p1.hasMore, true);

  const p2 = await podcast.onMusicSearch({ keyword: "分页", page: 2, limit: 30 });
  const searchCalls = router.calls.filter((c) => pathOf(c.url) === SEARCH_URL);
  const search2 = new URL(searchCalls[1].url).searchParams;
  assert.equal(search2.get("limit"), "20", "宿主 limit 30 时请求上限 20");
  assert.equal(search2.get("offset"), "20", "offset = (page-1)*limit");
  assert.equal(p2.list.length, 30, "截断到宿主 limit（20 电台 × 2 期 > 30）");
  assert.equal(p2.total, 100);
});

test("播客搜索：djRadiosCount 缺省时 total 用 list.length；电台不足一页时 hasMore 为 false", async () => {
  const radios = [makeRadio(1)];
  const programs = { 1: [makeProgram(1, 601, 1)] };
  const router = makeRouter({
    search: jsonResponse({ code: 200, result: { djRadios: radios } }),
    programs: programs,
  });
  const { podcast } = bootPodcast(router.handler);
  const res = await podcast.onMusicSearch({ keyword: "缺省", limit: 20 });
  assert.equal(res.list.length, 1);
  assert.equal(res.total, 1);
  assert.equal(res.hasMore, false);
});

test("播客搜索：单个 byradio 抛错 / 非 2xx / code 非 200 只跳过该电台，告警聚合一次", async () => {
  const radios = [makeRadio(1), makeRadio(2), makeRadio(3), makeRadio(4)];
  const programs = {
    1: new Error("network down"),
    2: jsonResponse({ code: 200, programs: [] }, 500),
    3: jsonResponse({ code: 400, programs: [] }, 200),
    4: [makeProgram(4, 704, 4)],
  };
  const router = makeRouter({ radios: radios, programs: programs });
  const { podcast, t } = bootPodcast(router.handler);
  const res = await podcast.onMusicSearch({ keyword: "失败", limit: 20 });
  assert.deepEqual(res.list.map((c) => c.id), ["704"]);
  assert.equal(t.log.warn.length, 1, "多个电台失败只聚合告警一次");
});

test("播客搜索：电台搜索抛错 / HTTP 非 2xx / code 非 200 均告警一次并返回空列表", async () => {
  const cases = [
    new Error("timeout"),
    jsonResponse({ code: 200, result: { djRadios: [], djRadiosCount: 0 } }, 500),
    jsonResponse({ code: 400, result: { djRadios: [], djRadiosCount: 0 } }, 200),
  ];
  for (const outcome of cases) {
    const router = makeRouter({ search: outcome });
    const { podcast, t } = bootPodcast(router.handler);
    const res = await podcast.onMusicSearch({ keyword: "错误" });
    assert.deepEqual(res, { list: [] });
    assert.equal(t.log.warn.length, 1);
    assert.equal(t.calls.request.length, 1, "搜索失败后不再请求 byradio");
  }
});

test("播客搜索：byradio 并行并发不超过 5（12 个电台时峰值恰为 5）", async () => {
  const radios = [];
  const programs = {};
  for (let i = 1; i <= 12; i++) {
    radios.push(makeRadio(i));
    programs[i] = [makeProgram(i, 8000 + i, i)];
  }
  let active = 0;
  let peak = 0;
  let programCalls = 0;
  const router = makeRouter({
    radios: radios,
    programs: async function (radioId) {
      programCalls += 1;
      active += 1;
      if (active > peak) peak = active;
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return jsonResponse({ code: 200, programs: programs[radioId] });
    },
  });
  const { podcast } = bootPodcast(router.handler);
  const res = await podcast.onMusicSearch({ keyword: "并发", limit: 20 });
  assert.equal(programCalls, 12);
  assert.equal(peak, 5, "并发应达到但不超过 5");
  assert.ok(peak <= 5);
  assert.equal(res.list.length, 12);
});

test("播客搜索：musicUrl 五档 quality 映射与 song_url 参数，返回 {url, quality}", async () => {
  const cases = [
    ["hi-res", "hires"],
    ["lossless", "lossless"],
    ["hq", "exhigh"],
    ["sq", "higher"],
    ["lq", "standard"],
  ];
  for (const item of cases) {
    const host = createFakeHost();
    const podcast = createPodcastSearch({ splayer: host });
    host._test.apiResponses.push({
      ok: true,
      status: 200,
      body: { data: [{ url: "https://m7.music.126.net/" + item[0] + ".mp3", freeTrialInfo: null }] },
    });
    const res = await podcast.onMusicUrl({
      source: SOURCE_KEY,
      quality: item[0],
      musicInfo: { id: 42 },
    });
    assert.deepEqual(res, { url: "https://m7.music.126.net/" + item[0] + ".mp3", quality: item[0] });
    assert.deepEqual(host._test.calls.api, [
      { platform: "netease", name: "song_url", params: { id: "42", level: item[1] } },
    ]);
    assert.equal(host._test.log.warn.length, 0);
  }
});

test("播客搜索：musicUrl 未知 quality 默认 exhigh；试听地址原样返回并带 quality", async () => {
  const host = createFakeHost();
  const podcast = createPodcastSearch({ splayer: host });
  host._test.apiResponses.push({
    ok: true,
    body: { data: [{ url: "https://m7.music.126.net/trial.mp3", freeTrialInfo: { start: 0, end: 30 } }] },
  });
  const res = await podcast.onMusicUrl({
    source: SOURCE_KEY,
    quality: "unknown",
    musicInfo: { id: "99" },
  });
  assert.deepEqual(res, { url: "https://m7.music.126.net/trial.mp3", quality: "unknown" });
  assert.equal(host._test.calls.api[0].params.level, "exhigh");
});

test("播客搜索：musicUrl data[0].url 为空 / ok false / 缺 id 返回 {url:\"\"}，api.call 抛错告警", async () => {
  const host = createFakeHost();
  const podcast = createPodcastSearch({ splayer: host });

  host._test.apiResponses.push({ ok: true, body: { data: [{}] } });
  assert.deepEqual(await podcast.onMusicUrl({ source: SOURCE_KEY, quality: "hq", musicInfo: { id: 1 } }), { url: "" });

  host._test.apiResponses.push({ ok: true, body: { data: [{ url: "" }] } });
  assert.deepEqual(await podcast.onMusicUrl({ source: SOURCE_KEY, quality: "hq", musicInfo: { id: 1 } }), { url: "" });

  host._test.apiResponses.push({ ok: false, body: { data: [{ url: "https://m7.music.126.net/x.mp3" }] } });
  assert.deepEqual(await podcast.onMusicUrl({ source: SOURCE_KEY, quality: "hq", musicInfo: { id: 1 } }), { url: "" });
  assert.equal(host._test.log.warn.length, 0);

  const beforeMissing = host._test.calls.api.length;
  assert.deepEqual(await podcast.onMusicUrl({ source: SOURCE_KEY, quality: "hq", musicInfo: {} }), { url: "" });
  assert.deepEqual(await podcast.onMusicUrl({ source: SOURCE_KEY, quality: "hq" }), { url: "" });
  assert.equal(host._test.calls.api.length, beforeMissing, "缺 id 不调用 api.call");

  host._test.apiResponses.push(new Error("api down"));
  assert.deepEqual(await podcast.onMusicUrl({ source: SOURCE_KEY, quality: "hq", musicInfo: { id: "1" } }), { url: "" });
  assert.equal(host._test.log.warn.length, 1);
});

test("播客搜索：musicLyric 返回主歌词与翻译，参数为 {id}", async () => {
  const host = createFakeHost();
  const podcast = createPodcastSearch({ splayer: host });
  host._test.apiResponses.push({
    ok: true,
    body: {
      lrc: { lyric: "[00:00.00]主歌词" },
      tlyric: { lyric: "[00:00.00]translation" },
    },
  });
  const res = await podcast.onMusicLyric({ source: SOURCE_KEY, musicInfo: { id: "77" } });
  assert.deepEqual(res, { lyric: "[00:00.00]主歌词", tlyric: "[00:00.00]translation" });
  assert.deepEqual(host._test.calls.api, [
    { platform: "netease", name: "lyric", params: { id: "77" } },
  ]);
});

test("播客搜索：musicLyric 只有主歌词时 tlyric 为 undefined；无歌词 / ok false 返回 {lyric:\"\"}", async () => {
  const host = createFakeHost();
  const podcast = createPodcastSearch({ splayer: host });

  host._test.apiResponses.push({ ok: true, body: { lrc: { lyric: "[00:01.00]只有主歌词" } } });
  const onlyLrc = await podcast.onMusicLyric({ source: SOURCE_KEY, musicInfo: { id: "1" } });
  assert.equal(onlyLrc.lyric, "[00:01.00]只有主歌词");
  assert.equal(onlyLrc.tlyric, undefined);

  host._test.apiResponses.push({ ok: true, body: { lrc: { lyric: "" }, tlyric: { lyric: "x" } } });
  assert.deepEqual(await podcast.onMusicLyric({ source: SOURCE_KEY, musicInfo: { id: "1" } }), { lyric: "" });

  host._test.apiResponses.push({ ok: true, body: {} });
  assert.deepEqual(await podcast.onMusicLyric({ source: SOURCE_KEY, musicInfo: { id: "1" } }), { lyric: "" });

  host._test.apiResponses.push({ ok: false, body: { lrc: { lyric: "should ignore" } } });
  assert.deepEqual(await podcast.onMusicLyric({ source: SOURCE_KEY, musicInfo: { id: "1" } }), { lyric: "" });

  assert.equal(host._test.log.warn.length, 0, "没有歌词属正常情况，不告警");
});

test("播客搜索：musicLyric 缺 id 返回空且不请求；api.call 抛错告警一次返回 {lyric:\"\"}", async () => {
  const host = createFakeHost();
  const podcast = createPodcastSearch({ splayer: host });
  assert.deepEqual(await podcast.onMusicLyric({ source: SOURCE_KEY, musicInfo: {} }), { lyric: "" });
  assert.deepEqual(await podcast.onMusicLyric({ source: SOURCE_KEY }), { lyric: "" });
  assert.equal(host._test.calls.api.length, 0);

  host._test.apiResponses.push(new Error("api down"));
  assert.deepEqual(await podcast.onMusicLyric({ source: SOURCE_KEY, musicInfo: { id: "1" } }), { lyric: "" });
  assert.equal(host._test.log.warn.length, 1);
});

test("index 集成：注册 toolkit-podcast 源，musicSearch/musicUrl/musicLyric 分发到播客且非播客源返回空", async () => {
  const host = createFakeHost();
  const router = makeRouter({
    radios: [makeRadio(1)],
    programs: { 1: [makeProgram(1, 901, 1)] },
  });
  host._test.setRequestHandler(router.handler);
  const tk = createToolkit({ splayer: host });
  tk.start();

  const reg = host._test.registrations[0];
  assert.deepEqual(Object.keys(reg.sources).sort(), ["toolkit-cover", "toolkit-lyric", "toolkit-podcast"]);
  assert.equal(reg.sources["toolkit-podcast"].name, "Toolkit 播客（网易云）");
  assert.deepEqual(reg.sources["toolkit-podcast"].actions, ["musicSearch", "musicUrl", "musicLyric"]);
  assert.equal(tk.podcast.SOURCE_KEY, SOURCE_KEY);

  const search = await host._test.runAction("musicSearch", { source: SOURCE_KEY, keyword: "播客", limit: 20 });
  assert.deepEqual(search.list.map((c) => c.id), ["901"]);
  assert.equal(new URL(host._test.calls.request[0].url).origin + new URL(host._test.calls.request[0].url).pathname, SEARCH_URL);

  host._test.apiResponses.push({ ok: true, body: { data: [{ url: "https://m7.music.126.net/podcast.mp3" }] } });
  const play = await host._test.runAction("musicUrl", {
    source: SOURCE_KEY,
    quality: "hq",
    musicInfo: { id: "901" },
  });
  assert.deepEqual(play, { url: "https://m7.music.126.net/podcast.mp3", quality: "hq" });

  host._test.apiResponses.push({ ok: true, body: { lrc: { lyric: "[00:00.00]口播" } } });
  const lyric = await host._test.runAction("musicLyric", {
    source: SOURCE_KEY,
    musicInfo: { id: "901" },
  });
  assert.equal(lyric.lyric, "[00:00.00]口播");

  const apiCallsBefore = host._test.calls.api.length;
  assert.deepEqual(
    await host._test.runAction("musicUrl", { source: "netease", quality: "hq", musicInfo: { id: "1" } }),
    { url: "" },
  );
  assert.deepEqual(
    await host._test.runAction("musicUrl", { source: "toolkit-lyric", quality: "hq", musicInfo: { id: "1" } }),
    { url: "" },
  );
  assert.deepEqual(
    await host._test.runAction("musicLyric", { source: "netease", musicInfo: { id: "1" } }),
    { lyric: "" },
  );
  assert.deepEqual(
    await host._test.runAction("musicLyric", { source: "unknown", musicInfo: { id: "1" } }),
    { lyric: "" },
  );
  assert.equal(host._test.calls.api.length, apiCallsBefore, "非播客源不调用网易云 api.call");
});
