import { vi } from "vitest";

import type { HostTool, Invocation, JsonObject, TaskLimits } from "@quasit/core";

import { hostTool } from "./journal.js";
import { limited } from "./journal-world.js";
import { task } from "./test-run.js";

type Run = (invocation: Invocation, name: string, input: JsonObject) => Promise<JsonObject>;
type Limits = Partial<Record<"host" | "root" | "child", Partial<TaskLimits>>>;

const bindings = (...aliases: string[]) =>
  aliases.map(alias => ({ alias, target: alias === "write" ? "storage/write" : alias }));

/**
 * A world in which `run` runs each task, told its name. `root` may call `child` and `write`, and `child` may call
 * `write` and `grandchild`. The tool answers what it was called with.
 */
export function taskTree(run: Run, { host = {}, root = {}, child = {} }: Limits = {}) {
  const write = vi.fn<HostTool["execute"]>(input => Promise.resolve(input));
  const named = (name: string) => (invocation: Invocation, input: JsonObject) => run(invocation, name, input);
  return {
    revisions: [
      limited(task("root", bindings("child", "write")), root),
      limited(task("child", bindings("write", "grandchild")), child),
      task("grandchild"),
    ],
    handlers: { root: named("root"), child: named("child"), grandchild: named("grandchild") },
    tools: [hostTool("storage/write", write)],
    limits: host,
    write,
  };
}
