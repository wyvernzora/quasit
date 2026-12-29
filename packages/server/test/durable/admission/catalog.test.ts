import { rm } from "node:fs/promises";

import { expect, it, onTestFinished } from "vitest";

import { overlayDigest, parseOverlay } from "@quasit/catalog";
import { codes, createEngine, type JsonObject, type TaskCatalog } from "@quasit/core";
import { SUBMIT } from "@quasit/driver-inference";
import { createScriptedDriver } from "@quasit/driver-inference/scripted";
import { createTypeScriptDriver } from "@quasit/driver-typescript";
import { taskFormats } from "@quasit/server";

import { commit } from "../../../../../test/git-fixture.js";
import { admitRun } from "../../../src/durable/admission/admit.js";
import { admittedCatalog } from "../../../src/durable/admission/catalog.js";
import { calling, catalogAt, graph, only, reachable, revisionsOf, withRevisions } from "../../support/admission.js";
import { repository } from "../../support/ref-workspace.js";
import { inference, put } from "../../support/server-workspace.js";

const request = { task: "jobs/root", input: {} };

/** The output of `jobs/root` in an engine of its own over the catalog, whose model submits `{ said: "hello" }`. */
async function output(tasks: TaskCatalog, input: JsonObject) {
  const scripted = await createScriptedDriver([{ name: SUBMIT, arguments: { said: "hello" } }]);
  const drivers = { typescript: createTypeScriptDriver({ timeoutMs: 30_000 }), inference: scripted };
  const engine = createEngine({ tasks, drivers, policy: () => true, limits: { timeoutMs: 30_000 } });
  onTestFinished(() => engine.close());
  return (await engine.invoke("jobs/root", input)).output;
}

withRevisions("the catalog of an admitted run", stored => {
  it("holds the tasks as they were, after they changed and the repository is gone", async () => {
    const { root, head } = await repository(graph);
    const before = await (await catalogAt(root, head)).snapshot();
    const envelope = await admitRun(await catalogAt(root, head), stored().store, request);
    await put(root, { ...calling("jobs/root", "later", ["jobs/step"]), ...calling("jobs/step", "later") });
    const later = await (await catalogAt(root, commit(root))).snapshot();
    expect(later.tasks.get("jobs/step")).not.toEqual(before.tasks.get("jobs/step"));
    await rm(root, { recursive: true });
    const snapshot = await (await admittedCatalog(stored().store, envelope)).snapshot();
    expect(snapshot).toStrictEqual({ commit: head, tasks: only(before, reachable) });
  });

  it("holds the tasks of a test run as its overlay made them", async () => {
    const { root, head } = await repository(graph);
    const catalog = await catalogAt(root, head);
    const overlay = parseOverlay({ ...calling("jobs/deep", "only in the overlay") }, taskFormats);
    const expected = only(await catalog.overlaid(overlay), reachable);
    const envelope = await admitRun(catalog, stored().store, { ...request, test: {}, overlay });
    await rm(root, { recursive: true });
    const snapshot = await (await admittedCatalog(stored().store, envelope)).snapshot();
    expect(snapshot).toStrictEqual({ commit: head, overlayDigest: overlayDigest(overlay), tasks: expected });
    expect(JSON.stringify(snapshot.tasks.get("jobs/deep")?.artifact)).toContain("only in the overlay");
  });

  it("holds tasks that run and answer as the loaded ones do", async () => {
    const { root, head } = await repository({
      ...calling("jobs/root", 'a "quoted" é', ["jobs/step", "jobs/model"]),
      ...calling("jobs/step", "step"),
      "tasks/jobs/model/task.yaml": inference("faux/faux-1", "reasoningEffort: off\n"),
      "tasks/jobs/model/task.md": "Say hello.\n",
    });
    const loaded = await catalogAt(root, head);
    const admitted = await admittedCatalog(stored().store, await admitRun(loaded, stored().store, request));
    const answer = await output(admitted, request.input);
    expect(answer).toEqual({ says: 'a "quoted" é', of: [{ says: "step", of: [] }, { said: "hello" }] });
    expect(answer).toEqual(await output(loaded, request.input));
    expect(await admitted.snapshot()).toStrictEqual({ commit: head, tasks: (await loaded.snapshot()).tasks });
  });

  it("is refused if a revision is not stored, which another run's does not depend on", async () => {
    const { root, head } = await repository(graph);
    const catalog = await catalogAt(root, head);
    const envelope = await admitRun(catalog, stored().store, request);
    const other = await admitRun(catalog, stored().store, { ...request, task: "jobs/other" });
    const [step = ""] = revisionsOf(await catalog.snapshot(), ["jobs/step"]);
    await stored().delete(step);
    await expect(admittedCatalog(stored().store, envelope)).rejects.toMatchObject({
      name: "QuasitError",
      code: codes.internal,
      message: "The admitted revision is not stored: " + step,
    });
    const { tasks } = await (await admittedCatalog(stored().store, other)).snapshot();
    expect([...tasks.keys()].sort()).toEqual(["jobs/deep", "jobs/other"]);
  });
});
