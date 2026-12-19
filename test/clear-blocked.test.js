"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const { createToolkit } = require("../src/index");
const { MENU } = require("../src/core/constants");
const { BLOCKED_KEY } = require("../src/features/blacklist");
const { BLOCKED_ARTISTS_KEY } = require("../src/features/block-artist");
const { ROAM_KEY } = require("../src/features/similar-roam");
const { STOP_KEY, ORIGINAL_KEY } = require("../src/features/stop-after-queue");
const { EMPTY_TOAST, CLEARED_TOAST, FAILED_TOAST } = require("../src/features/clear-blocked");

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function boot(setup) {
  const host = createFakeHost();
  if (typeof setup === "function") setup(host);
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  await tick();
  return { host, tk };
}

function artistTrack(id, names) {
  return makeTrack({
    id: String(id),
    source: "netease",
    artists: names.map(function (name, index) {
      return { id: String(index + 1), name: name };
    }),
  });
}

test("清空屏蔽名单：菜单项 id / 固定 label / 不设 sources，接在现有 9 项之后排第 10 项", async () => {
  const { tk } = await boot();
  assert.equal(MENU.clearBlocked, "clearBlocked");
  assert.deepEqual(tk.clearBlocked.menus(), [{ id: MENU.clearBlocked, label: "清空屏蔽名单" }]);
  const menu = tk.clearBlocked.menus()[0];
  assert.equal(menu.sources, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(menu, "sources"), false);

  const all = tk.buildMenus();
  assert.equal(all.length, 10);
  assert.deepEqual(all[9], { id: MENU.clearBlocked, label: "清空屏蔽名单" });
  assert.deepEqual(all.map((m) => m.id), [
    "commentCopyHot",
    "similarSongs",
    "blockTrack",
    "similarRoam",
    "copyQueue",
    "artistHot",
    "podcastLatest",
    "stopAfterQueue",
    "blockArtist",
    "clearBlocked",
  ]);
  assert.equal(await tk.clearBlocked.onMenuClick("otherMenu", makeTrack()), null);
});

test("清空屏蔽名单：名单本来为空时提示屏蔽名单是空的，不写 storage、不二次注册", async () => {
  const { host, tk } = await boot();
  const regCount = host._test.registrations.length;
  const res = await host._test.clickMenu(MENU.clearBlocked, makeTrack());
  assert.deepEqual(res, { toast: EMPTY_TOAST });
  assert.equal(EMPTY_TOAST, "屏蔽名单是空的");
  assert.equal(await host.storage.get(BLOCKED_KEY), null);
  assert.equal(await host.storage.get(BLOCKED_ARTISTS_KEY), null);
  assert.equal(host._test.log.warn.length, 0);
  assert.equal(host._test.registrations.length, regCount, "清空不做二次注册");
  assert.equal(tk.buildMenus()[9].label, "清空屏蔽名单", "菜单 label 固定不变");

  // storage 里是空数组时同样视为空名单
  const emptyHost = createFakeHost();
  emptyHost._test.setStorage(BLOCKED_KEY, []);
  emptyHost._test.setStorage(BLOCKED_ARTISTS_KEY, []);
  const emptyTk = createToolkit({ splayer: emptyHost, clock: emptyHost._test });
  emptyTk.start();
  await tick();
  const emptyRes = await emptyHost._test.clickMenu(MENU.clearBlocked, makeTrack());
  assert.deepEqual(emptyRes, { toast: EMPTY_TOAST });
});

test("清空屏蔽名单：一次清空 blocked 与 blockedArtists，保留其它 storage 键不动", async () => {
  const { host, tk } = await boot(function (h) {
    h._test.setStorage(ROAM_KEY, true);
    h._test.setStorage(STOP_KEY, true);
    h._test.setStorage(ORIGINAL_KEY, "list");
    h._test.setStorage("customKey", { keep: 1 });
  });

  // 先分别加入屏蔽歌曲与屏蔽歌手
  const song = makeTrack({ id: "123", source: "netease" });
  await host._test.clickMenu(MENU.blockTrack, song);
  await host._test.clickMenu(MENU.blockArtist, artistTrack(456, ["歌手甲"]));
  assert.deepEqual(await host.storage.get(BLOCKED_KEY), ["netease:123"]);
  assert.deepEqual(await host.storage.get(BLOCKED_ARTISTS_KEY), ["歌手甲"]);
  assert.equal(tk.blacklist.isBlocked(song), true);
  assert.equal(tk.blockArtist.isBlocked(artistTrack(456, ["歌手甲"])), true);

  const baseNext = host._test.calls.next.length;
  const res = await host._test.clickMenu(MENU.clearBlocked, makeTrack());
  assert.deepEqual(res, { toast: CLEARED_TOAST });
  assert.equal(CLEARED_TOAST, "已清空屏蔽名单");

  // 逐键确认两个名单键都已清空
  assert.deepEqual(await host.storage.get(BLOCKED_KEY), []);
  assert.deepEqual(await host.storage.get(BLOCKED_ARTISTS_KEY), []);
  assert.equal(tk.blacklist.isBlocked(song), false);
  assert.equal(tk.blacklist.blockedKeys().length, 0);
  assert.equal(tk.blockArtist.isBlocked(artistTrack(456, ["歌手甲"])), false);
  assert.equal(tk.blockArtist.blockedArtists().length, 0);

  // 其它 storage 键原样保留
  assert.equal(await host.storage.get(ROAM_KEY), true);
  assert.equal(await host.storage.get(STOP_KEY), true);
  assert.equal(await host.storage.get(ORIGINAL_KEY), "list");
  assert.deepEqual(await host.storage.get("customKey"), { keep: 1 });
  assert.equal(host._test.calls.next.length, baseNext, "清空名单不切歌");
  assert.equal(host._test.log.warn.length, 0);
});

test("清空屏蔽名单：只有歌曲名单或只有歌手名单时也会把两个键都清掉并提示成功", async () => {
  // 只有歌曲名单
  {
    const { host, tk } = await boot();
    await host._test.clickMenu(MENU.blockTrack, makeTrack({ id: "9", source: "netease" }));
    assert.deepEqual(await host.storage.get(BLOCKED_KEY), ["netease:9"]);
    assert.equal(await host.storage.get(BLOCKED_ARTISTS_KEY), null);
    const res = await host._test.clickMenu(MENU.clearBlocked, makeTrack());
    assert.deepEqual(res, { toast: CLEARED_TOAST });
    assert.deepEqual(await host.storage.get(BLOCKED_KEY), []);
    assert.deepEqual(await host.storage.get(BLOCKED_ARTISTS_KEY), []);
    assert.deepEqual(tk.blacklist.blockedKeys(), []);
  }
  // 只有歌手名单
  {
    const { host, tk } = await boot();
    await host._test.clickMenu(MENU.blockArtist, artistTrack(10, ["歌手乙"]));
    assert.deepEqual(await host.storage.get(BLOCKED_ARTISTS_KEY), ["歌手乙"]);
    assert.equal(await host.storage.get(BLOCKED_KEY), null);
    const res = await host._test.clickMenu(MENU.clearBlocked, makeTrack());
    assert.deepEqual(res, { toast: CLEARED_TOAST });
    assert.deepEqual(await host.storage.get(BLOCKED_KEY), []);
    assert.deepEqual(await host.storage.get(BLOCKED_ARTISTS_KEY), []);
    assert.deepEqual(tk.blockArtist.blockedArtists(), []);
  }
});

test("清空屏蔽名单：storage 写入失败时记一次告警并返回失败提示，不抛给宿主", async () => {
  const { host, tk } = await boot();
  await host._test.clickMenu(MENU.blockTrack, makeTrack({ id: "1", source: "netease" }));
  await host._test.clickMenu(MENU.blockArtist, artistTrack(2, ["歌手丙"]));
  const baseSet = host.storage.set;
  host.storage.set = async function (key, value) {
    if (key === BLOCKED_ARTISTS_KEY) throw new Error("storage broken");
    return baseSet.call(this, key, value);
  };

  const res = await host._test.clickMenu(MENU.clearBlocked, makeTrack());
  assert.deepEqual(res, { toast: FAILED_TOAST });
  assert.equal(FAILED_TOAST, "清空屏蔽名单失败");
  assert.equal(host._test.log.warn.length, 1);
  assert.match(String(host._test.log.warn[0][0]), /block artist: save failed/);
  // 内存名单仍被清空；写入成功的键已清空
  assert.equal(tk.blacklist.isBlocked(makeTrack({ id: "1", source: "netease" })), false);
  assert.equal(tk.blockArtist.isBlocked(artistTrack(2, ["歌手丙"])), false);
  assert.deepEqual(await host.storage.get(BLOCKED_KEY), []);
});

test("清空屏蔽名单：清空后不再跳过/过滤，重新屏蔽仍按既有行为生效", async () => {
  const { host, tk } = await boot();
  const blockedSong = makeTrack({ id: "555", source: "netease", artists: [{ id: "1", name: "屏蔽歌手" }] });
  await host._test.clickMenu(MENU.blockTrack, blockedSong);
  await host._test.clickMenu(MENU.blockArtist, artistTrack(556, ["屏蔽歌手"]));

  // 清空前：切歌会因屏蔽歌曲自动跳过
  assert.equal(tk.blacklist.onTrackChange(blockedSong).skipped, true);
  assert.equal(host._test.calls.next.length, 1);
  assert.equal(tk.blockArtist.isBlocked(blockedSong), true);

  await host._test.clickMenu(MENU.clearBlocked, makeTrack());
  assert.equal(host._test.calls.next.length, 1, "清空名单本身不切歌");

  // 清空后：原屏蔽曲不再被跳过，也不再触发音乐过滤
  assert.deepEqual(tk.blacklist.onTrackChange(blockedSong), { skipped: false });
  assert.deepEqual(tk.blockArtist.onTrackChange(blockedSong), { skipped: false });
  assert.equal(host._test.calls.next.length, 1);
  assert.equal(host._test.log.warn.length, 0);

  // 重新屏蔽同一首：清空重置了会话跳过记录，可再次自动跳过
  await host._test.clickMenu(MENU.blockTrack, blockedSong);
  assert.equal(tk.blacklist.onTrackChange(blockedSong).skipped, true);
  assert.equal(host._test.calls.next.length, 2);

  // 重新屏蔽歌手后过滤仍生效
  await host._test.clickMenu(MENU.blockArtist, artistTrack(557, ["屏蔽歌手"]));
  assert.equal(tk.blockArtist.isBlocked(blockedSong), true);
  assert.deepEqual(await host.storage.get(BLOCKED_KEY), ["netease:555"]);
  assert.deepEqual(await host.storage.get(BLOCKED_ARTISTS_KEY), ["屏蔽歌手"]);
});
