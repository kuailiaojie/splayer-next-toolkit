"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeHost, makeTrack } = require("./helpers/fake-host");
const { createToolkit } = require("../src/index");
const { createStopAfterQueue, STOP_KEY, ORIGINAL_KEY } = require("../src/features/stop-after-queue");
const { MENU } = require("../src/core/constants");

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function boot(options) {
  const host = createFakeHost(options);
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  return { host, tk };
}

test("队列播完停止：菜单项 id/label/不设 sources，默认显示开启播完停止", async () => {
  const { host, tk } = boot();
  await tick();
  assert.equal(MENU.stopAfterQueue, "stopAfterQueue");
  assert.equal(tk.stopAfterQueue.isEnabled(), false);
  assert.deepEqual(tk.stopAfterQueue.menus(), [{ id: MENU.stopAfterQueue, label: "开启播完停止" }]);
  const menu = tk.stopAfterQueue.menus()[0];
  assert.equal(menu.sources, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(menu, "sources"), false);
  assert.deepEqual(tk.buildMenus()[7], { id: MENU.stopAfterQueue, label: "开启播完停止" });
  assert.equal(host._test.registrations.length, 1, "默认关闭时不触发二次 register");
  assert.equal(host._test.calls.setPlayMode.length, 0);
});

test("队列播完停止：storage 预置 true 时启动读取并二次 register 刷新 label", async () => {
  const host = createFakeHost();
  host._test.setStorage(STOP_KEY, true);
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  await tick();
  assert.equal(tk.stopAfterQueue.isEnabled(), true);
  assert.equal(host._test.registrations.length, 2);
  const first = host._test.registrations[0].menus.find((m) => m.id === MENU.stopAfterQueue);
  const last = host._test.registrations[1].menus.find((m) => m.id === MENU.stopAfterQueue);
  assert.equal(first.label, "开启播完停止");
  assert.equal(last.label, "关闭播完停止");
  assert.equal(Object.prototype.hasOwnProperty.call(last, "sources"), false);
  assert.equal(host._test.calls.setPlayMode.length, 0, "启动读取只刷新 label，不立即改宿主循环模式");
});

test("队列播完停止：点击开启记录原 repeat、强制顺序、持久化、刷新 label 并 toast", async () => {
  const { host, tk } = boot();
  await tick();
  host._test.setStatus({ repeat: "list" });

  const res = await host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  assert.deepEqual(res, { toast: "开启播完停止" });
  assert.equal(tk.stopAfterQueue.isEnabled(), true);
  assert.equal(await host.storage.get(STOP_KEY), true);
  assert.equal(await host.storage.get(ORIGINAL_KEY), "list");
  assert.deepEqual(host._test.calls.setPlayMode, [{ repeat: "off" }]);
  assert.equal(host._test.status.repeat, "off");
  assert.equal(host._test.registrations.length, 2);
  assert.equal(
    host._test.registrations[1].menus.find((m) => m.id === MENU.stopAfterQueue).label,
    "关闭播完停止",
  );
  assert.equal(host._test.log.warn.length, 0);
});

test("队列播完停止：点击关闭恢复原 repeat、移除记录、刷新 label 并 toast", async () => {
  const { host, tk } = boot();
  await tick();
  host._test.setStatus({ repeat: "one" });
  await host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  assert.equal(host._test.status.repeat, "off");
  host._test.calls.setPlayMode.length = 0;

  const res = await host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  assert.deepEqual(res, { toast: "关闭播完停止" });
  assert.equal(tk.stopAfterQueue.isEnabled(), false);
  assert.equal(await host.storage.get(STOP_KEY), false);
  assert.equal(await host.storage.get(ORIGINAL_KEY), null, "关闭后删除原设置记录");
  assert.deepEqual(host._test.calls.setPlayMode, [{ repeat: "one" }]);
  assert.equal(host._test.status.repeat, "one");
  assert.equal(host._test.registrations.length, 3);
  assert.equal(
    host._test.registrations[2].menus.find((m) => m.id === MENU.stopAfterQueue).label,
    "开启播完停止",
  );
  assert.equal(host._test.log.warn.length, 0);
});

test("队列播完停止：开启时原 repeat 已是 off 不调用 setPlayMode", async () => {
  const { host, tk } = boot();
  await tick();
  host._test.setStatus({ repeat: "off" });

  const res = await host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  assert.deepEqual(res, { toast: "开启播完停止" });
  assert.equal(await host.storage.get(STOP_KEY), true);
  assert.equal(await host.storage.get(ORIGINAL_KEY), "off");
  assert.equal(host._test.calls.setPlayMode.length, 0);
  assert.equal(host._test.registrations.length, 2);
});

test("队列播完停止：关闭时无原记录则不调用 setPlayMode", async () => {
  const host = createFakeHost();
  host._test.setStorage(STOP_KEY, true);
  const tk = createToolkit({ splayer: host, clock: host._test });
  tk.start();
  await tick();
  assert.equal(tk.stopAfterQueue.isEnabled(), true);

  const res = await host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  assert.deepEqual(res, { toast: "关闭播完停止" });
  assert.equal(tk.stopAfterQueue.isEnabled(), false);
  assert.equal(await host.storage.get(STOP_KEY), false);
  assert.equal(host._test.calls.setPlayMode.length, 0);
  assert.equal(host._test.log.warn.length, 0);
});

test("队列播完停止：onTrackChange 在开启时把被改回的循环压回 off，已 off 不重复调用", async () => {
  const { host, tk } = boot();
  await tick();
  host._test.setStatus({ repeat: "list" });
  await host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  host._test.calls.setPlayMode.length = 0;

  // 用户手动把循环改回 list：下次切歌压回 off
  host._test.setStatus({ repeat: "list" });
  await tk.stopAfterQueue.onTrackChange(makeTrack());
  assert.deepEqual(host._test.calls.setPlayMode, [{ repeat: "off" }]);
  assert.equal(host._test.status.repeat, "off");
  assert.equal(host._test.log.warn.length, 0);

  // 已经是 off：不调用 setPlayMode
  host._test.calls.setPlayMode.length = 0;
  await tk.stopAfterQueue.onTrackChange(makeTrack());
  assert.equal(host._test.calls.setPlayMode.length, 0);
  assert.equal(host._test.log.warn.length, 0);
});

test("队列播完停止：未开启时 onTrackChange 不查询状态也不改循环", async () => {
  const { host, tk } = boot();
  await tick();
  host._test.setStatus({ repeat: "list" });
  const baseStatusCalls = host._test.calls.setPlayMode.length;
  await tk.stopAfterQueue.onTrackChange(makeTrack());
  assert.equal(host._test.calls.setPlayMode.length, baseStatusCalls);
  assert.equal(host._test.log.warn.length, 0);
});

test("队列播完停止：onTrackChange 失败只按 60 秒节流告警且不抛出", async () => {
  const { host, tk } = boot();
  await tick();
  host._test.setStatus({ repeat: "list" });
  await host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  host._test.calls.setPlayMode.length = 0;
  host._test.setGetStatusResult(new Error("status unavailable"));

  await assert.doesNotReject(() => tk.stopAfterQueue.onTrackChange(makeTrack()));
  assert.equal(host._test.log.warn.length, 1);
  assert.match(String(host._test.log.warn[0][0]), /stop after queue/);
  assert.equal(host._test.calls.setPlayMode.length, 0);

  await assert.doesNotReject(() => tk.stopAfterQueue.onTrackChange(makeTrack()));
  assert.equal(host._test.log.warn.length, 1, "60 秒内不重复告警");

  await host._test.advance(60001);
  await tk.stopAfterQueue.onTrackChange(makeTrack());
  assert.equal(host._test.log.warn.length, 2, "超过 60 秒可再记一次");
});

test("队列播完停止：开启时 getStatus 抛错仍继续开启并置空原记录", async () => {
  const { host, tk } = boot();
  await tick();
  host._test.setGetStatusResult(new Error("status unavailable"));

  const res = await host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  assert.deepEqual(res, { toast: "开启播完停止" });
  assert.equal(tk.stopAfterQueue.isEnabled(), true);
  assert.equal(await host.storage.get(STOP_KEY), true);
  assert.equal(await host.storage.get(ORIGINAL_KEY), "");
  assert.deepEqual(host._test.calls.setPlayMode, [{ repeat: "off" }]);
  assert.equal(host._test.log.warn.length, 1);

  // 关闭时 original 为空：不恢复循环模式
  host._test.setGetStatusResult(undefined);
  host._test.calls.setPlayMode.length = 0;
  const offRes = await host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  assert.deepEqual(offRes, { toast: "关闭播完停止" });
  assert.equal(host._test.calls.setPlayMode.length, 0);
});

test("队列播完停止：setPlayMode 抛错仍返回 toast，下次切歌再尝试维持", async () => {
  const { host, tk } = boot();
  await tick();
  host._test.setStatus({ repeat: "list" });
  host._test.setPlayModeResult(new Error("play mode unavailable"));

  const res = await host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  assert.deepEqual(res, { toast: "开启播完停止" });
  assert.equal(tk.stopAfterQueue.isEnabled(), true);
  assert.equal(await host.storage.get(STOP_KEY), true);
  assert.equal(host._test.calls.setPlayMode.length, 1);
  assert.equal(host._test.log.warn.length, 1);

  host._test.setPlayModeResult(undefined);
  await tk.stopAfterQueue.onTrackChange(makeTrack());
  assert.equal(host._test.calls.setPlayMode.length, 2);
  assert.deepEqual(host._test.calls.setPlayMode[1], { repeat: "off" });
  assert.equal(host._test.status.repeat, "off");
});

test("队列播完停止：非目标菜单返回 null", async () => {
  const { tk } = boot();
  await tick();
  assert.equal(await tk.stopAfterQueue.onMenuClick("nope", makeTrack()), null);
  assert.equal(await tk.stopAfterQueue.onMenuClick(MENU.copyQueue, makeTrack()), null);
});

test("队列播完停止：index 的 trackChange 转发（包括被屏蔽跳过曲目）也会维持顺序", async () => {
  const { host, tk } = boot();
  await tick();
  host._test.setStatus({ repeat: "list" });
  await host._test.clickMenu(MENU.stopAfterQueue, makeTrack());
  host._test.calls.setPlayMode.length = 0;

  host._test.setStatus({ repeat: "list" });
  host._test.emitPlayer("trackChange", { track: makeTrack() });
  await tick();
  assert.deepEqual(host._test.calls.setPlayMode, [{ repeat: "off" }]);

  // 被屏蔽曲目（blacklist 自动跳过）仍然执行播完停止的循环维持
  await host._test.clickMenu(MENU.blockTrack, makeTrack({ id: "777" }));
  host._test.calls.setPlayMode.length = 0;
  host._test.setStatus({ repeat: "list" });
  host._test.emitPlayer("trackChange", { track: makeTrack({ id: "777" }) });
  await tick();
  assert.deepEqual(host._test.calls.setPlayMode, [{ repeat: "off" }]);
});

test("队列播完停止：独立创建时支持 deps.reRegister 与默认 ctx.reRegister", async () => {
  const host = createFakeHost();
  let calls = 0;
  host._test.setStatus({ repeat: "list" });
  const mod = createStopAfterQueue({ splayer: host }, { reRegister: () => { calls += 1; } });
  await mod.start();
  await mod.onMenuClick(MENU.stopAfterQueue, makeTrack());
  assert.equal(calls, 1);
  assert.equal(mod.isEnabled(), true);
  await mod.onMenuClick(MENU.stopAfterQueue, makeTrack());
  assert.equal(calls, 2);
  assert.equal(mod.isEnabled(), false);
});
