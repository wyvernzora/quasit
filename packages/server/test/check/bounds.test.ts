import { createHook } from "node:async_hooks";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { request } from "node:http";

import { expect, onTestFinished, test, vi } from "vitest";

import { apiServer, call } from "../support/api-workspace.js";
import { imports, manifest } from "../support/check-workspace.js";

vi.setConfig({ testTimeout: 60_000 });

/** A TypeScript task whose many type aliases keep the type-check busy for a while. */
const busy = {
  "tasks/busy/task.yaml": manifest("{ type: object }", "{ type: object }"),
  "tasks/busy/task.ts":
    imports +
    Array.from({ length: 300 }, (_, i) => `type T${String(i)} = { [K in keyof Input]: [K, ${String(i)}] };\n`).join(
      "",
    ) +
    "export default (): Output => ({});\n",
};

/** Counts the worker threads alive in this process. */
function workers() {
  const live = new Set<number>();
  const hook = createHook({
    init(id, type) {
      if (type === "WORKER") {
        live.add(id);
      }
    },
    destroy(id) {
      live.delete(id);
    },
  }).enable();
  onTestFinished(() => {
    hook.disable();
  });
  const until = async (done: () => boolean) => {
    while (!done()) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  };
  return { some: () => until(() => live.size > 0), none: () => until(() => live.size === 0) };
}

test.each([
  ["deadline", { timeoutMs: 1, memoryMb: 512 }, 504, "timeout"],
  ["memory limit", { timeoutMs: 60_000, memoryMb: 4 }, 413, "limit"],
])(
  "past its %s a check answers the API's code, logs why, and the server goes on answering",
  async (_, checkLimits, status, code) => {
    const watched = workers();
    const { port, entries } = await apiServer(busy, undefined, {}, { checkLimits });
    const got = await call(port, "POST", "/check", "{}");
    expect({ status: got.status, json: got.json }).toEqual({ status, json: { code } });
    expect(entries).toContainEqual({ level: "error", msg: "check stopped", reason: code });
    await watched.none();
    expect((await call(port, "GET", "/contracts")).status).toBe(200);
  },
);

/** The most worker threads alive at once in this process since the call, counted from creation to exit. */
function peakWorkers() {
  let live = 0;
  let peak = 0;
  const created = (message: unknown) => {
    const { worker } = message as { worker: { once(event: "exit", listener: () => void): void } };
    peak = Math.max(peak, ++live);
    worker.once("exit", () => {
      live--;
    });
  };
  subscribe("worker_threads", created);
  onTestFinished(() => {
    unsubscribe("worker_threads", created);
  });
  return () => peak;
}

test("two checks at once both answer, one worker at a time", async () => {
  const peak = peakWorkers();
  // Well inside the test's own timeout, so a check left waiting in line answers rather than hangs.
  const { port } = await apiServer(busy, undefined, {}, { checkLimits: { timeoutMs: 20_000, memoryMb: 512 } });
  const answers = await Promise.all([call(port, "POST", "/check", "{}"), call(port, "POST", "/check", "{}")]);
  expect(answers.map(({ status, json }) => ({ status, ok: (json as { ok: boolean }).ok }))).toEqual([
    { status: 200, ok: true },
    { status: 200, ok: true },
  ]);
  expect(peak()).toBe(1);
});

test("a client that goes away stops its check's worker", async () => {
  const watched = workers();
  const { port, entries } = await apiServer(busy);
  const sent = request({
    host: "127.0.0.1",
    port,
    method: "POST",
    path: "/check",
    headers: { "content-type": "application/json" },
  });
  sent.on("error", () => undefined);
  sent.end("{}");
  await watched.some();
  sent.destroy();
  await watched.none();
  await vi.waitFor(() => {
    expect(entries).toContainEqual({ level: "error", msg: "check stopped", reason: "cancelled" });
  });
});

test("closing the server during a check ends the check and does not hang", async () => {
  const watched = workers();
  const { port, server, entries } = await apiServer(busy);
  const pending = call(port, "POST", "/check", "{}").catch(() => undefined);
  await watched.some();
  await server.close({ graceMs: 0 });
  // Stopped rather than waited for.
  expect(entries).toContainEqual({ level: "error", msg: "check stopped", reason: "cancelled" });
  await watched.none();
  await pending;
});
