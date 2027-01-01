import { expect, test } from "vitest";

import { grantControl, needsNamespace, newGrants } from "../../../src/task/grant-tool/grant.js";

const aliases = (targets: string[], held: string[] = []) =>
  newGrants(
    targets.map(target => ({ target })),
    held,
    "triage",
  ).map(({ alias }) => alias);

test("an alias is the target's last segment in an alias's characters, no longer than one may be", () => {
  expect(aliases(["support/rules/match", "top", "crm/find.all.v2", "crm/Set_one-2"])).toEqual([
    ...["match", "top", "find-all-v2", "Set_one-2"],
  ]);
  expect(aliases(["crm/" + "a".repeat(70)])).toEqual(["a".repeat(64)]);
});

test("an alias that the task has, another pick got or a prompt task's answer takes gets the next free number", () => {
  expect(aliases(["crm/find"], ["find", "find-3"])).toEqual(["find-2"]);
  expect(aliases(["crm/find"], ["find", "find-2"])).toEqual(["find-3"]);
  expect(aliases(["crm/find", "mail/find", "zendesk/find"])).toEqual(["find", "find-2", "find-3"]);
  expect(aliases(["crm/submit_response"])).toEqual(["submit_response-2"]);
  const long = "a".repeat(64);
  expect(aliases(["crm/" + long], [long])).toEqual(["a".repeat(62) + "-2"]);
});

const get = { target: "kv/get", name: "kv/get", namespaced: true } as const;
const find = { target: "crm/find", name: "crm/find" };

test("a tool that needs a namespace gets it pinned, and no other does", () => {
  expect(newGrants([get, find], [], "triage")).toEqual([
    { alias: "get", target: "kv/get", with: { namespace: "triage" } },
    { alias: "find", target: "crm/find" },
  ]);
  expect(needsNamespace([find, get])).toBe(true);
  expect(needsNamespace([find])).toBe(false);
});

const source = "driver: a\ntools:\n  - { alias: get, target: kv/list }\n";
const added = "  - alias: get-2\n    target: kv/get\n    with:\n      namespace: triage\n";

test("the button grants what was picked in one text of the file, and counts it when it is more than one", () => {
  expect(grantControl([get], " triage ", source)).toEqual({ label: "Grant in draft", text: source + added });
  expect(grantControl([get, find], "triage", source)).toEqual({
    label: "Grant 2 in draft",
    text: source + added + "  - alias: find\n    target: crm/find\n",
  });
});
