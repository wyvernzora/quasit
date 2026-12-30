import { expect, it } from "vitest";

import {
  type EvaluatedRun,
  type HostTool,
  inMemoryCatalog,
  journalProtocol,
  type JournalStep,
  type JsonObject,
  limitsFor,
  ReplayError,
} from "@quasit/core";

import { openCall } from "../../dist/journal/open-call.js";
import { Replay } from "../../dist/journal/replay.js";
import { Turns } from "../../dist/journal/turns.js";
import { attempt, ending, hostTool, memoryJournal, outline, type World } from "../support/journal.js";
import { family, limited, recorded, together, world } from "../support/journal-world.js";
import { doubled } from "../support/nested.js";
import { type Handler, task } from "../support/test-run.js";

const mixed: Handler = async ({ call }) => {
  const [a, child, b] = await Promise.all([call("a", {}), call("child", {}), call("b", {})]);
  return { a, child, b };
};

it("gives a tool's call two positions when it is issued, and a task's its close when it ends", async () => {
  const { result, journal } = attempt(world({ root: mixed, child: async ({ call }) => call("c", {}) }));
  await expect(result).resolves.toEqual({ a: { a: 1 }, child: { c: 1 }, b: { b: 1 } });
  expect(outline(journal.records)).toEqual([
    "0 open 0",
    "1 enter 0",
    "2 open 0/0",
    "3 result 0/0 succeeded",
    "4 open 0/1",
    "5 open 0/2",
    "6 result 0/2 succeeded",
    "7 enter 0/1",
    "8 open 0/1/0",
    "9 result 0/1/0 succeeded",
    "10 close 0/1 succeeded",
    "11 close 0 succeeded",
  ]);
});

it("issues equal names in two attempts over an empty journal", async () => {
  const handlers = { root: mixed, child: (async ({ call }) => call("c", {})) satisfies Handler };
  const first = attempt(world(handlers));
  await first.result;
  const second = attempt(world(handlers));
  await second.result;
  expect(second.journal.issued).toEqual(first.journal.issued);
  expect(first.journal.issued).toHaveLength(12);
});

it("names a step by its alias, its target, a task's revision, the mode and the input after pins, and a close by its outcome too", async () => {
  const pinned = { alias: "b", target: "t/b", with: { fixed: 1 } };
  const revisions = [task("root", [pinned, { alias: "child", target: "child" }]), ...family.slice(1)];
  const root: Handler = async ({ call }) => ({ b: await call("b", { sent: 2 }), child: await call("child", { x: 1 }) });
  const made = world({ root });
  const [a, b, ...others] = made.tools ?? [];
  const input = { type: "object", properties: { fixed: { type: "integer" }, sent: { type: "integer" } } };
  const tools = [a, { ...b, contract: { ...b?.contract, input } }, ...others] as HostTool[];
  const { result, journal } = attempt({ ...made, revisions, tools }, [], { test: { live: ["t/b"] } });
  await result;
  const step = (path: string, kind: string, subject: object) => ({ protocol: journalProtocol, path, kind, subject });
  const pinnedCall = { alias: "b", target: "t/b", mode: "live", leaf: true, input: { sent: 2, fixed: 1 } };
  const child = { alias: "child", target: "child", revision: "r-child", input: { x: 1 } };
  const whole = { target: "root", revision: "r-root", input: {} };
  const childOutcome = { status: "succeeded", output: { ran: "child" } };
  const rootOutcome = { status: "succeeded", output: { b: { b: 1 }, child: { ran: "child" } } };
  expect(journal.issued.map(name => JSON.parse(name) as unknown)).toEqual([
    step("0", "open", whole),
    step("0", "enter", whole),
    step("0/0", "open", pinnedCall),
    step("0/0", "result", pinnedCall),
    step("0/1", "open", child),
    step("0/1", "enter", child),
    step("0/1", "close", { ...child, outcome: childOutcome }),
    step("0", "close", { ...whole, outcome: rootOutcome }),
  ]);
});

it("opens a call that has a result and a task under different names, though all else of them is equal", () => {
  const issued = [
    { task: task("same"), driver: undefined },
    { tool: hostTool("same", () => Promise.resolve({})), revision: "r-same" },
    { tool: { ...hostTool("same", () => Promise.resolve({})), readOnly: true }, revision: "r-same" },
  ].map(target => {
    const journal = memoryJournal();
    openCall(new Turns(new Replay(journal, undefined)), "0/0", target as never, { alias: "one", input: {} });
    return journal.issued;
  });
  const subject = { alias: "one", target: "same", revision: "r-same", input: {} };
  const step = (kind: string, subject: object) => ({ protocol: journalProtocol, path: "0/0", kind, subject });
  const leaf = [step("open", { ...subject, leaf: true }), step("result", { ...subject, leaf: true })];
  expect(issued.map(names => names.map(name => JSON.parse(name) as unknown))).toEqual([
    [step("open", subject)],
    leaf,
    leaf,
  ]);
});

it("says of each call whether it has a result by the positions that it took, however it was answered", async () => {
  const root: Handler = async ({ call }) => {
    for (const alias of ["a", "b", "c", "other", "child"]) {
      await call(alias, {}).catch(() => undefined);
    }
    // Over the limit of the task, and then over the number of calls.
    await call("child", { text: "x".repeat(30) }).catch(() => undefined);
    await call("a", {}).catch(() => undefined);
    await call("child", {}).catch(() => undefined);
    return {};
  };
  const test = { live: ["t/a"], answers: { "t/b": [{ output: {} }], other: [{ output: {} }] } };
  const host = { ...world({ root }), revisions, limits: limitsFor({ maxToolCalls: 6 }) };
  const { result, journal } = attempt(host, [], { test });
  await result;
  const steps = journal.issued.map(
    name => JSON.parse(name) as { kind: string; path: string; subject: JournalStep["subject"] },
  );
  const kinds = steps.map(({ kind, path, subject: { leaf, mode, refusal } }) =>
    [kind, path, mode, ...(refusal ? ["over a limit"] : []), ...(leaf ? ["leaf"] : [])].filter(Boolean).join(" "),
  );
  expect(kinds).toEqual([
    "open 0",
    "enter 0",
    ...["open 0/0 live leaf", "result 0/0 live leaf"],
    ...["open 0/1 mocked leaf", "result 0/1 mocked leaf"],
    ...["open 0/2 refused leaf", "result 0/2 refused leaf"],
    ...["open 0/3 mocked leaf", "result 0/3 mocked leaf"],
    ...["open 0/4", "enter 0/4", "close 0/4"],
    ...["open 0/5 over a limit", "close 0/5 over a limit"],
    ...["open 0/6 over a limit leaf", "result 0/6 over a limit leaf"],
    ...["open 0/7 over a limit", "close 0/7 over a limit"],
    "close 0",
  ]);
});

it("keeps two equal calls apart and makes only the one whose result was not saved", async () => {
  const root: Handler = async ({ call }) => ({ out: await Promise.all([call("a", {}), call("a", {})]) });
  const first = attempt(world({ root }));
  await expect(first.result).resolves.toEqual({ out: [{ a: 1 }, { a: 2 }] });
  // The root's open and entry, both steps of the first call, and the open of the second.
  const second = world({ root });
  const { result, journal } = attempt(second, first.journal.records.slice(0, 5));
  await expect(result).resolves.toEqual({ out: [{ a: 1 }, { a: 1 }] });
  expect(second.ran).toEqual(["a"]);
  expect(new Set(journal.issued).size).toBe(7);
});

it("stops when a task it reaches has another revision", async () => {
  const root: Handler = async ({ call }) => call("child", {});
  const first = attempt(world({ root }));
  await first.result;
  const revisions = family.map(one => (one.manifest.name === "child" ? { ...one, revision: "r-later" } : one));
  const { result, opened } = attempt({ ...world({ root }), tasks: inMemoryCatalog(revisions) }, first.journal.records);
  await expect(result).rejects.toThrow(ReplayError);
  expect(opened).toEqual(["root"]);
});

it("names a call's input as it was issued, whatever a task does to it, and tells a zero's signs apart", async () => {
  const change: Handler = (_invocation, input) => {
    input.x = 2;
    return Promise.resolve({});
  };
  const root: Handler = async (invocation, input) => {
    await invocation.call("child", { x: 1 });
    return change(invocation, input);
  };
  const { result, journal } = attempt(world({ root, child: change }), [], { input: { x: 1 } });
  await result;
  const inputs = journal.issued.map(name => (JSON.parse(name) as { subject: { input: unknown } }).subject.input);
  expect(inputs).toEqual(Array(6).fill({ x: 1 }));
  const records = await recorded({ root: together(["a", { zero: 0 }]) });
  const again = attempt(world({ root: together(["a", { zero: -0 }]) }), records);
  await expect(again.result).rejects.toThrow(ReplayError);
});

/** Sends `input` to `alias` whatever becomes of it, and then calls `b`. */
const sending =
  (alias: string, input: unknown): Handler =>
  async ({ call }) => {
    await call(alias, input as JsonObject).catch(() => undefined);
    return call("b", {});
  };

const small = { maxBytes: 20 };
const revisions = family.map(one => (one.manifest.name === "child" ? limited(one, small) : one));

/**
 * What a run ends with whose root is now `now`, and which tools it ran, where an earlier attempt was `before`. `host`
 * changes the world that they run in.
 */
async function diverging(before: Handler, now: Handler, host: (made: World) => World, run: Partial<EvaluatedRun> = {}) {
  const first = attempt(host(world({ root: before })), [], run);
  await first.result;
  const again = world({ root: now });
  // The root's open and entry, and both steps of the call: a task that makes no call is closed at once.
  const { result, settled } = attempt(host(again), first.journal.records.slice(0, 4), run);
  const end = await ending(result);
  await settled;
  return { isStopped: end instanceof ReplayError, ran: again.ran };
}

const repeatedWith = (alias: string, before: unknown, now: unknown) =>
  diverging(sending(alias, before), sending(alias, now), made => ({ ...made, revisions }));

it("tells the empty inputs of a call apart before anything later is made", async () => {
  const empty = [false, null, 0, -0, ""];
  for (const alias of ["a", "child"]) {
    for (const [index, before] of empty.entries()) {
      const now = empty[(index + 1) % empty.length];
      expect(await repeatedWith(alias, before, now)).toEqual({ isStopped: true, ran: [] });
      expect(await repeatedWith(alias, before, before)).toEqual({ isStopped: false, ran: ["b"] });
    }
  }
});

it("tells two refused inputs apart by what they cost, and only by that", async () => {
  const text = (letter: string, length: number) => ({ text: letter.repeat(length) });
  expect(await repeatedWith("child", text("x", 30), text("x", 31))).toEqual({ isStopped: true, ran: [] });
  expect(await repeatedWith("child", text("x", 30), text("y", 30))).toEqual({ isStopped: false, ran: ["b"] });
  // Neither is JSON, so neither was charged.
  expect(await repeatedWith("a", { x: new Date(0) }, { x: new Map() })).toEqual({ isStopped: false, ran: ["b"] });
});

it("names an input of more bytes than a number can count by the most that it can", async () => {
  const { result, journal } = attempt(world({ root: sending("a", doubled(60)) }));
  await expect(result).rejects.toMatchObject({ code: "limit" });
  const refusal = { error: "limit", message: "Exceeded maxBytes", chargedBytes: Number.MAX_SAFE_INTEGER };
  expect(JSON.parse(journal.issued[2] ?? "")).toMatchObject({ kind: "open", subject: { target: "t/a", refusal } });
});

const conflicting = { fixed: 1 };
const fixing = { type: "object", properties: { fixed: { type: "integer" } } };

/** Its root reaches one target by three bindings, one of which fixes a part of the input. */
const binding = (target: string) => (made: World) => ({
  ...made,
  revisions: [
    task("root", [
      { alias: "one", target },
      { alias: "two", target },
      { alias: "pinned", target, with: conflicting },
      { alias: "b", target: "t/b" },
    ]),
    task("child", [], fixing),
  ],
  tools: (made.tools ?? []).map(tool => ({ ...tool, contract: { ...tool.contract, input: fixing } })),
});
const answers = [{ output: {} }];
const plan = { live: ["t/b"], answers: { "t/a": answers, child: answers } };

it.each<[string, Handler, Handler]>([
  ["two bindings of one target", sending("one", {}), sending("two", {})],
  ["a call that a pin fits and one that sends the pin", sending("pinned", {}), sending("pinned", conflicting)],
])("tells %s apart before anything later is made", async (_, one, other) => {
  for (const host of [binding("t/a"), binding("child")]) {
    for (const run of [{}, { test: { live: ["t/*"] } }, { test: plan }]) {
      expect(await diverging(one, other, host, run)).toEqual({ isStopped: true, ran: [] });
      expect(await diverging(other, one, host, run)).toEqual({ isStopped: true, ran: [] });
      expect(await diverging(other, other, host, run)).toEqual({ isStopped: false, ran: ["b"] });
    }
  }
});
