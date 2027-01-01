import { expect, it, vi } from "vitest";

import {
  codes,
  createEngine,
  type HostTool,
  inMemoryCatalog,
  type JsonObject,
  type TaskDriver,
  type TaskRevision,
  type ToolSource,
} from "@quasit/core";

import { failure } from "../support/run-failure.js";

const schema = { type: "object" };
const search = { alias: "search", target: "tickets-api/search" };
const child: TaskRevision = {
  revision: "v1",
  manifest: { name: "child", description: "", driver: "fake", input: schema, output: schema, tools: [search] },
  artifact: { version: 1, payload: {} },
};

function host(name: string, extra: Partial<HostTool> = {}): HostTool {
  return { contract: { name, description: name, input: schema, output: schema }, execute: echo, ...extra };
}

function echo(input: JsonObject) {
  return Promise.resolve({ echoed: input });
}

function source(name: string, list: ToolSource["list"]) {
  return { name, list: vi.fn(list) };
}

/** An engine with these sources, whose task calls its one tool. */
function setup(sources: ToolSource[]) {
  const open = vi.fn<TaskDriver["open"]>((_, __, { call }) =>
    Promise.resolve({ run: () => call("search", {}), dispose: () => Promise.resolve() }),
  );
  const drivers = { fake: { versions: [1], open, close: () => Promise.resolve() } };
  const engine = createEngine({ tasks: inMemoryCatalog([child]), drivers, sources, policy: () => true });
  return { engine, open };
}

it.each([
  ["an empty name", [source("", () => Promise.resolve([]))], []],
  ["a multi-segment name", [source("tickets/api", () => Promise.resolve([]))], []],
  [
    "a duplicate name",
    [source("tickets-api", () => Promise.resolve([])), source("tickets-api", () => Promise.resolve([]))],
    [],
  ],
  ["a static tool in its namespace", [source("tickets-api", () => Promise.resolve([]))], [host("tickets-api/search")]],
])("rejects %s at engine creation", (_, sources, tools) => {
  const drivers = { fake: { versions: [1], open: vi.fn(), close: () => Promise.resolve() } };
  expect(() => createEngine({ tasks: inMemoryCatalog([]), drivers, tools, sources })).toThrow(
    expect.objectContaining({ code: codes.invalid }),
  );
});

it("asks a run's own sources, read when it starts, in place of the engine's, and only for that run", async () => {
  const engines = source("tickets-api", () => Promise.resolve([host("tickets-api/search")]));
  const own = source("tickets-api", () =>
    Promise.resolve([host("tickets-api/search", { execute: () => Promise.resolve({ own: true }) })]),
  );
  const { engine } = setup([engines]);
  const options = { sources: [own] };
  const started = await engine.start("child", {}, options);
  options.sources = [];
  await expect(started.result).resolves.toMatchObject({ output: { own: true } });
  await expect(engine.invoke("child", {})).resolves.toMatchObject({ output: { echoed: {} } });
  expect([own.list.mock.calls.length, engines.list.mock.calls.length]).toEqual([1, 1]);
  await engine.close();
});

it("fails a run whose own sources are invalid as invalid, and opens no task", async () => {
  const twice = source("tickets-api", () => Promise.resolve([]));
  const { engine, open } = setup([]);
  const error = await failure(engine.invoke("child", {}, { sources: [twice, twice] }));
  await engine.close();
  expect(error.code).toBe(codes.invalid);
  expect(open).not.toHaveBeenCalled();
});
