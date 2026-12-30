import { expect, test } from "vitest";

import { removeControl, removedText } from "../../../src/task/may-call/control.js";
import type { Grant } from "../../../src/task/may-call/grants.js";

const grant: Grant = {
  alias: "save",
  node: { target: "kv/set", title: "kv/set", sub: "Writes, built in", icon: "cube" },
  name: "kv/set",
  line: "Writes, built in, as save",
  uncalled: false,
};
const none = { lines: new Map<string, number>(), never: new Set<string>() };
const called = { ...none, lines: new Map([["save", 6]]) };
const removal = { text: "driver: a\n" };
const refusal = { refusal: "In the text." };

test("a grant the code does not call can be removed, and its control says when it is never called", () => {
  const control = {
    label: "Remove the grant for kv/set",
    title: "Remove grant (goes into the draft)",
    text: "driver: a\n",
  };
  expect(removeControl(grant, none, removal)).toEqual(control);
  expect(removeControl(grant, { ...none, lines: new Map([["set", 6]]) }, removal)).toEqual(control);
  expect(removeControl({ ...grant, uncalled: true }, none, removal)).toEqual({
    ...control,
    label: "Remove the grant for kv/set, never called",
  });
  expect(removeControl({ ...grant, name: "kv/set as save" }, none, removal).label).toBe(
    "Remove the grant for kv/set as save",
  );
});

test("a grant the code calls cannot, and its control names the line, whatever the form of the file", () => {
  const control = {
    label: "Can’t remove kv/set: task.ts calls it on line 6",
    title: "task.ts calls it on line 6. Remove the call first.",
  };
  expect(removeControl(grant, called, removal)).toEqual(control);
  expect(removeControl(grant, called, refusal)).toEqual(control);
});

test("a grant that only an edit of the text takes out cannot, and its control says so", () => {
  const control = { label: "Can’t remove kv/set: it is removed in the text of task.yaml", title: "In the text." };
  expect(removeControl(grant, none, refusal)).toEqual(control);
  expect(removeControl(grant, "reading", refusal)).toEqual(control);
});

test("no grant can be removed while the check is being read", () => {
  expect(removeControl(grant, "reading", removal)).toEqual({
    label: "Can’t remove kv/set: the check is being read",
    title: "Reading the check…",
  });
});

test("the toast names the grant and the task, and says when the draft was started for it", () => {
  const removed = "Removed the grant for kv/set from triage in the draft. It applies when you publish.";
  expect(removedText("kv/set", "triage", false)).toBe(removed);
  expect(removedText("kv/set", "triage", true)).toBe("Started a draft. " + removed);
});
