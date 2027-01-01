import { vi } from "vitest";

import { createEngine, type HistoryOptions, inMemoryCatalog, type TaskDriver, type TaskLimits } from "@quasit/core";

import { taskTree } from "../task-tree.js";

export function fixture(
  run: Parameters<typeof taskTree>[0],
  limits: Partial<TaskLimits> = {},
  child: Partial<TaskLimits> = {},
  history?: HistoryOptions,
  root: Partial<TaskLimits> = {},
) {
  const dispose = vi.fn(() => Promise.resolve());
  const open = vi.fn<TaskDriver["open"]>((_, { name }, handle) =>
    Promise.resolve({ run: input => run(handle, name, input), dispose }),
  );
  const close = vi.fn(() => Promise.resolve());
  const { revisions, tools, write } = taskTree(run, { root, child });
  const engine = createEngine({
    tasks: inMemoryCatalog(revisions),
    limits,
    ...(history && { history }),
    drivers: { fake: { versions: [1], open, close } },
    tools,
    policy: () => true,
  });
  return { engine, open, close, dispose, write };
}
