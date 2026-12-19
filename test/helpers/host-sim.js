"use strict";

/**
 * 贴近 SPlayer-Next 真实插件宿主的测试替身：
 *  - 按 electron/main/plugins/loader.ts 的规则解析 dist 头部（@id 规范化、@grant、@apiLevel、字段上限）
 *  - 按 host.worker.ts 的方式在 node:vm 中运行脚本，注入同名 splayer API 与全局
 *  - 按 registry.ts / host.worker.ts 的语义处理 register：sources 合并；events/controls/settings/menus 替换；
 *    userSettingsCache 填默认值；插件已就绪时每次 register 后宿主会补发一次当前播放快照
 *    （playbackBridge.primePlugin：trackChange → lyricChange → playStateChange）
 *  - 按 host.ts 做权限门控（network / control / ui）
 *  - 按 metadata.ts + pickBestCandidate 实现宿主歌词 / 封面元数据匹配流程
 *
 * 这些行为均对照 SPlayer-Next 仓库源码（main 分支）实现，仅用于测试，不随插件发布。
 */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { pickBestCandidate } = require("./host-pick");
const { makeTrack } = require("./fake-host");

const HOST_API_LEVEL = 5;
const VALID_GRANTS = ["network", "control", "ui", "library", "api"];
const FIELD_LIMITS = { name: 64, description: 512, author: 64, homepage: 1024, updateUrl: 1024, version: 36, changelog: 1000 };
const DEFAULT_DIST = path.resolve(__dirname, "..", "..", "dist", "splayer-next-toolkit.user.js");

/** 与宿主 loader.ts 相同的头部解析规则 */
function parseManifest(source) {
  const fields = {};
  const blockMatch = /^\s*\/\*[\s\S]*?\*\//.exec(source);
  const block = blockMatch ? blockMatch[0].slice(2, -2) : source.slice(0, 3000);
  for (const rawLine of block.split(/\r?\n/)) {
    const m = /^\s*\*?\s*@(\w+)\s+(.+)$/.exec(rawLine);
    if (!m) continue;
    const key = m[1];
    const raw = m[2].trim();
    const limit = FIELD_LIMITS[key];
    const val = limit && raw.length > limit ? raw.slice(0, limit) + "..." : raw;
    if (key === "grant") fields.grant = raw;
    else if (key === "apiLevel") {
      const n = parseInt(val, 10);
      if (!Number.isNaN(n)) fields.apiLevel = n;
    } else if (["id", "name", "description", "author", "homepage", "version", "updateUrl", "changelog"].includes(key)) {
      fields[key] = val;
    }
  }
  const normalizeId = (raw) =>
    String(raw || "")
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^[-._]+|[-._]+$/g, "")
      .slice(0, 64);
  const slugify = (name) =>
    String(name || "")
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const hashFallback = String(fields.name || "plugin")
    .split("")
    .reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7)
    .toString(16)
    .padStart(8, "0")
    .slice(0, 8);
  const name = fields.name || "user_api_" + hashFallback;
  const id = normalizeId(fields.id) || slugify(name) || hashFallback;
  const apiLevel = fields.apiLevel == null ? 1 : fields.apiLevel;
  if (apiLevel > HOST_API_LEVEL) {
    throw Object.assign(new Error("plugin requires apiLevel " + apiLevel + " but host supports " + HOST_API_LEVEL), {
      code: "PLUGIN_API_LEVEL_MISMATCH",
    });
  }
  // loader.ts：联网权限默认提供，再并入显式声明的合法权限
  const declared = String(fields.grant || "")
    .split(/[,\s]+/)
    .map((item) => item.trim().toLowerCase())
    .filter((item) => VALID_GRANTS.includes(item));
  const grants = Array.from(new Set(["network"].concat(declared)));
  return {
    id,
    name,
    version: fields.version || "0.0.0",
    description: fields.description,
    author: fields.author,
    homepage: fields.homepage,
    apiLevel,
    grants,
    declaredGrant: fields.grant || "",
  };
}

/** 宿主 net.ts 的请求默认实现（Node fetch 版，支持 responseType 与超时） */
async function defaultRequest(url, opts) {
  const options = opts || {};
  const ctrl = new AbortController();
  const timeoutMs = Math.min(Math.max(Number(options.timeout) || 15000, 1000), 60000);
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: options.method || "GET",
      headers: options.headers || {},
      body: options.body,
      redirect: "follow",
      signal: ctrl.signal,
    });
    const headers = {};
    res.headers.forEach((value, key) => { headers[key] = value; });
    const type = options.responseType || "text";
    let body;
    if (type === "arraybuffer") body = new Uint8Array(await res.arrayBuffer());
    else if (type === "json") {
      const text = await res.text();
      try { body = JSON.parse(text); } catch { body = text; }
    } else body = await res.text();
    return { status: res.status, headers, body };
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw Object.assign(new Error("request timeout"), { code: "PLUGIN_REQUEST_TIMEOUT" });
    }
    throw Object.assign(new Error("network error: " + (err && err.message ? err.message : String(err))), {
      code: "PLUGIN_NETWORK_ERROR",
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 加载并运行 dist 插件，返回带宿主能力的测试服务对象。
 * @param {object} [options]
 * @param {string} [options.file] - 插件文件路径（默认 dist 产物）
 * @param {string} [options.locale] - 宿主 locale（默认 zh-CN）
 * @param {Function} [options.request] - 自定义 request 适配器（离线测试用）
 * @param {object} [options.userSettings] - 宿主已有的设置值
 * @param {object} [options.currentTrack] - 插件就绪时宿主快照中的当前曲目
 * @param {object} [options.status] - 初始播放状态
 */
function loadPlugin(options) {
  const opts = options || {};
  const file = opts.file || DEFAULT_DIST;
  const source = opts.source !== undefined ? opts.source : fs.readFileSync(file, "utf8");
  const manifest = parseManifest(source);
  const grants = manifest.grants.slice();

  const settings = Object.assign({}, opts.userSettings || {});
  const storage = new Map();
  const handlers = new Map();
  const playerHandlers = new Map();
  const settingHandlers = new Map();
  const registeredSources = {};
  let registration = { events: [], controls: false, settings: [], menus: [] };
  const logs = [];
  const notifications = [];
  const calls = { register: 0, request: [], setVolume: [], pause: [], play: [], next: [], prev: [], seek: [], api: [], searchOnline: [], addToQueue: [], getQueue: [], setPlayMode: [] };
  const requestLog = [];
  let ready = false;
  let pendingPrimeTimers = 0;
  let currentTrack = opts.currentTrack === undefined ? null : opts.currentTrack;
  const playerStatus = Object.assign(
    {
      state: "paused",
      positionMs: 0,
      durationMs: 240000,
      volume: 1,
      isFinished: false,
      currentIndex: 0,
      repeat: "list",
      shuffle: "off",
    },
    opts.status || {},
  );
  const requestAdapter = opts.request || defaultRequest;
  const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms === undefined ? 10 : ms));

  function checkGrant(grant) {
    if (!grants.includes(grant)) {
      throw Object.assign(
        new Error('plugin "' + manifest.id + '" lacks "' + grant + '" grant'),
        { code: "PLUGIN_PERMISSION_DENIED" },
      );
    }
  }

  function cloneData(value) {
    if (value === undefined) return undefined;
    return JSON.parse(JSON.stringify(value));
  }

  function deliverPlayerEvent(kind, data) {
    const list = (playerHandlers.get(kind) || []).slice();
    for (const handler of list) {
      try {
        handler(data);
      } catch (err) {
        logs.push({ level: "error", args: ["event handler threw:", err && err.message ? err.message : String(err)] });
      }
    }
  }

  /** 宿主 registry.onRegistered / onReady 后补发当前播放快照（playbackBridge.primePlugin） */
  function deliverPrime() {
    pendingPrimeTimers = Math.max(0, pendingPrimeTimers - 1);
    if (!ready) return;
    const events = registration.events;
    if (events.includes("trackChange")) deliverPlayerEvent("trackChange", { track: currentTrack });
    if (events.includes("lyricChange")) deliverPlayerEvent("lyricChange", { lines: [] });
    if (events.includes("playStateChange")) {
      deliverPlayerEvent("playStateChange", { state: playerStatus.state, position: playerStatus.positionMs });
    }
  }

  function schedulePrime() {
    if (!ready) return;
    if (registration.events.length === 0) return;
    pendingPrimeTimers += 1;
    setTimeout(deliverPrime, 0);
  }

  function register(args) {
    calls.register += 1;
    if (args && args.sources) {
      Object.assign(registeredSources, args.sources);
    }
    if (args && (args.events || args.controls !== undefined || args.settings || args.menus)) {
      if (Array.isArray(args.settings)) {
        for (const item of args.settings) {
          if (item && !(item.key in settings)) settings[item.key] = item.default;
        }
      }
      const prev = registration;
      // 真实宿主经 IPC 结构化克隆：这里同样复制到测试 realm，避免跨 vm realm 的原型差异
      registration = {
        events: Array.isArray(args.events) ? Array.from(args.events) : prev.events,
        controls: args.controls === undefined ? prev.controls : Boolean(args.controls),
        settings: Array.isArray(args.settings) ? cloneData(args.settings) : prev.settings,
        menus: Array.isArray(args.menus) ? cloneData(args.menus) : prev.menus,
      };
      // 真实宿主：onRegistered 在插件已就绪后也会触发 primePlaybackSubscriber
      schedulePrime();
    }
  }

  const splayer = {
    pluginId: manifest.id,
    apiLevel: HOST_API_LEVEL,
    locale: opts.locale || "zh-CN",
    appVersion: "1.0.0-test",
    request(url, requestOpts) {
      checkGrant("network");
      requestLog.push({ url, options: requestOpts || {} });
      return requestAdapter(url, requestOpts || {}).then((response) => {
        calls.request.push({ url, options: requestOpts || {} });
        return response;
      });
    },
    register,
    on(action, handler) {
      handlers.set(action, handler);
    },
    log: {
      debug() { logs.push({ level: "debug", args: Array.from(arguments) }); },
      info() { logs.push({ level: "info", args: Array.from(arguments) }); },
      warn() { logs.push({ level: "warn", args: Array.from(arguments) }); },
      error() { logs.push({ level: "error", args: Array.from(arguments) }); },
    },
    storage: {
      async get(key) {
        const raw = storage.get(String(key));
        return raw === undefined ? null : JSON.parse(raw);
      },
      async set(key, value) {
        storage.set(String(key), JSON.stringify(value));
      },
      async remove(key) {
        storage.delete(String(key));
      },
      async keys() {
        return Array.from(storage.keys());
      },
    },
    notify(message) {
      checkGrant("ui");
      notifications.push(String(message));
      return Promise.resolve();
    },
    getSetting(key) {
      return settings[key];
    },
    onSettingChange(key, handler) {
      if (!settingHandlers.has(key)) settingHandlers.set(key, []);
      settingHandlers.get(key).push(handler);
    },
    player: {
      on(kind, handler) {
        if (!playerHandlers.has(kind)) playerHandlers.set(kind, []);
        playerHandlers.get(kind).push(handler);
      },
      pause() {
        checkGrant("control");
        calls.pause.push(1);
        playerStatus.state = "paused";
      },
      setVolume(volume) {
        checkGrant("control");
        const v = Number(volume);
        if (Number.isFinite(v) && v >= 0 && v <= 1) {
          calls.setVolume.push(v);
          playerStatus.volume = v;
        }
      },
      setPlayMode(mode) {
        checkGrant("control");
        const next = Object.assign({}, mode || {});
        calls.setPlayMode.push(next);
        if (next.repeat !== undefined) playerStatus.repeat = next.repeat;
        if (next.shuffle !== undefined) playerStatus.shuffle = next.shuffle;
        return Promise.resolve();
      },
      play() {
        checkGrant("control");
        calls.play.push(1);
        playerStatus.state = "playing";
      },
      next() { checkGrant("control"); calls.next.push(1); },
      prev() { checkGrant("control"); calls.prev.push(1); },
      seek(ms) { checkGrant("control"); calls.seek.push(Number(ms)); },
      stop() { checkGrant("control"); playerStatus.state = "stopped"; return Promise.resolve(); },
      getPosition() { checkGrant("control"); return Promise.resolve(playerStatus.positionMs); },
      getStatus() {
        checkGrant("control");
        return Promise.resolve(Object.assign({}, playerStatus));
      },
      getNowPlaying() {
        checkGrant("control");
        return Promise.resolve({
          track: currentTrack,
          position: playerStatus.positionMs,
          state: playerStatus.state,
          playing: playerStatus.state === "playing",
          speed: 1,
          lyricOffsetMs: 0,
          lyricAvailable: false,
          lyricLineCount: 0,
          sendTimestamp: Date.now(),
        });
      },
      addToQueue(tracks, position) {
        checkGrant("control");
        const list = Array.isArray(tracks) ? tracks : [];
        calls.addToQueue.push({ tracks: cloneData(list), position });
        if (typeof opts.addToQueue === "function") return Promise.resolve(opts.addToQueue(list, position));
        return Promise.resolve({ count: list.length });
      },
      getQueue(options) {
        checkGrant("control");
        calls.getQueue.push(cloneData(options || {}));
        return Promise.resolve({
          tracks: [],
          total: 0,
          currentIndex: -1,
          offset: Number((options && options.offset) || 0),
        });
      },
    },
    music: {
      searchOnline(options) {
        checkGrant("network");
        calls.searchOnline.push(cloneData(options || {}));
        if (typeof opts.searchOnline === "function") {
          return Promise.resolve(opts.searchOnline(options || {}));
        }
        return Promise.reject(new Error("not implemented in host-sim"));
      },
      searchLibrary() { checkGrant("library"); return Promise.resolve({ total: 0, tracks: [] }); },
    },
    api: {
      call(platform, name, params) {
        checkGrant("api");
        calls.api.push({ platform, name, params: cloneData(params || {}) });
        if (typeof opts.api === "function") return Promise.resolve(opts.api(platform, name, params || {}));
        return Promise.reject(new Error("no api handler in host-sim: " + platform + "." + name));
      },
    },
  };

  const sandbox = {
    splayer,
    Buffer,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    setImmediate,
    clearImmediate,
    queueMicrotask,
    Promise,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    btoa: (str) => Buffer.from(String(str), "binary").toString("base64"),
    atob: (str) => Buffer.from(String(str), "base64").toString("binary"),
    console: {
      log() { logs.push({ level: "info", args: Array.from(arguments) }); },
      info() { logs.push({ level: "info", args: Array.from(arguments) }); },
      debug() { logs.push({ level: "debug", args: Array.from(arguments) }); },
      warn() { logs.push({ level: "warn", args: Array.from(arguments) }); },
      error() { logs.push({ level: "error", args: Array.from(arguments) }); },
    },
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  const context = vm.createContext(sandbox, {
    name: "plugin:" + manifest.id,
    codeGeneration: { strings: true, wasm: false },
  });
  new vm.Script(source, { filename: "plugin-" + manifest.id + ".js" }).runInContext(context, {
    timeout: 10000,
    breakOnSigint: false,
  });

  // 宿主 worker 在脚本同步执行后的 microtask 上报 ready，主进程收到 ready 后补发快照
  ready = true;
  schedulePrime();

  async function callAction(action, params) {
    const handler = handlers.get(action);
    if (!handler) {
      const err = new Error('action "' + action + '" not registered');
      err.code = "PLUGIN_ACTION_UNSUPPORTED";
      throw err;
    }
    try {
      const data = await handler(params || {});
      return cloneData(data);
    } catch (err) {
      const wrapped = new Error(err && err.message ? err.message : String(err));
      if (err && err.code) wrapped.code = err.code;
      throw wrapped;
    }
  }

  async function invokeMenu(menuId, track) {
    checkGrant("ui");
    if (!registration.menus.some((m) => m.id === menuId)) {
      throw new Error("menu not registered: " + menuId);
    }
    return callAction("menuClick", { menuId, track: track || null });
  }

  function updateSetting(key, value) {
    settings[key] = value;
    const list = (settingHandlers.get(key) || []).slice();
    for (const handler of list) {
      try {
        handler(value);
      } catch (err) {
        logs.push({ level: "error", args: ["setting handler threw:", err && err.message ? err.message : String(err)] });
      }
    }
  }

  function emitPlayer(kind, payload) {
    if (!registration.events.includes(kind)) return;
    deliverPlayerEvent(kind, payload);
  }

  /** 模拟一次真实播放切换：trackChange →（状态变化时）playStateChange(playing) */
  function playTrack(track, emitState) {
    currentTrack = track;
    emitPlayer("trackChange", { track });
    if (emitState !== false && playerStatus.state !== "playing") {
      playerStatus.state = "playing";
      emitPlayer("playStateChange", { state: "playing", position: 0 });
    }
  }

  /** 宿主 metadata.ts 的 findMatch：按 “歌名 歌手1 歌手2” 调 musicSearch，再用 pickBestCandidate 选候选 */
  async function findMatch(track, source) {
    if (!registeredSources[source] || !registeredSources[source].actions.includes("musicSearch")) return null;
    const keyword = (track.title + " " + (track.artists || []).map((a) => a && a.name).filter(Boolean).join(" ")).trim();
    if (!keyword) return null;
    const res = await callAction("musicSearch", { source, keyword });
    const list = (res && res.list) || [];
    if (!list.length) return null;
    const candidates = list.map((item) => ({
      name: item.name,
      artist: item.singer || "",
      album: item.album,
      duration: item.durationMs,
      extra: item,
    }));
    const best = pickBestCandidate(candidates, track);
    return best ? best.extra : null;
  }

  async function matchLyric(track, source) {
    source = source || "toolkit-lyric";
    if (!ready || !registeredSources[source] || !registeredSources[source].actions.includes("musicLyric")) return null;
    const musicInfo = await findMatch(track, source);
    if (!musicInfo) return null;
    const lyric = await callAction("musicLyric", { source, musicInfo });
    return lyric && lyric.lyric ? lyric : null;
  }

  async function matchCover(track, source) {
    source = source || "toolkit-cover";
    if (!ready || !registeredSources[source] || !registeredSources[source].actions.includes("musicPic")) return null;
    const musicInfo = await findMatch(track, source);
    if (!musicInfo) return null;
    const pic = await callAction("musicPic", { source, musicInfo });
    return pic && pic.url ? pic : null;
  }

  return {
    manifest,
    file,
    source,
    ready: () => ready,
    flush: tick,
    tick,
    callAction,
    invokeMenu,
    updateSetting,
    emitPlayer,
    playTrack,
    matchLyric,
    matchCover,
    findMatch,
    _test: {
      settings,
      storage,
      logs,
      notifications,
      calls,
      requestLog,
      get registration() { return registration; },
      get sources() { return registeredSources; },
      get playerStatus() { return playerStatus; },
      set playerStatus(patch) { Object.assign(playerStatus, patch); },
      get currentTrack() { return currentTrack; },
      set currentTrack(track) { currentTrack = track; },
      get pendingPrimes() { return pendingPrimeTimers; },
      primeNow: deliverPrime,
      defaultTrack: () => makeTrack(),
    },
  };
}

module.exports = { loadPlugin, parseManifest, defaultRequest, HOST_API_LEVEL };
