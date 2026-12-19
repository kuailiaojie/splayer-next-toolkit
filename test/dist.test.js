"use strict";

/**
 * 产物集成测试：在 node:vm 里加载 dist 单文件（模拟宿主注入 splayer 的方式），
 * 校验清单字段、注册内容以及菜单交互。
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");

const DIST = path.resolve(__dirname, "..", "dist", "splayer-next-toolkit.user.js");

function loadDist(host) {
  const code = fs.readFileSync(DIST, "utf8");
  const sandbox = {
    splayer: host,
    console: console,
    Buffer: Buffer,
    URL: URL,
    URLSearchParams: URLSearchParams,
    TextEncoder: TextEncoder,
    TextDecoder: TextDecoder,
    btoa: btoa,
    atob: atob,
    setTimeout: host._test.setTimeout.bind(host._test),
    clearTimeout: host._test.clearTimeout.bind(host._test),
    Date: Date,
    Promise: Promise,
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "splayer-next-toolkit.user.js" });
}

test("dist：清单字段完整且 @apiLevel/@grant 与所用方法一致", () => {
  const code = fs.readFileSync(DIST, "utf8");
  const header = code.slice(0, code.indexOf("*/"));
  for (const tag of ["@name", "@id", "@version", "@description", "@author", "@homepage", "@updateUrl", "@changelog", "@apiLevel", "@grant"]) {
    assert.match(header, new RegExp("\\*\\s*" + tag + "\\s"), "缺少 " + tag);
  }
  // 用到 API 5 的 cover 候选字段与 total / hasMore；更高的能力未使用
  assert.match(header, /@apiLevel 5/);
  assert.match(header, /@version 2\.4\.0/);
  assert.match(header, /@changelog v2\.4\.0：新增「队列播完停止」/);
  const grant = /@grant (.*)/.exec(header)[1].trim().split(/\s+/).sort();
  assert.deepEqual(grant, ["api", "control", "network", "ui"], "只申请实际用到的权限");
  assert.doesNotMatch(header, /library\b/);
  assert.match(header, /@homepage https:\/\/github\.com\/kuailiaojie\/splayer-next-toolkit/);
  assert.match(header, /@updateUrl https:\/\/raw\.githubusercontent\.com\/kuailiaojie\/splayer-next-toolkit\/master\/dist\/splayer-next-toolkit\.user\.js/);
  // 产物中不应出现对宿主未提供能力的依赖
  assert.doesNotMatch(code, /\brequire\(["']/, "产物里不应出现疑似敏感用法 require(\"...\")");
  // 与 SPlayer-Dev/plugins scripts/header.mjs 的静态校验保持一致
  const field = (tag) => new RegExp("\\*\\s*" + tag + "\\s+(.+)").exec(header)[1].trim();
  assert.match(field("@id"), /^[A-Za-z0-9_.:-]{1,64}$/);
  assert.ok(field("@name").length <= 24, "@name 超出市场 24 字上限");
  assert.ok(field("@description").length <= 256, "@description 超出市场 256 字上限");
  assert.ok(field("@author").length <= 56);
  assert.ok(field("@homepage").length <= 256);
  assert.ok(field("@updateUrl").length <= 256);
  assert.match(field("@version"), /^\d+(\.\d+)*$/);
  assert.match(field("@apiLevel"), /^[1-9]\d*$/);
  const dangerPatterns = [
    /\beval\s*\(/,
    /\bFunction\s*\(/,
    /child_process/,
    /process\.(env|exit|binding|mainModule)/,
    /require\s*\(\s*['"]/,
  ];
  for (const pattern of dangerPatterns) {
    assert.doesNotMatch(code, pattern, "不应命中市场静态检查的敏感用法 " + pattern);
  }
});

test("dist：在无 DOM 的 vm 沙箱中加载后完成注册，菜单与设置可用", async () => {
  const host = createFakeHost();
  loadDist(host);
  const reg = host._test.registrations[0];
  assert.ok(reg, "应调用 register");
  assert.equal(reg.controls, true);
  assert.deepEqual(Array.from(reg.events), ["trackChange", "playStateChange"]);
  assert.equal(reg.settings.length, 7);
  assert.equal(reg.menus.length, 10);
  const menuIds = reg.menus.map((m) => m.id);
  assert.deepEqual(Array.from(menuIds).sort(), ["artistHot", "blockArtist", "blockTrack", "clearBlocked", "commentCopyHot", "copyQueue", "podcastLatest", "similarRoam", "similarSongs", "stopAfterQueue"]);
  assert.equal(reg.menus[0].id, "commentCopyHot");
  assert.equal(reg.menus[0].label, "复制热门评论");
  assert.equal(reg.menus[0].sources, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(reg.menus[0], "sources"), false);
  assert.equal(reg.menus[1].id, "similarSongs");
  assert.equal(reg.menus[1].label, "相似歌曲");
  assert.deepEqual(Array.from(reg.menus[1].sources), ["netease", "qqmusic", "kugou"]);
  assert.equal(reg.menus[2].id, "blockTrack");
  assert.equal(reg.menus[2].label, "屏蔽这首歌");
  assert.deepEqual(Array.from(reg.menus[2].sources), ["netease", "qqmusic", "kugou"]);
  assert.equal(reg.menus[3].id, "similarRoam");
  assert.equal(reg.menus[3].label, "开启相似漫游");
  assert.deepEqual(Array.from(reg.menus[3].sources), ["netease", "qqmusic", "kugou"]);
  assert.equal(reg.menus[4].id, "copyQueue");
  assert.equal(reg.menus[4].label, "复制队列歌单");
  assert.equal(reg.menus[4].sources, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(reg.menus[4], "sources"), false);
  assert.equal(reg.menus[5].id, "artistHot");
  assert.equal(reg.menus[5].label, "歌手热门歌曲");
  assert.deepEqual(Array.from(reg.menus[5].sources), ["netease"]);
  assert.equal(reg.menus[6].id, "podcastLatest");
  assert.equal(reg.menus[6].label, "电台最新节目");
  assert.deepEqual(Array.from(reg.menus[6].sources), ["plugin"]);
  assert.equal(reg.menus[7].id, "stopAfterQueue");
  assert.equal(reg.menus[7].label, "开启播完停止");
  assert.equal(reg.menus[7].sources, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(reg.menus[7], "sources"), false);
  assert.equal(reg.menus[8].id, "blockArtist");
  assert.equal(reg.menus[8].label, "屏蔽这位歌手");
  assert.equal(reg.menus[8].sources, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(reg.menus[8], "sources"), false);
  assert.equal(reg.menus[9].id, "clearBlocked");
  assert.equal(reg.menus[9].label, "清空屏蔽名单");
  assert.equal(reg.menus[9].sources, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(reg.menus[9], "sources"), false);
  assert.deepEqual(Object.keys(reg.sources).sort(), ["toolkit-cover", "toolkit-lyric", "toolkit-podcast"]);
  assert.ok(reg.sources["toolkit-lyric"] && reg.sources["toolkit-cover"] && reg.sources["toolkit-podcast"]);
  assert.equal(reg.sources["toolkit-podcast"].name, "Toolkit 播客（网易云）");
  assert.deepEqual(Array.from(reg.sources["toolkit-podcast"].actions), ["musicSearch", "musicUrl", "musicLyric"]);

  host._test.apiResponses.push({
    ok: true,
    body: { hotComments: [{ user: { nickname: "甲" }, content: "好听", likedCount: 2 }] },
  });
  const res = await host._test.clickMenu("commentCopyHot", makeTrack());
  assert.equal(res.toast, "已复制 1 条热门评论");
  assert.match(res.copyText, /甲：好听（赞 2）/);

  host._test.apiResponses.push({
    ok: true,
    status: 200,
    body: { hotSongs: [{ id: 501, name: "热门一", duration: 1000, artists: [{ id: 1, name: "歌手" }], album: { id: 9, name: "专辑", picUrl: "https://example.com/a.jpg" } }] },
  });
  const hotRes = await host._test.clickMenu("artistHot", makeTrack({ id: "9999", artists: [{ id: "1", name: "歌手" }] }));
  assert.equal(hotRes.toast, "已加入 1 首热门歌曲");
  assert.equal(host._test.calls.api[host._test.calls.api.length - 1].name, "artists");
  assert.equal(host._test.calls.addToQueue[0].tracks[0].id, "501");
  assert.ok(host._test.log.info.some((args) => String(args[0]).includes("ready")));
  // 评论全屏在非 Electron 环境静默跳过，不应抛错或刷日志
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(host._test.log.warn.length, 0);
  assert.equal(host._test.log.info.filter((args) => String(args[0]).includes("ready")).length, 1);
});

test("dist：设置变化不再重新注册菜单，也不应触发多余 register（宿主无需补发快照）", async () => {
  const host = createFakeHost();
  loadDist(host);
  const count = host._test.registrations.length;
  host._test.changeSetting("volumeMax", 60);
  host._test.changeSetting("commentFullscreenEnabled", false);
  host._test.changeSetting("commentFullscreenEnabled", true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(host._test.registrations.length, count);
  assert.equal(host._test.log.warn.length, 0, "静默跳过不算失败告警");
});
