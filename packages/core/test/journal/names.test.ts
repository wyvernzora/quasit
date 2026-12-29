import { expect, it } from "vitest";

import { type HostTool, inMemoryCatalog, journalProtocol, ReplayError } from "@quasit/core";

import { attempt, outline } from "../support/journal.js";
import { family, recorded, together, world } from "../support/journal-world.js";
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

it("names a step by its target, a task's revision, the mode and the input after pins, and a close by its outcome too", async () => {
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
  const pinnedCall = { target: "t/b", mode: "live", input: { sent: 2, fixed: 1 } };
  const child = { target: "child", revision: "r-child", input: { x: 1 } };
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
