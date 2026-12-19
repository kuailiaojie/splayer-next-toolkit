"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const trackUtil = require("../src/core/track");
const text = require("../src/core/text");
const { createToolkit, buildSettings } = require("../src/index");
const { MENU, SETTING } = require("../src/core/constants");

test("core/track: 歌手拼接", () => {
  const t = makeTrack({ artists: [{ name: "A" }, { name: "B" }, { name: "" }] });
  assert.equal(trackUtil.artistsText(t), "A / B");
  assert.equal(trackUtil.artistsText({ title: "X" }), "");
  assert.equal(trackUtil.artistsText(null), "");
});

test("core/text: 关键词拆分与归一化", () => {
  assert.deepEqual(text.splitKeyword("晴天"), { title: "晴天", artist: "" });
  assert.deepEqual(text.splitKeyword("晴天 - 周杰伦"), { title: "晴天", artist: "周杰伦" });
  assert.deepEqual(text.splitKeyword("晴天  周杰伦"), { title: "晴天", artist: "周杰伦" });
  assert.equal(text.normalize("Hello (Live) - World!"), "hello world");
  assert.equal(text.relevance("晴天", "周杰伦", "晴天", "周杰伦", true), 9);
  assert.equal(text.relevance("晴天", "周杰伦", "晴天", "周杰伦", false), 8);
  assert.ok(text.relevance("晴天 (Live)", "周杰伦", "晴天", "周杰伦", true) > text.relevance("夜曲", "周杰伦", "晴天", "周杰伦", true));
});

test("歌曲菜单：复制热门评论可一键复制，菜单共 10 项", async () => {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host });
  tk.start();
  const t = makeTrack();
  assert.deepEqual(tk.buildMenus().map((m) => m.label), ["复制热门评论", "相似歌曲", "屏蔽这首歌", "开启相似漫游", "复制队列歌单", "歌手热门歌曲", "电台最新节目", "开启播完停止", "屏蔽这位歌手", "清空屏蔽名单"]);
  assert.equal(Object.prototype.hasOwnProperty.call(tk.buildMenus()[0], "sources"), false, "复制热门评论不设 sources，点击时校验来源");
  assert.deepEqual(tk.buildMenus()[1], { id: MENU.similarSongs, label: "相似歌曲", sources: ["netease", "qqmusic", "kugou"] });
  assert.deepEqual(tk.buildMenus()[2], { id: MENU.blockTrack, label: "屏蔽这首歌", sources: ["netease", "qqmusic", "kugou"] });
  assert.deepEqual(tk.buildMenus()[3], { id: MENU.similarRoam, label: "开启相似漫游", sources: ["netease", "qqmusic", "kugou"] });
  assert.deepEqual(tk.buildMenus()[4], { id: MENU.copyQueue, label: "复制队列歌单" });
  assert.deepEqual(tk.buildMenus()[5], { id: MENU.artistHot, label: "歌手热门歌曲", sources: ["netease"] });
  assert.deepEqual(tk.buildMenus()[6], { id: MENU.podcastLatest, label: "电台最新节目", sources: ["plugin"] });
  assert.deepEqual(tk.buildMenus()[7], { id: MENU.stopAfterQueue, label: "开启播完停止" });
  assert.equal(Object.prototype.hasOwnProperty.call(tk.buildMenus()[7], "sources"), false);
  assert.deepEqual(tk.buildMenus()[8], { id: MENU.blockArtist, label: "屏蔽这位歌手" });
  assert.equal(Object.prototype.hasOwnProperty.call(tk.buildMenus()[8], "sources"), false);
  assert.deepEqual(tk.buildMenus()[9], { id: MENU.clearBlocked, label: "清空屏蔽名单" });
  assert.equal(Object.prototype.hasOwnProperty.call(tk.buildMenus()[9], "sources"), false);

  // 未知菜单 / 本地曲目
  assert.deepEqual(await host._test.clickMenu("nope", t), {});
  assert.deepEqual(await host._test.clickMenu(MENU.commentCopyHot, makeTrack({ source: "local" })), {
    toast: "这首歌不支持查看评论",
  });

  // 正常返回热门评论
  host._test.apiResponses.push({
    ok: true,
    body: {
      hotComments: [
        { user: { nickname: "甲" }, content: "真好听", likedCount: 12 },
        { user: { nickname: "乙" }, content: "   " },
        { user: { nickname: "丙" }, content: "第二段\n换行", likedCount: 3 },
      ],
    },
  });
  const res = await host._test.clickMenu(MENU.commentCopyHot, t);
  assert.equal(res.toast, "已复制 2 条热门评论");
  assert.equal(
    res.copyText,
    "《晴天》 - 周杰伦 热门评论\n1. 甲：真好听（赞 12）\n2. 丙：第二段 换行（赞 3）",
  );

  // 接口失败 / 空评论
  host._test.apiResponses.push({ ok: false, error: "nope" });
  assert.deepEqual(await host._test.clickMenu(MENU.commentCopyHot, t), { toast: "获取评论失败" });
  host._test.apiResponses.push({ ok: true, body: { hotComments: [] } });
  assert.deepEqual(await host._test.clickMenu(MENU.commentCopyHot, t), { toast: "这首歌暂无热门评论" });

  // QQ / 酷狗 参数与解析分支
  const qq = makeTrack({ source: "qqmusic", id: "q1", extId: "mid1" });
  host._test.apiResponses.push({ ok: true, data: { comments: [{ Nick: "Q", Content: "qq评论", PraiseNum: 5 }] } });
  const qqRes = await host._test.clickMenu(MENU.commentCopyHot, qq);
  assert.equal(host._test.calls.api[3].platform, "qqmusic");
  assert.equal(host._test.calls.api[3].params.id, "mid1");
  assert.equal(qqRes.toast, "已复制 1 条热门评论");
  const kg = makeTrack({ source: "kugou", id: "k1" });
  host._test.apiResponses.push({ ok: true, data: { data: { list: [{ user_name: "K", content: "酷狗评论", like: { count: 1 } }] } } });
  const kgRes = await host._test.clickMenu(MENU.commentCopyHot, kg);
  assert.equal(kgRes.toast, "已复制 1 条热门评论");
  assert.match(kgRes.copyText, /K：酷狗评论（赞 1）/);
});

test("设置：只保留 7 项用户语设置，已移除 Next 自带功能的设置项", () => {
  const settings = buildSettings();
  assert.equal(settings.length, 7);
  const keys = settings.map((s) => s.key);
  assert.deepEqual(keys, [
    SETTING.lyricEnabled,
    SETTING.coverEnabled,
    SETTING.commentFullscreenEnabled,
    SETTING.volumeEnabled,
    SETTING.volumeMax,
    SETTING.volumeNightEnabled,
    SETTING.volumeNightRange,
  ]);
  const banned = /LRCLIB|iTunes|iTunes Search|SPlayer|API|\bjs\b|TTML|DOM|CSS|inspector/i;
  for (const s of settings) {
    assert.doesNotMatch(s.label, banned, "label 含技术词：" + s.label);
    if (s.description) assert.doesNotMatch(s.description, banned, "description 含技术词：" + s.description);
  }
  assert.equal(new Set(settings.map((s) => s.label)).size, settings.length, "设置 label 不重复");
  assert.ok(settings.some((s) => s.key === SETTING.commentFullscreenEnabled && s.label === "评论全屏" && s.default === true));
  assert.ok(settings.some((s) => s.key === SETTING.volumeEnabled && s.label === "限制最大音量"));
  assert.ok(settings.some((s) => s.key === SETTING.volumeMax && s.label === "音量上限"));
  assert.equal(settings.filter((s) => s.label === "音量上限").length, 1, "「音量上限」只出现一次");
  assert.equal(SETTING.sleepMenuEnabled, undefined, "定时关闭设置已移除");
  assert.equal(SETTING.historyEnabled, undefined, "播放记录设置已移除");
  assert.equal(SETTING.fadeInEnabled, undefined, "音量渐入设置已移除");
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
      const parts = literal.split(/" \+ [^+]+ \+ "/).filter(Boolean);
      for (const part of parts) {
        const cjk = (part.match(/[\u4e00-\u9fff]/g) || []).length;
        assert.ok(cjk <= 12, file + " toast 超过 12 个中文字符：" + literal);
        assert.doesNotMatch(part, banned, file + " toast 含技术词：" + literal);
      }
      count += 1;
    }
  }
  assert.ok(count >= 4, "应扫描到足够的 toast 字面量，实际 " + count);
});

test("注册：清单中的设置默认值写入宿主，权限事件与控制标记正确", () => {
  const host = createFakeHost();
  const tk = createToolkit({ splayer: host });
  tk.start();
  const reg = host._test.registrations[0];
  assert.equal(reg.controls, true);
  assert.deepEqual(reg.events, ["trackChange", "playStateChange"]);
  assert.equal(reg.settings.find((s) => s.key === SETTING.commentFullscreenEnabled).default, true);
  assert.equal(reg.settings.find((s) => s.key === SETTING.volumeEnabled).default, false);
  assert.equal(reg.settings.find((s) => s.key === SETTING.lyricEnabled).default, true);
  assert.equal(reg.settings.find((s) => s.key === SETTING.coverEnabled).default, true);
  assert.ok(Object.keys(reg.sources).includes("toolkit-lyric"));
  assert.ok(Object.keys(reg.sources).includes("toolkit-cover"));
  assert.equal(host._test.settings.get(SETTING.volumeMax), 80);
  assert.deepEqual(reg.menus.map((m) => m.id), [MENU.commentCopyHot, MENU.similarSongs, MENU.blockTrack, MENU.similarRoam, MENU.copyQueue, MENU.artistHot, MENU.podcastLatest, MENU.stopAfterQueue, MENU.blockArtist, MENU.clearBlocked]);
  assert.deepEqual(Object.keys(MENU), ["commentCopyHot", "similarSongs", "similarRoam", "blockTrack", "copyQueue", "artistHot", "podcastLatest", "stopAfterQueue", "blockArtist", "clearBlocked"]);
  assert.equal(host._test.calls.pause.length, 0);
  assert.equal(host._test.calls.setVolume.length, 0);
});
