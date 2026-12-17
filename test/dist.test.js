"use strict";

/**
 * 产物集成测试：在 node:vm 里加载 dist 单文件（模拟宿主注入 splayer 的方式），
 * 校验清单字段、注册内容以及一次菜单交互。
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
  assert.match(header, /@version 1\.1\.0/);
  const grant = /@grant (.*)/.exec(header)[1].trim().split(/\s+/).sort();
  assert.deepEqual(grant, ["api", "control", "network", "ui"], "只申请实际用到的权限");
  assert.doesNotMatch(header, /library\b/);
  assert.match(header, /@homepage https:\/\/github\.com\/kuailiaojie\/splayer-next-toolkit/);
  assert.match(header, /@updateUrl https:\/\/raw\.githubusercontent\.com\/kuailiaojie\/splayer-next-toolkit\/master\/dist\/splayer-next-toolkit\.user\.js/);
  // 产物中不应出现对宿主未提供能力的依赖
  assert.doesNotMatch(code, /\brequire\(["']/, "产物里不应出现疑似敏感用法 require(\"...\")");
  assert.doesNotMatch(code, /\bdocument\.|\bwindow\./, "不应依赖 DOM");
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

test("dist：在 vm 沙箱中加载后完成注册，菜单与事件可用", async () => {
  const host = createFakeHost();
  loadDist(host);
  const reg = host._test.registrations[0];
  assert.ok(reg, "应调用 register");
  assert.equal(reg.controls, true);
  assert.ok(reg.settings.length >= 12);
  assert.ok(reg.menus.length >= 7 && reg.menus.length <= 8);
  assert.ok(reg.sources["toolkit-lyric"] && reg.sources["toolkit-cover"]);

  const res = await host._test.clickMenu("copyTitleArtists", makeTrack());
  assert.equal(res.copyText, "晴天 - 周杰伦");
  assert.ok(host._test.log.info.some((args) => String(args[0]).includes("ready")));
  // 模拟宿主就绪快照：不应记录播放历史，也不应触发任何控制
  host._test.prime();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(await host.storage.get("playHistory"), null);
  assert.equal(host._test.calls.pause.length, 0);
});

test("dist：只有影响菜单的设置变化才重新注册 menus，其它设置不触发多余 register（避免宿主重发快照）", async () => {
  const host = createFakeHost();
  loadDist(host);
  const count = host._test.registrations.length;
  const menuKey = host._test.registrations[0].settings.find((s) => s.label === "定时关闭").key;
  const volumeKey = host._test.registrations[0].settings.find((s) => s.key === "volumeMax").key;
  host._test.changeSetting(volumeKey, 60);
  assert.equal(host._test.registrations.length, count, "非菜单设置不应重新 register");
  host._test.changeSetting(menuKey, false);
  assert.equal(host._test.registrations.length, count + 1);
  const last = host._test.registrations[host._test.registrations.length - 1];
  assert.equal(last.menus.some((m) => m.id === "sleepStart"), false);
  assert.equal(last.sources, undefined);
});
