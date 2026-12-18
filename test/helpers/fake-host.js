"use strict";

/**
 * 假宿主：按官方文档描述的 splayer 接口实现最小可测版本。
 * - settings：getSetting / onSettingChange / register.settings 的默认值
 * - storage：内存 Map
 * - events：register.events + player.on 派发
 * - actions：on("menuClick" | "musicSearch" | ...)
 * - request：可编程的应答队列
 * - player 控制：记录 setVolume / pause 调用
 */
function createFakeHost(options) {
  const opts = options || {};
  const settings = new Map();
  const storage = new Map();
  const settingHandlers = new Map();
  const playerHandlers = new Map();
  const actionHandlers = new Map();
  const registrations = [];
  const calls = { setVolume: [], pause: [], notify: [], request: [], play: [], next: [], prev: [], api: [], searchOnline: [], addToQueue: [], getQueue: [] };
  const apiResponses = [];
  let apiHandler = null;
  const searchOnlineResponses = [];
  let searchOnlineHandler = null;
  let addToQueueResult = undefined;
  const log = { debug: [], info: [], warn: [], error: [] };
  const responses = [];
  let status = Object.assign(
    { state: "playing", positionMs: 0, durationMs: 240000, volume: 1, isFinished: false, currentIndex: 0, repeat: "list", shuffle: "off" },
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
      registrations.push(args);
      if (args && Array.isArray(args.settings)) {
        args.settings.forEach(function (item) { if (!settings.has(item.key)) settings.set(item.key, item.default); });
      }
    },
    storage: {
      async get(key) { return storage.has(key) ? JSON.parse(storage.get(key)) : null; },
      async set(key, value) { storage.set(key, JSON.stringify(value)); },
      async remove(key) { storage.delete(key); },
      async keys() { return Array.from(storage.keys()); },
    },
    async request(url, requestOpts) {
      calls.request.push({ url: url, options: requestOpts || {} });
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
      async getPosition() { return status.positionMs; },
      async getStatus() { return Object.assign({}, status); },
      async getNowPlaying() { return { track: null, position: status.positionMs, state: status.state, playing: status.state === "playing", speed: 1, lyricOffsetMs: 0, lyricAvailable: false, lyricLineCount: 0, sendTimestamp: now }; },
      async stop() { status.state = "stopped"; },
      async addToQueue(tracks, position) {
        const list = Array.isArray(tracks) ? tracks : [];
        calls.addToQueue.push({ tracks: list, position: position });
        if (typeof addToQueueResult === "function") return addToQueueResult(list, position);
        if (addToQueueResult !== undefined) return addToQueueResult;
        return { count: list.length };
      },
      async getQueue(options) {
        calls.getQueue.push(Object.assign({}, options || {}));
        return { tracks: [], total: 0, currentIndex: -1, offset: Number((options && options.offset) || 0) };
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
      setApiHandler(fn) { apiHandler = fn; },
      setSearchOnlineHandler(fn) { searchOnlineHandler = fn; },
      setAddToQueueResult(result) { addToQueueResult = result; },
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
