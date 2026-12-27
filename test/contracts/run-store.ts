import { expect, it } from "vitest";

import { codes, type RunEvent, type RunStore } from "@quasit/core";

const header = { runId: "run-1", task: "example", startedAt: 10 };
const end = { at: 12, type: "ended", status: "succeeded" } satisfies RunEvent;
const sha1 = "0123456789abcdef0123456789abcdef01234567";
const sha256 = "89abcdef".repeat(8);

async function listed(store: RunStore) {
  const summaries = [];
  for await (const summary of store.list()) summaries.push(summary);
  return summaries;
}

/** Supply a fresh store per test. Adapters may use Vitest cleanup hooks for temporary resources. */
export function runStoreContract(setup: () => RunStore | Promise<RunStore>) {
  it("creates once, rejects unknown writes and keeps completed runs sealed", async () => {
    const store = await setup();
    expect(await store.read(header.runId)).toBeUndefined();
    await expect(store.append(header.runId, end)).rejects.toThrow();
    const created = await Promise.allSettled([store.create(header), store.create(header)]);
    expect(created.filter(result => result.status === "fulfilled")).toHaveLength(1);
    await store.append(header.runId, end);
    await expect(store.append(header.runId, end)).rejects.toThrow();
    await expect(store.create(header)).rejects.toThrow();
    expect(await store.read(header.runId)).toMatchObject({ ...header, events: [end], status: "succeeded" });
  });

  it("orders concurrent writes and detaches nested values on both write and read", async () => {
    const store = await setup();
    await store.create(header);
    const data = { value: [1] };
    const start: RunEvent = {
      type: "started",
      at: 11,
      position: 0,
      invocationId: "root",
      name: header.task,
      driver: "test",
      input: { value: data },
    };
    const finish: RunEvent = {
      type: "finished",
      at: 11,
      invocationId: "root",
      status: "succeeded",
      output: { value: null },
    };
    const expected = structuredClone([start, finish, end]);
    const writes = [start, finish, end].map(event => store.append(header.runId, event));
    data.value.push(2);
    await Promise.all(writes);
    const trace = await store.read(header.runId);
    expect(trace?.events).toEqual(expected);
    const event = trace?.events[0];
    if (event?.type === "started") Reflect.set(event, "input", { redacted: true });
    expect((await store.read(header.runId))?.events).toEqual(expected);
  });

  it("lists run summaries separately from trace payloads", async () => {
    const store = await setup();
    const next = { ...header, runId: "run-2" };
    await store.create(header);
    // A previous trace also satisfies RunHeader. Never copy its payloads into a new summary.
    const previous = { ...next, events: [{ input: { value: "private" } }], incompleteTail: true };
    await store.create(previous);
    await store.append(header.runId, { ...end, status: "failed" });
    const summaries = [];
    for await (const summary of store.list()) summaries.push(summary);
    expect(summaries).toHaveLength(2);
    expect(summaries).toContainEqual({ ...header, status: "failed", endedAt: end.at });
    expect(summaries).toContainEqual({ ...next, status: "running" });
    expect(await store.read(next.runId)).toEqual({ ...next, status: "running", events: [] });
  });

  it("marks unfinished runs interrupted once, seals them and leaves ended runs alone", async () => {
    const store = await setup();
    const open = { ...header, runId: "run-2" };
    const retry = { type: "retry", at: 11, invocationId: "root", reason: "provider" } satisfies RunEvent;
    await store.create(header);
    await store.append(header.runId, end);
    await store.create(open);
    await store.append(open.runId, retry);
    expect(await store.interruptUnfinished()).toEqual([{ ...open, status: "interrupted" }]);
    expect(await store.read(open.runId)).toEqual({ ...open, status: "interrupted", events: [retry] });
    const summaries = [];
    for await (const summary of store.list()) summaries.push(summary);
    expect(summaries).toHaveLength(2);
    expect(summaries).toContainEqual({ ...open, status: "interrupted" });
    expect(summaries).toContainEqual({ ...header, status: "succeeded", endedAt: end.at });
    await expect(store.append(open.runId, end)).rejects.toThrow();
    expect(await store.read(open.runId)).toEqual({ ...open, status: "interrupted", events: [retry] });
    expect(await store.interruptUnfinished()).toEqual([]);
    const later = { ...header, runId: "run-3" };
    await store.create(later);
    expect(await store.read(later.runId)).toMatchObject({ status: "running" });
    expect(await store.interruptUnfinished()).toEqual([{ ...later, status: "interrupted" }]);
  });

  it("records when each ended run ended, and gives a running or interrupted run no endedAt key", async () => {
    const store = await setup();
    const ended = (["succeeded", "failed", "cancelled"] as const).map((status, index) => ({
      run: { ...header, runId: `run-${status}` },
      event: { type: "ended", at: 20 + index, status } satisfies RunEvent,
    }));
    const open = { ...header, runId: "run-open" };
    const cut = { ...header, runId: "run-cut" };
    // An event before the end, whose time is not the end's.
    const retry = { type: "retry", at: 15, invocationId: "root", reason: "provider" } satisfies RunEvent;
    for (const { run, event } of ended) {
      await store.create(run);
      await store.append(run.runId, retry);
      await store.append(run.runId, event);
    }
    await store.create(cut);
    await store.append(cut.runId, retry);
    expect(await store.interruptUnfinished()).toEqual([{ ...cut, status: "interrupted" }]);
    await store.create(open);
    await store.append(open.runId, retry);
    const summaries = await listed(store);
    for (const { run, event } of ended) {
      const summary = { ...run, status: event.status, endedAt: event.at };
      expect(summaries).toContainEqual(summary);
      expect(await store.read(run.runId)).toMatchObject(summary);
    }
    // Equality ignores a key whose value is undefined, so look at the keys.
    const unended = [...summaries, await store.read(open.runId), await store.read(cut.runId)].filter(
      run => run?.runId === open.runId || run?.runId === cut.runId,
    );
    expect(unended).toHaveLength(4);
    for (const run of unended) expect(Object.keys(run ?? {})).not.toContain("endedAt");
  });

  it("reads back payload strings, keys and numbers exactly as written", async () => {
    const store = await setup();
    await store.create(header);
    const value = {
      zeta: "nul \u0000 lone \ud800 text é 日本 🙂",
      ["__proto__"]: { polluted: true },
      alpha: [[1, [2, { b: 1, a: 2 }]], { nested: { deeper: [] } }],
      numbers: [1e21, -0, 0.1, 1.0, -1.5e-7, Number.MAX_SAFE_INTEGER],
    };
    const event: RunEvent = { type: "started", at: 11, position: 0, invocationId: "root", name: "t", driver: "test" };
    const written = { ...event, input: { value } };
    await store.append(header.runId, written);
    const events = (await store.read(header.runId))?.events;
    // JSON has no negative zero: JSON.stringify writes -0 as 0, so compare in JSON terms, key order included.
    const json = (data: unknown) => JSON.parse(JSON.stringify(data)) as unknown;
    expect(json(events)).toEqual(json([written]));
    expect(JSON.stringify(events)).toBe(JSON.stringify([written]));
  });

  it("reads back a failed call with the error its tool reported", async () => {
    const store = await setup();
    await store.create(header);
    const failed: RunEvent = {
      type: "finished",
      at: 11,
      invocationId: "tool",
      status: "failed",
      error: "tool",
      errorText: "Ticket 7 is closed. \u0000 é 🙂",
    };
    await store.append(header.runId, failed);
    expect((await store.read(header.runId))?.events).toEqual([failed]);
  });

  it("returns every unfinished run from one call", async () => {
    const store = await setup();
    const runs = ["run-a", "run-b", "run-c"].map(runId => ({ ...header, runId }));
    for (const run of runs) await store.create(run);
    const marked = await store.interruptUnfinished();
    expect(marked).toHaveLength(runs.length);
    for (const run of runs) expect(marked).toContainEqual({ ...run, status: "interrupted" });
  });

  it("keeps a run's commit through its end and an interruption, and gives a run without one no commit key", async () => {
    const store = await setup();
    const ended = { ...header, commit: sha1 };
    const open = { ...header, runId: "run-2", commit: sha256 };
    const plain = { ...header, runId: "run-3" };
    for (const run of [ended, open, plain]) await store.create(run);
    expect(await listed(store)).toEqual(
      expect.arrayContaining([ended, open, plain].map(run => ({ ...run, status: "running" }))),
    );
    await store.append(ended.runId, end);
    const marked = await store.interruptUnfinished();
    expect(marked).toHaveLength(2);
    expect(marked).toContainEqual({ ...open, status: "interrupted" });
    expect(await store.read(ended.runId)).toEqual({ ...ended, status: "succeeded", endedAt: end.at, events: [end] });
    expect(await store.read(open.runId)).toEqual({ ...open, status: "interrupted", events: [] });
    const summaries = await listed(store);
    expect(summaries).toContainEqual({ ...ended, status: "succeeded", endedAt: end.at });
    expect(summaries).toContainEqual({ ...open, status: "interrupted" });
    // Equality ignores a key whose value is undefined, so look at the keys and the JSON text.
    const unpinned = [marked, summaries, [await store.read(plain.runId)]].flat().filter(run => run?.runId === "run-3");
    expect(unpinned).toHaveLength(3);
    for (const run of unpinned) {
      expect(Object.keys(run ?? {})).not.toContain("commit");
      expect(JSON.stringify(run)).not.toContain("commit");
    }
  });

  it("keeps a test run's mark through its end and an interruption, and gives any other run no test key", async () => {
    const store = await setup();
    const ended = { ...header, test: true as const };
    const open = { ...header, runId: "run-2", test: true as const };
    const plain = { ...header, runId: "run-3" };
    for (const run of [ended, open, plain]) await store.create(run);
    await store.append(ended.runId, end);
    expect(await store.interruptUnfinished()).toContainEqual({ ...open, status: "interrupted" });
    expect(await store.read(ended.runId)).toEqual({ ...ended, status: "succeeded", endedAt: end.at, events: [end] });
    const summaries = await listed(store);
    expect(summaries).toContainEqual({ ...ended, status: "succeeded", endedAt: end.at });
    expect(summaries).toContainEqual({ ...open, status: "interrupted" });
    // Equality ignores a key whose value is undefined, so look at the keys.
    const others = [...summaries, await store.read(plain.runId)].filter(run => run?.runId === plain.runId);
    expect(others).toHaveLength(2);
    for (const run of others) expect(Object.keys(run ?? {})).not.toContain("test");
  });

  it("keeps a run's overlay digest through its end and an interruption, and gives any other run no digest key", async () => {
    const store = await setup();
    const ended = { ...header, overlayDigest: sha256 };
    const open = { ...header, runId: "run-2", overlayDigest: sha256.replaceAll("8", "0") };
    const plain = { ...header, runId: "run-3" };
    for (const run of [ended, open, plain]) await store.create(run);
    await store.append(ended.runId, end);
    expect(await store.interruptUnfinished()).toContainEqual({ ...open, status: "interrupted" });
    expect(await store.read(ended.runId)).toEqual({ ...ended, status: "succeeded", endedAt: end.at, events: [end] });
    const summaries = await listed(store);
    expect(summaries).toContainEqual({ ...ended, status: "succeeded", endedAt: end.at });
    expect(summaries).toContainEqual({ ...open, status: "interrupted" });
    // Equality ignores a key whose value is undefined, so look at the keys.
    const others = [...summaries, await store.read(plain.runId)].filter(run => run?.runId === plain.runId);
    expect(others).toHaveLength(2);
    for (const run of others) expect(Object.keys(run ?? {})).not.toContain("overlayDigest");
  });

  it("keeps a run's workflow through its end and an interruption, and gives any other run no workflow key", async () => {
    const store = await setup();
    const workflow = { id: "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11", name: "tickets-quick" };
    const ended = { ...header, workflow };
    const open = { ...header, runId: "run-2", workflow: { ...workflow, name: "tickets-backlog" } };
    const plain = { ...header, runId: "run-3" };
    for (const run of [ended, open, plain]) await store.create(run);
    await store.append(ended.runId, end);
    expect(await store.interruptUnfinished()).toContainEqual({ ...open, status: "interrupted" });
    expect(await store.read(ended.runId)).toEqual({ ...ended, status: "succeeded", endedAt: end.at, events: [end] });
    const summaries = await listed(store);
    expect(summaries).toContainEqual({ ...ended, status: "succeeded", endedAt: end.at });
    expect(summaries).toContainEqual({ ...open, status: "interrupted" });
    const others = [...summaries, await store.read(plain.runId)].filter(run => run?.runId === plain.runId);
    expect(others).toHaveLength(2);
    for (const run of others) expect(Object.keys(run ?? {})).not.toContain("workflow");
  });

  it("keeps a run's origin and failed run through its end and an interruption, and gives any other run neither key", async () => {
    const store = await setup();
    const ended = { ...header, origin: "failure" as const, failedRun: "run-0" };
    const open = { ...header, runId: "run-2", origin: "trigger" as const };
    const plain = { ...header, runId: "run-3" };
    for (const run of [ended, open, plain]) await store.create(run);
    await store.append(ended.runId, end);
    expect(await store.interruptUnfinished()).toContainEqual({ ...open, status: "interrupted" });
    expect(await store.read(ended.runId)).toEqual({ ...ended, status: "succeeded", endedAt: end.at, events: [end] });
    const summaries = await listed(store);
    expect(summaries).toContainEqual({ ...ended, status: "succeeded", endedAt: end.at });
    expect(summaries).toContainEqual({ ...open, status: "interrupted" });
    const others = [...summaries, await store.read(plain.runId), await store.read(open.runId)].filter(
      run => run?.runId !== ended.runId,
    );
    expect(others).toHaveLength(4);
    for (const run of others) expect(Object.keys(run ?? {})).not.toContain("failedRun");
    for (const run of others.filter(run => run?.runId === plain.runId))
      expect(Object.keys(run ?? {})).not.toContain("origin");
  });

  it("hands out a copy of an interrupted run's workflow, so changing it changes no stored run", async () => {
    const store = await setup();
    const open = { ...header, workflow: { id: "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11", name: "tickets-quick" } };
    await store.create(open);
    const [marked] = await store.interruptUnfinished();
    if (marked?.workflow) (marked.workflow as { name: string }).name = "changed";
    expect(marked?.workflow?.name).toBe("changed");
    expect(await store.read(open.runId)).toMatchObject({ workflow: open.workflow });
    expect(await listed(store)).toContainEqual({ ...open, status: "interrupted" });
  });

  it.each([
    ["uppercase", sha256.toUpperCase()],
    ["of a SHA-1 length", sha1],
    ["too long", sha256 + "0"],
    ["not hexadecimal", sha256.slice(1) + "g"],
    ["followed by a newline", sha256 + "\n"],
    ["empty", ""],
    ["null", null],
    ["a String object holding a valid one", new String(sha256)],
  ])("rejects an overlay digest that is %s and creates nothing", async (_, overlayDigest) => {
    const store = await setup();
    await expect(store.create({ ...header, overlayDigest: overlayDigest as string })).rejects.toMatchObject({
      code: codes.invalid,
    });
    expect(await listed(store)).toEqual([]);
  });

  it("stores the commit it checked, reading the header once", async () => {
    const store = await setup();
    const reads = [sha1];
    const run = {
      ...header,
      get commit() {
        return reads.shift() ?? "not an object name";
      },
    };
    await store.create(run);
    expect(await store.read(header.runId)).toEqual({ ...header, commit: sha1, status: "running", events: [] });
  });

  it.each([
    ["uppercase", sha1.toUpperCase()],
    ["too short", sha1.slice(1)],
    ["between the two lengths", sha1 + "0"],
    ["too long", sha256 + "0"],
    ["not hexadecimal", sha1.slice(1) + "g"],
    ["followed by a newline", sha1 + "\n"],
    ["empty", ""],
    ["null", null],
    ["a number", 1],
    ["an array holding a valid one", [sha1]],
    ["a String object holding a valid one", new String(sha1)],
  ])("rejects a commit that is %s and creates nothing", async (_, commit) => {
    const store = await setup();
    await expect(store.create({ ...header, commit: commit as string })).rejects.toMatchObject({ code: codes.invalid });
    expect(await store.read(header.runId)).toBeUndefined();
    expect(await listed(store)).toEqual([]);
  });
}
