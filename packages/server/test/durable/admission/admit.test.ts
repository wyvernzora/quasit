import { expect, it, vi } from "vitest";

import { type OverlayCatalog, overlayDigest, parseOverlay } from "@quasit/catalog";
import { codes, type Json, type TaskLimits, type TestPlan } from "@quasit/core";
import { taskFormats } from "@quasit/server";

import { commit } from "../../../../../test/git-fixture.js";
import { admitRun } from "../../../src/durable/admission/admit.js";
import {
  admissionHost,
  admitting,
  calling,
  catalogAt,
  graph,
  pinsOf,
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
const terms: unknown = expect.objectContaining({ sources: [] });
const request = { task: "jobs/root", input: { b: 1, a: 2 } };

withRevisions("admitting a run", stored => {
  it("names and keeps the tasks the root reaches, over a cycle too, and no other", async () => {
    const { root, head } = await repository(graph);
    const catalog = await catalogAt(root, head);
    const envelope = await admitRun(admissionHost(catalog, stored().store), request);
    const tasks = pinsOf(await catalog.snapshot(), reachable);
    expect(envelope).toStrictEqual({ ...request, limits, snapshot: { commit: head, tasks }, terms });
    expect(await stored().rows()).toEqual(revisionsOf(tasks));
  });

  it("names the overlay of a test run and the tasks as it makes them", async () => {
    const { root, head } = await repository(graph);
    const catalog = await catalogAt(root, head);
    const overlay = parseOverlay({ ...calling("jobs/step", "changed") }, taskFormats);
    const test = { live: ["kv/get"] };
    const envelope = await admitRun(admissionHost(catalog, stored().store), { ...request, test, overlay });
    // The step no longer calls `jobs/deep`.
    const names = reachable.filter(name => name !== "jobs/deep");
    const tasks = pinsOf(await catalog.overlaid(overlay), names);
    const snapshot = { commit: head, overlayDigest: overlayDigest(overlay), tasks };
    expect(envelope).toStrictEqual({
      ...request,
      test: { ...test, answers: {}, modelGrants: [] },
      limits,
      snapshot,
      terms,
    });
    expect(tasks).not.toEqual(pinsOf(await catalog.snapshot(), names));
    expect(await stored().rows()).toEqual(revisionsOf(tasks));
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
    const overlay = parseOverlay({ ...calling("jobs/step", "changed") }, taskFormats);
    const digest = overlayDigest(overlay);
    const tasks = pinsOf(await catalog.overlaid(overlay), ["jobs/step"]);
    const later = Object.entries(calling("jobs/step", "changed later"));
    const overlaid: OverlayCatalog["overlaid"] = given => {
      input.list.push(2);
      test.live.push("kv/list");
      for (const [path, text] of later) {
        (overlay as unknown as Map<string, string | null>).set(path, text);
      }
      return catalog.overlaid(given);
    };
    const host = admissionHost({ ...catalog, overlaid }, stored().store);
    const envelope = await admitRun(host, { ...request, input, test, overlay });
    expect(overlayDigest(overlay)).not.toBe(digest);
    expect(envelope.input).toEqual({ list: [1] });
    expect(envelope.test).toEqual({ live: ["kv/get"], answers: {}, modelGrants: [] });
    expect(envelope.snapshot.overlayDigest).toBe(digest);
    expect(envelope.snapshot.tasks).toEqual(expect.arrayContaining(tasks));
    expect(await stored().rows()).toEqual(revisionsOf(envelope.snapshot.tasks));
  });

  it("takes no terms from whoever asks for the run", async () => {
    const { root, head } = await repository(calling("jobs/root", "root", ["kv/get"]));
    const host = admissionHost(await catalogAt(root, head), stored().store);
    const grant = { callerRevision: "0".repeat(64), alias: "tool0", target: "kv/get", allowed: true };
    const asked = { ...request, terms: { hosts: [], grants: [grant], sources: [] }, policy: () => true };
    const envelope = await admitRun(host, asked);
    // Its binding does not pin the namespace.
    expect(envelope.terms.grants.map(({ allowed }) => allowed)).toEqual([false]);
    expect(envelope.terms).toStrictEqual((await admitRun(host, request)).terms);
  });

  it("refuses a run whose policy throws, and keeps nothing", async () => {
    const { root, head } = await repository(graph);
    const broken = new Error("the policy is broken");
    const policy = () => {
      throw broken;
    };
    const host = admissionHost(await catalogAt(root, head), stored().store, { policy });
    await expect(admitRun(host, request)).rejects.toBe(broken);
    expect(await stored().rows()).toEqual([]);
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
    const admitting = admitRun(admissionHost(catalog, stored().store), { ...request, overlay });
    await expect(admitting).rejects.toMatchObject({ code: codes.invalid, message: "An overlay needs a test plan" });
    expect(reads.map(read => read.mock.calls.length)).toEqual([0, 0]);
    expect(await stored().rows()).toEqual([]);
  });

  it("refuses a plan that is not exact, reads no workspace and keeps nothing", async () => {
    const { root, head } = await repository(graph);
    const catalog = await catalogAt(root, head);
    const read = vi.spyOn(catalog, "snapshot");
    const admission = admitRun(admissionHost(catalog, stored().store), { ...request, test: { live: ["kv/*"] } });
    await expect(admission).rejects.toMatchObject({
      code: codes.invalid,
      message: expect.stringMatching(/^test\/live\/0 must match/) as string,
    });
    expect(read).not.toHaveBeenCalled();
    expect(await stored().rows()).toEqual([]);
  });

  it("seals the model grants of a start beside its plan, and takes none that is not for its tasks", async () => {
    const { root, head } = await repository(graph);
    const catalog = await catalogAt(root, head);
    const [pin] = pinsOf(await catalog.snapshot(), ["jobs/deep"]);
    const names = { task: "jobs/deep", provider: "acme", model: "large" };
    const grant = { ...names, revision: pin?.revision ?? "", maxRequests: 1, maxTokens: 10 };
    const host = admissionHost(catalog, stored().store);
    const admit = (modelGrants: Json, test?: TestPlan) =>
      admitRun(host, { ...request, modelGrants, ...(test && { test }) });
    for (const other of [
      { ...grant, revision: "0".repeat(64) },
      { ...grant, task: "jobs/other" },
      { ...grant, maxRequests: limits.maxModelRequests + 1 },
    ]) {
      const message = expect.stringMatching(/^modelGrants\/0/) as string;
      await expect(admit([other], {})).rejects.toMatchObject({ code: codes.invalid, message });
    }
    await expect(admit([grant])).rejects.toMatchObject({ message: "Model grants need a test plan" });
    const buying = { answers: {}, modelGrants: [grant] };
    await expect(admit([], buying)).rejects.toMatchObject({ code: codes.invalid });
    expect(await stored().rows()).toEqual([]);
    expect((await admit([grant], {})).test).toStrictEqual({ live: [], answers: {}, modelGrants: [grant] });
  });

  it("refuses a task that the workspace does not hold and keeps nothing", async () => {
    const { root, head } = await repository(graph);
    const admitting = admitRun(admissionHost(await catalogAt(root, head), stored().store), {
      ...request,
      task: "jobs/none",
    });
    await expect(admitting).rejects.toMatchObject({ code: codes.unavailable, message: "Unknown task: jobs/none" });
    expect(await stored().rows()).toEqual([]);
  });

  it("fails as the store does when the tasks cannot be kept", async () => {
    const { root, head } = await repository(graph);
    const failure = new Error("not kept");
    const store = { ...stored().store, keep: () => Promise.reject(failure) };
    await expect(admitRun(admissionHost(await catalogAt(root, head), store), request)).rejects.toBe(failure);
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
    const { snapshot } = await admitRun(admissionHost(moving, stored().store), request);
    const tasks = pinsOf(await first.snapshot(), reachable);
    expect(asked).toBe(1);
    expect(snapshot).toStrictEqual({ commit: head, tasks });
    expect(await stored().rows()).toEqual(revisionsOf(tasks));
  });

  it("answers equal envelopes and keeps each revision once, for repeats and at once", async () => {
    const { root, head } = await repository(graph);
    const catalog = await catalogAt(root, head);
    const admit = () => admitRun(admissionHost(catalog, stored().store), request);
    const tasks = pinsOf(await catalog.snapshot(), reachable);
    const envelope = { ...request, limits, snapshot: { commit: head, tasks }, terms };
    await expect(Promise.all([admit(), admit()])).resolves.toStrictEqual([envelope, envelope]);
    await expect(admit()).resolves.toStrictEqual(envelope);
    expect(await stored().rows()).toEqual(revisionsOf(tasks));
  });
});
