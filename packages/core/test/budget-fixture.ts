import { vi } from "vitest";

import {
  createEngine,
  inMemoryCatalog,
  type CellLimits,
  type CellRevision,
  type CellRuntime,
  type HistoryOptions,
  type HostTool,
  type Invocation,
  type JsonObject,
} from "@quasit/core";

const schema = { type: "object" };
const contract = { name: "storage/write", description: "Write", input: schema, output: schema };

function cell(name: string, limits: Partial<CellLimits>, aliases: string[]): CellRevision {
  const tools = aliases.map(alias => ({ alias, target: alias === "write" ? contract.name : alias }));
  return {
    revision: "v1",
    manifest: { ...contract, name, runtime: "test", tools, limits },
    artifact: { version: 1, payload: {} },
  };
}

type Handler = (handle: Invocation, name: string, input: JsonObject) => Promise<JsonObject>;

export function fixture(
  run: Handler,
  limits: Partial<CellLimits> = {},
  child: Partial<CellLimits> = {},
  history?: HistoryOptions,
) {
  const dispose = vi.fn(() => Promise.resolve());
  const open = vi.fn<CellRuntime["open"]>((_, { name }, handle) =>
    Promise.resolve({ run: input => run(handle, name, input), dispose }),
  );
  const close = vi.fn(() => Promise.resolve());
  const write = vi.fn<HostTool["execute"]>(input => Promise.resolve(input));
  const cells = inMemoryCatalog([cell("root", {}, ["child", "write"]), cell("child", child, ["write"])]);
  const engine = createEngine({
    cells,
    limits,
    ...(history && { history }),
    runtimes: { test: { versions: [1], open, close } },
    tools: [{ contract, execute: write }],
    policy: () => true,
  });
  return { engine, open, close, dispose, write };
}
