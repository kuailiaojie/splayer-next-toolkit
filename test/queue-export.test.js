"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const { createToolkit } = require("../src/index");
const { MENU } = require("../src/core/constants");

function boot() {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host });
  tk.start();
  return { host, tk };
}

let trackSeq = 0;
function track(title, artists) {
  trackSeq += 1;
  const item = { id: String(trackSeq), source: "netease", title: title };
  if (artists !== undefined) item.artists = artists;
  return item;
}

function tracksRange(start, count) {
  const list = [];
  for (let i = 0; i < count; i++) {
    list.push(track("曲" + (start + i), [{ name: "歌手" }]));
  }
  return list;
}

test("复制队列歌单：菜单项 id/label 正确且不设 sources，排在菜单第 5 项", () => {
  const { tk } = boot();
  const menus = tk.queueExport.menus();
  assert.deepEqual(menus, [{ id: MENU.copyQueue, label: "复制队列歌单" }]);
  assert.equal(menus[0].sources, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(menus[0], "sources"), false);

  const all = tk.buildMenus();
  assert.equal(all.length, 10);
  assert.equal(all[4].id, MENU.copyQueue);
  assert.equal(all[4].label, "复制队列歌单");
  assert.equal(all[4].sources, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(all[4], "sources"), false);
  assert.equal(all[5].id, MENU.artistHot);
  assert.equal(all[6].id, MENU.podcastLatest);
  assert.equal(all[7].id, MENU.stopAfterQueue);
  assert.equal(all[8].id, MENU.blockArtist);
  assert.equal(all[9].id, MENU.clearBlocked);
  assert.equal(MENU.copyQueue, "copyQueue");
});

test("复制队列歌单：单页队列格式化为 N. 歌名 - 歌手，多歌手用 / 连接，空歌名跳过", async () => {
  const { host, tk } = boot();
  const tracks = [
    track("晴天", [{ name: "甲" }, { name: "乙" }]),
    track("夜曲", [{ name: "丙" }]),
    track("只有标题", []),
    track("   ", [{ name: "丁" }]),
    track("七里香"),
  ];
  host._test.setGetQueuePages([{ tracks: tracks, total: 5, currentIndex: 0, offset: 0 }]);

  const res = await host._test.clickMenu(MENU.copyQueue, makeTrack({ source: "local" }));
  assert.equal(res.toast, "已复制 4 首队列歌曲");
  assert.equal(
    res.copyText,
    "1. 晴天 - 甲 / 乙\n2. 夜曲 - 丙\n3. 只有标题\n4. 七里香",
  );
  assert.deepEqual(host._test.calls.getQueue, [{ limit: 100, offset: 0 }]);
  assert.equal(host._test.log.warn.length, 0);
});

test("复制队列歌单：多页队列（total > 100）按 offset 翻页且行号连续", async () => {
  const { host, tk } = boot();
  const page0 = { tracks: tracksRange(1, 100), total: 150, currentIndex: 0, offset: 0 };
  const page1 = { tracks: tracksRange(101, 50), total: 150, currentIndex: 0, offset: 100 };
  host._test.setGetQueuePages([page0, page1]);

  const res = await host._test.clickMenu(MENU.copyQueue, makeTrack());
  assert.equal(res.toast, "已复制 150 首队列歌曲");
  const lines = res.copyText.split("\n");
  assert.equal(lines.length, 150);
  assert.equal(lines[0], "1. 曲1 - 歌手");
  assert.equal(lines[99], "100. 曲100 - 歌手");
  assert.equal(lines[100], "101. 曲101 - 歌手");
  assert.equal(lines[149], "150. 曲150 - 歌手");
  assert.deepEqual(host._test.calls.getQueue, [
    { limit: 100, offset: 0 },
    { limit: 100, offset: 100 },
  ]);
});

test("复制队列歌单：队列为空返回短提示且不带 copyText", async () => {
  const { host, tk } = boot();
  host._test.setGetQueuePages([{ tracks: [], total: 0, currentIndex: -1, offset: 0 }]);

  const res = await host._test.clickMenu(MENU.copyQueue, makeTrack());
  assert.deepEqual(res, { toast: "队列是空的" });
  assert.equal("copyText" in res, false);
  assert.equal(host._test.calls.getQueue.length, 1);
  assert.deepEqual(host._test.calls.getQueue[0], { limit: 100, offset: 0 });
  assert.equal(host._test.log.warn.length, 0);
});

test("复制队列歌单：getQueue 抛错时提示读取失败并只 warn 一次", async () => {
  const { host, tk } = boot();
  host._test.setGetQueueResult(new Error("queue unavailable"));

  const res = await host._test.clickMenu(MENU.copyQueue, makeTrack());
  assert.deepEqual(res, { toast: "读取队列失败" });
  assert.equal("copyText" in res, false);
  assert.equal(host._test.log.warn.length, 1);
  assert.match(String(host._test.log.warn[0][0]), /queue export/);

  // 第二页抛错同样只 warn 一次
  host._test.setGetQueuePages([
    { tracks: tracksRange(1, 100), total: 200, currentIndex: 0, offset: 0 },
    new Error("page failed"),
  ]);
  const second = await tk.queueExport.onMenuClick(MENU.copyQueue, makeTrack());
  assert.deepEqual(second, { toast: "读取队列失败" });
  assert.equal(host._test.log.warn.length, 2);
  assert.equal(host._test.calls.getQueue.length, 3, "首次 1 次 + 第二页场景 2 次");
});

test("复制队列歌单：超过 500 首时最多翻 5 页并提示实际复制的 500 首", async () => {
  const { host, tk } = boot();
  const pages = [];
  for (let i = 0; i < 10; i++) {
    pages.push({
      tracks: tracksRange(i * 100 + 1, 100),
      total: 1000,
      currentIndex: 0,
      offset: i * 100,
    });
  }
  host._test.setGetQueuePages(pages);

  const res = await host._test.clickMenu(MENU.copyQueue, makeTrack());
  assert.equal(host._test.calls.getQueue.length, 5, "最多 5 次 getQueue");
  assert.deepEqual(host._test.calls.getQueue.map((c) => c.offset), [0, 100, 200, 300, 400]);
  assert.equal(res.toast, "已复制 500 首队列歌曲");
  const lines = res.copyText.split("\n");
  assert.equal(lines.length, 500);
  assert.equal(lines[0], "1. 曲1 - 歌手");
  assert.equal(lines[499], "500. 曲500 - 歌手");
  assert.equal(res.copyText.includes("曲501"), false);
});

test("复制队列歌单：未达翻页上限但遇到空页即停止", async () => {
  const { host, tk } = boot();
  host._test.setGetQueuePages([
    { tracks: tracksRange(1, 100), total: 250, currentIndex: 0, offset: 0 },
    { tracks: [], total: 250, currentIndex: 0, offset: 100 },
    { tracks: tracksRange(201, 50), total: 250, currentIndex: 0, offset: 200 },
  ]);

  const res = await host._test.clickMenu(MENU.copyQueue, makeTrack());
  assert.equal(host._test.calls.getQueue.length, 2, "空页后不再请求下一页");
  assert.equal(res.toast, "已复制 100 首队列歌曲");
  assert.equal(res.copyText.split("\n").length, 100);
});

test("复制队列歌单：非目标菜单返回 null 且不读取队列", async () => {
  const { host, tk } = boot();
  host._test.setGetQueuePages([{ tracks: tracksRange(1, 100), total: 100, currentIndex: 0, offset: 0 }]);
  assert.equal(await tk.queueExport.onMenuClick("nope", makeTrack()), null);
  assert.equal(await tk.queueExport.onMenuClick(MENU.similarSongs, makeTrack()), null);
  assert.equal(host._test.calls.getQueue.length, 0);
  assert.equal(host._test.log.warn.length, 0);
});

test("复制队列歌单：格式化阶段异常也兜底为读取失败并只 warn 一次", async () => {
  const { host, tk } = boot();
  const bad = {
    id: "9",
    title: undefined,
    artists: [{ name: "甲" }],
  };
  Object.defineProperty(bad, "title", {
    enumerable: true,
    get() { throw new Error("boom"); },
  });
  host._test.setGetQueuePages([{ tracks: [bad], total: 1, currentIndex: 0, offset: 0 }]);

  const res = await tk.queueExport.onMenuClick(MENU.copyQueue, makeTrack());
  assert.deepEqual(res, { toast: "读取队列失败" });
  assert.equal(host._test.log.warn.length, 1);
});
