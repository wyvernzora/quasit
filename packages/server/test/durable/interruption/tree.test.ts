import { expect, it } from "vitest";

import { ReplayError } from "@quasit/core";

import { Evidence } from "../../../dist/durable/interruption/evidence.js";
import { namedStep } from "../../../dist/durable/interruption/scan.js";
import { CallTree } from "../../../dist/durable/interruption/tree.js";

import { digestOf, nameOf } from "./saved.js";

interface Saved {
  readonly position: number;
  readonly name: string;
  readonly isRefused?: boolean;
  readonly isSuccess?: boolean;
}

const step =
  (tag: string) =>
  (position: number, path: string, subject = "a") =>
    ({ position, name: nameOf(tag, path, digestOf(subject)) }) satisfies Saved;
const open = step("open");
const enter = step("enter");
const close = step("close");
const call = step("call");
const result = step("result");
const ask = step("ask");
const answer = step("answer");
const refused = (saved: Saved): Saved => ({ ...saved, isRefused: true });
const successful = (saved: Saved): Saved => ({ ...saved, isSuccess: true });

const root = [open(1, "0"), enter(2, "0")];

/** The steps of a run in the order in which the library lists them. */
function treeOf(saved: readonly Saved[]) {
  const evidence = new Evidence();
  const tree = new CallTree(evidence);
  for (const { position, name, isRefused = false, isSuccess = false } of saved) {
    tree.add({ position, step: namedStep(position, name), isRefused, isSuccess });
  }
  tree.end();
  return { isClosed: tree.isClosed, hasGap: tree.hasGap, found: evidence.strongest() };
}

it.each<[string, Saved[]]>([
  ["a root without calls", [...root, successful(close(3, "0", "b"))]],
  ["a root that never entered", [open(1, "0"), close(2, "0")]],
  ["answered calls", [...root, call(3, "0/0", "a"), result(4, "0/0", "a"), close(5, "0")]],
  [
    "calls side by side, of which some have no number",
    [
      ...[...root, open(3, "0/0"), open(4, "0/2"), enter(5, "0/2"), enter(6, "0/0"), call(7, "0/0/0")],
      ...[result(8, "0/0/0"), close(9, "0/2"), close(10, "0/0"), close(11, "0")],
    ],
  ],
  ["answered requests", [...root, ask(3, "0/0"), answer(4, "0/0"), ask(5, "0/1"), answer(6, "0/1"), close(7, "0")]],
  ["a refused task", [...root, refused(open(3, "0/0")), close(4, "0/0"), close(5, "0")]],
])("a run with %s is complete", (_, saved) => {
  expect(treeOf(saved)).toMatchObject({ isClosed: true, hasGap: false });
});

const unanswered = (position: number, path: string, count = 1) => ({
  found: { reason: "unanswered_call", position, path, count },
});
const unfinished = (position: number, path: string, count = 1) => ({
  isClosed: false,
  found: { reason: "ambiguous_stop", position, path, count },
});

it.each<[string, Saved[], object]>([
  ["nothing after its discovery", [], unfinished(0, "0")],
  ["an open root", [open(1, "0")], unfinished(1, "0")],
  ["tasks in one another", [...root, open(3, "0/0"), enter(4, "0/0"), open(5, "0/0/0")], unfinished(1, "0", 3)],
  ["a task that ended", [...root, open(3, "0/0"), close(4, "0/0")], unfinished(1, "0")],
  ["a call at the end", [...root, call(3, "0/0")], unanswered(3, "0/0")],
  ["a request at the end", [...root, ask(3, "0/0")], unanswered(3, "0/0")],
  ["a refused call", [...root, refused(call(3, "0/0"))], unanswered(3, "0/0")],
  ["calls before later steps", [...root, call(3, "0/0"), call(5, "0/1"), open(7, "0/2")], unanswered(3, "0/0", 2)],
  ["a task after one that is missing", [...root, open(4, "0/1"), enter(6, "0/1")], unfinished(1, "0", 2)],
  [
    "a call before the root's end",
    [...root, call(3, "0/0"), close(5, "0")],
    { isClosed: true, ...unanswered(3, "0/0") },
  ],
])("what is left open of a run with %s is found", (_, saved, state) => {
  expect(treeOf(saved)).toMatchObject(state);
});

const entered = [...root, open(3, "0/0"), enter(4, "0/0")];
const misplaced = (what: string) => `The saved steps are not those of one run at position ${what}`;
const unpaired = (what: string) => `The saved steps do not pair a call with its result at position ${what}`;

it.each<[string, Saved[], string]>([
  ["a step in the place of another", [...root, open(2, "0/0")], misplaced("2: task-open of 0/0")],
  ["a root after the first position", [open(2, "0")], misplaced("2: task-open of 0")],
  ["another first step", [open(1, "0/0")], misplaced("1: task-open of 0/0")],
  ["a tool's call as the root", [call(1, "0")], misplaced("1: leaf-open of 0")],
  ["a call that was opened before", [...entered, open(5, "0/0")], misplaced("5: task-open of 0/0")],
  ["a call whose caller is not there", [...root, open(3, "0/0/0")], misplaced("3: task-open of 0/0/0")],
  ["a call of a task that did not enter", [open(1, "0"), open(2, "0/0")], misplaced("2: task-open of 0/0")],
  [
    "a call of a tool",
    [...root, call(3, "0/0"), result(4, "0/0"), open(5, "0/0/0")],
    misplaced("5: task-open of 0/0/0"),
  ],
  [
    "a call of a refused task",
    [...root, refused(open(3, "0/0")), open(5, "0/0/0")],
    misplaced("5: task-open of 0/0/0"),
  ],
  ["a call of a task that ended", [...entered, close(5, "0/0"), open(6, "0/0/0")], misplaced("6: task-open of 0/0/0")],
  ["an entry without its open", [...root, enter(3, "0/0")], misplaced("3: task-enter of 0/0")],
  ["an entry of another digest", [open(1, "0"), enter(2, "0", "b")], misplaced("2: task-enter of 0")],
  ["a second entry", [...entered, enter(5, "0/0")], misplaced("5: task-enter of 0/0")],
  [
    "the entry of a refused task",
    [...root, refused(open(3, "0/0")), enter(4, "0/0")],
    misplaced("4: task-enter of 0/0"),
  ],
  ["an end without its open", [...root, close(3, "0/0")], misplaced("3: task-close of 0/0")],
  ["a second end", [...entered, close(5, "0/0"), close(6, "0/0")], misplaced("6: task-close of 0/0")],
  ["an end before that of its call", [...entered, close(5, "0")], misplaced("5: task-close of 0")],
  ["anything after the root's end", [...root, close(3, "0"), open(9, "0/0")], misplaced("9: task-open of 0/0")],
  ["a result right after the discovery", [result(1, "0")], unpaired("1: leaf-result of 0")],
  ["a result without its open", [...root, result(5, "0/1")], unpaired("5: leaf-result of 0/1")],
  ["a result after a task's open", [...root, open(3, "0/0"), result(4, "0/0")], unpaired("4: leaf-result of 0/0")],
  ["another step in a result's place", [...root, call(3, "0/0"), call(4, "0/1")], unpaired("3: leaf-open of 0/0")],
  ["a call's result after a request", [...root, ask(3, "0/0"), result(4, "0/0")], unpaired("3: ask of 0/0")],
  ["an answer after a call", [...root, call(3, "0/0"), answer(4, "0/0")], unpaired("3: leaf-open of 0/0")],
  ["a result of another path", [...root, call(3, "0/0"), result(4, "0/1")], unpaired("3: leaf-open of 0/0")],
  ["a result of another digest", [...root, call(3, "0/0"), result(4, "0/0", "b")], unpaired("3: leaf-open of 0/0")],
])("%s is refused", (_, saved, reason) => {
  expect(() => treeOf(saved)).toThrow(new ReplayError(reason));
});

it.each<[string, Saved[], string]>([
  ["the root's open", [enter(2, "0"), call(3, "0/0"), result(4, "0/0")], "2: task-enter of 0"],
  ["the root's entry", [open(1, "0"), call(3, "0/0"), result(4, "0/0")], "3: leaf-open of 0/0"],
  ["a task's open", [...root, enter(4, "0/0"), call(5, "0/0/0"), result(6, "0/0/0")], "4: task-enter of 0/0"],
  ["a task's entry", [...root, open(3, "0/0"), call(5, "0/0/0"), result(6, "0/0/0")], "5: leaf-open of 0/0/0"],
  ["a successful task's entry", [...root, open(3, "0/0"), successful(close(5, "0/0"))], "5: task-close of 0/0"],
  ["a task that called", [...root, call(5, "0/0/0"), result(6, "0/0/0"), close(7, "0/0")], "5: leaf-open of 0/0/0"],
  ["the end of a called task", [...root, open(3, "0/0"), enter(4, "0/0"), close(6, "0")], "6: task-close of 0"],
])("a step that was saved without %s is refused", (_, saved, where) => {
  expect(() => treeOf(saved)).toThrow(new ReplayError(misplaced(where)));
});
