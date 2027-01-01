import { expect, test } from "vitest";

import { newAliases } from "../../../src/task/grant-tool/grant.js";

const aliases = (targets: string[], held: string[] = []) =>
  newAliases(
    targets.map(target => ({ target })),
    held,
  );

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
