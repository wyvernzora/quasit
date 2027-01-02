import { expect, test } from "vitest";

import { inOrder, setOfTarget } from "../../../src/task/grant-tool/sets.js";
import { savedTask } from "../../support/saved-draft.js";

const taskIn = (taskId: string, setId: string | null, name: string) =>
  [taskId, savedTask({ taskId, setId, name })] as const;
const tasks = new Map([
  taskIn("t1", null, "top"),
  taskIn("t2", "s2", "support/match"),
  taskIn("t3", "s1", "letters/x"),
  taskIn("t4", "s2", "support/route"),
]);
const connections = [
  { connectionId: "c1", name: "zendesk" },
  { connectionId: "c2", name: "crm" },
] as never;
const connected = (id: string) => ({ kind: "connection", id, tool: "find" }) as const;
const task = (id: string) => ({ kind: "task", id }) as const;

test("the sets are those of the tasks with the default one last, the connections, the server's own, and what is gone", () => {
  const targets = [
    ...[task("t9"), { kind: "builtin", id: "b1" } as const, connected("c9"), connected("c1"), connected("c2")],
    ...[task("t1"), task("t2"), task("t3"), task("t4")],
  ];
  const sets = inOrder(targets.map(target => setOfTarget(target, { tasks, connections, builtins: [] })));
  expect(sets.map(({ name }) => name)).toEqual([
    ...["letters", "support", "Default", "crm", "zendesk", "Built in", "Does not exist"],
  ]);
});

test("a connection is not taken for gone before the connections were read", () => {
  const linked = { tasks, connections: undefined, builtins: undefined };
  expect(setOfTarget(connected("c9"), linked)).toMatchObject({ kind: "connection", name: "Connection c9" });
});
