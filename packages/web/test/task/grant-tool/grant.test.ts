import { expect, test } from "vitest";

import {
  grantControl,
  grantedText,
  needsNamespace,
  newGrants,
  pickedText,
} from "../../../src/task/grant-tool/grant.js";
import { shortName } from "../../../src/tasks/sets.js";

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

test("the button is off while nothing is picked, or a namespace is needed that the server does not take", () => {
  expect(grantControl([], "triage", source)).toEqual({ label: "Grant in draft" });
  const title = "A namespace has up to 64 lower-case letters, digits and dashes, and starts with a letter or a digit.";
  for (const namespace of [" ", "Send_mail"]) {
    expect(grantControl([get, find], namespace, source)).toEqual({ label: "Grant 2 in draft", title });
  }
  expect(grantControl([find], "", source).text).toBeDefined();
});

test("the button of a file that takes no entries is off and says where the grant is made", () => {
  expect(grantControl([find], "", "driver: a\ntools: [{ alias: get, target: kv/list }]\n")).toEqual({
    label: "Grant in draft",
    title: "Make this grant in the text of task.yaml, in the Code tab.",
  });
});

test("the footer says how many were picked and which, in that order", () => {
  expect(pickedText([])).toBe("Nothing selected");
  expect(pickedText([find])).toBe("1 selected: crm/find");
  expect(pickedText([get, find])).toBe("2 selected: kv/get, crm/find");
});

test("tasks of one last name are named in full, and the others as their cards are", () => {
  const picked = ["a/find", "b/note", "find"].map(target => ({ target, name: shortName(target) }));
  expect(pickedText(picked)).toBe("3 selected: a/find, note, find");
  expect(pickedText(picked.slice(0, 2))).toBe("2 selected: find, note");
});

test("the toast names the grants and the task, and says when the draft was started for them", () => {
  const granted = "Granted kv/get, crm/find to triage in the draft. It applies when you publish.";
  expect(grantedText([get, find], "triage", false)).toBe(granted);
  expect(grantedText([get, find], "triage", true)).toBe("Started a draft. " + granted);
});
