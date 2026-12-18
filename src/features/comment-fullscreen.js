"use strict";

/**
 * 评论全屏：把宿主评论弹窗放大到接近全屏（96vw × 92vh）。
 *
 * 为什么需要注入：宿主官方插件 API 没有打开 / 调整宿主 UI 的入口，评论弹窗是
 * SDialog（MusicCommentsDialog.vue 传入 width="min(860px, 92vw)"、
 * height="min(720px, 84vh)"）。插件只在自己的沙箱里运行，拿不到渲染进程 DOM，
 * 因此按 issue #31 验证过的路径做最小注入：
 *   插件沙箱 Buffer -> 宿主 utility 进程 process
 *   -> process._debugProcess(ppid) 让主进程 inspector 监听 127.0.0.1:9229
 *   -> WebSocket Runtime.evaluate 在主进程里取 Electron BrowserWindow
 *   -> webContents.executeJavaScript 往主窗口渲染进程注入 <style> 与 MutationObserver
 * 只改渲染进程的样式与属性，不碰宿主外部配置、不写任何文件；只匹配评论弹窗
 * 独有的内联宽高（860px / 720px），不使用全局通配选择器，不影响其他 SDialog 和其他窗口。
 *
 * 失败（拿不到宿主 Node / 主进程 PID / 端口被占用 / 注入异常）一律静默降级，
 * 只通过 splayer.log.warn 记录一次，不弹 toast、不影响插件其他功能。
 *
 * 已知限制：宿主 loader 停用 / 卸载插件时只清理沙箱定时器与回调，不会重载渲染进程，
 * 也没有插件卸载钩子；停用或卸载后已注入的样式会保留到应用重启（设置里关闭开关可立即撤销）。
 */
const { SETTING } = require("../core/constants");

const STYLE_ID = "splayer-next-toolkit-comments-fullscreen";
const DIALOG_ATTR = "data-splayer-toolkit-comments";
const WINDOW_KEY = "__splayerNextToolkitCommentFullscreen";
const COMMENT_WIDTH_TOKEN = "860px";
const COMMENT_HEIGHT_TOKEN = "720px";
const INSPECTOR_PORT = 9229;

/** 注入到渲染进程的样式：只命中被标记的评论弹窗容器 */
function styleCss() {
  return [
    "[data-dialog-content][" + DIALOG_ATTR + '="1"] {',
    "  width: 96vw !important;",
    "  height: 92vh !important;",
    "  max-width: none !important;",
    "  max-height: none !important;",
    "}",
  ].join("\n");
}

/**
 * 在渲染进程执行的页面脚本（通过 toString 传到主进程再 executeJavaScript）。
 * 必须自包含：不能引用本模块作用域里的变量。
 * @param command - "apply" 注入样式与观察器；"remove" 撤销全部改动
 * @param cfg - 常量配置（样式 id、标记属性、匹配用的宽高 token）
 */
function pageWorker(command, cfg) {
  var doc = typeof document !== "undefined" ? document : null;
  var win = typeof window !== "undefined" ? window : null;
  if (!doc || !doc.documentElement) return { ok: false, error: "no-document" };

  function removeAll() {
    var style = doc.getElementById(cfg.styleId);
    if (style && style.parentNode) style.parentNode.removeChild(style);
    var marked = doc.querySelectorAll("[" + cfg.dialogAttr + "]");
    for (var i = 0; i < marked.length; i += 1) marked[i].removeAttribute(cfg.dialogAttr);
    var state = win && win[cfg.windowKey];
    if (state && state.observer) {
      try { state.observer.disconnect(); } catch (error) { /* ignore */ }
    }
    if (win) {
      try { delete win[cfg.windowKey]; } catch (error) { win[cfg.windowKey] = undefined; }
    }
    return { ok: true, mode: "remove" };
  }

  if (command === "remove") return removeAll();

  var style = doc.getElementById(cfg.styleId);
  if (!style) {
    style = doc.createElement("style");
    style.id = cfg.styleId;
    style.textContent = cfg.css;
    (doc.head || doc.documentElement).appendChild(style);
  } else if (style.textContent !== cfg.css) {
    style.textContent = cfg.css;
  }

  function matches(node) {
    if (!node || typeof node.hasAttribute !== "function") return false;
    if (!node.hasAttribute("data-dialog-content")) return false;
    var width = node.style && node.style.width ? String(node.style.width) : "";
    var height = node.style && node.style.height ? String(node.style.height) : "";
    return width.indexOf(cfg.widthToken) !== -1 && height.indexOf(cfg.heightToken) !== -1;
  }

  function sweep() {
    var list = doc.querySelectorAll("[data-dialog-content]");
    var count = 0;
    for (var i = 0; i < list.length; i += 1) {
      var node = list[i];
      if (matches(node)) {
        if (node.getAttribute(cfg.dialogAttr) !== "1") node.setAttribute(cfg.dialogAttr, "1");
        count += 1;
      } else if (node.hasAttribute(cfg.dialogAttr)) {
        node.removeAttribute(cfg.dialogAttr);
      }
    }
    return count;
  }

  var state = win[cfg.windowKey] || {};
  if (!state.observer && typeof MutationObserver === "function") {
    var observer = new MutationObserver(function () { sweep(); });
    observer.observe(doc.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style"],
    });
    state.observer = observer;
    win[cfg.windowKey] = state;
  }
  var matched = sweep();
  return { ok: true, mode: "apply", matched: matched };
}

function buildPageCode(command) {
  var cfg = {
    styleId: STYLE_ID,
    dialogAttr: DIALOG_ATTR,
    windowKey: WINDOW_KEY,
    widthToken: COMMENT_WIDTH_TOKEN,
    heightToken: COMMENT_HEIGHT_TOKEN,
    css: styleCss(),
  };
  return "(" + pageWorker.toString() + ")(" + JSON.stringify(command) + "," + JSON.stringify(cfg) + ")";
}

/**
 * 在主进程里执行的桥接函数（通过 inspector 的 Runtime.evaluate 执行）。
 * 必须自包含：只用参数 cfg 与主进程全局。
 * 取 Electron -> 只挑主窗口（renderer/index.html 或本地开发地址）-> executeJavaScript。
 * 若 inspector 是本次打开的，返回前在主进程安排关闭，避免 9229 常驻。
 */
async function mainBridge(cfg) {
  try {
    if (typeof process === "undefined" || process.pid !== cfg.mainPid) {
      return { ok: false, error: "pid-mismatch" };
    }
    var path = process.getBuiltinModule("path");
    var createRequire = process.getBuiltinModule("module").createRequire;
    var candidates = [];
    try {
      if (process.resourcesPath) {
        candidates.push(path.join(process.resourcesPath, "app.asar", "out", "main", "index.js"));
        candidates.push(path.join(process.resourcesPath, "app", "out", "main", "index.js"));
      }
    } catch (error) { /* ignore */ }
    try {
      candidates.push(path.join(process.cwd(), "index.js"));
    } catch (error) { /* ignore */ }
    candidates.push(process.execPath);

    var electron = null;
    for (var i = 0; i < candidates.length && !electron; i += 1) {
      var base = candidates[i];
      try {
        if (!base || !path.isAbsolute(base)) continue;
        electron = createRequire(base)("electron");
      } catch (error) {
        electron = null;
      }
    }
    if (!electron || !electron.BrowserWindow) return { ok: false, error: "electron-unavailable" };

    function isMainWindow(win) {
      try {
        if (!win || (typeof win.isDestroyed === "function" && win.isDestroyed())) return false;
        var contents = win.webContents;
        if (!contents || typeof contents.executeJavaScript !== "function") return false;
        var url = typeof contents.getURL === "function" ? String(contents.getURL() || "") : "";
        if (/\/renderer\/index\.html(?:[?#]|$)/.test(url)) return true;
        return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?(?:[?#]|$)/.test(url);
      } catch (error) {
        return false;
      }
    }

    function waitLoaded(contents) {
      return new Promise(function (resolve) {
        if (typeof contents.isLoading !== "function" || !contents.isLoading()) return resolve();
        var done = false;
        var timer = setTimeout(finish, 8000);
        function finish() {
          if (done) return;
          done = true;
          clearTimeout(timer);
          try { contents.removeListener("did-finish-load", finish); } catch (error) { /* ignore */ }
          resolve();
        }
        try { contents.once("did-finish-load", finish); } catch (error) { finish(); }
      });
    }

    async function findMainWindows() {
      for (var attempt = 0; attempt < 15; attempt += 1) {
        var all = electron.BrowserWindow.getAllWindows();
        var matched = all.filter(isMainWindow);
        if (matched.length) return matched;
        var pending = all.filter(function (win) {
          try {
            return win && !win.isDestroyed() && win.webContents && typeof win.webContents.executeJavaScript === "function";
          } catch (error) {
            return false;
          }
        });
        if (!pending.length) return [];
        await new Promise(function (resolve) { setTimeout(resolve, 200); });
      }
      return electron.BrowserWindow.getAllWindows().filter(isMainWindow);
    }

    var windows = await findMainWindows();
    var results = [];
    for (var j = 0; j < windows.length; j += 1) {
      var contents = windows[j].webContents;
      try {
        await waitLoaded(contents);
        var result = await contents.executeJavaScript(cfg.pageCode, true);
        results.push(result);
      } catch (error) {
        results.push({ ok: false, error: String((error && error.message) || error) });
      }
    }
    return { ok: true, windows: windows.length, results: results };
  } finally {
    if (cfg.closeInspector) {
      try {
        setTimeout(function () {
          try { if (typeof process._debugEnd === "function") process._debugEnd(); } catch (error) { /* ignore */ }
        }, 600);
      } catch (error) { /* ignore */ }
    }
  }
}

/** 检测是否运行在真实宿主（Electron utility 进程）里，并拿到真实 process / 主进程 PID */
function detectHostRuntime() {
  try {
    if (typeof Buffer === "undefined" || !Buffer || !Buffer.constructor) {
      return { ok: false, skipped: true, reason: "no-buffer" };
    }
    var host = Buffer.constructor("return globalThis")();
    var node = host && host.process;
    if (!node || typeof node.getBuiltinModule !== "function") {
      return { ok: false, skipped: true, reason: "no-node" };
    }
    if (!node.versions || !node.versions.electron) {
      return { ok: false, skipped: true, reason: "not-electron" };
    }
    var pid = node.ppid;
    if (!Number.isInteger(pid) || pid <= 0) return { ok: false, reason: "no-main-pid" };
    if (typeof node._debugProcess !== "function") return { ok: false, reason: "no-debug-process" };
    return { ok: true, host: host, node: node, pid: pid };
  } catch (error) {
    return { ok: false, reason: "detect-failed", error: error };
  }
}

function delay(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function httpJson(http, url, timeoutMs) {
  return new Promise(function (resolve) {
    var done = false;
    function finish(value) {
      if (done) return;
      done = true;
      resolve(value);
    }
    var request;
    try {
      request = http.get(url, function (response) {
        var body = "";
        response.setEncoding("utf8");
        response.on("data", function (chunk) { body += chunk; });
        response.on("end", function () {
          try { finish(JSON.parse(body)); } catch (error) { finish(null); }
        });
      });
    } catch (error) {
      return finish(null);
    }
    request.on("error", function () { finish(null); });
    request.setTimeout(timeoutMs || 1500, function () {
      try { request.destroy(); } catch (error) { /* ignore */ }
      finish(null);
    });
  });
}

function cdpEvaluate(WebSocketImpl, wsUrl, expression, timeoutMs) {
  return new Promise(function (resolve) {
    if (!WebSocketImpl) return resolve({ ok: false, error: "no-websocket" });
    var socket;
    try {
      socket = new WebSocketImpl(wsUrl);
    } catch (error) {
      return resolve({ ok: false, error: String((error && error.message) || error) });
    }
    var settled = false;
    var timer = setTimeout(function () { finish({ ok: false, error: "timeout" }); }, timeoutMs || 15000);
    function finish(value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.close(); } catch (error) { /* ignore */ }
      resolve(value);
    }
    socket.onopen = function () {
      try {
        socket.send(JSON.stringify({
          id: 1,
          method: "Runtime.evaluate",
          params: {
            expression: expression,
            awaitPromise: true,
            returnByValue: true,
            includeCommandLineAPI: true,
          },
        }));
      } catch (error) {
        finish({ ok: false, error: "send: " + String((error && error.message) || error) });
      }
    };
    socket.onmessage = function (event) {
      var message;
      try { message = JSON.parse(String(event.data)); } catch (error) { return; }
      if (!message || message.id !== 1) return;
      if (message.error) return finish({ ok: false, error: message.error.message || "cdp-error" });
      var result = message.result || {};
      if (result.exceptionDetails) {
        var details = result.exceptionDetails;
        var description = details.exception && details.exception.description;
        return finish({ ok: false, error: description || details.text || "exception" });
      }
      finish({ ok: true, value: result.result ? result.result.value : undefined });
    };
    socket.onerror = function () { finish({ ok: false, error: "ws-error" }); };
    socket.onclose = function () { finish({ ok: false, error: "ws-closed" }); };
  });
}

async function findInspectorTarget(http, WebSocketImpl, pid) {
  var list = await httpJson(http, "http://127.0.0.1:" + INSPECTOR_PORT + "/json/list", 700);
  if (!Array.isArray(list)) return null;
  for (var i = 0; i < list.length; i += 1) {
    var entry = list[i];
    if (!entry || !entry.webSocketDebuggerUrl || entry.type !== "node") continue;
    var probe = await cdpEvaluate(WebSocketImpl, entry.webSocketDebuggerUrl, "process.pid", 1500);
    if (probe && probe.ok && Number(probe.value) === Number(pid)) return entry;
  }
  return null;
}

function makeLogOnce(splayer) {
  var warned = false;
  return function (tag, message, error) {
    if (warned) return;
    warned = true;
    try {
      var detail = error ? (error && error.message ? error.message : String(error)) : "";
      splayer.log.warn("[toolkit] comment fullscreen unavailable:", message, detail);
    } catch (ignored) { /* ignore */ }
  };
}

async function injectViaInspector(mode, pageCode, logOnce) {
  var runtime = detectHostRuntime();
  if (!runtime.ok) {
    if (!runtime.skipped) logOnce("fullscreen", runtime.reason, runtime.error);
    return { ok: false, skipped: !!runtime.skipped, reason: runtime.reason };
  }
  var node = runtime.node;
  var host = runtime.host;
  var http;
  try {
    http = node.getBuiltinModule("http");
  } catch (error) {
    http = null;
  }
  var WebSocketImpl = host.WebSocket;
  if (!http || !WebSocketImpl) {
    logOnce("fullscreen", "no-transport", null);
    return { ok: false, reason: "no-transport" };
  }

  var target = await findInspectorTarget(http, WebSocketImpl, runtime.pid);
  var opened = false;
  if (!target) {
    try {
      node._debugProcess(runtime.pid);
      opened = true;
    } catch (error) {
      logOnce("fullscreen", "debug-process-failed", error);
      return { ok: false, reason: "debug-process" };
    }
    for (var attempt = 0; attempt < 60 && !target; attempt += 1) {
      target = await findInspectorTarget(http, WebSocketImpl, runtime.pid);
      if (!target) await delay(100);
    }
  }
  if (!target) {
    logOnce("fullscreen", "inspector-target-not-found", null);
    return { ok: false, reason: "inspector-target-not-found" };
  }

  var mainExecuted = false;
  try {
    var bridgeCfg = { mainPid: runtime.pid, pageCode: pageCode, closeInspector: opened };
    var expression = "(" + mainBridge.toString() + ")(" + JSON.stringify(bridgeCfg) + ")";
    var evaluated = await cdpEvaluate(WebSocketImpl, target.webSocketDebuggerUrl, expression, 20000);
    if (!evaluated || !evaluated.ok) {
      logOnce("fullscreen", "evaluate-failed", evaluated && evaluated.error);
      return { ok: false, reason: "evaluate" };
    }
    mainExecuted = true;
    var value = evaluated.value;
    if (!value || value.ok === false) {
      logOnce("fullscreen", "bridge-failed", value && value.error);
      return { ok: false, reason: (value && value.error) || "bridge-failed" };
    }
    var results = Array.isArray(value.results) ? value.results : [];
    var okCount = results.filter(function (item) { return item && item.ok; }).length;
    if (!value.windows || !okCount) {
      logOnce("fullscreen", value.windows === 0 ? "no-window" : "page-script-failed", null);
      return { ok: false, reason: value.windows === 0 ? "no-window" : "page-script-failed", windows: value.windows || 0 };
    }
    return { ok: true, mode: mode, windows: value.windows, pages: okCount };
  } finally {
    if (opened) {
      try {
        host.setTimeout(function () {
          try { node._debugEnd(); } catch (error) { /* ignore */ }
          // 主进程桥接没跑起来时 inspector 可能仍开着：再尝试从主进程侧关闭一次
          if (!mainExecuted) {
            cdpEvaluate(WebSocketImpl, target.webSocketDebuggerUrl, "process._debugEnd()", 1200).catch(function () {});
          }
        }, 1000);
      } catch (error) { /* ignore */ }
    }
  }
}

/**
 * 创建评论全屏模块。
 * options.transport(mode, pageCode) 仅测试注入用；生产环境走 inspector 注入。
 */
function createCommentFullscreen(ctx, options) {
  const splayer = ctx.splayer;
  const transport = options && typeof options.transport === "function" ? options.transport : null;
  const logOnce = makeLogOnce(splayer);
  const state = { current: null, lastResult: null };
  let queue = Promise.resolve();

  function isEnabled() {
    return splayer.getSetting(SETTING.commentFullscreenEnabled) !== false;
  }

  async function run(mode) {
    const pageCode = buildPageCode(mode);
    let result;
    try {
      if (transport) result = await transport(mode, pageCode);
      else result = await injectViaInspector(mode, pageCode, logOnce);
    } catch (error) {
      logOnce("fullscreen", "inject-exception", error);
      result = { ok: false, reason: "exception" };
    }
    state.lastResult = result;
    if (result && result.ok) state.current = mode === "apply" ? "apply" : null;
    return result;
  }

  function enqueue(mode) {
    queue = queue.then(function () { return run(mode); }, function () { return run(mode); });
    return queue;
  }

  function activate() {
    if (!isEnabled()) return Promise.resolve({ ok: false, skipped: true, reason: "disabled" });
    return enqueue("apply");
  }

  function deactivate() {
    return enqueue("remove");
  }

  function onSettingChange(value) {
    if (value === false) return deactivate();
    return activate();
  }

  /** 插件启动：开启时注入；关闭时也执行一次撤销，清理上次异常残留的样式 */
  function start() {
    return isEnabled() ? activate() : deactivate();
  }

  function whenIdle() {
    return queue;
  }

  return { start, activate, deactivate, onSettingChange, whenIdle, buildPageCode, styleCss, _state: state };
}

module.exports = {
  createCommentFullscreen,
  buildPageCode,
  styleCss,
  detectHostRuntime,
  STYLE_ID,
  DIALOG_ATTR,
  WINDOW_KEY,
  COMMENT_WIDTH_TOKEN,
  COMMENT_HEIGHT_TOKEN,
  INSPECTOR_PORT,
};
