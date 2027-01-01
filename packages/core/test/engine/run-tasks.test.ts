import { expect, it, vi } from "vitest";

import { codes, createRunInspector, inMemoryCatalog } from "@quasit/core";

import { failure } from "../support/served/failure.js";
import { testEngine } from "../support/served/engine.js";
import { callThrough, task } from "../support/test-run.js";

it("reads a run's tasks, nested ones included, from the run's own catalog, once, and every other run's from the engine's", async () => {
  const { engine, opened } = testEngine([task("root", [{ alias: "child", target: "child" }]), task("child")], {
    root: callThrough,
    added: callThrough,
  });
  const own = inMemoryCatalog([task("added", [{ alias: "inner", target: "inner" }]), task("inner")]);
  const snapshot = vi.spyOn(own, "snapshot");
  const { output } = await engine.invoke("added", { alias: "inner", args: {} }, { tasks: own });
  expect(output).toEqual({ out: { ran: "inner" } });
  expect(snapshot).toHaveBeenCalledOnce();
  expect(opened).toEqual(["added", "inner"]);
  expect((await failure(engine.invoke("added", { alias: "inner", args: {} }))).code).toBe(codes.unavailable);
  const base = await engine.invoke("root", { alias: "child", args: {} });
  expect(base.output).toEqual({ out: { ran: "child" } });
  expect((await failure(engine.invoke("root", { alias: "child", args: {} }, { tasks: own }))).code).toBe(
    codes.unavailable,
  );
});

it("records the overlay digest a run's snapshot names on its header and summary, and none for any other run", async () => {
  const { engine, store } = testEngine([task("root")], {});
  const overlayDigest = "ab".repeat(32);
  const base = inMemoryCatalog([task("root")]);
  const tasks = { snapshot: async () => ({ ...(await base.snapshot()), overlayDigest }) };
  const overlaid = await engine.invoke("root", {}, { tasks });
  const plain = await engine.invoke("root", {});
  expect(await store.read(overlaid.runId)).toMatchObject({ overlayDigest, status: "succeeded" });
  const summaries = [];
  for await (const summary of store.list()) {
    summaries.push(summary);
  }
  expect(summaries).toContainEqual(expect.objectContaining({ runId: overlaid.runId, overlayDigest }));
  const others = [...summaries, await store.read(plain.runId)].filter(run => run?.runId === plain.runId);
  expect(others).toHaveLength(2);
  for (const run of others) {
    expect(Object.keys(run ?? {})).not.toContain("overlayDigest");
  }
});

it("records the workflow a run is started for on its header and summary, and none for any other run", async () => {
  const { engine, store } = testEngine([task("root")], {});
  const workflow = { id: "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11", name: "tickets-quick" };
  const named = await engine.invoke("root", {}, { workflow });
  const plain = await engine.invoke("root", {});
  expect(await store.read(named.runId)).toMatchObject({ workflow, status: "succeeded" });
  const summaries = [];
  for await (const summary of store.list()) {
    summaries.push(summary);
  }
  expect(summaries).toContainEqual(expect.objectContaining({ runId: named.runId, workflow }));
  const others = [...summaries, await store.read(plain.runId)].filter(run => run?.runId === plain.runId);
  expect(others).toHaveLength(2);
  for (const run of others) {
    expect(Object.keys(run ?? {})).not.toContain("workflow");
  }
});

it("answers from a run's tree every field the run list answers for it", async () => {
  const { engine, store } = testEngine([task("root")], {});
  const overlayDigest = "cd".repeat(32);
  const commit = "0123456789abcdef".repeat(2) + "01234567";
  const base = inMemoryCatalog([task("root")], commit);
  const tasks = { snapshot: async () => ({ ...(await base.snapshot()), overlayDigest }) };
  const workflow = { id: "6b1d3c4e-2f0a-4e8b-9c7d-1a2b3c4d5e6f", name: "nightly" };
  const { runId } = await engine.invoke("root", {}, { tasks, workflow, test: {} });
  const inspector = createRunInspector(store);
  let listed;
  for await (const summary of inspector.list()) {
    if (summary.runId === runId) {
      listed = summary;
    }
  }
  expect(listed).toMatchObject({ commit, overlayDigest, workflow, test: true });
  expect(await inspector.tree(runId)).toMatchObject({ ...listed });
});

it("records the origin and the failed run a run is started with on its header and summary, and none for any other run", async () => {
  const { engine, store } = testEngine([task("root")], {});
  const reporting = await engine.invoke("root", {}, { origin: "failure", failedRun: "run-1" });
  const requested = await engine.invoke("root", {}, { origin: "request" });
  const plain = await engine.invoke("root", {});
  expect(await store.read(reporting.runId)).toMatchObject({ origin: "failure", failedRun: "run-1" });
  const summaries = [];
  for await (const summary of store.list()) {
    summaries.push(summary);
  }
  expect(summaries).toContainEqual(expect.objectContaining({ runId: reporting.runId, failedRun: "run-1" }));
  expect(summaries).toContainEqual(expect.objectContaining({ runId: requested.runId, origin: "request" }));
  const others = [...summaries, await store.read(plain.runId)].filter(run => run?.runId === plain.runId);
  expect(others).toHaveLength(2);
  for (const run of others) {
    expect(Object.keys(run ?? {})).not.toContain("origin");
  }
  const unnamed = [...summaries, await store.read(requested.runId)].filter(run => run?.runId !== reporting.runId);
  for (const run of unnamed) {
    expect(Object.keys(run ?? {})).not.toContain("failedRun");
  }
});
