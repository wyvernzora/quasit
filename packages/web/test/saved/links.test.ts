import { expect, test } from "vitest";

import type { LiveSettings, SavedTask } from "@quasit/api/internal";

import { callersOf, reachedFrom, usersOf } from "../../src/saved/links.js";
import { type Members, taskAt } from "../../src/saved/members.js";
import { connectionAt } from "../../src/saved/settings.js";

type Target = SavedTask["tools"][number]["link"]["target"];

const task = (taskId: string, name: string, ...targets: readonly Target[]) =>
  [taskId, { taskId, name, tools: targets.map(target => ({ link: { target } })) } as unknown as SavedTask] as const;

const setOf = (...tasks: readonly (readonly [string, SavedTask])[]): Members => ({
  ...{ snapshotId: "s", cases: [], tasks: new Map(tasks) },
});

const idsOf = (tasks: readonly SavedTask[]) => tasks.map(({ taskId }) => taskId);

test("links are followed by ID, each task once though they lead back to it", () => {
  const { tasks } = setOf(
    task("t1", "one", { kind: "task", id: "t2" }),
    task("t2", "two", { kind: "task", id: "t1" }, { kind: "connection", id: "c1", tool: "send" }),
    task("t3", "three", { kind: "connection", id: "t1", tool: "list" }, { kind: "unresolved" }),
    task("t4", "four", { kind: "task", id: "t1" }),
  );
  expect(idsOf(reachedFrom(tasks, "t4"))).toEqual(["t4", "t1", "t2"]);
  expect(idsOf(callersOf(tasks, "t1"))).toEqual(["t2", "t4"]);
  expect(idsOf(usersOf(tasks, "c1"))).toEqual(["t2"]);
  expect(idsOf(usersOf(tasks, "c1", "list"))).toEqual([]);
});

test("an address is an ID of any set first, and then a name, of the Draft before that of what is live", () => {
  const draft = setOf(task("t1", "t3"), task("t2", "renamed"));
  const live = setOf(task("t3", "gone"), task("t4", "renamed"));
  const found = ["t3", "renamed", "gone", "nobody"].map(address => taskAt(address, undefined, draft, live)?.taskId);
  expect(found).toEqual(["t3", "t2", "t3", undefined]);
  const connections = [
    { connectionId: "c1", name: "c2" },
    { connectionId: "c2", name: "mail" },
  ] as LiveSettings["connections"];
  expect(["c2", "mail"].map(address => connectionAt(address, { connections })?.connectionId)).toEqual(["c2", "c2"]);
});
