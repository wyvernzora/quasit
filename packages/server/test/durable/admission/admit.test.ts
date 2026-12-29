import { expect, it, vi } from "vitest";

import { type OverlayCatalog, overlayDigest, parseOverlay } from "@quasit/catalog";
import { codes, type TaskLimits } from "@quasit/core";
import { taskFormats } from "@quasit/server";

import { commit } from "../../../../../test/git-fixture.js";
import { admitRun } from "../../../src/durable/admission/admit.js";
import {
  admitting,
  calling,
  catalogAt,
  graph,
  reachable,
  revisionsOf,
  withRevisions,
} from "../../support/admission.js";
import { repository } from "../../support/ref-workspace.js";
import { put } from "../../support/server-workspace.js";

const limits: TaskLimits = {
  timeoutMs: 1_800_000,
  maxDepth: 16,
  maxConcurrency: 8,
  maxToolCalls: 100_000,
  maxModelRequests: 10_000,
  maxTokens: 100_000_000,
  maxBytes: 67_108_864,
};
const request = { task: "jobs/root", input: { b: 1, a: 2 } };

withRevisions("admitting a run", stored => {
  it("names and keeps the tasks the root reaches, over a cycle too, and no other", async () => {
    const { root, head } = await repository(graph);
    const catalog = await catalogAt(root, head);
    const envelope = await admitRun(catalog, stored().store, request);
    const tasks = revisionsOf(await catalog.snapshot(), reachable);
    expect(envelope).toStrictEqual({ ...request, limits, snapshot: { commit: head, tasks } });
    expect(await stored().rows()).toEqual(tasks.toSorted());
  });

  it("names the overlay of a test run and the tasks as it makes them", async () => {
    const { root, head } = await repository(graph);
    const catalog = await catalogAt(root, head);
    const overlay = parseOverlay({ ...calling("jobs/step", "changed") }, taskFormats);
    const test = { live: ["kv/*"] };
    const envelope = await admitRun(catalog, stored().store, { ...request, test, overlay });
    // The step no longer calls `jobs/deep`.
    const names = reachable.filter(name => name !== "jobs/deep");
    const tasks = revisionsOf(await catalog.overlaid(overlay), names);
    const snapshot = { commit: head, overlayDigest: overlayDigest(overlay), tasks };
    expect(envelope).toStrictEqual({ ...request, test, limits, snapshot });
    expect(tasks).not.toEqual(revisionsOf(await catalog.snapshot(), names));
    expect(await stored().rows()).toEqual(tasks.toSorted());
  });

  it("holds the ceilings given then over the defaults, also once they have changed", async () => {
    const ceilings = { maxDepth: 3, maxBytes: 0 };
    const files = calling("jobs/root", "root");
    const envelope = await admitting(files, stored().store, { limits: ceilings });
    ceilings.maxDepth = 4;
    expect(envelope.limits).toStrictEqual({ ...limits, maxDepth: 3, maxBytes: 0 });
    const later = await admitting(files, stored().store, { limits: ceilings });
    expect(later.limits.maxDepth).toBe(4);
  });

  it("answers what it was given at the call, also when the caller changes that meanwhile", async () => {
    const { root, head } = await repository(graph);
    const catalog = await catalogAt(root, head);
    const input = { list: [1] };
    const test = { live: ["kv/get"] };
    const snapshot = () => {
      input.list.push(2);
      test.live.push("kv/list");
      return catalog.snapshot();
    };
    const envelope = await admitRun({ ...catalog, snapshot }, stored().store, { ...request, input, test });
    expect(envelope.input).toEqual({ list: [1] });
    expect(envelope.test).toEqual({ live: ["kv/get"] });
    expect(await stored().rows()).toEqual(envelope.snapshot.tasks.toSorted());
  });

  it("refuses a limit that is none and keeps nothing", async () => {
    const admission = admitting(graph, stored().store, { limits: { maxTokens: -1 } });
    await expect(admission).rejects.toMatchObject({ code: codes.invalid, message: "Invalid limit: maxTokens" });
    expect(await stored().rows()).toEqual([]);
  });

  it("refuses an overlay without a test plan, reads no workspace and keeps nothing", async () => {
    const { root, head } = await repository(graph);
    const overlay = parseOverlay({ ...calling("jobs/step", "changed") }, taskFormats);
    const catalog = await catalogAt(root, head);
    const reads = [vi.spyOn(catalog, "snapshot"), vi.spyOn(catalog, "overlaid")];
    const admitting = admitRun(catalog, stored().store, { ...request, overlay });
    await expect(admitting).rejects.toMatchObject({ code: codes.invalid, message: "An overlay needs a test plan" });
    expect(reads.map(read => read.mock.calls.length)).toEqual([0, 0]);
    expect(await stored().rows()).toEqual([]);
  });

  it("refuses a task that the workspace does not hold and keeps nothing", async () => {
    const { root, head } = await repository(graph);
    const admitting = admitRun(await catalogAt(root, head), stored().store, { ...request, task: "jobs/none" });
    await expect(admitting).rejects.toMatchObject({ code: codes.unavailable, message: "Unknown task: jobs/none" });
    expect(await stored().rows()).toEqual([]);
  });

  it("fails as the store does when the tasks cannot be kept", async () => {
    const { root, head } = await repository(graph);
    const failure = new Error("not kept");
    const store = { ...stored().store, keep: () => Promise.reject(failure) };
    await expect(admitRun(await catalogAt(root, head), store, request)).rejects.toBe(failure);
  });

  it("reads one snapshot of a workspace that moves with each", async () => {
    const { root, head } = await repository(graph);
    const first = await catalogAt(root, head);
    await put(root, { ...calling("jobs/root", "later", ["jobs/step"]), ...calling("jobs/step", "later") });
    const later = await catalogAt(root, commit(root));
    let asked = 0;
    const moving: OverlayCatalog = {
      snapshot: () => (asked++ === 0 ? first : later).snapshot(),
      overlaid: overlay => later.overlaid(overlay),
    };
    const { snapshot } = await admitRun(moving, stored().store, request);
    const tasks = revisionsOf(await first.snapshot(), reachable);
    expect(asked).toBe(1);
    expect(snapshot).toStrictEqual({ commit: head, tasks });
    expect(await stored().rows()).toEqual(tasks.toSorted());
  });

  it("answers equal envelopes and keeps each revision once, for repeats and at once", async () => {
    const { root, head } = await repository(graph);
    const catalog = await catalogAt(root, head);
    const admit = () => admitRun(catalog, stored().store, request);
    const tasks = revisionsOf(await catalog.snapshot(), reachable);
    const envelope = { ...request, limits, snapshot: { commit: head, tasks } };
    await expect(Promise.all([admit(), admit()])).resolves.toStrictEqual([envelope, envelope]);
    await expect(admit()).resolves.toStrictEqual(envelope);
    expect(await stored().rows()).toEqual(tasks.toSorted());
  });
});
