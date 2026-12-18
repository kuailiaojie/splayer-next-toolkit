"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const {
  buildPageCode,
  styleCss,
  detectHostRuntime,
  STYLE_ID,
  DIALOG_ATTR,
  WINDOW_KEY,
} = require("../src/features/comment-fullscreen");
const { createFakeHost } = require("./helpers/fake-host");
const { createToolkit } = require("../src/index");
const { SETTING } = require("../src/core/constants");

function makeDialogNode(width, height, isDialog) {
  const attrs = new Map();
  if (isDialog !== false) attrs.set("data-dialog-content", "");
  return {
    style: { width: width, height: height },
    hasAttribute(name) { return attrs.has(name); },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    removeAttribute(name) { attrs.delete(name); },
  };
}

function createFakeEnvironment(nodes) {
  const doc = {
    documentElement: { tagName: "html" },
    head: null,
    nodes: nodes.slice(),
    styles: [],
    createElement(tag) {
      assert.equal(tag, "style");
      return { id: "", textContent: "", parentNode: null };
    },
    getElementById(id) {
      return doc.styles.find((item) => item.id === id) || null;
    },
    querySelectorAll(selector) {
      if (selector === "[data-dialog-content]") {
        return doc.nodes.filter((node) => node.hasAttribute("data-dialog-content"));
      }
      const match = /^\[([^\]]+)\]$/.exec(selector);
      if (match) return doc.nodes.filter((node) => node.hasAttribute(match[1]));
      throw new Error("unsupported selector " + selector);
    },
  };
  doc.head = {
    children: [],
    appendChild(el) {
      el.parentNode = doc.head;
      doc.head.children.push(el);
      if (el.id) doc.styles.push(el);
    },
    removeChild(el) {
      const index = doc.head.children.indexOf(el);
      if (index >= 0) doc.head.children.splice(index, 1);
      doc.styles = doc.styles.filter((item) => item !== el);
      el.parentNode = null;
    },
  };
  const observers = [];
  function FakeMutationObserver(callback) {
    this.callback = callback;
    this.observed = null;
    this.disconnected = false;
    observers.push(this);
  }
  FakeMutationObserver.prototype.observe = function (target, options) {
    this.observed = { target: target, options: options };
  };
  FakeMutationObserver.prototype.disconnect = function () {
    this.disconnected = true;
  };
  FakeMutationObserver.prototype.trigger = function () {
    this.callback();
  };
  const win = {};
  const sandbox = {
    document: doc,
    window: win,
    MutationObserver: FakeMutationObserver,
  };
  return { doc, win, observers, sandbox };
}

function runPage(command, sandbox) {
  const result = vm.runInNewContext(buildPageCode(command), sandbox, { filename: "comment-page-" + command + ".js" });
  return JSON.parse(JSON.stringify(result));
}

test("评论全屏：样式只针对带标记的评论弹窗，宽高为 96vw × 92vh 且取消最大宽高", () => {
  const css = styleCss();
  assert.match(css, /\[data-dialog-content\]\[data-splayer-toolkit-comments="1"\]/);
  assert.match(css, /width:\s*96vw\s*!important/);
  assert.match(css, /height:\s*92vh\s*!important/);
  assert.match(css, /max-width:\s*none\s*!important/);
  assert.match(css, /max-height:\s*none\s*!important/);
  assert.doesNotMatch(css, /\*|body|html|#app/);
  const code = buildPageCode("apply");
  assert.match(code, /860px/);
  assert.match(code, /720px/);
  assert.match(code, /data-dialog-content/);
  assert.match(code, /MutationObserver/);
});

test("评论全屏页面脚本：只标记 860×720 的弹窗，重复注入幂等，MutationObserver 补标记新弹窗", () => {
  const comment = makeDialogNode("min(860px, 92vw)", "min(720px, 84vh)");
  const other = makeDialogNode("460px", "auto");
  const weird = makeDialogNode("min(860px, 92vw)", "600px");
  const env = createFakeEnvironment([comment, other, weird]);

  let res = runPage("apply", env.sandbox);
  assert.deepEqual(res, { ok: true, mode: "apply", matched: 1 });
  assert.equal(comment.getAttribute(DIALOG_ATTR), "1");
  assert.equal(other.getAttribute(DIALOG_ATTR), null);
  assert.equal(weird.getAttribute(DIALOG_ATTR), null);
  assert.equal(env.doc.styles.length, 1);
  assert.equal(env.doc.styles[0].id, STYLE_ID);
  assert.equal(env.doc.styles[0].textContent, styleCss());
  assert.equal(env.observers.length, 1);
  assert.equal(env.observers[0].observed.target, env.doc.documentElement);
  assert.equal(env.observers[0].observed.options.childList, true);
  assert.equal(env.observers[0].observed.options.subtree, true);
  assert.deepEqual(Array.from(env.observers[0].observed.options.attributeFilter), ["style"]);

  // 重复注入不重复创建 style / observer
  res = runPage("apply", env.sandbox);
  assert.equal(res.matched, 1);
  assert.equal(env.doc.styles.length, 1);
  assert.equal(env.observers.length, 1);

  // 新弹窗出现后由 MutationObserver 补标记；尺寸不符的旧节点不标记
  const later = makeDialogNode("min(860px, 92vw)", "min(720px, 84vh)");
  env.doc.nodes.push(later);
  env.observers[0].trigger();
  assert.equal(later.getAttribute(DIALOG_ATTR), "1");
  assert.equal(other.getAttribute(DIALOG_ATTR), null);

  // 形似但不是评论弹窗的节点（属性值变化）会被取消标记
  comment.style.height = "300px";
  env.observers[0].trigger();
  assert.equal(comment.getAttribute(DIALOG_ATTR), null);
  comment.style.height = "min(720px, 84vh)";
  env.observers[0].trigger();
  assert.equal(comment.getAttribute(DIALOG_ATTR), "1");

  res = runPage("remove", env.sandbox);
  assert.deepEqual(res, { ok: true, mode: "remove" });
  assert.equal(env.doc.styles.length, 0);
  assert.equal(comment.getAttribute(DIALOG_ATTR), null);
  assert.equal(later.getAttribute(DIALOG_ATTR), null);
  assert.equal(env.observers[0].disconnected, true);
  assert.equal(env.win[WINDOW_KEY], undefined);
});

test("评论全屏：不支持宿主环境时静默跳过，不报错", async () => {
  const runtime = detectHostRuntime();
  assert.equal(runtime.ok, false);
  assert.equal(runtime.skipped, true);
  assert.equal(runtime.reason, "not-electron");
});

function bootWithTransport(hostOptions, transport) {
  const host = createFakeHost(hostOptions);
  if (hostOptions && hostOptions.beforeStart) hostOptions.beforeStart(host);
  const calls = [];
  const tk = createToolkit({
    splayer: host,
    commentFullscreenTransport: async function (mode, pageCode) {
      calls.push({ mode: mode, pageCode: pageCode });
      if (transport) return transport(mode, pageCode);
      return { ok: true, windows: 1, results: [{ ok: true, mode: mode }] };
    },
  });
  tk.start();
  return { host, tk, calls };
}

test("评论全屏：默认开启注入，设置关闭时撤销注入，重新打开再注入", async () => {
  const { host, tk, calls } = bootWithTransport();
  await tk.fullscreen.whenIdle();
  assert.deepEqual(calls.map((c) => c.mode), ["apply"]);
  assert.match(calls[0].pageCode, /96vw/);
  assert.equal(tk.fullscreen._state.current, "apply");

  host._test.changeSetting(SETTING.commentFullscreenEnabled, false);
  await tk.fullscreen.whenIdle();
  assert.deepEqual(calls.map((c) => c.mode), ["apply", "remove"]);
  assert.equal(tk.fullscreen._state.current, null);

  host._test.changeSetting(SETTING.commentFullscreenEnabled, true);
  await tk.fullscreen.whenIdle();
  assert.deepEqual(calls.map((c) => c.mode), ["apply", "remove", "apply"]);
});

test("评论全屏：启动时设置已关闭则执行一次清理（撤销历史残留），不注入", async () => {
  const { tk, calls } = bootWithTransport({
    beforeStart(host) {
      host._test.settings.set(SETTING.commentFullscreenEnabled, false);
    },
  });
  await tk.fullscreen.whenIdle();
  assert.deepEqual(calls.map((c) => c.mode), ["remove"]);
  assert.equal(tk.fullscreen._state.current, null);
});

test("评论全屏：注入失败 / 异常静默降级，只记录一次警告，不影响其他设置与菜单", async () => {
  let attempts = 0;
  const { host, tk } = bootWithTransport(undefined, async function () {
    attempts += 1;
    throw new Error("inspector busy");
  });
  await tk.fullscreen.whenIdle();
  host._test.changeSetting(SETTING.commentFullscreenEnabled, false);
  await tk.fullscreen.whenIdle();
  host._test.changeSetting(SETTING.commentFullscreenEnabled, true);
  await tk.fullscreen.whenIdle();
  assert.equal(attempts, 3);
  const warnings = host._test.log.warn.filter((args) => String(args[0]).includes("comment fullscreen unavailable"));
  assert.equal(warnings.length, 1, "多次失败也只记录一次警告");
  assert.equal(tk.buildMenus().length, 1, "菜单仍正常注册/可用");
});

test("评论全屏：transport 返回 ok:false 时不抛出且算未成功", async () => {
  const { tk } = bootWithTransport(undefined, async function () {
    return { ok: false, reason: "no-window" };
  });
  const res = await tk.fullscreen.activate();
  assert.deepEqual(res, { ok: false, reason: "no-window" });
  assert.equal(tk.fullscreen._state.current, null);
});
