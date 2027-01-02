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

const held = { "t/a/task.ts": "a1", "t/a/task.yaml": null, "t/a/task.md": "added", "t/b/task.ts": "b1" };

test("a revert takes out what another window added, before the click and during a conflict", async () => {
  hold(1, { "t/a/task.ts": "a1" });
  const one = await page();
  hold(2, { "t/a/task.ts": "theirs", "t/c/task.ts": "c1" });
  one.all();
  await settle();
  expect(sent()).toEqual([{ version: 2, overlay: {} }]);
  hold(3, { "t/a/task.yaml": "added during" });
  server.auto = true;
  server.puts[0]?.answer();
  await settle();
  expect(sent()[1]).toEqual({ version: 3, overlay: {} });
  expect(server.held?.overlay).toEqual({});
  expect(one.done).toEqual(["all"]);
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

test("a refused revert with text typed behind it stores both on Try again", async () => {
  hold(1, { "t/a/task.ts": "a1" });
  const one = await page();
  one.all();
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
  expect(one.done).toEqual(["all"]);
  expect(one.draftState()).toMatchObject({ saving: false, failure: undefined, reverting: false });
});

test("the text a write in flight carried, typed again after a revert of its file, is written after the revert", async () => {
  const one = await page();
  one.typed("t/a/task.ts", "typed", "published");
  await pause();
  one.all();
  one.typed("t/a/task.ts", "typed", "published");
  server.auto = true;
  server.puts[0]?.answer();
  await settle();
  await pause();
  expect([server.held?.overlay, one.files()]).toEqual([{ "t/a/task.ts": "typed" }, { "t/a/task.ts": "typed" }]);
  expect([one.done, one.asks()]).toEqual([["all"], false]);
});

test("a write in flight refused with a 409 after a revert of its file is not written again with the reverted text", async () => {
  hold(1, held);
  const one = await page();
  one.typed("t/a/task.ts", "a2", "a0");
  one.typed("t/b/task.ts", "b2", "b0");
  await pause();
  one.all();
  hold(2, { ...held, "t/c/task.ts": "c1" });
  server.puts[0]?.answer();
  await settle();
  expect(sent()[1]).toEqual({ version: 2, overlay: { ...held, "t/c/task.ts": "c1" } });
  server.auto = true;
  server.puts[1]?.answer();
  await settle();
  expect([server.held?.overlay, one.done]).toEqual([{}, ["all"]]);
});
