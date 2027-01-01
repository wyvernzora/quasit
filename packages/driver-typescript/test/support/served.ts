import { onTestFinished } from "vitest";

import { createEngine, type HostTool, inMemoryCatalog, type TaskLimits, type TaskRevision } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

/** The engine that runs as many of a task's calls at once as its limit allows. It closes when the test ends. */
export function engineFor(
  revisions: TaskRevision[],
  tools: HostTool[] = [],
  typescript = createTypeScriptDriver(),
  limits: Partial<TaskLimits> = {},
) {
  const engine = createEngine({
    tasks: inMemoryCatalog(revisions),
    limits,
    drivers: { typescript },
    policy: () => true,
    tools,
  });
  onTestFinished(() => engine.close());
  return engine;
}
