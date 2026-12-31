import { expect, it } from "vitest";

import { type EndedRun, recordEndedRun } from "../../../src/runs/episodes/ended-run.js";
import { withReporters } from "../../store/notices/fixture.js";

const failed: EndedRun = { runId: "one", test: false, origin: "trigger", status: "failed" };

withReporters("the failures of ended runs", ({ committed, events, episodes }) => {
  const report = (run: EndedRun) => committed(session => recordEndedRun(session, run));

  it.each<[string, Partial<EndedRun>, string]>([
    ["that failed", {}, "failed"],
    ["that a request started", { origin: "request" }, "failed"],
    ["of an unknown origin", { origin: undefined }, "failed"],
    ["that was interrupted", { status: "interrupted" }, "interrupted"],
    ["that failed, whatever an operator stopped", { stop: "operator" }, "failed"],
    ["that was interrupted, whatever an operator stopped", { status: "interrupted", stop: "operator" }, "interrupted"],
    ["that its deadline stopped", { status: "cancelled", stop: "deadline" }, "timeout"],
    ["that failed at its deadline", { stop: "deadline" }, "timeout"],
    ["that was interrupted at its deadline", { status: "interrupted", stop: "deadline" }, "timeout"],
    ["that nobody is known to have stopped", { status: "cancelled" }, "stopped_unknown"],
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
    ["that succeeded", { status: "succeeded" }],
    ["that an operator stopped", { status: "cancelled", stop: "operator" }],
    ["of a test", { test: true }],
    ["that handled a failure", { origin: "failure" }],
  ])("stores nothing for a run %s", async (_, facts) => {
    expect(await report({ ...failed, ...facts })).toBeUndefined();
    expect(await events()).toEqual([]);
  });

  it("tells runs apart", async () => {
    await report(failed);
    await report({ ...failed, runId: "two" });
    expect((await events()).map(({ subject }) => subject)).toEqual(["one", "two"]);
  });
});
