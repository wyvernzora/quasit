import { expect, it } from "vitest";

import { createEngine, type HostTool, inMemoryCatalog, type RunStore, type TaskDriver } from "@quasit/core";

const object = { type: "object" };

function tool(name: string, readOnly: boolean): HostTool {
  const contract = { name, description: name, input: object, output: object };
  return { contract, ...(readOnly && { readOnly: true as const }), execute: () => Promise.resolve({}) };
}

function task(name: string, tools: { alias: string; target: string }[] = []) {
  return {
    revision: "r-" + name,
    manifest: { name, description: name, driver: "fake", input: object, output: object, tools },
    artifact: { version: 1, payload: {} },
  };
}

/** The root calls each alias once, in order. */
const fake: TaskDriver = {
  versions: [1],
  open: (_artifact, contract, { call }) =>
    Promise.resolve({
      async run() {
        if (contract.name === "root") for (const alias of ["get", "put", "child"]) await call(alias, {});
        return {};
      },
      dispose: () => Promise.resolve(),
    }),
  close: () => Promise.resolve(),
};

/** Supply a fresh store per test. The engine writes the trace, so the store keeps what a real run records. */
export function readOnlyCallsContract(setup: () => RunStore | Promise<RunStore>) {
  it("keeps readOnly on the start of a call to a tool that declared it, and on no other call", async () => {
    const store = await setup();
    const bindings = [
      { alias: "get", target: "notes/get" },
      { alias: "put", target: "notes/put" },
      { alias: "child", target: "child" },
    ];
    const engine = createEngine({
      tasks: inMemoryCatalog([task("root", bindings), task("child")]),
      drivers: { fake },
      tools: [tool("notes/get", true), tool("notes/put", false)],
      policy: () => true,
      history: { store, canRead: () => true },
    });
    const { runId } = await engine.invoke("root", {}).finally(() => engine.close());
    const starts = (await store.read(runId))?.events.flatMap(event => (event.type === "started" ? [event] : []));
    expect(starts?.map(start => [start.name, start.readOnly])).toEqual([
      ["root", undefined],
      ["notes/get", true],
      ["notes/put", undefined],
      ["child", undefined],
    ]);
    expect(starts?.filter(start => Object.hasOwn(start, "readOnly")).map(start => start.name)).toEqual(["notes/get"]);
  });
}
