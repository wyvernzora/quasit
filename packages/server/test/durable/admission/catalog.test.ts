import { rm } from "node:fs/promises";

import { expect, it, onTestFinished } from "vitest";

import { overlayDigest, parseOverlay } from "@quasit/catalog";
import { codes, createEngine, type JsonObject, type TaskCatalog } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";
import { taskFormats } from "@quasit/server";

import { commit } from "../../../../../test/git-fixture.js";
import { admitRun } from "../../../src/durable/admission/admit.js";
import { admittedCatalog, digestOf } from "../../../src/durable/admission/catalog.js";
import {
  admissionHost,
  admitting,
  calling,
  catalogAt,
  graph,
  only,
  reachable,
  pinsOf,
  withRevisions,
} from "../../support/admission.js";
import { binding, manifest } from "../../support/check-workspace.js";
import { repository } from "../../support/ref-workspace.js";
import { put } from "../../support/server-workspace.js";

const request = { task: "jobs/root", input: {} };

/** The output of `jobs/root` in an engine of its own over the catalog. */
async function output(tasks: TaskCatalog, input: JsonObject) {
  const drivers = { typescript: createTypeScriptDriver({ timeoutMs: 30_000 }) };
  const engine = createEngine({ tasks, drivers, policy: () => true, limits: { timeoutMs: 30_000 } });
  onTestFinished(() => engine.close());
  return (await engine.invoke("jobs/root", input)).output;
}

withRevisions("the catalog of an admitted run", stored => {
  it("holds the tasks as they were, after they changed and the repository is gone", async () => {
    const { root, head } = await repository(graph);
    const before = await (await catalogAt(root, head)).snapshot();
    const envelope = await admitRun(admissionHost(await catalogAt(root, head), stored().store), request);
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
    const envelope = await admitRun(admissionHost(catalog, stored().store), { ...request, test: {}, overlay });
    await rm(root, { recursive: true });
    const snapshot = await (await admittedCatalog(stored().store, envelope)).snapshot();
    expect(snapshot).toStrictEqual({ commit: head, overlayDigest: overlayDigest(overlay), tasks: expected });
    expect(JSON.stringify(snapshot.tasks.get("jobs/deep")?.artifact)).toContain("only in the overlay");
  });

  it("holds tasks that run and answer as the loaded ones do", async () => {
    const { root, head } = await repository({
      ...calling("jobs/root", 'a "quoted" é', ["jobs/step"]),
      ...calling("jobs/step", "step"),
    });
    const loaded = await catalogAt(root, head);
    const admitted = await admittedCatalog(
      stored().store,
      await admitRun(admissionHost(loaded, stored().store), request),
    );
    const answer = await output(admitted, request.input);
    expect(answer).toEqual({ says: 'a "quoted" é', of: [{ says: "step", of: [] }] });
    expect(answer).toEqual(await output(loaded, request.input));
    expect(await admitted.snapshot()).toStrictEqual({ commit: head, tasks: (await loaded.snapshot()).tasks });
  });

  it("keeps the sign of a zero that a binding fixes", async () => {
    const bindings = binding("tool0", "jobs/step", "with: { below: -0, above: 0 }");
    const files = {
      ...calling("jobs/root", "root"),
      ...calling("jobs/step", "step"),
      "tasks/jobs/root/task.yaml": manifest("{ type: object }", "{ type: object }", bindings),
    };
    const envelope = await admitting(files, stored().store);
    const { tasks } = await (await admittedCatalog(stored().store, envelope)).snapshot();
    expect(tasks.get("jobs/root")?.manifest.tools?.[0]?.with).toStrictEqual({ below: -0, above: 0 });
  });

  it("is refused if a revision is not stored, which another run's does not depend on", async () => {
    const { root, head } = await repository(graph);
    const catalog = await catalogAt(root, head);
    const envelope = await admitRun(admissionHost(catalog, stored().store), request);
    const other = await admitRun(admissionHost(catalog, stored().store), { ...request, task: "jobs/other" });
    const step = pinsOf(await catalog.snapshot(), ["jobs/step"])[0]?.revision ?? "";
    await stored().delete(step);
    await expect(admittedCatalog(stored().store, envelope)).rejects.toMatchObject({
      name: "QuasitError",
      code: codes.internal,
      message: "The admitted revision is not stored: " + step,
    });
    const { tasks } = await (await admittedCatalog(stored().store, other)).snapshot();
    expect([...tasks.keys()].sort()).toEqual(["jobs/deep", "jobs/other"]);
  });

  /** Admit a run over a new repository, and answer its envelope with what it says of some of its tasks. */
  async function admittedOver(names: readonly string[], overlay?: ReturnType<typeof parseOverlay>) {
    const { root, head } = await repository(graph);
    const catalog = await catalogAt(root, head);
    const given = overlay ? { ...request, test: {}, overlay } : request;
    const admit = () => admitRun(admissionHost(catalog, stored().store), given);
    const pins = pinsOf(await (overlay ? catalog.overlaid(overlay) : catalog.snapshot()), names);
    return { envelope: await admit(), admit, revisions: pins.map(({ revision }) => revision) };
  }

  const refused = (message: string) => ({ name: "QuasitError", code: codes.internal, message });
  const changed = (revision = "") => refused("The stored text is not the admitted one: " + revision);
  const otherSource = "task = replace(task, 'says', 'said') WHERE revision = $1";

  it.each([
    ["jobs/root", "another source", otherSource],
    ["jobs/step", "another source", otherSource],
    ["jobs/deep", "another source", otherSource],
    ["jobs/step", "a blank more", "task = task || ' ' WHERE revision = $1"],
    ["jobs/step", "no JSON in it", "task = 'sentinel' WHERE revision = $1"],
  ])("is refused if %s is stored with %s", async (name, _, change) => {
    const { envelope, revisions } = await admittedOver([name]);
    await stored().change(change, ...revisions);
    await expect(admittedCatalog(stored().store, envelope)).rejects.toMatchObject(changed(revisions[0]));
  });

  it("is refused if a task that only an overlay has is stored with another source", async () => {
    const overlay = parseOverlay({ ...calling("jobs/deep", "only in the overlay") }, taskFormats);
    const { envelope, revisions } = await admittedOver(["jobs/deep"], overlay);
    await stored().change(otherSource, ...revisions);
    await expect(admittedCatalog(stored().store, envelope)).rejects.toMatchObject(changed(revisions[0]));
  });

  it.each([
    ["as they are", "others.task"],
    ["each under its own revision", "replace(others.task, others.revision, tasks.revision)"],
  ])("is refused if two of its tasks are stored in each other's place, %s", async (_, text) => {
    const { envelope, revisions } = await admittedOver(["jobs/step", "jobs/deep"]);
    const both = "tasks.revision = ANY(ARRAY[$1, $2]) AND others.revision = ANY(ARRAY[$1, $2])";
    const swap = `task = ${text} FROM quasit_task_revisions AS others
      WHERE ${both} AND others.revision <> tasks.revision`;
    await stored().change(swap, ...revisions);
    await expect(admittedCatalog(stored().store, envelope)).rejects.toMatchObject(changed(revisions[0]));
  });

  it("is refused if another text was stored under the revision before the run was admitted", async () => {
    const { envelope, admit, revisions } = await admittedOver(["jobs/step"]);
    await stored().change(otherSource, ...revisions);
    const later = await admit();
    expect(later).toStrictEqual(envelope);
    await expect(admittedCatalog(stored().store, later)).rejects.toMatchObject(changed(revisions[0]));
  });

  it("is refused if the envelope has the digest of another text", async () => {
    const { envelope } = await admittedOver([]);
    const [root, ...others] = envelope.snapshot.tasks;
    const revision = root?.revision ?? "";
    const snapshot = { ...envelope.snapshot, tasks: [{ revision, digest: "0".repeat(64) }, ...others] };
    await expect(admittedCatalog(stored().store, { snapshot })).rejects.toMatchObject(changed(revision));
  });

  it("is refused if an admitted text names another revision than its own", async () => {
    const text = JSON.stringify({ revision: "b" });
    const snapshot = { tasks: [{ revision: "a", digest: digestOf(text) }] };
    const store = { read: () => Promise.resolve([{ revision: "a", text }]) };
    const message = "An admitted task is of another revision";
    await expect(admittedCatalog(store, { snapshot })).rejects.toMatchObject(refused(message));
  });
});
