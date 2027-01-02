import { expect, test } from "vitest";

import { withGrants, withoutGrants } from "../../../src/task/grant-tool/grant.js";

const kv = { kind: "builtin", id: "b1" } as const;
const find = { kind: "connection", id: "c1", tool: "find" } as const;

const aliases = (targets: string[], held: string[] = []) =>
  withGrants(
    held.map(alias => ({ alias, target: find })),
    targets.map(target => ({ target, leadsTo: find })),
    "t1",
  )
    .slice(held.length)
    .map(({ alias }) => alias);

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

test("what is ticked is granted after the grants that are there, one that needs a namespace with the task's ID", () => {
  const held = [{ alias: "find", target: kv }];
  const items = [
    { target: "crm/find", leadsTo: find },
    { target: "kv/get", leadsTo: kv, namespaced: true as const },
  ];
  const tools = withGrants(held, items, "t1");
  expect(tools).toEqual([
    ...held,
    { alias: "find-2", target: find },
    { alias: "get", target: kv, with: { namespace: "t1" } },
  ]);
  expect(withoutGrants(tools, ["find"])).toEqual(tools.slice(1));
});
