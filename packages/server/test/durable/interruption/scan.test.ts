import { expect, it } from "vitest";

import { ReplayError } from "@quasit/core";

import { type StepNameForm, unansweredCalls } from "../../../src/durable/interruption/scan.js";

/** Names of a form of these tests' own. */
const form: StepNameForm = {
  discovery: "discovery/7",
  epoch: 7,
  protocol: 4,
  decode: name => {
    const [epoch, protocol, tag, path, digest, ...rest] = name.split(" ");
    return tag === undefined || path === undefined || digest === undefined || rest.length > 0
      ? undefined
      : { epoch: Number(epoch), protocol: Number(protocol), tag, path, digest };
  },
};

const discovery = [0, form.discovery] as const;
const step = (position: number, tag: string, path: string, digest = "digest") =>
  [position, `7 4 ${tag} ${path} ${digest}`] as const;
const leafOpen = (position: number, path: string, digest?: string) => step(position, "leaf-open", path, digest);
const leafResult = (position: number, path: string, digest?: string) => step(position, "leaf-result", path, digest);
const root = step(1, "task-open", "0");

/** A path of as many characters as one may have. */
const longest = `0${"/1".repeat(24_998)}/10`;

type Saved = readonly (readonly [number, string])[];
const scan = (...saved: Saved) => unansweredCalls(new Map(saved), form);

it.each<[string, Saved]>([
  ["nothing", []],
  ["the discovery alone", [discovery]],
  ["an open task", [discovery, root]],
  ["a task that was entered", [discovery, root, step(2, "task-enter", "0")]],
  ["an entry without anything beneath it that follows", [discovery, root, step(3, "task-enter", "0/0")]],
  ["an open task in an open task", [discovery, root, step(2, "task-open", "0/0")]],
  ["a task at the last position that the library holds", [discovery, root, step(2 ** 31 - 1, "task-open", "0/0")]],
  ["calls that are answered", [discovery, root, leafOpen(2, "0/0"), leafResult(3, "0/0")]],
  ["an answered call of the longest path", [discovery, root, leafOpen(2, longest), leafResult(3, longest)]],
  [
    "a task that ended after its answered calls",
    [discovery, root, leafOpen(2, "0/0", "a"), leafResult(3, "0/0", "a"), step(4, "task-close", "0", "b")],
  ],
])("a run that saved %s has no unanswered call", (_, saved) => {
  expect(scan(...saved)).toBeUndefined();
});

it.each(["live", "read-only", "mocked", "pinned", "refused"])("a %s call without a result is unanswered", digest => {
  const unanswered = { position: 2, path: "0/0", count: 1 };
  expect(scan(discovery, root, leafOpen(2, "0/0", digest))).toEqual(unanswered);
  // Also after its task has ended, which says nothing of the call.
  expect(scan(discovery, root, leafOpen(2, "0/0", digest), step(4, "task-close", "0"))).toEqual(unanswered);
});

it("the first of several unanswered calls is named, whatever is saved after it and in whatever order", () => {
  const saved = [
    ...[discovery, root, step(2, "task-open", "0/0"), leafOpen(3, "0/0/0", "a"), leafOpen(5, "0/0/1", "b")],
    ...[leafOpen(7, "0/1", "c"), leafResult(8, "0/1", "c")],
  ];
  const unanswered = { position: 3, path: "0/0/0", count: 2 };
  expect(scan(...saved)).toEqual(unanswered);
  expect(scan(...saved.toReversed())).toEqual(unanswered);
});

const notOurs = "The saved step 4 is not one of this server's";
const noDiscovery = "The saved steps do not begin with the run's discovery";
const unpaired = (what: string) => `The saved steps do not pair a call with its result at position ${what}`;

it.each<[string, Saved, string]>([
  ["a result of the longest path", [leafResult(5, longest)], unpaired(`5: leaf-result of ${longest}`)],
  ["a result right after the discovery", [leafResult(1, "0")], unpaired("1: leaf-result of 0")],
  ["a result without its open", [leafResult(5, "0/1")], unpaired("5: leaf-result of 0/1")],
  [
    "a result after a task's open",
    [step(4, "task-open", "0/1"), leafResult(5, "0/1")],
    unpaired("5: leaf-result of 0/1"),
  ],
  ["another step in a result's place", [leafOpen(4, "0/1"), leafOpen(5, "0/2")], unpaired("4: leaf-open of 0/1")],
  [
    "a task's close in a result's place",
    [leafOpen(4, "0/1"), step(5, "task-close", "0/1")],
    unpaired("4: leaf-open of 0/1"),
  ],
  [
    "a task's entry in a result's place",
    [leafOpen(4, "0/1"), step(5, "task-enter", "0/1")],
    unpaired("4: leaf-open of 0/1"),
  ],
  [
    "a result after a task's entry",
    [step(4, "task-enter", "0/1"), leafResult(5, "0/1")],
    unpaired("5: leaf-result of 0/1"),
  ],
  ["a result of another path", [leafOpen(4, "0/1"), leafResult(5, "0/2")], unpaired("4: leaf-open of 0/1")],
  ["a result of another digest", [leafOpen(4, "0/1", "a"), leafResult(5, "0/1", "b")], unpaired("4: leaf-open of 0/1")],
  ["a step of a newer epoch", [[4, "8 4 task-open 0/1 digest"]], notOurs],
  ["a step of an older epoch", [[4, "6 4 task-open 0/1 digest"]], notOurs],
  ["a step of a newer protocol", [[4, "7 5 task-open 0/1 digest"]], notOurs],
  ["a step of an older protocol", [[4, "7 3 task-open 0/1 digest"]], notOurs],
  ["an unknown tag", [step(4, "timer", "0/1")], notOurs],
  ["a tag that every object has", [step(4, "constructor", "0/1")], notOurs],
  ["a path over the longest", [step(4, "task-open", `${longest}0`)], notOurs],
  ["a path that is none", [step(4, "task-open", "0/01")], notOurs],
  ["an empty digest", [step(4, "task-open", "0/1", "")], notOurs],
  ["a name without the parts of one", [[4, "7 4 task-open"]], notOurs],
  ["a second discovery", [[4, form.discovery]], notOurs],
  [
    "a position too large to be exact",
    [step(2 ** 53, "task-open", "0/1")],
    "The saved step 9007199254740992 is not one of this server's",
  ],
  [
    "a position that the library cannot hold",
    [step(2 ** 31, "task-open", "0/1")],
    "The saved step 2147483648 is not one of this server's",
  ],
  ["a position below zero", [step(-4, "task-open", "0/1")], "The saved step -4 is not one of this server's"],
  ["a position that is not whole", [step(4.5, "task-open", "0/1")], "The saved step 4.5 is not one of this server's"],
])("%s is refused, though an earlier call is unanswered", (_, saved, reason) => {
  // A step at the root's position takes its place.
  const steps = [...new Map<number, string>([discovery, root, leafOpen(2, "0/0"), ...saved])];
  expect(() => scan(...steps)).toThrow(new ReplayError(reason));
  expect(() => scan(...steps.toReversed())).toThrow(ReplayError);
});

it("steps that do not begin with the discovery are refused", () => {
  expect(() => scan(root)).toThrow(new ReplayError(noDiscovery));
  expect(() => scan([0, "discovery/8"], root)).toThrow(new ReplayError(noDiscovery));
  expect(() => scan(leafOpen(0, "0"))).toThrow(new ReplayError(noDiscovery));
});
