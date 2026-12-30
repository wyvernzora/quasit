import { expect, test } from "vitest";

import { grantedToText, grantToControl, type Taker, takersOf } from "../../../src/task/grant-to-task/grant.js";
import { pickedText } from "../../../src/task/grant-tool/grant.js";
import { taskAt } from "../../support/fake-tasks.js";

const taker = (target: string, text: string | undefined): Taker => ({
  ...{ target, path: "tasks/" + target + "/task.yaml", text, published: text },
});
const plain = "driver: typescript\n";
const holds = "tools:\n    - alias: match\n      target: crm/match\nlimits: {}\n";
const flow = "tools: [{ alias: find, target: crm/find }]\n";
const refusal = "Make the grant to ops/flow in the text of its task.yaml, in the Code tab.";

test("each picked task's file gets the grant in its own text, its alias clear of those that file has", () => {
  const { label, title, additions } = grantToControl("rules/match", 2, {
    takers: [taker("ops/a", plain), taker("ops/b", holds)],
  });
  expect({ label, title }).toEqual({ label: "Grant 2 in draft", title: undefined });
  expect(additions).toEqual([
    {
      path: "tasks/ops/a/task.yaml",
      text: plain + "tools:\n  - alias: match\n    target: rules/match\n",
      published: plain,
    },
    {
      path: "tasks/ops/b/task.yaml",
      text: holds.replace("limits", "    - alias: match-2\n      target: rules/match\nlimits"),
      published: holds,
    },
  ]);
});

test("one picked file that takes no grant or was not read keeps every other from being written, and is named", () => {
  const ready = taker("ops/a", plain);
  const refused = { label: "Grant 2 in draft", title: refusal };
  expect(grantToControl("rules/match", 2, { takers: [ready, taker("ops/flow", flow)] })).toEqual(refused);
  expect(grantToControl("rules/match", 2, { takers: [taker("ops/flow", undefined), ready] })).toEqual(refused);
  expect(grantToControl("rules/match", 1, { takers: [ready] }).additions).toHaveLength(1);
});

test("files that could not be read keep the button off, with why, unless the draft has them all", () => {
  const error = "Failed to fetch";
  const read = { takers: [taker("ops/a", plain), taker("ops/b", undefined)], error };
  const title = "The files could not be read: Failed to fetch";
  expect(grantToControl("rules/match", 2, read)).toEqual({ label: "Grant 2 in draft", title });
  const { additions } = grantToControl("rules/match", 1, { takers: [taker("ops/a", plain)], error });
  expect(additions).toHaveLength(1);
});

test("the button is off while nothing is picked, and says so while the files are read", () => {
  expect(grantToControl("rules/match", 0, "reading")).toEqual({ label: "Grant in draft" });
  expect(grantToControl("rules/match", 0, { takers: [] })).toEqual({ label: "Grant in draft" });
  expect(grantToControl("rules/match", 1, "reading")).toEqual({ label: "Grant in draft", title: "Reading the files…" });
  expect(grantToControl("rules/match", 3, "reading").label).toBe("Grant 3 in draft");
});

test("a picked task's text is the draft's, else Published's, and none when the draft deletes it or neither has it", () => {
  const tasks = ["ops/a", "ops/b", "ops/c", "ops/d"].map(name => taskAt("tasks/" + name));
  const at = (name: string) => "tasks/" + name + "/task.yaml";
  const files = {
    drafted: new Map([
      [at("ops/b"), "drafted"],
      [at("ops/c"), null],
    ]),
    published: { [at("ops/a")]: "a", [at("ops/b")]: "b", [at("ops/c")]: "c" },
  };
  const picked = ["ops/c", "ops/b", "ops/a", "ops/d"].map(target => ({ target }));
  expect(takersOf(picked, tasks, files)).toEqual([
    { target: "ops/c", path: at("ops/c"), text: undefined, published: "c" },
    { target: "ops/b", path: at("ops/b"), text: "drafted", published: "b" },
    { target: "ops/a", path: at("ops/a"), text: "a", published: "a" },
    { target: "ops/d", path: at("ops/d"), text: undefined, published: undefined },
  ]);
});

test("the footer and the toast name those picked, and the toast says when the draft was started for them", () => {
  const picked = [
    { name: "triage", target: "ops/triage" },
    { name: "digest", target: "ops/digest" },
  ];
  expect(pickedText(picked)).toBe("2 selected: triage, digest");
  const both = "Granted match to triage, digest in the draft. They may call it once you publish.";
  expect(grantedToText("rules/match", picked, false)).toBe(both);
  expect(grantedToText("rules/match", picked, true)).toBe("Started a draft. " + both);
  const one = "Granted match to triage in the draft. They may call it once you publish.";
  expect(grantedToText("rules/match", picked.slice(0, 1), false)).toBe(one);
});
