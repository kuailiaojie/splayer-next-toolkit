"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const track = require("../src/core/track");
const text = require("../src/core/text");
const { createToolkit, buildSettings } = require("../src/index");
const { MENU, SETTING, PLATFORM_URL } = require("../src/core/constants");

test("core/track: 格式化歌名与歌手", () => {
  const t = makeTrack({ artists: [{ name: "A" }, { name: "B" }, { name: "" }] });
  assert.equal(track.artistsText(t), "A / B");
  assert.equal(track.titleArtistsText(t), "晴天 - A / B");
  assert.equal(track.titleArtistsText({ title: "X" }), "X");
  assert.equal(track.titleArtistsText(null), "");
  assert.equal(track.msToMinutes(59999), 1);
  assert.equal(track.msToMinutes(0), 0);
});

test("core/track: 平台页面链接", () => {
  assert.equal(track.platformUrl(makeTrack({ source: "netease", id: 123 })), PLATFORM_URL.netease.replace("{id}", "123"));
  assert.equal(track.platformUrl(makeTrack({ source: "qqmusic", id: "abc" })), "https://y.qq.com/n/ryqq/songDetail/abc");
  assert.equal(track.platformUrl(makeTrack({ source: "kugou", id: "H" })), "https://www.kugou.com/song/#hash=H");
  assert.equal(track.platformUrl(makeTrack({ source: "local" })), null);
  assert.equal(track.platformUrl({ id: "1", source: "netease" }), "https://music.163.com/song?id=1");
  assert.equal(track.isBuiltInOnline(makeTrack()), true);
  assert.equal(track.isBuiltInOnline(makeTrack({ source: "streaming" })), false);
});

test("core/text: 关键词拆分与归一化", () => {
  assert.deepEqual(text.splitKeyword("晴天 周杰伦"), { title: "晴天 周杰伦", artist: "" });
  assert.deepEqual(text.splitKeyword("晴天 - 周杰伦"), { title: "晴天", artist: "周杰伦" });
  assert.deepEqual(text.splitKeyword("晴天  周杰伦"), { title: "晴天", artist: "周杰伦" });
  assert.equal(text.normalize("Hello (Live) - World!"), "hello world");
  assert.equal(text.relevance("晴天", "周杰伦", "晴天", "周杰伦", true), 9);
  assert.equal(text.relevance("晴天", "周杰伦", "晴天", "周杰伦", false), 8);
  assert.ok(text.relevance("晴天 (Live)", "周杰伦", "晴天", "周杰伦", true) > text.relevance("夜曲", "周杰伦", "晴天", "周杰伦", true));
});

test("歌曲菜单：复制歌名-歌手 / 复制歌曲链接（含平台地址）", async () => {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  const t = makeTrack();
  assert.deepEqual(await host._test.clickMenu(MENU.copyTitleArtists, t), { copyText: "晴天 - 周杰伦", toast: "已复制歌名和歌手" });
  assert.deepEqual(await host._test.clickMenu(MENU.copyLink, t), { copyText: "晴天 - 周杰伦\nhttps://music.163.com/song?id=123", toast: "已复制歌曲链接" });
  const local = makeTrack({ source: "local", id: "x" });
  assert.equal((await host._test.clickMenu(MENU.copyLink, local)).toast, "这首歌没有分享链接");
  // 「在浏览器中打开」已砍掉：链接在「复制歌曲链接」里
  assert.equal(MENU.openPlatform, undefined);
  // 未知菜单返回空对象
  assert.deepEqual(await host._test.clickMenu("nope", t), {});
});

test("菜单：全开状态 8 条（固定顺序），全部展开 ≤ 15 条，进行中只留 1 条定时项", async () => {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  let ids = tk.buildMenus().map((m) => m.id);
  assert.deepEqual(ids, [
    MENU.copyTitleArtists, MENU.copyLink, MENU.commentCopyHot, MENU.lyricMore,
    MENU.sleepStart, MENU.sleepTrackEnd, MENU.sleepMore,
    MENU.historyMore,
  ]);
  assert.equal(ids.length, 8, "收起状态固定 8 条");

  tk.sleep.setExpanded(true);
  ids = tk.buildMenus().map((m) => m.id);
  assert.ok(ids.length <= 11, "定时展开后 " + ids.length + " 条");

  tk.history.setExpanded(true);
  tk.lyricTools.setExpanded(true);
  ids = tk.buildMenus().map((m) => m.id);
  assert.ok(ids.length <= 15, "全部展开 " + ids.length + " 条");

  await host._test.clickMenu(MENU.sleepStart);
  tk.history.setExpanded(false);
  tk.lyricTools.setExpanded(false);
  ids = tk.buildMenus().map((m) => m.id);
  assert.equal(ids.filter((id) => id.startsWith("sleep")).length, 1, "进行中只留 1 条定时项");
  assert.ok(ids.length <= 6, "进行中菜单 " + ids.length + " 条");
});

test("歌词工具：缓存宿主 lyricChange，复制整段 / 当前句（带翻译），快照不清空缓存", async () => {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  host._test.prime(null, "paused");
  assert.deepEqual(tk.lyricTools.menus().map((m) => m.label), ["歌词 ▸"]);

  const lines = [
    { words: [{ word: "晴天" }, { word: " " }, { word: "娃娃" }], translatedLyric: "", startTime: 0, endTime: 1000 },
    { words: [{ word: "Hello" }], translatedLyric: "你好", startTime: 1000, endTime: 2000 },
  ];
  host._test.emitPlayer("lyricChange", { lines: lines });
  host._test.emitPlayer("lineChange", { index: 1, position: 1500 });
  assert.equal(tk.lyricTools.fullText(), "晴天 娃娃\nHello（你好）");
  assert.equal(tk.lyricTools.currentText(), "Hello（你好）");

  // 菜单重注册后宿主补发的空 lines 快照不应清掉缓存（真实宿主只在 register 后补发）
  await host._test.clickMenu(MENU.lyricMore);
  host._test.prime(null, "paused");
  assert.equal(tk.lyricTools.fullText(), "晴天 娃娃\nHello（你好）", "快照 lyricChange 不清空缓存");
  assert.deepEqual(tk.lyricTools.menus().map((m) => m.label), ["复制歌词", "复制当前句", "◂ 收起"], "展开状态不因快照改变");

  const line = await host._test.clickMenu(MENU.copyLyricLine);
  assert.deepEqual(line, { copyText: "Hello（你好）", toast: "已复制当前句" });
  const all = await host._test.clickMenu(MENU.copyLyric);
  assert.deepEqual(all, { copyText: "晴天 娃娃\nHello（你好）", toast: "已复制歌词" });
  assert.deepEqual(tk.lyricTools.menus().map((m) => m.label), ["歌词 ▸"], "复制后自动收起");

  // 真实切到无歌词曲目：lyricChange 空 lines 清空缓存，提示没有歌词
  host._test.prime(null, "paused"); // 先消费展开重注册的快照
  host._test.emitPlayer("trackChange", { track: makeTrack({ id: "nolyric" }) });
  host._test.emitPlayer("playStateChange", { state: "playing", position: 0 });
  host._test.emitPlayer("lyricChange", { lines: [] });
  await host._test.clickMenu(MENU.lyricMore);
  assert.deepEqual(await host._test.clickMenu(MENU.copyLyric), { toast: "这首歌没有歌词" });
  assert.deepEqual(await host._test.clickMenu(MENU.copyLyricLine), { toast: "当前没有歌词" });
});

 test("设置：≤ 12 项，label / description 用用户语、不出现英文产品名", () => {
  const settings = buildSettings();
  assert.ok(settings.length <= 12, "设置项 " + settings.length + " 个，应 ≤ 12");
  const banned = /LRCLIB|iTunes|iTunes Search|SPlayer|API|\bjs\b|TTML/i;
  for (const s of settings) {
    assert.doesNotMatch(s.label, banned, "label 含技术词：" + s.label);
    if (s.description) assert.doesNotMatch(s.description, banned, "description 含技术词：" + s.description);
  }
  assert.ok(settings.some((s) => s.key === SETTING.sleepMinutes && s.label === "默认关闭时长"));
  assert.ok(settings.some((s) => s.key === SETTING.volumeEnabled && s.label === "限制最大音量"));
  assert.ok(settings.some((s) => s.key === SETTING.volumeMax && s.label === "音量上限"));
  assert.equal(settings.filter((s) => s.label === "音量上限").length, 1, "「音量上限」只出现一次");
  assert.equal(new Set(settings.map((s) => s.label)).size, settings.length, "设置 label 不重复");
  assert.ok(settings.some((s) => s.key === SETTING.fadeInEnabled && !settings.some((x) => x.key === "fadeInMs")));
});

test("文案：所有 toast 字面量不超过 12 个字，且不含技术词", () => {
  const files = fs.readdirSync(path.resolve(__dirname, "..", "src", "features")).map((f) => path.resolve(__dirname, "..", "src", "features", f));
  files.push(path.resolve(__dirname, "..", "src", "index.js"));
  const toastRe = /toast:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/g;
  const banned = /LRCLIB|iTunes|API|sleep|menu|plugin/i;
  let count = 0;
  for (const file of files) {
    const code = fs.readFileSync(file, "utf8");
    let m;
    while ((m = toastRe.exec(code))) {
      const literal = m[1];
      // 含模板拼接（" + x + "）的只检查静态片段
      const parts = literal.split(/" \+ [^+]+ \+ "/).filter(Boolean);
      for (const part of parts) {
        const cjk = (part.match(/[\u4e00-\u9fff]/g) || []).length;
        assert.ok(cjk <= 12, file + " toast 超过 12 个中文字符：" + literal);
        assert.doesNotMatch(part, banned, file + " toast 含技术词：" + literal);
      }
      count += 1;
    }
  }
  assert.ok(count >= 15, "应扫描到足够的 toast 字面量，实际 " + count);
});

test("注册：清单中的设置默认值写入宿主，权限事件与控制标记正确", () => {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  const reg = host._test.registrations[0];
  assert.equal(reg.controls, true);
  assert.deepEqual(reg.events, ["trackChange", "lyricChange", "lineChange", "playStateChange"]);
  assert.equal(reg.settings.find((s) => s.key === SETTING.sleepMenuEnabled).default, true);
  assert.equal(reg.settings.find((s) => s.key === SETTING.fadeInEnabled).default, false);
  assert.ok(Object.keys(reg.sources).includes("toolkit-lyric"));
  assert.ok(Object.keys(reg.sources).includes("toolkit-cover"));
  assert.equal(host._test.settings.get(SETTING.sleepMinutes), 30);
  const ids = reg.menus.map((m) => m.id);
  assert.ok(ids.includes(MENU.sleepStart) && ids.includes(MENU.sleepTrackEnd) && ids.includes(MENU.sleepMore));
  assert.equal(ids.includes(MENU.sleepCancel), false, "没有定时进行中时不显示取消项");
  assert.ok(ids.includes(MENU.commentCopyHot) && ids.includes(MENU.historyMore));
});
