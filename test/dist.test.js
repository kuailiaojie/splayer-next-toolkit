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
  for (const tag of ["@name", "@id", "@version", "@description", "@author", "@apiLevel", "@grant"]) {
    assert.match(header, new RegExp("\\*\\s*" + tag + "\\s"), "缺少 " + tag);
  }
  assert.match(header, /@apiLevel 4/);
  const grant = /@grant (.*)/.exec(header)[1].trim().split(/\s+/).sort();
  assert.deepEqual(grant, ["control", "network", "ui"], "只申请实际用到的权限");
  assert.doesNotMatch(header, /library|api\b/);
  // 产物中不应出现对宿主未提供能力的依赖
  assert.doesNotMatch(code, /\brequire\(["'][^.]/, "不应 require 任何 Node 内置/第三方模块");
  assert.doesNotMatch(code, /\bdocument\.|\bwindow\./, "不应依赖 DOM");
});

test("dist：在 vm 沙箱中加载后完成注册，菜单与事件可用", async () => {
  const host = createFakeHost();
  loadDist(host);
  const reg = host._test.registrations[0];
  assert.ok(reg, "应调用 register");
  assert.equal(reg.controls, true);
  assert.ok(reg.settings.length >= 10);
  assert.ok(reg.menus.length >= 6);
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

test("dist：设置开关变化触发重新注册（菜单 / 源）", async () => {
  const host = createFakeHost();
  loadDist(host);
  const key = host._test.registrations[0].settings.find((s) => s.label.includes("歌曲菜单")).key;
  host._test.changeSetting(key, false);
  const last = host._test.registrations[host._test.registrations.length - 1];
  assert.equal(last.menus.some((m) => m.id === "copyTitle"), false);
});
