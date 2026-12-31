import { expect, it } from "vitest";

import type { ObjectId, VersionId } from "../../../src/saved/identity/ids.js";
import type { LinkableSet, Named } from "../../../src/saved/link/members.js";
import { currentName, refuseConnectionNames, setNames } from "../../../src/saved/link/names.js";
import { linkTools } from "../../../src/saved/link/resolve.js";

const named = (id: string, name: string): Named => ({ id: id as ObjectId, name });
const task = (id: string, name: string) => ({ ...named(id, name), version: `${id}-v1` as VersionId });
const setOf = (others: Partial<LinkableSet>): LinkableSet => ({ tasks: [], builtins: [], connections: [], ...others });

it("links by the names of tasks from which nothing was prepared", () => {
  const names = setNames(setOf({ tasks: [task("b", "media/fetch")], connections: [named("c", "tickets")] }));
  const retained = { alias: "old", link: { spelling: "media/fetch", target: { kind: "unresolved" } } } as const;
  const selected = ["media/fetch", "tickets/list", "missing"].map(select => ({ alias: select, link: { select } }));
  const linked = linkTools([retained, ...selected], names.targetOf);
  expect(linked.map(({ link }) => link.target)).toEqual([
    { kind: "unresolved" },
    { kind: "task", id: "b" },
    { kind: "connection", id: "c", tool: "list" },
    { kind: "unresolved" },
  ]);
  expect(linked[0]).toEqual(retained);
  expect(linked.map(binding => currentName(binding, "main", names))).toEqual([
    undefined,
    "media/fetch",
    "tickets/list",
    undefined,
  ]);
});

it.each(["", "a/b", "/"])("refuses the connection name %j, whether or not a task uses it", name => {
  expect(() => {
    refuseConnectionNames([named("a", "tickets"), named("b", name)]);
  }).toThrow("A connection's name is empty or has a slash");
});

it("takes a connection name that core registers", () => {
  expect(() => {
    refuseConnectionNames([named("a", "tickets-1"), named("b", "café")]);
  }).not.toThrow();
});
