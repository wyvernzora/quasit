import { expect, it } from "vitest";

import {
  type EvaluatedRun,
  type HostTool,
  inMemoryCatalog,
  journalProtocol,
  type JsonObject,
  ReplayError,
} from "@quasit/core";

import { attempt, ending, outline, type World } from "../support/journal.js";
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
    "1 open 0/0",
    "2 result 0/0 succeeded",
    "3 open 0/1",
    "4 open 0/2",
    "5 result 0/2 succeeded",
    "6 open 0/1/0",
    "7 result 0/1/0 succeeded",
    "8 close 0/1 succeeded",
    "9 close 0 succeeded",
  ]);
});

it("issues equal names in two attempts over an empty journal", async () => {
  const handlers = { root: mixed, child: (async ({ call }) => call("c", {})) satisfies Handler };
  const first = attempt(world(handlers));
  await first.result;
  const second = attempt(world(handlers));
  await second.result;
  expect(second.journal.issued).toEqual(first.journal.issued);
  expect(first.journal.issued).toHaveLength(10);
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
  const pinnedCall = { alias: "b", target: "t/b", mode: "live", input: { sent: 2, fixed: 1 } };
  const child = { alias: "child", target: "child", revision: "r-child", input: { x: 1 } };
  const whole = { target: "root", revision: "r-root", input: {} };
  const childOutcome = { status: "succeeded", output: { ran: "child" } };
  const rootOutcome = { status: "succeeded", output: { b: { b: 1 }, child: { ran: "child" } } };
  expect(journal.issued.map(name => JSON.parse(name) as unknown)).toEqual([
    step("0", "open", whole),
    step("0/0", "open", pinnedCall),
    step("0/0", "result", pinnedCall),
    step("0/1", "open", child),
    step("0/1", "close", { ...child, outcome: childOutcome }),
    step("0", "close", { ...whole, outcome: rootOutcome }),
  ]);
});

it("keeps two equal calls apart and makes only the one whose result was not saved", async () => {
  const root: Handler = async ({ call }) => ({ out: await Promise.all([call("a", {}), call("a", {})]) });
  const first = attempt(world({ root }));
  await expect(first.result).resolves.toEqual({ out: [{ a: 1 }, { a: 2 }] });
  // Both opens, then the first result.
  const second = world({ root });
  const { result, journal } = attempt(second, first.journal.records.slice(0, 4));
  await expect(result).resolves.toEqual({ out: [{ a: 1 }, { a: 1 }] });
  expect(second.ran).toEqual(["a"]);
  expect(new Set(journal.issued).size).toBe(6);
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
  expect(inputs).toEqual([{ x: 1 }, { x: 1 }, { x: 1 }, { x: 1 }]);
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
  // The root's open, and both steps of the call: a task that makes no call is closed at once.
  const { result, settled } = attempt(host(again), first.journal.records.slice(0, 3), run);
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
  expect(JSON.parse(journal.issued[1] ?? "")).toMatchObject({ kind: "open", subject: { target: "t/a", refusal } });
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
