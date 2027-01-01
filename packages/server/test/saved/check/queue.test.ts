import { getEventListeners } from "node:events";
import { setImmediate } from "node:timers/promises";

import { expect, test } from "vitest";

import { codes } from "@quasit/core";

import {
  type CheckExecution,
  type CheckRequest,
  type SaveCoverage,
  SavedCheckQueue,
} from "../../../src/saved/check/queue.js";
import type { ObjectId } from "../../../src/saved/identity/ids.js";

const never = new AbortController().signal;
const id = (name: string) => name as ObjectId;
const tasks = (changed: string[], callers: string[] = []): SaveCoverage => ({
  changed: changed.map(id),
  callers: callers.map(id),
});

const save = (draft: number, coverage = tasks([]), contextId = "context"): CheckRequest => ({
  snapshotId: `draft ${String(draft)}`,
  contextId,
  scope: { kind: "save", draft: BigInt(draft), coverage },
});
const review = (snapshotId: string, contextId = "context"): CheckRequest => ({
  snapshotId,
  contextId,
  scope: { kind: "review" },
});
const testOf = (root: string, caseId?: string): CheckRequest => ({
  snapshotId: "tested",
  contextId: "context",
  scope: { kind: "test", root: id(root), ...(caseId !== undefined && { caseId }) },
});

/** A queue whose worker holds every execution until the test ends it. */
function heldQueue(explicitLimit = 8) {
  const started: (CheckExecution & PromiseWithResolvers<string>)[] = [];
  const queue = new SavedCheckQueue<string>({
    explicitLimit,
    worker: execution => {
      const held = Promise.withResolvers<string>();
      started.push({ ...execution, ...held });
      return held.promise;
    },
  });
  const ask = (request: CheckRequest, signal = never) => queue.request(request, signal);
  const running = () => {
    const last = started.at(-1);
    if (!last) {
      throw new Error("No execution has started");
    }
    return last;
  };
  /** End the running execution, and let the queue start the next one. */
  const finish = async (result = "checked") => {
    running().resolve(result);
    await setImmediate();
  };
  const order = () => started.map(({ snapshotId }) => snapshotId);
  return { ask, close: () => queue.close(), started, running, finish, order };
}

test("a check goes on when its only caller disconnects, and a later caller joins it", async () => {
  const { ask, started, running } = heldQueue();
  const caller = new AbortController();
  const left = ask(review("one"), caller.signal);
  caller.abort();
  await expect(left).rejects.toMatchObject({ code: codes.cancelled });
  const joined = ask(review("one"));
  expect(started).toHaveLength(1);
  running().resolve("checked");
  await expect(joined).resolves.toMatchObject({ status: "finished", result: "checked" });
  expect(started).toHaveLength(1);
});

test("a waiting check still runs after its only caller disconnects", async () => {
  const { ask, running, order } = heldQueue();
  const first = ask(review("one"));
  const caller = new AbortController();
  const left = ask(review("two"), caller.signal);
  caller.abort();
  await expect(left).rejects.toMatchObject({ code: codes.cancelled });
  running().resolve("checked");
  await first;
  expect(order()).toEqual(["one", "two"]);
});

test("a caller that has already disconnected is cancelled, whatever became of its request", async () => {
  const { ask } = heldQueue(1);
  void ask(save(2));
  void ask(review("waiting"));
  const gone = AbortSignal.abort();
  const requests = [review("refused"), save(1), save(3), review("waiting")];
  const outcomes = await Promise.allSettled(requests.map(request => ask(request, gone)));
  const cancelled = { status: "rejected", reason: { code: codes.cancelled } };
  expect(outcomes).toMatchObject(requests.map(() => cancelled));
});

test("a save whose caller had already disconnected is still checked", async () => {
  const { ask, started } = heldQueue();
  await expect(ask(save(1, tasks(["a"])), AbortSignal.abort())).rejects.toMatchObject({ code: codes.cancelled });
  expect(started[0]?.scope).toMatchObject({ coverage: tasks(["a"]) });
});

test("a wait that has ended no longer listens to its signal", async () => {
  const { ask, running } = heldQueue();
  const { signal } = new AbortController();
  const wait = ask(review("one"), signal);
  expect(getEventListeners(signal, "abort")).toHaveLength(1);
  running().resolve("checked");
  await wait;
  expect(getEventListeners(signal, "abort")).toHaveLength(0);
});

test("tests and reviews take turns with continuous saves, each in the order asked", async () => {
  const { ask, finish, order } = heldQueue();
  const waits = [ask(save(1)), ask(review("first")), ask(review("second"))];
  for (let draft = 2; draft <= 9; draft += 2) {
    waits.push(ask(save(draft)), ask(save(draft + 1)));
    await finish();
  }
  expect(order()).toEqual(["draft 1", "first", "draft 5", "second", "draft 9"]);
  await finish();
  const outcomes = await Promise.all(waits);
  expect(outcomes.map(({ status }) => status)).toEqual([
    ...["finished", "finished", "finished"],
    ...["superseded", "superseded", "superseded", "finished"],
    ...["superseded", "superseded", "superseded", "finished"],
  ]);
});

test("only an exact duplicate shares an execution", async () => {
  const { ask, started, running, finish } = heldQueue(16);
  const active = ask(review("held"));
  const distinct = [
    review("one"),
    review("one", "changed context"),
    review("two"),
    testOf("one"),
    testOf("one", ""),
    testOf("one", "null"),
    testOf("one", "case"),
    testOf("two", "case"),
    { ...save(1, tasks(["a", "b"])), snapshotId: "one" },
  ];
  const reordered = { ...save(1, tasks(["b", "a", "b"])), snapshotId: "one" };
  const waits = distinct.map(request => ask(request));
  const duplicates = [...distinct.slice(0, -1), reordered].map(request => ask(request));
  for (let served = 1; served <= 10; served += 1) {
    expect(started).toHaveLength(served);
    await finish(running().attemptId);
  }
  expect(started).toHaveLength(10);
  await expect(active).resolves.toMatchObject({ status: "finished" });
  const outcomes = await Promise.all(waits);
  expect(outcomes).toMatchObject(distinct.map(execution => ({ execution })));
  const results = outcomes.flatMap(outcome => (outcome.status === "finished" ? [outcome.result] : []));
  expect(new Set(results).size).toBe(distinct.length);
  expect(await Promise.all(duplicates)).toEqual(outcomes);
});

const saved = (draft: bigint, coverage: SaveCoverage): CheckRequest => ({
  ...save(1),
  scope: { kind: "save", draft, coverage },
});
test.each([
  ["draft", saved(2n, tasks(["a"], ["b"]))],
  ["changed tasks", saved(1n, tasks(["c"], ["b"]))],
  ["callers", saved(1n, tasks(["a"], ["c"]))],
])("a save that differs only in its %s does not join the running one", async (_, other) => {
  const { ask, finish } = heldQueue();
  const base = saved(1n, tasks(["a"], ["b"]));
  const outcomes = Promise.all([ask(base), ask(other)]);
  await finish();
  await finish();
  await expect(outcomes).resolves.toMatchObject([{ execution: base }, { execution: other }]);
});

test("a save of the same draft with other coverage replaces the waiting one, and checks both", async () => {
  const { ask, running, finish } = heldQueue();
  void ask(review("held"));
  const replaced = ask(save(1, tasks(["a"])));
  void ask(save(1, tasks([], ["a"])));
  await expect(replaced).resolves.toEqual({ status: "superseded" });
  await finish();
  expect(running().scope).toMatchObject({ coverage: tasks(["a"], ["a"]) });
});

test("a test waits for what was asked, whatever its caller's object says later", async () => {
  const { ask, running, finish } = heldQueue();
  void ask(review("held"));
  const scope = { kind: "test" as const, root: id("a") };
  const asked = ask({ ...testOf("a"), scope });
  scope.root = id("b");
  const joined = ask(testOf("a"));
  await finish();
  expect(running().scope).toEqual({ kind: "test", root: "a" });
  await finish();
  expect(await joined).toEqual(await asked);
});

test("a replaced save leaves the tasks it asked for, whatever its caller's array says later", async () => {
  const { ask, running, finish } = heldQueue();
  void ask(review("held"));
  const changed = [id("a")];
  void ask(save(1, { changed, callers: [] }));
  void ask(save(2, tasks(["b"])));
  changed.length = 0;
  await finish();
  expect(running().scope).toMatchObject({ coverage: tasks(["a", "b"]) });
});

test("requests for different snapshots share nothing where the snapshot is a getter", async () => {
  class Review implements CheckRequest {
    readonly contextId = "context";
    readonly scope = { kind: "review" } as const;
    constructor(private readonly snapshot: string) {}
    get snapshotId() {
      return this.snapshot;
    }
  }
  const { ask, finish, order } = heldQueue();
  void ask(new Review("one"));
  void ask(new Review("two"));
  await finish();
  expect(order()).toEqual(["one", "two"]);
});

test("a save checks what the saves it replaced or outran left unchecked", async () => {
  const { ask, running, order } = heldQueue();
  const first = ask(save(1, tasks(["a"])));
  const replaced = ask(save(3, tasks(["b"], ["d"])));
  const newest = ask(save(4, tasks(["c"], ["e"])));
  const late = ask(save(2, tasks(["f"])));
  await expect(replaced).resolves.toEqual({ status: "superseded" });
  await expect(late).resolves.toEqual({ status: "superseded" });
  running().resolve("checked");
  await first;
  expect(order()).toEqual(["draft 1", "draft 4"]);
  expect(running().scope).toEqual({ kind: "save", draft: 4n, coverage: tasks(["b", "c", "f"], ["d", "e"]) });
  running().resolve("checked");
  await newest;
  void ask(save(5, tasks(["g"])));
  expect(running().scope).toMatchObject({ coverage: tasks(["g"]) });
});

test.each([
  ["the context changed", save(2, tasks(["b"]), "old context")],
  ["the replaced save covered all tasks", save(2, "all")],
])("a save covers all tasks when %s", async (_, replaced) => {
  const { ask, running } = heldQueue();
  const first = ask(save(1));
  void ask(replaced);
  void ask(save(3, tasks(["c"])));
  running().resolve("checked");
  await first;
  expect(running().scope).toEqual({ kind: "save", draft: 3n, coverage: "all" });
});

test("a full queue refuses new tests and reviews until the running check has ended", async () => {
  const { ask, running, order } = heldQueue(1);
  const first = ask(review("one"));
  const second = ask(review("two"));
  const joined = ask(review("two"));
  await expect(ask(review("three"))).resolves.toEqual({ status: "busy" });
  await expect(ask(testOf("root"))).resolves.toEqual({ status: "busy" });
  expect(order()).toEqual(["one"]);
  running().resolve("checked");
  await first;
  const third = ask(review("three"));
  running().resolve("checked");
  await expect(joined).resolves.toEqual(await second);
  running().resolve("checked");
  await expect(third).resolves.toMatchObject({ status: "finished" });
  expect(order()).toEqual(["one", "two", "three"]);
});

test("a failed worker ends its check as unavailable, and a retry is a new attempt", async () => {
  const { ask, started, running } = heldQueue();
  const failed = ask(save(1, tasks(["a"])));
  const next = ask(review("one"));
  const cause = new Error("worker lost");
  running().reject(cause);
  await expect(failed).resolves.toMatchObject({ status: "unavailable", cause });
  running().resolve("checked");
  await expect(next).resolves.toMatchObject({ status: "finished" });
  const retried = ask(save(1, tasks(["a"])));
  running().resolve("checked again");
  await expect(retried).resolves.toMatchObject({ status: "finished", result: "checked again" });
  expect(started[2]?.attemptId).not.toBe(started[0]?.attemptId);
});

test("the next save checks what a failed one did not", async () => {
  const { ask, running } = heldQueue();
  const failed = ask(save(1, tasks(["a"])));
  running().reject(new Error("worker lost"));
  await failed;
  void ask(save(2, tasks(["b"])));
  expect(running().scope).toMatchObject({ coverage: tasks(["a", "b"]) });
});

test("a save that waits while another fails checks what that one had inherited too", async () => {
  const { ask, started, running, finish } = heldQueue();
  void ask(save(1, tasks(["a"])));
  void ask(save(2, tasks(["b"])));
  const failed = ask(save(3, tasks(["c"])));
  await finish();
  void ask(save(4, tasks(["d"])));
  running().reject(new Error("worker lost"));
  await expect(failed).resolves.toMatchObject({ status: "unavailable" });
  expect(started).toHaveLength(3);
  expect(running().scope).toMatchObject({ draft: 4n, coverage: tasks(["b", "c", "d"]) });
});

test("a closed queue takes nothing more", async () => {
  const { ask, close, started } = heldQueue();
  await close();
  const asked = [ask(save(1)), ask(review("one"))];
  expect(started).toEqual([]);
  await expect(Promise.all(asked)).resolves.toEqual([{ status: "busy" }, { status: "busy" }]);
});

test.each([0, -1, 1.5, Number.POSITIVE_INFINITY])("a limit of %d is refused", explicitLimit => {
  expect(() => heldQueue(explicitLimit)).toThrow(expect.objectContaining({ code: codes.invalid }));
});
