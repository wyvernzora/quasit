import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { fakeDrafts, settle } from "../support/fake-drafts.js";

let server: ReturnType<typeof fakeDrafts>;

/** A page loaded afresh, its modules new as each page load's are, having read the draft as it loads. */
async function page() {
  vi.resetModules();
  const store = await import("../../src/draft/store.js");
  await store.loadDraft();
  const done: string[] = [];
  return {
    ...store,
    done,
    files: () => Object.fromEntries(store.draftState().files),
    asks: () => store.asksBeforeLeaving(store.draftState()),
    /** Revert the task at `path`, Published's tasks being at `published`, noting when it is said to be done. */
    task: (path: string) => {
      store.revertTask(path, published, () => done.push(path));
    },
    all: () => {
      store.revertAll(() => done.push("all"));
    },
  };
}

const pause = () => vi.advanceTimersByTimeAsync(1000);
const sent = () => server.puts.map(({ body }) => body);
/** Hold `overlay` as the draft at `version`, the server's versions going on from there. */
const hold = (version: number, overlay: Record<string, string | null>) => {
  server.held = { version, overlay };
  server.last = Math.max(server.last, version);
};

beforeEach(() => {
  vi.useFakeTimers();
  server = fakeDrafts();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const published = ["t/a", "t/b", "t/c"];
const held = { "t/a/task.ts": "a1", "t/a/task.yaml": null, "t/a/task.md": "added", "t/b/task.ts": "b1" };

test("reverting a task takes its stored, unsent, added and deleted files out in one write, other tasks' kept", async () => {
  hold(1, held);
  server.auto = true;
  const one = await page();
  one.typed("t/a/task.ts", "a2", "a0");
  one.task("t/a");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent()).toEqual([{ version: 1, overlay: { "t/b/task.ts": "b1" } }]);
  expect(server.held?.overlay).toEqual({ "t/b/task.ts": "b1" });
  expect(one.done).toEqual(["t/a"]);
  expect(one.asks()).toBe(false);
});

test("a write in flight that carries a reverted file cannot bring it back", async () => {
  hold(1, held);
  const one = await page();
  one.typed("t/a/task.ts", "a2", "a0");
  await pause();
  one.task("t/a");
  server.auto = true;
  server.puts[0]?.answer();
  await settle();
  expect(server.held?.overlay).toEqual({ "t/b/task.ts": "b1" });
});

test("a revert takes out what another window added to the task, before the click and during a conflict", async () => {
  hold(1, { "t/a/task.ts": "a1", "t/b/task.ts": "b1" });
  const one = await page();
  hold(2, { "t/a/task.ts": "theirs", "t/a/task.md": "added before", "t/b/task.ts": "b1", "t/c/task.ts": "c1" });
  one.task("t/a");
  await settle();
  expect(sent()).toEqual([{ version: 2, overlay: { "t/b/task.ts": "b1", "t/c/task.ts": "c1" } }]);
  hold(3, { "t/a/task.yaml": "added during", "t/b/task.ts": "b1", "t/c/task.ts": "c2" });
  server.auto = true;
  server.puts[0]?.answer();
  await settle();
  expect(sent()[1]).toEqual({ version: 3, overlay: { "t/b/task.ts": "b1", "t/c/task.ts": "c2" } });
  expect(server.held?.overlay).toEqual({ "t/b/task.ts": "b1", "t/c/task.ts": "c2" });
  expect(one.done).toEqual(["t/a"]);
});

test("a task the draft adds inside another is its own, and stays when the other is reverted", async () => {
  hold(1, { "t/a/task.ts": "a1", "t/a/n/task.yaml": "description: n", "t/a/n/task.ts": "n1" });
  server.auto = true;
  const one = await page();
  one.task("t/a");
  await settle();
  expect(server.held?.overlay).toEqual({ "t/a/n/task.yaml": "description: n", "t/a/n/task.ts": "n1" });
  one.task("t/a/n");
  await settle();
  expect(server.held?.overlay).toEqual({});
});

test("reverting the draft a creation made without an answer empties it, and says so only once stored", async () => {
  const one = await page();
  one.typed("t/a/task.ts", "a1", "a0");
  await pause();
  server.puts[0]?.drop(true);
  await settle();
  one.all();
  await settle();
  expect(sent()[1]).toEqual({ version: 1, overlay: {} });
  expect(one.done).toEqual([]);
  expect(one.asks()).toBe(true);
  server.puts[1]?.answer();
  await settle();
  expect(server.held).toEqual({ version: 2, overlay: {} });
  expect(one.done).toEqual(["all"]);
  expect(one.draftState()).toMatchObject({ failure: undefined, saving: false });
});

test("reverting during the first pause empties a draft another window made meanwhile", async () => {
  server.auto = true;
  const one = await page();
  one.typed("t/a/task.ts", "a1", "a0");
  hold(1, { "t/b/task.ts": "theirs" });
  one.all();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent()).toEqual([{ version: 1, overlay: {} }]);
  expect(server.held?.overlay).toEqual({});
  expect(one.done).toEqual(["all"]);
});

test("reverting everything during a write in flight empties the draft, and nothing typed before comes back", async () => {
  hold(1, held);
  const one = await page();
  one.typed("t/a/task.ts", "a2", "a0");
  await pause();
  one.typed("t/b/task.ts", "b2", "b0");
  one.all();
  server.auto = true;
  server.puts[0]?.answer();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(server.held).toEqual({ version: 3, overlay: {} });
  expect(sent()).toHaveLength(2);
  expect(one.asks()).toBe(false);
});

test("a change typed while a revert runs is written after it", async () => {
  hold(1, held);
  server.auto = true;
  const one = await page();
  one.all();
  one.typed("t/b/task.ts", "b2", "b0");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent()).toEqual([
    { version: 1, overlay: {} },
    { version: 2, overlay: { "t/b/task.ts": "b2" } },
  ]);
});

test("a change in flight while another page reverts everything is stored over the emptied draft", async () => {
  hold(1, held);
  const one = await page();
  const other = await page();
  one.typed("t/a/task.ts", "a2", "a0");
  await pause();
  other.all();
  await settle();
  server.auto = true;
  server.puts[1]?.answer();
  await settle();
  expect(server.held).toEqual({ version: 2, overlay: {} });
  server.puts[0]?.answer();
  await settle();
  expect(server.held).toEqual({ version: 3, overlay: { "t/a/task.ts": "a2" } });
  expect(one.files()).toEqual({ "t/a/task.ts": "a2" });
});

test("a refused revert says nothing done, stands in the draft's failure with the reverted state, and Try again stores it", async () => {
  hold(1, held);
  const one = await page();
  one.all();
  await settle();
  server.puts[0]?.refuse(503, "unavailable");
  await settle();
  expect(one.draftState()).toMatchObject({
    failure: "The revert could not be stored. The server refused this: unavailable",
    reverting: true,
    saving: true,
  });
  expect(one.files()).toEqual({});
  expect(one.done).toEqual([]);
  expect(one.asks()).toBe(true);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(server.puts).toHaveLength(1);
  server.auto = true;
  one.retry();
  await settle();
  expect(server.held?.overlay).toEqual({});
  expect(one.done).toEqual(["all"]);
  expect(one.draftState()).toMatchObject({ failure: undefined, reverting: false, saving: false });
});

test("reverting everything after a refused creation writes no files, then leaves nothing to lose", async () => {
  const one = await page();
  one.typed("t/a/task.ts", "a1", "a0");
  await pause();
  server.puts[0]?.refuse(413, "limit");
  await settle();
  one.all();
  await settle();
  expect(sent()[1]).toEqual({ version: 0, overlay: {} });
  expect(one.done).toEqual([]);
  server.puts[1]?.answer();
  await settle();
  expect(one.done).toEqual(["all"]);
  expect(one.draftState()).toMatchObject({ failure: undefined, saving: false });
  expect(one.files()).toEqual({});
  expect(one.asks()).toBe(false);
});

test("text typed within the pause goes in the one write of a revert of another task", async () => {
  hold(1, { "t/a/task.ts": "a1" });
  server.auto = true;
  const one = await page();
  one.typed("t/b/task.ts", "b2", "b0");
  one.task("t/a");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent()).toEqual([{ version: 1, overlay: { "t/b/task.ts": "b2" } }]);
  expect(one.done).toEqual(["t/a"]);
  expect(one.draftState()).toMatchObject({ saving: false, failure: undefined });
});

test("text typed during a write goes with a revert of another task once the write answers", async () => {
  hold(1, { "t/a/task.ts": "a1" });
  const one = await page();
  one.typed("t/a/task.ts", "a2", "a0");
  await pause();
  one.typed("t/b/task.ts", "b2", "b0");
  one.task("t/a");
  await vi.advanceTimersByTimeAsync(5000);
  expect(server.puts).toHaveLength(1);
  server.auto = true;
  server.puts[0]?.answer();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent()).toEqual([
    { version: 1, overlay: { "t/a/task.ts": "a2" } },
    { version: 2, overlay: { "t/b/task.ts": "b2" } },
  ]);
  expect(one.draftState()).toMatchObject({ saving: false, failure: undefined });
});

test("a revert of another task after a refused write carries the refused text, the failure ending once stored", async () => {
  hold(1, { "t/a/task.ts": "a1" });
  const one = await page();
  one.typed("t/b/task.ts", "b2", "b0");
  await pause();
  server.puts[0]?.refuse(500, "internal");
  await settle();
  one.task("t/a");
  await settle();
  expect(sent()[1]).toEqual({ version: 1, overlay: { "t/b/task.ts": "b2" } });
  expect(one.draftState().saving).toBe(true);
  server.puts[1]?.answer();
  await settle();
  expect(server.held?.overlay).toEqual({ "t/b/task.ts": "b2" });
  expect(one.draftState()).toMatchObject({ saving: false, failure: undefined });
});

test("a refused revert with text typed behind it stores both on Try again", async () => {
  hold(1, { "t/a/task.ts": "a1" });
  const one = await page();
  one.task("t/a");
  await settle();
  one.typed("t/b/task.ts", "b2", "b0");
  server.puts[0]?.refuse(503, "unavailable");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(server.puts).toHaveLength(1);
  expect(one.draftState()).toMatchObject({
    failure: "The revert could not be stored. The server refused this: unavailable",
    reverting: true,
  });
  expect(one.files()).toEqual({ "t/b/task.ts": "b2" });
  server.auto = true;
  one.retry();
  await settle();
  expect(sent()[1]).toEqual({ version: 1, overlay: { "t/b/task.ts": "b2" } });
  expect(one.done).toEqual(["t/a"]);
  expect(one.draftState()).toMatchObject({ saving: false, failure: undefined, reverting: false });
});

test("the text a write in flight carried, typed again after a revert of its file, is written after the revert", async () => {
  const one = await page();
  one.typed("t/a/task.ts", "typed", "published");
  await pause();
  one.task("t/a");
  one.typed("t/a/task.ts", "typed", "published");
  server.auto = true;
  server.puts[0]?.answer();
  await settle();
  await pause();
  expect([server.held?.overlay, one.files()]).toEqual([{ "t/a/task.ts": "typed" }, { "t/a/task.ts": "typed" }]);
  expect([one.done, one.asks()]).toEqual([["t/a"], false]);
});

test("a write in flight refused with a 409 after a revert of its file is not written again with the reverted text", async () => {
  hold(1, held);
  const one = await page();
  one.typed("t/a/task.ts", "a2", "a0");
  one.typed("t/b/task.ts", "b2", "b0");
  await pause();
  one.task("t/a");
  hold(2, { ...held, "t/c/task.ts": "c1" });
  server.puts[0]?.answer();
  await settle();
  expect(sent()[1]).toEqual({ version: 2, overlay: { ...held, "t/b/task.ts": "b2", "t/c/task.ts": "c1" } });
  server.auto = true;
  server.puts[1]?.answer();
  await settle();
  expect([server.held?.overlay, one.done]).toEqual([{ "t/b/task.ts": "b2", "t/c/task.ts": "c1" }, ["t/a"]]);
});
