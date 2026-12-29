import type { JsonObject, TaskLimits, TaskRevision, ToolBinding } from "@quasit/core";

import { attempt, hostTool, type World } from "./journal.js";
import { type Handler, task } from "./test-run.js";

export const leaves: ToolBinding[] = ["a", "b", "c"].map(alias => ({ alias, target: "t/" + alias }));

export function limited(revision: TaskRevision, limits: Partial<TaskLimits>): TaskRevision {
  return { ...revision, manifest: { ...revision.manifest, limits } };
}

const child = { alias: "child", target: "child" };
const other = { alias: "other", target: "other" };

/** `root` may call `child`, `other` and the tools `a`, `b` and `c`, which the other two tasks may call as well. */
export const family = [task("root", [...leaves, child, other]), task("child", leaves), task("other", leaves)];

/**
 * A world over the family with fresh tools. Each answers how often it was called. `ran` has the names of the tools that
 * ran, in order.
 */
export function world(handlers: Readonly<Record<string, Handler>>) {
  const ran: string[] = [];
  const tools = leaves.map(({ alias, target }) => {
    let count = 0;
    return hostTool(target, () => {
      ran.push(alias);
      return Promise.resolve({ [alias]: ++count });
    });
  });
  const made: World = { revisions: family, handlers, tools };
  return { ...made, ran };
}

/** All that a run of these handlers records. */
export async function recorded(handlers: Readonly<Record<string, Handler>>) {
  const { result, journal } = attempt(world(handlers));
  await result;
  return journal.records;
}

/** Makes these calls at once. */
export const together =
  (...calls: [string, JsonObject][]): Handler =>
  async ({ call }) => ({ out: await Promise.all(calls.map(([alias, input]) => call(alias, input))) });
