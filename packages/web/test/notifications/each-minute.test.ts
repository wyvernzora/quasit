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
