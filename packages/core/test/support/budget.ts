import { vi } from "vitest";

import {
  createEngine,
  inMemoryCatalog,
  type TaskLimits,
  type TaskRevision,
  type TaskDriver,
  type HistoryOptions,
  type HostTool,
  type Invocation,
  type JsonObject,
} from "@quasit/core";

const schema = { type: "object" };
const contract = { name: "storage/write", description: "Write", input: schema, output: schema };

function task(name: string, limits: Partial<TaskLimits>, aliases: string[]): TaskRevision {
  const tools = aliases.map(alias => ({ alias, target: alias === "write" ? contract.name : alias }));
  return {
    revision: "v1",
    manifest: { ...contract, name, driver: "test", tools, limits },
    artifact: { version: 1, payload: {} },
  };
}

type Handler = (handle: Invocation, name: string, input: JsonObject) => Promise<JsonObject>;

export function fixture(
  run: Handler,
  limits: Partial<TaskLimits> = {},
  child: Partial<TaskLimits> = {},
  history?: HistoryOptions,
  root: Partial<TaskLimits> = {},
  grandchild: Partial<TaskLimits> = {},
) {
  const dispose = vi.fn(() => Promise.resolve());
  const open = vi.fn<TaskDriver["open"]>((_, { name }, handle) =>
    Promise.resolve({ run: input => run(handle, name, input), dispose }),
  );
  const close = vi.fn(() => Promise.resolve());
  const write = vi.fn<HostTool["execute"]>(input => Promise.resolve(input));
  const tasks = inMemoryCatalog([
    task("root", root, ["child", "write"]),
    task("child", child, ["write", "grandchild"]),
    task("grandchild", grandchild, []),
  ]);
  const engine = createEngine({
    tasks,
    limits,
    ...(history && { history }),
    drivers: { test: { versions: [1], open, close } },
    tools: [{ contract, execute: write }],
    policy: () => true,
  });
  return { engine, open, close, dispose, write };
}
