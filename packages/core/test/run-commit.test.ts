import { expect, it, vi } from "vitest";

import {
  createEngine,
  inMemoryCatalog,
  inMemoryRunStore,
  type JsonObject,
  RunError,
  type TaskCatalog,
  type TaskRevision,
} from "@quasit/core";

const schema = { type: "object" };
const first = "0123456789abcdef0123456789abcdef01234567";
const second = "fedcba9876543210".repeat(4);

function task(name: string, tools: TaskRevision["manifest"]["tools"] = []): TaskRevision {
  return {
    revision: name + "-v1",
    manifest: { name, driver: "test", description: name, input: schema, output: schema, tools },
    artifact: { version: 1, payload: {} },
  };
}

/** `root` calls `child` once. The catalog's commit is whichever `commit()` names when a snapshot is taken. */
function setup(commit: () => string | undefined) {
  const tasks = [task("root", [{ alias: "next", target: "child" }]), task("child")];
  const snapshot = vi.fn<TaskCatalog["snapshot"]>(() => inMemoryCatalog(tasks, commit()).snapshot());
  const store = inMemoryRunStore();
  const engine = createEngine({
    tasks: { snapshot },
    drivers: {
      test: {
        versions: [1],
        open: (_, contract, { call }) =>
          Promise.resolve({
            run: (data: JsonObject) => (contract.name === "root" ? call("next", data) : Promise.resolve(data)),
            dispose: () => Promise.resolve(),
          }),
        close: () => Promise.resolve(),
      },
    },
    policy: () => true,
    history: { store, canRead: () => true },
  });
  return { engine, store, snapshot };
}

async function failed(result: Promise<unknown>) {
  const error = await result.catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(RunError);
  return error as RunError;
}

it("records the commit of the run's snapshot, which its nested calls resolve against too", async () => {
  const { engine, store, snapshot } = setup(() => first);
  const { runId } = await engine.invoke("root", {});
  expect(snapshot).toHaveBeenCalledTimes(1);
  const trace = await store.read(runId);
  expect(trace).toMatchObject({ task: "root", commit: first, status: "succeeded" });
  expect(trace?.events.filter(event => event.type === "started")).toHaveLength(2);
  expect(await engine.runs.read(runId)).toMatchObject({ commit: first });
});

it("records for each of two runs the commit its own snapshot named", async () => {
  const commits = [first, second];
  const { engine, store } = setup(() => commits.shift());
  const runs = [await engine.invoke("root", {}), await engine.invoke("root", {})];
  const traces = await Promise.all(runs.map(({ runId }) => store.read(runId)));
  expect(traces.map(trace => trace?.commit)).toEqual([first, second]);
});

it("records no commit for a run whose catalog fails to snapshot", async () => {
  const { engine, store, snapshot } = setup(() => first);
  snapshot.mockRejectedValueOnce(new Error("unreadable"));
  const { runId } = await failed(engine.invoke("root", {}));
  const trace = await store.read(runId);
  expect(trace).toMatchObject({ task: "<unresolved>", status: "failed" });
  expect(Object.keys(trace ?? {})).not.toContain("commit");
});

it("records the commit of a snapshot that lacks the requested task", async () => {
  const { engine, store } = setup(() => first);
  const { runId } = await failed(engine.invoke("missing", {}));
  expect(await store.read(runId)).toMatchObject({ task: "<unresolved>", commit: first, status: "failed" });
});

it("records no commit for a run over a catalog that names none", async () => {
  const { engine, store } = setup(() => undefined);
  const { runId } = await engine.invoke("root", {});
  expect(Object.keys((await store.read(runId)) ?? {})).not.toContain("commit");
});
