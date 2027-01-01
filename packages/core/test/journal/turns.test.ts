import { setImmediate, setTimeout } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import { codes, type JsonObject, ReplayError } from "@quasit/core";

import { attempt, beyond, ending, hostTool, memoryJournal, attemptOn, only, outline } from "../support/journal.js";
import { family, limited, recorded, together, world } from "../support/journal-world.js";
import { runTime } from "../support/run-time.js";
import { type Handler, task } from "../support/test-run.js";

it("makes the calls of a run one at a time, each to its end, in the order they were issued", async () => {
  const log: string[] = [];
  const tools = ["a", "b", "c"].map(name =>
    hostTool("t/" + name, async () => {
      log.push("begin " + name);
      await setImmediate();
      await setImmediate();
      log.push("end " + name);
      return {};
    }),
  );
  const handlers = { root: together(["a", {}], ["child", {}], ["b", {}]), child: together(["c", {}], ["a", {}]) };
  await attempt({ ...world(handlers), tools }).result;
  expect(log).toEqual(["a", "c", "a", "b"].flatMap(name => ["begin " + name, "end " + name]));
});

it("starts a call only when its open is durable, also one that may begin before its turn", async () => {
  const memory = memoryJournal();
  const store = Promise.withResolvers<undefined>();
  const asked = Promise.withResolvers<undefined>();
  const journal: typeof memory = {
    ...memory,
    async record(position, name, step, write) {
      const body = await memory.record(position, name, step, write);
      if (position === 2) {
        asked.resolve(undefined);
        await store.promise;
      }
      return body;
    },
  };
  const { tools = [], ...made } = world({ root: together(["a", {}]) });
  const { result } = attemptOn({ ...made, sources: [{ name: "t", list: () => Promise.resolve(tools) }] }, journal);
  await Promise.race([asked.promise, result]);
  await setImmediate();
  await setImmediate();
  expect(made.ran).toEqual([]);
  store.resolve(undefined);
  await result;
  expect(made.ran).toEqual(["a"]);
});

it("makes nothing new while something saved was not issued again, and stops when nothing can issue it", async () => {
  // Saved is a call that this evaluation never makes, and nothing of those it does make.
  const records = await recorded({ root: together(["a", {}], ["b", {}], ["c", {}]) });
  const again = world({ root: together(["a", {}], ["b", {}]) });
  const { result, settled, journal } = attempt(again, only(records, 0, 1, 6, 7));
  expect(await ending(result)).toBeInstanceOf(ReplayError);
  await settled;
  expect(again.ran).toEqual([]);
  expect(journal.records).toHaveLength(4);
});

it("compares a call issued later in the same turn before it makes an earlier one", async () => {
  const records = await recorded({ root: together(["a", {}], ["b", { id: 1 }]) });
  const root: Handler = async ({ call }) => {
    const a = call("a", {});
    await Promise.resolve();
    return { out: await Promise.all([a, call("b", { id: 2 })]) };
  };
  const again = world({ root });
  const { result, settled } = attempt(again, only(records, 0, 1, 4));
  await expect(result).rejects.toThrow(ReplayError);
  await settled;
  expect(again.ran).toEqual([]);
});

it("does not take a call that nobody can answer yet for work that is done", async () => {
  // `a` is left alone by the task, which waits for nothing else, while the saved `b` is never issued.
  const records = await recorded({ root: together(["a", {}], ["b", {}]) });
  const root: Handler = async ({ call }) => {
    void call("a", {});
    return new Promise(() => undefined);
  };
  const again = world({ root });
  const { result } = attempt(again, only(records, 0, 1, 2, 4));
  expect(await ending(result)).toBeInstanceOf(ReplayError);
  expect(again.ran).toEqual([]);
});

it("enters a saved child behind an unsaved call to match what the child issued", async () => {
  const handlers = (id: number) => ({
    root: together(["a", {}], ["child", {}]),
    child: (async ({ call }) => ({ b: await call("b", { id }), c: await call("c", {}) })) satisfies Handler,
  });
  const records = await recorded(handlers(1));
  // The root, the child, and in it `b` with its result.
  const saved = only(records, 0, 1, 4, 5, 6, 7);
  expect(outline(saved)).toEqual([
    "0 open 0",
    "1 enter 0",
    "4 open 0/1",
    "5 enter 0/1",
    "6 open 0/1/0",
    "7 result 0/1/0 succeeded",
  ]);
  const again = world(handlers(1));
  const { result, journal } = attempt(again, saved);
  await expect(result).resolves.toEqual({ out: [{ a: 1 }, { b: { b: 1 }, c: { c: 1 } }] });
  expect(again.ran).toEqual(["a", "c"]);
  // Nothing was written before the last saved position was issued.
  expect(outline(journal.records)).toEqual(outline(records));
  const changed = world(handlers(2));
  const stopped = attempt(changed, saved);
  await expect(stopped.result).rejects.toThrow(ReplayError);
  await stopped.settled;
  expect(changed.ran).toEqual([]);
  expect(stopped.journal.records).toHaveLength(saved.length);
});

it("lets another task go on while one waits for something new, and stops when none can", async () => {
  const handlers = {
    root: together(["child", {}], ["other", {}]),
    child: together(["a", {}]),
    other: together(["b", {}]),
  };
  const journal = memoryJournal(await recorded(handlers));
  expect(outline(journal.records)).toEqual([
    "0 open 0",
    "1 enter 0",
    "2 open 0/0",
    "3 open 0/1",
    "4 enter 0/0",
    "5 open 0/0/0",
    "6 result 0/0/0 succeeded",
    "7 close 0/0 succeeded",
    "8 enter 0/1",
    "9 open 0/1/0",
    "10 result 0/1/0 succeeded",
    "11 close 0/1 succeeded",
    "12 close 0 succeeded",
  ]);
  // As if both had run at once: `other` was entered right after `child` issued `a`, of which nothing was saved.
  const moved = only(journal.records, 8, 9, 10).map(record => ({ ...record, position: record.position - 1 }));
  const saved = [...only(journal.records, 0, 1, 2, 3, 4), ...moved];
  const again = world(handlers);
  await expect(attempt(again, saved).result).resolves.toEqual({
    out: [{ out: [{ a: 1 }] }, { out: [{ b: 1 }] }],
  });
  expect(again.ran).toEqual(["a"]);
  // With something more that neither of them issues.
  const lacking = world(handlers);
  const stopped = attempt(lacking, [...saved, beyond(99)]);
  expect(await ending(stopped.result)).toBeInstanceOf(ReplayError);
  expect(lacking.ran).toEqual([]);
});

it("lets others go on when a task ended whose close is not saved", async () => {
  const handlers = { root: together(["child", {}], ["other", {}]), other: together(["b", {}]) };
  const records = await recorded(handlers);
  // Positions: open 0, enter 0, open child, open other, enter child, close child, enter other, open b, result b.
  const saved = only(records, 0, 1, 2, 3, 4, 6, 7, 8);
  const again = world(handlers);
  const { result, journal } = attempt(again, saved);
  await expect(result).resolves.toEqual({ out: [{ ran: "child" }, { out: [{ b: 1 }] }] });
  expect(again.ran).toEqual([]);
  expect(outline(journal.records)).toEqual(outline(records));
});

it("answers a refusal of a tool that was not granted in its turn, without a position", async () => {
  const root: Handler = async ({ call }) => {
    const refused = await call("nothing", {}).catch((error: unknown) => ({ code: (error as { code: string }).code }));
    return { refused, a: await call("a", {}) };
  };
  const records = await recorded({ root });
  expect(outline(records)).toEqual([
    "0 open 0",
    "1 enter 0",
    "2 open 0/1",
    "3 result 0/1 succeeded",
    "4 close 0 succeeded",
  ]);
  const again = world({ root });
  await expect(attempt(again, records.slice(0, 4)).result).resolves.toEqual({
    refused: { code: codes.tool },
    a: { a: 1 },
  });
  expect(again.ran).toEqual([]);
});

it("stops a task whose driver never reports at the task's deadline", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  try {
    const revisions = family.map(one => limited(one, { timeoutMs: 1000 }));
    const made = { ...world({ root: together(["a", {}]) }), revisions, reports: false };
    const { result, opened } = attempt(made);
    result.catch(() => undefined);
    await vi.waitFor(() => {
      expect(opened).toEqual(["root"]);
    });
    await vi.advanceTimersByTimeAsync(1001);
    await expect(result).rejects.toMatchObject({ code: codes.timeout });
    expect(made.ran).toEqual([]);
    // Nor does a deadline that was not reached outlive its run.
    await attempt({ ...made, reports: true }).result;
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("stops when a task has returned while its child waits for something saved that nothing can reach", async () => {
  const root: Handler = ({ call }) => {
    void call("child", {});
    return call("b", {});
  };
  const records = await recorded({ root });
  // All but the child's close, at position 6.
  const saved = only(records, 0, 1, 2, 3, 4, 5, 7);
  expect(outline(records)[6]).toBe("6 close 0/0 succeeded");
  for (const more of [[], [beyond(99)]]) {
    const again = world({ root });
    const { result, settled } = attempt(again, [...saved, ...more]);
    expect(await ending(result)).toBeInstanceOf(ReplayError);
    expect(await ending(settled)).toBeUndefined();
    expect(again.ran).toEqual([]);
  }
});

it("lets the children that waited be closed after their caller has returned", async () => {
  const other = together(["b", {}]);
  const records = await recorded({ root: together(["child", {}], ["child", {}], ["other", {}]), other });
  // All but the closes of the two, at positions 6 and 8, and that of the root.
  const root: Handler = ({ call }) => Promise.race([call("child", {}), call("child", {}), call("other", {})]);
  const again = world({ root, other });
  const { result, journal } = attempt(again, only(records, 0, 1, 2, 3, 4, 5, 7, 9, 10, 11, 12));
  expect(await ending(result)).toEqual({ out: [{ b: 1 }] });
  expect(outline(journal.records)).toEqual(outline(records));
  expect(again.ran).toEqual([]);
});

it("does not begin what a child waited for once the child's caller has returned", async () => {
  const other = together(["b", {}]);
  const handlers = { root: together(["child", {}], ["other", {}]), child: together(["third", {}]), other };
  const tasks = [...family.slice(0, 1), task("child", [{ alias: "third", target: "third" }]), ...family.slice(2)];
  const revisions = [...tasks, task("third")];
  const first = attempt({ ...world(handlers), revisions });
  await first.result;
  // As if both had run at once: what `other` did comes right after the open of `third`, which was not saved.
  const moved = only(first.journal.records, 9, 10, 11, 12).map(one => ({ ...one, position: one.position - 3 }));
  const root: Handler = ({ call }) => Promise.race([call("child", {}), call("other", {})]);
  const saved = [...only(first.journal.records, 0, 1, 2, 3, 4), ...moved];
  const { result, journal, opened } = attempt({ ...world({ ...handlers, root }), revisions }, saved);
  expect(await ending(result)).toEqual({ out: [{ b: 1 }] });
  expect(opened).toEqual(["root", "child", "other"]);
  expect(outline(journal.records).slice(-3)).toEqual([
    "10 close 0/0/0 cancelled",
    "11 close 0/0 cancelled",
    "12 close 0 succeeded",
  ]);
  expect(journal.issued[10]).toContain("Invocation cancelled");
});

it("takes no notice of a report while none of the task's own calls is unanswered", async () => {
  const early: Handler = async ({ call, drained }) => {
    drained?.();
    const reply = call("a", {});
    drained?.();
    return reply;
  };
  const records = await recorded({ root: early });
  for (const saved of [[], records.slice(0, 4)]) {
    const { result } = attempt({ ...world({ root: early }), reports: false }, saved);
    expect(await ending(result)).toEqual({ a: 1 });
  }
  // The child reports while `b` of its caller waits, and only then makes a call.
  const child: Handler = async invocation => {
    invocation.drained?.();
    await setImmediate();
    return early(invocation, {});
  };
  const nested = world({ root: together(["child", {}], ["b", {}]), child });
  expect(await ending(attempt(nested).result)).toEqual({ out: [{ a: 1 }, { b: 1 }] });
  expect(nested.ran).toEqual(["a", "b"]);
});

it("takes a report while a call of the task is under way, though none of them waits", async () => {
  const twice: Handler = async ({ call }) => ({ first: await call("b", {}), second: await call("b", {}) });
  const handlers = {
    root: (async ({ call }) => {
      const ended = await Promise.allSettled([call("child", {}), call("other", {})]);
      return { ended: ended.map(({ status }) => status) };
    }) satisfies Handler,
    child: (async ({ call }) => ({ a: await call("a", {}), c: await call("c", {}) })) satisfies Handler,
    other: twice,
  };
  const revisions = family.map(one => (one.manifest.name === "other" ? limited(one, { timeoutMs: 250 }) : one));
  const first = attempt({ ...world(handlers), revisions });
  await first.result;
  const { records } = first.journal;
  // As if both had run at once: the first `b` was issued right after `a`, of which nothing was saved.
  const moved = only(records, 10, 11, 12).map(one => ({ ...one, position: one.position - 3 }));
  const saved = [...only(records, 0, 1, 2, 3, 4), ...moved];
  expect(outline(saved).slice(5)).toEqual(["7 enter 0/1", "8 open 0/1/0", "9 result 0/1/0 succeeded"]);
  // `other` runs out of time while `a` is under way, and the root then waits for `child` alone.
  const time = runTime(60_000);
  const called = Promise.withResolvers<undefined>();
  const answered = Promise.withResolvers<JsonObject>();
  const held = hostTool("t/a", () => {
    called.resolve(undefined);
    return answered.promise;
  });
  const made = world(handlers);
  const again = attempt({ ...made, revisions, tools: [held, ...(made.tools ?? []).slice(1)] }, saved, {
    clock: time.clock,
  });
  await called.promise;
  await time.pass(300);
  expect(again.disposed).toEqual(["other"]);
  answered.resolve({});
  await expect(again.result).resolves.toEqual({ ended: ["fulfilled", "rejected"] });
});

it("does not begin a call of a task past its deadline, though its driver still reports", async () => {
  const root: Handler = async invocation => {
    await together(["a", {}], ["b", {}])(invocation, {}).catch(() => undefined);
    // The driver takes a while to end, and reports meanwhile that both replies have come.
    await setTimeout(20);
    return {};
  };
  const made = world({ root });
  const slow = hostTool("t/a", (_input, signal) => setTimeout(1000, {}, { signal, ref: false }));
  const revisions = family.map(one => limited(one, { timeoutMs: 300 }));
  const { result, journal } = attempt({ ...made, revisions, tools: [slow, ...(made.tools ?? []).slice(1)] });
  await expect(result).rejects.toMatchObject({ code: codes.timeout });
  expect(outline(journal.records).slice(-2)).toEqual(["5 result 0/1 cancelled", "6 close 0 failed"]);
});

it("does not begin a call again that was cancelled because its task had returned", async () => {
  const child: Handler = ({ call }) => {
    void call("a", {});
    return Promise.resolve({ early: true });
  };
  const root: Handler = async ({ call }) => ({ child: await call("child", {}), b: await call("b", {}) });
  const made = world({ root, child });
  await expect(attempt(made).result).resolves.toEqual({ child: { early: true }, b: { b: 1 } });
  expect(made.ran).toEqual(["b"]);
});

it("repeats a run of more than ten calls in the order of their numbers", async () => {
  const calls = Array.from({ length: 12 }, (_, id): [string, { id: number }] => ["a", { id }]);
  const inTurn: Handler = async ({ call }) => {
    const out = [];
    for (const [alias, input] of calls) {
      out.push(await call(alias, input));
    }
    return { out };
  };
  for (const root of [inTurn, together(...calls)]) {
    const records = await recorded({ root });
    const out = calls.map((_, index) => ({ a: index + 1 }));
    expect(JSON.parse(records.at(-1)?.body ?? "")).toMatchObject({ output: { out } });
    for (let saved = 8; saved <= records.length; saved++) {
      const made: unknown[] = [];
      const answers = hostTool("t/a", ({ id }) => {
        made.push(id);
        return Promise.resolve({ a: Number(id) + 1 });
      });
      const positions = Array.from({ length: saved }, (_, position) => position);
      const again = { ...world({ root }), tools: [answers, ...(world({}).tools ?? []).slice(1)] };
      const { result, journal } = attempt(again, only(records, ...positions));
      expect(await ending(result)).toEqual({ out });
      // Each call has two positions after the root's two, of which the second is its result.
      const answered = Math.min(12, Math.floor((saved - 2) / 2));
      expect(made).toEqual(calls.slice(answered).map(([, { id }]) => id));
      expect(outline(journal.records)).toEqual(outline(records));
    }
  }
});
