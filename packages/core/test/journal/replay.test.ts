import { setImmediate, setTimeout } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import { codes, type HostTool, QuasitError, ReplayError } from "@quasit/core";

import { attempt, attemptOn, beyond, ending, hostTool, memoryJournal, only, outline } from "../support/journal.js";
import { family, limited, recorded, together, world } from "../support/journal-world.js";
import type { Handler } from "../support/test-run.js";

const inTurn: Handler = async ({ call }) => ({ a: await call("a", {}), b: await call("b", {}) });

it("answers what an earlier attempt saved and makes only the rest", async () => {
  const records = await recorded({ root: inTurn });
  for (let saved = 0; saved <= records.length; saved++) {
    const again = world({ root: inTurn });
    const { result, journal } = attempt(again, records.slice(0, saved));
    await expect(result).resolves.toEqual({ a: { a: 1 }, b: { b: 1 } });
    // The records are: open 0, enter 0, open a, result a, open b, result b, close 0.
    expect(again.ran).toEqual([...(saved < 4 ? ["a"] : []), ...(saved < 6 ? ["b"] : [])]);
    expect(outline(journal.records)).toEqual(outline(records));
  }
});

it("stops when the task ends otherwise than its saved close says", async () => {
  const records = await recorded({ root: inTurn });
  const changed: Handler = async (invocation, input) => ({ ...(await inTurn(invocation, input)), more: true });
  await expect(attempt(world({ root: changed }), records).result).rejects.toThrow(ReplayError);
});

it("stops also a task that catches the difference, and makes none of its later calls", async () => {
  const records = await recorded({ root: async ({ call }) => call("a", { id: 1 }) });
  const caught = vi.fn();
  const root: Handler = async ({ call }) => {
    await call("a", { id: 2 }).catch(caught);
    await call("b", {}).catch(caught);
    return { fine: true };
  };
  const again = world({ root });
  const { result, settled, journal, signals } = attempt(again, records.slice(0, 3));
  await expect(result).rejects.toThrow(ReplayError);
  await settled;
  expect(caught.mock.calls).toEqual([
    [expect.objectContaining({ code: codes.cancelled })],
    [expect.objectContaining({ code: codes.tool })],
  ]);
  expect(again.ran).toEqual([]);
  expect(journal.records).toHaveLength(3);
  expect(signals[0]?.aborted).toBe(true);
});

it("stops when the task returns before it issued all that is saved", async () => {
  const records = await recorded({ root: inTurn });
  const root: Handler = async ({ call }) => ({ a: await call("a", {}) });
  // The close comes where the open of `b` is saved, and then where nothing is, with the result of `b` beyond it.
  for (const saved of [only(records, 0, 1, 2, 3, 4), only(records, 0, 1, 2, 3, 5)]) {
    const { result, settled, journal } = attempt(world({ root }), saved);
    await expect(result).rejects.toThrow(ReplayError);
    await settled;
    expect(journal.records).toHaveLength(saved.length);
  }
});

it("stops when a call behind a missing result differs, before it makes any", async () => {
  const batch = (id: number) => together(["a", {}], ["b", {}], ["c", { id }]);
  const records = await recorded({ root: batch(1) });
  expect(outline(records)[6]).toBe("6 open 0/2");
  const again = world({ root: batch(2) });
  const { result, settled } = attempt(again, only(records, 0, 1, 2, 3, 4, 6));
  await expect(result).rejects.toThrow("at position 6: open of 0/2");
  await settled;
  expect(again.ran).toEqual([]);
});

it("stops when something is saved beyond a root close that matches", async () => {
  const records = await recorded({ root: inTurn });
  await expect(attempt(world({ root: inTurn }), [...records, beyond(records.length)]).result).rejects.toThrow(
    ReplayError,
  );
});

it("rejects at once when it stops, and is settled only when its tools are", async () => {
  const running = Promise.withResolvers<undefined>();
  const finish = Promise.withResolvers<Awaited<ReturnType<HostTool["execute"]>>>();
  const lost = new Error("connection lost");
  const lose = Promise.withResolvers<never>();
  const memory = memoryJournal();
  const journal: typeof memory = {
    ...memory,
    // The open of the second call is lost while the first one runs.
    record: (position, ...rest) => (position === 4 ? lose.promise : memory.record(position, ...rest)),
  };
  let toolSignal: AbortSignal | undefined;
  const slow = hostTool("t/a", (_input, signal) => {
    toolSignal = signal;
    running.resolve(undefined);
    return finish.promise;
  });
  const base = world({ root: async ({ call }) => ({ out: await Promise.all([call("a", {}), call("b", {})]) }) });
  const { result, settled } = attemptOn({ ...base, tools: [slow, ...(base.tools ?? []).slice(1)] }, journal);
  const isSettled = vi.fn();
  void settled.then(isSettled);
  await Promise.race([running.promise, result]);
  lose.reject(lost);
  await expect(result).rejects.toBe(lost);
  expect(toolSignal?.aborted).toBe(true);
  await setImmediate();
  await setImmediate();
  expect(isSettled).not.toHaveBeenCalled();
  finish.resolve({ late: true });
  await settled;
  expect(base.ran).toEqual([]);
  // Neither the call that was cut off nor anything after it is recorded.
  expect(outline(memory.records)).toEqual(["0 open 0", "1 enter 0", "2 open 0/0"]);
});

it("rejects with what the journal itself fails with, whatever the task makes of it", async () => {
  const root: Handler = async ({ call }) => {
    await call("a", {}).catch(() => undefined);
    return { fine: true };
  };
  const lost = new Error("connection lost");
  const fail = () => {
    throw lost;
  };
  for (const broken of [{ name: fail }, { record: fail }, { record: () => Promise.reject(lost) }]) {
    const journal = { ...memoryJournal(), ...broken };
    const again = world({ root });
    await expect(attemptOn(again, journal).result).rejects.toBe(lost);
    expect(again.ran).toEqual([]);
  }
  const memory = memoryJournal();
  const failing: typeof memory = {
    ...memory,
    // As when the tool ran and its result could not be stored.
    async record(position, name, step, write) {
      const body = await memory.record(position, name, step, write);
      return position === 3 ? fail() : body;
    },
  };
  await expect(attemptOn(world({ root }), failing).result).rejects.toBe(lost);
});

it.each(["0", "0/0"])("rejects with what naming the close of %s fails with, recorded or compared", async path => {
  const handlers: Record<string, Handler> = {
    root: async ({ call }) => ({ caught: await call("child", {}).catch(() => true) }),
  };
  const broken = new Error("the journal is broken");
  for (const saved of [[], await recorded(handlers)]) {
    const memory = memoryJournal(saved);
    const name: typeof memory.name = step => {
      if (step.kind === "close" && step.path === path) {
        throw broken;
      }
      return memory.name(step);
    };
    await expect(attemptOn(world(handlers), { ...memory, name }).result).rejects.toBe(broken);
  }
});

it("records nothing of a call that the host's signal cuts off, so a repeated evaluation makes it", async () => {
  const shutdown = new AbortController();
  const root: Handler = async ({ call }) => ({ a: await call("a", {}).catch(() => ({ caught: true })) });
  const cut = hostTool("t/a", async (_input, signal) => {
    shutdown.abort();
    signal.throwIfAborted();
    return Promise.resolve({});
  });
  const first = world({ root });
  const { result, settled, journal } = attempt({ ...first, tools: [cut, ...(first.tools ?? []).slice(1)] }, [], {
    signal: shutdown.signal,
  });
  await expect(result).rejects.toMatchObject({ code: codes.cancelled });
  await expect(result).rejects.toBeInstanceOf(QuasitError);
  await settled;
  expect(outline(journal.records)).toEqual(["0 open 0", "1 enter 0", "2 open 0/0"]);
  const again = world({ root });
  await expect(attempt(again, journal.records).result).resolves.toEqual({ a: { a: 1 } });
  expect(again.ran).toEqual(["a"]);
  const { result: refused, journal: untouched } = attempt(again, [], { signal: shutdown.signal });
  await expect(refused).rejects.toMatchObject({ code: codes.cancelled });
  expect(untouched.issued).toEqual([]);
});

it("stops when only the name of a saved result differs", async () => {
  const handlers = { root: together(["a", {}]) };
  const records = await recorded(handlers);
  const renamed = records.slice(0, 4).map(one => (one.position === 3 ? { ...one, name: one.name + " " } : one));
  const again = world(handlers);
  const { result, journal } = attempt(again, renamed);
  expect(await ending(result)).toBeInstanceOf(ReplayError);
  expect(again.ran).toEqual([]);
  expect(journal.records).toHaveLength(4);
});

it("disposes of the task before it is settled, whatever stopped it while a call waited", async () => {
  const handlers = { root: together(["a", {}], ["b", {}]) };
  const host = new AbortController();
  const lost = new Error("connection lost");
  const memory = memoryJournal();
  const losing: typeof memory = {
    ...memory,
    record: (position, ...rest) => (position === 3 ? Promise.reject(lost) : memory.record(position, ...rest)),
  };
  const aborting = hostTool("t/a", () => {
    host.abort();
    return Promise.reject(new Error("aborted"));
  });
  const changed = await recorded({ root: together(["a", { id: 1 }], ["b", {}]) });
  const made = world(handlers);
  const attempts = [
    attempt({ ...made, tools: [aborting, ...(made.tools ?? []).slice(1)] }, [], { signal: host.signal }),
    attempt(world(handlers), only(changed, 0, 1, 2)),
    attemptOn(world(handlers), losing),
  ];
  for (const { result, settled, disposed } of attempts) {
    expect(await ending(result)).toBeInstanceOf(Error);
    expect(await ending(settled)).toBeUndefined();
    expect(disposed).toEqual(["root"]);
  }
});

it("rejects with a difference or the journal's own error at the root's close, also past the root's deadline", async () => {
  const records = await recorded({});
  const root: Handler = () => setTimeout(80, { ran: "root" });
  const revisions = family.map(one => limited(one, { timeoutMs: 40 }));
  const lost = new Error("connection lost");
  const memory = memoryJournal();
  const losing: typeof memory = {
    ...memory,
    // By its kind and not its position, which depends on whether the root's time ran out before its entry.
    record: (position, name, step, write) =>
      // In a later turn, as a real journal does, so that a close which nothing waits for is found out.
      step.kind === "close"
        ? setImmediate().then(() => Promise.reject(lost))
        : memory.record(position, name, step, write),
  };
  await expect(attempt({ ...world({ root }), revisions }, records).result).rejects.toThrow(ReplayError);
  await expect(attemptOn({ ...world({ root }), revisions }, losing).result).rejects.toBe(lost);
});
