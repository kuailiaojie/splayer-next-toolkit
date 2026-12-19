"use strict";

/**
 * 假宿主：按官方文档描述的 splayer 接口实现最小可测版本。
 * - settings：getSetting / onSettingChange / register.settings 的默认值
 * - storage：内存 Map（get/set/remove/keys，可预置）
 * - events：register.events + player.on 派发
 * - actions：on("menuClick" | "musicSearch" | ...)
 * - request：可编程的应答队列
 * - player 控制：记录 setVolume / pause / next / setPlayMode 调用；getStatus / getQueue / getNowPlaying 可编程
 * - register：记录每次调用的 menus 快照（用于断言动态 label 更新）
 */
function createFakeHost(options) {
  const opts = options || {};
  const settings = new Map();
  const storage = new Map();
  const settingHandlers = new Map();
  const playerHandlers = new Map();
  const actionHandlers = new Map();
  const registrations = [];
  const calls = { setVolume: [], setPlayMode: [], pause: [], notify: [], request: [], play: [], next: [], prev: [], api: [], searchOnline: [], addToQueue: [], getQueue: [] };
  const apiResponses = [];
  let apiHandler = null;
  let requestHandler = null;
  const searchOnlineResponses = [];
  let searchOnlineHandler = null;
  let addToQueueResult = undefined;
  let getQueueResult = undefined;
  let getQueuePages = null;
  let getNowPlayingResult = undefined;
  let getStatusResult = undefined;
  let setPlayModeResult = undefined;
  const log = { debug: [], info: [], warn: [], error: [] };

  function cloneStorageValue(value) {
    if (value === undefined) return undefined;
    try { return JSON.parse(JSON.stringify(value)); } catch (_) { return value; }
  }

  function snapshotMenus(menus) {
    if (!Array.isArray(menus)) return menus;
    return menus.map(function (item) {
      const copy = Object.assign({}, item);
      if (Array.isArray(item && item.sources)) copy.sources = item.sources.slice();
      return copy;
    });
  }
  const responses = [];
  let status = Object.assign(
    { state: "paused", positionMs: 0, durationMs: 0, volume: 0.5, isFinished: false, currentIndex: -1, repeat: "list", shuffle: "off" },
    opts.status || {},
  );

  /** 可控时钟 */
  let now = opts.now || 0;
  let timerSeq = 1;
  const timers = new Map();

  const host = {
    pluginId: "test.plugin",
    apiLevel: opts.apiLevel || 5,
    locale: opts.locale || "zh-CN",
    appVersion: "1.0.0",
    getSetting(key) { return settings.has(key) ? settings.get(key) : undefined; },
    onSettingChange(key, handler) {
      if (!settingHandlers.has(key)) settingHandlers.set(key, []);
      settingHandlers.get(key).push(handler);
    },
    register(args) {
      const snapshot = Object.assign({}, args || {});
      if (args && Array.isArray(args.menus)) snapshot.menus = snapshotMenus(args.menus);
      if (args && Array.isArray(args.settings)) snapshot.settings = args.settings.map(function (item) { return Object.assign({}, item); });
      if (args && Array.isArray(args.events)) snapshot.events = args.events.slice();
      if (args && args.sources && typeof args.sources === "object") {
        const sourcesCopy = {};
        Object.keys(args.sources).forEach(function (key) {
          const source = args.sources[key];
          if (!source || typeof source !== "object") { sourcesCopy[key] = source; return; }
          const copy = Object.assign({}, source);
          if (Array.isArray(source.actions)) copy.actions = source.actions.slice();
          sourcesCopy[key] = copy;
        });
        snapshot.sources = sourcesCopy;
      }
      registrations.push(snapshot);
      if (args && Array.isArray(args.settings)) {
        args.settings.forEach(function (item) { if (!settings.has(item.key)) settings.set(item.key, item.default); });
      }
    },
    storage: {
      async get(key) {
        if (!storage.has(key)) return null;
        const raw = storage.get(key);
        if (typeof raw === "string") {
          try { return JSON.parse(raw); } catch (_) { return raw; }
        }
        return cloneStorageValue(raw);
      },
      async set(key, value) { storage.set(key, cloneStorageValue(value)); },
      async remove(key) { storage.delete(key); },
      async keys() { return Array.from(storage.keys()); },
    },
    async request(url, requestOpts) {
      const options = requestOpts || {};
      calls.request.push({ url: url, options: options });
      if (requestHandler) {
        const handled = await requestHandler(url, options);
        if (handled instanceof Error) throw handled;
        if (handled !== undefined) return handled;
      }
      const next = responses.shift();
      if (!next) throw new Error("no programmed response for " + url);
      if (next instanceof Error) throw next;
      return next;
    },
    api: {
      async call(platform, name, params) {
        calls.api.push({ platform: platform, name: name, params: params || {} });
        if (apiHandler) return apiHandler(platform, name, params || {});
        const next = apiResponses.shift();
        if (next === undefined) throw new Error("no programmed api response for " + platform + "." + name);
        if (next instanceof Error) throw next;
        return next;
      },
    },
    async notify(message) { calls.notify.push(message); },
    log: {
      debug() { log.debug.push(Array.from(arguments)); },
      info() { log.info.push(Array.from(arguments)); },
      warn() { log.warn.push(Array.from(arguments)); },
      error() { log.error.push(Array.from(arguments)); },
    },
    player: {
      on(kind, handler) {
        if (!playerHandlers.has(kind)) playerHandlers.set(kind, []);
        playerHandlers.get(kind).push(handler);
      },
      play() { calls.play.push(1); status.state = "playing"; },
      pause() { calls.pause.push(1); status.state = "paused"; },
      next() { calls.next.push(1); },
      prev() { calls.prev.push(1); },
      seek(ms) { status.positionMs = ms; },
      setVolume(v) { calls.setVolume.push(v); status.volume = v; },
      async setPlayMode(mode) {
        const next = Object.assign({}, mode || {});
        calls.setPlayMode.push(next);
        if (typeof setPlayModeResult === "function") {
          const result = setPlayModeResult(next);
          if (result instanceof Error) throw result;
          if (result !== undefined) return result;
        }
        if (setPlayModeResult instanceof Error) throw setPlayModeResult;
        if (next.repeat !== undefined) status.repeat = next.repeat;
        if (next.shuffle !== undefined) status.shuffle = next.shuffle;
      },
      async getPosition() { return status.positionMs; },
      async getStatus() {
        if (typeof getStatusResult === "function") {
          const result = getStatusResult();
          if (result instanceof Error) throw result;
          return result === undefined ? Object.assign({}, status) : result;
        }
        if (getStatusResult instanceof Error) throw getStatusResult;
        if (getStatusResult !== undefined) return Object.assign({}, getStatusResult);
        return Object.assign({}, status);
      },
      async getNowPlaying() {
        if (typeof getNowPlayingResult === "function") return getNowPlayingResult();
        if (getNowPlayingResult instanceof Error) throw getNowPlayingResult;
        if (getNowPlayingResult !== undefined) return getNowPlayingResult;
        return { track: null, position: 0, state: "stopped", playing: false, speed: 1, lyricOffsetMs: 0, lyricAvailable: false, lyricLineCount: 0, sendTimestamp: 0 };
      },
      async stop() { status.state = "stopped"; },
      async addToQueue(tracks, position) {
        const list = Array.isArray(tracks) ? tracks : [];
        calls.addToQueue.push({ tracks: list, position: position });
        if (typeof addToQueueResult === "function") return addToQueueResult(list, position);
        if (addToQueueResult !== undefined) return addToQueueResult;
        return { count: list.length };
      },
      async getQueue(options) {
        const opts = Object.assign({}, options || {});
        calls.getQueue.push(Object.assign({}, opts));
        if (getQueuePages) {
          const limit = Math.max(1, Number(opts.limit) || 50);
          const offset = Math.max(0, Number(opts.offset) || 0);
          const page = getQueuePages[Math.floor(offset / limit)];
          if (page instanceof Error) throw page;
          if (page === undefined) {
            return { tracks: [], total: 0, currentIndex: -1, offset: offset };
          }
          return page;
        }
        if (typeof getQueueResult === "function") return getQueueResult(opts);
        if (getQueueResult instanceof Error) throw getQueueResult;
        if (getQueueResult !== undefined) return getQueueResult;
        return { tracks: [], total: 0, currentIndex: -1, offset: Number(opts.offset || 0) };
      },
    },
    music: {
      async searchOnline(options) {
        const opts = Object.assign({}, options || {});
        calls.searchOnline.push(opts);
        if (searchOnlineHandler) return searchOnlineHandler(opts);
        const next = searchOnlineResponses.shift();
        if (next === undefined) throw new Error("no programmed searchOnline response");
        if (next instanceof Error) throw next;
        return next;
      },
    },
    on(action, handler) { actionHandlers.set(action, handler); },
    // ---- 测试辅助 ----
    _test: {
      settings: settings,
      storage: storage,
      registrations: registrations,
      calls: calls,
      log: log,
      responses: responses,
      apiResponses: apiResponses,
      searchOnlineResponses: searchOnlineResponses,
      setRequestHandler(fn) { requestHandler = fn; },
      setApiHandler(fn) { apiHandler = fn; },
      setSearchOnlineHandler(fn) { searchOnlineHandler = fn; },
      setAddToQueueResult(result) { addToQueueResult = result; },
      setGetQueueResult(result) { getQueueResult = result; getQueuePages = null; },
      /** 按 offset/limit 取整页索引的预设分页；页可为 Error 模拟该页抛错 */
      setGetQueuePages(pages) { getQueuePages = Array.isArray(pages) ? pages : null; getQueueResult = undefined; },
      setGetNowPlayingResult(result) { getNowPlayingResult = result; },
      setGetStatusResult(result) { getStatusResult = result; },
      setPlayModeResult(result) { setPlayModeResult = result; },
      setStorage(key, value) { storage.set(key, cloneStorageValue(value)); },
      get status() { return status; },
      setStatus(patch) { Object.assign(status, patch); },
      changeSetting(key, value) {
        settings.set(key, value);
        (settingHandlers.get(key) || []).forEach(function (h) { h(value); });
      },
      emitPlayer(kind, payload) {
        (playerHandlers.get(kind) || []).slice().forEach(function (h) { h(payload); });
      },
      /** 模拟宿主 primePlugin：插件就绪时定向补发当前快照（顺序与宿主 playbackBridge 一致） */
      prime(track, state) {
        const snapTrack = track === undefined ? makeTrack({ id: "current", title: "当前曲目" }) : track;
        host._test.emitPlayer("trackChange", { track: snapTrack });
        host._test.emitPlayer("lyricChange", { lines: [] });
        host._test.emitPlayer("playStateChange", { state: state || "paused", position: 0 });
      },
      /** 模拟真实播放：playing 状态 + 曲目切换 */
      async playTrack(track) {
        host._test.emitPlayer("playStateChange", { state: "playing", position: 0 });
        host._test.emitPlayer("trackChange", { track: track || makeTrack() });
        await new Promise((r) => setTimeout(r, 0));
      },
      async clickMenu(menuId, track) {
        const h = actionHandlers.get("menuClick");
        if (!h) throw new Error("menuClick not registered");
        return h({ menuId: menuId, track: track || null });
      },
      async runAction(action, req) {
        const h = actionHandlers.get(action);
        if (!h) throw new Error(action + " not registered");
        return h(req || {});
      },
      handler(action) { return actionHandlers.get(action); },
      /** 假时钟 */
      now() { return now; },
      setTimeout(fn, ms) { const id = timerSeq++; timers.set(id, { fn: fn, at: now + ms }); return id; },
      clearTimeout(id) { timers.delete(id); },
      pendingTimers() { return timers.size; },
      /** 快进 ms，依次触发到期定时器 */
      async advance(ms) {
        const target = now + ms;
        for (;;) {
          let nextId = null;
          let nextAt = Infinity;
          timers.forEach(function (t, id) { if (t.at <= target && t.at < nextAt) { nextAt = t.at; nextId = id; } });
          if (nextId === null) break;
          const t = timers.get(nextId);
          timers.delete(nextId);
          now = t.at;
          await t.fn();
        }
        now = target;
      },
    },
  };
  return host;
}

/** 构造一个官方 Track 结构 */
function makeTrack(overrides) {
  return Object.assign(
    {
      id: "123",
      source: "netease",
      title: "晴天",
      artists: [{ id: "1", name: "周杰伦" }],
      album: { id: "10", name: "叶惠美", artist: "周杰伦" },
      duration: 269000,
      cover: "https://example.com/cover.jpg",
    },
    overrides || {},
  );
}

module.exports = { createFakeHost, makeTrack };
