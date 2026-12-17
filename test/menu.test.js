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

test("歌曲菜单：复制歌名-歌手 / 复制歌曲链接 / 在浏览器中打开", async () => {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  const t = makeTrack();
  assert.deepEqual(await host._test.clickMenu(MENU.copyTitleArtists, t), { copyText: "晴天 - 周杰伦", toast: "已复制歌名和歌手" });
  assert.deepEqual(await host._test.clickMenu(MENU.copyLink, t), { copyText: "晴天 - 周杰伦\nhttps://music.163.com/song?id=123", toast: "已复制歌曲链接" });
  assert.deepEqual(await host._test.clickMenu(MENU.openPlatform, t), { openUrl: "https://music.163.com/song?id=123" });
  const local = makeTrack({ source: "local", id: "x" });
  assert.equal((await host._test.clickMenu(MENU.copyLink, local)).toast, "这首歌没有分享链接");
  assert.equal((await host._test.clickMenu(MENU.openPlatform, local)).toast, "这首歌没有网页版");
  // 未知菜单返回空对象
  assert.deepEqual(await host._test.clickMenu("nope", t), {});
});

test("菜单：全开状态 ≤ 8 条（7 项 + 保留的「在浏览器中打开」），展开后 ≤ 11 条，进行中只留 1 条定时项", async () => {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  let ids = tk.buildMenus().map((m) => m.id);
  assert.deepEqual(ids, [
    MENU.copyTitleArtists, MENU.copyLink, MENU.commentCopyHot,
    MENU.sleepStart, MENU.sleepTrackEnd, MENU.sleepMore,
    MENU.openPlatform, MENU.historyMore,
  ]);
  assert.ok(ids.length <= 8, "收起状态菜单 " + ids.length + " 条");

  tk.sleep.setExpanded(true);
  ids = tk.buildMenus().map((m) => m.id);
  assert.ok(ids.length <= 11, "定时展开后 " + ids.length + " 条");

  tk.history.setExpanded(true);
  ids = tk.buildMenus().map((m) => m.id);
  assert.ok(ids.length <= 13, "两者都展开 " + ids.length + " 条");

  await host._test.clickMenu(MENU.sleepStart);
  tk.history.setExpanded(false);
  ids = tk.buildMenus().map((m) => m.id);
  assert.equal(ids.filter((id) => id.startsWith("sleep")).length, 1, "进行中只留 1 条定时项");
  assert.ok(ids.length <= 6, "进行中菜单 " + ids.length + " 条");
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
  assert.ok(settings.some((s) => s.key === SETTING.volumeNightRange && s.default === "23:00-07:00"));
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
  assert.deepEqual(reg.events, ["trackChange", "playStateChange"]);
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
