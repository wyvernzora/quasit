import { expect, onTestFinished, test, vi } from "vitest";

import { savedApi, workspaceOf } from "../support/saved-api.js";

test("it is read at once and each minute while the page is visible, and a failed read keeps the last one", async () => {
  vi.useFakeTimers();
  savedApi({ "/v2/workspace": () => Response.json(workspaceOf()) });
  const page = { visibilityState: "hidden" };
  vi.stubGlobal("document", page);
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const { readEachMinute } = await import("../../src/notifications/each-minute.js");
  const load = vi.fn(() => Promise.resolve("first"));
  const store = readEachMinute(load);
  const stop = store.subscribe(() => undefined);
  store.refresh();
  await vi.advanceTimersByTimeAsync(90_000);
  expect(load).not.toHaveBeenCalled();

  page.visibilityState = "visible";
  await vi.advanceTimersByTimeAsync(5_000);
  expect(load).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(55_000);
  expect(load).toHaveBeenCalledTimes(1);
  load.mockRejectedValueOnce(new Error("offline"));
  await vi.advanceTimersByTimeAsync(5_000);
  expect(load).toHaveBeenCalledTimes(2);
  expect(store.snapshot()).toEqual({ value: "first", error: "offline" });
  store.refresh();
  await vi.advanceTimersByTimeAsync(0);
  expect(store.snapshot()).toEqual({ value: "first" });

  stop();
  await vi.advanceTimersByTimeAsync(90_000);
  expect(load).toHaveBeenCalledTimes(3);
});

test("what was just changed is read anew, which is told, and the answer from before it is dropped", async () => {
  savedApi({});
  const page = { visibilityState: "visible" };
  vi.stubGlobal("document", page);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const { readEachMinute } = await import("../../src/notifications/each-minute.js");
  const before = Promise.withResolvers<string>();
  const load = vi.fn(() => Promise.resolve("after")).mockReturnValueOnce(before.promise);
  const store = readEachMinute(load);
  onTestFinished(store.subscribe(() => undefined));
  const dropped = store.readAnew();
  const isRead = store.readAnew();
  before.resolve("before");
  expect(await isRead).toBe(true);
  expect(await dropped).toBe(false);
  expect(store.snapshot()).toEqual({ value: "after" });
  expect(load).toHaveBeenCalledTimes(3);
  page.visibilityState = "hidden";
  expect(await store.readAnew()).toBe(false);
  page.visibilityState = "visible";
  load.mockRejectedValueOnce(new Error("offline"));
  expect(await store.readAnew()).toBe(false);
});
