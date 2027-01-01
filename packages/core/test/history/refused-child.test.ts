import { expect, it } from "vitest";

import { codes, inMemoryRunStore, type JsonObject, type RunStore, type TaskLimits, type TestPlan } from "@quasit/core";

import { fixture } from "../support/served/budget.js";

const secret = { text: "SECRET" + "x".repeat(200) };

/**
 * The events of a run whose root calls `write` and then `child` with `args`, which fails with `code`. With one slot
 * the child's call waits for the write's.
 */
async function refused(
  child: Partial<TaskLimits>,
  args: JsonObject,
  code: string,
  maxConcurrency: number,
  test?: TestPlan,
  store: RunStore = inMemoryRunStore(),
) {
  let failure: unknown;
  const { engine } = fixture(
    async ({ call }, name) => {
      if (name !== "root") {
        return {};
      }
      const written = call("write", {});
      failure = await call("child", args).catch((error: unknown) => error);
      expect(failure).toMatchObject({ code });
      await written;
      return {};
    },
    { maxConcurrency },
    child,
    { store, capture: () => true },
  );
  const { runId } = await engine.invoke("root", {}, test && { test });
  await engine.close();
  const events = (await store.read(runId))?.events ?? [];
  const start = events.find(event => event.type === "started" && event.name === "child");
  const id = start?.type === "started" ? start.invocationId : undefined;
  const finish = events.find(event => event.type === "finished" && event.invocationId === id);
  return { events, start, finish, failure };
}

const answered: [string, TestPlan][] = [
  ["mocked", { live: ["storage/write"], answers: { child: [{ output: {} }] } }],
  ["pinned", { live: ["storage/write"], answers: { child: [{ input: secret, output: {} }] } }],
];

it.each(answered.flatMap(([mode, test]) => [1, 2].map(slots => [mode, slots, test] as const)))(
  "records a %s child call refused for its input size without the input, with %i slots",
  async (mode, slots, test) => {
    const { events, start, finish, failure } = await refused({ maxBytes: 64 }, secret, codes.limit, slots, test);
    // An answered call fails with the budget's own message, as it did before its size was checked up front.
    expect(failure).toMatchObject({ message: "Exceeded maxBytes" });
    expect(start).toMatchObject({ mode });
    expect(start).not.toHaveProperty("input");
    expect(start).not.toHaveProperty("queuedAt");
    expect(finish).toMatchObject({ status: "failed", error: "limit" });
    expect(JSON.stringify(events)).not.toContain("SECRET");
  },
);

it.each([1, 2])("records a child call past its deadline with its input, with %i slots", async slots => {
  const { start, finish } = await refused({ timeoutMs: 0 }, { text: "kept" }, codes.timeout, slots);
  expect(start).toMatchObject({ input: { value: { text: "kept" } } });
  expect(start?.type === "started" && start.queuedAt !== undefined).toBe(slots === 1);
  expect(finish).toMatchObject({ status: "failed", error: "timeout" });
});

it.each([
  ["its input size", { maxBytes: 2 }, codes.limit],
  ["its deadline", { timeoutMs: 0 }, codes.timeout],
] as const)("finishes the caller only after a child call refused for %s is recorded", async (_, child, code) => {
  const store = inMemoryRunStore();
  const append = store.append.bind(store);
  // The refused call's start is stored only once everything else the run does at once has happened.
  store.append = async (id, event) => {
    if (event.type === "started" && event.name === "child") {
      await new Promise(resolve => setImmediate(resolve));
    }
    await append(id, event);
  };
  const { events, finish } = await refused(child, { text: "x".repeat(8) }, code, 8, undefined, store);
  const root = events.find(event => event.type === "started" && event.name === "root");
  const id = root?.type === "started" ? root.invocationId : undefined;
  const rootFinish = events.findIndex(event => event.type === "finished" && event.invocationId === id);
  expect(finish).toBeDefined();
  expect(events.findIndex(event => event === finish)).toBeLessThan(rootFinish);
  expect(events.at(-1)?.type).toBe("ended");
});

it("tells the caller of a task refused for its input size only that the task failed", async () => {
  const { failure } = await refused({ maxBytes: 64 }, secret, codes.limit, 2);
  expect(failure).toMatchObject({ code: codes.limit, message: "Task failed: child" });
});

it("never records an input its callee refuses for a call whose caller returns while it would wait", async () => {
  const store = inMemoryRunStore();
  const { engine } = fixture(
    ({ call }, name) => {
      if (name !== "root") {
        return Promise.resolve({});
      }
      // The write holds the one slot, and the root returns with both calls still open.
      void call("write", {}).catch(() => undefined);
      void call("child", secret).catch(() => undefined);
      return Promise.resolve({});
    },
    { maxConcurrency: 1 },
    { maxBytes: 64 },
    { store, capture: () => true },
  );
  const { runId } = await engine.invoke("root", {});
  await engine.close();
  const events = (await store.read(runId))?.events ?? [];
  const start = events.find(event => event.type === "started" && event.name === "child");
  const id = start?.type === "started" ? start.invocationId : undefined;
  expect(events.find(event => event.type === "finished" && event.invocationId === id)).toMatchObject({
    status: "failed",
    error: "limit",
  });
  expect(JSON.stringify(events)).not.toContain("SECRET");
});

it("keeps a refused call behind an earlier sibling that still waits, in the order the calls were made", async () => {
  const store = inMemoryRunStore();
  const { engine } = fixture(
    async ({ call }, name) => {
      if (name !== "root") {
        return {};
      }
      // The write holds the one slot, the first child waits for it, and the second is refused while it waits.
      const made = [call("write", {}), call("child", { text: "ok" }), call("child", secret)];
      await Promise.allSettled(made);
      return {};
    },
    { maxConcurrency: 1 },
    { maxBytes: 64 },
    { store, capture: () => true },
  );
  const { runId } = await engine.invoke("root", {});
  await engine.close();
  const events = (await store.read(runId))?.events ?? [];
  const root = events.find(event => event.type === "started" && event.name === "root");
  const id = root?.type === "started" ? root.invocationId : undefined;
  const calls = events.flatMap(event => (event.type === "started" && event.parentId === id ? [event] : []));
  const made = [...calls].sort((a, b) => a.position - b.position);
  expect(made.map(({ name, input, position }) => [name, input !== undefined, position])).toEqual([
    ["storage/write", true, 0],
    ["child", true, 1],
    ["child", false, 2],
  ]);
});
