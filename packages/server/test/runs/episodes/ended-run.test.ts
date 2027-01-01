import { expect, it } from "vitest";

import { classify } from "../../../src/durable/history/summary/classification.js";
import { type EndedRun, recordEndedRun } from "../../../src/runs/episodes/ended-run.js";
import { mark, metadata, noFacts } from "../../durable/history/summary/runs.js";
import { triage, withReporters } from "../../store/notices/fixture.js";

const failed: EndedRun = {
  ...{ runId: "one", test: false, origin: "trigger", task: triage },
  classification: { status: "failed" },
};

const interruptedAtDeadline = classify(metadata("one", { status: "ERROR", interruption: mark }), {
  ...noFacts,
  stops: new Map([["one", "deadline"]]),
});

withReporters("the failures of ended runs", ({ committed, events, episodes }) => {
  const report = (run: EndedRun) => committed(session => recordEndedRun(session, run));

  it.each<[string, Partial<EndedRun>, string]>([
    ["that failed", {}, "failed"],
    ["of an unknown origin", { origin: undefined }, "failed"],
    ["that failed with a known code", { code: "provider" }, "provider"],
    ["that its deadline stopped", { classification: { status: "failed", cause: "timeout" } }, "timeout"],
    ["that was interrupted at its deadline", { classification: interruptedAtDeadline }, "interrupted"],
  ])("stores one event for a run %s, however often it is reported", async (_, facts, reason) => {
    const event = await report({ ...failed, ...facts });
    expect(event).toEqual({
      kind: "run",
      subject: "one",
      episode: "1",
      reason,
      occurredAt: expect.any(Number) as number,
    });
    expect(await report({ ...failed, ...facts })).toBeUndefined();
    expect(await events()).toEqual([event]);
    expect(await episodes()).toEqual([]);
  });

  it.each<[string, Partial<EndedRun>]>([
    ["that succeeded", { classification: { status: "succeeded" } }],
    ["that an operator stopped", { classification: { status: "cancelled" } }],
    ["that is being stopped", { classification: { status: "stopping" } }],
    ["of a test", { test: true }],
    ["that handled a failure", { origin: "failure" }],
  ])("stores nothing for a run %s", async (_, facts) => {
    expect(await report({ ...failed, ...facts })).toBeUndefined();
    expect(await events()).toEqual([]);
  });
});
