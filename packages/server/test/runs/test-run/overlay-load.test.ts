import { expect, onTestFinished, test, vi } from "vitest";

import type { OverlaidSnapshot } from "@quasit/catalog";
import { inMemoryRunStore, runReader, type Engine } from "@quasit/core";

import { apiApp } from "../../../src/api/app.js";
import { heldResponse } from "../../support/api-document.js";

test("a load under an overlay that stalls past the check's deadline is answered 504 timeout and starts no run", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const loading = Promise.withResolvers<undefined>();
  const overlaid = vi.fn(() => {
    loading.resolve(undefined);
    return new Promise<OverlaidSnapshot>(() => undefined);
  });
  const start = vi.fn<Engine["start"]>();
  const app = apiApp(
    {
      engine: { start } as unknown as Engine,
      tasks: { snapshot: () => Promise.reject(new Error("unused")), overlaid },
      reader: runReader(inMemoryRunStore(), () => true),
      notifier: { send: vi.fn(), watch: vi.fn() },
      log: vi.fn(),
      track: () => undefined,
      maxBytes: () => 1048576,
      tokens: () => Promise.resolve([]),
      contracts: () => Promise.reject(new Error("unused")),
      check: { overlays: true, check: vi.fn(), timeoutMs: 5000 },
    },
    () => true,
  );
  const body = JSON.stringify({ task: "echo", test: {}, overlay: { "tasks/echo/task.md": "Echo.\n" } });
  const headers = { host: "localhost", "content-type": "application/json" };
  const answered = Promise.resolve(app.request("/runs", { method: "POST", headers, body }));
  await loading.promise;
  await vi.advanceTimersByTimeAsync(4999);
  let settled = false;
  void answered.then(() => (settled = true));
  await vi.advanceTimersByTimeAsync(0);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toBe(true);
  const response = await heldResponse("POST", "/runs", await answered);
  expect({ status: response.status, json: await response.json() }).toEqual({ status: 504, json: { code: "timeout" } });
  expect(start).not.toHaveBeenCalled();
});
