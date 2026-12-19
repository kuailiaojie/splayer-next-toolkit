"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const { createToolkit } = require("../src/index");
const { createSimilarRoam, ROAM_KEY } = require("../src/features/similar-roam");
const { MENU } = require("../src/core/constants");

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function song(id, name) {
  return {
    id: id,
    name: name || "相似" + id,
    duration: 200000,
    artists: [{ id: 1, name: "歌手甲" }],
    album: { id: 10, name: "专辑", picUrl: "https://p1.music.126.net/a.jpg" },
    fee: 0,
    mark: 0,
    alia: [],
  };
}

function songsRange(start, count) {
  const list = [];
  for (let i = 0; i < count; i++) list.push(song(start + i));
  return list;
}

function simiResponse(songs) {
  return { status: 200, headers: {}, body: { code: 200, songs: songs } };
}

async function boot() {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  await tick();
  return { host, tk };
}

test("相似漫游：默认关闭，菜单 label 为开启相似漫游，不触发二次 register", async () => {
  const { host, tk } = await boot();
  assert.equal(tk.roam.isEnabled(), false);
  assert.deepEqual(tk.roam.menus(), [{
    id: MENU.similarRoam,
    label: "开启相似漫游",
    sources: ["netease", "qqmusic", "kugou"],
  }]);
  assert.deepEqual(tk.buildMenus()[3], {
    id: MENU.similarRoam,
    label: "开启相似漫游",
    sources: ["netease", "qqmusic", "kugou"],
  });
  assert.equal(host._test.registrations.length, 1);
});

test("相似漫游：storage 预置 true 时启动读取并二次 register 刷新 label 为关闭相似漫游", async () => {
  const host = createFakeHost();
  host._test.setStorage(ROAM_KEY, true);
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  await tick();
  assert.equal(tk.roam.isEnabled(), true);
  assert.equal(host._test.registrations.length, 2);
  const first = host._test.registrations[0].menus.find((m) => m.id === MENU.similarRoam);
  const last = host._test.registrations[1].menus.find((m) => m.id === MENU.similarRoam);
  assert.equal(first.label, "开启相似漫游");
  assert.equal(last.label, "关闭相似漫游");
  assert.deepEqual(last.sources, ["netease", "qqmusic", "kugou"]);
});

test("相似漫游：点击菜单切换开关、持久化、re-register 刷新 label 并 toast", async () => {
  const { host, tk } = await boot();
  assert.equal(await tk.roam.onMenuClick("nope", makeTrack()), null);

  const onRes = await host._test.clickMenu(MENU.similarRoam, makeTrack());
  assert.deepEqual(onRes, { toast: "开启相似漫游" });
  assert.equal(tk.roam.isEnabled(), true);
  assert.equal(await host.storage.get(ROAM_KEY), true);
  assert.equal(host._test.registrations.length, 2);
  assert.equal(
    host._test.registrations[1].menus.find((m) => m.id === MENU.similarRoam).label,
    "关闭相似漫游",
  );

  const offRes = await host._test.clickMenu(MENU.similarRoam, makeTrack());
  assert.deepEqual(offRes, { toast: "关闭相似漫游" });
  assert.equal(tk.roam.isEnabled(), false);
  assert.equal(await host.storage.get(ROAM_KEY), false);
  assert.equal(host._test.registrations.length, 3);
  assert.equal(
    host._test.registrations[2].menus.find((m) => m.id === MENU.similarRoam).label,
    "开启相似漫游",
  );
});

test("相似漫游：关闭时不查队列也不发请求；剩余 ≥5 首不补队", async () => {
  const { host, tk } = await boot();
  host._test.setGetQueueResult({ tracks: [], total: 10, currentIndex: 4, offset: 0 });

  await tk.roam.onTrackChange(makeTrack({ id: "9999" }));
  assert.equal(host._test.calls.getQueue.length, 0, "漫游关闭时直接返回");
  assert.equal(host._test.calls.request.length, 0);
  assert.equal(host._test.calls.addToQueue.length, 0);

  await host._test.clickMenu(MENU.similarRoam, makeTrack()); // 开启
  await tk.roam.onTrackChange(makeTrack({ id: "9999" }));
  assert.equal(host._test.calls.getQueue.length, 1);
  assert.deepEqual(host._test.calls.getQueue[0], { limit: 1 });
  assert.equal(host._test.calls.request.length, 0, "剩余恰好 5 首不补队");
  assert.equal(host._test.calls.addToQueue.length, 0);
});

test("相似漫游：剩余 <5 时取相似歌曲，过滤已屏蔽与队列已有，追加到队列末尾", async () => {
  const { host, tk } = await boot();
  await host._test.clickMenu(MENU.similarRoam, makeTrack()); // 开启
  await host._test.clickMenu(MENU.blockTrack, makeTrack({ id: "1002", source: "netease" }));

  // 第一次 limit:1 表示剩余 4 首；第二次 limit:100 返回队列已有曲目 1003
  host._test.setGetQueueResult((options) => {
    if (options.limit === 1) {
      return { tracks: [], total: 10, currentIndex: 5, offset: 0 };
    }
    return { tracks: [makeTrack({ id: "1003", source: "netease" })], total: 10, currentIndex: 5, offset: 0 };
  });
  host._test.responses.push(simiResponse(songsRange(1001, 20)));

  const res = await tk.roam.onTrackChange(makeTrack({ id: "9999", source: "netease" }));
  assert.deepEqual(res, { queued: 18, skipped: false });
  assert.equal(host._test.calls.request.length, 1, "L1 一次返回 20 首，无 L2");
  assert.equal(host._test.calls.getQueue.length, 2);
  assert.deepEqual(host._test.calls.getQueue[0], { limit: 1 });
  assert.deepEqual(host._test.calls.getQueue[1], { limit: 100 });
  assert.equal(host._test.calls.addToQueue.length, 1);
  const call = host._test.calls.addToQueue[0];
  assert.equal(call.position, "end");
  const ids = call.tracks.map((t) => t.id);
  assert.equal(ids.length, 18);
  assert.equal(ids.includes("1002"), false, "屏蔽歌曲被过滤");
  assert.equal(ids.includes("1003"), false, "队列已有歌曲被过滤");
  assert.equal(ids.includes("1001"), true);
  assert.equal(ids.includes("1020"), true);
  assert.equal(call.tracks[0].source, "netease");
  assert.equal(call.tracks[0].cover, "https://p1.music.126.net/a.jpg?param=300y300");
});

test("相似漫游：相似歌曲为空时静默不入队、不告警", async () => {
  const { host, tk } = await boot();
  await host._test.clickMenu(MENU.similarRoam, makeTrack());
  host._test.setGetQueueResult({ tracks: [], total: 0, currentIndex: -1, offset: 0 });
  host._test.responses.push(simiResponse([]));

  const res = await tk.roam.onTrackChange(makeTrack({ id: "9999" }));
  assert.deepEqual(res, { queued: 0, skipped: false });
  assert.equal(host._test.calls.request.length, 1);
  assert.equal(host._test.calls.addToQueue.length, 0);
  assert.equal(host._test.log.warn.length, 0);
  assert.equal(host._test.calls.notify.length, 0);
});

test("相似漫游：getQueue 抛错时 60 秒节流告警一次、不补队且不 toast", async () => {
  const { host, tk } = await boot();
  await host._test.clickMenu(MENU.similarRoam, makeTrack());
  host._test.setGetQueueResult(new Error("queue unavailable"));
  const track = makeTrack({ id: "9999" });

  const first = await tk.roam.onTrackChange(track);
  assert.equal(first.queued, 0);
  assert.equal(host._test.calls.request.length, 0);
  assert.equal(host._test.calls.addToQueue.length, 0);
  assert.equal(host._test.log.warn.length, 1);
  assert.match(String(host._test.log.warn[0][0]), /similar roam/);
  assert.equal(host._test.calls.notify.length, 0, "后台失败不 toast");

  await tk.roam.onTrackChange(track);
  assert.equal(host._test.log.warn.length, 1, "60 秒内不重复告警");

  await host._test.advance(60001);
  await tk.roam.onTrackChange(track);
  assert.equal(host._test.log.warn.length, 2, "超过 60 秒可再记一次");
});

test("相似漫游：补队请求失败只节流告警、不弹 toast", async () => {
  const { host, tk } = await boot();
  await host._test.clickMenu(MENU.similarRoam, makeTrack());
  host._test.setGetQueueResult({ tracks: [], total: 0, currentIndex: -1, offset: 0 });
  host._test.responses.push(new Error("network down"));

  const res = await tk.roam.onTrackChange(makeTrack({ id: "9999" }));
  assert.equal(res.queued, 0);
  assert.equal(host._test.calls.addToQueue.length, 0);
  assert.equal(host._test.log.warn.length, 1);
  assert.equal(host._test.calls.notify.length, 0);
});

test("相似漫游：单飞——补队进行中再次 trackChange 不发起第二次请求", async () => {
  const host = createFakeHost();
  await host.storage.set(ROAM_KEY, true);
  let resolveCollect;
  let collectCalls = 0;
  const similarStub = {
    resolveSeedId: async () => "seed",
    collectSimilarSongs: () => {
      collectCalls += 1;
      return new Promise((resolve) => { resolveCollect = resolve; });
    },
    mapSongToTrack: (item) => ({ id: String(item.id), source: "netease", title: "相似" + item.id }),
  };
  const roam = createSimilarRoam(
    { splayer: host, now: host._test.now.bind(host._test) },
    {
      similar: similarStub,
      blacklist: { isBlocked: () => false, onTrackChange: () => ({ skipped: false }) },
    },
  );
  await roam.start();
  const track = makeTrack({ id: "seed", source: "netease" });

  const first = roam.onTrackChange(track);
  await tick();
  assert.equal(collectCalls, 1);
  assert.equal(host._test.calls.getQueue.length, 1);

  const second = await roam.onTrackChange(track);
  assert.deepEqual(second, { queued: 0, skipped: false });
  assert.equal(collectCalls, 1, "进行中不应发起第二次补队");
  assert.equal(host._test.calls.addToQueue.length, 0);

  resolveCollect([{ id: 1 }, { id: 2 }]);
  const result = await first;
  assert.equal(result.queued, 2);
  assert.equal(host._test.calls.addToQueue.length, 1);
  assert.equal(host._test.calls.addToQueue[0].position, "end");
  assert.deepEqual(host._test.calls.addToQueue[0].tracks.map((t) => t.id), ["1", "2"]);
});

test("相似漫游：被屏蔽曲目（blacklist 返回 skipped）本次不补队", async () => {
  const host = createFakeHost();
  await host.storage.set(ROAM_KEY, true);
  let blacklistCalls = 0;
  let similarCalls = 0;
  const roam = createSimilarRoam(
    { splayer: host, now: host._test.now.bind(host._test) },
    {
      similar: {
        resolveSeedId: async () => { similarCalls += 1; return "seed"; },
        collectSimilarSongs: async () => { similarCalls += 1; return []; },
        mapSongToTrack: (item) => ({ id: String(item.id), source: "netease" }),
      },
      blacklist: {
        isBlocked: () => false,
        onTrackChange: () => { blacklistCalls += 1; return { skipped: true }; },
      },
    },
  );
  await roam.start();

  const res = await roam.onTrackChange(makeTrack({ id: "seed", source: "netease" }));
  assert.deepEqual(res, { queued: 0, skipped: true });
  assert.equal(blacklistCalls, 1);
  assert.equal(similarCalls, 0);
  assert.equal(host._test.calls.getQueue.length, 0);
  assert.equal(host._test.calls.addToQueue.length, 0);
});

test("相似漫游：index 的 trackChange 转发会触发补队", async () => {
  const { host, tk } = await boot();
  await host._test.clickMenu(MENU.similarRoam, makeTrack());
  host._test.setGetQueueResult({ tracks: [], total: 0, currentIndex: -1, offset: 0 });
  host._test.responses.push(simiResponse(songsRange(4001, 20)));

  host._test.emitPlayer("trackChange", { track: makeTrack({ id: "9999", source: "netease" }) });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(host._test.calls.addToQueue.length, 1);
  assert.equal(host._test.calls.addToQueue[0].position, "end");
  assert.equal(host._test.calls.addToQueue[0].tracks.length, 20);
});
