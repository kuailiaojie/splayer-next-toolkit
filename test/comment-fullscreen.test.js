"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const {
  buildPageCode,
  styleCss,
  detectHostRuntime,
  CLASS_NAMES,
  STYLE_ID,
  DIALOG_ATTR,
  OVERLAY_ATTR,
  WINDOW_KEY,
} = require("../src/features/comment-fullscreen");
const { createFakeHost } = require("./helpers/fake-host");
const { createToolkit } = require("../src/index");
const { SETTING } = require("../src/core/constants");

function parseSimpleSelector(selector) {
  const sel = selector.trim();
  const attrMatch = /^\[([^\]\s=]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]$/.exec(sel);
  if (attrMatch) {
    const name = attrMatch[1];
    const expected = attrMatch[2] !== undefined ? attrMatch[2] : attrMatch[3] !== undefined ? attrMatch[3] : attrMatch[4];
    return (el) => {
      if (!el.hasAttribute(name)) return false;
      if (expected === undefined) return true;
      return String(el.getAttribute(name)) === expected;
    };
  }
  if (sel.startsWith(".")) {
    const name = sel.slice(1);
    return (el) => el.classList.contains(name);
  }
  return (el) => el.tagName.toLowerCase() === sel.toLowerCase();
}

function selectorMatches(el, selector) {
  return selector
    .split(",")
    .map((part) => parseSimpleSelector(part))
    .some((matcher) => matcher(el));
}

function descendants(root) {
  const out = [];
  function walk(node) {
    for (const child of node.children) {
      out.push(child);
      walk(child);
    }
  }
  walk(root);
  return out;
}

function createElement(tag, attrs) {
  const el = {
    tagName: String(tag).toUpperCase(),
    attrs: new Map(Object.entries(attrs || {})),
    style: {},
    children: [],
    parentNode: null,
    parentElement: null,
    textContent: "",
    computedOverflowY: "",
  };
  Object.defineProperty(el, "id", {
    get() { return el.attrs.get("id") || ""; },
    set(value) { if (value) el.attrs.set("id", String(value)); else el.attrs.delete("id"); },
  });
  const readClasses = () => String(el.attrs.get("class") || "").split(/\s+/).filter(Boolean);
  const writeClasses = (list) => {
    if (list.length) el.attrs.set("class", list.join(" "));
    else el.attrs.delete("class");
  };
  el.classList = {
    contains(name) { return readClasses().includes(name); },
    add(name) { const list = readClasses(); if (!list.includes(name)) { list.push(name); writeClasses(list); } },
    remove(name) { writeClasses(readClasses().filter((item) => item !== name)); },
  };
  el.hasAttribute = (name) => el.attrs.has(name);
  el.getAttribute = (name) => (el.attrs.has(name) ? el.attrs.get(name) : null);
  el.setAttribute = (name, value) => { el.attrs.set(name, String(value)); };
  el.removeAttribute = (name) => { el.attrs.delete(name); };
  Object.defineProperty(el, "firstElementChild", { get() { return el.children[0] || null; } });
  Object.defineProperty(el, "lastElementChild", { get() { return el.children[el.children.length - 1] || null; } });
  Object.defineProperty(el, "previousElementSibling", {
    get() {
      if (!el.parentElement) return null;
      const index = el.parentElement.children.indexOf(el);
      return index > 0 ? el.parentElement.children[index - 1] : null;
    },
  });
  el.appendChild = (child) => {
    if (child.parentElement) child.parentElement.removeChild(child);
    child.parentNode = el;
    child.parentElement = el;
    el.children.push(child);
    return child;
  };
  el.removeChild = (child) => {
    const index = el.children.indexOf(child);
    if (index >= 0) {
      el.children.splice(index, 1);
      child.parentNode = null;
      child.parentElement = null;
    }
    return child;
  };
  el.querySelectorAll = (selector) => descendants(el).filter((node) => selectorMatches(node, selector));
  el.querySelector = (selector) => el.querySelectorAll(selector)[0] || null;
  return el;
}

function createFakeEnvironment() {
  const html = createElement("html");
  const head = createElement("head");
  const body = createElement("body");
  html.appendChild(head);
  html.appendChild(body);
  const doc = {
    documentElement: html,
    head,
    body,
    createElement(tag) { return createElement(tag); },
    getElementById(id) { return descendants(html).find((node) => node.id === id) || null; },
    querySelectorAll(selector) { return descendants(html).filter((node) => selectorMatches(node, selector)); },
    querySelector(selector) { return doc.querySelectorAll(selector)[0] || null; },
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
  const win = {
    getComputedStyle(el) {
      return { overflowY: el.computedOverflowY || "" };
    },
  };
  const sandbox = {
    document: doc,
    window: win,
    MutationObserver: FakeMutationObserver,
  };
  return { doc, win, observers, sandbox };
}

function buildCommentDialog(options) {
  const opts = options || {};
  const cardCount = typeof opts.cards === "number" ? opts.cards : 2;
  const overlay = createElement("div", { "data-dialog-overlay": "" });
  const dialog = createElement("div", {
    "data-dialog-content": "",
    class: "fixed rounded-xl shadow-xl flex flex-col bg-surface-alt",
  });
  dialog.style.width = opts.width || "min(860px, 92vw)";
  dialog.style.height = opts.height || "min(720px, 84vh)";

  const title = createElement("div", { class: "shrink-0 px-5 pt-4 pb-3 pr-12" });
  const heading = createElement("h2", { class: "text-lg font-semibold" });
  title.appendChild(heading);
  dialog.appendChild(title);

  const slot = createElement("div", { class: "flex-1 min-h-0 overflow-y-auto text-sm" });
  const root = createElement("div", { class: "flex h-full min-h-0 flex-col gap-3 px-5 pb-4" });
  const toolbar = createElement("div", { class: "flex shrink-0 items-center gap-3" });
  const tabsWrap = createElement("div", { class: "min-w-0 flex-1" });
  const tablist = createElement("div", { role: "tablist", class: "inline-flex gap-3 pb-1" });
  tabsWrap.appendChild(tablist);
  toolbar.appendChild(tabsWrap);
  toolbar.appendChild(createElement("button", { class: "w-8 h-8 rounded-full" }));
  const selectWrap = createElement("div", { class: "w-28 shrink-0" });
  selectWrap.appendChild(createElement("button", { class: "h-8.5 w-full" }));
  toolbar.appendChild(selectWrap);
  root.appendChild(toolbar);

  const scroll = createElement("div", { class: "min-h-0 flex-1 overflow-y-auto pr-1" });
  if (opts.computedOverflow !== false) scroll.computedOverflowY = "auto";
  const list = createElement("div", { class: "space-y-1.5" });
  const cards = [];
  for (let i = 0; i < cardCount; i += 1) {
    const card = createElement("div", { class: "transition-[background-color] duration-200 bg-surface-panel rounded-lg border px-3 py-2" });
    card.appendChild(createElement("p"));
    list.appendChild(card);
    cards.push(card);
  }
  scroll.appendChild(list);
  root.appendChild(scroll);

  const footer = createElement("div", { class: "flex shrink-0 items-center justify-between text-xs text-on-surface-variant" });
  footer.appendChild(createElement("span"));
  footer.appendChild(createElement("button"));
  footer.appendChild(createElement("button"));
  root.appendChild(footer);

  slot.appendChild(root);
  dialog.appendChild(slot);
  const close = createElement("button", { class: "absolute top-3 right-3" });
  dialog.appendChild(close);

  if (opts.parent) {
    if (opts.withOverlay !== false) opts.parent.appendChild(overlay);
    opts.parent.appendChild(dialog);
  }
  return { overlay, dialog, title, heading, slot, root, toolbar, tablist, scroll, list, cards, footer, close };
}

function makePlainDialog(width, height) {
  const node = createElement("div", { "data-dialog-content": "" });
  node.style.width = width;
  node.style.height = height;
  return node;
}

function runPage(command, env) {
  const result = vm.runInNewContext(buildPageCode(command), env.sandbox, { filename: "comment-page-" + command + ".js" });
  return JSON.parse(JSON.stringify(result));
}

function assertNoCustomClasses(root) {
  const all = [root].concat(descendants(root));
  for (const node of all) {
    for (const name of Object.values(CLASS_NAMES)) {
      assert.equal(node.classList.contains(name), false, "不应残留 class " + name);
    }
  }
}

test("评论全屏：样式只针对带标记的评论弹窗，宽高 96vw × 92vh、宽屏限宽 1120px 且两列排布", () => {
  const css = styleCss();
  assert.match(css, /\[data-dialog-content\]\[data-splayer-toolkit-comments="1"\]/);
  assert.match(css, /width:\s*96vw\s*!important/);
  assert.match(css, /height:\s*92vh\s*!important/);
  assert.match(css, /max-width:\s*none\s*!important/);
  assert.match(css, /max-height:\s*none\s*!important/);
  assert.match(css, /--stk-comments-content-width:\s*1120px/);
  assert.match(css, /max-width:\s*var\(--stk-comments-content-width\)/);
  assert.match(css, /border-radius:\s*20px\s*!important/);
  assert.match(css, /box-shadow:/);
  assert.match(css, /\.stk-comments-toolbar/);
  assert.match(css, /\.stk-comments-scroll::-webkit-scrollbar/);
  assert.match(css, /\.stk-comments-card:hover/);
  assert.match(css, /\.stk-comments-card[\s\S]*transition:\s*border-color/);
  assert.match(css, /\.stk-comments-footer[\s\S]*border-top:/);
  assert.match(css, /@media \(min-width: 1280px\)[\s\S]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /@media \(min-width: 1280px\)[\s\S]*break-inside:\s*avoid/);
  // 只对标记的相邻遮罩加深/模糊
  assert.match(css, /\[data-dialog-overlay\]\[data-splayer-toolkit-comments-overlay="1"\]\s*\{[\s\S]*background-color:\s*rgb\(0 0 0 \/ 0\.55\)\s*!important/);
  assert.match(css, /backdrop-filter:\s*blur\(6px\)/);
  // 使用宿主主题变量，不硬编码亮/暗主题色
  assert.match(css, /var\(--s-outline-variant\)/);
  assert.match(css, /var\(--s-primary\)/);
  assert.match(css, /var\(--s-on-surface\)/);
  assert.match(css, /var\(--s-on-surface-variant\)/);
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/);
  // 不使用全局通配/body/html/#app
  assert.doesNotMatch(css, /\*|body|html|#app/);

  const code = buildPageCode("apply");
  assert.match(code, /860px/);
  assert.match(code, /720px/);
  assert.match(code, /data-dialog-content/);
  assert.match(code, /data-splayer-toolkit-comments-overlay/);
  assert.match(code, /stk-comments-toolbar/);
  assert.match(code, /stk-comments-scroll/);
  assert.match(code, /stk-comments-footer/);
  assert.match(code, /MutationObserver/);
});

test("评论全屏页面脚本：只标记 860×720 评论弹窗及其内部自定义 class 与相邻遮罩，幂等且随 DOM 重建补标记", () => {
  const env = createFakeEnvironment();
  const comment = buildCommentDialog({ parent: env.doc.body });
  const otherOverlay = createElement("div", { "data-dialog-overlay": "" });
  env.doc.body.appendChild(otherOverlay);
  const other = makePlainDialog("460px", "auto");
  env.doc.body.appendChild(other);
  const weird = makePlainDialog("min(860px, 92vw)", "600px");
  env.doc.body.appendChild(weird);

  let res = runPage("apply", env);
  assert.deepEqual(res, { ok: true, mode: "apply", matched: 1 });
  assert.equal(comment.dialog.getAttribute(DIALOG_ATTR), "1");
  assert.equal(other.getAttribute(DIALOG_ATTR), null);
  assert.equal(weird.getAttribute(DIALOG_ATTR), null);
  assert.equal(comment.overlay.getAttribute(OVERLAY_ATTR), "1");
  assert.equal(otherOverlay.getAttribute(OVERLAY_ATTR), null, "其他弹窗的遮罩不应被标记");

  // 内部结构自定义 class：标题 / 内容容器 / 根 / 工具栏 / 滚动列表 / 卡片 / 底栏 / 关闭按钮
  assert.equal(comment.title.classList.contains(CLASS_NAMES.title), true);
  assert.equal(comment.slot.classList.contains(CLASS_NAMES.content), true);
  assert.equal(comment.root.classList.contains(CLASS_NAMES.root), true);
  assert.equal(comment.toolbar.classList.contains(CLASS_NAMES.toolbar), true);
  assert.equal(comment.scroll.classList.contains(CLASS_NAMES.scroll), true);
  assert.equal(comment.list.classList.contains(CLASS_NAMES.list), true);
  assert.equal(comment.cards[0].classList.contains(CLASS_NAMES.card), true);
  assert.equal(comment.cards[1].classList.contains(CLASS_NAMES.card), true);
  assert.equal(comment.footer.classList.contains(CLASS_NAMES.footer), true);
  assert.equal(comment.close.classList.contains(CLASS_NAMES.close), true);
  assert.equal(comment.tablist.classList.contains(CLASS_NAMES.toolbar), false);
  assertNoCustomClasses(other);
  assertNoCustomClasses(weird);

  assert.ok(env.doc.getElementById(STYLE_ID));
  assert.equal(env.doc.getElementById(STYLE_ID).textContent, styleCss());
  assert.equal(env.observers.length, 1);
  assert.equal(env.observers[0].observed.target, env.doc.documentElement);
  assert.equal(env.observers[0].observed.options.childList, true);
  assert.equal(env.observers[0].observed.options.subtree, true);
  assert.deepEqual(Array.from(env.observers[0].observed.options.attributeFilter), ["style"]);

  // 重复注入不重复创建 style / observer，class 不重复
  res = runPage("apply", env);
  assert.equal(res.matched, 1);
  assert.equal(env.doc.querySelectorAll("style").length, 1);
  assert.equal(env.observers.length, 1);
  const titleClasses = String(comment.title.getAttribute("class")).split(/\s+/).filter((name) => name === CLASS_NAMES.title);
  assert.equal(titleClasses.length, 1);

  // 新卡片出现后由 MutationObserver 补 class
  const extraCard = createElement("div", { class: "bg-surface-panel rounded-lg border" });
  comment.list.appendChild(extraCard);
  env.observers[0].trigger();
  assert.equal(extraCard.classList.contains(CLASS_NAMES.card), true);

  // 尺寸变化后取消标记并清理内部 class；恢复后重新标记
  comment.dialog.style.height = "300px";
  env.observers[0].trigger();
  assert.equal(comment.dialog.getAttribute(DIALOG_ATTR), null);
  assert.equal(comment.overlay.getAttribute(OVERLAY_ATTR), null);
  assertNoCustomClasses(comment.dialog);
  comment.dialog.style.height = "min(720px, 84vh)";
  env.observers[0].trigger();
  assert.equal(comment.dialog.getAttribute(DIALOG_ATTR), "1");
  assert.equal(comment.overlay.getAttribute(OVERLAY_ATTR), "1");
  assert.equal(comment.root.classList.contains(CLASS_NAMES.root), true);

  // destroy-on-close 后重新打开：新 DOM 重新打标记
  env.doc.body.removeChild(comment.dialog);
  env.doc.body.removeChild(comment.overlay);
  const reopened = buildCommentDialog({ parent: env.doc.body, cards: 1 });
  env.observers[0].trigger();
  assert.equal(reopened.dialog.getAttribute(DIALOG_ATTR), "1");
  assert.equal(reopened.overlay.getAttribute(OVERLAY_ATTR), "1");
  assert.equal(reopened.root.classList.contains(CLASS_NAMES.root), true);
  assert.equal(reopened.toolbar.classList.contains(CLASS_NAMES.toolbar), true);
  assert.equal(reopened.scroll.classList.contains(CLASS_NAMES.scroll), true);
  assert.equal(reopened.footer.classList.contains(CLASS_NAMES.footer), true);
  assert.equal(reopened.cards[0].classList.contains(CLASS_NAMES.card), true);
  assert.equal(other.getAttribute(DIALOG_ATTR), null);
  assert.equal(otherOverlay.getAttribute(OVERLAY_ATTR), null);

  // 撤销：样式、标记属性、自定义 class、observer、window 状态全部清理
  res = runPage("remove", env);
  assert.deepEqual(res, { ok: true, mode: "remove" });
  assert.equal(env.doc.getElementById(STYLE_ID), null);
  assert.equal(reopened.dialog.getAttribute(DIALOG_ATTR), null);
  assert.equal(reopened.overlay.getAttribute(OVERLAY_ATTR), null);
  assert.equal(weird.getAttribute(DIALOG_ATTR), null);
  assert.equal(other.getAttribute(DIALOG_ATTR), null);
  assertNoCustomClasses(reopened.dialog);
  assert.equal(env.observers[0].disconnected, true);
  assert.equal(env.win[WINDOW_KEY], undefined);
});

test("评论全屏页面脚本：遮罩不是紧邻兄弟节点时安全跳过，只保留弹窗本体标记", () => {
  const env = createFakeEnvironment();
  const overlay = createElement("div", { "data-dialog-overlay": "" });
  const spacer = createElement("div");
  const comment = buildCommentDialog({ parent: null });
  env.doc.body.appendChild(overlay);
  env.doc.body.appendChild(spacer);
  env.doc.body.appendChild(comment.dialog);

  const res = runPage("apply", env);
  assert.equal(res.matched, 1);
  assert.equal(comment.dialog.getAttribute(DIALOG_ATTR), "1");
  assert.equal(comment.root.classList.contains(CLASS_NAMES.root), true);
  assert.equal(overlay.getAttribute(OVERLAY_ATTR), null);
  assert.equal(env.observers.length, 1);
});

test("评论全屏页面脚本：没有 getComputedStyle 时按 overflow-y 工具类回退识别滚动容器", () => {
  const env = createFakeEnvironment();
  env.win.getComputedStyle = null;
  const comment = buildCommentDialog({ parent: env.doc.body, computedOverflow: false });
  assert.equal(comment.scroll.classList.contains("overflow-y-auto"), true);

  const res = runPage("apply", env);
  assert.equal(res.matched, 1);
  assert.equal(comment.scroll.classList.contains(CLASS_NAMES.scroll), true);
  assert.equal(comment.list.classList.contains(CLASS_NAMES.list), true);
  assert.equal(comment.cards[0].classList.contains(CLASS_NAMES.card), true);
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
  assert.match(calls[0].pageCode, /stk-comments-card/);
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
  assert.equal(tk.buildMenus().length, 10, "菜单仍正常注册/可用");
});

test("评论全屏：transport 返回 ok:false 时不抛出且算未成功", async () => {
  const { tk } = bootWithTransport(undefined, async function () {
    return { ok: false, reason: "no-window" };
  });
  const res = await tk.fullscreen.activate();
  assert.deepEqual(res, { ok: false, reason: "no-window" });
  assert.equal(tk.fullscreen._state.current, null);
});
