import { createHook } from "node:async_hooks";

import { expect, onTestFinished, test, vi } from "vitest";

import { codes, type JsonObject } from "@quasit/core";
import { type CheckTask, checkTasks } from "@quasit/driver-typescript";

// A check starts a worker that loads the converter and the compiler, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const record: JsonObject = {
  type: "object",
  properties: Object.fromEntries(Array.from({ length: 30 }, (_, i) => ["p" + String(i), { type: "string" }])),
  additionalProperties: false,
};

/** A task whose many mapped types give the compiler real work. */
const heavy = (): CheckTask => ({
  source:
    'import type { Input, Output, Context } from "./types.js";\n' +
    Array.from({ length: 200 }, (_, j) => `type T${String(j)} = { [K in keyof Input]: [K, ${String(j)}] };\n`).join(
      "",
    ) +
    "export default (input: Input, { tools }: Context): Promise<Output> => tools.t0(input);\n",
  input: record,
  output: record,
  tools: Array.from({ length: 5 }, (_, k) => ({
    alias: "t" + String(k),
    description: "",
    input: record,
    output: record,
  })),
});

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
  return {
    count: () => live.size,
    async none() {
      while (live.size) {
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    },
  };
}

/** A task whose type-check takes far longer than its declarations, which a converter could interleave with timers. */
const checking = (): CheckTask => ({
  ...heavy(),
  source:
    'import type { Input, Output, Context } from "./types.js";\n' +
    Array.from(
      { length: 8000 },
      (_, j) =>
        `type T${String(j)} = { [K in keyof Input]: [K, ${String(j)}] };\nexport const v${String(j)} = {} as T${String(j)};\n`,
    ).join("") +
    "export default (input: Input, { tools }: Context): Promise<Output> => tools.t0(input);\n",
  tools: [{ alias: "t0", description: "", input: record, output: record }],
});

test("a large check runs off the main thread, whose timers keep firing throughout", async () => {
  const tasks = Array.from({ length: 2 }, checking);
  let last = performance.now();
  let gap = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    gap = Math.max(gap, now - last);
    last = now;
  }, 5);
  const started = performance.now();
  const checked = await checkTasks(tasks, new AbortController().signal);
  const took = performance.now() - started;
  clearInterval(timer);
  // The wait since the last tick counts too: a timer held back to the end never ticks.
  gap = Math.max(gap, performance.now() - last);
  expect(checked.flatMap(task => task.problems)).toEqual([]);
  // The work is long enough to see: on the main thread it would hold one timer back for most of it.
  expect(took).toBeGreaterThan(500);
  expect(gap).toBeLessThan(took / 2);
});

test.each([
  ["the deadline", { timeoutMs: 1, memoryMb: 512 }, codes.timeout],
  ["the memory limit", { timeoutMs: 60_000, memoryMb: 4 }, codes.limit],
])("%s stops the worker and rejects with its code", async (_, limits, code) => {
  const alive = workers();
  await expect(checkTasks([heavy()], new AbortController().signal, limits)).rejects.toMatchObject({ code });
  await alive.none();
  // A check after it is answered as usual.
  expect((await checkTasks([heavy()], new AbortController().signal))[0]?.problems).toEqual([]);
});

test("an abort stops the worker at once, and one before the start starts none", async () => {
  const alive = workers();
  const controller = new AbortController();
  const checking = checkTasks(Array.from({ length: 40 }, heavy), controller.signal, {
    timeoutMs: 600_000,
    memoryMb: 512,
  });
  while (!alive.count()) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  controller.abort();
  await expect(checking).rejects.toMatchObject({ code: codes.cancelled });
  // Settled only once the worker is gone.
  await alive.none();
  await expect(checkTasks([heavy()], AbortSignal.abort())).rejects.toThrow();
  expect(alive.count()).toBe(0);
});
