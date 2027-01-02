import { expect, it } from "vitest";

import { codes, type Json, type TaskLimits, type TestPlan } from "@quasit/core";

import { admitRun } from "../../../src/durable/admission/admit.js";
import {
  admissionHost,
  calling,
  graph,
  pinsOf,
  reachable,
  revisionsOf,
  withRevisions,
} from "../../support/admission.js";
import { catalogOf } from "../../support/task-files.js";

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
    const catalog = catalogOf(graph);
    const envelope = await admitRun(admissionHost(catalog, stored().store), request);
    const tasks = pinsOf(await catalog.snapshot(), reachable);
    expect(envelope).toStrictEqual({ ...request, limits, snapshot: { tasks }, terms });
    expect(await stored().rows()).toEqual(revisionsOf(tasks));
  });

  it("answers what it was given at the call, also when the caller changes that meanwhile", async () => {
    const catalog = catalogOf(graph);
    const input = { list: [1] };
    const test = { live: ["kv/get"] };
    const snapshot = () => {
      input.list.push(2);
      test.live.push("kv/list");
      return catalog.snapshot();
    };
    const envelope = await admitRun(admissionHost({ snapshot }, stored().store), { ...request, input, test });
    expect(input.list).toEqual([1, 2]);
    expect(envelope.input).toEqual({ list: [1] });
    expect(envelope.test).toEqual({ live: ["kv/get"], answers: {}, modelGrants: [] });
  });

  it("takes no terms from whoever asks for the run", async () => {
    const host = admissionHost(catalogOf(calling("jobs/root", "root", ["kv/get"])), stored().store);
    const grant = { callerRevision: "0".repeat(64), alias: "tool0", target: "kv/get", allowed: true };
    const asked = { ...request, terms: { hosts: [], grants: [grant], sources: [] }, policy: () => true };
    const envelope = await admitRun(host, asked);
    // Its binding does not pin the namespace.
    expect(envelope.terms.grants.map(({ allowed }) => allowed)).toEqual([false]);
    expect(envelope.terms).toStrictEqual((await admitRun(host, request)).terms);
  });

  it("refuses a run whose policy throws, and keeps nothing", async () => {
    const broken = new Error("the policy is broken");
    const policy = () => {
      throw broken;
    };
    const host = admissionHost(catalogOf(graph), stored().store, { policy });
    await expect(admitRun(host, request)).rejects.toBe(broken);
    expect(await stored().rows()).toEqual([]);
  });

  it("seals the model grants of a start beside its plan, and takes none that is not for its tasks", async () => {
    const catalog = catalogOf(graph);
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
    const admitting = admitRun(admissionHost(catalogOf(graph), stored().store), {
      ...request,
      task: "jobs/none",
    });
    await expect(admitting).rejects.toMatchObject({ code: codes.unavailable, message: "Unknown task: jobs/none" });
    expect(await stored().rows()).toEqual([]);
  });

  it("fails as the store does when the tasks cannot be kept", async () => {
    const failure = new Error("not kept");
    const store = { ...stored().store, keep: () => Promise.reject(failure) };
    await expect(admitRun(admissionHost(catalogOf(graph), store), request)).rejects.toBe(failure);
  });

  it("reads one snapshot of a workspace that moves with each", async () => {
    const first = catalogOf(graph);
    const later = catalogOf({
      ...graph,
      ...calling("jobs/root", "later", ["jobs/step"]),
      ...calling("jobs/step", "later"),
    });
    let asked = 0;
    const moving = { snapshot: () => (asked++ === 0 ? first : later).snapshot() };
    const { snapshot } = await admitRun(admissionHost(moving, stored().store), request);
    const tasks = pinsOf(await first.snapshot(), reachable);
    expect(asked).toBe(1);
    expect(snapshot).toStrictEqual({ tasks });
    expect(await stored().rows()).toEqual(revisionsOf(tasks));
  });

  it("answers equal envelopes and keeps each revision once, for repeats and at once", async () => {
    const catalog = catalogOf(graph);
    const admit = () => admitRun(admissionHost(catalog, stored().store), request);
    const tasks = pinsOf(await catalog.snapshot(), reachable);
    const envelope = { ...request, limits, snapshot: { tasks }, terms };
    await expect(Promise.all([admit(), admit()])).resolves.toStrictEqual([envelope, envelope]);
    await expect(admit()).resolves.toStrictEqual(envelope);
    expect(await stored().rows()).toEqual(revisionsOf(tasks));
  });
});
